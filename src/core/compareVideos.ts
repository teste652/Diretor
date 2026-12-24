// Comparar dois vídeos quadro a quadro (o que saiu do Diretor e um de referência): quanto da imagem muda em cada quadro e
// os trechos em que muda. Puro: os quadros chegam pequenos (RGB) do processo principal.

/** O lado maior dos quadros comparados: pequeno o bastante para o ruído da compressão sumir na média. */
export const COMPARE_LONG = 320;
/** Mais que isto num canal é diferença de verdade, não compressão. */
const LEVEL = 34;
/** % da tela diferente que já conta como trecho diferente. */
export const COMPARE_MIN = 1;

export interface DiffSegment {
  start: number;
  end: number;
  /** A maior parte da tela diferente nele (%), e em que instante. */
  percent: number;
  worst: number;
}

/** Quanto da tela mudou, em %. */
export function frameDiff(a: Uint8Array, b: Uint8Array): number {
  const n = Math.floor(Math.min(a.length, b.length) / 3);
  if (!n) return 0;
  let off = 0;
  for (let i = 0; i < n * 3; i += 3) if (Math.abs(a[i] - b[i]) > LEVEL || Math.abs(a[i + 1] - b[i + 1]) > LEVEL || Math.abs(a[i + 2] - b[i + 2]) > LEVEL) off++;
  return (off / n) * 100;
}

/** Os trechos acima de `min` %; dois com menos de um quarto de segundo entre eles são um só. */
export function diffSegments(percents: readonly number[], fps: number, min = COMPARE_MIN): DiffSegment[] {
  const out: DiffSegment[] = [];
  const gap = Math.max(1, Math.round(fps / 4));
  let last = -Infinity;
  percents.forEach((v, i) => {
    if (v <= min) return;
    const cur = out[out.length - 1];
    if (cur && i - last <= gap) {
      cur.end = (i + 1) / fps;
      if (v > cur.percent) (cur.percent = v), (cur.worst = i / fps);
    } else out.push({ start: i / fps, end: (i + 1) / fps, percent: v, worst: i / fps });
    last = i;
  });
  const r = (x: number, k: number) => Math.round(x * k) / k;
  return out.map((s) => ({ start: r(s.start, 1000), end: r(s.end, 1000), percent: r(s.percent, 10), worst: r(s.worst, 1000) }));
}

export interface VideoComparison {
  fps: number;
  /** Quantos quadros foram comparados e quantos passam do limite. */
  frames: number;
  different: number;
  /** Em %, na média do vídeo todo. */
  mean: number;
  duration: [number, number];
  segments: DiffSegment[];
  /** Um valor por quadro (%), para o gráfico. */
  percents: number[];
  /** Os piores trechos: cada linha é o primeiro vídeo, o segundo e o mapa da diferença (PNG), com os instantes. */
  sheet: { png: Uint8Array; times: number[] } | null;
  note?: string;
}
