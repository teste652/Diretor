// Achar o 3D de um objeto do vídeo, na interface (Prender no 3D do vídeo): cada pedido vira uma tarefa num processo à
// parte, com andamento e cancelar, e o resultado fica em `solveStore`, onde a operação glue3d (da pessoa ou do Claude)
// o lê para prender uma camada. As contas ficam em src/core/solve3d.ts e src/core/glue.ts.

import { useSyncExternalStore } from 'react';
import { type SceneSolve, type SolveData, areaOnVideo, solveStore } from '../core/glue';
import { type CornerFile, solveCorners } from '../core/cornerTrack';
import { type MediaItem, type Project, type VideoClip, findClip, in3D } from '../core/model';
import type { FollowModel } from '../core/surface';
import { sourceEnd, toSource, toTimeline } from '../core/speed';

export interface SolveJob {
  id: string;
  clipId: string;
  mediaId: string;
  kind: SceneSolve['kind'];
  key: string;
  state: 'running' | 'done' | 'error' | 'cancelled';
  /** De 0 a 1. */
  done: number;
  message?: string;
  solve?: SolveData;
  finished: Promise<SolveJob>;
}

/** Trecho máximo de uma vez (s): em volta do quadro marcado. */
export const SOLVE_MAX_SECONDS = 15;

const jobs = new Map<string, SolveJob>();
let version = 0;
let seq = 0;
let listening = false;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

function finish(j: SolveJob, state: SolveJob['state'], extra: Partial<SolveJob> = {}): SolveJob {
  Object.assign(j, { state, ...extra });
  if (state === 'done') j.done = 1;
  emit();
  return j;
}

export const solving = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  running: (): boolean => [...jobs.values()].some((j) => j.state === 'running'),
  get: (id: string): SolveJob | undefined => jobs.get(id),

  /**
   * Acha o 3D do que está dentro de `area` (px do projeto, do canto de cima à esquerda) no vídeo `clipId`, no instante
   * `t`. `span`: só este trecho da linha do tempo (sem ele, o clipe). Um pedido igual devolve a mesma tarefa.
   */
  start(p: Project, clipId: string, t: number, area: [number, number][], kind: SceneSolve['kind'], span?: { start: number; end: number }, model?: FollowModel): SolveJob | { error: string } {
    const api = window.diretor;
    if (!api?.solveStart) return { error: 'Só funciona no aplicativo.' };
    const c = findClip(p, clipId);
    if (!c || c.kind !== 'video') return { error: 'Escolha um clipe de vídeo.' };
    if (c.freeze) return { error: 'Num quadro parado não há 3D para achar: a câmera precisa se mexer.' };
    if (in3D(c)) return { error: 'O vídeo está com o 3D ligado: desligue o 3D dele para prender camadas nele.' };
    const media = p.media.find((m) => m.id === c.mediaId) as MediaItem | undefined;
    if (!media || media.still) return { error: 'O arquivo deste vídeo não está no projeto.' };
    const at = Math.min(c.start + Math.max(0, c.duration - 1 / p.settings.fps), Math.max(c.start, t));
    const part = areaOnVideo(p, c, area, at);
    if (!part || area.length < (model === 'edge' ? 2 : 3)) return { error: 'Marque a área em volta do objeto.' };
    const xs = part.map((q) => q[0]);
    const ys = part.map((q) => q[1]);
    if (Math.min(...xs) > 0.98 || Math.max(...xs) < 0.02 || Math.min(...ys) > 0.98 || Math.max(...ys) < 0.02) return { error: 'A área está fora do vídeo.' };
    const t0 = toSource(c, at);
    let from = c.in;
    let to = sourceEnd(c);
    if (span) {
      from = Math.min(t0, Math.max(from, toSource(c, span.start)));
      to = Math.max(t0, Math.min(to, toSource(c, span.end)));
    }
    // Comprido demais: o pedaço em volta do quadro marcado.
    if (to - from > SOLVE_MAX_SECONDS) {
      from = Math.max(from, Math.min(t0 - SOLVE_MAX_SECONDS / 2, to - SOLVE_MAX_SECONDS));
      to = from + SOLVE_MAX_SECONDS;
    }
    const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
    const req = { path: media.path, width: media.width, height: media.height, t0: r6(t0), from: r6(from), to: r6(to), area: part, kind, ...(kind === 'surface' ? { model: model ?? 'turn' } : {}) };
    const key = JSON.stringify(req);
    const same = [...jobs.values()].find((j) => j.key === key && j.clipId === clipId && (j.state === 'running' || j.state === 'done'));
    if (same) return same;
    if (!listening) {
      listening = true;
      api.onSolveProgress(({ id, done }) => {
        const j = jobs.get(id);
        if (j?.state !== 'running') return;
        j.done = Math.max(j.done, Math.min(1, done));
        emit();
      });
    }
    const id = `s3d_${Date.now().toString(36)}${(++seq).toString(36)}`;
    const job = { id, clipId, mediaId: media.id, kind, key, state: 'running', done: 0 } as SolveJob;
    job.finished = api
      .solveStart(id, req)
      .then((res) => {
        if (job.state !== 'running') return job;
        if ('cancelled' in res) return finish(job, 'cancelled');
        if ('error' in res) return finish(job, 'error', { message: res.error });
        const solve: SolveData = { ...res, id, mediaId: media.id };
        solveStore.set(id, solve);
        return finish(job, 'done', { solve });
      })
      .catch((e: unknown) => finish(job, 'error', { message: e instanceof Error ? e.message : String(e) }));
    jobs.set(id, job);
    emit();
    return job;
  },

  /** Os 4 cantos prontos de um arquivo viram um 3D por camada (uma palavra cada), na hora. */
  load(p: Project, clipId: string, file: CornerFile, curved?: string[]): { name: string; job: SolveJob }[] | { error: string } {
    const c = findClip(p, clipId);
    if (!c || c.kind !== 'video') return { error: 'Escolha o clipe de vídeo em que os cantos valem.' };
    if (in3D(c)) return { error: 'O vídeo está com o 3D ligado: desligue o 3D dele para prender camadas nele.' };
    const missing = curved?.find((n) => !file.tracks.some((t) => t.name === n));
    if (missing !== undefined) return { error: `Não há "${missing}" no arquivo (há: ${file.tracks.map((t) => t.name).join(', ')}).` };
    const out: { name: string; job: SolveJob }[] = [];
    for (const { name, frames } of file.tracks) {
      const id = `c4_${Date.now().toString(36)}${(++seq).toString(36)}`;
      const solve = solveCorners(p, c, id, frames, !curved || curved.includes(name) ? file.lines : undefined);
      if ('error' in solve) return { error: name ? `"${name}": ${solve.error}` : solve.error };
      const job = { id, clipId, mediaId: c.mediaId, kind: 'plane', key: id, state: 'done', done: 1, solve } as SolveJob;
      job.finished = Promise.resolve(job);
      out.push({ name, job });
    }
    for (const { job } of out) solveStore.set(job.id, job.solve!);
    return out;
  },

  cancel(id: string): void {
    const j = jobs.get(id);
    if (j?.state !== 'running') return;
    void window.diretor?.solveCancel(id);
    finish(j, 'cancelled');
  },
};

/** O trecho da linha do tempo em que o 3D vale, dentro do clipe. */
export function solvedSpan(c: VideoClip, s: { t: number[] }): { start: number; end: number } {
  const step = s.t.length > 1 ? s.t.at(-1)! - s.t.at(-2)! : 0;
  return { start: Math.max(c.start, toTimeline(c, s.t[0])), end: Math.min(c.start + c.duration, toTimeline(c, s.t.at(-1)! + step)) };
}

export function useSolving(): typeof solving {
  useSyncExternalStore(solving.subscribe, solving.version);
  return solving;
}
