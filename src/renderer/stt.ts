// Transcrição de voz dentro do Diretor: o Whisper (small, quantizado) rodando no computador,
// pelo transformers.js + onnxruntime. Os arquivos do modelo e do onnxruntime chegam pelo
// protocolo diretor-asset:// (a interface roda em file://, onde fetch de arquivo não funciona).
// O transformers.js é um import dinâmico: só entra na memória quando a pessoa usa a voz.
// Tenta a placa de vídeo (WebGPU) e, sem ela, cai para o processador (mais lento, funciona igual).

export type Transcribe = (audio: Float32Array) => Promise<string>;
/** Uma frase com os tempos (segundos desde o começo do áudio). O fim falta quando a fala é cortada no meio. */
export interface SttSegment {
  start: number | null;
  end: number | null;
  text: string;
}
/** Até 30 s de áudio → as frases com os tempos (Legendar pela fala). */
export type TranscribeSegments = (audio: Float32Array) => Promise<SttSegment[]>;
export interface Stt {
  run: Transcribe;
  segments: TranscribeSegments;
  device: string;
}

const ORT_BASE = 'diretor-asset://ort/';

// O ONNX Runtime pode descartar WebGPU e continuar com WASM na mesma sessão.
// Se a primeira sessão rejeitar, o Transformers.js 4.3.2 propaga a rejeição às
// tentativas seguintes. Mantenha as saídas na CPU para funcionar em ambos os casos.
const STT_SESSION = { device: 'wasm' as const, session_options: { executionProviders: ['webgpu', 'wasm'] } };

let sttPromise: Promise<Stt> | null = null;

export function loadStt(model: string): Promise<Stt> {
  if (!sttPromise) {
    sttPromise = load(model);
    sttPromise.catch(() => (sttPromise = null));
  }
  return sttPromise;
}

async function load(model: string): Promise<Stt> {
  const { env, pipeline } = await sttRuntime();
  const asr = await pipeline('automatic-speech-recognition', model, { ...STT_SESSION, dtype: 'q8' });
  const device = env.backends.onnx.webgpu?.device ? 'webgpu' : 'wasm';
  // Uma transcrição por vez na mesma sessão (o microfone do chat e as legendas podem pedir juntos).
  let line: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = line.then(fn, fn);
    line = next.catch(() => undefined);
    return next;
  };
  const run: Transcribe = (audio) =>
    serial(async () => {
      const out = await asr(audio, { language: 'portuguese', task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 });
      const text = Array.isArray(out) ? out.map((o) => o.text ?? '').join(' ') : ((out as { text?: string }).text ?? '');
      return text.trim();
    });
  // Frases com tempo (os marcadores de tempo do próprio Whisper). Sem chunk_length_s: quem chama manda até 30 s.
  const segments: TranscribeSegments = (audio) =>
    serial(async () => {
      const out = await asr(audio, { language: 'portuguese', task: 'transcribe', return_timestamps: true });
      const one = (Array.isArray(out) ? out[0] : out) as { text?: string; chunks?: { timestamp?: [number | null, number | null]; text?: string }[] };
      if (!one.chunks?.length) return one.text?.trim() ? [{ start: 0, end: null, text: one.text }] : [];
      return one.chunks.map((c) => ({ start: c.timestamp?.[0] ?? null, end: c.timestamp?.[1] ?? null, text: c.text ?? '' }));
    });
  return { run, segments, device };
}

/** A mesma configuração para a voz e para o teste do motor real, antes da primeira sessão. */
async function sttRuntime() {
  const transformers = await import('@huggingface/transformers');
  const { env } = transformers;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = 'diretor-asset://modelos/';
  env.useBrowserCache = false; // o "cache" é o disco (userData/modelos), servido pelo protocolo
  // O cache WASM é independente do cache de modelos no transformers v4. Ele troca
  // o .mjs local por blob:file://, bloqueado pelo script-src 'self' do Diretor.
  // Os arquivos já vêm no app: importe direto pelo protocolo, sem criar um blob.
  env.useWasmCache = false;
  const wasm = (env.backends as { onnx?: { wasm?: Record<string, unknown> } }).onnx?.wasm;
  if (wasm) {
    // Os mesmos arquivos que o transformers.js escolheria no CDN, servidos de dentro do app.
    wasm.wasmPaths = { mjs: `${ORT_BASE}ort-wasm-simd-threaded.asyncify.mjs`, wasm: `${ORT_BASE}ort-wasm-simd-threaded.asyncify.wasm` };
    // Um thread: em file:// não há SharedArrayBuffer, e threads criariam workers de outro esquema.
    wasm.numThreads = 1;
    wasm.proxy = false;
  }
  return transformers;
}

/** Para o teste de ponta a ponta: o onnxruntime chega pelo protocolo (fetch + import de módulo). */
export async function sttInfra(): Promise<{ wasmBytes: number; mjs: boolean; model404: boolean; inference: boolean }> {
  const wasmRes = await fetch(`${ORT_BASE}ort-wasm-simd-threaded.asyncify.wasm`);
  const wasmBytes = wasmRes.ok ? (await wasmRes.arrayBuffer()).byteLength : 0;
  const m = await import(/* @vite-ignore */ `${ORT_BASE}ort-wasm-simd-threaded.asyncify.mjs`).catch(() => null);
  const missing = await fetch('diretor-asset://modelos/nao-existe/config.json');
  // Modelo Identity de poucos bytes criado pelo roteiro no perfil temporário. Passar pelo
  // AutoModel é essencial: só importar o .mjs não exercita o cache WASM do transformers.
  const { AutoModel, Tensor } = await sttRuntime();
  const model = await AutoModel.from_pretrained('diretor-test-stt', { ...STT_SESSION, dtype: 'fp32' });
  let inference = false;
  try {
    const result = await model({ input_ids: new Tensor('int64', [7n, 11n], [1, 2]) });
    const values = result.last_hidden_state.data;
    inference = values.length === 2 && values[0] === 7n && values[1] === 11n;
  } finally {
    await model.dispose();
  }
  return { wasmBytes, mjs: !!m && typeof (m as { default?: unknown }).default === 'function', model404: missing.status === 404, inference };
}
