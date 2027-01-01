import { beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error o servidor de mentira é JavaScript puro, dividido com o e2e
import { memoryBucket } from '../scripts/caixa-simulada.mjs';
import { type Bucket, type Env, handle, sha256 } from '../src/phone/worker';
import { cleanPhoneRequest, phoneClock, type PhoneState, type PhoneView } from '../src/shared/phone';

const KEY = 'ab'.repeat(32);
const CODE = '12'.repeat(16);
const T = 1_800_000_000_000;
const site = { '/index.html': { type: 'text/html', body: '<p>oi</p>' } };
let env: Env;
let bucket: Bucket & { files: Map<string, Uint8Array> };
beforeEach(async () => {
  bucket = memoryBucket() as typeof bucket;
  env = { BUCKET: bucket, PC_HASH: await sha256(KEY) };
});
const call = (path: string, init: RequestInit = {}, now = T) => handle(new Request(`https://caixa.test${path}`, init), env, site, now);
const pc = (path: string, method = 'GET', body?: BodyInit, now = T) => call(path, { method, body, headers: { authorization: `Bearer ${KEY}` } }, now);
const jsonPost = (body: unknown, cookie?: string): RequestInit => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } });
const pairUp = async (): Promise<string> => {
  await pc('/pc/pair', 'POST', JSON.stringify({ hash: await sha256(CODE), minutes: 10 }));
  const r = await call('/api/pair', jsonPost({ code: CODE }));
  return r.headers.get('set-cookie')!.split(';')[0];
};
const state: PhoneState = { at: 0, alone: true, styles: [], projects: [{ id: 'proj-1', name: 'Um', width: 1080, height: 1920, duration: 30, updatedAt: 1, thumb: 0, version: 1, versions: [] }] };
const edit = { id: 'pedido-1', project: 'proj-1', kind: 'edit', version: 1, marks: [{ n: 1, at: 4.2, text: 'mais zoom' }] };

describe('a caixa do celular', () => {
  it('sem a chave, nada do Diretor abre; sem o cookie, nada do celular abre', async () => {
    expect((await call('/pc/inbox')).status).toBe(401);
    expect((await call('/pc/state', { method: 'PUT', body: '{}', headers: { authorization: `Bearer ${'cd'.repeat(32)}` } })).status).toBe(401);
    for (const p of ['/api/state', '/api/video/proj-1/1.mp4', '/api/thumb/proj-1.jpg']) expect((await call(p)).status).toBe(401);
    expect((await call('/api/requests', jsonPost(edit))).status).toBe(401);
    expect((await call('/')).status).toBe(200);
  });

  it('capa e vídeo final: só com o cookie, com o nome do projeto no download, e o arquivo grande vai em partes', async () => {
    const cookie = await pairUp();
    await pc('/pc/cover/proj-1/capa-1.jpg', 'PUT', 'jpg');
    expect((await call('/api/cover/proj-1/capa-1.jpg')).status).toBe(401);
    const r = await call('/api/cover/proj-1/capa-1.jpg?baixar=V%C3%ADdeo%20(1)%20-%20capa.jpg', { headers: { cookie } });
    expect(await r.text()).toBe('jpg');
    expect(r.headers.get('content-disposition')).toBe("attachment; filename=\"capa-1.jpg\"; filename*=UTF-8''V%C3%ADdeo%20%281%29%20-%20capa.jpg");
    const at = '/pc/final/proj-1/fim-1.mp4';
    const { id } = (await (await pc(at, 'POST')).json()) as { id: string };
    const parts = [];
    for (const [i, size] of [5 << 20, 5 << 20, 7].entries()) parts.push(await (await pc(`${at}?envio=${id}&parte=${i + 1}`, 'PUT', new Uint8Array(size).fill(i + 1))).json());
    expect((await call('/api/final/proj-1/fim-1.mp4', { headers: { cookie } })).status).toBe(404);
    expect((await pc(`${at}?envio=${id}`, 'POST', JSON.stringify({ parts }))).status).toBe(200);
    const end = await call('/api/final/proj-1/fim-1.mp4?baixar=a.mp4', { headers: { cookie, range: `bytes=${(10 << 20) - 1}-` } });
    expect([end.status, end.headers.get('content-range'), !!end.headers.get('etag')]).toEqual([206, `bytes ${(10 << 20) - 1}-${(10 << 20) + 6}/${(10 << 20) + 7}`, true]);
    expect([...new Uint8Array(await end.arrayBuffer())]).toEqual([2, 3, 3, 3, 3, 3, 3, 3]);
    await pc('/pc/project/proj-1', 'DELETE');
    expect([...bucket.files.keys()].filter((k) => k.includes('proj-1'))).toEqual([]);
  });

  it('os pedidos novos: capa num instante, sugestões, vídeo final e marcações para falar', () => {
    const ask = (o: object) => cleanPhoneRequest({ id: 'pedido-9', project: 'proj-1', ...o }, T);
    expect(ask({ kind: 'cover', time: 4.20049, version: 2, captions: true })).toMatchObject({ kind: 'cover', time: 4.2, version: 2, captions: true });
    expect(ask({ kind: 'cover', time: 'x' })).toBeNull();
    expect(ask({ kind: 'covers', general: ' só o rosto ' })).toMatchObject({ kind: 'covers', general: 'só o rosto' });
    expect(ask({ kind: 'final', version: 3 })).toMatchObject({ kind: 'final', version: 3 });
    // Para falar, a marcação pode vir sem texto; para a IA do Diretor, não.
    const marks = [{ n: 1, at: 1, text: '' }, { n: 2, at: 2, text: 'zoom' }];
    expect(ask({ kind: 'talk', marks })?.marks).toEqual(marks);
    expect(ask({ kind: 'edit', marks })?.marks).toEqual([{ n: 1, at: 2, text: 'zoom' }]);
    expect(ask({ kind: 'talk' })).toBeNull();
  });

  it('o QR code vale uma vez e por pouco tempo', async () => {
    await pc('/pc/pair', 'POST', JSON.stringify({ hash: await sha256(CODE), minutes: 10 }));
    expect((await call('/api/pair', jsonPost({ code: '99'.repeat(16) }))).status).toBe(403);
    expect((await call('/api/pair', jsonPost({ code: CODE }), T + 11 * 60_000)).status).toBe(403);
    const ok = await call('/api/pair', jsonPost({ code: CODE }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    expect((await call('/api/pair', jsonPost({ code: CODE }))).status).toBe(403);
    // A chave do celular não fica guardada, só o resumo dela.
    const key = ok.headers.get('set-cookie')!.split(/[=;]/)[1];
    expect(new TextDecoder().decode(bucket.files.get('auth.json'))).not.toContain(key);
  });

  it('o pedido vai do celular ao Diretor uma vez só, mesmo repetido', async () => {
    const cookie = await pairUp();
    await pc('/pc/state', 'PUT', JSON.stringify(state));
    for (let i = 0; i < 2; i++) expect((await call('/api/requests', jsonPost(edit, cookie), T + i)).status).toBe(200);
    const view = (await (await call('/api/state', { headers: { cookie } }, T + 5)).json()) as PhoneView;
    expect(view).toMatchObject({ at: T, now: T + 5, alone: true, inbox: [{ id: 'pedido-1', project: 'proj-1', kind: 'edit', at: T }] });
    const { items } = (await (await pc('/pc/inbox')).json()) as { items: { key: string; request: unknown }[] };
    expect(items).toHaveLength(1);
    expect(items[0].request).toMatchObject({ kind: 'edit', marks: [{ n: 1, at: 4.2, text: 'mais zoom' }] });
    await pc(`/pc/inbox?key=${encodeURIComponent(items[0].key)}`, 'DELETE');
    expect(((await (await pc('/pc/inbox')).json()) as { items: unknown[] }).items).toHaveLength(0);
    expect((await pc('/pc/inbox?key=auth.json', 'DELETE')).status).toBe(400);
  });

  it('o vídeo sai em pedaços, e some com o projeto', async () => {
    const cookie = await pairUp();
    await pc('/pc/video/proj-1/1.mp4', 'PUT', new Uint8Array([...Array(100).keys()]));
    const part = async (range: string) => {
      const r = await call('/api/video/proj-1/1.mp4', { headers: { cookie, range } });
      return [r.status, r.headers.get('content-range'), [...new Uint8Array(await r.arrayBuffer())]];
    };
    expect(await part('bytes=10-12')).toEqual([206, 'bytes 10-12/100', [10, 11, 12]]);
    expect(await part('bytes=98-')).toEqual([206, 'bytes 98-99/100', [98, 99]]);
    expect(await part('bytes=-2')).toEqual([206, 'bytes 98-99/100', [98, 99]]);
    expect((await part('bytes=200-'))[0]).toBe(416);
    await pc('/pc/project/proj-1', 'DELETE');
    expect((await call('/api/video/proj-1/1.mp4', { headers: { cookie } })).status).toBe(404);
  });

  it('desligar apaga tudo', async () => {
    const cookie = await pairUp();
    await pc('/pc/everything', 'DELETE');
    expect(bucket.files.size).toBe(0);
    expect((await call('/api/state', { headers: { cookie } })).status).toBe(401);
  });
});

describe('o pedido do celular conferido', () => {
  it('tira o que não vale e renumera', () => {
    expect(cleanPhoneRequest({ ...edit, marks: [{ at: 1, text: ' a ' }, { at: -1, text: 'x' }, { at: 3, text: '' }, { at: 2.00049, text: 'b' }] }, 5)?.marks).toEqual([
      { n: 1, at: 1, text: 'a' },
      { n: 2, at: 2, text: 'b' },
    ]);
    expect(cleanPhoneRequest({ ...edit, marks: [] }, 5)).toBeNull();
    expect(cleanPhoneRequest({ ...edit, marks: [], style: 'Rápido' }, 5)).toMatchObject({ style: 'Rápido' });
    expect(cleanPhoneRequest({ ...edit, project: '../../x' }, 5)).toBeNull();
    expect(cleanPhoneRequest({ id: 'aaaa', project: 'bbbb', kind: 'restore' }, 5)).toBeNull();
    expect(cleanPhoneRequest({ id: 'aaaa', project: 'bbbb', kind: 'outro' }, 5)).toBeNull();
  });
  it('mostra o tempo', () => expect([phoneClock(4.9), phoneClock(75), phoneClock(3661)]).toEqual(['0:04', '1:15', '1:01:01']));
});
