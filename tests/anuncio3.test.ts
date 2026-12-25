import { describe, expect, it } from 'vitest';
import { settle } from '../src/core/attach';
import { createProject, type Layer3DClip, parseProject, type Project, type ShapeClip, type TitleClip } from '../src/core/model';
import { DEFAULT_MORPH, matchLetters, mixHex, type MorphGlyph, morphPlan, morphSources, morphStart } from '../src/core/morph';
import { relinkClips } from '../src/core/clipboard';
import { applyOps, OpValidationError, type Op } from '../src/core/operations';
import { colorToNum, evalClipProp, evalProp, numToColor } from '../src/core/properties';
import { type DrawItem, drawItemsAt, motionSamples, reactionAt, waveCircle, waveRadii, waveRingStops } from '../src/core/render';
import { reactionAmount } from '../src/core/backgrounds';
import { type WaveClip, waveState } from '../src/core/waves';
import { rangeSignature } from '../src/core/renderCache';
import { lookClip } from '../src/core/look';
import { shadowsOf } from '../src/core/layerExtras';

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
const box = (id: string, extra: object = {}, w = 200, h = 100): Op => ({ op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 4, shape: { type: 'rect', width: w, height: h, color: '#ff0000' }, ...extra } }) as Op;
const set = (clipId: string, prop: string, value: number): Op => ({ op: 'setProperty', clipId, prop, value });
const upd = (clipId: string, s: object): Op => ({ op: 'updateClip', clipId, set: s }) as Op;
const group = (ids: string[], groupId: string): Op => ({ op: 'group', clipIds: ids, id: groupId }) as Op;
const items = (p: Project, t = 1) => drawItemsAt(settle(p, t), t);
/** O que se desenha: cada grupo que entra como peça só vira { g(id): [...] } (com * quando leva o visual dele). */
const show = (list: DrawItem[]): unknown[] =>
  list.map((l) => (l.kind === 'group' ? { [`${l.wrap ? '*' : ''}${l.opacity}`]: show(l.items) } : l.kind === 'scene' ? l.clips.map((c) => c.id) : l.kind === 'clip' ? l.clip.id : l.kind));

describe('pedido 1: o grupo como uma peça só', () => {
  const base = run(createProject(), [box('fundo'), box('a'), box('b'), group(['a', 'b'], 'g')]);

  it('sem nada ligado, o grupo desenha como sempre (camada por camada)', () => {
    expect(show(items(base))).toEqual(['fundo', 'a', 'b']);
  });
  it('máscara, molde, sombra, desfoque, mistura e efeito juntam as camadas do grupo', () => {
    for (const s of [{ mask: { shape: 'ellipse' } }, { shadow: {} }, { shape: { blur: 12 } }, { blend: 'screen' }, { videoFx: { preset: 'vhs-caseira' } }]) {
      expect(show(items(run(base, [upd('g', s)]))), JSON.stringify(s)).toEqual(['fundo', { '*1': ['a', 'b'] }]);
    }
    const molde = run(base, [box('m'), { op: 'setMatte', clipId: 'g', source: 'm' }]);
    // O molde some da imagem e o grupo entra recortado por ele.
    expect(show(items(molde))).toEqual(['fundo', { '*1': ['a', 'b'] }]);
  });
  it('uma camada só também entra pelo grupo, e a mistura de dentro não escapa da máscara', () => {
    const p = run(createProject(), [box('a'), box('b', { blend: 'screen' }), group(['a', 'b'], 'g'), upd('g', { mask: { shape: 'rect' } }), { op: 'removeClip', clipId: 'a' }]);
    expect(show(items(p))).toEqual([{ '*1': ['b'] }]);
  });
  it('grupo dentro de grupo, e a opacidade junto com a máscara', () => {
    const p = run(base, [box('c'), group(['g', 'c'], 'h'), upd('g', { mask: { shape: 'ellipse' } }), upd('h', { shadow: {} }), set('h', 'opacity', 0.5)]);
    expect(show(items(p))).toEqual(['fundo', { '*0.5': [{ '*1': ['a', 'b'] }, 'c'] }]);
  });
  it('o plano da máscara anda, cresce e gira com o grupo e com o grupo de fora', () => {
    const p = run(base, [box('c'), group(['g', 'c'], 'h'), upd('g', { mask: { shape: 'ellipse' } }), set('g', 'x', 100), set('h', 'scale', 2), set('h', 'y', 30)]);
    const g = items(p).find((l) => l.kind === 'group' && l.wrap) as Extract<DrawItem, { kind: 'group' }>;
    // O ponto do meio do grupo g fica no meio do quadro (as caixas estão todas lá): 100 px para o lado, em dobro, e 30 abaixo.
    expect(g.wrap!.sim).toMatchObject({ k: 2, a: 0 });
    expect(g.wrap!.sim!.x).toBeCloseTo(200);
    expect(g.wrap!.sim!.y).toBeCloseTo(30);
  });
  it('no 3D, o grupo com máscara entra na cena como uma peça', () => {
    const d = { threeD: true };
    const p = run(createProject(), [box('a', d), box('b', d), group(['a', 'b'], 'g'), upd('g', { mask: { shape: 'ellipse' } }), set('g', 'rotY', 25)]);
    const list = items(p);
    expect(show(list)).toEqual([{ '*1': [['a', 'b']] }]);
    expect((list[0] as Extract<DrawItem, { kind: 'group' }>).wrap!.space).toBe(true);
  });
  it('a opacidade animada de uma camada de dentro continua valendo no grupo que se desenha como peça só', () => {
    const p = run(base, [upd('g', { shadow: {} }), { op: 'setKeyframe', clipId: 'a', prop: 'opacity', t: 0, v: 1 }, { op: 'setKeyframe', clipId: 'a', prop: 'opacity', t: 2, v: 0 }]);
    for (const [t, v] of [[1, 0.5], [3, 0]] as const) {
      const g = items(p, t)[1] as Extract<DrawItem, { kind: 'group' }>;
      const a = g.items[0] as Extract<DrawItem, { kind: 'clip' }>;
      expect(evalClipProp(a.clip, 'opacity', t)).toBeCloseTo(v, 5);
    }
  });
  it('o rastro do grupo vale para as camadas de dentro que não têm o delas', () => {
    const p = run(base, [upd('g', { motionBlur: 55 }), upd('b', { motionBlur: 20 })]);
    const q = settle(p, 1);
    expect(clip(q, 'a').motionBlur).toBe(55);
    expect(clip(q, 'b').motionBlur).toBe(20);
    expect(clip(q, 'fundo').motionBlur).toBeUndefined();
  });
  it('Recortar pela forma: só uma forma de dentro do grupo', () => {
    expect(fails(base, { op: 'setGroupLook', clipId: 'g', clipBy: 'fundo' })).toMatch(/não está dentro deste grupo/);
    expect(fails(base, { op: 'setGroupLook', clipId: 'a', clipBy: 'b' })).toMatch(/não é um grupo/);
    expect(fails(base, { op: 'setGroupLook', clipId: 'g' })).toMatch(/Diga o que mudar/);
    const p = run(base, [{ op: 'setGroupLook', clipId: 'g', clipBy: 'a' }]);
    expect((clip(p, 'g') as ShapeClip).group).toMatchObject({ clipBy: 'a' });
    expect(show(items(p))).toEqual(['fundo', { '*1': ['a', 'b'] }]);
    expect(rangeSignature(p, 0, 1)).not.toBe(rangeSignature(base, 0, 1));
    const off = run(p, [{ op: 'setGroupLook', clipId: 'g', clipBy: null }]);
    expect((clip(off, 'g') as ShapeClip).group!.clipBy).toBeUndefined();
  });
  it('um grupo como molde de outra camada: as camadas dele somem da imagem', () => {
    const p = run(base, [box('c'), { op: 'setMatte', clipId: 'c', source: 'g' }]);
    expect(show(items(p))).toEqual(['fundo', 'c']);
  });
  it('o que não vale num grupo é recusado com o motivo', () => {
    expect(fails(base, upd('g', { shape: { color: '#00ff00' } }))).toMatch(/shape\.color não vale num grupo/);
    expect(fails(base, upd('g', { solid: { depth: 20 } }))).toMatch(/solid não vale num grupo/);
    expect(fails(base, upd('g', { shape: { blur: 20 } }))).toBe('');
  });
  it('projeto antigo: o que estava guardado no grupo e não aparecia abre desligado, e dá para ligar ou apagar', () => {
    const saved = JSON.parse(JSON.stringify(run(base, [upd('g', { mask: { shape: 'ellipse' }, shadow: { power: 60 }, shape: { blur: 9 } })])));
    delete saved.groupPiece;
    const old = parseProject(saved);
    const g = clip(old, 'g') as ShapeClip;
    expect(g.mask).toBeUndefined();
    expect(g.shadow).toBeUndefined();
    expect(g.shape.blur).toBeUndefined();
    expect(Object.keys(g.group!.unused!).sort()).toEqual(['blur', 'mask', 'shadow']);
    // O vídeo abre igual: o grupo continua camada por camada.
    expect(show(items(old))).toEqual(['fundo', 'a', 'b']);
    // Salvo de novo, continua desligado (não é desligado duas vezes).
    const again = parseProject(JSON.parse(JSON.stringify(old)));
    expect(Object.keys((clip(again, 'g') as ShapeClip).group!.unused!).sort()).toEqual(['blur', 'mask', 'shadow']);
    const on = run(old, [{ op: 'setGroupLook', clipId: 'g', restore: 'on' }]);
    const back = clip(on, 'g') as ShapeClip;
    expect(back.group!.unused).toBeUndefined();
    expect(back.mask?.shape).toBe('ellipse');
    expect(back.shadow?.power).toBe(60);
    expect(back.shape.blur).toBe(9);
    expect(show(items(on))).toEqual(['fundo', { '*1': ['a', 'b'] }]);
    const drop = run(old, [{ op: 'setGroupLook', clipId: 'g', restore: 'drop' }]);
    expect((clip(drop, 'g') as ShapeClip).group!.unused).toBeUndefined();
    expect(show(items(drop))).toEqual(['fundo', 'a', 'b']);
    expect(fails(drop, { op: 'setGroupLook', clipId: 'g', restore: 'on' })).toMatch(/nada guardado/);
  });
});

describe('pedido 3: os três consertos no 3D', () => {
  const sq = (id: string, x: number, y: number, w = 250, h = 250): Op[] => [box(id, {}, w, h), set(id, 'x', x), set(id, 'y', y)];
  // O caso do pedido: G com o fundo e dois quadrados; dentro dele, H com um retângulo e dois quadrados.
  const scene = (rotY: number, opacity: number) =>
    run(createProject('teste', { width: 1080, height: 1920 }), [
      ...sq('fundo', 0, 0, 900, 1500),
      ...sq('q1', -250, -550),
      ...sq('q2', 250, -550),
      ...sq('r', 0, 100, 700, 900),
      ...sq('h1', -180, 0),
      ...sq('h2', 180, 200),
      group(['r', 'h1', 'h2'], 'H'),
      group(['fundo', 'q1', 'q2', 'H'], 'G'),
      upd('G', { threeD: true }),
      set('G', 'rotY', rotY),
      set('H', 'opacity', opacity),
    ]);

  it('3.1: o subgrupo meio transparente não esconde as camadas do mesmo plano', () => {
    for (const rotY of [25, -25, 0]) {
      // Tudo no mesmo plano: vale a ordem das camadas, com o grupo H entrando depois do fundo e dos quadrados.
      expect(show(items(scene(rotY, 0.8))), `rotY ${rotY}`).toEqual([['fundo', 'q1', 'q2'], { 0.8: [['r', 'h1', 'h2']] }]);
      expect(show(items(scene(rotY, 1))), `rotY ${rotY} inteiro`).toEqual([['fundo', 'q1', 'q2', 'r', 'h1', 'h2']]);
    }
  });
  it('3.1: a distância manda quando a peça tem Z próprio', () => {
    // O quadrado da direita desce para cima do subgrupo: atrás dele entra antes, na frente dele entra depois.
    const back = run(scene(25, 0.8), [set('q2', 'y', 0), set('q2', 'z', -40)]);
    expect(show(items(back))).toEqual([['fundo', 'q1', 'q2'], { 0.8: [['r', 'h1', 'h2']] }]);
    const front = run(scene(25, 0.8), [set('q2', 'y', 0), set('q2', 'z', 40)]);
    expect(show(items(front))).toEqual([['fundo', 'q1'], { 0.8: [['r', 'h1', 'h2']] }, ['q2']]);
  });
  it('3.2: a camada que entra num grupo 3D vai para o espaço dele, e ao sair volta a ser plana', () => {
    const p = run(scene(25, 1), [box('nova')]);
    expect(clip(p, 'nova').threeD).toBeUndefined();
    const inside = run(p, [upd('nova', { parentId: 'G' })]);
    expect(clip(inside, 'nova').threeD).toBe(true);
    const out = run(inside, [upd('nova', { parentId: null })]);
    expect(clip(out, 'nova').threeD).toBeUndefined();
    expect(clip(out, 'nova').flatOutside).toBeUndefined();
    // Criada já dentro do grupo 3D.
    const born = run(scene(25, 1), [box('filha', { parentId: 'G' })]);
    expect(clip(born, 'filha').threeD).toBe(true);
    // A que já era 3D antes de entrar continua 3D ao sair.
    const own = run(scene(25, 1), [box('minha', { threeD: true }), upd('minha', { parentId: 'G' }), upd('minha', { parentId: null })]);
    expect(clip(own, 'minha').threeD).toBe(true);
    // Um grupo plano que entra leva as camadas dele junto.
    const sub = run(scene(25, 1), [box('x1'), box('x2'), group(['x1', 'x2'], 'X'), upd('X', { parentId: 'G' })]);
    expect([clip(sub, 'X').threeD, clip(sub, 'x1').threeD, clip(sub, 'x2').threeD]).toEqual([true, true, true]);
    // O 3D do grupo ligado depois: as camadas que eram planas voltam a ser planas ao sair.
    const later = run(createProject(), [box('a'), box('b'), group(['a', 'b'], 'g'), upd('g', { threeD: true }), upd('a', { parentId: null })]);
    expect(clip(later, 'a').threeD).toBeUndefined();
    expect(clip(later, 'b').threeD).toBe(true);
  });
  it('3.3: a cor com transparência guarda a transparência e mistura entre dois pontos', () => {
    expect(numToColor(colorToNum('#ff000040')!)).toBe('#ff000040');
    expect(numToColor(colorToNum('#ff0000')!)).toBe('#ff0000');
    // A cor sem transparência guarda o mesmo número de antes (os projetos salvos continuam valendo).
    expect(colorToNum('#ff8000')).toBe(2 ** 40 + 0xff8000);
    const p = run(createProject(), [
      box('a'),
      { op: 'setKeyframe', clipId: 'a', prop: 'shapeColor', t: 0, v: colorToNum('#ff000040')!, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'a', prop: 'shapeColor', t: 2, v: colorToNum('#0000ff')!, ease: 'linear' },
    ]);
    const at = (t: number) => (lookClip(clip(p, 'a'), t) as ShapeClip).shape.color;
    expect(at(0)).toBe('#ff000040');
    expect(at(1)).toBe('#800080a0');
    expect(at(2)).toBe('#0000ff');
  });
});

describe('pedido 7: centro e alcance do degradê redondo', () => {
  const p = run(createProject(), [box('a', { shape: { type: 'rect', width: 1080, height: 1920, color: '#5a50e0', color2: '#1d1953', color3: '#3a31ab', radial: true } })]);
  it('guarda o centro, o alcance e o lugar da cor do meio, e recusa fora do degradê redondo', () => {
    const q = run(p, [upd('a', { shape: { radialX: 0, radialY: -320, radialReach: 1500, color3At: 40 } })]);
    expect((clip(q, 'a') as ShapeClip).shape).toMatchObject({ radialY: -320, radialReach: 1500, color3At: 40 });
    expect(rangeSignature(q, 0, 1)).not.toBe(rangeSignature(p, 0, 1));
    expect(fails(p, upd('a', { shape: { radialReach: 20_000 } }))).toMatch(/radialReach/);
    const flat = run(createProject(), [box('b')]);
    expect(fails(flat, upd('b', { shape: { radialX: 10 } }))).toMatch(/só no degradê redondo/);
    expect(fails(flat, upd('b', { shape: { color3At: 10 } }))).toMatch(/cor do meio/);
  });
  it('os três números aceitam pontos de animação', () => {
    const q = run(p, [
      { op: 'setKeyframe', clipId: 'a', prop: 'shapeRadialY', t: 0, v: -320, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'a', prop: 'shapeRadialY', t: 2, v: 320, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'a', prop: 'shapeRadialReach', t: 0, v: 500, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'a', prop: 'shapeRadialReach', t: 2, v: 1500, ease: 'linear' },
    ]);
    expect((lookClip(clip(q, 'a'), 1) as ShapeClip).shape).toMatchObject({ radialY: 0, radialReach: 1000 });
  });
});

describe('pedido 8: zoom constante junto com qualquer curva', () => {
  const keys = (extra: object): Op[] => [
    { op: 'setKeyframe', clipId: 'a', prop: 'scale', t: 0, v: 7.35, ...extra } as Op,
    { op: 'setKeyframe', clipId: 'a', prop: 'scale', t: 1.4, v: 1.8, ease: 'linear' },
    { op: 'setKeyframe', clipId: 'a', prop: 'x', t: 0, v: -900, ...extra } as Op,
    { op: 'setKeyframe', clipId: 'a', prop: 'x', t: 1.4, v: 100, ease: 'linear' },
  ];
  const curve: [number, number, number, number] = [0.83, 0, 0.17, 1];
  it('o tamanho segue A × (B ÷ A) ^ curva', () => {
    const p = run(createProject(), [box('a'), ...keys({ curve, even: true })]);
    const straight = run(createProject(), [box('a'), ...keys({ curve })]);
    for (const t of [0.35, 0.7, 1.05]) {
      // O quanto a curva andou, tirado do mesmo trecho sem o zoom constante.
      const w = (evalProp(clip(straight, 'a').props.scale, t, 1) - 7.35) / (1.8 - 7.35);
      expect(evalProp(clip(p, 'a').props.scale, t, 1)).toBeCloseTo(7.35 * (1.8 / 7.35) ** w, 6);
    }
    expect(evalProp(clip(p, 'a').props.scale, 0.7, 1)).toBeCloseTo(Math.sqrt(7.35 * 1.8), 3);
  });
  it('a posição acompanha o tamanho: o ponto do zoom não escorrega', () => {
    const p = run(createProject(), [box('a'), ...keys({ curve, even: true })]);
    // O ponto que fica parado: onde a reta (tamanho, posição) cruza o tamanho zero.
    const fixed = -900 - ((100 - -900) / (1.8 - 7.35)) * 7.35;
    for (const t of [0.2, 0.65, 0.9, 1.15]) {
      const [s, x] = [evalClipProp(clip(p, 'a'), 'scale', t), evalClipProp(clip(p, 'a'), 'x', t)];
      expect((x - fixed) / s).toBeCloseTo((-900 - fixed) / 7.35, 6);
    }
  });
  it('o zoom constante sozinho continua igual, e não combina com hold', () => {
    const p = run(createProject(), [box('a'), ...keys({ ease: 'zoomEven' })]);
    expect(evalProp(clip(p, 'a').props.scale, 0.7, 1)).toBeCloseTo(Math.sqrt(7.35 * 1.8), 6);
    expect(fails(run(createProject(), [box('a')]), { op: 'setKeyframe', clipId: 'a', prop: 'scale', t: 0, v: 2, ease: 'hold', even: true })).toMatch(/hold/);
    const q = run(createProject(), [box('a'), ...keys({ curve, even: true })]);
    expect(rangeSignature(q, 0, 1)).not.toBe(rangeSignature(run(createProject(), [box('a'), ...keys({ curve })]), 0, 1));
    // Vai e volta no arquivo.
    expect(clip(parseProject(JSON.parse(JSON.stringify(q))), 'a').props.scale.keyframes[0].even).toBe(true);
  });
});

describe('pedido 6: até três sombras, com tamanho', () => {
  const base = run(createProject(), [box('a')]);
  const sh = { color: '#3b3c46', x: 0, y: 0, blur: 0, spread: 3, power: 100 };

  it('a segunda e a terceira sombra guardam os mesmos números da primeira, e o Tamanho vai de −100 a 200', () => {
    const p = run(base, [upd('a', { shadow: sh, shadow2: { ...sh, color: '#17181e', spread: 7 }, shadow3: { color: '#000000', x: 0, y: 70, blur: 160, power: 60 } })]);
    const a = clip(p, 'a');
    expect(a.shadow).toEqual(sh);
    expect(a.shadow2?.spread).toBe(7);
    expect(a.shadow3).toEqual({ color: '#000000', x: 0, y: 70, blur: 160, spread: 0, power: 60 });
    // Da de cima para a de baixo, só as que têm força.
    expect(shadowsOf(clip(run(p, [upd('a', { shadow2: { power: 0 } })]), 'a')).map((s) => s.color)).toEqual(['#3b3c46', '#000000']);
    expect(fails(base, upd('a', { shadow2: { spread: 201 } }))).toMatch(/shadow2\.spread vai de -100 a 200/);
    expect(fails(base, upd('a', { shadow: { blur: 401 } }))).toMatch(/shadow\.blur vai de 0 a 400/);
    expect(clip(run(p, [upd('a', { shadow2: null })]), 'a').shadow2).toBeUndefined();
  });
  it('cada sombra tem os pontos de animação dela, e a sombra desligada avisa como ligar', () => {
    const p = run(base, [upd('a', { shadow: sh, shadow2: sh }), { op: 'setKeyframe', clipId: 'a', prop: 'shadow2Spread', t: 0, v: 0, ease: 'linear' }, { op: 'setKeyframe', clipId: 'a', prop: 'shadow2Spread', t: 2, v: 40 }]);
    expect(lookClip(clip(p, 'a'), 1).shadow2?.spread).toBeCloseTo(20, 5);
    expect(lookClip(clip(p, 'a'), 1).shadow?.spread).toBe(3);
    expect(fails(base, { op: 'setKeyframe', clipId: 'a', prop: 'shadow3Blur', t: 0, v: 10 })).toMatch(/shadow3/);
  });
  it('projeto de antes: a sombra sem Tamanho abre com 0, e a imagem guardada do trecho muda quando uma sombra muda', () => {
    const old = JSON.parse(JSON.stringify(run(base, [upd('a', { shadow: sh })])));
    delete old.clips.find((c: { id: string }) => c.id === 'a').shadow.spread;
    expect(clip(parseProject(old), 'a').shadow?.spread).toBe(0);
    const p = run(base, [upd('a', { shadow: sh })]);
    expect(rangeSignature(run(p, [upd('a', { shadow3: sh })]), 0, 1)).not.toBe(rangeSignature(p, 0, 1));
  });
  it('a sombra do grupo vale como peça só também na segunda e na terceira', () => {
    const p = run(base, [box('b'), group(['a', 'b'], 'g'), upd('g', { shadow3: sh })]);
    expect(show(items(p))).toEqual([{ '*1': ['a', 'b'] }]);
  });
});

describe('pedido 2: Onda em círculo', () => {
  const wave = (extra: object = {}, id = 'onda', start = 1): Op => ({ op: 'addClip', clip: { kind: 'shape', id, start, wave: { out: 'a', in: 'b', ...extra } } }) as Op;
  const base = run(createProject(), [box('a'), box('b'), wave()]);
  const w = (p: Project, id = 'onda') => clip(p, id) as unknown as WaveClip;
  /** Como `show`, com as cenas cortadas pela onda marcadas: ~dentro e ~fora. */
  const cut = (list: DrawItem[]): unknown[] =>
    list.map((l) => (l.kind === 'group' ? (l.cuts ? { [`~${l.cuts.map((c) => (c.inside ? 'dentro' : 'fora')).join('+')}${l.op === 'lighter' ? '+' : ''}`]: cut(l.items) } : { [`${l.wrap ? '*' : ''}${l.opacity}`]: cut(l.items) }) : l.kind === 'clip' ? l.clip.id : l.kind === 'scene' ? l.clips.map((c) => c.id) : l.kind));

  it('nasce com os números do pedido, 0,95 s, e por cima do que está na tela', () => {
    const o = w(base);
    expect(o.duration).toBe(0.95);
    expect(o.name).toBe('Onda em círculo');
    expect(o.wave).toEqual({ out: 'a', in: 'b', radius: 0, ease: 'custom', curve: [0.65, 0, 0.35, 1], soft: 0, ring: true, inner: 150, outer: 110, glow: '#8f88ff', core: '#ebe9ff', power: 100 });
    expect((o as unknown as Layer3DClip).level).toBe(1);
    // Abre de novo igual.
    expect(w(parseProject(JSON.parse(JSON.stringify(base)))).wave).toEqual(o.wave);
  });
  it('recusa com aviso claro o que não vale', () => {
    const empty = run(createProject(), [box('a'), box('b')]);
    expect(fails(empty, wave({ in: 'a' }))).toMatch(/duas cenas diferentes/);
    expect(fails(empty, wave({ in: 'nada' }))).toMatch(/"nada" não existe/);
    expect(fails(empty, wave({ soft: 201 }))).toMatch(/wave\.soft vai de 0 a 200/);
    expect(fails(empty, wave({ cor: 1 }))).toMatch(/wave\.cor não existe/);
    expect(fails(empty, { op: 'addClip', clip: { kind: 'shape', id: 'o', start: 0, duration: 5, wave: { out: 'a', in: 'b' } } } as Op)).toMatch(/dura de 0.1 a 4 s/);
    expect(fails(empty, { op: 'addClip', clip: { kind: 'shape', id: 'o', start: 0, threeD: true, wave: { out: 'a', in: 'b' } } } as Op)).toMatch(/forma comum/);
    expect(fails(base, upd('onda', { duration: 9 }))).toMatch(/dura de 0.1 a 4 s/);
    expect(fails(base, upd('onda', { threeD: true }))).toMatch(/é plana/);
    expect(fails(base, upd('a', { wave: { soft: 3 } }))).toMatch(/não é uma Onda em círculo/);
    expect(fails(base, wave({ out: 'onda' }, 'o2'))).toMatch(/não entra em outra onda/);
    expect(fails(base, { op: 'setKeyframe', clipId: 'a', prop: 'wavePower', t: 0, v: 50 })).toMatch(/Onda em círculo/);
  });
  it('antes só a cena que sai, durante as duas cortadas pelo círculo, depois só a que entra', () => {
    expect(cut(items(base, 0.5))).toEqual(['a']);
    expect(cut(items(base, 1.4))).toEqual([{ '1': [{ '~fora': ['a'] }, { '~dentro+': ['b'] }] }, 'onda']);
    expect(cut(items(base, 2.5))).toEqual(['b']);
    expect(waveState(base, 'a', 1.4)).toHaveLength(1);
    expect([waveState(base, 'a', 0.5), waveState(base, 'b', 0.5), waveState(base, 'a', 2.5), waveState(base, 'b', 2.5)]).toEqual(['whole', 'hidden', 'hidden', 'whole']);
  });
  it('fechar: a cena que sai fica dentro do círculo, que encolhe', () => {
    const p = run(base, [upd('onda', { wave: { close: true } })]);
    expect(cut(items(p, 1.4))).toEqual([{ '1': [{ '~dentro': ['a'] }, { '~fora+': ['b'] }] }, 'onda']);
    const [r1, r2] = [1.2, 1.8].map((t) => waveCircle(settle(p, t), w(settle(p, t)), t).r);
    expect(r1).toBeGreaterThan(r2);
  });
  it('uma cena entra por uma onda e sai pela seguinte', () => {
    const p = run(base, [box('c'), wave({ out: 'b', in: 'c' }, 'onda2', 3)]);
    expect([0.5, 2.5, 3.97].map((t) => cut(items(p, t)))).toEqual([['a'], ['b'], ['c']]);
    expect(cut(items(p, 3.4))).toEqual([{ '1': [{ '~fora': ['b'] }, { '~dentro+': ['c'] }] }, 'onda2']);
  });
  it('um grupo como cena entra como uma peça só enquanto a onda passa, e as camadas dele somem junto', () => {
    const p = run(createProject(), [box('a1'), box('a2'), group(['a1', 'a2'], 'a'), box('b1'), box('b2', { threeD: true }), group(['b1', 'b2'], 'b'), wave()]);
    expect(cut(items(p, 0.5))).toEqual(['a1', 'a2']);
    expect(cut(items(p, 1.4))).toEqual([{ '1': [{ '~fora': [{ '*1': ['a1', 'a2'] }] }, { '~dentro+': [{ '*1': ['b1', ['b2']] }] }] }, 'onda']);
    expect(cut(items(p, 2.5))).toEqual(['b1', ['b2']]);
  });
  it('o raio segue a curva, vai até o raio final e o centro é a Posição da onda (com ◆)', () => {
    const p = run(base, [upd('onda', { wave: { radius: 2150 } }), set('onda', 'x', 0), set('onda', 'y', -265)]);
    const at = (t: number) => waveCircle(settle(p, t), w(settle(p, t)), t);
    expect(at(1).r).toBe(0);
    expect(at(1.475).r).toBeCloseTo(1075, 0);
    expect(at(1.949).r).toBeGreaterThan(2140);
    expect([at(1.4).x, at(1.4).y]).toEqual([640, 95]);
    // Sozinho: passa do canto mais distante, com o anel inteiro para fora do quadro.
    const auto = waveCircle(base, w(base), 1.4);
    expect(auto.max).toBeCloseTo(Math.hypot(640, 360) + 150, 3);
    // Seguindo uma camada: o meio dela, com a Posição da onda por cima.
    const f = run(p, [set('a', 'x', 300), set('a', 'y', 100), upd('onda', { wave: { follow: 'a' } })]);
    const o = waveCircle(settle(f, 1.4), w(settle(f, 1.4)), 1.4);
    expect([o.x, o.y]).toEqual([940, 195]);
  });
  it('Rastro ao andar: os raios por onde o círculo passa no quadro; sem ele (ou com a onda quase parada), um só', () => {
    const plain = run(base, [upd('onda', { wave: { radius: 2150 } })]);
    const p = run(plain, [upd('onda', { motionBlur: 100 })]);
    const radii = (q: Project, t: number, opts = {}) => waveRadii(q, w(q), waveCircle(q, w(q), t), t, opts, 1);
    const r = waveCircle(p, w(p), 1.475).r;
    expect(radii(plain, 1.475)).toEqual([r]);
    const list = radii(p, 1.475);
    expect(list.length).toBeGreaterThan(8);
    // O obturador fica aberto o quadro inteiro, com o instante no meio.
    const half = 0.5 / p.settings.fps;
    expect(Math.min(...list)).toBeGreaterThan(waveCircle(p, w(p), 1.475 - half).r);
    expect(Math.max(...list)).toBeLessThan(waveCircle(p, w(p), 1.475 + half).r);
    expect(list.reduce((a, b) => a + b, 0) / list.length).toBeCloseTo(r, 0);
    // Dentro de um grupo que já faz o rastro, e no primeiro instante da onda, não há o que borrar.
    expect(radii(p, 1.475, { trail: false })).toEqual([r]);
    expect(radii(p, 1)).toHaveLength(1);
  });
  it('o anel nasce aberto em volta do centro, encosta na borda quando o círculo cresce, e com rastro se espalha', () => {
    const peak = (radii: number[]) => waveRingStops(w(base).wave, radii, () => 1)!.stops.reduce((a, b) => (b.c[3] > a.c[3] ? b : a));
    // Círculo de 10 px: o miolo do anel fica a 57,7% de 0 a 120. A partir de 150 (a largura para dentro), na borda.
    expect(peak([10]).r).toBeCloseTo((150 / 260) * 120, 5);
    expect(peak([150]).r).toBeCloseTo(150, 5);
    expect(peak([600]).r).toBeCloseTo(600, 5);
    expect(peak([600]).c[3]).toBeCloseTo(0.95, 5);
    // No começo de tudo não há anel, e ele acende nos primeiros px do raio.
    expect(waveRingStops(w(base).wave, [0], () => 1)).toBeNull();
    expect(peak([1]).c[3]).toBeCloseTo(0.475, 5);
    // Com rastro, o pico baixa e a luz se espalha pelos raios por onde passou.
    const spread = peak([560, 580, 600, 620, 640]);
    expect(spread.c[3]).toBeLessThan(0.7);
    expect(spread.r).toBeGreaterThan(550);
    expect(spread.r).toBeLessThan(650);
  });
  it('a força, a borda, as larguras e as cores do anel aceitam pontos de animação', () => {
    const p = run(base, [
      { op: 'setKeyframe', clipId: 'onda', prop: 'wavePower', t: 0, v: 100, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'onda', prop: 'wavePower', t: 0.5, v: 20, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'onda', prop: 'waveSoft', t: 0, v: 0, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'onda', prop: 'waveSoft', t: 0.5, v: 100, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'onda', prop: 'waveGlow', t: 0, v: colorToNum('#ff0000')!, ease: 'linear' },
    ]);
    const now = lookClip(w(p), 1.25).wave;
    expect([now.power, now.soft, now.glow]).toEqual([60, 50, '#ff0000']);
  });
  it('mudar a onda muda só o que veio, e apagar uma cena leva a onda junto', () => {
    const p = run(base, [upd('onda', { wave: { soft: 40, ease: 'easeOut', glow: '#fff' } })]);
    expect(w(p).wave).toMatchObject({ out: 'a', in: 'b', soft: 40, ease: 'easeOut', glow: '#ffffff', inner: 150 });
    expect(w(p).wave.curve).toBeUndefined();
    expect(run(base, [{ op: 'removeClip', clipId: 'b' }]).clips.map((c) => c.id)).toEqual(['a']);
    const f = run(base, [box('c'), upd('onda', { wave: { follow: 'c' } })]);
    expect(w(run(f, [{ op: 'removeClip', clipId: 'c' }])).wave.follow).toBeUndefined();
  });
  it('a imagem guardada de um trecho muda quando a onda da cena muda, mesmo com a onda fora do trecho', () => {
    const plain = run(createProject(), [box('a'), box('b')]);
    expect(rangeSignature(base, 0, 0.5)).not.toBe(rangeSignature(plain, 0, 0.5));
    expect(rangeSignature(run(base, [upd('onda', { start: 2 })]), 0, 0.5)).not.toBe(rangeSignature(base, 0, 0.5));
    expect(rangeSignature(run(base, [upd('onda', { wave: { soft: 9 } })]), 1, 1.5)).not.toBe(rangeSignature(base, 1, 1.5));
  });
});

describe('pedido 5: pontinhos que se afastam da onda', () => {
  const dots = { type: 'dots', color: '#cdcbff26', size: 40, width: 4 };
  const bg = (id: string, react?: object | null, extra: object = {}): Op => ({ op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 4, shape: { type: 'rect', width: 1280, height: 720, color: '#101020', pattern: { ...dots, ...(react ? { react } : {}) } }, ...extra } }) as Op;
  const wave: Op = { op: 'addClip', clip: { kind: 'shape', id: 'onda', start: 1, wave: { out: 'a', in: 'b', radius: 1000, ease: 'linear' } } } as Op;
  const base = run(createProject(), [box('a'), box('b'), wave, bg('fundo', { to: 'onda' })]);
  const shape = (p: Project, id = 'fundo') => (clip(p, id) as unknown as ShapeClip).shape;

  it('nasce com os números do pedido e muda só o que veio; null tira', () => {
    expect(shape(base).pattern?.react).toEqual({ to: 'onda', band: 300, force: 64, grow: 1.5, glow: 0.55 });
    const p = run(base, [upd('fundo', { shape: { pattern: { react: { force: -120 } } } })]);
    expect(shape(p).pattern?.react).toEqual({ to: 'onda', band: 300, force: -120, grow: 1.5, glow: 0.55 });
    expect(shape(run(p, [upd('fundo', { shape: { pattern: { react: null } } })])).pattern).toEqual(dots);
    // Abre de novo igual.
    expect(shape(parseProject(JSON.parse(JSON.stringify(p)))).pattern?.react?.force).toBe(-120);
  });
  it('recusa com aviso claro o que não vale', () => {
    const p = run(createProject(), [box('a'), box('b'), wave, box('q')]);
    expect(fails(p, bg('f', { to: 'nada' }))).toMatch(/"nada" não existe/);
    expect(fails(p, bg('f', { to: 'q' }))).toMatch(/Onda em círculo ou uma forma redonda/);
    expect(fails(p, bg('f', { to: 'onda', band: 10 }))).toMatch(/react\.band .* vai de 20 a 1000/);
    expect(fails(p, bg('f', { to: 'onda', force: 301 }))).toMatch(/react\.force .* vai de -300 a 300/);
    expect(fails(p, bg('f', { to: 'onda', cor: 1 }))).toMatch(/react\.cor não existe/);
    expect(fails(p, bg('f', { to: 'onda' }, { threeD: true }))).toMatch(/não vale numa forma 3D/);
    expect(fails(base, upd('fundo', { threeD: true }))).toMatch(/só vale num fundo plano/);
    expect(fails(p, { op: 'addClip', clip: { kind: 'shape', id: 'f', start: 0, shape: { pattern: { type: 'grid', color: '#fff', react: { to: 'onda' } } } } } as Op)).toMatch(/vale só no quadriculado de pontos/);
    expect(fails(p, { op: 'setKeyframe', clipId: 'q', prop: 'dotsForce', t: 0, v: 10 })).toMatch(/react/);
  });
  it('a conta do pedido: 1 em cima da borda do círculo, 0 a uma faixa dela, com a subida suave', () => {
    const re = { x: 0, y: 0, r: 500, band: 300, force: 64, grow: 1.5, glow: 0.55 };
    expect(reactionAmount(re, 500, 0)).toBe(1);
    expect(reactionAmount(re, 0, 800)).toBe(0);
    expect(reactionAmount(re, 199, 0)).toBe(0);
    // A meia faixa: u = 0,5 e q = u²(3 − 2u) = 0,5. A um quarto dela: u = 0,75 e q = 0,84375.
    expect(reactionAmount(re, 350, 0)).toBeCloseTo(0.5, 9);
    expect(reactionAmount(re, 0, 575)).toBeCloseTo(0.84375, 9);
  });
  it('reage só enquanto a onda passa, com o círculo dela; e a uma forma redonda, pelo tamanho e pela posição dela', () => {
    const at = (p: Project, t: number) => reactionAt(settle(p, t), clip(settle(p, t), 'fundo') as unknown as ShapeClip, t);
    expect(at(base, 0.5)).toBeNull();
    expect(at(base, 2.5)).toBeNull();
    expect(at(base, 1.475)).toMatchObject({ x: 640, y: 360, band: 300, force: 64 });
    expect(at(base, 1.475)!.r).toBeCloseTo(500, 3);
    const p = run(createProject(), [
      { op: 'addClip', clip: { kind: 'shape', id: 'bola', start: 1, duration: 2, shape: { type: 'ellipse', width: 200, height: 200, color: '#ffffff' } } } as Op,
      set('bola', 'x', 100),
      { op: 'setKeyframe', clipId: 'bola', prop: 'scale', t: 0, v: 1, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'bola', prop: 'scale', t: 2, v: 5, ease: 'linear' },
      bg('fundo', { to: 'bola', band: 100 }),
    ]);
    expect(at(p, 0.5)).toBeNull();
    expect(at(p, 2)).toMatchObject({ x: 740, y: 360, r: 300, band: 100 });
  });
  it('a largura, a força, o aumento e o brilho aceitam pontos de animação', () => {
    const p = run(base, [
      { op: 'setKeyframe', clipId: 'fundo', prop: 'dotsForce', t: 0, v: 0, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'fundo', prop: 'dotsForce', t: 2, v: 100, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'fundo', prop: 'dotsGlow', t: 0, v: 0, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'fundo', prop: 'dotsGlow', t: 2, v: 1, ease: 'linear' },
    ]);
    const now = lookClip(clip(p, 'fundo') as unknown as ShapeClip, 1).shape.pattern!.react!;
    expect([now.force, now.glow, now.band]).toEqual([50, 0.5, 300]);
  });
  it('com Rastro ao andar no fundo, ele é desenhado em vários instantes só enquanto a onda empurra os pontos', () => {
    const p = run(base, [upd('fundo', { motionBlur: 55 })]);
    const shots = (q: Project, t: number) => motionSamples(q, q.clips.filter((c) => c.id === 'fundo'), t)?.length ?? 1;
    expect(shots(p, 1.4)).toBeGreaterThan(2);
    expect(shots(p, 0.5)).toBe(1);
    expect(shots(p, 3)).toBe(1);
    expect(shots(base, 1.4)).toBe(1);
  });
  it('a onda que sai do projeto leva a reação junto, e a imagem guardada muda quando a reação muda', () => {
    expect(shape(run(base, [{ op: 'removeClip', clipId: 'onda' }])).pattern).toEqual(dots);
    expect(rangeSignature(run(base, [upd('fundo', { shape: { pattern: { react: { force: 10 } } } })]), 1, 1.5)).not.toBe(rangeSignature(base, 1, 1.5));
  });
});

describe('pedido 4: uma frase virando a outra', () => {
  const title = (id: string, text: string, start: number, extra: object = {}): Op => ({ op: 'addClip', clip: { kind: 'title', id, text, start, duration: 2, ...extra } }) as Op;
  const base = run(createProject(), [title('a', 'Digite o tema', 0), title('b', 'Escolha o estilo', 2, { morph: { from: 'a' } })]);
  const morph = (p: Project, id = 'b') => (clip(p, id) as unknown as TitleClip).morph;
  // Letras de 50 px lado a lado, na linha `line`, começando em `x0`.
  const row = (text: string, x0 = 0, line = 0): MorphGlyph[] => [...text.replace(/\s/g, '')].map((ch, i) => ({ ch, line, x: x0 + i * 50, y: line * 100 }));

  it('nasce com os números do anúncio e muda só o que veio; null tira', () => {
    expect(morph(base)).toEqual({ ...DEFAULT_MORPH, from: 'a' });
    const p = run(base, [upd('b', { morph: { reach: 400, enterEase: 'linear', leaveCurve: [0.3, 0, 0.7, 1] } })]);
    expect(morph(p)).toMatchObject({ from: 'a', reach: 400, enterEase: 'linear', leaveEase: 'custom', leaveCurve: [0.3, 0, 0.7, 1], stayTime: 0.48 });
    expect(morph(run(p, [upd('b', { morph: null })]))).toBeUndefined();
    // Abre de novo igual.
    expect(morph(parseProject(JSON.parse(JSON.stringify(p))))).toEqual(morph(p));
  });
  it('recusa com aviso claro o que não vale', () => {
    expect(fails(base, title('c', 'x', 4, { morph: {} }))).toMatch(/morph\.from é o id do título de antes/);
    expect(fails(base, title('c', 'x', 4, { morph: { from: 'nada' } }))).toMatch(/"nada" não existe/);
    expect(fails(run(base, [box('q')]), title('c', 'x', 4, { morph: { from: 'q' } }))).toMatch(/tem de ser um título/);
    expect(fails(base, upd('b', { morph: { from: 'b' } }))).toMatch(/escolha outro título/);
    expect(fails(base, upd('a', { morph: { from: 'b' } }))).toMatch(/daria a volta/);
    expect(fails(base, upd('b', { morph: { reach: 2001 } }))).toMatch(/morph\.reach vai de 0 a 2000/);
    expect(fails(base, upd('b', { morph: { leaveTime: 0.01 } }))).toMatch(/morph\.leaveTime vai de 0.05 a 5/);
    expect(fails(base, upd('b', { morph: { order: 'cima' } }))).toMatch(/morph\.order: left, right, middle/);
    expect(fails(base, upd('b', { morph: { stayEase: 'hold' } }))).toMatch(/morph\.stayEase/);
    expect(fails(base, upd('b', { morph: { cor: 1 } }))).toMatch(/morph\.cor não existe/);
    expect(fails(run(base, [box('q')]), upd('q', { morph: { from: 'a' } }))).toMatch(/vale só entre dois títulos/);
    // É a entrada do título: não vale junto com um efeito de Entrada, nem com um dos dois no 3D.
    expect(fails(base, upd('b', { textFx: { in: { effect: 'typewriter' } } }))).toMatch(/tire a passagem/);
    expect(fails(base, title('c', 'x', 4, { morph: { from: 'a' }, textFx: { in: { effect: 'typewriter' } } }))).toMatch(/não vale junto com um efeito de Entrada/);
    expect(fails(base, upd('b', { threeD: true }))).toMatch(/ainda não vale com título no 3D/);
    expect(fails(base, upd('a', { threeD: true }))).toMatch(/ainda não vale com título no 3D/);
    expect(fails(run(base, [upd('b', { morph: null }), upd('a', { threeD: true })]), upd('b', { morph: { from: 'a' } }))).toMatch(/ainda não vale com título no 3D/);
  });
  it('tirar a frase de antes tira a passagem; a frase nova volta a entrar sozinha', () => {
    const p = run(base, [{ op: 'removeClip', clipId: 'a' }]);
    expect(morph(p)).toBeUndefined();
    expect(p.clips.map((c) => c.id)).toEqual(['b']);
  });
  it('letras que ficam: linha com linha, na mesma ordem, maiúscula diferente de minúscula, e só até a distância máxima', () => {
    const pairs = (a: MorphGlyph[], b: MorphGlyph[], reach = 260) => matchLetters(a, b, reach).map(([i, j]) => a[i].ch + b[j].ch + (j - i)).join(' ');
    expect(pairs(row('abcd'), row('xbcd'))).toBe('bb0 cc0 dd0');
    // A mesma ordem: "ab" e "ba" só ligam uma letra.
    expect(matchLetters(row('ab'), row('ba'), 260)).toHaveLength(1);
    expect(pairs(row('Aa'), row('aA'))).toMatch(/^(AA|aa)/);
    expect(matchLetters(row('A'), row('a'), 260)).toEqual([]);
    // Longe demais (300 px): não liga; no limite exato também não (a distância tem de ser menor).
    expect(matchLetters(row('a'), row('a', 300), 260)).toEqual([]);
    expect(matchLetters(row('a'), row('a', 260), 260)).toEqual([]);
    expect(matchLetters(row('a'), row('a', 259), 260)).toEqual([[0, 0]]);
    // Linhas diferentes não se ligam.
    expect(matchLetters(row('abc'), row('abc', 0, 1), 260)).toEqual([]);
    expect(matchLetters([...row('ab'), ...row('cd', 0, 1)], [...row('cd'), ...row('ab', 0, 1)], 260)).toEqual([]);
  });
  it('a hora de cada letra: as que ficam esperam, as que saem e entram vão em fila pela posição e pela linha', () => {
    const m = { ...DEFAULT_MORPH, from: 'a' };
    const a = row('abxy');
    const b = [...row('abzw'), ...row('q', 100, 1)];
    const plan = morphPlan(m, a, b, [0, 1000], [0, 1000]);
    expect(plan.stay).toEqual([{ a: 0, b: 0, at: 0.02 }, { a: 1, b: 1, at: 0.02 }]);
    // Saem: 0,10 s a cada 1000 px da borda esquerda.
    expect(plan.leave.map((s) => [s.a, +s.at.toFixed(4)])).toEqual([[2, 0.01], [3, 0.015]]);
    // Entram: 0,17 s de espera + 0,26 s a cada 1000 px + 0,07 s por linha.
    expect(plan.enter.map((s) => [s.b, +s.at.toFixed(4)])).toEqual([[2, 0.196], [3, 0.209], [4, 0.266]]);
    expect(plan.total).toBeCloseTo(0.266 + 0.46, 6);
    // Da direita e do meio para as pontas.
    expect(morphPlan({ ...m, order: 'right' }, a, b, [0, 1000], [0, 1000]).leave.map((s) => +s.at.toFixed(4))).toEqual([0.09, 0.085]);
    expect(morphPlan({ ...m, order: 'middle' }, a, b, [0, 200], [0, 200]).leave.map((s) => +s.at.toFixed(4))).toEqual([0, 0.005]);
    // Sem as letras que ficam, todas saem e todas entram.
    const all = morphPlan({ ...m, keep: false }, a, b);
    expect([all.stay.length, all.leave.length, all.enter.length]).toEqual([0, 4, 5]);
  });
  it('a frase de antes some quando a seguinte começa a nascer, e a seguinte não aparece antes disso', () => {
    expect(morphSources(base).get('a')).toBe(2);
    const late = run(base, [upd('a', { duration: 4 }), upd('b', { morph: { delay: 0.5 } })]);
    expect(morphSources(late).get('a')).toBe(2.5);
    expect(morphStart(clip(late, 'b') as unknown as TitleClip)).toBe(2.5);
    // A lista guardada acompanha as operações (elas mudam as camadas no lugar).
    expect(morphSources(run(late, [upd('b', { morph: null })])).size).toBe(0);
  });
  it('a mistura da cor vai da antiga para a nova', () => {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#23222b', '#4f46e5', 0)).toBe('#23222b');
    expect(mixHex('#23222b', '#4F46E5', 1)).toBe('#4f46e5');
    expect(mixHex('#fff', '#000', 1)).toBe('#000000');
    expect(mixHex('red', '#000000', 0.5)).toBeNull();
  });
  it('o trecho preparado é refeito quando muda a passagem ou a frase de antes', () => {
    const sig = (p: Project) => rangeSignature(p, 2, 3);
    expect(sig(run(base, [upd('b', { morph: { reach: 100 } })]))).not.toBe(sig(base));
    expect(sig(run(base, [upd('a', { text: 'Digite a prova' })]))).not.toBe(sig(base));
    expect(sig(run(base, [set('a', 'x', 40)]))).not.toBe(sig(base));
    // E o trecho da frase de antes, quando muda a hora em que ela some.
    const long = run(base, [upd('a', { duration: 4 })]);
    expect(rangeSignature(run(long, [upd('b', { morph: { delay: 0.5 } })]), 2, 3)).not.toBe(rangeSignature(long, 2, 3));
  });
  it('copiar e colar as duas frases leva a passagem junto', () => {
    const [a, b] = relinkClips(createProject(), base.clips, new Map([['a', 'a2'], ['b', 'b2']]), new Map());
    expect([a.id, b.id, (b as unknown as TitleClip).morph?.from]).toEqual(['a2', 'b2', 'a2']);
    // Só a frase nova, num projeto sem a de antes: entra sozinha.
    expect((relinkClips(createProject(), [base.clips[1]], new Map([['b', 'b2']]), new Map())[0] as unknown as TitleClip).morph).toBeUndefined();
  });
});
