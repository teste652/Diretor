import { describe, expect, it } from 'vitest';
import {
  MIN_PAUSE_S,
  SHORT_PHRASE_S,
  type SpeechPhrase,
  type SpeechWord,
  joinHeard,
  pauses,
  sentencesOf,
  shiftPhrases,
  shortPhrases,
  soundProfile,
  speechForAi,
  timeWords,
} from '../src/core/speechTimes';

const RATE = 16000;

/** Um som de teste: pedaços [começo, fim, tipo] sobre um chiado de fundo bem baixo. */
function sound(seconds: number, parts: [number, number, 'voz' | 'fraca' | 's'][]): Float32Array {
  const pcm = new Float32Array(Math.round(seconds * RATE));
  let seed = 7;
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff - 1);
  for (let i = 0; i < pcm.length; i++) pcm[i] = noise() * 0.0004;
  for (const [a, b, kind] of parts) {
    for (let i = Math.round(a * RATE); i < Math.round(b * RATE) && i < pcm.length; i++) {
      // voz: grave e forte; fraca: a mesma voz baixinha (o vale entre duas palavras coladas); s: só chiado agudo, quase sem volume.
      if (kind === 's') pcm[i] += noise() * 0.012;
      else pcm[i] += Math.sin((2 * Math.PI * 180 * i) / RATE) * (kind === 'voz' ? 0.4 : 0.06);
    }
  }
  return pcm;
}

const w = (start: number, end: number, text: string, glued?: boolean): SpeechWord => ({ start, end, text, ...(glued === undefined ? {} : { glued }) });

describe('o som em passos de 10 ms', () => {
  it('acha a pausa de verdade e não confunde um fechamento curto com pausa', () => {
    const pcm = sound(2, [[0.2, 0.7, 'voz'], [0.76, 1.1, 'voz'], [1.4, 1.8, 'voz']]);
    const found = pauses(soundProfile(pcm, RATE)!);
    // 0,06 s entre os dois primeiros pedaços não é pausa; 0,3 s entre o segundo e o terceiro é.
    expect(found.some(([a, b]) => a < 0.75 && b > 0.71)).toBe(false);
    const mid = found.find(([a, b]) => a < 1.25 && b > 1.25)!;
    expect(mid[0]).toBeCloseTo(1.1, 1);
    expect(mid[1]).toBeCloseTo(1.4, 1);
    expect(mid[1] - mid[0]).toBeGreaterThanOrEqual(MIN_PAUSE_S);
  });

  it('um "s" no fim da palavra, quase sem volume, não vira silêncio', () => {
    const pcm = sound(2, [[0.2, 0.6, 'voz'], [0.6, 0.78, 's'], [1.2, 1.6, 'voz']]);
    const gap = pauses(soundProfile(pcm, RATE)!).find(([a, b]) => a < 1 && b > 1)!;
    expect(gap[0]).toBeGreaterThan(0.76);
  });

  it('áudio mudo não tem o que medir', () => {
    expect(soundProfile(new Float32Array(RATE), RATE)).toBeNull();
    const words = [w(0.1, 0.4, 'oi')];
    expect(timeWords(words, new Float32Array(RATE), RATE)).toBe(words);
  });
});

describe('tempo de cada palavra acertado pelo som', () => {
  it('com pausa: a palavra de antes acaba onde o som acaba e a de depois começa onde ele começa', () => {
    // O motor adianta "mundo" (1,1 s em vez de 1,4 s) e atrasa o fim de "mais" (1,0 s em vez de 0,78 s).
    const pcm = sound(2.2, [[0.2, 0.6, 'voz'], [0.6, 0.78, 's'], [1.4, 1.9, 'voz']]);
    const [mais, mundo] = timeWords([w(0.16, 1.0, 'mais'), w(1.1, 2.0, 'mundo.')], pcm, RATE);
    expect(mais.start).toBeCloseTo(0.17, 1);
    expect(mais.end).toBeGreaterThanOrEqual(0.78); // o "s" inteiro fica dentro
    expect(mais.end).toBeLessThanOrEqual(0.84);
    expect(mais.glued).toBe(false);
    expect(mundo.start).toBeGreaterThanOrEqual(1.35);
    expect(mundo.start).toBeLessThanOrEqual(1.4); // começa um pouco antes do som, nunca depois
    expect(mundo.end).toBeLessThanOrEqual(1.95);
    expect(mundo.glued).toBe(false);
  });

  it('sem pausa: a divisa encosta no ponto mais baixo do som ali perto e a palavra fica marcada', () => {
    // Duas palavras coladas, com um vale de 0,04 s em 1,0 s; o motor pôs a divisa em 0,92 s.
    const pcm = sound(2, [[0.3, 0.98, 'voz'], [0.98, 1.02, 'fraca'], [1.02, 1.7, 'voz']]);
    const [a, b] = timeWords([w(0.3, 0.92, 'muito'), w(0.92, 1.7, 'mais.')], pcm, RATE);
    expect(a.glued).toBe(true);
    expect(a.end).toBe(b.start);
    expect(a.end).toBeGreaterThanOrEqual(0.98);
    expect(a.end).toBeLessThanOrEqual(1.02);
  });

  it('não procura o vale longe da divisa do motor: no máximo 0,1 s de cada lado', () => {
    const pcm = sound(2, [[0.3, 1.28, 'voz'], [1.28, 1.32, 'fraca'], [1.32, 1.7, 'voz']]);
    const [a] = timeWords([w(0.3, 0.92, 'muito'), w(0.92, 1.7, 'mais.')], pcm, RATE);
    expect(a.glued).toBe(true);
    expect(a.end).toBeLessThanOrEqual(1.03);
  });

  it('as palavras nunca se cruzam nem ficam com tamanho zero', () => {
    const pcm = sound(3, [[1.0, 1.3, 'voz'], [1.8, 2.4, 'voz']]);
    // O motor pôs as duas primeiras dentro do silêncio do começo.
    const out = timeWords([w(0.2, 0.4, 'E'), w(0.4, 0.6, 'aí,'), w(1.7, 2.5, 'gente.')], pcm, RATE);
    for (let i = 0; i < out.length; i++) {
      expect(out[i].end).toBeGreaterThan(out[i].start);
      if (i) expect(out[i].start).toBeGreaterThanOrEqual(out[i - 1].end);
    }
  });
});

describe('trechos curtos e frases completas', () => {
  const talk = (texts: string[], each = 0.3, gap = 0): SpeechWord[] => texts.map((t, i) => w(i * (each + gap), i * (each + gap) + each, t, gap < MIN_PAUSE_S));

  it('fecha no ponto final, na vírgula com 3 palavras ou mais e na pausa de 0,25 s', () => {
    const words = [
      w(0, 0.3, 'Olha,'), w(0.3, 0.6, 'equity'), w(0.6, 0.9, 'é', true), w(0.9, 1.2, 'isso,'),
      w(1.2, 1.5, 'um'), w(1.5, 1.8, 'pedaço', false), w(2.1, 2.4, 'da'), w(2.4, 2.7, 'empresa.'),
      w(3.0, 3.3, 'Simples?'),
    ];
    const got = shortPhrases(words);
    expect(got.map((p) => [p.text, p.ends])).toEqual([
      ['Olha, equity é isso,', 'clause'],
      ['um pedaço', 'pause'],
      ['da empresa.', 'sentence'],
      ['Simples?', 'sentence'],
    ]);
    expect(got[0].start).toBe(0);
    expect(got[0].end).toBe(1.2);
    expect(got[1].glued).toBe(false);
    expect(got[0].words).toHaveLength(4);
  });

  it('fala corrida não passa dos 4 s: divide na última vírgula ou, sem ela, no maior respiro', () => {
    const texts = 'um dois três quatro cinco seis sete oito nove dez onze doze treze catorze quinze dezesseis dezessete dezoito'.split(' ');
    const plain = shortPhrases(talk(texts));
    expect(plain.length).toBeGreaterThan(1);
    for (const p of plain) expect(p.end! - p.start!).toBeLessThanOrEqual(SHORT_PHRASE_S + 1e-9);
    expect(plain[0].ends).toBe('ceiling');
    for (const p of plain) expect(p.words.length).toBeGreaterThan(1);

    // Com um respiro de 0,1 s depois da 9ª palavra, é ali que divide.
    const breath = talk(texts).map((x, i) => (i < 9 ? x : w(x.start + 0.1, x.end + 0.1, x.text, x.glued)));
    expect(shortPhrases(breath)[0].words).toHaveLength(9);

    // Uma vírgula nas duas primeiras palavras não fecha o trecho ("Olha," não fica sozinha), e o teto também não
    // divide nela: o primeiro pedaço teria menos de 1 s.
    const early = shortPhrases(talk(texts.map((t, i) => (i === 1 ? `${t},` : t))))[0];
    expect(early.words.length).toBeGreaterThan(2);
    expect(early.ends).toBe('ceiling');
    // Com palavras mais longas o pedaço até a vírgula já passa de 1 s: é nela que o teto divide.
    const slow = shortPhrases(talk(texts.map((t, i) => (i === 1 ? `${t},` : t)), 0.6))[0];
    expect(slow.text).toBe('um dois,');
    expect(slow.ends).toBe('clause');
  });

  it('frase completa: junta os trechos até o ponto final e diz onde o corte precisa ser ouvido', () => {
    const words = [
      w(0, 0.4, 'Equity'), w(0.4, 0.8, 'é'), w(0.8, 1.2, 'isso,', true), w(1.2, 1.6, 'um'), w(1.6, 2.0, 'pedaço.', false),
      w(2.5, 2.9, 'E'), w(2.9, 3.3, 'vale'), w(3.3, 3.7, 'muito.', true), w(3.7, 4.1, 'Muito'), w(4.1, 4.5, 'mais', false),
    ];
    const phrases = shortPhrases(words);
    const sentences = sentencesOf(phrases);
    expect(sentences.map((s) => [s.start, s.end, s.complete, s.glued])).toEqual([
      [0, 2, true, false],
      [2.5, 3.7, true, true],
      [3.7, 4.5, false, false],
    ]);
    const ai = speechForAi(phrases) as { n: number; de_s: number; ate_s: number; completa: boolean; pausa_depois_s?: number; ouvir_corte?: boolean; trechos: { texto: string; fim: string; ouvir_corte?: boolean; palavras?: unknown[] }[] }[];
    expect(ai[0]).toMatchObject({ n: 1, de_s: 0, ate_s: 2, completa: true, pausa_depois_s: 0.5 });
    expect(ai[0].ouvir_corte).toBeUndefined();
    // A vírgula no meio da frase, sem pausa: cortar ali precisa ser ouvido (e é só proposta).
    expect(ai[0].trechos.map((t) => [t.texto, t.fim, t.ouvir_corte])).toEqual([
      ['Equity é isso,', 'vírgula', true],
      ['um pedaço.', 'frase', undefined],
    ]);
    // Entre a 2ª e a 3ª frase não há pausa.
    expect(ai[1]).toMatchObject({ pausa_depois_s: 0, ouvir_corte: true });
    // A última não acaba em ponto final: a fala parou antes.
    expect(ai[2]).toMatchObject({ completa: false });
    expect(ai[2].pausa_depois_s).toBeUndefined();
    expect(ai[0].trechos[0].palavras).toBeUndefined();
    const withWords = speechForAi(phrases, true) as typeof ai;
    expect(withWords[0].trechos[0].palavras).toEqual([[0, 0.4, 'Equity', 'colada'], [0.4, 0.8, 'é', 'colada'], [0.8, 1.2, 'isso,', 'colada']]);
    expect(withWords[0].trechos[1].palavras).toEqual([[1.2, 1.6, 'um', 'colada'], [1.6, 2, 'pedaço.']]);
  });

  it('sem conferir o som, todo corte pede para ser ouvido', () => {
    const ai = speechForAi(shortPhrases([w(0, 0.5, 'Oi.'), w(1, 1.5, 'Tudo'), w(1.5, 2, 'bem?')])) as { ouvir_corte?: boolean }[];
    expect(ai[0].ouvir_corte).toBe(true);
  });

  it('desloca os tempos e junta duas janelas ouvidas em separado', () => {
    const a = shortPhrases([w(0, 0.5, 'Primeira', true), w(0.5, 1, 'parte', false)]);
    const b = shortPhrases([w(0, 0.5, 'segunda', true), w(0.5, 1, 'parte.', false)]);
    const moved = shiftPhrases(b, 1.05);
    expect(moved[0].start).toBe(1.05);
    expect(moved[0].words[1].end).toBe(2.05);
    expect(shiftPhrases(b, 0)).toBe(b);
    // A fala de uma janela encosta na da outra: a divisa fica marcada como sem pausa.
    const joined = joinHeard(a, moved);
    expect(joined).toHaveLength(2);
    expect(joined[0].glued).toBe(true);
    expect(joined[0].words.at(-1)!.glued).toBe(true);
    // Com pausa entre as duas, nada muda.
    const far: SpeechPhrase[] = joinHeard(a, shiftPhrases(b, 1.5));
    expect(far[0].glued).toBe(false);
  });
});
