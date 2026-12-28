import { describe, expect, it } from 'vitest';
import { createProject, findClip, parseProject, type Project, type TextStyle, type TitleClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { reframeProject } from '../src/core/reframe';
import { layoutText } from '../src/core/render';
import { EditorSession } from '../src/core/session';
import { boxPath, growingSize, normalizeBox, scaleBox, typedLines } from '../src/core/textBox';
import { typedAt } from '../src/core/textFx';

/** Um contexto que mede 10 px por letra: a conta da caixa sem depender de fonte. */
const ctx = { font: '', measureText: (s: string) => ({ width: Array.from(s).length * 10 }) } as unknown as CanvasRenderingContext2D;
const base = () => {
  const p = createProject();
  p.settings = { width: 1000, height: 1000, fps: 30 };
  return p;
};
const run = (p: Project, ops: Op[]): Project => {
  const r = applyOps(p, ops);
  return r.project;
};
const title = (text: string, style: Partial<TextStyle>, more: object = {}) => run(base(), [{ op: 'addClip', clip: { kind: 'title', id: 't', text, start: 0, duration: 5, style: { fontSize: 20, ...style }, ...more } } as Op]);
const lay = (p: Project, t = 0) => layoutText(ctx, p, findClip(p, 't') as TitleClip, t);
/** As bordas da caixa na tela. */
const edges = (p: Project, t = 0) => {
  const L = lay(p, t);
  return { l: L.cx - L.box!.w / 2, r: L.cx + L.box!.w / 2, t: L.cy - L.box!.h / 2, b: L.cy + L.box!.h / 2 };
};

describe('caixa do texto', () => {
  it('sem ajuste, a conta é a de sempre', () => {
    const L = lay(title('abcde', { background: '#000000' }));
    expect(L.box).toBeUndefined();
    expect([L.width, L.height]).toEqual([50, 24]);
  });
  it('a caixa abraça a frase, e quem soma a folga de sempre acha o tamanho dela', () => {
    const L = lay(title('abcde', { background: '#000000', box: { padX: 30, padY: 12 } }));
    expect([L.box!.w, L.box!.h]).toEqual([110, 48]);
    expect(L.width + 20 * 0.9).toBeCloseTo(110);
    expect(L.height + 20 * 0.4).toBeCloseTo(48);
  });
  it('trocar "Oi!" por três linhas ajusta o balão e o lado preso não sai do lugar', () => {
    const p = title('Oi!', { align: 'left', background: '#000000', box: { padX: 20, padY: 10, maxWidth: 140, grow: 'down' } }, { anchor: 'left' });
    const q = run(p, [{ op: 'updateClip', clipId: 't', set: { text: 'aaaa bbbb cccc dddd eeee' } }]);
    const [a, b] = [edges(p), edges(q)];
    expect(lay(q).lines).toHaveLength(3);
    expect([b.l, b.t]).toEqual([a.l, a.t]);
    expect(b.r - b.l).toBe(130);
    expect(b.b - b.t).toBe(3 * 24 + 20);
    const up = run(q, [{ op: 'updateClip', clipId: 't', set: { anchor: 'right', style: { box: { grow: 'up' } } } } as Op]);
    const one = run(up, [{ op: 'updateClip', clipId: 't', set: { text: 'Oi!' } }]);
    expect([edges(one).r, edges(one).b]).toEqual([edges(up).r, edges(up).b]);
  });
  it('tamanho mínimo, alinhar dentro dela e o espaço da hora', () => {
    const L = lay(title('abcd', { align: 'left', box: { padX: 10, padY: 10, minWidth: 200, minHeight: 100 } }));
    expect([L.box!.w, L.box!.h]).toEqual([200, 100]);
    // A primeira letra fica na folga da esquerda.
    expect(L.box!.tx - L.textWidth! / 2).toBe(-90);
    // Cabe ao lado da última linha: a caixa alarga. Não cabe: ganha uma linha.
    const side = lay(title('abcd', { align: 'left', box: { padX: 10, padY: 10, maxWidth: 120, corner: 50 } }));
    expect([side.box!.w, side.box!.h]).toEqual([110, 44]);
    const under = lay(title('abcdefgh', { align: 'left', box: { padX: 10, padY: 10, maxWidth: 120, corner: 50 } }));
    expect([under.box!.w, under.box!.h]).toEqual([100, 68]);
  });
  it('acompanha a digitação: pronta quando a letra aparece, e encolhe ao apagar', () => {
    const p = title('ab cd', { align: 'left', box: { padX: 10, padY: 0, typing: true, growTime: 0.1 } }, { textFx: { in: { effect: 'typewriter', duration: 2 }, out: { effect: 'backspace', duration: 2 } } });
    const w = (t: number) => lay(p, t).box!.w;
    expect(w(0)).toBe(20);
    // Letras em 0,5, 1, 1,5 e 2 s: "a", "ab", "ab c", "ab cd".
    expect([w(0.5), w(1), w(1.5), w(2), w(2.5)]).toEqual([30, 40, 60, 70, 70]);
    expect(w(0.45)).toBeCloseTo(25);
    expect(w(0.39)).toBe(20);
    expect(lay(p, 1.2).lines).toEqual(['ab']);
    expect(lay(p, 1.2).typed).toEqual({ n: 4, words: 2 });
    // Apagando de 3 a 5 s: a caixa solta a letra depois que ela some.
    expect(lay(p, 3.6).lines).toEqual(['ab c']);
    expect(w(3.55)).toBeCloseTo(65);
    expect(w(3.7)).toBe(60);
  });
  it('a largura só cresce enquanto se digita, quadro a quadro', () => {
    const p = title('uma frase que quebra em tres linhas', { align: 'left', box: { padX: 10, padY: 5, maxWidth: 150, typing: true, grow: 'up' } }, { textFx: { in: { effect: 'typewriter', duration: 3 } } });
    let [w, h] = [0, 0];
    const foot = edges(p, 4).b;
    for (let i = 0; i <= 120; i++) {
      const L = lay(p, i / 30);
      expect(L.box!.w).toBeGreaterThanOrEqual(w - 1e-9);
      expect(L.box!.h).toBeGreaterThanOrEqual(h - 1e-9);
      expect(edges(p, i / 30).b).toBeCloseTo(foot);
      [w, h] = [L.box!.w, L.box!.h];
    }
  });
  it('guarda, muda por partes, volta ao padrão e escala com o quadro', () => {
    const p = title('a', { box: { padX: 30, radius: [1, 2, 3, 4], tail: { side: 'left', at: 'top', size: 20 } } });
    const st = (q: Project) => (findClip(q, 't') as TitleClip).style;
    expect(parseProject(JSON.parse(JSON.stringify(p))).clips).toEqual(p.clips);
    const q = run(p, [{ op: 'updateClip', clipId: 't', set: { style: { box: { padY: 5, tail: null } } } } as unknown as Op]);
    expect(st(q).box).toEqual({ padX: 30, padY: 5, radius: [1, 2, 3, 4] });
    expect(st(run(q, [{ op: 'updateClip', clipId: 't', set: { style: { box: null } } } as unknown as Op])).box).toBeUndefined();
    expect(scaleBox({ padX: 10, radius: [2, 2, 2, 4], growTime: 0.2 }, 2)).toEqual({ padX: 20, radius: [4, 4, 4, 8], growTime: 0.2 });
    const half = structuredClone(p);
    reframeProject(half, 500, 500);
    expect(st(half).box!.padX).toBe(15);
    expect(normalizeBox({ maxWidth: 0, minWidth: -3 })).toBeUndefined();
  });
  it('recusa o que não existe ou passa do limite', () => {
    const bad = (box: unknown) => expect(() => title('a', { box } as never)).toThrow();
    bad({ padX: 201 });
    bad({ radius: [1, 2] });
    bad({ tail: { side: 'cima' } });
    bad({ nada: 1 });
    bad({ growTime: 2 });
    bad('x');
  });
  it('as letras digitadas cortam a linha na certa', () => {
    expect(typedLines(['ab c', '', 'de'], 3)).toEqual(['ab c']);
    expect(typedLines(['ab c', '', 'de'], 4)).toEqual(['ab c', '', 'd']);
    expect(typedLines(['ab'], 0)).toEqual(['']);
    const k = typedAt({ id: 't', duration: 5, textFx: { in: { effect: 'typewriter', duration: 1 } }, text: 'abcd' }, 0.5, 4)!;
    expect(k.shown).toBe(2);
    expect(growingSize((s) => [s.n, 0], k, 0.5, 0)).toEqual([2, 0]);
  });
  it('o rabicho sai da caixa só do lado dele', () => {
    const xs: number[] = [];
    const note = (...a: number[]) => void xs.push(a[0]);
    const rec = { beginPath() {}, closePath() {}, moveTo: note, lineTo: note, arcTo: note } as unknown as CanvasRenderingContext2D;
    for (const at of ['top', 'bottom'] as const) {
      xs.length = 0;
      boxPath(rec, 0, 0, 100, 60, [10, 10, 10, 10], { side: 'left', at, size: 20 });
      expect(Math.min(...xs)).toBeCloseTo(-14.4);
      expect(Math.max(...xs)).toBe(100);
    }
  });
});

describe('grupo numa proposta', () => {
  it('mudar o começo do grupo leva as camadas uma vez só, direto ou aceitando', () => {
    const p = run(base(), [
      { op: 'addClip', clip: { kind: 'shape', id: 'fora', start: 1, duration: 3, group: { x: 0, y: 0 } } },
      { op: 'addClip', clip: { kind: 'shape', id: 'dentro', start: 1, duration: 3, group: { x: 0, y: 0 }, parentId: 'fora' } },
      { op: 'addClip', clip: { kind: 'shape', id: 'a', start: 2, duration: 1, parentId: 'dentro' } },
    ] as Op[]);
    const ops: Op[] = [{ op: 'updateClip', clipId: 'fora', set: { start: 2, duration: 4 } }];
    const starts = (q: Project) => ['fora', 'dentro', 'a'].map((id) => findClip(q, id)!.start);
    const s = new EditorSession(p);
    const r = s.propose({ title: 'x', baseRevision: s.project.revision, steps: [{ label: 'x', ops }] });
    expect(r.ok).toBe(true);
    s.acceptStep();
    expect(starts(s.project)).toEqual([2, 2, 3]);
    expect(findClip(s.project, 'fora')!.duration).toBe(4);
    expect(starts(run(p, ops))).toEqual([2, 2, 3]);
  });
});
