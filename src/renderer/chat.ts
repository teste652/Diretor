// Conversa com a IA no painel: uma por assistente (Claude e Codex). O texto vai para
// o Claude Code ou o Codex instalados no computador; as edições chegam pelo conector
// do Diretor como rascunho, igual quando a conversa é no Claude Desktop.

import { useSyncExternalStore } from 'react';
import type { AiEvent, AiImage, AiKind } from '../main/assistant';
import { cleanPref, codexOptions, isCodexModelId, type ModelPref } from '../shared/aiModels';
import { contextForDiretor, withContext } from '../core/chatShare';
import { checkReminder } from '../core/aiChecks';
import { aiChecks } from './aiChecks';
import { type ChatRoom, chatRooms, nextEntryId } from './chatRooms';
import { session } from './store';

export type { AiKind };

export interface ChatImage extends AiImage {
  /** data: URL para mostrar a miniatura. */
  url: string;
}

export interface ChatEntry {
  id: number;
  time: number;
  role: 'user' | 'assistant' | 'error' | 'info';
  text: string;
  images?: string[];
  /** O erro parece de conta não conectada: o painel oferece "Entrar na conta". */
  login?: boolean;
  /** O Claude Code não abriu por falta do Git for Windows: o painel oferece "Instalar o Git". */
  git?: boolean;
  /** O Codex pode ser atualizado pelo painel quando um modelo é recusado. */
  updateCodex?: boolean;
  /** Mandada ao Claude de fora (o id na caixa dele): embaixo, a conversa mostra se ele já leu. */
  outside?: number;
}

export interface Convo {
  entries: ChatEntry[];
  sessionId?: string;
  /** Todos os ids que esta conversa já teve: "Nova conversa" apaga cada transcrição do computador. */
  sessionIds?: string[];
  /** Mensagem sendo respondida agora. */
  runId?: string;
  /** Não cobrar a conferência ao terminar: deu erro, a pessoa parou, ou já é a resposta do lembrete. */
  quiet?: boolean;
  /**
   * Até quando o programa já viu o chat: o que a pessoa escreveu ao Claude Desktop depois disso vai junto
   * da próxima mensagem (ele não passa por aqui, e sem isso o Claude do Diretor parecia começar do zero).
   */
  seenAt?: number;
  /** Até quando o Claude de fora já recebeu esta conversa (vai junto do get_user_messages). */
  desktopSeenAt?: number;
  /** Para tentar de novo numa conversa nova se a antiga sumiu do computador. */
  last?: { text: string; images: ChatImage[]; resumed: boolean; entryId?: number };
}

export const AI_LABEL: Record<AiKind, string> = { claude: 'Claude', codex: 'Codex' };
export const AI_APP: Record<AiKind, string> = { claude: 'Claude Code', codex: 'Codex' };

const OWNERS_KEY = 'diretor.chat.donos';
const PREFS_KEY = 'diretor.ia.modelo';

const state: {
  /** Qual conversa está na tela (muda quando a pessoa troca de projeto). */
  room: number;
  /** As do projeto aberto. */
  convos: Record<AiKind, Convo>;
  cli: Record<AiKind, string | null | undefined>;
  platform: string;
  /** Modelo e raciocínio escolhidos no alto do chat (valem a partir da próxima mensagem). */
  prefs: Record<AiKind, ModelPref>;
  /** O modelo que escreveu a última resposta, como o programa informou. */
  seen: Partial<Record<AiKind, string>>;
  /** O modelo que o "Padrão" usou da última vez (para mostrar ao lado de "Padrão da conta"). */
  defaultIs: Partial<Record<AiKind, string>>;
  /** O `model` da configuração do Codex, se houver. */
  codexModel: string | null;
  codexModels: string[] | null;
  version: number;
} = {
  room: chatRooms.current().uid,
  convos: chatRooms.current().convos,
  cli: { claude: undefined, codex: undefined },
  platform: '',
  prefs: { claude: cleanPref('claude', null), codex: cleanPref('codex', null) },
  seen: {},
  defaultIs: {},
  codexModel: null,
  codexModels: null,
  version: 0,
};

/** Escolha de modelo de cada mensagem em andamento (o "Padrão" só se descobre na resposta). */
const runPrefs = new Map<string, ModelPref>();

function savePrefs(): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ prefs: state.prefs, seen: state.seen, defaultIs: state.defaultIs }));
  } catch {
    /* sem armazenamento */
  }
}
try {
  const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
  for (const k of ['claude', 'codex'] as AiKind[]) {
    state.prefs[k] = cleanPref(k, saved?.prefs?.[k]);
    // O catálogo será checado ao conectar. Preserve aqui IDs de modelos que não
    // aparecem na lista de opções usadas pelos executáveis antigos.
    if (k === 'codex' && isCodexModelId(saved?.prefs?.[k]?.model)) state.prefs[k].model = saved.prefs[k].model;
    if (typeof saved?.seen?.[k] === 'string') state.seen[k] = saved.seen[k];
    if (typeof saved?.defaultIs?.[k] === 'string') state.defaultIs[k] = saved.defaultIs[k];
  }
} catch {
  /* começa no padrão */
}

/** Quem fez cada proposta pelo chat do painel (guardado: o rascunho também volta depois de reiniciar). */
const owners = new Map<string, AiKind>();
const MAX_OWNERS = 60;
const listeners = new Set<() => void>();
function changed(room?: ChatRoom): void {
  state.version++;
  save(room);
  for (const fn of listeners) fn();
}

// A conversa continua quando o Diretor abre de novo (cada projeto com a sua: src/renderer/chatRooms.ts).
function save(room = chatRooms.current()): void {
  chatRooms.save(room);
  try {
    localStorage.setItem(OWNERS_KEY, JSON.stringify([...owners].slice(-MAX_OWNERS)));
  } catch {
    /* sem armazenamento */
  }
}
try {
  // 'diretor.chat': onde ficavam antes de cada projeto ter a sua conversa.
  const saved = JSON.parse(localStorage.getItem(OWNERS_KEY) ?? 'null') ?? JSON.parse(localStorage.getItem('diretor.chat') ?? 'null')?.owners;
  if (Array.isArray(saved)) for (const o of saved) if (Array.isArray(o) && typeof o[0] === 'string' && (o[1] === 'claude' || o[1] === 'codex')) owners.set(o[0], o[1]);
} catch {
  /* começa vazio */
}

function push(kind: AiKind, e: Omit<ChatEntry, 'id' | 'time'>, convo = state.convos[kind]): number {
  const id = nextEntryId();
  convo.entries.push({ ...e, id, time: Date.now() });
  const list = convo.entries;
  if (list.length > 400) list.splice(0, list.length - 400);
  return id;
}

/** A conversa antiga não existe mais (outro computador, apagada): começa outra, que recebe a conversa do chat até ali. */
const LOST_SESSION = /no conversation found|no rollout found|session.*not found|não encontr/i;

/** As mensagens sendo respondidas, com a conversa de cada uma: a resposta vai para o projeto que pediu, mesmo com outro na tela. */
const runs = new Map<string, { kind: AiKind; room: ChatRoom; convo: Convo; stopping?: boolean }>();

function onEvent(id: string, ev: AiEvent): void {
  const run = runs.get(id);
  if (!run) return;
  const { kind, room, convo: c } = run;
  if (ev.type === 'done') runs.delete(id);
  // A conversa foi apagada ("Nova conversa") no meio da resposta.
  if (c.runId !== id || room.convos[kind] !== c) return;
  const here = room === chatRooms.current();
  switch (ev.type) {
    case 'session':
      c.sessionId = ev.id;
      if (!c.sessionIds?.includes(ev.id)) c.sessionIds = [...(c.sessionIds ?? []), ev.id];
      break;
    case 'model': {
      // Chega a cada resposta: só redesenha quando muda alguma coisa.
      const isDefault = runPrefs.get(id)?.model === 'default';
      if (state.seen[kind] === ev.id && (!isDefault || state.defaultIs[kind] === ev.id)) return;
      state.seen[kind] = ev.id;
      if (isDefault) state.defaultIs[kind] = ev.id;
      savePrefs();
      break;
    }
    case 'text':
      push(kind, { role: 'assistant', text: ev.text.trim() }, c);
      break;
    case 'tool':
      return;
    case 'error':
      if (here && c.last?.resumed && LOST_SESSION.test(ev.message)) {
        c.sessionId = undefined;
        c.last.resumed = false;
        c.runId = undefined;
        runs.delete(id);
        runPrefs.delete(id);
        const { text, images, entryId } = c.last;
        void start(kind, text, images, false, entryId);
        return;
      }
      c.quiet = true;
      push(kind, { role: 'error', text: ev.message, login: ev.login, git: ev.fix === 'git', updateCodex: ev.fix === 'update_codex' }, c);
      break;
    case 'done':
      c.runId = undefined;
      runPrefs.delete(id);
      if (here) remindChecks(kind);
      break;
  }
  changed(room);
}

/**
 * A IA terminou sem conferir o que devia: o chat pede uma vez, sozinho. Não depois de um erro, do botão parar ou do
 * próprio lembrete (uma cobrança por pedido, para não gastar à toa).
 */
function remindChecks(kind: AiKind): void {
  const c = state.convos[kind];
  const ledger = aiChecks.of(kind);
  const due = c.quiet ? [] : ledger.due(session.view);
  ledger.drop();
  if (!due.length) return;
  const text = checkReminder(due);
  const entryId = push(kind, { role: 'info', text: 'Conferindo o resultado quadro a quadro antes de entregar.' });
  c.quiet = true;
  void start(kind, text, [], true, entryId);
}

let wired = false;
function wire(): void {
  if (wired || !window.diretor) return;
  wired = true;
  window.diretor.onAiEvent(({ id, ev }) => onEvent(id, ev));
}

/** Outro projeto na tela: a conversa dele. A IA só mexe no projeto aberto, então a resposta em andamento no outro para. */
chatRooms.onSwitch((from, to) => {
  let stopped = false;
  for (const kind of ['claude', 'codex'] as AiKind[]) if (stopRun(from, kind)) stopped = true;
  if (stopped) chatRooms.save(from);
  aiChecks.reset();
  from.activity = session.activity;
  session.activity = to.activity;
  state.room = to.uid;
  state.convos = to.convos;
  changed();
});

function stopRun(room: ChatRoom, kind: AiKind): boolean {
  const c = room.convos[kind];
  const run = c.runId ? runs.get(c.runId) : undefined;
  if (!c.runId || !run || run.stopping) return false;
  run.stopping = true;
  c.quiet = true;
  push(kind, { role: 'info', text: 'Parei aqui porque este projeto foi fechado. Para continuar, é só pedir.' }, c);
  void window.diretor?.aiStop(c.runId);
  return true;
}

export const chat = {
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  running: (kind: AiKind) => !!state.convos[kind].runId,
  /** A IA de outro projeto ainda está parando: o que ela pedir agora não vale para o projeto na tela. */
  leftover: (kind: AiKind): boolean => [...runs.values()].some((r) => r.kind === kind && r.room !== chatRooms.current()),
  /** O projeto fechou sem abrir outro (excluído ou tirado da lista). */
  closed(): void {
    const room = chatRooms.current();
    for (const kind of ['claude', 'codex'] as AiKind[]) stopRun(room, kind);
    changed();
  },
  /** O projeto foi excluído: a conversa dele é apagada de verdade, também do computador. */
  deleteFor(path: string): ChatRoom {
    const room = chatRooms.drop(path);
    for (const kind of ['claude', 'codex'] as AiKind[]) forgetSessions(kind, room.convos[kind]);
    return room;
  },
  /** Quem fez a proposta pelo chat do painel (undefined: Claude Desktop ou outra conversa). */
  ownerOf: (proposalId: string): AiKind | undefined => owners.get(proposalId),
  markProposal(proposalId: string, kind: AiKind): void {
    if (owners.get(proposalId) === kind) return;
    owners.delete(proposalId);
    owners.set(proposalId, kind);
    while (owners.size > MAX_OWNERS) owners.delete(owners.keys().next().value!);
    changed();
  },
  async refresh(): Promise<void> {
    wire();
    if (!window.diretor) return;
    try {
      const st = await window.diretor.aiStatus();
      state.cli = { claude: st.claude, codex: st.codex };
      state.platform = st.platform;
      state.codexModel = typeof st.codexModel === 'string' ? st.codexModel : null;
      state.codexModels = st.codexModels ?? null;
      const selected = state.prefs.codex.model;
      if (state.codexModels && selected !== 'default' && !state.codexModels.includes(selected)) {
        state.prefs.codex.model = 'default';
        savePrefs();
        push('codex', { role: 'info', text: `O modelo ${selected} não está disponível nesta conta. O chat passou a usar o padrão do Codex.` });
      }
    } catch {
      state.cli = { claude: null, codex: null };
    }
    changed();
  },
  /** `shown`: o que aparece na conversa no lugar do texto inteiro (ex.: o roteiro aprovado vira uma linha). */
  async send(kind: AiKind, text: string, images: ChatImage[] = [], shown?: string): Promise<boolean> {
    const t = text.trim();
    if ((!t && !images.length) || state.convos[kind].runId) return false;
    const entryId = push(kind, { role: 'user', text: shown?.trim() || t, images: images.map((i) => i.url) });
    state.convos[kind].quiet = false;
    aiChecks.of(kind).begin();
    return start(kind, t, images, true, entryId);
  },
  stop(kind: AiKind): void {
    const id = state.convos[kind].runId;
    state.convos[kind].quiet = true;
    if (id) void window.diretor?.aiStop(id);
  },
  /** Nova conversa: a antiga é apagada de verdade, também do computador (o projeto continua o mesmo). */
  reset(kind: AiKind): void {
    chat.stop(kind);
    forgetSessions(kind, state.convos[kind]);
    state.convos[kind] = { entries: [] };
    changed();
  },
  info(kind: AiKind, text: string): void {
    push(kind, { role: 'info', text });
    changed();
  },
  /** O que a pessoa mandou ao Claude de fora: aparece na conversa como a fala dela (sem chamar o Claude daqui). */
  outsideMessage(kind: AiKind, text: string, outsideId: number): void {
    push(kind, { role: 'user', text, outside: outsideId });
    changed();
  },
  /** O Claude de fora recebeu a conversa até `t`. */
  desktopSaw(convo: Convo, t: number): void {
    convo.desktopSeenAt = Math.max(t, convo.desktopSeenAt ?? 0);
    save();
  },
  /** Outra tela perguntou no "Padrão" e o programa disse qual modelo ele é. */
  defaultSeen(kind: AiKind, id: string): void {
    if (state.defaultIs[kind] === id) return;
    state.defaultIs[kind] = id;
    savePrefs();
    changed();
  },
  /** Troca o modelo ou o raciocínio. Vale a partir da próxima mensagem (a que está em andamento continua como começou). */
  setPref(kind: AiKind, patch: Partial<ModelPref>): void {
    state.prefs[kind] = cleanPref(kind, { ...state.prefs[kind], ...patch }, kind === 'codex' ? codexOptions(state.codexModels) : undefined);
    savePrefs();
    changed();
  },
};

function forgetSessions(kind: AiKind, c: Convo): void {
  const ids = [...new Set([...(c.sessionIds ?? []), ...(c.sessionId ? [c.sessionId] : [])])];
  if (ids.length) void window.diretor?.aiForget({ kind, sessionIds: ids });
}

/**
 * O que o programa recebe: a mensagem e, antes dela, a parte da conversa que não passou por ele (o que a pessoa
 * escreveu ao Claude Desktop, ou a conversa toda quando a dele começa agora). `entryId`: a mensagem na conversa.
 */
function messageFor(kind: AiKind, text: string, resumed: boolean, entryId?: number): string {
  const c = state.convos[kind];
  const prior = entryId === undefined ? c.entries : c.entries.filter((e) => e.id < entryId);
  return withContext(contextForDiretor(prior, { fresh: !resumed, since: c.seenAt ?? 0 }), text);
}

async function start(kind: AiKind, text: string, images: ChatImage[], firstTry: boolean, entryId?: number): Promise<boolean> {
  wire();
  const api = window.diretor;
  const room = chatRooms.current();
  const c = state.convos[kind];
  if (!api) {
    push(kind, { role: 'error', text: 'O chat só funciona no aplicativo Diretor.' });
    changed();
    return false;
  }
  const id = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const pref = { ...state.prefs[kind] };
  const resumed = firstTry && !!c.sessionId;
  const message = messageFor(kind, text, resumed, entryId);
  const seenBefore = c.seenAt;
  c.runId = id;
  runs.set(id, { kind, room, convo: c });
  c.last = { text, images, resumed, entryId };
  c.seenAt = Date.now();
  runPrefs.set(id, pref);
  changed();
  try {
    const r = await api.aiSend({
      id,
      kind,
      text: message,
      sessionId: c.sessionId,
      images: images.map(({ mime, data }) => ({ mime, data })),
      model: pref.model,
      effort: pref.effort,
    });
    if (r.error) {
      if (c.runId === id) c.runId = undefined;
      runs.delete(id);
      c.seenAt = seenBefore;
      runPrefs.delete(id);
      if (r.error === 'not_found') {
        state.cli[kind] = null;
        push(kind, { role: 'error', text: `Não encontrei o ${AI_APP[kind]} neste computador. Use o botão Instalar acima.` }, c);
      } else push(kind, { role: 'error', text: r.error }, c);
      changed(room);
      return false;
    }
    if (r.path && state.cli[kind] !== r.path) {
      state.cli[kind] = r.path;
      changed();
    }
    return true;
  } catch (e) {
    if (c.runId === id) c.runId = undefined;
    runs.delete(id);
    c.seenAt = seenBefore;
    runPrefs.delete(id);
    push(kind, { role: 'error', text: `Não consegui enviar: ${(e as Error).message}` }, c);
    changed(room);
    return false;
  }
}

export function useChat() {
  useSyncExternalStore(chat.subscribe, () => state.version);
  return state;
}

/** Imagem colada, arrastada ou escolhida: fica com no máximo 1600 px no lado maior (a IA não precisa de mais). */
export async function readImage(file: Blob): Promise<ChatImage | null> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return null;
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  const img = new Image();
  const ok = await new Promise<boolean>((resolve) => {
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = url;
  });
  // Arquivo quebrado ou de outro formato com nome de imagem: recusa aqui, não na IA.
  if (!ok || !img.naturalWidth) return null;
  const MAX = 1600;
  const big = Math.max(img.naturalWidth, img.naturalHeight) > MAX || file.size > 3_500_000;
  if (!big) return { mime: file.type, data: url.slice(url.indexOf(',') + 1), url };
  const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  // JPEG não tem transparência (o fundo ficaria preto): PNG, WEBP e GIF viram WEBP, que tem.
  const mime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
  const out = canvas.toDataURL(mime, 0.88);
  return { mime, data: out.slice(out.indexOf(',') + 1), url: out };
}
