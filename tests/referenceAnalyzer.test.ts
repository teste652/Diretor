import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { registerReferenceAnalyzer, referenceSize } from '../src/main/referenceAnalyzer';
import { FFMPEG } from './audioHelpers';

describe('vídeo de referência de verdade (ffmpeg)', () => {
  it('mede cortes, dissolver, cor e batida de um MP4 e guarda a receita', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'diretor-ref-'));
    const file = join(dir, 'referência.mp4');
    // Vermelho 2 s | azul 2 s | dissolver de 0,75 s | verde 2,25 s; clique a cada 0,5 s (120 BPM).
    execFileSync(FFMPEG, [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=0xd02818:s=320x180:r=30:d=2',
      '-f', 'lavfi', '-i', 'color=c=0x1840d0:s=320x180:r=30:d=2.75',
      '-f', 'lavfi', '-i', 'color=c=0x28c040:s=320x180:r=30:d=3',
      '-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t\\,0.5)\\,0.04)\\,sin(2*PI*900*t)\\,0)':s=44100:d=6.5",
      '-filter_complex', '[1:v][2:v]xfade=transition=fade:duration=0.75:offset=2[bg];[0:v][bg]concat=n=2:v=1:a=0[v]',
      '-map', '[v]', '-map', '3:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
    ]);
    const analyzer = registerReferenceAnalyzer({ ffmpegPath: () => FFMPEG, dir: () => join(dir, 'cache') });
    const req = { path: file, width: 320, height: 180, duration: 6.5, hasAudio: true };
    const a = await analyzer.analyze(req);
    if ('error' in a) throw new Error(a.error);
    expect(a.passages.map((p) => p.type)).toEqual(['corte', 'dissolver']);
    expect(a.passages[0].t).toBeCloseTo(2, 0);
    expect(a.passages[1].t).toBeGreaterThan(3.6);
    expect(a.passages[1].t).toBeLessThan(4.8);
    expect(a.shots).toHaveLength(3);
    expect(a.audio?.bpm).toBeGreaterThanOrEqual(115);
    expect(a.audio?.bpm).toBeLessThanOrEqual(125);
    expect(a.palette.length).toBeGreaterThanOrEqual(3);
    // Da segunda vez vem do disco, na hora.
    const t0 = Date.now();
    expect(await analyzer.analyze(req)).toEqual(a);
    expect(Date.now() - t0).toBeLessThan(200);
    expect(await analyzer.analyze({ ...req, path: join(dir, 'nao-existe.mp4') })).toMatchObject({ error: expect.any(String) });
  }, 60_000);

  it('quadros pequenos e pares, na proporção do vídeo', () => {
    expect(referenceSize(1920, 1080)).toEqual({ w: 64, h: 36 });
    expect(referenceSize(1080, 1920)).toEqual({ w: 36, h: 64 });
  });
});
