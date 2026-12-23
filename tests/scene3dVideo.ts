// Um vídeo de mentira com 3D de verdade, para testar o Prender no 3D: uma caixa cheia de manchas, vista por uma câmera
// que gira em volta dela, com um fundo que anda de outro jeito (como a paisagem atrás de um carro).
import type { Gray } from '../src/core/tracking';

export const BOX = { w: 2, h: 1, d: 1.2 };

/** Câmera do quadro `i` de `n`: giro em volta da caixa, chegando perto e olhando um pouco de cima. */
export function boxCamera(i: number, n: number, from = -50, to = 40): { R: number[]; t: number[] } {
  const u = n > 1 ? i / (n - 1) : 0;
  const a = ((from + (to - from) * u) * Math.PI) / 180;
  const e = 0.25;
  const [c, s, ce, se] = [Math.cos(a), Math.sin(a), Math.cos(e), Math.sin(e)];
  // y para baixo: gira em volta do eixo vertical e depois inclina.
  const R = [c, 0, s, -se * -s, ce, -se * c, ce * -s, se, ce * c];
  return { R, t: [0.1 * Math.sin(u * 5), 0.05 * Math.cos(u * 4), 4.4 - 0.8 * u] };
}

/** Onde o ponto da caixa aparece (px do quadro w×h, lente `f` em larguras). */
export function see(cam: { R: number[]; t: number[] }, X: number[], w: number, h: number, f: number): { x: number; y: number; z: number } {
  const { R, t } = cam;
  const p = [0, 1, 2].map((r) => R[r * 3] * X[0] + R[r * 3 + 1] * X[1] + R[r * 3 + 2] * X[2] + t[r]);
  return { x: w / 2 + (f * w * p[0]) / p[2], y: h / 2 + (f * w * p[1]) / p[2], z: p[2] };
}

const hash = (x: number, y: number, s: number) => {
  const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
  return v - Math.floor(v);
};
/** Manchas lisas: um valor por casa, com a passagem de uma para outra suave. */
const blotch = (x: number, y: number, s: number) => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const sm = (q: number) => q * q * (3 - 2 * q);
  const u = sm(x - ix);
  const v = sm(y - iy);
  const a = hash(ix, iy, s) * (1 - u) + hash(ix + 1, iy, s) * u;
  const b = hash(ix, iy + 1, s) * (1 - u) + hash(ix + 1, iy + 1, s) * u;
  return a * (1 - v) + b * v;
};

/** O quadro em cinza. */
export function boxFrame(i: number, n: number, w: number, h: number, f: number, from?: number, to?: number): Gray {
  const { R, t } = boxCamera(i, n, from, to);
  const o = [0, 1, 2].map((k) => -(R[k] * t[0] + R[3 + k] * t[1] + R[6 + k] * t[2]));
  const half = [BOX.w / 2, BOX.h / 2, BOX.d / 2];
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = [(x + 0.5 - w / 2) / (f * w), (y + 0.5 - h / 2) / (f * w), 1];
      const d = [0, 1, 2].map((k) => R[k] * c[0] + R[3 + k] * c[1] + R[6 + k] * c[2]);
      let near = -Infinity;
      let far = Infinity;
      let axis = 0;
      for (let k = 0; k < 3; k++) {
        const a = (-half[k] - o[k]) / d[k];
        const b = (half[k] - o[k]) / d[k];
        if (Math.min(a, b) > near) (near = Math.min(a, b)), (axis = k);
        far = Math.min(far, Math.max(a, b));
      }
      let v: number;
      if (near < far && near > 0) {
        const p = o.map((q, k) => q + d[k] * near);
        const [a, b] = [p[(axis + 1) % 3], p[(axis + 2) % 3]];
        v = 40 + 190 * (0.65 * blotch(a * 9 + 50, b * 9 + 50, axis) + 0.35 * blotch(a * 23 + 9, b * 23 + 9, axis + 5));
      } else v = 120 + 90 * blotch((x / w) * 14 + i * 0.35 + 7, (y / w) * 14 + 3, 11);
      data[y * w + x] = v;
    }
  return { w, h, data };
}
