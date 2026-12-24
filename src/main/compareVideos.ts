// Lê dois vídeos juntos pelo ffmpeg (pequenos, no mesmo passo) e mede a diferença de cada quadro (src/core/compareVideos.ts).
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { ipcMain } from 'electron';
import { COMPARE_LONG, diffSegments, frameDiff, type VideoComparison } from '../core/compareVideos';

export interface CompareInput {
  path: string;
  width: number;
  height: number;
  duration: number;
}
const MAX_SECONDS = 20 * 60;
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** Um quadro de cada vez, na ordem; null no fim. */
function reader(p: ChildProcessByStdio<null, Readable, Readable>, size: number): () => Promise<Buffer | null> {
  const it = p.stdout[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  let have: Buffer[] = [];
  let len = 0;
  return async () => {
    while (len < size) {
      const { done, value } = await it.next();
      if (done) return null;
      have.push(value);
      len += value.length;
    }
    const all = have.length === 1 ? have[0] : Buffer.concat(have);
    have = len > size ? [all.subarray(size)] : [];
    len -= size;
    return all.subarray(0, size);
  };
}

export async function compareVideos(ff: string, a: CompareInput, b: CompareInput, fps: number, offset = 0, onProgress?: (u: number) => void): Promise<VideoComparison | { error: string }> {
  for (const v of [a, b]) if (!existsSync(v.path)) return { error: `Não achei ${v.path}.` };
  const k = COMPARE_LONG / Math.max(a.width, a.height);
  const [w, h] = [even(a.width * k), even(a.height * k)];
  const seconds = Math.min(MAX_SECONDS, a.duration, b.duration - offset);
  if (!(seconds > 0)) return { error: 'Os dois vídeos não têm nenhum trecho em comum.' };
  const open = (path: string, from: number) => {
    const p = spawn(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...(from > 0 ? ['-ss', String(from)] : []), '-t', String(seconds), '-i', path, '-an', '-vf', `fps=${fps},scale=${w}:${h}:flags=area,format=rgb24`, '-f', 'rawvideo', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stderr.resume();
    p.on('error', () => {});
    return p;
  };
  const [pa, pb] = [open(a.path, 0), open(b.path, offset)];
  const percents: number[] = [];
  try {
    const [na, nb] = [reader(pa, w * h * 3), reader(pb, w * h * 3)];
    for (;;) {
      const [x, y] = await Promise.all([na(), nb()]);
      if (!x || !y) break;
      percents.push(frameDiff(x, y));
      if (percents.length % 30 === 0) onProgress?.(percents.length / fps / seconds);
    }
  } finally {
    pa.kill();
    pb.kill();
  }
  if (!percents.length) return { error: 'Não consegui ler os quadros dos dois vídeos.' };
  const segments = diffSegments(percents, fps);
  const worst = [...segments].sort((x, y) => y.percent - x.percent).slice(0, 4).map((s) => s.worst).sort((x, y) => x - y);
  const ratio = a.width / a.height / (b.width / b.height);
  return {
    fps,
    frames: percents.length,
    different: percents.filter((v) => v > 1).length,
    mean: Math.round((percents.reduce((x, y) => x + y, 0) / percents.length) * 100) / 100,
    duration: [a.duration, b.duration],
    segments,
    percents: percents.map((v) => Math.round(v * 10) / 10),
    sheet: worst.length ? await sheet(ff, a, b, worst, offset) : null,
    ...(Math.abs(ratio - 1) > 0.02 ? { note: 'Os dois vídeos têm formatos diferentes: o segundo foi esticado para comparar.' } : {}),
  };
}

/** Uma linha por instante: o primeiro, o segundo e, em claro, onde mudam. */
function sheet(ff: string, a: CompareInput, b: CompareInput, times: number[], offset: number): Promise<VideoComparison['sheet']> {
  const k = 480 / Math.max(a.width, a.height);
  const size = `${even(a.width * k)}:${even(a.height * k)}`;
  const inputs = times.flatMap((t) => ['-ss', String(t), '-i', a.path, '-ss', String(t + offset), '-i', b.path]);
  const rows = times.map(
    (_, i) =>
      `[${i * 2}:v]scale=${size}:flags=area,format=gbrp,split[a${i}][x${i}];[${i * 2 + 1}:v]scale=${size}:flags=area,format=gbrp,split[b${i}][y${i}];` +
      `[x${i}][y${i}]blend=all_mode=difference,lutrgb=r='min(255,val*3)':g='min(255,val*3)':b='min(255,val*3)'[d${i}];[a${i}][b${i}][d${i}]hstack=inputs=3[r${i}]`,
  );
  const all = times.length > 1 ? `${rows.join(';')};${times.map((_, i) => `[r${i}]`).join('')}vstack=inputs=${times.length}[o]` : `${rows[0]};[r0]null[o]`;
  return new Promise((ok) => {
    const p = spawn(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...inputs, '-filter_complex', all, '-map', '[o]', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'], { windowsHide: true });
    const out: Buffer[] = [];
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.resume();
    p.on('error', () => ok(null));
    p.on('close', (code) => ok(code === 0 && out.length ? { png: new Uint8Array(Buffer.concat(out)), times } : null));
  });
}

export function registerCompareVideos(deps: { ffmpegPath: () => string | null }): void {
  ipcMain.handle('videos:compare', (e, a: CompareInput, b: CompareInput, fps: unknown, offset: unknown) => {
    const ff = deps.ffmpegPath();
    if (!ff) return { error: 'O ffmpeg não veio nesta instalação.' };
    return compareVideos(ff, a, b, typeof fps === 'number' && fps >= 1 && fps <= 60 ? fps : 30, typeof offset === 'number' && offset > 0 ? offset : 0, (u) => !e.sender.isDestroyed() && e.sender.send('videos:compare:progress', u));
  });
}
