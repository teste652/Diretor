// Tela Projetos no processo principal: onde os projetos moram (Documentos/Diretor/Projetos), a lista de
// projetos e as miniaturas (na pasta do app, userData/projetos) e a gravação de cada arquivo.
// Tudo síncrono: o processo principal atende um pedido por vez, então a lista nunca é gravada pela metade.
// A única espera é a Lixeira do Excluir projeto, e a lista só é mexida depois dela, de uma vez.

import { app, shell, type IpcMain } from 'electron';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseProject, type Project } from '../core/model';
import { PROJECT_EXT, type ProjectCard, type ProjectMeta, copyName, fileMatchesName, freeFileName, projectMeta, sortCards } from '../core/projectList';

interface Entry {
  id: string;
  path: string;
  /** Tirado da lista (o arquivo continua no disco). */
  hidden?: boolean;
  meta?: ProjectMeta;
  /** mtime do arquivo quando o meta foi lido: se o arquivo mudar por fora, o meta é lido de novo. */
  mtime?: number;
  thumbAt?: number;
}

interface Registry {
  version: 1;
  items: Entry[];
}

/** Onde os projetos novos nascem. Nos testes, DIRETOR_PROJECTS_DIR aponta para uma pasta própria. */
export function projectsDir(): string {
  return process.env.DIRETOR_PROJECTS_DIR || join(app.getPath('documents'), 'Diretor', 'Projetos');
}

const regDir = () => join(app.getPath('userData'), 'projetos');
const regFile = () => join(regDir(), 'lista.json');
const thumbsDir = () => join(regDir(), 'miniaturas');
const thumbPath = (id: string) => join(thumbsDir(), `${id}.jpg`);

/** Caminhos iguais (no Windows, sem diferença de maiúsculas). */
const keyOf = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
const isManaged = (p: string) => keyOf(dirname(p)) === keyOf(projectsDir());

function loadRegistry(): Registry {
  try {
    const r = JSON.parse(readFileSync(regFile(), 'utf8')) as Registry;
    if (r && Array.isArray(r.items)) return { version: 1, items: r.items.filter((e) => e && typeof e.path === 'string' && typeof e.id === 'string') };
  } catch {
    /* primeira vez, ou arquivo estragado: começa vazia (os projetos da pasta voltam pela busca na pasta) */
  }
  return { version: 1, items: [] };
}

function saveRegistry(r: Registry): void {
  mkdirSync(regDir(), { recursive: true });
  writeAtomic(regFile(), JSON.stringify(r, null, 1));
}

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Troca o arquivo pelo temporário. No Windows, o antivírus ou o OneDrive (que costuma sincronizar a pasta
 * Documentos) às vezes seguram o arquivo por um instante: tenta de novo algumas vezes antes de desistir.
 */
function replaceWith(tmp: string, file: string): void {
  for (let i = 0; ; i++) {
    try {
      renameSync(tmp, file);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e;
      pause(40 * (i + 1));
    }
  }
}

/** Grava num arquivo temporário e troca: uma falha no meio nunca estraga o arquivo anterior. */
export function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text, 'utf8');
    replaceWith(tmp, file);
  } catch (e) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* nada a limpar */
    }
    throw e;
  }
}

export function writeProjectFile(file: string, project: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeAtomic(file, JSON.stringify(project, null, 2));
}

/**
 * O mesmo que writeAtomic, sem segurar o processo principal: é ele que entrega o mouse à janela, e uma gravação demorada
 * (OneDrive, antivírus) congelava o Diretor inteiro por um instante a cada salvar sozinho.
 */
export async function writeAtomicAsync(file: string, text: string): Promise<void> {
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, text, 'utf8');
    for (let i = 0; ; i++) {
      try {
        await rename(tmp, file);
        return;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (i >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e;
        await new Promise((r) => setTimeout(r, 40 * (i + 1)));
      }
    }
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

const newEntryId = () => `p${Date.now().toString(36)}${randomBytes(4).toString('hex')}`;

function find(r: Registry, path: string): Entry | undefined {
  const k = keyOf(path);
  return r.items.find((e) => keyOf(e.path) === k);
}

function mtimeOf(path: string): number | null {
  try {
    const st = statSync(path);
    return st.isFile() ? st.mtimeMs : null;
  } catch {
    return null;
  }
}

/** O resumo do projeto (nome, formato, duração) direto do JSON; um arquivo de outra versão ainda mostra o que dá. */
function metaFromJson(json: unknown, path: string): ProjectMeta {
  try {
    return projectMeta(parseProject(json));
  } catch {
    const p = (json ?? {}) as { name?: unknown; settings?: { width?: unknown; height?: unknown; fps?: unknown }; clips?: unknown };
    const clips = Array.isArray(p.clips) ? (p.clips as { start?: unknown; duration?: unknown }[]) : [];
    const end = clips.reduce((m, c) => Math.max(m, (Number(c.start) || 0) + (Number(c.duration) || 0)), 0);
    return {
      name: typeof p.name === 'string' && p.name ? p.name : basename(path).replace(/\.diretor\.json$|\.json$/i, ''),
      width: Number(p.settings?.width) || 0,
      height: Number(p.settings?.height) || 0,
      fps: Number(p.settings?.fps) || 0,
      duration: end,
    };
  }
}

/** Põe (ou atualiza) o projeto na lista e tira a marca de "tirado da lista". */
function upsert(r: Registry, path: string, meta?: ProjectMeta): Entry {
  let e = find(r, path);
  if (!e) {
    e = { id: newEntryId(), path };
    r.items.push(e);
  }
  e.path = path;
  delete e.hidden;
  if (meta) {
    e.meta = meta;
    e.mtime = mtimeOf(path) ?? undefined;
  }
  return e;
}

/** Os arquivos .diretor.json da pasta dos projetos. */
function managedFiles(): string[] {
  try {
    return readdirSync(projectsDir()).filter((f) => f.toLowerCase().endsWith(PROJECT_EXT));
  } catch {
    return [];
  }
}

/** Todos os arquivos de projeto que o Diretor conhece (também os tirados da lista): a limpeza do cache não apaga o que eles usam. */
export function knownProjectFiles(): string[] {
  const out = new Map<string, string>();
  for (const e of loadRegistry().items) out.set(keyOf(e.path), e.path);
  const dir = projectsDir();
  for (const f of managedFiles()) out.set(keyOf(join(dir, f)), join(dir, f));
  return [...out.values()];
}

/** A lista para a tela Projetos (mais recentes primeiro). */
export function listProjects(): ProjectCard[] {
  const r = loadRegistry();
  let changed = false;
  // Projetos que estão na pasta e não na lista (copiados para lá, ou a lista se perdeu) entram sozinhos.
  const dir = projectsDir();
  for (const f of managedFiles()) {
    const p = join(dir, f);
    if (find(r, p)) continue;
    r.items.push({ id: newEntryId(), path: p });
    changed = true;
  }
  const cards: ProjectCard[] = [];
  for (const e of r.items) {
    if (e.hidden) continue;
    const mtime = mtimeOf(e.path);
    // Sem o FPS: o resumo foi guardado por uma versão antiga.
    if (mtime !== null && (e.mtime !== mtime || !e.meta || e.meta.fps === undefined)) {
      try {
        e.meta = metaFromJson(JSON.parse(readFileSync(e.path, 'utf8')), e.path);
      } catch {
        e.meta = { name: basename(e.path).replace(/\.diretor\.json$|\.json$/i, ''), width: 0, height: 0, fps: 0, duration: 0 };
      }
      e.mtime = mtime;
      changed = true;
    }
    const meta = e.meta ?? { name: basename(e.path).replace(/\.diretor\.json$|\.json$/i, ''), width: 0, height: 0, fps: 0, duration: 0 };
    const thumb = e.thumbAt && existsSync(thumbPath(e.id)) ? thumbPath(e.id) : null;
    cards.push({
      id: e.id,
      path: e.path,
      ...meta,
      fps: meta.fps ?? 0,
      updatedAt: mtime ?? e.mtime ?? 0,
      thumb,
      thumbAt: thumb ? (e.thumbAt ?? 0) : 0,
      missing: mtime === null,
      managed: isManaged(e.path),
    });
  }
  if (changed) {
    try {
      saveRegistry(r);
    } catch {
      /* a lista volta a ser montada na próxima vez */
    }
  }
  return sortCards(cards);
}

/**
 * Grava o projeto (o salvar sozinho). Sem caminho, ele nasce na pasta dos projetos com o nome dele.
 * Um projeto da pasta dos projetos que mudou de nome muda o nome do arquivo junto (o novo é gravado
 * antes de o antigo sair: nada se perde no meio). Projetos de outra pasta ficam no próprio arquivo.
 */
export function saveProjectFile(project: Project, path?: string | null): { path: string } {
  const dir = projectsDir();
  const name = project.name || 'Sem título';
  let file = path || null;
  let old: string | null = null;
  if (!file) {
    mkdirSync(dir, { recursive: true });
    file = join(dir, freeFileName(name, managedFiles()));
  } else if (isManaged(file) && !fileMatchesName(basename(file), name)) {
    const others = managedFiles().filter((f) => keyOf(join(dir, f)) !== keyOf(file!));
    old = file;
    file = join(dir, freeFileName(name, others));
  }
  writeProjectFile(file, project);
  const r = loadRegistry();
  if (old) {
    const e = find(r, old);
    if (e) e.path = file;
    try {
      rmSync(old, { force: true });
    } catch {
      /* o antigo fica; o novo já está gravado */
    }
  }
  upsert(r, file, projectMeta(project));
  saveRegistry(r);
  return { path: file };
}

/** O salvar sozinho: o projeto que já tem arquivo e não mudou de nome é gravado sem travar a janela. */
export async function autosaveProject(project: Project, path?: string | null): Promise<{ path: string }> {
  if (!path || (isManaged(path) && !fileMatchesName(basename(path), project.name || 'Sem título'))) return saveProjectFile(project, path);
  await mkdir(dirname(path), { recursive: true });
  await writeAtomicAsync(path, JSON.stringify(project, null, 2));
  const r = loadRegistry();
  upsert(r, path, projectMeta(project));
  saveRegistry(r);
  return { path };
}

/** Projeto aberto (ou salvo como cópia) de qualquer pasta: entra na lista. */
export function registerProject(path: string, json: unknown): void {
  const r = loadRegistry();
  upsert(r, path, metaFromJson(json, path));
  saveRegistry(r);
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

/** Renomear um projeto que não está aberto (o aberto muda pelo editor, que salva sozinho). */
export function renameProject(path: string, name: string): { path: string } {
  const json = readJson(path);
  return saveProjectFile({ ...json, name } as unknown as Project, path);
}

/** Uma cópia na pasta dos projetos, com "(cópia)" no nome, e a miniatura junto. */
export function duplicateProject(path: string): { path: string } {
  const json = readJson(path);
  const r = loadRegistry();
  const names = r.items.filter((e) => !e.hidden).map((e) => e.meta?.name ?? '');
  const name = copyName(typeof json.name === 'string' && json.name ? json.name : 'Projeto', names);
  const out = saveProjectFile({ ...json, name } as unknown as Project, null);
  const from = find(loadRegistry(), path);
  if (from?.thumbAt && existsSync(thumbPath(from.id))) {
    const r2 = loadRegistry();
    const to = find(r2, out.path);
    if (to) {
      try {
        copyFileSync(thumbPath(from.id), thumbPath(to.id));
        to.thumbAt = Date.now();
        saveRegistry(r2);
      } catch {
        /* a cópia fica sem miniatura até ser aberta */
      }
    }
  }
  return out;
}

/** Tirar da lista: o arquivo continua onde está. Um da pasta dos projetos fica marcado para não voltar sozinho. */
export function removeProject(path: string): void {
  const r = loadRegistry();
  const e = find(r, path);
  if (!e) return;
  if (isManaged(e.path)) e.hidden = true;
  else r.items = r.items.filter((x) => x !== e);
  try {
    rmSync(thumbPath(e.id), { force: true });
  } catch {
    /* sem miniatura */
  }
  delete e.thumbAt;
  saveRegistry(r);
}

/**
 * Só um arquivo de projeto que está na lista pode ir para a Lixeira (nunca um caminho qualquer vindo da tela).
 * Devolve o caminho como está na lista.
 */
export function deletableProject(path: string): string {
  const e = find(loadRegistry(), path);
  if (!e || e.hidden || !/\.json$/i.test(e.path)) throw new Error('este projeto não está na lista.');
  return e.path;
}

/**
 * Depois que o arquivo foi para a Lixeira: sai da lista de vez, com a miniatura. Se voltar da Lixeira
 * para a pasta dos projetos, ele reaparece sozinho (como um projeto posto na pasta à mão).
 */
export function forgetProject(path: string): void {
  const r = loadRegistry();
  const e = find(r, path);
  if (!e) return;
  r.items = r.items.filter((x) => x !== e);
  try {
    rmSync(thumbPath(e.id), { force: true });
  } catch {
    /* sem miniatura */
  }
  saveRegistry(r);
}

/** A miniatura (JPEG pequeno) do projeto. */
export function saveThumb(path: string, jpeg: Uint8Array): boolean {
  const r = loadRegistry();
  const e = find(r, path);
  if (!e || e.hidden) return false;
  mkdirSync(thumbsDir(), { recursive: true });
  writeFileSync(thumbPath(e.id), jpeg);
  e.thumbAt = Date.now();
  saveRegistry(r);
  return true;
}

const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function registerProjects(ipc: IpcMain): void {
  ipc.handle('projects:list', () => {
    try {
      return { dir: projectsDir(), items: listProjects() };
    } catch (e) {
      return { dir: projectsDir(), items: [], error: errorOf(e) };
    }
  });
  ipc.handle('projects:save', async (_e, { project, path }: { project: Project; path?: string | null }) => {
    try {
      return await autosaveProject(project, path);
    } catch (e) {
      return { error: `Não consegui salvar o projeto: ${errorOf(e)}` };
    }
  });
  ipc.handle('projects:rename', (_e, path: string, name: string) => {
    try {
      return renameProject(path, name);
    } catch (e) {
      return { error: `Não consegui renomear: ${errorOf(e)}` };
    }
  });
  ipc.handle('projects:duplicate', (_e, path: string) => {
    try {
      return duplicateProject(path);
    } catch (e) {
      return { error: `Não consegui duplicar: ${errorOf(e)}` };
    }
  });
  ipc.handle('projects:remove', (_e, path: string) => {
    try {
      removeProject(path);
      return { ok: true };
    } catch (e) {
      return { error: errorOf(e) };
    }
  });
  // Excluir projeto: o arquivo vai para a Lixeira (dá para restaurar de lá). Se a Lixeira recusar
  // (um pendrive ou uma pasta de rede não tem Lixeira), nada é apagado.
  ipc.handle('projects:delete', async (_e, path: string) => {
    let file: string;
    try {
      file = deletableProject(path);
    } catch (e) {
      return { error: `Não consegui excluir: ${errorOf(e)}` };
    }
    try {
      if (existsSync(file)) await shell.trashItem(file);
    } catch (e) {
      return { error: `Não consegui mandar o projeto para a Lixeira, então ele não foi apagado. (${errorOf(e)})` };
    }
    try {
      forgetProject(file);
    } catch {
      /* o arquivo já saiu; a lista se arruma na próxima leitura (ele aparece como "não encontrado") */
    }
    return { ok: true };
  });
  ipc.handle('projects:thumb', (_e, path: string, jpeg: Uint8Array) => {
    try {
      return saveThumb(path, jpeg);
    } catch {
      return false;
    }
  });
}
