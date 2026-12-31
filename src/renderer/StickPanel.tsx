// Prender no vídeo: um título, imagem, forma ou grupo fica preso num ponto do vídeo (o peito de alguém, uma parede, uma
// placa) e anda junto, com o zoom e a posição do vídeo. Um clique segue o que está embaixo da camada; "Marcar o lugar"
// deixa clicar ou arrastar na prévia. O caminho (src/core/surface.ts) não vira keyframe: a posição da camada continua
// só dela, e Suavidade, Tamanho, Giro, De/Até e as correções podem mudar depois. "Virar keyframes" grava o caminho em
// poucos pontos, para quem quer mexer nele à mão.

import { useEffect, useRef, useState } from 'react';
import { type ClipPin, groupMembers, isGroup, settled } from '../core/attach';
import { joinPaths, pathGaps, pinBlock, pinnedAt } from '../core/attachOps';
import { glueVideo, solveStore } from '../core/glue';
import { type Clip, findClip, in3D, type Layer3DClip, type Project, type VideoClip } from '../core/model';
import type { Op } from '../core/operations';
import { isFramePin } from '../core/sceneZoom';
import { isActiveAt, planeRect, visibleClipsAt } from '../core/render';
import { toTimeline } from '../core/speed';
import { eraseBoxAt } from './ErasePanel';
import { imageGetter } from './images';
import { Slider } from './ShinePanel';
import { solvedSpan, solving, useSolving } from './solving';
import { pinFix, scenePick, session, usePinFix, useScenePick } from './store';
import { clock } from './TrackingPanel';
import { run, showToast } from './ui';
import { focusZoomAt } from './ZoomPanel';

/** O último caminho pedido por camada. */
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
  if (isGroup(c)) {
    const all = groupMembers(p, c.id).flatMap((m) => (isActiveAt(m, t) ? (layerBox(p, m, t) ?? []) : []));
    return all.length ? { x0: Math.min(...all.map((b) => b.x0)), y0: Math.min(...all.map((b) => b.y0)), x1: Math.max(...all.map((b) => b.x1)), y1: Math.max(...all.map((b) => b.y1)) } : null;
  }
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return null;
  ({ p, c } = settled(p, c, t));
  const r = planeRect(ctx, p, c as never, t, { getVideoFrame: () => null, getImage: imageGetter(p) });
  return r ? { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h } : null;
}

/** Pedaço mínimo a seguir (px do projeto): menor que isso não tem desenho que chegue. */
const MIN_AREA = 0.09;
/** Borda mínima (fração do menor lado): num risco curto o giro não sai certo. */
const MIN_EDGE = 0.05;

/**
 * Segue o pedaço `area` do vídeo (ou o que está embaixo da camada) e, pronto, prende a camada nele: ela fica onde está
 * neste instante. Um passo do desfazer.
 */
export function startStick(layerId: string, videoId: string, t: number, area?: { x0: number; y0: number; x1: number; y1: number }): void {
  const p = session.view;
  const c = findClip(p, layerId);
  const v = findClip(p, videoId);
  if (!c || v?.kind !== 'video') return;
  const at = inside(v, inside(c, t, p.settings.fps), p.settings.fps);
  let b = area ?? layerBox(p, c, at);
  if (!b) {
    showToast('A camada não aparece neste instante.', true);
    return;
  }
  // Clique ou caixa pequena: um quadrado em volta.
  const least = MIN_AREA * Math.min(p.settings.width, p.settings.height);
  const grow = (lo: number, hi: number): [number, number] => (hi - lo >= least ? [lo, hi] : [(lo + hi - least) / 2, (lo + hi + least) / 2]);
  const [x0, x1] = grow(b.x0, b.x1);
  const [y0, y1] = grow(b.y0, b.y1);
  b = { x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(p.settings.width, x1), y1: Math.min(p.settings.height, y1) };
  if (b.x1 - b.x0 < 8 || b.y1 - b.y0 < 8) {
    showToast('Marque um pedaço dentro do quadro.', true);
    return;
  }
  follow(p, c, v, at, [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]); // prettier-ignore
}

/** Prende a camada numa borda reta do vídeo, da ponta `a` à ponta `b` (px do projeto): anda e gira com ela. */
export function startEdge(layerId: string, videoId: string, t: number, a: [number, number], b: [number, number]): void {
  const p = session.view;
  const c = findClip(p, layerId);
  const v = findClip(p, videoId);
  if (!c || v?.kind !== 'video') return;
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < MIN_EDGE * Math.min(p.settings.width, p.settings.height)) return showToast('Arraste de uma ponta à outra da borda.', true);
  follow(p, c, v, inside(v, inside(c, t, p.settings.fps), p.settings.fps), [a, b], 'edge');
}

/** Segue o que foi marcado no instante `at` e, pronto, prende a camada nele. */
function follow(p: Project, c: Clip, v: VideoClip, at: number, area: [number, number][], model?: 'edge'): void {
  const layerId = c.id;
  const job = solving.start(p, v.id, at, area, 'surface', { start: c.start - 0.5, end: c.start + c.duration + 0.5 }, model);
  if ('error' in job) {
    showToast(job.error, true);
    return;
  }
  stickJobs.set(c.id, job.id);
  void job.finished.then((j) => {
    if (j.state !== 'done' || stickJobs.get(layerId) !== j.id) return;
    const now = findClip(session.view, layerId);
    // Já presa: troca o caminho e guarda os ajustes. Senão, os keyframes de posição de antes saem (o caminho faz o papel deles).
    run([{ op: 'pin', clipId: layerId, solveId: j.id, time: at, ...(now && !(now as Layer3DClip).pin && hasPath(now) ? { clear: true } : {}) }], model ? 'Prender numa borda' : 'Prender no vídeo');
  });
}

/** Lado do pedaço que se segue ao continuar um caminho (fração do menor lado do quadro). */
const MORE_AREA = 0.18;

/**
 * A camada presa foi esticada para além do caminho: segue o mesmo lugar no trecho novo e emenda, sem mexer no que já
 * estava pronto. `step`: o passo do desfazer que esticou (o caminho novo entra nele).
 */
export function extendStick(layerId: string, step?: string): void {
  const p = session.view;
  const c = findClip(p, layerId) as Layer3DClip | undefined;
  const pin = c?.pin;
  const gap = c && pathGaps(p, c)[0];
  if (!pin || !gap) return;
  const spot = pinnedAt(p, pin, gap.video, gap.at);
  if (!spot) return;
  const h = (MORE_AREA * Math.min(p.settings.width, p.settings.height)) / 2;
  // A área inteira dentro do quadro: na beirada ela só anda para dentro.
  const cx = Math.min(p.settings.width - h, Math.max(h, spot[0]));
  const cy = Math.min(p.settings.height - h, Math.max(h, spot[1]));
  // Presa numa borda: continua pela mesma borda, onde ela está na ponta do caminho.
  const ends = pin.solve.edge?.map((q) => pinnedAt(p, { ...pin, at: q }, gap.video, gap.at));
  const line = ends?.[0] && ends[1] ? ([ends[0], ends[1]] as [number, number][]) : null;
  const job = solving.start(p, gap.video.id, gap.at, line ?? [[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]], 'surface', { start: gap.start, end: gap.end }, line ? 'edge' : undefined); // prettier-ignore
  if ('error' in job) return showToast(job.error, true);
  stickJobs.set(layerId, job.id);
  void job.finished.then((j) => {
    if (j.state !== 'done' || !j.solve || stickJobs.get(layerId) !== j.id) return;
    const now = (findClip(session.view, layerId) as Layer3DClip | undefined)?.pin;
    // Presa em outro lugar enquanto isso: o caminho novo não serve mais.
    if (now?.solve.id !== pin.solve.id) return;
    const { points: _p, like: _l, ...more } = j.solve;
    const solve = joinPaths(now.solve, more, gap.side, `${j.id}m`);
    if (!solve) return showToast('Não consegui continuar o caminho no trecho novo. Use “Prender de novo aqui”.', true);
    solveStore.set(solve.id, { ...solve, points: [] });
    const ops: Op[] = [{ op: 'setPin', clipId: layerId, pin: { ...now, solve } }];
    const r = step ? session.finishStep(step, ops, 'Seguir o trecho novo') : session.dispatch(ops, 'Seguir o trecho novo');
    if (!r.ok) return showToast(r.message, true);
    // O outro lado também pode ter ficado sem caminho.
    extendStick(layerId, step);
  });
}

/** Depois de aparar: a camada presa continua presa no pedaço que apareceu. */
export function followTrim(clipId: string): void {
  extendStick(clipId, session.past.at(-1)?.id);
}

/** A posição da camada já anda por um rastreio antigo (o Grudar na cena de antes punha um keyframe a cada pedaço). */
const hasPath = (c: Clip) => ['x', 'y'].some((k) => c.props[k]?.keyframes.some((kf) => kf.group === 'rastreio' || kf.group === 'preso'));

/** Onde o caminho acaba antes da camada, em palavras. */
function limits(v: VideoClip, c: Clip, pin: ClipPin): string[] {
  const s = pin.solve;
  const out: string[] = [];
  const say = (src: number | undefined, text: (at: string) => string) => {
    if (src === undefined) return;
    const t = toTimeline(v, src);
    if (t > c.start + 0.02 && t < c.start + c.duration - 0.02) out.push(text(clock(t)));
  };
  say(s.cutBefore, (at) => `A cena muda em ${at}: antes disso a camada fica parada.`);
  say(s.cutAfter, (at) => `A cena muda em ${at}: segui só até ali.`);
  say(s.lostBefore, (at) => `Antes de ${at} o lugar não aparece: a camada fica parada.`);
  say(s.lostAfter, (at) => `O lugar some em ${at}: dali em diante a camada fica parada.`);
  return out;
}

export function StickSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  useSolving();
  const pick = useScenePick();
  const fixing = usePinFix() === c.id;
  if (!isStickKind(c)) return null;
  const p = session.view;
  const pin = (c as Layer3DClip).pin;
  if (!pin && (in3D(c) || pinBlock(p, c))) return null;
  const v = (pin && glueVideo(p, pin, t)) || videoUnder(p, c, t);
  if (!v && !pin) return null;
  const id = stickJobs.get(c.id);
  const job = id ? solving.get(id) : undefined;
  const picking = pick?.layerId === c.id && !pick.edge;
  const edging = pick?.layerId === c.id && !!pick.edge;
  // Presa só no quadro do vídeo: nada foi seguido, então não há o que suavizar nem corrigir.
  const framed = isFramePin(pin);
  const change = (o: Omit<Extract<Op, { op: 'pin' }>, 'op' | 'clipId'>, label: string) => run([{ op: 'pin', clipId: c.id, ...o }], label);
  const span = pin && v ? solvedSpan(v, pin.solve) : null;
  const edge = (k: 'from' | 'to', label: string, help: string) => {
    const src = pin?.[k];
    return (
      <button
        className={`btn small ${src !== undefined ? 'on' : ''}`}
        title={src === undefined ? help : 'Clique para tirar'}
        onClick={() => change({ [k]: src === undefined ? t : null }, label)}
        data-testid={`stick-scene-${k}`}
      >
        {src !== undefined && v ? `${label} ${clock(toTimeline(v, src))} ×` : `${label} aqui`}
      </button>
    );
  };
  return (
    <div className="section" data-testid="stick-scene">
      <h4 title="A camada fica presa num lugar do vídeo e anda junto quando a câmera ou a pessoa mexe">Prender no vídeo</h4>
      {job?.state === 'running' ? (
        <>
          <div className="progress" style={{ margin: '6px 0' }} data-testid="stick-scene-progress">
            <div style={{ width: `${Math.round(job.done * 100)}%` }} />
          </div>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <span className="hint" style={{ margin: 0 }}>
              Seguindo o lugar… {Math.round(job.done * 100)}%
            </span>
            <button className="btn small" onClick={() => solving.cancel(job.id)} data-testid="stick-scene-cancel">
              Cancelar
            </button>
          </div>
        </>
      ) : (
        v && (
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <button className={`btn small ${pin ? '' : 'primary'}`} title="Segue o que está embaixo da camada agora (a roupa, a parede, uma placa)" onClick={() => startStick(c.id, v.id, t)} data-testid="stick-scene-start">
              {pin ? 'Prender de novo aqui' : 'Prender aqui'}
            </button>
            <button
              className={`btn small ${picking ? 'on' : ''}`}
              title="Clique na prévia no lugar que a camada deve seguir, ou arraste em volta dele"
              onClick={() => scenePick.set(picking ? null : { layerId: c.id, videoId: v.id })}
              data-testid="stick-scene-pick"
            >
              {picking ? 'Clique na prévia… (Esc)' : 'Marcar o lugar'}
            </button>
            <button
              className={`btn small ${edging ? 'on' : ''}`}
              title="Para uma beirada reta (do celular, da mesa, da porta): arraste na prévia de uma ponta à outra dela. A camada anda e gira com a borda, sempre à mesma distância. Comece num quadro em que a borda aparece inteira"
              onClick={() => scenePick.set(edging ? null : { layerId: c.id, videoId: v.id, edge: true })}
              data-testid="stick-scene-edge"
            >
              {edging ? 'Risque a borda… (Esc)' : 'Prender numa borda'}
            </button>
            {!pin && (
              <button className="btn small" title="Acompanha só o zoom e a posição do vídeo, sem seguir nada dentro dele" onClick={() => run([{ op: 'pin', clipId: c.id, videoId: v.id, time: inside(c, t, p.settings.fps) }], 'Andar com o zoom do vídeo')} data-testid="stick-scene-frame">
                Só com o zoom
              </button>
            )}
          </div>
        )
      )}
      {job?.state === 'error' && (
        <p className="hint" style={{ color: 'var(--danger, #ff6b6b)' }} data-testid="stick-scene-error">
          {job.message}
        </p>
      )}
      {pin && (
        <>
          {framed && (
            <p className="hint" data-testid="stick-scene-framed">
              Anda com o zoom e a posição do vídeo.
            </p>
          )}
          {span && v && !framed && (
            <p className="hint" data-testid="stick-scene-result">
              {[`Presa de ${clock(Math.max(span.start, c.start))} a ${clock(Math.min(span.end, c.start + c.duration))}.`, ...limits(v, c, pin)].join(' ')}
            </p>
          )}
          {job?.state !== 'running' && pathGaps(p, c).length > 0 && (
            <button className="btn small" title="O clipe foi esticado e o caminho não chega até lá: segue o mesmo lugar no trecho novo, sem mudar o resto" onClick={() => extendStick(c.id)} data-testid="stick-scene-more">
              Seguir o trecho novo
            </button>
          )}
          {!framed && (
            <Slider label="Suavidade" help="0: colada no vídeo, com o tremido dele. Mais: anda macia, como estabilizada, e pode escorregar um pouco." value={pin.smooth} min={0} max={100} onCommit={(smooth) => change({ smooth }, 'Suavidade')} onReset={() => change({ smooth: 20 }, 'Suavidade')} testId="stick-scene-smooth" />
          )}
          <Slider label="Tamanho junto" help="100: cresce e encolhe com o vídeo. 0: sempre do mesmo tamanho." value={pin.size} min={0} max={100} unit="%" onCommit={(size) => change({ size }, 'Tamanho junto')} onReset={() => change({ size: 100 }, 'Tamanho junto')} testId="stick-scene-size" />
          <Slider label="Giro junto" help="100: gira com o lugar marcado. 0: fica reta." value={pin.turn} min={0} max={100} unit="%" onCommit={(turn) => change({ turn }, 'Giro junto')} onReset={() => change({ turn: 0 }, 'Giro junto')} testId="stick-scene-turn" />
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {edge('from', 'Começa a andar', 'Antes deste instante a camada fica parada na tela; daqui em diante, presa')}
            {edge('to', 'Para', 'Deste instante em diante a camada fica parada na tela')}
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            {!framed && (
              <button
                className={`btn small ${fixing ? 'on' : ''}`}
                title="Vá ao quadro em que a camada escorregou, ligue aqui e arraste ela na prévia para o lugar certo: o resto do caminho se ajusta"
                onClick={() => pinFix.set(fixing ? null : c.id)}
                data-testid="stick-scene-fix"
              >
                {fixing ? 'Arraste a camada… (pronto)' : 'Corrigir neste quadro'}
              </button>
            )}
            {pin.fix && (
              <button className="btn small" title="Volta ao caminho que o Diretor seguiu" onClick={() => change({ fix: null }, 'Tirar as correções')} data-testid="stick-scene-unfix">
                Tirar correções
              </button>
            )}
            <button className="btn small" title="O caminho vira poucos keyframes da camada, para mexer neles e nas curvas" onClick={() => change({ remove: true, keyframes: true }, 'Prender no vídeo: virar keyframes')} data-testid="stick-scene-bake">
              Virar keyframes
            </button>
            <button className="btn small" title="A camada para de andar com o vídeo e fica onde está agora" onClick={() => change({ remove: true, time: t }, 'Soltar do vídeo')} data-testid="stick-scene-release">
              Soltar
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Na prévia, marcando o lugar: um clique escolhe o ponto, arrastar desenha a caixa do pedaço; soltar começa a seguir. Esc cancela.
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
  if (!v || (v.kind !== 'video' && !(pick.focus && v.kind === 'image')) || !isActiveAt(v, props.time)) return null;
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
    // Da tela para os px do projeto. Um clique vale um quadrado em volta do ponto.
    const toP = (x: number, y: number) => ({ x: (x - props.offX) / props.k, y: (y - props.offY) / props.k });
    const a = toP(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1));
    const z = toP(Math.max(b.x0, b.x1), Math.max(b.y0, b.y1));
    scenePick.set(null);
    if (pick.edge) {
      const [u, w] = [toP(b.x0, b.y0), toP(b.x1, b.y1)];
      return startEdge(pick.layerId, pick.videoId, props.time, [u.x, u.y], [w.x, w.y]);
    }
    if (pick.focus) return focusZoomAt(pick.videoId, [(a.x + z.x) / 2, (a.y + z.y) / 2], props.time);
    if (pick.erase) return eraseBoxAt(pick.videoId, pick.erase, props.time, a, z);
    startStick(pick.layerId, pick.videoId, props.time, { x0: a.x, y0: a.y, x1: z.x, y1: z.y });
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
      {box && pick.edge && <line className="scene-pick-box" x1={box.x0} y1={box.y0} x2={box.x1} y2={box.y1} data-testid="scene-pick-line" />}
      {box && !pick.edge && (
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
          {pick.edge ? 'Arraste de uma ponta à outra da borda' : pick.focus ? 'Clique no lugar que o zoom deve mirar' : pick.erase ? 'Arraste em volta do que apagar' : 'Clique no lugar ou arraste em volta dele'}
        </text>
      )}
    </svg>
  );
}
