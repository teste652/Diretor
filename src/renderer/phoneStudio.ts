// Faz os pedidos do celular, um de cada vez: guarda uma versão do projeto, abre ele, entrega o pedido à IA do Diretor,
// espera ela terminar, gera o vídeo leve e manda para a caixa. A fila e o envio moram em src/main/phone.ts.
import { useSyncExternalStore } from 'react';
import { volumeMode } from '../core/export';
import { presetFor } from '../core/exportSettings';
import { projectDuration, parseProject, type Project } from '../core/model';
import { isHiccup, isLimit, lightVideo, phoneLabel, phoneMessage, phoneShown, phoneTagName, readAnswers } from '../core/phoneAsk';
import type { PhoneInfo, PhoneTask } from '../main/phone';
import { PHONE_SIDE, type PhoneAnswer } from '../shared/phone';
import { activity } from './activity';
import { autonomy } from './autonomy';
import { bridgeStats } from './bridgeClient';
import { chat } from './chat';
import { draftRunning } from './draftRender';
import { type ExportOutput, isExporting } from './exporter';
import { outputFor } from './ExportPage';
import { exportQueue } from './exportQueue';
import { flush, openSaved, projects, refresh, samePath } from './projects';
import { coverAt, coverIdeas, type MadeCover } from './phoneCover';
import { playback, session } from './store';
import { voice } from './voice';

export interface PhoneView {
  info: PhoneInfo | null;
  /** O pedido sendo feito agora. */
  current: PhoneTask | null;
  /** Por que o próximo ainda não começou. */
  waiting: string | null;
  stopping: boolean;
}

let view: PhoneView = { info: null, current: null, waiting: null, stopping: false };
const listeners = new Set<() => void>();
function set(patch: Partial<PhoneView>): void {
  view = { ...view, ...patch };
  for (const fn of listeners) fn();
}

/** Parado há este tanto, o Diretor pode trocar de projeto (ou, no mesmo projeto, começar). */
export const phoneTimes = { otherProject: 120_000, sameProject: 20_000, cover: 4_000, outside: 3 * 60_000, retryLimit: 20 * 60_000, retryHiccup: 60_000, giveUp: 60 * 60_000 };

/** Parado no meio: pela pessoa, porque o projeto na tela mudou, ou porque o pedido saiu da fila. */
class Stopped extends Error {
  constructor(readonly why: 'person' | 'switched') {
    super(why);
  }
}
class Limit extends Error {}
class Hiccup extends Error {}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const api = () => window.diretor!;
/** A resposta de uma chamada do processo principal, ou o erro dela. */
async function ok<T>(p: Promise<T | { error: string }>): Promise<T> {
  const r = await p;
  if (r && typeof r === 'object' && 'error' in r) throw new Error((r as { error: string }).error);
  return r as T;
}

/** A pessoa clicou em "Fazer agora" (o id), ou pediu para parar. */
let forced: string | null = null;
let stopAsked = false;
let busy = false;

/** O que impede de começar agora (null: nada). */
async function blocked(t: PhoneTask): Promise<string | null> {
  if (isExporting() || exportQueue.busy()) return 'Espera a exportação terminar';
  if (chat.running('claude') || chat.running('codex')) return 'Espera a IA terminar o que está fazendo';
  if (draftRunning()) return 'Espera a conferência do vídeo terminar';
  if (voice.get().phase !== 'idle') return 'Espera a gravação da sua voz';
  if ((await api().updateBusy().catch(() => null)) === 'Gravando a tela') return 'Espera a gravação da tela';
  if (forced === t.job.id) return null;
  // A capa leva segundos e não mexe no projeto aberto: basta a pessoa não estar no meio de um movimento.
  if (t.job.kind === 'cover' || t.job.kind === 'covers') return activity.idleFor(phoneTimes.cover) ? null : 'Começa quando você parar de mexer no Diretor';
  if (!free(t)) return outsideOrIdle(t);
  return activity.idleFor(phoneTimes.sameProject) ? null : 'Começa quando você parar de mexer no Diretor';
}

/** Os que não mexem no projeto: andam mesmo com o "Editar sozinho" desligado. */
const free = (t: PhoneTask): boolean => t.job.kind === 'video' || PHONE_SIDE.includes(t.job.kind);

function outsideOrIdle(t: PhoneTask): string | null {
  if (Date.now() - bridgeStats.lastDesktopWorkAt < phoneTimes.outside) return 'O Claude de fora está trabalhando aqui';
  const same = projects.isOpen() && samePath(pathOf(t), session.filePath);
  if (!activity.idleFor(same || !projects.isOpen() ? phoneTimes.sameProject : phoneTimes.otherProject)) return 'Começa quando você parar de mexer no Diretor';
  return null;
}

/** O caminho de agora (o arquivo muda de nome junto com o projeto). */
const pathOf = (t: PhoneTask): string => projects.get().items.find((i) => i.id === t.job.project)?.path ?? t.path;

async function tick(): Promise<void> {
  if (busy || !view.info?.connected) return;
  const now = Date.now();
  const ready = view.info.tasks.filter((t) => (!t.job.retryAt || t.job.retryAt <= now) && (view.info!.alone || free(t)));
  // A capa e o vídeo para baixar passam na frente de uma edição que ainda espera.
  const task = (forced && view.info.tasks.find((t) => t.job.id === forced)) || ready.find((t) => PHONE_SIDE.includes(t.job.kind)) || ready[0];
  if (!task) {
    if (view.waiting) set({ waiting: null });
    return;
  }
  busy = true;
  try {
    const why = await blocked(task);
    if (why !== view.waiting) set({ waiting: why });
    if (why) return;
    forced = null;
    stopAsked = false;
    set({ current: task, stopping: false });
    if (PHONE_SIDE.includes(task.job.kind)) return await runSide(task);
    autonomy.working = true;
    session.applyDirect = true;
    await run(task);
  } finally {
    autonomy.working = false;
    session.applyDirect = false;
    busy = false;
    set({ current: null, stopping: false });
  }
}

async function run(t: PhoneTask): Promise<void> {
  const id = t.job.id;
  const project = t.job.project;
  const kind = t.request.kind;
  const step = (patch: Parameters<ReturnType<typeof api>['phoneStep']>[1]) => api().phoneStep(id, patch);
  /** O projeto que este pedido abriu: outro na tela quer dizer que a pessoa trocou. */
  let loads = -1;
  const here = () => {
    if (stopAsked) throw new Stopped('person');
    if (loads >= 0 && (session.loads !== loads || !projects.isOpen())) throw new Stopped('switched');
  };
  const isHere = () => projects.isOpen() && samePath(pathOf(t), session.filePath);
  const stored = async (n: number): Promise<Project> => {
    const raw = await ok(api().phoneVersion(project, n));
    if (!raw) throw new Error(`A versão ${n} não está mais guardada.`);
    return parseProject(raw);
  };
  /** Volta o projeto aberto para uma versão guardada (o nome e a thumb de agora ficam). */
  const load = async (n: number) => {
    const { cover: _old, ...old } = await stored(n);
    const now = session.project;
    await flush();
    const file = session.filePath!;
    session.load({ ...old, name: now.name, ...(now.cover ? { cover: now.cover } : {}) }, file);
    loads = session.loads;
    playback.seek(0);
    const saved = await ok(api().projectsSave(session.project, file));
    session.markSaved(saved.path);
    await ok(api().phoneCurrent(project, n));
  };
  /** Guarda o projeto como está agora. */
  const keep = async (label: string, refresh = true): Promise<number> => {
    if (isHere() && !(await flush())) throw new Error('Não consegui salvar o projeto no notebook.');
    return (await ok(api().phoneKeep(project, isHere() ? session.project : await ok(api().phoneVersion(project, 0)), label, refresh))).n;
  };

  let base = t.job.from;
  let version = t.job.version;
  try {
    await step({ step: 'opening' });
    await refresh();
    if (!version) {
      // Só gerar o vídeo não precisa abrir o projeto.
      if (kind !== 'video') {
        if (!isHere()) {
          const r = await openSaved(pathOf(t));
          if ('error' in r) throw new Error(r.error);
        }
        loads = session.loads;
        playback.set({ playing: false });
        here();
      }
      // Ficou pela metade (o notebook desligou no meio): começa de novo, de antes do pedido. O de agora fica guardado,
      // sem tocar na cópia de antes: o projeto ainda pode ter as etiquetas do pedido.
      const half = kind === 'edit' ? base : undefined;
      const now = await keep('Como estava no notebook', !half);
      if (half) await load(half);
      const start = (base = half || now);
      await step({ from: start });
      let said: { answers?: PhoneAnswer[]; note?: string } = {};
      if (kind === 'edit') {
        await step({ step: 'editing' });
        said = await edit(t, start, here);
        version = await keep(phoneLabel(t.request));
      } else if (kind === 'restore') {
        await load(t.request.version!);
        version = t.request.version!;
      } else version = base;
      // Daqui em diante a edição está salva: um erro no vídeo não desfaz nada.
      await step({ version, ...said });
    }
    if (!(await ok(api().phoneHasVideo(project, version)))) {
      await step({ step: 'rendering', percent: 0 });
      const copy = await stored(version);
      await render(copy, await lightOutput(copy), (percent) => void step({ step: 'rendering', percent }));
      await step({ step: 'sending' });
      await ok(api().phoneSend(project, version));
    }
    await step({ step: 'done' });
  } catch (e) {
    // A edição parou no meio: o projeto volta a ser o de antes do pedido.
    const undo = kind === 'edit' && !version && !!base;
    const clean = undo && loads >= 0 && session.loads === loads && (await load(base!).then(() => true, () => false));
    // Já voltou: a próxima tentativa parte do projeto como ele estiver, com o que a pessoa fizer enquanto o pedido espera.
    const from = clean ? { from: 0 } : {};
    if (e instanceof Limit) await step({ step: 'limit', retryAt: Date.now() + phoneTimes.retryLimit, ...from });
    else if (e instanceof Hiccup || (e instanceof Stopped && e.why === 'switched')) await step({ step: 'waiting', retryAt: Date.now() + phoneTimes.retryHiccup, ...from });
    else {
      const why = e instanceof Stopped ? 'O pedido foi parado no notebook.' : e instanceof Error ? e.message : String(e);
      await step({ step: 'failed', note: undo ? `${why} Nada mudou no projeto.` : why });
    }
  }
}

/** Capas e o vídeo em alta qualidade: saem de uma cópia do projeto, e o que está aberto no Diretor não muda. */
async function runSide(t: PhoneTask): Promise<void> {
  const { id, project: where, kind } = t.job;
  const r = t.request;
  const step = (patch: Parameters<ReturnType<typeof api>['phoneStep']>[1]) => api().phoneStep(id, patch);
  const ctrl = new AbortController();
  // Parar na tela, ou o pedido tirado da fila: o que estiver andando para.
  const watch = setInterval(() => (stopAsked || !view.info?.tasks.some((x) => x.job.id === id)) && ctrl.abort(), 300);
  try {
    await step({ step: 'rendering', percent: 0 });
    // A versão que a pessoa estava vendo; se a cópia dela já saiu, o projeto de agora.
    const old = r.version ? await ok(api().phoneVersion(where, r.version)) : null;
    const project = parseProject(old ?? (await ok(api().phoneVersion(where, 0))));
    if (kind === 'final') {
      const output = await outputFor(project, { ...exportQueue.prefs(), preset: presetFor(project), width: 0, height: 0, content: 'both', draft: false });
      await render(project, output, (percent) => void step({ step: 'rendering', percent }));
      await step({ step: 'sending' });
      await ok(api().phoneFinal(id, old ? r.version! : 0));
      await step({ step: 'done' });
      return;
    }
    let made: MadeCover[];
    let note: string | undefined;
    if (kind === 'cover') made = [await coverAt(project, id, Math.min(r.time ?? 0, Math.max(0, projectDuration(project) - 1 / project.settings.fps)), !!r.captions)];
    else
      ({ made, note } = await coverIdeas(project, id, r.general ?? '', ctrl.signal, {
        part: (n) => void step({ step: 'rendering', percent: Math.round(n * 100) }),
        asking: () => void step({ step: 'editing' }),
      }));
    ctrl.signal.throwIfAborted();
    await step({ step: 'sending' });
    await ok(api().phoneCovers(where, made));
    await step({ step: 'done', ...(note ? { note } : {}) });
  } catch (e) {
    const stopped = ctrl.signal.aborted || e instanceof Stopped;
    await step({ step: 'failed', note: stopped ? 'O pedido foi parado no notebook.' : e instanceof Error ? e.message : String(e) });
  } finally {
    clearInterval(watch);
  }
}

const tries = new Map<string, number>();

/** Entrega o pedido à IA do Diretor e espera ela terminar. */
async function edit(t: PhoneTask, version: number, here: () => void): Promise<{ answers?: PhoneAnswer[]; note?: string }> {
  const r = t.request;
  const end = projectDuration(session.project);
  const before = new Set((session.project.tags ?? []).map((x) => x.id));
  const marks = (r.marks ?? []).filter((m) => m.at <= end + 0.5);
  if (marks.length) session.dispatch(marks.map((m) => ({ op: 'addTag' as const, tag: { at: Math.min(m.at, end), name: phoneTagName(m.n) } })), 'Marcações do celular');
  const mine = (session.project.tags ?? []).filter((x) => !before.has(x.id)).map((x) => x.id);
  const first = chat.get().convos.claude.entries.at(-1)?.id ?? 0;
  const news = () => chat.get().convos.claude.entries.filter((e) => e.id > first);
  // O modo econômico pediria licença para a IA ver mais do projeto: aqui não há quem responda.
  const offGrant = session.subscribe(() => {
    if (session.contextRequest?.status === 'pending') queueMicrotask(() => session.contextRequest?.status === 'pending' && session.answerContextRequest(true));
  });
  try {
    await chat.send('claude', phoneMessage(r, version), [], phoneShown(r));
    const until = Date.now() + phoneTimes.giveUp;
    for (let quiet = 0; quiet < 2; ) {
      await wait(400);
      here();
      // Entre a resposta e a conferência que o chat cobra sozinho não há pausa; duas leituras seguidas confirmam o fim.
      quiet = chat.running('claude') || draftRunning() ? 0 : quiet + 1;
      if (Date.now() > until) throw new Error('A IA passou de uma hora neste pedido e foi parada.');
    }
  } catch (e) {
    chat.stop('claude');
    for (let i = 0; i < 25 && chat.running('claude'); i++) await wait(200);
    throw e;
  } finally {
    offGrant();
    const still = new Set((session.project.tags ?? []).map((x) => x.id));
    const ops = mine.filter((x) => still.has(x)).map((tagId) => ({ op: 'removeTag' as const, tagId }));
    if (ops.length) session.dispatch(ops, 'Marcações do celular');
  }
  const error = news().filter((e) => e.role === 'error').at(-1);
  if (error) {
    if (isLimit(error.text)) throw new Limit();
    const n = (tries.get(t.job.id) ?? 0) + 1;
    tries.set(t.job.id, n);
    if (isHiccup(error.text) && n < 3) throw new Hiccup();
    throw new Error(error.login ? 'O Claude do Diretor está sem conta: entre nela no notebook.' : error.text.slice(0, 400));
  }
  tries.delete(t.job.id);
  const said = news().filter((e) => e.role === 'assistant').map((e) => e.text);
  const answers = readAnswers(said.join('\n'), r);
  return answers.length ? { answers } : { note: said.at(-1)?.slice(0, 1200) };
}

async function lightOutput(p: Project): Promise<ExportOutput> {
  const light = lightVideo(p.settings, projectDuration(p));
  if (!light) throw new Error('O vídeo é longo demais para o celular (passa de 40 minutos).');
  const quickSync = exportQueue.prefs().quickSync && (await api().exportEncoders().then((r) => r.qsv, () => false));
  return { ...light, quickSync, volume: volumeMode(exportQueue.prefs().volume) ?? 'redes', content: 'both', draft: true };
}

/** O vídeo desta cópia do projeto, para o celular. */
async function render(p: Project, output: ExportOutput, onPercent: (n: number) => void): Promise<void> {
  if (!p.clips.length || projectDuration(p) <= 0) throw new Error('O projeto está vazio: não há vídeo para gerar.');
  const it = exportQueue.add({
    label: `${p.name} · para o celular`,
    outPath: await api().phoneTemp(),
    project: p,
    output,
    estimate: { seconds: 0, bytes: 0 },
    by: null,
    quiet: true,
  });
  let told = 0;
  try {
    for (;;) {
      await wait(300);
      const now = exportQueue.items().find((x) => x.id === it.id);
      if (!now || now.state === 'cancelled') throw new Stopped('person');
      if (now.state === 'failed') throw new Error(`O vídeo não saiu: ${now.result?.error ?? 'erro desconhecido'}`);
      if (now.state === 'done') return;
      if (stopAsked) throw new Stopped('person');
      const percent = now.phase === 'frames' ? Math.floor((now.frame / Math.max(1, now.total)) * 100) : 0;
      if (percent >= told + 5) onPercent((told = percent));
    }
  } catch (e) {
    exportQueue.cancel(it.id);
    throw e;
  } finally {
    exportQueue.remove(it.id);
  }
}

export const phoneStudio = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: (): PhoneView => view,
  free,
  take(info: PhoneInfo | null | undefined): void {
    if (!info || 'error' in info) return;
    autonomy.alone = info.connected && info.alone;
    set({ info });
  },
  /** "Fazer agora": não espera a pessoa parar de mexer (e vale mesmo com o "Editar sozinho" desligado). */
  now(id: string): void {
    forced = id;
    void tick();
  },
  stop(): void {
    stopAsked = true;
    set({ stopping: true });
  },
};

export function usePhone(): PhoneView {
  return useSyncExternalStore(phoneStudio.subscribe, phoneStudio.get);
}

/** Liga a fila (uma vez, no App). */
export function initPhone(): () => void {
  if (!window.diretor?.phoneInfo) return () => undefined;
  void window.diretor.phoneInfo().then(phoneStudio.take, () => undefined);
  const off = window.diretor.onPhone((i) => {
    phoneStudio.take(i);
    void tick();
  });
  const timer = setInterval(() => void tick(), 2000);
  return () => {
    off();
    clearInterval(timer);
  };
}
