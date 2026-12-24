import { describe, expect, it } from 'vitest';
import { FpsMeter, fpsGrade, isPreviewQuality, nextAutoLevel, previewScale, quickScale, scaleLabel } from '../src/core/previewQuality';
import { createProject } from '../src/core/model';
import { renderFrame } from '../src/core/render';

describe('quickScale', () => {
  it('parada, mexendo: a menor escala que ainda enche a prévia na tela', () => {
    // Projeto 9:16 (1080 de largura) numa prévia de 300 px com o monitor em 125%: 375 px de tela.
    expect(quickScale(375, 1080)).toBe(0.5);
    expect(quickScale(250, 1080)).toBe(0.25);
    // 16:9 numa prévia larga: metade; em tela cheia ou com zoom dentro do quadro, o quadro inteiro.
    expect(quickScale(900, 1920)).toBe(0.5);
    expect(quickScale(1100, 1920)).toBe(1);
    expect(quickScale(4000, 1080)).toBe(1);
  });
  it('sem tamanho na tela (prévia escondida), o quadro inteiro', () => {
    expect(quickScale(0, 1080)).toBe(1);
    expect(quickScale(NaN, 1080)).toBe(1);
  });
});

describe('previewScale', () => {
  it('parada, sempre o quadro inteiro', () => {
    for (const q of ['auto', 'full', 'half', 'quarter'] as const) expect(previewScale(q, false, 0.25)).toBe(1);
  });
  it('tocando, segue a escolha; no Automático, o nível', () => {
    expect(previewScale('full', true, 0.25)).toBe(1);
    expect(previewScale('half', true, 0.25)).toBe(0.5);
    expect(previewScale('quarter', true, 0.5)).toBe(0.25);
    expect(previewScale('auto', true, 0.5)).toBe(0.5);
    expect(previewScale('auto', true, 0.25)).toBe(0.25);
  });
  it('nomes', () => {
    expect([1, 0.5, 0.25].map(scaleLabel)).toEqual(['máxima', 'média', 'leve']);
    expect(isPreviewQuality('half')).toBe(true);
    expect(isPreviewQuality('8k')).toBe(false);
  });
});

describe('nextAutoLevel', () => {
  it('desce para 1/4 quando a prévia entrega menos de 80% dos quadros', () => {
    expect(nextAutoLevel(0.5, 20, 30, 3000)).toBe(0.25);
    expect(nextAutoLevel(0.5, 25, 30, 3000)).toBe(0.5);
  });
  it('não julga no começo nem sem medida, e não sobe sozinho', () => {
    expect(nextAutoLevel(0.5, 10, 30, 800)).toBe(0.5);
    expect(nextAutoLevel(0.5, null, 30, 3000)).toBe(0.5);
    expect(nextAutoLevel(0.25, 30, 30, 9000)).toBe(0.25);
  });
});

describe('fpsGrade', () => {
  it('verde, amarelo e vermelho', () => {
    expect(fpsGrade(30, 30)).toBe('good');
    expect(fpsGrade(27, 30)).toBe('good');
    expect(fpsGrade(20, 30)).toBe('ok');
    expect(fpsGrade(10, 30)).toBe('bad');
  });
});

describe('FpsMeter', () => {
  it('conta só quadros novos, no último segundo', () => {
    const m = new FpsMeter();
    m.reset(0);
    // 60 Hz de desenho, 30 quadros novos por segundo: cada quadro aparece duas vezes.
    for (let i = 0; i < 120; i++) m.frame(i * (1000 / 60), Math.floor(i / 2));
    expect(m.fps(2000)).toBeCloseTo(30, 0);
  });
  it('quadros pulados baixam a conta', () => {
    const m = new FpsMeter();
    m.reset(0);
    for (let i = 0; i < 40; i++) m.frame(i * 50, i * 2);
    expect(m.fps(2000)).toBeCloseTo(20, 0);
  });
  it('sem amostra no primeiro meio segundo', () => {
    const m = new FpsMeter();
    m.reset(1000);
    m.frame(1100, 1);
    expect(m.fps(1300)).toBeNull();
    expect(m.elapsed(1300)).toBe(300);
  });
});

describe('renderFrame com escala', () => {
  /** Contexto de mentira: guarda as chamadas que interessam. */
  function fakeCtx() {
    const calls: { name: string; args: unknown[] }[] = [];
    const state: Record<string, unknown> = {};
    const ctx = new Proxy(state, {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        if (prop === 'measureText') return (s: string) => ({ width: s.length * 10 });
        return (...args: unknown[]) => calls.push({ name: prop, args });
      },
      set(target, prop: string, value) {
        target[prop] = value;
        if (prop === 'shadowBlur') calls.push({ name: 'shadowBlur', args: [value] });
        return true;
      },
    });
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
  }

  it('a prévia reduzida desenha o mesmo quadro em menos pixels (sombra junto)', () => {
    const p = createProject();
    const track = p.tracks.find((t) => t.kind === 'text')!;
    p.clips.push({
      kind: 'title',
      id: 't1',
      trackId: track.id,
      start: 0,
      duration: 2,
      text: 'OI',
      style: { fontFamily: 'Inter', fontSize: 100, fontWeight: 700, color: '#fff', align: 'center', shadow: true, background: null },
      props: {},
    } as never);
    const half = fakeCtx();
    renderFrame(half.ctx, p, 0.5, { getVideoFrame: () => null, scale: 0.5 });
    expect(half.calls.find((c) => c.name === 'setTransform')?.args).toEqual([0.5, 0, 0, 0.5, 0, 0]);
    expect(half.calls.find((c) => c.name === 'shadowBlur')?.args[0]).toBeCloseTo(6);
    const full = fakeCtx();
    renderFrame(full.ctx, p, 0.5, { getVideoFrame: () => null });
    expect(full.calls.find((c) => c.name === 'setTransform')?.args).toEqual([1, 0, 0, 1, 0, 0]);
    expect(full.calls.find((c) => c.name === 'shadowBlur')?.args[0]).toBeCloseTo(12);
  });
});
