import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '../src/core/model';
import {
  copyName,
  editedAgo,
  fileMatchesName,
  filterCards,
  fmtDuration,
  formatLabel,
  freeFileName,
  nextProjectName,
  noProject,
  safeFileBase,
  sortCards,
  thumbTime,
} from '../src/core/projectList';

// O processo principal guarda a lista e as miniaturas no userData: aqui, uma pasta temporária.
const root = mkdtempSync(join(tmpdir(), 'diretor-projetos-'));
const userData = join(root, 'userData');
const projectsDir = join(root, 'Documentos', 'Diretor', 'Projetos');
vi.mock('electron', () => ({ app: { getPath: () => userData } }));
process.env.DIRETOR_PROJECTS_DIR = projectsDir;
const store = await import('../src/main/projects');

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('textos da tela Projetos', () => {
  it('formato pela proporção', () => {
    expect(formatLabel(1080, 1920)).toBe('9:16');
    expect(formatLabel(1920, 1080)).toBe('16:9');
    expect(formatLabel(1280, 720)).toBe('16:9');
    expect(formatLabel(1080, 1080)).toBe('1:1');
    expect(formatLabel(1080, 1350)).toBe('4:5');
    expect(formatLabel(1440, 1080)).toBe('4:3');
    expect(formatLabel(1366, 768)).toBe('16:9');
    expect(formatLabel(1000, 777)).toBe('1000×777');
    expect(formatLabel(0, 0)).toBe('');
  });

  it('duração e "editado há…"', () => {
    expect(fmtDuration(0)).toBe('0:00');
    expect(fmtDuration(32.4)).toBe('0:32');
    expect(fmtDuration(245)).toBe('4:05');
    expect(fmtDuration(3729)).toBe('1:02:09');
    const now = new Date(2026, 11, 12, 15, 0).getTime();
    expect(editedAgo(now - 10_000, now)).toBe('editado agora');
    expect(editedAgo(now - 5 * 60_000, now)).toBe('editado há 5 min');
    expect(editedAgo(now - 3 * 3600_000, now)).toBe('editado há 3 h');
    expect(editedAgo(new Date(2026, 11, 11, 23, 0).getTime(), now)).toBe('editado ontem');
    expect(editedAgo(new Date(2026, 11, 8, 10, 0).getTime(), now)).toBe('editado há 4 dias');
    expect(editedAgo(new Date(2026, 10, 3, 10, 0).getTime(), now)).toBe('editado em 3 de nov');
    expect(editedAgo(new Date(2025, 10, 3, 10, 0).getTime(), now)).toBe('editado em 3 de nov de 2025');
  });

  it('nome de arquivo seguro e sem repetir', () => {
    expect(safeFileBase('Viagem: praia/2026?')).toBe('Viagem praia 2026');
    expect(safeFileBase('  ...  ')).toBe('Projeto');
    expect(safeFileBase('nome.')).toBe('nome');
    expect(safeFileBase('CON')).toBe('CON (projeto)');
    expect(freeFileName('Viagem', [])).toBe('Viagem.diretor.json');
    expect(freeFileName('Viagem', ['viagem.diretor.json', 'Viagem (2).diretor.json'])).toBe('Viagem (3).diretor.json');
    expect(fileMatchesName('Viagem (2).diretor.json', 'Viagem')).toBe(true);
    expect(fileMatchesName('Viagem.diretor.json', 'Praia')).toBe(false);
    expect(fileMatchesName('Viagem (cópia).diretor.json', 'Viagem (cópia)')).toBe(true);
  });

  it('nome do projeto novo e da cópia', () => {
    expect(nextProjectName([])).toBe('Projeto 1');
    expect(nextProjectName(['Projeto 1', 'Viagem', 'Projeto 7'])).toBe('Projeto 8');
    expect(copyName('Viagem', ['Viagem'])).toBe('Viagem (cópia)');
    expect(copyName('Viagem', ['Viagem', 'Viagem (cópia)'])).toBe('Viagem (cópia 2)');
    expect(copyName('Viagem (cópia)', ['Viagem', 'Viagem (cópia)'])).toBe('Viagem (cópia 2)');
  });

  it('busca sem acento e ordem por data (os que sumiram no fim)', () => {
    const c = (name: string, updatedAt: number, missing = false) => ({ name, updatedAt, missing });
    expect(filterCards([c('Ação na praia', 1), c('Viagem', 2)], 'acao').map((x) => x.name)).toEqual(['Ação na praia']);
    expect(filterCards([c('Ação na praia', 1), c('Viagem', 2)], '  ').length).toBe(2);
    expect(filterCards([c('Ação na praia', 1)], 'praia ação').length).toBe(1);
    expect(sortCards([c('a', 1), c('b', 3, true), c('c', 2)]).map((x) => x.name)).toEqual(['c', 'a', 'b']);
  });

  it('quadro da miniatura perto do começo, nunca depois do fim', () => {
    expect(thumbTime(0, 30)).toBe(0);
    expect(thumbTime(10, 30)).toBe(1);
    expect(thumbTime(2, 30)).toBe(0.5);
    expect(thumbTime(0.02, 30)).toBe(0);
  });

  it('o Claude sem projeto aberto recebe uma resposta, não um erro do editor', () => {
    expect(noProject('status')).toMatchObject({ editor: 'aberto', project: null });
    expect(noProject('get_context')).toMatchObject({ error: 'no_project' });
    expect(String(noProject('propose_edit').message)).toMatch(/abrir um projeto/);
  });
});

describe('salvar sozinho e a lista (processo principal)', () => {
  beforeEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const named = (name: string, format?: { width: number; height: number }) => ({ ...createProject(name, format) });

  it('salvar sozinho grava sem travar, no mesmo arquivo, e não deixa temporário', async () => {
    const { path } = await store.autosaveProject(named('Praia'), null);
    const again = await store.autosaveProject({ ...named('Praia'), clips: [] }, path);
    expect(again.path).toBe(path);
    expect(JSON.parse(readFileSync(path, 'utf8')).name).toBe('Praia');
    const moved = await store.autosaveProject(named('Praia 2'), path);
    expect(moved.path).not.toBe(path);
    expect(readdirSync(projectsDir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('projeto novo nasce em Documentos/Diretor/Projetos e aparece na lista', () => {
    const p = named('Projeto 1', { width: 1080, height: 1920 });
    const { path } = store.saveProjectFile(p, null);
    expect(path).toBe(join(projectsDir, 'Projeto 1.diretor.json'));
    expect(JSON.parse(readFileSync(path, 'utf8')).name).toBe('Projeto 1');
    const list = store.listProjects();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ path, name: 'Projeto 1', width: 1080, height: 1920, duration: 0, missing: false, managed: true, thumb: null });
  });

  it('mudar o nome muda o arquivo (o novo é gravado antes de o antigo sair)', () => {
    const p = named('Projeto 1');
    const first = store.saveProjectFile(p, null).path;
    const second = store.saveProjectFile({ ...p, name: 'Viagem: praia' }, first).path;
    expect(second).toBe(join(projectsDir, 'Viagem praia.diretor.json'));
    expect(existsSync(first)).toBe(false);
    expect(store.listProjects().map((c) => c.name)).toEqual(['Viagem: praia']);
    // Gravar de novo com o mesmo nome não troca o arquivo.
    expect(store.saveProjectFile({ ...p, name: 'Viagem: praia' }, second).path).toBe(second);
  });

  it('dois projetos com o mesmo nome ganham arquivos diferentes', () => {
    const a = store.saveProjectFile(named('Viagem'), null).path;
    const b = store.saveProjectFile(named('Viagem'), null).path;
    expect(a).not.toBe(b);
    expect(b).toBe(join(projectsDir, 'Viagem (2).diretor.json'));
    // O "(2)" já combina com o nome: gravar de novo não renomeia.
    expect(store.saveProjectFile(named('Viagem'), b).path).toBe(b);
  });

  it('projeto aberto de outra pasta se salva no próprio arquivo e entra na lista', () => {
    const other = join(root, 'outra pasta');
    const file = join(other, 'cliente.diretor.json');
    const p = named('Cliente');
    store.writeProjectFile(file, p);
    store.registerProject(file, p);
    const saved = store.saveProjectFile({ ...p, name: 'Cliente novo' }, file).path;
    expect(saved).toBe(file);
    const card = store.listProjects().find((c) => c.path === file)!;
    expect(card).toMatchObject({ name: 'Cliente novo', managed: false });
  });

  it('renomear, duplicar (com miniatura) e tirar da lista sem apagar o arquivo', () => {
    const a = store.saveProjectFile(named('Viagem'), null).path;
    expect(store.saveThumb(a, new Uint8Array([1, 2, 3]))).toBe(true);
    const renamed = store.renameProject(a, 'Praia').path;
    expect(renamed).toBe(join(projectsDir, 'Praia.diretor.json'));
    const withThumb = store.listProjects().find((c) => c.path === renamed)!;
    expect(withThumb.thumb && readFileSync(withThumb.thumb)).toEqual(Buffer.from([1, 2, 3]));
    const copy = store.duplicateProject(renamed).path;
    expect(copy).toBe(join(projectsDir, 'Praia (cópia).diretor.json'));
    const list = store.listProjects();
    expect(list.map((c) => c.name).sort()).toEqual(['Praia', 'Praia (cópia)']);
    expect(list.find((c) => c.path === copy)!.thumb).not.toBeNull();
    store.removeProject(copy);
    expect(existsSync(copy)).toBe(true);
    // Fica fora da lista mesmo estando na pasta dos projetos.
    expect(store.listProjects().map((c) => c.name)).toEqual(['Praia']);
    // Abrir de novo traz de volta.
    store.registerProject(copy, JSON.parse(readFileSync(copy, 'utf8')));
    expect(store.listProjects()).toHaveLength(2);
  });

  it('acha projetos postos na pasta à mão, mostra os que sumiram e lê de novo o que mudou por fora', () => {
    const p = named('Solto', { width: 1080, height: 1080 });
    store.writeProjectFile(join(projectsDir, 'solto.diretor.json'), p);
    expect(store.listProjects().map((c) => c.name)).toEqual(['Solto']);
    const out = join(root, 'fora.diretor.json');
    store.writeProjectFile(out, named('Fora'));
    store.registerProject(out, named('Fora'));
    rmSync(out);
    const list = store.listProjects();
    expect(list.at(-1)).toMatchObject({ path: out, missing: true });
    const file = join(projectsDir, 'solto.diretor.json');
    store.writeProjectFile(file, { ...p, name: 'Mudado por fora' });
    const later = (statSync(file).mtimeMs + 5000) / 1000;
    utimesSync(file, later, later);
    expect(store.listProjects()[0].name).toBe('Mudado por fora');
  });

  it('excluir: só um projeto da lista; depois da Lixeira sai de vez, e volta se for restaurado na pasta', () => {
    const a = store.saveProjectFile(named('Viagem'), null).path;
    const b = store.saveProjectFile(named('Praia'), null).path;
    expect(store.saveThumb(a, new Uint8Array([1, 2, 3]))).toBe(true);
    const thumb = store.listProjects().find((c) => c.path === a)!.thumb!;
    // Um caminho qualquer (fora da lista) ou um tirado da lista não vai para a Lixeira.
    expect(() => store.deletableProject(join(root, 'qualquer.txt'))).toThrow();
    store.removeProject(b);
    expect(() => store.deletableProject(b)).toThrow();
    expect(store.deletableProject(a)).toBe(a);
    // A Lixeira levou o arquivo (aqui, apagado à mão): a lista e a miniatura esquecem o projeto.
    const json = readFileSync(a, 'utf8');
    rmSync(a);
    store.forgetProject(a);
    expect(existsSync(thumb)).toBe(false);
    expect(store.listProjects().map((c) => c.name)).toEqual([]);
    // Restaurado da Lixeira para a pasta dos projetos: aparece de novo sozinho.
    writeFileSync(a, json);
    expect(store.listProjects().map((c) => c.name)).toEqual(['Viagem']);
  });

  it('a lista estragada não perde os projetos da pasta', () => {
    store.saveProjectFile(named('Viagem'), null);
    writeFileSync(join(userData, 'projetos', 'lista.json'), '{ quebrado');
    expect(store.listProjects().map((c) => c.name)).toEqual(['Viagem']);
    expect(readdirSync(projectsDir)).toEqual(['Viagem.diretor.json']);
  });
});
