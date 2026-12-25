// Cache de áudio: o som de cada vídeo decodificado uma vez pelo ffmpeg em segundo
// plano (um vídeo de cada vez, prioridade baixa) e guardado na pasta de dados do
// Diretor (audio-cache/): o PCM 48 kHz estéreo que o motor de áudio toca e exporta
// (<chave>.pcm, ~0,7 GB por hora) e a forma de onda, na mesma passada (<chave>.picos).
// O nome vem do caminho, do tamanho e da data do original: se ele mudar, tudo é
// refeito. Entra no teto do cache (cacheSpace.ts): passando dele, saem as cópias usadas há mais tempo.
import { type BrowserWindow, ipcMain } from 'electron';
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { constants as osConstants, setPriority } from 'node:os';
import { join, resolve } from 'node:path';
import { PeakBuilder, pcmDecodeArgs, WAVEFORM_VERSION } from '../core/waveform';
import { fxKey, sourceOf } from '../core/audio/voice';
import { processFx, processFxBuffer } from './audioFx';
import { SOUND_FX_MARK } from '../core/audio/soundFx';
import { closeSync, openSync, readSync } from 'node:fs';
import { splitTempo } from '../core/speed';
import { ANALYSIS_VERSION, type AudioAnalysis, BreathAnalyzer } from '../core/audio/breaths';
import { createReadStream } from 'node:fs';
import type { CacheOwner } from './cacheSpace';
import { knownOriginals } from './knownOriginals';
import { chainSpeed, covers, type FrameRange, sourceSpan, type VariantWindow, WINDOW_BLOCK, windowFileName, windowFor, windowOfFile } from '../core/audio/variantWindow';

export type WaveState = 'queued' | 'working' | 'ready' | 'none' | 'failed';

/** Um som processado (Voz recomendada, efeito, velocidade): o pedaço a fazer e, fazendo, um pedaço maior pedido no meio. */
interface FxJob {
  path: string;
  chain: string;
  state: 'queued' | 'working' | 'ready' | 'failed';
  target: VariantWindow;
  again?: VariantWindow;
  error?: string;
}

const FULL: VariantWindow = { from: 0, to: Infinity };
const isFull = (w: VariantWindow) => w.from === 0 && !Number.isFinite(w.to);
const joinWindows = (a: VariantWindow | undefined, b: VariantWindow): VariantWindow => (a ? { from: Math.min(a.from, b.from), to: Math.max(a.to, b.to) } : b);

export interface WaveStatus {
  path: string;
  state: WaveState;
  /** Segundos já lidos (só em `working`). */
  done?: number;
  error?: string;
}

interface Deps {
  ffmpegPath: () => string | null;
  getWindow: () => BrowserWindow | null;
  dir: () => string;
  /** Um som novo ficou pronto (a limpeza do cache confere o teto). */
  changed?: () => void;
}

export interface AudioCacheApi {
  active: () => number;
  stopAll: () => Promise<void>;
  /** Arquivo PCM pronto de um vídeo, original ou com a cadeia da Voz recomendada (null: ainda não, sem som ou falhou). */
  pcmFile: (path: string, chain?: string | null, range?: FrameRange | null) => string | null;
  /** Espera o som destes vídeos (e o processado, quando há cadeia) ficar pronto, à frente da fila. Devolve os que falharam, com o motivo. */
  waitReady: (items: { path: string; fx: string | null; range?: FrameRange }[], signal?: AbortSignal) => Promise<{ failed: { path: string; error: string }[]; cancelled?: boolean }>;
  /** Marcas e trechos de fala do arquivo (analisados uma vez e guardados). */
  analyze: (path: string) => Promise<import('../core/audio/breaths').AudioAnalysis | { error: string }>;
  /** O que a limpeza do cache precisa saber destes sons. */
  owner: CacheOwner;
}

export function registerAudioCache(deps: Deps): AudioCacheApi {
  const status = new Map<string, WaveStatus>();
  const keys = new Map<string, string>();
  const queue: string[] = [];
  let running: { proc: ChildProcess; done: Promise<unknown> } | null = null;
  let busy = false;
  let stopped = false;

  const waiters = new Set<() => void>();
  const send = (st: WaveStatus) => {
    status.set(st.path, st);
    for (const w of [...waiters]) w();
    const w = deps.getWindow();
    if (w && !w.isDestroyed()) w.webContents.send('audio:event', st);
  };

  const keyOf = (path: string): string | null => {
    try {
      const st = statSync(path);
      if (!st.isFile()) return null;
      return createHash('sha1').update(`${WAVEFORM_VERSION}|${resolve(path)}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex').slice(0, 24);
    } catch {
      return null;
    }
  };
  const fileOf = (key: string) => join(deps.dir(), `${key}.picos`);
  const noneOf = (key: string) => join(deps.dir(), `${key}.semsom`);
  const pcmOf = (key: string) => join(deps.dir(), `${key}.pcm`);
  /** Nome do som processado sem o pedaço: "<chave>-<cadeia>". */
  const fxBase = (key: string, chain: string) => `${key}-${fxKey(chain)}`;
  /** O arquivo do som processado que existe agora (null: nenhum). O pedaço que ele cobre vem no nome (variantWindow.ts). */
  const fxFiles = new Map<string, string>();
  const fxOf = (key: string, chain: string): string | null => {
    const base = fxBase(key, chain);
    const cur = fxFiles.get(base);
    if (cur && existsSync(cur)) return cur;
    fxFiles.delete(base);
    let best: string | null = null;
    try {
      for (const f of readdirSync(deps.dir())) {
        if (!f.startsWith(`${base}.`) || !f.endsWith('.pcm') || f.endsWith('.parte')) continue;
        const w = windowOfFile(f);
        // O que cobre mais (o arquivo inteiro, dos feitos antes, ganha de qualquer pedaço).
        if (!best || w.to - w.from > windowOfFile(best).to - windowOfFile(best).from) best = f;
      }
    } catch {
      /* pasta ainda não existe */
    }
    if (!best) return null;
    const file = join(deps.dir(), best);
    fxFiles.set(base, file);
    return file;
  };
  /** Cobre o que os clipes leem? (sem `range`: precisa do som inteiro). */
  const fxCovers = (file: string, range: FrameRange | null | undefined) => {
    const w = windowOfFile(file);
    return range ? covers(w, range) : w.from === 0 && !Number.isFinite(w.to);
  };
  /** O último som decodificado de cada original, guardado no disco: se o original sumir, a prévia ainda tem o som depois de reiniciar. */
  const known = knownOriginals(deps.dir, (key) => existsSync(pcmOf(key)) || existsSync(noneOf(key)));
  /** Voz recomendada: situação de cada som processado (por fonte "<caminho>#<cadeia>"). */
  const fxStatus = new Map<string, FxJob>();
  const fxQueue: string[] = [];
  const fxNotify = () => {
    for (const w of [...waiters]) w();
    const win = deps.getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('audio:fx', [...fxStatus.entries()].map(([source, s]) => ({ source, path: s.path, state: s.state })));
  };

  /**
   * Pede o som processado (depois do original ficar pronto), só no pedaço `range` (amostras do som processado) com
   * a folga. Sem `range`: o som inteiro. Um arquivo que não cobre o pedaço novo é refeito juntando os dois.
   */
  function ensureFx(path: string, chain: string, range?: FrameRange | null): void {
    const source = sourceOf(path, chain);
    const cur = fxStatus.get(source);
    const key = keys.get(path);
    const want: VariantWindow = range ? windowFor(range) : FULL;
    if (cur && (cur.state === 'queued' || cur.state === 'working')) {
      const target = cur.again ? joinWindows(cur.target, cur.again) : cur.target;
      if (range ? covers(target, range) : isFull(target)) return;
      // Na fila: o pedaço cresce. Fazendo: refaz depois, com o pedaço maior.
      if (cur.state === 'queued') cur.target = joinWindows(cur.target, want);
      else cur.again = joinWindows(cur.again, want);
      return;
    }
    const have = key ? fxOf(key, chain) : null;
    if (key && have && status.get(path)?.state === 'ready' && fxCovers(have, range)) {
      if (cur?.state !== 'ready') fxStatus.set(source, { path, chain, state: 'ready', target: windowOfFile(have) });
      return;
    }
    // Já tem um pedaço: o novo junta os dois (os clipes de antes continuam cobertos).
    const prev = have ? windowOfFile(have) : undefined;
    fxStatus.set(source, { path, chain, state: 'queued', target: joinWindows(prev, want) });
    fxQueue.push(source);
    pump();
  }

  /** A análise da fala e das respirações de cada arquivo (ver analyze). */
  const analyses = new Map<string, Promise<AudioAnalysis | { error: string }>>();
  /** Trocados no disco enquanto eram lidos: feitos de novo. */
  const again = new Set<string>();

  function ensure(paths: string[]): WaveStatus[] {
    const out: WaveStatus[] = [];
    for (const path of paths) {
      if (typeof path !== 'string' || !path) continue;
      const cur = status.get(path);
      const key = keyOf(path);
      if (cur && (cur.state === 'queued' || cur.state === 'working')) {
        // Trocado por outro com o mesmo nome no meio: na fila, vale o de agora; sendo lido, é lido de novo no fim.
        if (key && key !== keys.get(path)) {
          if (cur.state === 'queued') keys.set(path, key);
          else again.add(path);
        }
        out.push(cur);
        continue;
      }
      if (cur && key && keys.get(path) === key && (cur.state !== 'ready' || (existsSync(fileOf(key)) && existsSync(pcmOf(key))))) {
        out.push(cur);
        continue;
      }
      if (!key) {
        // O original sumiu: o som decodificado dele, se ainda estiver no disco (a prévia e os rascunhos continuam com som).
        const last = known.get(path);
        let st: WaveStatus = { path, state: 'failed', error: 'arquivo não encontrado' };
        if (last && existsSync(fileOf(last)) && existsSync(pcmOf(last))) st = { path, state: 'ready' };
        else if (last && existsSync(noneOf(last))) st = { path, state: 'none' };
        if (st.state !== 'failed') keys.set(path, last!);
        status.set(path, st);
        out.push(st);
        continue;
      }
      // As respirações e a fala eram do som de antes.
      if (keys.get(path) !== key) analyses.delete(path);
      keys.set(path, key);
      let st: WaveStatus;
      if (existsSync(fileOf(key)) && existsSync(pcmOf(key))) st = { path, state: 'ready' };
      else if (existsSync(noneOf(key))) st = { path, state: 'none' };
      else {
        st = { path, state: 'queued' };
        queue.push(path);
      }
      if (st.state !== 'queued') known.set(path, key);
      status.set(path, st);
      out.push(st);
    }
    pump();
    return out;
  }

  function pump(): void {
    if (busy || stopped) return;
    const path = queue.shift();
    if (!path) {
      pumpFx();
      return;
    }
    busy = true;
    void make(path).finally(() => {
      busy = false;
      running = null;
      if (again.delete(path) && !stopped) {
        status.delete(path);
        for (const st of ensure([path])) send(st);
      } else pump();
    });
  }

  /** Primeiro som processado da fila cujo original já está pronto (o que falhou ou não tem som sai da fila). */
  function pumpFx(): void {
    for (let i = 0; i < fxQueue.length; i++) {
      const source = fxQueue[i];
      const job = fxStatus.get(source);
      if (!job) {
        fxQueue.splice(i--, 1);
        continue;
      }
      const base = status.get(job.path)?.state;
      if (base === 'queued' || base === 'working') continue;
      fxQueue.splice(i, 1);
      const key = keys.get(job.path);
      if (base !== 'ready' || !key) {
        // Sem som: nada a processar (o mixer não lê este vídeo); falhou: o erro do original vale.
        fxStatus.set(source, { ...job, state: base === 'none' ? 'ready' : 'failed', error: status.get(job.path)?.error });
        fxNotify();
        i = -1;
        continue;
      }
      busy = true;
      const work: FxJob = { ...job, state: 'working', again: undefined };
      fxStatus.set(source, work);
      fxNotify();
      const name = windowFileName(fxBase(key, job.chain), job.target);
      const out = join(deps.dir(), name);
      const part = `${out}.parte`;
      const ff = deps.ffmpegPath();
      void (async () => {
        try {
          if (!ff) throw new Error('sem o ffmpeg');
          await processFx(
            ff,
            pcmOf(key),
            job.chain,
            part,
            (proc) => {
              running = { proc, done: new Promise((r) => proc.on('close', r)) };
              try {
                if (proc.pid) setPriority(proc.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
              } catch {
                /* prioridade normal */
              }
            },
            // Só o pedaço (o som original anda mais rápido que o esticado, com velocidade).
            sourceSpan(job.target, chainSpeed(job.chain)),
          );
          renameSync(part, out);
          // Os pedaços menores feitos antes saem (o novo cobre o que eles cobriam).
          const base = fxBase(key, job.chain);
          try {
            for (const f of readdirSync(deps.dir())) if (f !== name && f.startsWith(`${base}.`) && f.endsWith('.pcm')) rmSync(join(deps.dir(), f), { force: true });
          } catch {
            /* em uso (Windows): a limpeza do cache tira depois */
          }
          fxFiles.set(base, out);
          // Pediram um pedaço maior enquanto fazia: refaz juntando.
          const again = fxStatus.get(source) === work ? work.again : undefined;
          if (again && !covers(job.target, [again.from * WINDOW_BLOCK, Number.isFinite(again.to) ? again.to * WINDOW_BLOCK : Infinity])) {
            fxStatus.set(source, { path: job.path, chain: job.chain, state: 'queued', target: joinWindows(job.target, again) });
            fxQueue.push(source);
          } else fxStatus.set(source, { path: job.path, chain: job.chain, state: 'ready', target: job.target });
        } catch (e) {
          rmSync(part, { force: true });
          const what = job.chain.includes(SOUND_FX_MARK) ? 'Efeito de som' : splitTempo(job.chain).base ? 'Voz recomendada' : 'Som na velocidade do clipe';
          if (!stopped) fxStatus.set(source, { ...job, state: 'failed', error: `${what}: ${e instanceof Error ? e.message : String(e)}` });
        } finally {
          busy = false;
          running = null;
          if (!stopped) {
            fxNotify();
            evict();
            pump();
          }
        }
      })();
      return;
    }
  }

  async function make(path: string): Promise<void> {
    const ff = deps.ffmpegPath();
    const key = keys.get(path);
    if (!ff || !key) {
      send({ path, state: 'failed', error: 'sem o ffmpeg' });
      return;
    }
    try {
      mkdirSync(deps.dir(), { recursive: true });
    } catch (e) {
      send({ path, state: 'failed', error: e instanceof Error ? e.message : String(e) });
      return;
    }
    send({ path, state: 'working', done: 0 });
    // O mesmo som da exportação: 48 kHz, estéreo, começando no lugar certo (áudio que começa depois do vídeo).
    const args = pcmDecodeArgs(path);
    let proc: ChildProcess;
    try {
      proc = spawn(ff, args, { windowsHide: true });
    } catch {
      send({ path, state: 'failed', error: 'não consegui iniciar o ffmpeg' });
      return;
    }
    try {
      if (proc.pid) setPriority(proc.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      /* segue com a prioridade normal */
    }
    const pb = new PeakBuilder();
    let lastSent = 0;
    const pcmPart = `${pcmOf(key)}.parte`;
    const pcm = createWriteStream(pcmPart);
    let pcmError: Error | null = null;
    pcm.on('error', (e) => {
      pcmError = e;
      proc.kill();
    });
    proc.stdout?.pipe(pcm);
    proc.stdout?.on('data', (d: Buffer) => {
      pb.push(d);
      const secs = pb.frames / 48000;
      if (secs - lastSent >= 30) {
        lastSent = secs;
        send({ path, state: 'working', done: Math.round(secs) });
      }
    });
    let err = '';
    proc.stderr?.on('data', (d) => (err = (err + d).slice(-4000)));
    const done = new Promise<number | null>((res) => {
      proc.on('error', () => res(null));
      proc.on('close', (code) => res(code));
    });
    running = { proc, done };
    const code = await done;
    await new Promise<void>((res) => (pcm.closed ? res() : pcm.once('close', () => res())));
    if (stopped || code !== 0 || pcmError) rmSync(pcmPart, { force: true });
    if (stopped) return;
    if (pcmError) {
      send({ path, state: 'failed', error: `não consegui gravar o som no disco (${(pcmError as Error).message})` });
      return;
    }
    if (code !== 0) {
      // Vídeo sem som: o ffmpeg reclama que não há trilha de áudio para "0:a:0".
      if (/matches no streams|does not contain any stream|Stream map '0:a:0'/i.test(err) || pb.frames === 0) {
        try {
          writeFileSync(noneOf(key), '');
          known.set(path, key);
        } catch {
          /* só evita pedir de novo */
        }
        send({ path, state: 'none' });
      } else send({ path, state: 'failed', error: err.trim().split('\n').pop() || 'o ffmpeg não conseguiu ler o som' });
      return;
    }
    const peaks = pb.finish();
    const part = `${fileOf(key)}.parte`;
    try {
      writeFileSync(part, Buffer.from(peaks.buffer, peaks.byteOffset, peaks.byteLength));
      renameSync(pcmPart, pcmOf(key));
      renameSync(part, fileOf(key));
    } catch (e) {
      rmSync(part, { force: true });
      rmSync(pcmPart, { force: true });
      send({ path, state: 'failed', error: e instanceof Error ? e.message : String(e) });
      return;
    }
    known.set(path, key);
    send({ path, state: 'ready' });
    evict();
  }

  /** Uma cópia nova entrou: a limpeza do cache (cacheSpace.ts) confere o teto e o que sobrou. */
  function evict(): void {
    deps.changed?.();
  }

  function pcmFile(path: string, chain?: string | null, range?: FrameRange | null): string | null {
    const key = keys.get(path);
    if (!key || status.get(path)?.state !== 'ready') return null;
    if (chain && fxStatus.get(sourceOf(path, chain))?.state !== 'ready') return null;
    const f = chain ? fxOf(key, chain) : pcmOf(key);
    if (!f || !existsSync(f)) return null;
    // O som processado só vale se cobre o pedaço que os clipes leem.
    if (chain && !fxCovers(f, range)) return null;
    try {
      const now = new Date();
      utimesSync(f, now, now);
    } catch {
      /* só serve para a ordem de limpeza */
    }
    return f;
  }

  function waitReady(items: { path: string; fx: string | null; range?: FrameRange }[], signal?: AbortSignal): ReturnType<AudioCacheApi['waitReady']> {
    const want = [...new Set(items.map((x) => x.path))];
    ensure(want);
    const fx = items.filter((x): x is { path: string; fx: string; range?: FrameRange } => !!x.fx);
    for (const x of fx) ensureFx(x.path, x.fx, x.range);
    // Os processados pedidos agora passam à frente.
    for (const x of [...fx].reverse()) {
      const s = sourceOf(x.path, x.fx);
      const i = fxQueue.indexOf(s);
      if (i > 0) {
        fxQueue.splice(i, 1);
        fxQueue.unshift(s);
      }
    }
    // Os pedidos passam à frente na fila.
    for (const p of [...want].reverse()) {
      const i = queue.indexOf(p);
      if (i > 0) {
        queue.splice(i, 1);
        queue.unshift(p);
      }
    }
    return new Promise((resolve) => {
      const check = () => {
        if (signal?.aborted) {
          waiters.delete(check);
          resolve({ failed: [], cancelled: true });
          return;
        }
        const sts = want.map((p) => status.get(p));
        if (sts.some((st) => !st || st.state === 'queued' || st.state === 'working')) return;
        const fsts = fx.map((x) => fxStatus.get(sourceOf(x.path, x.fx)));
        if (fsts.some((st) => !st || st.state === 'queued' || st.state === 'working')) return;
        waiters.delete(check);
        const failed = sts.filter((st) => st!.state === 'failed').map((st) => ({ path: st!.path, error: st!.error ?? 'falhou' }));
        for (const st of fsts) if (st?.state === 'failed' && !failed.some((f) => f.path === st.path)) failed.push({ path: st.path, error: st.error ?? 'falhou' });
        resolve({ failed });
      };
      waiters.add(check);
      signal?.addEventListener('abort', check, { once: true });
      check();
    });
  }

  ipcMain.handle('audio:ensure', (_e, paths: unknown) => ensure(Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []));
  /** Os picos de um vídeo pronto (null: ainda não, ou sem som). */
  ipcMain.handle('audio:peaks', (_e, path: unknown) => {
    if (typeof path !== 'string') return null;
    const key = keys.get(path);
    if (!key || status.get(path)?.state !== 'ready') return null;
    try {
      const b = readFileSync(fileOf(key));
      return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    } catch {
      return null;
    }
  });

  /** Respirações e pausas de um vídeo (segundos do arquivo), analisadas uma vez e guardadas ao lado do som. */
  function analyze(path: string): Promise<AudioAnalysis | { error: string }> {
    const cur = analyses.get(path);
    if (cur) return cur;
    const job = (async () => {
      const r = await waitReady([{ path, fx: null }]);
      if (r.failed.length) return { error: r.failed[0].error };
      const st = status.get(path)?.state;
      const key = keys.get(path);
      if (st === 'none' || !key) return { marks: [], speech: [] };
      const file = join(deps.dir(), `${key}.marcas-${ANALYSIS_VERSION}.json`);
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as AudioAnalysis;
        if (Array.isArray(saved.marks) && Array.isArray(saved.speech)) return saved;
      } catch {
        /* ainda não analisado */
      }
      const an = new BreathAnalyzer();
      await new Promise<void>((resolve, reject) => {
        const rs = createReadStream(pcmOf(key), { highWaterMark: 192 * 1024 });
        rs.on('data', (d) => {
          rs.pause();
          an.push(d as Buffer);
          // Solta o processo principal entre os pedaços (a prévia continua lendo o som).
          setImmediate(() => rs.resume());
        });
        rs.on('end', () => resolve());
        rs.on('error', reject);
      });
      const result = an.finishAll();
      try {
        writeFileSync(file, JSON.stringify(result));
      } catch {
        /* fica só na memória */
      }
      return result;
    })().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
    analyses.set(path, job);
    void job.then((r) => 'error' in r && analyses.get(path) === job && analyses.delete(path));
    return job;
  }
  ipcMain.handle('audio:analyze', (_e, path: unknown) => (typeof path === 'string' ? analyze(path) : { error: 'caminho inválido' }));

  /**
   * Arquivo que a prévia lê. Com a Voz recomendada ainda sendo feita, devolve o som original
   * com `pending` (a prévia toca assim e pergunta de novo) e põe o processado na fila.
   */
  ipcMain.handle('audio:pcmUrl', (_e, path: unknown, chain: unknown, rawRange: unknown) => {
    if (typeof path !== 'string') return null;
    if (typeof chain !== 'string' || !chain) return { file: pcmFile(path), pending: false };
    // O pedaço que os clipes leem (sem ele, o som inteiro, como antes).
    const range: FrameRange | null =
      Array.isArray(rawRange) && rawRange.length === 2 && rawRange.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0) && rawRange[1] >= rawRange[0] ? [rawRange[0], rawRange[1]] : null;
    ensureFx(path, chain, range);
    const done = pcmFile(path, chain, range);
    if (done) return { file: done, pending: false };
    const st = fxStatus.get(sourceOf(path, chain));
    // Um pedaço feito antes, menor: toca com ele (o efeito continua no que ele cobre) até o maior ficar pronto.
    const key = keys.get(path);
    const partial = key && status.get(path)?.state === 'ready' && st?.state !== 'failed' ? fxOf(key, chain) : null;
    if (partial) return { file: partial, pending: true, partial: true };
    return { file: pcmFile(path), pending: st?.state !== 'failed' };
  });

  /**
   * "Ouvir" um efeito de som: um pedacinho do arquivo (`from` e `dur` em segundos do arquivo, até 8 s) pela cadeia,
   * na hora, sem esperar o arquivo inteiro. Devolve o PCM 48 kHz estéreo, null (sem som) ou o erro.
   */
  ipcMain.handle('audio:fxSample', async (_e, path: unknown, from: unknown, dur: unknown, chain: unknown) => {
    if (typeof path !== 'string' || typeof chain !== 'string' || !chain || typeof from !== 'number' || typeof dur !== 'number' || !(dur > 0)) return { error: 'pedido inválido' };
    const ff = deps.ffmpegPath();
    if (!ff) return { error: 'sem o ffmpeg' };
    const r = await waitReady([{ path, fx: null }]);
    if (r.failed.length) return { error: r.failed[0].error };
    const key = keys.get(path);
    if (status.get(path)?.state === 'none' || !key) return { pcm: null };
    const start = Math.max(0, Math.round(from * 48000)) * 4;
    const len = Math.round(Math.min(8, dur) * 48000) * 4;
    const buf = Buffer.alloc(len);
    let got = 0;
    try {
      const fd = openSync(pcmOf(key), 'r');
      try {
        got = readSync(fd, buf, 0, len, start);
      } finally {
        closeSync(fd);
      }
      if (got < 4) return { pcm: null };
      const out = await processFxBuffer(ff, buf.subarray(0, got - (got % 4)), chain);
      return { pcm: new Uint8Array(out.buffer, out.byteOffset, out.byteLength) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });

  return {
    pcmFile,
    waitReady,
    analyze,
    owner: { keyOf, knownKey: (path) => known.get(path), sessionKeys: () => new Set(keys.values()) },
    active: () => (stopped ? 0 : (busy ? 1 : 0) + queue.length),
    stopAll: async () => {
      stopped = true;
      queue.length = 0;
      const r = running;
      if (!r) return;
      r.proc.kill();
      const timeout = new Promise((res) => setTimeout(res, 2000, 'timeout'));
      if ((await Promise.race([r.done, timeout])) === 'timeout') r.proc.kill('SIGKILL');
    },
  };
}
