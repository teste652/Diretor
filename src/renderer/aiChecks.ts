// O que cada IA (o Claude e o Codex do chat, e o Claude de fora) ainda deve conferir (src/core/aiChecks.ts).

import { CheckLedger } from '../core/aiChecks';

type Owner = 'claude' | 'codex' | 'outside';
const ledgers: Record<Owner, CheckLedger> = { claude: new CheckLedger(), codex: new CheckLedger(), outside: new CheckLedger() };
const lastCall: Partial<Record<Owner, number>> = {};
/** O Claude de fora não avisa quando começa outro pedido: depois deste tempo parado, é outro. */
const NEW_REQUEST_MS = 10 * 60_000;

export const aiChecks = {
  of(client: string | null | undefined): CheckLedger {
    const owner: Owner = client === 'claude' || client === 'codex' ? client : 'outside';
    const now = Date.now();
    if (owner === 'outside' && now - (lastCall.outside ?? now) > NEW_REQUEST_MS) ledgers.outside.begin();
    lastCall[owner] = now;
    return ledgers[owner];
  },
  /** Outro projeto na tela: o que faltava conferir era do anterior. */
  reset(): void {
    for (const l of Object.values(ledgers)) l.drop();
  },
};
