// Voz dentro do Diretor: o modelo Parakeet TDT 0.6B v3 (NVIDIA, CC-BY-4.0) roda no computador da pessoa
// pelo whisper.cpp (src/main/parakeet.ts). Este módulo baixa o modelo do Hugging Face uma vez (uns 670 MB),
// com andamento, continuando de onde parou se a internet cair, e confere o tamanho e o SHA-256 no fim.
// Nada da voz sai do computador: o áudio gravado nunca é enviado; só o modelo é baixado.

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { ensureModelFile, type FetchFn } from './modelFile';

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

/**
 * Garante o modelo no disco: baixa o que falta, com andamento, continuando de onde parou (modelFile.ts).
 */
export async function ensureVoiceModel(
  userData: string,
  fetchFn: FetchFn,
  onProgress: (p: VoiceProgress) => void,
  check: { bytes: number; sha256: string } | null = VOICE_MODEL_CHECK,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const files = voiceModelFiles();
  const rootDir = voiceModelRoot(userData);
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const dest = join(rootDir, ...file.split('/'));
    const r = await ensureModelFile(dest, voiceModelUrl(file), 'o modelo de voz', fetchFn, (gotBytes, totalBytes) => onProgress({ file, index: i + 1, total: files.length, gotBytes, totalBytes }), check);
    if (!r.ok) return r;
  }
  return { ok: true };
}
