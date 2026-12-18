import { describe, expect, it } from 'vitest';
import { keyNeighbors, keyStop } from '../src/core/keyframeJump';
import { type Clip, createProject, findClip } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { keyframeAt, propAtPlayhead } from '../src/core/properties';
import { isActiveAt } from '../src/core/render';

type O = Parameters<typeof applyOps>[1][number];
const kf = (id: string, prop: string, t: number, v: number): O => ({ op: 'setKeyframe', clipId: id, prop, t, v, ease: 'linear', keyframeId: `${id}-${prop}-${t}` });

// Dois títulos na mesma linha: A em [2, 6) e B em [6, 9).
function dois(...ops: O[]): Clip[] {
  const p = applyOps(createProject(), [
    { op: 'addClip', clip: { kind: 'title', id: 'a', text: 'A', start: 2, duration: 4 } },
    { op: 'addClip', clip: { kind: 'title', id: 'b', text: 'B', start: 6, duration: 3 } },
    ...ops,
  ]).project;
  return [findClip(p, 'a')!, findClip(p, 'b')!];
}

describe('pular de keyframe', () => {
  it('Tamanho no começo e na metade: ◀ ▶ vão de um para o outro, a partir de qualquer ponto da agulha', () => {
    const [a] = dois(kf('a', 'scale', 0, 1), kf('a', 'scale', 2, 0.5));
    expect(keyNeighbors([a], 3, ['scale'])).toEqual({ prev: 2, next: 4 });
    // Agulha em cima de um ponto: ele não conta.
    expect(keyNeighbors([a], 2, ['scale'])).toEqual({ next: 4 });
    expect(keyNeighbors([a], 4, ['scale'])).toEqual({ prev: 2 });
    // Antes e depois do clipe.
    expect(keyNeighbors([a], 0, ['scale'])).toEqual({ next: 2 });
    expect(keyNeighbors([a], 8, ['scale'])).toEqual({ prev: 4 });
  });

  it('cada propriedade só olha os pontos dela; sem `props`, todas', () => {
    const [a] = dois(kf('a', 'scale', 0, 1), kf('a', 'scale', 3, 2), kf('a', 'opacity', 1, 0), kf('a', 'opacity', 2, 1));
    expect(keyNeighbors([a], 2.5, ['scale'])).toEqual({ prev: 2, next: 5 });
    expect(keyNeighbors([a], 3.5, ['opacity'])).toEqual({ prev: 3, next: 4 });
    expect(keyNeighbors([a], 3.5, ['volume'])).toEqual({});
    expect(keyNeighbors([a], 3.5)).toEqual({ prev: 3, next: 4 });
    // Um grupo (Motion 3D: posição x e y juntos).
    const [g] = dois(kf('a', 'x', 1, 0), kf('a', 'y', 3, 50));
    expect(keyNeighbors([g], 4, ['x', 'y'])).toEqual({ prev: 3, next: 5 });
  });

  it('o ponto no fim exato do clipe para um tico antes: a prévia ainda mostra o clipe e o ◆ fica aceso', () => {
    const [a, b] = dois(kf('a', 'scale', 0, 1), kf('a', 'scale', 4, 2), kf('b', 'opacity', 0, 0));
    const fim = keyStop(a, 4);
    expect(fim).toBeLessThan(6);
    expect(fim).toBeGreaterThan(6 - 1e-3);
    expect(isActiveAt(a, fim)).toBe(true);
    expect(propAtPlayhead(a, 'scale', fim).keyframe?.id).toBe('a-scale-4');
    expect(keyNeighbors([a], 3, ['scale']).next).toBe(fim);
    // De lá, o próximo do projeto é o ponto no começo de B (não se juntam), e o anterior volta ao começo de A.
    expect(keyNeighbors([a, b], fim)).toEqual({ prev: 2, next: 6 });
    expect(keyNeighbors([a, b], 6)).toEqual({ prev: fim });
    expect(keyframeAt(b.props.opacity, 6 - b.start)?.id).toBe('b-opacity-0');
  });

  it('agulha a menos de um quadro do ponto, mas fora dele, ainda vai até o ponto', () => {
    const [a] = dois(kf('a', 'x', 1, 0), kf('a', 'x', 2, 100));
    expect(keyNeighbors([a], 3 + 1 / 60, ['x'])).toEqual({ prev: 3, next: 4 });
  });
});
