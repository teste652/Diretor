// Rastreio (tracking) de um objeto do vídeo: a pessoa marca uma região num quadro e o editor acha a mesma região
// nos quadros seguintes (e nos anteriores). O resultado vira pontos de animação comuns, editáveis: a máscara seguindo
// o objeto, ou um texto, imagem ou forma andando junto com ele.
//
// O rastreio é por correlação normalizada (NCC) do pedaço marcado, em dois níveis: primeiro numa versão reduzida
// (rápida, com uma janela de busca larga em volta de onde o objeto deveria estar, pela velocidade dele), depois no
// tamanho da análise, perto do achado, com uma parábola no pico para o meio pixel. O modelo do pedaço se atualiza
// devagar quando o achado é bom (luz e forma mudam aos poucos) e volta ao original quando o atual se perde.
//
// Puro (sem DOM nem disco): o processo principal decodifica os quadros em cinza e chama o rastreador; a interface e
// o Claude só convertem o caminho em operações.

import { type Clip, type MediaItem, type Project, type VideoClip, findClip, newId } from './model';
import { evalProp, propDef } from './properties';
import type { Op } from './operations';
import { round } from './time';
import { sourceEnd, speedOf, toSource, toTimeline } from './speed';

/** Um quadro em tons de cinza (um byte por pixel). */
export interface Gray {
  w: number;
  h: number;
  data: Uint8Array;
}

/** Região rastreada: o centro e o tamanho, em pixels do quadro analisado. */
export interface TrackRegion {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/** Um ponto do caminho: o tempo no arquivo (s), o centro em frações do quadro (0 a 1) e a confiança (0 a 1). */
export interface TrackSample {
  t: number;
  x: number;
  y: number;
  score: number;
}

/** Abaixo disto, o achado não é o objeto (ele saiu, ficou coberto ou mudou demais). */
export const LOST_SCORE = 0.45;
/** Quadros seguidos sem achar o objeto até desistir. */
export const MAX_LOST = 8;

/** Lado do pedaço no nível reduzido (o rastreio grosso trabalha com no máximo isso). */
const COARSE_SIDE = 28;
/** Pontos do pedaço usados no nível cheio (amostrados em grade). */
const FINE_SAMPLES = 2304;

/**
 * Reduz o quadro `f` vezes: cada pixel reduzido é a média de um bloco 2f×2f centrado na casa dele (a casa X cobre os
 * pixels X·f a X·f + f − 1). O bloco maior que a casa apaga o desenho fino que, reduzido, viraria outro desenho.
 */
export function downsample(g: Gray, f: number): Gray {
  if (f <= 1) return g;
  const w = Math.max(1, Math.floor(g.w / f));
  const h = Math.max(1, Math.floor(g.h / f));
  // Somas por linha de uma janela de 2f colunas (com borda repetida), depois por coluna.
  const half = f / 2;
  const rows = new Float32Array(w * g.h);
  for (let y = 0; y < g.h; y++) {
    const row = y * g.w;
    for (let x = 0; x < w; x++) {
      const a = Math.round(x * f - half);
      let s = 0;
      for (let i = 0; i < 2 * f; i++) s += g.data[row + Math.min(g.w - 1, Math.max(0, a + i))];
      rows[y * w + x] = s;
    }
  }
  const out = new Uint8Array(w * h);
  const area = 4 * f * f;
  for (let y = 0; y < h; y++) {
    const a = Math.round(y * f - half);
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let j = 0; j < 2 * f; j++) s += rows[Math.min(g.h - 1, Math.max(0, a + j)) * w + x];
      out[y * w + x] = Math.round(s / area);
    }
  }
  return { w, h, data: out };
}

/**
 * Um pedaço do quadro amostrado em pixels inteiros em volta de uma âncora: as posições (a partir da âncora), os valores
 * já sem a média e quanto o ponto pedido fica da âncora (`ox`, `oy`, menos de meio pixel). Amostrar em pixels inteiros
 * (e não com fração) mantém nítido um desenho fino, que a mistura de vizinhos apagaria.
 */
interface Patch {
  dx: Int16Array;
  dy: Int16Array;
  v: Float32Array;
  /** Raiz da soma dos quadrados de `v` (0: pedaço liso, sem nada para achar). */
  norm: number;
  ox: number;
  oy: number;
}

/** Amostra o pedaço w×h em volta do ponto (cx, cy), num passo que dá no máximo `max` pontos. */
function samplePatch(g: Gray, cx: number, cy: number, w: number, h: number, max: number): Patch {
  const step = Math.max(1, Math.ceil(Math.sqrt((w * h) / max)));
  const hw = Math.floor(w / 2);
  const hh = Math.floor(h / 2);
  const xs: number[] = [];
  const ys: number[] = [];
  const vs: number[] = [];
  const ax = Math.round(cx);
  const ay = Math.round(cy);
  for (let j = -hh; j <= hh; j += step)
    for (let i = -hw; i <= hw; i += step) {
      const x = ax + i;
      const y = ay + j;
      if (x < 0 || y < 0 || x >= g.w || y >= g.h) continue;
      xs.push(i);
      ys.push(j);
      vs.push(g.data[y * g.w + x]);
    }
  const mean = vs.reduce((a, b) => a + b, 0) / Math.max(1, vs.length);
  const v = new Float32Array(vs.length);
  let ss = 0;
  for (let k = 0; k < vs.length; k++) {
    v[k] = vs[k] - mean;
    ss += v[k] * v[k];
  }
  return { dx: Int16Array.from(xs), dy: Int16Array.from(ys), v, norm: Math.sqrt(ss), ox: cx - ax, oy: cy - ay };
}

/** Correlação normalizada do pedaço com o quadro, com a âncora em (x, y) inteiro. Fora do quadro: −1. */
function ncc(g: Gray, p: Patch, x: number, y: number): number {
  const n = p.v.length;
  if (!n || p.norm < 1e-6) return -1;
  let si = 0;
  let sii = 0;
  let sit = 0;
  const W = g.w;
  const H = g.h;
  const d = g.data;
  for (let k = 0; k < n; k++) {
    const px = x + p.dx[k];
    const py = y + p.dy[k];
    if (px < 0 || py < 0 || px >= W || py >= H) return -1;
    const I = d[py * W + px];
    si += I;
    sii += I * I;
    sit += I * p.v[k];
  }
  const varI = sii - (si * si) / n;
  if (varI < 1e-6) return 0;
  // Σ (I − Ī)(T − T̄) = Σ I·(T − T̄), porque Σ (T − T̄) = 0.
  return sit / (Math.sqrt(varI) * p.norm);
}

/**
 * Os `n` melhores picos (máximos locais) da âncora numa janela de raio `r` em volta de (x0, y0), em passo inteiro,
 * do melhor para o pior.
 */
function peaks(g: Gray, p: Patch, x0: number, y0: number, r: number, n: number): { x: number; y: number; score: number }[] {
  const cx = Math.round(x0);
  const cy = Math.round(y0);
  const side = 2 * r + 1;
  const map = new Float32Array(side * side);
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) map[j * side + i] = ncc(g, p, cx - r + i, cy - r + j);
  const out: { x: number; y: number; score: number }[] = [];
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const v = map[j * side + i];
      if (v <= -1) continue;
      let top = true;
      for (let b = -1; b <= 1 && top; b++)
        for (let a = -1; a <= 1; a++) {
          if (!a && !b) continue;
          const ii = i + a;
          const jj = j + b;
          if (ii < 0 || jj < 0 || ii >= side || jj >= side) continue;
          if (map[jj * side + ii] > v) {
            top = false;
            break;
          }
        }
      if (top) out.push({ x: cx - r + i, y: cy - r + j, score: v });
    }
  return out.sort((a, b) => b.score - a.score).slice(0, n);
}

/**
 * O ponto pedido do pedaço mais parecido numa janela de raio `r` em volta de (x0, y0) (também um ponto pedido), com a
 * fração de pixel do pico (uma parábola em cada eixo).
 */
function search(g: Gray, p: Patch, x0: number, y0: number, r: number): { x: number; y: number; score: number } {
  const top = peaks(g, p, x0 - p.ox, y0 - p.oy, r, 1)[0];
  if (!top) return { x: x0, y: y0, score: -1 };
  const { x: bx, y: by, score: best } = top;
  const sub = (a: number, b: number, c: number) => {
    const den = a - 2 * b + c;
    return Math.abs(den) < 1e-9 ? 0 : Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den));
  };
  const fx = sub(ncc(g, p, bx - 1, by), best, ncc(g, p, bx + 1, by));
  const fy = sub(ncc(g, p, bx, by - 1), best, ncc(g, p, bx, by + 1));
  return { x: bx + fx + p.ox, y: by + fy + p.oy, score: best };
}

/** Os dois níveis de um modelo do objeto: o reduzido (busca larga) e o cheio (o lugar exato). */
interface Model {
  coarse: Patch;
  fine: Patch;
}

/** O original acha o objeto bem o bastante para corrigir o escorregão do modelo recente. */
const ORIGINAL_OK = 0.7;

/**
 * O rastreador de uma região. O construtor recebe o primeiro quadro e a região nele; `next`, cada quadro seguinte
 * (na ordem em que o tempo anda, para frente ou para trás), e devolve onde a região está.
 *
 * Dois modelos: o recente (o pedaço do último quadro bom, que acompanha a luz e a forma mudando) acha o objeto; o
 * original (o pedaço marcado) corrige, perto dali, o escorregão que o recente acumularia quadro a quadro.
 */
export class RegionTracker {
  private region: TrackRegion;
  private f: number;
  private orig: Model;
  private recent: Model;
  private vx = 0;
  private vy = 0;
  lost = 0;

  constructor(first: Gray, region: TrackRegion) {
    const w = Math.max(4, Math.min(first.w, region.w));
    const h = Math.max(4, Math.min(first.h, region.h));
    this.region = { cx: region.cx, cy: region.cy, w, h };
    this.f = Math.max(1, Math.ceil(Math.max(w, h) / COARSE_SIDE));
    this.orig = this.model(first, region.cx, region.cy);
    this.recent = this.orig;
  }

  /** O pedaço não tem textura (parede lisa, céu): não dá para rastrear. */
  get flat(): boolean {
    return this.orig.fine.norm / Math.sqrt(Math.max(1, this.orig.fine.v.length)) < 2;
  }

  /** Do quadro cheio para o reduzido (o pixel reduzido X cobre os pixels X·f a X·f + f − 1) e de volta. */
  private toCoarse(v: number): number {
    return (v - (this.f - 1) / 2) / this.f;
  }
  private fromCoarse(v: number): number {
    return v * this.f + (this.f - 1) / 2;
  }

  private model(g: Gray, cx: number, cy: number, small = downsample(g, this.f)): Model {
    const f = this.f;
    return {
      coarse: samplePatch(small, this.toCoarse(cx), this.toCoarse(cy), this.region.w / f, this.region.h / f, COARSE_SIDE * COARSE_SIDE),
      fine: samplePatch(g, cx, cy, this.region.w, this.region.h, FINE_SAMPLES),
    };
  }

  /** Acha o modelo `m` perto de onde o objeto deveria estar (pela velocidade). */
  private find(g: Gray, small: Gray, m: Model): { x: number; y: number; score: number } {
    const f = this.f;
    const px = this.region.cx + this.vx;
    const py = this.region.cy + this.vy;
    if (f === 1) return search(g, m.fine, px, py, Math.max(4, Math.ceil(0.7 * Math.max(this.region.w, this.region.h))));
    // Janela larga no nível reduzido: o objeto pode andar até ~70% do tamanho dele por quadro (mais a velocidade).
    const rc = Math.max(4, Math.ceil((0.7 * Math.max(this.region.w, this.region.h)) / f));
    const c = m.coarse;
    // Um objeto não pula: entre picos parecidos, vale o mais perto de onde ele deveria estar.
    const span = rc * f;
    const near = (r: { x: number; y: number; score: number }) => r.score - 0.15 * ((r.x - px) ** 2 + (r.y - py) ** 2) / (span * span);
    const cands = peaks(small, c, this.toCoarse(px) - c.ox, this.toCoarse(py) - c.oy, rc, Infinity)
      .map((k) => ({ x: this.fromCoarse(k.x + c.ox), y: this.fromCoarse(k.y + c.oy), score: k.score }))
      .sort((a, b) => near(b) - near(a))
      .slice(0, 4);
    // E onde a velocidade diz que ele está (um desenho fino demais pode sumir no nível reduzido).
    cands.push({ x: px, y: py, score: 0 });
    // Os melhores picos grossos (um desenho que se repete engana o nível reduzido), cada um refinado no cheio.
    let best = { x: px, y: py, score: -2 };
    for (const k of cands) {
      const r = search(g, m.fine, k.x, k.y, Math.max(2, f));
      if (best.score < -1 || near(r) > near(best)) best = r;
    }
    return best;
  }

  next(g: Gray): { cx: number; cy: number; score: number } {
    const small = this.f > 1 ? downsample(g, this.f) : g;
    let r = this.find(g, small, this.recent);
    // O original, bem perto: sem escorregão acumulado (quando ainda reconhece o objeto).
    if (this.recent !== this.orig) {
      const o = search(g, this.orig.fine, r.x, r.y, 2);
      if (o.score >= ORIGINAL_OK || o.score > r.score) r = o;
      else if (r.score < 0.6) {
        // O recente se perdeu: procura o original na janela larga.
        const w = this.find(g, small, this.orig);
        if (w.score > r.score) r = w;
      }
    }
    if (r.score < LOST_SCORE) {
      this.lost++;
      // Perdido: fica no último lugar bom (e para de andar).
      this.vx = 0;
      this.vy = 0;
      return { cx: this.region.cx, cy: this.region.cy, score: Math.max(0, r.score) };
    }
    this.lost = 0;
    this.vx = 0.6 * (r.x - this.region.cx) + 0.4 * this.vx;
    this.vy = 0.6 * (r.y - this.region.cy) + 0.4 * this.vy;
    this.region.cx = r.x;
    this.region.cy = r.y;
    this.recent = this.model(g, r.x, r.y, small);
    return { cx: r.x, cy: r.y, score: r.score };
  }
}

// ---------- do caminho para pontos de animação ----------

/**
 * Douglas–Peucker no tempo: fica com os pontos que a reta entre os vizinhos guardados não acompanha a menos de
 * `tol` (na mesma unidade de x e y). O primeiro e o último ficam sempre.
 */
export function reducePath<T extends { t: number; x: number; y: number }>(pts: T[], tol: number): T[] {
  if (pts.length <= 2) return [...pts];
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = pts[a];
    const B = pts[b];
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const u = B.t === A.t ? 0 : (pts[i].t - A.t) / (B.t - A.t);
      const d = Math.hypot(pts[i].x - (A.x + (B.x - A.x) * u), pts[i].y - (A.y + (B.y - A.y) * u));
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tol && at > 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Um rastreio pronto: o vídeo (mídia) em que foi feito, a região de partida e o caminho. */
export interface TrackData {
  id: string;
  mediaId: string;
  /** Tempo do quadro marcado (s, no arquivo) e a região nele (frações do quadro: centro, largura e altura). */
  t0: number;
  region: { x: number; y: number; w: number; h: number };
  /** Caminho em ordem de tempo (s, no arquivo). */
  samples: TrackSample[];
  /** Onde o objeto se perdeu (s, no arquivo), antes e depois do quadro marcado, quando se perdeu. */
  lostBefore?: number;
  lostAfter?: number;
}

/** Rastreios prontos nesta sessão (a interface põe aqui; as operações e o Claude leem daqui). */
export const trackStore = new Map<string, TrackData>();

/** Posição do objeto (frações do quadro) num tempo do arquivo, entre as amostras (null: fora do caminho). */
export function trackAt(tr: TrackData, t: number): { x: number; y: number } | null {
  const s = tr.samples;
  if (!s.length || t < s[0].t - 1e-6 || t > s[s.length - 1].t + 1e-6) return null;
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = s[lo];
  const b = s[hi];
  const u = b.t === a.t ? 0 : Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/** O que segue o objeto: a máscara do próprio vídeo, ou outra camada (título, imagem, forma). */
export type FollowTarget = 'mask' | string;

/** Tolerância da redução (pixels do projeto): abaixo disso, a diferença não aparece. */
export const FOLLOW_TOLERANCE = 1;
/** Meia janela do alisamento (quadros): tira o tremido de fração de pixel do achado, que viraria um ponto por quadro. */
export const SMOOTH_HALF = 3;

/**
 * Alisa o caminho com uma média triangular de até `half` quadros de cada lado (a janela encolhe nas pontas, que
 * ficam onde estão). Uma reta continua exatamente a mesma reta; só o tremido sai.
 */
export function smoothPath<T extends { t: number; x: number; y: number }>(pts: T[], half = SMOOTH_HALF): T[] {
  return pts.map((p, i) => {
    const h = Math.min(half, i, pts.length - 1 - i);
    let sx = 0;
    let sy = 0;
    let sw = 0;
    for (let j = -h; j <= h; j++) {
      const w = h + 1 - Math.abs(j);
      sx += pts[i + j].x * w;
      sy += pts[i + j].y * w;
      sw += w;
    }
    return { ...p, x: sx / sw, y: sy / sw };
  });
}

const valAt = (c: Clip, prop: string, local: number) => evalProp(c.props[prop], local, propDef(prop)?.default ?? 0);

/** Como seguir: `size` (só camada) muda o tamanho junto com o zoom do vídeo; `tolerance` é o erro aceito (px do projeto). */
export interface FollowOptions {
  size?: boolean;
  tolerance?: number;
}
/** Faixa da tolerância (px do projeto): mais alta = menos pontos de animação, mais solto. */
export const FOLLOW_TOLERANCE_MIN = 0.25;
export const FOLLOW_TOLERANCE_MAX = 20;

/**
 * Pontos de animação que fazem `target` seguir o objeto rastreado no vídeo `video`: a máscara do vídeo (maskX e maskY,
 * em % do quadro do vídeo) ou a posição (x e y) de uma camada que aparece junto. A posição de partida é a de agora
 * (onde a pessoa deixou a máscara ou a camada no quadro marcado): ela anda o quanto o objeto anda, somando a posição e
 * o zoom do próprio vídeo naquele instante. Com `size`, a camada também cresce e encolhe com o zoom do vídeo (Grudar
 * na cena). Os pontos substituem a animação que a propriedade tinha e ficam no grupo "rastreio", com a curva linear (o
 * caminho é a curva).
 */
export function followOps(p: Project, video: VideoClip, tr: TrackData, target: FollowTarget, opt: FollowOptions = {}): Op[] {
  const media = p.media.find((m) => m.id === video.mediaId) as MediaItem | undefined;
  if (!media) return [];
  const fps = p.settings.fps;
  const srcStart = video.in;
  const srcEnd = sourceEnd(video);
  const from = Math.max(srcStart, tr.samples[0]?.t ?? srcStart);
  const to = Math.min(srcEnd, tr.samples.at(-1)?.t ?? srcStart);
  if (!(to > from)) return [];
  // O quadro marcado, ou o mais perto dele dentro do pedaço.
  const anchorSrc = Math.min(to, Math.max(from, tr.t0));
  const anchor = trackAt(tr, anchorSrc)!;
  const isMask = target === 'mask';
  const layer = isMask ? video : findClip(p, target);
  if (!layer) return [];
  const fitK = Math.min(p.settings.width / media.width, p.settings.height / media.height);
  // Um ponto por quadro do projeto no trecho, depois reduzido.
  const pts: { t: number; x: number; y: number }[] = [];
  // Um ponto por quadro do projeto: com velocidade, um quadro da tela anda `speed` quadros do arquivo.
  const sp = speedOf(video);
  const n = Math.max(1, Math.ceil(((to - from) * fps) / sp));
  const anchorTimeline = toTimeline(video, anchorSrc);
  const base = isMask
    ? { x: valAt(video, 'maskX', anchorTimeline - video.start), y: valAt(video, 'maskY', anchorTimeline - video.start) }
    : { x: valAt(layer, 'x', anchorTimeline - layer.start), y: valAt(layer, 'y', anchorTimeline - layer.start) };
  // Onde o ponto do objeto aparece no quadro do projeto (com a posição e a escala do vídeo naquele instante).
  const onScreen = (src: number, q: { x: number; y: number }) => {
    const tl = toTimeline(video, src);
    const local = tl - video.start;
    const sc = valAt(video, 'scale', local);
    return {
      x: p.settings.width / 2 + valAt(video, 'x', local) + (q.x - 0.5) * media.width * fitK * sc,
      y: p.settings.height / 2 + valAt(video, 'y', local) + (q.y - 0.5) * media.height * fitK * sc,
    };
  };
  const a0 = onScreen(anchorSrc, anchor);
  const zoomAt = (src: number) => valAt(video, 'scale', toTimeline(video, src) - video.start);
  const zoom0 = Math.max(1e-6, zoomAt(anchorSrc));
  // O tamanho junto: o zoom do vídeo em cada instante, sobre o do quadro marcado (o tamanho de agora vale ali).
  const sizes: { t: number; x: number; y: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const src = Math.min(to, from + (i / fps) * sp);
    const q = trackAt(tr, src);
    if (!q) continue;
    const tl = toTimeline(video, src);
    if (isMask) pts.push({ t: tl - video.start, x: base.x + (q.x - anchor.x) * 100, y: base.y + (q.y - anchor.y) * 100 });
    else {
      if (tl < layer.start - 1e-6 || tl > layer.start + layer.duration + 1e-6) continue;
      const s = onScreen(src, q);
      pts.push({ t: tl - layer.start, x: base.x + s.x - a0.x, y: base.y + s.y - a0.y });
      // Na escala de meia largura do quadro: errar 0,01 no tamanho é errar ~1% da metade do quadro (o pior caso).
      if (opt.size) sizes.push({ t: tl - layer.start, x: (zoomAt(src) / zoom0) * (p.settings.width / 2), y: 0 });
    }
  }
  if (pts.length < 2) return [];
  const tolPx = Math.min(FOLLOW_TOLERANCE_MAX, Math.max(FOLLOW_TOLERANCE_MIN, opt.tolerance ?? FOLLOW_TOLERANCE));
  // Na máscara, a tolerância em % vem de meio pixel no tamanho em que o vídeo aparece.
  const tol = isMask ? (tolPx / Math.max(1, Math.max(media.width, media.height) * fitK)) * 100 : tolPx;
  const kept = reducePath(smoothPath(pts), tol);
  const [px, py] = isMask ? ['maskX', 'maskY'] : ['x', 'y'];
  const ops: Op[] = [
    { op: 'clearKeyframes', clipId: layer.id, prop: px },
    { op: 'clearKeyframes', clipId: layer.id, prop: py },
  ];
  const clampTo = (prop: string, v: number) => {
    const d = propDef(prop)!;
    return Math.min(d.max, Math.max(d.min, Math.round(v * 100) / 100));
  };
  const dur = layer.duration;
  for (const k of kept) {
    const t = Math.min(dur, Math.max(0, round(k.t)));
    // Com id: dentro da macro followTrack os pontos já são primitivas (cada um é um ponto novo).
    ops.push({ op: 'setKeyframe', clipId: layer.id, prop: px, t, v: clampTo(px, k.x), ease: 'linear', group: 'rastreio', keyframeId: newId('kf') });
    ops.push({ op: 'setKeyframe', clipId: layer.id, prop: py, t, v: clampTo(py, k.y), ease: 'linear', group: 'rastreio', keyframeId: newId('kf') });
  }
  // O tamanho só ganha pontos quando o zoom do vídeo muda no trecho (senão a camada fica como está).
  const half = p.settings.width / 2;
  if (!isMask && sizes.length >= 2 && sizes.some((q) => Math.abs(q.x / half - 1) > 0.002)) {
    const s0 = valAt(layer, 'scale', anchorTimeline - layer.start);
    ops.push({ op: 'clearKeyframes', clipId: layer.id, prop: 'scale' });
    for (const k of reducePath(sizes, tolPx)) {
      const t = Math.min(dur, Math.max(0, round(k.t)));
      ops.push({ op: 'setKeyframe', clipId: layer.id, prop: 'scale', t, v: Math.round(s0 * (k.x / half) * 1e4) / 1e4, ease: 'linear', group: 'rastreio', keyframeId: newId('kf') });
    }
  }
  return ops;
}

/**
 * A região do vídeo (frações do quadro do vídeo: centro, largura e altura) que fica embaixo da caixa `box` (px do
 * projeto) no instante `t`, com a posição e o zoom do vídeo. Pequena demais, cresce em volta do meio até `min` (o
 * rastreio precisa de desenho para seguir). null: a caixa não cai no vídeo.
 */
export function regionOnVideo(
  p: Project,
  video: VideoClip,
  box: { x0: number; y0: number; x1: number; y1: number },
  t: number,
  min = 0.06,
): { x: number; y: number; w: number; h: number } | null {
  const media = p.media.find((m) => m.id === video.mediaId) as MediaItem | undefined;
  if (!media || !(media.width > 0) || !(media.height > 0)) return null;
  const local = t - video.start;
  const fit = Math.min(p.settings.width / media.width, p.settings.height / media.height);
  const sc = valAt(video, 'scale', local);
  const w = media.width * fit * sc;
  const h = media.height * fit * sc;
  if (!(w > 0) || !(h > 0)) return null;
  const left = p.settings.width / 2 + valAt(video, 'x', local) - w / 2;
  const top = p.settings.height / 2 + valAt(video, 'y', local) - h / 2;
  const fx = (x: number) => (x - left) / w;
  const fy = (y: number) => (y - top) / h;
  let x0 = Math.max(0, fx(Math.min(box.x0, box.x1)));
  let x1 = Math.min(1, fx(Math.max(box.x0, box.x1)));
  let y0 = Math.max(0, fy(Math.min(box.y0, box.y1)));
  let y1 = Math.min(1, fy(Math.max(box.y0, box.y1)));
  if (x1 <= x0 || y1 <= y0) return null;
  const grow = (a: number, b: number): [number, number] => {
    if (b - a >= min) return [a, b];
    const mid = Math.min(1 - min / 2, Math.max(min / 2, (a + b) / 2));
    return [mid - min / 2, mid + min / 2];
  };
  [x0, x1] = grow(x0, x1);
  [y0, y1] = grow(y0, y1);
  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  return { x: r4((x0 + x1) / 2), y: r4((y0 + y1) / 2), w: r4(x1 - x0), h: r4(y1 - y0) };
}

/** Camadas que podem seguir um objeto do vídeo: título, imagem ou forma planos que aparecem junto com ele. */
/**
 * Onde o objeto rastreado aparece no quadro do projeto no instante `t` da linha do tempo: o centro (px, a partir do
 * canto de cima à esquerda) e o tamanho da região marcada (px). Null fora do caminho.
 */
export function objectOnScreen(p: Project, video: VideoClip, tr: TrackData, t: number): { x: number; y: number; w: number; h: number } | null {
  const media = p.media.find((m) => m.id === video.mediaId) as MediaItem | undefined;
  if (!media) return null;
  const q = trackAt(tr, toSource(video, t));
  if (!q) return null;
  const local = t - video.start;
  const k = Math.min(p.settings.width / media.width, p.settings.height / media.height) * valAt(video, 'scale', local);
  return {
    x: p.settings.width / 2 + valAt(video, 'x', local) + (q.x - 0.5) * media.width * k,
    y: p.settings.height / 2 + valAt(video, 'y', local) + (q.y - 0.5) * media.height * k,
    w: tr.region.w * media.width * k,
    h: tr.region.h * media.height * k,
  };
}

export function followCandidates(p: Project, video: VideoClip): Clip[] {
  const a = video.start;
  const b = video.start + video.duration;
  return p.clips.filter(
    (c) => (c.kind === 'title' || c.kind === 'image' || c.kind === 'shape') && !(c as { threeD?: boolean }).threeD && c.start < b - 1e-6 && c.start + c.duration > a + 1e-6,
  );
}
