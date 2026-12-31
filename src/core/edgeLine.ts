// Seguir uma borda reta do vídeo (a beirada do celular, de uma mesa, de uma porta) quadro a quadro, para um texto ou um
// grupo andar preso nela com o giro. O seguidor de pedaços (surface.ts) precisa de desenho dentro da área; numa borda
// lisa de um lado e com o fundo passando do outro, ele escorrega. Aqui o que se segue é a própria linha:
//
//   1. onde ela está e quanto virou: a reta em que a claridade muda do mesmo jeito que no quadro marcado (muitas
//      medidas atravessadas na linha, e as que não combinam, como um dedo na frente, pesam pouco);
//   2. quanto ela andou AO LONGO de si mesma e quanto cresceu: as pontas dela (os cantos), onde a borda acaba. O
//      desenho do fundo ao lado não serve: ele anda para outro lado. Só quando a borda não tem ponta à vista (uma mesa
//      que atravessa o quadro) vale o desenho em volta dela.
//
// A comparação é sempre com o quadro marcado, então o erro não soma. Puro (sem DOM nem disco); devolve a mesma matriz 3×3
// que surface.ts (px do quadro analisado, do quadro marcado para o de agora).
import type { M33 } from './surface';

interface Img {
  w: number;
  h: number;
  d: Float32Array;
}
type Pt = [number, number];

/** A linha num quadro: o meio, o giro (rad) e quanto cresceu desde o quadro marcado. */
interface Line {
  x: number;
  y: number;
  a: number;
  k: number;
}

/** Uma ponta da borda no quadro marcado: a que distância do meio, quanto havia de borda em volta e o lado do objeto. */
interface Tip {
  at: number;
  shape: number[];
  /** De que lado da linha está o objeto, para onde a claridade muda no lado dele e onde ele está em cada profundidade. */
  side: number;
  sign: number;
  rows: (number | null)[];
}

/** Distância (px) de cada lado da borda em que a claridade é medida. */
const SIDE = 2.5;
/** Medidas atravessadas: a que distâncias da linha. */
const TAPS = [-9, -6, -3, 3, 6, 9];
/** O lado do objeto ainda é ele quando a claridade muda até isto (0 a 255): uma mão na frente é outra coisa. */
const OWN = 30;
/** Quanto a borda pode crescer ou encolher de um quadro para o outro: mais que isto, uma das pontas achadas é falsa. */
const GROW = 0.025;
/** Até onde (px) uma medida solta corrige a linha. */
const REFINE = 3;
/** Faixa em volta da linha, para saber quanto ela andou ao longo de si mesma (px). */
const BAND = [-15, -11, -7, -4, 4, 7, 11, 15];
/** Diferença média (ao quadrado, de 0 a 1) até a qual ainda é a mesma ponta. */
const TIP_MISS = 0.09;
/** Quanto (px) de cada lado de uma ponta é comparado. */
const TIP = 12;
/** A que distâncias da linha (px, para dentro do objeto) o lado dele é medido, para acertar a ponta. */
const DEEP = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
/** Menos que esta fração da borda à vista: não é mais ela. */
const LOST = 0.34;

const sample = (g: Img, x: number, y: number): number => {
  const X = x < 0 ? 0 : x > g.w - 1.001 ? g.w - 1.001 : x;
  const Y = y < 0 ? 0 : y > g.h - 1.001 ? g.h - 1.001 : y;
  const [i, j] = [X | 0, Y | 0];
  const [u, v] = [X - i, Y - j];
  const o = j * g.w + i;
  return (g.d[o] * (1 - u) + g.d[o + 1] * u) * (1 - v) + (g.d[o + g.w] * (1 - u) + g.d[o + g.w + 1] * u) * v;
};
const inside = (g: Img, x: number, y: number) => x >= 1 && y >= 1 && x <= g.w - 2 && y <= g.h - 2;
const middle = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0);

export class EdgeLineTracker {
  /** Quadros seguidos sem achar. */
  lost = 0;
  /** Não há borda nenhuma onde a pessoa marcou. */
  readonly flat: boolean;
  private readonly first: Line;
  private now: Line;
  private speed = { x: 0, y: 0, a: 0 };
  /** Meia largura da linha marcada (px) e as medidas ao longo dela (de −1 a 1). */
  private readonly half: number;
  private readonly at: number[];
  /** Quanto a claridade muda em cada medida (com o sinal) e o corte dela no quadro marcado. */
  private readonly jump: Float32Array;
  private readonly usual: number;
  private readonly sign: number;
  private readonly cuts?: Float32Array;
  /** O desenho em volta da linha no quadro marcado, com sobra nas pontas. */
  private readonly band: Float32Array;
  private readonly cols: number[];
  /** As pontas da borda no quadro marcado: a que distância do meio (com o sinal) e quanto havia de borda em volta dela. */
  private readonly tips: Tip[] = [];
  /** De que lado da linha está o objeto (0: não dá para saber). */
  private side = 0;

  constructor(img: Img, a: Pt, b: Pt) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.half = Math.max(1, len / 2);
    const n = Math.min(120, Math.max(14, Math.round(len / 3)));
    // As pontas de fora: o canto arredondado do objeto não é a linha.
    this.at = Array.from({ length: n }, (_, i) => (((i + 0.5) / n) * 2 - 1) * 0.94);
    const drawn: Line = { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, a: Math.atan2(b[1] - a[1], b[0] - a[0]), k: 1 };
    // A linha marcada à mão encosta na borda de verdade mais perto.
    let best = { line: drawn, v: 0 };
    const reach = Math.min(12, Math.max(4, len * 0.08));
    for (let d = -reach; d <= reach; d += 0.5)
      for (let e = -reach; e <= reach; e += 1) {
        const line = this.shift(drawn, d, e / this.half);
        const g = this.at.map((u) => this.step(img, line, u));
        const v = Math.abs(g.reduce((s, x) => s + Math.max(-60, Math.min(60, x)), 0) / n) * (1 - 0.012 * (Math.abs(d) + Math.abs(e)));
        if (v > best.v) best = { line, v };
      }
    this.jump = Float32Array.from(this.at, (u) => this.step(img, best.line, u));
    this.sign = Math.sign(this.jump.reduce((s, v) => s + v, 0)) || 1;
    this.first = this.fit(img, best.line, this.jump.map(() => this.sign * Math.max(6, best.v)));
    this.jump = Float32Array.from(this.at, (u) => this.step(img, this.first, u));
    this.usual = middle([...this.jump].map(Math.abs));
    this.now = { ...this.first };
    this.cuts = this.crossings(img, this.first);
    const spare = Math.min(60, Math.max(14, len * 0.3));
    const m = Math.min(260, Math.max(30, Math.round(len + 2 * spare)));
    this.cols = Array.from({ length: m }, (_, i) => (i / (m - 1)) * 2 * (this.half + spare) - this.half - spare);
    this.band = this.strip(img, this.first);
    for (const way of [-1, 1]) {
      const at = this.tip(img, way);
      if (at === null) continue;
      // O lado do objeto é o que muda ao passar da ponta; do outro, o fundo continua.
      const change = (side: number) => DEEP.reduce((s, d) => s + this.beside(img, this.first, at + way * 6, side * d) - this.beside(img, this.first, at - way * 6, side * d), 0) / DEEP.length;
      const [a, b] = [change(-1), change(1)];
      const side = Math.abs(a) > Math.abs(b) ? -1 : 1;
      const sign = Math.sign(side < 0 ? a : b) * way;
      this.tips.push({ at, shape: this.around(img, this.first, at, 0), side, sign, rows: this.flank(img, this.first, at, side, sign, 6) });
    }
    if (this.tips.length === 1 || (this.tips.length === 2 && this.tips[0].side === this.tips[1].side)) this.side = this.tips[0].side;
    this.flat = len < 12 || best.v < 4;
  }

  /** A linha `d` px para o lado e girada `turn` em volta do meio. */
  private shift(l: Line, d: number, turn: number): Line {
    return { x: l.x - Math.sin(l.a) * d, y: l.y + Math.cos(l.a) * d, a: l.a + turn, k: l.k };
  }
  /** Quanto a claridade muda atravessando a linha na medida `u`, a `off` px dela. */
  private step(g: Img, l: Line, u: number, off = 0): number {
    const [c, s] = [Math.cos(l.a), Math.sin(l.a)];
    const [x, y] = [l.x + c * u * this.half * l.k - s * off, l.y + s * u * this.half * l.k + c * off];
    return sample(g, x - s * SIDE, y + c * SIDE) - sample(g, x + s * SIDE, y - c * SIDE);
  }
  private crossings(g: Img, l: Line): Float32Array {
    const [c, s] = [Math.cos(l.a), Math.sin(l.a)];
    const out = new Float32Array(this.at.length * TAPS.length);
    this.at.forEach((u, i) => {
      const [x, y] = [l.x + c * u * this.half * l.k, l.y + s * u * this.half * l.k];
      TAPS.forEach((d, j) => (out[i * TAPS.length + j] = sample(g, x - s * d, y + c * d)));
    });
    return out;
  }
  private strip(g: Img, l: Line): Float32Array {
    const [c, s] = [Math.cos(l.a), Math.sin(l.a)];
    const out = new Float32Array(this.cols.length * BAND.length);
    BAND.forEach((d, j) => {
      for (let i = 0; i < this.cols.length; i++) {
        const v = this.cols[i] * l.k;
        out[j * this.cols.length + i] = sample(g, l.x + c * v - s * d, l.y + s * v + c * d);
      }
    });
    return out;
  }

  /** Na medida `i`, o que está do lado do objeto ainda é ele? */
  private own(g: Img, l: Line, i: number, off = 0): boolean {
    if (!this.side) return true;
    const [c, s] = [Math.cos(l.a), Math.sin(l.a)];
    const u = this.at[i] * this.half * l.k;
    const [x, y] = [l.x + c * u - s * off, l.y + s * u + c * off];
    let sum = 0;
    let n = 0;
    TAPS.forEach((d, j) => {
      if (d * this.side <= 0) return;
      sum += Math.abs(sample(g, x - s * d, y + c * d) - this.cuts![i * TAPS.length + j]);
      n++;
    });
    return sum / n < OWN;
  }

  /** Quanto a linha `l` parece a borda marcada (até 1). */
  private score(g: Img, l: Line): number {
    const [c, s] = [Math.cos(l.a), Math.sin(l.a)];
    let sum = 0;
    let n = 0;
    for (let i = 0; i < this.at.length; i += 2) {
      const u = this.at[i] * this.half * l.k;
      const [x, y] = [l.x + c * u, l.y + s * u];
      n++;
      if (!inside(g, x, y)) continue;
      const want = this.jump[i];
      const size = Math.max(8, Math.abs(want));
      const got = sample(g, x - s * SIDE, y + c * SIDE) - sample(g, x + s * SIDE, y - c * SIDE);
      const edge = Math.max(-0.5, Math.min(1, (got * Math.sign(want)) / size));
      // O corte inteiro separa esta borda de outra paralela (a moldura e a tela do celular).
      let off = 0;
      let m = 0;
      for (let j = 0; j < TAPS.length; j++) {
        // Do lado do fundo a imagem muda sempre: ele conta menos que o do objeto.
        const w = !this.side ? 1 : TAPS[j] * this.side > 0 ? 1.6 : 0.4;
        off += w * Math.min(1, Math.abs(sample(g, x - s * TAPS[j], y + c * TAPS[j]) - this.cuts![i * TAPS.length + j]) / (size + 12));
        m += w;
      }
      off /= m;
      // Onde o objeto está tapado, a mudança de claridade é de outra coisa.
      sum += (this.side ? edge * (1 - off) : edge) - 0.6 * off;
    }
    return n ? sum / n : -1;
  }

  /** Acerta a linha com fração de pixel: em cada medida, onde a claridade mais muda; as que destoam pesam pouco. */
  private fit(g: Img, start: Line, want: ArrayLike<number>): Line {
    let l = start;
    for (let round = 0; round < 4; round++) {
      const pts: { u: number; d: number; w: number }[] = [];
      this.at.forEach((u, i) => {
        const sg = Math.sign(want[i]) || 1;
        const v: number[] = [];
        for (let d = -REFINE; d <= REFINE; d += 0.5) v.push(this.step(g, l, u, d) * sg);
        let k = 0;
        for (let j = 1; j < v.length; j++) if (v[j] > v[k]) k = j;
        if (v[k] < Math.max(4, Math.abs(want[i]) * 0.3)) return;
        const [p, q, r] = [v[k - 1] ?? v[k], v[k], v[k + 1] ?? v[k]];
        if (this.cuts && !this.own(g, l, i, -REFINE + k * 0.5)) return;
        const bend = p - 2 * q + r;
        const frac = bend < -1e-6 && k > 0 && k < v.length - 1 ? Math.max(-0.5, Math.min(0.5, (p - r) / (2 * bend))) : 0;
        pts.push({ u: u * this.half * l.k, d: -REFINE + (k + frac) * 0.5, w: 1 });
      });
      if (pts.length < 5) return l;
      let [d0, tilt] = [middle(pts.map((q) => q.d)), 0];
      for (let it = 0; it < 6; it++) {
        const left = pts.map((q) => q.d - d0 - tilt * q.u);
        const wide = Math.max(0.35, 2.5 * middle(left.map(Math.abs)));
        let [sw, su, sd, suu, sud] = [0, 0, 0, 0, 0];
        pts.forEach((q, i) => {
          const e = left[i] / wide;
          q.w = Math.abs(e) >= 1 ? 0 : (1 - e * e) ** 2;
          sw += q.w;
          su += q.w * q.u;
          sd += q.w * q.d;
          suu += q.w * q.u * q.u;
          sud += q.w * q.u * q.d;
        });
        const det = sw * suu - su * su;
        if (!(det > 1e-6)) break;
        d0 = (suu * sd - su * sud) / det;
        tilt = (sw * sud - su * sd) / det;
      }
      l = this.shift(l, d0, Math.atan(tilt));
      if (Math.abs(d0) < 0.01 && Math.abs(tilt * this.half) < 0.01) break;
    }
    return l;
  }

  /** Quanto há de borda (0 a 1) a `v` px do meio, ao longo da linha. A partir da metade da mudança normal, é borda. */
  private here(g: Img, l: Line, v: number): number {
    const u = v / (this.half * l.k);
    const near = this.jump[Math.max(0, Math.min(this.at.length - 1, Math.round(((Math.max(-0.94, Math.min(0.94, u)) / 0.94 + 1) / 2) * (this.at.length - 1))))];
    const normal = Math.max(8, this.usual * 0.5, Math.abs(near) * 0.6);
    return Math.max(0, Math.min(1, (this.step(g, l, u) * this.sign) / normal));
  }
  /** Onde a borda acaba de um lado (px do meio), andando do meio para fora; null: ela sai do quadro ou não acaba logo. */
  private tip(g: Img, way: number): number | null {
    const l = this.first;
    let gone = 0;
    for (let v = this.half * 0.5; v < this.half * 3; v++) {
      if (!inside(g, l.x + Math.cos(l.a) * way * (v + TIP), l.y + Math.sin(l.a) * way * (v + TIP))) return null;
      gone = this.here(g, l, way * v) < 0.4 ? gone + 1 : 0;
      if (gone >= 7) return way * (v - 6.5);
    }
    return null;
  }
  private around(g: Img, l: Line, at: number, off: number): number[] {
    const out: number[] = [];
    for (let d = -TIP; d <= TIP; d++) out.push(this.here(g, l, at * l.k + off + d));
    return out;
  }
  /** Os lugares em que esta ponta pode estar agora (px que andou ao longo da linha), do mais parecido para o menos. */
  private moved(g: Img, l: Line, tip: Tip, far: number): { s: number; miss: number }[] {
    const from = -TIP - Math.ceil(far) - 1;
    const row: number[] = [];
    for (let d = from; d <= -from; d += 0.5) row.push(this.here(g, l, tip.at * l.k + d));
    const cost = (s: number) => {
      let sum = 0;
      for (let i = 0; i < tip.shape.length; i++) {
        const p = (i - TIP + s - from) * 2;
        const q = Math.floor(p);
        const e = row[q] + ((row[q + 1] ?? row[q]) - row[q]) * (p - q) - tip.shape[i];
        sum += e * e;
      }
      return sum / tip.shape.length;
    };
    const line: number[] = [];
    for (let d = -far; d <= far; d += 0.5) line.push(cost(d));
    const lows = line.flatMap((v, i) => (v < TIP_MISS && v <= (line[i - 1] ?? Infinity) && v < (line[i + 1] ?? Infinity) ? [{ v, d: -far + i * 0.5 }] : []));
    return lows
      .sort((a, b) => a.v - b.v)
      .slice(0, 4)
      .map(({ d }) => {
        let s = d;
        for (let step = 0.25; step > 0.02; step /= 2) for (const e of [-step, step]) if (cost(s + e) < cost(s)) s += e;
        const miss = cost(s);
        // Com fração de pixel, pelo lado do objeto que sai da ponta.
        const now = this.flank(g, l, tip.at * l.k + s, tip.side, tip.sign, 3);
        const off = now.flatMap((v, i) => (v === null || tip.rows[i] === null ? [] : [v - tip.rows[i]!]));
        const fine = middle(off);
        return { s: off.length >= 5 && Math.abs(fine) < 2.5 ? s + fine : s, miss };
      });
  }
  /** A claridade a `v` px do meio, ao longo da linha, e `d` px para o lado. */
  private beside(g: Img, l: Line, v: number, d: number): number {
    const [c, s] = [Math.cos(l.a), Math.sin(l.a)];
    return sample(g, l.x + c * v - s * d, l.y + s * v + c * d);
  }
  /** Em cada profundidade, onde está o lado do objeto (px a partir de `at`), a até `far` px dali. */
  private flank(g: Img, l: Line, at: number, side: number, sign: number, far: number): (number | null)[] {
    return DEEP.map((deep) => {
      const d = deep * side * l.k;
      const v: number[] = [];
      for (let e = -far; e <= far; e += 0.5) v.push((this.beside(g, l, at + e + 1, d) - this.beside(g, l, at + e - 1, d)) * sign);
      let k = 0;
      for (let j = 1; j < v.length; j++) if (v[j] > v[k]) k = j;
      if (v[k] < 10 || k === 0 || k === v.length - 1) return null;
      // O meio do degrau: a média dos vizinhos, pesada pela mudança.
      let [w, sum] = [0, 0];
      for (let j = Math.max(0, k - 3); j <= Math.min(v.length - 1, k + 3); j++) {
        const q = Math.max(0, v[j] - v[k] * 0.25);
        w += q;
        sum += q * j;
      }
      return -far + (sum / w) * 0.5;
    });
  }

  /** Quanto o desenho em volta da linha (com as pontas) difere do marcado, andando `u` px ao longo dela. */
  private along(g: Img, l: Line): number {
    const v = this.strip(g, l);
    const n = this.cols.length;
    let sum = 0;
    for (let j = 0; j < BAND.length; j++)
      for (let i = 2; i < n; i++) {
        // A mudança ao longo da linha: a luz geral da cena não conta, e um fundo que passa pesa até um teto.
        const e = v[j * n + i] - v[j * n + i - 2] - (this.band[j * n + i] - this.band[j * n + i - 2]);
        sum += Math.min(14, Math.abs(e));
      }
    return sum / (BAND.length * (n - 2));
  }
  /** A parte da borda (0 a 1) que está à vista em cima da linha, do jeito que era. */
  private seen(g: Img, l: Line): number {
    let n = 0;
    this.at.forEach((u, i) => {
      if (this.step(g, l, u) * Math.sign(this.jump[i]) > Math.max(4, Math.abs(this.jump[i]) * 0.35) && this.own(g, l, i)) n++;
    });
    return n / this.at.length;
  }
  private slide(l: Line, u: number, grow = 1): Line {
    return { x: l.x + Math.cos(l.a) * u, y: l.y + Math.sin(l.a) * u, a: l.a, k: l.k * grow };
  }
  private lengthwise(g: Img, l: Line): Line {
    if (this.tips.length) {
      const far = Math.min(30, Math.max(8, this.half * 0.25)) * (this.lost ? 2 : 1);
      // Um dedo na borda parece uma ponta: cada lugar possível de cada ponta é um palpite, e vale o que deixa mais borda à
      // vista em cima dela, com as pontas mais parecidas. Nenhuma ponta à vista: ela segue como vinha.
      const found = this.tips.map((t) => ({ at: t.at * l.k, spots: this.moved(g, l, t, far) }));
      const tries: { l: Line; tips: number }[] = [{ l, tips: 0 }];
      const sure = (miss: number) => 1 - miss / TIP_MISS;
      for (const { spots } of found) for (const q of spots) tries.push({ l: this.slide(l, q.s), tips: sure(q.miss) });
      if (found.length === 2)
        for (const p of found[0].spots)
          for (const q of found[1].spots) {
            const grow = 1 + (q.s - p.s) / (found[1].at - found[0].at);
            if (Math.abs(grow - 1) < GROW * Math.min(4, 1 + this.lost)) tries.push({ l: this.slide(l, p.s - found[0].at * (grow - 1), grow), tips: sure(p.miss) + sure(q.miss) });
          }
      let best = { l, v: -Infinity };
      for (const t of tries) {
        const v = this.seen(g, t.l) + 0.15 * t.tips - 0.004 * Math.hypot(t.l.x - l.x, t.l.y - l.y);
        if (v > best.v) best = { l: t.l, v };
      }
      return best.l;
    }
    // Andar ao longo custa um pouco: sem canto nem desenho nada melhora, e a linha não escorrega.
    const cost = (u: number, grow: number) => this.along(g, this.slide(l, u, grow)) + 0.004 * Math.abs(u) + 0.6 * Math.abs(Math.log(grow));
    let [u, grow] = [0, 1];
    let best = cost(0, 1);
    const far = Math.min(24, Math.max(6, this.half * 0.25)) * (this.lost ? 2 : 1);
    for (let d = -far; d <= far; d += 1) {
      const v = cost(d, 1);
      if (v < best) [best, u] = [v, d];
    }
    for (let [du, dk] = [0.5, 0.02]; du > 0.04; du /= 2, dk /= 2)
      for (let again = 0; again < 4; again++) {
        const was = best;
        for (const [p, q] of [
          [du, 0],
          [-du, 0],
          [0, dk],
          [0, -dk],
        ]) {
          const v = cost(u + p, grow * (1 + q));
          if (v < best) [best, u, grow] = [v, u + p, grow * (1 + q)];
        }
        if (best === was) break;
      }
    return this.slide(l, u, grow);
  }

  /** null: não achou neste quadro (algo na frente, ou a borda saiu). */
  next(levels: Img[]): { M: M33; like: number } | null {
    const g = levels[0];
    const more = Math.min(4, 1 + this.lost * 0.4);
    const guess: Line = this.lost ? this.now : { ...this.now, x: this.now.x + this.speed.x, y: this.now.y + this.speed.y, a: this.now.a + this.speed.a };
    const far = Math.min(60, Math.max(8, this.half * 0.16) * more);
    const tilt = Math.min(0.4, 0.09 * more);
    const turns = Math.min(24, Math.max(3, Math.round((tilt * this.half) / 1.5)));
    let best = { l: guess, v: -Infinity };
    for (let d = -far; d <= far; d += 1.5)
      for (let i = -turns; i <= turns; i++) {
        const l = this.shift(guess, d, (i / turns) * tilt);
        // Perto do palpite vale um pouco mais: entre duas bordas iguais, a que segue o movimento.
        const v = this.score(g, l) - 0.12 * (Math.abs(d) / far) - 0.08 * (Math.abs(i) / turns);
        if (v > best.v) best = { l, v };
      }
    let l = this.lengthwise(g, this.fit(g, best.l, this.jump));
    l = this.lengthwise(g, this.fit(g, l, this.jump));
    const like = this.seen(g, l);
    const jump = Math.hypot(l.x - this.now.x, l.y - this.now.y);
    if (like < LOST || !inside(g, l.x, l.y) || l.k / this.now.k > 1.25 || l.k / this.now.k < 0.8 || (!this.lost && jump > this.half + 40)) {
      this.lost++;
      this.speed = { x: 0, y: 0, a: 0 };
      return null;
    }
    this.speed = this.lost ? { x: 0, y: 0, a: 0 } : { x: l.x - this.now.x, y: l.y - this.now.y, a: l.a - this.now.a };
    this.lost = 0;
    this.now = l;
    const f = this.first;
    const [c, s] = [Math.cos(l.a - f.a) * l.k, Math.sin(l.a - f.a) * l.k];
    return { M: [c, -s, l.x - c * f.x + s * f.y, s, c, l.y - s * f.x - c * f.y, 0, 0, 1], like };
  }
}
