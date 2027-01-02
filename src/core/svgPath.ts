// Um traçado no formato do SVG ("M0 0 L10 0 C...") virado em linhas de pontos: para medir, pôr uma ponta no lugar e
// desenhar só um pedaço (a linha que se desenha sozinha). Sem DOM: vale igual na prévia, na exportação e nos testes.

export type P2 = [number, number];
/** Uma linha contínua do traçado. `closed`: termina onde começou. */
export interface Poly {
  pts: P2[];
  closed: boolean;
}

/** Quantos caracteres um traçado pode ter (desenho importado). */
export const PATH_MAX = 200_000;

const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Os comandos do traçado, sempre em letra maiúscula (posição absoluta). null: não é um traçado. */
export function parsePath(d: string): [string, number[]][] | null {
  if (typeof d !== 'string' || !d.trim() || d.length > PATH_MAX) return null;
  const out: [string, number[]][] = [];
  let i = 0;
  let cmd = '';
  let [x, y, sx, sy] = [0, 0, 0, 0];
  const skip = () => {
    while (i < d.length && /[\s,]/.test(d[i])) i++;
  };
  const num = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
  const read = (flag: boolean): number | null => {
    skip();
    // As marcas do arco podem vir grudadas ("a1 1 0 0110 10").
    if (flag) return d[i] === '0' || d[i] === '1' ? Number(d[i++]) : null;
    num.lastIndex = i;
    const m = num.exec(d);
    if (!m) return null;
    i = num.lastIndex;
    return Number(m[0]);
  };
  for (;;) {
    skip();
    if (i >= d.length) break;
    if (/[a-zA-Z]/.test(d[i])) {
      cmd = d[i++];
      if (!(cmd.toUpperCase() in ARGS)) return null;
    } else if (!cmd || cmd === 'z' || cmd === 'Z') return null;
    const up = cmd.toUpperCase();
    if (!out.length && up !== 'M') return null;
    const rel = cmd !== up;
    const a: number[] = [];
    for (let n = 0; n < ARGS[up]; n++) {
      const v = read(up === 'A' && (n === 3 || n === 4));
      if (v === null) return null;
      a.push(v);
    }
    if (rel) {
      if (up === 'H') a[0] += x;
      else if (up === 'V') a[0] += y;
      else if (up === 'A') (a[5] += x), (a[6] += y);
      else for (let n = 0; n < a.length; n += 2) (a[n] += x), (a[n + 1] += y);
    }
    out.push([up, a]);
    if (up === 'Z') [x, y] = [sx, sy];
    else if (up === 'H') x = a[0];
    else if (up === 'V') y = a[0];
    else [x, y] = [a[a.length - 2], a[a.length - 1]];
    if (up === 'M') {
      [sx, sy] = [x, y];
      // Mais números depois do M são linhas.
      cmd = rel ? 'l' : 'L';
    }
  }
  return out.length ? out : null;
}

const mid = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Uma curva de Bézier cúbica em pontos, com erro de até `tol`. */
function cubic(out: P2[], a: P2, b: P2, c: P2, d: P2, tol: number, depth = 0): void {
  const dx = d[0] - a[0];
  const dy = d[1] - a[1];
  const len = Math.hypot(dx, dy);
  const off = (p: P2) => (len > 1e-9 ? Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len : Math.hypot(p[0] - a[0], p[1] - a[1]));
  const along = (p: P2) => (len > 1e-9 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len) : 0);
  const inside = (p: P2) => along(p) > -0.01 && along(p) < 1.01;
  if (depth >= 12 || (depth > 0 && off(b) < tol && off(c) < tol && inside(b) && inside(c))) {
    out.push(d);
    return;
  }
  const ab = mid(a, b);
  const bc = mid(b, c);
  const cd = mid(c, d);
  const abc = mid(ab, bc);
  const bcd = mid(bc, cd);
  const m = mid(abc, bcd);
  cubic(out, a, ab, abc, m, tol, depth + 1);
  cubic(out, m, bcd, cd, d, tol, depth + 1);
}

/** Um arco do SVG em curvas de Bézier. */
function arc(out: P2[], p: P2, a: number[], tol: number): void {
  let [rx, ry] = [Math.abs(a[0]), Math.abs(a[1])];
  const end: P2 = [a[5], a[6]];
  if (!(rx > 0) || !(ry > 0) || (p[0] === end[0] && p[1] === end[1])) {
    out.push(end);
    return;
  }
  const phi = (a[2] * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const hx = (p[0] - end[0]) / 2;
  const hy = (p[1] - end[1]) / 2;
  const x1 = cos * hx + sin * hy;
  const y1 = -sin * hx + cos * hy;
  const big = (x1 / rx) ** 2 + (y1 / ry) ** 2;
  if (big > 1) (rx *= Math.sqrt(big)), (ry *= Math.sqrt(big));
  const k = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1))) * (a[3] === a[4] ? -1 : 1);
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p[0] + end[0]) / 2;
  const cy = sin * cx1 + cos * cy1 + (p[1] + end[1]) / 2;
  const t0 = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx);
  let dt = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - t0;
  if (a[4] && dt < 0) dt += 2 * Math.PI;
  else if (!a[4] && dt > 0) dt -= 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(dt) / Math.min(Math.PI / 8, 2 * Math.acos(Math.max(0, 1 - tol / Math.max(rx, ry))))));
  for (let i = 1; i <= n; i++) {
    const t = t0 + (dt * i) / n;
    const [ex, ey] = [rx * Math.cos(t), ry * Math.sin(t)];
    out.push(i === n ? end : [cos * ex - sin * ey + cx, sin * ex + cos * ey + cy]);
  }
}

/** O traçado em linhas de pontos, com erro de até `tol` (na unidade do traçado). [] : não é um traçado. */
export function flattenPath(d: string, tol = 0.25): Poly[] {
  const cmds = parsePath(d);
  if (!cmds) return [];
  const out: Poly[] = [];
  let cur: Poly | null = null;
  let p: P2 = [0, 0];
  let start: P2 = [0, 0];
  /** O ponto de controle de antes (para S e T). */
  let ctrl: P2 | null = null;
  let was = '';
  const open = () => {
    if (!cur) out.push((cur = { pts: [p], closed: false }));
    return cur.pts;
  };
  for (const [c, a] of cmds) {
    let next: P2 | null = null;
    if (c === 'M') {
      p = start = [a[0], a[1]];
      cur = null;
    } else if (c === 'Z') {
      if (cur) {
        const l = cur as Poly;
        const e = l.pts[l.pts.length - 1];
        if (Math.hypot(e[0] - start[0], e[1] - start[1]) > 1e-9) l.pts.push(start);
        l.closed = true;
      }
      p = start;
      cur = null;
    } else {
      const pts = open();
      if (c === 'L') pts.push([a[0], a[1]]);
      else if (c === 'H') pts.push([a[0], p[1]]);
      else if (c === 'V') pts.push([p[0], a[0]]);
      else if (c === 'A') arc(pts, p, a, tol);
      else {
        const mirror: P2 = ctrl && (c === 'S' ? 'CS' : 'QT').includes(was) ? [2 * p[0] - ctrl[0], 2 * p[1] - ctrl[1]] : p;
        const cubicAt = c === 'C' || c === 'S';
        const end: P2 = [a[a.length - 2], a[a.length - 1]];
        if (cubicAt) {
          const b: P2 = c === 'C' ? [a[0], a[1]] : mirror;
          next = c === 'C' ? [a[2], a[3]] : [a[0], a[1]];
          cubic(pts, p, b, next, end, tol);
        } else {
          next = c === 'Q' ? [a[0], a[1]] : mirror;
          const q = next;
          const at = (e: P2): P2 => [e[0] + (2 / 3) * (q[0] - e[0]), e[1] + (2 / 3) * (q[1] - e[1])];
          cubic(pts, p, at(p), at(end), end, tol);
        }
      }
      p = pts[pts.length - 1];
    }
    ctrl = next;
    was = c;
  }
  return out.filter((l) => l.pts.length > 1);
}

/** O retângulo do desenho: [esquerda, topo, largura, altura]. */
export function polyBox(list: readonly Poly[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { pts } of list)
    for (const [x, y] of pts) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  return x1 < x0 ? [0, 0, 0, 0] : [x0, y0, x1 - x0, y1 - y0];
}

const lengthOf = (pts: readonly P2[]) => {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return n;
};

export const polyLength = (list: readonly Poly[]): number => list.reduce((n, l) => n + lengthOf(l.pts), 0);

export interface Tip {
  at: P2;
  /** Para onde a linha vai nesse ponto (radianos). */
  angle: number;
}

/**
 * O pedaço de `from` a `to` (0 a 1) do desenho, uma linha depois da outra (`together`: todas ao mesmo tempo), e as
 * duas pontas dele.
 */
export function cutPolys(list: readonly Poly[], from: number, to: number, together = false): { polys: Poly[]; start: Tip | null; end: Tip | null } {
  const a = Math.min(1, Math.max(0, from));
  const b = Math.min(1, Math.max(0, to));
  const total = polyLength(list);
  if (b - a <= 1e-9 || total <= 0) return { polys: [], start: null, end: null };
  const polys: Poly[] = [];
  let start: Tip | null = null;
  let end: Tip | null = null;
  let done = 0;
  for (const l of list) {
    const len = lengthOf(l.pts);
    const lo = together ? a * len : a * total - done;
    const hi = together ? b * len : b * total - done;
    done += len;
    if (hi <= 1e-9 || lo >= len - 1e-9 || len <= 0) continue;
    const whole = lo <= 1e-9 && hi >= len - 1e-9;
    const pts: P2[] = [];
    let at = 0;
    for (let i = 1; i < l.pts.length; i++) {
      const [p, q] = [l.pts[i - 1], l.pts[i]];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d <= 0) continue;
      const u = Math.max(0, (lo - at) / d);
      const v = Math.min(1, (hi - at) / d);
      if (u < 1 && v > 0 && v > u) {
        const on = (k: number): P2 => (k <= 0 ? p : k >= 1 ? q : [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]);
        const angle = Math.atan2(q[1] - p[1], q[0] - p[0]);
        if (!pts.length) {
          pts.push(on(u));
          start ??= { at: on(u), angle };
        }
        pts.push(on(v));
        end = { at: on(v), angle };
      }
      at += d;
    }
    if (pts.length > 1) polys.push({ pts, closed: whole && l.closed });
  }
  return { polys, start, end };
}

/** O ponto está dentro do recorte fechado? */
export function inPolygon(x: number, y: number, P: readonly (readonly [number, number])[]): boolean {
  let hit = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) if (P[i][1] > y !== P[j][1] > y && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) hit = !hit;
  return hit;
}
