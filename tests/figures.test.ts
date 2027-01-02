import { describe, expect, it } from 'vitest';
import { FIGURES, figureArt, figureTints, retint } from '../src/core/figures';
import { FIGURE_ART } from '../src/core/figureArt';
import { LOOKS, lookErrors } from '../src/core/figureCast';
import { jointsOf } from '../src/core/figureInfo';
import { movesFor, runsOf } from '../src/core/figureMoves';
import { foldsAlone } from '../src/core/groupFold';
import { followIndex, followKey, resolveFollow, touchOf } from '../src/core/follow';
import { type Clip, createProject, parseProject, type Project, type ShapeClip } from '../src/core/model';
import { applyOps, type Op, OpValidationError } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { reframeProject } from '../src/core/reframe';
import { applySim, groupPlaneSim, outerOf, settle } from '../src/core/attach';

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
      const art = FIGURE_ART.find((a) => a.id === f.id) ?? (f.kind === 'cenario' ? figureArt(f.id) : undefined);
      const root = by(p, 'f');
      expect(root.group?.figure?.id).toBe(f.id);
      if (art || f.kind !== 'personagens') expect(jointsOf(p, root).length).toBe(art ? art.parts.filter((q) => q.at).length : 0);
      else expect(jointsOf(p, root).map((j) => j.group!.joint!.role)).toEqual(expect.arrayContaining(['corpo', 'cabeca']));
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

describe('a roupa acompanha o braço', () => {
  const T = 3;
  const boxOf = (c: ShapeClip) => {
    const [x, y] = [evalClipProp(c, 'x', T), evalClipProp(c, 'y', T)];
    return { top: y - c.shape.height / 2, low: y + c.shape.height / 2, right: x + c.shape.width / 2, left: x - c.shape.width / 2 };
  };
  const cloth = (p: Project) => p.clips.filter((c): c is ShapeClip => c.kind === 'shape' && !!c.shape.follow && !c.group);
  const bent = (p: Project) => cloth(p).map((c) => resolveFollow(followIndex(p), c, T));
  const turn = (p: Project, v: number): Project => run(p, { op: 'setProperty', clipId: 'f_bracoD', prop: 'rotZ', value: v });

  it('parado, nada muda; com o braço no alto, o pano sobe perto dele e a borda de longe fica', () => {
    const p = withFigure('homem');
    expect(cloth(p).length).toBeGreaterThan(5);
    expect(bent(p)).toEqual(cloth(p));
    const up = turn(p, -30);
    const was = cloth(up);
    const now = bent(up);
    const moved = now.filter((c, i) => c !== was[i]);
    expect(moved.length).toBeGreaterThan(3);
    // O lado do braço anda; o ombro (o topo) e a barra (embaixo) ficam onde estavam.
    const big = was.indexOf([...was].sort((a, b) => b.shape.width * b.shape.height - a.shape.width * a.shape.height)[0]);
    expect(Math.abs(Math.min(...now.map((c) => boxOf(c).top)) - Math.min(...was.map((c) => boxOf(c).top)))).toBeLessThan(1);
    expect(Math.abs(Math.max(...now.map((c) => boxOf(c).low)) - Math.max(...was.map((c) => boxOf(c).low)))).toBeLessThan(1);
    expect(now[big].shape.d).not.toBe(was[big].shape.d);
    expect(settle(up, T).clips.find((c) => c.id === was[big].id)).not.toEqual(was[big]);
  });

  it('virado, dobra espelhado', () => {
    const wide = (flip: boolean) => {
      const p = turn(withFigure('homem', { flip, x: 0 }), flip ? 30 : -30);
      const b = bent(p).map(boxOf);
      const [l, r] = [Math.min(...b.map((q) => q.left)), Math.max(...b.map((q) => q.right))];
      return flip ? [-r, -l] : [l, r];
    };
    wide(true).forEach((v, i) => expect(v).toBeCloseTo(wide(false)[i], 0));
  });

  it('volta igual do arquivo, e o trecho preparado percebe o giro do braço', () => {
    const p = withFigure('homem');
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect(cloth(again).map((c) => c.shape.follow)).toEqual(cloth(p).map((c) => c.shape.follow));
    const key = (q: Project) => JSON.stringify(followKey(followIndex(q), cloth(q)[0], 0, (c) => c.props));
    expect(key(turn(p, -30))).not.toBe(key(p));
  });

  it('sem lugar nem alcance, usa o meio da parte; null solta; número errado é recusado', () => {
    let p = withFigure('homem');
    const id = cloth(p)[0].id;
    p = run(p, { op: 'updateClip', clipId: id, set: { shape: { follow: [{ role: 'bracoD' }] } } });
    const j = by(p, 'f_bracoD');
    const { at, reach } = touchOf(by(p, id).shape.follow![0], j);
    expect(Math.hypot(at[0] - j.group!.x, at[1] - j.group!.y)).toBeLessThan(Math.hypot(...j.group!.joint!.tip));
    expect(reach).toBeGreaterThan(10);
    p = run(p, { op: 'updateClip', clipId: id, set: { shape: { follow: null } } });
    expect(by(p, id).shape.follow).toBeUndefined();
    expect(errors(p, { op: 'updateClip', clipId: id, set: { shape: { follow: [{ role: 'bracoD', reach: 0 }] } } })).toContain('vai de 1');
    expect(errors(p, { op: 'updateClip', clipId: id, set: { shape: { follow: [{ role: 'bracoD', at: [1] }] } } })).toContain('[x, y]');
  });

  it('num SVG, data-segue faz a roupa dobrar com a junta', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 400"><g data-junta="corpo" data-pivot="100,390">
      <g data-junta="bracoD" data-pivot="140,170" data-tip="190,170"><rect x="140" y="160" width="50" height="20" fill="#f96"/></g>
      <g data-segue="bracoD 160,170 40 80%; perna 1,1" transform="translate(0 10)"><rect x="130" y="140" width="40" height="40" fill="#c00"/></g>
      <rect x="60" y="150" width="40" height="40" fill="#c00" data-segue="bracoD"/></g></svg>`;
    const p = run(base(), { op: 'addDrawing', svg, id: 'f', at: 0, duration: 6 });
    const k = (p.settings.height / 400) * 0.6;
    const list = cloth(p).map((c) => c.shape.follow!);
    expect(list).toHaveLength(2);
    expect(list[0]).toHaveLength(1);
    expect(list[0][0]).toMatchObject({ role: 'bracoD', amount: 0.8 });
    expect(list[0][0].at![1]).toBeCloseTo((180 - 200) * k, 0);
    expect(list[0][0].reach).toBeCloseTo(40 * k, 0);
    expect(list[1]).toEqual([{ role: 'bracoD' }]);
    expect(boxOf(bent(turn(p, -30))[0]).top).toBeLessThan(boxOf(cloth(p)[0]).top);
  });
});

describe('andar', () => {
  it('a túnica vai com as pernas e o pé não desce abaixo do chão', () => {
    const p = run(withFigure('homem'), { op: 'moveFigure', clipId: 'f', move: 'andar' });
    expect(keys(by(p, 'f_saia'), 'rotZ').some((k) => Math.abs(Number(k.v)) > 1)).toBe(true);
    for (const leg of ['f_pernaE', 'f_pernaD']) {
      const g = by(p, leg);
      const own = p.clips.filter((c): c is ShapeClip => c.kind === 'shape' && !c.group && c.parentId === leg);
      const low = (t: number) => {
        const [a, dy] = [(evalClipProp(g, 'rotZ', t) * Math.PI) / 180, evalClipProp(g, 'y', t)];
        return Math.max(...own.flatMap((c) => [-1, 1].map((s) => {
          const [x, y] = [c.props.x!.value + (s * c.shape.width) / 2 - g.group!.x, c.props.y!.value + c.shape.height / 2 - g.group!.y];
          return dy + x * Math.sin(a) + y * Math.cos(a);
        })));
      };
      const ground = low(0);
      for (let t = 1; t < 9; t += 0.05) expect(low(t)).toBeLessThan(ground + 2);
    }
  });
});

describe('vento', () => {
  it('a copa balança inteira: nenhum pedaço se descola do outro', () => {
    const p = run(withFigure('arvore'), { op: 'moveFigure', clipId: 'f', move: 'vento', force: 3 });
    const tops = jointsOf(p, by(p, 'f')).filter((j) => /^copa/.test(j.group!.joint!.role));
    const at = (q: Project, [x, y]: [number, number], j: ShapeClip, t: number) => {
      const s = groupPlaneSim(q, by(q, j.id), t)!;
      return applySim(s, x, y);
    };
    expect(tops.length).toBeGreaterThan(2);
    const spot: [number, number] = [tops[0].group!.x + 80, tops[0].group!.y - 60];
    for (let t = 1; t < 9; t += 0.1) {
      const all = tops.map((j) => at(p, spot, j, t));
      for (const [x, y] of all) expect(Math.hypot(x - all[0][0], y - all[0][1])).toBeLessThan(1);
    }
    expect(Math.abs(evalClipProp(tops[0], 'rotZ', 3))).toBeGreaterThan(0.1);
  });
});

describe('o rosto e o guarda-roupa', () => {
  const words = Object.values(LOOKS).flat();
  it('toda peça se desenha sozinha e em par, ou é recusada com palavras', () => {
    const face = (id: string) => JSON.stringify(figureArt(id)!.parts.find((q) => q.key === 'olhos')?.planes.map((x) => x[0]));
    for (const a of words)
      for (const b of words) {
        const id = `pessoa-${a === b ? a : `${a}-${b}`}`;
        if (lookErrors(id).length) expect(figureArt(id)).toBeUndefined();
        else if (!id.includes('costas')) expect(face(id), id).toBe(face('homem'));
        else expect(figureArt(id)!.parts.some((q) => q.key === 'olhos'), id).toBe(false);
      }
  });
  it('a barba nunca encosta na orelha', () => {
    for (const b of ['barba', 'barbao']) {
      const xs = figureArt(`pessoa-${b}`)!.parts.flatMap((q) => q.planes).filter((x) => x[0].startsWith('Barba') && !x[0].includes('túnica')).flatMap((x) => x[2].split(' ').map((q) => Number(q.split(',')[0])));
      expect(Math.min(...xs)).toBeGreaterThan(505);
    }
  });
  it('os olhos piscam, abrem de novo, e tirar o movimento tira a piscada', () => {
    const p = run(withFigure('homem'), { op: 'moveFigure', clipId: 'f', move: 'ouvir' });
    const lid = keys(by(p, 'f_olhos_1'), 'stretchY');
    expect(Math.min(...lid.map((k) => k.v))).toBeCloseTo(0.1);
    expect([lid[0].v, lid.at(-1)!.v]).toEqual([1, 1]);
    expect(keys(by(p, 'f_olhos'), 'x').every((k) => k.v <= 0)).toBe(true);
    expect(runsOf(p, by(p, 'f')).map((r) => r.tag)).toEqual(['ouvir']);
    const q = run(p, { op: 'moveFigure', clipId: 'f', move: null });
    expect(keys(by(q, 'f_olhos_1'), 'stretchY')).toEqual([]);
  });
  it('a sombra da beirada troca de cor com a tinta, cresce com a figura e recusa número errado', () => {
    const rims = (p: Project) => p.clips.flatMap((c) => (c.kind === 'shape' && c.shape.rim ? [c.shape.rim] : []));
    const p = withFigure('homem');
    expect(rims(p).length).toBeGreaterThan(5);
    const q = run(p, { op: 'paintFigure', clipId: 'f', colors: { cabelo: '#e9e0d4' } });
    expect(rims(q).some((r, i) => r.color !== rims(p)[i].color)).toBe(true);
    const back = run(q, { op: 'paintFigure', clipId: 'f', colors: { cabelo: figureTints('homem').cabelo } });
    expect(rims(back)).toEqual(rims(p));
    expect(rims(withFigure('homem', { scale: 2 }))[0].size).toBeCloseTo(rims(p)[0].size * 2, 0);
    const id = p.clips.find((c) => c.kind === 'shape' && c.shape.rim)!.id;
    expect(errors(p, { op: 'updateClip', clipId: id, set: { shape: { rim: { size: -3 } } } })).toContain('shape.rim.size');
  });
});

describe('a pomba', () => {
  const fly = (more: object = {}) => applyOps(applyOps(createProject('t'), [{ op: 'addFigure', figure: 'pomba', id: 'p', at: 0, duration: 4, ...more } as Op]).project, [{ op: 'moveFigure', clipId: 'p', move: 'voar' } as Op]).project;
  const wing = (p: Project, key: string, t: number) => {
    const c = p.clips.find((q) => q.id === `p_${key}_1`) as ShapeClip;
    const tall = evalClipProp(c, 'stretchY', t) * c.shape.height;
    const y = evalClipProp(c, 'y', t);
    return { tall, top: y - tall / 2, bottom: y + tall / 2 };
  };
  const times = Array.from({ length: 115 }, (_, i) => 0.1 + i / 30);
  it('as asas abrem para cima e para baixo, uma de cada vez, sem sair do ombro', () => {
    for (const flip of [false, true]) {
      const p = fly({ flip });
      const both = times.map((t) => ({ up: wing(p, 'asaPertoCima', t), down: wing(p, 'asaPertoBaixo', t) }));
      expect(both.every(({ up, down }) => up.tall < 0.5 || down.tall < 0.5)).toBe(true);
      expect(both.filter(({ up }) => up.tall > 30).length).toBeGreaterThan(20);
      expect(both.filter(({ down }) => down.tall > 20).length).toBeGreaterThan(20);
      // O pé da asa anda menos que uns poucos pixels, com ela aberta ou quase fechada.
      const foot = both.filter(({ up }) => up.tall > 1).map(({ up }) => up.bottom);
      expect(Math.max(...foot) - Math.min(...foot)).toBeLessThan(8);
    }
  });
  it('só sabe o que é de ave, e sem movimento fica de asas abertas', () => {
    const p = applyOps(createProject('t'), [{ op: 'addFigure', figure: 'pomba', id: 'p' } as Op]).project;
    expect(movesFor(p, p.clips.find((c) => c.id === 'p'))).toEqual(['parado', 'voar']);
    expect(wing(p, 'asaPertoBaixo', 1).tall).toBe(0);
    expect(wing(p, 'asaPertoCima', 1).tall).toBeGreaterThan(40);
  });
  it('tirar o voo devolve as asas ao repouso', () => {
    const p = applyOps(fly(), [{ op: 'moveFigure', clipId: 'p', move: null } as Op]).project;
    expect(p.clips.every((c) => Object.values(c.props).every((a) => !a.keyframes.length))).toBe(true);
  });
});
