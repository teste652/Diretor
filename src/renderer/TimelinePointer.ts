import { useRef, type PointerEvent } from 'react';
import { seamSelection, session } from './store';
import { createEdgeScroller } from './edgeScroll';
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
  /** A faixa (data-lane) debaixo do mouse: com ele na faixa Áudio, os atalhos de cortar só mexem no áudio. */
  const mouseLane = useRef<string | null>(null);
  /** Último ponto do ponteiro durante a seleção: a rolagem pela borda redesenha o retângulo com ele. */
  const last = useRef<{ x: number; y: number } | null>(null);

  const drawMarquee = (clientX: number, clientY: number) => {
    const start = gesture.current;
    const grid = inner.current;
    if (!start || !grid || !marquee.current) return;
    const point = contentPoint(grid, clientX, clientY);
    if (!start.moved && Math.hypot(point.x - start.origin.x, point.y - start.origin.y) < 4) return;
    start.moved = true;
    const box = rectangle(start.origin, point);
    const style = marquee.current.style;
    style.left = `${box.left}px`;
    style.top = `${box.top}px`;
    style.width = `${box.right - box.left}px`;
    style.height = `${box.bottom - box.top}px`;
    marquee.current.hidden = false;
  };
  // Levando a seleção até a borda, a linha do tempo rola sozinha para continuar escolhendo.
  const scroller = useRef(createEdgeScroller(
    () => inner.current?.parentElement ?? null,
    () => last.current && drawMarquee(last.current.x, last.current.y),
  )).current;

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
  const leave = () => {
    mouseLane.current = null;
    hideGuide();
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
      last.current = { x: e.clientX, y: e.clientY };
      drawMarquee(e.clientX, e.clientY);
      if (start.moved) scroller.update(e.clientX);
      return;
    }
    if (e.pointerType === 'touch' || e.buttons) return;
    mouseX.current = e.clientX;
    mouseLane.current = e.target instanceof Element ? (e.target.closest('[data-lane]')?.getAttribute('data-lane') ?? null) : null;
    updateGuide();
  };

  const cancelMarquee = (e: PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.pointerId !== e.pointerId) return;
    gesture.current = null;
    last.current = null;
    scroller.stop();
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
    /** Onde está a linha que segue o mouse (clientX), ou null com o mouse fora da linha do tempo ou logo depois de um clique. */
    hoverX: () => mouseX.current,
    /** A faixa debaixo do mouse (o data-lane), ou null com ele fora das faixas. Fica valendo logo depois de um clique. */
    hoverLane: () => mouseLane.current,
    gridProps: {
      ref: inner,
      onPointerDownCapture: hideGuide,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerLeave: leave,
      onPointerCancel: cancelMarquee,
      onLostPointerCapture: cancelMarquee,
    },
  };
}
