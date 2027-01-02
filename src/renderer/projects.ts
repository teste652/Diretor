// Tela Projetos e o salvar sozinho (como no CapCut).
// - Ao abrir o Diretor aparece a lista de projetos; clicar num cartão abre o projeto na tela Editar.
// - Cada mudança aceita no projeto é gravada sozinha pouco depois (os ajustes ainda num rascunho do Claude
//   só entram quando aceitos). Projeto novo nasce em Documentos/Diretor/Projetos; um aberto de outra pasta
//   se salva no próprio arquivo. Ao fechar o app, o que falta é gravado antes (veja main.ts).

import { useSyncExternalStore } from 'react';
import { type PROJECT_FORMATS, type ProjectFps, type VideoKind, createProject, parseProject, projectDuration, type Project } from '../core/model';
import { type ProjectCard, nextProjectName, pathKey, thumbTime } from '../core/projectList';
import { renderStill } from './frameImage';
import { pages } from './pages';
import { playback, session } from './store';
import { run, showToast } from './ui';
import { loadGeo } from './geo';
import { chat } from './chat';
import { chatRooms } from './chatRooms';
import { outside } from './outside';
import { initSavedProposals, moveSavedProposals, restoreSavedProposals, savedNeedsMaps } from './savedProposals';

export interface ProjectsState {
  /** A tela Projetos está à vista. */
  home: boolean;
  /** Há um projeto aberto (sem ele, o Claude pelo MCP pede para abrir um). */
  open: boolean;
  items: ProjectCard[];
  /** Pasta onde os projetos novos nascem. */
  dir: string;
  loaded: boolean;
  saving: boolean;
  /** A última gravação falhou (o indicador fica vermelho e o Diretor tenta de novo). */
  saveError: string | null;
  savedAt: number;
}

let state: ProjectsState = { home: true, open: false, items: [], dir: '', loaded: false, saving: false, saveError: null, savedAt: 0 };
const listeners = new Set<() => void>();

function set(patch: Partial<ProjectsState>): void {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

/** Mesmo arquivo (no Windows o caminho não diferencia maiúsculas nem o tipo de barra). */
export const samePath = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && pathKey(a) === pathKey(b);

// ---------- salvar sozinho ----------
/** Espera este tanto depois da última mudança... */
const DEBOUNCE_MS = 700;
/** ...mas nunca mais que isto com mudanças esperando (edição sem parar também é gravada). */
const MAX_WAIT_MS = 4000;
/** Depois de uma gravação que falhou: tenta de novo logo (um arquivo preso por um instante) e depois com calma. */
const RETRY_FIRST_MS = 2000;
const RETRY_MS = 10_000;

let timer: ReturnType<typeof setTimeout> | undefined;
let pendingSince = 0;
let scheduledFor: Project | null = null;
let errorShown: string | null = null;
let failures = 0;
// As gravações (e o que depende delas: abrir outro, renomear, duplicar) vão uma de cada vez.
let chain: Promise<unknown> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

function schedule(delay = DEBOUNCE_MS): void {
  const now = Date.now();
  if (!pendingSince) pendingSince = now;
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), Math.max(0, Math.min(delay, pendingSince + MAX_WAIT_MS - now)));
}

function onSessionChange(): void {
  if (!state.open || !session.dirty) return;
  // A sessão avisa de tudo (seleção, agulha, chat): só uma mudança no projeto reinicia a espera.
  if (scheduledFor === session.project && timer) return;
  scheduledFor = session.project;
  schedule();
}

/** Grava agora o que falta (e espera a gravação em andamento). false: não consegui gravar. */
export function flush(): Promise<boolean> {
  clearTimeout(timer);
  timer = undefined;
  pendingSince = 0;
  scheduledFor = null;
  return enqueue(writeCurrent);
}

async function writeCurrent(): Promise<boolean> {
  const api = window.diretor;
  if (!api || !state.open) return true;
  if (!session.dirty && session.filePath) return true;
  const project = session.project;
  const path = session.filePath;
  const loads = session.loads;
  set({ saving: true });
  let r: { path: string } | { error: string };
  try {
    r = await api.projectsSave(project, path);
  } catch (e) {
    r = { error: e instanceof Error ? e.message : String(e) };
  }
  if ('error' in r) {
    failures++;
    // Uma falha só (o arquivo preso por um instante) não vira aviso: o Diretor tenta de novo em 2 s.
    set({ saving: false, saveError: failures > 1 ? r.error : null });
    if (failures > 1 && errorShown !== r.error) {
      showToast(`${r.error} O Diretor tenta de novo sozinho.`, true, { ms: 6000 });
      errorShown = r.error;
    }
    if (session.dirty || !session.filePath) {
      clearTimeout(timer);
      // Só uma mudança nova no projeto antecipa a próxima tentativa.
      scheduledFor = session.project;
      timer = setTimeout(() => void flush(), failures > 1 ? RETRY_MS : RETRY_FIRST_MS);
    }
    return false;
  }
  failures = 0;
  errorShown = null;
  // Outro projeto foi carregado no meio da gravação: este não é mais o da sessão.
  if (session.loads === loads) {
    chatRooms.savedAs(r.path);
    session.markSaved(r.path, project);
  }
  set({ saving: false, saveError: null, savedAt: Date.now() });
  if (session.loads === loads && session.dirty) schedule();
  void updateThumb();
  return true;
}

// ---------- miniaturas ----------
let thumbOf: { path: string; project: Project } | null = null;
let thumbBusy = false;
let lastThumbAt = 0;
/** Enquanto se edita, a miniatura é refeita no máximo a cada tanto (ao voltar para a lista, sempre). */
const THUMB_EVERY_MS = 90_000;

async function shrinkToJpeg(png: Blob, max: number): Promise<Uint8Array> {
  const probe = await createImageBitmap(png);
  const k = Math.min(1, max / Math.max(probe.width, probe.height));
  const w = Math.max(1, Math.round(probe.width * k));
  const h = Math.max(1, Math.round(probe.height * k));
  probe.close();
  const bmp = await createImageBitmap(png, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  return new Uint8Array(await jpeg.arrayBuffer());
}

/** A miniatura do cartão: um quadro do projeto aberto, gravado na pasta do app. */
export async function updateThumb(force = false): Promise<boolean> {
  const api = window.diretor;
  const path = session.filePath;
  const project = session.project;
  if (!api || !state.open || !path || thumbBusy || !project.clips.length) return false;
  if (thumbOf && samePath(thumbOf.path, path) && thumbOf.project === project) return false;
  if (!force && (Date.now() - lastThumbAt < THUMB_EVERY_MS || playback.get().playing)) return false;
  thumbBusy = true;
  try {
    const png = await renderStill(project, thumbTime(projectDuration(project), project.settings.fps));
    const ok = await api.projectsThumb(path, await shrinkToJpeg(png, 400));
    if (ok) {
      thumbOf = { path, project };
      lastThumbAt = Date.now();
    }
    return ok;
  } catch {
    // Um vídeo que sumiu, por exemplo: o cartão fica com a miniatura de antes.
    return false;
  } finally {
    thumbBusy = false;
  }
}

// ---------- lista ----------
export async function refresh(): Promise<void> {
  const api = window.diretor;
  if (!api) return;
  try {
    const r = await api.projectsList();
    set({ items: r.items, dir: r.dir, loaded: true });
    if (r.error) showToast(`Não consegui ler a lista de projetos: ${r.error}`, true);
  } catch (e) {
    set({ loaded: true });
    showToast(`Não consegui ler a lista de projetos: ${e instanceof Error ? e.message : String(e)}`, true);
  }
}

/** Antes de trocar de projeto: grava o que falta e pergunta só o que se perderia de verdade (uma gravação que falhou). */
async function leaveCurrent(what: string): Promise<boolean> {
  if (!state.open) return true;
  const ok = await flush();
  if (!ok && !confirm('Não consegui salvar as últimas mudanças deste projeto. Continuar mesmo assim? Elas se perdem.')) return false;
  void updateThumb(true);
  return true;
}

/** A conversa com a IA do projeto que vai abrir (null: um novo). A do outro fica guardada com ele. */
function enterChat(path: string | null): void {
  const busy = chat.running('claude') || chat.running('codex');
  const before = chatRooms.current();
  chatRooms.enter(path, state.items.filter((i) => !i.missing).map((i) => i.path));
  if (busy && chatRooms.current() !== before) showToast('A IA parou no projeto que você fechou. Para continuar lá, abra ele e peça de novo.', false, { ms: 7000 });
}

function enterEditor(page: 'editar' | null): void {
  set({ open: true, home: false });
  if (page) pages.set(page);
}

/** Abre um projeto (do cartão, do Abrir arquivo ou do Ctrl+O). Sem `path`, pergunta qual. */
export async function openProject(path?: string): Promise<boolean> {
  const api = window.diretor;
  if (!api) return false;
  if (!(await leaveCurrent('Abrir outro projeto'))) return false;
  const r = await api.openProject(path);
  if (!r) return false;
  if ('error' in r) {
    showToast(r.error, true);
    return false;
  }
  try {
    const opened = parseProject(r.json);
    if (savedNeedsMaps(r.path)) await loadGeo();
    if (chatRooms.hasOld() && !state.loaded) await refresh();
    enterChat(r.path);
    session.load(opened, r.path);
    // Projeto de antes: o que estava guardado nos grupos e nunca apareceu continua desligado, e a pessoa fica sabendo.
    const kept = opened.clips.filter((c) => c.kind === 'shape' && c.group?.unused).length;
    if (kept) showToast(`${kept === 1 ? 'Um grupo deste projeto tinha' : `${kept} grupos deste projeto tinham`} máscara, sombra ou efeito que nunca apareceram no vídeo. Para o vídeo não mudar, continuam desligados: escolha o grupo e use Ligar ou Apagar.`, false, { ms: 12000 });
    // O rascunho da IA que esperava o Aceitar (antes de reiniciar ou de abrir outro projeto) volta junto.
    restoreSavedProposals();
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), true);
    return false;
  }
  playback.set({ playing: false });
  playback.seek(0);
  enterEditor('editar');
  void refresh();
  return true;
}

/**
 * Abre um projeto da lista a pedido do Claude de fora, com o sim da pessoa. O de agora é gravado antes; se não der para
 * gravar, nada é aberto (sem perguntar: ninguém perde mudança por um pedido da IA).
 */
export async function openSaved(path: string): Promise<{ ok: true } | { error: string }> {
  if (state.open && !(await flush())) return { error: 'Não consegui salvar o projeto que está aberto, então não troquei de projeto.' };
  return (await openProject(path)) ? { ok: true } : { error: 'O arquivo do projeto não abriu.' };
}

/**
 * Cria um projeto na pasta dos projetos sem abrir (create_project): o que está na tela não muda. O arquivo nasce com um
 * nome livre: nunca por cima de outro.
 */
export async function createClosed(spec: { name: string; width: number; height: number; fps: ProjectFps }): Promise<{ path: string } | { error: string }> {
  return saveClosed({ ...createProject(spec.name, spec, spec.fps), startedByAi: true });
}

/** Grava um projeto montado fora da tela, na pasta dos projetos: o que está aberto não muda. */
export async function saveClosed(project: Project): Promise<{ path: string } | { error: string }> {
  const api = window.diretor;
  if (!api) return { error: 'Só funciona no aplicativo.' };
  const r = await enqueue(() => api.projectsSave(project, null));
  await refresh();
  return r;
}

/** Projeto novo (da janela de formatos): o arquivo nasce na hora, em Documentos/Diretor/Projetos, com o FPS travado. */
export async function createNew(format: (typeof PROJECT_FORMATS)[number] | null, fps: ProjectFps, kind?: VideoKind): Promise<boolean> {
  if (!(await leaveCurrent('Criar um projeto novo'))) return false;
  if (!state.loaded) await refresh();
  enterChat(null);
  session.load({ ...createProject(nextProjectName(state.items.map((i) => i.name)), format ?? undefined, fps), ...(kind ? { videoKind: kind } : {}) }, null);
  playback.set({ playing: false });
  playback.seek(0);
  enterEditor('editar');
  await flush();
  void refresh();
  return true;
}

/**
 * Abre `copy` (uma cópia do projeto aberto, já mudada) como um projeto novo na pasta dos projetos: o de agora é
 * gravado antes e continua na lista como estava. A agulha fica onde estava.
 */
export async function openCopy(copy: Project): Promise<boolean> {
  const at = playback.get().time;
  if (!(await leaveCurrent('Fazer a cópia'))) return false;
  enterChat(null);
  session.load(copy, null);
  playback.set({ playing: false });
  playback.seek(at);
  enterEditor(null);
  await flush();
  void refresh();
  return true;
}

/** O botão Projetos do editor: grava, atualiza a miniatura e mostra a lista. */
export async function showProjects(): Promise<void> {
  playback.set({ playing: false });
  (document.activeElement as HTMLElement | null)?.blur?.();
  set({ home: true });
  if (!state.open) return void refresh();
  // A lista aparece na hora; o que faltava gravar e a miniatura nova chegam logo depois.
  void refresh();
  await flush();
  await refresh();
  if (await updateThumb(true)) await refresh();
}

/** De volta ao projeto aberto (o botão Voltar e o Esc da tela Projetos). */
export function backToEditor(): void {
  if (state.open) set({ home: false });
}

export const isCurrent = (card: ProjectCard) => state.open && samePath(card.path, session.filePath);

/** Clique no cartão: abre (ou volta, se é o projeto aberto, com o Ctrl+Z dele intacto). */
export async function openCard(card: ProjectCard): Promise<boolean> {
  if (card.missing) {
    showToast(`O arquivo deste projeto não está mais em ${card.path}. Ele foi movido ou apagado. Use Abrir arquivo para achá-lo, ou tire da lista.`, true, { ms: 7000 });
    return false;
  }
  if (isCurrent(card)) {
    backToEditor();
    return true;
  }
  return openProject(card.path);
}

export async function renameCard(card: ProjectCard, name: string): Promise<boolean> {
  const n = name.trim();
  if (!n || n === card.name) return false;
  if (isCurrent(card)) {
    // O aberto muda pelo editor (vai para o Ctrl+Z) e o salvar sozinho troca o nome do arquivo.
    if (!run([{ op: 'renameProject', name: n }], 'Renomear projeto')) return false;
    await flush();
    await refresh();
    return true;
  }
  const r = await window.diretor!.projectsRename(card.path, n);
  if ('error' in r) return showToast(r.error, true), false;
  chatRooms.moved(card.path, r.path);
  moveSavedProposals(card.path, r.path);
  await refresh();
  return true;
}

export async function duplicateCard(card: ProjectCard): Promise<string | null> {
  if (isCurrent(card)) await flush();
  const r = await window.diretor!.projectsDuplicate(card.path);
  if ('error' in r) return showToast(r.error, true), null;
  await refresh();
  const copy = state.items.find((i) => samePath(i.path, r.path));
  showToast(`Cópia criada: ${copy?.name ?? 'projeto'}.`);
  return r.path;
}

export function revealCard(card: ProjectCard): void {
  if (card.missing) return void showToast('O arquivo deste projeto foi movido ou apagado.', true);
  void window.diretor?.showItem(card.path);
}

/** Tirar da lista: o arquivo continua no computador. O projeto aberto é fechado (sem perder nada). */
export async function removeCard(card: ProjectCard): Promise<boolean> {
  if (isCurrent(card)) {
    if (!(await leaveCurrent('Tirar da lista'))) return false;
    set({ open: false });
    chat.closed();
  }
  const r = await window.diretor!.projectsRemove(card.path);
  if ('error' in r) return showToast(r.error, true), false;
  await refresh();
  showToast('Tirado da lista. O arquivo continua no computador (Abrir arquivo traz de volta).');
  return true;
}

/**
 * Excluir projeto (depois da confirmação na tela): o arquivo vai para a Lixeira. O projeto aberto é gravado
 * e fechado antes, para o salvar sozinho não criar o arquivo de novo (e, se a Lixeira recusar, nada se perde).
 */
export async function deleteCard(card: ProjectCard): Promise<boolean> {
  if (isCurrent(card)) {
    await flush();
    set({ open: false });
    chat.closed();
    clearTimeout(timer);
    timer = undefined;
    await chain;
  }
  let r: { ok: true } | { error: string };
  try {
    r = await window.diretor!.projectsDelete(card.path);
  } catch (e) {
    r = { error: e instanceof Error ? e.message : String(e) };
  }
  if (!('error' in r)) {
    outside.inbox.forgetRoom(chat.deleteFor(card.path).id);
    moveSavedProposals(card.path, null);
  }
  await refresh();
  if ('error' in r) return showToast(r.error, true, { ms: 7000 }), false;
  showToast(`“${card.name}” foi para a Lixeira.`);
  return true;
}

// ---------- editor: Ctrl+S e Salvar uma cópia ----------
/** Ctrl+S: grava agora (o projeto já se salva sozinho; isto só não espera). */
export async function saveNow(): Promise<string | null> {
  if (!state.open) return null;
  const ok = await flush();
  if (!ok) return null;
  showToast('Projeto salvo.');
  return session.filePath;
}

/** Salvar uma cópia em outro lugar (Ctrl+Shift+S): você continua no projeto de agora; a cópia entra na lista. */
export async function saveCopy(path?: string): Promise<string | null> {
  const api = window.diretor;
  if (!api || !state.open) return null;
  const r = await api.saveProject(session.project, path);
  if (!r) return null;
  if ('error' in r) {
    showToast(r.error, true);
    return null;
  }
  const file = r.path.split(/[\\/]/).pop();
  showToast(`Cópia salva: ${file}. Ela aparece na tela Projetos.`);
  void refresh();
  return r.path;
}

export const projects = {
  get: (): ProjectsState => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  isOpen: () => state.open,
  isHome: () => state.home,
};

export function useProjects(): ProjectsState {
  return useSyncExternalStore(projects.subscribe, projects.get);
}

/** Liga o salvar sozinho e lê a lista (uma vez, no App). */
export function initProjects(): () => void {
  const off = session.subscribe(onSessionChange);
  const offKeep = initSavedProposals();
  // O processo principal chama antes de fechar a janela: grava o que falta.
  window.__diretorFlush = () => flush();
  void refresh();
  return () => {
    off();
    offKeep();
    clearTimeout(timer);
  };
}
