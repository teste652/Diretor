import { describe, expect, it } from 'vitest';
import { solveStore } from '../src/core/glue';
import { pathPointsAt, maskAt } from '../src/core/mask';
import { createProject, type Project, type VideoClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';

const run = (p: Project, ops: unknown[]) => applyOps(p, ops as Op[]).project;
const base = (): Project =>
  run({ ...createProject('t', { width: 1920, height: 1080, fps: 30 }), media: [{ id: 'm', path: '/v.mp4', name: 'v.mp4', duration: 10, width: 1920, height: 1080, hasAudio: false }] } as Project, [
    { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 1, in: 2, duration: 3 } },
    { op: 'setMask', clipId: 'v', points: [{ x: -10, y: -10 }, { x: 10, y: -10 }, { x: 10, y: 10 }, { x: -10, y: 10 }] },
  ]);
const clip = (p: Project) => p.clips[0] as VideoClip;
/** Os pontos da forma em px do quadro, a partir do meio. */
const px = (p: Project, t: number) => {
  const c = clip(p);
  const g = maskAt(c, t, 0)!;
  return pathPointsAt(c, 0, t - c.start)!.map((q) => [(g.cx + (q.x / 100) * g.w) * 1920, (g.cy + (q.y / 100) * g.h) * 1080]);
};
// O objeto anda 0,1 largura por segundo e gira 30° por segundo em volta de um ponto fora do meio.
const t = Array.from({ length: 91 }, (_, i) => 2 + i / 30);
const move = (v: number) => {
  const a = ((v - 2) * 30 * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [c, -s, 0, 0.1 * (v - 2), s, c, 0, 0, 0, 0, 0, 1];
};
solveStore.set('sg', { id: 'sg', mediaId: 'm', kind: 'surface', t, m: t.map(move), focal: 1, t0: 2, miss: 0, orbit: 0, points: [] });
const carry = ([x, y]: number[], v: number) => {
  const m = move(v);
  return [m[0] * x + m[1] * y + m[3] * 1920, m[4] * x + m[5] * y];
};

describe('a máscara por pontos segue o objeto', () => {
  it('lugar e giro, com poucos pontos de animação', () => {
    const p = run(base(), [{ op: 'followShape', clipId: 'v', solveId: 'sg', time: 1 }]);
    const from = px(base(), 1);
    for (const at of [1, 1.7, 2.5, 3.9]) {
      const want = from.map((q) => carry(q, at + 1));
      px(p, at).forEach((q, i) => {
        expect(Math.abs(q[0] - want[i][0])).toBeLessThan(1.5);
        expect(Math.abs(q[1] - want[i][1])).toBeLessThan(1.5);
      });
    }
    expect(clip(p).props.maskPath.keyframes.length).toBeLessThan(40);
  });

  it('corrigir um quadro e seguir de novo: a correção fica e o resto continua no objeto', () => {
    let p = run(base(), [{ op: 'setMaskShape', clipId: 'v', t: 0, points: [[-10, -10], [10, -10], [10, 10], [-10, 10]] }]);
    // Em 3 s (2 s do clipe) a pessoa pôs a forma 20 px mais para a direita, no objeto já girado.
    const right = px(p, 1).map((q) => carry([q[0] + 20, q[1]], 4));
    p = run(p, [{ op: 'setMaskShape', clipId: 'v', t: 2, points: right.map(([x, y]) => [(x / 1920) * 100, (y / 1080) * 100]) }, { op: 'followShape', clipId: 'v', solveId: 'sg' }]);
    const base0 = px(p, 1);
    const mid = px(p, 2);
    mid.forEach((q, i) => {
      const want = carry([base0[i][0] + 10, base0[i][1]], 3);
      expect(Math.hypot(q[0] - want[0], q[1] - want[1])).toBeLessThan(1.5);
    });
    px(p, 3).forEach((q, i) => expect(Math.hypot(q[0] - right[i][0], q[1] - right[i][1])).toBeLessThan(1.5));
  });

  it('erros claros', () => {
    expect(() => run(base(), [{ op: 'followShape', clipId: 'v', solveId: 'nada' }])).toThrow(/track_point/);
    expect(() => run(base(), [{ op: 'setMask', clipId: 'v', template: 'rect' }, { op: 'followShape', clipId: 'v', solveId: 'sg' }])).toThrow(/por pontos/);
  });
});
