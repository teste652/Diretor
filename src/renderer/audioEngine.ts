// Motor de áudio da prévia. Toca o som pelo mesmo plano e o mesmo mixer da
// exportação (src/core/audio): pedaços de 100 ms mixados aqui, a partir do PCM do
// cache de áudio (lido aos blocos de 1 s pelo protocolo media://), agendados um
// colado no outro no AudioContext a 48 kHz. O relógio da prévia tocando passa a
// ser o do som (o que está saindo na caixa agora); os vídeos acompanham calados.
// Tudo o que se sobrepõe toca junto (o mixer soma). Um som que ainda não tem o PCM
// pronto (um vídeo que acabou de ter o som ligado, por exemplo) toca pelo próprio
// vídeo enquanto isso, e o resto continua no motor: a música não para por causa
// dele. Quando o PCM chega, o motor assume esse som também.
// O som é agendado com 1 s de folga: quem prepara os pedaços é o mesmo processo que
// desenha a prévia, e num quadro pesado (dezenas de camadas 3D) ele chegava a ficar
// mais de 300 ms sem vez, e o som pulava 100 ms ("áudio travando").

import { type AudioPlan, compileAudioPlan } from '../core/audio/plan';
import { isKeySound } from '../core/audio/keySound';
import { mixInto, type PcmReader } from '../core/audio/mix';
import { covers, rangesBySource, windowOfFile } from '../core/audio/variantWindow';
import { onFileChanged } from '../core/fileRev';
import type { Project } from '../core/model';
import { SAMPLE_RATE } from '../core/time';
import { mediaUrl } from './video';
import { waves } from './waves';
import { breaths } from './breaths';

const BLOCK = SAMPLE_RATE; // 1 s por bloco
const CHUNK = 4800; // 100 ms por pedaço agendado
const LEAD = 1; // agenda até 1 s à frente (aguenta a janela presa por quase 1 s sem falhar)
/** Editando tocando: o som que começa até aqui (s) fica como estava; o resto é refeito com a mudança. */
const KEEP = 0.25;
const START_DELAY = 0.12; // folga para o primeiro pedaço chegar
const MAX_BLOCKS = 160;

type Block = Int16Array | 'loading' | 'missing';

class Engine {
  private ctx: AudioContext | null = null;
  private monitor: GainNode | null = null;
  private monitorLevel = 0.9;
  /** Arquivo de cada fonte (o som original, ou o da Voz recomendada); `pending`: o processado ainda vem. */
  private files = new Map<string, { file: string | null; pending: boolean; at: number; next?: string }>();
  private asking = new Set<string>();
  private blocks = new Map<string, Block>();
  private plan: AudioPlan | null = null;
  private planFor: Project | null = null;
  private planVersion = -1;
  /** O som do plano em texto (para saber se uma mudança no projeto mexe no som). */
  private planKey = '';
  /** A fonte de som de cada clipe do plano (para saber se o motor já toca o som daquele vídeo). */
  /** As fontes de cada clipe (um clipe com efeito de som num trecho, ou debaixo de um bloco de efeito, tem mais de uma). */
  private sourcesByClip = new Map<string, string[]>();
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
    // O arquivo foi trocado por outro com o mesmo nome: o som decodificado era do antigo (o puro e os processados).
    onFileChanged((path) => {
      for (const src of this.files.keys()) if (src === path || src.startsWith(`${path}#`)) this.files.delete(src);
    });
    // A Voz recomendada de um vídeo ficou pronta: pergunta de novo já, e até o processado chegar continua tocando o
    // original (apagar a entrada deixava a voz muda nos pedaços agendados até a resposta).
    window.diretor?.onAudioFx?.(() => {
      for (const f of this.files.values()) if (f.pending) f.at = -Infinity;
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
      this.planKey = JSON.stringify(this.plan.segments);
      this.planFor = p;
      const by = new Map<string, string[]>();
      for (const s of this.plan.segments) {
        if (!s.clipId) continue;
        const list = by.get(s.clipId);
        if (!list) by.set(s.clipId, [s.source]);
        else if (!list.includes(s.source)) list.push(s.source);
      }
      this.sourcesByClip = by;
    }
    return this.plan;
  }

  /** Pede o arquivo PCM de cada fonte do plano (de novo, de tempos em tempos, enquanto falta ou o processado não chegou). */
  private askFiles(plan: AudioPlan): void {
    const api = window.diretor;
    if (!api?.audioPcmFile) return;
    const now = performance.now();
    // O som processado é feito só no pedaço que os clipes leem: um clipe esticado pede o pedaço maior.
    const ranges = rangesBySource(plan.segments);
    for (const s of plan.segments) {
      // O som das teclas é feito na hora: não tem arquivo.
      if (isKeySound(s.source)) continue;
      const cur = this.files.get(s.source);
      if (this.asking.has(s.source)) continue;
      const range = ranges.get(s.source) ?? null;
      const covered = !range || !cur?.file || covers(windowOfFile(cur.file), range);
      if (cur && cur.file && !cur.pending && covered) continue;
      if (cur && now - cur.at < 1500) continue;
      this.asking.add(s.source);
      // Com velocidade, o som original não serve enquanto o esticado é feito (as amostras não batem): sem arquivo, o
      // motor espera e a prévia toca o som dos próprios vídeos, que o Chromium estica sem mudar o tom.
      const stretched = s.speed !== 1;
      void api
        .audioPcmFile(s.path, s.fx, range)
        .then((r) => {
          // Um pedaço processado de antes (`partial`) serve enquanto o maior é feito, mesmo com velocidade.
          const file = r?.pending && stretched && !r?.partial ? null : (r?.file ?? null);
          const was = this.files.get(s.source);
          // Tocando, o arquivo novo (o processado) só entra quando os blocos dele chegam (ver promote): sem buraco.
          if (this.run && was?.file && file && file !== was.file) this.files.set(s.source, { file: was.file, next: file, pending: !!r?.pending, at: performance.now() });
          else this.files.set(s.source, { file, pending: !!r?.pending, at: performance.now() });
        })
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
    return !!this.context() && plan.segments.every((s) => isKeySound(s.source) || !!this.files.get(s.source)?.file);
  }

  private blockKey = (file: string, b: number) => `${file}|${b}`;
  private fileOf = (source: string) => this.files.get(source)?.file ?? null;

  private load(file: string, b: number): void {
    const key = this.blockKey(file, b);
    if (this.blocks.has(key)) return;
    this.blocks.set(key, 'loading');
    // Som processado só num pedaço: o arquivo começa no bloco `first` (antes dele, silêncio).
    const first = windowOfFile(file).from;
    if (b < first) {
      this.blocks.set(key, new Int16Array(0));
      return;
    }
    const a = (b - first) * BLOCK * 4;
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
  private need(plan: AudioPlan, frame0: number, n: number, only?: { source: string; file: string }): boolean {
    let all = true;
    for (const s of plan.segments) {
      if (only && s.source !== only.source) continue;
      const a = Math.max(frame0, s.tl0 - s.pre);
      const b = Math.min(frame0 + n, s.tl0 + s.n + s.post);
      if (b <= a) continue;
      const s0 = Math.max(0, s.src0 + (a - s.tl0));
      const s1 = s.src0 + (b - s.tl0);
      const file = only ? only.file : this.fileOf(s.source);
      if (!file) continue;
      for (let k = Math.floor(s0 / BLOCK); k * BLOCK < s1; k++) {
        const blk = this.blocks.get(this.blockKey(file, k));
        if (blk === undefined) this.load(file, k);
        if (blk === undefined || blk === 'loading') all = false;
      }
    }
    return all;
  }

  /** O arquivo novo de uma fonte (o processado) passa a valer quando os blocos que vão tocar já chegaram. */
  private promote(plan: AudioPlan, frame0: number): void {
    for (const [source, f] of this.files) {
      if (!f.next) continue;
      if (!this.run || this.need(plan, frame0, BLOCK * 2, { source, file: f.next })) {
        f.file = f.next;
        f.next = undefined;
      }
    }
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
    const plan = this.planOf(p);
    this.promote(plan, f);
    this.need(plan, f, BLOCK * 2);
  }

  /**
   * Tocando: o motor já mistura o som deste clipe (o vídeo fica calado)? Um clipe que não soa no plano conta como
   * coberto (não há o que o vídeo tocar). false: o PCM dele ainda não chegou, e o próprio vídeo toca o som.
   */
  covers(clipId: string): boolean {
    const list = this.sourcesByClip.get(clipId);
    if (list === undefined) return true;
    const now = this.ctx?.currentTime;
    if (now === undefined) return false;
    return list.every((src) => {
      const at = this.live.get(src);
      return at !== undefined && now >= at;
    });
  }

  /**
   * O motor só toca um clipe quando todas as fontes dele chegaram: até lá o vídeo toca o som inteiro (senão o trecho
   * pronto saía duas vezes, pelo motor e pelo vídeo).
   */
  private playable(s: AudioPlan['segments'][number]): boolean {
    if (isKeySound(s.source)) return true;
    if (!this.fileOf(s.source)) return false;
    const list = s.clipId ? this.sourcesByClip.get(s.clipId) : undefined;
    return !list || list.every((src) => !!this.fileOf(src));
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
    const plan = this.planOf(p);
    this.promote(plan, frame);
    // O que já tem o PCM é do motor desde o play: o vídeo não toca o começo do som antes dele (o som repetia).
    for (const s of plan.segments) if (this.playable(s)) this.live.set(s.source, -Infinity);
    this.need(plan, frame, BLOCK * 2);
    this.run.timer = window.setInterval(() => this.pump(), 25);
    this.pump();
    return true;
  }

  /**
   * O projeto mudou tocando: o som agendado a partir de KEEP é refeito com o plano novo. Uma mudança que não mexe no
   * som (um título, uma cor, uma camada 3D) não refaz nada.
   */
  update(p: Project): void {
    if (!this.run || p === this.planFor) return;
    const before = this.planKey;
    this.planOf(p);
    if (this.planKey === before) return;
    const ctx = this.ctx!;
    // Com folga: o quadro logo depois de uma edição costuma demorar (a tela inteira se refaz), e 50 ms faziam o som pular.
    const keepUntil = ctx.currentTime + KEEP;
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
    this.promote(plan, r.nextFrame);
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
      let all = true;
      for (const s of plan.segments) {
        if (!this.playable(s)) all = false;
        else if (!this.live.has(s.source)) this.live.set(s.source, r.nextCtx);
      }
      const [L, R] = mixInto(all ? plan : { ...plan, segments: plan.segments.filter((s) => this.playable(s)) }, r.nextFrame, CHUNK, this.reader);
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
