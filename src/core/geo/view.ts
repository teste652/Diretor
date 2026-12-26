// Do globo para a tela: o enquadramento de um lugar e os contornos em px do projeto, prontos para virar uma forma.

import { type GeoProjection, geoAzimuthalEqualArea, geoNaturalEarth1, geoOrthographic, geoPath } from 'd3-geo';
import { PATH_MAX } from '../svgPath';
import { type Areas, type Lines, type LonLat, ringSize } from './data';

type P2 = [number, number];
/**
 * Como o mapa está enquadrado. `plano`: de cima do lugar, sem deformar; `globo`: a Terra vista de longe (a mesma do
 * zoom); `mundo`: o planisfério.
 */
export interface MapView {
  proj: 'plano' | 'globo' | 'mundo';
  /** O ponto da Terra que fica em (x, y), em px do projeto a partir do meio do quadro. */
  lon: number;
  lat: number;
  x: number;
  y: number;
  /** Px por radiano: o raio da Terra na tela. */
  k: number;
}

/** O retângulo (px) que o desenho pode ocupar: o que passa dele é cortado. */
export interface Region { x0: number; y0: number; x1: number; y1: number }

export function projection(v: MapView, region?: Region): GeoProjection {
  const base = v.proj === 'mundo' ? geoNaturalEarth1() : v.proj === 'globo' ? geoOrthographic().clipAngle(90) : geoAzimuthalEqualArea().clipAngle(150);
  const p = base.rotate(v.proj === 'mundo' ? [-11, 0] : [-v.lon, -v.lat]).scale(v.k).translate([v.x, v.y]).precision(0.4);
  if (v.proj === 'mundo') {
    // O planisfério não gira com o lugar: ele anda até o lugar cair em (x, y).
    const at = p([v.lon, v.lat])!;
    p.translate([2 * v.x - at[0], 2 * v.y - at[1]]);
  }
  return region ? p.clipExtent([[region.x0, region.y0], [region.x1, region.y1]]) : p;
}

type Box = [number, number, number, number];
const grow = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/**
 * O enquadramento que mostra o lugar inteiro num retângulo de `w` × `h` px em volta de (x, y). As ilhas longe da parte
 * principal (a Guiana Francesa, o Alasca) não contam: senão a França ficaria do tamanho de uma unha.
 */
export function fitView(area: Areas, proj: MapView['proj'], w: number, h: number, x: number, y: number): MapView {
  const parts = area.map((poly) => ({ poly, size: ringSize(poly[0]) })).sort((a, b) => b.size - a.size);
  const main = parts[0];
  let v: MapView = { proj, lon: 0, lat: 0, x: 0, y: 0, k: 1000 };
  if (proj !== 'mundo') {
    const ring = main.poly[0];
    v.lon = ring.reduce((n, q) => n + q[0], 0) / ring.length;
    v.lat = ring.reduce((n, q) => n + q[1], 0) / ring.length;
  }
  let box: Box = [0, 0, 1, 1];
  for (let turn = 0; turn < 3; turn++) {
    const path = geoPath(projection(v));
    const boxOf = (poly: LonLat[][]): Box => {
      const [[x0, y0], [x1, y1]] = path.bounds({ type: 'Polygon', coordinates: poly });
      return [x0, y0, x1, y1];
    };
    box = boxOf(main.poly);
    const rest = parts.slice(1).filter((q) => q.size > main.size * (proj === 'mundo' ? 0.001 : 0.002));
    for (let again = proj !== 'mundo'; again; ) {
      again = false;
      for (let i = 0; i < rest.length; i++) {
        const b = boxOf(rest[i].poly);
        const reach = 0.25 + 0.8 * (rest[i].size / main.size);
        const [mx, my] = [(box[2] - box[0]) * reach, (box[3] - box[1]) * reach];
        const [cx, cy] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
        if (!(cx > box[0] - mx && cx < box[2] + mx && cy > box[1] - my && cy < box[3] + my)) continue;
        box = grow(box, b);
        rest.splice(i--, 1);
        again = true;
      }
    }
    if (proj === 'mundo') for (const q of rest) box = grow(box, boxOf(q.poly));
    const at = projection(v).invert!([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]);
    if (at) v = { ...v, lon: at[0], lat: at[1] };
  }
  const k = 1000 * Math.min(w / Math.max(1e-6, box[2] - box[0]), h / Math.max(1e-6, box[3] - box[1]));
  return { ...v, x, y, k };
}

/** Onde um ponto da Terra cai na tela (px a partir do meio do quadro). null: do outro lado do globo. */
export function toScreen(v: MapView, at: LonLat): P2 | null {
  if (v.proj === 'globo') {
    const r = Math.PI / 180;
    const c = Math.sin(v.lat * r) * Math.sin(at[1] * r) + Math.cos(v.lat * r) * Math.cos(at[1] * r) * Math.cos((at[0] - v.lon) * r);
    if (c <= 0) return null;
  }
  return (projection(v)(at) as P2 | null) ?? null;
}
export const toEarth = (v: MapView, at: P2): LonLat | null => (projection(v).invert!(at) as LonLat | null) ?? null;

// ---------- contorno em px ----------

export interface Outline {
  /** Um traçado do SVG, em px em volta do meio dele. */
  d: string;
  /** Onde fica esse meio e o tamanho da caixa (px do projeto). */
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Tira os pontos que não fazem diferença (Douglas-Peucker). `tol` cresce longe do quadro: ali ninguém vê de perto. */
function thin(pts: P2[], tol: (p: P2) => number): P2[] {
  if (pts.length < 3) return pts;
  const use = new Uint8Array(pts.length);
  use[0] = use[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [p, q] = [pts[a], pts[b]];
    const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
    const len = Math.hypot(dx, dy);
    let [far, at] = [0, -1];
    for (let i = a + 1; i < b; i++) {
      const e = len > 1e-6 ? Math.abs((pts[i][0] - p[0]) * dy - (pts[i][1] - p[1]) * dx) / len : Math.hypot(pts[i][0] - p[0], pts[i][1] - p[1]);
      const n = e / tol(pts[i]);
      if (n > far) (far = n), (at = i);
    }
    if (far > 1) {
      use[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, i) => use[i]);
}

/** Um ponto fica em cima da linha da data (180°), onde o mapa do mundo corta a Rússia em dois. */
const onDateLine = (p: readonly number[]) => Math.abs(p[0]) > 179.98;

export interface DrawOptions {
  region: Region;
  /** Quanto o desenho pode ser simplificado (px). */
  tol?: number;
  /** Metade do quadro (px): dali para fora a simplificação cresce. Sem: igual em todo lugar. */
  near?: number;
  /** Ilhas menores que isto (px de lado) não entram. */
  small?: number;
}

/** O contorno (áreas ou linhas) em px. null: nada aparece ali. */
export function outline(v: MapView, what: { areas?: readonly Areas[]; lines?: readonly Lines[] }, o: DrawOptions): Outline | null {
  const tol0 = o.tol ?? 0.3;
  const tol = (p: P2) => (o.near ? Math.max(tol0, (Math.hypot(p[0] - v.x, p[1] - v.y) / o.near - 1.1) * 0.8) : tol0);
  const runs: { pts: P2[]; closed: boolean }[] = [];
  let cur: P2[] = [];
  const end = (closed: boolean) => {
    if (cur.length > 1) runs.push({ pts: cur, closed });
    cur = [];
  };
  const ctx = {
    beginPath() {},
    arc() {},
    moveTo(x: number, y: number) {
      end(false);
      cur = [[x, y]];
    },
    lineTo(x: number, y: number) {
      const l = cur[cur.length - 1];
      if (!l || Math.abs(l[0] - x) + Math.abs(l[1] - y) > tol0 * 0.5) cur.push([x, y]);
    },
    closePath() {
      end(true);
    },
  };
  const path = geoPath(projection(v, o.region), ctx as never);
  for (const areas of what.areas ?? []) for (const poly of areas) path({ type: 'Polygon', coordinates: poly });
  for (const list of what.lines ?? []) {
    // A linha da data não é divisa de ninguém: o traço para antes dela e continua depois.
    for (const l of list) {
      let from = 0;
      for (let i = 1; i <= l.length; i++) {
        if (i < l.length && !(onDateLine(l[i]) && onDateLine(l[i - 1]))) continue;
        if (i - from > 1) path({ type: 'LineString', coordinates: l.slice(from, i) });
        from = i;
      }
    }
  }
  end(false);
  const small = o.small ?? 0;
  const out: string[] = [];
  let box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  const kept: { pts: P2[]; closed: boolean }[] = [];
  for (const r of runs) {
    let b: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of r.pts) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
    if (r.closed && Math.max(b[2] - b[0], b[3] - b[1]) < small) continue;
    // Um anel fechado começa e acaba no mesmo lugar: ele é afinado em duas metades, para não sumir.
    const half = r.pts.length >> 1;
    const pts = r.closed && r.pts.length > 6 ? [...thin(r.pts.slice(0, half + 1), tol), ...thin(r.pts.slice(half), tol).slice(1)] : thin(r.pts, tol);
    if (pts.length < (r.closed ? 3 : 2)) continue;
    kept.push({ pts, closed: r.closed });
    box = grow(box, b);
  }
  if (!kept.length) return null;

  const [cx, cy] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  // Cada ponto contado a partir do de antes (décimos de px): o traçado fica com metade do tamanho.
  const n = (a: number) => String(a / 10).replace(/^(-?)0\./, '$1.');
  for (const { pts, closed } of kept) {
    let [ox, oy] = [0, 0];
    let d = '';
    pts.forEach(([x, y], i) => {
      const [ax, ay] = [Math.round((x - cx) * 10), Math.round((y - cy) * 10)];
      if (i && ax === ox && ay === oy) return;
      const [a, b] = [n(ax - ox), n(ay - oy)];
      d += `${i === 0 ? 'M' : i === 1 ? 'l' : a[0] === '-' ? '' : ' '}${a}${b[0] === '-' ? '' : ' '}${b}`;
      [ox, oy] = [ax, ay];
    });
    out.push(d + (closed ? 'Z' : ''));
  }
  const d = out.join('');
  // Um mapa cheio de recortes (as ilhas do Canadá): simplifica mais, até caber.
  if (d.length > PATH_MAX * 0.9) return outline(v, what, { ...o, tol: tol0 * 1.7, small: (o.small ?? 0) + 1 });
  return { d, x: cx, y: cy, w: Math.max(1, box[2] - box[0]), h: Math.max(1, box[3] - box[1]) };
}

/** Os anéis de uma área como linhas (para o contorno que se desenha sozinho). */
export const ringsOf = (a: Areas): Lines => a.flat();

/** O melhor lugar para escrever dentro da área (o ponto mais longe das bordas da maior parte dela), em px. */
export function insidePoint(v: MapView, area: Areas): { at: P2; room: number } | null {
  const main = [...area].sort((a, b) => ringSize(b[0]) - ringSize(a[0]))[0];
  if (!main) return null;
  const p = projection(v);
  const ring = main[0].map((q) => p(q) as P2 | null).filter((q): q is P2 => !!q);
  if (ring.length < 3) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
  const gap = ([x, y]: P2): number => {
    let inside = false;
    let d = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = [ring[i], ring[j]];
      if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      d = Math.min(d, Math.hypot(a[0] + dx * u - x, a[1] + dy * u - y));
    }
    return inside ? d : -d;
  };
  let best: P2 = [(x0 + x1) / 2, (y0 + y1) / 2];
  let room = gap(best);
  let step = Math.max(x1 - x0, y1 - y0) / 10;
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
    const g = gap([x, y]);
    if (g > room) (room = g), (best = [x, y]);
  }
  for (; step > 0.5; step /= 2)
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]] as const) {
      const q: P2 = [best[0] + dx * step * 0.5, best[1] + dy * step * 0.5];
      const g = gap(q);
      if (g > room) (room = g), (best = q);
    }
  return { at: best, room };
}
