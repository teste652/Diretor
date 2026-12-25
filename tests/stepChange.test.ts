import { describe, expect, it } from 'vitest';
import { EditorSession } from '../src/core/session';
import { openDraftNote, peekProjects, stepsChangePrompt, stepWhere } from '../src/core/stepChange';
import { segmentsPrompt } from '../src/core/storyboard';
import { handleBridge } from '../src/core/api';

const title = (id: string, text: string, start: number) => ({ op: 'addClip' as const, clip: { kind: 'title' as const, id, text, start, duration: 1.5 } });

function setup(autoApply = false) {
  const s = new EditorSession();
  s.updateSettings({ autoApply });
  s.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'base', text: 'BASE', start: 0, duration: 6 } }]);
  const r = s.propose({
    baseRevision: s.project.revision,
    title: 'Partes de teste',
    steps: [
      { label: 'Título de cima', ops: [title('pt_a', 'PARTE UM', 0.5)] },
      { label: 'Câmera chegando', ops: [title('pt_b', 'PARTE DOIS', 2.5), { op: 'animate', clipId: 'pt_b', preset: 'popIn', duration: 0.4 }] },
      { label: 'Fecho', ops: [title('pt_c', 'PARTE TRÊS', 4.5)] },
    ],
  });
  if (!r.ok) throw new Error(r.message);
  return { s, p: r.proposal };
}

/** O que a IA de teste (scripts/ia-simulada.mjs) faz com o pedido: refaz as pedidas e copia as outras das ops que vieram. */
function redoLikeTheTestAi(s: EditorSession, text: string) {
  const replaces = text.match(/replaces="([^"]+)"/)?.[1];
  const kept = JSON.parse(text.match(/as ops que você mandou\): (\[.*\])$/m)?.[1] ?? '[]');
  const asked = [...text.matchAll(/^(\d+)\. "([^"]+)" \(/gm)].map((m) => ({ n: Number(m[1]), label: m[2] }));
  const steps = [...kept];
  for (const a of asked) steps.splice(a.n - 1, 0, { label: a.label, ops: [title(`aj_${a.n}`, 'AJUSTADO', 2.5)] });
  return s.propose({ baseRevision: s.project.revision, title: 'Partes ajustadas', replaces, steps });
}

describe('ajustar partes do rascunho', () => {
  it('a etapa da fila aparece na prévia como fica quando entrar, sem mudar a view', () => {
    const { s, p } = setup();
    expect(s.view.clips.some((c) => c.id === 'pt_a')).toBe(true);
    const queued = peekProjects(s.view, p);
    expect([...queued.keys()]).toEqual([1, 2]); // o rascunho aberto já está na view
    const shown = queued.get(2)!;
    expect(queued.get(1)!.clips.some((c) => c.id === 'pt_c')).toBe(false);
    expect(['pt_a', 'pt_b', 'pt_c'].every((id) => shown.clips.some((c) => c.id === id))).toBe(true);
    expect(s.view.clips.some((c) => c.id === 'pt_c')).toBe(false);
    expect(stepWhere(p.steps[1], queued.get(1)!, s.project)).toMatchObject({ start: 2.5, end: 4 });
  });

  it('o pedido diz a parte, o que ela faz hoje, replaces e as ops das outras para manter', () => {
    const { s, p } = setup();
    const text = stepsChangePrompt(p, [{ index: 1, ask: 'a câmera chega mais devagar', where: { start: 2.5, end: 4 } }]);
    expect(text).toMatch(/^Ajustar partes do rascunho prop_/);
    expect(text).toContain(`replaces="${p.id}"`);
    expect(text).toContain('2. "Câmera chegando" (na fila, 0:02,5–0:04): a câmera chega mais devagar');
    expect(text).toContain('Hoje ela faz:');
    expect(text).toMatch(/"label":"Título de cima"/);
    expect(text).toMatch(/"label":"Fecho"/);
    expect(text).not.toMatch(/"label":"Câmera chegando"/);
    const r = redoLikeTheTestAi(s, text);
    expect(r.ok ? r.proposal.steps.map((x) => x.label) : r).toEqual(['Título de cima', 'Câmera chegando', 'Fecho']);
    expect(p.status).toBe('superseded');
  });

  it('parte já aceita: a IA corrige o que ela deixou no projeto, antes das que esperam decisão', () => {
    const { s, p } = setup();
    s.acceptStep(p.id);
    const text = stepsChangePrompt(p, [{ index: 0, ask: 'mais para cima' }]);
    expect(text).toContain('1. "Título de cima" (já aceita, está no projeto): mais para cima');
    expect(text).toMatch(/primeiro, uma etapa para cada parte já aceita que mudou/);
    // As que ficam: a 2 (rascunho aberto agora) e a 3.
    expect(text).toMatch(/"label":"Câmera chegando".*"label":"Fecho"/);
  });

  it('ajuste por trecho com rascunho aberto: manda as etapas dele junto (replaces), senão a proposta é recusada', async () => {
    const { s, p } = setup();
    const note = openDraftNote(p)!;
    expect(note).toContain(`replaces="${p.id}"`);
    expect(note).toMatch(/"label":"Título de cima"/);
    s.acceptStep(p.id);
    s.acceptStep(p.id);
    s.acceptStep(p.id);
    expect(openDraftNote(s.openProposal)).toBeNull();
    // Sem replaces, o Diretor recusa enquanto há rascunho aberto.
    const { s: s2 } = setup();
    const refused = (await handleBridge(s2, 'propose_edit', { baseRevision: s2.project.revision, title: 'x', steps: [{ label: 'y', ops: [title('z', 'Z', 1)] }] })) as { error?: string };
    expect(refused.error).toBe('proposal_pending');
  });

  it('caixa do cartão: o pedido vale para o rascunho todo, com as partes e onde a prévia estava, e volta igual', () => {
    const { s, p } = setup();
    const spans = [
      { start: 0.5, end: 2 },
      { start: 2.5, end: 4 },
      { start: 4.5, end: 6 },
    ];
    const text = stepsChangePrompt(p, [], { ask: 'o texto do meio "maior"', at: 3, spans });
    expect(text).toMatch(/^Ajustar o rascunho prop_/);
    expect(text).toContain(`escreveu o que quer diferente: "o texto do meio 'maior'" (a prévia estava em 0:03 quando ele escreveu).`);
    expect(text).toContain('Partes do rascunho: 1. "Título de cima" (rascunho aberto, 0:00,5–0:02); 2. "Câmera chegando" (na fila, 0:02,5–0:04); 3. "Fecho" (na fila, 0:04,5–0:06).');
    expect(text).toContain(`replaces="${p.id}"`);
    expect(text).toContain('mudando só o que ele pediu e as outras como estavam');
    expect(text).toContain('se o pedido for algo novo, que nenhuma parte faz, uma etapa nova no fim');
    expect(text).not.toMatch(/parte já aceita/);
    // Nenhuma parte foi escolhida: as ops de todas que esperam decisão vão juntas, e nenhuma linha começa com "1.".
    expect(text).toMatch(/Etapas que esperam decisão, como estão agora \(as ops que você mandou\): .*"label":"Título de cima".*"label":"Câmera chegando".*"label":"Fecho"/);
    expect(text).not.toMatch(/^\d+\. "/m);
    const r = redoLikeTheTestAi(s, text);
    expect(r.ok ? r.proposal.steps.map((x) => x.label) : r).toEqual(['Título de cima', 'Câmera chegando', 'Fecho']);
    expect(p.status).toBe('superseded');
  });

  it('caixa do cartão junto com o ajuste de uma parte: vão no mesmo pedido', () => {
    const { s, p } = setup();
    s.acceptStep(p.id);
    const text = stepsChangePrompt(p, [{ index: 2, ask: 'sem o fecho', where: { start: 4.5, end: 6 } }], { ask: 'tudo mais rápido', at: null });
    expect(text).toMatch(/^Ajustar o rascunho prop_.*"tudo mais rápido"\.$/m);
    expect(text).toContain('1. "Título de cima" (já aceita, está no projeto)');
    expect(text).toContain('Ele também escreveu nestas partes:\n3. "Fecho" (na fila, 0:04,5–0:06): sem o fecho');
    expect(text).toMatch(/se o pedido mexe numa parte já aceita, primeiro uma etapa que corrige/);
    expect(text).toMatch(/"label":"Câmera chegando"/);
    expect(text).not.toMatch(/"label":"Fecho"/);
    // Só com a caixa vazia é o pedido das partes de antes.
    expect(stepsChangePrompt(p, [{ index: 2, ask: 'sem o fecho' }], { ask: '   ' })).toMatch(/^Ajustar partes do rascunho prop_/);
  });

  it('vários trechos do roteiro montado num pedido só, com a abertura do ajuste por trecho', () => {
    const one = segmentsPrompt([{ start: 3, end: 6, ask: 'uma batida', clips: [] }]);
    expect(one).toMatch(/^Ajuste por trecho: mexa só de 3 s a 6 s/);
    const two = segmentsPrompt([
      { start: 3, end: 6, ask: 'uma batida', clips: [], scene: { id: 'b', start: 3, end: 6, title: 'Corte', what: '' } },
      { start: 0, end: 3, ask: 'logo mais rápido', clips: [{ id: 'v1', kind: 'video', label: 'clip', start: 0, end: 6 }] },
    ]);
    expect(two).toMatch(/^Ajuste por trecho: mexa só nestes 2 trechos/);
    expect(two).toContain('1) de 0 s a 3 s (0:00–0:03): logo mais rápido');
    expect(two).toContain('2) de 3 s a 6 s (0:03–0:06), "Corte": uma batida');
    expect(two).toContain('Clipes no trecho: v1 (vídeo "clip", 0–6 s)');
  });
});
