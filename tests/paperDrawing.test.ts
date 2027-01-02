import { describe, expect, it } from 'vitest';
import { figureWarnings } from '../src/core/figureCheck';
import { createProject, type Project, type ShapeClip } from '../src/core/model';
import { applyOps, type Op, OpValidationError } from '../src/core/operations';
import { drawPlaces } from '../src/core/transitions';

// O que a IA desenha na hora, com o acabamento da Animação Nutshell, e o lugar dele dentro de uma cena pronta.
const SVG = `<svg viewBox="0 0 640 420"><path id="casco" d="M10 280L630 280L540 410L110 410Z" fill="#b65a22" stroke="#000000" stroke-width="4"/><path id="casco-luz" d="M10 280L330 280L300 318L36 318Z" fill="#dd7e3c"/><ellipse id="boca" cx="160" cy="200" rx="130" ry="60" fill="#5b4a3f"/></svg>`;
const page = (): Project => {
  const p = createProject('t');
  p.settings = { width: 1920, height: 1080, fps: 30 };
  return p;
};
const run = (p: Project, ...ops: unknown[]) => applyOps(p, ops as Op[]).project;
const scene = () => run(page(), { op: 'addScene', scene: 'pasto', id: 'c', at: 1, duration: 6 });
const shapes = (p: Project, root: string) => p.clips.filter((c): c is ShapeClip => c.kind === 'shape' && c.id.startsWith(`${root}_`));
/** As peças de uma raiz, do fundo para a frente, como números da ordem do desenho. */
const order = (p: Project, root: string): number[] => {
  const places = drawPlaces(p)!;
  const all = [...p.clips].filter((c) => places.has(c.id)).sort((a, b) => {
    const [x, y] = [places.get(a.id)!, places.get(b.id)!] as unknown as [number[], number[]];
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1);
    return 0;
  });
  return all.flatMap((c, i) => (c.kind === 'shape' && !c.group && (c.id === root || c.id.startsWith(`${root}_`)) ? [i] : []));
};
const errors = (p: Project, op: unknown): string => {
  try {
    applyOps(p, [op as Op]);
  } catch (e) {
    if (e instanceof OpValidationError) return e.errors.map((x) => x.message).join(' ');
    throw e;
  }
  return '';
};

describe('desenho com o acabamento do estilo (paper)', () => {
  const draw = (more: object) => shapes(run(page(), { op: 'addDrawing', svg: SVG, id: 'b', x: 0, y: 300, ...more }), 'b');
  it('tira o contorno, arredonda os cantos e põe uma sombra de beirada por peça', () => {
    const made = draw({ paper: true });
    expect(made.some((c) => c.shape.stroke)).toBe(false);
    expect(made.some((c) => c.shape.type === 'ellipse')).toBe(false);
    // Casco e casco-luz são uma peça só; a boca é outra.
    expect(made.filter((c) => c.shape.rim)).toHaveLength(2);
    expect(made.find((c) => c.shape.color === '#b65a22')!.shape.d).toMatch(/[QC]/);
  });
  it('sem paper, o desenho entra como veio', () => {
    const made = draw({});
    expect(made.some((c) => c.shape.stroke)).toBe(true);
    expect(made.some((c) => c.shape.rim)).toBe(false);
  });
});

describe('o lugar dentro da cena (inside, behind, over, front)', () => {
  const put = (more: object) => run(scene(), { op: 'addDrawing', svg: SVG, id: 'b', inside: 'c', x: 0, scale: 0.5, paper: true, ...more });
  const grain = (p: Project) => p.clips.find((c) => c.kind === 'shape' && c.shape.pattern?.type === 'paper')!.id;
  it('fica o tempo todo da cena e embaixo da textura de papel', () => {
    const p = put({ y: 500, front: true });
    expect(shapes(p, 'b').every((c) => c.start === 1 && Math.abs(c.duration - 6) < 0.01)).toBe(true);
    expect(Math.max(...order(p, 'b'))).toBeLessThan(order(p, grain(p))[0]);
  });
  it('quem tem os pés mais embaixo fica na frente; behind e over mandam', () => {
    const near = put({ y: 530 });
    expect(Math.min(...order(near, 'b'))).toBeGreaterThan(Math.max(...order(near, 'c_principal')));
    const far = put({ y: 60 });
    expect(Math.max(...order(far, 'b'))).toBeLessThan(Math.min(...order(far, 'c_principal')));
    const behind = put({ y: 530, behind: 'c_principal' });
    expect(Math.max(...order(behind, 'b'))).toBeLessThan(Math.min(...order(behind, 'c_principal')));
    const over = put({ y: 60, over: 'c_principal' });
    expect(Math.min(...order(over, 'b'))).toBeGreaterThan(Math.max(...order(over, 'c_principal')));
  });
  it('avisa quando o desenho tapa um rosto, e só nesse caso', () => {
    const before = scene();
    const face = (x: number) => figureWarnings(before, run(before, { op: 'addDrawing', svg: SVG, id: 'b', inside: 'c', x, y: 300, scale: 2, paper: true, front: true })).filter((w) => w.includes('escondido'));
    expect(face(-360).join()).toContain('escondido atrás de');
    expect(face(4000)).toEqual([]);
  });
  it('avisa o que não existe', () => {
    const op = { op: 'addDrawing', svg: SVG, paper: true };
    expect(errors(scene(), { ...op, behind: 'c_principal' })).toContain('só valem com inside');
    expect(errors(scene(), { ...op, inside: 'nada' })).toContain('grupo');
    expect(errors(scene(), { ...op, inside: 'c', over: 'nada' })).toContain('c_principal');
  });
});
