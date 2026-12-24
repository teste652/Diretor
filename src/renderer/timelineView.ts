// Jeito de ver a linha do tempo, guardado entre as aberturas do app: faixas baixas (cabem mais linhas na mesma
// altura), a linha do tempo alta (o máximo que a tela deixa), com a altura de antes guardada para voltar, e o mapa
// embaixo dela (ligado até a pessoa esconder).
import { areaSizes } from './areaSizes';

const KEY = 'diretor.linha';
type State = { dense: boolean; tall: boolean; map: boolean; before?: number };

function read(): State {
  try {
    const o = typeof localStorage === 'undefined' ? null : JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return { dense: !!o?.dense, tall: !!o?.tall, map: o?.map !== false, ...(typeof o?.before === 'number' ? { before: o.before } : {}) };
  } catch {
    return { dense: false, tall: false, map: true };
  }
}

/** Uma altura que nenhuma janela alcança: a linha do tempo fica no máximo dela (o limite é aplicado ao ler). */
export const TALL = 9000;

let state = read();
const listeners = new Set<() => void>();
function set(next: State): void {
  state = next;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* vale só nesta sessão */
  }
  for (const fn of listeners) fn();
}

export const timelineView = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  dense: () => state.dense,
  /** Alta de verdade: a pessoa pode ter arrastado a divisória depois de aumentar. */
  tall: () => state.tall && areaSizes.get().timeline === TALL,
  map: () => state.map,
  toggleDense() {
    set({ ...state, dense: !state.dense });
  },
  setMap(map: boolean) {
    if (map !== state.map) set({ ...state, map });
  },
  toggleTall() {
    if (timelineView.tall()) {
      areaSizes.set({ timeline: state.before });
      set({ dense: state.dense, map: state.map, tall: false });
    } else {
      const before = areaSizes.get().timeline;
      set({ dense: state.dense, map: state.map, tall: true, ...(before && before !== TALL ? { before } : {}) });
      areaSizes.set({ timeline: TALL });
    }
  },
};
