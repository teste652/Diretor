// Prender no vídeo e grupos (src/core/attach.ts e attachOps.ts).
import { afterEach, describe, expect, it } from 'vitest';
import { groupMembers, outerOf, settle, settleClip, smoothSeries } from '../src/core/attach';
import { joinPaths, pathGaps } from '../src/core/attachOps';
import { type SolveData, solveStore } from '../src/core/glue';
import { type Clip, type Layer3DClip, type Project, parseProject } from '../src/core/model';
import type { Op } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { rangeKey } from '../src/core/renderCache';
import { base, clip, fails, run } from './fixtures';

const FPS = 30;
/** O ponto anda 0,1 largura por segundo para a direita, cresce 10% por segundo e gira 0,2 rad por segundo. */
function solve(id = 's1', o: { x?: number; k?: number; a?: number; noise?: number } = {}): SolveData {
  const t = Array.from({ length: 91 }, (_, i) => i / FPS);
  const m = t.map((v, i) => {
    const k = 1 + (o.k ?? 0) * v;
    const a = (o.a ?? 0) * v;
    const [c, s] = [Math.cos(a) * k, Math.sin(a) * k];
    return [c, -s, 0, (o.x ?? 0) * v + (o.noise ?? 0) * (i % 2 ? 1 : -1), s, c, 0, 0, 0, 0, 0, 1];
  });
  const s: SolveData = { id, mediaId: 'm1', kind: 'surface', t, m, focal: 1, t0: 0, miss: 0, orbit: 0, points: [], center: [0, 0] };
  solveStore.set(id, s);
  return s;
}
afterEach(() => solveStore.clear());

const W = base().settings.width;
const at = (p: Project, id: string, t: number) => {
  const c = settleClip(p, clip(p, id), t);
  return Object.fromEntries((['x', 'y', 'scale', 'rotZ', 'opacity'] as const).map((k) => [k, evalClipProp(c, k, t)])) as Record<'x' | 'y' | 'scale' | 'rotZ' | 'opacity', number>;
};
const place = (id: string, x: number, y: number): Op[] => [
  { op: 'setProperty', clipId: id, prop: 'x', value: x },
  { op: 'setProperty', clipId: id, prop: 'y', value: y },
];

describe('prender no vídeo', () => {
  it('a camada anda com o ponto e a posição dela continua sendo só dela', () => {
    solve('s1', { x: 0.1 });
    let p = run(base(), [...place('t1', 100, -50), { op: 'pin', clipId: 't1', solveId: 's1', smooth: 0 }]);
    expect(at(p, 't1', 0)).toMatchObject({ x: 100, y: -50, scale: 1 });
    expect(at(p, 't1', 2).x).toBeCloseTo(100 + 0.2 * W, 1);
    expect(clip(p, 't1').props.x.keyframes).toHaveLength(0);
    p = run(p, place('t1', 0, 0));
    expect(at(p, 't1', 2).x).toBeCloseTo(0.2 * W, 1);
  });

  it('esticar a camada para além do caminho: diz o que falta, e o pedaço novo emenda sem mexer no que já estava', () => {
    const all = solve('todo', { x: 0.1, k: 0.1, a: 0.2 });
    // O caminho de 1 a 2 s, e outro de 0 a 1 s que nasceu do quadro de 1 s (com outra origem e outra escala).
    const cut = (id: string, a: number, b: number, own = false): SolveData => {
      const t = all.t.slice(a, b + 1);
      const m = all.m.slice(a, b + 1);
      // Outro quadro de partida: o mesmo lugar, medido por outros eixos (meio tamanho, meio de lado).
      const s = { ...all, id, t, m: own ? m.map((q) => [q[0] * 2, q[1] * 2, 0, q[3] + q[0] * 0.3, q[4] * 2, q[5] * 2, 0, q[7] + q[4] * 0.3, 0, 0, 0, 1]) : m, t0: t[0] };
      solveStore.set(id, s);
      return s;
    };
    const mid = cut('meio', 30, 60);
    const before = cut('antes', 0, 30, true);
    let p = run(base(), [{ op: 'updateClip', clipId: 't1', set: { start: 1, duration: 1 } }, { op: 'pin', clipId: 't1', solveId: 'meio', smooth: 0 }]);
    expect(pathGaps(p, clip(p, 't1'))).toEqual([]);
    const was = at(p, 't1', 1.5);
    p = run(p, [{ op: 'trimClip', clipId: 't1', edge: 'start', delta: -1 }]);
    const gaps = pathGaps(p, clip(p, 't1'));
    expect(gaps.map((g) => [g.side, g.at, g.start, g.end])).toEqual([['before', 1, 0, 1]]);
    // Sem caminho, a camada ficava parada no trecho novo.
    expect(at(p, 't1', 0.2).x).toBeCloseTo(at(p, 't1', 1).x, 3);
    const pin = (clip(p, 't1') as Layer3DClip).pin!;
    const joined = joinPaths(pin.solve, before, 'before', 'junto')!;
    expect(joined.t).toHaveLength(61);
    joined.m.forEach((q, i) => q.forEach((v, k) => expect(v).toBeCloseTo(all.m[i][k], 4)));
    p = run(p, [{ op: 'setPin', clipId: 't1', pin: { ...pin, solve: joined } }]);
    expect(pathGaps(p, clip(p, 't1'))).toEqual([]);
    expect(at(p, 't1', 1.5)).toEqual(was);
    expect(at(p, 't1', 0.2).x).toBeLessThan(at(p, 't1', 1).x - 0.05 * W);
    expect(joinPaths(mid, cut('longe', 70, 80), 'after', 'x')).toBeNull();
  });

  it('segue o zoom, a posição e a velocidade do vídeo depois de presa', () => {
    solve('s1', { x: 0.1 });
    const p = run(base(), [
      { op: 'pin', clipId: 't1', solveId: 's1', smooth: 0 },
      { op: 'setProperty', clipId: 'v1', prop: 'scale', value: 2 },
      { op: 'setProperty', clipId: 'v1', prop: 'y', value: 30 },
    ]);
    expect(at(p, 't1', 1)).toMatchObject({ scale: 2, y: 30 });
    expect(at(p, 't1', 1).x).toBeCloseTo(0.2 * W, 1);
    const slow = run(p, [{ op: 'updateClip', clipId: 'v1', set: { speed: 0.5 } }]);
    expect(at(slow, 't1', 2).x).toBeCloseTo(0.2 * W, 1);
  });

  it('usa o quadro do vídeo que está na tela, não o relógio', () => {
    solve('s1', { x: 0.1 });
    const p = run(base(), [{ op: 'pin', clipId: 't1', solveId: 's1', smooth: 0 }]);
    const c = settleClip(p, clip(p, 't1'), 1.02, () => 1);
    expect(evalClipProp(c, 'x', 1.02)).toBeCloseTo(0.1 * W, 1);
  });

  it('tamanho e giro na medida pedida', () => {
    solve('s1', { k: 0.1, a: 0.2 });
    const p = run(base(), [...place('t1', 100, 0), { op: 'pin', clipId: 't1', solveId: 's1', smooth: 0, turn: 100 }]);
    const q = at(p, 't1', 1);
    expect(q.scale).toBeCloseTo(1.1, 4);
    expect(q.rotZ).toBeCloseTo((0.2 * 180) / Math.PI, 3);
    expect([q.x, q.y]).toEqual([expect.closeTo(110 * Math.cos(0.2), 2), expect.closeTo(110 * Math.sin(0.2), 2)]);
    const flat = run(p, [{ op: 'pin', clipId: 't1', size: 0, turn: 0 }]);
    expect(at(flat, 't1', 1)).toMatchObject({ x: 100, y: 0, scale: 1, rotZ: 0 });
  });

  it('parada até um instante e depois presa, sem pulo', () => {
    solve('s1', { x: 0.1 });
    const p = run(base(), [{ op: 'pin', clipId: 't1', solveId: 's1', time: 1, from: 1, smooth: 0 }]);
    for (const t of [0, 0.5, 1]) expect(at(p, 't1', t).x).toBeCloseTo(0, 3);
    expect(at(p, 't1', 2).x).toBeCloseTo(0.1 * W, 1);
  });

  it('correção à mão num instante, sem mexer no quadro de partida', () => {
    solve('s1', { x: 0.1 });
    const p = run(base(), [
      { op: 'pin', clipId: 't1', solveId: 's1', smooth: 0 },
      { op: 'pin', clipId: 't1', fix: { time: 2, dx: 20, dy: -10 } },
    ]);
    expect(at(p, 't1', 0)).toMatchObject({ x: 0, y: 0 });
    expect(at(p, 't1', 1).x).toBeCloseTo(0.1 * W + 10, 1);
    expect(at(p, 't1', 2)).toMatchObject({ x: expect.closeTo(0.2 * W + 20, 1), y: expect.closeTo(-10, 1) });
    expect(at(run(p, [{ op: 'pin', clipId: 't1', fix: null }]), 't1', 2).y).toBe(0);
  });

  it('a suavidade tira o tremido sem atrasar', () => {
    solve('s1', { x: 0.1, noise: 0.002 });
    const p = run(base(), [{ op: 'pin', clipId: 't1', solveId: 's1', smooth: 40, time: 0 }]);
    const jump = (q: Project) => {
      const x = Array.from({ length: 40 }, (_, i) => at(q, 't1', 0.5 + i / FPS + 1e-4).x);
      return Math.max(...x.slice(2).map((v, i) => Math.abs(v - 2 * x[i + 1] + x[i])));
    };
    expect(jump(p)).toBeLessThan(0.05);
    expect(at(p, 't1', 2).x - at(p, 't1', 1).x).toBeCloseTo(0.1 * W, 1);
    expect(jump(run(p, [{ op: 'pin', clipId: 't1', smooth: 0 }]))).toBeGreaterThan(5);
    // Uma reta continua a mesma reta, até nas pontas.
    const t = [0, 0.1, 0.2, 0.5, 0.6];
    expect([...smoothSeries(t, Float64Array.from(t, (x) => 3 * x + 1), 0.2)]).toEqual(t.map((x) => expect.closeTo(3 * x + 1, 9)));
  });

  it('virar keyframes: poucos pontos, no mesmo lugar', () => {
    solve('s1', { x: 0.1, k: 0.1 });
    const p = run(base(), [...place('t1', 50, 20), { op: 'pin', clipId: 't1', solveId: 's1', smooth: 0 }]);
    const q = run(p, [{ op: 'pin', clipId: 't1', remove: true, keyframes: true }]);
    expect((clip(q, 't1') as Layer3DClip).pin).toBeUndefined();
    expect(clip(q, 't1').props.x.keyframes.length).toBeLessThan(6);
    for (let i = 0; i < 60; i++) {
      const [a, b] = [at(p, 't1', i / FPS), at(q, 't1', i / FPS)];
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.3);
      expect(b.scale).toBeCloseTo(a.scale, 2);
    }
  });

  it('o projeto do instante (o que a prévia e a exportação desenham) já vem com a camada no lugar', () => {
    solve('s1', { x: 0.1 });
    const p = run(base(), [{ op: 'pin', clipId: 't1', solveId: 's1', smooth: 0 }]);
    const q = settle(p, 1);
    expect(q).not.toBe(p);
    expect(q.clips.find((c) => c.id === 't1')!.props.x.value).toBeCloseTo(0.1 * W, 1);
    expect(settle(q, 1)).toBe(q);
    expect(settle(base(), 1).clips).toHaveLength(4);
  });

  it('soltar deixa a camada onde está no instante', () => {
    solve('s1', { x: 0.1 });
    const p = run(base(), [{ op: 'pin', clipId: 't1', solveId: 's1', smooth: 0 }]);
    const q = run(p, [{ op: 'pin', clipId: 't1', remove: true, time: 1 }]);
    expect(at(q, 't1', 0).x).toBeCloseTo(0.1 * W, 1);
  });

  it('recusa o que não dá, e sobrevive a salvar e abrir', () => {
    solve('s1', { x: 0.1 });
    expect(fails(base(), [{ op: 'pin', clipId: 'c1', solveId: 's1' }])).toMatch(/Só título/);
    expect(fails(base(), [{ op: 'pin', clipId: 't1', solveId: 'nada' }])).toMatch(/não encontrado/);
    expect(fails(base(), [{ op: 'pin', clipId: 't1', remove: true }])).toMatch(/não está presa/);
    expect(fails(base(), [{ op: 'pin', clipId: 't1', solveId: 's1', smooth: 101 }])).toMatch(/0 a 100/);
    const p = run(base(), [{ op: 'pin', clipId: 't1', solveId: 's1' }]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(at(back, 't1', 2)).toEqual(at(p, 't1', 2));
    // O trecho já renderizado deixa de valer quando o caminho muda.
    const key = (q: Project) => rangeKey(q, 0, 1);
    expect(key(p)).not.toBe(key(run(p, [{ op: 'pin', clipId: 't1', smooth: 60 }])));
  });
});

describe('grupo', () => {
  const two = () =>
    run(base(), [
      { op: 'addClip', clip: { kind: 'shape', id: 's', start: 0.5, duration: 2, shape: { type: 'rect', width: 100, height: 100 } } },
      ...place('s', 200, 0),
      ...place('t1', -200, 0),
      { op: 'group', clipIds: ['s', 't1'], id: 'g', name: 'Placa' },
    ]);

  it('anda, cresce, gira e some junto, em volta do meio', () => {
    let p = two();
    const g = clip(p, 'g') as Clip & { group: { x: number; y: number } };
    expect(g).toMatchObject({ name: 'Placa', start: 0, duration: 3 });
    expect(at(p, 's', 1)).toMatchObject({ x: 200, y: 0, scale: 1 });
    p = run(p, [
      { op: 'setProperty', clipId: 'g', prop: 'scale', value: 2 },
      { op: 'setProperty', clipId: 'g', prop: 'x', value: 10 },
      { op: 'setProperty', clipId: 'g', prop: 'opacity', value: 0.5 },
    ]);
    expect(at(p, 's', 1)).toMatchObject({ x: g.group.x + 10 + 2 * (200 - g.group.x), scale: 2, opacity: 0.5 });
    p = run(p, [{ op: 'setProperty', clipId: 'g', prop: 'rotZ', value: 90 }]);
    expect(at(p, 's', 1)).toMatchObject({ y: expect.closeTo(2 * (200 - g.group.x), 3), rotZ: 90 });
  });

  it('desagrupar deixa tudo onde estava, com o movimento gravado', () => {
    const p = run(two(), [
      { op: 'setProperty', clipId: 'g', prop: 'scale', value: 1.5 },
      { op: 'setKeyframe', clipId: 'g', prop: 'x', t: 0, v: 0, ease: 'easeOut' },
      { op: 'setKeyframe', clipId: 'g', prop: 'x', t: 2, v: 300 },
      { op: 'setProperty', clipId: 'g', prop: 'rotZ', value: 20 },
    ]);
    const q = run(p, [{ op: 'ungroup', clipId: 'g' }]);
    expect(q.clips.some((c) => c.id === 'g')).toBe(false);
    for (let i = 15; i < 75; i++)
      for (const id of ['s', 't1']) {
        const [a, b] = [at(p, id, i / FPS), at(q, id, i / FPS)];
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.3);
        expect(b).toMatchObject({ scale: expect.closeTo(a.scale, 3), rotZ: expect.closeTo(a.rotZ, 2) });
      }
  });

  it('parado, desagrupar guarda os keyframes e as curvas de cada camada', () => {
    let p = run(two(), [
      { op: 'setKeyframe', clipId: 's', prop: 'x', t: 0, v: 200, ease: 'easeInOut' },
      { op: 'setKeyframe', clipId: 's', prop: 'x', t: 1, v: 400 },
      { op: 'setProperty', clipId: 'g', prop: 'scale', value: 2 },
    ]);
    const want = at(p, 's', 1.1);
    p = run(p, [{ op: 'ungroup', clipId: 'g' }]);
    expect(clip(p, 's').props.x.keyframes).toMatchObject([{ t: 0, ease: 'easeInOut' }, { t: 1 }]);
    expect(at(p, 's', 1.1).x).toBeCloseTo(want.x, 2);
  });

  it('grupo dentro de grupo, e desfazer o de fora', () => {
    const p = run(two(), [
      { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'B', start: 0, duration: 3 } },
      ...place('t2', 0, 300),
      { op: 'group', clipIds: ['g', 't2'], id: 'fora' },
      { op: 'setProperty', clipId: 'g', prop: 'x', value: 40 },
      { op: 'setProperty', clipId: 'fora', prop: 'scale', value: 0.5 },
      { op: 'setKeyframe', clipId: 'fora', prop: 'y', t: 0, v: 0 },
      { op: 'setKeyframe', clipId: 'fora', prop: 'y', t: 2, v: 100 },
    ]);
    expect(groupMembers(p, 'fora').map((c) => c.id).sort()).toEqual(['g', 's', 't1', 't2']);
    const q = run(p, [{ op: 'ungroup', clipId: 'fora' }]);
    for (const id of ['s', 't1', 't2'])
      for (const t of [0.6, 1, 1.7]) {
        const [a, b] = [at(p, id, t), at(q, id, t)];
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.3);
      }
  });

  it('o grupo inteiro preso no vídeo', () => {
    solve('s1', { x: 0.1 });
    const p = run(two(), [{ op: 'pin', clipId: 'g', solveId: 's1', smooth: 0 }]);
    expect(at(p, 's', 1).x - at(p, 's', 0.5).x).toBeCloseTo(0.05 * W, 1);
    expect(at(p, 't1', 1).x - at(p, 't1', 0).x).toBeCloseTo(0.1 * W, 1);
    const q = run(p, [{ op: 'ungroup', clipId: 'g' }]);
    expect(at(q, 's', 1.5).x).toBeCloseTo(at(p, 's', 1.5).x, 0);
  });

  it('um grupo preso num vídeo de dentro dele não trava', () => {
    solve('s1', { x: 0.1 });
    const p = run(base(), [
      { op: 'group', clipIds: ['v1', 't1'], id: 'g' },
      { op: 'pin', clipId: 'g', solveId: 's1' },
    ]);
    expect(Number.isFinite(outerOf(p, clip(p, 't1'), 1)!.sim.x)).toBe(true);
  });

  it('apagar leva as camadas, mover no tempo leva também, colar faz outro grupo', () => {
    const p = two();
    expect(run(p, [{ op: 'removeClip', clipId: 'g' }]).clips.map((c) => c.id)).toEqual(['v1', 'v2', 'c1']);
    const later = run(p, [{ op: 'updateClip', clipId: 'g', set: { start: 2 } }]);
    expect(['g', 't1', 's'].map((id) => clip(later, id).start)).toEqual([2, 2, 2.5]);
    expect(run(p, [{ op: 'shiftClips', clipIds: ['g', 's'], delta: 1 }]).clips.find((c) => c.id === 't1')!.start).toBe(1);
    expect(fails(p, [{ op: 'splitClip', clipId: 'g', at: 1 }])).toMatch(/não se divide/);
    const two2 = run(p, [{ op: 'pasteClips', clips: p.clips.filter((c) => ['g', 's', 't1'].includes(c.id)), at: 4 }]);
    const g2 = two2.clips.find((c) => c.kind === 'shape' && c.group && c.id !== 'g')!;
    expect(groupMembers(two2, g2.id)).toHaveLength(2);
  });
});

describe('arrumar keyframes', () => {
  const many = () =>
    run(
      base(),
      Array.from({ length: 61 }, (_, i): Op => ({ op: 'setKeyframe', clipId: 't1', prop: 'x', t: i / 30, v: i * 3 + (i % 2 ? 0.3 : -0.3), ease: 'linear' })),
    );
  it('simplificar deixa o mesmo caminho com poucos pontos', () => {
    const p = run(many(), [{ op: 'simplifyKeyframes', clipId: 't1', tolerance: 0.7 }]);
    expect(clip(p, 't1').props.x.keyframes.length).toBeLessThan(5);
    expect(at(p, 't1', 1).x).toBeCloseTo(90, 0);
    expect(fails(base(), [{ op: 'simplifyKeyframes', clipId: 't1' }])).toMatch(/Não há keyframes/);
  });
  it('mover toda a animação guarda os pontos e as curvas', () => {
    const p = run(many(), [{ op: 'offsetProperty', clipId: 't1', prop: 'x', by: 25 }]);
    expect(clip(p, 't1').props.x.keyframes).toHaveLength(61);
    expect(at(p, 't1', 1).x - at(many(), 't1', 1).x).toBeCloseTo(25, 3);
  });
});
