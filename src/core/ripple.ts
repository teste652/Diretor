// Planejador puro dos cortes: apagar trechos da linha do tempo em todas as faixas
// e o ripple de aparar um vídeo. Só devolve operações primitivas, na ordem em que
// devem ser aplicadas, e nunca altera o projeto. De operations.ts vêm só tipos:
// é operations.ts que usa este módulo na expansão.
//
// A faixa Música não entra no ripple do vídeo: apagar, aparar, inserir ou mudar a
// velocidade de um vídeo não corta, não encurta e não empurra a música (o vídeo
// pode estar casado com as batidas dela). Ela só muda quando se mexe nela.
//
// O áudio separado de um vídeo (faixa Áudio) se edita separado do vídeo e fica como a música: apagar, aparar, congelar,
// colar ou mudar a velocidade de um vídeo não o corta, não o divide e não o empurra (com pedaços do áudio já cortados,
// empurrar uns e outros não jogaria um por cima do outro). Só apagar trechos da linha do tempo inteira (Apagar trecho,
// Cortar respirações, a IA) corta os dois juntos.

import { groupMembers, isGroup } from './attach';
import { type Clip, type Project, type VideoClip, isMusicClip, isSoundClip, isVoiceAudio, newId } from './model';
import type { Op, TrimEdge } from './operations';
import { EPS, MIN_DURATION, SAME_T, round } from './time';

/** Trecho [início, fim] em segundos da linha do tempo. */
export type TimeRange = [number, number];

/** Máximo de trechos numa removeRanges. */
export const MAX_RANGES = 500;

export interface RippleOptions {
  /** Clipe que fica de fora: não é cortado nem anda (o vídeo que está sendo aparado). */
  exclude?: string;
  /** Leva a borda do trecho até a borda do vídeo quando sobraria um pedaço curto demais (padrão: true). */
  extend?: boolean;
  /**
   * A faixa Música no corte. "keep" (padrão): fica inteira e no lugar. "shorten": acompanha o corte encurtando no
   * fim, sem pular (cortar respirações: a música continua acabando junto com a fala). "cut": perde o trecho como o
   * vídeo (exportar só um trecho: a música que toca é a daquele trecho).
   */
  music?: 'keep' | 'shorten' | 'cut';
  /**
   * O áudio separado de um vídeo (faixa Áudio). "cut" (padrão): perde o trecho como o vídeo (apagar um trecho da linha
   * do tempo inteira). "keep": fica inteiro e no lugar, como a música, porque o corte é só do vídeo (apagar ou aparar
   * um vídeo, fechar o buraco dele).
   */
  voice?: 'cut' | 'keep';
}

/** Som que não anda nem é cortado quando se mexe num vídeo: a Música e o áudio separado dos vídeos (faixa Áudio). */
const soundStays = (p: Project, c: Clip) => isMusicClip(p, c) || isVoiceAudio(p, c);

/** Menor que o pedaço mínimo (com folga para o arredondamento). */
const short = (d: number) => d < MIN_DURATION - EPS;

/** Início e fim do clipe; o fim no grid de 1 ms, sem o resíduo da soma. */
const bounds = (c: Clip): TimeRange => [c.start, round(c.start + c.duration)];

/** O trecho toca o clipe que vai de `s` a `e`. */
const touches = ([a, b]: TimeRange, s: number, e: number) => a < e - EPS && b > s + EPS;

/** Ordena e junta os trechos que se sobrepõem ou deixariam entre si um vão menor que o pedaço mínimo. */
function merged(ranges: TimeRange[]): TimeRange[] {
  const out: TimeRange[] = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && short(a - last[1])) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * Trechos prontos para cortar: no grid de 1 ms, ordenados e unidos. Com `extend`,
 * a borda que deixaria um pedaço de vídeo menor que o mínimo vai até a borda do
 * vídeo (até 10 passadas, porque uma borda nova pode encostar em outro vídeo).
 */
export function normalizeRanges(p: Project, ranges: TimeRange[], opts: RippleOptions = {}): TimeRange[] {
  let out = merged(ranges.map(([a, b]): TimeRange => [round(Math.max(0, a)), round(b)]).filter(([a, b]) => b - a > EPS));
  if (opts.extend === false) return out;
  const vids = p.clips.filter((c) => c.kind === 'video' && c.id !== opts.exclude).map(bounds);
  for (let pass = 0; pass < 10; pass++) {
    let changed = false;
    for (const r of out) {
      for (const [s, e] of vids) {
        if (!touches(r, s, e)) continue;
        if (s < r[0] && short(r[0] - s)) {
          r[0] = s;
          changed = true;
        }
        if (r[1] < e && short(e - r[1])) {
          r[1] = e;
          changed = true;
        }
      }
    }
    if (!changed) break;
    out = merged(out);
  }
  return out;
}

/** Primeiro índice de `R` em que `pred` vale (`pred` é falso e depois verdadeiro ao longo de `R`). */
function firstIndex(R: TimeRange[], pred: (r: TimeRange) => boolean): number {
  let lo = 0;
  let hi = R.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pred(R[mid])) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** `mapTime` com as somas acumuladas prontas: cada consulta é uma busca binária. */
function timeMap(R: TimeRange[]): (t: number) => number {
  const cum = [0];
  for (const [a, b] of R) cum.push(cum[cum.length - 1] + (b - a));
  return (t) => {
    const k = firstIndex(R, ([, b]) => b > t + EPS);
    const inside = k < R.length && R[k][0] < t ? t - R[k][0] : 0;
    return round(t - cum[k] - inside);
  };
}

/**
 * Onde o instante `t` vai parar depois de apagar os trechos (já normalizados):
 * perde o tamanho de cada trecho que acaba até ele e, se cai dentro de um trecho,
 * vai para o começo desse trecho.
 */
export function mapTime(ranges: TimeRange[], t: number): number {
  return timeMap(ranges)(t);
}

/** Corte efetivo de um trecho num clipe que hoje vai de `s` a `fim`: nunca deixa sobra menor que o pedaço mínimo. */
function effectiveCut([a, b]: TimeRange, s: number, fim: number): TimeRange {
  return [Math.max(s, short(a - s) ? s : a), Math.min(fim, short(fim - b) ? fim : b)];
}

/**
 * Apaga os trechos em todas as faixas (menos `exclude` e, no padrão, a Música; com `voice: 'keep'`, o áudio separado
 * também fica inteiro), só com primitivas.
 * Fase 1: o vídeo que um trecho toca é dividido e perde o pedaço (um pedaço
 * menor que o mínimo sai aparando o vizinho que fica); título e legenda são
 * encurtados (ou saem, se sobraria pouco). Fase 2: cada clipe que
 * fica anda uma vez só, para onde vai parar o primeiro instante que ele ainda
 * mostra; os que andam o mesmo tanto vão juntos num shiftClips.
 */
export function planRemoveRanges(p: Project, ranges: TimeRange[], opts: RippleOptions = {}): Op[] {
  const R = normalizeRanges(p, ranges, opts);
  if (!R.length) return [];
  const ops: Op[] = [];
  /** Clipes que ficam: o início de hoje e o primeiro instante (da linha do tempo de hoje) que eles ainda mostram. */
  const kept: { id: string; start: number; first: number }[] = [];
  const music = opts.music ?? 'keep';
  const voiceKept = opts.voice === 'keep';
  /** O que sobra de um clipe que perde estes pedaços é curto demais: ele sai. */
  const cutsOf = (c: Clip) => {
    const [s, e] = bounds(c);
    return R.slice(firstIndex(R, ([, b]) => b > s + EPS), firstIndex(R, ([a]) => a >= e - EPS)).map((r) => effectiveCut(r, s, e));
  };
  const leaves = (c: Clip, cuts = cutsOf(c)): boolean => cuts.length > 0 && short(c.duration - cuts.reduce((sum, [a, b]) => sum + (b - a), 0));
  // As camadas de dentro de um grupo que sai saem com ele (o removeClip do grupo as leva): sem operação própria.
  const gone = new Set(p.clips.filter((c) => isGroup(c) && c.id !== opts.exclude && leaves(c)).flatMap((c) => groupMembers(p, c.id).map((m) => m.id)));
  for (const c of p.clips) {
    if (c.id === opts.exclude || gone.has(c.id)) continue;
    // A música fica inteira e no lugar: nem cortada, nem encurtada, nem empurrada.
    const isMusic = isMusicClip(p, c);
    if (isMusic && music === 'keep') continue;
    // O áudio separado num corte que é só do vídeo também fica inteiro e no lugar.
    if (voiceKept && isVoiceAudio(p, c)) continue;
    const [s, e] = bounds(c);
    // Os trechos que tocam o clipe são os de i0 até i1 - 1 (ordenados e sem sobreposição).
    const i0 = firstIndex(R, ([, b]) => b > s + EPS);
    const i1 = firstIndex(R, ([a]) => a >= e - EPS);
    if (i0 >= i1) {
      kept.push({ id: c.id, start: s, first: s });
      continue;
    }
    // O vídeo e o áudio separado de um vídeo (faixa Áudio) perdem o pedaço como o vídeo: a fala continua junto da imagem.
    // Ao exportar só um trecho, a música também (toca a parte dela que estava embaixo daquele trecho).
    if (c.kind === 'video' || isVoiceAudio(p, c) || (isMusic && music === 'cut')) {
      const prefix = c.kind === 'video' ? 'vid' : 'aud';
      // Da direita para a esquerda: o id original continua sendo o pedaço mais à esquerda.
      // Um pedaço a tirar menor que o mínimo nunca é criado (o splitClip o recusaria):
      // o vizinho que fica é aparado (trimClip sem ripple; os keyframes seguem o aparar).
      let fim = e;
      /** Primeiro instante que o id original ainda mostra; null quando ele sai. */
      let first: number | null = s;
      for (let i = i1 - 1; i >= i0; i--) {
        const [a, b] = effectiveCut(R[i], s, fim);
        if (a <= s && b >= fim) {
          ops.push({ op: 'removeClip', clipId: c.id });
          first = null;
          break;
        }
        if (a <= s) {
          // O trecho leva o começo do clipe: é o último (o mais à esquerda) que toca nele.
          if (short(b - s)) {
            ops.push({ op: 'trimClip', clipId: c.id, edge: 'start', delta: round(b - s), ripple: false });
            first = b;
          } else {
            const y = newId(prefix);
            ops.push({ op: 'splitClip', clipId: c.id, at: b, newId: y }, { op: 'removeClip', clipId: c.id });
            kept.push({ id: y, start: b, first: b });
            first = null;
          }
          break;
        }
        if (b >= fim) {
          if (short(fim - a)) ops.push({ op: 'trimClip', clipId: c.id, edge: 'end', delta: -round(fim - a), ripple: false });
          else {
            const x = newId(prefix);
            ops.push({ op: 'splitClip', clipId: c.id, at: a, newId: x }, { op: 'removeClip', clipId: x });
          }
        } else {
          const y = newId(prefix);
          ops.push({ op: 'splitClip', clipId: c.id, at: b, newId: y });
          if (short(b - a)) ops.push({ op: 'trimClip', clipId: c.id, edge: 'end', delta: -round(b - a), ripple: false });
          else {
            const x = newId(prefix);
            ops.push({ op: 'splitClip', clipId: c.id, at: a, newId: x }, { op: 'removeClip', clipId: x });
          }
          kept.push({ id: y, start: b, first: b });
        }
        fim = a;
      }
      if (first !== null) kept.push({ id: c.id, start: s, first });
      continue;
    }
    // Título, legenda e a música com "shorten": os cortes valem no clipe inteiro; um cutTextTime por trecho, da direita
    // para a esquerda (a música continua do mesmo ponto e só acaba antes).
    const cuts = cutsOf(c);
    if (leaves(c, cuts)) {
      ops.push({ op: 'removeClip', clipId: c.id });
      continue;
    }
    for (let k = cuts.length - 1; k >= 0; k--) ops.push({ op: 'cutTextTime', clipId: c.id, t0: round(cuts[k][0] - s), t1: round(cuts[k][1] - s) });
    kept.push({ id: c.id, start: s, first: cuts[0][0] <= s ? cuts[0][1] : s });
  }
  const map = timeMap(R);
  const shifts = new Map<string, Extract<Op, { op: 'shiftClips' }>>();
  for (const k of kept.sort((x, y) => x.start - y.start)) {
    const delta = round(map(k.first) - k.start);
    if (Math.abs(delta) <= EPS) continue;
    const key = delta.toFixed(3);
    const group = shifts.get(key);
    if (group) group.clipIds.push(k.id);
    else shifts.set(key, { op: 'shiftClips', clipIds: [k.id], delta, alone: true });
  }
  // As etiquetas da régua seguem o vídeo (a que estava dentro de um trecho vai para o corte).
  return [...ops, ...shifts.values(), ...rulerTagOps(p, map)];
}

/**
 * As etiquetas da régua depois de abrir (`delta` > 0) ou fechar (`delta` < 0) espaço em `at`: as que estão a partir
 * dali andam junto com os clipes. As presas num clipe andam com ele sozinhas.
 */
export function tagShiftOps(p: Project, at: number, delta: number): Op[] {
  if (Math.abs(delta) <= EPS) return [];
  return rulerTagOps(p, (t) => (t >= at - SAME_T ? round(Math.max(0, t + delta)) : t));
}

function rulerTagOps(p: Project, next: (at: number) => number): Op[] {
  const ops: Op[] = [];
  for (const t of p.tags ?? []) {
    if (t.clipId) continue;
    const at = next(t.at);
    if (Math.abs(at - t.at) > EPS) ops.push({ op: 'updateTag', tagId: t.id, set: { at } });
  }
  return ops;
}

/**
 * Ripple de aparar um vídeo, em todas as faixas menos a Música e o áudio separado (o próprio clipe fica com o
 * trimClip). Encurtar vale como apagar o pedaço aparado; alongar empurra tudo o
 * que começa a partir da borda: o fim antigo, ou o início do vídeo, que fica no
 * lugar quando o começo é revelado.
 */
export function trimRipple(p: Project, c: VideoClip, edge: TrimEdge, delta: number): Op[] {
  if (Math.abs(delta) <= EPS) return [];
  const fim = c.start + c.duration;
  const only: RippleOptions = { exclude: c.id, extend: false, voice: 'keep' };
  if (edge === 'end' && delta < 0) return planRemoveRanges(p, [[round(fim + delta), fim]], only);
  if (edge === 'start' && delta > 0) return planRemoveRanges(p, [[c.start, round(c.start + delta)]], only);
  const at = edge === 'end' ? fim : c.start;
  const clipIds = p.clips.filter((x) => x.id !== c.id && x.start >= at - SAME_T && !soundStays(p, x)).map((x) => x.id);
  return [...(clipIds.length ? [{ op: 'shiftClips', clipIds, delta: round(Math.abs(delta)) } as Op] : []), ...tagShiftOps(p, at, round(Math.abs(delta)))];
}

/**
 * O que vem depois de `at` anda `delta` (a voz trocada ficou mais longa ou mais curta), em todas as faixas menos a
 * Música. As outras vozes andam junto. Um grupo anda inteiro; o de dentro de um grupo que começou antes fica com ele.
 */
export function pushAfter(p: Project, at: number, delta: number, except: string): Op[] {
  if (Math.abs(delta) <= EPS) return [];
  const early = new Set(p.clips.filter((c) => isGroup(c) && c.start < at - SAME_T).flatMap((g) => groupMembers(p, g.id).map((m) => m.id)));
  const clipIds = p.clips.filter((c) => c.id !== except && c.start >= at - SAME_T && !isMusicOnly(p, c) && !early.has(c.id)).map((c) => c.id);
  return clipIds.length ? [{ op: 'shiftClips', clipIds, delta: round(delta) }, ...tagShiftOps(p, at, round(delta))] : [];
}
const isMusicOnly = (p: Project, c: Clip) => isMusicClip(p, c) && !isSoundClip(p, c);

/**
 * Abre `d` segundos em `at`, em todas as faixas menos a Música e o áudio separado: os vídeos de `split` ("all" =
 * todos) que passam por `at` são divididos ali, e tudo o que começa a partir de `at` (e a parte da direita dos
 * divididos) anda `d` para a direita. O que só passa por `at` sem ser dividido (uma legenda), a música e o áudio
 * separado ficam onde estão. Perto demais da borda de um vídeo a dividir (menos que o pedaço mínimo), `at` vai para
 * essa borda. Devolve o ponto usado e as primitivas.
 */
export function planInsert(p: Project, at: number, d: number, split: 'all' | string[] = 'all'): { at: number; ops: Op[] } {
  let t = round(Math.max(0, at));
  const vids = p.clips.filter((c): c is VideoClip => c.kind === 'video' && (split === 'all' || split.includes(c.id)));
  for (const c of vids) {
    const [s, e] = bounds(c);
    if (t <= s + EPS || t >= e - EPS) continue;
    if (short(t - s)) t = s;
    else if (short(e - t)) t = e;
  }
  const ops: Op[] = [];
  const moved: string[] = [];
  for (const c of vids) {
    const [s, e] = bounds(c);
    if (t <= s + EPS || t >= e - EPS) continue;
    const y = newId('vid');
    ops.push({ op: 'splitClip', clipId: c.id, at: t, newId: y });
    moved.push(y);
  }
  const already = new Set(moved);
  for (const c of p.clips) if (c.start >= t - SAME_T && !already.has(c.id) && !soundStays(p, c)) moved.push(c.id);
  if (moved.length && d > EPS) ops.push({ op: 'shiftClips', clipIds: moved, delta: round(d) });
  if (d > EPS) ops.push(...tagShiftOps(p, t, round(d)));
  return { at: t, ops };
}

/**
 * Velocidade nova num vídeo: ele passa de `c.duration` para `newDur` mostrando o mesmo trecho do arquivo. O que
 * começa a partir do fim antigo anda junto, em todas as faixas menos a Música e o áudio separado (como aparar o fim), e as legendas que estavam
 * inteiras dentro do vídeo acompanham a fala: início e duração na mesma proporção. Títulos, imagens e música por
 * cima do vídeo ficam onde estão.
 */
export function speedRipple(p: Project, c: VideoClip, newDur: number): Op[] {
  const end = c.start + c.duration;
  const ratio = c.duration > 0 ? newDur / c.duration : 1;
  const ops: Op[] = [];
  const retimed = new Set<string>();
  for (const x of p.clips) {
    if (x.kind !== 'caption' || x.start < c.start - SAME_T || x.start + x.duration > end + SAME_T) continue;
    retimed.add(x.id);
    const start = round(c.start + (x.start - c.start) * ratio);
    const duration = Math.max(MIN_DURATION, round(x.duration * ratio));
    if (Math.abs(start - x.start) > EPS || Math.abs(duration - x.duration) > EPS) ops.push({ op: 'updateClip', clipId: x.id, set: { start, duration } });
  }
  const delta = round(newDur - c.duration);
  if (Math.abs(delta) > EPS) {
    const clipIds = p.clips.filter((x) => x.id !== c.id && !retimed.has(x.id) && x.start >= end - SAME_T && !soundStays(p, x)).map((x) => x.id);
    if (clipIds.length) ops.push({ op: 'shiftClips', clipIds, delta });
    // As da régua em cima do vídeo acompanham o conteúdo dele; as de depois andam junto.
    ops.push(...rulerTagOps(p, (t) => round(t >= end - SAME_T ? Math.max(0, t + delta) : t > c.start + SAME_T ? c.start + (t - c.start) * ratio : t)));
  }
  return ops;
}
