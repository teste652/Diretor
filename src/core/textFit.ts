// Ajustar ao espaço (style.fit): a letra do título do tamanho certo para a frase ocupar uma largura, e esticada para as
// maiúsculas terem uma altura. A conta grava o tamanho da letra e o Esticar na altura, que todo desenho já conhece: quem
// desenha (prévia, placa, 3D, exportação) não precisa saber do ajuste. Refeita quando o texto ou o estilo muda.

import type { Project, TextStyle, TitleClip } from './model';
import { propDef } from './properties';
import { textInk } from './textWidth';

export interface TextFit {
  /** Largura da frase (a linha mais larga): % da largura do quadro ou, com `px`, px do projeto. */
  w: number;
  px?: true;
  /** Altura, do alto das maiúsculas até a base da última linha (px). Sem ela, a letra não estica. */
  h?: number;
  /** Não refaz quando o texto mudar. */
  once?: true;
}

export const FIT_LIMITS = { w: [1, 300], wpx: [10, 8000], h: [10, 4000] } as const;
export const FONT_SIZE_MAX = 1200;
const KEYS = ['w', 'px', 'h', 'once'];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, [a, b]: readonly [number, number]) => Math.min(b, Math.max(a, v));
const r1 = (v: number) => Math.round(v * 10) / 10;

/** O pedido (com o que ficou de fora vindo de `base`), limpo. null ou sem largura: sem ajuste. */
export function normalizeFit(raw: unknown, base?: TextFit): TextFit | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const v: Record<string, unknown> = { ...base, ...raw };
  if (!isNum(v.w)) return undefined;
  const px = v.px === true;
  return { w: r1(clamp(v.w, px ? FIT_LIMITS.wpx : FIT_LIMITS.w)), ...(px ? { px } : {}), ...(isNum(v.h) ? { h: r1(clamp(v.h, FIT_LIMITS.h)) } : {}), ...(v.once === true ? { once: true } : {}) };
}

export function fitErrors(raw: unknown): string[] {
  if (raw === null) return [];
  if (typeof raw !== 'object' || Array.isArray(raw)) return ['style.fit deve ser {"w","px"?,"h"?,"once"?} (ou null: sem ajuste).'];
  const v = raw as Record<string, unknown>;
  const out = Object.keys(v).filter((k) => !KEYS.includes(k)).map((k) => `style.fit.${k} não existe (use ${KEYS.join(', ')}).`);
  const [lo, hi] = v.px === true ? FIT_LIMITS.wpx : FIT_LIMITS.w;
  if (v.w !== undefined && (!isNum(v.w) || v.w <= 0 || v.w > FIT_LIMITS.wpx[1])) out.push(`style.fit.w vai de ${lo} a ${hi} (${v.px === true ? 'px' : '% da largura do quadro'}).`);
  if (v.h !== undefined && v.h !== null && (!isNum(v.h) || v.h < FIT_LIMITS.h[0] || v.h > FIT_LIMITS.h[1])) out.push(`style.fit.h vai de ${FIT_LIMITS.h[0]} a ${FIT_LIMITS.h[1]} px, ou null (sem esticar).`);
  for (const k of ['px', 'once']) if (v[k] !== undefined && typeof v[k] !== 'boolean') out.push(`style.fit.${k} deve ser true ou false.`);
  return out;
}

/** Largura e altura pedidas (px do projeto), no Tamanho 100%. */
export const fitTarget = (p: Project, f: TextFit): { w: number; h?: number } => ({ w: f.px ? f.w : (p.settings.width * f.w) / 100, ...(f.h ? { h: f.h } : {}) });

/** Altura do texto sem esticar: das maiúsculas da primeira linha até a base da última. */
const tall = (s: TextStyle, lines: number, cap: number) => cap + (lines - 1) * s.fontSize * (s.lineHeight ?? 1.2);

/** Refaz a letra (e o Esticar na altura) de um título com style.fit. */
export function refitTitle(p: Project, c: TitleClip): void {
  const fit = c.style.fit;
  if (!fit) return;
  // A largura é da frase como ela foi escrita: só o Enter quebra a linha.
  c.style.wrap = false;
  const want = fitTarget(p, fit);
  const wide = want.w / (c.props.stretchX?.value || 1);
  // O espaço entre as letras é em px: a largura não cresce na proporção exata da letra, e a conta se acerta em poucas voltas.
  for (let i = 0; i < 6; i++) {
    const { w } = textInk(p, c);
    if (!(w > 0)) return;
    const next = r1(clamp((c.style.fontSize * wide) / w, [6, FONT_SIZE_MAX]));
    if (next === c.style.fontSize) break;
    c.style.fontSize = next;
  }
  if (!want.h) return;
  const { cap, lines } = textInk(p, c);
  if (cap > 0) stretchTo(c, want.h / tall(c.style, lines, cap));
}

/** O Esticar na altura vai para `to`; os pontos de animação dele acompanham na mesma proporção. */
export function stretchTo(c: TitleClip, to: number): void {
  const d = propDef('stretchY')!;
  const v = Math.round(clamp(to, [Math.max(0.05, d.min!), d.max!]) * 1000) / 1000;
  const now = c.props.stretchY;
  if (!now) {
    if (v !== 1) c.props.stretchY = { value: v, keyframes: [] };
    return;
  }
  const k = now.value ? v / now.value : 1;
  c.props.stretchY = { value: v, keyframes: now.keyframes.map((q) => ({ ...q, v: Math.round(clamp(q.v * k, [d.min!, d.max!]) * 1000) / 1000 })) };
}
