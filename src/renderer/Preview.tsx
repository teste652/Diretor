import { dragToOwn, groupMembers, groupOf, isGroup, settled } from '../core/attach';
import { figureOf } from '../core/figureInfo';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { fontsReady, onFontsLoaded } from './fonts';
import { isLayer3DKind, type AnimProp, type Clip, type ImageClip, type Layer3DClip, type Project, type VideoClip, findClip, in3D, projectDuration } from '../core/model';
import type { Op } from '../core/operations';
import { lockAxis, SNAP_SCREEN_PX, snapAxis } from '../core/previewSnap';
import { AUTO_SETTLE_MS, type AutoLevel, EXACT_AFTER_MS, FpsMeter, fpsGrade, nextAutoLevel, type PreviewQuality, previewScale, quickScale, scaleLabel, TOO_SLOW } from '../core/previewQuality';
import { evalClipProp, flatTurn } from '../core/properties';
import { type RenderOptions, hitTest, hitTestAll, imageRect, isBackdrop, isActiveAt, layoutText, matteAt, planeRect, planeSize, renderFrame, shapeRect, sourceTime, videoRect, videosToShow } from '../core/render';
import type { VideoFrame } from '../core/render';
import { type ClipMask, isMaskKind, isPersonMatte, maskCount } from '../core/mask';
import { layerPlaneMap } from '../core/maskView';
import { type MaskLive, MaskOverlay } from './MaskOverlay';
import { propDef } from '../core/properties';
import { cameraAt, glueShift, planeMatrix, projectedQuad } from '../core/scene3d';
import { heldSourceTime, rampAt, transitionSpans } from '../core/transitions';
import { snapToFrame } from '../core/time';
import { GLCompositor } from './glCompositor';
import { colorize } from './colorPass';
import { transition } from './transitionPass';
import { effect } from './effectPass';
import { MissingNote } from './MissingFiles';
import { No3DNote } from './No3DNote';
import { scene3d, scene3dPass } from './scene3dPass';
import { pages, usePage } from './pages';
import { glueVideo } from '../core/glue';
import { GlueOverlay } from './GluePanel';
import { CutoutBrushOverlay } from './CutoutBrush';
import { ScenePickOverlay } from './StickPanel';
import { EdgeCheckOverlay } from './EdgeTools';
import { chosenFigure, JointOverlay } from './JointOverlay';
import { chosenLine, LineOverlay } from './LineOverlay';
import { cutouts } from './cutouts';
import { erases } from './erases';
import { imageGetter, imagePool, previewImageGetter } from './images';
import { audioEngine } from './audioEngine';
import { clipGain } from '../core/audio/plan';
import { proxies, useProxies } from './proxies';
import { useSettled } from './settled';
import { type CacheRange, renderCache, useRenderCache } from './renderCache';
import { previewStatus } from '../core/previewStatus';
import { useExportQueue } from './exportQueue';
import { fmtTime, frameAt, loopPlay, marks, maskBrush, maskEdit, nearestFrameTime, parseClock, pinFix, playback, session, setCompare, shownProject, useCompare, useMaskBrush, useMaskDraw, useMaskEdit, useMaskIndex, useLoopPlay, usePeek, usePlayback, useSession } from './store';
import { Icon, run, showToast } from './ui';
import { isTextEntry, loopRange } from './timelineLogic';
import { catchUpRate, FrameClock, framesShowing, Trim } from './matchedShots';
import { frameReadyAt, mediaUrl, MISSING_FILE_TEXT, VideoPool, seekExact } from './video';
import { fileWatch } from './fileWatch';
import { EmptyFormatChoices } from './FormatPicker';
import { ZOOM_STEP, ZoomControls, useFrameZoom } from './frameZoom';
import { SafeGuide, SafeGuideButton } from './SafeGuide';
import { type SourcePlayback, seekSourceVideo, shuttleSourceVideo, SourceVideoPreview, toggleSourceVideo } from './SourceVideoPreview';
import { sourcePreview, useSourcePreview } from './sourcePreview';
import { FullscreenButton, FullscreenTransport, PlayerButtons, isPreviewFullscreen, usePreviewFullscreen } from './FullscreenPreview';
import { nextToPrefetch, PREFETCH_SECONDS } from './videoSlots';
import { speedAt, speedOf, toTimeline } from '../core/speed';
import { elementRate, nextShuttleRate, shuttleLabel } from './shuttle';
import { saveFrameAndTell } from './frameImage';
import { liveProps } from './liveProps';
import { keyView } from './keyView';
import { layerPick } from './layerPick';
import { rgbHex } from '../core/colorKey';
import { onCanvasLoss } from '../core/lostCanvases';

export const previewPool: { current: VideoPool | null } = { current: null };

/**
 * Máscara, tamanho ou giro sendo arrastados na prévia (ou a barrinha do Tamanho nas Propriedades, em liveProps): os
 * números novos valem na imagem até soltar (aí viram uma edição só).
 */
let liveEdit: { clipId: string; values?: Partial<Record<string, number>>; mask?: ClipMask; props?: Record<string, AnimProp> } | null = null;
function withLiveEdit(p: Project): Project {
  const live: typeof liveEdit = liveEdit ?? liveProps.get();
  if (!live) return p;
  return {
    ...p,
    clips: p.clips.map((c) => {
      if (c.id !== live.clipId) return c;
      const props = { ...c.props };
      for (const [k, v] of Object.entries(live.values ?? {})) if (v !== undefined) props[k] = { value: v, keyframes: [] };
      // A forma animada da máscara por pontos sendo arrastada: o ponto de animação da agulha com os pontos novos.
      Object.assign(props, live.props ?? {});
      return { ...c, props, ...(live.mask ? { mask: live.mask } : {}) } as Clip;
    }),
  };
}

const activeVideos = (p: Project, t: number) => p.clips.filter((c): c is VideoClip => c.kind === 'video' && isActiveAt(c, t));

// Medidor da prévia tocando: quadros novos desenhados por segundo.
const meter = new FpsMeter();
/** Nível do modo Automático nesta sessão (desceu para 1/4 uma vez, fica: a máquina não ficou mais rápida). */
let autoLevel: AutoLevel = 0.5;
/** Quadros que o vídeo tocando já tinha entregue e descartado na última medida. */
const dropSeen = new WeakMap<HTMLVideoElement, { total: number; dropped: number }>();

/** Fração dos quadros que o vídeo descartou desde a última medida (o decodificador não deu conta). */
function droppedRatio(el: HTMLVideoElement | null): number {
  if (!el || typeof el.getVideoPlaybackQuality !== 'function') return 0;
  const q = el.getVideoPlaybackQuality();
  const prev = dropSeen.get(el);
  dropSeen.set(el, { total: q.totalVideoFrames, dropped: q.droppedVideoFrames });
  if (!prev) return 0;
  const total = q.totalVideoFrames - prev.total;
  return total > 0 ? Math.max(0, Math.min(1, (q.droppedVideoFrames - prev.dropped) / total)) : 0;
}

/**
 * Compositor na placa de vídeo para a prévia tocando (null: sem WebGL, ou desligado). Criado na primeira vez que a
 * prévia toca. `DIRETOR_GL=0` no armazenamento local desliga (para comparar).
 */
let gl: GLCompositor | null | undefined;
function glCompositor(): GLCompositor | null {
  if (gl === undefined) {
    let off = false;
    try {
      off = localStorage.getItem('diretor.previa.gl') === 'off';
    } catch {
      /* sem armazenamento */
    }
    gl = off ? null : GLCompositor.create();
  }
  if (gl?.lost) gl = null;
  return gl;
}

/** Quem desenhou o último quadro da prévia: o canvas comum, a placa de vídeo ou o trecho renderizado. */
export const previewState: {
  drawnBy: '2d' | 'gl' | 'cache';
  cacheKey: string | null;
  gpu: () => string | null;
  usesGl: () => boolean;
  /** Quem toca o som: o motor de áudio (igual ao MP4) ou os próprios vídeos (som ainda sendo preparado). */
  audio: 'motor' | 'videos' | null;
  engine: typeof audioEngine;
  /** Quadros desenhados na prévia (conta para o teste: a tela Áudio não desenha a prévia escondida). */
  draws: number;
  /** O quadro do projeto no último desenho ao vivo (tocando, o que combina com o quadro do vídeo, e não o do relógio). */
  frame: number;
  /** Pixels do canvas por pixel do projeto no último desenho (parada: menos que 1 enquanto a pessoa mexe). */
  scale: number;
  /** Quanto o último desenho levou (ms) e os últimos 40, com a escala de cada um (para medir). */
  ms: number;
  log: { scale: number; ms: number; by: string }[];
} = {
  audio: null,
  draws: 0,
  frame: 0,
  scale: 1,
  ms: 0,
  log: [],
  engine: audioEngine,
  drawnBy: '2d',
  cacheKey: null,
  gpu: () => glCompositor()?.renderer ?? null,
  usesGl: () => !!glCompositor(),
};

/**
 * O vídeo dos trechos renderizados: dois elementos que se revezam. Enquanto um toca, o outro já abre o trecho seguinte
 * no primeiro quadro; com um só, trocar de trecho abria o arquivo na hora e a imagem congelava em cada emenda.
 */
type CacheSlot = { el: HTMLVideoElement; path: string };
const cachePlayer = {
  slots: [] as CacheSlot[],
  current: null as CacheSlot | null,
  load(path: string): CacheSlot {
    const have = this.slots.find((x) => x.path === path);
    if (have) return have;
    let slot = this.slots.find((x) => x !== this.current);
    if (!slot) {
      const el = document.createElement('video');
      // O arquivo do cache usa media://. Sem CORS, desenhá-lo contamina o canvas
      // e impede salvar/comparar um quadro da prévia durante o play.
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      el.playsInline = true;
      slot = { el, path: '' };
      this.slots.push(slot);
    }
    slot.el.pause();
    slot.path = path;
    slot.el.src = mediaUrl(path);
    return slot;
  },
  /** O trecho que toca agora (o anterior para). */
  open(path: string): HTMLVideoElement {
    const slot = this.load(path);
    if (this.current && this.current !== slot) this.current.el.pause();
    this.current = slot;
    return slot.el;
  },
  /** Abre o trecho seguinte, parado no começo, sem mexer no que está tocando. */
  prepare(path: string): void {
    const slot = this.load(path);
    if (slot === this.current && !slot.el.paused) return;
    if (slot.el.paused && !slot.el.seeking && slot.el.currentTime > 0.05) slot.el.currentTime = 0;
  },
  pause(): void {
    for (const { el } of this.slots) {
      if (!el.paused) el.pause();
      el.playbackRate = 1;
    }
  },
};

/**
 * Para o teste de ponta a ponta: o quadro atual composto pelos dois caminhos (placa de vídeo e canvas comum), na
 * escala `k`, como PNG. null se não há WebGL.
 */
export function compareCompositors(k = 0.5): { gl: string; cpu: string; gpu: string } | null {
  const g = glCompositor();
  const pool = previewPool.current;
  if (!g || !pool) return null;
  const p = shownProject();
  const t = playback.get().time;
  const w = Math.max(1, Math.round(p.settings.width * k));
  const h = Math.max(1, Math.round(p.settings.height * k));
  const opts = { getVideoFrame: (c: VideoClip) => pool.frame(c), getImage: imageGetter(p), scale: k, colorize, transition, scene3d, effect };
  const a = document.createElement('canvas');
  a.width = w;
  a.height = h;
  if (!g.render(p, t, w, h, opts)) return null;
  a.getContext('2d')!.drawImage(g.canvas, 0, 0);
  const b = document.createElement('canvas');
  b.width = w;
  b.height = h;
  renderFrame(b.getContext('2d')!, p, t, opts);
  return { gl: a.toDataURL('image/png'), cpu: b.toDataURL('image/png'), gpu: g.renderer };
}

/**
 * Os vídeos que recortam outra camada no instante `t`: o molde pela luz ou pela transparência, e a cópia de onde sai a
 * pessoa quando o vídeo que aparece é outro clipe do mesmo arquivo. Cada um toca no próprio elemento e tem de mostrar o
 * mesmo quadro do vídeo de baixo, senão o recorte escorrega.
 */
function cutterVideos(p: Project, t: number): Set<string> {
  const out = new Set<string>();
  let shown: VideoClip[] | null = null;
  for (const c of p.clips) {
    if (!(c as { matte?: unknown }).matte || !isActiveAt(c, t)) continue;
    const m = matteAt(p, c, t);
    if (m?.source.kind !== 'video') continue;
    const src = m.source;
    if (isPersonMatte(m) && !(shown ??= activeVideos(p, t)).some((v) => v.id !== src.id && v.mediaId === src.mediaId)) continue;
    out.add(src.id);
  }
  return out;
}

/**
 * Com mais de um vídeo à vista, os que têm de andar no mesmo quadro: `lead` (o primeiro que não é molde)
 * e os que seguem ele. O que ainda toca o próprio som fica de fora: mudar a velocidade dele deixaria o som tremido.
 */
function videosInStep(pool: VideoPool, p: Project, shown: ReturnType<typeof videosToShow>, cutters: Set<string>): { lead: VideoClip; followers: VideoClip[] } | null {
  const moving = shown.filter((x) => !x.hold && !x.clip.freeze && x.rate === undefined).map((x) => x.clip);
  if (moving.length < 2) return null;
  const lead = moving.find((c) => !cutters.has(c.id));
  if (!lead) return null;
  const quiet = (c: VideoClip) => pool.peek(c)?.muted || !p.media.find((m) => m.id === c.mediaId)?.hasAudio;
  return { lead, followers: moving.filter((c) => c.id !== lead.id && quiet(c)) };
}

/** O último acerto fino entre um molde e o vídeo dele (s). */
let lastTrim = 0;

/** A partir de quanto (s) um vídeo calado longe do som alcança depressa, em vez de aos poucos. */
const CATCH_UP = 0.05;

/** Quanto antes (s) um molde começa a tocar: o elemento demora uns quadros para sair do lugar. */
const CUTTER_AHEAD = 0.08;

/** Os moldes que entram logo depois de `t`: já vão tocando, para entrar no mesmo quadro do vídeo que recortam. */
function cuttersSoon(p: Project, t: number): VideoClip[] {
  const ids = cutterVideos(p, t + CUTTER_AHEAD);
  if (!ids.size) return [];
  return p.clips.filter((c): c is VideoClip => c.kind === 'video' && ids.has(c.id) && c.start > t && !c.freeze && !isActiveAt(c, t));
}

const within = (n: number, [lo, hi]: readonly [number, number]): boolean => n >= lo && n <= hi;

/** Que quadro do projeto a prévia tocando desenha (uma só toca por vez). */
const frameClock = new FrameClock();

/**
 * Até quantos pixels de vídeo (a soma dos que estão à vista) os últimos quadros de cada um ficam guardados para achar um
 * em comum, quando nenhum recorta o outro. Acima disso (vários originais em 4K, sem a versão leve), custaria caro.
 */
const STEP_PIXELS = 4 * 1920 * 1080;

/**
 * Os quadros da prévia tocando e o instante (`time`) em que a cena é desenhada. Cada vídeo vai congelado, com o tempo
 * exato do quadro. O <video> quase nunca mostra o quadro que o relógio pede (anda uns quadros antes ou depois), então
 * quem manda é o quadro que está na tela: a cena inteira é desenhada no quadro do projeto em que a exportação mostra
 * aquele mesmo quadro do vídeo. Sem isso, o que foi animado para acompanhar a imagem (um texto no celular da pessoa)
 * parecia fora do lugar só na prévia. `close` depois de desenhar.
 */
export function liveFrames(pool: VideoPool, p: Project, clock: number): Pick<RenderOptions, 'getVideoFrame' | 'shownTime'> & { time: number; together: boolean; close: () => void } {
  const fps = p.settings.fps;
  const shown = videosToShow(p, clock);
  // Recorte por outro vídeo (o molde): os dois no mesmo instante, senão o recorte escorrega tocando.
  const soon = cuttersSoon(p, clock);
  const cutters = new Set([...cutterVideos(p, clock), ...soon.map((c) => c.id)]);
  const step = videosInStep(pool, p, soon.length ? [...shown, ...soon.map((clip) => ({ clip, src: clip.in, hold: false }))] : shown, cutters);
  const playing = step ? [step.lead, ...step.followers].filter((c) => (soon.includes(c) ? pool.peek(c)?.seeking === false : pool.peek(c)?.paused === false)) : [];
  const pixels = playing.reduce((sum, c) => sum + (pool.peek(c)?.videoWidth ?? 0) * (pool.peek(c)?.videoHeight ?? 0), 0);
  const same = playing.length > 1 && (cutters.size || pixels <= STEP_PIXELS) ? pool.matched(playing, fps, !cutters.size) : null;
  const taken = new Map<string, ReturnType<VideoPool['snapshot']>>();
  /** O quadro congelado do clipe e o tempo dele no arquivo. */
  const shot = (c: VideoClip): { frame: VideoFrame; time: number } | null => {
    const m = same?.shots.get(c.id);
    if (m) return m;
    if (!taken.has(c.id)) taken.set(c.id, pool.snapshot(c));
    return taken.get(c.id)!;
  };

  // O vídeo que dá o quadro: o que está valendo neste instante, de preferência o que não é molde.
  const moving = shown.filter((x) => !x.hold && !x.clip.freeze);
  const lead = (moving.find((x) => !cutters.has(x.clip.id) && isActiveAt(x.clip, clock)) ?? moving[0])?.clip;
  const now = lead ? shot(lead) : null;
  /** Os quadros do projeto em que o clipe `c` mostra o quadro do arquivo que começa em `at`. */
  const span = (c: VideoClip, at: number) => framesShowing(at, pool.frameStep(c), (t) => heldSourceTime(p, c, t).src, clock, fps);
  const isShown = (c: VideoClip) => shown.some((x) => x.clip.id === c.id);
  /**
   * O quadro para o clipe `c` no quadro `n` do projeto. Do outro lado de um corte, só se for o quadro certo: o do vídeo que
   * já espera no começo do pedaço ou, num corte seco do mesmo arquivo, o que o vizinho ainda mostra.
   */
  const frameFor = (c: VideoClip, n: number): { frame: VideoFrame; time: number } | null => {
    if (isShown(c)) return shot(c);
    const near = shown.find((x) => x.clip.mediaId === c.mediaId);
    for (const x of near ? [c, near.clip] : [c]) {
      const got = pool.peek(x)?.seeking === false ? shot(x) : null;
      if (got && within(n, span(c, got.time))) return got;
    }
    return null;
  };
  let fits = lead && now ? span(lead, now.time) : null;
  // Com mais vídeos no mesmo passo, de preferência um quadro que sirva para todos.
  if (fits && same)
    for (const x of moving) {
      const other = x.clip !== lead && same.shots.get(x.clip.id);
      if (!other) continue;
      const [lo, hi] = span(x.clip, other.time);
      if (lo <= fits[1] && hi >= fits[0]) fits = [Math.max(lo, fits[0]), Math.min(hi, fits[1])];
    }
  let n = frameClock.at(clock, fits, fps);
  // Do outro lado de um corte sem o quadro de lá: volta para o lado do relógio.
  const here = Math.floor(clock * fps + 1e-6);
  while (n !== here && !videosToShow(p, n / fps).every((x) => isShown(x.clip) || frameFor(x.clip, n))) n += Math.sign(here - n);

  // O que está preso num vídeo, o recorte da pessoa e o pedaço apagado valem num quadro certo do arquivo.
  const time = n / fps;
  const holding = new Set<string>();
  for (const c of p.clips) {
    if (!isActiveAt(c, time)) continue;
    const g = 'glue' in c ? c.glue : undefined;
    const v = g ? glueVideo(p, g, time) : null;
    if (v) holding.add(v.id);
    const pin = (c as Layer3DClip).pin;
    const w = pin && !pin.solve.frame ? glueVideo(p, pin, time) : null;
    if (w) holding.add(w.id);
    // Atrás da pessoa: o recorte do quadro que está na tela.
    const m = matteAt(p, c, time);
    if (m && isPersonMatte(m) && m.source.kind === 'video') holding.add(m.source.id);
    // Um risco apagado vale num quadro certo do arquivo.
    if (c.kind === 'video' && c.erase && erases.near(c, sourceTime(c, time))) holding.add(c.id);
  }
  return {
    time,
    getVideoFrame: (c) => frameFor(c, n)?.frame ?? pool.frame(c),
    ...(holding.size ? { shownTime: (c: VideoClip) => (holding.has(c.id) || same?.shots.has(c.id) ? (frameFor(c, n)?.time ?? null) : null) } : {}),
    // Um molde ainda longe do vídeo, ou o vídeo já depois de um corte que o relógio não alcançou. (O molde que ainda vai
    // entrar não segura o desenho.)
    together: soon.length > 0 || ((!cutters.size || (same?.together ?? true)) && (!fits || within(n, fits))),
    close: () => taken.forEach((f) => f?.close()),
  };
}

const NOT_LIVE = { waiting: false, fromCache: false };
/** Tocando sem desenhar nada por este tanto (ms): a imagem está congelada, esperando um vídeo. */
const STUCK_MS = 300;

/** Quem quer saber que a prévia desenhou um quadro novo (a tela Cor redesenha o Antes e o Depois). */
const drawnListeners = new Set<() => void>();
export function onPreviewDrawn(fn: () => void): () => void {
  drawnListeners.add(fn);
  return () => drawnListeners.delete(fn);
}

// Última sincronização da prévia parada (vídeos posicionados + quadro desenhado).
let lastSync: Promise<void> = Promise.resolve();
/** O instante dela. */
let lastSyncTime = 0;
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Faz já o quadro inteiro que a prévia parada deixou para quando a pessoa parasse de mexer (true: havia um). */
let flushExact: (() => boolean) | null = null;

/** Com a agulha andando sem parar, `previewSettled` não espera para sempre. */
const SETTLE_MS = 5000;

/** Resolve quando a prévia mostra o quadro do playhead atual, inteiro (usado pelo teste de ponta a ponta). */
export async function previewSettled(): Promise<void> {
  await fontsReady();
  for (const until = performance.now() + SETTLE_MS; ; ) {
    await nextFrame();
    await nextFrame();
    const sync = lastSync;
    await sync;
    await nextFrame();
    if (flushExact?.()) await nextFrame();
    // Com o computador ocupado, a busca do ponto novo pode começar só agora, ou nem ter começado: o que se esperou foi a
    // anterior, e o quadro inteiro do ponto novo não saiu. Espera a nova.
    const { time, playing } = playback.get();
    const reached = !flushExact || playing || lastSyncTime === time;
    if ((reached && sync === lastSync && !flushExact?.()) || performance.now() > until) return;
  }
}

function seekFullscreen(time: number): void {
  if (sourcePreview.get()) return seekSourceVideo(time);
  const p = shownProject();
  playback.seek(Math.min(Math.max(0, projectDuration(p) - 1 / p.settings.fps), Math.max(0, snapToFrame(time, p.settings.fps))));
}

function jumpFullscreen(delta: number): void {
  if (sourcePreview.get()) return seekSourceVideo(delta, true);
  seekFullscreen(playback.get().time + delta);
}

export function Preview() {
  const s = useSession();
  const pb = usePlayback();
  const loop = useLoopPlay();
  // Linhas guia do ímã, enquanto uma camada é arrastada na prévia (px do projeto).
  const [guides, setGuides] = useState(NO_GUIDES);
  const selBoxRef = useRef<HTMLDivElement>(null);
  const source = useSourcePreview();
  const [sourcePlayback, setSourcePlayback] = useState<SourcePlayback | null>(null);
  const { panel, fullscreen, enter, exit } = usePreviewFullscreen(togglePlay, jumpFullscreen, shuttle);
  const comparing = useCompare();
  // Uma etapa da fila aberta no cartão do rascunho: a prévia mostra como ela fica (shownProject).
  const peeking = usePeek();
  const px = useProxies();
  const quality = px.quality();
  // Na tela Áudio a prévia não desenha (ver draw); ao sair dela, o quadro parado é refeito.
  const onAudioPage = usePage() === 'audio';
  /** Quadros por segundo da prévia tocando (null: parada ou medindo ainda). */
  const [liveFps, setLiveFps] = useState<number | null>(null);
  /** Tocando: a imagem espera um vídeo abrir, ou vem de um trecho pronto (para a frase embaixo da prévia). */
  const [live, setLive] = useState(NOT_LIVE);
  const [level, setLevel] = useState<AutoLevel>(autoLevel);
  // O projeto que a prévia mostra: a view ou, no "Antes", o projeto gravado.
  const view = shownProject();
  /** "Antes": a prévia mostra o projeto sem o rascunho (a mesma condição de shownProject). */
  const before = !peeking && comparing && s.draftInfo.ripple;
  const { width: W, height: H, fps } = view.settings;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // O canvas da prévia fica na placa de vídeo, sempre. Sem dizer nada, o Chromium passa o canvas para a memória na
  // segunda leitura de pixels (o conta-gotas lê a cor do quadro): daí em diante, cada passe da placa (cor, efeito,
  // 3D) tinha de ser lido de volta para entrar no quadro, e a prévia ficava lenta até fechar o app.
  const holdCanvas = useCallback((el: HTMLCanvasElement | null) => {
    canvasRef.current = el;
    el?.getContext('2d', { willReadFrequently: false });
  }, []);
  // Tamanho do canvas na tela e do palco (o canvas fica no meio dele).
  const [css, setCss] = useState({ w: 640, h: 360, sw: 640, sh: 360 });
  const cssRef = useRef(css);
  cssRef.current = css;
  // Zoom dentro do quadro: roda do mouse ou pinça em cima da prévia aproximam onde está o cursor, e o quadro fica do
  // mesmo tamanho. Arrastam a imagem aproximada: o botão do meio, o esquerdo no vazio ou no vídeo de fundo (o que está
  // embaixo do mouse continua sendo escolhido e movido) e, na tela cheia (F), o esquerdo em qualquer lugar.
  const zoomRef = useRef<HTMLDivElement>(null);
  const pz = useFrameZoom(zoomRef, {
    keys: false,
    // O botão do meio sempre arrasta; na tela cheia (F) não se edita, então o esquerdo também.
    canPan: (button) => button === 1 || (button === 0 && isPreviewFullscreen()),
    frameRect: () => {
      const st = stageRef.current?.getBoundingClientRect();
      const c = cssRef.current;
      return st ? { left: st.left + (c.sw - c.w) / 2, top: st.top + (c.sh - c.h) / 2, width: c.w, height: c.h } : null;
    },
  });
  // Outro projeto ou outro formato: volta ao quadro inteiro.
  const resetZoom = pz.reset;
  useEffect(() => resetZoom(), [W, H, s.project.id, resetZoom]);
  const zoomed = pz.zoom.s > 1;
  /** Largura do quadro na tela, em pixels do CSS (com o zoom dentro do quadro): de quantos pixels a prévia precisa. */
  const shownW = useRef(0);
  shownW.current = css.w * pz.zoom.s;
  // O quadro com o zoom, no palco: pixels da tela por pixel do projeto e o canto de cima à esquerda. Seleção,
  // alças, máscara e guia saem destes números (ficam no lugar certo e do tamanho de sempre, sem engrossar).
  const ox = (css.sw - css.w) / 2;
  const oy = (css.sh - css.h) / 2;
  const zk = (css.w * pz.zoom.s) / W;
  const zx = ox + pz.zoom.x * css.w;
  const zy = oy + pz.zoom.y * css.h;
  const [volume, setVolumeState] = useState(0.9);
  // O volume fica num ref: mexer no controle não reinicia a reprodução.
  const volumeRef = useRef(0.9);
  const setVolume = (v: number) => {
    volumeRef.current = v;
    audioEngine.setMonitor(v);
    setVolumeState(v);
  };
  const drag = useRef<{ clipId: string; sx: number; sy: number; dx: number; dy: number; snap?: DragSnap | null } | null>(null);
  /** Texto sendo editado direto na prévia (clique duplo num título ou legenda). */
  const [textEdit, setTextEdit] = useState<string | null>(null);
  // O editor fecha se o clipe sair da seleção (outro clique, Delete, Ctrl+Z...).
  useEffect(() => {
    if (textEdit && s.selection.clipIds[0] !== textEdit) setTextEdit(null);
  }, [textEdit, s.selection.clipIds]);
  const raf = useRef(0);
  // Na reprodução, o mesmo teste do tick (cada vídeo ativo tem quadro): um elemento que termina de
  // buscar ou carregar não faz desenhar enquanto outro vídeo ativo ainda está trocando. Parado: null.
  const framesGate = useRef<(() => boolean) | null>(null);

  /** Tocando dentro de um trecho renderizado: o vídeo dele (o quadro já vem composto). */
  const cached = useRef<{ el: HTMLVideoElement; range: CacheRange } | null>(null);

  /**
   * Parada, a prévia desenha primeiro só os pixels que cabem nela na tela (rápido: a agulha, o número e o arrasto
   * respondem na hora) e, sem ninguém mexer por um instante, o quadro inteiro (`pending`: ele ainda está devendo).
   * `want`: este desenho é o inteiro. `held`: um botão do mouse está apertado (no meio de um arrasto, não refaz).
   */
  const exact = useRef({ want: false, pending: false, timer: 0, held: false });
  /** Um redesenho pedido para o próximo quadro da tela (0: nenhum). */
  const drawReq = useRef(0);
  /** Quantos quadros da tela seguidos a prévia tocando já esperou pelo vídeo e o molde no mesmo quadro. */
  const apart = useRef(0);
  const draw = useCallback(() => {
    // Desenhando agora, o pedido para o próximo quadro já está atendido.
    if (drawReq.current) {
      cancelAnimationFrame(drawReq.current);
      drawReq.current = 0;
    }
    const cv = canvasRef.current;
    const pool = previewPool.current;
    if (!cv || !pool) return;
    const p = withLiveEdit(shownProject());
    const { time: clock, playing } = playback.get();
    // Uma busca de vídeo pode terminar depois de outra seta já ter pedido o quadro seguinte. Enquanto qualquer
    // vídeo visível ainda está no quadro antigo, conserva o último canvas completo (inclusive a pessoa do matte).
    if (!playing && !videosToShow(p, clock).every(({ clip, src }) => {
      const el = pool.peek(clip);
      return el ? frameReadyAt(el, src) : !p.media.some((m) => m.id === clip.mediaId);
    })) return;
    // Tocando na tela Motion 3D, quem desenha é a vista dela (a prévia escondida só leva os vídeos).
    if (playing && pages.get() === 'motion') return;
    // Na tela Áudio a prévia fica escondida e ninguém usa o quadro dela: desenhar o projeto inteiro a cada quadro (ou a
    // cada clique na onda) só tirava a vez do som. Ao voltar para a tela Editar, o quadro é desenhado de novo.
    if (pages.get() === 'audio') return;
    const cache = playing && !keyView.forRender() ? cached.current : null;
    const fromCache = !!cache && cache.el.readyState >= 2;
    const live = playing && !fromCache ? liveFrames(pool, p, clock) : null;
    // Tocando, a cena é a do quadro que o vídeo mostra; parada, a do instante da agulha.
    const time = live?.time ?? clock;
    // O vídeo e o molde dele ainda sem um quadro em comum (ou o quadro do vídeo é de depois do corte): espera o próximo quadro da tela (uns milissegundos, até 2
    // vezes) em vez de mostrar o recorte fora do lugar.
    if (live && !live.together && apart.current < 2) {
      apart.current++;
      live.close();
      return;
    }
    apart.current = 0;
    previewState.draws++;
    previewState.frame = Math.round(time * p.settings.fps);
    // Tocando, desenha em menos pixels (qualidade da prévia). Parada, primeiro os pixels que cabem na tela e, parou
    // de mexer, o quadro inteiro (refine, logo abaixo).
    let k = previewScale(proxies.quality(), playing, autoLevel);
    const ex = exact.current;
    window.clearTimeout(ex.timer);
    ex.timer = 0;
    ex.pending = false;
    if (!playing && !ex.want) k = quickScale(shownW.current * window.devicePixelRatio, p.settings.width);
    previewState.scale = k;
    const began = performance.now();
    const cw = Math.max(1, Math.round(p.settings.width * k));
    const ch = Math.max(1, Math.round(p.settings.height * k));
    if (cv.width !== cw || cv.height !== ch) {
      cv.width = cw;
      cv.height = ch;
    }
    const ctx = cv.getContext('2d')!;
    const opts = {
      getVideoFrame: live?.getVideoFrame ?? ((c: VideoClip) => pool.frame(c)),
      ...(live?.shownTime ? { shownTime: live.shownTime } : {}),
      // Tocando em Média ou Leve, as imagens grandes vão como cópia leve (como o proxy dos vídeos).
      getImage: previewImageGetter(p, k),
      dragOffset: drag.current ? { clipId: drag.current.clipId, dx: drag.current.dx, dy: drag.current.dy } : null,
      scale: k,
      colorize,
      transition,
      scene3d,
      effect,
      // Tocando ao vivo, sem o Rastro ao andar: ele desenha a cena até 32 vezes por quadro, e aqui o tempo certo vale
      // mais. Com ele, só o trecho pronto, a prévia parada e a exportação.
      ...(playing ? { trail: false } : {}),
      // Ver máscara do brilho (ou o conta-gotas: o clipe sem a luz).
      keyView: keyView.forRender(),
    };
    if (cache && fromCache) {
      // Trecho renderizado: o quadro pronto, esticado para o tamanho da prévia.
      ctx.drawImage(cache.el, 0, 0, cw, ch);
      previewState.drawnBy = 'cache';
      previewState.cacheKey = cache.range.key;
    } else {
      // Tocando, a placa de vídeo compõe (se houver); parada, o mesmo caminho da exportação, quadro exato.
      const g = playing ? glCompositor() : null;
      if (g && g.render(p, time, cw, ch, opts)) {
        ctx.drawImage(g.canvas, 0, 0);
        previewState.drawnBy = 'gl';
      } else {
        renderFrame(ctx, p, time, opts);
        previewState.drawnBy = '2d';
      }
      previewState.cacheKey = null;
    }
    live?.close();
    previewState.ms = performance.now() - began;
    if (!playing) {
      // O quadro inteiro fica para quando a pessoa parar: o tempo conta do fim deste desenho (num quadro pesado, contar
      // do começo faria o inteiro sair logo atrás de cada desenho rápido).
      if (k < 1) {
        ex.pending = true;
        ex.timer = window.setTimeout(refine.current, EXACT_AFTER_MS);
      }
      previewState.log.push({ scale: k, ms: Math.round(previewState.ms), by: previewState.drawnBy });
      if (previewState.log.length > 40) previewState.log.shift();
    }
    if (playing) meter.frame(performance.now(), Math.round(clock * p.settings.fps));
    else for (const fn of drawnListeners) fn();
  }, []);

  /** O quadro inteiro, depois que a pessoa parou de mexer (ou já, para quem vai ler o quadro: `now`). */
  const refine = useRef((now = false): boolean => {
    const ex = exact.current;
    window.clearTimeout(ex.timer);
    ex.timer = 0;
    if (!ex.pending) return false;
    if (playback.get().playing) return (ex.pending = false);
    // No meio de um arrasto (agulha, controle, camada na prévia), o quadro inteiro só atrapalharia o próximo passo.
    if (ex.held && !now) {
      ex.timer = window.setTimeout(refine.current, EXACT_AFTER_MS);
      return false;
    }
    ex.want = true;
    try {
      draw();
    } finally {
      ex.want = false;
    }
    return true;
  });
  useEffect(() => {
    const ex = exact.current;
    const down = () => (ex.held = true);
    const up = () => (ex.held = false);
    // Soltou fora da janela: o próximo movimento sem botão desfaz.
    const move = (e: PointerEvent) => {
      if (!e.buttons) ex.held = false;
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', up);
    flushExact = () => refine.current(true);
    return () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', up);
      window.clearTimeout(ex.timer);
      flushExact = null;
    };
  }, []);

  /**
   * Redesenha no próximo quadro da tela. Vários pedidos no mesmo quadro (vídeos terminando de buscar, a agulha
   * arrastada) viram um desenho só: num quadro pesado, cada desenho a mais travava o app.
   */
  const drawSoon = useCallback(() => {
    if (drawReq.current) return;
    drawReq.current = requestAnimationFrame(() => {
      drawReq.current = 0;
      if (!framesGate.current || framesGate.current()) draw();
    });
  }, [draw]);

  if (!previewPool.current)
    previewPool.current = new VideoPool(
      // Um vídeo terminou de buscar ou carregar: redesenha.
      drawSoon,
      true,
      (path, msg) => {
        // Proxy que não abriu: a prévia volta ao original, sem alarde (o vídeo continua editável).
        if (proxies.isProxyFile(path)) return proxies.markBroken(path);
        // Não está mais no computador: quem avisa são os avisos de arquivo apagado (MissingFiles.tsx).
        if (msg === MISSING_FILE_TEXT) return void fileWatch.check([path]);
        showToast(`Não consegui abrir ${path.split(/[\\/]/).pop()}: ${msg}`, true);
      },
      (m) => proxies.pathFor(m),
    );

  // Encaixa o canvas (tamanho real do projeto) no palco.
  useLayoutEffect(() => {
    const el = stageRef.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const k = Math.min((r.width - 16) / W, (r.height - 16) / H);
      setCss({ w: Math.max(1, W * k), h: Math.max(1, H * k), sw: r.width, sh: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);

  // A placa de vídeo reiniciou: o que estava na tela e nas imagens guardadas foi apagado; o quadro é refeito.
  useEffect(() => onCanvasLoss(drawSoon), [drawSoon]);

  // As fontes embutidas ficaram prontas: o quadro parado desenhado antes (com a fonte de reserva) é refeito.
  useEffect(
    () =>
      onFontsLoaded(() => {
        if (!playback.get().playing) draw();
      }),
    [draw],
  );

  // Uma imagem (camada de imagem) terminou de carregar: redesenha parado (tocando, o próximo quadro já a pega).
  useEffect(
    () =>
      imagePool.onLoad(() => {
        if (!playback.get().playing) draw();
      }),
    [draw],
  );

  // O 3D parou ou voltou: o quadro parado é refeito.
  useEffect(
    () =>
      scene3dPass.subscribe(() => {
        if (!playback.get().playing) drawSoon();
      }),
    [drawSoon],
  );

  // Chegou o recorte da pessoa que o quadro parado esperava: redesenha (uma vez, no próximo quadro da tela). O
  // andamento do recorte não redesenha nada: num projeto pesado, cada aviso travava o app por um instante.
  useEffect(
    () =>
      cutouts.onImage(() => {
        if (!playback.get().playing) drawSoon();
      }),
    [drawSoon],
  );
  // O mesmo para um pedaço apagado do vídeo que acabou de ser refeito.
  useEffect(
    () =>
      erases.onImage(() => {
        if (!playback.get().playing) drawSoon();
      }),
    [drawSoon],
  );

  // Parado: posiciona cada vídeo ativo no quadro exato e redesenha.
  useEffect(() => {
    const pool = previewPool.current!;
    pool.prune(view);
    pool.warm(view);
    if (pb.playing) return;
    for (const el of pool.all()) if (!el.paused) el.pause();
    const t = pb.time;
    lastSyncTime = t;
    audioEngine.warm(view, t);
    // Os vídeos à vista e, numa transição, os dois lados dela (cada um no seu ponto do arquivo).
    const shown = videosToShow(view, t);
    const protect = new Set(shown.map((x) => x.clip.id));
    const els = shown.map((x) => ({ src: x.src, el: pool.element(x.clip, view, protect) })).filter((x): x is { src: number; el: HTMLVideoElement } => !!x.el);
    const settled = els.every(({ src, el }) => frameReadyAt(el, src));
    const seeks = Promise.all(els.map(({ src, el }) => seekExact(el, src)));
    // Só desenha já se nenhum vídeo precisa buscar quadro: durante a busca o canvas continua mostrando o quadro
    // anterior (sem piscar preto). Uma vez só: já desenhado, o fim da busca não desenha o mesmo quadro de novo (num
    // quadro pesado, cada clique na linha do tempo e cada edição travavam o dobro). Se um vídeo ainda andar um
    // pouquinho até o quadro exato, o aviso dele redesenha.
    if (settled) {
      draw();
      lastSync = seeks.then(() => undefined);
    } else
      lastSync = seeks.then(() => {
        // Arrastando a agulha, várias buscas terminam juntas: um desenho só, no próximo quadro da tela.
        if (!playback.get().playing) drawSoon();
      });
  }, [view, pb.time, pb.playing, draw, drawSoon, px.sourceVersion(), onAudioPage]);

  // Reprodução: o vídeo que está tocando é o relógio (títulos e animação
  // acompanham a imagem e o som); sem vídeo ativo, o relógio do sistema.
  // Com J e L, a prévia toca mais rápido (rate 2, 4, 8) ou ao contrário (rate negativo): só a conferida muda.
  useEffect(() => {
    if (!pb.playing) return;
    const pool = previewPool.current!;
    const rate = pb.rate;
    const reverse = rate < 0;
    let anchor = { wall: performance.now(), t: playback.get().time };
    let epoch = playback.epoch();
    let stopped = false;
    meter.reset(performance.now());
    let lastMeasure = performance.now();
    let lastDrawn = lastMeasure;
    let measuringHidden = false;
    // O som pelo motor de áudio (o mesmo da exportação) quando todo o som do projeto já foi preparado. Mais rápido, o
    // som vem dos próprios vídeos (o Chromium acelera sem mudar o tom); ao contrário, a prévia fica muda.
    let engineOn = rate === 1 && audioEngine.start(shownProject(), anchor.t);
    previewState.audio = engineOn ? 'motor' : reverse ? null : 'videos';
    let lastSyncAt = performance.now();
    // O acerto de cada molde; o próximo começa do último (a diferença é do computador, não do vídeo).
    const trims = new Map<string, Trim>();
    frameClock.reset();
    // Toca os vídeos ativos, prepara o pedaço da próxima emenda e pausa o resto.
    const sync = (p: typeof view, t: number, hard: boolean) => {
      const videoTrack = p.tracks.find((tr) => tr.kind === 'video');
      // Os vídeos à vista e os dois lados de uma transição (o de depois começa antes do corte, o de antes continua).
      const shown = videosToShow(p, t);
      const active = shown.map((x) => x.clip);
      const protect = new Set(active.map((c) => c.id));
      const playing = new Set<HTMLVideoElement>();
      // Com mais de um vídeo à vista (um molde, um vídeo por cima), eles seguem de perto o de baixo, e não o relógio: a folga
      // do relógio (0,03 s) já são 2 quadros de diferença entre os dois, e o recorte aparecia longe da pessoa.
      const cutters = reverse ? new Set<string>() : cutterVideos(p, t);
      const syncedAt = performance.now();
      const dt = (syncedAt - lastSyncAt) / 1000;
      lastSyncAt = syncedAt;
      for (const { clip: c, src, hold, rate: ramp } of shown) {
        const el = pool.element(c, p, protect);
        if (!el) continue;
        playing.add(el);
        if (el.error) continue;
        // Na transição, o lado sem sobra no arquivo fica parado no primeiro ou no último quadro. Ao contrário, o
        // vídeo não toca para trás: cada quadro é buscado (mudo), como a agulha arrastada.
        if (hold || reverse) {
          if (!el.paused) el.pause();
          el.muted = true;
          const near = reverse ? (0.5 / p.settings.fps) * speedOf(c) : 1e-3;
          if (Math.abs(el.currentTime - src) > near && !el.seeking) el.currentTime = src;
          continue;
        }
        // Com o motor tocando, o vídeo fica calado; só toca o próprio som enquanto o PCM dele não chega ao motor (o
        // resto, como a música, continua no motor).
        const covered = engineOn && audioEngine.covers(c.id);
        if (covered) el.muted = true;
        else {
          // Fora do próprio pedaço (o lado de uma transição), o som fica com o motor ou com o vídeo do pedaço.
          const inside = isActiveAt(c, t);
          el.volume = Math.max(0, Math.min(1, volumeRef.current * clipGain(p, c)));
          el.muted = !inside || c.muted || !!videoTrack?.hidden || !!videoTrack?.muted;
        }
        // O arquivo anda `speed` segundos por segundo da linha do tempo (velocidade do clipe), vezes a da prévia.
        // Numa rampa de velocidade, vezes a velocidade dela naquele instante.
        // Com curva de velocidade, a do instante.
        const base = elementRate(speedAt(c, t) * (ramp ?? 1), rate);
        // (Visto aqui, e não antes do laço: só agora se sabe se este vídeo está calado.)
        const step = videosInStep(pool, p, shown, cutters);
        const leadEl = step?.followers.includes(c) ? pool.peek(step.lead) : null;
        const locked = !!leadEl && !leadEl.paused && !leadEl.seeking && leadEl.readyState >= 2;
        let want = src;
        if (locked) {
          let trim = trims.get(c.id);
          if (!trim) trims.set(c.id, (trim = new Trim(lastTrim)));
          const slip = pool.slip(c, step!.lead);
          if (slip) trim.add(slip.by, slip.turn);
          lastTrim = trim.by;
          want = src + (toTimeline(step!.lead, leadEl.currentTime) - t - trim.by) * speedAt(c, t);
        }
        const diff = want - el.currentTime;
        const off = Math.abs(diff);
        const k = Math.max(1, base);
        if ((hard && off > 1e-3) || off > 0.3 * k) el.currentTime = want;
        else if (locked) {
          const r = catchUpRate(base, diff, dt);
          if (Math.abs(el.playbackRate - r) > 0.005 * base) el.playbackRate = r;
        }
        // Com o som como relógio, o vídeo calado acompanha acelerando ou freando um pouquinho (sem pular quadro). O vídeo
        // que ainda toca o próprio som fica na velocidade certa: mexer nela a cada quadro deixava esse som tremido.
        else if (engineOn && el.muted) {
          // Longe do som (o computador engasgou), alcança depressa: a cena toda anda com o vídeo, e atrasada ela sairia da batida.
          const r = off < 0.03 * k ? base : off < CATCH_UP * k ? base * (1 + Math.max(-0.08, Math.min(0.08, diff / k))) : catchUpRate(base, diff, dt);
          if (Math.abs(el.playbackRate - r) > 0.005 * base) el.playbackRate = r;
        } else if (Math.abs(el.playbackRate - base) > 1e-3) el.playbackRate = base;
        if (el.paused) void el.play().catch(() => undefined);
      }
      const spans = transitionSpans(p);
      const next = nextToPrefetch(p, t, active);
      // O lado de depois de uma transição é buscado no ponto em que ele aparece (antes do corte), logo abaixo.
      if (next && !spans.some((sp) => sp.b.id === next.id)) pool.prefetch(next, p, protect);
      for (const sp of spans) {
        // Na rampa de velocidade o vídeo de depois só aparece no corte (as outras mostram os dois lados desde o começo).
        const at = sp.type === 'speedRamp' ? sp.cut : sp.t0;
        if (at <= t || at > t + PREFETCH_SECONDS || protect.has(sp.b.id)) continue;
        pool.prefetch(sp.b, p, protect, heldSourceTime(p, sp.b, at).src);
      }
      if (!reverse)
        for (const c of cuttersSoon(p, t)) {
          const el = pool.element(c, p, protect);
          if (!el || playing.has(el) || el.error || el.readyState < 2 || el.seeking) continue;
          playing.add(el);
          if (!el.paused) continue;
          // Ainda longe do começo do pedaço: entra como sempre, na hora dele.
          if (Math.abs(el.currentTime - c.in) > 0.05) continue;
          el.muted = true;
          el.playbackRate = elementRate(speedAt(c, c.start), rate);
          void el.play().catch(() => undefined);
        }
      for (const el of pool.all()) if (!playing.has(el) && !el.paused) el.pause();
    };
    const masterTime = (p: typeof view, t: number): number | null => {
      for (const c of activeVideos(p, t)) {
        // O quadro parado não anda, e na rampa de velocidade o arquivo corre mais que o relógio: não servem de relógio.
        if (c.freeze || rampAt(p, c, t)) continue;
        const el = pool.peek(c);
        // Um pedaço que continua o anterior no mesmo elemento pode estar uns milissegundos antes da
        // emenda: o relógio não volta para o pedaço anterior, que já entregou o elemento.
        if (el && !el.paused && !el.seeking && el.readyState >= 3) return Math.max(c.start, toTimeline(c, el.currentTime));
      }
      return null;
    };
    /** Deixa os vídeos do instante `at` parados no quadro certo (saída de um trecho renderizado). */
    const prepareAt = (p: typeof view, at: number) => {
      const shown = videosToShow(p, at);
      const protect = new Set(shown.map((x) => x.clip.id));
      for (const { clip: c, src } of shown) {
        const el = pool.element(c, p, protect);
        if (!el || el.error || !el.paused || el.seeking) continue;
        if (Math.abs(el.currentTime - src) > 0.05) el.currentTime = src;
      }
    };
    // Cada vídeo que aparece (fora de faixa oculta, como no renderFrame) tem quadro (ou erro). Enquanto um
    // elemento busca ou carrega, o canvas fica com o último quadro bom em vez de piscar preto; um vídeo
    // escondido não segura os textos. Sem elemento (mídia fora do projeto), não há o que esperar.
    const framesReady = (p: typeof view, t: number) =>
      videosToShow(p, t).every(({ clip: c }) => {
        const el = pool.peek(c);
        return !el || !!el.error || (el.readyState >= 2 && !el.seeking);
      });
    const tick = () => {
      if (stopped) return;
      const p = shownProject();
      const now = performance.now();
      if (playback.epoch() !== epoch) {
        // O usuário clicou em outro ponto durante a reprodução.
        epoch = playback.epoch();
        anchor = { wall: now, t: playback.get().time };
        if (engineOn) engineOn = audioEngine.start(p, anchor.t);
        // Num trecho renderizado, o arquivo dele busca o ponto exato (como ao entrar); fora, os vídeos do projeto.
        if (renderCache.readyAt(p, anchor.t)) cached.current = null;
        else sync(p, anchor.t, true);
      }
      let t = anchor.t + (rate * (now - anchor.wall)) / 1000;
      if (engineOn) {
        audioEngine.update(p);
        const et = audioEngine.time();
        if (et !== null) {
          t = et;
          anchor = { wall: now, t };
        }
      }
      // Ao contrário, sem trecho renderizado (o arquivo dele também não toca para trás): os quadros são compostos ao vivo.
      const cr = reverse ? null : renderCache.readyAt(p, t);
      if (cr?.path) {
        // Trecho renderizado: o arquivo dele toca (imagem e som) e é o relógio; os vídeos do projeto descansam.
        const el = cachePlayer.open(cr.path);
        const entering = cached.current?.range.key !== cr.key;
        cached.current = { el, range: cr };
        if (entering) for (const e of pool.all()) if (!e.paused) e.pause();
        el.volume = Math.max(0, Math.min(1, volumeRef.current));
        el.muted = engineOn;
        if (Math.abs(el.playbackRate - rate) > 1e-3) el.playbackRate = rate;
        const want = t - cr.start;
        const off = Math.abs(el.currentTime - want);
        if ((entering && off > 1 / p.settings.fps) || off > 0.3) el.currentTime = want;
        // O arquivo pode acabar um quadro antes do trecho: tocar de novo voltaria ao começo dele (fica no último quadro).
        if (el.paused && !el.ended) void el.play().catch(() => undefined);
        if (!engineOn && !el.paused && !el.seeking && el.readyState >= 3) {
          const ct = cr.start + el.currentTime;
          if (Math.abs(ct - t) < 0.5) {
            t = ct;
            anchor = { wall: now, t };
          }
        }
        // Perto do fim do trecho, o que vem depois já espera no quadro certo: o arquivo do trecho seguinte ou os vídeos.
        if (cr.end - t < 1.5) {
          const after = renderCache.readyAt(p, cr.end + 1e-4);
          if (after?.path) cachePlayer.prepare(after.path);
          else prepareAt(p, cr.end);
        }
      } else {
        if (cached.current) {
          // Saiu do trecho renderizado: volta a compor ao vivo, dos vídeos já posicionados.
          cachePlayer.pause();
          cached.current = null;
          sync(p, t, false);
        }
        const vt = engineOn || reverse ? null : masterTime(p, t);
        if (vt !== null && Math.abs(vt - t) < 0.5) {
          t = vt;
          anchor = { wall: now, t };
        }
        // O próximo trecho renderizado: o arquivo já aberto no começo, para entrar sem esperar.
        const nx = renderCache.nextReady(p, t, 1.5);
        if (nx?.path) cachePlayer.prepare(nx.path);
      }
      const last = Math.max(0, projectDuration(p) - 1 / p.settings.fps);
      // Repetir: no fim do trecho marcado (sem marcas, do vídeo) a agulha volta para o começo dele e segue tocando.
      const lp = !reverse && loopPlay.get() ? loopRange(marks.get(), last, p.settings.fps) : null;
      if (lp && t >= lp[1]) {
        playback.seek(lp[0]);
        raf.current = requestAnimationFrame(tick);
        return;
      }
      if (t >= last) {
        playback.set({ playing: false });
        playback.seek(last); // para no último quadro (não num quadro preto depois do fim)
        return;
      }
      if (reverse && t <= 0) {
        playback.set({ playing: false });
        playback.seek(0);
        return;
      }
      playback.set({ time: t });
      const cache = cached.current;
      if (!cache) sync(p, t, false);
      if (cache ? cache.el.readyState >= 2 && !cache.el.seeking : framesReady(p, t)) {
        draw();
        lastDrawn = now;
      }
      // Prévia escondida (tela Áudio, ou Motion 3D tocando): nada é desenhado, então não há o que medir; ao voltar, a
      // medida recomeça (senão contava como prévia travando: o Automático baixava a qualidade e a régua ficava laranja).
      const pg = pages.get();
      const hidden = pg === 'audio' || pg === 'motion';
      if (hidden !== measuringHidden) {
        measuringHidden = hidden;
        if (!hidden) {
          meter.reset(now);
          lastMeasure = now;
        }
      }
      // A cada meio segundo: quadros novos desenhados, menos os que o vídeo descartou.
      if (!hidden && now - lastMeasure >= 500) {
        lastMeasure = now;
        const master = cache
          ? cache.el
          : (activeVideos(p, t)
              .map((c) => pool.peek(c))
              .find((el) => !!el && !el.paused) ?? null);
        const drawn = meter.fps(now);
        const target = p.settings.fps;
        const shown = drawn === null ? null : Math.min(drawn, target) * (1 - droppedRatio(master));
        setLiveFps(shown);
        const waiting = now - lastDrawn > STUCK_MS;
        setLive((l) => (l.waiting === waiting && l.fromCache === !!cache ? l : { waiting, fromCache: !!cache }));
        // Acelerada ou ao contrário, a prévia não serve de medida: a qualidade automática e o laranja da régua só
        // valem tocando em 1×.
        if (rate === 1 && proxies.quality() === 'auto') {
          const next = nextAutoLevel(autoLevel, shown, target, meter.elapsed(now));
          if (next !== autoLevel) {
            autoLevel = next;
            setLevel(next);
          }
        }
        // Não acompanhou mesmo na qualidade mais leve que a pessoa aceita: o trecho fica laranja na régua.
        const lightest = proxies.quality() !== 'auto' || autoLevel === 0.25;
        if (rate === 1 && !cache && lightest && shown !== null && meter.elapsed(now) >= AUTO_SETTLE_MS && shown < TOO_SLOW * target) renderCache.markSlow(p, t);
      }
      raf.current = requestAnimationFrame(tick);
    };
    framesGate.current = () => framesReady(shownProject(), playback.get().time);
    if (!renderCache.readyAt(shownProject(), anchor.t)) sync(shownProject(), anchor.t, true);
    raf.current = requestAnimationFrame(tick);
    // Janela minimizada: o rAF para, então pausa tudo (o som não passa do ponto de corte).
    const onVisibility = () => {
      if (document.hidden) playback.set({ playing: false });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      framesGate.current = null;
      cancelAnimationFrame(raf.current);
      document.removeEventListener('visibilitychange', onVisibility);
      audioEngine.stop();
      previewState.audio = null;
      for (const el of pool.all()) {
        el.pause();
        el.playbackRate = 1;
      }
      cachePlayer.pause();
      cached.current = null;
      session.setPlayhead(playback.get().time);
      setLiveFps(null);
      setLive(NOT_LIVE);
    };
  }, [pb.playing, pb.rate, draw]);

  const toProject = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    // No "Antes" só se olha: clicar não seleciona nem arrasta. O botão do meio é do zoom (arrasta a imagem).
    if (before || e.button === 1) return;
    // Pincel da borda ligado: a prévia é só do pincel (nenhuma camada é escolhida nem arrastada). Se o clique chegou
    // aqui, o pincel não está na tela (o vídeo dele não está na agulha): o aviso em cima da prévia diz o que fazer.
    if (maskBrush.get()) {
      e.preventDefault();
      return;
    }
    // Conta-gotas do brilho: o clique lê a cor do quadro (a prévia está sem a luz) e não seleciona nada.
    if (keyView.get().picking && e.button === 0) {
      const cv = canvasRef.current!;
      const r = cv.getBoundingClientRect();
      const px = Math.min(cv.width - 2, Math.max(1, Math.round(((e.clientX - r.left) / r.width) * cv.width)));
      const py = Math.min(cv.height - 2, Math.max(1, Math.round(((e.clientY - r.top) / r.height) * cv.height)));
      const d = cv.getContext('2d')!.getImageData(px - 1, py - 1, 3, 3).data;
      let rr = 0;
      let gg = 0;
      let bb = 0;
      for (let i = 0; i < 36; i += 4) (rr += d[i]), (gg += d[i + 1]), (bb += d[i + 2]);
      keyView.pick(rgbHex(rr / 9, gg / 9, bb / 9));
      return;
    }
    // Ir até outra camada: o clique escolhe o destino (a camada de cima que serve) e não arrasta nada.
    if (layerPick.get() && e.button === 0) {
      const at = toProject(e);
      const q = shownProject();
      const under = hitTestAll(canvasRef.current!.getContext('2d')!, q, playback.get().time, at.x, at.y, (c) => previewPool.current!.frame(c), imageGetter(q));
      if (!layerPick.pick(under.map((c) => c.id))) showToast('Nenhuma outra camada aqui: clique em cima dela, ou ande com a agulha até ela aparecer.');
      return;
    }
    const ctx = canvasRef.current!.getContext('2d')!;
    const { x, y } = toProject(e);
    const p = shownProject();
    const t = playback.get().time;
    const frames = (c: VideoClip) => previewPool.current!.frame(c);
    const images = imageGetter(p);
    let hit: Clip | null;
    if (e.button === 0 && pz.zoom.s > 1) {
      // Com zoom, o vídeo de fundo (e o vazio) é a "tela": arrastar ali move a imagem aproximada, e só o que está de
      // fato embaixo do mouse (texto, legenda, logo, vídeo por cima) é pego. Um clique parado escolhe como sempre.
      const hits = hitTestAll(ctx, p, t, x, y, frames, images);
      hit = hits.find((c) => !isBackdrop(p, c, t, frames, images)) ?? null;
      if (!hit) {
        pz.startPan(e, (moved) => {
          if (!moved) session.setSelection({ clipIds: hits[0] ? [hits[0].id] : [] });
        });
        return;
      }
    } else hit = hitTest(ctx, p, t, x, y, frames, images);
    if (!hit) {
      session.setSelection({ clipIds: [] });
      return;
    }
    hit = groupToPick(p, hit);
    session.setSelection({ clipIds: [hit.id] });
    const track = hit.trackId;
    if (session.view.tracks.find((t) => t.id === track)?.locked) return;
    drag.current = { clipId: hit.id, sx: x, sy: y, dx: 0, dy: 0, snap: snapBase(p, hit, t) };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  /** Clique duplo num título ou legenda: edita o texto ali mesmo, na caixa da prévia. */
  const onDoubleClick = (e: React.MouseEvent) => {
    if (before || maskBrush.get()) return;
    const ctx = canvasRef.current!.getContext('2d')!;
    const { x, y } = toProject(e);
    const p = shownProject();
    const hit = hitTest(ctx, p, playback.get().time, x, y, (c) => previewPool.current!.frame(c), imageGetter(p));
    if (!hit) return;
    // Numa camada de um grupo, os dois cliques entram no grupo e escolhem a camada.
    if (hit.kind !== 'title' && hit.kind !== 'caption') {
      // Num personagem dentro de uma cena, entram um de cada vez: a pessoa e, com ela já escolhida, a parte.
      const person = figureOf(p, hit);
      const step = person && groupOf(p, person) && !session.selection.clipIds.includes(person.id) ? person : hit;
      if (groupOf(p, hit)) session.setSelection({ clipIds: [step.id] });
      return;
    }
    if (session.view.tracks.find((t) => t.id === hit.trackId)?.locked) return;
    drag.current = null;
    playback.set({ playing: false });
    session.setSelection({ clipIds: [hit.id] });
    setTextEdit(hit.id);
  };
  /**
   * De onde o ímã do arraste mede: o meio e a metade do tamanho da camada (px do projeto) quando o arraste começa.
   * Só camada plana e solta: no 3D, presa num lugar do vídeo ou dentro de um grupo, o arraste não anda igual ao mouse.
   */
  const snapBase = (p: Project, c: Clip, t: number): DragSnap | null => {
    if (in3D(c) || (c as Layer3DClip).pin || groupOf(p, c) || pinFix.get() === c.id) return null;
    const b = selectionBox(p, c.id, t, canvasRef.current!, 1, 0, 0);
    if (!b) return null;
    const flat = Math.abs(b.turn % 180) < 0.01;
    return { cx: b.left + b.w / 2, cy: b.top + b.h / 2, hw: flat ? b.w / 2 : null, hh: flat ? b.h / 2 : null, moveX: c.kind !== 'caption' };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const { x, y } = toProject(e);
    // Shift: só na horizontal ou só na vertical. Alt: sem ímã.
    let { dx, dy } = e.shiftKey ? lockAxis(x - d.sx, y - d.sy) : { dx: x - d.sx, dy: y - d.sy };
    let gx: number | null = null;
    let gy: number | null = null;
    if (d.snap && !e.altKey) {
      const tol = SNAP_SCREEN_PX / zk;
      const sx = d.snap.moveX && dx !== 0 ? snapAxis(d.snap.cx + dx, d.snap.hw, W, tol) : null;
      const sy = dy !== 0 ? snapAxis(d.snap.cy + dy, d.snap.hh, H, tol) : null;
      if (sx) (dx += sx.delta), (gx = sx.guide);
      if (sy) (dy += sy.delta), (gy = sy.guide);
    }
    d.dx = Math.round(dx);
    d.dy = Math.round(dy);
    // A caixa da seleção anda junto com a camada (direto no estilo: nada de renderizar a prévia a cada passo do mouse).
    if (d.snap && selBoxRef.current) selBoxRef.current.style.translate = `${(d.snap.moveX ? d.dx : 0) * zk}px ${d.dy * zk}px`;
    setGuides((g) => (g.x === gx && g.y === gy ? g : { x: gx, y: gy }));
    draw();
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    setGuides((g) => (g.x === null && g.y === null ? g : NO_GUIDES));
    if (selBoxRef.current) selBoxRef.current.style.translate = '';
    if (!d || (d.dx === 0 && d.dy === 0)) return draw();
    const c = findClip(session.view, d.clipId);
    if (!c) return;
    if (pinFix.get() === c.id && (c as Layer3DClip).pin) {
      if (!run([{ op: 'pin', clipId: c.id, fix: { time: playback.get().time, dx: d.dx, dy: d.dy } }], 'Corrigir o lugar no vídeo')) draw();
      return;
    }
    const t = playback.get().time - c.start;
    const ops: Op[] = [];
    // Presa no 3D do vídeo: a posição dela conta na superfície, que pode estar de lado.
    const glued = in3D(c) && !!(c as Layer3DClip).glue;
    const by = glued ? glueShift(session.view, c as Layer3DClip, playback.get().time, d.dx, d.dy) : dragToOwn(session.view, c, playback.get().time, d.dx, d.dy);
    const attached = !!(c as Layer3DClip).pin || !!groupOf(session.view, c);
    // A legenda fica sempre centralizada: arrastar só muda a altura dela.
    for (const [prop, delta] of [['x', c.kind === 'caption' ? 0 : by.x], ['y', by.y]] as const) {
      if (!delta) continue;
      const q = glued || attached ? 100 : 1;
      const v = Math.round((evalClipProp(c, prop, playback.get().time) + delta) * q) / q;
      if (c.props[prop]?.keyframes.length) ops.push({ op: 'setKeyframe', clipId: c.id, prop, t: Math.min(Math.max(t, 0), c.duration), v });
      else ops.push({ op: 'setProperty', clipId: c.id, prop, value: v });
    }
    if (!ops.length) return draw();
    run(ops, 'Mover na prévia');
  };

  // ---------- máscara na prévia (MaskOverlay.tsx) ----------
  const editingMask = useMaskEdit();
  const brushOn = useMaskBrush();
  // Esc desliga o pincel da borda (antes de qualquer outro atalho do Esc, como tirar a seleção).
  useEffect(() => {
    if (!brushOn) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !maskBrush.get() || isTextEntry(document.activeElement as HTMLInputElement | null)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      maskBrush.set(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [brushOn]);
  const maskIndex = useMaskIndex();
  const drawingMask = useMaskDraw();
  const [, setMaskTick] = useState(0);
  const setMaskLive = (l: MaskLive) => {
    liveEdit = l;
    draw();
    setMaskTick((n) => n + 1);
  };

  /**
   * Os números de um arraste na prévia viram uma edição só, no instante da agulha: com pontos de animação, o ponto
   * dali (novo ou o que já estava); sem, o valor fixo.
   */
  const commitValues = (c: Clip, values: Partial<Record<string, number>>, label: string) => {
    const now = playback.get().time;
    const t = Math.min(Math.max(now - c.start, 0), c.duration);
    const ops: Op[] = [];
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined || Math.abs(v - evalClipProp(c, k, now)) < 1e-6) continue;
      if (c.props[k]?.keyframes.length) ops.push({ op: 'setKeyframe', clipId: c.id, prop: k, t, v });
      else ops.push({ op: 'setProperty', clipId: c.id, prop: k, value: v });
    }
    if (!ops.length || !run(ops, label)) draw();
  };

  // ---------- alças da camada na prévia: tamanho (os cantos) e giro (a alça redonda) ----------
  const [, setTransformTick] = useState(0);
  // A barrinha do Tamanho nas Propriedades sendo arrastada: a imagem e a caixa acompanham.
  useEffect(
    () =>
      liveProps.subscribe(() => {
        draw();
        setTransformTick((n) => n + 1);
      }),
    [draw],
  );
  // Ver máscara / conta-gotas do brilho: redesenha e, no conta-gotas, Esc cancela.
  const [picking, setPicking] = useState(false);
  const [masking, setMasking] = useState(false);
  const choosing = !!useSyncExternalStore(layerPick.subscribe, layerPick.get);
  useEffect(
    () =>
      keyView.subscribe(() => {
        const st = keyView.get();
        setPicking(!!st.picking);
        setMasking(st.view?.mode === 'mask');
        draw();
      }),
    [draw],
  );
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      keyView.cancelPick();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [picking]);
  const transformDrag = useRef<{
    clipId: string;
    mode: 'scale' | 'turn';
    /** O meio da camada e onde o arraste começou (pixels do projeto). */
    cx: number;
    cy: number;
    sx: number;
    sy: number;
    /** A escala ou o giro no começo do arraste. */
    from: number;
    /** Giro: o ângulo do ponteiro no último movimento e quanto ele já girou (passa de uma volta). */
    lastAngle: number;
    turned: number;
    /** O número ao lado do ponteiro (pixels do palco). */
    readout: { x: number; y: number; text: string } | null;
  } | null>(null);
  const pointerAngle = (x: number, y: number, cx: number, cy: number) => (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
  const onTransformDown = (e: React.PointerEvent, mode: 'scale' | 'turn', b: SelBox) => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    const c = findClip(session.view, b.clipId);
    if (!c || session.view.tracks.find((tr) => tr.id === c.trackId)?.locked) return;
    const kk = zk;
    const cx = (b.left + b.w / 2 - zx) / kk;
    const cy = (b.top + b.h / 2 - zy) / kk;
    const at = toProject(e);
    const from = mode === 'scale' ? evalClipProp(c, 'scale', playback.get().time) : flatTurn(c, playback.get().time);
    transformDrag.current = { clipId: c.id, mode, cx, cy, sx: at.x, sy: at.y, from, lastAngle: pointerAngle(at.x, at.y, cx, cy), turned: 0, readout: null };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const onTransformMove = (e: React.PointerEvent) => {
    const d = transformDrag.current;
    if (!d) return;
    const { x, y } = toProject(e);
    let v: number;
    let text: string;
    if (d.mode === 'scale') {
      // Pelo canto, a camada cresce e encolhe em volta do meio (a distância do ponteiro ao meio manda).
      const r0 = Math.max(1, Math.hypot(d.sx - d.cx, d.sy - d.cy));
      v = (d.from * Math.hypot(x - d.cx, y - d.cy)) / r0;
      // Ímã no tamanho original (Alt solta o ímã).
      if (!e.altKey && Math.abs(v - 1) < 0.02) v = 1;
      v = Math.round(Math.min(10, Math.max(0.01, v)) * 1000) / 1000;
      text = `${Math.round(v * 100)}%`;
    } else {
      const a = pointerAngle(x, y, d.cx, d.cy);
      let step = a - d.lastAngle;
      if (step > 180) step -= 360;
      else if (step < -180) step += 360;
      d.turned += step;
      d.lastAngle = a;
      v = d.from + d.turned;
      // Shift: de 15 em 15°. Sem Shift, um ímã leve no reto (0°, 90°, 180°...).
      if (e.shiftKey) v = Math.round(v / 15) * 15;
      else if (!e.altKey && Math.abs(v - Math.round(v / 90) * 90) < 3) v = Math.round(v / 90) * 90;
      v = Math.round(Math.min(3600, Math.max(-3600, v)) * 10) / 10;
      text = `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}°`;
    }
    liveEdit = { clipId: d.clipId, values: d.mode === 'scale' ? { scale: v } : { rotZ: v } };
    const st = stageRef.current?.getBoundingClientRect();
    d.readout = st ? { x: e.clientX - st.left, y: e.clientY - st.top, text } : null;
    draw();
    setTransformTick((n) => n + 1);
  };
  const onTransformUp = () => {
    const d = transformDrag.current;
    transformDrag.current = null;
    const live = liveEdit;
    liveEdit = null;
    const c = d && findClip(session.view, d.clipId);
    if (d && c && live?.values) commitValues(c, live.values, d.mode === 'scale' ? 'Tamanho na prévia' : 'Girar na prévia');
    else draw();
    setTransformTick((n) => n + 1);
  };
  const onTransformCancel = () => {
    transformDrag.current = null;
    liveEdit = null;
    draw();
    setTransformTick((n) => n + 1);
  };
  /** Dois cliques numa alça: o canto volta ao tamanho original e a redonda tira o giro. */
  const resetTransform = (b: SelBox, mode: 'scale' | 'turn') => {
    const c = findClip(session.view, b.clipId);
    if (!c || session.view.tracks.find((tr) => tr.id === c.trackId)?.locked) return;
    commitValues(c, mode === 'scale' ? { scale: 1 } : { rotZ: 0 }, mode === 'scale' ? 'Tamanho original' : 'Tirar o giro');
  };

  const total = projectDuration(view);
  const currentSource = source && sourcePlayback?.mediaId === source.id ? sourcePlayback : null;
  const draft = s.draftInfo;
  const selected = s.selection.clipIds[0] ? findClip(view, s.selection.clipIds[0]) : undefined;
  // A caixa sai do tamanho medido (não do canvas na tela, que pode estar no tamanho antigo durante esta renderização).
  // Com o arraste de uma alça, a caixa acompanha os números novos.
  const box = selected && canvasRef.current ? selectionBox(withLiveEdit(view), selected.id, pb.time, canvasRef.current, zk, zx, zy) : null;
  // As máscaras do clipe escolhido (e o desenho de uma por pontos): parado, fora do "Antes", no tempo do clipe.
  const maskClip = selected && canvasRef.current && !before && !pb.playing ? findClip(withLiveEdit(shownProject()), selected.id) : undefined;
  const maskDrawing = drawingMask && maskClip && drawingMask.clipId === maskClip.id ? drawingMask : null;
  const maskMap =
    maskClip && isMaskKind(maskClip.kind) && isActiveAt(maskClip, pb.time) && (maskCount(maskClip) > 0 || maskDrawing)
      ? layerPlaneMap(canvasRef.current!.getContext('2d')!, withLiveEdit(shownProject()), maskClip, pb.time, (v: VideoClip) => (previewPool.current?.frame(v) ?? previewPool.current?.videoSize(v) ?? null) as never, imageGetter(shownProject()))
      : null;
  const editMask = !!maskMap && (editingMask === maskClip!.id || !!maskDrawing);
  // Pincel da borda ligado: pronto quando o vídeo dele está escolhido, na agulha e com a máscara na tela.
  const brushClip = brushOn ? findClip(shownProject(), brushOn.clipId) : undefined;
  const brushReady = !!brushOn && editMask && maskClip?.id === brushOn.clipId;
  // Uma linha se mexe pelos pontos dela, no lugar das alças.
  const line = !pb.playing && !before && !editMask && !brushOn && !source ? chosenLine(shownProject()) : null;
  // As alças: camada plana parada, fora do "Antes", sem a máscara nem o texto em edição por cima e com a faixa destravada.
  const handles =
    !!box?.handles && !line && !before && !pb.playing && !editMask && !textEdit && !s.view.tracks.find((tr) => tr.id === selected?.trackId)?.locked;
  const readout = transformDrag.current?.readout ?? null;

  return (
    <div className="panel preview" ref={panel} tabIndex={-1} data-testid="preview-panel" data-fullscreen={fullscreen}>
      <div className={`stage ${source ? 'showing-source' : ''}`} ref={stageRef}>
        {/* O quadro com o zoom: com zoom, o que passa da borda do vídeo fica cortado (o quadro não cresce). */}
        <div
          ref={zoomRef}
          className={`pv-zoom ${zoomed ? 'zoomed' : ''}`}
          style={zoomed ? { clipPath: `inset(${oy}px ${ox}px ${oy}px ${ox}px round 6px)` } : undefined}
          onPointerDown={pz.onPointerDown}
          onDoubleClick={fullscreen ? pz.onDoubleClick : undefined}
          data-testid="preview-zoom"
        >
        {/* O tamanho em pixels do canvas é o do projeto vezes a escala da prévia: quem define é o draw(). */}
        <canvas
          ref={holdCanvas}
          className={picking || choosing ? 'picking' : brushOn ? 'brushing' : undefined}
          style={{ width: css.w, height: css.h, transform: pz.transform }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={onDoubleClick}
          data-testid="preview-canvas"
        />
        {!source && <SafeGuide width={css.w * pz.zoom.s} height={css.h * pz.zoom.s} left={zx} top={zy} frameW={W} frameH={H} />}
        {guides.x !== null && <div className="snap-guide" style={{ left: zx + guides.x * zk - 0.5, top: zy, width: 1, height: H * zk }} data-testid="snap-guide-x" />}
        {guides.y !== null && <div className="snap-guide" style={{ left: zx, top: zy + guides.y * zk - 0.5, width: W * zk, height: 1 }} data-testid="snap-guide-y" />}
        {box && !line && (
          <div
            className={`sel-box ${draft.clipIds.has(selected!.id) ? 'draft' : ''} ${handles ? 'with-handles' : ''}`}
            ref={selBoxRef}
            style={{ left: box.left, top: box.top, width: box.w, height: box.h, transform: box.turn ? `rotate(${box.turn}deg)` : undefined }}
            data-testid="sel-box"
          >
            {handles && (
              <>
                {CORNERS.map((corner) => (
                  <span
                    key={corner}
                    className={`sel-handle ${corner}`}
                    style={{ cursor: resizeCursor(corner, box.turn) }}
                    title="Arraste para mudar o tamanho · dois cliques: tamanho original"
                    onPointerDown={(e) => onTransformDown(e, 'scale', box)}
                    onPointerMove={onTransformMove}
                    onPointerUp={onTransformUp}
                    onPointerCancel={onTransformCancel}
                    onDoubleClick={() => resetTransform(box, 'scale')}
                    data-testid={`sel-handle-${corner}`}
                  />
                ))}
                {box.canTurn && (
                <span
                  className={`sel-turn ${box.top < 34 ? 'below' : ''}`}
                  title="Arraste para girar (Shift: de 15 em 15°) · dois cliques: sem giro"
                  onPointerDown={(e) => onTransformDown(e, 'turn', box)}
                  onPointerMove={onTransformMove}
                  onPointerUp={onTransformUp}
                  onPointerCancel={onTransformCancel}
                  onDoubleClick={() => resetTransform(box, 'turn')}
                  data-testid="sel-turn"
                />
                )}
              </>
            )}
          </div>
        )}
        {textEdit && box && selected?.id === textEdit && (selected.kind === 'title' || selected.kind === 'caption') && (
          <PreviewTextEdit key={selected.id} clipId={selected.id} text={selected.text} box={box} onClose={() => setTextEdit(null)} />
        )}
        {!pb.playing && !before && <EdgeCheckOverlay project={shownProject()} time={pb.time} k={zk} offX={zx} offY={zy} />}
        {!pb.playing && !before && <ScenePickOverlay project={shownProject()} time={pb.time} k={zk} offX={zx} offY={zy} width={css.sw} height={css.sh} />}
        {!pb.playing && !before && <CutoutBrushOverlay project={shownProject()} time={pb.time} k={zk} offX={zx} offY={zy} width={css.sw} height={css.sh} />}
        {line && (
          <LineOverlay
            key={line.id}
            project={shownProject()}
            clip={line}
            time={pb.time}
            k={zk}
            offX={zx}
            offY={zy}
            width={css.sw}
            height={css.sh}
            layerAt={(x, y) => {
              const p = shownProject();
              const frames = (v: VideoClip) => previewPool.current?.frame(v) ?? null;
              const images = imageGetter(p);
              return hitTestAll(canvasRef.current!.getContext('2d')!, p, pb.time, x, y, frames, images).find((c) => c.id !== line.id && canLink(p, c, pb.time, frames, images)) ?? null;
            }}
          />
        )}
        {!pb.playing && !before && !brushOn && !transformDrag.current && chosenFigure(shownProject()) && (
          <JointOverlay
            project={withLiveEdit(shownProject())}
            root={chosenFigure(shownProject())!}
            time={pb.time}
            k={zk}
            offX={zx}
            offY={zy}
            width={css.sw}
            height={css.sh}
            onTurn={(clipId, rotZ) => {
              liveEdit = rotZ === null ? null : { clipId, values: { rotZ } };
              draw();
              setTransformTick((n) => n + 1);
            }}
            onDone={(clipId, rotZ) => {
              liveEdit = null;
              const c = findClip(session.view, clipId);
              if (c) commitValues(c, { rotZ }, `Girar: ${c.name}`);
              setTransformTick((n) => n + 1);
            }}
          />
        )}
        {!pb.playing && !before && <GlueOverlay project={shownProject()} time={pb.time} k={zk} offX={zx} offY={zy} width={css.sw} height={css.sh} />}
        {brushOn && !before && (
          <div className={`brush-banner ${brushReady ? '' : 'warn'}`} data-testid="brush-banner">
            {brushReady ? (
              <span>Pincel da borda ligado: passe em cima da linha tracejada. Nada se move.</span>
            ) : !brushClip ? (
              <span>O vídeo do pincel não está mais no projeto.</span>
            ) : !isActiveAt(brushClip, pb.time) ? (
              <span>Pincel ligado, mas o vídeo dele não está na agulha.</span>
            ) : pb.playing ? (
              <span>Pare o vídeo para usar o pincel.</span>
            ) : (
              <span>Pincel ligado: escolha o vídeo dele para pintar.</span>
            )}
            {brushClip && !brushReady && (
              <button
                className="btn small"
                onClick={() => {
                  playback.set({ playing: false });
                  if (!isActiveAt(brushClip, playback.get().time)) playback.seek(brushClip.start + Math.min(brushClip.duration / 2, 0.5));
                  session.setSelection({ clipIds: [brushClip.id] });
                  maskEdit.set(brushClip.id, brushOn.index);
                }}
                data-testid="brush-banner-go"
              >
                Ir para o vídeo
              </button>
            )}
            <button className="btn small" onClick={() => maskBrush.set(null)} title="Desliga o pincel (Esc)" data-testid="brush-banner-off">
              Desligar (Esc)
            </button>
          </div>
        )}
        {maskMap && maskClip && (
          <MaskOverlay
            project={withLiveEdit(shownProject())}
            clip={maskClip}
            time={pb.time}
            map={maskMap}
            k={zk}
            offX={zx}
            offY={zy}
            width={css.sw}
            height={css.sh}
            editing={editingMask === maskClip.id || !!maskDrawing}
            index={Math.min(maskIndex, Math.max(0, maskCount(maskClip) - 1))}
            drawing={maskDrawing}
            locked={!!s.view.tracks.find((tr) => tr.id === maskClip.trackId)?.locked}
            setLive={setMaskLive}
            commitValues={(c, values, label) => {
              // O clipe sem os números ao vivo: só o que mudou de verdade vira edição.
              const saved = findClip(session.view, c.id);
              if (saved) commitValues(saved, values, label);
              else draw();
            }}
          />
        )}
        </div>
        {readout && (
          <div className="transform-readout" style={{ left: readout.x, top: readout.y }} data-testid="transform-readout">
            {readout.text}
          </div>
        )}
        {(masking || picking) && (
          <div className="shine-flag" style={{ left: ox + 8, top: oy + 8 }} data-testid="shine-flag">
            <span className="badge">{picking ? 'Conta-gotas: clique na cor (Esc cancela)' : 'Ver máscara: a área escolhida fica clara'}</span>
            <button className="btn small" onClick={() => (picking ? keyView.cancelPick() : keyView.setMask(null))} title={picking ? 'Cancelar o conta-gotas' : 'Desligar o Ver máscara'} data-testid="shine-flag-off">
              ✕
            </button>
          </div>
        )}
        {choosing && (
          <div className="shine-flag" style={{ left: ox + 8, top: oy + 8 }} data-testid="pick-flag">
            <span className="badge">Clique na outra camada (Esc cancela)</span>
            <button className="btn small" onClick={layerPick.cancel} title="Cancelar" data-testid="pick-flag-off">
              ✕
            </button>
          </div>
        )}
        {!source && <No3DNote project={view} style={{ left: ox + 8, right: ox + 8, top: oy + 8 }} />}
        {!source && <MissingNote project={view} style={{ left: ox + 8, right: ox + 8, bottom: oy + 8 }} />}
        {zoomed && (
          <ZoomControls zoom={pz.zoom} onIn={() => pz.by(ZOOM_STEP)} onOut={() => pz.by(1 / ZOOM_STEP)} onReset={pz.reset} className="pv-zoom-ctl" style={{ right: ox + 8, bottom: oy + 8 }} />
        )}
        {peeking ? (
          <div className="draft-flag" data-testid="peek-flag">
            <span className="badge" title="Esta etapa ainda está na fila: a prévia mostra como fica quando ela entrar. A linha do tempo continua no rascunho aberto.">
              Prévia: {peeking.label} (ainda não entrou)
            </span>
          </div>
        ) : s.activeStep && (
          <div className="draft-flag">
            <span className="badge">{before ? 'Antes do rascunho' : `Rascunho: ${s.activeStep.label}`}</span>
            {draft.ripple && (
              <>
                <button className={`btn small ${before ? 'on' : ''}`} aria-pressed={before} title="Ver o projeto sem o rascunho" onClick={() => setCompare(true)} data-testid="ab-before">
                  Antes
                </button>
                <button className={`btn small ${before ? '' : 'on'}`} aria-pressed={!before} title="Ver o projeto com o rascunho" onClick={() => setCompare(false)} data-testid="ab-after">
                  Depois
                </button>
              </>
            )}
          </div>
        )}
        {view.clips.length === 0 && <div className="empty" style={{ position: 'absolute' }}>Adicione um MP4 em “Mídia” para começar.</div>}
        <EmptyFormatChoices />
        {source && (
          <SourceVideoPreview key={source.id} media={source} fullscreen={fullscreen} enterFullscreen={enter} onPlaybackChange={setSourcePlayback} />
        )}
      </div>
      <div className="transport transport-centered" hidden={!!source || fullscreen}>
        <div className="transport-left">
          <div className="transport-now">
            <span className="time" data-testid="timecode">
              <PlayheadField
                text={fmtTime(pb.time, fps)}
                title="Clique e digite um tempo (ex.: 8,47 ou 0:08.47): a agulha vai ao quadro mais perto"
                parse={(v) => parseClock(v)}
                onGo={(t) => playback.seek(nearestFrameTime(t, fps, total))}
                testId="timecode-now"
              />{' '}
              / {fmtTime(total, fps)}
            </span>
            {pb.playing && pb.rate !== 1 && (
              <span
                className="badge shuttle-rate"
                title="Velocidade da prévia (só para conferir; o vídeo exportado não muda). L acelera, J toca ao contrário, K ou Espaço param."
                data-testid="shuttle-rate"
              >
                {shuttleLabel(pb.rate)}
              </span>
            )}
            <span className="hint frame-no" title="Número do quadro (a partir de 0), útil para pedir “do quadro 15 ao 45”. Clique e digite um quadro para ir até ele.">
              quadro{' '}
              <PlayheadField
                text={String(frameAt(pb.time, fps))}
                title="Clique e digite o número do quadro"
                parse={(v) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) / fps : null)}
                onGo={(t) => playback.seek(nearestFrameTime(t, fps, total))}
                testId="frame-no"
              />
            </span>
          </div>
          <PreviewStatusLine playing={pb.playing} liveFps={liveFps} live={live} />
        </div>
        {/* Os botões de tocar ficam no meio, como num player: início, −10 s, tocar/pausar, +10 s, fim. */}
        <PlayerButtons
          playing={pb.playing}
          togglePlayback={togglePlay}
          jump={jumpFullscreen}
          toStart={() => playback.seek(0)}
          toEnd={() => playback.seek(Math.max(0, total - 1 / fps))}
        />
        {/* Proxy, qualidade, medidor e volume andam juntos: sem espaço, descem juntos para uma segunda linha. */}
        <div className="transport-right">
          <button
            type="button"
            className={`btn ghost icon${loop ? ' on' : ''}`}
            aria-pressed={loop}
            aria-label="Repetir"
            title="Repetir: ao chegar no fim, toca de novo. Com um trecho marcado (teclas I e O), repete só o trecho: bom para acertar uma animação."
            data-testid="preview-loop"
            onClick={() => loopPlay.set(!loop)}
          >
            {Icon.loop}
          </button>
          <SafeGuideButton frameW={W} frameH={H} />
          <FullscreenButton onClick={enter} />
          <SaveFrameButton disabled={view.clips.length === 0} />
          <PreviewTools playing={pb.playing} liveFps={liveFps} level={level} quality={quality} />
          <span style={{ color: 'var(--muted)' }}>{volume > 0 ? Icon.volume : Icon.mute}</span>
          <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(Number(e.target.value))} title="Volume da prévia" />
        </div>
      </div>
      {fullscreen && (
        <FullscreenTransport
          time={source ? currentSource?.time ?? 0 : pb.time}
          duration={source ? currentSource?.duration ?? 0 : total}
          end={source ? currentSource?.duration ?? 0 : Math.max(0, total - 1 / fps)}
          fps={fps}
          playing={source ? currentSource?.playing ?? false : pb.playing}
          rate={source || !pb.playing ? 1 : pb.rate}
          seek={seekFullscreen}
          togglePlayback={togglePlay}
          jump={jumpFullscreen}
          exit={exit}
        />
      )}
    </div>
  );
}

/** O ímã de um arraste na prévia: meio e metade do tamanho da camada no começo (px do projeto; metade null = girada). */
interface DragSnap {
  cx: number;
  cy: number;
  hw: number | null;
  hh: number | null;
  /** A legenda só muda de altura: o ímã não mexe nela de lado. */
  moveX: boolean;
}

const NO_GUIDES: { x: number | null; y: number | null } = { x: null, y: null };

/** Salvar o quadro da agulha como imagem (PNG ou JPG), na qualidade da exportação: a capa do vídeo. */
/**
 * O tempo (ou o quadro) da agulha que vira um campo ao clicar: Enter leva a agulha ao que foi digitado (o quadro mais
 * perto), Esc ou sair do campo desiste.
 */
function PlayheadField({ text, title, parse, onGo, testId }: { text: string; title: string; parse: (v: string) => number | null; onGo: (t: number) => void; testId: string }) {
  const [edit, setEdit] = useState<string | null>(null);
  if (edit === null)
    return (
      <button type="button" className="playhead-field" title={title} onClick={() => setEdit(text)} data-testid={testId}>
        {text}
      </button>
    );
  return (
    <input
      className="input playhead-input"
      autoFocus
      value={edit}
      size={Math.max(3, edit.length + 1)}
      onChange={(e) => setEdit(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => setEdit(null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') setEdit(null);
        if (e.key !== 'Enter') return;
        const t = parse(edit);
        if (t === null) {
          showToast('Não entendi esse tempo: use 8,47 ou 0:08.47 (ou o número do quadro).', true);
          return;
        }
        onGo(t);
        setEdit(null);
      }}
      data-testid={`${testId}-input`}
    />
  );
}

function SaveFrameButton({ disabled }: { disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn ghost icon"
      title="Salvar este quadro como imagem (PNG ou JPG), na qualidade da exportação. Bom para a capa do vídeo."
      disabled={disabled || busy}
      onClick={() => {
        setBusy(true);
        void saveFrameAndTell().finally(() => setBusy(false));
      }}
      data-testid="save-frame"
    >
      {Icon.snapshot}
    </button>
  );
}

const QUALITY_TEXT: Record<PreviewQuality, string> = { auto: 'Auto', full: 'Máxima', half: 'Média', quarter: 'Leve' };

/** A frase que diz como a prévia está e, se trava, por quê. O clique liga e desliga o preparo automático. */
function PreviewStatusLine({ playing, liveFps, live }: { playing: boolean; liveFps: number | null; live: typeof NOT_LIVE }) {
  const rc = useRenderCache();
  const queue = useExportQueue();
  const p = shownProject();
  // O que falta preparar percorre o projeto inteiro: só depois de a pessoa parar de mexer.
  const settledP = useSettled(p);
  const time = playback.get().time;
  const sum = proxies.summary(p);
  const running = queue.running();
  const st = previewStatus({
    playing,
    shown: liveFps,
    target: p.settings.fps,
    waiting: live.waiting,
    fromCache: live.fromCache,
    heavy: playing ? rc.heavyAt(p, time) : null,
    proxies: proxies.enabled() ? sum.working : 0,
    proxyProgress: sum.progress ?? 0,
    proxyHere:
      playing &&
      proxies.enabled() &&
      videosToShow(p, time).some(({ clip }) => {
        const m = p.media.find((x) => x.id === clip.mediaId);
        const s = m && proxies.status(m.path)?.state;
        return s === 'queued' || s === 'working';
      }),
    exporting: running ? running.frame / Math.max(1, running.total) : null,
    prep: rc.preparing(settledP),
    auto: rc.auto(),
  });
  // Tocando, a frase não troca a cada meio segundo: um aviso fica pelo menos dois segundos na tela.
  const kept = useRef({ at: 0, st });
  const now = performance.now();
  const alert = (t: string) => t === 'bad' || t === 'warn';
  if (!playing || alert(st.tone) || !alert(kept.current.st.tone) || now - kept.current.at > 2000) kept.current = { at: now, st };
  const show = kept.current.st;
  if (!show.text) return null;
  const toggles = !playing && (show.tone === 'work' || show.text === 'Preparo desligado');
  return (
    <button type="button" className={`preview-status ${show.tone}`} title={show.hint} data-testid="preview-status" disabled={!toggles} onClick={() => rc.setAuto(!rc.auto())}>
      {show.text}
    </button>
  );
}

/** Proxy, qualidade da prévia e medidor de quadros por segundo, na barra de baixo da prévia. */
function PreviewTools({ playing, liveFps, level, quality }: { playing: boolean; liveFps: number | null; level: AutoLevel; quality: PreviewQuality }) {
  const p = shownProject();
  const { width: W, height: H, fps } = p.settings;
  const sum = proxies.summary(p);
  const on = proxies.enabled();
  const fpsText = Math.round(fps * 1000) / 1000;
  let proxyText = 'Original';
  let proxyTitle = 'A prévia está usando os vídeos originais. Clique para usar as cópias leves (proxies), que tocam mais lisas.';
  if (on && sum.ready) {
    proxyText = 'Proxy 540p';
    proxyTitle = 'A prévia está usando cópias leves (540p) dos vídeos. O vídeo exportado sai sempre do original, na qualidade total. Clique para ver o original.';
  } else if (on && sum.working) {
    proxyText = `Proxy ${Math.round((sum.progress ?? 0) * 100)}%`;
    proxyTitle = 'Preparando as cópias leves (540p) dos vídeos, em segundo plano. Enquanto isso, a prévia usa o original.';
  }
  const grade = playing && liveFps !== null ? fpsGrade(liveFps, fps) : 'idle';
  return (
    <>
      {sum.relevant && (
        <button
          className={`chip-btn ${on && sum.ready ? 'on' : ''}`}
          aria-pressed={on}
          title={proxyTitle}
          onClick={() => proxies.setEnabled(!on)}
          data-testid="proxy-toggle"
        >
          {proxyText}
        </button>
      )}
      <label
        className="mini-field"
        title={`Qualidade da prévia enquanto toca. Leve: menos pixels e cópias leves das imagens grandes, para tocar mais liso. Média: o meio-termo. Máxima: tudo inteiro. Auto: começa em Média e passa para Leve se travar. Parada, a prévia mostra sempre a qualidade máxima, e o vídeo exportado não muda. Os trechos pesados (laranja na linha do tempo) são preparados sozinhos. Projeto: ${W}×${H}, ${fpsText} fps.`}
      >
        <span>Prévia</span>
        <select value={quality} onChange={(e) => proxies.setQuality(e.target.value as PreviewQuality)} data-testid="preview-quality">
          {(['auto', 'full', 'half', 'quarter'] as const).map((q) => (
            <option key={q} value={q}>
              {q === 'auto' ? `Auto (${scaleLabel(level)})` : QUALITY_TEXT[q]}
            </option>
          ))}
        </select>
      </label>
      <span
        className={`fps-meter ${grade}`}
        title={playing ? 'Quadros por segundo que a prévia está mostrando (verde: lisa).' : `O projeto tem ${fpsText} quadros por segundo. Tocando, aqui aparece quantos a prévia consegue mostrar.`}
        data-testid="preview-fps"
      >
        <i />
        {playing && liveFps !== null ? `${Math.round(liveFps)} fps` : `${Math.round(fps)} fps`}
      </span>
    </>
  );
}

/**
 * J (`dir` −1) e L (`dir` 1), como no Premiere: L toca e, de novo, dobra a velocidade da prévia (2×, 4×, 8×); J toca
 * ao contrário e dobra para trás. K (`dir` 0) para e volta a 1×. Só a conferida muda: o projeto não.
 */
export function shuttle(dir: 1 | -1 | 0): void {
  if (shuttleSourceVideo(dir)) return;
  const { playing, rate, time } = playback.get();
  if (dir === 0) {
    if (playing) playback.set({ playing: false });
    return;
  }
  const p = shownProject();
  const end = projectDuration(p);
  if (end <= 0) return;
  const next = nextShuttleRate(playing, rate, dir);
  if (next > 0 && !playing && time >= end - 1.5 / p.settings.fps) playback.seek(0);
  // No começo não há para onde voltar.
  if (next < 0 && time <= 1e-6) return;
  playback.set({ playing: true, rate: next });
}

export function togglePlay() {
  if (toggleSourceVideo()) return;
  const { playing, time } = playback.get();
  const p = shownProject();
  const end = projectDuration(p);
  const fps = p.settings.fps;
  // Com o Repetir ligado, tocar começa dentro do trecho que repete (a agulha fora dele vai para o começo).
  const lp = !playing && loopPlay.get() ? loopRange(marks.get(), Math.max(0, end - 1 / fps), fps) : null;
  if (lp && (time < lp[0] || time >= lp[1] - 0.5 / fps)) playback.seek(lp[0]);
  else if (!playing && time >= end - 1.5 / fps) playback.seek(0);
  playback.set({ playing: !playing && end > 0 });
}

/** A caixa da camada escolhida na prévia (pixels da tela), sem o giro, e o giro dela (graus) em volta do meio. */
/** A linha se prende numa camada de verdade: nem o fundo do quadro, nem legenda, nem outra linha. */
function canLink(p: Project, c: Clip, t: number, frames: Parameters<typeof isBackdrop>[3], images: Parameters<typeof isBackdrop>[4]): boolean {
  if (!isLayer3DKind(c.kind) || isBackdrop(p, c, t, frames, images)) return false;
  if (c.kind !== 'shape') return true;
  const full = c.shape.width * evalClipProp(c, 'scale', t) >= p.settings.width * 0.95 && c.shape.height * evalClipProp(c, 'scale', t) >= p.settings.height * 0.95;
  return !c.behind && !full && !c.shape.points;
}

type SelBox = { clipId: string; left: number; top: number; w: number; h: number; turn: number; handles: boolean; canTurn: boolean };

const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
/** Direção de cada canto a partir do meio (graus, sentido horário a partir da direita). */
const CORNER_ANGLE: Record<(typeof CORNERS)[number], number> = { se: 45, sw: 135, nw: 225, ne: 315 };
/** A seta do mouse num canto, já com o giro da camada. */
function resizeCursor(corner: (typeof CORNERS)[number], turn: number): string {
  const a = (((CORNER_ANGLE[corner] + turn) % 180) + 180) % 180;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(a / 45) % 4];
}

/**
 * Clicar numa camada de um grupo escolhe o grupo inteiro; com ele (ou uma camada dele) já escolhido, o clique pega a
 * própria camada só se a pessoa já estava dentro dele (dois cliques entram).
 */
function groupToPick(p: Project, hit: Clip): Clip {
  let top: Clip | undefined;
  for (let g = groupOf(p, hit); g && g !== top; g = groupOf(p, g)) top = g;
  if (!top) return hit;
  const inside = new Set(groupMembers(p, top.id).map((c) => c.id));
  if (!session.selection.clipIds.some((id) => inside.has(id))) return top;
  // Numa cena com gente, lá dentro o clique pega a pessoa inteira; as partes dela, só com uma delas já escolhida.
  const person = figureOf(p, hit);
  return person && person !== top && !session.selection.clipIds.some((id) => id !== person.id && figureOf(p, findClip(p, id)) === person) ? person : hit;
}

/**
 * A caixa em volta da camada escolhida. Camada plana: o retângulo dela sem o giro (a tela gira a caixa) e as alças de
 * tamanho e giro (a legenda só tem as de tamanho). No 3D: a caixa em volta do que a câmera mostra, sem alças (o gizmo
 * fica na tela Motion 3D); presa no 3D do vídeo, com as de tamanho.
 */
function selectionBox(p: Project, id: string, time: number, canvas: HTMLCanvasElement, k: number, offX: number, offY: number): SelBox | null {
  let c = findClip(p, id);
  if (!c || c.kind === 'audio' || c.kind === 'camera' || c.kind === 'effect' || c.kind === 'sfx' || !isActiveAt(c, time)) return null;
  const ctx = canvas.getContext('2d')!;
  const frames = (v: VideoClip) => previewPool.current?.frame(v) ?? previewPool.current?.videoSize(v) ?? null;
  const images = imageGetter(p);
  if (isGroup(c)) {
    // Grupo: a caixa em volta de todas as camadas dele que estão na tela. As contas do projeto inteiro são feitas uma vez
    // só, e os grupos de dentro ficam de fora (as camadas deles já estão na lista): numa cena com gente são centenas.
    const q = settled(p, c, time).p;
    const all = groupMembers(p, c.id).flatMap((m) => {
      if (isGroup(m)) return [];
      const b = selectionBox(q, m.id, time, canvas, k, offX, offY);
      return b ? [boxAround(b)] : [];
    });
    if (!all.length) return null;
    const x0 = Math.min(...all.map((b) => b.x0));
    const y0 = Math.min(...all.map((b) => b.y0));
    return { clipId: c.id, left: x0, top: y0, w: Math.max(...all.map((b) => b.x1)) - x0, h: Math.max(...all.map((b) => b.y1)) - y0, turn: 0, handles: true, canTurn: true };
  }
  ({ p, c } = settled(p, c, time));
  const box = (r: { x: number; y: number; w: number; h: number }, turn = 0, handles = false, canTurn = handles): SelBox => ({
    clipId: id,
    left: offX + r.x * k,
    top: offY + r.y * k,
    w: r.w * k,
    h: r.h * k,
    turn,
    handles,
    canTurn,
  });
  if (in3D(c)) {
    // No 3D, a caixa em volta dos quatro cantos que a câmera mostra.
    const sz = planeSize(ctx, p, c as Layer3DClip, time, (v) => frames(v) as never, images);
    const q = sz && projectedQuad(cameraAt(p, time), p.settings.width, p.settings.height, planeMatrix(p, c as Layer3DClip, time), sz.w, sz.h);
    if (!q) return null;
    const xs = q.map((v) => v.x);
    const ys = q.map((v) => v.y);
    return box({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, 0, !!(c as Layer3DClip).glue, false);
  }
  const turn = flatTurn(c, time);
  if (c.kind === 'video') {
    const f = frames(c);
    return f ? box(videoRect(p, c, f, time), turn, true) : null;
  }
  if (c.kind === 'image') {
    const f = images(c as ImageClip);
    return f ? box(imageRect(p, c, f, time), turn, true) : null;
  }
  if (c.kind === 'shape') return box(shapeRect(p, c, time), turn, true);
  const L = layoutText(ctx, p, c, time);
  const w = (L.width + c.style.fontSize * 0.9) * L.scale * (L.stretch?.[0] ?? 1);
  const h = (L.height + c.style.fontSize * 0.4) * L.scale * (L.stretch?.[1] ?? 1);
  // A legenda muda de tamanho pelos cantos, mas não gira.
  return box({ x: L.cx - w / 2, y: L.cy - h / 2, w, h }, L.turn ?? 0, true, c.kind === 'title');
}

/** A caixa reta em volta de uma caixa girada. */
function boxAround(b: SelBox): { x0: number; y0: number; x1: number; y1: number } {
  const a = (b.turn * Math.PI) / 180;
  const cx = b.left + b.w / 2;
  const cy = b.top + b.h / 2;
  const ex = (Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2;
  const ey = (Math.abs(Math.sin(a)) * b.w + Math.abs(Math.cos(a)) * b.h) / 2;
  return { x0: cx - ex, y0: cy - ey, x1: cx + ex, y1: cy + ey };
}

/** Edita o texto de um título ou legenda ali mesmo, por cima da prévia. Enter aplica, Shift+Enter quebra a linha, Esc cancela. */
function PreviewTextEdit({ clipId, text, box, onClose }: { clipId: string; text: string; box: { left: number; top: number; w: number; h: number }; onClose: () => void }) {
  const [value, setValue] = useState(text);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    onClose();
    if (commit && value !== text) run([{ op: 'updateClip', clipId, set: { text: value } }], 'Editar texto');
  };
  return (
    <textarea
      ref={ref}
      className="input text-edit"
      data-testid="preview-text-edit"
      title="Enter aplica o texto; Shift+Enter quebra a linha; Esc cancela"
      style={{ left: box.left, top: box.top, width: Math.max(box.w, 180), height: Math.max(box.h, 46) }}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), finish(true));
        if (e.key === 'Escape') finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}

