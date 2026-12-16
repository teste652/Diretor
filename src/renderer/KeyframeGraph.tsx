// O gráfico de uma propriedade na área de keyframes (clicar no nome dela, como "Posição X"): o valor no tempo, com a
// curva de verdade entre os pontos (a mesma que a prévia usa). Arrastar um ponto para cima ou para baixo muda o
// valor; para os lados, o tempo (a direção que andar primeiro trava; com Ctrl, as duas). Clicar na linha escolhe o
// trecho (a Curva embaixo edita ele) e mostra as alças; clique duplo cria um ponto ali sem mudar o movimento. Pinça,
// Ctrl+roda ou − e + dão zoom; a roda anda para os lados. A setinha (ou Esc) volta para a lista.

import { type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef, useState, useEffect } from 'react';
import { CURVE_POINTS, evalProp, handlesOf, keyframeSegment, propDef, sortedKeyframes } from '../core/properties';
import { CURVE_Y_MAX, CURVE_Y_MIN, type AnimProp, type Clip, type Curve, type Keyframe, newId } from '../core/model';
import { usePinchZoom } from './pinchZoom';
import { playback, session, useSession } from './store';
import { run } from './ui';
import { type Win, clampWin, fmtNum, fmtSec, fmtVal, isZoomed, panWin, snapValue, timeTicks, valueRange, valueTicks, zoomWin } from './keyframeView';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Roda sem Ctrl: anda para os lados. `any` (no gráfico) usa a roda comum também; na lista, só a roda de lado e Shift+roda. */
export function useWheelPan(ref: RefObject<HTMLElement>, onPan: (dxPx: number) => void, mode: 'any' | 'sideways'): void {
  const cb = useRef(onPan);
  cb.current = onPan;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      let d = 0;
      if (sideways) d = e.deltaX;
      else if (e.shiftKey || mode === 'any') d = e.deltaY;
      if (!d) return;
      e.preventDefault();
      cb.current(d * unit);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref, mode]);
}

/** − e + (aproximam na agulha, ou no meio) e "Tudo" (o clipe inteiro). */
export function ZoomButtons({ win, span, setWin, needle }: { win: Win; span: number; setWin: (w: Win) => void; needle: number }) {
  const anchor = needle >= win.t0 && needle <= win.t1 ? needle : (win.t0 + win.t1) / 2;
  const zoomed = isZoomed(win, span);
  return (
    <span className="kf-zoom" role="group" aria-label="Zoom">
      <button className="btn ghost icon small" title="Afastar (pinça ou Ctrl+roda também)" data-testid="kf-zoom-out" disabled={!zoomed} onClick={() => setWin(zoomWin(win, span, 1 / 1.6, anchor))}>
        −
      </button>
      <button className="btn ghost icon small" title="Aproximar (pinça ou Ctrl+roda também)" data-testid="kf-zoom-in" disabled={win.t1 - win.t0 <= 0.0401} onClick={() => setWin(zoomWin(win, span, 1.6, anchor))}>
        +
      </button>
      <button className="btn ghost small" title="Ver o clipe inteiro" data-testid="kf-zoom-fit" disabled={!zoomed} onClick={() => setWin({ t0: 0, t1: span })}>
        Tudo
      </button>
    </span>
  );
}

/** Com zoom: a barrinha mostra que pedaço do clipe aparece; arrastar anda para os lados. */
export function ZoomBar({ win, span, setWin }: { win: Win; span: number; setWin: (w: Win) => void }) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; w: Win } | null>(null);
  if (!isZoomed(win, span)) return null;
  return (
    <div className="kf-zoombar" ref={bar} data-testid="kf-zoombar" title="Arraste para andar pelo clipe">
      <i
        style={{ left: `${(win.t0 / span) * 100}%`, width: `${((win.t1 - win.t0) / span) * 100}%` }}
        onPointerDown={(e) => {
          e.preventDefault();
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, w: win };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const r = bar.current?.getBoundingClientRect();
          if (!d || !r?.width) return;
          setWin(panWin(d.w, span, ((e.clientX - d.x) / r.width) * span));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      />
    </div>
  );
}

const backIcon = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
);

/** Ponto sendo arrastado: onde estava, onde está agora e a direção travada. */
type PDrag = { id: string; t0: number; v0: number; t: number; v: number; sx: number; sy: number; axis: 't' | 'v' | null; moved: boolean };
/** Alça da curva do trecho escolhido sendo arrastada (o trecho muda ao vivo). */
type HDrag = { which: 0 | 1; id: string; c: Curve };

// Margens do desenho: à esquerda os valores, em cima os tempos.
const G = 64;
const RT = 24;
const PR = 18;
const PB = 16;

export function KeyframeGraph({
  clip: c,
  prop,
  props,
  win,
  setWin,
  time,
  onBack,
  onClose,
  onSwitch,
  extra,
}: {
  clip: Clip;
  prop: string;
  /** As propriedades com pontos (para trocar de gráfico sem voltar). */
  props: string[];
  win: Win;
  setWin: (w: Win) => void;
  /** A agulha (tempo da linha do tempo). */
  time: number;
  onBack: () => void;
  onClose: () => void;
  onSwitch: (prop: string) => void;
  extra?: ReactNode;
}) {
  const s = useSession();
  const holder = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [drag, setDrag] = useState<PDrag | null>(null);
  const [hdrag, setHdrag] = useState<HDrag | null>(null);
  // Durante um arrasto a escala fica parada (senão o gráfico "foge" do mouse).
  const frozen = useRef<{ lo: number; hi: number } | null>(null);
  const scrub = useRef(false);
  useLayoutEffect(() => {
    const el = holder.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize((o) => (Math.abs(o.w - r.width) < 0.5 && Math.abs(o.h - r.height) < 0.5 ? o : { w: r.width, h: r.height }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const def = propDef(prop);
  const ap: AnimProp = c.props[prop] ?? { value: def?.default ?? 0, keyframes: [] };
  const span = Math.max(0.01, c.duration);
  const width = Math.max(1e-6, win.t1 - win.t0);
  const plotW = Math.max(40, size.w - G - PR);
  const plotH = Math.max(40, size.h - RT - PB);
  const X = (t: number) => G + ((t - win.t0) / width) * plotW;
  const tAt = (px: number) => win.t0 + ((px - G) / plotW) * width;
  const sel = s.selection.keyframe;
  const selId = sel && sel.clipId === c.id && sel.prop === prop ? sel.keyframeId : undefined;

  usePinchZoom(holder, (f, clientX) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (r) setWin(zoomWin(win, span, f, clamp(tAt(clientX - r.left), win.t0, win.t1)));
  });
  useWheelPan(holder, (dx) => setWin(panWin(win, span, (dx / plotW) * width)), 'any');

  // Os pontos como aparecem agora (com o arrasto), a curva desenhada e a escala.
  const g = useMemo(() => {
    const shown = sortedKeyframes(
      ap.keyframes.map((k) => (drag?.id === k.id ? { ...k, t: drag.t, v: drag.v } : hdrag?.id === k.id ? { ...k, ease: 'custom' as const, curve: hdrag.c } : k)),
    );
    const live: AnimProp = { ...ap, keyframes: shown };
    const valueAt = (t: number) => evalProp(live, t, def?.default ?? 0);
    const n = Math.max(24, Math.ceil(plotW / 2));
    const samples: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const t = win.t0 + (i / n) * width;
      samples.push([t, valueAt(t)]);
    }
    const seg = selId ? keyframeSegment(shown, selId) : undefined;
    const vals = samples.map(([, v]) => v);
    for (const k of shown) if (k.t >= win.t0 - 1e-9 && k.t <= win.t1 + 1e-9) vals.push(k.v);
    if (seg && seg.from.ease !== 'hold') {
      const h = handlesOf(seg.from);
      vals.push(seg.from.v + h[1] * (seg.to.v - seg.from.v), seg.from.v + h[3] * (seg.to.v - seg.from.v));
    }
    return { shown, valueAt, samples, seg, range: valueRange(vals) };
  }, [ap, drag, hdrag, def, win.t0, win.t1, width, plotW, selId]);
  const range = frozen.current ?? g.range;
  const Y = (v: number) => RT + ((range.hi - v) / (range.hi - range.lo)) * plotH;
  const vAt = (py: number) => range.hi - ((py - RT) / plotH) * (range.hi - range.lo);
  const line = (pts: [number, number][]) => pts.map(([t, v]) => `${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  const inWin = (t: number) => t >= win.t0 - 1e-9 && t <= win.t1 + 1e-9;
  const local = time - c.start;
  const unit = def?.unit ?? '';
  const digits = def?.step && def.step < 1 ? Math.min(3, Math.ceil(-Math.log10(def.step) - 1e-9)) : 1;

  const svgPoint = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const select = (id: string | undefined, at?: number) => {
    session.setSelection({ clipIds: [c.id], ...(id ? { keyframe: { clipId: c.id, prop, keyframeId: id } } : {}) });
    if (at !== undefined) playback.seek(c.start + clamp(at, 0, span));
  };
  const addAt = (t0: number) => {
    const t = Math.round(clamp(t0, 0, span) * 1000) / 1000;
    const v = snapValue(g.valueAt(t), def?.step, def?.min, def?.max);
    const prev = g.shown.filter((k) => k.t <= t).at(-1);
    const ease = prev && prev.ease !== 'custom' ? prev.ease : 'easeInOut';
    const id = newId('kf');
    if (run([{ op: 'setKeyframe', clipId: c.id, prop, t, v, ease, keyframeId: id }], 'Novo ponto')) select(id, t);
  };
  const endDrag = () => {
    frozen.current = null;
    setDrag(null);
    setHdrag(null);
  };

  // A curva, o trecho escolhido e os trechos entre dois pontos (clicar escolhe o trecho: o ponto do começo dele), já
  // em pixels. Só mudam com os pontos, o zoom ou o tamanho: tocando, só a agulha anda.
  const paths = useMemo(() => {
    const segments: { a: Keyframe; points: string }[] = [];
    for (let i = 0; i + 1 < g.shown.length; i++) {
      const a = g.shown[i];
      const b = g.shown[i + 1];
      if (b.t - a.t < 1e-6 || b.t < win.t0 || a.t > win.t1) continue;
      segments.push({ a, points: line(g.samples.filter(([t]) => t >= a.t && t <= b.t)) });
    }
    const sel = g.seg && g.seg.to.t - g.seg.from.t > 1e-6 ? g.samples.filter(([t]) => t >= g.seg!.from.t && t <= g.seg!.to.t) : [];
    return { curve: line(g.samples), sel: sel.length > 1 ? line(sel) : '', segments };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, range.lo, range.hi, plotW, plotH, win.t0, win.t1]);

  // As alças do trecho escolhido (só nas curvas que são Bézier: as prontas da galeria e a própria).
  const handles = (() => {
    const seg = g.seg;
    if (!seg || drag || seg.from.ease === 'hold') return null;
    if (seg.from.ease !== 'custom' && !CURVE_POINTS[seg.from.ease]) return null;
    const { from, to } = seg;
    const dt = to.t - from.t;
    const dv = to.v - from.v;
    if (dt < 1e-6 || Math.abs(dv) < 1e-9) return null;
    const h = hdrag?.id === from.id ? hdrag.c : handlesOf(from);
    const P = (x: number, y: number) => [X(from.t + x * dt), Y(from.v + y * dv)] as const;
    const knob = (which: 0 | 1) => {
      const [hx, hy] = which === 0 ? P(h[0], h[1]) : P(h[2], h[3]);
      const [ax, ay] = which === 0 ? P(0, 0) : P(1, 1);
      return (
        <g key={which}>
          <line className="kfg-arm" x1={ax} y1={ay} x2={hx} y2={hy} />
          <circle
            className={`kfg-handle ${hdrag?.which === which ? 'on' : ''}`}
            cx={hx}
            cy={hy}
            r={6}
            data-testid={which === 0 ? 'kf-graph-handle-start' : 'kf-graph-handle-end'}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              frozen.current = range;
              setHdrag({ which, id: from.id, c: [...h] as Curve });
            }}
            onPointerMove={(e) => {
              if (!hdrag || hdrag.which !== which) return;
              const p = svgPoint(e);
              const nx = Math.round(clamp((tAt(p.x) - from.t) / dt, 0, 1) * 100) / 100;
              const ny = Math.round(clamp((vAt(p.y) - from.v) / dv, CURVE_Y_MIN, CURVE_Y_MAX) * 100) / 100;
              const n = [...hdrag.c] as Curve;
              if (which === 0) (n[0] = nx), (n[1] = ny);
              else (n[2] = nx), (n[3] = ny);
              setHdrag({ ...hdrag, c: n });
            }}
            onPointerUp={() => {
              const orig = ap.keyframes.find((k) => k.id === from.id);
              // Só um clique na alça (sem mexer) não troca a curva pronta pela própria.
              if (orig && hdrag && hdrag.c.some((x, i) => Math.abs(x - handlesOf(orig)[i]) > 1e-9))
                run([{ op: 'setKeyframe', clipId: c.id, prop, keyframeId: orig.id, t: orig.t, v: orig.v, curve: hdrag.c }], 'Curva: personalizada');
              endDrag();
            }}
            onPointerCancel={endDrag}
          />
        </g>
      );
    };
    return (
      <g className="kfg-handles">
        {knob(0)}
        {knob(1)}
      </g>
    );
  })();

  const tt = timeTicks(win, plotW, 70);
  const vt = valueTicks(range.lo, range.hi, Math.max(2, Math.floor(plotH / 48)));
  const ready = size.w > 0 && size.h > 0;
  return (
    <>
      <div className="kf-area-head kf-graph-head">
        <button className="btn ghost icon kf-back" title="Voltar para a lista (Esc)" aria-label="Voltar para a lista" data-testid="kf-graph-back" onClick={onBack}>
          {backIcon}
        </button>
        <strong data-testid="kf-graph-title">{def?.label ?? prop}</strong>
        <span className="hint kf-graph-now" data-testid="kf-graph-now" title="O valor na agulha">
          agora {fmtVal(g.valueAt(clamp(local, 0, span)), unit, digits)}
        </span>
        {props.length > 1 && (
          <span className="kf-graph-props">
            {props.map((p) => (
              <button key={p} className={`chip-btn ${p === prop ? 'on' : ''}`} onClick={() => onSwitch(p)} data-testid={`kf-graph-prop-${p}`}>
                {propDef(p)?.label ?? p}
              </button>
            ))}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {extra}
        <button className="btn ghost icon" title="Fechar" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="kf-graph" ref={holder} data-testid="kf-graph">
        {ready && (
          <svg ref={svgRef} width={size.w} height={size.h}>
            <title>Arraste um ponto para cima ou para baixo (valor) ou para os lados (tempo); com Ctrl, as duas coisas. Clique na linha para escolher o trecho e as alças da curva. Clique duplo cria um ponto.</title>
            <rect
              className="kfg-bg"
              x={G}
              y={RT}
              width={plotW}
              height={plotH}
              data-testid="kf-graph-bg"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                scrub.current = true;
                (e.currentTarget as Element).setPointerCapture(e.pointerId);
                playback.seek(c.start + clamp(tAt(svgPoint(e).x), 0, span));
              }}
              onPointerMove={(e) => scrub.current && playback.seek(c.start + clamp(tAt(svgPoint(e).x), 0, span))}
              onPointerUp={() => (scrub.current = false)}
              onPointerCancel={() => (scrub.current = false)}
              onDoubleClick={(e) => addAt(tAt(svgPoint(e).x))}
            />
            {vt.ticks.map((v) => (
              <g key={`v${v}`} className="kfg-vtick">
                <line x1={G} x2={G + plotW} y1={Y(v)} y2={Y(v)} />
                <text x={G - 8} y={Y(v) + 4} textAnchor="end">
                  {fmtVal(v, unit, 3)}
                </text>
              </g>
            ))}
            {tt.ticks.map((t) => (
              <g key={`t${t}`} className="kfg-ttick">
                <line x1={X(t)} x2={X(t)} y1={RT} y2={RT + plotH} />
                <text x={X(t)} y={RT - 8} textAnchor="middle">
                  {fmtSec(t, tt.step)}
                </text>
              </g>
            ))}
            <polyline className="kfg-curve" points={paths.curve} data-testid="kf-graph-curve" />
            {paths.sel && <polyline className="kfg-curve sel" points={paths.sel} />}
            {paths.segments.map(({ a, points }) => (
              <polyline
                key={`s${a.id}`}
                className="kfg-hit"
                points={points}
                data-testid="kf-graph-seg"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  select(a.id, tAt(svgPoint(e).x));
                }}
                onDoubleClick={(e) => addAt(tAt(svgPoint(e).x))}
              />
            ))}
            {handles}
            {local >= win.t0 && local <= win.t1 && (
              <g className="kfg-needle">
                <line x1={X(local)} x2={X(local)} y1={RT - 4} y2={RT + plotH} />
                <circle cx={X(local)} cy={Y(g.valueAt(local))} r={4} />
              </g>
            )}
            {g.shown
              .filter((k) => inWin(k.t))
              .map((k) => {
                const x = X(k.t);
                const y = Y(k.v);
                return (
                  <g
                    key={k.id}
                    className={`kfg-key ${k.id === selId ? 'sel' : ''}`}
                    transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}
                    data-testid="kf-graph-key"
                    data-id={k.id}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      const orig = ap.keyframes.find((o) => o.id === k.id) ?? k;
                      select(k.id, orig.t);
                      frozen.current = range;
                      (e.currentTarget as Element).setPointerCapture(e.pointerId);
                      setDrag({ id: k.id, t0: orig.t, v0: orig.v, t: orig.t, v: orig.v, sx: e.clientX, sy: e.clientY, axis: null, moved: false });
                    }}
                    onPointerMove={(e) => {
                      if (!drag || drag.id !== k.id) return;
                      const dx = e.clientX - drag.sx;
                      const dy = e.clientY - drag.sy;
                      const far = Math.hypot(dx, dy) > 4;
                      const axis = drag.axis ?? (far ? (Math.abs(dx) >= Math.abs(dy) ? 't' : 'v') : null);
                      const free = e.ctrlKey || e.metaKey;
                      const t = free || axis === 't' ? clamp(drag.t0 + (dx / plotW) * width, 0, span) : drag.t0;
                      const v = free || axis === 'v' ? snapValue(drag.v0 - (dy / plotH) * (range.hi - range.lo), def?.step, def?.min, def?.max) : drag.v0;
                      setDrag({ ...drag, axis, t, v, moved: drag.moved || far });
                    }}
                    onPointerUp={() => {
                      if (drag?.moved) {
                        const t = Math.round(drag.t * 1000) / 1000;
                        if (Math.abs(t - drag.t0) > 1e-6 || Math.abs(drag.v - drag.v0) > 1e-9) {
                          run([{ op: 'setKeyframe', clipId: c.id, prop, keyframeId: drag.id, t, v: drag.v }], 'Mover ponto');
                          playback.seek(c.start + t);
                        }
                      }
                      endDrag();
                    }}
                    onPointerCancel={endDrag}
                  >
                    <title>{`${fmtNum(k.t, 3)} s · ${fmtVal(k.v, unit, digits)}`}</title>
                    <circle className="hit" r={11} />
                    <rect x={-6} y={-6} width={12} height={12} rx={1.5} transform="rotate(45)" />
                  </g>
                );
              })}
            {drag?.moved && (
              <text className="kfg-drag-label" x={clamp(X(drag.t) + 12, G + 4, G + plotW - 120)} y={clamp(Y(drag.v) - 12, RT + 14, RT + plotH - 4)}>
                {`${fmtNum(drag.t, 2)} s · ${fmtVal(drag.v, unit, digits)}`}
              </text>
            )}
            <text className="kfg-tip" x={G + plotW - 6} y={RT + plotH - 8} textAnchor="end">
              Arraste os pontos · clique duplo cria um ponto
            </text>
          </svg>
        )}
      </div>
      <ZoomBar win={clampWin(win, span)} span={span} setWin={setWin} />
    </>
  );
}
