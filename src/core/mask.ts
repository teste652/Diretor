// Máscara de um clipe (vídeo, título, imagem ou forma): um retângulo de cantos arredondados ou uma elipse que
// recorta a camada, com a borda suave e a opção de inverter (mostrar só o que fica fora).
//
// A máscara mora no espaço do próprio clipe (o "plano" da camada: o vídeo encaixado no quadro, a imagem, a forma
// ou a caixa do texto, antes da escala animável). Assim ela anda, cresce e some junto com a camada, e um rastreio
// feito nos quadros do vídeo vale direto (a fração do quadro do vídeo é a fração do plano).
//
// Os números são propriedades animáveis (esparsas, grupo 'mask'): posição e tamanho em % do plano, cantos em % do
// lado menor da máscara (50 = pílula) e a borda suave em pixels do plano. A forma e o inverter ficam em `clip.mask`.
//
// Puro (sem DOM): a prévia, a exportação e o compositor da placa de vídeo pintam a mesma imagem da máscara
// (`fillMaskAlpha`), então os três caminhos recortam igual.

import type { Clip, ClipKind } from './model';
import { evalProp, propDef } from './properties';

export type MaskShape = 'rect' | 'ellipse';
export const MASK_SHAPES: MaskShape[] = ['rect', 'ellipse'];

/** A parte da máscara que não é número animável. */
export interface ClipMask {
  shape: MaskShape;
  /** Mostra o que fica fora da forma (esconde o de dentro). */
  invert?: boolean;
}

/** As propriedades animáveis da máscara (todas esparsas, no grupo 'mask'). */
export const MASK_PROPS = ['maskX', 'maskY', 'maskW', 'maskH', 'maskRadius', 'maskFeather'] as const;
export type MaskProp = (typeof MASK_PROPS)[number];
export const isMaskProp = (name: string): boolean => (MASK_PROPS as readonly string[]).includes(name);

/** Clipes que aceitam máscara (a legenda fica sempre inteira, para continuar legível). */
export const isMaskKind = (k: ClipKind): boolean => k === 'video' || k === 'title' || k === 'image' || k === 'shape';

export function normalizeMask(raw: unknown): ClipMask | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const shape: MaskShape = MASK_SHAPES.includes(r.shape as MaskShape) ? (r.shape as MaskShape) : 'rect';
  return { shape, ...(r.invert === true ? { invert: true } : {}) };
}

/** A máscara num instante, pronta para desenhar. Posição e tamanho em frações do plano. */
export interface MaskGeom {
  shape: MaskShape;
  invert: boolean;
  /** Centro da máscara a partir do centro do plano (fração da largura e da altura do plano). */
  cx: number;
  cy: number;
  /** Largura e altura (fração do plano). */
  w: number;
  h: number;
  /** Cantos: fração do lado menor da máscara (0 a 0,5). */
  radius: number;
  /** Borda suave (pixels do plano, na escala 1). */
  feather: number;
}

const val = (c: Clip, name: MaskProp, local: number) => evalProp(c.props[name], local, propDef(name)?.default ?? 0);

/** A máscara do clipe no tempo `t` da linha do tempo (null: o clipe não tem máscara). */
export function maskAt(c: Clip, t: number): MaskGeom | null {
  const m = (c as { mask?: ClipMask }).mask;
  if (!m || !isMaskKind(c.kind)) return null;
  const local = t - c.start;
  return {
    shape: m.shape,
    invert: m.invert === true,
    cx: val(c, 'maskX', local) / 100,
    cy: val(c, 'maskY', local) / 100,
    w: Math.max(0, val(c, 'maskW', local) / 100),
    h: Math.max(0, val(c, 'maskH', local) / 100),
    radius: Math.min(0.5, Math.max(0, val(c, 'maskRadius', local) / 100)),
    feather: Math.max(0, val(c, 'maskFeather', local)),
  };
}

/**
 * Distância com sinal (pixels do plano) do ponto (`x`, `y`) — também em pixels do plano, a partir do canto de cima à
 * esquerda — até a borda da máscara: negativa dentro, positiva fora. Na elipse é a aproximação de Quílez (exata nos
 * eixos e boa o bastante para a borda suave).
 */
export function maskDistance(g: MaskGeom, x: number, y: number, pw: number, ph: number): number {
  const hw = (g.w * pw) / 2;
  const hh = (g.h * ph) / 2;
  if (hw <= 0 || hh <= 0) return Infinity;
  const px = Math.abs(x - (pw / 2 + g.cx * pw));
  const py = Math.abs(y - (ph / 2 + g.cy * ph));
  if (g.shape === 'ellipse') {
    const k0 = Math.hypot(px / hw, py / hh);
    const k1 = Math.hypot(px / (hw * hw), py / (hh * hh));
    if (k1 === 0) return -Math.min(hw, hh);
    return (k0 * (k0 - 1)) / k1;
  }
  const r = g.radius * 2 * Math.min(hw, hh);
  const qx = px - hw + r;
  const qy = py - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * Quanto do ponto fica (0 a 1) pela forma, sem o inverter: 1 dentro, 0 fora, e a borda suave no meio (uma curva em
 * S de largura `feather` centrada na borda). `pixel` é o tamanho de um pixel da imagem da máscara em pixels do plano:
 * sem borda suave, a borda ainda fica lisa nessa largura.
 */
export function maskCoverage(g: MaskGeom, x: number, y: number, pw: number, ph: number, pixel = 1): number {
  const d = maskDistance(g, x, y, pw, ph);
  if (d === Infinity) return 0;
  const ramp = Math.max(g.feather, pixel);
  const u = Math.min(1, Math.max(0, 0.5 - d / ramp));
  return u * u * (3 - 2 * u);
}

/** O que vale na imagem: a cobertura, ou o contrário dela com o inverter. */
export function maskAlpha(g: MaskGeom, x: number, y: number, pw: number, ph: number, pixel = 1): number {
  const a = maskCoverage(g, x, y, pw, ph, pixel);
  return g.invert ? 1 - a : a;
}

/** Maior lado da imagem da máscara (a placa de vídeo estica o resto). */
export const MASK_MAX_SIDE = 2048;

/**
 * Tamanho da imagem da máscara de um plano de `pw`×`ph` pixels do projeto desenhado na escala `k` (pixels do canvas
 * por pixel do projeto): o tamanho em que ele aparece na escala 1, sem passar de MASK_MAX_SIDE.
 */
export function maskImageSize(pw: number, ph: number, k: number): { w: number; h: number } {
  const s = Math.min(k, MASK_MAX_SIDE / Math.max(1, pw), MASK_MAX_SIDE / Math.max(1, ph));
  return { w: Math.max(1, Math.round(pw * s)), h: Math.max(1, Math.round(ph * s)) };
}

/**
 * Pinta a imagem da máscara (RGBA, branco com a cobertura no alfa, SEM o inverter: quem desenha inverte) de
 * `iw`×`ih` pixels para um plano de `pw`×`ph`. Só calcula a caixa em volta da forma; o resto fica transparente.
 */
export function fillMaskAlpha(out: Uint8ClampedArray, iw: number, ih: number, g: MaskGeom, pw: number, ph: number): void {
  out.fill(0);
  const sx = pw / iw;
  const sy = ph / ih;
  const pixel = Math.max(sx, sy);
  const pad = Math.max(g.feather, pixel) / 2 + pixel;
  const x0 = Math.max(0, Math.floor((pw / 2 + g.cx * pw - (g.w * pw) / 2 - pad) / sx));
  const x1 = Math.min(iw, Math.ceil((pw / 2 + g.cx * pw + (g.w * pw) / 2 + pad) / sx));
  const y0 = Math.max(0, Math.floor((ph / 2 + g.cy * ph - (g.h * ph) / 2 - pad) / sy));
  const y1 = Math.min(ih, Math.ceil((ph / 2 + g.cy * ph + (g.h * ph) / 2 + pad) / sy));
  for (let j = y0; j < y1; j++) {
    const y = (j + 0.5) * sy;
    let o = (j * iw + x0) * 4;
    for (let i = x0; i < x1; i++, o += 4) {
      const a = maskCoverage(g, (i + 0.5) * sx, y, pw, ph, pixel);
      if (a <= 0) continue;
      out[o] = 255;
      out[o + 1] = 255;
      out[o + 2] = 255;
      out[o + 3] = Math.round(a * 255);
    }
  }
}

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Chave da imagem da máscara (a mesma imagem serve enquanto a forma e o tamanho não mudam). */
export function maskKey(g: MaskGeom, iw: number, ih: number, pw: number, ph: number): string {
  return [g.shape, r4(g.cx), r4(g.cy), r4(g.w), r4(g.h), r4(g.radius), r4(g.feather), iw, ih, r4(pw), r4(ph)].join(',');
}

/** Valores de repouso de uma máscara nova (em % do plano; cantos em % do lado menor; borda em px). */
export const MASK_DEFAULTS: Record<MaskProp, number> = { maskX: 0, maskY: 0, maskW: 60, maskH: 60, maskRadius: 0, maskFeather: 0 };

/** Máscaras prontas da galeria: a forma e os números de partida. `aspect` = largura ÷ altura do plano. */
export interface MaskTemplate {
  id: string;
  label: string;
  hint: string;
  shape: MaskShape;
  invert?: boolean;
  values: (aspect: number) => Partial<Record<MaskProp, number>>;
}

/** Altura (%) que faz a máscara de largura `w` (%) ser um quadrado num plano de proporção `aspect`. */
const square = (w: number, aspect: number) => Math.round(Math.min(100, w * aspect) * 10) / 10;

export const MASK_TEMPLATES: MaskTemplate[] = [
  { id: 'rect', label: 'Quadro', hint: 'Um retângulo no meio: arraste as alças na prévia.', shape: 'rect', values: () => ({ maskW: 60, maskH: 60 }) },
  {
    id: 'rounded',
    label: 'Redondo',
    hint: 'Quadrado de cantos arredondados no meio.',
    shape: 'rect',
    values: (a) => ({ maskW: Math.round(Math.min(50, 50 / Math.max(a, 1e-3)) * 10) / 10, maskH: square(Math.min(50, 50 / Math.max(a, 1e-3)), a), maskRadius: 22 }),
  },
  { id: 'circle', label: 'Círculo', hint: 'Um círculo no meio (bom para um rosto).', shape: 'ellipse', values: (a) => ({ maskW: Math.round(Math.min(45, 45 / Math.max(a, 1e-3)) * 10) / 10, maskH: square(Math.min(45, 45 / Math.max(a, 1e-3)), a) }) },
  { id: 'spot', label: 'Foco', hint: 'Elipse com a borda bem suave: escurece os cantos (vinheta).', shape: 'ellipse', values: () => ({ maskW: 95, maskH: 95, maskFeather: 160 }) },
  { id: 'band', label: 'Cinema', hint: 'Corta em cima e embaixo, como num filme.', shape: 'rect', values: () => ({ maskW: 100, maskH: 76 }) },
  { id: 'left', label: 'Esquerda', hint: 'Só a metade da esquerda (tela dividida).', shape: 'rect', values: () => ({ maskX: -25, maskW: 50, maskH: 100 }) },
  { id: 'right', label: 'Direita', hint: 'Só a metade da direita (tela dividida).', shape: 'rect', values: () => ({ maskX: 25, maskW: 50, maskH: 100 }) },
  { id: 'hole', label: 'Furo', hint: 'Esconde um círculo no meio e mostra o resto (inverter).', shape: 'ellipse', invert: true, values: (a) => ({ maskW: 30, maskH: square(30, a), maskFeather: 8 }) },
];
