/**
 * Ímã ao arrastar uma camada na prévia: o meio dela gruda no meio do quadro e as bordas grudam nas bordas do quadro,
 * dentro de uma folga pequena (medida na tela, para valer igual com a prévia grande ou pequena).
 */
export interface SnapHit {
  /** Quanto somar ao arraste para a camada encostar. */
  delta: number;
  /** Onde passa a linha guia (px do projeto, no mesmo eixo). */
  guide: number;
}

/** Folga do ímã, em pixels da tela. */
export const SNAP_SCREEN_PX = 8;

/**
 * Um eixo do ímã. `center` é o meio da camada já com o arraste; `half` é a metade do tamanho dela nesse eixo (null
 * quando as bordas não servem de referência: camada girada); `size` é o tamanho do quadro e `tol` a folga (px do
 * projeto). Ganha o encaixe mais perto; empate, o meio.
 */
export function snapAxis(center: number, half: number | null, size: number, tol: number): SnapHit | null {
  const tries: SnapHit[] = [{ delta: size / 2 - center, guide: size / 2 }];
  if (half !== null && half > 0 && half * 2 < size - tol) {
    tries.push({ delta: half - center, guide: 0 }, { delta: size - half - center, guide: size });
  }
  let best: SnapHit | null = null;
  for (const s of tries) if (Math.abs(s.delta) <= tol && (!best || Math.abs(s.delta) < Math.abs(best.delta))) best = s;
  return best;
}

/** Shift ao arrastar: só o eixo em que o mouse andou mais (o outro fica onde estava). */
export function lockAxis(dx: number, dy: number): { dx: number; dy: number } {
  return Math.abs(dx) >= Math.abs(dy) ? { dx, dy: 0 } : { dx: 0, dy };
}
