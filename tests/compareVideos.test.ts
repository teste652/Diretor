// Comparar dois vídeos: a conta dos trechos e a leitura pelo ffmpeg.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { diffBox, diffSegments, frameDiff } from '../src/core/compareVideos';

vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }));
const { compareVideos } = await import('../src/main/compareVideos');
const FFMPEG: string = process.env.DIRETOR_FFMPEG ?? require('ffmpeg-static');
const dir = mkdtempSync(join(tmpdir(), 'diretor-comparar-'));
const make = (name: string, box: string, more: string[] = []) => {
  const path = join(dir, name);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2', '-vf', box || 'null', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', ...more, path]);
  return { path, width: 640, height: 360, duration: 2 };
};

describe('comparar vídeos', () => {
  it('conta a parte da tela que muda e junta quadros vizinhos num trecho', () => {
    const a = new Uint8Array(300);
    const b = a.slice();
    for (let i = 0; i < 30; i++) b[i * 3] = 100;
    expect(frameDiff(a, b)).toBe(30);
    expect(frameDiff(a, a.map(() => 20))).toBe(0);
    const v = Array(60).fill(0.2);
    v[10] = 4;
    v[12] = 9;
    v[40] = 2;
    expect(diffSegments(v, 30)).toEqual([
      { start: 0.333, end: 0.433, percent: 9, worst: 0.4 },
      { start: 1.333, end: 1.367, percent: 2, worst: 1.333 },
    ]);
  });

  it('acha o trecho e o lugar que mudaram; compressão diferente não conta', async () => {
    const a = make('a.mp4', '');
    const same = await compareVideos(FFMPEG, a, make('igual.mp4', '', ['-crf', '30']), 30);
    if ('error' in same) throw new Error(same.error);
    expect(same.frames).toBe(60);
    expect(same.segments).toEqual([]);
    const other = await compareVideos(FFMPEG, a, make('outro.mp4', "drawbox=x=100:y=100:w=160:h=90:color=white:t=fill:enable='between(n,30,44)'"), 30);
    if ('error' in other) throw new Error(other.error);
    expect(other.segments).toHaveLength(1);
    expect(other.segments[0].start).toBeCloseTo(1, 2);
    expect(other.segments[0].end).toBeCloseTo(1.5, 2);
    // 160×90 de 640×360 = 6,25% da tela.
    expect(other.segments[0].percent).toBeGreaterThan(4);
    expect(other.segments[0].percent).toBeLessThan(8);
    // E onde: x 100, y 100, 160 por 90.
    const box = other.segments[0].box!;
    [15.6, 27.8, 25, 25].forEach((v, i) => expect(Math.abs(box[i] - v)).toBeLessThan(1.5));
    expect(other.sheet?.png.length).toBeGreaterThan(1000);
    // De perto e só no trecho: uma borda de 4 px que o tamanho pequeno não vê.
    const thin = make('borda.mp4', "drawbox=x=300:y=60:w=4:h=120:color=black:t=fill:enable='between(n,36,41)'");
    const far = await compareVideos(FFMPEG, a, thin, 30);
    const near = await compareVideos(FFMPEG, a, thin, 30, { start: 1, end: 1.8, close: true });
    if ('error' in far || 'error' in near) throw new Error('não comparou');
    expect(far.segments).toEqual([]);
    expect(near.frames).toBe(24);
    expect(near.segments).toHaveLength(1);
    expect(near.segments[0].start).toBeCloseTo(1.2, 2);
    expect(near.segments[0].end).toBeCloseTo(1.4, 2);
    expect(near.segments[0].box![0]).toBeCloseTo(46.9, 0);
    const late = await compareVideos(FFMPEG, { ...a, duration: 1 }, a, 30, { offset: 1 });
    expect('error' in late ? late.error : late.segments.length).toBeGreaterThan(0);
  });
});
