// Previsão de tempo da exportação: quanto trabalho cada quadro dá. Contar todos os quadros iguais engana feio num
// projeto que começa leve e depois enche a tela (o anúncio do Map(IA) mostrava ~10 min e levou mais de 2 h).

import type { Project } from './model';
import { drawItemsAt, seenItems, trailShots } from './render';

/** O que um quadro vazio custa (ler o quadro pronto e mandar para o arquivo), em desenhos de camada. */
export const WORK_BASE = 40;
/** De quanto em quanto tempo do vídeo o trabalho é medido (entre um e outro, a conta liga os pontos). */
export const WORK_STEP = 0.25;

/**
 * O trabalho de desenhar o instante `t`, em desenhos de camada: cada camada conta uma vez, e a camada (ou a cena 3D
 * inteira) com Rastro ao andar conta as vezes que o rastro a faz desenhar neste quadro (até 32). `k`: a escala da saída.
 */
export function workAt(p: Project, t: number, k = 1, trail = true): number {
  const opts = { trail };
  let work = WORK_BASE;
  for (const item of seenItems(drawItemsAt(p, t), t)) {
    if (item.kind === 'scene') work += item.clips.length * trailShots(p, item.clips, t, k, opts);
    else if (item.kind === 'clip') work += trailShots(p, [item.clip], t, k, opts);
    else work += 2;
  }
  return work;
}

/**
 * O trabalho acumulado dos `total` quadros a partir de `from` (segundos): `out[f]` é o trabalho dos quadros antes de
 * `f`, e `out[total]` o do vídeo todo. A parte já feita é `out[f] / out[total]`.
 */
export function frameWork(p: Project, fps: number, total: number, from = 0, k = 1, trail = true): Float64Array {
  const end = from + total / fps;
  const points = Math.max(1, Math.ceil((end - from) / WORK_STEP));
  const at = Array.from({ length: points + 1 }, (_, i) => workAt(p, Math.min(end, from + i * WORK_STEP), k, trail));
  const out = new Float64Array(total + 1);
  for (let f = 0; f < total; f++) {
    const x = Math.min(points, f / fps / WORK_STEP);
    const i = Math.min(points - 1, Math.floor(x));
    out[f + 1] = out[f] + at[i] + (at[i + 1] - at[i]) * (x - i);
  }
  return out;
}

/** Segundos que faltam, pelo trabalho: o tempo gasto até aqui vezes o trabalho que falta sobre o que já foi feito. */
export function remainingByWork(elapsed: number, done: number): number | null {
  return done > 0 && done <= 1 && elapsed > 0 ? (elapsed * (1 - done)) / done : null;
}
