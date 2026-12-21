// Seguir a borda: a máscara por pontos de uma pessoa (ou objeto) gruda, quadro a quadro, na borda de verdade do vídeo.
//
// A forma que a pessoa desenhou (com os pontos de animação dela, interpolados) é o palpite de cada quadro. Para cada
// ponto, o seguidor olha uma faixa curta atravessada na borda (±`band` px, na direção de fora) e procura onde a cor
// muda mais de um lado para o outro (a borda do cabelo contra o céu, a parede, as árvores). A escolha de todos os
// pontos do quadro é feita junta (programação dinâmica ao longo do contorno): vizinhos andam parecido, o ponto prefere
// ficar perto do palpite e perto de onde estava no quadro anterior (sem tremer). Cada ponto sai com a confiança (0 a
// 1): borda fraca (cabelo escuro contra árvore escura), duas bordas parecidas ou a borda fora da faixa baixam a
// confiança, e o quadro com pontos de pouca confiança é marcado como "perdendo precisão" para a pessoa conferir.
//
// Puro (sem DOM nem disco): o processo principal decodifica os quadros (RGB) e chama o seguidor; a interface e o
// Claude transformam o resultado em pontos de animação da forma (followEdge).

import type { Project } from './model';
import { findClip } from './model';
import type { Op } from './operations';
import { maskItems, maskPathProp, type ClipMask } from './mask';
import { round } from './time';

/** Um quadro em RGB (3 bytes por pixel), de um pedaço do vídeo. */
export interface Rgb {
  w: number;
  h: number;
  data: Uint8Array;
}

export interface EdgeFollowOptions {
  /** Até onde (px do quadro analisado) o ponto pode andar para dentro ou para fora do palpite. */
  band: number;
  /** Peso de os vizinhos andarem parecido (0 a ~2). */
  smooth?: number;
  /** Peso de ficar onde estava no quadro anterior (0 a ~2). */
  steady?: number;
  /**
   * Borda borrada (px do quadro analisado, 0 = borda nítida): a cor da pessoa e a do fundo são medidas a `soft / 2`
   * de cada lado, fora da faixa borrada, e a borda fica no MEIO do degradê entre as duas (onde a cor está a meio
   * caminho), em vez de onde a cor muda mais (que, num cabelo borrado de ~10 px, é um platô e faz a borda tremer).
   */
  soft?: number;
}

/** Maior borda borrada aceita (px do quadro analisado). */
export const EDGE_SOFT_MAX = 30;

export interface EdgeFrame {
  /** Os pontos (px do quadro analisado), na ordem da forma. */
  pts: [number, number][];
  /** Confiança de cada ponto (0 a 1); os que não andam ficam com 1. */
  conf: number[];
  /** Confiança do quadro (a média dos 25% piores pontos que andam). */
  score: number;
}

/** Passo (px) das posições testadas na faixa. */
const STEP = 0.5;
/** Lado (px) de cada lado da borda usado para medir a cor. */
const SIDE = 2.5;
/** Diferença (px) entre a borda de dois pontos vizinhos que não custa nada. */
const FREE = 1;
/** Diferença de cor (RGB, 0 a 441) de uma borda clara. */
const CLEAR_EDGE = 70;
/** Abaixo disto, o quadro está perdendo precisão. */
export const EDGE_LOW = 0.45;

/** A cor (r, g, b) no ponto (x, y) (px, com o pixel 0 de 0 a 1) com mistura dos quatro vizinhos; fora do quadro, a da beirada. */
function sample(f: Rgb, x: number, y: number, out: Float32Array, o: number): void {
  // O pixel i cobre de i a i + 1: a cor dele vale no meio (i + 0,5).
  const X = Math.min(f.w - 1.001, Math.max(0, x - 0.5));
  const Y = Math.min(f.h - 1.001, Math.max(0, y - 0.5));
  const x0 = Math.floor(X);
  const y0 = Math.floor(Y);
  const fx = X - x0;
  const fy = Y - y0;
  const i00 = (y0 * f.w + x0) * 3;
  const i10 = i00 + 3;
  const i01 = i00 + f.w * 3;
  const i11 = i01 + 3;
  const d = f.data;
  for (let c = 0; c < 3; c++) {
    const a = d[i00 + c] + (d[i10 + c] - d[i00 + c]) * fx;
    const b = d[i01 + c] + (d[i11 + c] - d[i01 + c]) * fx;
    out[o + c] = a + (b - a) * fy;
  }
}

/** A normal para fora de cada ponto do contorno fechado `pts` (pela média das duas retas vizinhas). */
export function outwardNormals(pts: [number, number][]): [number, number][] {
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sign = area >= 0 ? 1 : -1;
  return pts.map((_, i) => {
    const p = pts[(i + n - 1) % n];
    const q = pts[(i + 1) % n];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const l = Math.hypot(dx, dy) || 1;
    return [(sign * dy) / l, (-sign * dx) / l];
  });
}

/**
 * O seguidor da borda de uma máscara. `next` recebe cada quadro, na ordem, com o palpite (a forma interpolada naquele
 * quadro, px do quadro) e quais pontos podem andar.
 */
export class EdgeFollower {
  private prev: Float32Array | null = null;
  private readonly band: number;
  private readonly smooth: number;
  private readonly steady: number;
  private readonly soft: number;

  constructor(opts: EdgeFollowOptions) {
    this.band = Math.max(1, Math.min(40, opts.band));
    this.smooth = opts.smooth ?? 0.8;
    this.steady = opts.steady ?? 0.6;
    this.soft = Math.max(0, Math.min(EDGE_SOFT_MAX, opts.soft ?? 0));
  }

  next(f: Rgb, guess: [number, number][], active: readonly boolean[]): EdgeFrame {
    const n = guess.length;
    const B = this.band;
    const S = Math.round((2 * B) / STEP) + 1;
    const off = (s: number) => -B + s * STEP;
    const normals = outwardNormals(guess);
    // Perfil de cor ao longo da normal de cada ponto: de −B−gap−SIDE a B+gap+SIDE, no passo STEP. `side` amostras de
    // cada lado medem a cor; `gap` amostras (meia borda borrada) ficam de fora entre a posição e cada lado.
    const side = Math.round(SIDE / STEP);
    const gap = Math.round(this.soft / 2 / STEP);
    const extra = side + gap;
    const P = S + 2 * extra;
    const col = new Float32Array(P * 3);
    const edge = new Float32Array(n * S);
    const strongest = new Float32Array(n);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (active[i]) idx.push(i);
    const sums: Float32Array[] = [];
    for (const i of idx) {
      const [x, y] = guess[i];
      const [nx, ny] = normals[i];
      for (let k = 0; k < P; k++) {
        const o = -B - extra * STEP + k * STEP;
        sample(f, x + nx * o, y + ny * o, col, k * 3);
      }
      // Somas acumuladas para as médias de cada lado.
      const acc = new Float32Array((P + 1) * 3);
      sums[i] = acc;
      for (let k = 0; k < P; k++) for (let c = 0; c < 3; c++) acc[(k + 1) * 3 + c] = acc[k * 3 + c] + col[k * 3 + c];
      let best = 0;
      for (let s = 0; s < S; s++) {
        // A borda na posição s: dentro = as `side` amostras antes da meia borda borrada, fora = as depois dela.
        const k = s + extra;
        const a0 = k - gap - side;
        const a1 = k - gap;
        const b0 = k + gap + 1;
        const b1 = b0 + side;
        let e = 0;
        let mid = 0;
        for (let c = 0; c < 3; c++) {
          const inn = (acc[a1 * 3 + c] - acc[a0 * 3 + c]) / side;
          const out = (acc[b1 * 3 + c] - acc[b0 * 3 + c]) / side;
          e += (inn - out) * (inn - out);
          // Borda borrada: a cor aqui tem de estar no meio do caminho entre a da pessoa e a do fundo.
          if (gap) {
            const m = col[k * 3 + c] - (inn + out) / 2;
            mid += m * m;
          }
        }
        const v = Math.max(0, Math.sqrt(e) - 2 * Math.sqrt(mid));
        edge[i * S + s] = v;
        if (v > best) best = v;
      }
      strongest[i] = best;
    }
    // A força típica de uma borda neste quadro (para pesar a cor contra o "ficar perto").
    const sorted = idx.map((i) => strongest[i]).sort((a, b) => a - b);
    const typical = Math.max(12, sorted.length ? sorted[Math.floor(sorted.length / 2)] : 12);
    // Custo de cada posição de cada ponto.
    const unary = new Float32Array(n * S);
    for (const i of idx)
      for (let s = 0; s < S; s++) {
        const o = off(s);
        const q = o / B;
        const was = this.prev ? (o - this.prev[i]) / B : 0;
        unary[i * S + s] = -edge[i * S + s] / typical + 0.15 * q * q + this.steady * was * was;
      }
    // Programação dinâmica ao longo dos pontos que andam, em pedaços seguidos do contorno.
    const choice = new Int32Array(n).fill(Math.round(B / STEP));
    const runs: number[][] = [];
    if (idx.length === n) {
      // Contorno inteiro: abre no ponto de borda mais clara (o que menos depende dos vizinhos).
      let start = 0;
      for (let i = 1; i < n; i++) if (strongest[i] > strongest[start]) start = i;
      runs.push(Array.from({ length: n }, (_, k) => (start + k) % n));
    } else {
      let cur: number[] = [];
      // Começa logo depois de um ponto parado, para não cortar um pedaço no meio.
      const first = (() => {
        for (let i = 0; i < n; i++) if (!active[i]) return i;
        return 0;
      })();
      for (let k = 1; k <= n; k++) {
        const i = (first + k) % n;
        if (active[i]) cur.push(i);
        else if (cur.length) {
          runs.push(cur);
          cur = [];
        }
      }
      if (cur.length) runs.push(cur);
    }
    const lam = this.smooth;
    for (const run of runs) {
      const m = run.length;
      const cost = new Float32Array(m * S);
      const from = new Int32Array(m * S);
      for (let s = 0; s < S; s++) cost[s] = unary[run[0] * S + s];
      for (let k = 1; k < m; k++) {
        const i = run[k];
        for (let s = 0; s < S; s++) {
          let bestC = Infinity;
          let bestS = 0;
          for (let r = 0; r < S; r++) {
            // Até FREE px de diferença entre vizinhos é de graça (canto, curva do cabelo); passou disso, custa.
            const d = Math.max(0, Math.abs(s - r) * STEP - FREE) / B;
            const c = cost[(k - 1) * S + r] + lam * d * 2;
            if (c < bestC) {
              bestC = c;
              bestS = r;
            }
          }
          cost[k * S + s] = bestC + unary[i * S + s];
          from[k * S + s] = bestS;
        }
      }
      let s = 0;
      for (let r = 1; r < S; r++) if (cost[(m - 1) * S + r] < cost[(m - 1) * S + s]) s = r;
      for (let k = m - 1; k >= 0; k--) {
        choice[run[k]] = s;
        s = from[k * S + s];
      }
    }
    // Posição final (com meio passo pela parábola no pico), confiança e o quadro.
    const offs = new Float32Array(n);
    const conf = new Array(n).fill(1);
    const pts: [number, number][] = guess.map((q) => [q[0], q[1]]);
    for (const i of idx) {
      const s = choice[i];
      const e = (k: number) => edge[i * S + Math.min(S - 1, Math.max(0, k))];
      let o = off(s);
      if (s > 0 && s < S - 1) {
        const a = e(s - 1);
        const b = e(s);
        const c = e(s + 1);
        const den = a - 2 * b + c;
        if (Math.abs(den) > 1e-6) o += Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) * STEP;
      }
      offs[i] = o;
      pts[i] = [guess[i][0] + normals[i][0] * o, guess[i][1] + normals[i][1] * o];
      // Confiança: borda clara, sem outra parecida longe dali, e não encostada no fim da faixa. Outra borda forte perto
      // (desenho dentro da roupa, fios do cabelo) só deixa em amarelo: vermelho é borda fraca ou presa no fim da faixa.
      const here = e(s);
      // Outra borda só concorre se separa as mesmas duas cores (a mesma pessoa do mesmo fundo): um desenho dentro da
      // roupa ou um fio dentro do cabelo tem a cor da pessoa dos dois lados e não confunde.
      const acc = sums[i];
      const sideAt = (k: number): [number[], number[]] => {
        const kk = k + extra;
        const inn = [0, 1, 2].map((c) => (acc[(kk - gap) * 3 + c] - acc[(kk - gap - side) * 3 + c]) / side);
        const out = [0, 1, 2].map((c) => (acc[(kk + gap + 1 + side) * 3 + c] - acc[(kk + gap + 1) * 3 + c]) / side);
        return [inn, out];
      };
      const [inS, outS] = sideAt(s);
      const cd = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      let other = 0;
      for (let k = 0; k < S; k++) {
        // Dentro da mesma borda borrada não é outra borda.
        if (Math.abs(k - s) * STEP < Math.max(3, this.soft / 2 + 1)) continue;
        const [inK, outK] = sideAt(k);
        const like = Math.max(0, 1 - (cd(inK, inS) + cd(outK, outS)) / Math.max(1e-6, here));
        other = Math.max(other, e(k) * like);
      }
      const clear = Math.min(1, here / CLEAR_EDGE);
      const unique = here > 1e-6 ? Math.min(1, Math.max(0, (1 - other / here) / 0.35)) : 0;
      const inside = Math.abs(o) >= B - STEP ? 0.4 : 1;
      conf[i] = Math.round(clear * (0.6 + 0.4 * unique) * inside * 1000) / 1000;
    }
    this.prev = offs;
    const worst = idx.map((i) => conf[i]).sort((a, b) => a - b);
    const q = Math.max(1, Math.ceil(worst.length / 4));
    const score = worst.length ? worst.slice(0, q).reduce((a, b) => a + b, 0) / q : 1;
    return { pts, conf, score: Math.round(score * 1000) / 1000 };
  }
}

/** Alisa no tempo (média triangular de `half` quadros de cada lado) os pontos que andam, para não tremer. */
export function smoothFrames(frames: [number, number][][], active: readonly boolean[], half = 2): [number, number][][] {
  const F = frames.length;
  return frames.map((pts, f) =>
    pts.map((q, i) => {
      if (!active[i]) return q;
      const h = Math.min(half, f, F - 1 - f);
      let sx = 0;
      let sy = 0;
      let sw = 0;
      for (let j = -h; j <= h; j++) {
        const w = h + 1 - Math.abs(j);
        sx += frames[f + j][i][0] * w;
        sy += frames[f + j][i][1] * w;
        sw += w;
      }
      return [sx / sw, sy / sw] as [number, number];
    }),
  );
}

/**
 * Os quadros que bastam (Douglas–Peucker no tempo): fica o quadro em que a forma interpolada entre os vizinhos
 * guardados erra mais que `tol` em algum ponto (na unidade dos pontos). O primeiro e o último ficam sempre.
 */
export function reduceShapes<T extends { t: number; pts: [number, number][] }>(frames: T[], tolX: number, tolY = tolX): T[] {
  if (frames.length <= 2) return [...frames];
  const keep = new Uint8Array(frames.length);
  keep[0] = 1;
  keep[frames.length - 1] = 1;
  const stack: [number, number][] = [[0, frames.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = frames[a];
    const B = frames[b];
    let worst = -1;
    let at = -1;
    for (let k = a + 1; k < b; k++) {
      const u = B.t === A.t ? 0 : (frames[k].t - A.t) / (B.t - A.t);
      let e = 0;
      const P = frames[k].pts;
      for (let i = 0; i < P.length; i++) {
        const ex = Math.abs(P[i][0] - (A.pts[i][0] + (B.pts[i][0] - A.pts[i][0]) * u)) / tolX;
        const ey = Math.abs(P[i][1] - (A.pts[i][1] + (B.pts[i][1] - A.pts[i][1]) * u)) / tolY;
        e = Math.max(e, ex, ey);
      }
      if (e > worst) {
        worst = e;
        at = k;
      }
    }
    if (worst > 1 && at > 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return frames.filter((_, k) => keep[k]);
}

// ---------- o resultado e os pontos de animação ----------

/** Uma borda seguida, pronta: a forma em cada quadro (em % da caixa da máscara) e a confiança. */
export interface EdgeTrackData {
  id: string;
  clipId: string;
  index: number;
  /** Quantos pontos a máscara tinha (o resultado só vale com o mesmo número). */
  count: number;
  /** Cada quadro: o tempo (s do clipe), os pontos em % da caixa e a confiança do quadro. */
  frames: { t: number; pts: [number, number][]; score: number }[];
  /** Confiança de cada ponto em cada quadro (mesma ordem de frames). */
  conf: number[][];
  /** Quais pontos andaram. */
  active: boolean[];
}

/** Bordas seguidas nesta sessão (a interface põe aqui; followEdge lê daqui). */
export const edgeTrackStore = new Map<string, EdgeTrackData>();

/** Os quadros (tempo em s do clipe) em que a confiança caiu abaixo de EDGE_LOW, juntos em trechos [de, até]. */
export function lowSpans(tr: Pick<EdgeTrackData, 'frames'>, low = EDGE_LOW): [number, number][] {
  const out: [number, number][] = [];
  for (const f of tr.frames) {
    if (f.score >= low) continue;
    const last = out.at(-1);
    const dt = tr.frames.length > 1 ? Math.abs(tr.frames[1].t - tr.frames[0].t) : 0;
    if (last && f.t - last[1] <= dt * 1.5 + 1e-6) last[1] = f.t;
    else out.push([f.t, f.t]);
  }
  return out;
}

/** Tolerância (px do plano) para guardar um quadro como ponto de animação da forma. */
export const EDGE_TOLERANCE = 0.35;

/**
 * Os pontos de animação que fazem a forma da máscara seguir a borda: os da forma no trecho seguido saem e entram os
 * quadros que bastam (com `tolerance` px de erro, no grupo "borda", curva linear). `bw`/`bh`: a caixa da máscara em
 * px do plano (para a tolerância em %).
 */
export function followEdgeOps(p: Project, tr: EdgeTrackData, bw: number, bh: number, tolerance = EDGE_TOLERANCE): Op[] {
  const c = findClip(p, tr.clipId);
  if (!c || !tr.frames.length) return [];
  const prop = maskPathProp(tr.index);
  const t0 = tr.frames[0].t;
  const t1 = tr.frames.at(-1)!.t;
  const ops: Op[] = [];
  for (const k of c.props[prop]?.keyframes ?? []) if (k.t >= t0 - 1e-4 && k.t <= t1 + 1e-4) ops.push({ op: 'removeKeyframe', clipId: c.id, prop, keyframeId: k.id });
  const tol = Math.max(0.05, tolerance);
  const kept = reduceShapes(tr.frames, (tol / Math.max(1, bw)) * 100, (tol / Math.max(1, bh)) * 100);
  const items = maskItems((c as { mask?: ClipMask }).mask);
  const smooth = items[tr.index]?.points?.map((q) => !!q.smooth) ?? [];
  for (const f of kept)
    ops.push({
      op: 'setMaskShape',
      clipId: c.id,
      index: tr.index,
      t: Math.min(c.duration, Math.max(0, round(f.t))),
      points: f.pts.map(([x, y], i) => (smooth[i] ? [Math.round(x * 100) / 100, Math.round(y * 100) / 100, true] : [Math.round(x * 100) / 100, Math.round(y * 100) / 100])) as [number, number][],
      ease: 'linear',
    });
  return ops;
}
