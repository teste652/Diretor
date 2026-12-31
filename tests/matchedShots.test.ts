import { describe, expect, it } from 'vitest';
import { catchUpRate, FrameClock, framesShowing, Pace, pickTogether, StepMeter, Trim } from '../src/renderer/matchedShots';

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

describe('o quadro do projeto que vai com o quadro do vídeo', () => {
  const T = 1 / 30;

  it('vídeo de 30 num projeto de 60: cada quadro do arquivo vale por dois', () => {
    expect(framesShowing(10 * T, T, (t) => t, 20.4 / 60, 60)).toEqual([20, 21]);
    // O vídeo atrás ou na frente do relógio: procura para os dois lados.
    expect(framesShowing(10 * T, T, (t) => t, 25 / 60, 60)).toEqual([20, 21]);
    expect(framesShowing(10 * T, T, (t) => t, 14 / 60, 60)).toEqual([20, 21]);
  });

  it('tempos do arquivo arredondados em milésimos não trocam o quadro', () => {
    for (let k = 1; k < 90; k++) expect(framesShowing(Math.round(k * T * 1000) / 1000, T, (t) => t, (2 * k) / 60, 60)[0]).toBe(2 * k);
  });

  it('câmera lenta e clipe que começa no meio do arquivo', () => {
    const src = (t: number) => 2 + (t - 1) * 0.5;
    const [lo, hi] = framesShowing(2 + 3 * T, T, src, 1.2, 60);
    expect([lo, hi]).toEqual([72, 75]);
  });

  it('acelerado que pula o quadro do arquivo: o quadro do projeto mais perto', () => {
    // A 4x, o quadro n pede o quadro 8n do arquivo de 120.
    const src = (t: number) => t * 4;
    expect(framesShowing(17 / 120, 1 / 120, src, 0.05, 60)).toEqual([2, 2]);
    expect(framesShowing(23 / 120, 1 / 120, src, 0.05, 60)).toEqual([3, 3]);
  });

  it('com o vídeo atrasado, nunca sai do quadro dele e continua andando de um em um', () => {
    const clock = new FrameClock();
    const seen: number[] = [];
    for (let i = 0; i < 240; i++) {
      // O vídeo mostra o que era para estar na tela 40 ms atrás.
      const now = 1 + i / 60 + 0.003 * Math.sin(i * 1.7);
      const k = Math.floor((1 + i / 60 - 0.04) * 30 + 1e-6);
      const n = clock.at(now, [2 * k, 2 * k + 1], 60);
      expect(n === 2 * k || n === 2 * k + 1).toBe(true);
      seen.push(n);
    }
    const steps = seen.slice(20).map((n, i, a) => (i ? n - a[i - 1] : 1));
    expect(steps.filter((d) => d !== 1)).toEqual([]);
  });

  it('sem vídeo, segue o relógio em quadros inteiros, sem repetir nem pular na beirada', () => {
    const clock = new FrameClock();
    const seen = Array.from({ length: 200 }, (_, i) => clock.at(i / 60 + 0.002 * (i % 2 ? 1 : -1) + 0.0001, null, 60));
    const steps = seen.slice(60).map((n, i, a) => (i ? n - a[i - 1] : 1));
    expect(steps.filter((d) => d !== 1)).toEqual([]);
    expect(Math.abs(seen.at(-1)! - 199)).toBeLessThanOrEqual(1);
  });

  it('o atraso de um vídeo não fica para a cena sem vídeo', () => {
    const clock = new FrameClock();
    for (let i = 0; i < 30; i++) clock.at(i / 60, [Math.max(0, i - 12), Math.max(0, i - 12)], 60);
    expect(Math.abs(clock.at(30 / 60, null, 60) - 30)).toBeLessThanOrEqual(1);
  });

  it('o passo do arquivo sai certo mesmo com dois elementos dele em pontos diferentes', () => {
    const pace = new Pace();
    for (let k = 0; k < 12; k++) {
      pace.see(k * T);
      pace.see(3 + k * T);
    }
    for (let k = 12; k < 24; k += 1 + (k % 3)) pace.see(k * T);
    expect(pace.step).toBeCloseTo(T, 6);
  });
});
