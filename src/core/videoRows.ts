// Vídeo por cima de vídeo: as linhas da faixa Vídeo. A linha 0 é a de baixo (a
// principal, a que empurra o resto ao aparar); cada linha acima é desenhada por cima
// das de baixo (ver layersAt em transitions.ts). Dois vídeos nunca ficam escondidos um
// atrás do outro na mesma linha: soltar um vídeo em cima de outro o leva para a
// primeira linha livre acima, e a faixa cresce.

import { type Clip, type Project, VIDEO_ROW_MAX, videoRow } from './model';
import type { Op } from './operations';
import { round } from './time';

/** Encostar não é sobrepor: dois vídeos colados (o fim de um no começo do outro) ficam na mesma linha. */
const TOUCH = 1e-3;

/** Quantas linhas a faixa Vídeo tem: a mais alta em uso + 1 (no mínimo 1). */
export function videoRowCount(clips: readonly Clip[]): number {
  let top = 0;
  for (const c of clips) if (c.kind === 'video' && (c.row ?? 0) > top) top = c.row ?? 0;
  return top + 1;
}

/** Algum vídeo da linha `row` (fora os de `skip`) passa pelo pedaço [start, start + duration)? */
function rowBusy(clips: readonly Clip[], row: number, start: number, duration: number, skip: ReadonlySet<string>): boolean {
  const end = start + duration;
  for (const c of clips) {
    if (c.kind !== 'video' || skip.has(c.id) || videoRow(c) !== row) continue;
    if (c.start < end - TOUCH && c.start + c.duration > start + TOUCH) return true;
  }
  return false;
}

/**
 * A linha em que um vídeo de [start, start + duration) fica, pedindo a linha `want`: ela mesma, se está livre nesse
 * pedaço; senão, a primeira livre acima (a faixa ganha uma linha, se preciso). Os clipes de `skip` não contam (o
 * próprio vídeo e os que andam junto com ele).
 */
export function freeVideoRow(clips: readonly Clip[], start: number, duration: number, want: number, skip: ReadonlySet<string> = new Set()): number {
  for (let r = Math.max(0, Math.min(VIDEO_ROW_MAX, want)); r <= VIDEO_ROW_MAX; r++) if (!rowBusy(clips, r, start, duration, skip)) return r;
  return VIDEO_ROW_MAX;
}

/** Acima disto, o arrasto não procura linha livre para cada vídeo (um Ctrl+A num vídeo longo tem milhares de pedaços). */
const PLAN_MAX = 200;

/**
 * Onde cada clipe de um grupo arrastado cai: o começo (andando `dt`) e, nos vídeos, a linha (subindo `drow` linhas e,
 * se ela estiver ocupada naquele pedaço, a primeira livre acima). Uma linha nova no máximo acima das que existem.
 */
export function plannedMove(p: Pick<Project, 'clips'>, ids: ReadonlySet<string>, dt: number, drow: number): Map<string, { start: number; row?: number }> {
  const out = new Map<string, { start: number; row?: number }>();
  const top = videoRowCount(p.clips);
  const group = p.clips.filter((c) => ids.has(c.id));
  const plan = group.length <= PLAN_MAX;
  for (const c of group) {
    const start = round(Math.max(0, c.start + dt));
    if (c.kind !== 'video') {
      out.set(c.id, { start });
      continue;
    }
    const want = Math.max(0, Math.min(top, VIDEO_ROW_MAX, videoRow(c) + drow));
    out.set(c.id, { start, row: plan ? freeVideoRow(p.clips, start, c.duration, want, ids) : want });
  }
  return out;
}

/** As operações de soltar o grupo arrastado (um passo só no Ctrl+Z): o começo e, nos vídeos que mudaram, a linha. */
export function plannedMoveOps(p: Pick<Project, 'clips'>, plan: ReadonlyMap<string, { start: number; row?: number }>): Op[] {
  const ops: Op[] = [];
  for (const c of p.clips) {
    const to = plan.get(c.id);
    if (!to) continue;
    const set: { start?: number; row?: number } = {};
    if (Math.abs(to.start - c.start) > 1e-9) set.start = to.start;
    if (to.row !== undefined && to.row !== videoRow(c)) set.row = to.row;
    if (set.start !== undefined || set.row !== undefined) ops.push({ op: 'updateClip', clipId: c.id, set });
  }
  return ops;
}
