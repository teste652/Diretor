// Exportação nos testes como no app: o som de cada vídeo decodificado para o PCM
// do cache, mixado pelo motor de áudio num FLAC e juntado aos quadros pelo ffmpeg.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { compileAudioPlan } from '../src/core/audio/plan';
import { audioSources, buildFfmpegArgs, type EncodeOptions, exportAudioFrames, frameCount } from '../src/core/export';
import type { Project } from '../src/core/model';
import { pcmDecodeArgs } from '../src/core/waveform';
import { mixToFfmpeg } from '../src/main/audioMix';

export const FFMPEG: string =
  process.env.DIRETOR_FFMPEG ??
  (() => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('ffmpeg-static') ?? 'ffmpeg';
    } catch {
      return 'ffmpeg';
    }
  })();

const decoded = new Map<string, string>();

/** O PCM do cache de áudio para um vídeo (feito uma vez por teste). */
export function pcmFor(path: string): string {
  const have = decoded.get(path);
  if (have && existsSync(have)) return have;
  const out = `${path}.pcm`;
  writeFileSync(out, execFileSync(FFMPEG, pcmDecodeArgs(path), { maxBuffer: 1 << 30 }));
  decoded.set(path, out);
  return out;
}

/** Mixa o som do projeto num FLAC (como a exportação). null: sem som. */
export async function mixFlac(p: Project, out: string, fps = p.settings.fps, range?: { start: number; end: number }): Promise<string | null> {
  const paths = audioSources(p);
  if (!paths.length) return null;
  const files = new Map(paths.map((x) => [x, pcmFor(x)]));
  const span = exportAudioFrames(p, fps, range);
  const r = await mixToFfmpeg(FFMPEG, compileAudioPlan(p), files, span.frame0, span.frames, ['-c:a', 'flac', '-sample_fmt', 's32', '-y', '-f', 'flac', out]).done;
  if (r.code !== 0) throw new Error(r.stderr);
  return out;
}

/** Medida do volume pelo motor de áudio (a primeira passada do −14 LUFS). */
export async function scanLoudness(p: Project, outArgs: string[]): Promise<string> {
  const paths = audioSources(p);
  const files = new Map(paths.map((x) => [x, pcmFor(x)]));
  const span = exportAudioFrames(p, p.settings.fps);
  const r = await mixToFfmpeg(FFMPEG, compileAudioPlan(p), files, span.frame0, span.frames, outArgs).done;
  return r.stderr;
}

/** Exporta com quadros iguais; devolve o stderr do ffmpeg e o código. */
export async function exportWithAudio(p: Project, out: string, frame: Buffer, enc: EncodeOptions = {}): Promise<{ code: unknown; err: string }> {
  const audioFile = (await mixFlac(p, `${out}.som`, enc.fps ?? p.settings.fps, enc.range)) ?? undefined;
  const { args, script } = buildFfmpegArgs(p, out, `${out}.filtro`, { ...enc, ...(audioFile ? { audioFile } : {}) });
  writeFileSync(`${out}.filtro`, script);
  const proc = spawn(FFMPEG, args);
  let err = '';
  proc.stderr.on('data', (d) => (err += d));
  const n = enc.range ? Math.max(1, Math.round((enc.range.end - enc.range.start) * (enc.fps ?? p.settings.fps))) : frameCount(p, enc.fps ?? p.settings.fps);
  for (let i = 0; i < n; i++) if (!proc.stdin.write(frame)) await new Promise((r) => proc.stdin.once('drain', r));
  proc.stdin.end();
  const code = await new Promise((r) => proc.on('close', r));
  return { code, err };
}
