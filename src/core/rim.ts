// A sombra na beirada: a borda da forma escurece para dentro, macia, e o meio fica claro, como uma folha de papel grossa.
// Não sai da forma. Numa forma transparente fica só a sombra: é assim que ela entra por cima de uma peça feita de vários
// planos (src/core/figures.ts), sem marcar a linha entre um plano e outro.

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
/**
 * Pinta a sombra na beirada. `outline` põe o contorno da forma no canvas (sem apagar o caminho que já está lá), na caixa
 * (x, y, w, h); `sc` é quanto a forma está ampliada. A sombra do canvas não segue as transformações: a conta é feita aqui.
 */
export function paintRim(ctx: Ctx, rim: RimSpec, x: number, y: number, w: number, h: number, sc: number, rule: 'nonzero' | 'evenodd', outline: (dx: number, dy: number) => void): void {
  const m = ctx.getTransform();
  const zoom = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  const [ox, oy] = [rim.x * sc, rim.y * sc];
  const away = AWAY / zoom;
  const pad = rim.size * sc + Math.hypot(ox, oy) + 4 / zoom;
  ctx.save();
  ctx.beginPath();
  outline(0, 0);
  ctx.clip(rule);
  ctx.beginPath();
  // Uma folha com o furo da forma, longe dali.
  ctx.rect(x - pad - away, y - pad, w + pad * 2, h + pad * 2);
  outline(-away, 0);
  ctx.shadowColor = rim.color;
  ctx.shadowBlur = rim.size * sc * zoom;
  ctx.shadowOffsetX = m.a * (away + ox) + m.c * oy;
  ctx.shadowOffsetY = m.b * (away + ox) + m.d * oy;
  ctx.fillStyle = '#000';
  ctx.fill('evenodd');
  ctx.restore();
}
