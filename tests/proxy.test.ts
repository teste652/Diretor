import { describe, expect, it } from 'vitest';
import {
  evictionList,
  FINGERPRINT_CHUNK,
  fingerprintRanges,
  fmtBytes,
  needsProxy,
  parseProbeExtras,
  progressFromLine,
  PROXY_GOP,
  proxyArgs,
  proxyAudio,
  proxySize,
  sameVideo,
  THUMB_SIDE,
  thumbTimes,
} from '../src/core/proxy';

const probeText = (video: string, audio = 'aac (LC) (mp4a / 0x6134706D), 44100 Hz, mono, fltp, 69 kb/s (default)', start = '0.000000') =>
  [
    "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'a.mp4':",
    `  Duration: 00:00:06.00, start: ${start}, bitrate: 400 kb/s`,
    `  Stream #0:0[0x1](und): Video: ${video}`,
    ...(audio ? [`  Stream #0:1[0x2](und): Audio: ${audio}`] : []),
  ].join('\n');

describe('parseProbeExtras', () => {
  it('lê o codec do vídeo, do áudio e o início do arquivo', () => {
    expect(parseProbeExtras(probeText('h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1280x720, 30 fps'))).toEqual({
      videoCodec: 'h264',
      audioCodec: 'aac',
      startTime: 0,
    });
  });
  it('HEVC de celular e início fora do zero', () => {
    const x = parseProbeExtras(probeText('hevc (Main) (hvc1 / 0x31637668), yuv420p(tv), 3840x2160, 30 fps', 'opus, 48000 Hz, stereo', '1.500000'));
    expect(x).toEqual({ videoCodec: 'hevc', audioCodec: 'opus', startTime: 1.5 });
  });
  it('sem áudio', () => {
    expect(parseProbeExtras(probeText('vp9 (Profile 0), yuv420p(tv), 1920x1080', ''))).toEqual({ videoCodec: 'vp9', startTime: 0 });
  });
});

describe('needsProxy', () => {
  const base = { hasAudio: true, videoCodec: 'h264', startTime: 0 };
  it('vídeo acima de 720p ganha proxy, em pé ou deitado', () => {
    expect(needsProxy({ ...base, width: 1920, height: 1080 })).toBe(true);
    expect(needsProxy({ ...base, width: 1080, height: 1920 })).toBe(true);
    expect(needsProxy({ ...base, width: 3840, height: 2160 })).toBe(true);
  });
  it('H.264 até 720p já é leve', () => {
    expect(needsProxy({ ...base, width: 1280, height: 720 })).toBe(false);
    expect(needsProxy({ ...base, width: 720, height: 1280 })).toBe(false);
  });
  it('codec pesado ganha proxy mesmo pequeno', () => {
    expect(needsProxy({ ...base, width: 1280, height: 720, videoCodec: 'hevc' })).toBe(true);
    expect(needsProxy({ ...base, width: 640, height: 360, videoCodec: 'prores' })).toBe(true);
  });
  it('arquivo que não começa no zero fica sem proxy (o tempo do quadro tem de ser o mesmo)', () => {
    expect(needsProxy({ ...base, width: 1920, height: 1080, startTime: 1.5 })).toBe(false);
    expect(needsProxy({ ...base, width: 1920, height: 1080, startTime: 0.005 })).toBe(true);
  });
  it('sem tamanho: não arrisca', () => {
    expect(needsProxy({ ...base, width: 0, height: 0 })).toBe(false);
  });
});

describe('proxySize', () => {
  it('lado menor vira 540, mesma proporção e medidas pares', () => {
    expect(proxySize(1920, 1080)).toEqual({ width: 960, height: 540 });
    expect(proxySize(1080, 1920)).toEqual({ width: 540, height: 960 });
    expect(proxySize(3840, 2160)).toEqual({ width: 960, height: 540 });
    expect(proxySize(1080, 1350)).toEqual({ width: 540, height: 676 });
  });
  it('nunca aumenta', () => {
    expect(proxySize(640, 360)).toEqual({ width: 640, height: 360 });
  });
});

describe('proxyAudio', () => {
  it('copia o áudio que o Chromium toca e converte o resto', () => {
    expect(proxyAudio({ hasAudio: true, audioCodec: 'aac' })).toBe('copy');
    expect(proxyAudio({ hasAudio: true, audioCodec: 'opus' })).toBe('copy');
    expect(proxyAudio({ hasAudio: true, audioCodec: 'pcm_s16le' })).toBe('aac');
    expect(proxyAudio({ hasAudio: true })).toBe('aac');
    expect(proxyAudio({ hasAudio: false, audioCodec: 'aac' })).toBe('none');
  });
});

describe('proxyArgs', () => {
  const o = { src: 'C:\\Vídeos\\meu vídeo.mov', out: 'D:\\proxies\\x.parte.mp4', width: 540, height: 960 };
  it('x264: quadros um a um, quadro-chave curto, mesmo áudio', () => {
    const a = proxyArgs({ ...o, audio: 'copy', encoder: 'x264' });
    expect(a[a.indexOf('-i') + 1]).toBe(o.src);
    expect(a.at(-1)).toBe(o.out);
    expect(a.join(' ')).toContain('-map 0:v:0 -map 0:a:0');
    expect(a[a.indexOf('-fps_mode') + 1]).toBe('passthrough');
    expect(a[a.indexOf('-c:v') + 1]).toBe('libx264');
    expect(a[a.indexOf('-g') + 1]).toBe(String(PROXY_GOP));
    expect(PROXY_GOP).toBe(30);
    // Menor que o antigo (CRF 24 sem o filtro de blocos): CRF 27 com o filtro ligado.
    expect(a[a.indexOf('-crf') + 1]).toBe('27');
    expect(a).not.toContain('fastdecode');
    expect(a[a.indexOf('-c:a') + 1]).toBe('copy');
    expect(a[a.indexOf('-vf') + 1]).toBe('scale=540:960:flags=bicubic,setsar=1,format=yuv420p');
    expect(a).toContain('-progress');
  });
  it('Quick Sync e sem áudio', () => {
    const a = proxyArgs({ ...o, audio: 'none', encoder: 'qsv' });
    expect(a[a.indexOf('-c:v') + 1]).toBe('h264_qsv');
    expect(a[a.indexOf('-global_quality') + 1]).toBe('28');
    expect(a).toContain('-an');
    expect(a.join(' ')).not.toContain('0:a:0');
    expect(a[a.indexOf('-vf') + 1]).toContain('format=nv12');
  });
  it('áudio convertido para AAC', () => {
    const a = proxyArgs({ ...o, audio: 'aac', encoder: 'x264' });
    expect(a[a.indexOf('-c:a') + 1]).toBe('aac');
  });
});

describe('progressFromLine', () => {
  it('lê o tempo do -progress do ffmpeg', () => {
    expect(progressFromLine('out_time_us=3000000', 6)).toBe(0.5);
    expect(progressFromLine('out_time_ms=6000000\n', 6)).toBe(1);
    expect(progressFromLine('out_time_us=9000000', 6)).toBe(1);
  });
  it('outras linhas e duração desconhecida', () => {
    expect(progressFromLine('progress=continue', 6)).toBeNull();
    expect(progressFromLine('out_time=00:00:03.000000', 6)).toBeNull();
    expect(progressFromLine('out_time_us=3000000', 0)).toBeNull();
  });
});

describe('evictionList', () => {
  const f = (name: string, size: number, used: number) => ({ name, size, used });
  it('apaga os usados há mais tempo até caber', () => {
    expect(evictionList([f('a', 4, 3), f('b', 4, 1), f('c', 4, 2)], 8, new Set())).toEqual(['b']);
    expect(evictionList([f('a', 4, 3), f('b', 4, 1), f('c', 4, 2)], 4, new Set())).toEqual(['b', 'c']);
  });
  it('nunca apaga um proxy em uso', () => {
    expect(evictionList([f('a', 4, 3), f('b', 4, 1), f('c', 4, 2)], 4, new Set(['b']))).toEqual(['c', 'a']);
  });
  it('dentro do teto, nada sai', () => {
    expect(evictionList([f('a', 4, 3)], 10, new Set())).toEqual([]);
  });
});

describe('fmtBytes', () => {
  it('KB, MB e GB com vírgula', () => {
    expect(fmtBytes(2048)).toBe('2 KB');
    expect(fmtBytes(850 * 1024 ** 2)).toBe('850 MB');
    expect(fmtBytes(1.25 * 1024 ** 3)).toBe('1,3 GB');
  });
});

describe('fingerprintRanges (nome do proxy pelo conteúdo, não pela data)', () => {
  it('arquivo grande: começo, meio e fim, sem passar do fim', () => {
    const size = 6.1 * 1024 ** 3;
    const r = fingerprintRanges(size);
    expect(r).toHaveLength(3);
    expect(r[0]).toEqual({ at: 0, len: FINGERPRINT_CHUNK });
    expect(r[2].at + r[2].len).toBe(size);
    expect(r[1].at).toBeGreaterThan(r[0].len);
    expect(r[1].at + r[1].len).toBeLessThanOrEqual(r[2].at);
  });
  it('arquivo pequeno: ele inteiro; vazio: nada', () => {
    expect(fingerprintRanges(1000)).toEqual([{ at: 0, len: 1000 }]);
    expect(fingerprintRanges(0)).toEqual([]);
  });
});

describe('sameVideo (proxy de antes do mesmo vídeo baixado de novo)', () => {
  const n = THUMB_SIDE * THUMB_SIDE;
  const img = (f: (i: number) => number) => Uint8Array.from({ length: n }, (_, i) => Math.max(0, Math.min(255, Math.round(f(i)))));
  const scene = (i: number) => (i % 16) * 12 + Math.floor(i / 16) * 3;
  const orig = { duration: 14400.02, width: 540, height: 960, thumbs: [img(scene), img((i) => 255 - scene(i)), img(() => 90)] };
  it('a cópia leve (pequenas diferenças de compressão) confere', () => {
    const proxy = { ...orig, duration: 14400.0, thumbs: orig.thumbs.map((t) => img((i) => t[i] + ((i * 7) % 5) - 2)) };
    expect(sameVideo(orig, proxy)).toBe(true);
  });
  it('outra duração, outro tamanho ou outra imagem: não', () => {
    expect(sameVideo(orig, { ...orig, duration: 14399.5 })).toBe(false);
    expect(sameVideo(orig, { ...orig, width: 960, height: 540 })).toBe(false);
    expect(sameVideo(orig, { ...orig, thumbs: [orig.thumbs[0], img(scene), orig.thumbs[2]] })).toBe(false);
    // Só um pedaço do quadro mudou (uma legenda nova, um logo): não.
    expect(sameVideo(orig, { ...orig, thumbs: [img((i) => (i < 20 ? 255 : scene(i))), orig.thumbs[1], orig.thumbs[2]] })).toBe(false);
  });
  it('miniatura que não saiu (ffmpeg falhou): não', () => {
    expect(sameVideo(orig, { ...orig, thumbs: [orig.thumbs[0], null, orig.thumbs[2]] })).toBe(false);
  });
  it('pontos de comparação dentro do vídeo', () => {
    expect(thumbTimes(10)).toEqual([2, 5, 8]);
  });
});
