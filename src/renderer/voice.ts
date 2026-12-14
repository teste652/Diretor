// Falar com a IA: grava o microfone e transcreve dentro do próprio Diretor (Parakeet no whisper.cpp, local),
// sem o ditado do Windows. Um clique no microfone (ou Ctrl+Shift+D) grava; outro clique para, transcreve e o
// texto entra na caixa do chat. Na primeira vez, o modelo de voz é baixado (uns 670 MB, uma vez só); o áudio
// nunca sai do computador.
// Com DIRETOR_STT_SIMULADO definido (testes), a transcrição devolve esse texto, sem modelo.

import { useSyncExternalStore } from 'react';
import { type Stt, loadStt, warmStt } from './stt';

export type VoicePhase = 'idle' | 'recording' | 'transcribing';

export interface VoiceState {
  phase: VoicePhase;
  startedAt: number;
  /** Descarga do modelo em andamento (uma vez só). */
  download: { index: number; total: number; gotBytes: number; totalBytes: number } | null;
  /** O que roda a transcrição, quando já carregou: "cpu" (processador). */
  device: string | null;
  error: string | null;
}

const state: VoiceState = { phase: 'idle', startedAt: 0, download: null, device: null, error: null };
let version = 0;
const listeners = new Set<() => void>();
function changed(): void {
  version++;
  for (const fn of listeners) fn();
}

let rec: MediaRecorder | null = null;
let chunks: Blob[] = [];
let stopTimer: ReturnType<typeof setTimeout> | undefined;
/** O modelo pronto (ou o texto simulado), preparado em paralelo com a gravação. */
let ready: Promise<Stt | { simulated: string }> | null = null;
let wired = false;

/**
 * Pré-carrega o modelo: baixa o que falta (com andamento) e abre o pipeline. O mesmo para o microfone do chat e
 * para o Legendar pela fala (src/renderer/autoCaptions.ts): um download e uma sessão só.
 */
export function prepareStt(): Promise<Stt | { simulated: string }> {
  return prepare();
}

function prepare(): Promise<Stt | { simulated: string }> {
  if (ready) return ready;
  const api = window.diretor;
  if (!api) return Promise.reject(new Error('A voz só funciona no aplicativo Diretor.'));
  if (!wired) {
    wired = true;
    api.onVoiceProgress((p) => {
      state.download = p.gotBytes < p.totalBytes || p.index < p.total ? { index: p.index, total: p.total, gotBytes: p.gotBytes, totalBytes: p.totalBytes } : null;
      changed();
    });
  }
  ready = (async () => {
    const cfg = await api.voiceConfig();
    if (cfg.simulated) return { simulated: cfg.simulated };
    const got = await api.voiceEnsureModel();
    state.download = null;
    if (!got.ok) throw new Error(got.error);
    const stt = await loadStt();
    state.device = stt.device;
    changed();
    return stt;
  })();
  ready.catch(() => (ready = null));
  return ready;
}

/** Áudio gravado → mono 16 kHz, como o modelo de voz lê. */
export async function toPcm16k(blob: Blob, decode?: (buf: ArrayBuffer) => Promise<AudioBuffer>): Promise<Float32Array> {
  const buf = await blob.arrayBuffer();
  let decoded: AudioBuffer;
  if (decode) decoded = await decode(buf);
  else {
    const ctx = new AudioContext();
    try {
      decoded = await ctx.decodeAudioData(buf);
    } finally {
      void ctx.close();
    }
  }
  const off = new OfflineAudioContext(1, Math.max(1600, Math.ceil(decoded.duration * 16000)), 16000);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0);
}

async function start(): Promise<void> {
  state.error = null;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    chunks = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.start();
    state.phase = 'recording';
    state.startedAt = Date.now();
    changed();
    // O modelo fica pronto enquanto a pessoa fala (na primeira vez, baixa com andamento).
    prepare()
      .then((s) => 'simulated' in s || warmStt())
      .catch(() => undefined);
    // Ninguém dita por mais de 2 minutos: para sozinho (e transcreve o que tem).
    stopTimer = setTimeout(() => void stop(), 120_000);
  } catch (e) {
    state.phase = 'idle';
    state.error = `Não consegui abrir o microfone: ${e instanceof Error ? e.message : e}. Confira o microfone nas configurações do Windows.`;
    changed();
  }
}

async function stop(): Promise<string | null> {
  const r = rec;
  if (!r) return null;
  rec = null;
  clearTimeout(stopTimer);
  const blob = await new Promise<Blob>((resolve) => {
    r.onstop = () => resolve(new Blob(chunks, { type: r.mimeType || 'audio/webm' }));
    r.stop();
  });
  for (const t of r.stream.getTracks()) t.stop();
  state.phase = 'transcribing';
  changed();
  try {
    const stt = await prepare();
    if ('simulated' in stt) {
      await new Promise((ok) => setTimeout(ok, 200));
      return stt.simulated;
    }
    const audio = await toPcm16k(blob);
    // Silêncio puro (gravação de menos de ~0,3 s): nada a transcrever.
    if (audio.length < 4800) return '';
    return await stt.run(audio);
  } finally {
    state.phase = 'idle';
    changed();
  }
}

export const voice = {
  get: () => state,
  version: () => version,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Pré-carrega o modelo sem gravar (ex.: no primeiro foco do chat). */
  warmup: () => void prepare().catch(() => undefined),
  /**
   * Um clique grava; outro para, transcreve e entrega o texto. Erros vão para `onError`
   * (a gravação nunca lança para o botão).
   */
  async toggle(onText: (text: string) => void, onError: (message: string) => void): Promise<void> {
    if (state.phase === 'transcribing') return;
    if (state.phase === 'recording') {
      try {
        const text = await stop();
        if (text) onText(text);
        else if (text === '') onError('Não ouvi nada: fale perto do microfone e tente de novo.');
      } catch (e) {
        state.error = e instanceof Error ? e.message : String(e);
        changed();
        onError(state.error);
      }
      return;
    }
    await start();
    if (state.error) onError(state.error);
  },
};

export function useVoice(): VoiceState {
  useSyncExternalStore(voice.subscribe, voice.version);
  return state;
}
