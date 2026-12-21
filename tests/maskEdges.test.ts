import { describe, expect, it } from 'vitest';
import { type ClipMask, fillMaskAlpha, type MaskGeom, maskAt, maskCoverage, maskItems, pathPolygon, pointsForShape, personMatteClone, densifyAt } from '../src/core/mask';
import { edgeEditWeight, remapAtInsert, remapAtRemove } from '../src/core/maskEdges';
import { base, clip, fails, run } from './fixtures';

const sq = pointsForShape('rect');
const geom = (g: Partial<MaskGeom> = {}): MaskGeom => ({ shape: 'path', invert: false, cx: 0, cy: 0, w: 0.5, h: 0.5, radius: 0, feather: 0, points: sq, ...g });
// Plano 100×100: o quadrado vai de 25 a 75. O lado 1 (do ponto 1, canto de cima à direita, ao 2) é a borda direita x = 75.

const edits = (c: object) => maskItems((c as { mask?: ClipMask }).mask)[0]?.edits ?? [];

describe('ajustes locais da borda (pincel)', () => {
  it('empurrar para fora cresce só o trecho do ajuste; o resto da borda não anda', () => {
    const g = geom({ edits: [{ at: 1.5, span: 5, blend: 5, push: 4, soft: 0 }] });
    // No meio do lado direito (y = 50) a borda foi para x = 79.
    expect(maskCoverage(g, 77, 50, 100, 100)).toBe(1);
    expect(maskCoverage(g, 79, 50, 100, 100)).toBeCloseTo(0.5, 1);
    // Longe do ajuste (perto do canto de cima, y = 30), a borda continua em 75.
    expect(maskCoverage(g, 77, 30, 100, 100)).toBe(0);
    // A borda de cima, do outro lado, não mexe.
    expect(maskCoverage(g, 50, 24, 100, 100)).toBe(0);
    expect(maskCoverage(g, 50, 26, 100, 100)).toBe(1);
  });

  it('empurrar para dentro encolhe (fecha o vão) e funciona com o contorno desenhado nos dois sentidos', () => {
    const cw = geom({ edits: [{ at: 1.5, span: 5, blend: 5, push: -3, soft: 0 }] });
    const ccw = geom({ points: [...sq].reverse(), edits: [{ at: 1.5, span: 5, blend: 5, push: -3, soft: 0 }] });
    expect(maskCoverage(cw, 73, 50, 100, 100)).toBe(0);
    expect(maskCoverage(cw, 71, 50, 100, 100)).toBe(1);
    // Ao contrário, o lado 1 é a borda de baixo: (-50,50) → (50,50)... na lista invertida, ponto 1 = (50,50), 2 = (50,-50).
    expect(maskCoverage(ccw, 73, 50, 100, 100)).toBe(0);
    expect(maskCoverage(ccw, 71, 50, 100, 100)).toBe(1);
  });

  it('a força cai suave nas pontas (sem degrau) e o contorno fica em retas curtas', () => {
    const g = geom({ edits: [{ at: 1.5, span: 0, blend: 20, push: 6, soft: 0 }] });
    const poly = pathPolygon(g, 100, 100);
    expect(poly.length / 2).toBeGreaterThanOrEqual(100);
    // Ao longo da borda direita, o quanto ela saiu muda pouco de um vértice para o outro.
    const right: [number, number][] = [];
    for (let k = 0; k < poly.length; k += 2) if (poly[k] > 74.5 && poly[k + 1] > 26 && poly[k + 1] < 74) right.push([poly[k + 1], poly[k] - 75]);
    right.sort((a, b) => a[0] - b[0]);
    for (let k = 1; k < right.length; k++) expect(Math.abs(right[k][1] - right[k - 1][1])).toBeLessThan(1);
    expect(Math.max(...right.map((q) => q[1]))).toBeCloseTo(6, 0);
  });

  it('suavizar só ali: a rampa fica mais larga no trecho e igual nos dois lados da borda', () => {
    const g = geom({ edits: [{ at: 1.5, span: 6, blend: 4, push: 0, soft: 4 }] });
    const plain = geom();
    // Na borda direita (x = 75), meio pixel para dentro e para fora: menos que 1 e mais que 0, simétrico.
    const inn = maskCoverage(g, 74, 50, 100, 100);
    const out = maskCoverage(g, 76, 50, 100, 100);
    expect(inn).toBeLessThan(maskCoverage(plain, 74, 50, 100, 100));
    expect(out).toBeGreaterThan(maskCoverage(plain, 76, 50, 100, 100));
    expect(inn + out).toBeCloseTo(1, 5);
    // Longe dali, a borda continua dura.
    expect(maskCoverage(g, 50, 24, 100, 100)).toBe(0);
  });

  it('a imagem da máscara (prévia, placa e exportação) bate com a conta ponto a ponto', () => {
    const g = geom({ feather: 1, edits: [{ at: 1.5, span: 6, blend: 6, push: 3, soft: 2 }, { at: 0.5, span: 4, blend: 4, push: -2, soft: 0 }] });
    const data = new Uint8ClampedArray(100 * 100 * 4);
    fillMaskAlpha(data, 100, 100, g, 100, 100);
    for (const [x, y] of [
      [76, 50],
      [78, 50],
      [80, 48],
      [50, 26],
      [50, 27],
      [74, 30],
    ]) {
      expect(data[(y * 100 + x) * 4 + 3] / 255).toBeCloseTo(maskCoverage(g, x + 0.5, y + 0.5, 100, 100), 2);
    }
  });

  it('vale no trecho do tempo, com entrada e saída suaves', () => {
    expect(edgeEditWeight({ from: 1, to: 2 }, 1.5)).toBe(1);
    expect(edgeEditWeight({ from: 1, to: 2 }, 2.2)).toBe(0);
    expect(edgeEditWeight({ from: 1, to: 2, fade: 0.4 }, 2.2)).toBeCloseTo(0.5, 5);
    expect(edgeEditWeight({}, 9)).toBe(1);
  });

  it('o lugar no contorno acompanha ponto novo e ponto apagado', () => {
    // Ponto novo no meio do lado 1 (de 4): 1,25 vira 1,5; 1,75 vira 2,5; o lado 2 vira o 3.
    expect(remapAtInsert(1.25, 1, 0.5, 4)).toBeCloseTo(1.5, 5);
    expect(remapAtInsert(1.75, 1, 0.5, 4)).toBeCloseTo(2.5, 5);
    expect(remapAtInsert(2.5, 1, 0.5, 4)).toBeCloseTo(3.5, 5);
    expect(remapAtInsert(0.5, 1, 0.5, 4)).toBeCloseTo(0.5, 5);
    // Sai o ponto 2 (de 5): os lados 1 e 2 viram o 1; o 3 vira o 2.
    expect(remapAtRemove(1.5, 2, 5)).toBeCloseTo(1.25, 5);
    expect(remapAtRemove(2.5, 2, 5)).toBeCloseTo(1.75, 5);
    expect(remapAtRemove(3.5, 2, 5)).toBeCloseTo(2.5, 5);
    // Sai o ponto 0: o último lado e o 1º viram o último lado da nova.
    expect(remapAtRemove(4.5, 0, 5)).toBeCloseTo(3.25, 5);
    expect(remapAtRemove(0.5, 0, 5)).toBeCloseTo(3.75, 5);
    expect(densifyAt(1.5, [0, 3, 0, 0])).toBeCloseTo(3, 5);
  });
});

describe('ajustes da borda pelas operações', () => {
  const body: [number, number][] = [
    [-10, -40],
    [10, -40],
    [15, 40],
    [-15, 40],
  ];
  const behind = () =>
    run(base(), [
      { op: 'setMask', clipId: 'v1', points: body, person: true },
      { op: 'setMatte', clipId: 't1', source: 'v1', mode: 'person' },
    ]);

  it('setEdgeEdit põe, muda pelo id e removeEdgeEdit tira; o molde das camadas atrás recebe', () => {
    let p = run(behind(), [{ op: 'setEdgeEdit', clipId: 'v1', edit: { id: 'y', at: 1.5, push: 2, soft: 1.5, span: 10, from: 0.5, to: 1.5, fade: 0.2 } }]);
    expect(edits(clip(p, 'v1'))).toEqual([{ id: 'y', at: 1.5, span: 10, blend: 8, push: 2, soft: 1.5, from: 0.5, to: 1.5, fade: 0.2, px: 'final' }]);
    p = run(p, [{ op: 'setEdgeEdit', clipId: 'v1', edit: { id: 'y', push: -3 } }]);
    expect(edits(clip(p, 'v1'))[0].push).toBe(-3);
    expect(edits(clip(p, 'v1'))[0].from).toBe(0.5);
    // No molde (personMatteClone) o ajuste vale no instante dentro do trecho e some fora.
    const v = clip(p, 'v1');
    expect(maskAt(personMatteClone(v, v.start + 1)!, v.start + 1)?.edits?.[0].push).toBe(-3);
    expect(maskAt(personMatteClone(v, v.start + 3)!, v.start + 3)?.edits).toBeUndefined();
    // Clipe todo: from e to null.
    p = run(p, [{ op: 'setEdgeEdit', clipId: 'v1', edit: { id: 'y', from: null, to: null } as never }]);
    expect(edits(clip(p, 'v1'))[0].from).toBeUndefined();
    p = run(p, [{ op: 'removeEdgeEdit', clipId: 'v1', id: 'y' }]);
    expect(edits(clip(p, 'v1'))).toEqual([]);
  });

  it('com zoom no vídeo, push/span/soft são px do vídeo final; traço antigo (px do plano) fica igual até mudar', () => {
    let p = run(behind(), [{ op: 'setProperty', clipId: 'v1', prop: 'scale', value: 4 }]);
    p = run(p, [{ op: 'setEdgeEdit', clipId: 'v1', edit: { id: 'n', at: 1.5, push: 2, soft: 1, span: 40, blend: 8 } }]);
    const v = clip(p, 'v1');
    const now = maskAt(v, v.start + 1)!.edits![0];
    // Zoom 4×: 2 px no vídeo final = 0,5 px do plano.
    expect(now.push).toBeCloseTo(0.5, 6);
    expect(now.soft).toBeCloseTo(0.25, 6);
    expect(now.span).toBeCloseTo(10, 6);
    expect(now.blend).toBeCloseTo(2, 6);
    // Traço de antes (sem px): continua em px do plano.
    const old = { id: 'o', at: 2.5, span: 10, blend: 8, push: 2, soft: 0 };
    const items = maskItems((v as { mask?: ClipMask }).mask);
    const legacy = { ...v, mask: { ...(v as { mask: ClipMask }).mask, ...items[0], edits: [old] } } as typeof v;
    expect(maskAt(legacy, v.start + 1)!.edits![0].push).toBe(2);
    const before = maskAt(legacy, v.start + 1)!;
    // Mudar só o trecho dele: passa para px do vídeo final (×4) e o desenho fica o mesmo.
    p = { ...p, clips: p.clips.map((c) => (c.id === 'v1' ? legacy : c)) };
    p = run(p, [{ op: 'setEdgeEdit', clipId: 'v1', edit: { id: 'o', from: 0, to: 2 } }]);
    const conv = edits(clip(p, 'v1'))[0];
    expect(conv).toMatchObject({ push: 8, span: 40, blend: 32, px: 'final' });
    const after = maskAt(clip(p, 'v1'), v.start + 1)!.edits![0];
    expect(after.push).toBeCloseTo(before.edits![0].push, 6);
    expect(after.span).toBeCloseTo(before.edits![0].span, 6);
  });

  it('setEdgeEdit aceita o lugar na tela (x/y em % do quadro, no instante time) e guarda como at', () => {
    // O lado 1 (de (10,-40) a (15,40)) passa no meio em x = 12,5% da caixa: no quadro 1280×720, x = 800 px (62,5%).
    let p = run(behind(), [{ op: 'setEdgeEdit', clipId: 'v1', edit: { id: 'xy', x: 62.5, y: 50, push: 1 } }]);
    expect(edits(clip(p, 'v1'))[0].at).toBeCloseTo(1.5, 2);
    expect(edits(clip(p, 'v1'))[0]).not.toHaveProperty('x');
    // Com zoom 2× no vídeo, o mesmo pedaço da borda aparece em x = 640 + 160 × 2 = 960 px (75%).
    p = run(behind(), [
      { op: 'setProperty', clipId: 'v1', prop: 'scale', value: 2 },
      { op: 'setEdgeEdit', clipId: 'v1', edit: { x: 75, y: 50, time: 1, push: 1 } },
    ]);
    expect(edits(clip(p, 'v1'))[0].at).toBeCloseTo(1.5, 2);
    // Longe da borda, ou at e x/y juntos: recusa.
    expect(fails(behind(), [{ op: 'setEdgeEdit', clipId: 'v1', edit: { x: 5, y: 5, push: 1 } }])).toMatch(/px da borda/);
    expect(fails(behind(), [{ op: 'setEdgeEdit', clipId: 'v1', edit: { at: 1, x: 62.5, y: 50, push: 1 } }])).toMatch(/at OU x\/y/);
    expect(fails(behind(), [{ op: 'setEdgeEdit', clipId: 'v1', edit: { x: 62.5, y: 50, time: 99, push: 1 } }])).toMatch(/fora do clipe/);
  });

  it('recusa o que não faz sentido', () => {
    const p = behind();
    expect(fails(p, [{ op: 'setEdgeEdit', clipId: 'v1', edit: { at: 1, push: 0, soft: 0 } }])).toMatch(/push|soft/);
    expect(fails(p, [{ op: 'setEdgeEdit', clipId: 'v1', edit: { at: 9, push: 1 } }])).toMatch(/at/);
    expect(fails(p, [{ op: 'setEdgeEdit', clipId: 'v1', edit: { at: 1, push: 99 } }])).toMatch(/push/);
    expect(fails(p, [{ op: 'setEdgeEdit', clipId: 'v1', edit: { at: 1, push: 1, from: 1 } }])).toMatch(/from e to/);
    expect(fails(p, [{ op: 'setEdgeEdit', clipId: 't1', edit: { at: 1, push: 1 } }])).toMatch(/por pontos/);
    expect(fails(p, [{ op: 'removeEdgeEdit', clipId: 'v1', id: 'nada' }])).toMatch(/não tem/);
  });

  it('ponto novo, ponto apagado e mais pontos mantêm o ajuste no mesmo pedaço da borda', () => {
    let p = run(behind(), [{ op: 'setEdgeEdit', clipId: 'v1', edit: { id: 'e', at: 1.5, push: 2 } }]);
    p = run(p, [{ op: 'addMaskPoint', clipId: 'v1', after: 0, x: 0, y: -40 }]);
    expect(edits(clip(p, 'v1'))[0].at).toBeCloseTo(2.5, 5);
    p = run(p, [{ op: 'removeMaskPoint', clipId: 'v1', point: 1 }]);
    expect(edits(clip(p, 'v1'))[0].at).toBeCloseTo(1.5, 5);
    p = run(p, [{ op: 'densifyMask', clipId: 'v1', spacing: 20 }]);
    const v = clip(p, 'v1');
    const it = maskItems((v as { mask?: ClipMask }).mask)[0];
    expect(it.points!.length).toBeGreaterThan(4);
    // O ajuste continua no meio do lado direito (entre os pontos que eram 1 e 2).
    const n = it.points!.length;
    const at = edits(v)[0].at;
    const side = Math.floor(at);
    const a = it.points![side];
    const b = it.points![(side + 1) % n];
    expect((a.x + b.x) / 2).toBeGreaterThan(10);
    expect((a.y + b.y) / 2).toBeGreaterThan(-20);
    expect((a.y + b.y) / 2).toBeLessThan(20);
  });

  it('mais pontos não muda a imagem da máscara e entra em todos os pontos de animação', () => {
    let p = run(base(), [
      { op: 'setMask', clipId: 'v1', points: [[-30, -30, true], [30, -30, true], [30, 30, true], [-30, 30, true]] },
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: [[-30, -30, true], [30, -30, true], [30, 30, true], [-30, 30, true]] },
      { op: 'setMaskShape', clipId: 'v1', t: 1, points: [[-20, -30, true], [40, -30, true], [40, 30, true], [-20, 30, true]] },
    ]);
    const before = clip(p, 'v1');
    p = run(p, [{ op: 'densifyMask', clipId: 'v1', spacing: 12 }]);
    const after = clip(p, 'v1');
    const n = maskItems((after as { mask?: ClipMask }).mask)[0].points!.length;
    expect(n).toBeGreaterThan(8);
    for (const k of after.props.maskPath.keyframes) expect(k.pts!.length).toBe(n);
    // A borda fica quase no mesmo lugar (a curva por mais pontos é quase a mesma).
    for (const t of [0, 0.5, 1]) {
      const g0 = maskAt(before, before.start + t)!;
      const g1 = maskAt(after, after.start + t)!;
      for (const [x, y] of [
        [30, 50],
        [50, 22],
        [70, 50],
        [62, 62],
      ]) {
        expect(Math.abs(maskCoverage(g0, x, y, 100, 100) - maskCoverage(g1, x, y, 100, 100))).toBeLessThan(0.35);
      }
    }
  });

  it('dividir e aparar o vídeo levam o trecho do ajuste junto', () => {
    let p = run(behind(), [{ op: 'setEdgeEdit', clipId: 'v1', edit: { id: 'e', at: 1.5, push: 2, from: 1, to: 1.5 } }]);
    const v = clip(p, 'v1');
    p = run(p, [{ op: 'splitClip', clipId: 'v1', at: v.start + 1.2, newId: 'v9' } as never]);
    expect(edits(clip(p, 'v1'))[0]).toMatchObject({ from: 1, to: 1.2 });
    expect(edits(clip(p, 'v9'))[0]).toMatchObject({ from: 0, to: 0.3 });
  });
});
