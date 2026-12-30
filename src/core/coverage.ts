// Cobertura do quadro, só com contas (sem DOM nem pixels): onde cada camada fica na tela (o retângulo plano, girado
// ou não, ou o quadrilátero que a câmera 3D vê), quanto ela tampa em cada ponto (opacidade, máscara, a forma e a
// transparência da imagem) e dois avisos que saem disso:
//
// - Vídeo coberto: um vídeo escondido atrás de imagens ou formas opacas. No 2D a faixa Vídeo é desenhada por baixo da
//   faixa Gráficos, então uma imagem de tela cheia tampa o vídeo inteiro sem ninguém perceber (o chiado da TV que não
//   apareceu). A saída é pôr o vídeo na frente das imagens (VideoClip.front) ou abrir um buraco na imagem.
// - Borda preta: o fundo não chega até a borda do quadro e sobra uma faixa preta. Acontece com imagem menor que o
//   quadro, com a câmera 3D andando, com zoom para fora ou com um vídeo de outra proporção.
//
// A linha do tempo (a faixa listrada no clipe), o get_context e a conferência da edição (review_edit) leem daqui.

import { settle } from './attach';
import { clipBars, NO_BARS, zoomLimit } from './bars';
import { forgottenLayers } from './forgotten';
import { type Clip, type ImageClip, type MediaItem, type Project, type ShapeClip, type VideoClip, type VisualClip, in3D, type Layer3DClip } from './model';
import { TRANSITION_MAX } from './transitions';
import { evalClipProp, flatTurn, stretchOf } from './properties';
import { imageFit, shapeRect, videoFit, visibleClipsAt } from './render';
import { maskSetAlpha, masksAt } from './mask';
import { type Camera3D, cameraAt, planeMatrix, projectedQuad } from './scene3d';

/**
 * Transparência de uma imagem numa grade de `cols`×`rows` pedaços (de cima para baixo, da esquerda para a direita):
 * `cells[j * cols + i]` é a MENOR opacidade (0 a 1) daquele pedaço. Um pedaço com qualquer furo não tampa.
 */
export interface AlphaGrid {
  cols: number;
  rows: number;
  cells: ArrayLike<number>;
}

/** O que se sabe da transparência de uma imagem: a grade, 'opaque' (nenhum furo) ou undefined (ainda não carregou). */
export type ImageAlpha = AlphaGrid | 'opaque' | undefined;
export type AlphaSource = (m: MediaItem) => ImageAlpha;

/** A fonte da transparência das imagens que vale quando quem chama não passa uma (o renderer põe a das imagens carregadas). */
let defaultSource: AlphaSource | null = null;
/** Muda quando a fonte responde diferente (uma imagem terminou de carregar): as contas guardadas deixam de valer. */
let alphaVersion = 0;
export function setImageAlphaSource(fn: AlphaSource | null): void {
  defaultSource = fn;
  alphaVersion++;
}
/** Avisa que a fonte padrão sabe algo novo (uma imagem carregou). */
export function imageAlphaChanged(): void {
  alphaVersion++;
}

/**
 * A grade de transparência de uma imagem a partir dos pixels RGBA dela (já reduzida: `w`×`h`), com a menor opacidade
 * de cada pedaço. 'opaque' quando nenhum pixel tem transparência que se veja.
 */
export function alphaGridFromPixels(data: ArrayLike<number>, w: number, h: number, cols = 16, rows = 16): AlphaGrid | 'opaque' {
  const cells = new Array<number>(cols * rows).fill(1);
  let any = false;
  for (let y = 0; y < h; y++) {
    const j = Math.min(rows - 1, Math.floor((y * rows) / h));
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3] / 255;
      if (a >= 0.99) continue;
      const k = j * cols + Math.min(cols - 1, Math.floor((x * cols) / w));
      if (a < cells[k]) cells[k] = a;
      any = true;
    }
  }
  return any ? { cols, rows, cells } : 'opaque';
}

/** JPG e BMP não têm transparência: dá para saber sem abrir o arquivo. */
export const OPAQUE_EXT = /\.(jpe?g|bmp)$/i;

export interface CoverageOptions {
  /** Transparência das imagens (sem ela, a fonte padrão; sem nenhuma, só JPG e BMP contam como opacos). */
  alpha?: AlphaSource;
}

function imageAlpha(m: MediaItem, opts: CoverageOptions): ImageAlpha {
  const a = opts.alpha?.(m) ?? defaultSource?.(m);
  if (a !== undefined) return a;
  return OPAQUE_EXT.test(m.path) ? 'opaque' : undefined;
}

// ---------- geometria ----------

export interface Pt {
  x: number;
  y: number;
}

/**
 * Homografia que leva o quadrado (0,0) (1,0) (1,1) (0,1) aos cantos `q` (em cima à esquerda, em cima à direita,
 * embaixo à direita, embaixo à esquerda) e a inversa dela, que leva um ponto da tela para (u, v) do plano. null:
 * quadrilátero degenerado (uma camada de lado, sem área).
 */
export function quadMap(q: Pt[]): { toPlane: (x: number, y: number) => Pt } | null {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dx3 = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const dy3 = p0.y - p1.y + p2.y - p3.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null;
  const g = (dx3 * dy2 - dx2 * dy3) / det;
  const h = (dx1 * dy3 - dx3 * dy1) / det;
  const a = p1.x - p0.x + g * p1.x;
  const b = p3.x - p0.x + h * p3.x;
  const c = p0.x;
  const d = p1.y - p0.y + g * p1.y;
  const e = p3.y - p0.y + h * p3.y;
  const f = p0.y;
  // Inversa de [[a b c] [d e f] [g h 1]] pela adjunta (a escala não importa: divide no fim).
  const A = e - f * h;
  const B = c * h - b;
  const C = b * f - c * e;
  const D = f * g - d;
  const E = a - c * g;
  const F = c * d - a * f;
  const G = d * h - e * g;
  const H = b * g - a * h;
  const I = a * e - b * d;
  if (Math.abs(I) < 1e-12 && Math.abs(G) < 1e-12 && Math.abs(H) < 1e-12) return null;
  return {
    toPlane: (x, y) => {
      const w = G * x + H * y + I;
      return { x: (A * x + B * y + C) / w, y: (D * x + E * y + F) / w };
    },
  };
}

/** Os cantos (na tela) de um retângulo `w`×`h` com centro (cx, cy), girado `deg` graus no sentido horário. */
function turnedQuad(cx: number, cy: number, w: number, h: number, deg: number): Pt[] {
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([dx, dy]) => ({ x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }));
}

/** Opacidade (0 a 1) de uma cor do CSS: #rgba, #rrggbbaa, rgba(), hsla() e transparent; o resto é opaco. */
export function colorAlpha(color: string | undefined): number {
  if (!color) return 0;
  const s = color.trim().toLowerCase();
  if (s === 'transparent') return 0;
  if (/^#[0-9a-f]{4}$/.test(s)) return parseInt(s[4] + s[4], 16) / 255;
  if (/^#[0-9a-f]{8}$/.test(s)) return parseInt(s.slice(7, 9), 16) / 255;
  const m = /^(rgba|hsla|rgb|hsl)\((.*)\)$/.exec(s);
  if (m) {
    const parts = m[2].split(/[\s,/]+/).filter(Boolean);
    if (parts.length >= 4) {
      const v = parts[3];
      const n = v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v);
      return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
    }
  }
  return 1;
}

/** Quanto a forma tampa em (u, v) do plano dela (0 a 1), sem a opacidade da camada. */
function shapeContent(c: ShapeClip, pw: number, ph: number): (u: number, v: number) => number {
  const sh = c.shape;
  // Só o contorno, um desenho ou desfocada: não serve de fundo (a borda some no desfoque).
  // (O vidro também não: ele mostra o que está atrás.)
  if (sh.hollow || sh.glass || (sh.blur ?? 0) > 0 || sh.type === 'path') return () => 0;
  const solid = sh.color2 ? Math.min(colorAlpha(sh.color), colorAlpha(sh.color2)) : colorAlpha(sh.color);
  if (solid <= 0) return () => 0;
  if (sh.type === 'ellipse')
    return (u, v) => {
      const dx = (u - 0.5) * 2;
      const dy = (v - 0.5) * 2;
      return dx * dx + dy * dy > 1 ? 0 : solid;
    };
  const r = Math.max(0, Math.min(sh.radius * (pw / Math.max(1e-6, sh.width)), pw / 2, ph / 2));
  if (r <= 0) return () => solid;
  return (u, v) => {
    const qx = Math.abs(u * pw - pw / 2) - (pw / 2 - r);
    const qy = Math.abs(v * ph - ph / 2) - (ph / 2 - r);
    return qx > 0 && qy > 0 && qx * qx + qy * qy > r * r ? 0 : solid;
  };
}

function gridContent(a: ImageAlpha, u: number, v: number): number | null {
  if (a === undefined) return null;
  if (a === 'opaque') return 1;
  const i = Math.min(a.cols - 1, Math.max(0, Math.floor(u * a.cols)));
  const j = Math.min(a.rows - 1, Math.max(0, Math.floor(v * a.rows)));
  return a.cells[j * a.cols + i] ?? 1;
}

/** Uma camada como ela tampa a tela num instante. */
export interface LayerCover {
  clip: VisualClip;
  /** Cantos na tela (pixels do projeto): em cima à esquerda, em cima à direita, embaixo à direita, embaixo à esquerda. */
  quad: Pt[];
  /** Caixa em volta do quadrilátero (para descartar rápido o que nem encosta). */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** Quanto a camada tampa no ponto (x, y) da tela, de 0 a 1; null quando não se sabe (imagem ainda sem a transparência). */
  alphaAt: (x: number, y: number) => number | null;
}

const touches = (a: LayerCover['box'], b: LayerCover['box']) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** A camada como tampa a tela no instante `t` (títulos e legendas não servem de fundo nem cobrem: null). */
export function layerCover(p: Project, c: VisualClip, t: number, opts: CoverageOptions = {}, cam?: () => Camera3D): LayerCover | null {
  if (c.kind !== 'video' && c.kind !== 'image' && c.kind !== 'shape') return null;
  // Com a luz da cena, o vídeo de trás aparece nela.
  if (c.kind !== 'video' && c.sceneLight) return null;
  const { width: W, height: H } = p.settings;
  let pw: number;
  let ph: number;
  let content: (u: number, v: number) => number | null;
  if (c.kind === 'shape') {
    pw = c.shape.width;
    ph = c.shape.height;
    content = shapeContent(c, pw, ph);
  } else {
    const m = p.media.find((x) => x.id === c.mediaId);
    if (!m || !(m.width > 0 && m.height > 0)) return null;
    const fit = c.kind === 'video' ? videoFit(p, m) : imageFit(p, m, (c as ImageClip).fit);
    pw = fit.w;
    ph = fit.h;
    if (c.kind === 'video') {
      // A faixa preta gravada no arquivo também é preto na tela; no tamanho de fábrica, inteiro no quadro, ela é do vídeo.
      const b = evalClipProp(c, 'scale', t) > 1.02 || in3D(c) ? clipBars(p, c) : NO_BARS;
      content = b === NO_BARS ? () => 1 : (u, v) => (u >= b.l && u <= 1 - b.r && v >= b.t && v <= 1 - b.b ? 1 : 0);
    } else {
      const a = imageAlpha(m, opts);
      content = (u, v) => gridContent(a, u, v);
    }
  }
  const opacity = Math.min(1, Math.max(0, evalClipProp(c, 'opacity', t)));
  if (opacity <= 0 || !(pw > 0 && ph > 0)) return null;
  let quad: Pt[] | null;
  if (in3D(c)) quad = projectedQuad((cam ?? (() => cameraAt(p, t)))(), W, H, planeMatrix(p, c as Layer3DClip, t), pw, ph);
  else {
    const sc = evalClipProp(c, 'scale', t);
    if (!(sc > 0)) return null;
    const r = c.kind === 'shape' ? shapeRect(p, c, t) : null;
    const [ex, ey] = stretchOf(c, t) ?? [1, 1];
    quad = r ? turnedQuad(r.x + r.w / 2, r.y + r.h / 2, r.w, r.h, flatTurn(c, t)) : turnedQuad(W / 2 + evalClipProp(c, 'x', t), H / 2 + evalClipProp(c, 'y', t), pw * sc * ex, ph * sc * ey, flatTurn(c, t));
  }
  if (!quad) return null;
  const map = quadMap(quad);
  if (!map) return null;
  // Todas as máscaras que recortam a camada (as da pessoa não recortam).
  const g = masksAt(c, t);
  const box = { x0: Math.min(...quad.map((q) => q.x)), y0: Math.min(...quad.map((q) => q.y)), x1: Math.max(...quad.map((q) => q.x)), y1: Math.max(...quad.map((q) => q.y)) };
  return {
    clip: c,
    quad,
    box,
    alphaAt: (x, y) => {
      if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) return 0;
      const { x: u, y: v } = map.toPlane(x, y);
      if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return 0;
      const k = content(u, v);
      if (k === null) return null;
      if (k <= 0) return 0;
      return opacity * k * (g ? maskSetAlpha(g, u * pw, v * ph, pw, ph) : 1);
    },
  };
}

/** Opacidade que sobra de camadas uma por cima da outra no ponto; `unknown` vale no lugar de uma imagem ainda sem a transparência. */
function stacked(layers: LayerCover[], x: number, y: number, unknown: number): number {
  let clear = 1;
  for (const l of layers) {
    const a = l.alphaAt(x, y) ?? unknown;
    if (a <= 0) continue;
    clear *= 1 - Math.min(1, a);
    if (clear <= 1e-6) return 1;
  }
  return 1 - clear;
}

/** A partir disto um ponto conta como tampado (as bordas suaves e a compressão ficam de fora). */
const SOLID = 0.97;

// ---------- amostras no tempo ----------

/** Passo das amostras (s) e quantas no máximo: um projeto longo fica com o passo maior. */
const STEP = 0.25;
const MAX_SAMPLES = 480;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Os instantes conferidos: uma grade na linha do tempo e o meio de cada clipe que aparece na imagem (um clipe curto não fica sem amostra). */
function sampleTimes(p: Project, end: number): { times: number[]; step: number } {
  const step = Math.max(STEP, end / MAX_SAMPLES);
  const set = new Set<number>();
  for (let t = step / 2; t < end; t += step) set.add(Math.round(t * 1000) / 1000);
  for (const c of p.clips) {
    if (c.kind !== 'video' && c.kind !== 'image' && c.kind !== 'shape') continue;
    if (c.duration < step * 2) set.add(Math.round((c.start + c.duration / 2) * 1000) / 1000);
  }
  return { times: [...set].filter((t) => t >= 0 && t < end).sort((a, b) => a - b), step };
}

/** Fim do que aparece na imagem (música e câmera não contam). */
function visualEnd(p: Project): number {
  const hidden = new Set(p.tracks.filter((t) => t.hidden).map((t) => t.id));
  let end = 0;
  for (const c of p.clips) if (c.kind !== 'audio' && c.kind !== 'camera' && !hidden.has(c.trackId)) end = Math.max(end, c.start + c.duration);
  return end;
}

// ---------- vídeo coberto ----------

export interface CoveredVideo {
  clipId: string;
  /** Trechos (s da linha do tempo) em que o vídeo fica inteiro escondido. */
  ranges: [number, number][];
  /** Fatia do clipe escondida (0 a 1). */
  fraction: number;
  /** As camadas que tampam (imagens e formas por cima dele). */
  by: string[];
}

export interface EmptyBorder {
  start: number;
  end: number;
  /** Bordas com faixa preta. */
  edges: BorderEdge[];
  /** As camadas grandes (o fundo que não chega à borda). */
  clipIds: string[];
}

export type BorderEdge = 'top' | 'bottom' | 'left' | 'right';
const EDGE_NAME: Record<BorderEdge, string> = { top: 'em cima', bottom: 'embaixo', left: 'à esquerda', right: 'à direita' };

export interface CoverageReport {
  covered: CoveredVideo[];
  borders: EmptyBorder[];
}

/** A partir desta fatia escondida o vídeo conta como "coberto" de vez (o aviso forte do clipe e da IA). */
export const COVERED_WHOLE = 0.9;

/** Pontos de uma grade no quadro (no meio de cada pedaço). */
function framePoints(W: number, H: number, cols: number): Pt[] {
  const rows = Math.max(4, Math.min(32, Math.round((cols * H) / W)));
  const out: Pt[] = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.push({ x: ((i + 0.5) * W) / cols, y: ((j + 0.5) * H) / rows });
  return out;
}

/** Pontos na borda do quadro, um pouco para dentro (meio por cento), com os cantos, e a borda de cada um. */
function borderPoints(W: number, H: number, per = 24): { pt: Pt; edges: BorderEdge[] }[] {
  const ix = Math.max(1, W * 0.005);
  const iy = Math.max(1, H * 0.005);
  const out: { pt: Pt; edges: BorderEdge[] }[] = [];
  for (let i = 0; i <= per; i++) {
    const x = ix + ((W - 2 * ix) * i) / per;
    const corner = i === 0 ? 'left' : i === per ? 'right' : null;
    out.push({ pt: { x, y: iy }, edges: corner ? ['top', corner] : ['top'] });
    out.push({ pt: { x, y: H - iy }, edges: corner ? ['bottom', corner] : ['bottom'] });
  }
  for (let j = 1; j < per; j++) {
    const y = iy + ((H - 2 * iy) * j) / per;
    out.push({ pt: { x: ix, y }, edges: ['left'] });
    out.push({ pt: { x: W - ix, y }, edges: ['right'] });
  }
  return out;
}

/**
 * Para os instantes em ordem crescente: o projeto só com os vídeos, imagens e formas por perto de `t` (na ordem do
 * projeto, que é a ordem de desenho dentro da faixa). Com centenas de legendas e títulos, olhar todos os clipes em
 * cada amostra seria a maior parte da conta.
 */
function activeAt(p: Project): (t: number) => Project {
  // Folga das transições: um vídeo aparece até metade da transição além da ponta dele.
  const pad = TRANSITION_MAX / 2 + 0.01;
  const order = new Map<string, number>();
  const pool: Clip[] = [];
  p.clips.forEach((c, i) => {
    if (c.kind !== 'video' && c.kind !== 'image' && c.kind !== 'shape') return;
    order.set(c.id, i);
    pool.push(c);
  });
  pool.sort((a, b) => a.start - b.start);
  let next = 0;
  let live: Clip[] = [];
  return (t) => {
    while (next < pool.length && pool[next].start - pad <= t) live.push(pool[next++]);
    live = live.filter((c) => c.start + c.duration + pad >= t);
    return { ...p, clips: [...live].sort((a, b) => order.get(a.id)! - order.get(b.id)!) };
  };
}

/** O ponto da borda levado até a metade do quadro, na direção do meio. */
function inward(pt: Pt, e: BorderEdge, W: number, H: number): Pt {
  if (e === 'top' || e === 'bottom') return { x: pt.x, y: H / 2 };
  return { x: W / 2, y: pt.y };
}

const reportCache = new WeakMap<Project, { version: number; report: CoverageReport }>();

/**
 * Confere o projeto inteiro: os vídeos escondidos atrás de imagens e formas e os instantes com faixa preta na borda.
 * Guardado por projeto (cada edição faz um projeto novo) enquanto a fonte da transparência não muda.
 */
export function coverageReport(p: Project, opts: CoverageOptions = {}): CoverageReport {
  if (opts.alpha) return computeReport(p, opts);
  const hit = reportCache.get(p);
  if (hit && hit.version === alphaVersion) return hit.report;
  const report = computeReport(p, opts);
  reportCache.set(p, { version: alphaVersion, report });
  return report;
}

function computeReport(p: Project, opts: CoverageOptions): CoverageReport {
  const { width: W, height: H } = p.settings;
  const end = visualEnd(p);
  const out: CoverageReport = { covered: [], borders: [] };
  if (!(end > 0)) return out;
  const { times, step } = sampleTimes(p, end);
  const inner = framePoints(W, H, 24);
  const interior = framePoints(W, H, 8);
  const border = borderPoints(W, H);
  /** Por vídeo: amostras em que ele aparecia (ou não) e em que ficou escondido. */
  const perVideo = new Map<string, { samples: number; hidden: { t: number; hidden: boolean }[]; by: Set<string> }>();
  /** Instantes com faixa preta: as bordas e as camadas grandes. */
  const empty: { t: number; edges: Set<BorderEdge>; ids: string[] }[] = [];

  const at = activeAt(p);
  for (const t of times) {
    const clips = visibleClipsAt(settle(at(t), t), t);
    let cam: Camera3D | undefined;
    const camera = () => (cam ??= cameraAt(p, t));
    const covers: LayerCover[] = [];
    const index = new Map<string, number>();
    for (const c of clips) {
      const lc = layerCover(p, c, t, opts, camera);
      if (!lc) continue;
      index.set(c.id, covers.length);
      covers.push(lc);
    }
    if (!covers.length) continue;

    // Vídeo coberto: um vídeo plano com imagens ou formas desenhadas depois dele.
    for (const v of covers) {
      if (v.clip.kind !== 'video' || in3D(v.clip)) continue;
      const above = covers.slice(index.get(v.clip.id)! + 1).filter((l) => l.clip.kind !== 'video' && touches(l.box, v.box));
      const entry = perVideo.get(v.clip.id) ?? { samples: 0, hidden: [], by: new Set<string>() };
      perVideo.set(v.clip.id, entry);
      if (!above.length) {
        entry.samples++;
        entry.hidden.push({ t, hidden: false });
        continue;
      }
      let seen = 0;
      let shown = 0;
      const by = new Set<string>();
      for (const pt of inner) {
        if ((v.alphaAt(pt.x, pt.y) ?? 1) < 0.5) continue;
        seen++;
        // Imagem ainda sem a transparência conhecida: não conta como tampa (melhor calar que avisar errado).
        if (stacked(above, pt.x, pt.y, 0) >= SOLID) {
          for (const l of above) if ((l.alphaAt(pt.x, pt.y) ?? 0) > 0.5) by.add(l.clip.id);
        } else shown++;
      }
      // Fora do quadro ou transparente: nem aparece nem fica escondido.
      if (!seen) continue;
      entry.samples++;
      const hidden = shown === 0;
      entry.hidden.push({ t, hidden });
      if (hidden) for (const id of by) entry.by.add(id);
    }

    // Borda preta: um fundo que não chega à borda do quadro.
    // Imagem ainda sem a transparência conhecida: conta como fundo (melhor calar que avisar errado).
    const filled = (pt: Pt) => stacked(covers, pt.x, pt.y, 1) >= SOLID;
    const edges = new Set<BorderEdge>();
    const loose = new Set<BorderEdge>();
    let filledEdge = false;
    for (const b of border) {
      if (filled(b.pt)) {
        filledEdge = true;
        continue;
      }
      for (const e of b.edges) {
        loose.add(e);
        // A faixa é desta borda quando, indo para o meio do quadro (até a metade), o fundo aparece: sem isto, a faixa
        // de cima de um vídeo deitado num quadro em pé marcaria também as bordas dos lados.
        if (filled(inward(b.pt, e, W, H))) edges.add(e);
      }
    }
    if (!loose.size) continue;
    if (!edges.size) for (const e of loose) edges.add(e);
    let filledInside = 0;
    for (const pt of interior) if (stacked(covers, pt.x, pt.y, 1) >= SOLID) filledInside++;
    // Fundo preto de propósito (título sobre o preto, um logo no meio, entrando pelo preto): sem aviso.
    if (!filledEdge && filledInside < interior.length * 0.5) continue;
    const big = covers
      .filter((l) => interior.filter((pt) => (l.alphaAt(pt.x, pt.y) ?? 1) >= 0.5).length >= interior.length * 0.25)
      .map((l) => l.clip.id);
    empty.push({ t, edges, ids: big });
  }

  for (const [clipId, e] of perVideo) {
    if (!e.samples) continue;
    const n = e.hidden.filter((h) => h.hidden).length;
    if (!n) continue;
    const c = p.clips.find((x) => x.id === clipId)!;
    const ranges = runs(e.hidden.map((h) => ({ t: h.t, on: h.hidden })), step, c.start, c.start + c.duration);
    out.covered.push({ clipId, ranges, fraction: Math.round((n / e.samples) * 100) / 100, by: [...e.by].slice(0, 6) });
  }

  // Instantes seguidos viram um trecho (as bordas e as camadas somadas).
  const all = times.map((t) => ({ t, on: false }));
  const flagged = new Set(empty.map((x) => x.t));
  for (const s of all) s.on = flagged.has(s.t);
  for (const [a, b] of runs(all, step, 0, end)) {
    const inside = empty.filter((x) => x.t >= a - 1e-9 && x.t <= b + 1e-9);
    const edges = new Set<BorderEdge>();
    const ids = new Set<string>();
    for (const x of inside) {
      for (const e of x.edges) edges.add(e);
      for (const id of x.ids) ids.add(id);
    }
    out.borders.push({ start: a, end: b, edges: (['top', 'bottom', 'left', 'right'] as BorderEdge[]).filter((e) => edges.has(e)), clipIds: [...ids].slice(0, 6) });
  }
  return out;
}

/** Amostras seguidas ligadas viram trechos [início, fim], meio passo para cada lado, dentro de [lo, hi]. */
function runs(samples: { t: number; on: boolean }[], step: number, lo: number, hi: number): [number, number][] {
  const out: [number, number][] = [];
  let first: number | null = null;
  let last = 0;
  const close = () => {
    if (first !== null) out.push([r2(Math.max(lo, first - step / 2)), r2(Math.min(hi, last + step / 2))]);
    first = null;
  };
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    // Um buraco maior que o passo (amostras de clipes curtos) separa os trechos.
    if (s.on && first !== null && s.t - last > step * 1.5) close();
    if (s.on) {
      if (first === null) first = s.t;
      last = s.t;
    } else close();
  }
  close();
  return out;
}

const fmt = (n: number) => String(r2(n)).replace('.', ',');

/** Nome curto de uma borda (ou várias) para as mensagens. */
export function edgesText(edges: BorderEdge[]): string {
  const names = edges.map((e) => EDGE_NAME[e]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : (names[0] ?? '');
}

/** Os vídeos escondidos por meio segundo ou mais (uma imagem que pisca por cima não conta): a faixa listrada do clipe. */
export function noticeableCovered(r: CoverageReport): CoveredVideo[] {
  return r.covered.filter((c) => c.fraction >= COVERED_WHOLE || c.ranges.reduce((a, [x, y]) => a + (y - x), 0) >= 0.5 - 1e-9);
}

/** Os vídeos escondidos quase o tempo todo (o aviso forte). */
export function wholeCovered(r: CoverageReport): CoveredVideo[] {
  return r.covered.filter((c) => c.fraction >= COVERED_WHOLE);
}

/** Avisos curtos para o get_context: o que a IA precisa saber antes de mexer (no máximo 4 de cada). */
export function coverageWarnings(p: Project, opts: CoverageOptions = {}): Record<string, unknown>[] {
  const r = coverageReport(p, opts);
  const out: Record<string, unknown>[] = [];
  for (const c of wholeCovered(r).slice(0, 4))
    out.push({
      kind: 'videoCoberto',
      clipId: c.clipId,
      by: c.by,
      ranges: c.ranges.slice(0, 3),
      fix: `O vídeo fica atrás de ${c.by.join(', ') || 'imagens e formas'} (a faixa Vídeo é desenhada por baixo da Gráficos). Para ele aparecer: updateClip "${c.clipId}" set {"front":true} (na frente das imagens; recorte com setMask se precisar), ou abra um buraco na imagem de cima.`,
    });
  for (const b of r.borders.slice(0, 4))
    out.push({
      kind: 'bordaPreta',
      start: b.start,
      end: b.end,
      edges: b.edges,
      clipIds: b.clipIds,
      fix: borderFix(p, b),
    });
  const lost = forgottenLayers(p);
  if (lost.length)
    out.push({
      kind: 'camadasInvisiveis',
      count: lost.length,
      clipIds: lost.slice(0, 20).map((c) => c.id),
      fix: 'Camadas com Opacidade fixa em 0 que nada usa: pesam e nunca aparecem. As que você mesmo criou e não usa mais, tire com removeClip. As outras são da pessoa: avise e só tire se ela pedir (na aba Camadas ela apaga todas num clique).',
    });
  return out;
}

/** Como consertar uma faixa preta na borda, conforme as camadas do fundo. */
export function borderFix(p: Project, b: EmptyBorder): string {
  const clips = b.clipIds.map((id) => p.clips.find((c) => c.id === id)).filter(Boolean) as VisualClip[];
  const tips: string[] = [];
  const images = clips.filter((c): c is ImageClip => c.kind === 'image' && c.fit !== 'fill');
  if (images.length) tips.push(`imagem preenchendo o quadro: ${images.map((c) => `updateClip "${c.id}" set {"fit":"fill"}`).join('; ')}`);
  if (clips.some(in3D)) tips.push('no 3D, a câmera que anda ou gira mostra além da camada: aumente o scale das camadas do fundo (ou ponha-as mais longe, com scale maior) até cobrir o quadro no movimento todo');
  else {
    tips.push('aumente o scale da camada do fundo (ou tire o zoom para fora e o movimento que a afasta da borda)');
    const least = clips.flatMap((c) => {
      const z = (c.kind === 'video' || c.kind === 'image') && zoomLimit(p, c, Math.min(c.start + c.duration, Math.max(c.start, (b.start + b.end) / 2)));
      return z ? [`"${c.id}" cobre a tela com scale ${z.least} ou mais${z.why === 'faixa' ? ' (o arquivo já tem faixa preta gravada, descontada aqui)' : ''}`] : [];
    });
    if (least.length) tips.push(least.join('; '));
  }
  tips.push('ou ponha atrás um fundo que cubra o quadro todo (forma retangular do tamanho do quadro, ou o mesmo vídeo desfocado)');
  return `${tips.join('; ')}. Se a faixa preta for de propósito, ignore.`;
}

/** Problemas da conferência da edição (review_edit) que saem da cobertura: vídeo coberto e borda preta. */
export interface CoverageIssue {
  kind: 'coberto' | 'borda';
  start: number;
  end: number;
  message: string;
  fix: string;
  clipIds: string[];
}

export function coverageIssues(p: Project, opts: CoverageOptions = {}): CoverageIssue[] {
  const r = coverageReport(p, opts);
  const out: CoverageIssue[] = [];
  for (const c of wholeCovered(r).slice(0, 4)) {
    const clip = p.clips.find((x) => x.id === c.clipId) as VideoClip | undefined;
    if (!clip) continue;
    const name = clip.name ? `“${clip.name}”` : `"${clip.id}"`;
    const by = c.by.length ? c.by.map((id) => `"${id}"`).join(', ') : 'imagens e formas';
    out.push({
      kind: 'coberto',
      start: r2(clip.start),
      end: r2(clip.start + clip.duration),
      clipIds: [clip.id, ...c.by],
      message: `O vídeo ${name} não aparece: ${Math.round(c.fraction * 100)}% do tempo ele fica inteiro atrás de ${by} (a faixa Vídeo é desenhada por baixo da faixa Gráficos).`,
      fix: `Ponha o vídeo na frente das imagens: {"op":"updateClip","clipId":"${clip.id}","set":{"front":true}} (e setMask nele, se ele deve aparecer só dentro de uma área, como a tela de uma TV). Ou deixe a imagem de cima com um buraco transparente onde o vídeo deve aparecer.`,
    });
  }
  for (const b of r.borders.slice(0, 4))
    out.push({
      kind: 'borda',
      start: b.start,
      end: b.end,
      clipIds: b.clipIds,
      message: `De ${fmt(b.start)} a ${fmt(b.end)} s sobra uma faixa preta na borda (${edgesText(b.edges)}): o fundo não cobre o quadro inteiro.`,
      fix: borderFix(p, b),
    });
  return out;
}
