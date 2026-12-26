// Batidas da música: acha o andamento e onde cai cada batida. O som chega aos pedaços (mono, 11 025 Hz); de cada
// centésimo de segundo sai quanto o som "atacou" (energia nova em cada faixa de frequência), o andamento é o intervalo em
// que os ataques mais se repetem, e as batidas são o caminho que melhor junta "cai num ataque" com "mantém o intervalo"
// (o andamento pode variar um pouco ao longo da música). Só a conta; quem decodifica é src/main/beats.ts.

import type { Project } from './model';
import { round } from './time';

export const BEAT_RATE = 11025;
const HOP = 110;
const FFT = 1024;
const BANDS = 32;
const FPS = BEAT_RATE / HOP;
/** Do meio da janela até o ataque aparecer na diferença entre janelas (medido com estalos em tempos conhecidos). */
const LEAD = 0.024;
/** Até onde vai o grave (bumbo e baixo), em casas da FFT: uns 180 Hz. */
const LOW_BIN = (180 * FFT) / BEAT_RATE;
export const BEATS_MAX = 4000;

export interface Beats {
  /** Andamento (batidas por minuto). */
  bpm: number;
  /** Onde cai cada batida (s do arquivo). */
  times: number[];
  /** A força de cada batida, de 0 a 1, pelo som dela (a pancada do grave pesa mais). Uma para cada tempo. */
  force?: number[];
}

export class BeatFinder {
  private buf = new Float32Array(FFT);
  private fill = FFT / 2;
  private prev = new Float32Array(BANDS);
  private readonly env: number[] = [];
  /** Quanto grave (bumbo e baixo) há em cada quadro: é ele que faz a batida "forte". */
  private readonly low: number[] = [];
  /** Quanto som há em cada quadro, na faixa toda (sem o log, para comparar uma batida com a outra). */
  private readonly loudness: number[] = [];
  /** Quanto som há na faixa, por quadro (log). */
  private readonly level: number[] = [];
  private readonly win = new Float32Array(FFT);
  private readonly cos = new Float32Array(FFT / 2);
  private readonly sin = new Float32Array(FFT / 2);
  private readonly edge: number[] = [];
  private first = true;
  /** Já tem som no começo do arquivo. */
  private loud = false;

  /** De que faixa do som vêm os ataques (Hz): para as batidas, tudo; para a voz, `VOICE_BAND`. */
  constructor(band: readonly [number, number] = [30, 5000]) {
    for (let i = 0; i < FFT; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT);
    for (let i = 0; i < FFT / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / FFT);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / FFT);
    }
    // Faixas na escala do ouvido.
    const mel = (hz: number) => 1127 * Math.log(1 + hz / 700);
    const [a, b] = band.map(mel);
    for (let k = 0; k <= BANDS; k++) this.edge.push(((700 * (Math.exp((a + ((b - a) * k) / BANDS) / 1127) - 1)) * FFT) / BEAT_RATE);
  }

  push(x: Float32Array): void {
    let i = 0;
    while (i < x.length) {
      const n = Math.min(FFT - this.fill, x.length - i);
      this.buf.set(x.subarray(i, i + n), this.fill);
      this.fill += n;
      i += n;
      if (this.fill === FFT) {
        this.frame();
        this.buf.copyWithin(0, HOP);
        this.fill = FFT - HOP;
      }
    }
  }

  private frame(): void {
    const re = new Float32Array(FFT);
    const im = new Float32Array(FFT);
    for (let i = 0, j = 0; i < FFT; i++) {
      re[j] = this.buf[i] * this.win[i];
      let bit = FFT >> 1;
      while (j & bit) {
        j ^= bit;
        bit >>= 1;
      }
      j |= bit;
    }
    for (let size = 2; size <= FFT; size <<= 1) {
      const half = size >> 1;
      const step = FFT / size;
      for (let s = 0; s < FFT; s += size)
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step];
          const d = this.sin[k * step];
          const a = s + k;
          const b = a + half;
          const xr = re[b] * c - im[b] * d;
          const xi = re[b] * d + im[b] * c;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
    }
    let flux = 0;
    let lowPower = 0;
    let level = 0;
    let power = 0;
    for (let b = 0; b < BANDS; b++) {
      const lo = Math.max(1, Math.floor(this.edge[b]));
      const hi = Math.max(lo + 1, Math.ceil(this.edge[b + 1]));
      let p = 0;
      for (let k = lo; k < hi; k++) p += re[k] * re[k] + im[k] * im[k];
      power += p;
      const v = Math.log10(1e-4 + p / (hi - lo));
      if (!this.first) flux += Math.max(0, v - this.prev[b]);
      if (this.edge[b + 1] <= LOW_BIN) lowPower += p;
      this.prev[b] = v;
      level += v / BANDS;
    }
    this.env.push(this.first ? 0 : flux / BANDS);
    this.low.push(Math.sqrt(lowPower));
    this.loudness.push(Math.sqrt(power));
    this.level.push(Math.log10(1e-3 + power));
    if (this.first) this.loud = level > -3.5;
    this.first = false;
  }

  /** Onde a voz (ou outro som nessa faixa) ataca: o começo provável de cada palavra ou sílaba (s do arquivo). */
  attacks(): number[] {
    return pickAttacks(this.env, this.level);
  }

  /** O resultado, ou null quando não há batida clara (silêncio, fala, som contínuo). */
  finish(): Beats | null {
    const env = flatten(this.env);
    if (!env || env.length < FPS * 3) return null;
    const lag = bestLag(env);
    if (!lag) return null;
    const path = track(env, lag);
    if (path.length < 4) return null;
    const times = path.map((i) => {
      // O pico entre dois quadros: a parábola pelos três pontos em volta.
      const [a, b, c] = [env[i - 1] ?? 0, env[i], env[i + 1] ?? 0];
      const d = a - 2 * b + c;
      const off = d < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d))) : 0;
      return Math.max(0, round((i + off) / FPS + LEAD));
    });
    const force = beatForce(path, this.loudness, this.low);
    // A música que começa em cima da batida: não há nada antes do 1º ataque para ele aparecer na diferença.
    const lead = times[0] - (times[1] - times[0]);
    if (this.loud && Math.abs(lead) <= 0.04) {
      times.unshift(Math.max(0, round(lead)));
      force.unshift(force[0]);
    }
    const keep = times.map((t, i) => i === 0 || t > times[i - 1]);
    return { bpm: tempoOf(times), times: times.filter((_, i) => keep[i]).slice(0, BEATS_MAX), force: force.filter((_, i) => keep[i]).slice(0, BEATS_MAX) };
  }
}

/**
 * A força de cada batida, de 0 a 1: quanto som há logo depois dela (a pancada leva uns centésimos para encher), com o
 * grave pesando mais que o resto. 1 é a pancada mais forte da música (a dos 5% do alto, para um estalo sozinho não mandar).
 */
function beatForce(path: readonly number[], env: readonly number[], low: readonly number[]): number[] {
  const near = (a: readonly number[], i: number) => {
    let v = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(a.length - 1, i + 7); j++) v = Math.max(v, a[j]);
    return v;
  };
  const scale = (v: number[]) => {
    const top = [...v].sort((a, b) => a - b)[Math.floor((v.length - 1) * 0.95)] || 1;
    return v.map((x) => Math.min(1, x / top));
  };
  const all = scale(path.map((i) => near(env, i)));
  const bass = scale(path.map((i) => near(low, i)));
  return all.map((a, i) => Math.round((0.35 * a + 0.65 * bass[i]) * 100) / 100);
}

/**
 * Quais batidas são as fortes: as que passam bem do normal da música. Numa música em que todas batem igual, nenhuma
 * (marcar todas não diria nada).
 */
export function strongBeats(force: readonly number[] | undefined, count: number): boolean[] {
  if (!force || force.length !== count || count < 4) return new Array<boolean>(count).fill(false);
  const s = [...force].sort((a, b) => a - b);
  const mid = s[s.length >> 1];
  const top = s[Math.floor((s.length - 1) * 0.9)];
  if (top - mid < 0.12) return force.map(() => false);
  const line = mid + (top - mid) * 0.5;
  return force.map((f) => f >= line);
}

/** Onde mora a voz: o bumbo e o baixo ficam embaixo, os pratos em cima. */
export const VOICE_BAND = [220, 3600] as const;
/** Duas palavras não começam mais perto que isto (s). */
const WORD_GAP = 0.11;

/** Os ataques que passam do normal em volta deles (1 s para cada lado: um trecho baixo conta tanto quanto um alto). */
function pickAttacks(env: readonly number[], level: readonly number[]): number[] {
  const n = env.length;
  const w = Math.round(FPS);
  const near = Math.round(FPS * 0.05);
  const gap = Math.round(FPS * WORD_GAP);
  const found: { i: number; v: number }[] = [];
  for (let i = 1; i < n; i++) {
    const v = env[i];
    if (v < 0.06) continue;
    let top = true;
    for (let j = Math.max(0, i - near); top && j <= Math.min(n - 1, i + near); j++) if (env[j] > v || (env[j] === v && j < i)) top = false;
    if (!top) continue;
    const around = env.slice(Math.max(0, i - w), i + w + 1).sort((a, b) => a - b);
    const mid = around[around.length >> 1];
    const spread = around[Math.floor(around.length * 0.8)] - mid;
    if (v < mid + 1.6 * spread + 0.03) continue;
    // O fim de uma palavra também muda o som: só conta quando ele cresce.
    if (Math.max(...level.slice(i, i + 9)) < Math.min(...level.slice(Math.max(0, i - 8), i + 1)) + 0.08) continue;
    // Volta até a metade da subida: é onde a palavra começa a se ouvir.
    let a = i;
    while (a > 0 && i - a < near && env[a - 1] > mid + (v - mid) * 0.5) a--;
    const last = found.at(-1);
    if (last && a - last.i < gap) {
      if (v > last.v) found[found.length - 1] = { i: a, v };
    } else found.push({ i: a, v });
  }
  return found.slice(0, BEATS_MAX).map((q) => Math.max(0, round(q.i / FPS + LEAD)));
}

/** Tira o nível médio em volta (0,5 s), fica só com o que passa dele e põe na mesma escala. null: quase nada ataca. */
function flatten(raw: number[]): Float64Array | null {
  const n = raw.length;
  const w = Math.round(FPS * 0.5);
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + raw[i];
  const out = new Float64Array(n);
  let e = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w);
    const b = Math.min(n, i + w + 1);
    out[i] = Math.max(0, raw[i] - (sum[b] - sum[a]) / (b - a));
    e += out[i] * out[i];
  }
  const sd = Math.sqrt(e / Math.max(1, n));
  if (sd < 0.01) return null;
  for (let i = 0; i < n; i++) out[i] /= sd;
  return out;
}

/** O intervalo entre batidas (em quadros), com preferência suave por 120 por minuto. null: nada se repete. */
function bestLag(env: Float64Array): number | null {
  const lo = Math.floor(FPS * (60 / 210));
  const hi = Math.ceil(FPS * (60 / 55));
  const top = hi * 4 + 2;
  const ac = new Float64Array(top + 1);
  // Em volta da média: ruído contínuo não se parece com ele mesmo em intervalo nenhum.
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  const x = env.map((v) => v - mean);
  let zero = 0;
  for (let i = 0; i < x.length; i++) zero += x[i] * x[i];
  for (let l = 1; l <= top; l++) {
    let s = 0;
    for (let i = l; i < x.length; i++) s += x[i] * x[i - l];
    ac[l] = s / zero;
  }
  const at = (l: number) => {
    const i = Math.floor(l);
    return i + 1 > top ? 0 : ac[i] + (ac[i + 1] - ac[i]) * (l - i);
  };
  let best = 0;
  let lag = 0;
  let clear = 0;
  for (let l = lo; l <= hi; l += 0.25) {
    // O intervalo certo se repete também no dobro, no triplo e no quádruplo.
    const comb = (at(l) + at(2 * l) + at(3 * l) + at(4 * l)) / 4;
    const oct = Math.log2((60 * FPS) / l / 120);
    const v = comb * Math.exp(-0.5 * Math.pow(oct / 0.7, 2));
    if (v > best) {
      best = v;
      lag = l;
      clear = comb;
    }
  }
  return clear > 0.1 ? lag : null;
}

/** O melhor caminho de batidas: cada uma cai num ataque e fica perto de `lag` quadros da anterior. */
function track(env: Float64Array, lag: number): number[] {
  const n = env.length;
  const TIGHT = 100;
  const r = Math.round(lag);
  // O ataque com uma folga de alguns centésimos.
  const local = new Float64Array(n);
  const k: number[] = [];
  for (let d = -r; d <= r; d++) k.push(Math.exp(-0.5 * Math.pow((d * 32) / lag, 2)));
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let d = -r; d <= r; d++) if (k[d + r] > 1e-3 && i + d >= 0 && i + d < n) s += env[i + d] * k[d + r];
    local[i] = s;
  }
  const score = new Float64Array(n);
  const from = new Int32Array(n).fill(-1);
  const a = Math.round(lag / 2);
  const b = Math.round(lag * 2);
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, local[i]);
  let started = false;
  for (let i = 0; i < n; i++) {
    let best = -Infinity;
    let at = -1;
    for (let d = a; d <= b && i - d >= 0; d++) {
      const v = score[i - d] - TIGHT * Math.pow(Math.log(d / lag), 2);
      if (v > best) {
        best = v;
        at = i - d;
      }
    }
    score[i] = local[i] + (at >= 0 ? best : 0);
    // Antes do primeiro ataque não há batida (a introdução em silêncio).
    if (!started && local[i] < 0.01 * peak) from[i] = -1;
    else {
      from[i] = at;
      started = true;
    }
  }
  let end = n - 1;
  for (let i = Math.max(0, n - b); i < n; i++) if (score[i] > score[end]) end = i;
  const out: number[] = [];
  for (let i = end; i >= 0; i = from[i]) out.push(i);
  out.reverse();
  // As pontas sem som não contam (o fim que vai sumindo).
  let sq = 0;
  for (const i of out) sq += local[i] * local[i];
  const floor = 0.5 * Math.sqrt(sq / out.length);
  while (out.length && local[out[0]] < floor) out.shift();
  while (out.length && local[out.at(-1)!] < floor) out.pop();
  return out;
}

/** O andamento das batidas: o intervalo do meio (não muda com uma batida fora do lugar). */
export function tempoOf(times: readonly number[]): number {
  if (times.length < 2) return 0;
  const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  const mid = gaps[gaps.length >> 1];
  // Perto do intervalo do meio, a média (os tempos vêm em centésimos).
  const near = gaps.filter((g) => Math.abs(g - mid) < mid * 0.12);
  return Math.round((60 / (near.reduce((a, b) => a + b, 0) / near.length)) * 10) / 10;
}

/** Só uma a cada duas (o app contou o dobro). `odd`: fica com as outras. */
export const halveBeats = <T,>(times: readonly T[], odd = false): T[] => times.filter((_, i) => i % 2 === (odd ? 1 : 0));
/** Mais uma no meio de cada duas (o app contou a metade). */
export const doubleBeats = (times: readonly number[]): number[] => times.flatMap((t, i) => (i + 1 < times.length ? [t, round((t + times[i + 1]) / 2)] : [t]));
/** A força das batidas em dobro: a do meio é fraca (ninguém ouviu uma pancada ali). */
export const doubleForce = (force: readonly number[]): number[] => force.flatMap((f, i) => (i + 1 < force.length ? [f, 0] : [f]));

/** As batidas guardadas num arquivo da Mídia: em ordem, dentro dele, sem repetir. null: nenhuma. */
export function normalizeBeats(raw: unknown, duration = Infinity): number[] | null {
  if (!Array.isArray(raw)) return null;
  const t = raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= duration + 0.05).map(round).sort((a, b) => a - b);
  const out = t.filter((v, i) => i === 0 || v - t[i - 1] > 0.02).slice(0, BEATS_MAX);
  return out.length ? out : null;
}

/**
 * A força de cada batida guardada (0 a 1), uma para cada tempo de `beats`. null: não há, ou a lista não bate com as
 * batidas (um projeto antigo, ou batidas escritas à mão).
 */
export function normalizeForce(raw: unknown, beats: readonly number[] | null): number[] | null {
  if (!beats || !Array.isArray(raw) || raw.length !== beats.length) return null;
  if (!raw.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  return (raw as number[]).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100);
}

/** Uma marca na linha do tempo: o tempo, o clipe de onde vem e, nas batidas, se é uma das fortes. */
export interface TimelineMark {
  t: number;
  clipId: string;
  strong?: boolean;
}

/** As batidas na linha do tempo (s), com o clipe de onde vêm: as que caem dentro dos clipes que têm som. */
export const beatsOnTimeline = (p: Project): TimelineMark[] => findMarks(p, 'beats');
/** O começo de cada palavra na linha do tempo. */
export const wordsOnTimeline = (p: Project): TimelineMark[] => findMarks(p, 'wordStarts');

function findMarks(p: Project, key: 'beats' | 'wordStarts'): TimelineMark[] {
  const hidden = new Set(p.tracks.filter((t) => t.hidden || t.muted).map((t) => t.id));
  const out: TimelineMark[] = [];
  for (const c of p.clips) {
    if ((c.kind !== 'audio' && c.kind !== 'video') || c.muted || hidden.has(c.trackId) || (c.kind === 'video' && c.freeze)) continue;
    const m = p.media.find((x) => x.id === c.mediaId);
    const beats = m?.[key];
    if (!beats) continue;
    const strong = key === 'beats' ? strongBeats(m.beatForce, beats.length) : null;
    const sp = c.speed ?? 1;
    beats.forEach((b, i) => {
      const t = c.start + (b - c.in) / sp;
      if (t >= c.start - 1e-6 && t <= c.start + c.duration + 1e-6) out.push({ t: round(t), clipId: c.id, ...(strong?.[i] ? { strong: true } : {}) });
    });
  }
  return out.sort((a, b) => a.t - b.t);
}
