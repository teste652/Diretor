// As imagens que a IA pede (preview_visual_edit, create_visual_reference...) saem uma de cada vez: duas folhas juntas
// abriam o mesmo arquivo grande várias vezes e o Windows negava o decodificador ("Não consegui abrir o vídeo"). As
// conferências longas, quadro a quadro, dão a vez entre um quadro e outro.

let tail: Promise<void> = Promise.resolve();
let waiting = 0;

/** Espera a vez, faz `fn` e passa a vez (também se `signal` cancelar a espera ou se `fn` falhar). */
export async function visualTurn<T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  const before = tail;
  let done!: () => void;
  const mine = new Promise<void>((ok) => (done = ok));
  tail = before.then(() => mine);
  waiting++;
  try {
    await new Promise<void>((ok, no) => {
      const stop = () => no(signal.reason);
      if (signal.aborted) return stop();
      signal.addEventListener('abort', stop, { once: true });
      void before.then(() => (signal.removeEventListener('abort', stop), ok()));
    });
    return await fn();
  } finally {
    waiting--;
    done();
  }
}

/** Para as conferências longas: deixa passar as imagens pedidas agora. */
export async function letVisualPass(): Promise<void> {
  while (waiting > 0) await tail;
}
