// O quadro que sai para as contas é o que está na tela naquele instante, qualquer que seja o jeito de o arquivo guardar
// os tempos (webm/mkv arredondam a milésimos) e com o projeto noutro FPS.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gridFrame, gridLate, gridPhase, gridTime } from '../src/core/frameGrid';
import { SequentialDecoder } from '../src/main/frameReader';
import { filePhase, rawFrames } from '../src/main/rawFrames';

const FFMPEG: string = process.env.DIRETOR_FFMPEG ?? require('ffmpeg-static');
const dir = mkdtempSync(join(tmpdir(), 'diretor-quadros-'));
const S = 32;

/** Um vídeo em que o brilho do quadro diz o número dele (a leitura em cinza estica a faixa 16–235 para 0–255). */
function numbered(name: string, fps: string): string {
  const file = join(dir, name);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=black:s=${S}x${S}:r=${fps}:d=3`, '-vf', "geq=lum='20+N':cb=128:cr=128,format=gray", '-c:v', 'ffv1', file]);
  return file;
}
async function read(path: string, start: number, fps: number, count: number, late?: number): Promise<number[]> {
  const out: number[] = [];
  for await (const f of rawFrames({ ffmpeg: FFMPEG, path, start, fps, count, ...(late !== undefined ? { late } : {}), vf: 'format=gray', pixFmt: 'gray', size: S * S }, new AbortController().signal)) out.push(Math.round((f[S * 8 + 8] * 219) / 255) - 4);
  return out;
}

describe('rawFrames', () => {
  const files = { '60': numbered('a60.mkv', '60'), '30': numbered('a30.mkv', '30'), '30000/1001': numbered('a2997.mkv', '30000/1001'), nut: numbered('a60.nut', '60') };
  it.each([
    ['60', 60],
    ['30', 30],
    ['30000/1001', 30000 / 1001],
    ['nut', 60],
  ] as const)('%s fps: o quadro N do arquivo é o quadro N da conta', async (k, fps) => {
    for (const n of [0, 1, 2, 14, 27, 53, 66]) expect(await read(files[k], n / fps, fps, 4)).toEqual([n, n + 1, n + 2, n + 3]);
  });
  it('vídeo de 30 num projeto de 60: cada quadro aparece duas vezes, também começando no meio de um', async () => {
    expect(await read(files['30'], 21 / 60, 60, 6)).toEqual([10, 11, 11, 12, 12, 13]);
  });
  it('para no fim do arquivo', async () => {
    expect(await read(files['60'], 176 / 60, 60, 20)).toHaveLength(4);
  });
});

describe('arquivos que não começam no zero', () => {
  const ff = (...args: string[]) => execFileSync(FFMPEG, ['-y', '-loglevel', 'error', ...args]);
  const plain = numbered('base.mkv', '60');
  const h264 = join(dir, 'base.mp4');
  ff('-i', plain, '-c:v', 'libx264', '-qp', '0', '-bf', '0', h264);
  const at = (name: string, ...args: string[]) => (ff(...args, join(dir, name)), join(dir, name));
  const tone = ['-f', 'lavfi', '-i', 'sine=d=3:r=48000'];
  // [arquivo, quanto depois de N/60 os quadros começam]: o relógio do <video> é o tempo escrito no arquivo.
  const files: [string, string, number][] = [
    ['cortado sem recodificar', at('b.mp4', '-i', h264, '-c', 'copy', '-output_ts_offset', String(1 / 60), '-avoid_negative_ts', 'disabled'), 1 / 60],
    ['imagem 7 ms depois do som', at('c.mp4', ...tone, '-itsoffset', '0.007', '-i', h264, '-map', '1:v', '-map', '0:a', '-c:v', 'copy', '-c:a', 'aac'), 0.007],
    ['webm com som Opus (começa antes do zero)', at('d.webm', '-i', plain, ...tone, '-c:v', 'libvpx-vp9', '-lossless', '1', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus'), 0],
  ];
  /** O quadro na tela no instante `t`: o último que começa até ele. */
  const shown = (t: number, off: number) => Math.max(0, Math.floor((t - off + 1e-3) * 60 + 1e-6));

  it.each(files)('%s: a conta e a exportação pegam o quadro que está na tela', async (_n, path, off) => {
    for (const t of [0.5, 0.504, 0.5085, 0.5125]) expect(await read(path, t, 60, 5)).toEqual([0, 1, 2, 3, 4].map((k) => shown(t + k / 60, off)));
    const d = new SequentialDecoder(FFMPEG, path, 0.5, S, S);
    try {
      for (const t of [0.5, 0.5085, 0.5125, 0.7]) expect(Math.round((await d.frameAt(t))!.data[S * 8 + 8]) - 20).toBe(shown(t, off));
    } finally {
      await d.close();
    }
  });

  it.each(files)('%s: os quadros guardados um a um caem no lugar certo em qualquer instante', async (_n, path, off) => {
    const g = { fps: 60, phase: await filePhase(FFMPEG, path, 60) };
    const first = 20;
    const kept = await read(path, gridTime(first, g), 60, 20, gridLate(g));
    for (let t = 0.4; t < 0.6; t += 0.0031) expect(kept[gridFrame(t, g) - first], `t=${t}`).toBe(shown(t, off));
  });

  it('o ritmo sai dos tempos: arredondado a milésimos é zero, e sem ritmo certo também', () => {
    expect(gridPhase([0, 0.017, 0.033, 0.05, 0.067], 60)).toBe(0);
    expect(gridPhase([0.007, 0.024, 0.04, 0.057], 60)).toBeCloseTo(0.007, 3);
    expect(gridPhase([1 / 60 - 0.002, 2 / 60 - 0.002], 60)).toBeCloseTo(-0.002, 6);
    expect(gridPhase([0, 0.021, 0.052, 0.058, 0.096], 60)).toBe(0);
    expect(gridPhase([], 60)).toBe(0);
  });
});
