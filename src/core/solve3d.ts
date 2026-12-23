// Achar o 3D de um objeto do vídeo (um carro, uma casa, um móvel): de onde a câmera olha para ele em cada quadro.
//
// Com isso, um texto posto num lugar do objeto fica ali como se fosse parte dele: quando a câmera gira em volta, a
// perspectiva do texto muda junto (src/core/glue.ts usa o resultado). É o "camera tracker" dos programas de efeitos,
// só que preso ao objeto marcado e não ao mundo: o fundo que passa atrás de um carro andando não atrapalha.
//
// Como funciona:
//  1. trackPoints: centenas de cantinhos da imagem são seguidos de quadro em quadro (Lucas–Kanade em pirâmide, com
//     conferência de ida e volta);
//  2. solveObject: os pontos de dentro da área marcada dizem, juntos, onde a câmera estava em cada quadro e onde cada
//     ponto fica no objeto (ajuste de feixes, com perda robusta). Os quadros seguintes entram um a um, e só ficam os
//     pontos que se mexem como o objeto: o fundo, os reflexos e as pessoas se mexendo ficam de fora;
//  3. solvePlane: para uma coisa plana e pequena (um espelho, uma placa, uma tela), basta a homografia dela.
//
// Os dois devolvem a mesma coisa: uma matriz 3×4 por quadro, do espaço do objeto para a imagem (em larguras do quadro,
// a partir do meio dele). Puro (sem DOM nem disco): o processo principal entrega os quadros em cinza.

import type { Gray } from './tracking';

// ---------- seguir pontos ----------

/** Um ponto seguido: o quadro em que começa e onde ele está em cada quadro a partir dali (px do quadro analisado). */
export interface PointTrack {
  start: number;
  x: number[];
  y: number[];
}

interface Level {
  w: number;
  h: number;
  d: Float32Array;
}

const LEVELS = 4;
/** Meia janela do Lucas–Kanade (px). */
const HALF = 7;
/** Ida e volta: o ponto que não volta para onde estava (px) se perdeu. */
const BACK_MAX = 0.6;
/** De quantos em quantos quadros entram pontos novos no lugar dos perdidos. */
const DETECT_EVERY = 2;
/** Diferença média (tons de cinza) entre a janela de antes e a de depois: acima disto, não é o mesmo ponto. */
const RESIDUAL_MAX = 18;

/** Metade do tamanho, com um filtro de 4×4 (o desenho fino não vira outro desenho). */
function halve(a: Level): Level {
  const w = Math.max(1, a.w >> 1);
  const h = Math.max(1, a.h >> 1);
  const K = [0.125, 0.375, 0.375, 0.125];
  const tmp = new Float32Array(w * a.h);
  for (let y = 0; y < a.h; y++) {
    const r = y * a.w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let i = 0; i < 4; i++) s += K[i] * a.d[r + Math.min(a.w - 1, Math.max(0, 2 * x - 1 + i))];
      tmp[y * w + x] = s;
    }
  }
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let i = 0; i < 4; i++) {
      const r = Math.min(a.h - 1, Math.max(0, 2 * y - 1 + i)) * w;
      for (let x = 0; x < w; x++) d[y * w + x] += K[i] * tmp[r + x];
    }
  return { w, h, d };
}

function pyramid(g: Gray): Level[] {
  const out: Level[] = [{ w: g.w, h: g.h, d: Float32Array.from(g.data) }];
  while (out.length < LEVELS && Math.min(out.at(-1)!.w, out.at(-1)!.h) >= 48) out.push(halve(out.at(-1)!));
  return out;
}

const SIDE = 2 * HALF + 1;
/** Uma janela com um pixel a mais de cada lado (para o gradiente). */
const BIG = SIDE + 2;
const big = new Float32Array(BIG * BIG);
const winT = new Float32Array(SIDE * SIDE);
const winX = new Float32Array(SIDE * SIDE);
const winY = new Float32Array(SIDE * SIDE);
const winB = new Float32Array(SIDE * SIDE);

/** Copia a janela de `n`×`n` px que começa em (x, y), com fração de pixel (fora do quadro, a borda se repete). */
function patch(l: Level, x: number, y: number, n: number, out: Float32Array): void {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const { w, h, d } = l;
  const a = (1 - fx) * (1 - fy);
  const b = fx * (1 - fy);
  const c = (1 - fx) * fy;
  const e = fx * fy;
  if (ix >= 0 && iy >= 0 && ix + n < w && iy + n < h) {
    for (let j = 0, q = 0; j < n; j++) {
      let o = (iy + j) * w + ix;
      for (let i = 0; i < n; i++, o++, q++) out[q] = a * d[o] + b * d[o + 1] + c * d[o + w] + e * d[o + w + 1];
    }
    return;
  }
  const cx = (v: number) => Math.min(w - 1, Math.max(0, v));
  const cy = (v: number) => Math.min(h - 1, Math.max(0, v)) * w;
  for (let j = 0, q = 0; j < n; j++) {
    const r0 = cy(iy + j);
    const r1 = cy(iy + j + 1);
    for (let i = 0; i < n; i++, q++) {
      const x0 = cx(ix + i);
      const x1 = cx(ix + i + 1);
      out[q] = a * d[r0 + x0] + b * d[r0 + x1] + c * d[r1 + x0] + e * d[r1 + x1];
    }
  }
}

/** Leva o ponto (x, y) da imagem `A` para a `B`, partindo de (gx, gy). null: perdeu. */
function lucasKanade(A: Level[], B: Level[], x: number, y: number, gx: number, gy: number): { x: number; y: number; err: number } | null {
  let dx = gx - x;
  let dy = gy - y;
  let err = Infinity;
  for (let lv = A.length - 1; lv >= 0; lv--) {
    const k = 1 / (1 << lv);
    const a = A[lv];
    const b = B[lv];
    // O centro do pixel 0 de um nível fica entre os pixels 0 e 1 do nível de baixo.
    const px = (x + 0.5) * k - 0.5;
    const py = (y + 0.5) * k - 0.5;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    const n = SIDE * SIDE;
    patch(a, px - HALF - 1, py - HALF - 1, BIG, big);
    for (let j = 0, m = 0; j < SIDE; j++)
      for (let i = 0; i < SIDE; i++, m++) {
        const o = (j + 1) * BIG + i + 1;
        winT[m] = big[o];
        const ix = (big[o + 1] - big[o - 1]) / 2;
        const iy = (big[o + BIG] - big[o - BIG]) / 2;
        winX[m] = ix;
        winY[m] = iy;
        sxx += ix * ix;
        sxy += ix * iy;
        syy += iy * iy;
      }
    const det = sxx * syy - sxy * sxy;
    if (det < 1e-3 * n * n) {
      // Liso neste nível (reduzido, um cantinho some): segue para o próximo com o palpite que tem.
      if (lv === 0) return null;
      continue;
    }
    let ex = dx * k;
    let ey = dy * k;
    const ex0 = ex;
    const ey0 = ey;
    for (let it = 0; it < 12; it++) {
      let bx = 0;
      let by = 0;
      let e = 0;
      // A média da diferença sai (a luz mudou um pouco).
      let mean = 0;
      patch(b, px + ex - HALF, py + ey - HALF, SIDE, winB);
      for (let m = 0; m < n; m++) mean += winB[m] - winT[m];
      mean /= n;
      for (let m = 0; m < n; m++) {
        const df = winB[m] - winT[m] - mean;
        bx += df * winX[m];
        by += df * winY[m];
        e += Math.abs(df);
      }
      err = e / n;
      const ux = (syy * bx - sxy * by) / det;
      const uy = (sxx * by - sxy * bx) / det;
      ex -= ux;
      ey -= uy;
      if (ux * ux + uy * uy < 1e-5) break;
    }
    // Um nível que disparou não estraga o palpite dos outros.
    if (Math.hypot(ex - ex0, ey - ey0) > (lv === A.length - 1 ? 2 : 1.5) * HALF) {
      if (lv === 0) return null;
      ex = ex0;
      ey = ey0;
    }
    dx = ex / k;
    dy = ey / k;
  }
  const nx = x + dx;
  const ny = y + dy;
  const { w, h } = A[0];
  if (!(nx >= 2 && ny >= 2 && nx <= w - 3 && ny <= h - 3) || !(err <= RESIDUAL_MAX)) return null;
  return { x: nx, y: ny, err };
}

/** Cantos bons de seguir (menor autovalor da matriz de gradiente), longe `gap` px uns dos outros e dos de `taken`. */
function corners(l: Level, taken: { x: number; y: number }[], gap: number, max: number): { x: number; y: number }[] {
  const { w, h, d } = l;
  const gxx = new Float32Array(w * h);
  const gxy = new Float32Array(w * h);
  const gyy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const o = y * w + x;
      const ix = (d[o + 1] - d[o - 1]) / 2;
      const iy = (d[o + w] - d[o - w]) / 2;
      gxx[o] = ix * ix;
      gxy[o] = ix * iy;
      gyy[o] = iy * iy;
    }
  const R = 3;
  const box = (s: Float32Array): Float32Array => {
    const t = new Float32Array(w * h);
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let a = 0;
      for (let x = 0; x < w; x++) {
        a += s[y * w + x];
        if (x > 2 * R) a -= s[y * w + x - 2 * R - 1];
        if (x >= R) t[y * w + x - R] = a;
      }
    }
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let y = 0; y < h; y++) {
        a += t[y * w + x];
        if (y > 2 * R) a -= t[(y - 2 * R - 1) * w + x];
        if (y >= R) o[(y - R) * w + x] = a;
      }
    }
    return o;
  };
  const a = box(gxx);
  const b = box(gxy);
  const c = box(gyy);
  const score = new Float32Array(w * h);
  let top = 0;
  const m = HALF + 3;
  for (let y = m; y < h - m; y++)
    for (let x = m; x < w - m; x++) {
      const o = y * w + x;
      const tr = (a[o] + c[o]) / 2;
      score[o] = tr - Math.sqrt(Math.max(0, tr * tr - (a[o] * c[o] - b[o] * b[o])));
      if (score[o] > top) top = score[o];
    }
  // O corte é por pedaço do quadro: um canto forte (o contorno contra o céu) não apaga os fracos do resto.
  const cell = 48;
  const cw = Math.ceil(w / cell);
  const local = new Float32Array(cw * Math.ceil(h / cell));
  for (let y = m; y < h - m; y++) for (let x = m; x < w - m; x++) {
    const i = ((y / cell) | 0) * cw + ((x / cell) | 0);
    if (score[y * w + x] > local[i]) local[i] = score[y * w + x];
  }
  const cand: number[] = [];
  const floor = Math.max(60, top * 0.0005);
  for (let y = m; y < h - m; y++)
    for (let x = m; x < w - m; x++) {
      const o = y * w + x;
      const v = score[o];
      if (v < floor || v < 0.04 * local[((y / cell) | 0) * cw + ((x / cell) | 0)]) continue;
      if (v >= score[o - 1] && v > score[o + 1] && v >= score[o - w] && v > score[o + w] && v >= score[o - w - 1] && v > score[o + w + 1] && v >= score[o - w + 1] && v > score[o + w - 1]) cand.push(o);
    }
  cand.sort((p, q) => score[q] - score[p]);
  const gw = Math.ceil(w / gap);
  const gh = Math.ceil(h / gap);
  const grid: { x: number; y: number }[][] = Array.from({ length: gw * gh }, () => []);
  const put = (p: { x: number; y: number }) => {
    const gx = Math.min(gw - 1, Math.max(0, (p.x / gap) | 0));
    const gy = Math.min(gh - 1, Math.max(0, (p.y / gap) | 0));
    grid[gy * gw + gx].push(p);
  };
  const free = (x: number, y: number) => {
    const gx = (x / gap) | 0;
    const gy = (y / gap) | 0;
    for (let j = Math.max(0, gy - 1); j <= Math.min(gh - 1, gy + 1); j++)
      for (let i = Math.max(0, gx - 1); i <= Math.min(gw - 1, gx + 1); i++) for (const q of grid[j * gw + i]) if ((q.x - x) ** 2 + (q.y - y) ** 2 < gap * gap) return false;
    return true;
  };
  for (const t of taken) put(t);
  const out: { x: number; y: number }[] = [];
  for (const o of cand) {
    if (out.length >= max) break;
    const p = { x: o % w, y: (o / w) | 0 };
    if (!free(p.x, p.y)) continue;
    put(p);
    out.push(p);
  }
  return out;
}

/**
 * Segue pontos do vídeo quadro a quadro. `next` recebe os quadros na ordem; os pontos perdidos são trocados por outros
 * (até `max` ao mesmo tempo), então sempre há pontos novos nos lugares que vão aparecendo.
 */
export class PointTracker {
  readonly tracks: PointTrack[] = [];
  private live: PointTrack[] = [];
  private prev: Level[] | null = null;
  private n = 0;

  constructor(private readonly max = 700) {}

  get frames(): number {
    return this.n;
  }

  next(g: Gray): void {
    const cur = pyramid(g);
    if (this.prev) {
      const kept: PointTrack[] = [];
      for (const t of this.live) {
        const i = t.x.length - 1;
        const x = t.x[i];
        const y = t.y[i];
        // O palpite: o ponto continua andando como vinha.
        const gx = i > 0 ? 2 * x - t.x[i - 1] : x;
        const gy = i > 0 ? 2 * y - t.y[i - 1] : y;
        const f = lucasKanade(this.prev, cur, x, y, gx, gy);
        if (!f) continue;
        const b = lucasKanade(cur, this.prev, f.x, f.y, x, y);
        if (!b || Math.hypot(b.x - x, b.y - y) > BACK_MAX) continue;
        t.x.push(f.x);
        t.y.push(f.y);
        kept.push(t);
      }
      this.live = kept;
    }
    const gap = Math.max(6, Math.sqrt((g.w * g.h) / this.max) * 0.62);
    if (this.n % DETECT_EVERY === 0 && this.live.length < this.max * 0.92) {
      const taken = this.live.map((t) => ({ x: t.x.at(-1)!, y: t.y.at(-1)! }));
      for (const p of corners(cur[0], taken, gap, this.max - this.live.length)) {
        const t: PointTrack = { start: this.n, x: [p.x], y: [p.y] };
        this.live.push(t);
        this.tracks.push(t);
      }
    }
    this.prev = cur;
    this.n++;
  }
}

// ---------- contas 3D ----------

/** Câmera num quadro: o ponto X do objeto aparece em f·(R·X + t), dividido pela profundidade. */
interface Cam {
  R: number[];
  t: number[];
}

const mul3 = (a: number[], b: number[]): number[] => {
  const o = new Array<number>(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
};

/** Giro de Rodrigues: o vetor é o eixo vezes o ângulo (linhas primeiro). */
export function rodrigues(x: number, y: number, z: number): number[] {
  const a = Math.hypot(x, y, z);
  if (a < 1e-12) return [1, -z, y, z, 1, -x, -y, x, 1];
  const s = Math.sin(a) / a;
  const c = (1 - Math.cos(a)) / (a * a);
  return [1 - c * (y * y + z * z), c * x * y - s * z, c * x * z + s * y, c * x * y + s * z, 1 - c * (x * x + z * z), c * y * z - s * x, c * x * z - s * y, c * y * z + s * x, 1 - c * (x * x + y * y)];
}

/** Resolve A·x = b (A simétrica e positiva, n×n, linhas primeiro) no lugar. false: não deu. */
function cholesky(A: Float64Array, b: Float64Array, n: number): boolean {
  for (let j = 0; j < n; j++) {
    const rj = j * n;
    let d = A[rj + j];
    for (let k = 0; k < j; k++) d -= A[rj + k] * A[rj + k];
    if (!(d > 1e-18)) return false;
    d = Math.sqrt(d);
    A[rj + j] = d;
    for (let i = j + 1; i < n; i++) {
      const ri = i * n;
      let s = A[ri + j];
      for (let k = 0; k < j; k++) s -= A[ri + k] * A[rj + k];
      A[ri + j] = s / d;
    }
  }
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= A[i * n + k] * b[k];
    b[i] = s / A[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < n; k++) s -= A[k * n + i] * b[k];
    b[i] = s / A[i * n + i];
  }
  return true;
}

/** Uma medida: o ponto `p` visto pela câmera `c` em (u, v) (larguras do quadro, a partir do meio). */
interface Obs {
  c: number;
  p: number;
  u: number;
  v: number;
}

interface Bundle {
  cams: Cam[];
  pts: number[][];
  f: number;
}

/** Erro de uma medida (larguras do quadro); atrás da câmera, null. */
function residual(b: Bundle, o: Obs): [number, number] | null {
  const { R, t } = b.cams[o.c];
  const X = b.pts[o.p];
  const z = R[6] * X[0] + R[7] * X[1] + R[8] * X[2] + t[2];
  if (z < 1e-3) return null;
  return [(b.f * (R[0] * X[0] + R[1] * X[1] + R[2] * X[2] + t[0])) / z - o.u, (b.f * (R[3] * X[0] + R[4] * X[1] + R[5] * X[2] + t[1])) / z - o.v];
}

/** Perda de Cauchy: um ponto que se mexe de outro jeito pesa cada vez menos. */
const loss = (r2: number, s2: number) => s2 * Math.log(1 + r2 / s2);

function cost(b: Bundle, obs: Obs[], s2: number): number {
  let e = 0;
  for (const o of obs) {
    const r = residual(b, o);
    e += r ? loss(r[0] * r[0] + r[1] * r[1], s2) : loss(1, s2);
  }
  return e;
}

/**
 * Ajuste de feixes (Levenberg–Marquardt com o complemento de Schur): acerta juntos as câmeras, os pontos e, com
 * `focal`, a lente. `s`: a escala do erro comum (larguras do quadro). Muda `b`; devolve o custo.
 */
function bundle(b: Bundle, obs: Obs[], s: number, opt: { focal: boolean; iters: number; fixPts?: boolean }): number {
  const s2 = s * s;
  const nc = b.cams.length;
  const np = opt.fixPts ? 0 : b.pts.length;
  const fi = nc * 6;
  const n = fi + (opt.focal ? 1 : 0);
  let lambda = 1e-3;
  let cur = cost(b, obs, s2);
  const byPt: Obs[][] = Array.from({ length: b.pts.length }, () => []);
  for (const o of obs) byPt[o.p].push(o);
  for (let it = 0; it < opt.iters; it++) {
    const U = new Float64Array(n * n);
    const g = new Float64Array(n);
    const V = new Float64Array(np * 6);
    const gp = new Float64Array(np * 3);
    /** Por ponto: os blocos W (7 linhas: 6 da câmera e 1 da lente; 3 colunas) de cada medida. */
    const Ws: (Float64Array | null)[] = new Array(b.pts.length).fill(null);
    const Jc = new Float64Array(14);
    const Jp = new Float64Array(6);
    for (let p = 0; p < b.pts.length; p++) {
      const list = byPt[p];
      if (!list.length) continue;
      const W = np ? new Float64Array(list.length * 21) : null;
      Ws[p] = W;
      for (let k = 0; k < list.length; k++) {
        const o = list[k];
        const r = residual(b, o);
        if (!r) continue;
        const { R, t } = b.cams[o.c];
        const X = b.pts[p];
        const rx = R[0] * X[0] + R[1] * X[1] + R[2] * X[2];
        const ry = R[3] * X[0] + R[4] * X[1] + R[5] * X[2];
        const rz = R[6] * X[0] + R[7] * X[1] + R[8] * X[2];
        const iz = 1 / (rz + t[2]);
        const x = (rx + t[0]) * iz;
        const y = (ry + t[1]) * iz;
        const w = 1 / (1 + (r[0] * r[0] + r[1] * r[1]) / s2);
        const fz = b.f * iz;
        // d(u, v)/d(Xc) = fz·[1, 0, −x; 0, 1, −y]; o giro pequeno w muda Xc em w × (R·X).
        Jc[0] = fz * (x * -ry);
        Jc[1] = fz * (rz + x * rx);
        Jc[2] = fz * -ry;
        Jc[3] = fz;
        Jc[4] = 0;
        Jc[5] = -fz * x;
        Jc[6] = x;
        Jc[7] = fz * (-rz - y * ry);
        Jc[8] = fz * (y * rx);
        Jc[9] = fz * rx;
        Jc[10] = 0;
        Jc[11] = fz;
        Jc[12] = -fz * y;
        Jc[13] = y;
        for (let a = 0; a < 3; a++) {
          Jp[a] = fz * (R[a] - x * R[6 + a]);
          Jp[3 + a] = fz * (R[3 + a] - y * R[6 + a]);
        }
        const c0 = o.c * 6;
        const m = opt.focal ? 7 : 6;
        for (let a = 0; a < m; a++) {
          const ia = a === 6 ? fi : c0 + a;
          g[ia] -= w * (Jc[a] * r[0] + Jc[7 + a] * r[1]);
          for (let q = 0; q <= a; q++) {
            const iq = q === 6 ? fi : c0 + q;
            U[ia * n + iq] += w * (Jc[a] * Jc[q] + Jc[7 + a] * Jc[7 + q]);
          }
          if (W) for (let q = 0; q < 3; q++) W[k * 21 + a * 3 + q] = w * (Jc[a] * Jp[q] + Jc[7 + a] * Jp[3 + q]);
        }
        if (np) {
          const vo = p * 6;
          V[vo] += w * (Jp[0] * Jp[0] + Jp[3] * Jp[3]);
          V[vo + 1] += w * (Jp[0] * Jp[1] + Jp[3] * Jp[4]);
          V[vo + 2] += w * (Jp[0] * Jp[2] + Jp[3] * Jp[5]);
          V[vo + 3] += w * (Jp[1] * Jp[1] + Jp[4] * Jp[4]);
          V[vo + 4] += w * (Jp[1] * Jp[2] + Jp[4] * Jp[5]);
          V[vo + 5] += w * (Jp[2] * Jp[2] + Jp[5] * Jp[5]);
          for (let q = 0; q < 3; q++) gp[p * 3 + q] -= w * (Jp[q] * r[0] + Jp[3 + q] * r[1]);
        }
      }
    }
    let better = false;
    for (let tryN = 0; tryN < 8; tryN++) {
      const S = Float64Array.from(U);
      const rhs = Float64Array.from(g);
      for (let i = 0; i < n; i++) S[i * n + i] += lambda * U[i * n + i] + 1e-9;
      const Vi = new Float64Array(np * 6);
      for (let p = 0; p < np; p++) {
        const W = Ws[p];
        if (!W) continue;
        const o = p * 6;
        const a = V[o] * (1 + lambda) + 1e-9;
        const d = V[o + 3] * (1 + lambda) + 1e-9;
        const h = V[o + 5] * (1 + lambda) + 1e-9;
        const [, bb, c, , e] = [0, V[o + 1], V[o + 2], 0, V[o + 4]];
        const A = d * h - e * e;
        const B = c * e - bb * h;
        const C = bb * e - c * d;
        const det = a * A + bb * B + c * C;
        if (!(Math.abs(det) > 1e-30)) continue;
        const q = 1 / det;
        Vi[o] = A * q;
        Vi[o + 1] = B * q;
        Vi[o + 2] = C * q;
        Vi[o + 3] = (a * h - c * c) * q;
        Vi[o + 4] = (bb * c - a * e) * q;
        Vi[o + 5] = (a * d - bb * bb) * q;
        const list = byPt[p];
        const m = opt.focal ? 7 : 6;
        const Y = new Float64Array(list.length * 21);
        for (let k = 0; k < list.length; k++)
          for (let r = 0; r < m; r++) {
            const wo = k * 21 + r * 3;
            const w0 = W[wo];
            const w1 = W[wo + 1];
            const w2 = W[wo + 2];
            Y[wo] = w0 * Vi[o] + w1 * Vi[o + 1] + w2 * Vi[o + 2];
            Y[wo + 1] = w0 * Vi[o + 1] + w1 * Vi[o + 3] + w2 * Vi[o + 4];
            Y[wo + 2] = w0 * Vi[o + 2] + w1 * Vi[o + 4] + w2 * Vi[o + 5];
            const ia = r === 6 ? fi : list[k].c * 6 + r;
            rhs[ia] -= Y[wo] * gp[p * 3] + Y[wo + 1] * gp[p * 3 + 1] + Y[wo + 2] * gp[p * 3 + 2];
          }
        // S −= Y·Wᵀ (só o triângulo de baixo).
        for (let k = 0; k < list.length; k++)
          for (let r = 0; r < m; r++) {
            const ia = r === 6 ? fi : list[k].c * 6 + r;
            const yo = k * 21 + r * 3;
            for (let l = 0; l < list.length; l++)
              for (let s1 = 0; s1 < m; s1++) {
                const iq = s1 === 6 ? fi : list[l].c * 6 + s1;
                if (iq > ia) continue;
                const wo = l * 21 + s1 * 3;
                S[ia * n + iq] -= Y[yo] * W[wo] + Y[yo + 1] * W[wo + 1] + Y[yo + 2] * W[wo + 2];
              }
          }
      }
      if (!cholesky(S, rhs, n)) {
        lambda *= 10;
        continue;
      }
      const next: Bundle = {
        f: b.f + (opt.focal ? rhs[fi] : 0),
        cams: b.cams.map((c, i) => {
          const o = i * 6;
          return { R: mul3(rodrigues(rhs[o], rhs[o + 1], rhs[o + 2]), c.R), t: [c.t[0] + rhs[o + 3], c.t[1] + rhs[o + 4], c.t[2] + rhs[o + 5]] };
        }),
        pts: b.pts,
      };
      if (np)
        next.pts = b.pts.map((X, p) => {
          const W = Ws[p];
          if (!W) return X;
          const list = byPt[p];
          let r0 = gp[p * 3];
          let r1 = gp[p * 3 + 1];
          let r2 = gp[p * 3 + 2];
          const m = opt.focal ? 7 : 6;
          for (let k = 0; k < list.length; k++)
            for (let r = 0; r < m; r++) {
              const d = rhs[r === 6 ? fi : list[k].c * 6 + r];
              const wo = k * 21 + r * 3;
              r0 -= W[wo] * d;
              r1 -= W[wo + 1] * d;
              r2 -= W[wo + 2] * d;
            }
          const o = p * 6;
          return [X[0] + Vi[o] * r0 + Vi[o + 1] * r1 + Vi[o + 2] * r2, X[1] + Vi[o + 1] * r0 + Vi[o + 3] * r1 + Vi[o + 4] * r2, X[2] + Vi[o + 2] * r0 + Vi[o + 4] * r1 + Vi[o + 5] * r2];
        });
      const c = next.f > 0.2 && next.f < 20 ? cost(next, obs, s2) : Infinity;
      if (c < cur) {
        const gain = (cur - c) / cur;
        b.cams = next.cams;
        b.pts = next.pts;
        b.f = next.f;
        cur = c;
        lambda = Math.max(1e-9, lambda / 6);
        better = gain > 1e-5;
        break;
      }
      lambda *= 6;
    }
    if (!better) break;
  }
  return cur;
}

/** O ponto do objeto que aparece nestas medidas (câmeras conhecidas): mínimos quadrados e três passos de Gauss–Newton. */
export function triangulate(views: { R: number[]; t: number[]; f: number; u: number; v: number }[]): number[] | null {
  const solve = (A: Float64Array, g: Float64Array) => (cholesky(A, g, 3) ? [g[0], g[1], g[2]] : null);
  let A = new Float64Array(9);
  let g = new Float64Array(3);
  for (const { R, t, f, u, v } of views)
    for (const [k, m, d] of [
      [0, u / f, t[0]],
      [3, v / f, t[1]],
    ]) {
      const a = [R[k] - m * R[6], R[k + 1] - m * R[7], R[k + 2] - m * R[8]];
      const e = m * t[2] - d;
      for (let i = 0; i < 3; i++) {
        g[i] += a[i] * e;
        for (let j = 0; j < 3; j++) A[i * 3 + j] += a[i] * a[j];
      }
    }
  let X = solve(A, g);
  if (!X) return null;
  for (let it = 0; it < 4; it++) {
    A = new Float64Array(9);
    g = new Float64Array(3);
    for (const { R, t, f, u, v } of views) {
      const z = R[6] * X[0] + R[7] * X[1] + R[8] * X[2] + t[2];
      if (z < 1e-3) return null;
      const x = (R[0] * X[0] + R[1] * X[1] + R[2] * X[2] + t[0]) / z;
      const y = (R[3] * X[0] + R[4] * X[1] + R[5] * X[2] + t[1]) / z;
      for (const [k, q, r] of [
        [0, x, f * x - u],
        [3, y, f * y - v],
      ]) {
        const J = [(f * (R[k] - q * R[6])) / z, (f * (R[k + 1] - q * R[7])) / z, (f * (R[k + 2] - q * R[8])) / z];
        for (let i = 0; i < 3; i++) {
          g[i] -= J[i] * r;
          for (let j = 0; j < 3; j++) A[i * 3 + j] += J[i] * J[j];
        }
      }
    }
    for (let i = 0; i < 3; i++) A[i * 4] *= 1 + 1e-9;
    const d = solve(A, g);
    if (!d) return X;
    X = [X[0] + d[0], X[1] + d[1], X[2] + d[2]];
  }
  return X;
}

/** Cosseno do ângulo entre as direções em que duas câmeras veem o ponto. */
function parallax(a: Cam, b: Cam, X: number[]): number {
  const dir = ({ R, t }: Cam) => {
    // Centro da câmera: −Rᵀ·t.
    const c = [0, 1, 2].map((i) => -(R[i] * t[0] + R[3 + i] * t[1] + R[6 + i] * t[2]));
    const d = [X[0] - c[0], X[1] - c[1], X[2] - c[2]];
    const n = Math.hypot(d[0], d[1], d[2]) || 1;
    return d.map((q) => q / n);
  };
  const p = dir(a);
  const q = dir(b);
  return p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
}

export interface SolvedPoint {
  X: [number, number, number];
  /** Primeiro e último quadro em que o ponto foi visto. */
  from: number;
  to: number;
}

export interface ObjectSolve {
  /** Primeiro quadro resolvido; `cams[i]` é o quadro `from + i`. */
  from: number;
  /** Matriz 3×4 (linhas primeiro) de cada quadro: do objeto para a imagem, em larguras do quadro a partir do meio. */
  cams: number[][];
  /** Lente: a distância focal em larguras do quadro. */
  focal: number;
  points: SolvedPoint[];
  /** Erro típico (mediana), em px do quadro analisado. */
  miss: number;
  /** Quanto a câmera girou em volta do objeto (graus). */
  orbit: number;
}

/** Área marcada: um polígono em px do quadro analisado. */
export type Area = { x: number; y: number }[];

export function insideArea(a: Area, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
    const p = a[i];
    const q = a[j];
    if (p.y > y !== q.y > y && x < ((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x) inside = !inside;
  }
  return inside;
}

/** Medidas de menos num quadro: sem isto, a câmera dele não é confiável. */
const MIN_POINTS = 12;

/**
 * Acha a câmera em volta do objeto marcado no quadro `ref` (dentro de `area`), em todos os quadros que der.
 * `tracks` vem do PointTracker, com os quadros em w×h px. Erro (texto para a pessoa) quando não dá.
 */
export function solveObject(tracks: PointTrack[], frames: number, w: number, h: number, ref: number, area: Area): ObjectSolve | { error: string } {
  const has = (t: PointTrack, i: number) => i >= t.start && i < t.start + t.x.length;
  const uv = (t: PointTrack, i: number): [number, number] => [(t.x[i - t.start] + 0.5 - w / 2) / w, (t.y[i - t.start] + 0.5 - h / 2) / w];
  const long = tracks.filter((t) => t.x.length >= 5);
  const seeds = long.filter((t) => has(t, ref) && insideArea(area, t.x[ref - t.start], t.y[ref - t.start]));
  if (seeds.length < 20) return { error: 'A área marcada tem poucos detalhes para seguir. Marque uma parte maior do objeto, com cantos e desenhos.' };
  const px = 1 / w;
  // ---- o começo: uma janela em volta do quadro marcado em que boa parte dos pontos ainda aparece ----
  const alive = (i: number) => seeds.filter((t) => has(t, i)).length;
  let best: { b: Bundle; ids: PointTrack[]; frames: number[]; score: number } | null = null;
  for (const keep of [0.65, 0.4]) {
    const need = Math.max(20, seeds.length * keep);
    let a = ref;
    let z = ref;
    while (a > 0 && alive(a - 1) >= need && z - a < 60) a--;
    while (z < frames - 1 && alive(z + 1) >= need && z - a < 60) z++;
    if (z - a < 4) continue;
    const count = Math.min(9, z - a + 1);
    const fr = [...new Set(Array.from({ length: count }, (_, i) => Math.round(a + ((z - a) * i) / (count - 1))))];
    const home = fr.reduce((p, q, i) => (Math.abs(q - ref) < Math.abs(fr[p] - ref) ? i : p), 0);
    let ids = seeds.filter((t) => fr.filter((i) => has(t, i)).length >= Math.max(3, fr.length * 0.6) && has(t, fr[home]));
    if (ids.length < 15) continue;
    if (ids.length > 160) ids = ids.filter((_, i) => i % Math.ceil(ids.length / 160) === 0);
    const obs: Obs[] = [];
    ids.forEach((t, p) =>
      fr.forEach((i, c) => {
        if (has(t, i)) obs.push({ c, p, u: uv(t, i)[0], v: uv(t, i)[1] });
      }),
    );
    // Palpites de giro: parado, ou a câmera indo em volta para cada lado; e três lentes. Fica o que explica melhor.
    const mid = [0, 1].map((k) => ids.reduce((s, t) => s + uv(t, fr[home])[k], 0) / ids.length);
    for (const f of [0.8, 1.4, 2.4])
      for (const [ry, rx] of [
        [0, 0],
        [0.35, 0],
        [-0.35, 0],
        [0, 0.3],
        [0, -0.3],
      ]) {
        const depth = 5;
        const b: Bundle = {
          f,
          pts: ids.map((t) => {
            const [u, v] = uv(t, fr[home]);
            return [((u - mid[0]) * depth) / f, ((v - mid[1]) * depth) / f, 0];
          }),
          cams: fr.map((i, c) => {
            const s = (c - home) / Math.max(1, fr.length - 1);
            // Translação: o meio dos pontos cai onde ele aparece neste quadro.
            const on = ids.filter((t) => has(t, i) && has(t, fr[home]));
            const m = [0, 1].map((k) => mid[k] + on.reduce((q, t) => q + uv(t, i)[k] - uv(t, fr[home])[k], 0) / Math.max(1, on.length));
            return { R: rodrigues(rx * s, ry * s, 0), t: [(m[0] * depth) / f, (m[1] * depth) / f, depth] };
          }),
        };
        bundle(b, obs, 4 * px, { focal: false, iters: 12 });
        const c = bundle(b, obs, 1.2 * px, { focal: true, iters: 25 });
        const score = c / obs.length;
        if (!best || score < best.score * (best.frames.length < fr.length ? 1.3 : 1)) best = { b, ids, frames: fr, score };
      }
    if (best) break;
  }
  if (!best) return { error: 'Os pontos da área marcada somem rápido demais. Marque num quadro em que o objeto aparece nítido e por mais tempo.' };

  // ---- os outros quadros, um a um, para os dois lados ----
  const f0 = best.b.f;
  let focal = f0;
  const cams = new Map<number, Cam>();
  best.frames.forEach((i, c) => cams.set(i, best!.b.cams[c]));
  const pts = new Map<PointTrack, number[]>();
  const errAt = (t: PointTrack, X: number[], i: number, c = cams.get(i)!) => {
    const [u, v] = uv(t, i);
    const r = residual({ cams: [c], pts: [X], f: focal }, { c: 0, p: 0, u, v });
    return r ? Math.hypot(r[0], r[1]) / px : Infinity;
  };
  /** Quadros usados para situar um ponto (até 12, espalhados). */
  const views = (t: PointTrack) => {
    const on: number[] = [];
    for (let i = t.start; i < t.start + t.x.length; i++) if (cams.has(i)) on.push(i);
    const s = Math.max(1, on.length / 12);
    return { on, some: Array.from({ length: Math.min(12, on.length) }, (_, k) => on[Math.min(on.length - 1, Math.floor(k * s))]) };
  };
  const extent = () => {
    const all = [...pts.values()];
    const med = [0, 1, 2].map((k) => median(all.map((X) => X[k])));
    const r = median(all.map((X) => Math.hypot(X[0] - med[0], X[1] - med[1], X[2] - med[2])));
    return { med, r };
  };
  const place = (cand: PointTrack[], tol: number) => {
    const ext = pts.size > 20 ? extent() : null;
    for (const t of cand) {
      const { on, some } = views(t);
      if (on.length < 4) continue;
      const X = triangulate(some.map((i) => ({ ...cams.get(i)!, f: focal, u: uv(t, i)[0], v: uv(t, i)[1] })));
      if (!X) {
        pts.delete(t);
        continue;
      }
      // Sem ângulo entre a primeira e a última vista, a distância é chute.
      const cos = parallax(cams.get(on[0])!, cams.get(on.at(-1)!)!, X);
      const e = some.map((i) => errAt(t, X, i));
      const far = ext && Math.hypot(X[0] - ext.med[0], X[1] - ext.med[1], X[2] - ext.med[2]) > 8 * ext.r;
      if (cos > 0.9998 || far || median(e) > tol || Math.max(...e) > 3 * tol) pts.delete(t);
      else pts.set(t, X);
    }
  };
  const pose = (i: number, guess: Cam): { cam: Cam; good: number; err: number } | null => {
    const on = [...pts].filter(([t]) => has(t, i));
    if (on.length < MIN_POINTS) return null;
    const b: Bundle = { cams: [guess], pts: on.map(([, X]) => X), f: focal };
    const obs = on.map(([t], p) => ({ c: 0, p, u: uv(t, i)[0], v: uv(t, i)[1] }));
    bundle(b, obs, 4 * px, { focal: false, iters: 15, fixPts: true });
    bundle(b, obs, 1 * px, { focal: false, iters: 15, fixPts: true });
    const e = on.map(([t, X]) => errAt(t, X, i, b.cams[0]));
    const ok = e.filter((q) => q < 2.5);
    return { cam: b.cams[0], good: ok.length, err: median(e) };
  };
  /** Ajuste de tudo: até `maxCams` quadros espalhados (os outros são refeitos depois, com os pontos já acertados). */
  const refine = (maxCams: number, iters: number, freeFocal: boolean) => {
    const all = [...cams.keys()].sort((p, q) => p - q);
    const step = Math.max(1, all.length / maxCams);
    const use = [...new Set(Array.from({ length: Math.min(maxCams, all.length) }, (_, k) => all[Math.min(all.length - 1, Math.round(k * step))]))];
    const idx = new Map(use.map((i, c) => [i, c]));
    const list = [...pts.keys()].filter((t) => use.filter((i) => has(t, i)).length >= 2);
    const obs: Obs[] = [];
    list.forEach((t, p) => {
      for (const i of use) if (has(t, i)) obs.push({ c: idx.get(i)!, p, u: uv(t, i)[0], v: uv(t, i)[1] });
    });
    const b: Bundle = { cams: use.map((i) => cams.get(i)!), pts: list.map((t) => pts.get(t)!), f: focal };
    bundle(b, obs, 0.8 * px, { focal: freeFocal, iters });
    focal = b.f;
    use.forEach((i, c) => cams.set(i, b.cams[c]));
    list.forEach((t, p) => pts.set(t, b.pts[p]));
    const used = new Set(use);
    for (const i of all) {
      if (used.has(i)) continue;
      const r = pose(i, cams.get(i)!);
      if (r) cams.set(i, r.cam);
    }
  };
  place(best.ids, 2);
  if (pts.size < 15) return { error: 'Não consegui entender o formato do objeto. Marque uma área maior dele, num quadro nítido.' };
  // Os quadros entre os da janela.
  const w0 = best.frames[0];
  const w1 = best.frames.at(-1)!;
  for (let i = w0; i <= w1; i++) {
    if (cams.has(i)) continue;
    const near = [...cams.keys()].reduce((p, q) => (Math.abs(q - i) < Math.abs(p - i) ? q : p));
    const r = pose(i, cams.get(near)!);
    if (r && r.good >= MIN_POINTS) cams.set(i, r.cam);
  }
  place(seeds, 1.5);
  refine(20, 20, true);
  let lo = w0;
  let hi = w1;
  let stopLo = false;
  let stopHi = false;
  let sinceRefine = 0;
  while ((!stopLo && lo > 0) || (!stopHi && hi < frames - 1)) {
    for (const dir of [1, -1]) {
      if (dir > 0 ? stopHi || hi >= frames - 1 : stopLo || lo <= 0) continue;
      const i = dir > 0 ? hi + 1 : lo - 1;
      const r = pose(i, cams.get(i - dir)!);
      if (!r || r.good < MIN_POINTS || r.err > 3) {
        if (dir > 0) stopHi = true;
        else stopLo = true;
        continue;
      }
      cams.set(i, r.cam);
      if (dir > 0) hi = i;
      else lo = i;
      // Pontos novos: os que nasceram perto e já foram vistos por ângulos diferentes.
      place(long.filter((t) => has(t, i) && !pts.has(t)), 1.2);
      if (++sinceRefine >= 8) {
        sinceRefine = 0;
        refine(16, 8, false);
        place([...pts.keys()], 1.5);
      }
    }
  }
  refine(40, 25, true);
  place([...pts.keys()], 1.3);
  place(long.filter((t) => !pts.has(t)), 1);
  refine(60, 25, true);
  place([...pts.keys()], 1.2);
  if (pts.size < 15) return { error: 'O objeto mudou demais entre os quadros. Marque uma área com mais detalhes que não se mexam sozinhos.' };
  // Todos os quadros refeitos com os pontos finais (nenhum fica com a conta de antes).
  const errs: number[] = [];
  for (let i = lo; i <= hi; i++) {
    const r = cams.has(i) ? pose(i, cams.get(i)!) : null;
    if (r) {
      cams.set(i, r.cam);
      errs.push(r.err);
    }
  }
  const out: number[][] = [];
  for (let i = lo; i <= hi; i++) {
    const c = cams.get(i) ?? cams.get(i - 1)!;
    if (!cams.has(i)) cams.set(i, c);
    out.push([0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((q) => (r < 2 ? focal : 1) * (q < 3 ? c.R[r * 3 + q] : c.t[r]))));
  }
  const O = extent().med;
  let cosMin = 1;
  for (let i = lo; i <= hi; i += Math.max(1, Math.floor((hi - lo) / 24))) for (let j = i; j <= hi; j += Math.max(1, Math.floor((hi - lo) / 24))) cosMin = Math.min(cosMin, parallax(cams.get(i)!, cams.get(j)!, O));
  return {
    from: lo,
    cams: out,
    focal,
    points: [...pts].map(([t, X]) => ({ X: [X[0], X[1], X[2]], from: t.start, to: t.start + t.x.length - 1 })),
    miss: median(errs),
    orbit: (Math.acos(Math.max(-1, Math.min(1, cosMin))) * 180) / Math.PI,
  };
}

export function median(v: number[]): number {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1];
}

// ---------- coisa plana ----------

/** Resolve A·x = b por eliminação com pivô (n pequeno). null: sem solução. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    if (Math.abs(M[p][i]) < 1e-14) return null;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const k = M[r][i] / M[i][i];
      if (k) for (let c = i; c <= n; c++) M[r][c] -= k * M[i][c];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

type Pair = { x: number; y: number; u: number; v: number };
/** Quanto a coisa plana pode mudar de um quadro para o outro: andar, crescer e girar; inclinar; ou a perspectiva toda. */
type PlaneModel = 'similar' | 'affine' | 'perspective';

const applyH = (H: number[], x: number, y: number): [number, number] => {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
};

/** A transformação do plano que leva (x, y) a (u, v), com perda robusta de escala `s`. */
function fitPlane(pairs: Pair[], model: PlaneModel, s: number, start?: number[]): number[] | null {
  let H = start ?? null;
  const n = model === 'similar' ? 4 : model === 'affine' ? 6 : 8;
  for (let it = 0; it < 12; it++) {
    const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const b = new Array<number>(n).fill(0);
    for (const { x, y, u, v } of pairs) {
      let k = 1;
      let w = 1;
      if (H) {
        const [a, c] = applyH(H, x, y);
        // Começa com a perda larga e aperta: um palpite ruim não joga fora os pontos bons.
        const sc = s * Math.max(1, 4 - it);
        k = 1 / (1 + ((a - u) ** 2 + (c - v) ** 2) / (sc * sc));
        w = H[6] * x + H[7] * y + H[8];
      }
      const rows: [number[], number][] =
        model === 'similar'
          ? [
              [[x, -y, 1, 0], u],
              [[y, x, 0, 1], v],
            ]
          : model === 'affine'
            ? [
                [[x, y, 1, 0, 0, 0], u],
                [[0, 0, 0, x, y, 1], v],
              ]
            : [
                [[x, y, 1, 0, 0, 0, -x * u, -y * u], u],
                [[0, 0, 0, x, y, 1, -x * v, -y * v], v],
              ];
      const q = k / (w * w);
      for (const [r, d] of rows)
        for (let i = 0; i < n; i++) {
          b[i] += q * r[i] * d;
          for (let j = 0; j < n; j++) A[i][j] += q * r[i] * r[j];
        }
    }
    const h = solveLinear(A, b);
    if (!h) return H;
    H = model === 'similar' ? [h[0], -h[1], h[2], h[1], h[0], h[3], 0, 0, 1] : model === 'affine' ? [...h, 0, 0, 1] : [...h, 1];
  }
  return H;
}

/** Lente suposta (larguras do quadro) para dar profundidade a uma coisa plana: só muda quem sai do plano. */
export const PLANE_FOCAL = 1.4;

/**
 * Segue uma coisa plana (um espelho, uma placa, uma tela): a perspectiva dela em cada quadro, a partir do quadro `ref`,
 * em que ela está dentro de `area`. O espaço do objeto é o próprio quadro marcado (larguras do quadro, a partir do
 * meio), no plano z = 0.
 */
export function solvePlane(tracks: PointTrack[], frames: number, w: number, h: number, ref: number, area: Area): ObjectSolve | { error: string } {
  const has = (t: PointTrack, i: number) => i >= t.start && i < t.start + t.x.length;
  const uv = (t: PointTrack, i: number): [number, number] => [(t.x[i - t.start] + 0.5 - w / 2) / w, (t.y[i - t.start] + 0.5 - h / 2) / w];
  const px = 1 / w;
  /** Onde cada ponto fica no plano (visto do quadro marcado). */
  const home = new Map<PointTrack, [number, number]>();
  for (const t of tracks) if (has(t, ref) && t.x.length >= 3 && insideArea(area, t.x[ref - t.start], t.y[ref - t.start])) home.set(t, uv(t, ref));
  if (home.size < 6) return { error: 'A área marcada tem poucos detalhes para seguir. Marque também a borda dela (a moldura, a beirada).' };
  const inArea = (H: number[], u: number, v: number) => insideArea(area, u * w + w / 2 - 0.5, v * w + h / 2 - 0.5) && Number.isFinite(H[0]);
  const run = (model: PlaneModel) => {
    const pts = new Map(home);
    const Hs = new Map<number, number[]>([[ref, [1, 0, 0, 0, 1, 0, 0, 0, 1]]]);
    const errs: number[] = [];
    let few = Infinity;
    const range = [ref, ref];
    for (const dir of [1, -1]) {
      for (let i = ref + dir; i >= 0 && i < frames; i += dir) {
        const before = Hs.get(i - dir)!;
        const pairs = [...pts].filter(([t]) => has(t, i)).map(([t, [x, y]]) => ({ t, x, y, u: uv(t, i)[0], v: uv(t, i)[1] }));
        if (pairs.length < 5) break;
        const H = fitPlane(pairs, model, 0.8 * px, before);
        if (!H || !H.every(Number.isFinite)) break;
        const e = pairs.map((q) => {
          const [a, c] = applyH(H, q.x, q.y);
          return Math.hypot(a - q.u, c - q.v) / px;
        });
        const good = e.filter((q) => q < 2).length;
        if (good < 5 || good < pairs.length * 0.35) break;
        few = Math.min(few, good);
        errs.push(median(e));
        Hs.set(i, H);
        range[dir > 0 ? 1 : 0] = i;
        // Os que se mexem de outro jeito (um reflexo no espelho) saem; os que nasceram na área entram.
        pairs.forEach((q, k) => {
          if (e[k] > 4) pts.delete(q.t);
        });
        const inv = invertH(H);
        if (inv)
          for (const t of tracks) {
            const age = dir > 0 ? i - t.start : t.start + t.x.length - 1 - i;
            // Uns quadros depois de nascer, para o lugar dele no plano sair da média de vários.
            if (age !== 4 || pts.has(t) || !has(t, i)) continue;
            let sx = 0;
            let sy = 0;
            let m = 0;
            let ok = true;
            for (let j = 0; j <= 4; j++) {
              const f = i - dir * j;
              const Hi = Hs.has(f) ? invertH(Hs.get(f)!) : null;
              if (!Hi || !has(t, f)) continue;
              const [a, c] = applyH(Hi, ...uv(t, f));
              if (m && Math.hypot(a - sx / m, c - sy / m) > 1.5 * px) ok = false;
              sx += a;
              sy += c;
              m++;
            }
            if (ok && m >= 3 && inArea(H, sx / m, sy / m)) pts.set(t, [sx / m, sy / m]);
          }
      }
    }
    return { Hs, errs, few, range, pts };
  };
  // Um jeito só para o trecho todo (trocar no meio daria um pulo): a perspectiva inteira pede pontos de sobra.
  let r = run('perspective');
  const full = r.range[1] - r.range[0];
  if (r.few < 14 || full < 2) {
    const a = run('affine');
    if (a.few >= 8 && a.range[1] - a.range[0] >= full) r = a;
    else {
      const s = run('similar');
      if (s.range[1] - s.range[0] >= full || r.few < 10) r = s;
    }
  }
  if (r.range[1] - r.range[0] < 1) return { error: 'Não consegui seguir essa área nos outros quadros. Marque num quadro mais nítido, com a borda dela inteira.' };
  const f = PLANE_FOCAL;
  const cams: number[][] = [];
  for (let i = r.range[0]; i <= r.range[1]; i++) {
    const H = r.Hs.get(i)!;
    // A 3ª coluna: a direção para fora do plano, com a lente suposta (K·(r1 × r2)).
    const a = [H[0] / f, H[3] / f, H[6]];
    const b = [H[1] / f, H[4] / f, H[7]];
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const k = Math.sqrt(Math.hypot(...a) * Math.hypot(...b)) / (Math.hypot(...n) || 1);
    cams.push([H[0], H[1], n[0] * k * f, H[2], H[3], H[4], n[1] * k * f, H[5], H[6], H[7], n[2] * k, H[8]]);
  }
  return {
    from: r.range[0],
    cams,
    focal: f,
    points: [...r.pts].map(([t, [x, y]]) => ({ X: [x, y, 0], from: t.start, to: t.start + t.x.length - 1 })),
    miss: median(r.errs),
    orbit: 0,
  };
}

function invertH(H: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-14) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}
