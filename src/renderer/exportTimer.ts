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

  /** Uma linha JSON: os dados da exportação, o total de cada etapa e os segundos mais lentos (ms por quadro). */
  report(meta: Record<string, unknown>): string {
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
    const seconds = [...this.buckets.entries()].sort((a, b) => a[0] - b[0]).map(([s, b]) => ({ s, ...perFrame(b) }));
    const total: Record<string, number> = {};
    for (const p of PHASES) total[p] = Math.round(this.totals[p]);
    return JSON.stringify({ ...meta, fpsLinha: this.fps, quadrosMedidos: frames, msTotal: total, porSegundo: seconds });
  }
}
