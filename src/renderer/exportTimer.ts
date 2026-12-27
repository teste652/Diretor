// Tempo de cada etapa da exportação, por segundo da linha do tempo, para o registro (exportacao.log). Serve para
// entender, na máquina da pessoa, o que deixa uma exportação lenta: os vídeos, o desenho do quadro (e o 3D dentro
// dele), a leitura do quadro pronto ou a espera pelo codificador.

export type ExportPhase = 'video' | 'render' | 'scene3d' | 'read' | 'encode';

const PHASES: ExportPhase[] = ['video', 'render', 'scene3d', 'read', 'encode'];

interface Bucket {
  frames: number;
  wall: number;
  ms: Record<ExportPhase, number>;
}

const zero = (): Record<ExportPhase, number> => ({ video: 0, render: 0, scene3d: 0, read: 0, encode: 0 });
const r1 = (n: number) => Math.round(n * 10) / 10;

export class ExportTimer {
  private buckets = new Map<number, Bucket>();
  private current: Bucket | null = null;
  private started = 0;
  private readonly totals = zero();

  constructor(
    private readonly fps: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Começa o quadro do instante `t` (s) da linha do tempo. */
  frame(t: number): void {
    const n = this.now();
    if (this.current) this.current.wall += n - this.started;
    const s = Math.floor(t + 1e-9);
    let b = this.buckets.get(s);
    if (!b) this.buckets.set(s, (b = { frames: 0, wall: 0, ms: zero() }));
    b.frames++;
    this.current = b;
    this.started = n;
  }

  /** Quanto já foi gasto numa etapa, em ms. */
  total(phase: ExportPhase): number {
    return this.totals[phase];
  }

  private add(phase: ExportPhase, ms: number): void {
    this.totals[phase] += ms;
    if (this.current) this.current.ms[phase] += ms;
  }

  time<T>(phase: ExportPhase, fn: () => T): T {
    const s = this.now();
    try {
      return fn();
    } finally {
      this.add(phase, this.now() - s);
    }
  }

  async timeAsync<T>(phase: ExportPhase, fn: () => Promise<T>): Promise<T> {
    const s = this.now();
    try {
      return await fn();
    } finally {
      this.add(phase, this.now() - s);
    }
  }

  /**
   * Uma linha JSON: os dados da exportação, o total de cada etapa e os tempos por segundo do vídeo (ms por quadro).
   * `every`: junta os segundos de tantos em tantos (vídeo longo: a linha tem de caber no registro). O total das etapas
   * vai antes das listas compridas: se a linha for cortada mesmo assim, ele não se perde.
   */
  report(meta: Record<string, unknown>, every = 1): string {
    if (this.current) {
      this.current.wall += this.now() - this.started;
      this.current = null;
    }
    const frames = [...this.buckets.values()].reduce((a, b) => a + b.frames, 0);
    const perFrame = (b: Bucket) => {
      const o: Record<string, number> = { quadro: r1(b.wall / b.frames) };
      for (const p of PHASES) o[p] = r1(b.ms[p] / b.frames);
      return o;
    };
    const step = Math.max(1, Math.round(every));
    const groups = new Map<number, Bucket>();
    for (const [s, b] of this.buckets) {
      const at = Math.floor(s / step) * step;
      let g = groups.get(at);
      if (!g) groups.set(at, (g = { frames: 0, wall: 0, ms: zero() }));
      g.frames += b.frames;
      g.wall += b.wall;
      for (const p of PHASES) g.ms[p] += b.ms[p];
    }
    const seconds = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([s, b]) => ({ s, ...perFrame(b) }));
    const total: Record<string, number> = {};
    for (const p of PHASES) total[p] = Math.round(this.totals[p]);
    // Primeiro o que é curto (os dados e os totais); as listas (a amostra, os segundos) ficam para o fim.
    const short = Object.fromEntries(Object.entries(meta).filter(([, v]) => v === null || typeof v !== 'object'));
    const long = Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== null && typeof v === 'object'));
    return JSON.stringify({ ...short, fpsLinha: this.fps, quadrosMedidos: frames, msTotal: total, ...(step > 1 ? { cadaSegundos: step } : {}), ...long, porSegundo: seconds });
  }
}
