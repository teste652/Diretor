// Escolher uma camada clicando nela (Virar outra camada › Ir até outra camada): o próximo clique numa camada da prévia,
// da linha do tempo ou da lista de camadas responde aqui, em vez de mudar o que está escolhido. A agulha continua livre,
// porque a outra camada pode só aparecer mais adiante.

import { session } from './store';

interface Pick {
  /** Quem está escolhendo (continua escolhida depois). */
  id: string;
  allowed: ReadonlySet<string>;
  onPick: (clipId: string) => void;
}

let state: Pick | null = null;
const listeners = new Set<() => void>();
const set = (s: Pick | null) => {
  state = s;
  listeners.forEach((f) => f());
};

export const layerPick = {
  get: (): Pick | null => state,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  start: (p: Pick): void => set(p),
  cancel: (): void => {
    if (state) set(null);
  },
  /** O clique numa camada: vale a primeira da lista que pode ser escolhida (a de cima). */
  pick(ids: string[]): boolean {
    const p = state;
    const hit = p && ids.find((id) => p.allowed.has(id));
    if (!p || !hit) return false;
    set(null);
    session.setSelection({ clipIds: [p.id] });
    p.onPick(hit);
    return true;
  },
};

// Um clique na linha do tempo ou na lista de camadas troca a seleção: aqui ele vale como a escolha.
session.subscribe(() => {
  const p = state;
  if (!p) return;
  const ids = session.selection.clipIds;
  if (ids.length === 1 && ids[0] === p.id) return;
  if (ids.length === 1 && layerPick.pick(ids)) return;
  // Escolheu várias, nada ou uma que não serve: desiste.
  set(null);
});
