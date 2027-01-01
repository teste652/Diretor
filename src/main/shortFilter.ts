// Filtro de Vídeos Curtos, no processo principal: guarda cada avaliação em <dados do Diretor>/filtro/avaliacoes, cuida do
// arquivo de critérios que a pessoa trocou (<dados do Diretor>/filtro/criterios.json; sem ele vale o que vem com o Diretor)
// e mede o vídeo quadro a quadro com o ffmpeg. Nada do vídeo é guardado: só a avaliação, com quadros pequenos.
import { app, type BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeAudio, AUDIO_RATE } from '../core/referenceAnalysis';
import { EVALUATION_ID, type Evaluation, type EvaluationEntry, evaluationEntry, FILTER_MAX_SECONDS, parseEvaluation, parseFilterSpec } from '../core/shortFilter';
import { type VideoEdges, videoEdges } from '../core/shortMeasure';
import { deadSilences, frozenRuns } from '../core/speechWarnings';
import { type AnimEvent, type Cuts, EVENT_FPS, EVENT_SIDE, findAnimations, findCuts } from '../core/styleMeasure';
import { runFfmpeg } from './referenceAnalyzer';
import type { StylePiece } from './styles';

const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Um arquivo de critérios é texto pequeno: maior que isto não é um. */
const SPEC_MAX_BYTES = 2_000_000;

export interface FilterTimes extends Cuts {
  events: AnimEvent[];
  onsets: number[];
  edges: VideoEdges;
  /** Os trechos [começo, fim] (s) de imagem parada no meio de uma cena e os de silêncio total no meio do vídeo. */
  freezes: [number, number][];
  silences: [number, number][];
}

/** O arquivo de critérios da pessoa, como está no disco (a tela confere e avisa se não servir). */
export interface UserSpec {
  raw: unknown;
  /** Quando foi posto (ms). */
  at: number;
}

export function registerShortFilter(deps: { ffmpegPath: () => string | null; window: () => BrowserWindow | null }) {
  const dir = () => join(app.getPath('userData'), 'filtro');
  const evalDir = () => join(dir(), 'avaliacoes');
  const specFile = () => join(dir(), 'criterios.json');

  /** Quadro a quadro: os cortes, os clarões, os movimentos dentro das cenas, os sons fortes e as pontas do vídeo. */
  ipcMain.handle('filter:measure', async (_e, p: StylePiece, hasAudio: boolean, soft: number[]): Promise<FilterTimes | { error: string }> => {
    const ff = deps.ffmpegPath();
    if (!ff) return { error: 'O ffmpeg não foi encontrado.' };
    const k = Math.min(1, EVENT_SIDE / Math.max(1, p.width, p.height));
    const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
    const [w, h] = [even(p.width), even(p.height)];
    const seconds = Math.min(FILTER_MAX_SECONDS, p.seconds);
    const input = ['-ss', p.from.toFixed(3), '-i', p.path, '-t', seconds.toFixed(3), '-sn'];
    try {
      const [raw, pcm] = await Promise.all([
        runFfmpeg(ff, [...input, '-an', '-vf', `fps=${EVENT_FPS},scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'], w * h * EVENT_FPS * (FILTER_MAX_SECONDS + 2)),
        hasAudio ? runFfmpeg(ff, [...input, '-vn', '-ac', '1', '-ar', String(AUDIO_RATE), '-f', 'f32le', 'pipe:1'], 4 * AUDIO_RATE * (FILTER_MAX_SECONDS + 2)).catch(() => null) : null,
      ]);
      const frames: Uint8Array[] = [];
      for (let o = 0; o + w * h <= raw.length; o += w * h) frames.push(raw.subarray(o, o + w * h));
      const gray = { w, h, fps: EVENT_FPS, frames };
      const found = findCuts(gray);
      const events = findAnimations(gray, [...found.cuts.map((c) => c.t), ...(Array.isArray(soft) ? soft : []).filter((t) => found.cuts.every((c) => Math.abs(c.t - t) > 0.3))]);
      const sound = pcm ? new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length - (pcm.length % 4)))) : null;
      const onsets = sound && pcm!.length > AUDIO_RATE * 2 ? analyzeAudio(sound).onsets : [];
      return { ...found, events, onsets, edges: videoEdges(gray), freezes: frozenRuns(gray, found.cuts.map((c) => c.t)), silences: sound ? deadSilences(sound, AUDIO_RATE) : [] };
    } catch (e) {
      return { error: errorOf(e) };
    }
  });

  // ---------- as avaliações guardadas ----------
  const fileOf = (id: unknown) => (typeof id === 'string' && EVALUATION_ID.test(id) ? join(evalDir(), `${id}.json`) : null);
  const load = (id: unknown): Evaluation | null => {
    const f = fileOf(id);
    try {
      return f ? parseEvaluation(JSON.parse(readFileSync(f, 'utf8'))) : null;
    } catch {
      return null;
    }
  };
  ipcMain.handle('filter:list', (): EvaluationEntry[] => {
    let names: string[];
    try {
      names = readdirSync(evalDir()).filter((n) => n.endsWith('.json'));
    } catch {
      return [];
    }
    return names
      .flatMap((n) => load(n.slice(0, -5)) ?? [])
      .sort((a, b) => b.em - a.em)
      .map(evaluationEntry);
  });
  ipcMain.handle('filter:load', (_e, id: unknown) => load(id));
  ipcMain.handle('filter:save', (_e, v: unknown): { ok: true } | { error: string } => {
    const e = parseEvaluation(v);
    const f = e && fileOf(e.id);
    if (!f) return { error: 'Avaliação inválida.' };
    try {
      mkdirSync(evalDir(), { recursive: true });
      writeFileSync(`${f}.novo`, JSON.stringify(e));
      renameSync(`${f}.novo`, f);
      return { ok: true };
    } catch (err) {
      return { error: `Não consegui guardar a avaliação (${errorOf(err)}).` };
    }
  });
  /** Para a Lixeira do sistema, como os projetos. */
  ipcMain.handle('filter:delete', async (_e, id: unknown): Promise<{ ok: true } | { error: string }> => {
    const f = fileOf(id);
    if (!f) return { error: 'Avaliação inválida.' };
    try {
      await shell.trashItem(f);
      return { ok: true };
    } catch (e) {
      return { error: `Não consegui mandar a avaliação para a Lixeira (${errorOf(e)}).` };
    }
  });

  // ---------- o arquivo de critérios ----------
  ipcMain.handle('filter:spec', (): UserSpec | null => {
    try {
      const f = specFile();
      return { raw: JSON.parse(readFileSync(f, 'utf8')), at: statSync(f).mtimeMs };
    } catch {
      return null;
    }
  });
  /** A pessoa escolhe um arquivo de critérios: só entra se estiver certo; senão, volta o que está errado e nada muda. */
  ipcMain.handle('filter:specPick', async (): Promise<{ ok: true; versao: string; warnings: string[] } | { error: string } | null> => {
    let path = process.env.DIRETOR_TESTE_CRITERIOS ?? '';
    if (!path) {
      const w = deps.window();
      const opts = { title: 'Arquivo de critérios do Filtro de Vídeos Curtos', properties: ['openFile'] as Array<'openFile'>, filters: [{ name: 'Critérios (.json)', extensions: ['json'] }] };
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
      if (r.canceled || !r.filePaths[0]) return null;
      path = r.filePaths[0];
    }
    let text: string;
    try {
      if (statSync(path).size > SPEC_MAX_BYTES) return { error: 'Este arquivo é grande demais para ser um arquivo de critérios.' };
      text = readFileSync(path, 'utf8');
    } catch (e) {
      return { error: `Não consegui ler o arquivo (${errorOf(e)}).` };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      return { error: 'O arquivo não é um JSON válido.' };
    }
    const r = parseFilterSpec(raw);
    if ('errors' in r) return { error: `O arquivo não foi trocado. O que está errado nele: ${r.errors.slice(0, 6).join(' ')}` };
    try {
      mkdirSync(dir(), { recursive: true });
      writeFileSync(`${specFile()}.novo`, JSON.stringify(raw, null, 2));
      renameSync(`${specFile()}.novo`, specFile());
      return { ok: true, versao: r.spec.versao, warnings: r.warnings };
    } catch (e) {
      return { error: `Não consegui guardar o arquivo de critérios (${errorOf(e)}).` };
    }
  });
  /** Volta para os critérios que vêm com o Diretor (o arquivo da pessoa vai para a Lixeira). */
  ipcMain.handle('filter:specReset', async (): Promise<{ ok: true } | { error: string }> => {
    try {
      statSync(specFile());
    } catch {
      return { ok: true };
    }
    try {
      await shell.trashItem(specFile());
      return { ok: true };
    } catch (e) {
      return { error: `Não consegui tirar o arquivo de critérios (${errorOf(e)}).` };
    }
  });
}
