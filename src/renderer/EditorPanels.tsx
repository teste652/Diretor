import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import {
  areaSizes,
  clampSize,
  fallbackMetrics,
  timelineHeight,
  timelineLimits,
  type Side,
  type TimelineMetrics,
  type Widths,
} from './areaSizes';
import { timelineView } from './timelineView';

export type CompactPanel = 'library' | 'chat' | null;

const separatorWidth = 10;
const minimumPreview = 300;
const minimum: Widths = { left: 180, right: 260 };
const defaults: Widths = { left: 300, right: 380 };
const sides: Side[] = ['left', 'right'];

const useSavedSizes = () => useSyncExternalStore(areaSizes.subscribe, areaSizes.get);

export function useEditorPanels(compactPanel: CompactPanel) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => window.innerWidth - 20);
  // As larguras escolhidas ficam guardadas: voltam do mesmo jeito ao abrir o Diretor de novo.
  const saved = useSavedSizes();

  useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    setWidth(grid.clientWidth);
    const observer = new ResizeObserver(() => setWidth(grid.clientWidth));
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);

  const compact = width < 1040;
  const visible = compact ? sides.filter((side) => compactPanel === (side === 'left' ? 'library' : 'chat')) : sides;
  const budget = width - minimumPreview - separatorWidth * visible.length;
  const widths: Widths = compact
    ? {
        left: saved.compact?.left ?? clampSize(width * 0.38, minimum.left, defaults.left),
        right: saved.compact?.right ?? clampSize(width * 0.44, minimum.right, defaults.right),
      }
    : { ...defaults, ...saved.wide };
  const preferredTotal = visible.reduce((sum, side) => sum + widths[side], 0);
  if (preferredTotal > budget) {
    const minimumTotal = visible.reduce((sum, side) => sum + minimum[side], 0);
    const fraction = Math.max(0, budget - minimumTotal) / Math.max(1, preferredTotal - minimumTotal);
    for (const side of visible) widths[side] = Math.floor(minimum[side] + fraction * (widths[side] - minimum[side]));
  }

  const propsFor = (side: Side) => {
    const other = visible.find((panel) => panel !== side);
    const max = Math.max(minimum[side], budget - (other ? widths[other] : 0));
    return {
      side,
      width: widths[side],
      min: minimum[side],
      max,
      setWidth: (value: number) => {
        const next = clampSize(value, minimum[side], max);
        const now = areaSizes.get();
        if (compact) areaSizes.set({ compact: { ...now.compact, [side]: next } });
        else areaSizes.set({ wide: { ...widths, [side]: next } });
      },
      // Clique duplo: só esta divisória volta ao padrão (nos dois modos, largo e compacto).
      reset: () => {
        const now = areaSizes.get();
        const drop = (w: Partial<Widths> | undefined) => {
          const rest = { ...w };
          delete rest[side];
          return Object.keys(rest).length ? rest : undefined;
        };
        areaSizes.set({ wide: drop(now.wide), compact: drop(now.compact) });
      },
    };
  };

  return {
    ref, compact, propsFor,
    style: {
      '--editor-left': `${widths.left}px`,
      '--editor-right': `${widths.right}px`,
      '--editor-divider': `${separatorWidth}px`,
    } as CSSProperties,
  };
}

/**
 * Arrastar uma divisória: segura o ponteiro e soma o quanto ele andou ao tamanho do começo. Arrastar com
 * o mouse não deixa a divisória em foco: depois, as setas continuam andando com a agulha (com Tab, sim,
 * as setas mudam o tamanho).
 */
export function useDrag(axis: 'x' | 'y', size: () => number, apply: (start: number, delta: number) => void) {
  const drag = useRef<{ id: number; at: number; size: number } | null>(null);
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.classList.add('dragging');
      drag.current = { id: e.pointerId, at: axis === 'x' ? e.clientX : e.clientY, size: size() };
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const start = drag.current;
      if (start?.id === e.pointerId) apply(start.size, (axis === 'x' ? e.clientX : e.clientY) - start.at);
    },
    onLostPointerCapture(e: PointerEvent<HTMLElement>) {
      e.currentTarget.classList.remove('dragging');
      drag.current = null;
    },
  };
}

/** Setas (Shift: passo maior), Home e End numa divisória em foco. Devolve o tamanho novo, ou null. */
export function keyStep(e: KeyboardEvent, size: number, min: number, max: number, grow: string, shrink: string): number | null {
  const step = e.shiftKey ? 40 : 10;
  if (e.key === grow) return size + step;
  if (e.key === shrink) return size - step;
  if (e.key === 'Home') return min;
  if (e.key === 'End') return max;
  return null;
}

export function PreviewDivider({ side, width, min, max, setWidth, reset }: ReturnType<ReturnType<typeof useEditorPanels>['propsFor']>) {
  const direction = side === 'left' ? 1 : -1;
  const drag = useDrag('x', () => width, (start, dx) => setWidth(start + direction * dx));
  return (
    <div
      className={`preview-divider divider-${side}`}
      data-testid={`preview-divider-${side}`}
      role="separator"
      tabIndex={0}
      aria-label={side === 'left' ? 'Largura do painel de mídia e propriedades' : 'Largura do painel de chat'}
      aria-controls={side === 'left' ? 'editor-library' : 'editor-chat'}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      title="Arraste para redimensionar a prévia. Clique duas vezes para voltar ao padrão."
      {...drag}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        const next = keyStep(e, width, min, max, direction === 1 ? 'ArrowRight' : 'ArrowLeft', direction === 1 ? 'ArrowLeft' : 'ArrowRight');
        if (next === null) return;
        setWidth(next);
        e.preventDefault();
      }}
    />
  );
}

// ---------- divisória entre a área de cima (prévia e painéis) e a linha do tempo ----------

const px = (v: string) => parseFloat(v) || 0;

/** Mede a tela Editar (só quando a linha do tempo está à vista e a prévia não está em tela cheia). */
function measure(app: HTMLElement): TimelineMetrics | null {
  const tl = app.querySelector<HTMLElement>(':scope > .timeline');
  const body = tl?.querySelector<HTMLElement>('.tl-body');
  const main = app.querySelector<HTMLElement>(':scope > .main');
  if (!tl || !body || !main || document.fullscreenElement || !tl.getClientRects().length || !main.getClientRects().length) return null;
  const appRect = app.getBoundingClientRect();
  const mainRect = main.getBoundingClientRect();
  const appStyle = getComputedStyle(app);
  const tlStyle = getComputedStyle(tl);
  const available = appRect.bottom - px(appStyle.paddingBottom) - px(appStyle.borderBottomWidth) - mainRect.top - px(appStyle.rowGap);
  // Tudo o que vem antes das faixas (margem, barra de ferramentas) e depois delas (margem, bordas).
  const timelineChrome =
    body.getBoundingClientRect().top - tl.getBoundingClientRect().top + px(tlStyle.paddingBottom) + px(tlStyle.borderBottomWidth) + (body.offsetHeight - body.clientHeight);
  const mapEl = tl.querySelector<HTMLElement>(':scope > .tl-map');
  const map = mapEl ? mapEl.offsetHeight + px(getComputedStyle(mapEl).marginTop) : 0;
  const ruler = tl.querySelector<HTMLElement>('.ruler')?.offsetHeight || 28;
  const stage = main.querySelector<HTMLElement>(':scope > .preview .stage');
  const previewChrome = stage?.getClientRects().length ? Math.min(400, Math.max(0, mainRect.height - stage.getBoundingClientRect().height)) : 72;
  return {
    windowHeight: window.innerHeight,
    available: Math.round(available),
    timelineChrome: Math.round(timelineChrome),
    ruler,
    previewChrome: Math.round(previewChrome),
    map: Math.round(map),
  };
}

const sameMetrics = (a: TimelineMetrics, b: TimelineMetrics) =>
  a.windowHeight === b.windowHeight && a.available === b.available && a.timelineChrome === b.timelineChrome && a.ruler === b.ruler && a.previewChrome === b.previewChrome && (a.map ?? 0) === (b.map ?? 0);

/**
 * A divisória de cima da linha do tempo (tela Editar). Arrastar muda a altura da linha do tempo, com
 * limites; clique duplo volta ao padrão; setas para cima e para baixo também mudam. A altura fica em
 * --timeline-h no .app (a grade da tela e a janela de keyframes usam).
 */
export function TimelineDivider() {
  const ref = useRef<HTMLDivElement>(null);
  const chosen = useSyncExternalStore(areaSizes.subscribe, () => areaSizes.get().timeline);
  const [metrics, setMetrics] = useState(() => fallbackMetrics(window.innerHeight));
  // O mapa da linha do tempo aparece ou some: a altura dela acompanha (ele não tira faixa).
  const mapShown = useSyncExternalStore(timelineView.subscribe, timelineView.map);

  useLayoutEffect(() => {
    const app = ref.current?.parentElement;
    if (!app) return;
    const update = () => {
      const next = measure(app);
      if (next) setMetrics((prev) => (sameMetrics(prev, next) ? prev : next));
    };
    update();
    // A janela muda de tamanho, a barra de ferramentas quebra em duas linhas, a prévia ganha ou perde botões...
    const observer = new ResizeObserver(update);
    for (const sel of [':scope > .main', ':scope > .timeline .tl-toolbar', ':scope > .main > .preview .transport']) {
      const el = app.querySelector(sel);
      if (el) observer.observe(el);
    }
    observer.observe(app);
    window.addEventListener('resize', update);
    document.addEventListener('fullscreenchange', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      document.removeEventListener('fullscreenchange', update);
    };
  }, [mapShown]);

  const { min, max, standard } = timelineLimits(metrics);
  const height = timelineHeight(chosen, { min, max, standard });
  useLayoutEffect(() => {
    ref.current?.parentElement?.style.setProperty('--timeline-h', `${height}px`);
  }, [height]);

  const setHeight = (value: number) => areaSizes.set({ timeline: clampSize(value, min, max) });
  const drag = useDrag('y', () => height, (start, dy) => setHeight(start - dy));
  return (
    <div
      ref={ref}
      className="timeline-divider"
      data-testid="timeline-divider"
      role="separator"
      tabIndex={0}
      aria-label="Altura da linha do tempo"
      aria-orientation="horizontal"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={height}
      title="Arraste para mudar a altura da linha do tempo. Clique duas vezes para voltar ao padrão."
      {...drag}
      onDoubleClick={() => areaSizes.set({ timeline: undefined })}
      onKeyDown={(e) => {
        const next = keyStep(e, height, min, max, 'ArrowUp', 'ArrowDown');
        if (next === null) return;
        setHeight(next);
        e.preventDefault();
      }}
    />
  );
}
