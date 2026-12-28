// A vigia do que vem antes do primeiro quadro de uma exportação (abrir os vídeos, as imagens, as fontes, os recortes):
// Cancelar solta a espera na hora, e uma etapa que passa de 60 s sem avançar para com o nome dela e o do arquivo, em vez
// de ficar em 0% para sempre. Uma etapa que anda (a IA recortando um vídeo longo, um download) pode levar o que precisar.

/** Quanto uma etapa pode ficar sem avançar. */
export const PREP_STALL_MS = 60_000;
const TICK_MS = 1000;
/**
 * O máximo que um passo do relógio conta. O computador dormindo (ou o Chromium segurando os temporizadores da janela
 * escondida) dá um passo de minutos em que nada teve chance de avançar.
 */
const TICK_MAX_MS = 15_000;

/** Em que ponto a etapa está. `mark` muda a cada avanço; `file` é o arquivo da vez. */
export interface PrepPoint {
  mark: string | number;
  file?: string;
}

export class PrepStalled extends Error {
  constructor(
    readonly stage: string,
    readonly file: string | undefined,
    readonly seconds: number,
  ) {
    super(
      `A preparação parou: ${seconds} segundos sem avançar na etapa “${stage}”${file ? `, no arquivo “${file.split(/[\\/]/).pop()}” (${file})` : ''}. ` +
        'Tente exportar de novo. Se parar no mesmo lugar, confira se esse arquivo abre fora do Diretor ou reinicie o Diretor.',
    );
  }
}

/** A espera acabou porque a exportação foi cancelada. */
export class PrepCancelled extends Error {
  constructor() {
    super('Cancelado.');
  }
}

/** Espera `work`, ou larga na hora se `abort` disparar (o que ficou rodando termina sozinho, sem ninguém esperando). */
export function orCancel<T>(work: Promise<T>, abort: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new PrepCancelled());
    if (abort.aborted) stop();
    else abort.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => abort.removeEventListener('abort', stop));
  });
}

/**
 * Espera uma etapa do preparo. `point` diz em que ponto ela está: enquanto ele muda, ela está andando. Parada por
 * `limit`, falha com PrepStalled; cancelada, com PrepCancelled.
 */
export async function prepStep<T>(stage: string, abort: AbortSignal, work: () => Promise<T>, point: () => PrepPoint = () => ({ mark: 0 }), limit = PREP_STALL_MS): Promise<T> {
  if (abort.aborted) throw new PrepCancelled();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stalled = new Promise<never>((_, reject) => {
    let mark = point().mark;
    let last = performance.now();
    let idle = 0;
    timer = setInterval(() => {
      const now = performance.now();
      const at = point();
      if (at.mark !== mark) idle = 0;
      else idle += Math.min(now - last, TICK_MAX_MS);
      mark = at.mark;
      last = now;
      if (idle >= limit) reject(new PrepStalled(stage, at.file, Math.round(limit / 1000)));
    }, TICK_MS);
  });
  try {
    return await orCancel(Promise.race([work(), stalled]), abort);
  } finally {
    clearInterval(timer);
  }
}
