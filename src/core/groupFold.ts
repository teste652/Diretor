// Grupo fechado na linha do tempo: uma barra só no lugar das camadas de dentro. Só muda o que a linha do tempo mostra;
// o vídeo é o mesmo. Um mapa, uma conversa ou um personagem (dezenas de camadas) nasce fechado, e os grupos de dentro dele também.

import { groupOf, isGroup } from './attach';
import { chatInfo } from './chatInfo';
import { figureInfo } from './figureInfo';
import { mapInfo } from './mapInfo';
import type { Clip, Layer3DFields, Project } from './model';

/** O grupo nasce fechado: é um mapa, uma conversa, um personagem ou uma cena com personagens, ou está dentro de um. */
export function foldsAlone(p: Project, g: Clip): boolean {
  for (let c: Clip | undefined = g, n = 0; c && n < 50; c = groupOf(p, c), n++) if (mapInfo(c) || chatInfo(c) || figureInfo(c)) return true;
  return p.clips.some((c) => (c as Layer3DFields).parentId === g.id && !!figureInfo(c));
}

/**
 * As camadas que a linha do tempo não mostra: as de dentro de um grupo fechado. A escolhida aparece mesmo assim, com os
 * grupos em volta dela, para mexer no tempo e nos pontos sem abrir o resto. `chosen`: o que a pessoa abriu ou fechou.
 */
export function foldedAway(p: Project, chosen: ReadonlyMap<string, boolean>, selected: ReadonlySet<string>): Set<string> {
  const away = new Set<string>();
  if (!p.clips.some(isGroup)) return away;
  const shown = new Set<string>();
  for (const c of p.clips) if (selected.has(c.id)) for (let x: Clip | undefined = c, n = 0; x && n < 50; x = groupOf(p, x), n++) shown.add(x.id);
  const known = new Map<string, boolean>();
  const hides = (c: Clip, deep = 0): boolean => {
    const had = known.get(c.id);
    if (had !== undefined) return had;
    const g = deep < 50 ? groupOf(p, c) : undefined;
    const away = !!g && !shown.has(c.id) && ((chosen.get(g.id) ?? foldsAlone(p, g)) || hides(g, deep + 1));
    known.set(c.id, away);
    return away;
  };
  for (const c of p.clips) if (hides(c)) away.add(c.id);
  return away;
}
