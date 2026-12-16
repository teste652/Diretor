// Motor de áudio da prévia. Toca o som pelo mesmo plano e o mesmo mixer da
// exportação (src/core/audio): pedaços de 100 ms mixados aqui, a partir do PCM do
// cache de áudio (lido aos blocos de 1 s pelo protocolo media://), agendados um
// colado no outro no AudioContext a 48 kHz. O relógio da prévia tocando passa a
// ser o do som (o que está saindo na caixa agora); os vídeos acompanham calados.
// Tudo o que se sobrepõe toca junto (o mixer soma). Um som que ainda não tem o PCM
// pronto (um vídeo que acabou de ter o som ligado, por exemplo) toca pelo próprio
// vídeo enquanto isso, e o resto continua no motor: a música não para por causa
// dele. Quando o PCM chega, o motor assume esse som também.

import { type AudioPlan, compileAudioPlan } from '../core/audio/plan';
import { mixInto, type PcmReader } from '../core/audio/mix';
import type { Project } from '../core/model';
import { SAMPLE_RATE } from '../core/time';
import { mediaUrl } from './video';
import { waves } from './waves';
import { breaths } from './breaths';

const BLOCK = SAMPLE_RATE; // 1 s por bloco
const CHUNK = 4800; // 100 ms por pedaço agendado
const LEAD = 0.3; // agenda até 300 ms à frente
const START_DELAY = 0.12; // folga para o primeiro pedaço chegar
const MAX_BLOCKS = 160;

type Block = Int16Array | 'loading' | 'missing';

class Engine {
  private ctx: AudioContext | null = null;
  private monitor: GainNode | null = null;
  private monitorLevel = 0.9;
  /** Arquivo de cada fonte (o som original, ou o da Voz recomendada); `pending`: o processado ainda vem. */
  private files = new Map<string, { file: string | null; pending: boolean; at: number }>();
  private asking = new Set<string>();
  private blocks = new Map<string, Block>();
  private plan: AudioPlan | null = null;
  private planFor: Project | null = null;
  private planVersion = -1;
  /** A fonte de som de cada clipe do plano (para saber se o motor já toca o som daquele vídeo). */
  private sourceByClip = new Map<string, string>();
  /** Tocando: a partir de que instante do AudioContext o motor mistura cada fonte (antes disso, o vídeo toca o som). */
  private live = new Map<string, number>();
  private run: {
    t0: number;
    startCtx: number;
    nextFrame: number;
    nextCtx: number;
    timer: number;
    sources: { node: AudioBufferSourceNode; at: number }[];
  } | null = null;
  /** Pedaços tocados com algum bloco que não tinha chegado (som faltando). */
  underruns = 0;
  chunks = 0;

  constructor() {
    // Um vídeo ficou pronto: o arquivo dele passa a valer.
    waves.subscribe(() => {
      for (const [src, f] of this.files) if (f.file === null) this.files.delete(src);
    });
    // A Voz recomendada de um vídeo ficou pronta: a prévia passa a ler o processado.
    window.diretor?.onAudioFx?.(() => {
      for (const [src, f] of this.files) if (f.pending) this.files.delete(src);
    });
  }

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: 'interactive' });
      this.monitor = this.ctx.createGain();
      this.monitor.gain.value = this.monitorLevel;
      this.monitor.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  /** Volume da prévia (o controle ao lado do medidor; nunca vai para o MP4). */
  setMonitor(v: number): void {
    this.monitorLevel = v;
    if (this.monitor) this.monitor.gain.value = v;
  }

  private planOf(p: Project): AudioPlan {
    // A fala analisada (para a música abaixar) também muda o plano quando chega.
    if (this.planFor !== p || !this.plan || this.planVersion !== breaths.version()) {
      this.planVersion = breaths.version();
      this.plan = compileAudioPlan(p, breaths.speech(p));
      this.planFor = p;
      this.sourceByClip = new Map(this.plan.segments.filter((s) => s.clipId).map((s) => [s.clipId!, s.source]));
    }
    return this.plan;
  }

  /** Pede o arquivo PCM de cada fonte do plano (de novo, de tempos em tempos, enquanto falta ou o processado não chegou). */
  private askFiles(plan: AudioPlan): void {
    const api = window.diretor;
    if (!api?.audioPcmFile) return;
    const now = performance.now();
    for (const s of plan.segments) {
      const cur = this.files.get(s.source);
      if (this.asking.has(s.source)) continue;
      if (cur && cur.file && !cur.pending) continue;
      if (cur && now - cur.at < 1500) continue;
      this.asking.add(s.source);
      // Com velocidade, o som original não serve enquanto o esticado é feito (as amostras não batem): sem arquivo, o
      // motor espera e a prévia toca o som dos próprios vídeos, que o Chromium estica sem mudar o tom.
      const stretched = s.speed !== 1;
      void api
        .audioPcmFile(s.path, s.fx)
        .then((r) => this.files.set(s.source, { file: r?.pending && stretched ? null : (r?.file ?? null), pending: !!r?.pending, at: performance.now() }))
        .catch(() => this.files.set(s.source, { file: null, pending: false, at: performance.now() }))
        .finally(() => this.asking.delete(s.source));
    }
  }

  /** Alguma fonte tocando com o som original enquanto a Voz recomendada é feita? */
  fxPending(p: Project): boolean {
    return this.planOf(p).segments.some((s) => !!s.fx && this.files.get(s.source)?.pending !== false);
  }

  /** Todo o som do projeto está pronto para o motor? */
  ready(p: Project): boolean {
    const plan = this.planOf(p);
    this.askFiles(plan);
    return !!this.context() && plan.segments.every((s) => !!this.files.get(s.source)?.file);
  }

  private blockKey = (file: string, b: number) => `${file}|${b}`;
  private fileOf = (source: string) => this.files.get(source)?.file ?? null;

  private load(file: string, b: number): void {
    const key = this.blockKey(file, b);
    if (this.blocks.has(key)) return;
    this.blocks.set(key, 'loading');
    const a = b * BLOCK * 4;
    void fetch(mediaUrl(file), { headers: { Range: `bytes=${a}-${a + BLOCK * 4 - 1}` } })
      .then(async (r) => {
        if (r.status === 416) return this.blocks.set(key, new Int16Array(0));
        if (!r.ok) throw new Error(String(r.status));
        const buf = await r.arrayBuffer();
        this.blocks.set(key, new Int16Array(buf, 0, Math.floor(buf.byteLength / 2)));
        // Guarda só os mais recentes.
        if (this.blocks.size > MAX_BLOCKS) {
          const first = this.blocks.keys().next().value;
          if (first !== undefined) this.blocks.delete(first);
        }
      })
      .catch(() => this.blocks.set(key, 'missing'));
  }

  /** Blocos que [frame0, frame0 + n) da linha do tempo precisa; pede os que faltam. Devolve se todos chegaram. */
  private need(plan: AudioPlan, frame0: number, n: number): boolean {
    let all = true;
    for (const s of plan.segments) {
      const a = Math.max(frame0, s.tl0 - s.pre);
      const b = Math.min(frame0 + n, s.tl0 + s.n + s.post);
      if (b <= a) continue;
      const s0 = Math.max(0, s.src0 + (a - s.tl0));
      const s1 = s.src0 + (b - s.tl0);
      const file = this.fileOf(s.source);
      if (!file) continue;
      for (let k = Math.floor(s0 / BLOCK); k * BLOCK < s1; k++) {
        const blk = this.blocks.get(this.blockKey(file, k));
        if (blk === undefined) this.load(file, k);
        if (blk === undefined || blk === 'loading') all = false;
      }
    }
    return all;
  }

  private reader: PcmReader = (source, frame, n) => {
    const out = new Int16Array(n * 2);
    const file = this.fileOf(source);
    if (!file) return out;
    for (let i = 0; i < n; ) {
      const f = frame + i;
      if (f < 0) {
        i = Math.min(n, -frame);
        continue;
      }
      const k = Math.floor(f / BLOCK);
      const off = f - k * BLOCK;
      const len = Math.min(n - i, BLOCK - off);
      const blk = this.blocks.get(this.blockKey(file, k));
      if (blk instanceof Int16Array) {
        const src = blk.subarray(off * 2, Math.min(blk.length, (off + len) * 2));
        out.set(src, i * 2);
      }
      i += len;
    }
    return out;
  };

  /** Parado: já busca o som em volta da agulha (o que já está pronto), para o play começar sem falha. */
  warm(p: Project, t: number): void {
    this.ready(p);
    const f = Math.round(t * SAMPLE_RATE);
    this.need(this.planOf(p), f, BLOCK * 2);
  }

  /**
   * Tocando: o motor já mistura o som deste clipe (o vídeo fica calado)? Um clipe que não soa no plano conta como
   * coberto (não há o que o vídeo tocar). false: o PCM dele ainda não chegou, e o próprio vídeo toca o som.
   */
  covers(clipId: string): boolean {
    const src = this.sourceByClip.get(clipId);
    if (src === undefined) return true;
    const at = this.live.get(src);
    return at !== undefined && !!this.ctx && this.ctx.currentTime >= at;
  }

  get running(): boolean {
    return !!this.run;
  }

  /**
   * Começa a tocar de `t` (s). false: sem Web Audio. O que ainda não tem o PCM pronto fica de fora até chegar (o
   * vídeo dele toca o som, ver covers): o resto, como a música, toca normalmente.
   */
  start(p: Project, t: number): boolean {
    this.stop();
    this.ready(p);
    const ctx = this.context();
    if (!ctx) return false;
    void ctx.resume();
    const frame = Math.round(t * SAMPLE_RATE);
    const startCtx = ctx.currentTime + START_DELAY;
    this.run = { t0: frame / SAMPLE_RATE, startCtx, nextFrame: frame, nextCtx: startCtx, timer: 0, sources: [] };
    this.need(this.planOf(p), frame, BLOCK * 2);
    this.run.timer = window.setInterval(() => this.pump(), 25);
    this.pump();
    return true;
  }

  /** O projeto mudou tocando: o que ainda não começou a tocar é refeito com o plano novo. */
  update(p: Project): void {
    if (!this.run || p === this.planFor) return;
    this.planOf(p);
    const ctx = this.ctx!;
    const keepUntil = ctx.currentTime + 0.05;
    const r = this.run;
    const kept = r.sources.filter((s) => s.at <= keepUntil);
    for (const s of r.sources) {
      if (s.at > keepUntil) {
        try {
          s.node.stop();
          s.node.disconnect();
        } catch {
          /* já parou */
        }
      }
    }
    const dropped = r.sources.length - kept.length;
    r.sources = kept;
    // Os pedaços refeitos voltam a marcar quando cada fonte entra.
    for (const [src, at] of this.live) if (at > keepUntil) this.live.delete(src);
    r.nextFrame -= dropped * CHUNK;
    r.nextCtx -= (dropped * CHUNK) / SAMPLE_RATE;
  }

  private pump(): void {
    const r = this.run;
    const ctx = this.ctx;
    if (!r || !ctx || !this.plan || !this.planFor) return;
    // Pelo planOf: a fala analisada que chegar faz a música abaixar já nos próximos pedaços.
    const plan = this.planOf(this.planFor);
    // A Voz recomendada que ficar pronta entra no meio da reprodução.
    this.askFiles(plan);
    // Já tocados saem da lista.
    r.sources = r.sources.filter((s) => s.at + CHUNK / SAMPLE_RATE > ctx.currentTime - 0.1);
    this.need(plan, r.nextFrame, BLOCK * 2);
    while (r.nextCtx < ctx.currentTime + LEAD) {
      const have = this.need(plan, r.nextFrame, CHUNK);
      // Sem o bloco ainda: espera, a não ser que o pedaço precise sair já.
      if (!have && r.nextCtx > ctx.currentTime + 0.04) break;
      if (!have) this.underruns++;
      if (r.nextCtx < ctx.currentTime) {
        // Atrasou (janela travou): pula para o agora, mantendo o relógio do som.
        const skip = Math.ceil(((ctx.currentTime - r.nextCtx) * SAMPLE_RATE) / CHUNK) * CHUNK;
        r.nextFrame += skip;
        r.nextCtx += skip / SAMPLE_RATE;
        this.underruns++;
        continue;
      }
      // Cada fonte que já tem o PCM entra na mistura a partir deste pedaço; antes, o vídeo dela tocava o som.
      for (const s of plan.segments) if (!this.live.has(s.source) && this.fileOf(s.source)) this.live.set(s.source, r.nextCtx);
      const [L, R] = mixInto(plan, r.nextFrame, CHUNK, this.reader);
      const buf = ctx.createBuffer(2, CHUNK, SAMPLE_RATE);
      buf.copyToChannel(L, 0);
      buf.copyToChannel(R, 1);
      const node = ctx.createBufferSource();
      node.buffer = buf;
      node.connect(this.monitor!);
      node.start(r.nextCtx);
      r.sources.push({ node, at: r.nextCtx });
      this.chunks++;
      r.nextFrame += CHUNK;
      r.nextCtx += CHUNK / SAMPLE_RATE;
    }
  }

  /** Tempo da linha do tempo que está saindo na caixa agora (s). null: parado. */
  time(): number | null {
    const r = this.run;
    const ctx = this.ctx;
    if (!r || !ctx) return null;
    let now = ctx.currentTime;
    try {
      const ts = ctx.getOutputTimestamp();
      if (ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.contextTime > 0)
        now = ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
    } catch {
      /* sem a medida da saída: o relógio do contexto */
    }
    return r.t0 + Math.max(0, now - r.startCtx);
  }

  stop(): void {
    const r = this.run;
    this.live.clear();
    if (!r) return;
    clearInterval(r.timer);
    for (const s of r.sources) {
      try {
        s.node.stop();
        s.node.disconnect();
      } catch {
        /* já parou */
      }
    }
    this.run = null;
  }
}

export const audioEngine = new Engine();
