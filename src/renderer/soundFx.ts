// Efeitos de som na tela: onde o efeito entra, pôr e tirar, o "Ouvir" (um pedacinho processado na hora, sem esperar o
// arquivo inteiro) e o andamento do som processado em segundo plano.
//
// Dois jeitos: DENTRO de um pedaço (o escolhido; com um trecho marcado, só nesse trecho do pedaço, que se ajusta depois
// pela barrinha do efeito dentro dele) ou POR FORA, um bloco na faixa Efeitos de som que pega todos os sons do trecho
// (sem nada escolhido: no trecho marcado ou 5 s a partir da agulha; arrastar o efeito da galeria também, ver fxDrag.ts).

import { useEffect, useMemo, useState } from 'react';
import { clipFxIn, clipGain, compileAudioPlan } from '../core/audio/plan';
import { type ClipSoundFx, soundFxName, soundFxPreset } from '../core/audio/soundFx';
import { findClip, isMediaClip, type MediaClip, newId, type Project, type SfxClip } from '../core/model';
import type { Op } from '../core/operations';
import { speedOf } from '../core/speed';
import { EPS, round, SAMPLE_RATE, snapToFrame } from '../core/time';
import { marks, playback, session } from './store';
import { markedRange } from './timelineLogic';
import { run, showToast } from './ui';

let open = false;
let wantedTab: 'meus' | 'prontos' | 'internet' | null = null;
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
  /** Abre direto numa aba (o botão de sons da Mídia). */
  openAt(tab: 'meus' | 'prontos' | 'internet') {
    wantedTab = tab;
    if (open) soundFxGallery.set(false);
    soundFxGallery.set(true);
  },
  /** A aba pedida por `openAt`, uma vez só. */
  wanted() {
    const t = wantedTab;
    wantedTab = null;
    return t;
  },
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

/** Os 5 s de um bloco novo (ou até o fim do vídeo, se faltar menos). */
const BLOCK_SECS = 5;

/**
 * Onde o efeito entra:
 * - `block`: o bloco da faixa Efeitos de som escolhido (o clique troca o modelo dele);
 * - `clips`: os pedaços com som escolhidos, por dentro (`range`: o trecho marcado que pega eles; null: o pedaço inteiro);
 * - `lane`: sem nada escolhido, um bloco novo na faixa Efeitos de som, no trecho marcado ou 5 s a partir da agulha.
 */
export function soundTargets(p: Project): { clips: MediaClip[]; range: [number, number] | null; block: SfxClip | null; lane: [number, number] | null } {
  const r = markedRange(marks.get());
  const chosen = session.selection.clipIds.map((id) => findClip(p, id));
  const block = chosen.find((c): c is SfxClip => c?.kind === 'sfx') ?? null;
  if (block) return { clips: [], range: null, block, lane: null };
  const sel = chosen.filter((c): c is MediaClip => hasSound(p, c));
  if (sel.length) {
    const inside = r ? sel.filter((c) => overlaps(c, r[0], r[1])) : [];
    return inside.length ? { clips: inside, range: r, block: null, lane: null } : { clips: sel, range: null, block: null, lane: null };
  }
  if (r) return { clips: [], range: null, block: null, lane: r };
  const t = snapToFrame(playback.get().time, p.settings.fps);
  const end = Math.max(...p.clips.map((c) => c.start + c.duration), 0);
  return { clips: [], range: null, block: null, lane: [t, end - t > 0.5 ? Math.min(end, t + BLOCK_SECS) : t + BLOCK_SECS] };
}

/** O efeito em comum dos pedaços (undefined: nenhum; null: misturados). */
export function commonFx(clips: MediaClip[]): ClipSoundFx | null | undefined {
  if (!clips.length) return undefined;
  const k = (c: MediaClip) => (c.soundFx ? `${c.soundFx.preset}|${c.soundFx.amount}` : '');
  if (clips.some((c) => k(c) !== k(clips[0]))) return null;
  return clips[0].soundFx;
}

/** O pedaço com som que o Ouvir toca para um bloco de fora: o que está na agulha (dentro do bloco) ou no começo dele. */
export function soundUnder(p: Project, b: SfxClip): MediaClip | null {
  const t = playback.get().time;
  const at = t >= b.start && t < b.start + b.duration ? t : b.start;
  const list = p.clips.filter((c): c is MediaClip => hasSound(p, c) && overlaps(c, b.start, b.start + b.duration));
  return list.find((c) => c.start <= at + EPS && at < c.start + c.duration - EPS) ?? list[0] ?? null;
}

/**
 * Põe o efeito (ou tira, com null) onde soundTargets diz, num passo só do Ctrl+Z. Por dentro, com o trecho marcado, o
 * efeito fica só na parte do pedaço que está dentro dele (from/to). Devolve o que tocar no Ouvir (o pedaço e o efeito).
 */
export function applySoundFx(fx: Partial<ClipSoundFx> | null): { clipId: string; fx: ClipSoundFx | null } | null {
  const p = session.view;
  const { clips, range, block, lane } = soundTargets(p);
  const name = fx?.preset ? soundFxName(fx.preset) : null;
  if (block) {
    if (fx === null) {
      if (run([{ op: 'removeClip', clipId: block.id }], 'Tirar o efeito de som')) session.setSelection({ clipIds: [] });
      return null;
    }
    if (!run([{ op: 'updateClip', clipId: block.id, set: { soundFx: fx } }], name ? `Efeito de som: ${name}` : 'Força do efeito de som')) return null;
    const b = findClip(session.view, block.id);
    const under = b?.kind === 'sfx' ? soundUnder(session.view, b) : null;
    return under && b?.kind === 'sfx' ? { clipId: under.id, fx: b.soundFx } : null;
  }
  if (lane) {
    if (!fx?.preset) return null;
    const id = newId('sfx');
    const fps = p.settings.fps;
    const at = snapToFrame(lane[0], fps);
    const op: Op = { op: 'addSoundEffect', effect: fx.preset, at: round(at), duration: round(snapToFrame(lane[1], fps) - at), id, ...(fx.amount !== undefined ? { amount: fx.amount } : {}) };
    if (!run([op], `Efeito de som: ${name}`)) return null;
    session.setSelection({ clipIds: [id] });
    const b = findClip(session.view, id);
    const under = b?.kind === 'sfx' ? soundUnder(session.view, b) : null;
    return under && b?.kind === 'sfx' ? { clipId: under.id, fx: b.soundFx } : null;
  }
  if (!clips.length) return null;
  const fps = p.settings.fps;
  const ops: Op[] = [];
  for (const c of clips) {
    let set: Partial<ClipSoundFx> | null = fx;
    if (fx && range) {
      // Só no trecho marcado (em segundos do começo do pedaço; o resto do pedaço fica sem o efeito).
      const a = Math.max(0, snapToFrame(range[0], fps) - c.start);
      const b = Math.min(c.duration, snapToFrame(range[1], fps) - c.start);
      set = { ...fx, from: round(a), to: round(b) };
    }
    ops.push({ op: 'updateClip', clipId: c.id, set: { soundFx: set } });
  }
  const label = fx === null ? 'Tirar o efeito de som' : name ? `Efeito de som: ${name}` : 'Força do efeito de som';
  if (!run(ops, label)) return null;
  session.setSelection({ clipIds: clips.map((c) => c.id) });
  const first = findClip(session.view, clips[0].id);
  return first && isMediaClip(first) ? { clipId: first.id, fx: first.soundFx ?? null } : null;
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

/**
 * Quantos dos sons com efeito destes pedaços (ou debaixo deste bloco) ainda estão sendo processados (a prévia toca o
 * original enquanto isso). As fontes são as do plano do som: um pedaço com efeito num trecho, ou debaixo de um bloco,
 * tem mais de uma.
 */
export function useFxBusy(p: Project, clips: MediaClip[], block: SfxClip | null = null): number {
  const [list, setList] = useState<{ source: string; state: string }[]>([]);
  useEffect(() => {
    const off = window.diretor?.onAudioFx?.(setList);
    return () => {
      off?.();
    };
  }, []);
  const ids = clips.map((c) => c.id).join();
  const want = useMemo(() => {
    const set = new Set<string>();
    if (!ids && !block) return set;
    const mine = new Set(ids.split(','));
    for (const s of compileAudioPlan(p).segments) {
      if (!s.clipId || !s.source.includes('#')) continue;
      const hit = block ? s.tl0 < Math.round((block.start + block.duration) * SAMPLE_RATE) && s.tl0 + s.n > Math.round(block.start * SAMPLE_RATE) : mine.has(s.clipId);
      if (hit) set.add(s.source);
    }
    return set;
  }, [p, ids, block]);
  if (!want.size) return 0;
  return list.filter((x) => want.has(x.source) && (x.state === 'queued' || x.state === 'working')).length;
}

/** Segundos curtos: "2,5 s". */
const secs = (v: number) => `${(Math.round(v * 10) / 10).toFixed(1).replace('.', ',')} s`;

/** "🤖 Robô 100%" (ou "nenhum"); num trecho do pedaço, "🤖 Robô 100% · 2,0 s a 4,0 s" (do começo do pedaço). */
export function fxSummary(fx: ClipSoundFx | undefined): string {
  const d = soundFxPreset(fx?.preset);
  if (!d || !fx) return 'nenhum';
  const span = fx.from !== undefined || fx.to !== undefined ? ` · ${secs(fx.from ?? 0)} a ${fx.to !== undefined ? secs(fx.to) : 'fim'}` : '';
  return `${d.icon} ${d.label} ${Math.round(fx.amount)}%${span}`;
}
