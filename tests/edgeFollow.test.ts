import { describe, expect, it } from 'vitest';
import { EdgeFollower, edgeTrackStore, lowSpans, reduceShapes, type Rgb, smoothFrames } from '../src/core/edgeFollow';
import { type ClipMask, maskItems } from '../src/core/mask';
import { base, clip, fails, run } from './fixtures';

/** Quadro w×h com um disco escuro (o cabelo) de raio r em (cx, cy) sobre um fundo; `low`: o lado direito do fundo quase igual ao disco. */
function frame(w: number, h: number, cx: number, cy: number, r: number, low = false): Rgb {
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      // Borda lisa de 1 px (como num vídeo de verdade).
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r;
      const a = Math.min(1, Math.max(0, 0.5 - d));
      const bg = low && x > cx + r * 0.5 ? [40, 34, 30] : [90, 170, 80];
      const fg = [35, 28, 24];
      for (let c = 0; c < 3; c++) data[o + c] = Math.round(fg[c] * a + bg[c] * (1 - a));
    }
  return { w, h, data };
}
const circle = (cx: number, cy: number, r: number, n = 32): [number, number][] =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * Math.PI * 2), cy + r * Math.sin((i / n) * Math.PI * 2)] as [number, number]);
const err = (pts: [number, number][], cx: number, cy: number, r: number) => Math.max(...pts.map(([x, y]) => Math.abs(Math.hypot(x - cx, y - cy) - r)));

/** O disco com a borda BORRADA (degradê linear de `ramp` px, como cabelo fora de foco) e um chiado de vídeo. */
function blurred(w: number, h: number, cx: number, cy: number, r: number, ramp: number, seed: number): Rgb {
  const data = new Uint8Array(w * h * 3);
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      const a = Math.min(1, Math.max(0, 0.5 - (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r) / ramp));
      const n = rnd() * 16;
      const bg = [90, 170, 80];
      const fg = [35, 28, 24];
      for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, Math.min(255, Math.round(fg[c] * a + bg[c] * (1 - a) + n)));
    }
  return { w, h, data };
}

describe('seguir a borda', () => {
  it('gruda na borda de verdade quadro a quadro, mesmo com o palpite errando alguns px', () => {
    const f = new EdgeFollower({ band: 8 });
    const all = new Array(32).fill(true);
    for (let k = 0; k < 6; k++) {
      const cx = 100 + k * 2;
      const r = 50 + k * 0.5;
      // O palpite (a forma interpolada entre keyframes) fica atrasado 3 px e 3 px maior.
      const res = f.next(frame(200, 200, cx, 100, r), circle(cx - 3, 100, r + 3), all);
      expect(err(res.pts, cx, 100, r)).toBeLessThan(1);
      expect(res.score).toBeGreaterThan(0.6);
    }
  });

  it('borda borrada (~10 px): com soft, cada ponto vai para o meio do degradê e não pula pelo platô', () => {
    const run = (soft: number) => {
      const f = new EdgeFollower({ band: 8, soft });
      let worst = 0;
      let bias = 0;
      for (let k = 0; k < 8; k++) {
        const cx = 100 + k;
        const res = f.next(blurred(220, 200, cx, 100, 50, 10, k + 1), circle(cx - 3, 100, 53), new Array(32).fill(true));
        const ds = res.pts.map(([x, y]) => Math.hypot(x - cx, y - 100) - 50);
        worst = Math.max(worst, ...ds.map(Math.abs));
        bias = Math.max(bias, Math.abs(ds.reduce((a, b) => a + b, 0) / ds.length));
      }
      return { worst, bias };
    };
    const sharp = run(0);
    const soft = run(10);
    // Medido: sem soft até ~3,5 px de erro; com soft, menos de 1 px e sem puxar para um lado.
    expect(sharp.worst).toBeGreaterThan(2);
    expect(soft.worst).toBeLessThan(1.2);
    expect(soft.bias).toBeLessThan(0.3);
  });

  it('só os pontos escolhidos andam; os outros ficam no palpite', () => {
    const f = new EdgeFollower({ band: 8 });
    const guess = circle(100, 100, 54);
    const active = guess.map((_, i) => i < 8);
    const res = f.next(frame(200, 200, 100, 100, 50), guess, active);
    for (let i = 0; i < 32; i++) {
      const d = Math.hypot(res.pts[i][0] - 100, res.pts[i][1] - 100);
      if (i < 8) expect(Math.abs(d - 50)).toBeLessThan(1);
      else expect(d).toBeCloseTo(54, 5);
    }
  });

  it('borda fraca (cabelo escuro contra fundo escuro) baixa a confiança daqueles pontos', () => {
    const f = new EdgeFollower({ band: 8 });
    const res = f.next(frame(200, 200, 100, 100, 50, true), circle(100, 100, 52), new Array(32).fill(true));
    // O ponto 0 fica à direita (no fundo escuro); o 16, à esquerda (no verde).
    expect(res.conf[0]).toBeLessThan(0.3);
    expect(res.conf[16]).toBeGreaterThan(0.7);
    expect(res.score).toBeLessThan(0.45);
  });

  it('alisar no tempo tira o tremido e guardar só os quadros que bastam', () => {
    const frames = Array.from({ length: 11 }, (_, k) => [[k + (k % 2 ? 0.3 : -0.3), 0] as [number, number]]);
    const sm = smoothFrames(frames, [true], 2);
    expect(Math.abs(sm[5][0][0] - 5)).toBeLessThan(0.15);
    const lin = Array.from({ length: 30 }, (_, k) => ({ t: k / 30, pts: [[k, 2 * k] as [number, number]] }));
    expect(reduceShapes(lin, 0.1).length).toBe(2);
    const bent = lin.map((f, k) => (k === 15 ? { ...f, pts: [[20, 30] as [number, number]] } : f));
    expect(reduceShapes(bent, 0.1).map((f) => f.t)).toContain(0.5);
  });

  it('os trechos com pouca confiança saem juntos', () => {
    const tr = { frames: [0.6, 0.2, 0.3, 0.9, 0.1].map((score, k) => ({ t: k / 60, pts: [], score })) };
    expect(lowSpans(tr)).toEqual([
      [1 / 60, 2 / 60],
      [4 / 60, 4 / 60],
    ]);
  });

  it('followEdge troca a forma no trecho seguido pelos quadros que bastam (e recusa se os pontos mudaram)', () => {
    const pts: [number, number][] = [
      [-10, -40],
      [10, -40],
      [15, 40],
      [-15, 40],
    ];
    let p = run(base(), [
      { op: 'setMask', clipId: 'v1', points: pts, person: true },
      { op: 'setMaskShape', clipId: 'v1', t: 0, points: pts },
      { op: 'setMaskShape', clipId: 'v1', t: 2, points: pts },
      { op: 'setMaskShape', clipId: 'v1', t: 4, points: pts },
    ]);
    const frames = Array.from({ length: 61 }, (_, k) => ({ t: 1 + k / 60, pts: pts.map(([x, y]) => [x + k * 0.1, y] as [number, number]), score: 1 }));
    edgeTrackStore.set('edge1', { id: 'edge1', clipId: 'v1', index: 0, count: 4, frames, conf: frames.map(() => [1, 1, 1, 1]), active: [true, true, true, true] });
    p = run(p, [{ op: 'followEdge', edgeTrackId: 'edge1' }]);
    const keys = clip(p, 'v1').props.maskPath.keyframes;
    // O de 2 s (dentro do trecho) saiu; os de 0 e 4 ficam; o trecho virou só as pontas (é uma reta no tempo).
    expect(keys.map((k) => k.t)).toEqual([0, 1, 2, 4]);
    expect(keys[2].pts![0][0]).toBeCloseTo(-4, 5);
    expect(maskItems((clip(p, 'v1') as { mask?: ClipMask }).mask)[0].points!.length).toBe(4);
    const changed = run(p, [{ op: 'addMaskPoint', clipId: 'v1', after: 0, x: 0, y: -40 }]);
    expect(fails(changed, [{ op: 'followEdge', edgeTrackId: 'edge1' }])).toMatch(/mudou de pontos/);
    expect(fails(p, [{ op: 'followEdge', edgeTrackId: 'nada' }])).toMatch(/não encontrada/);
  });
});
