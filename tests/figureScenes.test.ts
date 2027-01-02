import { describe, expect, it } from 'vitest';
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
          expect(runsOf(q, by(q, 'c_principal')).length).toBeGreaterThan(0);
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
