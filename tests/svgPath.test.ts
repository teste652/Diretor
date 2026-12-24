import { describe, expect, it } from 'vitest';
import { cutPolys, flattenPath, parsePath, polyBox, polyLength } from '../src/core/svgPath';

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('traçado do SVG', () => {
  it('lê absoluto, relativo, H, V e números grudados', () => {
    expect(parsePath('m10 10h5v5l-5-5z')).toEqual([['M', [10, 10]], ['H', [15]], ['V', [15]], ['L', [10, 10]], ['Z', []]]);
    expect(parsePath('M0,0 10,0 10,10')?.map((c) => c[0]).join('')).toBe('MLL');
    expect(parsePath('M0 0.5.5')).toBeNull();
    for (const bad of ['', 'L1 1', 'M1', 'olá', 'M0 0 X 1']) expect(parsePath(bad)).toBeNull();
  });

  it('círculo de arcos e de curvas mede certo', () => {
    const c = flattenPath('M-50 0a50 50 0 1 1 100 0a50 50 0 1 1-100 0Z', 0.01);
    near(polyLength(c), 2 * Math.PI * 50, 0.2);
    expect(polyBox(c).map((n) => Math.round(n))).toEqual([-50, -50, 100, 100]);
    const q = flattenPath('M0 0C0 55.2 44.8 100 100 100', 0.01);
    near(polyLength(q), (Math.PI * 100) / 2, 0.2);
    // S e T espelham o controle de antes.
    expect(flattenPath('M0 0Q50 100 100 0T200 0').length).toBe(1);
    near(polyBox(flattenPath('M0 0Q50 100 100 0T200 0', 0.01))[1], -50, 0.1);
  });

  it('corta de um tanto a outro, com as pontas e a direção', () => {
    const l = flattenPath('M0 0H100V100');
    const r = cutPolys(l, 0.25, 0.75);
    expect(r.polys[0].pts).toEqual([[50, 0], [100, 0], [100, 50]]);
    expect(r.start).toEqual({ at: [50, 0], angle: 0 });
    near(r.end!.angle, Math.PI / 2);
    expect(cutPolys(l, 0.5, 0.5).polys).toEqual([]);
    const two = flattenPath('M0 0H100M0 50H100');
    expect(cutPolys(two, 0, 0.5).polys).toHaveLength(1);
    expect(cutPolys(two, 0, 0.5, true).polys.map((p) => p.pts[1][0])).toEqual([50, 50]);
    expect(cutPolys(flattenPath('M0 0H10V10Z'), 0, 1).polys[0].closed).toBe(true);
  });
});
