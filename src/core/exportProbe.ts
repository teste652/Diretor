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

/** Uma parte do desenho medida à parte: o tempo que o processador ficou nela, quantas vezes e quantos pixels ela fez. */
type Part = { ms: number; n: number; px: number };
type Parts = { parts: Map<string, Part>; seen: Set<string>; now: () => number };

/** A amostra em andamento (só durante o desenho de um quadro de amostra). */
let active: Parts | null = null;

/**
 * Mede uma parte do desenho num quadro de amostra (fora dele, só chama `fn`): o tempo em que o processador ficou
 * preso nela, o que inclui esperar a placa quando a parte lê pixels de volta. `px`: quantos pixels ela fez (para o
 * registro dizer o tamanho médio). As partes podem ficar uma dentro da outra: cada uma conta o seu tempo inteiro.
 */
export function span<T>(name: string, fn: () => T, px = 0): T {
  const a = active;
  if (!a) return fn();
  const t0 = a.now();
  try {
    return fn();
  } finally {
    let part = a.parts.get(name);
    if (!part) a.parts.set(name, (part = { ms: 0, n: 0, px: 0 }));
    part.ms += a.now() - t0;
    part.n++;
    part.px += px;
  }
}

/** Num quadro de amostra: false se esta chave já apareceu no mesmo quadro (trabalho repetido). Fora dele, true. */
export function firstInFrame(key: string): boolean {
  if (!active) return true;
  if (active.seen.has(key)) return false;
  active.seen.add(key);
  return true;
}

export class ExportProbe {
  private kinds = new Map<string, { ms: number; wait: number; items: number; draws: number }>();
  private parts = new Map<string, Part>();
  private frames = 0;
  private last = 0;
  private readMs = 0;
  private reads = 0;
  /** Por segundo do vídeo: os quadros de amostra dele e o tempo de cada tipo neles. */
  private seconds = new Map<number, { frames: number; kinds: Map<string, number> }>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  /**
   * Começa um quadro de amostra. Devolve o gancho `probe` do desenho; `flush` espera o que foi pedido ficar pronto.
   * `t`: o instante do quadro no vídeo, para o registro dizer também o que pesa em cada segundo.
   */
  frame(flush: () => void, t?: number): (kind: string, draws?: number) => void {
    this.frames++;
    this.last = this.now();
    let waits = 0;
    let sec: { frames: number; kinds: Map<string, number> } | undefined;
    if (t !== undefined) {
      const s = Math.floor(t + 1e-9);
      sec = this.seconds.get(s);
      if (!sec) this.seconds.set(s, (sec = { frames: 0, kinds: new Map() }));
      sec.frames++;
    }
    return (kind, draws = 1) => {
      // Projeto com centenas de camadas soltas: depois de tantas esperas no quadro, o resto fica sem esperar a placa
      // (o tempo delas cai em quem vier depois), para a amostra não pesar na exportação.
      const asked = this.now();
      if (waits++ < MAX_WAITS) flush();
      const n = this.now();
      let k = this.kinds.get(kind);
      if (!k) this.kinds.set(kind, (k = { ms: 0, wait: 0, items: 0, draws: 0 }));
      k.ms += n - this.last;
      sec?.kinds.set(kind, (sec.kinds.get(kind) ?? 0) + n - this.last);
      k.wait += n - asked;
      k.items++;
      k.draws += draws;
      this.last = n;
    };
  }

  /**
   * Um quadro de amostra inteiro: `run` desenha com o gancho `probe`, e as partes marcadas com `span` no caminho
   * (pintar máscara, recorte da pessoa, leituras de pixels) são medidas enquanto ele roda.
   */
  sample<T>(flush: () => void, run: (probe: (kind: string, draws?: number) => void) => T, t?: number): T {
    const mark = this.frame(flush, t);
    const before = active;
    active = { parts: this.parts, seen: new Set(), now: this.now };
    try {
      return run(mark);
    } finally {
      active = before;
    }
  }

  /** A leitura do quadro pronto num quadro de amostra (a placa já terminou tudo: é só o custo de trazer o quadro). */
  read(ms: number): void {
    this.readMs += ms;
    this.reads++;
  }

  /**
   * Para o registro, por quadro de amostra. `porTipo`: do mais pesado para o mais leve, o tempo (ms), quanto dele foi
   * esperando a placa terminar (`placa`), quantas dessas coisas há por quadro e quantos desenhos de camada elas dão.
   * `partes`: o tempo do processador em cada parte medida (`vezes` por quadro; `milPx`: tamanho médio de cada vez).
   * `leitura`: trazer o quadro pronto da placa. `porSegundo`: em cada segundo do vídeo, os tipos que mais pesam (ms por
   * quadro de amostra daquele segundo; só os de 2 ms para cima, no máximo 5). `every`: junta os segundos de tantos em
   * tantos (vídeo longo: a linha tem de caber no registro). null: nenhum quadro de amostra.
   */
  report(every = 1): {
    quadros: number;
    porTipo: { tipo: string; ms: number; placa: number; porQuadro: number; desenhos: number }[];
    partes: { nome: string; ms: number; vezes: number; milPx?: number }[];
    leitura?: number;
    porSegundo?: { s: number; tipos: Record<string, number> }[];
  } | null {
    if (!this.frames) return null;
    const r1 = (n: number) => Math.round(n * 10) / 10;
    const porTipo = [...this.kinds.entries()]
      .map(([tipo, k]) => ({ tipo, ms: r1(k.ms / this.frames), placa: r1(k.wait / this.frames), porQuadro: r1(k.items / this.frames), desenhos: r1(k.draws / this.frames) }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 16);
    const partes = [...this.parts.entries()]
      .map(([nome, x]) => ({ nome, ms: r1(x.ms / this.frames), vezes: r1(x.n / this.frames), ...(x.px ? { milPx: Math.round(x.px / x.n / 1000) } : {}) }))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 24);
    const step = Math.max(1, Math.round(every));
    const groups = new Map<number, { frames: number; kinds: Map<string, number> }>();
    for (const [s, x] of this.seconds) {
      const at = Math.floor(s / step) * step;
      let g = groups.get(at);
      if (!g) groups.set(at, (g = { frames: 0, kinds: new Map() }));
      g.frames += x.frames;
      for (const [kind, ms] of x.kinds) g.kinds.set(kind, (g.kinds.get(kind) ?? 0) + ms);
    }
    const porSegundo = [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([s, x]) => ({
        s,
        tipos: Object.fromEntries(
          [...x.kinds.entries()]
            .map(([tipo, ms]) => [tipo, Math.round(ms / x.frames)] as const)
            .filter(([, ms]) => ms >= 2)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5),
        ),
      }));
    return { quadros: this.frames, porTipo, partes, ...(this.reads ? { leitura: r1(this.readMs / this.reads) } : {}), ...(porSegundo.length ? { porSegundo } : {}) };
  }
}
