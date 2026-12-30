// Tela Melhores momentos, no processo principal: lê os dados públicos de um vídeo do YouTube com o baixador (gráfico dos
// mais revistos, fala, comentários e miniaturas) sem baixar o vídeo, e guarda as análises prontas em
// <dados do Diretor>/momentos. Quem escolhe os trechos é a IA, pelo mesmo caminho da tela Título e thumb (cover:ask).
import { app, ipcMain, net } from 'electron';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { youtubeId } from '../core/cover';
import { commentArgs, type CookieBrowser, friendlyError, speechAudioArgs, subtitleArgs, wholeBytes } from '../core/download';
import {
  chaptersOf,
  COMMENTS_MAX,
  commentsOf,
  heatOf,
  type HeatPoint,
  type MomentComment,
  type MomentsReport,
  type MomentsSaved,
  parseSaved,
  pickSubs,
  statsOf,
  STORYBOARD_URL,
  type Storyboard,
  storyboardOf,
  type SubChoice,
  type VideoStats,
  type Word,
  wordsFromJson3,
} from '../core/moments';
import type { VideoReader } from './downloader';

export type MomentsRead = {
  id: string;
  title: string;
  channel: string | null;
  duration: number;
  thumb: string | null;
  bytes: number | null;
  /** O que o baixador guardou deste vídeo: a fala, o som e o download do trecho partem daqui, sem ler o link de novo. */
  analysisId: string | null;
  login: CookieBrowser | null;
  heat: HeatPoint[] | null;
  chapters: { t: number; title: string }[];
  stats: VideoStats;
  board: Storyboard | null;
  subs: SubChoice | null;
};
export type MomentsFail = { error: string; update?: boolean } | { cancelled: true };
export type MomentsEntry = Pick<MomentsReport, 'id' | 'title' | 'channel' | 'thumb' | 'at'> & { clips: number };

/** Análises guardadas: as mais antigas saem. */
const KEEP = 30;
const ID = /^[\w-]{11}$/;

export function registerMoments(reader: VideoReader) {
  const dir = () => join(app.getPath('userData'), 'momentos');
  const runs = new Map<string, { stop: () => void; stopped: boolean }>();
  /** O JSON que o baixador guardou de cada vídeo lido nesta sessão. */
  const infos = new Map<string, { file: string; login: CookieBrowser | null; subs: SubChoice | null }>();
  const temps = new Set<string>();

  const temp = () => {
    const d = mkdtempSync(join(tmpdir(), 'diretor-momentos-'));
    temps.add(d);
    return d;
  };
  const drop = (d: string) => {
    temps.delete(d);
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* o sistema limpa a pasta temporária */
    }
  };

  /** Roda o yt-dlp uma vez; o botão Parar mata o programa. */
  const yt = async (id: string, args: string[], ms: number): Promise<{ code: number; stdout: string; stderr: string } | MomentsFail> => {
    const r = reader.run(args, ms);
    const me = { stopped: false, stop: () => ((me.stopped = true), r.stop()) };
    runs.set(id, me);
    try {
      const out = await r.done;
      if (me.stopped) return { cancelled: true };
      if (out.timedOut) return { error: 'O YouTube demorou demais para responder. Tente de novo.' };
      return out;
    } finally {
      if (runs.get(id) === me) runs.delete(id);
    }
  };

  ipcMain.handle('moments:read', async (_e, o: { url: string; cookies?: unknown }): Promise<MomentsRead | MomentsFail> => {
    if (typeof o?.url !== 'string' || !youtubeId(o.url)) return { error: 'Cole o link de um vídeo do YouTube.' };
    const r = await reader.read(o.url, o.cookies);
    if ('error' in r) return r;
    if (r.info.isLive || !r.info.duration) return { error: 'Este vídeo ainda está ao vivo. Espere a transmissão terminar.' };
    const subs = pickSubs(r.entry);
    if (r.analysisId && r.infoFile) infos.set(r.analysisId, { file: r.infoFile, login: r.login, subs });
    return {
      id: r.info.id,
      title: r.info.title,
      channel: r.info.uploader,
      duration: r.info.duration,
      thumb: await reader.thumb(r.info.thumbnail),
      bytes: wholeBytes(r.entry, 1080),
      analysisId: r.analysisId,
      login: r.login,
      heat: heatOf(r.entry),
      chapters: chaptersOf(r.entry),
      stats: statsOf(r.entry),
      board: storyboardOf(r.entry),
      subs,
    };
  });

  ipcMain.handle('moments:speech', async (_e, o: { id: string; analysisId: string }): Promise<{ words: Word[] } | MomentsFail> => {
    const info = infos.get(String(o?.analysisId));
    if (!info?.subs) return { words: [] };
    const d = temp();
    try {
      const r = await yt(String(o.id), subtitleArgs({ infoJson: info.file, ...info.subs, dir: d, jsRuntime: process.execPath, cookies: info.login }), 120_000);
      if (!('code' in r)) return r;
      const file = readdirSync(d).find((f) => f.endsWith('.json3'));
      if (!file) return { error: /429/.test(r.stderr) ? 'O YouTube limitou os pedidos deste computador por um tempo. Espere uns minutos e tente de novo.' : 'Não consegui ler a legenda do YouTube.' };
      return { words: wordsFromJson3(readFileSync(join(d, file), 'utf8')) };
    } catch (e) {
      return { error: `Não consegui ler a legenda do YouTube (${e instanceof Error ? e.message : String(e)}).` };
    } finally {
      drop(d);
    }
  });

  ipcMain.handle('moments:comments', async (_e, o: { id: string; url: string; login?: CookieBrowser | null; duration: number }): Promise<{ comments: MomentComment[] | null } | MomentsFail> => {
    if (typeof o?.url !== 'string' || !youtubeId(o.url)) return { error: 'Cole o link de um vídeo do YouTube.' };
    const r = await yt(String(o.id), commentArgs({ url: o.url, max: COMMENTS_MAX, jsRuntime: process.execPath, cookies: o.login }), 5 * 60_000);
    if (!('code' in r)) return r;
    try {
      return { comments: commentsOf(JSON.parse(r.stdout) as Record<string, unknown>, Number(o.duration) || 0) };
    } catch {
      return { error: friendlyError(r.stderr || r.stdout) };
    }
  });

  // Sem legenda no YouTube: só o som, para o motor de voz do Diretor ouvir. O arquivo sai em moments:drop.
  ipcMain.handle('moments:audio', async (_e, o: { id: string; analysisId: string }): Promise<{ path: string } | MomentsFail> => {
    const info = infos.get(String(o?.analysisId));
    if (!info) return { error: 'Leia o vídeo de novo.' };
    const d = temp();
    const r = await yt(String(o.id), speechAudioArgs({ infoJson: info.file, dir: d, jsRuntime: process.execPath, cookies: info.login }), 40 * 60_000);
    const file = 'code' in r && r.code === 0 ? readdirSync(d).find((f) => f.startsWith('som.') && !f.endsWith('.part')) : undefined;
    if (file) return { path: join(d, file) };
    drop(d);
    return 'code' in r ? { error: friendlyError(r.stderr) } : r;
  });
  ipcMain.handle('moments:drop', (_e, path: unknown) => {
    for (const d of temps) if (typeof path === 'string' && path.startsWith(d)) drop(d);
  });

  /** Uma folha de miniaturas (só do endereço das miniaturas do YouTube). */
  ipcMain.handle('moments:sheet', async (_e, url: unknown): Promise<Uint8Array | null> => {
    if (typeof url !== 'string' || !STORYBOARD_URL.test(url)) return null;
    const fake = process.env.DIRETOR_TESTE_FOLHAS;
    try {
      if (fake) return readFileSync(fake);
      const res = await net.fetch(url, { signal: AbortSignal.timeout(15_000), credentials: 'omit' });
      if (!res.ok) return null;
      const buf = new Uint8Array(await res.arrayBuffer());
      return buf.byteLength < 5_000_000 ? buf : null;
    } catch {
      return null;
    }
  });

  ipcMain.handle('moments:stop', (_e, id: unknown) => runs.get(String(id))?.stop());

  // ---------- as análises guardadas ----------
  const fileOf = (id: unknown) => (typeof id === 'string' && ID.test(id) ? join(dir(), `${id}.json`) : null);
  const load = (id: unknown): MomentsSaved | null => {
    const f = fileOf(id);
    if (!f) return null;
    try {
      return parseSaved(JSON.parse(readFileSync(f, 'utf8')));
    } catch {
      return null;
    }
  };
  const files = () => {
    try {
      return readdirSync(dir())
        .filter((f) => ID.test(f.replace(/\.json$/, '')) && f.endsWith('.json'))
        .map((f) => ({ id: f.slice(0, -5), at: statSync(join(dir(), f)).mtimeMs }))
        .sort((a, b) => b.at - a.at);
    } catch {
      return [];
    }
  };

  ipcMain.handle('moments:save', (_e, v: unknown): { ok: true } | { error: string } => {
    const s = parseSaved(v);
    const f = s && fileOf(s.report.id);
    if (!f) return { error: 'Análise inválida.' };
    try {
      mkdirSync(dir(), { recursive: true });
      writeFileSync(`${f}.novo`, JSON.stringify(s));
      renameSync(`${f}.novo`, f);
      for (const old of files().slice(KEEP)) rmSync(join(dir(), `${old.id}.json`), { force: true });
      return { ok: true };
    } catch (e) {
      return { error: `Não consegui guardar a análise (${e instanceof Error ? e.message : String(e)}).` };
    }
  });
  ipcMain.handle('moments:load', (_e, id: unknown) => load(id));
  ipcMain.handle('moments:list', (): MomentsEntry[] =>
    files().flatMap(({ id }) => {
      const r = load(id)?.report;
      return r ? [{ id: r.id, title: r.title, channel: r.channel, thumb: r.thumb, at: r.at, clips: r.clips.length }] : [];
    }),
  );
  ipcMain.handle('moments:delete', (_e, id: unknown) => {
    const f = fileOf(id);
    if (f) rmSync(f, { force: true });
  });

  return {
    active: () => runs.size > 0,
    stopAll: () => {
      for (const r of runs.values()) r.stop();
      for (const d of [...temps]) drop(d);
    },
  };
}
