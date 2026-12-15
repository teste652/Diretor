// O Claude de fora (Claude Desktop ou Claude Code no computador, ligados pelo conector): a caixa com o que a
// pessoa faz no Diretor para ele, e para quem vão as mensagens do chat (ele ou o Claude do Diretor).
import { useSyncExternalStore } from 'react';
import { type OutsideEvent, OutsideInbox, type OutsideKind } from '../core/outsideInbox';
import { chat } from './chat';

const KEY = 'diretor.chat.fora';
type Route = 'here' | 'outside';

function load(): { inbox?: unknown; route?: unknown } | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}
const saved = load();
/** Guardada: o Diretor reinicia sozinho ao se atualizar, e o que a pessoa mandou não pode se perder. */
const inbox = new OutsideInbox(saved?.inbox);

const state = {
  /**
   * Para quem vão as mensagens do chat (aba Claude): a pessoa escolhe e o Diretor lembra (também depois de
   * atualizar). Nunca troca sozinho: começa no Claude do Diretor.
   */
  route: (saved?.route === 'outside' ? 'outside' : 'here') as Route,
  /** Esperas abertas do Claude de fora agora (ele está ouvindo). */
  listening: 0,
  /** Propostas que o Claude de fora fez (ou que nasceram de um roteiro dele): Aceitar e Descartar avisam a ele. */
  proposals: new Set<string>(),
  version: 0,
};
const listeners = new Set<() => void>();

function changed(persist = true): void {
  state.version++;
  if (persist)
    try {
      localStorage.setItem(KEY, JSON.stringify({ inbox: inbox.toJSON(), route: state.route }));
    } catch {
      /* sem armazenamento */
    }
  for (const fn of listeners) fn();
}
inbox.subscribe(() => changed());

export const outside = {
  inbox,
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  setListening(delta: number): void {
    state.listening = Math.max(0, state.listening + delta);
    changed(false);
  },
  /** As mensagens do chat (aba Claude) vão para o Claude de fora? Só quando a pessoa escolheu ele. */
  goesOutside: (): boolean => state.route === 'outside',
  setRoute(route: Route): void {
    state.route = route;
    changed();
  },
  markProposal(id: string): void {
    state.proposals.add(id);
  },
  owns: (proposalId: string): boolean => state.proposals.has(proposalId),
  /**
   * Manda para o Claude de fora. Com `shown`, a conversa da aba Claude ganha uma linha com o que foi pedido e,
   * embaixo dela, se ele já leu.
   */
  tell(kind: OutsideKind, text: string, extra: Pick<OutsideEvent, 'storyboardId' | 'proposalId'> = {}, shown?: string): OutsideEvent {
    const ev = inbox.push({ kind, text, ...extra });
    if (shown) chat.outsideMessage('claude', shown, ev.id);
    return ev;
  },
};

export function useOutside() {
  useSyncExternalStore(outside.subscribe, () => state.version);
  return state;
}

/** 21:35 */
export const clock = (t: number): string => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
