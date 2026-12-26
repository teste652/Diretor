// Curvas de velocidade prontas: a velocidade muda no meio do vídeo (rápido, câmera lenta, rápido de novo), com a
// duração do clipe na linha do tempo igual. São pontos de animação comuns na propriedade `speed` (src/core/speed.ts):
// depois de pôr, a pessoa ajusta cada ponto no gráfico (Alt+K → Velocidade).

import { type Clip, newId } from './model';
import type { Op } from './operations';

export interface SpeedShape {
  id: string;
  label: string;
  hint: string;
  /** [onde no clipe (0 a 1), velocidade (×)]. */
  points: readonly (readonly [number, number])[];
}

export const SPEED_SHAPES: readonly SpeedShape[] = [
  { id: 'fastSlowFast', label: 'Rápido, lento, rápido', hint: 'Corre, fica em câmera lenta no meio e corre de novo', points: [[0, 2.5], [0.3, 2.5], [0.42, 0.4], [0.58, 0.4], [0.7, 2.5], [1, 2.5]] },
  { id: 'slowFastSlow', label: 'Lento, rápido, lento', hint: 'Começa em câmera lenta, dispara no meio e freia de novo', points: [[0, 0.5], [0.28, 0.5], [0.42, 3], [0.58, 3], [0.72, 0.5], [1, 0.5]] },
  { id: 'brake', label: 'Começa rápido e freia', hint: 'Entra correndo e termina em câmera lenta', points: [[0, 3], [0.35, 3], [0.6, 0.4], [1, 0.4]] },
  { id: 'launch', label: 'Começa lento e acelera', hint: 'Entra em câmera lenta e sai correndo', points: [[0, 0.4], [0.4, 0.4], [0.65, 3], [1, 3]] },
];

/** As operações que põem a curva `shape` no vídeo (no lugar da que houver). Um passo só de desfazer. */
export function speedShapeOps(c: Clip, shape: SpeedShape): Op[] {
  const ops: Op[] = [];
  if (c.props.speed?.keyframes.length) ops.push({ op: 'clearKeyframes', clipId: c.id, prop: 'speed' });
  for (const [u, v] of shape.points)
    ops.push({ op: 'setKeyframe', clipId: c.id, prop: 'speed', t: Math.round(u * c.duration * 1000) / 1000, v, ease: 'easeInOut', keyframeId: newId('kf') });
  return ops;
}
