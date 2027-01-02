// O traçado de uma forma: retângulo, círculo, linha por pontos (reta ou curva) e desenho importado, todos em linhas de
// pontos. Serve para desenhar só um pedaço do contorno (`from`/`to`, a linha que se desenha sozinha) e pôr as pontas.

import type { ShapeSpec } from './model';
import { type P2, type Poly, type Tip, cutPolys, flattenPath, polyBox, polyLength } from './svgPath';

/** Curvatura de um arco de círculo feito com uma curva de Bézier. */
const K = 0.5522847498;
const n = (v: number) => Math.round(v * 1e4) / 1e4;

/** O ponto que puxa o arco de uma linha de dois pontos (`bend`, % do tamanho dela, para um lado). */
export const bendPoint = (a: P2, b: P2, bend: number): P2 => [(a[0] + b[0]) / 2 - ((b[1] - a[1]) * bend) / 100, (a[1] + b[1]) / 2 + ((b[0] - a[0]) * bend) / 100];

/** Como a linha passa pelos pontos (os campos da forma). */
export type LineHow = Pick<ShapeSpec, 'smooth' | 'bend' | 'sCurve' | 'ends'>;

/** Os dois pontos que puxam a curva em S: a linha sai e chega retinha (por `ends`, ou no sentido em que ela é mais comprida). */
export function swayPoints(a: P2, b: P2, how: LineHow): [P2, P2] {
  const d: P2 = [b[0] - a[0], b[1] - a[1]];
  const along: P2 = Math.abs(d[0]) >= Math.abs(d[1]) ? [Math.sign(d[0]) || 1, 0] : [0, Math.sign(d[1])];
  const pull = (at: P2, u: P2): P2 => {
    const len = (Math.max(Math.abs(d[0] * u[0] + d[1] * u[1]), Math.hypot(...d) / 2) * (how.bend ?? 0)) / 100;
    return [at[0] + u[0] * len, at[1] + u[1] * len];
  };
  return [pull(a, how.ends?.[0] ?? along), pull(b, how.ends?.[1] ?? [-along[0], -along[1]])];
}

/** A linha que passa pelos pontos: reta, em curva suave, ou (com 2 pontos) arqueada para um lado ou em S (`bend`, % do tamanho). */
export function pointsPath(pts: readonly P2[], how: LineHow = {}): string {
  const { smooth, bend } = how;
  if (pts.length < 2) return '';
  const at = (p: P2) => `${n(p[0])} ${n(p[1])}`;
  if (pts.length === 2 && bend) {
    const [a, b] = pts;
    if (how.sCurve) return `M${at(a)}C${swayPoints(a, b, how).map(at).join(' ')} ${at(b)}`;
    return `M${at(a)}Q${at(bendPoint(a, b, bend))} ${at(b)}`;
  }
  if (!smooth || pts.length < 3) return `M${pts.map(at).join('L')}`;
  let d = `M${at(pts[0])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [p0, p1, p2, p3] = [pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(pts.length - 1, i + 2)]];
    d += `C${at([p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6])} ${at([p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6])} ${at(p2)}`;
  }
  return d;
}

/** O traçado da forma em px, com o meio dela em 0,0 (no desenho importado, na unidade dele). */
export function shapeD(sh: ShapeSpec): string {
  const [w, h] = [sh.width / 2, sh.height / 2];
  if (sh.type === 'path') return sh.points ? pointsPath(sh.points, sh) : (sh.d ?? '');
  // Os dois começam em cima, no meio, e seguem o relógio: é por ali que o contorno começa a se desenhar.
  if (sh.type === 'ellipse') return `M0 ${n(-h)}A${n(w)} ${n(h)} 0 0 1 0 ${n(h)}A${n(w)} ${n(h)} 0 0 1 0 ${n(-h)}Z`;
  const r = Math.max(0, Math.min(sh.radius, w, h));
  const c = r * (1 - K);
  const corner = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => (r ? `C${n(x1)} ${n(y1)} ${n(x2)} ${n(y2)} ${n(x)} ${n(y)}` : '');
  return (
    `M0 ${n(-h)}L${n(w - r)} ${n(-h)}${corner(w - c, -h, w, -h + c, w, -h + r)}L${n(w)} ${n(h - r)}${corner(w, h - c, w - c, h, w - r, h)}` +
    `L${n(-w + r)} ${n(h)}${corner(-w + c, h, -w, h - c, -w, h - r)}L${n(-w)} ${n(-h + r)}${corner(-w, -h + c, -w + c, -h, -w + r, -h)}Z`
  );
}

/** Uma cena cheia de personagens tem perto de mil formas: um teto menor que ela refaz todas as contas a cada quadro. */
const CACHED = 4000;
const cache = new Map<string, Poly[]>();
const remember = (key: string, make: () => Poly[]): Poly[] => {
  let v = cache.get(key);
  if (!v) {
    v = make();
    if (cache.size > CACHED) cache.delete(cache.keys().next().value!);
    cache.set(key, v);
  }
  return v;
};

/** As linhas da forma em px, em volta do meio, no tamanho dela. `scale`: quanto ela vai ser ampliada (para a curva sair lisa). */
export function shapePolys(sh: ShapeSpec, scale = 1): Poly[] {
  const d = shapeD(sh);
  if (!d) return [];
  const fit = sh.type === 'path';
  // Precisão em degraus de 2×: a camada crescendo não refaz as contas a cada quadro.
  const step = 2 ** Math.ceil(Math.log2(Math.max(0.05, scale)));
  return remember(JSON.stringify([d, step, fit ? [sh.width, sh.height] : 0]), () => {
    if (!fit) return flattenPath(d, 0.15 / step);
    // O traçado pode ter qualquer unidade (um ícone de 24, um mapa de 5000): primeiro o tamanho dele, por alto.
    const [, , w0, h0] = polyBox(flattenPath(d, 1e9));
    const size = Math.max(w0, h0, 1e-6);
    const list = flattenPath(d, Math.min((0.15 / step) * (size / Math.max(sh.width, sh.height)), size / 2000));
    const to = fitTo(polyBox(list), sh);
    return list.map((l) => ({ closed: l.closed, pts: l.pts.map(to) }));
  });
}

/** Estica a caixa do traçado até a largura e a altura da forma, com o meio em 0,0 (uma linha reta não tem altura para esticar). */
function fitTo([x, y, w, h]: [number, number, number, number], sh: { width: number; height: number }): (q: P2) => P2 {
  const flat = Math.max(w, h) * 1e-4 + 1e-9;
  const [sx, sy] = [w > flat && sh.width > 1 ? sh.width / w : 1, h > flat && sh.height > 1 ? sh.height / h : 1];
  return ([px, py]) => [(px - x - w / 2) * sx, (py - y - h / 2) * sy];
}

/** Os pontos de uma linha onde eles estão agora (px, em volta do meio da forma, já com a largura e a altura dela). */
export function pointsNow(sh: ShapeSpec): P2[] {
  if (!sh.points) return [];
  return sh.points.map(fitTo(polyBox(flattenPath(shapeD(sh), 0.25)), sh));
}

/** O tamanho de uma ponta (seta ou bolinha), pela espessura da linha. */
export const tipSize = (sh: ShapeSpec): number => (sh.tip || sh.tail ? Math.max(8, (sh.strokeWidth ?? 0) * 3.4) : 0);

export interface DrawnLine {
  polys: Poly[];
  /** Onde cada ponta aponta (já na posição da ponta da seta). */
  start: Tip | null;
  end: Tip | null;
}

const started = new WeakMap<Poly[], Map<string, Poly[]>>();
/**
 * As mesmas linhas com outro começo: cada volta fechada passa a começar em `start` (0 a 1 do comprimento dela) e, com
 * `back`, todas andam ao contrário. É de onde "Desenhar de" e "Desenhar até" contam.
 */
export function startedAt(polys: Poly[], start: number, back: boolean): Poly[] {
  let seen = started.get(polys);
  if (!seen) started.set(polys, (seen = new Map()));
  const key = `${start}|${back}`;
  const hit = seen.get(key);
  if (hit) return hit;
  const out = polys.map((l): Poly => {
    let pts = l.pts;
    if (l.closed && start > 0 && start < 1 && pts.length > 1) {
      const [first, last] = [pts[0], pts[pts.length - 1]];
      // A volta com o ponto de fecho escrito (quem corta por comprimento anda de ponto em ponto).
      const ring = first[0] === last[0] && first[1] === last[1] ? pts : [...pts, first];
      let total = 0;
      for (let i = 1; i < ring.length; i++) total += Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]);
      let at = 0;
      const want = start * total;
      for (let i = 1; i < ring.length && total > 0; i++) {
        const [p, q] = [ring[i - 1], ring[i]];
        const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (at + d >= want || i === ring.length - 1) {
          const k = d > 0 ? Math.min(1, Math.max(0, (want - at) / d)) : 0;
          const cut: P2 = [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
          pts = [cut, ...ring.slice(i), ...ring.slice(1, i), cut];
          break;
        }
        at += d;
      }
    }
    return back ? { closed: l.closed, pts: [...pts].reverse() } : pts === l.pts ? l : { closed: l.closed, pts };
  });
  if (seen.size > 8) seen.clear();
  seen.set(key, out);
  return out;
}

/** O contorno que aparece agora: de `from` a `to`, encurtado para a seta não passar do fim. */
export function drawnLine(sh: ShapeSpec, scale = 1): DrawnLine {
  const polys = sh.drawStart || sh.drawBack ? startedAt(shapePolys(sh, scale), (sh.drawStart ?? 0) / 100, !!sh.drawBack) : shapePolys(sh, scale);
  const [a, b] = [(sh.from ?? 0) / 100, (sh.to ?? 100) / 100];
  const cut = cutPolys(polys, a, b, sh.type === 'path' && polys.length > 1 && !!sh.d);
  const total = polyLength(polys);
  const back = total > 0 ? (tipSize(sh) * 0.6) / total : 0;
  const [short0, short1] = [sh.tail === 'arrow' ? back : 0, sh.tip === 'arrow' ? back : 0];
  if (!short0 && !short1) return cut;
  return { polys: b - a > short0 + short1 ? cutPolys(polys, a + short0, b - short1).polys : [], start: cut.start, end: cut.end };
}

/** Quanto o traçado e as pontas passam da caixa da forma (px). */
export const lineReach = (sh: ShapeSpec): number => (sh.stroke ? Math.max((sh.strokeWidth ?? 0) / 2, tipSize(sh)) : 0);

/** A linha por estes pontos: eles em volta do meio, onde fica esse meio e o tamanho da caixa. */
export function centerPoints(pts: readonly P2[], how: LineHow = {}): { points: P2[]; x: number; y: number; width: number; height: number } {
  const [x, y, w, h] = polyBox(flattenPath(pointsPath(pts, how), 0.25));
  const [cx, cy] = [n(x + w / 2), n(y + h / 2)];
  return { points: pts.map(([a, b]): P2 => [n(a - cx), n(b - cy)]), x: cx, y: cy, width: Math.max(1, n(w)), height: Math.max(1, n(h)) };
}

/** Texto pronto para o Path2D do canvas (ou do 3D), com o meio da forma em (x, y) e `k` px por unidade. */
export function polysD(polys: readonly Poly[], x: number, y: number, k: number): string {
  let d = '';
  for (const l of polys) {
    if (l.pts.length < 2) continue;
    l.pts.forEach(([a, b], i) => (d += `${i ? 'L' : 'M'}${n(x + a * k)} ${n(y + b * k)}`));
    if (l.closed) d += 'Z';
  }
  return d;
}

/** O desenho de uma ponta, com o bico em 0,0 olhando para a direita, no tamanho `s`. */
export const tipD = (kind: 'arrow' | 'dot', s: number): string =>
  kind === 'dot' ? `M${n(s / 2)} 0A${n(s / 2)} ${n(s / 2)} 0 1 1 ${n(-s / 2)} 0A${n(s / 2)} ${n(s / 2)} 0 1 1 ${n(s / 2)} 0Z` : `M0 0L${n(-s)} ${n(s * 0.5)}L${n(-s * 0.72)} 0L${n(-s)} ${n(-s * 0.5)}Z`;
