import { describe, expect, it } from 'vitest';
import { type Project, createProject, parseProject } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { defaultProps, editorPropsForKind, propDef } from '../src/core/properties';
import { hitTest, layoutText } from '../src/core/render';
import { clip, run } from './fixtures';

/** Contexto de mentira: cada letra mede 10 px. */
const ctx = new Proxy({} as Record<string, unknown>, {
  get(target, prop: string) {
    if (prop in target) return target[prop];
    if (prop === 'measureText') return (s: string) => ({ width: s.length * 10 });
    return () => undefined;
  },
  set(target, prop: string, value) {
    target[prop] = value;
    return true;
  },
}) as unknown as CanvasRenderingContext2D;

/** Projeto 1280×720 com a legenda c1 [0, 10). */
function scene(): Project {
  return applyOps(createProject(), [{ op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'legenda', start: 0, duration: 10 } }]).project;
}

describe('Tamanho de qualquer camada (legenda também), com keyframes', () => {
  it('o Tamanho é a mesma propriedade (scale) do vídeo, imagem, título, forma e legenda, e aparece nas Propriedades', () => {
    expect(propDef('scale')!.label).toBe('Tamanho');
    for (const kind of ['video', 'image', 'title', 'shape', 'caption'] as const) expect(editorPropsForKind(kind).map((d) => d.name)).toContain('scale');
    // Efeito, som e câmera não têm tamanho (a câmera tem o zoom da lente, no Motion 3D).
    for (const kind of ['effect', 'audio', 'camera'] as const) expect(editorPropsForKind(kind).map((d) => d.name)).not.toContain('scale');
  });

  it('a legenda cresce em volta do meio dela e o tamanho anima com keyframes', () => {
    const p0 = scene();
    const L0 = layoutText(ctx, p0, clip(p0, 'c1') as never, 1);
    expect(L0.scale).toBe(1);
    const p1 = run(p0, [
      { op: 'setKeyframe', clipId: 'c1', prop: 'scale', t: 0, v: 1, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'c1', prop: 'scale', t: 2, v: 2 },
    ]);
    const mid = layoutText(ctx, p1, clip(p1, 'c1') as never, 1);
    const end = layoutText(ctx, p1, clip(p1, 'c1') as never, 5);
    expect(mid.scale).toBeCloseTo(1.5, 9);
    expect(end.scale).toBe(2);
    // O meio não sai do lugar: só cresce.
    expect([end.cx, end.cy]).toEqual([L0.cx, L0.cy]);
    // Clicar um pouco fora do texto pequeno, mas dentro do grande, escolhe a legenda grande.
    const x = L0.cx + (L0.width / 2) * 1.6;
    expect(hitTest(ctx, p0, 5, x, L0.cy, () => null)).toBeNull();
    expect(hitTest(ctx, p1, 5, x, L0.cy, () => null)?.id).toBe('c1');
  });

  it('a legenda só guarda o Tamanho quando ele muda: a antiga abre igual, e o tamanho mudado volta ao abrir de novo', () => {
    expect(Object.keys(defaultProps('caption')).sort()).toEqual(['opacity', 'y']);
    const p0 = scene();
    expect(Object.keys(clip(p0, 'c1').props).sort()).toEqual(['opacity', 'y']);
    expect(Object.keys(clip(parseProject(JSON.parse(JSON.stringify(p0))), 'c1').props).sort()).toEqual(['opacity', 'y']);
    const p1 = run(p0, [
      { op: 'setKeyframe', clipId: 'c1', prop: 'scale', t: 0, v: 0.5 },
      { op: 'setKeyframe', clipId: 'c1', prop: 'scale', t: 1, v: 1.25 },
    ]);
    const back = clip(parseProject(JSON.parse(JSON.stringify(p1))), 'c1');
    expect(back.props.scale.keyframes.map((k) => [k.t, k.v])).toEqual([
      [0, 0.5],
      [1, 1.25],
    ]);
    const fixed = run(p0, [{ op: 'setProperty', clipId: 'c1', prop: 'scale', value: 1.8 }]);
    expect(clip(parseProject(JSON.parse(JSON.stringify(fixed))), 'c1').props.scale.value).toBe(1.8);
  });
});
