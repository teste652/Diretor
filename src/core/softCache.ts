// Desfocar é o que mais pesa num quadro cheio de formas. Uma imagem macia pode ser feita pequena, uma vez, e crescer na hora
// de pintar sem mudar: a sombra da beirada (src/core/rim.ts) e a forma desfocada (render.ts) ficam guardadas aqui.

export interface SoftImage {
  cv: OffscreenCanvas;
  /** Folga em volta da forma (px da forma). */
  pad: number;
  /** Pixels da imagem por px da forma. */
  q: number;
}
/** Quanto fica guardado, em pixels (64 MB): uma cena cheia usa uma fração disso. */
const ROOM = 16_000_000;
const kept = new Map<string, SoftImage>();
let used = 0;
const area = (s: SoftImage): number => s.cv.width * s.cv.height;

/** A imagem guardada, ou feita agora. Sai primeiro a que está há mais tempo sem uso. */
export function softImage(key: string, make: () => SoftImage): SoftImage {
  let got = kept.get(key);
  if (got) kept.delete(key);
  else used += area((got = make()));
  kept.set(key, got);
  for (const [k, old] of kept) {
    if (used <= ROOM || old === got) break;
    kept.delete(k);
    used -= area(old);
  }
  return got;
}
/** Um canvas vazio para uma forma de `w` por `h`, com a folga em volta. */
export function softCanvas(w: number, h: number, pad: number, q: number): SoftImage {
  return { cv: new OffscreenCanvas(Math.max(1, Math.ceil((w + pad * 2) * q)), Math.max(1, Math.ceil((h + pad * 2) * q))), pad, q };
}
