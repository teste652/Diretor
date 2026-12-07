// Motor de áudio: o plano e o mixer que a prévia e a exportação usam.
import { describe, expect, it } from 'vitest';
import { mixInto, softClip, type PcmReader } from '../src/core/audio/mix';
import { compileAudioPlan, dbToLin, EDGE_FADE_FRAMES } from '../src/core/audio/plan';
import { createProject, parseProject, type Project } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';

const SR = 48000;
/** Som de mentira: cada amostra vale (posição no arquivo % 20000) − 10000, igual nos dois canais. */
const ramp: PcmReader = (_path, frame, n) => {
  const out = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) {
    const f = frame + i;
    const v = f < 0 || f >= 20 * SR ? 0 : (f % 20000) - 10000;
    out[i * 2] = v;
    out[i * 2 + 1] = v;
  }
  return out;
};

function project(ops: Op[] = []): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm1', path: '/a.mp4', name: 'a', duration: 20, width: 64, height: 64, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4, in: 0 } },
    ...ops,
  ]).project;
}
const mix = (p: Project, f0 = 0, n = 4 * SR) => mixInto(compileAudioPlan(p), f0, n, ramp)[0];

describe('motor de áudio', () => {
  it('dividir sem cortar sai igual, amostra por amostra', () => {
    const whole = mix(project());
    const split = mix(project([{ op: 'splitClip', clipId: 'v1', at: 1.5 }, { op: 'splitClip', clipId: 'v1', at: 0.7 }]));
    expect(split).toEqual(whole);
  });

  it('mixar em pedaços dá o mesmo que de uma vez (prévia × exportação)', () => {
    const p = project([
      { op: 'setKeyframe', clipId: 'v1', prop: 'volume', t: 0.5, v: -20 },
      { op: 'setKeyframe', clipId: 'v1', prop: 'volume', t: 3, v: 6 },
      { op: 'updateClip', clipId: 'v1', set: { fadeIn: 0.3, fadeOut: 0.5 } },
      { op: 'removeRanges', ranges: [[1, 1.4]] },
    ]);
    const plan = compileAudioPlan(p);
    const all = mixInto(plan, 0, 3 * SR, ramp)[0];
    const parts: number[] = [];
    for (let f = 0; f < 3 * SR; f += 4800) parts.push(...mixInto(plan, f, 4800, ramp)[0]);
    expect(Float32Array.from(parts)).toEqual(all);
  });

  it('volume em dB: −6 dB é metade, +12 dB passa de 0 dB com os picos suavizados', () => {
    const base = mix(project(), SR, 1000);
    const half = mix(project([{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: -6.0206 }]), SR, 1000);
    for (let i = 0; i < 1000; i += 97) expect(half[i]).toBeCloseTo(base[i] / 2, 4);
    const loud = mix(project([{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: 12 }]), SR, 20000);
    expect(Math.max(...loud.map(Math.abs))).toBeLessThanOrEqual(1);
    expect(Math.max(...loud.map(Math.abs))).toBeGreaterThan(0.95);
    expect(softClip(0.5)).toBe(0.5);
    expect(softClip(10)).toBeLessThanOrEqual(1);
  });

  it('faixa, geral e mudo', () => {
    const a = mix(project([{ op: 'updateTrack', trackId: 'trk_video', set: { gainDb: -6.0206 } }, { op: 'setAudio', set: { masterDb: 6.0206 } }]), SR, 500);
    const b = mix(project(), SR, 500);
    for (let i = 0; i < 500; i += 50) expect(a[i]).toBeCloseTo(b[i], 4);
    expect(compileAudioPlan(project([{ op: 'updateTrack', trackId: 'trk_video', set: { muted: true } }])).segments).toEqual([]);
    expect(compileAudioPlan(project([{ op: 'updateClip', clipId: 'v1', set: { muted: true } }])).segments).toEqual([]);
    expect(compileAudioPlan(project([{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: -60 }])).segments).toEqual([]);
  });

  it('emenda de um corte: som cruzado de 60 ms com igual potência', () => {
    const p = project([{ op: 'removeRanges', ranges: [[1, 2]] }]);
    const [a, b] = compileAudioPlan(p).segments;
    expect([a.post, b.pre, a.edgeOut.cross, b.edgeIn.cross]).toEqual([1440, 1440, true, true]);
    // No meio da emenda, cada lado entra com cos(45°).
    const out = mix(p, SR - 1, 2)[0];
    const want = ((((SR - 1) % 20000) - 10000) * Math.SQRT1_2 + (((2 * SR - 1) % 20000) - 10000) * Math.SQRT1_2) / 32768;
    expect(out).toBeCloseTo(want, 2);
    // Sem som cruzado: rampa curtinha dos dois lados.
    const q = applyOps(p, [{ op: 'setAudio', set: { crossfadeMs: 0 } }]).project;
    const [c, d] = compileAudioPlan(q).segments;
    expect([c.post, d.pre, c.edgeOut.len, d.edgeIn.len]).toEqual([0, 0, EDGE_FADE_FRAMES, EDGE_FADE_FRAMES]);
  });

  it('sem sobra no arquivo para cruzar: rampa curta', () => {
    const p = project([{ op: 'updateClip', clipId: 'v1', set: { duration: 1 } }, { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm1', start: 1, duration: 1, in: 0 } }]);
    const [, b] = compileAudioPlan(p).segments;
    expect(b.edgeIn).toEqual({ len: EDGE_FADE_FRAMES, cross: false });
  });

  it('projeto antigo: volume de 0 a 1 vira dB', () => {
    const p = project();
    const raw = JSON.parse(JSON.stringify(p));
    delete raw.audio;
    const v = raw.clips[0];
    delete v.props.volume;
    delete v.fadeIn;
    delete v.fadeOut;
    v.volume = 0.5;
    for (const t of raw.tracks) delete t.gainDb;
    const q = parseProject(raw);
    const c = q.clips[0];
    expect(c.kind === 'video' && c.props.volume.value).toBeCloseTo(-6.02, 2);
    expect(q.audio).toMatchObject({ masterDb: 0, crossfadeMs: 60 });
    expect(q.audio.voice.on).toBe(false);
    expect(q.tracks[0].gainDb).toBe(0);
    expect(dbToLin(-60)).toBe(0);
  });

  it('validação: volume antigo, fades e faixas', () => {
    expect(() => applyOps(project(), [{ op: 'updateClip', clipId: 'v1', set: { volume: 0.5 } as never }])).toThrow(/dB/);
    expect(() => applyOps(project(), [{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: 13 }])).toThrow();
    expect(() => applyOps(project(), [{ op: 'updateClip', clipId: 'v1', set: { fadeIn: 3, fadeOut: 3 } }])).toThrow(/cabem/);
    expect(() => applyOps(project(), [{ op: 'setAudio', set: { crossfadeMs: 200 } }])).toThrow(/150/);
  });
});
