// O processo à parte que acha o 3D de um objeto (utilityProcess): são segundos de conta pesada, e a janela não pode parar.
import { constants as osConstants, setPriority } from 'node:os';
import type { ChildProcess } from 'node:child_process';
import { type SolveRequest, runSolve } from './solveRun';

const port = (process as unknown as { parentPort: { on(e: 'message', f: (m: { data: unknown }) => void): void; postMessage(m: unknown): void } }).parentPort;

try {
  setPriority(process.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  /* prioridade normal */
}

let reading: ChildProcess | null = null;

port.on('message', ({ data }) => {
  if ((data as { cancel?: true }).cancel) {
    reading?.kill('SIGKILL');
    process.exit(0);
  }
  const { ffmpeg, req } = data as { ffmpeg: string; req: SolveRequest };
  let sent = 0;
  runSolve(ffmpeg, req, (done) => {
    if (Date.now() - sent < 150) return;
    sent = Date.now();
    port.postMessage({ progress: done });
  }, (p) => (reading = p)).then(
    (result) => port.postMessage({ result }),
    (e: unknown) => port.postMessage({ result: { error: `Não consegui ler o vídeo: ${e instanceof Error ? e.message : String(e)}` } }),
  );
});
