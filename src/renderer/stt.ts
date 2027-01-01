// Transcrição de voz dentro do Diretor: o Parakeet (NVIDIA) roda no whisper.cpp, no processo principal
// (src/main/parakeet.ts), nativo, com todos os núcleos do processador. A interface só manda o áudio
// (mono, 16 kHz) e recebe o texto. Nada sai do computador.

import type { SpeechPhrase } from '../core/speechTimes';

export type Transcribe = (audio: Float32Array) => Promise<string>;
/** Uma frase com os tempos (segundos desde o começo do áudio). O fim falta quando a fala é cortada no meio. */
export interface SttSegment {
  start: number | null;
  end: number | null;
  text: string;
}
/** Um trecho de áudio → as frases com os tempos (Legendar pela fala). */
export type TranscribeSegments = (audio: Float32Array) => Promise<SttSegment[]>;
/** Um trecho de áudio → trechos curtos com o tempo de cada palavra, acertado pelo som (src/core/speechTimes.ts). */
export type TranscribePhrases = (audio: Float32Array) => Promise<SpeechPhrase[]>;
export interface Stt {
  run: Transcribe;
  segments: TranscribeSegments;
  phrases: TranscribePhrases;
  device: string;
}

let sttPromise: Promise<Stt> | null = null;

/** Confere o motor e o modelo uma vez por sessão (cada transcrição abre o programa e o fecha no fim). */
export function loadStt(): Promise<Stt> {
  if (!sttPromise) {
    sttPromise = load();
    sttPromise.catch(() => (sttPromise = null));
  }
  return sttPromise;
}

/** Deixa o modelo na memória do sistema (sem esperar): ao começar a gravar, enquanto a pessoa fala. */
export function warmStt(): void {
  void window.diretor?.voiceStart().catch(() => undefined);
}

async function load(): Promise<Stt> {
  const api = window.diretor;
  if (!api) throw new Error('A voz só funciona no aplicativo Diretor.');
  const started = await api.voiceStart();
  if (!started.ok) throw new Error(started.error);
  return {
    device: started.device,
    run: async (audio) => {
      const r = await api.voiceTranscribe(audio);
      if (!r.ok) throw new Error(r.error);
      return r.text;
    },
    segments: async (audio) => {
      const r = await api.voiceSegments(audio);
      if (!r.ok) throw new Error(r.error);
      return r.segments;
    },
    phrases: async (audio) => {
      const r = await api.voicePhrases(audio);
      if (!r.ok) throw new Error(r.error);
      return r.phrases;
    },
  };
}
