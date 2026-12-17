/**
 * Rolagem pela borda: arrastando (seleção, trecho marcado, clipe ou borda de clipe) até perto da borda da
 * linha do tempo, ela anda sozinha para aquele lado, mais rápido quanto mais perto (ou além) da borda.
 */

/** Largura (px) da faixa perto da borda que faz rolar. */
export const EDGE_ZONE = 48;
/** Passo máximo por quadro (px). */
export const EDGE_MAX_STEP = 28;

/** Quanto rolar neste quadro (px, negativo para a esquerda) com o ponteiro em x, numa área de left a right. */
export function edgeScrollStep(x: number, left: number, right: number, zone = EDGE_ZONE, max = EDGE_MAX_STEP): number {
  if (right - left < zone * 3) zone = Math.max(8, (right - left) / 3);
  if (x < left + zone) return -Math.max(1, Math.min(max, Math.round(((left + zone - x) / zone) * max)));
  if (x > right - zone) return Math.max(1, Math.min(max, Math.round(((x - (right - zone)) / zone) * max)));
  return 0;
}

/**
 * Enquanto o arrasto dura, `update(clientX)` a cada movimento; a cada quadro em que a área rola,
 * `onScrolled()` é chamado para o arrasto se refazer com a rolagem nova. `stop()` ao soltar.
 * `range`: até onde a rolagem pode ir neste arrasto ([mínimo, máximo] do scrollLeft), para não levar embora o que
 * está sendo arrastado (o efeito de dentro de um clipe não passa das pontas dele).
 */
export function createEdgeScroller(getEl: () => HTMLElement | null, onScrolled: () => void, range?: () => readonly [number, number] | null) {
  let x: number | null = null;
  let frame = 0;
  const tick = () => {
    frame = 0;
    const el = getEl();
    if (!el || x === null) return;
    const r = el.getBoundingClientRect();
    const step = edgeScrollStep(x, r.left, r.left + el.clientWidth);
    if (!step) return;
    const before = el.scrollLeft;
    const lim = range?.();
    const next = before + step;
    el.scrollLeft = lim ? (step < 0 ? Math.max(Math.min(before, lim[0]), next) : Math.min(Math.max(before, lim[1]), next)) : next;
    if (el.scrollLeft === before) return; // chegou ao começo ou ao fim
    onScrolled();
    frame = requestAnimationFrame(tick);
  };
  return {
    update(clientX: number) {
      x = clientX;
      if (!frame) frame = requestAnimationFrame(tick);
    },
    stop() {
      x = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
