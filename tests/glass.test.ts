import { describe, expect, it } from 'vitest';
import { DEFAULT_GLASS, GLASS_KEYS, GLASS_LIMITS, GLASS_PRESETS, glassErrors, glassFor, glassFrame, halveField, invert3, type Mat3, normalizeGlass, packField, place, signedDistance } from '../src/core/glass';
import { createProject, findClip, type Project, type ShapeClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { evalClipProp, propDef } from '../src/core/properties';
import { drawItemsAt, glassAt, needsCanvasFrame } from '../src/core/render';
import { settle } from '../src/core/attach';
import { blurPlan } from '../src/renderer/glassShader';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const base = (shape: object = {}, more: object = {}) =>
  run(createProject(), [{ op: 'addClip', clip: { kind: 'shape', id: 'v', start: 0, duration: 4, shape: { type: 'rect', width: 400, height: 200, radius: 40, color: '#ffffff', glass: {}, ...shape }, ...more } } as Op]);
const clip = (p: Project) => findClip(p, 'v') as ShapeClip;
const at = (p: Project, t = 0, space = false) => {
  const { width, height } = p.settings;
  const q = settle(p, t);
  return glassAt(q, findClip(q, 'v') as ShapeClip, t, {}, 1, width, height, space);
};

describe('vidro: o ajuste da forma', () => {
  it('{} liga com os valores de fábrica; mudar um campo guarda os outros; null tira', () => {
    let p = base();
    expect(clip(p).shape.glass).toEqual(DEFAULT_GLASS);
    p = run(p, [{ op: 'updateClip', clipId: 'v', set: { shape: { glass: { blur: 3 } } } }]);
    expect(clip(p).shape.glass).toEqual({ ...DEFAULT_GLASS, blur: 3 });
    p = run(p, [{ op: 'updateClip', clipId: 'v', set: { shape: { glass: null } } }]);
    expect(clip(p).shape.glass).toBeUndefined();
  });
  it('recusa o que não existe, o que passa do limite e a linha', () => {
    expect(glassErrors({ blur: 500 })[0]).toContain('0 a 100');
    expect(glassErrors({ brilho: 1 })[0]).toContain('não existe');
    expect(glassErrors(true)).toHaveLength(1);
    expect(glassErrors(null)).toEqual([]);
    expect(() => run(base(), [{ op: 'updateClip', clipId: 'v', set: { shape: { glass: { bend: 200 } } } }])).toThrow();
    expect(() => base({ type: 'path', points: [[0, 0], [100, 0]] })).toThrow();
  });
  it('cada campo tem a propriedade de animação dele, com os mesmos limites', () => {
    for (const k of GLASS_KEYS) {
      const d = propDef(`glass${k[0].toUpperCase()}${k.slice(1)}`)!;
      expect([d.min, d.max], k).toEqual([...GLASS_LIMITS[k]]);
      expect(d.default, k).toBe(DEFAULT_GLASS[k]);
    }
  });
  it('os keyframes chegam ao desenho; numa forma comum eles são recusados', () => {
    const keys: Op[] = [
      { op: 'setKeyframe', clipId: 'v', prop: 'glassZoom', t: 0, v: 100, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'v', prop: 'glassZoom', t: 2, v: 200, ease: 'linear' },
    ];
    const p = run(base(), keys);
    expect(evalClipProp(clip(p), 'glassZoom', 1)).toBeCloseTo(150);
    expect(at(p, 1)!.zoom).toBeCloseTo(1.5);
    expect(() => run(base({ glass: null }), keys)).toThrow(/glass/);
  });
  it('os modelos cabem nos limites e seguem o tamanho da forma', () => {
    for (const m of GLASS_PRESETS) {
      const g = glassFor(m, 400, 200);
      expect(glassErrors(g), m.id).toEqual([]);
      expect(glassFor(m, 200, 100).edge, m.id).toBeCloseTo(g.edge / 2, 1);
    }
    expect(normalizeGlass({ blur: 'x', edge: 9999 })).toEqual({ ...DEFAULT_GLASS, edge: 400 });
  });
});

describe('vidro: o lugar no quadro', () => {
  it('invert3 e place vão e voltam', () => {
    const m: Mat3 = [1.2, 0.3, 0.0004, -0.2, 0.9, 0.0002, 300, 200, 1];
    const q = place(m, 40, -25);
    const back = place(invert3(m)!, q.x, q.y);
    expect(back.x).toBeCloseTo(40);
    expect(back.y).toBeCloseTo(-25);
  });
  it('plana: o meio e a caixa são os da forma; no 3D de frente, os mesmos', () => {
    const p = base();
    const { width: W, height: H } = p.settings;
    const f = at(p)!;
    expect(f.center).toEqual([W / 2, H / 2]);
    expect(f.box.x).toBeLessThan(W / 2 - 200);
    expect(f.box.w).toBeGreaterThan(400);
    const s = at(base({}, { threeD: true }), 0, true)!;
    expect(s.center[0]).toBeCloseTo(W / 2, 3);
    expect(s.center[1]).toBeCloseTo(H / 2, 3);
    // O canto de cima à esquerda da forma cai no mesmo ponto (y para baixo nos dois).
    const corner = place(invert3(s.inv)!, -200, -100);
    expect(corner.x).toBeCloseTo(W / 2 - 200, 1);
    expect(corner.y).toBeCloseTo(H / 2 - 100, 1);
  });
  it('transparente, ou fora do quadro: não é desenhado', () => {
    expect(at(run(base(), [{ op: 'setProperty', clipId: 'v', prop: 'opacity', value: 0 }]))).toBeNull();
    expect(at(run(base(), [{ op: 'setProperty', clipId: 'v', prop: 'x', value: 5000 }]))).toBeNull();
  });
  it('desfoque e lente pequena olham mais longe que o vidro', () => {
    const place1 = { m: [1, 0, 0, 0, 1, 0, 500, 500, 1] as Mat3, opacity: 1, cw: 1000, ch: 1000 };
    const sh = { type: 'rect' as const, width: 200, height: 100, radius: 0, color: [1, 1, 1, 1] as [number, number, number, number] };
    const w = (g: object) => glassFrame({ ...DEFAULT_GLASS, ...g }, sh, place1)!.from.w;
    expect(w({ blur: 20 })).toBeGreaterThan(w({ blur: 0 }) + 100);
    expect(w({ blur: 0, zoom: 50 })).toBeGreaterThan(390);
  });
});

describe('vidro: a prévia tocando', () => {
  it('fica na placa, plano e no 3D; com sombra de camada no 3D, vai para o canvas comum', () => {
    expect(needsCanvasFrame(base(), 1)).toBe(false);
    const p = base({}, { threeD: true });
    expect(needsCanvasFrame(p, 1)).toBe(false);
    expect(needsCanvasFrame(run(p, [{ op: 'updateClip', clipId: 'v', set: { shadow: {} } }]), 1)).toBe(true);
  });
  it('no 3D, o vidro parte a cena: o que está atrás já está desenhado', () => {
    let p = base({}, { threeD: true });
    for (const id of ['a', 'b']) p = run(p, [{ op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 4, threeD: true, shape: { type: 'rect', width: 50, height: 50 } } }]);
    const scenes = drawItemsAt(p, 1).map((l) => (l.kind === 'scene' ? l.clips.map((c) => c.id) : l.kind));
    expect(scenes.filter((s) => s.includes('v'))).toEqual([['v']]);
  });
});

describe('vidro: a borda de um desenho', () => {
  it('a distância é negativa dentro, positiva fora e zero na borda', () => {
    const [w, h] = [64, 64];
    const alpha = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = Math.hypot(x + 0.5 - 32, y + 0.5 - 32) < 20 ? 255 : 0;
    const d = signedDistance(alpha, w, h);
    expect(d[32 * w + 32]).toBeLessThan(-19);
    expect(d[32 * w + 60]).toBeGreaterThan(7);
    const half = halveField(d, w, h);
    expect(half[16 * 32 + 16]).toBeLessThan(-9);
    const f = packField('x', half, 32, 32, 2);
    const at = (x: number, y: number) => (((f.data[(y * 32 + x) * 4] * 256 + f.data[(y * 32 + x) * 4 + 1]) / 65535) * 2 - 1) * f.range;
    expect(at(16, 16)).toBeLessThan(-11);
    expect(Math.abs(at(6, 16))).toBeLessThan(2);
    expect(f.spanW).toBe(64);
  });
  it('o desfoque animado não dá salto quando muda de tamanho encolhido', () => {
    for (let s = 1; s < 100; s += 0.25) {
      const a = blurPlan(s);
      const total = a.halves ? Math.sqrt((a.sigma * 2 ** a.halves) ** 2 + (4 ** a.halves - 1) / 12 + 4 ** a.halves / 6) : a.sigma;
      expect(total, String(s)).toBeCloseTo(s, 1);
    }
  });
});
