import { useRef, type MouseEvent, type PointerEvent } from 'react';
import { seamSelection, session } from './store';
import { createEdgeScroller } from './edgeScroll';
import './timeline-pointer.css';

type Point = { x: number; y: number };
/** `needle`: o aperto foi em cima da agulha; arrastando para o lado, quem anda é ela (e não a caixa de seleção). */
type Marquee = { pointerId: number; origin: Point; additive: boolean; moved: boolean; needle: boolean; clientX: number };

/**
 * A agulha na linha do tempo, para pegar pela linha dela: `near` diz se um x da tela está em cima dela (num lugar que
 * não tem ação própria, como um losango ou uma setinha); `grab` começa a arrastá-la, com o x de onde foi o aperto.
 */
export interface NeedleGrip {
  near: (clientX: number, target: EventTarget | null) => boolean;
  grab: (pointerId: number, clientX: number) => void;
}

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

/**
 * `seek`: um clique no vazio leva a agulha para lá. `emptyDouble`: dois cliques no vazio de uma faixa (os dois apertos
 * no vazio da mesma faixa, sem arrastar), com a faixa (o elemento .lane) debaixo deles.
 */
/** A faixa (.lane) de um aperto no vazio dela: na própria faixa ou no buraco vermelho, que é só um aviso por cima dela. */
function emptyLane(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  if (target.matches('.lane')) return target;
  return target.matches('.gap-mark') ? target.closest('.lane') : null;
}

export function useTimelinePointer(
  seek: (clientX: number) => void,
  emptyDouble?: (clientX: number, clientY: number, lane: HTMLElement) => void,
  needle?: NeedleGrip,
) {
  const inner = useRef<HTMLDivElement>(null);
  /** A faixa vazia dos dois últimos apertos (null: o aperto foi num clipe ou noutra coisa) e se o último foi só um clique. */
  const downs = useRef<{ prev: Element | null; last: Element | null; click: boolean }>({ prev: null, last: null, click: false });
  const guide = useRef<HTMLDivElement>(null);
  const marquee = useRef<HTMLDivElement>(null);
  const gesture = useRef<Marquee | null>(null);
  const mouseX = useRef<number | null>(null);
  /** O mouse está em cima da linha da agulha: a seta vira ↔ e ela fica acesa (pode pegar e arrastar). */
  const onNeedle = useRef(false);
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
  const showNeedle = (on: boolean) => {
    if (on === onNeedle.current || !inner.current) return;
    onNeedle.current = on;
    if (on) inner.current.dataset.needleHover = '';
    else delete inner.current.dataset.needleHover;
  };
  const leave = () => {
    mouseLane.current = null;
    hideGuide();
    showNeedle(false);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
    // Começa no vazio da faixa (a onda do áudio original é só uma representação do vídeo).
    if (!emptyLane(e.target) && !e.target.closest('.clip.audio')) return;
    gesture.current = {
      pointerId: e.pointerId,
      origin: contentPoint(e.currentTarget, e.clientX, e.clientY),
      additive: e.ctrlKey || e.metaKey || e.shiftKey,
      moved: false,
      needle: !!needle?.near(e.clientX, e.target),
      clientX: e.clientX,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = gesture.current;
    if (start?.pointerId === e.pointerId && marquee.current) {
      // Apertou em cima da agulha: passando da folga para o lado, ela é que anda; para cima ou para baixo, é a seleção.
      if (start.needle && !start.moved && needle) {
        const p = contentPoint(e.currentTarget, e.clientX, e.clientY);
        const dx = p.x - start.origin.x;
        const dy = p.y - start.origin.y;
        if (Math.hypot(dx, dy) < 4) return;
        start.needle = false;
        if (Math.abs(dx) >= Math.abs(dy)) {
          gesture.current = null;
          last.current = null;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
          needle.grab(e.pointerId, start.clientX);
          return;
        }
      }
      last.current = { x: e.clientX, y: e.clientY };
      drawMarquee(e.clientX, e.clientY);
      if (start.moved) scroller.update(e.clientX);
      return;
    }
    if (e.pointerType === 'touch' || e.buttons) return;
    mouseX.current = e.clientX;
    mouseLane.current = e.target instanceof Element ? (e.target.closest('[data-lane]')?.getAttribute('data-lane') ?? null) : null;
    updateGuide();
    showNeedle(!!needle?.near(e.clientX, e.target));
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
    downs.current.click = !start.moved;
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
      onPointerDownCapture: (e: PointerEvent<HTMLDivElement>) => {
        hideGuide();
        // Anota onde foi cada aperto (antes de um clipe parar o evento): os dois cliques só fecham o vazio quando os dois
        // apertos foram no vazio da mesma faixa.
        const d = downs.current;
        d.prev = d.last;
        d.last = e.isPrimary && e.button === 0 ? emptyLane(e.target) : null;
        d.click = false;
      },
      onDoubleClick: (e: MouseEvent<HTMLDivElement>) => {
        const d = downs.current;
        if (!emptyDouble || !d.click || !d.last || d.prev !== d.last || !(d.last instanceof HTMLElement)) return;
        emptyDouble(e.clientX, e.clientY, d.last);
      },
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerLeave: leave,
      onPointerCancel: cancelMarquee,
      onLostPointerCapture: cancelMarquee,
    },
  };
}
