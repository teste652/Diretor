import { describe, expect, it } from 'vitest';
import { parseCorners, solveCorners } from '../src/core/cornerTrack';
import { glueLine, normalizeGlue, solveStore } from '../src/core/glue';
import { type Layer3DClip, type Project, type VideoClip, createProject, parseProject } from '../src/core/model';
import { applyOps, validateOp } from '../src/core/operations';
import { rangeSignature } from '../src/core/renderCache';
import { apply, cameraAt, project, sceneAt, worldMatrix } from '../src/core/scene3d';
import { PLANE_FOCAL } from '../src/core/solve3d';
import { clip } from './fixtures';

const W = 1080;
const H = 1920;
const N = 60;
type Pt = [number, number];

/** Os cantos do quadro `i` (cima à esquerda, cima à direita, baixo à direita, baixo à esquerda): andam, encolhem e viram. */
const corners = (i: number): Pt[] => [
  [200 + i * 2.3, 500 + i],
  [760 - i * 3.1, 480 + i * 3],
  [765 - i * 3, 650 + i * 1.5],
  [205 + i * 2.3, 640 + i * 0.4],
];
const foot = (q: Pt[]) => [q[3], q[2], q[1], q[0]];
const at = (i: number) => (90 + i) / 60;
/** Como a simulação escreve: tempo com 4 casas e o pé primeiro. */
const json = (extra: (i: number) => object = () => ({})) => JSON.stringify({ quadros: Array.from({ length: N }, (_, i) => ({ i, t: Number(at(i).toFixed(4)), cantos: { A: foot(corners(i)), B: foot(corners(i)) }, ...extra(i) })) });

function setup(): { p: Project; v: VideoClip } {
  const p = applyOps(createProject(), [
    { op: 'setCanvas', width: W, height: H, fps: 60 },
    { op: 'addMedia', media: { id: 'm1', path: '/v.mp4', name: 'v.mp4', duration: 20, width: 1280, height: 720, hasAudio: false } },
    // 30 quadros por segundo no arquivo e o zoom do clipe mudando a cada quadro do projeto.
    { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm1', start: 1, duration: 4, in: 0.71 } },
    { op: 'setKeyframe', clipId: 'v', prop: 'scale', t: 0, v: 3, ease: 'linear' },
    { op: 'setKeyframe', clipId: 'v', prop: 'scale', t: 3, v: 3.8, ease: 'linear' },
    { op: 'setKeyframe', clipId: 'v', prop: 'x', t: 0, v: -30, ease: 'linear' },
    { op: 'setKeyframe', clipId: 'v', prop: 'x', t: 3, v: 90, ease: 'linear' },
    { op: 'addClip', clip: { kind: 'shape', id: 's', start: 1.2, duration: 3, shape: { type: 'rect', width: 400, height: 90, color: '#00ff00' } } },
  ]).project;
  return { p, v: clip(p, 'v') as VideoClip };
}

/** Os cantos da camada na tela no instante `t`. */
const seen = (p: Project, t: number, shown?: (v: VideoClip) => number | null) => {
  const m = worldMatrix(p, clip(p, 's') as Layer3DClip, t, shown);
  return ([[-200, 45], [200, 45], [200, -45], [-200, -45]] as Pt[]).map(([x, y]) => project(cameraAt(p, t), W, H, apply(m, [x, y, 0]))!);
};
const far = (a: { x: number; y: number }[], b: Pt[]) => Math.max(...a.map((q, k) => Math.hypot(q.x - b[k][0], q.y - b[k][1])));

function glued(extra?: (i: number) => object) {
  const { p, v } = setup();
  const file = parseCorners(json(extra));
  if ('error' in file) throw new Error(file.error);
  const s = solveCorners(p, v, 'c4_t', file.tracks[0].frames, file.lines);
  if ('error' in s) throw new Error(s.error);
  solveStore.set(s.id, s);
  expect(validateOp(p, { op: 'glue3d', clipId: 's', solveId: s.id })).toEqual([]);
  return { p, v, s, q: applyOps(p, [{ op: 'glue3d', clipId: 's', solveId: s.id }]).project };
}

describe('4 cantos prontos, quadro a quadro', () => {
  it('a camada cai nos cantos do arquivo em todos os quadros do projeto, com o zoom do vídeo mudando', () => {
    const { q } = glued();
    for (let i = 0; i < N; i++) expect(far(seen(q, at(i)), corners(i))).toBeLessThan(0.02);
    // Fora do trecho, o quadro mais perto: nada some nem pula para outro lugar.
    expect(seen(q, 3.5).every((c) => Number.isFinite(c.x))).toBe(true);
  });

  it('tocando, usa os cantos do quadro que o vídeo mostra, não os do anterior', () => {
    const { q } = glued();
    // Quadros de 1/30 s do arquivo: o que está na tela em at(i) começou um pouco antes.
    for (let i = 4; i < N; i += 7) {
      const src = 0.71 + at(i) - 1;
      const pts = Math.floor(src * 30 + 1e-6) / 30;
      expect(far(seen(q, at(i), () => pts), corners(i))).toBeLessThan(12);
      const first = Array.from({ length: N }, (_, k) => k).find((k) => 0.71 + at(k) - 1 >= pts - 1e-4)!;
      const exact = far(seen(q, at(first), () => pts), corners(first));
      expect(exact).toBeLessThan(0.02);
    }
  });

  it('a curva da linha vai para a cena em px da tela, e some onde o arquivo não tem', () => {
    const line = (i: number) => (i < 10 ? {} : { linha: { a: [200, 700], b: [900, 720], arco: 15 + i / 10 } });
    const { q } = glued(line);
    const node = (i: number) => sceneAt(q, at(i), [clip(q, 's') as Layer3DClip]).nodes[0];
    expect(node(5).line).toBeUndefined();
    const l = node(40).line!;
    expect(l[0]).toBeCloseTo(200, 3);
    expect(l[1]).toBeCloseTo(900, 3);
    expect(l[2]).toBeCloseTo(19, 3);
  });

  it('salva e abre com os cantos; tamanho 1,2 cresce a partir do meio; muda a chave do cache', () => {
    const { p, q } = glued(() => ({ linha: { a: [0, 0], b: [100, 0], arco: 5 } }));
    const g = (clip(q, 's') as Layer3DClip).glue!;
    expect(normalizeGlue(JSON.parse(JSON.stringify(g)))).toEqual(g);
    const back = parseProject(JSON.parse(JSON.stringify(q)));
    expect(far(seen(back, at(30)), corners(30))).toBeLessThan(0.02);
    expect(glueLine(back, (clip(back, 's') as Layer3DClip).glue!, at(30))![2]).toBeCloseTo(5, 3);
    expect(rangeSignature(p, 1.5, 2)).not.toBe(rangeSignature(q, 1.5, 2));
    const big = applyOps(q, [{ op: 'glue3d', clipId: 's', scale: 1.2 }]).project;
    const [a, b] = [seen(q, at(0)), seen(big, at(0))];
    expect(Math.hypot(b[1].x - b[0].x, b[1].y - b[0].y) / Math.hypot(a[1].x - a[0].x, a[1].y - a[0].y)).toBeCloseTo(1.2, 1);
    const loose = applyOps(q, [{ op: 'glue3d', clipId: 's', remove: true }]).project;
    expect((clip(loose, 's') as Layer3DClip).glue).toBeUndefined();
  });

  it('lê CSV (também o do Excel em português) e a lista direta; a ordem sai dos números ou do pedido', () => {
    const row = (i: number) => [at(i).toFixed(4), ...corners(i).flat()];
    const comma = parseCorners(`t,x1,y1,x2,y2,x3,y3,x4,y4\n${[0, 1].map((i) => row(i).join(',')).join('\n')}\n`);
    const pt = parseCorners([0, 1].map((i) => row(i).map((v) => String(v).replace('.', ',')).join(';')).join('\r\n'));
    const direct = parseCorners(JSON.stringify([0, 1].map((i) => ({ time: Number(at(i).toFixed(4)), points: corners(i) }))));
    expect(comma).toEqual(pt);
    expect(comma).toEqual(direct);
    const byFoot = parseCorners(json());
    expect('tracks' in byFoot && byFoot.tracks[0].frames[0].points).toEqual(corners(0));
    const forced = parseCorners(json(), 'top');
    expect('tracks' in forced && forced.tracks[0].frames[0].points).toEqual(foot(corners(0)));
  });

  it('recusas claras', () => {
    const { p, v } = setup();
    expect(parseCorners('')).toHaveProperty('error');
    expect(parseCorners('{"a":1}')).toHaveProperty('error');
    expect(parseCorners('{"quadros":[{"cantos":[[0,0]]}]}')).toHaveProperty('error');
    expect(parseCorners('{"quadros":[{"t":1,"cantos":{"A":[[0,0],[1,0]]}}]}')).toEqual({ error: 'Quadro 0, "A": são 4 cantos [x, y].' });
    expect(parseCorners('t,x\n1,2')).toHaveProperty('error');
    expect(solveCorners(p, v, 'x', [{ time: 50, points: corners(0) }])).toHaveProperty('error');
    expect(solveCorners(p, v, 'x', [{ time: 1.5, points: foot(corners(0)) as Pt[] }])).toHaveProperty('error');
    expect(validateOp(p, { op: 'glue3d', clipId: 's', solveId: 'nada' }).length).toBeGreaterThan(0);
    expect(validateOp(p, { op: 'glue3d', clipId: 's', box: [0, 0, 0, 0] }).length).toBeGreaterThan(0);
  });
});

describe('volume preso nos cantos', () => {
  /** Uma placa de 4×1 girando em volta do eixo vertical na frente de uma lente de `f` larguras do vídeo (1280×720). */
  const board = (f: number, turn: (i: number) => number) =>
    Array.from({ length: N }, (_, i) => {
      const a = turn(i);
      const see = (x: number, y: number, z = 0): Pt => {
        const X = x * Math.cos(a) - z * Math.sin(a);
        const Z = 14 * f + x * Math.sin(a) + z * Math.cos(a);
        return [540 + 1080 * f * (X / Z), 960 + 1080 * f * ((y - 0.6) / Z)];
      };
      return { time: at(i), points: [see(-2, -0.5), see(2, -0.5), see(2, 0.5), see(-2, 0.5)], see };
    });
  const place = () => {
    const { p } = setup();
    const q = applyOps(p, ['scale', 'x'].map((prop) => ({ op: 'clearKeyframes' as const, clipId: 'v', prop }))).project;
    return applyOps(q, [{ op: 'setProperty', clipId: 'v', prop: 'scale', value: 1 }, { op: 'setProperty', clipId: 'v', prop: 'x', value: 0 }]).project;
  };

  it('acha a lente pelos próprios cantos, e a espessura vai para trás da letra, no lugar certo', () => {
    const p = place();
    for (const lens of [1.1, 3, 6.5]) {
      const rows = board(lens, (i) => -0.2 + (i / N) * 1.4);
      const s = solveCorners(p, clip(p, 'v') as VideoClip, `c4_${lens}`, rows);
      if ('error' in s) throw new Error(s.error);
      expect(Math.abs(s.focal / lens - 1)).toBeLessThan(0.04);
      solveStore.set(s.id, s);
      const q = applyOps(p, [{ op: 'glue3d', clipId: 's', solveId: s.id }]).project;
      // A camada tem 400×90 px para uma placa de 4×1: o px médio dá a profundidade.
      const px = Math.sqrt((4 / 400) * (1 / 90));
      for (const i of [5, 30, 55]) {
        const m = worldMatrix(q, clip(q, 's') as Layer3DClip, at(i));
        const back = project(cameraAt(q, at(i)), W, H, apply(m, [-200, 45, -60]))!;
        const want = rows[i].see(-2, -0.5, 60 * px);
        expect(Math.hypot(back.x - want[0], back.y - want[1])).toBeLessThan(2.5);
        expect(back.depth).toBeGreaterThan(project(cameraAt(q, at(i)), W, H, apply(m, [-200, 45, 0]))!.depth);
      }
    }
  });

  it('sem giro que diga a lente, vale a suposta', () => {
    const p = place();
    const s = solveCorners(p, clip(p, 'v') as VideoClip, 'c4_reto', board(5, () => 0));
    expect('focal' in s && s.focal).toBe(PLANE_FOCAL);
  });

  it('preso na versão de antes do volume: ao abrir, fica igual ao preso agora', () => {
    const p = place();
    const s = solveCorners(p, clip(p, 'v') as VideoClip, 'c4_velho', board(6.5, (i) => -0.2 + (i / N) * 1.4));
    if ('error' in s) throw new Error(s.error);
    solveStore.set(s.id, s);
    const now = (clip(applyOps(p, [{ op: 'glue3d', clipId: 's', solveId: s.id }]).project, 's') as Layer3DClip).glue!;
    // Como a 0.1.465 gravava: a lente suposta, outra escala em cada quadro, a normal dela e o eixo z para a frente.
    const old = structuredClone(now);
    old.solve.focal = PLANE_FOCAL;
    old.solve.m = old.solve.m.map((r, i) => r.map((x, j) => (j % 4 === 2 ? 0.5 : x * (i === old.solve.t.indexOf(old.solve.t0) ? 1 : 1.1 + i / 100))));
    old.base[10] *= -1;
    const got = normalizeGlue(JSON.parse(JSON.stringify(old)))!;
    expect(got.base).toEqual(now.base);
    expect(got.solve.focal).toBeCloseTo(now.solve.focal, 6);
    got.solve.m.forEach((r, i) => r.forEach((x, j) => expect(x).toBeCloseTo(now.solve.m[i][j], 6)));
    // Um rascunho daquela versão, aceito agora; e o de agora não muda ao reabrir.
    const q = applyOps(applyOps(p, [{ op: 'updateClip', clipId: 's', set: { threeD: true } }]).project, [{ op: 'setGlue', clipId: 's', glue: old } as never]).project;
    expect((clip(q, 's') as Layer3DClip).glue!.base).toEqual(now.base);
    const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
    expect(plain(normalizeGlue(plain(now)))).toEqual(plain(now));
  });

  it('lateral na cor exata e em degradê: guarda, valida, tira e muda a chave do cache', () => {
    const p = applyOps(setup().p, [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'FLOWER', start: 1, duration: 2, threeD: true, solid: { depth: 50, side: '#563096' } } }]).project;
    const q = applyOps(p, [{ op: 'updateClip', clipId: 't', set: { solid: { material: 'cor', sideBack: '#2c104e' } } }]).project;
    expect((clip(parseProject(JSON.parse(JSON.stringify(q))), 't') as { solid?: object }).solid).toMatchObject({ material: 'cor', side: '#563096', sideBack: '#2c104e' });
    expect(rangeSignature(p, 1, 2)).not.toBe(rangeSignature(q, 1, 2));
    const r = applyOps(q, [{ op: 'updateClip', clipId: 't', set: { solid: { sideBack: '' } } }]).project;
    expect((clip(r, 't') as { solid?: object }).solid).not.toHaveProperty('sideBack');
    expect(validateOp(p, { op: 'updateClip', clipId: 't', set: { solid: { sideBack: 'roxo escuro' } } } as never).length).toBeGreaterThan(0);
  });

  it('solid.drawn: guarda, valida e muda a chave do cache', () => {
    const p = applyOps(setup().p, [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'FLOWER', start: 1, duration: 2, threeD: true, solid: { depth: 50 } } }]).project;
    const q = applyOps(p, [{ op: 'updateClip', clipId: 't', set: { solid: { drawn: true } } }]).project;
    expect((clip(parseProject(JSON.parse(JSON.stringify(q))), 't') as { solid?: object }).solid).toMatchObject({ depth: 50, drawn: true });
    expect(rangeSignature(p, 1, 2)).not.toBe(rangeSignature(q, 1, 2));
    expect(validateOp(p, { op: 'updateClip', clipId: 't', set: { solid: { drawn: 1 } } } as never).length).toBeGreaterThan(0);
  });
});

describe('arco do título', () => {
  it('só com o 3D ligado, com keyframe, e vai para a cena', () => {
    const p = applyOps(setup().p, [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'IN A', start: 1, duration: 2 } }]).project;
    expect(validateOp(p, { op: 'setProperty', clipId: 't', prop: 'arc', value: 30 })[0].message).toContain('3D');
    const q = applyOps(p, [{ op: 'updateClip', clipId: 't', set: { threeD: true } }, { op: 'setKeyframe', clipId: 't', prop: 'arc', t: 0, v: 0, ease: 'linear' }, { op: 'setKeyframe', clipId: 't', prop: 'arc', t: 1, v: 40, ease: 'linear' }]).project;
    const arc = (time: number) => sceneAt(q, time, [clip(q, 't') as Layer3DClip]).nodes[0].arc;
    expect(arc(1)).toBeUndefined();
    expect(arc(1.5)).toBeCloseTo(20, 5);
    expect(validateOp(q, { op: 'setProperty', clipId: 's', prop: 'arc', value: 3 }).length).toBeGreaterThan(0);
  });
});
