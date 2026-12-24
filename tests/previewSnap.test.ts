import { describe, expect, it } from 'vitest';
import { lockAxis, snapAxis } from '../src/core/previewSnap';

describe('ímã ao arrastar na prévia', () => {
  it('o meio da camada gruda no meio do quadro dentro da folga', () => {
    expect(snapAxis(955, 100, 1920, 10)).toEqual({ delta: 5, guide: 960 });
    expect(snapAxis(966, 100, 1920, 10)).toEqual({ delta: -6, guide: 960 });
    expect(snapAxis(940, 100, 1920, 10)).toBeNull();
  });
  it('as bordas grudam nas bordas do quadro', () => {
    expect(snapAxis(104, 100, 1920, 10)).toEqual({ delta: -4, guide: 0 });
    expect(snapAxis(1815, 100, 1920, 10)).toEqual({ delta: 5, guide: 1920 });
  });
  it('camada girada (sem metade) só gruda pelo meio', () => {
    expect(snapAxis(104, null, 1920, 10)).toBeNull();
    expect(snapAxis(962, null, 1920, 10)).toEqual({ delta: -2, guide: 960 });
  });
  it('camada do tamanho do quadro não fica presa nas bordas: só o meio vale', () => {
    expect(snapAxis(965, 958, 1920, 10)).toEqual({ delta: -5, guide: 960 });
    expect(snapAxis(975, 960, 1920, 10)).toBeNull();
  });
  it('Shift deixa só o eixo em que o mouse andou mais', () => {
    expect(lockAxis(30, -8)).toEqual({ dx: 30, dy: 0 });
    expect(lockAxis(3, -40)).toEqual({ dx: 0, dy: -40 });
  });
});
