// Baixar um modelo de IA uma vez, com andamento: se a descarga parar no meio, a próxima continua de onde parou (o .part
// fica guardado e o servidor manda só o resto); no fim, o tamanho e o SHA-256 são conferidos.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';

export type FetchFn = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

/** "bytes 100-199/1000" → 1000. */
function rangeTotal(h: string | null): number {
  const m = /\/(\d+)\s*$/.exec(h ?? '');
  return m ? Number(m[1]) : 0;
}

async function sha256Of(file: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}

/**
 * Garante o arquivo em `dest`. `what`: como ele aparece nos avisos ("o modelo de voz").
 * `fetchFn` é o net.fetch do Electron (respeita o proxy do sistema).
 */
export async function ensureModelFile(
  dest: string,
  url: string,
  what: string,
  fetchFn: FetchFn,
  onProgress: (gotBytes: number, totalBytes: number) => void,
  check: { bytes: number; sha256: string } | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Um arquivo pela metade nunca fica com o nome final (gravamos num .part e renomeamos), então existir basta.
  if (existsSync(dest) && statSync(dest).size > 0) return { ok: true };
  const tmp = `${dest}.part`;
  const have = existsSync(tmp) ? statSync(tmp).size : 0;
  let res: Response;
  try {
    res = await fetchFn(url, have > 0 ? { headers: { range: `bytes=${have}-` } } : undefined);
  } catch (e) {
    return { ok: false, error: `Não consegui baixar ${what}: ${e instanceof Error ? e.message : e}. Confira a internet e tente de novo (continua de onde parou).` };
  }
  // 416: o .part já estava completo (ou o arquivo mudou): começa de novo na próxima.
  if (res.status === 416) {
    rmSync(tmp, { force: true });
    return { ok: false, error: 'O download precisa recomeçar. Tente de novo.' };
  }
  if (!res.ok || !res.body) return { ok: false, error: `Não consegui baixar ${what}: o servidor respondeu ${res.status}. Tente de novo mais tarde.` };
  const resumed = res.status === 206 && have > 0;
  const start = resumed ? have : 0;
  const totalBytes = resumed ? rangeTotal(res.headers.get('content-range')) || have + Number(res.headers.get('content-length') ?? 0) : Number(res.headers.get('content-length') ?? 0);
  mkdirSync(dirname(dest), { recursive: true });
  try {
    const out = createWriteStream(tmp, { flags: resumed ? 'a' : 'w' });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    let got = start;
    let lastSent = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.byteLength;
        await new Promise<void>((ok, fail) => out.write(value, (err) => (err ? fail(err) : ok())));
        // Andamento sem inundar a interface: a cada ~1 MB.
        if (got - lastSent > 1024 * 1024) {
          lastSent = got;
          onProgress(got, totalBytes);
        }
      }
    } finally {
      await new Promise<void>((ok) => out.end(() => ok()));
    }
    if (totalBytes > 0 && got !== totalBytes) throw new Error(`o arquivo veio incompleto (${got} de ${totalBytes} bytes)`);
    if (check && (got !== check.bytes || (await sha256Of(tmp)) !== check.sha256)) {
      rmSync(tmp, { force: true });
      return { ok: false, error: `Não consegui baixar ${what}: o arquivo chegou diferente do esperado e foi apagado. Tente de novo.` };
    }
    renameSync(tmp, dest);
    onProgress(got, totalBytes || got);
  } catch (e) {
    // O que chegou fica no .part: a próxima tentativa continua dali. Só um arquivo maior que o anunciado é jogado fora.
    if (existsSync(tmp) && totalBytes > 0 && statSync(tmp).size > totalBytes) rmSync(tmp, { force: true });
    return { ok: false, error: `Não consegui baixar ${what}: ${e instanceof Error ? e.message : e}. Tente de novo (continua de onde parou).` };
  }
  return { ok: true };
}
