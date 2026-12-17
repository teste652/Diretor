// Etiquetas da linha do tempo: marcar um pedaço do tempo ou clipes, com número, cor e nome, para citar nos pedidos à IA.
import { describe, expect, it } from 'vitest';
import { parseProject } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { EditorSession } from '../src/core/session';
import { buildContext } from '../src/core/api';
import { citedTags, nextTagNumber, tagNotes, tagSpan, tagsByClip, withTagNotes } from '../src/core/tags';
import { base, fails, run } from './fixtures';

const tagged = () =>
  run(base(), [
    { op: 'addTag', tag: { start: 2, end: 4 } },
    { op: 'addTag', tag: { clipIds: ['t1'] } },
    { op: 'addTag', tag: { start: 7, end: 8.5, name: 'Final', color: 'rosa' } },
  ]);

describe('etiquetas: criar, mudar e tirar', () => {
  it('cada etiqueta nova ganha o número seguinte e a cor dele (sem vermelho); nome e cor escolhidos ficam', () => {
    const p = tagged();
    expect(p.tags!.map((t) => [t.n, t.color, t.name ?? null])).toEqual([
      [1, 'verde', null],
      [2, 'azul', null],
      [3, 'rosa', 'Final'],
    ]);
    expect(p.tags![0]).toMatchObject({ start: 2, end: 4 });
    expect(p.tags![1].clipIds).toEqual(['t1']);
    expect(p.tags![0].id).toMatch(/^tag_/);
    // A próxima vem depois da maior: tirar a 1 não faz a próxima virar 1 (as outras não mudam de número).
    const q = run(p, [{ op: 'removeTag', tagId: p.tags![0].id }]);
    expect(nextTagNumber(q)).toBe(4);
    expect(q.tags!.map((t) => t.n)).toEqual([2, 3]);
  });

  it('nome, cor e pedaço mudam; nome vazio volta ao número; a de clipes não tem pedaço próprio', () => {
    const p = tagged();
    const [a, b] = p.tags!;
    const q = run(p, [
      { op: 'updateTag', tagId: a.id, set: { name: '  Abertura ', color: 'roxo', start: 1, end: 5 } },
      { op: 'updateTag', tagId: b.id, set: { name: 'Olá' } },
    ]);
    expect(q.tags![0]).toMatchObject({ name: 'Abertura', color: 'roxo', start: 1, end: 5 });
    expect(run(q, [{ op: 'updateTag', tagId: a.id, set: { name: '' } }]).tags![0].name).toBeUndefined();
    expect(fails(p, [{ op: 'updateTag', tagId: b.id, set: { start: 1 } }])).toMatch(/segue os clipes/);
  });

  it('recusa o que não vale: pedaço curto ou ao contrário, clipe que não existe, cor de fora, os dois jeitos juntos', () => {
    const p = base();
    expect(fails(p, [{ op: 'addTag', tag: { start: 3, end: 3.01 } }])).toMatch(/start e end/);
    expect(fails(p, [{ op: 'addTag', tag: { start: 4, end: 2 } }])).toMatch(/start e end/);
    expect(fails(p, [{ op: 'addTag', tag: { clipIds: ['nada'] } }])).toMatch(/clipIds/);
    expect(fails(p, [{ op: 'addTag', tag: { start: 1, end: 2, color: 'vermelho' as never } }])).toMatch(/verde, azul/);
    expect(fails(p, [{ op: 'addTag', tag: { start: 1, end: 2, clipIds: ['v1'] } }])).toMatch(/não os dois/);
    expect(fails(p, [{ op: 'removeTag', tagId: 'tag_x' }])).toMatch(/não existe/);
  });

  it('a etiqueta de clipes vai do começo do primeiro ao fim do último e aparece em cada clipe', () => {
    const p = run(base(), [{ op: 'addTag', tag: { clipIds: ['v2', 't1'] } }]);
    expect(tagSpan(p, p.tags![0])).toEqual([0, 9]);
    expect(tagsByClip(p).get('v2')!.map((t) => t.n)).toEqual([1]);
    expect(tagsByClip(p).get('t1')!.map((t) => t.n)).toEqual([1]);
  });
});

describe('etiquetas seguem a edição', () => {
  it('um clipe marcado que é dividido continua marcado nos dois pedaços; apagado, sai da etiqueta (e ela some sem clipes)', () => {
    const p = run(base(), [{ op: 'addTag', tag: { clipIds: ['v1'] } }]);
    const split = run(p, [{ op: 'splitClip', clipId: 'v1', at: 2, newId: 'v1b' }]);
    expect(split.tags![0].clipIds).toEqual(['v1', 'v1b']);
    expect(tagSpan(split, split.tags![0])).toEqual([0, 6]);
    const one = run(split, [{ op: 'removeClip', clipId: 'v1' }]);
    expect(one.tags![0].clipIds).toEqual(['v1b']);
    expect(run(one, [{ op: 'removeClip', clipId: 'v1b' }]).tags).toBeUndefined();
  });

  it('apagar um trecho leva as etiquetas de tempo junto com o vídeo; a que ficava toda dentro do trecho sai', () => {
    const p = run(base(), [
      { op: 'addTag', tag: { start: 1, end: 2 } }, // antes do trecho: fica
      { op: 'addTag', tag: { start: 2.5, end: 4 } }, // atravessa o começo do trecho: encurta
      { op: 'addTag', tag: { start: 3.2, end: 3.8 } }, // toda dentro: sai
      { op: 'addTag', tag: { start: 7, end: 8 } }, // depois: anda 1 s para trás
    ]);
    const q = run(p, [{ op: 'removeRanges', ranges: [[3, 4]] }]);
    expect(q.tags!.map((t) => [t.n, t.start, t.end])).toEqual([
      [1, 1, 2],
      [2, 2.5, 3],
      [4, 6, 7],
    ]);
  });

  it('congelar um quadro empurra as etiquetas que vêm depois (a que termina bem ali fica)', () => {
    const p = run(base(), [
      { op: 'addTag', tag: { start: 1, end: 2 } },
      { op: 'addTag', tag: { start: 7, end: 8 } },
    ]);
    const q = run(p, [{ op: 'freezeFrame', clipId: 'v1', at: 2, duration: 1 }]);
    expect(q.tags!.map((t) => [t.start, t.end])).toEqual([
      [1, 2],
      [8, 9],
    ]);
  });

  it('o arquivo guarda as etiquetas; ao abrir, as quebradas saem e as de clipe ficam só com os clipes que existem', () => {
    const p = tagged();
    const json = JSON.parse(JSON.stringify(p));
    expect(parseProject(json).tags).toEqual(p.tags);
    json.tags.push({ id: 'x1', n: 9, color: 'azul', start: 5, end: 5 }, { id: 'x2', n: 10, color: 'azul', clipIds: ['sumiu'] }, { id: 'x3', n: 1, color: 'azul', start: 0, end: 1 });
    json.tags[1].clipIds.push('sumiu');
    json.tags[0].color = 'vermelho';
    const back = parseProject(json);
    expect(back.tags!.map((t) => t.n)).toEqual([1, 2, 3]);
    expect(back.tags![0].color).toBe('verde');
    expect(back.tags![1].clipIds).toEqual(['t1']);
  });
});

describe('etiquetas e a IA', () => {
  it('get_context sempre traz as etiquetas: número, nome, cor, o pedaço e os clipes', () => {
    const s = new EditorSession(tagged());
    const ctx = buildContext(s) as { etiquetas: unknown[] };
    expect(ctx.etiquetas).toEqual([
      { n: 1, cor: 'verde', start: 2, end: 4 },
      { n: 2, cor: 'azul', start: 0, end: 3, clipes: ['t1'] },
      { n: 3, nome: 'Final', cor: 'rosa', start: 7, end: 8.5 },
    ]);
  });

  it('o pedido que cita "etiqueta" (ou o nome dela) leva junto onde cada uma fica', () => {
    const p = tagged();
    expect(citedTags(p, 'põe um zoom na etiqueta 1').map((t) => t.n)).toEqual([1, 2, 3]);
    expect(citedTags(p, 'deixa o FINAL mais lento').map((t) => t.n)).toEqual([3]);
    expect(citedTags(p, 'deixa mais lento')).toEqual([]);
    expect(citedTags(p, 'a finalização')).toEqual([]);
    const notes = tagNotes(p, 'na Etiqueta verde põe um zoom')!;
    expect(notes).toMatch(/Etiqueta 1 \(verde\): o pedaço da linha do tempo de 2 s a 4 s \(0:02–0:04\)/);
    expect(notes).toMatch(/Etiqueta 2 \(azul\): o clipe t1 \(title "OLÁ", 0–3 s\)/);
    expect(notes).toMatch(/Etiqueta 3 «Final» \(rosa\)/);
    expect(withTagNotes(p, 'sem nada')).toBe('sem nada');
    expect(withTagNotes(p, 'na etiqueta 1 corta')).toMatch(/^na etiqueta 1 corta\n\nEtiquetas que o usuário/);
  });

  it('a IA não mexe nas etiquetas (são do usuário)', () => {
    const s = new EditorSession(base());
    const r = s.propose({ baseRevision: s.project.revision, title: 'x', steps: [{ label: 'x', ops: [{ op: 'addTag', tag: { start: 0, end: 1 } }] }] });
    expect(r.ok).toBe(false);
  });

  it('marcar etiquetas enquanto a IA trabalha não desatualiza o rascunho nem a revisão que ela leu', () => {
    const s = new EditorSession(base());
    s.updateSettings({ autoApply: false });
    const rev = s.project.revision;
    const r = s.propose({ baseRevision: rev, title: 'Zoom', steps: [{ label: 'Zoom', ops: [{ op: 'setProperty', clipId: 't1', prop: 'scale', value: 1.2 }] }] });
    if (!r.ok) throw new Error(r.message);
    expect(s.dispatch([{ op: 'addTag', tag: { start: 1, end: 2 } }]).ok).toBe(true);
    expect(s.openProposal?.status).toBe('active');
    expect(s.sameClips(rev)).toBe(true);
    // Desfazer a etiqueta também não desatualiza (o desfazer do rascunho é dos ajustes dele; aqui não há).
    s.acceptStep(r.proposal.id);
    const after = s.project.revision;
    expect(s.dispatch([{ op: 'addTag', tag: { start: 3, end: 4 } }]).ok).toBe(true);
    expect(s.sameClips(after)).toBe(true);
    expect(s.undo()).toBe(true);
    expect(s.sameClips(after)).toBe(true);
    // Uma edição de verdade muda os clipes: a revisão antiga não vale mais.
    expect(s.dispatch([{ op: 'setProperty', clipId: 't1', prop: 'scale', value: 0.9 }]).ok).toBe(true);
    expect(s.sameClips(after)).toBe(false);
  });

  it('a IA pode propor sobre a revisão de antes da etiqueta', () => {
    const s = new EditorSession(base());
    s.updateSettings({ autoApply: true });
    const rev = s.project.revision;
    s.dispatch([{ op: 'addTag', tag: { start: 1, end: 2 } }]);
    const r = s.propose({ baseRevision: rev, title: 'Zoom', steps: [{ label: 'Zoom', ops: [{ op: 'setProperty', clipId: 't1', prop: 'scale', value: 1.2 }] }] });
    expect(r.ok).toBe(true);
    expect(s.project.tags).toHaveLength(1);
  });
});

describe('aplicar várias vezes dá o mesmo resultado', () => {
  it('as ops aplicadas (com id, número e cor) refazem a mesma etiqueta', () => {
    const { project, applied } = applyOps(base(), [{ op: 'addTag', tag: { start: 1, end: 2 } }]);
    expect(applyOps(base(), applied).project.tags).toEqual(project.tags);
  });
});
