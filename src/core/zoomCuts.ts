import type { Project } from './model';
import { applyOps, type Op } from './operations';
import { videoSeams } from './transitions';

/**
 * O zoom deste corte em todos os cortes entre vídeos onde ele cabe (cada um vê o projeto já com os de antes: um vídeo
 * curto divide o tempo dele entre os dois cortes). `alternate`: um corte aproxima, o seguinte afasta.
 */
export function cutZoomEverywhere(view: Project, z: { dir: 'in' | 'out'; zoom: number; before: number; after: number }, alternate: boolean): { ops: Op[]; skipped: number } {
  const ops: Op[] = [];
  let now = view;
  let skipped = 0;
  videoSeams(view).forEach((sm, i) => {
    const dir = alternate && i % 2 ? (z.dir === 'in' ? 'out' : 'in') : z.dir;
    // No máximo 45% de cada vídeo: sobra lugar para o corte do outro lado dele.
    const before = Math.round(Math.min(z.before, sm.a.duration * 0.45) * 100) / 100;
    const after = Math.round(Math.min(z.after, sm.b.duration * 0.45) * 100) / 100;
    const op: Op = { op: 'cutZoom', clipId: sm.a.id, dir, zoom: z.zoom, before, after };
    try {
      if (before < 0.1 || after < 0.1) throw new Error('curto');
      now = applyOps(now, [op]).project;
      ops.push(op);
    } catch {
      // Vídeo curto demais, com 3D ou sem lugar para o zoom: este corte fica como está.
      skipped++;
    }
  });
  return { ops, skipped };
}
