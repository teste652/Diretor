// Cache de áudio: a forma de onda de cada vídeo, tirada uma vez pelo ffmpeg em
// segundo plano (um vídeo de cada vez, prioridade baixa) e guardada na pasta de
// dados do Diretor (audio-cache/). O nome vem do caminho, do tamanho e da data do
// original: se ele mudar, a forma de onda é refeita.
import { type BrowserWindow, ipcMain } from 'electron';
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { constants as osConstants, setPriority } from 'node:os';
import { join, resolve } from 'node:path';
import { PeakBuilder, WAVEFORM_VERSION } from '../core/waveform';

export type WaveState = 'queued' | 'working' | 'ready' | 'none' | 'failed';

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
}

export function registerAudioCache(deps: Deps): { active: () => number; stopAll: () => Promise<void> } {
  const status = new Map<string, WaveStatus>();
  const keys = new Map<string, string>();
  const queue: string[] = [];
  let running: { proc: ChildProcess; done: Promise<unknown> } | null = null;
  let busy = false;
  let stopped = false;

  const send = (st: WaveStatus) => {
    status.set(st.path, st);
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

  function ensure(paths: string[]): WaveStatus[] {
    const out: WaveStatus[] = [];
    for (const path of paths) {
      if (typeof path !== 'string' || !path) continue;
      const cur = status.get(path);
      const key = keyOf(path);
      if (cur && (cur.state === 'queued' || cur.state === 'working')) {
        out.push(cur);
        continue;
      }
      if (cur && key && keys.get(path) === key && (cur.state !== 'ready' || existsSync(fileOf(key)))) {
        out.push(cur);
        continue;
      }
      if (!key) {
        const st: WaveStatus = { path, state: 'failed', error: 'arquivo não encontrado' };
        status.set(path, st);
        out.push(st);
        continue;
      }
      keys.set(path, key);
      let st: WaveStatus;
      if (existsSync(fileOf(key))) st = { path, state: 'ready' };
      else if (existsSync(noneOf(key))) st = { path, state: 'none' };
      else {
        st = { path, state: 'queued' };
        queue.push(path);
      }
      status.set(path, st);
      out.push(st);
    }
    pump();
    return out;
  }

  function pump(): void {
    if (busy || stopped) return;
    const path = queue.shift();
    if (!path) return;
    busy = true;
    void make(path).finally(() => {
      busy = false;
      running = null;
      pump();
    });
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
    const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', path, '-map', '0:a:0', '-vn', '-af', 'aresample=48000:async=1:first_pts=0', '-ac', '2', '-f', 's16le', 'pipe:1'];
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
    if (stopped) return;
    if (code !== 0) {
      // Vídeo sem som: o ffmpeg reclama que não há trilha de áudio para "0:a:0".
      if (/matches no streams|does not contain any stream|Stream map '0:a:0'/i.test(err) || pb.frames === 0) {
        try {
          writeFileSync(noneOf(key), '');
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
      renameSync(part, fileOf(key));
    } catch (e) {
      rmSync(part, { force: true });
      send({ path, state: 'failed', error: e instanceof Error ? e.message : String(e) });
      return;
    }
    send({ path, state: 'ready' });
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

  return {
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
