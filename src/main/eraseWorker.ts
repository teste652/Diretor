// O processo à parte do Apagar do vídeo (utilityProcess): refazer um quadro leva um segundo ou mais, e a janela não pode parar.
import { constants as osConstants, setPriority } from 'node:os';
import type { ChildProcess } from 'node:child_process';
import type { Flash } from '../core/erase';
import { type EraseRequest, type FlashRequest, runErase, runFlashes } from './eraseRun';

export type EraseJob = { ffmpeg: string } & ({ erase: EraseRequest } | { flashes: FlashRequest });
export type EraseResult = { data: Uint8Array } | { flashes: Flash[] } | { error: string };

const port = (process as unknown as { parentPort: { on(e: 'message', f: (m: { data: unknown }) => void): void; postMessage(m: unknown): void } }).parentPort;

try {
  setPriority(process.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  /* prioridade normal */
}

let reading: ChildProcess | null = null;
const onProc = (p: ChildProcess) => (reading = p);

port.on('message', ({ data }) => {
  if ((data as { cancel?: true }).cancel) {
    reading?.kill('SIGKILL');
    process.exit(0);
  }
  const job = data as EraseJob;
  let sent = 0;
  const progress = (done: number) => {
    if (Date.now() - sent < 150) return;
    sent = Date.now();
    port.postMessage({ progress: done });
  };
  const work: Promise<EraseResult> =
    'erase' in job
      ? runErase(job.ffmpeg, job.erase, progress, onProc).then((r) => ('error' in r ? r : { data: r }))
      : runFlashes(job.ffmpeg, job.flashes, progress, onProc).then((flashes) => ({ flashes }));
  work.then(
    (result) => port.postMessage({ result }),
    (e: unknown) => port.postMessage({ result: { error: `Não consegui ler o vídeo: ${e instanceof Error ? e.message : String(e)}` } }),
  );
});
