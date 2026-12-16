import { describe, expect, it } from 'vitest';
import {
  clampWin,
  clusterByPx,
  fmtSec,
  fmtVal,
  fullWin,
  isZoomed,
  MIN_WIN,
  niceStep,
  panWin,
  snapValue,
  spreadWin,
  timeTicks,
  valueRange,
  valueTicks,
  zoomWin,
} from '../src/renderer/keyframeView';

describe('zoom da área de keyframes', () => {
  it('aproxima com o tempo debaixo do cursor parado e não sai do clipe', () => {
    const w = zoomWin(fullWin(10), 10, 2, 2.5);
    expect(w.t1 - w.t0).toBeCloseTo(5);
    // 2,5 s estava a 25% da largura e continua a 25%.
    expect((2.5 - w.t0) / (w.t1 - w.t0)).toBeCloseTo(0.25);
    const edge = zoomWin(fullWin(10), 10, 4, 10);
    expect(edge.t1).toBeCloseTo(10);
    expect(edge.t1 - edge.t0).toBeCloseTo(2.5);
  });

  it('não aproxima além do zoom máximo nem afasta além do clipe inteiro', () => {
    let w = fullWin(8);
    for (let i = 0; i < 40; i++) w = zoomWin(w, 8, 2, 4);
    expect(w.t1 - w.t0).toBeCloseTo(MIN_WIN);
    for (let i = 0; i < 40; i++) w = zoomWin(w, 8, 0.5, 4);
    expect(w).toEqual({ t0: 0, t1: 8 });
    expect(isZoomed(w, 8)).toBe(false);
  });

  it('andar para os lados para nas pontas do clipe', () => {
    const w = { t0: 2, t1: 4 };
    expect(panWin(w, 10, 100)).toEqual({ t0: 8, t1: 10 });
    expect(panWin(w, 10, -100)).toEqual({ t0: 0, t1: 2 });
    expect(clampWin({ t0: -3, t1: 30 }, 6)).toEqual({ t0: 0, t1: 6 });
  });

  it('pontos grudados: a janela nova deixa eles separados e no meio', () => {
    const w = spreadWin([7.8, 7.85, 7.9], 8);
    expect(w.t0).toBeLessThan(7.8);
    expect(w.t1).toBeGreaterThanOrEqual(7.9);
    // Num trilho de 700 px, 0,05 s entre os pontos vira mais de 100 px.
    expect((0.05 / (w.t1 - w.t0)) * 700).toBeGreaterThan(100);
  });
});

describe('amontoados', () => {
  it('junta em cadeia os pontos a menos de 16 px e deixa os outros sozinhos', () => {
    const keys = [{ t: 0.5 }, { t: 7.8 }, { t: 7.85 }, { t: 7.9 }, { t: 3 }];
    const xOf = (t: number) => (t / 8) * 700;
    const c = clusterByPx(keys, xOf, 16);
    expect(c.map((x) => x.keys.map((k) => k.t))).toEqual([[0.5], [3], [7.8, 7.85, 7.9]]);
    expect(c[2].x).toBeCloseTo((xOf(7.8) + xOf(7.9)) / 2);
  });
});

describe('réguas e escala do gráfico', () => {
  it('traços do tempo com pelo menos 70 px entre os rótulos', () => {
    const { step, ticks } = timeTicks({ t0: 0, t1: 8 }, 700, 70);
    expect(step).toBe(1);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBe(8);
    const fine = timeTicks({ t0: 7.77, t1: 7.93 }, 700, 70);
    expect(fine.step).toBe(0.02);
    expect(fine.ticks[0]).toBeCloseTo(7.78);
  });

  it('valores e tempos com vírgula e a unidade da propriedade', () => {
    expect(fmtSec(7.8, 0.02)).toBe('7,8 s');
    expect(fmtSec(2, 1)).toBe('2 s');
    expect(fmtVal(-2445.4, 'px', 1)).toBe('-2445,4 px');
    expect(fmtVal(45, '°')).toBe('45°');
    expect(fmtVal(0.5, '')).toBe('0,5');
    expect(fmtVal(-0.0001, 'px')).toBe('0 px');
  });

  it('a escala tem folga e uma linha reta ganha uma faixa em volta', () => {
    const r = valueRange([0, 100]);
    expect(r.lo).toBeLessThan(0);
    expect(r.hi).toBeGreaterThan(100);
    const flat = valueRange([50, 50]);
    expect(flat.hi - flat.lo).toBeGreaterThan(1);
    expect(niceStep(106)).toBe(100);
    expect(niceStep(0.3)).toBe(0.25);
    expect(valueTicks(-255, 170, 4).ticks).toEqual([-200, -100, 0, 100]);
  });

  it('o valor arrastado fica no passo da propriedade e dentro dos limites', () => {
    expect(snapValue(12.6, 1)).toBe(13);
    expect(snapValue(0.4567, 0.01, 0, 1)).toBe(0.46);
    expect(snapValue(1.4, 0.01, 0, 1)).toBe(1);
  });
});
