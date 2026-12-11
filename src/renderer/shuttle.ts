// J, K e L como no Premiere e no DaVinci Resolve: L toca; L de novo dobra a velocidade da prévia (2×, 4×, 8×); J toca
// ao contrário e, de novo, dobra para trás; K para (e volta a 1×). Só a conferida muda: o projeto e a exportação
// continuam iguais. Puro, para o teste.

/** A prévia não passa de 8× em nenhum sentido. */
export const SHUTTLE_MAX = 8;

/** Velocidade da prévia depois de apertar L (`dir` 1) ou J (`dir` −1), a partir de como ela está. */
export function nextShuttleRate(playing: boolean, rate: number, dir: 1 | -1): number {
  if (!playing || Math.sign(rate) !== dir) return dir;
  return dir * Math.min(SHUTTLE_MAX, Math.abs(rate) * 2);
}

/** "2×", "◀ 1×", "◀ 4×": a velocidade da prévia na barra (vazio em 1× para a frente). */
export function shuttleLabel(rate: number): string {
  if (rate === 1) return '';
  return `${rate < 0 ? '◀ ' : ''}${Math.abs(rate)}×`;
}

/**
 * Velocidade do elemento de vídeo para um clipe na velocidade `speed` com a prévia em `rate` (para a frente). O
 * Chromium toca de 1/16× a 16×; fora disso, o vídeo é levado ao quadro certo aos saltos.
 */
export function elementRate(speed: number, rate: number): number {
  return Math.min(16, Math.max(0.0625, speed * rate));
}
