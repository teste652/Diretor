// Começo das palavras pelo som (src/core/beats.ts) e acertar títulos na voz (src/core/arrange.ts).
import { describe, expect, it } from 'vitest';
import { BEAT_RATE, BeatFinder, VOICE_BAND, wordsOnTimeline } from '../src/core/beats';
import { parseProject } from '../src/core/model';
import { base, clip, fails, run } from './fixtures';

const DUR = 12;
/** Ruído repetível. */
function noise(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
}
/** Uma sílaba cantada: nota com harmônicos, mais forte em volta de dois formantes, com ataque de `rise` s. */
function sing(x: Float32Array, at: number, long: number, f0: number, rise = 0.03, gain = 0.25) {
  const [a, n] = [Math.round(at * BEAT_RATE), Math.round(long * BEAT_RATE)];
  for (let i = 0; i < n && a + i < x.length; i++) {
    const t = i / BEAT_RATE;
    const env = Math.min(1, t / rise) * Math.min(1, (long - t) / 0.05);
    let v = 0;
    for (let h = 1; h * f0 < 4000; h++) {
      const f = h * f0;
      v += Math.sin(2 * Math.PI * f * t) * (Math.exp(-(((f - 600) / 250) ** 2)) + 0.6 * Math.exp(-(((f - 1700) / 350) ** 2)) + 0.05);
    }
    x[a + i] += v * env * gain;
  }
}
/** Base de música: bumbo a cada meio segundo, prato no contratempo e um acorde contínuo. */
function band(x: Float32Array, loud: number) {
  const rnd = noise(7);
  for (let i = 0; i < x.length; i++) {
    const t = i / BEAT_RATE;
    const k = t % 0.5;
    const h = (t + 0.25) % 0.5;
    x[i] += loud * (0.6 * Math.exp(-k * 18) * Math.sin(2 * Math.PI * 60 * k) + 0.12 * Math.exp(-h * 60) * rnd() + 0.08 * (Math.sin(2 * Math.PI * 196 * t) + Math.sin(2 * Math.PI * 247 * t)));
  }
}
const WORDS = [0.83, 1.31, 1.94, 2.62, 3.05, 3.87, 5.12, 5.41, 6.23, 7.08, 7.66, 8.71, 9.35, 10.4];
function find(music: number, rise = 0.03): number[] {
  const x = new Float32Array(DUR * BEAT_RATE);
  WORDS.forEach((t, i) => sing(x, t, Math.min(0.45, (WORDS[i + 1] ?? 11.4) - t - 0.03), 140 + (i % 4) * 25, rise));
  if (music) band(x, music);
  const f = new BeatFinder(VOICE_BAND);
  for (let i = 0; i < x.length; i += 4000) f.push(x.subarray(i, i + 4000));
  return f.attacks();
}
const hits = (got: number[], tol: number) => WORDS.filter((t) => got.some((g) => Math.abs(g - t) <= tol)).length;

describe('começo das palavras', () => {
  it('voz sozinha: acha todas, a menos de 40 ms, e quase nada além delas', () => {
    const got = find(0);
    expect(hits(got, 0.04)).toBe(WORDS.length);
    expect(got.length).toBeLessThanOrEqual(WORDS.length + 1);
  });
  it('com música por baixo: acha quase todas', () => {
    const got = find(0.35);
    expect(got.length).toBeLessThan(WORDS.length * 1.6);
    expect(hits(got, 0.05)).toBeGreaterThanOrEqual(WORDS.length - 1);
  });
  it('palavra que cresce devagar também', () => {
    expect(hits(find(0, 0.09), 0.06)).toBeGreaterThanOrEqual(WORDS.length - 1);
  });
  it('silêncio não tem palavra', () => {
    const f = new BeatFinder(VOICE_BAND);
    f.push(new Float32Array(BEAT_RATE * 3));
    expect(f.attacks()).toEqual([]);
  });
});

describe('acertar os títulos na voz', () => {
  const start = () =>
    run(base(), [
      { op: 'setWordStarts', mediaId: 'm1', words: [3.1, 1, 1.62, 2.4] },
      { op: 'updateClip', clipId: 't1', set: { start: 0.9, duration: 0.6 } },
      { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'DOIS', start: 1.5, duration: 0.8 } },
      { op: 'addClip', clip: { kind: 'title', id: 't3', text: 'TRÊS', start: 4.5, duration: 0.5 } },
    ]);
  const span = (p: ReturnType<typeof start>, id: string) => [clip(p, id).start, +(clip(p, id).start + clip(p, id).duration).toFixed(3)];

  it('cada um vai para a palavra mais perto; quem se encostava continua encostado e quem está longe não anda', () => {
    const p = run(start(), [{ op: 'arrange', clipIds: ['t1', 't2', 't3'], words: 0.3 }]);
    expect(span(p, 't1')).toEqual([1, 1.62]);
    expect(span(p, 't2')).toEqual([1.62, 2.42]);
    expect(span(p, 't3')).toEqual([4.5, 5]);
  });
  it('adiantar entra antes da voz, e repetir não anda de novo', () => {
    const op = { op: 'arrange' as const, clipIds: ['t1', 't2'], words: 0.3, lead: 0.2 };
    const p = run(start(), [op]);
    expect(span(p, 't1')).toEqual([0.8, 1.42]);
    expect(run(p, [op]).clips).toEqual(p.clips);
  });
  it('um só já vale, os tempos ficam salvos, e o que falta é dito', () => {
    const p = run(start(), [{ op: 'arrange', clipIds: ['t2'], words: 0.3 }]);
    expect(clip(p, 't2').start).toBe(1.62);
    expect(parseProject(JSON.parse(JSON.stringify(p))).media[0].wordStarts).toEqual([1, 1.62, 2.4, 3.1]);
    expect(wordsOnTimeline(p).map((w) => w.t)).toEqual([1, 1.62, 2.4, 3.1]);
    expect(fails(base(), [{ op: 'arrange', clipIds: ['t1'], words: 0.3 }])).toContain('ainda não foi marcado');
    expect(fails(start(), [{ op: 'arrange', clipIds: ['t3'], words: 0.3 }])).toContain('Nenhuma palavra começa perto');
    expect(fails(start(), [{ op: 'arrange', clipIds: ['t1'], lead: 0.3 }])).toContain('lead vale com words');
  });
});
