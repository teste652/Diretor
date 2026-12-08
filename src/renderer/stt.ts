// Transcrição de voz dentro do Diretor: o Whisper (small, quantizado) rodando no computador,
// pelo transformers.js + onnxruntime. Os arquivos do modelo e do onnxruntime chegam pelo
// protocolo diretor-asset:// (a interface roda em file://, onde fetch de arquivo não funciona).
// O transformers.js é um import dinâmico: só entra na memória quando a pessoa usa a voz.
// Tenta a placa de vídeo (WebGPU) e, sem ela, cai para o processador (mais lento, funciona igual).

export type Transcribe = (audio: Float32Array) => Promise<string>;

const ORT_BASE = 'diretor-asset://ort/';

let sttPromise: Promise<{ run: Transcribe; device: string }> | null = null;

export function loadStt(model: string): Promise<{ run: Transcribe; device: string }> {
  if (!sttPromise) {
    sttPromise = load(model);
    sttPromise.catch(() => (sttPromise = null));
  }
  return sttPromise;
}

async function load(model: string): Promise<{ run: Transcribe; device: string }> {
  const { env, pipeline } = await import('@huggingface/transformers');
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = 'diretor-asset://modelos/';
  env.useBrowserCache = false; // o "cache" é o disco (userData/modelos), servido pelo protocolo
  const wasm = (env.backends as { onnx?: { wasm?: Record<string, unknown> } }).onnx?.wasm;
  if (wasm) {
    // Os mesmos arquivos que o transformers.js escolheria no CDN, servidos de dentro do app.
    wasm.wasmPaths = { mjs: `${ORT_BASE}ort-wasm-simd-threaded.asyncify.mjs`, wasm: `${ORT_BASE}ort-wasm-simd-threaded.asyncify.wasm` };
    // Um thread: em file:// não há SharedArrayBuffer, e threads criariam workers de outro esquema.
    wasm.numThreads = 1;
    wasm.proxy = false;
  }
  const make = (device: 'webgpu' | 'wasm') => pipeline('automatic-speech-recognition', model, { dtype: 'q8', device });
  let asr: Awaited<ReturnType<typeof make>>;
  let device = 'webgpu';
  try {
    asr = await make('webgpu');
  } catch {
    device = 'wasm';
    asr = await make('wasm');
  }
  const run: Transcribe = async (audio) => {
    const out = await asr(audio, { language: 'portuguese', task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 });
    const text = Array.isArray(out) ? out.map((o) => o.text ?? '').join(' ') : ((out as { text?: string }).text ?? '');
    return text.trim();
  };
  return { run, device };
}

/** Para o teste de ponta a ponta: o onnxruntime chega pelo protocolo (fetch + import de módulo). */
export async function sttInfra(): Promise<{ wasmBytes: number; mjs: boolean; model404: boolean }> {
  const wasmRes = await fetch(`${ORT_BASE}ort-wasm-simd-threaded.asyncify.wasm`);
  const wasmBytes = wasmRes.ok ? (await wasmRes.arrayBuffer()).byteLength : 0;
  const m = await import(/* @vite-ignore */ `${ORT_BASE}ort-wasm-simd-threaded.asyncify.mjs`).catch(() => null);
  const missing = await fetch('diretor-asset://modelos/nao-existe/config.json');
  return { wasmBytes, mjs: !!m && typeof (m as { default?: unknown }).default === 'function', model404: missing.status === 404 };
}
