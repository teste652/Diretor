// As prévias animadas das galerias (animações, efeitos de texto, estilos de legenda) rodam um relógio próprio e
// desenham todos os quadrinhos, o tempo todo, com o painel aberto. Com um título escolhido isso gastava uma parte de
// cada quadro da tela: arrastar na linha do tempo, mexer num número e tocar a prévia disputavam o tempo com elas.
// Aqui fica quando elas podem andar: ninguém mexendo (botão solto, sem roda nem tecla há um instante, o mouse fora da
// linha do tempo e da prévia), a prévia parada, e só os quadrinhos que estão à vista.
import { playback } from './store';

/** Depois de soltar o botão, rolar ou teclar, as prévias esperam este tempo (ms) para voltar a andar. */
const QUIET_MS = 350;

let held = false;
let quietUntil = 0;
let installed = false;

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const rest = () => (quietUntil = performance.now() + QUIET_MS);
  const up = () => {
    held = false;
    rest();
  };
  window.addEventListener('pointerdown', () => (held = true), true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  window.addEventListener('blur', up);
  // Soltou fora da janela: o próximo movimento sem botão desfaz.
  window.addEventListener(
    'pointermove',
    (e) => {
      if (held && !e.buttons) up();
      // O mouse andando na linha do tempo ou na prévia: é ali que a pessoa está olhando e mexendo.
      else if (e.target instanceof Element && e.target.closest('.timeline, .preview')) rest();
    },
    true,
  );
  window.addEventListener('wheel', rest, { capture: true, passive: true });
  window.addEventListener('keydown', rest, true);
}

/** As prévias das galerias podem andar agora? */
export function galleriesCalm(now = performance.now()): boolean {
  install();
  return !held && now >= quietUntil && !playback.get().playing;
}

/**
 * Os quadrinhos de uma galeria que estão à vista (dentro da área rolável e da janela). `ready` diz se este quadrinho
 * deve ser desenhado agora: sempre na primeira vez (para não ficar vazio) e, depois, só à vista e com o app calmo.
 */
export function createTileWatch(): { ready(el: HTMLCanvasElement, now?: number): boolean; dispose(): void } {
  const seen = new Set<Element>();
  const watched = new WeakSet<Element>();
  const drawn = new WeakSet<Element>();
  const io =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver((entries) => {
          for (const e of entries) e.isIntersecting ? seen.add(e.target) : seen.delete(e.target);
        });
  return {
    ready(el, now) {
      if (io && !watched.has(el)) {
        watched.add(el);
        io.observe(el);
      }
      if (!drawn.has(el)) {
        // A primeira imagem sai na hora (com tamanho na tela): o quadrinho nunca fica vazio.
        if (!el.clientWidth) return false;
        drawn.add(el);
        return true;
      }
      return (!io || seen.has(el)) && galleriesCalm(now);
    },
    dispose() {
      io?.disconnect();
      seen.clear();
    },
  };
}
