// Onda em círculo: uma transição entre duas cenas (duas camadas ou dois grupos, de qualquer tipo) que continuam vivas.
// Um círculo cresce a partir de um ponto: dentro dele aparece a cena que entra, fora continua a que sai, e um anel de
// luz anda na borda. A onda é uma forma (`ShapeClip.wave`) na linha do tempo: o começo e a duração dela são os da
// transição, a Posição dela é o centro (com ◆), e as duas cenas não guardam nada (o desenho procura as ondas do
// projeto: src/core/waves.ts e render.ts). Uma mesma cena pode entrar por uma onda e sair por outra.
//
// Só os números e a conferência ficam aqui (sem importar o resto do modelo, que lê este arquivo).

import type { Curve, Easing } from './model';

export interface WaveSpec {
  /** A cena que sai e a que entra: o id de uma camada ou de um grupo. */
  out: string;
  in: string;
  /** O centro segue o meio desta camada (a Posição da onda soma por cima). */
  follow?: string;
  /** Raio final (px). 0: sozinho, até o anel passar do canto mais distante do quadro. */
  radius: number;
  /** A curva do raio, do começo ao fim da onda. */
  ease: Easing;
  curve?: Curve;
  /** Borda suave do recorte (px). */
  soft: number;
  /** O anel de luz: ligado, largura para dentro e para fora da borda (px), a cor do brilho e a do miolo, e a força (%). */
  ring: boolean;
  inner: number;
  outer: number;
  glow: string;
  core: string;
  power: number;
  /** Fechar: o círculo começa grande e fecha (a cena que sai fica dentro dele). */
  close?: boolean;
}

export const DEFAULT_WAVE: Omit<WaveSpec, 'out' | 'in'> = { radius: 0, ease: 'custom', curve: [0.65, 0, 0.35, 1], soft: 0, ring: true, inner: 150, outer: 110, glow: '#8f88ff', core: '#ebe9ff', power: 100 };
export const WAVE_DURATION = 0.95;
export const WAVE_DURATION_LIMITS = [0.1, 4] as const;
export const WAVE_LIMITS = { radius: [0, 10_000], soft: [0, 200], inner: [0, 400], outer: [0, 400], power: [0, 100] } as const;
export const WAVE_KEYS = ['out', 'in', 'follow', 'radius', 'ease', 'curve', 'soft', 'ring', 'inner', 'outer', 'glow', 'core', 'power', 'close'] as const;
/** As curvas que valem para o raio (o que fica parado ou depende do tamanho não faz sentido aqui). */
export const WAVE_EASINGS: Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'strongInOut', 'softLand', 'backOut', 'backIn', 'backInOut', 'spring', 'elastic', 'bounce', 'custom'];

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const hex6 = (v: string) => (v.length === 4 ? `#${[...v.slice(1)].map((x) => x + x).join('')}` : v).toLowerCase();
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isCurve = (c: unknown): c is Curve => Array.isArray(c) && c.length === 4 && c.every(isNum) && c[0] >= 0 && c[0] <= 1 && c[2] >= 0 && c[2] <= 1 && c[1] >= -1 && c[1] <= 2 && c[3] >= -1 && c[3] <= 2;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** A onda lida do projeto ou de uma mudança (por cima de `base`). undefined: faltam as duas cenas. */
export function normalizeWave(raw: unknown, base?: WaveSpec): WaveSpec | undefined {
  if (!isObj(raw)) return base;
  const out: WaveSpec = { ...DEFAULT_WAVE, out: '', in: '', ...base };
  for (const k of ['out', 'in'] as const) if (typeof raw[k] === 'string' && raw[k]) out[k] = raw[k] as string;
  if (!out.out || !out.in) return undefined;
  if (raw.follow === null || raw.follow === '') delete out.follow;
  else if (typeof raw.follow === 'string') out.follow = raw.follow;
  for (const k of Object.keys(WAVE_LIMITS) as (keyof typeof WAVE_LIMITS)[]) if (isNum(raw[k])) out[k] = r2(Math.min(WAVE_LIMITS[k][1], Math.max(WAVE_LIMITS[k][0], raw[k] as number)));
  if (typeof raw.ease === 'string' && WAVE_EASINGS.includes(raw.ease as Easing)) out.ease = raw.ease as Easing;
  if (isCurve(raw.curve)) {
    out.curve = [...raw.curve] as Curve;
    if (raw.ease === undefined) out.ease = 'custom';
  }
  if (out.ease !== 'custom') delete out.curve;
  else if (!out.curve) out.curve = [...DEFAULT_WAVE.curve!] as Curve;
  if (typeof raw.ring === 'boolean') out.ring = raw.ring;
  for (const k of ['glow', 'core'] as const) if (typeof raw[k] === 'string' && HEX.test((raw[k] as string).trim())) out[k] = hex6((raw[k] as string).trim());
  if (raw.close === true) out.close = true;
  else if (raw.close === false || raw.close === null) delete out.close;
  return out;
}

/** O que está errado numa onda nova ou numa mudança (`whole`: tem de trazer as duas cenas). Vazio: nada. */
export function waveErrors(raw: unknown, whole: boolean): string[] {
  if (!isObj(raw)) return ['wave deve ser um objeto: {"out":<id da cena que sai>,"in":<id da cena que entra>, ...}.'];
  const e: string[] = [];
  for (const k of Object.keys(raw)) if (!(WAVE_KEYS as readonly string[]).includes(k)) e.push(`wave.${k} não existe (use ${WAVE_KEYS.join(', ')}).`);
  for (const k of ['out', 'in'] as const) {
    if (raw[k] === undefined ? whole : typeof raw[k] !== 'string' || !raw[k]) e.push(`wave.${k} é o id da ${k === 'out' ? 'cena que sai' : 'cena que entra'} (uma camada ou um grupo).`);
  }
  if (raw.follow !== undefined && raw.follow !== null && typeof raw.follow !== 'string') e.push('wave.follow é o id da camada que o centro segue, ou null.');
  for (const k of Object.keys(WAVE_LIMITS) as (keyof typeof WAVE_LIMITS)[]) {
    const v = raw[k];
    if (v !== undefined && (!isNum(v) || v < WAVE_LIMITS[k][0] || v > WAVE_LIMITS[k][1])) e.push(`wave.${k} vai de ${WAVE_LIMITS[k][0]} a ${WAVE_LIMITS[k][1]}${k === 'radius' ? ' (0 = sozinho)' : ''}.`);
  }
  if (raw.ease !== undefined && !WAVE_EASINGS.includes(raw.ease as Easing)) e.push(`wave.ease: ${WAVE_EASINGS.join(', ')}.`);
  if (raw.curve !== undefined && !isCurve(raw.curve)) e.push('wave.curve: [x1, y1, x2, y2] como o cubic-bezier do CSS (x de 0 a 1, y de −1 a 2).');
  if (raw.ease === 'custom' && raw.curve === undefined && whole) e.push('wave.ease "custom" pede wave.curve.');
  for (const k of ['ring', 'close'] as const) if (raw[k] !== undefined && raw[k] !== null && typeof raw[k] !== 'boolean') e.push(`wave.${k} deve ser true ou false.`);
  for (const k of ['glow', 'core'] as const) if (raw[k] !== undefined && (typeof raw[k] !== 'string' || !HEX.test((raw[k] as string).trim()))) e.push(`wave.${k} deve ser uma cor #rrggbb.`);
  return e;
}
