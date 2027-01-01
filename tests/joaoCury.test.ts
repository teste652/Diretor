import { ShapeUtils, Vector2 } from 'three';
import { describe, expect, it } from 'vitest';
import { curlAt, curlPoint, curlTurn, splitLoop } from '../src/core/curl';
import { createProject, counterText, type ImageClip, normalizeCounter, normalizeSolid, type Project, type TitleClip } from '../src/core/model';
import { applyOps, type Op, OpValidationError } from '../src/core/operations';
import { drawItemsAt } from '../src/core/render';
import { type Pt, roundSolid } from '../src/core/roundSolid';

const base = (): Project => {
  const p = createProject('x');
  p.media.push({ id: 'm1', name: 'nota.png', path: '/nota.png', still: true, duration: 5, width: 600, height: 200, fps: 0, hasAudio: false } as Project['media'][number]);
  return p;
};
const run = (p: Project, ops: Op[]): Project => applyOps(p, ops).project;
const errorsOf = (p: Project, ops: Op[]): string => {
  try {
    applyOps(p, ops);
  } catch (e) {
    return (e as OpValidationError).errors.map((x) => x.message).join(' | ');
  }
  return '';
};
const image: Op = { op: 'addClip', clip: { kind: 'image', id: 'n', mediaId: 'm1', start: 0, duration: 4, threeD: true } } as Op;

describe('Curvar imagem', () => {
  const clip = (values: Record<string, number>): ImageClip => run(base(), [image, ...Object.entries(values).map(([prop, value]) => ({ op: 'setProperty', clipId: 'n', prop, value }) as Op)]).clips[0] as ImageClip;

  it('reta sem a curva, e o meio da imagem fica no lugar com ela', () => {
    expect(curlAt(clip({}), 0, 600, 200)).toBeNull();
    const q = curlAt(clip({ curl: 50, curlAt: 40, curlSize: 50 }), 0, 600, 200)!;
    expect(curlPoint(q, 0, 0).map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([0, 0, 0]);
  });

  it('50% vira 90° de ponta a ponta, com as pontas para a câmera; negativo, para trás', () => {
    const q = curlAt(clip({ curl: 50 }), 0, 600, 200)!;
    expect(curlTurn(q, 300) - curlTurn(q, -300)).toBeCloseTo(Math.PI / 2, 6);
    const [x, y, z] = curlPoint(q, 300, 50);
    expect(x).toBeLessThan(300);
    expect(y).toBeCloseTo(50, 6);
    expect(z).toBeGreaterThan(50);
    expect(curlPoint(q, -300, 50)[2]).toBeCloseTo(z, 6);
    expect(curlPoint(curlAt(clip({ curl: -50 }), 0, 600, 200)!, 300, 50)[2]).toBeCloseTo(-z, 6);
  });

  it('o papel não estica: o caminho pela curva tem o comprimento da imagem', () => {
    const q = curlAt(clip({ curl: 80, curlAt: 30, curlSize: 40, curlAngle: 25 }), 0, 600, 200)!;
    let len = 0;
    let last = curlPoint(q, -300 * q.dir[0], -300 * q.dir[1]);
    for (let i = 1; i <= 2000; i++) {
      const s = -300 + (600 * i) / 2000;
      const at = curlPoint(q, s * q.dir[0], s * q.dir[1]);
      len += Math.hypot(at[0] - last[0], at[1] - last[1], at[2] - last[2]);
      last = at;
    }
    expect(len).toBeCloseTo(600, 1);
  });

  it('num lado só: o outro lado continua reto no plano', () => {
    const q = curlAt(clip({ curl: 70, curlAt: 60, curlSize: 30 }), 0, 600, 200)!;
    expect(curlPoint(q, -300, 0)[2]).toBeCloseTo(0, 6);
    expect(curlPoint(q, 300, 0)[2]).toBeGreaterThan(20);
  });

  it('anima com keyframes e pede o 3D ligado', () => {
    const p = run(base(), [image, { op: 'setKeyframe', clipId: 'n', prop: 'curl', t: 0, v: 0, ease: 'linear' }, { op: 'setKeyframe', clipId: 'n', prop: 'curl', t: 2, v: 80 }]);
    expect(curlAt(p.clips[0], 0, 600, 200)).toBeNull();
    const total = (t: number) => { const q = curlAt(p.clips[0], t, 600, 200)!; return curlTurn(q, 300) - curlTurn(q, -300); };
    expect(total(1)).toBeCloseTo(0.4 * Math.PI, 5);
    const flat = run(base(), [{ ...image, clip: { ...(image as { clip: object }).clip, threeD: undefined } } as unknown as Op]);
    expect(errorsOf(flat, [{ op: 'setProperty', clipId: 'n', prop: 'curl', value: 30 }])).toMatch(/3D da camada ligado/);
  });

  it('a lateral do volume é dividida para acompanhar a curva', () => {
    expect(splitLoop([0, 0, 1, 0, 1, 1, 0, 1], 0.25)).toHaveLength(32);
  });
});

describe('Contador de X em X', () => {
  const title = (counter: object, kfs: [number, number][]): TitleClip =>
    run(base(), [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'R$ #', start: 0, duration: 4, counter } } as Op, ...kfs.map(([t, v]) => ({ op: 'setKeyframe', clipId: 't', prop: 'count', t, v, ease: 'linear' }) as Op)]).clips[0] as TitleClip;

  it('anda de 100 em 100 e acaba no valor exato', () => {
    const c = title({ step: 100 }, [[0, 0], [1, 9750]]);
    const seen = Array.from({ length: 200 }, (_, i) => Number(counterText(c, i / 200).replace('R$ ', '').replace('.', '')));
    expect(seen.every((v) => v % 100 === 0)).toBe(true);
    expect(seen.every((v, i) => !i || v >= seen[i - 1])).toBe(true);
    expect(counterText(c, 1)).toBe('R$ 9.750');
    expect(counterText(c, 3)).toBe('R$ 9.750');
  });

  it('descendo, com vírgula e sem passar do fim', () => {
    const c = title({ step: 0.5, decimals: 1 }, [[0, 10], [1, 2.2]]);
    expect(counterText(c, 0.5)).toBe('R$ 6,0');
    expect(counterText(c, 0.999)).toBe('R$ 2,2');
    const up = title({ step: 100 }, [[0, 0], [1, 9770]]);
    expect(counterText(up, 0.999)).toBe('R$ 9.770');
  });

  it('mudar as casas não perde o passo; 0 tira; recusa negativo', () => {
    const p = run(base(), [{ op: 'addClip', clip: { kind: 'title', id: 't', text: '#', start: 0, duration: 4, counter: { step: 100 } } } as Op, { op: 'updateClip', clipId: 't', set: { counter: { decimals: 1 } } }]);
    expect((p.clips[0] as TitleClip).counter).toEqual({ decimals: 1, step: 100 });
    expect(errorsOf(p, [{ op: 'updateClip', clipId: 't', set: { counter: { step: -1 } } }])).toMatch(/counter\.step/);
    const none = run(p, [{ op: 'updateClip', clipId: 't', set: { counter: { step: 0 } } }]);
    expect((none.clips[0] as TitleClip).counter).toEqual({ decimals: 1 });
    expect(normalizeCounter({ decimals: 0, step: 'x' })).toEqual({ decimals: 0 });
  });
});

describe('Ordem no 3D', () => {
  const phone = (shadow: boolean, flat: boolean): Project =>
    run(base(), [
      { op: 'addClip', clip: { kind: 'shape', id: 'corpo', start: 0, duration: 4, threeD: true, solid: { depth: 40 }, shape: { type: 'rect', width: 300, height: 500 } } },
      ...(flat ? [{ op: 'addClip', clip: { kind: 'title', id: 'plano', text: 'MILHÃO', start: 0, duration: 4 } }] : []),
      { op: 'addClip', clip: { kind: 'title', id: 'txt', text: '9', start: 0, duration: 4, threeD: true, ...(shadow ? { shadow: { x: 0, y: 6, blur: 10, power: 80, color: '#000000' } } : {}) } },
      { op: 'setProperty', clipId: 'txt', prop: 'z', value: 2 },
      { op: 'group', clipIds: ['corpo', 'txt'], id: 'g', name: 'Celular' },
    ] as Op[]);
  const scenes = (p: Project) => drawItemsAt(p, 1).flatMap((l) => (l.kind === 'scene' ? [{ ids: l.clips.map((c) => c.id), hide: l.hide?.map((c) => c.id) }] : []));
  const turn = (p: Project, value: number) => run(p, [{ op: 'setProperty', clipId: 'g', prop: 'rotY', value }]);

  it('a camada com sombra entra pela distância: de costas, o corpo do celular vem por cima do número', () => {
    const p = phone(true, false);
    expect(scenes(p).map((s) => s.ids)).toEqual([['corpo'], ['txt']]);
    expect(scenes(turn(p, 180)).map((s) => s.ids)).toEqual([['txt'], ['corpo']]);
  });

  it('com uma camada plana no meio, a segunda cena sabe o que a primeira esconde', () => {
    // Grupo novo fica junto na ordem e a plana sai do meio; a ordem de antes é a do grupo solto.
    expect(scenes(phone(false, true))).toEqual([{ ids: ['corpo', 'txt'], hide: undefined }]);
    const loose = run(phone(false, true), [{ op: 'setGroupLook', clipId: 'g', together: false } as Op]);
    expect(scenes(loose)).toEqual([{ ids: ['corpo'], hide: undefined }, { ids: ['txt'], hide: ['corpo'] }]);
    // Meio transparente, o corpo não esconde nada.
    expect(scenes(run(loose, [{ op: 'setProperty', clipId: 'corpo', prop: 'opacity', value: 0.5 }]))[1].hide).toBeUndefined();
  });

  it('sem sombra e sem plana no meio, uma cena só, como antes', () => {
    expect(scenes(phone(false, false))).toEqual([{ ids: ['corpo', 'txt'], hide: undefined }]);
  });
});

describe('Volume com a borda arredondada', () => {
  const tri = (outer: Pt[], holes: Pt[][]) => ShapeUtils.triangulateShape(outer.map(([x, y]) => new Vector2(x, y)), holes.map((h) => h.map(([x, y]) => new Vector2(x, y))));
  const rect = (w: number, h: number): Pt[] => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  const L: Pt[] = [[-200, -200], [200, -200], [200, 0], [0, 0], [0, 200], [-200, 200]];
  /** Quantas vezes cada aresta aparece em cada sentido (juntando pontos no mesmo lugar): fechada = uma de ida e uma de volta. */
  const open = (m: ReturnType<typeof roundSolid>): number => {
    const key = (i: number) => m.position.slice(i * 3, i * 3 + 3).map((v) => Math.round(v * 50)).join();
    const edges = new Map<string, number>();
    const all = [...m.face, ...m.side];
    for (let i = 0; i < all.length; i += 3)
      for (let j = 0; j < 3; j++) {
        const [a, b] = [key(all[i + j]), key(all[i + ((j + 1) % 3)])];
        if (a === b) continue;
        const [k, s] = a < b ? [`${a}|${b}`, 1] : [`${b}|${a}`, -1];
        edges.set(k, (edges.get(k) ?? 0) + s);
      }
    return [...edges.values()].filter((v) => v !== 0).length;
  };

  it('fica na caixa da peça, com a frente no plano da camada', () => {
    const m = roundSolid(rect(400, 200), [], 100, 30, tri);
    const at = (k: number) => m.position.filter((_, i) => i % 3 === k);
    expect(Math.max(...at(0))).toBeCloseTo(200, 3);
    expect(Math.max(...at(2))).toBeCloseTo(0, 6);
    expect(Math.min(...at(2))).toBeCloseTo(-100, 6);
    expect(m.position.every(Number.isFinite) && m.normal.every(Number.isFinite)).toBe(true);
  });

  it('a malha é fechada, sem furos: retângulo, em L e com furo', () => {
    expect(open(roundSolid(rect(400, 200), [], 100, 30, tri))).toBe(0);
    expect(open(roundSolid(L, [], 100, 30, tri))).toBe(0);
    expect(open(roundSolid(rect(400, 400), [rect(100, 100)], 100, 30, tri))).toBe(0);
  });

  it('raio maior que a peça: vira uma almofada, sem sair dela', () => {
    const m = roundSolid(rect(400, 200), [], 100, 1000, tri);
    for (let i = 0; i < m.position.length; i += 3) {
      expect(Math.abs(m.position[i])).toBeLessThanOrEqual(200.001);
      expect(Math.abs(m.position[i + 1])).toBeLessThanOrEqual(100.001);
    }
  });

  it('solid.round libera o raio grande; sem ele o chanfro continua até 60', () => {
    expect(normalizeSolid({ depth: 100, bevel: 200, round: true })).toMatchObject({ bevel: 200, round: true });
    expect(normalizeSolid({ depth: 100, bevel: 200 })).toMatchObject({ bevel: 60 });
    const add = (solid: object): Op => ({ op: 'addClip', clip: { kind: 'shape', id: 's', start: 0, duration: 4, threeD: true, solid } }) as Op;
    expect(errorsOf(base(), [add({ bevel: 200 })])).toMatch(/solid\.round true/);
    const p = run(base(), [add({ depth: 200, bevel: 200, round: true }), { op: 'updateClip', clipId: 's', set: { solid: { bevel: 300 } } } as Op]);
    expect((p.clips[0] as { solid: object }).solid).toMatchObject({ bevel: 300, round: true });
  });
});
