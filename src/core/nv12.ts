// O quadro pronto da exportação em NV12 (a luz de cada ponto e a cor de cada 2×2 pontos), que é o que o Quick Sync e o
// x264 recebem: 3 MB num quadro de 1080x1920, em vez dos 8 MB do RGBA. As contas daqui e as do shader da placa
// (src/renderer/nv12Pass.ts) são as mesmas: BT.709 em faixa limitada, com que o MP4 sai marcado.

/** O quadro cabe no arranjo que a placa monta (4 bytes por ponto da imagem dela)? */
export const nv12Fits = (w: number, h: number): boolean => w > 0 && h > 0 && w % 4 === 0 && h % 2 === 0;

export const nv12Size = (w: number, h: number): number => (w * h * 3) / 2;

const KR = 0.2126;
const KB = 0.0722;
/** Pesos de R, G e B em cada componente, já na faixa limitada (luz de 16 a 235, cor de 16 a 240). */
export const NV12_Y = [KR, 1 - KR - KB, KB].map((k) => (k * 219) / 255) as [number, number, number];
export const NV12_U = [-KR, -(1 - KR - KB), 1 - KB].map((k) => (k * 224) / 255 / (2 * (1 - KB))) as [number, number, number];
export const NV12_V = [1 - KR, -(1 - KR - KB), -KB].map((k) => (k * 224) / 255 / (2 * (1 - KR))) as [number, number, number];

/** RGBA (opaco) para NV12 no processador: quando a placa não lê o quadro, e para conferir o que ela leu. */
export function rgbaToNv12(rgba: ArrayLike<number>, w: number, h: number, into?: Uint8Array): Uint8Array {
  const out = into ?? new Uint8Array(nv12Size(w, h));
  const [yr, yg, yb] = NV12_Y;
  const [ur, ug, ub] = NV12_U;
  const [vr, vg, vb] = NV12_V;
  const row = w * 4;
  let uv = w * h;
  for (let y = 0; y < h; y += 2) {
    let a = y * row;
    let b = a + row;
    let ya = y * w;
    let yb2 = ya + w;
    for (let x = 0; x < w; x += 2, a += 8, b += 8) {
      const r0 = rgba[a], g0 = rgba[a + 1], b0 = rgba[a + 2];
      const r1 = rgba[a + 4], g1 = rgba[a + 5], b1 = rgba[a + 6];
      const r2 = rgba[b], g2 = rgba[b + 1], b2 = rgba[b + 2];
      const r3 = rgba[b + 4], g3 = rgba[b + 5], b3 = rgba[b + 6];
      // Somar 0,5 e cortar é arredondar (tudo aqui é positivo).
      out[ya++] = 16.5 + yr * r0 + yg * g0 + yb * b0;
      out[ya++] = 16.5 + yr * r1 + yg * g1 + yb * b1;
      out[yb2++] = 16.5 + yr * r2 + yg * g2 + yb * b2;
      out[yb2++] = 16.5 + yr * r3 + yg * g3 + yb * b3;
      const r = (r0 + r1 + r2 + r3) / 4;
      const g = (g0 + g1 + g2 + g3) / 4;
      const bl = (b0 + b1 + b2 + b3) / 4;
      out[uv++] = 128.5 + ur * r + ug * g + ub * bl;
      out[uv++] = 128.5 + vr * r + vg * g + vb * bl;
    }
  }
  return out;
}
