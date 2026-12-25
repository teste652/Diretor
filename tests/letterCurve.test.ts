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

  it('Desfoque: a letra nasce desfocada e fica nítida no lugar; na saída, desfoca; sem ele, nada muda', () => {
    const pick: TextFxPick = { effect: 'letterCurve', rise: 95, side: 0, gap: 0.07, each: 0.38, blur: 12 };
    const g = frameAt(pick, 0.19).glyph(glyph(0))!;
    expect(g.blur).toBeCloseTo(12 * (1 - ease('easeOut', 0.5)), 5);
    expect(frameAt(pick, 0.4).glyph(glyph(0))!.blur).toBe(0);
    expect(frameAt({ ...pick, blur: undefined }, 0.19).glyph(glyph(0))).not.toHaveProperty('blur');
    // Passando do ponto, o desfoque para no 0 (nunca vira negativo).
    expect(Math.min(...[0.2, 0.25, 0.3].map((t) => frameAt({ ...pick, overshoot: true }, t).glyph(glyph(0))!.blur!))).toBe(0);
    // No Surgir letra a letra, só o Desfoque já basta para valer.
    expect(frameAt({ effect: 'letterFade', blur: 10 }, 0.1).glyph(glyph(0))!.blur).toBeGreaterThan(0);
    const out = textFxFrame({ id: 'ttl_a', duration: 4, textFx: { out: { effect: 'lineFall', blur: 8, by: 'letter' } } as TextFx }, 3.4, N, FS)!;
    expect(out.glyph(glyph(0))!.blur).toBeGreaterThan(0);
    expect(normalizePick({ effect: 'letterCurve', blur: 999 }, 'in')).toEqual({ effect: 'letterCurve', blur: 200 });
    expect(normalizePick({ effect: 'letterCurve', blur: 0 }, 'in')).toEqual({ effect: 'letterCurve' });
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterCurve', blur: 300 }])).toMatch(/blur vai de 0 a 200/);
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterPop', blur: 5 }])).toMatch(/blur vale só em letterCurve/);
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
    expect(normalizePick({ effect: 'letterPop', rise: 50 }, 'in')).toEqual({ effect: 'letterPop' });
  });

  it('pela operação: põe e muda uma opção de cada vez; erros claros fora do Subir em curva ou do limite', () => {
    const p = run(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterCurve', rise: 95, side: 28, gap: 0.07, each: 0.38 }]);
    const q = run(p, [{ op: 'textEffect', clipId: 't1', effect: 'letterCurve', order: 'middle', overshoot: true }]);
    expect((clip(q, 't1') as TitleClip).textFx?.in).toEqual({ effect: 'letterCurve', rise: 95, side: 28, gap: 0.07, each: 0.38, order: 'middle', overshoot: true });
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterPop', rise: 50 }])).toMatch(/só em letterCurve/);
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterCurve', each: 0 }])).toMatch(/each/);
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'letterCurve', order: 'top' as never }])).toMatch(/order/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 't1', set: { textFx: { in: { effect: 'letterCurve', gap: 5 } } } }])).toMatch(/gap/);
  });
});

describe('Sair de trás da linha e o tempo por letra no Subir letra a letra', () => {
  const at = (fx: TextFx, local: number, text = 'um dois') => textFxFrame({ id: 'x', duration: 5, textFx: fx, text }, local, 6, 100)!;
  const w = (word: number) => ({ i: word * 2, n: 6, word, words: 2, ch: 'a', x: 0, y: 0 });
  it('sobe palavra por palavra, escondida embaixo da linha e sem ficar transparente', () => {
    const fx: TextFx = { in: { effect: 'lineRise' } };
    expect(fxDuration(fx.in!, 6, 2)).toBeCloseTo(0.7);
    const f = at(fx, 0.05);
    expect(f.glyph(w(1))).toBeNull();
    expect(f.glyph(w(0))).toMatchObject({ cut: true, alpha: 1 });
    expect(f.glyph(w(0))!.dy).toBeGreaterThan(60);
    // Letra por letra e sem o corte.
    const g = at({ in: { effect: 'lineRise', by: 'letter', cut: false } }, 0.05);
    expect(g.glyph(w(0))!.cut).toBeUndefined();
  });
  it('a saída desce para trás da linha', () => {
    const f = at({ out: { effect: 'lineFall' } }, 4.5);
    expect(f.glyph(w(0))!.dy).toBeGreaterThan(f.glyph(w(1))?.dy ?? 0);
    expect(f.glyph(w(0))!.cut).toBe(true);
  });
  it('Subir letra a letra: igual a antes sem opções; com elas, o tempo entre letras e o de cada uma', () => {
    expect(fxDuration({ effect: 'letterRise' }, 6)).toBe(0.9);
    expect(fxDuration({ effect: 'letterRise', gap: 0.2, each: 0.5 }, 6)).toBeCloseTo(1.5);
    expect(normalizePick({ effect: 'letterRise', overshoot: false, by: 'letter' }, 'in')).toEqual({ effect: 'letterRise', overshoot: false });
  });
});
