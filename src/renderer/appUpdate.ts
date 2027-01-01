// A atualização do Diretor do lado da interface: o estado para o botão "Procurar atualização"
// (tela Projetos e editor) e quando reiniciar sozinho para instalar a versão nova.
// - Pronta na tela Projetos, ou com o projeto aberto e nada mexido: contagem de 5 s e reinicia
//   (o botão "Agora não" segura). Com algo em andamento (exportação, download, IA), espera terminar.
// - No meio de uma edição, o processo principal pergunta; com "Depois", reinicia sozinho quando o Diretor
//   fica um tempo sem uso (nada em andamento) ou quando a pessoa volta para a tela Projetos.
// - Ao abrir depois de atualizar: aviso "Diretor atualizado" e volta ao mesmo projeto, tela e ponto.
// As regras estão em src/shared/update.ts; o download e o reinício, em src/main/updater.ts.

import { useSyncExternalStore } from 'react';
import { OUTSIDE_WORK_MS, type UpdateSpot, type UpdateState, readyDecision } from '../shared/update';
import { autoCaptions } from './autoCaptions';
import { bridgeStats } from './bridgeClient';
import { chat } from './chat';
import { cutouts } from './cutouts';
import { pendingCount } from './downloads';
import { draftRunning } from './draftRender';
import { edgeChecks } from './edgeCheckJob';
import { erases } from './erases';
import { isExporting } from './exporter';
import { exportQueue } from './exportQueue';
import { newProjectModal } from './FormatPicker';
import { type PageId, PAGES, pages } from './pages';
import { phoneStudio } from './phoneStudio';
import { openProject, projects } from './projects';
import { solving } from './solving';
import { playback, session } from './store';
import { tracking } from './tracking';
import { showToast } from './ui';
import { voice } from './voice';

/** Segundos da contagem antes de reiniciar sozinho. */
export const COUNTDOWN_S = 5;

export interface AppUpdateView {
  state: UpdateState;
  /** Contagem para reiniciar sozinho (segundos que faltam). */
  countdown: number | null;
  /** O que segura o reinício sozinho agora (exportando, baixando...). */
  waiting: string | null;
}

let view: AppUpdateView = { state: { phase: 'off' }, countdown: null, waiting: null };
const listeners = new Set<() => void>();
function set(patch: Partial<AppUpdateView>): void {
  view = { ...view, ...patch };
  for (const fn of listeners) fn();
}

let idleMs = 10 * 60_000;
let lastInput = Date.now();
/** "Agora não" para esta versão: não reinicia sozinho por estar livre, só depois de um tempo sem uso. */
let dismissed: string | null = null;
let countTimer: ReturnType<typeof setInterval> | undefined;
let deciding = false;
/** A versão instalada (para o aviso "você já está na versão mais nova"). */
let version: string | null = null;

/** Nada mudou no projeto desde que abriu (desfazer e refazer vazios, sem rascunho da IA aberto). */
function untouched(): boolean {
  return session.past.length === 0 && !session.canRedo && !session.openProposal;
}

/** O que um reinício agora interromperia ou perderia (null: nada). */
export async function busyReason(): Promise<string | null> {
  if (phoneStudio.get().current) return 'Fazendo um pedido do celular';
  if (isExporting() || exportQueue.busy()) return 'Exportando um vídeo';
  if (pendingCount()) return 'Baixando vídeos';
  if (autoCaptions.busy()) return 'Legendando pela fala';
  if (voice.get().phase !== 'idle') return 'Gravando a sua voz';
  if (chat.running('claude') || chat.running('codex')) return 'A IA está respondendo';
  if (cutouts.busy()) return 'Recortando a pessoa';
  if (erases.busy()) return 'Apagando do vídeo';
  if (tracking.running().length || solving.running()) return 'Seguindo um objeto no vídeo';
  if (draftRunning() || edgeChecks.running()) return 'Conferindo o vídeo quadro a quadro';
  // Entre uma chamada e outra ele está pensando ou conferindo: reiniciar aqui perderia o que ele fazia.
  if (projects.isOpen() && Date.now() - bridgeStats.lastDesktopWorkAt < OUTSIDE_WORK_MS) return 'O Claude está trabalhando neste projeto';
  if (projects.isOpen() && session.openProposal) return 'Um rascunho da IA espera você aceitar ou descartar';
  if (playback.get().playing) return 'O vídeo está tocando';
  if (newProjectModal.get()) return 'Escolhendo o formato do projeto novo';
  if (projects.get().saveError) return 'O projeto não conseguiu salvar';
  // Texto escrito e ainda não enviado ou aplicado (a mensagem do chat, um texto sendo editado, um nome novo).
  if ([...document.querySelectorAll<HTMLTextAreaElement>('[data-testid=ai-input]')].some((t) => t.value.trim())) return 'Há uma mensagem escrita no chat';
  // Um menu aberto ou uma confirmação (como Excluir projeto): a pessoa está no meio de uma escolha.
  if (document.querySelector('dialog[open], .ctx-menu')) return 'Um menu ou uma confirmação está aberto';
  const a = document.activeElement;
  if ((a instanceof HTMLTextAreaElement && a.value.trim()) || (a instanceof HTMLInputElement && a.dataset.testid === 'project-rename-input')) return 'Você está escrevendo um texto';
  try {
    return (await window.diretor?.updateBusy()) ?? null;
  } catch {
    return null;
  }
}

function stopCountdown(): void {
  clearInterval(countTimer);
  countTimer = undefined;
  if (view.countdown !== null) set({ countdown: null });
}

function startCountdown(): void {
  if (countTimer || view.state.phase !== 'ready') return;
  set({ countdown: COUNTDOWN_S });
  countTimer = setInterval(() => {
    const left = (view.countdown ?? 1) - 1;
    if (left > 0) return set({ countdown: left });
    stopCountdown();
    void (async () => {
      // Algo começou durante a contagem: espera de novo.
      const why = await busyReason();
      if (why) return set({ waiting: why });
      await installNow();
    })();
  }, 1000);
}

/** "Agora não": segura o reinício sozinho desta versão (fica o botão, e o sem uso). */
export function postpone(): void {
  if (view.state.phase === 'ready') dismissed = view.state.version;
  lastInput = Date.now();
  stopCountdown();
}

/** Reinicia já para instalar (o botão "Reiniciar e atualizar" e o fim da contagem). */
export async function installNow(): Promise<void> {
  stopCountdown();
  try {
    if (!(await window.diretor?.updateInstall())) showToast('A versão nova ainda não está pronta para instalar.', true);
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), true);
  }
}

/** O botão "Procurar atualização". O resultado vira um aviso (veja onState). */
export async function checkNow(): Promise<void> {
  try {
    const s = await window.diretor?.updateCheck();
    if (s && s.phase !== view.state.phase) onState(s);
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), true);
  }
}

/** A versão nova ficou pronta (o processo principal pergunta): reinicia sozinho, espera ou pergunta. */
async function onReady(version: string): Promise<'auto' | 'wait' | 'ask'> {
  const st = view.state;
  const busy = await busyReason();
  const r = readyDecision({
    home: projects.isHome(),
    projectOpen: projects.isOpen(),
    untouched: untouched(),
    busy,
    auto: st.phase === 'ready' && st.version === version ? st.auto : true,
  });
  set({ waiting: r === 'wait' ? busy : null });
  if (r === 'auto') startCountdown();
  return r;
}

/** A cada poucos segundos com a versão pronta: reinicia sozinho se ficou livre ou sem uso. */
async function tick(): Promise<void> {
  const st = view.state;
  if (st.phase !== 'ready' || !st.auto || countTimer || deciding) return;
  deciding = true;
  try {
    const busy = await busyReason();
    if (busy !== view.waiting) set({ waiting: busy });
    if (busy) return;
    const idle = Date.now() - lastInput >= idleMs;
    const free = projects.isHome() || !projects.isOpen() || untouched();
    if (idle || (free && dismissed !== st.version)) startCountdown();
  } finally {
    deciding = false;
  }
}

function onState(next: UpdateState): void {
  const prev = view.state;
  // Estava reiniciando e voltou a "pronta": a pessoa preferiu continuar (algo se perderia). Vale como "Agora não".
  if (prev.phase === 'installing' && next.phase === 'ready') {
    dismissed = next.version;
    lastInput = Date.now();
  }
  if (next.phase !== 'ready') stopCountdown();
  set({ state: next, waiting: next.phase === 'ready' ? view.waiting : null });
  if (next.phase === 'latest' && next.manual && prev.phase === 'checking')
    showToast(`Você já está na versão mais nova do Diretor${version ? ` (${version})` : ''}.`);
  if (next.phase === 'error' && next.manual && prev.phase !== 'error') showToast(next.message, true, { ms: 6000 });
}

/** Onde a pessoa está, para voltar ao mesmo lugar depois de reiniciar. */
function spot(): UpdateSpot {
  const inEditor = projects.isOpen() && !projects.isHome() && !!session.filePath;
  return { project: inEditor ? session.filePath : null, page: inEditor ? pages.get() : null, time: inEditor ? playback.get().time : 0 };
}

/** Liga tudo (uma vez, no App). */
export function initAppUpdate(): () => void {
  const api = window.diretor;
  if (!api) return () => undefined;
  window.__diretorUpdate = { onReady, spot };
  const offState = api.onUpdateState(onState);
  void api.appInfo().then((i) => (version = i.version), () => undefined);
  void api.updateGet().then((s) => view.state.phase === 'off' && onState(s), () => undefined);
  void api.updateStart().then(async (s) => {
    idleMs = s.idleMs;
    if (s.reopen?.project && (await openProject(s.reopen.project))) {
      const page = s.reopen.page;
      if (page && PAGES.some((p) => p.id === page)) pages.set(page as PageId);
      if (s.reopen.time > 0) playback.seek(s.reopen.time);
    }
    if (s.updatedTo) showToast(`Diretor atualizado para a versão ${s.updatedTo}.`, false, { ms: 6000 });
  }, () => undefined);
  // Uso do Diretor: qualquer tecla, clique, rolagem ou o mouse passando pela janela.
  const used = () => (lastInput = Date.now());
  const opts = { capture: true, passive: true };
  const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
  for (const e of events) window.addEventListener(e, used, opts);
  const t = setInterval(() => void tick(), 4000);
  return () => {
    offState();
    clearInterval(t);
    stopCountdown();
    for (const e of events) window.removeEventListener(e, used, opts);
  };
}

export const appUpdate = {
  get: (): AppUpdateView => view,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function useAppUpdate(): AppUpdateView {
  return useSyncExternalStore(appUpdate.subscribe, appUpdate.get);
}
