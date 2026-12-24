// Quadros dos vídeos para a exportação, em sequência, pelo ffmpeg.
//
// Antes, a exportação posicionava o <video> do Chromium em cada quadro (currentTime =
// t). Cada posicionamento faz o Chromium voltar ao quadro-chave anterior e decodificar
// tudo até ali: num vídeo do YouTube em 60 fps eram centenas de milissegundos POR
// QUADRO, só para achar a imagem. Aqui um ffmpeg decodifica o trecho do clipe uma vez,
// do começo ao fim, e entrega cada quadro na ordem (o próximo já vem sendo decodificado
// enquanto o atual é desenhado).
//
// O quadro sai em YUV 4:2:0 (o formato do próprio vídeo, 1,5 byte por pixel), no tamanho
// que o <video> mostra; quem converte para RGB é o Chromium (VideoFrame), do mesmo jeito
// que faz com o <video>. Junto vem o tempo de cada quadro (showinfo), e o quadro de um
// instante é o último que começa até ele: a mesma regra do <video>.
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { ipcMain } from 'electron';
import { SHOWN_SLACK } from '../core/time';
import { FILE_CLOCK, showinfoTimes } from './showinfo';

/** Bytes de um quadro YUV 4:2:0 de `w`×`h` (os dois planos de cor com metade da largura e da altura). */
export function i420Size(w: number, h: number): number {
  return w * h + 2 * Math.ceil(w / 2) * Math.ceil(h / 2);
}

/** Quadros já decodificados à espera (o ffmpeg para quando chega aqui e volta quando um sai). */
const AHEAD = 4;
/** Um quadro que não chega em tanto tempo: o ffmpeg travou; quem pediu volta ao <video>. */
const WAIT_MS = 30_000;

/** Argumentos do ffmpeg: do quadro-chave antes de `from` até o fim do arquivo, no tamanho pedido. */
export function decoderArgs(path: string, from: number, w: number, h: number): string[] {
  return [
    '-hide_banner',
    '-nostats',
    '-loglevel',
    'info',
    // Começa no quadro-chave antes de `from` e não corta nada: os quadros de antes são descartados aqui, pelo tempo.
    '-noaccurate_seek',
    // O tempo de cada quadro no arquivo: o currentTime do <video>.
    ...FILE_CLOCK,
    '-ss',
    Math.max(0, from).toFixed(6),
    '-i',
    path,
    '-map',
    '0:v:0',
    '-an',
    '-sn',
    '-dn',
    '-vf',
    `showinfo=checksum=0,scale=${w}:${h}:flags=bicubic,format=yuv420p`,
    '-fps_mode',
    'passthrough',
    '-f',
    'rawvideo',
    'pipe:1',
  ];
}

/** O quadro de tempo `pts` é o que quem pede já tem (`have`)? */
export const sameFrame = (pts: number, have: unknown): boolean => typeof have === 'number' && Number.isFinite(have) && have === pts;

export interface DecodedFrame {
  data: Buffer;
  pts: number;
}

/** Um ffmpeg decodificando um vídeo para a frente. `frameAt` pede instantes que só crescem. */
export class SequentialDecoder {
  private proc: ChildProcessWithoutNullStreams | null = null;
  /** Resolve quando o processo do ffmpeg saiu de vez. */
  private gone: Promise<void> = Promise.resolve();
  private readonly size: number;
  private frames: Buffer[] = [];
  private times: number[] = [];
  private readonly timeOf = showinfoTimes();
  private part: Buffer;
  private fill = 0;
  private text = '';
  private ended = false;
  private paused = false;
  private waiters: (() => void)[] = [];
  private current: DecodedFrame | null = null;
  /** Por que parou (para o registro): o fim do ffmpeg com erro ou uma linha de tempo estranha. */
  error: string | null = null;
  stderr = '';

  constructor(
    ffmpeg: string,
    readonly path: string,
    readonly from: number,
    readonly width: number,
    readonly height: number,
  ) {
    this.size = i420Size(width, height);
    this.part = Buffer.allocUnsafe(this.size);
    let p: ChildProcessWithoutNullStreams;
    try {
      p = spawn(ffmpeg, decoderArgs(path, from, width, height), { windowsHide: true });
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.ended = true;
      return;
    }
    this.proc = p;
    this.gone = new Promise((done) => {
      p.once('exit', () => done());
      p.once('error', () => done());
    });
    p.stdout.on('data', (chunk: Buffer) => this.onData(chunk));
    p.stderr.on('data', (d: Buffer) => this.onText(d.toString()));
    p.on('error', (e) => {
      this.error ??= e.message;
      this.finish();
    });
    p.on('close', (code) => {
      if (code !== 0 && code !== null && !this.error) this.error = `ffmpeg saiu com código ${code}: ${this.stderr.slice(-300)}`;
      this.finish();
    });
    p.stdin.on('error', () => undefined);
    p.stdin.end();
  }

  private finish(): void {
    this.ended = true;
    this.wake();
  }

  private wake(): void {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  private onData(chunk: Buffer): void {
    let off = 0;
    while (off < chunk.length) {
      const n = Math.min(this.size - this.fill, chunk.length - off);
      chunk.copy(this.part, this.fill, off, off + n);
      this.fill += n;
      off += n;
      if (this.fill === this.size) {
        this.frames.push(this.part);
        this.part = Buffer.allocUnsafe(this.size);
        this.fill = 0;
      }
    }
    if (this.frames.length >= AHEAD && !this.paused && this.proc) {
      this.paused = true;
      this.proc.stdout.pause();
    }
    this.wake();
  }

  private onText(s: string): void {
    this.stderr = (this.stderr + s).slice(-4000);
    this.text += s;
    const lines = this.text.split(/\r?\n/);
    this.text = lines.pop() ?? '';
    for (const line of lines) {
      const t = this.timeOf(line);
      if (t === null) continue;
      if (Number.isNaN(t)) {
        this.error ??= 'quadro sem tempo no vídeo';
        this.close();
        return;
      }
      this.times.push(t);
    }
    this.wake();
  }

  private take(): DecodedFrame {
    const f = { data: this.frames.shift()!, pts: this.times.shift()! };
    if (this.paused && this.frames.length < AHEAD && this.proc) {
      this.paused = false;
      this.proc.stdout.resume();
    }
    return f;
  }

  private wait(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }

  /**
   * O quadro mostrado no instante `t` do arquivo: o último que começa até `t` (antes do primeiro, o primeiro; depois
   * do fim, o último). null: o ffmpeg falhou ou travou (quem pediu volta ao <video>). Os instantes só crescem.
   */
  async frameAt(t: number): Promise<DecodedFrame | null> {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      if (this.error) return null;
      if (this.times.length) {
        // O tempo do próximo quadro já é conhecido (o showinfo fala antes de o quadro sair).
        if (this.times[0] <= t + SHOWN_SLACK || !this.current) {
          if (!this.frames.length) {
            if (this.ended) return this.current;
            if (!(await this.wait(deadline - Date.now()))) return this.timeout();
            continue;
          }
          this.current = this.take();
          continue;
        }
        return this.current;
      }
      if (this.ended) return this.current;
      if (!(await this.wait(deadline - Date.now()))) return this.timeout();
    }
  }

  private timeout(): null {
    this.error ??= 'o ffmpeg parou de entregar quadros';
    this.close();
    return null;
  }

  /** Para o ffmpeg; a promessa resolve quando o processo saiu (no máximo 2 s). */
  close(): Promise<void> {
    const p = this.proc;
    this.proc = null;
    this.frames = [];
    this.times = [];
    if (p && p.exitCode === null) {
      try {
        p.stdout.destroy();
        p.kill();
      } catch {
        /* já saiu */
      }
    }
    this.finish();
    return Promise.race([this.gone, new Promise<void>((done) => setTimeout(done, 2000))]);
  }
}

/** Os leitores abertos pela exportação (cada clipe de vídeo em uso tem o seu). */
export function registerFrameReaders(deps: { ffmpegPath: () => string }) {
  const readers = new Map<number, SequentialDecoder>();
  let seq = 0;

  ipcMain.handle('frames:open', (_e, req: { path: string; from: number; width: number; height: number }) => {
    const w = Math.round(req?.width);
    const h = Math.round(req?.height);
    if (typeof req?.path !== 'string' || !(w > 0 && h > 0 && w <= 8192 && h <= 8192) || !Number.isFinite(req.from)) return { error: 'Pedido inválido.' };
    const id = ++seq;
    readers.set(id, new SequentialDecoder(deps.ffmpegPath(), req.path, req.from, w, h));
    return { id };
  });

  ipcMain.handle('frames:get', async (_e, id: number, t: number, have?: number) => {
    const r = readers.get(id);
    if (!r || !Number.isFinite(t)) return { error: 'Leitor fechado.' };
    const f = await r.frameAt(t);
    if (!f) return { error: r.error ?? 'sem quadro' };
    // O quadro que a janela já tem (um vídeo de 30 fps numa linha de 60, câmera lenta, quadro parado): só o aviso,
    // sem mandar de novo os megabytes do mesmo quadro.
    if (sameFrame(f.pts, have)) return { same: true as const, pts: f.pts };
    return { data: f.data, pts: f.pts };
  });

  ipcMain.handle('frames:close', async (_e, id: number) => {
    const r = readers.get(id);
    readers.delete(id);
    await r?.close();
    return true;
  });

  return {
    /** Janela fechada ou recarregada: nenhum ffmpeg fica rodando. */
    closeAll(): void {
      for (const r of readers.values()) void r.close();
      readers.clear();
    },
  };
}
