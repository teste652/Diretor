import { describe, expect, it } from 'vitest';
import { type Project, type ShapeClip, createProject } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { editorPropsForKind, flatTurn } from '../src/core/properties';
import { hitTest, layoutText, renderFrame, unturn } from '../src/core/render';
import { cameraAt, projectedQuad, worldMatrix } from '../src/core/scene3d';
import { clip, fails, run } from './fixtures';

const W = 1280;
const H = 720;

/** Projeto 1280×720 com o título t1 [0, 10), a legenda c1 [0, 10) e a forma s1 [0, 10) de 400×40 no meio. */
function scene(): Project {
  return applyOps(createProject(), [
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'OI', start: 0, duration: 10 } },
    { op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'legenda', start: 0, duration: 10 } },
    { op: 'addClip', clip: { kind: 'shape', id: 's1', start: 0, duration: 10, shape: { type: 'rect', width: 400, height: 40, color: '#ff0000', radius: 0 } } },
  ]).project;
}

/** Contexto de mentira: guarda as chamadas e os valores postos (sombra, por exemplo). */
function fakeCtx() {
  const calls: { name: string; args: unknown[] }[] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 10 });
      return (...args: unknown[]) => calls.push({ name: prop, args });
    },
    set(target, prop: string, value) {
      target[prop] = value;
      calls.push({ name: `=${prop}`, args: [value] });
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('giro na tela (camada plana)', () => {
  it('o Giro fica nas Propriedades da tela Editar, logo depois do Tamanho; a legenda não gira', () => {
    expect(editorPropsForKind('title').map((d) => d.name)).toEqual(['x', 'y', 'scale', 'rotZ', 'opacity']);
    expect(editorPropsForKind('shape').map((d) => d.name)).toEqual(['x', 'y', 'scale', 'rotZ', 'opacity']);
    expect(editorPropsForKind('caption').map((d) => d.name)).not.toContain('rotZ');
  });

  it('girar não pede o 3D (o Giro X e Y continuam pedindo)', () => {
    const p = run(scene(), [{ op: 'setProperty', clipId: 't1', prop: 'rotZ', value: -8 }]);
    expect(flatTurn(clip(p, 't1'), 1)).toBe(-8);
    const anim = run(scene(), [
      { op: 'setKeyframe', clipId: 's1', prop: 'rotZ', t: 0, v: 0 },
      { op: 'setKeyframe', clipId: 's1', prop: 'rotZ', t: 2, v: 90, ease: 'linear' },
    ]);
    near(flatTurn(clip(anim, 's1'), 1), 45);
    expect(fails(scene(), [{ op: 'setProperty', clipId: 't1', prop: 'rotY', value: 30 }])).toMatch(/3D da camada ligado/);
    expect(fails(scene(), [{ op: 'setProperty', clipId: 'c1', prop: 'rotZ', value: 10 }])).toMatch(/não existe para caption/);
  });

  it('a forma girada é desenhada girando em volta do meio dela', () => {
    const p = run(scene(), [{ op: 'setProperty', clipId: 's1', prop: 'rotZ', value: 90 }]);
    const { ctx, calls } = fakeCtx();
    renderFrame(ctx, p, 1, { getVideoFrame: () => null });
    const i = calls.findIndex((c) => c.name === 'rotate');
    expect(i).toBeGreaterThan(0);
    near(calls[i].args[0] as number, Math.PI / 2);
    expect(calls[i - 1]).toEqual({ name: 'translate', args: [W / 2, H / 2] });
    expect(calls[i + 1]).toEqual({ name: 'translate', args: [-W / 2, -H / 2] });
    // Sem giro, nenhuma conta a mais.
    const flat = fakeCtx();
    renderFrame(flat.ctx, scene(), 1, { getVideoFrame: () => null });
    expect(flat.calls.some((c) => c.name === 'rotate')).toBe(false);
  });

  it('o texto girado: a sombra gira junto, como na prévia tocando e no 3D', () => {
    const p = run(scene(), [
      { op: 'removeClip', clipId: 'c1' },
      { op: 'removeClip', clipId: 's1' },
      { op: 'updateClip', clipId: 't1', set: { style: { shadow: true } } },
      { op: 'setProperty', clipId: 't1', prop: 'rotZ', value: 90 },
    ]);
    expect(layoutText(fakeCtx().ctx, p, clip(p, 't1') as never, 1).turn).toBe(90);
    const { ctx, calls } = fakeCtx();
    renderFrame(ctx, p, 1, { getVideoFrame: () => null });
    near(calls.find((c) => c.name === 'rotate')!.args[0] as number, Math.PI / 2);
    const fs = (clip(p, 't1') as { style: { fontSize: number } }).style.fontSize;
    // Girado 90° no sentido horário, a sombra que caía para baixo cai para a esquerda.
    near(calls.find((c) => c.name === '=shadowOffsetX' && c.args[0] !== 0)!.args[0] as number, -fs * 0.04);
    near(calls.find((c) => c.name === '=shadowOffsetY' && Math.abs(c.args[0] as number) > 1e-9)?.args[0] as number ?? 0, 0, 1e-9);
  });

  it('clicar na prévia acha a camada girada onde ela aparece', () => {
    const p = run(scene(), [
      { op: 'removeClip', clipId: 't1' },
      { op: 'removeClip', clipId: 'c1' },
    ]);
    const { ctx } = fakeCtx();
    const at = (q: Project, x: number, y: number) => hitTest(ctx, q, 1, x, y, () => null)?.id ?? null;
    // Deitada (400×40): a ponta da direita é dela, 150 px abaixo do meio não.
    expect(at(p, W / 2 + 150, H / 2)).toBe('s1');
    expect(at(p, W / 2, H / 2 + 150)).toBeNull();
    // Em pé (90°): o contrário.
    const up = run(p, [{ op: 'setProperty', clipId: 's1', prop: 'rotZ', value: 90 }]);
    expect(at(up, W / 2 + 150, H / 2)).toBeNull();
    expect(at(up, W / 2, H / 2 + 150)).toBe('s1');
  });

  it('desfazer o giro de um ponto (o espaço de dentro da camada)', () => {
    const q = unturn(110, 0, 100, 0, 90);
    near(q.x, 100);
    near(q.y, -10);
    expect(unturn(5, 6, 0, 0, 0)).toEqual({ x: 5, y: 6 });
  });

  it('ligar o 3D não muda o giro na tela: o Giro Z do 3D gira para o mesmo lado', () => {
    const p = run(scene(), [
      { op: 'setProperty', clipId: 's1', prop: 'rotZ', value: 90 },
      { op: 'updateClip', clipId: 's1', set: { threeD: true } },
    ]);
    const s = clip(p, 's1') as ShapeClip;
    const q = projectedQuad(cameraAt(p, 1), W, H, worldMatrix(p, s, 1), 400, 40)!;
    // O canto de cima à esquerda da forma (−200, +20 no 3D) gira 90° no horário: vai para a direita e para cima do meio.
    near(q[0].x, W / 2 + 20, 1e-3);
    near(q[0].y, H / 2 - 200, 1e-3);
    // Na tela plana, o mesmo canto (x − 200, y − 20) girado 90° no horário em volta do meio cai no mesmo lugar.
    const a = Math.PI / 2;
    near(W / 2 + -200 * Math.cos(a) - -20 * Math.sin(a), W / 2 + 20, 1e-9);
    near(H / 2 + -200 * Math.sin(a) + -20 * Math.cos(a), H / 2 - 200, 1e-9);
  });
});
