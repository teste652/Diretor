// Respirações e pausas: a análise num som sintético de fala.
import { describe, expect, it } from 'vitest';
import { BreathAnalyzer } from '../src/core/audio/breaths';

const SR = 48000;
/** "Vogal": 140 Hz com harmônicos, forte. */
const vowel = (t: number) => 0.25 * (Math.sin(2 * Math.PI * 140 * t) + 0.5 * Math.sin(2 * Math.PI * 280 * t) + 0.3 * Math.sin(2 * Math.PI * 420 * t) + 0.2 * Math.sin(2 * Math.PI * 700 * t));
let seed = 7;
const rnd = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed / 0xffffffff) * 2 - 1;
};

/** Monta o sinal: partes [tipo, segundos]; respiração = ruído passa-banda (~500–2500 Hz) a −35 dB da fala, com envelope suave. */
function build(parts: [('fala' | 'resp' | 'silencio'), number][]): Uint8Array {
  const total = parts.reduce((s, p) => s + p[1], 0);
  const n = Math.round(total * SR);
  const out = new Int16Array(n * 2);
  let at = 0;
  let lp = 0;
  let lp2 = 0;
  for (const [kind, dur] of parts) {
    const m = Math.round(dur * SR);
    for (let i = 0; i < m; i++) {
      const t = (at + i) / SR;
      const floor = 0.0005 * rnd();
      let v = floor;
      if (kind === 'fala') v += vowel(t) * Math.min(1, i / 480, (m - i) / 480);
      if (kind === 'resp') {
        const w = rnd();
        lp += 0.25 * (w - lp);
        lp2 += 0.02 * (lp - lp2);
        v += 0.04 * (lp - lp2) * Math.sin((Math.PI * i) / m);
      }
      const s = Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
      out[(at + i) * 2] = s;
      out[(at + i) * 2 + 1] = s;
    }
    at += m;
  }
  return new Uint8Array(out.buffer);
}

describe('respirações e pausas', () => {
  it('acha a respiração entre frases, a pausa longa e ignora o vão curto', () => {
    const a = new BreathAnalyzer();
    const pcm = build([
      ['fala', 1.2],
      ['silencio', 0.06],
      ['resp', 0.35],
      ['silencio', 0.06],
      ['fala', 1.0],
      ['silencio', 0.8],
      ['fala', 0.8],
      ['silencio', 0.1],
      ['fala', 0.8],
    ]);
    // Aos pedaços de tamanho qualquer, como chega do disco.
    for (let i = 0; i < pcm.length; i += 7777) a.push(pcm.subarray(i, i + 7777));
    const marks = a.finish();
    expect(marks.map((m) => m.kind)).toEqual(['breath', 'pause']);
    const [b, p] = marks;
    expect(b.s).toBeGreaterThan(1.15);
    expect(b.e).toBeLessThan(1.75);
    expect(b.bs!).toBeGreaterThanOrEqual(b.s);
    expect(Math.abs(b.bs! - 1.26)).toBeLessThan(0.08);
    expect(Math.abs(b.be! - 1.61)).toBeLessThan(0.08);
    expect(b.conf).toBeGreaterThanOrEqual(0.7);
    expect(Math.abs(p.s - 2.67)).toBeLessThan(0.06);
    expect(Math.abs(p.e - 3.47)).toBeLessThan(0.06);
  });
});
