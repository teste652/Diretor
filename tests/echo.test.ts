// Eco numa frase (src/core/audio/echo.ts): o pedaço escolhido se repete por baixo do que vem depois.
import { mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { echoEnd, echoTone, normalizeEcho, type PhraseEcho } from '../src/core/audio/echo';
import { mixInto, type PcmReader } from '../src/core/audio/mix';
import { compileAudioPlan } from '../src/core/audio/plan';
import { createProject, parseProject, type Project, type VideoClip } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { FFMPEG, mixFile } from './audioHelpers';

const SR = 48000;
/** Som de mentira: 1000 no segundo 1 do arquivo (a frase) e 0 no resto. */
const phrase: PcmReader = (_p, frame, n) => Int16Array.from({ length: n * 2 }, (_, i) => (Math.floor((frame + (i >> 1)) / SR) === 1 ? 1000 : 0));
const LIN = (db: number) => Math.pow(10, db / 20);
const project = (ops: Op[] = [], path = '/a.mp4'): Project =>
  applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm1', path, name: 'a', duration: 20, width: 64, height: 64, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 6, in: 0 } },
    ...ops,
  ]).project;
const echo = (set: object | null, clipId = 'v1'): Op => ({ op: 'updateClip', clipId, set: { echo: set as never } });
const get = (p: Project, id = 'v1') => p.clips.find((c) => c.id === id) as VideoClip;
const level = (p: Project, t: number) => mixInto(compileAudioPlan(p), Math.round(t * SR), 1, phrase, true)[0][0] / (1000 / 32768);

describe('eco numa frase', () => {
  it('só a frase se repete, com o intervalo e as quedas pedidas; o resto da fala não', () => {
    const p = project([echo({ from: 1, to: 1.25, gap: 0.3, times: 3, volume: -11, drop: 5, muffle: 0 })]);
    const plan = compileAudioPlan(p);
    expect(plan.segments).toHaveLength(4);
    expect(plan.segments.slice(1).map((s) => [s.tl0 / SR, s.src0 / SR, s.n / SR])).toEqual([1.3, 1.6, 1.9].map((t) => [expect.closeTo(t, 4), 1, 0.25]));
    // De 1 a 2 s a fala toca (1) com as repetições somadas; depois de 2 s, só a última.
    expect(level(p, 1.1)).toBeCloseTo(1, 3);
    expect(level(p, 1.4)).toBeCloseTo(1 + LIN(-11), 2);
    expect(level(p, 1.7)).toBeCloseTo(1 + LIN(-16), 2);
    expect(level(p, 2.05)).toBeCloseTo(LIN(-21), 2);
    expect(level(p, 2.3)).toBe(0);
  });
  it('a cauda passa do fim do clipe e toca por baixo do seguinte', () => {
    const p = project([{ op: 'splitClip', clipId: 'v1', at: 2, newId: 'v2' }, echo({ from: 1.5, to: 2, gap: 0.6, times: 2, volume: -6, drop: 6, muffle: 0 })]);
    expect(echoEnd(get(p).echo!, 2)).toBeCloseTo(3.2, 5);
    expect(level(p, 2.3)).toBeCloseTo(LIN(-6), 2);
    expect(level(p, 2.9)).toBeCloseTo(LIN(-12), 2);
    // Sem eco, a emenda é a mesma de sempre.
    const [a, b] = compileAudioPlan(p).segments;
    const [c, d] = compileAudioPlan(applyOps(p, [echo(null)]).project).segments;
    expect([a.edgeOut, b.edgeIn, a.n, b.n]).toEqual([c.edgeOut, d.edgeIn, c.n, d.n]);
  });
  it('dividir, aparar e mudar a velocidade levam o trecho junto; separar o áudio leva o eco', () => {
    const p = project([echo({ from: 1, to: 1.5 })]);
    const cut = applyOps(p, [{ op: 'splitClip', clipId: 'v1', at: 3, newId: 'v2' }]).project;
    expect(get(cut).echo).toMatchObject({ from: 1, to: 1.5 });
    expect(get(cut, 'v2').echo).toBeUndefined();
    const trimmed = applyOps(p, [{ op: 'trimClip', clipId: 'v1', edge: 'start', delta: 0.5, ripple: false }]).project;
    expect(get(trimmed).echo).toMatchObject({ from: 0.5, to: 1 });
    const fast = applyOps(p, [{ op: 'updateClip', clipId: 'v1', set: { speed: 2 } }]).project;
    expect(get(fast).echo).toMatchObject({ from: 0.5, to: 0.75 });
    const apart = applyOps(p, [{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }]).project;
    expect(get(apart).echo).toBeUndefined();
    expect(get(apart, 'a1').echo).toMatchObject({ from: 1, to: 1.5, times: 3 });
  });
  it('mudar um campo mantém os outros; valores fora do limite e trecho que não cabe são recusados', () => {
    const p = applyOps(project([echo({ from: 1, to: 1.5 })]), [echo({ times: 5 })]).project;
    expect(get(p).echo).toEqual({ from: 1, to: 1.5, gap: 0.3, times: 5, volume: -11, drop: 5, muffle: 35 } satisfies PhraseEcho);
    expect(get(parseProject(JSON.parse(JSON.stringify(p)))).echo).toEqual(get(p).echo);
    for (const bad of [{ times: 20 }, { gap: 0 }, { eco: 1 }, { from: 9, to: 10 }]) expect(() => applyOps(p, [echo(bad)])).toThrow();
    expect(() => applyOps(applyOps(p, [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'a', start: 0, duration: 1 } }]).project, [echo({ from: 0, to: 1 }, 't')])).toThrow(/vídeo e áudio/);
    expect(normalizeEcho('x', 5)).toBeNull();
    expect(echoTone({ cutHigh: 500 }, 35)).toEqual({ cutHigh: 500 });
  });
  it('no arquivo exportado, as repetições saem abafadas e na hora certa', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'eco-'));
    const src = join(dir, 'fala.wav');
    // A "frase" é um apito de 6 kHz de 1 a 1,2 s: o Abafar corta.
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', "aevalsrc='between(t,1,1.2)*0.4*(sin(2*PI*300*t)+sin(2*PI*6000*t))/2':d=8:s=48000", src]);
    const loud = async (muffle: number, t: number, hz: number) => {
      const out = (await mixFile(project([echo({ from: 1, to: 1.2, gap: 0.5, times: 2, volume: -6, drop: 6, muffle })], src), join(dir, `m${muffle}.wav`), 30, undefined, true))!;
      const pcm = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', out, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
      const v = new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length & ~3)));
      let [re, im] = [0, 0];
      const n = 4800;
      for (let i = 0; i < n; i++) {
        const x = v[Math.round(t * SR) + i] ?? 0;
        re += x * Math.cos((2 * Math.PI * hz * i) / SR);
        im += x * Math.sin((2 * Math.PI * hz * i) / SR);
      }
      return Math.hypot(re, im) / n;
    };
    const dry = await loud(0, 1.05, 6000);
    expect((await loud(0, 1.55, 6000)) / dry).toBeCloseTo(LIN(-6), 1);
    expect((await loud(80, 1.55, 6000)) / dry).toBeLessThan(0.12);
    expect((await loud(80, 1.55, 300)) / (await loud(80, 1.05, 300))).toBeGreaterThan(0.35);
    expect(await loud(0, 1.35, 300)).toBeLessThan(0.001);
  }, 60_000);
});
