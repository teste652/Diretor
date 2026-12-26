// Um chat para cada projeto: a conversa com a IA (Claude e Codex), o roteiro em quadros com os prints e o que o editor
// contou no chat ficam no projeto em que aconteceram. Trocar de projeto troca a conversa; excluir o projeto apaga a dele.
// Cada projeto tem o seu registro no armazenamento do app, pelo caminho do arquivo (como os rascunhos guardados).

import type { ActivityEntry } from '../core/session';
import { pathKey } from '../core/projectList';
import type { Storyboard } from '../core/storyboard';
import type { AiKind } from '../main/assistant';
import type { ChatEntry, Convo } from './chat';

export type BoardOwner = 'claude' | 'codex' | 'desktop';
/** Os prints dos roteiros: id do roteiro → id do trecho → imagem. */
export type BoardShots = Record<string, Record<string, string>>;

export interface ChatRoom {
  /** Não muda enquanto o Diretor está aberto (o caminho muda ao renomear): a interface sabe quando trocou de conversa. */
  uid: number;
  /** Guardado: as mensagens na caixa do Claude de fora sabem de que conversa saíram. */
  id: string;
  /** null: o projeto ainda não tem arquivo (a conversa é gravada assim que ele tiver). */
  key: string | null;
  convos: Record<AiKind, Convo>;
  boards: Partial<Record<BoardOwner, Storyboard>>;
  shots: BoardShots;
  /** O que o editor contou no chat. Só na memória. */
  activity: ActivityEntry[];
  /** O que estava na caixa do chat, ainda não enviado (texto, imagens, resumo). Só na memória. */
  panel: Record<string, unknown>;
}

const KINDS: AiKind[] = ['claude', 'codex'];
const ROOM = 'diretor.chat.projeto:';
const SHOTS = 'diretor.chat.prints:';
/** Até dezembro de 2026 havia uma conversa só para todos os projetos: ela vai para um deles (veja `adoptOld`). */
const OLD = { chat: 'diretor.chat', boards: 'diretor.chat.roteiros', shots: 'diretor.chat.roteiros.prints' };
const MAX_SAVED = 120;
/** Sem espaço no armazenamento, as conversas dos outros projetos encolhem para as últimas mensagens. */
const SHORT = 30;

let uids = 0;
let entryIds = 0;
export const nextEntryId = (): number => ++entryIds;

const blank = (key: string | null): ChatRoom => ({
  uid: ++uids,
  id: `chat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
  key,
  convos: { claude: { entries: [] }, codex: { entries: [] } },
  boards: {},
  shots: {},
  activity: [],
  panel: {},
});

function readJson(key: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
function forget(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* sem armazenamento */
  }
}
function keysOf(prefix: string): string[] {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(prefix));
  } catch {
    return [];
  }
}

function readConvo(v: unknown): Convo {
  const c = v as Partial<Convo> | null | undefined;
  if (!c || !Array.isArray(c.entries)) return { entries: [] };
  return {
    sessionId: typeof c.sessionId === 'string' ? c.sessionId : undefined,
    sessionIds: Array.isArray(c.sessionIds) ? c.sessionIds.filter((s) => typeof s === 'string') : undefined,
    seenAt: typeof c.seenAt === 'number' ? c.seenAt : undefined,
    desktopSeenAt: typeof c.desktopSeenAt === 'number' ? c.desktopSeenAt : undefined,
    entries: c.entries
      .filter((e) => e && typeof e.text === 'string')
      // A contagem vira texto uma vez só (sem o campo, ela não se repete a cada abertura).
      .map(({ imageCount, ...e }: ChatEntry & { imageCount?: number }) => ({
        ...e,
        id: nextEntryId(),
        text: imageCount ? `${e.text}${e.text ? ' ' : ''}(${imageCount} ${imageCount > 1 ? 'imagens' : 'imagem'})` : e.text,
      })),
  };
}
function readBoards(v: unknown): ChatRoom['boards'] {
  const out: ChatRoom['boards'] = {};
  for (const k of ['claude', 'codex', 'desktop'] as BoardOwner[]) {
    const b = (v as ChatRoom['boards'] | null | undefined)?.[k];
    if (b && typeof b.id === 'string' && Array.isArray(b.scenes)) out[k] = b;
  }
  return out;
}

function readRoom(key: string): ChatRoom {
  const room = blank(key);
  const saved = readJson(ROOM + key);
  if (!saved) return room;
  if (typeof saved.id === 'string') room.id = saved.id;
  for (const k of KINDS) room.convos[k] = readConvo(saved[k]);
  room.boards = readBoards(saved.boards);
  room.shots = (readJson(SHOTS + key) as BoardShots | null) ?? {};
  return room;
}

/** Sem as imagens, que ficam pesadas (só a contagem). */
const packConvo = (c: Convo) => ({
  sessionId: c.sessionId,
  sessionIds: c.sessionIds,
  seenAt: c.seenAt,
  desktopSeenAt: c.desktopSeenAt,
  entries: c.entries.slice(-MAX_SAVED).map(({ images, ...e }) => ({ ...e, ...(images?.length ? { imageCount: images.length } : {}) })),
});

function put(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** Abre espaço, do que faz menos falta para o que faz mais. Cada passo só roda se o de antes não bastou. */
function* makeRoom(keep: string): Generator<void> {
  // Os prints se refazem: primeiro os dos outros projetos, depois os deste.
  for (const k of keysOf(SHOTS)) if (k !== SHOTS + keep) forget(k);
  yield;
  forget(SHOTS + keep);
  yield;
  const others = keysOf(ROOM)
    .filter((k) => k !== ROOM + keep)
    .map((k) => ({ k, v: readJson(k) }))
    .sort((a, b) => Number(a.v?.at ?? 0) - Number(b.v?.at ?? 0));
  for (const { k, v } of others) {
    if (!v) continue;
    for (const kind of KINDS) {
      const c = v[kind] as Convo | undefined;
      if (c && Array.isArray(c.entries)) c.entries = c.entries.slice(-SHORT);
    }
    put(k, JSON.stringify(v));
    yield;
  }
}

function saveRoom(room: ChatRoom): void {
  if (!room.key) return;
  // Projeto sem conversa nenhuma não ocupa lugar.
  if (!KINDS.some((k) => room.convos[k].entries.length) && !Object.keys(room.boards).length) return forget(ROOM + room.key);
  const value = JSON.stringify({ id: room.id, at: Date.now(), claude: packConvo(room.convos.claude), codex: packConvo(room.convos.codex), boards: room.boards });
  if (put(ROOM + room.key, value)) return;
  for (const _ of makeRoom(room.key)) if (put(ROOM + room.key, value)) return;
}

/** Só os prints dos roteiros que ainda estão na conversa. Sem espaço, ficam só na memória (a conversa não perde nada). */
function saveShots(room: ChatRoom): void {
  const live = new Set(Object.values(room.boards).map((b) => b?.id));
  for (const id of Object.keys(room.shots)) if (!live.has(id)) delete room.shots[id];
  if (!room.key) return;
  if (!Object.keys(room.shots).length || !put(SHOTS + room.key, JSON.stringify(room.shots))) forget(SHOTS + room.key);
}

let current: ChatRoom = blank(null);
/** As conversas já abertas desde que o Diretor abriu (com as miniaturas das imagens e o que não foi enviado). */
const opened = new Map<string, ChatRoom>();
const switchers = new Set<(from: ChatRoom, to: ChatRoom) => void>();

/**
 * A conversa única de antes vai para o projeto em que a IA do chat mexeu por último (os rascunhos guardados dizem qual);
 * sem essa pista, para o primeiro que abrir. `known`: os projetos que existem.
 */
function adoptOld(opening: string | null, known: string[]): void {
  const chat = readJson(OLD.chat);
  const boards = readBoards(readJson(OLD.boards));
  if (!chat && !Object.keys(boards).length) return;
  const fora = readJson('diretor.chat.fora');
  const room = blank(null);
  for (const k of KINDS) room.convos[k] = readConvo(chat?.[k]);
  if (typeof fora?.chatSeenAt === 'number') room.convos.claude.desktopSeenAt = fora.chatSeenAt;
  room.boards = boards;
  room.shots = (readJson(OLD.shots) as BoardShots | null) ?? {};

  const drafts = readJson('diretor.propostas') ?? {};
  const names = new Set(known.map(pathKey));
  const where = (id: unknown) =>
    Object.keys(drafts).find((path) => names.has(path) && (drafts[path] as { proposals?: { id?: unknown }[] } | null)?.proposals?.some((p) => p?.id === id));
  const byChat = (Array.isArray(chat?.owners) ? chat.owners : []).map((o: unknown) => (Array.isArray(o) ? o[0] : null));
  const byDesktop = Array.isArray(fora?.proposals) ? fora.proposals : [];
  let home: string | undefined;
  for (const id of [...byDesktop, ...byChat].reverse()) if ((home = where(id))) break;
  room.key = home ?? opening;
  // Um projeto novo, ou um que já tem conversa: fica esperando o próximo que abrir.
  if (!room.key || current.key === room.key || opened.has(room.key) || readJson(ROOM + room.key)) return;
  saveRoom(room);
  // Só sai do lugar antigo depois de gravada no novo.
  if (KINDS.some((k) => room.convos[k].entries.length) && !readJson(ROOM + room.key)) return;
  for (const k of Object.values(OLD)) forget(k);
  saveShots(room);
}

function switchTo(room: ChatRoom): void {
  const from = current;
  if (from === room) return;
  current = room;
  if (room.key) opened.set(room.key, room);
  for (const fn of switchers) fn(from, room);
}

export const chatRooms = {
  current: (): ChatRoom => current,
  /** Chamado depois de cada troca de conversa. */
  onSwitch(fn: (from: ChatRoom, to: ChatRoom) => void): () => void {
    switchers.add(fn);
    return () => switchers.delete(fn);
  },
  /** Ainda há a conversa única de antes para guardar num projeto. */
  hasOld: (): boolean => !!readJson(OLD.chat) || !!readJson(OLD.boards),
  /** O projeto de `path` vai para a tela (null: um novo, ainda sem arquivo). */
  enter(path: string | null, known: string[] = []): void {
    const key = path ? pathKey(path) : null;
    adoptOld(key, known);
    if (!key) return switchTo(blank(null));
    if (current.key === key) return;
    switchTo(opened.get(key) ?? readRoom(key));
  },
  /** O projeto aberto foi gravado em `path`: o primeiro arquivo dele, ou um nome novo. */
  savedAs(path: string): void {
    const key = pathKey(path);
    const old = current.key;
    if (old === key) return;
    current.key = key;
    if (old) {
      opened.delete(old);
      forget(ROOM + old);
      forget(SHOTS + old);
    }
    // Um arquivo antigo com este mesmo nome (apagado por fora) pode ter deixado a conversa dele: ela não é deste projeto.
    forget(ROOM + key);
    opened.set(key, current);
    saveRoom(current);
    saveShots(current);
  },
  /** Um projeto que não está aberto mudou de nome. */
  moved(from: string, to: string): void {
    const a = pathKey(from);
    const b = pathKey(to);
    if (a === b) return;
    const room = opened.get(a) ?? readRoom(a);
    opened.delete(a);
    opened.delete(b);
    for (const k of [a, b]) {
      forget(ROOM + k);
      forget(SHOTS + k);
    }
    room.key = b;
    saveRoom(room);
    saveShots(room);
  },
  /** O projeto foi excluído: a conversa sai do armazenamento e é devolvida, para apagar o resto dela. */
  drop(path: string): ChatRoom {
    const key = pathKey(path);
    const room = current.key === key ? current : (opened.get(key) ?? readRoom(key));
    opened.delete(key);
    forget(ROOM + key);
    forget(SHOTS + key);
    // Uma resposta que ainda chegue não grava a conversa de novo.
    room.key = null;
    if (current === room) switchTo(blank(null));
    return room;
  },
  save: saveRoom,
  saveShots,
};
