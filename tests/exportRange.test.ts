import { describe, expect, it } from 'vitest';
import { projectDuration } from '../src/core/model';
import { projectRange } from '../src/core/exportRange';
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
});
