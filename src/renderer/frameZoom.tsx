// Zoom dentro do quadro: no print grande dos momentos e no vídeo das partes (rascunho e roteiro montado). O quadro
// fica do mesmo tamanho e no mesmo formato (Reels continua Reels): só a imagem de dentro aproxima. Roda do mouse ou
// pinça do touchpad dão zoom onde está o cursor; arrastar move a imagem aproximada; o "100%" volta ao quadro inteiro.
// O zoom continua ao passar de um momento para outro (← →), para comparar o mesmo pedaço; fecha e volta a 100%.

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { wheelZoomFactor } from './pinchZoom';

/** Aproxima no máximo 8× (o print sai no tamanho do vídeo, então até uns 2–3× ainda é nítido). */
export const MAX_ZOOM = 8;
/** Um clique no + ou no −, ou a tecla. */
export const ZOOM_STEP = 1.5;
/** A roda sem Ctrl: 1,25× por clique em vez dos 1,5× da linha do tempo. */
const WHEEL_SOFT = Math.log(1.25) / Math.log(1.5);

/** `s` é o zoom (1 = quadro inteiro); `x` e `y` são o deslocamento da imagem em frações do quadro (de 1 − s a 0). */
export interface FrameZoom {
  s: number;
  x: number;
  y: number;
}

export const NO_ZOOM: FrameZoom = { s: 1, x: 0, y: 0 };

/** A imagem sempre cobre o quadro inteiro: nada de borda vazia ao arrastar ou afastar. */
export function clampZoom(z: FrameZoom): FrameZoom {
  const s = Math.min(MAX_ZOOM, Math.max(1, z.s));
  if (s - 1 < 1e-3) return NO_ZOOM;
  return { s, x: Math.min(0, Math.max(1 - s, z.x)), y: Math.min(0, Math.max(1 - s, z.y)) };
}

/** Zoom de `factor` com o ponto (px, py) do quadro parado (em frações do quadro: 0 a 1). */
export function zoomAt(z: FrameZoom, factor: number, px = 0.5, py = 0.5): FrameZoom {
  const s = Math.min(MAX_ZOOM, Math.max(1, z.s * factor));
  const k = s / z.s;
  return clampZoom({ s, x: px - (px - z.x) * k, y: py - (py - z.y) * k });
}

/** Arrastar (dx, dy em frações do quadro) move a imagem junto com o mouse. */
export function panBy(z: FrameZoom, dx: number, dy: number): FrameZoom {
  return z.s <= 1 ? z : clampZoom({ ...z, x: z.x + dx, y: z.y + dy });
}

/** O transform da camada de dentro do quadro (as porcentagens são do próprio quadro). */
export function zoomTransform(z: FrameZoom): string | undefined {
  return z.s <= 1 ? undefined : `translate(${(z.x * 100).toFixed(3)}%, ${(z.y * 100).toFixed(3)}%) scale(${z.s.toFixed(4)})`;
}

/** Ctrl + (+/−) chega pelo processo principal (senão daria zoom na página): com um quadro aberto, vai para ele. */
let keyTarget: ((dir: 'in' | 'out') => void) | null = null;
export function frameZoomKey(dir: 'in' | 'out'): boolean {
  if (!keyTarget) return false;
  keyTarget(dir);
  return true;
}

/** + − e 0 (com ou sem o teclado numérico): a ação de zoom da tecla, ou null. */
export function zoomKeyOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey'>): 'in' | 'out' | 'reset' | null {
  if (e.altKey) return null;
  if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') return 'in';
  if (e.key === '-' || e.code === 'NumpadSubtract') return 'out';
  if ((e.key === '0' || e.code === 'Numpad0') && !e.ctrlKey && !e.metaKey) return 'reset';
  return null;
}

/** O retângulo do quadro na tela (sem o zoom). */
export type FrameRect = { left: number; top: number; width: number; height: number };

export interface FrameZoomOptions {
  /** O quadro dentro do elemento (na prévia, o vídeo é só uma parte do palco). Sem isto, o próprio elemento. */
  frameRect?: () => FrameRect | null;
  /** Botão que arrasta a imagem aproximada: 0 = o esquerdo; 1 = o do meio (na prévia, o esquerdo edita). */
  panButton?: 0 | 1;
  /** No lugar do panButton: qual botão arrasta agora (na prévia, o esquerdo também, na tela cheia). */
  canPan?: (button: number) => boolean;
  /** Ctrl + (+/−) vem para este quadro enquanto ele está aberto (só nas telas por cima de tudo). */
  keys?: boolean;
}

/**
 * O zoom de um quadro: `frameRef` vai no quadro (que corta o que sobra), `transform` na camada de dentro.
 * `moved()` diz se o último clique foi o fim de um arrasto (o vídeo não pausa por causa dele).
 */
export function useFrameZoom(frameRef: RefObject<HTMLElement | null>, opts: FrameZoomOptions = {}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const rectOf = useCallback((): FrameRect | null => {
    const r = optsRef.current.frameRect?.() ?? frameRef.current?.getBoundingClientRect() ?? null;
    return r && r.width > 0 && r.height > 0 ? r : null;
  }, [frameRef]);
  const [zoom, setZoomState] = useState<FrameZoom>(NO_ZOOM);
  const zoomRef = useRef(zoom);
  const setZoom = useCallback((next: FrameZoom) => {
    zoomRef.current = next;
    setZoomState(next);
  }, []);
  const movedRef = useRef(false);

  const by = useCallback((factor: number, px = 0.5, py = 0.5) => setZoom(zoomAt(zoomRef.current, factor, px, py)), [setZoom]);
  const reset = useCallback(() => setZoom(NO_ZOOM), [setZoom]);
  const key = useCallback(
    (action: 'in' | 'out' | 'reset') => (action === 'reset' ? reset() : by(action === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP)),
    [by, reset],
  );

  // Ctrl + (+/−) do teclado vem para este quadro enquanto ele está aberto.
  const keys = opts.keys ?? true;
  useEffect(() => {
    if (!keys) return;
    const mine = (dir: 'in' | 'out') => key(dir);
    keyTarget = mine;
    return () => {
      if (keyTarget === mine) keyTarget = null;
    };
  }, [key, keys]);

  // Roda e pinça: no máximo uma mudança por quadro de tela (os eventos do mesmo quadro se somam), com o ponto debaixo
  // do cursor parado. O navegador não rola nem dá zoom na página.
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    let factor = 1;
    let px = 0.5;
    let py = 0.5;
    let frame = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = rectOf();
      if (!r) return;
      // A pinça (Ctrl) acompanha os dedos; a roda anda 1,25× por clique (a da linha do tempo, 1,5×, pula demais aqui).
      const f = wheelZoomFactor(e.deltaY, e.deltaMode);
      factor *= e.ctrlKey ? f : Math.pow(f, WHEEL_SOFT);
      px = (e.clientX - r.left) / r.width;
      py = (e.clientY - r.top) / r.height;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const f = factor;
        factor = 1;
        if (Math.abs(f - 1) > 1e-4) setZoom(zoomAt(zoomRef.current, f, px, py));
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('wheel', onWheel);
    };
  }, [frameRef, rectOf, setZoom]);

  /**
   * Começa a arrastar a imagem aproximada com este ponteiro (sem olhar o botão). `onEnd(moved)` chega ao soltar:
   * na prévia, um clique parado no vazio ainda escolhe a camada de baixo (ou limpa a seleção). false: sem zoom.
   */
  const startPan = useCallback(
    (e: React.PointerEvent, onEnd?: (moved: boolean) => void): boolean => {
      movedRef.current = false;
      const el = frameRef.current;
      if (!el || zoomRef.current.s <= 1) return false;
      const r = rectOf();
      if (!r) return false;
      // O botão do meio não liga a rolagem automática do navegador.
      if (e.button === 1) e.preventDefault();
      const start = { x: e.clientX, y: e.clientY, z: zoomRef.current };
      const id = e.pointerId;
      el.setPointerCapture?.(id);
      el.classList.add('dragging');
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        const dx = ev.clientX - start.x;
        const dy = ev.clientY - start.y;
        if (!movedRef.current && Math.hypot(dx, dy) < 3) return;
        movedRef.current = true;
        setZoom(panBy(start.z, dx / r.width, dy / r.height));
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        el.classList.remove('dragging');
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        onEnd?.(movedRef.current);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      return true;
    },
    [frameRef, rectOf, setZoom],
  );

  // Arrastar com o zoom ligado move a imagem (com o botão de arrastar deste quadro).
  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      movedRef.current = false;
      const o = optsRef.current;
      if (!(o.canPan ? o.canPan(e.button) : e.button === (o.panButton ?? 0))) return;
      startPan(e);
    },
    [startPan],
  );

  /** Duplo clique: aproxima 2,5× ali, ou volta ao quadro inteiro. */
  const onDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (zoomRef.current.s > 1) return reset();
      const r = rectOf();
      if (r) by(2.5, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    },
    [rectOf, by, reset],
  );

  return { zoom, transform: zoomTransform(zoom), by, reset, key, startPan, onPointerDown, onDoubleClick, moved: () => movedRef.current };
}

/** − 100% + no canto do quadro: aparece com o mouse em cima e fica enquanto está aproximado. O 100% volta ao inteiro. */
export function ZoomControls({
  zoom,
  onIn,
  onOut,
  onReset,
  className,
  style,
}: {
  zoom: FrameZoom;
  onIn: () => void;
  onOut: () => void;
  onReset: () => void;
  className?: string;
  style?: React.CSSProperties;
}) {
  // Os cliques aqui não arrastam a imagem nem pausam o vídeo.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className={`zoom-ctl ${className ?? ''}`} style={style} onPointerDown={stop} onClick={stop} onDoubleClick={stop} data-testid="zoom-ctl">
      <button type="button" disabled={zoom.s <= 1} onClick={onOut} title="Afastar (−)" aria-label="Afastar">
        −
      </button>
      <button type="button" className="zoom-pct" disabled={zoom.s <= 1} onClick={onReset} title="Ver o quadro inteiro (0)" data-testid="zoom-pct">
        {Math.round(zoom.s * 100)}%
      </button>
      <button type="button" disabled={zoom.s >= MAX_ZOOM - 1e-3} onClick={onIn} title="Aproximar (+, roda do mouse ou pinça)" aria-label="Aproximar" data-testid="zoom-in">
        +
      </button>
    </div>
  );
}
