// O vídeo inteiro dos Melhores momentos no projeto: cortar nos trechos e ir até um deles no Editar.
import type { MediaItem } from '../core/model';
import { momentCutOps, momentNumberOp, type MomentPart, momentTime } from '../core/momentCuts';
import { pages } from './pages';
import { revealClip } from './reveal';
import { sourcePreview } from './sourcePreview';
import { playback, session, setCompare } from './store';
import { run, showToast } from './ui';

/** Corta o vídeo que está na linha do tempo em cada trecho, com etiquetas. Um Ctrl+Z desfaz tudo. */
export function cutInMoments(media: MediaItem, parts: MomentPart[]): boolean {
  const { ops, found } = momentCutOps(session.project, media.id, parts);
  if (!found) return (showToast('Estes trechos não estão mais na linha do tempo.', true), false);
  if (ops.length && !run(ops, 'Cortar nos trechos')) return false;
  const gone = parts.length - found;
  showToast(`${ops.length ? `Vídeo cortado em ${found} ${found === 1 ? 'trecho' : 'trechos'}. Nada foi apagado, e o Ctrl+Z desfaz.` : 'O vídeo já está cortado nestes trechos.'}${gone ? ` ${gone === 1 ? 'Um trecho já não estava' : `${gone} trechos já não estavam`} na linha do tempo.` : ''}`);
  return true;
}

/** As etiquetas dos trechos na linha do tempo com os números da tela. */
export function numberMoments(media: MediaItem, parts: MomentPart[]): void {
  const op = momentNumberOp(session.project, media.id, parts);
  if (op && run([op], 'Numerar os trechos')) showToast('Os números dos trechos também mudaram na linha do tempo.');
}

/** Abre o Editar no trecho: a agulha no começo dele ou, com o vídeo só na Mídia, a prévia do arquivo com o pedaço marcado. */
export function goToMoment(media: MediaItem, part: Pick<MomentPart, 'start' | 'end'>): void {
  const t = momentTime(session.view, media.id, part);
  if (t === null) return sourcePreview.open(media, { in: part.start, out: part.end });
  if (playback.get().playing) playback.set({ playing: false });
  setCompare(false);
  sourcePreview.close();
  pages.set('editar');
  playback.seek(t);
  const clip = session.view.clips.find((c) => c.kind === 'video' && c.mediaId === media.id && t >= c.start - 0.001 && t < c.start + c.duration);
  if (clip) revealClip(clip.id);
}
