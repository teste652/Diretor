// Os grupos que a pessoa abriu ou fechou na linha do tempo (vale enquanto o Diretor está aberto; ver core/groupFold.ts).
let chosen: ReadonlyMap<string, boolean> = new Map();
const listeners = new Set<() => void>();
export const groupFold = {
  get: () => chosen,
  toggle(id: string, folded: boolean) {
    chosen = new Map(chosen).set(id, folded);
    for (const fn of listeners) fn();
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};
