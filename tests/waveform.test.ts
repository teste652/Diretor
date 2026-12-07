import { describe, expect, it } from 'vitest';
import { lufsBar, PEAK_FRAMES, PeakBuilder, peakColumns, peaksDuration } from '../src/core/waveform';

/** `frames` quadros estéreo s16le com o mesmo valor nos dois canais. */
function pcm(values: number[]): Uint8Array {
  const b = new Uint8Array(values.length * 4);
  const v = new DataView(b.buffer);
  values.forEach((x, i) => {
    v.setInt16(i * 4, x, true);
    v.setInt16(i * 4 + 2, x, true);
  });
  return b;
}

describe('forma de onda', () => {
  it('um par mínimo/máximo a cada 128 quadros, mesmo com o som chegando em pedaços partidos no meio de um quadro', () => {
    const values = Array.from({ length: PEAK_FRAMES * 3 }, (_, i) => (i < PEAK_FRAMES ? 0 : i < PEAK_FRAMES * 2 ? (i % 2 ? 32000 : -32000) : 16000));
    const bytes = pcm(values);
    const pb = new PeakBuilder();
    // Pedaços de 7 bytes: quase todos partem um quadro no meio.
    for (let i = 0; i < bytes.length; i += 7) pb.push(bytes.subarray(i, i + 7));
    const peaks = pb.finish();
    expect(pb.frames).toBe(PEAK_FRAMES * 3);
    expect(Array.from(peaks)).toEqual([0, 0, -125, 125, 63, 63]);
  });

  it('a média dos dois canais: um canal só no máximo dá meio pico', () => {
    const b = new Uint8Array(4 * PEAK_FRAMES);
    const v = new DataView(b.buffer);
    for (let i = 0; i < PEAK_FRAMES; i++) v.setInt16(i * 4, 32000, true);
    const pb = new PeakBuilder();
    pb.push(b);
    expect(Array.from(pb.finish())).toEqual([63, 63]);
  });

  it('o resto no fim vira um último par', () => {
    const pb = new PeakBuilder();
    pb.push(pcm(Array.from({ length: PEAK_FRAMES + 10 }, () => 2560)));
    expect(Array.from(pb.finish())).toEqual([10, 10, 10, 10]);
  });

  it('colunas: o trecho do arquivo reduzido ao tamanho do desenho, zero fora do som', () => {
    // 4 pares = 4 × 128 quadros ≈ 10,7 ms.
    const peaks = Int8Array.from([-10, 10, -127, 127, -50, 50, 0, 0]);
    const dur = peaksDuration(peaks);
    expect(dur).toBeCloseTo((4 * PEAK_FRAMES) / 48000);
    const c = peakColumns(peaks, 0, dur, 2);
    expect(Array.from(c).map((x) => Math.round(x * 127))).toEqual([-127, 127, -50, 50]);
    // Antes do começo e depois do fim: silêncio.
    const out = peakColumns(peaks, -dur, 0, 3);
    expect(Array.from(out).every((x) => x === 0)).toBe(true);
    const after = peakColumns(peaks, dur * 2, dur * 3, 3);
    expect(Array.from(after).every((x) => x === 0)).toBe(true);
  });

  it('o medidor LUFS vai de −30 a −6', () => {
    expect(lufsBar(-30)).toBe(0);
    expect(lufsBar(-6)).toBe(1);
    expect(lufsBar(-18)).toBeCloseTo(0.5);
    expect(lufsBar(-80)).toBe(0);
  });
});
