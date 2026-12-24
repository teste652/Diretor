// Vídeo por cima de vídeo: as linhas da faixa Vídeo. A linha 0 é a de baixo (a
// principal, a que empurra o resto ao aparar); cada linha acima é desenhada por cima
// das de baixo (ver layersAt em transitions.ts). Dois vídeos nunca ficam escondidos um
// atrás do outro na mesma linha: soltar um vídeo em cima de outro o leva para a
// primeira linha livre acima, e a faixa cresce.

import { groupOf } from './attach';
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

/**
 * Pôr um vídeo POR BAIXO na linha `row` (arrastado para baixo, em cima de outro): ele fica nela e os vídeos no caminho
 * (os da linha `row` que passam pelo pedaço dele) sobem uma linha; os que estes encontrarem na linha de cima sobem
 * também, em cascata. Os de `skip` não contam (o próprio vídeo e os que andam junto). Devolve a linha de cada vídeo que
 * mudou (o posto e os que subiram), ou null se a pilha passaria de VIDEO_ROW_MAX.
 */
export function insertUnder(clips: readonly Clip[], id: string, start: number, duration: number, row: number, skip: ReadonlySet<string>): Map<string, number> | null {
  const out = new Map<string, number>([[id, row]]);
  const vids = clips.filter((c) => c.kind === 'video' && c.id !== id && !skip.has(c.id));
  const hits = (c: Clip, s: number, e: number) => c.start < e - TOUCH && c.start + c.duration > s + TOUCH;
  let level = vids.filter((c) => videoRow(c) === row && hits(c, start, start + duration));
  for (let r = row; level.length; r++) {
    if (r + 1 > VIDEO_ROW_MAX) return null;
    for (const c of level) out.set(c.id, r + 1);
    const lifted = level;
    level = vids.filter((c) => !out.has(c.id) && videoRow(c) === r + 1 && lifted.some((l) => hits(c, l.start, l.start + l.duration)));
  }
  return out;
}

/** Acima disto, o arrasto não procura linha livre para cada vídeo (um Ctrl+A num vídeo longo tem milhares de pedaços). */
const PLAN_MAX = 200;

/** Onde um clipe arrastado cai: o começo e, no vídeo, a linha; na imagem e na forma, se fica de fundo (atrás do vídeo). */
export interface PlannedSpot {
  start: number;
  row?: number;
  behind?: boolean;
}

/**
 * Onde cada clipe de um grupo arrastado cai: o começo (andando `dt`) e, nos vídeos, a linha (`drow` linhas acima ou
 * abaixo). Para cima (ou na mesma linha), se ela estiver ocupada naquele pedaço, o vídeo vai para a primeira livre
 * acima: fica por cima. Para baixo, ocupada, ele entra POR BAIXO e quem estava ali sobe uma linha (só com um vídeo no
 * grupo; com vários, ou sem lugar, a primeira livre acima). Uma linha nova no máximo acima das dos outros vídeos.
 * `behind`: a imagem e a forma do grupo vão para o fundo (true) ou para a frente do vídeo (false); sem ele, não mudam.
 * O mapa traz também os vídeos de fora do grupo que sobem para dar lugar (só a linha muda).
 */
export function plannedMove(p: Pick<Project, 'clips'>, ids: ReadonlySet<string>, dt: number, drow: number, opts: { behind?: boolean } = {}): Map<string, PlannedSpot> {
  const out = new Map<string, PlannedSpot>();
  const group = p.clips.filter((c) => ids.has(c.id));
  // As linhas dos outros vídeos: o grupo pode ir até uma acima da mais alta deles (sozinho, não sobe à toa).
  let others = 0;
  for (const c of p.clips) if (c.kind === 'video' && !ids.has(c.id)) others = Math.max(others, videoRow(c) + 1);
  const plan = group.length <= PLAN_MAX;
  const single = group.filter((c) => c.kind === 'video').length === 1;
  for (const c of group) {
    const start = round(Math.max(0, c.start + dt));
    if (c.kind !== 'video') {
      const spot: PlannedSpot = { start };
      if (opts.behind !== undefined && (c.kind === 'image' || c.kind === 'shape') && (c.behind === true) !== opts.behind) spot.behind = opts.behind;
      out.set(c.id, spot);
      continue;
    }
    const want = Math.max(0, Math.min(others, VIDEO_ROW_MAX, videoRow(c) + drow));
    if (!plan) {
      out.set(c.id, { start, row: want });
      continue;
    }
    const free = freeVideoRow(p.clips, start, c.duration, want, ids);
    if (drow < 0 && single && free !== want) {
      const lift = insertUnder(p.clips, c.id, start, c.duration, want, ids);
      if (lift) {
        for (const [id, row] of lift) if (id !== c.id) out.set(id, { start: p.clips.find((x) => x.id === id)!.start, row });
        out.set(c.id, { start, row: want });
        continue;
      }
    }
    out.set(c.id, { start, row: free });
  }
  return out;
}

/** As operações de soltar o grupo arrastado (um passo só no Ctrl+Z): o começo e o que mudou de linha ou de camada. */
export function plannedMoveOps(p: Pick<Project, 'clips'>, plan: ReadonlyMap<string, PlannedSpot>): Op[] {
  const ops: Op[] = [];
  for (const c of p.clips) {
    const to = plan.get(c.id);
    if (!to) continue;
    const set: { start?: number; row?: number; behind?: boolean } = {};
    // O grupo de camadas leva as de dentro com ele.
    const byGroup = plan.has((c as { parentId?: string }).parentId ?? '') && !!groupOf(p as Project, c);
    if (!byGroup && Math.abs(to.start - c.start) > 1e-9) set.start = to.start;
    if (to.row !== undefined && to.row !== videoRow(c)) set.row = to.row;
    if (to.behind !== undefined && (c.kind === 'image' || c.kind === 'shape') && to.behind !== (c.behind === true)) set.behind = to.behind;
    if (Object.keys(set).length) ops.push({ op: 'updateClip', clipId: c.id, set });
  }
  return ops;
}

/** Vídeos de fora do grupo que o plano faz subir (para dar lugar a um vídeo posto por baixo). */
export function liftedByPlan(p: Pick<Project, 'clips'>, ids: ReadonlySet<string>, plan: ReadonlyMap<string, PlannedSpot>): string[] {
  const out: string[] = [];
  for (const c of p.clips) {
    const to = plan.get(c.id);
    if (!ids.has(c.id) && to?.row !== undefined && to.row !== videoRow(c)) out.push(c.id);
  }
  return out;
}
