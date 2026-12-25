// Onde o quadro da exportação é montado (na placa de vídeo ou no processador): as contas que decidem e conferem.
// Sem nada da janela aqui, para o teste de unidade.

/** O nome é de uma placa de vídeo de verdade? (O desenho simulado pelo processador não ganha nada com o quadro na placa.) */
export const isRealGpu = (name: string): boolean => !!name && !/swiftshader|llvmpipe|software|basic render/i.test(name);

/** Diferença média (0 a 255, por canal) até a qual o quadro da placa vale como igual ao do processador. */
export const SURFACE_MATCH_LIMIT = 4;
/** O mesmo quadro lido convertido pela placa e lido do jeito comum: só o arredondamento muda. */
export const READER_MATCH_LIMIT = 1;

/**
 * O quadro montado na placa bate com o montado no processador? As bordas saem um fio diferentes (a suavização de cada
 * um), então a conta é pela diferença média, numa amostra: pega um quadro preto, com as cores trocadas ou de
 * ponta-cabeça (um driver com defeito), não a diferença de um pixel de borda.
 */
export function framesAgree(a: ArrayLike<number>, b: ArrayLike<number>, limit = SURFACE_MATCH_LIMIT): boolean {
  if (a.length !== b.length || a.length < 4) return false;
  const step = Math.max(4, (Math.floor(a.length / 4 / 60_000) || 1) * 4);
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 2 < a.length; i += step) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    n += 3;
  }
  return n > 0 && sum / n <= limit;
}

/** O quadro tem imagem (não é uma cor só)? Num quadro liso, a conferência não prova nada. */
export function hasPicture(d: ArrayLike<number>): boolean {
  const step = Math.max(4, (Math.floor(d.length / 4 / 4000) || 1) * 4);
  for (let i = step; i + 2 < d.length; i += step) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 24) return true;
  return false;
}
