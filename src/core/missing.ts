// Os arquivos da Mídia que não estão mais no computador (apagados, movidos de pasta, num HD desligado). O projeto guarda só
// o caminho de cada arquivo, e a prévia segue pela cópia leve: sem esta lista, a mídia continuava com cara de normal e a
// pessoa só descobria na hora de exportar. Quem confere o disco é src/renderer/fileWatch.ts; a Mídia, a linha do tempo, a
// prévia, a tela Exportar e a IA leem daqui.
import type { MediaItem, Project } from './model';
import type { MediaFileKind } from '../shared/mediaFiles';

const gone = new Set<string>();
let count = 0;
/** O projeto aberto (session.loads) que já teve todos os arquivos conferidos. */
let whole = -1;
const listeners = new Set<() => void>();

export const missingFiles = {
  has: (path: string): boolean => gone.has(path),
  version: (): number => count,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Todos os arquivos deste projeto aberto já foram conferidos no disco? */
  checked: (loads: number): boolean => whole === loads,
  /**
   * Anota o que se viu no disco agora. Devolve o que sumiu e o que voltou desde a última vez. `loads`: a conferência foi do
   * projeto inteiro.
   */
  note(seen: Iterable<readonly [path: string, there: boolean]>, loads = whole): { lost: string[]; back: string[] } {
    const lost: string[] = [];
    const back: string[] = [];
    for (const [path, there] of seen) {
      if (there && gone.delete(path)) back.push(path);
      else if (!there && !gone.has(path)) (gone.add(path), lost.push(path));
    }
    if (lost.length || back.length || loads !== whole) {
      whole = loads;
      count++;
      for (const fn of [...listeners]) fn();
    }
    return { lost, back };
  },
};

export interface MissingItem {
  media: MediaItem;
  /** Quantos clipes da linha do tempo usam o arquivo (0: ele só está na Mídia). */
  clips: number;
}

/** Os arquivos deste projeto que sumiram, primeiro os que estão na linha do tempo. */
export function missingIn(p: Project): MissingItem[] {
  if (!gone.size) return [];
  const uses = new Map<string, number>();
  for (const c of p.clips) if ('mediaId' in c) uses.set(c.mediaId, (uses.get(c.mediaId) ?? 0) + 1);
  const all = p.media.filter((m) => gone.has(m.path)).map((media) => ({ media, clips: uses.get(media.id) ?? 0 }));
  return [...all.filter((x) => x.clips > 0), ...all.filter((x) => x.clips === 0)];
}

export const fileKind = (m: Pick<MediaItem, 'still' | 'width'>): Exclude<MediaFileKind, 'drawing'> => (m.still ? 'image' : m.width > 0 ? 'video' : 'audio');

const split = (path: string): [dir: string, name: string] => {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return [path.slice(0, i + 1), path.slice(i + 1)];
};

/**
 * A pessoa achou um arquivo (`from` agora é `to`): onde os outros que sumiram estariam, se a pasta toda mudou de lugar.
 * Primeiro a mesma subpasta dentro da pasta nova, depois soltos ao lado do que ela achou.
 */
export function placesNearby(from: string, to: string, other: string): string[] {
  const [oldDir] = split(from);
  const [newDir] = split(to);
  const sep = newDir.endsWith('\\') ? '\\' : '/';
  const inside = oldDir && other.startsWith(oldDir) ? newDir + other.slice(oldDir.length).replace(/[\\/]/g, sep) : null;
  return [...new Set([...(inside ? [inside] : []), newDir + split(other)[1]])].filter((x) => x !== other);
}
