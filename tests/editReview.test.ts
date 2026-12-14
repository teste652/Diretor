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

  it('plano único com movimento contínuo (câmera e fumaça andando) não pede cortes', () => {
    const p = applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'tv', path: '/i/tv.png', name: 'tv.png', duration: 0, width: 1920, height: 1080, hasAudio: false, still: true } },
      { op: 'addMedia', media: { id: 'fumaca', path: '/i/f.png', name: 'fumaca.png', duration: 0, width: 1920, height: 1080, hasAudio: false, still: true } },
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'tv', start: 0, duration: 15 } },
      { op: 'addClip', clip: { kind: 'image', id: 'i2', mediaId: 'fumaca', start: 0, duration: 15 } },
      { op: 'setKeyframe', clipId: 'i2', prop: 'x', t: 0, v: -200 },
      { op: 'setKeyframe', clipId: 'i2', prop: 'x', t: 15, v: 200 },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'TELEVISÃO', start: 9, duration: 6 } },
    ]).project;
    const r = reviewEdit(p);
    expect(r.singleShot).toBe(true);
    expect(r.motionShare).toBe(1);
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('plano único parado: pede movimento dentro da cena, nunca corte ou transição', () => {
    const p = applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'tv', path: '/i/tv.png', name: 'tv.png', duration: 0, width: 1920, height: 1080, hasAudio: false, still: true } },
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'tv', start: 0, duration: 15 } },
      // Um deslize imperceptível (10 px em 15 s) não conta como movimento.
      { op: 'setKeyframe', clipId: 'i1', prop: 'x', t: 0, v: 0 },
      { op: 'setKeyframe', clipId: 'i1', prop: 'x', t: 15, v: 10 },
    ]).project;
    const auto = reviewEdit(p);
    expect(auto.singleShot).toBe(false);
    expect(auto.issues[0]).toMatchObject({ kind: 'parado', start: 0, end: 15 });
    const r = reviewEdit(p, { singleShot: true });
    expect(r.singleShot).toBe(true);
    const [still] = r.issues;
    expect(still).toMatchObject({ kind: 'parado', start: 0, end: 15 });
    expect(still.fix).toMatch(/plano só/);
    expect(still.fix).toMatch(/pushIn/);
    expect(still.fix).not.toMatch(/splitClip|removeRanges|transição numa emenda/);
  });

  it('o movimento cobre só parte do trecho: o resto parado continua aparecendo', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 16 } },
      { op: 'setKeyframe', clipId: 'v1', prop: 'scale', t: 0, v: 1 },
      { op: 'setKeyframe', clipId: 'v1', prop: 'scale', t: 4, v: 1.3 },
    ]);
    const r = reviewEdit(p);
    expect(r.motionShare).toBe(0.25);
    expect(r.issues.map((i) => [i.kind, i.start, i.end])).toEqual([['parado', 4, 16]]);
  });

  it('plano único de propósito não é comparado em cortes com a referência', () => {
    const p = build([{ op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } }]);
    const ref = { name: 'ref.mp4', avgShot: 1, transitionShare: 0.6 };
    expect(reviewEdit(p, { reference: ref }).issues.map((i) => i.kind)).toContain('ritmo');
    expect(reviewEdit(p, { reference: ref, singleShot: true }).issues.map((i) => i.kind)).not.toContain('ritmo');
  });

  it('linha do tempo vazia', () => {
    expect(reviewEdit(createProject()).issues[0].kind).toBe('vazio');
  });
});
