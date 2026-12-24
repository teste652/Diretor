// Grudar na cena: um título, imagem ou forma fica preso num lugar do vídeo (a parede, o chão, uma placa) e anda junto
// quando a câmera do vídeo mexe. Um clique segue o fundo que está embaixo da camada; "Marcar o lugar" deixa arrastar na
// prévia o pedaço do fundo a seguir. O rastreio é o mesmo do "Seguir um objeto" (em segundo plano, com andamento) e o
// resultado vira pontos de animação comuns de posição (e de tamanho, com o zoom do próprio vídeo), no grupo Rastreio.

import { useEffect, useRef, useState } from 'react';
import { settled } from '../core/attach';
import { type Clip, findClip, in3D, type Project, type VideoClip } from '../core/model';
import type { Op } from '../core/operations';
import { isActiveAt, planeRect, visibleClipsAt } from '../core/render';
import { regionOnVideo } from '../core/tracking';
import { imageGetter } from './images';
import { scenePick, session, useScenePick } from './store';
import { clock } from './TrackingPanel';
import { coveredRange, type Region, tracking, useTracking } from './tracking';
import { run, showToast } from './ui';

/** O rastreio de cada camada grudada (o último pedido). */
const stickJobs = new Map<string, string>();

const isStickKind = (c: Clip) => c.kind === 'title' || c.kind === 'image' || c.kind === 'shape';

/** O instante em que a camada aparece mais perto de `t` (o rastreio parte de um quadro em que ela está na tela). */
const inside = (c: Clip, t: number, fps: number) => Math.min(c.start + Math.max(0, c.duration - 1 / fps), Math.max(c.start, t));

/** O vídeo de cima, embaixo da camada no instante `t` (plano, andando: um quadro parado não tem o que seguir). */
export function videoUnder(p: Project, c: Clip, t: number): VideoClip | undefined {
  const at = inside(c, t, p.settings.fps);
  const list = visibleClipsAt(p, at).filter((x): x is VideoClip => x.kind === 'video' && !in3D(x) && !x.freeze && x.id !== c.id);
  return list.at(-1);
}

/** A caixa da camada no quadro (px do projeto) no instante `t`. */
function layerBox(p: Project, c: Clip, t: number): { x0: number; y0: number; x1: number; y1: number } | null {
  if (!isStickKind(c)) return null;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return null;
  ({ p, c } = settled(p, c, t));
  const r = planeRect(ctx, p, c as never, t, { getVideoFrame: () => null, getImage: imageGetter(p) });
  return r ? { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h } : null;
}

/**
 * Rastreia o fundo (a região `region` do vídeo, ou o que está embaixo da camada) e, pronto, faz a camada andar junto
 * (um passo do desfazer).
 */
export function startStick(layerId: string, videoId: string, t: number, size: boolean, region?: Region): void {
  const p = session.view;
  const c = findClip(p, layerId);
  const v = findClip(p, videoId);
  if (!c || !v || v.kind !== 'video') return;
  const at = inside(v, inside(c, t, p.settings.fps), p.settings.fps);
  let r = region;
  if (!r) {
    const box = layerBox(p, c, at);
    r = (box && regionOnVideo(p, v, box, at)) ?? undefined;
  }
  if (!r) {
    showToast('A camada não está em cima do vídeo neste instante.', true);
    return;
  }
  const job = tracking.start(p, v.id, at, r);
  if ('error' in job) {
    showToast(job.error, true);
    return;
  }
  stickJobs.set(c.id, job.id);
  void job.finished.then((j) => {
    if (j.state !== 'done' || stickJobs.get(layerId) !== j.id) return;
    run([{ op: 'followTrack', trackId: j.id, clipId: videoId, target: layerId, ...(size ? { size: true } : {}) }], 'Grudado na cena');
  });
}

/** A camada já anda pelo rastreio (pontos de posição do grupo Rastreio). */
const stuck = (c: Clip) => ['x', 'y'].some((k) => c.props[k]?.keyframes.some((kf) => kf.group === 'rastreio'));

export function StickSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  useTracking();
  const pick = useScenePick();
  const [size, setSize] = useState(true);
  if (!isStickKind(c) || in3D(c)) return null;
  const p = session.view;
  const v = videoUnder(p, c, t);
  if (!v) return null;
  const id = stickJobs.get(c.id);
  const job = id ? tracking.get(id) : undefined;
  const picking = pick?.layerId === c.id;
  // O tamanho junto só importa quando o vídeo dá zoom no tempo da camada.
  const zooms = (v.props.scale?.keyframes.length ?? 0) > 1;
  const range = job?.state === 'done' && job.track ? coveredRange(v, job.track) : null;
  const release = () => {
    const ops: Op[] = ['x', 'y', 'scale'].filter((k) => c.props[k]?.keyframes.some((kf) => kf.group === 'rastreio')).map((prop) => ({ op: 'clearKeyframes', clipId: c.id, prop }));
    if (ops.length) run(ops, 'Soltar da cena');
  };
  return (
    <div className="section" data-testid="stick-scene">
      <h4 title="A camada fica presa num lugar do vídeo e anda junto quando a câmera mexe">Grudar na cena</h4>
      {job?.state === 'running' ? (
        <>
          <div className="progress" style={{ margin: '6px 0' }} data-testid="stick-scene-progress">
            <div style={{ width: `${Math.round(job.done * 100)}%` }} />
          </div>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <span className="hint" style={{ margin: 0 }}>
              Seguindo o fundo… {Math.round(job.done * 100)}%
            </span>
            <button className="btn small" onClick={() => tracking.cancel(job.id)} data-testid="stick-scene-cancel">
              Cancelar
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <button
              className="btn small primary"
              title="Segue o fundo que está embaixo da camada (a parede, o chão, uma placa). Troca a animação de posição dela."
              onClick={() => startStick(c.id, v.id, t, size && zooms)}
              data-testid="stick-scene-start"
            >
              {stuck(c) ? 'Grudar de novo' : 'Grudar na cena'}
            </button>
            <button
              className={`btn small ${picking ? 'on' : ''}`}
              title="Arraste na prévia um pedaço do fundo com desenho (uma janela, uma placa, uma mancha) para a camada seguir"
              onClick={() => scenePick.set(picking ? null : { layerId: c.id, videoId: v.id, size: size && zooms })}
              data-testid="stick-scene-pick"
            >
              {picking ? 'Arraste na prévia… (Esc)' : 'Marcar o lugar'}
            </button>
            {stuck(c) && (
              <button className="btn small" title="Tira os pontos do rastreio: a camada para de andar com a cena" onClick={release} data-testid="stick-scene-release">
                Soltar
              </button>
            )}
          </div>
          {zooms && (
            <label className="row" style={{ gap: 6, marginTop: 6, alignItems: 'center' }} title="Com o zoom do vídeo, a camada cresce e encolhe junto">
              <input type="checkbox" checked={size} onChange={(e) => setSize(e.target.checked)} data-testid="stick-scene-size" />
              <span className="hint" style={{ margin: 0 }}>
                Tamanho junto com o zoom
              </span>
            </label>
          )}
          {job?.state === 'error' && (
            <p className="hint" style={{ color: 'var(--danger, #ff6b6b)' }} data-testid="stick-scene-error">
              {job.message}
            </p>
          )}
          {range && stuck(c) && (
            <p className="hint" data-testid="stick-scene-result">
              Grudado de {clock(range.start)} a {clock(range.end)}.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Na prévia, marcando o lugar: arrastar desenha a caixa do pedaço do fundo; soltar começa o rastreio. Esc cancela.
 */
export function ScenePickOverlay(props: { project: Project; time: number; k: number; offX: number; offY: number; width: number; height: number }) {
  const pick = useScenePick();
  const svgRef = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!pick) return;
    // Esc cancela (sem apagar o clipe nem tocar o vídeo).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      scenePick.set(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pick]);
  if (!pick) return null;
  const v = findClip(props.project, pick.videoId);
  if (!v || v.kind !== 'video' || !isActiveAt(v, props.time)) return null;
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    const sx = r.width / Math.max(1, props.width) || 1;
    const sy = r.height / Math.max(1, props.height) || 1;
    return { x: (e.clientX - r.left) / sx, y: (e.clientY - r.top) / sy };
  };
  const finish = () => {
    const b = box;
    start.current = null;
    setBox(null);
    if (!b) return;
    // Da tela para os px do projeto.
    const toP = (x: number, y: number) => ({ x: (x - props.offX) / props.k, y: (y - props.offY) / props.k });
    const a = toP(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1));
    const z = toP(Math.max(b.x0, b.x1), Math.max(b.y0, b.y1));
    if (z.x - a.x < 4 || z.y - a.y < 4) return;
    const r = regionOnVideo(props.project, v, { x0: a.x, y0: a.y, x1: z.x, y1: z.y }, props.time);
    scenePick.set(null);
    if (!r) {
      showToast('Marque um pedaço em cima do vídeo.', true);
      return;
    }
    startStick(pick.layerId, pick.videoId, props.time, pick.size, r);
  };
  return (
    <svg
      ref={svgRef}
      className="scene-pick"
      width={props.width}
      height={props.height}
      data-testid="scene-pick"
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture?.(e.pointerId);
        const q = local(e);
        start.current = q;
        setBox({ x0: q.x, y0: q.y, x1: q.x, y1: q.y });
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const q = local(e);
        setBox({ x0: start.current.x, y0: start.current.y, x1: q.x, y1: q.y });
      }}
      onPointerUp={finish}
    >
      <rect className="scene-pick-catcher" x={0} y={0} width={props.width} height={props.height} />
      {box && (
        <rect
          className="scene-pick-box"
          x={Math.min(box.x0, box.x1)}
          y={Math.min(box.y0, box.y1)}
          width={Math.abs(box.x1 - box.x0)}
          height={Math.abs(box.y1 - box.y0)}
          data-testid="scene-pick-box"
        />
      )}
      {!box && (
        <text x={props.width / 2} y={24} textAnchor="middle" className="scene-pick-tip">
          Arraste em volta de um pedaço do fundo
        </text>
      )}
    </svg>
  );
}
