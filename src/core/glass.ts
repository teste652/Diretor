// Vidro (liquid glass): uma forma transparente que entorta, desfoca e ilumina o que está atrás dela, como uma peça de
// vidro com a borda arredondada. Aqui ficam os ajustes, os modelos prontos e a conta de onde o vidro está no quadro (o
// desenho é do shader, em src/renderer/glassShader.ts: o mesmo na prévia parada, na tocando e na exportação).
//
// - Os tamanhos (desfoque, borda) são em px da forma: crescem com o Tamanho dela, como o contorno.
// - A cor do vidro é a cor da própria forma (`shape.color`), na medida de `tint`.

export interface GlassSpec {
  /** Quanto o que está atrás desfoca (px da forma; 0 = nítido). */
  blur: number;
  /** Quanto a borda entorta o que está atrás (%; negativo entorta para fora). */
  bend: number;
  /** Largura da borda arredondada, a parte que entorta (px da forma). */
  edge: number;
  /** Lente: 100 = do tamanho normal; 200 = o que está atrás aparece com o dobro do tamanho. */
  zoom: number;
  /** Força da luz na borda (%). */
  shine: number;
  /** De onde vem a luz (graus: 0 = de cima, 90 = da direita). Animado, o reflexo corre pela borda. */
  light: number;
  /** As cores separando na borda, como num prisma (%). */
  rainbow: number;
  /** Quanto da cor da forma entra no vidro (%). */
  tint: number;
  /** Sombra macia embaixo do vidro (%). */
  shadow: number;
}
export type GlassKey = keyof GlassSpec;

export const DEFAULT_GLASS: GlassSpec = { blur: 10, bend: 70, edge: 40, zoom: 100, shine: 80, light: 35, rainbow: 15, tint: 12, shadow: 35 };
export const GLASS_LIMITS: Record<GlassKey, readonly [min: number, max: number]> = {
  blur: [0, 100],
  bend: [-100, 100],
  edge: [1, 400],
  zoom: [50, 400],
  shine: [0, 100],
  light: [-3600, 3600],
  rainbow: [0, 100],
  tint: [0, 100],
  shadow: [0, 100],
};
export const GLASS_KEYS = Object.keys(DEFAULT_GLASS) as GlassKey[];
/** Os que são medidas em px: crescem junto quando a peça ou o quadro mudam de tamanho. */
export const GLASS_PX: readonly GlassKey[] = ['blur', 'edge'];

const r2 = (v: number) => Math.round(v * 100) / 100;

/** O vidro lido do disco ou de uma mudança (por cima de `base`). null: a forma não é de vidro. */
export function normalizeGlass(raw: unknown, base?: GlassSpec): GlassSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = { ...DEFAULT_GLASS, ...base };
  for (const k of GLASS_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = r2(Math.min(GLASS_LIMITS[k][1], Math.max(GLASS_LIMITS[k][0], v)));
  }
  return out;
}

/** O que está errado num `shape.glass` pedido. */
export function glassErrors(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== 'object' || Array.isArray(raw)) return [`shape.glass deve ser um objeto {${GLASS_KEYS.map((k) => `${k}?`).join(', ')}} ou null (deixa de ser vidro).`];
  return Object.entries(raw).flatMap(([k, v]) => {
    const lim = GLASS_LIMITS[k as GlassKey] as readonly [number, number] | undefined;
    if (!lim) return [`shape.glass.${k} não existe (use ${GLASS_KEYS.join(', ')}).`];
    return typeof v === 'number' && Number.isFinite(v) && v >= lim[0] && v <= lim[1] ? [] : [`shape.glass.${k} vai de ${lim[0]} a ${lim[1]}.`];
  });
}

/** O vidro com as medidas vezes `k` (a peça maior, o quadro de outro tamanho). */
export function scaleGlass(g: GlassSpec, k: number): GlassSpec {
  const out = { ...g };
  for (const f of GLASS_PX) out[f] = r2(Math.min(GLASS_LIMITS[f][1], Math.max(GLASS_LIMITS[f][0], g[f] * k)));
  return out;
}

// ---------- modelos ----------

/** Um modelo: a borda e o desfoque são em % do lado menor da forma (o mesmo jeito num botão e num cartão). */
export interface GlassPreset {
  id: string;
  label: string;
  hint: string;
  color: string;
  glass: Omit<GlassSpec, 'light'>;
}
export const GLASS_PRESETS: GlassPreset[] = [
  { id: 'liquido', label: 'Líquido', hint: 'Transparente, com a borda entortando bastante o que está atrás', color: '#ffffff', glass: { blur: 0.3, bend: 100, edge: 34, zoom: 100, shine: 85, rainbow: 16, tint: 3, shadow: 35 } },
  { id: 'fosco', label: 'Fosco', hint: 'O fundo desfocado, bom para pôr texto em cima', color: '#ffffff', glass: { blur: 6, bend: 70, edge: 28, zoom: 100, shine: 85, rainbow: 12, tint: 8, shadow: 35 } },
  { id: 'escuro', label: 'Escuro', hint: 'Vidro fumê: letra branca fica fácil de ler', color: '#0b0f14', glass: { blur: 9, bend: 60, edge: 26, zoom: 100, shine: 75, rainbow: 10, tint: 50, shadow: 45 } },
  { id: 'lupa', label: 'Lupa', hint: 'Aumenta o que está atrás', color: '#ffffff', glass: { blur: 0, bend: 45, edge: 16, zoom: 170, shine: 80, rainbow: 10, tint: 0, shadow: 50 } },
];
export const glassPreset = (id: string): GlassPreset | undefined => GLASS_PRESETS.find((x) => x.id === id);

/** O vidro do modelo no tamanho desta forma (a luz continua a de `light`). */
export function glassFor(preset: GlassPreset, w: number, h: number, light = DEFAULT_GLASS.light): GlassSpec {
  const side = Math.min(w, h) / 100;
  return normalizeGlass({ ...preset.glass, light, blur: preset.glass.blur * side, edge: preset.glass.edge * side })!;
}

// ---------- onde o vidro está no quadro ----------

/** Matriz 3×3 (colunas seguidas, como no GLSL). */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export function invert3(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det) as Mat3;
}
/** O ponto (x, y) da forma no canvas; w ≤ 0: atrás da câmera. */
export function place(m: Mat3, x: number, y: number): { x: number; y: number; w: number } {
  const w = m[2] * x + m[5] * y + m[8];
  return { x: (m[0] * x + m[3] * y + m[6]) / w, y: (m[1] * x + m[4] * y + m[7]) / w, w };
}

type Box = { x: number; y: number; w: number; h: number };

/** O formato de um desenho como distância até a borda (px da forma), num quadradinho de pixels. */
export interface GlassField {
  key: string;
  /** RGBA: a distância em 16 bits (vermelho = parte alta, verde = parte baixa), de −range a +range. */
  data: Uint8Array;
  w: number;
  h: number;
  range: number;
  /** Largura e altura que a imagem cobre, em px da forma (com a folga em volta). */
  spanW: number;
  spanH: number;
}

/** Tudo o que o shader precisa para desenhar um vidro num quadro. As medidas `px` são em pixels do canvas. */
export interface GlassFrame {
  /** Da tela para a forma (px, em volta do meio dela). */
  inv: Mat3;
  shape: 'rect' | 'ellipse' | 'path';
  half: [number, number];
  radius: number;
  field?: GlassField;
  /** Largura da borda que entorta (px da forma). */
  bevel: number;
  bend: number;
  zoom: number;
  shine: number;
  rainbow: number;
  tint: [number, number, number, number];
  opacity: number;
  center: [number, number];
  /** Onde está a luz (px do canvas). */
  light: [number, number];
  /** Desfoque (desvio, px do canvas). */
  sigma: number;
  /** Espessura do fio de luz da borda (px do canvas). */
  rim: number;
  shadow: { power: number; soft: number; y: number };
  /** Máscara da camada no 3D (no plano dela); na camada plana, quem recorta é o desenho comum. */
  mask?: { image: OffscreenCanvas; key: string; cut: boolean };
  /** O pedaço do canvas em que o vidro e a sombra dele aparecem. */
  box: Box;
  /** O pedaço do que está atrás que o vidro usa. */
  from: Box;
}

export interface GlassPlace {
  /** Da forma para o canvas. */
  m: Mat3;
  opacity: number;
  cw: number;
  ch: number;
}

/** Quanto a borda desloca a imagem, em larguras de borda, com Entortar em 100. */
export const BEND_REACH = 1.7;
/** Quanto o vermelho e o azul se afastam do verde com o Arco-íris em 100. */
export const RAINBOW_SPLIT = 0.26;

/** O vidro no quadro `cw`×`ch`. null: não aparece (fora do quadro, de lado para a câmera ou transparente). */
export function glassFrame(g: GlassSpec, sh: { type: 'rect' | 'ellipse' | 'path'; width: number; height: number; radius: number; color: [number, number, number, number]; field?: GlassField }, at: GlassPlace): GlassFrame | null {
  const inv = invert3(at.m);
  const [hw, hh] = [sh.width / 2, sh.height / 2];
  const c = place(at.m, 0, 0);
  if (!inv || at.opacity <= 0 || !(c.w > 0) || !(hw > 0) || !(hh > 0)) return null;
  // Quantos pixels do canvas vale 1 px da forma, no meio dela.
  const [px, py] = [place(at.m, 1, 0), place(at.m, 0, 1)];
  const scale = Math.sqrt(Math.abs((px.x - c.x) * (py.y - c.y) - (px.y - c.y) * (py.x - c.x)));
  if (!(scale > 1e-4)) return null;
  const small = Math.min(hw, hh);
  const bevel = Math.min(g.edge, small);
  const sigma = g.blur * scale;
  const soft = Math.min(70, Math.max(6, small * 0.4)) * scale;
  const drop = soft * 0.45;
  const pad = 2 + (g.shadow > 0 ? soft + drop : 0);
  const corners = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => place(at.m, x, y));
  let [x0, y0, x1, y1] = [0, 0, at.cw, at.ch];
  let [ex, ey] = [at.cw / 2, at.ch / 2];
  // Um canto atrás da câmera: o vidro pode ocupar o quadro todo.
  if (corners.every((q) => q.w > 1e-6)) {
    const [xs, ys] = [corners.map((q) => q.x), corners.map((q) => q.y)];
    [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    [ex, ey] = [Math.max(c.x - x0, x1 - c.x), Math.max(c.y - y0, y1 - c.y)];
  }
  const cut = (a: number, b: number, c2: number, d: number): Box | null => {
    const [l, t, r, b2] = [Math.max(0, Math.floor(a)), Math.max(0, Math.floor(b)), Math.min(at.cw, Math.ceil(c2)), Math.min(at.ch, Math.ceil(d))];
    return r - l < 1 || b2 - t < 1 ? null : { x: l, y: t, w: r - l, h: b2 - t };
  };
  const box = cut(x0 - pad, y0 - pad, x1 + pad, y1 + pad);
  // O que o vidro olha: ele mesmo, mais o desfoque, o que a borda puxa de fora e o que a lente encolhe.
  const zoom = g.zoom / 100;
  const out = 3 * sigma + 2 + (g.bend < 0 ? (-g.bend / 100) * BEND_REACH * bevel * scale * (1 + RAINBOW_SPLIT * (g.rainbow / 100)) : 0);
  const far = Math.max(0, 1 / zoom - 1);
  const from = cut(x0 - out - far * ex, y0 - out - far * ey, x1 + out + far * ex, y1 + out + far * ey);
  if (!box || !from) return null;
  const a = (g.light * Math.PI) / 180;
  // A luz fica um pouco para fora da beirada: o reflexo forte pega um pedaço dela, não o lado inteiro.
  const off = 0.5 * Math.min(ex, ey);
  return {
    inv,
    shape: sh.type,
    half: [hw, hh],
    radius: Math.max(0, Math.min(sh.radius, small)),
    ...(sh.field ? { field: sh.field } : {}),
    bevel,
    bend: g.bend / 100,
    zoom,
    shine: g.shine / 100,
    rainbow: g.rainbow / 100,
    tint: [sh.color[0], sh.color[1], sh.color[2], (g.tint / 100) * sh.color[3]],
    opacity: Math.min(1, at.opacity),
    center: [c.x, c.y],
    light: [c.x + Math.sin(a) * (ex + off), c.y - Math.cos(a) * (ey + off)],
    sigma,
    rim: Math.max(0.9, Math.min(3, Math.max(1.1, small * 0.03)) * scale),
    shadow: { power: g.shadow / 100, soft, y: drop },
    box,
    from,
  };
}

// ---------- distância até a borda de um desenho ----------

/** Distância ao quadrado até o ponto mais perto, numa linha (Felzenszwalb e Huttenlocher). */
function line1d(f: Float64Array, start: number, step: number, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  for (let q = 0; q < n; q++) d[q] = f[start + q * step];
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = 0;
    do {
      const r = v[k];
      s = (d[q] - d[r] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    f[start + q * step] = d[r] + (q - r) * (q - r);
  }
}
const FAR = 1e20;
function edt(f: Float64Array, w: number, h: number): void {
  const n = Math.max(w, h);
  const [d, v, z] = [new Float64Array(n), new Int32Array(n), new Float64Array(n + 1)];
  for (let x = 0; x < w; x++) line1d(f, x, w, h, d, v, z);
  for (let y = 0; y < h; y++) line1d(f, y * w, 1, w, d, v, z);
}

/** A distância com sinal até a borda (pixels da imagem; negativa dentro) de um desenho pintado em `alpha` (0 a 255). */
export function signedDistance(alpha: ArrayLike<number>, w: number, h: number): Float32Array {
  const [outer, inner] = [new Float64Array(w * h), new Float64Array(w * h)];
  for (let i = 0; i < w * h; i++) {
    const a = alpha[i] / 255;
    // O pixel da beirada, pintado pela metade, diz onde a borda passa dentro dele.
    outer[i] = a >= 1 ? 0 : a <= 0 ? FAR : Math.max(0, 0.5 - a) ** 2;
    inner[i] = a >= 1 ? FAR : a <= 0 ? 0 : Math.max(0, a - 0.5) ** 2;
  }
  edt(outer, w, h);
  edt(inner, w, h);
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
  return out;
}

/** Média dos vizinhos a até `r` pixels, na largura e na altura. */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const line = (from: Float32Array, to: Float32Array, start: number, step: number, n: number) => {
    const at = (i: number) => from[start + Math.min(n - 1, Math.max(0, i)) * step];
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += at(i);
    for (let i = 0; i < n; i++) {
      to[start + i * step] = sum / (2 * r + 1);
      sum += at(i + r + 1) - at(i - r);
    }
  };
  for (let y = 0; y < h; y++) line(src, tmp, y * w, 1, w);
  for (let x = 0; x < w; x++) line(tmp, out, x, w, h);
  return out;
}

/**
 * A distância em 16 bits (vermelho e verde), com `px` px da forma por pixel da imagem. Ela sai alisada: pouco na borda
 * (o contorno fica no lugar) e mais para dentro, onde os degraus dos pixels virariam riscos no vidro.
 */
export function packField(key: string, dist: Float32Array, w: number, h: number, px: number): GlassField {
  const near = boxBlur(boxBlur(dist, w, h, 1), w, h, 1);
  const deep = boxBlur(boxBlur(near, w, h, 5), w, h, 5);
  const soft = new Float32Array(w * h);
  let range = 1;
  for (let i = 0; i < w * h; i++) {
    const u = Math.min(1, Math.max(0, (Math.abs(near[i]) - 2) / 12));
    soft[i] = (near[i] + (deep[i] - near[i]) * u * u * (3 - 2 * u)) * px;
    range = Math.max(range, Math.abs(soft[i]));
  }
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const n = Math.round((soft[i] / range / 2 + 0.5) * 65535);
    data[i * 4] = n >> 8;
    data[i * 4 + 1] = n & 255;
    data[i * 4 + 3] = 255;
  }
  return { key, data, w, h, range, spanW: w * px, spanH: h * px };
}

/** A imagem pela metade (cada quatro pixels viram um), com os valores também pela metade: a distância em pixels novos. */
export function halveField(d: Float32Array, w: number, h: number): Float32Array {
  const [hw, hh] = [w >> 1, h >> 1];
  const out = new Float32Array(hw * hh);
  for (let y = 0; y < hh; y++)
    for (let x = 0; x < hw; x++) {
      const i = y * 2 * w + x * 2;
      out[y * hw + x] = (d[i] + d[i + 1] + d[i + w] + d[i + w + 1]) / 8;
    }
  return out;
}
