// As juntas do personagem escolhido, em cima da prévia parada: um ponto na ponta de cada parte (a mão, a cabeça, o
// pescoço da ovelha). Arrastar gira a parte em volta da junta dela, e tudo o que está preso nela vai junto. Com movimento,
// o arraste muda (ou cria) o ponto de animação da agulha; sem, muda a pose parada.

import { useRef, useState } from 'react';
import { applySim, groupPlaneSim } from '../core/attach';
import { figureOf, jointsOf } from '../core/figureInfo';
import { findClip, type Project, type ShapeClip } from '../core/model';
import { evalClipProp } from '../core/properties';
import { isActiveAt } from '../core/render';
import { session } from './store';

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
  const list = jointsOf(p, root).flatMap((g) => {
    const sim = isActiveAt(g, t) ? groupPlaneSim(p, g, t) : null;
    if (!sim) return [];
    const { x, y, joint } = g.group!;
    return [{ g, pivot: applySim(sim, x, y) as P2, tip: applySim(sim, x + joint!.tip[0], y + joint!.tip[1]) as P2 }];
  });
  const at = (e: React.PointerEvent): P2 => {
    const r = svg.current!.getBoundingClientRect();
    return [(((e.clientX - r.left) * width) / Math.max(1, r.width) - offX) / k - W / 2, (((e.clientY - r.top) * height) / Math.max(1, r.height) - offY) / k - H / 2];
  };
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
    </svg>
  );
}

/** O personagem escolhido (ele ou uma parte dele), se for a única escolha. */
export function chosenFigure(p: Project): ShapeClip | null {
  const ids = session.selection.clipIds;
  const root = ids.length === 1 ? figureOf(p, findClip(p, ids[0])) : undefined;
  return root && !p.tracks.find((tr) => tr.id === root.trackId)?.locked ? root : null;
}
