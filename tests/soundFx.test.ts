// Efeitos de som (eco, robô, esquilo...): o modelo, as operações, o plano do som e cada efeito passando pelo ffmpeg
// de verdade, com a fala no lugar (o atraso de cada efeito é medido e descontado) e o volume parecido.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compactClip } from '../src/core/api';
import { clipFxIn, compileAudioPlan } from '../src/core/audio/plan';
import { mergeSoundFx, normalizeSoundFx, SOUND_FX, SOUND_FX_IDS, SOUND_FX_MARK, soundFxChain, soundFxErrors } from '../src/core/audio/soundFx';
import { fxKey } from '../src/core/audio/voice';
import { withEffects } from '../src/core/clipboard';
import { createProject, findClip, type MediaClip, parseProject, type Project } from '../src/core/model';
import { applyOps, describeOp } from '../src/core/operations';
import { rangeKey } from '../src/core/renderCache';
import { splitTempo } from '../src/core/speed';
import { envelopeLag, fxLatency, processFx, processFxBuffer, syllableSignal } from '../src/main/audioFx';
import { exportWithAudio, FFMPEG } from './audioHelpers';

const dir = mkdtempSync(join(tmpdir(), 'diretor-efeito-som-'));

function base(): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm', path: '/a.mp4', name: 'a', duration: 10, width: 64, height: 64, hasAudio: true } },
    { op: 'addMedia', media: { id: 'mus', path: '/m.mp3', name: 'm', duration: 10, width: 0, height: 0, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: 10, in: 0 } },
    { op: 'addClip', clip: { kind: 'audio', id: 'a', mediaId: 'mus', start: 0, duration: 10 } },
    { op: 'addClip', clip: { kind: 'title', id: 't', text: 'oi', start: 0, duration: 2 } },
  ]).project;
}
const clip = (p: Project, id: string) => findClip(p, id) as MediaClip;

describe('Efeitos de som: o modelo', () => {
  it('cada efeito tem cadeia com a marca, o limitador no fim e nenhum atempo no fim (a velocidade é separada)', () => {
    expect(SOUND_FX.length).toBeGreaterThanOrEqual(12);
    expect(new Set(SOUND_FX_IDS).size).toBe(SOUND_FX.length);
    for (const d of SOUND_FX) {
      for (const amount of [0, d.def, 100]) {
        const chain = soundFxChain({ preset: d.id, amount })!;
        expect(chain.startsWith(SOUND_FX_MARK)).toBe(true);
        expect(chain).toMatch(/alimiter=[^,]*$/);
        expect(splitTempo(chain).tempo).toBe(null);
      }
      expect(d.def).toBeGreaterThanOrEqual(0);
      expect(d.def).toBeLessThanOrEqual(100);
    }
    expect(soundFxChain(undefined)).toBe(null);
    expect(soundFxChain({ preset: 'nada', amount: 50 })).toBe(null);
    // A força muda a cadeia (e o arquivo do cache).
    expect(soundFxChain({ preset: 'eco', amount: 30 })).not.toBe(soundFxChain({ preset: 'eco', amount: 80 }));
  });

  it('normaliza, confere e junta mudanças', () => {
    expect(normalizeSoundFx({ preset: 'eco', amount: 140 })).toEqual({ preset: 'eco', amount: 100 });
    expect(normalizeSoundFx({ preset: 'robo' })).toEqual({ preset: 'robo', amount: 100 });
    expect(normalizeSoundFx({ preset: 'xyz', amount: 10 })).toBe(null);
    expect(soundFxErrors(null, undefined)).toEqual([]);
    expect(soundFxErrors({ amount: 50 }, undefined)).toHaveLength(1);
    expect(soundFxErrors({ amount: 50 }, { preset: 'eco', amount: 70 })).toEqual([]);
    expect(soundFxErrors({ preset: 'eco', amount: 101 }, undefined)).toHaveLength(1);
    expect(soundFxErrors({ preset: 'eco', forca: 1 }, undefined)).toHaveLength(1);
    expect(soundFxErrors('eco', undefined)).toHaveLength(1);
    // Trocar de modelo sem força: a padrão do novo; só a força: o mesmo modelo.
    expect(mergeSoundFx({ preset: 'eco', amount: 20 }, { preset: 'robo' })).toEqual({ preset: 'robo', amount: 100 });
    expect(mergeSoundFx({ preset: 'eco', amount: 20 }, { amount: 55 })).toEqual({ preset: 'eco', amount: 55 });
    expect(mergeSoundFx({ preset: 'eco', amount: 20 }, null)).toBe(null);
  });

  it('updateClip põe, muda a força e tira; só em vídeo e música; o projeto salvo guarda', () => {
    let p = applyOps(base(), [{ op: 'updateClip', clipId: 'v', set: { soundFx: { preset: 'eco' } } }]).project;
    expect(clip(p, 'v').soundFx).toEqual({ preset: 'eco', amount: 70 });
    p = applyOps(p, [{ op: 'updateClip', clipId: 'v', set: { soundFx: { amount: 40 } } }]).project;
    expect(clip(p, 'v').soundFx).toEqual({ preset: 'eco', amount: 40 });
    p = applyOps(p, [{ op: 'updateClip', clipId: 'a', set: { soundFx: { preset: 'abafado', amount: 90 } } }]).project;
    expect(clip(p, 'a').soundFx).toEqual({ preset: 'abafado', amount: 90 });
    expect(parseProject(JSON.parse(JSON.stringify(p))).clips.find((c) => c.id === 'v')).toMatchObject({ soundFx: { preset: 'eco', amount: 40 } });
    p = applyOps(p, [{ op: 'updateClip', clipId: 'v', set: { soundFx: null } }]).project;
    expect(clip(p, 'v').soundFx).toBeUndefined();
    expect(() => applyOps(base(), [{ op: 'updateClip', clipId: 't', set: { soundFx: { preset: 'eco' } } }])).toThrow(/soundFx/);
    expect(() => applyOps(base(), [{ op: 'updateClip', clipId: 'v', set: { soundFx: { preset: 'gato' } } }])).toThrow(/soundFx.preset/);
    expect(() => applyOps(base(), [{ op: 'updateClip', clipId: 'v', set: { soundFx: { amount: 30 } } }])).toThrow(/obrigatório/);
    expect(describeOp({ op: 'updateClip', clipId: 'v', set: { soundFx: { preset: 'robo' } } })).toBe('Efeito de som: Robô');
    expect(describeOp({ op: 'updateClip', clipId: 'v', set: { soundFx: null } })).toBe('Tirar o efeito de som');
  });

  it('dividir deixa o efeito nos dois pedaços; colar efeitos leva o efeito de som; a IA vê o efeito', () => {
    const p = applyOps(base(), [
      { op: 'updateClip', clipId: 'v', set: { soundFx: { preset: 'robo', amount: 80 } } },
      { op: 'splitClip', clipId: 'v', at: 4, newId: 'v2' },
    ]).project;
    expect(clip(p, 'v2').soundFx).toEqual({ preset: 'robo', amount: 80 });
    const pasted = withEffects(clip(p, 'a'), clip(p, 'v')) as MediaClip;
    expect(pasted.soundFx).toEqual({ preset: 'robo', amount: 80 });
    expect(compactClip(clip(p, 'v'), true, p).soundFx).toEqual({ preset: 'robo', amount: 80 });
  });

  it('o plano lê o som com o efeito só no pedaço que tem; a Voz recomendada vem antes; a velocidade no fim', () => {
    let p = applyOps(base(), [
      { op: 'splitClip', clipId: 'v', at: 4, newId: 'v2' },
      { op: 'updateClip', clipId: 'v2', set: { soundFx: { preset: 'esquilo', amount: 60 } } },
      { op: 'setAudio', set: { voice: { on: true } } },
    ]).project;
    const segs = compileAudioPlan(p).segments.filter((s) => s.track === clip(p, 'v').trackId);
    expect(segs).toHaveLength(2);
    expect(segs[0].fx).not.toContain(SOUND_FX_MARK);
    expect(segs[1].fx!.indexOf('afftdn')).toBeLessThan(segs[1].fx!.indexOf(SOUND_FX_MARK));
    expect(segs[1].source).toBe(`/a.mp4#${fxKey(segs[1].fx!)}`);
    // Pedaços de arquivos diferentes na emenda: o som cruza (sem estalo) em vez de emendar seco.
    expect(segs[0].edgeOut.cross).toBe(true);
    p = applyOps(p, [{ op: 'updateClip', clipId: 'v2', set: { speed: 2 } }]).project;
    const fx = clipFxIn(p, clip(p, 'v2'))!;
    expect(splitTempo(fx).tempo).toBe('atempo=2');
    expect(splitTempo(fx).base).toContain(SOUND_FX_MARK);
  });

  it('o trecho já renderizado é refeito quando o efeito de som muda', () => {
    const p0 = base();
    const p1 = applyOps(p0, [{ op: 'updateClip', clipId: 'v', set: { soundFx: { preset: 'eco' } } }]).project;
    expect(rangeKey(p0, 0, 2)).not.toBe(rangeKey(p1, 0, 2));
  });
});

const i16 = (b: Buffer) => new Int16Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 2));
const rmsDb = (a: Int16Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] / 32768) ** 2;
  return 10 * Math.log10(s / a.length);
};
const peakOf = (a: Int16Array) => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  return m / 32768;
};

describe('Efeitos de som (ffmpeg)', () => {
  // Outra "fala" (outra semente) que a usada para medir o atraso, a −20 dB.
  const speech = syllableSignal(6, 4242);
  const src = join(dir, 'fala.pcm');
  writeFileSync(src, Buffer.from(speech.buffer, speech.byteOffset, speech.byteLength));
  const inDb = rmsDb(speech);

  for (const d of SOUND_FX) {
    it(`${d.label}: a fala no lugar, volume parecido e sem estourar`, async () => {
      const chain = soundFxChain({ preset: d.id, amount: d.def })!;
      const out = join(dir, `${d.id}.pcm`);
      await processFx(FFMPEG, src, chain, out);
      const got = i16(readFileSync(out)).subarray(0, speech.length);
      expect(got.length).toBeGreaterThan(speech.length * 0.99);
      // O começo de cada sílaba bate com o original (até 2 ms), mesmo nos que mudam o tom.
      expect(Math.abs(envelopeLag(speech, got))).toBeLessThanOrEqual(96);
      // (A conta fina do volume foi feita com fala de verdade; estas sílabas têm mais grave, que o megafone corta.)
      const diff = rmsDb(got) - inDb;
      expect(diff).toBeGreaterThan(-9);
      expect(diff).toBeLessThan(4);
      expect(peakOf(got)).toBeLessThan(0.97);
    }, 60_000);
  }

  it('o esquilo sai adiantado do rubberband e é atrasado de volta', async () => {
    const chain = soundFxChain({ preset: 'esquilo', amount: 100 })!;
    expect(await fxLatency(FFMPEG, chain)).toBeLessThan(0);
    const out = join(dir, 'esquilo-100.pcm');
    await processFx(FFMPEG, src, chain, out);
    expect(Math.abs(envelopeLag(speech, i16(readFileSync(out)).subarray(0, speech.length)))).toBeLessThanOrEqual(96);
  }, 60_000);

  it('o Ouvir (um pedacinho processado na hora) soa igual ao arquivo inteiro', async () => {
    const chain = soundFxChain({ preset: 'robo', amount: 100 })!;
    const whole = join(dir, 'robo-inteiro.pcm');
    await processFx(FFMPEG, src, chain, whole);
    const from = 2 * 48000;
    const n = 2 * 48000;
    const piece = Buffer.from(speech.buffer, speech.byteOffset + from * 4, n * 4);
    const sample = i16(await processFxBuffer(FFMPEG, piece, chain));
    const ref = i16(readFileSync(whole)).subarray(from * 2, (from + n) * 2);
    expect(Math.abs(envelopeLag(ref, sample.subarray(0, ref.length)))).toBeLessThanOrEqual(48);
    expect(Math.abs(rmsDb(sample.subarray(0, ref.length)) - rmsDb(ref))).toBeLessThan(1.5);
  }, 60_000);

  it('na exportação, o efeito Telefone tira o grave só do pedaço que tem o efeito', async () => {
    const file = join(dir, 'tom.mp4');
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=4', '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*80*t)+0.1*sin(2*PI*1000*t):s=48000:d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', file]);
    const p0: Project = applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'm', path: file, name: 't', duration: 4, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: 4, in: 0 } },
      { op: 'splitClip', clipId: 'v', at: 2, newId: 'v2' },
    ]).project;
    p0.settings = { width: 64, height: 64, fps: 30 };
    const p1 = applyOps(p0, [{ op: 'updateClip', clipId: 'v2', set: { soundFx: { preset: 'telefone', amount: 100 } } }]).project;
    const out = join(dir, 'telefone.mp4');
    expect((await exportWithAudio(p1, out, Buffer.alloc(64 * 64 * 4, 90))).code).toBe(0);
    const band = (from: number, af: string) => {
      const r = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-ss', String(from), '-t', '1.5', '-i', out, '-af', `${af},astats=metadata=0:measure_overall=RMS_level:measure_perchannel=0`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
      return Number(/RMS level dB:\s*(-?[\d.]+|-inf)/.exec(r)?.[1] ?? NaN);
    };
    const low = 'lowpass=f=120,lowpass=f=120';
    const mid = 'highpass=f=700,highpass=f=700';
    // Antes do corte, o grave (80 Hz) está lá; depois, quase some. O 1 kHz fica nos dois.
    expect(band(0.2, low) - band(2.3, low)).toBeGreaterThan(15);
    expect(Math.abs(band(0.2, mid) - band(2.3, mid))).toBeLessThan(4);
  }, 90_000);
});
