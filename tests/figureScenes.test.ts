import { describe, expect, it } from 'vitest';
import { applySim, groupPlaneSim } from '../src/core/attach';
import { figureArt } from '../src/core/figures';
import { beatsOf } from '../src/core/figureSkyMoves';
import { LAMPS } from '../src/core/figureSky';
import { CAST } from '../src/core/figureCast';
import { APART, baptismArt } from '../src/core/figureWater';
import { evalClipProp } from '../src/core/properties';
import { figureWarnings } from '../src/core/figureCheck';
import { figureInfo } from '../src/core/figureInfo';
import { runsOf } from '../src/core/figureMoves';
import { PLACES, SCENES } from '../src/core/figureScenes';
import { createProject, parseProject, type Project, type ShapeClip } from '../src/core/model';
import { applyOps, type Op, OpValidationError } from '../src/core/operations';

const page = (w = 1920, h = 1080): Project => {
  const p = createProject('t');
  p.settings = { width: w, height: h, fps: 30 };
  return p;
};
const run = (p: Project, ...ops: unknown[]) => applyOps(p, ops as Op[]).project;
const by = (p: Project, id: string) => p.clips.find((c) => c.id === id) as ShapeClip;
const errors = (op: unknown) => {
  try {
    applyOps(page(), [op as Op]);
  } catch (e) {
    if (e instanceof OpValidationError) return e.errors.map((x) => x.message).join(' ');
    throw e;
  }
  return '';
};
const trouble = (p: Project, q: Project) => figureWarnings(p, q).filter((w) => !w.startsWith('Confira'));

describe('cenas prontas', () => {
  for (const s of SCENES)
    for (const [w, h] of [[1920, 1080], [1080, 1920]] as const)
      it(`${s.label} em ${w}×${h}: nenhum rosto tapado, nenhuma mão em cima de alguém, e volta igual do arquivo`, () => {
        for (const place of Object.keys(PLACES)) {
          const p = page(w, h);
          const q = run(p, { op: 'addScene', scene: s.id, id: 'c', at: 2, duration: 10, place });
          expect(trouble(p, q), place).toEqual([]);
          expect(parseProject(JSON.parse(JSON.stringify(q))).clips).toEqual(q.clips);
          // Tudo dentro de um grupo só, no trecho pedido.
          expect(q.clips.filter((c) => !(c as ShapeClip).parentId).map((c) => c.id)).toEqual(['c']);
          expect(new Set(q.clips.map((c) => `${c.start} ${c.duration}`))).toEqual(new Set(['2 10']));
          expect(q.clips.some((c) => runsOf(q, c).length > 0)).toBe(true);
          if (s.main) expect(runsOf(q, by(q, 'c_principal')).length).toBeGreaterThan(0);
        }
      });

  it('o principal, as cores, o lugar e a fala vêm do pedido', () => {
    const p = page();
    const q = run(p, { op: 'addScene', scene: 'conversa', id: 'c', at: 0, duration: 8, main: 'pessoa-coroa-barba-longa', mainColors: { roupa: '#112233' }, speech: [[1, 3], [5, 7]], name: 'O rei responde' });
    expect(by(q, 'c').name).toBe('O rei responde');
    expect(figureInfo(by(q, 'c_principal'))).toMatchObject({ id: 'pessoa-coroa-barba-longa', colors: { roupa: '#112233' } });
    expect(runsOf(q, by(q, 'c_principal'))).toMatchObject([{ move: 'falar', speech: [[1, 3], [5, 7]] }]);
    expect(trouble(p, q)).toEqual([]);
    const sky = (r: Project) => JSON.stringify(r.clips.filter((c) => c.id.startsWith('c_fundo')).map((c) => (c as ShapeClip).shape));
    expect(sky(run(p, { op: 'addScene', scene: 'conversa', id: 'c', at: 0, duration: 8, place: 'deserto' }))).not.toBe(sky(run(p, { op: 'addScene', scene: 'conversa', id: 'c', at: 0, duration: 8 })));
  });
  it('diz o que está errado no pedido', () => {
    expect(errors({ op: 'addScene', scene: 'barco' })).toContain('povo');
    expect(errors({ op: 'addScene', scene: 'povo', place: 'lua' })).toContain('campo');
    expect(errors({ op: 'addScene', scene: 'povo', main: 'ovelha' })).not.toBe('');
    expect(errors({ op: 'addScene', scene: 'povo', main: 'pessoa-manto-cajado' })).toContain('manto');
    expect(errors({ op: 'addFigure', figure: 'pessoa-bigode' })).toContain('bigode');
    expect(errors({ op: 'addFigure', figure: 'jesus', inside: 'nada' })).not.toBe('');
  });
  it('por cima de um vídeo, aparece e some de leve; sem nada embaixo, não', () => {
    const fades = (r: Project) => by(r, 'c').props.opacity?.keyframes.length ?? 0;
    expect(fades(run(page(), { op: 'addScene', scene: 'povo', id: 'c', at: 1, duration: 4 }))).toBe(0);
    const p = page();
    p.media = [{ id: 'm', name: 'fala.mp4', path: '/x/fala.mp4', duration: 20, width: 1920, height: 1080, hasAudio: true }];
    const video = run(p, { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0 } });
    const q = run(video, { op: 'addScene', scene: 'povo', id: 'c', at: 1, duration: 4 });
    expect(fades(q)).toBe(4);
    expect(q.clips.find((c) => c.id === 'v')).toEqual(video.clips.find((c) => c.id === 'v'));
  });
  it('esticar ou encurtar a cena leva tudo junto, e ninguém fica parado no pedaço novo', () => {
    const q = run(page(), { op: 'addScene', scene: 'povo', id: 'c', at: 2, duration: 8, speech: [[1, 3], [5, 7.5]] });
    const ends = (r: Project) => [...new Set(r.clips.map((c) => `${c.start} a ${c.start + c.duration}`))];
    const long = run(q, { op: 'trimClip', clipId: 'c', edge: 'end', delta: 6 });
    expect(ends(long)).toEqual(['2 a 16']);
    for (const c of long.clips.filter((x) => figureInfo(x) && runsOf(q, by(q, x.id)).length)) expect(Math.max(...runsOf(long, c).map((r) => r.to)), c.name).toBeCloseTo(14, 1);
    const late = run(q, { op: 'trimClip', clipId: 'c', edge: 'start', delta: 2 });
    expect(ends(late)).toEqual(['4 a 10']);
    // A fala continua nos mesmos segundos do vídeo.
    expect(runsOf(late, by(late, 'c_principal'))[0].speech).toEqual([[-1, 1], [3, 5.5]]);
    expect(trouble(q, late)).toEqual([]);
  });
  it('dá para pôr mais alguém dentro da cena, e mexer num só', () => {
    const q = run(page(), { op: 'addScene', scene: 'rebanho', id: 'c', at: 0, duration: 6 }, { op: 'addFigure', figure: 'ovelha', id: 'o', at: 0, duration: 6, inside: 'c', x: -800, y: 400 });
    expect(by(q, 'o').parentId).toBe('c');
    const r = run(q, { op: 'moveFigure', clipId: 'o', move: 'pastar' });
    expect(r.clips.filter((c) => !c.id.startsWith('o'))).toEqual(q.clips.filter((c) => !c.id.startsWith('o')));
  });
});

describe('as cenas do batismo', () => {
  const inside = (q: Project, figure: string) => q.clips.find((c) => figureInfo(c)?.id === figure) as ShapeClip;
  /** Onde um ponto da junta está na tela: `far` = 1 na ponta. */
  const spot = (q: Project, root: string, role: string, t: number, far = 1): [number, number] => {
    const g = by(q, `${root}_${role}`);
    const sim = groupPlaneSim(q, g, t)!;
    return applySim(sim, g.group!.x + g.group!.joint!.tip[0] * far, g.group!.y + g.group!.joint!.tip[1] * far) as [number, number];
  };
  for (const [w, h] of [[1920, 1080], [1080, 1920]] as const)
    it(`em ${w}×${h}, ele some na água, volta a ficar de pé, e a mão não solta das costas fora da água`, () => {
      const q = run(page(w, h), { op: 'addScene', scene: 'batismo', id: 'c', at: 0, duration: 5 });
      const fig = inside(q, 'batismo');
      const water = fig.group!.y;
      const run2 = runsOf(q, fig).find((r) => r.move === 'batizar')!;
      const times = Array.from({ length: 31 }, (_, i) => run2.from + ((run2.to - run2.from) * i) / 30);
      const head = times.map((t) => spot(q, fig.id, 'cabeca', t, 0.6)[1]);
      expect(Math.max(...head)).toBeGreaterThan(water);
      expect(head.at(-1)!).toBeLessThan(water - 200);
      // Com ele deitando e levantando, a mão de trás fica nas costas enquanto aparece (debaixo da água o braço não alcança, e a água cobre).
      const low = times[head.indexOf(Math.max(...head))];
      const g = by(q, `${fig.id}_batizado`);
      const u = Math.abs(by(q, `${fig.id}_batista`).group!.x - g.group!.x) / APART;
      const gap = (t: number): number => {
        const hand = spot(q, fig.id, 'b_antebracoD', t, 0.9);
        return Math.min(...[132, 150, 170, 190, 210, 232].map((up) => { const [x, y] = applySim(groupPlaneSim(q, g, t)!, g.group!.x - 92 * u, g.group!.y - up * u); return Math.hypot(hand[0] - x, hand[1] - y); }));
      };
      const seen = Array.from({ length: 24 }, (_, i) => low - 0.95 + i * 0.1).filter((t) => spot(q, fig.id, 'b_antebracoD', t, 0.9)[1] < water);
      expect(seen.length).toBeGreaterThan(8);
      for (const t of seen) expect(gap(t), `${t}`).toBeLessThan(30);
    });
  it('quem entra no rio vem de longe e para na frente de quem batiza', () => {
    const q = run(page(), { op: 'addScene', scene: 'batismo', id: 'c', at: 0, duration: 5 });
    const g = by(q, `${inside(q, 'batismo').id}_batizado`);
    const x = g.props.x!.keyframes;
    expect(x[0].v).toBeLessThan(-300);
    const into = runsOf(q, inside(q, 'batismo')).find((r) => r.move === 'entrar')!.to;
    expect(x.find((k) => k.t >= into - 0.02)!.v).toBeCloseTo(0, 0);
  });
  it('a nuvem acende a cada palavra e nunca pisca mais de três vezes por segundo', () => {
    const fast = Array.from({ length: 24 }, (_, i): [number, number] => [1 + i * 0.12, 1.1 + i * 0.12]);
    expect(beatsOf(fast, 0, 6).every(([a], i, all) => i === 0 || a - all[i - 1][0] >= 0.34 - 1e-9)).toBe(true);
    const words: [number, number][] = [[1, 1.3], [1.5, 1.9], [3, 3.4]];
    expect(beatsOf(words, 0, 6).map(([a]) => a)).toEqual([1, 1.5, 3]);
    const q = run(page(), { op: 'addScene', scene: 'vozDoCeu', id: 'c', at: 0, duration: 6, speech: words });
    const light = by(q, `${inside(q, 'ceuVoz').id}_luz${LAMPS[0]}`);
    const at = (t: number) => evalClipProp(light, 'opacity', t);
    expect(at(0.9)).toBeLessThan(0.1);
    for (const [a] of words) expect(at(a + 0.13), `${a}`).toBeGreaterThan(0.7);
    expect(at(2.7)).toBeLessThan(0.3);
    // Esticar a cena guarda as palavras.
    const long = run(q, { op: 'trimClip', clipId: 'c', edge: 'end', delta: 2 });
    expect(runsOf(long, inside(long, 'ceuVoz')).find((r) => r.move === 'brilhar')!.speech).toEqual(words);
  });
  it('na voz do céu as nuvens cobrem o quadro inteiro, deitado e em pé', () => {
    const inPoly = (P: number[][], x: number, y: number) => P.reduce((n, [x1, y1], i) => { const [x2, y2] = P[(i + 1) % P.length]; return y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !n : n; }, false);
    const art = figureArt('ceuVoz')!;
    const clouds = art.parts.filter((q) => /^nuvem/.test(q.key)).flatMap((q) => q.planes.filter((p) => p[0] === 'Nuvem' || p[0] === 'Nuvem: embaixo' || p[0] === 'Nuvem pequena').map((p) => p[2].split(' ').map((t) => t.split(/[,:]/).slice(0, 2).map(Number))));
    const [cx, cy] = art.foot!;
    for (const [w, h] of [[1673, 941], [941, 1673]] as const)
      for (let x = cx - w / 2; x <= cx + w / 2; x += 12) for (let y = cy - h / 2; y <= cy + h / 2; y += 12) expect(clouds.some((P) => inPoly(P, x, y)), `${w}x${h}: ${x}, ${y}`).toBe(true);
  });
  it('a pomba entra por cima do quadro, chega em Jesus, some, e aí o corpo dele brilha', () => {
    for (const [w, h] of [[1920, 1080], [1080, 1920]] as const) {
      const q = run(page(w, h), { op: 'addScene', scene: 'ceuAberto', id: 'c', at: 0, duration: 5.6 });
      const dove = inside(q, 'pombaLuz');
      const two = inside(q, 'batismo');
      const y = (t: number) => dove.group!.y + evalClipProp(dove, 'y', t);
      expect(y(0)).toBeLessThan(-h / 2 - 60);
      expect(evalClipProp(dove, 'opacity', 0)).toBeGreaterThan(0.5);
      const shine = runsOf(q, two).find((r) => r.move === 'iluminar')!;
      const body = by(q, `${two.id}_luz_tronco`);
      expect(evalClipProp(body, 'opacity', shine.from)).toBe(0);
      expect(evalClipProp(dove, 'opacity', shine.from + 0.7)).toBe(0);
      expect(evalClipProp(body, 'opacity', shine.from + 1)).toBeGreaterThan(0.4);
    }
  });
  it('a ponta do cinto é só de Jesus', () => {
    for (const c of CAST) expect(figureArt(c.id)!.parts.some((q) => q.key === 'faixa'), c.id).toBe(c.id === 'jesus');
    expect(baptismArt().parts.filter((q) => /^(b_)?faixa$/.test(q.key)).map((q) => q.key)).toEqual(['faixa']);
  });
  it('as cenas com gente própria recusam main, e a água pintada continua transparente', () => {
    expect(errors({ op: 'addScene', scene: 'batismo', main: 'rei' })).toContain('paintFigure');
    const q = run(page(), { op: 'addFigure', figure: 'agua', id: 'a', at: 0, duration: 4, colors: { agua: '#2f9a6a' } });
    expect(by(q, 'a_aguaFrente1_1').shape.color).toMatch(/^#[0-9a-f]{6}d4$/);
  });
  it('João Batista: pelos de camelo e cinto, e nada de bordado', () => {
    const names = figureArt('joaoBatista')!.parts.flatMap((q) => q.planes.map((p) => p[0]));
    expect(names.some((n) => n.startsWith('Pelos'))).toBe(true);
    expect(names).toContain('Cinto');
    expect(names.some((n) => /^Faixa da manga|^Barra$/.test(n))).toBe(false);
    expect(errors({ op: 'addFigure', figure: 'pessoa-longo-pelos-listras' })).toContain('pelos');
  });
});

describe('conferência da cena', () => {
  const two = (x: number, more = {}) => run(page(), { op: 'addFigure', figure: 'jesus', id: 'a', name: 'Jesus', at: 0, duration: 6, x: -200, y: 400, scale: 0.8 }, { op: 'addFigure', figure: 'pessoa-pano-barba', id: 'b', name: 'Pedro', at: 0, duration: 6, x, y: 400, scale: 0.8, ...more });
  it('avisa do rosto escondido', () => expect(trouble(page(), two(-200)).join(' ')).toContain('rosto de "Jesus" fica escondido atrás de "Pedro"'));
  it('avisa da mão em cima de alguém, e cala com os dois separados', () => {
    const talk = (p: Project) => run(p, { op: 'moveFigure', clipId: 'a', move: 'falar' });
    expect(trouble(page(), talk(two(80))).join(' ')).toContain('a mão de "Jesus" encosta em "Pedro"');
    const far = talk(two(500));
    expect(trouble(page(), far)).toEqual([]);
    expect(figureWarnings(page(), far).join(' ')).toContain('Confira as imagens destes instantes');
  });
  it('avisa da cabeça fora do quadro e de quem se mexe igual', () => {
    expect(trouble(page(), two(1200)).join(' ')).toContain('A cabeça de "Pedro" está fora do quadro');
    const q = run(two(500, { figure: 'jesus' }), ...['a', 'b'].map((clipId) => ({ op: 'moveFigure', clipId, move: 'ouvir', seed: 4 })));
    expect(trouble(page(), q).join(' ')).toContain('se mexem iguais');
  });
  it('não fala de quem não mudou', () => {
    const p = two(-200);
    expect(figureWarnings(p, run(p, { op: 'addFigure', figure: 'nuvem', id: 'n', at: 0, duration: 6, x: 700, y: -400 })).join(' ')).not.toContain('rosto');
  });
});
