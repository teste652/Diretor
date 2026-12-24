// Pontos de animação em texto: para copiar de uma planilha (ou de um CSV/JSON) e colar numa propriedade, e o contrário.

import { colorToNum, isColorNum, numToColor } from './properties';

/** Quantos pontos entram de uma vez numa propriedade. */
export const KEYS_MAX = 5000;

/**
 * Lê uma lista de [segundos, valor]: JSON ([[0, 10], [0.5, 20]] ou [{"t": 0, "v": 10}]) ou uma linha por ponto, com os
 * dois números separados por tabulação, ponto e vírgula, vírgula ou espaço. Vírgula decimal vale quando não é ela que
 * separa. O valor de uma cor é "#rrggbb". Uma primeira linha só com títulos é ignorada. null: não é uma lista de pontos.
 */
export function parseKeys(text: string): [number, number][] | null {
  const src = text.trim();
  if (!src) return null;
  if (src.startsWith('[')) {
    try {
      const list = JSON.parse(src) as unknown[];
      const out = list.map((k) => {
        const [t, v] = Array.isArray(k) ? k : [(k as { t?: unknown }).t, (k as { v?: unknown }).v];
        return [Number(t), colorToNum(v) ?? Number(v)] as [number, number];
      });
      return clean(out);
    } catch {
      return null;
    }
  }
  const rows = src.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const read = (row: string): [number, number] | null => {
    const parts = /[\t;]/.test(row) ? row.split(/[\t;]/) : /\s/.test(row) ? row.split(/,?\s+/) : row.split(',');
    const nums = parts.map((x) => x.trim()).filter(Boolean).map((x) => colorToNum(x) ?? Number(x.replace(',', '.')));
    return nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1]) ? [nums[0], nums[1]] : null;
  };
  const out = rows.map(read);
  if (out[0] === null && out.length > 1) out.shift();
  return out.some((k) => k === null) ? null : clean(out as [number, number][]);
}

/** Em ordem de tempo, um ponto por instante (o último vale). */
function clean(keys: [number, number][]): [number, number][] | null {
  if (!keys.length || keys.length > KEYS_MAX || keys.some(([t, v]) => !Number.isFinite(t) || !Number.isFinite(v))) return null;
  const at = new Map(keys.map(([t, v]) => [Math.round(t * 1e4) / 1e4, v]));
  return [...at].sort((a, b) => a[0] - b[0]);
}

const n = (x: number) => String(Math.round(x * 1e4) / 1e4);

/** Os pontos em linhas "segundos ⇥ valor", prontos para uma planilha (as cores em #rrggbb). */
export const keysText = (keys: readonly { t: number; v: number }[]): string => keys.map((k) => `${n(k.t)}\t${isColorNum(k.v) ? numToColor(k.v) : n(k.v)}`).join('\n');
