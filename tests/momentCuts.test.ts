// O vídeo inteiro cortado nos trechos dos Melhores momentos: onde divide, as etiquetas e o vídeo que já foi editado.
import { describe, expect, it } from 'vitest';
import { momentCutOps, momentNumberOp, momentTime } from '../src/core/momentCuts';
import { createProject, type Project } from '../src/core/model';
import type { Op } from '../src/core/operations';
import { tagTime } from '../src/core/tags';
import { run } from './fixtures';

const video = (extra: Op[] = []): Project =>
  run(createProject('t'), [
    { op: 'addMedia', media: { id: 'm', path: 'C:/v/Podcast [abcdefghijk].mp4', name: 'v', duration: 600, width: 1920, height: 1080, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0 } },
    ...extra,
  ]);
const parts = [
  { n: 1, start: 300, end: 340, title: 'O segredo' },
  { n: 2, start: 20, end: 50, title: 'Perdi tudo' },
];
const cut = (p: Project, list = parts) => {
  const { ops, found } = momentCutOps(p, 'm', list);
  return { q: ops.length ? run(p, ops) : p, ops, found };
};
const pieces = (p: Project) => p.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start).map((c) => [Math.round(c.start * 10) / 10, Math.round(c.duration * 10) / 10]);
const tags = (p: Project) => (p.tags ?? []).map((t) => [t.n, t.name, Math.round((tagTime(p, t) ?? -1) * 10) / 10]);

describe('cortar o vídeo inteiro nos trechos', () => {
  it('divide no começo e no fim de cada trecho, sem apagar nada, e a etiqueta leva o número do trecho', () => {
    const { q, found } = cut(video());
    expect(found).toBe(2);
    expect(pieces(q)).toEqual([[0, 20], [20, 30], [50, 250], [300, 40], [340, 260]]);
    expect(tags(q)).toEqual([[1, 'Trecho 1: O segredo', 300], [2, 'Trecho 2: Perdi tudo', 20]]);
    // Cada pedaço mostra o mesmo ponto do arquivo de antes.
    for (const c of q.clips) if (c.kind === 'video') expect(c.in).toBeCloseTo(c.start, 2);
  });

  it('cortar de novo não faz nada; outros trechos só acrescentam', () => {
    const { q } = cut(video());
    expect(cut(q).ops).toEqual([]);
    const more = cut(q, [...parts, { n: 3, start: 100, end: 120, title: 'Outro' }]);
    expect(more.ops.map((o) => o.op)).toEqual(['splitClip', 'splitClip', 'addTag']);
  });

  it('trechos que se cruzam: um corte em cada ponta, e cada etiqueta no começo do seu', () => {
    const { q } = cut(video(), [{ n: 1, start: 10, end: 30, title: 'A' }, { n: 2, start: 25, end: 50, title: 'B' }]);
    expect(pieces(q).map((x) => x[0])).toEqual([0, 10, 25, 30, 50]);
    expect(tags(q).map((x) => x[2])).toEqual([10, 25]);
  });

  it('trecho no comecinho ou no fim do vídeo não cria pedaço vazio', () => {
    const { q } = cut(video(), [{ n: 1, start: 0, end: 12, title: 'A' }, { n: 2, start: 580, end: 600, title: 'B' }]);
    expect(pieces(q)).toEqual([[0, 12], [12, 568], [580, 20]]);
    expect(tags(q).map((x) => x[2])).toEqual([0, 580]);
  });

  it('vídeo já aparado: corta onde o trecho está agora, e o que saiu fica de fora', () => {
    // Só de 310 a 400 s do arquivo: o trecho 1 perdeu o começo e o 2 não está mais.
    const p = run(createProject('t'), [
      { op: 'addMedia', media: { id: 'm', path: 'v.mp4', name: 'v', duration: 600, width: 1920, height: 1080, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 5, in: 310, duration: 90 } },
    ]);
    const { q, found } = cut(p);
    expect(found).toBe(1);
    expect(pieces(q)).toEqual([[5, 30], [35, 60]]);
    expect(tags(q)).toEqual([[1, 'Trecho 1: O segredo', 5]]);
    expect(momentTime(q, 'm', parts[1])).toBeNull();
  });

  it('trocar a ordem da tela muda o número, mas o trecho já etiquetado não ganha outra etiqueta', () => {
    const { q } = cut(video());
    expect(cut(q, parts.map((x) => ({ ...x, n: 3 - x.n }))).ops).toEqual([]);
  });

  it('a ordem trocada na tela renumera as etiquetas já postas, sem mexer no resto', () => {
    const other = parts.map((x) => ({ ...x, n: 3 - x.n }));
    const { q } = cut(video());
    const r = run(q, [momentNumberOp(q, 'm', other)!]);
    expect(tags(r)).toEqual([[2, 'Trecho 2: O segredo', 300], [1, 'Trecho 1: Perdi tudo', 20]]);
    expect(r.clips).toEqual(q.clips);
    expect(momentNumberOp(r, 'm', other)).toBeNull();
    expect(tags(run(r, [momentNumberOp(r, 'm', parts)!]))).toEqual(tags(q));
    // Nome dado pela pessoa fica; só o número muda.
    const named = run(q, [{ op: 'updateTag', tagId: q.tags![0].id, set: { name: 'Meu gancho' } }]);
    expect(tags(run(named, [momentNumberOp(named, 'm', other)!]))).toEqual([[2, 'Meu gancho', 300], [1, 'Trecho 1: Perdi tudo', 20]]);
    // Os números 1 e 2 já são de outras etiquetas: as dos trechos trocam entre si os que têm.
    const { q: busy } = cut(video([{ op: 'addTag', tag: { at: 1 } }, { op: 'addTag', tag: { at: 2 } }]));
    expect(tags(run(busy, [momentNumberOp(busy, 'm', other)!])).slice(2)).toEqual([[4, 'Trecho 2: O segredo', 300], [3, 'Trecho 1: Perdi tudo', 20]]);
    // Outra análise do mesmo vídeo: as etiquetas dela não são estas.
    expect(momentNumberOp(q, 'm', [{ n: 1, start: 100, end: 120, title: 'Outro' }])).toBeNull();
  });

  it('título comprido para no fim de uma palavra', () => {
    const { q } = cut(video(), [{ n: 2, start: 20, end: 50, title: 'O que o primeiro cliente compra de verdade' }]);
    expect(q.tags![0].name).toBe('Trecho 2: O que o primeiro cliente…');
  });

  it('com o vídeo acelerado, corta no quadro certo', () => {
    const { q } = cut(
      run(createProject('t'), [
        { op: 'addMedia', media: { id: 'm', path: 'v.mp4', name: 'v', duration: 600, width: 1920, height: 1080, hasAudio: true } },
        { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, speed: 2 } },
      ]),
    );
    expect(momentTime(q, 'm', parts[0])).toBeCloseTo(150, 1);
  });

  it('número de etiqueta já usado não se repete', () => {
    const { q } = cut(video([{ op: 'addTag', tag: { at: 3 } }]));
    const ns = q.tags!.map((t) => t.n);
    expect(new Set(ns).size).toBe(ns.length);
    expect(q.tags!.map((t) => t.name)).toContain('Trecho 1: O segredo');
  });
});
