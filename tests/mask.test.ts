import { describe, expect, it } from 'vitest';
import { type Clip, parseProject } from '../src/core/model';
import { fillMaskAlpha, type MaskGeom, maskAlpha, maskAt, maskCoverage, maskDistance, maskImageSize, MASK_TEMPLATES } from '../src/core/mask';
import { maskPresetsFor, presetsFor } from '../src/core/operations';
import { evalProp, propDef } from '../src/core/properties';
import { rangeKey } from '../src/core/renderCache';
import { base, clip, fails, run } from './fixtures';

const geom = (g: Partial<MaskGeom> = {}): MaskGeom => ({ shape: 'rect', invert: false, cx: 0, cy: 0, w: 0.5, h: 0.5, radius: 0, feather: 0, ...g });
const at = (c: Clip, prop: string, t: number) => evalProp(c.props[prop], t, propDef(prop)?.default ?? 0);

describe('máscara: a forma', () => {
  it('retângulo: dentro 1, fora 0, a borda no meio', () => {
    const g = geom();
    // Plano 200×100: a máscara vai de x 50 a 150 e de y 25 a 75.
    expect(maskCoverage(g, 100, 50, 200, 100)).toBe(1);
    expect(maskCoverage(g, 10, 50, 200, 100)).toBe(0);
    expect(maskCoverage(g, 100, 90, 200, 100)).toBe(0);
    expect(maskCoverage(g, 50, 50, 200, 100)).toBeCloseTo(0.5, 5);
    expect(maskDistance(g, 100, 50, 200, 100)).toBe(-25);
    expect(maskDistance(g, 160, 50, 200, 100)).toBe(10);
  });

  it('cantos arredondados tiram o canto; a elipse vale nos eixos', () => {
    const sq = geom({ w: 0.5, h: 1 });
    // Plano 100×50: máscara 50×50 no meio (x 25 a 75), cantos de 50% = um círculo.
    const round = { ...sq, radius: 0.5 };
    expect(maskCoverage(sq, 27, 2, 100, 50)).toBe(1);
    expect(maskCoverage(round, 27, 2, 100, 50)).toBe(0);
    expect(maskCoverage(round, 50, 25, 100, 50)).toBe(1);
    const el = { ...sq, shape: 'ellipse' as const };
    expect(maskDistance(el, 50, 25, 100, 50)).toBe(-25);
    expect(maskDistance(el, 85, 25, 100, 50)).toBeCloseTo(10, 5);
    expect(maskCoverage(el, 27, 2, 100, 50)).toBe(0);
    expect(maskCoverage(el, 50, 3, 100, 50)).toBe(1);
  });

  it('borda suave: uma rampa da largura pedida, centrada na borda; inverter troca dentro e fora', () => {
    const g = geom({ feather: 20 });
    // A borda esquerda fica em x = 50 (plano 200×100).
    expect(maskCoverage(g, 39, 50, 200, 100)).toBe(0);
    expect(maskCoverage(g, 61, 50, 200, 100)).toBe(1);
    const a = maskCoverage(g, 45, 50, 200, 100);
    const b = maskCoverage(g, 55, 50, 200, 100);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(0.5);
    expect(a + b).toBeCloseTo(1, 5);
    const inv = { ...g, invert: true };
    expect(maskAlpha(inv, 100, 50, 200, 100)).toBe(0);
    expect(maskAlpha(inv, 5, 5, 200, 100)).toBe(1);
    expect(maskCoverage(geom({ w: 0 }), 100, 50, 200, 100)).toBe(0);
  });

  it('a imagem da máscara cobre a área certa e fica do tamanho da camada', () => {
    const w = 200;
    const h = 100;
    const data = new Uint8ClampedArray(w * h * 4);
    fillMaskAlpha(data, w, h, geom({ cx: 0.25, w: 0.3, h: 0.4 }), w, h);
    let sum = 0;
    for (let i = 3; i < data.length; i += 4) sum += data[i] / 255;
    // 60 × 40 = 2400 pixels.
    expect(Math.abs(sum - 2400)).toBeLessThan(30);
    // O centro da máscara fica em x = 150.
    expect(data[(50 * w + 150) * 4 + 3]).toBe(255);
    expect(data[(50 * w + 50) * 4 + 3]).toBe(0);
    expect(maskImageSize(1280, 720, 0.5)).toEqual({ w: 640, h: 360 });
    expect(maskImageSize(8000, 100, 1).w).toBe(2048);
  });
});

describe('máscara: operações', () => {
  it('setMask com um modelo põe a forma e os números; o círculo é redondo no vídeo 16:9', () => {
    const p = run(base(), [{ op: 'setMask', clipId: 'v1', template: 'circle' }]);
    const c = clip(p, 'v1') as Clip & { mask?: { shape: string } };
    expect(c.mask).toEqual({ shape: 'ellipse' });
    const g = maskAt(c, 1)!;
    // Na tela, largura e altura iguais (frações × 1280 e × 720).
    expect(g.w * 1280).toBeCloseTo(g.h * 720, 0);
    expect(g.feather).toBe(0);
    // Ida e volta pelo arquivo.
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(clip(back, 'v1')).toEqual(c);
  });

  it('setMask muda só o que veio; inverter; tirar leva os números junto', () => {
    let p = run(base(), [{ op: 'setMask', clipId: 't1', shape: 'rect', set: { maskW: 40, maskRadius: 20 } }]);
    let c = clip(p, 't1');
    expect(maskAt(c, 0)).toMatchObject({ shape: 'rect', w: 0.4, h: 0.6, radius: 0.2 });
    p = run(p, [{ op: 'setMask', clipId: 't1', invert: true, set: { maskX: -10 } }]);
    c = clip(p, 't1');
    expect(maskAt(c, 0)).toMatchObject({ invert: true, w: 0.4, cx: -0.1 });
    p = run(p, [
      { op: 'setKeyframe', clipId: 't1', prop: 'maskX', t: 0, v: -50 },
      { op: 'setKeyframe', clipId: 't1', prop: 'maskX', t: 1, v: 0 },
    ]);
    // Um valor fixo pelo setMask tira os pontos daquele número.
    p = run(p, [{ op: 'setMask', clipId: 't1', set: { maskX: 5 } }]);
    expect(clip(p, 't1').props.maskX).toEqual({ value: 5, keyframes: [] });
    p = run(p, [{ op: 'setMask', clipId: 't1', remove: true }]);
    c = clip(p, 't1');
    expect((c as { mask?: unknown }).mask).toBeUndefined();
    expect(Object.keys(c.props).filter((k) => k.startsWith('mask'))).toEqual([]);
  });

  it('recusa o que não vale', () => {
    expect(fails(base(), [{ op: 'setMask', clipId: 'c1', shape: 'rect' }])).toMatch(/legenda/);
    expect(fails(base(), [{ op: 'setMask', clipId: 'v1', template: 'estrela' }])).toMatch(/template/);
    expect(fails(base(), [{ op: 'setMask', clipId: 'v1', set: { maskW: 900 } }])).toMatch(/maskW vai de 0 a 400/);
    expect(fails(base(), [{ op: 'setMask', clipId: 'v1', remove: true }])).toMatch(/não tem máscara/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 'v1', set: { mask: { shape: 'star' } as never } }])).toMatch(/mask.shape/);
    expect(fails(base(), [{ op: 'animate', clipId: 'v1', preset: 'maskRevealRight' }])).toMatch(/ponha antes uma máscara/);
  });

  it('dividir o clipe leva a máscara e a animação dela para os dois lados', () => {
    const p = run(base(), [
      { op: 'setMask', clipId: 'v1', shape: 'rect' },
      { op: 'setKeyframe', clipId: 'v1', prop: 'maskX', t: 0, v: -40 },
      { op: 'setKeyframe', clipId: 'v1', prop: 'maskX', t: 4, v: 40 },
      { op: 'splitClip', clipId: 'v1', at: 2, newId: 'v1b' },
    ]);
    const a = clip(p, 'v1');
    const b = clip(p, 'v1b');
    expect((b as { mask?: unknown }).mask).toEqual({ shape: 'rect' });
    expect(maskAt(a, 1.999)!.cx).toBeCloseTo(0, 2);
    expect(maskAt(b, 2)!.cx).toBeCloseTo(0, 5);
    expect(maskAt(b, 4)!.cx).toBeCloseTo(0.4, 5);
  });

  it('as animações da máscara abrem do repouso dela, com uma borda parada', () => {
    const p0 = run(base(), [{ op: 'setMask', clipId: 'v1', shape: 'rect', set: { maskX: 10, maskW: 50 } }]);
    const p = run(p0, [
      { op: 'animate', clipId: 'v1', preset: 'maskRevealRight' },
      { op: 'animate', clipId: 'v1', preset: 'fadeIn' },
      { op: 'animate', clipId: 'v1', preset: 'maskClose' },
    ]);
    const c = clip(p, 'v1');
    // A borda esquerda fica em 10 − 25 = −15 o tempo todo; no fim da entrada, a máscara é a de repouso.
    for (const t of [0, 0.2, 0.4, 0.6, 0.8]) expect(at(c, 'maskX', t) - at(c, 'maskW', t) / 2).toBeCloseTo(-15, 5);
    expect(at(c, 'maskW', 0)).toBe(0);
    expect(at(c, 'maskW', 0.8)).toBe(50);
    // O Aparecer continua (grupos diferentes).
    expect(at(c, 'opacity', 0)).toBe(0);
    // Fechar no meio: o tamanho vai a zero no fim.
    expect(at(c, 'maskW', c.duration)).toBe(0);
    expect(at(c, 'maskH', c.duration)).toBe(0);
    expect(at(c, 'maskW', c.duration - 0.7)).toBe(50);
    expect(maskPresetsFor(c).map((x) => x.name)).toContain('maskOpen');
    expect(presetsFor(c).some((x) => x.needs === 'mask')).toBe(false);
    expect(maskPresetsFor(clip(base(), 'v1'))).toEqual([]);
  });

  it('a forma, o inverter e os números da máscara mudam a chave do trecho renderizado', () => {
    const p0 = base();
    const p1 = run(p0, [{ op: 'setMask', clipId: 'v1', shape: 'rect' }]);
    const p2 = run(p1, [{ op: 'setMask', clipId: 'v1', invert: true }]);
    const p3 = run(p2, [{ op: 'setMask', clipId: 'v1', set: { maskFeather: 12 } }]);
    const keys = [p0, p1, p2, p3].map((p) => rangeKey(p, 0, 2));
    expect(new Set(keys).size).toBe(4);
  });

  it('cada modelo da galeria é válido para qualquer camada', () => {
    for (const tpl of MASK_TEMPLATES) {
      for (const id of ['v1', 't1']) {
        const c = clip(run(base(), [{ op: 'setMask', clipId: id, template: tpl.id }]), id);
        const g = maskAt(c, 0)!;
        expect(g.shape).toBe(tpl.shape);
        expect(g.invert).toBe(tpl.invert === true);
        expect(g.w).toBeGreaterThan(0);
        expect(g.h).toBeGreaterThan(0);
      }
    }
  });
});
