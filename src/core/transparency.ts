export type TransparencyKind = 'transparent' | 'opaque' | 'checkerboard';

export interface TransparencyInspection {
  kind: TransparencyKind;
  /** Fração de pixels com opacidade abaixo de 97%, na amostra analisada. */
  alphaCoverage: number;
  /** Bordas com o mesmo padrão regular de duas cores neutras, em ambos os eixos. */
  checkerboardEdges: number;
}

const MIN_ALPHA_COVERAGE = .0025;
const ALPHA_CUTOFF = 247;
const SHADE_TOLERANCE = 4;

type Pattern = { dark: number; light: number; pitch: number };

/** Procura blocos igualmente espaçados de duas cores cinza em uma linha da borda. */
function edgePattern(width: number, grayAt: (i: number) => number): Pattern | null {
  const values = new Int16Array(width);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < width; i++) {
    const gray = grayAt(i);
    values[i] = gray;
    // Abaixo de um cinza médio, pode ser um padrão da própria arte.
    if (gray >= 96) histogram[gray]++;
  }

  const weights = histogram.map((_, tone) => {
    let count = 0;
    for (let i = Math.max(96, tone - SHADE_TOLERANCE); i <= Math.min(255, tone + SHADE_TOLERANCE); i++) count += histogram[i];
    return count;
  });
  const peak = (exclude?: number) => {
    let tone = 96;
    let count = 0;
    for (let i = 96; i < weights.length; i++) {
      if (exclude !== undefined && Math.abs(i - exclude) < 13) continue;
      if (weights[i] < count || (weights[i] === count && histogram[i] <= histogram[tone])) continue;
      tone = i;
      count = weights[i];
    }
    return { tone, count };
  };
  const first = peak();
  const second = peak(first.tone);
  if (second.count < width * .20 || first.count + second.count < width * .78) return null;

  const starts: number[] = [];
  let previous: number | undefined;
  for (let i = 0; i < values.length; i++) {
    const gray = values[i];
    const tone = Math.abs(gray - first.tone) <= SHADE_TOLERANCE
      ? first.tone
      : Math.abs(gray - second.tone) <= SHADE_TOLERANCE ? second.tone : undefined;
    if (tone === undefined || tone === previous) continue;
    starts.push(i);
    previous = tone;
  }
  // Despreza as duas pontas, que podem conter quadrados parciais.
  const widths = starts.slice(2).map((start, i) => start - starts[i + 1]);
  if (widths.length < 6) return null;
  const sorted = [...widths].sort((a, b) => a - b);
  const pitch = sorted[Math.floor(sorted.length / 2)];
  if (pitch < 4 || pitch > width / 7) return null;
  const tolerance = Math.max(2, pitch * .19);
  if (widths.filter((value) => Math.abs(value - pitch) <= tolerance).length < widths.length * .90) return null;

  return { dark: Math.min(first.tone, second.tone), light: Math.max(first.tone, second.tone), pitch };
}

function checkerboardEdges(pixels: Uint8ClampedArray, width: number, height: number): number {
  if (Math.min(width, height) < 40) return 0;
  const side = Math.min(width, height);
  const offsets = new Set([0, Math.round(side * .018), Math.round(side * .038), Math.round(side * .058)]);
  const grayAt = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    if (pixels[i + 3] < 250 || Math.max(r, g, b) - Math.min(r, g, b) > 7) return -1;
    return Math.round((r + g + b) / 3);
  };
  const edges: Pattern[][] = [[], [], [], []];
  for (const offset of offsets) {
    const lines = [
      edgePattern(width, (x) => grayAt(x, offset)),
      edgePattern(width, (x) => grayAt(x, height - 1 - offset)),
      edgePattern(height, (y) => grayAt(offset, y)),
      edgePattern(height, (y) => grayAt(width - 1 - offset, y)),
    ];
    lines.forEach((pattern, i) => { if (pattern) edges[i].push(pattern); });
  }

  let matches = 0;
  for (const reference of edges.flat()) {
    const consistent = edges.map((patterns) => patterns.some((pattern) =>
      Math.abs(pattern.pitch - reference.pitch) <= Math.max(2, reference.pitch * .16) &&
      Math.abs(pattern.dark - reference.dark) <= 8 && Math.abs(pattern.light - reference.light) <= 8,
    ));
    if ((consistent[0] || consistent[1]) && (consistent[2] || consistent[3])) {
      matches = Math.max(matches, consistent.filter(Boolean).length);
    }
  }
  return matches;
}

/** Classifica uma amostra RGBA sem modificar a imagem. O xadrez é só um indício. */
export function inspectTransparency(pixels: Uint8ClampedArray, width: number, height: number): TransparencyInspection {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || pixels.length !== width * height * 4) {
    throw new RangeError('Amostra RGBA inválida.');
  }
  let transparent = 0;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] <= ALPHA_CUTOFF) transparent++;
  }
  const alphaCoverage = transparent / (width * height);
  if (alphaCoverage >= MIN_ALPHA_COVERAGE) return { kind: 'transparent', alphaCoverage, checkerboardEdges: 0 };

  const edges = checkerboardEdges(pixels, width, height);
  return { kind: edges >= 3 ? 'checkerboard' : 'opaque', alphaCoverage, checkerboardEdges: edges };
}
