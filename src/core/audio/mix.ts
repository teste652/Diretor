// Motor de áudio, parte 2: o mixer. Soma os trechos do plano num pedaço da linha
// do tempo, amostra por amostra, com o volume (dB, animável), os fades, o som
// cruzado nas emendas e o ganho da faixa e do geral. Sem estado entre chamadas:
// a prévia pede pedaços curtos enquanto toca, a exportação pede de segundo em
// segundo, e as amostras saem iguais. Acima de −1 dBFS os picos são arredondados
// (sem distorcer seco quando o volume passa de 0 dB).

import { evalProp } from '../properties';
import { SAMPLE_RATE } from '../time';
import { isKeySound, readKey } from './keySound';
import { type AudioPlan, type PlanSegment, dbToLin, duckDbAt } from './plan';

/** Lê `n` quadros estéreo s16 intercalados da fonte (o arquivo, ou ele com a Voz recomendada) a partir do quadro `frame` (fora do arquivo: zero). */
export type PcmReader = (path: string, frame: number, n: number) => Int16Array;

const KNEE = 0.891;
const SPAN = 1 - KNEE;
/** Corte suave sem memória: abaixo de −1 dBFS nada muda; acima, o pico se curva até 1. */
export function softClip(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  return Math.sign(x) * (KNEE + SPAN * Math.tanh((a - KNEE) / SPAN));
}

/** De quantas em quantas amostras o volume animado é calculado (no meio, linha reta). */
const GAIN_STEP = 64;

/** Ganho do trecho na amostra `f` da linha do tempo (sem o volume animado). */
function envelope(s: PlanSegment, f: number): number {
  let g = s.gain;
  // Bordas (emendas e silêncio).
  const a = s.tl0 - s.pre;
  const b = s.tl0 + s.n + s.post;
  if (s.edgeIn.len > 0) {
    const u = (f - a + 0.5) / s.edgeIn.len;
    if (u < 1) g *= s.edgeIn.cross ? Math.sin((Math.PI / 2) * Math.max(0, u)) : Math.max(0, u);
  }
  if (s.edgeOut.len > 0) {
    const u = (b - f - 0.5) / s.edgeOut.len;
    if (u < 1) g *= s.edgeOut.cross ? Math.sin((Math.PI / 2) * Math.max(0, u)) : Math.max(0, u);
  }
  // Fades do clipe (curva suave).
  if (s.fadeIn > 0) {
    const u = (f - s.clipStart + 0.5) / s.fadeIn;
    if (u < 1) g *= u <= 0 ? 0 : (1 - Math.cos(Math.PI * u)) / 2;
  }
  if (s.fadeOut > 0) {
    const u = (s.clipEnd - f - 0.5) / s.fadeOut;
    if (u < 1) g *= u <= 0 ? 0 : (1 - Math.cos(Math.PI * u)) / 2;
  }
  return g;
}

/** Volume do pedaço na amostra `f`: o do clipe (animável) mais o quanto a música abaixa ali. */
const volumeAt = (s: PlanSegment, f: number) => dbToLin(evalProp(s.volume, (f - s.clipStart) / SAMPLE_RATE, 0) + (s.duck ? duckDbAt(s.duck, f) : 0));

/**
 * Mistura [frame0, frame0 + n) da linha do tempo. Devolve os dois canais (−1 a 1).
 * `raw`: sem o corte suave (para medir quanto passaria do teto).
 */
export function mixInto(plan: AudioPlan, frame0: number, n: number, read: PcmReader, raw = false): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const L = new Float64Array(n);
  const R = new Float64Array(n);
  const f1 = frame0 + n;
  for (const s of plan.segments) {
    const a = Math.max(frame0, s.tl0 - s.pre);
    const b = Math.min(f1, s.tl0 + s.n + s.post);
    if (b <= a) continue;
    const pcm = (isKeySound(s.source) ? readKey : read)(s.source, s.src0 + (a - s.tl0), b - a);
    const animated = s.volume.keyframes.length > 0 || s.duck !== null;
    const fixedVol = animated ? 0 : dbToLin(s.volume.value);
    const simple = !animated && s.edgeIn.len === 0 && s.edgeOut.len === 0 && s.fadeIn === 0 && s.fadeOut === 0;
    if (simple) {
      const g = (s.gain * fixedVol) / 32768;
      for (let f = a, i = 0; f < b; f++, i += 2) {
        L[f - frame0] += pcm[i] * g;
        R[f - frame0] += pcm[i + 1] * g;
      }
      continue;
    }
    // Volume animado: calculado a cada GAIN_STEP amostras (na grade da linha do tempo, igual em qualquer pedaço) e interpolado.
    let gridF = -1;
    let v0 = fixedVol;
    let v1 = fixedVol;
    for (let f = a, i = 0; f < b; f++, i += 2) {
      let vol = fixedVol;
      if (animated) {
        const g0 = Math.floor(f / GAIN_STEP) * GAIN_STEP;
        if (g0 !== gridF) {
          gridF = g0;
          v0 = volumeAt(s, g0);
          v1 = volumeAt(s, g0 + GAIN_STEP);
        }
        vol = v0 + ((v1 - v0) * (f - g0)) / GAIN_STEP;
      }
      const g = (envelope(s, f) * vol) / 32768;
      if (g === 0) continue;
      L[f - frame0] += pcm[i] * g;
      R[f - frame0] += pcm[i + 1] * g;
    }
  }
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    outL[i] = raw ? L[i] : softClip(L[i]);
    outR[i] = raw ? R[i] : softClip(R[i]);
  }
  return [outL, outR];
}

/** Os dois canais intercalados (o formato f32le que o ffmpeg lê). */
export function interleave(L: Float32Array, R: Float32Array): Float32Array {
  const out = new Float32Array(L.length * 2);
  for (let i = 0; i < L.length; i++) {
    out[i * 2] = L[i];
    out[i * 2 + 1] = R[i];
  }
  return out;
}
