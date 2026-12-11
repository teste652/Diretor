import { describe, expect, it } from 'vitest';
import { applyOps } from '../src/core/operations';
import { createProject } from '../src/core/model';
import {
  addScene,
  approvedPrompt,
  clipsInRange,
  fmtClock,
  moveScene,
  normalizeScenes,
  removeScene,
  sceneForRange,
  sceneMedia,
  sceneWarnings,
  SEGMENT_INTENTS,
  segmentDisplay,
  segmentPrompt,
  setSceneDuration,
  storyDuration,
  type StoryScene,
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
