// Render de rascunho para a IA: o vídeo como vai ficar (gravado + rascunho + etapas que ainda esperam), quadro a
// quadro e em baixa resolução, com o MESMO renderFrame da exportação. Cada quadro vira uma assinatura (a cor média de
// uma grade) e a conferência de continuidade (src/core/frameCheck.ts) acha trocas, saltos, piscadas e buracos.
// Volta para a IA: uma folha com miniaturas do vídeo inteiro e, para cada aviso, os quadros de antes e depois com a
// área marcada. Nada é gravado em disco e a prévia da pessoa não anda (os vídeos abrem em elementos próprios).
//
// Pode levar mais que o tempo de uma chamada: roda em segundo plano, e a IA pergunta de novo com o checkId.

import { checkFps, checkFrames, type FrameIssue, type FrameSample, frameSignature, sampleTimes } from '../core/frameCheck';
import { newId, type Project } from '../core/model';
import { renderFrame, videosToShow } from '../core/render';
import { colorize } from './colorPass';
import { fontsReady } from './fonts';
import { imageGetter, imagePool } from './images';
import { cutouts } from './cutouts';
import { erases } from './erases';
import { proxies } from './proxies';
import { scene3d, sure3d } from './scene3dPass';
import { transition } from './transitionPass';
import { effect } from './effectPass';
import { preflight, seekExact, VideoPool } from './video';
import { letVisualPass } from './visualGate';

/** Lado maior do quadro analisado (px). */
const ANALYSIS_LONG = 256;
/** Lado maior das miniaturas da folha do vídeo inteiro e dos quadros dos avisos. */
const THUMB_LONG = 160;
const PAIR_LONG = 320;
const MAX_THUMBS = 24;
const MAX_PAIRS = 4;
const MAX_FRAMES = 900;
const GUTTER = 6;
const LABEL = 16;

export interface DraftCheckOptions {
  fps?: number;
  start?: number;
  end?: number;
}

export interface DraftIssueOut extends Omit<FrameIssue, 'strength'> {
  /** Número do aviso (o mesmo da folha de pares). */
  n: number;
}

export interface DraftCheckOutput {
  state: 'done';
  checkId: string;
  revision: number;
  proposalId?: string;
  range: { start: number; end: number };
  fps: number;
  frames: number;
  /** Tamanho em que cada quadro foi desenhado (px). */
  size: [number, number];
  ok: boolean;
  issues: DraftIssueOut[];
  sceneChanges: number[];
  /** Tempos das miniaturas da folha do vídeo inteiro (primeira imagem). */
  sheetTimes: number[];
  /** Avisos desenhados na segunda imagem (antes e depois de cada um). */
  pairs: number[];
  seconds: number;
  /** PNG em base64: miniaturas do vídeo inteiro. */
  png: string;
  /** PNG em base64: os quadros de cada aviso, com a área marcada. */
  pairsPng?: string;
}

export interface DraftJob {
  id: string;
  key: string;
  revision: number;
  proposalId?: string;
  fps: number;
  start: number;
  end: number;
  total: number;
  done: number;
  state: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
  /** O estado do projeto (sem o trecho nem o fps): outro estado da mesma proposta cancela esta conferência. */
  project: string;
  /** Avisados a cada quadro pronto: quem espera não depende só do relógio, que atrasa com a janela atrás de outra. */
  ticks: Set<() => void>;
  result?: DraftCheckOutput;
  error?: string;
  finished: Promise<void>;
  abort: AbortController;
}

const jobs: DraftJob[] = [];
/** A fila: uma conferência só começa quando a de antes termina. */
let line: Promise<void> = Promise.resolve();
const active = (j: DraftJob): boolean => j.state === 'waiting' || j.state === 'running';

/** Impressão digital do projeto e do trecho: o mesmo estado reaproveita a conferência já feita. */
export const projectKey = (p: Project, opts: { fps: number; start: number; end: number }): string => print([p, opts.fps, opts.start, opts.end]);

/** FNV-1a do JSON, sem o número da revisão. */
export function print(value: unknown): string {
  const text = JSON.stringify(value, (k, v) => (k === 'revision' ? undefined : v));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}:${text.length}`;
}

export function draftJob(id: string): DraftJob | undefined {
  return jobs.find((j) => j.id === id);
}

export const draftRunning = (): boolean => jobs.some(active);

/** Quantas conferências ainda passam antes desta (0: é a vez dela). */
export const draftsAhead = (job: DraftJob): number => (job.state === 'waiting' ? jobs.slice(0, jobs.indexOf(job)).filter(active).length : 0);

/** Trecho e fps da conferência (o vídeo inteiro, no fps do projeto até 900 quadros). */
export function draftPlan(p: Project, opts: DraftCheckOptions): { fps: number; start: number; end: number } | { error: string } {
  // Até o fim da última camada que aparece (uma música mais comprida não entra na conta).
  const hidden = new Set(p.tracks.filter((t) => t.hidden).map((t) => t.id));
  const duration = Math.max(0, ...p.clips.filter((c) => c.kind !== 'audio' && c.kind !== 'camera' && !hidden.has(c.trackId)).map((c) => c.start + c.duration));
  if (!(duration > 0)) return { error: 'A linha do tempo está vazia: monte o vídeo antes de conferir.' };
  const start = Math.max(0, Math.min(opts.start ?? 0, duration));
  const end = Math.min(duration, Math.max(opts.end ?? duration, start));
  if (end - start < 0.05) return { error: 'O trecho pedido é curto demais: passe start e end em segundos da linha do tempo.' };
  return { fps: checkFps(p.settings.fps, end - start, opts.fps, MAX_FRAMES), start, end };
}

/**
 * Começa a conferência deste estado do projeto (ou devolve a que já existe para ele). Só uma roda por vez: as outras
 * esperam na fila. Só sai antes da hora a de um estado que já mudou.
 */
export function startDraftCheck(p: Project, meta: { revision: number; proposalId?: string }, plan: { fps: number; start: number; end: number }): DraftJob {
  const key = projectKey(p, plan);
  const existing = jobs.find((j) => j.key === key && (active(j) || j.state === 'done'));
  if (existing) return existing;
  const project = print(p);
  for (const j of jobs) if (active(j) && j.proposalId === meta.proposalId && j.project !== project) j.abort.abort();
  const times = sampleTimes(plan.start, plan.end, plan.fps, MAX_FRAMES);
  const job: DraftJob = {
    id: newId('chk'),
    key,
    revision: meta.revision,
    ...(meta.proposalId ? { proposalId: meta.proposalId } : {}),
    ...plan,
    total: times.length,
    done: 0,
    state: 'waiting',
    project,
    ticks: new Set(),
    finished: Promise.resolve(),
    abort: new AbortController(),
  };
  job.finished = line.then(() => {
    job.abort.signal.throwIfAborted();
    job.state = 'running';
    return run(job, p, times);
  }).then(
    (result) => {
      job.result = result;
      job.state = 'done';
    },
    (error: unknown) => {
      job.state = job.abort.signal.aborted ? 'cancelled' : 'failed';
      job.error = job.state === 'cancelled' ? 'Conferência cancelada: o projeto mudou e outra começou.' : error instanceof Error ? error.message : String(error);
    },
  );
  line = job.finished;
  jobs.push(job);
  // As últimas ficam para o checkId; quem ainda está na fila nunca sai.
  for (let i = 0; jobs.length > 6 && i < jobs.length; ) if (active(jobs[i])) i++; else jobs.splice(i, 1);
  return job;
}

/** Devolve a vez à interface. Por mensagem, e não por setTimeout: com a janela atrás de outra, o relógio anda de 1 em 1 s. */
const yieldToUi = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => (port1.close(), resolve());
    port2.postMessage(0);
  });
const fmt = (t: number) => `${String(Math.round(t * 100) / 100).replace('.', ',')} s`;
const sizeFor = (p: Project, long: number) => {
  const k = long / Math.max(p.settings.width, p.settings.height);
  return { k, w: Math.max(1, Math.round(p.settings.width * k)), h: Math.max(1, Math.round(p.settings.height * k)) };
};

async function run(job: DraftJob, p: Project, times: number[]): Promise<DraftCheckOutput> {
  const signal = job.abort.signal;
  const t0 = performance.now();
  // Os proxies prontos: mesmo enquadramento do original e bem mais rápidos de posicionar quadro a quadro.
  const pool = new VideoPool(() => undefined, false, undefined, (m) => proxies.readyPath(m));
  try {
    const bad = await preflight(pool, p, signal);
    signal.throwIfAborted();
    if (bad.length) throw new Error(`Não consegui abrir estes vídeos:\n${bad.join('\n')}`);
    const badImages = await imagePool.ready(p, signal);
    signal.throwIfAborted();
    if (badImages.length) throw new Error(`Não consegui abrir estas imagens:\n${badImages.join('\n')}`);
    const badCuts = await cutouts.ready(p, signal);
    signal.throwIfAborted();
    if (badCuts.length) throw new Error(`Não consegui recortar a pessoa:\n${badCuts.join('\n')}`);
    const badErases = await erases.ready(p, signal);
    signal.throwIfAborted();
    if (badErases.length) throw new Error(badErases.join('\n'));
    await fontsReady();
    const images = imageGetter(p);

    const draw = async (ctx: OffscreenCanvasRenderingContext2D, t: number, scale: number) => {
      const shown = videosToShow(p, t);
      const protect = new Set(shown.map((x) => x.clip.id));
      for (const { clip, src } of shown) {
        const el = pool.element(clip, p, protect);
        if (el) await seekExact(el, src, signal);
      }
      await cutouts.open(p, t);
      await erases.open(p, t);
      signal.throwIfAborted();
      if (pool.failed.size) throw new Error(`Um vídeo parou de abrir: ${[...pool.failed.keys()].join(', ')}`);
      await sure3d(() => renderFrame(ctx, p, t, { getVideoFrame: (c) => pool.frame(c), getImage: images, colorize, transition, scene3d, effect, scale }), () => signal.aborted);
      signal.throwIfAborted();
    };

    const a = sizeFor(p, ANALYSIS_LONG);
    const canvas = new OffscreenCanvas(a.w, a.h);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const contact = contactSheet(p, times);
    const samples: FrameSample[] = [];
    for (let i = 0; i < times.length; i++) {
      await letVisualPass();
      signal.throwIfAborted();
      await draw(ctx, times[i], a.k);
      samples.push({ t: times[i], sig: frameSignature(ctx.getImageData(0, 0, a.w, a.h).data, a.w, a.h) });
      contact.offer(i, canvas);
      job.done = i + 1;
      for (const tick of job.ticks) tick();
      // Projeto só de imagens não espera nada: devolve a vez à interface de tempos em tempos.
      if (i % 6 === 5) await yieldToUi();
    }

    const check = checkFrames(p, samples, 1 / job.fps);
    const issues = check.issues.map(({ strength: _s, ...rest }, i) => ({ ...rest, n: i + 1 }));
    contact.mark(check.issues);
    // Os avisos mais fortes ganham os quadros grandes.
    const strongest = check.issues
      .map((x, i) => ({ x, n: i + 1 }))
      .sort((u, v) => v.x.strength - u.x.strength)
      .slice(0, MAX_PAIRS)
      .sort((u, v) => u.n - v.n);
    let pairsPng: string | undefined;
    if (strongest.length) {
      const b = sizeFor(p, PAIR_LONG);
      const frame = new OffscreenCanvas(b.w, b.h);
      const fctx = frame.getContext('2d')!;
      pairsPng = await pairsSheet(strongest, b.w, b.h, async (t) => {
        await draw(fctx, t, b.k);
        return frame;
      });
    }
    return {
      state: 'done',
      checkId: job.id,
      revision: job.revision,
      ...(job.proposalId ? { proposalId: job.proposalId } : {}),
      range: { start: round3(job.start), end: round3(job.end) },
      fps: job.fps,
      frames: samples.length,
      size: [a.w, a.h],
      ok: check.ok,
      issues,
      sceneChanges: check.sceneChanges,
      sheetTimes: contact.times(),
      pairs: strongest.map((s) => s.n),
      seconds: Math.round((performance.now() - t0) / 100) / 10,
      png: contact.png(),
      ...(pairsPng ? { pairsPng } : {}),
    };
  } finally {
    pool.dispose();
  }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function toBase64(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/png').slice('data:image/png;base64,'.length);
}

/** Miniaturas espalhadas pelo trecho todo, com o tempo em cima; os avisos ganham moldura vermelha e o número. */
function contactSheet(p: Project, times: number[]) {
  const count = Math.min(MAX_THUMBS, times.length);
  const picks = new Map<number, number>();
  for (let k = 0; k < count; k++) picks.set(count === 1 ? 0 : Math.round((k * (times.length - 1)) / (count - 1)), k);
  const { w, h } = sizeFor(p, THUMB_LONG);
  const cols = Math.min(count, p.settings.width >= p.settings.height ? 6 : 8);
  const rows = Math.ceil(count / cols);
  const sheet = document.createElement('canvas');
  sheet.width = cols * (w + GUTTER) + GUTTER;
  sheet.height = rows * (h + LABEL + GUTTER) + GUTTER;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = '#22262c';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.font = '12px sans-serif';
  const cell = (k: number) => ({ x: GUTTER + (k % cols) * (w + GUTTER), y: GUTTER + Math.floor(k / cols) * (h + LABEL + GUTTER) });
  const shownTimes: number[] = [];
  return {
    offer(i: number, frame: OffscreenCanvas) {
      const k = picks.get(i);
      if (k === undefined) return;
      const { x, y } = cell(k);
      ctx.fillStyle = '#e8edf3';
      ctx.fillText(fmt(times[i]), x + 2, y + 12);
      ctx.drawImage(frame, x, y + LABEL, w, h);
      shownTimes[k] = round3(times[i]);
    },
    mark(issues: FrameIssue[]) {
      ctx.lineWidth = 3;
      for (const [n, issue] of issues.entries()) {
        let best = 0;
        for (let k = 1; k < shownTimes.length; k++) if (Math.abs(shownTimes[k] - issue.t) < Math.abs(shownTimes[best] - issue.t)) best = k;
        const { x, y } = cell(best);
        ctx.strokeStyle = '#ff3b30';
        ctx.strokeRect(x + 1.5, y + LABEL + 1.5, w - 3, h - 3);
        ctx.fillStyle = '#ff3b30';
        ctx.fillText(`#${n + 1}`, x + w - 24, y + 12);
      }
    },
    times: () => shownTimes.filter((t) => t !== undefined),
    png: () => toBase64(sheet),
  };
}

const KIND_LABEL: Record<FrameIssue['kind'], string> = { troca: 'troca no mesmo lugar', salto: 'salto', piscada: 'piscada', buraco: 'buraco' };

/** Uma linha por aviso: os quadros de antes e depois (e os do meio, na piscada) com a área que mudou marcada. */
async function pairsSheet(list: { x: FrameIssue; n: number }[], w: number, h: number, render: (t: number) => Promise<OffscreenCanvas>): Promise<string> {
  const perRow = Math.max(...list.map(({ x }) => Math.min(4, x.frames.length)));
  const head = 20;
  const sheet = document.createElement('canvas');
  sheet.width = perRow * (w + GUTTER) + GUTTER;
  sheet.height = list.length * (head + h + LABEL + GUTTER) + GUTTER;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = '#22262c';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  for (const [row, { x: issue, n }] of list.entries()) {
    const y = GUTTER + row * (head + h + LABEL + GUTTER);
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#ffb4ae';
    ctx.fillText(`#${n} ${KIND_LABEL[issue.kind]} em ${fmt(issue.t)}`, GUTTER, y + 14);
    ctx.font = '12px sans-serif';
    const frames = issue.frames.length > 4 ? [issue.frames[0], ...issue.frames.slice(1, 3), issue.frames.at(-1)!] : issue.frames;
    for (const [i, t] of frames.entries()) {
      const x = GUTTER + i * (w + GUTTER);
      ctx.drawImage(await render(t), x, y + head);
      if (issue.box) {
        ctx.strokeStyle = '#ff3b30';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + (issue.box.x / 100) * w, y + head + (issue.box.y / 100) * h, (issue.box.w / 100) * w, (issue.box.h / 100) * h);
      }
      ctx.fillStyle = '#e8edf3';
      ctx.fillText(i === 0 ? `antes: ${fmt(t)}` : i === frames.length - 1 ? `depois: ${fmt(t)}` : fmt(t), x + 2, y + head + h + 13);
    }
  }
  return toBase64(sheet);
}
