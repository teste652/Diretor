import { describe, expect, it } from 'vitest';
import { barHeight, barLevels, loudestLevel, lufsBar, PEAK_FRAMES, PeakBuilder, peakColumns, peaksDuration } from '../src/core/waveform';
import { barGain, DETACHED_BAR_GAIN, MUTED_WAVE_GAIN, soundOff, waveGain } from '../src/core/audio/plan';
import type { MediaClip } from '../src/core/model';
import { clip, run, videos } from './fixtures';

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

  it('barrinhas: a média do tamanho dos picos de cada trecho (a pausa baixa a barrinha), −1 fora do som', () => {
    // Fala alta (2 pares), uma respiração fraca (2 pares) e silêncio (2 pares); o pico de um par é o maior entre −mín e máx.
    const peaks = Int8Array.from([-100, 120, -127, 90, -10, 12, -12, 8, 0, 0, -2, 0]);
    const dur = peaksDuration(peaks);
    const b = barLevels(peaks, 0, dur, 3);
    expect(Array.from(b).map((x) => Math.round(x * 127))).toEqual([124, 12, 1]);
    // Zoom grande: menos de um par por barrinha ainda mostra o par em que ela cai.
    const zoom = barLevels(peaks, 0, dur / 6, 4);
    expect(Array.from(zoom).every((x) => Math.round(x * 127) === 120)).toBe(true);
    // Antes do começo e depois do fim do arquivo: sem barrinha.
    expect(Array.from(barLevels(peaks, -dur, 0, 2))).toEqual([-1, -1]);
    expect(Array.from(barLevels(peaks, dur * 2, dur * 3, 2))).toEqual([-1, -1]);
    // Metade fora: só a parte com som tem barrinha.
    expect(Array.from(barLevels(peaks, -dur, dur, 2)).map((x) => (x < 0 ? -1 : 1))).toEqual([-1, 1]);
  });

  it('o mais alto do som inteiro é medido em trechos de ~43 ms, não num estalo de um par só', () => {
    // 32 pares em silêncio com um estalo no máximo e, depois, 16 pares de fala constante (64).
    const click = new Int8Array(32 * 2);
    click[11] = 127;
    const speech = Int8Array.from(Array.from({ length: 32 }, (_, i) => (i % 2 ? 64 : -64)));
    const peaks = new Int8Array([...click, ...speech]);
    expect(loudestLevel(peaks)).toBeCloseTo(64 / 127);
    expect(loudestLevel(new Int8Array(0))).toBe(0);
  });

  it('o medidor LUFS vai de −30 a −6', () => {
    expect(lufsBar(-30)).toBe(0);
    expect(lufsBar(-6)).toBe(1);
    expect(lufsBar(-18)).toBeCloseTo(0.5);
    expect(lufsBar(-80)).toBe(0);
  });
});

describe('altura da onda com o volume', () => {
  const p0 = videos([['v1', 0, 4, 0]]);
  const v = (p = p0) => clip(p, 'v1') as MediaClip;

  it('a 0 dB a onda fica inteira; baixar a linha do volume encolhe em amplitude (−6 dB = metade, −20 dB = um décimo, no fundo some)', () => {
    expect(waveGain(p0, v())(1)).toBeCloseTo(1);
    const at = (db: number) => {
      const p = run(p0, [{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: db }]);
      return waveGain(p, v(p))(1);
    };
    expect(at(-6)).toBeCloseTo(0.501, 2);
    expect(at(-20)).toBeCloseTo(0.1, 3);
    expect(at(-60)).toBe(0);
    // Acima de 0 dB a onda cresce (o desenho corta na borda da faixa).
    expect(at(6)).toBeCloseTo(1.995, 2);
  });

  it('com pontos, a altura segue a linha ao longo do tempo', () => {
    const p = run(p0, [
      { op: 'setKeyframe', clipId: 'v1', prop: 'volume', t: 1, v: 0, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'v1', prop: 'volume', t: 3, v: -20, ease: 'linear' },
    ]);
    const g = waveGain(p, v(p));
    expect(g(0)).toBeCloseTo(1);
    expect(g(1)).toBeCloseTo(1);
    expect(g(2)).toBeCloseTo(Math.pow(10, -10 / 20));
    expect(g(3)).toBeCloseTo(0.1);
    expect(g(4)).toBeCloseTo(0.1);
  });

  it('o volume do arraste (ainda não gravado) vale no lugar do gravado', () => {
    expect(waveGain(p0, v(), { value: -6, keyframes: [] })(2)).toBeCloseTo(0.501, 2);
  });

  it('o mixer abaixado encolhe a onda; aumentado não a estoura (a linha continua mudando a altura)', () => {
    const down = run(p0, [{ op: 'updateTrack', trackId: 'trk_video', set: { gainDb: -6 } }]);
    expect(waveGain(down, v(down))(1)).toBeCloseTo(0.501, 2);
    const master = run(p0, [{ op: 'setAudio', set: { masterDb: -20 } }]);
    expect(waveGain(master, v(master))(1)).toBeCloseTo(0.1, 3);
    // Voz +12 e Geral +12 (como na tela da pessoa): a onda fica no tamanho de 0 dB, e baixar a linha 6 dB ainda a deixa na metade.
    const hot = run(p0, [
      { op: 'updateTrack', trackId: 'trk_video', set: { gainDb: 12 } },
      { op: 'setAudio', set: { masterDb: 12 } },
    ]);
    expect(waveGain(hot, v(hot))(1)).toBeCloseTo(1);
    const hotLow = run(hot, [{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: -6 }]);
    expect(waveGain(hotLow, v(hotLow))(1)).toBeCloseTo(0.501, 2);
  });

  it('no mudo (pedaço, faixa ou Geral) a onda fica baixinha, sem sumir', () => {
    const muted = run(p0, [{ op: 'updateClip', clipId: 'v1', set: { muted: true } }]);
    expect(waveGain(muted, v(muted))(1)).toBe(MUTED_WAVE_GAIN);
    const trackMuted = run(p0, [{ op: 'updateTrack', trackId: 'trk_video', set: { muted: true } }]);
    expect(waveGain(trackMuted, v(trackMuted))(1)).toBe(MUTED_WAVE_GAIN);
    const masterOff = run(p0, [{ op: 'setAudio', set: { masterDb: -60 } }]);
    expect(waveGain(masterOff, v(masterOff))(1)).toBe(MUTED_WAVE_GAIN);
  });
});

describe('altura das barrinhas da linha do tempo', () => {
  const p0 = videos([['v1', 0, 4, 0]]);
  const v = (p = p0) => clip(p, 'v1') as MediaClip;
  const at = (db: number) => barHeight(1, Math.pow(10, db / 20));

  it('em dB: a 0 dB o som mais alto fica em 3/4; cada 6 dB sobe ou desce 1/8; +12 dB chega no teto; −36 dB, no chão', () => {
    expect(at(0)).toBeCloseTo(0.75);
    expect(at(6)).toBeCloseTo(0.875);
    expect(at(12)).toBeCloseTo(1);
    expect(at(20)).toBe(1);
    expect(at(-6)).toBeCloseTo(0.625);
    expect(at(-12)).toBeCloseTo(0.5);
    expect(at(-36)).toBeCloseTo(0);
    expect(barHeight(1, 0)).toBe(0);
    expect(barHeight(0, 1)).toBe(0);
    // A respiração (−24 dB abaixo da fala) fica baixinha, mas aparece.
    expect(barHeight(Math.pow(10, -24 / 20), 1)).toBeCloseTo(0.25);
  });

  it('o volume do pedaço sobe e desce as barrinhas também acima de 0 dB (o teto é o volume máximo)', () => {
    const vol = (db: number) => {
      const p = run(p0, [{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: db }]);
      return barHeight(1, barGain(p, v(p))(1));
    };
    const steps = [-24, -12, -6, 0, 6, 12].map(vol);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    expect(vol(-60)).toBe(0);
  });

  it('no mudo as barrinhas continuam no tamanho do volume (só ficam apagadas); com o som separado, baixinhas', () => {
    const muted = run(p0, [{ op: 'updateClip', clipId: 'v1', set: { muted: true } }]);
    expect(soundOff(p0, v())).toBe(false);
    expect(soundOff(muted, v(muted))).toBe(true);
    expect(barGain(muted, v(muted))(1)).toBeCloseTo(1);
    const mutedLow = run(muted, [{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: -12 }]);
    expect(barGain(mutedLow, v(mutedLow))(1)).toBeCloseTo(0.251, 2);
    const trackMuted = run(p0, [{ op: 'updateTrack', trackId: 'trk_video', set: { muted: true } }]);
    expect(soundOff(trackMuted, v(trackMuted))).toBe(true);
    expect(barGain(trackMuted, v(trackMuted))(1)).toBeCloseTo(1);
    const detached = run(p0, [{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }]);
    expect(barGain(detached, v(detached))(1)).toBe(DETACHED_BAR_GAIN);
    expect(barHeight(1, DETACHED_BAR_GAIN)).toBeLessThan(0.2);
    // O áudio separado segue o mudo da Voz (o fader da faixa Vídeo).
    const voiceMuted = run(detached, [{ op: 'updateTrack', trackId: 'trk_video', set: { muted: true } }]);
    expect(soundOff(detached, clip(detached, 'a1') as MediaClip)).toBe(false);
    expect(soundOff(voiceMuted, clip(voiceMuted, 'a1') as MediaClip)).toBe(true);
  });

  it('o mixer abaixado encolhe as barrinhas; aumentado não as estoura (o volume do pedaço continua mudando a altura)', () => {
    const down = run(p0, [{ op: 'updateTrack', trackId: 'trk_video', set: { gainDb: -12 } }]);
    expect(barHeight(1, barGain(down, v(down))(1))).toBeCloseTo(0.5);
    const hot = run(p0, [
      { op: 'updateTrack', trackId: 'trk_video', set: { gainDb: 12 } },
      { op: 'setAudio', set: { masterDb: 12 } },
    ]);
    expect(barHeight(1, barGain(hot, v(hot))(1))).toBeCloseTo(0.75);
    const hotUp = run(hot, [{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: 6 }]);
    expect(barHeight(1, barGain(hotUp, v(hotUp))(1))).toBeCloseTo(0.875);
  });
});
