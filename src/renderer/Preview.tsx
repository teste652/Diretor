import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fontsReady, onFontsLoaded } from './fonts';
import { type Clip, type ImageClip, type Layer3DClip, type Project, type VideoClip, findClip, in3D, projectDuration } from '../core/model';
import type { Op } from '../core/operations';
import { AUTO_SETTLE_MS, type AutoLevel, FpsMeter, fpsGrade, nextAutoLevel, type PreviewQuality, previewScale, scaleLabel, TOO_SLOW } from '../core/previewQuality';
import { evalClipProp, flatTurn } from '../core/properties';
import { hitTest, imageRect, isActiveAt, layoutText, planeRect, planeSize, renderFrame, shapeRect, sourceTime, videoRect, videosToShow } from '../core/render';
import { type MaskProp, maskAt } from '../core/mask';
import { propDef } from '../core/properties';
import { cameraAt, projectedQuad, worldMatrix } from '../core/scene3d';
import { heldSourceTime, transitionSpans } from '../core/transitions';
import { snapToFrame } from '../core/time';
import { GLCompositor } from './glCompositor';
import { colorize } from './colorPass';
import { transition } from './transitionPass';
import { scene3d } from './scene3dPass';
import { pages } from './pages';
import { imageGetter, imagePool } from './images';
import { audioEngine } from './audioEngine';
import { clipGain } from '../core/audio/plan';
import { proxies, useProxies } from './proxies';
import { type CacheRange, renderCache } from './renderCache';
import { fmtTime, frameAt, playback, session, setCompare, shownProject, useCompare, useMaskEdit, usePlayback, useSession } from './store';
import { Icon, run, showToast } from './ui';
import { mediaUrl, SEEK_EPSILON, VideoPool, seekExact } from './video';
import { EmptyFormatChoices } from './FormatPicker';
import { type SourcePlayback, seekSourceVideo, shuttleSourceVideo, SourceVideoPreview, toggleSourceVideo } from './SourceVideoPreview';
import { sourcePreview, useSourcePreview } from './sourcePreview';
import { FullscreenButton, FullscreenTransport, JUMP_SECONDS, usePreviewFullscreen } from './FullscreenPreview';
import { nextToPrefetch, PREFETCH_SECONDS } from './videoSlots';
import { speedOf, toTimeline } from '../core/speed';
import { elementRate, nextShuttleRate, shuttleLabel } from './shuttle';
import { saveFrameAndTell } from './frameImage';

export const previewPool: { current: VideoPool | null } = { current: null };

/**
 * Máscara, tamanho ou giro sendo arrastados na prévia: os números novos valem na imagem até soltar (aí viram uma
 * edição só).
 */
let liveEdit: { clipId: string; values: Partial<Record<MaskProp | 'scale' | 'rotZ', number>> } | null = null;
function withLiveEdit(p: Project): Project {
  const live = liveEdit;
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
} = {
  audio: null,
  engine: audioEngine,
  drawnBy: '2d',
  cacheKey: null,
  gpu: () => glCompositor()?.renderer ?? null,
  usesGl: () => !!glCompositor(),
};

/** O vídeo de um trecho renderizado (um elemento só; trocar de trecho troca o arquivo). */
const cachePlayer = {
  el: null as HTMLVideoElement | null,
  path: '',
  open(path: string): HTMLVideoElement {
    if (!this.el) {
      this.el = document.createElement('video');
      this.el.preload = 'auto';
      this.el.playsInline = true;
    }
    if (this.path !== path) {
      this.path = path;
      this.el.src = mediaUrl(path);
    }
    return this.el;
  },
  pause(): void {
    if (this.el && !this.el.paused) this.el.pause();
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
  const opts = { getVideoFrame: (c: VideoClip) => pool.frame(c), getImage: imageGetter(p), scale: k, colorize, transition, scene3d };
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

/** Quem quer saber que a prévia desenhou um quadro novo (a tela Cor redesenha o Antes e o Depois). */
const drawnListeners = new Set<() => void>();
export function onPreviewDrawn(fn: () => void): () => void {
  drawnListeners.add(fn);
  return () => drawnListeners.delete(fn);
}

// Última sincronização da prévia parada (vídeos posicionados + quadro desenhado).
let lastSync: Promise<void> = Promise.resolve();
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Resolve quando a prévia mostra o quadro do playhead atual (usado pelo teste de ponta a ponta). */
export async function previewSettled(): Promise<void> {
  await fontsReady();
  await nextFrame();
  await nextFrame();
  await lastSync;
  await nextFrame();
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
  const source = useSourcePreview();
  const [sourcePlayback, setSourcePlayback] = useState<SourcePlayback | null>(null);
  const { panel, fullscreen, enter, exit } = usePreviewFullscreen(togglePlay, jumpFullscreen, shuttle);
  const comparing = useCompare();
  const px = useProxies();
  const quality = px.quality();
  /** Quadros por segundo da prévia tocando (null: parada ou medindo ainda). */
  const [liveFps, setLiveFps] = useState<number | null>(null);
  const [level, setLevel] = useState<AutoLevel>(autoLevel);
  // O projeto que a prévia mostra: a view ou, no "Antes", o projeto gravado.
  const view = shownProject();
  /** "Antes": a prévia mostra o projeto sem o rascunho (a mesma condição de shownProject). */
  const before = comparing && s.draftInfo.ripple;
  const { width: W, height: H, fps } = view.settings;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Tamanho do canvas na tela e do palco (o canvas fica no meio dele).
  const [css, setCss] = useState({ w: 640, h: 360, sw: 640, sh: 360 });
  const [volume, setVolumeState] = useState(0.9);
  // O volume fica num ref: mexer no controle não reinicia a reprodução.
  const volumeRef = useRef(0.9);
  const setVolume = (v: number) => {
    volumeRef.current = v;
    audioEngine.setMonitor(v);
    setVolumeState(v);
  };
  const drag = useRef<{ clipId: string; sx: number; sy: number; dx: number; dy: number } | null>(null);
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

  const draw = useCallback(() => {
    const cv = canvasRef.current;
    const pool = previewPool.current;
    if (!cv || !pool) return;
    const p = withLiveEdit(shownProject());
    const { time, playing } = playback.get();
    // Tocando na tela Motion 3D, quem desenha é a vista dela (a prévia escondida só leva os vídeos).
    if (playing && pages.get() === 'motion') return;
    // Tocando, desenha em menos pixels (qualidade da prévia); parada, sempre o quadro inteiro.
    const k = previewScale(proxies.quality(), playing, autoLevel);
    const cw = Math.max(1, Math.round(p.settings.width * k));
    const ch = Math.max(1, Math.round(p.settings.height * k));
    if (cv.width !== cw || cv.height !== ch) {
      cv.width = cw;
      cv.height = ch;
    }
    const ctx = cv.getContext('2d')!;
    const opts = {
      getVideoFrame: (c: VideoClip) => pool.frame(c),
      getImage: imageGetter(p),
      dragOffset: drag.current ? { clipId: drag.current.clipId, dx: drag.current.dx, dy: drag.current.dy } : null,
      scale: k,
      colorize,
      transition,
      scene3d,
    };
    const cache = playing ? cached.current : null;
    if (cache && cache.el.readyState >= 2) {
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
    if (playing) meter.frame(performance.now(), Math.round(time * p.settings.fps));
    else for (const fn of drawnListeners) fn();
  }, []);

  if (!previewPool.current)
    previewPool.current = new VideoPool(
      () =>
        requestAnimationFrame(() => {
          if (!framesGate.current || framesGate.current()) draw();
        }),
      true,
      (path, msg) => {
        // Proxy que não abriu: a prévia volta ao original, sem alarde (o vídeo continua editável).
        if (proxies.isProxyFile(path)) return proxies.markBroken(path);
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

  // Parado: posiciona cada vídeo ativo no quadro exato e redesenha.
  useEffect(() => {
    const pool = previewPool.current!;
    pool.prune(view);
    pool.warm(view);
    if (pb.playing) return;
    for (const el of pool.all()) if (!el.paused) el.pause();
    const t = pb.time;
    audioEngine.warm(view, t);
    // Os vídeos à vista e, numa transição, os dois lados dela (cada um no seu ponto do arquivo).
    const shown = videosToShow(view, t);
    const protect = new Set(shown.map((x) => x.clip.id));
    const els = shown.map((x) => ({ src: x.src, el: pool.element(x.clip, view, protect) })).filter((x): x is { src: number; el: HTMLVideoElement } => !!x.el);
    const settled = els.every(({ src, el }) => !!el.error || (el.readyState >= 2 && !el.seeking && Math.abs(el.currentTime - (src + SEEK_EPSILON)) < 1e-3));
    lastSync = Promise.all(els.map(({ src, el }) => seekExact(el, src))).then(() => {
      if (!playback.get().playing) draw();
    });
    // Só desenha já se nenhum vídeo precisa buscar quadro: durante a busca o
    // canvas continua mostrando o quadro anterior (sem piscar preto).
    if (settled) draw();
  }, [view, pb.time, pb.playing, draw, px.version()]);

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
    // O som pelo motor de áudio (o mesmo da exportação) quando todo o som do projeto já foi preparado. Mais rápido, o
    // som vem dos próprios vídeos (o Chromium acelera sem mudar o tom); ao contrário, a prévia fica muda.
    let engineOn = rate === 1 && audioEngine.start(shownProject(), anchor.t);
    previewState.audio = engineOn ? 'motor' : reverse ? null : 'videos';
    // Toca os vídeos ativos, prepara o pedaço da próxima emenda e pausa o resto.
    const sync = (p: typeof view, t: number, hard: boolean) => {
      const videoTrack = p.tracks.find((tr) => tr.kind === 'video');
      // Os vídeos à vista e os dois lados de uma transição (o de depois começa antes do corte, o de antes continua).
      const shown = videosToShow(p, t);
      const active = shown.map((x) => x.clip);
      const protect = new Set(active.map((c) => c.id));
      const playing = new Set<HTMLVideoElement>();
      for (const { clip: c, src, hold } of shown) {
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
        if (engineOn) el.muted = true;
        else {
          // Fora do próprio pedaço (o lado de uma transição), o som fica com o motor ou com o vídeo do pedaço.
          const inside = isActiveAt(c, t);
          el.volume = Math.max(0, Math.min(1, volumeRef.current * clipGain(p, c)));
          el.muted = !inside || c.muted || !!videoTrack?.hidden || !!videoTrack?.muted;
        }
        // O arquivo anda `speed` segundos por segundo da linha do tempo (velocidade do clipe), vezes a da prévia.
        const base = elementRate(speedOf(c), rate);
        const want = src;
        const diff = want - el.currentTime;
        const off = Math.abs(diff);
        const k = Math.max(1, base);
        if ((hard && off > 1e-3) || off > 0.3 * k) el.currentTime = want;
        // Com o som como relógio, o vídeo acompanha acelerando ou freando um pouquinho (sem pular quadro).
        else if (engineOn) {
          const r = off < 0.03 * k ? base : base * (1 + Math.max(-0.08, Math.min(0.08, diff / k)));
          if (Math.abs(el.playbackRate - r) > 0.005 * base) el.playbackRate = r;
        } else if (Math.abs(el.playbackRate - base) > 1e-3) el.playbackRate = base;
        if (el.paused) void el.play().catch(() => undefined);
      }
      const spans = transitionSpans(p);
      const next = nextToPrefetch(p, t, active);
      // O lado de depois de uma transição é buscado no ponto em que ele aparece (antes do corte), logo abaixo.
      if (next && !spans.some((sp) => sp.b.id === next.id)) pool.prefetch(next, p, protect);
      for (const sp of spans) {
        if (sp.t0 <= t || sp.t0 > t + PREFETCH_SECONDS || protect.has(sp.b.id)) continue;
        pool.prefetch(sp.b, p, protect, heldSourceTime(p, sp.b, sp.t0).src);
      }
      for (const el of pool.all()) if (!playing.has(el) && !el.paused) el.pause();
    };
    const masterTime = (p: typeof view, t: number): number | null => {
      for (const c of activeVideos(p, t)) {
        // O quadro parado não anda: não serve de relógio.
        if (c.freeze) continue;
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
        if (el.paused) void el.play().catch(() => undefined);
        if (!engineOn && !el.paused && !el.seeking && el.readyState >= 3) {
          const ct = cr.start + el.currentTime;
          if (Math.abs(ct - t) < 0.5) {
            t = ct;
            anchor = { wall: now, t };
          }
        }
        // Perto do fim do trecho, os vídeos de depois já esperam no quadro certo.
        if (cr.end - t < 1) prepareAt(p, cr.end);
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
        if (nx?.path) {
          const el = cachePlayer.open(nx.path);
          if (el.paused && !el.seeking && el.currentTime > 0.05) el.currentTime = 0;
        }
      }
      const last = Math.max(0, projectDuration(p) - 1 / p.settings.fps);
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
      if (cache) {
        if (cache.el.readyState >= 2 && !cache.el.seeking) draw();
      } else {
        sync(p, t, false);
        if (framesReady(p, t)) draw();
      }
      // A cada meio segundo: quadros novos desenhados, menos os que o vídeo descartou.
      if (now - lastMeasure >= 500) {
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
      if (cachePlayer.el) cachePlayer.el.playbackRate = 1;
      cached.current = null;
      session.setPlayhead(playback.get().time);
      setLiveFps(null);
    };
  }, [pb.playing, pb.rate, draw]);

  const toProject = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    // No "Antes" só se olha: clicar não seleciona nem arrasta.
    if (before) return;
    const ctx = canvasRef.current!.getContext('2d')!;
    const { x, y } = toProject(e);
    const p = shownProject();
    const hit = hitTest(ctx, p, playback.get().time, x, y, (c) => previewPool.current!.frame(c), imageGetter(p));
    if (!hit) {
      session.setSelection({ clipIds: [] });
      return;
    }
    session.setSelection({ clipIds: [hit.id] });
    if (session.view.tracks.find((t) => t.id === hit.trackId)?.locked) return;
    drag.current = { clipId: hit.id, sx: x, sy: y, dx: 0, dy: 0 };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  /** Clique duplo num título ou legenda: edita o texto ali mesmo, na caixa da prévia. */
  const onDoubleClick = (e: React.MouseEvent) => {
    if (before) return;
    const ctx = canvasRef.current!.getContext('2d')!;
    const { x, y } = toProject(e);
    const p = shownProject();
    const hit = hitTest(ctx, p, playback.get().time, x, y, (c) => previewPool.current!.frame(c), imageGetter(p));
    if (!hit || (hit.kind !== 'title' && hit.kind !== 'caption')) return;
    if (session.view.tracks.find((t) => t.id === hit.trackId)?.locked) return;
    drag.current = null;
    playback.set({ playing: false });
    session.setSelection({ clipIds: [hit.id] });
    setTextEdit(hit.id);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const { x, y } = toProject(e);
    drag.current.dx = Math.round(x - drag.current.sx);
    drag.current.dy = Math.round(y - drag.current.sy);
    draw();
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || (d.dx === 0 && d.dy === 0)) return draw();
    const c = findClip(session.view, d.clipId);
    if (!c) return;
    const t = playback.get().time - c.start;
    const ops: Op[] = [];
    // A legenda fica sempre centralizada: arrastar só muda a altura dela.
    for (const [prop, delta] of [['x', c.kind === 'caption' ? 0 : d.dx], ['y', d.dy]] as const) {
      if (!delta) continue;
      const v = Math.round(evalClipProp(c, prop, playback.get().time) + delta);
      if (c.props[prop]?.keyframes.length) ops.push({ op: 'setKeyframe', clipId: c.id, prop, t: Math.min(Math.max(t, 0), c.duration), v });
      else ops.push({ op: 'setProperty', clipId: c.id, prop, value: v });
    }
    if (!ops.length) return draw();
    run(ops, 'Mover na prévia');
  };

  // ---------- máscara na prévia ----------
  const editingMask = useMaskEdit();
  const [, setMaskTick] = useState(0);
  const maskDrag = useRef<{
    clipId: string;
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se';
    sx: number;
    sy: number;
    from: Record<'maskX' | 'maskY' | 'maskW' | 'maskH', number>;
    plane: { w: number; h: number };
    /** Giro da camada (graus): o arraste entra no espaço dela, onde a máscara fica. */
    turn: number;
  } | null>(null);
  const onMaskDown = (e: React.PointerEvent, mode: 'move' | 'nw' | 'ne' | 'sw' | 'se', mb: NonNullable<ReturnType<typeof maskBox>>) => {
    e.stopPropagation();
    e.preventDefault();
    const c = findClip(session.view, mb.clipId);
    if (!c || session.view.tracks.find((tr) => tr.id === c.trackId)?.locked) return;
    const ev = (k: MaskProp) => evalClipProp(c, k, playback.get().time);
    const at = toProject(e);
    maskDrag.current = {
      clipId: c.id,
      mode,
      sx: at.x,
      sy: at.y,
      from: { maskX: ev('maskX'), maskY: ev('maskY'), maskW: ev('maskW'), maskH: ev('maskH') },
      plane: { w: mb.plane.w, h: mb.plane.h },
      turn: mb.turn,
    };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const onMaskMove = (e: React.PointerEvent) => {
    const d = maskDrag.current;
    if (!d) return;
    const { x, y } = toProject(e);
    // Na camada girada, o arraste na tela vira o arraste dentro dela (sem o giro).
    const a = (-d.turn * Math.PI) / 180;
    const mx = (x - d.sx) * Math.cos(a) - (y - d.sy) * Math.sin(a);
    const my = (x - d.sx) * Math.sin(a) + (y - d.sy) * Math.cos(a);
    const dx = (mx / Math.max(1e-6, d.plane.w)) * 100;
    const dy = (my / Math.max(1e-6, d.plane.h)) * 100;
    const f = d.from;
    const lim = (k: MaskProp, v: number) => {
      const def = propDef(k)!;
      return Math.round(Math.min(def.max, Math.max(def.min, v)) * 10) / 10;
    };
    let v: Partial<Record<MaskProp, number>>;
    if (d.mode === 'move') v = { maskX: lim('maskX', f.maskX + dx), maskY: lim('maskY', f.maskY + dy) };
    else {
      // O canto oposto fica parado.
      let l = f.maskX - f.maskW / 2;
      let r = f.maskX + f.maskW / 2;
      let t = f.maskY - f.maskH / 2;
      let b = f.maskY + f.maskH / 2;
      if (d.mode === 'nw' || d.mode === 'sw') l = Math.min(r - 1, l + dx);
      else r = Math.max(l + 1, r + dx);
      if (d.mode === 'nw' || d.mode === 'ne') t = Math.min(b - 1, t + dy);
      else b = Math.max(t + 1, b + dy);
      v = { maskX: lim('maskX', (l + r) / 2), maskY: lim('maskY', (t + b) / 2), maskW: lim('maskW', r - l), maskH: lim('maskH', b - t) };
    }
    liveEdit = { clipId: d.clipId, values: v };
    draw();
    setMaskTick((n) => n + 1);
  };
  const onMaskUp = () => {
    const d = maskDrag.current;
    maskDrag.current = null;
    const live = liveEdit;
    liveEdit = null;
    const c = d && findClip(session.view, d.clipId);
    if (!d || !c || !live) {
      draw();
      return setMaskTick((n) => n + 1);
    }
    commitValues(c, live.values, d.mode === 'move' ? 'Mover a máscara' : 'Tamanho da máscara');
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
    const kk = css.w / W;
    const cx = (b.left + b.w / 2 - (css.sw - css.w) / 2) / kk;
    const cy = (b.top + b.h / 2 - (css.sh - css.h) / 2) / kk;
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
    if (d && c && live) commitValues(c, live.values, d.mode === 'scale' ? 'Tamanho na prévia' : 'Girar na prévia');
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
  const box = selected && canvasRef.current ? selectionBox(withLiveEdit(view), selected.id, pb.time, canvasRef.current, css.w / W, (css.sw - css.w) / 2, (css.sh - css.h) / 2) : null;
  const mb = selected && canvasRef.current && !before && !pb.playing ? maskBox(selected, pb.time, canvasRef.current, css.w / W, (css.sw - css.w) / 2, (css.sh - css.h) / 2) : null;
  const editMask = !!mb && editingMask === mb.clipId;
  // As alças: camada plana parada, fora do "Antes", sem a máscara nem o texto em edição por cima e com a faixa destravada.
  const handles =
    !!box?.handles && !before && !pb.playing && !editMask && !textEdit && !s.view.tracks.find((tr) => tr.id === selected?.trackId)?.locked;
  const readout = transformDrag.current?.readout ?? null;

  return (
    <div className="panel preview" ref={panel} tabIndex={-1} data-testid="preview-panel" data-fullscreen={fullscreen}>
      <div className={`stage ${source ? 'showing-source' : ''}`} ref={stageRef}>
        {/* O tamanho em pixels do canvas é o do projeto vezes a escala da prévia: quem define é o draw(). */}
        <canvas
          ref={canvasRef}
          style={{ width: css.w, height: css.h }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={onDoubleClick}
          data-testid="preview-canvas"
        />
        {box && (
          <div
            className={`sel-box ${draft.clipIds.has(selected!.id) ? 'draft' : ''} ${handles ? 'with-handles' : ''}`}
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
              </>
            )}
          </div>
        )}
        {readout && (
          <div className="transform-readout" style={{ left: readout.x, top: readout.y }} data-testid="transform-readout">
            {readout.text}
          </div>
        )}
        {textEdit && box && selected?.id === textEdit && (selected.kind === 'title' || selected.kind === 'caption') && (
          <PreviewTextEdit key={selected.id} clipId={selected.id} text={selected.text} box={box} onClose={() => setTextEdit(null)} />
        )}
        {mb && (
          <svg className={`mask-overlay ${editMask ? 'editing' : ''}`} width={css.sw} height={css.sh} data-testid="mask-overlay">
            <g transform={mb.turn ? `rotate(${mb.turn} ${mb.pivot.x} ${mb.pivot.y})` : undefined}>
            {mb.shape === 'ellipse' ? (
              <ellipse
                className="mask-shape"
                cx={mb.x + mb.w / 2}
                cy={mb.y + mb.h / 2}
                rx={Math.max(0.5, mb.w / 2)}
                ry={Math.max(0.5, mb.h / 2)}
                onPointerDown={editMask ? (e) => onMaskDown(e, 'move', mb) : undefined}
                onPointerMove={onMaskMove}
                onPointerUp={onMaskUp}
                data-testid="mask-body"
              />
            ) : (
              <rect
                className="mask-shape"
                x={mb.x}
                y={mb.y}
                width={Math.max(1, mb.w)}
                height={Math.max(1, mb.h)}
                rx={mb.r}
                onPointerDown={editMask ? (e) => onMaskDown(e, 'move', mb) : undefined}
                onPointerMove={onMaskMove}
                onPointerUp={onMaskUp}
                data-testid="mask-body"
              />
            )}
            {editMask &&
              (
                [
                  ['nw', mb.x, mb.y],
                  ['ne', mb.x + mb.w, mb.y],
                  ['sw', mb.x, mb.y + mb.h],
                  ['se', mb.x + mb.w, mb.y + mb.h],
                ] as const
              ).map(([mode, hx, hy]) => (
                <rect
                  key={mode}
                  className={`mask-handle ${mode}`}
                  x={hx - 6}
                  y={hy - 6}
                  width={12}
                  height={12}
                  rx={3}
                  onPointerDown={(e) => onMaskDown(e, mode, mb)}
                  onPointerMove={onMaskMove}
                  onPointerUp={onMaskUp}
                  data-testid={`mask-handle-${mode}`}
                />
              ))}
            </g>
          </svg>
        )}
        {s.activeStep && (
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
          <span className="time" data-testid="timecode">
            {fmtTime(pb.time, fps)} / {fmtTime(total, fps)}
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
          <span className="hint frame-no" title="Número do quadro (a partir de 0), útil para pedir “do quadro 15 ao 45”">
            quadro {frameAt(pb.time, fps)}
          </span>
        </div>
        {/* Os botões de tocar ficam no meio, como num player: início, −10 s, tocar/pausar, +10 s, fim. */}
        <div className="transport-center">
          <button className="btn ghost icon" title="Início" aria-label="Ir para o início" onClick={() => playback.seek(0)}>
            {Icon.start}
          </button>
          <button className="btn ghost icon" title="Voltar 10 segundos" aria-label="Voltar 10 segundos" data-testid="preview-back-10" onClick={() => jumpFullscreen(-JUMP_SECONDS)}>
            {Icon.back10}
          </button>
          <button className="btn icon transport-play" title={pb.playing ? 'Pausar (Espaço)' : 'Reproduzir (Espaço)'} aria-label={pb.playing ? 'Pausar' : 'Reproduzir'} data-testid="preview-play" onClick={() => togglePlay()}>
            {pb.playing ? Icon.pause : Icon.play}
          </button>
          <button className="btn ghost icon" title="Avançar 10 segundos" aria-label="Avançar 10 segundos" data-testid="preview-forward-10" onClick={() => jumpFullscreen(JUMP_SECONDS)}>
            {Icon.fwd10}
          </button>
          <button className="btn ghost icon" title="Fim" aria-label="Ir para o fim" onClick={() => playback.seek(Math.max(0, total - 1 / fps))}>
            {Icon.end}
          </button>
        </div>
        {/* Proxy, qualidade, medidor e volume andam juntos: sem espaço, descem juntos para uma segunda linha. */}
        <div className="transport-right">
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

/** Salvar o quadro da agulha como imagem (PNG ou JPG), na qualidade da exportação: a capa do vídeo. */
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

const QUALITY_TEXT: Record<PreviewQuality, string> = { auto: 'Auto', full: 'Cheia', half: '1/2', quarter: '1/4' };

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
        title={`Em quantos pixels a prévia desenha enquanto toca. Automática: começa em 1/2 e desce para 1/4 se a prévia não acompanhar. Parada, a prévia mostra sempre o quadro inteiro. O vídeo exportado não muda. Projeto: ${W}×${H}, ${fpsText} fps.`}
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
  if (!playing && time >= end - 1.5 / p.settings.fps) playback.seek(0);
  playback.set({ playing: !playing && end > 0 });
}

/** A caixa da camada escolhida na prévia (pixels da tela), sem o giro, e o giro dela (graus) em volta do meio. */
type SelBox = { clipId: string; left: number; top: number; w: number; h: number; turn: number; handles: boolean };

const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
/** Direção de cada canto a partir do meio (graus, sentido horário a partir da direita). */
const CORNER_ANGLE: Record<(typeof CORNERS)[number], number> = { se: 45, sw: 135, nw: 225, ne: 315 };
/** A seta do mouse num canto, já com o giro da camada. */
function resizeCursor(corner: (typeof CORNERS)[number], turn: number): string {
  const a = (((CORNER_ANGLE[corner] + turn) % 180) + 180) % 180;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(a / 45) % 4];
}

/**
 * A caixa em volta da camada escolhida. Camada plana: o retângulo dela sem o giro (a tela gira a caixa) e as alças de
 * tamanho e giro. No 3D: a caixa em volta do que a câmera mostra, sem alças (o gizmo fica na tela Motion 3D).
 */
function selectionBox(p: Project, id: string, time: number, canvas: HTMLCanvasElement, k: number, offX: number, offY: number): SelBox | null {
  const c = findClip(p, id);
  if (!c || c.kind === 'audio' || c.kind === 'camera' || !isActiveAt(c, time)) return null;
  const ctx = canvas.getContext('2d')!;
  const frames = (v: VideoClip) => previewPool.current?.frame(v) ?? previewPool.current?.videoSize(v) ?? null;
  const images = imageGetter(p);
  const box = (r: { x: number; y: number; w: number; h: number }, turn = 0, handles = false): SelBox => ({
    clipId: c.id,
    left: offX + r.x * k,
    top: offY + r.y * k,
    w: r.w * k,
    h: r.h * k,
    turn,
    handles,
  });
  if (in3D(c)) {
    // No 3D, a caixa em volta dos quatro cantos que a câmera mostra.
    const sz = planeSize(ctx, p, c as Layer3DClip, time, (v) => frames(v) as never, images);
    const q = sz && projectedQuad(cameraAt(p, time), p.settings.width, p.settings.height, worldMatrix(p, c as Layer3DClip, time), sz.w, sz.h);
    if (!q) return null;
    const xs = q.map((v) => v.x);
    const ys = q.map((v) => v.y);
    return box({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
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
  const w = (L.width + c.style.fontSize * 0.9) * L.scale;
  const h = (L.height + c.style.fontSize * 0.4) * L.scale;
  // A legenda fica no lugar dela, sem tamanho nem giro: só a caixa.
  return box({ x: L.cx - w / 2, y: L.cy - h / 2, w, h }, L.turn ?? 0, c.kind === 'title');
}

/**
 * A máscara do clipe escolhido na prévia (pixels da tela): o retângulo da forma, o raio dos cantos e o plano da
 * camada (pixels do projeto, com a escala), para converter o arraste em % do clipe. null: sem máscara, no 3D ou fora
 * do tempo do clipe.
 */
function maskBox(sel: Clip, time: number, canvas: HTMLCanvasElement, k: number, offX: number, offY: number) {
  const p = withLiveEdit(shownProject());
  const c = findClip(p, sel.id);
  if (!c || !(c as { mask?: unknown }).mask || in3D(c) || !isActiveAt(c, time)) return null;
  if (c.kind !== 'video' && c.kind !== 'title' && c.kind !== 'image' && c.kind !== 'shape') return null;
  const g = maskAt(c, time);
  if (!g) return null;
  const frames = (v: VideoClip) => previewPool.current?.frame(v) ?? previewPool.current?.videoSize(v) ?? null;
  const pr = planeRect(canvas.getContext('2d')!, p, c, time, { getVideoFrame: frames as never, getImage: imageGetter(p) });
  if (!pr) return null;
  const mw = g.w * pr.w;
  const mh = g.h * pr.h;
  const mx = pr.x + (0.5 + g.cx) * pr.w - mw / 2;
  const my = pr.y + (0.5 + g.cy) * pr.h - mh / 2;
  return {
    clipId: c.id,
    shape: g.shape,
    x: offX + mx * k,
    y: offY + my * k,
    w: mw * k,
    h: mh * k,
    r: g.radius * Math.min(mw, mh) * k,
    plane: { w: pr.w, h: pr.h },
    // A camada girada: a máscara gira junto, em volta do meio do plano (pixels da tela).
    turn: flatTurn(c, time),
    pivot: { x: offX + (pr.x + pr.w / 2) * k, y: offY + (pr.y + pr.h / 2) * k },
  };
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
