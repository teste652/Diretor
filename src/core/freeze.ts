// Congelar quadro: um pedaço de vídeo que mostra sempre o mesmo quadro (sem som), inserido na agulha. O que vem
// depois anda para a direita em todas as faixas (como inserir), e o pedaço parado pode ser esticado à vontade
// (usar de fundo, pôr texto por cima). Ver `VideoClip.freeze` e as operações freezeFrame/insertFreeze.

import { type Clip, type Project, type VideoClip } from './model';
import { EPS, MIN_DURATION } from './time';

/** Duração do quadro parado quando não se diz outra (s), como no CapCut. */
export const FREEZE_DEFAULT = 3;
/** Mais longo que isso é engano (s): dez minutos de um quadro só. */
export const FREEZE_MAX = 600;

/** O vídeo é um quadro parado. */
export const isFrozen = (c: Clip): boolean => c.kind === 'video' && c.freeze === true;

/**
 * O vídeo que o congelar usa no instante `at`: o `clipId` dado (se ele passa por `at`, ou termina nele) ou, sem ele,
 * o vídeo de cima (o último desenhado) que aparece em `at`; sem nenhum, o que termina exatamente em `at` (congelar
 * o último quadro). Faixa oculta não conta (o quadro dela nem aparece).
 */
export function freezeTarget(p: Project, at: number, clipId?: string): VideoClip | undefined {
  const hidden = new Set(p.tracks.filter((t) => t.hidden).map((t) => t.id));
  const covers = (c: Clip) => c.start - EPS <= at && at < c.start + c.duration - EPS;
  const endsAt = (c: Clip) => Math.abs(c.start + c.duration - at) <= MIN_DURATION / 2;
  if (clipId !== undefined) {
    const c = p.clips.find((x) => x.id === clipId);
    return c?.kind === 'video' && (covers(c) || endsAt(c)) ? c : undefined;
  }
  // Na ordem de desenho: a linha de cima por último (é a que aparece).
  const vids = p.clips
    .filter((c): c is VideoClip => c.kind === 'video' && !hidden.has(c.trackId))
    .map((c, i) => ({ c, i }))
    .sort((x, y) => (x.c.row ?? 0) - (y.c.row ?? 0) || x.i - y.i)
    .map((x) => x.c);
  for (let i = vids.length - 1; i >= 0; i--) if (covers(vids[i])) return vids[i];
  for (let i = vids.length - 1; i >= 0; i--) if (endsAt(vids[i])) return vids[i];
  return undefined;
}

/**
 * Onde o quadro parado entra e de que instante do vídeo `c` (relativo ao clipe) sai o quadro: no meio, o quadro da
 * agulha; a menos de um pedaço mínimo do começo, o primeiro quadro (entra antes do vídeo); perto do fim, o último
 * quadro (entra depois dele).
 */
export function freezePlacement(c: VideoClip, at: number, fps: number): { at: number; t: number; edge: 'start' | 'middle' | 'end' } {
  const end = c.start + c.duration;
  if (at - c.start < MIN_DURATION - EPS) return { at: c.start, t: 0, edge: 'start' };
  if (end - at < MIN_DURATION - EPS) return { at: end, t: Math.max(0, c.duration - 1 / fps), edge: 'end' };
  return { at, t: at - c.start, edge: 'middle' };
}
