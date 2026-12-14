import type { DiretorApi } from '../preload/preload';
import type { UpdateSpot } from '../shared/update';

declare global {
  interface Window {
    diretor?: DiretorApi;
    __diretor?: Record<string, unknown>;
    /** O processo principal chama antes de fechar a janela: grava o projeto (salvar sozinho). */
    __diretorFlush?: () => Promise<boolean>;
    /** O processo principal pergunta, com a versão nova pronta: reiniciar sozinho, esperar ou perguntar; e onde a pessoa está. */
    __diretorUpdate?: { onReady: (version: string) => Promise<'auto' | 'wait' | 'ask'>; spot: () => UpdateSpot };
  }
}
export {};

