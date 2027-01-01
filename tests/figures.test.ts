import { describe, expect, it } from 'vitest';
import { FIGURES, figureTints, retint } from '../src/core/figures';
import { FIGURE_ART } from '../src/core/figureArt';
import { jointsOf } from '../src/core/figureInfo';
import { movesFor, runsOf } from '../src/core/figureMoves';
import { foldsAlone } from '../src/core/groupFold';
import { type Clip, createProject, parseProject, type Project, type ShapeClip } from '../src/core/model';
import { applyOps, type Op, OpValidationError } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { reframeProject } from '../src/core/reframe';
import { outerOf } from '../src/core/attach';

const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project;
const by = (p: Project, id: string) => p.clips.find((c) => c.id === id) as ShapeClip;
const errors = (p: Project, op: unknown) => {
  try {
    applyOps(p, [op as Op]);
  } catch (e) {
    if (e instanceof OpValidationError) return e.errors.map((x) => x.message).join(' ');
    throw e;
  }
  return '';
};
const base = () => createProject('t');
const keys = (c: Clip, prop: string) => c.props[prop]?.keyframes ?? [];
const withFigure = (figure: string, more = {}) => run(base(), { op: 'addFigure', figure, id: 'f', at: 1, duration: 8, ...more } as Op);

describe('figuras de recorte de papel', () => {
  it('cada figura entra como um grupo com as juntas, e volta igual do arquivo', () => {
    for (const f of FIGURES.filter((x) => x.id !== 'papel')) {
      const p = withFigure(f.id);
      const art = FIGURE_ART.find((a) => a.id === f.id);
      const root = by(p, 'f');
      expect(root.group?.figure?.id).toBe(f.id);
      expect(jointsOf(p, root).length).toBe(art ? art.parts.filter((q) => q.at).length : 0);
      expect(parseProject(JSON.parse(JSON.stringify(p))).clips).toEqual(p.clips);
      for (const c of p.clips.filter((x) => x.kind === 'shape' && !x.group)) expect(foldsAlone(p, root), c.id).toBe(true);
      if (f.move) expect(movesFor(p, root)).toContain(f.move);
    }
  });
  it('girar o braço leva a mão junto', () => {
    const p = withFigure('homem');
    const q = run(p, { op: 'setProperty', clipId: 'f_bracoD', prop: 'rotZ', value: -90 });
    const at = (x: Project) => {
      const s = outerOf(x, by(x, 'f_maoD_1'), 2)!.sim;
      return JSON.stringify(s);
    };
    expect(at(p)).not.toBe(at(q));
  });
  it('virada: a cabeça da ovelha olha para o outro lado e pastar continua descendo', () => {
    for (const flip of [false, true]) {
      const p = run(withFigure('ovelha', { flip }), { op: 'moveFigure', clipId: 'f', move: 'pastar' });
      const neck = keys(by(p, 'f_pescoco'), 'rotZ').map((k) => k.v);
      expect(Math.max(...neck.map((v) => v * (flip ? -1 : 1)))).toBeGreaterThan(40);
      expect(Math.min(...neck.map((v) => v * (flip ? -1 : 1)))).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('movimentos prontos', () => {
  it('falar escreve pontos comuns, começa e acaba no repouso, e a mesma semente dá o mesmo gesto', () => {
    const go = () => run(withFigure('homem'), { op: 'moveFigure', clipId: 'f', move: 'falar' });
    const [p, q] = [go(), go()];
    for (const id of ['f_cabeca', 'f_bracoD', 'f_maoD']) {
      const k = keys(by(p, id), 'rotZ');
      expect(k.length).toBeGreaterThan(5);
      expect(k.every((x) => x.group === 'falar')).toBe(true);
      expect([k[0].v, k.at(-1)!.v, k[0].t, k.at(-1)!.t]).toEqual([0, 0, 0, 8]);
      expect(keys(by(q, id), 'rotZ').map((x) => [x.t, x.v])).toEqual(k.map((x) => [x.t, x.v]));
    }
    expect(runsOf(p, by(p, 'f'))).toMatchObject([{ tag: 'falar', from: 0, to: 8, force: 1, speed: 1 }]);
  });
  it('a fala manda: calado entre as falas', () => {
    const p = run(withFigure('homem'), { op: 'moveFigure', clipId: 'f', move: 'falar', speech: [[0.5, 2], [5, 7]] });
    for (const t of [3.5, 4, 4.5]) for (const prop of ['rotZ', 'y']) expect(evalClipProp(by(p, 'f_cabeca'), prop, 1 + t), `${prop} ${t}`).toBeCloseTo(0, 2);
    expect(Math.abs(Math.min(...[3.6, 4, 4.4].map((t) => evalClipProp(by(p, 'f_bracoD'), 'rotZ', 1 + t))))).toBeLessThan(1);
  });
  it('refazer troca só os pontos da etiqueta, e o feito à mão fica', () => {
    let p = run(withFigure('homem'), { op: 'moveFigure', clipId: 'f', move: 'falar' });
    p = run(p, { op: 'setKeyframe', clipId: 'f_pernaE', prop: 'rotZ', t: 3, v: 33 });
    const before = keys(by(p, 'f_cabeca'), 'rotZ').map((k) => k.v);
    p = run(p, { op: 'moveFigure', clipId: 'f', move: 'falar', tag: 'falar', force: 2, seed: 9 });
    expect(keys(by(p, 'f_cabeca'), 'rotZ').map((k) => k.v)).not.toEqual(before);
    expect(keys(by(p, 'f_pernaE'), 'rotZ').map((k) => k.v)).toEqual([33]);
    expect(runsOf(p, by(p, 'f'))).toMatchObject([{ tag: 'falar', force: 2, seed: 9 }]);
    p = run(p, { op: 'moveFigure', clipId: 'f', move: null });
    expect(runsOf(p, by(p, 'f'))).toEqual([]);
    expect(by(p, 'f').group!.figure!.moves).toBeUndefined();
    expect(keys(by(p, 'f_pernaE'), 'rotZ')).toHaveLength(1);
  });
  it('nada pula de um quadro para o outro', () => {
    for (const f of FIGURES.filter((x) => x.move && x.kind === 'personagens'))
      for (const seed of [1, 2, 3, 4, 5]) for (const move of movesFor(withFigure(f.id), by(withFigure(f.id), 'f'))) {
        const p = run(withFigure(f.id), { op: 'moveFigure', clipId: 'f', move, seed });
        for (const c of jointsOf(p, by(p, 'f'))) for (let i = 1; i < 240; i++) {
          const d = Math.abs(evalClipProp(c, 'rotZ', 1 + i / 30) - evalClipProp(c, 'rotZ', 1 + (i - 1) / 30));
          expect(d, `${f.id} ${move} ${seed} ${c.id} ${i}`).toBeLessThan(c.id === 'f_orelha' ? 13 : 18);
        }
      }
  });
  it('um gesto mudado à mão fica ao refazer o movimento', () => {
    let p = run(withFigure('homem'), { op: 'moveFigure', clipId: 'f', move: 'falar' });
    const k = keys(by(p, 'f_bracoD'), 'rotZ')[4];
    p = run(p, { op: 'setKeyframe', clipId: 'f_bracoD', prop: 'rotZ', t: k.t, v: -77, keyframeId: k.id });
    p = run(p, { op: 'moveFigure', clipId: 'f', move: 'falar', tag: 'falar', seed: 5 });
    expect(evalClipProp(by(p, 'f_bracoD'), 'rotZ', 1 + k.t)).toBeCloseTo(-77, 3);
  });
  it('um movimento por cima de outro: continua de onde a parte estava, sem pulo', () => {
    let p = run(withFigure('homem'), { op: 'moveFigure', clipId: 'f', move: 'falar' });
    const was = (t: number) => evalClipProp(by(p, 'f_cabeca'), 'rotZ', 1 + t);
    const [a, b] = [was(3), was(5)];
    p = run(p, { op: 'moveFigure', clipId: 'f', move: 'acenar', from: 3, to: 5 });
    expect(was(3)).toBeCloseTo(a, 1);
    expect(was(5)).toBeCloseTo(b, 1);
    expect(runsOf(p, by(p, 'f')).map((r) => r.tag)).toEqual(['falar', 'acenar']);
    expect(Math.max(...keys(by(p, 'f_bracoE'), 'rotZ').map((k) => k.v))).toBeGreaterThan(90);
  });
  it('aparar e dividir levam o movimento junto, sem esticar', () => {
    const p = run(withFigure('ovelha'), { op: 'moveFigure', clipId: 'f', move: 'pastar' });
    const was = evalClipProp(by(p, 'f_pescoco'), 'rotZ', 4);
    const q = run(p, { op: 'updateClip', clipId: 'f_pescoco', set: { duration: 5 } });
    expect(evalClipProp(by(q, 'f_pescoco'), 'rotZ', 4)).toBeCloseTo(was, 1);
  });
  it('o que não dá é dito com palavras', () => {
    const p = withFigure('homem');
    expect(errors(p, { op: 'moveFigure', clipId: 'f', move: 'pastar' })).toContain('não sabe pastar');
    expect(errors(p, { op: 'moveFigure', clipId: 'f_cabeca', move: 'falar' })).toContain('grupo de uma figura');
    expect(errors(p, { op: 'addFigure', figure: 'dragao' })).toContain('homem');
    expect(errors(p, { op: 'addFigure', figure: 'homem', colors: { la: '#ffffff' } })).toContain('esta figura tem');
  });
});

describe('cores e formato', () => {
  it('trocar a cor mantém luz e sombra, e voltar dá a cor de fábrica', () => {
    const was = withFigure('homem');
    const tint = figureTints('homem').manto;
    const blue = run(was, { op: 'paintFigure', clipId: 'f', colors: { manto: '#1d4ed8' } });
    const ids = was.clips.filter((c) => c.id.startsWith('f_manto_')).map((c) => c.id);
    expect(ids.some((id) => by(blue, id).shape.color !== by(was, id).shape.color)).toBe(true);
    const back = run(blue, { op: 'paintFigure', clipId: 'f', colors: { manto: tint } });
    for (const id of ids) expect(by(back, id).shape.color).toBe(by(was, id).shape.color);
    expect(retint(tint, tint, '#1d4ed8')).toBe('#1d4ed8');
  });
  it('mudar o formato leva a figura inteira', () => {
    const p = structuredClone(withFigure('homem'));
    const inside = structuredClone(by(p, 'f_maoD_1'));
    reframeProject(p, 1080, 1920);
    expect(by(p, 'f_maoD_1')).toEqual(inside);
    expect(by(p, 'f').props.y.value + by(p, 'f').group!.y).toBeCloseTo(0.44 * 1920, 0);
  });
});

describe('a fala que o Falar segue', () => {
  it('fica guardada ao mudar a força, e null esquece', () => {
    const still = (p: Project) => [3.5, 4, 4.5].every((t) => Math.abs(evalClipProp(by(p, 'f_cabeca'), 'y', 1 + t)) < 0.01);
    let p = run(withFigure('homem'), { op: 'moveFigure', clipId: 'f', move: 'falar', speech: [[0.5, 2], [5, 7]] });
    p = run(p, { op: 'moveFigure', clipId: 'f', move: 'falar', tag: 'falar', force: 1.5 });
    expect(still(p)).toBe(true);
    p = run(p, { op: 'moveFigure', clipId: 'f', move: 'falar', tag: 'falar', speech: null });
    expect(still(p)).toBe(false);
  });
});

describe('personagem de um SVG com juntas', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 400">
    <g data-junta="corpo" data-pivot="100,390"><rect id="tunica" x="60" y="150" width="80" height="240" fill="#fff"/>
      <g id="cabeça" data-junta="cabeca" data-pivot="100,150" data-tip="100,40"><rect x="70" y="40" width="60" height="100" fill="#f96"/></g>
      <g data-junta="bracoD" data-pivot="140,170" transform="translate(0 10)"><rect x="140" y="165" width="50" height="20" fill="#f96"/></g>
    </g></svg>`;
  it('vira figura, com as juntas no lugar e os mesmos movimentos', () => {
    let p = run(base(), { op: 'addDrawing', svg, id: 's', at: 0, duration: 6 });
    const root = by(p, 's');
    expect(root.group?.figure?.id).toBe('desenho');
    expect(jointsOf(p, root).map((j) => [j.group!.joint!.role, j.parentId])).toEqual([['corpo', 's'], ['cabeca', 's_corpo'], ['bracoD', 's_corpo']]);
    const k = (p.settings.height / 400) * 0.6;
    expect(by(p, 's_cabeca').group!.joint!.tip[1]).toBeCloseTo(-110 * k, 0);
    expect(by(p, 's_bracoD').group!.y).toBeCloseTo((180 - 200) * k, 0);
    expect(movesFor(p, root)).toEqual(expect.arrayContaining(['falar', 'acenar', 'parado']));
    p = run(p, { op: 'moveFigure', clipId: 's', move: 'falar' });
    expect(keys(by(p, 's_bracoD'), 'rotZ').length).toBeGreaterThan(5);
    expect(errors(p, { op: 'paintFigure', clipId: 's', colors: { pele: '#ffffff' } })).toContain('veio de um desenho');
  });
});
