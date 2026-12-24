// Som da exportação pelo motor de áudio: o mesmo plano e o mesmo mixer da prévia
// (src/core/audio), lendo o PCM do cache de áudio, entregues ao ffmpeg em blocos
// de um segundo pela entrada padrão. Serve para medir o volume (−14 LUFS) e para
// gravar o som do vídeo num WAV temporário que a exportação junta à imagem.

import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { type AudioPlan } from '../core/audio/plan';
import { interleave, mixInto, type PcmReader } from '../core/audio/mix';
import { fileOffset } from '../core/audio/variantWindow';

/** Leitor de PCM dos arquivos do cache (caminho da mídia → arquivo .pcm). Fora do arquivo: zero. */
export function fileReader(files: Map<string, string>): { read: PcmReader; close: () => void } {
  const fds = new Map<string, { fd: number; frames: number; offset: number }>();
  const open = (path: string) => {
    let h = fds.get(path);
    if (h) return h;
    const file = files.get(path);
    if (!file) return null;
    const fd = openSync(file, 'r');
    // Som processado só num pedaço: o arquivo começa em `offset` (variantWindow.ts).
    const offset = fileOffset(file);
    h = { fd, frames: offset + Math.floor(fstatSync(fd).size / 4), offset };
    fds.set(path, h);
    return h;
  };
  const read: PcmReader = (path, frame, n) => {
    const out = new Int16Array(n * 2);
    const h = open(path);
    if (!h) return out;
    const a = Math.max(h.offset, frame);
    const b = Math.min(h.frames, frame + n);
    if (b <= a) return out;
    const buf = Buffer.from(out.buffer, (a - frame) * 4, (b - a) * 4);
    readSync(h.fd, buf, 0, buf.length, (a - h.offset) * 4);
    return out;
  };
  return {
    read,
    close: () => {
      for (const h of fds.values()) closeSync(h.fd);
      fds.clear();
    },
  };
}

/**
 * O som mixado num arquivo temporário, em ponto flutuante: com os volumes altos no editor a soma passa de
 * 0 dB, e um arquivo de inteiros (como o FLAC) cortaria os picos antes de o volume ser acertado.
 */
export const mixFileArgs = (out: string): string[] => ['-c:a', 'pcm_f32le', '-y', '-rf64', 'auto', '-f', 'wav', out];

export interface MixRun {
  proc: ChildProcessWithoutNullStreams;
  /** Termina com o código do ffmpeg e o fim do stderr. */
  done: Promise<{ code: number; stderr: string }>;
  cancel: () => void;
}

/**
 * Mistura [frame0, frame0 + frames) e manda ao ffmpeg como f32le 48 kHz estéreo,
 * seguido de `outArgs` (o que fazer com o som). `raw`: sem arredondar os picos da soma, para quando o volume
 * ainda vai ser acertado depois (senão, volumes altos no editor deformam o som à toa). O ffmpeg roda com prioridade normal.
 */
export function mixToFfmpeg(ffmpeg: string, plan: AudioPlan, files: Map<string, string>, frame0: number, frames: number, outArgs: string[], raw = false): MixRun {
  const args = ['-hide_banner', '-nostdin', '-nostats', '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0', ...outArgs];
  const proc = spawn(ffmpeg, args, { windowsHide: true });
  let stderr = '';
  let cancelled = false;
  proc.stderr.on('data', (d) => (stderr = (stderr + d).slice(-20_000)));
  proc.stdin.on('error', () => undefined);
  const exited = new Promise<number>((res) => {
    proc.on('error', () => res(-1));
    proc.on('close', (c) => res(c ?? -1));
  });
  const reader = fileReader(files);
  const BLOCK = 48000;
  const pump = async () => {
    try {
      for (let f = 0; f < frames && !cancelled; f += BLOCK) {
        const n = Math.min(BLOCK, frames - f);
        const [L, R] = mixInto(plan, frame0 + f, n, reader.read, raw);
        const data = interleave(L, R);
        const ok = proc.stdin.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
        if (!ok) {
          await new Promise<void>((res) => {
            const done = () => {
              proc.stdin.off('drain', done);
              proc.stdin.off('close', done);
              res();
            };
            proc.stdin.on('drain', done);
            proc.stdin.on('close', done);
          });
        }
        if (proc.exitCode !== null || proc.stdin.destroyed) break;
      }
    } finally {
      reader.close();
      try {
        proc.stdin.end();
      } catch {
        /* já fechado */
      }
    }
  };
  const done = (async () => {
    try {
      await pump();
    } catch (e) {
      stderr += `\n${e instanceof Error ? e.message : String(e)}`;
      proc.kill();
    }
    const code = await exited;
    return { code: cancelled ? -2 : code, stderr };
  })();
  return {
    proc,
    done,
    cancel: () => {
      cancelled = true;
      proc.stdin.destroy();
      proc.kill();
      setTimeout(() => proc.exitCode === null && proc.kill('SIGKILL'), 2000);
    },
  };
}
