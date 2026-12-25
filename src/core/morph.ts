// Uma frase virando a outra ("Virar a próxima frase"): a passagem entre dois títulos comuns, calculada a partir do
// texto dos dois. As letras que existem nas duas frases andam até o lugar novo; as que sobram sobem e somem
// desfocadas; as que faltam nascem de baixo. Fica guardado no título de DESTINO (`TitleClip.morph`), que aponta para
// o de origem: mudou o texto, a fonte ou o tamanho de qualquer um dos dois, a passagem se refaz sozinha no desenho.
//
// Aqui: os números, a conferência e a conta (quais letras ficam, e quando cada uma começa). O desenho mede as letras
// e usa esta conta: layoutText (render.ts) monta o quadro e textFxRender.ts desenha.

import type { Curve, Easing, Project } from './model';
import { clipsEpoch } from './epoch';
import { WAVE_EASINGS } from './waveSpec';

export type MorphOrder = 'left' | 'right' | 'middle';
export const MORPH_ORDERS: MorphOrder[] = ['left', 'right', 'middle'];

export interface MorphSpec {
  /** O título de origem (a frase de antes). */
  from: string;
  /** Começo: quantos segundos depois do início deste título (até lá, quem aparece é a frase de antes). */
  delay: number;
  /** Letras que ficam: as letras iguais andam até o lugar novo. Desligado: todas saem e todas entram. */
  keep: boolean;
  /** Distância máxima (px, na horizontal) para uma letra andar; mais longe que isso, ela sai e outra entra. */
  reach: number;
  /** Letras que ficam: espera, duração e curva. */
  stayWait: number;
  stayTime: number;
  stayEase: Easing;
  stayCurve?: Curve;
  /** Letras que saem: duração, atraso pela posição (s a cada 1000 px), subida (% da letra), desfoque (px) e curva. */
  leaveTime: number;
  leaveStep: number;
  leaveRise: number;
  leaveBlur: number;
  leaveEase: Easing;
  leaveCurve?: Curve;
  /** Letras que entram: espera, duração, atraso pela posição e por linha, de quanto abaixo vêm (% da letra), desfoque e curva. */
  enterWait: number;
  enterTime: number;
  enterStep: number;
  enterLine: number;
  enterRise: number;
  enterBlur: number;
  enterEase: Easing;
  enterCurve?: Curve;
  /** De onde o atraso pela posição conta: da borda esquerda, da direita ou do meio para as pontas. */
  order: MorphOrder;
  /** A cor das letras que ficam se mistura da antiga para a nova. */
  mix: boolean;
}

/** Os números do anúncio (cada passagem termina em cerca de 0,95 s). A curva de quem sai é a quadrática que acelera. */
export const DEFAULT_MORPH: Omit<MorphSpec, 'from'> = {
  delay: 0,
  keep: true,
  reach: 260,
  stayWait: 0.02,
  stayTime: 0.48,
  stayEase: 'easeInOut',
  leaveTime: 0.24,
  leaveStep: 0.1,
  leaveRise: 36,
  leaveBlur: 8,
  leaveEase: 'custom',
  leaveCurve: [0.11, 0, 0.5, 0],
  enterWait: 0.17,
  enterTime: 0.46,
  enterStep: 0.26,
  enterLine: 0.07,
  enterRise: 42,
  enterBlur: 9,
  enterEase: 'easeOut',
  order: 'left',
  mix: true,
};

export const MORPH_LIMITS = {
  delay: [0, 30],
  reach: [0, 2000],
  stayWait: [0, 5],
  stayTime: [0, 5],
  leaveTime: [0.05, 5],
  leaveStep: [0, 2],
  leaveRise: [-300, 300],
  leaveBlur: [0, 100],
  enterWait: [0, 5],
  enterTime: [0, 5],
  enterStep: [0, 2],
  enterLine: [0, 2],
  enterRise: [-300, 300],
  enterBlur: [0, 100],
} as const;
export type MorphNumber = keyof typeof MORPH_LIMITS;
const NUMBERS = Object.keys(MORPH_LIMITS) as MorphNumber[];
const PARTS = ['stay', 'leave', 'enter'] as const;
export type MorphPart = (typeof PARTS)[number];
export const MORPH_EASINGS = WAVE_EASINGS;
export const MORPH_KEYS = ['from', 'keep', 'order', 'mix', ...NUMBERS, ...PARTS.flatMap((k) => [`${k}Ease`, `${k}Curve`])];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isCurve = (c: unknown): c is Curve => Array.isArray(c) && c.length === 4 && c.every(isNum) && c[0] >= 0 && c[0] <= 1 && c[2] >= 0 && c[2] <= 1 && c[1] >= -1 && c[1] <= 2 && c[3] >= -1 && c[3] <= 2;

/** A passagem lida do projeto ou de uma mudança (por cima de `base`). undefined: sem o título de origem. */
export function normalizeMorph(raw: unknown, base?: MorphSpec): MorphSpec | undefined {
  if (!isObj(raw)) return base;
  const out: MorphSpec = { ...DEFAULT_MORPH, from: '', ...base };
  if (typeof raw.from === 'string' && raw.from) out.from = raw.from;
  if (!out.from) return undefined;
  for (const k of NUMBERS) if (isNum(raw[k])) out[k] = Math.round(Math.min(MORPH_LIMITS[k][1], Math.max(MORPH_LIMITS[k][0], raw[k] as number)) * 1000) / 1000;
  for (const k of ['keep', 'mix'] as const) if (typeof raw[k] === 'boolean') out[k] = raw[k] as boolean;
  if (MORPH_ORDERS.includes(raw.order as MorphOrder)) out.order = raw.order as MorphOrder;
  for (const part of PARTS) {
    const [e, c] = [`${part}Ease`, `${part}Curve`] as [`${MorphPart}Ease`, `${MorphPart}Curve`];
    if (typeof raw[e] === 'string' && MORPH_EASINGS.includes(raw[e] as Easing)) out[e] = raw[e] as Easing;
    if (isCurve(raw[c])) {
      out[c] = [...(raw[c] as Curve)] as Curve;
      if (raw[e] === undefined) out[e] = 'custom';
    }
    if (out[e] !== 'custom') delete out[c];
    else if (!out[c]) out[c] = [0.42, 0, 0.58, 1];
  }
  return out;
}

/** O que está errado numa passagem nova ou numa mudança (`whole`: tem de trazer o título de origem). Vazio: nada. */
export function morphErrors(raw: unknown, whole: boolean): string[] {
  if (!isObj(raw)) return ['morph deve ser {"from":<id do título de antes>, ...} ou null (tira).'];
  const e: string[] = [];
  for (const k of Object.keys(raw)) if (!MORPH_KEYS.includes(k)) e.push(`morph.${k} não existe (use ${MORPH_KEYS.join(', ')}).`);
  if (raw.from === undefined ? whole : typeof raw.from !== 'string' || !raw.from) e.push('morph.from é o id do título de antes (a frase que vira esta).');
  for (const k of NUMBERS) if (raw[k] !== undefined && (!isNum(raw[k]) || (raw[k] as number) < MORPH_LIMITS[k][0] || (raw[k] as number) > MORPH_LIMITS[k][1])) e.push(`morph.${k} vai de ${MORPH_LIMITS[k][0]} a ${MORPH_LIMITS[k][1]}.`);
  for (const k of ['keep', 'mix'] as const) if (raw[k] !== undefined && typeof raw[k] !== 'boolean') e.push(`morph.${k} deve ser true ou false.`);
  if (raw.order !== undefined && !MORPH_ORDERS.includes(raw.order as MorphOrder)) e.push(`morph.order: ${MORPH_ORDERS.join(', ')}.`);
  for (const part of PARTS) {
    if (raw[`${part}Ease`] !== undefined && !MORPH_EASINGS.includes(raw[`${part}Ease`] as Easing)) e.push(`morph.${part}Ease: ${MORPH_EASINGS.join(', ')}.`);
    if (raw[`${part}Curve`] !== undefined && !isCurve(raw[`${part}Curve`])) e.push(`morph.${part}Curve: [x1, y1, x2, y2] como o cubic-bezier do CSS (x de 0 a 1, y de −1 a 2).`);
  }
  return e;
}

// ---------- quem nasce de quem ----------

/** Quando a passagem do título começa (s da linha do tempo). */
export const morphStart = (c: { start: number; morph?: MorphSpec }): number => c.start + (c.morph?.delay ?? 0);

/**
 * De cada título de antes, quando a frase seguinte começa a nascer dele (ele some nessa hora). Guardado pela lista de
 * camadas, como as ondas: as operações mudam a lista no lugar e avisam.
 */
const sources = new WeakMap<Project['clips'], { epoch: number; n: number; at: Map<string, number> }>();
export function morphSources(p: Project): Map<string, number> {
  const had = sources.get(p.clips);
  if (had && had.epoch === clipsEpoch() && had.n === p.clips.length) return had.at;
  const at = new Map<string, number>();
  for (const c of p.clips) if (c.kind === 'title' && c.morph) at.set(c.morph.from, Math.min(at.get(c.morph.from) ?? Infinity, morphStart(c)));
  sources.set(p.clips, { epoch: clipsEpoch(), n: p.clips.length, at });
  return at;
}
/** O projeto tem alguma frase virando outra? */
export const hasMorphs = (p: Project): boolean => morphSources(p).size > 0;

// ---------- a conta ----------

/** Uma letra visível de uma das frases: a letra, a linha e o meio dela na tela (px do projeto). */
export interface MorphGlyph {
  ch: string;
  line: number;
  x: number;
  y: number;
}

/**
 * As letras que ficam: linha com linha, a maior sequência de letras iguais na mesma ordem (LCS), diferenciando
 * maiúsculas de minúsculas, e só ligando duas letras a menos de `reach` px uma da outra na horizontal. Devolve os pares
 * [posição em `a`, posição em `b`].
 */
export function matchLetters(a: readonly MorphGlyph[], b: readonly MorphGlyph[], reach: number): [number, number][] {
  const out: [number, number][] = [];
  const lines = Math.max(-1, ...a.map((g) => g.line), ...b.map((g) => g.line)) + 1;
  for (let line = 0; line < lines; line++) {
    const A = a.map((g, i) => ({ g, i })).filter((x) => x.g.line === line);
    const B = b.map((g, i) => ({ g, i })).filter((x) => x.g.line === line);
    const same = (i: number, j: number) => A[i].g.ch === B[j].g.ch && Math.abs(A[i].g.x - B[j].g.x) < reach;
    // len[i][j]: o tamanho da maior sequência a partir da letra i de A e da letra j de B.
    const len = Array.from({ length: A.length + 1 }, () => new Array<number>(B.length + 1).fill(0));
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) len[i][j] = same(i, j) ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    for (let i = 0, j = 0; i < A.length && j < B.length; ) {
      if (same(i, j) && len[i][j] === len[i + 1][j + 1] + 1) out.push([A[i++].i, B[j++].i]);
      else if (len[i + 1][j] >= len[i][j + 1]) i++;
      else j++;
    }
  }
  return out;
}

export interface MorphPlan {
  /** As que ficam: a letra de antes, a de agora e quando começa a andar (s desde o começo da passagem). */
  stay: { a: number; b: number; at: number }[];
  /** As que saem (posição em `a`) e as que entram (posição em `b`), e quando cada uma começa. */
  leave: { a: number; at: number }[];
  enter: { b: number; at: number }[];
  /** Quando a última letra chega (s): daí em diante o título é desenhado parado. */
  total: number;
}

/**
 * Quem fica, quem sai, quem entra e quando cada letra começa. O atraso pela posição conta da borda do texto
 * (`spanA` e `spanB`: a borda esquerda e a direita de cada frase na tela; sem elas, a primeira e a última letra).
 */
export function morphPlan(m: MorphSpec, a: readonly MorphGlyph[], b: readonly MorphGlyph[], spanA?: readonly [number, number], spanB?: readonly [number, number]): MorphPlan {
  const pairs = m.keep ? matchLetters(a, b, m.reach) : [];
  const [keptA, keptB] = [new Set(pairs.map((x) => x[0])), new Set(pairs.map((x) => x[1]))];
  const edge = (list: readonly MorphGlyph[], span?: readonly [number, number]) => {
    const xs = list.map((g) => g.x);
    const [l, r] = span ?? (xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 0]);
    return (x: number) => Math.max(0, m.order === 'right' ? r - x : m.order === 'middle' ? Math.abs(x - (l + r) / 2) : x - l) / 1000;
  };
  const [posA, posB] = [edge(a, spanA), edge(b, spanB)];
  const stay = pairs.map(([i, j]) => ({ a: i, b: j, at: m.stayWait }));
  const leave = a.flatMap((g, i) => (keptA.has(i) ? [] : [{ a: i, at: m.leaveStep * posA(g.x) }]));
  const enter = b.flatMap((g, j) => (keptB.has(j) ? [] : [{ b: j, at: m.enterWait + m.enterStep * posB(g.x) + m.enterLine * g.line }]));
  const total = Math.max(0, ...stay.map((s) => s.at + m.stayTime), ...leave.map((s) => s.at + m.leaveTime), ...enter.map((s) => s.at + m.enterTime));
  return { stay, leave, enter, total };
}

/** A mistura de duas cores #rrggbb (`u` de 0 a 1). null: alguma não é #rrggbb. */
export function mixHex(a: string, b: string, u: number): string | null {
  const read = (s: string) => {
    const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim())?.[1];
    if (!h) return null;
    const f = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16));
  };
  const [x, y] = [read(a), read(b)];
  if (!x || !y) return null;
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * Math.min(1, Math.max(0, u))).toString(16).padStart(2, '0')).join('')}`;
}
