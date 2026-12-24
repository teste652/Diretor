// Os quadros de um arquivo, contados um a um. O que é guardado por quadro (o recorte da pessoa, o Apagar do vídeo) precisa
// saber em que instante cada um começa, e nem todo arquivo começa no zero: num vídeo do YouTube juntado com som Opus, ou
// cortado sem recodificar, o quadro N começa um pouco depois de N/fps. Contando como se fosse no zero, o recorte saía 1
// quadro atrasado em parte dos instantes.
import { SHOWN_SLACK } from './time';

export interface FrameGrid {
  fps: number;
  /** Quanto depois (ou antes) de N/fps cada quadro começa (s, até meio quadro). */
  phase: number;
}

/** O quadro do arquivo que está na tela no instante `src` (s do arquivo), com a mesma folga da tela. */
export const gridFrame = (src: number, g: FrameGrid): number => Math.max(0, Math.floor((src - g.phase + SHOWN_SLACK) * g.fps + 1e-6));
/** Quando o quadro `n` começa (s do arquivo). */
export const gridTime = (n: number, g: FrameGrid): number => n / g.fps + g.phase;
/** Folga (s) para ler do arquivo os quadros da conta um a um: o tempo de cada um tem ruído de até meio milésimo. */
export const gridLate = (g: FrameGrid): number => 0.25 / g.fps;

/**
 * O atraso dos quadros de um arquivo, pelo tempo dos primeiros (s). 0 quando eles já caem em N/fps ou quando não há um
 * ritmo certo (vídeo de FPS variável).
 */
export function gridPhase(times: readonly number[], fps: number): number {
  let x = 0;
  let y = 0;
  for (const t of times) {
    x += Math.cos(2 * Math.PI * t * fps);
    y += Math.sin(2 * Math.PI * t * fps);
  }
  if (!times.length || Math.hypot(x, y) / times.length < 0.9) return 0;
  const turn = Math.atan2(y, x) / (2 * Math.PI);
  return Math.abs(turn) < 0.05 ? 0 : turn / fps;
}
