// O momento da capa escolhido pela pessoa: a capa em tamanho maior e a tira do vídeo, que ela arrasta até a imagem de que
// gostou. Arrastar leva a agulha junto: é ela que põe os vídeos no ponto certo (com a cópia leve; a capa sai do original).
import { useEffect, useRef } from 'react';
import { without } from '../core/coverPicks';
import { exportDuration } from '../core/export';
import type { Project } from '../core/model';
import { renderFrame } from '../core/render';
import { snapToFrame } from '../core/time';
import { colorize } from './colorPass';
import { effect } from './effectPass';
import { imageGetter } from './images';
import type { PickTile } from './picksStudio';
import { onPreviewDrawn, previewPool, previewSettled } from './Preview';
import { scene3d } from './scene3dPass';
import { fmtTime, playback, usePlayback } from './store';
import { transition } from './transitionPass';

/** O quadro da agulha, dentro do vídeo. */
export function momentNow(p: Project): number {
  const { fps } = p.settings;
  return Math.max(0, Math.min(exportDuration(p) - 1 / fps, snapToFrame(playback.get().time, fps)));
}

/** A capa escolhida, grande: a sugerida, ou o quadro onde a tira está. */
export function MomentView({ project, hide, tile }: { project: Project; hide: readonly string[]; tile: PickTile | null }) {
  const { time } = usePlayback();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (tile) return;
    const shown = without(project, hide);
    let raf = 0;
    const draw = () => {
      raf = 0;
      const cv = ref.current;
      const pool = previewPool.current;
      const ctx = cv?.getContext('2d');
      if (!cv || !ctx || !pool) return;
      const { width: W, height: H } = project.settings;
      const w = Math.max(1, Math.round(cv.clientWidth * (window.devicePixelRatio || 1)));
      const h = Math.round((w * H) / W);
      if (cv.width !== w || cv.height !== h) [cv.width, cv.height] = [w, h];
      renderFrame(ctx, shown, momentNow(project), { getVideoFrame: (c) => pool.frame(c), getImage: imageGetter(shown), colorize, transition, scene3d, effect, scale: w / W });
    };
    const ask = () => void (raf ||= requestAnimationFrame(draw));
    let alive = true;
    ask();
    // O vídeo chega ao ponto pedido um instante depois: desenha de novo.
    void previewSettled().then(() => alive && ask());
    const off = onPreviewDrawn(ask);
    return () => {
      alive = false;
      off();
      cancelAnimationFrame(raf);
    };
  }, [time, project, hide, tile]);
  return (
    <div className="cv-big" data-testid="cover-moment" data-at={tile ? tile.at : momentNow(project)}>
      {tile ? <img src={tile.url} alt="Capa escolhida" draggable={false} /> : <canvas ref={ref} style={{ aspectRatio: `${project.settings.width} / ${project.settings.height}` }} />}
    </div>
  );
}

/** A tira do vídeo, com uma barra para arrastar, e os botões de um quadro para cada lado. */
export function MomentStrip({ project, strip, tile, onMove }: { project: Project; strip: readonly string[]; tile: PickTile | null; onMove: () => void }) {
  usePlayback();
  const { fps } = project.settings;
  const max = Math.max(0, exportDuration(project) - 1 / fps);
  const at = tile ? tile.at : momentNow(project);
  const go = (t: number) => {
    playback.seek(Math.min(max, Math.max(0, snapToFrame(t, fps))));
    onMove();
  };
  return (
    <div className="cv-moment">
      <div className="cv-strip">
        <div aria-hidden>{strip.length ? strip.map((u, i) => <img key={i} src={u} alt="" draggable={false} />) : null}</div>
        <input type="range" min={0} max={max} step={1 / fps} value={at} onChange={(e) => go(Number(e.target.value))} aria-label="Momento da capa" aria-valuetext={fmtTime(at)} title="Arraste até a imagem de que você gostou" data-testid="cover-strip" />
      </div>
      <div className="row cv-step">
        <button className="btn small" onClick={() => go(at - 1 / fps)} disabled={at <= 0} aria-label="Um quadro antes" title="Um quadro antes" data-testid="cover-prev">
          ‹
        </button>
        <span className="ex-time">{fmtTime(at, fps)}</span>
        <button className="btn small" onClick={() => go(at + 1 / fps)} disabled={at >= max - 1e-6} aria-label="Um quadro depois" title="Um quadro depois" data-testid="cover-next">
          ›
        </button>
        <span className="hint">arraste a tira</span>
      </div>
    </div>
  );
}
