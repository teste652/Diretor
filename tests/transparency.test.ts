import { describe, expect, it } from 'vitest';
import { inspectTransparency } from '../src/core/transparency';

const width = 192;
const height = 160;
const tile = 10;

function rgba(sample: (x: number, y: number) => readonly [number, number, number, number]): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) pixels.set(sample(x, y), (y * width + x) * 4);
  }
  return pixels;
}

function checkerboard(x: number, y: number): readonly [number, number, number, number] {
  const square = (Math.floor(x / tile) + Math.floor(y / tile)) % 2;
  const gray = x % tile === 0 || y % tile === 0 ? 246 : square ? 237 : 255;
  return [gray, gray, gray, 255];
}

describe('inspeção de transparência', () => {
  it('mede a transparência no contorno e na sombra de um recorte', () => {
    const pixels = rgba((x) => [78, 62, 43, x < width / 4 ? 0 : x < width / 2 ? 110 : 255]);
    expect(inspectTransparency(pixels, width, height)).toEqual({
      kind: 'transparent', alphaCoverage: .5, checkerboardEdges: 0,
    });
  });

  it('classifica a foto opaca mesmo com um pixel transparente isolado', () => {
    const pixels = rgba((x, y) => [60 + x, 30 + y, 70, x === 0 && y === 0 ? 0 : 255]);
    expect(inspectTransparency(pixels, width, height)).toEqual({
      kind: 'opaque', alphaCoverage: 1 / (width * height), checkerboardEdges: 0,
    });
  });

  it('acha o xadrez impresso atrás de um objeto e tolera bordas suavizadas', () => {
    const pixels = rgba((x, y) => x > 30 && x < width - 30 && y > 28 && y < height - 25
      ? [72, 45, 28, 255]
      : checkerboard(x, y));
    expect(inspectTransparency(pixels, width, height)).toEqual({
      kind: 'checkerboard', alphaCoverage: 0, checkerboardEdges: 4,
    });
  });

  it('mantém listras cinza como opacas', () => {
    const pixels = rgba((x) => {
      const gray = Math.floor(x / tile) % 2 ? 237 : 255;
      return [gray, gray, gray, 255];
    });
    expect(inspectTransparency(pixels, width, height).kind).toBe('opaque');
  });

  it('mantém uma arte com padrão localizado em um canto como opaca', () => {
    const pixels = rgba((x, y) => x < width * .90 && y < height * .90 ? checkerboard(x, y) : [47, 72, 92, 255]);
    expect(inspectTransparency(pixels, width, height)).toMatchObject({ kind: 'opaque', checkerboardEdges: 2 });
  });

  it('rejeita dimensões incompatíveis com a amostra RGBA', () => {
    expect(() => inspectTransparency(new Uint8ClampedArray(8), 2, 2)).toThrow(RangeError);
  });
});
