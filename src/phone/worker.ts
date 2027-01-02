// A caixa do celular, na conta Cloudflare da pessoa (Workers + R2): guarda os vídeos leves, o estado dos projetos e os
// pedidos. Quem põe isto lá é o próprio Diretor (src/main/phoneCloud.ts).
//
// Duas portas: /api (o celular, com um cookie ganho ao ler o QR code) e /pc (o Diretor, com uma chave que só ele tem).
// Nenhuma chave fica guardada aqui: só o resumo SHA-256 de cada uma.
import { cleanPhoneRequest, PHONE_FILE, PHONE_ID, PHONE_MAX_INBOX, PHONE_MAX_MATERIAL, type PhoneRequest, type PhoneState, type PhoneView } from '../shared/phone';

/** O pedaço do R2 que a caixa usa (os testes têm um de mentira). */
export interface Bucket {
  head(key: string): Promise<{ size: number } | null>;
  get(key: string, o?: { range?: { offset: number; length: number } }): Promise<{ size: number; body: ReadableStream | null; text(): Promise<string> } | null>;
  put(key: string, value: ReadableStream | ArrayBuffer | string | null): Promise<unknown>;
  delete(key: string | string[]): Promise<void>;
  /** Um arquivo grande vai em partes: um envio só, no plano grátis da Cloudflare, vai até 100 MB. */
  createMultipartUpload(key: string): Promise<{ uploadId: string }>;
  resumeMultipartUpload(key: string, uploadId: string): {
    uploadPart(n: number, value: ReadableStream | ArrayBuffer): Promise<{ partNumber: number; etag: string }>;
    complete(parts: { partNumber: number; etag: string }[]): Promise<unknown>;
    abort(): Promise<void>;
  };
  list(o: { prefix?: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string; size: number }[]; truncated: boolean; cursor?: string }>;
}

export interface Env {
  BUCKET: Bucket;
  /** SHA-256 da chave do Diretor. */
  PC_HASH: string;
}

export type Site = Record<string, { type: string; body: string | ArrayBuffer }>;

interface Auth {
  /** O código do QR code que vale agora (um uso só, por poucos minutos). */
  pair?: { hash: string; until: number };
  phones: { hash: string; at: number; name: string }[];
}

const AUTH = 'auth.json';
const STATE = 'state.json';
const INBOX = 'inbox/';
/** O que o celular manda para um projeto novo, até o Diretor buscar. */
const MATERIAL = 'material/';
const MATERIAL_DAYS = 7 * 24 * 3600_000;
const COOKIE = 'diretor';
const YEAR = 365 * 24 * 3600;
const MAX_JSON = 2_000_000;
const MAX_PHONES = 5;

const SAFE: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'x-robots-tag': 'noindex, nofollow',
};
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const json = (body: unknown, status = 200, extra: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...SAFE, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });
const fail = (status: number, error: string): Response => json({ error }, status);

export async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const randomKey = (): string => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function readJson<T>(b: Bucket, key: string, none: T): Promise<T> {
  const o = await b.get(key);
  if (!o) return none;
  try {
    return JSON.parse(await o.text()) as T;
  } catch {
    return none;
  }
}

/** O corpo em JSON, com teto de tamanho. undefined: não é JSON ou passou do teto. */
async function bodyOf(req: Request, max: number): Promise<unknown> {
  if (Number(req.headers.get('content-length') ?? 0) > max) return undefined;
  const t = await req.text();
  if (t.length > max) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}

async function everything(b: Bucket, prefix: string): Promise<{ key: string; size: number }[]> {
  const out: { key: string; size: number }[] = [];
  let cursor: string | undefined;
  do {
    const r = await b.list({ prefix, cursor, limit: 1000 });
    out.push(...r.objects);
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return out;
}

/** Um arquivo, inteiro ou só o pedaço pedido (o celular toca o vídeo por pedaços). `?baixar=<nome>`: vai para os downloads do celular. */
async function sendFile(req: Request, b: Bucket, key: string, type: string): Promise<Response> {
  const headers: Record<string, string> = { ...SAFE, 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=31536000, immutable' };
  const name = new URL(req.url).searchParams.get('baixar');
  if (name) {
    headers['content-disposition'] = `attachment; filename="${key.split('/').pop()}"; filename*=UTF-8''${encodeURIComponent(name.slice(0, 150)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
    // O arquivo de um endereço nunca muda: com esta marca, um download que caiu continua de onde parou.
    headers.etag = `"${key.replace(/[^\w-]/g, '-')}"`;
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');
  if (range && (range[1] || range[2])) {
    const h = await b.head(key);
    if (!h) return fail(404, 'not_found');
    const start = range[1] ? Number(range[1]) : Math.max(0, h.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(h.size - 1, Number(range[2])) : h.size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { ...SAFE, 'content-range': `bytes */${h.size}` } });
    const o = await b.get(key, { range: { offset: start, length: end - start + 1 } });
    if (!o) return fail(404, 'not_found');
    return new Response(o.body, { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${h.size}`, 'content-length': String(end - start + 1) } });
  }
  const o = await b.get(key);
  if (!o) return fail(404, 'not_found');
  return new Response(o.body, { headers: { ...headers, 'content-length': String(o.size) } });
}

const cookieOf = (req: Request): string | null => new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(req.headers.get('cookie') ?? '')?.[1] ?? null;

/** "Android", "iPhone"... só para a pessoa reconhecer o aparelho na lista. */
function phoneName(ua: string): string {
  const model = /Android [\d.]+; ([^;)]+)/.exec(ua)?.[1]?.replace(/ Build.*/, '').trim();
  if (/Android/.test(ua)) return model && model !== 'K' ? model.slice(0, 40) : 'Android';
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : 'Navegador';
}

/** As partes de um arquivo grande: POST abre, PUT manda cada uma, POST com a lista junta tudo, DELETE desiste. */
async function inParts(req: Request, b: Bucket, key: string): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const upload = q.get('envio');
  if (!upload) return json({ id: (await b.createMultipartUpload(key)).uploadId });
  const up = b.resumeMultipartUpload(key, upload);
  if (req.method === 'PUT' && req.body) return json(await up.uploadPart(Number(q.get('parte')), req.body));
  if (req.method === 'POST') {
    const parts = ((await bodyOf(req, 200_000)) as { parts?: { partNumber: number; etag: string }[] } | undefined)?.parts;
    if (!Array.isArray(parts)) return fail(400, 'invalid');
    await up.complete(parts);
    return json({ ok: true });
  }
  if (req.method === 'DELETE') {
    await up.abort();
    return json({ ok: true });
  }
  return fail(400, 'invalid');
}

/** O número do pedido começa com a hora em que nasceu no celular (c<base 36>). */
const bornAt = (id: string): number => parseInt(id.slice(1, 9), 36) || 0;

// ---------- o celular ----------
async function phoneApi(req: Request, env: Env, path: string, now: number): Promise<Response> {
  const b = env.BUCKET;
  const auth = await readJson<Auth>(b, AUTH, { phones: [] });
  if (path === '/api/pair' && req.method === 'POST') {
    const code = ((await bodyOf(req, 1000)) as { code?: unknown } | undefined)?.code;
    if (typeof code !== 'string' || !auth.pair || now > auth.pair.until || (await sha256(code)) !== auth.pair.hash) return fail(403, 'pair');
    const key = randomKey();
    const phones = [...auth.phones, { hash: await sha256(key), at: now, name: phoneName(req.headers.get('user-agent') ?? '') }].slice(-MAX_PHONES);
    await b.put(AUTH, JSON.stringify({ phones } satisfies Auth));
    return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=${key}; Max-Age=${YEAR}; Path=/; HttpOnly; Secure; SameSite=Strict` });
  }
  const key = cookieOf(req);
  const hash = key && (await sha256(key));
  if (!hash || !auth.phones.some((p) => p.hash === hash)) return fail(401, 'login');

  if (path === '/api/state' && req.method === 'GET') {
    // Os pedidos antes do estado: o Diretor põe um pedido no estado e só depois tira ele daqui. Na outra ordem, um que
    // mudasse de lugar no meio das duas leituras sumiria da tela por um instante.
    const waiting = await b.list({ prefix: INBOX, limit: PHONE_MAX_INBOX });
    const state = await readJson<PhoneState>(b, STATE, { at: 0, alone: false, styles: [], projects: [] });
    // O nome do arquivo já diz o bastante para a lista: inbox/<hora>.<projeto>.<tipo>.<id>.json
    const inbox = waiting.objects.flatMap((o) => {
      const [at, project, kind, id] = o.key.slice(INBOX.length).split('.');
      return id ? [{ id, project, kind: kind as PhoneRequest['kind'], at: Number(at) }] : [];
    });
    return json({ ...state, now, inbox } satisfies PhoneView);
  }
  if (path === '/api/requests' && req.method === 'POST') {
    // Só JSON mandado por esta página: um formulário de outro site não consegue este tipo.
    if (!/^application\/json/.test(req.headers.get('content-type') ?? '')) return fail(415, 'json');
    const r = cleanPhoneRequest(await bodyOf(req, 200_000), now);
    if (!r) return fail(400, 'invalid');
    const waiting = await b.list({ prefix: INBOX, limit: PHONE_MAX_INBOX });
    // O celular repetiu o envio (a resposta se perdeu no caminho): é o mesmo pedido.
    if (waiting.objects.some((o) => o.key.endsWith(`.${r.id}.json`))) return json({ ok: true });
    if (waiting.objects.length >= PHONE_MAX_INBOX) return fail(429, 'full');
    await b.put(`${INBOX}${now}.${r.project}.${r.kind}.${r.id}.json`, JSON.stringify(r));
    return json({ ok: true });
  }
  const material = /^\/api\/material\/([\w-]+)\/([\w.]+)$/.exec(path);
  if (material && PHONE_ID.test(material[1]) && PHONE_FILE.test(material[2]) && req.method !== 'GET') {
    // Outro site não consegue mandar este tipo.
    if (!/^application\/(json|octet-stream)/.test(req.headers.get('content-type') ?? '')) return fail(415, 'type');
    if (!new URL(req.url).searchParams.get('envio')) {
      if (req.method !== 'POST') return fail(400, 'invalid');
      // Lugar contado: o grátis da Cloudflare vai até 10 GB, e os vídeos do Diretor já usam até 8.
      const bytes = Number(new URL(req.url).searchParams.get('bytes'));
      const all = await everything(b, MATERIAL);
      const old = all.filter((o) => now - bornAt(o.key.slice(MATERIAL.length)) > MATERIAL_DAYS).map((o) => o.key);
      if (old.length) await b.delete(old.slice(0, 1000));
      const used = all.reduce((t, o) => t + (old.includes(o.key) ? 0 : o.size), 0);
      if (!(bytes > 0) || used + bytes > PHONE_MAX_MATERIAL) return fail(413, 'full');
    }
    return inParts(req, b, `${MATERIAL}${material[1]}/${material[2]}`);
  }
  const video = /^\/api\/video\/([\w-]+)\/(\d+)\.mp4$/.exec(path);
  if (video && PHONE_ID.test(video[1]) && req.method === 'GET') return sendFile(req, b, `video/${video[1]}/${video[2]}.mp4`, 'video/mp4');
  const strip = /^\/api\/strip\/([\w-]+)\/(\d+)\.jpg$/.exec(path);
  if (strip && PHONE_ID.test(strip[1]) && req.method === 'GET') return sendFile(req, b, `video/${strip[1]}/${strip[2]}.jpg`, 'image/jpeg');
  const cover = /^\/api\/cover\/([\w-]+)\/([\w-]+)\.jpg$/.exec(path);
  if (cover && PHONE_ID.test(cover[1]) && req.method === 'GET') return sendFile(req, b, `cover/${cover[1]}/${cover[2]}.jpg`, 'image/jpeg');
  const final = /^\/api\/final\/([\w-]+)\/([\w-]+)\.mp4$/.exec(path);
  if (final && PHONE_ID.test(final[1]) && req.method === 'GET') return sendFile(req, b, `final/${final[1]}/${final[2]}.mp4`, 'video/mp4');
  const thumb = /^\/api\/thumb\/([\w-]+)\.jpg$/.exec(path);
  if (thumb && PHONE_ID.test(thumb[1]) && req.method === 'GET') return sendFile(req, b, `thumb/${thumb[1]}.jpg`, 'image/jpeg');
  return fail(404, 'not_found');
}

// ---------- o Diretor ----------
async function pcApi(req: Request, env: Env, path: string, now: number): Promise<Response> {
  const key = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('authorization') ?? '')?.[1];
  if (!key || (await sha256(key)) !== env.PC_HASH) return fail(401, 'key');
  const b = env.BUCKET;
  const m = req.method;
  if (path === '/pc/ping') return json({ ok: true });
  if (path === '/pc/state' && m === 'PUT') {
    const s = (await bodyOf(req, MAX_JSON)) as PhoneState | undefined;
    if (!s || !Array.isArray(s.projects)) return fail(400, 'invalid');
    await b.put(STATE, JSON.stringify({ ...s, at: now }));
    return json({ ok: true });
  }
  if (path === '/pc/inbox' && m === 'GET') {
    const list = await b.list({ prefix: INBOX, limit: PHONE_MAX_INBOX });
    const items = await Promise.all(list.objects.map(async (o) => ({ key: o.key, request: await readJson<PhoneRequest | null>(b, o.key, null) })));
    return json({ items });
  }
  if (path === '/pc/inbox' && m === 'DELETE') {
    const k = new URL(req.url).searchParams.get('key') ?? '';
    if (!k.startsWith(INBOX)) return fail(400, 'invalid');
    await b.delete(k);
    return json({ ok: true });
  }
  const file = /^\/pc\/(video\/[\w-]+\/\d+\.(?:mp4|jpg)|thumb\/[\w-]+\.jpg|cover\/[\w-]+\/[\w-]+\.jpg|final\/[\w-]+\/[\w-]+\.mp4)$/.exec(path);
  if (file && (m === 'POST' || new URL(req.url).searchParams.get('envio'))) return inParts(req, b, file[1]);
  // O material de um projeto novo: o Diretor busca e apaga.
  const material = /^\/pc\/material\/([\w-]+)(?:\/([\w.]+))?$/.exec(path);
  if (material && material[2] && m === 'GET') return sendFile(req, b, `${MATERIAL}${material[1]}/${material[2]}`, 'application/octet-stream');
  if (material && !material[2] && m === 'DELETE') {
    const keys = (await everything(b, `${MATERIAL}${material[1]}/`)).map((o) => o.key);
    if (keys.length) await b.delete(keys);
    return json({ ok: true });
  }
  // Um vídeo leve de antes da tira: o Diretor busca para fazer a dele.
  if (file?.[1].startsWith('video/') && m === 'GET') return sendFile(req, b, file[1], 'application/octet-stream');
  if (file && m === 'PUT') {
    if (!req.body) return fail(400, 'invalid');
    await b.put(file[1], req.body);
    return json({ ok: true });
  }
  if (file && m === 'DELETE') {
    await b.delete(file[1]);
    return json({ ok: true });
  }
  // O projeto foi excluído no computador: o que era dele sai daqui também.
  const project = /^\/pc\/project\/([\w-]+)$/.exec(path);
  if (project && m === 'DELETE') {
    const keys = [`thumb/${project[1]}.jpg`];
    for (const kind of ['video', 'cover', 'final']) keys.push(...(await everything(b, `${kind}/${project[1]}/`)).map((o) => o.key));
    for (let i = 0; i < keys.length; i += 1000) await b.delete(keys.slice(i, i + 1000));
    return json({ ok: true });
  }
  if (path === '/pc/pair' && m === 'POST') {
    const r = (await bodyOf(req, 1000)) as { hash?: unknown; minutes?: unknown } | undefined;
    if (typeof r?.hash !== 'string' || !/^[0-9a-f]{64}$/.test(r.hash)) return fail(400, 'invalid');
    const auth = await readJson<Auth>(b, AUTH, { phones: [] });
    await b.put(AUTH, JSON.stringify({ phones: auth.phones, pair: { hash: r.hash, until: now + Math.min(60, Number(r.minutes) || 10) * 60_000 } } satisfies Auth));
    return json({ ok: true });
  }
  if (path === '/pc/phones' && m === 'GET') return json({ phones: (await readJson<Auth>(b, AUTH, { phones: [] })).phones.map(({ at, name }) => ({ at, name })) });
  if (path === '/pc/phones' && m === 'DELETE') {
    await b.delete(AUTH);
    return json({ ok: true });
  }
  if (path === '/pc/everything' && m === 'DELETE') {
    const keys = (await everything(b, '')).map((o) => o.key);
    for (let i = 0; i < keys.length; i += 1000) await b.delete(keys.slice(i, i + 1000));
    return json({ ok: true, deleted: keys.length });
  }
  return fail(404, 'not_found');
}

export async function handle(req: Request, env: Env, site: Site, now = Date.now()): Promise<Response> {
  const { pathname } = new URL(req.url);
  try {
    if (pathname.startsWith('/api/')) return await phoneApi(req, env, pathname, now);
    if (pathname.startsWith('/pc/')) return await pcApi(req, env, pathname, now);
  } catch {
    return fail(500, 'internal');
  }
  const f = site[pathname === '/' ? '/index.html' : pathname];
  if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) return fail(404, 'not_found');
  return new Response(f.body, { headers: { ...SAFE, 'content-type': f.type, 'content-security-policy': CSP, 'cache-control': 'no-cache' } });
}
