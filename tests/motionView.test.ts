import { describe, expect, it } from 'vitest';
import { type Project, createProject } from '../src/core/model';
import { applyOps, presetsFor } from '../src/core/operations';
import { axisAmount, gizmoFor, groupKeyState, orthoView, originOf, pixelsPerUnit, projector, ringRotation, screenDragDelta, valueOps, worldToPropDelta } from '../src/core/motionView';
import { evalClipProp } from '../src/core/properties';
import { cameraAt } from '../src/core/scene3d';
import { run } from './fixtures';

const W = 1280;
const H = 720;

/** 1280×720 com o título t1 [0, 10) no 3D e a forma s1 [0, 10) plana. */
function scene(): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 20, width: 1280, height: 720, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 10 } },
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'EM 3D', start: 0, duration: 10, threeD: true } },
    { op: 'addClip', clip: { kind: 'shape', id: 's1', start: 0, duration: 10 } },
  ]).project;
}

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);
const clipOf = (p: Project, id: string) => p.clips.find((c) => c.id === id)!;

describe('tela Motion 3D: vistas', () => {
  it('a vista Câmera desenhada na metade do tamanho cai nos mesmos lugares do quadro', () => {
    const p = scene();
    const view = { kind: 'camera' as const, camera: cameraAt(p, 1) };
    const proj = projector(view, W, H, W / 2, H / 2);
    // x 100 e y 50 (para baixo, como na tela Editar) no plano z = 0.
    const s = proj([100, -50, 0])!;
    near(s.x, (W / 2 + 100) / 2, 1e-6);
    near(s.y, (H / 2 + 50) / 2, 1e-6);
  });

  it('Frente, Topo e Lado enquadram o quadro inteiro e olham pelos eixos certos', () => {
    const p = scene();
    const pts: [number, number, number][] = [
      [-W / 2, -H / 2, 0],
      [W / 2, H / 2, 0],
    ];
    const front = orthoView('front', p, pts);
    const pf = projector(front, W, H, 640, 360);
    for (const pt of pts) {
      const s = pf(pt)!;
      expect(s.x).toBeGreaterThan(0);
      expect(s.x).toBeLessThan(640);
      expect(s.y).toBeGreaterThan(0);
      expect(s.y).toBeLessThan(360);
    }
    // De frente, a direita é +X e o alto é +Y.
    expect(pf([100, 0, 0])!.x).toBeGreaterThan(pf([0, 0, 0])!.x);
    expect(pf([0, 100, 0])!.y).toBeLessThan(pf([0, 0, 0])!.y);
    // De cima, o fundo (Z negativo) fica no alto.
    const pt = projector(orthoView('top', p, pts), W, H, 640, 360);
    expect(pt([0, 0, -500])!.y).toBeLessThan(pt([0, 0, 0])!.y);
    // Da direita, a frente da cena (perto da câmera) fica à esquerda.
    const ps = projector(orthoView('side', p, pts), W, H, 640, 360);
    expect(ps([0, 0, 500])!.x).toBeLessThan(ps([0, 0, 0])!.x);
    // Zoom aproxima: o mesmo pedaço fica maior.
    const z2 = projector({ ...front, orthoHeight: front.orthoHeight! / 2 }, W, H, 640, 360);
    near(z2([100, 0, 0])!.x - z2([0, 0, 0])!.x, 2 * (pf([100, 0, 0])!.x - pf([0, 0, 0])!.x), 1e-6);
  });
});

describe('tela Motion 3D: gizmo e arrastes', () => {
  it('pela câmera padrão, X aponta para a direita, Y para cima e Z (para quem olha) some', () => {
    const p = scene();
    const view = { kind: 'camera' as const, camera: cameraAt(p, 1) };
    const proj = projector(view, W, H, W, H);
    const g = gizmoFor(view, proj, originOf(p, clipOf(p, 't1') as never, 1), 72)!;
    near(g.o.x, W / 2, 1e-6);
    near(g.o.y, H / 2, 1e-6);
    near(g.axes.x!.x - g.o.x, 72, 1e-6);
    near(g.axes.x!.y, g.o.y, 1e-6);
    near(g.axes.y!.y - g.o.y, -72, 1e-6);
    expect(g.axes.z).toBeNull();
    // Arrastar o tamanho inteiro da seta anda o comprimento dela no espaço; para o lado, nada.
    near(axisAmount(g.o, g.axes.x!, g.length, 72, 0), g.length, 1e-9);
    near(axisAmount(g.o, g.axes.x!, g.length, 0, 30), 0, 1e-9);
    expect(ringRotation(32, -16, 1.6)).toEqual({ rotY: 20, rotX: -10 });
  });

  it('arrastar no plano da tela pela câmera padrão anda pixel por pixel', () => {
    const p = scene();
    const view = { kind: 'camera' as const, camera: cameraAt(p, 1) };
    const proj = projector(view, W, H, W, H);
    const t1 = clipOf(p, 't1') as never;
    const ppu = pixelsPerUnit(view, proj, originOf(p, t1, 1));
    near(ppu, 1, 1e-6);
    const d = worldToPropDelta(p, t1, 1, screenDragDelta(view, ppu, 30, 20));
    near(d.x, 30, 1e-6);
    near(d.y, 20, 1e-6);
    near(d.z, 0, 1e-6);
  });

  it('seguindo uma camada girada, o arraste vira posição no sistema dela', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 's1', set: { threeD: true } },
      { op: 'setProperty', clipId: 's1', prop: 'rotZ', value: 90 },
      { op: 'updateClip', clipId: 't1', set: { parentId: 's1' } },
    ]);
    // A forma girou 90° na tela (rotZ positivo = sentido horário, como na tela Editar): andar para a direita no
    // espaço é andar no Y (para cima) da forma.
    const d = worldToPropDelta(p, clipOf(p, 't1') as never, 1, [10, 0, 0]);
    near(Math.abs(d.y), 10, 1e-6);
    near(d.x, 0, 1e-6);
  });
});

describe('tela Motion 3D: valores e losangos', () => {
  it('sem pontos põe o valor; animada põe um ponto no instante (editando o que já existe ali)', () => {
    let p = scene();
    const ops = valueOps(clipOf(p, 't1'), { x: 120.12345, rotY: 99999 }, 2);
    expect(ops).toEqual([
      { op: 'setProperty', clipId: 't1', prop: 'x', value: 120.123 },
      // O giro fica dentro do limite da propriedade.
      { op: 'setProperty', clipId: 't1', prop: 'rotY', value: 3600 },
    ]);
    p = run(p, [
      { op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, keyframeId: 'k0' },
      { op: 'setKeyframe', clipId: 't1', prop: 'x', t: 2, v: 50, keyframeId: 'k2' },
    ]);
    const again = valueOps(clipOf(p, 't1'), { x: 80 }, 2);
    expect(again).toEqual([{ op: 'setKeyframe', clipId: 't1', prop: 'x', t: 2, v: 80, keyframeId: 'k2' }]);
    p = run(p, again);
    expect(evalClipProp(clipOf(p, 't1'), 'x', 2)).toBe(80);
    expect(clipOf(p, 't1').props.x.keyframes).toHaveLength(2);
  });

  it('o losango do grupo: cheio com ponto em todas, contorno se alguma é animada', () => {
    let p = scene();
    expect(groupKeyState(clipOf(p, 't1'), ['x', 'y', 'z'], 1)).toBe('none');
    p = run(p, [{ op: 'setKeyframe', clipId: 't1', prop: 'x', t: 1, v: 0 }]);
    expect(groupKeyState(clipOf(p, 't1'), ['x', 'y', 'z'], 1)).toBe('animated');
    p = run(p, [
      { op: 'setKeyframe', clipId: 't1', prop: 'y', t: 1, v: 0 },
      { op: 'setKeyframe', clipId: 't1', prop: 'z', t: 1, v: 0 },
    ]);
    expect(groupKeyState(clipOf(p, 't1'), ['x', 'y', 'z'], 1)).toBe('all');
    expect(groupKeyState(clipOf(p, 't1'), ['x', 'y', 'z'], 3)).toBe('animated');
  });

  it('as animações prontas de cada camada: 3D só com o 3D ligado, câmera só as dela', () => {
    const p = run(scene(), [{ op: 'addClip', clip: { kind: 'camera', id: 'c1', start: 0 } }]);
    const names = (id: string) => presetsFor(clipOf(p, id)).map((x) => x.name);
    expect(names('c1')).toEqual(['pushIn', 'orbit', 'pullOut', 'truckLeft', 'truckRight', 'craneUp', 'craneDown', 'handheld', 'vertigo']);
    expect(names('t1')).toContain('spinIn');
    expect(names('s1')).not.toContain('spinIn');
    expect(names('s1')).toContain('popIn');
  });
});
