// Palavras com o próprio jeito dentro de um título: a cor e o peso de cada uma, sem separar o texto em vários títulos. Uma
// palavra é contada pela posição dela no texto (0 = a primeira), como nas palavras em destaque.

import { graphemes } from './typing';

export interface WordStyle {
  /** A posição da palavra no texto (0 = a primeira). */
  i: number;
  color?: string;
  /** Peso da letra (100 a 1000). */
  weight?: number;
  /** Trechos da palavra com outra cor: da letra `from` até a `to` (0 = a primeira, as duas entram). Valem por cima de `color`. */
  letters?: LetterColor[];
}
export interface LetterColor {
  from: number;
  to: number;
  color: string;
}

export const WORDS_MAX = 100;
const COLOR_MAX = 60;
/** Trechos coloridos numa palavra, e até que letra. */
export const LETTERS_MAX = 40;
const LETTER_MAX = 200;

/** Os trechos coloridos arrumados: em ordem, sem um por cima do outro (o último vale) e juntos quando a cor é a mesma. */
function normalizeLetters(raw: unknown): LetterColor[] {
  if (!Array.isArray(raw)) return [];
  const by: (string | undefined)[] = [];
  for (const v of raw.slice(0, LETTERS_MAX) as unknown[]) {
    const { from, to, color } = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    if (!Number.isInteger(from) || !Number.isInteger(to) || (from as number) < 0 || (to as number) < (from as number) || (to as number) >= LETTER_MAX) continue;
    if (typeof color !== 'string' || !color.trim() || color.length > COLOR_MAX) continue;
    for (let i = from as number; i <= (to as number); i++) by[i] = color.trim();
  }
  const out: LetterColor[] = [];
  for (let i = 0; i < by.length; i++) {
    const color = by[i];
    if (!color) continue;
    const last = out.at(-1);
    if (last && last.to === i - 1 && last.color === color) last.to = i;
    else out.push({ from: i, to: i, color });
  }
  return out.slice(0, LETTERS_MAX);
}

/** A cor da letra `at` da palavra (0 = a primeira). undefined: nem a letra nem a palavra têm cor própria. */
export const letterColor = (w: WordStyle | undefined, at: number): string | undefined => w?.letters?.find((l) => at >= l.from && at <= l.to)?.color ?? w?.color;

/** A palavra em pedaços seguidos da mesma cor (`color` undefined: a cor comum), com a letra em que cada um começa. */
export function colorRuns(text: string, w: WordStyle | undefined): { text: string; before: string; color?: string }[] {
  if (!w?.letters?.length) return [{ text, before: '', ...(w?.color ? { color: w.color } : {}) }];
  const out: { text: string; before: string; color?: string }[] = [];
  let before = '';
  graphemes(text).forEach((ch, i) => {
    const color = letterColor(w, i);
    const last = out.at(-1);
    if (last && last.color === color) last.text += ch;
    else out.push({ text: ch, before, ...(color ? { color } : {}) });
    before += ch;
  });
  return out;
}

/** As palavras como ficam guardadas: em ordem, uma vez cada, só as que mudam alguma coisa. null: nenhuma. */
export function normalizeWords(raw: unknown): WordStyle[] | null {
  if (!Array.isArray(raw)) return null;
  const out = new Map<number, WordStyle>();
  for (const v of raw as unknown[]) {
    if (!v || typeof v !== 'object') continue;
    const { i, color, weight, letters } = v as Record<string, unknown>;
    if (!Number.isInteger(i) || (i as number) < 0 || (i as number) >= 500) continue;
    const w: WordStyle = { i: i as number };
    if (typeof color === 'string' && color.trim() && color.length <= COLOR_MAX) w.color = color.trim();
    if (typeof weight === 'number' && Number.isFinite(weight)) w.weight = Math.round(Math.min(1000, Math.max(100, weight)));
    const own = normalizeLetters(letters);
    if (own.length) w.letters = own;
    if (w.color !== undefined || w.weight !== undefined || w.letters) out.set(w.i, w);
    else out.delete(w.i);
  }
  return out.size ? [...out.values()].sort((a, b) => a.i - b.i).slice(0, WORDS_MAX) : null;
}

/** O que está errado numa lista de palavras pedida (vazio: nada). */
export function wordErrors(raw: unknown, isColor: (v: string) => boolean): string[] {
  if (!Array.isArray(raw) || raw.length > WORDS_MAX) return [`words: lista de até ${WORDS_MAX} palavras, cada uma {"i": posição (0 = a primeira), "color"?, "weight"?, "letters"?}.`];
  const out: string[] = [];
  for (const v of raw as unknown[]) {
    const w = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    if (!Number.isInteger(w.i) || (w.i as number) < 0 || (w.i as number) >= 500) out.push('words[].i é a posição da palavra no texto (0 = a primeira).');
    if (w.color !== undefined && (typeof w.color !== 'string' || !isColor(w.color.trim()))) out.push('words[].color deve ser uma cor CSS.');
    if (w.weight !== undefined && (typeof w.weight !== 'number' || w.weight < 100 || w.weight > 1000)) out.push('words[].weight vai de 100 a 1000.');
    if (w.letters !== undefined) {
      const ok = (l: unknown): boolean => {
        const x = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
        return Number.isInteger(x.from) && Number.isInteger(x.to) && (x.from as number) >= 0 && (x.to as number) >= (x.from as number) && (x.to as number) < LETTER_MAX && typeof x.color === 'string' && isColor(x.color.trim()) && Object.keys(x).every((k) => ['from', 'to', 'color'].includes(k));
      };
      if (!Array.isArray(w.letters) || w.letters.length > LETTERS_MAX || !w.letters.every(ok)) out.push(`words[].letters: lista de até ${LETTERS_MAX} trechos {"from","to" (letras da palavra, 0 = a primeira, as duas entram),"color"}.`);
    }
    for (const k of Object.keys(w)) if (!['i', 'color', 'weight', 'letters'].includes(k)) out.push(`words[].${k} não existe (use i, color, weight, letters).`);
  }
  return [...new Set(out)];
}

/** A lista com uma mudança nas palavras `at` (undefined num campo tira ele). */
export function setWords(cur: WordStyle[] | undefined, at: number[], patch: { color?: string; weight?: number } | null): WordStyle[] {
  const by = new Map((cur ?? []).map((w) => [w.i, w]));
  for (const i of at) by.set(i, patch ? { ...by.get(i), ...patch, i } : { i });
  return normalizeWords([...by.values()]) ?? [];
}

/** A lista com as letras `at` da palavra `i` na cor `color` (null: voltam à cor da palavra). */
export function setLetters(cur: WordStyle[] | undefined, i: number, at: number[], color: string | null): WordStyle[] {
  const { letters = [], ...w } = cur?.find((x) => x.i === i) ?? { i };
  const by = new Map<number, string>();
  for (const l of letters) for (let k = l.from; k <= l.to; k++) by.set(k, l.color);
  for (const k of at) color ? by.set(k, color) : by.delete(k);
  const next = normalizeLetters([...by].sort((a, b) => a[0] - b[0]).reduce<LetterColor[]>((out, [k, c]) => {
    const last = out.at(-1);
    if (last && last.to === k - 1 && last.color === c) last.to = k;
    else out.push({ from: k, to: k, color: c });
    return out;
  }, []));
  return normalizeWords([...(cur ?? []).filter((x) => x.i !== i), next.length ? { ...w, letters: next } : w]) ?? [];
}

/** As palavras de um texto, na ordem (a mesma conta do desenho). */
export const textWords = (text: string): string[] => text.split(/\s+/).filter(Boolean);
