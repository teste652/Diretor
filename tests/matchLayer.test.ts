import { describe, expect, it } from 'vitest';
import { settled } from '../src/core/attach';
import { matchWarnings, planMatch } from '../src/core/matchLayer';
import { masksAt } from '../src/core/mask';
import { createProject, findClip, type ImageClip, type Project } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { layerQuad } from '../src/core/render';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const media = (id: string, width: number, height: number) => ({ id, kind: 'image', still: true, path: `/${id}.jpg`, name: id, duration: 0, width, height, fps: 0, hasAudio: false }) as never;
const prop = (clipId: string, props: Record<string, number>): Op[] => Object.entries(props).map(([k, value]) => ({ op: 'setProperty', clipId, prop: k, value }) as Op);
/** Uma foto pequena com máscara dentro de um grupo torto e menor, e um cartão girado noutro canto. */
const base = () => {
  const p = createProject('t', { width: 1080, height: 1920 });
  p.settings.fps = 30;
  p.media = [media('foto', 3000, 2000), media('logo', 500, 500)];
  return run(p, [
    { op: 'addClip', clip: { kind: 'shape', id: 'g', start: 0, duration: 10, group: { x: 100, y: 200 } } },
    { op: 'addClip', clip: { kind: 'image', id: 'foto', mediaId: 'foto', start: 0, duration: 10, fit: 'original', parentId: 'g', mask: { shape: 'rect' } } },
    ...prop('foto', { x: 60, y: -40, scale: 0.6, rotZ: 5, maskW: 50, maskH: 80, maskRadius: 10 }),
    ...prop('g', { x: -100, y: 150, scale: 0.8, rotZ: -12 }),
    { op: 'addClip', clip: { kind: 'shape', id: 'card', start: 0, duration: 10, shape: { type: 'rect', width: 420, height: 300, radius: 30, color: '#ffffff' } } },
    ...prop('card', { x: 200, y: -500, rotZ: 17, scale: 1.5 }),
    { op: 'addClip', clip: { kind: 'image', id: 'logo', mediaId: 'logo', start: 2, duration: 8, fit: 'original', mask: { shape: 'ellipse' } } },
    ...prop('logo', { x: 0, y: 300, scale: 1.2, maskW: 60, maskH: 60, maskX: 10 }),
  ] as Op[]);
};
/** Os cantos do que aparece: a camada com o grupo e a máscara. */
function seen(p: Project, id: string, t: number) {
  const s = settled(p, findClip(p, id)!, t);
  const [a, b, , d] = layerQuad(s.p, s.c, t)!;
  const set = masksAt(s.c, t);
  const m = set?.items[0] ?? { cx: 0, cy: 0, w: 1, h: 1, radius: 0 };
  const at = (u: number, v: number) => [0, 1].map((i) => a[i] + (b[i] - a[i]) * u + (d[i] - a[i]) * v);
  const [l, r] = [Math.max(0, 0.5 + m.cx - m.w / 2), Math.min(1, 0.5 + m.cx + m.w / 2)];
  const [o, u] = [Math.max(0, 0.5 + m.cy - m.h / 2), Math.min(1, 0.5 + m.cy + m.h / 2)];
  const w = (r - l) * Math.hypot(b[0] - a[0], b[1] - a[1]);
  const h = (u - o) * Math.hypot(d[0] - a[0], d[1] - a[1]);
  return { quad: [at(l, o), at(r, o), at(r, u), at(l, u)], radius: m.radius * Math.min(w, h) };
}
const gap = (a: number[][], b: number[][]) => Math.max(...a.map((q, i) => Math.hypot(q[0] - b[i][0], q[1] - b[i][1])));

describe('virar outra camada', () => {
  it('abre em tela cheia de dentro do grupo: sai de onde está e cobre o quadro, reto', () => {
    const p = base();
    const q = run(p, [{ op: 'matchLayer', clipId: 'foto', to: 'frame', at: 3, duration: 0.5 }]);
    expect(gap(seen(q, 'foto', 3).quad, seen(p, 'foto', 3).quad)).toBeLessThan(0.5);
    const end = seen(q, 'foto', 3.5);
    // Cobre a altura sem esticar: 1920 de alto e a largura na proporção da foto.
    expect(gap(end.quad, [[-1440, -960], [1440, -960], [1440, 960], [-1440, 960]])).toBeLessThan(1);
    expect(end.radius).toBeCloseTo(0);
    // O cartão não saiu do lugar, e a camada continua igual depois.
    expect(layerQuad(q, findClip(q, 'card')!, 3.5)).toEqual(layerQuad(p, findClip(p, 'card')!, 3.5));
    expect(gap(seen(q, 'foto', 9).quad, end.quad)).toBe(0);
  });
  it('vai até uma camada girada, com os cantos dela, e a troca não pula', () => {
    const p = base();
    const q = run(p, [{ op: 'matchLayer', clipId: 'foto', to: 'card', at: 3, duration: 0.5 }]);
    const [a, b] = [seen(q, 'foto', 3.5), seen(p, 'card', 3.5)];
    expect(gap(a.quad, b.quad)).toBeLessThan(1);
    expect(a.radius).toBeCloseTo(45, 0);
    const alpha = (id: string, t: number) => evalClipProp(findClip(q, id)!, 'opacity', t);
    expect([alpha('card', 0), alpha('card', 3.5 - 1 / 30), alpha('card', 3.5), alpha('card', 9)]).toEqual([0, 0, 1, 1]);
    expect([alpha('foto', 0), alpha('foto', 3.5 - 1 / 30), alpha('foto', 3.5), alpha('foto', 9)]).toEqual([1, 1, 0, 0]);
  });
  it('o destino só some enquanto a camada está no lugar dele: aparece antes de ela entrar e volta quando ela acaba', () => {
    const p = run(base(), [{ op: 'addClip', clip: { kind: 'image', id: 'cheia', mediaId: findClip(base(), 'foto')!.kind === 'image' ? (findClip(base(), 'foto') as { mediaId: string }).mediaId : '', start: 2, duration: 4 } }]);
    const alpha = (q: Project, id: string) => [1, 1.95, 2, 2.9, 3.6, 4.4, 4.6, 5.9, 6.1, 9].map((t) => evalClipProp(findClip(q, id)!, 'opacity', t));
    const back = run(p, [{ op: 'matchLayer', clipId: 'cheia', to: 'card', at: 4, duration: 0.5 }]);
    expect(alpha(back, 'card')).toEqual([1, 1, 0, 0, 0, 0, 1, 1, 1, 1]);
    const open = run(p, [{ op: 'matchLayer', clipId: 'cheia', to: 'card', at: 3, duration: 0.5, reverse: true }]);
    expect(alpha(open, 'card')).toEqual([1, 1, 1, 1, 0, 0, 0, 0, 1, 1]);
    // Abre e volta para o mesmo lugar, com a mesma camada.
    const both = run(open, [{ op: 'matchLayer', clipId: 'cheia', to: 'card', at: 4, duration: 0.5 }]);
    expect(alpha(both, 'card')).toEqual([1, 1, 1, 1, 0, 0, 1, 1, 1, 1]);
  });
  it('ao contrário: sai do lugar da outra e chega ao próprio', () => {
    const p = base();
    const q = run(p, [{ op: 'matchLayer', clipId: 'foto', to: 'logo', at: 4, duration: 0.5, reverse: true, hideOther: false }]);
    const start = seen(q, 'foto', 4);
    expect(gap(start.quad, seen(p, 'logo', 4).quad)).toBeLessThan(1);
    // O destino é um círculo: os cantos vão até o meio do lado.
    expect(start.radius).toBeCloseTo(180, 0);
    expect(gap(seen(q, 'foto', 4.5).quad, seen(p, 'foto', 4.5).quad)).toBeLessThan(0.5);
    expect(evalClipProp(findClip(q, 'logo')!, 'opacity', 5)).toBe(1);
  });
  it('manter os cantos e o giro', () => {
    const p = base();
    const q = run(p, [{ op: 'matchLayer', clipId: 'foto', to: 'card', at: 3, corners: false, turn: false, hideOther: false }]);
    const [a, b] = [seen(q, 'foto', 4), seen(p, 'foto', 4)];
    expect(a.radius).toBeCloseTo(b.radius, 0);
    const deg = (s: { quad: number[][] }) => Math.atan2(s.quad[1][1] - s.quad[0][1], s.quad[1][0] - s.quad[0][0]) * (180 / Math.PI);
    expect(deg(a)).toBeCloseTo(-7, 1);
  });
  it('o mesmo arquivo dos dois lados cai exatamente em cima, com o recorte do outro', () => {
    const p = run(base(), [
      { op: 'addClip', clip: { kind: 'image', id: 'cena', mediaId: 'foto', start: 0, duration: 10, fit: 'fill' } },
    ] as Op[]);
    const q = run(p, [{ op: 'matchLayer', clipId: 'cena', to: 'foto', at: 2, duration: 1 }]);
    const quad = (r: Project, id: string, t: number) => {
      const s = settled(r, findClip(r, id)!, t);
      return layerQuad(s.p, s.c, t)!;
    };
    expect(gap(quad(q, 'cena', 3), quad(p, 'foto', 3))).toBeLessThan(1);
    expect(gap(seen(q, 'cena', 3).quad, seen(p, 'foto', 3).quad)).toBeLessThan(1);
  });
  it('forma: muda de largura, altura e cantos, sem esticar, com o ponto preso', () => {
    const p = run(base(), [{ op: 'addClip', clip: { kind: 'shape', id: 's', start: 0, duration: 5, anchor: 'bottom', shape: { type: 'rect', width: 100, height: 100, radius: 50, color: '#ff0000' } } }, ...prop('s', { scale: 0.5 })] as Op[]);
    const q = run(p, [{ op: 'matchLayer', clipId: 's', to: 'card', at: 1, duration: 0.5 }]);
    const s = settled(q, findClip(q, 's')!, 1.5);
    expect(gap(layerQuad(s.p, s.c, 1.5)!, seen(p, 'card', 1.5).quad)).toBeLessThan(1);
    expect(evalClipProp(s.c, 'scale', 1.5)).toBe(0.5);
  });
  it('avisa e recusa com frase clara', () => {
    const p = run(base(), [{ op: 'setKeyframe', clipId: 'card', prop: 'x', t: 0, v: 0 }, { op: 'setKeyframe', clipId: 'card', prop: 'x', t: 9, v: 900 }]);
    const w = matchWarnings(p, [{ ops: [{ op: 'matchLayer', clipId: 'foto', to: 'card', at: 3 }] }], applyOps);
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('está andando');
    expect(planMatch(p, { op: 'matchLayer', clipId: 'foto', to: 'card', at: 9.8 })).toMatchObject({ warnings: [expect.stringContaining('acaba antes'), expect.stringContaining('andando')].slice(0, 1) });
    const error = (o: object, q = p) => (planMatch(q, { op: 'matchLayer', clipId: 'foto', to: 'card', at: 3, ...o }) as { error?: string }).error;
    expect(error({ to: 'nada' })).toContain('não existe');
    expect(error({ to: 'g' })).toContain('grupo em que ela está');
    expect(error({ at: 11 })).toContain('não aparece');
    const tilt = run(p, [{ op: 'updateClip', clipId: 'card', set: { threeD: true } }, ...prop('card', { rotY: 40 })]);
    expect(error({}, tilt)).toContain('perspectiva');
    expect(error({ clipId: 'card', to: 'frame' }, tilt)).toContain('3D');
    expect(() => run(p, [{ op: 'matchLayer', clipId: 'foto', to: 'card', at: 3, duration: 9 }])).toThrow();
  });
  it('troca os pontos que havia no trecho e guarda os de fora', () => {
    const p = run(base(), [0, 3.2, 8].map((t): Op => ({ op: 'setKeyframe', clipId: 'foto', prop: 'x', t, v: t * 10 })));
    const q = run(p, [{ op: 'matchLayer', clipId: 'foto', to: 'frame', at: 3, duration: 0.5 }]);
    expect((findClip(q, 'foto') as ImageClip).props.x.keyframes.map((k) => k.t)).toEqual([0, 3, 3.5, 8]);
  });
});
