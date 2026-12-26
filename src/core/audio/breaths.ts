// Respirações e pausas: análise do som de um vídeo (só processamento de sinal, sem
// modelo para baixar). A fala é periódica e forte; a respiração é um ruído 16 a 29 dB
// abaixo da fala, de 200 a 700 ms, com o "centro" do espectro abaixo de ~2 kHz e um
// silenciozinho separando-a das palavras; a pausa é o som perto do chão de ruído.
// Os limiares vêm da pesquisa (docs/pesquisa/bloco-1/respiracoes.md) e são locais
// (±5 s), para aguentar o controle automático de ganho do celular.
//
// Entrada: o PCM do cache (48 kHz, estéreo, s16), aos pedaços. Saída: os vãos entre
// falas, em segundos do arquivo, marcados como respiração (com a confiança) ou pausa.

const IN_SR = 48000;
const SR = 16000;
const HOP = 160; // 10 ms
const WIN = 400; // 25 ms
const NFFT = 512;
export const ANALYSIS_VERSION = 3;

export type MarkKind = 'breath' | 'pause';

export interface AudioMark {
  kind: MarkKind;
  /** Vão entre as falas (s do arquivo). */
  s: number;
  e: number;
  /** A respiração dentro do vão, quando há. */
  bs?: number;
  be?: number;
  /** Confiança de 0 a 1. */
  conf: number;
}

interface Frame {
  db: number;
  per: number;
  cen: number;
  /** O som acima de 4 kHz (dB): onde mora o chiado do "s", do "f" e do "ch". */
  hi: number;
}

/** FFT radix-2 no lugar (re, im). */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** O primeiro pedaço do espectro que conta como chiado (4 kHz). */
const HISS_BIN = Math.round((4000 * NFFT) / SR);
/** O chiado conta como fala quando passa este tanto do chão dos agudos (dB), colado numa fala, até este tamanho. */
const HISS_OVER = 12;
/** ...e não fica mais que este tanto abaixo do agudo forte dali (dB), com o centro do espectro daqui para cima (Hz). */
const HISS_UNDER = 18;
const HISS_CENTER = 3500;
const HISS_MAX = 30; // 300 ms

const HANN = Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1)));

/** Junta o som aos pedaços (16 kHz mono) e tira as medidas de cada 10 ms. */
export class BreathAnalyzer {
  private buf = new Float32Array(SR * 4);
  private len = 0;
  private rest = new Uint8Array(0);
  private acc = 0;
  private accN = 0;
  private frames: Frame[] = [];
  private re = new Float64Array(NFFT);
  private im = new Float64Array(NFFT);

  push(chunk: Uint8Array): void {
    let b = chunk;
    if (this.rest.length) {
      b = new Uint8Array(this.rest.length + chunk.length);
      b.set(this.rest);
      b.set(chunk, this.rest.length);
    }
    const whole = b.length - (b.length % 4);
    const v = new DataView(b.buffer, b.byteOffset, whole);
    for (let i = 0; i < whole; i += 4) {
      // Média dos canais e de 3 amostras (48 → 16 kHz, com um filtro simples contra a dobra).
      this.acc += (v.getInt16(i, true) + v.getInt16(i + 2, true)) / 65536;
      if (++this.accN === IN_SR / SR) {
        this.add(this.acc / this.accN);
        this.acc = 0;
        this.accN = 0;
      }
    }
    this.rest = b.slice(whole);
  }

  private add(x: number): void {
    if (this.len === this.buf.length) {
      // Mantém só o que a próxima janela ainda precisa.
      const keep = WIN;
      this.buf.copyWithin(0, this.len - keep, this.len);
      this.len = keep;
      this.base += this.buf.length - keep;
    }
    this.buf[this.len++] = x;
    const abs = this.base + this.len;
    while (this.next + WIN <= abs) {
      this.frame(this.next - this.base);
      this.next += HOP;
    }
  }
  private base = 0;
  private next = 0;

  private frame(at: number): void {
    const x = this.buf.subarray(at, at + WIN);
    let e = 0;
    let mean = 0;
    for (let i = 0; i < WIN; i++) mean += x[i];
    mean /= WIN;
    for (let i = 0; i < WIN; i++) e += (x[i] - mean) ** 2;
    const db = 10 * Math.log10(e / WIN + 1e-12);
    // Periodicidade: autocorrelação normalizada, tom de 80 a 400 Hz.
    let per = 0;
    if (e > 1e-9) {
      for (let lag = 40; lag <= 200; lag += 2) {
        let s = 0;
        let ea = 0;
        let eb = 0;
        for (let i = 0; i + lag < WIN; i++) {
          const a = x[i] - mean;
          const c = x[i + lag] - mean;
          s += a * c;
          ea += a * a;
          eb += c * c;
        }
        const r = s / Math.sqrt(ea * eb + 1e-12);
        if (r > per) per = r;
      }
    }
    // Centro do espectro (100 Hz a 8 kHz).
    this.re.fill(0);
    this.im.fill(0);
    for (let i = 0; i < WIN; i++) this.re[i] = (x[i] - mean) * HANN[i];
    fft(this.re, this.im);
    let num = 0;
    let den = 0;
    let high = 0;
    for (let k = 4; k < NFFT / 2; k++) {
      const p = this.re[k] ** 2 + this.im[k] ** 2;
      num += p * ((k * SR) / NFFT);
      den += p;
      if (k >= HISS_BIN) high += p;
    }
    this.frames.push({ db, per, cen: den > 0 ? num / den : 0, hi: 10 * Math.log10(high / (WIN * WIN) + 1e-14) });
  }

  /** Os vãos entre falas, marcados. */
  finish(): AudioMark[] {
    return classify(this.frames);
  }

  /** Marcas e trechos com fala (segundos do arquivo), para o corte e para abaixar a música. */
  finishAll(): AudioAnalysis {
    return { marks: classify(this.frames), speech: speechRuns(this.frames) };
  }

  get seconds(): number {
    return this.frames.length / 100;
  }
}

function percentile(values: number[], q: number): number {
  if (!values.length) return -120;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Resultado guardado da análise de um arquivo. */
export interface AudioAnalysis {
  marks: AudioMark[];
  /** Trechos com fala [início, fim] em segundos do arquivo, em ordem. */
  speech: [number, number][];
}

/** Tempo (s) do quadro de análise `k`. */
const frameTime = (k: number) => Math.round(((k * HOP + WIN / 2) / SR) * 1000) / 1000;

/** Trechos com fala: quadros de fala juntos, sem os pedacinhos de menos de 60 ms (estalos). */
export function speechRuns(fr: Frame[]): [number, number][] {
  if (fr.length < 20) return [];
  const { isSpeech } = speechMask(fr);
  const out: [number, number][] = [];
  for (let i = 0; i < isSpeech.length; ) {
    if (!isSpeech[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < isSpeech.length && isSpeech[j]) j++;
    if (j - i >= 6) out.push([frameTime(i), frameTime(j)]);
    i = j;
  }
  return out;
}

function speechMask(fr: Frame[]) {
  const n = fr.length;
  // Referências locais, a cada segundo, numa janela de ±5 s.
  const sec = Math.ceil(n / 100);
  const noise = new Float64Array(sec);
  const speech = new Float64Array(sec);
  for (let k = 0; k < sec; k++) {
    const a = Math.max(0, (k - 5) * 100);
    const b = Math.min(n, (k + 6) * 100);
    const dbs: number[] = [];
    for (let i = a; i < b; i += 2) dbs.push(fr[i].db);
    noise[k] = percentile(dbs, 0.1);
    const loud = dbs.filter((d) => d > noise[k] + 15);
    speech[k] = loud.length > 10 ? percentile(loud, 0.5) : noise[k] + 30;
  }
  const ref = (i: number) => ({ nz: noise[Math.floor(i / 100)], sp: speech[Math.floor(i / 100)] });
  // Fala: forte e periódica (ou bem forte).
  const isSpeech = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const { sp } = ref(i);
    const f = fr[i];
    isSpeech[i] = f.db > sp - 20 && (f.per > 0.5 || f.db > sp - 8) ? 1 : 0;
  }
  // Fala com buraquinhos de até 50 ms continua fala (oclusivas, pausas dentro da palavra).
  for (let i = 0; i < n; ) {
    if (isSpeech[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && !isSpeech[j]) j++;
    if (i > 0 && j < n && j - i <= 5) for (let k = i; k < j; k++) isSpeech[k] = 1;
    i = j;
  }
  // O chiado colado na fala ("s", "f", "ch" no começo ou no fim da palavra) é fala: baixo e sem tom, passava por
  // silêncio e o corte raspava a letra. Vale o agudo bem acima do chão dele e perto do agudo mais forte dali (o rabo
  // de uma vogal numa gravação limpa não conta), com o espectro lá em cima; buraquinhos de até 20 ms.
  const hiss = new Uint8Array(n);
  const floor = new Float64Array(sec);
  const top = new Float64Array(sec);
  for (let k = 0; k < sec; k++) {
    const his: number[] = [];
    for (let i = Math.max(0, (k - 5) * 100); i < Math.min(n, (k + 6) * 100); i += 2) his.push(fr[i].hi);
    floor[k] = percentile(his, 0.1);
    top[k] = percentile(his, 0.9);
  }
  for (let i = 0; i < n; i++) {
    const k = Math.floor(i / 100);
    hiss[i] = fr[i].hi > floor[k] + HISS_OVER && fr[i].hi > top[k] - HISS_UNDER && fr[i].cen >= HISS_CENTER ? 1 : 0;
  }
  const grow = (from: number, step: 1 | -1) => {
    let last = from;
    for (let i = from + step, miss = 0; i >= 0 && i < n && !isSpeech[i] && Math.abs(i - from) <= HISS_MAX; i += step) {
      if (hiss[i]) {
        last = i;
        miss = 0;
      } else if (++miss > 2) break;
    }
    for (let i = from + step; i !== last + step; i += step) isSpeech[i] = 1;
  };
  const edges: [number, 1 | -1][] = [];
  for (let i = 0; i < n; i++) {
    if (!isSpeech[i]) continue;
    if (i + 1 < n && !isSpeech[i + 1]) edges.push([i, 1]);
    if (i > 0 && !isSpeech[i - 1]) edges.push([i, -1]);
  }
  for (const [i, step] of edges) grow(i, step);
  return { isSpeech, ref };
}

export function classify(fr: Frame[]): AudioMark[] {
  const n = fr.length;
  if (n < 20) return [];
  const { isSpeech, ref } = speechMask(fr);
  const out: AudioMark[] = [];
  for (let i = 0; i < n; ) {
    if (isSpeech[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && !isSpeech[j]) j++;
    // Só vãos entre falas (não o começo nem o fim do arquivo) de 150 ms ou mais.
    if (i > 0 && j < n && j - i >= 15) {
      const mark = gapMark(fr, i, j, ref);
      if (mark) out.push(mark);
    }
    i = j;
  }
  return out;
}

/** Um vão [i, j) em quadros: tem respiração? senão, é pausa se for longo. */
function gapMark(fr: Frame[], i: number, j: number, ref: (i: number) => { nz: number; sp: number }): AudioMark | null {
  const t = frameTime;
  // Candidatos a respiração: acima do chão, bem abaixo da fala, sem tom, espectro médio.
  let best: { a: number; b: number; score: number } | null = null;
  for (let k = i; k < j; ) {
    const ok = (q: number) => {
      const { nz, sp } = ref(q);
      const f = fr[q];
      return f.db - nz >= 6 && sp - f.db >= 10 && f.per < 0.5 && f.cen >= 300 && f.cen <= 3500;
    };
    if (!ok(k)) {
      k++;
      continue;
    }
    let m = k;
    // Junta buracos de até 40 ms.
    while (m < j && (ok(m) || [1, 2, 3, 4].some((d) => m + d < j && ok(m + d)))) m++;
    const dur = (m - k) * 10;
    if (dur >= 120 && dur <= 1000) {
      const { nz, sp } = ref(k);
      let peak = -120;
      let cen = 0;
      let per = 0;
      for (let q = k; q < m; q++) {
        peak = Math.max(peak, fr[q].db);
        cen += fr[q].cen;
        per += fr[q].per;
      }
      cen /= m - k;
      per /= m - k;
      const below = sp - peak;
      const sDur = dur >= 200 && dur <= 700 ? 1 : dur < 200 ? clamp01((dur - 100) / 100) : clamp01((1200 - dur) / 500);
      const sLevel = below >= 14 && below <= 32 ? 1 : below < 14 ? clamp01((below - 8) / 6) : clamp01((45 - below) / 13);
      const sCen = clamp01((3500 - cen) / 1500);
      const sAper = clamp01((0.5 - per) / 0.25);
      // Silêncio entre a fala e a respiração (pelo menos 20 ms perto do chão).
      let dip = 0;
      for (let q = i; q < k; q++) if (fr[q].db <= nz + 4) dip++;
      const sEdge = dip >= 2 ? 1 : 0.3;
      const score = 0.25 * sDur + 0.25 * sLevel + 0.2 * sCen + 0.15 * sAper + 0.15 * sEdge;
      if (!best || score > best.score) best = { a: k, b: m, score };
    }
    k = m + 1;
  }
  if (best && best.score >= 0.4) return { kind: 'breath', s: t(i), e: t(j), bs: t(best.a), be: t(best.b), conf: Math.round(best.score * 100) / 100 };
  if (j - i >= 40) return { kind: 'pause', s: t(i), e: t(j), conf: Math.round(clamp01(0.6 + (j - i) / 250) * 100) / 100 };
  return null;
}

/** Quanto da fala fica de cada lado de um corte (s): o fim da palavra e o começo da próxima não são cortados. */
export const KEEP_AFTER = 0.04;
export const KEEP_BEFORE = 0.03;
