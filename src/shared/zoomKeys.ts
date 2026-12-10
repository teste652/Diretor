// Ctrl (ou Cmd no macOS) com +, − e 0: que ação de zoom a combinação pede. O processo principal
// intercepta essas teclas no before-input-event. Sem isso, o menu padrão do Electron as usa para dar
// zoom na página inteira, e o Chromium ainda guarda esse zoom para as próximas aberturas: a interface
// encolhe, a prévia parece crescer e "não volta mais". Aqui fica só a decisão, sem Electron, para o teste.

/** 'in' e 'out' são da linha do tempo; 'reset' volta a página ao tamanho normal (Ctrl+0). */
export type ZoomKeyAction = 'in' | 'out' | 'reset';

/** O que o before-input-event entrega (só o que a decisão usa). */
export interface ZoomKeyInput {
  type: string;
  key: string;
  alt?: boolean;
  control?: boolean;
  meta?: boolean;
}

/** A ação da combinação, ou null quando ela não é de zoom (e segue o caminho normal). */
export function zoomKeyAction(input: ZoomKeyInput): ZoomKeyAction | null {
  // Teclas de verdade chegam como rawKeyDown; keyUp e char não contam (senão a ação repetiria).
  if (input.type !== 'keyDown' && input.type !== 'rawKeyDown') return null;
  // Alt de fora: no Windows, o AltGr chega como Ctrl+Alt e serve para digitar caracteres.
  if (!(input.control || input.meta) || input.alt) return null;
  // Em muitos teclados o + fica no Shift+=; sem o Shift, a tecla chega como '='.
  if (input.key === '+' || input.key === '=') return 'in';
  if (input.key === '-') return 'out';
  if (input.key === '0') return 'reset';
  return null;
}
