// Uma conversa só para os dois Claudes: o do Diretor (o Claude Code que o chat do painel roda) e o Claude
// Desktop (o Claude de fora, ligado pelo conector). A pessoa vê no chat do Diretor tudo o que mandou aos dois,
// mas cada Claude só via o que foi para ele: pedir ao do Diretor "faz o que eu pedi" depois de falar com o
// Desktop parecia começar do zero. Aqui fica o que um Claude recebe da parte da conversa que não passou por ele.

/** O mínimo de uma linha do chat do painel (o ChatEntry de renderer/chat.ts). */
export interface SharedChatEntry {
  time: number;
  role: 'user' | 'assistant' | 'error' | 'info';
  text: string;
  /** Mandada ao Claude Desktop (o id na caixa dele). */
  outside?: number;
}

export type ChatWho = 'user_to_diretor' | 'diretor' | 'user_to_desktop';

/** Quem falou, em palavras para a IA (as mesmas do botão no canto da caixa do chat). */
export const WHO_LABEL: Record<ChatWho, string> = {
  user_to_diretor: 'usuário → Claude do Diretor',
  diretor: 'Claude do Diretor',
  user_to_desktop: 'usuário → Claude Desktop',
};

/** Erros e avisos do painel ficam de fora: só a conversa. */
export function whoOf(e: SharedChatEntry): ChatWho | null {
  if (e.role === 'user') return e.outside !== undefined ? 'user_to_desktop' : 'user_to_diretor';
  if (e.role === 'assistant') return 'diretor';
  return null;
}

/** Uma mensagem longa (o roteiro aprovado inteiro, por exemplo) não toma o lugar das outras. */
const MAX_ENTRY = 1500;
/** O bloco de contexto inteiro: o bastante para seguir a conversa, sem pesar em toda mensagem. */
const MAX_BLOCK = 8000;
/** Mensagens no máximo, quando a memória do Claude do Diretor se perdeu. */
const MAX_FRESH = 30;

const cut = (t: string, max = MAX_ENTRY) => {
  const s = t.trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** 21:35 (hora do computador). */
const clock = (t: number) => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** As linhas que cabem no limite, da mais nova para trás (a ordem volta a ser da mais antiga para a mais nova). */
function fit(lines: string[], max = MAX_BLOCK): string[] {
  const out: string[] = [];
  let size = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    size += lines[i].length + 1;
    if (size > max && out.length) break;
    out.unshift(lines[i]);
  }
  return out;
}

export const CONTEXT_START = '[Contexto do chat do Diretor';
export const CONTEXT_END = '[Fim do contexto]';

/**
 * O que vai antes da mensagem para o Claude do Diretor (vazio: nada a contar).
 * - `fresh`: a conversa dele começou agora (a primeira, ou a antiga sumiu do computador) e o chat já tem conversa:
 *   vão as últimas mensagens, para ele continuar de onde a pessoa está.
 * - senão: o que a pessoa escreveu ao Claude Desktop depois de `since` (a última vez que ele leu o chat).
 * `prior`: as mensagens do chat antes da que está indo agora.
 */
export function contextForDiretor(prior: SharedChatEntry[], o: { fresh: boolean; since: number }): string {
  const talk = prior.filter((e) => whoOf(e) && e.text.trim());
  if (o.fresh) {
    const lines = fit(talk.slice(-MAX_FRESH).map((e) => `- (${clock(e.time)}) ${WHO_LABEL[whoOf(e)!]}: ${cut(e.text)}`));
    if (!lines.length) return '';
    return [
      `${CONTEXT_START}: a conversa até aqui. Você não se lembra dela (a conversa anterior não pôde ser retomada), mas o usuário vê tudo isso na tela. Não é um pedido novo: use para entender a mensagem dele.]`,
      ...lines,
      CONTEXT_END,
    ].join('\n');
  }
  const lines = fit(talk.filter((e) => e.time > o.since && whoOf(e) === 'user_to_desktop').map((e) => `- (${clock(e.time)}) ${cut(e.text)}`));
  if (!lines.length) return '';
  return [
    `${CONTEXT_START}: depois da sua última resposta, o usuário escreveu isto ao Claude Desktop (o outro Claude, de fora do Diretor, que edita este mesmo projeto pelo conector). Não é um pedido para você, a menos que a mensagem dele peça: use para entender a conversa.]`,
    ...lines,
    CONTEXT_END,
  ].join('\n');
}

/** A mensagem que vai ao programa: o contexto (se houver) e, embaixo, o que a pessoa escreveu agora. */
export function withContext(context: string, text: string): string {
  return context ? `${context}\n\nMensagem do usuário agora:\n${text}` : text;
}

export interface HistoryLine {
  who: string;
  minutesAgo: number;
  text: string;
}

/** O histórico para get_chat_history: as últimas `n` mensagens (até 60), da mais antiga para a mais nova. */
export function historyForAi(entries: SharedChatEntry[], n = 20, now = Date.now(), maxChars = 24_000): HistoryLine[] {
  const list = entries.filter((e) => whoOf(e) && e.text.trim());
  const lines = list.slice(-Math.min(Math.max(Math.round(n) || 20, 1), 60)).map((e) => ({
    who: WHO_LABEL[whoOf(e)!],
    minutesAgo: Math.max(0, Math.round((now - e.time) / 60_000)),
    text: cut(e.text, 4000),
  }));
  // Limite de tamanho: as mais novas ficam (e a mais nova sempre).
  let size = 0;
  let from = lines.length;
  while (from > 0 && ((size += lines[from - 1].text.length + 60) <= maxChars || from === lines.length)) from--;
  return lines.slice(from);
}

/**
 * Para o Claude Desktop: o que a pessoa conversou com o Claude do Diretor depois de `since` (o pedido dela e a
 * resposta dele), no máximo as 20 últimas. Só contexto: o Claude do Diretor já cuidou disso.
 */
export function diretorTalkSince(entries: SharedChatEntry[], since: number, now = Date.now()): HistoryLine[] {
  const talk = entries.filter((e) => e.time > since && (whoOf(e) === 'user_to_diretor' || whoOf(e) === 'diretor'));
  return historyForAi(talk, 20, now, 8000);
}

/** Como a conversa com o Claude do Diretor chega ao Claude Desktop. */
export const DIRETOR_TALK_NEXT =
  'chatWithDiretor: o que o usuário conversou com o Claude do Diretor (o Claude dentro do app) desde a sua última leitura. Só contexto: o Claude do Diretor já cuidou desses pedidos. Não refaça nada disso, a menos que o usuário peça a você.';

/** Para o Claude do Diretor (instruções do chat do painel). */
export const SHARED_CHAT_INSTRUCTIONS =
  'O usuário também conversa com o Claude Desktop (outro Claude, fora do Diretor, que edita este mesmo projeto pelo conector), pelo mesmo chat. O que ele escreveu ao Claude Desktop chega no começo da mensagem, como contexto; as propostas e roteiros do Claude Desktop aparecem em get_context. Se ele falar de algo que você não viu ("o que eu pedi", "a última mensagem", "continua"), leia get_chat_history antes de responder. Nunca diga que não tem acesso ao histórico.';

/** Para o Claude Desktop (instruções do servidor MCP de fora). */
export const SHARED_CHAT_OUTSIDE =
  'O usuário também conversa com o Claude do Diretor (o Claude dentro do app) pelo mesmo chat: get_user_messages traz em chatWithDiretor o que eles conversaram desde a sua última leitura (só contexto), e get_chat_history mostra a conversa inteira do chat do Diretor. Se ele pedir para você ver o que mandou no Diretor, leia get_chat_history.';
