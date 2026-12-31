// Seguir uma borda reta (src/core/edgeLine.ts), numa cena desenhada: um celular liso que anda, gira e cresce na frente de
// um fundo com desenho que anda para outro lado.
import { describe, expect, it } from 'vitest';
import { EdgeLineTracker } from '../src/core/edgeLine';
import { apply33, surfaceImage } from '../src/core/surface';

const [W, H] = [480, 270];
interface Pose {
  x: number;
  y: number;
  a: number;
  k: number;
}
const still: Pose = { x: 240, y: 110, a: 0.06, k: 1 };
/** Metade da largura e da altura do celular. */
const [PW, PH] = [90, 60];
const hash = (x: number, y: number) => {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
function frame(p: Pose, o: { pan?: number; finger?: number; body?: number; screen?: boolean } = {}) {
  const data = new Uint8Array(W * H);
  const [c, s] = [Math.cos(p.a) / p.k, Math.sin(p.a) / p.k];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [u, v] = [c * (x - p.x) + s * (y - p.y), -s * (x - p.x) + c * (y - p.y)];
      const X = x + (o.pan ?? 0);
      let g = 135 + 35 * Math.sin(X * 0.09) * Math.cos(y * 0.11) + 25 * Math.sin(X * 0.03 + y * 0.05) + 8 * hash(x, y);
      // Borda com 1 px de degradê, como numa filmagem.
      const edge = Math.max(0, Math.min(1, Math.min(PW - Math.abs(u), PH - Math.abs(v)) * p.k + 0.5));
      const screen = o.screen && Math.abs(u) < PW - 9 && Math.abs(v) < PH - 9 ? 190 : (o.body ?? 28);
      g = g * (1 - edge) + screen * edge;
      if (o.finger && Math.abs(x - p.x - 20) < o.finger && y > p.y) g = 175;
      data[y * W + x] = Math.max(0, Math.min(255, g));
    }
  return surfaceImage({ w: W, h: H, data });
}
/** A borda de baixo do celular, na tela. */
const place = (p: Pose, u: number): [number, number] => [p.x + p.k * (Math.cos(p.a) * u - Math.sin(p.a) * PH), p.y + p.k * (Math.sin(p.a) * u + Math.cos(p.a) * PH)];

function follow(pose: (i: number) => Pose, n: number, o: (i: number) => Parameters<typeof frame>[1] = () => ({})) {
  // Marcada à mão: 3 px fora do lugar.
  const [a, b] = [place(still, -PW + 4), place(still, PW - 4)];
  const tr = new EdgeLineTracker(frame(still, o(0))[0], [a[0], a[1] + 3], [b[0], b[1] - 1]);
  let worst = 0;
  let turn = 0;
  let missed = 0;
  for (let i = 1; i <= n; i++) {
    const p = pose(i);
    const r = tr.next(frame(p, o(i)));
    if (!r) {
      missed++;
      continue;
    }
    for (const u of [-60, 0, 60]) {
      const [q, w] = [apply33(r.M, ...place(still, u)), place(p, u)];
      worst = Math.max(worst, Math.hypot(q[0] - w[0], q[1] - w[1]));
    }
    turn = Math.max(turn, Math.abs(Math.atan2(r.M[3], r.M[0]) - (p.a - still.a)));
  }
  return { tr, worst, turn: (turn * 180) / Math.PI, missed };
}
const hand = (i: number): Pose => ({ x: still.x + 1.6 * i + 2 * Math.sin(i), y: still.y - 0.7 * i + 1.5 * Math.cos(i * 1.7) - 1.5, a: still.a + 0.012 * i + 0.01 * Math.sin(i * 0.9), k: 1 + 0.006 * i });

describe('seguir uma borda reta', () => {
  it('celular liso que anda, gira e cresce na mão, com o fundo indo para outro lado', () => {
    const r = follow(hand, 26, (i) => ({ pan: -4 * i }));
    expect(r.missed).toBe(0);
    expect(r.worst).toBeLessThan(0.8);
    expect(r.turn).toBeLessThan(0.3);
  });
  it('um dedo passando na frente de parte da borda não puxa a linha', () => {
    const r = follow(hand, 20, (i) => (i > 6 && i < 14 ? { finger: 22 } : {}));
    expect(r.missed).toBe(0);
    expect(r.worst).toBeLessThan(1.2);
  });
  it('com a tela acesa, a linha fica na moldura e não pula para a borda da tela', () => {
    const r = follow(hand, 20, () => ({ screen: true }));
    expect(r.missed).toBe(0);
    expect(r.worst).toBeLessThan(0.8);
  });
  it('some e volta: os quadros sem a borda ficam de fora', () => {
    const r = follow((i) => ({ ...still, x: still.x + 0.8 * i }), 20, (i) => (i > 7 && i < 11 ? { finger: 400 } : {}));
    expect(r.missed).toBe(3);
    expect(r.tr.lost).toBe(0);
    expect(r.worst).toBeLessThan(0.8);
  });
  it('sem borda no lugar marcado, recusa', () => {
    const g = { w: W, h: H, data: new Uint8Array(W * H).fill(120) };
    expect(new EdgeLineTracker(surfaceImage(g)[0], [100, 100], [300, 100]).flat).toBe(true);
  });
});
