// O processo à parte do recorte da pessoa e do Separar do fundo (utilityProcess): a conta é pesada e, se o motor cair, o Diretor continua.
import { constants as osConstants, setPriority } from 'node:os';
import { type CutoutJob, runCutout } from './cutoutRun';
import { type StillJob, runStill } from './cutoutStill';
import { runSeparate, type SeparateJob } from './separateRun';

const port = (process as unknown as { parentPort: { on(e: 'message', f: (m: { data: unknown }) => void): void; postMessage(m: unknown): void } }).parentPort;

try {
  setPriority(process.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
} catch {
  /* prioridade normal */
}

port.on('message', ({ data }) => {
  const job = data as CutoutJob | StillJob | SeparateJob;
  void (async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ort = require('onnxruntime-node');
      if ('separate' in job) return port.postMessage({ done: true, result: await runSeparate(ort, job) });
      if ('still' in job) await runStill(ort, job);
      else await runCutout(ort, job, new AbortController().signal, (frames, block) => port.postMessage({ frames, block }));
      port.postMessage({ done: true });
    } catch (e) {
      port.postMessage({ error: e instanceof Error ? e.message : String(e) });
    }
  })();
});
