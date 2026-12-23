// Os quadros de um vídeo em pixels crus, um por vez, para as contas (rastreio, borda, recorte da pessoa, conserto).
//
// Cada pedido é "o que está na tela nos instantes start, start + 1/fps, ..." e o quadro sai pelo TEMPO de cada um no
// arquivo (showinfo), nunca pela contagem. Contar quadros a partir de um -ss erra por um quadro quando os tempos do
// arquivo são arredondados (webm e mkv, como os do YouTube, guardam milésimos) ou quando o vídeo tem outro FPS.
//
// Sem Electron: roda também nos processos à parte e nos testes.
import { type ChildProcess, spawn } from 'node:child_process';
import { constants as osConstants, setPriority } from 'node:os';
import { showinfoTime } from './showinfo';

/** Quanto antes do 1º instante a leitura guarda quadros (s): o que está na tela ali pode ter começado antes. */
const LEAD = 0.5;
/** Folga (em quadros pedidos) para o tempo arredondado do arquivo: o quadro que começa até aqui depois já vale. */
const LATE = 0.25;

export interface RawFramesRequest {
  ffmpeg: string;
  path: string;
  /** Primeiro instante (s do arquivo, contado do começo dele) e o passo. */
  start: number;
  fps: number;
  /** Quantos instantes. */
  count: number;
  /** Filtros do ffmpeg (o tamanho e o recorte), sem o fps. */
  vf: string;
  pixFmt: string;
  /** Bytes de um quadro no `pixFmt`. */
  size: number;
}

/**
 * O quadro na tela em cada instante pedido, na ordem (o ffmpeg espera quem lê). Dois instantes no mesmo quadro devolvem
 * a mesma memória: não escreva nela. Acaba antes de `count` se o arquivo acabar.
 */
export async function* rawFrames(r: RawFramesRequest, signal: AbortSignal, onProc: (p: ChildProcess) => void = () => undefined): AsyncGenerator<Uint8Array> {
  const { fps, count, size } = r;
  const start = Math.max(0, r.start);
  if (!(count > 0)) return;
  const first = Math.max(0, start - LEAD);
  const args = ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'info', '-noaccurate_seek', '-ss', first.toFixed(6), '-copyts', '-start_at_zero', '-i', r.path];
  args.push('-map', '0:v:0', '-an', '-sn', '-dn', '-vf', `select=gte(t\\,${first.toFixed(6)}),showinfo=checksum=0,${r.vf}`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', r.pixFmt, 'pipe:1');
  const proc = spawn(r.ffmpeg, args, { windowsHide: true });
  onProc(proc);
  try {
    if (proc.pid) setPriority(proc.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    /* prioridade normal */
  }
  const frames: Uint8Array[] = [];
  const times: number[] = [];
  let parts: Buffer[] = [];
  let got = 0;
  let text = '';
  let tail = '';
  let ended = false;
  let wake: (() => void) | null = null;
  const poke = () => {
    const fn = wake;
    wake = null;
    fn?.();
  };
  proc.stdout.on('data', (chunk: Buffer) => {
    parts.push(chunk);
    got += chunk.length;
    if (got >= size) {
      const all = parts.length > 1 ? Buffer.concat(parts, got) : parts[0];
      let o = 0;
      for (; o + size <= got; o += size) frames.push(new Uint8Array(all.subarray(o, o + size)));
      parts = o < got ? [all.subarray(o)] : [];
      got -= o;
    }
    // Não deixa acumular: espera quem lê.
    if (frames.length > 8) proc.stdout.pause();
    poke();
  });
  proc.stderr.on('data', (d: Buffer) => {
    text += d.toString();
    const lines = text.split(/\r?\n/);
    text = lines.pop() ?? '';
    for (const l of lines) {
      const t = showinfoTime(l);
      if (t !== null) times.push(t);
      else tail = (tail + l + '\n').slice(-2000);
    }
    poke();
  });
  let failed = '';
  proc.on('close', () => {
    ended = true;
    poke();
  });
  proc.on('error', (e) => {
    failed = e.message;
    ended = true;
    poke();
  });
  const stop = () => {
    try {
      proc.kill('SIGKILL');
    } catch {
      /* já saiu */
    }
  };
  signal.addEventListener('abort', stop, { once: true });
  /** O próximo quadro com o tempo dele (null: acabou). */
  const next = async (): Promise<{ data: Uint8Array; t: number } | null> => {
    for (;;) {
      if (signal.aborted) return null;
      if (frames.length && times.length) {
        const data = frames.shift()!;
        const t = times.shift()!;
        if (frames.length < 4 && proc.stdout.isPaused()) proc.stdout.resume();
        // Sem tempo no arquivo (raro): conta a partir do anterior.
        return { data, t };
      }
      if (ended) return null;
      await new Promise<void>((w) => (wake = w));
    }
  };
  try {
    let now = await next();
    let after = now && (await next());
    let gap = 1 / fps;
    for (let k = 0; k < count && now; k++) {
      const at = start + (k + LATE) / fps;
      while (after && !(after.t > at)) {
        if (after.t > now.t) gap = after.t - now.t;
        now = after;
        after = await next();
      }
      if (signal.aborted) return;
      // Depois do último quadro do arquivo não há mais nada na tela.
      if (!after && at >= now.t + Math.max(gap, 1 / fps)) break;
      yield now.data;
    }
    if (!signal.aborted && failed) throw new Error(failed);
    if (!signal.aborted && ended && proc.exitCode) throw new Error(tail.trim().split('\n').pop() || `ffmpeg saiu com ${proc.exitCode}`);
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
