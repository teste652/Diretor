// Seguir a borda na interface: cada pedido vira uma tarefa em segundo plano no processo principal (com andamento e
// cancelar), e o resultado fica em `edgeTrackStore`, onde a operação followEdge (da pessoa ou do Claude) o lê para
// gravar a forma da máscara quadro a quadro. Uma máscara tem no máximo um resultado "atual" para o painel mostrar.

import { useSyncExternalStore } from 'react';
import { type EdgeTrackData, edgeTrackStore } from '../core/edgeFollow';
import { type ClipMask, maskItems, maskPropName, pathPointsAt } from '../core/mask';
import { type MediaItem, type Project, type VideoClip, findClip } from '../core/model';
import { evalProp, propDef } from '../core/properties';
import { speedOf, toSource } from '../core/speed';

export type EdgeState = 'running' | 'done' | 'error' | 'cancelled';

export interface EdgeJob {
  id: string;
  clipId: string;
  index: number;
  state: EdgeState;
  done: number;
  message?: string;
  track?: EdgeTrackData;
  finished: Promise<EdgeJob>;
}

/** Faixa padrão (px do arquivo): até onde um ponto anda para achar a borda. */
export const EDGE_BAND = 8;
/** Mais que isso de quadros de uma vez fica pesado demais (a pessoa divide em trechos). */
export const EDGE_MAX_FRAMES = 1200;

const jobs = new Map<string, EdgeJob>();
const byMask = new Map<string, string>();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};
let seq = 0;
let progressOff: (() => void) | null = null;
const keyOf = (clipId: string, index: number) => `${clipId}#${index}`;

function listenProgress(): void {
  if (progressOff || !window.diretor?.onEdgeProgress) return;
  progressOff = window.diretor.onEdgeProgress(({ id, done }) => {
    const j = jobs.get(id);
    if (!j || j.state !== 'running') return;
    j.done = Math.max(j.done, Math.min(1, done));
    emit();
  });
}

const val = (c: VideoClip, name: string, local: number) => evalProp(c.props[name], local, propDef(name)?.default ?? 0);

/** A caixa da máscara `index` no instante `local` do clipe (frações do plano = do quadro do vídeo). */
function boxAt(c: VideoClip, index: number, local: number) {
  return {
    cx: val(c, maskPropName(index, 'X'), local) / 100,
    cy: val(c, maskPropName(index, 'Y'), local) / 100,
    w: val(c, maskPropName(index, 'W'), local) / 100,
    h: val(c, maskPropName(index, 'H'), local) / 100,
  };
}

export interface EdgeOptions {
  /** Trecho (s do clipe). Sem: o clipe inteiro. */
  from?: number;
  to?: number;
  /** Até onde cada ponto anda (px do arquivo). */
  band?: number;
  /** Borda borrada (px do arquivo): segue o meio do degradê entre a cor da pessoa e a do fundo. */
  soft?: number;
  /** Só estes pontos andam (sem: todos). */
  points?: number[];
}

/** Os quadros (tempos do clipe) do trecho, no fps do projeto. */
export function edgeFrames(p: Project, c: VideoClip, from = 0, to = c.duration): number[] {
  const fps = p.settings.fps;
  const a = Math.max(0, Math.min(from, c.duration));
  const b = Math.max(a, Math.min(to, c.duration - 1 / fps / 2));
  const n = Math.max(1, Math.floor((b - a) * fps + 1e-6) + 1);
  return Array.from({ length: n }, (_, k) => Math.round((a + k / fps) * 1e6) / 1e6);
}

export const edgeTracking = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  get: (id: string): EdgeJob | undefined => jobs.get(id),
  /** O último pedido para a máscara `index` do clipe. */
  forMask(clipId: string, index: number): EdgeJob | undefined {
    const id = byMask.get(keyOf(clipId, index));
    return id ? jobs.get(id) : undefined;
  },

  start(p: Project, clipId: string, index: number, opt: EdgeOptions = {}): EdgeJob | { error: string } {
    const api = window.diretor;
    if (!api?.edgeStart) return { error: 'Seguir a borda só funciona no aplicativo.' };
    const c = findClip(p, clipId);
    if (!c || c.kind !== 'video') return { error: 'Seguir a borda vale na máscara de um vídeo.' };
    if (c.freeze) return { error: 'Um quadro parado não se mexe: não há borda para seguir.' };
    const media = p.media.find((m) => m.id === c.mediaId) as MediaItem | undefined;
    if (!media || media.still || !(media.width > 0)) return { error: 'O arquivo deste vídeo não está no projeto.' };
    const it = maskItems((c as { mask?: ClipMask }).mask)[index];
    if (it?.shape !== 'path' || !it.points?.length) return { error: 'Seguir a borda vale numa máscara por pontos: contorne a pessoa antes.' };
    const n = it.points.length;
    const times = edgeFrames(p, c, opt.from, opt.to);
    if (times.length > EDGE_MAX_FRAMES) return { error: `Trecho longo demais (${times.length} quadros): siga a borda em pedaços de até ${EDGE_MAX_FRAMES} quadros.` };
    const active = opt.points?.length ? Array.from({ length: n }, (_, j) => opt.points!.includes(j)) : new Array(n).fill(true);
    if (!active.some(Boolean)) return { error: 'Escolha os pontos que vão seguir a borda.' };
    // O palpite de cada quadro: a forma (sem os ajustes da borda) na caixa daquele instante, em frações do vídeo.
    const guesses = times.map((t) => {
      const b = boxAt(c, index, t);
      const pts = pathPointsAt(c, index, t) ?? it.points!;
      return pts.map((q) => [0.5 + b.cx + (q.x / 100) * b.w, 0.5 + b.cy + (q.y / 100) * b.h] as [number, number]);
    });
    const fps = p.settings.fps / speedOf(c);
    const start = toSource(c, c.start + times[0]);
    listenProgress();
    const id = `edge_${Date.now().toString(36)}${(++seq).toString(36)}`;
    const job = { id, clipId, index, state: 'running', done: 0 } as EdgeJob;
    const old = this.forMask(clipId, index);
    if (old?.state === 'running') this.cancel(old.id);
    job.finished = api
      .edgeStart(id, { path: media.path, width: media.width, height: media.height, start, fps, guesses, active, band: opt.band ?? EDGE_BAND, ...(opt.soft ? { soft: opt.soft } : {}) })
      .then((res) => {
        if (job.state !== 'running') return job;
        if ('cancelled' in res) return finish(job, 'cancelled');
        if ('error' in res) return finish(job, 'error', { message: res.error });
        const frames = res.frames.map((pts, k) => {
          const b = boxAt(c, index, times[k]);
          const pct = (v: number) => Math.round(v * 1e4) / 1e4;
          return {
            t: times[k],
            pts: pts.map(([u, v]) => [pct(((u - 0.5 - b.cx) / Math.max(1e-6, b.w)) * 100), pct(((v - 0.5 - b.cy) / Math.max(1e-6, b.h)) * 100)] as [number, number]),
            score: res.score[k] ?? 0,
          };
        });
        const track: EdgeTrackData = { id, clipId, index, count: n, frames, conf: res.conf, active };
        edgeTrackStore.set(id, track);
        return finish(job, 'done', { track });
      })
      .catch((e: unknown) => finish(job, 'error', { message: e instanceof Error ? e.message : String(e) }));
    jobs.set(id, job);
    byMask.set(keyOf(clipId, index), id);
    emit();
    return job;
  },

  cancel(id: string): void {
    const j = jobs.get(id);
    if (!j || j.state !== 'running') return;
    void window.diretor?.edgeCancel(id);
    finish(j, 'cancelled');
  },

  forget(clipId: string, index: number): void {
    const id = byMask.get(keyOf(clipId, index));
    if (!id) return;
    if (jobs.get(id)?.state === 'running') this.cancel(id);
    byMask.delete(keyOf(clipId, index));
    emit();
  },
};

function finish(j: EdgeJob, state: EdgeState, extra: Partial<EdgeJob> = {}): EdgeJob {
  Object.assign(j, { state, ...extra });
  if (state === 'done') j.done = 1;
  emit();
  return j;
}

export function useEdgeTracking(): typeof edgeTracking {
  useSyncExternalStore(edgeTracking.subscribe, edgeTracking.version);
  return edgeTracking;
}
