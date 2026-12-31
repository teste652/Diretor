import { describe, expect, it } from 'vitest';
import { settle } from '../src/core/attach';
import { layerOrder } from '../src/core/layers';
import { lookClip } from '../src/core/look';
import { createProject, parseProject, type Project, type ShapeClip, type TitleClip } from '../src/core/model';
import { fontWeight, weightBefore500 } from '../src/core/fonts';
import { applyOps, type Op, OpValidationError } from '../src/core/operations';
import { colorToNum } from '../src/core/properties';
import { type DrawItem, drawItemsAt } from '../src/core/render';
import { rangeKey } from '../src/core/renderCache';
import { colorRuns, setLetters, type WordStyle } from '../src/core/words';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const fails = (p: Project, op: Op) => {
  try {
    applyOps(p, [op]);
  } catch (e) {
    return (e as OpValidationError).errors.map((x) => x.message).join(' | ');
  }
  return '';
};
const add = (kind: 'shape' | 'title', id: string, start = 0, duration = 4, extra: object = {}): Op =>
  ({ op: 'addClip', clip: { kind, id, start, duration, ...(kind === 'shape' ? { shape: { type: 'rect', width: 500, height: 300, color: '#ff0000' } } : { text: id }), ...extra } }) as Op;
const group = (ids: string[], id: string): Op => ({ op: 'group', clipIds: ids, id }) as Op;
const upd = (clipId: string, set: object): Op => ({ op: 'updateClip', clipId, set }) as Op;
const show = (list: DrawItem[]): unknown[] => list.map((l) => (l.kind === 'group' ? show(l.items) : l.kind === 'clip' ? l.clip.id : l.kind));
const order = (p: Project, t = 1) => show(drawItemsAt(settle(p, t), t));
const title = (p: Project, id: string) => p.clips.find((c) => c.id === id) as TitleClip;
const saved = (p: Project) => parseProject(JSON.parse(JSON.stringify(p)));

describe('grupos que se misturam na ordem das camadas', () => {
  const cards = run(createProject(), [add('shape', 'a'), add('shape', 'b'), add('title', 'ta'), add('title', 'tb')]);
  const grouped = run(cards, [group(['a', 'ta'], 'ga'), group(['b', 'tb'], 'gb')]);

  it('as camadas de cada grupo novo ficam seguidas, no lugar da que está mais embaixo', () => {
    expect(order(cards)).toEqual(['a', 'b', 'ta', 'tb']);
    expect(order(grouped)).toEqual(['a', 'ta', 'b', 'tb']);
    expect(order(saved(grouped))).toEqual(['a', 'ta', 'b', 'tb']);
    // Uma forma nova continua nascendo por cima dos cartões.
    expect(order(run(grouped, [add('shape', 'c')]))).toEqual(['a', 'ta', 'b', 'tb', 'c']);
  });
  it('meio transparente, cada grupo entra no quadro como uma peça só', () => {
    const p = run(grouped, [
      { op: 'setProperty', clipId: 'ga', prop: 'opacity', value: 0.5 },
      { op: 'setProperty', clipId: 'gb', prop: 'opacity', value: 0.5 },
    ]);
    expect(order(p)).toEqual([['a', 'ta'], ['b', 'tb']]);
  });
  it('um grupo de projeto de antes continua na ordem da faixa, e o botão junta e solta', () => {
    const raw = JSON.parse(JSON.stringify(grouped));
    for (const c of raw.clips) if (c.group) delete c.group.together;
    const old = parseProject(raw);
    expect(order(old)).toEqual(['a', 'b', 'ta', 'tb']);
    const on = run(old, [{ op: 'setGroupLook', clipId: 'ga', together: true }]);
    expect(order(on)).toEqual(['a', 'ta', 'b', 'tb']);
    expect(order(run(on, [{ op: 'setGroupLook', clipId: 'ga', together: false }]))).toEqual(['a', 'b', 'ta', 'tb']);
    expect(fails(old, { op: 'setGroupLook', clipId: 'ga', together: 'sim' as never })).toMatch(/together deve ser true/);
  });
  it('a ordem não pula quando uma camada do grupo começa depois das outras', () => {
    const p = run(createProject(), [add('shape', 'a', 2, 2), add('shape', 'b'), add('title', 'ta'), add('title', 'tb'), group(['a', 'ta'], 'ga'), group(['b', 'tb'], 'gb')]);
    expect(order(p, 1)).toEqual(['ta', 'b', 'tb']);
    expect(order(p, 3)).toEqual(['a', 'ta', 'b', 'tb']);
  });
  it('grupo dentro de grupo, nível do grupo e nível de dentro', () => {
    const nested = run(grouped, [add('shape', 'c'), add('title', 'tc'), group(['ga', 'c', 'tc'], 'fora')]);
    expect(order(nested)).toEqual(['a', 'ta', 'c', 'tc', 'b', 'tb']);
    expect(order(run(grouped, [upd('ga', { level: 1 })]))).toEqual(['b', 'tb', 'a', 'ta']);
    expect(order(run(grouped, [upd('a', { level: 2 })]))).toEqual(['ta', 'a', 'b', 'tb']);
  });
  it('a aba Camadas mostra cada grupo junto, e o trecho preparado é refeito quando ela muda', () => {
    const list = grouped.clips.filter((c) => !(c as ShapeClip).group).sort(layerOrder(grouped)).map((c) => c.id);
    // (Na mesma faixa e no mesmo começo, a aba lista pelo nome: o que importa é cada texto vir junto do cartão dele.)
    expect(list).toEqual(['ta', 'a', 'tb', 'b']);
    const loose = run(grouped, [{ op: 'setGroupLook', clipId: 'ga', together: false }, { op: 'setGroupLook', clipId: 'gb', together: false }]);
    expect(rangeKey(loose, 0, 1)).not.toBe(rangeKey(grouped, 0, 1));
  });
});

describe('cor em só algumas letras', () => {
  const base = run(createProject(), [add('title', 't', 0, 4, { text: 'use o Map(IA), hoje' })]);

  it('guarda, salva, muda a chave do trecho e tira', () => {
    const p = run(base, [upd('t', { words: [{ i: 2, color: '#a59fff', letters: [{ from: 3, to: 6, color: '#ffd166' }] }] })]);
    const words = [{ i: 2, color: '#a59fff', letters: [{ from: 3, to: 6, color: '#ffd166' }] }];
    expect(title(p, 't').words).toEqual(words);
    expect(title(saved(p), 't').words).toEqual(words);
    expect(rangeKey(p, 0, 1)).not.toBe(rangeKey(base, 0, 1));
    expect(fails(base, upd('t', { words: [{ i: 2, letters: [{ from: 3, to: 1, color: '#ffffff' }] }] }))).toMatch(/letters: lista/);
  });
  it('parte a palavra em pedaços da mesma cor, sem mudar o texto dela', () => {
    const runs = colorRuns('Map(IA),', { i: 0, color: '#aaaaaa', letters: [{ from: 3, to: 6, color: '#ffd166' }] });
    expect(runs).toEqual([
      { text: 'Map', before: '', color: '#aaaaaa' },
      { text: '(IA)', before: 'Map', color: '#ffd166' },
      { text: ',', before: 'Map(IA)', color: '#aaaaaa' },
    ]);
    expect(colorRuns('Map', undefined)).toEqual([{ text: 'Map', before: '' }]);
  });
  it('escolher letras na tela junta as vizinhas, e a palavra volta ao normal', () => {
    let w: WordStyle[] = setLetters([{ i: 1, weight: 800 }], 1, [2, 0, 1], '#ff0000');
    expect(w).toEqual([{ i: 1, weight: 800, letters: [{ from: 0, to: 2, color: '#ff0000' }] }]);
    w = setLetters(w, 1, [1], '#00ff00');
    expect(w[0].letters).toHaveLength(3);
    expect(setLetters(w, 1, [0, 1, 2], null)).toEqual([{ i: 1, weight: 800 }]);
    expect(setLetters(undefined, 0, [0], null)).toEqual([]);
  });
});

describe('cor de destaque com keyframe', () => {
  it('muda no tempo junto com a cor do texto', () => {
    const p = run(createProject(), [
      add('title', 't', 0, 4, { emphasis: [0], style: { color: '#23222b', accent: '#4f46e5' } }),
      { op: 'setKeyframe', clipId: 't', prop: 'accentColor', t: 0, v: '#000000' as never, ease: 'linear' },
      { op: 'setKeyframe', clipId: 't', prop: 'accentColor', t: 2, v: '#ffffff' as never, ease: 'linear' },
    ]);
    const at = (t: number) => lookClip(title(saved(p), 't'), t).style.accent;
    expect(at(0)).toBe('#000000');
    expect(at(2)).toBe('#ffffff');
    expect(colorToNum(at(1)!)).not.toBe(colorToNum('#000000'));
    expect(lookClip(title(p, 't'), 1).style.color).toBe('#23222b');
  });
});

describe('peso 500', () => {
  it('existe nas três fontes, e o texto de um projeto de antes continua no peso que mostrava', () => {
    for (const f of ['Inter', 'Montserrat', 'Poppins']) expect(fontWeight(f, 500)).toBe(500);
    expect([450, 499, 500, 550, 600].map((w) => weightBefore500('Inter', w))).toEqual([400, 400, 600, 600, 600]);
    expect(weightBefore500('Sora', 500)).toBe(500);
    const p = run(createProject(), [add('title', 't', 0, 4, { text: 'um dois', style: { fontFamily: 'Montserrat', fontWeight: 500 }, words: [{ i: 1, weight: 500 }] })]);
    expect(title(saved(p), 't')).toMatchObject({ style: { fontWeight: 500 }, words: [{ i: 1, weight: 500 }] });
    const raw = JSON.parse(JSON.stringify(p));
    delete raw.weight500;
    expect(title(parseProject(raw), 't')).toMatchObject({ style: { fontWeight: 600 }, words: [{ i: 1, weight: 600 }] });
  });
});
