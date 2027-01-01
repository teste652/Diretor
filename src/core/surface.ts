// Seguir um pedaço da imagem com precisão de fração de pixel (Prender no vídeo): onde ele está, o tamanho, o giro e,
// se pedir, a inclinação, em cada quadro. Em vez de seguir pontos soltos, a imagem inteira do pedaço é alinhada com o
// quadro novo (Lucas–Kanade inverso, com o que não encaixa pesando menos: um braço que passa na frente, um reflexo).
//
// A referência é o quadro marcado; ela só troca (para o último quadro bom) quando o pedaço mudou demais de aparência.
// Assim o erro não soma de quadro em quadro. O corte de cena dentro do clipe é achado antes: a conta para nele.
//
// Puro (sem DOM nem disco). Matrizes 3×3 (linhas primeiro) em px do quadro analisado, do quadro marcado para o de agora.

import type { Gray } from './tracking';
import { type Area, insideArea } from './solve3d';

export type M33 = number[];
/** O que pode mudar: só o lugar; lugar, tamanho e giro; também esticar e entortar; ou a perspectiva toda. */
export type SurfaceModel = 'move' | 'turn' | 'bend' | 'plane';

export const mul33 = (a: M33, b: M33): M33 => {
  const o = new Array<number>(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
};
export function inv33(m: M33): M33 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-12)) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}
const ID: M33 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const apply33 = (m: M33, x: number, y: number): [number, number] => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
};

interface Img {
  w: number;
  h: number;
  d: Float32Array;
}

/** Realça o escuro (cabelo, carro à noite) e tira o chuvisco: a conta olha esta imagem, não a do vídeo. */
const GAMMA = Float32Array.from({ length: 256 }, (_, v) => 255 * (v / 255) ** 0.6);
function prepare(g: Gray): Img {
  const { w, h } = g;
  const t = new Float32Array(w * h);
  const d = new Float32Array(w * h);
  // Desfoque de 1 px (5 pontos).
  const [k0, k1, k2] = [0.4026, 0.2442, 0.0545];
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) {
      const at = (i: number) => GAMMA[g.data[r + (i < 0 ? 0 : i >= w ? w - 1 : i)]];
      t[r + x] = k0 * at(x) + k1 * (at(x - 1) + at(x + 1)) + k2 * (at(x - 2) + at(x + 2));
    }
  }
  for (let y = 0; y < h; y++) {
    const row = (i: number) => (i < 0 ? 0 : i >= h ? h - 1 : i) * w;
    const [a, b, c, e, f] = [row(y - 2), row(y - 1), row(y), row(y + 1), row(y + 2)];
    for (let x = 0; x < w; x++) d[c + x] = k0 * t[c + x] + k1 * (t[b + x] + t[e + x]) + k2 * (t[a + x] + t[f + x]);
  }
  return { w, h, d };
}
function half(a: Img): Img {
  const w = a.w >> 1;
  const h = a.h >> 1;
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = 2 * y * a.w + 2 * x;
      d[y * w + x] = (a.d[o] + a.d[o + 1] + a.d[o + a.w] + a.d[o + a.w + 1]) / 4;
    }
  return { w, h, d };
}
const LEVELS = 4;
export function surfaceImage(g: Gray): Img[] {
  const out = [prepare(g)];
  while (out.length < LEVELS && Math.min(out.at(-1)!.w, out.at(-1)!.h) >= 60) out.push(half(out.at(-1)!));
  return out;
}

/** Do nível cheio para o nível `l` (metade a cada nível, com o centro do pixel no meio). */
const level = (m: M33, l: number): M33 => {
  if (!l) return m;
  const k = 1 / (1 << l);
  const o = 0.5 * k - 0.5;
  const s = [k, 0, o, 0, k, o, 0, 0, 1];
  const i = [1 / k, 0, -o / k, 0, 1 / k, -o / k, 0, 0, 1];
  return mul33(mul33(s, m), i);
};
const unlevel = (m: M33, l: number): M33 => {
  if (!l) return m;
  const k = 1 / (1 << l);
  const o = 0.5 * k - 0.5;
  return mul33(mul33([1 / k, 0, -o / k, 0, 1 / k, -o / k, 0, 0, 1], m), [k, 0, o, 0, k, o, 0, 0, 1]);
};

/** Resolve A·x = b (n pequeno), com pivô. */
function solve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[p * n + c])) p = r;
    if (!(Math.abs(A[p * n + c]) > 1e-12)) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) [A[c * n + k], A[p * n + k]] = [A[p * n + k], A[c * n + k]];
      [b[c], b[p]] = [b[p], b[c]];
    }
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / A[c * n + c];
      if (!f) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  for (let c = n - 1; c >= 0; c--) {
    let s = b[c];
    for (let k = c + 1; k < n; k++) s -= A[c * n + k] * b[k];
    b[c] = s / A[c * n + c];
  }
  return b;
}

const DIM: Record<SurfaceModel, number> = { move: 2, turn: 4, bend: 6, plane: 8 };

function middle(v: Float32Array, n: number): number {
  const s = v.slice(0, n).sort();
  return n ? s[n >> 1] : 0;
}

/** O pedaço de uma imagem pronto para ser achado em outra (os pontos com mais desenho e o que cada mudança faz neles). */
class Template {
  readonly n: number;
  private x: Float32Array;
  private y: Float32Array;
  private v: Float32Array;
  private J: Float32Array;
  private dim: number;
  private N: M33;
  private Ni: M33;
  private weight: Float32Array;

  constructor(img: Img, inside: (x: number, y: number) => boolean, private readonly model: SurfaceModel, max: number, cell: number) {
    const { w, h, d } = img;
    const best: { x: number; y: number; gx: number; gy: number; m: number }[] = [];
    for (let cy = 1; cy < h - 1; cy += cell)
      for (let cx = 1; cx < w - 1; cx += cell) {
        let top: (typeof best)[0] | null = null;
        for (let y = cy; y < Math.min(h - 1, cy + cell); y++)
          for (let x = cx; x < Math.min(w - 1, cx + cell); x++) {
            const o = y * w + x;
            const gx = (d[o + 1] - d[o - 1]) / 2;
            const gy = (d[o + w] - d[o - w]) / 2;
            const m = gx * gx + gy * gy;
            if (m > 0.2 && (!top || m > top.m)) top = { x, y, gx, gy, m };
          }
        if (top && inside(top.x, top.y)) best.push(top);
      }
    best.sort((a, b) => b.m - a.m);
    if (best.length > max) best.length = max;
    const n = (this.n = best.length);
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.v = new Float32Array(n);
    this.weight = new Float32Array(n);
    let mx = 0;
    let my = 0;
    for (const p of best) (mx += p.x / n), (my += p.y / n);
    let far = 1;
    for (const p of best) far = Math.max(far, Math.abs(p.x - mx), Math.abs(p.y - my));
    const k = 1 / far;
    this.N = [k, 0, -mx * k, 0, k, -my * k, 0, 0, 1];
    this.Ni = [far, 0, mx, 0, far, my, 0, 0, 1];
    // As mudanças do lugar, mais a luz (vezes e soma): uma sombra que passa não puxa a conta.
    const dim = (this.dim = DIM[model] + 2);
    this.J = new Float32Array(n * dim);
    best.forEach((p, i) => {
      const x = (p.x - mx) * k;
      const y = (p.y - my) * k;
      const gx = p.gx * far;
      const gy = p.gy * far;
      const t = d[p.y * w + p.x];
      const row =
        model === 'plane'
          ? [gx * x, gx * y, gx, gy * x, gy * y, gy, -(gx * x * x + gy * x * y), -(gx * x * y + gy * y * y)]
          : model === 'bend'
            ? [gx * x, gx * y, gx, gy * x, gy * y, gy]
            : model === 'turn'
              ? [gx * x + gy * y, -gx * y + gy * x, gx, gy]
              : [gx, gy];
      row.push(t, 1);
      this.J.set(row, i * dim);
      this.x[i] = p.x;
      this.y[i] = p.y;
      this.v[i] = t;
    });
  }

  private step(d: Float64Array): M33 {
    const s = this.model === 'plane' ? [1 + d[0], d[1], d[2], d[3], 1 + d[4], d[5], d[6], d[7], 1] : this.model === 'bend' ? [1 + d[0], d[1], d[2], d[3], 1 + d[4], d[5], 0, 0, 1] : this.model === 'turn' ? [1 + d[0], -d[1], d[2], d[1], 1 + d[0], d[3], 0, 0, 1] : [1, 0, d[0], 0, 1, d[1], 0, 0, 1];
    return mul33(mul33(this.Ni, s), this.N);
  }

  /** Acha o pedaço em `img`, partindo de `M`. `like`: a semelhança (−1 a 1); `seen`: quanto dele cabe no quadro. */
  fit(img: Img, M: M33, iters: number): { M: M33; like: number; seen: number } | null {
    const { n, dim, J } = this;
    const { w, h, d } = img;
    if (n < 25) return null;
    const val = new Float32Array(n);
    const ok = new Uint8Array(n);
    const res = new Float32Array(n);
    const abs = new Float32Array(n);
    let count = 0;
    const W = this.weight.fill(1);
    const read = (m: M33) => {
      count = 0;
      for (let i = 0; i < n; i++) {
        const X = this.x[i];
        const Y = this.y[i];
        const q = m[6] * X + m[7] * Y + m[8];
        const x = (m[0] * X + m[1] * Y + m[2]) / q;
        const y = (m[3] * X + m[4] * Y + m[5]) / q;
        ok[i] = x > 1 && y > 1 && x < w - 2 && y < h - 2 ? 1 : 0;
        if (!ok[i]) continue;
        count++;
        const ix = x | 0;
        const iy = y | 0;
        const fx = x - ix;
        const fy = y - iy;
        const o = iy * w + ix;
        val[i] = (d[o] * (1 - fx) + d[o + 1] * fx) * (1 - fy) + (d[o + w] * (1 - fx) + d[o + w + 1] * fx) * fy;
      }
      return count;
    };
    const robust = () => {
      let k = 0;
      for (let i = 0; i < n; i++) if (ok[i]) abs[k++] = Math.abs(res[i]);
      const sg = 1.345 * (1.48 * middle(abs, k) + 1e-3);
      for (let i = 0; i < n; i++) if (ok[i]) W[i] = Math.abs(res[i]) > sg ? sg / Math.abs(res[i]) : 1;
    };
    const A = new Float64Array(dim * dim);
    const b = new Float64Array(dim);
    for (let it = 0; it < iters; it++) {
      if (read(M) < Math.max(25, n * 0.2)) return null;
      if (!it) {
        for (let i = 0, k = 0; i < n; i++) if (ok[i]) abs[k++] = val[i] - this.v[i];
        const m = middle(abs, count);
        for (let i = 0; i < n; i++) res[i] = val[i] - this.v[i] - m;
        robust();
      }
      A.fill(0);
      b.fill(0);
      for (let i = 0; i < n; i++) {
        if (!ok[i]) continue;
        const r = val[i] - this.v[i];
        const o = i * dim;
        for (let p = 0; p < dim; p++) {
          const jw = J[o + p] * W[i];
          b[p] += jw * r;
          for (let q = p; q < dim; q++) A[p * dim + q] += jw * J[o + q];
        }
      }
      let trace = 0;
      for (let p = 0; p < dim; p++) {
        trace += A[p * dim + p];
        for (let q = 0; q < p; q++) A[p * dim + q] = A[q * dim + p];
      }
      for (let p = 0; p < dim; p++) A[p * dim + p] += 1e-9 * trace;
      const dlt = solve(A, b, dim);
      if (!dlt || !dlt.every(Number.isFinite)) return null;
      for (let i = 0; i < n; i++) {
        if (!ok[i]) continue;
        let e = val[i] - this.v[i];
        for (let p = 0; p < dim; p++) e -= J[i * dim + p] * dlt[p];
        res[i] = e;
      }
      robust();
      const back = inv33(this.step(dlt));
      if (!back) return null;
      const next = mul33(M, back).map((v, _, a) => v / a[8]);
      // Quanto os cantos do pedaço andaram nesta volta.
      let moved = 0;
      for (const [cx, cy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const [px, py] = apply33(this.Ni, cx, cy);
        const p0 = apply33(M, px, py);
        const p1 = apply33(next, px, py);
        moved = Math.max(moved, Math.abs(p0[0] - p1[0]), Math.abs(p0[1] - p1[1]));
      }
      M = next;
      if (moved < 2e-3) break;
    }
    if (read(M) < Math.max(25, n * 0.2)) return null;
    // Semelhança com os pesos (o que está coberto conta pouco).
    let [s, sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      if (!ok[i]) continue;
      const q = W[i];
      s += q;
      sa += q * val[i];
      sb += q * this.v[i];
      saa += q * val[i] * val[i];
      sbb += q * this.v[i] * this.v[i];
      sab += q * val[i] * this.v[i];
    }
    const va = saa / s - (sa / s) ** 2;
    const vb = sbb / s - (sb / s) ** 2;
    return { M, like: va > 1e-3 && vb > 1e-3 ? (sab / s - (sa / s) * (sb / s)) / Math.sqrt(va * vb) : 0, seen: count / n };
  }
}

/** Abaixo disto, troca a referência pelo último quadro bom. */
const RENEW = 0.93;
/** Abaixo disto, não é o mesmo pedaço (algo passou na frente, ou ele saiu). */
const LOST = 0.7;
/** Quadros seguidos sem achar até desistir (algo passou na frente e ficou). */
export const SURFACE_GAP = 40;

interface Anchor {
  levels: { l: number; coarse: Template; fine: Template }[];
  /** Do quadro marcado para o quadro desta referência. */
  at: M33;
}

/** Segue o pedaço `area` (px do quadro) a partir do quadro `first`, um quadro por vez. */
export class SurfaceTracker {
  private anchor: Anchor;
  private M: M33 = ID;
  private speed: M33 = ID;
  private prev: Img[];
  /** Quadros seguidos sem achar. */
  lost = 0;
  /** O pedaço é liso demais para seguir. */
  readonly flat: boolean;

  constructor(first: Img[], private readonly area: Area, private readonly model: SurfaceModel) {
    this.prev = first;
    this.anchor = this.makeAnchor(first, ID);
    this.flat = !this.anchor.levels.some((x) => x.l === 0) || this.anchor.levels[this.anchor.levels.length - 1].fine.n < 60;
  }

  private makeAnchor(img: Img[], at: M33): Anchor {
    const back = inv33(at) ?? ID;
    const levels: Anchor['levels'] = [];
    for (let l = img.length - 1; l >= 0; l--) {
      const inside = (x: number, y: number) => {
        const k = 1 << l;
        const [a, b] = apply33(back, (x + 0.5) * k - 0.5, (y + 0.5) * k - 0.5);
        return insideArea(this.area, a, b);
      };
      const simple: SurfaceModel = l >= 2 || this.model === 'move' ? 'move' : 'turn';
      const coarse = new Template(img[l], inside, simple, 1500, l >= 2 ? 1 : 2);
      if (coarse.n < 25) continue;
      levels.push({ l, coarse, fine: l ? coarse : new Template(img[0], inside, this.model, 4000, 2) });
    }
    return { levels, at };
  }

  private find(a: Anchor, img: Img[], start: M33): { M: M33; like: number; seen: number } | null {
    let M = start;
    let r: ReturnType<Template['fit']> = null;
    for (const { l, coarse, fine } of a.levels) {
      if (l >= img.length) continue;
      const c = coarse.fit(img[l], level(M, l), 12);
      if (c && c.like > 0.3) M = unlevel(c.M, l);
      if (!l) {
        r = fine.fit(img[0], M, 30);
        // Partir do palpite sem o nível grosso, se ele atrapalhou.
        if ((!r || r.like < RENEW) && c) {
          const q = fine.fit(img[0], start, 30);
          if (q && (!r || q.like > r.like)) r = q;
        }
      }
    }
    return r;
  }

  /** null: não achou neste quadro (algo na frente). */
  next(img: Img[]): { M: M33; like: number } | null {
    const guess = mul33(this.speed, this.M);
    const undo = inv33(this.anchor.at) ?? ID;
    const starts = [guess, this.M];
    // Perdido: procura também em volta.
    if (this.lost) {
      const xs = this.area.map((q) => q.x);
      const ys = this.area.map((q) => q.y);
      const dx = (Math.max(...xs) - Math.min(...xs)) / 3;
      const dy = (Math.max(...ys) - Math.min(...ys)) / 3;
      for (const [i, j] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ])
        starts.push(mul33([1, 0, i * dx, 0, 1, j * dy, 0, 0, 1], this.M));
    }
    let r: { M: M33; like: number; seen: number } | null = null;
    for (const s of starts) {
      const q = this.find(this.anchor, img, mul33(s, undo));
      if (q && (!r || q.like > r.like)) r = q;
      if (r && r.like > RENEW) break;
    }
    let M = r && mul33(r.M, this.anchor.at);
    let like = r?.like ?? 0;
    if (like < RENEW && !this.lost) {
      const near = this.makeAnchor(this.prev, this.M);
      const q = this.find(near, img, this.speed);
      if (q && q.like > like - 0.02 && q.like >= LOST) {
        this.anchor = near;
        M = mul33(q.M, near.at);
        like = q.like;
      }
    }
    if (!M || like < LOST || !this.sane(M)) {
      this.lost++;
      return null;
    }
    M = M.map((v) => v / M![8]);
    const back = inv33(this.M);
    // A velocidade de agora é o palpite do próximo; depois de um sumiço, recomeça parada.
    this.speed = back && !this.lost ? this.calm(mul33(M, back)) : ID;
    this.M = M;
    this.prev = img;
    this.lost = 0;
    return { M, like };
  }

  /** Só o andar entra no palpite (tamanho e giro mudam pouco de um quadro para o outro). */
  private calm(d: M33): M33 {
    const c = this.area.reduce((s, q) => [s[0] + q.x / this.area.length, s[1] + q.y / this.area.length], [0, 0]);
    const at = apply33(this.M, c[0], c[1]);
    const to = apply33(d, at[0], at[1]);
    return [1, 0, to[0] - at[0], 0, 1, to[1] - at[1], 0, 0, 1];
  }

  /** O pedaço não pode virar do avesso nem mudar de tamanho de repente. */
  private sane(M: M33): boolean {
    const size = (m: M33) => {
      const p = this.area.map((q) => apply33(m, q.x, q.y));
      let s = 0;
      for (let i = 0; i < p.length; i++) {
        const q = p[(i + 1) % p.length];
        s += p[i][0] * q[1] - q[0] * p[i][1];
      }
      return s;
    };
    const k = size(M) / size(this.M);
    return k > 0.7 && k < 1.4;
  }
}

/** O que muda no pedaço seguido; "edge": não é um pedaço, é uma borda reta (src/core/edgeLine.ts). */
export type FollowModel = SurfaceModel | 'edge';

/** Uma miniatura do quadro, para achar os cortes. */
export function thumb(g: Gray, cols = 32, rows = 32): Float32Array {
  const out = new Float32Array(cols * rows);
  const bw = g.w / cols;
  const bh = g.h / rows;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let s = 0;
      let n = 0;
      for (let y = Math.floor(r * bh); y < Math.floor((r + 1) * bh); y += 2) for (let x = Math.floor(c * bw); x < Math.floor((c + 1) * bw); x += 2) (s += g.data[y * g.w + x]), n++;
      out[r * cols + c] = s / Math.max(1, n);
    }
  return out;
}

/** Entre estes dois quadros seguidos a cena mudou? (`before`: a diferença típica dos quadros de antes.) */
export function isCut(a: Float32Array, b: Float32Array, before: number): { cut: boolean; diff: number } {
  let ma = 0;
  let mb = 0;
  const n = a.length;
  for (let i = 0; i < n; i++) (ma += a[i] / n), (mb += b[i] / n);
  let [saa, sbb, sab, diff] = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
    sab += (a[i] - ma) * (b[i] - mb);
    diff += Math.abs(a[i] - b[i]) / n;
  }
  const like = sab / Math.sqrt(saa * sbb + 1e-6);
  return { cut: diff > 8 && diff > before * 4 && like < 0.75, diff };
}
