// Zoom com o gesto de pinça do touchpad (e com Ctrl + roda do mouse). O Chromium entrega a pinça como uma roda com
// Ctrl apertado: deltaY negativo é abrir os dedos (aproximar). Um passo da roda do mouse vale o mesmo que o + e o −
// (1,5×); a pinça manda passos pequenos, e o zoom acompanha os dedos.

import { type RefObject, useEffect, useRef } from 'react';

/** Quanto um evento de roda com Ctrl muda o zoom (mais de 1 aproxima). No máximo 1,5× por evento, como o + e o −. */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaY * (deltaMode === 1 ? 40 : deltaMode === 2 ? 800 : 1);
  return Math.min(1.5, Math.max(1 / 1.5, Math.exp(-px / 100)));
}

/**
 * A rolagem (px) depois do zoom de `oldPps` para `newPps`, para o tempo debaixo do cursor ficar parado. `x` é a
 * distância do cursor até a borda esquerda da área que rola.
 */
export function cursorAnchoredScroll(scrollLeft: number, x: number, oldPps: number, newPps: number): number {
  return Math.max(0, ((scrollLeft + x) * newPps) / oldPps - x);
}

/**
 * Pinça (ou Ctrl + roda) em cima de `ref` chama `onZoom` com o fator e a posição do cursor, no máximo uma vez por
 * quadro (os eventos do mesmo quadro se somam). O navegador não dá zoom na página.
 */
export function usePinchZoom(ref: RefObject<HTMLElement>, onZoom: (factor: number, clientX: number) => void): void {
  const cb = useRef(onZoom);
  cb.current = onZoom;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let factor = 1;
    let clientX = 0;
    let frame = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      factor *= wheelZoomFactor(e.deltaY, e.deltaMode);
      clientX = e.clientX;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const f = factor;
        factor = 1;
        if (Math.abs(f - 1) > 1e-4) cb.current(f, clientX);
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('wheel', onWheel);
    };
  }, [ref]);
}
