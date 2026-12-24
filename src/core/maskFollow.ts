// A máscara por pontos anda com o objeto (Seguir o objeto): a forma inteira muda de lugar, tamanho, giro e inclinação
// junto com o pedaço do vídeo que está dentro dela, pelo caminho do seguidor de src/core/surface.ts. Serve para o que
// não é pessoa: um jato, um carro, um celular na mão. O contorno é feito num quadro só; "Seguir a borda" acerta o resto.
//
// Os pontos de animação que já existem são correções da pessoa: cada um é levado para o objeto parado, a conta entre
// eles é feita ali, e o resultado volta para o movimento. Corrigir um quadro e seguir de novo não perde nada.

import { paintPath } from './cutoutPaint';
import { type SceneSolve, frameIndex, videoPlace } from './glue';
import { type EdgeTrackData, followEdgeOps } from './edgeFollow';
import { maskAt, pathPointsAt, maskPathProp } from './mask';
import type { Project, VideoClip } from './model';
import type { Op } from './operations';
import { sourceEnd, toSource, toTimeline } from './speed';
import { inv33 } from './surface';

/** Erro aceito (px do vídeo na tela, sem zoom) para guardar menos pontos de animação. */
export const SHAPE_TOLERANCE = 0.6;

type P2 = [number, number];
const use = (m: readonly number[], [x, y]: P2): P2 => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];

/** As operações que fazem a máscara `index` seguir o caminho `s`. `t`: o quadro em que ela está certa (s da linha do tempo). */
export function followShapeOps(p: Project, c: VideoClip, index: number, s: Pick<SceneSolve, 't' | 'm'>, t: number, plane: { w: number; h: number }, tolerance = SHAPE_TOLERANCE): Op[] | { error: string } {
  const src = toSource(c, Math.min(c.start + c.duration, Math.max(c.start, t)));
  const path = paintPath(s, src);
  if (!path) return { error: 'O caminho não passa pelo quadro marcado: rastreie de novo com a agulha nele.' };
  const pts = pathPointsAt(c, index, t - c.start);
  if (!pts) return { error: 'Só uma máscara por pontos segue o objeto com a forma.' };
  const aspect = plane.h / plane.w;
  // Da caixa da máscara (em %) para larguras do vídeo a partir do meio, e de volta, em cada instante.
  const box = (local: number) => {
    const g = maskAt(c, c.start + local, index)!;
    return {
      out: (q: { x: number; y: number }): P2 => [g.cx + (q.x / 100) * g.w, (g.cy + (q.y / 100) * g.h) * aspect],
      back: ([x, y]: P2): P2 => [((x - g.cx) / Math.max(1e-6, g.w)) * 100, ((y / aspect - g.cy) / Math.max(1e-6, g.h)) * 100],
    };
  };
  const at = (v: number) => path.m[frameIndex(path, v)];
  const still = (v: number, list: { x: number; y: number }[], local: number): P2[] | null => {
    const back = inv33([...at(v), 0, 0, 1]);
    const b = box(local);
    return back && list.map((q) => use(back, b.out(q)));
  };
  const lo = Math.max(c.in, path.t[0]);
  const hi = Math.min(sourceEnd(c), path.t.at(-1)! + 1e-3);
  // As correções da pessoa no trecho, com o objeto parado.
  const marks: { src: number; pts: P2[] }[] = [];
  for (const k of c.props[maskPathProp(index)]?.keyframes ?? []) {
    const v = toSource(c, c.start + k.t);
    const q = v >= lo - 0.02 && v <= hi + 0.02 && k.pts?.length === pts.length ? still(v, k.pts.map(([x, y]) => ({ x, y })), k.t) : null;
    if (q) marks.push({ src: v, pts: q });
  }
  if (!marks.length) {
    const q = still(src, pts, t - c.start);
    if (q) marks.push({ src, pts: q });
  }
  marks.sort((a, b) => a.src - b.src);
  const frames: EdgeTrackData['frames'] = [];
  for (const [i, v] of path.t.entries()) {
    if (v < lo - 1e-3 || v > hi) continue;
    const local = toTimeline(c, v) - c.start;
    let j = 0;
    while (j < marks.length - 1 && marks[j + 1].src <= v) j++;
    const a = marks[j];
    const b = marks[Math.min(marks.length - 1, j + 1)];
    const u = b.src > a.src ? Math.min(1, Math.max(0, (v - a.src) / (b.src - a.src))) : 0;
    const to = box(local);
    frames.push({ t: local, score: 1, pts: a.pts.map((q, n) => to.back(use(path.m[i], [q[0] + (b.pts[n][0] - q[0]) * u, q[1] + (b.pts[n][1] - q[1]) * u]))) });
  }
  if (!frames.length) return { error: 'O caminho não cobre este clipe.' };
  const g = maskAt(c, t, index)!;
  return followEdgeOps(p, { id: '', clipId: c.id, index, count: pts.length, frames, conf: [], active: [] }, g.w * plane.w, g.h * plane.h, tolerance);
}

/** A forma na tela (px do projeto, do canto de cima à esquerda) no instante `t`: o que o seguidor olha é o que está dentro dela. */
export function shapeOnScreen(p: Project, c: VideoClip, index: number, t: number): [number, number][] | null {
  const pts = pathPointsAt(c, index, t - c.start);
  const g = maskAt(c, t, index);
  const q = videoPlace(p, c, t);
  if (!pts || !g || !q) return null;
  return pts.map((a) => {
    const x = (g.cx + (a.x / 100) * g.w) * q.w;
    const y = (g.cy + (a.y / 100) * g.h) * q.h;
    return [p.settings.width / 2 + q.x + q.cos * x - q.sin * y, p.settings.height / 2 + q.y + q.sin * x + q.cos * y];
  });
}
