// O acabamento do estilo num desenho que a IA faz na hora (addDrawing com `paper`): o barco, o poço e o altar saem com os
// cantos, a sombra da beirada e a falta de contorno das figuras de fábrica, mesmo que o SVG venha com ponta e chapado.

import { type P3, cutPath, f1, points, roundTips } from './figureCorners';
import type { ShapeSpec } from './model';
import type { RimSpec } from './rim';
import type { SvgPart } from './svgImport';
import { flattenPath, polyBox } from './svgPath';
import { shadeOf } from './tint';

const HEX = /^#[0-9a-f]{6}$/i;
/** Só linhas retas: os cantos são os pontos. Uma curva já desenhada fica como está. */
const STRAIGHT = /^[MLHVZmlhvz\d\s.,+\-e]*$/;

/** Os cantos já arredondados da peça: a luz e a sombra que passam pelo mesmo canto usam o mesmo raio, e nada sobra para fora. */
type Corners = { x: number; y: number; r: number }[];
/** Peça grande, canto maior: a ponta de um telhado de 500 px não pode ter o canto de um tijolo. */
const grow = (short: number, u: number): number => Math.min(2.6, Math.max(1, short / (80 * u)));

/** Os cantos de um traçado de retas, com o raio na unidade do desenho (`unit` = 1 px do desenho original do estilo). */
function soften(d: string, unit: number, big: number, of: Corners): string {
  if (!STRAIGHT.test(d)) return d;
  const polys = flattenPath(d);
  if (!polys.length || polys.some((l) => !l.closed)) return d;
  const mine: Corners = [];
  const out = polys
    .map((l) => {
      const P = l.pts.filter((q, i) => i === 0 || Math.hypot(q[0] - l.pts[i - 1][0], q[1] - l.pts[i - 1][1]) > 1e-3);
      if (P.length > 1 && Math.hypot(P[0][0] - P.at(-1)![0], P[0][1] - P.at(-1)![1]) < 1e-3) P.pop();
      if (P.length < 3) return '';
      // A conta é feita no tamanho do desenho original, para o arredondamento de casas não mudar o canto.
      const cut = points(roundTips(P.map(([x, y]) => `${x / unit},${y / unit}:2.5`).join(' '))).map(([x, y, r]): P3 => [x, y, of.find((c) => Math.hypot(c.x - x, c.y - y) < 1.5)?.r ?? r * big * (r >= 7 ? 1.9 : r >= 5 ? 1.4 : 1)]);
      mine.push(...cut.map(([x, y, r]) => ({ x, y, r })));
      return cutPath(cut, unit);
    })
    .join('');
  of.push(...mine);
  return out;
}
/** O círculo vira uma peça de lados visíveis: no estilo não há círculo liso. */
const blob = (w: number, h: number, unit: number): string =>
  cutPath(Array.from({ length: 12 }, (_, i): P3 => {
    const a = ((i + 0.5) / 12) * Math.PI * 2;
    return [(Math.cos(a) * w) / 2 / unit, (Math.sin(a) * h) / 2 / unit, 5];
  }), unit);

/** O pedaço com o acabamento. `k`: px do quadro por unidade do desenho; `u`: px do quadro por px do desenho original. */
function finish(q: SvgPart, k: number, u: number, big: number, of: Corners): SvgPart {
  const sh = q.shape;
  if (!sh || sh.hollow) return q;
  const unit = u / k;
  const { stroke: _a, strokeWidth: _b, dash: _c, gap: _d, ...rest } = sh;
  const small = Math.min(q.w, q.h) * k < 16 * u;
  if (sh.type === 'rect') return { ...q, shape: { ...rest, radius: Math.max(sh.radius ?? 0, Math.min(3 * unit, Math.min(q.w, q.h) * 0.3)) } };
  const d = sh.type === 'ellipse' ? (small ? null : blob(q.w, q.h, unit)) : sh.type === 'path' && sh.d ? soften(sh.d, unit, big, of) : null;
  if (!d || d === sh.d) return { ...q, shape: rest };
  const [x, y, w, h] = polyBox(flattenPath(d));
  const from = sh.type === 'ellipse' ? [q.x, q.y] : [0, 0];
  return { ...q, x: from[0] + x + w / 2, y: from[1] + y + h / 2, w, h, shape: { ...rest, type: 'path', radius: 0, d } };
}

/** "Casco", "Casco luz" e "Casco sombra" são uma peça só: a sombra da beirada entra uma vez, por cima dos três. */
const inPiece = (base: string, name: string): boolean => name.toLowerCase().startsWith(`${base.toLowerCase()} `) || name === base;
const FLAT = /^(sombra|agua|água|onda|brilho|luz)/i;

/** Os pedaços prontos e, logo depois de cada peça, a sombra da beirada dela. */
export function paperParts(parts: readonly SvgPart[], k: number, u: number): { part: SvgPart; rim?: RimSpec }[] {
  const out: { part: SvgPart; rim?: RimSpec }[] = [];
  for (let i = 0; i < parts.length; ) {
    const first = parts[i];
    let j = i + 1;
    while (j < parts.length && parts[j].name !== first.name && inPiece(first.name, parts[j].name) && parts[j].joint === first.joint) j++;
    const corners: Corners = [];
    const big = grow(Math.min(first.w, first.h) * k, u);
    const done = parts.slice(i, j).map((q) => finish(q, k, u, big, corners));
    const base = done[0];
    out.push(...done.map((part) => ({ part })));
    const short = Math.min(base.w, base.h) * k;
    const color = base.shape?.color ?? '';
    if (base.shape && !base.shape.hollow && base.opacity >= 0.99 && HEX.test(color) && !FLAT.test(base.name) && short >= 26 * u) {
      const size = Math.min(32 * u, Math.max(8 * u, short * 0.3));
      const rim: RimSpec = { color: `${shadeOf(color.toLowerCase(), 0.6)}80`, size: f1(size), x: f1(-size * 0.2), y: f1(-size * 0.14) };
      const { color2: _2, color3: _3, color3At: _4, angle: _5, radial: _6, ...shape } = base.shape as Partial<ShapeSpec>;
      out.push({ part: { ...base, name: `${base.name}: beirada`, shape: { ...shape, color: '#00000000' } }, rim });
    }
    i = j;
  }
  return out;
}
