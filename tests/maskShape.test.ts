import { describe, expect, it } from 'vitest';
import { type Clip, parseProject } from '../src/core/model';
import { type ClipMask, maskAt, maskPathProp, pathPointsAt } from '../src/core/mask';
import { compactClip } from '../src/core/api';
import { evalShape, shapeMark } from '../src/core/properties';
import { rangeKey } from '../src/core/renderCache';
import { base, clip, fails, run } from './fixtures';

// Um triângulo que anda: o ponto da esquerda vai de −40 a −10 entre 0 s e 2 s.
const tri = [
  [-40, 20],
  [0, -30],
  [40, 20],
] as [number, number][];
const tri2 = [
  [-10, 20],
  [0, -30],
  [40, 20],
] as [number, number][];

const masked = () => run(base(), [{ op: 'setMask', clipId: 'v1', points: tri }]);
const pointsAt = (c: Clip, local: number) => pathPointsAt(c, 0, local)!.map((q) => [Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100]);

describe('forma animada da máscara por pontos', () => {
  it('setMaskShape em dois instantes: cada ponto anda entre os dois com a suavização do da esquerda', () => {
    const p = run(masked(), [
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: tri, ease: 'linear' },
      { op: 'setMaskShape', clipId: 'v1', t: 2, points: tri2 },
    ]);
    const c = clip(p, 'v1');
    const ap = c.props.maskPath;
    expect(ap.keyframes.map((k) => [k.t, k.pts])).toEqual([
      [0, tri],
      [2, tri2],
    ]);
    expect(ap.keyframes[0].v).toBe(shapeMark(tri));
    expect(pointsAt(c, 0)).toEqual(tri);
    expect(pointsAt(c, 1)).toEqual([[-25, 20], [0, -30], [40, 20]]);
    expect(pointsAt(c, 2)).toEqual(tri2);
    // Depois do último ponto, a forma dele; antes do primeiro, a do primeiro.
    expect(pointsAt(c, 2.5)).toEqual(tri2);
    // A imagem usa a forma do instante (a chave do recorte muda).
    expect(maskAt(c, 1)!.points![0].x).toBeCloseTo(-25, 5);
    expect(maskAt(c, 1)!.points![0].x).not.toBeCloseTo(maskAt(c, 0)!.points![0].x, 3);
    // Ida e volta pelo arquivo.
    expect(clip(parseProject(JSON.parse(JSON.stringify(p))), 'v1').props.maskPath).toEqual(ap);
  });

  it('a suavização do trecho vale para a forma (Segurar fica parado até o próximo)', () => {
    const p = run(masked(), [
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: tri, ease: 'hold' },
      { op: 'setMaskShape', clipId: 'v1', t: 2, points: tri2 },
    ]);
    expect(pointsAt(clip(p, 'v1'), 1.9)).toEqual(tri);
    const q = run(masked(), [
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: tri, ease: 'easeIn' },
      { op: 'setMaskShape', clipId: 'v1', t: 2, points: tri2 },
    ]);
    // Acelerar: na metade do tempo andou só 1/8 do caminho.
    expect(pointsAt(clip(q, 'v1'), 1)[0][0]).toBeCloseTo(-40 + 30 / 8, 2);
  });

  it('setKeyframe na forma: sem pts guarda a forma de agora; mover o ponto no tempo mantém a forma', () => {
    let p = run(masked(), [
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: tri, ease: 'linear' },
      { op: 'setMaskShape', clipId: 'v1', t: 2, points: tri2 },
      // O ◆ no meio: a forma interpolada de 1 s vira um ponto.
      { op: 'setKeyframe', clipId: 'v1', prop: 'maskPath', t: 1, v: 0 },
    ]);
    let c = clip(p, 'v1');
    expect(c.props.maskPath.keyframes.map((k) => [k.t, k.pts?.[0]])).toEqual([
      [0, [-40, 20]],
      [1, [-25, 20]],
      [2, [-10, 20]],
    ]);
    // Arrastar o losango de 2 s para 3 s (como a linha do tempo faz: setKeyframe com o id e o v dele).
    const k = c.props.maskPath.keyframes[2];
    p = run(p, [{ op: 'setKeyframe', clipId: 'v1', prop: 'maskPath', t: 3, v: k.v, keyframeId: k.id }]);
    c = clip(p, 'v1');
    expect(c.props.maskPath.keyframes[2]).toMatchObject({ t: 3, pts: tri2 });
    // pts com o mesmo número de pontos troca a forma daquele ponto.
    p = run(p, [{ op: 'setKeyframe', clipId: 'v1', prop: 'maskPath', t: 3, v: 0, keyframeId: k.id, pts: tri }]);
    expect(clip(p, 'v1').props.maskPath.keyframes[2].pts).toEqual(tri);
  });

  it('tirar o último ponto de animação deixa a forma parada nele; limpar, na do primeiro', () => {
    const p = run(masked(), [{ op: 'setMaskShape', clipId: 'v1', t: 1, points: tri2 }]);
    const k = clip(p, 'v1').props.maskPath.keyframes[0];
    const p2 = run(p, [{ op: 'removeKeyframe', clipId: 'v1', prop: 'maskPath', keyframeId: k.id }]);
    const c2 = clip(p2, 'v1') as Clip & { mask?: ClipMask };
    expect(c2.props.maskPath).toBeUndefined();
    expect(c2.mask?.points?.map((q) => [q.x, q.y])).toEqual(tri2);
    const p3 = run(p, [{ op: 'setMaskShape', clipId: 'v1', t: 2, points: tri }, { op: 'clearKeyframes', clipId: 'v1', prop: 'maskPath' }]);
    const c3 = clip(p3, 'v1') as Clip & { mask?: ClipMask };
    expect(c3.mask?.points?.map((q) => [q.x, q.y])).toEqual(tri2);
  });

  it('ponto novo e ponto apagado entram e saem em todos os pontos de animação', () => {
    let p = run(masked(), [
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: tri, ease: 'linear' },
      { op: 'setMaskShape', clipId: 'v1', t: 2, points: tri2 },
      // No meio do lado de baixo (do ponto 2 ao 0) da forma de 0 s.
      { op: 'addMaskPoint', clipId: 'v1', after: 2, x: 0, y: 25, t: 0 },
    ]);
    let c = clip(p, 'v1') as Clip & { mask?: ClipMask };
    expect(c.mask?.points).toHaveLength(4);
    // Em 0 s, exatamente onde clicou; em 2 s, na mesma fração do lado (metade).
    expect(c.props.maskPath.keyframes.map((k) => k.pts![3])).toEqual([
      [0, 25],
      [15, 20],
    ]);
    expect(pointsAt(c, 1)).toHaveLength(4);
    p = run(p, [{ op: 'removeMaskPoint', clipId: 'v1', point: 1 }]);
    c = clip(p, 'v1') as Clip & { mask?: ClipMask };
    expect(c.mask?.points).toHaveLength(3);
    expect(c.props.maskPath.keyframes.map((k) => k.pts)).toEqual([
      [
        [-40, 20],
        [40, 20],
        [0, 25],
      ],
      [
        [-10, 20],
        [40, 20],
        [15, 20],
      ],
    ]);
    // Sem animação, o ponto novo fica onde clicou.
    const q = run(masked(), [{ op: 'addMaskPoint', clipId: 'v1', after: 0, x: -30, y: -10, smooth: true }]);
    expect((clip(q, 'v1') as { mask?: ClipMask }).mask?.points?.[1]).toEqual({ x: -30, y: -10, smooth: true });
  });

  it('curva ou canto vale em todos os instantes; desenhar com outro número de pontos recomeça a forma', () => {
    const p = run(masked(), [
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: tri },
      { op: 'setMaskShape', clipId: 'v1', t: 2, points: [tri2[0], [0, -30, true], tri2[2]] },
    ]);
    let c = clip(p, 'v1') as Clip & { mask?: ClipMask };
    expect(c.mask?.points?.[1].smooth).toBe(true);
    expect(pathPointsAt(c, 0, 0)![1].smooth).toBe(true);
    // setMask com os mesmos 3 pontos (só o curva/canto): a animação fica.
    const p2 = run(p, [{ op: 'setMask', clipId: 'v1', points: tri }]);
    expect(clip(p2, 'v1').props.maskPath.keyframes).toHaveLength(2);
    // Com outro número de pontos, a forma recomeça (a animação antiga não serve mais).
    const p3 = run(p, [{ op: 'setMask', clipId: 'v1', points: [...tri, [0, 40]] }]);
    c = clip(p3, 'v1') as Clip & { mask?: ClipMask };
    expect(c.props.maskPath).toBeUndefined();
    expect(c.mask?.points).toHaveLength(4);
    // Virar retângulo também tira a animação da forma.
    expect(clip(run(p, [{ op: 'setMask', clipId: 'v1', shape: 'rect' }]), 'v1').props.maskPath).toBeUndefined();
  });

  it('setMaskShape sem máscara por pontos põe a máscara junto', () => {
    const p = run(base(), [{ op: 'setMaskShape', clipId: 'v1', t: 0.5, points: tri }]);
    const c = clip(p, 'v1') as Clip & { mask?: ClipMask };
    expect(c.mask?.shape).toBe('path');
    expect(maskAt(c, 0.5)).toMatchObject({ cx: 0, cy: 0, w: 1, h: 1 });
    expect(c.props.maskPath.keyframes).toHaveLength(1);
    // Uma 2ª máscara animada: mask2Path.
    const p2 = run(p, [{ op: 'setMaskShape', clipId: 'v1', index: 1, t: 0, points: tri2 }]);
    expect(maskPathProp(1)).toBe('mask2Path');
    expect(clip(p2, 'v1').props.mask2Path.keyframes[0].pts).toEqual(tri2);
  });

  it('dividir, aparar e apagar um trecho levam a forma do instante para as pontas', () => {
    const anim = run(masked(), [
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: tri, ease: 'linear' },
      { op: 'setMaskShape', clipId: 'v1', t: 4, points: tri2 },
    ]);
    // Dividir em 1 s (o vídeo v1 começa em 0): a direita começa com a forma de 1 s.
    const sp = run(anim, [{ op: 'splitClip', clipId: 'v1', at: 1, newId: 'v1b' }]);
    const left = clip(sp, 'v1');
    const right = clip(sp, 'v1b');
    expect(pointsAt(left, 1)[0][0]).toBeCloseTo(-32.5, 2);
    expect(pointsAt(right, 0)[0][0]).toBeCloseTo(-32.5, 2);
    expect(pointsAt(right, 3)[0][0]).toBeCloseTo(-10, 2);
    // Aparar o fim em 2 s: o último ponto vira a forma de 2 s.
    const tr = run(anim, [{ op: 'trimClip', clipId: 'v1', edge: 'end', delta: -(clip(anim, 'v1').duration - 2), ripple: false }]);
    expect(pointsAt(clip(tr, 'v1'), 2)[0][0]).toBeCloseTo(-25, 2);
    // A forma muda a chave do trecho renderizado.
    expect(rangeKey(anim, 0, 2)).not.toBe(rangeKey(masked(), 0, 2));
  });

  it('recusa o que não vale', () => {
    const m = masked();
    expect(fails(m, [{ op: 'setMaskShape', clipId: 'v1', t: 0, points: [...tri, [0, 0]] }])).toMatch(/tem 3 pontos; mande 3/);
    expect(fails(m, [{ op: 'setKeyframe', clipId: 'v1', prop: 'maskPath', t: 0, v: 0, pts: [[0, 0]] }])).toMatch(/mande 3/);
    expect(fails(m, [{ op: 'setProperty', clipId: 'v1', prop: 'maskPath', value: 1 }])).toMatch(/não é um número/);
    expect(fails(m, [{ op: 'setKeyframe', clipId: 'v1', prop: 'maskX', t: 0, v: 0, pts: tri }])).toMatch(/pts só vale/);
    expect(fails(base(), [{ op: 'setKeyframe', clipId: 'v1', prop: 'maskPath', t: 0, v: 0 }])).toMatch(/ponha antes/);
    expect(fails(m, [{ op: 'removeMaskPoint', clipId: 'v1', point: 0 }])).toMatch(/pelo menos 3/);
    expect(fails(m, [{ op: 'addMaskPoint', clipId: 'v1', after: 3, x: 0, y: 0 }])).toMatch(/after vai de 0 a 2/);
    expect(fails(m, [{ op: 'setMaskShape', clipId: 'v1', t: 99, points: tri }])).toMatch(/entre 0 e/);
    expect(fails(base(), [{ op: 'addMaskPoint', clipId: 'v1', after: 0, x: 0, y: 0 }])).toMatch(/não é por pontos/);
  });

  it('get_context mostra os pontos de cada instante da forma', () => {
    const p = run(masked(), [
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: tri },
      { op: 'setMaskShape', clipId: 'v1', t: 2, points: tri2 },
    ]);
    const json = JSON.stringify(compactClip(clip(p, 'v1'), true, p));
    expect(json).toContain('"maskPath":{"shapes":[');
    expect(json).toContain('"points":[[-10,20],[0,-30],[40,20]]');
  });

  it('evalShape: formas com números de pontos diferentes não se misturam', () => {
    const ap = {
      value: 0,
      keyframes: [
        { id: 'a', t: 0, v: 1, ease: 'linear' as const, pts: tri },
        { id: 'b', t: 1, v: 2, ease: 'linear' as const, pts: [...tri, [0, 0]] as [number, number][] },
      ],
    };
    expect(evalShape(ap, 0.5)).toEqual(tri);
  });
});
