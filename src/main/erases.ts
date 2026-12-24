// Apagar do vídeo no processo principal: cada área refeita vira um arquivo pequeno na pasta das cópias, com a chave do
// conteúdo do vídeo (a mesma do proxy). Pedir de novo a mesma área é na hora, mesmo depois de reabrir o app.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ipcMain, type UtilityProcess, utilityProcess, type WebContents } from 'electron';
import { ERASE_MAX_SECONDS, ERASE_POINTS_MAX, ERASE_SOFT, ERASE_VERSION, type EraseItem, eraseFrames, eraseKey, type Flash } from '../core/erase';
import type { FrameGrid } from '../core/frameGrid';
import type { EraseJob, EraseResult } from './eraseWorker';
import { filePhase } from './rawFrames';

interface Deps {
  ffmpegPath: () => string | null;
  /** A pasta das cópias (proxies/). */
  dir: () => string;
  keyOf: (path: string) => string | null;
  probe: (path: string) => Promise<{ fps?: number; width: number; height: number } | { error: string } | null>;
  changed: () => void;
}

type Size = FrameGrid & { width: number; height: number };

export function registerErases(deps: Deps) {
  const running = new Map<string, UtilityProcess>();
  const sizes = new Map<string, Size>();

  async function sizeOf(path: string, key: string): Promise<Size | { error: string }> {
    const known = sizes.get(key);
    if (known) return known;
    const p = await deps.probe(path);
    if (!p || 'error' in p || !(p.width > 0) || !(p.height > 0)) return { error: 'Não consegui ler este vídeo.' };
    const fps = p.fps || 30;
    const ffmpeg = deps.ffmpegPath();
    const s = { fps, phase: ffmpeg ? await filePhase(ffmpeg, path, fps) : 0, width: p.width, height: p.height };
    sizes.set(key, s);
    return s;
  }

  function work(id: string, job: EraseJob, sender: WebContents): Promise<EraseResult | { cancelled: true }> {
    return new Promise((resolve) => {
      const c = utilityProcess.fork(join(__dirname, 'erase-worker.cjs'), [], { serviceName: 'Apagar do vídeo', stdio: 'pipe' });
      running.set(id, c);
      let err = '';
      let result: EraseResult | null = null;
      c.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-1000)));
      c.on('message', (msg: { progress?: number; result?: EraseResult }) => {
        if (msg.progress !== undefined && !sender.isDestroyed()) sender.send('erase:progress', { id, done: msg.progress });
        if (!msg.result) return;
        result = msg.result;
        c.kill();
      });
      c.on('exit', () => {
        const cancelled = running.get(id) !== c;
        if (!cancelled) running.delete(id);
        if (cancelled) resolve({ cancelled: true });
        else resolve(result ?? { error: `A conta parou sozinha${err ? `: ${err.trim().split('\n').pop()}` : ''}.` });
      });
      c.postMessage(job);
    });
  }

  /** O pedaço refeito de uma área (o arquivo de src/core/erase.ts), pronto ou feito agora. */
  async function make(sender: WebContents, id: string, path: string, item: EraseItem): Promise<Uint8Array | { error: string } | { cancelled: true }> {
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
    const okArea = Array.isArray(item?.area) && item.area.length >= 2 && item.area.length <= ERASE_POINTS_MAX && item.area.every((q) => Array.isArray(q) && q.length === 2 && q.every((v) => num(v) && v >= 0 && v <= 1));
    if (!okArea || !num(item.from) || !num(item.to) || item.from < 0 || !(item.to > item.from) || item.to - item.from > ERASE_MAX_SECONDS + 0.01) return { error: 'Pedido inválido.' };
    const key = deps.keyOf(path);
    if (!key) return { error: 'O arquivo original deste vídeo não está no disco.' };
    const size = await sizeOf(path, key);
    if ('error' in size) return size;
    const file = join(deps.dir(), `${key}.apagar${ERASE_VERSION}-${createHash('sha1').update(eraseKey(item, size)).digest('hex').slice(0, 24)}.bin`);
    try {
      const data = readFileSync(file);
      const now = new Date();
      // Em uso: a limpeza do teto apaga primeiro os esquecidos.
      utimesSync(file, now, now);
      return data;
    } catch {
      /* ainda não foi feito */
    }
    const ffmpeg = deps.ffmpegPath();
    if (!ffmpeg) return { error: 'O ffmpeg do Diretor não foi encontrado.' };
    const r = await work(id, { ffmpeg, erase: { path, ...size, ...eraseFrames(item, size), area: item.area, soft: ((item.soft ?? ERASE_SOFT) / 1000) * size.height } }, sender);
    if (!('data' in r)) return 'flashes' in r ? { error: 'Pedido inválido.' } : r;
    try {
      mkdirSync(deps.dir(), { recursive: true });
      writeFileSync(`${file}.parte`, r.data);
      renameSync(`${file}.parte`, file);
      deps.changed();
    } catch {
      /* sem guardar: da próxima vez, refaz */
    }
    return r.data;
  }

  /** Os riscos que piscam num trecho do arquivo, já em segundos dele. */
  async function flashes(sender: WebContents, id: string, path: string, from: number, to: number): Promise<(FrameGrid & { flashes: Flash[] }) | { error: string } | { cancelled: true }> {
    const ffmpeg = deps.ffmpegPath();
    if (!ffmpeg) return { error: 'O ffmpeg do Diretor não foi encontrado.' };
    const key = deps.keyOf(path);
    if (!key) return { error: 'O arquivo original deste vídeo não está no disco.' };
    if (!(from >= 0) || !(to > from)) return { error: 'Pedido inválido.' };
    const size = await sizeOf(path, key);
    if ('error' in size) return size;
    const r = await work(id, { ffmpeg, flashes: { path, ...size, from, to } }, sender);
    if ('flashes' in r) return { fps: size.fps, phase: size.phase, flashes: r.flashes };
    return 'data' in r ? { error: 'Pedido inválido.' } : r;
  }

  function cancel(id: string): boolean {
    const c = running.get(id);
    if (!c) return false;
    running.delete(id);
    // O processo mata o ffmpeg dele antes de sair.
    c.postMessage({ cancel: true });
    setTimeout(() => c.kill(), 1000).unref();
    return true;
  }

  ipcMain.handle('erase:make', (e, id: unknown, path: unknown, item: unknown) => make(e.sender, String(id), String(path), item as EraseItem));
  ipcMain.handle('erase:flashes', (e, id: unknown, path: unknown, from: unknown, to: unknown) => flashes(e.sender, String(id), String(path), Number(from), Number(to)));
  ipcMain.handle('erase:cancel', (_e, id: unknown) => cancel(String(id)));

  return {
    stopAll(): void {
      for (const id of [...running.keys()]) cancel(id);
    },
  };
}
