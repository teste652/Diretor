// Etiquetas: setinhas num quadro (na régua ou presas num clipe), com número, cor e nome, para citar nos pedidos à IA.
import { describe, expect, it } from 'vitest';
import { parseProject } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { EditorSession } from '../src/core/session';
import { buildContext } from '../src/core/api';
import { citedTags, nextTagNumber, tagNotes, tagTime, tagsByClip, withTagNotes } from '../src/core/tags';
import { base, fails, run } from './fixtures';

const tagged = () =>
  run(base(), [
    { op: 'addTag', tag: { at: 2 } },
    { op: 'addTag', tag: { at: 1.5, clipId: 't1' } },
    { op: 'addTag', tag: { at: 7, name: 'Final', color: 'rosa' } },
  ]);

describe('etiquetas: criar, mudar e tirar', () => {
  it('cada etiqueta nova ganha o número seguinte e a cor dele (sem vermelho); nome e cor escolhidos ficam', () => {
    const p = tagged();
    expect(p.tags!.map((t) => [t.n, t.color, t.name ?? null])).toEqual([
      [1, 'verde', null],
      [2, 'azul', null],
      [3, 'rosa', 'Final'],
    ]);
    expect(p.tags![0]).toMatchObject({ at: 2 });
    expect(p.tags![0].clipId).toBeUndefined();
    expect(p.tags![1]).toMatchObject({ at: 1.5, clipId: 't1' });
    expect(p.tags![0].id).toMatch(/^tag_/);
    // A próxima vem depois da maior: tirar a 1 não faz a próxima virar 1 (as outras não mudam de número).
    const q = run(p, [{ op: 'removeTag', tagId: p.tags![0].id }]);
    expect(nextTagNumber(q)).toBe(4);
    expect(q.tags!.map((t) => t.n)).toEqual([2, 3]);
  });

  it('nome, cor e quadro mudam; nome vazio volta ao número; a de clipe fica dentro do clipe', () => {
    const p = tagged();
    const [a, b] = p.tags!;
    const q = run(p, [
      { op: 'updateTag', tagId: a.id, set: { name: '  Abertura ', color: 'roxo', at: 1 } },
      { op: 'updateTag', tagId: b.id, set: { name: 'Olá', at: 3 } },
    ]);
    expect(q.tags![0]).toMatchObject({ name: 'Abertura', color: 'roxo', at: 1 });
    expect(q.tags![1]).toMatchObject({ name: 'Olá', at: 3, clipId: 't1' });
    expect(run(q, [{ op: 'updateTag', tagId: a.id, set: { name: '' } }]).tags![0].name).toBeUndefined();
    expect(fails(p, [{ op: 'updateTag', tagId: b.id, set: { at: 3.5 } }])).toMatch(/dentro do clipe, de 0 a 3/);
  });

  it('recusa o que não vale: instante negativo, clipe que não existe, cor de fora, campo de fora', () => {
    const p = base();
    expect(fails(p, [{ op: 'addTag', tag: { at: -1 } }])).toMatch(/at: segundos da linha do tempo/);
    expect(fails(p, [{ op: 'addTag', tag: { at: 1, clipId: 'nada' } }])).toMatch(/clipId/);
    expect(fails(p, [{ op: 'addTag', tag: { at: 1, color: 'vermelho' as never } }])).toMatch(/verde, azul/);
    expect(fails(p, [{ op: 'addTag', tag: { at: 1, end: 2 } as never }])).toMatch(/Campo desconhecido/);
    expect(fails(p, [{ op: 'removeTag', tagId: 'tag_x' }])).toMatch(/não existe/);
  });

  it('a de clipe aponta o começo do clipe + o instante dentro dele e aparece no clipe', () => {
    const p = run(base(), [{ op: 'addTag', tag: { at: 1, clipId: 'v2' } }]);
    expect(tagTime(p, p.tags![0])).toBe(7);
    expect(tagsByClip(p).get('v2')!.map((t) => t.n)).toEqual([1]);
    expect(tagsByClip(p).get('v1')).toBeUndefined();
  });
});

describe('etiquetas seguem a edição', () => {
  it('a de clipe anda com o clipe; dividido, fica no pedaço do quadro dela; apagado o clipe, ela sai', () => {
    const p = run(base(), [
      { op: 'addTag', tag: { at: 1, clipId: 'v1' } },
      { op: 'addTag', tag: { at: 4.5, clipId: 'v1' } },
    ]);
    const split = run(p, [{ op: 'splitClip', clipId: 'v1', at: 2, newId: 'v1b' }]);
    expect(split.tags!.map((t) => [t.clipId, t.at, tagTime(split, t)])).toEqual([
      ['v1', 1, 1],
      ['v1b', 2.5, 4.5],
    ]);
    const moved = run(split, [{ op: 'updateClip', clipId: 'v1b', set: { start: 10 } }]);
    expect(tagTime(moved, moved.tags![1])).toBe(12.5);
    expect(run(split, [{ op: 'removeClip', clipId: 'v1b' }]).tags!.map((t) => t.n)).toEqual([1]);
  });

  it('aparar o começo ou mudar a velocidade mantém a setinha no mesmo conteúdo do clipe', () => {
    const p = run(base(), [{ op: 'addTag', tag: { at: 4, clipId: 'v1' } }]);
    expect(run(p, [{ op: 'trimClip', clipId: 'v1', edge: 'start', delta: 1 }]).tags![0].at).toBe(3);
    expect(run(p, [{ op: 'updateClip', clipId: 'v1', set: { speed: 2 } }]).tags![0].at).toBe(2);
    // Aparar o fim para antes dela: ela fica no último quadro do clipe.
    expect(run(p, [{ op: 'trimClip', clipId: 'v1', edge: 'end', delta: -3 }]).tags![0].at).toBe(3);
  });

  it('apagar um trecho leva as da régua junto com o vídeo; a que estava dentro do trecho vai para o corte', () => {
    const p = run(base(), [
      { op: 'addTag', tag: { at: 1 } }, // antes do trecho: fica
      { op: 'addTag', tag: { at: 3.5 } }, // dentro: vai para o corte
      { op: 'addTag', tag: { at: 7 } }, // depois: anda 1 s para trás
    ]);
    const q = run(p, [{ op: 'removeRanges', ranges: [[3, 4]] }]);
    expect(q.tags!.map((t) => [t.n, t.at])).toEqual([
      [1, 1],
      [2, 3],
      [3, 6],
    ]);
  });

  it('congelar um quadro empurra as da régua que vêm depois', () => {
    const p = run(base(), [{ op: 'addTag', tag: { at: 1 } }, { op: 'addTag', tag: { at: 7 } }]);
    const q = run(p, [{ op: 'freezeFrame', clipId: 'v1', at: 2, duration: 1 }]);
    expect(q.tags!.map((t) => t.at)).toEqual([1, 8]);
  });

  it('o arquivo guarda as etiquetas; ao abrir, as quebradas saem e as da primeira versão viram setinha', () => {
    const p = tagged();
    const json = JSON.parse(JSON.stringify(p));
    expect(parseProject(json).tags).toEqual(p.tags);
    json.tags.push(
      { id: 'x1', n: 9, color: 'azul', at: 1, clipId: 'sumiu' },
      { id: 'x2', n: 1, color: 'azul', at: 1 }, // número repetido
      { id: 'x3', n: 11, color: 'amarelo', start: 4, end: 5 }, // primeira versão: pedaço
      { id: 'x4', n: 12, color: 'roxo', clipIds: ['sumiu', 'v2'] }, // primeira versão: clipes
    );
    json.tags[0].color = 'vermelho';
    const back = parseProject(json);
    expect(back.tags!.map((t) => [t.n, t.at, t.clipId ?? null])).toEqual([
      [1, 2, null],
      [2, 1.5, 't1'],
      [3, 7, null],
      [11, 4, null],
      [12, 0, 'v2'],
    ]);
    expect(back.tags![0].color).toBe('verde');
  });
});

describe('etiquetas e a IA', () => {
  it('get_context sempre traz as etiquetas: número, nome, cor, o instante e o clipe', () => {
    const s = new EditorSession(tagged());
    const ctx = buildContext(s) as { etiquetas: unknown[] };
    expect(ctx.etiquetas).toEqual([
      { n: 1, cor: 'verde', em: 2 },
      { n: 2, cor: 'azul', em: 1.5, clipe: 't1' },
      { n: 3, nome: 'Final', cor: 'rosa', em: 7 },
    ]);
  });

  it('o pedido que cita "etiqueta" (ou o nome dela) leva junto o quadro de cada uma', () => {
    const p = tagged();
    expect(citedTags(p, 'põe um zoom na etiqueta 1').map((t) => t.n)).toEqual([1, 2, 3]);
    expect(citedTags(p, 'deixa o FINAL mais lento').map((t) => t.n)).toEqual([3]);
    expect(citedTags(p, 'deixa mais lento')).toEqual([]);
    expect(citedTags(p, 'a finalização')).toEqual([]);
    const notes = tagNotes(p, 'na Etiqueta verde põe um zoom')!;
    expect(notes).toMatch(/Etiqueta 1 \(verde\): aponta 2 s \(0:02, quadro 60\) na linha do tempo inteira/);
    expect(notes).toMatch(/Etiqueta 2 \(azul\): aponta 1,5 s \(0:01,5, quadro 45\), presa no clipe t1 \(title "OLÁ", de 0 a 3 s\)/);
    expect(notes).toMatch(/Etiqueta 3 «Final» \(rosa\)/);
    expect(withTagNotes(p, 'sem nada')).toBe('sem nada');
    expect(withTagNotes(p, 'na etiqueta 1 corta')).toMatch(/^na etiqueta 1 corta\n\nEtiquetas que o usuário/);
  });

  it('a IA não mexe nas etiquetas (são do usuário)', () => {
    const s = new EditorSession(base());
    const r = s.propose({ baseRevision: s.project.revision, title: 'x', steps: [{ label: 'x', ops: [{ op: 'addTag', tag: { at: 1 } }] }] });
    expect(r.ok).toBe(false);
  });

  it('marcar etiquetas enquanto a IA trabalha não desatualiza o rascunho nem a revisão que ela leu', () => {
    const s = new EditorSession(base());
    s.updateSettings({ autoApply: false });
    const rev = s.project.revision;
    const r = s.propose({ baseRevision: rev, title: 'Zoom', steps: [{ label: 'Zoom', ops: [{ op: 'setProperty', clipId: 't1', prop: 'scale', value: 1.2 }] }] });
    if (!r.ok) throw new Error(r.message);
    expect(s.dispatch([{ op: 'addTag', tag: { at: 1 } }]).ok).toBe(true);
    expect(s.openProposal?.status).toBe('active');
    expect(s.sameClips(rev)).toBe(true);
    s.acceptStep(r.proposal.id);
    const after = s.project.revision;
    expect(s.dispatch([{ op: 'addTag', tag: { at: 3 } }]).ok).toBe(true);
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
    s.dispatch([{ op: 'addTag', tag: { at: 1 } }]);
    const r = s.propose({ baseRevision: rev, title: 'Zoom', steps: [{ label: 'Zoom', ops: [{ op: 'setProperty', clipId: 't1', prop: 'scale', value: 1.2 }] }] });
    expect(r.ok).toBe(true);
    expect(s.project.tags).toHaveLength(1);
  });
});

describe('etiquetas com um rascunho da IA aberto', () => {
  /** v1 [0, 6) e v2 [6, 9); o rascunho corta [1, 3): o que estava em 5 aparece em 3 na tela. */
  const cutting = (before: Op[] = []) => {
    const s = new EditorSession(base());
    s.updateSettings({ autoApply: false });
    if (before.length) s.dispatch(before);
    const r = s.propose({ baseRevision: s.project.revision, title: 'Corte', steps: [{ label: 'Corte', ops: [{ op: 'removeRanges', ranges: [[1, 3]] }] }] });
    if (!r.ok) throw new Error(r.message);
    expect(s.draftInfo.ripple).toBe(true);
    return s;
  };
  const shown = (s: EditorSession) => (s.view.tags ?? []).map((t) => [t.n, tagTime(s.view, t)]);

  it('a etiqueta marcada no rascunho que corta aparece onde a agulha estava (e fica no mesmo quadro do vídeo)', () => {
    const s = cutting();
    // A agulha em 3 na tela é o quadro de 5 s do vídeo gravado.
    expect(s.toProjectTime(3)).toBe(5);
    expect(s.dispatch([{ op: 'addTag', tag: { at: s.toProjectTime(3) } }]).ok).toBe(true);
    expect(s.openProposal?.status).toBe('active');
    expect(shown(s)).toEqual([[1, 3]]);
    // Aceitar o rascunho leva a etiqueta junto com o corte: continua no mesmo quadro.
    expect(s.acceptStep()).toBe(true);
    expect(s.project.tags!.map((t) => t.at)).toEqual([3]);
  });

  it('as etiquetas de antes do rascunho também andam com o corte; tirar ou mover uma não quebra o rascunho', () => {
    const s = cutting([
      { op: 'addTag', tag: { at: 8 } },
      { op: 'addTag', tag: { at: 7.5 } },
    ]);
    expect(shown(s)).toEqual([
      [1, 6],
      [2, 5.5],
    ]);
    const [a, b] = s.project.tags!;
    expect(s.dispatch([{ op: 'removeTag', tagId: a.id }]).ok).toBe(true);
    expect(s.dispatch([{ op: 'updateTag', tagId: b.id, set: { at: s.toProjectTime(4) } }]).ok).toBe(true);
    // O rascunho continua na tela (com o corte) e a etiqueta movida fica onde foi solta.
    expect(s.view.clips.length).toBeGreaterThan(s.project.clips.length);
    expect(shown(s)).toEqual([[2, 4]]);
    expect(s.acceptStep()).toBe(true);
    expect(s.openProposal).toBeUndefined();
    expect(s.project.tags!.map((t) => [t.n, t.at])).toEqual([[2, 4]]);
  });

  it('a etiqueta num buraco sem vídeo anda junto com o último vídeo antes dela', () => {
    const s = cutting([{ op: 'addTag', tag: { at: 9.5 } }]);
    expect(shown(s)).toEqual([[1, 7.5]]);
  });

  it('presa num clipe que o rascunho apara no começo: fica no quadro que a pessoa vê', () => {
    const s = new EditorSession(base());
    s.updateSettings({ autoApply: false });
    const r = s.propose({ baseRevision: s.project.revision, title: 'Apara', steps: [{ label: 'Apara', ops: [{ op: 'trimClip', clipId: 'v2', edge: 'start', delta: 1 }] }] });
    if (!r.ok) throw new Error(r.message);
    const v2 = s.view.clips.find((c) => c.id === 'v2')!;
    // Na tela, 0,5 s dentro do v2 aparado é 1,5 s dentro do v2 gravado.
    const at = s.clipTagAt('v2', 0.5);
    expect(at).toBe(1.5);
    expect(s.dispatch([{ op: 'addTag', tag: { at: at!, clipId: 'v2' } }]).ok).toBe(true);
    expect(shown(s)).toEqual([[1, v2.start + 0.5]]);
    // Sem rascunho, é o mesmo instante.
    expect(new EditorSession(base()).clipTagAt('v2', 0.5)).toBe(0.5);
  });
});

describe('aplicar várias vezes dá o mesmo resultado', () => {
  it('as ops aplicadas (com id, número e cor) refazem a mesma etiqueta', () => {
    const { project, applied } = applyOps(base(), [{ op: 'addTag', tag: { at: 1 } }]);
    expect(applyOps(base(), applied).project.tags).toEqual(project.tags);
  });
});
