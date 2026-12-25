import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { nv12Fits, nv12Size, rgbaToNv12 } from '../src/core/nv12';
import { FFMPEG } from './audioHelpers';

const fill = (w: number, h: number, at: (x: number, y: number) => [number, number, number]) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...at(x, y), 255], (y * w + x) * 4);
  return d;
};

describe('quadro da exportação em NV12', () => {
  it('as cores de referência do BT.709 em faixa limitada', () => {
    const of = (r: number, g: number, b: number) => {
      const o = rgbaToNv12(fill(4, 2, () => [r, g, b]), 4, 2);
      return [o[0], o[8], o[9]];
    };
    expect(of(0, 0, 0)).toEqual([16, 128, 128]);
    expect(of(255, 255, 255)).toEqual([235, 128, 128]);
    expect(of(255, 0, 0)).toEqual([63, 102, 240]);
    expect(of(0, 255, 0)).toEqual([173, 42, 26]);
    expect(of(0, 0, 255)).toEqual([32, 240, 118]);
  });

  it('a luz ponto a ponto e a cor na média de cada 2×2, no arranjo que o ffmpeg lê', () => {
    const w = 64;
    const h = 32;
    const rgba = fill(w, h, (x, y) => [(x * 4) % 256, (y * 8) % 256, (x * 2 + y * 3) % 256]);
    const mine = rgbaToNv12(rgba, w, h);
    expect(mine.length).toBe(nv12Size(w, h));
    const ff = execFileSync(FFMPEG, ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', 'pipe:0', '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=area+accurate_rnd+full_chroma_inp,format=nv12', '-f', 'rawvideo', 'pipe:1'], {
      input: Buffer.from(rgba.buffer),
    });
    expect(ff.length).toBe(mine.length);
    let sum = 0;
    let worst = 0;
    for (let i = 0; i < ff.length; i++) {
      const d = Math.abs(ff[i] - mine[i]);
      sum += d;
      worst = Math.max(worst, d);
    }
    expect(worst).toBeLessThanOrEqual(3);
    expect(sum / ff.length).toBeLessThan(0.6);
  });

  it('só cabe em largura múltipla de 4 e altura par', () => {
    expect(nv12Fits(1080, 1920)).toBe(true);
    expect(nv12Fits(720, 1280)).toBe(true);
    expect(nv12Fits(1078, 1920)).toBe(false);
    expect(nv12Fits(1080, 1351)).toBe(false);
    expect(nv12Fits(0, 0)).toBe(false);
  });
});
