import { describe, expect, it } from 'vitest';
import { CAMERA_PASS_CURVE, cameraPassDepths, cameraPassLayers } from '../src/core/cameraPass';
import { type CameraClip, type Layer3DClip, type Project, createProject } from '../src/core/model';
import { applyOps, describeOp, touchedClipIds, validateOp } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { activeCamera, apply, cameraAt, cameraDistance, project, worldMatrix } from '../src/core/scene3d';
import { clip, fails, run } from './fixtures';

const W = 1080;
const H = 1920;

/**
 * Projeto 9:16 parecido com o do GTA: vídeo de fundo v1 [0, 4), o título principal "NOVA ERA" t0 [0, 4) no meio,
 * "REC" t1 em cima e "PLAY" t2 embaixo (os dois por cima do principal), todos até 4 s, e a música do vídeo m1.
 */
function scene(): Project {
  const p = createProject();
  p.settings = { ...p.settings, width: W, height: H };
  return applyOps(p, [
    { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 20, width: 1080, height: 1920, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } },
    { op: 'addClip', clip: { kind: 'title', id: 't0', text: 'NOVA ERA', start: 0, duration: 4 } },
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'REC', start: 0, duration: 4 } },
    { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'PLAY', start: 0, duration: 4 } },
    { op: 'setProperty', clipId: 't1', prop: 'y', value: -700 },
    { op: 'setProperty', clipId: 't1', prop: 'x', value: -300 },
    { op: 'setProperty', clipId: 't2', prop: 'y', value: 650 },
    { op: 'setProperty', clipId: 't2', prop: 'x', value: 250 },
  ]).project;
}

/** Onde o meio da camada aparece na tela no instante `t` (null: atrás da câmera) e quantas vezes maior. */
function onScreen(p: Project, id: string, t: number): { x: number; y: number; size: number } | null {
  const c = clip(p, id) as Layer3DClip;
  const cam = cameraAt(p, t);
  const w = worldMatrix(p, c, t);
  const mid = project(cam, W, H, apply(w, [0, 0, 0]));
  const side = project(cam, W, H, apply(w, [100, 0, 0]));
  if (!mid || !side) return null;
  return { x: mid.x, y: mid.y, size: Math.hypot(side.x - mid.x, side.y - mid.y) / 100 };
}

/** O mesmo, no plano (sem 3D): o meio é W/2 + x, H/2 + y e o tamanho é a escala. */
function flat(p: Project, id: string, t: number) {
  const c = clip(p, id);
  return { x: W / 2 + evalClipProp(c, 'x', t), y: H / 2 + evalClipProp(c, 'y', t), size: evalClipProp(c, 'scale', t) };
}

const near = (a: number, b: number, tol = 0.5) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('câmera atravessando', () => {
  it('o primeiro quadro fica igual: cada camada aparece no mesmo lugar e do mesmo tamanho', () => {
    const before = scene();
    const after = run(before, [{ op: 'cameraPass', clipId: 't0', id: 'cam1' }]);
    for (const id of ['v1', 't0', 't1', 't2']) {
      expect((clip(after, id) as Layer3DClip).threeD).toBe(true);
      const a = onScreen(after, id, 0)!;
      const b = flat(before, id, 0);
      near(a.x, b.x);
      near(a.y, b.y);
      near(a.size, b.size, 1e-3);
    }
  });

  it('profundidade pela ordem: o principal no plano, os de cima mais perto, o vídeo de fundo longe', () => {
    const p = scene();
    const z = cameraPassDepths(p, { clipId: 't0' });
    const D = cameraDistance(W, H);
    expect(z.get('t0')).toBe(0);
    expect(z.get('t1')!).toBeGreaterThan(0);
    expect(z.get('t2')!).toBeGreaterThan(z.get('t1')!);
    expect(z.get('t2')!).toBeLessThan(D);
    expect(z.get('v1')!).toBeLessThan(-D);
    // Sem a principal escolhida, vale a de baixo (o título criado primeiro).
    expect(cameraPassDepths(p, { at: 0, duration: 4 }).get('t0')).toBe(0);
  });

  it('como uma câmera de verdade: o do meio só cresce, o de cima sobe, o de baixo desce, e no fim ela atravessa', () => {
    const p = run(scene(), [{ op: 'cameraPass', clipId: 't0', id: 'cam1' }]);
    const t = 2;
    const mid = onScreen(p, 't0', t)!;
    near(mid.x, W / 2);
    near(mid.y, H / 2);
    expect(mid.size).toBeGreaterThan(1.3);
    const top0 = onScreen(p, 't1', 0)!;
    const top = onScreen(p, 't1', t)!;
    expect(top.y).toBeLessThan(top0.y - 100);
    expect(top.x).toBeLessThan(top0.x);
    const bot0 = onScreen(p, 't2', 0)!;
    const bot = onScreen(p, 't2', t)!;
    expect(bot.y).toBeGreaterThan(bot0.y + 100);
    // A camada de cima (mais perto) passa pela câmera antes da principal.
    expect(onScreen(p, 't2', 3.5)).toBeNull();
    expect(onScreen(p, 't0', 3)).not.toBeNull();
    // No fim, a câmera já passou do plano principal; o fundo (longe) continua à vista, só um pouco maior.
    expect(onScreen(p, 't0', 3.99)).toBeNull();
    const bg = onScreen(p, 'v1', 3.99)!;
    expect(bg.size).toBeGreaterThan(1.2);
    expect(bg.size).toBeLessThan(2);
  });

  it('a câmera vai chegando desde o começo e acelera até atravessar perto do fim', () => {
    const p = run(scene(), [{ op: 'cameraPass', clipId: 't0', id: 'cam1' }]);
    const size = (t: number) => onScreen(p, 't0', t)?.size ?? Infinity;
    expect(size(0.8)).toBeGreaterThan(1.05);
    expect(size(2)).toBeLessThan(2.2);
    expect(size(3.2)).toBeGreaterThan(3);
    // Atravessa entre 90% e 98% do trecho (sobra um instante antes do corte).
    let cross = 0;
    for (let t = 0; t < 4; t += 0.01) if (onScreen(p, 't0', t) === null) {
      cross = t;
      break;
    }
    expect(cross / 4).toBeGreaterThan(0.9);
    expect(cross / 4).toBeLessThan(0.98);
    const cam = clip(p, 'cam1') as CameraClip;
    expect(cam.props.z.keyframes[0].curve).toEqual(CAMERA_PASS_CURVE);
  });

  it('passa pelo ponto pedido (o vão entre duas letras): tudo abre a partir dele e a câmera cruza o plano ali', () => {
    const gap = { x: -120, y: 40 };
    const p = run(scene(), [{ op: 'cameraPass', clipId: 't0', ...gap, id: 'cam1' }]);
    expect(activeCamera(p, 3.5)?.id).toBe('cam1');
    const D = cameraDistance(W, H);
    let crossed = false;
    for (let t = 0; t < 4; t += 0.01) {
      const cam = cameraAt(p, t);
      const body = apply(cam.world, [0, 0, 0]);
      const s = project(cam, W, H, [gap.x, -gap.y, 0]);
      if (!s) {
        // Cruzou o plano principal: o corpo da câmera está no vão.
        near(body[0], gap.x, 30);
        near(body[1], -gap.y, 30);
        expect(Math.abs(body[2])).toBeLessThan(D * 0.05);
        crossed = true;
        break;
      }
      // Antes de cruzar, o vão fica parado na tela (é de onde tudo se abre).
      near(s.x, W / 2 + gap.x, 0.5);
      near(s.y, H / 2 + gap.y, 0.5);
    }
    expect(crossed).toBe(true);
  });

  it('o que continua depois do trecho fica como está; o que acaba logo depois entra e a câmera espera', () => {
    let p = scene();
    p = run(p, [
      { op: 'addClip', clip: { kind: 'title', id: 'long', text: 'CONTINUA', start: 0, duration: 10 } },
      { op: 'addClip', clip: { kind: 'title', id: 'late', text: 'QUASE', start: 1, duration: 3.3 } },
    ]);
    const ids = cameraPassLayers(p, { at: 0, duration: 4 }).map((c) => c.id);
    expect(ids).not.toContain('long');
    expect(ids).toContain('late');
    const out = run(p, [{ op: 'cameraPass', at: 0, duration: 4, id: 'cam1' }]);
    expect((clip(out, 'long') as Layer3DClip).threeD).toBeFalsy();
    expect(clip(out, 'cam1').duration).toBeCloseTo(4.3, 6);
  });

  it('a camada já no 3D fica como está; os pontos de animação são compensados junto', () => {
    let p = run(scene(), [
      { op: 'updateClip', clipId: 't1', set: { threeD: true } },
      { op: 'setKeyframe', clipId: 't2', prop: 'y', t: 0, v: 900, keyframeId: 'k0' },
      { op: 'setKeyframe', clipId: 't2', prop: 'y', t: 0.6, v: 650, keyframeId: 'k1' },
    ]);
    const before = p;
    p = run(p, [{ op: 'cameraPass', clipId: 't0', id: 'cam1' }]);
    expect(clip(p, 't1').props.z?.value ?? 0).toBe(0);
    for (const t of [0, 0.3, 0.6]) {
      // Antes da câmera andar (no começo dela) o lugar na tela é o de antes, mesmo com a animação de entrada.
      const cam0 = run(p, [{ op: 'removeClip', clipId: 'cam1' }]);
      near(onScreen(cam0, 't2', t)!.y, flat(before, 't2', t).y);
    }
  });

  it('IA: valida o pedido e descreve a etapa', () => {
    const p = scene();
    expect(fails(p, [{ op: 'cameraPass', clipId: 'nada' }])).toMatch(/não existe/);
    expect(fails(p, [{ op: 'cameraPass', at: 10, duration: 2 }])).toMatch(/Nenhuma camada/);
    expect(fails(p, [{ op: 'cameraPass', clipId: 't0', duration: 0.1 }])).toMatch(/duration/);
    expect(validateOp(p, { op: 'cameraPass', clipId: 't0', x: -80, y: 20 })).toEqual([]);
    expect(describeOp({ op: 'cameraPass', clipId: 't0' })).toBe('Câmera atravessando');
    expect(touchedClipIds([{ op: 'cameraPass', id: 'cam9' }])).toContain('cam9');
    // Vira operações comuns (dá para desfazer de uma vez e mexer nos pontos depois).
    const r = applyOps(p, [{ op: 'cameraPass', clipId: 't0', id: 'cam1' }]);
    expect(r.applied.every((o) => ['updateClip', 'setProperty', 'setKeyframe', 'addClip'].includes(o.op))).toBe(true);
  });
});
