// Camadas esquecidas: ficam no projeto sem nunca aparecer (Opacidade fixa em 0) e sem servir para nada, mas continuam
// pesando (um vídeo invisível é lido a cada quadro) e confundindo a linha do tempo. A aba Camadas mostra quais são e
// apaga quando a pessoa confirma; a IA recebe o mesmo aviso.

import type { Clip, Project } from './model';

/** O vídeo tem som que se ouve (então ele serve, mesmo invisível)? */
const heard = (p: Project, c: Clip): boolean => {
  if (c.kind !== 'video' || c.muted) return false;
  const m = p.media.find((x) => x.id === c.mediaId);
  return m ? m.hasAudio : true;
};

const SEEN = new Set<Clip['kind']>(['video', 'image', 'title', 'caption', 'shape']);

/** As camadas invisíveis do começo ao fim que nada mais usa, na ordem do projeto. */
export function forgottenLayers(p: Project): Clip[] {
  const used = new Set<string>();
  for (const c of p.clips) {
    const { parentId, matte } = c as { parentId?: string; matte?: { clipId: string } };
    if (parentId) used.add(parentId);
    if (matte) used.add(matte.clipId);
  }
  return p.clips.filter((c) => {
    if (!SEEN.has(c.kind) || used.has(c.id) || heard(p, c)) return false;
    const o = c.props.opacity;
    // Com pontos de animação, ela aparece em algum momento (ou alguém ainda está mexendo nela).
    return !!o && !o.keyframes.length && o.value <= 0;
  });
}

/**
 * Os vídeos esquecidos que nenhuma outra camada cita (presa a ele, seguindo ele): a exportação nem lê o arquivo deles, que
 * nunca aparecem. Com efeito de vídeo não conta (ver `seenItems`, render.ts).
 */
export function unreadVideos(p: Project): Set<string> {
  const lost = forgottenLayers(p).filter((c) => c.kind === 'video' && !c.videoFx);
  return new Set(lost.map((c) => c.id).filter((id) => !p.clips.some((c) => c.id !== id && JSON.stringify(c).includes(`"${id}"`))));
}
