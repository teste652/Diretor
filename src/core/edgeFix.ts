// "Corrigir a pior mancha" do Conferir quadro a quadro: acha a mancha (vão ou letra sobre a pessoa) que mais aparece,
// seguindo ela de um quadro para o outro, e monta o traço do pincel da borda no lugar, do tamanho e no tempo dela. A
// tela testa as forças (FIX_PUSHES) nos quadros de verdade e fica com a que deixa menos mancha. Puro (sem DOM).

import type { EdgeIssueKind } from './edgeCheck';
import { hasPerson, maskItems, type ClipMask } from './mask';
import { type EdgeEdit } from './maskEdges';
import { type Clip, findClip, type Project } from './model';
import type { Op } from './operations';
import { edgePlaceAt } from './render';

/** As forças testadas (px do vídeo final, sem o sinal). */
export const FIX_PUSHES = [0.5, 1, 1.5, 2, 3, 4, 6, 8, 11, 15];
/** A mancha do quadro seguinte é a mesma se a caixa dela chega a esta distância (px) da anterior. */
const NEAR = 12;
/** Quadros seguidos sem a mancha que ainda contam como a mesma. */
const HOLE = 3;
/** Até onde (px do vídeo final) a mancha pode estar da borda da máscara (o mesmo limite do setEdgeEdit). */
const EDGE_NEAR = 40;

export interface SpotBlob {
  kind: EdgeIssueKind;
  x: number;
  y: number;
  w: number;
  h: number;
  px: number;
  /** Um ponto em cima da mancha (px do projeto). */
  at: { x: number; y: number };
}

/** Uma mancha seguida no tempo. */
export interface Spot {
  kind: EdgeIssueKind;
  /** O quadro em que ela é maior, um ponto em cima dela e a caixa dela nele (px do projeto). */
  t: number;
  at: { x: number; y: number };
  box: { x: number; y: number; w: number; h: number };
  /** O primeiro e o último quadro dela (s da linha do tempo), em quantos quadros aparece e a soma dos px. */
  from: number;
  to: number;
  frames: number;
  px: number;
}

const touches = (a: SpotBlob, b: SpotBlob) => a.kind === b.kind && a.x <= b.x + b.w + NEAR && b.x <= a.x + a.w + NEAR && a.y <= b.y + b.h + NEAR && b.y <= a.y + a.h + NEAR;

/** As manchas do trecho, da que mais aparece (px somados em todos os quadros dela) para a que menos aparece. */
export function spots(frames: readonly { t: number; blobs: readonly SpotBlob[] }[]): Spot[] {
  const open: { last: number; blob: SpotBlob; spot: Spot; peak: number }[] = [];
  frames.forEach((f, i) => {
    const used = new Set<object>();
    for (const b of [...f.blobs].sort((x, y) => y.px - x.px)) {
      const o = open.find((x) => i - x.last <= HOLE && (x.last === i || !used.has(x)) && touches(x.blob, b));
      if (!o) {
        const spot: Spot = { kind: b.kind, t: f.t, at: b.at, box: { x: b.x, y: b.y, w: b.w, h: b.h }, from: f.t, to: f.t, frames: 1, px: b.px };
        const n = { last: i, blob: b, spot, peak: b.px };
        used.add(n);
        open.push(n);
        continue;
      }
      o.spot.px += b.px;
      // Outra mancha do mesmo quadro encostada nesta: conta os px, mas quem anda de um quadro para o outro é a maior.
      if (o.last === i) continue;
      used.add(o);
      o.last = i;
      o.blob = b;
      o.spot.to = f.t;
      o.spot.frames++;
      if (b.px > o.peak) {
        o.peak = b.px;
        o.spot.t = f.t;
        o.spot.at = b.at;
        o.spot.box = { x: b.x, y: b.y, w: b.w, h: b.h };
      }
    }
  });
  return open.map((o) => o.spot).sort((a, b) => b.px - a.px);
}

export interface FixPlan {
  spot: Spot;
  videoId: string;
  index: number;
  /** O trecho conferido (s da linha do tempo). */
  from: number;
  to: number;
  /** O traço de cada força testada, na ordem de FIX_PUSHES. */
  tries: { push: number; ops: Op[] }[];
  /** No recorte automático: o traço pinta a mancha (push é o tamanho do pincel, em px). */
  paint?: boolean;
}

/** Os traços a testar na mancha: vão encolhe a máscara ali (mostra mais a letra); letra sobre a pessoa cresce. */
export function planFix(p: Project, videoId: string, spot: Spot, editId: string): FixPlan | { error: string } {
  const v = findClip(p, videoId) as Clip | undefined;
  if (!v || !hasPerson(v)) return { error: 'O vídeo da pessoa não está mais no projeto.' };
  const x = ((spot.at.x + 0.5) / p.settings.width) * 100;
  const y = ((spot.at.y + 0.5) / p.settings.height) * 100;
  let near: { index: number; at: number; dist: number } | null = null;
  let why = '';
  maskItems((v as { mask?: ClipMask }).mask).forEach((it, index) => {
    if (!it.person || it.retouch || !it.points) return;
    const r = edgePlaceAt(p, v, index, spot.t, x, y);
    if ('error' in r) why = r.error;
    else if (!near || r.dist < near.dist) near = { index, at: r.at, dist: r.dist };
  });
  const hit = near as { index: number; at: number; dist: number } | null;
  if (!hit) return { error: why || 'O pincel da borda só funciona no contorno por pontos.' };
  if (hit.dist > EDGE_NEAR) return { error: 'Esta mancha está longe da borda da máscara: corrija a forma ali.' };
  const frame = 1 / p.settings.fps;
  const span = Math.min(200, Math.max(3, Math.max(spot.box.w, spot.box.h) / 2));
  const fade = 2 * frame;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const base: Partial<EdgeEdit> = {
    id: editId,
    at: hit.at,
    span: r3(span),
    blend: r3(Math.min(30, Math.max(4, span / 2))),
    soft: 0,
    from: r3(Math.max(0, spot.from - frame / 2 - v.start)),
    to: r3(Math.min(v.duration, spot.to + frame / 2 - v.start)),
    fade: r3(fade),
  };
  const sign = spot.kind === 'vao' ? -1 : 1;
  return {
    spot,
    videoId,
    index: hit.index,
    from: spot.from - fade - frame / 4,
    to: spot.to + fade + frame + frame / 4,
    tries: FIX_PUSHES.map((f) => ({ push: sign * f, ops: [{ op: 'setEdgeEdit', clipId: videoId, index: hit.index, edit: { ...base, push: sign * f } } as Op] })),
  };
}

/** Os tamanhos do pincel testados no recorte automático, em vezes a grossura da mancha. */
const PAINT_SIZES = [0.8, 1.1, 1.5, 2, 2.8, 4];

/** O meio da mancha de ponta a ponta (no lado comprido dela) e a grossura típica. `pix`: os pontos dela (px do projeto). */
export function blobLine(pix: readonly (readonly [number, number])[]): { pts: [number, number][]; thick: number } {
  const xs = pix.map((q) => q[0]);
  const ys = pix.map((q) => q[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const tall = y1 - y0 > x1 - x0;
  const [lo, hi] = tall ? [y0, y1] : [x0, x1];
  const n = Math.max(1, Math.min(24, Math.round((hi - lo + 1) / 4)));
  const sum = Array.from({ length: n }, () => [0, 0, 0]);
  for (const [x, y] of pix) {
    const b = sum[Math.min(n - 1, Math.floor((((tall ? y : x) - lo) / (hi - lo + 1)) * n))];
    b[0] += x;
    b[1] += y;
    b[2]++;
  }
  const pts = sum.filter((b) => b[2]).map((b): [number, number] => [b[0] / b[2] + 0.5, b[1] / b[2] + 0.5]);
  return { pts, thick: Math.max(1.5, pix.length / (hi - lo + 1)) };
}

/**
 * No recorte automático não há contorno para empurrar: o traço pinta a mancha ("é fundo" no vão, "é pessoa" na letra
 * que passou por cima), seguindo o movimento com `solveId`. Os tamanhos testados vão na ordem de PAINT_SIZES.
 */
export function planPaintFix(p: Project, videoId: string, spot: Spot, pix: readonly (readonly [number, number])[], solveId?: string): FixPlan | { error: string } {
  const v = findClip(p, videoId);
  if (v?.kind !== 'video' || !v.cutout) return { error: 'O vídeo da pessoa não está mais no projeto.' };
  if (!pix.length) return { error: 'Não achei a mancha neste quadro: confira de novo.' };
  const frame = 1 / p.settings.fps;
  const { pts, thick } = blobLine(pix);
  const from = spot.from - frame * 0.45;
  const to = spot.to + frame * 0.45;
  return {
    spot,
    videoId,
    index: -1,
    from: spot.from - frame / 4,
    to: spot.to + frame + frame / 4,
    tries: PAINT_SIZES.map((k) => {
      const size = Math.round(Math.min(300, Math.max(2, thick * k + 1)) * 10) / 10;
      return {
        push: spot.kind === 'vao' ? -size : size,
        ops: [{ op: 'paintCutout', clipId: videoId, mode: spot.kind === 'vao' ? 'back' : 'person', points: pts, time: spot.t, size, soft: 20, from, to, ...(solveId ? { solveId } : {}) } as Op],
      };
    }),
    paint: true,
  };
}

/** Vale a pena pôr o traço: tira pelo menos 10% da mancha (e 4 px). */
export const fixHelps = (before: number, after: number): boolean => before - after >= Math.max(4, before * 0.1);

/**
 * A força escolhida (o índice em `tries`, da menor para a maior): a menor que já tira 95% do que a melhor tira. Passar
 * disso só empurra a borda para dentro da pessoa por um ganho que não se vê.
 */
export function pickPush(before: number, tries: readonly { px: number }[]): number {
  const min = Math.min(...tries.map((x) => x.px));
  return Math.max(0, tries.findIndex((x) => before - x.px >= (before - min) * 0.95));
}
