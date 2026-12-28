// Emendas de vídeo abertas por arredondamento: os tempos ficam em milésimos, e começo e duração arredondados cada um por
// si podiam deixar 1 ms entre um vídeo e o seguinte. O quadro que caía nesse vão saía preto.

import type { Clip, Project, VideoClip } from './model';
import { round } from './time';

/** Um vão menor que meio quadro: ninguém deixa um assim de propósito. */
const nearGap = (p: Project): number => 0.5 / p.settings.fps;
const endOf = (c: Clip): number => round(c.start + c.duration);
const sameRow = (a: VideoClip, b: Clip): b is VideoClip => b.kind === 'video' && b !== a && b.trackId === a.trackId && (b.row ?? 0) === (a.row ?? 0);

/**
 * O vídeo que acabou de entrar ou de mudar (`ids`) encosta no vizinho da mesma linha quando o vão é de menos de meio
 * quadro. Só ele cresce; o vizinho não muda.
 */
export function closeVideoSeams(p: Project, ids: ReadonlySet<string>): void {
  const near = nearGap(p);
  for (const c of p.clips) {
    if (c.kind !== 'video' || !ids.has(c.id)) continue;
    const end = endOf(c);
    let from = c.start;
    let to = end;
    for (const x of p.clips) {
      if (!sameRow(c, x)) continue;
      const xEnd = endOf(x);
      if (xEnd < c.start && c.start - xEnd < near) from = Math.min(from, xEnd);
      if (x.start > end && x.start - end < near) to = Math.max(to, x.start);
    }
    if (from === c.start && to === end) continue;
    c.start = from;
    c.duration = round(to - from);
  }
}

/**
 * Ao abrir um projeto gravado antes disso: o vídeo de antes do vão vai até o começo do seguinte. Nenhum começo muda,
 * então a animação e o ponto do arquivo de cada vídeo ficam onde estavam.
 */
export function closeSavedSeams(p: Project): void {
  const near = nearGap(p);
  const videos = p.clips.filter((c): c is VideoClip => c.kind === 'video').sort((a, b) => a.start - b.start);
  videos.forEach((c, i) => {
    const end = endOf(c);
    for (let j = i + 1; j < videos.length && videos[j].start - end < near; j++) {
      const x = videos[j];
      if (x.start <= end || !sameRow(c, x)) continue;
      c.duration = round(x.start - c.start);
      return;
    }
  });
}
