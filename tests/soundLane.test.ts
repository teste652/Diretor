import { describe, expect, it } from 'vitest';
import '../src/core/render';
import { duckPaths, voiceClips } from '../src/core/audio/plan';
import { type AudioClip, createProject, type MediaItem, parseProject, type Project, soundLaneOf } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const sound = (id: string, duration: number): MediaItem => ({ id, path: `/s/${id}.wav`, name: `${id}.wav`, duration, width: 0, height: 0, hasAudio: true });
const make = (ops: Op[] = []): Project => {
  const p = createProject();
  p.media.push(sound('fala', 2), sound('longa', 2.8), sound('curta', 1.5), sound('trilha', 20));
  return run(p, [
    { op: 'addClip', clip: { kind: 'audio', id: 'musica', mediaId: 'trilha', start: 0 } },
    { op: 'addClip', clip: { kind: 'audio', id: 'voz', track: 'voice', mediaId: 'fala', start: 1 } },
    ...ops,
  ]);
};
const clip = (p: Project, id: string) => p.clips.find((c) => c.id === id) as AudioClip;

describe('Arquivo de voz na faixa de voz', () => {
  it('conta como voz e faz a música abaixar, sem ponto de volume', () => {
    const p = make();
    expect(soundLaneOf(p, clip(p, 'voz'))).toBe('voice');
    expect(voiceClips(p).map((c) => c.id)).toEqual(['voz']);
    expect(duckPaths(p)).toEqual(['/s/fala.wav']);
    expect(soundLaneOf(parseProject(JSON.parse(JSON.stringify(p))), clip(p, 'voz'))).toBe('voice');
  });
  it('mudar de faixa leva o volume, os pontos e o efeito', () => {
    const p = make([{ op: 'setKeyframe', clipId: 'voz', prop: 'volume', t: 0, v: -6 }, { op: 'updateClip', clipId: 'voz', set: { fadeIn: 0.2, soundFx: { preset: 'eco' } } }]);
    const q = run(p, [{ op: 'updateClip', clipId: 'voz', set: { track: 'sounds' } }]);
    expect(soundLaneOf(q, clip(q, 'voz'))).toBe('sounds');
    expect({ ...clip(q, 'voz'), trackId: '' }).toEqual({ ...clip(p, 'voz'), trackId: '' });
    expect(duckPaths(q)).toEqual([]);
    expect(soundLaneOf(run(q, [{ op: 'updateClip', clipId: 'voz', set: { track: 'music' } }]), clip(q, 'voz'))).toBe('sounds');
  });
  it('recusa a faixa que não existe e o que não é áudio', () => {
    const p = make([{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'Oi', start: 0, duration: 1 } }]);
    expect(() => run(p, [{ op: 'updateClip', clipId: 'voz', set: { track: 'video' as 'voice' } }])).toThrow(/track vale só para áudio/);
    expect(() => run(p, [{ op: 'updateClip', clipId: 't', set: { track: 'voice' } }])).toThrow(/track vale só para áudio/);
  });
  it('trocar a voz: mesmo começo, duração do arquivo novo, e o resto anda só se pedir', () => {
    const p = make([
      { op: 'addClip', clip: { kind: 'title', id: 'antes', text: 'A', start: 1, duration: 1 } },
      { op: 'addClip', clip: { kind: 'title', id: 'depois', text: 'B', start: 3, duration: 1 } },
      { op: 'addClip', clip: { kind: 'audio', id: 'voz2', track: 'voice', mediaId: 'fala', start: 3.5 } },
      { op: 'addClip', clip: { kind: 'title', id: 'g1', text: 'C', start: 0, duration: 8 } },
      { op: 'addClip', clip: { kind: 'title', id: 'g2', text: 'D', start: 5, duration: 2 } },
      { op: 'group', clipIds: ['g1', 'g2'], id: 'grupo' },
    ]);
    const starts = (q: Project) => Object.fromEntries(['musica', 'voz', 'antes', 'depois', 'voz2', 'g2'].map((id) => [id, Math.round(clip(q, id).start * 1000) / 1000]));
    const swap: Op = { op: 'swapMedia', clipId: 'voz', mediaId: 'longa', whole: true };
    const stay = run(p, [swap]);
    expect([clip(stay, 'voz').start, clip(stay, 'voz').duration, clip(stay, 'voz').in]).toEqual([1, 2.8, 0]);
    expect(starts(stay)).toEqual(starts(p));
    const { project: push, applied } = applyOps(p, [{ ...swap, push: true }]);
    // O que está dentro de um grupo que começou antes fica com o grupo.
    expect(starts(push)).toEqual({ musica: 0, voz: 1, antes: 1, depois: 3.8, voz2: 4.3, g2: 5 });
    // A proposta guarda o que foi aplicado: ao aceitar, nada anda duas vezes.
    expect(starts(run(p, applied))).toEqual(starts(push));
    const pull = run(p, [{ op: 'swapMedia', clipId: 'voz', mediaId: 'curta', whole: true, push: true }]);
    expect(clip(pull, 'voz').duration).toBe(1.5);
    expect(starts(pull).depois).toBe(2.5);
    expect(() => run(p, [{ op: 'swapMedia', clipId: 'voz', mediaId: 'longa', push: true }])).toThrow(/push vale junto/);
  });
});
