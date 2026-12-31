// Brilho de metal: uma faixa de luz que atravessa uma área na diagonal, como o sol passando num metal polido. A área é
// a camada inteira (uma logo em PNG, um título, um vídeo inteiro) ou só uma cor dela (Selecionar por cor: a face rosa
// da logo, sem o céu atrás). A faixa tem um miolo forte, um brilho largo em volta e, opcional, um risco fino logo atrás
// (o segundo reflexo). "Seguir a textura" faz a luz pegar mais no que é claro e menos no que é escuro dentro da área,
// e "Relevo" escurece os detalhes escuros enquanto a luz passa: as palmeiras desenhadas na logo parecem gravadas no
// metal.
//
// A faixa anda sozinha no trecho do efeito: entra antes da ponta da área e sai depois da outra, no sentido escolhido,
// com uma acelerada suave, e aparece e some aos poucos nas pontas do trecho (o primeiro e o último quadro saem iguais
// ao original). A conta é pura (sem DOM) e roda nos pixels do quadro: a prévia, os prints e a exportação desenham igual.

import { type ColorKey, blurFloat, colorKeyErrors, hexRgb, mergeColorKey, normalizeColorKey, selectByColor } from './colorKey';

/** Onde a luz passa: na camada toda (o que ela tem de imagem) ou só na cor escolhida. */
export type ShineArea = 'all' | 'key';
export const SHINE_AREAS: ShineArea[] = ['all', 'key'];
export const SHINE_AREA_LABEL: Record<ShineArea, string> = { all: 'Tudo', key: 'Por cor' };

/** O que a pessoa (ou a IA) muda no brilho. Sem um campo, vale o do modelo. */
export interface ShineSettings {
  area?: ShineArea;
  /** Com área "key": a escolha por cor (src/core/colorKey.ts). */
  key?: ColorKey;
  /** Inclinação da faixa em graus (−80 a 80; 0 = deitada; positivo = "\", descendo para a direita). */
  angle?: number;
  /** A faixa anda de baixo para cima (sem: de cima para baixo). */
  reverse?: boolean;
  /** Largura do miolo da faixa (px do projeto). */
  width?: number;
  /** Brilho largo em volta (0 a 100) e a largura dele (px). */
  halo?: number;
  haloWidth?: number;
  /** Risco fino atrás da faixa (0 a 100; 0 = sem risco), a distância (px) e a largura dele (px). */
  streak?: number;
  streakGap?: number;
  streakWidth?: number;
  /** Seguir a textura (0 a 100): a luz pega no claro e foge do escuro de dentro da área. */
  texture?: number;
  /** Relevo (0 a 100): os detalhes escuros ficam mais escuros enquanto a luz passa. */
  relief?: number;
  /** Cor da luz (#rrggbb). */
  color?: string;
  /** Quanto a luz leva para aparecer e para sumir nas pontas do trecho (s). */
  fadeIn?: number;
  fadeOut?: number;
}

/** Os números de um brilho, já com o modelo (tudo preenchido). */
export interface ShineResolved {
  area: ShineArea;
  key: ColorKey | null;
  angle: number;
  reverse: boolean;
  width: number;
  halo: number;
  haloWidth: number;
  streak: number;
  streakGap: number;
  streakWidth: number;
  texture: number;
  relief: number;
  color: string;
  fadeIn: number;
  fadeOut: number;
}

export const SHINE_LIMITS = {
  angle: [-80, 80],
  width: [4, 1500],
  halo: [0, 100],
  haloWidth: [10, 3000],
  streak: [0, 100],
  streakGap: [0, 1500],
  streakWidth: [1, 300],
  texture: [0, 100],
  relief: [0, 100],
  fadeIn: [0, 5],
  fadeOut: [0, 5],
} as const;
type NumKey = keyof typeof SHINE_LIMITS;
export const SHINE_NUM_KEYS = Object.keys(SHINE_LIMITS) as NumKey[];

/** O padrão de tudo (o Brilho de metal: a receita que ficou bonita na logo do GTA VI, já 20% mais fina). */
export const SHINE_BASE: ShineResolved = {
  area: 'all',
  key: null,
  angle: 28,
  reverse: false,
  width: 80,
  halo: 30,
  haloWidth: 350,
  streak: 85,
  streakGap: 95,
  streakWidth: 20,
  texture: 100,
  relief: 55,
  color: '#ffffff',
  fadeIn: 0.08,
  fadeOut: 0.1,
};

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** O brilho lido do disco (ou pedido): só os campos que valem, nos limites. */
export function normalizeShine(raw: unknown): ShineSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const out: ShineSettings = {};
  if (o.area === 'all' || o.area === 'key') out.area = o.area;
  const key = o.key !== undefined ? normalizeColorKey(o.key) : null;
  if (key) out.key = key;
  for (const k of SHINE_NUM_KEYS) {
    const v = o[k];
    if (!fin(v)) continue;
    const [lo, hi] = SHINE_LIMITS[k];
    out[k] = Math.round(clamp(v, lo, hi) * 1000) / 1000;
  }
  if (typeof o.reverse === 'boolean' && o.reverse) out.reverse = true;
  if (typeof o.color === 'string' && hexRgb(o.color)) out.color = o.color.toLowerCase().startsWith('#') ? o.color.toLowerCase() : `#${o.color.toLowerCase()}`;
  return Object.keys(out).length ? out : undefined;
}

/**
 * Os erros de um brilho pedido numa operação. `hasKey`: já existe uma escolha por cor (a mudança em `key` pode vir só
 * com a tolerância). Num campo, null volta ao valor do modelo.
 */
export function shineErrors(raw: unknown, name = 'shine', hasKey = false): string[] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== 'object' || Array.isArray(raw)) return [`${name} deve ser um objeto.`];
  const all = raw as Record<string, unknown>;
  const o = Object.fromEntries(Object.entries(all).filter(([k, v]) => v !== null || !['area', 'key', 'reverse', 'color', ...SHINE_NUM_KEYS].includes(k)));
  const out: string[] = [];
  if (o.key !== undefined) out.push(...colorKeyErrors(o.key, `${name}.key`, hasKey));
  else if (o.area === 'key' && !hasKey) out.push(`${name}.area "key" precisa da escolha por cor em ${name}.key (ex.: {"colors":["#f566c1","#f7b25d"]}).`);
  const known = ['area', 'key', 'reverse', 'color', ...SHINE_NUM_KEYS];
  for (const k of Object.keys(o)) if (!known.includes(k)) out.push(`${name}.${k} não existe (campos: ${known.join(', ')}).`);
  if (o.area !== undefined && o.area !== 'all' && o.area !== 'key')
    out.push(`${name}.area deve ser "all" (a camada toda) ou "key" (só a cor escolhida em key).`);
  for (const k of SHINE_NUM_KEYS) {
    const v = o[k];
    if (v === undefined) continue;
    const [lo, hi] = SHINE_LIMITS[k];
    if (!fin(v) || v < lo || v > hi) out.push(`${name}.${k} deve ser um número de ${lo} a ${hi}.`);
  }
  if (o.reverse !== undefined && typeof o.reverse !== 'boolean') out.push(`${name}.reverse deve ser true ou false.`);
  if (o.color !== undefined && (typeof o.color !== 'string' || !hexRgb(o.color))) out.push(`${name}.color deve ser uma cor "#rrggbb".`);
  return out;
}

/**
 * O brilho depois de uma mudança: os campos pedidos entram por cima dos de agora (null volta ao do modelo), a escolha
 * por cor muda pelo mergeColorKey e, pedida uma escolha sem dizer a área, a área passa a ser ela. `patch` null: volta
 * tudo ao modelo.
 */
export function mergeShine(cur: ShineSettings | undefined, patch: Record<string, unknown> | null | undefined): ShineSettings | undefined {
  if (patch === null) return undefined;
  if (!patch) return cur ? normalizeShine(cur) : undefined;
  const next: Record<string, unknown> = { ...(cur ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'key') continue;
    if (v === null) delete next[k];
    else next[k] = v;
  }
  if (patch.key === null) delete next.key;
  else if (patch.key !== undefined && typeof patch.key === 'object') {
    next.key = mergeColorKey(cur?.key, patch.key as Record<string, unknown>);
    if (patch.area === undefined) next.area = 'key';
  }
  if (next.area === 'key' && !next.key) delete next.area;
  if (next.reverse === false) delete next.reverse;
  return normalizeShine(next);
}

/** O brilho com tudo preenchido: o padrão, a receita do modelo (`recipe`) e o que foi mudado (`s`). */
export function resolveShine(recipe: Record<string, number> | undefined, s: ShineSettings | undefined): ShineResolved {
  const out: ShineResolved = { ...SHINE_BASE };
  for (const k of SHINE_NUM_KEYS) {
    const v = recipe?.[k];
    if (fin(v)) out[k] = v;
  }
  if (recipe?.reverse) out.reverse = true;
  if (!s) return out;
  for (const k of SHINE_NUM_KEYS) if (fin(s[k])) out[k] = s[k]!;
  if (s.area) out.area = s.area;
  if (s.key) out.key = s.key;
  if (s.reverse !== undefined) out.reverse = s.reverse;
  if (s.color) out.color = s.color;
  return out;
}

/** O brilho num instante: os números, o andamento da faixa (0 = antes de entrar, 1 = depois de sair) e a força. */
export interface ShineLook {
  s: ShineResolved;
  /** Andamento já suavizado (0 a 1). */
  travel: number;
  /** Força neste quadro (0 a 1): a do efeito vezes o aparecer/sumir das pontas. */
  strength: number;
}

/** A acelerada suave do andamento: três quartos em linha reta e um quarto em curva (começa e termina mais devagar). */
export const shineEase = (p: number): number => {
  const u = clamp(p, 0, 1);
  return 0.75 * u + 0.25 * ((1 - Math.cos(Math.PI * u)) / 2);
};

/**
 * O brilho `local` segundos depois do começo do trecho dele, que dura `span` s, com a força `amount` (0 a 1). null:
 * nada aparece (força zero ou fora do trecho).
 */
export function shineAt(s: ShineResolved, amount: number, local: number, span: number): ShineLook | null {
  if (!(span > 0) || local < -1e-9 || local > span + 1e-9) return null;
  const fi = s.fadeIn > 1e-6 ? clamp(local / s.fadeIn, 0, 1) : 1;
  const fo = s.fadeOut > 1e-6 ? clamp((span - local) / s.fadeOut, 0, 1) : 1;
  const strength = clamp(amount, 0, 1) * Math.min(fi, fo);
  if (strength < 1 / 512) return null;
  return { s, travel: shineEase(local / span), strength };
}

/** Uma chave do quadro do brilho (para cache): o mesmo desenho, a mesma chave. */
export const shineLookKey = (l: ShineLook): string => JSON.stringify([l.s, Math.round(l.travel * 1e5), Math.round(l.strength * 1e4)]);

/** A direção em que a faixa anda (o vetor que sai perpendicular a ela), em pixels da tela (y para baixo). */
export function shineNormal(s: Pick<ShineResolved, 'angle' | 'reverse'>): [number, number] {
  const a = (s.angle * Math.PI) / 180;
  const n: [number, number] = [-Math.sin(a), Math.cos(a)];
  return s.reverse ? [-n[0], -n[1]] : n;
}

/** Quanto a faixa dura de cada lado do miolo: a folga antes de entrar e depois de sair (px desta imagem). */
function travelPads(s: ShineResolved, k: number): [number, number] {
  const w = s.width * k;
  const tail = s.streak > 0 ? s.streakGap * k + 1.5 * s.streakWidth * k : 0;
  return [1.1 * w, Math.max(1.7 * w, tail + 0.5 * w)];
}

/** Onde a faixa está e as larguras dela, para uma área que vai de `umin` a `umax` no sentido em que ela anda (px). */
export interface ShineBand {
  center: number;
  /** O desvio de cada parte: o miolo, o brilho em volta e o risco; e a distância do risco. */
  core: number;
  halo: number;
  streak: number;
  gap: number;
}
export function shineBand(look: ShineLook, umin: number, umax: number, k: number): ShineBand {
  const s = look.s;
  const [pre, post] = travelPads(s, k);
  const from = umin - pre;
  return {
    center: from + (umax + post - from) * look.travel,
    core: Math.max(0.5, (s.width * k) / 2.355),
    halo: Math.max(0.5, (s.haloWidth * k) / 2.355),
    streak: Math.max(0.5, (s.streakWidth * k) / 2.355),
    gap: s.streakGap * k,
  };
}
/** Quanto da luz pega numa cor lisa (sem textura para seguir). */
export const plainGain = (s: ShineResolved): number => 1 - s.texture / 100 + (s.texture / 100) * (0.1 + 1.05 * 0.5 * Math.SQRT1_2);

/**
 * A área do brilho numa imagem RGBA (não pré-multiplicada, como a getImageData devolve): quanto de cada pixel conta (0
 * a 1), já com a transparência. `k` = pixels desta imagem por pixel do projeto; `refArea` = o tamanho (em pixels desta
 * imagem) que vale como 100% para tirar os pedaços pequenos (o quadro do projeto, para não mudar quando a camada anda).
 */
export function shineArea(rgba: Uint8ClampedArray, w: number, h: number, s: ShineResolved, k: number, refArea?: number, out?: Float32Array): Float32Array {
  const n = w * h;
  const a = s.area === 'key' && s.key ? selectByColor(rgba, w, h, s.key, k, out, refArea) : out && out.length >= n ? out : new Float32Array(n);
  if (s.area === 'key' && s.key) {
    for (let i = 0, o = 3; i < n; i++, o += 4) if (a[i]) a[i] *= rgba[o] / 255;
  } else for (let i = 0, o = 3; i < n; i++, o += 4) a[i] = rgba[o] / 255;
  return a;
}

/** Rascunhos (reaproveitados entre quadros). */
let bufs: { n: number; lum: Float32Array; blur: Float32Array; tmp: Float32Array } | null = null;
function floats(n: number) {
  if (!bufs || bufs.n < n) bufs = { n, lum: new Float32Array(n), blur: new Float32Array(n), tmp: new Float32Array(n) };
  return bufs;
}

/**
 * Pinta o brilho `look` na imagem RGBA `rgba` (`w`×`h`, não pré-multiplicada), no lugar, só dentro da área `area`
 * (quanto de cada pixel conta, de shineArea). `k` = pixels desta imagem por pixel do projeto (as larguras são do
 * projeto). Devolve false quando a faixa não tocou na área (nada mudou).
 */
export function paintShine(rgba: Uint8ClampedArray, w: number, h: number, look: ShineLook, area: Float32Array, k: number): boolean {
  const s = look.s;
  const [nx, ny] = shineNormal(s);
  // As pontas da área no sentido em que a faixa anda (e a caixa dela, onde a conta precisa rodar).
  // As pontas contam onde a área é pelo menos metade da mais forte (uma camada com 40% de opacidade também brilha).
  let top = 0;
  for (let i = 0, n = w * h; i < n; i++) if (area[i] > top) top = area[i];
  if (top <= 0) return false;
  const half = top / 2;
  let umin = Infinity;
  let umax = -Infinity;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const a = area[i];
      if (a <= 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (a < half) continue;
      const u = x * nx + y * ny;
      if (u < umin) umin = u;
      if (u > umax) umax = u;
    }
  }
  if (x1 < 0 || umin === Infinity) return false;
  const { center, core: sc, halo: sh, streak: ss, gap } = shineBand(look, umin, umax, k);
  const halo = s.halo / 100;
  const streak = s.streak / 100;
  const ic = -1 / (2 * sc * sc);
  const ih = -1 / (2 * sh * sh);
  const is = -1 / (2 * ss * ss);
  // Até onde a faixa chega (além disso ela some): o maior alcance das três partes.
  const reach = Math.max(3.2 * sc, halo > 0 ? 3.2 * sh : 0, streak > 0 ? gap + 3.2 * ss : 0);
  const str = look.strength;
  const tex = s.texture / 100;
  const rel = s.relief / 100;
  const rgb = hexRgb(s.color) ?? [255, 255, 255];
  const cr = rgb[0] / 255;
  const cg = rgb[1] / 255;
  const cb = rgb[2] / 255;
  // A conta de textura e relevo precisa da luz da imagem e dela desfocada, na caixa da área com folga.
  const needL = tex > 0 || rel > 0;
  const sigmaL = 18 * k;
  const pad = needL ? Math.ceil(sigmaL * 2) : 0;
  const bx0 = Math.max(0, x0 - pad);
  const by0 = Math.max(0, y0 - pad);
  const bx1 = Math.min(w - 1, x1 + pad);
  const by1 = Math.min(h - 1, y1 + pad);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  let lum: Float32Array | null = null;
  let blur: Float32Array | null = null;
  if (needL) {
    const f = floats(bw * bh);
    lum = f.lum.subarray(0, bw * bh);
    blur = f.blur.subarray(0, bw * bh);
    for (let y = 0, j = 0; y < bh; y++) {
      for (let x = 0, o = ((by0 + y) * w + bx0) * 4; x < bw; x++, j++, o += 4) lum[j] = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
    }
    blur.set(lum);
    blurFloat(blur, bw, bh, sigmaL, f.tmp.subarray(0, bw * bh));
  }
  let touched = false;
  for (let y = y0; y <= y1; y++) {
    const uy = y * ny - center;
    for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
      const a = area[i];
      if (a <= 0) continue;
      const v = x * nx + uy;
      if (v > reach || v < -reach) continue;
      let band = Math.exp(v * v * ic);
      if (halo > 0) band += halo * Math.exp(v * v * ih);
      if (streak > 0) {
        const d = v + gap;
        band += streak * Math.exp(d * d * is);
      }
      if (band > 1) band = 1;
      const b = band * a * str;
      if (b < 1 / 512) continue;
      touched = true;
      const o = i * 4;
      let gain = 1;
      let dark = 0;
      if (lum && blur) {
        const j = (y - by0) * bw + (x - bx0);
        const L = lum[j];
        const Lb = blur[j];
        if (tex > 0) {
          let d = (L - Lb) * 7 + 0.5;
          d = d < 0 ? 0 : d > 1 ? 1 : d;
          gain = 1 - tex + tex * (0.1 + 1.05 * d * Math.sqrt(d));
        }
        if (rel > 0) {
          let e = (Lb - L) * 6;
          e = e < 0 ? 0 : e > 1 ? 1 : e;
          dark = rel * e * b;
        }
      }
      let refl = b * gain;
      if (refl > 1) refl = 1;
      const keep = 1 - dark;
      const r = rgba[o] / 255;
      const g = rgba[o + 1] / 255;
      const bl = rgba[o + 2] / 255;
      rgba[o] = (r + (1 - r) * refl * cr) * keep * 255;
      rgba[o + 1] = (g + (1 - g) * refl * cg) * keep * 255;
      rgba[o + 2] = (bl + (1 - bl) * refl * cb) * keep * 255;
    }
  }
  return touched;
}
