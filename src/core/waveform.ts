// Forma de onda: picos (mínimo e máximo) do som de cada vídeo, tirados uma vez
// do áudio decodificado pelo ffmpeg (48 kHz, estéreo, s16) e guardados no cache.
// A linha do tempo e a tela Áudio desenham a partir deles, sem decodificar nada.
// Puro: o processo principal alimenta, a interface desenha.

import { SAMPLE_RATE } from './time';

/** Amostras (por canal) em cada par mínimo/máximo: 375 pares por segundo. */
export const PEAK_FRAMES = 128;
/**
 * Argumentos do ffmpeg que decodificam o som de um vídeo para o cache (PCM s16 48 kHz
 * estéreo na saída padrão), começando no lugar certo (áudio que começa depois do vídeo).
 */
export const pcmDecodeArgs = (path: string) => ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', path, '-map', '0:a:0', '-vn', '-af', 'aresample=48000:async=1:first_pts=0', '-ac', '2', '-f', 's16le', 'pipe:1'];

/** Muda quando o formato dos picos muda: o cache é refeito. */
export const WAVEFORM_VERSION = 2;

/**
 * Junta os picos enquanto o ffmpeg entrega o som (pedaços de qualquer tamanho,
 * s16 little-endian, estéreo intercalado). Cada par é o mínimo e o máximo da
 * média dos dois canais, de −127 a 127.
 */
export class PeakBuilder {
  private out: number[] = [];
  private lo = Infinity;
  private hi = -Infinity;
  private n = 0;
  /** Bytes que sobraram de um quadro (4 bytes) partido entre dois pedaços. */
  private rest = new Uint8Array(0);
  frames = 0;

  push(chunk: Uint8Array): void {
    let buf = chunk;
    if (this.rest.length) {
      buf = new Uint8Array(this.rest.length + chunk.length);
      buf.set(this.rest);
      buf.set(chunk, this.rest.length);
    }
    const whole = buf.length - (buf.length % 4);
    const view = new DataView(buf.buffer, buf.byteOffset, whole);
    for (let i = 0; i < whole; i += 4) {
      const v = (view.getInt16(i, true) + view.getInt16(i + 2, true)) / 2;
      if (v < this.lo) this.lo = v;
      if (v > this.hi) this.hi = v;
      if (++this.n === PEAK_FRAMES) this.flush();
    }
    this.frames += whole / 4;
    this.rest = buf.slice(whole);
  }

  private flush(): void {
    if (!this.n) return;
    this.out.push(toI8(this.lo), toI8(this.hi));
    this.lo = Infinity;
    this.hi = -Infinity;
    this.n = 0;
  }

  /** Os picos: pares [mín, máx] seguidos. */
  finish(): Int8Array {
    this.flush();
    return Int8Array.from(this.out);
  }
}

const toI8 = (v: number) => Math.max(-127, Math.min(127, Math.round(v / 256)));

/** Segundos de som cobertos pelos picos. */
export const peaksDuration = (peaks: Int8Array) => ((peaks.length / 2) * PEAK_FRAMES) / SAMPLE_RATE;

/**
 * Picos de [t0, t1) (segundos do arquivo) reduzidos a `columns` colunas, cada uma
 * com mínimo e máximo de −1 a 1. Fora do som (antes do começo ou depois do fim), zero.
 */
export function peakColumns(peaks: Int8Array, t0: number, t1: number, columns: number): Float32Array {
  const out = new Float32Array(Math.max(0, columns) * 2);
  const pairs = peaks.length / 2;
  if (columns <= 0 || !(t1 > t0)) return out;
  const perSec = SAMPLE_RATE / PEAK_FRAMES;
  const step = ((t1 - t0) * perSec) / columns;
  for (let c = 0; c < columns; c++) {
    const a = (t0 * perSec) + c * step;
    let i0 = Math.floor(a);
    let i1 = Math.max(i0 + 1, Math.floor(a + step));
    if (i1 <= 0 || i0 >= pairs) continue;
    i0 = Math.max(0, i0);
    i1 = Math.min(pairs, i1);
    let lo = 127;
    let hi = -127;
    for (let i = i0; i < i1; i++) {
      const l = peaks[i * 2];
      const h = peaks[i * 2 + 1];
      if (l < lo) lo = l;
      if (h > hi) hi = h;
    }
    if (hi < lo) continue;
    out[c * 2] = lo / 127;
    out[c * 2 + 1] = hi / 127;
  }
  return out;
}

/**
 * Barrinhas do som (linha do tempo): [t0, t1) (segundos do arquivo) dividido em `bars` trechos iguais, e o nível de
 * cada um de 0 a 1: a média do tamanho dos picos dele (o maior entre o mínimo e o máximo de cada par). A média, e
 * não o maior pico, faz a fala encher a barrinha e a respiração e a pausa baixarem nela, como o ouvido sente.
 * Fora do som (antes do começo ou depois do fim), −1: ali não há barrinha.
 */
export function barLevels(peaks: Int8Array, t0: number, t1: number, bars: number): Float32Array {
  const out = new Float32Array(Math.max(0, bars)).fill(-1);
  const pairs = peaks.length / 2;
  if (bars <= 0 || !(t1 > t0)) return out;
  const perSec = SAMPLE_RATE / PEAK_FRAMES;
  const step = ((t1 - t0) * perSec) / bars;
  for (let k = 0; k < bars; k++) {
    const a = t0 * perSec + k * step;
    let i0 = Math.floor(a);
    let i1 = Math.max(i0 + 1, Math.floor(a + step));
    if (i1 <= 0 || i0 >= pairs) continue;
    i0 = Math.max(0, i0);
    i1 = Math.min(pairs, i1);
    let sum = 0;
    for (let i = i0; i < i1; i++) sum += Math.max(-peaks[i * 2], peaks[i * 2 + 1], 0);
    out[k] = sum / (i1 - i0) / 127;
  }
  return out;
}

/** O teto das barrinhas: o som mais alto do arquivo com o volume no máximo (+12 dB). */
const BAR_TOP_DB = 12;
/** O chão das barrinhas: 36 dB abaixo do som mais alto a 0 dB (a respiração fica baixinha; o silêncio, no chão). */
const BAR_FLOOR_DB = -36;

/**
 * A altura de uma barrinha (0 a 1) em dB: `level` é o nível do trecho (1 = o mais alto do arquivo) e `gain`, o volume
 * (em amplitude). Cada 6 dB a mais ou a menos no volume sobe ou desce a barrinha 1/8 da altura: a 0 dB o mais alto
 * fica em 3/4, e há espaço para ela crescer até o volume máximo.
 */
export function barHeight(level: number, gain: number): number {
  const a = level * gain;
  if (!(a > 0)) return 0;
  const db = 20 * Math.log10(a);
  return Math.max(0, Math.min(1, (db - BAR_FLOOR_DB) / (BAR_TOP_DB - BAR_FLOOR_DB)));
}

/** Pares de picos (de 2,7 ms) em cada trecho que mede o mais alto do som: ~43 ms, uma sílaba curta. */
const LOUDEST_WINDOW = 16;

/**
 * O nível mais alto do som inteiro (como em `barLevels`, em trechos de ~43 ms), para a barrinha mais alta do
 * vídeo encostar no teto sem esconder a diferença entre os trechos.
 */
export function loudestLevel(peaks: Int8Array): number {
  const pairs = peaks.length / 2;
  let best = 0;
  for (let i0 = 0; i0 < pairs; i0 += LOUDEST_WINDOW) {
    const i1 = Math.min(pairs, i0 + LOUDEST_WINDOW);
    let sum = 0;
    for (let i = i0; i < i1; i++) sum += Math.max(-peaks[i * 2], peaks[i * 2 + 1], 0);
    best = Math.max(best, sum / (i1 - i0));
  }
  return best / 127;
}

/** Nível do medidor LUFS (de −30 a −6) para a barra: 0 a 1. */
export function lufsBar(lufs: number): number {
  return Math.max(0, Math.min(1, (lufs + 30) / 24));
}
