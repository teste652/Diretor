// Faixa Música: o clipe de som, o corte que não pica a música e a música abaixando na fala.
import { describe, expect, it } from 'vitest';
import { mixInto, type PcmReader } from '../src/core/audio/mix';
import { compileAudioPlan, duckDbAt, DUCK_ATTACK, duckPaths, speechOnTimeline, type SpeechMap } from '../src/core/audio/plan';
import { parseFfmpegProbe } from '../src/core/export';
import { projectRange } from '../src/core/exportRange';
import { type Clip, createProject, parseProject, type Project } from '../src/core/model';
import { type Op, applyOps, validateOp } from '../src/core/operations';
import { deleteOps } from '../src/renderer/timelineLogic';

const SR = 48000;
/** Voz e música de mentira: valor constante por arquivo (a voz 0, para medir só a música). */
const flat: PcmReader = (path, frame, n) => {
  const out = new Int16Array(n * 2);
  const v = path.startsWith('/m') ? 10000 : 0;
  for (let i = 0; i < n * 2; i++) out[i] = frame + (i >> 1) < 0 ? 0 : v;
  return out;
};

function project(ops: Op[] = []): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'v', path: '/v.mp4', name: 'v', duration: 20, width: 64, height: 64, hasAudio: true } },
    { op: 'addMedia', media: { id: 'mu', path: '/musica.mp3', name: 'música', duration: 60, width: 0, height: 0, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'v', start: 0, duration: 10, in: 0 } },
    { op: 'addClip', clip: { kind: 'audio', id: 'a1', mediaId: 'mu', start: 0, duration: 10, in: 5 } },
    ...ops,
  ]).project;
}
/** Fala de 2 a 4 s do vídeo. */
const speech: SpeechMap = new Map([['/v.mp4', [[2, 4]]]]);
const level = (p: Project, t: number, sp?: SpeechMap) => mixInto(compileAudioPlan(p, sp), Math.round(t * SR), 1, flat, true)[0][0];

describe('faixa Música', () => {
  it('projeto antigo ganha a faixa Música; clipe de áudio e ducking sobrevivem a salvar e abrir', () => {
    const old = createProject();
    old.tracks = old.tracks.filter((t) => t.kind !== 'audio');
    expect(parseProject(JSON.parse(JSON.stringify(old))).tracks.some((t) => t.kind === 'audio')).toBe(true);
    const p = project([{ op: 'setAudio', set: { duck: { depthDb: -18 } } }]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    const a = back.clips.find((c) => c.id === 'a1')!;
    expect(a.kind).toBe('audio');
    expect(a.trackId).toBe('trk_music');
    expect(back.audio.duck).toEqual({ on: true, depthDb: -18 });
  });

  it('mídia só de som vai como audio, não como vídeo; música não aceita animação pronta', () => {
    const p = project();
    expect(validateOp(p, { op: 'addClip', clip: { kind: 'video', mediaId: 'mu' } })[0].message).toMatch(/só tem som/);
    expect(validateOp(p, { op: 'animate', clipId: 'a1', preset: 'fadeIn' }).length).toBe(1);
    expect(validateOp(p, { op: 'setAudio', set: { duck: { depthDb: -40 } } }).length).toBe(1);
  });

  it('apagar um trecho do vídeo não mexe na música: ela fica inteira e no lugar', () => {
    const p = applyOps(project(), [{ op: 'removeRanges', ranges: [[3, 5]] }]).project;
    const music = p.clips.filter((c) => c.kind === 'audio');
    expect(music.length).toBe(1);
    expect(music[0]).toMatchObject({ start: 0, duration: 10, in: 5 });
    expect(p.clips.filter((c) => c.kind === 'video').map((c) => [c.start, c.duration])).toEqual([
      [0, 3],
      [3, 5],
    ]);
  });

  it('cortar respirações (shortenMusic) encurta a música no fim sem picá-la (o som continua do mesmo ponto)', () => {
    const p = applyOps(project(), [{ op: 'removeRanges', ranges: [[3, 5]], shortenMusic: true }]).project;
    const music = p.clips.filter((c) => c.kind === 'audio');
    expect(music.length).toBe(1);
    expect(music[0]).toMatchObject({ start: 0, duration: 8, in: 5 });
    expect(validateOp(project(), { op: 'removeRanges', ranges: [[3, 5]], shortenMusic: 'sim' as unknown as boolean })[0].message).toMatch(/shortenMusic/);
  });

  it('a fala do vídeo vira trechos na linha do tempo (com o in e o lugar do pedaço)', () => {
    const p = applyOps(project(), [{ op: 'updateClip', clipId: 'v1', set: { start: 1, in: 1, duration: 9 } }]).project;
    expect(speechOnTimeline(p, speech)).toEqual([[2 * SR, 4 * SR]]);
    expect(duckPaths(p)).toEqual(['/v.mp4']);
    expect(duckPaths(applyOps(p, [{ op: 'setAudio', set: { duck: { on: false } } }]).project)).toEqual([]);
  });

  it('a música abaixa na fala, começa a descer antes e volta depois', () => {
    const p = project();
    const full = level(p, 1);
    expect(level(p, 3, speech) / full).toBeCloseTo(10 ** (-12 / 20), 3);
    expect(level(p, 1, speech)).toBeCloseTo(full, 6);
    expect(level(p, 8, speech)).toBeCloseTo(full, 6);
    // Na metade da descida (antes da fala), metade dos dB.
    const env = compileAudioPlan(p, speech).segments.find((s) => s.duck)!.duck!;
    expect(duckDbAt(env, Math.round((2 - DUCK_ATTACK / 2) * SR))).toBeCloseTo(-6, 1);
    // A voz não abaixa.
    expect(compileAudioPlan(p, speech).segments.find((s) => s.path === '/v.mp4')!.duck).toBeNull();
  });

  it('mixar em pedaços dá o mesmo que de uma vez com a música abaixando', () => {
    const plan = compileAudioPlan(project(), speech);
    const all = mixInto(plan, SR, 4 * SR, flat)[0];
    const parts: number[] = [];
    for (let f = SR; f < 5 * SR; f += 4800) parts.push(...mixInto(plan, f, 4800, flat)[0]);
    expect(Float32Array.from(parts)).toEqual(all);
  });

  it('emenda só vale na mesma faixa: a música que começa onde a voz acaba não cruza com ela', () => {
    const p = applyOps(project(), [{ op: 'updateClip', clipId: 'a1', set: { start: 10 } }]).project;
    const plan = compileAudioPlan(p);
    expect(plan.segments.every((s) => !s.edgeIn.cross && !s.edgeOut.cross)).toBe(true);
  });

  it('lê mp3 só de som (com capa) como música', () => {
    const mp3 = `Input #0, mp3, from 'a.mp3':
  Duration: 00:03:05.12, start: 0.025057, bitrate: 192 kb/s
  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 192 kb/s
  Stream #0:1: Video: mjpeg (Baseline), yuvj420p(pc, bt470bg/unknown/unknown), 500x500 [SAR 1:1 DAR 1:1], 90k tbr, 90k tbn (attached pic)`;
    expect(parseFfmpegProbe(mp3)).toEqual({ duration: 185.12, width: 0, height: 0, hasAudio: true });
  });
});

describe('cortar o vídeo não mexe na música (vídeo casado com as batidas)', () => {
  /** Vídeo de 0 a 10 cortado na batida (4 e 6), música picada nas mesmas batidas e outra música depois do vídeo. */
  function beats(): Project {
    return applyOps(project(), [
      { op: 'addMedia', media: { id: 'v2', path: '/v2.mp4', name: 'v2', duration: 20, width: 64, height: 64, hasAudio: true } },
      { op: 'splitClip', clipId: 'v1', at: 4, newId: 'v1b' },
      { op: 'splitClip', clipId: 'v1b', at: 6, newId: 'v1c' },
      { op: 'splitClip', clipId: 'a1', at: 4, newId: 'a1b' },
      { op: 'splitClip', clipId: 'a1b', at: 6, newId: 'a1c' },
      { op: 'addClip', clip: { kind: 'video', id: 'v3', mediaId: 'v2', start: 10, duration: 5, in: 0 } },
      { op: 'addClip', clip: { kind: 'audio', id: 'a2', mediaId: 'mu', start: 10, duration: 5, in: 30 } },
    ]).project;
  }
  const music = (p: Project) =>
    p.clips
      .filter((c): c is Extract<Clip, { kind: 'audio' }> => c.kind === 'audio')
      .map((c) => [c.id, c.start, c.duration, c.in])
      .sort((a, b) => Number(a[1]) - Number(b[1]));

  it('Delete num pedaço do vídeo: o buraco fecha e a música (picada ou não) fica igual', () => {
    const p0 = beats();
    const p = applyOps(p0, deleteOps(p0, ['v1b'])).project;
    expect(music(p)).toEqual(music(p0));
    expect(p.clips.find((c) => c.id === 'v1c')).toMatchObject({ start: 4, duration: 4 });
    expect(p.clips.find((c) => c.id === 'v3')!.start).toBe(8);
  });

  it('com a faixa Música travada, apagar um pedaço do vídeo funciona (ela nem seria tocada)', () => {
    const p0 = applyOps(beats(), [{ op: 'updateTrack', trackId: 'trk_music', set: { locked: true } }]).project;
    expect(validateOp(p0, { op: 'removeRanges', ranges: [[4, 6]] })).toEqual([]);
    expect(music(applyOps(p0, [{ op: 'removeRanges', ranges: [[4, 6]] }]).project)).toEqual(music(p0));
  });

  it('aparar, congelar o quadro e mudar a velocidade do vídeo também não empurram a música', () => {
    const p0 = beats();
    const ops: Op[][] = [
      [{ op: 'trimClip', clipId: 'v1c', edge: 'end', delta: -2 }],
      [{ op: 'trimClip', clipId: 'v1c', edge: 'end', delta: 2 }],
      [{ op: 'freezeFrame', clipId: 'v1', at: 2, duration: 3 }],
      [{ op: 'updateClip', clipId: 'v1c', set: { speed: 2 } }],
    ];
    for (const o of ops) {
      const p = applyOps(p0, o).project;
      expect(music(p)).toEqual(music(p0));
      // O vídeo de depois anda (o ripple do vídeo continua valendo).
      expect(p.clips.find((c) => c.id === 'v3')!.start).not.toBe(10);
    }
  });

  it('exportar só um trecho leva a música daquele trecho (e não a do começo dela)', () => {
    const p = projectRange(project(), 2, 5);
    const a = p.clips.find((c) => c.kind === 'audio')!;
    expect(a).toMatchObject({ start: 0, duration: 3, in: 7 });
  });
});
