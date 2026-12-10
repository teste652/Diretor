import { describe, expect, it } from 'vitest';
import { type Clip, type Curve } from '../src/core/model';
import { ANIMATION_PRESETS, presetsFor } from '../src/core/operations';
import { bezier, evalProp } from '../src/core/properties';
import { base, clip, fails, run } from './fixtures';

const at = (c: Clip, prop: string, t: number) => evalProp(c.props[prop], t, prop === 'scale' || prop === 'opacity' ? 1 : 0);
const sample = (c: Clip, prop: string, a: number, b: number, n = 300) => Array.from({ length: n + 1 }, (_, i) => at(c, prop, a + ((b - a) * i) / n));

describe('animações prontas da galeria', () => {
  it('pelas bordas: entram e saem de fora do quadro, voltando ao lugar', () => {
    const p0 = base();
    const W = p0.settings.width;
    const H = p0.settings.height;
    const p = run(p0, [
      { op: 'setProperty', clipId: 't1', prop: 'x', value: 40 },
      { op: 'animate', clipId: 't1', preset: 'enterLeft' },
      { op: 'animate', clipId: 't1', preset: 'exitRight' },
    ]);
    const c = clip(p, 't1');
    expect(at(c, 'x', 0)).toBe(40 - W);
    expect(at(c, 'x', 0.7)).toBe(40);
    expect(at(c, 'x', c.duration - 0.6)).toBe(40);
    near(at(c, 'x', c.duration), 40 + W);
    // Sair pela direita recua um pouco antes (backIn).
    expect(Math.min(...sample(c, 'x', c.duration - 0.6, c.duration))).toBeLessThan(40);
    const drop = clip(run(p0, [{ op: 'animate', clipId: 't1', preset: 'dropIn' }]), 't1');
    expect(at(drop, 'y', 0)).toBe(-H);
    expect(drop.props.y.keyframes[0].ease).toBe('bounce');
    const rise = clip(run(p0, [{ op: 'animate', clipId: 't1', preset: 'riseIn' }]), 't1');
    expect(at(rise, 'y', 0)).toBe(H);
    expect(Math.min(...sample(rise, 'y', 0, 0.7))).toBeLessThan(0);
  });

  it('trocar a entrada tira a anterior (o mesmo grupo), e saltar nunca passa da opacidade 1', () => {
    const p = run(base(), [
      { op: 'animate', clipId: 't1', preset: 'enterLeft' },
      { op: 'animate', clipId: 't1', preset: 'springIn' },
    ]);
    const c = clip(p, 't1');
    expect(c.props.x.keyframes).toHaveLength(0);
    expect(Math.max(...sample(c, 'opacity', 0, 0.8))).toBeLessThanOrEqual(1);
    expect(Math.max(...sample(c, 'scale', 0, 0.8))).toBeGreaterThan(1.05);
    const z = clip(run(base(), [{ op: 'animate', clipId: 't1', preset: 'zoomIn' }]), 't1');
    expect(at(z, 'scale', 0)).toBeCloseTo(1.8);
    expect(at(z, 'opacity', 0)).toBe(0);
  });

  it('atravessar vai de um lado ao outro no trecho todo e passa pelo meio na metade', () => {
    const p0 = base();
    const W = p0.settings.width;
    const c = clip(run(p0, [{ op: 'animate', clipId: 't1', preset: 'crossRight' }]), 't1');
    expect(at(c, 'x', 0)).toBe(-W);
    near(at(c, 'x', c.duration), W);
    near(at(c, 'x', c.duration / 2), 0, 1e-6);
    const l = clip(run(p0, [{ op: 'animate', clipId: 't1', preset: 'crossLeft' }]), 't1');
    expect(at(l, 'x', 0)).toBe(W);
  });

  it('pulsar, flutuar e Ken Burns ficam entre a entrada e a saída; tremer e batida começam onde pedir', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 't1', set: { duration: 3 } },
      { op: 'animate', clipId: 't1', preset: 'fadeIn', duration: 0.5 },
      { op: 'animate', clipId: 't1', preset: 'fadeOut', duration: 0.5 },
      { op: 'animate', clipId: 't1', preset: 'pulse' },
      { op: 'animate', clipId: 't1', preset: 'float' },
    ]);
    const c = clip(p, 't1');
    const pulse = c.props.scale.keyframes.filter((k) => k.group === 'pulse');
    expect(pulse[0].t).toBeCloseTo(0.5);
    expect(pulse.at(-1)!.t).toBeCloseTo(2.5);
    expect(Math.max(...pulse.map((k) => k.v))).toBeCloseTo(1.07);
    expect(pulse.at(-1)!.v).toBe(1);
    const float = c.props.y.keyframes.filter((k) => k.group === 'float');
    expect(Math.min(...float.map((k) => k.v))).toBe(-10);
    expect(Math.max(...float.map((k) => k.v))).toBe(10);
    const shake = clip(run(base(), [{ op: 'animate', clipId: 't1', preset: 'shake', start: 1 }]), 't1');
    expect(shake.props.x.keyframes).toHaveLength(9);
    expect(shake.props.x.keyframes[0].t).toBe(1);
    expect(shake.props.x.keyframes.at(-1)!.t).toBe(1.5);
    expect(shake.props.x.keyframes.at(-1)!.v).toBe(0);
    const punch = clip(run(base(), [{ op: 'animate', clipId: 't1', preset: 'punch' }]), 't1');
    expect(Math.max(...punch.props.scale.keyframes.map((k) => k.v))).toBeCloseTo(1.18);
    expect(punch.props.scale.keyframes.at(-1)!.t).toBeCloseTo(0.35);
    const kb = clip(run(base(), [{ op: 'animate', clipId: 'v1', preset: 'kenBurns' }]), 'v1');
    expect(at(kb, 'scale', kb.duration)).toBeCloseTo(1.2);
    expect(at(kb, 'x', kb.duration)).toBeLessThan(0);
  });

  it('num clipe longo, pulsar não passa de 60 ciclos', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 'v1', set: { duration: 6 } },
      { op: 'animate', clipId: 'v1', preset: 'pulse', duration: 6 },
    ]);
    expect(clip(p, 'v1').props.scale.keyframes.length).toBeLessThanOrEqual(121);
    const long = run(base(), [{ op: 'addClip', clip: { kind: 'title', id: 'big', text: 'x', start: 0, duration: 120 } }, { op: 'animate', clipId: 'big', preset: 'pulse' }]);
    expect(clip(long, 'big').props.scale.keyframes.length).toBe(121);
    const floats = run(base(), [{ op: 'addClip', clip: { kind: 'title', id: 'big', text: 'x', start: 0, duration: 400 } }, { op: 'animate', clipId: 'big', preset: 'float' }]);
    expect(clip(floats, 'big').props.y.keyframes.length).toBe(241);
  });

  it('cada clipe vê só as que servem para ele', () => {
    const p = base();
    expect(presetsFor(clip(p, 'c1')).map((x) => x.name)).toEqual(['fadeIn', 'fadeOut']);
    const titles = presetsFor(clip(p, 't1')).map((x) => x.name);
    for (const n of ['enterLeft', 'crossRight', 'pulse', 'shake', 'kenBurns']) expect(titles).toContain(n);
    expect(titles).not.toContain('spinIn');
    expect(ANIMATION_PRESETS.filter((x) => !x.needs).every((x) => !!x.label)).toBe(true);
    expect(fails(p, [{ op: 'animate', clipId: 'c1', preset: 'enterLeft' }])).toContain('Legendas');
    expect(fails(p, [{ op: 'animate', clipId: 't1', preset: 'zigzag' as never }])).toContain('crossRight');
  });

  it('uma curva pedida prevalece no começo de cada trecho da animação pronta', () => {
    const p = base();
    const mild = clip(run(p, [{ op: 'animate', clipId: 't1', preset: 'enterLeft', duration: 1, ease: 'easeInOut' }]), 't1');
    expect(mild.props.x.keyframes.map((k) => k.ease)).toEqual(['easeInOut', 'linear']);
    expect(at(mild, 'x', 0.25)).toBeLessThan(-p.settings.width * 0.75);
    expect(at(mild, 'x', 0.75)).toBeGreaterThan(-p.settings.width * 0.25);

    const punch = (easing: 'hold' | undefined) => clip(run(p, [{ op: 'animate', clipId: 't1', preset: 'punch', ease: easing }]), 't1');
    expect(punch(undefined).props.scale.keyframes.map((k) => k.ease)).toEqual(['easeOut', 'easeInOut', 'linear']);
    const held = punch('hold');
    expect(held.props.scale.keyframes.map((k) => k.ease)).toEqual(['hold', 'hold', 'linear']);
    expect(at(held, 'scale', 0.1)).toBe(1);
    expect(at(held, 'scale', 0.2)).toBeCloseTo(1.18);
  });

  it('uma Bézier pedida vira curva editável e preserva o grupo vizinho que começa no mesmo instante', () => {
    const curve: Curve = [0.6, 0, 0.4, 1];
    const p = run(base(), [
      { op: 'animate', clipId: 't1', preset: 'exitRight', start: 1, duration: 1, ease: 'easeIn' },
      { op: 'animate', clipId: 't1', preset: 'enterLeft', duration: 1, curve },
    ]);
    const c = clip(p, 't1');
    expect(c.props.x.keyframes.filter((k) => k.group === 'entrada')).toEqual([
      expect.objectContaining({ t: 0, ease: 'custom', curve }),
      expect.objectContaining({ t: 1, ease: 'linear' }),
    ]);
    expect(c.props.x.keyframes.find((k) => k.group === 'saida' && k.t === 1)?.ease).toBe('easeIn');
    near(at(c, 'x', 0.25), p.settings.width * (bezier(curve, 0.25) - 1));
    near(at(c, 'x', 1), 0);
    expect(fails(base(), [{ op: 'animate', clipId: 't1', preset: 'enterLeft', curve: [-1, 0, 0.4, 1] }])).toContain('x1 e x2 entre 0 e 1');
    expect(fails(base(), [{ op: 'animate', clipId: 't1', preset: 'enterLeft', curve, ease: 'linear' }])).toContain("ease 'custom'");
  });
});

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);
