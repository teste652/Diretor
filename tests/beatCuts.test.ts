import { describe, expect, it } from 'vitest';
import { BEAT_RATE, BeatFinder, beatsOnTimeline, doubleForce, halveBeats, normalizeForce, strongBeats } from '../src/core/beats';
import { planBeatCuts } from '../src/core/beatCuts';
import { createProject, parseProject, type Project } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';

const apply = (p: Project, ops: Op[]) => applyOps(p, ops).project;

/** Música de 30 s na faixa Música (batida a cada 0,5 s a partir de 0,25) e três vídeos de 10 s de arquivo, colados. */
function cena(): Project {
  const beats = Array.from({ length: 58 }, (_, i) => 0.25 + i * 0.5);
  // Uma forte a cada 4, a partir da terceira (0-based 2): 1,25 s, 3,25 s...
  const force = beats.map((_, i) => (i % 4 === 2 ? 0.9 : 0.3));
  return apply(createProject(), [
    { op: 'addMedia', media: { id: 'm', path: '/musica.mp3', name: 'musica.mp3', duration: 30, width: 0, height: 0, hasAudio: true } },
    { op: 'addMedia', media: { id: 'v', path: '/v.mp4', name: 'v.mp4', duration: 10, width: 1920, height: 1080, hasAudio: false } },
    { op: 'addMedia', media: { id: 'curto', path: '/c.mp4', name: 'c.mp4', duration: 1.3, width: 1920, height: 1080, hasAudio: false } },
    { op: 'addClip', clip: { kind: 'audio', id: 'som', mediaId: 'm', start: 0, in: 0, duration: 30 } },
    { op: 'addClip', clip: { kind: 'video', id: 'a', mediaId: 'v', start: 0, in: 0, duration: 3 } },
    { op: 'addClip', clip: { kind: 'video', id: 'b', mediaId: 'v', start: 3, in: 2, duration: 1.1 } },
    { op: 'addClip', clip: { kind: 'video', id: 'c', mediaId: 'curto', start: 4.1, in: 0, duration: 1.3 } },
    { op: 'addClip', clip: { kind: 'video', id: 'd', mediaId: 'v', start: 5.4, in: 0, duration: 4 } },
    { op: 'addClip', clip: { kind: 'title', id: 't', text: 'Fim', start: 9.4, duration: 1 } },
    { op: 'setBeats', mediaId: 'm', beats, force },
  ]);
}
const spans = (p: Project) => Object.fromEntries(p.clips.filter((c) => c.kind === 'video' || c.kind === 'title').map((c) => [c.id, [c.start, +(c.start + c.duration).toFixed(3)]]));

describe('batidas fortes', () => {
  it('vêm da força guardada, e sem diferença de som nenhuma é forte', () => {
    expect(strongBeats([0.3, 0.3, 0.9, 0.3, 0.3, 0.3, 0.9, 0.3], 8)).toEqual([false, false, true, false, false, false, true, false]);
    expect(strongBeats([0.5, 0.52, 0.55, 0.5, 0.51, 0.5], 6).some(Boolean)).toBe(false);
    expect(strongBeats(undefined, 6).some(Boolean)).toBe(false);
    expect(strongBeats([0.1, 0.9], 3).some(Boolean)).toBe(false);
  });
  it('a força acompanha as batidas no projeto e some quando não bate com elas', () => {
    const p = cena();
    const m = p.media.find((x) => x.id === 'm')!;
    expect(m.beatForce).toHaveLength(m.beats!.length);
    expect(beatsOnTimeline(p).filter((b) => b.strong).map((b) => b.t).slice(0, 3)).toEqual([1.25, 3.25, 5.25]);
    expect(parseProject(JSON.parse(JSON.stringify(p))).media.find((x) => x.id === 'm')!.beatForce).toEqual(m.beatForce);
    // Batidas novas sem força: a antiga não fica.
    expect(apply(p, [{ op: 'setBeats', mediaId: 'm', beats: [1, 2, 3] }]).media.find((x) => x.id === 'm')!.beatForce).toBeUndefined();
    // Força de outro tamanho: fica sem.
    expect(apply(p, [{ op: 'setBeats', mediaId: 'm', beats: [1, 2, 3], force: [1, 0] }]).media.find((x) => x.id === 'm')!.beatForce).toBeUndefined();
    expect(() => applyOps(p, [{ op: 'setBeats', mediaId: 'm', beats: [1, 2], force: [2, 0] }])).toThrow();
    expect(normalizeForce([0.2, 0.333], [1, 2])).toEqual([0.2, 0.33]);
    expect(halveBeats([0.1, 0.9, 0.2, 0.8])).toEqual([0.1, 0.2]);
    expect(doubleForce([0.9, 0.4])).toEqual([0.9, 0, 0.4]);
  });
  it('medida no som: o bumbo grave pesa mais que o estalo agudo', () => {
    // 120 por minuto: bumbo (60 Hz) nos tempos 1 e 3, estalo agudo curto nos tempos 2 e 4.
    const secs = 16;
    const pcm = new Float32Array(BEAT_RATE * secs);
    for (let b = 0; b * 0.5 < secs - 0.5; b++) {
      const at = Math.round(b * 0.5 * BEAT_RATE);
      const kick = b % 2 === 0;
      for (let i = 0; i < BEAT_RATE * 0.12; i++) {
        const env = Math.exp(-i / (BEAT_RATE * (kick ? 0.05 : 0.012)));
        pcm[at + i] += kick ? Math.sin((2 * Math.PI * 60 * i) / BEAT_RATE) * 0.8 * env : (((i * 7919) % 97) / 48.5 - 1) * 0.35 * env;
      }
    }
    const f = new BeatFinder();
    f.push(pcm);
    const r = f.finish()!;
    expect(r).not.toBeNull();
    expect(r.force).toHaveLength(r.times.length);
    const strong = strongBeats(r.force, r.times.length);
    const onKick = (t: number) => Math.abs(((t + 0.5) % 1) - 0.5) < 0.08;
    const marked = r.times.filter((_, i) => strong[i]);
    expect(marked.length).toBeGreaterThan(r.times.length / 4);
    expect(marked.filter(onKick).length / marked.length).toBeGreaterThan(0.9);
  });
});

describe('cortar na batida', () => {
  it('cada vídeo dura 2 batidas, um atrás do outro; o que vem depois acompanha e a música fica', () => {
    const p = cena();
    const plan = planBeatCuts(p, ['d', 'a', 'b', 'c'], 2);
    expect(plan).toMatchObject({ cut: 4, short: [], skipped: [] });
    const q = apply(p, [{ op: 'beatCut', clipIds: ['a', 'b', 'c', 'd'], every: 2 }]);
    // "a" começa em 0 (batida mais perto: 0,25) e vai até 1,25; os outros seguem colados, de 1 em 1 s.
    expect(spans(q)).toEqual({ a: [0, 1.25], b: [1.25, 2.25], c: [2.25, 3.25], d: [3.25, 4.25], t: [4.25, 5.25] });
    expect(q.clips.find((c) => c.id === 'som')).toMatchObject({ start: 0, duration: 30 });
    // Um passo só: os mesmos aparos, um por um, dão no mesmo.
    expect(spans(apply(p, plan.ops))).toEqual(spans(q));
  });
  it('arquivo que acaba antes fica com as batidas que cabem, e o seguinte continua na batida', () => {
    const p = cena();
    const plan = planBeatCuts(p, ['a', 'b', 'c', 'd'], 4);
    expect(plan.short).toEqual(['c']);
    const q = apply(p, plan.ops);
    // "c" só tem 1,3 s de arquivo: 2 batidas (1 s) em vez de 4.
    expect(spans(q)).toMatchObject({ a: [0, 2.25], b: [2.25, 4.25], c: [4.25, 5.25], d: [5.25, 7.25] });
  });
  it('nas fortes: cada corte cai numa batida forte', () => {
    const q = apply(cena(), [{ op: 'beatCut', clipIds: ['a', 'b', 'd'], every: 'strong' }]);
    const s = spans(q);
    expect([s.a[1], s.b[1]]).toEqual([1.25, 3.25]);
    // "c" não foi escolhido: fica com o tamanho dele, e "d" (que começa fora da batida) vai até a forte seguinte.
    expect(s.c).toEqual([3.25, 4.55]);
    expect(s.d).toEqual([4.55, 5.25]);
  });
  it('sem batidas, sem vídeos ou com número fora, diz por quê', () => {
    const p = cena();
    expect(planBeatCuts(apply(p, [{ op: 'setBeats', mediaId: 'm', beats: null }]), ['a'], 1).error).toMatch(/Achar batidas/);
    expect(planBeatCuts(p, ['t'], 1).error).toMatch(/vídeos/);
    expect(() => applyOps(p, [{ op: 'beatCut', clipIds: ['a'], every: 0 }])).toThrow();
    expect(planBeatCuts(apply(p, [{ op: 'setBeats', mediaId: 'm', beats: [1, 2, 3] }]), ['a'], 'strong').error).toMatch(/fortes/);
  });
});
