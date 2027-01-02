// As juntas do personagem escolhido, em cima da prévia parada: um ponto na ponta de cada parte (a mão, a cabeça, o
// pescoço da ovelha). Arrastar gira a parte em volta da junta dela, e tudo o que está preso nela vai junto. Com movimento,
// o arraste muda (ou cria) o ponto de animação da agulha; sem, muda a pose parada.

import { useRef, useState } from 'react';
import { applySim, groupPlaneSim } from '../core/attach';
import { figureOf, jointsOf } from '../core/figureInfo';
import { findClip, type Project, type ShapeClip } from '../core/model';
import { bentAlike, follows, touchOf } from '../core/follow';
import { evalClipProp } from '../core/properties';
import { isActiveAt } from '../core/render';
import { session } from './store';
import { run } from './ui';

type P2 = [number, number];
interface Props {
  project: Project;
  root: ShapeClip;
  time: number;
  k: number;
  offX: number;
  offY: number;
  width: number;
  height: number;
  /** O giro durante o arraste (null: cancelado) e ao soltar. */
  onTurn: (clipId: string, rotZ: number | null) => void;
  onDone: (clipId: string, rotZ: number) => void;
}

export function JointOverlay({ project: p, root, time: t, k, offX, offY, width, height, onTurn, onDone }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; pivot: P2; from: number; last: number; turned: number; now: number } | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  if (!isActiveAt(root, t)) return null;
  const { width: W, height: H } = p.settings;
  const S = ([x, y]: P2): P2 => [offX + (x + W / 2) * k, offY + (y + H / 2) * k];
  // Olhos e sobrancelhas não giram com o mouse: as bolinhas deles só tapariam o rosto.
  const list = jointsOf(p, root).filter((g) => !/^(olhos|sobrancelhas)$/.test(g.group!.joint!.role)).flatMap((g) => {
    const sim = isActiveAt(g, t) ? groupPlaneSim(p, g, t) : null;
    if (!sim) return [];
    const { x, y, joint } = g.group!;
    return [{ g, pivot: applySim(sim, x, y) as P2, tip: applySim(sim, x + joint!.tip[0], y + joint!.tip[1]) as P2 }];
  });
  const at = (e: React.PointerEvent): P2 => {
    const r = svg.current!.getBoundingClientRect();
    return [(((e.clientX - r.left) * width) / Math.max(1, r.width) - offX) / k - W / 2, (((e.clientY - r.top) * height) / Math.max(1, r.height) - offY) / k - H / 2];
  };
  const chosen = findClip(p, session.selection.clipIds[0] ?? '');
  const angle = (q: P2, o: P2) => (Math.atan2(q[1] - o[1], q[0] - o[0]) * 180) / Math.PI;
  const end = (keep: boolean) => {
    const d = drag.current;
    drag.current = null;
    setHeld(null);
    if (!d) return;
    if (keep && Math.abs(d.now - d.from) > 0.05) onDone(d.id, d.now);
    else onTurn(d.id, null);
  };
  return (
    <svg ref={svg} className="line-overlay joint-overlay" width={width} height={height} data-testid="joint-overlay">
      {list.map(({ g, pivot, tip }) => {
        const [a, b] = [S(pivot), S(tip)];
        return (
          <g key={g.id} className={held === g.id ? 'on' : ''}>
            <line className="joint-bone" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
            <circle className="joint-pivot" cx={a[0]} cy={a[1]} r={3.5} />
            <circle
              className="joint-tip"
              cx={b[0]}
              cy={b[1]}
              r={6}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                const from = evalClipProp(g, 'rotZ', t);
                drag.current = { id: g.id, pivot, from, last: angle(at(e), pivot), turned: 0, now: from };
                setHeld(g.id);
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (!d) return;
                const now = angle(at(e), d.pivot);
                d.turned += ((((now - d.last) % 360) + 540) % 360) - 180;
                d.last = now;
                d.now = Math.round((d.from + d.turned) * 10) / 10;
                onTurn(d.id, d.now);
              }}
              onPointerUp={() => end(true)}
              onPointerCancel={() => end(false)}
              onDoubleClick={() => session.setSelection({ clipIds: [g.id] })}
              data-testid={`joint-${g.group!.joint!.role}`}
            >
              <title>{`${g.name}: arraste para girar. Dois cliques: escolher só esta parte.`}</title>
            </circle>
          </g>
        );
      })}
      {chosen && follows(chosen) && <TouchRings project={p} root={root} clip={chosen} time={t} k={k} S={S} at={at} />}
    </svg>
  );
}

/** Onde o pedaço escolhido toca cada junta com que dobra (o ponto do meio) e até onde a dobra chega (o anel). */
function TouchRings({ project: p, root, clip: c, time: t, k, S, at }: { project: Project; root: ShapeClip; clip: ShapeClip; time: number; k: number; S: (q: P2) => P2; at: (e: React.PointerEvent) => P2 }) {
  const [drag, setDrag] = useState<{ role: string; to: P2 } | null>(null);
  const sim = groupPlaneSim(p, root, t);
  if (!sim) return null;
  const undo = ([x, y]: P2): P2 => {
    const [dx, dy] = [(x - sim.x) / sim.k, (y - sim.y) / sim.k];
    return [Math.round(dx * Math.cos(sim.a) + dy * Math.sin(sim.a)), Math.round(dy * Math.cos(sim.a) - dx * Math.sin(sim.a))];
  };
  const list = c.shape.follow!;
  return (
    <>
      {list.map((f) => {
        const joint = jointsOf(p, root).find((j) => j.group!.joint!.role === f.role);
        if (!joint) return null;
        const own = touchOf(f, joint);
        const [x, y] = S(applySim(sim, ...(drag?.role === f.role ? drag.to : own.at)) as P2);
        const end = (keep: boolean) => {
          if (keep && drag) run(bentAlike(p, root, c).map((q) => ({ op: 'updateClip', clipId: q.id, set: { shape: { follow: list.map((o) => (o.role === f.role ? { ...o, at: drag.to } : o)) } } })), 'Onde o pano toca');
          setDrag(null);
        };
        return (
          <g key={f.role} className="on">
            <circle className="touch-ring" cx={x} cy={y} r={own.reach * sim.k * k} />
            <rect
              className="joint-tip"
              x={x - 5}
              y={y - 5}
              width={10}
              height={10}
              transform={`rotate(45 ${x} ${y})`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ role: f.role, to: own.at });
              }}
              onPointerMove={(e) => drag && setDrag({ role: f.role, to: undo(at(e)) })}
              onPointerUp={() => end(true)}
              onPointerCancel={() => end(false)}
              data-testid={`touch-${f.role}`}
            >
              <title>{`Onde ele toca ${joint.name}: arraste para mudar`}</title>
            </rect>
          </g>
        );
      })}
    </>
  );
}

/** O personagem escolhido (ele ou uma parte dele), se for a única escolha. */
export function chosenFigure(p: Project): ShapeClip | null {
  const ids = session.selection.clipIds;
  const root = ids.length === 1 ? figureOf(p, findClip(p, ids[0])) : undefined;
  return root && !p.tracks.find((tr) => tr.id === root.trackId)?.locked ? root : null;
}
