import { describe, expect, it } from 'vitest';
import { chainSpeed, covers, fileOffset, rangesBySource, sourceSpan, WINDOW_BLOCK, WINDOW_MARGIN, windowFileName, windowFor, windowOfFile } from '../src/core/audio/variantWindow';
import { groupCache } from '../src/core/cacheSpace';

const S = 48000;

describe('pedaço do som processado', () => {
  it('nome do arquivo guarda o pedaço; o antigo (sem pedaço) cobre o som inteiro', () => {
    expect(windowOfFile(`/x/${'a'.repeat(24)}-0123abcd.pcm`)).toEqual({ from: 0, to: Infinity });
    const name = windowFileName(`${'a'.repeat(24)}-0123abcd`, { from: 120, to: 200 });
    expect(name).toBe(`${'a'.repeat(24)}-0123abcd.b120-200.pcm`);
    expect(windowOfFile(name)).toEqual({ from: 120, to: 200 });
    expect(fileOffset(name)).toBe(120 * WINDOW_BLOCK);
    // A limpeza do cache reconhece os dois jeitos como a mesma variação.
    const gs = groupCache([{ dir: 'audio', name, size: 1, mtime: 1 }]);
    expect(gs[0]).toMatchObject({ kind: 'variant', variant: `${'a'.repeat(24)}-0123abcd` });
  });

  it('o pedaço cobre o que os clipes leem mais a folga de 10 s, em blocos de 1 s', () => {
    const w = windowFor([3600 * S + 100, 3660 * S]);
    expect(WINDOW_MARGIN).toBe(10 * S);
    expect(w).toEqual({ from: 3590, to: 3670 });
    expect(covers(w, [3600 * S, 3660 * S])).toBe(true);
    expect(covers(w, [3500 * S, 3660 * S])).toBe(false);
    // Perto do começo, não passa de zero.
    expect(windowFor([2 * S, 5 * S]).from).toBe(0);
    // Junta com o pedaço de antes (os clipes de antes continuam cobertos).
    expect(windowFor([100 * S, 110 * S], { from: 3590, to: 3670 })).toEqual({ from: 90, to: 3670 });
  });

  it('com velocidade, o som original lido é o pedaço vezes a velocidade', () => {
    expect(chainSpeed('anull@efeito,aecho=0.8:0.9:500:0.3')).toBe(1);
    expect(chainSpeed('highpass=f=80,atempo=2,atempo=1.5')).toBeCloseTo(3);
    expect(sourceSpan({ from: 10, to: 20 }, 2)).toEqual({ start: 20 * S, end: 40 * S });
    expect(sourceSpan({ from: 0, to: Infinity }, 1)).toEqual({ start: 0, end: null });
  });

  it('o que cada fonte processada lê, juntando os clipes (com o que cruza nas bordas)', () => {
    const seg = (source: string, fx: string | null, src0: number, n: number, pre = 0, post = 0) => ({ source, fx, src0, n, pre, post });
    const r = rangesBySource([seg('a#1', 'x', 100, 50, 10, 5), seg('a#1', 'x', 1000, 10), seg('a', null, 0, 99999), seg('b#2', 'y', 5, 5, 20)]);
    expect(r.get('a#1')).toEqual([90, 1010]);
    expect(r.has('a')).toBe(false);
    expect(r.get('b#2')).toEqual([0, 10]);
  });
});
