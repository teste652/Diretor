// Uma Cloudflare de mentira para os testes: a API que o Diretor usa para pôr a caixa do celular no ar, e a própria caixa,
// rodando o arquivo que o Diretor mandou (dist/phone/worker.js) com um R2 na memória.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** O R2 na memória, com o pedaço da API que a caixa usa. */
export function memoryBucket() {
  const files = new Map();
  const uploads = new Map();
  const bytes = async (v) => (v == null ? new Uint8Array() : new Uint8Array(await new Response(v).arrayBuffer()));
  const bucket = {
    files,
    head: async (k) => (files.has(k) ? { size: files.get(k).length } : null),
    get: async (k, o) => {
      const f = files.get(k);
      if (!f) return null;
      const part = o?.range ? f.subarray(o.range.offset, o.range.offset + o.range.length) : f;
      return { size: f.length, body: new Response(part).body, text: async () => new TextDecoder().decode(part) };
    },
    // slow = { key, ms }: a gravação desse arquivo demora (para o teste de um envio que ainda está a caminho).
    slow: null,
    put: async (k, v) => {
      const data = await bytes(v);
      if (bucket.slow?.key === k) await new Promise((ok) => setTimeout(ok, bucket.slow.ms));
      files.set(k, data);
    },
    createMultipartUpload: async (key) => {
      const uploadId = `envio${uploads.size + 1}`;
      uploads.set(uploadId, { key, parts: new Map() });
      return { uploadId };
    },
    resumeMultipartUpload: (key, id) => {
      const up = uploads.get(id);
      if (up?.key !== key) throw new Error('NoSuchUpload');
      return {
        uploadPart: async (n, v) => (up.parts.set(n, await bytes(v)), { partNumber: n, etag: `e${n}` }),
        complete: async (parts) => {
          // Como no R2: as partes, fora a última, têm no mínimo 5 MB e o mesmo tamanho.
          const all = parts.map((p) => up.parts.get(p.partNumber));
          if (all.some((x) => !x) || all.slice(0, -1).some((x) => x.length < 5 << 20 || x.length !== all[0].length)) throw new Error('EntityTooSmall');
          files.set(key, new Uint8Array(Buffer.concat(all)));
          uploads.delete(id);
        },
        abort: async () => void uploads.delete(id),
      };
    },
    uploads,
    delete: async (k) => void [k].flat().forEach((x) => files.delete(x)),
    list: async ({ prefix = '', limit = 1000 }) => {
      const keys = [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
      return { objects: keys.slice(0, limit).map((key) => ({ key, size: files.get(key).length })), truncated: keys.length > limit, cursor: '' };
    },
  };
  return bucket;
}

const bodyOf = async (req) => {
  const parts = [];
  for await (const c of req) parts.push(c);
  return Buffer.concat(parts);
};
const listen = (fn) =>
  new Promise((ok) => {
    const s = createServer((req, res) => fn(req, res).catch((e) => (res.writeHead(500), res.end(String(e?.stack ?? e)))));
    s.listen(0, '127.0.0.1', () => ok({ server: s, url: `http://127.0.0.1:${s.address().port}` }));
  });

/** token: o que a API aceita. r2: o R2 já está ativo na conta. */
export async function fakeCloudflare({ token = 'token-de-teste', r2 = true, accounts = [{ id: 'conta1', name: 'Conta de teste' }] } = {}) {
  const bucket = memoryBucket();
  const state = { token, r2, accounts, bucketMade: false, subdomain: null, script: null, enabled: false, uploads: 0, calls: [], bucket };
  let env = null;

  const box = await listen(async (req, res) => {
    if (!state.script || !state.enabled) return res.writeHead(404).end('sem caixa');
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await bodyOf(req);
    const r = await state.script.fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: body?.length ? body : undefined }), env);
    // O navegador do teste não está em https: o cookie perde o Secure só aqui.
    const headers = Object.fromEntries([...r.headers].map(([k, v]) => [k, k === 'set-cookie' ? v.replace('; Secure', '') : v]));
    res.writeHead(r.status, headers);
    res.end(Buffer.from(await r.arrayBuffer()));
  });

  const api = await listen(async (req, res) => {
    const path = req.url.replace(/^\/client\/v4/, '').split('?')[0];
    const raw = await bodyOf(req);
    state.calls.push(`${req.method} ${path}`);
    const send = (status, result, error) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: !error, errors: error ? [error] : [], messages: [], result: result ?? null }));
    };
    if (req.headers.authorization !== `Bearer ${state.token}`) return send(403, null, { code: 9109, message: 'Invalid access token' });
    if (path === '/accounts') return send(200, state.accounts);
    const at = /^\/accounts\/(\w+)(\/.*)$/.exec(path);
    if (!at || !state.accounts.some((a) => a.id === at[1])) return send(404, null, { code: 7003, message: 'Could not route' });
    const op = `${req.method} ${at[2]}`;
    if (op.includes('/r2/') && !state.r2) return send(403, null, { code: 10042, message: 'Please enable R2 through the Cloudflare Dashboard.' });
    if (op === 'POST /r2/buckets') {
      if (state.bucketMade) return send(409, null, { code: 10004, message: 'The bucket you tried to create already exists, and you own it.' });
      state.bucketMade = true;
      return send(200, { name: JSON.parse(raw).name });
    }
    if (/^DELETE \/r2\/buckets\//.test(op)) return bucket.files.size ? send(409, null, { code: 10008, message: 'The bucket you tried to delete is not empty.' }) : ((state.bucketMade = false), send(200, {}));
    if (op === 'GET /workers/subdomain') return state.subdomain ? send(200, { subdomain: state.subdomain }) : send(404, null, { code: 10007, message: 'This account does not have a workers.dev subdomain.' });
    if (op === 'PUT /workers/subdomain') return (state.subdomain = JSON.parse(raw).subdomain), send(200, { subdomain: state.subdomain });
    if (/^PUT \/workers\/scripts\/[\w-]+$/.test(op)) {
      const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData();
      const meta = JSON.parse(await new Response(form.get('metadata')).text());
      const file = join(mkdtempSync(join(tmpdir(), 'caixa-')), 'worker.mjs');
      writeFileSync(file, Buffer.from(await form.get(meta.main_module).arrayBuffer()));
      env = Object.fromEntries(meta.bindings.map((b) => [b.name, b.type === 'r2_bucket' ? bucket : b.text]));
      state.script = (await import(pathToFileURL(file).href)).default;
      state.uploads += 1;
      return send(200, {});
    }
    if (/^POST \/workers\/scripts\/[\w-]+\/subdomain$/.test(op)) return (state.enabled = JSON.parse(raw).enabled), send(200, {});
    if (/^DELETE \/workers\/scripts\/[\w-]+$/.test(op)) return (state.script = null), (state.enabled = false), send(200, {});
    return send(404, null, { code: 7003, message: `Could not route ${op}` });
  });

  return { ...state, state, apiUrl: `${api.url}/client/v4`, boxUrl: box.url, bucket, close: () => (api.server.close(), box.server.close()) };
}
