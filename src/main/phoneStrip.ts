// A tira do vídeo para a linha do tempo do celular: os quadrinhos e o desenho do som numa imagem só, feita aqui.
// O celular só mostra a imagem: nada de tirar quadros do vídeo lá.
import { spawn } from 'node:child_process';
import { PHONE_CELL, phoneStripEvery } from '../shared/phone';
import { runFfmpeg } from './referenceAnalyzer';

/** A imagem tem o dobro dos pontos da tela: nítida no celular. */
const W = PHONE_CELL.width * 2;
const H = PHONE_CELL.height * 2;
const WAVE = PHONE_CELL.wave * 2;
const ROW = H + WAVE;
const COLS = PHONE_CELL.cols;
const SOUND_HZ = 8000;
const BACK = [27, 30, 35];
const INK = [111, 168, 214];

/** A altura do som (0 a 1) em cada ponto da tira. Um som baixo inteiro ainda aparece: vale em relação ao mais alto. */
export function soundHeights(pcm: Int16Array, points: number, pointSeconds: number): Float32Array {
  const out = new Float32Array(points);
  const per = pointSeconds * SOUND_HZ;
  let top = 0;
  for (let i = 0; i < points; i++) {
    let max = 0;
    for (let k = Math.round(i * per), end = Math.min(pcm.length, Math.round((i + 1) * per)); k < end; k++) max = Math.max(max, Math.abs(pcm[k]));
    out[i] = max / 32768;
    top = Math.max(top, out[i]);
  }
  // Abaixo disto é chiado, não som.
  const k = 1 / Math.max(top, 0.05);
  return out.map((v) => Math.sqrt(v * k));
}

/** Junta os quadrinhos (RGB, um depois do outro) e o som em linhas de COLS. */
export function composeStrip(frames: Uint8Array, cells: number, sound: Float32Array | null): { rgb: Uint8Array; width: number; height: number } {
  const width = W * COLS;
  const height = ROW * Math.ceil(cells / COLS);
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = BACK[i % 3];
  const size = W * H * 3;
  // O último instante pode não ter quadro próprio: repete o de antes.
  const have = Math.floor(frames.length / size);
  for (let c = 0; c < cells && have; c++) {
    const from = Math.min(c, have - 1) * size;
    const x = (c % COLS) * W;
    const y = Math.floor(c / COLS) * ROW;
    for (let line = 0; line < H; line++) rgb.set(frames.subarray(from + line * W * 3, from + (line + 1) * W * 3), ((y + line) * width + x) * 3);
    if (!sound) continue;
    for (let px = 0; px < W; px++) {
      const tall = Math.max(1, Math.round((sound[c * W + px] ?? 0) * (WAVE - 4)));
      for (let k = 0; k < tall; k++) rgb.set(INK, ((y + ROW - 1 - k) * width + x + px) * 3);
    }
  }
  return { rgb, width, height };
}

function toJpeg(ff: string, img: { rgb: Uint8Array; width: number; height: number }): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const p = spawn(ff, ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${img.width}x${img.height}`, '-i', 'pipe:0', '-frames:v', '1', '-q:v', '5', '-f', 'mjpeg', 'pipe:1'], { windowsHide: true });
    const out: Buffer[] = [];
    p.stdout.on('data', (b: Buffer) => out.push(b));
    p.on('error', reject);
    p.stdin.on('error', () => undefined);
    p.on('close', (code) => (code === 0 && out.length ? resolve(new Uint8Array(Buffer.concat(out))) : reject(new Error('a tira não saiu'))));
    p.stdin.end(img.rgb);
  });
}

/** Lê o vídeo leve e devolve a imagem e quantos segundos cada quadrinho vale. */
export async function makeStrip(ff: string, file: string, duration: number): Promise<{ jpg: Uint8Array<ArrayBuffer>; every: number }> {
  const every = phoneStripEvery(duration);
  const cells = Math.max(1, Math.ceil(duration / every - 0.01));
  const [frames, pcm] = await Promise.all([
    runFfmpeg(ff, ['-i', file, '-an', '-vf', `fps=${1 / every}:start_time=0,scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`, '-frames:v', String(cells), '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], W * H * 3 * cells),
    // Um vídeo sem som fica só com os quadrinhos.
    runFfmpeg(ff, ['-i', file, '-vn', '-ac', '1', '-ar', String(SOUND_HZ), '-f', 's16le', 'pipe:1'], 2 * SOUND_HZ * (duration + 5)).catch(() => null),
  ]);
  if (frames.length < W * H * 3) throw new Error('o vídeo leve não abriu');
  const sound = pcm?.length ? soundHeights(new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length & ~1))), cells * W, every / W) : null;
  return { jpg: await toJpeg(ff, composeStrip(frames, cells, sound)), every };
}

/** Um vídeo leve de antes da tira: o mesmo, com pontos de parada próximos, para arrastar sem engasgar no celular. */
export const smoothArgs = (from: string, to: string, gop: number): string[] => ['-y', '-i', from, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '2M', '-bufsize', '4M', '-g', String(gop), '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', '-f', 'mp4', to];
