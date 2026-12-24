// Linha que liga camadas: cada ponta fica num lado de uma camada (ou onde foi posta) e anda com ela, inclusive quando a
// camada se mexe, está num grupo ou é 3D. A conta entra em `settle` (src/core/attach.ts), depois de cada camada já
// estar no lugar dela.

import { type AnimProp, type Clip, type LineLink, type LinkSide, type Project, type ShapeClip, findClip } from './model';
import { evalClipProp } from './properties';
import { bendPoint, centerPoints, pointsNow } from './shapePath';
import type { P2 } from './svgPath';

/** Os quatro cantos de uma camada na tela (px do projeto, a partir do meio do quadro), de cima à esquerda no relógio. */
export type QuadOf = (p: Project, c: Clip, t: number) => P2[] | null;
let quadOf: QuadOf = () => null;
/** Quem desenha (src/core/render.ts) sabe o tamanho das camadas; registrado aqui para os módulos não se importarem em círculo. */
export const setLinkQuad = (f: QuadOf): void => void (quadOf = f);

export const isLinked = (c: Clip): c is ShapeClip => c.kind === 'shape' && !!(c.shape.linkA || c.shape.linkB);

const mid = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const SIDES: Exclude<LinkSide, 'auto' | 'center'>[] = ['top', 'right', 'bottom', 'left'];

/** O ponto do lado `side` do quadrilátero. `auto`: o lado que olha para `to`. */
export function sidePoint(q: readonly P2[], side: LinkSide, to: P2): P2 {
  const c = mid(mid(q[0], q[2]), mid(q[1], q[3]));
  if (side === 'center') return c;
  const at = (s: LinkSide): P2 => (s === 'top' ? mid(q[0], q[1]) : s === 'right' ? mid(q[1], q[2]) : s === 'bottom' ? mid(q[2], q[3]) : mid(q[3], q[0]));
  if (side !== 'auto') return at(side);
  // Pelo formato da camada: numa larga, quem está em cima ou embaixo dela sai por cima ou por baixo.
  const [ax, ay] = [Math.hypot(at('right')[0] - c[0], at('right')[1] - c[1]) || 1, Math.hypot(at('top')[0] - c[0], at('top')[1] - c[1]) || 1];
  let best: P2 = c;
  let score = -Infinity;
  for (const s of SIDES) {
    const m = at(s);
    const len = s === 'left' || s === 'right' ? ax : ay;
    const v = ((m[0] - c[0]) * (to[0] - c[0]) + (m[1] - c[1]) * (to[1] - c[1])) / (len * len);
    if (v > score) (score = v), (best = m);
  }
  return best;
}

const still = (value: number): AnimProp => ({ value, keyframes: [] });

/** A linha no instante `t`, com as pontas presas já nas camadas delas (`p`: o projeto do instante). */
export function resolveLink(p: Project, c: ShapeClip, t: number, drag?: { clipId: string; dx: number; dy: number } | null): ShapeClip {
  const { linkA, linkB } = c.shape;
  const quad = (l?: LineLink): P2[] | null => {
    const to = l && findClip(p, l.clipId);
    const q = to && to.id !== c.id && !isLinked(to) ? quadOf(p, to, Math.min(to.start + to.duration, Math.max(to.start, t))) : null;
    // Arrastando a camada na prévia, a ponta vai junto.
    return q && drag?.clipId === to!.id ? q.map(([x, y]): P2 => [x + drag.dx, y + drag.dy]) : q;
  };
  const [qa, qb] = [quad(linkA), quad(linkB)];
  if (!qa && !qb) return c;
  // Onde a linha está por conta própria (a ponta solta fica ali).
  const k = evalClipProp(c, 'scale', t);
  const a = (evalClipProp(c, 'rotZ', t) * Math.PI) / 180;
  const [x, y] = [evalClipProp(c, 'x', t), evalClipProp(c, 'y', t)];
  const own = pointsNow(c.shape).map(([px, py]): P2 => [x + (px * Math.cos(a) - py * Math.sin(a)) * k, y + (px * Math.sin(a) + py * Math.cos(a)) * k]);
  const ca = qa ? sidePoint(qa, 'center', [0, 0]) : own[0];
  const cb = qb ? sidePoint(qb, 'center', [0, 0]) : own[1];
  // Em arco, a linha sai e chega pelo lado para onde ela curva (a seta entra de frente na camada, não raspando a borda).
  const via = c.shape.bend && !c.shape.sCurve ? bendPoint(ca, cb, c.shape.bend) : null;
  const from = qa ? sidePoint(qa, linkA!.side, via ?? cb) : ca;
  const to = qb ? sidePoint(qb, linkB!.side, via ?? ca) : cb;
  // Em S, ela sai de frente do lado da camada (o meio dela fica atrás).
  const out = (q: P2[] | null, at: P2, mid: P2): P2 | undefined => {
    const len = Math.hypot(at[0] - mid[0], at[1] - mid[1]);
    return q && len > 0.5 ? [(at[0] - mid[0]) / len, (at[1] - mid[1]) / len] : undefined;
  };
  const how = { bend: c.shape.bend, sCurve: c.shape.sCurve, ends: c.shape.sCurve ? ([out(qa, from, ca), out(qb, to, cb)] as ShapeClip['shape']['ends']) : undefined };
  const box = centerPoints([from, to], how);
  return {
    ...c,
    // As pontas já estão onde a câmera mostra as camadas: a linha é desenhada na tela, mesmo ligando camadas 3D.
    threeD: undefined,
    shape: { ...c.shape, ends: how.ends, points: box.points, width: box.width, height: box.height, ...(c.shape.strokeWidth ? { strokeWidth: c.shape.strokeWidth * k } : {}) },
    props: { ...c.props, x: still(box.x), y: still(box.y), scale: still(1), rotZ: still(0) },
  };
}

/** O que muda o lugar das pontas presas (para saber se um trecho já renderizado ainda vale). */
export const linkKey = (p: Project, c: ShapeClip): unknown[] =>
  [c.shape.linkA, c.shape.linkB].map((l) => {
    const to = l && findClip(p, l.clipId);
    if (!to) return null;
    const outer: unknown[] = [];
    const seen = new Set<string>();
    for (let x: Clip | undefined = to; x && !seen.has(x.id); x = findClip(p, (x as { parentId?: string }).parentId ?? '')) {
      seen.add(x.id);
      outer.push([x.start, x.duration, x.props, 'shape' in x ? x.shape : null, 'text' in x ? [x.text, x.style] : null, 'mediaId' in x ? x.mediaId : null, 'pin' in x && x.pin ? x.pin.solve.id : null]);
    }
    return outer;
  });
