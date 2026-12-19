import { describe, expect, it } from 'vitest';
import type { TitleClip } from '../src/core/model';
import { ease } from '../src/core/properties';
import { CURVE, curveNatural, curveRank, fxDuration, type GlyphInfo, normalizePick, type TextFx, type TextFxPick, textFxFrame } from '../src/core/textFx';
import { base, clip, fails, run } from './fixtures';

const N = 5;
const FS = 200;
const glyph = (i: number): GlyphInfo => ({ i, n: N, word: 0, words: 1, ch: 'ABCDE'[i]!, x: (i - 2) * 100, y: 0 });
const frameAt = (pick: TextFxPick, t: number) => textFxFrame({ id: 'ttl_a', duration: 4, textFx: { in: pick } as TextFx }, t, N, FS)!;

describe('Subir em curva (letterCurve)', () => {
  it('o tempo: a última letra começa depois das outras (Entre letras) e leva o tempo dela (Cada letra)', () => {
    expect(fxDuration({ effect: 'letterCurve' }, N)).toBeCloseTo(CURVE.each + CURVE.gap * 4, 5);
    expect(curveNatural({ effect: 'letterCurve', order: 'middle' }, N)).toBeCloseTo(CURVE.each + CURVE.gap * 2, 5);
    expect(curveNatural({ effect: 'letterCurve', order: 'right', gap: 0.1, each: 0.5 }, N)).toBeCloseTo(0.9, 5);
    expect([0, 1, 2, 3, 4].map((i) => curveRank('left', i, N))).toEqual([0, 1, 2, 3, 4]);
    expect([0, 1, 2, 3, 4].map((i) => curveRank('right', i, N))).toEqual([4, 3, 2, 1, 0]);
    expect([0, 1, 2, 3, 4].map((i) => curveRank('middle', i, N))).toEqual([2, 1, 0, 1, 2]);
    expect([0, 1, 2, 3].map((i) => curveRank('middle', i, 4))).toEqual([1, 0, 0, 1]);
  });

  it('cada letra sobe da altura e vem de lado em curva (o lado chega antes), surgindo aos poucos', () => {
    const pick: TextFxPick = { effect: 'letterCurve', rise: 95, side: 28, gap: 0.07, each: 0.38 };
    // No começo só a primeira saiu; a segunda ainda espera.
    const f0 = frameAt(pick, 0.19);
    const g0 = f0.glyph(glyph(0))!;
    const e = ease('easeOut', 0.5);
    expect(g0.dy).toBeCloseTo(95 * (1 - e), 5);
    expect(g0.dx).toBeCloseTo(-28 * (1 - e) ** 2, 5);
    expect(g0.alpha).toBe(1);
    expect(f0.glyph(glyph(3))).toBeNull();
    // A segunda começa 0,07 s depois: no mesmo instante, mais embaixo.
    expect(f0.glyph(glyph(1))!.dy).toBeGreaterThan(g0.dy);
    // A primeira já chegou; a última ainda sobe.
    const f1 = frameAt(pick, 0.4);
    expect(f1.glyph(glyph(0))).toMatchObject({ dx: 0, dy: 0, alpha: 1 });
    expect(f1.glyph(glyph(4))!.alpha).toBeLessThan(1);
    // O texto ganha folga para as letras de baixo não serem cortadas.
    expect(f1.pad).toBeGreaterThanOrEqual((95 + 28) / FS);
  });

  it('padrão pelo tamanho da letra; da direita ao contrário; passar do ponto; sem surgir; duração estica tudo', () => {
    const def = frameAt({ effect: 'letterCurve' }, 0.01).glyph(glyph(0))!;
    expect(def.dy).toBeGreaterThan(CURVE.rise * FS * 0.8);
    const right = frameAt({ effect: 'letterCurve', order: 'right', side: -30 }, 0.1);
    expect(right.glyph(glyph(0))).toBeNull();
    expect(right.glyph(glyph(4))!.dx).toBeGreaterThan(0);
    // Passando do ponto, a letra sobe além do lugar (dy negativo) antes de assentar.
    const over = [0.2, 0.25, 0.3, 0.33].map((t) => frameAt({ effect: 'letterCurve', overshoot: true, each: 0.38 }, t).glyph(glyph(0))!.dy);
    expect(Math.min(...over)).toBeLessThan(0);
    expect(frameAt({ effect: 'letterCurve', fade: false }, 0.02).glyph(glyph(0))!.alpha).toBe(1);
    // Com duration (da IA), o tempo inteiro estica junto: a primeira letra leva o dobro.
    const slow = frameAt({ effect: 'letterCurve', duration: fxDuration({ effect: 'letterCurve' }, N) * 2 }, CURVE.each * 1.5).glyph(glyph(0))!;
    expect(slow.dy).toBeGreaterThan(0);
  });

  it('as opções guardadas no limite; só as que mudam do padrão; somem trocando de efeito', () => {
    expect(normalizePick({ effect: 'letterCurve', rise: 95, side: -28, overshoot: true, fade: false, gap: 0.07, each: 0.38, order: 'middle' }, 'in')).toEqual({
      effect: 'letterCurve',
      rise: 95,
      side: -28,
      overshoot: true,
      fade: false,
      gap: 0.07,
      each: 0.38,
      order: 'middle',
    });
    expect(normalizePick({ effect: 'letterCurve', overshoot: false, fade: true, order: 'left', each: 99 }, 'in')).toEqual({ effect: 'letterCurve', each: CURVE.EACH_MAX });
    expect(normalizePick({ effect: 'letterRise', rise: 50 }, 'in')).toEqual({ effect: 'letterRise' });
  });

  it('pela operação: põe e muda uma opção de cada vez; erros claros fora do Subir em curva ou do limite', () => {
    const p = run(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterCurve', rise: 95, side: 28, gap: 0.07, each: 0.38 }]);
    const q = run(p, [{ op: 'textEffect', clipId: 't1', effect: 'letterCurve', order: 'middle', overshoot: true }]);
    expect((clip(q, 't1') as TitleClip).textFx?.in).toEqual({ effect: 'letterCurve', rise: 95, side: 28, gap: 0.07, each: 0.38, order: 'middle', overshoot: true });
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterRise', rise: 50 }])).toMatch(/só no Subir em curva/);
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterCurve', each: 0 }])).toMatch(/each/);
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterCurve', order: 'top' as never }])).toMatch(/order/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 't1', set: { textFx: { in: { effect: 'letterCurve', gap: 5 } } } }])).toMatch(/gap/);
  });
});
