import { describe, expect, it } from 'vitest';
import { settle } from '../src/core/attach';
import { canvasLoss, forgetOnCanvasLoss, onCanvasLoss, simulateCanvasLoss } from '../src/core/lostCanvases';
import { createProject, type Project } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { layerQuad } from '../src/core/render';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const box = (id: string, extra: object = {}): Op => ({ op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 4, shape: { type: 'rect', width: 400, height: 400, color: '#ff0000' }, ...extra } }) as Op;
const set = (clipId: string, prop: string, value: number): Op => ({ op: 'setProperty', clipId, prop, value });
/** A largura e o meio (x) da camada na tela, já com o que ela recebe dos grupos. */
const span = (p: Project, id: string) => {
  const q = settle(p, 1);
  const xs = layerQuad(q, q.clips.find((c) => c.id === id)!, 1)!.map((v) => v[0]);
  return { width: Math.max(...xs) - Math.min(...xs), mid: (Math.max(...xs) + Math.min(...xs)) / 2 };
};

describe('grupo comum com grupo 3D dentro', () => {
  // Duas camadas 3D num grupo 3D, e esse grupo junto de uma camada plana num grupo comum.
  const nested = () =>
    run(createProject(), [
      box('a', { threeD: true }),
      box('b', { threeD: true }),
      box('plana'),
      { op: 'group', clipIds: ['a', 'b'], id: 'dentro' },
      { op: 'group', clipIds: ['dentro', 'plana'], id: 'fora' },
    ]);
  it('o tamanho e o lugar do grupo de fora valem uma vez só', () => {
    const p = run(nested(), [set('fora', 'scale', 0.5), set('fora', 'x', 300)]);
    // A camada plana sempre saiu certa: a 3D tem de sair igual a ela.
    expect(span(p, 'plana').width).toBeCloseTo(200, 0);
    expect(span(p, 'plana').mid).toBeCloseTo(300, 0);
    expect(span(p, 'a').width).toBeCloseTo(200, 0);
    expect(span(p, 'a').mid).toBeCloseTo(300, 0);
  });
  it('o grupo 3D de dentro continua levando as camadas dele', () => {
    const p = run(nested(), [set('dentro', 'x', 100), set('fora', 'scale', 0.5)]);
    expect(span(p, 'a').width).toBeCloseTo(200, 0);
    expect(span(p, 'a').mid).toBeCloseTo(50, 0);
  });
});

describe('a placa de vídeo reiniciou', () => {
  it('quem guarda canvas esquece e quem mostra imagem é avisado', () => {
    let forgot = 0;
    let told = 0;
    forgetOnCanvasLoss(() => forgot++);
    const stop = onCanvasLoss(() => told++);
    const before = canvasLoss.count;
    simulateCanvasLoss();
    expect([forgot, told, canvasLoss.count - before]).toEqual([1, 1, 1]);
    stop();
    simulateCanvasLoss();
    expect([forgot, told]).toEqual([2, 1]);
  });
});
