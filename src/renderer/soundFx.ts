// Efeitos de som na tela: em quais pedaços o efeito entra, pôr e tirar (com o trecho marcado, o pedaço é dividido
// e o efeito fica só no meio), o "Ouvir" (um pedacinho processado na hora, sem esperar o arquivo inteiro) e o
// andamento do som processado em segundo plano.

import { useEffect, useState } from 'react';
import { clipFxIn, clipGain } from '../core/audio/plan';
import { type ClipSoundFx, soundFxName, soundFxPreset } from '../core/audio/soundFx';
import { sourceOf } from '../core/audio/voice';
import { findClip, isMediaClip, type MediaClip, newId, type Project } from '../core/model';
import type { Op } from '../core/operations';
import { speedOf } from '../core/speed';
import { EPS, MIN_DURATION, round, SAMPLE_RATE, snapToFrame } from '../core/time';
import { marks, playback, session } from './store';
import { markedRange } from './timelineLogic';
import { run, showToast } from './ui';

let open = false;
const listeners = new Set<() => void>();
/** A galeria de efeitos de som aberta ou fechada (o botão Efeitos de som abre e fecha; Esc ou um clique fora fecham). */
export const soundFxGallery = {
  get: () => open,
  set(v: boolean) {
    if (v === open) return;
    open = v;
    for (const fn of listeners) fn();
  },
  toggle: () => soundFxGallery.set(!open),
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** Pedaço que tem som: vídeo (sem ser quadro parado) ou música, de um arquivo com som. */
export function hasSound(p: Project, c: unknown): c is MediaClip {
  const m = c as MediaClip;
  if (!m || !isMediaClip(m) || (m.kind === 'video' && m.freeze)) return false;
  return !!p.media.find((x) => x.id === m.mediaId)?.hasAudio;
}

const overlaps = (c: MediaClip, a: number, b: number) => c.start < b - EPS && c.start + c.duration > a + EPS;

/**
 * Onde o efeito entra: os pedaços com som escolhidos; sem nenhum, o vídeo com som na agulha (ou, com um trecho
 * marcado, os vídeos com som dentro dele). `range` é o trecho marcado que vale (null: o pedaço inteiro).
 */
export function soundTargets(p: Project): { clips: MediaClip[]; range: [number, number] | null } {
  const r = markedRange(marks.get());
  const sel = session.selection.clipIds.map((id) => findClip(p, id)).filter((c): c is MediaClip => hasSound(p, c));
  if (r) {
    const pool = sel.length ? sel : p.clips.filter((c): c is MediaClip => c.kind === 'video' && hasSound(p, c));
    const inside = pool.filter((c) => overlaps(c, r[0], r[1]));
    if (inside.length) return { clips: inside, range: r };
  }
  if (sel.length) return { clips: sel, range: null };
  const t = playback.get().time;
  const under = p.clips.filter((c): c is MediaClip => c.kind === 'video' && hasSound(p, c) && c.start <= t + EPS && t < c.start + c.duration - EPS);
  return { clips: under.slice(0, 1), range: null };
}

/** O efeito em comum dos pedaços (undefined: nenhum; null: misturados). */
export function commonFx(clips: MediaClip[]): ClipSoundFx | null | undefined {
  if (!clips.length) return undefined;
  const k = (c: MediaClip) => (c.soundFx ? `${c.soundFx.preset}|${c.soundFx.amount}` : '');
  if (clips.some((c) => k(c) !== k(clips[0]))) return null;
  return clips[0].soundFx;
}

/**
 * Põe o efeito (ou tira, com null) nos pedaços de agora, num passo só do Ctrl+Z. Com o trecho marcado, cada pedaço
 * é dividido nas bordas do trecho que caem dentro dele, e o efeito fica só na parte de dentro. Devolve os pedaços que
 * ficaram com o efeito (para escolher e ouvir).
 */
export function applySoundFx(fx: Partial<ClipSoundFx> | null): MediaClip[] {
  const p = session.view;
  const { clips, range } = soundTargets(p);
  if (!clips.length) {
    showToast('Escolha na linha do tempo um vídeo ou uma música com som (ou deixe a agulha em cima do vídeo).', true);
    return [];
  }
  const fps = p.settings.fps;
  const ops: Op[] = [];
  const ids: string[] = [];
  for (const c of clips) {
    let id = c.id;
    if (range) {
      const a = snapToFrame(range[0], fps);
      const b = snapToFrame(range[1], fps);
      const end = c.start + c.duration;
      // Divide só onde sobra um pedaço de verdade dos dois lados.
      if (a > c.start + MIN_DURATION + EPS && a < end - MIN_DURATION - EPS) {
        const mid = newId('sfx');
        ops.push({ op: 'splitClip', clipId: id, at: round(a), newId: mid });
        id = mid;
      }
      if (b > Math.max(c.start, a) + MIN_DURATION + EPS && b < end - MIN_DURATION - EPS) ops.push({ op: 'splitClip', clipId: id, at: round(b), newId: newId('sfx') });
    }
    ops.push({ op: 'updateClip', clipId: id, set: { soundFx: fx } });
    ids.push(id);
  }
  const name = fx?.preset ? soundFxName(fx.preset) : null;
  const label = fx === null ? 'Tirar o efeito de som' : name ? `Efeito de som: ${name}` : 'Força do efeito de som';
  if (!run(ops, label)) return [];
  session.setSelection({ clipIds: ids });
  return ids.map((id) => findClip(session.view, id)).filter((c): c is MediaClip => !!c && isMediaClip(c));
}

// ---------- Ouvir ----------

let ctx: AudioContext | null = null;
let playing: AudioBufferSourceNode | null = null;
let asking = 0;
const sampleListeners = new Set<() => void>();
let sampleState: 'idle' | 'loading' | 'playing' = 'idle';
const setSampleState = (s: typeof sampleState) => {
  sampleState = s;
  for (const fn of sampleListeners) fn();
};

/** "Preparando" ou "Tocando" o pedacinho do Ouvir. */
export function useSampleState(): typeof sampleState {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((x) => x + 1);
    sampleListeners.add(fn);
    return () => {
      sampleListeners.delete(fn);
    };
  }, []);
  return sampleState;
}

export function stopSample(): void {
  asking++;
  try {
    playing?.stop();
  } catch {
    /* já parou */
  }
  playing = null;
  setSampleState('idle');
}

/**
 * Toca uns segundos do pedaço com o efeito `fx` (null: sem efeito), a partir da agulha (se ela está dentro dele) ou
 * do começo. O som é o do arquivo inteiro processado: o mesmo da prévia e do MP4.
 */
export async function listenSoundFx(clipId: string, fx: ClipSoundFx | null, secs = 4): Promise<void> {
  const p = session.view;
  const c = findClip(p, clipId);
  const api = window.diretor;
  if (!c || !hasSound(p, c) || !api?.audioFxSample) return;
  const m = p.media.find((x) => x.id === c.mediaId)!;
  stopSample();
  if (playback.get().playing) playback.set({ playing: false });
  const t = playback.get().time;
  const from = t >= c.start && t < c.start + c.duration - 0.3 ? t : c.start;
  const dur = Math.min(secs, c.start + c.duration - from);
  if (dur <= 0.05) return;
  const sp = speedOf(c);
  const probe = { ...c, soundFx: fx ?? undefined } as MediaClip;
  if (!fx) delete probe.soundFx;
  const chain = clipFxIn(p, probe) ?? 'anull';
  const my = ++asking;
  setSampleState('loading');
  const r = await api.audioFxSample(m.path, c.in + (from - c.start) * sp, dur * sp, chain);
  if (my !== asking) return;
  if (!r || r.error || !r.pcm) {
    setSampleState('idle');
    if (r?.error) showToast(`Não deu para ouvir o efeito: ${r.error}`, true);
    return;
  }
  try {
    ctx ??= new AudioContext({ sampleRate: SAMPLE_RATE });
    if (ctx.state === 'suspended') await ctx.resume();
    const pcm = new Int16Array(r.pcm.buffer, r.pcm.byteOffset, Math.floor(r.pcm.byteLength / 2));
    const n = Math.min(Math.floor(pcm.length / 2), Math.round(dur * SAMPLE_RATE));
    const buf = ctx.createBuffer(2, Math.max(1, n), SAMPLE_RATE);
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);
    const g = clipGain(p, c);
    const fade = Math.min(480, n >> 2);
    for (let i = 0; i < n; i++) {
      const w = i < fade ? i / fade : i > n - fade ? (n - i) / fade : 1;
      L[i] = (pcm[i * 2] / 32768) * g * w;
      R[i] = (pcm[i * 2 + 1] / 32768) * g * w;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => {
      if (playing === src) {
        playing = null;
        setSampleState('idle');
      }
    };
    playing = src;
    src.start();
    setSampleState('playing');
  } catch {
    setSampleState('idle');
  }
}

/** Quantos dos sons com efeito destes pedaços ainda estão sendo processados (a prévia toca o original enquanto isso). */
export function useFxBusy(p: Project, clips: MediaClip[]): number {
  const [list, setList] = useState<{ source: string; state: string }[]>([]);
  useEffect(() => {
    const off = window.diretor?.onAudioFx?.(setList);
    return () => {
      off?.();
    };
  }, []);
  const want = new Set(
    clips
      .filter((c) => c.soundFx)
      .map((c) => {
        const chain = clipFxIn(p, c);
        const m = p.media.find((x) => x.id === c.mediaId);
        return m && chain ? sourceOf(m.path, chain) : '';
      }),
  );
  return list.filter((x) => want.has(x.source) && (x.state === 'queued' || x.state === 'working')).length;
}

/** "🤖 Robô 100%" (ou "nenhum"). */
export function fxSummary(fx: ClipSoundFx | undefined): string {
  const d = soundFxPreset(fx?.preset);
  return d && fx ? `${d.icon} ${d.label} ${Math.round(fx.amount)}%` : 'nenhum';
}
