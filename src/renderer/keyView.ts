// Ver máscara e conta-gotas do Brilho de metal: qual clipe (ou bloco) a prévia mostra com a escolha por cor (a área fica,
// o resto escurece) e se o próximo clique na prévia lê uma cor. Enquanto o conta-gotas está ligado, a prévia mostra o
// clipe sem a faixa de luz (a cor lida é a de verdade).

import type { KeyView } from '../core/render';

interface State {
  view: { id: string; mode: 'mask' | 'plain' } | null;
  picking: { id: string; onPick: (hex: string) => void; before: State['view'] } | null;
}

let state: State = { view: null, picking: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export const keyView = {
  get: (): State => state,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Liga (id) ou desliga (null) o Ver máscara. */
  setMask(id: string | null): void {
    state = { view: id ? { id, mode: 'mask' } : null, picking: null };
    emit();
  },
  /** O próximo clique na prévia lê a cor (sem a faixa de luz) e chama `onPick`. */
  startPick(id: string, onPick: (hex: string) => void): void {
    const before = state.picking ? state.picking.before : state.view;
    state = { view: { id, mode: 'plain' }, picking: { id, onPick, before } };
    emit();
  },
  pick(hex: string): void {
    const p = state.picking;
    if (!p) return;
    state = { view: p.before, picking: null };
    emit();
    p.onPick(hex);
  },
  cancelPick(): void {
    if (!state.picking) return;
    state = { view: state.picking.before, picking: null };
    emit();
  },
  /** Desliga tudo o que for deste clipe (o painel dele fechou). */
  release(id: string): void {
    if (state.view?.id !== id && state.picking?.id !== id) return;
    state = { view: null, picking: null };
    emit();
  },
  /** O que vai para o renderFrame (um objeto novo por desenho: ele recebe o tamanho da área). */
  forRender(): KeyView | null {
    return state.view ? { ...state.view } : null;
  },
};
