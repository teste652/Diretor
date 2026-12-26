// A área Mapas do botão Adicionar (AddPanel.tsx): os cinco jeitos prontos, desenhados com o Brasil pelo mesmo renderFrame
// do vídeo. Um clique abre a tela do Mapa já naquele jeito, onde se escolhe o lugar.
import { useEffect, useRef, useState } from 'react';
import { geoReady } from '../core/geo/data';
import { createProject } from '../core/model';
import { applyOps } from '../core/operations';
import { renderFrame } from '../core/render';
import { mapDialog, mapShows } from './MapDialog';
import { loadGeo } from './geo';

const W = 1280;
const H = 720;
/** Largura do desenho guardado (px): nítido no quadrinho, mesmo com o Windows em 150%. */
const DRAWN = 480;
/** O instante mostrado: o mapa já montado; no globo, a Terra antes de a câmera descer. */
const atOf = (id: string) => (id === 'globo' ? 0.5 : 4);
const drawings = new Map<string, HTMLCanvasElement>();

function drawingOf(id: string): HTMLCanvasElement {
  const ready = drawings.get(id);
  if (ready) return ready;
  const base = createProject();
  base.settings = { width: W, height: H, fps: 30 };
  const p = applyOps(base, [
    // O fundo dos quadrinhos dos títulos: com o mapa sem fundo, a linha aparece.
    { op: 'addBackground', background: 'cor-preto', at: 0, duration: 600, id: 'fundo', colors: ['#2a3240'] },
    { op: 'addMap', id: 'mapa', at: 0, ...mapShows.find((x) => x.id === id)!.spec },
  ]).project;
  const cv = document.createElement('canvas');
  cv.width = DRAWN;
  cv.height = Math.round((DRAWN * H) / W);
  renderFrame(cv.getContext('2d')!, p, atOf(id), { getVideoFrame: () => null, scale: DRAWN / W, offset: { x: 0, y: 0 } });
  drawings.set(id, cv);
  return cv;
}

export function MapTiles({ onDone }: { onDone: () => void }) {
  const [ready, setReady] = useState(geoReady);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  useEffect(() => {
    if (!ready) loadGeo().then(() => setReady(true), () => undefined);
  }, [ready]);
  // Um por quadro da tela: o painel abre na hora e os desenhos vão entrando.
  useEffect(() => {
    if (!ready) return;
    const todo = mapShows.map((x) => x.id);
    let raf = 0;
    const next = () => {
      const id = todo.shift();
      if (!id) return;
      try {
        canvases.current.get(id)?.getContext('2d')?.drawImage(drawingOf(id), 0, 0);
      } catch {
        /* sem o desenho, o nome continua clicável */
      }
      raf = requestAnimationFrame(next);
    };
    next();
    return () => cancelAnimationFrame(raf);
  }, [ready]);
  return (
    <div className="anim-grid map-tiles" data-testid="map-gallery">
      {mapShows.map((x) => (
        <button
          key={x.id}
          className="anim-tile"
          title={x.title}
          onClick={() => {
            onDone();
            mapDialog.openAs(x.id);
          }}
          data-testid={`map-tile-${x.id}`}
        >
          <canvas
            width={DRAWN}
            height={Math.round((DRAWN * H) / W)}
            ref={(el) => {
              if (el) canvases.current.set(x.id, el);
              else canvases.current.delete(x.id);
            }}
          />
          <span>{x.label}</span>
        </button>
      ))}
    </div>
  );
}
