// Conferir um rascunho da IA na prévia: clicar no cartão da proposta, numa etapa ou numa faixa "Rascunho da IA"
// da linha do tempo leva a agulha até o que a IA mudou e toca esse trecho (para sozinho no fim).
import { pages } from './pages';
import { playback, session, setCompare } from './store';
import { draftPlaySpan } from './timelineLogic';
import { showToast } from './ui';

/** Toca o trecho do rascunho (com `clipId`, só o que ele muda nesse clipe). false: não há rascunho para ver. */
export function previewDraft(clipId?: string): boolean {
  if (!session.activeStep) return false;
  // A prévia mostra o rascunho (o "Depois"), na tela Editar.
  setCompare(false);
  if (pages.get() !== 'editar') pages.set('editar');
  const span = draftPlaySpan(session.view, session.draftInfo, clipId);
  if (!span) {
    showToast('Esta sugestão não muda nada que apareça no vídeo (por exemplo, só o som ou o nome do projeto).');
    return false;
  }
  if (clipId && session.view.clips.some((c) => c.id === clipId)) session.setSelection({ clipIds: [clipId] });
  playback.playRange(span[0], span[1]);
  return true;
}
