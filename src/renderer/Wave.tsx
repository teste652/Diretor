// Desenho do som num canvas: a forma de onda (tela Áudio) e as barrinhas (linha do tempo da tela Editar).
import { useLayoutEffect, useRef } from 'react';
import { barHeight, barLevels, loudestLevel, peakColumns } from '../core/waveform';
import { waveGain } from '../core/audio/plan';
import type { AnimProp, MediaClip, Project } from '../core/model';

export interface WavePiece {
  /** Picos do vídeo (ver core/waveform). */
  peaks: Int8Array;
  /** Trecho do arquivo (s). */
  src0: number;
  src1: number;
  /** Onde ele fica no canvas, em pixels CSS. */
  x: number;
  w: number;
  /** Ganho do desenho (o volume do clipe: mudo fica baixinho). */
  gain?: number;
  /**
   * Ganho que muda ao longo do pedaço (a linha do volume com pontos), de `u` = 0 (começo do pedaço desenhado) a 1
   * (fim). Quando há, vale no lugar de `gain`.
   */
  gainAt?: (u: number) => number;
}

/**
 * `gainAt` de um pedaço desenhado de `a` a `b` (segundos da linha do tempo): a onda sobe e desce com a linha
 * do volume (e os pontos dela). `volume` troca o volume do pedaço (a linha enquanto é arrastada); `gainOf` é o
 * ganho do desenho (a onda da tela Áudio ou as barrinhas da linha do tempo).
 */
export function clipWaveGain(p: Project, c: MediaClip, a: number, b: number, volume?: AnimProp, gainOf: typeof waveGain = waveGain): (u: number) => number {
  const g = gainOf(p, c, volume ?? c.props.volume);
  const l0 = a - c.start;
  const span = b - a;
  return (u) => g(l0 + u * span);
}

const peakMax = new WeakMap<Int8Array, number>();
/** O maior pico do vídeo inteiro (guardado), para o desenho ocupar a altura sem esconder a diferença entre trechos. */
function maxOf(peaks: Int8Array): number {
  let m = peakMax.get(peaks);
  if (m === undefined) {
    m = 1;
    for (let i = 0; i < peaks.length; i++) m = Math.max(m, Math.abs(peaks[i]));
    peakMax.set(peaks, m);
  }
  return m / 127;
}

/**
 * Canvas com um ou mais pedaços de forma de onda, espelhados no meio da altura. A altura é ajustada pelo
 * maior pico entre os vídeos desenhados (um som baixo aparece inteiro; a diferença entre eles continua).
 */
export function WaveCanvas({ width, height, pieces, color, testId }: { width: number; height: number; pieces: WavePiece[]; color: string; testId?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(width * dpr));
    const H = Math.max(1, Math.round(height * dpr));
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    const ctx = cv.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = color;
    const mid = H / 2;
    const norm = 1 / Math.max(0.05, ...pieces.map((p) => maxOf(p.peaks)));
    for (const p of pieces) {
      const x0 = Math.round(p.x * dpr);
      const cols = Math.max(0, Math.round(p.w * dpr));
      if (!cols) continue;
      const g0 = (p.gain ?? 1) * norm;
      const c = peakColumns(p.peaks, p.src0, p.src1, cols);
      for (let i = 0; i < cols; i++) {
        const g = p.gainAt ? p.gainAt((i + 0.5) / cols) * norm : g0;
        const lo = c[i * 2] * g;
        const hi = c[i * 2 + 1] * g;
        // Mesmo no silêncio, um fio de 1 px mostra onde há som.
        const top = mid - Math.min(1, Math.max(hi, 0)) * (mid - 1);
        const bot = mid - Math.max(-1, Math.min(lo, 0)) * (mid - 1);
        ctx.fillRect(x0 + i, Math.floor(top), 1, Math.max(1, Math.ceil(bot - top)));
      }
    }
  }, [width, height, pieces, color]);
  return <canvas ref={ref} style={{ width, height, display: 'block' }} data-testid={testId} />;
}

/** Barrinhas do som na linha do tempo: largura e espaço entre elas (px CSS). */
const BAR_W = 2;
const BAR_GAP = 1;

/**
 * O passo das barrinhas: largura e espaço em pixels da tela (inteiros, para ficarem nítidas em qualquer escala do
 * Windows) e o passo em px CSS.
 */
export function barGrid(dpr: number): { bar: number; gap: number; pitch: number } {
  const bar = Math.max(1, Math.round(BAR_W * dpr));
  const gap = Math.max(1, Math.round(BAR_GAP * dpr));
  return { bar, gap, pitch: (bar + gap) / dpr };
}

/** Um som que nunca passa deste nível é baixo de verdade: as barrinhas dele não vão até o teto. */
const QUIET_FILE = 0.08;

const loudest = new WeakMap<Int8Array, number>();
/** O nível mais alto do som inteiro (guardado): a barrinha mais alta do vídeo encosta no teto. */
function loudestOf(peaks: Int8Array): number {
  let m = loudest.get(peaks);
  if (m === undefined) {
    m = loudestLevel(peaks);
    loudest.set(peaks, m);
  }
  return m;
}

export interface BarsPiece {
  /** Picos do som (ver core/waveform). */
  peaks: Int8Array;
  /** Trecho do arquivo (s) coberto pelas barrinhas do canvas inteiro. */
  src0: number;
  src1: number;
  /** Ganho do desenho de `u` = 0 (começo do canvas) a 1 (fim): o volume e o mixer abaixado (ver `barGain`). */
  gainAt: (u: number) => number;
}

/**
 * O som em barrinhas em pé no chão do clipe: quanto mais alto o som, mais alta a barrinha (a fala sobe, a
 * respiração e a pausa baixam), e o volume do pedaço sobe e desce todas juntas (ver `barHeight`). `bars` barrinhas
 * lado a lado, no passo de `barGrid`, enchem o canvas. Onde há som, mesmo em silêncio, fica um tiquinho de 1 px no
 * chão; antes do começo e depois do fim do arquivo, nada.
 */
export function BarsCanvas({ bars, height, piece, color, testId }: { bars: number; height: number; piece: BarsPiece; color: string; testId?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dpr = window.devicePixelRatio || 1;
  const { bar, gap, pitch } = barGrid(dpr);
  const width = bars * pitch;
  useLayoutEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const W = Math.max(1, bars * (bar + gap));
    const H = Math.max(1, Math.round(height * dpr));
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    const ctx = cv.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = color;
    const levels = barLevels(piece.peaks, piece.src0, piece.src1, bars);
    const norm = 1 / Math.max(QUIET_FILE, loudestOf(piece.peaks));
    for (let k = 0; k < bars; k++) {
      if (levels[k] < 0) continue;
      const h = Math.max(1, Math.round(barHeight(levels[k] * norm, piece.gainAt((k + 0.5) / bars)) * H));
      ctx.fillRect(k * (bar + gap), H - h, bar, h);
    }
  }, [bars, height, piece, color, dpr, bar, gap]);
  return <canvas ref={ref} style={{ width, height, display: 'block' }} data-testid={testId} />;
}
