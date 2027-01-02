// As telas do Diretor (como as páginas do DaVinci Resolve): cada etapa do trabalho numa tela própria,
// todas com o mesmo projeto e o mesmo chat. Cada uma tem um atalho: Shift + o número dela.
import { useSyncExternalStore } from 'react';
import type { VideoKind } from '../core/model';

export type PageId = 'capa' | 'roteiro' | 'momentos' | 'midia' | 'editar' | 'audio' | 'cor' | 'motion' | 'exportar';

export const PAGES: { id: PageId; label: string; /** Shift + este número. */ key: number; hint: string; /** Aparece dentro do Editar, ao lado dele. */ inEdit?: true }[] = [
  { id: 'capa', label: 'Título e thumb', key: 7, hint: 'Criar o título e a thumb com a IA, antes de gravar o vídeo' },
  { id: 'roteiro', label: 'Roteiro', key: 7, hint: 'O plano do vídeo curto: o que se fala, o que aparece e o texto na tela' },
  { id: 'momentos', label: 'Melhores momentos', key: 8, hint: 'Achar num vídeo longo do YouTube os trechos que rendem um vídeo curto' },
  { id: 'midia', label: 'Mídia e Baixar', key: 1, hint: 'Baixar vídeos da internet e ver a mídia do projeto' },
  { id: 'editar', label: 'Editar', key: 2, hint: 'Prévia, linha do tempo e propriedades' },
  { id: 'audio', label: 'Áudio', key: 3, hint: 'Forma de onda da voz, volume do projeto (LUFS) e mixer', inEdit: true },
  { id: 'cor', label: 'Cor', key: 4, hint: 'Cor de cada clipe: filtros, básico, rodas, curvas e medidores', inEdit: true },
  { id: 'motion', label: 'Motion 3D', key: 5, hint: 'Camadas no espaço 3D, câmera, giro, texto com volume e keyframes', inEdit: true },
  { id: 'exportar', label: 'Exportar', key: 6, hint: 'Formatos para cada rede, fila e como fica no celular' },
];

/** O Editar e os modos dele (Áudio, Cor e Motion 3D): o mesmo vídeo, visto de outro jeito. */
export const isEditing = (id: PageId): boolean => id === 'editar' || !!PAGES.find((p) => p.id === id)?.inEdit;

/** No vídeo curto, o Roteiro ocupa o lugar do Título e thumb (a capa dele sai pela tela Exportar). */
export const inKind = (id: PageId, kind: VideoKind): boolean => id !== (kind === 'curto' ? 'capa' : 'roteiro');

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
  byKey: (n: number, kind: VideoKind): PageId | null => PAGES.find((p) => p.key === n && inKind(p.id, kind))?.id ?? null,
};

export function usePage(): PageId {
  return useSyncExternalStore(pages.subscribe, pages.get);
}
