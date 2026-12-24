import { describe, expect, it } from 'vitest';
import { letVisualPass, visualTurn } from '../src/renderer/visualGate';

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

describe('uma folha de imagens por vez', () => {
  it('duas juntas saem em ordem, uma que falha ou desiste não trava as outras, e a conferência longa espera', async () => {
    const log: string[] = [];
    const go = (name: string, ms: number, signal = new AbortController().signal) =>
      visualTurn(signal, async () => {
        log.push(`+${name}`);
        await wait(ms);
        log.push(`-${name}`);
        if (name === 'b') throw new Error('falhou');
        return name;
      });
    const quit = new AbortController();
    const a = go('a', 20);
    const b = go('b', 5).catch((e: Error) => e.message);
    const c = go('c', 5, quit.signal).catch(() => 'desistiu');
    const d = go('d', 5);
    quit.abort();
    const long = letVisualPass().then(() => log.push('longa'));
    expect(await Promise.all([a, b, c, d])).toEqual(['a', 'falhou', 'desistiu', 'd']);
    await long;
    expect(log).toEqual(['+a', '-a', '+b', '-b', '+d', '-d', 'longa']);
    await letVisualPass();
  });
});
