import { beforeAll, describe, expect, it } from 'vitest';
import { compactClip } from '../src/core/api';
import { type SolveData, glueMarks, normalizeGlue, planGlue, solveStore } from '../src/core/glue';
import { type Layer3DClip, type Project, type TitleClip, type VideoClip, createProject, parseProject } from '../src/core/model';
import { applyOps, describeOp, validateOp } from '../src/core/operations';
import { layerBox } from '../src/core/glueOps';
import { evalClipProp } from '../src/core/properties';
import { rangeSignature } from '../src/core/renderCache';
import { apply, cameraAt, glueOnScreen, glueShift, project, sceneAt, worldMatrix } from '../src/core/scene3d';
import { type ObjectSolve, PointTracker, solveObject, solvePlane } from '../src/core/solve3d';
import { clip } from './fixtures';
import { BOX, boxCamera, boxFrame, see } from './scene3dVideo';

const w = 480;
const h = 270;
const F = 1.1;
const N = 40;
const FPS = 30;
const W = 1080;
const H = 1920;

/** A frente da caixa (z = −d/2, virada para a câmera): cantos em cima à esquerda, cima à direita, baixo à direita, baixo à esquerda. */
const front = [
  [-BOX.w / 2, -BOX.h / 2],
  [BOX.w / 2, -BOX.h / 2],
  [BOX.w / 2, BOX.h / 2],
  [-BOX.w / 2, BOX.h / 2],
].map(([x, y]) => [x, y, -BOX.d / 2]);

const ref = 22;
let solved: ObjectSolve;
let data: SolveData;

function toData(s: ObjectSolve, kind: 'object' | 'plane', id: string): SolveData {
  return {
    id,
    mediaId: 'm1',
    kind,
    t: s.cams.map((_, i) => (s.from + i) / FPS),
    m: s.cams,
    focal: s.focal,
    t0: ref / FPS,
    miss: s.miss,
    orbit: s.orbit,
    points: s.points.map((p) => [...p.X, p.from - s.from, p.to - s.from]),
  };
}

beforeAll(() => {
  const tr = new PointTracker(350);
  for (let i = 0; i < N; i++) tr.next(boxFrame(i, N, w, h, F));
  const cam = boxCamera(ref, N);
  const c = front.map((X) => see(cam, X, w, h, F));
  const s = solveObject(tr.tracks, N, w, h, ref, [
    { x: c[0].x, y: c[0].y },
    { x: c[1].x, y: c[1].y },
    { x: c[2].x, y: c[2].y },
    { x: c[3].x, y: c[3].y },
  ]);
  if ('error' in s) throw new Error(s.error);
  solved = s;
  data = toData(s, 'object', 'solve1');
  solveStore.set(data.id, data);
});

/** Projeto em pé (60 fps) com o vídeo deitado com zoom e movimento, e um título plano em cima. */
function scene(): Project {
  return applyOps(createProject(), [
    { op: 'setCanvas', width: W, height: H, fps: 60 },
    { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: N / FPS, width: 1920, height: 1080, hasAudio: false } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 1, duration: N / FPS } },
    { op: 'setKeyframe', clipId: 'v1', prop: 'scale', t: 0, v: 2, ease: 'linear' },
    { op: 'setKeyframe', clipId: 'v1', prop: 'scale', t: 1.3, v: 2.6, ease: 'easeInOut' },
    { op: 'setKeyframe', clipId: 'v1', prop: 'x', t: 0, v: 120, ease: 'linear' },
    { op: 'setKeyframe', clipId: 'v1', prop: 'x', t: 1.3, v: -90, ease: 'linear' },
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'PRESO', start: 1, duration: N / FPS } },
    { op: 'setProperty', clipId: 't1', prop: 'x', value: 40 },
    { op: 'setProperty', clipId: 't1', prop: 'y', value: -60 },
  ]).project;
}

/** Onde o ponto da caixa de verdade aparece no quadro do projeto, no instante `t`. */
function truth(p: Project, X: number[], t: number): [number, number] {
  const i = Math.min(N - 1, Math.floor((t - 1) * FPS + 1e-3));
  const q = see(boxCamera(i, N), X, 1920, 1080, F);
  const m = scenePlace(p, t);
  return [W / 2 + m.x + (q.x / 1920 - 0.5) * m.w, H / 2 + m.y + ((q.y - 540) / 1920) * m.w];
}
const scenePlace = (p: Project, t: number) => {
  const at = (prop: string) => {
    // O mesmo avaliador do app, pelo lugar do vídeo.
    const v = clip(p, 'v1') as VideoClip;
    return evalClipProp(v, prop, t);
  };
  return { w: 1080 * at('scale'), x: at('x'), y: at('y') };
};

/** Onde o ponto (x, y) da camada (px dela, y para baixo) aparece no quadro. */
function screen(p: Project, id: string, x: number, y: number, t: number): [number, number] {
  const q = project(cameraAt(p, t), W, H, apply(worldMatrix(p, clip(p, id) as Layer3DClip, t), [x, -y, 0]))!;
  return [q.x, q.y];
}

const mark = (p: Project, i: number, pts: number[][]) => {
  const time = 1 + i / FPS + 0.001;
  return { time, points: pts.map((X) => truth(p, X, time)) };
};
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const times = Array.from({ length: N }, (_, i) => 1 + i / FPS + 0.004);

describe('achar o 3D de um objeto do vídeo', () => {
  it('acha a câmera em todos os quadros, com erro de fração de pixel, e o fundo andando não atrapalha', () => {
    expect(solved.cams.length).toBe(N);
    expect(solved.miss).toBeLessThan(0.5);
    expect(Math.abs(solved.orbit - 90)).toBeLessThan(14);
    expect(Math.abs(solved.focal - F) / F).toBeLessThan(0.15);
  });

  it('área sem desenho: diz o que fazer em vez de inventar', () => {
    const tr = new PointTracker(100);
    for (let i = 0; i < 8; i++) tr.next({ w: 160, h: 90, data: new Uint8Array(160 * 90).fill(128) });
    const area = [
      { x: 0, y: 0 },
      { x: 160, y: 0 },
      { x: 160, y: 90 },
      { x: 0, y: 90 },
    ];
    expect(solveObject(tr.tracks, 8, 160, 90, 4, area)).toHaveProperty('error');
    expect(solvePlane(tr.tracks, 8, 160, 90, 4, area)).toHaveProperty('error');
  });
});

describe('prender no 3D do vídeo', () => {
  it('quatro cantos marcados em dois quadros: a superfície fica em cima da de verdade em todos os quadros, com zoom e movimento no vídeo', () => {
    const p0 = scene();
    const p = applyOps(p0, [{ op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front), mark(p0, 30, front)] }]).project;
    const g = (clip(p, 't1') as TitleClip).glue!;
    let worst = 0;
    for (const t of times) front.forEach((X, k) => (worst = Math.max(worst, dist(screen(p, 't1', g.spots[k][0], g.spots[k][1], t), truth(p, X, t)))));
    // Num vídeo que aparece com mais de 2000 px de largura.
    expect(worst).toBeLessThan(8);
  });

  it('um ponto: no quadro marcado nada muda na tela; depois a camada acompanha a caixa', () => {
    const p0 = scene();
    const m = mark(p0, ref, [[0.3, -0.2, -BOX.d / 2]]);
    const p = applyOps(p0, [{ op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [m] }]).project;
    expect(dist(screen(p, 't1', 0, 0, m.time), [W / 2 + 40, H / 2 - 60])).toBeLessThan(0.1);
    expect(dist(screen(p, 't1', 100, 0, m.time), [W / 2 + 140, H / 2 - 60])).toBeLessThan(0.1);
    expect(dist(screen(p, 't1', 0, 50, m.time), [W / 2 + 40, H / 2 - 10])).toBeLessThan(0.1);
  });

  it('Virar junto e Tamanho junto em 0: sempre do mesmo tamanho e no mesmo ângulo, com o pé no mesmo ponto', () => {
    const p0 = scene();
    const line = [front[0], front[1]];
    const marks = [mark(p0, ref, line), mark(p0, 32, line)];
    const at = (turn: number, size: number) => applyOps(p0, [{ op: 'glue3d', clipId: 't1', solveId: 'solve1', marks, turn, size, x: 0, y: 0 }]).project;
    const free = at(0, 0);
    const real = at(100, 100);
    const wide = (p: Project, t: number) => {
      const a = screen(p, 't1', -50, 0, t);
      const b = screen(p, 't1', 50, 0, t);
      return { len: dist(a, b), ang: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    };
    // O zoom do próprio vídeo continua valendo: compara com o vídeo.
    const lens = times.map((t) => wide(free, t).len / scenePlace(free, t).w);
    expect(Math.max(...lens) / Math.min(...lens)).toBeLessThan(1.02);
    const angs = times.map((t) => wide(free, t).ang);
    expect(Math.max(...angs) - Math.min(...angs)).toBeLessThan(0.02);
    const mid = [0, -BOX.h / 2, -BOX.d / 2];
    for (const t of times) expect(dist(screen(free, 't1', 0, 0, t), truth(free, mid, t))).toBeLessThan(6);
    const realLens = times.map((t) => wide(real, t).len / scenePlace(real, t).w);
    expect(Math.max(...realLens) / Math.min(...realLens)).toBeGreaterThan(1.3);
  });

  it('anda com o quadro que está na tela, não com o relógio da prévia', () => {
    const p0 = scene();
    const p = applyOps(p0, [{ op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front), mark(p0, 30, front)] }]).project;
    const c = clip(p, 't1') as TitleClip;
    const t = 1 + 20 / FPS + 0.004;
    const now = worldMatrix(p, c, t);
    // Dois instantes do mesmo quadro (vídeo de 30 em linha do tempo de 60): só o zoom do vídeo mudou.
    const late = worldMatrix(p, c, t, () => 18 / FPS + 0.002);
    const back = worldMatrix(p, c, t, () => 20 / FPS + 0.002);
    expect(late).not.toEqual(now);
    expect(back).toEqual(now);
    expect(sceneAt(p, t, [c], undefined, null, () => 18 / FPS + 0.002).nodes[0].world).toEqual(late);
  });

  it('o vídeo dividido continua segurando a camada, e mudar o zoom dele também', () => {
    const p0 = scene();
    const glued = applyOps(p0, [{ op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front), mark(p0, 30, front)] }]).project;
    const p = applyOps(glued, [
      { op: 'splitClip', clipId: 'v1', at: 1.5, newId: 'v2' },
      { op: 'clearKeyframes', clipId: 'v2', prop: 'scale' },
      { op: 'setProperty', clipId: 'v2', prop: 'scale', value: 1.4 },
      { op: 'clearKeyframes', clipId: 'v2', prop: 'x' },
      { op: 'setProperty', clipId: 'v2', prop: 'x', value: 0 },
    ]).project;
    const g = (clip(p, 't1') as TitleClip).glue!;
    const t = 1.9;
    const q = see(boxCamera(Math.floor(0.9 * FPS + 1e-3), N), front[1], 1920, 1080, F);
    const want = [W / 2 + (q.x / 1920 - 0.5) * 1080 * 1.4, H / 2 + ((q.y - 540) / 1920) * 1080 * 1.4];
    expect(dist(screen(p, 't1', g.spots[1][0], g.spots[1][1], t), want)).toBeLessThan(5);
  });

  it('só dentro da superfície: a área vai para a cena; ajustes sem marcar de novo; soltar volta a ser plana no mesmo lugar', () => {
    const p0 = scene();
    let p = applyOps(p0, [{ op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front), mark(p0, 30, front)], inside: { radius: 12 } }]).project;
    const t = 1 + ref / FPS + 0.001;
    const inside = sceneAt(p, t, [clip(p, 't1') as TitleClip]).nodes[0].inside!;
    expect(inside.radius).toBe(12);
    expect(inside.corners).toHaveLength(4);
    p = applyOps(p, [{ op: 'glue3d', clipId: 't1', turn: 40, inside: null, x: 25 }]).project;
    const g = (clip(p, 't1') as TitleClip).glue!;
    expect(g.turn).toBe(40);
    expect(g.inside).toBeUndefined();
    expect((clip(p, 't1') as TitleClip).props.x.value).toBe(25);
    const where = screen(p, 't1', 0, 0, glueMarks(p, g)[0].time);
    const loose = applyOps(p, [{ op: 'glue3d', clipId: 't1', remove: true }]).project;
    const c = clip(loose, 't1') as TitleClip;
    expect(c.glue).toBeUndefined();
    expect(c.threeD).toBeUndefined();
    expect(dist([W / 2 + c.props.x.value, H / 2 + c.props.y.value], where)).toBeLessThan(0.5);
  });

  it('Preencher a superfície: o maior tamanho que cabe nos 4 cantos, no meio deles', () => {
    const p0 = scene();
    let p = applyOps(p0, [{ op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front), mark(p0, 30, front)], fill: true }]).project;
    const c = clip(p, 't1') as TitleClip;
    const g = c.glue!;
    const side = (a: number, b: number) => Math.hypot(g.spots[a][0] - g.spots[b][0], g.spots[a][1] - g.spots[b][1]);
    const [x0, y0, x1, y1] = layerBox(p, c);
    const k = evalClipProp(c, 'scale', 0.8);
    // Encosta num dos lados e não passa do outro.
    const used = [((x1 - x0) * k) / side(0, 1), ((y1 - y0) * k) / side(1, 2)];
    expect(Math.max(...used)).toBeCloseTo(1, 1);
    expect(Math.min(...used)).toBeLessThanOrEqual(1.02);
    expect(evalClipProp(c, 'x', 0.8) + ((x0 + x1) / 2) * k).toBeCloseTo(g.spots.reduce((q, w) => q + w[0], 0) / 4, 0);
    // Um texto mais longo e o botão de novo: cabe outra vez.
    p = applyOps(p, [{ op: 'updateClip', clipId: 't1', set: { text: 'MUITO MAIS LONGO' } }, { op: 'glue3d', clipId: 't1', fill: true }]).project;
    expect(evalClipProp(clip(p, 't1')!, 'scale', 0.8)).toBeLessThan(k);
    expect(validateOp(p, { op: 'glue3d', clipId: 't1', fill: true, scale: 2 }, 0).map((e) => e.message).join()).toMatch(/fill já dá/);
  });

  it('salva, abre, muda a chave do cache e não manda as matrizes para a IA', () => {
    const p0 = scene();
    const o = { op: 'glue3d' as const, clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front), mark(p0, 30, front)] };
    const p = applyOps(p0, [o]).project;
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect((clip(back, 't1') as TitleClip).glue).toEqual((clip(p, 't1') as TitleClip).glue);
    const other = applyOps(p, [{ op: 'glue3d', clipId: 't1', turn: 50 }]).project;
    expect(rangeSignature(other, 1, 2)).not.toBe(rangeSignature(p, 1, 2));
    const seen = JSON.stringify(compactClip(clip(p, 't1'), false, p));
    expect(seen).toContain('"solveId":"solve1"');
    expect(seen.length).toBeLessThan(3000);
    expect(normalizeGlue({ ...(clip(p, 't1') as TitleClip).glue, base: [1] })).toBeNull();
    expect(describeOp(o)).toBe('Prender no 3D do vídeo');
  });

  it('corrigir num outro quadro depois de reabrir o projeto e mudar o zoom do vídeo: as marcas de antes continuam no lugar', () => {
    const p0 = scene();
    solveStore.delete('solve1');
    try {
      expect(validateOp(p0, { op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front)] })).not.toEqual([]);
      solveStore.set('solve1', data);
      let p = applyOps(p0, [
        { op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front)] },
        { op: 'clearKeyframes', clipId: 'v1', prop: 'scale' },
        { op: 'setProperty', clipId: 'v1', prop: 'scale', value: 1.7 },
      ]).project;
      solveStore.delete('solve1');
      const had = glueMarks(p, (clip(p, 't1') as TitleClip).glue!);
      front.forEach((X, k) => expect(dist(had[0].points[k], truth(p, X, had[0].time))).toBeLessThan(0.5));
      p = applyOps(p, [{ op: 'glue3d', clipId: 't1', marks: [...had, mark(p, 4, front)] }]).project;
      const g = (clip(p, 't1') as TitleClip).glue!;
      expect(g.marks).toHaveLength(2);
      for (const t of times) glueOnScreen(p, g, t)!.forEach((q, k) => expect(dist([q.x, q.y], truth(p, front[k], t))).toBeLessThan(8));
      // Outra camada do projeto pode usar o mesmo 3D.
      p = applyOps(p, [
        { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'DOIS', start: 1, duration: 1 } },
        { op: 'glue3d', clipId: 't2', solveId: 'solve1', marks: [mark(p, ref, [front[0], front[1]])] },
      ]).project;
      expect((clip(p, 't2') as TitleClip).glue!.solve.id).toBe('solve1');
    } finally {
      solveStore.set('solve1', data);
    }
  });

  it('vídeo girado: a superfície gira junto com ele', () => {
    const p0 = scene();
    const g0 = applyOps(p0, [{ op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front), mark(p0, 30, front)] }]).project;
    const p = applyOps(g0, [{ op: 'setProperty', clipId: 'v1', prop: 'rotZ', value: 30 }]).project;
    const t = times[10];
    const mid = scenePlace(p, t);
    const spin = ([x, y]: number[]) => {
      const [dx, dy] = [x - W / 2 - mid.x, y - H / 2 - mid.y];
      return [W / 2 + mid.x + dx * Math.cos(Math.PI / 6) - dy * Math.sin(Math.PI / 6), H / 2 + mid.y + dx * Math.sin(Math.PI / 6) + dy * Math.cos(Math.PI / 6)];
    };
    const g = (clip(p, 't1') as TitleClip).glue!;
    glueOnScreen(p, g, t)!.forEach((q, k) => expect(dist([q.x, q.y], spin(truth(p, front[k], t)))).toBeLessThan(8));
  });

  it('arrastar na prévia: a camada anda na tela o quanto o mouse andou, mesmo numa superfície de lado', () => {
    const p0 = scene();
    const p = applyOps(p0, [{ op: 'glue3d', clipId: 't1', solveId: 'solve1', marks: [mark(p0, ref, front), mark(p0, 30, front)] }]).project;
    const t = times[3];
    const c = clip(p, 't1') as TitleClip;
    const d = glueShift(p, c, t, 60, -25);
    const q = applyOps(p, [
      { op: 'setProperty', clipId: 't1', prop: 'x', value: c.props.x.value + d.x },
      { op: 'setProperty', clipId: 't1', prop: 'y', value: c.props.y.value + d.y },
    ]).project;
    const [a, b] = [screen(p, 't1', 0, 0, t), screen(q, 't1', 0, 0, t)];
    expect(b[0] - a[0]).toBeCloseTo(60, 0);
    expect(b[1] - a[1]).toBeCloseTo(-25, 0);
  });

  it('recusas claras', () => {
    const p = scene();
    const no = (o: object) => validateOp(p, { op: 'glue3d', clipId: 't1', ...o } as never).map((e) => e.message).join(' ');
    expect(no({})).toMatch(/solveId/);
    expect(no({ solveId: 'nada', marks: [mark(p, ref, front)] })).toMatch(/não encontrado/);
    expect(no({ solveId: 'solve1', marks: [{ time: 1.2, points: [[1, 2], [3, 4], [5, 6]] }] })).toMatch(/4 cantos/);
    expect(no({ solveId: 'solve1', marks: [mark(p, ref, [front[0]])], inside: {} })).toMatch(/4 cantos/);
    expect(no({ solveId: 'solve1', marks: [mark(p, ref, front)], turn: 140 })).toMatch(/0 a 100/);
    expect(no({ clipId: 'v1', solveId: 'solve1', marks: [mark(p, ref, front)] })).toMatch(/título/);
    expect(no({ remove: true })).toMatch(/não está presa/);
  });

  it('um quadro só marcado: usa a distância dos pontos do objeto e avisa que é estimativa', () => {
    const p = scene();
    const one = planGlue(p, { solve: data, video: clip(p, 'v1') as VideoClip, marks: [mark(p, ref, [[0.3, 0, -BOX.d / 2]])] });
    const two = planGlue(p, { solve: data, video: clip(p, 'v1') as VideoClip, marks: [mark(p, ref, [[0.3, 0, -BOX.d / 2]]), mark(p, 32, [[0.3, 0, -BOX.d / 2]])] });
    if ('error' in one || 'error' in two) throw new Error('não planejou');
    expect(one.exact).toBe(false);
    expect(two.exact).toBe(true);
    const O = (g: typeof one) => [3, 7, 11].map((k) => g.glue.base[k]);
    const size = Math.hypot(...[0, 1, 2].map((k) => solved.cams[ref][8 + k]));
    expect(size).toBeGreaterThan(0);
    const off = Math.hypot(...O(one).map((v, k) => v - O(two)[k])) / Math.hypot(...[0, 1, 2].map((k) => O(two)[k] - solved.points[0].X[k])) ;
    expect(off).toBeLessThan(0.6);
  });
});

describe('coisa plana (espelho, placa)', () => {
  it('segue a face da caixa como um plano, com a perspectiva', () => {
    const n = 24;
    const tr = new PointTracker(350);
    for (let i = 0; i < n; i++) tr.next(boxFrame(i, n, w, h, F, -14, 16));
    const at = (i: number) => front.map((X) => see(boxCamera(i, n, -14, 16), X, w, h, F));
    const s = solvePlane(tr.tracks, n, w, h, 10, at(10));
    if ('error' in s) throw new Error(s.error);
    expect(s.cams.length).toBe(n);
    let worst = 0;
    s.cams.forEach((m, k) => {
      const now = at(s.from + k);
      at(10).forEach((q, c) => {
        const x = (q.x - w / 2) / w;
        const y = (q.y - h / 2) / w;
        const d = m[8] * x + m[9] * y + m[11];
        worst = Math.max(worst, Math.hypot(((m[0] * x + m[1] * y + m[3]) / d) * w + w / 2 - now[c].x, ((m[4] * x + m[5] * y + m[7]) / d) * w + h / 2 - now[c].y));
      });
    });
    expect(worst).toBeLessThan(1.5);
  });
});
