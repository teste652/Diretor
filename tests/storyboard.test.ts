import { describe, expect, it } from 'vitest';
import { applyOps } from '../src/core/operations';
import { createProject } from '../src/core/model';
import {
  addScene,
  adjustPrompt,
  appliedPrompt,
  approvedPrompt,
  clipsInRange,
  fmtClock,
  momentTime,
  moveScene,
  normalizeScenes,
  previewFresh,
  previewSig,
  printsStep,
  readyPrompt,
  readyWarnings,
  removeScene,
  sceneForRange,
  sceneMedia,
  scenesToAdjust,
  sceneWarnings,
  SEGMENT_INTENTS,
  segmentDisplay,
  segmentPrompt,
  setSceneDuration,
  storyDuration,
  type StoryScene,
  updateScene,
} from '../src/core/storyboard';
import { session } from '../src/renderer/store';
import { storyboards } from '../src/renderer/storyboards';

// O exemplo do Bruno: logo com máscara, cortes com texto, algo diferente a cada 3 a 5 s.
const showreel = [
  { start: 0, end: 3, title: 'Logo com máscara', what: 'O logo aparece revelado por uma máscara da esquerda', motion: 'maskRevealRight', energy: 'alta' },
  { duration: 3, title: 'Corte com texto', what: 'Corte seco para o vídeo do estúdio com o texto em cima', text: 'CRIATIVIDADE', media: 'estudio.mp4' },
  { duration: 7, title: 'Clientes', what: 'Plano longo dos clientes' },
];

const scenesOf = (input: unknown): StoryScene[] => {
  const r = normalizeScenes(input);
  if ('error' in r) throw new Error(r.error);
  return r.scenes;
};

describe('roteiro em quadros', () => {
  it('lê o roteiro da IA: trechos colados a partir do 0, com duração no lugar do fim', () => {
    const sc = scenesOf(showreel);
    expect(sc.map((s) => [s.start, s.end])).toEqual([
      [0, 3],
      [3, 6],
      [6, 13],
    ]);
    expect(sc[1]).toMatchObject({ text: 'CRIATIVIDADE', media: 'estudio.mp4' });
    expect(sc[0].energy).toBe('alta');
    expect(storyDuration(sc)).toBe(13);
  });

  it('recusa trecho sem nome nem descrição, ou sem tempo', () => {
    expect(normalizeScenes([])).toHaveProperty('error');
    expect(normalizeScenes([{ start: 0, end: 2 }])).toHaveProperty('error');
    expect(normalizeScenes([{ title: 'A' }])).toHaveProperty('error');
    expect(normalizeScenes([{ title: 'A', start: 3, end: 2 }])).toHaveProperty('error');
  });

  it('um buraco ou sobreposição na proposta vira trechos emendados', () => {
    const sc = scenesOf([
      { start: 1, end: 3, title: 'A', what: '' },
      { start: 2.5, end: 4, title: 'B', what: '' },
    ]);
    expect(sc.map((s) => [s.start, s.end])).toEqual([
      [0, 2],
      [2, 3.5],
    ]);
  });

  it('mudar a duração, a ordem, tirar e pôr trechos mantém tudo emendado', () => {
    let sc = scenesOf(showreel);
    sc = setSceneDuration(sc, sc[0].id, 2);
    expect(sc.map((s) => s.start)).toEqual([0, 2, 5]);
    sc = moveScene(sc, sc[2].id, -1);
    expect(sc.map((s) => s.title)).toEqual(['Logo com máscara', 'Clientes', 'Corte com texto']);
    expect(sc.map((s) => s.start)).toEqual([0, 2, 9]);
    const added = addScene(sc, sc[0].id);
    expect(added.scenes[1]).toMatchObject({ id: added.id, start: 2, end: 5 });
    sc = removeScene(added.scenes, sc[1].id);
    expect(sc.map((s) => s.title)).toEqual(['Logo com máscara', 'Trecho novo', 'Corte com texto']);
    expect(storyDuration(sc)).toBe(8);
  });

  it('marca o trecho parado demais (regra dos 3 a 5 s), a não ser que tenha movimento', () => {
    const sc = scenesOf(showreel);
    const w = sceneWarnings(sc);
    expect(Object.keys(w)).toEqual([sc[2].id]);
    expect(w[sc[2].id]).toMatch(/3 a 5 s/);
    expect(sceneWarnings([{ ...sc[2], motion: 'kenBurns' }])).toEqual({});
  });

  it('acha a mídia do trecho pelo nome, com ou sem extensão', () => {
    const p = { media: [{ id: 'med_1', path: 'C:/v/Estudio.MP4', name: 'Estudio.MP4', duration: 10, width: 1920, height: 1080, hasAudio: true }] };
    expect(sceneMedia(p, 'estudio.mp4')?.id).toBe('med_1');
    expect(sceneMedia(p, 'Estudio')?.id).toBe('med_1');
    expect(sceneMedia(p, 'med_1')?.id).toBe('med_1');
    expect(sceneMedia(p, 'praia')).toBeUndefined();
  });

  it('o roteiro aprovado vai para a IA com os ajustes, em ordem e com os tempos', () => {
    const sc = scenesOf(showreel);
    const text = approvedPrompt({ id: 'rot_1', title: 'Showreel', scenes: sc }, 'música animada');
    expect(text).toMatch(/^Roteiro aprovado \(rot_1\)/);
    expect(text).toContain('1. 0:00–0:03 (3 s) · Logo com máscara');
    expect(text).toContain('texto na tela: "CRIATIVIDADE"');
    expect(text).toContain('mídia: estudio.mp4');
    expect(text).toContain('Observação: música animada');
  });

  it('formata os tempos como a linha do tempo', () => {
    expect(fmtClock(0)).toBe('0:00');
    expect(fmtClock(65)).toBe('1:05');
    expect(fmtClock(2.5)).toBe('0:02,5');
  });
});

describe('ajuste por trecho', () => {
  const project = applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm1', path: 'C:/v/a.mp4', name: 'a.mp4', duration: 60, width: 1280, height: 720, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', duration: 10 } },
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'OLÁ', start: 1, duration: 2 } },
    { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'FIM', start: 8, duration: 2 } },
  ]).project;

  it('lista só os clipes que encostam no trecho', () => {
    const c = clipsInRange(project, 0.5, 4);
    expect(c.map((x) => x.id)).toEqual(['v1', 't1']);
    expect(c[1]).toMatchObject({ kind: 'title', label: 'OLÁ', start: 1, end: 3 });
  });

  it('o pedido diz o intervalo, a receita concreta e os clipes, e o chat mostra uma linha curta', () => {
    const energia = SEGMENT_INTENTS.find((i) => i.id === 'energia')!;
    const text = segmentPrompt({ start: 0.5, end: 4, ask: `${energia.label}: ${energia.recipe}.`, clips: clipsInRange(project, 0.5, 4) });
    expect(text).toMatch(/^Ajuste por trecho: mexa só de 0,5 s a 4 s/);
    expect(text).toContain('cortes mais curtos (1 a 2 s');
    expect(text).toContain('t1 (título "OLÁ", 1–3 s)');
    expect(text).not.toContain('t2');
    expect(segmentDisplay(0.5, 4, 'Mais energia')).toBe('Mais energia · só no trecho 0:00,5–0:04');
  });

  it('acha o trecho do roteiro que coincide com o pedaço marcado', () => {
    const sc = scenesOf(showreel);
    expect(sceneForRange({ scenes: sc }, 3, 6)?.title).toBe('Corte com texto');
    expect(sceneForRange({ scenes: sc }, 3.2, 5.5)?.title).toBe('Corte com texto');
    // Um pedaço que pega metade de dois trechos grandes não é de nenhum.
    expect(sceneForRange({ scenes: sc }, 1, 12)).toBeUndefined();
    const text = segmentPrompt({ start: 3, end: 6, ask: 'mais energia', clips: [], scene: sc[1] });
    expect(text).toContain('Este trecho no roteiro: 0:03–0:06 (3 s) · Corte com texto');
  });
});

describe('propose_storyboard no editor', () => {
  it('mostra o roteiro e diz à IA para esperar; desligado, deixa montar direto', () => {
    session.load(createProject(), null);
    storyboards.clear();
    storyboards.setOn(true);
    const r = storyboards.propose({ title: 'Showreel', scenes: showreel }, 'claude') as Record<string, unknown>;
    expect(r).toMatchObject({ status: 'shown', duration: 13, scenes: 3 });
    expect(String(r.next)).toMatch(/NÃO edite/);
    expect(r.warnings).toHaveLength(1);
    const sb = storyboards.forTab('claude')!;
    expect(sb).toMatchObject({ title: 'Showreel', owner: 'claude', status: 'pending', width: session.project.settings.width, height: session.project.settings.height });
    expect(storyboards.forTab('codex')).toBeUndefined();

    storyboards.setOn(false);
    const r2 = storyboards.propose({ title: 'Outro', scenes: showreel }, 'codex') as Record<string, unknown>;
    expect(r2.status).toBe('skipped');
    expect(storyboards.forTab('codex')?.status).toBe('approved');
    storyboards.setOn(true);
  });

  it('erros voltam para a IA corrigir', () => {
    expect(storyboards.propose({ scenes: showreel }, 'claude')).toMatchObject({ error: 'invalid_param' });
    expect(storyboards.propose({ title: 'X', scenes: [] }, 'claude')).toMatchObject({ error: 'invalid_param' });
  });

  it('o roteiro do Claude Desktop aparece na aba do Claude', () => {
    storyboards.clear();
    storyboards.propose({ title: 'Desktop', scenes: showreel }, null);
    expect(storyboards.forTab('claude')?.title).toBe('Desktop');
    expect(storyboards.forTab('claude')?.owner).toBeUndefined();
  });
});

// O pedido da TV do Bruno: TV escura, ligando, ligada com a palavra. A IA manda o roteiro com as etapas da edição e o
// instante de cada print; a pessoa confere os prints antes de a IA montar.
const tv = [
  { start: 0, end: 1.5, title: 'TV escura', what: 'A TV aparece desligada', at: 0.5 },
  { duration: 1, title: 'TV ligando', what: 'A tela acende do centro', at: 1.9 },
  { duration: 2.5, title: 'TV ligada', what: 'A tela acesa com a palavra', text: 'AO VIVO', at: 4 },
];
const tvSteps = [
  { label: 'TV escura', ops: [{ op: 'addClip', clip: { kind: 'shape', id: 'tv_corpo', start: 0, duration: 5, shape: { type: 'rect', width: 120, height: 80, color: '#202020' } } }] },
  { label: 'TV ligada', ops: [{ op: 'addClip', clip: { kind: 'title', id: 'tv_palavra', text: 'AO VIVO', start: 2.5, duration: 2.5 } }] },
];

describe('prints dos momentos', () => {
  it('o instante do print fica dentro do trecho e anda junto quando a duração muda', () => {
    let sc = scenesOf(tv);
    expect(sc.map((s) => s.at)).toEqual([0.5, 1.9, 4]);
    expect(sc.map(momentTime)).toEqual([0.5, 1.9, 4]);
    // Fora do trecho, o print vem do meio.
    expect(scenesOf([{ start: 0, end: 2, title: 'A', what: '', at: 5 }])[0].at).toBeUndefined();
    expect(momentTime({ start: 0, end: 2 })).toBe(1);
    sc = setSceneDuration(sc, sc[0].id, 3);
    expect(sc.map((s) => s.at)).toEqual([0.5, 3.4, 5.5]);
    // Trecho encurtado além do instante: o print volta para o meio.
    sc = setSceneDuration(sc, sc[2].id, 1);
    expect(sc[2].at).toBeUndefined();
    expect(momentTime(sc[2])).toBe(4.5);
  });

  it('os prints valem enquanto a pessoa só pede ajuste ou renomeia; mudou tempo ou conteúdo, são do plano anterior', () => {
    const sc = scenesOf(tv);
    const sb = { preview: { baseRevision: 0, steps: [], sig: previewSig(sc) } };
    expect(previewFresh(sb, sc)).toBe(true);
    expect(previewFresh(sb, updateScene(sc, sc[1].id, { note: 'a luz mais forte', title: 'Ligando' }))).toBe(true);
    expect(previewFresh(sb, updateScene(sc, sc[2].id, { text: 'NO AR' }))).toBe(false);
    expect(previewFresh(sb, setSceneDuration(sc, sc[0].id, 2))).toBe(false);
    expect(previewFresh({ preview: { ...sb.preview, failed: 'mídia não abriu' } }, sc)).toBe(false);
    expect(previewFresh({}, sc)).toBe(false);
  });

  it('pedido de ajuste: só os momentos marcados, com o print de cada um', () => {
    let sc = scenesOf(tv);
    sc = updateScene(sc, sc[1].id, { note: 'a luz mais forte' });
    sc = updateScene(sc, sc[2].id, { note: '  ' });
    expect(scenesToAdjust(sc).map((s) => s.title)).toEqual(['TV ligando']);
    const text = adjustPrompt({ id: 'rot_tv', scenes: sc }, 'mais rápido');
    expect(text).toMatch(/^Ajuste os prints do roteiro \(rot_tv\) e mostre de novo com propose_storyboard, com steps/);
    expect(text).toContain('2. 0:01,9 · TV ligando: a luz mais forte');
    expect(text).not.toContain('3. 0:04 · TV ligada:');
    expect(text).toContain('Observação: mais rápido');
    expect(text).toContain('AJUSTE PEDIDO: a luz mais forte');
  });

  it('aprovado sem mudança: a IA só confere o que o Diretor montou, sem montar de novo', () => {
    const text = appliedPrompt({ id: 'rot_tv', title: 'TV ligando', scenes: scenesOf(tv) }, 'prop_1');
    expect(text).toMatch(/^Prints aprovados \(rot_tv\): "TV ligando", 5 s, 3 trechos/);
    expect(text).toContain('render_draft');
    expect(text).toContain('appendTo="prop_1"');
    // Não pode começar como "Roteiro aprovado": essa mensagem manda a IA montar.
    expect(text).not.toMatch(/^Roteiro aprovado/);
  });

  it('propose_storyboard com etapas: confere as operações e guarda a prévia, sem mudar o projeto', () => {
    session.load(createProject(), null);
    storyboards.clear();
    storyboards.setOn(true);
    const rev = session.project.revision;
    const r = storyboards.propose({ title: 'TV ligando', scenes: tv, baseRevision: rev, steps: tvSteps }, 'claude') as Record<string, unknown>;
    expect(r).toMatchObject({ status: 'shown', scenes: 3, prints: 3 });
    expect(String(r.next)).toMatch(/print/);
    const sb = storyboards.forTab('claude')!;
    expect(sb.preview).toMatchObject({ baseRevision: rev, sig: previewSig(sb.scenes) });
    expect(sb.preview!.steps.map((st) => st.label)).toEqual(['TV escura', 'TV ligada']);
    expect(session.project.clips).toHaveLength(0);
    expect(session.project.revision).toBe(rev);
    // Os prints ficam à parte, por trecho.
    storyboards.setShots(sb.id, { [sb.scenes[0].id]: 'data:image/jpeg;base64,AAAA' });
    expect(storyboards.shot(sb.id, sb.scenes[0].id)).toMatch(/^data:image\/jpeg/);
    expect(storyboards.shot(sb.id, sb.scenes[1].id)).toBeUndefined();
    expect(storyboards.hasShots(sb.id)).toBe(true);
  });

  it('etapas com erro, revisão velha ou sem baseRevision voltam para a IA corrigir', () => {
    session.load(createProject(), null);
    const rev = session.project.revision;
    expect(storyboards.propose({ title: 'TV', scenes: tv, steps: tvSteps }, 'claude')).toMatchObject({ error: 'invalid_param' });
    expect(storyboards.propose({ title: 'TV', scenes: tv, baseRevision: rev + 5, steps: tvSteps }, 'claude')).toMatchObject({ error: 'stale_revision' });
    expect(storyboards.propose({ title: 'TV', scenes: tv, baseRevision: rev, steps: [{ label: 'X', ops: [{ op: 'removeClip', clipId: 'nao_existe' }] }] }, 'claude')).toMatchObject({ error: 'invalid_ops' });
    expect(storyboards.propose({ title: 'TV', scenes: tv, baseRevision: rev, steps: [{ label: 'X', ops: [{ op: 'addMedia', media: {} }] }] }, 'claude')).toMatchObject({ error: 'invalid_ops' });
    expect(storyboards.propose({ title: 'TV', scenes: tv, baseRevision: rev, steps: [{ label: 'X', ops: [] }] }, 'claude')).toMatchObject({ error: 'invalid_param' });
  });

  it('prints aprovados: as etapas entram numa só, e o rascunho já começa com o vídeo inteiro dos prints', () => {
    session.load(createProject(), null);
    const auto = session.settings.autoApply;
    session.updateSettings({ autoApply: false });
    const step = printsStep(tvSteps);
    expect(step.label).toBe('TV escura + TV ligada');
    expect(step.ops).toEqual([...tvSteps[0].ops, ...tvSteps[1].ops]);
    const r = session.propose({ baseRevision: session.project.revision, title: 'TV ligando', steps: [step] as never });
    expect(r.ok).toBe(true);
    // O que a prévia mostra logo depois de aprovar: a TV E a palavra (antes, só a TV; a palavra vinha na etapa 2).
    expect(session.view.clips.map((c) => c.id).sort()).toEqual(['tv_corpo', 'tv_palavra']);
    expect(session.openProposal?.steps).toHaveLength(1);
    // Uma etapa só fica como veio; nomes compridos são cortados.
    expect(printsStep([tvSteps[0]])).toBe(tvSteps[0]);
    expect(printsStep(Array.from({ length: 9 }, (_, i) => ({ label: `Etapa comprida ${i}`, ops: [] }))).label).toMatch(/^.{79}…$/);
    const text = appliedPrompt({ id: 'rot_tv', title: 'TV ligando', scenes: scenesOf(tv) }, 'prop_1', '', true);
    expect(text).toContain('juntas numa etapa só');
    session.cancelProposal(r.ok ? r.proposal.id : '');
    session.updateSettings({ autoApply: auto });
  });

  it('com o "Roteiro antes" desligado, as etapas entram direto como proposta', () => {
    session.load(createProject(), null);
    storyboards.setOn(false);
    const r = storyboards.propose({ title: 'TV ligando', scenes: tv, baseRevision: session.project.revision, steps: tvSteps }, 'codex') as Record<string, unknown>;
    storyboards.setOn(true);
    expect(r).toMatchObject({ status: 'applied' });
    expect(typeof r.proposalId).toBe('string');
    expect(session.proposals.find((p) => p.id === r.proposalId)?.steps.map((st) => st.label)).toEqual(['TV escura', 'TV ligada']);
  });
});

describe('Tudo pronto no roteiro montado', () => {
  it('avisa o que fica de fora do vídeo final', () => {
    expect(readyWarnings({ notes: 0, draft: false })).toEqual([]);
    expect(readyWarnings({ notes: 1, draft: false })).toEqual(['Você escreveu um ajuste num trecho e ele ainda não foi feito: fica de fora do vídeo.']);
    const both = readyWarnings({ notes: 3, draft: true });
    expect(both[0]).toMatch(/ajustes em 3 trechos/);
    expect(both[1]).toMatch(/rascunho esperando Aceitar ou Descartar/);
  });

  it('o Claude de fora fica sabendo que o vídeo está como a pessoa quer', () => {
    const t = readyPrompt({ id: 'rot_1', title: 'Edit GTA VI 20 s' }, 'C:\\Videos\\Diretor\\Projeto 1.mp4');
    expect(t).toMatch(/^Tudo pronto \(rot_1\)/);
    expect(t).toContain('"Edit GTA VI 20 s"');
    expect(t).toContain('Projeto 1.mp4');
    expect(t).toMatch(/Não mude o projeto sem um pedido novo/);
  });
});
