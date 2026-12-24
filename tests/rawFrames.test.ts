// O quadro que sai para as contas é o que está na tela naquele instante, qualquer que seja o jeito de o arquivo guardar
// os tempos (webm/mkv arredondam a milésimos) e com o projeto noutro FPS.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rawFrames } from '../src/main/rawFrames';

const FFMPEG: string = process.env.DIRETOR_FFMPEG ?? require('ffmpeg-static');
const dir = mkdtempSync(join(tmpdir(), 'diretor-quadros-'));
const S = 32;

/** Um vídeo em que o brilho do quadro diz o número dele (a leitura em cinza estica a faixa 16–235 para 0–255). */
function numbered(name: string, fps: string): string {
  const file = join(dir, name);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=black:s=${S}x${S}:r=${fps}:d=3`, '-vf', "geq=lum='20+N':cb=128:cr=128,format=gray", '-c:v', 'ffv1', file]);
  return file;
}
async function read(path: string, start: number, fps: number, count: number): Promise<number[]> {
  const out: number[] = [];
  for await (const f of rawFrames({ ffmpeg: FFMPEG, path, start, fps, count, vf: 'format=gray', pixFmt: 'gray', size: S * S }, new AbortController().signal)) out.push(Math.round((f[S * 8 + 8] * 219) / 255) - 4);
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
