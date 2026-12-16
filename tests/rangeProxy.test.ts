import { createServer, get, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { FIRST_BYTES, startRangeProxy } from '../src/main/rangeProxy';

// Um "site" local: o arquivo com partes (206), anotando cada pedido. `mode` muda o jeito de responder.
const file = Buffer.alloc(3 * 1024 * 1024);
for (let i = 0; i < file.length; i++) file[i] = (i * 7 + (i >> 8)) & 255;

type Mode = { failFirst?: number; noRanges?: boolean; redirect?: boolean; status?: number };
const servers: Server[] = [];
async function site(mode: Mode = {}) {
  const ranges: string[] = [];
  const agents: string[] = [];
  let fails = mode.failFirst ?? 0;
  const s = createServer((req, res) => {
    if (mode.redirect && req.url === '/velho') {
      res.writeHead(302, { location: '/video' });
      return void res.end();
    }
    ranges.push(String(req.headers.range ?? '-'));
    agents.push(String(req.headers['user-agent']));
    if (mode.status) {
      res.writeHead(mode.status);
      return void res.end();
    }
    if (fails > 0) {
      fails--;
      // Manda um pouco e derruba a conexão, como um site que para no meio.
      res.writeHead(206, { 'content-range': `bytes 0-99/${file.length}`, 'content-length': '100' });
      res.write(file.subarray(0, 10));
      return void setTimeout(() => res.destroy(), 5);
    }
    const m = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (mode.noRanges || !m) {
      res.writeHead(200, { 'content-length': String(file.length) });
      return void res.end(file);
    }
    const a = Number(m[1]);
    const b = Math.min(m[2] ? Number(m[2]) : file.length - 1, file.length - 1);
    if (a >= file.length) {
      res.writeHead(416, { 'content-range': `bytes */${file.length}` });
      return void res.end();
    }
    res.writeHead(206, { 'content-range': `bytes ${a}-${b}/${file.length}`, 'content-length': String(b - a + 1) });
    res.end(file.subarray(a, b + 1));
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, ranges, agents };
}

type Got = { status: number; headers: IncomingMessage['headers']; body: Buffer; error?: string };
function fetchLocal(url: string, range?: string): Promise<Got> {
  return new Promise((resolve) => {
    const req = get(url, { headers: range ? { range } : {} }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d: Buffer) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
      res.on('error', (e) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts), error: e.message }));
      res.on('aborted', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts), error: 'aborted' }));
    });
    req.on('error', (e) => resolve({ status: 0, headers: {}, body: Buffer.alloc(0), error: e.message }));
  });
}

/** Lê do jeito do ffmpeg com -reconnect: pede "daqui até o fim" e, quando a resposta acaba antes, pede a continuação. */
async function readLikeFfmpeg(url: string, from: number) {
  const parts: Buffer[] = [];
  const sizes: number[] = [];
  let pos = from;
  for (let n = 0; n < 1000; n++) {
    const r = await fetchLocal(url, `bytes=${pos}-`);
    if (r.status !== 206 || r.error) return { body: Buffer.concat(parts), sizes, last: r };
    const total = Number(/\/(\d+)$/.exec(String(r.headers['content-range']))?.[1]);
    parts.push(r.body);
    sizes.push(r.body.length);
    pos += r.body.length;
    if (pos >= total) break;
  }
  return { body: Buffer.concat(parts), sizes, last: null };
}

afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
});

describe('intermediário do pedaço (o YouTube manda devagar um pedido aberto e grande)', () => {
  it('cada pedido do ffmpeg recebe uma parte; ao site só vão pedidos fechados, que começam pequenos e crescem', async () => {
    const { base, ranges, agents } = await site();
    const chunk = 1024 * 1024;
    const proxy = await startRangeProxy([{ url: `${base}/video`, headers: { 'User-Agent': 'Diretor-teste' } }], { chunk });
    const first = await fetchLocal(proxy.urlFor(0), 'bytes=300000-');
    expect(first.status).toBe(206);
    expect(first.headers['content-range']).toBe(`bytes 300000-${300000 + FIRST_BYTES - 1}/${file.length}`);
    expect(first.body.equals(file.subarray(300000, 300000 + FIRST_BYTES))).toBe(true);
    // O ffmpeg pede a continuação: chega o resto, em partes que dobram até o limite.
    const rest = await readLikeFfmpeg(proxy.urlFor(0), 300000 + FIRST_BYTES);
    await proxy.close();
    expect(Buffer.concat([first.body, rest.body]).equals(file.subarray(300000))).toBe(true);
    expect(rest.sizes[0]).toBe(2 * FIRST_BYTES);
    expect(Math.max(...rest.sizes)).toBeLessThanOrEqual(chunk);
    for (const rg of ranges) {
      const m = /^bytes=(\d+)-(\d+)$/.exec(rg);
      expect(m, rg).not.toBeNull();
      expect(Number(m![2]) - Number(m![1]) + 1).toBeLessThanOrEqual(chunk);
    }
    // Nada além do que foi lido (a parte adiantada é a seguinte, e o arquivo acabou).
    expect(proxy.fetched()).toBe(file.length - 300000);
    // O YouTube confere o User-Agent.
    expect(new Set(agents)).toEqual(new Set(['Diretor-teste']));
  });

  it('o ffmpeg pula para outro lugar: o site só manda o que foi lido (mais uma parte adiantada)', async () => {
    const { base } = await site();
    const chunk = 256 * 1024;
    const proxy = await startRangeProxy([{ url: `${base}/video`, headers: {} }], { chunk });
    const head = await fetchLocal(proxy.urlFor(0), 'bytes=0-');
    const jump = await fetchLocal(proxy.urlFor(0), 'bytes=2500000-');
    // Espera a parte adiantada chegar, para contar o que veio do site.
    await new Promise((r) => setTimeout(r, 100));
    await proxy.close();
    expect(head.body.equals(file.subarray(0, chunk))).toBe(true);
    expect(jump.body.equals(file.subarray(2500000, 2500000 + chunk))).toBe(true);
    expect(proxy.fetched()).toBeLessThanOrEqual(4 * chunk);
  });

  it('uma parte que cai no meio é pedida de novo, e o arquivo chega inteiro', async () => {
    const { base } = await site({ failFirst: 2 });
    const proxy = await startRangeProxy([{ url: `${base}/video`, headers: {} }], { chunk: 256 * 1024, retryDelayMs: 10 });
    const r = await readLikeFfmpeg(proxy.urlFor(0), 0);
    await proxy.close();
    expect(r.last).toBeNull();
    expect(r.body.equals(file)).toBe(true);
    expect(proxy.failure()).toBeNull();
  });

  it('o site recusa (403): desiste depois de tentar, derruba a conexão e responde 502 logo aos próximos pedidos', async () => {
    const { base, ranges } = await site({ status: 403 });
    const proxy = await startRangeProxy([{ url: `${base}/video`, headers: {} }], { chunk: 64 * 1024, retries: 2, retryDelayMs: 5 });
    const r = await fetchLocal(proxy.urlFor(0), 'bytes=0-');
    const tries = ranges.length;
    const again = await fetchLocal(proxy.urlFor(0), 'bytes=0-');
    await proxy.close();
    expect(r.status === 502 || !!r.error).toBe(true);
    expect(tries).toBe(3);
    expect(again.status).toBe(502);
    expect(ranges.length).toBe(tries);
    expect(proxy.failure()).toMatch(/403/);
  });

  it('segue o redirecionamento; site sem partes manda o arquivo inteiro', async () => {
    const red = await site({ redirect: true });
    const p1 = await startRangeProxy([{ url: `${red.base}/velho`, headers: {} }], { chunk: 64 * 1024 });
    const r1 = await fetchLocal(p1.urlFor(0), 'bytes=1000-1999');
    await p1.close();
    expect(r1.status).toBe(206);
    expect(r1.body.equals(file.subarray(1000, 2000))).toBe(true);

    const whole = await site({ noRanges: true });
    const p2 = await startRangeProxy([{ url: `${whole.base}/video`, headers: {} }], { chunk: 64 * 1024 });
    const r2 = await fetchLocal(p2.urlFor(0), 'bytes=0-');
    await p2.close();
    expect(r2.status).toBe(200);
    expect(r2.body.equals(file)).toBe(true);
  });

  it('pedido depois do fim do arquivo: 416, como um site de verdade; arquivo que não existe: 404', async () => {
    const { base } = await site();
    const proxy = await startRangeProxy([{ url: `${base}/video`, headers: {} }], { chunk: 64 * 1024 });
    const r = await fetchLocal(proxy.urlFor(0), `bytes=${file.length + 10}-`);
    const missing = await fetchLocal(proxy.urlFor(3));
    await proxy.close();
    expect(r.status).toBe(416);
    expect(missing.status).toBe(404);
  });
});
