// O tempo da fala, palavra por palavra: a parte pura (sem o motor de voz e sem tela).
// O motor (Parakeet) diz que palavra foi dita e mais ou menos quando, em passos de 0,08 s. Medido em gravações
// reais, ele adianta a primeira palavra depois de um silêncio (até 0,45 s) e atrasa o fim da última antes dele
// (0,1 a 0,3 s). Aqui o próprio som acerta esse tempo: onde há pausa de verdade entre duas palavras, a de antes
// acaba onde o som acaba e a de depois começa onde ele começa; onde não há pausa, a divisa encosta no ponto mais
// baixo do som ali perto e a palavra fica marcada como colada na seguinte (um corte ali precisa ser ouvido).
// São duas divisões da mesma fala:
// - trechos curtos (vírgula, pausa de 0,25 s, teto de 4 s): para dizer em que segundo cada coisa é falada;
// - frases completas (até o ponto final): as únicas divisas onde se corta ou se muda um pedaço de lugar.
// As legendas e o ditado não passam por aqui (src/main/parakeet.ts, phrasesFromTokens).

/** Uma palavra (com a pontuação que vem grudada nela) e os tempos, em segundos desde o começo do áudio. */
export interface SpeechWord {
  start: number;
  end: number;
  text: string;
  /** true: não há pausa entre esta palavra e a seguinte, e um corte ali precisa ser ouvido. Ausente: o som não foi conferido. */
  glued?: boolean;
}

/** Por que um trecho curto acabou ali: fim de frase, vírgula, pausa ou o teto de 4 s. */
export type PhraseEnd = 'sentence' | 'clause' | 'pause' | 'ceiling';

/** Um trecho curto da fala e as palavras dele. Sem as peças do motor, o texto inteiro vem num trecho só, sem palavras nem fim. */
export interface SpeechPhrase {
  start: number | null;
  end: number | null;
  text: string;
  words: SpeechWord[];
  ends?: PhraseEnd;
  /** Como a última palavra: não há pausa entre este trecho e o seguinte. */
  glued?: boolean;
}

/** Passo (s) em que o som é medido. */
const HOP_S = 0.01;
/** Pausa (s) que vale como pausa: menos que isso pode ser só o fechamento de um "p", "t" ou "c" no meio de uma palavra. */
export const MIN_PAUSE_S = 0.12;
/** Folga (s) que fica antes de o som começar e depois de ele acabar. */
const PAD_S = 0.03;
/** Até quanto (s) o motor adianta a primeira palavra depois de um silêncio. */
const REACH_S = 0.5;
/** Até onde (s), de cada lado da divisa que o motor deu, se procura a pausa ou o ponto mais baixo do som. */
const NEAR_S = 0.1;
/** Nenhuma palavra fica menor que isto (s). */
const MIN_WORD_S = 0.04;

/** O som em passos de 10 ms: quanto cada passo passa do silêncio (abaixo de 1 é silêncio). */
export interface SoundProfile {
  /** max(volume / limiar, agudos / limiar dos agudos) de cada passo. */
  level: Float32Array;
  hop: number;
}

const percentile = (sorted: Float32Array, p: number) => sorted[Math.floor((sorted.length - 1) * p)] ?? 0;

/**
 * O limiar do silêncio: três vezes o ruído de fundo (os 10% mais baixos), sempre entre 1% e 5% do volume forte
 * (os 2% mais altos). Com música ou ruído alto no fundo nada fica abaixo dele: não há pausa que se possa garantir.
 */
function silenceThreshold(levels: Float32Array): number {
  const sorted = Float32Array.from(levels).sort();
  const floor = percentile(sorted, 0.1);
  const peak = percentile(sorted, 0.98);
  if (!(peak > 1e-5)) return Infinity;
  return Math.max(peak * 0.01, Math.min(floor * 3, peak * 0.05));
}

/**
 * Mede o som duas vezes: o volume e os agudos (a diferença entre uma amostra e a seguinte, que realça "s", "f" e
 * "ch"). Uma consoante fraca quase não tem volume, mas tem agudos: com os dois, o "s" de "mais" não vira silêncio.
 * null: o áudio é mudo ou curto demais para medir.
 */
export function soundProfile(pcm: Float32Array, rate: number): SoundProfile | null {
  const hop = Math.round(rate * HOP_S);
  const n = Math.floor(pcm.length / hop);
  if (n < 5) return null;
  const low = new Float32Array(n);
  const high = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let a = 0;
    let b = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) {
      const x = pcm[i] || 0;
      const d = x - (i > 0 ? pcm[i - 1] || 0 : 0);
      a += x * x;
      b += d * d;
    }
    low[f] = Math.sqrt(a / hop);
    high[f] = Math.sqrt(b / hop);
  }
  const tl = silenceThreshold(low);
  const th = silenceThreshold(high);
  if (!Number.isFinite(tl)) return null;
  const level = new Float32Array(n);
  for (let f = 0; f < n; f++) level[f] = Math.max(low[f] / tl, Number.isFinite(th) ? high[f] / th : 0);
  return { level, hop: hop / rate };
}

/** Os silêncios de 0,12 s ou mais, em segundos: [começo, fim]. */
export function pauses(p: SoundProfile): [number, number][] {
  const out: [number, number][] = [];
  let from = -1;
  for (let f = 0; f <= p.level.length; f++) {
    if (f < p.level.length && p.level[f] < 1) {
      if (from < 0) from = f;
    } else if (from >= 0) {
      if ((f - from) * p.hop >= MIN_PAUSE_S - 1e-9) out.push([from * p.hop, f * p.hop]);
      from = -1;
    }
  }
  return out;
}

/** O ponto mais baixo do som (s) entre t0 e t1, olhando 3 passos de cada vez para um estalo não enganar. */
function lowestPoint(p: SoundProfile, t0: number, t1: number): number | null {
  const a = Math.max(1, Math.ceil(t0 / p.hop));
  const b = Math.min(p.level.length - 2, Math.floor(t1 / p.hop));
  let best = -1;
  let least = Infinity;
  for (let f = a; f <= b; f++) {
    const v = p.level[f - 1] + p.level[f] + p.level[f + 1];
    if (v < least) {
      least = v;
      best = f;
    }
  }
  return best < 0 ? null : (best + 0.5) * p.hop;
}

/**
 * Acerta o tempo das palavras pelo som (ver o começo do arquivo) e marca as coladas na seguinte. Sem som que se
 * possa medir, as palavras voltam como o motor deu, sem a marca.
 */
export function timeWords(words: SpeechWord[], pcm: Float32Array, rate: number): SpeechWord[] {
  const profile = words.length ? soundProfile(pcm, rate) : null;
  if (!profile) return words;
  const quiet = pauses(profile);
  const out = words.map((w) => ({ ...w }));
  const total = pcm.length / rate;
  for (let i = 0; i <= out.length; i++) {
    const left = out[i - 1];
    const right = out[i];
    // A divisa como o motor deu: do fim da palavra de antes ao começo da seguinte (muitas vezes, um ponto só).
    const z0 = left ? left.end : 0;
    const z1 = right ? right.start : total;
    let best: [number, number] | null = null;
    let most = 0;
    for (const q of quiet) {
      if (q[0] > z1 + REACH_S) break;
      const overlap = Math.min(q[1], z1 + NEAR_S) - Math.max(q[0], z0 - NEAR_S);
      // O silêncio não pode cobrir o começo da palavra de antes, nem acabar muito depois do começo da seguinte.
      if (overlap > most && (!left || q[0] > left.start) && (!right || q[1] < right.start + REACH_S)) {
        best = q;
        most = overlap;
      }
    }
    if (best) {
      const mid = (best[0] + best[1]) / 2;
      if (left) {
        left.end = Math.min(best[0] + PAD_S, mid);
        left.glued = false;
      }
      if (right) right.start = Math.max(best[1] - PAD_S, mid);
    } else if (left && right) {
      // Sem pausa: a divisa encosta no ponto mais baixo do som ali perto, e um corte nela precisa ser ouvido.
      const at = lowestPoint(profile, Math.max(left.start + MIN_WORD_S, z0 - NEAR_S), Math.min(right.end - MIN_WORD_S, z1 + NEAR_S));
      if (at !== null) left.end = right.start = at;
      left.glued = true;
    } else if (left) left.glued = false; // a última palavra: o áudio acaba ali
  }
  // A primeira palavra adiantada pode ter ficado toda dentro do silêncio: cada uma começa onde a de antes acabou.
  const cs = (t: number) => Math.round(t * 100) / 100;
  let prevEnd = 0;
  for (const w of out) {
    w.start = cs(Math.max(w.start, prevEnd));
    w.end = cs(Math.max(w.end, w.start + MIN_WORD_S));
    prevEnd = w.end;
  }
  return out;
}

const SENTENCE_END = /[.!?…]["'»)]*$/;
const CLAUSE_END = /[,;:]$/;
/** Nos trechos curtos, a pausa (s) que separa dois e o teto (s) de cada um. */
export const SHORT_PAUSE_S = 0.25;
export const SHORT_PHRASE_S = 4;
/** A vírgula só fecha o trecho que já tem este tanto de palavras: "Olha," não fica sozinha. */
const CLAUSE_MIN_WORDS = 3;

/** O primeiro pedaço de um trecho dividido pelo teto tem pelo menos isto (s): uma palavra não fica sozinha. */
const SPLIT_MIN_S = 1;

/**
 * Onde dividir a fala corrida que passou do teto (o índice da palavra que abre o pedaço seguinte): depois da última
 * vírgula; sem vírgula, no maior respiro entre duas palavras (no empate, o mais perto do fim).
 */
function ceilingSplit(cur: SpeechWord[]): number {
  let comma = -1;
  let at = -1;
  let best = -1;
  for (let i = cur.length - 1; i >= 1; i--) {
    if (cur[i - 1].end - cur[0].start < SPLIT_MIN_S) break;
    if (comma < 0 && CLAUSE_END.test(cur[i - 1].text)) comma = i;
    const gap = cur[i].start - cur[i - 1].end;
    if (gap > best + 1e-9) {
      best = gap;
      at = i;
    }
  }
  return comma > 0 ? comma : at > 0 ? at : cur.length - 1;
}

/**
 * Palavras → trechos curtos, cada um com as suas palavras: para dizer em que segundo cada coisa é falada. O trecho
 * acaba no ponto final, na vírgula (com 3 palavras ou mais), numa pausa de 0,25 s ou aos 4 s. Fala corrida que
 * passa dos 4 s sem nada disso é dividida na última vírgula ou, sem ela, no maior respiro entre duas palavras.
 */
export function shortPhrases(words: SpeechWord[]): SpeechPhrase[] {
  const phrases: SpeechPhrase[] = [];
  let cur: SpeechWord[] = [];
  const emit = (ws: SpeechWord[], ends: PhraseEnd) => {
    const text = ws.map((w) => w.text).join(' ').trim();
    if (!text) return;
    const last = ws.at(-1)!;
    phrases.push({ start: ws[0].start, end: Math.max(last.end, ws[0].start + 0.1), text, words: ws, ends, ...(last.glued !== undefined ? { glued: last.glued } : {}) });
  };
  const endOf = (w: SpeechWord): PhraseEnd => (SENTENCE_END.test(w.text) ? 'sentence' : CLAUSE_END.test(w.text) ? 'clause' : 'pause');
  for (const w of words) {
    if (!w.text) continue;
    const prev = cur.at(-1);
    if (prev && w.start - prev.end >= SHORT_PAUSE_S - 1e-9) {
      emit(cur, 'pause');
      cur = [];
    }
    cur.push(w);
    if (cur.length > 1 && w.end - cur[0].start > SHORT_PHRASE_S) {
      const at = ceilingSplit(cur);
      const head = cur.slice(0, at);
      emit(head, endOf(head.at(-1)!) === 'clause' ? 'clause' : 'ceiling');
      cur = cur.slice(at);
    }
    const ends = endOf(w);
    if (ends === 'sentence' || (ends === 'clause' && cur.length >= CLAUSE_MIN_WORDS)) {
      emit(cur, ends);
      cur = [];
    }
  }
  if (cur.length) emit(cur, endOf(cur.at(-1)!));
  return phrases;
}

/** Uma frase completa: os trechos curtos até o ponto final. Só nas divisas entre frases se corta ou se muda de lugar. */
export interface SpeechSentence {
  start: number;
  end: number;
  phrases: SpeechPhrase[];
  /** true: a frase acaba em ponto final. false: a fala parou (ou o áudio acabou) antes dele. */
  complete: boolean;
  /** Não há pausa entre esta frase e a seguinte: o corte ali precisa ser ouvido. */
  glued?: boolean;
}

/** Trechos curtos → frases completas (até o ponto final). */
export function sentencesOf(phrases: SpeechPhrase[]): SpeechSentence[] {
  const out: SpeechSentence[] = [];
  let cur: SpeechPhrase[] = [];
  const flush = () => {
    if (!cur.length) return;
    const last = cur.at(-1)!;
    out.push({ start: cur[0].start ?? 0, end: last.end ?? last.start ?? 0, phrases: cur, complete: last.ends === 'sentence', ...(last.glued !== undefined ? { glued: last.glued } : {}) });
    cur = [];
  };
  for (const p of phrases) {
    cur.push(p);
    if (p.ends === 'sentence' || p.ends === undefined) flush();
  }
  flush();
  return out;
}

const END_NAME: Record<PhraseEnd, string> = { sentence: 'frase', clause: 'vírgula', pause: 'pausa', ceiling: 'teto' };
const cs = (t: number) => Math.round(t * 100) / 100;

/** Desloca os tempos (s): o trecho ouvido não começa no zero do vídeo. */
export function shiftPhrases(phrases: SpeechPhrase[], by: number): SpeechPhrase[] {
  if (!by) return phrases;
  return phrases.map((p) => ({ ...p, start: p.start === null ? null : cs(p.start + by), end: p.end === null ? null : cs(p.end + by), words: p.words.map((w) => ({ ...w, start: cs(w.start + by), end: cs(w.end + by) })) }));
}

/**
 * Junta os trechos de duas janelas ouvidas em separado. A janela fecha numa pausa, mas em fala corrida fecha no
 * ponto mais quieto que houver: se a fala de uma encosta na da outra, a divisa fica marcada como sem pausa.
 */
export function joinHeard(before: SpeechPhrase[], after: SpeechPhrase[]): SpeechPhrase[] {
  const last = before.at(-1);
  const first = after[0];
  if (last && first && last.end !== null && first.start !== null && first.start - last.end < MIN_PAUSE_S && last.glued === false) {
    const words = last.words.map((w, i) => (i === last.words.length - 1 ? { ...w, glued: true } : w));
    return [...before.slice(0, -1), { ...last, words, glued: true }, ...after];
  }
  return [...before, ...after];
}

/** A regra que vai junto da fala entregue à IA. */
export const SPEECH_RULES =
  'Os trechos servem para dizer em que segundo cada coisa é falada. Para cortar ou mudar um pedaço de lugar, use só as divisas entre frases completas (o "de_s" e o "ate_s" de cada frase). Cortar no fim de um trecho que não fecha a frase (vírgula, pausa ou teto): só como proposta, avisando o usuário de que a frase fica cortada. "ouvir_corte": ali não há pausa entre as palavras; a divisa foi encostada no ponto mais baixo do som, mas um erro de 0,1s pode comer uma letra: avise o usuário de que esse corte precisa ser ouvido. Onde há pausa, o "ate_s" já é onde o som acaba e o "de_s" onde ele começa.';

/**
 * A fala como a IA recebe: frases completas (as divisas de corte), cada uma com os seus trechos curtos (o segundo de
 * cada coisa). Com `withWords`, cada trecho traz as palavras: [começo, fim, texto] e "colada" quando não há pausa
 * entre ela e a seguinte.
 */
export function speechForAi(phrases: SpeechPhrase[], withWords = false): unknown[] {
  const sentences = sentencesOf(phrases);
  return sentences.map((s, i) => {
    const next = sentences[i + 1];
    return {
      n: i + 1,
      de_s: s.start,
      ate_s: s.end,
      completa: s.complete,
      ...(next ? { pausa_depois_s: cs(Math.max(0, next.start - s.end)) } : {}),
      ...(next && s.glued !== false ? { ouvir_corte: true } : {}),
      trechos: s.phrases.map((p, j) => ({
        de_s: p.start,
        ate_s: p.end,
        texto: p.text,
        ...(p.ends ? { fim: END_NAME[p.ends] } : {}),
        ...(j < s.phrases.length - 1 && p.glued !== false ? { ouvir_corte: true } : {}),
        ...(withWords ? { palavras: p.words.map((w) => [w.start, w.end, w.text, ...(w.glued !== false ? ['colada'] : [])]) } : {}),
      })),
    };
  });
}
