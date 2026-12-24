// Nos quadros de amostra da exportação (src/core/exportProbe.ts), mede também as chamadas do próprio Chromium em que
// o processador pode ficar parado: ler pixels de volta, mandar pixels, copiar imagem entre canvas, subir textura e
// escrever texto. Só enquanto o quadro de amostra é desenhado; fora dele, as funções ficam como são.
import { span } from '../core/exportProbe';

type Proto = Record<string, (...a: unknown[]) => unknown>;

const WATCHED: [() => object | undefined, string[]][] = [
  [() => globalThis.OffscreenCanvasRenderingContext2D?.prototype, ['getImageData', 'putImageData', 'drawImage', 'fillText', 'strokeText', 'measureText']],
  [() => globalThis.CanvasRenderingContext2D?.prototype, ['getImageData', 'putImageData', 'drawImage', 'fillText', 'strokeText', 'measureText']],
  [() => globalThis.WebGLRenderingContext?.prototype, ['texImage2D', 'texSubImage2D', 'readPixels']],
  [() => globalThis.WebGL2RenderingContext?.prototype, ['texImage2D', 'texSubImage2D', 'readPixels']],
];

/** A leitura de pixels como ela é (a espera da amostra pela placa não entra na conta das leituras do desenho). */
const rawGetImageData = globalThis.OffscreenCanvasRenderingContext2D?.prototype.getImageData;

/** Lê um ponto do canvas só para a placa terminar o que foi pedido. */
export function waitGpu(ctx: OffscreenCanvasRenderingContext2D): void {
  (rawGetImageData ?? ctx.getImageData).call(ctx, 0, 0, 1, 1);
}

/** Roda `run` com as chamadas do Chromium medidas (cada uma entra na amostra com o nome dela). */
export function watchNatives<T>(run: () => T): T {
  const undo: (() => void)[] = [];
  for (const [proto, names] of WATCHED) {
    const p = proto() as Proto | undefined;
    if (!p) continue;
    for (const name of names) {
      const real = p[name];
      if (typeof real !== 'function') continue;
      p[name] = function (this: unknown, ...a: unknown[]) {
        return span(name, () => real.apply(this, a));
      };
      undo.push(() => (p[name] = real));
    }
  }
  try {
    return run();
  } finally {
    for (const u of undo) u();
  }
}
