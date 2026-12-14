// Voz dentro do Diretor: o modelo Parakeet TDT 0.6B v3 (NVIDIA, CC-BY-4.0) roda no computador da pessoa
// pelo whisper.cpp (src/main/parakeet.ts). Este módulo baixa o modelo do Hugging Face uma vez (uns 670 MB),
// com andamento, continuando de onde parou se a internet cair, e confere o tamanho e o SHA-256 no fim.
// Nada da voz sai do computador: o áudio gravado nunca é enviado; só o modelo é baixado.

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';

/** De onde vem o modelo: o repositório oficial do ggml (whisper.cpp) no Hugging Face. */
export const VOICE_MODEL = 'ggml-org/parakeet-GGUF';
/** Parakeet v3 em q8_0: medido no Windows, 4x mais rápido que o motor antigo e com acerto igual ou melhor. */
export const VOICE_MODEL_FILE = 'ggml-parakeet-tdt-0.6b-v3-q8_0.bin';
/** O arquivo certo (conferido depois de baixar: um download emendado errado não passa). */
export const VOICE_MODEL_CHECK = { bytes: 668_757_119, sha256: '4d64e9e96c2792186d072fde0034df0ad670cf680a2f53069052ead827fd600e' };

export function voiceModelFiles(): string[] {
  return [VOICE_MODEL_FILE];
}

export function voiceModelUrl(file: string): string {
  return `https://huggingface.co/${VOICE_MODEL}/resolve/main/${file}`;
}

/**
 * Caminho seguro dentro de uma raiz: nega "..", caminho absoluto e barra invertida.
 * Devolve null quando o pedido sai da raiz.
 */
export function safeChildPath(root: string, rel: string): string | null {
  if (!rel || rel.includes('\\') || rel.includes('\0')) return null;
  const full = resolve(root, normalize(rel));
  const base = resolve(root);
  if (full !== base && !full.startsWith(base + sep)) return null;
  return full;
}

export interface VoiceProgress {
  file: string;
  /** Índice do arquivo (1..total). */
  index: number;
  total: number;
  gotBytes: number;
  totalBytes: number;
}

/** Pasta dos modelos de voz dentro do userData. */
export const voiceModelDir = (userData: string) => join(userData, 'modelos');
/** Pasta do modelo atual (o parakeet-cli roda com ela como pasta de trabalho). */
export const voiceModelRoot = (userData: string) => join(voiceModelDir(userData), ...VOICE_MODEL.split('/'));

/** O modelo antigo (Whisper small do transformers.js, uns 250 MB): sai depois que o novo chegou. */
export function removeOldVoiceModels(userData: string): void {
  rmSync(join(voiceModelDir(userData), 'onnx-community'), { recursive: true, force: true });
}

/** "bytes 100-199/1000" → 1000. */
function rangeTotal(h: string | null): number {
  const m = /\/(\d+)\s*$/.exec(h ?? '');
  return m ? Number(m[1]) : 0;
}

/**
 * Garante o modelo no disco: baixa o que falta, com andamento. Se a descarga parar no meio,
 * a próxima continua de onde parou (o .part fica guardado e o servidor manda só o resto).
 * `fetchFn` é o net.fetch do Electron (respeita o proxy do sistema).
 */
async function sha256Of(file: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}

export async function ensureVoiceModel(
  userData: string,
  fetchFn: (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>,
  onProgress: (p: VoiceProgress) => void,
  check: { bytes: number; sha256: string } | null = VOICE_MODEL_CHECK,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const files = voiceModelFiles();
  const rootDir = voiceModelRoot(userData);
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const dest = join(rootDir, ...file.split('/'));
    // Um arquivo pela metade nunca fica com o nome final (gravamos num .part e renomeamos), então existir basta.
    if (existsSync(dest) && statSync(dest).size > 0) continue;
    const tmp = `${dest}.part`;
    const have = existsSync(tmp) ? statSync(tmp).size : 0;
    const url = voiceModelUrl(file);
    let res: Response;
    try {
      res = await fetchFn(url, have > 0 ? { headers: { range: `bytes=${have}-` } } : undefined);
    } catch (e) {
      return { ok: false, error: `Não consegui baixar o modelo de voz: ${e instanceof Error ? e.message : e}. Confira a internet e tente de novo (continua de onde parou).` };
    }
    // 416: o .part já estava completo (ou o arquivo mudou): começa de novo na próxima.
    if (res.status === 416) {
      rmSync(tmp, { force: true });
      return { ok: false, error: 'O download do modelo de voz precisa recomeçar. Tente de novo.' };
    }
    if (!res.ok || !res.body) return { ok: false, error: `Não consegui baixar o modelo de voz: o servidor respondeu ${res.status}. Tente de novo mais tarde.` };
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
            onProgress({ file, index: i + 1, total: files.length, gotBytes: got, totalBytes });
          }
        }
      } finally {
        await new Promise<void>((ok) => out.end(() => ok()));
      }
      if (totalBytes > 0 && got !== totalBytes) throw new Error(`o arquivo veio incompleto (${got} de ${totalBytes} bytes)`);
      if (check && (got !== check.bytes || (await sha256Of(tmp)) !== check.sha256)) {
        rmSync(tmp, { force: true });
        return { ok: false, error: 'O modelo de voz chegou diferente do esperado e foi apagado. Tente de novo.' };
      }
      renameSync(tmp, dest);
      onProgress({ file, index: i + 1, total: files.length, gotBytes: got, totalBytes: totalBytes || got });
    } catch (e) {
      // O que chegou fica no .part: a próxima tentativa continua dali. Só um arquivo maior que o anunciado é jogado fora.
      if (existsSync(tmp) && totalBytes > 0 && statSync(tmp).size > totalBytes) rmSync(tmp, { force: true });
      return { ok: false, error: `Não consegui baixar o modelo de voz: ${e instanceof Error ? e.message : e}. Tente de novo (continua de onde parou).` };
    }
  }
  return { ok: true };
}
