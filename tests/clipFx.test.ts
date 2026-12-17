// Efeito dentro do clipe (só nele, num trecho) e as faixas "por fora" (Efeitos em cima de tudo, Efeitos de som em cima
// dos sons): o trecho acompanha o clipe ao aparar/cortar/acelerar, o desenho só no clipe e só no trecho, o plano do som
// em pedaços e o ffmpeg de verdade com dois efeitos juntos.
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compactClip } from '../src/core/api';
import { clipFxParts, compileAudioPlan, sfxBlocks } from '../src/core/audio/plan';
import { SOUND_FX_MARK, soundFxChains } from '../src/core/audio/soundFx';
import { cleanSpan, fxActiveAt, fxSpan, retimeFx, splitFx } from '../src/core/clipFx';
import { createProject, findClip, type MediaClip, parseProject, type Project, TRACK_ORDER, type VideoClip } from '../src/core/model';
import { applyOps, describeOp, type Op } from '../src/core/operations';
import { clipFxAt } from '../src/core/render';
import { processFx } from '../src/main/audioFx';
import { exportWithAudio, FFMPEG } from './audioHelpers';

const dir = mkdtempSync(join(tmpdir(), 'diretor-fx-clipe-'));

function base(): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm', path: '/a.mp4', name: 'a', duration: 20, width: 64, height: 64, hasAudio: true } },
    { op: 'addMedia', media: { id: 'mus', path: '/m.mp3', name: 'm', duration: 20, width: 0, height: 0, hasAudio: true } },
    { op: 'addMedia', media: { id: 'img', path: '/i.png', name: 'i', duration: 0, width: 64, height: 64, hasAudio: false, still: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: 10, in: 0 } },
    { op: 'addClip', clip: { kind: 'audio', id: 'a', mediaId: 'mus', start: 0, duration: 10 } },
    { op: 'addClip', clip: { kind: 'title', id: 't', text: 'oi', start: 0, duration: 2 } },
    { op: 'addClip', clip: { kind: 'image', id: 'i', mediaId: 'img', start: 1, duration: 4 } },
  ]).project;
}
const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const vfx = (p: Project, id: string) => (findClip(p, id) as VideoClip).videoFx;
const sfx = (p: Project, id: string) => (findClip(p, id) as MediaClip).soundFx;

type Fx = { preset: string; from?: number; to?: number };
const fx = (o: Fx): Fx => o;

describe('trecho do efeito dentro do clipe', () => {
  it('fxSpan, cleanSpan, retime e split', () => {
    expect(fxSpan({}, 10)).toEqual([0, 10]);
    expect(fxSpan({ from: 2, to: 4 }, 10)).toEqual([2, 4]);
    expect(fxActiveAt({ from: 2, to: 4 }, 10, 1.9)).toBe(false);
    expect(fxActiveAt({ from: 2, to: 4 }, 10, 3)).toBe(true);
    expect(fxActiveAt({ from: 2, to: 4 }, 10, 4)).toBe(false);
    // 0 e o fim não cortam nada (somem); pequeno demais, o efeito sai.
    expect(cleanSpan(0, 10, 10)).toEqual({});
    expect(cleanSpan(2, 10, 10)).toEqual({ from: 2 });
    expect(cleanSpan(2, 2.01, 10)).toBe(null);
    // O clipe inteiro continua inteiro; o trecho anda com o conteúdo e sai se ficou fora.
    expect(retimeFx(fx({ preset: 'x' }), 10, 5, (t) => t / 2)).toEqual({ preset: 'x' });
    expect(retimeFx(fx({ preset: 'x', from: 2, to: 4 }), 10, 5, (t) => t / 2)).toEqual({ preset: 'x', from: 1, to: 2 });
    expect(retimeFx(fx({ preset: 'x', from: 2, to: 4 }), 10, 6, (t) => t - 4)).toBe(null);
    expect(splitFx(fx({ preset: 'x', from: 2, to: 6 }), 10, 4)).toEqual({ left: { preset: 'x', from: 2 }, right: { preset: 'x', to: 2 } });
    expect(splitFx(fx({ preset: 'x', from: 2, to: 4 }), 10, 5)).toEqual({ left: { preset: 'x', from: 2, to: 4 }, right: null });
  });

  it('videoFx: põe no vídeo e na imagem (não no texto), com trecho, força e tira; o projeto salvo guarda', () => {
    let p = run(base(), [{ op: 'updateClip', clipId: 'v', set: { videoFx: { preset: 'vhs-gasta', from: 6, to: 10 } } }]);
    expect(vfx(p, 'v')).toMatchObject({ preset: 'vhs-gasta', amount: 100, from: 6 });
    expect(vfx(p, 'v')!.to).toBeUndefined();
    p = run(p, [{ op: 'updateClip', clipId: 'v', set: { videoFx: { amount: 40 } } }]);
    expect(vfx(p, 'v')).toMatchObject({ preset: 'vhs-gasta', amount: 40, from: 6 });
    p = run(p, [{ op: 'updateClip', clipId: 'i', set: { videoFx: { preset: 'glitch-leve' } } }]);
    expect((findClip(p, 'i') as { videoFx?: unknown }).videoFx).toMatchObject({ preset: 'glitch-leve' });
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(vfx(back, 'v')).toMatchObject({ preset: 'vhs-gasta', amount: 40, from: 6 });
    expect(compactClip(findClip(p, 'v')!, false, p).videoFx).toMatchObject({ preset: 'vhs-gasta', amount: 40, from: 6 });
    expect(describeOp({ op: 'updateClip', clipId: 'v', set: { videoFx: { preset: 'vhs-gasta' } } })).toMatch(/VHS/i);
    p = run(p, [{ op: 'updateClip', clipId: 'v', set: { videoFx: null } }]);
    expect(vfx(p, 'v')).toBeUndefined();
    expect(() => run(base(), [{ op: 'updateClip', clipId: 't', set: { videoFx: { preset: 'vhs-gasta' } } }])).toThrow(/videoFx/);
    expect(() => run(base(), [{ op: 'updateClip', clipId: 'v', set: { videoFx: { preset: 'nada' } } }])).toThrow(/videoFx/);
    expect(() => run(base(), [{ op: 'updateClip', clipId: 'v', set: { videoFx: { preset: 'vhs-gasta', from: 8, to: 3 } } }])).toThrow();
    expect(() => run(base(), [{ op: 'updateClip', clipId: 'v', set: { videoFx: { amount: 30 } } }])).toThrow(/preset/);
  });

  it('o trecho acompanha o conteúdo: aparar, cortar e mudar a velocidade', () => {
    const p0 = run(base(), [
      { op: 'updateClip', clipId: 'v', set: { videoFx: { preset: 'vhs-gasta', from: 6, to: 8 }, soundFx: { preset: 'eco', from: 6, to: 8 } } },
    ]);
    // Aparar 2 s do começo: o mesmo pedaço do vídeo fica 2 s mais cedo no clipe.
    let p = run(p0, [{ op: 'trimClip', clipId: 'v', edge: 'start', delta: 2, ripple: false }]);
    expect(vfx(p, 'v')).toMatchObject({ from: 4, to: 6 });
    expect(sfx(p, 'v')).toMatchObject({ from: 4, to: 6 });
    // Cortar no 7: o efeito fica nos dois lados, cada um com o pedaço dele.
    p = run(p0, [{ op: 'splitClip', clipId: 'v', at: 7, newId: 'v2' }]);
    expect(vfx(p, 'v')).toMatchObject({ from: 6 });
    expect(vfx(p, 'v')!.to).toBeUndefined();
    expect(vfx(p, 'v2')).toMatchObject({ to: 1 });
    expect(vfx(p, 'v2')!.from).toBeUndefined();
    // Cortar fora do trecho: só um lado fica com o efeito.
    p = run(p0, [{ op: 'splitClip', clipId: 'v', at: 3, newId: 'v2' }]);
    expect(vfx(p, 'v')).toBeUndefined();
    expect(vfx(p, 'v2')).toMatchObject({ from: 3, to: 5 });
    // 2× mais rápido: tudo na metade.
    p = run(p0, [{ op: 'updateClip', clipId: 'v', set: { speed: 2 } }]);
    expect(vfx(p, 'v')).toMatchObject({ from: 3, to: 4 });
    expect(sfx(p, 'v')).toMatchObject({ from: 3, to: 4 });
    // Aparar o fim para dentro do trecho: o trecho encolhe até o fim novo; aparar antes dele: o efeito sai.
    p = run(p0, [{ op: 'trimClip', clipId: 'v', edge: 'end', delta: -3, ripple: false }]);
    expect(vfx(p, 'v')).toMatchObject({ from: 6 });
    expect(vfx(p, 'v')!.to).toBeUndefined();
    p = run(p0, [{ op: 'trimClip', clipId: 'v', edge: 'end', delta: -5, ripple: false }]);
    expect(vfx(p, 'v')).toBeUndefined();
  });

  it('desenho: o efeito vale só no clipe e só no trecho', () => {
    const p = run(base(), [{ op: 'updateClip', clipId: 'v', set: { videoFx: { preset: 'vhs-gasta', from: 6, to: 8 } } }]);
    const v = findClip(p, 'v')!;
    expect(clipFxAt(p, v, 5)).toBe(null);
    expect(clipFxAt(p, v, 7)).not.toBe(null);
    expect(clipFxAt(p, v, 8.5)).toBe(null);
    expect(clipFxAt(p, findClip(p, 'i')!, 2)).toBe(null);
  });
});

describe('faixas por fora', () => {
  it('projeto novo: Efeitos depois das legendas (em cima de tudo) e Efeitos de som em cima dos sons', () => {
    const kinds = createProject().tracks.map((t) => t.kind);
    expect(kinds).toEqual([...TRACK_ORDER]);
    expect(kinds.indexOf('effects')).toBeGreaterThan(kinds.indexOf('captions'));
    expect(kinds.indexOf('sfx')).toBeLessThan(kinds.indexOf('voice'));
    // Um projeto antigo ganha a faixa Efeitos de som.
    const old = createProject();
    old.tracks = old.tracks.filter((t) => t.kind !== 'sfx');
    expect(parseProject(JSON.parse(JSON.stringify(old))).tracks.some((t) => t.kind === 'sfx')).toBe(true);
  });

  it('addSoundEffect: bloco na faixa Efeitos de som, troca de modelo, força e erros', () => {
    let p = run(base(), [{ op: 'addSoundEffect', effect: 'eco', at: 2, duration: 3, id: 'b' }]);
    const b = findClip(p, 'b')!;
    expect(b).toMatchObject({ kind: 'sfx', start: 2, duration: 3, soundFx: { preset: 'eco', amount: 70 } });
    expect(p.tracks.find((t) => t.id === b.trackId)?.kind).toBe('sfx');
    p = run(p, [{ op: 'updateClip', clipId: 'b', set: { soundFx: { preset: 'robo' } } }]);
    expect(findClip(p, 'b')).toMatchObject({ soundFx: { preset: 'robo', amount: 100 }, name: 'Robô' });
    p = run(p, [{ op: 'updateClip', clipId: 'b', set: { start: 4, duration: 2 } }]);
    expect(findClip(p, 'b')).toMatchObject({ start: 4, duration: 2 });
    expect(compactClip(findClip(p, 'b')!, false, p).soundFx).toMatchObject({ preset: 'robo' });
    expect(() => run(base(), [{ op: 'addSoundEffect', effect: 'gato' }])).toThrow();
    expect(() => run(p, [{ op: 'updateClip', clipId: 'b', set: { soundFx: { preset: 'eco', from: 1 } } }])).toThrow();
    expect(() => run(p, [{ op: 'updateClip', clipId: 'b', set: { soundFx: null } }])).toThrow(/removeClip/);
    expect(() => run(p, [{ op: 'updateClip', clipId: 'b', set: { text: 'x' } as never }])).toThrow();
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(findClip(back, 'b')).toMatchObject({ kind: 'sfx', soundFx: { preset: 'robo' } });
  });

  it('plano do som: o efeito de dentro só no trecho, o bloco por cima pega o vídeo e a música', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 'v', set: { soundFx: { preset: 'robo', from: 2, to: 4 } } },
      { op: 'addSoundEffect', effect: 'eco', at: 3, duration: 4, id: 'b' },
    ]);
    const v = findClip(p, 'v') as MediaClip;
    const parts = clipFxParts(v, sfxBlocks(p)).map((x) => [x.tl0 / 48000, (x.tl0 + x.n) / 48000, x.fx.map((f) => f.preset)]);
    expect(parts).toEqual([
      [0, 2, []],
      [2, 3, ['robo']],
      [3, 4, ['robo', 'eco']],
      [4, 7, ['eco']],
      [7, 10, []],
    ]);
    const plan = compileAudioPlan(p);
    const segs = (id: string) => plan.segments.filter((s) => s.clipId === id);
    // Cinco pedaços do vídeo, dois arquivos com efeito (robô; robô+eco; eco) e o original nos lados.
    expect(segs('v')).toHaveLength(5);
    expect(new Set(segs('v').map((s) => s.source)).size).toBe(4);
    expect(segs('v')[0].source).toBe('/a.mp4');
    expect(segs('v')[4].source).toBe('/a.mp4');
    // O pedaço do meio lê o arquivo do mesmo ponto: o som não pula.
    for (const s of segs('v')) expect(s.src0).toBe(s.tl0);
    // A música também passa pelo eco do bloco (3 s a 7 s).
    expect(segs('a').map((s) => s.source !== '/m.mp3')).toEqual([false, true, false]);
    // Bloco na faixa escondida ou muda: não vale.
    const off = run(p, [{ op: 'updateTrack', trackId: findClip(p, 'b')!.trackId, set: { muted: true } }]);
    expect(compileAudioPlan(off).segments.filter((s) => s.clipId === 'a')).toHaveLength(1);
  });

  it('duas cadeias juntas: a marca só na primeira e os nomes internos sem repetir', () => {
    const c = soundFxChains([
      { preset: 'eco', amount: 70 },
      { preset: 'salao', amount: 80 },
    ])!;
    expect(c.startsWith(SOUND_FX_MARK)).toBe(true);
    expect(c.split(SOUND_FX_MARK).length).toBe(2);
    expect(c).toMatch(/\[sfx1_/);
    expect(soundFxChains([null, undefined])).toBe(null);
  });

  it('ffmpeg de verdade: eco e salão juntos no mesmo pedaço', async () => {
    const src = join(dir, 'tom.pcm');
    spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*440*t)*lt(mod(t\\,1)\\,0.3):s=48000:d=3', '-ac', '2', '-f', 's16le', src]);
    const chain = soundFxChains([
      { preset: 'eco', amount: 70 },
      { preset: 'salao', amount: 80 },
    ])!;
    const out = join(dir, 'eco-salao.pcm');
    await processFx(FFMPEG, src, chain, out);
    const r = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', out, '-af', 'astats=metadata=0:measure_overall=RMS_level:measure_perchannel=0', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    expect(Number(/RMS level dB:\s*(-?[\d.]+)/.exec(r)?.[1])).toBeGreaterThan(-40);
  }, 60_000);

  it('exportação: o efeito de dentro (Telefone) só no trecho, sem dividir o clipe', async () => {
    const file = join(dir, 'tom.mp4');
    spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=30:duration=4', '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*80*t)+0.1*sin(2*PI*1000*t):s=48000:d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', file]);
    const p: Project = run(createProject(), [
      { op: 'addMedia', media: { id: 'm', path: file, name: 't', duration: 4, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: 4, in: 0 } },
      { op: 'updateClip', clipId: 'v', set: { soundFx: { preset: 'telefone', amount: 100, from: 2 } } },
    ]);
    p.settings = { width: 64, height: 64, fps: 30 };
    expect(p.clips.filter((c) => c.kind === 'video')).toHaveLength(1);
    const out = join(dir, 'telefone-trecho.mp4');
    expect((await exportWithAudio(p, out, Buffer.alloc(64 * 64 * 4, 90))).code).toBe(0);
    const band = (from: number, af: string) => {
      const r = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-ss', String(from), '-t', '1.5', '-i', out, '-af', `${af},astats=metadata=0:measure_overall=RMS_level:measure_perchannel=0`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
      return Number(/RMS level dB:\s*(-?[\d.]+|-inf)/.exec(r)?.[1] ?? NaN);
    };
    const low = 'lowpass=f=120,lowpass=f=120';
    expect(band(0.2, low) - band(2.3, low)).toBeGreaterThan(15);
  }, 90_000);
});
