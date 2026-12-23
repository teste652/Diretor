/** A lente e as matrizes 3D de uma superfície a partir das homografias dela em cada quadro (os 4 cantos prontos). */
import { PLANE_FOCAL } from './solve3d';

/**
 * A lente (em larguras do vídeo) que explica os cantos: a superfície é um retângulo que gira na frente da câmera, então
 * os dois lados dela continuam perpendiculares e com a mesma proporção em todos os quadros. É o que dá a profundidade de
 * uma letra com volume. Sem giro que baste para saber, a suposta (PLANE_FOCAL).
 */
export function cornerLens(rows: { H: number[]; area: number }[]): number {
  const cost = (f: number) => {
    let sum = 0;
    let all = 0;
    const ratio: [number, number][] = [];
    for (const { H, area } of rows) {
      const x = [H[0] / f, H[3] / f, H[6]];
      const y = [H[1] / f, H[4] / f, H[7]];
      const [lx, ly] = [Math.hypot(...x), Math.hypot(...y)];
      const c = (x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) / (lx * ly);
      const k = Math.sqrt(area);
      sum += k * c * c;
      all += k;
      ratio.push([Math.log(lx / ly), k]);
    }
    const mean = ratio.reduce((s, [r, k]) => s + r * k, 0) / all;
    return (sum + ratio.reduce((s, [r, k]) => s + k * (r - mean) ** 2, 0)) / all;
  };
  const base = cost(PLANE_FOCAL);
  let best = PLANE_FOCAL;
  let least = base;
  let most = base;
  for (let f = 0.4; f < 12; f *= 1.02) {
    const c = cost(f);
    if (c < least) [best, least] = [f, c];
    most = Math.max(most, c);
  }
  // Todas as lentes explicam quase igual (ela não gira): não dá para saber.
  return most < 1e-4 || least > most * 0.5 || best < 0.41 || best > 11.5 ? PLANE_FOCAL : best;
}

/**
 * As matrizes 3×4 (as do solve) das homografias `H` (3×3, linhas primeiro, do retângulo com o meio na origem para a tela).
 * No quadro `ref`, tamanho 1 é o tamanho da tela.
 */
export function cornerMatrices(rows: { H: number[]; area: number }[], ref: number): { focal: number; m: number[][] } {
  // A escala da homografia é livre: a distância do meio sai do tamanho dos lados, já com a lente.
  const f = cornerLens(rows);
  const side = (H: number[]) => Math.sqrt(Math.hypot(H[0] / f, H[3] / f, H[6]) * Math.hypot(H[1] / f, H[4] / f, H[7])) / H[8];
  const side0 = side(rows[ref].H);
  const m = rows.map(({ H: H0 }) => {
    const s = side0 / side(H0) / H0[8];
    const H = H0.map((x) => x * s);
    // A direção para fora da superfície, com a lente.
    const x = [H[0] / f, H[3] / f, H[6]];
    const y = [H[1] / f, H[4] / f, H[7]];
    const n = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    const k = Math.sqrt(Math.hypot(...x) * Math.hypot(...y)) / (Math.hypot(...n) || 1);
    return [H[0], H[1], n[0] * k * f, H[2], H[3], H[4], n[1] * k * f, H[5], H[6], H[7], n[2] * k, H[8]];
  });
  return { focal: f, m };
}

/**
 * Os cantos presos na 0.1.465, antes do volume: a lente era a suposta e a espessura saía para a frente da letra. As
 * mesmas homografias com a lente medida; a letra plana cai nos mesmos pixels.
 */
export function renewCorners(m: number[][], [w, h]: [number, number], ref: number): { focal: number; m: number[][] } {
  const rows = m.map((r) => {
    const H = [r[0], r[1], r[3], r[4], r[5], r[7], r[8], r[9], r[11]];
    const q = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => {
      const z = (H[6] * x + H[7] * y) / 2 + H[8];
      return [((H[0] * x + H[1] * y) / 2 + H[2]) / z, ((H[3] * x + H[4] * y) / 2 + H[5]) / z];
    });
    return { H, area: Math.abs((q[2][0] - q[0][0]) * (q[3][1] - q[1][1]) - (q[2][1] - q[0][1]) * (q[3][0] - q[1][0])) / 2 };
  });
  return cornerMatrices(rows, ref);
}
