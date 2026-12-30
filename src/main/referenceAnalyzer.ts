// Análise do vídeo de referência no processo principal: o ffmpeg do app entrega o vídeo em
// quadros minúsculos (64 px, 8 por segundo) e o som em mono 8 kHz; src/core/referenceAnalysis.ts
// transforma isso numa receita (ritmo, transições, movimento, cor, batida). O resultado fica
// guardado em disco pela chave do arquivo: pedir de novo é na hora. Pedidos repetidos enquanto
// a análise roda esperam a mesma tarefa.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { constants as osConstants, setPriority } from 'node:os';
import { join } from 'node:path';
import { ANALYSIS_FPS, ANALYSIS_SIDE, ANALYSIS_VERSION, AUDIO_RATE, MAX_ANALYSIS_SECONDS, analyzeReference, type ReferenceAnalysis } from '../core/referenceAnalysis';

export interface ReferenceRequest {
  path: string;
  width: number;
  height: number;
  duration: number;
  hasAudio: boolean;
  /** Só a partir daqui (s). `duration` é a do pedaço. */
  from?: number;
  /** Arquivo que vai ser apagado: a receita não fica guardada. */
  once?: boolean;
}

type Deps = { ffmpegPath: () => string | null; dir: () => string };

/** Roda o ffmpeg e devolve tudo o que ele escreveu na saída. */
export function runFfmpeg(ff: string, args: string[], maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], { windowsHide: true });
    try {
      if (proc.pid) setPriority(proc.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      /* prioridade normal */
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let err = '';
    proc.stdout.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= maxBytes) chunks.push(c);
    });
    proc.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    proc.on('error', (e) => reject(e));
    proc.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(err.trim().split('\n').pop() || `ffmpeg saiu com código ${code}`))));
  });
}

export function referenceSize(width: number, height: number): { w: number; h: number } {
  const k = ANALYSIS_SIDE / Math.max(1, width, height);
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { w: even(width * k), h: even(height * k) };
}

export function registerReferenceAnalyzer(deps: Deps) {
  const running = new Map<string, Promise<ReferenceAnalysis | { error: string }>>();

  function keyOf(req: ReferenceRequest): string | null {
    try {
      const st = statSync(req.path);
      return createHash('sha1').update(JSON.stringify([ANALYSIS_VERSION, req.path, st.size, Math.round(st.mtimeMs), ...(req.from ? [req.from, req.duration] : [])])).digest('hex').slice(0, 32);
    } catch {
      return null;
    }
  }

  async function run(ff: string, req: ReferenceRequest, file: string | null): Promise<ReferenceAnalysis | { error: string }> {
    const seconds = Math.min(MAX_ANALYSIS_SECONDS, req.duration > 0 ? req.duration : MAX_ANALYSIS_SECONDS);
    const input = [...(req.from ? ['-ss', req.from.toFixed(3)] : []), '-i', req.path, '-t', seconds.toFixed(3)];
    const { w, h } = referenceSize(req.width, req.height);
    const frameSize = w * h * 3;
    try {
      const [raw, pcm] = await Promise.all([
        runFfmpeg(ff, [...input, '-an', '-sn', '-vf', `fps=${ANALYSIS_FPS},scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], frameSize * ANALYSIS_FPS * (MAX_ANALYSIS_SECONDS + 2)),
        req.hasAudio
          ? runFfmpeg(ff, [...input, '-vn', '-sn', '-ac', '1', '-ar', String(AUDIO_RATE), '-f', 'f32le', 'pipe:1'], 4 * AUDIO_RATE * (MAX_ANALYSIS_SECONDS + 2)).catch(() => null)
          : Promise.resolve(null),
      ]);
      const frames: Uint8Array[] = [];
      for (let o = 0; o + frameSize <= raw.length; o += frameSize) frames.push(new Uint8Array(raw.subarray(o, o + frameSize)));
      if (frames.length < 2) return { error: 'O vídeo é curto demais ou não tem quadros para analisar.' };
      const samples = pcm && pcm.length >= 4 ? new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length - (pcm.length % 4)))) : null;
      const result = analyzeReference({ w, h, fps: ANALYSIS_FPS, frames }, req.duration > 0 ? req.duration : frames.length / ANALYSIS_FPS, samples);
      if (file && !req.once) {
        try {
          mkdirSync(deps.dir(), { recursive: true });
          writeFileSync(`${file}.parte`, JSON.stringify(result));
          renameSync(`${file}.parte`, file);
        } catch {
          /* sem guardar: da próxima vez, refaz */
        }
      }
      return result;
    } catch (e) {
      return { error: `Não consegui analisar o vídeo: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  return {
    analyze(req: ReferenceRequest): Promise<ReferenceAnalysis | { error: string }> {
      const ff = deps.ffmpegPath();
      if (!ff) return Promise.resolve({ error: 'O ffmpeg do Diretor não foi encontrado.' });
      if (typeof req?.path !== 'string' || !(req.width > 0 && req.height > 0)) return Promise.resolve({ error: 'Pedido de análise inválido.' });
      const key = keyOf(req);
      if (!key) return Promise.resolve({ error: 'O arquivo do vídeo não foi encontrado.' });
      const file = join(deps.dir(), `${key}.json`);
      if (existsSync(file)) {
        try {
          const saved = JSON.parse(readFileSync(file, 'utf8')) as ReferenceAnalysis;
          if (saved.version === ANALYSIS_VERSION) return Promise.resolve(saved);
        } catch {
          /* refaz */
        }
      }
      const pending = running.get(key);
      if (pending) return pending;
      const job = run(ff, req, file).finally(() => running.delete(key));
      running.set(key, job);
      return job;
    },
  };
}
