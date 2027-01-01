// Pular de um keyframe para outro: as setinhas ◀ ▶ ao lado de cada ◆ (só os pontos daquela propriedade) e as
// teclas [ e ] (todos os pontos do clipe escolhido). Contas puras, com testes em tests/keyframeJump.test.ts.

import type { Clip } from './model';
import { LAST_IN, SAME_T } from './time';

/**
 * Onde a agulha para num ponto do clipe (`t` no clipe): no próprio ponto. O ponto no fim exato do clipe para um tico
 * antes, porque no fim exato a prévia já mostra o que vem depois (e o ◆ continua aceso: ali o painel já mostra o fim do clipe, ver clipLocalTime).
 */
export function keyStop(c: Clip, t: number): number {
  return c.start + Math.max(0, Math.min(t, c.duration - LAST_IN));
}

/** Folga para "a agulha já está neste ponto" (s): bem menor que o recuo do ponto do fim, para não juntar os dois. */
const HERE = SAME_T / 10;

/**
 * O keyframe anterior e o próximo a partir da agulha em `time` (tempo da linha do tempo), como paradas da agulha
 * (`keyStop`). Um ponto em cima da agulha não conta. Com `props`, só os pontos dessas propriedades; sem, todos.
 */
export function keyNeighbors(clips: readonly Clip[], time: number, props?: readonly string[]): { prev?: number; next?: number } {
  let prev: number | undefined;
  let next: number | undefined;
  for (const c of clips) {
    for (const name of props ?? Object.keys(c.props)) {
      for (const k of c.props[name]?.keyframes ?? []) {
        const at = keyStop(c, k.t);
        if (at < time - HERE && (prev === undefined || at > prev)) prev = at;
        if (at > time + HERE && (next === undefined || at < next)) next = at;
      }
    }
  }
  return { prev, next };
}
