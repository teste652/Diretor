import { describe, expect, it } from 'vitest';
import { type Clip, parseProject } from '../src/core/model';
import {
  type ClipMask,
  fillMaskAlpha,
  lumaToAlpha,
  type MaskGeom,
  maskAlpha,
  maskAt,
  maskCount,
  maskCoverage,
  maskDistance,
  maskImageSize,
  masksAt,
  maskSetAlpha,
  maskShowBox,
  MASK_TEMPLATES,
  matteSources,
  pointsForShape,
  softMaskScale,
} from '../src/core/mask';
import { drawItemsAt, turnedBox, visibleClipsAt } from '../src/core/render';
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

describe('máscara por pontos e várias máscaras', () => {
  const area = (data: Uint8ClampedArray, cut = false) => {
    let sum = 0;
    for (let i = 3; i < data.length; i += 4) sum += (cut ? 255 - data[i] : data[i]) / 255;
    return sum;
  };
  const pathGeom = (points: MaskGeom['points'], g: Partial<MaskGeom> = {}): MaskGeom => geom({ shape: 'path', w: 1, h: 1, points, ...g });

  it('um quadrilátero cobre a área dele (dentro 1, fora 0)', () => {
    // Plano 200×100, caixa = o plano inteiro: os pontos em % do plano, a partir do meio.
    const g = pathGeom([
      { x: -25, y: -25 },
      { x: 25, y: -25 },
      { x: 25, y: 25 },
      { x: -25, y: 25 },
    ]);
    expect(maskCoverage(g, 100, 50, 200, 100)).toBe(1);
    expect(maskCoverage(g, 10, 50, 200, 100)).toBe(0);
    expect(maskDistance(g, 100, 50, 200, 100)).toBeCloseTo(-25, 5);
    const data = new Uint8ClampedArray(200 * 100 * 4);
    fillMaskAlpha(data, 200, 100, g, 200, 100);
    // 100 × 50 = 5000 pixels.
    expect(Math.abs(area(data) - 5000)).toBeLessThan(40);
    // Um trapézio (a tela de uma TV vista de lado): a área é a média das bases vezes a altura.
    const tv = pathGeom([
      { x: -40, y: -30 },
      { x: 30, y: -20 },
      { x: 30, y: 20 },
      { x: -40, y: 30 },
    ]);
    fillMaskAlpha(data, 200, 100, tv, 200, 100);
    // Bases 60 e 40 (px), altura 140 px.
    expect(Math.abs(area(data) - ((60 + 40) / 2) * 140)).toBeLessThan(60);
  });

  it('pontos em curva fazem um círculo; cantos arredondados tiram os cantos', () => {
    const data = new Uint8ClampedArray(200 * 200 * 4);
    const circle = pathGeom(pointsForShape('ellipse').map((p) => ({ ...p, x: p.x * 0.8, y: p.y * 0.8 })));
    fillMaskAlpha(data, 200, 200, circle, 200, 200);
    // Raio de 80 px: π × 80² ≈ 20106.
    expect(Math.abs(area(data) - Math.PI * 80 * 80) / (Math.PI * 80 * 80)).toBeLessThan(0.02);
    const square = pathGeom(pointsForShape('rect'), { w: 0.5, h: 0.5 });
    const round = { ...square, radius: 0.5 };
    // Cantos de 50%: o quadrado vira um círculo (o canto sai, o meio fica).
    expect(maskCoverage(square, 52, 52, 200, 200)).toBe(1);
    expect(maskCoverage(round, 52, 52, 200, 200)).toBe(0);
    expect(maskCoverage(round, 100, 100, 200, 200)).toBe(1);
    fillMaskAlpha(data, 200, 200, round, 200, 200);
    expect(Math.abs(area(data) - Math.PI * 50 * 50) / (Math.PI * 50 * 50)).toBeLessThan(0.03);
  });

  it('a borda suave da forma por pontos é a mesma rampa do retângulo', () => {
    const rect = geom({ w: 0.5, h: 0.5, feather: 20 });
    const path = pathGeom(pointsForShape('rect'), { w: 0.5, h: 0.5, feather: 20 });
    const a = new Uint8ClampedArray(200 * 100 * 4);
    const b = new Uint8ClampedArray(200 * 100 * 4);
    fillMaskAlpha(a, 200, 100, rect, 200, 100);
    fillMaskAlpha(b, 200, 100, path, 200, 100);
    let worst = 0;
    for (let i = 3; i < a.length; i += 4) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    // Só os cantos mudam um pouco (o retângulo arredonda a rampa por dentro do canto).
    expect(worst).toBeLessThan(40);
    expect(Math.abs(area(a) - area(b))).toBeLessThan(30);
  });

  it('o miolo do retângulo pintado sem conta dá os mesmos pixels que a conta ponto a ponto', () => {
    // Números fixos espalhados (sem sorteio): tamanhos, cantos, bordas, deslocamentos e imagem menor que o plano.
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 60; n++) {
      const iw = 40 + Math.floor(rnd() * 120);
      const ih = 30 + Math.floor(rnd() * 90);
      const pw = iw * (1 + Math.floor(rnd() * 3) * 0.5);
      const ph = ih * (pw / iw);
      const g = geom({
        cx: rnd() * 0.8 - 0.4,
        cy: rnd() * 0.8 - 0.4,
        w: rnd() * 1.4,
        h: rnd() * 1.4,
        radius: n % 3 === 0 ? 0 : rnd() * 0.5,
        feather: n % 4 === 0 ? 0 : rnd() * 60,
        ...(n % 5 === 0 ? { outerFeather: rnd() * 10, edgeOffset: rnd() * 8 - 4 } : {}),
      });
      const data = new Uint8ClampedArray(iw * ih * 4);
      fillMaskAlpha(data, iw, ih, g, pw, ph);
      const pixel = pw / iw;
      let wrong = 0;
      let ones = 0;
      for (let j = 0; j < ih; j++)
        for (let i = 0; i < iw; i++) {
          const want = Math.round(Math.min(1, Math.fround(maskCoverage(g, (i + 0.5) * pixel, (j + 0.5) * (ph / ih), pw, ph, pixel))) * 255);
          if (data[(j * iw + i) * 4 + 3] !== want) wrong++;
          if (want === 255) ones++;
        }
      expect(wrong, `caso ${n}`).toBe(0);
      // Os casos precisam ter miolo de verdade em boa parte das vezes (senão o atalho não foi testado).
      if (n === 1) expect(ones).toBeGreaterThan(0);
    }
  });

  it('o degradê extra do matte por pontos acompanha a rampa deslocada para fora', () => {
    const g = pathGeom(pointsForShape('rect'), { w: 0.5, h: 0.5, feather: 7, outerFeather: 3 });
    const data = new Uint8ClampedArray(100 * 100 * 4);
    fillMaskAlpha(data, 100, 100, g, 100, 100);
    for (const x of [72, 74, 75, 77, 79, 82]) {
      const actual = data[(50 * 100 + x) * 4 + 3] / 255;
      expect(actual).toBeCloseTo(maskCoverage(g, x + 0.5, 50.5, 100, 100), 2);
    }
  });

  it('o deslocamento positivo ou negativo do contorno mantém a prévia e o raster iguais', () => {
    for (const edgeOffset of [-8, 6]) {
      const g = pathGeom(pointsForShape('rect'), { w: 0.5, h: 0.5, feather: 5, outerFeather: 3, edgeOffset });
      const data = new Uint8ClampedArray(100 * 100 * 4);
      fillMaskAlpha(data, 100, 100, g, 100, 100);
      for (const x of [63, 68, 73, 76, 81, 85]) {
        const actual = data[(50 * 100 + x) * 4 + 3] / 255;
        expect(actual).toBeCloseTo(maskCoverage(g, x + 0.5, 50.5, 100, 100), 2);
      }
    }
  });

  it('somar, tirar e cruzar combinam as máscaras na ordem', () => {
    const left = geom({ cx: -0.15, w: 0.4, h: 0.4 });
    const right = geom({ cx: 0.15, w: 0.4, h: 0.4 });
    const data = new Uint8ClampedArray(100 * 100 * 4);
    const at = (x: number, y: number) => data[(y * 100 + x) * 4 + 3];
    // Pontos: só a esquerda (x 20), as duas (x 50), só a direita (x 80).
    fillMaskAlpha(data, 100, 100, { items: [left, { ...right, mode: 'add' }], cut: false }, 100, 100);
    expect([at(20, 50), at(50, 50), at(80, 50), at(50, 5)]).toEqual([255, 255, 255, 0]);
    fillMaskAlpha(data, 100, 100, { items: [left, { ...right, mode: 'subtract' }], cut: false }, 100, 100);
    expect([at(20, 50), at(50, 50), at(80, 50)]).toEqual([255, 0, 0]);
    fillMaskAlpha(data, 100, 100, { items: [left, { ...right, mode: 'intersect' }], cut: false }, 100, 100);
    expect([at(20, 50), at(50, 50), at(80, 50)]).toEqual([0, 255, 0]);
    // A 1ª invertida: fora de tudo aparece, então a imagem guarda o que esconde.
    const set = { items: [{ ...left, invert: true }, { ...right, mode: 'subtract' as const }], cut: true };
    fillMaskAlpha(data, 100, 100, set, 100, 100);
    expect(255 - at(5, 5)).toBe(255);
    expect(255 - at(20, 50)).toBe(0);
    expect(255 - at(80, 50)).toBe(0);
    expect(maskSetAlpha(set, 5.5, 5.5, 100, 100)).toBe(1);
    expect(maskSetAlpha(set, 80.5, 50.5, 100, 100)).toBe(0);
  });
});

describe('máscara: só o pedaço que aparece', () => {
  const W = 240;
  const H = 160;
  const full = (g: Parameters<typeof fillMaskAlpha>[3]) => {
    const d = new Uint8ClampedArray(W * H * 4);
    fillMaskAlpha(d, W, H, g, W * 2, H * 2);
    return d;
  };
  const piece = (g: Parameters<typeof fillMaskAlpha>[3], r: [number, number, number, number]) => {
    const d = new Uint8ClampedArray((r[1] - r[0]) * (r[3] - r[2]) * 4);
    fillMaskAlpha(d, W, H, g, W * 2, H * 2, r);
    return d;
  };
  const band = geom({ cx: 0, cy: -0.3, w: 1, h: 0.04 });
  const tri = geom({ shape: 'path', cx: 0.2, cy: 0.1, w: 0.3, h: 0.3, feather: 6, points: [{ x: -50, y: 50 }, { x: 0, y: -50 }, { x: 50, y: 50, smooth: true }] });
  const sets: [string, Parameters<typeof fillMaskAlpha>[3]][] = [
    ['faixa fina', band],
    ['círculo com borda suave', geom({ shape: 'ellipse', cx: -0.2, cy: 0.15, w: 0.2, h: 0.25, feather: 10 })],
    ['por pontos', tri],
    ['somar e cruzar', { items: [geom({ cx: -0.2, w: 0.3, h: 0.3 }), { ...geom({ cx: 0.05, w: 0.3, h: 0.3 }), mode: 'add' }, { ...geom({ cx: -0.05, w: 0.5, h: 0.1 }), mode: 'intersect' }], cut: false }],
    ['tirar', { items: [geom({ w: 0.4, h: 0.2 }), { ...geom({ w: 0.1, h: 0.1 }), mode: 'subtract' }], cut: false }],
  ];

  it('o pedaço da imagem da máscara tem os mesmos pixels que a imagem inteira ali', () => {
    for (const [, g] of sets) {
      const box = maskShowBox(g, W, H, W * 2, H * 2)!;
      expect(box).not.toBeNull();
      const a = full(g);
      // Uma região que passa da caixa (como o recorte em degraus) e uma no meio dela.
      for (const r of [box, [Math.max(0, box[0] - 7), Math.min(W, box[1] + 5), Math.max(0, box[2] - 3), Math.min(H, box[3] + 9)]] as [number, number, number, number][]) {
        const b = piece(g, r);
        const rw = r[1] - r[0];
        for (let y = r[2]; y < r[3]; y++)
          for (let x = r[0]; x < r[1]; x++) expect(b[((y - r[2]) * rw + (x - r[0])) * 4 + 3]).toBe(a[(y * W + x) * 4 + 3]);
      }
    }
  });

  it('fora da caixa a máscara não mostra nada, e a faixa fina é só uma tira da imagem', () => {
    for (const [name, g] of sets) {
      const box = maskShowBox(g, W, H, W * 2, H * 2)!;
      const a = full(g);
      let outside = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x < box[0] || x >= box[1] || y < box[2] || y >= box[3]) && a[(y * W + x) * 4 + 3] > 0) outside++;
      expect(outside, name).toBe(0);
    }
    const b = maskShowBox(band, W, H, W * 2, H * 2)!;
    expect((b[3] - b[2]) / H).toBeLessThan(0.1);
  });

  it('invertida (o que aparece é o lado de fora): sem caixa, vai a imagem inteira', () => {
    expect(maskShowBox(geom({ invert: true }), W, H, W, H)).toBeNull();
    expect(maskShowBox({ items: [geom({ invert: true }), { ...geom({ cx: 0.2 }), mode: 'subtract' }], cut: true }, W, H, W, H)).toBeNull();
    // Cruzar com uma invertida não aumenta o que aparece.
    expect(maskShowBox({ items: [geom({ w: 0.2, h: 0.2 }), { ...geom({ invert: true, w: 0.1, h: 0.1 }), mode: 'intersect' }], cut: false }, W, H, W, H)).not.toBeNull();
  });
});

describe('máscara por pontos e várias máscaras: operações', () => {
  const tv = [
    [-30, -20],
    [32, -24],
    [30, 22],
    [-28, 20],
  ] as [number, number][];

  it('setMask com points põe a máscara por pontos na caixa do plano inteiro', () => {
    const p = run(base(), [{ op: 'setMask', clipId: 'v1', points: tv }]);
    const c = clip(p, 'v1') as Clip & { mask?: ClipMask };
    expect(c.mask).toEqual({ shape: 'path', points: tv.map(([x, y]) => ({ x, y })) });
    expect(maskAt(c, 0)).toMatchObject({ shape: 'path', cx: 0, cy: 0, w: 1, h: 1 });
    // Ida e volta pelo arquivo.
    expect(clip(parseProject(JSON.parse(JSON.stringify(p))), 'v1')).toEqual(c);
    // Mudar só um ponto: a caixa (que pode estar animada pelo rastreio) fica.
    const p2 = run(run(p, [{ op: 'setMask', clipId: 'v1', set: { maskX: 10 } }]), [{ op: 'setMask', clipId: 'v1', points: [...tv.slice(0, 3), [-28, 21, true]] }]);
    const c2 = clip(p2, 'v1') as Clip & { mask?: ClipMask };
    expect(maskAt(c2, 0)!.cx).toBeCloseTo(0.1, 5);
    expect(c2.mask?.points?.[3]).toEqual({ x: -28, y: 21, smooth: true });
  });

  it('virar retângulo em pontos mantém a forma', () => {
    const p = run(base(), [{ op: 'setMask', clipId: 'v1', template: 'rounded' }]);
    const before = maskAt(clip(p, 'v1'), 0)!;
    const p2 = run(p, [{ op: 'setMask', clipId: 'v1', shape: 'path' }]);
    const after = maskAt(clip(p2, 'v1'), 0)!;
    expect(after.shape).toBe('path');
    expect(after.points).toHaveLength(4);
    const a = new Uint8ClampedArray(128 * 72 * 4);
    const b = new Uint8ClampedArray(128 * 72 * 4);
    fillMaskAlpha(a, 128, 72, before, 1280, 720);
    fillMaskAlpha(b, 128, 72, after, 1280, 720);
    let diff = 0;
    for (let i = 3; i < a.length; i += 4) diff += Math.abs(a[i] - b[i]) / 255;
    expect(diff).toBeLessThan(40);
  });

  it('várias máscaras: index põe uma nova com o modo; os números de cada uma são dela', () => {
    let p = run(base(), [
      { op: 'setMask', clipId: 'v1', template: 'rect' },
      { op: 'setMask', clipId: 'v1', index: 1, shape: 'ellipse', mode: 'subtract', set: { maskW: 20, maskH: 20, maskX: 10 } },
      { op: 'setKeyframe', clipId: 'v1', prop: 'mask2X', t: 0, v: -10 },
      { op: 'setKeyframe', clipId: 'v1', prop: 'mask2X', t: 2, v: 10 },
      { op: 'setMask', clipId: 'v1', index: 2, points: tv, mode: 'add' },
    ]);
    let c = clip(p, 'v1') as Clip & { mask?: ClipMask };
    expect(maskCount(c)).toBe(3);
    expect(c.mask?.more?.map((m) => [m.shape, m.mode])).toEqual([
      ['ellipse', 'subtract'],
      ['path', 'add'],
    ]);
    const set = masksAt(c, 1)!;
    expect(set.items.map((g) => [g.shape, g.w])).toEqual([
      ['rect', 0.6],
      ['ellipse', 0.2],
      ['path', 1],
    ]);
    expect(set.items[1].cx).toBeCloseTo(0, 5);
    // Tirar a do meio: a 3ª vira a 2ª, com os números dela; os da 3ª saem.
    p = run(p, [{ op: 'setMask', clipId: 'v1', index: 1, remove: true }]);
    c = clip(p, 'v1') as Clip & { mask?: ClipMask };
    expect(maskCount(c)).toBe(2);
    expect(maskAt(c, 0, 1)).toMatchObject({ shape: 'path', w: 1, mode: 'add' });
    expect(c.props.mask2X?.keyframes ?? []).toEqual([]);
    expect(Object.keys(c.props).filter((k) => k.startsWith('mask3'))).toEqual([]);
    // Tirar a 1ª: a outra vira a base (sem modo).
    p = run(p, [{ op: 'setMask', clipId: 'v1', index: 0, remove: true }]);
    c = clip(p, 'v1') as Clip & { mask?: ClipMask };
    expect(c.mask).toEqual({ shape: 'path', points: tv.map(([x, y]) => ({ x, y })) });
    expect(maskAt(c, 0)!.w).toBe(1);
    // Sem index, remove tira todas.
    p = run(p, [{ op: 'setMask', clipId: 'v1', index: 1, shape: 'rect' }, { op: 'setMask', clipId: 'v1', remove: true }]);
    c = clip(p, 'v1');
    expect((c as { mask?: unknown }).mask).toBeUndefined();
    expect(Object.keys(c.props).filter((k) => k.startsWith('mask'))).toEqual([]);
  });

  it('tirar uma máscara do meio leva os pontos de animação das seguintes junto', () => {
    const p = run(base(), [
      { op: 'setMask', clipId: 'v1', shape: 'rect' },
      { op: 'setMask', clipId: 'v1', index: 1, shape: 'rect', mode: 'subtract' },
      { op: 'setMask', clipId: 'v1', index: 2, shape: 'ellipse', mode: 'add' },
      { op: 'setKeyframe', clipId: 'v1', prop: 'mask3W', t: 0, v: 0, group: 'abrir' },
      { op: 'setKeyframe', clipId: 'v1', prop: 'mask3W', t: 1, v: 50, ease: 'custom', curve: [0.2, 0, 0.2, 1], group: 'abrir' },
      { op: 'setMask', clipId: 'v1', index: 1, remove: true },
    ]);
    const c = clip(p, 'v1');
    expect(c.props.mask2W.keyframes.map((k) => [k.t, k.v, k.group, k.ease, k.curve])).toEqual([
      [0, 0, 'abrir', 'easeInOut', undefined],
      [1, 50, 'abrir', 'custom', [0.2, 0, 0.2, 1]],
    ]);
    expect(maskAt(c, 0.5, 1)!.shape).toBe('ellipse');
  });

  it('recusa o que não vale nas máscaras novas', () => {
    expect(fails(base(), [{ op: 'setMask', clipId: 'v1', index: 1, shape: 'rect' }])).toMatch(/1ª máscara/);
    const one = run(base(), [{ op: 'setMask', clipId: 'v1', shape: 'rect' }]);
    expect(fails(one, [{ op: 'setMask', clipId: 'v1', index: 3, shape: 'rect' }])).toMatch(/index 1 põe uma nova/);
    expect(fails(one, [{ op: 'setMask', clipId: 'v1', index: 4, shape: 'rect' }])).toMatch(/index vai de 0 a 3/);
    expect(fails(one, [{ op: 'setMask', clipId: 'v1', mode: 'subtract' }])).toMatch(/2ª máscara em diante/);
    expect(fails(one, [{ op: 'setMask', clipId: 'v1', index: 1, mode: 'xor' as never }])).toMatch(/mode: add, subtract, intersect/);
    expect(fails(one, [{ op: 'setMask', clipId: 'v1', points: [[0, 0], [10, 0]] }])).toMatch(/de 3 a 240 pontos/);
    expect(fails(one, [{ op: 'setMask', clipId: 'v1', shape: 'rect', points: tv }])).toMatch(/points só vale/);
    expect(fails(one, [{ op: 'setMask', clipId: 'v1', points: [[0, 0], [10, 0], { x: 5, y: 'a' } as never] }])).toMatch(/points\[2\]/);
    expect(fails(one, [{ op: 'updateClip', clipId: 'v1', set: { mask: { shape: 'path' } } }])).toMatch(/precisa de points/);
    expect(fails(one, [{ op: 'setProperty', clipId: 'v1', prop: 'mask2X', value: 5 }])).toMatch(/2ª máscara/);
    expect(fails(one, [{ op: 'setMask', clipId: 'v1', remove: true, index: 2 }])).toMatch(/tem 1 máscara/);
    expect(fails(one, [{ op: 'setMask', clipId: 'v1', set: { mask2X: 5 } as never }])).toMatch(/set.mask2X não existe/);
  });

  it('a chave do trecho renderizado muda com os pontos e com as outras máscaras', () => {
    const p1 = run(base(), [{ op: 'setMask', clipId: 'v1', points: tv }]);
    const p2 = run(p1, [{ op: 'setMask', clipId: 'v1', points: [...tv.slice(0, 3), [-28, 30]] }]);
    const p3 = run(p2, [{ op: 'setMask', clipId: 'v1', index: 1, shape: 'ellipse', mode: 'subtract' }]);
    expect(new Set([p1, p2, p3].map((p) => rangeKey(p, 0, 2))).size).toBe(3);
  });
});

describe('recorte por outra camada (track matte)', () => {
  const withShape = () =>
    run(base(), [{ op: 'addClip', clip: { kind: 'shape', id: 's1', start: 0, duration: 3, shape: { type: 'rect', width: 400, height: 300, color: '#fff' } } }]);

  it('setMatte liga, muda e tira; o molde some da imagem', () => {
    let p = run(withShape(), [{ op: 'setMatte', clipId: 'v1', source: 's1' }]);
    expect((clip(p, 'v1') as { matte?: unknown }).matte).toEqual({ clipId: 's1', mode: 'alpha' });
    expect(matteSources(p).has('s1')).toBe(true);
    // O molde não é desenhado sozinho nem escolhido com um clique na prévia.
    const items = drawItemsAt(p, 1).map((l) => (l.kind === 'clip' ? l.clip.id : l.kind));
    expect(items).not.toContain('s1');
    expect(items).toContain('v1');
    expect(visibleClipsAt(p, 1).map((c) => c.id)).not.toContain('s1');
    p = run(p, [{ op: 'setMatte', clipId: 'v1', mode: 'luma', invert: true }]);
    expect((clip(p, 'v1') as { matte?: unknown }).matte).toEqual({ clipId: 's1', mode: 'luma', invert: true });
    expect(clip(parseProject(JSON.parse(JSON.stringify(p))), 'v1')).toEqual(clip(p, 'v1'));
    expect(rangeKey(p, 0, 2)).not.toBe(rangeKey(withShape(), 0, 2));
    p = run(p, [{ op: 'setMatte', clipId: 'v1', remove: true }]);
    expect((clip(p, 'v1') as { matte?: unknown }).matte).toBeUndefined();
    expect(drawItemsAt(p, 1).some((l) => l.kind === 'clip' && l.clip.id === 's1')).toBe(true);
  });

  it('apagar o molde tira o recorte; molde de molde e recortar a si mesma não valem', () => {
    const p = run(withShape(), [{ op: 'setMatte', clipId: 'v1', source: 's1' }]);
    const gone = run(p, [{ op: 'removeClip', clipId: 's1' }]);
    expect((clip(gone, 'v1') as { matte?: unknown }).matte).toBeUndefined();
    expect(fails(p, [{ op: 'setMatte', clipId: 'v1', source: 'v1' }])).toMatch(/a si mesma/);
    expect(fails(p, [{ op: 'setMatte', clipId: 's1', source: 't1' }])).toMatch(/já é o molde/);
    expect(fails(p, [{ op: 'setMatte', clipId: 't1', source: 'v1' }])).toMatch(/já é recortada/);
    expect(fails(p, [{ op: 'setMatte', clipId: 't1', source: 'c1' }])).toMatch(/Só vídeo, título, imagem ou forma/);
    expect(fails(p, [{ op: 'setMatte', clipId: 'c1', source: 's1' }])).toMatch(/vale só para vídeo/);
    expect(fails(p, [{ op: 'setMatte', clipId: 't1', source: 'nada' }])).toMatch(/não existe/);
    expect(fails(withShape(), [{ op: 'setMatte', clipId: 'v1' }])).toMatch(/source é o id/);
    expect(fails(withShape(), [{ op: 'setMatte', clipId: 'v1', remove: true }])).toMatch(/não tem recorte/);
    // Um arquivo com molde de molde abre sem a ligação que não vale.
    const raw = JSON.parse(JSON.stringify(p));
    raw.clips.find((c: { id: string }) => c.id === 's1').matte = { clipId: 't1', mode: 'alpha' };
    const back = parseProject(raw);
    expect((clip(back, 's1') as { matte?: unknown }).matte).toBeUndefined();
    expect((clip(back, 'v1') as { matte?: unknown }).matte).toEqual({ clipId: 's1', mode: 'alpha' });
  });

  it('o recorte por luz vira alfa pela luminância', () => {
    const d = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 128, 255, 0, 0, 255]);
    lumaToAlpha(d);
    expect([d[3], d[7], d[11], d[15]]).toEqual([255, 0, 128, 54]);
    expect(d[4]).toBe(255);
  });
});
describe('máscara de borda bem larga: imagem menor, esticada', () => {
  /** A imagem pequena esticada para o tamanho cheio como o canvas faz (mistura dos 4 vizinhos, borda repetida). */
  const stretched = (small: Uint8ClampedArray, sw: number, sh: number, w: number, h: number): Float32Array => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / h - 0.5));
      const y0 = Math.floor(fy);
      const y1 = Math.min(sh - 1, y0 + 1);
      for (let x = 0; x < w; x++) {
        const fx = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / w - 0.5));
        const x0 = Math.floor(fx);
        const x1 = Math.min(sw - 1, x0 + 1);
        const a = (i: number, j: number) => small[(j * sw + i) * 4 + 3];
        const top = a(x0, y0) + (a(x1, y0) - a(x0, y0)) * (fx - x0);
        const bottom = a(x0, y1) + (a(x1, y1) - a(x0, y1)) * (fx - x0);
        out[y * w + x] = top + (bottom - top) * (fy - y0);
      }
    }
    return out;
  };
  const worst = (g: MaskGeom | { items: MaskGeom[]; cut: boolean }, pw: number, ph: number, k: number) => {
    const full = maskImageSize(pw, ph, k);
    const q = softMaskScale(g, pw, ph, k);
    const small = maskImageSize(pw, ph, q);
    const a = new Uint8ClampedArray(full.w * full.h * 4);
    fillMaskAlpha(a, full.w, full.h, g, pw, ph);
    const b = new Uint8ClampedArray(small.w * small.h * 4);
    fillMaskAlpha(b, small.w, small.h, g, pw, ph);
    const up = stretched(b, small.w, small.h, full.w, full.h);
    let d = 0;
    for (let i = 0; i < full.w * full.h; i++) d = Math.max(d, Math.abs(a[i * 4 + 3] - up[i]));
    return { d, by: full.w / small.w };
  };
  // A faixa na diagonal que revela o texto: pontos, borda de 260 px, andando de um lado para o outro.
  const band = (cx: number): MaskGeom =>
    geom({ shape: 'path', cx, w: 0.6, h: 1.4, feather: 260, points: [{ x: 20, y: 0 }, { x: 100, y: 0 }, { x: 80, y: 100 }, { x: 0, y: 100 }].map((p) => ({ ...p })) as MaskGeom['points'] });

  it('com borda de 260 px a imagem encolhe 4 vezes em cada lado e, esticada, difere no máximo 3 em 255', () => {
    for (const cx of [-0.6, -0.2, 0, 0.35, 0.8]) {
      const r = worst(band(cx), 1200, 420, 1);
      expect(r.by).toBeCloseTo(4, 1);
      expect(r.d).toBeLessThanOrEqual(3);
    }
    // Retângulo e elipse de borda larga, e duas máscaras juntas: a menor borda manda.
    expect(worst(geom({ feather: 300, w: 0.7, h: 0.6 }), 900, 600, 1).d).toBeLessThanOrEqual(3);
    expect(worst(geom({ shape: 'ellipse', feather: 520, w: 0.8, h: 0.8 }), 1000, 1000, 1).d).toBeLessThanOrEqual(3);
    const two = { items: [band(0), geom({ feather: 140, w: 0.9, h: 0.5, mode: 'intersect' as const })], cut: false };
    const r2 = worst(two, 1200, 420, 1);
    expect(r2.by).toBeCloseTo(2, 1);
    expect(r2.d).toBeLessThanOrEqual(3);
  });

  it('borda comum, borda dura e máscara com ajuste do pincel ficam no tamanho cheio', () => {
    expect(softMaskScale(geom({ feather: 0 }), 1200, 420, 1)).toBe(1);
    expect(softMaskScale(geom({ feather: 100 }), 1200, 420, 1)).toBe(1);
    expect(softMaskScale({ items: [band(0), geom({ feather: 8 })], cut: false }, 1200, 420, 1)).toBe(1);
    expect(softMaskScale({ ...band(0), edits: [{ soft: 4 } as never] }, 1200, 420, 1)).toBe(1);
    // Na prévia pequena a borda tem menos pixels: encolhe menos (ou nada), na mesma proporção.
    expect(softMaskScale(band(0), 1200, 420, 0.25)).toBe(0.25);
    expect(softMaskScale(band(0), 1200, 420, 0.5)).toBeCloseTo(0.25, 5);
    // Borda enorme: no máximo 8 vezes menor.
    expect(softMaskScale(geom({ feather: 2000 }), 1000, 1000, 1)).toBeCloseTo(1 / 8, 5);
  });
});


describe('a caixa da camada com máscara no canvas', () => {
  const r = { x: 100, y: 200, w: 400, h: 100 };
  it('sem giro: o retângulo em pixels inteiros do canvas, com a folga', () => {
    expect(turnedBox(r, 0, 1, 1080, 1920)).toEqual({ x: 100, y: 200, w: 400, h: 100 });
    expect(turnedBox(r, 0, 1, 1080, 1920, 2)).toEqual({ x: 98, y: 198, w: 404, h: 104 });
    expect(turnedBox({ x: 10.4, y: 10.6, w: 10, h: 10 }, 0, 0.5, 540, 960)).toEqual({ x: 5, y: 5, w: 6, h: 6 });
  });
  it('girada: a caixa em volta dos quatro cantos', () => {
    expect(turnedBox(r, 90, 1, 1080, 1920, 1)).toEqual({ x: 249, y: 49, w: 102, h: 402 });
    const b = turnedBox(r, 45, 1, 1080, 1920)!;
    expect(b.w).toBeCloseTo(500 * Math.SQRT1_2, -1);
    expect(b.h).toBeCloseTo(500 * Math.SQRT1_2, -1);
  });
  it('cortada no canvas; toda fora: null', () => {
    expect(turnedBox({ x: -300, y: -50, w: 400, h: 100 }, 0, 1, 1080, 1920, 2)).toEqual({ x: 0, y: 0, w: 102, h: 52 });
    expect(turnedBox({ x: 2000, y: 0, w: 400, h: 100 }, 0, 1, 1080, 1920, 2)).toBeNull();
  });
});
