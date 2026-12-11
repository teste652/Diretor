// Recursos de motion design para a IA (e para quem edita à mão): texto numa linha só, espaço entre letras, altura da
// linha, brilho, título de duas cores, forma com degradê, contorno e desfoque, animações de letreiro e piscar, e os
// modelos "palavra por palavra" e "letreiro".
import { describe, expect, it } from 'vitest';
import { type Project, type ShapeClip, type TitleClip, createProject, parseProject } from '../src/core/model';
import { applyOps, ANIMATION_PRESETS } from '../src/core/operations';
import { layoutText } from '../src/core/render';
import { repeatPhrase, TITLE_TEMPLATES, wordId } from '../src/core/titles';
import { clip, fails, run } from './fixtures';

const measure = { font: '', measureText: (s: string) => ({ width: s.length * 10 }) } as unknown as CanvasRenderingContext2D;
const project = (w = 1080, h = 1920): Project => {
  const p = createProject();
  p.settings = { width: w, height: h, fps: 30 };
  return p;
};
const title = (style: Record<string, unknown>, text = 'UMA FRASE BEM LONGA QUE PASSA DA LARGURA DO QUADRO COM CERTEZA ABSOLUTA') =>
  run(project(400, 400), [{ op: 'addClip', clip: { kind: 'title', id: 't', text, start: 0, duration: 3, style } }]);
const kfs = (p: Project, id: string, prop: string) => clip(p, id).props[prop]?.keyframes ?? [];

describe('texto de motion design', () => {
  it('wrap false deixa o texto numa linha só; lineHeight muda a altura da linha', () => {
    const wrapped = title({});
    expect(layoutText(measure, wrapped, clip(wrapped, 't') as TitleClip, 1).lines.length).toBeGreaterThan(1);
    const line = title({ wrap: false, lineHeight: 0.9 });
    const L = layoutText(measure, line, clip(line, 't') as TitleClip, 1);
    expect(L.lines).toHaveLength(1);
    expect(L.lineHeight).toBeCloseTo((clip(line, 't') as TitleClip).style.fontSize * 0.9);
  });

  it('aceita letterSpacing, glow e palavras destacadas no título, e guarda ao abrir de novo', () => {
    const p = title({ wrap: false, letterSpacing: 6, glow: '#ff2e88', accent: '#ffe14d' }, 'NOVO MÉTODO');
    const q = run(p, [{ op: 'updateClip', clipId: 't', set: { emphasis: [0] } }]);
    const again = parseProject(JSON.parse(JSON.stringify(q)));
    expect(clip(again, 't')).toMatchObject({ emphasis: [0], style: { wrap: false, letterSpacing: 6, glow: '#ff2e88' } });
    expect(layoutText(measure, again, clip(again, 't') as TitleClip, 1).emphasis).toEqual([0]);
  });

  it('recusa valores fora do lugar', () => {
    const p = title({});
    expect(fails(p, [{ op: 'updateClip', clipId: 't', set: { style: { lineHeight: 9 } } }])).toMatch(/lineHeight/);
    expect(fails(p, [{ op: 'updateClip', clipId: 't', set: { style: { wrap: 'não' as never } } }])).toMatch(/wrap/);
    expect(fails(p, [{ op: 'updateClip', clipId: 't', set: { style: { glow: 'cor ruim!' } } }])).toMatch(/brilho/);
  });
});

describe('formas de motion design', () => {
  const shape = (extra: Record<string, unknown>) =>
    run(project(), [{ op: 'addClip', clip: { kind: 'shape', id: 's', start: 0, duration: 3, shape: { type: 'ellipse', width: 400, height: 400, color: '#ff5a1f', ...extra } } }]);

  it('degradê, contorno, vazado e desfoque ficam na forma (e saem ao abrir de novo iguais)', () => {
    const p = shape({ color2: '#7b2fff', angle: 45, stroke: '#ffe14d', strokeWidth: 10, hollow: true, blur: 120 });
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect((clip(again, 's') as ShapeClip).shape).toMatchObject({ color2: '#7b2fff', angle: 45, stroke: '#ffe14d', strokeWidth: 10, hollow: true, blur: 120 });
  });

  it('contorno sem espessura ganha uma; "" tira o degradê', () => {
    const p = shape({ stroke: '#fff' });
    expect((clip(p, 's') as ShapeClip).shape.strokeWidth).toBe(8);
    const q = run(shape({ color2: '#000' }), [{ op: 'updateClip', clipId: 's', set: { shape: { color2: '' } } }]);
    expect((clip(q, 's') as ShapeClip).shape.color2).toBeUndefined();
  });

  it('recusa desfoque e contorno fora do lugar', () => {
    const p = shape({});
    expect(fails(p, [{ op: 'updateClip', clipId: 's', set: { shape: { blur: 999 } } }])).toMatch(/desfoque/);
    expect(fails(p, [{ op: 'updateClip', clipId: 's', set: { shape: { strokeWidth: -1 } } }])).toMatch(/contorno/);
  });
});

describe('animações de letreiro e piscar', () => {
  const base = () => run(project(), [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'OI', start: 0, duration: 4 } }]);

  it('correr anda sem parar no trecho todo, para o lado pedido', () => {
    const up = run(base(), [{ op: 'animate', clipId: 't', preset: 'driftUp' }]);
    const ys = kfs(up, 't', 'y');
    expect(ys[0].v).toBeGreaterThan(ys[ys.length - 1].v);
    expect(ys[ys.length - 1].t).toBe(4);
    const right = run(base(), [{ op: 'animate', clipId: 't', preset: 'driftRight' }]);
    const xs = kfs(right, 't', 'x');
    expect(xs[0].v).toBeLessThan(xs[xs.length - 1].v);
  });

  it('atravessar para cima sai do quadro', () => {
    const p = run(base(), [{ op: 'animate', clipId: 't', preset: 'crossUp' }]);
    expect(kfs(p, 't', 'y').map((k) => k.v)).toEqual([1920, -1920]);
  });

  it('piscar liga e desliga em degraus e termina visível', () => {
    const p = run(base(), [{ op: 'animate', clipId: 't', preset: 'blink', start: 1 }]);
    const op = kfs(p, 't', 'opacity');
    expect(op.length).toBeGreaterThan(4);
    expect(op.some((k) => k.v === 0)).toBe(true);
    expect(op[op.length - 1].v).toBe(1);
    expect(op.slice(0, -1).every((k) => k.ease === 'hold')).toBe(true);
    expect(ANIMATION_PRESETS.find((a) => a.name === 'blink')?.label).toBe('Piscar');
  });
});

describe('modelos de tipografia cinética', () => {
  it('palavra por palavra: uma camada por palavra, em sequência, alternando as cores', () => {
    const p = run(project(), [{ op: 'addTemplate', template: 'palavras', id: 'k', text: 'ISSO VAI MUDAR', at: 1, accent: '#ffe14d' }]);
    const words = [0, 1, 2].map((i) => clip(p, wordId('k', i)) as TitleClip);
    expect(words.map((w) => w.text)).toEqual(['ISSO', 'VAI', 'MUDAR']);
    expect(words[1].start).toBeGreaterThan(words[0].start);
    expect(words[0].start).toBe(1);
    expect(words[1].style.color).toBe('#ffe14d');
    expect(words[0].props.scale?.keyframes.length).toBeGreaterThan(0);
  });

  it('letreiro vertical: duas colunas giradas, correndo em sentidos opostos, numa linha só', () => {
    const p = run(project(), [{ op: 'addTemplate', template: 'letreiro', id: 'l', text: 'EDITA', text2: 'POSTA', vertical: true, duration: 5 }]);
    const a = clip(p, 'l') as TitleClip;
    const b = clip(p, 'l_2') as TitleClip;
    expect(a.style.wrap).toBe(false);
    expect(a.text.length).toBeGreaterThan(40);
    expect(a.props.rotZ.value).toBe(-90);
    expect(b.props.rotZ.value).toBe(90);
    const dir = (c: TitleClip) => Math.sign(c.props.y.keyframes.at(-1)!.v - c.props.y.keyframes[0].v);
    expect(dir(a)).toBe(-dir(b));
  });

  it('letreiro em fileiras: três fileiras, a do meio preenchida', () => {
    const p = run(project(1920, 1080), [{ op: 'addTemplate', template: 'letreiro', id: 'l', text: 'VENDA' }]);
    expect(['l', 'l_2', 'l_3'].map((id) => !!p.clips.find((c) => c.id === id))).toEqual([true, true, true]);
    expect(fails(p, [{ op: 'addTemplate', template: 'chamada', vertical: true }])).toMatch(/letreiro/);
  });

  it('a frase se repete com separador e os modelos novos estão na galeria', () => {
    expect(repeatPhrase('A', 9)).toBe('A • A • A');
    expect(repeatPhrase('A •', 5)).toBe('A • A •');
    expect(TITLE_TEMPLATES.map((t) => t.id)).toEqual(expect.arrayContaining(['palavras', 'letreiro']));
    expect(() => applyOps(project(), [{ op: 'addTemplate', template: 'palavras' }])).not.toThrow();
  });
});
