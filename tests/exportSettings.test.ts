// Tela Exportar: formatos, qualidade, estimativas, áreas seguras e os argumentos do ffmpeg (tamanho, Quick Sync, volume).
import { exportWithAudio, mixFile, scanLoudness } from './audioHelpers';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  audioOnlyArgs,
  BIG_BOOST_DB,
  buildFfmpegArgs,
  COMFORT_LUFS,
  COMFORT_MAX_BOOST_DB,
  fitLimiter,
  frameCount,
  limiterScanArgs,
  LOUD_LUFS,
  LOUD_MAX_EXTRA_DB,
  LOUD_PEAK_DB,
  type LoudnessMeasure,
  loudnessScanArgs,
  LOUDNESS_TARGET,
  loudnessToApply,
  loudnessVerdict,
  loudnormApply,
  parseLoudness,
  parseFfmpegProbe,
  safeTarget,
  volumeChangeDb,
  volumeTarget,
  volumeWarning,
} from '../src/core/export';
import { compileAudioPlan } from '../src/core/audio/plan';
import { audioSources, exportAudioFrames } from '../src/core/export';
import { mixToFfmpeg } from '../src/main/audioMix';
import { sourceFiles } from './audioHelpers';
import {
  aspectMismatch,
  blendSpeed,
  candidateName,
  coveredBy,
  DEFAULT_EXPORT_SETTINGS,
  framePlace,
  estimateAudioBytes,
  estimateAudioSeconds,
  estimateBytes,
  estimateSeconds,
  type ExportSettings,
  fileExtension,
  fitTransform,
  fmtDuration,
  fmtFps,
  fmtSize,
  hasAudio,
  draftFormat,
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

  it('4:3 escolhido: sai no tamanho do Reels, com o quadro em cima (fora das abas) ou no meio', () => {
    const p = proj(1440, 1080, 60);
    // Um vídeo 4:3 qualquer, sem o formato escolhido, continua saindo como é.
    expect(presetFor({ ...p, formatChosen: undefined })).toBe('custom');
    const q = { ...p, formatChosen: true };
    expect(presetFor(q)).toBe('vertical');
    const out = outputFormat(q, settings({ preset: 'vertical' }));
    expect(out).toEqual({ width: 1080, height: 1920, fps: 60 });
    const top = fitTransform(1440, 1080, 1080, 1920, framePlace(q, settings({}), out));
    expect(top).toEqual({ scale: 0.75, x: 0, y: 198 });
    // Inteiro na metade de cima da tela, e um pouco mais.
    expect((top.y + 1080 * top.scale) / 1920).toBeLessThan(0.53);
    expect(fitTransform(1440, 1080, 1080, 1920, framePlace(q, settings({ place: 'middle' }), out)).y).toBe(555);
    // Projeto deitado comum continua no meio.
    expect(framePlace(proj(1920, 1080), settings({}), out)).toBe('middle');
  });

  it('rascunho rápido: lado menor em 720 (nunca aumenta), e metade dos quadros por segundo acima de 30', () => {
    expect(draftFormat({ width: 1080, height: 1920, fps: 60 })).toEqual({ width: 720, height: 1280, fps: 30 });
    expect(draftFormat({ width: 1920, height: 1080, fps: 30 })).toEqual({ width: 1280, height: 720, fps: 30 });
    expect(draftFormat({ width: 3840, height: 2160, fps: 50 })).toEqual({ width: 1280, height: 720, fps: 25 });
    expect(draftFormat({ width: 640, height: 360, fps: 24 })).toEqual({ width: 640, height: 360, fps: 24 });
    expect(outputFormat(proj(1920, 1080, 60), settings({ preset: 'youtube', draft: true }))).toEqual({ width: 1280, height: 720, fps: 30 });
    expect(outputFormat(proj(1080, 1920, 60), settings({ preset: 'vertical', draft: true }))).toEqual({ width: 720, height: 1280, fps: 30 });
    expect(outputFormat(proj(1080, 1920, 60), settings({ preset: 'vertical' }))).toEqual({ width: 1080, height: 1920, fps: 60 });
  });

  it('tamanho e fps de saída: sempre o fps do projeto (até 60) em todo formato; personalizado par, com o do projeto quando vazio', () => {
    expect(outputFormat(proj(720, 1280, 29.97), settings({ preset: 'vertical' }))).toEqual({ width: 1080, height: 1920, fps: 29.97 });
    expect(outputFormat(proj(1080, 1920, 120), settings({ preset: 'vertical' }))).toEqual({ width: 1080, height: 1920, fps: 60 });
    expect(outputFormat(proj(1920, 1080, 25), settings({ preset: 'youtube4k' }))).toEqual({ width: 3840, height: 2160, fps: 25 });
    expect(outputFormat(proj(1000, 1001, 24), settings({ preset: 'custom', width: 0, height: 0 }))).toEqual({ width: 1000, height: 1002, fps: 24 });
    expect(outputFormat(proj(1080, 1080, 60), settings({ preset: 'custom', width: 721, height: 9999 }))).toEqual({ width: 722, height: 7680, fps: 60 });
    // Nenhum formato sai em outro fps: o 60 do projeto vale para todos, e o 120 de um projeto antigo vira 60 em todos.
    for (const preset of ['vertical', 'youtube', 'youtube4k', 'custom'] as const) {
      expect(outputFormat(proj(1080, 1920, 60), settings({ preset })).fps).toBe(60);
      expect(outputFormat(proj(1080, 1920, 120), settings({ preset })).fps).toBe(60);
    }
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
    expect(safeFileName('Trilha.MP3')).toBe('Trilha');
    expect(safeFileName('Voz.wav')).toBe('Voz');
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
    // O nome da conta do Reels fica mais baixo que o do TikTok.
    expect(coveredBy({ x0: 0.2, y0: 0.82, x1: 0.8, y1: 0.845 }, tt)).toBe('rodapé');
    expect(coveredBy({ x0: 0.2, y0: 0.82, x1: 0.8, y1: 0.845 }, SAFE_ZONES.reels)).toBe(null);
    // A faixa de baixo é a do post comum, não a do anúncio: dois terços da altura ficam livres em todas.
    for (const z of Object.values(SAFE_ZONES)) expect(coveredBy({ x0: 0.2, y0: 0.66, x1: 0.8, y1: 0.7 }, z)).toBe(null);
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
    // A legenda do vídeo em pé vai para o lugar dela (um pouco abaixo do meio), não para logo acima do nome da conta.
    expect(low.y1 + safeShift(low, tt, 0.65)!).toBeCloseTo(0.65, 9);
    // Um lugar que não tira da faixa não vale: fica logo acima dela.
    expect(low.y1 + safeShift(low, tt, 0.95)!).toBeCloseTo(1 - tt.bottom - SAFE_MARGIN, 9);
  });

  it('a legenda tem Posição Y (a partir do lugar normal dela) e o ajuste anda o texto com a animação junto', () => {
    expect(propsForKind('caption').filter((d) => d.group !== 'look').map((d) => d.name)).toEqual(['y', 'scale', 'opacity']);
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
    // Só o vídeo: "sem som" no nome; Só o áudio: a extensão do som, numerado como no Windows.
    expect(candidateName('Vídeo do dia', 'TikTok sem som', 2)).toBe('Vídeo do dia (TikTok sem som).mp4');
    expect(candidateName('Vídeo do dia', undefined, 1, 'mp3')).toBe('Vídeo do dia.mp3');
    expect(candidateName('Vídeo do dia', undefined, 3, 'wav')).toBe('Vídeo do dia (3).wav');
    // Extensão estranha não passa.
    expect(candidateName('x', undefined, 1, 'exe')).toBe('x.mp4');
    expect(candidateName('Vídeo', '1080×1080', 2)).toBe('Vídeo (1080×1080).mp4');
    expect(candidateName('Vídeo', 'a/b:c', 2)).toBe('Vídeo (a b c).mp4');
  });
});

describe('o que exportar: vídeo e áudio, só o vídeo ou só o áudio', () => {
  it('começa em Vídeo e áudio, com o volume Alto', () => {
    expect(DEFAULT_EXPORT_SETTINGS.content).toBe('both');
    expect(DEFAULT_EXPORT_SETTINGS.audioFormat).toBe('mp3');
    expect(DEFAULT_EXPORT_SETTINGS.volume).toBe('alto');
  });
  it('extensão do arquivo', () => {
    expect(fileExtension('both', 'mp3')).toBe('mp4');
    expect(fileExtension('video', 'wav')).toBe('mp4');
    expect(fileExtension('audio', 'mp3')).toBe('mp3');
    expect(fileExtension('audio', 'wav')).toBe('wav');
  });
  it('tamanho e tempo do Só o áudio', () => {
    // 60 s de MP3 Alta (320 kbps): 2,4 MB.
    expect(estimateAudioBytes(60, 'mp3', 'alta') / 1e6).toBeCloseTo(2.4, 1);
    expect(estimateAudioBytes(60, 'mp3', 'leve')).toBeLessThan(estimateAudioBytes(60, 'mp3', 'media'));
    // WAV 48 kHz 16 bits estéreo: 192 kB por segundo, a qualidade não muda nada.
    expect(estimateAudioBytes(10, 'wav', 'alta')).toBe(44 + 1_920_000);
    expect(estimateAudioBytes(10, 'wav', 'leve')).toBe(estimateAudioBytes(10, 'wav', 'alta'));
    // Bem mais rápido que o vídeo; medir o volume é uma passada a mais.
    expect(estimateAudioSeconds(60, false)).toBe(2);
    expect(estimateAudioSeconds(60, true)).toBe(4);
  });
  it('ffmpeg do Só o áudio: MP3 na taxa pedida ou WAV 16 bits, com o volume quando há medida', () => {
    const mp3 = audioOnlyArgs('/o/x.part', 'mp3', 320_000, null).join(' ');
    expect(mp3).toContain('-c:a libmp3lame -b:a 320k -ar 48000 -f mp3 /o/x.part');
    expect(mp3).not.toContain('loudnorm');
    const m: LoudnessMeasure = { input_i: -10, input_tp: -0.5, input_lra: 3, input_thresh: -20, target_offset: 0, target: COMFORT_LUFS };
    const wav = audioOnlyArgs('/o/y.part', 'wav', 320_000, m).join(' ');
    expect(wav).toContain('-af loudnorm=I=-16:TP=-1:LRA=20:measured_I=-10.00');
    expect(wav).toContain('-c:a pcm_s16le -ar 48000 -f wav /o/y.part');
  });
});

describe('volume ao exportar: Original, Confortável (−16, sobe no máximo 10 dB) e Redes', () => {
  const measure = (input_i: number): LoudnessMeasure => ({ input_i, input_tp: input_i + 12, input_lra: 4, input_thresh: input_i - 10, target_offset: 0 });
  it('alvo de cada um', () => {
    expect(volumeTarget('original')).toBe(null);
    expect(volumeTarget('confortavel')).toBe(-16);
    expect(COMFORT_MAX_BOOST_DB).toBe(10);
    expect(volumeTarget('redes')).toBe(LOUDNESS_TARGET.I);
  });
  it('Confortável: som alto abaixa até −16, som baixo sobe até −16, mas no máximo 10 dB (o chiado não sobe muito)', () => {
    expect(loudnessToApply('confortavel', measure(-10))).toMatchObject({ input_i: -10, target: -16 });
    expect(volumeChangeDb('confortavel', measure(-10))).toBe(-6);
    // O que saía a −23 (o Confortável de antes) agora sobe 7 dB.
    expect(loudnessToApply('confortavel', measure(-23))).toMatchObject({ target: -16 });
    expect(volumeChangeDb('confortavel', measure(-23))).toBe(7);
    expect(loudnessToApply('confortavel', measure(-26))).toMatchObject({ target: -16 });
    // O caso do chiado: −34 LUFS. Sobe só 10 dB (vai a −24), não os 18 até o alvo, e não avisa.
    expect(loudnessToApply('confortavel', measure(-34))).toMatchObject({ input_i: -34, target: -24 });
    expect(volumeChangeDb('confortavel', measure(-34))).toBe(10);
    expect(volumeWarning('confortavel', measure(-34))).toBeUndefined();
    // Muito baixo (−60): o alvo −50 fica no intervalo do loudnorm (não vira −14).
    expect(loudnessToApply('confortavel', measure(-60))).toMatchObject({ target: -50 });
    expect(loudnormApply(loudnessToApply('confortavel', measure(-60.004))!)).toContain('loudnorm=I=-50:');
    expect(safeTarget(-71)).toBe(LOUDNESS_TARGET.I);
  });
  it('Redes sobe ou abaixa até −14; subir muito avisa que o chiado sobe junto', () => {
    expect(loudnessToApply('redes', measure(-34))).toMatchObject({ target: -14 });
    expect(volumeChangeDb('redes', measure(-34))).toBe(20);
    expect(volumeWarning('redes', measure(-34))).toMatch(/subiu 20 dB.*chiado.*Confortável/);
    expect(volumeWarning('redes', measure(-34), true)).toMatch(/Se o áudio ficou alto/);
    expect(volumeWarning('redes', measure(-14 - BIG_BOOST_DB + 1))).toBeUndefined();
    expect(volumeWarning('redes', measure(-8))).toBeUndefined();
  });
  it('Original e sem medida: nada muda', () => {
    expect(loudnessToApply('original', measure(-10))).toBe(null);
    expect(loudnessToApply('redes', null)).toBe(null);
    expect(volumeChangeDb('original', measure(-40))).toBe(0);
  });
  it('a medida guarda o alvo, e o loudnorm aplica o alvo dela', () => {
    const json = `{\n"input_i" : "-20.00",\n"input_tp" : "-8.00",\n"input_lra" : "3.00",\n"input_thresh" : "-30.00",\n"target_offset" : "0.10"\n}`;
    expect(parseLoudness(json, -23)?.target).toBe(-23);
    expect(parseLoudness(json)?.target).toBeUndefined();
    expect(loudnessScanArgs(-23).join(' ')).toContain('loudnorm=I=-23:TP=-1:LRA=20:print_format=json');
    expect(loudnessScanArgs().join(' ')).toContain('loudnorm=I=-14:');
    // Alvo fora do intervalo vira o das redes.
    expect(loudnessScanArgs(+3).join(' ')).toContain('loudnorm=I=-14:');
  });
  it('o que o medidor da tela Áudio diz', () => {
    expect(loudnessVerdict(-10, 'confortavel')).toBe('6 dB acima do confortável: abaixa ao exportar');
    expect(loudnessVerdict(-16.5, 'confortavel')).toBe('no volume confortável');
    expect(loudnessVerdict(-23, 'confortavel')).toBe('7 dB abaixo do confortável: sobe ao exportar');
    expect(loudnessVerdict(-34, 'confortavel')).toBe('18 dB abaixo do confortável: sobe 10 dB (o máximo)');
    expect(loudnessVerdict(-14.4, 'redes')).toBe('no volume das redes');
    expect(loudnessVerdict(-20, 'redes')).toBe('6 dB abaixo das redes');
    expect(loudnessVerdict(-14, 'alto')).toBe('5 dB abaixo do alto: sobe ao exportar');
    expect(loudnessVerdict(-9.4, 'alto')).toBe('no volume alto');
    expect(loudnessVerdict(-20, 'original')).toBe('sai como está');
    expect(loudnessVerdict(null, 'redes')).toBe('');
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

    const measured = parseLoudness(await scanLoudness(p, loudnessScanArgs()));
    expect(measured).not.toBe(null);
    expect(measured!.input_i).toBeCloseTo(before, 0);

    const out = join(dir, 'normal.mp4');
    const r = await exportWithAudio(p, out, Buffer.alloc(64 * 64 * 4, 90), { loudness: measured, videoBitrate: 300_000 });
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(Math.abs(lufs(out) - LOUDNESS_TARGET.I)).toBeLessThan(1);
    // A duração e a taxa de amostragem continuam as da exportação.
    const info = spawnSync(FFMPEG, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr;
    expect(parseFfmpegProbe(info)!.duration).toBeCloseTo(3, 1);
    expect(info).toMatch(/Audio: aac[^\n]*48000 Hz/);
  }, 60_000);

  it('Confortável de verdade: som muito baixo sobe 10 dB (não até −16)', async () => {
    // Fala com chiado bem baixinha: seno a −30 dB, 3 s (perto de −50 LUFS).
    const src = join(dir, 'muito-baixo.mp4');
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3,volume=-30dB', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]);
    const p = applyOps(proj(64, 64), [
      { op: 'addMedia', media: { id: 'm1', path: src, name: 'muito-baixo.mp4', duration: 3, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', in: 0, duration: 3 } },
    ]).project;
    const scan = parseLoudness(await scanLoudness(p, loudnessScanArgs(COMFORT_LUFS)), COMFORT_LUFS);
    expect(scan!.input_i).toBeLessThan(COMFORT_LUFS - COMFORT_MAX_BOOST_DB - 5);
    const apply = loudnessToApply('confortavel', scan);
    const out = join(dir, 'confortavel-baixo.mp4');
    const r = await exportWithAudio(p, out, Buffer.alloc(64 * 64 * 4, 90), { loudness: apply, videoBitrate: 300_000 });
    expect(r.code).toBe(0);
    expect(Math.abs(lufs(out) - (scan!.input_i + COMFORT_MAX_BOOST_DB))).toBeLessThan(1);
  }, 60_000);

  it('Só o áudio de verdade: MP3 e WAV sem imagem; o Confortável abaixa o som alto para −16 LUFS', async () => {
    // Som alto: o seno padrão (−18 dB) mais 12 dB, 3 s (bem acima de −16 LUFS).
    const src = join(dir, 'alto.mp4');
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3,volume=12dB', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]);
    const p = applyOps(proj(64, 64), [
      { op: 'addMedia', media: { id: 'm1', path: src, name: 'alto.mp4', duration: 3, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', in: 0, duration: 3 } },
    ]).project;
    expect(lufs(src)).toBeGreaterThan(-12);
    const measured = loudnessToApply('confortavel', parseLoudness(await scanLoudness(p, loudnessScanArgs(COMFORT_LUFS)), COMFORT_LUFS));
    expect(measured?.target).toBe(COMFORT_LUFS);
    const files = await sourceFiles(p);
    const span = exportAudioFrames(p, p.settings.fps);
    expect(audioSources(p).length).toBe(1);
    for (const [format, out] of [['mp3', join(dir, 'som.mp3')], ['wav', join(dir, 'som.wav')]] as const) {
      const r = await mixToFfmpeg(FFMPEG, compileAudioPlan(p), files, span.frame0, span.frames, audioOnlyArgs(out, format, 320_000, measured)).done;
      expect(r.code).toBe(0);
      const info = spawnSync(FFMPEG, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr;
      expect(info).not.toMatch(/Video:/);
      expect(info).toMatch(format === 'mp3' ? /Audio: mp3[^\n]*48000 Hz, stereo[^\n]*320 kb\/s/ : /Audio: pcm_s16le[^\n]*48000 Hz, (stereo|2 channels)/);
      expect(parseFfmpegProbe(info)!.duration).toBeCloseTo(3, 1);
      expect(Math.abs(lufs(out) - COMFORT_LUFS)).toBeLessThan(1);
    }
  }, 60_000);

  /** Som com batidas bem acima do resto (pico alto, volume médio baixo): um ganho só não chega ao alvo. */
  const spiky = (name: string, amp: number) => {
    const src = join(dir, name);
    const tone = `${0.05 * amp}*sin(2*PI*330*t)*(1+0.5*sin(2*PI*3*t))+${0.4 * amp}*sin(2*PI*110*t)*exp(-14*mod(t,0.5))`;
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=6', '-f', 'lavfi', '-i', `aevalsrc='${tone}':d=6:s=48000`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-ac', '2', src]);
    return applyOps(proj(64, 64), [
      { op: 'addMedia', media: { id: 'm1', path: src, name, duration: 6, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', in: 0, duration: 6 } },
    ]).project;
  };
  const truePeak = (file: string) =>
    Number(/Peak:\s*(-?[\d.]+) dBFS/.exec(spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-map', '0:a', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'], { encoding: 'utf8' }).stderr)?.[1]);

  it('Alto de verdade: chega a −9 LUFS com os picos segurados', async () => {
    const p = spiky('batidas.mp4', 1);
    const first = parseLoudness(await scanLoudness(p, loudnessScanArgs(LOUD_LUFS)), LOUD_LUFS)!;
    // Só com o ganho, os picos passariam do máximo.
    expect(first.input_tp + LOUD_LUFS - first.input_i).toBeGreaterThan(1);
    const m = await fitLimiter(first, LOUD_LUFS, async (g) => parseLoudness(await scanLoudness(p, limiterScanArgs(g))));
    const out = join(dir, 'alto-final.mp4');
    const r = await exportWithAudio(p, out, Buffer.alloc(64 * 64 * 4, 90), { loudness: loudnessToApply('alto', m), videoBitrate: 300_000 });
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(Math.abs(lufs(out) - LOUD_LUFS)).toBeLessThan(1);
    expect(truePeak(out)).toBeLessThan(0);
  }, 60_000);

  it('volume dos clipes no máximo: a soma passa de 0 dB e o arquivo do som guarda o pico inteiro', async () => {
    const p = applyOps(spiky('estoura.mp4', 1.6), [{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: 12 }]).project;
    const file = join(dir, 'estoura.som');
    await mixFile(p, file, undefined, undefined, true);
    expect(truePeak(file)).toBeGreaterThan(3);
  }, 60_000);

  it('Alto: som que cabe no teto não mede de novo, e o ganho extra tem limite', async () => {
    const m: LoudnessMeasure = { input_i: -20, input_tp: -15, input_lra: 1, input_thresh: -30, target_offset: 0 };
    let scans = 0;
    const same = async () => (scans++, { ...m, input_i: -14 });
    expect(await fitLimiter(m, LOUD_LUFS, same)).toMatchObject({ limitGain: 11, target: LOUD_LUFS });
    expect(scans).toBe(0);
    expect((await fitLimiter({ ...m, input_tp: 0 }, LOUD_LUFS, same)).limitGain).toBe(11 + LOUD_MAX_EXTRA_DB);
    expect(LOUD_PEAK_DB).toBeLessThanOrEqual(-2.5); // o AAC passou de 0 dBTP com −1,5
  });

  it('projeto sem som: nada a medir', () => {
    expect(hasAudio(proj(64, 64))).toBe(false);
  });
});
