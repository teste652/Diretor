// A linha que segue o mouse na linha do tempo. Com o mouse em cima dela, os atalhos de cortar (Ctrl+B, Ctrl+D,
// Ctrl+K) e de apagar antes/depois (Q, W, Ctrl+Q, Ctrl+P) agem onde está essa linha, e não na agulha parada (como o
// "skimmer" do Final Cut). Com o mouse fora dela (ou logo depois de um clique, que leva a agulha até lá), vale a agulha.
// Os botões e o menu do botão direito sempre usam a agulha: o mouse está neles, não na linha do tempo.

let read: (() => number | null) | null = null;

export const timelineCursor = {
  /** O tempo (s, já no quadro) sob a linha que segue o mouse, ou null com o mouse fora da linha do tempo. */
  time: (): number | null => read?.() ?? null,
  /** A linha do tempo diz como ler a posição do mouse; devolve a função que desfaz o registro. */
  register(fn: () => number | null): () => void {
    read = fn;
    return () => {
      if (read === fn) read = null;
    };
  },
};

let atX: ((clientX: number) => number) | null = null;

/** O tempo (s, já no quadro) num x da tela, pela rolagem e pelo zoom da linha do tempo (soltar um efeito arrastado da galeria). */
export const timelineAt = {
  time: (clientX: number): number | null => atX?.(clientX) ?? null,
  register(fn: (clientX: number) => number): () => void {
    atX = fn;
    return () => {
      if (atX === fn) atX = null;
    };
  },
};
