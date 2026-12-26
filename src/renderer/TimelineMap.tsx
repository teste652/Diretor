// A visão geral (o mapa da linha do tempo): uma tira embaixo dela com o projeto inteiro em miniatura (todas as faixas, do começo ao
// fim) e um quadro que mostra a parte que está à vista. Um clique ou arrasto leva a linha do tempo para lá, para os
// lados e para cima e para baixo. Só aparece quando a linha do tempo não cabe inteira na área dela.
import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { usePlayback } from './store';

/** Um clipe no mapa: em segundos e em pixels do conteúdo da linha do tempo (de cima para baixo). */
export type MapRect = { start: number; end: number; top: number; height: number; kind: string };

export const MAP_H = 26;

const COLOR: Record<string, string> = {
  video: '#6f9bc4',
  audio: '#63b08a',
  title: '#b7a4f5',
  caption: '#86b8e2',
  image: '#e2c389',
  shape: '#9aa0e6',
  camera: '#d9a85a',
  effect: '#b57be0',
  sfx: '#58b7ad',
};

/** A agulha no mapa (um componente só dela: tocando, só este risco é refeito). */
function MapNeedle({ seconds }: { seconds: number }) {
  const pb = usePlayback();
  return <div className="tl-map-needle" style={{ left: `${Math.min(100, (pb.time / seconds) * 100)}%` }} />;
}

export const TimelineMap = memo(function TimelineMap(props: {
  /** Os clipes, pedidos só quando `stamp` muda (a conta percorre o projeto inteiro). */
  rects: () => MapRect[];
  stamp: unknown;
  /** Duração que a linha do tempo inteira representa (s) e altura do conteúdo dela (px). */
  seconds: number;
  contentHeight: number;
  /** A parte à vista, em frações do todo. */
  view: { x: number; w: number; y: number; h: number };
  /** Leva a linha do tempo para que este ponto (frações do todo) fique no meio da área. */
  onGo: (fx: number, fy: number) => void;
}) {
  const { rects, stamp, seconds, contentHeight, view, onGo } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const size = useRef({ w: 0, h: 0 });
  const paint = useRef(() => {});
  paint.current = () => {
    const cv = canvas.current;
    const el = box.current;
    if (!cv || !el) return;
    const dpr = window.devicePixelRatio || 1;
    const w = el.clientWidth;
    const h = el.clientHeight;
    size.current = { w, h };
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr)) cv.width = Math.round(w * dpr);
    if (cv.height !== Math.round(h * dpr)) cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const ky = (h - 4) / Math.max(1, contentHeight);
    for (const r of rects()) {
      g.fillStyle = COLOR[r.kind] ?? '#9aa6bd';
      const x = (r.start / seconds) * w;
      g.fillRect(x, 2 + r.top * ky, Math.max(1, ((r.end - r.start) / seconds) * w - 0.5), Math.max(1, r.height * ky - 0.5));
    }
  };
  useLayoutEffect(() => paint.current(), [stamp, seconds, contentHeight]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => paint.current());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const go = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    onGo(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
  };
  const pct = (v: number) => `${Math.min(100, Math.max(0, v * 100))}%`;
  return (
    <div className="tl-map" data-testid="timeline-map">
      <div className="tl-map-side">Visão geral</div>
      <div
        ref={box}
        className="tl-map-area"
        title="O projeto inteiro. Clique ou arraste para levar a linha do tempo até ali."
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          go(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1 && e.currentTarget.hasPointerCapture(e.pointerId)) go(e);
        }}
      >
        <canvas ref={canvas} />
        <div className="tl-map-view" style={{ left: pct(view.x), width: pct(view.w), top: pct(view.y), height: pct(view.h) }} data-testid="timeline-map-view" />
        <MapNeedle seconds={seconds} />
      </div>
    </div>
  );
});
