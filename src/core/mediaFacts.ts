// O que o projeto guarda de cada arquivo da Mídia (tamanho, duração, som), lido de novo quando o arquivo é trocado por
// outro com o mesmo nome (src/renderer/fileWatch.ts).
import { isFrozen } from './freeze';
import { isMediaClip, type MediaItem, type Project } from './model';
import { speedOf } from './speed';
import { MIN_DURATION, round } from './time';

/** O que se lê do arquivo e fica guardado no projeto. */
export type MediaFacts = Partial<Pick<MediaItem, 'width' | 'height' | 'duration' | 'hasAudio'>>;

/**
 * O projeto com o que foi lido de novo dos arquivos trocados (por caminho). As batidas e o começo das palavras eram do
 * som de antes: saem, a não ser que o arquivo novo tenha a mesma duração (a mesma música salva de novo). O mesmo
 * projeto, se ele não usa nenhum destes arquivos.
 */
export function withMediaFacts(p: Project, facts: ReadonlyMap<string, MediaFacts>): Project {
  if (!p.media.some((m) => facts.has(m.path))) return p;
  return {
    ...p,
    media: p.media.map((m) => {
      const f = facts.get(m.path);
      if (!f) return m;
      const next: MediaItem = { ...m, ...f };
      if (Math.abs(next.duration - m.duration) > 0.05) {
        delete next.beats;
        delete next.wordStarts;
      }
      return next;
    }),
  };
}

/** Os clipes que leem além do fim do arquivo (o vídeo ou a música que entrou no lugar é mais curto), já no tamanho que cabe. */
export function pastTheEnd(p: Project, paths: ReadonlySet<string>): { clipId: string; name: string; set: { in?: number; duration?: number } }[] {
  const media = new Map(p.media.filter((m) => paths.has(m.path) && !m.still && m.duration > 0).map((m) => [m.id, m]));
  return p.clips.flatMap((c) => {
    const m = isMediaClip(c) ? media.get(c.mediaId) : undefined;
    if (!m || !isMediaClip(c)) return [];
    const last = Math.max(0, round(m.duration - MIN_DURATION));
    if (isFrozen(c)) return c.in > last ? [{ clipId: c.id, name: c.name || m.name, set: { in: last } }] : [];
    // A mesma folga da validação (operations.ts): o que ela aceita não é encurtado.
    if (c.in + c.duration * speedOf(c) <= m.duration + 0.05) return [];
    const from = Math.min(c.in, last);
    const duration = Math.max(MIN_DURATION, Math.floor(((m.duration - from) / speedOf(c)) * 1000) / 1000);
    return [{ clipId: c.id, name: c.name || m.name, set: { ...(from !== c.in ? { in: from } : {}), ...(duration < c.duration ? { duration } : {}) } }];
  });
}
