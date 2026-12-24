// Batidas no processo principal: o ffmpeg decodifica o som em mono e a conta (src/core/beats.ts) anda junto, aos pedaços,
// sem segurar a janela. O resultado fica guardado enquanto o app está aberto.
import { spawn } from 'node:child_process';
import { ipcMain } from 'electron';
import { BEAT_RATE, BeatFinder, type Beats, VOICE_BAND } from '../core/beats';

/** Mais que isto não é uma música (um filme inteiro levaria muito tempo). */
const MAX_SECONDS = 30 * 60;

export function registerBeats(deps: { ffmpegPath: () => string | null; keyOf: (path: string) => string | null }): void {
  const done = new Map<string, Promise<unknown>>();

  /** Passa o som inteiro pela conta e devolve o que ela achou. */
  const listen = <T>(path: string, finder: BeatFinder, result: () => T) =>
    new Promise<T | { error: string }>((resolve) => {
      const ff = deps.ffmpegPath();
      if (!ff) return resolve({ error: 'O ffmpeg não veio nesta instalação.' });
      const p = spawn(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-t', String(MAX_SECONDS), '-i', path, '-vn', '-ac', '1', '-ar', String(BEAT_RATE), '-f', 'f32le', 'pipe:1'], { windowsHide: true });
      let rest = Buffer.alloc(0);
      let err = '';
      p.stdout.on('data', (d: Buffer) => {
        const all = rest.length ? Buffer.concat([rest, d]) : d;
        const n = all.length - (all.length % 4);
        const x = new Float32Array(n / 4);
        for (let i = 0; i < x.length; i++) x[i] = all.readFloatLE(i * 4);
        finder.push(x);
        rest = Buffer.from(all.subarray(n));
      });
      p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
      p.on('error', (e) => resolve({ error: `Não consegui ler o som: ${e.message}` }));
      p.on('close', (code) => resolve(code === 0 ? result() : { error: `Não consegui ler o som: ${err.trim().split('\n').pop() || code}` }));
    });

  /** Uma vez por arquivo (`kind`: batidas ou palavras) enquanto o app está aberto. */
  const once = <T>(kind: string, path: string, run: () => Promise<T | { error: string }>): Promise<T | { error: string }> => {
    const key = `${kind}|${deps.keyOf(path) ?? path}`;
    let r = done.get(key) as Promise<T | { error: string }> | undefined;
    if (!r) {
      r = run();
      done.set(key, r);
      void r.then((v) => v && typeof v === 'object' && 'error' in v && done.delete(key));
    }
    return r;
  };

  ipcMain.handle('beats:find', async (_e, path: unknown): Promise<Beats | null | { error: string }> => {
    if (typeof path !== 'string') return { error: 'Arquivo inválido.' };
    const finder = new BeatFinder();
    return once('beats', path, () => listen(path, finder, () => finder.finish()));
  });

  ipcMain.handle('beats:words', async (_e, path: unknown): Promise<number[] | { error: string }> => {
    if (typeof path !== 'string') return { error: 'Arquivo inválido.' };
    const finder = new BeatFinder(VOICE_BAND);
    return once('words', path, () => listen(path, finder, () => finder.attacks()));
  });
}
