// Rastreio na interface: cada pedido vira uma tarefa em segundo plano no processo principal (com andamento e cancelar),
// e o caminho pronto fica em `trackStore`, onde a operação followTrack (da pessoa ou do Claude) o lê para criar os
// pontos de animação. Um vídeo tem no máximo um rastreio "atual" (o último pedido) para o painel mostrar.

import { useSyncExternalStore } from 'react';
import { type MediaItem, type Project, type VideoClip, findClip } from '../core/model';
import { maskAt } from '../core/mask';
import { type TrackData, trackStore } from '../core/tracking';
import { sourceEnd, toSource, toTimeline } from '../core/speed';

export type TrackState = 'running' | 'done' | 'error' | 'cancelled';

export interface TrackJob {
  id: string;
  clipId: string;
  mediaId: string;
  /** Assinatura do pedido (arquivo, quadro, trecho e região): pedir igual devolve a mesma tarefa. */
  key: string;
  state: TrackState;
  /** Andamento, de 0 a 1. */
  done: number;
  message?: string;
  track?: TrackData;
  /** Termina quando a tarefa termina (de qualquer jeito). */
  finished: Promise<TrackJob>;
}

/** Região do objeto: centro, largura e altura em frações do quadro do vídeo. */
export type Region = { x: number; y: number; w: number; h: number };

const jobs = new Map<string, TrackJob>();
const byClip = new Map<string, string>();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};
let seq = 0;
let progressOff: (() => void) | null = null;

function listenProgress(): void {
  if (progressOff || !window.diretor?.onTrackProgress) return;
  progressOff = window.diretor.onTrackProgress(({ id, done }) => {
    const j = jobs.get(id);
    if (!j || j.state !== 'running') return;
    j.done = Math.max(j.done, Math.min(1, done));
    emit();
  });
}

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** A região que a máscara do clipe marca no instante `t` da linha do tempo, cortada no quadro (null: fora dele). */
export function regionFromMask(c: VideoClip, t: number): Region | null {
  const g = maskAt(c, t);
  if (!g) return null;
  return clampRegion({ x: 0.5 + g.cx, y: 0.5 + g.cy, w: g.w, h: g.h });
}

/** Corta a região no quadro; muito pequena (ou de fora) é null. */
export function clampRegion(r: Region): Region | null {
  if (![r.x, r.y, r.w, r.h].every(Number.isFinite)) return null;
  const x0 = Math.max(0, r.x - Math.abs(r.w) / 2);
  const x1 = Math.min(1, r.x + Math.abs(r.w) / 2);
  const y0 = Math.max(0, r.y - Math.abs(r.h) / 2);
  const y1 = Math.min(1, r.y + Math.abs(r.h) / 2);
  if (x1 - x0 < 0.01 || y1 - y0 < 0.01) return null;
  return { x: r4((x0 + x1) / 2), y: r4((y0 + y1) / 2), w: r4(x1 - x0), h: r4(y1 - y0) };
}

/** O instante da linha do tempo dentro do clipe (o último quadro, se passou do fim). */
export function clampToClip(p: Project, c: VideoClip, t: number): number {
  const frame = 1 / p.settings.fps;
  return Math.min(c.start + Math.max(0, c.duration - frame), Math.max(c.start, t));
}

function finish(j: TrackJob, state: TrackState, extra: Partial<TrackJob> = {}): TrackJob {
  Object.assign(j, { state, ...extra });
  if (state === 'done') j.done = 1;
  emit();
  return j;
}

export const tracking = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  get: (id: string): TrackJob | undefined => jobs.get(id),
  /** O último rastreio pedido para o clipe. */
  forClip(clipId: string): TrackJob | undefined {
    const id = byClip.get(clipId);
    return id ? jobs.get(id) : undefined;
  },
  running(): TrackJob[] {
    return [...jobs.values()].filter((j) => j.state === 'running');
  },

  /**
   * Rastreia o objeto marcado no vídeo `clipId` (pela máscara no instante `t`, ou por `region`) em todo o clipe.
   * Devolve a tarefa (a mesma, se o pedido for igual a um em andamento ou pronto).
   */
  start(p: Project, clipId: string, t: number, region?: Region): TrackJob | { error: string } {
    const api = window.diretor;
    if (!api?.trackStart) return { error: 'O rastreio só funciona no aplicativo.' };
    const c = findClip(p, clipId);
    if (!c || c.kind !== 'video') return { error: 'Escolha um clipe de vídeo para rastrear.' };
    if (c.freeze) return { error: 'Um quadro parado não se mexe: não há o que rastrear.' };
    const media = p.media.find((m) => m.id === c.mediaId) as MediaItem | undefined;
    if (!media || media.still) return { error: 'O arquivo deste vídeo não está no projeto.' };
    const at = clampToClip(p, c, t);
    const r = region ? clampRegion(region) : regionFromMask(c, at);
    if (!r) return { error: region ? 'A região está fora do vídeo.' : 'Ponha a máscara em volta do objeto (num quadro em que ele aparece) para rastrear.' };
    const fps = p.settings.fps;
    // No quadro exato do arquivo (o mesmo que a prévia mostra).
    const t0 = r4(Math.round(toSource(c, at) * fps) / fps);
    const from = r4(c.in);
    const to = r4(sourceEnd(c));
    const key = JSON.stringify([media.path, t0, from, to, r.x, r.y, r.w, r.h, fps]);
    const same = [...jobs.values()].find((j) => j.key === key && j.clipId === clipId && (j.state === 'running' || j.state === 'done'));
    if (same) {
      byClip.set(clipId, same.id);
      emit();
      return same;
    }
    listenProgress();
    const id = `trk_${Date.now().toString(36)}${(++seq).toString(36)}`;
    const job = { id, clipId, mediaId: media.id, key, state: 'running', done: 0 } as TrackJob;
    job.finished = api
      .trackStart(id, { path: media.path, width: media.width, height: media.height, t0, from: Math.min(from, t0), to: Math.max(to, t0), region: r, fps })
      .then((res) => {
        if (job.state !== 'running') return job;
        if ('cancelled' in res) return finish(job, 'cancelled');
        if ('error' in res) return finish(job, 'error', { message: res.error });
        if (res.flat) return finish(job, 'error', { message: 'Essa região é lisa demais para seguir. Ponha a máscara num pedaço com desenho (um rosto, uma placa, uma estampa).' });
        if (res.samples.length < 2) return finish(job, 'error', { message: 'Não achei o objeto nos outros quadros. Tente a máscara um pouco maior, bem em volta dele.' });
        const track: TrackData = { id, mediaId: media.id, t0, region: r, samples: res.samples, ...(res.lostBefore !== undefined ? { lostBefore: res.lostBefore } : {}), ...(res.lostAfter !== undefined ? { lostAfter: res.lostAfter } : {}) };
        trackStore.set(id, track);
        return finish(job, 'done', { track });
      })
      .catch((e: unknown) => finish(job, 'error', { message: e instanceof Error ? e.message : String(e) }));
    jobs.set(id, job);
    byClip.set(clipId, id);
    emit();
    return job;
  },

  cancel(id: string): void {
    const j = jobs.get(id);
    if (!j || j.state !== 'running') return;
    void window.diretor?.trackCancel(id);
    finish(j, 'cancelled');
  },

  /** Esquece o rastreio atual do clipe (o painel volta ao começo). */
  forget(clipId: string): void {
    const id = byClip.get(clipId);
    if (!id) return;
    const j = jobs.get(id);
    if (j?.state === 'running') this.cancel(id);
    byClip.delete(clipId);
    emit();
  },
};

/** Trecho do caminho em tempo da linha do tempo do clipe (s): onde o objeto foi seguido. */
export function coveredRange(c: VideoClip, tr: TrackData): { start: number; end: number } | null {
  const s = tr.samples;
  if (!s.length) return null;
  const a = Math.max(c.start, toTimeline(c, s[0].t));
  const b = Math.min(c.start + c.duration, toTimeline(c, s[s.length - 1].t));
  return b > a ? { start: a, end: b } : null;
}

export function useTracking(): typeof tracking {
  useSyncExternalStore(tracking.subscribe, tracking.version);
  return tracking;
}
