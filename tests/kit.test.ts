import { describe, expect, it } from 'vitest';
import { evalClipProp } from '../src/core/properties';
import { PIECES } from '../src/core/kit';
import { type Clip, type Project, type ShapeClip, createProject, findClip } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { isActiveAt } from '../src/core/render';
import { frontLevel } from '../src/core/stack';
import { layersAt } from '../src/core/transitions';
import { settle } from '../src/core/attach';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const base = () => run(createProject('t', { width: 1080, height: 1920 }), [
  { op: 'addClip', clip: { kind: 'title', id: 'a', text: 'A', start: 0, duration: 5 } },
  { op: 'addClip', clip: { kind: 'shape', id: 'b', start: 0, duration: 5 } },
]);
const order = (p: Project, t = 1) => layersAt(settle(p, t), t, isActiveAt).map((l) => (l.kind === 'clip' ? l.clip.id : l.kind));

describe('nível na frente', () => {
  it('sem nível vale a faixa: a forma fica atrás do texto', () => {
    expect(order(base())).toEqual(['b', 'a']);
  });
  it('a forma com nível passa na frente do texto, e 0 volta', () => {
    const p = run(base(), [{ op: 'updateClip', clipId: 'b', set: { level: 1 } }]);
    expect(order(p)).toEqual(['a', 'b']);
    expect(order(run(p, [{ op: 'updateClip', clipId: 'b', set: { level: 0 } }]))).toEqual(['b', 'a']);
  });
  it('o grupo leva as camadas dele juntas; o número de dentro só ordena dentro', () => {
    let p = run(base(), [
      { op: 'addClip', clip: { kind: 'title', id: 'c', text: 'C', start: 0, duration: 5 } },
      { op: 'addClip', clip: { kind: 'shape', id: 'd', start: 0, duration: 5 } },
      { op: 'group', clipIds: ['c', 'd'], id: 'g' },
      { op: 'updateClip', clipId: 'g', set: { level: 2 } },
      { op: 'updateClip', clipId: 'a', set: { level: 1 } },
      { op: 'updateClip', clipId: 'd', set: { level: 9 } },
    ]);
    expect(order(p)).toEqual(['b', 'a', 'c', 'd']);
    p = run(p, [{ op: 'updateClip', clipId: 'a', set: { level: 3 } }]);
    expect(order(p)).toEqual(['b', 'c', 'd', 'a']);
  });
  it('trazer para a frente: um a mais que o maior do que aparece junto', () => {
    const p = run(base(), [{ op: 'updateClip', clipId: 'a', set: { level: 4 } }]);
    expect(frontLevel(p, new Set(['b']))).toBe(5);
    expect(frontLevel(run(createProject(), [{ op: 'addClip', clip: { kind: 'shape', id: 'x' } }]), new Set(['x']))).toBe(0);
  });
  it('não vale para vídeo e o número tem limite', () => {
    expect(() => run(base(), [{ op: 'updateClip', clipId: 'a', set: { level: 51 } }])).toThrow();
    expect(() => run(base(), [{ op: 'updateClip', clipId: 'a', set: { level: 1.5 } }])).toThrow();
  });
});

describe('formas e peças prontas', () => {
  it('todas entram, com os pedaços dentro de um grupo e o tamanho do projeto', () => {
    for (const d of PIECES) {
      const p = run(base(), [{ op: 'addPiece', piece: d.id, id: 'k', at: 1, ...(d.link ? { between: ['a', 'b'] as [string, string] } : {}) }]);
      const made = p.clips.filter((c) => c.id === 'k' || c.id.startsWith('k_'));
      expect(made.length, d.id).toBeGreaterThan(0);
      // Na conversa, cada mensagem entra na hora dela.
      if (d.id === 'conversa') continue;
      expect(made.every((c) => c.start === 1 && c.duration === 4), d.id).toBe(true);
      if ((d.group === 'pecas' && !['balao', 'teclado'].includes(d.id)) || ['vidro-botao', 'vidro-busca', 'vidro-musica'].includes(d.id)) {
        expect((findClip(p, 'k') as ShapeClip).group, d.id).toBeTruthy();
        expect(made.slice(1).every((c) => (c as ShapeClip).parentId === 'k'), d.id).toBe(true);
      } else expect(made).toHaveLength(1);
      // Entra na frente do que já aparece ali.
      expect(order(p, 2).slice(0, 2), d.id).toEqual(['b', 'a']);
    }
  });
  it('o texto e a cor pedidos entram no lugar dos de fábrica', () => {
    const p = run(base(), [{ op: 'addPiece', piece: 'botao', id: 'k', text: 'Baixar', color: '#ff0000' }]);
    expect((findClip(p, 'k_texto') as Extract<Clip, { kind: 'title' }>).text).toBe('Baixar');
    expect((findClip(p, 'k_fundo') as ShapeClip).shape.color).toBe('#ff0000');
  });
  it('recusa o que não existe', () => {
    const bad = (o: object) => expect(() => run(base(), [{ op: 'addPiece', ...o } as Op])).toThrow();
    bad({ piece: 'nada' });
    bad({ piece: 'ligacao' });
    bad({ piece: 'ligacao', between: ['a', 'a'] });
    bad({ piece: 'pino', text: 'x' });
    bad({ piece: 'botao', color: 'vermelho' });
    bad({ piece: 'botao', id: 'a' });
  });
});

describe('clique', () => {
  const p0 = run(base(), [
    { op: 'addPiece', piece: 'cursor', id: 'cur', at: 0, x: 200, y: 300 },
    { op: 'addPiece', piece: 'botao', id: 'btn', at: 0 },
  ]);
  it('aperta o cursor e o botão, volta ao tamanho e abre o anel na ponta da setinha', () => {
    const p = run(p0, [{ op: 'click', clipId: 'cur', at: 2, target: 'btn', id: 'anel' }]);
    const s = (id: string, t: number) => evalClipProp(findClip(p, id)!, 'scale', t);
    expect(s('cur', 2)).toBeCloseTo(0.84);
    expect(s('btn', 2)).toBeCloseTo(0.94);
    for (const t of [1.5, 1.9, 2.2, 3]) expect([s('cur', t), s('btn', t)]).toEqual([1, 1]);
    const ring = findClip(p, 'anel') as ShapeClip;
    expect(ring.parentId).toBe('cur');
    expect([evalClipProp(ring, 'x', 2), evalClipProp(ring, 'y', 2)]).toEqual([(findClip(p, 'cur') as ShapeClip).group!.x, (findClip(p, 'cur') as ShapeClip).group!.y]);
    expect(ring.start).toBe(2);
  });
  it('recusa fora da camada e apertar a si mesmo', () => {
    expect(() => run(p0, [{ op: 'click', clipId: 'cur', at: 9 }])).toThrow();
    expect(() => run(p0, [{ op: 'click', clipId: 'cur', at: 1, target: 'cur' }])).toThrow();
  });
});
