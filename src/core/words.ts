// Palavras com o próprio jeito dentro de um título: a cor e o peso de cada uma, sem separar o texto em vários títulos. Uma
// palavra é contada pela posição dela no texto (0 = a primeira), como nas palavras em destaque.

export interface WordStyle {
  /** A posição da palavra no texto (0 = a primeira). */
  i: number;
  color?: string;
  /** Peso da letra (100 a 1000). */
  weight?: number;
}

export const WORDS_MAX = 100;
const COLOR_MAX = 60;

/** As palavras como ficam guardadas: em ordem, uma vez cada, só as que mudam alguma coisa. null: nenhuma. */
export function normalizeWords(raw: unknown): WordStyle[] | null {
  if (!Array.isArray(raw)) return null;
  const out = new Map<number, WordStyle>();
  for (const v of raw as unknown[]) {
    if (!v || typeof v !== 'object') continue;
    const { i, color, weight } = v as Record<string, unknown>;
    if (!Number.isInteger(i) || (i as number) < 0 || (i as number) >= 500) continue;
    const w: WordStyle = { i: i as number };
    if (typeof color === 'string' && color.trim() && color.length <= COLOR_MAX) w.color = color.trim();
    if (typeof weight === 'number' && Number.isFinite(weight)) w.weight = Math.round(Math.min(1000, Math.max(100, weight)));
    if (w.color !== undefined || w.weight !== undefined) out.set(w.i, w);
    else out.delete(w.i);
  }
  return out.size ? [...out.values()].sort((a, b) => a.i - b.i).slice(0, WORDS_MAX) : null;
}

/** O que está errado numa lista de palavras pedida (vazio: nada). */
export function wordErrors(raw: unknown, isColor: (v: string) => boolean): string[] {
  if (!Array.isArray(raw) || raw.length > WORDS_MAX) return [`words: lista de até ${WORDS_MAX} palavras, cada uma {"i": posição (0 = a primeira), "color"?, "weight"?}.`];
  const out: string[] = [];
  for (const v of raw as unknown[]) {
    const w = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    if (!Number.isInteger(w.i) || (w.i as number) < 0 || (w.i as number) >= 500) out.push('words[].i é a posição da palavra no texto (0 = a primeira).');
    if (w.color !== undefined && (typeof w.color !== 'string' || !isColor(w.color.trim()))) out.push('words[].color deve ser uma cor CSS.');
    if (w.weight !== undefined && (typeof w.weight !== 'number' || w.weight < 100 || w.weight > 1000)) out.push('words[].weight vai de 100 a 1000.');
    for (const k of Object.keys(w)) if (!['i', 'color', 'weight'].includes(k)) out.push(`words[].${k} não existe (use i, color, weight).`);
  }
  return [...new Set(out)];
}

/** A lista com uma mudança nas palavras `at` (undefined num campo tira ele). */
export function setWords(cur: WordStyle[] | undefined, at: number[], patch: { color?: string; weight?: number } | null): WordStyle[] {
  const by = new Map((cur ?? []).map((w) => [w.i, w]));
  for (const i of at) by.set(i, patch ? { ...by.get(i), ...patch, i } : { i });
  return normalizeWords([...by.values()]) ?? [];
}

/** As palavras de um texto, na ordem (a mesma conta do desenho). */
export const textWords = (text: string): string[] => text.split(/\s+/).filter(Boolean);
