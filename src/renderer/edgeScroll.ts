// Arrastar na linha do tempo (seleção, trecho marcado ou agulha) até a borda faz a área rolar sozinha para aquele
// lado, como no Premiere: dá para alcançar o que está fora da tela sem soltar o mouse.
import { edgeScrollStep } from './timelineLogic';

export interface EdgeScroller {
  /** A posição do mouse mudou (clientX). Perto da borda, começa a rolar. */
  update(clientX: number): void;
  stop(): void;
}

/** `onStep` roda depois de cada passo de rolagem, para a seleção crescer junto com a área. */
export function createEdgeScroller(scroller: () => HTMLElement | null, onStep: (clientX: number) => void): EdgeScroller {
  let x: number | null = null;
  let frame = 0;
  const tick = () => {
    frame = 0;
    const el = scroller();
    if (!el || x === null) return;
    const r = el.getBoundingClientRect();
    const step = edgeScrollStep(x, r.left, r.left + el.clientWidth);
    if (!step) return;
    const before = el.scrollLeft;
    el.scrollLeft = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, before + step));
    if (el.scrollLeft !== before) onStep(x);
    frame = requestAnimationFrame(tick);
  };
  return {
    update(clientX) {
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
