/**
 * A placa de vídeo reiniciou (driver travado, o computador dormiu, outro programa pesado): o navegador APAGA o que
 * estava em cada canvas, sem erro. Uma imagem guardada para reaproveitar (a da máscara, a da camada já recortada)
 * continuava no cache, só que vazia, e tudo o que tinha máscara sumia da prévia, do Salvar quadro e da exportação até
 * mexer na máscara ou reiniciar o app.
 *
 * Aqui fica o vigia: um canvas só para saber quando isso acontece. Quem guarda canvas com desenho (ou de rascunho, que
 * fica sem aceitar desenho até a placa voltar) registra como esquecer; quem mostra imagem pede para ser avisado e
 * redesenha. Canvas criado depois da queda funciona, mesmo antes de a placa voltar.
 */

type Watch = { isContextLost?: () => boolean };

const forgetters: (() => void)[] = [];
const listeners = new Set<() => void>();
let watch: Watch | null | undefined;
let down = false;

/** Para o teste de ponta a ponta: quantas vezes os canvas guardados foram esquecidos. */
export const canvasLoss = { count: 0 };

function forget(): void {
  canvasLoss.count++;
  for (const fn of forgetters) fn();
  for (const fn of listeners) fn();
}

function watcher(): Watch | null {
  if (watch !== undefined) return watch;
  if (typeof OffscreenCanvas === 'undefined') return (watch = null);
  // Do tamanho de um canvas comum de trabalho (os muito pequenos o navegador nem põe na placa).
  const cv = new OffscreenCanvas(300, 300);
  const g = cv.getContext('2d');
  if (!g) return (watch = null);
  g.fillRect(0, 0, 8, 8);
  cv.addEventListener?.('contextlost', () => {
    if (down) return;
    down = true;
    forget();
  });
  // A placa voltou: os canvas da tela aceitam desenho de novo, e quem mostra imagem redesenha.
  cv.addEventListener?.('contextrestored', () => {
    down = false;
    forget();
  });
  return (watch = g as Watch);
}

/** Registra como esquecer os canvas guardados de um módulo (chamado quando a placa reinicia). */
export function forgetOnCanvasLoss(fn: () => void): void {
  forgetters.push(fn);
  watcher();
}

/** Avisa quando os canvas guardados foram esquecidos (para redesenhar). Devolve como parar de ouvir. */
export function onCanvasLoss(fn: () => void): () => void {
  listeners.add(fn);
  watcher();
  return () => void listeners.delete(fn);
}

/**
 * Antes de desenhar um quadro: se a placa caiu e o aviso do navegador ainda não chegou (ele vem numa tarefa à parte),
 * esquece já, para este quadro não sair com imagem apagada. Devolve se a placa está fora agora.
 */
export function checkCanvases(): boolean {
  const g = watcher();
  if (!g?.isContextLost) return false;
  const lost = g.isContextLost();
  if (lost && !down) {
    down = true;
    forget();
  } else if (!lost) down = false;
  return lost;
}

/** Para testes: como se a placa tivesse reiniciado agora. */
export function simulateCanvasLoss(): void {
  forget();
}
