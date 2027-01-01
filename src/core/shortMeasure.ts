// Filtro de Vídeos Curtos: o começo e o fim do vídeo medidos nos quadros em cinza (os mesmos 24 por segundo dos Estilos).
// Responde quanto tempo a tela fica escura ou parada antes de acontecer algo, e se o vídeo termina parado ou no escuro.
// Puro e sem DOM.
import type { GrayFrames } from './styleMeasure';

export interface VideoEdges {
  /** Até quando a tela fica escura no começo (s; 0 = o primeiro quadro já tem imagem). */
  darkUntil: number;
  /** Até quando a imagem fica parada no começo (s; a duração inteira se nada se mexe). */
  stillUntil: number;
  /** O último instante em que a imagem muda (s; 0 se nada se mexe). */
  lastMove: number;
  /** Desde quando a tela fica escura até o fim (s; null = não termina no escuro). */
  darkFrom: number | null;
}

/** Brilho médio (0 a 255) abaixo do qual o quadro conta como tela escura. */
const DARK = 18;
/** Um ponto mudou quando o cinza dele anda mais que isto; a imagem se mexeu quando mudam mais pontos que a fração. */
const STEP = 12;
const SHARE = 0.004;

const isDark = (f: Uint8Array): boolean => {
  let sum = 0;
  let bright = 0;
  for (let i = 0; i < f.length; i++) {
    sum += f[i];
    if (f[i] > 60) bright++;
  }
  // Um texto claro pequeno numa tela preta já é imagem.
  return sum / f.length < DARK && bright / f.length < SHARE;
};

const moved = (a: Uint8Array, b: Uint8Array): boolean => {
  let n = 0;
  const need = Math.max(3, a.length * SHARE);
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > STEP && ++n >= need) return true;
  return false;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function videoEdges({ fps, frames }: GrayFrames): VideoEdges {
  const n = frames.length;
  if (!n) return { darkUntil: 0, stillUntil: 0, lastMove: 0, darkFrom: null };
  const seconds = n / fps;
  let lit = 0;
  while (lit < n && isDark(frames[lit])) lit++;
  let first = -1;
  let last = -1;
  for (let i = 1; i < n; i++) {
    if (!moved(frames[i - 1], frames[i])) continue;
    if (first < 0) first = i;
    last = i;
  }
  let dark = n;
  while (dark > 0 && isDark(frames[dark - 1])) dark--;
  return {
    darkUntil: r2(lit / fps),
    stillUntil: r2(first < 0 ? seconds : first / fps),
    lastMove: r2(last < 0 ? 0 : last / fps),
    darkFrom: dark < n ? r2(dark / fps) : null,
  };
}
