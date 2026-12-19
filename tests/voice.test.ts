// Voz recomendada: a cadeia do ffmpeg, o atraso descontado e o som processado na exportação.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileAudioPlan } from '../src/core/audio/plan';
import { DEFAULT_VOICE, fxKey, normalizeVoice, sourceOf, voiceChain, voiceErrors } from '../src/core/audio/voice';
import { audioSources } from '../src/core/export';
import { createProject, type Project } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { fxLatency, processFx } from '../src/main/audioFx';
import { exportWithAudio, FFMPEG, pcmFor } from './audioHelpers';

const dir = mkdtempSync(join(tmpdir(), 'diretor-voz-'));

describe('Voz recomendada: a cadeia', () => {
  it('desligada não tem cadeia; ligada segue a ordem de estúdio', () => {
    expect(voiceChain(DEFAULT_VOICE)).toBe(null);
    const on = voiceChain({ ...DEFAULT_VOICE, on: true })!;
    const order = ['highpass', 'afftdn', 'acompressor', 'deesser', 'equalizer'].map((f) => on.indexOf(f));
    expect(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1]))).toBe(true);
    expect(voiceChain({ ...DEFAULT_VOICE, on: true, denoise: 'forte' })).toContain('nr=20');
    expect(voiceChain({ on: true, highpass: false, denoise: 'off', compressor: false, deesser: false, presence: false })).toBe(null);
    expect(fxKey(on)).toMatch(/^[0-9a-f]{8}$/);
    expect(fxKey(on)).not.toBe(fxKey(voiceChain({ ...DEFAULT_VOICE, on: true, denoise: 'forte' })!));
    expect(sourceOf('/a.mp4', null)).toBe('/a.mp4');
  });

  it('projeto e operação: padrão, mistura parcial e erros', () => {
    expect(normalizeVoice({ on: true, denoise: 'xyz' })).toEqual({ ...DEFAULT_VOICE, on: true });
    expect(voiceErrors({ on: 1 })).toHaveLength(1);
    expect(voiceErrors({ ruido: true })).toHaveLength(1);
    const p = applyOps(createProject(), [{ op: 'setAudio', set: { voice: { on: true, deesser: false } } }]).project;
    expect(p.audio.voice).toEqual({ ...DEFAULT_VOICE, on: true, deesser: false });
    expect(() => applyOps(createProject(), [{ op: 'setAudio', set: { voice: { denoise: 'muito' } as never } }])).toThrow(/denoise/);
  });

  it('o plano lê o som processado dos vídeos quando ligada', () => {
    const base = applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'm', path: '/a.mp4', name: 'a', duration: 5, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: 5, in: 0 } },
    ]).project;
    expect(compileAudioPlan(base).segments[0].source).toBe('/a.mp4');
    const on = applyOps(base, [{ op: 'setAudio', set: { voice: { on: true } } }]).project;
    const seg = compileAudioPlan(on).segments[0];
    expect(seg.fx).toBe(voiceChain(on.audio.voice));
    expect(seg.source).toBe(`/a.mp4#${fxKey(seg.fx!)}`);
    // Com o pedaço que os clipes leem: o som processado é feito só nele (variantWindow.ts).
    expect(audioSources(on)).toEqual([{ source: seg.source, path: '/a.mp4', fx: seg.fx, range: [Math.max(0, seg.src0 - seg.pre), seg.src0 + seg.n + seg.post] }]);
  });
});

/** Correlação: atraso (amostras) de `b` em relação a `a`, procurando de −2000 a 2000. */
function lagOf(a: Int16Array, b: Int16Array, at: number, len: number): number {
  let best = -Infinity;
  let lag = 0;
  for (let d = -2000; d <= 2000; d++) {
    let s = 0;
    for (let i = at; i < at + len; i += 2) s += a[i * 2] * (b[(i + d) * 2] ?? 0);
    if (s > best) {
      best = s;
      lag = d;
    }
  }
  return lag;
}
const i16 = (f: string) => {
  const b = readFileSync(f);
  return new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2);
};

describe('Voz recomendada (ffmpeg)', () => {
  it('o atraso do tirar ruído é medido e descontado: a fala continua no lugar', async () => {
    const chain = voiceChain({ ...DEFAULT_VOICE, on: true })!;
    const lat = await fxLatency(FFMPEG, chain);
    expect(lat).toBeGreaterThan(0); // o afftdn atrasa
    const src = join(dir, 'fala.m4a');
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anoisesrc=d=4:c=pink:r=48000:a=0.3', '-af', "volume='if(between(t,1,2.5),1,0.05)':eval=frame", '-c:a', 'aac', '-b:a', '192k', src]);
    const base = pcmFor(src);
    const out = join(dir, 'fala-voz.pcm');
    await processFx(FFMPEG, base, chain, out);
    expect(statSync(out).size).toBe(statSync(base).size);
    expect(lagOf(i16(base), i16(out), 60000, 8000)).toBe(0);
  }, 60_000);

  it('na exportação, tirar graves some com o ronco de 40 Hz e a voz fica', async () => {
    const src = join(dir, 'ronco.mp4');
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=3', '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*40*t)+0.1*sin(2*PI*1000*t):s=48000:d=3', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', src]);
    const p0: Project = applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'm', path: src, name: 'r', duration: 3, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: 3, in: 0 } },
    ]).project;
    p0.settings = { width: 64, height: 64, fps: 30 };
    const only = { on: true, highpass: true, denoise: 'off' as const, compressor: false, deesser: false, presence: false };
    const p1 = applyOps(p0, [{ op: 'setAudio', set: { voice: only } }]).project;
    const frame = Buffer.alloc(64 * 64 * 4, 100);
    const band = (file: string, af: string) => {
      const r = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-af', `${af},astats=metadata=0:measure_overall=RMS_level:measure_perchannel=0`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
      return Number(/RMS level dB:\s*(-?[\d.]+|-inf)/.exec(r)?.[1] ?? NaN);
    };
    const a = join(dir, 'sem-voz.mp4');
    const b = join(dir, 'com-voz.mp4');
    expect((await exportWithAudio(p0, a, frame)).code).toBe(0);
    expect((await exportWithAudio(p1, b, frame)).code).toBe(0);
    const lowA = band(a, 'lowpass=f=60,lowpass=f=60');
    const lowB = band(b, 'lowpass=f=60,lowpass=f=60');
    const midA = band(a, 'highpass=f=700,highpass=f=700');
    const midB = band(b, 'highpass=f=700,highpass=f=700');
    expect(lowA - lowB).toBeGreaterThan(6);
    expect(Math.abs(midA - midB)).toBeLessThan(1);
  }, 60_000);
});
