// "Aplicar direto": cada etapa da IA entra no projeto na hora (Ctrl+Z desfaz), sem Aceitar/Descartar.
import { describe, expect, it } from 'vitest';
import { createProject, findClip, PROJECT_FORMATS, parseProject } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { EditorSession } from '../src/core/session';

function fixture(autoApply: boolean): EditorSession {
  const p = applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm1', path: 'C:/v/a.mp4', name: 'a.mp4', duration: 60, width: 1280, height: 720, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1' } },
    { op: 'addClip', clip: { kind: 'title', id: 't1', start: 1, duration: 3, text: 'Olá' } },
  ]).project;
  const s = new EditorSession(p);
  s.updateSettings({ autoApply });
  return s;
}

describe('aplicar direto', () => {
  it('cada etapa entra no projeto na hora, com um desfazer por etapa', () => {
    const s = fixture(true);
    const r = s.propose({
      baseRevision: s.project.revision,
      title: 'Animar',
      steps: [
        { label: 'Entrada', ops: [{ op: 'setProperty', clipId: 't1', prop: 'opacity', value: 0.5 }] },
        { label: 'Posição', ops: [{ op: 'setProperty', clipId: 't1', prop: 'y', value: -100 }] },
      ],
    });
    if (!r.ok) throw new Error(r.message);
    expect(r.proposal.status).toBe('done');
    expect(r.proposal.steps.every((st) => st.status === 'accepted')).toBe(true);
    expect(s.openProposal).toBeUndefined();
    expect(findClip(s.project, 't1')!.props.opacity.value).toBe(0.5);
    expect(findClip(s.project, 't1')!.props.y.value).toBe(-100);
    // Um Ctrl+Z por etapa (sem rascunho aberto, o desfazer é do projeto).
    expect(s.undo()).toBe(true);
    expect(findClip(s.project, 't1')!.props.y.value).toBe(0);
    expect(findClip(s.project, 't1')!.props.opacity.value).toBe(0.5);
    expect(s.undo()).toBe(true);
    expect(findClip(s.project, 't1')!.props.opacity.value).toBe(1);
    // O registro diz "Aplicado", não "Aceito".
    expect(s.activity.some((a) => a.kind === 'decision' && a.text.startsWith('Aplicado: Entrada'))).toBe(true);
  });

  it('ligar com um rascunho aberto aplica o rascunho (e as etapas da fila)', () => {
    const s = fixture(false);
    const r = s.propose({
      baseRevision: s.project.revision,
      title: 'Animar',
      steps: [
        { label: 'Entrada', ops: [{ op: 'setProperty', clipId: 't1', prop: 'opacity', value: 0.4 }] },
        { label: 'Saída', ops: [{ op: 'setProperty', clipId: 't1', prop: 'scale', value: 2 }] },
      ],
    });
    if (!r.ok) throw new Error(r.message);
    expect(s.activeStep?.label).toBe('Entrada');
    s.updateSettings({ autoApply: true });
    expect(s.openProposal).toBeUndefined();
    expect(findClip(s.project, 't1')!.props.opacity.value).toBe(0.4);
    expect(findClip(s.project, 't1')!.props.scale.value).toBe(2);
  });

  it('appendTo numa proposta concluída aplica a etapa nova na hora', () => {
    const s = fixture(true);
    const r = s.propose({ baseRevision: s.project.revision, title: 'Animar', steps: [{ label: 'Entrada', ops: [{ op: 'setProperty', clipId: 't1', prop: 'opacity', value: 0.5 }] }] });
    if (!r.ok) throw new Error(r.message);
    const more = s.propose({
      baseRevision: s.project.revision,
      title: 'Animar',
      appendTo: r.proposal.id,
      steps: [{ label: 'Saída', ops: [{ op: 'setProperty', clipId: 't1', prop: 'scale', value: 3 }] }],
    });
    if (!more.ok) throw new Error(more.message);
    expect(more.proposal.status).toBe('done');
    expect(findClip(s.project, 't1')!.props.scale.value).toBe(3);
  });

  it('desligado, continua como antes: rascunho espera o Aceitar', () => {
    const s = fixture(false);
    const r = s.propose({ baseRevision: s.project.revision, title: 'Animar', steps: [{ label: 'Entrada', ops: [{ op: 'setProperty', clipId: 't1', prop: 'opacity', value: 0.5 }] }] });
    if (!r.ok) throw new Error(r.message);
    expect(s.activeStep?.label).toBe('Entrada');
    expect(findClip(s.project, 't1')!.props.opacity.value).toBe(1);
    expect(s.acceptStep()).toBe(true);
    expect(findClip(s.project, 't1')!.props.opacity.value).toBe(0.5);
  });
});

describe('formatos prontos', () => {
  it('createProject com formato marca formatChosen e guarda o tamanho', () => {
    const f = PROJECT_FORMATS.find((x) => x.id === '9x16')!;
    const p = createProject('Meu vídeo', f);
    expect(p.settings).toEqual({ width: 1080, height: 1920, fps: 30 });
    expect(p.formatChosen).toBe(true);
    // Sem formato: como sempre foi (o primeiro vídeo define).
    expect(createProject().formatChosen).toBeUndefined();
  });

  it('formatChosen sobrevive a salvar e abrir, e setCanvas com chosen o liga', () => {
    const p = createProject('X', PROJECT_FORMATS[0]);
    const reread = parseProject(JSON.parse(JSON.stringify(p)));
    expect(reread.formatChosen).toBe(true);
    const plain = parseProject(JSON.parse(JSON.stringify(createProject())));
    expect(plain.formatChosen).toBeUndefined();
    const chosen = applyOps(plain, [{ op: 'setCanvas', width: 1080, height: 1080, fps: 30, chosen: true }]).project;
    expect(chosen.formatChosen).toBe(true);
    expect(chosen.settings.width).toBe(1080);
  });
});

describe('FPS da linha do tempo', () => {
  it('salva a taxa manual e deixa a resolução acompanhar o primeiro vídeo', () => {
    const s = new EditorSession(createProject());
    // Mesmo 30 FPS já sendo o valor inicial, uma escolha manual impede a troca na importação.
    expect(s.dispatch([{ op: 'setTimelineFps', fps: 30 }]).ok).toBe(true);
    const saved = parseProject(JSON.parse(JSON.stringify(s.project)));
    const video = { op: 'setCanvas', width: 1080, height: 1920, fps: 60 } as const;
    const imported = applyOps(saved, [video]).project;
    expect(imported.settings).toEqual({ width: 1080, height: 1920, fps: 30 });
    expect(s.undo()).toBe(true);
    expect(applyOps(s.project, [video]).project.settings.fps).toBe(60);
  });

  it('projeto novo nasce com o FPS escolhido e travado: sobrevive a salvar e abrir, e o primeiro vídeo não o troca', () => {
    const p = createProject('Sessenta', PROJECT_FORMATS[1], 60);
    expect(p.settings).toEqual({ width: 1080, height: 1920, fps: 60 });
    expect(p.fpsChosen).toBe(true);
    // "Pelo primeiro vídeo": o tamanho fica livre, o FPS não.
    const auto = createProject('Livre', undefined, 30);
    expect(auto.formatChosen).toBeUndefined();
    expect(auto.fpsChosen).toBe(true);
    const reread = parseProject(JSON.parse(JSON.stringify(p)));
    expect(reread.fpsChosen).toBe(true);
    // O que a importação manda quando o primeiro vídeo é de 29,97 (ou 120) fps.
    const imported = applyOps(reread, [{ op: 'setCanvas', width: 1080, height: 1920, fps: 30000 / 1001 }]).project;
    expect(imported.settings.fps).toBe(60);
    expect(applyOps(auto, [{ op: 'setCanvas', width: 1920, height: 1080, fps: 120 }]).project.settings).toEqual({ width: 1920, height: 1080, fps: 30 });
  });

  it('a IA não troca o FPS do projeto (nem num projeto antigo em Auto), mas pode mudar o tamanho', () => {
    for (const chosen of [true, false]) {
      const s = fixture(true);
      if (chosen) expect(s.dispatch([{ op: 'setTimelineFps', fps: 60 }]).ok).toBe(true);
      const fps = s.project.settings.fps;
      const r = s.propose({ baseRevision: s.project.revision, title: 'Formato', steps: [{ label: 'Formato', ops: [{ op: 'setCanvas', width: 1080, height: 1920, fps: 24 }] }] });
      expect(r.ok).toBe(false);
      expect(!r.ok && r.message).toMatch(/FPS do projeto/);
      expect(s.project.settings.fps).toBe(fps);
      const ok = s.propose({ baseRevision: s.project.revision, title: 'Formato', steps: [{ label: 'Formato', ops: [{ op: 'setCanvas', width: 1080, height: 1920 }] }] });
      expect(ok.ok).toBe(true);
      expect(s.project.settings).toEqual({ width: 1080, height: 1920, fps });
    }
  });

  it('troca a taxa sem modificar os tempos salvos dos clipes e keyframes', () => {
    const s = fixture(false);
    expect(s.dispatch([{ op: 'setKeyframe', clipId: 't1', prop: 'y', t: 1.25, v: -100 }]).ok).toBe(true);
    const clips = s.project.clips;
    expect(s.dispatch([{ op: 'setTimelineFps', fps: 60 }]).ok).toBe(true);
    expect(s.project.settings).toEqual({ width: 1280, height: 720, fps: 60 });
    expect(s.project.clips).toEqual(clips);
    expect(s.undo()).toBe(true);
    expect(s.project.settings.fps).toBe(30);
    expect(s.project.clips).toEqual(clips);
  });
});
