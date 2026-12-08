// Voz dentro do Diretor: o modelo Whisper (small, quantizado) roda no computador da pessoa,
// pelo onnxruntime na interface. Este módulo cuida da parte do processo principal:
// - baixar o modelo do Hugging Face uma vez (uns 250 MB), com andamento e conferindo o tamanho;
// - servir os arquivos do modelo e do onnxruntime pelo protocolo diretor-asset:// (a interface
//   roda em file://, onde fetch de arquivo não funciona).
// Nada da voz sai do computador: o áudio gravado nunca é enviado; só o modelo é baixado.

import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, normalize, resolve, sep } from 'node:path';

/** O modelo: Whisper small multilíngue em ONNX, quantizado (q8), do espelho oficial do transformers.js. */
export const VOICE_MODEL = 'onnx-community/whisper-small';

/** Os arquivos que o pipeline de voz lê (dtype q8: encoder quantizado + decoder mesclado quantizado). */
export function voiceModelFiles(): string[] {
  return [
    'config.json',
    'generation_config.json',
    'preprocessor_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
  ];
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

/** Pasta do modelo de voz dentro do userData (servida como diretor-asset://modelos/<modelo>/...). */
export const voiceModelDir = (userData: string) => join(userData, 'modelos');

/**
 * Garante o modelo no disco: baixa o que falta, um arquivo por vez, com andamento.
 * `fetchFn` é o net.fetch do Electron (respeita o proxy do sistema).
 */
export async function ensureVoiceModel(
  userData: string,
  fetchFn: (url: string) => Promise<Response>,
  onProgress: (p: VoiceProgress) => void,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const files = voiceModelFiles();
  const rootDir = join(voiceModelDir(userData), ...VOICE_MODEL.split('/'));
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const dest = join(rootDir, ...file.split('/'));
    // Um .onnx pela metade não fica (gravamos num .part e renomeamos), então existir basta.
    if (existsSync(dest) && statSync(dest).size > 0) continue;
    const url = voiceModelUrl(file);
    let res: Response;
    try {
      res = await fetchFn(url);
    } catch (e) {
      return { ok: false, error: `Não consegui baixar o modelo de voz (${file}): ${e instanceof Error ? e.message : e}. Confira a internet e tente de novo.` };
    }
    if (!res.ok || !res.body) return { ok: false, error: `Não consegui baixar o modelo de voz (${file}): o servidor respondeu ${res.status}.` };
    const totalBytes = Number(res.headers.get('content-length') ?? 0);
    mkdirSync(dirname(dest), { recursive: true });
    const tmp = `${dest}.part`;
    try {
      const out = createWriteStream(tmp);
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      let got = 0;
      let lastSent = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.byteLength;
        await new Promise<void>((resolveWrite, rejectWrite) => out.write(value, (err) => (err ? rejectWrite(err) : resolveWrite())));
        // Andamento sem inundar a interface: a cada ~512 KB.
        if (got - lastSent > 512 * 1024) {
          lastSent = got;
          onProgress({ file, index: i + 1, total: files.length, gotBytes: got, totalBytes });
        }
      }
      await new Promise<void>((resolveEnd, rejectEnd) => out.end((err?: Error | null) => (err ? rejectEnd(err) : resolveEnd())));
      if (totalBytes > 0 && got !== totalBytes) throw new Error(`o arquivo veio incompleto (${got} de ${totalBytes} bytes)`);
      renameSync(tmp, dest);
      onProgress({ file, index: i + 1, total: files.length, gotBytes: got, totalBytes: totalBytes || got });
    } catch (e) {
      rmSync(tmp, { force: true });
      return { ok: false, error: `Não consegui baixar o modelo de voz (${file}): ${e instanceof Error ? e.message : e}.` };
    }
  }
  return { ok: true };
}
