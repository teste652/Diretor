// As telas do Diretor (como as páginas do DaVinci Resolve): cada etapa do trabalho numa tela própria,
// todas com o mesmo projeto e o mesmo chat. A barra no alto mostra só as que já existem; as próximas
// (Áudio, Cor, Motion 3D) entram nesta lista com o atalho que já está reservado para elas.
import { useSyncExternalStore } from 'react';

export type PageId = 'midia' | 'editar' | 'audio' | 'cor' | 'exportar';

export const PAGES: { id: PageId; label: string; /** Shift + este número. */ key: number; hint: string }[] = [
  { id: 'midia', label: 'Mídia e Baixar', key: 1, hint: 'Baixar vídeos da internet e ver a mídia do projeto' },
  { id: 'editar', label: 'Editar', key: 2, hint: 'Prévia, linha do tempo e propriedades' },
  { id: 'audio', label: 'Áudio', key: 3, hint: 'Forma de onda da voz, volume do projeto (LUFS) e mixer' },
  { id: 'cor', label: 'Cor', key: 4, hint: 'Cor de cada clipe: looks, básico, rodas, curvas e medidores' },
  // Reservado: Motion 3D (Shift+5).
  { id: 'exportar', label: 'Exportar', key: 6, hint: 'Formatos para cada rede, fila e como fica no celular' },
];

let current: PageId = 'editar';
const listeners = new Set<() => void>();

export const pages = {
  get: (): PageId => current,
  set(next: PageId) {
    if (next === current || !PAGES.some((p) => p.id === next)) return;
    current = next;
    for (const fn of listeners) fn();
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Shift+número: a tela com aquele número, se ela existe. */
  byKey: (n: number): PageId | null => PAGES.find((p) => p.key === n)?.id ?? null,
};

export function usePage(): PageId {
  return useSyncExternalStore(pages.subscribe, pages.get);
}
