import { useRef, type PointerEvent } from 'react';
import { createEdgeScroller } from './edgeScroll';
import { seamSelection, session } from './store';
import './timeline-pointer.css';

type Point = { x: number; y: number };
type Marquee = { pointerId: number; origin: Point; additive: boolean; moved: boolean };

function contentPoint(inner: HTMLDivElement, clientX: number, clientY: number): Point {
  const bounds = inner.getBoundingClientRect();
  const scroller = inner.parentElement!;
  const viewport = scroller.getBoundingClientRect();
  const body = scroller.parentElement!.getBoundingClientRect();
  return {
    x: Math.min(Math.max(clientX, viewport.left), viewport.left + scroller.clientWidth) - bounds.left,
    y: Math.min(Math.max(clientY, body.top), body.bottom) - bounds.top,
  };
}

const rectangle = (a: Point, b: Point) => ({
  left: Math.min(a.x, b.x),
  top: Math.min(a.y, b.y),
  right: Math.max(a.x, b.x),
  bottom: Math.max(a.y, b.y),
});

export function useTimelinePointer(seek: (clientX: number) => void) {
  const inner = useRef<HTMLDivElement>(null);
  const guide = useRef<HTMLDivElement>(null);
  const marquee = useRef<HTMLDivElement>(null);
  const gesture = useRef<Marquee | null>(null);
  const mouseX = useRef<number | null>(null);
  const lastY = useRef(0);

  /** Desenha a caixa da seleção do ponto de partida até o mouse (no conteúdo, já com a rolagem). */
  const drawMarquee = (clientX: number, clientY: number): boolean => {
    const start = gesture.current;
    if (!start || !marquee.current || !inner.current) return false;
    const point = contentPoint(inner.current, clientX, clientY);
    if (!start.moved && Math.hypot(point.x - start.origin.x, point.y - start.origin.y) < 4) return false;
    start.moved = true;
    const box = rectangle(start.origin, point);
    const style = marquee.current.style;
    style.left = `${box.left}px`;
    style.top = `${box.top}px`;
    style.width = `${box.right - box.left}px`;
    style.height = `${box.bottom - box.top}px`;
    marquee.current.hidden = false;
    return true;
  };
  // Arrastando até a borda, a linha do tempo rola sozinha e a caixa cresce junto.
  const edge = useRef(createEdgeScroller(() => inner.current?.parentElement ?? null, (x) => drawMarquee(x, lastY.current)));

  const updateGuide = () => {
    const el = guide.current;
    if (!el || !inner.current) return;
    const x = mouseX.current;
    el.hidden = x === null;
    if (x !== null) el.style.transform = `translateX(${x - inner.current.getBoundingClientRect().left}px)`;
  };

  const hideGuide = () => {
    mouseX.current = null;
    updateGuide();
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
    // Começa no vazio da faixa (a onda do áudio original é só uma representação do vídeo).
    if (!e.target.matches('.lane') && !e.target.closest('.clip.audio')) return;
    gesture.current = {
      pointerId: e.pointerId,
      origin: contentPoint(e.currentTarget, e.clientX, e.clientY),
      additive: e.ctrlKey || e.metaKey || e.shiftKey,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = gesture.current;
    if (start?.pointerId === e.pointerId && marquee.current) {
      lastY.current = e.clientY;
      if (drawMarquee(e.clientX, e.clientY)) edge.current.update(e.clientX);
      return;
    }
    if (e.pointerType === 'touch' || e.buttons) return;
    mouseX.current = e.clientX;
    updateGuide();
  };

  const cancelMarquee = (e: PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.pointerId !== e.pointerId) return;
    gesture.current = null;
    edge.current.stop();
    if (marquee.current) marquee.current.hidden = true;
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const start = gesture.current;
    if (start?.pointerId !== e.pointerId) return;
    cancelMarquee(e);
    if (!start.moved) {
      if (!start.additive) {
        session.setSelection({ clipIds: [] });
        seamSelection.set(null);
        seek(e.clientX);
      }
      return;
    }

    const grid = e.currentTarget;
    const box = rectangle(start.origin, contentPoint(grid, e.clientX, e.clientY));
    const bounds = grid.getBoundingClientRect();
    const selection = new Set(start.additive ? session.selection.clipIds : []);
    for (const clip of grid.querySelectorAll<HTMLElement>('[data-clip]')) {
      const rect = clip.getBoundingClientRect();
      if (rect.left - bounds.left < box.right && rect.right - bounds.left > box.left &&
          rect.top - bounds.top < box.bottom && rect.bottom - bounds.top > box.top) {
        selection.add(clip.dataset.clip!);
      }
    }
    session.setSelection({ clipIds: [...selection] });
    seamSelection.set(null);
  };

  return {
    guide, marquee, updateGuide,
    gridProps: {
      ref: inner,
      onPointerDownCapture: hideGuide,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerLeave: hideGuide,
      onPointerCancel: cancelMarquee,
      onLostPointerCapture: cancelMarquee,
    },
  };
}
