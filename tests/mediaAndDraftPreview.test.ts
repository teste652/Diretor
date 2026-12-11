import { describe, expect, it } from 'vitest';
import { projectDuration } from '../src/core/model';
import { USER_ONLY_OPS } from '../src/core/operations';
import { clipsUsingMedia, draftPlaySpan, edgeScrollStep, removeMediaOps } from '../src/renderer/timelineLogic';
import { base, fails, run, videos } from './fixtures';

describe('tirar mídia do projeto', () => {
  it('tira os clipes da mídia sem deixar buraco e a mídia sai da lista', () => {
    const p = videos([['v1', 0, 4, 0, 'm1'], ['v2', 4, 3, 0, 'm2'], ['v3', 7, 2, 5, 'm1']]);
    expect(clipsUsingMedia(p, 'm1').map((c) => c.id)).toEqual(['v1', 'v3']);
    const out = run(p, removeMediaOps(p, 'm1'));
    expect(out.media.map((m) => m.id)).toEqual(['m2']);
    expect(out.clips.map((c) => [c.id, c.start])).toEqual([['v2', 0]]);
    expect(projectDuration(out)).toBe(3);
  });

  it('mídia que não está na linha do tempo só sai da lista', () => {
    const p = videos([['v1', 0, 4, 0, 'm1']]);
    const out = run(p, removeMediaOps(p, 'm2'));
    expect(out.media.map((m) => m.id)).toEqual(['m1']);
    expect(out.clips).toHaveLength(1);
  });

  it('recusa tirar mídia ainda usada ou que não existe, e é só do usuário', () => {
    const p = videos([['v1', 0, 4, 0, 'm1']]);
    expect(fails(p, [{ op: 'removeMedia', mediaId: 'm1' }])).toMatch(/linha do tempo/);
    expect(fails(p, [{ op: 'removeMedia', mediaId: 'nada' }])).toMatch(/não existe/);
    expect(USER_ONLY_OPS).toContain('removeMedia');
  });
});

describe('rolagem ao arrastar até a borda', () => {
  it('rola para o lado da borda e acelera perto dela', () => {
    expect(edgeScrollStep(500, 0, 1000)).toBe(0);
    expect(edgeScrollStep(30, 0, 1000)).toBeLessThan(0);
    expect(edgeScrollStep(970, 0, 1000)).toBeGreaterThan(0);
    expect(Math.abs(edgeScrollStep(0, 0, 1000))).toBeGreaterThan(Math.abs(edgeScrollStep(40, 0, 1000)));
    // Fora da área (mouse passou da borda), na velocidade máxima.
    expect(edgeScrollStep(-200, 0, 1000)).toBe(-28);
    expect(edgeScrollStep(1300, 0, 1000)).toBe(28);
  });
});

describe('ver o rascunho da IA na prévia', () => {
  const p = base();
  const info = (range: { clipId: string; start: number; end: number }[], clipIds: string[] = [], seams: { at: number }[] = []) => ({ range, clipIds: new Set(clipIds), seams });

  it('toca de um pouco antes da mudança até um pouco depois, com pelo menos 2 s', () => {
    expect(draftPlaySpan(p, info([{ clipId: 't1', start: 1, end: 1 }]))).toEqual([0.5, 2.5]);
    expect(draftPlaySpan(p, info([{ clipId: 't1', start: 1, end: 2 }, { clipId: 'v2', start: 6, end: 8 }]))).toEqual([0.5, 8.5]);
  });

  it('com um clipe, só o trecho dele; sem faixa, o clipe inteiro', () => {
    const i = info([{ clipId: 't1', start: 1, end: 2 }, { clipId: 'v2', start: 6, end: 8 }], ['v1']);
    expect(draftPlaySpan(p, i, 'v2')).toEqual([5.5, 8.5]);
    expect(draftPlaySpan(p, info([], ['v2']))).toEqual([5.5, 9]);
  });

  it('um corte aparece pela emenda; sem nada visível, null', () => {
    expect(draftPlaySpan(p, info([], [], [{ at: 4 }]))).toEqual([3.5, 5.5]);
    expect(draftPlaySpan(p, info([]))).toBeNull();
  });
});
