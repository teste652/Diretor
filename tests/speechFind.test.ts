import { describe, expect, it } from 'vitest';
import { findSpeech } from '../src/core/speechFind';
import type { SpeechPhrase } from '../src/core/speechTimes';

/** Cada palavra leva 0,4 s; "|" é uma pausa de 1 s e o ponto fecha a frase. */
function said(text: string): SpeechPhrase[] {
  const out: SpeechPhrase[] = [];
  let t = 0;
  let words: SpeechPhrase['words'] = [];
  for (const w of text.split(/\s+/)) {
    if (w === '|') {
      t += 1;
      continue;
    }
    words.push({ start: t, end: t + 0.4, text: w });
    t += 0.4;
    if (/[.,]$/.test(w)) {
      out.push({ start: words[0].start, end: t, text: words.map((x) => x.text).join(' '), words, ends: w.endsWith('.') ? 'sentence' : 'clause' });
      words = [];
    }
  }
  if (words.length) out.push({ start: words[0].start, end: t, text: words.map((x) => x.text).join(' '), words, ends: 'pause' });
  return out;
}
const SERMON = said('Vendo Jesus as multidões, | subiu ao monte e se assentou. | Aproximaram-se os seus discípulos, e ele passou a ensiná-los, dizendo. | Bem-aventurados os humildes de espírito, porque deles é o reino dos céus. | Bem-aventurados os que choram, porque serão consolados.');

describe('achar o trecho pelas palavras', () => {
  it('do começo ao fim que a pessoa disse, com os pedaços de voz contados da cena', () => {
    const r = findSpeech(SERMON, 'subiu ao monte', 'passou a ensiná-los');
    expect(r).toMatchObject({ found: true, text: 'subiu ao monte e se assentou. Aproximaram-se os seus discípulos, e ele passou a ensiná-los,' });
    if (!r.found) return;
    expect(r.start).toBeCloseTo(2.5, 1);
    expect(r.speech).toHaveLength(2);
    expect(r.speech[0][0]).toBeCloseTo(0.1, 1);
    expect(r.speech.at(-1)![1]).toBeLessThanOrEqual(r.end - r.start + 0.01);
    // Cada palavra no mesmo relógio, para as nuvens que brilham com a voz.
    expect(r.words).toHaveLength(r.text.split(' ').length);
    expect(r.words[0][0]).toBeCloseTo(r.speech[0][0], 2);
  });
  it('sem o fim, vai até o ponto final', () => {
    expect(findSpeech(SERMON, 'vendo Jesus as multidões')).toMatchObject({ found: true, text: 'Vendo Jesus as multidões, subiu ao monte e se assentou.' });
  });
  it('de memória, sem acento e com palavra trocada', () => {
    expect(findSpeech(SERMON, 'e ai Jesus subiu no monte', 'os discipulos dele')).toMatchObject({ found: true });
    expect(findSpeech(SERMON, 'aproximaram se os discipulos', 'passou a ensinar eles dizendo')).toMatchObject({ found: true, text: 'Aproximaram-se os seus discípulos, e ele passou a ensiná-los, dizendo.' });
  });
  it('o começo repetido: o fim decide qual é', () => {
    expect(findSpeech(SERMON, 'bem-aventurados os', 'serão consolados')).toMatchObject({ found: true, text: 'Bem-aventurados os que choram, porque serão consolados.' });
    const r = findSpeech(SERMON, 'bem-aventurados os');
    expect(r.found && r.others).toHaveLength(1);
  });
  it('o que não foi dito não vira um lugar qualquer', () => {
    expect(findSpeech(SERMON, 'Moisés abriu o mar vermelho')).toEqual({ found: false, missing: 'start' });
    expect(findSpeech(SERMON, 'subiu ao monte', 'e o barco afundou')).toEqual({ found: false, missing: 'end' });
    expect(findSpeech([], 'qualquer coisa')).toEqual({ found: false, missing: 'start' });
  });
});
