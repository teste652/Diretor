// Motor de áudio da prévia. Toca o som pelo mesmo plano e o mesmo mixer da
// exportação (src/core/audio): pedaços de 100 ms mixados aqui, a partir do PCM do
// cache de áudio (lido aos blocos de 1 s pelo protocolo media://), agendados um
// colado no outro no AudioContext a 48 kHz. O relógio da prévia tocando passa a
// ser o do som (o que está saindo na caixa agora); os vídeos acompanham calados.
// Se algum vídeo com som ainda não tem o PCM pronto, a prévia toca como antes
// (som dos próprios vídeos) até a próxima vez que der play.

import { type AudioPlan, compileAudioPlan } from '../core/audio/plan';
import { mixInto, type PcmReader } from '../core/audio/mix';
import type { Project } from '../core/model';
import { SAMPLE_RATE } from '../core/time';
import { mediaUrl } from './video';
import { waves } from './waves';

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
  private files = new Map<string, string | null>();
  private asking = new Set<string>();
  private blocks = new Map<string, Block>();
  private plan: AudioPlan | null = null;
  private planFor: Project | null = null;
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
      for (const [p, f] of this.files) if (f === null && waves.status(p)?.state === 'ready') this.files.delete(p);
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
    if (this.planFor !== p || !this.plan) {
      this.plan = compileAudioPlan(p);
      this.planFor = p;
    }
    return this.plan;
  }

  /** Pede (uma vez) o arquivo PCM de cada vídeo do plano. */
  private askFiles(plan: AudioPlan): void {
    const api = window.diretor;
    if (!api?.audioPcmFile) return;
    for (const s of plan.segments) {
      if (this.files.get(s.path) || this.asking.has(s.path)) continue;
      if (this.files.has(s.path) && waves.status(s.path)?.state !== 'ready') continue;
      this.asking.add(s.path);
      void api
        .audioPcmFile(s.path)
        .then((f) => this.files.set(s.path, f))
        .catch(() => this.files.set(s.path, null))
        .finally(() => this.asking.delete(s.path));
    }
  }

  /** Todo o som do projeto está pronto para o motor? */
  ready(p: Project): boolean {
    const plan = this.planOf(p);
    this.askFiles(plan);
    return !!this.context() && plan.segments.every((s) => !!this.files.get(s.path));
  }

  private blockKey = (path: string, b: number) => `${path}|${b}`;

  private load(path: string, b: number): void {
    const file = this.files.get(path);
    const key = this.blockKey(path, b);
    if (!file || this.blocks.has(key)) return;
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
      for (let k = Math.floor(s0 / BLOCK); k * BLOCK < s1; k++) {
        const blk = this.blocks.get(this.blockKey(s.path, k));
        if (blk === undefined) this.load(s.path, k);
        if (blk === undefined || blk === 'loading') all = false;
      }
    }
    return all;
  }

  private reader: PcmReader = (path, frame, n) => {
    const out = new Int16Array(n * 2);
    for (let i = 0; i < n; ) {
      const f = frame + i;
      if (f < 0) {
        i = Math.min(n, -frame);
        continue;
      }
      const k = Math.floor(f / BLOCK);
      const off = f - k * BLOCK;
      const len = Math.min(n - i, BLOCK - off);
      const blk = this.blocks.get(this.blockKey(path, k));
      if (blk instanceof Int16Array) {
        const src = blk.subarray(off * 2, Math.min(blk.length, (off + len) * 2));
        out.set(src, i * 2);
      }
      i += len;
    }
    return out;
  };

  /** Parado: já busca o som em volta da agulha, para o play começar sem falha. */
  warm(p: Project, t: number): void {
    if (!this.ready(p)) return;
    const f = Math.round(t * SAMPLE_RATE);
    this.need(this.planOf(p), f, BLOCK * 2);
  }

  get running(): boolean {
    return !!this.run;
  }

  /** Começa a tocar de `t` (s). false: o motor não pode (som ainda não pronto ou sem Web Audio). */
  start(p: Project, t: number): boolean {
    this.stop();
    if (!this.ready(p)) return false;
    const ctx = this.ctx!;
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
    r.nextFrame -= dropped * CHUNK;
    r.nextCtx -= (dropped * CHUNK) / SAMPLE_RATE;
  }

  private pump(): void {
    const r = this.run;
    const ctx = this.ctx;
    if (!r || !ctx || !this.plan) return;
    const plan = this.plan;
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
