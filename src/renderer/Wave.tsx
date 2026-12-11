// Desenho da forma de onda num canvas (faixa Áudio da tela Editar e tela Áudio).
import { useLayoutEffect, useRef } from 'react';
import { peakColumns } from '../core/waveform';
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
 * do volume (e os pontos dela). `volume` troca o volume do pedaço (a linha enquanto é arrastada).
 */
export function clipWaveGain(p: Project, c: MediaClip, a: number, b: number, volume?: AnimProp): (u: number) => number {
  const g = waveGain(p, c, volume ?? c.props.volume);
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
