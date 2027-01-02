// "De 'e Jesus subiu ao monte' até 'e os ensinava'": acha na fala ouvida o pedaço que a pessoa aponta com palavras. Ela
// escreve de memória e a voz às vezes ouve errado, então as palavras não precisam ser idênticas nem estar todas lá.

import type { SpeechPhrase, SpeechWord } from './speechTimes';

const fold = (s: string): string[] => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
/** 1 = a mesma palavra; 0 = outra. "ensinava" e "ensinavam" quase não perdem. */
function alike(a: string, b: string): number {
  if (a === b) return 1;
  if (Math.min(a.length, b.length) < 3) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  const s = 1 - row[b.length] / Math.max(a.length, b.length);
  return s >= 0.6 ? s : 0;
}
/** O que vale achar cada palavra: "e", "o", "de" aparecem em todo lugar. */
const weight = (w: string): number => (w.length <= 2 ? 0.35 : w.length === 3 ? 0.6 : 1);
/** Abaixo disto, não é o trecho: melhor perguntar que pôr a cena no lugar errado. */
const ENOUGH = 0.6;
const LISTED = 3;

interface Token { text: string; word: number }
interface Hit { first: number; last: number; score: number }

/** Onde a frase aparece (palavras da fala, da primeira à última que bateu), da que mais bate para a que menos bate. */
function hitsOf(tokens: readonly Token[], said: string): Hit[] {
  const want = fold(said);
  if (!want.length) return [];
  const total = want.reduce((s, w) => s + weight(w), 0);
  const span = want.length + Math.max(2, Math.ceil(want.length * 0.4));
  const all: Hit[] = [];
  for (let at = 0; at < tokens.length; at++) {
    const near = tokens.slice(at, at + span);
    // A maior soma de palavras parecidas, na mesma ordem.
    const best = Array.from({ length: want.length + 1 }, () => new Float64Array(near.length + 1));
    for (let i = 1; i <= want.length; i++) for (let j = 1; j <= near.length; j++) best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], best[i - 1][j - 1] + alike(want[i - 1], near[j - 1].text) * weight(want[i - 1]));
    let [i, j] = [want.length, near.length];
    const used: number[] = [];
    while (i > 0 && j > 0) {
      if (best[i][j] === best[i - 1][j]) i--;
      else if (best[i][j] === best[i][j - 1]) j--;
      else used.unshift(near[--j].word), i--;
    }
    // Começar na primeira palavra que bate, e quanto mais junto, melhor.
    if (!used.length || used[0] !== near[0].word) continue;
    const loose = Math.max(0, used.at(-1)! - used[0] + 1 - want.length);
    all.push({ first: used[0], last: used.at(-1)!, score: best[want.length][near.length] / total - loose * 0.02 });
  }
  all.sort((a, b) => b.score - a.score || a.first - b.first);
  const out: Hit[] = [];
  for (const h of all) if (out.every((o) => h.first > o.last || h.last < o.first)) out.push(h);
  return out.filter((h) => h.score >= ENOUGH);
}

const cs = (v: number): number => Math.round(v * 100) / 100;
const textOf = (words: readonly SpeechWord[], a: number, b: number): string => words.slice(a, b + 1).map((w) => w.text).join(' ');

export type FoundSpeech =
  | {
      found: true;
      /** Segundos da fala ouvida, com uma folga pequena quando há pausa. */
      start: number;
      end: number;
      /** O que é dito do começo ao fim. */
      text: string;
      /** Os pedaços com voz, em segundos desde `start` (o campo speech de addScene). */
      speech: [number, number][];
      /** Cada palavra, no mesmo relógio: é por elas que as nuvens da cena "vozDoCeu" brilham. */
      words: [number, number][];
      /** Outros lugares em que o começo também aparece. */
      others: { start: number; text: string }[];
    }
  | { found: false; missing: 'start' | 'end' };

/** O pedaço da fala que vai de `from` até `to` (sem `to`: até o fim da frase em que `from` está). */
export function findSpeech(phrases: readonly SpeechPhrase[], from: string, to?: string): FoundSpeech {
  const words: SpeechWord[] = [];
  const ends: number[] = [];
  for (const p of phrases) {
    words.push(...p.words);
    if (p.ends === 'sentence' && p.words.length) ends.push(words.length - 1);
  }
  const tokens = words.flatMap((w, word): Token[] => fold(w.text).map((text) => ({ text, word })));
  const starts = hitsOf(tokens, from);
  if (!starts.length) return { found: false, missing: 'start' };
  const close = starts.filter((h) => h.score >= starts[0].score - 0.08);
  const wanted = to && fold(to).length ? to : null;
  let first = close[0];
  let last = ends.find((e) => e >= first.last) ?? words.length - 1;
  if (wanted) {
    // Com o começo repetido no vídeo, vale o que tem o fim mais perto depois dele.
    const pairs = close.flatMap((h) => {
      const list = hitsOf(tokens.filter((t) => t.word >= h.first), wanted).filter((e) => e.last >= h.first);
      if (!list.length) return [];
      const good = list.filter((e) => e.score >= list[0].score - 0.08).sort((a, b) => a.last - b.last)[0];
      return [{ h, e: good }];
    });
    if (!pairs.length) return { found: false, missing: 'end' };
    pairs.sort((a, b) => b.h.score + b.e.score - (a.h.score + a.e.score) || a.e.last - a.h.first - (b.e.last - b.h.first));
    first = pairs[0].h;
    last = pairs[0].e.last;
  }
  const a = first.first;
  const before = words[a - 1]?.end ?? -Infinity;
  const after = words[last + 1]?.start ?? Infinity;
  const start = cs(Math.max(0, words[a].start - Math.min(0.1, Math.max(0, words[a].start - before) / 2)));
  const end = cs(words[last].end + Math.min(0.25, Math.max(0, after - words[last].end) / 2));
  const speech: [number, number][] = [];
  for (const w of words.slice(a, last + 1)) {
    const [s, e] = [cs(w.start - start), cs(w.end - start)];
    const prev = speech.at(-1);
    if (prev && s - prev[1] < 0.3) prev[1] = Math.max(prev[1], e);
    else if (e > s) speech.push([s, e]);
  }
  return { found: true, start, end, text: textOf(words, a, last), speech, words: words.slice(a, last + 1).slice(0, 400).map((w): [number, number] => [cs(w.start - start), cs(w.end - start)]).filter(([s, e]) => e > s), others: close.filter((h) => h !== first).slice(0, LISTED).map((h) => ({ start: words[h.first].start, text: textOf(words, h.first, Math.min(words.length - 1, h.last + 4)) })) };
}
