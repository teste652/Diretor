// Recorte automático da pessoa no processo principal: baixa a IA na primeira vez, faz os blocos que faltam num processo
// à parte (cutoutWorker.ts) e guarda cada um na pasta das cópias, com a chave do conteúdo do vídeo (a mesma do proxy).
//
// A IA é o Robust Video Matting (Shanchuan Lin e colaboradores, 2021), licença GPL-3.0. Ela não vem no Diretor nem no instalador: é baixada
// da página oficial do projeto dela, no computador da pessoa, só quando o recorte é usado (15 MB).
import { app, type BrowserWindow, ipcMain, net, utilityProcess, type UtilityProcess } from 'electron';
import { readdirSync, readFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import type { FrameGrid } from '../core/frameGrid';
import { cutoutFileName, parseCutoutFile, parseCutoutId } from '../core/cutout';
import { lightGain, parseVariant, variantFrame } from '../core/cutoutVariant';
import type { CutoutGroup, CutoutJob } from './cutoutRun';
import type { StillJob } from './cutoutStill';
import { ensureModelFile } from './modelFile';
import { filePhase } from './rawFrames';

export const CUTOUT_MODEL_URL = 'https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx';
const MODEL_CHECK = { bytes: 14_975_696, sha256: '88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828' };

/** O que já existe do recorte de um vídeo. */
export interface CutoutInfo extends FrameGrid {
  /** Blocos prontos (cutoutId). */
  blocks: string[];
}

export type CutoutEvent =
  /** Baixando a IA (bytes). */
  | { path: string; phase: 'download'; got: number; total: number }
  /** Um quadro pronto; `block`: um bloco inteiro ficou pronto. */
  | { path: string; phase: 'frames'; frames: number; block?: string };

interface Deps {
  ffmpegPath: () => string | null;
  getWindow: () => BrowserWindow | null;
  /** A pasta das cópias (proxies/). */
  dir: () => string;
  keyOf: (path: string) => string | null;
  probe: (path: string) => Promise<{ fps?: number; width: number; height: number } | { error: string } | null>;
  changed: () => void;
}

export function registerCutouts(deps: Deps) {
  let child: UtilityProcess | null = null;
  let cancelled = false;
  /** Fotos sendo recortadas (não esperam a fila dos vídeos). */
  const stills = new Set<UtilityProcess>();
  const grids = new Map<string, FrameGrid>();

  const send = (e: CutoutEvent) => {
    const w = deps.getWindow();
    if (w && !w.isDestroyed()) w.webContents.send('cutout:event', e);
  };

  /** O ritmo dos quadros do original (o recorte vale por quadro do arquivo). */
  async function grid(path: string, key: string): Promise<FrameGrid> {
    const known = grids.get(key);
    if (known) return known;
    const p = await deps.probe(path);
    const fps = p && !('error' in p) && p.fps ? p.fps : 30;
    const ffmpeg = deps.ffmpegPath();
    const g = { fps, phase: ffmpeg ? await filePhase(ffmpeg, path, fps) : 0 };
    if (p && !('error' in p)) grids.set(key, g);
    return g;
  }

  async function info(path: string): Promise<CutoutInfo | { error: string }> {
    const key = deps.keyOf(path);
    if (!key) return { error: 'O arquivo original deste vídeo não está no disco.' };
    const blocks: string[] = [];
    const now = new Date();
    try {
      for (const name of readdirSync(deps.dir())) {
        const f = parseCutoutFile(name);
        if (f?.key !== key) continue;
        blocks.push(f.id);
        // Em uso: a limpeza do teto apaga primeiro os esquecidos.
        utimesSync(join(deps.dir(), name), now, now);
      }
    } catch {
      /* pasta ainda não existe */
    }
    return { ...(await grid(path, key)), blocks };
  }

  function read(path: string, block: string): Uint8Array | null {
    const key = deps.keyOf(path);
    if (!key || !parseCutoutId(block)) return null;
    try {
      return readFileSync(join(deps.dir(), cutoutFileName(key, block)));
    } catch {
      return null;
    }
  }

  async function model(path: string): Promise<{ file: string } | { error: string }> {
    // Testes: um modelo de mentira, com as mesmas entradas e saídas.
    if (process.env.DIRETOR_CUTOUT_MODEL) return { file: process.env.DIRETOR_CUTOUT_MODEL };
    const file = join(app.getPath('userData'), 'modelos', 'recorte', 'rvm_mobilenetv3_fp32.onnx');
    const r = await ensureModelFile(file, CUTOUT_MODEL_URL, 'a IA do recorte', (u, init) => net.fetch(u, { redirect: 'follow', ...init }), (got, total) => send({ path, phase: 'download', got, total }), MODEL_CHECK);
    return r.ok ? { file } : { error: r.error };
  }

  /** Faz os blocos pedidos de um vídeo (um pedido por vez; a interface faz a fila). */
  async function run(path: string, blocks: string[]): Promise<{ ok: true } | { error: string } | { cancelled: true }> {
    if (child) return { error: 'Outro recorte já está em andamento.' };
    cancelled = false;
    const ffmpeg = deps.ffmpegPath();
    if (!ffmpeg) return { error: 'O ffmpeg do Diretor não foi encontrado.' };
    const key = deps.keyOf(path);
    if (!key) return { error: 'O arquivo original deste vídeo não está no disco.' };
    const p = await deps.probe(path);
    if (!p || 'error' in p || !(p.width > 0)) return { error: 'Não consegui ler este vídeo.' };
    const m = await model(path);
    if (cancelled) return { cancelled: true };
    if ('error' in m) return m;
    const groups = new Map<string, CutoutGroup>();
    for (const id of blocks) {
      const { block, tag } = parseCutoutId(id)!;
      const v = tag ? parseVariant(tag) : null;
      if (tag && !v) return { error: 'Pedido de recorte inválido.' };
      let g = groups.get(tag);
      if (!g) groups.set(tag, (g = { ...variantFrame(v, p.width, p.height), ...(v ? { gain: lightGain(v.light), fine: v.fine } : {}), blocks: [] }));
      g.blocks.push({ block, id, file: join(deps.dir(), cutoutFileName(key, id)) });
    }
    const job: CutoutJob = { ffmpeg, model: m.file, path, ...(await grid(path, key)), groups: [...groups.values()] };
    const result = await new Promise<{ ok: true } | { error: string } | { cancelled: true }>((resolve) => {
      const c = utilityProcess.fork(join(__dirname, 'cutout-worker.cjs'), [], { serviceName: 'Recorte da pessoa', stdio: 'pipe' });
      child = c;
      let err = '';
      let end: { ok: true } | { error: string } | null = null;
      c.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-1000)));
      c.on('message', (msg: { frames?: number; block?: string; done?: true; error?: string }) => {
        if (msg.done) end = { ok: true };
        else if (msg.error) end = { error: `O recorte parou: ${msg.error}` };
        else send({ path, phase: 'frames', frames: msg.frames ?? 0, ...(msg.block !== undefined ? { block: msg.block } : {}) });
        if (end) c.kill();
      });
      c.on('exit', () => {
        child = null;
        resolve(cancelled ? { cancelled: true } : (end ?? { error: `O motor do recorte fechou sozinho${err ? `: ${err.trim().split('\n').pop()}` : ''}.` }));
      });
      c.postMessage(job);
    });
    deps.changed();
    return result;
  }

  /** Recorta a pessoa de uma foto (thumb): grava um PNG com fundo transparente em `out`, só com a caixa da pessoa. */
  async function still(path: string, out: string): Promise<{ ok: true } | { error: string }> {
    const ffmpeg = deps.ffmpegPath();
    if (!ffmpeg) return { error: 'O ffmpeg do Diretor não foi encontrado.' };
    const m = await model(path);
    if ('error' in m) return m;
    return new Promise((resolve) => {
      const c = utilityProcess.fork(join(__dirname, 'cutout-worker.cjs'), [], { serviceName: 'Recorte da foto', stdio: 'pipe' });
      stills.add(c);
      let end: { ok: true } | { error: string } | null = null;
      c.stderr?.resume();
      c.on('message', (msg: { done?: true; error?: string }) => {
        end = msg.done ? { ok: true } : { error: msg.error ?? 'O recorte parou.' };
        c.kill();
      });
      c.on('exit', () => {
        stills.delete(c);
        resolve(end ?? { error: 'O motor do recorte fechou sozinho.' });
      });
      c.postMessage({ still: true, ffmpeg, model: m.file, path, out } satisfies StillJob);
    });
  }

  function cancel(): void {
    cancelled = true;
    child?.kill();
  }

  ipcMain.handle('cutout:info', (_e, path: unknown) => info(String(path)));
  ipcMain.handle('cutout:read', (_e, path: unknown, block: unknown) => read(String(path), String(block)));
  ipcMain.handle('cutout:run', (_e, path: unknown, blocks: unknown) => (Array.isArray(blocks) && blocks.length && blocks.every((b) => typeof b === 'string' && parseCutoutId(b)) ? run(String(path), blocks as string[]) : { error: 'Pedido de recorte inválido.' }));
  ipcMain.handle('cutout:cancel', () => cancel());

  return {
    still,
    stopAll: () => {
      cancel();
      for (const c of stills) c.kill();
    },
  };
}
