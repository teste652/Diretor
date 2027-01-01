// Pedido 10 do anúncio: a IA de fora lista, cria e abre projetos, e o "Aceitar tudo" num projeto que ela começou.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createProject, parseProject } from '../src/core/model';
import { cardsNamed, newProjectInput, type ProjectCard, projectForAi } from '../src/core/projectList';
import { EditorSession } from '../src/core/session';

const root = mkdtempSync(join(tmpdir(), 'diretor-ia-projetos-'));
vi.mock('electron', () => ({ app: { getPath: () => join(root, 'userData') } }));
process.env.DIRETOR_PROJECTS_DIR = join(root, 'Projetos');
const store = await import('../src/main/projects');
const { MAX_BODY, startBridge } = await import('../src/main/bridge');
afterAll(() => rmSync(root, { recursive: true, force: true }));

const card = (name: string, path = `/p/${name}.json`): ProjectCard => ({
  id: 'p1', path, name, width: 1080, height: 1920, fps: 60, duration: 12.34567, updatedAt: new Date(2026, 11, 25, 14, 3).getTime(), thumb: null, thumbAt: 0, missing: false, managed: true,
});

describe('projetos para a IA', () => {
  it('lista nome, duração, formato, fps e data; o caminho só quando pedem', () => {
    expect(projectForAi(card('Anúncio'))).toEqual({ name: 'Anúncio', duration: 12.346, width: 1080, height: 1920, fps: 60, edited: '2026-12-25 14:03' });
    expect(projectForAi({ ...card('Anúncio'), missing: true }, { open: true, path: true })).toMatchObject({ open: true, missing: true, path: '/p/Anúncio.json' });
  });

  it('acha pelo nome sem diferença de maiúsculas, e mostra os repetidos', () => {
    const cards = [card('Anúncio'), card('anúncio ', '/p/2.json'), card('Outro')];
    expect(cardsNamed(cards, ' ANÚNCIO').map((c) => c.path)).toEqual(['/p/Anúncio.json', '/p/2.json']);
    expect(cardsNamed(cards, 'Anun')).toEqual([]);
  });

  it('projeto novo: nome que já existe, tamanho ímpar e FPS fora de 30 e 60 são recusados com o motivo', () => {
    const ok = { name: '  Anúncio   em pé ', width: 1080, height: 1920, fps: 60 };
    expect(newProjectInput(ok, ['principal'])).toEqual({ name: 'Anúncio em pé', width: 1080, height: 1920, fps: 60 });
    expect(newProjectInput({ ...ok, name: 'PRINCIPAL' }, ['principal'])).toMatchObject({ error: 'name_taken', message: expect.stringContaining('nada foi criado') });
    for (const bad of [{ name: ' ' }, { name: 'x'.repeat(81) }, { width: 1081 }, { width: 8 }, { height: 4000 }, { height: '1920' }, { fps: 24 }, { fps: undefined }])
      expect(newProjectInput({ ...ok, ...bad }, []), JSON.stringify(bad)).toMatchObject({ error: 'invalid_param' });
  });

  it('a lista traz o FPS, também num projeto que uma versão antiga já tinha resumido sem ele', () => {
    const { path } = store.saveProjectFile(createProject('Sessenta', { width: 1080, height: 1920 }, 60), null);
    expect(store.listProjects()[0]).toMatchObject({ name: 'Sessenta', fps: 60 });
    const index = join(root, 'userData', 'projetos', 'lista.json');
    const saved = readFileSync(index, 'utf8');
    expect(saved).toMatch(/"fps": ?60/);
    writeFileSync(index, saved.replace(/"fps": ?60,?/g, ''));
    expect(store.listProjects().find((c) => c.path === path)).toMatchObject({ fps: 60 });
  });
});

describe('Aceitar tudo', () => {
  const step = (label: string, id: string, at: number) => ({ label, ops: [{ op: 'addClip' as const, clip: { kind: 'title' as const, id, text: label, start: at, duration: 1 } }] });
  const started = (): EditorSession => {
    const s = new EditorSession();
    s.load(parseProject(JSON.parse(JSON.stringify({ ...createProject('Da IA', { width: 1080, height: 1920 }, 60), startedByAi: true }))), '/p/da-ia.json');
    return s;
  };
  const three = [step('Abertura', 'a', 0), step('Meio', 'b', 1), step('Fim', 'c', 2)];

  it('num projeto que a IA criou, aceita todas as etapas na ordem, e cada uma volta com o Ctrl+Z', () => {
    const s = started();
    const r = s.propose({ title: 'Montar', baseRevision: s.project.revision, steps: three });
    expect(r.ok).toBe(true);
    expect(s.canAcceptAll()).toBe(true);
    let told = 0;
    const off = s.subscribe(() => told++);
    expect(s.acceptAll()).toBe(3);
    off();
    // A tela só refaz tudo uma vez.
    expect(told).toBe(1);
    expect(s.project.clips.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    expect(s.openProposal?.status ?? 'done').toBe('done');
    s.undo();
    expect(s.project.clips.map((c) => c.id)).toEqual(['a', 'b']);
    // Continua sendo só o trabalho da IA: a próxima proposta também pode.
    s.redo();
    s.propose({ title: 'Mais', baseRevision: s.project.revision, steps: [step('D', 'd', 3), step('E', 'e', 4)] });
    expect(s.canAcceptAll()).toBe(true);
  });

  it('importar mídia não conta como edição da pessoa; mexer num clipe conta', () => {
    const s = started();
    s.dispatch([{ op: 'addMedia', media: { id: 'm1', name: 'logo.png', path: '/logo.png', kind: 'image', duration: 0, width: 10, height: 10 } as never }]);
    expect(s.project.startedByAi).toBe(true);
    s.propose({ title: 'Montar', baseRevision: s.project.revision, steps: three });
    s.acceptAll();
    s.dispatch([{ op: 'updateClip', clipId: 'a', set: { text: 'Do Bruno' } } as never]);
    expect(s.project.startedByAi).toBeUndefined();
    s.propose({ title: 'Mais', baseRevision: s.project.revision, steps: [step('D', 'd', 3), step('E', 'e', 4)] });
    expect(s.canAcceptAll()).toBe(false);
    expect(s.acceptAll()).toBe(0);
    expect(s.project.clips).toHaveLength(3);
  });

  it('num projeto da pessoa e numa proposta de uma etapa só, não aparece', () => {
    const mine = new EditorSession();
    mine.propose({ title: 'Montar', baseRevision: mine.project.revision, steps: three });
    expect(mine.canAcceptAll()).toBe(false);
    const s = started();
    s.propose({ title: 'Uma', baseRevision: s.project.revision, steps: [three[0]] });
    expect(s.canAcceptAll()).toBe(false);
  });
});

describe('ponte: pedidos grandes', () => {
  const post = (url: URL, token: string, body: string) =>
    new Promise<{ status: number; body: { result?: Record<string, unknown> } }>((ok, fail) => {
      const r = request(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => ok({ status: res.statusCode ?? 0, body: JSON.parse(text) }));
      });
      r.on('error', fail);
      r.end(body);
    });

  it('5 MB passam; acima do limite volta o motivo, e não uma conexão cortada', async () => {
    const seen: number[] = [];
    const b = await startBridge(join(root, 'bridge.json'), async (_m, p) => (seen.push(JSON.stringify(p).length), { ok: true }));
    try {
      const url = new URL(`http://127.0.0.1:${b.info.port}/rpc`);
      const big = (n: number) => JSON.stringify({ method: 'propose_edit', params: { title: 'x'.repeat(n) } });
      expect((await post(url, b.info.token, big(5_000_000))).body.result).toEqual({ ok: true });
      expect((await post(url, b.info.token, big(MAX_BODY + 10))).body.result).toMatchObject({ error: 'too_large', message: expect.stringContaining('appendTo') });
      expect(seen).toHaveLength(1);
    } finally {
      b.close();
    }
  });
});
