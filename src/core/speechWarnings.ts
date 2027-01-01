// Filtro de Vídeos Curtos: os segundos que o criador precisa ouvir com atenção antes de responder se a fala soa
// natural. São avisos, não notas: corte que cai no meio da fala sem pausa, imagem parada por mais de 0,2 s no meio de
// uma cena que se mexia (parece travamento) e silêncio total no meio do vídeo. Puro e sem DOM.
//
// O que não dá para medir: num vídeo pronto o Diretor só enxerga o corte da IMAGEM, não o do som (medido em 90 emendas
// feitas em gravações reais: procurar a emenda pelo salto do som acha 8% delas e acusa dezenas de pontos naturais por
// minuto). Por isso, num vídeo pronto, uma troca de imagem com a fala corrida também é avisada. No projeto aberto o
// Diretor sabe onde cada pedaço da fala começa e acaba, e avisa só esses cortes.
import type { SpeechWarning, SpeechWarningKind } from './shortFilter';
import { pauses, soundProfile } from './speechTimes';
import type { GrayFrames } from './styleMeasure';

/** Imagem parada por mais que isto (s) vira aviso. */
export const FREEZE_MIN_S = 0.2;
/** Silêncio total por este tanto (s) ou mais vira aviso. */
export const DEAD_MIN_S = 0.3;
/** Quantos avisos de cada tipo, no máximo (os primeiros do vídeo). */
export const WARNINGS_MAX = 6;

/** Um ponto mudou quando o cinza dele anda mais que isto; dois quadros são iguais quando quase nenhum ponto muda. */
const STEP = 3;
const SAME_SHARE = 0.001;
/** A cena vinha se mexendo: destes quadros de antes, pelo menos a metade mudou. */
const BEFORE = 6;
/** Sem som nenhum: abaixo de −70 dB do máximo possível. Uma pausa natural tem o som da sala, bem acima disso. */
const DEAD_LEVEL = 0.0003;
/** De cada lado do corte (s), onde se procura a pausa. */
const NEAR_CUT_S = 0.15;

const r2 = (n: number) => Math.round(n * 100) / 100;

function changed(a: Uint8Array, b: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > STEP) n++;
  return n / Math.max(1, a.length);
}
const brightness = (f: Uint8Array) => f.reduce((a, b) => a + b, 0) / Math.max(1, f.length);

/**
 * Os trechos [começo, fim] (s) em que a imagem fica parada por mais de 0,2 s no meio de uma cena que vinha se mexendo.
 * Não conta: a imagem que já entra parada depois de um corte (um cartão, uma foto), a que fica parada até o corte
 * seguinte (uma animação que assenta), a tela escura e o vídeo que termina parado.
 */
export function frozenRuns({ fps, frames }: GrayFrames, cuts: number[]): [number, number][] {
  const n = frames.length;
  const share: number[] = [1];
  for (let i = 1; i < n; i++) share.push(changed(frames[i - 1], frames[i]));
  const still = (i: number) => share[i] <= SAME_SHARE;
  const out: [number, number][] = [];
  for (let i = 1; i < n; i++) {
    if (!still(i)) continue;
    let j = i;
    while (j + 1 < n && still(j + 1)) j++;
    // Os quadros i−1 a j são iguais.
    const from = (i - 1) / fps;
    const to = j / fps;
    let moving = 0;
    for (let k = Math.max(1, i - BEFORE); k < i; k++) if (!still(k)) moving++;
    const afterCut = cuts.some((c) => c > from - 0.25 && c < from + 0.06);
    // Depois da parada a mesma cena tem de voltar a se mexer: a animação que assenta e fica até o corte não é travamento.
    const untilCut = cuts.some((c) => Math.abs(c - (j + 1) / fps) < 0.1);
    if (to - from > FREEZE_MIN_S && j < n - 1 && moving >= Math.min(BEFORE, i - 1) / 2 && moving > 0 && !afterCut && !untilCut && brightness(frames[i]) > 18) out.push([r2(from), r2(to)]);
    i = j;
  }
  return out;
}

/** Os trechos [começo, fim] (s) sem som nenhum por 0,3 s ou mais, fora do começo e do fim do vídeo. */
export function deadSilences(pcm: Float32Array, rate: number): [number, number][] {
  const hop = Math.round(rate * 0.01);
  const n = Math.floor(pcm.length / hop);
  const out: [number, number][] = [];
  let from = -1;
  for (let f = 0; f <= n; f++) {
    let dead = false;
    if (f < n) {
      let a = 0;
      for (let i = f * hop; i < (f + 1) * hop; i++) a += pcm[i] * pcm[i];
      dead = Math.sqrt(a / hop) < DEAD_LEVEL;
    }
    if (dead) {
      if (from < 0) from = f;
    } else if (from >= 0) {
      const a = (from * hop) / rate;
      const b = (f * hop) / rate;
      // Encostado no começo ou no fim, é só o vídeo que ainda não começou a soar ou que já acabou.
      if (b - a >= DEAD_MIN_S - 1e-9 && from > 0 && f < n) out.push([r2(a), r2(b)]);
      from = -1;
    }
  }
  return out;
}

/**
 * Um corte a conferir. Sem `side`, é um corte de imagem: não se sabe de que lado o som foi cortado, e a pausa pode estar
 * de qualquer lado. Com `side`, é um corte do som que o Diretor conhece: 'antes' = um pedaço da fala acaba ali (a voz
 * tem de ter parado antes); 'depois' = um pedaço começa ali (a voz só pode começar depois).
 */
export interface CutPoint {
  t: number;
  side?: 'antes' | 'depois';
}

/**
 * Dos cortes, os que caem no meio da fala sem pausa: não há silêncio de 0,12 s ou mais a menos de 0,15 s do corte
 * (do lado certo, quando se sabe o lado). `speech`: os trechos em que alguém fala. Se o som não tem pausa nenhuma
 * (música ou ruído por cima da voz), não dá para garantir nada, e nenhum corte é avisado.
 */
export function cutsWithoutPause(pcm: Float32Array, rate: number, cuts: CutPoint[], speech: { de_s: number; ate_s: number | null }[]): number[] {
  const profile = speech.length && cuts.length ? soundProfile(pcm, rate) : null;
  if (!profile) return [];
  const quiet = pauses(profile);
  if (!quiet.length) return [];
  const total = pcm.length / rate;
  const out: number[] = [];
  for (const { t, side } of [...cuts].sort((x, y) => x.t - y.t)) {
    if (t < NEAR_CUT_S || t > total - NEAR_CUT_S) continue;
    if (!speech.some((s) => t >= s.de_s + 0.1 && t <= (s.ate_s ?? s.de_s) - 0.1)) continue;
    const w0 = side === 'depois' ? t + 0.02 : t - NEAR_CUT_S;
    const w1 = side === 'antes' ? t - 0.02 : t + NEAR_CUT_S;
    if (quiet.some(([a, b]) => Math.min(b, w1) - Math.max(a, w0) >= 0.02)) continue;
    if (out.length && t - out.at(-1)! < 0.2) continue;
    out.push(r2(t));
  }
  return out;
}

/**
 * Os cortes do som num projeto: onde cada pedaço da fala começa e acaba na linha do tempo. Dois pedaços com um vão
 * entre eles de 0,3 s ou mais não contam: o vão já é a pausa.
 */
export function soundCuts(spans: { start: number; duration: number }[]): CutPoint[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const out: CutPoint[] = [];
  sorted.forEach((s, i) => {
    const end = s.start + s.duration;
    const prev = sorted[i - 1];
    const next = sorted[i + 1];
    if (prev && s.start - (prev.start + prev.duration) < 0.3) out.push({ t: s.start, side: 'depois' });
    if (next && next.start - end < 0.3) out.push({ t: end, side: 'antes' });
  });
  return out;
}

/** Junta os três tipos na ordem de mostrar, com no máximo 6 de cada (os primeiros do vídeo). */
export function speechWarnings(o: { cuts: number[]; freezes: [number, number][]; silences: [number, number][] }): SpeechWarning[] {
  const of = (tipo: SpeechWarningKind, list: { de_s: number; ate_s: number | null }[]): SpeechWarning[] => list.slice(0, WARNINGS_MAX).map((x) => ({ tipo, ...x }));
  return [
    ...of('corte_sem_pausa', o.cuts.map((t) => ({ de_s: t, ate_s: null }))),
    ...of('imagem_parada', o.freezes.map(([a, b]) => ({ de_s: a, ate_s: b }))),
    ...of('silencio_total', o.silences.map(([a, b]) => ({ de_s: a, ate_s: b }))),
  ];
}
