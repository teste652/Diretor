import { describe, expect, it } from 'vitest';
import { projectDuration } from '../src/core/model';
import { nearLook, projectRange, rangeLook } from '../src/core/exportRange';
import { base, clip, run } from './fixtures';

describe('exportar só o trecho marcado', () => {
  it('fica só o trecho: começa no zero, dura o trecho e o texto de dentro anda junto', () => {
    const p0 = run(base(), [{ op: 'addClip', clip: { kind: 'caption', id: 'c9', text: 'dentro', start: 3, duration: 1 } }]);
    const p = projectRange(p0, 2, 5);
    expect(projectDuration(p)).toBeCloseTo(3, 3);
    expect(clip(p, 'c9').start).toBeCloseTo(1, 3);
    // O projeto aberto não muda.
    expect(projectDuration(p0)).toBe(projectDuration(base()));
    expect(clip(p0, 'c9').start).toBe(3);
  });

  it('faixa travada também é cortada na cópia, e a trava volta como estava', () => {
    const p0 = base();
    const tr = p0.tracks.find((t) => t.kind === 'video')!;
    const locked = run(p0, [{ op: 'updateTrack', trackId: tr.id, set: { locked: true } }]);
    const p = projectRange(locked, 1, 4);
    expect(projectDuration(p)).toBeCloseTo(3, 3);
    expect(p.tracks.find((t) => t.id === tr.id)!.locked).toBe(true);
  });

  it('trecho que cobre tudo (ou vazio) devolve o projeto como está', () => {
    const p0 = base();
    expect(projectRange(p0, 0, projectDuration(p0))).toBe(p0);
    expect(projectRange(p0, 2, 2)).toBe(p0);
  });

  it('trecho que começa um instante antes de um corte: o som continua em cima da imagem', () => {
    const p = projectRange(base(), 5.98, 8);
    expect(p.clips.map((c) => c.id)).toEqual(['v2']);
    expect(clip(p, 'v2').start).toBeCloseTo(0.02, 3);
    expect(projectDuration(p)).toBeCloseTo(2.02, 3);
  });

  // Um grupo de 0 a 8 s com uma camada que só entra aos 2 s: cada um perde um pedaço diferente do começo.
  const grouped = () =>
    run(base(), [
      { op: 'addClip', clip: { kind: 'shape', id: 'g1', start: 0, duration: 8 } },
      { op: 'addClip', clip: { kind: 'shape', id: 'g2', start: 2, duration: 5 } },
      { op: 'addClip', clip: { kind: 'shape', id: 'g3', start: 6, duration: 2 } },
      { op: 'group', clipIds: ['g1', 'g2', 'g3'], id: 'g' },
    ]);

  it('grupo com camada que entra depois: cada uma fica na hora certa do trecho', () => {
    const p = projectRange(grouped(), 3, 7.5);
    expect(['g', 'g1', 'g2', 'g3'].map((id) => [clip(p, id).start, clip(p, id).duration])).toEqual([
      [0, 4.5],
      [0, 4.5],
      [0, 4],
      [3, 1.5],
    ]);
  });

  it('apagar um trecho do meio com um grupo por cima: as camadas dele andam uma vez só', () => {
    const p = run(grouped(), [{ op: 'removeRanges', ranges: [[1, 5]] }]);
    expect(['g', 'g1', 'g2', 'g3'].map((id) => [clip(p, id).start, clip(p, id).duration])).toEqual([
      [0, 4],
      [0, 4],
      [1, 2],
      [2, 2],
    ]);
  });

  it('grupo que fica todo de fora sai com as camadas dele, em qualquer ordem na lista', () => {
    const p0 = grouped();
    for (const clips of [p0.clips, [...p0.clips].reverse()]) {
      const p = projectRange({ ...p0, clips }, 8, 9);
      expect(p.clips.map((c) => c.id).filter((id) => id.startsWith('g'))).toEqual([]);
    }
  });

  it('a imagem do trecho sai do projeto inteiro, e só o que está perto precisa estar pronto antes', () => {
    const p0 = grouped();
    expect(rangeLook(p0, 0, projectDuration(p0))).toBeUndefined();
    const far = run(p0, [{ op: 'addClip', clip: { kind: 'shape', id: 'longe', start: 40, duration: 2 } }]);
    const look = rangeLook(far, 5, 3)!;
    expect(look).toEqual({ project: far, start: 3 });
    expect(nearLook(look, 2).clips.map((c) => c.id)).toEqual(p0.clips.map((c) => c.id));
  });
});
