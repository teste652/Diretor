import { describe, expect, it } from 'vitest';
import {
  areaSizes,
  fallbackMetrics,
  keyframesLimits,
  KEYFRAMES_MIN,
  LANE_HEIGHT,
  parseSizes,
  PREVIEW_MIN,
  timelineHeight,
  timelineLimits,
  type TimelineMetrics,
} from '../src/renderer/areaSizes';

// Uma janela comum (1480 × 920): barra de ferramentas numa linha só.
const comum: TimelineMetrics = { windowHeight: 920, available: 798, timelineChrome: 62, ruler: 29, previewChrome: 70 };

describe('altura da linha do tempo', () => {
  it('nunca fica menor que a barra de ferramentas + 2 faixas', () => {
    const l = timelineLimits(comum);
    expect(l.min).toBeGreaterThanOrEqual(comum.timelineChrome + comum.ruler + 2 * LANE_HEIGHT);
    expect(timelineHeight(50, l)).toBe(l.min);
  });

  it('com a barra de ferramentas em duas linhas, o mínimo cresce junto', () => {
    expect(timelineLimits({ ...comum, timelineChrome: 100 }).min).toBe(timelineLimits(comum).min + 38);
  });

  it('nunca passa de 60% da janela', () => {
    const alta: TimelineMetrics = { windowHeight: 1400, available: 1270, timelineChrome: 62, ruler: 29, previewChrome: 70 };
    const l = timelineLimits(alta);
    expect(l.max).toBe(840);
    expect(timelineHeight(5000, l)).toBe(840);
  });

  it('deixa pelo menos 240 px para a imagem do vídeo', () => {
    const l = timelineLimits(comum);
    expect(comum.available - l.max - comum.previewChrome).toBeGreaterThanOrEqual(PREVIEW_MIN);
    expect(timelineHeight(5000, l)).toBe(l.max);
  });

  it('numa janela baixa demais para os dois limites, fica no mínimo da linha do tempo', () => {
    const baixa: TimelineMetrics = { windowHeight: 560, available: 438, timelineChrome: 100, ruler: 29, previewChrome: 110 };
    const l = timelineLimits(baixa);
    expect(l.max).toBe(l.min);
    expect(l.standard).toBe(l.min);
  });

  it('o padrão é um pouco menor que antes (era 32% da janela, até 300 px)', () => {
    const l = timelineLimits(comum);
    expect(l.standard).toBeLessThan(Math.min(0.32 * 920, 300));
    expect(l.standard).toBeGreaterThanOrEqual(l.min);
    expect(timelineHeight(undefined, l)).toBe(l.standard);
    // Numa tela grande, no máximo 264 px.
    expect(timelineLimits({ windowHeight: 1400, available: 1270, timelineChrome: 62, ruler: 29, previewChrome: 70 }).standard).toBe(264);
  });

  it('a altura escolhida vale dentro dos limites', () => {
    const l = timelineLimits(comum);
    expect(timelineHeight(300, l)).toBe(300);
  });

  it('antes de medir, os valores de uma janela comum dão limites que fazem sentido', () => {
    const l = timelineLimits(fallbackMetrics(900));
    expect(l.min).toBeLessThan(l.max);
    expect(l.standard).toBeGreaterThanOrEqual(l.min);
    expect(l.standard).toBeLessThanOrEqual(l.max);
  });
});

describe('janela de keyframes', () => {
  it('não passa da barra do alto e não some', () => {
    expect(keyframesLimits(600, 52)).toEqual({ min: KEYFRAMES_MIN, max: 540 });
    expect(keyframesLimits(120, 92).max).toBe(KEYFRAMES_MIN);
  });
});

describe('tamanhos guardados', () => {
  it('lê o que foi guardado e ignora lixo', () => {
    expect(parseSizes(null)).toEqual({});
    expect(parseSizes('não é json')).toEqual({});
    expect(parseSizes('[1,2]')).toEqual({});
    expect(parseSizes(JSON.stringify({ timeline: 280.4, keyframes: -3, wide: { left: 320, right: 'x' }, compact: {} }))).toEqual({ timeline: 280, wide: { left: 320 } });
  });

  it('guarda e tira valores (tirar volta ao padrão)', () => {
    let calls = 0;
    const off = areaSizes.subscribe(() => calls++);
    areaSizes.set({ timeline: 300, wide: { left: 320, right: 400 } });
    expect(areaSizes.get()).toEqual({ timeline: 300, wide: { left: 320, right: 400 } });
    areaSizes.set({ timeline: 300 });
    expect(calls).toBe(1);
    areaSizes.set({ timeline: undefined });
    expect(areaSizes.get()).toEqual({ wide: { left: 320, right: 400 } });
    expect(calls).toBe(2);
    areaSizes.set({ wide: undefined });
    off();
  });
});
