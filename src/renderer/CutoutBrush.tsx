// Pincel do recorte automático: a pessoa pinta na prévia onde a IA errou ("É pessoa" ou "É fundo") num quadro, e o
// traço segue o movimento sozinho até a cena mudar (src/core/cutoutPaint.ts). Cada traço fica na lista: dá para mudar
// tamanho, borda e trecho, ou apagar.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type PaintStroke, paintArea, paintAt, paintOn } from '../core/cutoutPaint';
import { settled } from '../core/attach';
import { videoPlace } from '../core/glue';
import { type Clip, type Project, type VideoClip, findClip } from '../core/model';
import { toSource, toTimeline } from '../core/speed';
import { keyView } from './keyView';
import { Slider } from './ShinePanel';
import { type SolveJob, solving, useSolving } from './solving';
import { type CutoutBrush, cutoutBrush, playback, session, useCutoutBrush } from './store';
import { clock } from './TrackingPanel';
import { run, showToast } from './ui';

const NAME: Record<PaintStroke['mode'], string> = { person: 'É pessoa', back: 'É fundo' };
const WHEN: Record<CutoutBrush['when'], string> = { scene: 'A cena toda', near: 'Perto daqui (±0,25 s)', frame: 'Só este quadro' };
/** Como o pincel estava da última vez. */
let last: Pick<CutoutBrush, 'size' | 'soft' | 'when'> = { size: 40, soft: 30, when: 'scene' };
/** O caminho que cada traço está esperando, e o último caminho pedido (o traço do lado usa o mesmo). */
const waiting = new Map<string, string>();
let area: { clipId: string; src: number; when: CutoutBrush['when']; box: [number, number, number, number]; job: SolveJob } | null = null;

/** O traço pintado (px do projeto) entra na hora; o caminho dele chega depois, no mesmo passo do desfazer. */
export function addStroke(clipId: string, b: Pick<CutoutBrush, 'mode' | 'size' | 'soft' | 'when'>, points: [number, number][], t: number): void {
  const p = session.view;
  const c = findClip(p, clipId);
  if (c?.kind !== 'video') return;
  const frame = 1 / p.settings.fps;
  const half = b.when === 'frame' ? frame * 0.45 : 0.25;
  const span = b.when === 'scene' ? null : { from: t - half, to: t + half };
  if (!run([{ op: 'paintCutout', clipId, mode: b.mode, points, time: t, size: b.size, soft: b.soft, ...span }])) return;
  const step = session.past.at(-1)?.id;
  const stroke = (findClip(session.view, clipId) as VideoClip | undefined)?.cutoutPaint?.at(-1);
  if (b.when === 'frame' || !stroke || !step) return;
  follow(c, stroke.id, points, b.size, t, b.when, step);
}

function follow(c: VideoClip, id: string, points: [number, number][], size: number, t: number, when: CutoutBrush['when'], step: string): void {
  const p = settled(session.view, c, t).p;
  const src = toSource(c, t);
  const inBox = (q: [number, number, number, number]) => points.every(([x, y]) => x >= q[0] && x <= q[2] && y >= q[1] && y <= q[3]);
  let job = area && area.clipId === c.id && Math.abs(area.src - src) < 1e-3 && area.when === when && area.job.state !== 'error' && area.job.state !== 'cancelled' && inBox(area.box) ? area.job : null;
  if (!job) {
    const a = paintArea(p, c, points, size, t);
    if (!a) return;
    const j = solving.start(p, c.id, t, a, 'surface', when === 'near' ? { start: t - 0.3, end: t + 0.3 } : { start: c.start, end: c.start + c.duration });
    if ('error' in j) return showToast(j.error, true);
    job = j;
    area = { clipId: c.id, src, when, box: [a[0][0], a[0][1], a[2][0], a[2][1]], job };
  }
  waiting.set(id, job.id);
  void job.finished.then((j) => {
    if (waiting.get(id) !== j.id) return;
    waiting.delete(id);
    if (j.state !== 'done') return;
    const now = findClip(session.view, c.id);
    if (now?.kind !== 'video' || !now.cutoutPaint?.some((s) => s.id === id)) return;
    const r = session.finishStep(step, [{ op: 'paintCutout', clipId: c.id, id, solveId: j.id }], 'Pincel do recorte');
    if (!r.ok) showToast(r.message, true);
  });
}

export function CutoutBrushBox({ clip: c, time: t }: { clip: VideoClip; time: number }) {
  useSolving();
  const brush = useCutoutBrush();
  const [open, setOpen] = useState<string | null>(null);
  // O conta-gotas dos traços é um só: `picking` diz de qual deles.
  const kv = useSyncExternalStore(keyView.subscribe, keyView.get);
  const pickId = `${c.id}#traco`;
  const [picking, setPicking] = useState<string | null>(null);
  useEffect(() => () => keyView.release(pickId), [pickId]);
  const on = brush?.clipId === c.id ? brush : null;
  const set = (patch: Partial<CutoutBrush>) => {
    const next: CutoutBrush = { clipId: c.id, layerId: session.selection.clipIds[0] ?? c.id, mode: 'person', ...last, ...(on ?? {}), ...patch };
    last = { size: next.size, soft: next.soft, when: next.when };
    // Pinta-se o quadro da agulha: fora do clipe, ela vai para dentro dele.
    if (!on && (t < c.start || t >= c.start + c.duration)) playback.seek(c.start);
    if (playback.get().playing) playback.set({ playing: false });
    cutoutBrush.set(next);
  };
  const strokes = c.cutoutPaint ?? [];
  const choosing = (s: PaintStroke) => kv.picking?.id === pickId && picking === s.id;
  const change = (s: PaintStroke, patch: { mode?: PaintStroke['mode']; size?: number; soft?: number; pick?: PaintStroke['pick'] | null; from?: number | null; to?: number | null; solveId?: null }) => run([{ op: 'paintCutout', clipId: c.id, id: s.id, ...patch }]);
  const wide = videoPlace(session.view, c, Math.min(c.start + c.duration, Math.max(c.start, t)))?.w ?? 1;
  const src = toSource(c, t);
  return (
    <div data-testid="cutout-brush">
      <div className="field">
        <label title="Pinte na prévia onde a IA errou, num quadro só: o traço segue o movimento">Pincel</label>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {(['person', 'back'] as const).map((m) => (
            <button
              key={m}
              className={`btn small ${on?.mode === m ? 'on' : ''}`}
              aria-pressed={on?.mode === m}
              title={m === 'person' ? 'Pinte o que a IA deixou de fora (a manga, a gola, o cabelo)' : 'Pinte o que a IA pegou a mais (o vão da alça, uma sombra)'}
              onClick={() => (on?.mode === m ? cutoutBrush.set(null) : set({ mode: m }))}
              data-testid={`cutout-brush-${m}`}
            >
              {NAME[m]}
            </button>
          ))}
        </div>
      </div>
      {on && (
        <>
          <Slider label="Tamanho" help="Largura do pincel, em px do vídeo final" value={on.size} min={2} max={300} onCommit={(size) => set({ size })} onReset={() => set({ size: 40 })} testId="cutout-brush-size" />
          <Slider label="Borda macia" help="0: traço de borda dura. Mais: a borda do traço some aos poucos" value={on.soft} min={0} max={100} unit="%" onCommit={(soft) => set({ soft })} onReset={() => set({ soft: 30 })} testId="cutout-brush-soft" />
          <div className="field">
            <label title="Em que parte do vídeo o traço vale">Vale</label>
            <select className="input" value={on.when} onChange={(e) => set({ when: e.target.value as CutoutBrush['when'] })} data-testid="cutout-brush-when">
              {(['scene', 'near', 'frame'] as const).map((w) => (
                <option key={w} value={w}>
                  {WHEN[w]}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      {strokes.length > 0 && (
        <div className="edge-list" data-testid="cutout-strokes">
          {strokes.map((s, i) => {
            const job = waiting.has(s.id) ? solving.get(waiting.get(s.id)!) : undefined;
            const a = Math.max(c.start, s.from === undefined ? c.start : toTimeline(c, s.from));
            const b = Math.min(c.start + c.duration, s.to === undefined ? c.start + c.duration : toTimeline(c, s.to));
            const whole = s.from === undefined && s.to === undefined;
            const span = whole ? 'clipe todo' : b - a < 1.5 / session.view.settings.fps ? `só ${clock((a + b) / 2)}` : `${clock(a)} a ${clock(b)}`;
            const live = paintOn(s, src);
            return (
              <div key={s.id} className={`edge-row ${open === s.id ? 'focus' : ''}`} data-testid={`cutout-stroke-${i}`}>
                <button
                  className="btn small ghost what"
                  style={{ textAlign: 'left', opacity: live ? 1 : 0.6 }}
                  title="Abre os ajustes deste traço (e leva a agulha até ele, se estiver fora)"
                  onClick={() => {
                    setOpen(open === s.id ? null : s.id);
                    if (!live) playback.seek(Math.min(b, Math.max(a, toTimeline(c, s.src))));
                  }}
                >
                  {NAME[s.mode]}
                  {s.pick ? ' (cor)' : ''} · {span}
                  {job?.state === 'running' ? ` · seguindo ${Math.round(job.done * 100)}%` : s.path ? ' · segue' : ''}
                </button>
                <button
                  className="btn small danger"
                  title="Apaga este traço"
                  onClick={() => {
                    const id = waiting.get(s.id);
                    waiting.delete(s.id);
                    if (id && ![...waiting.values()].includes(id)) solving.cancel(id);
                    run([{ op: 'paintCutout', clipId: c.id, id: s.id, remove: true }]);
                  }}
                  data-testid={`cutout-stroke-remove-${i}`}
                >
                  ✕
                </button>
                {open === s.id && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <Slider label="Tamanho" help="Largura do traço, em px do vídeo final" value={Math.round(s.size * wide)} min={1} max={300} onCommit={(size) => change(s, { size: Math.max(1, size) })} testId="cutout-stroke-size" />
                    <Slider label="Borda macia" help="Quanto a borda do traço some aos poucos" value={s.soft} min={0} max={100} unit="%" onCommit={(soft) => change(s, { soft })} testId="cutout-stroke-soft" />
                    <div className="field">
                      <label title="Passe um traço largo e escolha a cor: só o que tem essa cor debaixo dele conta">Só uma cor</label>
                      <div className="shine-colors">
                        {s.pick && (
                          <span className="shine-swatch" style={{ background: s.pick.color }} title={s.pick.color}>
                            <button aria-label="Tirar a cor" onClick={() => change(s, { pick: null })} data-testid="cutout-stroke-pick-remove">
                              ×
                            </button>
                          </span>
                        )}
                        <button
                          className={`btn small ${choosing(s) ? 'on' : ''}`}
                          title="Conta-gotas: clique aqui e depois na cor, na prévia. Esc cancela."
                          onClick={() => {
                            if (choosing(s)) return keyView.cancelPick();
                            cutoutBrush.set(null);
                            setPicking(s.id);
                            keyView.startPick(pickId, (hex) => change(s, { pick: { color: hex, tol: s.pick?.tol ?? 25 } }));
                          }}
                          data-testid="cutout-stroke-pick"
                        >
                          {choosing(s) ? 'Clique na prévia…' : s.pick ? 'Trocar' : 'Escolher'}
                        </button>
                      </div>
                    </div>
                    {s.pick && <Slider label="Tolerância" help="Quanto a cor pode mudar e ainda contar." value={s.pick.tol} min={1} max={100} onCommit={(tol) => change(s, { pick: { color: s.pick!.color, tol: Math.round(tol) } })} testId="cutout-stroke-pick-tol" />}
                    <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                      <button className="btn small" title="Troca entre “é pessoa” e “é fundo”" onClick={() => change(s, { mode: s.mode === 'person' ? 'back' : 'person' })} data-testid="cutout-stroke-mode">
                        Virar “{NAME[s.mode === 'person' ? 'back' : 'person'].toLowerCase()}”
                      </button>
                      <button className="btn small" title="O traço passa a valer deste quadro em diante" onClick={() => change(s, { from: t })} data-testid="cutout-stroke-from">
                        Começa aqui
                      </button>
                      <button className="btn small" title="O traço vale só até este quadro" onClick={() => change(s, { to: t })} data-testid="cutout-stroke-to">
                        Termina aqui
                      </button>
                      {s.path && (
                        <button className="btn small" title="O traço fica no lugar em que foi pintado" onClick={() => change(s, { solveId: null })} data-testid="cutout-stroke-still">
                          Parar de seguir
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Na prévia: o pincel, o traço de agora e os que valem neste quadro (verde: pessoa; vermelho: fundo). */
export function CutoutBrushOverlay(props: { project: Project; time: number; k: number; offX: number; offY: number; width: number; height: number }) {
  const brush = useCutoutBrush();
  const svgRef = useRef<SVGSVGElement>(null);
  const [mouse, setMouse] = useState<{ x: number; y: number } | null>(null);
  const [line, setLine] = useState<[number, number][]>([]);
  const now = useRef<[number, number][] | null>(null);
  const on = !!brush;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cutoutBrush.set(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [on]);
  if (!brush) return null;
  const raw = findClip(props.project, brush.clipId) as Clip | undefined;
  if (raw?.kind !== 'video') return null;
  if (props.time < raw.start || props.time >= raw.start + raw.duration) return null;
  const { p, c } = settled(props.project, raw, props.time);
  const place = videoPlace(p, c, props.time);
  if (!place) return null;
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    const sx = r.width / Math.max(1, props.width) || 1;
    const sy = r.height / Math.max(1, props.height) || 1;
    return { x: (e.clientX - r.left) / sx, y: (e.clientY - r.top) / sy };
  };
  const toP = (q: { x: number; y: number }): [number, number] => [(q.x - props.offX) / props.k, (q.y - props.offY) / props.k];
  const toS = ([x, y]: [number, number]) => `${(props.offX + x * props.k).toFixed(1)},${(props.offY + y * props.k).toFixed(1)}`;
  const { width: W, height: H } = p.settings;
  // Larguras do vídeo, a partir do meio, para px do projeto.
  const out = ([x, y]: [number, number]): [number, number] => [W / 2 + place.x + (place.cos * x - place.sin * y) * place.w, H / 2 + place.y + (place.sin * x + place.cos * y) * place.w];
  const poly = (pts: [number, number][]) => (pts.length === 1 ? [pts[0], [pts[0][0] + 0.01, pts[0][1]] as [number, number]] : pts).map(toS).join(' ');
  const src = toSource(c, props.time);
  const end = () => {
    const pts = now.current;
    now.current = null;
    setLine([]);
    if (pts?.length) addStroke(brush.clipId, brush, pts, props.time);
  };
  return (
    <svg
      ref={svgRef}
      className="scene-pick cutout-brush"
      width={props.width}
      height={props.height}
      data-testid="cutout-brush-overlay"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.target as Element).setPointerCapture?.(e.pointerId);
        now.current = [toP(local(e))];
        setLine(now.current);
      }}
      onPointerMove={(e) => {
        const q = local(e);
        setMouse(q);
        if (!now.current) return;
        now.current = [...now.current, toP(q)];
        setLine(now.current);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={() => setMouse(null)}
    >
      <rect className="scene-pick-catcher clear" x={0} y={0} width={props.width} height={props.height} />
      {(c.cutoutPaint ?? [])
        .filter((s) => paintOn(s, src))
        .map((s) => {
          const { pts, k } = paintAt(s, src);
          return <polyline key={s.id} className={`cutout-stroke ${s.mode}`} points={poly(pts.map(out))} strokeWidth={Math.max(1, s.size * k * place.w * props.k)} />;
        })}
      {line.length > 0 && <polyline className={`cutout-stroke now ${brush.mode}`} points={poly(line)} strokeWidth={Math.max(1, brush.size * props.k)} data-testid="cutout-brush-line" />}
      {mouse && <circle className={`cutout-cursor ${brush.mode}`} cx={mouse.x} cy={mouse.y} r={Math.max(1, (brush.size * props.k) / 2)} />}
    </svg>
  );
}
