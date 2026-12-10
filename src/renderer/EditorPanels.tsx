import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

export type CompactPanel = 'library' | 'chat' | null;
type Side = 'left' | 'right';
type Widths = Record<Side, number>;

const separatorWidth = 10;
const minimumPreview = 300;
const minimum: Widths = { left: 180, right: 260 };
const defaults: Widths = { left: 300, right: 380 };
const sides: Side[] = ['left', 'right'];
const clamp = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), max));

export function useEditorPanels(compactPanel: CompactPanel) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => window.innerWidth - 20);
  const [preferred, setPreferred] = useState<{ wide: Widths; compact: Partial<Widths> }>({ wide: defaults, compact: {} });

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
  const widths = compact
    ? {
        left: preferred.compact.left ?? clamp(width * 0.38, minimum.left, defaults.left),
        right: preferred.compact.right ?? clamp(width * 0.44, minimum.right, defaults.right),
      }
    : { ...preferred.wide };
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
        const next = clamp(value, minimum[side], max);
        setPreferred((current) => compact
          ? { ...current, compact: { ...current.compact, [side]: next } }
          : { ...current, wide: { ...widths, [side]: next } });
      },
      reset: () => setPreferred({ wide: defaults, compact: {} }),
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

export function PreviewDivider({ side, width, min, max, setWidth, reset }: ReturnType<ReturnType<typeof useEditorPanels>['propsFor']>) {
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const direction = side === 'left' ? 1 : -1;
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
      title="Arraste para redimensionar a prévia. Clique duas vezes para restaurar."
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x: e.clientX, width };
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (start?.id === e.pointerId) setWidth(start.width + direction * (e.clientX - start.x));
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        switch (e.key) {
          case 'ArrowLeft': setWidth(width - direction * step); break;
          case 'ArrowRight': setWidth(width + direction * step); break;
          case 'Home': setWidth(min); break;
          case 'End': setWidth(max); break;
          default: return;
        }
        e.preventDefault();
      }}
    />
  );
}
