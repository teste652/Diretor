// Velocidade do clipe (câmera lenta e acelerado). Um vídeo ou uma música com `speed` toca o arquivo mais devagar
// (0,5×) ou mais rápido (2×): `in` continua sendo o ponto de entrada no arquivo (segundos do arquivo) e `duration` o
// tamanho na linha do tempo (segundos da linha do tempo). O trecho do arquivo que o clipe mostra mede
// `duration × speed`. Toda conversão entre o tempo da linha do tempo e o tempo do arquivo passa por aqui, então a
// prévia, a exportação, o som, a onda, o rastreio e os cortes usam a mesma conta.
//
// O som acompanha sem mudar o tom da voz (atempo do ffmpeg, feito uma vez em segundo plano, como a Voz recomendada).

import type { Clip, MediaClip } from './model';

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

/** Tempo no arquivo para o instante `t` da linha do tempo (sem prender ao arquivo; o quadro parado fica no `in`). */
export function toSource(c: MediaClip, t: number): number {
  if (c.kind === 'video' && c.freeze) return c.in;
  return c.in + (t - c.start) * speedOf(c);
}

/** Instante da linha do tempo em que o clipe mostra o ponto `src` do arquivo. */
export const toTimeline = (c: MediaClip, src: number): number => c.start + (src - c.in) / speedOf(c);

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
