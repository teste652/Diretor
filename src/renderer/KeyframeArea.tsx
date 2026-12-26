// Área de keyframes (Alt+K, ou botão direito num losango → "Editar keyframe"), como no CapCut: os pontos de animação
// do clipe escolhido, grandes e num lugar só. Uma linha por propriedade, com a curva desenhada de leve atrás dos pontos
// (clicar escolhe o ponto e leva a agulha; arrastar muda o tempo). Clicar no nome da propriedade abre o gráfico dela
// por cima (KeyframeGraph), com a curva e os pontos para arrastar; a setinha volta. Pinça, Ctrl+roda ou − e + dão
// zoom; pontos grudados viram um número: clicar aproxima até separar. Embaixo, o ponto escolhido com Tempo, Valor,
// Curva, a lixeira e ◀ ▶ para ir ao ponto vizinho. Esc volta do gráfico para a lista e, na lista, fecha.

import { SMOOTH_PROPS } from '../core/attachOps';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { type AnimProp, type Clip, type Keyframe, findClip } from '../core/model';
import { colorToNum, evalProp, isColorNum, numToColor, propDef, sortedKeyframes } from '../core/properties';
import { areaSizes, clampSize, keyframesLimits } from './areaSizes';
import { SegmentCurvePicker } from './CurvePicker';
import { keyStep, useDrag } from './EditorPanels';
import { KeyframeGraph, ZoomBar, ZoomButtons, useWheelPan } from './KeyframeGraph';
import { type Win, clampWin, clusterByPx, fmtNum, fmtSec, fullWin, panWin, spreadWin, timeTicks, zoomWin } from './keyframeView';
import { usePinchZoom } from './pinchZoom';
import { playback, session, usePlayback, useSession } from './store';
import { ColorField, Icon, NumberField, run, showToast } from './ui';
import { keysText, parseKeys } from '../core/keyText';

type KfState = { open: boolean; graph: string | null };
let state: KfState = { open: false, graph: null };
const listeners = new Set<() => void>();
const emit = () => {
  for (const fn of listeners) fn();
};
export const kfArea = {
  get: () => state.open,
  /** A propriedade com o gráfico aberto por cima (null: a lista). */
  graph: () => state.graph,
  set(v: boolean) {
    if (v === state.open) return;
    state = { open: v, graph: null };
    emit();
  },
  toggle: () => kfArea.set(!state.open),
  /** Botão direito num losango: escolhe o ponto e abre a área nele. */
  openAt(clipId: string, prop: string, keyframeId: string) {
    session.setSelection({ clipIds: [clipId], keyframe: { clipId, prop, keyframeId } });
    kfArea.set(true);
  },
  /** Abre (ou fecha, com null) o gráfico de uma propriedade. */
  showGraph(prop: string | null) {
    if (!state.open || prop === state.graph) return;
    state = { ...state, graph: prop };
    emit();
  },
  /** Esc: do gráfico volta para a lista; da lista, fecha. */
  back() {
    if (state.graph) kfArea.showGraph(null);
    else kfArea.set(false);
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/**
 * O gráfico fica no lugar da linha do tempo (como nos editores de vídeo) e sobe só até a borda de baixo da imagem da
 * prévia: quem acerta uma curva precisa ver o resultado. Altura ao abrir: o espaço livre, até GRAPH_H; a pessoa muda
 * pela borda de cima, sem passar da imagem. Numa janela baixa demais, fica com GRAPH_MIN.
 */
const GRAPH_H = 440;
const GRAPH_MIN = 260;
const GRAPH_GAP = 8;
/** Pontos a menos disto (px) um do outro viram um amontoado com o número. */
const STACK_GAP = 16;

const isField = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** Abre o gráfico de `prop`; um ponto escolhido de outra propriedade deixa de estar escolhido. */
function openGraph(c: Clip, prop: string) {
  const sel = session.selection.keyframe;
  if (sel && (sel.clipId !== c.id || sel.prop !== prop)) session.setSelection({ clipIds: [c.id] });
  kfArea.showGraph(prop);
}

type Drag = { prop: string; keyframeId: string; t0: number; sx: number; w: number; dt: number; moved: boolean };

export function KeyframeArea() {
  const isOpen = useSyncExternalStore(kfArea.subscribe, kfArea.get);
  const graph = useSyncExternalStore(kfArea.subscribe, kfArea.graph);
  const s = useSession();
  const pb = usePlayback();
  const [drag, setDrag] = useState<Drag | null>(null);
  // O zoom (o pedaço do clipe que aparece), o mesmo na lista e no gráfico; outro clipe começa inteiro.
  const [zoom, setZoom] = useState<{ clipId: string; w: Win } | null>(null);
  // Altura escolhida arrastando a borda de cima (guardada); sem ela, a janela tem a altura dos pontos.
  const chosen = useSyncExternalStore(areaSizes.subscribe, () => areaSizes.get().keyframes);
  const box = useRef<HTMLDivElement>(null);
  // Quanto cabe embaixo da imagem da prévia (px), medido na tela: muda com a janela, o formato e a altura das áreas.
  const [free, setFree] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!isOpen || !graph) return;
    const measure = () => {
      const r = document.querySelector('.preview canvas')?.getBoundingClientRect();
      setFree(r && r.height > 0 ? Math.floor(window.innerHeight - r.bottom - 2 * GRAPH_GAP) : null);
    };
    measure();
    const panel = document.querySelector('.preview');
    const ro = panel ? new ResizeObserver(measure) : null;
    if (panel) ro!.observe(panel);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [isOpen, graph]);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // A galeria de curvas aberta fecha primeiro (no próprio seletor).
      if (box.current?.querySelector('[data-testid=curve-pop]')) return;
      // Num campo da área (Tempo, Valor): o campo desfaz o que foi digitado e solta o foco; depois a área volta ou fecha.
      if (isField(e.target) && box.current?.contains(e.target as Node)) {
        setTimeout(() => kfArea.back(), 0);
        return;
      }
      e.stopImmediatePropagation();
      e.preventDefault();
      kfArea.back();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen]);
  if (!isOpen) return null;
  const c = s.selection.clipIds.length ? findClip(s.view, s.selection.clipIds[0]) : undefined;
  const rows = c ? Object.entries(c.props).filter(([, ap]) => ap.keyframes.length) : [];
  const span = c ? Math.max(0.01, c.duration) : 1;
  const win = c && zoom?.clipId === c.id ? clampWin(zoom.w, span) : fullWin(span);
  const setWin = (w: Win) => c && setZoom({ clipId: c.id, w: clampWin(w, span) });
  // Mostra o ponto (anda o zoom até ele, se ele estiver fora).
  const reveal = (t: number) => {
    if (t >= win.t0 && t <= win.t1) return;
    const half = (win.t1 - win.t0) / 2;
    setWin({ t0: t - half, t1: t + half });
  };
  const graphProp = graph && c?.props[graph]?.keyframes.length && !propDef(graph)?.shape && !propDef(graph)?.rgb ? graph : null;
  const needle = c ? pb.time - c.start : 0;
  const zoomButtons = c && rows.length > 0 ? <ZoomButtons win={win} span={span} setWin={setWin} needle={needle} /> : null;
  const room = Math.max(GRAPH_MIN, free ?? GRAPH_H);
  const height = graphProp ? Math.min(room, Math.max(chosen ?? Math.min(room, GRAPH_H), GRAPH_MIN)) : chosen;
  return (
    <div className={`kf-area${height ? ' sized' : ''}${graphProp ? ' graph' : ''}`} data-testid="kf-area" ref={box} style={height ? { height } : undefined}>
      <KeyframesGrip box={box} />
      {graphProp && c ? (
        <KeyframeGraph
          clip={c}
          prop={graphProp}
          props={rows.filter(([p]) => !propDef(p)?.shape && !propDef(p)?.rgb).map(([p]) => p)}
          win={win}
          setWin={setWin}
          time={pb.time}
          onBack={() => kfArea.showGraph(null)}
          onClose={() => kfArea.set(false)}
          onSwitch={(p) => openGraph(c, p)}
          extra={
            <>
              {/* O gráfico cobre os botões de tocar da prévia: este faz o mesmo que o Espaço. */}
              <button className="btn ghost icon" title={pb.playing ? 'Parar (Espaço)' : 'Tocar (Espaço)'} aria-label={pb.playing ? 'Parar' : 'Tocar'} onClick={() => playback.set({ playing: !pb.playing })} data-testid="kf-graph-play">
                {pb.playing ? Icon.pause : Icon.play}
              </button>
              <KeysClipboard clip={c} prop={graphProp} />
              {zoomButtons}
            </>
          }
        />
      ) : (
        <>
          <div className="kf-area-head">
            <strong>Keyframes</strong>
            {c && <span className="hint">{labelOf(c)}</span>}
            <span style={{ flex: 1 }} />
            {c && rows.some(([p, ap]) => ap.keyframes.length > 6 && (SMOOTH_PROPS as readonly string[]).includes(p)) && (
              <button
                className="btn small"
                title="Deixa o mesmo movimento com menos pontos, para ficar fácil de ajustar (erro de até meio pixel)"
                onClick={() => run([{ op: 'simplifyKeyframes', clipId: c.id }], 'Simplificar keyframes')}
                data-testid="kf-simplify"
              >
                Simplificar
              </button>
            )}
            {zoomButtons}
            <span className="hint">{rows.length ? 'Clique no nome para ver a curva · Esc fecha' : 'Esc fecha'}</span>
            <button className="btn ghost icon" title="Fechar (Esc)" onClick={() => kfArea.set(false)}>
              ✕
            </button>
          </div>
          {!c ? (
            <div className="empty">Escolha um clipe na linha do tempo.</div>
          ) : rows.length === 0 ? (
            <div className="empty">Este clipe ainda não tem pontos: use o losango ◆ ao lado de uma propriedade (em Propriedades) ou uma animação pronta.</div>
          ) : (
            <KeyList clip={c} rows={rows} win={win} setWin={setWin} time={pb.time} drag={drag} setDrag={setDrag} />
          )}
        </>
      )}
      {c && rows.length > 0 && <SelectedPoint clip={c} only={graphProp} reveal={reveal} />}
    </div>
  );
}

/** A borda de cima da janela: arrastar muda a altura (com limites); clique duplo volta ao tamanho dos pontos. */
function KeyframesGrip({ box }: { box: RefObject<HTMLDivElement> }) {
  const limits = () => {
    const r = box.current?.getBoundingClientRect();
    const top = document.querySelector('.titlebar')?.getBoundingClientRect().bottom ?? 52;
    return { ...keyframesLimits(r?.bottom ?? window.innerHeight, top), now: Math.round(r?.height ?? 0) };
  };
  const setHeight = (value: number) => {
    const { min, max } = limits();
    areaSizes.set({ keyframes: clampSize(value, min, max) });
  };
  // Começa da altura de agora (a do conteúdo, se a pessoa ainda não escolheu uma).
  const drag = useDrag('y', () => limits().now, (start, dy) => setHeight(start - dy));
  return (
    <div
      className="kf-area-grip"
      data-testid="kf-area-grip"
      role="separator"
      tabIndex={0}
      aria-label="Altura da janela de keyframes"
      aria-orientation="horizontal"
      title="Arraste para mudar a altura. Clique duas vezes para voltar ao padrão."
      {...drag}
      onDoubleClick={() => areaSizes.set({ keyframes: undefined })}
      onKeyDown={(e) => {
        const { min, max, now } = limits();
        const next = keyStep(e, now, min, max, 'ArrowUp', 'ArrowDown');
        if (next === null) return;
        e.preventDefault();
        e.stopPropagation();
        setHeight(next);
      }}
    />
  );
}

function labelOf(c: Clip): string {
  return 'text' in c && c.text ? c.text.slice(0, 40) : c.kind === 'video' ? 'Vídeo' : c.kind;
}

const graphIcon = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 3v18h18" />
    <path d="M6 16c3 0 4-9 7-9s3 5 6 5" />
  </svg>
);

/** A lista: a régua do tempo e uma linha por propriedade. Pinça (ou Ctrl+roda) dá zoom; a roda de lado anda. */
function KeyList({
  clip: c,
  rows,
  win,
  setWin,
  time,
  drag,
  setDrag,
}: {
  clip: Clip;
  rows: [string, AnimProp][];
  win: Win;
  setWin: (w: Win) => void;
  time: number;
  drag: Drag | null;
  setDrag: (d: Drag | null) => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const [trackW, setTrackW] = useState(0);
  const scrub = useRef(false);
  useLayoutEffect(() => {
    const el = ruler.current;
    if (!el) return;
    const measure = () => setTrackW(el.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const span = Math.max(0.01, c.duration);
  const width = win.t1 - win.t0;
  const timeAt = (clientX: number) => {
    const r = ruler.current?.getBoundingClientRect();
    return r?.width ? win.t0 + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * width : win.t0;
  };
  usePinchZoom(body, (f, clientX) => setWin(zoomWin(win, span, f, timeAt(clientX))));
  useWheelPan(body, (dx) => trackW && setWin(panWin(win, span, (dx / trackW) * width)), 'sideways');
  const pct = (t: number) => `${((t - win.t0) / width) * 100}%`;
  const needle = time - c.start;
  const tt = timeTicks(win, trackW || 600, 70);
  const seek = (clientX: number) => playback.seek(c.start + timeAt(clientX));
  return (
    <div className="kf-area-rows" ref={body} data-testid="kf-area-rows">
      <div className="kf-list-top">
        <div className="kf-area-row kf-ruler-row">
          <span />
          <div
            className="key-track kf-ruler"
            ref={ruler}
            data-testid="kf-area-ruler"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              scrub.current = true;
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              seek(e.clientX);
            }}
            onPointerMove={(e) => scrub.current && seek(e.clientX)}
            onPointerUp={() => (scrub.current = false)}
            onPointerCancel={() => (scrub.current = false)}
          >
            {tt.ticks.map((t) => (
              <i key={t} style={{ left: pct(t) }}>
                {fmtSec(t, tt.step)}
              </i>
            ))}
            {needle >= win.t0 && needle <= win.t1 && <b className="needle" style={{ left: pct(needle) }} />}
          </div>
        </div>
        <ZoomBar win={win} span={span} setWin={setWin} />
      </div>
      {rows.map(([prop, ap]) => (
        <Row key={prop} clip={c} prop={prop} ap={ap} win={win} setWin={setWin} trackW={trackW} time={time} drag={drag} setDrag={setDrag} />
      ))}
    </div>
  );
}

function Row({
  clip: c,
  prop,
  ap,
  win,
  setWin,
  trackW,
  time,
  drag,
  setDrag,
}: {
  clip: Clip;
  prop: string;
  ap: AnimProp;
  win: Win;
  setWin: (w: Win) => void;
  trackW: number;
  time: number;
  drag: Drag | null;
  setDrag: (d: Drag | null) => void;
}) {
  const s = useSession();
  const span = Math.max(0.01, c.duration);
  const width = win.t1 - win.t0;
  const pct = (t: number) => `${((t - win.t0) / width) * 100}%`;
  const needle = time - c.start;
  const def = propDef(prop);
  const label = def?.label ?? prop;
  const kfs = ap.keyframes;
  // A curva de leve atrás dos pontos: o formato do movimento, da linha de baixo (menor valor) à de cima (maior).
  const mini = useMemo(() => {
    // A forma da máscara por pontos não é um número: a linha fica reta.
    if (def?.shape || def?.rgb) return '0,50 1000,50';
    const n = 160;
    const pts: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const t = win.t0 + (i / n) * (win.t1 - win.t0);
      pts.push([i / n, evalProp(ap, t, def?.default ?? 0)]);
    }
    const vals = pts.map(([, v]) => v);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const flat = hi - lo < 1e-9;
    return pts.map(([x, v]) => `${(x * 1000).toFixed(1)},${(flat ? 50 : 88 - ((v - lo) / (hi - lo)) * 76).toFixed(1)}`).join(' ');
  }, [ap, def, win.t0, win.t1]);
  // Uma cor não tem curva: no lugar dela, a faixa mostra as cores passando.
  const colors = useMemo(() => {
    if (!def?.rgb) return undefined;
    const n = 24;
    return `linear-gradient(90deg, ${Array.from({ length: n + 1 }, (_, i) => numToColor(evalProp(ap, win.t0 + (i / n) * (win.t1 - win.t0), def.default))).join(', ')})`;
  }, [ap, def, win.t0, win.t1]);
  const commit = (d: Drag) => {
    const k = c.props[d.prop]?.keyframes.find((x) => x.id === d.keyframeId);
    if (!k) return;
    const t = Math.round(Math.min(span, Math.max(0, d.t0 + d.dt)) * 1000) / 1000;
    if (Math.abs(t - k.t) < 1e-6) return;
    run([{ op: 'setKeyframe', clipId: c.id, prop: d.prop, keyframeId: k.id, t, v: k.v }], 'Mover ponto');
    playback.seek(c.start + t);
  };
  const selId = s.selection.keyframe?.clipId === c.id && s.selection.keyframe.prop === prop ? s.selection.keyframe.keyframeId : undefined;
  const select = (k: Keyframe) => {
    session.setSelection({ clipIds: [c.id], keyframe: { clipId: c.id, prop, keyframeId: k.id } });
    playback.seek(c.start + k.t);
  };
  // Com o arrasto, o ponto aparece no lugar novo; os que estão fora do zoom não aparecem (o arrastado sempre aparece).
  const draggingId = drag && drag.prop === prop ? drag.keyframeId : undefined;
  const at = (k: Keyframe) => (k.id === draggingId && drag ? Math.min(span, Math.max(0, k.t + drag.dt)) : k.t);
  const visible = kfs.map((k) => ({ id: k.id, t: at(k), k })).filter((x) => x.id === draggingId || (x.t >= win.t0 - 1e-9 && x.t <= win.t1 + 1e-9));
  const px = trackW || 600;
  // O ponto sendo arrastado nunca entra num amontoado (o botão dele não pode sumir no meio do arrasto).
  const stacks = clusterByPx(
    visible.filter((x) => x.id !== draggingId),
    (t) => ((t - win.t0) / width) * px,
    STACK_GAP,
  ).filter((cl) => cl.keys.length > 1);
  const stacked = new Set(stacks.flatMap((cl) => cl.keys.map((x) => x.id)));
  const singles = visible.filter((x) => !stacked.has(x.id));
  // Clique num amontoado: aproxima até separar; no mesmo instante (não separa), cada clique escolhe o seguinte.
  const onStack = (keys: Keyframe[]) => {
    const ordered = sortedKeyframes(keys);
    const times = ordered.map((k) => k.t);
    const next = spreadWin(times, span);
    const same = Math.max(...times) - Math.min(...times) < 1e-4 || (Math.abs(next.t0 - win.t0) < 1e-6 && Math.abs(next.t1 - win.t1) < 1e-6);
    if (!same) return setWin(next);
    const i = ordered.findIndex((k) => k.id === selId);
    select(ordered[(i + 1) % ordered.length]);
  };
  return (
    <div className="kf-area-row">
      {def?.shape || def?.rgb ? (
        <span className="kf-prop" title={def.rgb ? `${label}: cada ponto guarda uma cor (clique num ponto para trocar)` : `${label}: cada ponto guarda a forma inteira (mexa nos pontos na prévia)`} data-testid={`kf-area-prop-${prop}`}>
          <span className="kf-prop-name">{label}</span>
        </span>
      ) : (
        <button className="kf-prop" title={`Ver a curva de ${label}`} data-testid={`kf-area-prop-${prop}`} onClick={() => openGraph(c, prop)}>
          <span className="kf-prop-name">{label}</span>
          {graphIcon}
        </button>
      )}
      <div
        className="key-track"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const r = e.currentTarget.getBoundingClientRect();
          playback.seek(c.start + win.t0 + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * width);
        }}
      >
        {colors ? (
          <i className="kf-colors" style={{ background: colors }} aria-hidden />
        ) : (
          <svg className="kf-mini" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
            <polyline points={mini} />
          </svg>
        )}
        {singles.map(({ id, t, k }) => (
          <button
            key={id}
            className={`key big ${selId === id ? 'sel' : ''}`}
            style={{ left: pct(t) }}
            title={def?.shape ? `${fmtNum(k.t, 3)} s · forma com ${k.pts?.length ?? 0} pontos` : `${fmtNum(k.t, 3)} s · ${def?.rgb ? numToColor(k.v) : Math.round(k.v * 100) / 100}`}
            data-testid="kf-area-key"
            data-id={id}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              select(k);
              const track = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
              setDrag({ prop, keyframeId: id, t0: k.t, sx: e.clientX, w: track.width, dt: 0, moved: false });
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!drag || drag.keyframeId !== id) return;
              const dt = ((e.clientX - drag.sx) / drag.w) * width;
              setDrag({ ...drag, dt, moved: drag.moved || Math.abs(e.clientX - drag.sx) > 2 });
            }}
            onPointerUp={() => {
              if (drag?.moved) commit(drag);
              setDrag(null);
            }}
            onPointerCancel={() => setDrag(null)}
          />
        ))}
        {stacks.map((cl) => {
          const keys = cl.keys.map((x) => x.k);
          const times = keys.map((k) => k.t);
          const sameTime = Math.max(...times) - Math.min(...times) < 1e-4;
          return (
            <button
              key={keys.map((k) => k.id).join('|')}
              className={`key big stack ${keys.some((k) => k.id === selId) ? 'sel' : ''}`}
              style={{ left: `${(cl.x / px) * 100}%` }}
              title={sameTime ? `${keys.length} pontos no mesmo tempo: cada clique escolhe o próximo` : `${keys.length} pontos juntos: clique para aproximar`}
              data-testid="kf-area-stack"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onStack(keys)}
            >
              <span className="kf-count">{keys.length}</span>
            </button>
          );
        })}
        {needle >= win.t0 && needle <= win.t1 && <b className="needle" style={{ left: pct(needle) }} />}
      </div>
    </div>
  );
}

/**
 * O ponto escolhido: tempo, valor, curva e a lixeira (os mesmos campos do painel, maiores), e ◀ ▶ para o ponto
 * anterior ou o seguinte da mesma propriedade. No gráfico (`only`), só os pontos daquela propriedade.
 */
function SelectedPoint({ clip: c, only, reveal }: { clip: Clip; only: string | null; reveal: (t: number) => void }) {
  const s = useSession();
  // Mexer no valor muda a animação inteira (o caminho todo anda), não só este ponto.
  const [all, setAll] = useState(false);
  const sel = s.selection.keyframe;
  const ok = sel && sel.clipId === c.id && (!only || sel.prop === only);
  const list = ok ? sortedKeyframes(c.props[sel.prop]?.keyframes ?? []) : [];
  const i = ok ? list.findIndex((x) => x.id === sel.keyframeId) : -1;
  const k = i >= 0 ? list[i] : undefined;
  if (!sel || !k) return <p className="hint kf-area-none">Clique num ponto para editar tempo, valor e curva.</p>;
  const d = propDef(sel.prop);
  const upd = (patch: Partial<{ t: number; v: number }>, label = 'Editar ponto') =>
    run([{ op: 'setKeyframe', clipId: c.id, prop: sel.prop, keyframeId: k.id, t: patch.t ?? k.t, v: patch.v ?? k.v }], label);
  const go = (j: number) => {
    const n = list[j];
    if (!n) return;
    session.setSelection({ clipIds: [c.id], keyframe: { clipId: c.id, prop: sel.prop, keyframeId: n.id } });
    playback.seek(c.start + n.t);
    reveal(n.t);
  };
  return (
    <div className="kf-area-sel" data-testid="kf-area-selected">
      <span className="kf-step">
        <button className="btn ghost icon small" title="Ponto anterior" aria-label="Ponto anterior" data-testid="kf-area-prev" disabled={i <= 0} onClick={() => go(i - 1)}>
          ◀
        </button>
        <span className="hint" data-testid="kf-area-which">
          {d?.label ?? sel.prop} · {i + 1} de {list.length}
        </span>
        <button className="btn ghost icon small" title="Próximo ponto" aria-label="Próximo ponto" data-testid="kf-area-next" disabled={i >= list.length - 1} onClick={() => go(i + 1)}>
          ▶
        </button>
      </span>
      <label>
        Tempo <NumberField value={k.t} min={0} max={c.duration} step={1 / 30} digits={3} onCommit={(t) => (upd({ t }), playback.seek(c.start + t))} testId="kf-area-time" />
      </label>
      {d?.shape ? (
        <span className="hint" data-testid="kf-area-shape">
          Forma com {k.pts?.length ?? 0} pontos
        </span>
      ) : d?.rgb ? (
        <label data-testid="kf-area-color">
          Cor <ColorField value={numToColor(k.v)} onCommit={(v) => upd({ v: colorToNum(v) ?? k.v })} />
        </label>
      ) : (
        <label>
          Valor <NumberField value={k.v} min={d?.min} max={d?.max} step={d?.step ?? 0.1} onCommit={(v) => (all ? run([{ op: 'offsetProperty', clipId: c.id, prop: sel.prop, by: v - k.v }], 'Mover toda a animação') : upd({ v }))} testId="kf-area-value" />
        </label>
      )}
      {!d?.shape && !d?.rgb && list.length > 1 && (
        <button className={`btn small ${all ? 'on' : ''}`} title="Ligado: mudar o valor soma a diferença a todos os pontos desta propriedade. O movimento fica igual, em outro lugar." onClick={() => setAll(!all)} data-testid="kf-area-all">
          Todos juntos
        </button>
      )}
      <SegmentCurvePicker clip={c} prop={sel.prop} keyframeId={k.id} up />
      <button
        className="btn ghost icon"
        title="Remover este ponto (Delete)"
        data-testid="kf-area-delete"
        onClick={() => run([{ op: 'removeKeyframe', clipId: c.id, prop: sel.prop, keyframeId: k.id }], 'Remover ponto') && session.setSelection({ clipIds: [c.id] })}
      >
        {Icon.trash}
      </button>
    </div>
  );
}

/** Copiar e colar os pontos de uma propriedade como texto (segundos e valor): de uma planilha, de um CSV ou de outra camada. */
function KeysClipboard({ clip: c, prop }: { clip: Clip; prop: string }) {
  const keys = c.props[prop]?.keyframes ?? [];
  const copy = async () => {
    await navigator.clipboard.writeText(keysText(keys));
    showToast(`${keys.length} pontos copiados (segundos e valor).`);
  };
  const paste = async () => {
    const text = await (window.diretor?.readClipboardText() ?? navigator.clipboard.readText()).catch(() => '');
    const list = parseKeys(text);
    if (!list) return showToast('Copie antes uma lista de pontos: em cada linha, os segundos e o valor.');
    const rgb = !!propDef(prop)?.rgb;
    if (list.some(([, v]) => isColorNum(v) !== rgb)) return showToast(rgb ? 'Aqui o valor é uma cor, como #ff0000.' : 'Os pontos copiados são de cor: cole numa propriedade de cor.');
    const inside = list.filter(([t]) => t >= 0 && t <= c.duration + 1e-3).map(([t, v]): [number, number] => [Math.min(t, c.duration), v]);
    if (!inside.length) return showToast(`Nenhum ponto cai dentro do clipe (0 a ${c.duration.toFixed(2)} s).`);
    if (run([{ op: 'setKeyframes', clipId: c.id, prop, keys: inside }], 'Colar pontos'))
      showToast(inside.length < list.length ? `${inside.length} pontos colados. Fora do clipe: ${list.length - inside.length}.` : `${inside.length} pontos colados.`);
  };
  return (
    <>
      <button className="btn small ghost" onClick={() => void copy()} disabled={!keys.length} title="Copia os pontos desta propriedade (dá para colar em outra camada ou numa planilha)" data-testid="kf-copy-keys">
        Copiar pontos
      </button>
      <button className="btn small ghost" onClick={() => void paste()} title="Troca os pontos desta propriedade pelos copiados: uma linha por ponto, com os segundos e o valor" data-testid="kf-paste-keys">
        Colar pontos
      </button>
    </>
  );
}
