import { describe, expect, it } from 'vitest';
import { type Project, createProject, projectDuration } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { visibleClipsAt } from '../src/core/render';

const base = (fps: 30 | 60 = 30): Project =>
  applyOps(createProject('x', { width: 1080, height: 1920, fps }, fps), [
    { op: 'addMedia', media: { id: 'm', path: '/v/a.mp4', name: 'a.mp4', duration: 30, width: 1080, height: 1920, hasAudio: false } },
  ]).project;
const video = (id: string, start: number, duration: number, more: object = {}): Op => ({ op: 'addClip', clip: { kind: 'video', id, mediaId: 'm', start, duration, ...more } }) as Op;
const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const at = (p: Project, id: string) => {
  const c = p.clips.find((x) => x.id === id)!;
  return [c.start, c.duration];
};
/** Os quadros do projeto, do começo ao fim, em que nenhum vídeo aparece. */
const black = (p: Project) => {
  const fps = p.settings.fps;
  const out: number[] = [];
  for (let k = 0; k / fps < projectDuration(p) - 1e-3; k++) if (!visibleClipsAt(p, k / fps).some((c) => c.kind === 'video')) out.push(k);
  return out;
};

describe('emenda de vídeos postos pela IA', () => {
  it('2,8333 + 1,3333 encosta no vídeo que começa em 4,1667: nenhum quadro preto na emenda', () => {
    const p = run(base(), [video('a', 0, 2.8333), video('b', 2.8333, 1.3333), video('c', 4.1667, 2)]);
    expect(black(p)).toEqual([]);
    expect(at(p, 'b')).toEqual([2.833, 1.334]);
    expect(at(p, 'c')).toEqual([4.167, 2]);
  });

  it('dezenas de pedaços em terços e em quadros, a 30 e a 60 fps, em qualquer ordem', () => {
    for (const fps of [30, 60] as const)
      for (const step of [1 / 3, 2 / 3, 7 / 30, 11 / 60]) {
        const parts = Array.from({ length: 24 }, (_, i) => video(`v${i}`, i * step, step));
        expect(black(run(base(fps), parts))).toEqual([]);
        expect(black(run(base(fps), [...parts].reverse()))).toEqual([]);
        // Os números já cortados em três casas por quem mandou.
        const cut = (n: number) => Math.floor(n * 1000) / 1000;
        expect(black(run(base(fps), Array.from({ length: 24 }, (_, i) => video(`v${i}`, cut(i * step), cut(step)))))).toEqual([]);
      }
  });

  it('updateClip também encosta (começo e duração), sem mexer no vizinho', () => {
    const p = run(base(), [video('a', 0, 2, { in: 1 }), video('b', 3, 2, { in: 5 })]);
    const q = run(p, [{ op: 'updateClip', clipId: 'a', set: { duration: 2.999 } }]);
    expect(at(q, 'a')).toEqual([0, 3]);
    const r = run(q, [{ op: 'updateClip', clipId: 'b', set: { start: 3.001 } }]);
    expect(at(r, 'b')).toEqual([3, 2.001]);
    expect(at(r, 'a')).toEqual([0, 3]);
    // Trocar a ordem dos pedaços um por um: o lugar por onde cada um passou não muda o tamanho dele.
    const s = run(q, [{ op: 'updateClip', clipId: 'a', set: { start: 5.01 } }, { op: 'updateClip', clipId: 'b', set: { start: 0 } }, { op: 'updateClip', clipId: 'a', set: { start: 2 } }]);
    expect([at(s, 'b'), at(s, 'a')]).toEqual([[0, 2], [2, 3]]);
  });

  it('vão de verdade, outra linha e outra camada ficam como foram pedidos', () => {
    const p = run(base(), [video('a', 0, 2), video('b', 2.05, 1), video('c', 2.01, 1, { row: 1 }), { op: 'addClip', clip: { kind: 'title', id: 't', text: 'x', start: 2.01, duration: 1.3333 } } as Op]);
    expect(at(p, 'b')).toEqual([2.05, 1]);
    expect(at(p, 'c')).toEqual([2.01, 1]);
    expect(at(p, 't')).toEqual([2.01, 1.333]);
  });
});
