// Um número sendo arrastado fora da prévia (a barrinha do Tamanho nas Propriedades): a prévia desenha a camada com
// ele já durante o arraste, e só ao soltar ele vira uma edição (um passo só no Ctrl+Z).

export interface LiveProps {
  clipId: string;
  values: Partial<Record<string, number>>;
}

let current: LiveProps | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const fn of listeners) fn();
};

export const liveProps = {
  get: (): LiveProps | null => current,
  set(l: LiveProps): void {
    current = l;
    notify();
  },
  /** Solta o arraste do clipe (sem `clipId`, qualquer um). */
  clear(clipId?: string): void {
    if (!current || (clipId && current.clipId !== clipId)) return;
    current = null;
    notify();
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
