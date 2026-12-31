import { describe, expect, it } from 'vitest';
import { createProject, findClip, type Project, type ShapeClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { lineMin, thickenNew, thickenOps, thickenParams, thinLine, thinLines } from '../src/core/thinLines';

const project = (width = 1080, height = 1920, chosen = false): Project => {
  const p = createProject('x');
  p.settings = { width, height, fps: 30 };
  if (chosen) p.formatChosen = true;
  return p;
};
const run = (p: Project, ops: Op[]): Project => applyOps(p, ops).project;
const shape = (p: Project, id = 'g') => (findClip(p, id) as ShapeClip).shape;
const grid = (width: number, extra: Record<string, unknown> = {}): Op => ({ op: 'addClip', clip: { kind: 'shape', id: 'g', start: 0, duration: 4, shape: { type: 'rect', width: 1080, height: 1920, color: '#000000', pattern: { type: 'grid', color: '#8fc0ff3a', size: 90, width, ...extra } } } }) as Op;
const key = (prop: string, t: number, v: number, clipId = 'g'): Op => ({ op: 'setKeyframe', clipId, prop, t, v });

describe('linhas finas em vídeo em pé', () => {
  it('a mínima acompanha o tamanho do vídeo, e deitado não tem', () => {
    expect(lineMin(project())).toBe(3);
    expect(lineMin(project(2160, 3840))).toBe(6);
    expect(lineMin(project(1440, 1080, true))).toBe(4);
    expect(lineMin(project(1920, 1080))).toBe(0);
  });

  it('os fundos prontos nascem com 3 px em pé e iguais aos de antes deitados', () => {
    for (const background of ['papel', 'grid-preto', 'grid-andando', 'grade-retro', 'tv']) expect(shape(run(project(), [{ op: 'addBackground', background, id: 'g' }])).pattern!.width).toBe(3);
    expect(shape(run(project(1920, 1080), [{ op: 'addBackground', background: 'papel', id: 'g' }])).pattern!.width).toBe(1.5);
    expect(shape(run(project(), [{ op: 'addBackground', background: 'pontos', id: 'g' }])).pattern!.width).toBe(9);
  });

  it('a IA cria com 3 px; mudar depois a espessura vale como veio', () => {
    const line = { op: 'addClip', clip: { kind: 'shape', id: 'l', start: 0, duration: 2, shape: { points: [[0, 0], [300, 0]], strokeWidth: 1 } } } as unknown as Op;
    const card = { op: 'addClip', clip: { kind: 'shape', id: 'c', start: 0, duration: 2, shape: { type: 'rect', width: 300, height: 200, stroke: '#ffffff', strokeWidth: 1 } } } as unknown as Op;
    const r = thickenNew(project(), [grid(1.5), line, card]);
    expect(r.raised).toBe(2);
    const p = run(project(), r.ops);
    expect([shape(p).pattern!.width, shape(p, 'l').strokeWidth, shape(p, 'c').strokeWidth]).toEqual([3, 3, 1]);
    const thinner = [{ op: 'updateClip', clipId: 'g', set: { shape: { pattern: { width: 1 } } } } as Op];
    expect(thickenNew(p, thinner)).toEqual({ ops: thinner, raised: 0 });
    expect(thickenNew(project(1920, 1080), [grid(1.5)]).raised).toBe(0);
  });

  it('quadriculado posto sem espessura, ou numa forma que não tinha, também nasce com 3 px', () => {
    const p = run(project(), [{ op: 'addClip', clip: { kind: 'shape', id: 'g', start: 0, duration: 2, shape: { type: 'rect', width: 500, height: 500 } } } as Op]);
    const sent = { requestId: 'a', steps: [{ label: 'x', ops: [{ op: 'updateClip', clipId: 'g', set: { shape: { pattern: { type: 'grid', color: '#ffffff' } } } }] }] };
    const r = thickenParams(p, sent);
    expect(r.raised).toBe(1);
    expect(shape(run(p, r.params.steps[0].ops as Op[])).pattern!.width).toBe(3);
    expect(thickenParams(p, null)).toEqual({ params: null, raised: 0 });
  });

  it('avisa da linha fina, mais forte com zoom, e engrossar resolve', () => {
    expect(thinLine(run(project(), [grid(1.5)]), run(project(), [grid(1.5)]).clips[0])).toMatchObject({ moving: false, to: 3 });
    const p = run(project(), [grid(1.5), key('scale', 0, 1), key('scale', 4, 1.3)]);
    const [l] = thinLines(p);
    expect(l.moving).toBe(true);
    expect(l.to).toBe(3);
    // Encolhida pela metade, a linha precisa do dobro.
    expect(thinLines(run(project(), [grid(3), { op: 'setProperty', clipId: 'g', prop: 'scale', value: 0.5 }]))[0].to).toBe(6);
    expect(thinLines(run(p, thickenOps([l])))).toEqual([]);
    expect(thinLines(run(project(), [grid(1.5, { moveX: 40 })]))[0].moving).toBe(true);
    expect(thinLines(run(project(1920, 1080), [grid(1.5)]))).toEqual([]);
    expect(thinLines(run(project(), [grid(3)]))).toEqual([]);
  });

  it('uma entrada rápida não conta como movimento nem como linha encolhida', () => {
    const p = run(project(), [grid(3), key('scale', 0, 0), key('scale', 0.3, 1)]);
    expect(thinLines(p)).toEqual([]);
    expect(thinLines(run(p, [{ op: 'updateClip', clipId: 'g', set: { shape: { pattern: { width: 1.5 } } } } as Op]))[0].moving).toBe(false);
  });

  it('forma 3D: a câmera andando conta como movimento', () => {
    const p = run(project(), [grid(1.5), { op: 'updateClip', clipId: 'g', set: { threeD: true } } as Op, { op: 'addClip', clip: { kind: 'camera', id: 'cam', start: 0, duration: 4 } } as Op]);
    expect(thinLines(p)[0].moving).toBe(false);
    expect(thinLines(run(p, [key('zoom', 0, 100, 'cam'), key('zoom', 4, 130, 'cam')]))[0].moving).toBe(true);
  });
});
