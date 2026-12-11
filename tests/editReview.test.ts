import { describe, expect, it } from 'vitest';
import { moments, reviewEdit } from '../src/core/editReview';
import { createProject } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';

const MEDIA: Op[] = [
  { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 60, width: 1920, height: 1080, hasAudio: true } },
  { op: 'addMedia', media: { id: 'm2', path: '/v/b.mp4', name: 'b.mp4', duration: 60, width: 1920, height: 1080, hasAudio: true } },
];
const build = (ops: Op[]) => applyOps(createProject(), [...MEDIA, ...ops]).project;

describe('autoavaliação da edição', () => {
  it('acha o trecho parado e aponta os clipes dele', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm2', start: 4, duration: 12 } },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'OI', start: 2, duration: 2 } },
    ]);
    const r = reviewEdit(p);
    expect(r.duration).toBe(16);
    const still = r.issues.filter((i) => i.kind === 'parado');
    expect(still).toHaveLength(1);
    expect([still[0].start, still[0].end]).toEqual([4, 16]);
    expect(still[0].clipIds).toEqual(['v2']);
    expect(still[0].fix).toMatch(/punch|slowZoom/);
    expect(r.checkTimes).toEqual([10]);
    expect(r.ok).toBe(false);
    expect(r.score).toBeLessThan(100);
  });

  it('conta zoom, texto, forma e transição como momentos e passa quando o ritmo está bom', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm2', start: 4, duration: 8 } },
      { op: 'setTransition', clipId: 'v1', type: 'dissolve' },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'OI', start: 2, duration: 2 } },
      { op: 'setKeyframe', clipId: 'v2', prop: 'scale', t: 3, v: 1 },
      { op: 'setKeyframe', clipId: 'v2', prop: 'scale', t: 3.4, v: 1.2 },
      { op: 'addClip', clip: { kind: 'shape', id: 's1', start: 10.5, duration: 1.5 } },
    ]);
    const m = moments(p);
    expect(m.map((x) => x.kinds[0])).toEqual(['texto', 'transicao', 'zoom', 'grafico']);
    const r = reviewEdit(p);
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.score).toBe(100);
    expect(r.transitionShare).toBe(1);
  });

  it('não conta legendas da fala como mudança', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 12 } },
      ...[0, 1.5, 3, 4.5, 6, 7.5, 9].map((s, i): Op => ({ op: 'addClip', clip: { kind: 'caption', id: `c${i}`, text: 'fala', start: s, duration: 1.5 } })),
    ]);
    expect(reviewEdit(p).issues[0]).toMatchObject({ kind: 'parado', start: 0, end: 12 });
  });

  it('avisa momentos seguidos do mesmo tipo', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 12 } },
      ...[2, 5, 8].map((s, i): Op => ({ op: 'addClip', clip: { kind: 'title', id: `t${i}`, text: 'X', start: s, duration: 1 } })),
    ]);
    const r = reviewEdit(p);
    expect(r.issues.map((i) => i.kind)).toEqual(['repetido']);
  });

  it('compara com a receita da referência: ritmo, transições e cor', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm2', start: 4, duration: 4 } },
      { op: 'addClip', clip: { kind: 'video', id: 'v3', mediaId: 'm1', start: 8, duration: 4, in: 10 } },
    ]);
    const r = reviewEdit(p, { reference: { name: 'ref.mp4', avgShot: 1.5, transitionShare: 0.5, colorSuggestion: { contrast: 20 } } });
    expect(r.avgShot).toBe(4);
    expect(r.issues.map((i) => i.kind)).toEqual(['ritmo', 'transicoes', 'cor']);
    expect(r.issues[0].message).toMatch(/ref\.mp4/);
    // Com a cor tratada, o aviso de cor some.
    const graded = applyOps(p, [{ op: 'setColor', clipIds: 'all', set: { contrast: 20 } }]).project;
    expect(reviewEdit(graded, { reference: { avgShot: 4, transitionShare: 0, colorSuggestion: { contrast: 20 } } }).issues).toEqual([]);
  });

  it('referência sem cortes (motion graphics): compara de quanto em quanto tempo algo muda', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 12 } },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'A', start: 4, duration: 2 } },
      { op: 'addClip', clip: { kind: 'shape', id: 's1', start: 8, duration: 2 } },
    ]);
    const r = reviewEdit(p, { reference: { name: 'vinheta.mp4', avgShot: 0, changeEvery: 1.5, transitionShare: 0 } });
    expect(r.issues.map((i) => i.kind)).toEqual(['ritmo']);
    expect(r.issues[0].message).toMatch(/a cada 4 s.*vinheta\.mp4.*1,5 s/);
  });

  it('linha do tempo vazia', () => {
    expect(reviewEdit(createProject()).issues[0].kind).toBe('vazio');
  });
});
