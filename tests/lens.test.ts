import { describe, expect, it } from 'vitest';
import { focusFor, lensAt, lensLook } from '../src/core/lens';
import { type Layer3DClip, type Project, createProject, findClip } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { drawItemsAt } from '../src/core/render';
import { settle } from '../src/core/attach';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const layer = (id: string, z: number): Op[] => [
  { op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 4, threeD: true } },
  { op: 'setProperty', clipId: id, prop: 'z', value: z },
];
const base = run(createProject('t', { width: 1920, height: 1080 }), [...layer('perto', 600), ...layer('meio', 0), ...layer('longe', -1500), { op: 'addClip', clip: { kind: 'camera', id: 'cam', start: 0, duration: 4 } }]);
const set = (o: Record<string, number>): Op[] => Object.entries(o).map(([prop, value]) => ({ op: 'setProperty', clipId: 'cam', prop, value }));
const scenes = (p: Project, t = 1) => drawItemsAt(settle(p, t), t).flatMap((i) => (i.kind === 'scene' ? [i.clips] : []));

describe('foco e neblina da câmera', () => {
  it('desligados, nada muda: uma cena só', () => {
    expect(lensAt(base, 1)).toBeNull();
    expect(scenes(base).map((s) => s.map((c) => c.id))).toEqual([['perto', 'meio', 'longe']]);
  });
  it('o que está no foco fica nítido e o resto desfoca, da mais longe para a mais perto', () => {
    const s = scenes(run(base, set({ focusBlur: 100 })));
    expect(s.map((x) => x[0].id)).toEqual(['longe', 'meio', 'perto']);
    const blur = s.map((x) => (x[0] as { blur?: number }).blur ?? 0);
    expect(blur[1]).toBe(0);
    expect(blur[0]).toBeGreaterThan(20);
    expect(blur[2]).toBeGreaterThan(20);
  });
  it('focar numa camada serve com a câmera andando e girando', () => {
    const p = run(base, set({ focusBlur: 100, rotY: 30, z: -300, x: 200 }));
    const c = findClip(p, 'longe') as Layer3DClip;
    const q = run(p, set({ focus: focusFor(p, c, 1) }));
    expect(lensLook(q, c, 1, lensAt(q, 1)!).blur).toBe(0);
    // Parada e sem giro, o foco é o próprio Z.
    expect(focusFor(base, c, 1)).toBeCloseTo(-1500);
  });
  it('a neblina cobre pelo Z, na cor pedida (que também se anima)', () => {
    const p = run(base, [...set({ fog: 80, fogFrom: 0, fogTo: -3000 }), { op: 'updateClip', clipId: 'cam', set: { fogColor: '#112233' } }]);
    const fog = scenes(p).flat().map((c) => [c.id, (c as { fog?: { color: string; amount: number } }).fog]);
    expect(fog.find(([id]) => id === 'longe')![1]).toEqual({ color: '#112233', amount: expect.closeTo(0.4) });
    expect(fog.find(([id]) => id === 'meio')![1]).toBeUndefined();
    const a = run(p, [{ op: 'setKeyframes', clipId: 'cam', prop: 'fogColor', keys: [[0, '#000000' as never], [2, '#ffffff' as never]] }]);
    expect((scenes(a, 1).flat().find((c) => c.id === 'longe') as unknown as { fog: { color: string } }).fog.color).toMatch(/^#(7f7f7f|808080)$/);
  });
  it('a cor da neblina é só da câmera', () => {
    expect(() => run(base, [{ op: 'updateClip', clipId: 'meio', set: { fogColor: '#112233' } }])).toThrow();
  });
});
