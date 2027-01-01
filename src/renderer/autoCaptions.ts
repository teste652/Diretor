// Legendar pela fala: o botão da linha do tempo transcreve o som do vídeo com o mesmo motor (Parakeet) do microfone
// do chat (local, nada sai do computador) e cria a faixa de legendas com os tempos certos, num passo só do
// desfazer. Cada legenda fica comum, para corrigir o texto ou o tempo uma a uma.
// O trecho é o marcado (I e O) ou o projeto inteiro; as legendas que já estavam nele dão lugar às novas.
// Com DIRETOR_STT_SIMULADO (testes), cada janela com som vira o texto simulado, sem modelo.

import { useSyncExternalStore } from 'react';
import {
  MAX_RANGE_S,
  STT_RATE,
  type Phrase,
  type SpeechSpan,
  audioBlocks,
  autoCaptionOps,
  captionRange,
  captionsIn,
  cuesFromPhrases,
  dropRepeats,
  frameLevels,
  silentBetween,
  soundThreshold,
  speechSpans,
  speechWindows,
  spansKey,
  windowPhrases,
} from '../core/autoCaptions';
import { newId } from '../core/model';
import { marks, session } from './store';
import { markedRange } from './timelineLogic';
import { run, showToast } from './ui';
import { prepareStt } from './voice';
import type { SttSegment } from './stt';

export type AutoCaptionPhase = 'idle' | 'model' | 'audio' | 'listening';

export interface AutoCaptionState {
  phase: AutoCaptionPhase;
  /** Janelas já transcritas e o total (na fase "listening"). */
  done: number;
  total: number;
  /** Quantas legendas a última vez criou (para o teste e para a dica do botão). */
  lastCount: number | null;
}

const state: AutoCaptionState = { phase: 'idle', done: 0, total: 0, lastCount: null };
let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  for (const fn of listeners) fn();
};
const set = (s: Partial<AutoCaptionState>) => {
  Object.assign(state, s);
  changed();
};

/** Cada execução tem um número: cancelar troca o número e a antiga para na próxima janela. */
let job = 0;

/** O som do trecho [t0, t1] como se ouve na linha do tempo (só a voz), em 16 kHz mono. */
export async function timelineAudio(spans: SpeechSpan[], t0: number, t1: number, alive: () => boolean): Promise<Float32Array | null> {
  const api = window.diretor!;
  const buf = new Float32Array(Math.ceil((t1 - t0) * STT_RATE));
  for (const block of audioBlocks(spans)) {
    // Com velocidade, o som já vem esticado como toca na linha do tempo (o pedaço começa no começo do bloco).
    const got = await api.captionsAudio(block.path, block.from, block.duration, block.speed);
    if (!alive()) return null;
    if (!got.ok) throw new Error(got.error);
    for (const s of block.spans) {
      const from = Math.round((s.in - block.from) * STT_RATE);
      const at = Math.round((s.start - t0) * STT_RATE);
      const n = Math.min(Math.round(s.duration * STT_RATE), got.pcm.length - from, buf.length - at);
      for (let i = 0; i < n; i++) buf[at + i] += got.pcm[from + i];
    }
  }
  for (let i = 0; i < buf.length; i++) buf[i] = Math.max(-1, Math.min(1, buf[i]));
  return buf;
}

/** Simulado (testes): a janela inteira com som vira uma frase com o texto da variável (com uma pausa, como o modelo). */
async function simulatedSegments(text: string, seconds: number): Promise<SttSegment[]> {
  await new Promise((ok) => setTimeout(ok, 300));
  return [{ start: 0, end: Math.max(0.3, seconds - 0.05), text }];
}

async function start(): Promise<void> {
  const api = window.diretor;
  if (!api?.captionsAudio) return showToast('Legendar pela fala só funciona no aplicativo Diretor.', true);
  const view = session.view;
  const marked = markedRange(marks.get());
  const [t0, t1] = captionRange(view, marked);
  const where = marked ? 'no trecho marcado' : 'no projeto';
  const { spans, fromMusic } = speechSpans(view, t0, t1);
  if (!spans.length) return showToast(`Não há som para legendar ${where}: ponha na linha do tempo um vídeo com som (e sem mudo).`, true);
  if (t1 - t0 > MAX_RANGE_S) return showToast('Legendar pela fala vai até 1 hora por vez: marque um trecho (I e O) e legende por partes.', true);
  const track = view.tracks.find((t) => t.kind === 'captions');
  if (track?.locked) return showToast('A faixa Legendas está travada. Destrave a faixa para legendar pela fala.', true);
  const old = captionsIn(view, t0, t1).length;
  if (old && !confirm(`Já ${old === 1 ? 'há 1 legenda' : `há ${old} legendas`} ${where}. Trocar pelas legendas da fala? (Ctrl+Z desfaz)`)) return;

  const me = ++job;
  // Outro projeto aberto no meio do caminho: esta transcrição não vale mais para ele.
  const loads = session.loads;
  const alive = () => job === me && session.loads === loads;
  const key = spansKey(spans);
  set({ phase: 'model', done: 0, total: 0 });
  try {
    const stt = await prepareStt();
    if (!alive()) return;
    set({ phase: 'audio' });
    const audio = await timelineAudio(spans, t0, t1, alive);
    if (!audio) return;
    const levels = frameLevels(audio);
    const thr = soundThreshold(levels);
    const windows = speechWindows(levels, thr);
    if (!windows.length) {
      set({ phase: 'idle' });
      return showToast(`Não ouvi fala ${where}: o som está baixo demais ou mudo.`, true);
    }
    set({ phase: 'listening', done: 0, total: windows.length });
    const phrases: Phrase[] = [];
    for (const [a, b] of windows) {
      // Uma folga para a tela desenhar o andamento entre uma janela e outra.
      await new Promise((ok) => setTimeout(ok, 0));
      if (!alive()) return;
      const piece = audio.subarray(Math.round(a * STT_RATE), Math.round(b * STT_RATE));
      const raw = 'simulated' in stt ? await simulatedSegments(stt.simulated, b - a) : await stt.segments(piece);
      if (!alive()) return;
      // Modelos de voz inventam frases onde não há som nenhum: essas saem.
      for (const p of windowPhrases(raw, a, b - a)) if (!silentBetween(levels, thr, p.start, p.end)) phrases.push({ ...p, start: p.start + t0, end: p.end + t0 });
      set({ done: state.done + 1 });
    }
    const now = session.view;
    if (spansKey(speechSpans(now, t0, t1).spans) !== key) {
      set({ phase: 'idle' });
      return showToast('O vídeo mudou enquanto eu ouvia a fala. Clique em Legendar pela fala de novo.', true);
    }
    const cues = cuesFromPhrases(dropRepeats(phrases), now.settings.fps, t0, t1);
    set({ phase: 'idle' });
    if (!cues.length) return showToast(`Não reconheci fala ${where}.`, true);
    const ops = autoCaptionOps(now, cues, t0, t1, () => newId('cap'));
    if (!run(ops, 'Legendar pela fala')) return;
    session.setSelection({ clipIds: [] });
    set({ lastCount: cues.length });
    showToast(
      `${cues.length === 1 ? '1 legenda criada' : `${cues.length} legendas criadas`} pela fala${fromMusic ? ' (da faixa Música)' : ''}. Clique numa para corrigir o texto; Ctrl+Z desfaz.`,
    );
  } catch (e) {
    if (job !== me) return; // cancelado: outra execução pode já estar andando
    set({ phase: 'idle' });
    if (session.loads === loads) showToast(`Não consegui legendar pela fala: ${e instanceof Error ? e.message : String(e)}`, true);
  } finally {
    // Cancelado já voltou ao normal; outro projeto aberto (ou erro) também volta.
    if (job === me && state.phase !== 'idle') set({ phase: 'idle' });
  }
}

export const autoCaptions = {
  get: () => state,
  version: () => version,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  busy: () => state.phase !== 'idle',
  /** O botão: começa; trabalhando, cancela. */
  toggle(): void {
    if (state.phase !== 'idle') return this.cancel();
    void start();
  },
  cancel(): void {
    if (state.phase === 'idle') return;
    job++;
    set({ phase: 'idle', done: 0, total: 0 });
    showToast('Legendar pela fala cancelado.');
  },
};

export function useAutoCaptions(): AutoCaptionState {
  useSyncExternalStore(autoCaptions.subscribe, autoCaptions.version);
  return state;
}
