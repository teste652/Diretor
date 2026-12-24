import { useEffect, useState } from 'react';

/**
 * O valor depois de ficar parado por `ms`. Para as contas de aviso (vídeo escondido atrás de imagem, trechos
 * pesados) que percorrem o projeto inteiro: arrastando um número, cada passo é um projeto novo, e refazer a conta
 * a cada um tirava o tempo da edição. O aviso chega um instante depois de a pessoa parar.
 */
export function useSettled<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return settled;
}
