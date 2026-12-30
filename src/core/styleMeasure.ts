// O que os Estilos medem do vídeo, além da receita de src/core/referenceAnalysis.ts: quando alguma coisa entra, sai ou se
// mexe na tela sem ser corte (e quanto dura), e a cara da cor (preto, branco, sombras, luzes e beiradas). Puro e sem DOM.
import type { Passage, ReferenceAnalysis } from './referenceAnalysis';

/** Quadros por segundo e lado maior (px) do vídeo em cinza usado para achar as animações. */
export const EVENT_FPS = 24;
export const EVENT_SIDE = 96;
const CELL = 8;

export interface GrayFrames {
  w: number;
  h: number;
  fps: number;
  frames: Uint8Array[];
}

/** Alguma coisa entrou, saiu ou mudou dentro de uma cena. */
export interface AnimEvent {
  /** Começo (s do arquivo) e duração (s). */
  t: number;
  duration: number;
  /** Onde (% do quadro): x, y, largura, altura. */
  box: [number, number, number, number];
  /** Quanto a imagem mudou de antes para depois (0 a 1), vezes o tamanho: ordena os mais importantes. */
  weight: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** O quanto dois quadros têm o mesmo desenho (−1 a 1), sem ligar para brilho e contraste: um clarão não muda, um corte sim. */
function likeness(a: Uint8Array, b: Uint8Array): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) ((ma += a[i]), (mb += b[i]));
  ma /= n;
  mb /= n;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  // Um quadro liso (branco, preto) não se parece com nada.
  return aa / n < 4 || bb / n < 4 ? 0 : ab / Math.sqrt(aa * bb);
}

export interface FastCut {
  t: number;
  type: 'corte' | 'preto' | 'flash';
  /** Quanto tempo a tela fica no preto ou no branco (s; 0 no corte seco). */
  duration: number;
}
export interface Cuts {
  cuts: FastCut[];
  /** Clarões rápidos (s): a imagem toda acende e volta em poucos quadros. */
  flashes: number[];
}

/**
 * Os cortes quadro a quadro. A receita da referência mede 8 quadros por segundo e perde os cortes de uma edit rápida (duas
 * cenas em 0,3 s); aqui vale o desenho da imagem mudar de um quadro para o outro.
 */
export function findCuts({ fps, frames }: GrayFrames): Cuts {
  const n = frames.length;
  const same: number[] = [1];
  for (let i = 1; i < n; i++) same.push(likeness(frames[i - 1], frames[i]));
  const light = frames.map((f) => f.reduce((a, b) => a + b, 0) / (f.length * 255));
  const cuts: FastCut[] = [];
  const reach = Math.round(fps / 5);
  /** O quanto a cena costuma se parecer com ela mesma ali perto (sem os quadros da própria troca). */
  const calm = (i: number, e: number) => {
    const v = [...same.slice(Math.max(1, i - reach), i), ...same.slice(e + 1, e + 1 + reach)].sort((x, y) => x - y);
    return v.length ? median(v) : 1;
  };
  for (let i = 1; i < n; i++) {
    if (same[i] >= 0.7) continue;
    let e = i;
    while (e + 1 < n && same[e + 1] < 0.7 && e - i < fps * 0.6) e++;
    let at = i;
    for (let k = i; k <= e; k++) if (same[k] < same[at]) at = k;
    const mid = light.slice(i, e);
    const dark = mid.filter((l) => l < 0.04).length;
    const white = mid.filter((l) => l > 0.92).length;
    // Um clarão no meio da mesma cena não é corte (antes e depois são iguais), nem alguém se mexendo depressa (os quadros em
    // volta também mudam bastante): no corte, o desenho troca de uma vez.
    const swapped = likeness(frames[i - 1], frames[e]) < 0.6 && calm(i, e) - same[at] > 0.32;
    if (swapped) {
      const long = dark || white;
      const cut: FastCut = { t: r2((long ? (i + e) / 2 : at) / fps), type: dark ? 'preto' : white ? 'flash' : 'corte', duration: r2(long / fps) };
      const last = cuts.at(-1);
      if (!last || cut.t - last.t > 0.11) cuts.push(cut);
    }
    i = e;
  }
  const flashes: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const near = (a: number, b: number) => median(light.slice(Math.max(0, a), Math.max(0, b)));
    const before = near(i - 5, i - 1);
    const after = near(i + 3, i + 8);
    if (light[i] > before + 0.12 && light[i] > after + 0.08 && light[i] >= light[i - 1] && light[i] >= light[i + 1] && (!flashes.length || i / fps - flashes.at(-1)! > 0.15)) flashes.push(r2(i / fps));
  }
  return { cuts, flashes };
}

/** A receita da referência com os cortes medidos quadro a quadro e quantos deles caem junto de um som forte. */
export function withCuts(a: ReferenceAnalysis, { cuts }: Cuts, onsets: number[]): ReferenceAnalysis {
  const soft = a.passages.filter((p) => p.type === 'dissolver' && cuts.every((c) => Math.abs(c.t - p.t) > p.duration / 2 + 0.2));
  const passages: Passage[] = [...cuts, ...soft].sort((x, y) => x.t - y.t);
  const bounds = [0, ...passages.map((p) => p.t), a.analyzed];
  const shots = bounds.slice(0, -1).flatMap((start, i) => (bounds[i + 1] - start > 0.05 ? [{ start, end: bounds[i + 1], motion: a.motion.level }] : []));
  const lens = shots.map((s) => s.end - s.start);
  const pacing = { ...a.pacing, avgShot: r2(lens.reduce((x, y) => x + y, 0) / Math.max(1, lens.length)), medianShot: r2(median(lens)), shortest: r2(Math.min(...lens)), longest: r2(Math.max(...lens)), cutsPerMinute: Math.round((passages.length / Math.max(0.1, a.analyzed)) * 60) };
  const hits = onsets.length && cuts.length ? r2(cuts.filter((c) => onsets.some((o) => Math.abs(o - c.t) <= HIT)).length / cuts.length) : undefined;
  return { ...a, passages, shots, pacing, ...(a.audio ? { audio: { ...a.audio, cutsOnBeat: hits } } : {}) };
}
const HIT = 0.08;
/** Quantos cortes cairiam junto de um som por acaso (0 a 1): com som forte o tempo todo, acertar não diz nada. */
export const hitsByChance = (onsets: number, seconds: number): number => Math.min(1, (onsets * HIT * 2) / Math.max(0.1, seconds));

/**
 * Acha as animações: em cada cena, os quadradinhos da imagem que mudam bem mais que o normal deles, e que ficam diferentes
 * depois (um rosto que fala mexe e volta; um texto que entra fica). `cuts`: os tempos das passagens, contados do 1º quadro.
 */
export function findAnimations({ w, h, fps, frames }: GrayFrames, cuts: number[], from = 0): AnimEvent[] {
  const n = frames.length;
  const cols = Math.ceil(w / CELL);
  const rows = Math.ceil(h / CELL);
  const cells = cols * rows;
  if (n < 6) return [];
  /** A diferença de cada quadradinho entre dois quadros (0 a 1). */
  const diffOf = (a: Uint8Array, b: Uint8Array): Float32Array => {
    const sum = new Float32Array(cells);
    const count = new Float32Array(cells);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const c = Math.floor(y / CELL) * cols + Math.floor(x / CELL);
        sum[c] += Math.abs(a[y * w + x] - b[y * w + x]);
        count[c]++;
      }
    for (let c = 0; c < cells; c++) sum[c] /= count[c] * 255;
    return sum;
  };
  const diffs: Float32Array[] = [new Float32Array(cells)];
  for (let i = 1; i < n; i++) diffs.push(diffOf(frames[i - 1], frames[i]));
  const whole = diffs.map((d) => d.reduce((a, b) => a + b, 0) / cells);

  // O tempo de um dissolver vem de uma medição mais grossa (8 por segundo): o quadro certo é o de maior mudança ali perto.
  const edges = cuts.map((t) => {
    let best = Math.round(t * fps);
    for (let i = Math.max(1, Math.round((t - 0.09) * fps)); i <= Math.min(n - 1, Math.round((t + 0.09) * fps)); i++) if ((whole[i] ?? 0) > (whole[best] ?? 0)) best = i;
    return best;
  });
  const bounds = [0, ...edges.sort((a, b) => a - b), n];

  const out: AnimEvent[] = [];
  for (let s = 0; s < bounds.length - 1; s++) {
    const a = bounds[s] + 1; // o quadro do corte não conta
    const b = bounds[s + 1] - 1;
    if (b - a < 4) continue;
    const base = new Float32Array(cells);
    for (let c = 0; c < cells; c++) {
      const v: number[] = [];
      for (let i = a; i <= b; i++) v.push(diffs[i][c]);
      base[c] = median(v);
    }
    const active = (i: number) => {
      const on: number[] = [];
      for (let c = 0; c < cells; c++) if (diffs[i][c] > Math.max(0.012, base[c] * 3.5)) on.push(c);
      return on;
    };
    let start = -1;
    let end = -1;
    let union = new Set<number>();
    const close = () => {
      if (start >= 0 && end - start <= fps * 3) {
        const before = frames[Math.max(a, start - 2)];
        const after = frames[Math.min(b, end + 1)];
        const d = diffOf(before, after);
        const kept = [...union].filter((c) => d[c] > 0.035);
        // Quase o quadro todo trocando de uma vez é um corte que passou, não uma animação.
        if (kept.length && !(end === start && kept.length > cells * 0.6)) {
          const xs = kept.map((c) => c % cols);
          const ys = kept.map((c) => Math.floor(c / cols));
          const pct = (v: number, of: number) => Math.round(Math.min(1, (v * CELL) / of) * 100);
          const x = pct(Math.min(...xs), w);
          const y = pct(Math.min(...ys), h);
          out.push({
            t: r2(from + (start - 1) / fps),
            duration: r2((end - start + 1) / fps),
            box: [x, y, pct(Math.max(...xs) + 1, w) - x, pct(Math.max(...ys) + 1, h) - y],
            weight: r2(kept.reduce((k, c) => k + d[c], 0) / Math.sqrt(cells)),
          });
        }
      }
      start = -1;
      union = new Set();
    };
    for (let i = a; i <= b; i++) {
      const on = active(i);
      if (on.length) {
        if (start < 0) start = i;
        end = i;
        for (const c of on) union.add(c);
      } else if (start >= 0 && i - end > 2) close();
    }
    close();
  }
  return out;
}

export interface EventStats {
  count: number;
  /** Duração do meio, a mais curta e a mais longa (s). */
  median: number;
  shortest: number;
  longest: number;
  /** Uma a cada quantos segundos. */
  every: number;
  /** Quantas aparecem de uma vez, sem animação (não entram nas durações). */
  instant: number;
}

/** De um quadro para o outro: apareceu pronto. */
const INSTANT = 0.06;

export function eventStats(events: AnimEvent[], seconds: number): EventStats | null {
  if (!events.length) return null;
  const slow = events.map((e) => e.duration).filter((d) => d > INSTANT);
  const d = slow.length ? slow : [0];
  return { count: events.length, median: r2(median(d)), shortest: Math.min(...d), longest: Math.max(...d), every: r2(seconds / events.length), instant: events.length - slow.length };
}

/** Os `max` eventos mais fortes, em ordem de tempo e sem dois quase juntos. */
export function pickEvents(events: AnimEvent[], max: number): AnimEvent[] {
  const pick: AnimEvent[] = [];
  for (const e of [...events].sort((a, b) => b.weight - a.weight)) {
    if (pick.length >= max) break;
    if (pick.every((p) => Math.abs(p.t - e.t) > 0.8)) pick.push(e);
  }
  return pick.sort((a, b) => a.t - b.t);
}

/** Quanto de antes e de depois de um corte a tirinha dele mostra (s), e em quantos quadros. */
export const CUT_BEFORE = 0.5;
export const CUT_SPAN = 0.8;
export const CUT_FRAMES = 8;

/**
 * Os cortes que valem ver de perto (s do trecho): primeiro os que têm alguma coisa acontecendo logo antes (um pedaço da
 * próxima cena, um clarão, um zoom), depois os outros, espalhados.
 */
export function pickCuts(cuts: { t: number; type: string }[], events: AnimEvent[], max: number): number[] {
  if (cuts.length <= max) return cuts.map((c) => c.t);
  const busy = (c: { t: number; type: string }) => (c.type === 'flash' ? 1 : 0) + events.filter((e) => e.t < c.t && e.t > c.t - 0.7).reduce((k, e) => k + e.weight, 0);
  const got: number[] = [];
  // Dois cortes quase juntos aparecem na mesma tirinha.
  const add = (t: number) => got.every((x) => Math.abs(x - t) > 0.35) && got.push(t);
  for (const c of [...cuts].sort((a, b) => busy(b) - busy(a))) if (busy(c) > 0 && got.length < Math.ceil(max * 0.7)) add(c.t);
  const from = got.length;
  for (let i = 0; i < max - from; i++) add(cuts[Math.min(cuts.length - 1, Math.floor(((i + 0.5) * cuts.length) / (max - from)))].t);
  return got.sort((a, b) => a - b);
}

/**
 * Os instantes que melhor mostram o design (s do trecho): o fim das animações (tudo já no lugar) e o meio de cada cena,
 * espalhados pelo vídeo.
 */
export function designTimes(a: Pick<ReferenceAnalysis, 'shots' | 'analyzed'>, events: AnimEvent[], max = 12): number[] {
  const last = Math.max(0, a.analyzed - 0.1);
  const shots = a.shots.length ? a.shots : [{ start: 0, end: a.analyzed }];
  const all: number[] = [];
  const add = (t: number, gap: number) => {
    const v = r2(Math.min(last, Math.max(0, t)));
    if (all.every((x) => Math.abs(x - v) >= gap)) all.push(v);
  };
  for (const s of shots) {
    const inside = events.filter((e) => e.t >= s.start && e.t + e.duration + 0.15 < s.end);
    for (const e of inside) add(e.t + e.duration + 0.15, 0.6);
    if (!inside.length) add((s.start + s.end) / 2, 0.3);
  }
  // Pouca coisa para ver: completa com tempos iguais.
  for (let i = 0; all.length < Math.min(max, 6) && i < 12; i++) add(((i + 0.5) / 12) * a.analyzed, 0.3);
  all.sort((x, y) => x - y);
  if (all.length <= max) return all;
  return Array.from({ length: max }, (_, i) => all[Math.round((i * (all.length - 1)) / (max - 1))]);
}

/** Os instantes do gancho: os 3 primeiros segundos, mais juntos no começo. */
export const hookTimes = (seconds: number): number[] => [0, 0.4, 0.9, 1.5, 2.2, 3].filter((t) => t < Math.max(0.1, seconds - 0.05));

// ---------- cor ----------

export interface Pixels {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface Tones {
  /** Brilho dos pretos e dos brancos (0 a 100): preto em 8 é um preto lavado. */
  black: number;
  white: number;
  /** A cor média das partes escuras e das claras. */
  shadows: string;
  highlights: string;
  /** Quanto as beiradas são mais escuras que o meio (%). */
  vignette: number;
}

export const hexOf = (r: number, g: number, b: number): string => `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
export const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

export function tonesOf(images: Pixels[]): Tones | null {
  const px: [number, number, number, number][] = [];
  let mid = 0;
  let midN = 0;
  let edge = 0;
  let edgeN = 0;
  for (const { data, width, height } of images) {
    const step = Math.max(1, Math.round(Math.sqrt((width * height) / 6000)));
    for (let y = 0; y < height; y += step)
      for (let x = 0; x < width; x += step) {
        const i = (y * width + x) * 4;
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        px.push([l, r, g, b]);
        const d = Math.hypot((x / width - 0.5) * 2, (y / height - 0.5) * 2);
        if (d < 0.6) ((mid += l), midN++);
        else if (d > 1.15) ((edge += l), edgeN++);
      }
  }
  if (px.length < 50) return null;
  px.sort((a, b) => a[0] - b[0]);
  const at = (q: number) => px[Math.min(px.length - 1, Math.floor(q * px.length))][0];
  const mean = (list: typeof px) => hexOf(...([1, 2, 3].map((k) => list.reduce((s, p) => s + p[k as 1], 0) / list.length) as [number, number, number]));
  const quarter = Math.max(1, Math.floor(px.length / 4));
  const m = midN ? mid / midN : 0;
  return {
    black: Math.round((at(0.02) / 255) * 100),
    white: Math.round((at(0.98) / 255) * 100),
    shadows: mean(px.slice(0, quarter)),
    highlights: mean(px.slice(-quarter)),
    vignette: m > 8 && edgeN ? Math.max(0, Math.round((1 - edge / edgeN / m) * 100)) : 0,
  };
}

const far = (a: [number, number, number], b: [number, number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * As cores que existem de verdade nos quadros, também as que ocupam pouco (a de uma palavra em destaque). Fica com as
 * chapadas: a letra e a forma repetem a mesma cor em muitos pontos, a foto não.
 */
export function flatColors(images: Pixels[], max = 16): { hex: string; share: number }[] {
  const bins = new Map<number, [number, number, number, number]>();
  let total = 0;
  for (const { data } of images)
    for (let i = 0; i + 3 < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const v = bins.get(k) ?? [0, 0, 0, 0];
      v[0] += r;
      v[1] += g;
      v[2] += b;
      v[3]++;
      bins.set(k, v);
      total++;
    }
  const out: { hex: string; share: number; rgb: [number, number, number] }[] = [];
  // Uma cor forte em pouco espaço vale mais que mais um tom de cinza da foto.
  const list = [...bins.values()].map(([r, g, b, c]) => {
    const rgb: [number, number, number] = [r / c, g / c, b / c];
    const vivid = (Math.max(...rgb) - Math.min(...rgb)) / 255;
    return { rgb, c, score: Math.sqrt(c / total) * (0.35 + vivid) };
  });
  for (const x of list.sort((a, b) => b.score - a.score)) {
    if (out.length >= max) break;
    if (x.c / total < 0.001 || out.some((o) => far(o.rgb, x.rgb) < 38)) continue;
    out.push({ hex: hexOf(...x.rgb), share: Math.round((x.c / total) * 1000) / 10, rgb: x.rgb });
  }
  return out.map(({ hex, share }) => ({ hex, share }));
}

/** A IA lê a cor "no olho": a mais perto entre as medidas é a de verdade. Sem uma parecida, vale a que ela disse. */
export function snapColor(hex: string, measured: { hex: string }[]): string {
  const c = rgbOf(hex);
  let best = hex;
  let d = 48;
  for (const m of measured) {
    const k = far(c, rgbOf(m.hex));
    if (k < d) [d, best] = [k, m.hex];
  }
  return best;
}
