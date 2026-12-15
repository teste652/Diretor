// Tela "Cor" (Shift+4): a cor de cada clipe de vídeo. Antes e Depois do mesmo
// quadro, Básico (temperatura, tom, exposição, contraste, realces, sombras,
// saturação, vibração), rodas (sombras, meios-tons, luzes) e curvas, looks prontos
// e LUTs .cube com intensidade, medidores (forma de onda, vetorscópio com a linha
// da pele, histograma) e a faixa dos clipes com copiar, colar e pôr em todos.
//
// Tudo passa pela camada de operações (setColor/setClipColor): desfazer, rascunho do
// Claude e salvar valem como em qualquer edição. Arrastando um controle, só a prévia
// desta tela muda; a edição grava ao soltar.
import { Component, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { COLOR_BASIC, colorValuesAt, compileCurve, curveAt, CURVE_CHANNELS, type CurveChannel, hasColor, resolveColor, wheelVector, WHEELS, type WheelName } from '../core/color/grade';
import { CubeError, encodeLattice, LUT_SIZE, parseCube, toLattice } from '../core/color/cube';
import { LOOKS } from '../core/color/looks';
import { type ClipColor, type CurvePoint, newId, type Project, type VideoClip } from '../core/model';
import type { ColorCurvesPatch, LookSpec, Op } from '../core/operations';
import { propDef } from '../core/properties';
import { isActiveAt, renderFrame } from '../core/render';
import { colorize, colorPass } from './colorPass';
import { effect } from './effectPass';
import { scene3d } from './scene3dPass';
import { imageGetter } from './images';
import { onPreviewDrawn, previewPool, togglePlay } from './Preview';
import { proxies } from './proxies';
import { drawHistogram, drawVectorscope, drawWaveform, scopeSample } from './scopes';
import { playback, session, usePlayback, useSession } from './store';
import { thumbFor, useThumbs } from './thumbs';
import { Icon, run, showToast } from './ui';
import { toSource } from '../core/speed';

// ---------- o clipe e a mudança ao vivo ----------

/** Uma mudança de cor de um clipe, ao vivo (arrastando) ou para gravar. */
type Change = { set?: Record<string, number>; curves?: ColorCurvesPatch | null; look?: LookSpec | null };

/** O mesmo projeto com a mudança só neste clipe (sem gravar, sem copiar o projeto inteiro). */
function withChange(p: Project, clipId: string, ch: Change | null): Project {
  if (!ch) return p;
  return {
    ...p,
    clips: p.clips.map((c) => {
      if (c.id !== clipId || c.kind !== 'video') return c;
      const props = { ...c.props };
      for (const [k, v] of Object.entries(ch.set ?? {})) props[k] = { value: v, keyframes: [] };
      let color: ClipColor | undefined = c.color ? { ...c.color } : undefined;
      if (ch.curves !== undefined) {
        const cur = { ...(color?.curves ?? {}) };
        if (ch.curves === null) for (const k of Object.keys(cur)) delete cur[k as CurveChannel];
        else for (const [k, v] of Object.entries(ch.curves)) v ? (cur[k as CurveChannel] = v) : delete cur[k as CurveChannel];
        color = { ...(color ?? {}), curves: cur };
      }
      if (ch.look !== undefined) {
        color = { ...(color ?? {}) };
        if (ch.look) color.look = { id: ch.look.id, amount: ch.look.amount ?? 100 };
        else delete color.look;
      }
      return { ...c, props, color };
    }),
  };
}

/** As operações que gravam a mudança: valores fixos numa setClipColor; um controle animado ganha um ponto no instante da agulha. */
function changeOps(c: VideoClip, ch: Change, t: number): Op[] {
  const ops: Op[] = [];
  const fixed: Record<string, number> = {};
  const local = Math.min(Math.max(t - c.start, 0), c.duration);
  for (const [k, v] of Object.entries(ch.set ?? {})) {
    if (c.props[k]?.keyframes.length) ops.push({ op: 'setKeyframe', clipId: c.id, prop: k, t: local, v });
    else fixed[k] = v;
  }
  const prim: Op = { op: 'setClipColor', clipId: c.id };
  if (Object.keys(fixed).length) prim.set = fixed;
  if (ch.curves !== undefined) prim.curves = ch.curves;
  if (ch.look !== undefined) prim.look = ch.look;
  if (prim.set || prim.curves !== undefined || prim.look !== undefined) ops.unshift(prim);
  return ops;
}

/** O vídeo que a tela Cor ajusta: o selecionado; senão, o que está sob a agulha; senão, o primeiro. */
function targetClip(p: Project, selected: string[], t: number): VideoClip | null {
  const videos = p.clips.filter((c): c is VideoClip => c.kind === 'video').sort((a, b) => a.start - b.start);
  const sel = videos.find((c) => selected.includes(c.id));
  return sel ?? videos.find((c) => isActiveAt(c, t)) ?? videos[0] ?? null;
}

// ---------- copiar e colar ----------

type Copied = { set: Record<string, number>; color?: ClipColor; from: string };
let copied: Copied | null = null;
const copyListeners = new Set<() => void>();
const setCopied = (c: Copied | null) => {
  copied = c;
  for (const fn of copyListeners) fn();
};
const useCopied = () =>
  useSyncExternalStore(
    (fn) => (copyListeners.add(fn), () => copyListeners.delete(fn)),
    () => copied,
  );

/** A cor do clipe como uma setColor completa (os valores do instante da agulha, as curvas e o look). */
function colorSpec(c: VideoClip, t: number): { set: Record<string, number>; curves: ColorCurvesPatch | null; look: LookSpec | null } {
  const v = colorValuesAt(c, Math.min(Math.max(t, c.start), c.start + c.duration));
  const set = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== 0));
  return { set, curves: c.color?.curves ? { ...c.color.curves } : null, look: c.color?.look ? { ...c.color.look } : null };
}

// ---------- a tela ----------

/** Um erro na tela Cor não derruba o editor: a tela mostra o aviso e o resto continua. */
class ColorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  componentDidCatch(e: unknown) {
    console.error('Tela Cor:', e);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="color-page" data-testid="color-page">
        <section className="panel color-empty">
          <div className="empty">
            A tela Cor encontrou um problema: {this.state.error}
            <br />
            <button className="btn" style={{ marginTop: 12 }} onClick={() => this.setState({ error: null })}>
              Tentar de novo
            </button>
          </div>
        </section>
      </div>
    );
  }
}

export function ColorPage() {
  return (
    <ColorBoundary>
      <ColorPageInner />
    </ColorBoundary>
  );
}

function ColorPageInner() {
  const s = useSession();
  const pb = usePlayback();
  const view = s.view;
  const clip = targetClip(view, s.selection.clipIds, pb.time);
  const [live, setLive] = useState<Change | null>(null);
  // Outro clipe ou outra versão do projeto: o que estava ao vivo já foi gravado (ou descartado).
  useEffect(() => setLive(null), [clip?.id, s.version]);

  // Sem nada selecionado, a tela trabalha no vídeo sob a agulha (e mostra isso na faixa).
  useEffect(() => {
    if (clip && !s.selection.clipIds.length) session.setSelection({ clipIds: [clip.id] });
  }, [clip?.id]);

  const commit = (ch: Change, label: string) => {
    setLive(null);
    if (!clip) return;
    const ops = changeOps(clip, ch, playback.get().time);
    if (ops.length) run(ops, label);
  };

  if (!clip)
    return (
      <div className="color-page" data-testid="color-page">
        <section className="panel color-empty">
          <div className="empty">Adicione um vídeo em “Mídia e Baixar” para ajustar a cor.</div>
        </section>
      </div>
    );

  const shown = withChange(view, clip.id, live);
  const shownClip = shown.clips.find((c) => c.id === clip.id) as VideoClip;
  return (
    <div className="color-page" data-testid="color-page">
      <LooksPanel project={shown} clip={shownClip} onLive={(l) => setLive({ look: l })} onCommit={(l, label) => commit({ look: l }, label)} />
      <CompareView project={shown} clip={shownClip} time={pb.time} playing={pb.playing} />
      <section className="panel color-controls">
        <BasicPanel clip={shownClip} time={pb.time} onLive={(set) => setLive({ set })} onCommit={(set, label) => commit({ set }, label)} />
        <WheelsOrCurves clip={shownClip} time={pb.time} onLive={setLive} onCommit={commit} />
      </section>
      <ClipStrip project={shown} clip={shownClip} />
    </div>
  );
}

// ---------- Antes e Depois, medidores ----------

function useFit(ref: React.RefObject<HTMLElement>, aspect: number, reserve = 0): { w: number; h: number } {
  const [box, setBox] = useState({ w: 200, h: 120 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const k = Math.min(r.width / aspect, r.height - reserve);
      setBox({ w: Math.max(1, Math.floor(k * aspect)), h: Math.max(1, Math.floor(k)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [aspect, reserve]);
  return box;
}

/** Desenha o quadro do instante `t` num canvas do tamanho (CSS) `box`, com ou sem a cor. */
function drawProject(cv: HTMLCanvasElement, p: Project, t: number, box: { w: number; h: number }, withColor: boolean): boolean {
  const pool = previewPool.current;
  if (!pool) return false;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const k = Math.min(1, (box.w * dpr) / p.settings.width);
  const w = Math.max(1, Math.round(p.settings.width * k));
  const h = Math.max(1, Math.round(p.settings.height * k));
  if (cv.width !== w || cv.height !== h) {
    cv.width = w;
    cv.height = h;
  }
  renderFrame(cv.getContext('2d')!, p, t, { getVideoFrame: (c) => pool.frame(c), getImage: imageGetter(p), scene3d, effect, scale: k, ...(withColor ? { colorize } : {}) });
  return true;
}

function CompareView({ project, clip, time, playing }: { project: Project; clip: VideoClip; time: number; playing: boolean }) {
  const s = useSession();
  const { width: W, height: H } = project.settings;
  const holder = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLCanvasElement>(null);
  const after = useRef<HTMLCanvasElement>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  const vec = useRef<HTMLCanvasElement>(null);
  const hist = useRef<HTMLCanvasElement>(null);
  // A legenda (Antes, Depois) fica embaixo de cada imagem: a altura dela sai da conta.
  const box = useFit(holder, (W * 2 + 24) / H, 30);
  const one = { w: Math.floor((box.w - 24) / 2), h: box.h };
  /** Com um rascunho do Claude aberto, o Antes é o projeto sem o rascunho; sem rascunho, o vídeo sem cor. */
  const draft = !!s.activeStep;
  const t = isActiveAt(clip, time) ? time : clip.start + Math.min(clip.duration / 2, 1);
  const [tick, setTick] = useState(0);
  useEffect(() => onPreviewDrawn(() => setTick((n) => n + 1)), []);
  // A agulha fora do clipe: leva para dentro dele (a prévia escondida posiciona o vídeo e avisa quando desenhou).
  useEffect(() => {
    if (!isActiveAt(clip, playback.get().time)) playback.seek(t);
  }, [clip.id]);
  // Tocando, a cor se julga em movimento: o clipe escolhido toca em loop (passou do fim, volta ao começo dele).
  useEffect(() => {
    if (!playing) return;
    const end = clip.start + clip.duration - 1 / project.settings.fps;
    if (time < clip.start - 1e-3 || time >= end) playback.seek(clip.start);
  }, [playing, time, clip.id]);
  const scopeTick = useRef(0);

  useEffect(() => {
    const a = after.current;
    const b = before.current;
    if (!a || !b) return;
    const ok = drawProject(a, project, t, one, true) && drawProject(b, draft ? session.project : project, t, one, !!draft);
    if (!ok) return;
    // Tocando, os medidores andam a uns 10 quadros por segundo (o Antes e o Depois, em todos os quadros).
    if (playing && scopeTick.current++ % 6) return;
    const img = scopeSample(a, a.width, a.height);
    if (!img) return;
    if (wave.current) drawWaveform(wave.current, img);
    if (vec.current) drawVectorscope(vec.current, img);
    if (hist.current) drawHistogram(hist.current, img);
  });
  void tick;

  return (
    <section className="panel color-view">
      <div className="color-compare" ref={holder}>
        <figure>
          <canvas ref={before} style={{ width: one.w, height: one.h }} data-testid="color-before" />
          <figcaption title={draft ? 'O projeto sem o rascunho do Claude' : 'O vídeo sem a correção de cor'}>
            Antes <span className="hint">{draft ? 'sem o rascunho' : 'sem cor'}</span>
          </figcaption>
        </figure>
        <figure>
          <canvas ref={after} style={{ width: one.w, height: one.h }} data-testid="color-after" />
          <figcaption>
            Depois {draft && <span className="badge">rascunho</span>}
            <button className="btn ghost icon color-play" title={playing ? 'Pausar (Espaço)' : 'Tocar este clipe em loop (Espaço)'} onClick={(e) => (togglePlay(), e.currentTarget.blur())} data-testid="color-play">
              {playing ? Icon.pause : Icon.play}
            </button>
          </figcaption>
        </figure>
      </div>
      <div className="color-scopes">
        <h3>Medidores</h3>
        <div className="scope">
          <span>Forma de onda</span>
          <canvas ref={wave} data-testid="scope-wave" />
        </div>
        <div className="scope">
          <span>Vetorscópio</span>
          <canvas ref={vec} className="square" data-testid="scope-vector" />
        </div>
        <div className="scope">
          <span>Histograma</span>
          <canvas ref={hist} data-testid="scope-hist" />
        </div>
      </div>
    </section>
  );
}

// ---------- controles ----------

const fmtNum = (v: number, digits = 0) => {
  const r = digits ? v.toFixed(digits).replace('.', ',') : String(Math.round(v));
  return v > 0 ? `+${r}` : v < 0 ? r.replace('-', '−') : digits ? '0' : '0';
};

const BASIC_LABEL: Record<string, string> = {
  temperature: 'Temperatura',
  tint: 'Tom',
  exposure: 'Exposição',
  contrast: 'Contraste',
  highlights: 'Realces',
  shadows: 'Sombras',
  saturation: 'Saturação',
  vibrance: 'Vibração',
};
const BASIC_HINT: Record<string, string> = {
  temperature: 'Mais quente (laranja) ou mais frio (azul).',
  tint: 'Puxa para o magenta (+) ou para o verde (−).',
  exposure: 'Luz da imagem inteira, em pontos (EV).',
  contrast: 'Escuro mais escuro e claro mais claro (+), ou mais lavado (−).',
  highlights: 'As partes claras: − recupera céu e janela estourados.',
  shadows: 'As partes escuras: + clareia rosto na sombra.',
  saturation: 'Força de todas as cores (−100 = preto e branco).',
  vibrance: 'Realça as cores fracas e protege a pele.',
};

/** Controle deslizante que mostra ao vivo e grava ao soltar. Duplo clique volta ao zero. */
function Slider(props: { name: string; label: string; value: number; min: number; max: number; step: number; digits?: number; hint?: string; track?: string; onLive: (v: number) => void; onCommit: (v: number) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const v = drag ?? props.value;
  const end = () => {
    if (drag !== null) props.onCommit(drag);
    setDrag(null);
  };
  return (
    <label className="cs-row" title={props.hint}>
      <span className="cs-label">{props.label}</span>
      <input
        type="range"
        className={`cs-range ${props.track ?? ''}`}
        min={props.min}
        max={props.max}
        step={props.step}
        value={v}
        onChange={(e) => {
          const x = Number(e.target.value);
          setDrag(x);
          props.onLive(x);
        }}
        onPointerUp={end}
        onKeyUp={end}
        onBlur={end}
        onDoubleClick={() => (setDrag(null), props.onCommit(0))}
        data-testid={`color-${props.name}`}
      />
      <span className="cs-value">{fmtNum(v, props.digits)}</span>
    </label>
  );
}

function BasicPanel({ clip, time, onLive, onCommit }: { clip: VideoClip; time: number; onLive: (set: Record<string, number>) => void; onCommit: (set: Record<string, number>, label: string) => void }) {
  const t = isActiveAt(clip, time) ? time : clip.start;
  const v = colorValuesAt(clip, t);
  return (
    <div className="color-basic">
      <h4>Básico</h4>
      <div className="cs-grid">
        {COLOR_BASIC.map((name) => {
          const d = propDef(name)!;
          return (
            <Slider
              key={name}
              name={name}
              label={BASIC_LABEL[name]}
              hint={BASIC_HINT[name]}
              value={v[name]}
              min={d.min}
              max={d.max}
              step={d.step}
              digits={name === 'exposure' ? 1 : 0}
              track={name === 'temperature' ? 'temp' : name === 'tint' ? 'tint' : ''}
              onLive={(x) => onLive({ [name]: x })}
              onCommit={(x) => onCommit({ [name]: x }, BASIC_LABEL[name])}
            />
          );
        })}
      </div>
    </div>
  );
}

const WHEEL_LABEL: Record<WheelName, string> = { Shadows: 'Sombras', Mids: 'Meios-tons', Highs: 'Luzes' };

/** A imagem do disco de cor: cada ponto mostra a cor para onde a roda puxa (a mesma conta do shader). */
const wheelImages = new Map<number, string>();
function wheelImage(size: number): string {
  let url = wheelImages.get(size);
  if (url) return url;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const R = size / 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - R) / R;
      const dy = (y + 0.5 - R) / R;
      const r = Math.hypot(dx, dy);
      const i = (y * size + x) * 4;
      if (r > 1) continue;
      const d = wheelVector(dx * 100, -dy * 100);
      const k = 0.42;
      img.data[i] = Math.max(0, Math.min(255, (0.42 + d[0] * k) * 255));
      img.data[i + 1] = Math.max(0, Math.min(255, (0.42 + d[1] * k) * 255));
      img.data[i + 2] = Math.max(0, Math.min(255, (0.42 + d[2] * k) * 255));
      img.data[i + 3] = r > 0.985 ? Math.round(((1 - r) / 0.015) * 255) : 255;
    }
  ctx.putImageData(img, 0, 0);
  url = cv.toDataURL();
  wheelImages.set(size, url);
  return url;
}

function Wheel({ name, clip, t, onLive, onCommit }: { name: WheelName; clip: VideoClip; t: number; onLive: (set: Record<string, number>) => void; onCommit: (set: Record<string, number>, label: string) => void }) {
  const v = colorValuesAt(clip, t);
  const kx = `wheel${name}X`;
  const ky = `wheel${name}Y`;
  const kl = `wheel${name}Lum`;
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const x = drag?.x ?? v[kx];
  const y = drag?.y ?? v[ky];
  const size = 100;
  const at = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    let dx = ((e.clientX - r.left) / r.width) * 2 - 1;
    let dy = -(((e.clientY - r.top) / r.height) * 2 - 1);
    const len = Math.hypot(dx, dy);
    if (len > 1) (dx /= len), (dy /= len);
    return { x: Math.round(dx * 100), y: Math.round(dy * 100) };
  };
  return (
    <div className="wheel" data-testid={`wheel-${name}`}>
      <div
        className="wheel-disc"
        style={{ width: size, height: size, backgroundImage: `url(${wheelImage(size * 2)})` }}
        title="Arraste o ponto para a cor que quer puxar. Duplo clique: volta ao centro."
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          const p = at(e);
          setDrag(p);
          onLive({ [kx]: p.x, [ky]: p.y });
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          const p = at(e);
          setDrag(p);
          onLive({ [kx]: p.x, [ky]: p.y });
        }}
        onPointerUp={() => {
          if (drag) onCommit({ [kx]: drag.x, [ky]: drag.y }, `Roda ${WHEEL_LABEL[name]}`);
          setDrag(null);
        }}
        onDoubleClick={() => onCommit({ [kx]: 0, [ky]: 0 }, `Roda ${WHEEL_LABEL[name]}`)}
      >
        <i className="wheel-cross" />
        <b className="wheel-puck" style={{ left: `${50 + x / 2}%`, top: `${50 - y / 2}%` }} />
      </div>
      <strong>{WHEEL_LABEL[name]}</strong>
      <Slider name={kl} label="" value={v[kl]} min={-100} max={100} step={1} hint={`Luz das ${WHEEL_LABEL[name].toLowerCase()}`} onLive={(l) => onLive({ [kl]: l })} onCommit={(l) => onCommit({ [kl]: l }, `Luz: ${WHEEL_LABEL[name]}`)} />
    </div>
  );
}

const CURVE_LABEL: Record<CurveChannel, string> = { master: 'Geral', r: 'Vermelho', g: 'Verde', b: 'Azul' };
const CURVE_COLOR: Record<CurveChannel, string> = { master: '#e8edf3', r: '#ff6b6b', g: '#5fd38a', b: '#6aa8ff' };
const STRAIGHT: CurvePoint[] = [
  [0, 0],
  [1, 1],
];

function CurvesEditor({ clip, onLive, onCommit }: { clip: VideoClip; onLive: (ch: Change) => void; onCommit: (ch: Change, label: string) => void }) {
  const [ch, setCh] = useState<CurveChannel>('master');
  const saved = clip.color?.curves?.[ch] ?? STRAIGHT;
  const [drag, setDrag] = useState<{ pts: CurvePoint[]; i: number } | null>(null);
  const pts = drag?.pts ?? saved;
  const cv = useRef<HTMLCanvasElement>(null);
  const S = 168;
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = S * dpr;
    c.height = S * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, S, S);
    g.fillStyle = '#14171b';
    g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(255,255,255,0.08)';
    g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      g.beginPath();
      g.moveTo((i * S) / 4 + 0.5, 0);
      g.lineTo((i * S) / 4 + 0.5, S);
      g.moveTo(0, (i * S) / 4 + 0.5);
      g.lineTo(S, (i * S) / 4 + 0.5);
      g.stroke();
    }
    g.strokeStyle = 'rgba(255,255,255,0.16)';
    g.beginPath();
    g.moveTo(0, S);
    g.lineTo(S, 0);
    g.stroke();
    const comp = compileCurve(pts);
    g.strokeStyle = CURVE_COLOR[ch];
    g.lineWidth = 2;
    g.beginPath();
    for (let i = 0; i <= 64; i++) {
      const x = i / 64;
      const y = comp ? curveAt(comp, x) : x;
      const px = x * S;
      const py = (1 - Math.min(1, Math.max(0, y))) * S;
      if (i) g.lineTo(px, py);
      else g.moveTo(px, py);
    }
    g.stroke();
    g.fillStyle = CURVE_COLOR[ch];
    for (const [x, y] of pts) {
      g.beginPath();
      g.arc(x * S, (1 - y) * S, 4.5, 0, Math.PI * 2);
      g.fill();
    }
  });
  const toUnit = (e: React.PointerEvent): [number, number] => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))];
  };
  const place = (list: CurvePoint[], i: number, p: [number, number]): CurvePoint[] => {
    const out = list.map((q) => [...q] as CurvePoint);
    const lo = i > 0 ? out[i - 1][0] + 0.02 : 0;
    const hi = i < out.length - 1 ? out[i + 1][0] - 0.02 : 1;
    out[i] = [Math.round(Math.min(hi, Math.max(lo, p[0])) * 1000) / 1000, Math.round(p[1] * 1000) / 1000];
    return out;
  };
  const value = (list: CurvePoint[]): CurvePoint[] | null => (list.every(([x, y]) => Math.abs(x - y) < 1e-6) && list[0][0] === 0 && list[list.length - 1][0] === 1 ? null : list);
  return (
    <div className="curves" data-testid="curves">
      <div className="curve-tabs">
        {CURVE_CHANNELS.map((c) => (
          <button key={c} className={`chip-btn ${c === ch ? 'on' : ''}`} onClick={() => setCh(c)} style={{ color: c === ch ? undefined : CURVE_COLOR[c] }}>
            {CURVE_LABEL[c]}
          </button>
        ))}
        <button className="btn small ghost" disabled={saved === STRAIGHT} onClick={() => onCommit({ curves: { [ch]: null } }, `Curva ${CURVE_LABEL[ch]} reta`)}>
          Reta
        </button>
      </div>
      <canvas
        ref={cv}
        style={{ width: S, height: S }}
        title="Arraste um ponto; clique na curva para pôr um ponto novo (até 8); duplo clique num ponto do meio para tirar."
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          const [x, y] = toUnit(e);
          let i = pts.findIndex(([px, py]) => Math.hypot(px - x, py - y) < 0.06);
          let list = pts;
          if (i < 0) {
            if (pts.length >= 8) return;
            i = pts.findIndex(([px]) => px > x);
            if (i <= 0) return;
            list = [...pts.slice(0, i), [x, y] as CurvePoint, ...pts.slice(i)];
          }
          const next = place(list, i, [x, y]);
          setDrag({ pts: next, i });
          onLive({ curves: { [ch]: value(next) } });
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          const next = place(drag.pts, drag.i, toUnit(e));
          setDrag({ pts: next, i: drag.i });
          onLive({ curves: { [ch]: value(next) } });
        }}
        onPointerUp={() => {
          if (drag) onCommit({ curves: { [ch]: value(drag.pts) } }, `Curva ${CURVE_LABEL[ch]}`);
          setDrag(null);
        }}
        onDoubleClick={(e) => {
          const [x, y] = toUnit(e as unknown as React.PointerEvent);
          const i = saved.findIndex(([px, py]) => Math.hypot(px - x, py - y) < 0.06);
          if (i <= 0 || i >= saved.length - 1) return;
          onCommit({ curves: { [ch]: value(saved.filter((_, j) => j !== i)) } }, `Curva ${CURVE_LABEL[ch]}`);
        }}
        data-testid="curve-canvas"
      />
    </div>
  );
}

function WheelsOrCurves({ clip, time, onLive, onCommit }: { clip: VideoClip; time: number; onLive: (ch: Change) => void; onCommit: (ch: Change, label: string) => void }) {
  const [curves, setCurves] = useState(false);
  const t = isActiveAt(clip, time) ? time : clip.start;
  return (
    <div className="color-wheels">
      <div className="color-wheels-head">
        <h4>{curves ? 'Curvas' : 'Rodas'}</h4>
        <span className="spacer" />
        <button className="chip-btn" onClick={() => setCurves(!curves)} data-testid="toggle-curves">
          {curves ? '◂ Rodas' : 'Curvas ▸'}
        </button>
      </div>
      {curves ? (
        <CurvesEditor clip={clip} onLive={onLive} onCommit={onCommit} />
      ) : (
        <div className="wheels">
          {WHEELS.map((w) => (
            <Wheel key={w} name={w} clip={clip} t={t} onLive={(set) => onLive({ set })} onCommit={(set, label) => onCommit({ set }, label)} />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- looks ----------

/** Importa um .cube: converte, guarda no projeto e põe no clipe. */
async function importCube(clip: VideoClip, fromText?: { name: string; text: string }): Promise<boolean> {
  const r = fromText ?? (await window.diretor?.openCube());
  if (!r) return false;
  if ('error' in r) {
    showToast(r.error, true);
    return false;
  }
  try {
    const lut = parseCube(r.text);
    const id = newId('lut');
    const name = (lut.title || r.name).slice(0, 60);
    // Um passo só: Ctrl+Z tira a LUT e o look juntos.
    return run(
      [
        { op: 'addLut', lut: { id, name, size: LUT_SIZE, data: encodeLattice(toLattice(lut)) } },
        { op: 'setClipColor', clipId: clip.id, look: { id, amount: 100 } },
      ],
      `Importar LUT ${name}`,
    );
  } catch (e) {
    showToast(e instanceof CubeError ? e.message : `Não consegui ler o .cube: ${e instanceof Error ? e.message : String(e)}`, true);
    return false;
  }
}

/** Miniatura de um look: o quadro do Antes, com a cor do clipe e este look, recortado para caber no quadrinho. */
function LookTile({ project, clip, look, label, active, amount, t, tick, onPick }: { project: Project; clip: VideoClip; look: string; label: string; active: boolean; amount: number; t: number; tick: number; onPick: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = cv.current;
    const pool = previewPool.current;
    if (!c || !pool) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const TW = Math.round(124 * dpr);
    const TH = Math.round(72 * dpr);
    if (c.width !== TW || c.height !== TH) {
      c.width = TW;
      c.height = TH;
    }
    const p = withChange(project, clip.id, { look: { id: look, amount: active ? amount : Math.max(amount, 70) } });
    const { width: W, height: H } = p.settings;
    const k = Math.max(TW / W, TH / H);
    const off = new OffscreenCanvas(Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k)));
    renderFrame(off.getContext('2d')!, p, t, { getVideoFrame: (cc) => pool.frame(cc), scale: k, colorize });
    const g = c.getContext('2d')!;
    g.drawImage(off, (off.width - TW) / 2, (off.height - TH) / 2, TW, TH, 0, 0, TW, TH);
  }, [project, clip, look, amount, active, t, tick]);
  return (
    <button className={`look-tile ${active ? 'on' : ''}`} onClick={onPick} title={active ? 'Clique de novo para tirar o filtro' : LOOKS.find((l) => l.id === look)?.hint ?? 'LUT importada'} data-testid={`look-${look}`}>
      <canvas ref={cv} />
      <span>
        {label}
        {active ? ` · ${Math.round(amount)}%` : ''}
      </span>
    </button>
  );
}

function LooksPanel({ project, clip, onLive, onCommit }: { project: Project; clip: VideoClip; onLive: (l: LookSpec | null) => void; onCommit: (l: LookSpec | null, label: string) => void }) {
  const look = clip.color?.look;
  const [amt, setAmt] = useState<number | null>(null);
  const amount = amt ?? look?.amount ?? 100;
  const pb = usePlayback();
  const t = isActiveAt(clip, pb.time) ? pb.time : clip.start;
  const [tick, setTick] = useState(0);
  useEffect(() => onPreviewDrawn(() => setTick((n) => n + 1)), []);
  const tiles = [...LOOKS.map((l) => ({ id: l.id, label: l.label })), ...(project.luts ?? []).map((l) => ({ id: l.id, label: l.name }))];
  return (
    <section className="panel color-looks">
      <h3>Filtros</h3>
      <label className="cs-row look-amount" title="Quanto do filtro vai para a imagem">
        <span className="cs-label">Intensidade</span>
        <input
          type="range"
          className="cs-range"
          min={0}
          max={100}
          step={1}
          value={amount}
          disabled={!look}
          onChange={(e) => {
            const v = Number(e.target.value);
            setAmt(v);
            if (look) onLive({ id: look.id, amount: v });
          }}
          onPointerUp={() => {
            if (look && amt !== null) onCommit({ id: look.id, amount: amt }, 'Intensidade do filtro');
            setAmt(null);
          }}
          onKeyUp={() => {
            if (look && amt !== null) onCommit({ id: look.id, amount: amt }, 'Intensidade do filtro');
            setAmt(null);
          }}
          data-testid="look-amount"
        />
        <span className="cs-value">{Math.round(amount)}%</span>
      </label>
      <div className="look-grid">
        {tiles.map((l) => (
          <LookTile
            key={l.id}
            project={project}
            clip={clip}
            look={l.id}
            label={l.label}
            active={look?.id === l.id}
            amount={amount}
            t={t}
            tick={tick}
            onPick={() => (look?.id === l.id ? onCommit(null, 'Tirar o filtro') : onCommit({ id: l.id, amount: look ? amount : 100 }, `Filtro ${l.label}`))}
          />
        ))}
        <button className="look-tile import" onClick={() => void importCube(clip)} title="Importar um arquivo .cube (LUT 3D), como os do DaVinci e do Premiere" data-testid="look-import">
          <div className="look-plus">+ .cube</div>
          <span>Importar LUT</span>
        </button>
      </div>
    </section>
  );
}

// ---------- faixa dos clipes ----------

function StripThumb({ project, clip, n, active }: { project: Project; clip: VideoClip; n: number; active: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const v = useThumbs();
  const media = project.media.find((m) => m.id === clip.mediaId);
  const path = media ? proxies.pathFor(media) : null;
  const time = toSource(clip, clip.start + clip.duration / 2);
  useEffect(() => {
    const c = cv.current;
    if (!c || !path) return;
    const src = thumbFor(path, time);
    if (!src) return;
    c.width = src.width;
    c.height = src.height;
    const g = c.getContext('2d')!;
    const u = resolveColor(project, clip, clip.start + clip.duration / 2);
    try {
      g.drawImage(u ? colorPass.apply(u, src, src.width, src.height) : src, 0, 0);
    } catch {
      g.drawImage(src, 0, 0);
    }
  }, [v, path, time, project, clip]);
  return (
    <button
      className={`strip-clip ${active ? 'on' : ''}`}
      onClick={() => {
        session.setSelection({ clipIds: [clip.id] });
        if (!isActiveAt(clip, playback.get().time)) playback.seek(clip.start + Math.min(clip.duration / 2, 1));
      }}
      title={`${clip.name}${hasColor(clip, project) ? ' (com cor)' : ''}`}
      data-testid={`strip-${n}`}
    >
      <canvas ref={cv} />
      <span>
        {n}
        {hasColor(clip, project) && <i className="strip-dot" />}
      </span>
    </button>
  );
}

function ClipStrip({ project, clip }: { project: Project; clip: VideoClip }) {
  const videos = useMemo(() => project.clips.filter((c): c is VideoClip => c.kind === 'video').sort((a, b) => a.start - b.start), [project]);
  const cp = useCopied();
  const pb = usePlayback();
  const t = isActiveAt(clip, pb.time) ? pb.time : clip.start;
  return (
    <section className="panel color-strip">
      <div className="strip-clips">
        {videos.map((c, i) => (
          <StripThumb key={c.id} project={project} clip={c} n={i + 1} active={c.id === clip.id} />
        ))}
      </div>
      <span className="spacer" />
      <button
        className="btn"
        onClick={() => {
          const sp = colorSpec(clip, t);
          setCopied({ set: sp.set, color: { ...(sp.curves ? { curves: sp.curves as ClipColor['curves'] } : {}), ...(sp.look ? { look: { id: sp.look.id, amount: sp.look.amount ?? 100 } } : {}) }, from: clip.id });
          showToast('Cor copiada. Escolha outro clipe e clique em Colar cor.');
        }}
        data-testid="color-copy"
      >
        Copiar cor
      </button>
      <button
        className="btn"
        disabled={!cp}
        onClick={() => cp && run([{ op: 'setColor', clipIds: [clip.id], reset: true, set: cp.set, curves: cp.color?.curves ?? null, look: cp.color?.look ?? null }], 'Colar cor')}
        data-testid="color-paste"
      >
        Colar cor
      </button>
      <button
        className="btn outline-accent"
        disabled={videos.length < 2}
        title="A cor deste clipe (filtro, básico, rodas e curvas) em todos os vídeos do projeto"
        onClick={() => {
          const sp = colorSpec(clip, t);
          run([{ op: 'setColor', clipIds: 'all', reset: true, set: sp.set, curves: sp.curves, look: sp.look }], 'Pôr esta configuração em todos');
        }}
        data-testid="color-all"
      >
        Pôr esta configuração em todos
      </button>
      <button className="btn ghost" disabled={!hasColor(clip, project)} title="Volta este clipe para a cor original" onClick={() => run([{ op: 'setClipColor', clipId: clip.id, reset: true }], 'Tirar a cor')} data-testid="color-reset">
        {Icon.undo} Sem cor
      </button>
    </section>
  );
}

// Para o teste de ponta a ponta: importar um .cube sem a janela de escolher arquivo.
export const colorActions = {
  importCubeText: (name: string, text: string) => {
    const clip = targetClip(session.view, session.selection.clipIds, playback.get().time);
    return clip ? importCube(clip, { name, text }) : Promise.resolve(false);
  },
  colorPass,
  /** O quadro da agulha com a cor, como sai na exportação (PNG). Os testes comparam placa de vídeo e processador. */
  frame: (k = 1, withColor = true): string | null => {
    const pool = previewPool.current;
    if (!pool) return null;
    const p = session.view;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(p.settings.width * k));
    cv.height = Math.max(1, Math.round(p.settings.height * k));
    renderFrame(cv.getContext('2d')!, p, playback.get().time, { getVideoFrame: (c) => pool.frame(c), getImage: imageGetter(p), scene3d, effect, scale: k, ...(withColor ? { colorize } : {}) });
    return cv.toDataURL('image/png');
  },
};
