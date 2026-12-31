// Onda em círculo (src/core/waveSpec.ts): quem são as cenas de cada onda e em que pé a onda está num instante.
// O desenho (o recorte das cenas e o anel) fica em render.ts.

import { coversFrame } from './time';
import { clipsChanged, clipsEpoch } from './epoch';
import { type Clip, type Project, type ShapeClip } from './model';
import { ease } from './properties';
import type { WaveSpec } from './waveSpec';

export type WaveClip = ShapeClip & { wave: WaveSpec };
export const isWave = (c: Clip | undefined): c is WaveClip => !!c && c.kind === 'shape' && !!c.wave;

/**
 * As ondas de cada lista de camadas, guardadas: quem desenha pergunta muitas vezes por quadro. As operações mudam a
 * lista no lugar, e por isso avisam (`wavesChanged`); fora delas, a lista guardada só vale enquanto as ondas dela
 * continuam nos mesmos lugares.
 */
const found = new WeakMap<Project['clips'], { epoch: number; n: number; at: number[]; list: WaveClip[] }>();
/** Uma operação mexeu nas camadas: as listas guardadas deixam de valer. */
export const wavesChanged = clipsChanged;

/** As ondas do projeto. */
export function wavesOf(p: Project): WaveClip[] {
  const had = found.get(p.clips);
  if (had && had.epoch === clipsEpoch() && had.n === p.clips.length && had.list.every((w, i) => p.clips[had.at[i]] === w && !!w.wave)) return had.list;
  const at: number[] = [];
  const list: WaveClip[] = [];
  p.clips.forEach((c, i) => {
    if (!isWave(c)) return;
    at.push(i);
    list.push(c);
  });
  found.set(p.clips, { epoch: clipsEpoch(), n: p.clips.length, at, list });
  return list;
}

/** Quanto do caminho o raio já fez (0 a 1, já com a curva; pode passar um pouco de 1 nas curvas que passam do ponto). */
export function waveProgress(w: WaveClip, t: number): number {
  const u = Math.min(1, Math.max(0, (t - w.start) / Math.max(1e-6, w.duration)));
  return u >= 1 ? 1 : u <= 0 ? 0 : ease(w.wave.ease, u, w.wave.curve);
}

/** A onda ainda não começou, está passando ou já passou (a mesma folga dos clipes, em coversFrame). */
export const wavePhase = (w: { start: number; duration: number }, t: number): 'before' | 'during' | 'after' => (coversFrame(w, t) ? 'during' : t < w.start ? 'before' : 'after');

/** O papel de uma camada (ou grupo) nas ondas do projeto: em qual ela sai e em qual ela entra. */
export function waveRoles(p: Project, id: string): { wave: WaveClip; role: 'out' | 'in' }[] {
  const out: { wave: WaveClip; role: 'out' | 'in' }[] = [];
  for (const w of wavesOf(p)) {
    if (w.wave.out === id) out.push({ wave: w, role: 'out' });
    if (w.wave.in === id && w.wave.in !== w.wave.out) out.push({ wave: w, role: 'in' });
  }
  return out;
}

export type WaveCut = { wave: WaveClip; /** A camada aparece só dentro do círculo (senão, só fora). */ inside: boolean };

/**
 * Como as ondas deixam uma camada (ou grupo) no instante: inteira, escondida, ou cortada pelo círculo das ondas que
 * estão passando. Vale a onda mais recente: depois que ela passa, a cena que saiu fica escondida e a que entrou fica
 * inteira; antes da primeira onda, a cena que vai entrar ainda não aparece.
 */
export function waveState(p: Project, id: string, t: number): 'whole' | 'hidden' | WaveCut[] {
  const roles = waveRoles(p, id);
  if (!roles.length) return 'whole';
  const now = roles.filter((r) => wavePhase(r.wave, t) === 'during');
  if (now.length) return now.map(({ wave, role }) => ({ wave, inside: (role === 'in') !== !!wave.wave.close }));
  const end = (w: WaveClip) => w.start + w.duration;
  const past = roles.filter((r) => wavePhase(r.wave, t) === 'after').sort((a, b) => end(b.wave) - end(a.wave))[0];
  if (past) return past.role === 'out' ? 'hidden' : 'whole';
  const next = [...roles].sort((a, b) => a.wave.start - b.wave.start)[0];
  return next.role === 'in' ? 'hidden' : 'whole';
}

/** Uma onda está passando por este grupo agora (ele tem de entrar no quadro como uma peça só para ser cortado). */
export const waveCutsNow = (p: Project, id: string, t: number): boolean => hasWaves(p) && Array.isArray(waveState(p, id, t));

/** O projeto tem alguma onda? (Sem elas, nada disto custa.) */
export function hasWaves(p: Project): boolean {
  return wavesOf(p).length > 0;
}
