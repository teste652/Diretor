import { describe, expect, it } from 'vitest';
import { breathItems, compactItems, cutRanges, defaultCut, savedSeconds } from '../src/core/audio/breathCuts';
import type { AudioMark } from '../src/core/audio/breaths';
import { createProject } from '../src/core/model';
import { applyOps } from '../src/core/operations';

const marks: AudioMark[] = [
  { kind: 'breath', s: 1.2, e: 1.7, bs: 1.26, be: 1.6, conf: 0.85 },
  { kind: 'pause', s: 2.7, e: 3.5, conf: 0.9 },
  { kind: 'breath', s: 4.2, e: 4.6, bs: 4.25, be: 4.5, conf: 0.5 },
  { kind: 'pause', s: 9.0, e: 9.6, conf: 0.9 },
];
const project = () =>
  applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm', path: '/f.mp4', name: 'f', duration: 10, width: 64, height: 64, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 2, duration: 6, in: 1 } },
  ]).project;

describe('respirações na linha do tempo', () => {
  it('leva as marcas do arquivo para a linha do tempo, com o corte na grade dos quadros e os fiozinhos de silêncio', () => {
    const items = breathItems(project(), new Map([['/f.mp4', marks]]));
    // A do 9,0 s fica fora do pedaço (in 1 a 7).
    expect(items.map((i) => i.kind)).toEqual(['breath', 'pause', 'breath']);
    const [b, p] = items;
    expect(b.t0).toBeCloseTo(2.2, 6);
    expect(b.b0).toBeCloseTo(2.26, 6);
    // 2,2 + 0,04 = 2,24 → quadro 68 (2,2667); 2,7 − 0,03 = 2,67 → quadro 80 (2,6667).
    expect(b.cut).toEqual([2.267, 2.667]);
    expect(p.cut[1] - p.cut[0]).toBeGreaterThan(0.6);
    expect(items.map(defaultCut)).toEqual([true, true, false]);
    const r = cutRanges(items.filter(defaultCut));
    expect(r).toHaveLength(2);
    expect(savedSeconds(r)).toBeCloseTo(0.4 + (p.cut[1] - p.cut[0]), 6);
    expect(compactItems([b])).toBe('2.27-2.67:r:0.85');
  });

  it('pausa que fica e corte mínimo: sobra mais silêncio entre as falas e o corte pequeno não é feito', () => {
    const all = new Map([['/f.mp4', marks]]);
    const [b, p] = breathItems(project(), all, { leave: 0.25 });
    // A pausa de 0,8 s (3,7 a 4,5 na linha do tempo) fica com 0,25 s: sai perto de 0,55 s, mais do lado da fala que acaba.
    expect(p.cut[1] - p.cut[0]).toBeGreaterThan(0.48);
    expect(p.cut[1] - p.cut[0]).toBeLessThanOrEqual(0.551);
    expect(p.cut[0] - 3.7).toBeGreaterThanOrEqual(0.14);
    expect(4.5 - p.cut[1]).toBeGreaterThanOrEqual(0.1);
    expect(b.cut[1] - b.cut[0]).toBeLessThan(0.3);
    // Com corte mínimo de 0,3 s, a respiração (que agora tiraria só 0,2 s) fica de fora.
    expect(breathItems(project(), all, { leave: 0.25, min: 0.3 }).map((i) => i.kind)).toEqual(['pause']);
    // Menos que o fiozinho de sempre não vale: é o mesmo que não pedir.
    expect(breathItems(project(), all, { leave: 0 })).toEqual(breathItems(project(), all));
  });

  it('cortar faz as marcas sumirem (o vão não está mais inteiro num pedaço)', () => {
    const p0 = project();
    const items = breathItems(p0, new Map([['/f.mp4', marks]]));
    const p1 = applyOps(p0, [{ op: 'removeRanges', ranges: cutRanges(items.filter(defaultCut)) }]).project;
    expect(breathItems(p1, new Map([['/f.mp4', marks]])).map((i) => i.kind)).toEqual(['breath']);
  });
});
