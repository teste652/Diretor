// Os ajustes do recorte automático da pessoa que não são da borda pronta: como a IA olha o vídeo (Capricho, Clarear só
// para a IA; ver src/core/cutoutVariant.ts) e as regras por cor (cabelo, fundo), aplicadas na hora de desenhar
// (src/core/matteEdge.ts).

/** Uma cor escolhida no vídeo e quanto a cor pode mudar (0 a 100) e ainda contar. */
export interface TuneColor {
  /** #rrggbb. */
  color: string;
  tol: number;
}

export interface CutoutTune {
  /** Capricho: a IA olha só o pedaço que aparece, no tamanho do vídeo final, indo e voltando no tempo. */
  fine?: boolean;
  /** Clarear só para a IA (0 a 100): cena escura. O vídeo não muda. */
  light?: number;
  /** Borda firme (0 a 100): o meio-termo entre pessoa e fundo vira um ou outro. */
  firm?: number;
  /** Tirar franja (0 a 100): o véu meio transparente em volta do cabelo solto deixa de ser pessoa; o que é firme fica. */
  trim?: number;
  /** Fechar vãos (px do vídeo final): buracos pequenos dentro do cabelo. */
  fill?: number;
  /** Perto da borda, esta cor é pessoa (o cabelo). */
  hair?: TuneColor;
  /** Perto da borda, esta cor é fundo (a parede, o verde das folhas). */
  skip?: TuneColor;
}

export const TUNE_KEYS = ['fine', 'light', 'firm', 'trim', 'fill', 'hair', 'skip'] as const;
export const TUNE_FILL_MAX = 30;
const HEX = /^#[0-9a-f]{6}$/i;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Arruma o que veio do projeto ou de uma operação (undefined: nada ligado). */
export function normalizeTune(v: unknown): CutoutTune | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const out: CutoutTune = {};
  if (o.fine === true) out.fine = true;
  if (isNum(o.light) && o.light > 0) out.light = Math.round(clamp(o.light, 0, 100));
  if (isNum(o.firm) && o.firm > 0) out.firm = Math.round(clamp(o.firm, 0, 100));
  if (isNum(o.trim) && o.trim > 0) out.trim = Math.round(clamp(o.trim, 0, 100));
  if (isNum(o.fill) && o.fill > 0) out.fill = r1(clamp(o.fill, 0, TUNE_FILL_MAX));
  for (const k of ['hair', 'skip'] as const) {
    const c = o[k] as { color?: unknown; tol?: unknown } | null | undefined;
    if (c && typeof c === 'object' && typeof c.color === 'string' && HEX.test(c.color)) out[k] = { color: c.color.toLowerCase(), tol: Math.round(clamp(isNum(c.tol) ? c.tol : 25, 1, 100)) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** O que está errado num `cutoutTune` de operação (null: tudo certo). */
export function tuneError(v: unknown): string | null {
  if (v === null) return null;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'cutoutTune deve ser {"fine"?, "light"?, "firm"?, "trim"?, "fill"?, "hair"?, "skip"?} ou null (tira todos).';
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (!(TUNE_KEYS as readonly string[]).includes(k)) return `cutoutTune.${k} não existe (use ${TUNE_KEYS.join(', ')}).`;
    if (x === null) continue;
    if (k === 'fine' && typeof x !== 'boolean') return 'cutoutTune.fine deve ser true ou false.';
    if ((k === 'light' || k === 'firm' || k === 'trim') && !(isNum(x) && x >= 0 && x <= 100)) return `cutoutTune.${k} vai de 0 a 100.`;
    if (k === 'fill' && !(isNum(x) && x >= 0 && x <= TUNE_FILL_MAX)) return `cutoutTune.fill vai de 0 a ${TUNE_FILL_MAX} (px do vídeo final).`;
    if (k === 'hair' || k === 'skip') {
      const c = x as { color?: unknown; tol?: unknown };
      if (typeof c !== 'object' || typeof c.color !== 'string' || !HEX.test(c.color) || (c.tol !== undefined && !(isNum(c.tol) && c.tol >= 1 && c.tol <= 100))) return `cutoutTune.${k} deve ser {"color":"#rrggbb","tol"?: 1 a 100}.`;
    }
  }
  return null;
}

/** Junta uma mudança aos ajustes de agora (null num campo tira ele; null no lugar de tudo tira todos). */
export const mergeTune = (cur: CutoutTune | undefined, change: Partial<Record<keyof CutoutTune, unknown>> | null): CutoutTune | undefined => (change === null ? undefined : normalizeTune({ ...cur, ...change }));
