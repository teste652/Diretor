import { describe, expect, it } from 'vitest';
import { coverageStats, keyFromColors, mergeColorKey, normalizeColorKey, rgbHsv, selectByColor } from '../src/core/colorKey';
import { EFFECT_PRESETS, effectLook } from '../src/core/effects';
import { type EffectClip, findClip, parseProject, type Project, type VideoClip } from '../src/core/model';
import { applyOps, describeOp, type Op } from '../src/core/operations';
import { clipFxAt, drawShine, effectAt, needsCanvasFrame } from '../src/core/render';
import { costOf } from '../src/core/renderCache';
import { mergeShine, paintShine, resolveShine, SHINE_BASE, shineArea, shineAt, shineEase, shineNormal } from '../src/core/shine';
import { changesComposition } from '../src/shared/visualReference';
import { base, fails, run } from './fixtures';

const W = 120;
const H = 80;
const PINK = [245, 102, 193];
const SKY = [70, 120, 220];

/** Uma imagem de teste: céu azul, com um retângulo rosa (a "face da logo") e um risco escuro dentro dele (o "desenho"). */
function logo(): Uint8ClampedArray {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const inLogo = x >= 30 && x < 90 && y >= 20 && y < 60;
      const line = inLogo && x >= 54 && x < 66 && y >= 30 && y < 50;
      const c = line ? [90, 30, 70] : inLogo ? PINK : SKY;
      px.set([...c, 255], o);
    }
  }
  return px;
}

const at = (px: Uint8ClampedArray, x: number, y: number) => Array.from(px.slice((y * W + x) * 4, (y * W + x) * 4 + 4));
const vfx = (p: Project, id: string) => (findClip(p, id) as VideoClip).videoFx;

describe('Selecionar por cor', () => {
  it('as cores do conta-gotas viram faixas de matiz, saturação e brilho (dando a volta pelo vermelho)', () => {
    expect(rgbHsv(255, 0, 0)[0]).toBe(0);
    const k = keyFromColors(['#f566c1', '#f7b25d', '#bf2dca']);
    // Rosa (~323°), laranja (~34°) e roxo (~295°): a faixa passa pelo vermelho (de > até).
    expect(k.hue[0]).toBeGreaterThan(k.hue[1]);
    expect(k.hue[0]).toBeLessThan(295);
    expect(k.hue[1]).toBeGreaterThan(34);
    // Um tom só, tolerância maior = faixa maior.
    const a = keyFromColors(['#f566c1'], 20);
    const b = keyFromColors(['#f566c1'], 60);
    expect(b.hue[1] - b.hue[0]).toBeGreaterThan(a.hue[1] - a.hue[0]);
  });

  it('a escolha pega só a face rosa (com o risco escuro de dentro preenchido como buraco), não o céu', () => {
    const key = normalizeColorKey({ colors: ['#f566c1'], minArea: 1 })!;
    const cov = selectByColor(logo(), W, H, key, 1);
    expect(cov[25 * W + 40]).toBeGreaterThan(0.95);
    expect(cov[5 * W + 5]).toBe(0);
    // O risco escuro é um buraco dentro da face: preenchido.
    expect(cov[40 * W + 60]).toBeGreaterThan(0.95);
    const st = coverageStats(cov, W, H)!;
    // A caixa em frações do quadro (a face vai de x 30 a 90 de 120; a borda suave passa um pouco).
    expect(st.box.x).toBeGreaterThanOrEqual(28 / W);
    expect(st.box.x + st.box.w).toBeLessThanOrEqual(92 / W);
    expect(st.fraction).toBeGreaterThan(0.2);
    expect(st.fraction).toBeLessThan(0.3);
    // Sem preencher buracos, o risco fica de fora.
    const holes = selectByColor(logo(), W, H, { ...key, fillHoles: false }, 1);
    expect(holes[40 * W + 60]).toBeLessThan(0.05);
  });

  it('mudar só a tolerância refaz as faixas a partir das cores; faixas pedidas tiram o conta-gotas', () => {
    const k = normalizeColorKey({ colors: ['#f566c1'] })!;
    const wider = mergeColorKey(k, { tolerance: 80 });
    expect(wider.colors).toEqual(['#f566c1']);
    expect(wider.hue[1] - wider.hue[0]).toBeGreaterThan(k.hue[1] - k.hue[0]);
    const manual = mergeColorKey(k, { hue: [300, 340] });
    expect(manual.colors).toBeUndefined();
    expect(manual.hue).toEqual([300, 340]);
  });
});

describe('a faixa de luz', () => {
  it('anda na diagonal "\\\\" de cima para baixo e aparece/some nas pontas do trecho', () => {
    const [nx, ny] = shineNormal(SHINE_BASE);
    expect(ny).toBeGreaterThan(0.8);
    expect(nx).toBeLessThan(0);
    expect(shineNormal({ angle: 28, reverse: true })[1]).toBeLessThan(0);
    expect(shineEase(0)).toBe(0);
    expect(shineEase(1)).toBeCloseTo(1, 9);
    expect(shineAt(SHINE_BASE, 1, 0, 1)).toBe(null);
    expect(shineAt(SHINE_BASE, 1, 1, 1)).toBe(null);
    expect(shineAt(SHINE_BASE, 1, 0.5, 1)!.strength).toBe(1);
    expect(shineAt(SHINE_BASE, 0.5, 0.5, 1)!.strength).toBe(0.5);
    expect(shineAt(SHINE_BASE, 1, 1.2, 1)).toBe(null);
  });

  it('pinta só dentro da área e deixa o resto igual', () => {
    const s = resolveShine(undefined, { area: 'key', key: normalizeColorKey({ colors: ['#f566c1'], fillHoles: false })!, width: 30, angle: 0 });
    const orig = logo();
    // A faixa deitada no meio da face (y ≈ 40).
    const px = logo();
    const area = shineArea(px, W, H, s, 1, W * H);
    const pass = [0.3, 0.5, 0.7].map((tr) => {
      const img = logo();
      paintShine(img, W, H, { s, travel: tr, strength: 1 }, area, 1);
      return img;
    });
    const mid = pass.find((img) => at(img, 40, 40)[1] > at(orig, 40, 40)[1] + 40) ?? pass[1];
    // Na face, clareou; no céu, nada mudou.
    expect(at(mid, 40, 40)[1]).toBeGreaterThan(PINK[1] + 40);
    // (longe da borda suave da escolha, que passa uns 3 px para fora)
    for (let y = 0; y < H; y += 7) for (let x = 0; x < W; x += 7) if (!(x >= 25 && x < 95 && y >= 15 && y < 65)) expect(at(mid, x, y)).toEqual(at(orig, x, y));
    // Força zero: nada muda.
    const none = logo();
    expect(paintShine(none, W, H, { s, travel: 0.5, strength: 0 }, area, 1)).toBe(false);
    expect(none).toEqual(orig);
  });
});

describe('addShine e o brilho nas operações', () => {
  it('com clipId, vira o efeito dentro do clipe com o trecho, a força e a cor escolhida (a área passa a ser ela)', () => {
    const p = run(base(), [
      { op: 'addShine', clipId: 'v1', at: 2, duration: 0.9, strength: 80, key: { colors: ['#f566c1', '#f7b25d'] }, angle: 30, fadeFrames: [5, 6] },
    ]);
    const fx = vfx(p, 'v1')!;
    expect(fx).toMatchObject({ preset: 'brilho-metal', amount: 80, from: 2, to: 2.9 });
    expect(fx.shine).toMatchObject({ area: 'key', angle: 30, fadeIn: 0.167, fadeOut: 0.2 });
    expect(fx.shine!.key!.colors).toEqual(['#f566c1', '#f7b25d']);
    // O projeto salvo guarda.
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect(vfx(again, 'v1')).toEqual(fx);
    // No instante: o brilho com o trecho do efeito (0,9 s), metade do caminho no meio.
    const look = clipFxAt(p, findClip(p, 'v1')!, 2.45)!;
    expect(look.shine!.travel).toBeCloseTo(0.5, 2);
    expect(look.frame).toBe(null);
    expect(clipFxAt(p, findClip(p, 'v1')!, 1.9)).toBe(null);
    expect(needsCanvasFrame(p, 2.45)).toBe(true);
    expect(needsCanvasFrame(p, 1)).toBe(false);
    expect(describeOp({ op: 'addShine', clipId: 'v1' })).toBe('Brilho: Brilho de metal');
    expect(changesComposition([{ op: 'addShine', clipId: 'v1' }])).toBe(true);
    expect(changesComposition([{ op: 'updateClip', clipId: 'v1', set: { videoFx: null } }])).toBe(true);
  });

  it('pelas etiquetas, e o bloco por fora sem clipId', () => {
    const tagged = run(base(), [
      { op: 'addTag', tag: { at: 1.5 } },
      { op: 'addTag', tag: { at: 2.7 } },
    ]);
    const p = run(tagged, [{ op: 'addShine', fromTag: 1, toTag: 2, id: 'sh', preset: 'brilho-vidro', direction: 'up' }]);
    const b = findClip(p, 'sh') as EffectClip;
    expect(b).toMatchObject({ kind: 'effect', start: 1.5, duration: 1.2, effect: { preset: 'brilho-vidro', shine: { reverse: true } } });
    const look = effectAt(p, b, 2.1)!;
    expect(look.shine!.travel).toBeCloseTo(shineEase(0.5), 3);
    expect(look.shine!.s).toMatchObject({ width: 170, reverse: true });
    expect(needsCanvasFrame(p, 2.1)).toBe(true);
    expect(costOf(p, [b], () => ({ width: 1280, height: 720 })).reasons).toContain('brilho de metal');
  });

  it('recusas claras', () => {
    expect(fails(base(), [{ op: 'addShine', clipId: 't1' }])).toMatch(/vídeo, imagem e forma/);
    expect(fails(base(), [{ op: 'addShine', clipId: 'v1', at: 5.5, duration: 1 }])).toMatch(/sai do clipe/);
    expect(fails(base(), [{ op: 'addShine', area: 'key' }])).toMatch(/precisa da escolha por cor/);
    expect(fails(base(), [{ op: 'addShine', angle: 99 }])).toMatch(/angle/);
    expect(fails(base(), [{ op: 'addShine', fromTag: 9 }])).toMatch(/etiqueta "9" não existe/);
    expect(fails(base(), [{ op: 'addShine', key: { colors: ['rosa'] } }])).toMatch(/key.colors/);
    const vhs = run(base(), [{ op: 'updateClip', clipId: 'v1', set: { videoFx: { preset: 'vhs-gasta' } } }]);
    expect(fails(vhs, [{ op: 'addShine', clipId: 'v1' }])).toMatch(/já tem o efeito/);
    expect(fails(base(), [{ op: 'addEffect', effect: 'vhs-gasta', shine: { angle: 10 } }])).toMatch(/shine vale só/);
  });

  it('mudar o brilho: só o pedido muda, a tolerância refaz a escolha e outro modelo de brilho mantém a área', () => {
    let p = run(base(), [{ op: 'addShine', clipId: 'v1', key: { colors: ['#f566c1'] }, width: 60 }]);
    const hue0 = vfx(p, 'v1')!.shine!.key!.hue;
    p = run(p, [{ op: 'updateClip', clipId: 'v1', set: { videoFx: { shine: { angle: -20, key: { tolerance: 70 } } } } }]);
    const sh = vfx(p, 'v1')!.shine!;
    expect(sh).toMatchObject({ area: 'key', angle: -20, width: 60 });
    expect(sh.key!.hue).not.toEqual(hue0);
    // null volta ao do modelo.
    p = run(p, [{ op: 'updateClip', clipId: 'v1', set: { videoFx: { shine: { width: null } } } }]);
    expect(vfx(p, 'v1')!.shine!.width).toBeUndefined();
    // Outro modelo de brilho: a área e a cor continuam, os números são os do modelo novo.
    p = run(p, [{ op: 'updateClip', clipId: 'v1', set: { videoFx: { preset: 'brilho-fino' } } }]);
    expect(vfx(p, 'v1')!.shine).toEqual({ area: 'key', key: sh.key });
    // Um efeito que não é brilho: o brilho sai.
    p = run(p, [{ op: 'updateClip', clipId: 'v1', set: { videoFx: { preset: 'vhs-gasta' } } }]);
    expect(vfx(p, 'v1')!.shine).toBeUndefined();
    expect(fails(p, [{ op: 'updateClip', clipId: 'v1', set: { videoFx: { shine: { angle: 5 } } } }])).toMatch(/shine vale só/);
  });

  it('o modelo, a mudança e o padrão de cada campo', () => {
    expect(EFFECT_PRESETS.filter((e) => e.type === 'shine').map((e) => e.id)).toEqual(['brilho-metal', 'brilho-vidro', 'brilho-fino']);
    expect(mergeShine({ angle: 10 }, null)).toBeUndefined();
    expect(mergeShine(undefined, { key: { colors: ['#ff0000'] } })!.area).toBe('key');
    expect(mergeShine(undefined, { key: { colors: ['#ff0000'] }, area: 'all' })!.area).toBe('all');
    const look = effectLook({ preset: 'brilho-metal', seed: 1 }, 1, 0.5, 30, 1)!;
    expect(look.shine!.s.width).toBe(80);
    expect(look.osd).toBe(null);
  });
});

describe('desenho', () => {
  it('drawShine lê a caixa, pinta e devolve só quando a faixa tocou', () => {
    const px = logo();
    const calls: string[] = [];
    const ctx = {
      getImageData: (x: number, y: number, w: number, h: number) => {
        calls.push(`get ${x},${y},${w},${h}`);
        return { data: px, width: w, height: h };
      },
      putImageData: (_img: unknown, x: number, y: number) => calls.push(`put ${x},${y}`),
    } as unknown as CanvasRenderingContext2D;
    const s = resolveShine(undefined, { angle: 0, width: 40 });
    drawShine(ctx, { s, travel: 0.5, strength: 1 }, 0, 0, W, H, 1, W * H);
    expect(calls).toEqual([`get 0,0,${W},${H}`, 'put 0,0']);
    calls.length = 0;
    drawShine(ctx, { s, travel: 0.5, strength: 0.001 }, 0, 0, W, H, 1, W * H);
    expect(calls).toEqual([`get 0,0,${W},${H}`]);
  });

  it('as ops do brilho são do tipo Op (para a IA)', () => {
    const ops: Op[] = [{ op: 'addShine', clipId: 'v1', key: { colors: ['#f566c1'] } }];
    expect(applyOps(base(), ops).applied.length).toBe(1);
  });
});

describe('Selecionar por cor no clipe (colorKey)', () => {
  it('põe, muda a tolerância, inverte e tira; o projeto salvo guarda; só vídeo e imagem', () => {
    let p = run(base(), [{ op: 'updateClip', clipId: 'v1', set: { colorKey: { colors: ['#f566c1'] } } }]);
    const k0 = (findClip(p, 'v1') as VideoClip).colorKey!;
    expect(k0.colors).toEqual(['#f566c1']);
    expect(k0.invert).toBeUndefined();
    expect(needsCanvasFrame(p, 1)).toBe(true);
    p = run(p, [{ op: 'updateClip', clipId: 'v1', set: { colorKey: { tolerance: 70, invert: true } } }]);
    const k1 = (findClip(p, 'v1') as VideoClip).colorKey!;
    expect(k1).toMatchObject({ invert: true, tolerance: 70, colors: ['#f566c1'] });
    expect(k1.hue).not.toEqual(k0.hue);
    expect((findClip(parseProject(JSON.parse(JSON.stringify(p))), 'v1') as VideoClip).colorKey).toEqual(k1);
    p = run(p, [{ op: 'updateClip', clipId: 'v1', set: { colorKey: { invert: false } } }]);
    expect((findClip(p, 'v1') as VideoClip).colorKey!.invert).toBeUndefined();
    expect(describeOp({ op: 'updateClip', clipId: 'v1', set: { colorKey: null } })).toBe('Tirar Selecionar por cor');
    p = run(p, [{ op: 'updateClip', clipId: 'v1', set: { colorKey: null } }]);
    expect((findClip(p, 'v1') as VideoClip).colorKey).toBeUndefined();
    expect(needsCanvasFrame(p, 1)).toBe(false);
    expect(fails(base(), [{ op: 'updateClip', clipId: 't1', set: { colorKey: { colors: ['#ffffff'] } } }])).toMatch(/vídeo e imagem/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 'v1', set: { colorKey: { tolerance: 50 } } }])).toMatch(/diga as cores/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 'v1', set: { colorKey: { colors: ['#fff'], invert: 1 as never } } }])).toMatch(/invert/);
  });
});
