import { describe, expect, it } from 'vitest';
import { AUDIO_RATE, analyzeAudio, analyzeReference, colorSuggestion, compactAnalysis, detectPassages, keyframeTimes, palette, type RgbFrames } from '../src/core/referenceAnalysis';

const W = 16;
const H = 9;
const FPS = 8;

/** Quadro com um degradê (para ter contraste) na cor base [r, g, b], deslocado em `shift` px. */
function frame(rgb: [number, number, number], shift = 0): Uint8Array {
  const f = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const k = 0.6 + 0.4 * (((x + shift) % W) / W);
      const i = (y * W + x) * 3;
      f[i] = rgb[0] * k;
      f[i + 1] = rgb[1] * k;
      f[i + 2] = rgb[2] * k;
    }
  return f;
}
const mix = (a: Uint8Array, b: Uint8Array, k: number) => a.map((v, i) => Math.round(v * (1 - k) + b[i] * k));
const solid = (v: number) => new Uint8Array(W * H * 3).fill(v);
const hold = (f: Uint8Array, seconds: number) => Array.from({ length: Math.round(seconds * FPS) }, () => f);
const video = (frames: Uint8Array[]): RgbFrames => ({ w: W, h: H, fps: FPS, frames });

const RED: [number, number, number] = [220, 40, 30];
const BLUE: [number, number, number] = [30, 60, 220];
const GREEN: [number, number, number] = [40, 200, 60];

describe('análise do vídeo de referência', () => {
  it('acha cortes secos e mede o ritmo', () => {
    const frames = [...hold(frame(RED), 2), ...hold(frame(BLUE), 2), ...hold(frame(GREEN), 2), ...hold(frame(RED), 2)];
    const a = analyzeReference(video(frames), 8);
    expect(a.passages.map((p) => [p.t, p.type])).toEqual([
      [2, 'corte'],
      [4, 'corte'],
      [6, 'corte'],
    ]);
    expect(a.shots).toHaveLength(4);
    expect(a.pacing.avgShot).toBe(2);
    expect(a.pacing.label).toMatch(/rápido/);
    expect(a.recipe[0]).toMatch(/4 planos em 8 s, um corte a cada 2 s/);
    expect(a.recipe.join(' ')).toMatch(/Só cortes secos/);
  });

  it('reconhece dissolver, pelo preto e flash', () => {
    const r = frame(RED);
    const b = frame(BLUE);
    const g = frame(GREEN);
    const dissolve = [1, 2, 3, 4, 5].map((i) => mix(r, b, i / 6));
    const toBlack = [0.66, 0.33].map((k) => mix(solid(0), b, k));
    const fromBlack = [0.33, 0.66].map((k) => mix(solid(0), g, k));
    const frames = [...hold(r, 2), ...dissolve, ...hold(b, 2), ...toBlack, ...hold(solid(0), 0.5), ...fromBlack, ...hold(g, 2), ...hold(solid(250), 0.25), ...hold(r, 2)];
    const { passages } = detectPassages(video(frames));
    expect(passages.map((p) => p.type)).toEqual(['dissolver', 'preto', 'flash']);
    expect(passages[0].duration).toBeGreaterThan(0.4);
    const a = analyzeReference(video(frames), frames.length / FPS);
    expect(a.recipe.join(' ')).toMatch(/dissolve de ~/);
    expect(a.recipe.join(' ')).toMatch(/fadeBlack/);
  });

  it('não confunde movimento de câmera com corte', () => {
    const frames = Array.from({ length: 40 }, (_, i) => frame(RED, i));
    const a = analyzeReference(video(frames), 5);
    expect(a.passages.filter((p) => p.type === 'corte')).toHaveLength(0);
    expect(a.shots).toHaveLength(1);
    expect(a.motion.level).not.toBe('parada');
  });

  it('marca começo e fim no preto', () => {
    const frames = [...hold(solid(0), 0.5), ...hold(frame(BLUE), 2), ...hold(solid(0), 0.5)];
    const a = analyzeReference(video(frames), 3);
    expect(a.fadeFromBlack).toBe(true);
    expect(a.fadeToBlack).toBe(true);
    expect(a.passages).toHaveLength(0);
  });

  it('tira a paleta e a cara da cor', () => {
    const frames = [...hold(frame(RED), 2), ...hold(frame(BLUE), 1)];
    const p = palette(frames);
    expect(p[0].share).toBeGreaterThan(p[p.length - 1].share);
    const reds = p.filter((c) => parseInt(c.hex.slice(1, 3), 16) > 150);
    expect(reds.length).toBeGreaterThan(0);
    const a = analyzeReference(video(frames), 3);
    expect(a.look.warmth).toBeGreaterThan(0);
    expect(colorSuggestion({ brightness: 0.4, contrast: 0.2, saturation: 0.02, warmth: 0 }).saturation).toBe(-100);
    expect(colorSuggestion({ brightness: 0.42, contrast: 0.2, saturation: 0.3, warmth: 0 })).toEqual({});
  });

  it('acha o andamento da música e os cortes na batida', () => {
    const seconds = 8;
    const s = new Float32Array(AUDIO_RATE * seconds);
    // Clique a cada 0,5 s = 120 BPM.
    for (let beat = 0; beat < seconds * 2; beat++) {
      const at = Math.round(beat * 0.5 * AUDIO_RATE);
      for (let j = 0; j < 400; j++) s[at + j] = Math.sin(j / 3) * (1 - j / 400);
    }
    for (let i = 0; i < s.length; i++) s[i] += Math.sin(i / 7) * 0.02;
    const { audio, onsets } = analyzeAudio(s);
    expect(audio.bpm).toBeGreaterThanOrEqual(117);
    expect(audio.bpm).toBeLessThanOrEqual(123);
    expect(onsets.length).toBeGreaterThan(10);
    const frames = [...hold(frame(RED), 2), ...hold(frame(BLUE), 2), ...hold(frame(GREEN), 2), ...hold(frame(RED), 2)];
    const a = analyzeReference(video(frames), 8, s);
    expect(a.audio?.cutsOnBeat).toBe(1);
    expect(a.recipe.join(' ')).toMatch(/corte na batida/);
  });

  it('tom contínuo não vira batida', () => {
    const s = new Float32Array(AUDIO_RATE * 6).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 330 * i) / AUDIO_RATE));
    const { audio, onsets } = analyzeAudio(s);
    expect(audio.bpm).toBeUndefined();
    expect(onsets).toEqual([]);
    expect(audio.soundShare).toBe(1);
  });

  it('escolhe quadros espalhados e resume para a IA', () => {
    const frames = [...hold(frame(RED), 2), ...hold(frame(BLUE), 2), ...hold(frame(GREEN), 2), ...hold(frame(RED), 2), ...hold(frame(BLUE), 2)];
    const a = analyzeReference(video(frames), 10);
    expect(keyframeTimes(a)).toEqual([1, 3, 7, 9]);
    const c = compactAnalysis(a);
    expect(c.shots[0]).toBe('0-2:parada');
    expect(c.recipe.length).toBeGreaterThan(2);
  });
});
