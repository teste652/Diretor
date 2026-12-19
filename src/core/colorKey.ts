// Selecionar por cor: a parte da imagem que tem certas cores (matiz, saturação e brilho), quadro a quadro. Vale como
// máscara de um vídeo ou de uma imagem (o "chroma key" de qualquer cor: tirar o fundo verde, deixar só a logo) e como a
// área do Brilho de metal (a luz passa só na cor da logo).
//
// A escolha é feita em cada quadro, nos pixels de verdade, e depois limpa como um editor faria à mão: abre e fecha a
// borda (some com o chiadinho e fecha as rachaduras), tira os pedaços pequenos soltos, preenche os buracos de dentro,
// cresce ou encolhe e alisa a borda. Tudo aqui é conta pura (sem DOM): a prévia, os prints e a exportação chamam o mesmo
// código nos mesmos pixels, então a área sai igual nos três.

/** O que escolher: as faixas de cor e a limpeza. Os tamanhos em pixels são do projeto (a conta acompanha a escala). */
export interface ColorKey {
  /**
   * Matiz, em graus (0 a 360: 0 vermelho, 60 amarelo, 120 verde, 180 ciano, 240 azul, 300 magenta): de `hue[0]` até
   * `hue[1]` andando no sentido do arco-íris. Com hue[0] > hue[1], a faixa dá a volta pelo vermelho (ex.: [234, 64] =
   * do azul-violeta ao amarelo passando pelo rosa e pelo laranja). [0, 360]: qualquer matiz.
   */
  hue: [number, number];
  /** Saturação (0 a 100): o cinza é 0. */
  sat: [number, number];
  /** Brilho (0 a 100): o preto é 0. */
  val: [number, number];
  /** Conta-gotas: as cores escolhidas na imagem (as faixas saem delas, com a tolerância). */
  colors?: string[];
  /** Tolerância do conta-gotas (0 a 100): quanto a faixa passa das cores escolhidas. */
  tolerance?: number;
  /** Alisar (px): abre e fecha a área (some com pontinhos e fecha rachaduras finas). 0 desliga. */
  smooth?: number;
  /** Tirar os pedaços soltos menores que isto (% da área da imagem). 0 desliga. */
  minArea?: number;
  /** Preencher os buracos de dentro (o que não encosta na borda da imagem). */
  fillHoles?: boolean;
  /** Crescer (+) ou encolher (−) a área (px). */
  grow?: number;
  /** Borda suave (px). */
  feather?: number;
}

export const KEY_DEFAULTS = { tolerance: 35, smooth: 2, minArea: 0.5, fillHoles: true, grow: 0, feather: 1.2 } as const;
/** Escolhe tudo (até a pessoa pegar uma cor com o conta-gotas). */
export const KEY_ALL: ColorKey = { hue: [0, 360], sat: [0, 100], val: [0, 100] };
export const KEY_COLORS_MAX = 8;
export const KEY_MIN_AREA_MAX = 50;
export const KEY_GROW_MAX = 100;
export const KEY_FEATHER_MAX = 100;
export const KEY_SMOOTH_MAX = 20;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const HEX_RE = /^#?([\da-f]{6})$/i;

/** "#ff8800" → [255, 136, 0]; null: não é uma cor #rrggbb. */
export function hexRgb(hex: string): [number, number, number] | null {
  const m = HEX_RE.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('')}`;
}

/** Matiz (graus), saturação e brilho (0 a 100) de uma cor de 0 a 255. Sem matiz (cinza): h = −1. */
export function rgbHsv(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  const v = (mx / 255) * 100;
  const s = mx > 0 ? (d / mx) * 100 : 0;
  if (d === 0) return [-1, s, v];
  let h: number;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, v];
}

/** A faixa de matiz pega tudo? */
const hueAll = (h: [number, number]) => Math.abs(h[1] - h[0]) >= 360 - 1e-6 || (h[0] === 0 && h[1] === 360);

/** O matiz `h` está na faixa (com a volta pelo vermelho)? */
export function inHue(h: number, range: [number, number]): boolean {
  if (hueAll(range)) return true;
  if (h < 0) return false;
  const [a, b] = range;
  return a <= b ? h >= a && h <= b : h >= a || h <= b;
}

/** A cor (0 a 255) entra na escolha (antes da limpeza)? */
export function keyMatches(k: ColorKey, r: number, g: number, b: number): boolean {
  const [h, s, v] = rgbHsv(r, g, b);
  return v >= k.val[0] && v <= k.val[1] && s >= k.sat[0] && s <= k.sat[1] && inHue(h, k.hue);
}

/**
 * As faixas que saem das cores do conta-gotas com a tolerância (0 a 100): o menor arco de matiz que passa por todas
 * as cores (o cinza não conta no matiz), alargado pela tolerância, e a saturação e o brilho entre o menor e o maior das
 * cores, com folga. Tolerância 35 numa logo rosa e laranja pega o degradê dela, sem pegar o céu azul.
 */
export function keyFromColors(colors: string[], tolerance: number = KEY_DEFAULTS.tolerance): Pick<ColorKey, 'hue' | 'sat' | 'val'> {
  const hsv = colors
    .map(hexRgb)
    .filter((c): c is [number, number, number] => !!c)
    .map(([r, g, b]) => rgbHsv(r, g, b));
  if (!hsv.length) return { hue: [...KEY_ALL.hue], sat: [...KEY_ALL.sat], val: [...KEY_ALL.val] };
  const tol = clamp(tolerance, 0, 100) / 100;
  // Cores quase cinzas não têm matiz que valha: só a saturação e o brilho delas contam.
  const hues = hsv
    .filter(([h, s]) => h >= 0 && s >= 8)
    .map(([h]) => h)
    .sort((a, b) => a - b);
  let hue: [number, number] = [0, 360];
  if (hues.length) {
    // O maior vão entre os matizes (andando em volta do círculo): o arco que fica é o complemento dele.
    let gap = -1;
    let at = 0;
    for (let i = 0; i < hues.length; i++) {
      const next = i + 1 < hues.length ? hues[i + 1] : hues[0] + 360;
      if (next - hues[i] > gap) {
        gap = next - hues[i];
        at = i;
      }
    }
    const from = hues[(at + 1) % hues.length];
    const to = hues[at];
    const span = (to - from + 360) % 360;
    const pad = 3 + tol * 30;
    if (span + 2 * pad >= 360) hue = [0, 360];
    else hue = [r1((from - pad + 360) % 360), r1((to + pad) % 360)];
  }
  const ss = hsv.map(([, s]) => s);
  const vs = hsv.map(([, , v]) => v);
  const sPad = 4 + tol * 50;
  const vPad = 4 + tol * 50;
  return {
    hue,
    sat: [r1(clamp(Math.min(...ss) - sPad, 0, 100)), r1(clamp(Math.max(...ss) + sPad, 0, 100))],
    val: [r1(clamp(Math.min(...vs) - vPad, 0, 100)), r1(clamp(Math.max(...vs) + vPad, 0, 100))],
  };
}

const range = (raw: unknown, lo: number, hi: number, fallback: [number, number]): [number, number] => {
  if (!Array.isArray(raw) || raw.length !== 2 || !fin(raw[0]) || !fin(raw[1])) return [...fallback];
  return [r1(clamp(raw[0], lo, hi)), r1(clamp(raw[1], lo, hi))];
};

/**
 * A escolha lida do disco (ou pedida pela IA ou pela tela), com os números no lugar. Com `colors`, as faixas saem das
 * cores e da tolerância (`hue`, `sat` e `val` pedidos ao mesmo tempo valem por cima). null: não é uma escolha.
 */
export function normalizeColorKey(raw: unknown): ColorKey | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const colors = Array.isArray(o.colors)
    ? [...new Set(o.colors.filter((c): c is string => typeof c === 'string' && !!hexRgb(c)).map((c) => rgbHex(...hexRgb(c)!)))].slice(0, KEY_COLORS_MAX)
    : [];
  const tolerance = fin(o.tolerance) ? Math.round(clamp(o.tolerance, 0, 100)) : undefined;
  const fromColors = colors.length ? keyFromColors(colors, tolerance ?? KEY_DEFAULTS.tolerance) : null;
  const hue = o.hue !== undefined ? range(o.hue, 0, 360, KEY_ALL.hue) : (fromColors?.hue ?? [...KEY_ALL.hue]);
  const sat = o.sat !== undefined ? range(o.sat, 0, 100, KEY_ALL.sat) : (fromColors?.sat ?? [...KEY_ALL.sat]);
  const val = o.val !== undefined ? range(o.val, 0, 100, KEY_ALL.val) : (fromColors?.val ?? [...KEY_ALL.val]);
  if (sat[0] > sat[1]) sat.reverse();
  if (val[0] > val[1]) val.reverse();
  const num = (k: string, lo: number, hi: number) => (fin(o[k]) ? { [k]: r1(clamp(o[k] as number, lo, hi)) } : {});
  return {
    hue,
    sat,
    val,
    ...(colors.length ? { colors } : {}),
    ...(tolerance !== undefined ? { tolerance } : {}),
    ...num('smooth', 0, KEY_SMOOTH_MAX),
    ...num('minArea', 0, KEY_MIN_AREA_MAX),
    ...(typeof o.fillHoles === 'boolean' ? { fillHoles: o.fillHoles } : {}),
    ...num('grow', -KEY_GROW_MAX, KEY_GROW_MAX),
    ...num('feather', 0, KEY_FEATHER_MAX),
  };
}

/**
 * Os erros de uma escolha pedida (para a validação das operações). `partial`: é uma mudança numa escolha que já existe
 * (pode vir só a tolerância, e null num campo volta ao padrão).
 */
export function colorKeyErrors(raw: unknown, name = 'colorKey', partial = false): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return [`${name} deve ser um objeto: {"colors":["#rrggbb",...],"tolerance"?} ou {"hue":[de,até],"sat":[mín,máx],"val":[mín,máx]}.`];
  const o = partial ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([, v]) => v !== null)) : (raw as Record<string, unknown>);
  const out: string[] = [];
  const known = ['hue', 'sat', 'val', 'colors', 'tolerance', 'smooth', 'minArea', 'fillHoles', 'grow', 'feather'];
  for (const k of Object.keys(raw as Record<string, unknown>))
    if (partial && (raw as Record<string, unknown>)[k] === null && !known.includes(k)) out.push(`${name}.${k} não existe (campos: ${known.join(', ')}).`);
  for (const k of Object.keys(o)) if (!known.includes(k)) out.push(`${name}.${k} não existe (campos: ${known.join(', ')}).`);
  const pair = (k: string, hi: number, what: string) => {
    const v = o[k];
    if (v === undefined) return;
    if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => fin(n) && n >= 0 && n <= hi))
      out.push(`${name}.${k} deve ser [${what}], dois números de 0 a ${hi}.`);
  };
  pair('hue', 360, 'de, até (graus; de > até dá a volta pelo vermelho)');
  pair('sat', 100, 'mín, máx');
  pair('val', 100, 'mín, máx');
  if (o.colors !== undefined && (!Array.isArray(o.colors) || !o.colors.length || o.colors.some((c) => typeof c !== 'string' || !hexRgb(c))))
    out.push(`${name}.colors deve ser uma lista de cores "#rrggbb" (até ${KEY_COLORS_MAX}).`);
  if (!partial && o.colors === undefined && o.hue === undefined && o.sat === undefined && o.val === undefined)
    out.push(`${name}: diga as cores (colors) ou as faixas (hue, sat, val).`);
  const num = (k: string, lo: number, hi: number) => {
    if (o[k] !== undefined && (!fin(o[k]) || (o[k] as number) < lo || (o[k] as number) > hi)) out.push(`${name}.${k} deve ser um número de ${lo} a ${hi}.`);
  };
  num('tolerance', 0, 100);
  num('smooth', 0, KEY_SMOOTH_MAX);
  num('minArea', 0, KEY_MIN_AREA_MAX);
  num('grow', -KEY_GROW_MAX, KEY_GROW_MAX);
  num('feather', 0, KEY_FEATHER_MAX);
  if (o.fillHoles !== undefined && typeof o.fillHoles !== 'boolean') out.push(`${name}.fillHoles deve ser true ou false.`);
  return out;
}

/** A escolha mudada por `patch` (as cores e a tolerância refazem as faixas; null num campo volta ao padrão). */
export function mergeColorKey(cur: ColorKey | null | undefined, patch: Record<string, unknown>): ColorKey {
  const base: Record<string, unknown> = { ...(cur ?? KEY_ALL) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete base[k];
    else base[k] = v;
  }
  // Novas cores ou tolerância (sem faixas na mesma mudança): as faixas saem delas de novo.
  if ((patch.colors !== undefined || patch.tolerance !== undefined) && patch.hue === undefined && patch.sat === undefined && patch.val === undefined) {
    delete base.hue;
    delete base.sat;
    delete base.val;
    if (!Array.isArray(base.colors) || !base.colors.length) Object.assign(base, { hue: KEY_ALL.hue, sat: KEY_ALL.sat, val: KEY_ALL.val });
  }
  // Faixas pedidas sem cores: o conta-gotas deixa de valer.
  if ((patch.hue !== undefined || patch.sat !== undefined || patch.val !== undefined) && patch.colors === undefined) delete base.colors;
  return normalizeColorKey(base) ?? { ...KEY_ALL };
}

/** O valor de um campo de limpeza (com o padrão). */
export const keyOpt = <K extends keyof typeof KEY_DEFAULTS>(k: ColorKey, name: K): (typeof KEY_DEFAULTS)[K] =>
  (k[name] ?? KEY_DEFAULTS[name]) as (typeof KEY_DEFAULTS)[K];

/** A chave de cache da escolha (os campos que mudam o resultado). */
export function colorKeyId(k: ColorKey): string {
  return JSON.stringify([k.hue, k.sat, k.val, keyOpt(k, 'smooth'), keyOpt(k, 'minArea'), keyOpt(k, 'fillHoles'), keyOpt(k, 'grow'), keyOpt(k, 'feather')]);
}

// ---------- a escolha nos pixels ----------

/**
 * Mínimo (erode) ou máximo (dilate) de uma máscara 0/1 numa janela quadrada de raio `r`, separável (linhas e depois
 * colunas), com somas correntes: o custo não cresce com o raio. Fora da imagem conta como "igual à borda" (uma área que
 * encosta na borda não é comida por ela).
 */
function morph(m: Uint8Array, w: number, h: number, r: number, grow: boolean, tmp: Uint8Array): void {
  if (r < 1) return;
  const pass = (src: Uint8Array, dst: Uint8Array, n: number, lines: number, step: number, lineStep: number) => {
    const full = 2 * r + 1;
    for (let l = 0; l < lines; l++) {
      const base = l * lineStep;
      // Janela [i − r, i + r] cortada na imagem: nas pontas ela é menor (conta só o que está dentro).
      let sum = 0;
      const first = Math.min(r, n - 1);
      for (let i = 0; i <= first; i++) sum += src[base + i * step];
      let size = first + 1;
      let i = 0;
      for (; i < n && i <= r; i++) {
        dst[base + i * step] = grow ? (sum > 0 ? 1 : 0) : sum === size ? 1 : 0;
        const add = i + r + 1;
        if (add < n) ((sum += src[base + add * step]), size++);
        if (i - r >= 0) ((sum -= src[base + (i - r) * step]), size--);
      }
      // O meio: janela inteira, sem contas de ponta.
      const stop = n - r - 1;
      if (grow) {
        for (let o = base + i * step; i < stop; i++, o += step) {
          dst[o] = sum > 0 ? 1 : 0;
          sum += src[o + (r + 1) * step] - src[o - r * step];
        }
      } else {
        for (let o = base + i * step; i < stop; i++, o += step) {
          dst[o] = sum === full ? 1 : 0;
          sum += src[o + (r + 1) * step] - src[o - r * step];
        }
      }
      size = Math.min(n, i + r + 1) - Math.max(0, i - r);
      for (; i < n; i++) {
        dst[base + i * step] = grow ? (sum > 0 ? 1 : 0) : sum === size ? 1 : 0;
        const add = i + r + 1;
        if (add < n) ((sum += src[base + add * step]), size++);
        if (i - r >= 0) ((sum -= src[base + (i - r) * step]), size--);
      }
    }
  };
  pass(m, tmp, w, h, 1, w);
  pass(tmp, m, h, w, w, 1);
}

/**
 * Tira os pedaços de `value` (1 = da área, 0 = do fundo) com menos de `min` pixels, ligados pelos 4 vizinhos. Com
 * `holes`, os pedaços de fundo que não encostam na borda da imagem viram área (os buracos de dentro), qualquer tamanho.
 */
function dropPieces(
  m: Uint8Array,
  w: number,
  h: number,
  value: 0 | 1,
  min: number,
  holes: boolean,
  label: Int32Array,
  stack: Int32Array,
  members: Int32Array,
): void {
  const n = w * h;
  label.fill(0, 0, n);
  let next = 1;
  for (let start = 0; start < n; start++) {
    if (m[start] !== value || label[start]) continue;
    let sp = 0;
    stack[sp++] = start;
    label[start] = next;
    let count = 0;
    let border = false;
    while (sp) {
      const i = stack[--sp];
      members[count++] = i;
      const x = i % w;
      const y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      if (x > 0 && m[i - 1] === value && !label[i - 1]) ((label[i - 1] = next), (stack[sp++] = i - 1));
      if (x < w - 1 && m[i + 1] === value && !label[i + 1]) ((label[i + 1] = next), (stack[sp++] = i + 1));
      if (y > 0 && m[i - w] === value && !label[i - w]) ((label[i - w] = next), (stack[sp++] = i - w));
      if (y < h - 1 && m[i + w] === value && !label[i + w]) ((label[i + w] = next), (stack[sp++] = i + w));
    }
    next++;
    const flip = holes ? !border : count < min;
    if (flip) for (let j = 0; j < count; j++) m[members[j]] = value ? 0 : 1;
  }
}

/** Desfoque (três caixas seguidas ≈ gaussiano de desvio `sigma` px) de um Float32 w×h, no lugar. */
export function blurFloat(a: Float32Array, w: number, h: number, sigma: number, tmp: Float32Array = new Float32Array(a.length)): void {
  if (!(sigma > 0.3)) return;
  // Três caixas de raio r: variância 3·((2r+1)² − 1)/12 ≈ σ².
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  const inv = 1 / (2 * r + 1);
  const pass = (src: Float32Array, dst: Float32Array, n: number, lines: number, step: number, lineStep: number) => {
    const last = n - 1;
    for (let l = 0; l < lines; l++) {
      const base = l * lineStep;
      // Fora da imagem repete a borda.
      let sum = src[base] * (r + 1);
      for (let i = 1; i <= r; i++) sum += src[base + (i < last ? i : last) * step];
      let i = 0;
      const lo = Math.min(n, r + 1);
      for (; i < lo; i++) {
        dst[base + i * step] = sum * inv;
        const add = i + r + 1;
        sum += src[base + (add < last ? add : last) * step] - src[base + (i - r > 0 ? i - r : 0) * step];
      }
      const stop = n - r - 1;
      for (let o = base + i * step; i < stop; i++, o += step) {
        dst[o] = sum * inv;
        sum += src[o + (r + 1) * step] - src[o - r * step];
      }
      for (; i < n; i++) {
        dst[base + i * step] = sum * inv;
        const add = i + r + 1;
        sum += src[base + (add < last ? add : last) * step] - src[base + (i - r > 0 ? i - r : 0) * step];
      }
    }
  };
  for (let k = 0; k < 3; k++) {
    pass(a, tmp, w, h, 1, w);
    pass(tmp, a, h, w, w, 1);
  }
}

/** Rascunhos da conta (reaproveitados entre quadros do mesmo tamanho). */
let work: { n: number; m: Uint8Array; t: Uint8Array; label: Int32Array; stack: Int32Array; members: Int32Array; f: Float32Array; f2: Float32Array } | null =
  null;
function scratchFor(n: number) {
  if (!work || work.n < n)
    work = {
      n,
      m: new Uint8Array(n),
      t: new Uint8Array(n),
      label: new Int32Array(n),
      stack: new Int32Array(n),
      members: new Int32Array(n),
      f: new Float32Array(n),
      f2: new Float32Array(n),
    };
  return work;
}

/**
 * A escolha por cor de uma imagem RGBA (como a getImageData devolve) de `w`×`h`: em `out` (ou num novo), quanto de
 * cada pixel entra (0 a 1), já limpa e com a borda suave. `scale` = pixels desta imagem por pixel do projeto (os
 * tamanhos da limpeza são do projeto). `refArea`: quantos pixels valem 100% no "tirar os pedaços pequenos" (sem: a
 * imagem toda). Pixel quase transparente não entra; o resto não olha a transparência (quem usa multiplica pela dela).
 */
export function selectByColor(rgba: Uint8ClampedArray, w: number, h: number, k: ColorKey, scale = 1, out?: Float32Array, refArea?: number): Float32Array {
  const n = w * h;
  const res = out && out.length >= n ? out : new Float32Array(n);
  if (n === 0) return res;
  const s = scratchFor(n);
  const m = s.m.subarray(0, n);
  const t = s.t.subarray(0, n);
  const [h0, h1] = k.hue;
  const anyHue = hueAll(k.hue);
  const wrap = h0 > h1;
  const [s0, s1] = k.sat;
  const [v0, v1] = k.val;
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    if (rgba[o + 3] < 128) {
      m[i] = 0;
      continue;
    }
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
    const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
    const v = mx * (100 / 255);
    if (v < v0 || v > v1) {
      m[i] = 0;
      continue;
    }
    const d = mx - mn;
    const sv = mx > 0 ? (d / mx) * 100 : 0;
    if (sv < s0 || sv > s1) {
      m[i] = 0;
      continue;
    }
    if (anyHue) {
      m[i] = 1;
      continue;
    }
    if (d === 0) {
      m[i] = 0;
      continue;
    }
    let hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hh *= 60;
    m[i] = (wrap ? hh >= h0 || hh <= h1 : hh >= h0 && hh <= h1) ? 1 : 0;
  }
  const px = (v: number) => Math.round(v * scale);
  const smooth = px(keyOpt(k, 'smooth'));
  const grow = px(keyOpt(k, 'grow'));
  const sigma = keyOpt(k, 'feather') * scale;
  // A limpeza só mexe perto do que foi escolhido: ela roda na caixa da escolha com folga (uma logo ocupa uma parte do
  // quadro), e o resto fica 0.
  let bx0 = w;
  let by0 = h;
  let bx1 = -1;
  let by1 = -1;
  for (let y = 0, i = 0; y < h; y++) {
    let any = false;
    for (let x = 0; x < w; x++, i++) {
      if (!m[i]) continue;
      any = true;
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
    }
    if (any) {
      if (y < by0) by0 = y;
      by1 = y;
    }
  }
  res.fill(0, 0, n);
  if (bx1 < 0) return res;
  const pad = 2 + Math.max(smooth * 2, grow > 0 ? grow : 0) + Math.ceil(sigma * 3);
  const x0 = Math.max(0, bx0 - pad);
  const y0 = Math.max(0, by0 - pad);
  const cw = Math.min(w, bx1 + pad + 1) - x0;
  const ch = Math.min(h, by1 + pad + 1) - y0;
  const cn = cw * ch;
  const whole = cw === w && ch === h;
  // Na caixa: a mesma conta, num pedaço contíguo (o rascunho `t` guarda o pedaço enquanto `m` é a imagem inteira).
  const c = whole ? m : s.t.subarray(0, cn);
  if (!whole) for (let y = 0; y < ch; y++) c.set(m.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + cw), y * cw);
  const tmp = whole ? t : m.subarray(0, cn);
  if (smooth >= 1) {
    // Abrir (some com os pontinhos) e fechar com o dobro (fecha as rachaduras finas na borda).
    morph(c, cw, ch, smooth, false, tmp);
    morph(c, cw, ch, smooth, true, tmp);
    morph(c, cw, ch, smooth * 2, true, tmp);
    morph(c, cw, ch, smooth * 2, false, tmp);
  }
  // O tamanho mínimo conta na imagem inteira (a mesma régua com ou sem a caixa).
  const minPx = (keyOpt(k, 'minArea') / 100) * (refArea ?? n);
  if (minPx >= 1) dropPieces(c, cw, ch, 1, minPx, false, s.label, s.stack, s.members);
  if (keyOpt(k, 'fillHoles')) dropPieces(c, cw, ch, 0, 0, true, s.label, s.stack, s.members);
  if (grow) morph(c, cw, ch, Math.abs(grow), grow > 0, tmp);
  const f = s.f.subarray(0, cn);
  for (let i = 0; i < cn; i++) f[i] = c[i];
  if (sigma > 0.3) blurFloat(f, cw, ch, sigma, s.f2.subarray(0, cn));
  for (let y = 0; y < ch; y++) res.set(f.subarray(y * cw, (y + 1) * cw), (y0 + y) * w + x0);
  return res;
}

/** Quanto da imagem a escolha pega (0 a 1) e a caixa dela (frações da imagem); null: nada escolhido. */
export function coverageStats(cov: Float32Array, w: number, h: number): { fraction: number; box: { x: number; y: number; w: number; h: number } } | null {
  let sum = 0;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const v = cov[i];
      sum += v;
      if (v >= 0.5) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  return { fraction: sum / (w * h), box: { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h } };
}
