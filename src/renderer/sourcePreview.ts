import { useSyncExternalStore } from 'react';
import type { MediaItem } from '../core/model';
import { pages } from './pages';
import { playback, session } from './store';

let selected: MediaItem | null = null;
/** O pedaço que já abre marcado (s do arquivo). */
let part: { in: number; out: number } | null = null;
const listeners = new Set<() => void>();

function set(next: MediaItem | null) {
  if (selected === next) return;
  selected = next;
  for (const listener of listeners) listener();
}

export const sourcePreview = {
  get: () => selected,
  part: () => part,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  open(media: MediaItem, marked: { in: number; out: number } | null = null) {
    if (playback.get().playing) playback.set({ playing: false });
    pages.set('editar');
    // O mesmo vídeo já aberto com outro pedaço: abre de novo.
    if (marked && selected?.id === media.id) set(null);
    part = marked;
    set(media);
  },
  close() {
    set(null);
  },
};

export function useSourcePreview(): MediaItem | null {
  return useSyncExternalStore(sourcePreview.subscribe, sourcePreview.get);
}

let seekEpoch = playback.epoch();
playback.subscribe(() => {
  const epoch = playback.epoch();
  if (epoch !== seekEpoch || playback.get().playing) sourcePreview.close();
  seekEpoch = epoch;
});

let projectLoads = session.loads;
session.subscribe(() => {
  const switched = projectLoads !== session.loads;
  projectLoads = session.loads;
  if (selected && (switched || !session.project.media.some((media) => media.id === selected?.id))) sourcePreview.close();
});

pages.subscribe(() => {
  if (pages.get() !== 'editar') sourcePreview.close();
});
