// A fala de um vídeo da Mídia ou da linha do tempo, com tempo, para a IA (get_speech): em que segundo cada coisa é
// falada e onde dá para cortar. Usa o motor de voz do Diretor (local; nada sai do computador) janela por janela,
// como o Legendar pela fala, e acerta o tempo de cada palavra pelo som (src/core/speechTimes.ts).
// Com DIRETOR_STT_SIMULADO (testes), cada janela com som vira o texto simulado, com as palavras espalhadas nela.

import { STT_RATE, frameLevels, silentBetween, soundThreshold, speechSpans, speechWindows } from '../core/autoCaptions';
import { type SpeechPhrase, type SpeechWord, joinHeard, shiftPhrases, shortPhrases, timeWords } from '../core/speechTimes';
import type { Project } from '../core/model';
import { timelineAudio } from './autoCaptions';
import { prepareStt } from './voice';

/** O máximo (s) ouvido numa chamada: um vídeo mais longo é lido por partes. */
export const SPEECH_MAX_S = 600;

/** De onde vem a fala: um arquivo da Mídia (tempos do arquivo) ou a linha do tempo (tempos do projeto). */
export type SpeechSource = { kind: 'media'; path: string } | { kind: 'timeline'; project: Project };

export class NoSound extends Error {}

function simulatedPhrases(text: string, piece: Float32Array): SpeechPhrase[] {
  const texts = text.split(/\s+/).filter(Boolean);
  const each = piece.length / STT_RATE / Math.max(1, texts.length);
  const words: SpeechWord[] = texts.map((t, i) => ({ start: i * each, end: (i + 1) * each, text: t }));
  return shortPhrases(timeWords(words, piece, STT_RATE));
}

/**
 * Ouve o trecho [from, to] e devolve os trechos curtos da fala, com os tempos da origem. `alive` falso no meio do
 * caminho (outro projeto aberto, pedido cancelado): devolve null. Sem som nenhum no trecho: NoSound.
 */
export async function hearSpeech(source: SpeechSource, from: number, to: number, alive: () => boolean): Promise<SpeechPhrase[] | null> {
  const api = window.diretor!;
  const stt = await prepareStt();
  if (!alive()) return null;
  let audio: Float32Array;
  if (source.kind === 'media') {
    const got = await api.captionsAudio(source.path, from, to - from);
    if (!alive()) return null;
    if (!got.ok) throw new Error(got.error);
    audio = got.pcm;
  } else {
    const { spans } = speechSpans(source.project, from, to);
    if (!spans.length) throw new NoSound();
    const mixed = await timelineAudio(spans, from, to, alive);
    if (!mixed) return null;
    audio = mixed;
  }
  const levels = frameLevels(audio);
  const thr = soundThreshold(levels);
  const windows = speechWindows(levels, thr);
  if (!windows.length) throw new NoSound();
  let all: SpeechPhrase[] = [];
  for (const [a, b] of windows) {
    // Uma folga para a tela respirar entre uma janela e outra.
    await new Promise((ok) => setTimeout(ok, 0));
    if (!alive()) return null;
    const piece = audio.subarray(Math.round(a * STT_RATE), Math.round(b * STT_RATE));
    const raw = 'simulated' in stt ? simulatedPhrases(stt.simulated, piece) : await stt.phrases(piece);
    if (!alive()) return null;
    // Modelos de voz inventam frases onde não há som nenhum: essas saem.
    const heard = shiftPhrases(raw, a).filter((p) => p.start !== null && !silentBetween(levels, thr, p.start, p.end ?? b));
    all = joinHeard(all, shiftPhrases(heard, from));
  }
  return all;
}
