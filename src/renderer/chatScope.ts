import type { ActivityEntry } from '../core/session';
import type { AiKind } from './chat';

export interface ChatOwners {
  ownerOf(id: string): AiKind | undefined;
}

/** Uma proposta do Codex não deve abrir o cartão de Aceitar na aba Claude, e vice-versa. */
export function proposalInTab(id: string, tab: AiKind, owners: ChatOwners): boolean {
  const owner = owners.ownerOf(id);
  if (owner) return owner === tab;
  // Rascunhos antigos e os criados diretamente no editor não registravam origem.
  // Mantém o lugar onde já apareciam; propostas identificadas do Codex nunca caem aqui.
  return tab === 'claude';
}

/** O histórico global do editor continua útil, mas cada linha de uma IA aparece só na conversa dela. */
export function activityInTab(a: ActivityEntry, tab: AiKind, owners: ChatOwners): boolean {
  if (a.proposalId) return proposalInTab(a.proposalId, tab, owners);
  if (a.origin) return a.origin === tab;
  // Linhas antigas sem origem: não adivinhar a que IA pertence uma decisão ou proposta.
  if (a.kind === 'proposal' || a.kind === 'decision') return false;
  if (a.text.startsWith('Codex ')) return tab === 'codex';
  if (a.text.startsWith('Claude ') || a.text.startsWith('Claude Desktop ')) return tab === 'claude';
  return true;
}
