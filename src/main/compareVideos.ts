// Lê dois vídeos juntos pelo ffmpeg (pequenos, no mesmo passo) e mede a diferença de cada quadro (src/core/compareVideos.ts).
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { ipcMain } from 'electron';
import { COMPARE_CLOSE, COMPARE_LONG, COMPARE_MIN, diffBox, type DiffSegment, diffSegments, frameDiff, type VideoComparison } from '../core/compareVideos';

export interface CompareInput {
  path: string;
  width: number;
  height: number;
  duration: number;
}
const MAX_SECONDS = 20 * 60;
/** De perto pesa umas dez vezes mais. */
const MAX_CLOSE = 2 * 60;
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

export interface CompareOptions {
  /** Em que segundo do segundo vídeo o primeiro começa. */
  offset?: number;
  /** Só este trecho do primeiro vídeo (s). */
  start?: number;
  end?: number;
  /** De perto: quadros grandes e limite pequeno, para achar uma borda que mudou poucos px. */
  close?: boolean;
}

export async function compareVideos(ff: string, a: CompareInput, b: CompareInput, fps: number, { offset = 0, start = 0, end = Infinity, close = false }: CompareOptions = {}, onProgress?: (u: number) => void): Promise<VideoComparison | { error: string }> {
  for (const v of [a, b]) if (!existsSync(v.path)) return { error: `Não achei ${v.path}.` };
  const min = close ? COMPARE_CLOSE.min : COMPARE_MIN;
  const k = Math.min(1, (close ? COMPARE_CLOSE.long : COMPARE_LONG) / Math.max(a.width, a.height));
  const [w, h] = [even(a.width * k), even(a.height * k)];
  const seconds = Math.min(close ? MAX_CLOSE : MAX_SECONDS, Math.min(a.duration, end) - start, b.duration - offset - start);
  if (!(seconds > 0)) return { error: 'Os dois vídeos não têm nenhum trecho em comum.' };
  const open = (path: string, from: number) => {
    const p = spawn(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...(from > 0 ? ['-ss', String(from)] : []), '-t', String(seconds), '-i', path, '-an', '-vf', `fps=${fps},scale=${w}:${h}:flags=area,format=rgb24`, '-f', 'rawvideo', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stderr.resume();
    p.on('error', () => {});
    return p;
  };
  const [pa, pb] = [open(a.path, start), open(b.path, offset + start)];
  const percents: number[] = [];
  const boxes = new Map<number, ReturnType<typeof diffBox>>();
  try {
    const [na, nb] = [reader(pa, w * h * 3), reader(pb, w * h * 3)];
    for (;;) {
      const [x, y] = await Promise.all([na(), nb()]);
      if (!x || !y) break;
      const off = frameDiff(x, y);
      if (off > min) boxes.set(percents.length, diffBox(x, y, w, h));
      percents.push(off);
      if (percents.length % 30 === 0) onProgress?.(percents.length / fps / seconds);
    }
  } finally {
    pa.kill();
    pb.kill();
  }
  if (!percents.length) return { error: 'Não consegui ler os quadros dos dois vídeos.' };
  const segments = diffSegments(percents, fps, min).map((s) => {
    const box = boxes.get(Math.round(s.worst * fps));
    const at = (t: number) => Math.round((t + start) * 1000) / 1000;
    return { ...s, start: at(s.start), end: at(s.end), worst: at(s.worst), ...(box ? { box } : {}) };
  });
  const worst = [...segments].sort((x, y) => y.percent - x.percent).slice(0, 4).sort((x, y) => x.worst - y.worst);
  const ratio = a.width / a.height / (b.width / b.height);
  return {
    fps,
    start,
    min,
    frames: percents.length,
    different: percents.filter((v) => v > min).length,
    mean: Math.round((percents.reduce((x, y) => x + y, 0) / percents.length) * 100) / 100,
    duration: [a.duration, b.duration],
    segments,
    percents: percents.map((v) => Math.round(v * 100) / 100),
    sheet: worst.length ? await sheet(ff, a, b, worst.map((s) => s.worst), offset, close ? worst.map((s) => around(s.box)) : []) : null,
    ...(Math.abs(ratio - 1) > 0.02 ? { note: 'Os dois vídeos têm formatos diferentes: o segundo foi esticado para comparar.' } : {}),
  };
}

/** O pedaço da tela em volta do que mudou, no formato do vídeo (o filtro do ffmpeg que corta nele). */
function around(box: DiffSegment['box']): string {
  if (!box) return '';
  const [x, y, w, h] = box.map((v) => v / 100);
  const s = Math.min(1, Math.max(0.15, Math.max(w, h) * 1.4));
  const at = (p: number, d: number) => Math.min(1 - s, Math.max(0, p + d / 2 - s / 2)).toFixed(4);
  return `crop=iw*${s.toFixed(4)}:ih*${s.toFixed(4)}:iw*${at(x, w)}:ih*${at(y, h)},`;
}

/** Uma linha por instante: o primeiro, o segundo e, em claro, onde mudam. */
function sheet(ff: string, a: CompareInput, b: CompareInput, times: number[], offset: number, crops: string[] = []): Promise<VideoComparison['sheet']> {
  const k = 480 / Math.max(a.width, a.height);
  const size = `${even(a.width * k)}:${even(a.height * k)}`;
  const inputs = times.flatMap((t) => ['-ss', String(t), '-i', a.path, '-ss', String(t + offset), '-i', b.path]);
  const rows = times.map(
    (_, i) =>
      `[${i * 2}:v]${crops[i] ?? ''}scale=${size}:flags=area,format=gbrp,split[a${i}][x${i}];[${i * 2 + 1}:v]${crops[i] ?? ''}scale=${size}:flags=area,format=gbrp,split[b${i}][y${i}];` +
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
  ipcMain.handle('videos:compare', (e, a: CompareInput, b: CompareInput, fps: unknown, asked: CompareOptions = {}) => {
    const ff = deps.ffmpegPath();
    if (!ff) return { error: 'O ffmpeg não veio nesta instalação.' };
    const sec = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
    const opts: CompareOptions = { offset: sec(asked.offset), start: sec(asked.start), end: sec(asked.end), close: asked.close === true };
    return compareVideos(ff, a, b, typeof fps === 'number' && fps >= 1 && fps <= 60 ? fps : 30, opts, (u) => !e.sender.isDestroyed() && e.sender.send('videos:compare:progress', u));
  });
}
