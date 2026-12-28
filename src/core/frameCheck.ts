// Conferência quadro a quadro do vídeo como vai ficar (o "render de rascunho" da IA).
//
// O renderer desenha cada quadro em baixa resolução com o mesmo renderFrame da exportação e guarda uma
// assinatura de cada um: a cor média de uma grade de células. Aqui, puro (sem DOM), comparamos os quadros vizinhos
// e cruzamos com a linha do tempo para achar o que a pessoa vê como erro de continuidade:
//   - troca: uma imagem ou vídeo vira outro no mesmo lugar e a cena continua quase igual, mas uma parte muda de
//     aparência (a TV que mudou de modelo no meio, porque cada imagem foi gerada separada);
//   - salto: a imagem muda de repente sem corte, camada entrando ou saindo, transição ou animação que explique;
//   - piscada: algo some ou muda por um ou dois quadros e volta (buraco entre duas camadas, ponto fora do lugar);
//   - buraco: um trecho no meio do vídeo sem nenhuma camada na tela (fica preto).
// Cada aviso traz os quadros de antes e de depois para a IA olhar e decidir se é intencional.

import { type Clip, type ImageClip, type Project, type VideoClip, clipLabel } from './model';
import { evalClipProp, propDef } from './properties';
import { isActiveAt, visibleClipsAt } from './render';
import { FRAME_SLACK } from './time';
import { transitionSpans, visualExtent } from './transitions';
import { fxSpans, wordsOf } from './textFx';
import { CURSOR_END, letterCount } from './typing';

/** Grade da assinatura: células no lado maior do quadro. */
export const GRID_LONG = 32;

export interface FrameSignature {
  cols: number;
  rows: number;
  /** Cor média de cada célula (r, g, b de 0 a 1), linha por linha. */
  rgb: Float32Array;
  /** Luminância média de cada célula (0 a 1). */
  luma: Float32Array;
}

/** Retângulo em % do quadro (canto de cima à esquerda, largura e altura). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FrameDiff {
  /** Diferença média de cor entre os dois quadros (0 a 1). */
  diff: number;
  /** Fração das células que mudaram de verdade. */
  changed: number;
  /** Semelhança da composição: correlação das luminâncias das células (−1 a 1). */
  corr: number;
  /** Diferença média só das células que não mudaram (0 a 1): perto de 0 é a mesma cena com uma parte trocada. */
  rest: number;
  /** Onde mudou, em % do quadro. */
  box: Box | null;
}

/** Uma célula "mudou" quando a cor média dela anda mais que isto (0 a 1, ~25 níveis de 255). */
const CELL_CHANGED = 0.1;

/** Assinatura de um quadro RGBA (o canvas do renderFrame, já opaco). */
export function frameSignature(rgba: ArrayLike<number>, width: number, height: number, gridLong = GRID_LONG): FrameSignature {
  const long = Math.max(width, height);
  const cols = Math.max(1, Math.round((gridLong * width) / long));
  const rows = Math.max(1, Math.round((gridLong * height) / long));
  const n = cols * rows;
  const sum = new Float64Array(n * 3);
  const count = new Uint32Array(n);
  for (let y = 0; y < height; y++) {
    const row = Math.min(rows - 1, Math.floor((y * rows) / height));
    for (let x = 0; x < width; x++) {
      const cell = row * cols + Math.min(cols - 1, Math.floor((x * cols) / width));
      const i = (y * width + x) * 4;
      sum[cell * 3] += rgba[i];
      sum[cell * 3 + 1] += rgba[i + 1];
      sum[cell * 3 + 2] += rgba[i + 2];
      count[cell]++;
    }
  }
  const rgb = new Float32Array(n * 3);
  const luma = new Float32Array(n);
  for (let c = 0; c < n; c++) {
    const k = count[c] ? 255 * count[c] : 255;
    const r = sum[c * 3] / k;
    const g = sum[c * 3 + 1] / k;
    const b = sum[c * 3 + 2] / k;
    rgb[c * 3] = r;
    rgb[c * 3 + 1] = g;
    rgb[c * 3 + 2] = b;
    luma[c] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return { cols, rows, rgb, luma };
}

function correlation(a: Float32Array, b: Float32Array): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma;
    const db = b[i] - mb;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  // Quadro liso (todo de uma cor): a composição é "a mesma" se a cor for parecida.
  if (va / n < 1e-4 || vb / n < 1e-4) return va / n < 1e-4 && vb / n < 1e-4 && Math.abs(ma - mb) < 0.05 ? 1 : 0;
  return cov / Math.sqrt(va * vb);
}

/** Quanto e onde dois quadros diferem. */
export function compareFrames(a: FrameSignature, b: FrameSignature): FrameDiff {
  if (a.cols !== b.cols || a.rows !== b.rows) return { diff: 1, changed: 1, corr: 0, rest: 1, box: { x: 0, y: 0, w: 100, h: 100 } };
  const n = a.cols * a.rows;
  let total = 0;
  let changed = 0;
  let rest = 0;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let c = 0; c < n; c++) {
    const d = (Math.abs(a.rgb[c * 3] - b.rgb[c * 3]) + Math.abs(a.rgb[c * 3 + 1] - b.rgb[c * 3 + 1]) + Math.abs(a.rgb[c * 3 + 2] - b.rgb[c * 3 + 2])) / 3;
    total += d;
    if (d < CELL_CHANGED) {
      rest += d;
      continue;
    }
    changed++;
    const x = c % a.cols;
    const y = Math.floor(c / a.cols);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const box = changed
    ? { x: r1((x0 / a.cols) * 100), y: r1((y0 / a.rows) * 100), w: r1(((x1 - x0 + 1) / a.cols) * 100), h: r1(((y1 - y0 + 1) / a.rows) * 100) }
    : null;
  return { diff: total / n, changed: changed / n, corr: correlation(a.luma, b.luma), rest: changed < n ? rest / (n - changed) : 1, box };
}

/** A mesma cena com uma parte diferente: o resto do quadro ficou praticamente igual. */
export const sameScene = (d: FrameDiff): boolean => d.changed <= 0.75 && d.rest < 0.025;

export type FrameIssueKind = 'troca' | 'salto' | 'piscada' | 'buraco';

export interface FrameIssue {
  kind: FrameIssueKind;
  /** Quando acontece (s da linha do tempo). */
  t: number;
  /** Quadros para comparar (s): antes e depois; na piscada, antes, o do meio e depois. */
  frames: number[];
  /** Onde mudou, em % do quadro. */
  box?: Box;
  clipIds?: string[];
  /** Tamanho da mudança (0 a 1), para escolher os mais fortes. */
  strength: number;
  message: string;
  fix: string;
}

export interface FrameSample {
  t: number;
  sig: FrameSignature;
}

export interface FrameCheckResult {
  ok: boolean;
  /** Mudanças grandes que a edição explica (cortes, camadas entrando ou saindo, transições), em s. */
  sceneChanges: number[];
  issues: FrameIssue[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const fmt = (n: number) => String(r2(n)).replace('.', ',');

/** Mudança mínima entre dois quadros vizinhos para contar como "de repente" (0 a 1). */
const JUMP_MIN = 0.025;
/** ... e quantas vezes maior que o normal daquele trecho ela precisa ser. */
const JUMP_FACTOR = 3;
/** Uma animação que anda mais que isto (fração do quadro, da opacidade...) entre dois quadros explica um salto. */
const FAST_ANIMATION = 0.03;
/** Mais aviso que isto atrapalha: ficam os mais fortes. */
const MAX_ISSUES = 8;

/** O que a camada mostra na tela (as legendas da fala mudam o tempo todo e não contam). */
function visualClips(p: Project): Clip[] {
  const hidden = new Set(p.tracks.filter((t) => t.hidden).map((t) => t.id));
  return p.clips.filter((c) => !hidden.has(c.trackId) && c.kind !== 'audio' && c.kind !== 'camera');
}

/** Quanto uma propriedade animada conta na tela por unidade (posição em px do quadro, escala, opacidade, giro...). */
export function propScale(p: Project, name: string): number {
  const { width, height } = p.settings;
  if (name === 'x') return width;
  if (name === 'y') return height;
  if (name === 'z') return Math.max(width, height);
  if (name === 'scale' || name === 'opacity') return 1;
  if (name === 'rotX' || name === 'rotY' || name === 'rotZ') return 90;
  if (name === 'zoom' || name.startsWith('mask')) return 100;
  if (name === 'count' || name === 'volume') return Infinity;
  const def = propDef(name);
  return def && def.max > def.min ? def.max - def.min : 100;
}

/** Alguma camada à vista se anima depressa entre t0 e t1 (um punch, um piscar, um ponto "hold", a câmera girando)? */
function fastAnimation(p: Project, clips: Clip[], t0: number, t1: number): boolean {
  const all: Clip[] = [...p.clips.filter((c) => c.kind === 'camera'), ...clips];
  for (const c of all) {
    if (!(c.start < t1 + 1e-6 && c.start + c.duration > t0 - 1e-6)) continue;
    if (textFxBusy(c, t0, t1)) return true;
    // Efeito de vídeo (glitch, fita com defeito, filme pulando): a imagem muda de propósito.
    if (c.kind === 'effect') return true;
    if ((c.kind === 'video' || c.kind === 'image' || c.kind === 'shape') && c.videoFx) return true;
    for (const [name, prop] of Object.entries(c.props)) {
      if (!prop.keyframes.length) continue;
      const k = propScale(p, name);
      if (!Number.isFinite(k)) continue;
      if (Math.abs(evalClipProp(c, name, t1) - evalClipProp(c, name, t0)) / k >= FAST_ANIMATION) return true;
      // Um ponto no meio do intervalo pode ir e voltar (piscar): confere também no meio.
      if (Math.abs(evalClipProp(c, name, (t0 + t1) / 2) - evalClipProp(c, name, t0)) / k >= FAST_ANIMATION) return true;
    }
  }
  return false;
}

/** Um efeito de texto mexendo no intervalo (glitch, neon piscando, digitando, hacker...): a mudança é de propósito. */
function textFxBusy(c: Clip, t0: number, t1: number): boolean {
  if ((c.kind !== 'title' && c.kind !== 'caption') || !c.textFx) return false;
  const fx = c.textFx;
  if (fx.loop) return true;
  const { inDur, outDur } = fxSpans(fx, c.duration, letterCount(c.text), wordsOf(c.text), c.text);
  const a = t0 - c.start;
  const b = t1 - c.start;
  // Digitando: o cursor ainda pisca um pouco depois da última letra.
  const inEnd = inDur + (fx.in?.effect === 'typewriter' ? (fx.in.cursor?.end ?? CURSOR_END) : 0);
  return (!!fx.in && a < inEnd + 1e-6 && b > -1e-6) || (!!fx.out && b > c.duration - outDur - 1e-6 && a < c.duration + 1e-6);
}

/** A edição explica uma mudança grande entre t0 e t1? (camada entrando ou saindo, transição, animação rápida) */
function explained(p: Project, clips: Clip[], t0: number, t1: number, dt: number): 'camada' | 'transicao' | 'animacao' | null {
  const lo = t0 - dt * 0.5;
  const hi = t1 + dt * 0.5;
  if (clips.some((c) => (c.start > lo && c.start <= hi) || (c.start + c.duration > lo && c.start + c.duration <= hi))) return 'camada';
  if (transitionSpans(p).some((s) => s.t0 < hi && s.t1 > lo)) return 'transicao';
  if (fastAnimation(p, clips, t0, t1)) return 'animacao';
  return null;
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** O nome que a pessoa vê (o do arquivo, para imagem e vídeo). */
function nameOf(p: Project, c: Clip): string {
  if (c.kind === 'image' || c.kind === 'video') return p.media.find((m) => m.id === c.mediaId)?.name ?? clipLabel(c);
  return clipLabel(c);
}

/** Índice da amostra mais perto de t. */
function nearest(samples: FrameSample[], t: number): number {
  let best = 0;
  for (let i = 1; i < samples.length; i++) if (Math.abs(samples[i].t - t) < Math.abs(samples[best].t - t)) best = i;
  return best;
}

type Handover = { a: ImageClip | VideoClip; b: ImageClip | VideoClip; before: number; after: number };

/**
 * Imagens e vídeos que tomam o lugar de outro: Q começa enquanto P ainda aparece (ou logo que ele sai) e continua
 * depois dele. São os pontos em que um objeto pode "mudar de modelo" sem querer. Com transição, conta a janela dela.
 */
function handovers(p: Project, clips: Clip[], dt: number): Handover[] {
  const media = clips.filter((c): c is ImageClip | VideoClip => c.kind === 'image' || c.kind === 'video');
  const out: Handover[] = [];
  for (const a of media) {
    const [aStart, aEnd] = visualExtent(p, a);
    for (const b of media) {
      if (a === b || a.mediaId === b.mediaId) continue;
      const [bStart, bEnd] = visualExtent(p, b);
      if (!(bStart > aStart + 1e-6 && bStart <= aEnd + dt * 1.5 && bEnd > aEnd + 1e-6)) continue;
      out.push({ a, b, before: Math.max(aStart, bStart - dt), after: Math.max(aEnd, bStart) });
    }
  }
  return out;
}

/** Um vão maior que isto (quadros) entre dois vídeos é escolha (um respiro no preto), não emenda aberta. */
const GAP_MAX_FRAMES = 3;

/**
 * Os vãos curtos entre um vídeo e o seguinte em que cai pelo menos um quadro do projeto, vistos na linha do tempo (a
 * conferência pode olhar menos quadros por segundo que o projeto e pular justamente esse). `t` é o primeiro quadro do
 * vão, `to` o primeiro do vídeo seguinte.
 */
function videoGaps(p: Project, clips: Clip[]): { a: Clip; b: Clip; t: number; to: number; n: number; frame: number }[] {
  const fps = p.settings.fps;
  const out: { a: Clip; b: Clip; t: number; to: number; n: number; frame: number }[] = [];
  let a: Clip | null = null;
  for (const b of clips.filter((c) => c.kind === 'video').sort((x, y) => x.start - y.start)) {
    if (a) {
      // O primeiro quadro que `a` já não mostra e o primeiro que `b` mostra (a mesma folga de coversFrame).
      const from = Math.ceil((a.start + a.duration - FRAME_SLACK) * fps);
      const to = Math.ceil((b.start - FRAME_SLACK) * fps);
      if (to > from && to - from <= GAP_MAX_FRAMES) out.push({ a, b, t: from / fps, to: to / fps, n: to - from, frame: 1 / fps });
    }
    if (!a || b.start + b.duration > a.start + a.duration) a = b;
  }
  return out;
}

/**
 * Confere a sequência de quadros (em ordem, no mesmo tamanho) contra a linha do tempo. `dt` é o intervalo entre as
 * amostras (1/fps da conferência).
 */
export function checkFrames(p: Project, samples: FrameSample[], dt: number): FrameCheckResult {
  const issues: FrameIssue[] = [];
  const sceneChanges: number[] = [];
  if (samples.length < 2) return { ok: true, sceneChanges, issues };
  const clips = visualClips(p);
  const first = samples[0].t;
  const last = samples[samples.length - 1].t;
  const pairs = samples.slice(1).map((s, i) => compareFrames(samples[i].sig, s.sig));
  const near = (t: number, range = dt * 1.5) => clips.filter((c) => Math.abs(c.start - t) <= range || Math.abs(c.start + c.duration - t) <= range).map((c) => c.id);
  const busy: [number, number][] = [];
  const taken = (t0: number, t1: number) => busy.some(([a, b]) => t0 < b + 1e-6 && t1 > a - 1e-6);

  // 1. Trocas no mesmo lugar: o quadro antes e depois da passagem parecem a mesma cena, mas uma parte mudou.
  for (const h of handovers(p, clips, dt)) {
    if (h.before < first - 1e-6 || h.after > last + dt) continue;
    const ib = nearest(samples, h.before);
    let ia = nearest(samples, h.after);
    if (samples[ia].t < h.after - 1e-6 && ia + 1 < samples.length) ia++;
    if (ia <= ib) continue;
    const d = compareFrames(samples[ib].sig, samples[ia].sig);
    // Nada visível mudou (imagem igual, ou escondida atrás de outra) ou virou outra cena (corte de verdade).
    if (d.diff < 0.012 || d.changed < 0.02) continue;
    if (!sameScene(d)) {
      sceneChanges.push(r2(h.after));
      continue;
    }
    const t = r2(h.b.start);
    const same = issues.find((x) => x.kind === 'troca' && x.frames[0] === r3(samples[ib].t) && x.frames[1] === r3(samples[ia].t));
    if (same) {
      same.clipIds = [...new Set([...(same.clipIds ?? []), h.a.id, h.b.id])];
      continue;
    }
    busy.push([samples[ib].t, samples[ia].t]);
    issues.push({
      kind: 'troca',
      t,
      frames: [r3(samples[ib].t), r3(samples[ia].t)],
      ...(d.box ? { box: d.box } : {}),
      clipIds: [h.a.id, h.b.id],
      strength: d.diff + d.changed,
      message: `Em ${fmt(h.b.start)} s, “${nameOf(p, h.a)}” dá lugar a “${nameOf(p, h.b)}” e a cena continua quase igual, mas a área marcada muda de aparência. Se é o mesmo objeto, ele não pode mudar de forma, cor ou modelo de um quadro para o outro.`,
      fix: 'Compare os dois quadros. Se é o mesmo objeto, use UMA imagem para ele do começo ao fim e faça a mudança (acender, piscar, texto, brilho) com camadas por cima dela: forma, máscara, opacidade. Se as imagens são versões diferentes do mesmo objeto, escolha uma. Se é outra cena de propósito, siga.',
    });
  }

  // 2. Buracos: no meio do vídeo, nenhuma camada na tela.
  let gapStart = -1;
  for (let i = 0; i <= samples.length; i++) {
    const t = samples[i]?.t;
    const empty = i < samples.length && !visibleClipsAt(p, t).some((c) => c.kind !== 'caption');
    if (empty && gapStart < 0) gapStart = i;
    if (!empty && gapStart >= 0) {
      const a = samples[gapStart].t;
      const b = samples[i - 1].t;
      // No começo e no fim é o vídeo começando ou acabando (um preto de abertura é escolha).
      if (gapStart > 0 && i < samples.length) {
        busy.push([samples[gapStart - 1].t, samples[i].t]);
        const frames = gapStart - 1 === i - 1 ? [samples[gapStart - 1].t, samples[i].t] : [samples[gapStart - 1].t, a, samples[i].t];
        const n = i - gapStart;
        issues.push({
          kind: 'buraco',
          t: r2(a),
          frames: frames.map(r3),
          clipIds: [...new Set([...near(a), ...near(samples[i].t)])].slice(0, 6),
          strength: 1,
          message: `De ${fmt(a)} a ${fmt(b + dt)} s (${n} quadro${n > 1 ? 's' : ''}) não há nenhuma camada na tela: fica preto.`,
          fix: 'Feche o buraco: estique o clipe de antes (trimClip edge "end") ou puxe o de depois (updateClip start), emendando um no outro.',
        });
      }
      gapStart = -1;
    }
  }

  // Um vão curto entre dois vídeos com um texto ou uma forma por cima: há camada na tela, mas atrás dela fica preto.
  for (const h of videoGaps(p, clips)) {
    if (h.t < first - 1e-6 || h.to > last + dt || taken(h.t, h.t)) continue;
    // Uma imagem ou forma pode estar tapando o vão: só conta se o quadro mudou de verdade (ou se nada disso aparece).
    if (visibleClipsAt(p, h.t).some((c) => c.kind === 'image' || c.kind === 'shape')) {
      const i = samples.findIndex((x) => x.t >= h.t - 1e-6 && x.t < h.to - 1e-6);
      if (i < 1 || i + 1 >= samples.length || pairs[i - 1].diff < JUMP_MIN || pairs[i].diff < JUMP_MIN) continue;
    }
    busy.push([h.t, h.t]);
    issues.push({
      kind: 'buraco',
      t: r2(h.t),
      frames: [h.t - h.frame, h.t, h.to].map(r3),
      clipIds: [h.a.id, h.b.id],
      strength: 1,
      message: `Em ${fmt(h.t)} s há um vão de ${h.n} quadro${h.n > 1 ? 's' : ''} entre “${nameOf(p, h.a)}” e “${nameOf(p, h.b)}”: o vídeo pisca preto, mesmo com outra camada por cima.`,
      fix: `Emende os dois: updateClip "${h.b.id}" com start ${r3(h.a.start + h.a.duration)} (o fim do primeiro).`,
    });
  }

  // 3. Piscadas: o quadro do meio é diferente dos dois vizinhos, que são parecidos entre si.
  for (let i = 0; i + 1 < pairs.length; i++) {
    for (const span of [1, 2]) {
      const j = i + span;
      if (j >= pairs.length) continue;
      const into = pairs[i];
      const out = pairs[j];
      if (into.diff < JUMP_MIN || out.diff < JUMP_MIN) continue;
      const around = compareFrames(samples[i].sig, samples[j + 1].sig);
      if (around.diff > 0.4 * Math.min(into.diff, out.diff)) continue;
      const t0 = samples[i].t;
      const t1 = samples[j + 1].t;
      if (taken(t0, t1)) continue;
      // Um piscar de propósito (opacidade animada, preset blink) é animação.
      if (fastAnimation(p, clips, t0, samples[i + 1].t) || fastAnimation(p, clips, samples[j].t, t1)) continue;
      busy.push([t0, t1]);
      const mid = samples.slice(i + 1, j + 1).map((s) => r3(s.t));
      issues.push({
        kind: 'piscada',
        t: r2(samples[i + 1].t),
        frames: [r3(t0), ...mid, r3(t1)],
        ...(into.box ? { box: into.box } : {}),
        clipIds: near(samples[i + 1].t, dt * (span + 1)).slice(0, 6),
        strength: Math.min(into.diff, out.diff) + into.changed,
        message: `Em ${fmt(samples[i + 1].t)} s a área marcada muda por ${span} quadro${span > 1 ? 's' : ''} e volta (pisca).`,
        fix: 'Quase sempre é um buraco de um quadro entre duas camadas seguidas ou um ponto de animação fora do lugar: emende os clipes (o start do segundo = o fim do primeiro) ou corrija o ponto. Se o piscar é de propósito, siga.',
      });
      break;
    }
  }

  // 4. Saltos: mudança de repente, bem maior que o normal do trecho, sem nada na edição que explique.
  for (let i = 0; i < pairs.length; i++) {
    const d = pairs[i];
    if (d.diff < JUMP_MIN || d.changed < 0.03) continue;
    const window: number[] = [];
    for (let j = Math.max(0, i - 6); j <= Math.min(pairs.length - 1, i + 6); j++) if (Math.abs(j - i) > 1) window.push(pairs[j].diff);
    if (d.diff < JUMP_FACTOR * median(window) + 0.01) continue;
    const t0 = samples[i].t;
    const t1 = samples[i + 1].t;
    const why = explained(p, clips, t0, t1, dt);
    if (why) {
      if (why !== 'animacao' && !sameScene(d)) sceneChanges.push(r2(t1));
      continue;
    }
    if (taken(t0, t1)) continue;
    busy.push([t0, t1]);
    const shown = clips.filter((c) => isActiveAt(c, t0) || isActiveAt(c, t1));
    const insideVideo = shown.some((c) => c.kind === 'video');
    issues.push({
      kind: 'salto',
      t: r2(t1),
      frames: [r3(t0), r3(t1)],
      ...(d.box ? { box: d.box } : {}),
      clipIds: shown.map((c) => c.id).slice(0, 6),
      strength: d.diff + d.changed,
      message: `Entre ${fmt(t0)} e ${fmt(t1)} s a imagem muda de repente (${Math.round(d.changed * 100)}% do quadro) sem corte, camada entrando ou saindo, transição ou animação que explique.`,
      fix: insideVideo
        ? 'Compare os dois quadros. Se o próprio arquivo do vídeo muda de cena ou de objeto aí, corte (splitClip) e use só a parte certa, ou troque o trecho (updateClip "in"). Se é uma camada pulando, confira os pontos de animação dela. Se é de propósito, siga.'
        : 'Compare os dois quadros e confira os pontos de animação das camadas da área marcada. Se é de propósito, siga.',
    });
  }

  const kept = issues.sort((a, b) => b.strength - a.strength).slice(0, MAX_ISSUES).sort((a, b) => a.t - b.t);
  return { ok: kept.length === 0, sceneChanges: [...new Set(sceneChanges)].sort((a, b) => a - b), issues: kept };
}

/** Quantos quadros por segundo a conferência usa: o do projeto, até `maxFrames` quadros no trecho. */
export function checkFps(projectFps: number, duration: number, requested?: number, maxFrames = 900): number {
  const cap = Math.max(1, Math.floor(maxFrames / Math.max(duration, 1e-3)));
  const want = requested ?? projectFps;
  return Math.max(1, Math.min(projectFps, want, Math.max(4, cap)));
}

/** Os tempos das amostras: [start, end) a cada 1/fps, alinhados aos quadros do projeto. */
export function sampleTimes(start: number, end: number, fps: number, maxFrames = 900): number[] {
  const out: number[] = [];
  const first = Math.ceil(start * fps - 1e-6);
  for (let k = first; k / fps < end - 1e-6 && out.length < maxFrames; k++) out.push(k / fps);
  return out;
}
