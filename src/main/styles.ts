// Estilos (Mídia › Estilos), no processo principal: guarda cada estilo em <dados do Diretor>/estilos e lê do vídeo, com o
// ffmpeg, os quadros e as animações que a análise usa. O vídeo baixado só para analisar fica numa pasta temporária, que é a
// única coisa apagada aqui: um vídeo da pessoa nunca passa por styles:drop.
import { app, ipcMain, shell } from 'electron';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzeAudio, AUDIO_RATE } from '../core/referenceAnalysis';
import { type AnimEvent, type Cuts, EVENT_FPS, EVENT_SIDE, findAnimations, findCuts } from '../core/styleMeasure';
import { parseStyle, STYLE_ID, STYLE_MAX_SECONDS, styleEntry, type StyleEntry, type VideoStyle } from '../core/videoStyle';
import { runFfmpeg } from './referenceAnalyzer';

const TEMP = 'diretor-estilo-';
const DAY = 24 * 60 * 60 * 1000;
const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface StylePiece {
  path: string;
  from: number;
  seconds: number;
  width: number;
  height: number;
}

export interface StyleTimes extends Cuts {
  events: AnimEvent[];
  onsets: number[];
}

export function registerStyles(deps: { ffmpegPath: () => string | null }) {
  const dir = () => join(app.getPath('userData'), 'estilos');
  const temps = new Set<string>();
  const drop = (d: string) => {
    temps.delete(d);
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* o sistema limpa a pasta temporária */
    }
  };

  ipcMain.handle('styles:temp', (): string => {
    // Sobras de quando o Diretor fechou no meio de uma análise.
    try {
      for (const f of readdirSync(tmpdir())) if (f.startsWith(TEMP) && !temps.has(join(tmpdir(), f)) && Date.now() - statSync(join(tmpdir(), f)).mtimeMs > DAY) drop(join(tmpdir(), f));
    } catch {
      /* fica para a próxima */
    }
    const d = mkdtempSync(join(tmpdir(), TEMP));
    temps.add(d);
    return d;
  });
  ipcMain.handle('styles:drop', (_e, d: unknown) => {
    if (typeof d === 'string' && temps.has(d)) drop(d);
  });

  const scaled = (p: StylePiece, side: number) => {
    const k = Math.min(1, side / Math.max(1, p.width, p.height));
    const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
    return { w: even(p.width), h: even(p.height) };
  };
  const jpeg = async (args: string[]): Promise<Uint8Array | null> => {
    const ff = deps.ffmpegPath();
    if (!ff) return null;
    const b = await runFfmpeg(ff, [...args, '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', 'pipe:1'], 20_000_000).catch(() => null);
    return b?.length ? new Uint8Array(b) : null;
  };

  /** Um quadro em cada tempo (s do trecho). null: não havia quadro ali. */
  ipcMain.handle('styles:stills', async (_e, p: StylePiece, times: number[], side: number): Promise<(Uint8Array | null)[]> => {
    const { w, h } = scaled(p, side);
    const out: (Uint8Array | null)[] = new Array(times.length).fill(null);
    let next = 0;
    // Poucos de cada vez: o computador continua livre para o resto.
    const worker = async () => {
      while (next < times.length) {
        const i = next++;
        out[i] = await jpeg(['-ss', (p.from + times[i]).toFixed(3), '-i', p.path, '-an', '-sn', '-vf', `scale=${w}:${h}:flags=area,format=yuvj420p`]);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return out;
  });

  /** `count` quadros seguidos lado a lado, de `from` (s do trecho) por `span` segundos. */
  ipcMain.handle('styles:strip', (_e, p: StylePiece, from: number, span: number, count: number, side: number): Promise<Uint8Array | null> => {
    const { w, h } = scaled(p, side);
    const n = Math.min(12, Math.max(2, Math.round(count)));
    return jpeg(['-ss', (p.from + Math.max(0, from)).toFixed(3), '-i', p.path, '-an', '-sn', '-vf', `fps=${(n / Math.max(0.1, span)).toFixed(4)},scale=${w}:${h}:flags=area,tile=${n}x1:padding=4,format=yuvj420p`]);
  });

  /** Quadro a quadro: os cortes, os clarões, as animações dentro das cenas e os sons fortes (s do trecho). `soft`: os dissolver. */
  ipcMain.handle('styles:measure', async (_e, p: StylePiece, hasAudio: boolean, soft: number[]): Promise<StyleTimes | { error: string }> => {
    const ff = deps.ffmpegPath();
    if (!ff) return { error: 'O ffmpeg não foi encontrado.' };
    const { w, h } = scaled(p, EVENT_SIDE);
    const seconds = Math.min(STYLE_MAX_SECONDS, p.seconds);
    const input = ['-ss', p.from.toFixed(3), '-i', p.path, '-t', seconds.toFixed(3), '-sn'];
    try {
      const [raw, pcm] = await Promise.all([
        runFfmpeg(ff, [...input, '-an', '-vf', `fps=${EVENT_FPS},scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], w * h * EVENT_FPS * (STYLE_MAX_SECONDS + 2)),
        hasAudio ? runFfmpeg(ff, [...input, '-vn', '-ac', '1', '-ar', String(AUDIO_RATE), '-f', 'f32le', 'pipe:1'], 4 * AUDIO_RATE * (STYLE_MAX_SECONDS + 2)).catch(() => null) : null,
      ]);
      const frames: Uint8Array[] = [];
      for (let o = 0; o + w * h <= raw.length; o += w * h) frames.push(raw.subarray(o, o + w * h));
      const gray = { w, h, fps: EVENT_FPS, frames };
      const found = findCuts(gray);
      const events = findAnimations(gray, [...found.cuts.map((c) => c.t), ...soft.filter((t) => found.cuts.every((c) => Math.abs(c.t - t) > 0.3))]);
      const onsets = pcm && pcm.length > AUDIO_RATE * 2 ? analyzeAudio(new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length - (pcm.length % 4))))).onsets : [];
      return { ...found, events, onsets };
    } catch (e) {
      return { error: errorOf(e) };
    }
  });

  // ---------- os estilos guardados ----------
  const fileOf = (id: unknown) => (typeof id === 'string' && STYLE_ID.test(id) ? join(dir(), `${id}.json`) : null);
  const load = (id: unknown): VideoStyle | null => {
    const f = fileOf(id);
    try {
      return f ? parseStyle(JSON.parse(readFileSync(f, 'utf8'))) : null;
    } catch {
      return null;
    }
  };
  ipcMain.handle('styles:list', (): StyleEntry[] => {
    let names: string[];
    try {
      names = readdirSync(dir()).filter((n) => n.endsWith('.json'));
    } catch {
      return [];
    }
    return names
      .flatMap((n) => load(n.slice(0, -5)) ?? [])
      .sort((a, b) => b.at - a.at)
      .map(styleEntry);
  });
  ipcMain.handle('styles:load', (_e, id: unknown) => load(id));
  ipcMain.handle('styles:save', (_e, v: unknown): { ok: true } | { error: string } => {
    const s = parseStyle(v);
    const f = s && fileOf(s.id);
    if (!f) return { error: 'Estilo inválido.' };
    try {
      mkdirSync(dir(), { recursive: true });
      writeFileSync(`${f}.novo`, JSON.stringify(s));
      renameSync(`${f}.novo`, f);
      return { ok: true };
    } catch (e) {
      return { error: `Não consegui guardar o estilo (${errorOf(e)}).` };
    }
  });
  /** Para a Lixeira do sistema, como os projetos. */
  ipcMain.handle('styles:delete', async (_e, id: unknown): Promise<{ ok: true } | { error: string }> => {
    const f = fileOf(id);
    if (!f) return { error: 'Estilo inválido.' };
    try {
      await shell.trashItem(f);
      return { ok: true };
    } catch (e) {
      return { error: `Não consegui mandar o estilo para a Lixeira (${errorOf(e)}).` };
    }
  });

  return { stopAll: () => [...temps].forEach(drop) };
}
