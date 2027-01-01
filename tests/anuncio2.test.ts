import { describe, expect, it } from 'vitest';
import { settle } from '../src/core/attach';
import { relinkClips, snapshotClips, snapshotMedia } from '../src/core/clipboard';
import { keysText, parseKeys } from '../src/core/keyText';
import { createProject, type Layer3DClip, type MediaItem, type Project, type ShapeClip, type TitleClip } from '../src/core/model';
import { applyOps, OpValidationError, type Op } from '../src/core/operations';
import { colorToNum, evalClipProp } from '../src/core/properties';
import { type DrawItem, drawItemsAt, layerQuad } from '../src/core/render';
import { rangeSignature } from '../src/core/renderCache';
import { apply, planeMatrix, worldMatrix } from '../src/core/scene3d';
import { textFxFrame } from '../src/core/textFx';
import { stayPut } from '../src/core/arrange';
import { pointsNow, swayPoints } from '../src/core/shapePath';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const fails = (p: Project, op: Op) => {
  try {
    applyOps(p, [op]);
  } catch (e) {
    return (e as OpValidationError).errors.map((x) => x.message).join(' | ');
  }
  return '';
};
const clip = (p: Project, id: string) => p.clips.find((c) => c.id === id)! as Layer3DClip;
const box = (id: string, extra: object = {}): Op => ({ op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 4, shape: { type: 'rect', width: 200, height: 100, color: '#ff0000' }, ...extra } }) as Op;
const set = (clipId: string, prop: string, value: number): Op => ({ op: 'setProperty', clipId, prop, value });
/** Os cantos da camada na tela (px a partir do meio do quadro), já com o que ela recebe de fora. */
const quad = (p: Project, id: string, t = 1) => {
  const q = settle(p, t);
  return layerQuad(q, q.clips.find((c) => c.id === id)!, t)!;
};
const near = (a: readonly (readonly number[])[], b: readonly (readonly number[])[], digits = 3) => a.forEach((v, i) => v.forEach((n, j) => expect(n).toBeCloseTo(b[i][j], digits)));

describe('colar entre projetos', () => {
  const som: MediaItem = { id: 'med_som', path: '/sons/soco.wav', name: 'soco.wav', duration: 2, width: 0, height: 0, hasAudio: true };
  const from = run(createProject(), [
    { op: 'addMedia', media: som },
    box('a'),
    box('molde'),
    box('cortada', { matte: { clipId: 'molde', mode: 'alpha' } }),
    box('linha', { shape: { linkA: { clipId: 'a' }, linkB: { clipId: 'molde', side: 'left' } } }),
    { op: 'addClip', clip: { kind: 'audio', id: 'som', mediaId: som.id, start: 1 } },
  ]);
  const copy = (ids: string[]) => ({ clips: snapshotClips(from, ids), media: snapshotMedia(from, snapshotClips(from, ids)) });

  it('o recorte e as pontas da linha passam para as camadas coladas', () => {
    const p = run(createProject(), [{ op: 'pasteClips', ...copy(['a', 'molde', 'cortada', 'linha']), at: 2 }]);
    const [a, molde, cortada, linha] = p.clips as ShapeClip[];
    expect(cortada.matte).toEqual({ clipId: molde.id, mode: 'alpha' });
    expect(linha.shape.linkA).toEqual({ clipId: a.id, side: 'auto' });
    expect(linha.shape.linkB).toEqual({ clipId: molde.id, side: 'left' });
  });
  it('a ligação com quem não veio sai, e no mesmo projeto continua com a original', () => {
    const p = run(createProject(), [{ op: 'pasteClips', ...copy(['cortada', 'linha', 'a']), at: 2 }]);
    const line = p.clips.find((c) => c.kind === 'shape' && c.shape.type === 'path') as ShapeClip;
    expect(line.shape.linkA).toBeTruthy();
    expect(line.shape.linkB).toBeUndefined();
    expect(p.clips.some((c) => 'matte' in c && c.matte)).toBe(false);
    const same = run(from, [{ op: 'pasteClips', ...copy(['cortada']), at: 2 }]);
    expect((same.clips[same.clips.length - 1] as ShapeClip).matte?.clipId).toBe('molde');
  });
  it('o arquivo do som vai junto, e o que já está no projeto não entra duas vezes', () => {
    let p = run(createProject(), [{ op: 'pasteClips', ...copy(['som']), at: 0 }]);
    p = run(p, [{ op: 'pasteClips', ...copy(['som']), at: 3 }]);
    expect(p.media.map((m) => m.path)).toEqual([som.path]);
    expect(p.clips.map((c) => (c as { mediaId: string }).mediaId)).toEqual([p.media[0].id, p.media[0].id]);
    // O mesmo id em outro arquivo: entra com um id novo.
    const other = run(createProject(), [{ op: 'addMedia', media: { ...som, path: '/outro.wav' } }, { op: 'pasteClips', ...copy(['som']), at: 0 }]);
    expect(other.media).toHaveLength(2);
    expect((other.clips[0] as { mediaId: string }).mediaId).toBe(other.media[1].id);
    expect(fails(createProject(), { op: 'pasteClips', clips: copy(['som']).clips, at: 0 })).toMatch(/mídia/);
  });
  it('cola mais de 500 camadas de uma vez', () => {
    const one = snapshotClips(from, ['a'])[0];
    const p = run(createProject(), [{ op: 'pasteClips', clips: Array.from({ length: 1400 }, (_, i) => ({ ...one, id: `x${i}` })), at: 0 }]);
    expect(p.clips).toHaveLength(1400);
    expect(new Set(p.clips.map((c) => c.id)).size).toBe(1400);
  });
  it('a camada presa num vídeo que não existe aqui se solta', () => {
    const c = { ...clip(from, 'a'), pin: { videoId: 'v', solve: { mediaId: 'm' } } } as never;
    expect(relinkClips(createProject(), [c], new Map(), new Map())[0]).not.toHaveProperty('pin');
  });
});

describe('título novo', () => {
  it('nasce na frente das formas com número em Na frente', () => {
    const p = run(createProject(), [box('f', { level: 7 }), { op: 'addClip', clip: { kind: 'title', id: 't', text: 'Oi', start: 1 } }, { op: 'addClip', clip: { kind: 'title', id: 'longe', text: 'Oi', start: 20 } }, { op: 'addTemplate', template: 'faixa', at: 1, id: 'fx' }]);
    expect(clip(p, 't').level).toBe(7);
    expect(clip(p, 'longe').level).toBeUndefined();
    const parts = p.clips.filter((c) => c.id.startsWith('fx'));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((c) => (c as TitleClip).level === 7)).toBe(true);
    expect(clip(run(p, [{ op: 'addClip', clip: { kind: 'title', id: 'z', text: 'Oi', start: 1, level: 0 } }]), 'z').level).toBeUndefined();
  });
});

describe('atraso das cópias', () => {
  it('atrasa a cópia, não o grupo em que ela está', () => {
    let p = run(createProject(), [box('a', { repeat: { count: 2, x: 100, y: 0, delay: 1 } }), box('b'), { op: 'group', clipIds: ['a', 'b'], id: 'g' }]);
    p = run(p, [{ op: 'setKeyframes', clipId: 'g', prop: 'x', keys: [[0, 0], [4, 400]] }, { op: 'setKeyframes', clipId: 'a', prop: 'y', keys: [[0, 0], [4, 40]] }]);
    const [one, two] = settle(p, 2).clips.filter((c) => c.id.startsWith('a'));
    expect(evalClipProp(one, 'x', 2)).toBeCloseTo(200);
    expect(evalClipProp(two, 'x', 2)).toBeCloseTo(300);
    expect(evalClipProp(two, 'y', 2)).toBeCloseTo(10);
  });
  it('as cópias de um grupo atrasam o grupo e o que está dentro', () => {
    let p = run(createProject(), [box('a'), box('b'), { op: 'group', clipIds: ['a', 'b'], id: 'g' }]);
    p = run(p, [{ op: 'updateClip', clipId: 'g', set: { repeat: { count: 2, x: 0, y: 50, delay: 1 } } }, { op: 'setKeyframes', clipId: 'g', prop: 'x', keys: [[0, 0], [4, 400]] }]);
    const two = settle(p, 2).clips.filter((c) => c.id.startsWith('a'))[1];
    expect(evalClipProp(two, 'x', 2)).toBeCloseTo(100);
  });
});

describe('ponto preso', () => {
  it('a forma cresce e gira a partir da borda, igual no plano e no 3D', () => {
    let p = run(createProject(), [box('f', { anchor: 'left' }), set('f', 'x', 50)]);
    near(quad(p, 'f'), [[50, -50], [250, -50], [250, 50], [50, 50]]);
    p = run(p, [{ op: 'setKeyframes', clipId: 'f', prop: 'shapeWidth', keys: [[0, 100], [2, 500]] }, set('f', 'scale', 2)]);
    near(quad(p, 'f'), [[50, -100], [650, -100], [650, 100], [50, 100]]);
    p = run(p, [set('f', 'rotZ', 30)]);
    const flat = quad(p, 'f');
    near(quad(run(p, [{ op: 'updateClip', clipId: 'f', set: { threeD: true } }]), 'f'), flat, 2);
    expect(rangeSignature(p, 0, 2)).not.toBe(rangeSignature(run(p, [{ op: 'updateClip', clipId: 'f', set: { anchor: 'top' } }]), 0, 2));
  });
  it('o título 3D começa na borda, e quem segue ele não se mexe', () => {
    const p = run(createProject(), [
      { op: 'addClip', clip: { kind: 'title', id: 't', text: 'Escolha', start: 0, duration: 4, threeD: true, anchor: 'left' } },
      box('kid', { threeD: true, parentId: 't' }),
      set('t', 'x', 30),
    ]);
    expect(quad(p, 't')[0][0]).toBeCloseTo(30, 1);
    expect(worldMatrix(p, clip(p, 'kid'), 1)[12]).toBeCloseTo(30);
  });
  it('não vale para linha', () => {
    const p = run(createProject(), [box('f', { anchor: 'right' }), { op: 'updateClip', clipId: 'f', set: { shape: { points: [[0, 0], [100, 0]] } } }]);
    expect((clip(p, 'f') as ShapeClip).anchor).toBeUndefined();
    expect(fails(p, { op: 'updateClip', clipId: 'f', set: { anchor: 'meio' as never } })).toMatch(/anchor/);
  });
});

describe('largura e altura separadas', () => {
  it('estica no espaço da camada, com ponto de animação, no plano e no 3D', () => {
    let p = run(createProject(), [box('f'), { op: 'setKeyframes', clipId: 'f', prop: 'stretchX', keys: [[0, 1], [2, 3]] }, set('f', 'stretchY', 0.5)]);
    near(quad(p, 'f'), [[-200, -25], [200, -25], [200, 25], [-200, 25]]);
    p = run(p, [set('f', 'rotZ', 90)]);
    near(quad(p, 'f'), [[25, -200], [25, 200], [-25, 200], [-25, -200]]);
    near(quad(run(p, [{ op: 'updateClip', clipId: 'f', set: { threeD: true } }]), 'f'), quad(p, 'f'), 2);
  });
  it('achata o caminho de quem segue a camada no 3D', () => {
    let p = run(createProject(), [box('pai', { threeD: true }), box('f', { threeD: true, parentId: 'pai' }), set('f', 'x', 300), set('pai', 'stretchY', 0.4)]);
    p = run(p, [{ op: 'setKeyframes', clipId: 'f', prop: 'y', keys: [[0, 0], [2, 300]] }]);
    const m = worldMatrix(p, clip(p, 'f'), 2);
    expect(m[12]).toBeCloseTo(300);
    expect(m[13]).toBeCloseTo(-120);
  });
  it('num grupo plano explica o que fazer', () => {
    const p = run(createProject(), [box('a'), box('b'), { op: 'group', clipIds: ['a', 'b'], id: 'g' }]);
    expect(fails(p, set('g', 'stretchX', 2))).toMatch(/3D/);
  });
});

describe('grupo em 3D', () => {
  const base = () => {
    const p = run(createProject(), [box('a'), box('b'), set('a', 'x', 100), set('b', 'x', 500), { op: 'group', clipIds: ['a', 'b'], id: 'g' }]);
    return run(p, [{ op: 'updateClip', clipId: 'g', set: { threeD: true } }]);
  };
  it('leva as camadas para o 3D sem mexer na imagem, e desligar traz de volta', () => {
    const p = base();
    expect([clip(p, 'a'), clip(p, 'b')].every((c) => c.threeD)).toBe(true);
    near(quad(p, 'a'), [[0, -50], [200, -50], [200, 50], [0, 50]], 2);
    expect(clip(run(p, [{ op: 'updateClip', clipId: 'g', set: { threeD: false } }]), 'a').threeD).toBeFalsy();
  });
  it('gira em volta do ponto central (300, 0)', () => {
    const p = run(base(), [set('g', 'rotY', 90), set('g', 'z', 50)]);
    const at = apply(planeMatrix(p, clip(p, 'a'), 1), [0, 0, 0]);
    near([at], [[300, 0, 250]]);
    // O mesmo giro na tela, num grupo plano e num 3D, dá a mesma imagem.
    const turn = [set('g', 'rotZ', 35), set('g', 'scale', 1.5), set('g', 'x', 40)];
    near(quad(run(base(), turn), 'a'), quad(run(run(base(), [{ op: 'updateClip', clipId: 'g', set: { threeD: false } }]), turn), 'a'), 2);
  });
  it('desagrupar deixa cada camada onde estava, com o movimento gravado', () => {
    const p = run(base(), [
      { op: 'setKeyframes', clipId: 'g', prop: 'rotY', keys: [[0, 0], [4, 300]] },
      { op: 'setKeyframes', clipId: 'g', prop: 'rotX', keys: [[0, 0], [4, 40]] },
      { op: 'setKeyframes', clipId: 'g', prop: 'opacity', keys: [[0, 0], [4, 1]] },
      set('g', 'scale', 0.7),
      set('a', 'rotZ', 20),
    ]);
    const q = run(p, [{ op: 'ungroup', clipId: 'g' }]);
    for (const t of [0.5, 1.7, 3.3]) for (const id of ['a', 'b']) worldMatrix(q, clip(q, id), t).forEach((v, i) => expect(Math.abs(v - worldMatrix(p, clip(p, id), t)[i])).toBeLessThan(i > 11 ? 1 : 0.01));
    expect(evalClipProp(clip(q, 'a'), 'opacity', 2)).toBeCloseTo(0.5, 2);
  });
  it('agrupar camadas 3D já dá um grupo em 3D', () => {
    const p = run(createProject(), [box('a', { threeD: true }), box('b', { threeD: true }), { op: 'group', clipIds: ['a', 'b'], id: 'g' }]);
    expect(clip(p, 'g').threeD).toBe(true);
  });
});

describe('pontos de cor em texto', () => {
  it('vão e voltam como #rrggbb', () => {
    const keys = [{ t: 0, v: colorToNum('#ff8000')! }, { t: 1.5, v: colorToNum('#000001')! }];
    expect(keysText(keys)).toBe('0\t#ff8000\n1.5\t#000001');
    expect(parseKeys(keysText(keys))).toEqual(keys.map((k) => [k.t, k.v]));
  });
});

describe('opacidade do grupo como uma peça só', () => {
  const op = (id: string, value: number) => set(id, 'opacity', value);
  const group = (ids: string[], groupId: string): Op => ({ op: 'group', clipIds: ids, id: groupId }) as Op;
  const at = (id: string, x: number, extra: object = {}): Op[] => [box(id, extra), set(id, 'x', x)];
  const items = (p: Project, t = 1) => drawItemsAt(settle(p, t), t);
  const show = (list: DrawItem[]): unknown[] =>
    list.map((l) => (l.kind === 'group' ? { [l.opacity]: show(l.items) } : l.kind === 'scene' ? l.clips.map((c) => `${c.id}=${evalClipProp(c, 'opacity', 1)}`) : l.kind === 'clip' ? `${l.clip.id}=${evalClipProp(l.clip, 'opacity', 1)}` : l.kind));

  it('as camadas do grupo se juntam antes, e cada uma volta à opacidade própria', () => {
    const p = run(createProject(), [box('fundo'), box('a'), box('b'), group(['a', 'b'], 'g'), op('g', 0.5), op('b', 0.8)]);
    expect(show(items(p))).toEqual(['fundo=1', { 0.5: ['a=1', 'b=0.8'] }]);
    // Inteiro, nada muda; sozinha, a camada já leva a opacidade.
    expect(show(items(run(p, [op('g', 1)])))).toEqual(['fundo=1', 'a=1', 'b=0.8']);
    expect(show(items(run(p, [{ op: 'removeClip', clipId: 'a' }])))).toEqual(['fundo=1', 'b=0.4']);
  });
  it('grupo dentro de grupo', () => {
    const p = run(createProject(), [box('a'), box('b'), box('c'), group(['a', 'b'], 'g'), group(['g', 'c'], 'h'), op('g', 0.5), op('h', 0.25)]);
    expect(show(items(p))).toEqual([{ 0.25: [{ 0.5: ['a=1', 'b=1'] }, 'c=1'] }]);
  });
  it('dois grupos lado a lado com as faixas trançadas; um por cima do outro mantém a ordem', () => {
    const both = (x: number) => run(createProject(), [...at('a1', -x), ...at('b1', x), ...at('a2', -x), ...at('b2', x), group(['a1', 'a2'], 'a'), group(['b1', 'b2'], 'b'), op('a', 0.5), op('b', 0.5)]);
    expect(show(items(both(400)))).toEqual([{ 0.5: ['a1=1', 'a2=1'] }, { 0.5: ['b1=1', 'b2=1'] }]);
    // Grupo novo: as camadas dele ficam seguidas na ordem. Grupo de antes (sem "together"): cada uma no seu lugar.
    expect(show(items(both(20)))).toEqual([{ 0.5: ['a1=1', 'a2=1'] }, { 0.5: ['b1=1', 'b2=1'] }]);
    const old = run(both(20), ['a', 'b'].map((clipId) => ({ op: 'setGroupLook', clipId, together: false }) as Op));
    expect(show(items(old))).toEqual(['a1=0.5', 'b1=0.5', 'a2=0.5', 'b2=0.5']);
  });
  it('no 3D, o grupo parte a cena pela distância até a câmera', () => {
    const d = { threeD: true };
    const p = run(createProject(), [box('perto', d), box('a', d), box('b', d), box('longe', d), set('perto', 'z', 300), set('longe', 'z', -300), group(['a', 'b'], 'g'), op('g', 0.5)]);
    expect(show(items(p))).toEqual([['longe=1'], { 0.5: [['a=1', 'b=1']] }, ['perto=1']]);
  });
  it('quem precisa do que está atrás (mistura) fica de fora', () => {
    const p = run(createProject(), [box('a'), box('b'), box('c', { blend: 'screen' }), group(['a', 'b', 'c'], 'g'), op('g', 0.5)]);
    expect(show(items(p))).toEqual([{ 0.5: ['a=1', 'b=1'] }, 'c=0.5']);
  });
});

describe('saída de trás da linha', () => {
  const title = (textFx: object): Project => run(createProject(), [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'um dois', start: 0, duration: 4, textFx } }] as Op[]);
  const glyph = (p: Project, t: number, word: number) => {
    const c = clip(p, 't') as TitleClip;
    return textFxFrame(c, t, 6, 100)!.glyph({ i: word * 3, n: 6, word, words: 2, line: 0, ch: 'a', x: 0, y: 0 } as never);
  };
  it('sem mexer, a saída de sempre; com opções, a direção, a ordem e a curva valem', () => {
    expect(glyph(title({ out: { effect: 'lineFall' } }), 3.9, 0)?.dy ?? 0).toBe(0);
    expect(glyph(title({ out: { effect: 'lineFall' } }), 3.6, 0)!.dy).toBeGreaterThan(0);
    const p = title({ out: { effect: 'lineFall', dir: 'up', each: 0.5, gap: 0.5, order: 'right', ease: 'linear' } });
    // A saída leva 1 s (0,5 + 0,5): a última palavra vai primeiro, para cima, em linha reta.
    expect(glyph(p, 3.25, 0)!.dy).toBeCloseTo(0);
    expect(glyph(p, 3.25, 1)).toMatchObject({ cut: 'top' });
    expect(glyph(p, 3.25, 1)!.dy).toBeCloseTo(-57.5);
    expect(glyph(p, 3.6, 1)).toBeNull();
  });
  it('a entrada também vem de cima e aceita a curva própria', () => {
    const p = title({ in: { effect: 'lineRise', dir: 'down', curve: [0, 0, 1, 1] } });
    expect((clip(p, 't') as TitleClip).textFx!.in).toEqual({ effect: 'lineRise', dir: 'down', ease: 'custom', curve: [0, 0, 1, 1] });
    expect(glyph(p, 0.3, 0)).toMatchObject({ cut: 'top' });
    expect(glyph(p, 0.3, 0)!.dy).toBeCloseTo(-57.5);
    expect(fails(p, { op: 'textEffect', clipId: 't', effect: 'lineRise', dir: 'left' } as never)).toContain('dir');
  });
});

describe('zoom constante', () => {
  it('cresce sempre na mesma proporção', () => {
    const p = run(createProject(), [box('a'), { op: 'setKeyframe', clipId: 'a', prop: 'scale', t: 0, v: 1, ease: 'zoomEven' }, { op: 'setKeyframe', clipId: 'a', prop: 'scale', t: 2, v: 4 }]);
    expect([0, 0.5, 1, 2].map((t) => evalClipProp(clip(p, 'a'), 'scale', t))).toEqual([1, expect.closeTo(Math.SQRT2), expect.closeTo(2), 4]);
  });
  it('a posição no mesmo trecho acompanha o tamanho: o ponto do zoom não sai do lugar', () => {
    const key = (prop: string, t: number, v: number): Op => ({ op: 'setKeyframe', clipId: 'a', prop, t, v, ease: 'zoomEven' });
    const p = run(createProject(), [box('a'), key('scale', 0, 1), key('scale', 2, 4), key('x', 0, 0), key('x', 2, -900)]);
    for (const t of [0, 0.3, 1, 1.7, 2]) expect(evalClipProp(clip(p, 'a'), 'x', t) + 300 * evalClipProp(clip(p, 'a'), 'scale', t)).toBeCloseTo(300);
  });
});

describe('linha em S e curvatura animada', () => {
  const line = (shape: object = {}): Op => ({ op: 'addClip', clip: { kind: 'shape', id: 'l', start: 0, duration: 4, shape: { points: [[0, 0], [400, 200]], stroke: '#fff', strokeWidth: 4, ...shape } } }) as Op;
  /** As pontas e o meio da linha na tela. */
  const ends = (p: Project, t: number) => {
    const c = settle(p, t).clips.find((x) => x.id === 'l') as ShapeClip;
    const [a, b] = pointsNow(c.shape);
    const [x, y] = [evalClipProp(c, 'x', t), evalClipProp(c, 'y', t)];
    return { pts: [[a[0] + x, a[1] + y], [b[0] + x, b[1] + y]], sh: c.shape };
  };
  it('em S, sai e chega retinha pelo lado mais comprido', () => {
    const p = run(createProject(), [line({ sCurve: true })]);
    const { sh, pts } = ends(p, 1);
    expect(sh.bend).toBe(50);
    near(pts, [[0, 0], [400, 200]]);
    const [c1, c2] = swayPoints([0, 0], [400, 200], sh);
    expect([c1, c2].flat().map(Math.round)).toEqual([200, 0, 200, 200]);
    const flat = run(p, [{ op: 'updateClip', clipId: 'l', set: { shape: { bend: 0, sCurve: false } } }]);
    expect((clip(flat, 'l') as ShapeClip).shape.sCurve).toBeUndefined();
    near(ends(flat, 1).pts, [[0, 0], [400, 200]]);
    expect(fails(p, { op: 'updateClip', clipId: 'l', set: { shape: { points: [[0, 0], [1, 1], [2, 0]], sCurve: true } } })).toContain('2 pontos');
  });
  it('presa, sai de frente do lado da camada', () => {
    const p = run(createProject(), [box('a'), set('a', 'x', -400), box('b'), set('b', 'x', 400), set('b', 'y', 300), line({ sCurve: true, linkA: { clipId: 'a', side: 'bottom' }, linkB: { clipId: 'b', side: 'left' } })]);
    const { sh, pts } = ends(p, 1);
    near(pts, [[-400, 50], [300, 300]]);
    expect(sh.ends!.flat().map((v) => Math.round(v!))).toEqual([0, 1, -1, 0]);
  });
  it('a curva muda no tempo e as pontas ficam no lugar', () => {
    const p = run(createProject(), [line({ bend: 40 }), { op: 'setKeyframe', clipId: 'l', prop: 'lineBend', t: 0, v: 0, ease: 'linear' }, { op: 'setKeyframe', clipId: 'l', prop: 'lineBend', t: 2, v: 100 }]);
    for (const t of [0, 0.5, 1, 2]) near(ends(p, t).pts, [[0, 0], [400, 200]], 1);
    expect(ends(p, 1).sh.bend).toBeCloseTo(50);
    expect(rangeSignature(p, 0, 1)).not.toBe(rangeSignature(run(p, [{ op: 'setKeyframe', clipId: 'l', prop: 'lineBend', t: 1, v: 0 }]), 0, 1));
  });
});

describe('mudar em várias de uma vez', () => {
  const p = run(createProject(), [box('a'), box('b', { level: 3 }), set('a', 'x', 10), { op: 'setKeyframe', clipId: 'b', prop: 'x', t: 0, v: 0, ease: 'linear' }, { op: 'setKeyframe', clipId: 'b', prop: 'x', t: 2, v: 100 }]);
  const all = (value: object, at = 1) => run(p, [{ op: 'arrange', clipIds: ['a', 'b'], value, at } as Op]);
  it('soma no valor parado e na animação inteira', () => {
    const q = all({ prop: 'x', by: 5 });
    expect(evalClipProp(clip(q, 'a'), 'x', 1)).toBe(15);
    expect(clip(q, 'b').props.x.keyframes.map((k) => k.v)).toEqual([5, 105]);
  });
  it('troca: todas valem o mesmo no instante, com a animação de cada uma', () => {
    const q = all({ prop: 'x', to: 70 });
    expect(evalClipProp(clip(q, 'a'), 'x', 1)).toBe(70);
    expect(clip(q, 'b').props.x.keyframes.map((k) => k.v)).toEqual([20, 120]);
  });
  it('Na frente, largura da forma e o que não vale', () => {
    expect(all({ prop: 'level', by: 2 }).clips.map((c) => (c as ShapeClip).level)).toEqual([2, 5]);
    expect(all({ prop: 'level', to: 0 }).clips.map((c) => (c as ShapeClip).level ?? 0)).toEqual([0, 0]);
    expect(all({ prop: 'shapeWidth', to: 300 }).clips.map((c) => (c as ShapeClip).shape.width)).toEqual([300, 300]);
    expect(fails(p, { op: 'arrange', clipIds: ['a', 'b'], value: { prop: 'letterSpacing', by: 2 } })).toContain('nenhuma');
    expect(fails(p, { op: 'arrange', clipIds: ['a', 'b'], value: { prop: 'x', by: 2, to: 3 } })).toContain('value');
  });
  it('trocar o ponto preso não tira a camada do lugar', () => {
    for (const extra of [{}, { threeD: true }]) {
      const q = run(createProject(), [box('a', extra), set('a', 'scale', 2), set('a', 'rotZ', 30), set('a', 'x', 50)]);
      const next = run(q, [{ op: 'updateClip', clipId: 'a', set: { anchor: 'bottom' } }]);
      near(quad(run(next, stayPut(q, next, 'a', 1)), 'a'), quad(q, 'a'), 1);
    }
  });
});

describe('espaço entre palavras', () => {
  it('guarda, anima e muda com o formato', () => {
    const p = run(createProject(), [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'um dois', start: 0, duration: 4, style: { wordSpacing: 30 } } } as Op, { op: 'setKeyframe', clipId: 't', prop: 'wordSpacing', t: 0, v: 0, ease: 'linear' }, { op: 'setKeyframe', clipId: 't', prop: 'wordSpacing', t: 2, v: 100 }]);
    expect((settle(p, 1).clips[0] as TitleClip).style.wordSpacing).toBeCloseTo(50);
    expect(fails(p, { op: 'updateClip', clipId: 't', set: { style: { wordSpacing: 900 } } })).toContain('wordSpacing');
  });
});
