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

/** Um ponto do andamento: segundos desde o primeiro quadro, e as partes já feitas (0 a 1) dos quadros e do trabalho. */
export interface PaceSample {
  elapsed: number;
  frames: number;
  work: number;
}

/** De quantos em quantos segundos o andamento é anotado, e quantos pontos ficam (cheio, sai um sim, um não). */
export const PACE_EVERY = 2;
export const PACE_MAX = 240;

/** Anota o andamento de agora na lista (no lugar): no máximo um ponto a cada `PACE_EVERY` segundos. */
export function notePace(list: PaceSample[], s: PaceSample): void {
  // A exportação recomeçou (o codificador foi trocado): o andamento de antes não vale.
  if (list.length && s.frames < list[list.length - 1].frames) list.length = 0;
  const last = list[list.length - 1];
  if (last && (s.elapsed - last.elapsed < PACE_EVERY || s.frames <= last.frames)) return;
  list.push(s);
  if (list.length > PACE_MAX) for (let i = list.length - 2; i > 0; i -= 2) list.splice(i, 1);
}

/**
 * Segundos que faltam, pelo andamento anotado. O tempo de um quadro tem uma parte fixa (ler o quadro pronto e mandar
 * ao codificador) e uma que cresce com o que há para desenhar. Só pelo trabalho, um vídeo comprido e leve mostrava
 * 25% a mais do que faltava do começo ao fim (e 6 horas no primeiro meio minuto, para 53 minutos de verdade); só pelos
 * quadros, um projeto que enche a tela depois prometia um fim rápido. Aqui as duas partes são medidas nos trechos já
 * exportados (tempo = a × quadros + b × trabalho, sem nenhuma das duas negativa) e o que falta sai delas. O primeiro
 * ponto fica de fora da conta do tempo: o começo abre os vídeos e confere a placa, e não diz nada do resto.
 *
 * `prior`: a estimativa de antes de começar (segundos para o vídeo todo). No começo ela vale mais do que o pouco que
 * foi medido, e vai saindo até 5% do vídeo ou 2 minutos. null: ainda sem medida.
 */
export function remainingByPace(samples: readonly PaceSample[], prior?: number): number | null {
  const last = samples[samples.length - 1];
  if (!last || samples.length < 2) return prior && last ? prior * (1 - last.frames) : null;
  let ff = 0;
  let fw = 0;
  let ww = 0;
  let fe = 0;
  let we = 0;
  for (let i = 1; i < samples.length; i++) {
    const f = samples[i].frames - samples[i - 1].frames;
    const w = samples[i].work - samples[i - 1].work;
    const e = samples[i].elapsed - samples[i - 1].elapsed;
    ff += f * f;
    fw += f * w;
    ww += w * w;
    fe += f * e;
    we += w * e;
  }
  if (!(ff > 0)) return null;
  // Mínimos quadrados com a e b de zero para cima: os dois juntos e, se um sair negativo, só o outro. Enquanto os
  // quadros e o trabalho andam iguais (só um jeito de quadro foi visto) não dá para separar: metade para cada um, que é
  // o que as medidas no computador do Bruno mostram num trecho leve (uns 45 ms fixos em 80 a 100).
  const det = ff * ww - fw * fw;
  let a = fe / ff / 2;
  let b = ww > 0 ? we / ww / 2 : 0;
  if (!(ww > 0)) a = fe / ff;
  else if (det > 1e-6 * ff * ww) {
    const a2 = (fe * ww - we * fw) / det;
    const b2 = (we * ff - fe * fw) / det;
    if (a2 >= 0 && b2 >= 0) [a, b] = [a2, b2];
    else if (a2 < 0) [a, b] = [0, we / ww];
    else [a, b] = [fe / ff, 0];
  }
  const measured = Math.max(0, a * (1 - last.frames) + b * (1 - last.work));
  if (!prior || !(prior > 0)) return measured;
  const trust = Math.min(1, Math.max(last.frames / 0.05, last.elapsed / 120));
  return measured * trust + prior * (1 - last.frames) * (1 - trust);
}
