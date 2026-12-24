// Prender no 3D do vídeo: um título, imagem ou forma fica preso num objeto do vídeo (um carro, um prédio, um espelho) com
// a perspectiva dele, como se estivesse lá. São dois passos: arrastar na prévia em volta do objeto (o Diretor acha o 3D
// dele, num processo à parte) e clicar onde a camada fica: um ponto, uma linha em que ela se apoia ou os quatro cantos
// de uma superfície. As marcas têm alças e podem ser corrigidas em qualquer quadro; não há keyframes.

import { useEffect, useRef, useState } from 'react';
import { type ClipGlue, frameIndex, glueMarks, type GlueMark, glueVideo } from '../core/glue';
import { type Clip, findClip, in3D, isLayer3DKind, type Layer3DClip, type Project, type VideoClip } from '../core/model';
import type { Op } from '../core/operations';
import { isActiveAt } from '../core/render';
import { glueOnScreen } from '../core/scene3d';
import { toSource } from '../core/speed';
import { Slider } from './ShinePanel';
import { solvedSpan, solving, type SolveJob, useSolving } from './solving';
import { videoUnder } from './StickPanel';
import { gluePick, session, useGluePick } from './store';
import { clock } from './TrackingPanel';
import { run, showToast } from './ui';

/** O último 3D pedido por camada. */
const layerJobs = new Map<string, string>();

const isGlueKind = (c: Clip): c is Layer3DClip => isLayer3DKind(c.kind) && c.kind !== 'video';
const glueOf = (c: Clip): ClipGlue | undefined => (isGlueKind(c) ? c.glue : undefined);

const PLACES = [
  { count: 1, label: 'Ponto', help: 'A camada fica como está agora na tela e passa a andar com esse ponto do objeto', tip: ['Clique no ponto do objeto'] },
  { count: 2, label: 'Linha', help: 'A camada se apoia nessa linha (a borda do para-brisa, o alto da porta)', tip: ['Clique no começo da linha', 'Clique no fim da linha'] },
  { count: 4, label: 'Superfície', help: 'A camada fica pintada nessa superfície (a porta, o vidro, a parede), com a perspectiva dela', tip: ['Clique no canto de cima, à esquerda', 'Agora o de cima, à direita', 'O de baixo, à direita', 'E o de baixo, à esquerda'] },
] as const;

/** Prende a camada nos lugares marcados (ou só corrige as marcas). */
function glue(layerId: string, marks: GlueMark[], label: string, solveId?: string): boolean {
  return run([{ op: 'glue3d', clipId: layerId, ...(solveId ? { solveId } : {}), marks }], label);
}

export function GlueSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  useSolving();
  const pick = useGluePick();
  if (!isGlueKind(c)) return null;
  const p = session.view;
  const g = c.glue;
  const v = g ? glueVideo(p, g, t) : videoUnder(p, c, t);
  if (!v && !g) return null;
  const id = layerJobs.get(c.id);
  const job = id ? solving.get(id) : undefined;
  const picking = pick?.layerId === c.id ? pick : null;
  const change = (o: Omit<Extract<Op, { op: 'glue3d' }>, 'op' | 'clipId'>, label: string) => run([{ op: 'glue3d', clipId: c.id, ...o }], label);
  /** O 3D pronto para marcar o lugar: o que acabou de ser achado, o desta camada ou o de outra camada no mesmo vídeo. */
  const ready = job?.state === 'done' && job.solve && v && job.mediaId === v.mediaId ? job.solve : (g?.solve ?? (v ? sharedSolve(p, v, t) : undefined));
  const span = ready && v ? solvedSpan(v, ready) : null;
  const objectButton = (kind: 'object' | 'plane', label: string, help: string) => {
    const on = picking?.mode === 'area' && picking.kind === kind;
    return (
      <button
        className={`btn small ${on ? 'on' : ready ? '' : 'primary'}`}
        title={help}
        onClick={() => v && gluePick.set(on ? null : { layerId: c.id, mode: 'area', videoId: v.id, kind })}
        data-testid={`glue-area-${kind}`}
      >
        {on ? 'Arraste na prévia… (Esc)' : label}
      </button>
    );
  };
  return (
    <div className="section" data-testid="glue-scene">
      <h4 title="A camada fica presa num objeto do vídeo com o 3D dele: a câmera gira e ela acompanha">Prender no 3D do vídeo</h4>
      {job?.state === 'running' ? (
        <>
          <div className="progress" style={{ margin: '6px 0' }} data-testid="glue-progress">
            <div style={{ width: `${Math.round(job.done * 100)}%` }} />
          </div>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <span className="hint" style={{ margin: 0 }}>
              Achando o 3D… {Math.round(job.done * 100)}%
            </span>
            <button className="btn small" onClick={() => solving.cancel(job.id)} data-testid="glue-cancel">
              Cancelar
            </button>
          </div>
        </>
      ) : (
        <>
          {v && (
            <div className="field">
              <label title="Arraste na prévia em volta do objeto, num quadro em que ele aparece bem">1. Marcar objeto</label>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {objectButton('object', 'Com volume', 'Uma coisa com volume que a câmera contorna: um carro, um prédio, uma sala')}
                {objectButton('plane', 'Plano', 'Uma coisa plana: um espelho, uma placa, uma tela, uma parede')}
              </div>
            </div>
          )}
          {job?.state === 'error' && (
            <p className="hint" style={{ color: 'var(--danger, #ff6b6b)' }} data-testid="glue-error">
              {job.message}
            </p>
          )}
          {ready && v && (
            <div className="field">
              <label title="Clique na prévia o lugar do objeto em que a camada fica">2. Prender em</label>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {PLACES.map(({ count, label, help }) => {
                  const on = picking?.mode === 'points' && picking.count === count;
                  return (
                    <button
                      key={count}
                      className={`btn small ${on ? 'on' : g ? '' : 'primary'}`}
                      title={help}
                      onClick={() => gluePick.set(on ? null : { layerId: c.id, mode: 'points', solveId: ready.id, count })}
                      data-testid={`glue-place-${count}`}
                    >
                      {on ? 'Clique na prévia… (Esc)' : label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {span && !g && (
            <p className="hint" data-testid="glue-ready">
              3D pronto de {clock(span.start)} a {clock(span.end)}.
            </p>
          )}
        </>
      )}
      {g && (
        <>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, margin: '6px 0' }}>
            {!g.solve.corners && <button
              className={`btn small ${picking?.mode === 'adjust' ? 'on' : ''}`}
              title="Mostra as marcas na prévia: vá a outro quadro e arraste a que escorregou. Marcar em 2 quadros de ângulos diferentes deixa exato."
              onClick={() => gluePick.set(picking?.mode === 'adjust' ? null : { layerId: c.id, mode: 'adjust' })}
              data-testid="glue-adjust"
            >
              {picking?.mode === 'adjust' ? 'Pronto' : 'Corrigir as marcas'}
            </button>}
            <button className="btn small" title="A camada volta a ser plana, no lugar em que está no quadro marcado" onClick={() => change({ remove: true }, 'Soltar do 3D do vídeo')} data-testid="glue-release">
              Soltar
            </button>
          </div>
          <p className="hint" data-testid="glue-marks">
            {g.solve.corners ? 'Preso pelos 4 cantos, quadro a quadro, de um arquivo.' : `Marcado em ${glueMarks(p, g).map((m) => clock(m.time)).join(' e ') || 'um trecho cortado'}.`}
          </p>
          <Slider label="Virar junto" help="100: vira com o objeto, como se fosse parte dele. 0: sempre no ângulo do quadro marcado." value={g.turn} min={0} max={100} unit="%" onCommit={(turn) => change({ turn }, 'Virar junto')} onReset={() => change({ turn: 100 }, 'Virar junto')} testId="glue-turn" />
          <Slider label="Tamanho junto" help="100: cresce e encolhe com a distância. 0: sempre do mesmo tamanho." value={g.size} min={0} max={100} unit="%" onCommit={(size) => change({ size }, 'Tamanho junto')} onReset={() => change({ size: 100 }, 'Tamanho junto')} testId="glue-size" />
          {g.spots.length === 4 && (
            <button className="btn small" style={{ marginTop: 6 }} title="A camada fica do maior tamanho que cabe nos 4 cantos marcados, no meio deles. Uma palavra por linha? Marque cada faixa com um texto." onClick={() => change({ fill: true }, 'Preencher a superfície')} data-testid="glue-fill">
              Preencher a superfície
            </button>
          )}
          {g.spots.length === 4 && (
            <label className="row" style={{ gap: 6, marginTop: 6, alignItems: 'center' }} title="A camada só aparece dentro dos quatro cantos marcados (o vidro do espelho, a tela da TV)">
              <input type="checkbox" checked={!!g.inside} onChange={(e) => change({ inside: e.target.checked ? {} : null }, e.target.checked ? 'Só dentro da superfície' : 'Aparecer inteira')} data-testid="glue-inside" />
              <span className="hint" style={{ margin: 0 }}>
                Aparecer só dentro da superfície
              </span>
            </label>
          )}
          {g.inside && (
            <>
              <Slider label="Cantos" help="Arredonda os cantos da área." value={g.inside.radius} min={0} max={Math.round(sideOf(g) / 2)} unit="px" onCommit={(radius) => change({ inside: { radius } }, 'Cantos da área')} onReset={() => change({ inside: { radius: 0 } }, 'Cantos da área')} testId="glue-radius" />
              <Slider label="Borda" help="Deixa a borda da área suave." value={g.inside.feather} min={0} max={60} unit="px" onCommit={(feather) => change({ inside: { feather } }, 'Borda da área')} onReset={() => change({ inside: { feather: 1 } }, 'Borda da área')} testId="glue-feather" />
            </>
          )}
        </>
      )}
    </div>
  );
}

/** O menor lado da superfície marcada (px). */
const sideOf = (g: ClipGlue) => {
  const d = (a: number, b: number) => Math.hypot(g.spots[a][0] - g.spots[b][0], g.spots[a][1] - g.spots[b][1]);
  return Math.max(2, Math.min(d(0, 1), d(1, 2), d(2, 3), d(3, 0)));
};

/** O 3D de outra camada presa no mesmo vídeo, que vale no instante `t`: a segunda palavra não precisa achar de novo. */
function sharedSolve(p: Project, v: VideoClip, t: number) {
  const src = toSource(v, Math.min(v.start + v.duration, Math.max(v.start, t)));
  return p.clips.map(glueOf).find((g) => g && g.solve.mediaId === v.mediaId && src >= g.solve.t[0] - 0.05 && src <= g.solve.t.at(-1)! + 0.05)?.solve;
}

/** Começa a achar o 3D do objeto marcado; pronto, já pede o lugar da camada. */
function findObject(layerId: string, videoId: string, t: number, area: [number, number][], kind: 'object' | 'plane'): void {
  const p = session.view;
  const c = findClip(p, layerId);
  if (!c) return;
  const job = solving.start(p, videoId, t, area, kind, { start: c.start - 0.5, end: c.start + c.duration + 0.5 });
  if ('error' in job) {
    showToast(job.error, true);
    return;
  }
  layerJobs.set(layerId, job.id);
  void job.finished.then((j: SolveJob) => {
    if (j.state !== 'done' || layerJobs.get(layerId) !== j.id || session.selection.clipIds[0] !== layerId) return;
    // Numa coisa plana, o que se marca é quase sempre a superfície dela.
    if (!gluePick.get()) gluePick.set({ layerId, mode: 'points', solveId: j.id, count: j.kind === 'plane' ? 4 : 1 });
  });
}

type Pt = { x: number; y: number };

/** Na prévia: a caixa em volta do objeto, os cliques do lugar e as alças das marcas. */
export function GlueOverlay(props: { project: Project; time: number; k: number; offX: number; offY: number; width: number; height: number }) {
  const pick = useGluePick();
  const svgRef = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<{ a: Pt; b: Pt } | null>(null);
  const [spots, setSpots] = useState<[number, number][]>([]);
  const [hover, setHover] = useState<Pt | null>(null);
  const [held, setHeld] = useState<{ i: number; at: Pt } | null>(null);
  const { project: p, time: t } = props;
  useEffect(() => {
    setBox(null);
    setSpots([]);
    setHeld(null);
    setHover(null);
    if (!pick) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      gluePick.set(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pick]);
  // Mudou de quadro no meio dos cliques: os pontos são todos do mesmo quadro.
  useEffect(() => setSpots([]), [t]);
  if (!pick) return null;
  const c = findClip(p, pick.layerId);
  if (!c || !isGlueKind(c)) return null;
  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * props.width) / Math.max(1, r.width), y: ((e.clientY - r.top) * props.height) / Math.max(1, r.height) };
  };
  const toP = (q: Pt): [number, number] => [(q.x - props.offX) / props.k, (q.y - props.offY) / props.k];
  const toS = ([x, y]: readonly [number, number]): Pt => ({ x: x * props.k + props.offX, y: y * props.k + props.offY });
  const path = (pts: Pt[]) => pts.map((q) => `${q.x},${q.y}`).join(' ');
  const svg = (children: React.ReactNode, handlers: React.SVGProps<SVGSVGElement> = {}) => (
    <svg ref={svgRef} className={`scene-pick glue-pick ${pick.mode}`} width={props.width} height={props.height} data-testid="glue-pick" {...handlers}>
      {children}
    </svg>
  );
  const tip = (text: string) => (
    <text x={props.width / 2} y={24} textAnchor="middle" className="scene-pick-tip" data-testid="glue-tip">
      {text}
    </text>
  );
  const catcher = <rect className="scene-pick-catcher" x={0} y={0} width={props.width} height={props.height} />;

  if (pick.mode === 'area') {
    const v = findClip(p, pick.videoId);
    if (!v || !isActiveAt(v, t)) return null;
    const done = () => {
      const b = box;
      setBox(null);
      if (!b) return;
      const [x0, y0] = toP({ x: Math.min(b.a.x, b.b.x), y: Math.min(b.a.y, b.b.y) });
      const [x1, y1] = toP({ x: Math.max(b.a.x, b.b.x), y: Math.max(b.a.y, b.b.y) });
      if (x1 - x0 < 12 || y1 - y0 < 12) return;
      gluePick.set(null);
      findObject(c.id, pick.videoId, t, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], pick.kind);
    };
    return svg(
      <>
        {catcher}
        {box ? (
          <rect className="scene-pick-box" x={Math.min(box.a.x, box.b.x)} y={Math.min(box.a.y, box.b.y)} width={Math.abs(box.b.x - box.a.x)} height={Math.abs(box.b.y - box.a.y)} />
        ) : (
          tip(pick.kind === 'plane' ? 'Arraste em volta da coisa plana' : 'Arraste em volta do objeto inteiro')
        )}
      </>,
      {
        onPointerDown: (e) => {
          (e.target as Element).setPointerCapture?.(e.pointerId);
          const q = local(e);
          setBox({ a: q, b: q });
        },
        onPointerMove: (e) => {
          const q = local(e);
          setBox((b) => b && { a: b.a, b: q });
        },
        onPointerUp: done,
      },
    );
  }

  if (pick.mode === 'points') {
    const place = PLACES.find((q) => q.count === pick.count)!;
    const pts = spots.map(toS);
    return svg(
      <>
        {catcher}
        {pts.length > 0 && <polyline className="glue-line" points={path([...pts, ...(hover ? [hover] : []), ...(pick.count === 4 && pts.length === 3 && hover ? [pts[0]] : [])])} />}
        {pts.map((q, i) => (
          <circle key={i} className="glue-dot" cx={q.x} cy={q.y} r={5} />
        ))}
        {tip(place.tip[Math.min(spots.length, place.tip.length - 1)])}
      </>,
      {
        onPointerMove: (e) => setHover(local(e)),
        onPointerDown: (e) => {
          if (e.button !== 0) return;
          const next = [...spots, toP(local(e))];
          if (next.length < pick.count) return setSpots(next);
          setSpots([]);
          // Deu certo: as marcas ficam na tela, com alças para corrigir.
          if (glue(c.id, [{ time: t, points: next }], 'Prender no 3D do vídeo', pick.solveId)) gluePick.set({ layerId: c.id, mode: 'adjust' });
        },
      },
    );
  }

  const g = c.glue;
  const v = g && in3D(c) ? glueVideo(p, g, t) : null;
  const now = g && v && isActiveAt(v, t) ? glueOnScreen(p, g, t) : null;
  if (!g || !v || !now) return null;
  const marks = glueMarks(p, g);
  const at = marks.findIndex((m) => frameIndex(g.solve, toSource(v, m.time)) === frameIndex(g.solve, toSource(v, t)));
  // No quadro marcado, as alças ficam onde a pessoa pôs; nos outros, onde o 3D diz.
  const shown = (at >= 0 ? marks[at].points : now.map((q): [number, number] => [q.x, q.y])).map(toS).map((q, i) => (held?.i === i ? held.at : q));
  const drop = () => {
    const h = held;
    setHeld(null);
    if (!h) return;
    const points = shown.map((q, i) => toP(i === h.i ? h.at : q));
    const mark = { time: at >= 0 ? marks[at].time : t, points };
    glue(c.id, at >= 0 ? marks.map((m, i) => (i === at ? mark : m)) : [...marks, mark], 'Corrigir as marcas');
  };
  return svg(
    <>
      {shown.length > 1 && (shown.length === 4 ? <polygon className="glue-line" points={path(shown)} /> : <polyline className="glue-line" points={path(shown)} />)}
      {shown.map((q, i) => (
        <g key={i}>
          <circle className={`glue-dot ${at >= 0 ? 'on' : ''}`} cx={q.x} cy={q.y} r={5} />
          <circle
            className="glue-grab"
            cx={q.x}
            cy={q.y}
            r={14}
            data-testid={`glue-dot-${i}`}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              (e.target as Element).setPointerCapture(e.pointerId);
              setHeld({ i, at: q });
            }}
            onPointerMove={(e) => held && setHeld({ i: held.i, at: local(e) })}
            onPointerUp={drop}
            onPointerCancel={() => setHeld(null)}
          />
        </g>
      ))}
      {tip(at >= 0 ? 'Quadro marcado. Vá a outro quadro e confira' : 'Escorregou? Arraste a marca para o lugar certo')}
    </>,
  );
}
