import { describe, expect, it } from 'vitest';
import { activityInTab, proposalInTab } from '../src/renderer/chatScope';
import type { ActivityEntry } from '../src/core/session';

const owners = { ownerOf: (id: string) => id === 'codex' ? 'codex' as const : id === 'claude' ? 'claude' as const : undefined };
const entry = (extra: Partial<ActivityEntry>): ActivityEntry => ({ id: 1, time: 1, kind: 'proposal', text: 'Proposta: teste', ...extra });

describe('origem das conversas', () => {
  it('mostra aceitar e histórico só na aba que enviou a proposta', () => {
    for (const id of ['codex', 'claude', 'desktop']) {
      const own = id === 'codex' ? 'codex' : 'claude';
      expect(proposalInTab(id, own, owners)).toBe(true);
      expect(proposalInTab(id, own === 'codex' ? 'claude' : 'codex', owners)).toBe(false);
      expect(activityInTab(entry({ proposalId: id }), own, owners)).toBe(true);
      expect(activityInTab(entry({ proposalId: id }), own === 'codex' ? 'claude' : 'codex', owners)).toBe(false);
    }
  });
  it('separa ferramentas e não atribui decisões antigas sem origem à IA errada', () => {
    expect(activityInTab(entry({ kind: 'tool', origin: 'codex', text: 'Codex conferiu o editor' }), 'claude', owners)).toBe(false);
    expect(activityInTab(entry({ kind: 'tool', origin: 'codex', text: 'Codex conferiu o editor' }), 'codex', owners)).toBe(true);
    expect(activityInTab(entry({}), 'claude', owners)).toBe(false);
    expect(activityInTab(entry({}), 'codex', owners)).toBe(false);
  });
  it('mantém rascunhos sem origem registrada na aba Claude', () => {
    expect(proposalInTab('legado', 'claude', owners)).toBe(true);
    expect(proposalInTab('legado', 'codex', owners)).toBe(false);
    expect(activityInTab(entry({ proposalId: 'legado' }), 'claude', owners)).toBe(true);
  });
});
