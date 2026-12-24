// Os pontos de uma linha escolhida, em cima da prévia: arrastar muda o ponto; a ponta de uma linha de dois pontos solta
// em cima de uma camada fica presa nela (e, arrastada para fora, solta).

import { useRef, useState } from 'react';
import { settleClip, settled } from '../core/attach';
import { sidePoint } from '../core/link';
import { type Clip, type Project, type ShapeClip, findClip, in3D } from '../core/model';
import type { ShapeChanges } from '../core/operations';
import { evalClipProp } from '../core/properties';
import { isActiveAt, layerQuad } from '../core/render';
import { pointsNow, pointsPath } from '../core/shapePath';
import type { P2 } from '../core/svgPath';
import { session } from './store';
import { run } from './ui';

/** Os pontos da linha na tela (px do projeto) e o caminho de volta para o espaço dela. null: não dá para arrastar aqui. */
export function linePlace(p: Project, own: ShapeClip, t: number): { pts: P2[]; back: (q: P2) => P2 } | null {
  if (!own.shape.points || !isActiveAt(own, t)) return null;
  const { c } = settled(p, own, t);
  const linked = !!(own.shape.linkA || own.shape.linkB);
  if (in3D(own) && !linked) return null;
  const [W, H] = [p.settings.width, p.settings.height];
  const frame = (x: ShapeClip) => {
    const a = (evalClipProp(x, 'rotZ', t) * Math.PI) / 180;
    return { x: W / 2 + evalClipProp(x, 'x', t), y: H / 2 + evalClipProp(x, 'y', t), k: Math.max(1e-6, evalClipProp(x, 'scale', t)), cos: Math.cos(a), sin: Math.sin(a) };
  };
  const f = frame(c);
  // Presa, o que está na tela é o desenho do instante; quem guarda os pontos é a linha do projeto.
  // Com a curva animada, o meio da linha anda com a barriga dela: os pontos guardados contam do meio parado.
  const g = linked ? frame(own) : own.props.lineBend ? frame(settleClip(p, { ...own, props: Object.fromEntries(Object.entries(own.props).filter(([k]) => k !== 'lineBend')) }, t)) : f;
  return {
    pts: pointsNow(c.shape).map(([x, y]): P2 => [f.x + (x * f.cos - y * f.sin) * f.k, f.y + (x * f.sin + y * f.cos) * f.k]),
    back: ([x, y]) => {
      const [dx, dy] = [(x - g.x) / g.k, (y - g.y) / g.k];
      return [dx * g.cos + dy * g.sin, -dx * g.sin + dy * g.cos];
    },
  };
}

interface Props {
  project: Project;
  clip: ShapeClip;
  time: number;
  /** Pixels da tela por pixel do projeto e o canto do quadro na tela. */
  k: number;
  offX: number;
  offY: number;
  width: number;
  height: number;
  /** A camada em que uma ponta solta ali ficaria presa. */
  layerAt: (x: number, y: number) => Clip | null;
}

export function LineOverlay({ project: p, clip: c, time: t, k, offX, offY, width, height, layerAt }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ i: number; at: P2; over: string | null } | null>(null);
  const place = linePlace(p, c, t);
  if (!place) return null;
  const two = c.shape.points!.length === 2;
  const toProject = (e: React.PointerEvent): P2 => {
    const r = svg.current!.getBoundingClientRect();
    return [(((e.clientX - r.left) * width) / Math.max(1, r.width) - offX) / k, (((e.clientY - r.top) * height) / Math.max(1, r.height) - offY) / k];
  };
  const S = ([x, y]: P2): P2 => [offX + x * k, offY + y * k];
  const pts = place.pts.map((q, i): P2 => (drag?.i === i ? drag.at : q));
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    let at = toProject(e);
    // Com Shift, na mesma altura ou na mesma coluna do ponto vizinho.
    if (e.shiftKey) {
      const n = place.pts[drag.i ? drag.i - 1 : 1];
      at = Math.abs(at[0] - n[0]) > Math.abs(at[1] - n[1]) ? [at[0], n[1]] : [n[0], at[1]];
    }
    setDrag({ i: drag.i, at, over: two ? (layerAt(at[0], at[1])?.id ?? null) : null });
  };
  const drop = () => {
    if (!drag) return;
    const { i, at, over } = drag;
    setDrag(null);
    if (Math.hypot(at[0] - place.pts[i][0], at[1] - place.pts[i][1]) * k < 2) return;
    const key = i ? 'linkB' : 'linkA';
    const shape: ShapeChanges = { points: place.pts.map((q, j) => place.back(j === i ? at : q)) };
    if (two && over) shape[key] = { clipId: over, side: c.shape[key]?.clipId === over ? c.shape[key]!.side : 'auto' };
    else if (c.shape[key]) shape[key] = null;
    run([{ op: 'updateClip', clipId: c.id, set: { shape } }], over ? 'Prender a ponta na camada' : 'Mexer na linha');
  };
  const target = drag?.over ? findClip(p, drag.over) : undefined;
  const { width: W, height: H } = p.settings;
  const quad = target && layerQuad(settled(p, target, t).p, settled(p, target, t).c, t)?.map(([x, y]): P2 => [x + W / 2, y + H / 2]);
  const snap = quad && drag ? sidePoint(quad, 'auto', pts[drag.i ? 0 : 1]) : null;
  const shown = snap && drag ? pts.map((q, i): P2 => (i === drag.i ? snap : q)) : pts;
  return (
    <svg ref={svg} className="line-overlay" width={width} height={height} data-testid="line-overlay">
      {drag && <path className="line-ghost" d={pointsPath(shown.map(S), settled(p, c, t).c.shape)} />}
      {quad && <polygon className="line-target" points={quad.map((q) => S(q).join(',')).join(' ')} data-testid="line-target" />}
      {pts.map((q, i) => {
        const [x, y] = S(q);
        const held = i ? i === pts.length - 1 && !!c.shape.linkB : !!c.shape.linkA;
        return (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={held ? 7 : 6}
            className={`line-point ${held ? 'held' : ''} ${drag?.i === i ? 'on' : ''}`}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ i, at: q, over: null });
            }}
            onPointerMove={move}
            onPointerUp={drop}
            onPointerCancel={() => setDrag(null)}
            data-testid={`line-point-${i}`}
          >
            <title>{two ? 'Arraste a ponta. Solta em cima de uma camada, ela fica presa nela.' : 'Arraste o ponto. Shift: na mesma altura ou coluna do vizinho.'}</title>
          </circle>
        );
      })}
    </svg>
  );
}

/** A linha escolhida, se for a única (só ela mostra os pontos na prévia). */
export function chosenLine(p: Project): ShapeClip | null {
  const ids = session.selection.clipIds;
  const c = ids.length === 1 ? findClip(p, ids[0]) : undefined;
  return c?.kind === 'shape' && c.shape.points && !p.tracks.find((tr) => tr.id === c.trackId)?.locked ? c : null;
}
