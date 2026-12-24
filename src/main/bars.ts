// Faixas pretas gravadas no arquivo: lê um quadro em cinza em cada instante pedido e devolve quanto de cada lado é
// preto (a conta é de src/core/bars.ts). Cada quadro lido fica guardado enquanto o app está aberto.
import { spawn } from 'node:child_process';
import { constants as osConstants, setPriority } from 'node:os';
import { ipcMain } from 'electron';
import { type Bars, frameBars } from '../core/bars';

/** Quadros por pedido, e o maior lado lido (4K inteiro não muda a conta). */
const MAX_TIMES = 8;
const MAX_SIDE = 2160;

export function registerBars(deps: { ffmpegPath: () => string | null; keyOf: (path: string) => string | null }): void {
  const done = new Map<string, Promise<Bars | null>>();

  const read = (path: string, w: number, h: number, t: number) =>
    new Promise<Bars | null>((resolve) => {
      const ff = deps.ffmpegPath();
      if (!ff) return resolve(null);
      const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', path, '-map', '0:v:0', '-an', '-sn', '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'];
      const p = spawn(ff, args, { windowsHide: true });
      try {
        if (p.pid) setPriority(p.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        /* prioridade normal */
      }
      const parts: Buffer[] = [];
      p.stdout.on('data', (d: Buffer) => parts.push(d));
      p.stderr.resume();
      p.on('error', () => resolve(null));
      p.on('close', () => {
        const px = Buffer.concat(parts);
        resolve(px.length >= w * h ? frameBars(px, w, h) : null);
      });
    });

  ipcMain.handle('bars:read', async (_e, path: unknown, width: unknown, height: unknown, times: unknown): Promise<(Bars | null)[]> => {
    if (typeof path !== 'string' || typeof width !== 'number' || typeof height !== 'number' || !(width > 0) || !(height > 0) || !Array.isArray(times)) return [];
    const k = Math.min(1, MAX_SIDE / Math.max(width, height));
    const [w, h] = [Math.max(16, Math.round(width * k)), Math.max(16, Math.round(height * k))];
    const key = deps.keyOf(path) ?? path;
    const out: (Bars | null)[] = [];
    // Um de cada vez: não disputa com a prévia.
    for (const t of times.slice(0, MAX_TIMES)) {
      if (typeof t !== 'number' || !(t >= 0)) {
        out.push(null);
        continue;
      }
      const id = `${key}|${t.toFixed(2)}`;
      let r = done.get(id);
      if (!r) done.set(id, (r = read(path, w, h, t)));
      out.push(await r);
    }
    return out;
  });
}
