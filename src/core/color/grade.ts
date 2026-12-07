// Cor (tela Cor): as contas de cada ajuste, num lugar só. O shader da placa de
// vídeo (src/renderer/colorShader.ts) faz exatamente estas contas, na mesma ordem,
// com os mesmos números que `colorUniforms` prepara; esta versão em TypeScript é a
// referência (testes, looks prontos assados numa LUT e o caminho sem placa de vídeo).
//
// Ordem, sempre a mesma (prévia parada, prévia tocando e exportação):
//   1. temperatura, tom e exposição em luz linear (ganho por canal);
//   2. contraste (curva em S em torno de um cinza médio);
//   3. realces e sombras (pela luminância);
//   4. rodas de cor: sombras (lift), meios-tons (gamma) e luzes (gain), cada uma com a sua luminância;
//   5. vibração e saturação;
//   6. curvas (geral, depois vermelho, verde e azul);
//   7. look (LUT 3D, pronto ou .cube importado) com a intensidade.
//
// Puro: sem DOM nem disco.

import type { AnimProp, Clip, ClipColor, ColorCurves, CurvePoint, LutItem, Project, VideoClip } from '../model';
import { evalProp, PROPS } from '../properties';
import { isBuiltinLook, lookRecipe } from './looks';
import { decodeLut, LUT_SIZE } from './cube';

/** Propriedades de cor (animáveis como as outras; guardadas só quando mudam). */
export const COLOR_BASIC = ['temperature', 'tint', 'exposure', 'contrast', 'highlights', 'shadows', 'saturation', 'vibrance'] as const;
export const WHEELS = ['Shadows', 'Mids', 'Highs'] as const;
export type WheelName = (typeof WHEELS)[number];
export const WHEEL_PROPS = WHEELS.flatMap((w) => [`wheel${w}X`, `wheel${w}Y`, `wheel${w}Lum`]);
export const COLOR_PROPS: readonly string[] = PROPS.filter((d) => d.group === 'color').map((d) => d.name);
export const isColorProp = (name: string) => COLOR_PROPS.includes(name);

/** Até 8 pontos por curva, x de 0 a 1 crescente. */
export const MAX_CURVE_POINTS = 8;
export const CURVE_CHANNELS = ['master', 'r', 'g', 'b'] as const;
export type CurveChannel = (typeof CURVE_CHANNELS)[number];

/** Curva compilada: pontos e tangentes (Hermite monótona), pronta para a conta e para o shader. */
export interface CompiledCurve {
  x: number[];
  y: number[];
  m: number[];
}

export interface ColorUniforms {
  /** Ganho por canal em luz linear: balanço de branco × 2^exposição. */
  wb: [number, number, number];
  /** Inclinação do contraste no cinza médio (1 = sem contraste). */
  contrastK: number;
  /** Realces e sombras, de −1 a 1. */
  hl: number;
  sh: number;
  lift: [number, number, number];
  gammaExp: [number, number, number];
  gain: [number, number, number];
  /** Fator de saturação (1 = sem mudança) e vibração (−1 a 1). */
  sat: number;
  vib: number;
  /** Curvas por canal (null = reta, sem efeito). */
  curves: Record<CurveChannel, CompiledCurve | null> | null;
  /** Look: LUT 3D (RGB 8 bits, vermelho mais rápido) e intensidade de 0 a 1. */
  lut: { key: string; size: number; data: Uint8Array } | null;
  lutAmount: number;
}

export const CONTRAST_PIVOT = 0.45;
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Valor de uma propriedade de cor no instante `t` da linha do tempo (sem a propriedade: 0). */
function propAt(props: Record<string, AnimProp>, name: string, local: number): number {
  return evalProp(props[name], local, 0);
}

/** A cor do clipe muda alguma coisa? Decidido por clipe (não por quadro), para o caminho não trocar no meio do clipe. */
export function hasColor(c: Clip, p?: Pick<Project, 'luts'>): boolean {
  if (c.kind !== 'video') return false;
  for (const name of COLOR_PROPS) {
    const ap = c.props[name];
    if (ap && (ap.value !== 0 || ap.keyframes.length)) return true;
  }
  const col = c.color;
  if (!col) return false;
  if (col.curves && CURVE_CHANNELS.some((ch) => !isIdentityCurve(col.curves?.[ch]))) return true;
  if (col.look && col.look.amount > 0 && (isBuiltinLook(col.look.id) || !!p?.luts?.some((l) => l.id === col.look!.id))) return true;
  return false;
}

export function isIdentityCurve(pts: CurvePoint[] | undefined | null): boolean {
  if (!pts || pts.length < 2) return true;
  return pts.every(([x, y]) => Math.abs(x - y) < 1e-6) && pts[0][0] <= 1e-6 && pts[pts.length - 1][0] >= 1 - 1e-6;
}

/** Tangentes de Fritsch–Carlson: a curva passa pelos pontos e nunca volta (sem ondas entre eles). */
export function compileCurve(pts: CurvePoint[] | undefined | null): CompiledCurve | null {
  if (!pts || pts.length < 2 || isIdentityCurve(pts)) return null;
  const x = pts.map((p) => p[0]);
  const y = pts.map((p) => p[1]);
  const n = x.length;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / Math.max(1e-6, x[i + 1] - x[i]));
  const m: number[] = new Array(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return { x, y, m };
}

/** Valor da curva em `v` (a mesma conta do shader). */
export function curveAt(c: CompiledCurve, v: number): number {
  const { x, y, m } = c;
  if (v <= x[0]) return y[0];
  for (let i = 0; i < x.length - 1; i++) {
    if (v <= x[i + 1]) {
      const h = x[i + 1] - x[i];
      const t = (v - x[i]) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * y[i + 1] + (t3 - t2) * h * m[i + 1];
    }
  }
  return y[y.length - 1];
}

const curveCache = new Map<string, CompiledCurve | null>();
function compiledCurves(cv: ColorCurves | undefined): ColorUniforms['curves'] {
  if (!cv) return null;
  const out = {} as Record<CurveChannel, CompiledCurve | null>;
  let any = false;
  for (const ch of CURVE_CHANNELS) {
    const pts = cv[ch];
    const key = JSON.stringify(pts ?? null);
    let c = curveCache.get(key);
    if (c === undefined) {
      c = compileCurve(pts);
      if (curveCache.size > 256) curveCache.clear();
      curveCache.set(key, c);
    }
    out[ch] = c;
    if (c) any = true;
  }
  return any ? out : null;
}

/** Direção de cor de uma roda: o ponto (x, y) é Cb e Cr (como no vetorscópio), sem mudar a luminância. */
export function wheelVector(x: number, y: number): [number, number, number] {
  let cb = x / 100;
  let cr = y / 100;
  const r = Math.hypot(cb, cr);
  if (r > 1) (cb /= r), (cr /= r);
  return [1.5748 * cr, -0.1873 * cb - 0.4681 * cr, 1.8556 * cb];
}

/** Os números que o shader recebe, a partir dos valores dos controles. */
export function uniformsFromValues(v: Record<string, number>, color: ClipColor | undefined, luts: LutItem[] | undefined): ColorUniforms {
  const g = (k: string) => v[k] ?? 0;
  const t = g('temperature') / 100;
  const n = g('tint') / 100;
  // Quente: mais vermelho e menos azul; tom positivo puxa para o magenta (menos verde). O branco mantém a luminância.
  let r = 2 ** (0.35 * t + 0.1 * n);
  let gg = 2 ** (-0.2 * n);
  let b = 2 ** (-0.35 * t + 0.1 * n);
  const norm = LUMA[0] * r + LUMA[1] * gg + LUMA[2] * b;
  const ev = 2 ** g('exposure');
  r = (r / norm) * ev;
  gg = (gg / norm) * ev;
  b = (b / norm) * ev;
  const ws = wheelVector(g('wheelShadowsX'), g('wheelShadowsY'));
  const wm = wheelVector(g('wheelMidsX'), g('wheelMidsY'));
  const wh = wheelVector(g('wheelHighsX'), g('wheelHighsY'));
  const ls = g('wheelShadowsLum') / 100;
  const lm = g('wheelMidsLum') / 100;
  const lh = g('wheelHighsLum') / 100;
  const lift = ws.map((d) => 0.08 * d + 0.12 * ls) as [number, number, number];
  const gammaExp = wm.map((d) => 2 ** -(0.4 * d + 0.6 * lm)) as [number, number, number];
  const gain = wh.map((d) => 1 + 0.15 * d + 0.3 * lh) as [number, number, number];
  let lut: ColorUniforms['lut'] = null;
  const look = color?.look;
  if (look && look.amount > 0) {
    if (isBuiltinLook(look.id)) lut = { key: `look:${look.id}`, size: LUT_SIZE, data: builtinLookLut(look.id) };
    else {
      const item = luts?.find((l) => l.id === look.id);
      if (item) lut = { key: `lut:${item.id}`, size: item.size, data: decodeLut(item) };
    }
  }
  return {
    wb: [r, gg, b],
    contrastK: 2 ** (g('contrast') / 100),
    hl: g('highlights') / 100,
    sh: g('shadows') / 100,
    lift,
    gammaExp,
    gain,
    sat: Math.max(0, 1 + g('saturation') / 100),
    vib: g('vibrance') / 100,
    curves: compiledCurves(color?.curves),
    lut,
    lutAmount: lut ? Math.min(1, Math.max(0, (look?.amount ?? 0) / 100)) : 0,
  };
}

/** Valores dos controles de cor do clipe no instante `t` da linha do tempo. */
export function colorValuesAt(c: Clip, t: number): Record<string, number> {
  const local = t - c.start;
  const out: Record<string, number> = {};
  for (const name of COLOR_PROPS) out[name] = propAt(c.props, name, local);
  return out;
}

/** A cor do clipe no instante `t` (null: o clipe não tem cor). */
export function resolveColor(p: Pick<Project, 'luts'>, c: VideoClip, t: number): ColorUniforms | null {
  if (!hasColor(c, p)) return null;
  return uniformsFromValues(colorValuesAt(c, t), c.color, p.luts);
}

// ---------- a conta de um pixel (igual à do shader) ----------

const eotf = (e: number) => (e <= 0.04045 ? e / 12.92 : ((e + 0.055) / 1.055) ** 2.4);
const oetf = (l: number) => (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function contrastCurve(x: number, k: number): number {
  const P = CONTRAST_PIVOT;
  return x < P ? P * (x / P) ** k : 1 - (1 - P) * ((1 - x) / (1 - P)) ** k;
}

/** Realces e sombras: a luminância nova (monótona: nunca inverte claro e escuro). */
export function toneHS(Y: number, hl: number, sh: number): number {
  const wH = smoothstep(0.4, 1, Y);
  const dH = hl > 0 ? 0.22 * hl * wH * (1.15 - Y) : 0.22 * hl * wH * Y;
  const wS = (1 - smoothstep(0, 0.6, Y)) * smoothstep(0, 0.08, Y);
  const dS = sh > 0 ? 0.15 * sh * wS * (1 - Y) : 0.25 * sh * wS * Y;
  return Y + dH + dS;
}

/** Amostra da LUT 3D (trilinear), entrada e saída de 0 a 1. */
export function lutAt(data: Uint8Array, N: number, r: number, g: number, b: number): [number, number, number] {
  const f = (v: number) => clamp01(v) * (N - 1);
  const x = f(r);
  const y = f(g);
  const z = f(b);
  const x0 = Math.min(N - 2, Math.floor(x));
  const y0 = Math.min(N - 2, Math.floor(y));
  const z0 = Math.min(N - 2, Math.floor(z));
  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;
  const out: [number, number, number] = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const at = (i: number, j: number, k: number) => data[((k * N + j) * N + i) * 3 + ch];
    const c00 = at(x0, y0, z0) * (1 - fx) + at(x0 + 1, y0, z0) * fx;
    const c10 = at(x0, y0 + 1, z0) * (1 - fx) + at(x0 + 1, y0 + 1, z0) * fx;
    const c01 = at(x0, y0, z0 + 1) * (1 - fx) + at(x0 + 1, y0, z0 + 1) * fx;
    const c11 = at(x0, y0 + 1, z0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1, z0 + 1) * fx;
    const c0 = c00 * (1 - fy) + c10 * fy;
    const c1 = c01 * (1 - fy) + c11 * fy;
    out[ch] = (c0 * (1 - fz) + c1 * fz) / 255;
  }
  return out;
}

/** Um pixel (RGB de 0 a 1, codificado como o vídeo) com a cor aplicada. */
export function gradePixel(u: ColorUniforms, r: number, g: number, b: number): [number, number, number] {
  // 1. temperatura, tom e exposição em luz linear
  let R = oetf(clamp01(eotf(r) * u.wb[0]));
  let G = oetf(clamp01(eotf(g) * u.wb[1]));
  let B = oetf(clamp01(eotf(b) * u.wb[2]));
  // 2. contraste
  if (u.contrastK !== 1) {
    R = contrastCurve(R, u.contrastK);
    G = contrastCurve(G, u.contrastK);
    B = contrastCurve(B, u.contrastK);
  }
  // 3. realces e sombras
  if (u.hl !== 0 || u.sh !== 0) {
    const Y = LUMA[0] * R + LUMA[1] * G + LUMA[2] * B;
    const Y2 = toneHS(Y, u.hl, u.sh);
    if (Y > 1e-4) {
      const k = Math.min(Y2 / Y, 8);
      R *= k;
      G *= k;
      B *= k;
    } else {
      R += Y2 - Y;
      G += Y2 - Y;
      B += Y2 - Y;
    }
    R = clamp01(R);
    G = clamp01(G);
    B = clamp01(B);
  }
  // 4. rodas: sombras, meios-tons, luzes
  R = clamp01(Math.max(0, R + u.lift[0] * (1 - R)) ** u.gammaExp[0] * u.gain[0]);
  G = clamp01(Math.max(0, G + u.lift[1] * (1 - G)) ** u.gammaExp[1] * u.gain[1]);
  B = clamp01(Math.max(0, B + u.lift[2] * (1 - B)) ** u.gammaExp[2] * u.gain[2]);
  // 5. vibração e saturação (pela luminância: o cinza não muda)
  if (u.sat !== 1 || u.vib !== 0) {
    const Y = LUMA[0] * R + LUMA[1] * G + LUMA[2] * B;
    const C = Math.max(R, G, B) - Math.min(R, G, B);
    const k = u.sat * (1 + u.vib * (1 - smoothstep(0, 0.7, C)));
    R = clamp01(Y + (R - Y) * k);
    G = clamp01(Y + (G - Y) * k);
    B = clamp01(Y + (B - Y) * k);
  }
  // 6. curvas
  const cv = u.curves;
  if (cv) {
    if (cv.master) (R = curveAt(cv.master, R)), (G = curveAt(cv.master, G)), (B = curveAt(cv.master, B));
    if (cv.r) R = curveAt(cv.r, R);
    if (cv.g) G = curveAt(cv.g, G);
    if (cv.b) B = curveAt(cv.b, B);
    R = clamp01(R);
    G = clamp01(G);
    B = clamp01(B);
  }
  // 7. look
  if (u.lut && u.lutAmount > 0) {
    const [lr, lg, lb] = lutAt(u.lut.data, u.lut.size, R, G, B);
    const a = u.lutAmount;
    R = R + (lr - R) * a;
    G = G + (lg - G) * a;
    B = B + (lb - B) * a;
  }
  return [clamp01(R), clamp01(G), clamp01(B)];
}

/** Aplica a cor numa imagem RGBA (caminho sem placa de vídeo). */
export function gradeImageData(u: ColorUniforms, data: Uint8ClampedArray | Uint8Array): void {
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = gradePixel(u, data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    data[i] = Math.round(r * 255);
    data[i + 1] = Math.round(g * 255);
    data[i + 2] = Math.round(b * 255);
  }
}

const baked = new Map<string, Uint8Array>();
/** A LUT de um look pronto: a receita dele aplicada em cada ponto da grade de 33 (feita uma vez). */
export function builtinLookLut(id: string): Uint8Array {
  let d = baked.get(id);
  if (d) return d;
  const r = lookRecipe(id);
  if (!r) throw new Error(`Look desconhecido: ${id}`);
  const u = uniformsFromValues(r.values, r.curves ? { curves: r.curves } : undefined, undefined);
  const N = LUT_SIZE;
  d = new Uint8Array(N * N * N * 3);
  let o = 0;
  for (let b = 0; b < N; b++)
    for (let g = 0; g < N; g++)
      for (let rr = 0; rr < N; rr++) {
        const px = gradePixel(u, rr / (N - 1), g / (N - 1), b / (N - 1));
        d[o++] = Math.round(px[0] * 255);
        d[o++] = Math.round(px[1] * 255);
        d[o++] = Math.round(px[2] * 255);
      }
  baked.set(id, d);
  return d;
}

/** Resumo da cor do clipe para cartões e para o Claude: só o que difere do neutro. */
export function colorSummary(c: Clip, p?: Pick<Project, 'luts'>): string {
  if (c.kind !== 'video') return '';
  const parts: string[] = [];
  const look = c.color?.look;
  if (look) parts.push(`${lookRecipe(look.id)?.label ?? p?.luts?.find((l) => l.id === look.id)?.name ?? 'LUT'} ${Math.round(look.amount)}%`);
  const n = COLOR_PROPS.filter((name) => {
    const ap = c.props[name];
    return !!ap && (ap.value !== 0 || ap.keyframes.length > 0);
  }).length;
  if (n) parts.push(n === 1 ? '1 ajuste' : `${n} ajustes`);
  if (c.color?.curves && CURVE_CHANNELS.some((ch) => !isIdentityCurve(c.color?.curves?.[ch]))) parts.push('curvas');
  return parts.join(' · ');
}
