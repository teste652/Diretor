// Velocidade do clipe (câmera lenta e acelerado). Um vídeo ou uma música com `speed` toca o arquivo mais devagar
// (0,5×) ou mais rápido (2×): `in` continua sendo o ponto de entrada no arquivo (segundos do arquivo) e `duration` o
// tamanho na linha do tempo (segundos da linha do tempo). O trecho do arquivo que o clipe mostra mede
// `duration × speed`. Toda conversão entre o tempo da linha do tempo e o tempo do arquivo passa por aqui, então a
// prévia, a exportação, o som, a onda, o rastreio e os cortes usam a mesma conta.
//
// O som acompanha sem mudar o tom da voz (atempo do ffmpeg, feito uma vez em segundo plano, como a Voz recomendada).
//
// Curva de velocidade (só no vídeo): com pontos de animação na propriedade `speed`, a velocidade muda ao longo do
// clipe (rápido, câmera lenta, rápido de novo). A duração na linha do tempo não muda; o arquivo anda `∫ velocidade`.
// `speed` do clipe passa a ser a MÉDIA da curva (acertada sozinha a cada mudança), então tudo o que só olha o clipe
// inteiro (até onde ele vai no arquivo, aparar, empurrar o que vem depois) continua valendo. A IMAGEM segue a curva
// (toSource/toTimeline); o SOM segue a média, sem entortar (toSourceEven/toTimelineEven): ele fica junto da imagem no
// começo e no fim do clipe, e fora de sincronia no meio.

import type { AnimProp, Clip, MediaClip } from './model';
import { evalProp } from './properties';
import { FRAME_SLACK } from './time';

/** Velocidades aceitas: de 0,1× (dez vezes mais lento) a 10× (dez vezes mais rápido). */
export const SPEED_MIN = 0.1;
export const SPEED_MAX = 10;
/** Atalhos do painel (o campo aceita qualquer valor entre o mínimo e o máximo). */
export const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2, 4] as const;
/** Fora desta faixa o som esticado fica estranho (eco, voz arrastada ou picotada): o painel avisa. */
export const SPEED_SOUND_OK: [number, number] = [0.5, 2];

/** Velocidade arredondada a 0,01× e dentro da faixa (valor inválido vira 1). */
export function normalizeSpeed(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return 1;
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.round(v * 100) / 100));
}

const isMedia = (c: Clip): c is MediaClip => c.kind === 'video' || c.kind === 'audio';

/** Velocidade que vale no clipe: 1 em quem não é vídeo nem música, e no quadro parado (não anda no arquivo). */
export function speedOf(c: Clip): number {
  if (!isMedia(c) || (c.kind === 'video' && c.freeze)) return 1;
  const s = c.speed;
  return typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 1;
}

/** Quanto do arquivo o clipe mostra (s do arquivo). */
export const sourceSpan = (c: MediaClip): number => c.duration * speedOf(c);

/** Onde o clipe termina no arquivo (s do arquivo). */
export const sourceEnd = (c: MediaClip): number => c.in + sourceSpan(c);

// ---------- curva de velocidade ----------

/** A curva de velocidade do clipe (a propriedade `speed` com pontos), ou undefined: velocidade igual o tempo todo. */
export function speedCurve(c: Clip): AnimProp | undefined {
  if (c.kind !== 'video' || c.freeze) return undefined;
  const ap = c.props?.speed;
  return ap?.keyframes?.length ? ap : undefined;
}
export const hasSpeedCurve = (c: Clip): boolean => !!speedCurve(c);

const inRange = (v: number): number => Math.min(SPEED_MAX, Math.max(SPEED_MIN, v));
/** O valor da curva no instante `local` do clipe (s), dentro da faixa: nunca para nem volta no tempo. */
const curveValue = (ap: AnimProp, local: number): number => inRange(evalProp(ap, local, 1));

/** Passo da soma (s): bem menor que um quadro. */
const CURVE_STEP = 1 / 240;
interface CurveTable {
  dur: number;
  /** Passo usado (s) e o arquivo andado até cada passo (s, antes de acertar pela média). */
  h: number;
  cum: Float64Array;
  total: number;
  v0: number;
  v1: number;
}
/** Uma tabela por lista de pontos: o projeto de cada revisão não muda, e quem muda (applyOps) refaz com `syncSpeed`. */
const tables = new WeakMap<object, CurveTable>();

function buildTable(ap: AnimProp, dur: number): CurveTable {
  const n = Math.max(1, Math.ceil(dur / CURVE_STEP));
  const h = dur / n;
  const cum = new Float64Array(n + 1);
  const v0 = curveValue(ap, 0);
  let prev = v0;
  for (let i = 1; i <= n; i++) {
    const v = curveValue(ap, i * h);
    cum[i] = cum[i - 1] + ((prev + v) / 2) * h;
    prev = v;
  }
  const tb = { dur, h, cum, total: cum[n], v0, v1: prev };
  tables.set(ap.keyframes, tb);
  return tb;
}
function tableOf(ap: AnimProp, dur: number): CurveTable {
  const tb = tables.get(ap.keyframes);
  return tb && Math.abs(tb.dur - dur) < 1e-9 ? tb : buildTable(ap, dur);
}

/**
 * Acerta a média: com curva, `speed` do clipe é a média dela (4 casas: o fim do clipe no arquivo fica certo a menos de
 * um milésimo de quadro). Se o arquivo (`mediaDuration`, s) acaba antes do que a curva pede, a média para no que cabe:
 * a curva inteira anda um pouco mais devagar (a forma dela fica) e o clipe nunca passa do fim do arquivo. A
 * propriedade sem pontos sai (o valor parado mora em `speed`). Chamado depois de cada operação e ao abrir o projeto.
 */
export function syncSpeed(c: Clip, mediaDuration?: number): void {
  if (c.kind !== 'video') return;
  const ap = c.props?.speed;
  if (!ap) return;
  if (!ap.keyframes.length || c.freeze) {
    delete c.props.speed;
    return;
  }
  const tb = buildTable(ap, c.duration);
  const dur = Math.max(c.duration, 1e-9);
  const fits = mediaDuration !== undefined && mediaDuration > 0 ? Math.max(0, mediaDuration - c.in) / dur : Infinity;
  const wanted = tb.total / dur;
  const mean = Math.max(SPEED_MIN, wanted <= fits ? Math.round(wanted * 10000) / 10000 : Math.floor(fits * 10000) / 10000);
  if (mean === 1) delete c.speed;
  else c.speed = mean;
}

/**
 * Quanto a curva foi freada para caber no arquivo (1 = nada; 0,8 = anda a 80% do que os pontos dizem). O painel avisa.
 */
export function speedCurveFit(c: Clip): number {
  const ap = speedCurve(c);
  if (!ap || !isMedia(c)) return 1;
  const tb = tableOf(ap, c.duration);
  return tb.total > 0 ? Math.min(1, (c.duration * speedOf(c)) / tb.total) : 1;
}

/** O arquivo andado até `local` (s do clipe) pela curva, já acertado para o clipe inteiro dar `duration × speed`. */
function curveSource(c: MediaClip, ap: AnimProp, local: number): number {
  const tb = tableOf(ap, c.duration);
  const k = tb.total > 0 ? (c.duration * speedOf(c)) / tb.total : 1;
  if (local <= 0) return local * tb.v0 * k;
  if (local >= tb.dur) return (tb.total + (local - tb.dur) * tb.v1) * k;
  const x = local / tb.h;
  const i = Math.min(tb.cum.length - 2, Math.floor(x));
  return (tb.cum[i] + (tb.cum[i + 1] - tb.cum[i]) * (x - i)) * k;
}

/** O instante do clipe (s) em que a curva chega a `span` segundos de arquivo. */
function curveLocal(c: MediaClip, ap: AnimProp, span: number): number {
  const tb = tableOf(ap, c.duration);
  const k = tb.total > 0 ? (c.duration * speedOf(c)) / tb.total : 1;
  const x = span / k;
  if (x <= 0) return x / tb.v0;
  if (x >= tb.total) return tb.dur + (x - tb.total) / tb.v1;
  let lo = 0;
  let hi = tb.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tb.cum[mid] <= x) lo = mid;
    else hi = mid;
  }
  const step = tb.cum[hi] - tb.cum[lo];
  return (lo + (step > 0 ? (x - tb.cum[lo]) / step : 0)) * tb.h;
}

/** A velocidade da imagem no instante `t` da linha do tempo (a da curva ali, ou a do clipe). */
export function speedAt(c: Clip, t: number): number {
  const ap = speedCurve(c);
  if (!ap || !isMedia(c)) return speedOf(c);
  const tb = tableOf(ap, c.duration);
  return curveValue(ap, Math.min(c.duration, Math.max(0, t - c.start))) * (tb.total > 0 ? (c.duration * speedOf(c)) / tb.total : 1);
}

/**
 * Tempo no arquivo para o instante `t` da linha do tempo (sem prender ao arquivo; o quadro parado fica no `in`). Com
 * curva de velocidade, é o quadro que a imagem mostra.
 */
export function toSource(c: MediaClip, t: number): number {
  if (c.kind === 'video' && c.freeze) return c.in;
  const ap = speedCurve(c);
  return ap ? c.in + curveSource(c, ap, t - c.start) : c.in + (t - c.start) * speedOf(c);
}

/**
 * O ponto do arquivo que o clipe mostra no quadro do instante `t`. O primeiro quadro dele pode cair até meio milésimo
 * antes do começo guardado (FRAME_SLACK): ali vale o ponto de entrada, nunca o que vem antes dele no arquivo.
 */
export function shownSource(c: MediaClip, t: number): number {
  return toSource(c, t < c.start && t >= c.start - FRAME_SLACK ? c.start : t);
}

/** Instante da linha do tempo em que o clipe mostra o ponto `src` do arquivo. */
export function toTimeline(c: MediaClip, src: number): number {
  const ap = speedCurve(c);
  return ap ? c.start + curveLocal(c, ap, src - c.in) : c.start + (src - c.in) / speedOf(c);
}

/** O mesmo para o SOM, que não segue a curva: anda igual o tempo todo, na velocidade média do clipe. */
export const toSourceEven = (c: MediaClip, t: number): number => (c.kind === 'video' && c.freeze ? c.in : c.in + (t - c.start) * speedOf(c));
export const toTimelineEven = (c: MediaClip, src: number): number => c.start + (src - c.in) / speedOf(c);

/** Duração (s da linha do tempo) de um trecho de `srcLen` segundos do arquivo tocado na velocidade `speed`. */
export const timelineLength = (srcLen: number, speed: number): number => srcLen / speed;

/** "0,5×", "1×", "1,25×": como a velocidade aparece na interface. */
export function speedLabel(s: number): string {
  return `${String(Math.round(s * 100) / 100).replace('.', ',')}×`;
}

/** O som fica estranho nessa velocidade (o painel avisa). */
export const soundOdd = (s: number): boolean => s < SPEED_SOUND_OK[0] - 1e-9 || s > SPEED_SOUND_OK[1] + 1e-9;

/**
 * Filtro do ffmpeg que estica o som sem mudar o tom (null em 1×). O atempo aceita de 0,5 a 100 por filtro: abaixo de
 * 0,5 entram vários seguidos (0,25 = 0,5 × 0,5).
 */
export function tempoFilter(speed: number): string | null {
  if (Math.abs(speed - 1) < 1e-9) return null;
  const parts: number[] = [];
  let s = speed;
  while (s < 0.5 - 1e-9) {
    parts.push(0.5);
    s /= 0.5;
  }
  parts.push(s);
  return parts.map((x) => `atempo=${Number(x.toFixed(6))}`).join(',');
}

/** Separa a parte de velocidade (os atempo do fim) do resto da cadeia de filtros. */
export function splitTempo(chain: string): { base: string | null; tempo: string | null } {
  const parts = chain.split(',').filter(Boolean);
  let i = parts.length;
  while (i > 0 && parts[i - 1].startsWith('atempo=')) i--;
  const base = parts.slice(0, i).join(',');
  const tempo = parts.slice(i).join(',');
  return { base: base || null, tempo: tempo || null };
}
