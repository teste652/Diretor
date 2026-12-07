// Tela Exportar: formatos, qualidade, estimativas, áreas seguras e os argumentos do ffmpeg (tamanho, Quick Sync, volume).
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildFfmpegArgs, buildLoudnessScan, frameCount, LOUDNESS_TARGET, loudnormApply, parseLoudness, parseFfmpegProbe } from '../src/core/export';
import {
  aspectMismatch,
  blendSpeed,
  candidateName,
  coveredBy,
  DEFAULT_EXPORT_SETTINGS,
  estimateBytes,
  estimateSeconds,
  type ExportSettings,
  fitTransform,
  fmtDuration,
  fmtFps,
  fmtSize,
  hasAudio,
  outputFormat,
  presetFor,
  SAFE_MARGIN,
  SAFE_ZONES,
  safeFileName,
  safeShift,
  shiftYOps,
  videoBitrate,
} from '../src/core/exportSettings';
import { type CaptionClip, createProject, findClip, parseProject, type Project, type TitleClip } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { evalClipProp, propsForKind } from '../src/core/properties';

const FFMPEG: string =
  process.env.DIRETOR_FFMPEG ??
  (() => {
    try {
      return require('ffmpeg-static') ?? 'ffmpeg';
    } catch {
      return 'ffmpeg';
    }
  })();

const proj = (width: number, height: number, fps = 30): Project => {
  const p = createProject();
  p.settings = { width, height, fps };
  return p;
};
const settings = (over: Partial<ExportSettings>): ExportSettings => ({ ...DEFAULT_EXPORT_SETTINGS, ...over });

describe('formatos da exportação', () => {
  it('o formato que combina com o projeto vem escolhido', () => {
    expect(presetFor(proj(1080, 1920))).toBe('vertical');
    expect(presetFor(proj(720, 1280))).toBe('vertical');
    expect(presetFor(proj(1920, 1080))).toBe('youtube');
    expect(presetFor(proj(1280, 720))).toBe('youtube');
    expect(presetFor(proj(3840, 2160))).toBe('youtube4k');
    expect(presetFor(proj(1080, 1080))).toBe('custom');
  });

  it('tamanho e fps de saída: formato pronto até 60 fps; personalizado par, com o do projeto quando vazio', () => {
    expect(outputFormat(proj(720, 1280, 29.97), settings({ preset: 'vertical' }))).toEqual({ width: 1080, height: 1920, fps: 29.97 });
    expect(outputFormat(proj(1080, 1920, 120), settings({ preset: 'vertical' }))).toEqual({ width: 1080, height: 1920, fps: 60 });
    expect(outputFormat(proj(1920, 1080, 25), settings({ preset: 'youtube4k' }))).toEqual({ width: 3840, height: 2160, fps: 25 });
    expect(outputFormat(proj(1000, 1001, 24), settings({ preset: 'custom', width: 0, height: 0, fps: 0 }))).toEqual({ width: 1000, height: 1002, fps: 24 });
    expect(outputFormat(proj(1080, 1080), settings({ preset: 'custom', width: 721, height: 9999, fps: 60 }))).toEqual({ width: 722, height: 7680, fps: 60 });
  });

  it('proporção diferente: o quadro inteiro no meio, com faixas pretas', () => {
    expect(fitTransform(1080, 1920, 1080, 1920)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(fitTransform(720, 1280, 1080, 1920)).toEqual({ scale: 1.5, x: 0, y: 0 });
    const t = fitTransform(1920, 1080, 1080, 1920);
    expect(t.scale).toBeCloseTo(0.5625);
    expect(t.x).toBe(0);
    expect(t.y).toBeCloseTo((1920 - 607.5) / 2);
    expect(aspectMismatch(1920, 1080, 1080, 1920)).toBe(true);
    expect(aspectMismatch(1280, 720, 1920, 1080)).toBe(false);
  });

  it('qualidade vira taxa de bits; tamanho e tempo estimados', () => {
    expect(videoBitrate(1920, 1080, 30, 'alta')).toBe(9_950_000);
    expect(videoBitrate(1080, 1920, 30, 'media')).toBe(6_220_000);
    expect(videoBitrate(1920, 1080, 30, 'leve')).toBe(3_110_000);
    // 60 fps: mais bits, mas não o dobro.
    const r60 = videoBitrate(1920, 1080, 60, 'alta') / videoBitrate(1920, 1080, 30, 'alta');
    expect(r60).toBeGreaterThan(1.5);
    expect(r60).toBeLessThan(1.8);
    // 10 s em 1080p30 Alta com som: (9,95 + 0,192) Mbps × 10 s ≈ 12,7 MB.
    expect(estimateBytes(10, 1920, 1080, 30, 'alta', true) / 1e6).toBeCloseTo(12.73, 1);
    expect(estimateBytes(10, 1920, 1080, 30, 'alta', false)).toBeLessThan(estimateBytes(10, 1920, 1080, 30, 'alta', true));
    // 300 quadros de 1080x1920 a 12 Mpx/s: ~52 s, mais a preparação.
    expect(estimateSeconds(300, 1080, 1920, 12, false)).toBeCloseTo(300 * 2.0736 / 12 + 2, 5);
    expect(estimateSeconds(300, 1080, 1920, 12, true)).toBeCloseTo(300 * 2.0736 / 12 + 4, 5);
    expect(blendSpeed(null, 20)).toBe(20);
    expect(blendSpeed(10, 20)).toBe(16);
    expect(blendSpeed(10, Number.NaN)).toBe(10);
  });

  it('textos curtos: tempo, tamanho, fps e nome de arquivo', () => {
    expect(fmtDuration(3)).toBe('~5 s');
    expect(fmtDuration(42)).toBe('~40 s');
    expect(fmtDuration(130)).toBe('~2 min');
    expect(fmtDuration(4200)).toBe('~1 h 10 min');
    expect(fmtSize(85_400_000)).toBe('85 MB');
    expect(fmtSize(4_250_000)).toBe('4,3 MB');
    expect(fmtSize(1_230_000_000)).toBe('1,2 GB');
    expect(fmtFps(30)).toBe('30');
    expect(fmtFps(30000 / 1001)).toBe('29,97');
    expect(fmtFps(24000 / 1001)).toBe('23,976');
    expect(safeFileName('Vídeo do dia.mp4')).toBe('Vídeo do dia');
    expect(safeFileName('a/b:c*?"<>|d. ')).toBe('a b c d');
    expect(safeFileName('   ')).toBe('Vídeo');
    expect(safeFileName('CON')).toBe('CON (vídeo)');
  });

  it('som: só vídeo com som, sem mudo e com a faixa visível', () => {
    const p = applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 4, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', in: 0, duration: 2 } },
    ]).project;
    expect(hasAudio(p)).toBe(true);
    expect(hasAudio(applyOps(p, [{ op: 'updateClip', clipId: 'v1', set: { muted: true } }]).project)).toBe(false);
    expect(hasAudio(applyOps(p, [{ op: 'updateTrack', trackId: 'trk_video', set: { hidden: true } }]).project)).toBe(false);
  });

  it('áreas seguras: legenda embaixo, título no topo e texto atrás dos botões', () => {
    const tt = SAFE_ZONES.tiktok;
    expect(coveredBy({ x0: 0.1, y0: 0.85, x1: 0.9, y1: 0.92 }, tt)).toBe('rodapé');
    expect(coveredBy({ x0: 0.2, y0: 0.02, x1: 0.8, y1: 0.06 }, tt)).toBe('topo');
    expect(coveredBy({ x0: 0.6, y0: 0.45, x1: 0.95, y1: 0.5 }, tt)).toBe('botões');
    expect(coveredBy({ x0: 0.2, y0: 0.45, x1: 0.8, y1: 0.55 }, tt)).toBe(null);
    // Reels cobre mais embaixo que o TikTok.
    expect(coveredBy({ x0: 0.2, y0: 0.66, x1: 0.8, y1: 0.7 }, tt)).toBe(null);
    expect(coveredBy({ x0: 0.2, y0: 0.66, x1: 0.8, y1: 0.7 }, SAFE_ZONES.reels)).toBe('rodapé');
  });

  it('mover para a área livre: logo acima da faixa de baixo ou logo abaixo da de cima', () => {
    const tt = SAFE_ZONES.tiktok;
    // Legenda na posição normal (base a 90%): sobe até a faixa de baixo do TikTok, com folga.
    const low = { x0: 0.1, y0: 0.86, x1: 0.9, y1: 0.9 };
    const up = safeShift(low, tt)!;
    expect(up).toBeLessThan(0);
    expect(low.y1 + up).toBeCloseTo(1 - tt.bottom - SAFE_MARGIN, 9);
    expect(coveredBy({ ...low, y0: low.y0 + up, y1: low.y1 + up }, tt)).toBe(null);
    // Título no topo desce.
    const high = { x0: 0.2, y0: 0.02, x1: 0.8, y1: 0.06 };
    const down = safeShift(high, tt)!;
    expect(down).toBeGreaterThan(0);
    expect(high.y0 + down).toBeCloseTo(tt.top + SAFE_MARGIN, 9);
    // Atrás dos botões, em lugar livre, ou alto demais para caber entre as faixas: nada a fazer pela altura.
    expect(safeShift({ x0: 0.6, y0: 0.45, x1: 0.95, y1: 0.5 }, tt)).toBe(null);
    expect(safeShift({ x0: 0.2, y0: 0.45, x1: 0.8, y1: 0.55 }, tt)).toBe(null);
    expect(safeShift({ x0: 0.1, y0: 0.05, x1: 0.9, y1: 0.95 }, tt)).toBe(null);
  });

  it('a legenda tem Posição Y (a partir do lugar normal dela) e o ajuste anda o texto com a animação junto', () => {
    expect(propsForKind('caption').map((d) => d.name)).toEqual(['y', 'opacity']);
    const p = applyOps(createProject(), [
      { op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'legenda', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'TÍTULO', start: 0, duration: 4 } },
      { op: 'animate', clipId: 't1', preset: 'slideUpIn', duration: 1 },
    ]).project;
    const cap = findClip(p, 'c1') as CaptionClip;
    const ttl = findClip(p, 't1') as TitleClip;
    // Legenda sem animação: um valor só.
    const capOps = shiftYOps(cap, -380.4);
    expect(capOps).toEqual([{ op: 'setProperty', clipId: 'c1', prop: 'y', value: -380 }]);
    // Título com a entrada animada: cada ponto anda o mesmo tanto (a animação continua igual).
    const before = ttl.props.y.keyframes.map((k) => k.v);
    expect(before.length).toBeGreaterThan(1);
    // Válidas: applyOps recusa (lança) qualquer op inválida.
    const q = applyOps(p, [...capOps, ...shiftYOps(ttl, 200)]).project;
    expect(evalClipProp(findClip(q, 'c1')!, 'y', 1)).toBe(-380);
    // Fica gravada no arquivo do projeto.
    expect(evalClipProp(findClip(parseProject(JSON.parse(JSON.stringify(q))), 'c1')!, 'y', 1)).toBe(-380);
    const after = (findClip(q, 't1') as TitleClip).props.y.keyframes;
    expect(after.map((k) => k.v)).toEqual(before.map((v) => v + 200));
    expect(after.map((k) => k.group)).toEqual(ttl.props.y.keyframes.map((k) => k.group));
    // Projeto antigo, sem Posição Y na legenda: vale 0 e o ajuste cria a propriedade.
    const old = structuredClone(cap);
    delete (old.props as Record<string, unknown>).y;
    expect(evalClipProp(old, 'y', 1)).toBe(0);
    expect(shiftYOps(old, -10)).toEqual([{ op: 'setProperty', clipId: 'c1', prop: 'y', value: -10 }]);
  });

  it('nome já usado: o formato entra no nome (sem formato, como no Windows)', () => {
    expect(candidateName('Vídeo do dia', 'YouTube', 1)).toBe('Vídeo do dia.mp4');
    expect(candidateName('Vídeo do dia', 'YouTube', 2)).toBe('Vídeo do dia (YouTube).mp4');
    expect(candidateName('Vídeo do dia', 'YouTube', 3)).toBe('Vídeo do dia (YouTube 2).mp4');
    expect(candidateName('Vídeo do dia', undefined, 2)).toBe('Vídeo do dia (2).mp4');
    expect(candidateName('Vídeo', '1080×1080', 2)).toBe('Vídeo (1080×1080).mp4');
    expect(candidateName('Vídeo', 'a/b:c', 2)).toBe('Vídeo (a b c).mp4');
  });
});

describe('argumentos do ffmpeg da tela Exportar', () => {
  const p = proj(720, 1280, 30);
  it('sem opções: o mesmo de antes (tamanho e fps do projeto, x264 CRF 18)', () => {
    const { args, script } = buildFfmpegArgs(p, '/o/x.part', '/o/x.filtro');
    expect(args.join(' ')).toContain('-s 720x1280 -r 30 -i pipe:0');
    expect(args.join(' ')).toContain('-c:v libx264 -preset veryfast -crf 18 -pix_fmt yuv420p');
    expect(script).toContain('format=yuv420p[vout]');
  });
  it('formato pronto: tamanho e fps da saída, taxa média com teto', () => {
    const { args } = buildFfmpegArgs(p, '/o/x.part', '/o/x.filtro', { width: 1080, height: 1920, fps: 30, videoBitrate: 9_950_000, audioBitrate: 128_000 });
    const a = args.join(' ');
    expect(a).toContain('-s 1080x1920 -r 30 -i pipe:0');
    expect(a).toContain('-c:v libx264 -preset veryfast -b:v 9950000 -maxrate 14925000 -bufsize 19900000 -pix_fmt yuv420p');
  });
  it('Quick Sync: h264_qsv recebendo NV12', () => {
    const { args, script } = buildFfmpegArgs(p, '/o/x.part', '/o/x.filtro', { encoder: 'qsv', videoBitrate: 6_000_000 });
    expect(args.join(' ')).toContain('-c:v h264_qsv -preset medium -profile:v high -b:v 6000000 -maxrate 9000000 -bufsize 12000000');
    expect(args).not.toContain('libx264');
    expect(script).toContain('format=nv12[vout]');
  });
  it('lê a medida do loudnorm (e ignora silêncio)', () => {
    const json = `[Parsed_loudnorm_3 @ 0x1]\n{\n\t"input_i" : "-27.61",\n\t"input_tp" : "-24.53",\n\t"input_lra" : "0.00",\n\t"input_thresh" : "-37.61",\n\t"output_i" : "-14.01",\n\t"output_tp" : "-10.93",\n\t"output_lra" : "0.00",\n\t"output_thresh" : "-24.01",\n\t"normalization_type" : "linear",\n\t"target_offset" : "0.01"\n}\n`;
    expect(parseLoudness(json)).toEqual({ input_i: -27.61, input_tp: -24.53, input_lra: 0, input_thresh: -37.61, target_offset: 0.01 });
    expect(parseLoudness(json.replace('"-27.61"', '"-inf"'))).toBe(null);
    expect(parseLoudness('nada aqui')).toBe(null);
    expect(loudnormApply({ input_i: -27.61, input_tp: -24.53, input_lra: 0, input_thresh: -37.61, target_offset: 0.01 })).toBe(
      'loudnorm=I=-14:TP=-1:LRA=20:measured_I=-27.61:measured_TP=-24.53:measured_LRA=0.00:measured_thresh=-37.61:offset=0.01:linear=true:print_format=none,aresample=48000',
    );
  });
});

describe('volume no padrão das redes (ffmpeg)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diretor-lufs-'));
  /** Volume integrado (LUFS) do arquivo, medido pelo ebur128 do ffmpeg. */
  const lufs = (file: string) => {
    const r = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-map', '0:a', '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    return Number(/Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+) LUFS/.exec(r)?.[1]);
  };

  it('mede o som da exportação e acerta para −14 LUFS', async () => {
    // Fala baixinha: seno a −30 dB, 3 s.
    const src = join(dir, 'baixo.mp4');
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3,volume=-30dB', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]);
    const p = applyOps(proj(64, 64), [
      { op: 'addMedia', media: { id: 'm1', path: src, name: 'baixo.mp4', duration: 3, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', in: 0, duration: 3 } },
    ]).project;
    const before = lufs(src);
    expect(before).toBeLessThan(-25);

    const scanScript = join(dir, 'scan.filtro');
    const scan = buildLoudnessScan(p, scanScript)!;
    writeFileSync(scanScript, scan.script);
    const measured = parseLoudness(spawnSync(FFMPEG, scan.args, { encoding: 'utf8' }).stderr);
    expect(measured).not.toBe(null);
    expect(measured!.input_i).toBeCloseTo(before, 0);

    const out = join(dir, 'normal.mp4');
    const { args, script } = buildFfmpegArgs(p, out, `${out}.filtro`, { loudness: measured, videoBitrate: 300_000 });
    writeFileSync(`${out}.filtro`, script);
    const proc = spawn(FFMPEG, args);
    let err = '';
    proc.stderr.on('data', (d) => (err += d));
    const frame = Buffer.alloc(64 * 64 * 4, 90);
    for (let i = 0; i < frameCount(p); i++) if (!proc.stdin.write(frame)) await new Promise((r) => proc.stdin.once('drain', r));
    proc.stdin.end();
    expect(await new Promise((r) => proc.on('close', r))).toBe(0);
    expect(err).toBe('');
    expect(Math.abs(lufs(out) - LOUDNESS_TARGET.I)).toBeLessThan(1);
    // A duração e a taxa de amostragem continuam as da exportação.
    const info = spawnSync(FFMPEG, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr;
    expect(parseFfmpegProbe(info)!.duration).toBeCloseTo(3, 1);
    expect(info).toMatch(/Audio: aac[^\n]*48000 Hz/);
  }, 60_000);

  it('projeto sem som: nada a medir', () => {
    expect(buildLoudnessScan(proj(64, 64), '/o/x.filtro')).toBe(null);
  });
});
