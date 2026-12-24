import { describe, expect, it } from 'vitest';
import { checkEdgeFrame, edgeMiss, edgeShift, edgeTruth, jumpFrames } from '../src/core/edgeCheck';

const W = 140;
const H = 120;
/** RGBA com `fill(x, y)` dando [r, g, b, a]. */
function img(fill: (x: number, y: number) => [number, number, number, number]): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = fill(x + 0.5, y + 0.5);
      d.set(v, (y * W + x) * 4);
    }
  return d;
}
const inDisk = (x: number, y: number, r: number) => Math.hypot(x - 60, y - 60) <= r;
// O vídeo: o cabelo escuro (disco de raio 40) na frente das árvores verdes.
const video = img((x, y) => (inDisk(x, y, 40) ? [38, 28, 22, 255] : [70, 150, 60, 255]));
// A letra (sem o recorte): um bloco que passa por trás do lado direito da cabeça.
const ink = img((x, y) => (x > 70 && x < 130 && y > 35 && y < 85 ? [255, 0, 255, 255] : [0, 0, 0, 0]));
const mask = (r: number) => img((x, y) => (inDisk(x, y, r) ? [255, 255, 255, 255] : [0, 0, 0, 0]));

describe('conferir atrás da pessoa', () => {
  it('máscara certinha na borda: nada a apontar', () => {
    const res = checkEdgeFrame({ w: W, h: H, video, person: mask(40), ink });
    expect(res.blobs).toEqual([]);
    expect(res.edge).toBeGreaterThan(50);
  });

  it('máscara grande demais: aparece o vão (o verde entre a letra e o cabelo)', () => {
    const res = checkEdgeFrame({ w: W, h: H, video, person: mask(46), ink });
    expect(res.gaps).toBeGreaterThan(60);
    expect(res.over).toBe(0);
    expect(res.blobs[0].kind).toBe('vao');
    // A mancha fica no lado direito da cabeça, onde a letra passa.
    expect(res.blobs[0].x).toBeGreaterThanOrEqual(70);
  });

  it('máscara pequena demais: a letra invade o cabelo', () => {
    const res = checkEdgeFrame({ w: W, h: H, video, person: mask(35), ink });
    expect(res.over).toBeGreaterThan(40);
    expect(res.gaps).toBe(0);
    expect(res.blobs[0].kind).toBe('invasao');
  });

  it('um pixel a mais ou a menos (o serrilhado da borda) não conta; dois já contam', () => {
    expect(checkEdgeFrame({ w: W, h: H, video, person: mask(41), ink }).blobs).toEqual([]);
    expect(checkEdgeFrame({ w: W, h: H, video, person: mask(39), ink }).blobs).toEqual([]);
    expect(checkEdgeFrame({ w: W, h: H, video, person: mask(42.5), ink }).gaps).toBeGreaterThan(20);
  });

  it('comparar várias bordas: ganha a certa, e empurrar para bem dentro da pessoa conta como letra em cima dela', () => {
    const truth = edgeTruth({ w: W, h: H, video, person: mask(45), ink }, 19);
    const miss = (r: number) => edgeMiss(truth, mask(r), W, H);
    const sum = (r: number) => miss(r).gaps + miss(r).over;
    expect(sum(40)).toBeLessThanOrEqual(2);
    expect(miss(45).gaps).toBeGreaterThan(100);
    expect(sum(43)).toBeLessThan(sum(45));
    expect(miss(30).over).toBeGreaterThan(300);
    expect(sum(30)).toBeGreaterThan(sum(35));
  });

  it('recorte automático: o fio solto não conta, e comer o cabelo não parece certo', () => {
    // O que a IA viu: a cabeça até 40, e daí até 46 o véu do cabelo solto (meio cabelo, meio fundo), pelo qual passa o verde.
    const raw = img((x, y) => (inDisk(x, y, 40) ? [255, 255, 255, 255] : inDisk(x, y, 46) ? [255, 255, 255, 150] : [0, 0, 0, 0]));
    // Com o véu contando como pessoa, só a cor acusa um vão; com o que a IA viu, nada.
    expect(checkEdgeFrame({ w: W, h: H, video, person: raw, ink }).gaps).toBeGreaterThan(60);
    expect(checkEdgeFrame({ w: W, h: H, video, person: raw, ink, raw }).blobs).toEqual([]);
    // O fundo que a IA jurou ser pessoa continua sendo vão.
    const wrong = mask(46);
    expect(checkEdgeFrame({ w: W, h: H, video, person: wrong, ink, raw: wrong }).gaps).toBeGreaterThan(60);
    // Bordas testadas: encolher 14 px come o cabelo e perde para a borda da IA.
    const truth = edgeTruth({ w: W, h: H, video, person: raw, ink, raw }, 18);
    const sum = (r: number) => ((m) => m.gaps + m.over)(edgeMiss(truth, mask(r), W, H));
    expect(sum(40)).toBeLessThanOrEqual(2);
    expect(sum(26)).toBeGreaterThan(300);
  });

  it('sem letra perto da borda, não confere nada', () => {
    const far = img((x, y) => (x > 120 && y < 20 ? [255, 0, 255, 255] : [0, 0, 0, 0]));
    const res = checkEdgeFrame({ w: W, h: H, video, person: mask(46), ink: far });
    expect(res.edge).toBe(0);
    expect(res.blobs).toEqual([]);
  });

  it('o salto da borda entre quadros: mede quanto andou e acha o quadro que pulou', () => {
    const a = mask(40);
    const b = mask(41);
    const c = mask(46);
    const s1 = edgeShift(a, b, ink, W, H)!;
    const s2 = edgeShift(b, c, ink, W, H)!;
    expect(s1).toBeGreaterThan(0.5);
    expect(s1).toBeLessThan(1.6);
    expect(s2).toBeGreaterThan(4);
    expect(jumpFrames([0.4, 0.5, 0.4, 5, 0.5, 0.4, null])).toEqual([false, false, false, true, false, false, false]);
  });
});
