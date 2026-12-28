// O recorte da pessoa, quadro a quadro: o ffmpeg do Diretor entrega os quadros do original e a IA (Robust Video
// Matting, em ONNX) devolve a transparência de cada um. A IA lembra dos quadros de antes (é o que evita o tremido),
// então cada trecho começa alguns quadros antes do primeiro que interessa.
//
// Sem Electron: roda no processo à parte (cutoutWorker.ts) e nos testes.
import type { ChildProcess } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { InferenceSession, Tensor } from 'onnxruntime-common';
import { gridLate, gridTime } from '../core/frameGrid';
import { CUTOUT_BLOCK, encodeMatte, packBlock } from '../core/cutout';
import { rawFrames } from './rawFrames';

/** Quadros que a IA vê antes do primeiro que vale (a memória dela). */
const WARM = 12;
/** No Capricho, quantos quadros vão e voltam por vez, e quantos a mais a volta vê antes do primeiro que vale. */
const BACK = 24;
const BACK_WARM = 10;
/** Lado maior da imagem em que a IA procura a pessoa; o contorno fino vem do quadro inteiro. */
const COARSE_SIDE = 512;

export interface CutoutJob {
  ffmpeg: string;
  model: string;
  path: string;
  fps: number;
  /** Quanto depois de N/fps os quadros do arquivo começam (src/core/frameGrid.ts). */
  phase: number;
  groups: CutoutGroup[];
}

/** Blocos feitos do mesmo jeito. */
export interface CutoutGroup {
  /** Tamanho do recorte. */
  w: number;
  h: number;
  /** Só este pedaço do vídeo (px do arquivo). */
  src?: { x: number; y: number; w: number; h: number };
  /** Quantas vezes a imagem é clareada antes de a IA olhar (1: como está). */
  gain?: number;
  /** Capricho: a IA passa de trás para a frente também, e valem as duas passadas juntas. */
  fine?: boolean;
  /** Os blocos a fazer, o arquivo de cada um e o nome dele para a interface. */
  blocks: { block: number; id: string; file: string }[];
}

type Ort = { InferenceSession: { create(path: string, opts?: InferenceSession.SessionOptions): Promise<InferenceSession> }; Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => Tensor };

/** Blocos seguidos viram um trecho só (a IA não perde a memória entre eles). */
export function blockRuns<T extends { block: number }>(blocks: readonly T[]): T[][] {
  const runs: T[][] = [];
  for (const b of [...blocks].sort((x, y) => x.block - y.block)) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1].block === b.block - 1) last.push(b);
    else runs.push([b]);
  }
  return runs;
}

type Out = Awaited<ReturnType<InferenceSession['run']>>;

export async function runCutout(ort: Ort, job: CutoutJob, signal: AbortSignal, onProgress: (frames: number, id?: string) => void, onProc: (p: ChildProcess) => void = () => undefined): Promise<void> {
  const session = await ort.InferenceSession.create(job.model, { executionProviders: ['cpu'], graphOptimizationLevel: 'all' });
  try {
    for (const g of job.groups) await runGroup(ort, session, job, g, signal, onProgress, onProc);
  } finally {
    await session.release();
  }
}

async function runGroup(ort: Ort, session: InferenceSession, job: CutoutJob, g: CutoutGroup, signal: AbortSignal, onProgress: (frames: number, id?: string) => void, onProc: (p: ChildProcess) => void): Promise<void> {
  const { w, h } = g;
  const size = w * h;
  const input = [new Float32Array(size * 3), new Float32Array(size * 3)];
  const level = Float32Array.from({ length: 256 }, (_, v) => Math.min(1, (v / 255) * (g.gain ?? 1)));
  const ratio = new ort.Tensor('float32', new Float32Array([Math.min(1, COARSE_SIDE / Math.max(w, h))]), [1]);
  const empty = () => Array.from({ length: 4 }, () => new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1]));
  let flip = 0;
  /** Prepara o quadro e chama a IA (o resultado vem depois; o próximo quadro já pode ser preparado). */
  const look = (rgb: Uint8Array, rec: () => Tensor[]): (() => Promise<Out>) => {
    const src = input[(flip ^= 1)];
    for (let i = 0, o = 0; i < size; i++, o += 3) {
      src[i] = level[rgb[o]];
      src[size + i] = level[rgb[o + 1]];
      src[size * 2 + i] = level[rgb[o + 2]];
    }
    return () => {
      const [r1i, r2i, r3i, r4i] = rec();
      return session.run({ src: new ort.Tensor('float32', src, [1, 3, h, w]), r1i, r2i, r3i, r4i, downsample_ratio: ratio }, ['pha', 'r1o', 'r2o', 'r3o', 'r4o']);
    };
  };
  const memory = (out: Out) => [out.r1o, out.r2o, out.r3o, out.r4o] as Tensor[];
  const alphaOf = (out: Out): Uint8Array => {
    const pha = out.pha.data as Float32Array;
    const alpha = new Uint8Array(size);
    for (let i = 0; i < size; i++) alpha[i] = pha[i] <= 0 ? 0 : pha[i] >= 1 ? 255 : pha[i] * 255 + 0.5;
    return alpha;
  };

  for (const run of blockRuns(g.blocks)) {
    const first = run[0].block * CUTOUT_BLOCK;
    const from = Math.max(0, first - WARM);
    const total = (run[run.length - 1].block + 1) * CUTOUT_BLOCK - from;
    let at = 0;
    let frames: Uint8Array[] = [];
    let last: Uint8Array = new Uint8Array(8);
    const save = () => {
      const b = run[at++];
      mkdirSync(dirname(b.file), { recursive: true });
      // Passou do fim do arquivo (a duração anunciada é maior que os quadros): fica o último quadro.
      writeFileSync(`${b.file}.parte`, packBlock(w, h, frames.length ? frames : [last]));
      renameSync(`${b.file}.parte`, b.file);
      frames = [];
      onProgress(0, b.id);
    };
    const keep = (alpha: Uint8Array) => {
      if (at >= run.length) return;
      last = encodeMatte(alpha, w, h);
      frames.push(last);
      onProgress(1);
      if (frames.length === CUTOUT_BLOCK) save();
    };

    // Capricho: os quadros da ida esperam a volta, que começa alguns quadros adiante e vem até eles.
    let wait: { rgb: Uint8Array; alpha: Uint8Array }[] = [];
    const goBack = async (n: number) => {
      let rec = empty();
      for (let i = wait.length - 1; i >= 0; i--) {
        if (signal.aborted) return;
        const out = await look(wait[i].rgb, () => rec)();
        rec = memory(out);
        onProgress(0);
        if (i >= n) continue;
        const back = alphaOf(out);
        const a = wait[i].alpha;
        for (let j = 0; j < size; j++) a[j] = (a[j] + back[j] + 1) >> 1;
      }
      for (const f of wait.splice(0, n)) keep(f.alpha);
    };
    let n = from;
    const done = async (rgb: Uint8Array, out: Out) => {
      // Este quadro ainda não fica pronto (o aquecimento, o Capricho esperando a volta), mas a conta andou: a exportação
      // que espera pelo recorte precisa saber que ele não parou.
      if (n < first || g.fine) onProgress(0);
      if (n++ < first) return;
      const alpha = alphaOf(out);
      if (!g.fine) return keep(alpha);
      wait.push({ rgb, alpha });
      if (wait.length === BACK + BACK_WARM) await goBack(BACK);
    };

    const cut = g.src ? `crop=${g.src.w}:${g.src.h}:${g.src.x}:${g.src.y}:exact=1,` : '';
    const vf = `${cut}scale=${w}:${h}:flags=bicubic,format=rgb24`;
    let rec = empty();
    // Enquanto a IA olha um quadro, este lado prepara o próximo e guarda o anterior (a conta dela é fora daqui).
    let running: { rgb: Uint8Array; out: Promise<Out> } | null = null;
    const take = async () => {
      if (!running) return null;
      const r = { rgb: running.rgb, out: await running.out };
      running = null;
      rec = memory(r.out);
      return r;
    };
    for await (const rgb of rawFrames({ ffmpeg: job.ffmpeg, path: job.path, start: gridTime(from, job), fps: job.fps, late: gridLate(job), count: total, vf, pixFmt: 'rgb24', size: size * 3 }, signal, onProc)) {
      if (signal.aborted || at >= run.length) break;
      if (g.fine) {
        const out = await look(rgb, () => rec)();
        rec = memory(out);
        await done(rgb, out);
        continue;
      }
      const start = look(rgb, () => rec);
      const before = await take();
      running = { rgb, out: start() };
      if (before) await done(before.rgb, before.out);
    }
    const end = await take();
    if (end) await done(end.rgb, end.out);
    if (signal.aborted) return;
    if (wait.length) await goBack(wait.length);
    wait = [];
    if (n === from) throw new Error('o ffmpeg não entregou nenhum quadro deste trecho');
    while (at < run.length) save();
  }
}
