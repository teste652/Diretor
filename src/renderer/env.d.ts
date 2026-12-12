import type { DiretorApi } from '../preload/preload';

declare global {
  interface Window {
    diretor?: DiretorApi;
    __diretor?: Record<string, unknown>;
    /** O processo principal chama antes de fechar a janela: grava o projeto (salvar sozinho). */
    __diretorFlush?: () => Promise<boolean>;
  }
}
export {};

