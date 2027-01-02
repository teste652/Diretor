import { beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error o servidor de mentira é JavaScript puro, dividido com o e2e
import { memoryBucket } from '../scripts/caixa-simulada.mjs';
import { type Bucket, type Env, handle, sha256 } from '../src/phone/worker';
import { cleanPhoneRequest, PHONE_DIRECT, PHONE_NEW, phoneAskTarget, phoneClock, type PhoneState, type PhoneView } from '../src/shared/phone';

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
    for (const p of ['/api/state', '/api/strip/proj-1/1.jpg', '/api/video/proj-1/1.mp4', '/api/thumb/proj-1.jpg']) expect((await call(p)).status).toBe(401);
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
    expect(ask({ kind: 'final', version: 3, volume: 'original' })).toMatchObject({ kind: 'final', version: 3, volume: 'original' });
    expect(ask({ kind: 'final', volume: 'altissimo' })).not.toHaveProperty('volume');
    expect(ask({ kind: 'control', act: 'pause', target: 'pedido-8' })).toMatchObject({ kind: 'control', act: 'pause', target: 'pedido-8' });
    expect(ask({ kind: 'control', act: 'pause', target: '../state' })).toBeNull();
    expect(ask({ kind: 'control', act: 'apagar', target: 'pedido-8' })).toBeNull();
    expect(ask({ kind: 'control', act: 'accept', target: phoneAskTarget(2) })).toMatchObject({ act: 'accept', target: 'versao-2' });
    expect(ask({ project: PHONE_NEW, kind: 'control', act: 'direct', target: PHONE_DIRECT.off })).toMatchObject({ act: 'direct', target: 'esperar-ok' });
    // Para falar, a marcação pode vir sem texto; para a IA do Diretor, não.
    const marks = [{ n: 1, at: 1, text: '' }, { n: 2, at: 2, text: 'zoom' }];
    expect(ask({ kind: 'talk', marks })?.marks).toEqual(marks);
    expect(ask({ kind: 'edit', marks })?.marks).toEqual([{ n: 1, at: 2, text: 'zoom' }]);
    expect(ask({ kind: 'talk' })).toBeNull();
  });

  it('o material de um projeto novo: sobe em partes, só com o cookie, com limite, e some depois de buscado', async () => {
    const cookie = await pairUp();
    const id = `c${T.toString(36)}abcdef`;
    const at = `/api/material/${id}/f1.mp4`;
    const up = (path: string, method: string, body?: BodyInit, type = 'application/json') => call(path, { method, body, headers: { cookie, 'content-type': type } });
    expect((await call(`${at}?bytes=10`, { method: 'POST', headers: { 'content-type': 'application/json' } })).status).toBe(401);
    expect((await up(`/api/material/${id}/f1.exe?bytes=10`, 'POST')).status).toBe(404);
    expect((await up(`${at}?bytes=${2e9}`, 'POST')).status).toBe(413);
    const { id: envio } = (await (await up(`${at}?bytes=${(8 << 20) + 3}`, 'POST')).json()) as { id: string };
    const parts = [];
    for (const [i, size] of [8 << 20, 3].entries()) parts.push(await (await up(`${at}?envio=${envio}&parte=${i + 1}`, 'PUT', new Uint8Array(size), 'application/octet-stream')).json());
    expect((await up(`${at}?envio=${envio}`, 'POST', JSON.stringify({ parts }))).status).toBe(200);
    expect((await call(`/pc/material/${id}/f1.mp4`)).status).toBe(401);
    expect((await (await pc(`/pc/material/${id}/f1.mp4`)).arrayBuffer()).byteLength).toBe((8 << 20) + 3);
    expect((await pc(`/pc/material/${id}/f2.mp4`)).status).toBe(404);
    await pc(`/pc/material/${id}`, 'DELETE');
    expect([...bucket.files.keys()].filter((k) => k.startsWith('material/'))).toEqual([]);
  });

  it('o pedido de um projeto novo: nome, formato e os arquivos que valem', () => {
    const ask = (o: object) => cleanPhoneRequest({ id: 'pedido-9', project: 'novo', kind: 'create', name: ' Viagem ', format: '9x16', ...o }, T);
    // A IA só edita sozinha quando a pessoa escolhe isso e diz o que quer.
    expect([ask({ style: 'Calmo' }), ask({ style: 'Calmo', auto: true }), ask({ auto: true }), ask({ style: 'Calmo', auto: 'sim' })].map((r) => r?.auto)).toEqual([undefined, true, undefined, undefined]);
    expect(ask({ general: ' curto ', link: 'https://a.b/c', files: [{ file: 'f1.mp4', name: 'a.mp4' }, { file: '../x.mp4', name: 'b' }] })).toEqual({ id: 'pedido-9', at: T, project: 'novo', kind: 'create', name: 'Viagem', format: '9x16', general: 'curto', link: 'https://a.b/c', files: [{ file: 'f1.mp4', name: 'a.mp4' }] });
    expect(ask({ link: 'file:///c:/x' })).not.toHaveProperty('link');
    expect([ask({ name: ' ' }), ask({ format: '21x9' })]).toEqual([null, null]);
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
    // A tira da linha do tempo mora junto do vídeo, e o Diretor consegue buscar um vídeo antigo para fazer a dele.
    await pc('/pc/video/proj-1/1.jpg', 'PUT', 'tira');
    const strip = await call('/api/strip/proj-1/1.jpg', { headers: { cookie } });
    expect([strip.headers.get('content-type'), await strip.text()]).toEqual(['image/jpeg', 'tira']);
    expect((await (await pc('/pc/video/proj-1/1.mp4', 'GET')).arrayBuffer()).byteLength).toBe(100);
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
