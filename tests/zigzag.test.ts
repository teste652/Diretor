import { describe, expect, it } from 'vitest';
import { type BreathItem, breathItems, cutRanges, defaultCut, removeOps, savedSeconds, zigzagCut, zigzagPlan, zigzagTail } from '../src/core/audio/breathCuts';
import type { AudioMark } from '../src/core/audio/breaths';
import { type Project, type VideoClip, createProject, videoRow } from '../src/core/model';
import { type Op, OpValidationError, applyOps } from '../src/core/operations';
import { sourceEnd } from '../src/core/speed';

const marks: AudioMark[] = [
  { kind: 'breath', s: 1.2, e: 1.7, bs: 1.26, be: 1.6, conf: 0.85 },
  { kind: 'pause', s: 2.7, e: 3.5, conf: 0.9 },
];
const base = (extra: Op[] = []) =>
  applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm', path: '/f.mp4', name: 'f', duration: 10, width: 64, height: 64, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 2, duration: 6, in: 1 } },
    ...extra,
  ]).project;
const itemsOf = (p: Project): BreathItem[] => breathItems(p, new Map([['/f.mp4', marks]])).filter(defaultCut);
const vids = (p: Project) => p.clips.filter((c): c is VideoClip => c.kind === 'video' && c.mediaId === 'm').sort((a, b) => a.start - b.start);
const cutZigzag = (p: Project, check = false) => {
  const plan = zigzagPlan(p, itemsOf(p), check);
  const ops = removeOps(plan.ranges);
  if (plan.seams.length) ops.push({ op: 'overlapSeams', seams: plan.seams });
  return { plan, project: applyOps(p, ops).project };
};

describe('respiração em zigue-zague', () => {
  it('a fala seguinte entra 2 quadros antes e o fim da frase continua por baixo dela, alternando as linhas', () => {
    const p0 = base();
    const items = itemsOf(p0);
    expect(items.map((i) => i.kind)).toEqual(['breath', 'pause']);
    const [br, pa] = items;
    // A respiração começa logo no corte: não sobra pedacinho antes dela; a pausa deixa 7 quadros (0,233 s).
    expect(zigzagTail(br, 30)).toBe(0);
    expect(zigzagTail(pa, 30)).toBe(0.233);
    expect(zigzagCut(p0, br)).toEqual([2.2, 2.667]);

    const { plan, project: p1 } = cutZigzag(p0);
    expect(plan.seams.map((s) => s.tail)).toEqual([0.067, 0.3]);
    // O vídeo encurta 2 quadros a mais por emenda que no corte normal, e só.
    const normal = savedSeconds(cutRanges(items));
    expect(savedSeconds(plan.ranges)).toBeCloseTo(normal + 2 * 0.067, 6);

    const [a, b, c] = vids(p1);
    expect([a, b, c].map(videoRow)).toEqual([0, 1, 0]);
    // O de antes vai até onde ia no corte normal (+ o pedacinho antes da pausa), por baixo do seguinte, sumindo.
    expect(sourceEnd(a)).toBeCloseTo(br.cut[0] - 1, 3);
    expect(a.start + a.duration).toBeCloseTo(b.start + 0.067, 3);
    expect(a.fadeOut).toBeCloseTo(0.067, 3);
    expect(sourceEnd(b)).toBeCloseTo(pa.cut[0] + 0.233 - 1, 3);
    expect(b.start + b.duration).toBeCloseTo(c.start + 0.3, 3);
    expect(b.fadeOut).toBeCloseTo(0.3, 3);
    // O fim do vídeo é o do corte (o encavalado não estica nada).
    expect(c.start + c.duration).toBeCloseTo(8 - savedSeconds(plan.ranges), 3);
  });

  it('com o som separado, a faixa Áudio também fica encavalada', () => {
    const p0 = base([{ op: 'detachAudio', clipId: 'v', newId: 'a' }]);
    const { project: p1 } = cutZigzag(p0);
    const auds = p1.clips.filter((c) => c.kind === 'audio').sort((x, y) => x.start - y.start);
    expect(auds).toHaveLength(3);
    expect(auds[0].start + auds[0].duration).toBeCloseTo(auds[1].start + 0.067, 3);
    expect(auds[1].start + auds[1].duration).toBeCloseTo(auds[2].start + 0.3, 3);
  });

  it('com uma camada na linha de cima, aquela emenda volta ao corte normal (nada da fala se perde)', () => {
    const p0 = base([
      { op: 'addMedia', media: { id: 'm2', path: '/o.mp4', name: 'o', duration: 5, width: 64, height: 64, hasAudio: false } },
      { op: 'addClip', clip: { kind: 'video', id: 'o', mediaId: 'm2', start: 2.8, duration: 0.6, in: 0, row: 1 } },
    ]);
    const [br, pa] = itemsOf(p0);
    // Sem ensaiar, a 1ª emenda não encavala (a camada está lá) e o pull dela comeria o fim da frase.
    const raw = cutZigzag(p0);
    expect(vids(raw.project).map(videoRow)).toEqual([0, 0, 1]);
    expect(raw.plan.ranges[0][0]).toBe(2.2);
    // Ensaiando, ela corta como no normal; a 2ª continua em zigue-zague.
    const { plan, project: p1 } = cutZigzag(p0, true);
    expect(plan.ranges[0]).toEqual(br.cut);
    expect(plan.ranges[1][0]).toBeCloseTo(pa.cut[0] - 0.067, 3);
    expect(plan.seams.map((s) => s.tail)).toEqual([0.3]);
    const [a, b, c] = vids(p1);
    expect([a, b, c].map(videoRow)).toEqual([0, 0, 1]);
    expect(sourceEnd(a)).toBeCloseTo(br.cut[0] - 1, 3);
    expect(p1.clips.find((x) => x.id === 'o')).toMatchObject({ row: 1 });
  });

  it('valida as emendas e, sem emenda achada, não faz nada', () => {
    const p0 = base();
    for (const seams of [[], [{ at: 1, tail: 0.5 }], [{ at: -1, tail: 0.1 }], [{ at: 1 }]])
      expect(() => applyOps(p0, [{ op: 'overlapSeams', seams } as Op])).toThrow(OpValidationError);
    expect(applyOps(p0, [{ op: 'overlapSeams', seams: [{ at: 3, tail: 0.2 }] }]).project.clips).toEqual(p0.clips);
  });
});
