import { describe, expect, it } from 'vitest';
import { READY_SOUNDS, renderSound, SOUND_RATE, soundWav } from '../src/core/audio/sounds';
import { mergeTone, normalizeTone, toneChain, toneErrors, toneThenFx } from '../src/core/audio/tone';
import { soundFxChain, SOUND_FX_MARK } from '../src/core/audio/soundFx';
import { BEAT_RATE, BeatFinder, beatsOnTimeline, doubleBeats, halveBeats, normalizeBeats, tempoOf } from '../src/core/beats';
import { parseSounds, publicSound, soundExtension, soundFileName, soundsRequest } from '../src/core/stockSounds';
import { createProject, parseProject, type Project } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { compileAudioPlan } from '../src/core/audio/plan';
import { beatEdges, groupMagnet, snapNeedle } from '../src/renderer/timelineLogic';

const apply = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const song = () =>
  apply(createProject(), [
    { op: 'addMedia', media: { id: 'm', path: '/musica.mp3', name: 'musica.mp3', duration: 20, width: 0, height: 0, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'audio', id: 'c', mediaId: 'm', start: 2, in: 1, duration: 10 } },
  ]);

describe('sons prontos', () => {
  it('cada um: no tamanho, sempre igual, sem estourar e com o momento forte onde diz', () => {
    for (const d of READY_SOUNDS) {
      const a = renderSound(d.id)!;
      expect(a.left.length, d.id).toBe(Math.round(d.secs * SOUND_RATE));
      let peak = 0;
      const win = SOUND_RATE / 20;
      let loud = 0;
      let at = 0;
      let sum = 0;
      for (let i = 0; i < a.left.length; i++) {
        const v = a.left[i] ** 2 + a.right[i] ** 2;
        if (!Number.isFinite(v)) throw new Error(`${d.id}: número inválido`);
        peak = Math.max(peak, Math.abs(a.left[i]), Math.abs(a.right[i]));
        sum += v;
        if (i >= win) sum -= a.left[i - win] ** 2 + a.right[i - win] ** 2;
        if (sum > loud) {
          loud = sum;
          at = i - win / 2;
        }
      }
      expect(peak, d.id).toBeLessThan(0.9);
      expect(peak, d.id).toBeGreaterThan(0.05);
      if (d.hit) expect(Math.abs(at / SOUND_RATE - d.hit), d.id).toBeLessThan(0.12);
      // De fundo: a emenda do fim com o começo não estala (a diferença é do tamanho das outras).
      if (d.loop) expect(Math.abs(a.left[0] - a.left[a.left.length - 1]), d.id).toBeLessThan(peak);
    }
    expect(renderSound('batida')!.left).toEqual(renderSound('batida')!.left);
    expect(new Set(READY_SOUNDS.map((d) => d.label)).size).toBe(READY_SOUNDS.length);
  });

  it('o WAV tem o cabeçalho certo', () => {
    const w = soundWav('pop')!;
    const v = new DataView(w.buffer);
    expect(String.fromCharCode(...w.slice(0, 4), ...w.slice(8, 12))).toBe('RIFFWAVE');
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint32(40, true)]).toEqual([2, 48000, w.length - 44]);
    expect(soundWav('nao-existe')).toBeNull();
  });
});

describe('equalizador e tom', () => {
  it('guarda só o que muda o som', () => {
    expect(normalizeTone({ low: 0, cutLow: 20, cutHigh: 20000, pitch: 0 })).toBeNull();
    expect(normalizeTone({ low: 6, pitch: -40, x: 1 })).toEqual({ low: 6, pitch: -24 });
    expect(mergeTone({ low: 6, pitch: 2 }, { low: null })).toEqual({ pitch: 2 });
    expect(mergeTone({ low: 6 }, null)).toBeNull();
    expect(toneErrors({ low: 30, grave: 1 })).toHaveLength(2);
  });

  it('a marca de efeito aparece uma vez só, no começo, quando há tom', () => {
    const tone = toneChain({ low: 3, pitch: -4 })!;
    const fx = soundFxChain({ preset: 'eco', amount: 70 })!;
    expect(tone.startsWith(SOUND_FX_MARK)).toBe(true);
    expect(toneThenFx(tone, fx)!.split(SOUND_FX_MARK)).toHaveLength(2);
    // Sem tom, a marca é a do efeito.
    expect(toneThenFx(toneChain({ low: 3 }), fx)!.split(SOUND_FX_MARK)).toHaveLength(2);
    expect(toneThenFx(null, null)).toBeNull();
  });

  it('entra na cadeia do pedaço, vai e volta do arquivo e sai com null', () => {
    const p = apply(song(), [{ op: 'updateClip', clipId: 'c', set: { tone: { low: 6, cutHigh: 1400 } } }]);
    expect(compileAudioPlan(p).segments[0].fx).toMatch(/lowpass=f=1400.*bass=g=6/);
    expect(parseProject(JSON.parse(JSON.stringify(p))).clips.find((c) => c.id === 'c')).toMatchObject({ tone: { low: 6, cutHigh: 1400 } });
    const off = apply(p, [{ op: 'updateClip', clipId: 'c', set: { tone: null } }]);
    expect(compileAudioPlan(off).segments[0].fx).toBeNull();
    expect(() => applyOps(p, [{ op: 'updateClip', clipId: 'c', set: { tone: { low: 99 } } }])).toThrow();
  });
});

describe('batidas', () => {
  const clicks = (bpm: number, secs: number, off: number) => {
    const a = new Float32Array(secs * BEAT_RATE);
    for (let t = off; t < secs - 0.2; t += 60 / bpm) for (let i = 0; i < 1200; i++) a[Math.round(t * BEAT_RATE) + i] += Math.sin((2 * Math.PI * 70 * i) / BEAT_RATE) * Math.exp(-i / 300);
    return a;
  };
  it('acha o andamento e cada batida, com o som chegando em pedaços', () => {
    for (const [bpm, off] of [[120, 0.5], [97, 0.31]]) {
      const f = new BeatFinder();
      const a = clicks(bpm, 20, off);
      for (let i = 0; i < a.length; i += 5003) f.push(a.subarray(i, i + 5003));
      const r = f.finish()!;
      expect(Math.abs(r.bpm - bpm)).toBeLessThan(0.5);
      const err = r.times.map((t) => Math.abs((t - off) / (60 / bpm) - Math.round((t - off) / (60 / bpm))) * (60 / bpm));
      expect(Math.max(...err)).toBeLessThan(0.02);
      expect(r.times.length).toBeGreaterThan((20 * bpm) / 60 - 5);
    }
  });
  it('silêncio e som contínuo não têm batida', () => {
    const quiet = new BeatFinder();
    quiet.push(new Float32Array(BEAT_RATE * 8));
    expect(quiet.finish()).toBeNull();
    const tone = new BeatFinder();
    tone.push(Float32Array.from({ length: BEAT_RATE * 8 }, (_, i) => Math.sin(i * 0.1) * 0.5));
    expect(tone.finish()).toBeNull();
  });
  it('metade, dobro, limpeza e o andamento', () => {
    const t = [1, 1.5, 2, 2.5, 3];
    expect(halveBeats(t)).toEqual([1, 2, 3]);
    expect(doubleBeats([1, 2])).toEqual([1, 1.5, 2]);
    expect(tempoOf(t)).toBe(120);
    expect(normalizeBeats([3, 1, 1.001, -2, 'x', 99], 10)).toEqual([1, 3]);
  });
  it('na linha do tempo seguem o corte e a velocidade, puxam o ímã e servem para enfileirar camadas', () => {
    let p = apply(song(), [{ op: 'setBeats', mediaId: 'm', beats: [0.5, 1, 2, 3, 4, 5, 6] }]);
    expect(beatsOnTimeline(p).map((b) => b.t)).toEqual([2, 3, 4, 5, 6, 7]);
    p = apply(p, [
      { op: 'addClip', clip: { kind: 'title', id: 'a', text: 'A', start: 3.1, duration: 1 } },
      { op: 'addClip', clip: { kind: 'title', id: 'b', text: 'B', start: 0, duration: 1 } },
    ]);
    const lined = apply(p, [{ op: 'arrange', clipIds: ['a', 'b'], beats: 2 }]);
    expect(lined.clips.filter((c) => c.kind === 'title').map((c) => c.start)).toEqual([3, 5]);
    expect(() => applyOps(p, [{ op: 'arrange', clipIds: ['a', 'b'], beats: 12 }])).toThrow();
    const edges = beatEdges(p, new Set(['a']), 100);
    expect(snapNeedle([0], 4.05, 0.08, 30, false, [], 0.12, edges)).toEqual({ t: 4, stuck: 'edge' });
    expect(groupMagnet({ clips: [{ id: 'a', start: 3.1, duration: 1 }] }, new Set(['a']), 0.85, 9, 0.08, false, 0.12, edges).dt).toBeCloseTo(0.9, 5);
    // A música que anda não gruda nas batidas dela mesma; de longe, com as batidas grudadas na tela, o ímã descansa.
    expect(beatEdges(p, new Set(['c']), 100)).toEqual([]);
    expect(beatEdges(p, new Set(), 5)).toEqual([]);
  });
});

describe('sons da internet', () => {
  const json = {
    results: [
      { id: 'abc-1', title: 'Chuva no telhado', url: 'https://cdn.exemplo.org/a/chuva.mp3', creator: 'Ana', license: 'by', license_version: '4.0', attribution: '"Chuva" by Ana is licensed under CC BY 4.0.', duration: 61_500, category: 'sound_effect', filetype: 'mp3', foreign_landing_url: 'https://exemplo.org/1' },
      { id: 'abc-2', title: 'Livre', url: 'https://cdn.exemplo.org/b?id=2', creator: 'Bia', license: 'cc0', license_version: '1.0', attribution: 'x', duration: null, category: 'music', genres: ['ambient', 3] },
      { id: 'abc-3', title: 'Sem https', url: 'ftp://x/y.mp3' },
      { title: 'sem id' },
    ],
  };
  it('a busca pede só o que pode ser usado e cortado em vídeo comercial', () => {
    const u = new URL(soundsRequest('chuva', { kind: 'sound_effect', perPage: 90 }, '1.2.3').url);
    expect(u.origin + u.pathname).toBe('https://api.openverse.org/v1/audio/');
    expect(Object.fromEntries(u.searchParams)).toEqual({ q: 'chuva', page_size: '20', license_type: 'commercial,modification', mature: 'false', category: 'sound_effect' });
  });
  it('lê a resposta: o crédito só quando a licença pede, a duração em segundos, sem endereço para a tela', () => {
    const [a, b, ...rest] = parseSounds(json);
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ id: 'openverse:abc-1', license: 'CC BY 4.0', credit: '"Chuva" by Ana is licensed under CC BY 4.0.', secs: 61.5, ext: 'mp3' });
    expect(b).toMatchObject({ license: 'uso livre, sem crédito', secs: 0, genres: ['ambient'], ext: 'mp3' });
    expect(b.credit).toBeUndefined();
    expect(publicSound(a)).not.toHaveProperty('downloadUrl');
    expect(soundFileName(a)).toBe('chuva-no-telhado-abc-1.mp3');
    expect(soundExtension('', 'https://x.org/a', 'audio/ogg')).toBe('ogg');
    expect(parseSounds({ erro: 1 })).toEqual([]);
  });
});
