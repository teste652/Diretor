import { describe, expect, it } from 'vitest';
import { framesAgree, hasPicture, isRealGpu } from '../src/core/exportSurface';

const frame = (w: number, h: number, paint: (x: number, y: number) => [number, number, number]) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = paint(x, y);
      d.set([r, g, b, 255], (y * w + x) * 4);
    }
  return d;
};
const bars = (x: number): [number, number, number] => (x < 100 ? [255, 0, 0] : x < 200 ? [0, 255, 0] : [0, 0, 255]);

describe('quadro da exportação na placa de vídeo', () => {
  it('reconhece uma placa de verdade e o desenho simulado pelo processador', () => {
    expect(isRealGpu('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(true);
    expect(isRealGpu('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(true);
    expect(isRealGpu('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)')).toBe(false);
    expect(isRealGpu('ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe(false);
    expect(isRealGpu('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe(false);
    expect(isRealGpu('')).toBe(false);
  });

  it('o mesmo quadro com as bordas um fio diferentes vale como igual', () => {
    const a = frame(300, 200, bars);
    // A suavização da borda de cada barra sai diferente: 2 colunas em 300.
    const b = frame(300, 200, (x) => (x === 100 || x === 200 ? [128, 128, 0] : bars(x)));
    expect(framesAgree(a, b)).toBe(true);
    expect(framesAgree(a, a)).toBe(true);
  });

  it('quadro preto, com as cores trocadas ou de ponta-cabeça não vale', () => {
    const a = frame(300, 200, bars);
    expect(framesAgree(a, frame(300, 200, () => [0, 0, 0]))).toBe(false);
    // Vermelho e azul trocados (um driver que entrega BGR).
    expect(framesAgree(a, frame(300, 200, (x) => bars(x).reverse() as [number, number, number]))).toBe(false);
    const grad = frame(300, 200, (_x, y) => [y, y, y]);
    expect(framesAgree(grad, frame(300, 200, (_x, y) => [199 - y, 199 - y, 199 - y]))).toBe(false);
    expect(framesAgree(a, a.slice(0, 400))).toBe(false);
  });

  it('um quadro liso não serve para conferir', () => {
    expect(hasPicture(frame(300, 200, () => [0, 0, 0]))).toBe(false);
    expect(hasPicture(frame(300, 200, () => [40, 90, 200]))).toBe(false);
    expect(hasPicture(frame(300, 200, bars))).toBe(true);
  });
});
