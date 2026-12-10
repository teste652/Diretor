import { describe, expect, it } from 'vitest';
import { compactClip } from '../src/core/api';
import { type Easing, EASINGS, parseProject } from '../src/core/model';
import { CURVE_POINTS, bezier, ease, elastic, evalProp, handlesOf, keyframeSegment } from '../src/core/properties';
import { rangeSignature } from '../src/core/renderCache';
import { base, clip, fails, run } from './fixtures';

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);
const sample = (f: (x: number) => number, n = 200) => Array.from({ length: n + 1 }, (_, i) => f(i / n));

describe('curvas de keyframe', () => {
  it('mostra no último ponto a curva que o movimento realmente usa', () => {
    const p = run(base(), [
      { op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, ease: 'easeInOut', keyframeId: 'from' },
      { op: 'setKeyframe', clipId: 't1', prop: 'x', t: 2, v: 100, ease: 'linear', keyframeId: 'to' },
    ]);
    const ap = clip(p, 't1').props.x;
    const arrival = keyframeSegment(ap.keyframes, 'to');
    expect(arrival).toMatchObject({ from: { id: 'from', ease: 'easeInOut' }, to: { id: 'to' }, direction: 'incoming' });
    expect(evalProp(ap, 0.5, 0)).toBeLessThan(25);
    expect(keyframeSegment([ap.keyframes[1]], 'to')).toBeUndefined();
  });

  it('distingue a chegada e a saída de dois grupos no mesmo instante', () => {
    const keys = [
      { id: 'a0', t: 0, v: 0, ease: 'easeInOut', group: 'entrada' },
      { id: 'a1', t: 1, v: 10, ease: 'linear', group: 'entrada' },
      { id: 'b0', t: 1, v: 20, ease: 'bounce', group: 'saida' },
      { id: 'b1', t: 2, v: 30, ease: 'linear', group: 'saida' },
    ] as const;
    expect(keyframeSegment([...keys], 'a1')).toMatchObject({ from: { id: 'a0' }, to: { id: 'a1' }, direction: 'incoming' });
    expect(keyframeSegment([...keys], 'b0')).toMatchObject({ from: { id: 'b0' }, to: { id: 'b1' }, direction: 'outgoing' });
  });

  it('a Bézier é a do cubic-bezier do CSS', () => {
    // "ease" do CSS em 50% do tempo dá ~80,2% do caminho.
    near(bezier([0.25, 0.1, 0.25, 1], 0.5), 0.8024, 1e-3);
    // Alças sobre a diagonal: reta.
    for (const x of [0.1, 0.33, 0.5, 0.9]) near(bezier([0.25, 0.25, 0.75, 0.75], x), x, 1e-6);
    // Pontas exatas e simetria do S.
    expect(bezier([0.65, 0, 0.35, 1], 0)).toBe(0);
    expect(bezier([0.65, 0, 0.35, 1], 1)).toBe(1);
    near(bezier([0.65, 0, 0.35, 1], 0.5), 0.5, 1e-6);
    near(bezier([0.65, 0, 0.35, 1], 0.2) + bezier([0.65, 0, 0.35, 1], 0.8), 1, 1e-6);
    // Alça encostada na parede (x = 0 ou 1) também converge.
    near(bezier([0, 1, 1, 0], 0.5), 0.5, 1e-4);
  });

  it('cada curva da galeria sai do ponto e chega no seguinte; as que passam e recuam fazem isso', () => {
    for (const e of EASINGS.filter((x) => x !== 'hold' && x !== 'custom')) {
      expect(ease(e, 0)).toBe(0);
      near(ease(e, 1), 1, 1e-9);
      near(ease(e, 0.9999), 1, 5e-3);
    }
    const max = (e: Easing) => Math.max(...sample((x) => ease(e, x)));
    const min = (e: Easing) => Math.min(...sample((x) => ease(e, x)));
    expect(max('backOut')).toBeGreaterThan(1.05);
    expect(min('backOut')).toBeGreaterThanOrEqual(0);
    expect(min('backIn')).toBeLessThan(-0.05);
    expect(max('backIn')).toBeLessThanOrEqual(1 + 1e-9);
    expect(max('backInOut')).toBeGreaterThan(1.05);
    expect(min('backInOut')).toBeLessThan(-0.05);
    // Elástico passa mais que a mola e balança (cruza o 1 várias vezes).
    expect(max('elastic')).toBeGreaterThan(max('spring'));
    const v = sample(elastic, 400);
    let crosses = 0;
    for (let i = 1; i < v.length; i++) if ((v[i - 1] - 1) * (v[i] - 1) < 0) crosses++;
    expect(crosses).toBeGreaterThanOrEqual(4);
    // S forte: mais parado nas pontas e mais rápido no meio que o S suave.
    expect(ease('strongInOut', 0.2)).toBeLessThan(ease('easeInOut', 0.2));
    expect(ease('strongInOut', 0.6)).toBeGreaterThan(ease('easeInOut', 0.6));
  });

  it('as alças de partida das curvas de fórmula desenham quase a mesma curva', () => {
    for (const e of ['linear', 'easeIn', 'easeOut', 'easeInOut'] as Easing[]) {
      const diff = Math.max(...sample((x) => Math.abs(bezier(CURVE_POINTS[e]!, x) - ease(e, x))));
      expect(diff).toBeLessThan(0.03);
    }
    expect(handlesOf({ ease: 'spring' })).toEqual(CURVE_POINTS.easeInOut);
    expect(handlesOf({ ease: 'custom', curve: [0.1, 1.5, 0.3, 1] })).toEqual([0.1, 1.5, 0.3, 1]);
  });

  it('setKeyframe com curve: grava, anima pela curva, troca e recusa o que não serve', () => {
    const p = run(base(), [
      { op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, curve: [0.2, 1.6, 0.4, 1], keyframeId: 'a' },
      { op: 'setKeyframe', clipId: 't1', prop: 'x', t: 2, v: 100, ease: 'linear', keyframeId: 'b' },
    ]);
    const k = clip(p, 't1').props.x.keyframes[0];
    expect(k).toMatchObject({ id: 'a', ease: 'custom', curve: [0.2, 1.6, 0.4, 1] });
    near(evalProp(clip(p, 't1').props.x, 1, 0), 100 * bezier([0.2, 1.6, 0.4, 1], 0.5), 1e-9);
    // Passa do ponto no meio do trecho (y da alça acima de 1).
    expect(Math.max(...sample((x) => evalProp(clip(p, 't1').props.x, 2 * x, 0)))).toBeGreaterThan(100);
    // Mover o ponto sem mandar a curva guarda a curva; trocar para uma pronta tira a curva.
    const moved = run(p, [{ op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0.5, v: 0, ease: 'custom', keyframeId: 'a' }]);
    expect(clip(moved, 't1').props.x.keyframes[0]).toMatchObject({ ease: 'custom', curve: [0.2, 1.6, 0.4, 1], t: 0.5 });
    const ready = run(p, [{ op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, ease: 'backOut', keyframeId: 'a' }]);
    expect(clip(ready, 't1').props.x.keyframes[0].ease).toBe('backOut');
    expect(clip(ready, 't1').props.x.keyframes[0].curve).toBeUndefined();
    // Recusas.
    expect(fails(base(), [{ op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, ease: 'custom' }])).toContain('curve');
    expect(fails(base(), [{ op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, curve: [1.2, 0, 0.5, 1] }])).toContain('x1 e x2 entre 0 e 1');
    expect(fails(base(), [{ op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, curve: [0.2, 3, 0.5, 1] }])).toContain('y1 e y2 entre −1 e 2');
    expect(fails(base(), [{ op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, ease: 'linear', curve: [0.2, 1, 0.5, 1] }])).toContain("ease 'custom'");
    expect(fails(base(), [{ op: 'animate', clipId: 't1', preset: 'fadeIn', ease: 'custom' }])).toContain('animate');
    // As curvas prontas novas valem também nas animações prontas.
    const anim = run(base(), [{ op: 'animate', clipId: 't1', preset: 'slideUpIn', ease: 'backOut' }]);
    expect(clip(anim, 't1').props.y.keyframes[0].ease).toBe('backOut');
  });

  it('dividir no meio de um trecho com curva própria leva a curva para o pedaço da direita', () => {
    const p = run(base(), [
      { op: 'setKeyframe', clipId: 'v1', prop: 'x', t: 1, v: 0, curve: [0.1, 1.4, 0.5, 1], keyframeId: 'a' },
      { op: 'setKeyframe', clipId: 'v1', prop: 'x', t: 5, v: 200, ease: 'linear', keyframeId: 'b' },
      { op: 'splitClip', clipId: 'v1', at: 3, newId: 'v1b' },
    ]);
    const right = clip(p, 'v1b').props.x.keyframes;
    expect(right[0]).toMatchObject({ t: 0, ease: 'custom', curve: [0.1, 1.4, 0.5, 1] });
    expect(clip(p, 'v1').props.x.keyframes[0]).toMatchObject({ id: 'a', ease: 'custom', curve: [0.1, 1.4, 0.5, 1] });
  });

  it('salvar e abrir, o que o Claude vê e a chave do cache de render', () => {
    const p = run(base(), [
      { op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, curve: [0.2, 1.6, 0.4, 1], keyframeId: 'a' },
      { op: 'setKeyframe', clipId: 't1', prop: 'x', t: 2, v: 100, ease: 'elastic', keyframeId: 'b' },
    ]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(clip(back, 't1').props.x.keyframes.map((k) => [k.ease, k.curve])).toEqual([
      ['custom', [0.2, 1.6, 0.4, 1]],
      ['elastic', undefined],
    ]);
    // Curva estragada no arquivo vira o S suave; suavização desconhecida, linear.
    const bad = JSON.parse(JSON.stringify(p));
    bad.clips.find((c: { id: string }) => c.id === 't1').props.x.keyframes[0].curve = [2, 0, 0, 1];
    bad.clips.find((c: { id: string }) => c.id === 't1').props.x.keyframes[1].ease = 'zigzag';
    expect(clip(parseProject(bad), 't1').props.x.keyframes.map((k) => [k.ease, k.curve])).toEqual([
      ['easeInOut', undefined],
      ['linear', undefined],
    ]);
    expect((compactClip(clip(p, 't1'), true).props as Record<string, { kf: unknown[] }>).x.kf).toEqual([
      ['a', 0, 0, 'custom', null, [0.2, 1.6, 0.4, 1]],
      ['b', 2, 100, 'elastic', null],
    ]);
    const other = run(p, [{ op: 'setKeyframe', clipId: 't1', prop: 'x', t: 0, v: 0, curve: [0.2, 1.2, 0.4, 1], keyframeId: 'a' }]);
    expect(rangeSignature(other, 0, 3)).not.toBe(rangeSignature(p, 0, 3));
  });
});
