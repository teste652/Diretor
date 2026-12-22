// O recorte da pessoa, quadro a quadro: o ffmpeg do Diretor entrega os quadros do original e a IA (Robust Video
// Matting, em ONNX) devolve a transparência de cada um. A IA lembra dos quadros de antes (é o que evita o tremido),
// então cada trecho começa alguns quadros antes do primeiro que interessa.
//
// Sem Electron: roda no processo à parte (cutoutWorker.ts) e nos testes.
import type { ChildProcess } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { InferenceSession, Tensor } from 'onnxruntime-common';
import { CUTOUT_BLOCK, encodeMatte, packBlock } from '../core/cutout';
import { rawFrames } from './tracker';

/** Quadros que a IA vê antes do primeiro que vale (a memória dela). */
const WARM = 12;
/** Lado maior da imagem em que a IA procura a pessoa; o contorno fino vem do quadro inteiro. */
const COARSE_SIDE = 512;

export interface CutoutJob {
  ffmpeg: string;
  model: string;
  path: string;
  fps: number;
  /** Tamanho do recorte. */
  w: number;
  h: number;
  /** Os blocos a fazer e o arquivo de cada um. */
  blocks: { block: number; file: string }[];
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

export async function runCutout(ort: Ort, job: CutoutJob, signal: AbortSignal, onProgress: (frames: number, block?: number) => void, onProc: (p: ChildProcess) => void = () => undefined): Promise<void> {
  const session = await ort.InferenceSession.create(job.model, { executionProviders: ['cpu'], graphOptimizationLevel: 'all' });
  const { w, h, fps } = job;
  const size = w * h;
  const input = [new Float32Array(size * 3), new Float32Array(size * 3)];
  const alpha = new Uint8Array(size);
  const ratio = new ort.Tensor('float32', new Float32Array([Math.min(1, COARSE_SIDE / Math.max(w, h))]), [1]);
  const empty = () => new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1]);
  try {
    for (const run of blockRuns(job.blocks)) {
      const first = run[0].block * CUTOUT_BLOCK;
      const from = Math.max(0, first - WARM);
      const total = (run[run.length - 1].block + 1) * CUTOUT_BLOCK - from;
      let rec = [empty(), empty(), empty(), empty()];
      let n = from;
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
        onProgress(0, b.block);
      };
      // Meio quadro antes: o primeiro que sai é sempre o quadro `from`.
      const start = Math.max(0, (from - 0.5) / fps);
      const vf = `fps=${fps},scale=${w}:${h}:flags=bicubic,format=rgb24`;
      // Enquanto a IA olha um quadro, este lado prepara o próximo e guarda o anterior (a conta dela é fora daqui).
      type Out = Awaited<ReturnType<InferenceSession['run']>>;
      let running: Promise<Out> | null = null;
      const take = async (): Promise<Out | null> => {
        if (!running) return null;
        const out = await running;
        running = null;
        rec = [out.r1o as Tensor, out.r2o as Tensor, out.r3o as Tensor, out.r4o as Tensor];
        return out;
      };
      const keep = (out: Out | null) => {
        if (!out || n++ < first || at >= run.length) return;
        const pha = out.pha.data as Float32Array;
        for (let i = 0; i < size; i++) alpha[i] = pha[i] <= 0 ? 0 : pha[i] >= 1 ? 255 : pha[i] * 255 + 0.5;
        last = encodeMatte(alpha, w, h);
        frames.push(last);
        onProgress(1);
        if (frames.length === CUTOUT_BLOCK) save();
      };
      let flip = 0;
      for await (const rgb of rawFrames(job.ffmpeg, job.path, start, (total + 1) / fps, vf, 'rgb24', size * 3, signal, onProc)) {
        if (signal.aborted || at >= run.length) break;
        const src = input[(flip ^= 1)];
        for (let i = 0, o = 0; i < size; i++, o += 3) {
          src[i] = rgb[o] / 255;
          src[size + i] = rgb[o + 1] / 255;
          src[size * 2 + i] = rgb[o + 2] / 255;
        }
        const out = await take();
        running = session.run({ src: new ort.Tensor('float32', src, [1, 3, h, w]), r1i: rec[0], r2i: rec[1], r3i: rec[2], r4i: rec[3], downsample_ratio: ratio }, ['pha', 'r1o', 'r2o', 'r3o', 'r4o']);
        keep(out);
      }
      keep(await take());
      if (signal.aborted) return;
      if (n <= first && at === 0 && !frames.length && n === from) throw new Error('o ffmpeg não entregou nenhum quadro deste trecho');
      while (at < run.length) save();
    }
  } finally {
    await session.release();
  }
}
