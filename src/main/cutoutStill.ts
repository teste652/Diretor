// O recorte da pessoa de uma foto só (a thumb): a mesma IA do recorte dos vídeos (Robust Video Matting). Ela foi feita
// para vídeo e acerta mais depois de ver alguns quadros: a foto passa várias vezes. Sai um PNG com fundo transparente,
// cortado na caixa da pessoa.
//
// Sem Electron: roda no processo à parte (cutoutWorker.ts) e nos testes.
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import type { InferenceSession, Tensor } from 'onnxruntime-common';

export interface StillJob {
  still: true;
  ffmpeg: string;
  model: string;
  path: string;
  out: string;
}

export type Ort = { InferenceSession: { create(path: string, opts?: InferenceSession.SessionOptions): Promise<InferenceSession> }; Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => Tensor };

/** Lado maior do recorte (px): de sobra para uma thumb de 1920. */
const SIDE = 2048;
const PASSES = 6;
/** Lado maior da imagem em que a IA procura a pessoa. */
const COARSE_SIDE = 512;

export function readRgb(ffmpeg: string, path: string, side = SIDE): Promise<{ w: number; h: number; rgb: Uint8Array }> {
  // PPM: o cabeçalho diz o tamanho e os pixels vêm crus. Uma foto do celular deitada pelo EXIF já sai em pé.
  const vf = `scale='min(${side},iw)':'min(${side},ih)':force_original_aspect_ratio=decrease:flags=lanczos,format=rgb24`;
  return new Promise((resolve, reject) => {
    execFile(ffmpeg, ['-v', 'error', '-i', path, '-frames:v', '1', '-vf', vf, '-f', 'image2pipe', '-c:v', 'ppm', '-'], { encoding: 'buffer', maxBuffer: side * side * 3 + 1000, windowsHide: true }, (err, out) => {
      const m = err ? null : /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(out.subarray(0, 40).toString('latin1'));
      if (!m) return reject(new Error('não consegui abrir esta foto'));
      const w = Number(m[1]);
      const h = Number(m[2]);
      resolve({ w, h, rgb: out.subarray(m[0].length, m[0].length + w * h * 3) });
    });
  });
}

/**
 * Foto de fundo liso (as que o Codex cria): o que sobrou do fundo entre os cachos do cabelo, perto da borda, sai pela
 * cor. Num fundo com qualquer desenho, nada muda.
 */
export function clearFlatBackground(rgb: Uint8Array, alpha: Float32Array, w: number, h: number): boolean {
  const pick: number[] = [];
  const step = Math.max(1, Math.floor(w / 200));
  for (let x = 0; x < w; x += step) for (let y = 0; y < Math.max(2, h * 0.04); y += 2) if (alpha[y * w + x] < 0.02) pick.push(y * w + x);
  if (pick.length < 100) return false;
  const mean = [0, 0, 0];
  for (const i of pick) for (let k = 0; k < 3; k++) mean[k] += rgb[i * 3 + k] / pick.length;
  const far = (i: number) => Math.max(Math.abs(rgb[i * 3] - mean[0]), Math.abs(rgb[i * 3 + 1] - mean[1]), Math.abs(rgb[i * 3 + 2] - mean[2]));
  let spread = 0;
  for (const i of pick) spread += far(i) / pick.length;
  if (spread > 8) return false;
  // Só a faixa colada na borda do recorte: uma camisa ou um dente da cor do fundo, lá dentro, fica.
  const reach = Math.max(4, Math.round(Math.max(w, h) * 0.03));
  const near = new Uint8Array(w * h);
  // Distância até o vazio, numa ida e numa volta (cidade): barata e suficiente para uma faixa.
  const dist = new Uint16Array(w * h).fill(65535);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      dist[i] = alpha[i] < 0.05 ? 0 : Math.min(65535, 1 + Math.min(x ? dist[i - 1] : 65534, y ? dist[i - w] : 65534));
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      dist[i] = Math.min(dist[i], 1 + Math.min(x < w - 1 ? dist[i + 1] : 65534, y < h - 1 ? dist[i + w] : 65534));
      near[i] = dist[i] <= reach ? 1 : 0;
    }
  for (let i = 0; i < alpha.length; i++) {
    if (!near[i] || alpha[i] === 0) continue;
    const d = far(i);
    if (d < 40) alpha[i] = Math.min(alpha[i], Math.max(0, (d - 12) / 28));
  }
  return true;
}

export async function runStill(ort: Ort, job: StillJob): Promise<void> {
  const { w, h, rgb } = await readRgb(job.ffmpeg, job.path);
  const size = w * h;
  const src = new Float32Array(size * 3);
  for (let i = 0; i < size; i++) for (let k = 0; k < 3; k++) src[size * k + i] = rgb[i * 3 + k] / 255;
  const session = await ort.InferenceSession.create(job.model, { executionProviders: ['cpu'], graphOptimizationLevel: 'all' });
  let alpha: Float32Array;
  let fgr: Float32Array | null;
  try {
    const input = new ort.Tensor('float32', src, [1, 3, h, w]);
    const ratio = new ort.Tensor('float32', new Float32Array([Math.min(1, COARSE_SIDE / Math.max(w, h))]), [1]);
    let rec = Array.from({ length: 4 }, () => new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1]));
    let out: Awaited<ReturnType<InferenceSession['run']>> | null = null;
    // A cor da pessoa sem o fundo misturado nos fios (o modelo dos testes não tem).
    const names = ['pha', 'r1o', 'r2o', 'r3o', 'r4o', ...(session.outputNames.includes('fgr') ? ['fgr'] : [])];
    for (let i = 0; i < PASSES; i++) {
      out = await session.run({ src: input, r1i: rec[0], r2i: rec[1], r3i: rec[2], r4i: rec[3], downsample_ratio: ratio }, names);
      rec = [out.r1o, out.r2o, out.r3o, out.r4o] as Tensor[];
    }
    alpha = Float32Array.from(out!.pha.data as Float32Array, (v) => (v < 0.02 ? 0 : v > 0.98 ? 1 : v));
    fgr = out!.fgr ? (out!.fgr.data as Float32Array) : null;
  } finally {
    await session.release();
  }
  clearFlatBackground(rgb, alpha, w, h);
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (alpha[y * w + x] > 0.1) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  if ((x1 - x0) * (y1 - y0) < size * 0.01) throw new Error('não achei uma pessoa nesta foto. Tente outra, com a pessoa maior e de frente');
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const rgba = Buffer.alloc(cw * ch * 4);
  for (let y = 0, o = 0; y < ch; y++)
    for (let x = 0; x < cw; x++, o += 4) {
      const i = (y + y0) * w + x + x0;
      const a = alpha[i];
      for (let k = 0; k < 3; k++) rgba[o + k] = fgr && a < 1 ? Math.max(0, Math.min(255, Math.round(fgr[size * k + i] * 255))) : rgb[i * 3 + k];
      rgba[o + 3] = Math.round(a * 255);
    }
  await writeImage(job.ffmpeg, rgba, 'rgba', cw, ch, job.out);
}

/** Grava os pixels crus num PNG (ou num JPG, pela extensão), inteiro ou nada. */
export async function writeImage(ffmpeg: string, pixels: Uint8Array, format: 'rgba' | 'rgb24', w: number, h: number, out: string): Promise<void> {
  mkdirSync(dirname(out), { recursive: true });
  const tmp = `${out}.parte`;
  const codec = /\.jpe?g$/i.test(out) ? ['-c:v', 'mjpeg', '-q:v', '2', '-pix_fmt', 'yuvj444p'] : ['-c:v', 'png'];
  await new Promise<void>((resolve, reject) => {
    const p = spawn(ffmpeg, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', format, '-s', `${w}x${h}`, '-i', '-', '-frames:v', '1', ...codec, '-f', 'image2pipe', tmp], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error('não consegui gravar o recorte'))));
    p.stdin.on('error', () => undefined);
    p.stdin.end(pixels);
  });
  renameSync(tmp, out);
}
