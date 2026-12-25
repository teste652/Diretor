// As operações mudam a lista de camadas no lugar (applyOps): quem guarda uma conta pela lista de camadas (as ondas, as
// frases que viram outra) confere este número, que as operações avançam a cada mudança.

let epoch = 0;
/** Uma operação mexeu nas camadas: as contas guardadas pela lista deixam de valer. */
export const clipsChanged = (): void => void epoch++;
/** O número da última mudança das camadas. */
export const clipsEpoch = (): number => epoch;
