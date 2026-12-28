// Tempo da linha do tempo: constantes e arredondamentos compartilhados.

export const EPS = 1e-6;
/** Tolerância para "mesmo instante" entre pontos de animação (s). */
export const SAME_T = 1e-3;
/**
 * Quanto um instante guardado em milésimos pode ficar depois do quadro em que foi posto (s): meio
 * milésimo do arredondamento, com uma sobra para o ponto flutuante.
 */
export const FRAME_SLACK = 5.1e-4;
/**
 * O clipe vale no quadro do instante `t`? A regra de todos os tipos (vídeo, câmera, título, imagem...) e de todos os
 * lugares (prévia, exportação, preparo de trechos, leitura adiantada): a mesma folga no começo e no fim, para dois
 * clipes encostados nunca aparecerem juntos nem deixarem um quadro sem nenhum.
 */
export const coversFrame = (c: { start: number; duration: number }, t: number): boolean => t >= c.start - FRAME_SLACK && t < c.start + c.duration - FRAME_SLACK;
/**
 * O quadro na tela num instante do arquivo é o último que começa até ele, com esta folga (s): arquivos de webm e mkv (e
 * o que veio deles, como os 4K do YouTube) guardam o tempo em milésimos, e um quadro que começa em 16,667 ms está
 * marcado em 17. Sem a folga, num clipe alinhado com os quadros, 1 em cada 3 saía repetido.
 */
export const SHOWN_SLACK = 1e-3;
/** Menor duração de um clipe (s). */
export const MIN_DURATION = 0.04;
export const SAMPLE_RATE = 48000;
/** Uma amostra de áudio a 48 kHz (s). */
export const SAMPLE = 1 / SAMPLE_RATE;

/** Arredonda a 1 ms. */
export const round = (n: number): number => Math.round(n * 1000) / 1000;

/** Quadro mais próximo de `t` para o fps dado. */
export const snapToFrame = (t: number, fps: number): number => Math.round(t * fps) / fps;
