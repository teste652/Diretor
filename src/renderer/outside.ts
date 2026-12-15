// O Claude de fora (Claude Desktop ou Claude Code no computador, ligados pelo conector): a caixa com o que a
// pessoa faz no Diretor para ele, e para quem vão as mensagens do chat (ele ou o Claude do Diretor).
import { useSyncExternalStore } from 'react';
import { type OutsideEvent, OutsideInbox, type OutsideKind } from '../core/outsideInbox';
import { chat } from './chat';
import { session } from './store';
import { storyboards } from './storyboards';

const KEY = 'diretor.chat.fora';
/** Um roteiro do Claude de fora aprovado há menos que isso ainda é o trabalho em andamento com ele. */
const RECENT_MS = 2 * 60 * 60 * 1000;

function load(): unknown {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null')?.inbox;
  } catch {
    return null;
  }
}
/** Guardada: o Diretor reinicia sozinho ao se atualizar, e o que a pessoa mandou não pode se perder. */
const inbox = new OutsideInbox(load());

const state = {
  /** Escolha da pessoa nesta sessão: sem escolha, as mensagens vão para quem fez o que está na tela. */
  route: 'auto' as 'auto' | 'here' | 'outside',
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
      localStorage.setItem(KEY, JSON.stringify({ inbox: inbox.toJSON() }));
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
  /**
   * O que está na tela da aba Claude é do Claude de fora: o roteiro dele (esperando ou aprovado há pouco) ou um
   * rascunho dele. Ou ele está esperando a pessoa agora mesmo.
   */
  onScreen(now = Date.now()): boolean {
    if (state.listening > 0) return true;
    const sb = storyboards.forTab('claude');
    if (sb && !sb.owner && (sb.status === 'pending' || (sb.status === 'approved' && now - (sb.approvedAt ?? sb.createdAt) < RECENT_MS))) return true;
    const p = session.openProposal;
    return !!p && state.proposals.has(p.id) && (p.status === 'active' || p.status === 'stale');
  },
  /** As mensagens do chat (aba Claude) vão para o Claude de fora? */
  goesOutside(now = Date.now()): boolean {
    return state.route === 'outside' || (state.route === 'auto' && outside.onScreen(now));
  },
  setRoute(route: 'here' | 'outside'): void {
    state.route = route;
    changed(false);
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
