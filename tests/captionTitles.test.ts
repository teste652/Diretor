import { describe, expect, it } from 'vitest';
import { karaokeTimes } from '../src/core/captions';
import { type CaptionClip, type TitleClip } from '../src/core/model';
import { describeOp } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { layoutText } from '../src/core/render';
import { base, clip, fails, run } from './fixtures';

/** Um contexto que só mede (cada letra 10 px), para achar onde o texto fica no quadro. */
const measure = { measureText: (s: string) => ({ width: s.length * 10 }), font: '', letterSpacing: '0px' } as unknown as CanvasRenderingContext2D;

const withCaption = () =>
  run(base(), [
    { op: 'addClip', clip: { kind: 'caption', id: 'c2', text: 'only love can save us', start: 2, duration: 2.5, preset: 'palavra', emphasis: [1] } },
    { op: 'textEffect', clipId: 'c2', effect: 'letterFade' },
    { op: 'setProperty', clipId: 'c2', prop: 'y', value: -40 },
  ]);
const titles = (p: ReturnType<typeof base>) => p.clips.filter((c): c is TitleClip => c.kind === 'title' && c.id !== 't1').sort((a, b) => a.start - b.start);

describe('legenda em títulos', () => {
  it('por palavra: um título para cada uma, no tempo do karaokê, emendados, com o estilo e os efeitos da legenda', () => {
    const p = withCaption();
    const cap = clip(p, 'c2') as CaptionClip;
    const q = run(p, [{ op: 'captionToTitles', clipId: 'c2', id: 'lv' }]);
    expect(q.clips.some((c) => c.id === 'c2')).toBe(false);
    const ts = titles(q);
    expect(ts.map((t) => t.text)).toEqual(['only', 'love', 'can', 'save', 'us']);
    expect(ts.map((t) => t.id)).toEqual(['lv', 'lv_w1', 'lv_w2', 'lv_w3', 'lv_w4']);
    const times = karaokeTimes(cap);
    ts.forEach((t, i) => {
      expect(t.start).toBeCloseTo(2 + times[i]!, 2);
      // Uma termina onde a próxima começa; a última, no fim da legenda.
      expect(t.start + t.duration).toBeCloseTo(i < ts.length - 1 ? ts[i + 1]!.start : 4.5, 6);
      expect(t.textFx).toEqual({ in: { effect: 'letterFade' } });
      expect(t.style.fontFamily).toBe(cap.style.fontFamily);
    });
    // A palavra destacada vem na cor de destaque.
    expect(ts[1]!.style.color).toBe(cap.style.accent);
    expect(ts[0]!.style.color).toBe(cap.style.color);
  });

  it('o título fica onde a legenda estava na tela (a mesma altura)', () => {
    const p = withCaption();
    const cap = clip(p, 'c2') as CaptionClip;
    const capL = layoutText(measure, p, cap, 2.1);
    const q = run(p, [{ op: 'captionToTitles', clipId: 'c2', by: 'whole', id: 'lv' }]);
    const t = clip(q, 'lv') as TitleClip;
    expect(t.text).toBe('only love can save us');
    expect(t.emphasis).toEqual([1]);
    const tL = layoutText(measure, q, t, 2.1);
    expect(Math.abs(tL.cy - capL.cy)).toBeLessThan(2);
    expect(evalClipProp(t, 'y', t.start)).not.toBe(0);
  });

  it('um passo só de desfazer, nome claro e erros claros', () => {
    expect(describeOp({ op: 'captionToTitles', clipId: 'c2' })).toBe('Legenda em títulos (por palavra)');
    expect(describeOp({ op: 'captionToTitles', clipId: 'c2', by: 'whole' })).toBe('Legenda em título');
    expect(fails(base(), [{ op: 'captionToTitles', clipId: 't1' }])).toMatch(/não é uma legenda/);
    expect(fails(base(), [{ op: 'captionToTitles', clipId: 'c1', by: 'line' as never }])).toMatch(/by/);
    expect(fails(base(), [{ op: 'captionToTitles', clipId: 'c1', id: 't1' }])).toMatch(/Já existe/);
    // Uma palavra só: um título.
    const q = run(base(), [{ op: 'captionToTitles', clipId: 'c1', id: 'one' }]);
    expect((clip(q, 'one') as TitleClip).text).toBe('curta');
  });
});
