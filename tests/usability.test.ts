import { describe, expect, it } from 'vitest';
import { findClip } from '../src/core/model';
import { USER_ONLY_OPS } from '../src/core/operations';
import { stepFocus } from '../src/core/stepFocus';
import { edgeScrollStep, EDGE_MAX_STEP } from '../src/renderer/edgeScroll';
import { base, fails, run, videos } from './fixtures';

describe('rolagem pela borda da linha do tempo', () => {
  it('não rola no meio da área', () => {
    expect(edgeScrollStep(500, 0, 1000)).toBe(0);
  });
  it('rola para a esquerda perto da borda esquerda e para a direita perto da direita', () => {
    expect(edgeScrollStep(10, 0, 1000)).toBeLessThan(0);
    expect(edgeScrollStep(990, 0, 1000)).toBeGreaterThan(0);
  });
  it('mais perto (ou além) da borda, mais rápido, até o limite', () => {
    expect(Math.abs(edgeScrollStep(5, 0, 1000))).toBeGreaterThan(Math.abs(edgeScrollStep(40, 0, 1000)));
    expect(edgeScrollStep(-400, 0, 1000)).toBe(-EDGE_MAX_STEP);
    expect(edgeScrollStep(1600, 0, 1000)).toBe(EDGE_MAX_STEP);
  });
});

describe('etapa da proposta na prévia', () => {
  it('acha o trecho dos clipes que a etapa mexe', () => {
    const p = base();
    expect(stepFocus([{ op: 'setProperty', clipId: 'v2', prop: 'scale', value: 120 }], p)).toEqual({ start: 6, end: 9, clipIds: ['v2'] });
  });
  it('usa os tempos da própria operação (corte, trecho apagado)', () => {
    const p = base();
    expect(stepFocus([{ op: 'removeRanges', ranges: [[2, 3]] }], p)).toEqual({ start: 2, end: 3, clipIds: [] });
    expect(stepFocus([{ op: 'splitClip', clipId: 'v1', at: 4 }], p)?.start).toBe(0);
  });
  it('um clipe apagado pela etapa é achado no projeto gravado', () => {
    const before = base();
    const after = run(before, [{ op: 'removeClip', clipId: 't1' }]);
    expect(stepFocus([{ op: 'removeClip', clipId: 't1' }], after, before)).toEqual({ start: 0, end: 3, clipIds: [] });
  });
  it('sem lugar na linha do tempo, nada a mostrar', () => {
    expect(stepFocus([{ op: 'setAudio', set: { masterDb: -3 } }], base())).toBeNull();
  });
});

describe('tirar da mídia', () => {
  it('tira o arquivo e os clipes dele, e deixa o resto', () => {
    const p = videos([['a', 0, 5, 0, 'm1'], ['b', 5, 5, 0, 'm2'], ['c', 10, 5, 5, 'm1']]);
    const out = run(p, [{ op: 'removeMedia', mediaId: 'm1' }]);
    expect(out.media.map((m) => m.id)).toEqual(['m2']);
    expect(out.clips.map((c) => c.id)).toEqual(['b']);
    expect(findClip(out, 'b')).toBeTruthy();
  });
  it('mídia que não existe é recusada', () => {
    expect(fails(base(), [{ op: 'removeMedia', mediaId: 'nada' }])).toMatch(/não encontrada/);
  });
  it('a IA não tira mídia: só a pessoa', () => {
    expect(USER_ONLY_OPS).toContain('removeMedia');
  });
});
