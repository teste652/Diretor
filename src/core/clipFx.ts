// Efeito DENTRO de um clipe (só nele): o de vídeo (videoFx, em vídeo, imagem e forma) e o de som (soundFx, em vídeo e
// áudio). O trecho em que ele vale fica em segundos relativos ao começo do clipe, como os pontos de animação: sem
// from/to, o clipe inteiro. Quando o tempo do clipe muda (aparar, cortar, velocidade...), o trecho acompanha o
// conteúdo: o efeito continua no mesmo pedaço do vídeo.
//
// Por fora (pega tudo o que está embaixo), o efeito é um bloco numa faixa própria: Efeitos (vídeo) e Efeitos de som.

import { EPS, MIN_DURATION, round } from './time';

/** O trecho do efeito dentro do clipe (s do clipe). Sem os dois: o clipe inteiro. */
export interface FxSpan {
  from?: number;
  to?: number;
}

/** Menor trecho de efeito dentro de um clipe (s): menos que isso, o efeito sai. */
export const FX_SPAN_MIN = MIN_DURATION;

/** O trecho [a, b] do efeito em segundos do clipe, dentro de [0, duração]. */
export function fxSpan(s: FxSpan, duration: number): [number, number] {
  const a = Math.min(duration, Math.max(0, s.from ?? 0));
  const b = Math.min(duration, Math.max(a, s.to ?? duration));
  return [a, b];
}

/**
 * O efeito vale no instante `local` (s do clipe)? Nas pontas do clipe quem decide é o próprio clipe: o primeiro quadro
 * dele pode cair um tiquinho antes do começo guardado (coversFrame), e o efeito já vale ali.
 */
export function fxActiveAt(s: FxSpan, duration: number, local: number): boolean {
  const [a, b] = fxSpan(s, duration);
  return (a <= 0 || local >= a - 1e-9) && (b >= duration || local < b - 1e-9);
}

/** O efeito pega o clipe inteiro (sem trecho)? */
export const fxWhole = (s: FxSpan): boolean => s.from === undefined && s.to === undefined;

/**
 * O trecho como fica guardado: só corta o que corta (from 0 e to no fim viram "sem campo"), no milissegundo. null: o
 * trecho é pequeno demais (o efeito sai).
 */
export function cleanSpan(from: number | undefined, to: number | undefined, duration: number): FxSpan | null {
  const a = from === undefined ? 0 : round(Math.min(duration, Math.max(0, from)));
  const b = to === undefined ? duration : round(Math.min(duration, Math.max(0, to)));
  if (b - a < FX_SPAN_MIN - EPS) return null;
  return { ...(a > EPS ? { from: a } : {}), ...(b < duration - EPS ? { to: b } : {}) };
}

/** Põe o trecho `span` no efeito `fx` (tira from/to que não cortam nada). */
export function withSpan<T extends FxSpan>(fx: T, span: FxSpan): T {
  const { from: _a, to: _b, ...rest } = fx;
  return { ...rest, ...span } as T;
}

/**
 * O efeito depois de o tempo do clipe mudar: `map` leva um instante do clipe de antes para o de agora; o clipe novo tem
 * `newDur`. O efeito do clipe inteiro continua do clipe inteiro. null: o trecho saiu do clipe (o efeito sai junto).
 */
export function retimeFx<T extends FxSpan>(fx: T, oldDur: number, newDur: number, map: (t: number) => number): T | null {
  if (fxWhole(fx)) return fx;
  const [a, b] = fxSpan(fx, oldDur);
  const span = cleanSpan(a <= EPS ? undefined : map(a), b >= oldDur - EPS ? undefined : map(b), newDur);
  return span ? withSpan(fx, span) : null;
}

/**
 * Os dois pedaços de um clipe dividido em `at` (s do clipe): o da esquerda fica com [0, at] e o da direita com o resto
 * (os tempos dele contam do corte). null num lado: o efeito não chega nele.
 */
export function splitFx<T extends FxSpan>(fx: T, duration: number, at: number): { left: T | null; right: T | null } {
  if (fxWhole(fx)) return { left: fx, right: fx };
  const [a, b] = fxSpan(fx, duration);
  const left = a < at - FX_SPAN_MIN + EPS ? cleanSpan(a <= EPS ? undefined : a, b >= at - EPS ? undefined : b, at) : null;
  const R = duration - at;
  const right = b > at + FX_SPAN_MIN - EPS ? cleanSpan(a <= at + EPS ? undefined : a - at, b >= duration - EPS ? undefined : b - at, R) : null;
  return { left: left ? withSpan(fx, left) : null, right: right ? withSpan(fx, right) : null };
}

/** Os campos de efeito dentro do clipe (para percorrer todos de uma vez). */
export const INNER_FX_KEYS = ['videoFx', 'soundFx', 'echo'] as const;
type InnerFxHolder = { videoFx?: FxSpan; soundFx?: FxSpan; echo?: FxSpan };

/** Aplica `fn` aos efeitos de dentro do clipe (null tira o efeito). Muda o clipe. */
export function eachInnerFx(c: object, fn: (fx: FxSpan) => FxSpan | null): void {
  const h = c as InnerFxHolder;
  for (const k of INNER_FX_KEYS) {
    const fx = h[k];
    if (!fx) continue;
    const next = fn(fx);
    if (next) h[k] = next;
    else delete h[k];
  }
}

/** Erros de um from/to pedido numa operação (s do clipe; `duration` é a do clipe). */
export function spanErrors(name: string, r: Record<string, unknown>, duration: number): string[] {
  const out: string[] = [];
  for (const k of ['from', 'to'] as const) {
    const v = r[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) out.push(`${name}.${k} deve ser um número ≥ 0 (segundos a partir do começo do clipe).`);
  }
  const a = typeof r.from === 'number' ? r.from : 0;
  const b = typeof r.to === 'number' ? r.to : duration;
  if (!out.length && Math.min(b, duration) - Math.max(0, a) < FX_SPAN_MIN - EPS) out.push(`${name}: o trecho (from a to) precisa ter pelo menos ${FX_SPAN_MIN} s dentro do clipe (que dura ${round(duration)} s).`);
  return out;
}
