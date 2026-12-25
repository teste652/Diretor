import { describe, expect, it } from 'vitest';
import { catchUpRate, pickTogether, StepMeter, Trim } from '../src/renderer/matchedShots';

const F = 1 / 60;
const row = (frames: number[], step = F, shift = 0) => ({ times: frames.map((n) => n * F + shift), step });

describe('o vídeo e o molde dele no mesmo quadro', () => {
  it('quem está na frente volta para o quadro que o atrasado mostra', () => {
    const { pick, together } = pickTogether([row([10, 11, 12]), row([12, 13, 14])], 60);
    expect(pick).toEqual([2, 0]);
    expect(together).toBe(true);
  });

  it('prévia lenta (quadros pulados) sem quadro em comum: avisa e fica com os mais perto', () => {
    const a = [0, 4, 8];
    const b = [2, 6, 9];
    const { pick, together } = pickTogether([row(a), row(b)], 60);
    expect(together).toBe(false);
    expect([a[pick[0]], b[pick[1]]]).toEqual([8, 9]);
  });

  it('um par certo de uns quadros atrás vale mais que o mais novo fora do lugar; um muito velho, não', () => {
    expect(pickTogether([row([5, 8]), row([5, 9])], 60)).toEqual({ pick: [0, 0], together: true });
    expect(pickTogether([row([0, 20]), row([0, 21])], 60).pick).toEqual([1, 1]);
  });

  it('o começo do clipe arredondado em milésimos não troca o quadro', () => {
    const { pick, together } = pickTogether([row([10, 11, 12], F, -0.00065), row([10, 11, 12], F, 0.00033)], 60);
    expect(pick).toEqual([2, 2]);
    expect(together).toBe(true);
  });

  it('vídeo de 30 com molde de 60, e projeto de 30 com vídeos de 60', () => {
    expect(pickTogether([row([10], 2 * F), row([11, 13])], 60)).toEqual({ pick: [0, 0], together: true });
    expect(pickTogether([row([10, 11]), row([11, 12])], 30)).toEqual({ pick: [1, 0], together: true });
  });

  it('descobre o quadro do arquivo mesmo com a prévia pulando quadros', () => {
    const m = new StepMeter();
    for (const gap of [5, 6, 5, 7, 6]) m.add(gap * F);
    expect(m.step).toBeCloseTo(F, 6);
    const slow = new StepMeter();
    for (let i = 0; i < 6; i++) slow.add(1 / 24);
    expect(slow.step).toBeCloseTo(1 / 24, 6);
  });

  it('alcança o vídeo em poucos quadros, em prévia lisa ou lenta, sem ficar indo e voltando', () => {
    for (const fps of [60, 20, 8]) {
      let diff = 0.15;
      for (let t = 0; t < 1.2; t += 1 / fps) diff -= (catchUpRate(1, diff, 1 / fps) - 1) / fps;
      expect(Math.abs(diff)).toBeLessThan(0.004);
    }
    expect(catchUpRate(2, 0.001, 0.016)).toBe(2);
    expect(catchUpRate(1, -5, 0.016)).toBeCloseTo(0.4);
  });

  it('o acerto fino tira a diferença que sobra com os relógios iguais, uma vez por olhada', () => {
    const trim = new Trim();
    for (let turn = 1; turn < 60; turn++) trim.add(F - trim.by, turn);
    expect(trim.by).toBeCloseTo(F, 4);
    const before = trim.by;
    trim.add(0.02, 59);
    trim.add(0.2, 60);
    expect(trim.by).toBe(before);
  });
});
