import { describe, expect, it } from 'vitest';
import { cutsWithoutPause, deadSilences, frozenRuns, soundCuts, speechWarnings } from '../src/core/speechWarnings';

const FPS = 24;
const W = 24;
const H = 16;
/** Quadros de teste: cada item diz o que o quadro mostra. Números iguais = quadros iguais; 'move' muda um bloco a cada quadro. */
function frames(plan: (number | 'move' | 'dark')[]): Uint8Array[] {
  let phase = 0;
  return plan.map((what) => {
    const f = new Uint8Array(W * H).fill(what === 'dark' ? 2 : 90);
    if (what === 'dark') return f;
    const at = what === 'move' ? ++phase : 1000 + what;
    // Um bloco claro que anda: 8% da tela muda de um quadro para o outro.
    for (let i = 0; i < 30; i++) f[(at * 37 + i) % f.length] = 220;
    return f;
  });
}
const gray = (plan: (number | 'move' | 'dark')[]) => ({ w: W, h: H, fps: FPS, frames: frames(plan) });
const rep = <T>(x: T, n: number): T[] => Array.from({ length: n }, () => x);

describe('imagem parada', () => {
  it('avisa a parada de mais de 0,2 s no meio de uma cena que se mexia', () => {
    // 1 s mexendo, 0,5 s parada (12 quadros iguais), 1 s mexendo.
    const runs = frozenRuns(gray([...rep<'move'>('move', 24), ...rep(1, 12), ...rep<'move'>('move', 24)]), []);
    expect(runs).toHaveLength(1);
    expect(runs[0][0]).toBeCloseTo(1, 1);
    expect(runs[0][1] - runs[0][0]).toBeGreaterThan(0.4);
    expect(runs[0][1] - runs[0][0]).toBeLessThan(0.55);
  });

  it('não avisa a parada de até 0,2 s (quadro repetido de um vídeo com menos quadros por segundo)', () => {
    expect(frozenRuns(gray([...rep<'move'>('move', 24), ...rep(1, 5), ...rep<'move'>('move', 24)]), [])).toEqual([]);
  });

  it('não avisa o cartão que entra parado depois de um corte, a tela escura nem o vídeo que termina parado', () => {
    const card = gray([...rep<'move'>('move', 24), ...rep(2, 24), ...rep<'move'>('move', 24)]);
    expect(frozenRuns(card, [1])).toEqual([]);
    expect(frozenRuns(gray([...rep<'move'>('move', 24), ...rep<'dark'>('dark', 24), ...rep<'move'>('move', 24)]), [])).toEqual([]);
    expect(frozenRuns(gray([...rep<'move'>('move', 24), ...rep(3, 24)]), [])).toEqual([]);
  });

  it('a animação que assenta e fica parada até o corte seguinte não é travamento', () => {
    const plan = [...rep<'move'>('move', 24), ...rep(1, 24), ...rep<'move'>('move', 24)];
    expect(frozenRuns(gray(plan), [2])).toEqual([]);
    expect(frozenRuns(gray(plan), [])).toHaveLength(1);
  });

  it('um vídeo que é todo de imagens paradas não enche a lista', () => {
    expect(frozenRuns(gray([...rep(1, 48), ...rep(2, 48), ...rep(3, 48)]), [2, 4])).toEqual([]);
  });
});

const RATE = 8000;
function sound(seconds: number, parts: [number, number, number][], floor = 0.002): Float32Array {
  const pcm = new Float32Array(Math.round(seconds * RATE));
  let seed = 3;
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff - 1);
  for (let i = 0; i < pcm.length; i++) pcm[i] = noise() * floor;
  for (const [a, b, amp] of parts) for (let i = Math.round(a * RATE); i < Math.round(b * RATE) && i < pcm.length; i++) pcm[i] = amp ? Math.sin((2 * Math.PI * 200 * i) / RATE) * amp : 0;
  return pcm;
}

describe('silêncio total', () => {
  it('avisa 0,3 s ou mais sem som nenhum no meio do vídeo, e não a pausa com o som da sala', () => {
    // Fala, pausa natural (som da sala) de 1,0 a 1,6 s, fala, mudo de verdade de 3,0 a 3,5 s, fala.
    const pcm = sound(5, [[0.2, 1, 0.4], [1.6, 3, 0.4], [3, 3.5, 0], [3.5, 4.8, 0.4]]);
    expect(deadSilences(pcm, RATE)).toEqual([[3, 3.5]]);
  });

  it('não avisa o mudo curto nem o do começo e do fim', () => {
    const pcm = sound(4, [[0, 0.6, 0], [0.6, 2, 0.4], [2, 2.2, 0], [2.2, 3.4, 0.4], [3.4, 4, 0]]);
    expect(deadSilences(pcm, RATE)).toEqual([]);
  });
});

describe('corte sem pausa entre as palavras', () => {
  const speech = [{ de_s: 0.2, ate_s: 4.8 }];
  // Fala de 0,2 a 2,0 s, pausa de 2,0 a 2,4 s, fala de 2,4 a 4,8 s.
  const pcm = sound(5, [[0.2, 2, 0.4], [2.4, 4.8, 0.4]]);

  it('avisa o corte que cai com a voz soando e não o que cai na pausa', () => {
    expect(cutsWithoutPause(pcm, RATE, [{ t: 1.1 }, { t: 2.2 }, { t: 3.6 }], speech)).toEqual([1.1, 3.6]);
  });

  it('corte fora da fala, ou colado no começo e no fim do vídeo, não é avisado', () => {
    expect(cutsWithoutPause(pcm, RATE, [{ t: 0.05 }, { t: 1.1 }, { t: 4.95 }], [{ de_s: 2.4, ate_s: 4.8 }])).toEqual([]);
    expect(cutsWithoutPause(pcm, RATE, [{ t: 1.1 }], [])).toEqual([]);
  });

  it('com música por cima da voz não há pausa que se possa garantir: nenhum corte é avisado', () => {
    const music = sound(5, [[0, 5, 0.3]]);
    expect(cutsWithoutPause(music, RATE, [{ t: 1.1 }, { t: 3.6 }], speech)).toEqual([]);
  });

  it('no projeto o Diretor sabe de que lado o som foi cortado: a voz tem de parar antes do fim do pedaço e só começar depois do começo', () => {
    // Pedaço 1 de 0 a 2,0 s (a voz para em 1,7 s: acaba bem). Pedaço 2 de 2,0 a 3,5 s: a voz já começa soando e é cortada soando.
    // Pedaço 3 de 3,5 a 5 s: começa com 0,3 s de pausa.
    const voice = sound(5, [[0.2, 1.7, 0.4], [2, 3.5, 0.4], [3.8, 4.8, 0.4]], 0.0004);
    const cuts = soundCuts([{ start: 0, duration: 2 }, { start: 2, duration: 1.5 }, { start: 3.5, duration: 1.5 }]);
    expect(cuts).toEqual([{ t: 2, side: 'antes' }, { t: 2, side: 'depois' }, { t: 3.5, side: 'antes' }, { t: 3.5, side: 'depois' }]);
    // Em 2,0 s o pedaço de antes acabou em pausa, mas o de depois entra com a voz soando; em 3,5 s o de antes é cortado soando.
    expect(cutsWithoutPause(voice, RATE, cuts, [{ de_s: 0.2, ate_s: 4.8 }])).toEqual([2, 3.5]);
    // Com pausa dos dois lados, nada.
    const clean = sound(5, [[0.2, 1.7, 0.4], [2.3, 3.2, 0.4], [3.8, 4.8, 0.4]], 0.0004);
    expect(cutsWithoutPause(clean, RATE, cuts, [{ de_s: 0.2, ate_s: 4.8 }])).toEqual([]);
    // Pedaços separados por um vão de 0,3 s ou mais não são corte a conferir.
    expect(soundCuts([{ start: 0, duration: 2 }, { start: 2.5, duration: 1 }])).toEqual([]);
  });

  it('junta os tipos na ordem de mostrar, com no máximo 6 de cada', () => {
    const all = speechWarnings({ cuts: [1, 2, 3, 4, 5, 6, 7, 8], freezes: [[9, 9.5]], silences: [[3, 3.5]] });
    expect(all.filter((a) => a.tipo === 'corte_sem_pausa').map((a) => a.de_s)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(all.at(-2)).toEqual({ tipo: 'imagem_parada', de_s: 9, ate_s: 9.5 });
    expect(all.at(-1)).toEqual({ tipo: 'silencio_total', de_s: 3, ate_s: 3.5 });
  });
});
