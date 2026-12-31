// Achar o 3D de um objeto do vídeo (Prender no 3D do vídeo): o pedido da interface vira um processo à parte
// (solveWorker.ts), com andamento e cancelar. O resultado fica em disco (pasta "tracks", junto dos rastreios, pela chave
// do arquivo, da área e do trecho): pedir de novo o mesmo é na hora, mesmo depois de reabrir o app.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type UtilityProcess, utilityProcess } from 'electron';
import type { SolveRequest, SolveResult } from './solveRun';

export type { SolveRequest, SolveResult } from './solveRun';

/** Muda quando a conta muda: os resultados guardados deixam de valer. */
const SOLVE_VERSION = 1;

export function registerSolver(deps: { ffmpegPath: () => string | null; dir: () => string }) {
  const running = new Map<string, UtilityProcess>();

  function fileOf(req: SolveRequest): string | null {
    try {
      const st = statSync(req.path);
      const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
      const sig = JSON.stringify(['3d', SOLVE_VERSION, req.path, st.size, Math.round(st.mtimeMs), req.kind, r6(req.t0), r6(req.from), r6(req.to), req.area.map((q) => q.map(r6)), ...(req.kind === 'surface' ? [req.model ?? 'turn'] : [])]);
      return join(deps.dir(), `3d-${createHash('sha1').update(sig).digest('hex').slice(0, 32)}.json`);
    } catch {
      return null;
    }
  }

  async function solve(id: string, req: SolveRequest, progress: (done: number) => void): Promise<SolveResult | { error: string } | { cancelled: true }> {
    const ffmpeg = deps.ffmpegPath();
    if (!ffmpeg) return { error: 'O ffmpeg do Diretor não foi encontrado.' };
    const area = Array.isArray(req.area) && req.area.length >= (req.kind === 'surface' && req.model === 'edge' ? 2 : 3) && req.area.length <= 200 && req.area.every((q) => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite));
    if (!(req.width > 0 && req.height > 0) || !(req.to > req.from) || !Number.isFinite(req.t0) || !area || !['object', 'plane', 'surface'].includes(req.kind)) return { error: 'Pedido inválido.' };
    const file = fileOf(req);
    if (!file) return { error: 'O arquivo original deste vídeo não está no disco.' };
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as SolveResult;
      } catch {
        /* refaz */
      }
    }
    return new Promise((resolve) => {
      const c = utilityProcess.fork(join(__dirname, 'solve-worker.cjs'), [], { serviceName: 'Achar o 3D do vídeo', stdio: 'pipe' });
      running.set(id, c);
      let err = '';
      let result: SolveResult | { error: string } | null = null;
      c.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-1000)));
      c.on('message', (msg: { progress?: number; result?: SolveResult | { error: string } }) => {
        if (msg.progress !== undefined) progress(msg.progress);
        if (!msg.result) return;
        result = msg.result;
        c.kill();
      });
      c.on('exit', () => {
        const cancelled = running.get(id) !== c;
        if (!cancelled) running.delete(id);
        if (result && !('error' in result)) {
          try {
            mkdirSync(deps.dir(), { recursive: true });
            writeFileSync(`${file}.parte`, JSON.stringify(result));
            renameSync(`${file}.parte`, file);
          } catch {
            /* sem guardar: da próxima vez, refaz */
          }
        }
        if (cancelled) resolve({ cancelled: true });
        else resolve(result ?? { error: `A conta do 3D parou sozinha${err ? `: ${err.trim().split('\n').pop()}` : ''}.` });
      });
      c.postMessage({ ffmpeg, req });
    });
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

  return {
    solve,
    cancel,
    stopAll(): void {
      for (const id of [...running.keys()]) cancel(id);
    },
  };
}
