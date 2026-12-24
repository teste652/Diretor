// Quadros de amostra da exportação: em um a cada tantos, o tempo de cada coisa desenhada é medido à parte, para o
// registro (exportacao.log) dizer o que pesa naquele projeto e naquele computador. Com o quadro montado na placa de
// vídeo, desenhar é só anotar o pedido: o tempo de verdade aparece quando alguém lê o quadro. Por isso a amostra pede
// uma leitura mínima depois de cada coisa (`flush`), o que não se pode fazer em todo quadro sem deixar a exportação
// mais lenta.

/** Um quadro de amostra a cada tantos (uns 4% dos quadros). */
export const PROBE_EVERY = 24;
/** O primeiro quadro de amostra (não o 0: o primeiro quadro paga a abertura de tudo). */
export const PROBE_FIRST = 7;

/** Esperas pela placa num quadro de amostra, no máximo. */
export const MAX_WAITS = 64;

export const isProbeFrame = (f: number): boolean => f % PROBE_EVERY === PROBE_FIRST;

export class ExportProbe {
  private kinds = new Map<string, { ms: number; items: number; draws: number }>();
  private frames = 0;
  private last = 0;

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Começa um quadro de amostra. Devolve o gancho `probe` do desenho; `flush` espera o que foi pedido ficar pronto. */
  frame(flush: () => void): (kind: string, draws?: number) => void {
    this.frames++;
    this.last = this.now();
    let waits = 0;
    return (kind, draws = 1) => {
      // Projeto com centenas de camadas soltas: depois de tantas esperas no quadro, o resto fica sem esperar a placa
      // (o tempo delas cai em quem vier depois), para a amostra não pesar na exportação.
      if (waits++ < MAX_WAITS) flush();
      const n = this.now();
      let k = this.kinds.get(kind);
      if (!k) this.kinds.set(kind, (k = { ms: 0, items: 0, draws: 0 }));
      k.ms += n - this.last;
      k.items++;
      k.draws += draws;
      this.last = n;
    };
  }

  /**
   * Para o registro: por tipo, do mais pesado para o mais leve, o tempo por quadro de amostra (ms), quantas dessas
   * coisas há por quadro e quantos desenhos de camada elas dão. null: nenhum quadro de amostra.
   */
  report(): { quadros: number; porTipo: { tipo: string; ms: number; porQuadro: number; desenhos: number }[] } | null {
    if (!this.frames) return null;
    const r1 = (n: number) => Math.round(n * 10) / 10;
    const porTipo = [...this.kinds.entries()]
      .map(([tipo, k]) => ({ tipo, ms: r1(k.ms / this.frames), porQuadro: r1(k.items / this.frames), desenhos: r1(k.draws / this.frames) }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 16);
    return { quadros: this.frames, porTipo };
  }
}
