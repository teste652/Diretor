// O som processado só no pedaço que os clipes leem sai igual ao processado inteiro dentro do pedaço
// (Voz recomendada, eco, salão: amostra por amostra; esquilo e velocidade: mesmo som no mesmo lugar), pelo ffmpeg de verdade.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { chainSpeed, sourceSpan, WINDOW_BLOCK, windowFor } from '../src/core/audio/variantWindow';
import { DEFAULT_VOICE, voiceChain } from '../src/core/audio/voice';
import { soundFxChain } from '../src/core/audio/soundFx';
import { tempoFilter } from '../src/core/speed';
import { envelopeLag, processFx } from '../src/main/audioFx';
import { FFMPEG } from './audioHelpers';

const S = 48000;
const dir = mkdtempSync(join(tmpdir(), 'pedaco-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// 3 minutos de "fala": ruído rosa com volume que sobe e desce, e um tom. Sorteio fixo: com um ruído novo a cada rodada, o
// atraso medido no 0,5× às vezes passava do limite sem nada ter mudado.
const base = join(dir, 'base.pcm');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anoisesrc=d=180:c=pink:r=48000:a=0.3:seed=7', '-f', 'lavfi', '-i', 'sine=f=220:d=180:r=48000', '-filter_complex', "[0][1]amix=inputs=2,volume='0.2+0.8*gt(sin(2*PI*t*1.3),0)':eval=frame", '-ac', '2', '-f', 's16le', base]);

const pcm = (f: string) => {
  const b = readFileSync(f);
  return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 2));
};

/** Diferença entre o processado inteiro e o do pedaço, no trecho [a, b) (amostras do processado): a maior e a média, em relação ao pico. */
async function compare(chain: string, a: number, b: number) {
  const whole = join(dir, 'inteiro.pcm');
  const piece = join(dir, 'pedaco.pcm');
  await processFx(FFMPEG, base, chain, whole);
  const w = windowFor([a, b]);
  await processFx(FFMPEG, base, chain, piece, undefined, sourceSpan(w, chainSpeed(chain)));
  const x = pcm(whole);
  const y = pcm(piece);
  const off = w.from * WINDOW_BLOCK;
  // Atraso entre os dois (pelo envelope do volume) no começo, no meio e no fim do trecho.
  const lags = [a, (a + b) / 2, b - 4 * S].map((f0) => {
    const f = Math.round(f0);
    return envelopeLag(x.slice(f * 2, (f + 4 * S) * 2), y.slice((f - off) * 2, (f - off + 4 * S) * 2));
  });
  let max = 0;
  let sum = 0;
  let peak = 1;
  let ex = 0;
  let ey = 0;
  for (let f = a; f < b; f++) {
    for (let c = 0; c < 2; c++) {
      const p = x[f * 2 + c];
      const q = y[(f - off) * 2 + c] ?? 0;
      peak = Math.max(peak, Math.abs(p));
      ex += p * p;
      ey += q * q;
      const d = Math.abs(p - q);
      max = Math.max(max, d);
      sum += d;
    }
  }
  return { max: max / peak, mean: sum / ((b - a) * 2) / peak, lags, db: 10 * Math.log10(ey / ex) };
}

describe('som processado só no pedaço', () => {
  it.each([
    ['Voz recomendada', voiceChain({ ...DEFAULT_VOICE, on: true })!],
    ['eco', soundFxChain({ preset: 'eco', amount: 80 })!],
    ['salão', soundFxChain({ preset: 'salao', amount: 80 })!],
  ])('%s: amostra por amostra igual ao inteiro dentro do pedaço', async (_n, chain) => {
    const d = await compare(chain, 90 * S, 120 * S);
    expect(d.max).toBe(0);
  }, 60_000);

  // O esquilo (rubberband) e a velocidade (atempo) trabalham por fase: começando em outro ponto, as amostras mudam,
  // mas o som é o mesmo (mesmo volume) e no mesmo lugar (menos de 5 ms, abaixo do que se percebe).
  it.each([
    ['esquilo', soundFxChain({ preset: 'esquilo', amount: 80 })!],
    ['velocidade 1,5×', tempoFilter(1.5)!],
    ['velocidade 0,5×', tempoFilter(0.5)!],
  ])('%s: mesmo som e no mesmo lugar dentro do pedaço', async (_n, chain) => {
    const d = await compare(chain, 60 * S, 80 * S);
    for (const lag of d.lags) expect(Math.abs(lag)).toBeLessThanOrEqual(240);
    expect(Math.abs(d.db)).toBeLessThan(0.5);
  }, 60_000);
});
