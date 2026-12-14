// Legendar pela fala: o som de um pedaço de mídia em 16 kHz mono (como o motor de voz lê), tirado pelo ffmpeg
// direto do arquivo original. Nada sai do computador: a transcrição roda na própria interface.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { normalizeSpeed, tempoFilter } from '../core/speed';

/** Um pedaço não passa disso (o mesmo teto do trecho que se legenda de uma vez). */
export const SPEECH_MAX_S = 60 * 60;

/**
 * Argumentos do ffmpeg: `duration` s do arquivo a partir de `from`, só o som, mono, 16 kHz, float de 32 bits na saída
 * padrão. Com `speed` ≠ 1 (clipe acelerado ou em câmera lenta), o som sai esticado como toca na linha do tempo, sem
 * mudar o tom (o mesmo atempo da prévia e da exportação), para o motor de voz ouvir a fala como ela soa.
 */
export function speechPcmArgs(path: string, from: number, duration: number, speed = 1): string[] {
  const tempo = tempoFilter(speed);
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-ss',
    from.toFixed(3),
    '-t',
    duration.toFixed(3),
    '-i',
    path,
    '-vn',
    '-sn',
    '-dn',
    ...(tempo ? ['-af', tempo] : []),
    '-ac',
    '1',
    '-ar',
    '16000',
    '-f',
    'f32le',
    'pipe:1',
  ];
}

/** Bytes do ffmpeg → amostras (cópia alinhada: o Buffer pode começar fora de múltiplo de 4). */
export function toFloat32(buf: Buffer): Float32Array {
  const out = new Float32Array(Math.floor(buf.length / 4));
  new Uint8Array(out.buffer).set(buf.subarray(0, out.length * 4));
  return out;
}

export type SpeechPcm = { ok: true; pcm: Float32Array } | { ok: false; error: string };

export function extractSpeechPcm(ffmpeg: string, missing: string, path: unknown, from: unknown, duration: unknown, speed?: unknown): Promise<SpeechPcm> {
  if (typeof path !== 'string' || !path || !existsSync(path)) return Promise.resolve({ ok: false, error: `Não achei o arquivo ${String(path)}.` });
  const a = Number(from);
  const d = Number(duration);
  if (!Number.isFinite(a) || !Number.isFinite(d) || a < 0 || d <= 0 || d > SPEECH_MAX_S) return Promise.resolve({ ok: false, error: 'Trecho de áudio inválido.' });
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: SpeechPcm) => {
      if (!done) (done = true), resolve(r);
    };
    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn(ffmpeg, speechPcmArgs(path, a, d, typeof speed === 'number' ? normalizeSpeed(speed) : 1), { windowsHide: true });
    } catch {
      return finish({ ok: false, error: missing });
    }
    const chunks: Buffer[] = [];
    let err = '';
    proc.stdout!.on('data', (b: Buffer) => chunks.push(b));
    proc.stderr!.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-2000)));
    proc.on('error', (e: NodeJS.ErrnoException) => finish({ ok: false, error: e.code === 'ENOENT' || e.code === 'EACCES' ? missing : e.message }));
    proc.on('close', (code) => {
      if (code === 0) finish({ ok: true, pcm: toFloat32(Buffer.concat(chunks)) });
      else finish({ ok: false, error: `Não consegui ler o som de ${path}: ${err.trim().split('\n').pop() || `ffmpeg saiu com código ${code}`}` });
    });
  });
}
