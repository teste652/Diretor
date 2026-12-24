// O seguidor de um pedaço da imagem (src/core/surface.ts), numa cena desenhada com o movimento conhecido.
import { describe, expect, it } from 'vitest';
import { SurfaceTracker, apply33, isCut, surfaceImage, thumb } from '../src/core/surface';

const [W, H] = [320, 180];
/** Desenho liso com manchas de vários tamanhos (px contínuos). */
const paint = (x: number, y: number, seed = 0) =>
  120 + 40 * Math.sin(x * 0.11 + seed) * Math.cos(y * 0.13 - seed) + 30 * Math.sin(x * 0.31 + y * 0.17 + seed * 3) + 20 * Math.cos(x * 0.07 - y * 0.29);
/** Um quadro: o fundo parado e, na frente, a mesma pintura levada por `m` (do quadro marcado para este). */
function frame(o: { dx: number; dy: number; k: number; a: number }, cover = 0, seed = 0) {
  const data = new Uint8Array(W * H);
  const [c, s] = [Math.cos(o.a) / o.k, Math.sin(o.a) / o.k];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [u, v] = [x - 160 - o.dx, y - 90 - o.dy];
      const covered = cover && x > 130 && x < 130 + cover;
      data[y * W + x] = covered ? 30 + ((x * 7) % 9) : paint(160 + c * u + s * v, 90 - s * u + c * v, seed);
    }
  return { w: W, h: H, data };
}
const AREA = [
  { x: 120, y: 60 },
  { x: 200, y: 60 },
  { x: 200, y: 120 },
  { x: 120, y: 120 },
];

describe('seguir um pedaço da imagem', () => {
  it('lugar, tamanho e giro com fração de pixel, com algo passando na frente', () => {
    const tr = new SurfaceTracker(surfaceImage(frame({ dx: 0, dy: 0, k: 1, a: 0 })), AREA, 'turn');
    let worst = 0;
    for (let i = 1; i <= 24; i++) {
      const o = { dx: 1.3 * i, dy: -0.45 * i, k: 1 + 0.006 * i, a: 0.006 * i };
      const r = tr.next(surfaceImage(frame(o, i > 8 && i < 14 ? 18 : 0)));
      if (!r) continue;
      const [x, y] = apply33(r.M, 160, 90);
      worst = Math.max(worst, Math.hypot(x - 160 - o.dx, y - 90 - o.dy));
    }
    expect(tr.lost).toBe(0);
    expect(worst).toBeLessThan(0.4);
  });
  it('um pedaço liso é recusado', () => {
    const flat = { w: W, h: H, data: new Uint8Array(W * H).fill(90) };
    expect(new SurfaceTracker(surfaceImage(flat), AREA, 'turn').flat).toBe(true);
  });
  it('corte de cena: outra imagem é corte, movimento não', () => {
    // Manchas grandes, como numa cena de verdade.
    const scene = (f: (x: number, y: number) => number) => ({ w: W, h: H, data: Uint8Array.from({ length: W * H }, (_, i) => f(i % W, Math.floor(i / W))) });
    const room = (dx: number) => scene((x, y) => 110 + 60 * Math.sin((x + dx) * 0.025) + 40 * Math.cos(y * 0.04));
    expect(isCut(thumb(room(0)), thumb(room(4)), 2).cut).toBe(false);
    expect(isCut(thumb(room(0)), thumb(scene((x, y) => 60 + (x > 90 && y < 100 ? 150 : 0))), 2).cut).toBe(true);
  });
});
