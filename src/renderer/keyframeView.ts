// Contas da área de keyframes (Alt+K): a janela de tempo que aparece (zoom), os traços da régua, a escala do
// gráfico e os pontos que ficam grudados na tela (amontoados). Tudo em segundos do clipe (0 = começo do clipe).

/** O pedaço do clipe que aparece: de `t0` a `t1` (s, relativos ao começo do clipe). */
export type Win = { t0: number; t1: number };

/** O mais perto que o zoom chega: 0,04 s na largura toda (mais que um quadro a 30 FPS). */
export const MIN_WIN = 0.04;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** O clipe inteiro. */
export function fullWin(span: number): Win {
  return { t0: 0, t1: Math.max(0.01, span) };
}

/** A janela dentro do clipe, nem mais larga que ele nem mais estreita que o zoom máximo. */
export function clampWin(w: Win, span: number): Win {
  const total = Math.max(0.01, span);
  const width = clamp(w.t1 - w.t0, Math.min(MIN_WIN, total), total);
  const t0 = clamp(w.t0, 0, total - width);
  return { t0, t1: t0 + width };
}

/** Zoom com `anchor` (s) parado no mesmo lugar da tela: `factor` maior que 1 aproxima. */
export function zoomWin(w: Win, span: number, factor: number, anchor: number): Win {
  const total = Math.max(0.01, span);
  const old = w.t1 - w.t0;
  const width = clamp(old / factor, Math.min(MIN_WIN, total), total);
  const r = old > 0 ? clamp((anchor - w.t0) / old, 0, 1) : 0.5;
  const t0 = anchor - r * width;
  return clampWin({ t0, t1: t0 + width }, total);
}

/** Anda `dt` segundos para o lado (sem sair do clipe). */
export function panWin(w: Win, span: number, dt: number): Win {
  return clampWin({ t0: w.t0 + dt, t1: w.t1 + dt }, span);
}

export const isZoomed = (w: Win, span: number) => w.t1 - w.t0 < Math.max(0.01, span) - 1e-6;

/**
 * A janela que separa os pontos de um amontoado: o amontoado no meio, ocupando uns 60% da largura. Pontos muito
 * desiguais podem precisar de mais um clique (o pedaço que continua grudado vira outro amontoado menor).
 */
export function spreadWin(times: number[], span: number): Win {
  const lo = Math.min(...times);
  const hi = Math.max(...times);
  const width = Math.max(MIN_WIN, (hi - lo) * 1.6);
  const mid = (lo + hi) / 2;
  return clampWin({ t0: mid - width / 2, t1: mid + width / 2 }, span);
}

/** Pontos que ficam a menos de `gap` px um do outro (em cadeia) viram um amontoado só, desenhado no meio deles. */
export function clusterByPx<K extends { t: number }>(keys: K[], xOf: (t: number) => number, gap: number): { keys: K[]; x: number }[] {
  const sorted = [...keys].sort((a, b) => a.t - b.t);
  const out: { keys: K[]; x0: number; x1: number }[] = [];
  for (const k of sorted) {
    const x = xOf(k.t);
    const last = out.at(-1);
    if (last && x - last.x1 < gap) {
      last.keys.push(k);
      last.x1 = x;
    } else out.push({ keys: [k], x0: x, x1: x });
  }
  return out.map((c) => ({ keys: c.keys, x: (c.x0 + c.x1) / 2 }));
}

/** Casas decimais que mostram o passo `step` sem arredondar (0,25 → 2; 0,5 → 1; 2 → 0). */
export function decimalsOf(step: number): number {
  for (let d = 0; d < 4; d++) {
    const n = step * 10 ** d;
    if (Math.abs(n - Math.round(n)) < 1e-6) return d;
  }
  return 4;
}

const TIME_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];

/** Traços da régua do tempo: o menor passo com pelo menos `minGap` px entre dois rótulos. */
export function timeTicks(w: Win, px: number, minGap = 64): { step: number; ticks: number[] } {
  const pps = px / Math.max(1e-6, w.t1 - w.t0);
  const step = TIME_STEPS.find((s) => s * pps >= minGap) ?? TIME_STEPS[TIME_STEPS.length - 1];
  const ticks: number[] = [];
  for (let k = Math.ceil(w.t0 / step - 1e-9); k * step <= w.t1 + 1e-9; k++) ticks.push(Math.round(k * step * 1e4) / 1e4 + 0);
  return { step, ticks };
}

/** Número com vírgula (como no Brasil), com no máximo `digits` casas e sem zeros sobrando. */
export function fmtNum(v: number, digits: number): string {
  const fixed = (Math.abs(v) < 10 ** -digits / 2 ? 0 : v).toFixed(digits);
  const trimmed = digits > 0 ? fixed.replace(/\.?0+$/, '') : fixed;
  return trimmed.replace('.', ',').replace(/^-0$/, '0');
}

/** Tempo da régua: "1,5 s". */
export function fmtSec(t: number, step = 0.01): string {
  return `${fmtNum(t, Math.max(decimalsOf(step), 0))} s`;
}

/** Valor com a unidade da propriedade: "120 px", "45°", "80%", "1,2×". */
export function fmtVal(v: number, unit: string, digits = 2): string {
  const n = fmtNum(v, digits);
  if (!unit) return n;
  return unit === '°' || unit === '%' || unit === '×' ? `${n}${unit}` : `${n} ${unit}`;
}

/** O passo "redondo" (1, 2, 2,5 ou 5 vezes uma potência de 10) mais perto de `raw`. */
export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 2.25 ? 2 : f < 3.5 ? 2.5 : f < 7.5 ? 5 : 10) * p;
}

/** A escala do gráfico: do menor ao maior valor, com folga em cima e embaixo; uma linha reta ganha uma faixa em volta. */
export function valueRange(values: number[]): { lo: number; hi: number } {
  const finite = values.filter((v) => Number.isFinite(v));
  let lo = finite.length ? Math.min(...finite) : 0;
  let hi = finite.length ? Math.max(...finite) : 1;
  if (hi - lo < 1e-6) {
    const pad = Math.max(1, Math.abs(lo) * 0.1);
    lo -= pad;
    hi += pad;
  }
  const m = (hi - lo) * 0.12;
  return { lo: lo - m, hi: hi + m };
}

/** Traços do eixo dos valores: uns `count` rótulos redondos entre `lo` e `hi`. */
export function valueTicks(lo: number, hi: number, count = 4): { step: number; ticks: number[] } {
  const step = niceStep((hi - lo) / Math.max(1, count));
  const ticks: number[] = [];
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + 1e-9; k++) ticks.push(Math.round(k * step * 1e6) / 1e6 + 0);
  return { step, ticks };
}

/** O valor arrastado no passo da propriedade (1 px, 0,01...), sem sair dos limites dela. */
export function snapValue(v: number, step: number | undefined, min?: number, max?: number): number {
  const s = step && step > 0 ? step : 0.001;
  const snapped = Math.round(v / s) * s;
  const fixed = Number(snapped.toFixed(Math.min(6, decimalsOf(s))));
  return clamp(fixed, min ?? -Infinity, max ?? Infinity);
}
