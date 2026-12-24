// Conferir o "Atrás da pessoa" quadro a quadro (src/core/edgeCheck.ts) na interface: para a camada de trás (título,
// imagem ou forma com "Atrás da pessoa"), em cada quadro do trecho, desenha no tamanho do vídeo final, só no pedaço
// em volta da letra: o vídeo sozinho, o molde da pessoa (o mesmo que a camada usa) e a letra sem o recorte. Os vídeos
// vêm do original, em sequência, pelo ffmpeg (como na exportação). Nada é gravado: o resultado fica na memória para a
// prévia marcar os pixels e para a IA ler (com uma folha dos piores quadros).

import { useSyncExternalStore } from 'react';
import { blobPoint, checkEdgeFrame, type EdgeIssueKind, edgeMiss, edgeShift, edgeTruth, jumpFrames } from '../core/edgeCheck';
import { type ClipMatte, hasPerson, isPersonMatte } from '../core/mask';
import { type Clip, type ImageClip, newId, type Project, type VideoClip, type VisualClip, findClip } from '../core/model';
import { drawFlat, isActiveAt, matteAt, matteImage, renderFrame } from '../core/render';
import { evalClipProp } from '../core/properties';
import { applyOps, type Op } from '../core/operations';
import { toSource } from '../core/speed';
import { videosAt } from '../core/transitions';
import { colorize } from './colorPass';
import { effect } from './effectPass';
import { ExportVideos } from './exportVideos';
import { fontsReady } from './fonts';
import { cutouts } from './cutouts';
import { erases } from './erases';
import { settled } from '../core/attach';
import { paintArea } from '../core/cutoutPaint';
import { blobLine, FIX_PUSHES, type FixPlan, fixHelps, pickPush, planFix, planPaintFix, type Spot, spots } from '../core/edgeFix';
import { solving } from './solving';
import { imageGetter, imagePool } from './images';
import { scene3d, sure3d } from './scene3dPass';
import { transition } from './transitionPass';
import { letVisualPass } from './visualGate';
import { preflight, VideoPool } from './video';

/** Folga (px do projeto) em volta da letra no pedaço conferido. */
const PAD = 24;
const MAX_FRAMES = 1200;

/** "Ajustar contorno sozinho": os Contornos gerais testados (px do vídeo final), do que mostra mais ao que esconde mais. */
export const TRY_OFFSETS = [-1.5, -1.25, -1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75];

/** O resultado de um Contorno geral testado no trecho todo: px de vão e de letra sobre a pessoa somados, e quadros ruins. */
export interface OffsetTry {
  offset: number;
  gaps: number;
  over: number;
  bad: number;
}

/** O melhor Contorno geral: o que tem menos vão + letra sobre a pessoa (empate: o mais perto de 0). */
export function bestOffset(tries: readonly OffsetTry[]): OffsetTry | null {
  let best: OffsetTry | null = null;
  for (const t of tries) {
    if (!best) best = t;
    const a = t.gaps + t.over;
    const b = best.gaps + best.over;
    if (a < b || (a === b && Math.abs(t.offset) < Math.abs(best.offset))) best = t;
  }
  return best;
}

/** As ops que deixam o Contorno geral do vídeo `videoId` parado em `offset` (tira os pontos de animação dele). */
export function offsetOps(p: Project, videoId: string, offset: number): Op[] {
  const v = findClip(p, videoId);
  return [
    ...(v?.props.personEdgeOffset?.keyframes.length ? [{ op: 'clearKeyframes', clipId: videoId, prop: 'personEdgeOffset' } as Op] : []),
    { op: 'setProperty', clipId: videoId, prop: 'personEdgeOffset', value: offset },
  ];
}

/** O projeto com o Contorno geral `offset` parado (sem os pontos de animação dele) em todo vídeo com pessoa marcada. */
export function withEdgeOffset(p: Project, offset: number): Project {
  return { ...p, clips: p.clips.map((c) => (hasPerson(c) ? ({ ...c, props: { ...c.props, personEdgeOffset: { value: offset, keyframes: [] } } } as Clip) : c)) };
}

/** Só o recorte como a IA viu (com o pincel e os retoques): sem o Contorno, os lados, a Borda suave e o trato da borda. */
export function withRawCutout(p: Project, videoId: string): Project {
  const zero = { value: 0, keyframes: [] };
  const flat = Object.fromEntries(['personEdgeOffset', 'personEdgeLeft', 'personEdgeRight', 'personEdgeTop', 'personEdgeFeather'].map((k) => [k, zero]));
  return {
    ...p,
    clips: p.clips.map((c) => {
      if (c.id !== videoId || c.kind !== 'video') return c;
      const { fine, light } = c.cutoutTune ?? {};
      return { ...c, props: { ...c.props, ...flat }, cutoutTune: { ...(fine ? { fine } : {}), ...(light ? { light } : {}) } } as Clip;
    }),
  };
}

export interface EdgeCheckBlobOut {
  kind: EdgeIssueKind;
  /** Caixa (px do projeto). */
  x: number;
  y: number;
  w: number;
  h: number;
  px: number;
  /** Um ponto em cima da mancha (px do projeto). */
  at: { x: number; y: number };
}

export interface EdgeCheckFrameOut {
  /** Tempo na linha do tempo (s). */
  t: number;
  gaps: number;
  over: number;
  /** Quanto a borda andou desde o quadro anterior (px, onde há letra); null: sem borda para medir. */
  shift: number | null;
  jump: boolean;
  blobs: EdgeCheckBlobOut[];
  /** Pixels marcados (para a prévia): índices no pedaço `crop`, por tipo. */
  pix?: { vao: number[]; invasao: number[] };
  /** A letra não encosta na pessoa neste quadro. */
  noEdge?: boolean;
}

export interface EdgeCheckJob {
  id: string;
  layerId: string;
  videoId: string;
  state: 'running' | 'done' | 'failed' | 'cancelled';
  done: number;
  total: number;
  error?: string;
  /** O pedaço do quadro conferido (px do projeto). */
  crop?: { x: number; y: number; w: number; h: number };
  frames: EdgeCheckFrameOut[];
  /** PNG em base64: os piores quadros, com os vãos (ciano) e as invasões (vermelho) marcados. */
  png?: string;
  /** Os tempos dos quadros da folha. */
  sheetTimes?: number[];
  /** Com tryOffsets: cada Contorno geral testado e o melhor (o que a tela aplica no "Ajustar contorno sozinho"). */
  tries?: OffsetTry[];
  best?: OffsetTry;
  /** O vídeo da pessoa (onde fica o Contorno geral) e o Contorno geral de quando a conferência começou. */
  offsetNow?: number;
  seconds?: number;
  /** Corrigir a pior mancha: a mancha, os traços testados (px = vão + letra sobre a pessoa no trecho dela) e o melhor. */
  fix?: EdgeFix;
  /** O projeto conferido. */
  project: Project;
  finished: Promise<void>;
  abort: AbortController;
}

export interface EdgeFix {
  plan: FixPlan;
  before?: number;
  tries?: { push: number; px: number }[];
  /** O traço que deixa menos mancha; null: nenhum melhora de verdade. */
  best?: { push: number; px: number; ops: Op[] } | null;
}

/** Um quadro "ruim": mancha de vão ou invasão que conta, ou um salto. */
export const frameBad = (f: EdgeCheckFrameOut): boolean => f.gaps + f.over >= 6 || f.jump;
/** Um quadro "atenção": alguma mancha pequena. */
export const frameWarn = (f: EdgeCheckFrameOut): boolean => !frameBad(f) && f.gaps + f.over > 0;

const jobs: EdgeCheckJob[] = [];
let version = 0;
/** As marcas (ciano/vermelho) da conferência escondidas na prévia, para ver a imagem limpa. Conferência nova mostra de novo. */
let marksHidden = false;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

export const edgeChecks = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  marksHidden: () => marksHidden,
  setMarksHidden(on: boolean): void {
    if (marksHidden === on) return;
    marksHidden = on;
    emit();
  },
  running: () => jobs.some((j) => j.state === 'running'),
  get: (id: string) => jobs.find((j) => j.id === id),
  /** A última conferência da camada. */
  forLayer: (layerId: string) => [...jobs].reverse().find((j) => j.layerId === layerId),
  /** A conferência pronta que tem o quadro do instante `t` (para a prévia marcar). */
  frameAt(layerId: string, t: number): { job: EdgeCheckJob; frame: EdgeCheckFrameOut } | null {
    const job = this.forLayer(layerId);
    if (!job || !job.frames.length) return null;
    let best: EdgeCheckFrameOut | null = null;
    for (const f of job.frames) if (!best || Math.abs(f.t - t) < Math.abs(best.t - t)) best = f;
    if (!best || Math.abs(best.t - t) > 0.6 / 60) return null;
    return { job, frame: best };
  },
  cancel(id: string): void {
    const j = jobs.find((x) => x.id === id);
    if (j?.state === 'running') j.abort.abort();
  },
};

export function useEdgeChecks(): typeof edgeChecks {
  useSyncExternalStore(edgeChecks.subscribe, edgeChecks.version);
  return edgeChecks;
}

/** As camadas com "Atrás da pessoa" (as que dá para conferir). */
export function behindLayers(p: Project): Clip[] {
  return p.clips.filter((c) => isPersonMatte((c as { matte?: ClipMatte }).matte));
}

/** O trecho a conferir (s da linha do tempo): onde a camada e o vídeo da pessoa aparecem juntos. */
export function checkRange(p: Project, layer: Clip, from?: number, to?: number): { start: number; end: number; video: VideoClip } | { error: string } {
  const m = (layer as { matte?: ClipMatte }).matte;
  const v = m ? findClip(p, m.clipId) : undefined;
  if (!m || !isPersonMatte(m) || !v) return { error: 'Esta camada não está "Atrás da pessoa".' };
  if (v.kind !== 'video' && v.kind !== 'image') return { error: 'A pessoa tem de estar num vídeo ou numa imagem.' };
  const a = Math.max(layer.start, v.start, from ?? -Infinity);
  const b = Math.min(layer.start + layer.duration, v.start + v.duration, to ?? Infinity);
  if (!(b - a > 1e-3)) return { error: 'A camada e o vídeo da pessoa não aparecem juntos nesse trecho.' };
  return { start: a, end: b, video: v as VideoClip };
}

export function startEdgeCheck(p: Project, layerId: string, opt: { from?: number; to?: number; tryOffsets?: number[]; fix?: FixPlan; prepare?: () => Promise<FixPlan>; onDone?: (job: EdgeCheckJob) => void } = {}): EdgeCheckJob | { error: string } {
  const layer = findClip(p, layerId);
  if (!layer) return { error: `Camada ${layerId} não encontrada.` };
  const r = checkRange(p, layer, opt.from, opt.to);
  if ('error' in r) return r;
  const fps = p.settings.fps;
  const times: number[] = [];
  // Os quadros do projeto que caem no trecho (o mesmo que a exportação desenha).
  for (let f = Math.ceil(r.start * fps - 1e-6); f / fps < r.end - 1e-6; f++) times.push(Math.round((f / fps) * 1e6) / 1e6);
  if (!times.length) return { error: 'O trecho não tem nenhum quadro.' };
  if (times.length > MAX_FRAMES) return { error: `Trecho longo demais (${times.length} quadros): confira em pedaços de até ${MAX_FRAMES}.` };
  for (const j of jobs) if (j.state === 'running' && j.layerId === layerId) j.abort.abort();
  const job: EdgeCheckJob = {
    id: newId('conf'),
    layerId,
    videoId: r.video.id,
    state: 'running',
    done: 0,
    total: times.length,
    frames: [],
    project: p,
    ...(opt.fix ? { fix: { plan: opt.fix } } : {}),
    finished: Promise.resolve(),
    abort: new AbortController(),
  };
  const tries = opt.tryOffsets?.length ? [...new Set(opt.tryOffsets.map((v) => Math.round(Math.min(120, Math.max(-120, v)) * 100) / 100))].slice(0, 16) : undefined;
  if (tries) job.offsetNow = Math.round(evalClipProp(r.video, 'personEdgeOffset', r.start) * 100) / 100;
  const fixVariants = (plan: FixPlan): Variant[] => plan.tries.map((x) => ({ key: x.push, p: applyOps(p, x.ops).project }));
  const variants: Variant[] = opt.fix ? (opt.prepare ? [] : fixVariants(opt.fix)) : (tries ?? []).map((offset) => ({ key: offset, p: withEdgeOffset(p, offset) }));
  // O caminho do traço (recorte automático) fica pronto antes de testar os tamanhos.
  const ready = async () => {
    if (!opt.prepare) return variants;
    const plan = await opt.prepare();
    job.abort.signal.throwIfAborted();
    job.fix = { plan };
    return fixVariants(plan);
  };
  job.finished = ready().then((list) => run(job, p, times, list)).then(
    () => {
      job.state = 'done';
      emit();
      opt.onDone?.(job);
    },
    (e: unknown) => {
      job.state = job.abort.signal.aborted ? 'cancelled' : 'failed';
      job.error = job.state === 'cancelled' ? 'Conferência cancelada.' : e instanceof Error ? e.message : String(e);
      emit();
    },
  );
  jobs.push(job);
  marksHidden = false;
  while (jobs.length > 6) jobs.shift();
  emit();
  return job;
}

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Um jeito de deixar a borda a testar no mesmo passe: o projeto com ele e o número dele (Contorno geral ou força). */
interface Variant {
  key: number;
  p: Project;
}

/**
 * Corrigir a pior mancha da conferência `done`: monta os traços do pincel na mancha que mais aparece (pulando as de
 * `skip`) e testa as forças só nos quadros dela. O resultado fica em `fix` (quem chamou aplica `fix.best.ops`).
 */
export function startEdgeFix(p: Project, done: EdgeCheckJob, opt: { skip?: (s: Spot) => boolean; onDone?: (job: EdgeCheckJob) => void } = {}): EdgeCheckJob | { error: string } {
  const spot = spots(done.frames).find((s) => !opt.skip?.(s));
  if (!spot) return { error: 'Não sobrou mancha para corrigir.' };
  const v = findClip(p, done.videoId);
  if (v?.kind === 'video' && v.cutout) return startPaintFix(p, done, v, spot, opt.onDone);
  const plan = planFix(p, done.videoId, spot, newId('borda'));
  if ('error' in plan) return plan;
  return startEdgeCheck(p, done.layerId, { from: plan.from, to: plan.to, fix: plan, onDone: opt.onDone });
}

/** A pior mancha do recorte automático: um traço do pincel em cima dela, seguindo o movimento, em vários tamanhos. */
function startPaintFix(p: Project, done: EdgeCheckJob, v: VideoClip, spot: Spot, onDone?: (job: EdgeCheckJob) => void): EdgeCheckJob | { error: string } {
  const f = done.frames.find((x) => x.t === spot.t);
  const { crop } = done;
  if (!f?.pix || !crop) return { error: 'Confira a borda de novo antes de corrigir.' };
  const b = spot.box;
  const pix = f.pix[spot.kind].map((i): [number, number] => [(i % crop.w) + crop.x, Math.floor(i / crop.w) + crop.y]).filter(([x, y]) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h);
  const plan = planPaintFix(p, v.id, spot, pix);
  if ('error' in plan) return plan;
  const prepare = async (): Promise<FixPlan> => {
    if (spot.frames < 2) return plan;
    const area = paintArea(settled(p, v, spot.t).p, v, blobLine(pix).pts, 20, spot.t);
    const job = area && solving.start(p, v.id, spot.t, area, 'surface', { start: plan.from, end: plan.to });
    if (!job || 'error' in job) return plan;
    const r = await job.finished;
    const moving = r.state === 'done' ? planPaintFix(p, v.id, spot, pix, r.id) : plan;
    return 'error' in moving ? plan : moving;
  };
  return startEdgeCheck(p, done.layerId, { from: plan.from, to: plan.to, fix: plan, prepare, onDone });
}

async function run(job: EdgeCheckJob, p: Project, times: number[], variantsIn: Variant[]): Promise<void> {
  const signal = job.abort.signal;
  const t0 = performance.now();
  const { width: W, height: H } = p.settings;
  const layer = findClip(p, job.layerId) as VisualClip;
  // A letra sem o recorte e o vídeo sem máscara (o que está de verdade embaixo da letra).
  const bare = { ...layer, matte: undefined } as VisualClip;
  // Recorte automático: o que a IA viu, sem os ajustes da borda, diz o que é fio solto (não dá para julgar pela cor).
  const auto = findClip(p, job.videoId);
  const rawP = auto?.kind === 'video' && auto.cutout ? withRawCutout(p, auto.id) : null;
  const pool = new VideoPool(() => undefined, false);
  const videos = new ExportVideos(pool, (m) => m.path, true);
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
    const opts = { getVideoFrame: (c: VideoClip) => videos.frame(c) ?? pool.frame(c), getImage: images as (c: ImageClip) => never, colorize, transition, scene3d, effect };

    // 1) Onde a letra passa no trecho todo (em tamanho pequeno): o pedaço conferido é um só, para comparar quadros.
    const k = 0.25;
    const small = new OffscreenCanvas(Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k)));
    const sctx = small.getContext('2d', { willReadFrequently: true })!;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const t of times) {
      if (!isActiveAt(layer, t)) continue;
      sctx.setTransform(1, 0, 0, 1, 0, 0);
      sctx.clearRect(0, 0, small.width, small.height);
      sctx.setTransform(k, 0, 0, k, 0, 0);
      drawFlat(sctx, p, bare, t, opts, k);
      const d = sctx.getImageData(0, 0, small.width, small.height).data;
      for (let y = 0; y < small.height; y++)
        for (let x = 0; x < small.width; x++)
          if (d[(y * small.width + x) * 4 + 3] > 8) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
    }
    if (!Number.isFinite(x0)) throw new Error('A camada não aparece no trecho (sem nada para conferir).');
    const crop = {
      x: Math.max(0, Math.floor(x0 / k - PAD)),
      y: Math.max(0, Math.floor(y0 / k - PAD)),
      w: 0,
      h: 0,
    };
    crop.w = Math.min(W, Math.ceil((x1 + 1) / k + PAD)) - crop.x;
    crop.h = Math.min(H, Math.ceil((y1 + 1) / k + PAD)) - crop.y;
    job.crop = crop;

    // 2) Cada quadro: o vídeo, o molde da pessoa e a letra no pedaço.
    const cv = new OffscreenCanvas(crop.w, crop.h);
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    const grab = (paint: () => void): Uint8ClampedArray => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, crop.w, crop.h);
      ctx.setTransform(1, 0, 0, 1, -crop.x, -crop.y);
      paint();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return ctx.getImageData(0, 0, crop.w, crop.h).data;
    };
    let prevPerson: Uint8ClampedArray | null = null;
    const shifts: (number | null)[] = [];
    let fixBefore = 0;
    // Ajustar contorno sozinho: o mesmo quadro (o vídeo lido uma vez só) com cada Contorno geral.
    const variants = variantsIn.map((v) => ({ p: v.p, out: { offset: v.key, gaps: 0, over: 0, bad: 0 } as OffsetTry }));
    for (let i = 0; i < times.length; i++) {
      await letVisualPass();
      signal.throwIfAborted();
      const t = times[i];
      const m = matteAt(p, layer, t);
      const v = m?.source;
      if (!m || !v || !isActiveAt(layer, t)) {
        job.frames.push({ t, gaps: 0, over: 0, shift: null, jump: false, blobs: [], noEdge: true });
        shifts.push(null);
        prevPerson = null;
        job.done = i + 1;
        continue;
      }
      await cutouts.open(p, t);
      await erases.open(p, t);
      if (v.kind === 'video') {
        const protect = new Set([v.id]);
        await videos.prepare(v as VideoClip, p, toSource(v as VideoClip, t), protect);
        videos.release(protect);
        if (pool.failed.size) throw new Error(`Um vídeo parou de abrir: ${[...pool.failed.keys()].join(', ')}`);
      }
      // Uma cópia escondida (só fonte do recorte) também mostra o vídeo de verdade aqui.
      const plain = { ...v, mask: undefined, blend: undefined, props: { ...v.props, opacity: { value: 1, keyframes: [] } } } as VisualClip;
      const video = grab(() => drawFlat(ctx, p, plain, t, opts, 1));
      const molde = (from: Project) =>
        grab(() => {
          const mi = matteImage(from, layer, t, opts, 1);
          if (mi) ctx.drawImage(mi.image, 0, 0, W, H);
        });
      const person = molde(p);
      const raw = rawP ? molde(rawP) : undefined;
      const ink = grab(() => drawFlat(ctx, p, bare, t, opts, 1));
      const res = checkEdgeFrame({ w: crop.w, h: crop.h, video, person, ink, raw });
      // No recorte automático, as bordas testadas são medidas pela da IA: medindo em volta de cada uma, a que entra
      // bem para dentro do cabelo pega o próprio cabelo como fundo e parece certa.
      const reach = Math.max(...(job.fix ? FIX_PUSHES : variants.map((v) => Math.abs(v.out.offset))), 0) + 4;
      const truth = job.fix || (raw && variants.length) ? edgeTruth({ w: crop.w, h: crop.h, video, person: job.fix || !raw ? person : raw, ink, raw }, reach) : null;
      if (truth && job.fix) {
        const now = edgeMiss(truth, person, crop.w, crop.h);
        fixBefore += now.gaps + now.over;
      }
      for (const vr of variants) {
        const alt = molde(vr.p);
        const r2 = truth ? edgeMiss(truth, alt, crop.w, crop.h) : checkEdgeFrame({ w: crop.w, h: crop.h, video, person: alt, ink });
        vr.out.gaps += r2.gaps;
        vr.out.over += r2.over;
        if (r2.gaps + r2.over >= 6) vr.out.bad++;
      }
      const shift = prevPerson ? edgeShift(prevPerson, person, ink, crop.w, crop.h) : null;
      shifts.push(shift);
      prevPerson = person;
      const out: EdgeCheckFrameOut = {
        t,
        gaps: res.gaps,
        over: res.over,
        shift: shift === null ? null : Math.round(shift * 100) / 100,
        jump: false,
        blobs: res.blobs.map((b) => {
          const q = blobPoint(b.pix, crop.w);
          return { kind: b.kind, x: b.x + crop.x, y: b.y + crop.y, w: b.w, h: b.h, px: b.px, at: { x: q.x + crop.x, y: q.y + crop.y } };
        }),
        ...(res.edge === 0 ? { noEdge: true } : {}),
      };
      if (res.blobs.length) out.pix = { vao: res.blobs.filter((b) => b.kind === 'vao').flatMap((b) => b.pix), invasao: res.blobs.filter((b) => b.kind === 'invasao').flatMap((b) => b.pix) };
      job.frames.push(out);
      job.done = i + 1;
      if (variants.length || i % 3 === 2) {
        emit();
        await yieldToUi();
      }
    }
    jumpFrames(shifts).forEach((j, i) => (job.frames[i].jump = j));
    if (job.fix) {
      const before = fixBefore;
      const tried = variants.map((v) => ({ push: v.out.offset, px: v.out.gaps + v.out.over }));
      const i = pickPush(before, tried);
      job.fix = { ...job.fix, before, tries: tried, best: tried[i] && fixHelps(before, tried[i].px) ? { ...tried[i], ops: job.fix.plan.tries[i].ops } : null };
    } else if (variants.length) {
      job.tries = variants.map((v) => v.out);
      job.best = bestOffset(job.tries) ?? undefined;
    }

    if (job.fix) return;
    // 3) A folha dos piores quadros (o vídeo final no pedaço, com as marcas), para a IA e para a pessoa.
    const worst = job.frames
      .map((f, i) => ({ f, i, w: f.gaps + f.over + (f.jump ? 50 : 0) }))
      .filter((x) => x.w > 0)
      .sort((a, b) => b.w - a.w)
      .slice(0, 6)
      .sort((a, b) => a.i - b.i);
    if (worst.length) {
      job.sheetTimes = worst.map((x) => x.f.t);
      job.png = await sheet(p, worst.map((x) => x.f), crop, async (t) => {
        await cutouts.open(p, t);
        await erases.open(p, t);
        // Todos os vídeos que aparecem no quadro (dois clipes do mesmo arquivo não podem trocar de cena).
        const v = matteAt(p, layer, t)?.source;
        const shown = videosAt(p, t, isActiveAt).map((x) => ({ clip: x.clip, src: x.src }));
        if (v?.kind === 'video' && !shown.some((x) => x.clip.id === v.id)) shown.push({ clip: v as VideoClip, src: toSource(v as VideoClip, t) });
        const protect = new Set(shown.map((x) => x.clip.id));
        for (const { clip, src } of shown) await videos.prepare(clip, p, src, protect);
        videos.release(protect);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        await sure3d(() => renderFrame(ctx, p, t, { ...opts, offset: { x: -crop.x, y: -crop.y } }), () => signal.aborted);
        return cv;
      });
    }
    job.seconds = Math.round((performance.now() - t0) / 100) / 10;
  } finally {
    await videos.dispose();
    pool.dispose();
  }
}

const fmt = (t: number) => `${String(Math.round(t * 100) / 100).replace('.', ',')} s`;

/** Os quadros lado a lado (no máximo 3 por linha), cada um com os pixels de vão (ciano) e invasão (vermelho). */
async function sheet(p: Project, frames: EdgeCheckFrameOut[], crop: { x: number; y: number; w: number; h: number }, render: (t: number) => Promise<OffscreenCanvas>): Promise<string> {
  const long = 420;
  const s = Math.min(2, long / Math.max(crop.w, crop.h));
  const w = Math.max(1, Math.round(crop.w * s));
  const h = Math.max(1, Math.round(crop.h * s));
  const cols = Math.min(3, frames.length);
  const rows = Math.ceil(frames.length / cols);
  const G = 6;
  const L = 18;
  const out = document.createElement('canvas');
  out.width = cols * (w + G) + G;
  out.height = rows * (h + L + G) + G;
  const c = out.getContext('2d')!;
  c.fillStyle = '#22262c';
  c.fillRect(0, 0, out.width, out.height);
  c.font = '12px sans-serif';
  for (const [n, f] of frames.entries()) {
    const x = G + (n % cols) * (w + G);
    const y = G + Math.floor(n / cols) * (h + L + G);
    const img = await render(f.t);
    c.drawImage(img, 0, 0, crop.w, crop.h, x, y + L, w, h);
    c.save();
    c.translate(x, y + L);
    c.scale(s, s);
    for (const [kind, color] of [
      ['vao', 'rgba(0, 220, 255, 0.85)'],
      ['invasao', 'rgba(255, 40, 40, 0.85)'],
    ] as const) {
      c.fillStyle = color;
      for (const i of f.pix?.[kind] ?? []) c.fillRect(i % crop.w, Math.floor(i / crop.w), 1, 1);
    }
    c.restore();
    c.fillStyle = '#e8edf3';
    const what = [f.gaps ? `vão ${f.gaps} px` : '', f.over ? `letra no cabelo ${f.over} px` : '', f.jump ? `salto ${f.shift} px` : ''].filter(Boolean).join(' · ');
    c.fillText(`${fmt(f.t)} · quadro ${Math.round(f.t * p.settings.fps)}  ${what}`, x + 2, y + 13);
  }
  return out.toDataURL('image/png').slice('data:image/png;base64,'.length);
}
