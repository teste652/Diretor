import { describe, expect, it } from 'vitest';
import { type Project, createProject, findClip } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const box = (id: string, w: number, x: number, y: number, start = 0): Op[] => [
  { op: 'addClip', clip: { kind: 'shape', id, start, duration: 4, shape: { type: 'rect', width: w, height: 100 } } },
  { op: 'setProperty', clipId: id, prop: 'x', value: x },
  { op: 'setProperty', clipId: id, prop: 'y', value: y },
];
const p0 = run(createProject('t', { width: 1920, height: 1080 }), [...box('a', 100, -500, 0), ...box('b', 300, 0, 50, 1), ...box('c', 100, 100, -80)]);
const at = (p: Project, id: string, k: string, t = 1) => evalClipProp(findClip(p, id)!, k, t);
const ids = ['a', 'b', 'c'];

describe('várias camadas juntas (arrange)', () => {
  it('alinha pela borda e pelo meio, na escolha ou no quadro', () => {
    const l = run(p0, [{ op: 'arrange', clipIds: ids, align: 'left' }]);
    expect(ids.map((id) => at(l, id, 'x'))).toEqual([-500, -400, -500]);
    const m = run(p0, [{ op: 'arrange', clipIds: ids, align: 'middle', to: 'frame' }]);
    expect(ids.map((id) => at(m, id, 'y'))).toEqual([0, 0, 0]);
    const r = run(p0, [{ op: 'arrange', clipIds: ['a'], align: 'right', to: 'frame' }]);
    expect(at(r, 'a', 'x')).toBe(910);
  });
  it('distribui com o mesmo vão; a primeira e a última ficam', () => {
    const p = run(p0, [{ op: 'setProperty', clipId: 'c', prop: 'x', value: 700 }, { op: 'arrange', clipIds: ids, distribute: 'x' }]);
    expect([at(p, 'a', 'x'), at(p, 'c', 'x')]).toEqual([-500, 700]);
    // Vão de -450 a (b.x - 150) igual ao de (b.x + 150) a 650.
    expect(at(p, 'b', 'x')).toBeCloseTo(100);
    const g = run(p0, [{ op: 'arrange', clipIds: ids, distribute: 'x', gap: 20 }]);
    expect(at(g, 'b', 'x') - 150 - (at(g, 'a', 'x') + 50)).toBeCloseTo(20);
    expect(at(g, 'c', 'x') - 50 - (at(g, 'b', 'x') + 150)).toBeCloseTo(20);
  });
  it('leva a animação inteira, e uma camada de dentro de um grupo girado vai para o lugar certo', () => {
    let p = run(p0, [{ op: 'setKeyframes', clipId: 'a', prop: 'x', keys: [[0, -500], [1, -300]] }, { op: 'arrange', clipIds: ids, align: 'left', at: 1 }]);
    expect(at(p, 'a', 'x', 1) - at(p, 'a', 'x', 0)).toBeCloseTo(200);
    p = run(p0, [{ op: 'group', clipIds: ['a', 'c'], id: 'g' }, { op: 'setProperty', clipId: 'g', prop: 'scale', value: 2 }, { op: 'arrange', clipIds: ['g'], align: 'left', to: 'frame' }]);
    // O grupo vai de -550 a 150 em volta de -200, dobrado: -900 a 500. Encosta em -960.
    expect(at(p, 'g', 'x')).toBeCloseTo(-60);
  });
  it('uma depois da outra e acabando juntas', () => {
    const p = run(p0, [{ op: 'arrange', clipIds: ['c', 'a', 'b'], stagger: 0.2, sameEnd: true }]);
    expect(['c', 'a', 'b'].map((id) => findClip(p, id)!.start)).toEqual([0, 0.2, 0.4]);
    expect(ids.map((id) => findClip(p, id)!.start + findClip(p, id)!.duration)).toEqual([4.4, 4.4, 4.4]);
  });
  it('recusa pedido vazio, camada repetida ou uma só', () => {
    for (const o of [{ clipIds: ids }, { clipIds: ['a', 'a'], align: 'left' }, { clipIds: ['a'], distribute: 'x' }, { clipIds: ['x', 'a'], align: 'left' }]) expect(() => run(p0, [{ op: 'arrange', ...o } as Op])).toThrow();
  });
});
