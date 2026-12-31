// Tela Motion 3D (Shift+5): camadas no espaço 3D sem nodes, como uma lista.
//
// 1. Camadas: as que aparecem na agulha (e as câmeras), cada uma com o botão 3D; uma pode seguir a outra.
// 2. Vistas: pela câmera (o quadro igual ao da exportação), de frente, de cima e de lado.
// 3. Gizmo: setas X (vermelho), Y (verde) e Z (azul) para arrastar e o anel amarelo para girar.
// 4. Propriedades: posição, giro e tamanho com o losango de keyframe; texto e forma com volume; o resto em "Mais".
// 5. Keyframes: lista e curvas, com suavização pronta (Mola, Suave, Pulo, Linear).
// 6. O chat (à direita) anima e mexe na câmera pelas mesmas operações, sempre como rascunho.
//
// Tudo vira operações (run): desfazer, rascunho do Claude e salvar funcionam como nas outras telas.
import { FONT_SIZE_MAX } from '../core/textFit';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FontPicker, fontChange } from './TextTemplates';
import {
  is3D,
  type CameraClip,
  type Clip,
  type Curve,
  CURVE_Y_MAX,
  CURVE_Y_MIN,
  type Easing,
  type Keyframe,
  type ImageClip,
  type Layer3DClip,
  type Material3D,
  MATERIALS_3D,
  type Project,
  type ShapeClip,
  type TitleClip,
  type VideoClip,
  DEFAULT_SOLID,
  type Solid3D,
  SOLID_ROUND_MAX,
  clipLabel,
  findClip,
  in3D,
  isSpatial,
  newId,
  parentLoops,
  projectDuration,
} from '../core/model';
import { isGroup, settled } from '../core/attach';
import { presetsFor } from '../core/operations';
import { DEFAULT_FOG_COLOR, focusFor } from '../core/lens';
import { evalClipProp, flatTurn, handlesOf, keyframeAt, keyframeSegment, numToColor, propAtPlayhead, propDef, sortedKeyframes } from '../core/properties';
import { hitTest, imageRect, isActiveAt, layoutText, planeSize, renderFrame, sceneSource, shapeRect, type VideoFrame, videoRect, visibleClipsAt } from '../core/render';
import { type Vec3, apply, cameraAt, insideQuad, planeMatrix, sceneAt, worldMatrix } from '../core/scene3d';
import {
  type EditView,
  type Gizmo,
  type Projector,
  type ViewKind,
  VIEWS,
  VIEW_LABEL,
  axisAmount,
  gizmoFor,
  ringRotation,
  groupKeyState,
  orthoView,
  originOf,
  pixelsPerUnit,
  projector,
  screenDragDelta,
  valueOps,
  worldToPropDelta,
} from '../core/motionView';
import { colorize } from './colorPass';
import { transition } from './transitionPass';
import { effect } from './effectPass';
import { No3DNote, useNo3D } from './No3DNote';
import { scene3d, scene3dPass } from './scene3dPass';
import { useCutoutImages } from './cutouts';
import { useEraseImages } from './erases';
import { imageGetter, imagePool, isImagePath } from './images';
import { importImage, importPaths } from './MediaPanel';
import { onPreviewDrawn, previewPool, togglePlay, liveFrames } from './Preview';
import { fmtTime, playback, session, usePlayback, useSession } from './store';
import { CurlSection } from './CurlPanel';
import { AnchorField, FlipRow, StretchRows } from './Inspector';
import { LookRow, ShapeSection } from './LookPanel';
import { ColorField, Icon, NumberField, TextField, run, showToast } from './ui';
import { CurvePicker, SegmentCurvePicker } from './CurvePicker';
import { AnimationGallery } from './AnimationGallery';
import { tipOnce } from './tips';
import { KeyframeNav } from './KeyframeNav';

type Live = { clipId: string; values: Record<string, number> } | null;

/** O projeto com os valores do arraste em andamento (ainda não gravados). */
function withLive(p: Project, live: Live): Project {
  if (!live) return p;
  return {
    ...p,
    clips: p.clips.map((c) => {
      if (c.id !== live.clipId) return c;
      const props = { ...c.props };
      for (const [k, v] of Object.entries(live.values)) props[k] = { value: v, keyframes: [] };
      return { ...c, props } as Clip;
    }),
  };
}

const LAYER_KINDS = new Set(['video', 'title', 'image', 'shape']);
const TRACK_RANK: Record<string, number> = { text: 0, graphics: 1, video: 2 };

/**
 * As camadas da lista: câmeras primeiro, depois as que aparecem na agulha (de cima para baixo) e a selecionada. Com
 * `all`, todas as do projeto (a lista para de trocar enquanto toca).
 */
export function motionLayers(p: Project, t: number, selectedId?: string, all = false): Clip[] {
  const kindOf = new Map(p.tracks.map((tr) => [tr.id, tr.kind]));
  const shown = (c: Clip) => all || isActiveAt(c, t) || c.id === selectedId;
  const cams = p.clips.filter((c) => c.kind === 'camera' && shown(c));
  const layers = p.clips
    .filter((c) => LAYER_KINDS.has(c.kind) && shown(c))
    .sort((a, b) => (TRACK_RANK[kindOf.get(a.trackId) ?? ''] ?? 9) - (TRACK_RANK[kindOf.get(b.trackId) ?? ''] ?? 9) || b.start - a.start);
  return [...cams, ...layers];
}

const KIND_ICON: Record<string, JSX.Element> = { camera: Icon.camera, title: Icon.text, image: Icon.image, shape: Icon.shape, video: Icon.video };

/** Os quadros dos vídeos (ou só o tamanho, enquanto o quadro não chega) e as imagens. */
function sources(p: Project) {
  const pool = previewPool.current;
  const frames = (v: VideoClip) => (pool?.frame(v) ?? pool?.videoSize(v) ?? null) as VideoFrame | null;
  return { frames, images: imageGetter(p), pool };
}

const measureCtx = () => document.createElement('canvas').getContext('2d')!;

/** Os quatro cantos da camada 3D na vista (null: atrás da câmera ou sem tamanho ainda). */
function quadIn(p: Project, c: Layer3DClip, t: number, proj: Projector): { x: number; y: number; depth: number }[] | null {
  const { frames, images } = sources(p);
  const sz = planeSize(measureCtx(), p, c, t, frames, images);
  if (!sz) return null;
  ({ p, c } = settled(p, c, t));
  const w = planeMatrix(p, c, t);
  const out = [];
  for (const [x, y] of [
    [-sz.w / 2, sz.h / 2],
    [sz.w / 2, sz.h / 2],
    [sz.w / 2, -sz.h / 2],
    [-sz.w / 2, -sz.h / 2],
  ]) {
    const s = proj(apply(w, [x, y, 0]));
    if (!s) return null;
    out.push(s);
  }
  return out;
}

/** Retângulo (pixels do projeto) de uma camada plana, como a tela Editar mostra. */
function flatRect(p: Project, c: Clip, t: number): { x: number; y: number; w: number; h: number } | null {
  const { frames, images } = sources(p);
  ({ p, c } = settled(p, c, t));
  if (c.kind === 'video') {
    const f = frames(c);
    return f ? videoRect(p, c, f, t) : null;
  }
  if (c.kind === 'image') {
    const f = images(c);
    return f ? imageRect(p, c, f, t) : null;
  }
  if (c.kind === 'shape') return shapeRect(p, c, t);
  if (c.kind === 'title' || c.kind === 'caption') {
    const L = layoutText(measureCtx(), p, c, t);
    const w = (L.width + c.style.fontSize * 0.9) * L.scale * (L.stretch?.[0] ?? 1);
    const h = (L.height + c.style.fontSize * 0.4) * L.scale * (L.stretch?.[1] ?? 1);
    return { x: L.cx - w / 2, y: L.cy - h / 2, w, h };
  }
  return null;
}

/** Pontos que a vista de fora enquadra: o quadro, as camadas 3D (com o tamanho) e a câmera. */
function fitPoints(p: Project, t: number): Vec3[] {
  const { width: W, height: H } = p.settings;
  const pts: Vec3[] = [
    [-W / 2, -H / 2, 0],
    [W / 2, H / 2, 0],
  ];
  for (const c of visibleClipsAt(p, t)) {
    if (!in3D(c)) continue;
    const m = worldMatrix(p, c as Layer3DClip, t);
    const o = apply(m, [0, 0, 0]);
    const r = Math.hypot(m[0], m[1], m[2]) * 300;
    pts.push([o[0] - r, o[1] - r, o[2] - r], [o[0] + r, o[1] + r, o[2] + r]);
  }
  pts.push(apply(cameraAt(p, t).world, [0, 0, 0]));
  return pts;
}

const layers3D = (p: Project, t: number) => visibleClipsAt(p, t).filter((c): c is Layer3DClip => in3D(c));

/**
 * Editar tocando quase nunca é o que a pessoa quer (o número muda debaixo do dedo): clicar numa camada, num campo ou
 * na vista pausa primeiro, e a agulha fica onde estava.
 */
export function pauseToEdit(): void {
  if (!playback.get().playing) return;
  playback.set({ playing: false });
  session.setPlayhead(playback.get().time);
}

const ALL_KEY = 'diretor.motion.todas';
function loadShowAll(): boolean {
  try {
    return localStorage.getItem(ALL_KEY) === '1';
  } catch {
    return false;
  }
}

// ---------- a tela ----------

export function MotionPage() {
  const s = useSession();
  const pb = usePlayback();
  const [live, setLive] = useState<Live>(null);
  useEffect(() => setLive(null), [s.version]);
  useEffect(() => {
    tipOnce('motion', 'Motion 3D: o play só mostra a animação que já existe. Para mexer, pause, leve a agulha até o momento e clique na camada.');
  }, []);
  const view = s.view;
  const sel = s.selection.clipIds[0] ? findClip(view, s.selection.clipIds[0]) : undefined;
  const shown = withLive(view, live);
  const shownSel = sel && (findClip(shown, sel.id) as Clip);
  return (
    <div className="motion-page" data-testid="motion-page">
      <section className="panel motion-side" onPointerDownCapture={pauseToEdit} onFocusCapture={pauseToEdit}>
        <LayersPanel project={view} time={pb.time} selected={sel} playing={pb.playing} />
        {shownSel ? <PropsPanel project={shown} clip={shownSel} time={pb.time} /> : <div className="empty">Escolha uma camada na lista ou clique nela na vista.</div>}
      </section>
      <Viewport project={shown} base={view} selected={shownSel} time={pb.time} playing={pb.playing} setLive={setLive} />
      <KeyframesPanel project={shown} clip={shownSel} time={pb.time} />
    </div>
  );
}

// ---------- 1. camadas ----------

function LayersPanel({ project: p, time: t, selected, playing }: { project: Project; time: number; selected?: Clip; playing: boolean }) {
  const [all, setAll] = useState(loadShowAll);
  const layers = motionLayers(p, t, selected?.id, all);
  const setShowAll = (v: boolean) => {
    setAll(v);
    try {
      localStorage.setItem(ALL_KEY, v ? '1' : '0');
    } catch {
      // só a preferência
    }
  };
  const select = (id: string) => {
    session.setSelection({ clipIds: [id] });
    // Com a lista de todas, escolher uma camada fora da agulha leva a agulha até ela (para ver e mexer).
    const c = findClip(p, id);
    if (c && c.kind !== 'camera' && !isActiveAt(c, playback.get().time)) playback.seek(c.start);
  };
  const add = (clip: Record<string, unknown>, label: string) => {
    const id = newId(clip.kind === 'camera' ? 'cam' : clip.kind === 'shape' ? 'shp' : 'ttl');
    if (run([{ op: 'addClip', clip: { ...clip, id, start: Math.round(t * 1000) / 1000 } as never }], label)) select(id);
  };
  const addImage = async () => {
    const paths = (await window.diretor?.openMediaDialog()) ?? [];
    const imgs = paths.filter(isImagePath);
    if (paths.length > imgs.length) await importPaths(paths.filter((x) => !isImagePath(x)));
    let last: string | null = null;
    for (const path of imgs) last = (await importImage(path, playback.get().time, true)) ?? last;
    if (last) select(last);
  };
  return (
    <div className="motion-layers">
      <h3 className="motion-h">
        Camadas
        <span className="grow" />
        <span className="seg-mini" role="radiogroup" aria-label="Quais camadas mostrar">
          <button className={`chip-btn ${all ? '' : 'on'}`} title="Só as camadas que aparecem no tempo da agulha" onClick={() => setShowAll(false)} data-testid="layers-here">
            Na agulha
          </button>
          <button className={`chip-btn ${all ? 'on' : ''}`} title="Todas as camadas do projeto: a lista não troca enquanto toca" onClick={() => setShowAll(true)} data-testid="layers-all">
            Todas
          </button>
        </span>
      </h3>
      {playing && !all && <div className="hint motion-playing-hint">Tocando: a lista segue a agulha. Clique em algo para pausar e editar.</div>}
      {layers.length === 0 && <div className="hint">{all ? 'O projeto ainda não tem camadas.' : 'Nada na agulha.'} Adicione um texto, uma imagem, uma forma ou uma câmera.</div>}
      <div className="layer-list" data-testid="motion-layers">
        {layers.map((c) => {
          const on = isSpatial(c);
          const parent = (c as { parentId?: string }).parentId ? findClip(p, (c as { parentId?: string }).parentId!) : undefined;
          return (
            <div
              key={c.id}
              className={`layer-row ${selected?.id === c.id ? 'sel' : ''} ${isActiveAt(c, t) ? '' : 'away'}`}
              onClick={() => select(c.id)}
              data-testid="motion-layer"
              data-clip={c.id}
            >
              <span className="ico">{KIND_ICON[c.kind]}</span>
              <span className="name">
                {clipLabel(c)}
                {parent && (
                  <small className="follows" title={`Segue ${clipLabel(parent)}`}>
                    {Icon.link} {clipLabel(parent)}
                  </small>
                )}
              </span>
              <button
                className={`chip3d ${on ? 'on' : ''}`}
                disabled={c.kind === 'camera'}
                title={c.kind === 'camera' ? 'A câmera está sempre no 3D' : on ? 'Desligar o 3D (a camada volta a ser plana)' : 'Ligar o 3D: posição Z, giro e a câmera passam a valer'}
                onClick={(e) => {
                  e.stopPropagation();
                  run([{ op: 'updateClip', clipId: c.id, set: { threeD: !on } }], on ? 'Desligar o 3D' : 'Ligar o 3D');
                }}
                data-testid="layer-3d"
              >
                3D
              </button>
            </div>
          );
        })}
      </div>
      <div className="motion-add">
        <button className="btn small" onClick={() => add({ kind: 'title', text: 'TEXTO 3D', threeD: true, solid: { ...DEFAULT_SOLID } }, 'Adicionar texto 3D')} data-testid="add-text3d">
          + Texto
        </button>
        <button className="btn small" onClick={() => void addImage()} data-testid="add-image">
          + Imagem
        </button>
        <button className="btn small" onClick={() => add({ kind: 'shape', threeD: true }, 'Adicionar forma')} data-testid="add-shape">
          + Forma
        </button>
        <button
          className="btn small"
          onClick={() => {
            // A primeira câmera cobre o projeto todo; as outras começam na agulha.
            const first = !p.clips.some((c) => c.kind === 'camera');
            const id = newId('cam');
            if (run([{ op: 'addClip', clip: { kind: 'camera', id, start: first ? 0 : Math.round(t * 1000) / 1000, ...(first ? { duration: Math.max(5, projectDuration(p)) } : {}) } }], 'Adicionar câmera')) select(id);
          }}
          data-testid="add-camera"
        >
          + Câmera
        </button>
      </div>
    </div>
  );
}

// ---------- 4. propriedades ----------

const AXIS_COLOR = { X: 'ax-x', Y: 'ax-y', Z: 'ax-z' } as const;

function AxisField({ axis, value, onCommit, step = 1, digits = 0, min, max, title }: { axis: 'X' | 'Y' | 'Z'; value: number; onCommit: (v: number) => void; step?: number; digits?: number; min?: number; max?: number; title?: string }) {
  return (
    <div className={`axis-field ${AXIS_COLOR[axis]}`} title={title}>
      <span>{axis}</span>
      <NumberField value={value} step={step} digits={digits} min={min} max={max} onCommit={onCommit} />
    </div>
  );
}

/** O losango de um grupo: cheio com ponto neste instante em todas, contorno se animado. Clicar põe ou tira. */
function GroupDiamond({ clip: c, props, time: t, label }: { clip: Clip; props: string[]; time: number; label: string }) {
  const state = groupKeyState(c, props, t);
  const local = Math.min(Math.max(t - c.start, 0), c.duration);
  return (
    <KeyframeNav clip={c} props={props} time={t} label={label} testId={`kf-${props.join('-')}`}>
      <button
        className={`kf-btn ${state === 'all' ? 'has' : state === 'animated' ? 'animated' : ''}`}
        title={state === 'all' ? `Tirar o ponto de ${label} neste tempo` : `Pôr um ponto de ${label} neste tempo (anima a partir daqui)`}
        onClick={() => {
          if (state === 'all') {
            const ops = props.map((prop) => ({ op: 'removeKeyframe' as const, clipId: c.id, prop, keyframeId: keyframeAt(c.props[prop], local)!.id }));
            run(ops, `Tirar ponto: ${label}`);
          } else {
            const ops = props.map((prop) => ({ op: 'setKeyframe' as const, clipId: c.id, prop, t: local, v: propAtPlayhead(c, prop, t).value, keyframeId: keyframeAt(c.props[prop], local)?.id, ease: 'easeInOut' as Easing }));
            run(ops, `Ponto: ${label}`);
          }
        }}
        data-testid={`kf-${props.join('-')}`}
      >
        <span className="dia" />
      </button>
    </KeyframeNav>
  );
}

const MATERIAL_LABEL: Record<Material3D, string> = { fosco: 'Fosco', brilho: 'Brilho', metal: 'Metal', cor: 'Cor exata' };
const MATERIAL_TITLE: Partial<Record<Material3D, string>> = { cor: 'Sem luz: a lateral sai exatamente na cor escolhida' };

let hexCtx: CanvasRenderingContext2D | null = null;
/** Qualquer cor CSS ("gold", rgb(...)) como #rrggbb, para o seletor de cor. */
function cssHex(color: string): string {
  hexCtx ??= document.createElement('canvas').getContext('2d');
  if (!hexCtx) return '#888888';
  hexCtx.fillStyle = '#888888';
  hexCtx.fillStyle = color;
  const v = String(hexCtx.fillStyle);
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(v);
  return m ? '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('') : '#888888';
}

/** Volta um grupo ao valor normal (no instante da agulha, se ele é animado). Só aparece quando há o que zerar. */
function ResetButton({ clip: c, values, time: t, label }: { clip: Clip; values: Record<string, number>; time: number; label: string }) {
  const changed = Object.entries(values).some(([prop, def]) => Math.abs(propAtPlayhead(c, prop, t).value - def) > 1e-6);
  if (!changed) return <span className="reset-slot" />;
  const animated = Object.keys(values).some((prop) => c.props[prop]?.keyframes.length);
  return (
    <button
      className="btn ghost icon reset-btn"
      title={animated ? `Zerar ${label} neste ponto da agulha (a animação continua)` : `Zerar ${label}`}
      onClick={() => run(valueOps(c, values, t), `Zerar ${label}`)}
      data-testid={`reset-${Object.keys(values).join('-')}`}
    >
      ↺
    </button>
  );
}

/** Ligar a borda arredondada já com um raio que se vê; desligar volta ao chanfro pequeno. */
function roundOn(solid: Solid3D | undefined, on: boolean): Partial<Solid3D> {
  const depth = solid && solid.depth > 0 ? solid.depth : DEFAULT_SOLID.depth;
  return { round: on, depth, bevel: on ? Math.max(solid?.bevel ?? 0, Math.round(depth / 2)) : Math.min(solid?.bevel ?? 0, 60) };
}

function PropsPanel({ project: p, clip: c, time: t }: { project: Project; clip: Clip; time: number }) {
  const [more, setMore] = useState(false);
  const v = (prop: string) => propAtPlayhead(c, prop, t).value;
  const put = (values: Record<string, number>, label: string) => run(valueOps(c, values, t), label);
  const spatial = c.kind === 'camera' || in3D(c);
  const solidKind = (c.kind === 'title' || c.kind === 'shape' || c.kind === 'image') && in3D(c) && !isGroup(c);
  const solid = (c as TitleClip | ShapeClip | ImageClip).solid;
  const setSolid = (patch: Record<string, unknown>, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { solid: { ...(solid ?? DEFAULT_SOLID), ...patch } } }], label);
  const presets = presetsFor(c);
  // Quem esta camada pode seguir: as outras camadas 3D e as câmeras, sem dar volta.
  const parents = spatial ? p.clips.filter((o) => o.id !== c.id && isSpatial(o) && !parentLoops(p, c, o.id)) : [];
  const parentId = (c as { parentId?: string }).parentId ?? '';
  return (
    <div className="motion-props" data-testid="motion-props">
      <h3 className="motion-h">Propriedades · {clipLabel(c)}</h3>
      {c.kind === 'caption' || c.kind === 'audio' ? (
        <p className="hint">Legenda e música ficam fora do 3D.</p>
      ) : (
        <>
          {!spatial && (
            <div className="card flat-note">
              <span title="Com o 3D ligado, a camada pode afastar, girar em X e Y (como uma porta) e ser vista pela câmera.">Camada plana</span>
              <button className="btn small primary" onClick={() => run([{ op: 'updateClip', clipId: c.id, set: { threeD: true } }], 'Ligar o 3D')} data-testid="props-3d-on">
                Ligar o 3D
              </button>
            </div>
          )}
          <h4 className="motion-sub">Posição</h4>
          <div className="axis-row">
            <AxisField axis="X" value={v('x')} onCommit={(x) => put({ x }, 'Posição X')} />
            <AxisField axis="Y" value={v('y')} onCommit={(y) => put({ y }, 'Posição Y')} title="Positivo desce, negativo sobe (como na tela Editar)" />
            {spatial && <AxisField axis="Z" value={v('z')} onCommit={(z) => put({ z }, 'Posição Z')} title="Positivo vem para perto da câmera, negativo vai para longe" />}
            <ResetButton clip={c} values={spatial ? { x: 0, y: 0, z: 0 } : { x: 0, y: 0 }} time={t} label="a posição" />
            <GroupDiamond clip={c} props={spatial ? ['x', 'y', 'z'] : ['x', 'y']} time={t} label="posição" />
          </div>
          <h4 className="motion-sub">Giro</h4>
          <div className="axis-row">
            {spatial && <AxisField axis="X" value={v('rotX')} onCommit={(rotX) => put({ rotX }, 'Giro X')} />}
            {spatial && <AxisField axis="Y" value={v('rotY')} onCommit={(rotY) => put({ rotY }, 'Giro Y')} />}
            {/* O Z é o giro na tela: a camada plana também tem (o mesmo "Giro" da tela Editar). */}
            <AxisField axis="Z" value={v('rotZ')} onCommit={(rotZ) => put({ rotZ }, spatial ? 'Giro Z' : 'Giro')} title={spatial ? undefined : 'Giro na tela, no sentido horário. Os giros X e Y pedem o 3D ligado.'} />
            <ResetButton clip={c} values={spatial ? { rotX: 0, rotY: 0, rotZ: 0 } : { rotZ: 0 }} time={t} label="o giro" />
            <GroupDiamond clip={c} props={spatial ? ['rotX', 'rotY', 'rotZ'] : ['rotZ']} time={t} label="giro" />
          </div>
          {c.kind === 'title' && spatial && (
            <>
              <h4 className="motion-sub" title="O meio do texto sobe e as pontas ficam no lugar, com as letras em pé. Negativo: o meio desce.">Arco</h4>
              <div className="axis-row" data-testid="arc-field">
                <div className="unit-field">
                  <NumberField value={v('arc')} min={-2000} max={2000} step={1} digits={0} onCommit={(arc) => put({ arc }, 'Arco')} />
                  <span>px</span>
                </div>
                <span className="grow" />
                <ResetButton clip={c} values={{ arc: 0 }} time={t} label="o arco" />
                <GroupDiamond clip={c} props={['arc']} time={t} label="arco" />
              </div>
            </>
          )}
          {c.kind === 'camera' ? (
            <>
              <h4 className="motion-sub">Zoom da lente</h4>
              <div className="axis-row">
                <div className="unit-field">
                  <NumberField value={v('zoom')} min={10} max={1000} step={1} digits={0} onCommit={(zoom) => put({ zoom }, 'Zoom')} />
                  <span>%</span>
                </div>
                <span className="grow" />
                <ResetButton clip={c} values={{ zoom: 100 }} time={t} label="o zoom" />
                <GroupDiamond clip={c} props={['zoom']} time={t} label="zoom" />
              </div>
              <LensFields clip={c} time={t} put={put} />
            </>
          ) : (
            <>
              <h4 className="motion-sub">Tamanho</h4>
              <div className="axis-row">
                <div className="unit-field">
                  <NumberField value={v('scale') * 100} min={0} max={1000} step={1} digits={0} onCommit={(pct) => put({ scale: pct / 100 }, 'Tamanho')} />
                  <span>%</span>
                </div>
                <span className="grow" />
                <ResetButton clip={c} values={{ scale: 1 }} time={t} label="o tamanho" />
                <GroupDiamond clip={c} props={['scale']} time={t} label="tamanho" />
              </div>
              <StretchRows key={c.id} clip={c} time={t} />
              <FlipRow clip={c} />
              {c.kind === 'image' && !c.behind && <CurlSection key={`curl-${c.id}`} clip={c} time={t} />}
            </>
          )}
          {solidKind && (
            <>
              <h4 className="motion-sub">{c.kind === 'title' ? 'Texto 3D' : c.kind === 'shape' ? 'Forma 3D' : 'Volume da imagem'}</h4>
              <div className="axis-row">
                <div className="unit-field labeled" title={c.kind === 'image' ? 'Espessura da imagem: o contorno da parte visível (um logo em PNG transparente) ganha lateral. 0 = plana' : 'Espessura do volume (0 = plano)'}>
                  <span>Profund.</span>
                  <NumberField value={solid?.depth ?? 0} min={0} max={1000} step={1} digits={0} onCommit={(depth) => setSolid({ depth }, 'Profundidade')} testId="solid-depth" />
                </div>
                {c.kind !== 'image' && !(c.kind === 'title' && solid?.drawn) && (
                  <div className="unit-field labeled" title={solid?.round ? 'Raio da borda arredondada (px)' : 'Corte da borda do volume (px)'}>
                    <span>{solid?.round ? 'Raio' : 'Chanfro'}</span>
                    <NumberField value={solid?.bevel ?? 0} min={0} max={solid?.round ? SOLID_ROUND_MAX : 60} step={1} digits={0} onCommit={(bevel) => setSolid({ bevel }, 'Chanfro')} testId="solid-bevel" />
                  </div>
                )}
              </div>
              {c.kind !== 'image' && !(c.kind === 'title' && solid?.drawn) && (
                <label className="row" style={{ gap: 6, margin: '6px 0', alignItems: 'center' }} title="A frente desce até a lateral numa curva lisa, como a lataria de um carro. O Chanfro vira o raio da curva e pode ser bem maior.">
                  <input type="checkbox" checked={!!solid?.round} onChange={(e) => setSolid(roundOn(solid, e.target.checked), e.target.checked ? 'Borda arredondada' : 'Borda reta')} data-testid="solid-round" />
                  <span className="hint" style={{ margin: 0 }}>
                    Borda arredondada
                  </span>
                </label>
              )}
              {c.kind === 'title' && (
                <label className="row" style={{ gap: 6, margin: '6px 0', alignItems: 'center' }} title="A frente continua com o degradê, o contorno e a animação das letras; o volume sai do contorno. Desligado, a letra vira uma cor só, com chanfro.">
                  <input
                    type="checkbox"
                    checked={!!solid?.drawn}
                    onChange={(e) => setSolid({ drawn: e.target.checked, depth: solid && solid.depth > 0 ? solid.depth : DEFAULT_SOLID.depth }, e.target.checked ? 'Volume com as cores do texto' : 'Volume de uma cor só')}
                    data-testid="solid-drawn"
                  />
                  <span className="hint" style={{ margin: 0 }}>
                    Manter as cores e o contorno do texto
                  </span>
                </label>
              )}
              <div className="axis-row solid-side" title={c.kind === 'image' ? 'Cor da lateral. Auto: a cor da beirada da imagem, um pouco mais escura' : 'Cor da lateral. Auto: a cor da frente, um pouco mais escura'}>
                <span className="solid-side-label">Lateral</span>
                <button
                  className={`btn small ${solid && solid.depth > 0 && !solid.side ? 'on' : ''}`}
                  onClick={() => setSolid({ side: '', depth: solid && solid.depth > 0 ? solid.depth : DEFAULT_SOLID.depth }, 'Lateral automática')}
                  data-testid="solid-side-auto"
                >
                  Auto
                </button>
                <ColorField
                  value={cssHex(solid?.side ?? (c.kind === 'title' ? c.style.color : c.kind === 'shape' ? c.shape.color : '#9aa3ad'))}
                  title="Escolher a cor da lateral"
                  onCommit={(side) => setSolid({ side, depth: solid && solid.depth > 0 ? solid.depth : DEFAULT_SOLID.depth }, 'Cor da lateral')}
                />
              </div>
              <div className="axis-row solid-side" title="A cor da lateral lá no fundo: ela vai em degradê da cor junto da frente até esta">
                <span className="solid-side-label">Fundo</span>
                <button className={`btn small ${solid && solid.depth > 0 && !solid.sideBack ? 'on' : ''}`} onClick={() => setSolid({ sideBack: '' }, 'Lateral de uma cor só')} data-testid="solid-back-same">
                  Igual
                </button>
                <ColorField
                  value={cssHex(solid?.sideBack ?? solid?.side ?? (c.kind === 'title' ? c.style.color : c.kind === 'shape' ? c.shape.color : '#9aa3ad'))}
                  title="Escolher a cor do fundo da lateral"
                  onCommit={(sideBack) => setSolid({ sideBack, depth: solid && solid.depth > 0 ? solid.depth : DEFAULT_SOLID.depth }, 'Degradê da lateral')}
                />
              </div>
              <div className="axis-row" style={{ flexWrap: 'wrap', rowGap: 6 }}>
                {MATERIALS_3D.map((m) => (
                  <button key={m} className={`btn small ${solid && solid.depth > 0 && solid.material === m ? 'on' : ''}`} onClick={() => setSolid({ material: m, depth: solid && solid.depth > 0 ? solid.depth : DEFAULT_SOLID.depth }, MATERIAL_LABEL[m])} title={MATERIAL_TITLE[m]} data-testid={`material-${m}`}>
                    {MATERIAL_LABEL[m]}
                  </button>
                ))}
                <button className={`btn small ghost ${more ? 'on' : ''}`} style={{ marginLeft: 'auto' }} onClick={() => setMore(!more)} data-testid="props-more">
                  Mais {more ? '▾' : '▸'}
                </button>
              </div>
            </>
          )}
          {!solidKind && (
            <div className="axis-row">
              <span className="grow" />
              <button className={`btn small ghost ${more ? 'on' : ''}`} onClick={() => setMore(!more)} data-testid="props-more">
                Mais {more ? '▾' : '▸'}
              </button>
            </div>
          )}
          {more && (
            <div className="motion-more" data-testid="props-more-panel">
              {c.kind !== 'camera' && (
                <div className="field">
                  <label>Opacidade</label>
                  <div className="row">
                    <NumberField value={Math.round(v('opacity') * 100)} min={0} max={100} step={1} digits={0} onCommit={(o) => put({ opacity: o / 100 }, 'Opacidade')} />
                    <GroupDiamond clip={c} props={['opacity']} time={t} label="opacidade" />
                  </div>
                </div>
              )}
              {c.kind === 'title' && (
                <>
                  <div className="field" style={{ gridTemplateColumns: '1fr' }}>
                    <TextField multiline value={c.text} onCommit={(text) => run([{ op: 'updateClip', clipId: c.id, set: { text } }], 'Editar texto')} />
                  </div>
                  <div className="field font-field">
                    <label>Fonte</label>
                    <FontPicker value={c.style.fontFamily} onPick={(f) => run([{ op: 'updateClip', clipId: c.id, set: { style: fontChange(c.style, f) } }], `Fonte: ${f}`)} />
                  </div>
                  <div className="field">
                    <label>Letra</label>
                    <NumberField value={c.style.fontSize} min={8} max={FONT_SIZE_MAX} step={1} digits={0} onCommit={(fontSize) => run([{ op: 'updateClip', clipId: c.id, set: { style: { fontSize } } }], 'Tamanho da letra')} />
                  </div>
                  <div className="field">
                    <label>Cor</label>
                    <ColorField value={c.style.color} onCommit={(color) => run([{ op: 'updateClip', clipId: c.id, set: { style: { color } } }], 'Cor do texto')} />
                  </div>
                </>
              )}
              {c.kind === 'shape' && !isGroup(c) && <ShapeSection clip={c} time={t} project={session.view} />}
              {(c.kind === 'shape' || c.kind === 'title') && <AnchorField clip={c} time={t} />}
              {spatial && (
                <div className="field">
                  <label title="A camada anda e gira junto com a outra (como pendurada nela)">Seguir</label>
                  <select
                    className="input"
                    value={parentId}
                    onChange={(e) => run([{ op: 'updateClip', clipId: c.id, set: { parentId: e.target.value || null } }], e.target.value ? 'Seguir camada' : 'Soltar camada')}
                    data-testid="props-parent"
                  >
                    <option value="">Nenhuma</option>
                    {parents.map((o) => (
                      <option key={o.id} value={o.id}>
                        {clipLabel(o)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {in3D(c) && c.kind !== 'camera' && (
                <div className="field" title="Ligada, a camada aparece como se estivesse no meio do quadro, onde quer que esteja: virada 50°, ela fica igual no canto e no centro. Desligada, a câmera a vê de lado quando ela está longe do meio.">
                  <label>Perspectiva própria</label>
                  <button
                    className={`btn small ${(c as Layer3DClip).ownPerspective ? 'on' : ''}`}
                    aria-pressed={!!(c as Layer3DClip).ownPerspective}
                    onClick={() => run([{ op: 'updateClip', clipId: c.id, set: { ownPerspective: !(c as Layer3DClip).ownPerspective } }], 'Perspectiva própria')}
                    data-testid="own-perspective"
                  >
                    {(c as Layer3DClip).ownPerspective ? 'Sim' : 'Não'}
                  </button>
                </div>
              )}
              {in3D(c) && (
                <div className="field">
                  <label>Plano</label>
                  <button className="btn small ghost" onClick={() => run([{ op: 'updateClip', clipId: c.id, set: { threeD: false } }], 'Desligar o 3D')}>
                    Desligar o 3D
                  </button>
                </div>
              )}
              {presets.length > 0 && (
                <div className="motion-anims">
                  <h4>Animações prontas</h4>
                  <AnimationGallery clip={c} />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------- 2 e 3. vistas e gizmo ----------

/** `now`: os números do último movimento (soltar pode vir antes de a tela redesenhar com eles). */
type Drag = { now?: Record<string, number> } & (
  | { mode: 'axis'; axis: 'x' | 'y' | 'z'; clipId: string; sx: number; sy: number; g: Gizmo; base: Record<string, number> }
  | { mode: 'ring'; clipId: string; sx: number; sy: number; ppd: number; base: Record<string, number> }
  | { mode: 'body'; clipId: string; sx: number; sy: number; ppu: number; flat: boolean; base: Record<string, number> }
);

function useFit(ref: React.RefObject<HTMLElement>, aspect: number): { w: number; h: number } {
  const [box, setBox] = useState({ w: 320, h: 180 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const h = Math.max(40, Math.min(r.height, r.width / aspect));
      setBox({ w: Math.floor(h * aspect), h: Math.floor(h) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [aspect]);
  return box;
}

const ORTHO_BG = 0x12151a;

function Viewport({ project: p, base, selected, time: t, playing, setLive }: { project: Project; base: Project; selected?: Clip; time: number; playing: boolean; setLive: (l: Live) => void }) {
  const { width: W, height: H } = p.settings;
  const [kind, setKind] = useState<ViewKind>('camera');
  const [quality, setQuality] = useState<'rapida' | 'completa'>('rapida');
  const [zoom, setZoom] = useState(1);
  // O enquadramento das vistas de fora fica parado enquanto se mexe (refaz ao trocar de vista ou em "Enquadrar").
  const [fitKey, setFitKey] = useState(0);
  const [ortho, setOrtho] = useState<EditView | null>(null);
  useEffect(() => {
    setOrtho(kind === 'camera' ? null : orthoView(kind, base, fitPoints(base, playback.get().time)));
    setZoom(1);
  }, [kind, fitKey, W, H]);
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useFit(holder, W / H);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const k = Math.min(1, (box.w * dpr) / W) * (quality === 'rapida' ? 0.5 : 1);
  const cw = Math.max(1, Math.round(W * k));
  const ch = Math.max(1, Math.round(H * k));
  const view: EditView | null = kind === 'camera' ? { kind, camera: cameraAt(p, t) } : ortho && { ...ortho, orthoHeight: ortho.orthoHeight! / zoom };
  const proj = view ? projector(view, W, H, cw, ch) : null;
  const [tick, setTick] = useState(0);
  useEffect(() => onPreviewDrawn(() => setTick((n) => n + 1)), []);
  useEffect(() => imagePool.onLoad(() => setTick((n) => n + 1)), []);
  useNo3D();
  useCutoutImages();
  useEraseImages();
  // Tocando: redesenha a cada quadro da tela (os vídeos andam pela prévia escondida).
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const loop = () => {
      setTick((n) => n + 1);
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [playing]);

  useEffect(() => {
    const cv = canvas.current;
    const pool = previewPool.current;
    if (!cv || !pool || !view) return;
    if (cv.width !== cw || cv.height !== ch) {
      cv.width = cw;
      cv.height = ch;
    }
    const ctx = cv.getContext('2d')!;
    const time = playing ? playback.get().time : t;
    const { close, ...frames } = playing ? liveFrames(pool, p, time) : { getVideoFrame: (c: VideoClip) => pool.frame(c), close: () => undefined, shownTime: undefined };
    const opts = { ...frames, getImage: imageGetter(p), scale: k, colorize, transition, scene3d, effect };
    if (view.kind === 'camera') {
      renderFrame(ctx, p, time, opts);
      close();
      return;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#12151a';
    ctx.fillRect(0, 0, cw, ch);
    const img = scene3dPass.render(sceneAt(p, time, layers3D(p, time), undefined, null, opts.shownTime), cw, ch, sceneSource(p, time, opts, k), k, {
      camera: view.camera,
      orthoHeight: view.orthoHeight,
      grid: true,
      frame: true,
      sceneCamera: cameraAt(p, time),
      background: ORTHO_BG,
    });
    if (img) ctx.drawImage(img, 0, 0);
    close();
  });
  void tick;

  // O gizmo e o contorno da camada escolhida (com o projeto ao vivo).
  const spatialSel = selected && isSpatial(selected) ? (selected as Layer3DClip | CameraClip) : null;
  const lookingThrough = kind === 'camera' && selected?.kind === 'camera';
  const flatAway = kind !== 'camera' && !!selected && selected.kind !== 'camera' && selected.kind !== 'audio' && !isSpatial(selected);
  const g = proj && view && spatialSel && !lookingThrough && (isActiveAt(spatialSel, t) || spatialSel.kind === 'camera') ? gizmoFor(view, proj, originOf(p, spatialSel, t), 72 * (cw / Math.max(1, box.w))) : null;
  let outline: string | null = null;
  if (proj && selected && isActiveAt(selected, t) && selected.kind !== 'camera') {
    if (in3D(selected)) {
      const q = quadIn(p, selected as Layer3DClip, t, proj);
      if (q) outline = q.map((v) => `${v.x},${v.y}`).join(' ');
    } else if (kind === 'camera') {
      const r = flatRect(p, selected, t);
      // A camada plana girada (Giro da tela Editar): o contorno gira junto, em volta do meio dela.
      const turn = (flatTurn(settled(p, selected, t).c, t) * Math.PI) / 180;
      const corner = (x: number, y: number) => {
        const dx = x - (r!.x + r!.w / 2);
        const dy = y - (r!.y + r!.h / 2);
        return `${(r!.x + r!.w / 2 + dx * Math.cos(turn) - dy * Math.sin(turn)) * k},${(r!.y + r!.h / 2 + dx * Math.sin(turn) + dy * Math.cos(turn)) * k}`;
      };
      if (r) outline = [corner(r.x, r.y), corner(r.x + r.w, r.y), corner(r.x + r.w, r.y + r.h), corner(r.x, r.y + r.h)].join(' ');
    }
  }

  const drag = useRef<Drag | null>(null);
  const toCanvas = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * cw, y: ((e.clientY - r.top) / r.height) * ch };
  };
  const baseValues = (c: Clip, props: string[]) => Object.fromEntries(props.map((n) => [n, evalClipProp(c, n, t)]));

  const startGizmo = (e: React.PointerEvent, mode: 'axis' | 'ring', axis?: 'x' | 'y' | 'z') => {
    if (!spatialSel || !g) return;
    e.stopPropagation();
    const c = findClip(base, spatialSel.id)!;
    const pt = toCanvas(e);
    drag.current =
      mode === 'axis'
        ? { mode, axis: axis!, clipId: c.id, sx: pt.x, sy: pt.y, g, base: baseValues(c, ['x', 'y', 'z']) }
        : { mode, clipId: c.id, sx: pt.x, sy: pt.y, ppd: (cw / Math.max(1, box.w)) * 1.6, base: baseValues(c, ['rotX', 'rotY']) };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  const onDown = (e: React.PointerEvent) => {
    if (!proj || !view) return;
    const pt = toCanvas(e);
    let hit: Clip | null = null;
    if (kind === 'camera') {
      const { frames, images } = sources(base);
      hit = hitTest(measureCtx(), base, t, pt.x / k, pt.y / k, frames, images);
    } else {
      // De fora: a câmera (perto do corpo dela) ou a camada 3D mais perto de quem olha.
      const cam = cameraAt(base, t);
      const cb = proj(apply(cam.world, [0, 0, 0]));
      if (cam.clip && cb && Math.hypot(cb.x - pt.x, cb.y - pt.y) < 18 * (cw / Math.max(1, box.w))) hit = cam.clip;
      else {
        let best = Infinity;
        for (const c of layers3D(base, t)) {
          const q = quadIn(base, c, t, proj);
          if (!q || !insideQuad(q, pt.x, pt.y)) continue;
          const d = q.reduce((a, b) => a + b.depth, 0) / 4;
          if (d < best) (best = d), (hit = c);
        }
      }
    }
    if (!hit) {
      session.setSelection({ clipIds: [] });
      return;
    }
    session.setSelection({ clipIds: [hit.id] });
    if (base.tracks.find((tr) => tr.id === hit!.trackId)?.locked) return;
    const flat = !isSpatial(hit);
    if (flat && kind !== 'camera') return;
    const ppu = flat ? k : pixelsPerUnit(view, proj, originOf(base, hit as Layer3DClip, t));
    drag.current = { mode: 'body', clipId: hit.id, sx: pt.x, sy: pt.y, ppu, flat, base: baseValues(hit, flat ? ['x', 'y'] : ['x', 'y', 'z']) };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !view) return;
    const pt = toCanvas(e);
    const dx = pt.x - d.sx;
    const dy = pt.y - d.sy;
    const c = findClip(base, d.clipId);
    if (!c) return;
    const move = (values: Record<string, number>) => {
      d.now = values;
      setLive({ clipId: c.id, values });
    };
    if (d.mode === 'ring') {
      const r = ringRotation(dx, dy, d.ppd);
      return move({ rotY: Math.round(d.base.rotY + r.rotY), rotX: Math.round(d.base.rotX + r.rotX) });
    }
    if (d.mode === 'body' && d.flat) return move({ x: Math.round(d.base.x + dx / k), y: Math.round(d.base.y + dy / k) });
    let world: Vec3;
    if (d.mode === 'axis') {
      const tip = d.g.axes[d.axis];
      if (!tip) return;
      const a = axisAmount(d.g.o, tip, d.g.length, dx, dy);
      world = d.axis === 'x' ? [a, 0, 0] : d.axis === 'y' ? [0, a, 0] : [0, 0, a];
    } else world = screenDragDelta(view, d.ppu, dx, dy);
    const pd = worldToPropDelta(base, c as Layer3DClip | CameraClip, t, world);
    move({ x: Math.round(d.base.x + pd.x), y: Math.round(d.base.y + pd.y), z: Math.round(d.base.z + pd.z) });
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const c = findClip(base, d.clipId);
    if (!c) return setLive(null);
    const values: Record<string, number> = {};
    for (const [n, now] of Object.entries(d.now ?? {})) if (Math.abs(now - d.base[n]) > 1e-6) values[n] = now;
    if (!Object.keys(values).length) return setLive(null);
    // O sparse "z" só vale com o 3D ligado (a camada plana não tem Z).
    if (!isSpatial(c)) delete values.z;
    if (!run(valueOps(c, values, t), d.mode === 'ring' ? 'Girar' : 'Mover no 3D')) setLive(null);
  };

  const label = (axis: 'x' | 'y' | 'z') => axis.toUpperCase();
  return (
    <section className="panel motion-view" data-testid="motion-view">
      <div className="motion-viewbar">
        {VIEWS.map((v) => (
          <button key={v} className={`chip-btn ${kind === v ? 'on' : ''}`} onClick={() => setKind(v)} data-testid={`view-${v}`}>
            {VIEW_LABEL[v]}
          </button>
        ))}
        {kind !== 'camera' && (
          <button className="btn small ghost" title="Enquadrar tudo de novo (o quadro, as camadas e a câmera)" onClick={() => setFitKey((n) => n + 1)}>
            Enquadrar
          </button>
        )}
        <span className="grow" />
        <label className="quality" title="Rápida desenha a vista em metade dos pixels (a exportação é sempre completa)">
          Prévia:
          <select className="input" value={quality} onChange={(e) => setQuality(e.target.value as 'rapida' | 'completa')} data-testid="motion-quality">
            <option value="rapida">Rápida</option>
            <option value="completa">Completa</option>
          </select>
        </label>
      </div>
      <div
        className="motion-stage"
        ref={holder}
        onPointerDownCapture={pauseToEdit}
        onWheel={(e) => {
          if (kind === 'camera') return;
          setZoom((z) => Math.min(20, Math.max(0.1, z * (e.deltaY > 0 ? 1 / 1.15 : 1.15))));
        }}
      >
        <div className="motion-canvas" style={{ width: box.w, height: box.h }}>
          <canvas ref={canvas} style={{ width: box.w, height: box.h }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} data-testid="motion-canvas" />
          <svg className="motion-overlay" viewBox={`0 0 ${cw} ${ch}`} width={box.w} height={box.h} onPointerMove={onMove} onPointerUp={onUp}>
            {outline && <polygon className="sel-outline" points={outline} style={{ strokeWidth: 1.5 * (cw / box.w) }} />}
            {g && (
              <g className="gizmo" style={{ strokeWidth: 3 * (cw / box.w) }} data-testid="gizmo">
                <ellipse className="ring" cx={g.o.x} cy={g.o.y} rx={g.ring.rx} ry={g.ring.ry} onPointerDown={(e) => startGizmo(e, 'ring')} data-testid="gizmo-ring">
                  <title>Arraste para girar: para os lados gira em Y, para cima e para baixo em X</title>
                </ellipse>
                <ellipse className="ring-hit" cx={g.o.x} cy={g.o.y} rx={g.ring.rx} ry={g.ring.ry} onPointerDown={(e) => startGizmo(e, 'ring')} />
                {(['x', 'y', 'z'] as const).map((a) => {
                  const tip = g.axes[a];
                  if (!tip) return null;
                  const dx = tip.x - g.o.x;
                  const dy = tip.y - g.o.y;
                  const len = Math.hypot(dx, dy);
                  const ux = dx / len;
                  const uy = dy / len;
                  const s = 9 * (cw / box.w);
                  const head = `${tip.x + ux * s},${tip.y + uy * s} ${tip.x - uy * s * 0.6},${tip.y + ux * s * 0.6} ${tip.x + uy * s * 0.6},${tip.y - ux * s * 0.6}`;
                  return (
                    <g key={a} className={`axis ax-${a}`} onPointerDown={(e) => startGizmo(e, 'axis', a)} data-testid={`gizmo-${a}`}>
                      <line className="hit" x1={g.o.x} y1={g.o.y} x2={tip.x} y2={tip.y} />
                      <line x1={g.o.x} y1={g.o.y} x2={tip.x} y2={tip.y} />
                      <polygon points={head} />
                      <text x={tip.x + ux * s * 2.2} y={tip.y + uy * s * 2.2} style={{ fontSize: 13 * (cw / box.w) }}>
                        {label(a)}
                      </text>
                    </g>
                  );
                })}
                <circle cx={g.o.x} cy={g.o.y} r={4 * (cw / box.w)} className="center" />
              </g>
            )}
          </svg>
          {flatAway && (
            <div className="motion-note" data-testid="motion-flat-note">
              {clipLabel(selected!)} é uma camada plana: ela só aparece na vista Câmera. Ligue o 3D dela (no painel ao lado) para vê-la no espaço.
            </div>
          )}
          {lookingThrough && <div className="motion-note">Você está olhando pela câmera: mexa nela em Frente, Topo ou Lado, ou pelos campos ao lado.</div>}
          <No3DNote project={p} style={{ left: 10, right: 10, bottom: 10 }} />
        </div>
      </div>
      <Transport project={p} time={t} playing={playing} selected={selected} />
    </section>
  );
}

/**
 * Tocar e andar no projeto (a tela não tem a linha do tempo da Editar). Embaixo da barrinha, onde a camada escolhida
 * começa e termina e os pontos de animação dela (clicar num leva a agulha até ele).
 */
function Transport({ project: p, time: t, playing, selected }: { project: Project; time: number; playing: boolean; selected?: Clip }) {
  const total = projectDuration(p);
  const span = Math.max(0.01, total);
  const pct = (x: number) => `${(Math.min(Math.max(x, 0), span) / span) * 100}%`;
  const keyTimes = selected ? [...new Set(Object.values(selected.props).flatMap((ap) => ap.keyframes.map((k) => Math.round((selected.start + k.t) * 1000) / 1000)))] : [];
  return (
    <div className="motion-transport">
      <button className="btn ghost icon" title="Tocar ou pausar (Espaço)" onClick={() => togglePlay()} data-testid="motion-play">
        {playing ? Icon.pause : Icon.play}
      </button>
      <div className="scrub-wrap">
        <input
          type="range"
          className="scrub"
          min={0}
          max={span}
          step={1 / p.settings.fps}
          value={Math.min(t, total)}
          onChange={(e) => playback.seek(Number(e.target.value))}
          aria-label="Agulha"
        />
        {selected && selected.kind !== 'audio' && (
          <div className="scrub-marks" data-testid="motion-scrub-marks">
            <i className="clip-span" style={{ left: pct(selected.start), width: `${(Math.min(selected.duration, span - selected.start) / span) * 100}%` }} title={`${clipLabel(selected)}: ${fmtTime(selected.start)} a ${fmtTime(selected.start + selected.duration)}`} />
            {keyTimes.map((at) => (
              <button
                key={at}
                className="scrub-key"
                style={{ left: pct(at) }}
                title={`Ponto de animação em ${fmtTime(at)}: clique para ir até ele`}
                onClick={() => {
                  pauseToEdit();
                  playback.seek(at);
                }}
              />
            ))}
          </div>
        )}
      </div>
      <span className="time">
        {fmtTime(t)} / {fmtTime(total)}
      </span>
    </div>
  );
}

// ---------- 5. keyframes ----------

type Row = { clip: Clip; prop: string; label: string };

function keyRows(p: Project, c: Clip | undefined, t: number): Row[] {
  const rows: Row[] = [];
  const animated = (x: Clip) => Object.entries(x.props).filter(([, ap]) => ap.keyframes.length).map(([prop]) => prop);
  if (c) for (const prop of animated(c)) rows.push({ clip: c, prop, label: propDef(prop)?.label ?? prop });
  // A câmera que vale agora também (como no desenho: "Câmera · zoom").
  const cam = cameraAt(p, t).clip;
  if (cam && cam.id !== c?.id) for (const prop of animated(cam)) rows.push({ clip: cam, prop, label: `${clipLabel(cam)} · ${(propDef(prop)?.label ?? prop).toLowerCase()}` });
  return rows;
}

const ROW_COLORS = ['#7cc4ff', '#ff8a7a', '#8be28b', '#f5c542', '#c79bff', '#5fe0d0', '#ffa94d', '#e6e6e6'];

function KeyframesPanel({ project: p, clip: c, time: t }: { project: Project; clip?: Clip; time: number }) {
  const s = useSession();
  const [mode, setMode] = useState<'lista' | 'curvas'>('lista');
  const rows = keyRows(p, c, t);
  const range = c ? { t0: c.start, t1: c.start + c.duration } : { t0: 0, t1: Math.max(1, projectDuration(p)) };
  const selKf = s.selection.keyframe;
  const selRow = selKf && rows.find((r) => r.clip.id === selKf.clipId && r.prop === selKf.prop);
  const selK = selRow && selRow.clip.props[selRow.prop]?.keyframes.find((k) => k.id === selKf!.keyframeId);
  // Sem ponto escolhido, a curva vale para todos os pontos da camada.
  const applyEase = (change: { ease: Easing } | { curve: Curve }, label: string) => {
    if (!c) return;
    const ops = Object.entries(c.props).flatMap(([prop, ap]) => ap.keyframes.map((k) => ({ op: 'setKeyframe' as const, clipId: c.id, prop, keyframeId: k.id, t: k.t, v: k.v, ...change })));
    if (ops.length) run(ops, `Curva de todos: ${label}`);
    else showToast('Esta camada ainda não tem pontos: use o losango ao lado de Posição, Giro ou Tamanho.');
  };
  const firstK = c && Object.values(c.props).flatMap((ap) => ap.keyframes)[0];
  return (
    <section className="panel motion-keys" data-testid="motion-keys" onPointerDownCapture={pauseToEdit} onFocusCapture={pauseToEdit}>
      <div className="motion-keybar">
        <strong>Keyframes</strong>
        <button className={`chip-btn ${mode === 'lista' ? 'on' : ''}`} onClick={() => setMode('lista')} data-testid="keys-list">
          Lista
        </button>
        <button className={`chip-btn ${mode === 'curvas' ? 'on' : ''}`} onClick={() => setMode('curvas')} data-testid="keys-curves">
          Curvas
        </button>
        <span className="hint" title={selK ? 'Curva do trecho do ponto escolhido' : 'Sem ponto escolhido, vale para todos os pontos da camada'}>
          Curva{selK ? '' : ' (todos)'}:
        </span>
        {selRow && selK ? (
          <SegmentCurvePicker clip={selRow.clip} prop={selRow.prop} keyframeId={selK.id} up />
        ) : (
          <CurvePicker
            value={firstK ?? { ease: 'easeInOut' }}
            up
            disabled={!c}
            scope="todos os pontos da camada"
            onPick={(ease, label) => applyEase({ ease }, label)}
            onCurve={(curve) => applyEase({ curve }, 'personalizada')}
          />
        )}
      </div>
      {rows.length === 0 ? (
        <div className="empty">
          {c
            ? 'Sem animação. Clique num losango ◆ ao lado de Posição, Giro ou Tamanho, ou use uma animação pronta em "Mais".'
            : 'Escolha uma camada. Se ela não está na lista, ela está em outro tempo: use "Todas", no alto da lista de camadas.'}
        </div>
      ) : mode === 'lista' ? (
        <KeyList project={p} rows={rows} range={range} time={t} />
      ) : (
        <KeyCurves project={p} rows={rows.filter((r) => !propDef(r.prop)?.rgb)} range={range} time={t} />
      )}
    </section>
  );
}

type KDrag = { clipId: string; prop: string; keyframeId: string; t0: number; v0: number; sx: number; sy: number; w: number; h: number; dt: number; dv: number; span: number; moved: boolean };

function timeTicks(t0: number, t1: number): number[] {
  const span = t1 - t0;
  const step = span > 30 ? 5 : span > 12 ? 2 : span > 5 ? 1 : 0.5;
  const out: number[] = [];
  for (let x = Math.ceil(t0 / step) * step; x <= t1 + 1e-9; x += step) out.push(Math.round(x * 1000) / 1000);
  return out;
}

function selectKey(r: Row, id: string, at: number) {
  session.setSelection({ clipIds: session.selection.clipIds, keyframe: { clipId: r.clip.id, prop: r.prop, keyframeId: id } });
  playback.seek(at);
}

function commitKeyDrag(d: KDrag, rows: Row[]) {
  const r = rows.find((x) => x.clip.id === d.clipId && x.prop === d.prop);
  const k = r?.clip.props[d.prop]?.keyframes.find((x) => x.id === d.keyframeId);
  if (!r || !k) return;
  const def = propDef(d.prop);
  const t = Math.min(r.clip.duration, Math.max(0, Math.round((d.t0 + d.dt) * 1000) / 1000));
  const v = Math.min(def?.max ?? Infinity, Math.max(def?.min ?? -Infinity, Math.round((d.v0 + d.dv) * 1000) / 1000));
  if (Math.abs(t - k.t) < 1e-6 && Math.abs(v - k.v) < 1e-9) return;
  run([{ op: 'setKeyframe', clipId: d.clipId, prop: d.prop, keyframeId: k.id, t, v }], 'Mover ponto');
  playback.seek(r.clip.start + t);
}

function KeyList({ project: p, rows, range, time }: { project: Project; rows: Row[]; range: { t0: number; t1: number }; time: number }) {
  const s = useSession();
  const [drag, setDrag] = useState<KDrag | null>(null);
  const span = Math.max(0.01, range.t1 - range.t0);
  const pct = (at: number) => `${((at - range.t0) / span) * 100}%`;
  const seek = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    playback.seek(range.t0 + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * span);
  };
  void p;
  return (
    <div className="key-list" data-testid="key-list">
      <div className="key-row ruler-row">
        <span />
        <div className="key-track ruler" onPointerDown={seek}>
          {timeTicks(range.t0, range.t1).map((x) => (
            <i key={x} style={{ left: pct(x) }}>
              {fmtTime(x)}
            </i>
          ))}
          <b className="needle" style={{ left: pct(time) }} />
        </div>
      </div>
      {rows.map((r) => {
        const kfs = r.clip.props[r.prop].keyframes;
        const at = (k: { id: string; t: number }) => r.clip.start + k.t + (drag && drag.keyframeId === k.id ? drag.dt : 0);
        const first = Math.min(...kfs.map(at));
        const last = Math.max(...kfs.map(at));
        return (
          <div className="key-row" key={`${r.clip.id}-${r.prop}`}>
            <span className="key-label">
              <span className="dia small" /> {r.label}
            </span>
            <div className="key-track" onPointerDown={seek}>
              <i className="span" style={{ left: pct(first), width: `${((last - first) / span) * 100}%` }} />
              {kfs.map((k) => {
                const sel = s.selection.keyframe?.keyframeId === k.id;
                return (
                  <button
                    key={k.id}
                    className={`key ${sel ? 'sel' : ''}`}
                    style={{ left: pct(at(k)) }}
                    title={`${fmtTime(r.clip.start + k.t)} · ${propDef(r.prop)?.rgb ? numToColor(k.v) : Math.round(k.v * 100) / 100}`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      const track = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                      selectKey(r, k.id, r.clip.start + k.t);
                      setDrag({ clipId: r.clip.id, prop: r.prop, keyframeId: k.id, t0: k.t, v0: k.v, sx: e.clientX, sy: e.clientY, w: track.width, h: 1, dt: 0, dv: 0, span, moved: false });
                      (e.currentTarget as Element).setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                      if (!drag || drag.keyframeId !== k.id) return;
                      const dt = ((e.clientX - drag.sx) / drag.w) * drag.span;
                      setDrag({ ...drag, dt, moved: drag.moved || Math.abs(e.clientX - drag.sx) > 2 });
                    }}
                    onPointerUp={() => {
                      if (drag?.moved) commitKeyDrag(drag, rows);
                      setDrag(null);
                    }}
                    data-testid="key"
                  />
                );
              })}
              <b className="needle" style={{ left: pct(time) }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Curvas: o valor de cada propriedade no tempo (cada uma na sua escala), com os pontos para arrastar. */
function KeyCurves({ project: p, rows, range, time }: { project: Project; rows: Row[]; range: { t0: number; t1: number }; time: number }) {
  const s = useSession();
  const holder = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 150 });
  const [drag, setDrag] = useState<KDrag | null>(null);
  // Alça da curva do ponto escolhido sendo arrastada (a curva do trecho muda ao vivo).
  const [hdrag, setHdrag] = useState<{ which: 0 | 1; keyframeId: string; c: Curve } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const el = holder.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(100, r.width), h: Math.max(60, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const span = Math.max(0.01, range.t1 - range.t0);
  const pad = 14;
  const X = (at: number) => pad + ((at - range.t0) / span) * (size.w - pad * 2);
  // A escala de cada linha: do menor ao maior valor dela (os pontos e a curva), com folga.
  const scales = rows.map((r) => {
    const c = findClip(p, r.clip.id) ?? r.clip;
    const vals: number[] = [];
    for (let i = 0; i <= 60; i++) vals.push(evalClipProp(c, r.prop, range.t0 + (i / 60) * span));
    for (const k of c.props[r.prop].keyframes) vals.push(k.v);
    // As alças do ponto escolhido também cabem no gráfico (as gravadas: durante o arrasto a escala fica parada).
    const sel = s.selection.keyframe;
    if (sel && sel.clipId === c.id && sel.prop === r.prop) {
      const segment = keyframeSegment(c.props[r.prop].keyframes, sel.keyframeId);
      if (segment && segment.from.ease !== 'hold') {
        const { from, to } = segment;
        const h = handlesOf(from);
        vals.push(from.v + h[1] * (to.v - from.v), from.v + h[3] * (to.v - from.v));
      }
    }
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (hi - lo < 1e-6) (lo -= 1), (hi += 1);
    const m = (hi - lo) * 0.12;
    return { lo: lo - m, hi: hi + m, c };
  });
  const Y = (i: number, v: number) => {
    const { lo, hi } = scales[i];
    return size.h - pad - ((v - lo) / (hi - lo)) * (size.h - pad * 2);
  };
  const shownValue = (i: number, k: { id: string; t: number; v: number }) => (drag && drag.keyframeId === k.id ? { t: k.t + drag.dt, v: k.v + drag.dv } : { t: k.t, v: k.v });
  // As alças mostram o mesmo trecho do seletor. Sem mudança de valor, o trecho fica plano no gráfico.
  const curveHandles = (i: number, r: Row, c: Clip, kfs: Keyframe[], color: string) => {
    const sel = s.selection.keyframe;
    if (drag || !sel || sel.clipId !== c.id || sel.prop !== r.prop) return null;
    const segment = keyframeSegment(kfs, sel.keyframeId);
    if (!segment) return null;
    const { from: k, to: kn } = segment;
    if (Math.abs(kn.v - k.v) < 1e-9 || k.ease === 'hold') return null;
    const dt = kn.t - k.t;
    const dv = kn.v - k.v;
    const h = hdrag?.keyframeId === k.id ? hdrag.c : handlesOf(k);
    const P = (x: number, y: number) => [X(c.start + k.t + x * dt), Y(i, k.v + y * dv)];
    const [ax, ay] = P(0, 0);
    const [bx, by] = P(1, 1);
    const [h1x, h1y] = P(h[0], h[1]);
    const [h2x, h2y] = P(h[2], h[3]);
    const knob = (which: 0 | 1, x: number, y: number) => (
      <circle
        className="chandle"
        cx={x}
        cy={y}
        r={6}
        stroke={color}
        data-testid={which === 0 ? 'curve-key-handle-start' : 'curve-key-handle-end'}
        onPointerDown={(e) => {
          e.stopPropagation();
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          setHdrag({ which, keyframeId: k.id, c: [...h] as Curve });
        }}
        onPointerMove={(e) => {
          if (!hdrag || hdrag.which !== which || !svgRef.current) return;
          const rect = svgRef.current.getBoundingClientRect();
          const { lo, hi } = scales[i];
          const at = range.t0 + ((e.clientX - rect.left - pad) / (size.w - pad * 2)) * span;
          const v = lo + ((size.h - pad - (e.clientY - rect.top)) / (size.h - pad * 2)) * (hi - lo);
          const nx = Math.round(Math.min(1, Math.max(0, (at - c.start - k.t) / dt)) * 100) / 100;
          const ny = Math.round(Math.min(CURVE_Y_MAX, Math.max(CURVE_Y_MIN, (v - k.v) / dv)) * 100) / 100;
          const n = [...hdrag.c] as Curve;
          if (which === 0) (n[0] = nx), (n[1] = ny);
          else (n[2] = nx), (n[3] = ny);
          setHdrag({ ...hdrag, c: n });
        }}
        onPointerUp={() => {
          if (hdrag) {
            const orig = c.props[r.prop].keyframes.find((o) => o.id === k.id);
            if (orig) run([{ op: 'setKeyframe', clipId: c.id, prop: r.prop, keyframeId: k.id, t: orig.t, v: orig.v, curve: hdrag.c }], 'Curva: personalizada');
          }
          setHdrag(null);
        }}
      />
    );
    return (
      <g className="curve-handles">
        <line className="carm" x1={ax} y1={ay} x2={h1x} y2={h1y} stroke={color} />
        <line className="carm" x1={bx} y1={by} x2={h2x} y2={h2y} stroke={color} />
        {knob(0, h1x, h1y)}
        {knob(1, h2x, h2y)}
      </g>
    );
  };
  return (
    <div className="key-curves" ref={holder} data-testid="key-curves">
      <svg width={size.w} height={size.h} ref={svgRef}>
        {timeTicks(range.t0, range.t1).map((x) => (
          <g key={x}>
            <line className="grid" x1={X(x)} x2={X(x)} y1={0} y2={size.h} />
            <text className="tick" x={X(x) + 3} y={11}>
              {fmtTime(x)}
            </text>
          </g>
        ))}
        {rows.map((r, i) => {
          const { c } = scales[i];
          // Com um ponto sendo arrastado, a curva mostra a posição nova já.
          const kfs = c.props[r.prop].keyframes.map((k) => ({ ...k, ...shownValue(i, k), ...(hdrag?.keyframeId === k.id ? { ease: 'custom' as const, curve: hdrag.c } : {}) }));
          const ordered = drag ? sortedKeyframes(kfs) : kfs;
          const tmp = { ...c, props: { ...c.props, [r.prop]: { ...c.props[r.prop], keyframes: ordered } } } as Clip;
          const pts: string[] = [];
          for (let j = 0; j <= 120; j++) {
            const at = range.t0 + (j / 120) * span;
            pts.push(`${X(at)},${Y(i, evalClipProp(tmp, r.prop, at))}`);
          }
          const color = ROW_COLORS[i % ROW_COLORS.length];
          return (
            <g key={`${r.clip.id}-${r.prop}`}>
              <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={2} />
              <text x={size.w - pad} y={28 + i * 14} textAnchor="end" fill={color} className="legend">
                {r.label}
              </text>
              {kfs.map((k) => {
                const sel = s.selection.keyframe?.keyframeId === k.id;
                const x = X(c.start + k.t);
                const y = Y(i, k.v);
                return (
                  <rect
                    key={k.id}
                    className={`ckey ${sel ? 'sel' : ''}`}
                    x={x - 5}
                    y={y - 5}
                    width={10}
                    height={10}
                    transform={`rotate(45 ${x} ${y})`}
                    fill={color}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      const orig = c.props[r.prop].keyframes.find((o) => o.id === k.id)!;
                      selectKey(r, k.id, c.start + orig.t);
                      const { lo, hi } = scales[i];
                      setDrag({ clipId: c.id, prop: r.prop, keyframeId: k.id, t0: orig.t, v0: orig.v, sx: e.clientX, sy: e.clientY, w: size.w - pad * 2, h: (size.h - pad * 2) / (hi - lo), dt: 0, dv: 0, span, moved: false });
                      (e.currentTarget as Element).setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                      if (!drag || drag.keyframeId !== k.id) return;
                      // Shift: só o valor (o tempo fica).
                      const dt = e.shiftKey ? 0 : ((e.clientX - drag.sx) / drag.w) * drag.span;
                      const dv = -(e.clientY - drag.sy) / drag.h;
                      setDrag({ ...drag, dt, dv, moved: drag.moved || Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 2 });
                    }}
                    onPointerUp={() => {
                      if (drag?.moved) commitKeyDrag(drag, rows);
                      setDrag(null);
                    }}
                    data-testid="curve-key"
                  />
                );
              })}
              {curveHandles(i, r, c, kfs, color)}
            </g>
          );
        })}
        <line className="needle" x1={X(time)} x2={X(time)} y1={0} y2={size.h} />
      </svg>
    </div>
  );
}

// ---------- teclado e ganchos para o teste ----------

/** Delete na tela Motion 3D: o ponto escolhido (só ele) ou a camada. */
export function motionDelete(): boolean {
  const sel = session.selection.keyframe;
  if (sel) {
    const c = findClip(session.view, sel.clipId);
    if (c?.props[sel.prop]?.keyframes.some((k) => k.id === sel.keyframeId)) {
      if (run([{ op: 'removeKeyframe', clipId: c.id, prop: sel.prop, keyframeId: sel.keyframeId }], 'Remover ponto')) session.setSelection({ clipIds: session.selection.clipIds });
      return true;
    }
  }
  return false;
}

/** Para o teste de ponta a ponta: o quadro da vista pela câmera e a situação do 3D. */
export const motionActions = {
  layers: () => motionLayers(session.view, playback.get().time, session.selection.clipIds[0]).map((c) => ({ id: c.id, kind: c.kind, label: clipLabel(c), threeD: isSpatial(c) })),
  available: () => scene3dPass.available(),
  lastPass: () => scene3dPass.last,
  /** Quantas camadas 3D a agulha tem e onde a câmera está (posição do corpo). */
  scene: () => {
    const p = session.view;
    const t = playback.get().time;
    const cam = cameraAt(p, t);
    return { layers: layers3D(p, t).map((c) => c.id), camera: apply(cam.world, [0, 0, 0]), camClip: cam.clip?.id ?? null };
  },
};

export type { ImageClip };

/** A lente da câmera: o que fica nítido, quanto o resto desfoca, e a neblina que cobre o que está longe. */
function LensFields({ clip: c, time: t, put }: { clip: CameraClip; time: number; put: (values: Record<string, number>, label: string) => void }) {
  const p = session.view;
  const v = (k: string) => evalClipProp(c, k, t);
  const layers = p.clips.filter((x): x is Layer3DClip => is3D(x) && !isGroup(x) && t >= x.start && t < x.start + x.duration);
  const row = (k: 'focus' | 'focusBlur' | 'fog' | 'fogFrom' | 'fogTo', label: string, unit: string, min: number, max: number, reset: number, title: string) => (
    <div className="axis-row lens-row" title={title}>
      <label>{label}</label>
      <div className="unit-field">
        <NumberField value={v(k)} min={min} max={max} step={1} digits={0} onCommit={(x) => put({ [k]: x }, label)} testId={`lens-${k}`} />
        <span>{unit}</span>
      </div>
      <ResetButton clip={c} values={{ [k]: reset }} time={t} label={label.toLowerCase()} />
      <GroupDiamond clip={c} props={[k]} time={t} label={label.toLowerCase()} />
    </div>
  );
  const blurOn = v('focusBlur') > 0 || !!c.props.focusBlur?.keyframes.length;
  const fogOn = v('fog') > 0 || !!c.props.fog?.keyframes.length;
  return (
    <>
      <h4 className="motion-sub" title="Como numa câmera de verdade: a camada na distância do foco fica nítida, e as mais perto ou mais longe desfocam">
        Foco
      </h4>
      {row('focusBlur', 'Desfoque', '%', 0, 300, 0, 'Quanto o que está fora do foco desfoca (0 = tudo nítido)')}
      {blurOn && (
        <>
          {row('focus', 'Foco no Z', 'px', -20000, 20000, 0, 'O Z que fica nítido')}
          {layers.length > 0 && (
            <select
              className="input"
              value=""
              title="Põe o foco na distância desta camada, na agulha. Com o ◆ do Foco ligado, vira um ponto: em outro tempo, escolha outra camada e o foco passa de uma para a outra."
              onChange={(e) => {
                const l = layers.find((x) => x.id === e.target.value);
                if (l) put({ focus: Math.round(focusFor(p, l, t)) }, `Focar em ${clipLabel(l) || 'camada'}`);
              }}
              data-testid="lens-focus-on"
            >
              <option value="">Focar numa camada...</option>
              {layers.map((l) => (
                <option key={l.id} value={l.id}>
                  {clipLabel(l) || l.id}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      <h4 className="motion-sub" title="Cobre com uma cor as camadas 3D que estão longe da câmera">
        Neblina
      </h4>
      {row('fog', 'Força', '%', 0, 100, 0, 'Quanto a neblina cobre a camada mais longe (0 = sem neblina)')}
      {fogOn && (
        <>
          {row('fogFrom', 'Começa no Z', 'px', -20000, 20000, 0, 'Mais perto que isto, sem neblina')}
          {row('fogTo', 'Cheia no Z', 'px', -20000, 20000, -3000, 'Daqui para longe, a neblina está inteira')}
          {c.fogColor ? (
            <LookRow clip={c} prop="fogColor" time={t} label="Cor" testId="look-fogColor" />
          ) : (
            <div className="axis-row lens-row">
              <label>Cor</label>
              <ColorField value={DEFAULT_FOG_COLOR} onCommit={(fogColor) => run([{ op: 'updateClip', clipId: c.id, set: { fogColor } }], 'Cor da neblina')} />
            </div>
          )}
        </>
      )}
    </>
  );
}
