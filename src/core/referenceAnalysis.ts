// Análise automática de um vídeo de referência: em vez de a IA olhar 3 ou 4 quadros e
// adivinhar o estilo, o Diretor MEDE o vídeo inteiro e devolve uma receita com números:
// ritmo dos cortes (quanto dura cada plano), tipo de cada passagem (corte seco, dissolver,
// pelo preto, flash branco), quanto a imagem se mexe, paleta de cores, cara da cor (escuro,
// contrastado, quente, saturado) e, se houver som, o andamento da música e quantos cortes
// caem na batida.
//
// Puro (sem DOM nem ffmpeg): o processo principal entrega quadros pequenos em RGB e o som
// em mono; aqui só a matemática, testável com quadros sintéticos.

/** Quadros por segundo analisados (o bastante para achar cortes e transições curtas). */
export const ANALYSIS_FPS = 8;
/** Lado maior dos quadros analisados (px). */
export const ANALYSIS_SIDE = 64;
/** Até quantos segundos do vídeo são analisados. */
export const MAX_ANALYSIS_SECONDS = 180;
/** Taxa do som analisado (Hz, mono). */
export const AUDIO_RATE = 8000;
/** Muda quando a análise muda: as receitas guardadas deixam de valer. */
export const ANALYSIS_VERSION = 1;

export interface RgbFrames {
  w: number;
  h: number;
  fps: number;
  /** Um Uint8Array RGB (w × h × 3) por quadro. */
  frames: Uint8Array[];
}

export type PassageType = 'corte' | 'dissolver' | 'preto' | 'flash';
export type MotionLevel = 'parada' | 'leve' | 'moderada' | 'intensa';

export interface Passage {
  /** Tempo do meio da passagem (s). */
  t: number;
  type: PassageType;
  /** Duração (s; 0 no corte seco). */
  duration: number;
}

export interface Shot {
  start: number;
  end: number;
  motion: MotionLevel;
}

export interface PaletteColor {
  hex: string;
  /** Fatia da imagem (%). */
  share: number;
}

export interface LookStats {
  /** Brilho médio (0 a 1). */
  brightness: number;
  /** Desvio do brilho (0 a 0,5): quanto maior, mais contraste. */
  contrast: number;
  /** Saturação média (0 a 1). */
  saturation: number;
  /** Vermelho menos azul (−1 a 1): positivo é quente, negativo é frio. */
  warmth: number;
}

export interface AudioAnalysis {
  /** Andamento estimado (batidas por minuto), quando há batida clara. */
  bpm?: number;
  /** Força da batida (0 a 1). */
  beatStrength: number;
  /** Fatia do tempo com som (0 a 1). */
  soundShare: number;
  /** Fatia dos cortes que caem num ataque do som (±0,12 s). */
  cutsOnBeat?: number;
}

export interface ReferenceAnalysis {
  version: number;
  /** Duração do arquivo (s) e quanto dele foi analisado. */
  duration: number;
  analyzed: number;
  shots: Shot[];
  passages: Passage[];
  /** Começa ou termina no preto (fade). */
  fadeFromBlack: boolean;
  fadeToBlack: boolean;
  pacing: { avgShot: number; medianShot: number; shortest: number; longest: number; cutsPerMinute: number; label: string; changes: number; changeEvery: number };
  motion: { level: MotionLevel; byLevel: Record<MotionLevel, number> };
  palette: PaletteColor[];
  look: LookStats;
  /** setColor que aproxima a cara da referência num material neutro (ponto de partida, não regra). */
  colorSuggestion: Record<string, number>;
  audio?: AudioAnalysis;
  /** A receita em frases curtas, para a IA seguir. */
  recipe: string[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const fmt = (n: number, d = 1) => String(Math.round(n * 10 ** d) / 10 ** d).replace('.', ',');

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Diferença média entre dois quadros (0 a 1). */
export function frameDiff(a: Uint8Array, b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / (a.length * 255);
}

/** Diferença entre o quadro `m` e a mistura de `a` e `b` na proporção `k` (o meio de um dissolver). */
function blendError(a: Uint8Array, b: Uint8Array, m: Uint8Array, k: number): number {
  let sum = 0;
  for (let i = 0; i < m.length; i++) sum += Math.abs(m[i] - (a[i] * (1 - k) + b[i] * k));
  return sum / (m.length * 255);
}

/** Brilho, contraste, saturação e temperatura de um quadro. */
export function frameLook(f: Uint8Array): LookStats {
  const n = f.length / 3;
  let lum = 0;
  let lum2 = 0;
  let sat = 0;
  let warm = 0;
  for (let i = 0; i < f.length; i += 3) {
    const r = f[i] / 255;
    const g = f[i + 1] / 255;
    const b = f[i + 2] / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lum += y;
    lum2 += y * y;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    sat += mx > 0 ? (mx - mn) / mx : 0;
    warm += r - b;
  }
  const mean = lum / n;
  return { brightness: mean, contrast: Math.sqrt(Math.max(0, lum2 / n - mean * mean)), saturation: sat / n, warmth: warm / n };
}

const BLACK = 0.06;
const WHITE = 0.9;

/**
 * Acha as passagens entre planos: corte seco (pico isolado de diferença), dissolver (vários quadros
 * seguidos mudando, o do meio parecido com a mistura dos dois lados), pelo preto e flash branco.
 */
export function detectPassages(input: RgbFrames): { passages: Passage[]; diffs: number[]; looks: LookStats[]; fadeFromBlack: boolean; fadeToBlack: boolean } {
  const { frames, fps } = input;
  const n = frames.length;
  const looks = frames.map(frameLook);
  const diffs = [0];
  for (let i = 1; i < n; i++) diffs.push(frameDiff(frames[i - 1], frames[i]));
  const med = median(diffs.slice(1));
  const cutLevel = Math.max(0.09, med * 4);
  const passages: Passage[] = [];
  const used = new Array<boolean>(n).fill(false);
  const tOf = (i: number) => i / fps;

  // Pelo preto e flash: sequências de quadros quase pretos ou quase brancos entre imagens.
  const runs = (test: (l: LookStats) => boolean) => {
    const out: [number, number][] = [];
    let s = -1;
    for (let i = 0; i <= n; i++) {
      const on = i < n && test(looks[i]);
      if (on && s < 0) s = i;
      if (!on && s >= 0) {
        out.push([s, i - 1]);
        s = -1;
      }
    }
    return out;
  };
  let fadeFromBlack = false;
  let fadeToBlack = false;
  for (const [type, test] of [
    ['preto', (l: LookStats) => l.brightness < BLACK],
    ['flash', (l: LookStats) => l.brightness > WHITE && l.contrast < 0.08],
  ] as const) {
    for (const [s, e] of runs(test)) {
      if (type === 'preto' && s === 0) {
        fadeFromBlack = e < n - 1;
        for (let i = 0; i <= Math.min(n - 1, e + 1); i++) used[i] = true;
        continue;
      }
      if (type === 'preto' && e === n - 1) {
        fadeToBlack = true;
        for (let i = Math.max(0, s - 1); i < n; i++) used[i] = true;
        continue;
      }
      if (s === 0 || e === n - 1) continue;
      // A entrada e a saída do preto (alguns quadros escurecendo) também são desta passagem.
      let a = s;
      while (a > 1 && looks[a - 1].brightness < looks[a - 2].brightness - 0.01 && s - a < fps) a--;
      let b = e;
      while (b < n - 2 && looks[b + 1].brightness < looks[b + 2].brightness - 0.01 && b - e < fps) b++;
      for (let i = a; i <= Math.min(n - 1, b + 1); i++) used[i] = true;
      passages.push({ t: r2(tOf((s + e + 1) / 2)), type, duration: r2((b - a + 1) / fps) });
    }
  }

  // Cortes secos: pico de diferença bem maior que os vizinhos.
  for (let i = 1; i < n; i++) {
    if (used[i]) continue;
    const d = diffs[i];
    const around = Math.max(diffs[i - 1] ?? 0, diffs[i + 1] ?? 0);
    if (d >= cutLevel && d >= around * 1.8) {
      passages.push({ t: r2(tOf(i)), type: 'corte', duration: 0 });
      used[i] = true;
    }
  }

  // Dissolver: 3 ou mais quadros seguidos mudando de forma parecida, com o do meio sendo a mistura.
  const moving = Math.max(0.02, med * 2);
  for (let i = 1; i < n; i++) {
    if (used[i] || diffs[i] < moving) continue;
    let e = i;
    while (e + 1 < n && !used[e + 1] && diffs[e + 1] >= moving) e++;
    const len = e - i + 1;
    if (len >= 3 && len <= fps * 3) {
      const a = frames[i - 1];
      const b = frames[e];
      const span = frameDiff(a, b);
      const mid = (i + e) >> 1;
      const k = (mid - (i - 1)) / (e - (i - 1));
      if (span >= 0.1 && blendError(a, b, frames[mid], k) < span * 0.35) {
        passages.push({ t: r2(tOf((i - 1 + e) / 2)), type: 'dissolver', duration: r2(len / fps) });
        for (let j = i; j <= e; j++) used[j] = true;
      }
    }
    i = e;
  }

  passages.sort((a, b) => a.t - b.t);
  return { passages, diffs, looks, fadeFromBlack, fadeToBlack };
}

function motionLevel(d: number): MotionLevel {
  return d < 0.008 ? 'parada' : d < 0.025 ? 'leve' : d < 0.06 ? 'moderada' : 'intensa';
}

/** Paleta: até 6 cores que mais aparecem (k-médias em amostras dos quadros). */
export function palette(frames: Uint8Array[], k = 6): PaletteColor[] {
  const pts: number[][] = [];
  const step = Math.max(1, Math.floor(frames.length / 60));
  for (let f = 0; f < frames.length; f += step) {
    const fr = frames[f];
    for (let i = 0; i < fr.length; i += 3 * 5) pts.push([fr[i], fr[i + 1], fr[i + 2]]);
  }
  if (!pts.length) return [];
  const dist = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // Começo determinístico: o primeiro ponto e, depois, sempre o mais longe dos centros escolhidos.
  const centers: number[][] = [pts[0].slice()];
  const near = pts.map((p) => dist(p, centers[0]));
  while (centers.length < k) {
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (near[i] > near[best]) best = i;
    if (near[best] < 200) break;
    centers.push(pts[best].slice());
    for (let i = 0; i < pts.length; i++) near[i] = Math.min(near[i], dist(pts[i], pts[best]));
  }
  const owner = new Array<number>(pts.length).fill(0);
  for (let iter = 0; iter < 10; iter++) {
    const sum = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < pts.length; i++) {
      let bi = 0;
      let bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = dist(pts[i], centers[c]);
        if (d < bd) {
          bd = d;
          bi = c;
        }
      }
      owner[i] = bi;
      const s = sum[bi];
      s[0] += pts[i][0];
      s[1] += pts[i][1];
      s[2] += pts[i][2];
      s[3]++;
    }
    for (let c = 0; c < centers.length; c++) if (sum[c][3]) centers[c] = [sum[c][0] / sum[c][3], sum[c][1] / sum[c][3], sum[c][2] / sum[c][3]];
  }
  const counts = centers.map((_, c) => owner.filter((o) => o === c).length);
  const hex = (c: number[]) => '#' + c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  return centers
    .map((c, i) => ({ hex: hex(c), share: Math.round((counts[i] / pts.length) * 100) }))
    .filter((c) => c.share >= 2)
    .sort((a, b) => b.share - a.share);
}

/** Andamento e ataques do som (mono, AUDIO_RATE). */
export function analyzeAudio(samples: Float32Array, rate = AUDIO_RATE): { audio: AudioAnalysis; onsets: number[] } {
  const hop = Math.round(rate / 62.5); // 16 ms
  const n = Math.floor(samples.length / hop);
  const energy: number[] = [];
  let loud = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) s += samples[j] * samples[j];
    const rms = Math.sqrt(s / hop);
    if (rms > 0.01) loud++;
    energy.push(Math.log10(rms + 1e-4));
  }
  const env = energy.map((e, i) => (i ? Math.max(0, e - energy[i - 1]) : 0));
  const fpsEnv = rate / hop;
  // Ataques: picos do envelope bem acima da média.
  const mean = env.reduce((a, b) => a + b, 0) / Math.max(1, env.length);
  const sd = Math.sqrt(env.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, env.length));
  const onsets: number[] = [];
  let last = -1;
  for (let i = 1; i < env.length - 1; i++) {
    // Um ataque de verdade sobe pelo menos ~2 dB (oscilações mínimas de um som contínuo não contam).
    if (env[i] > 0.1 && env[i] > mean + 1.5 * sd && env[i] >= env[i - 1] && env[i] >= env[i + 1] && i - last > fpsEnv * 0.1) {
      onsets.push(i / fpsEnv);
      last = i;
    }
  }
  // Andamento: autocorrelação do envelope entre 70 e 180 BPM.
  const centered = env.map((e) => e - mean);
  const ac = (lag: number) => {
    let s = 0;
    for (let i = lag; i < centered.length; i++) s += centered[i] * centered[i - lag];
    return s;
  };
  const zero = ac(0) || 1;
  let bestLag = 0;
  let bestVal = 0;
  for (let lag = Math.floor((fpsEnv * 60) / 180); lag <= Math.ceil((fpsEnv * 60) / 70); lag++) {
    const v = ac(lag);
    if (v > bestVal) {
      bestVal = v;
      bestLag = lag;
    }
  }
  const beatStrength = clamp(bestVal / zero, 0, 1);
  const audio: AudioAnalysis = { beatStrength: r2(beatStrength), soundShare: r2(n ? loud / n : 0) };
  // Som que quase não varia (tom contínuo, ruído) não tem batida, mesmo com uma ondulação regular.
  const eMean = energy.reduce((a, b) => a + b, 0) / Math.max(1, energy.length);
  const eSd = Math.sqrt(energy.reduce((a, b) => a + (b - eMean) ** 2, 0) / Math.max(1, energy.length));
  if (bestLag && beatStrength >= 0.15 && eSd >= 0.15) audio.bpm = Math.round((60 * fpsEnv) / bestLag);
  return { audio, onsets };
}

function pacingLabel(avg: number): string {
  if (avg < 1.5) return 'muito rápido (corte a cada menos de 1,5 s)';
  if (avg < 3) return 'rápido (corte a cada 1,5 a 3 s)';
  if (avg <= 5) return 'dinâmico (corte a cada 3 a 5 s)';
  if (avg <= 8) return 'calmo (planos de 5 a 8 s)';
  return 'lento (planos longos)';
}

/** setColor aproximado: a distância da referência para um vídeo comum, sem tratamento. */
export function colorSuggestion(look: LookStats): Record<string, number> {
  const out: Record<string, number> = {};
  const contrast = Math.round(clamp(((look.contrast - 0.2) / 0.2) * 60, -40, 40));
  const saturation = look.saturation < 0.06 ? -100 : Math.round(clamp(((look.saturation - 0.3) / 0.3) * 60, -60, 50));
  const temperature = Math.round(clamp(look.warmth * 200, -35, 35));
  const exposure = r1(clamp((look.brightness - 0.42) * 3, -1, 1));
  if (Math.abs(contrast) >= 5) out.contrast = contrast;
  if (Math.abs(saturation) >= 5) out.saturation = saturation;
  if (Math.abs(temperature) >= 5) out.temperature = temperature;
  if (Math.abs(exposure) >= 0.2) out.exposure = exposure;
  return out;
}

function describeLook(look: LookStats): string {
  const parts: string[] = [];
  parts.push(look.brightness < 0.3 ? 'escuro' : look.brightness > 0.6 ? 'claro' : 'brilho médio');
  if (look.contrast > 0.25) parts.push('contrastado');
  else if (look.contrast < 0.14) parts.push('pouco contraste (lavado)');
  if (look.saturation < 0.06) parts.push('preto e branco');
  else if (look.saturation < 0.2) parts.push('cores apagadas');
  else if (look.saturation > 0.45) parts.push('cores fortes');
  if (look.warmth > 0.06) parts.push('quente');
  else if (look.warmth < -0.04) parts.push('frio');
  return parts.join(', ');
}

const PASSAGE_NAME: Record<PassageType, [string, string]> = { corte: ['corte seco', 'cortes secos'], dissolver: ['dissolver', 'dissolver'], preto: ['pelo preto', 'pelo preto'], flash: ['flash branco', 'flashes brancos'] };
const TRANSITION_OP: Record<Exclude<PassageType, 'corte'>, string> = { dissolver: 'dissolve', preto: 'fadeBlack', flash: 'flashWhite' };

/** Junta tudo numa receita. `duration` é a do arquivo (pode ser maior que a parte analisada). */
export function analyzeReference(video: RgbFrames, duration: number, audioSamples?: Float32Array | null): ReferenceAnalysis {
  const analyzed = video.frames.length / video.fps;
  const { passages, diffs, looks, fadeFromBlack, fadeToBlack } = detectPassages(video);

  // Planos entre as passagens (as de duração ocupam a metade de cada lado).
  const bounds = [0, ...passages.map((p) => p.t), analyzed];
  const shots: Shot[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const start = bounds[i];
    const end = bounds[i + 1];
    if (end - start < 0.2) continue;
    const a = Math.ceil(start * video.fps) + 1;
    const b = Math.floor(end * video.fps) - 1;
    const inside = diffs.slice(a, b + 1);
    shots.push({ start: r2(start), end: r2(end), motion: motionLevel(median(inside.length ? inside : [0])) });
  }
  const lens = shots.map((s) => s.end - s.start);
  const avg = lens.reduce((a, b) => a + b, 0) / Math.max(1, lens.length);
  // Mudanças na tela (corte, texto ou elemento entrando, troca brusca de movimento): picos de diferença.
  const med = median(diffs.slice(1));
  const changeLevel = Math.max(0.015, med * 2.5);
  const changeTimes: number[] = passages.map((p) => p.t);
  for (let i = 1; i < diffs.length - 1; i++) {
    const t = i / video.fps;
    if (diffs[i] >= changeLevel && diffs[i] >= diffs[i - 1] && diffs[i] >= diffs[i + 1] && changeTimes.every((c) => Math.abs(c - t) >= 0.4)) changeTimes.push(t);
  }
  const changes = changeTimes.length;
  const pacing = {
    avgShot: r2(avg),
    medianShot: r2(median(lens)),
    shortest: r2(Math.min(...lens, analyzed)),
    longest: r2(Math.max(...lens, 0)),
    cutsPerMinute: r1(analyzed > 0 ? (passages.length / analyzed) * 60 : 0),
    label: pacingLabel(avg),
    changes,
    changeEvery: r2(analyzed / (changes + 1)),
  };

  const byLevel: Record<MotionLevel, number> = { parada: 0, leve: 0, moderada: 0, intensa: 0 };
  for (let i = 0; i < shots.length; i++) byLevel[shots[i].motion] += lens[i];
  const level = (Object.keys(byLevel) as MotionLevel[]).reduce((best, k) => (byLevel[k] > byLevel[best] ? k : best), 'parada');
  for (const k of Object.keys(byLevel) as MotionLevel[]) byLevel[k] = Math.round((byLevel[k] / Math.max(0.01, analyzed)) * 100);

  // Cor: média dos quadros que não são preto nem flash.
  const content = looks.filter((l) => l.brightness >= BLACK && l.brightness <= WHITE);
  const avgOf = (key: keyof LookStats) => (content.length ? content.reduce((a, l) => a + l[key], 0) / content.length : 0);
  const look: LookStats = { brightness: r2(avgOf('brightness')), contrast: r2(avgOf('contrast')), saturation: r2(avgOf('saturation')), warmth: r2(avgOf('warmth')) };
  const colors = palette(video.frames);
  const suggestion = colorSuggestion(look);

  let audio: AudioAnalysis | undefined;
  if (audioSamples && audioSamples.length > AUDIO_RATE / 2) {
    const r = analyzeAudio(audioSamples);
    audio = r.audio;
    const cuts = passages.filter((p) => p.type === 'corte');
    if (cuts.length && r.onsets.length && audio.soundShare > 0.3)
      audio.cutsOnBeat = r2(cuts.filter((c) => r.onsets.some((o) => Math.abs(o - c.t) <= 0.12)).length / cuts.length);
  }

  // A receita em frases, com números que a IA usa direto.
  const recipe: string[] = [];
  const count = (t: PassageType) => passages.filter((p) => p.type === t).length;
  recipe.push(
    shots.length <= 1
      ? `Ritmo: um plano só em ${fmt(analyzed)} s, sem cortes. O que muda na tela vem do movimento, dos textos e das animações (veja os quadros).`
      : `Ritmo ${pacing.label}: ${shots.length} planos em ${fmt(analyzed)} s, um corte a cada ${fmt(pacing.avgShot)} s em média (mediana ${fmt(pacing.medianShot)} s; de ${fmt(pacing.shortest)} a ${fmt(pacing.longest)} s), ${fmt(pacing.cutsPerMinute, 0)} cortes por minuto.`,
  );
  recipe.push(`Algo muda na tela a cada ~${fmt(pacing.changeEvery)} s em média (${changes} mudança${changes === 1 ? '' : 's'}: cortes, textos e elementos entrando, trocas de movimento).`);
  const kinds = (['corte', 'dissolver', 'preto', 'flash'] as PassageType[]).filter((t) => count(t));
  if (kinds.length) {
    const tr = kinds.filter((t) => t !== 'corte') as Exclude<PassageType, 'corte'>[];
    const avgDur = (t: PassageType) => passages.filter((p) => p.type === t).reduce((a, p) => a + p.duration, 0) / Math.max(1, count(t));
    recipe.push(
      `Passagens: ${kinds.map((t) => `${count(t)} ${PASSAGE_NAME[t][count(t) === 1 ? 0 : 1]}`).join(', ')}.` +
        (tr.length ? ` Transições: ${tr.map((t) => `${TRANSITION_OP[t]} de ~${fmt(avgDur(t))} s`).join(', ')} (setTransition); o resto é corte seco.` : ' Só cortes secos: nada de transição entre as cenas.'),
    );
  }
  if (fadeFromBlack || fadeToBlack) recipe.push(`${fadeFromBlack ? 'Começa saindo do preto' : ''}${fadeFromBlack && fadeToBlack ? ' e ' : ''}${fadeToBlack ? (fadeFromBlack ? 'termina no preto' : 'Termina no preto') : ''}.`);
  const motionText: Record<MotionLevel, string> = {
    parada: 'imagem quase sempre parada (tripé): o movimento vem dos cortes e dos textos',
    leve: 'movimento leve (câmera na mão ou zoom lento): use slowZoom ou kenBurns nos planos parados',
    moderada: 'movimento moderado: câmera andando, zoom ou objetos se mexendo; nenhum plano parado',
    intensa: 'movimento intenso: câmera rápida, chicotes e muita ação; use punch, shake e zoom nos cortes',
  };
  recipe.push(`Movimento: ${motionText[level]} (${(Object.keys(byLevel) as MotionLevel[]).filter((k) => byLevel[k]).map((k) => `${byLevel[k]}% ${k}`).join(', ')}).`);
  recipe.push(
    `Cor: ${describeLook(look)}. Paleta: ${colors.slice(0, 6).map((c) => `${c.hex} (${c.share}%)`).join(', ')}.` +
      (Object.keys(suggestion).length ? ` Ponto de partida na tela Cor: setColor ${JSON.stringify(suggestion)} em todos os vídeos (confira com o seu material).` : ''),
  );
  if (audio) {
    if (audio.bpm)
      recipe.push(
        `Som: batida de ~${audio.bpm} BPM (uma batida a cada ${fmt(60 / audio.bpm, 2)} s)` +
          (audio.cutsOnBeat !== undefined ? `; ${Math.round(audio.cutsOnBeat * 100)}% dos cortes caem num ataque do som${audio.cutsOnBeat >= 0.5 ? ': corte na batida' : ''}.` : '.'),
      );
    else if (audio.soundShare > 0.3) recipe.push('Som: sem batida regular (fala ou trilha ambiente); os cortes seguem as frases, não a música.');
    else recipe.push('Som: quase sem som.');
  }
  if (duration > analyzed + 0.5) recipe.push(`Foram analisados os primeiros ${fmt(analyzed, 0)} s de ${fmt(duration, 0)} s.`);

  return {
    version: ANALYSIS_VERSION,
    duration: r2(duration),
    analyzed: r2(analyzed),
    shots,
    passages,
    fadeFromBlack,
    fadeToBlack,
    pacing,
    motion: { level, byLevel },
    palette: colors,
    look,
    colorSuggestion: suggestion,
    ...(audio ? { audio } : {}),
    recipe,
  };
}

/** Tempos (s do arquivo) para ver um quadro de cada parte: o meio de até `max` planos espalhados. */
export function keyframeTimes(a: Pick<ReferenceAnalysis, 'shots' | 'analyzed'>, max = 4): number[] {
  const shots = a.shots.length ? a.shots : [{ start: 0, end: a.analyzed, motion: 'parada' as MotionLevel }];
  const pick: number[] = [];
  for (let i = 0; i < max && i < shots.length; i++) {
    const s = shots[Math.round((i * (shots.length - 1)) / Math.max(1, Math.min(max, shots.length) - 1))];
    const t = r2((s.start + s.end) / 2);
    if (!pick.includes(t)) pick.push(t);
  }
  return pick;
}

/** Versão compacta para a IA: a receita e os números, sem a lista inteira de quadros. */
export function compactAnalysis(a: ReferenceAnalysis) {
  const MAX = 40;
  return {
    duration: a.duration,
    analyzed: a.analyzed,
    recipe: a.recipe,
    pacing: a.pacing,
    motion: a.motion,
    look: a.look,
    palette: a.palette,
    colorSuggestion: a.colorSuggestion,
    ...(a.audio ? { audio: a.audio } : {}),
    // "início-fim:movimento" de cada plano e "tempo:tipo" de cada passagem que não é corte seco.
    shots: a.shots.slice(0, MAX).map((s) => `${s.start}-${s.end}:${s.motion}`),
    ...(a.shots.length > MAX ? { moreShots: a.shots.length - MAX } : {}),
    transitions: a.passages.filter((p) => p.type !== 'corte').slice(0, MAX).map((p) => `${p.t}:${p.type}:${p.duration}`),
  };
}
