// O que todo painel que abre em cima da barra da linha do tempo faz igual: fica acima do botão dele, sem sair da janela,
// acompanha a linha do tempo quando ela muda de altura, e fecha com Esc ou com um clique fora.
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface PopPlace {
  left: number;
  bottom: number;
  /** A altura livre acima do botão (px). */
  room: number;
}

export function usePop(anchor: RefObject<HTMLElement | null>, close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<PopPlace | null>(null);
  const closer = useRef(close);
  closer.current = close;
  useLayoutEffect(() => {
    const put = () => {
      const a = anchor.current?.getBoundingClientRect();
      if (!a) return;
      const next = { left: Math.max(8, Math.min(a.left, window.innerWidth - (box.current?.offsetWidth ?? 640) - 8)), bottom: window.innerHeight - a.top + 6, room: a.top - 14 };
      setPlace((cur) => (cur && cur.left === next.left && cur.bottom === next.bottom && cur.room === next.room ? cur : next));
    };
    put();
    window.addEventListener('resize', put);
    const ro = new ResizeObserver(put);
    const timeline = anchor.current?.closest('.timeline');
    if (timeline) ro.observe(timeline);
    if (box.current) ro.observe(box.current);
    return () => {
      window.removeEventListener('resize', put);
      ro.disconnect();
    };
  }, [anchor]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !anchor.current?.contains(t)) closer.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      closer.current();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [anchor]);
  return { box, place, style: place ? { left: place.left, bottom: place.bottom } : ({ visibility: 'hidden' } as const) };
}
