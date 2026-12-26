// Legendar pela fala: a parte pura (sem modelo e sem tela). De onde vem a fala na linha do tempo, onde
// cortar o áudio em janelas de até 28 s para o motor de voz (sempre numa pausa), a limpeza do que ele escreve
// e a divisão em legendas curtas com os tempos certos, prontas para editar uma a uma.
// A transcrição em si (o Parakeet local, no processo principal) é pedida em src/renderer/autoCaptions.ts.

import { audibleClips } from './audio/plan';
import { captionWords, tallCaptionY, wordWeights } from './captions';
import { type CaptionClip, type MediaClip, type Project, type TextStyle, isVoiceClip, projectDuration } from './model';
import type { Op } from './operations';
import { speedOf, toSourceEven as toSource } from './speed';
import { MIN_DURATION, round, snapToFrame } from './time';

/** Taxa que o Whisper lê (mono). */
export const STT_RATE = 16000;
/** Um quadro de análise do volume: 20 ms. */
export const FRAME = 320;
const FRAME_S = FRAME / STT_RATE;
/** Janela mais longa entregue ao Whisper (ele lê 30 s por vez; a folga evita cortar a última palavra). */
export const WINDOW_MAX_S = 28;
/** Mais longo que isso não se legenda de uma vez (memória: 16 kHz × 4 bytes por amostra). */
export const MAX_RANGE_S = 60 * 60;

/**
 * Um pedaço de mídia que soa na linha do tempo: tocando em `start` por `duration` segundos, a partir de `in` no
 * arquivo. Com `speed` (clipe acelerado ou em câmera lenta), o arquivo anda `speed` segundos a cada segundo da linha do
 * tempo: o pedaço gasta `duration × speed` segundos do arquivo.
 */
export interface SpeechSpan {
  path: string;
  start: number;
  in: number;
  duration: number;
  speed?: number;
}

/** Segundos do arquivo que o pedaço gasta. */
const sourceDuration = (s: SpeechSpan): number => s.duration * (s.speed ?? 1);

/**
 * O som que vira legenda no trecho [t0, t1] da linha do tempo: a voz (o som dos vídeos, como no "Cortar
 * respirações"); sem vídeo com som, a faixa Música (uma narração importada como áudio). Só o que soa:
 * sem mudo, com a faixa visível e com volume.
 */
export function speechSpans(p: Project, t0: number, t1: number): { spans: SpeechSpan[]; fromMusic: boolean } {
  const media = new Map(p.media.map((m) => [m.id, m.path]));
  const all = audibleClips(p);
  const voice = all.filter((c) => isVoiceClip(p, c));
  const fromMusic = !voice.length;
  const spans: SpeechSpan[] = [];
  for (const c of (fromMusic ? all : voice) as MediaClip[]) {
    const a = Math.max(t0, c.start);
    const b = Math.min(t1, c.start + c.duration);
    const path = media.get(c.mediaId);
    if (!path || b - a < 0.05) continue;
    const speed = speedOf(c);
    spans.push({ path, start: round(a), in: round(toSource(c, a)), duration: round(b - a), ...(speed !== 1 ? { speed } : {}) });
  }
  spans.sort((x, y) => x.start - y.start);
  return { spans, fromMusic: fromMusic && spans.length > 0 };
}

/**
 * Um trecho de um arquivo lido de uma vez pelo ffmpeg (`duration` segundos do arquivo a partir de `from`), e os pedaços
 * da linha do tempo que saem dele. Com `speed`, o ffmpeg já entrega o som esticado como ele toca (sem mudar o tom), e o
 * bloco é de um pedaço só.
 */
export interface AudioBlock {
  path: string;
  from: number;
  duration: number;
  spans: SpeechSpan[];
  speed?: number;
}

/**
 * Junta os pedaços do mesmo arquivo que ficam perto no arquivo (menos de `gap` s entre eles): um vídeo cortado em
 * 300 pedaços vira poucas leituras do ffmpeg, não 300.
 */
export function audioBlocks(spans: SpeechSpan[], gap = 20): AudioBlock[] {
  const byPath = new Map<string, SpeechSpan[]>();
  for (const s of spans) byPath.set(s.path, [...(byPath.get(s.path) ?? []), s]);
  const out: AudioBlock[] = [];
  for (const [path, list] of byPath) {
    const sorted = [...list].sort((a, b) => a.in - b.in);
    let cur: AudioBlock | null = null;
    for (const s of sorted) {
      // Pedaço com velocidade: uma leitura só dele, já na velocidade da linha do tempo.
      if (s.speed !== undefined && s.speed !== 1) {
        out.push({ path, from: s.in, duration: round(sourceDuration(s)), spans: [s], speed: s.speed });
        continue;
      }
      const end = s.in + s.duration;
      if (cur && s.in - (cur.from + cur.duration) <= gap) {
        cur.duration = round(Math.max(cur.from + cur.duration, end) - cur.from);
        cur.spans.push(s);
      } else {
        cur = { path, from: s.in, duration: s.duration, spans: [s] };
        out.push(cur);
      }
    }
  }
  return out;
}

/** Assinatura dos pedaços (para saber se o vídeo mudou enquanto a fala era transcrita). */
export const spansKey = (spans: SpeechSpan[]): string => spans.map((s) => `${s.path}@${s.start}+${s.in}/${s.duration}${s.speed ? `x${s.speed}` : ''}`).join('|');

/** Volume (RMS) de cada quadro de 20 ms. */
export function frameLevels(audio: Float32Array): Float32Array {
  const n = Math.ceil(audio.length / FRAME);
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const a = f * FRAME;
    const b = Math.min(audio.length, a + FRAME);
    let sum = 0;
    for (let i = a; i < b; i++) sum += audio[i] * audio[i];
    out[f] = Math.sqrt(sum / Math.max(1, b - a));
  }
  return out;
}

/**
 * Acima de quanto um quadro tem som: três vezes o ruído de fundo (o volume dos 10% mais baixos), sem passar
 * de um quinto do pico (um tom constante ou fala com música de fundo contam como som). Tudo quase mudo: Infinity.
 */
export function soundThreshold(levels: Float32Array): number {
  if (!levels.length) return Infinity;
  const sorted = Float32Array.from(levels).sort();
  const floor = sorted[Math.floor((sorted.length - 1) * 0.1)];
  const peak = sorted[Math.floor((sorted.length - 1) * 0.98)];
  if (peak < 0.003) return Infinity;
  return Math.max(0.002, Math.min(floor * 3, peak * 0.2));
}

/**
 * Janelas (segundos, do começo do áudio) que o Whisper lê, uma por vez: cada uma começa um pouco antes do som,
 * fecha numa pausa longa (2 s) ou, chegando a 28 s, no ponto mais quieto entre 10 s e 28 s. O silêncio entre
 * elas fica de fora (é nele que o Whisper inventa frases). Janelas com menos de 0,3 s de som (um estalo) saem.
 */
export function speechWindows(levels: Float32Array, thr = soundThreshold(levels)): [number, number][] {
  const n = levels.length;
  const PAD = Math.round(0.25 / FRAME_S);
  const LONG_GAP = Math.round(2 / FRAME_S);
  const MAX = Math.round(WINDOW_MAX_S / FRAME_S);
  const MIN_CUT = Math.round(10 / FRAME_S);
  const MIN_SOUND = Math.round(0.3 / FRAME_S);
  const loud = (f: number) => levels[f] > thr;
  const nextLoud = (from: number) => {
    for (let f = Math.max(0, from); f < n; f++) if (loud(f)) return f;
    return -1;
  };
  const out: [number, number][] = [];
  let prevEnd = 0;
  let i = nextLoud(0);
  while (i !== -1) {
    const s = Math.max(prevEnd, i - PAD);
    let last = i;
    let end = -1;
    for (let j = i; j < n; j++) {
      if (loud(j)) last = j;
      else if (j - last >= LONG_GAP) {
        end = last + 1 + PAD;
        break;
      }
      if (j - s >= MAX) {
        end = quietest(levels, s + MIN_CUT, j);
        break;
      }
    }
    if (end === -1) end = Math.min(n, last + 1 + PAD);
    end = Math.min(n, Math.max(end, s + 1));
    let sound = 0;
    for (let f = s; f < end; f++) if (loud(f)) sound++;
    if (sound >= MIN_SOUND) out.push([round(s * FRAME_S), round(end * FRAME_S)]);
    prevEnd = end;
    i = nextLoud(end);
  }
  return out;
}

/** O quadro mais quieto em [a, b) (média de 100 ms ao redor; no empate, o mais tarde). */
function quietest(levels: Float32Array, a: number, b: number): number {
  let best = b;
  let bestV = Infinity;
  for (let f = a; f < b; f++) {
    let sum = 0;
    let k = 0;
    for (let g = Math.max(0, f - 2); g <= Math.min(levels.length - 1, f + 2); g++) (sum += levels[g]), k++;
    const v = sum / Math.max(1, k);
    if (v <= bestV) (bestV = v), (best = f);
  }
  return best;
}

/** O trecho [t0, t1] (segundos) não tem som nenhum acima do limite. */
export function silentBetween(levels: Float32Array, thr: number, t0: number, t1: number): boolean {
  const a = Math.max(0, Math.floor(t0 / FRAME_S));
  const b = Math.min(levels.length, Math.ceil(t1 / FRAME_S));
  for (let f = a; f < b; f++) if (levels[f] > thr) return false;
  return true;
}

/** O que o Whisper devolve para uma janela: tempos desde o começo dela (o fim pode faltar na última frase). */
export interface RawSegment {
  start: number | null;
  end: number | null;
  text: string;
}

/** Uma frase (ou uma legenda) com os tempos já na linha do tempo. */
export interface Phrase {
  start: number;
  end: number;
  text: string;
}

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** Texto limpo: sem notas musicais, sem [Música]/(risos), sem espaços repetidos. */
export function cleanSpeechText(text: string): string {
  return text
    .replace(/[♪♫🎵🎶]/gu, ' ')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:…])/g, '$1')
    .trim();
}

/** Frases que o Whisper inventa em silêncio ou música (créditos de legenda dos dados de treino dele). */
const HALLUCINATIONS = [/amara\.?org/, /legendas? (pela|por|da) comunidade/, /legendad[oa]s? (por|pela)/, /legendas? por /, /transcri(cao|to|ta) (por|pela)/, /subtitulos/, /www\.|\.com\b/];

/** Sem nada para ler (só pontuação) ou crédito inventado. */
export function isJunkText(text: string): boolean {
  const t = plain(text);
  if (!/[a-z0-9]/.test(t)) return true;
  return HALLUCINATIONS.some((re) => re.test(t));
}

/** Uns 14 caracteres por segundo: quanto dura uma frase sem fim marcado. */
const CHARS_PER_S = 14;

/**
 * As frases de uma janela, nos tempos da linha do tempo (`offset` = onde a janela começa nela; a janela dura
 * `length` s). Limpa o texto, tira as vazias e inventadas, dá fim às que vieram sem e mantém tudo dentro da janela.
 */
export function windowPhrases(raw: RawSegment[], offset: number, length: number): Phrase[] {
  const local: Phrase[] = [];
  const items = raw.map((r) => ({ ...r, text: cleanSpeechText(r.text ?? '') })).filter((r) => r.text && !isJunkText(r.text));
  items.forEach((r, k) => {
    const start = Math.min(length, Math.max(0, r.start ?? local.at(-1)?.end ?? 0));
    const nextStart = items[k + 1]?.start ?? null;
    const guess = start + Math.max(0.8, r.text.length / CHARS_PER_S);
    let end = r.end ?? Math.min(guess, nextStart ?? length);
    end = Math.min(length, Math.max(end, start + 0.3));
    if (end <= start) return;
    local.push({ start, end, text: r.text });
  });
  return local.map((p) => ({ text: p.text, start: round(offset + p.start), end: round(offset + p.end) }));
}

/** Tira repetições seguidas (o Whisper às vezes repete a mesma frase em laço). */
export function dropRepeats(phrases: Phrase[]): Phrase[] {
  const out: Phrase[] = [];
  for (const p of phrases) {
    const prev = out.at(-1);
    if (prev && plain(prev.text) === plain(p.text) && p.start - prev.end < 1) {
      prev.end = Math.max(prev.end, p.end);
      continue;
    }
    out.push({ ...p });
  }
  return out;
}

export interface CueOptions {
  /** Letras por legenda, no máximo (uma ou duas linhas curtas, boas de ler no celular). */
  maxChars: number;
  /** Segundos por legenda, no máximo. */
  maxDur: number;
  /** Segundos por legenda, no mínimo (quando há espaço até a próxima). */
  minDur: number;
  /** Pausa menor que isso entre duas legendas: a primeira fica até a segunda entrar (sem piscar). */
  holdGap: number;
}
export const CUE_DEFAULTS: CueOptions = { maxChars: 38, maxDur: 3.5, minDur: 0.7, holdGap: 0.4 };

const ENDS_SENTENCE = /[.!?…]["”']?$/;
/** Palavras que ligam a seguinte (artigos, preposições, conjunções): ficam com ela na mesma legenda. */
const WEAK = new Set(
  'o a os as um uma uns umas de do da dos das em no na nos nas com para pra pro por pelo pela ao aos e ou que se como mas meu minha seu sua teu tua nosso nossa esse essa este esta isso eu voce tu ele ela nao mais muito bem so ja'.split(' '),
);
const ENDS_CLAUSE = /[,;:]$/;

/**
 * Uma frase vira legendas curtas: as palavras dividem o tempo da frase pelo tamanho de cada uma (o mesmo
 * peso do karaokê) e quebram em tamanhos parecidos, de preferência depois de ponto ou vírgula.
 */
export function splitPhrase(p: Phrase, o: CueOptions = CUE_DEFAULTS): Phrase[] {
  const words = captionWords(p.text);
  if (!words.length) return [];
  const w = wordWeights(words);
  const total = w.reduce((a, b) => a + b, 0);
  const span = Math.max(0, p.end - p.start);
  const at: number[] = [];
  let acc = 0;
  for (const x of w) {
    at.push(p.start + (acc / total) * span);
    acc += x;
  }
  at.push(p.end);
  const chars = p.text.length;
  const parts = Math.max(Math.ceil(chars / o.maxChars), Math.ceil(span / o.maxDur), 1);
  const target = Math.min(o.maxChars, Math.ceil(chars / parts) + 4);
  const groups: [number, number][] = [];
  let first = 0;
  const len = (a: number, b: number) => words.slice(a, b).join(' ').length;
  for (let i = 0; i < words.length; i++) {
    if (i > first && (len(first, i + 1) > target || at[i + 1] - at[first] > o.maxDur)) {
      // Não termina em "o", "de", "com"...: a palavrinha desce para a legenda seguinte, junto do que ela liga.
      let cut = i;
      while (cut - first > 2 && WEAK.has(plain(words[cut - 1]).replace(/[^a-z]/g, '')) && !/[,;:.!?…]$/.test(words[cut - 1])) cut--;
      groups.push([first, cut]);
      first = cut;
    }
    const size = len(first, i + 1);
    if (i < words.length - 1 && ((ENDS_SENTENCE.test(words[i]) && size >= 10) || (ENDS_CLAUSE.test(words[i]) && size >= target * 0.55))) {
      groups.push([first, i + 1]);
      first = i + 1;
    }
  }
  if (first < words.length) groups.push([first, words.length]);
  // Uma palavrinha sozinha no fim junta com a legenda de antes, se couber.
  const last = groups.at(-1)!;
  if (groups.length > 1 && last[1] - last[0] === 1 && words[last[0]].length <= 6) {
    const prev = groups[groups.length - 2];
    if (len(prev[0], last[1]) <= o.maxChars + 6 && at[last[1]] - at[prev[0]] <= o.maxDur) {
      prev[1] = last[1];
      groups.pop();
    }
  }
  return groups.map(([a, b]) => ({ start: at[a], end: at[b], text: words.slice(a, b).join(' ') }));
}

/**
 * As legendas finais, na ordem: sem se sobrepor, cada uma com um mínimo de tempo na tela (se houver espaço),
 * presas à seguinte quando a pausa é curta, no quadro certo do projeto e dentro de [t0, t1].
 */
export function cuesFromPhrases(phrases: Phrase[], fps: number, t0: number, t1: number, o: CueOptions = CUE_DEFAULTS): Phrase[] {
  const cues = phrases
    .flatMap((p) => splitPhrase(p, o))
    .map((c) => ({ ...c, start: Math.max(t0, c.start), end: Math.min(t1, c.end) }))
    .filter((c) => c.end > c.start)
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    const next = cues[i + 1];
    const limit = next ? next.start : t1;
    if (c.end > limit) c.end = limit;
    if (c.end - c.start < o.minDur) c.end = Math.min(limit, c.start + o.minDur);
    if (next && next.start - c.end < o.holdGap) c.end = next.start;
  }
  const frame = 1 / fps;
  const out: Phrase[] = [];
  for (const c of cues) {
    const start = round(Math.max(snapToFrame(c.start, fps), out.at(-1)?.end ?? -Infinity));
    let end = round(snapToFrame(c.end, fps));
    if (end - start < Math.max(MIN_DURATION, frame) - 1e-6) end = round(start + frame);
    if (end > t1 + 1e-6 || end - start < MIN_DURATION - 1e-6) continue;
    out.push({ start, end, text: c.text });
  }
  return out;
}

/** As legendas que já ocupam o trecho [t0, t1] (estas saem quando as da fala entram). */
export function captionsIn(p: Project, t0: number, t1: number): CaptionClip[] {
  return p.clips.filter((c): c is CaptionClip => c.kind === 'caption' && c.start < t1 - 1e-6 && c.start + c.duration > t0 + 1e-6).sort((a, b) => a.start - b.start);
}

/**
 * As operações que trocam as legendas do trecho pelas da fala, num passo só do desfazer. As novas herdam o
 * modelo, o estilo e a altura da primeira legenda que já existia (o "Em todas" da pessoa continua valendo).
 */
export function autoCaptionOps(p: Project, cues: Phrase[], t0: number, t1: number, newId: () => string): Op[] {
  const old = captionsIn(p, t0, t1);
  const tpl = old[0] ?? p.clips.find((c): c is CaptionClip => c.kind === 'caption');
  const ops: Op[] = old.map((c) => ({ op: 'removeClip', clipId: c.id }));
  const y = tpl?.props.y && !tpl.props.y.keyframes.length ? tpl.props.y.value : null;
  // Onde a legenda nova já nasce (no vídeo em pé, um pouco abaixo do meio): só muda a altura se a de antes era outra.
  const born = tallCaptionY(p.settings.width, p.settings.height);
  for (const c of cues) {
    const id = newId();
    ops.push({
      op: 'addClip',
      clip: {
        kind: 'caption',
        id,
        start: c.start,
        duration: round(c.end - c.start),
        text: c.text,
        ...(tpl ? { preset: tpl.preset, style: { ...tpl.style } as Partial<TextStyle> } : {}),
      },
    });
    if (y !== null && y !== born) ops.push({ op: 'setProperty', clipId: id, prop: 'y', value: y });
  }
  return ops;
}

/** O trecho que se legenda: o marcado (I e O) ou o projeto inteiro. */
export function captionRange(p: Project, marked: [number, number] | null): [number, number] {
  if (marked) return [round(marked[0]), round(marked[1])];
  return [0, round(projectDuration(p))];
}
