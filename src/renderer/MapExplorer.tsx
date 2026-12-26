// O mapa de escolher da tela Mapa: o mundo com zoom (roda, pinça e botões) e arrasto, onde a pessoa clica no
// país, no estado ou na cidade. A conta do que está debaixo do mouse fica em core/geo/explore; aqui, o desenho e o mouse.

import { useEffect, useRef, useState } from 'react';
import { type Areas, type Lines, type Place, bordersOf, placeById } from '../core/geo/data';
import { type Box, type Camera, type Piece, type Size, WORLD, boxOf, clampCamera, dotsOf, fitBox, isInside, isOpen, offScreen, onScreen, pieceOf, piecesOf, placeUnder, seen, toPlane, trail, zoomAt } from '../core/geo/explore';
import { Icon } from './ui';

const SEA = '#0b1322';
const LAND = '#24334f';
const LINE = '#4a5f86';
const PICKED = '#1d4ed8';
const EDGE = '#7db4ff';
const MARK = '#60a5fa';

const areaPath = (area: Areas): Path2D => {
  const p = new Path2D();
  for (const ring of area.flat()) {
    ring.forEach((q, i) => (i ? p.lineTo(...toPlane(q)) : p.moveTo(...toPlane(q))));
    p.closePath();
  }
  return p;
};
const linePath = (lines: Lines): Path2D => {
  const p = new Path2D();
  for (const l of lines) l.forEach((q, i) => (i ? p.lineTo(...toPlane(q)) : p.moveTo(...toPlane(q))));
  return p;
};
/** Os desenhos já prontos, por lugar: ficam para a próxima vez que a tela abrir. */
const paths = new Map<string, Path2D>();
const pathOf = (key: string, make: () => Path2D): Path2D => {
  let p = paths.get(key);
  if (!p) paths.set(key, (p = make()));
  return p;
};
const shapeOf = (p: Piece) => pathOf(p.place.id, () => areaPath(p.area));
const bordersPath = (id: string) => pathOf(`divisas ${id}`, () => linePath(bordersOf(id)));

interface Look {
  chosen: Place;
  marked: string[];
  hover: string | null;
}
/** Desenha o que a câmera vê. */
function paint(ctx: CanvasRenderingContext2D, c: Camera, s: Size, dpr: number, o: Look): void {
  const [x0, y0] = offScreen(c, s, [0, 0]);
  const [x1, y1] = offScreen(c, s, [s.w, s.h]);
  const view: Box = [x0, y0, x1, y1];
  const px = 1 / c.k;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = SEA;
  ctx.fillRect(0, 0, s.w, s.h);
  ctx.setTransform(dpr * c.k, 0, 0, dpr * c.k, dpr * (s.w / 2 - c.x * c.k), dpr * (s.h / 2 - c.y * c.k));
  ctx.lineJoin = 'round';
  const names: { text: string; at: [number, number]; room: number; big: boolean; dot?: boolean }[] = [];
  const fill = (p: Piece, color: string) => {
    ctx.fillStyle = color;
    ctx.fill(shapeOf(p), 'evenodd');
  };
  const edge = (p: Piece, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * px;
    ctx.stroke(shapeOf(p));
  };
  const name = (p: Piece, big: boolean) => names.push({ text: p.place.name, at: onScreen(c, s, p.label.at), room: p.label.room * c.k, big });

  const countries = piecesOf('mundo').filter((p) => seen(p.box, view));
  for (const p of countries) fill(p, LAND);
  const open = countries.filter((p) => isOpen(p, c, s, o.chosen));
  // De perto, os estados; mais perto ainda, os municípios (só o Brasil tem).
  const openStates = open.flatMap((k) => (k.place.id === 'BR' ? piecesOf('BR').filter((p) => seen(p.box, view) && isOpen(p, c, s, o.chosen)) : []));
  const pick = o.chosen.kind === 'mundo' || o.chosen.kind === 'cidade' ? [] : o.chosen.kind === 'continente' || o.chosen.kind === 'regiao' ? piecesOf(o.chosen.id) : [pieceOf(o.chosen)];
  for (const p of openStates) fill(p, LAND);
  for (const p of pick) fill(p, PICKED);
  const marked = o.marked.map((id) => placeById(id)).filter((p): p is Place => !!p && p.id !== o.chosen.id);
  for (const p of marked) if (p.kind !== 'cidade' && p.kind !== 'mundo') fill(pieceOf(p), MARK);
  const hover = o.hover ? placeById(o.hover) : undefined;
  if (hover && hover.kind !== 'cidade') fill(pieceOf(hover), 'rgba(255,255,255,0.22)');
  for (const p of openStates) {
    ctx.strokeStyle = 'rgba(160,185,230,0.45)';
    ctx.lineWidth = 0.8 * px;
    ctx.stroke(bordersPath(p.place.id));
  }
  for (const k of open) {
    if (k.place.id === 'BR') for (const p of piecesOf('BR')) seen(p.box, view) && edge(p, LINE, 1.1);
    else {
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 1 * px;
      ctx.stroke(bordersPath(k.place.id));
    }
  }
  for (const p of countries) edge(p, open.includes(p) ? '#93a9d1' : LINE, open.includes(p) ? 1.5 : 0.9);
  for (const p of pick) edge(p, EDGE, pick.length > 1 ? 1.2 : 2.4);
  if (hover && hover.kind !== 'cidade') edge(pieceOf(hover), '#ffffff', 1.6);

  for (const p of countries) if (!open.includes(p)) name(p, true);
  for (const k of open) for (const p of piecesOf(k.place.id)) if (seen(p.box, view) && !openStates.includes(p)) name(p, true);
  // As maiores primeiro: o nome delas fica com o lugar.
  for (const p of openStates.flatMap((k) => piecesOf(k.place.id)).sort((a, b) => (b.place.people ?? 0) - (a.place.people ?? 0) || b.label.room - a.label.room)) if (seen(p.box, view)) name(p, false);
  const dots = open.filter((k) => k.place.id !== 'BR').flatMap((k) => dotsOf(k.place.id, c));
  if (o.chosen.kind === 'cidade' && !dots.includes(o.chosen)) dots.unshift(o.chosen);
  for (const p of marked) if (p.kind === 'cidade' && !dots.includes(p)) dots.unshift(p);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.textBaseline = 'middle';
  const taken: Box[] = [];
  const write = (text: string, x: number, y: number, size: number, color: string): boolean => {
    ctx.font = `600 ${size}px Inter, system-ui, sans-serif`;
    const w = ctx.measureText(text).width;
    const b: Box = [x - w / 2 - 3, y - size * 0.65, x + w / 2 + 3, y + size * 0.65];
    if (b[2] < 0 || b[0] > s.w || taken.some((t) => seen(t, b))) return false;
    taken.push(b);
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8,14,26,0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    return true;
  };
  const spots = dots.map((p) => ({ p, at: onScreen(c, s, toPlane(p.point!)), on: p.id === o.chosen.id || p.id === o.hover || o.marked.includes(p.id) })).filter((d) => d.at[0] > -20 && d.at[1] > -20 && d.at[0] < s.w + 20 && d.at[1] < s.h + 20);
  for (const { at: [x, y], on } of spots) {
    ctx.beginPath();
    ctx.arc(x, y, on ? 5 : 3, 0, Math.PI * 2);
    ctx.fillStyle = on ? '#ffffff' : '#c6d6f5';
    ctx.fill();
  }
  // O nome do que ela escolheu vem antes de todos; os dos estados, antes dos das cidades.
  for (const d of spots) if (d.on) write(d.p.name, d.at[0], d.at[1] - 12, 13, '#ffffff');
  for (const n of names) {
    const size = n.big ? 12.5 : 11;
    ctx.font = `600 ${size}px Inter, system-ui, sans-serif`;
    if (ctx.measureText(n.text).width < n.room * (n.big ? 1.05 : 1.6)) write(n.text, ...n.at, size, '#e6eeff');
  }
  for (const d of spots) if (!d.on) write(d.p.name, d.at[0], d.at[1] - 12, 11.5, '#c6d6f5');
}

export interface ExplorerProps {
  chosen: Place;
  /** O mapa que está sendo montado: o que cai dentro dele pode ser marcado. */
  map: Place;
  marked: string[];
  /** Num mapa que já está no vídeo, o lugar não muda: o clique só marca. */
  locked: boolean;
  onPick: (p: Place) => void;
  onMark: (p: Place) => void;
  /** Muda a cada escolha feita fora daqui (a busca, os atalhos): a câmera vai até ela. */
  visit: number;
}

export function MapExplorer(props: ExplorerProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(props);
  live.current = props;
  const size = useRef<Size>({ w: 1, h: 1 });
  const cam = useRef<Camera | null>(null);
  const hover = useRef<string | null>(null);
  const frame = useRef(0);
  const flight = useRef(0);
  const drag = useRef<{ x: number; y: number; cam: Camera; moved: boolean } | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [ask, setAsk] = useState<{ x: number; y: number; place: Place } | null>(null);

  const draw = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const cv = canvas.current;
      const ctx = cv?.getContext('2d');
      if (!cv || !ctx || !cam.current) return;
      const dpr = window.devicePixelRatio || 1;
      const { w, h } = size.current;
      const [W, H] = [Math.round(w * dpr), Math.round(h * dpr)];
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
      const { chosen, marked } = live.current;
      cv.dataset.camera = [cam.current.x, cam.current.y, cam.current.k].join(' ');
      paint(ctx, cam.current, size.current, dpr, { chosen, marked, hover: hover.current });
    });
  };
  const look = (c: Camera) => {
    cam.current = c;
    setAsk(null);
    setTip(null);
    draw();
  };
  /** Vai até lá num voo curto: afasta e aproxima na mesma conta, sem perder de vista de onde saiu. */
  const fly = (to: Camera) => {
    hover.current = null;
    cancelAnimationFrame(flight.current);
    const from = cam.current;
    if (!from) return look(to);
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / 480);
      const e = 1 - (1 - t) ** 3;
      const k = from.k * (to.k / from.k) ** e;
      // O meio anda junto com o tamanho: o destino não foge da tela no caminho.
      const m = Math.abs(to.k / from.k - 1) < 0.01 ? e : (1 / from.k - 1 / k) / (1 / from.k - 1 / to.k);
      look(t === 1 ? to : clampCamera({ x: from.x + (to.x - from.x) * m, y: from.y + (to.y - from.y) * m, k }, size.current));
      if (t < 1) flight.current = requestAnimationFrame(step);
    };
    flight.current = requestAnimationFrame(step);
  };
  const visit = (p: Place) => {
    const to = fitBox(boxOf(p), size.current, p.kind === 'mundo' ? 1 : 0.76);
    // Um pouco para a esquerda: o quadrinho do canto não tampa o lugar.
    fly(p.kind === 'mundo' ? to : clampCamera({ ...to, x: to.x + (size.current.w * 0.06) / to.k }, size.current));
  };
  const zoom = (times: number) => cam.current && fly(zoomAt(cam.current, size.current, [size.current.w / 2, size.current.h / 2], times));

  useEffect(() => {
    const room = box.current!;
    const measure = () => {
      const first = size.current.w <= 1;
      const wide = size.current.w;
      size.current = { w: Math.max(2, room.clientWidth), h: Math.max(2, room.clientHeight) };
      // Abre com o mundo inteiro; num mapa que já existe, no lugar dele.
      if (first || !cam.current) look(fitBox(live.current.locked ? boxOf(live.current.map) : WORLD, size.current, live.current.locked ? 0.78 : 1));
      // Pequeno no canto (ou grande de novo), continua mostrando o mesmo pedaço.
      else look(clampCamera({ ...cam.current, k: (cam.current.k * size.current.w) / wide }, size.current));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(room);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!cam.current) return;
      cancelAnimationFrame(flight.current);
      const r = room.getBoundingClientRect();
      // A pinça do touchpad chega como roda com Ctrl, em passos menores.
      const turn = e.deltaY * (e.deltaMode === 1 ? 30 : 1);
      look(zoomAt(cam.current, size.current, [e.clientX - r.left, e.clientY - r.top], Math.exp(-Math.max(-240, Math.min(240, turn)) * (e.ctrlKey ? 0.01 : 0.0022))));
    };
    canvas.current!.addEventListener('wheel', wheel, { passive: false });
    const cv = canvas.current!;
    return () => {
      watch.disconnect();
      cv.removeEventListener('wheel', wheel);
      cancelAnimationFrame(frame.current);
      cancelAnimationFrame(flight.current);
      frame.current = 0;
    };
  }, []);
  useEffect(draw, [props.chosen, props.marked]);
  const visits = useRef(props.visit);
  useEffect(() => {
    if (visits.current === props.visit) return;
    visits.current = props.visit;
    visit(props.chosen);
  }, [props.visit]);

  const at = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const under = (p: [number, number]) => (cam.current ? placeUnder(cam.current, size.current, p, props.chosen) : undefined);
  const point = (p: Place | undefined, [x, y]: [number, number]) => {
    if (hover.current !== (p?.id ?? null)) {
      hover.current = p?.id ?? null;
      draw();
    }
    setTip(p ? { x: Math.min(x + 14, size.current.w - 150), y: Math.min(y + 14, size.current.h - 30), text: p.name } : null);
  };
  const click = (q: [number, number]) => {
    const p = under(q);
    setAsk(null);
    if (!p) return;
    if (props.locked) return props.onMark(p);
    if (p.id === props.chosen.id) return visit(p);
    // Dentro do mapa que ela está montando há duas vontades: ficar só com este pedaço, ou acendê-lo no mapa.
    if (isInside(p, props.map)) {
      setTip(null);
      return setAsk({ x: Math.max(8, Math.min(q[0] - 90, size.current.w - 230)), y: Math.min(q[1] + 10, size.current.h - 120), place: p });
    }
    props.onPick(p);
  };
  const line = trail(props.locked ? props.map : props.chosen);

  return (
    <div className="map-explorer" ref={box}>
      <canvas
        ref={canvas}
        onPointerDown={(e) => {
          if (e.button !== 0 || !cam.current) return;
          cancelAnimationFrame(flight.current);
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, cam: cam.current, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return point(under(at(e)), at(e));
          const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
          if (!d.moved && Math.hypot(dx, dy) < 5) return;
          d.moved = true;
          hover.current = null;
          e.currentTarget.style.cursor = 'grabbing';
          look(clampCamera({ x: d.cam.x - dx / d.cam.k, y: d.cam.y - dy / d.cam.k, k: d.cam.k }, size.current));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          e.currentTarget.style.cursor = '';
          if (d && !d.moved) click(at(e));
        }}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => point(undefined, [0, 0])}
        data-testid="map-explore"
      />
      <div className="map-trail" data-testid="map-trail">
        {line.map((p, i) => (
          <button key={p.id} className={i === line.length - 1 ? 'on' : ''} onClick={() => (props.locked || p.id === props.chosen.id || p.kind === 'mundo' ? visit(p) : props.onPick(p))} title={p.kind === 'mundo' ? 'Ver o mundo inteiro' : `Ir para ${p.name}`}>
            {p.name}
            {p.kind === 'municipio' && p.name === line[i - 1]?.name ? ' (cidade)' : ''}
          </button>
        ))}
      </div>
      <div className="map-zoom">
        <button title="Aproximar (roda do mouse)" aria-label="Aproximar" onClick={() => zoom(2)} data-testid="map-zoom-in">
          +
        </button>
        <button title="Afastar (roda do mouse)" aria-label="Afastar" onClick={() => zoom(0.5)} data-testid="map-zoom-out">
          −
        </button>
        <button title="Ver o mundo inteiro" aria-label="Ver o mundo inteiro" onClick={() => visit(placeById('mundo')!)} data-testid="map-zoom-world">
          {Icon.world}
        </button>
      </div>
      {tip && !ask && (
        <div className="map-tip" style={{ left: tip.x, top: tip.y }}>
          {tip.text}
        </div>
      )}
      {ask && (
        <div className="map-ask" style={{ left: ask.x, top: ask.y }} data-testid="map-ask">
          <b>{ask.place.name}</b>
          {ask.place.kind !== 'cidade' && (
            <button className="btn small primary" onClick={() => (setAsk(null), props.onPick(ask.place))} data-testid="map-ask-only">
              Usar só este lugar
            </button>
          )}
          <button className="btn small" onClick={() => (setAsk(null), props.onMark(ask.place))} data-testid="map-ask-mark">
            {props.marked.includes(ask.place.id) ? 'Tirar a marca' : `Marcar no mapa: ${props.map.name}`}
          </button>
        </div>
      )}
    </div>
  );
}
