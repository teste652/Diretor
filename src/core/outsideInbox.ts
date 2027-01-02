// Caixa de entrada do Claude de fora: o Claude Desktop ou o Claude Code rodando no computador, ligados ao
// Diretor pelo conector (MCP). Ele não roda dentro do Diretor, então o que a pessoa faz aqui para ele
// (ajuste escrito embaixo de um print ou de uma parte do rascunho, Aprovar e montar, Pedir outro roteiro, Aceitar, mensagem no chat)
// fica guardado nesta caixa até ele ler: pela ferramenta get_user_messages, ou junto das respostas de
// get_context e get_proposal. Cada mensagem chega uma vez só, com o texto completo do pedido.

export type OutsideKind =
  | 'message'
  | 'prints_adjust'
  | 'storyboard_redo'
  | 'storyboard_approved'
  | 'prints_approved'
  | 'storyboard_discarded'
  | 'proposal_accepted'
  | 'proposal_discarded'
  | 'proposal_redo'
  | 'proposal_adjust';

export interface OutsideEvent {
  id: number;
  time: number;
  kind: OutsideKind;
  /** O pedido inteiro, com as palavras da pessoa (o mesmo texto que o Claude do Diretor receberia). */
  text: string;
  storyboardId?: string;
  proposalId?: string;
  /** O projeto que estava aberto (a caixa é uma só para todos). */
  project?: string;
  /** A conversa de onde saiu: excluir o projeto tira também estas. */
  room?: string;
  /** Quando o Claude de fora leu (sem: ainda não leu). */
  readAt?: number;
}

export type OutsideWait = 'event' | 'timeout' | 'cancelled';

/** As últimas mensagens ficam guardadas (lidas ou não): dá para reler e mostrar "leu às 21:35" na conversa. */
const KEEP = 40;

export class OutsideInbox {
  events: OutsideEvent[] = [];
  /** Aumenta a cada mudança (para a interface redesenhar). */
  version = 0;
  private seq = 0;
  private waiters = new Set<() => void>();
  private listeners = new Set<() => void>();

  constructor(saved?: unknown) {
    const s = saved as { seq?: unknown; events?: unknown } | null | undefined;
    if (!s || !Array.isArray(s.events)) return;
    this.events = s.events.filter(
      (e): e is OutsideEvent => !!e && typeof e === 'object' && typeof (e as OutsideEvent).id === 'number' && typeof (e as OutsideEvent).text === 'string' && typeof (e as OutsideEvent).kind === 'string',
    );
    this.seq = Math.max(typeof s.seq === 'number' ? s.seq : 0, ...this.events.map((e) => e.id));
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  push(e: Omit<OutsideEvent, 'id' | 'time' | 'readAt'>, now = Date.now()): OutsideEvent {
    const ev: OutsideEvent = { ...e, text: e.text.trim(), id: ++this.seq, time: now };
    this.events.push(ev);
    if (this.events.length > KEEP) this.events.splice(0, this.events.length - KEEP);
    this.changed();
    // Quem está esperando (get_user_messages ou get_proposal com waitSeconds) recebe na hora.
    const all = [...this.waiters];
    this.waiters.clear();
    for (const w of all) w();
    return ev;
  }

  unread(): OutsideEvent[] {
    return this.events.filter((e) => !e.readAt);
  }

  /** Marca como lidas: só depois que a resposta saiu (quem desistiu da chamada não leu nada). */
  markRead(events: OutsideEvent[], now = Date.now()): void {
    let any = false;
    for (const e of events)
      if (!e.readAt) {
        e.readAt = now;
        any = true;
      }
    if (any) this.changed();
  }

  /** As que ainda não foram lidas, marcadas como lidas agora. */
  take(now = Date.now()): OutsideEvent[] {
    const out = this.unread();
    this.markRead(out, now);
    return out;
  }

  /** As últimas, lidas ou não (sem marcar nada): para o Claude reler o que a pessoa pediu. */
  recent(n = 10): OutsideEvent[] {
    return this.events.slice(-n);
  }

  /** O projeto foi excluído: as mensagens dele saem da caixa. */
  forgetRoom(room: string): void {
    const left = this.events.filter((e) => e.room !== room);
    if (left.length === this.events.length) return;
    this.events = left;
    this.changed();
  }

  get(id: number): OutsideEvent | undefined {
    return this.events.find((e) => e.id === id);
  }

  /** Espera chegar uma mensagem (ou o tempo acabar, ou quem chamou desistir). */
  wait(ms: number, signal?: AbortSignal): Promise<OutsideWait> {
    if (signal?.aborted) return Promise.resolve('cancelled');
    if (this.unread().length) return Promise.resolve('event');
    return new Promise((resolve) => {
      const done = (why: OutsideWait) => {
        this.waiters.delete(onEvent);
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(why);
      };
      const onEvent = () => done('event');
      const onAbort = () => done('cancelled');
      const timer = setTimeout(() => done('timeout'), ms);
      this.waiters.add(onEvent);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  toJSON(): { seq: number; events: OutsideEvent[] } {
    return { seq: this.seq, events: this.events };
  }
}

/** Como as mensagens vão para o Claude: o mais antigo primeiro, com a hora e o que ele deve fazer. */
export function eventsForAi(events: OutsideEvent[], now = Date.now()): Record<string, unknown>[] {
  return events.map((e) => ({
    kind: e.kind,
    minutesAgo: Math.max(0, Math.round((now - e.time) / 60_000)),
    ...(e.project ? { project: e.project } : {}),
    text: e.text,
    ...(e.storyboardId ? { storyboardId: e.storyboardId } : {}),
    ...(e.proposalId ? { proposalId: e.proposalId } : {}),
  }));
}

/** O que fazer com as mensagens: são o próprio usuário falando com você, dentro do Diretor. */
export const OUTSIDE_NEXT =
  'São mensagens e decisões que o usuário fez no próprio Diretor para você, na ordem em que aconteceram: trate cada uma como se ele tivesse escrito aqui e siga o pedido (o texto traz tudo o que precisa). "project" é o projeto em que ele escreveu: se não for o que está aberto (list_projects diz qual é), abra com open_project antes de editar. Se você conversa com ele por outro lugar, avise lá em uma frase o que recebeu.';

/** Instruções do servidor MCP para quem está fora do Diretor (Claude Desktop, Claude Code no computador). */
export const OUTSIDE_INSTRUCTIONS =
  'Você está fora do Diretor (Claude Desktop ou Claude Code). O usuário também fala com você pelo próprio Diretor: o ajuste escrito embaixo de um print do roteiro, "Aprovar e montar", "Pedir outro roteiro", Aceitar ou Descartar uma etapa, e mensagens no chat do Diretor. Tudo isso chega a você em get_user_messages (e em userMessages, nas respostas de get_context e get_proposal). Chame get_user_messages no começo de cada pedido. Depois de mostrar um roteiro ou propor uma edição, espere a decisão com get_user_messages (waitSeconds) ou get_proposal (waitSeconds; um id de roteiro, rot_..., também vale). Nunca peça para ele copiar e colar o que fez no Diretor: você recebe sozinho.';

/** O começo de um vídeo novo para quem está fora do Diretor: as mesmas duas perguntas que o resumo do pedido faz no chat do app. */
export const OUTSIDE_NEW_VIDEO =
  'Antes de montar um vídeo NOVO (não um ajuste num vídeo que já existe), pergunte ao usuário, numa mensagem só e uma vez: (1) qual estilo usar: veja os guardados com get_styles; os que vêm com "always": true são os que ele deixou marcados para todo vídeo novo, então proponha esses e deixe ele trocar ou ficar sem estilo; (2) se ele quer fazer o título e a thumb antes, na tela Título e thumb do Diretor (recomende: feitos antes, o vídeo já nasce entregando o que eles prometem), só em vídeo longo ("tipo": "longo" no get_context, ou projeto novo deitado) e quando o get_context não trouxer "capa"; em vídeo curto não pergunte isso: o que segura a pessoa é o começo do vídeo. Não pergunte o que o pedido já respondeu, nem quando a mensagem já traz "[Estilo escolhido pelo usuário" ou o resumo confirmado por ele. Sem resposta, siga com os estilos "always" e diga isso.';
