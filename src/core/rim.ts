// A sombra na beirada: a borda da forma escurece para dentro, macia, e o meio fica claro, como uma folha de papel grossa.
// Não sai da forma. Numa forma transparente fica só a sombra: é assim que ela entra por cima de uma peça feita de vários
// planos (src/core/figures.ts), sem marcar a linha entre um plano e outro.

import { softCanvas, softImage, type SoftImage } from './softCache';

export interface RimSpec {
  /** A cor, com a força na transparência ("#5a1a0680"). */
  color: string;
  /** Até onde a sombra entra (px da forma). */
  size: number;
  /** Para onde ela pesa (px): com a luz de cima e da esquerda, negativo nos dois deixa a beirada da direita e a de baixo mais escuras. */
  x: number;
  y: number;
}
export const RIM_KEYS = ['color', 'size', 'x', 'y'] as const;
export const RIM_LIMITS = { size: [0.5, 400], x: [-200, 200], y: [-200, 200] } as const;
export const DEFAULT_RIM: RimSpec = { color: '#00000080', size: 30, x: 0, y: 0 };
const NAME: Record<keyof typeof RIM_LIMITS, string> = { size: 'até onde ela entra, px', x: 'para o lado, px', y: 'para baixo, px' };

export function normalizeRim(raw: unknown, base: RimSpec = DEFAULT_RIM): RimSpec | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Partial<RimSpec>;
  const num = (k: keyof typeof RIM_LIMITS) => (typeof r[k] === 'number' && Number.isFinite(r[k]) ? Math.round(Math.min(RIM_LIMITS[k][1], Math.max(RIM_LIMITS[k][0], r[k]!)) * 100) / 100 : base[k]);
  return { color: typeof r.color === 'string' && r.color.trim() ? r.color.trim() : base.color, size: num('size'), x: num('x'), y: num('y') };
}
/** O que está errado num `shape.rim` pedido. */
export function rimErrors(raw: unknown, isColor: (v: string) => boolean): string[] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== 'object' || Array.isArray(raw)) return [`shape.rim deve ser um objeto {${RIM_KEYS.map((k) => `${k}?`).join(', ')}} ou null (tira a sombra da beirada).`];
  return Object.entries(raw).flatMap(([k, v]) => {
    if (k === 'color') return typeof v === 'string' && isColor(v.trim()) ? [] : ['shape.rim.color deve ser uma cor CSS (com a força na transparência, ex.: "#5a1a0680").'];
    const lim = RIM_LIMITS[k as keyof typeof RIM_LIMITS];
    if (!lim) return [`shape.rim.${k} não existe (use ${RIM_KEYS.join(', ')}).`];
    return typeof v === 'number' && Number.isFinite(v) && v >= lim[0] && v <= lim[1] ? [] : [`shape.rim.${k} (${NAME[k as keyof typeof NAME]}) vai de ${lim[0]} a ${lim[1]}.`];
  });
}
/** A sombra da beirada numa forma `k` vezes maior. */
export const scaleRim = (r: RimSpec, k: number): RimSpec => normalizeRim({ ...r, size: r.size * k, x: r.x * k, y: r.y * k }, r)!;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** Longe do quadro (pixels do canvas): de lá, só a sombra do que está em volta da forma cai dentro dela. */
const AWAY = 20_000;
/** O desfoque na imagem guardada, em pixels: macio assim, ela pode ser pequena e crescer na hora de pintar sem mudar. */
const SOFT = 10;

/**
 * Pinta a sombra na beirada. `outline` põe o contorno da forma no canvas (sem apagar o caminho que já está lá), na caixa
 * (x, y, w, h); `sc` é quanto a forma está ampliada. Desfocar cada forma a cada quadro é o que mais pesa: a sombra é feita
 * uma vez, pequena, e guardada por `key` (o contorno, no tamanho da forma).
 */
export function paintRim(ctx: Ctx, rim: RimSpec, x: number, y: number, w: number, h: number, sc: number, rule: 'nonzero' | 'evenodd', key: string, outline: (ctx: Ctx, dx: number, dy: number) => void): void {
  if (!(sc > 0)) return;
  const got = softImage(`rim|${key}|${rim.color}|${rim.size}|${rim.x}|${rim.y}|${Math.round((h / sc) * 10)}`, () => bakeRim(rim, x, y, w, h, sc, outline));
  const fill = ctx.createPattern(got.cv, 'no-repeat');
  if (!fill) return;
  const k = sc / got.q;
  fill.setTransform(new DOMMatrix([k, 0, 0, k, x - got.pad * sc, y - got.pad * sc]));
  ctx.beginPath();
  outline(ctx, 0, 0);
  ctx.fillStyle = fill;
  ctx.fill(rule);
}

/** A sombra em volta da forma, solta (quem pinta corta pelo contorno). `q`: pixels da imagem por px da forma. */
function bakeRim(rim: RimSpec, x: number, y: number, w: number, h: number, sc: number, outline: (ctx: Ctx, dx: number, dy: number) => void): SoftImage {
  const [fw, fh] = [w / sc, h / sc];
  const q = Math.min(4, SOFT / rim.size, 2048 / Math.max(fw, fh));
  const pad = 2 / q;
  const made = softCanvas(fw, fh, pad, q);
  const g = made.cv.getContext('2d')!;
  const far = rim.size * 2 + Math.hypot(rim.x, rim.y) + pad * 2;
  const k = q / sc;
  const away = AWAY / k;
  g.setTransform(k, 0, 0, k, (pad - x / sc) * q, (pad - y / sc) * q);
  g.beginPath();
  // Uma folha com o furo da forma, longe dali: só a sombra dela cai na imagem. A sombra do canvas não segue as transformações.
  g.rect(x - far * sc - away, y - far * sc, w + far * sc * 2, h + far * sc * 2);
  outline(g, -away, 0);
  g.shadowColor = rim.color;
  g.shadowBlur = rim.size * q;
  g.shadowOffsetX = AWAY + rim.x * q;
  g.shadowOffsetY = rim.y * q;
  g.fillStyle = '#000';
  g.fill('evenodd');
  return made;
}
