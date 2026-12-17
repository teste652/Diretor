// Ctrl+Q apaga antes da agulha (como Q); o Ctrl+W foi o "apagar depois" (hoje é o Ctrl+P, longe do Q) e agora só
// lembra a tecla nova. O menu padrão do Electron usa essas duas teclas para fechar a janela (Ctrl+W) e, fora do
// Windows, para sair do app (Ctrl+Q): o processo principal desliga os atalhos do menu só nessas combinações
// (setIgnoreMenuShortcuts) e a tecla chega na página como qualquer outra; quem não usa a tecla (um campo de texto, a
// tela Projetos) simplesmente não faz nada. Fechar o editor sem querer com o Ctrl+W de costume seria pior que nada.
// O Ctrl+P não está no menu padrão: não precisa de nada aqui. Aqui fica só a decisão, sem Electron, para o teste.

/** O que o before-input-event entrega (só o que a decisão usa). */
export interface MenuKeyInput {
  type: string;
  key: string;
  code?: string;
  alt?: boolean;
  shift?: boolean;
  control?: boolean;
}

/**
 * A combinação é do Diretor, e não do menu (true: o menu não pode usá-la). Só o Ctrl: no macOS, Cmd+Q continua saindo
 * do app e Cmd+W fechando a janela.
 */
export function editorOwnsKey(input: MenuKeyInput): boolean {
  if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') return false;
  if (!input.control || input.alt || input.shift) return false;
  const k = input.key.toLowerCase();
  return k === 'q' || k === 'w' || input.code === 'KeyQ' || input.code === 'KeyW';
}
