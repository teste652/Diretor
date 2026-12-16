// Intermediário local para baixar só um pedaço do vídeo.
//
// O ffmpeg lê o vídeo pela internet pulando direto para o começo do pedaço, mas pede "daqui até o fim do
// arquivo" num pedido só, e o YouTube manda um pedido assim bem devagar (cerca de 32 KB/s depois dos
// primeiros 12 MB; issue 17612 do yt-dlp). O download inteiro do yt-dlp não sofre isso porque pede o
// arquivo em partes de 10 MB. Aqui é igual: o ffmpeg lê de http://127.0.0.1:<porta>/<n> e este
// intermediário busca no site em partes de 10 MB (a próxima já vem enquanto o ffmpeg lê a atual),
// tentando de novo quando uma parte falha.
//
// Só Node (sem Electron): os testes (tests/rangeProxy.test.ts) rodam com um servidor local.
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import tls from 'node:tls';

export type Upstream = { url: string; headers: Record<string, string> };

export type RangeProxy = {
  /** O endereço local que o ffmpeg lê para o arquivo `i`. */
  urlFor: (i: number) => string;
  /** Quantos bytes já vieram do site. */
  fetched: () => number;
  /** O erro que fez uma parte ser desistida (depois das tentativas), ou null. */
  failure: () => string | null;
  close: () => Promise<void>;
};

/** Tamanho de cada pedido ao site: o mesmo do yt-dlp para o YouTube. */
export const CHUNK_BYTES = 10 << 20;
/** A primeira parte depois de abrir ou pular: pequena (o ffmpeg lê o índice do arquivo e pula). */
export const FIRST_BYTES = 512 * 1024;

type Options = {
  chunk?: number;
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
};

/** Os certificados do sistema também valem (antivírus que confere HTTPS põe o dele lá). */
function caList(): string[] | undefined {
  try {
    const get = (tls as unknown as { getCACertificates?: (t: string) => string[] }).getCACertificates;
    if (typeof get !== 'function') return undefined;
    return [...new Set([...get('default'), ...get('system')])];
  } catch {
    return undefined;
  }
}

type Chunk = { kind: 'part'; body: Buffer; total: number } | { kind: 'whole'; res: IncomingMessage; length: number | null } | { kind: 'past-end'; total: number | null };

class HttpError extends Error {
  constructor(public status: number) {
    super(`HTTP Error ${status}`);
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), {
      once: true,
    });
  });

export async function startRangeProxy(upstreams: Upstream[], opts: Options = {}): Promise<RangeProxy> {
  const chunk = Math.max(64 * 1024, opts.chunk ?? CHUNK_BYTES);
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const retries = opts.retries ?? 6;
  const retryDelayMs = opts.retryDelayMs ?? 1000;
  const ca = caList();
  const agents = {
    'http:': new http.Agent({ keepAlive: true, maxSockets: 8 }),
    'https:': new https.Agent({
      keepAlive: true,
      maxSockets: 8,
      ...(ca ? { ca } : {}),
    }),
  };
  // Depois de um redirecionamento, as próximas partes vão direto para o endereço novo.
  const current = upstreams.map((u) => u.url);
  let fetchedBytes = 0;
  let failed: string | null = null;
  const closing = new AbortController();

  /** Um pedido ao site, seguindo redirecionamentos. `a`-`b` são os bytes pedidos (inclusive). */
  const requestOnce = (i: number, a: number, b: number, signal: AbortSignal, url = current[i], hops = 0): Promise<Chunk> =>
    new Promise<Chunk>((resolve, reject) => {
      if (signal.aborted) return reject(new Error('cancelado'));
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return reject(new Error('endereço inválido'));
      }
      const mod = u.protocol === 'https:' ? https : u.protocol === 'http:' ? http : null;
      if (!mod) return reject(new Error('endereço inválido'));
      const headers: Record<string, string> = {
        ...upstreams[i].headers,
        Range: `bytes=${a}-${b}`,
        'Accept-Encoding': 'identity',
      };
      const req = mod.request(u, {
        method: 'GET',
        headers,
        agent: agents[u.protocol as 'http:' | 'https:'],
      });
      const abort = () => req.destroy(new Error('cancelado'));
      signal.addEventListener('abort', abort, { once: true });
      const done = () => signal.removeEventListener('abort', abort);
      req.setTimeout(timeoutMs, () => req.destroy(new Error('timed out')));
      req.on('error', (e) => (done(), reject(e)));
      req.on('response', (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          done();
          if (hops >= 5) return reject(new Error('redirecionamentos demais'));
          const next = new URL(res.headers.location, u).toString();
          current[i] = next;
          return resolve(requestOnce(i, a, b, signal, next, hops + 1));
        }
        const range = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(String(res.headers['content-range'] ?? ''));
        if (status === 416) {
          res.resume();
          done();
          const total = /\/(\d+)/.exec(String(res.headers['content-range'] ?? ''))?.[1];
          return resolve({
            kind: 'past-end',
            total: total ? Number(total) : null,
          });
        }
        if (status === 200) {
          // O site não sabe mandar partes: o ffmpeg lê o arquivo inteiro deste pedido.
          done();
          const len = Number(res.headers['content-length']);
          return resolve({
            kind: 'whole',
            res,
            length: Number.isFinite(len) && len > 0 ? len : null,
          });
        }
        if (status !== 206 || !range) {
          res.resume();
          done();
          return reject(new HttpError(status));
        }
        const want = Number(range[2]) - Number(range[1]) + 1;
        const total = range[3] === '*' ? Number(range[2]) + 1 : Number(range[3]);
        const parts: Buffer[] = [];
        let got = 0;
        res.setTimeout(timeoutMs, () => res.destroy(new Error('timed out')));
        res.on('data', (d: Buffer) => {
          parts.push(d);
          got += d.length;
          fetchedBytes += d.length;
        });
        res.on('error', (e) => (done(), reject(e)));
        res.on('aborted', () => (done(), reject(new Error('connection aborted'))));
        res.on('end', () => {
          done();
          if (got < want) return reject(new Error('incomplete read'));
          resolve({ kind: 'part', body: Buffer.concat(parts, got), total });
        });
      });
      req.end();
    });

  /** Uma parte, tentando de novo quando falha (o site às vezes para no meio). */
  const getChunk = async (i: number, a: number, b: number, signal: AbortSignal): Promise<Chunk> => {
    let last: unknown = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (signal.aborted) throw new Error('cancelado');
      try {
        return await requestOnce(i, a, b, signal);
      } catch (e) {
        last = e;
        if (signal.aborted) throw e;
        // Endereço que não existe não volta a existir.
        if (e instanceof HttpError && (e.status === 404 || e.status === 410)) break;
        await sleep(Math.min(retryDelayMs * 2 ** attempt, 8000), signal);
      }
    }
    throw last instanceof Error ? last : new Error(String(last));
  };

  const write = (res: ServerResponse, data: Buffer): Promise<void> =>
    new Promise((resolve) => {
      if (res.write(data)) resolve();
      else {
        const go = () => (res.off('drain', go), res.off('close', go), resolve());
        res.on('drain', go);
        res.on('close', go);
      }
    });

  // A próxima parte de cada arquivo já vem do site enquanto o ffmpeg lê a atual (no máximo uma por arquivo).
  type Ahead = { start: number; size: number; chunk: Promise<Chunk>; ctrl: AbortController };
  const ahead: Array<Ahead | null> = upstreams.map(() => null);
  const firstSize = Math.min(chunk, FIRST_BYTES);

  /**
   * Cada pedido do ffmpeg recebe só uma parte (206 com o pedaço do arquivo e "Connection: close"); com
   * -reconnect, o ffmpeg pede a continuação ao chegar no fim dela. Assim o intermediário nunca empurra
   * mais do que uma parte além do que o ffmpeg leu, e não baixa o que ele pulou. As partes começam
   * pequenas (o começo do arquivo e cada pulo leem pouco) e dobram até CHUNK_BYTES.
   */
  const serve = async (i: number, req: IncomingMessage, res: ServerResponse) => {
    const m = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? '').trim());
    const pos = m ? Number(m[1]) : 0;
    const askedEnd = m && m[2] ? Number(m[2]) : null;
    res.shouldKeepAlive = false;
    if (failed) {
      // O site já recusou: o ffmpeg para logo, sem tentar de novo por minutos.
      res.writeHead(502);
      return void res.end();
    }
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    closing.signal.addEventListener('abort', stop, { once: true });
    res.on('close', stop);
    try {
      let got: Promise<Chunk>;
      let size: number;
      const a = ahead[i];
      ahead[i] = null;
      if (a && a.start === pos) {
        got = a.chunk;
        size = a.size;
        // Se o ffmpeg desistir desta conexão, a parte adiantada não serve para mais nada.
        ctrl.signal.addEventListener('abort', () => a.ctrl.abort(), { once: true });
      } else {
        // Pulou para outro lugar (ou é o começo): a parte adiantada não serve.
        a?.ctrl.abort();
        size = firstSize;
        got = getChunk(i, pos, pos + size - 1, ctrl.signal);
      }
      const c = await got;
      if (c.kind === 'past-end') {
        res.writeHead(416, c.total ? { 'Content-Range': `bytes */${c.total}` } : {});
        return void res.end();
      }
      if (c.kind === 'whole') {
        // O site não manda partes: o arquivo inteiro, como ele vem (o ffmpeg lê do começo).
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', ...(c.length ? { 'Content-Length': String(c.length) } : {}) });
        c.res.on('data', (d: Buffer) => (fetchedBytes += d.length));
        c.res.pipe(res);
        ctrl.signal.addEventListener('abort', () => c.res.destroy(), { once: true });
        return;
      }
      const end = Math.min(pos + c.body.length - 1, askedEnd ?? Infinity, c.total - 1);
      const after = end + 1;
      if (after < c.total && askedEnd === null && !ctrl.signal.aborted) {
        const next = Math.min(chunk, size * 2);
        const nctrl = new AbortController();
        closing.signal.addEventListener('abort', () => nctrl.abort(), { once: true });
        const n: Ahead = { start: after, size: next, ctrl: nctrl, chunk: getChunk(i, after, Math.min(c.total - 1, after + next - 1), nctrl.signal) };
        n.chunk.catch(() => undefined);
        ahead[i] = n;
      }
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${pos}-${end}/${c.total}`,
        'Content-Length': String(end - pos + 1),
        Connection: 'close',
      });
      await write(res, c.body.subarray(0, end - pos + 1));
      res.end();
    } catch (e) {
      if (!ctrl.signal.aborted && !closing.signal.aborted) {
        failed = e instanceof Error ? e.message : String(e);
        // O ffmpeg vê a conexão cair e para com erro (o pedaço não sai pela metade como se estivesse pronto).
        if (!res.headersSent) res.writeHead(502);
        res.destroy();
      }
    } finally {
      closing.signal.removeEventListener('abort', stop);
    }
  };

  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer((req, res) => {
    const i = Number(/^\/(\d+)$/.exec(req.url ?? '')?.[1] ?? -1);
    if (!upstreams[i] || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404);
      return void res.end();
    }
    void serve(i, req, res);
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;

  return {
    urlFor: (i) => `http://127.0.0.1:${port}/${i}`,
    fetched: () => fetchedBytes,
    failure: () => failed,
    close: async () => {
      closing.abort();
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      agents['http:'].destroy();
      agents['https:'].destroy();
    },
  };
}
