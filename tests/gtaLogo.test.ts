import { afterEach, describe, expect, it } from 'vitest';
import { setUserFonts } from '../src/core/fonts';
import { parseProject, type TitleClip } from '../src/core/model';
import { reframeProject } from '../src/core/reframe';
import { renderFrame, textOutlineReach, textOutlines } from '../src/core/render';
import { normalizePick } from '../src/core/textFx';
import { gradientStops } from '../src/core/textFxRender';
import { GTA_LOGO, templateIds } from '../src/core/titles';
import { base, clip, fails, run } from './fixtures';

/** Um contexto de mentira que guarda as chamadas, com a cor e a espessura do traço e as paradas dos degradês. */
function fakeCtx() {
  const calls: { name: string; args: unknown[]; stroke?: unknown; width?: unknown; fill?: unknown }[] = [];
  const gradients: [number, string][][] = [];
  const state: Record<string, unknown> = { globalAlpha: 1 };
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (prop === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (prop === 'createLinearGradient') {
        return () => {
          const stops: [number, string][] = [];
          gradients.push(stops);
          return { addColorStop: (at: number, c: string) => stops.push([at, c]) };
        };
      }
      return (...args: unknown[]) => calls.push({ name: prop, args, stroke: target.strokeStyle, width: target.lineWidth, fill: target.fillStyle });
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, gradients };
}

const title = (p: ReturnType<typeof base>, id = 't1') => clip(p, id) as TitleClip;
const strokes = (calls: ReturnType<typeof fakeCtx>['calls']) => calls.filter((c) => c.name === 'strokeText').map((c) => [c.stroke, c.width]);

describe('contorno de fora (stroke2)', () => {
  it('os contornos vão de fora para dentro: o de fora passa o primeiro pela espessura dele', () => {
    expect(textOutlines({ stroke: '#ffb347', strokeWidth: 3, stroke2: '#2a0a3c', stroke2Width: 7 } as TitleClip['style'])).toEqual([
      { color: '#2a0a3c', width: 20 },
      { color: '#ffb347', width: 6 },
    ]);
    // Só o de fora: vira um contorno comum. Sem nenhum: nada.
    expect(textOutlines({ stroke2: '#000', stroke2Width: 4 } as TitleClip['style'])).toEqual([{ color: '#000', width: 8 }]);
    expect(textOutlines({ stroke: '', strokeWidth: 4, stroke2: '', stroke2Width: 4 } as TitleClip['style'])).toEqual([]);
    expect(textOutlineReach({ stroke: '#fff', strokeWidth: 3, stroke2: '#000', stroke2Width: 7 } as TitleClip['style'])).toBe(10);
  });

  it('pela operação: cor e espessura (padrão pelo tamanho da letra), "" tira; o desenho faz os dois traços', () => {
    const p = run(base(), [{ op: 'updateClip', clipId: 't1', set: { style: { stroke: '#ffffff', strokeWidth: 2, stroke2: '#2a0a3c' } } }]);
    const st = title(p).style;
    expect(st.stroke2).toBe('#2a0a3c');
    expect(st.stroke2Width).toBe(Math.max(2, Math.round(st.fontSize * 0.06)));
    const f = fakeCtx();
    renderFrame(f.ctx, p, 1, { getVideoFrame: () => null });
    expect(strokes(f.calls)).toEqual([
      ['#2a0a3c', (2 + st.stroke2Width!) * 2],
      ['#ffffff', 4],
    ]);
    // Tirar: o de sempre continua.
    const q = run(p, [{ op: 'updateClip', clipId: 't1', set: { style: { stroke2: '' } } }]);
    const g = fakeCtx();
    renderFrame(g.ctx, q, 1, { getVideoFrame: () => null });
    expect(strokes(g.calls)).toEqual([['#ffffff', 4]]);
  });

  it('recusa cor e espessura erradas; abre do disco e acompanha a troca de tamanho do vídeo', () => {
    expect(fails(base(), [{ op: 'updateClip', clipId: 't1', set: { style: { stroke2: 'nada de cor!' } } }])).toMatch(/stroke2/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 't1', set: { style: { stroke2: '#000', stroke2Width: 99 } } }])).toMatch(/stroke2Width/);
    const p = run(base(), [{ op: 'updateClip', clipId: 't1', set: { style: { stroke2: '#000000', stroke2Width: 8 } } }]);
    expect(title(parseProject(JSON.parse(JSON.stringify(p)))).style).toMatchObject({ stroke2: '#000000', stroke2Width: 8 });
    reframeProject(p, p.settings.width / 2, p.settings.height / 2);
    expect(title(p).style.stroke2Width).toBe(4);
  });
});

describe('degradê de várias cores (Suavizar cores)', () => {
  it('as paradas: 100 = a mistura toda (como antes), 0 = faixas de corte seco, no meio a troca ocupa a parte pedida', () => {
    expect(gradientStops(['#a', '#b'])).toEqual([
      [0, '#a'],
      [1, '#b'],
    ]);
    expect(gradientStops(['#a', '#b', '#c'], 100)).toEqual([
      [0, '#a'],
      [0.5, '#b'],
      [1, '#c'],
    ]);
    expect(gradientStops(['#a', '#b', '#c'], 0)).toEqual([
      [0, '#a'],
      [0.25, '#a'],
      [0.25, '#b'],
      [0.5, '#b'],
      [0.75, '#b'],
      [0.75, '#c'],
      [1, '#c'],
    ]);
    // 4 cores com 82%: cada troca ocupa 82% do caminho; a cor pura, 9% de cada lado.
    const st = gradientStops(['#1', '#2', '#3', '#4'], 82);
    expect(st[1]![0]).toBeCloseTo(0.03, 5);
    expect(st[2]![0]).toBeCloseTo(1 / 3 - 0.03, 5);
    expect(st.at(-1)).toEqual([1, '#4']);
    expect(st.every((s, i) => i === 0 || s[0] >= st[i - 1]![0])).toBe(true);
  });

  it('soft fica só no degradê e abaixo de 100 (100 = o padrão, não guarda)', () => {
    expect(normalizePick({ effect: 'gradient', colors: ['#f00', '#0f0'], soft: 82 }, 'look')).toEqual({ effect: 'gradient', colors: ['#f00', '#0f0'], soft: 82 });
    expect(normalizePick({ effect: 'gradient', soft: 100 }, 'look')).toEqual({ effect: 'gradient' });
    expect(normalizePick({ effect: 'holo', soft: 50 }, 'look')).toEqual({ effect: 'holo' });
  });

  it('pela operação textEffect: as cores de baixo e o soft; trocar de efeito leva o soft embora; erros claros', () => {
    const p = run(base(), [{ op: 'textEffect', clipId: 't1', effect: 'gradient', colors: GTA_LOGO.colors, soft: 82 }]);
    expect(title(p).textFx?.look).toEqual({ effect: 'gradient', colors: GTA_LOGO.colors, soft: 82 });
    // Mudar só a cor mantém o soft.
    const q = run(p, [{ op: 'textEffect', clipId: 't1', effect: 'gradient', colors: ['#000000'] }]);
    expect(title(q).textFx?.look).toEqual({ effect: 'gradient', colors: ['#000000'], soft: 82 });
    expect(title(run(q, [{ op: 'textEffect', clipId: 't1', effect: 'holo' }])).textFx?.look).toEqual({ effect: 'holo' });
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'holo', soft: 50 }])).toMatch(/só no Degradê/);
    expect(fails(base(), [{ op: 'textEffect', clipId: 't1', effect: 'gradient', soft: 150 }])).toMatch(/soft/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 't1', set: { textFx: { look: { effect: 'chrome', soft: 10 } } } }])).toMatch(/só no Degradê/);
  });

  it('o desenho usa a cor do texto em cima e as outras descendo, com a mistura pedida', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 't1', set: { style: { color: '#5b63ee' } } },
      { op: 'textEffect', clipId: 't1', effect: 'gradient', colors: GTA_LOGO.colors, soft: 82 },
    ]);
    const f = fakeCtx();
    renderFrame(f.ctx, p, 1, { getVideoFrame: () => null });
    expect(f.gradients).toHaveLength(1);
    expect(f.gradients[0]).toEqual(gradientStops(['#5b63ee', ...GTA_LOGO.colors], 82));
  });
});

describe('modelo Logo GTA VI', () => {
  afterEach(() => setUserFonts([]));

  it('degradê de 4 cores com Suavizar 82, contorno fino claro e grosso escuro, subindo letra a letra', () => {
    const p = run(base(), [{ op: 'addTemplate', template: 'logoGta', id: 'gta' }]);
    const c = title(p, templateIds('gta').main);
    expect(c.text).toBe('VI');
    expect(c.style).toMatchObject({ fontFamily: 'Anton', color: '#5b63ee', caps: true, stroke: GTA_LOGO.inner, stroke2: GTA_LOGO.outer });
    expect(c.style.stroke2Width!).toBeGreaterThan(c.style.strokeWidth!);
    expect(c.textFx).toEqual({ in: { effect: 'letterCurve' }, look: { effect: 'gradient', colors: GTA_LOGO.colors, soft: GTA_LOGO.soft } });
    // A cor do modelo é a de cima; o texto pedido vale.
    const q = run(base(), [{ op: 'addTemplate', template: 'logoGta', id: 'gta', text: 'Vice', accent: '#ff0000' }]);
    expect(title(q, 'gta')).toMatchObject({ text: 'Vice', style: { color: '#ff0000' } });
  });

  it('com a Pricedown na pasta Fontes, usa ela (no peso que ela tem)', () => {
    setUserFonts([{ family: 'Pricedown', weights: [900], kind: 'display', latinOnly: true }]);
    const p = run(base(), [{ op: 'addTemplate', template: 'logoGta', id: 'gta' }]);
    expect(title(p, 'gta').style).toMatchObject({ fontFamily: 'Pricedown', fontWeight: 900 });
  });
});
