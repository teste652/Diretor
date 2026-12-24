// A borda do recorte automático da pessoa, na hora de desenhar: firmar, decidir pela cor do vídeo (cabelo, fundo),
// fechar vãos e mover o contorno para fora ou para dentro. Aqui fica a conta em si, no processador (testes e reserva);
// a placa de vídeo faz a mesma em src/renderer/matteEdgePass.ts.
//
// Mover a borda é tomar o maior (crescer) ou o menor (encolher) valor em volta: a borda anda inteira, com o mesmo
// degradê. Somar cópias deslocadas, como era antes, engrossava o degradê e deixava um serrilhado.

/** Tudo em px da imagem do recorte. */
export interface MatteEdge {
  /** Para fora (+) ou para dentro (−), em volta toda. */
  offset: number;
  left: number;
  top: number;
  right: number;
  /** 0 a 1. */
  firm: number;
  /** Tirar franja, 0 a 1: quanto de transparência já conta como fundo. */
  trim: number;
  /** Raio dos vãos que fecham. */
  fill: number;
  hair?: MatteColor;
  skip?: MatteColor;
  /** Só o que tem esta cor fica (o traço do pincel com cor). */
  only?: MatteColor;
}
export interface MatteColor {
  /** 0 a 1. */
  rgb: [number, number, number];
  /** 0 a 1. */
  tol: number;
}

export const matteEdgeIdle = (e: MatteEdge): boolean => [e.offset, e.left, e.top, e.right].every((v) => Math.abs(v) < 0.01) && e.firm <= 0 && e.trim <= 0 && e.fill < 0.05 && !e.hair && !e.skip && !e.only;

/** Com a franja toda tirada, só fica o que a IA vê como 90% pessoa ou mais. */
export const TRIM_MAX = 0.9;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Quanto uma cor parece com a escolhida (1: é ela; 0: longe). A luz pesa menos que o tom, como o olho vê o cabelo. */
export function colorClose(r: number, g: number, b: number, c: MatteColor): number {
  const dr = r - c.rgb[0];
  const dg = g - c.rgb[1];
  const db = b - c.rgb[2];
  const y = 0.299 * dr + 0.587 * dg + 0.114 * db;
  const d = Math.sqrt(y * y + 0.8 * ((dr - y) * (dr - y) + (db - y) * (db - y)));
  const lim = 0.02 + c.tol * 0.6;
  return 1 - smooth(lim * 0.6, lim, d);
}

/** O ponto do recorte depois de firmar e olhar a cor. */
export function matteLevel(a: number, e: MatteEdge, rgb?: readonly [number, number, number]): number {
  let v = a;
  if (rgb && e.only) v *= colorClose(...rgb, e.only);
  if (rgb && e.skip) v *= 1 - colorClose(...rgb, e.skip) * (1 - smooth(0.7, 0.95, a));
  // O fio que a IA mal viu, mas é da cor do cabelo, conta como cabelo.
  if (rgb && e.hair) v = Math.max(v, smooth(0.06, 0.22, a) * colorClose(...rgb, e.hair));
  // A franja sai só do lado do fundo: o que é pessoa inteira não muda.
  const cut = TRIM_MAX * e.trim;
  v = Math.max(0, (v - cut) / (1 - cut));
  const lo = 0.45 * e.firm;
  return clamp01((v - lo) / (1 - 2 * lo));
}

/** Um passe: o maior (`sign` 1) ou menor (−1) valor entre os pontos de `from` a `to` px na direção `dx, dy`. */
export interface MattePass {
  dx: number;
  dy: number;
  from: number;
  to: number;
  sign: 1 | -1;
}

/** Um octógono de raio `r` são 4 riscos (deitado, em pé e os dois tortos), um passe cada. */
function octagon(r: number, sign: 1 | -1): MattePass[] {
  if (r < 0.01) return [];
  const h = r / (1 + Math.SQRT2);
  const d = Math.SQRT1_2;
  return [
    [1, 0],
    [0, 1],
    [d, d],
    [d, -d],
  ].map(([dx, dy]) => ({ dx, dy, from: -h, to: h, sign }));
}
/** Um lado só: a borda daquele lado anda `v` px para fora (+) ou para dentro (−). */
const oneSide = (v: number, dx: number, dy: number): MattePass[] => (Math.abs(v) < 0.01 ? [] : [{ dx, dy, from: 0, to: v, sign: v > 0 ? 1 : -1 }]);

/** Os passes, na ordem: fechar vãos (cresce e encolhe o mesmo tanto) já somado com o Contorno, e depois os lados. */
export function mattePasses(e: MatteEdge): MattePass[] {
  const fill = Math.max(0, e.fill);
  return [...octagon(fill + Math.max(0, e.offset), 1), ...octagon(fill + Math.max(0, -e.offset), -1), ...oneSide(e.left, 1, 0), ...oneSide(e.top, 0, 1), ...oneSide(e.right, -1, 0)];
}

/** Os pontos lidos num passe, no máximo a 1 px um do outro (as pontas sempre entram). */
export const passSteps = (s: MattePass): number => Math.max(1, Math.ceil(Math.abs(s.to - s.from) - 1e-6));

/** A borda pronta, no processador: `alpha` (0 a 255) e, para as regras de cor, o vídeo do mesmo tamanho em RGBA. */
export function matteEdgeCpu(alpha: Uint8Array | Uint8ClampedArray, w: number, h: number, e: MatteEdge, rgba?: Uint8Array | Uint8ClampedArray): Uint8ClampedArray {
  let cur = new Float32Array(w * h);
  for (let i = 0; i < cur.length; i++) cur[i] = matteLevel(alpha[i] / 255, e, rgba && [rgba[i * 4] / 255, rgba[i * 4 + 1] / 255, rgba[i * 4 + 2] / 255]);
  const at = (x: number, y: number) => cur[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  const sample = (x: number, y: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const a = fx ? at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx : at(x0, y0);
    return fy ? a * (1 - fy) + (fx ? at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx : at(x0, y0 + 1)) * fy : a;
  };
  for (const s of mattePasses(e)) {
    const out = new Float32Array(w * h);
    const n = passSteps(s);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = at(x, y);
        for (let i = 0; i <= n; i++) {
          const q = s.from + ((s.to - s.from) * i) / n;
          const m = sample(x + s.dx * q, y + s.dy * q);
          if (s.sign > 0 ? m > v : m < v) v = m;
        }
        out[y * w + x] = v;
      }
    cur = out;
  }
  return Uint8ClampedArray.from(cur, (v) => v * 255);
}
