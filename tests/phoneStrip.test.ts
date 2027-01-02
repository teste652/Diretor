// A tira da linha do tempo do celular: cada quadrinho no segundo dele, e o som desenhado embaixo.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PHONE_CELL, phoneStripEvery } from '../src/shared/phone';

vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }));
const { composeStrip, makeStrip, smoothArgs, soundHeights } = await import('../src/main/phoneStrip');
const FFMPEG: string = process.env.DIRETOR_FFMPEG ?? require('ffmpeg-static');
const dir = mkdtempSync(join(tmpdir(), 'diretor-tira-'));
const ff = (...args: string[]) => execFileSync(FFMPEG, ['-y', '-loglevel', 'error', ...args], { maxBuffer: 1 << 28 });

describe('a tira do vídeo no celular', () => {
  it('vídeo curto tem dois quadrinhos por segundo; longo, no máximo 300', () => {
    expect(phoneStripEvery(20)).toBe(0.5);
    expect(phoneStripEvery(90)).toBe(1);
    for (const s of [30, 31, 300, 301, 2400]) expect(Math.ceil(s / phoneStripEvery(s))).toBeLessThanOrEqual(300);
  });

  it('o som baixo também aparece, e o silêncio fica no chão', () => {
    const pcm = new Int16Array(8000).map((_, i) => (i < 4000 ? 0 : (i % 2 ? 1 : -1) * 3000));
    const h = soundHeights(pcm, 4, 0.25);
    expect([...h].map((v) => Math.round(v * 10) / 10)).toEqual([0, 0, 1, 1]);
  });

  it('sem quadro para o último instante, repete o de antes', () => {
    const size = PHONE_CELL.width * 2 * PHONE_CELL.height * 2 * 3;
    const r = composeStrip(new Uint8Array(size).fill(200), 11, null);
    expect(r.height).toBe((PHONE_CELL.height + PHONE_CELL.wave) * 2 * 2);
    expect(r.rgb[(PHONE_CELL.height + PHONE_CELL.wave) * 2 * r.width * 3]).toBe(200);
  });

  it('cada quadrinho é do tempo dele, também num vídeo sem som e no refeito para arrastar', async () => {
    const path = join(dir, 'a.mp4');
    // O brilho diz o segundo: 20 a cada segundo.
    ff('-f', 'lavfi', '-i', "color=c=black:s=180x320:r=30:d=12,format=yuv420p,geq=lum='16+20*floor(T)':cb=128:cr=128", '-pix_fmt', 'yuv420p', path);
    const better = join(dir, 'b.mp4');
    ff(...smoothArgs(path, better, 15));
    for (const file of [path, better]) {
      const r = await makeStrip(FFMPEG, file, 12);
      expect(r.every).toBe(0.5);
      const jpg = join(dir, 'a.jpg');
      writeFileSync(jpg, r.jpg);
      const width = PHONE_CELL.width * 2 * PHONE_CELL.cols;
      const gray = ff('-i', jpg, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1');
      expect(gray.length).toBe(width * (PHONE_CELL.height + PHONE_CELL.wave) * 2 * 3);
      const at = (cell: number) => gray[(Math.floor(cell / PHONE_CELL.cols) * (PHONE_CELL.height + PHONE_CELL.wave) * 2 + 50) * width + (cell % PHONE_CELL.cols) * PHONE_CELL.width * 2 + 40];
      const lum = Array.from({ length: 24 }, (_, c) => Math.round(((at(c) * 219) / 255) / 20));
      expect(lum).toEqual(Array.from({ length: 24 }, (_, c) => Math.floor(c / 2)));
    }
  });
});
