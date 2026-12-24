// Faixas pretas gravadas no próprio arquivo (um filme largo dentro de um vídeo 16:9, uma cutscene) e a conta de quanto
// um clipe pode afastar sem aparecer preto na borda do quadro. Só contas: os quadros do arquivo são lidos no processo
// principal (src/main/bars.ts) e a resposta chega por `setBarsSource`.
import { type ImageClip, type MediaItem, type Project, type VideoClip } from './model';
import { evalClipProp, flatTurn } from './properties';
import { imageFit, videoFit } from './render';
import { sourceEnd } from './speed';

/** Quanto de cada lado da imagem é faixa preta (fração da largura ou da altura). */
export interface Bars {
  l: number;
  t: number;
  r: number;
  b: number;
}
export const NO_BARS: Bars = { l: 0, t: 0, r: 0, b: 0 };

/** As faixas do trecho `from`–`to` (s) do arquivo; undefined: ainda não se sabe. */
export type BarsSource = (m: MediaItem, from: number, to: number) => Bars | undefined;
let source: BarsSource | null = null;
export function setBarsSource(fn: BarsSource | null): void {
  source = fn;
}

/** As faixas pretas do trecho que o clipe mostra (sem resposta ainda: nenhuma). */
export function clipBars(p: Project, c: VideoClip): Bars {
  const m = p.media.find((x) => x.id === c.mediaId);
  return (m && source?.(m, c.in, sourceEnd(c))) ?? NO_BARS;
}

// ---------- achar as faixas num quadro ----------

/** A partir disto (0 a 255) um ponto não é preto: a compressão deixa um pouco de sujeira na faixa. */
const DARK = 24;
/** Fatia de uma linha que precisa ter imagem para ela não ser faixa. */
const SEEN = 0.01;
/** Faixa menor que isto não conta (uma linha escura na borda de um vídeo comum). */
const LEAST = 0.006;
/** Faixa de verdade tem os dois lados iguais; mais diferente que isto é uma cena escura. */
const EVEN = 0.015;

/** As faixas de um quadro em tons de cinza (`w`×`h`, um byte por ponto). null: quadro escuro demais para saber. */
export function frameBars(px: ArrayLike<number>, w: number, h: number): Bars | null {
  const rows = new Uint32Array(h);
  const cols = new Uint32Array(w);
  let lit = 0;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (px[i] <= DARK) continue;
      rows[y]++;
      cols[x]++;
      lit++;
    }
  }
  if (lit < w * h * 0.12) return null;
  const ends = (n: Uint32Array, across: number): [number, number] => {
    const need = Math.max(2, across * SEEN);
    let a = 0;
    let b = n.length - 1;
    while (a < b && n[a] < need) a++;
    while (b > a && n[b] < need) b--;
    return [a, n.length - 1 - b];
  };
  const [t, b] = ends(rows, w);
  const [l, r] = ends(cols, h);
  return { l: l / w, t: t / h, r: r / w, b: b / h };
}

/** As faixas do trecho a partir de alguns quadros: vale o que é preto em todos, igual dos dois lados. */
export function joinBars(list: readonly (Bars | null)[]): Bars {
  const seen = list.filter((x): x is Bars => !!x);
  if (!seen.length) return NO_BARS;
  const least = (k: keyof Bars) => Math.min(...seen.map((x) => x[k]));
  const pair = (a: number, b: number): [number, number] => {
    const q = Math.abs(a - b) > EVEN ? [Math.min(a, b), Math.min(a, b)] : [a, b];
    // A linha da emenda mistura as duas cores: entra na faixa.
    return q.map((v) => (v < LEAST ? 0 : Math.min(0.45, v + 0.001))) as [number, number];
  };
  const [t, b] = pair(least('t'), least('b'));
  const [l, r] = pair(least('l'), least('r'));
  return { l, t, r, b };
}

// ---------- quanto dá para afastar ----------

/** A parte com imagem de um clipe no tamanho 100%: quanto ela vai para cada lado do meio dele (px do projeto). */
export interface UsefulBox {
  l: number;
  t: number;
  r: number;
  b: number;
}

export function usefulBox(p: Project, c: VideoClip | ImageClip, bars: Bars = c.kind === 'video' ? clipBars(p, c) : NO_BARS): UsefulBox | null {
  const m = p.media.find((x) => x.id === c.mediaId);
  if (!m || !(m.width > 0) || !(m.height > 0)) return null;
  const { w, h } = c.kind === 'video' ? videoFit(p, m) : imageFit(p, m, c.fit);
  return { l: w * (0.5 - bars.l), r: w * (0.5 - bars.r), t: h * (0.5 - bars.t), b: h * (0.5 - bars.b) };
}

/** Onde e com que giro o clipe está. */
export interface Spot {
  x: number;
  y: number;
  /** Graus. */
  turn: number;
}

/** O quadro do projeto visto nos eixos do clipe: metade da largura e da altura que ele precisa cobrir, e o meio do clipe. */
function turned(p: Project, at: Spot): { hx: number; hy: number; x: number; y: number; cos: number; sin: number } {
  const a = (at.turn * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const [w, h] = [p.settings.width / 2, p.settings.height / 2];
  return { hx: Math.abs(w * cos) + Math.abs(h * sin), hy: Math.abs(w * sin) + Math.abs(h * cos), x: cos * at.x + sin * at.y, y: cos * at.y - sin * at.x, cos, sin };
}

/** O menor tamanho em que o clipe, ali onde está, ainda cobre o quadro inteiro. */
export function coverScale(p: Project, box: UsefulBox, at: Spot): number {
  const q = turned(p, at);
  return Math.max((q.hx - q.x) / box.r, (q.hx + q.x) / box.l, (q.hy - q.y) / box.b, (q.hy + q.y) / box.t);
}

/** O menor tamanho em que o clipe cobre o quadro, se puder mudar de lugar. */
export function coverAnywhere(p: Project, box: UsefulBox, turn: number): number {
  const q = turned(p, { x: 0, y: 0, turn });
  return Math.max((2 * q.hx) / (box.l + box.r), (2 * q.hy) / (box.t + box.b));
}

/** O lugar mais perto de `at` em que o clipe, no tamanho `s`, cobre o quadro (sem tamanho para isso, o do meio). */
export function coverSpot(p: Project, box: UsefulBox, at: Spot, s: number): { x: number; y: number } {
  const q = turned(p, at);
  const fit = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  const x = fit(q.x, q.hx - box.r * s, box.l * s - q.hx);
  const y = fit(q.y, q.hy - box.b * s, box.t * s - q.hy);
  return { x: q.cos * x - q.sin * y, y: q.sin * x + q.cos * y };
}

const EDGES = 1.002;

/**
 * O limite do Tamanho do clipe no instante `t`: abaixo de `least` aparece preto em alguma borda. `why`: o preto é a
 * faixa gravada no arquivo ou é o vídeo que acaba. null: o clipe não é um fundo (nem o menor tamanho cobre o quadro sem
 * passar do dobro do que ele tem, ou ele está no tamanho de fábrica, inteiro na tela).
 */
export function zoomLimit(p: Project, c: VideoClip | ImageClip, t: number): { least: number; now: number; short: boolean; why: 'faixa' | 'fim' } | null {
  const box = usefulBox(p, c);
  const full = usefulBox(p, c, NO_BARS);
  if (!box || !full) return null;
  const at = { x: evalClipProp(c, 'x', t), y: evalClipProp(c, 'y', t), turn: flatTurn(c, t) };
  const now = evalClipProp(c, 'scale', t);
  const least = Math.ceil(coverScale(p, box, at) * 1000) / 1000;
  // Um vídeo pequeno por cima, ou inteiro na tela de propósito: não é fundo, o preto em volta não é defeito.
  const all = coverAnywhere(p, box, at.turn);
  if (!(least > 0) || now < all * 0.6 || (now <= 1.02 && all > 1.02)) return null;
  return { least, now, short: now * EDGES < least, why: now * EDGES >= coverScale(p, full, at) ? 'faixa' : 'fim' };
}
