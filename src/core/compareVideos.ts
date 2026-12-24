// Comparar dois vídeos quadro a quadro (o que saiu do Diretor e um de referência): quanto da imagem muda em cada quadro e
// os trechos em que muda. Puro: os quadros chegam pequenos (RGB) do processo principal.

/** O lado maior dos quadros comparados: pequeno o bastante para o ruído da compressão sumir na média. */
export const COMPARE_LONG = 320;
/** De perto: o lado maior e o limite, para achar uma borda que andou poucos px. */
export const COMPARE_CLOSE = { long: 1280, min: 0.05 };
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
  /** Onde muda no pior instante (% da tela: canto de cima à esquerda, largura e altura). */
  box?: [number, number, number, number];
}

/** Quanto da tela mudou, em %. */
export function frameDiff(a: Uint8Array, b: Uint8Array): number {
  const n = Math.floor(Math.min(a.length, b.length) / 3);
  if (!n) return 0;
  let off = 0;
  for (let i = 0; i < n * 3; i += 3) if (Math.abs(a[i] - b[i]) > LEVEL || Math.abs(a[i + 1] - b[i + 1]) > LEVEL || Math.abs(a[i + 2] - b[i + 2]) > LEVEL) off++;
  return (off / n) * 100;
}

/** A caixa do que mudou (% da tela). Ponto solto é ruído: só conta quem tem vizinhos diferentes também. */
export function diffBox(a: Uint8Array, b: Uint8Array, w: number, h: number): [number, number, number, number] | undefined {
  const off = new Uint8Array(w * h);
  for (let i = 0; i < off.length; i++) for (let c = 0; c < 3; c++) if (Math.abs(a[i * 3 + c] - b[i * 3 + c]) > LEVEL) off[i] = 1;
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!off[i] || off[i - 1] + off[i + 1] + off[i - w] + off[i + w] < 2) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const pct = (v: number, full: number) => Math.round((v / full) * 1000) / 10;
  return x1 < 0 ? undefined : [pct(x0, w), pct(y0, h), pct(x1 - x0 + 1, w), pct(y1 - y0 + 1, h)];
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
  /** O segundo do primeiro vídeo em que a comparação começa. */
  start: number;
  /** % da tela a partir do qual um quadro conta como diferente. */
  min: number;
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
