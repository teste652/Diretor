import { describe, expect, it } from 'vitest';
import { parseProject } from '../src/core/model';
import { allMasksAt, type ClipMask, hasPerson, maskCoverage, maskOutline, masksAt, matteSources, personClone, personMasksAt, personMatteClone } from '../src/core/mask';
import { compactClip } from '../src/core/api';
import { drawItemsAt, matteAt } from '../src/core/render';
import { rangeKey } from '../src/core/renderCache';
import { base, clip, fails, run } from './fixtures';

const body = [
  [-10, -40],
  [10, -40],
  [15, 40],
  [-15, 40],
] as [number, number][];

/** O vídeo com a pessoa marcada (máscara por pontos de pessoa) e o título atrás dela. */
const behind = () =>
  run(base(), [
    { op: 'setMask', clipId: 'v1', points: body, person: true },
    { op: 'setMatte', clipId: 't1', source: 'v1', mode: 'person' },
  ]);

describe('atrás da pessoa', () => {
  it('o degradê extra reduz a letra junto ao contorno sem deixá-la entrar mais no cabelo', () => {
    const base = { shape: 'rect' as const, invert: false, cx: 0, cy: 0, w: 0.5, h: 0.5, radius: 0, feather: 4 };
    const outer = { ...base, feather: 7, outerFeather: 3 };
    // Borda direita em x=75: dentro, a cobertura da pessoa aumenta; fora, a letra desaparece aos poucos.
    expect(maskCoverage(outer, 74, 50, 100, 100)).toBeGreaterThan(maskCoverage(base, 74, 50, 100, 100));
    expect(maskCoverage(outer, 77, 50, 100, 100)).toBeGreaterThan(maskCoverage(base, 77, 50, 100, 100));
    expect(maskCoverage(outer, 85, 50, 100, 100)).toBe(0);
  });
  it('degradê extra afeta só o molde das camadas atrás, mantendo a pessoa opaca', () => {
    const source = run(behind(), [{ op: 'setProperty', clipId: 'v1', prop: 'maskFeather', value: 4 }]);
    const p = run(source, [{ op: 'setProperty', clipId: 'v1', prop: 'personEdgeFeather', value: 3 }]);
    const v = clip(p, 'v1');
    expect(masksAt(v, 1)).toBeNull();
    expect(v.props.maskFeather.value).toBe(4);
    const matte = personMatteClone(v, 1)!;
    expect(masksAt(matte, 1)?.items[0].feather).toBe(7);
    expect(masksAt(matte, 1)?.items[0].outerFeather).toBe(3);
    expect(matte.props.maskFeather.value).toBe(4);
    expect(rangeKey(p, 0, 2)).not.toBe(rangeKey(source, 0, 2));
    const unchanged = personMatteClone(clip(behind(), 'v1'), 1)!;
    expect(masksAt(unchanged, 1)?.items[0].feather).toBe(0);
  });
  it('contorno geral e regiões corrigem só a letra atrás sem reescrever os pontos da pessoa', () => {
    const original = behind();
    const p = run(original, [
      { op: 'setProperty', clipId: 'v1', prop: 'personEdgeOffset', value: -2 },
      { op: 'setProperty', clipId: 'v1', prop: 'personEdgeLeft', value: 2 },
      { op: 'setProperty', clipId: 'v1', prop: 'personEdgeTop', value: 3 },
      { op: 'setProperty', clipId: 'v1', prop: 'personEdgeRight', value: 4 },
    ]);
    const source = clip(p, 'v1');
    const normal = personMasksAt(source, 1)!.items[0];
    const adjusted = masksAt(personMatteClone(source, 1)!, 1)!.items[0];
    const bounds = (g: typeof normal) => {
      const pts = maskOutline(g, 100, 100);
      return { left: Math.min(...pts.filter((_, i) => i % 2 === 0)), right: Math.max(...pts.filter((_, i) => i % 2 === 0)), top: Math.min(...pts.filter((_, i) => i % 2 === 1)) };
    };
    const a = bounds(normal);
    const b = bounds(adjusted);
    expect(b.left).toBeCloseTo(a.left - 2, 2);
    expect(b.right).toBeCloseTo(a.right + 4, 2);
    expect(b.top).toBeCloseTo(a.top - 3, 2);
    expect(maskCoverage(adjusted, 65, 50, 100, 100)).toBeLessThan(maskCoverage({ ...adjusted, edgeOffset: 0 }, 65, 50, 100, 100));
    expect((source as { mask?: ClipMask }).mask).toEqual((clip(original, 'v1') as { mask?: ClipMask }).mask);
    expect(rangeKey(p, 0, 2)).not.toBe(rangeKey(original, 0, 2));
  });
  it('os ajustes da borda são px do vídeo final: com zoom, o desenho divide pelo Tamanho', () => {
    const p = run(behind(), [
      { op: 'setProperty', clipId: 'v1', prop: 'scale', value: 4 },
      { op: 'setProperty', clipId: 'v1', prop: 'personEdgeFeather', value: 1.5 },
      { op: 'setProperty', clipId: 'v1', prop: 'personEdgeOffset', value: -1 },
      { op: 'setProperty', clipId: 'v1', prop: 'personEdgeTop', value: 2 },
    ]);
    const g = masksAt(personMatteClone(clip(p, 'v1'), 1)!, 1)!.items[0];
    // 1,5 px no MP4 = 0,375 px do plano com zoom 4× (antes: 1,5 × 4 = 6 px no MP4).
    expect(g.outerFeather).toBeCloseTo(0.375, 5);
    expect(g.edgeOffset).toBeCloseTo(-0.25, 5);
    expect(g.edgeTop).toBeCloseTo(0.5, 5);
  });
  it('projeto antigo (borda em px da camada) abre convertido, sem mudar o que aparece', () => {
    const p = run(behind(), [
      { op: 'setProperty', clipId: 'v1', prop: 'scale', value: 4.7 },
      { op: 'setProperty', clipId: 'v1', prop: 'personEdgeFeather', value: 1.5 },
      { op: 'setKeyframe', clipId: 'v1', prop: 'personEdgeOffset', t: 0, v: -1 },
      { op: 'setKeyframe', clipId: 'v1', prop: 'personEdgeOffset', t: 2, v: 0.5 },
    ]);
    const before = masksAt(personMatteClone(clip(p, 'v1'), 1)!, 1)!.items[0];
    const legacy = JSON.parse(JSON.stringify(p));
    delete legacy.edgePx;
    // No arquivo antigo os números eram px do plano: 1,5 px do plano (com 4,7×) = 7,05 px no vídeo final.
    const plane = legacy.clips.find((c: { id: string }) => c.id === 'v1');
    plane.props.personEdgeFeather.value = 1.5 / 4.7;
    plane.props.personEdgeOffset.keyframes.forEach((k: { v: number }) => (k.v /= 4.7));
    const opened = parseProject(legacy);
    expect(opened.edgePx).toBe('final');
    const v = clip(opened, 'v1');
    expect(v.props.personEdgeFeather.value).toBeCloseTo(1.5, 2);
    expect(v.props.personEdgeOffset.keyframes.map((k) => k.v)).toEqual([-1, 0.5]);
    const after = masksAt(personMatteClone(v, 1)!, 1)!.items[0];
    expect(after.outerFeather).toBeCloseTo(before.outerFeather!, 3);
    expect(after.edgeOffset).toBeCloseTo(before.edgeOffset!, 3);
    // Aberto de novo (já em px do vídeo final): não converte outra vez.
    expect(clip(parseProject(JSON.parse(JSON.stringify(opened))), 'v1').props.personEdgeFeather.value).toBeCloseTo(1.5, 2);
  });
  it('a máscara de pessoa não recorta o vídeo: só marca onde ela está', () => {
    const p = behind();
    const v = clip(p, 'v1');
    expect((v as { mask?: ClipMask }).mask).toMatchObject({ shape: 'path', person: true });
    expect(hasPerson(v)).toBe(true);
    expect(masksAt(v, 1)).toBeNull();
    expect(personMasksAt(v, 1)?.items).toHaveLength(1);
    expect(allMasksAt(v, 1)).toHaveLength(1);
    // Abre igual de um arquivo.
    expect(clip(parseProject(JSON.parse(JSON.stringify(p))), 'v1')).toEqual(v);
  });

  it('o título com o modo pessoa fica no quadro e o vídeo continua aparecendo', () => {
    const p = behind();
    expect((clip(p, 't1') as { matte?: unknown }).matte).toEqual({ clipId: 'v1', mode: 'person' });
    expect(matteSources(p).has('v1')).toBe(false);
    const ids = drawItemsAt(p, 1).map((l) => (l.kind === 'clip' ? l.clip.id : l.kind));
    expect(ids).toContain('v1');
    expect(ids).toContain('t1');
    expect(matteAt(p, clip(p, 't1'), 1)?.source.id).toBe('v1');
    expect(compactClip(clip(p, 'v1'), true, p).behindPersonOf).toEqual(['t1']);
    expect(compactClip(clip(p, 'v1'), true, p).matteFor).toBeUndefined();
    expect(rangeKey(p, 0, 2)).not.toBe(rangeKey(run(base(), [{ op: 'setMask', clipId: 'v1', points: body, person: true }]), 0, 2));
  });

  it('o Ver através em 100% e o vídeo sem pessoa deixam o título inteiro', () => {
    const p = behind();
    expect(matteAt(run(p, [{ op: 'setProperty', clipId: 't1', prop: 'matteSee', value: 100 }]), clip(p, 't1'), 1)).not.toBeNull();
    const see = run(p, [{ op: 'setProperty', clipId: 't1', prop: 'matteSee', value: 100 }]);
    expect(matteAt(see, clip(see, 't1'), 1)).toBeNull();
    const plain = run(p, [{ op: 'setMask', clipId: 'v1', person: false }]);
    expect(hasPerson(clip(plain, 'v1'))).toBe(false);
    expect(masksAt(clip(plain, 'v1'), 1)?.items).toHaveLength(1);
    expect(matteAt(plain, clip(plain, 't1'), 1)).toBeNull();
    // O Ver através anima como qualquer número.
    const anim = run(p, [
      { op: 'setKeyframe', clipId: 't1', prop: 'matteSee', t: 0, v: 0 },
      { op: 'setKeyframe', clipId: 't1', prop: 'matteSee', t: 2, v: 40 },
    ]);
    expect(clip(anim, 't1').props.matteSee.keyframes).toHaveLength(2);
    expect(fails(p, [{ op: 'setProperty', clipId: 't1', prop: 'matteSee', value: 150 }])).toMatch(/0 a 100|vai de|fora/i);
  });

  it('recusa: pessoa no título, inverter no modo pessoa, pessoa num título', () => {
    expect(fails(base(), [{ op: 'setMask', clipId: 't1', points: body, person: true }])).toMatch(/vídeo e imagem/);
    const p = run(base(), [{ op: 'setMask', clipId: 'v1', points: body, person: true }]);
    expect(fails(p, [{ op: 'setMatte', clipId: 't1', source: 'v1', mode: 'person', invert: true }])).toMatch(/não inverte/);
    const two = run(base(), [{ op: 'addClip', clip: { kind: 'title', id: 't2', text: 'B', start: 0, duration: 3 } }]);
    expect(fails(two, [{ op: 'setMatte', clipId: 't2', source: 't1', mode: 'person' }])).toMatch(/vídeo ou numa imagem/);
    // Trocar de alfa invertido para pessoa deixa o inverter para trás.
    const sw = run(p, [
      { op: 'setMatte', clipId: 't1', source: 'v1', mode: 'alpha', invert: true },
      { op: 'setMatte', clipId: 't1', mode: 'person' },
    ]);
    expect((clip(sw, 't1') as { matte?: unknown }).matte).toEqual({ clipId: 'v1', mode: 'person' });
  });

  it('o vídeo cortado: no pedaço de depois, vale a pessoa dele', () => {
    const p = run(behind(), [{ op: 'splitClip', clipId: 'v1', at: 2 }]);
    const right = p.clips.find((x) => x.kind === 'video' && x.id !== 'v1' && x.start === 2);
    expect(right).toBeDefined();
    const t = run(p, [{ op: 'updateClip', clipId: 't1', set: { duration: 6 } }]);
    expect(matteAt(t, clip(t, 't1'), 1)?.source.id).toBe('v1');
    expect(matteAt(t, clip(t, 't1'), 3)?.source.id).toBe(right!.id);
  });

  it('apagar o vídeo tira o atrás da pessoa', () => {
    const p = behind();
    const gone = run(p, [{ op: 'removeClip', clipId: 'v1' }]);
    expect((clip(gone, 't1') as { matte?: unknown }).matte).toBeUndefined();
    // Um arquivo com o modo pessoa apontando para um título abre sem ele.
    const raw = JSON.parse(JSON.stringify(p));
    raw.clips.push({ ...raw.clips.find((c: { id: string }) => c.id === 't1'), id: 't9', matte: { clipId: 't1', mode: 'person' } });
    expect((clip(parseProject(raw), 't9') as { matte?: unknown }).matte).toBeUndefined();
  });

  it('o clone da pessoa: as máscaras de pessoa viram as primeiras, com os números e a forma animada delas', () => {
    const p = run(base(), [
      { op: 'setMask', clipId: 'v1', template: 'circle' },
      { op: 'setMask', clipId: 'v1', index: 1, points: body, person: true },
      { op: 'setProperty', clipId: 'v1', prop: 'mask2X', value: 12 },
      { op: 'setMaskShape', clipId: 'v1', index: 1, t: 0, points: body },
      {
        op: 'setMaskShape',
        clipId: 'v1',
        index: 1,
        t: 2,
        points: body.map(([x, y]) => [x + 5, y] as [number, number]),
      },
    ]);
    const v = clip(p, 'v1');
    // O vídeo continua recortado só pelo círculo.
    expect(masksAt(v, 1)?.items).toHaveLength(1);
    expect(masksAt(v, 1)?.items[0].shape).toBe('ellipse');
    const pc = personClone(v)!;
    const m = (pc as { mask?: ClipMask }).mask!;
    expect(m.shape).toBe('path');
    expect(m.person).toBeFalsy();
    expect(m.more).toEqual([]);
    expect(pc.props.maskX.value).toBe(12);
    expect(pc.props.maskPath.keyframes).toHaveLength(2);
    expect(pc.props.mask2X).toBeUndefined();
    expect(pc.props.mask2Path).toBeUndefined();
    expect(masksAt(pc, 1)?.items[0].points?.[0].x).toBeCloseTo(-7.5, 5);
    expect(personClone(clip(base(), 'v1'))).toBeNull();
  });
});
