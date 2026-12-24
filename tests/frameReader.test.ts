// Exportação: os quadros de um vídeo em sequência pelo ffmpeg (src/main/frameReader.ts), com a mesma regra do <video>:
// o quadro de um instante é o último que começa até ele.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { decoderArgs, i420Size, sameFrame, SequentialDecoder } from '../src/main/frameReader';
import { showinfoTimes } from '../src/main/showinfo';

const FFMPEG: string =
  process.env.DIRETOR_FFMPEG ??
  (() => {
    try {
      return require('ffmpeg-static') ?? 'ffmpeg';
    } catch {
      return 'ffmpeg';
    }
  })();
const dir = mkdtempSync(join(tmpdir(), 'diretor-frames-'));
const W = 320;
const H = 180;
// 2 s a 30 fps, quadro-chave a cada 1 s (posicionar no meio começa no quadro-chave anterior).
const video = join(dir, 'teste.mp4');

/** O primeiro quadro que começa em `t` ou depois, tirado direto pelo ffmpeg (a referência). */
function direct(t: number): Buffer {
  return execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', video, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { maxBuffer: 1 << 26 });
}

beforeAll(() => {
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${W}x${H}:rate=30:duration=2`, '-c:v', 'libx264', '-g', '30', '-pix_fmt', 'yuv420p', video]);
});

describe('leitura dos quadros em sequência', () => {
  it('só avisa "o mesmo quadro" quando quem pede já tem exatamente aquele quadro', () => {
    expect(sameFrame(0.4, 0.4)).toBe(true);
    expect(sameFrame(0.4, 0.433333)).toBe(false);
    // Sem quadro nenhum ainda (ou um pedido antigo, sem o campo): o quadro vai inteiro.
    expect(sameFrame(0.4, undefined)).toBe(false);
    expect(sameFrame(0.4, null)).toBe(false);
    expect(sameFrame(0, 0)).toBe(true);
    expect(sameFrame(Number.NaN, Number.NaN)).toBe(false);
  });

  it('lê o tempo das linhas do showinfo e ignora o resto', () => {
    const showinfoTime = showinfoTimes();
    expect(showinfoTime('[Parsed_showinfo_0 @ 0x55] n:  12 pts:   6144 pts_time:0.4     duration:   512 duration_time:0.0333333 fmt:yuv420p')).toBe(0.4);
    expect(showinfoTime('[Parsed_showinfo_0 @ 0x55] color_range:tv color_space:unknown')).toBeNull();
    expect(showinfoTime('Stream #0:0: Video: h264, yuv420p, 320x180')).toBeNull();
    expect(showinfoTime('[Parsed_showinfo_0 @ 0x55] n:   3 pts: NOPTS pts_time:NOPTS')).toBeNaN();
  });

  it('longe do começo, o tempo vem inteiro (o pts_time do ffmpeg 6 tem só 6 algarismos)', () => {
    const time = showinfoTimes();
    expect(time('[Parsed_showinfo_0 @ 0x55] config in time_base: 1/15360, frame_rate: 60/1')).toBeNull();
    // O quadro 25045 de um vídeo de 60 fps: 417,41667 s. O texto diz 417,417, depois do instante em que ele aparece.
    expect(time('[Parsed_showinfo_0 @ 0x55] n:   1 pts:6411520 pts_time:417.417 duration:    256 duration_time:0.0166667 fmt:yuv420p')).toBeCloseTo(25045 / 60, 6);
    expect(time('[Parsed_showinfo_0 @ 0x55] n:   2 pts:-256 pts_time:-0.0166667 duration:    256 fmt:yuv420p')).toBeCloseTo(-1 / 60, 6);
  });

  it('tamanho do quadro YUV 4:2:0', () => {
    expect(i420Size(1920, 1080)).toBe(1920 * 1080 * 1.5);
    expect(i420Size(4, 2)).toBe(8 + 2 * 2 * 1);
  });

  it('começa no quadro-chave antes do ponto e entrega no tamanho pedido', () => {
    const a = decoderArgs('C:\\vídeos\\a b.mp4', 1.25, 640, 360);
    expect(a.slice(a.indexOf('-ss'), a.indexOf('-ss') + 2)).toEqual(['-ss', '1.250000']);
    expect(a).toContain('-noaccurate_seek');
    expect(a[a.indexOf('-i') + 1]).toBe('C:\\vídeos\\a b.mp4');
    expect(a[a.indexOf('-vf') + 1]).toContain('scale=640:360');
  });

  it('o quadro de cada instante é o mesmo que o ffmpeg tira direto ali', async () => {
    const d = new SequentialDecoder(FFMPEG, video, 0.5, W, H);
    try {
      for (const t of [0.5, 0.51, 0.55, 0.9, 1.0001, 1.45]) {
        const f = await d.frameAt(t);
        expect(f, `t=${t}`).not.toBeNull();
        expect(f!.data.length).toBe(i420Size(W, H));
        // O quadro que começa até t (30 fps): pts = ⌊t·30⌋/30.
        expect(f!.pts).toBeCloseTo(Math.floor(t * 30 + 1e-3) / 30, 3);
        expect(f!.data.equals(direct(f!.pts - 1e-3))).toBe(true);
      }
      // Depois do fim: o último quadro.
      const end = await d.frameAt(9);
      expect(end!.pts).toBeCloseTo(59 / 30, 3);
    } finally {
      d.close();
    }
  });

  it('no meio do intervalo entre quadros-chave', async () => {
    const d = new SequentialDecoder(FFMPEG, video, 1.6, W, H);
    try {
      const f = await d.frameAt(1.6);
      expect(f!.pts).toBeCloseTo(48 / 30, 3);
      expect(f!.data.equals(direct(48 / 30 - 1e-3))).toBe(true);
    } finally {
      d.close();
    }
  });

  it('arquivo que não abre: devolve null e diz por quê', async () => {
    const bad = join(dir, 'ruim.mp4');
    writeFileSync(bad, 'não é vídeo');
    const d = new SequentialDecoder(FFMPEG, bad, 0, W, H);
    expect(await d.frameAt(0)).toBeNull();
    expect(d.error).toBeTruthy();
    d.close();
  });
});
