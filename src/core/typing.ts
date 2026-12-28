// A digitação (efeitos Digitando e Apagando): cada tecla no tempo dela. Uma conta só diz quantas letras aparecem, o que
// foi digitado errado, qual tecla foi apertada e quando. O desenho (textFx.ts), a caixa que cresce (textBox.ts), o
// teclado de celular (keyboard.ts) e o som das teclas (audio/plan.ts) usam a mesma, então andam sempre juntos.
// Pura e sem sorteio de verdade: o ritmo de gente sai do id da camada, igual na prévia e na exportação.

import type { TextFx, TextFxPick } from './textFx';

/** Só no Digitando: como a digitação anda. */
export interface TypingOptions {
  /** Quantas letras já estão escritas no começo. */
  typed?: number;
  /** Letras por segundo (sem: a duração de sempre, ou a da entrada). */
  rate?: number;
  /** Ritmo de gente: cada letra num tempo um pouco diferente, com uma respirada no espaço. */
  rhythm?: 'human';
  /** Errar e corrigir: escreve `text` no lugar da palavra `word` (1 = a primeira), espera, apaga e escreve a certa. */
  typo?: { word: number; text: string; pause?: number };
  /** Som em cada tecla: o tipo e o volume (dB). */
  keySound?: { kind: KeySoundKind; volume?: number };
  /** O cursor: escondido, a cor (sem: a do texto), a espessura (px) e quanto tempo pisca depois da última letra (s). */
  cursor?: { on?: false; color?: string; width?: number; end?: number };
}
export const TYPING_KEYS = ['typed', 'rate', 'rhythm', 'typo', 'keySound', 'cursor'] as const;
export const TYPING_LIMITS = { typed: [0, 2000], rate: [0.5, 60], pause: [0, 5], volume: [-40, 12], width: [0.5, 60], end: [0, 60] } as const;
export const TYPO_PAUSE = 0.35;
export const TYPO_MAX = 40;
export const CURSOR_END = 0.8;

export type KeySoundKind = 'celular' | 'teclado' | 'maquina';
export const KEY_SOUNDS: { id: KeySoundKind; label: string }[] = [
  { id: 'celular', label: 'Celular' },
  { id: 'teclado', label: 'Teclado' },
  { id: 'maquina', label: 'Máquina de escrever' },
];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const COLOR = /^#[0-9a-f]{6}$/i;

/** O que está errado nas opções da digitação (vazio: tudo certo). null numa opção: volta ao de fábrica. */
export function typingErrors(r: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = [];
  const num = (v: unknown, k: keyof typeof TYPING_LIMITS, name: string) => {
    const [lo, hi] = TYPING_LIMITS[k];
    if (v !== undefined && v !== null && (!isNum(v) || v < lo || v > hi)) out.push(`${prefix}${name} vai de ${lo} a ${hi}.`);
  };
  const only = (v: Record<string, unknown>, keys: string[], name: string) => {
    for (const k of Object.keys(v)) if (!keys.includes(k)) out.push(`${prefix}${name}.${k} não existe (use ${keys.join(', ')}).`);
  };
  num(r.typed, 'typed', 'typed (letras já escritas)');
  num(r.rate, 'rate', 'rate (letras por segundo)');
  if (r.rhythm !== undefined && r.rhythm !== null && r.rhythm !== 'human' && r.rhythm !== 'even') out.push(`${prefix}rhythm: even (igual) ou human (de gente).`);
  const { typo, keySound, cursor } = r;
  if (typo !== undefined && typo !== null) {
    if (!isObj(typo)) out.push(`${prefix}typo deve ser {"word","text","pause"?} ou null.`);
    else {
      only(typo, ['word', 'text', 'pause'], 'typo');
      if (!isNum(typo.word) || typo.word < 1 || !Number.isInteger(typo.word)) out.push(`${prefix}typo.word: qual palavra sai errada (1 = a primeira).`);
      if (typeof typo.text !== 'string' || !typo.text.trim() || typo.text.length > TYPO_MAX) out.push(`${prefix}typo.text: a palavra escrita errada (até ${TYPO_MAX} letras).`);
      num(typo.pause, 'pause', 'typo.pause (s)');
    }
  }
  if (keySound !== undefined && keySound !== null) {
    if (!isObj(keySound)) out.push(`${prefix}keySound deve ser {"kind"?,"volume"?} ou null.`);
    else {
      only(keySound, ['kind', 'volume'], 'keySound');
      if (keySound.kind !== undefined && !KEY_SOUNDS.some((x) => x.id === keySound.kind)) out.push(`${prefix}keySound.kind: ${KEY_SOUNDS.map((x) => x.id).join(', ')}.`);
      num(keySound.volume, 'volume', 'keySound.volume (dB)');
    }
  }
  if (cursor !== undefined && cursor !== null) {
    if (!isObj(cursor)) out.push(`${prefix}cursor deve ser {"on"?,"color"?,"width"?,"end"?} ou null.`);
    else {
      only(cursor, ['on', 'color', 'width', 'end'], 'cursor');
      if (cursor.on !== undefined && cursor.on !== null && typeof cursor.on !== 'boolean') out.push(`${prefix}cursor.on deve ser true ou false.`);
      if (cursor.color !== undefined && cursor.color !== null && (typeof cursor.color !== 'string' || !COLOR.test(cursor.color))) out.push(`${prefix}cursor.color deve ser uma cor #rrggbb.`);
      num(cursor.width, 'width', 'cursor.width (px)');
      num(cursor.end, 'end', 'cursor.end (s)');
    }
  }
  return out;
}

/** As opções lidas do disco (ou de uma mudança), cada uma no limite dela; o que é de fábrica não fica guardado. */
export function normalizeTyping(r: Record<string, unknown>): TypingOptions {
  const out: TypingOptions = {};
  const num = (v: unknown, k: keyof typeof TYPING_LIMITS) => (isNum(v) ? Math.round(Math.min(TYPING_LIMITS[k][1], Math.max(TYPING_LIMITS[k][0], v)) * 100) / 100 : undefined);
  const typed = Math.round(num(r.typed, 'typed') ?? 0);
  if (typed) out.typed = typed;
  const rate = num(r.rate, 'rate');
  if (rate) out.rate = rate;
  if (r.rhythm === 'human') out.rhythm = 'human';
  if (isObj(r.typo) && isNum(r.typo.word) && typeof r.typo.text === 'string' && r.typo.text.trim()) {
    const pause = num(r.typo.pause, 'pause');
    out.typo = { word: Math.max(1, Math.round(r.typo.word)), text: r.typo.text.trim().slice(0, TYPO_MAX), ...(pause !== undefined && pause !== TYPO_PAUSE ? { pause } : {}) };
  }
  if (isObj(r.keySound)) {
    const { kind } = r.keySound;
    const volume = num(r.keySound.volume, 'volume');
    out.keySound = { kind: KEY_SOUNDS.find((x) => x.id === kind)?.id ?? 'celular', ...(volume ? { volume } : {}) };
  }
  if (isObj(r.cursor)) {
    const c = r.cursor;
    const width = num(c.width, 'width');
    const end = num(c.end, 'end');
    const cur: TypingOptions['cursor'] = {
      ...(c.on === false ? { on: false as const } : {}),
      ...(typeof c.color === 'string' && COLOR.test(c.color) ? { color: c.color } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(end !== undefined && end !== CURSOR_END ? { end } : {}),
    };
    if (Object.keys(cur).length) out.cursor = cur;
  }
  return out;
}

/** Junta uma mudança nas opções: a duração e as letras por segundo dizem a mesma coisa, então vale a que veio por último. */
export function mergeTyping(base: Partial<TextFxPick>, patch: Partial<TextFxPick>): Partial<TextFxPick> {
  const out: Record<string, unknown> = { ...base, ...patch };
  if (patch.duration !== undefined && patch.rate === undefined) delete out.rate;
  if (patch.rate && patch.duration === undefined) delete out.duration;
  for (const k of ['cursor', 'keySound', 'typo'] as const) if (isObj(patch[k]) && isObj(base[k])) out[k] = { ...base[k], ...patch[k] };
  return out as Partial<TextFxPick>;
}

// ---------- letras ----------

/** O que só o separador do navegador junta: acento solto, tom de pele, bandeira, família de emoji. */
const JOINED = /[\u0300-\u036f\u200d\u20e3\ufe0f]|[\u{1f3fb}-\u{1f3ff}\u{1f1e6}-\u{1f1ff}\u{e0020}-\u{e007f}]/u;
let segmenter: Intl.Segmenter | null = null;
/** As letras de um texto como se vê: um emoji ou uma letra com acento conta como uma só. */
export function graphemes(text: string): string[] {
  if (!JOINED.test(text)) return Array.from(text);
  segmenter ??= new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });
  return Array.from(segmenter.segment(text), (x) => x.segment);
}
const isSpace = (ch: string) => /^\s+$/.test(ch);
/** Quantas letras o texto tem, sem os espaços. */
export const letterCount = (text: string): number => graphemes(text).filter((ch) => !isSpace(ch)).length;

// ---------- a linha do tempo das teclas ----------

/** Apagar (a tecla), e a de pular linha. */
export const ERASE = '⌫';
export const ENTER = '\n';

/** Uma tecla: quando, qual, e como o texto fica depois dela. */
export interface Stroke {
  /** Segundos do começo do clipe. */
  t: number;
  /** A letra (como está no texto), espaço, ENTER ou ERASE ('' quando o texto não diz qual é). */
  key: string;
  /** Letras certas à vista depois dela. */
  n: number;
  /** O que foi escrito errado depois delas, e se está grudado na última letra certa (o erro é no meio da palavra). */
  wrong: string;
  glue: boolean;
}

/** A digitação num instante. */
export interface TypingClock {
  /** Letras do texto inteiro e as que aparecem agora. */
  total: number;
  shown: number;
  wrong: string;
  glue: boolean;
  /** Já está apagando (a saída). */
  erasing: boolean;
  strokes: Stroke[];
  /** Quantas das teclas já foram. */
  done: number;
  /** Como o texto está antes da primeira tecla. */
  first: Pick<Stroke, 'n' | 'wrong' | 'glue'>;
}

/** Apagar é mais rápido do que escrever. */
const ERASE_COST = 0.55;

interface Beat {
  key: string;
  /** Quanto do tempo (em letras) a tecla leva, e a pausa (s) antes dela. */
  cost: number;
  pause: number;
  n: number;
  wrong: string;
  glue: boolean;
}

/** As teclas de um texto com `chars` letras, na ordem, sem o tempo ainda. */
function beatsOf(pick: TextFxPick, chars: number, text: string, noise: (i: number, salt: number) => number): Beat[] {
  const all = graphemes(text);
  const known = all.filter((ch) => !isSpace(ch)).length === chars;
  const human = pick.rhythm === 'human';
  const vary = (i: number, salt: number, lo: number, hi: number) => (human ? lo + (hi - lo) * noise(i, salt) : 1);
  const letters: { ch: string; before: string; word: number }[] = [];
  if (known) {
    let before = '';
    let word = 0;
    for (const ch of all) {
      if (isSpace(ch)) {
        before = before === ENTER || ch.includes('\n') ? ENTER : ' ';
        continue;
      }
      if (before || !letters.length) word++;
      letters.push({ ch, before, word });
      before = '';
    }
  } else for (let i = 0; i < chars; i++) letters.push({ ch: '', before: '', word: 0 });

  // Errar e corrigir: escreve certo até onde as duas palavras são iguais, e dali em diante, errado.
  let slip = -1;
  let wrong: string[] = [];
  if (pick.typo && known) {
    const a = letters.findIndex((l) => l.word === pick.typo!.word);
    const right = letters.filter((l) => l.word === pick.typo!.word).map((l) => l.ch);
    const typed = graphemes(pick.typo.text);
    let same = 0;
    while (same < right.length && same < typed.length && right[same] === typed[same]) same++;
    if (a >= 0 && same < typed.length) [slip, wrong] = [a + same, typed.slice(same)];
  }

  const out: Beat[] = [];
  const from = Math.min(chars, pick.typed ?? 0);
  const oops = (i: number) => {
    const glue = i > 0 && letters[i - 1].word === pick.typo!.word;
    const soFar = (k: number) => wrong.slice(0, k).join('');
    wrong.forEach((ch, k) => out.push({ key: isSpace(ch) ? ' ' : ch, cost: vary(i + k, 31, 0.65, 1.35), pause: 0, n: i, wrong: soFar(k + 1), glue }));
    wrong.forEach((_, k) => out.push({ key: ERASE, cost: ERASE_COST, pause: k ? 0 : (pick.typo!.pause ?? TYPO_PAUSE), n: i, wrong: soFar(wrong.length - k - 1), glue }));
  };
  for (let i = from; i <= chars; i++) {
    const l = letters[i];
    // O espaço é uma tecla: no ritmo igual ele cabe no meio das duas letras; no de gente tem o tempo dele.
    const gap = l?.before ?? '';
    if (gap && i > 0) out.push({ key: gap, cost: human ? vary(i, 11, 0.55, 1.5) : 0.5, pause: 0, n: i, wrong: '', glue: false });
    if (i === slip) oops(i);
    if (!l) break;
    const breath = human && i > 0 && /[.,!?;:…]$/.test(letters[i - 1].ch) ? 1.6 : 0;
    const twice = human && i > 0 && !gap && letters[i - 1].ch === l.ch ? 0.65 : 1;
    const half = gap && i > 0 && !human && i !== slip ? 0.5 : 1;
    out.push({ key: l.ch, cost: (vary(i, 21, 0.5, 1.5) * twice + breath) * half, pause: 0, n: i + 1, wrong: '', glue: false });
  }
  return out;
}

/** Quanto a digitação leva sem duração guardada: `auto` é o tempo de fábrica para tantas letras. */
export function typingTime(pick: TextFxPick, chars: number, text: string | undefined, auto: (n: number) => number): number {
  const beats = beatsOf({ ...pick, rhythm: undefined }, chars, text ?? '', () => 0);
  if (!beats.length) return 0;
  const cost = beats.reduce((a, b) => a + b.cost, 0);
  const pause = beats.reduce((a, b) => a + b.pause, 0);
  return (pick.rate ? cost / pick.rate : auto(cost)) + pause;
}

/** As letras por segundo de uma digitação que leva `duration` segundos (sem a espera). */
export function typingRate(pick: TextFxPick, chars: number, text: string, duration: number): number {
  const beats = beatsOf({ ...pick, rhythm: undefined }, chars, text, () => 0);
  const pause = beats.reduce((a, b) => a + b.pause, 0);
  return beats.length ? beats.reduce((a, b) => a + b.cost, 0) / Math.max(0.01, duration - Math.min(pause, duration * 0.6)) : (pick.rate ?? 0);
}

/** Os tempos de cada lugar: onde a digitação começa a contar, quanto leva (sem a espera), e a saída (Apagando). */
export interface TypingSpans {
  from: number;
  span: number;
  outStart: number;
  outDur: number;
}

/** Todas as teclas de um texto, com o tempo de cada uma. */
export function strokesOf(fx: TextFx, chars: number, text: string, s: TypingSpans, noise: (i: number, salt: number) => number): { first: TypingClock['first']; strokes: Stroke[]; slack: number[] } {
  const pick = fx.in?.effect === 'typewriter' ? fx.in : null;
  const strokes: Stroke[] = [];
  // A folga de arredondamento de cada tecla: um milionésimo do tempo de uma letra.
  const slack: number[] = [];
  if (pick) {
    const beats = beatsOf(pick, chars, text, noise);
    const cost = beats.reduce((a, b) => a + b.cost, 0) || 1;
    const pause = beats.reduce((a, b) => a + b.pause, 0);
    const kept = Math.min(pause, s.span * 0.6);
    const unit = (s.span - kept) / cost;
    const still = pause > 0 ? kept / pause : 0;
    let done = 0;
    let waited = 0;
    for (const { cost: c, pause: p, ...b } of beats) {
      done += c;
      waited += p * still;
      strokes.push({ t: s.from + waited + done * unit, ...b });
      slack.push(unit * 1e-6);
    }
  }
  if (fx.out?.effect === 'backspace')
    for (let i = chars; i >= 1; i--) {
      strokes.push({ t: s.outStart + s.outDur * (1 - (i - 1) / chars), key: ERASE, n: i - 1, wrong: '', glue: false });
      slack.push((s.outDur / chars) * 1e-6);
    }
  return { first: { n: pick ? Math.min(chars, pick.typed ?? 0) : chars, wrong: '', glue: false }, strokes, slack };
}

/** O estado no instante `local`, das teclas já calculadas. */
export function clockAt(k: ReturnType<typeof strokesOf>, chars: number, local: number, outStart: number): TypingClock {
  let done = 0;
  while (done < k.strokes.length && k.strokes[done].t - k.slack[done] <= local) done++;
  const now = done ? k.strokes[done - 1] : k.first;
  return { total: chars, shown: now.n, wrong: now.wrong, glue: now.glue, erasing: local >= outStart, strokes: k.strokes, done, first: k.first };
}
