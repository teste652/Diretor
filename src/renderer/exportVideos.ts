// Quadros dos vídeos na exportação: em sequência, por um ffmpeg (src/main/frameReader.ts), em vez de posicionar o
// <video> a cada quadro (o Chromium volta ao quadro-chave anterior e decodifica tudo de novo a cada posicionamento:
// centenas de milissegundos por quadro num vídeo do YouTube em 60 fps).
//
// Cada clipe de vídeo confere o primeiro quadro: o do ffmpeg, convertido para RGB pelo próprio Chromium (VideoFrame),
// tem de bater com o que o <video> mostra no mesmo instante (mesma imagem e mesma cor). Se não bate (vídeo HDR, tempo
// do arquivo fora do comum, tamanho ímpar) ou o ffmpeg falha no meio, aquele clipe volta a ser posicionado quadro a
// quadro, como antes: o vídeo exportado nunca muda por causa disso, só fica mais lento.
import type { MediaItem, Project, VideoClip } from '../core/model';
import type { VideoFrame as Frame } from '../core/render';
import { seekExact, type VideoPool } from './video';

/** Diferença média máxima (0–255, por canal) entre o quadro do ffmpeg e o do <video> para usar o ffmpeg. */
const MATCH_LIMIT = 3;
/** Voltar no tempo (raro: um clipe que repete um trecho) recomeça o ffmpeg; mais vezes que isso, posiciona o <video>. */
const MAX_RESTARTS = 3;
/** Pular mais que isso para a frente recomeça o ffmpeg no ponto novo em vez de decodificar tudo até lá. */
const MAX_SKIP = 4;

type Got = { data: Uint8Array; pts: number } | { same: true; pts: number } | { error: string };

/** As cores que o Chromium usa para o vídeo: BT.709 (HD) ou BT.601 (SD), em faixa limitada (o ffmpeg já entrega assim). */
const COLOR_SPACES: VideoColorSpaceInit[] = [
  { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
  { primaries: 'smpte170m', transfer: 'smpte170m', matrix: 'smpte170m', fullRange: false },
];

interface ClipState {
  mode: 'reader' | 'element';
  id: number | null;
  path: string;
  w: number;
  h: number;
  /** Tamanho lógico do quadro (o do original, também quando o arquivo aberto é o proxy). */
  width: number;
  height: number;
  cs?: VideoColorSpaceInit;
  canvas: OffscreenCanvas | null;
  /** O canvas foi criado para a placa de vídeo (true) ou para a memória (false). */
  canvasGpu?: boolean;
  /** Último instante pedido (no arquivo). */
  last: number;
  /** O tempo, no arquivo, do quadro que está no canvas (null: nenhum ainda, ou o canvas mudou). */
  pts: number | null;
  restarts: number;
  /**
   * O quadro seguinte, pedido assim que o deste quadro chegou: ele atravessa do processo principal para cá enquanto
   * este quadro é desenhado, em vez de fazer a exportação esperar parada por ele.
   */
  ahead?: { id: number; src: number; got: Promise<Got> } | null;
  /** O pedido adiantado não bateu com o que o quadro seguinte pediu: este clipe não adianta mais. */
  noAhead?: boolean;
}

/** Um clipe que ainda vai entrar, com o ffmpeg já ligado no primeiro quadro dele. */
interface Opening {
  src: number;
  st: ClipState;
  got: Promise<Uint8Array | null>;
}

export interface VideoStats {
  /** Clipes lidos pelo ffmpeg e clipes posicionados quadro a quadro. */
  reader: number;
  element: number;
  /** Por que algum clipe voltou ao <video> (para o registro). */
  notes: string[];
  /** Quadros que repetiram o anterior e não precisaram vir de novo (30 fps numa linha de 60, câmera lenta). */
  repeated: number;
  /** Quantos clipes o ffmpeg lê em cada tamanho de quadro ("3840x2160": 4): quadro grande demora a decodificar e a subir. */
  sizes: Record<string, number>;
  /**
   * Para onde foi o tempo dos vídeos (ms): `open`, abrir um clipe que entra (posicionar o <video>, ligar o ffmpeg e
   * conferir o primeiro quadro); `wait`, esperar o quadro seguinte do ffmpeg; `draw`, entregar o quadro ao canvas.
   */
  ms: { open: number; wait: number; draw: number };
  /** Quadros que vieram do ffmpeg (fora os repetidos). */
  frames: number;
  /** Quadros pedidos adiantado (enquanto o anterior era desenhado) e clipes abertos antes de entrar. */
  ahead: number;
  preopened: number;
}

export class ExportVideos {
  private clips = new Map<string, ClipState>();
  /** Leitores que estão fechando (o dispose espera os ffmpeg saírem). */
  private closing: Promise<boolean>[] = [];
  readonly stats: VideoStats = { reader: 0, element: 0, notes: [], repeated: 0, sizes: {}, ms: { open: 0, wait: 0, draw: 0 }, frames: 0, ahead: 0, preopened: 0 };
  /** Clipes que ainda vão entrar, já abrindo (ver `preopen`). */
  private opening = new Map<string, Opening>();
  private probe: OffscreenCanvasRenderingContext2D | null = null;
  /** Arquivos já conferidos com o <video>: o tamanho e as cores (os outros pedaços do mesmo arquivo não conferem de novo). */
  private files = new Map<string, { w: number; h: number; width: number; height: number; cs: VideoColorSpaceInit }>();

  constructor(
    private pool: VideoPool,
    private resolve: (m: MediaItem) => string,
    /** false: sempre o <video> (como antes). */
    private enabled = true,
    /**
     * O quadro da exportação é montado na placa de vídeo: o quadro de cada vídeo também fica nela (a placa converte as
     * cores e o quadro entra na imagem sem passar pela memória). false: na memória, como o quadro da exportação.
     */
    private gpu = false,
  ) {}

  /** A exportação mudou de lugar (da placa para o processador): os próximos quadros dos vídeos acompanham. */
  setGpu(gpu: boolean): void {
    this.gpu = gpu;
  }

  /** Para o registro: os tempos em ms inteiros. */
  report(): VideoStats {
    const { open, wait, draw } = this.stats.ms;
    return { ...this.stats, ms: { open: Math.round(open), wait: Math.round(wait), draw: Math.round(draw) } };
  }

  /** O clipe já foi aberto (o primeiro quadro dele já passou por aqui). */
  isOpen(clipId: string): boolean {
    return this.clips.has(clipId);
  }

  /**
   * Deixa pronto o quadro do clipe no instante `src` do arquivo (pelo ffmpeg ou posicionando o <video>). `next`: o
   * instante que o clipe vai pedir no quadro seguinte da exportação (se ele continua aparecendo): já fica pedido.
   */
  async prepare(clip: VideoClip, project: Project, src: number, protect: ReadonlySet<string>, next?: number): Promise<void> {
    let st = this.clips.get(clip.id);
    if (!st) {
      const t0 = performance.now();
      st = (await this.claim(clip, src)) ?? (await this.open(clip, project, src, protect));
      this.stats.ms.open += performance.now() - t0;
      this.clips.set(clip.id, st);
      if (st.mode === 'reader') {
        this.stats.reader++;
        const size = `${st.w}x${st.h}`;
        this.stats.sizes[size] = (this.stats.sizes[size] ?? 0) + 1;
        this.askAhead(st, src, next);
      } else this.stats.element++;
      return;
    }
    if (st.mode === 'reader') {
      if (await this.next(st, src)) {
        this.askAhead(st, src, next);
        return;
      }
      this.fallback(st, clip, 'o ffmpeg parou no meio');
    }
    const el = this.pool.element(clip, project, protect);
    if (el) await seekExact(el, src);
  }

  /**
   * Um clipe que vai entrar daqui a alguns quadros, no instante `src` do arquivo: liga o ffmpeg dele desde já (achar o
   * ponto e decodificar até lá leva de meio a dois segundos, que assim correm enquanto os quadros de antes são feitos).
   * Só para arquivo já conferido com o <video> nesta exportação; os outros abrem na hora, como sempre.
   */
  preopen(clip: VideoClip, project: Project, src: number): void {
    if (!this.enabled || this.clips.has(clip.id) || this.opening.has(clip.id)) return;
    const media = project.media.find((m) => m.id === clip.mediaId);
    const path = media ? this.resolve(media) : '';
    const known = path ? this.files.get(path) : undefined;
    if (!known || !window.diretor?.framesOpen) return;
    const st: ClipState = { mode: 'element', id: null, path, w: known.w, h: known.h, width: known.width, height: known.height, cs: known.cs, canvas: null, last: src, pts: null, restarts: 0 };
    this.opening.set(clip.id, { src, st, got: this.start(st, src).catch(() => null) });
  }

  /** O clipe aberto antes da hora por `preopen`, com o primeiro quadro já desenhado. null: não foi (ou não deu). */
  private async claim(clip: VideoClip, src: number): Promise<ClipState | null> {
    const o = this.opening.get(clip.id);
    if (!o) return null;
    this.opening.delete(clip.id);
    const got = await o.got;
    if (!got || o.src !== src) {
      this.closeReader(o.st);
      return null;
    }
    o.st.mode = 'reader';
    this.draw(o.st, got);
    this.stats.preopened++;
    return o.st;
  }

  /** Pede já o quadro seguinte do clipe (só para a frente e perto: o ffmpeg lê em sequência). */
  private askAhead(st: ClipState, src: number, next: number | undefined): void {
    if (next === undefined || st.noAhead || st.id === null || st.mode !== 'reader') return;
    if (next < src - 1e-6 || next > src + MAX_SKIP) return;
    // O quadro que está no canvas agora é o que o pedido pode responder com "o mesmo".
    const have = st.canvas && st.canvasGpu === this.gpu ? st.pts : null;
    const got: Promise<Got> = window.diretor!.framesGet(st.id, next, have ?? undefined).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
    st.ahead = { id: st.id, src: next, got };
  }

  /** O quadro pronto do clipe, quando ele vem do ffmpeg (null: o do <video>). */
  frame(clip: VideoClip): Frame | null {
    const st = this.clips.get(clip.id);
    if (st?.mode !== 'reader' || !st.canvas) return null;
    return { image: st.canvas, width: st.width, height: st.height };
  }

  /** Fecha o ffmpeg dos clipes que não aparecem mais (a exportação só anda para a frente). */
  release(shown: ReadonlySet<string>): void {
    for (const [id, st] of this.clips) {
      if (shown.has(id)) continue;
      this.closeReader(st);
      this.clips.delete(id);
    }
  }

  /** Fecha todos os leitores e espera os ffmpeg saírem (nenhum fica rodando depois da exportação). */
  async dispose(): Promise<void> {
    for (const st of this.clips.values()) this.closeReader(st);
    this.clips.clear();
    // Os que estavam abrindo antes da hora: espera ligar para poder desligar.
    const opening = [...this.opening.values()];
    this.opening.clear();
    for (const o of opening) {
      await o.got;
      this.closeReader(o.st);
    }
    const closing = this.closing;
    this.closing = [];
    await Promise.allSettled(closing);
  }

  private closeReader(st: ClipState): void {
    const close = st.id !== null ? window.diretor?.framesClose(st.id) : undefined;
    if (close) this.closing.push(close);
    st.id = null;
    st.ahead = null;
  }

  private fallback(st: ClipState, clip: VideoClip, why?: string): void {
    this.closeReader(st);
    if (st.mode === 'reader') {
      st.mode = 'element';
      this.stats.reader--;
      this.stats.element++;
    }
    st.canvas = null;
    st.pts = null;
    if (why) this.stats.notes.push(`${clip.id}: ${why}`);
  }

  /** O próximo quadro pelo ffmpeg (recomeça se o tempo voltou ou pulou longe). false: falhou. */
  private async next(st: ClipState, src: number): Promise<boolean> {
    const api = window.diretor!;
    try {
      // O canvas tem de ser do lugar certo (placa ou memória) para valer como "já tenho este quadro".
      const valid = !!st.canvas && st.canvasGpu === this.gpu;
      const t0 = performance.now();
      let r: Got | null = null;
      const ahead = st.ahead;
      st.ahead = null;
      if (ahead && ahead.id === st.id) {
        const got = await ahead.got;
        if ('error' in got) {
          this.stats.ms.wait += performance.now() - t0;
          return false;
        }
        // Vale se é o instante pedido agora (e, se a resposta foi "o mesmo quadro", se o canvas ainda é o de antes).
        if (ahead.src === src && (!('same' in got) || valid)) {
          r = got;
          this.stats.ahead++;
        } else {
          // O ffmpeg já andou para o instante adiantado: recomeça no instante certo, e este clipe não adianta mais.
          st.noAhead = true;
          st.last = Infinity;
        }
      }
      if (!r) {
        if (src < st.last - 1e-6 || src > st.last + MAX_SKIP) {
          if (++st.restarts > MAX_RESTARTS) return false;
          this.closeReader(st);
          const o = await api.framesOpen(st.path, src, st.w, st.h);
          if ('error' in o) return false;
          st.id = o.id;
        }
        if (st.id === null) return false;
        r = await api.framesGet(st.id, src, valid ? (st.pts ?? undefined) : undefined);
      }
      const t1 = performance.now();
      this.stats.ms.wait += t1 - t0;
      if ('error' in r) return false;
      st.last = src;
      // O mesmo quadro de antes (30 fps numa linha de 60, câmera lenta): já está desenhado.
      if ('same' in r) {
        this.stats.repeated++;
        return true;
      }
      this.draw(st, r.data);
      this.stats.ms.draw += performance.now() - t1;
      this.stats.frames++;
      st.pts = r.pts;
      return true;
    } catch {
      return false;
    }
  }

  private draw(st: ClipState, data: Uint8Array): void {
    if (!st.canvas || st.canvasGpu !== this.gpu) {
      st.canvas = new OffscreenCanvas(st.w, st.h);
      st.canvasGpu = this.gpu;
    }
    // No mesmo lugar do canvas da exportação (a memória ou a placa): sem ida e volta à placa de vídeo a cada quadro.
    const g = st.canvas.getContext('2d', { willReadFrequently: !this.gpu })!;
    const vf = new VideoFrame(data, { format: 'I420', codedWidth: st.w, codedHeight: st.h, timestamp: 0, ...(st.cs ? { colorSpace: st.cs } : {}) });
    try {
      g.drawImage(vf, 0, 0);
    } finally {
      vf.close();
    }
  }

  /**
   * Primeiro quadro do clipe. Na primeira vez de cada arquivo: posiciona o <video>, lê o mesmo quadro pelo ffmpeg e
   * compara (a cor escolhida e o resultado valem para os outros pedaços do mesmo arquivo: um vídeo cortado em 50
   * pedaços confere uma vez só).
   */
  private async open(clip: VideoClip, project: Project, src: number, protect: ReadonlySet<string>): Promise<ClipState> {
    const media = project.media.find((m) => m.id === clip.mediaId);
    const st: ClipState = { mode: 'element', id: null, path: '', w: 0, h: 0, width: 0, height: 0, canvas: null, last: src, pts: null, restarts: 0 };
    const api = window.diretor;
    const usable = this.enabled && !!media && !!api?.framesOpen && typeof VideoFrame !== 'undefined';
    const path = media ? this.resolve(media) : '';
    const known = usable ? this.files.get(path) : undefined;
    if (known) {
      Object.assign(st, { path, w: known.w, h: known.h, width: known.width, height: known.height, cs: known.cs });
      const got = await this.start(st, src);
      if (got) {
        st.mode = 'reader';
        this.draw(st, got);
        return st;
      }
      this.stats.notes.push(`${clip.id}: ${this.lastError}`);
    }
    const el = this.pool.element(clip, project, protect);
    if (el) await seekExact(el, src);
    if (!usable || known || !el || el.error || el.readyState < 2) return st;
    const shown = this.pool.frame(clip);
    st.path = path;
    st.w = el.videoWidth;
    st.h = el.videoHeight;
    st.width = shown?.width ?? st.w;
    st.height = shown?.height ?? st.h;
    if (!(st.w > 0 && st.h > 0) || st.w % 2 || st.h % 2) {
      this.stats.notes.push(`${clip.id}: tamanho ${st.w}x${st.h}`);
      return st;
    }
    const got = await this.start(st, src);
    if (!got) {
      this.stats.notes.push(`${clip.id}: ${this.lastError}`);
      return st;
    }
    const pick = this.match(el, got, st.w, st.h);
    if (!pick) {
      this.closeReader(st);
      this.stats.notes.push(`${clip.id}: quadro diferente do <video>`);
      return st;
    }
    this.files.set(path, { w: st.w, h: st.h, width: st.width, height: st.height, cs: pick });
    st.cs = pick;
    st.mode = 'reader';
    this.draw(st, got);
    return st;
  }

  private lastError = '';

  /** Abre o ffmpeg do clipe em `src` e lê o primeiro quadro. null: não deu (o motivo fica em `lastError`). */
  private async start(st: ClipState, src: number): Promise<Uint8Array | null> {
    const api = window.diretor!;
    try {
      const opened = await api.framesOpen(st.path, src, st.w, st.h);
      if ('error' in opened) {
        this.lastError = opened.error;
        return null;
      }
      st.id = opened.id;
      const got = await api.framesGet(st.id, src);
      if ('error' in got || 'same' in got) {
        this.closeReader(st);
        this.lastError = 'error' in got ? got.error : 'sem quadro';
        return null;
      }
      st.pts = got.pts;
      return got.data;
    } catch (e) {
      this.closeReader(st);
      this.lastError = e instanceof Error ? e.message : String(e);
      return null;
    }
  }

  /** As cores em que o quadro do ffmpeg fica igual ao do <video> (null: nenhuma bate). */
  private match(el: HTMLVideoElement, data: Uint8Array, w: number, h: number): VideoColorSpaceInit | null {
    if (!this.probe || this.probe.canvas.width !== w || this.probe.canvas.height !== h) this.probe = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
    const g = this.probe;
    g.clearRect(0, 0, w, h);
    g.drawImage(el, 0, 0, w, h);
    const a = g.getImageData(0, 0, w, h).data;
    let best: VideoColorSpaceInit | null = null;
    let bestDiff = Infinity;
    for (const cs of COLOR_SPACES) {
      const vf = new VideoFrame(data, { format: 'I420', codedWidth: w, codedHeight: h, timestamp: 0, colorSpace: cs });
      try {
        g.clearRect(0, 0, w, h);
        g.drawImage(vf, 0, 0, w, h);
      } finally {
        vf.close();
      }
      const b = g.getImageData(0, 0, w, h).data;
      const d = meanDiff(a, b);
      if (d < bestDiff) {
        bestDiff = d;
        best = cs;
      }
    }
    return bestDiff <= MATCH_LIMIT ? best : null;
  }
}

/** Diferença média por canal (RGB, 0–255) entre duas imagens do mesmo tamanho, olhando 1 pixel em cada 9. */
export function meanDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 2 < a.length; i += 36) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    n += 3;
  }
  return n ? sum / n : 0;
}
