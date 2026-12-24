// Rastreio (tracking) no processo principal: o ffmpeg do app entrega os quadros do vídeo em cinza, reduzidos para
// no máximo 640 px de largura, e o rastreador de src/core/tracking.ts acha a região em cada um, para frente até o fim
// do trecho e para trás até o começo. O caminho fica guardado em disco (pasta "tracks", pela chave do arquivo, da
// região e do trecho): pedir de novo o mesmo rastreio é na hora.
//
// Roda como tarefa em segundo plano: um quadro por vez (a janela continua respondendo), com o andamento e o cancelar.

import type { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rawFrames } from './rawFrames';
import { type Gray, LOST_SCORE, MAX_LOST, RegionTracker, type TrackSample } from '../core/tracking';

/** Muda quando o rastreador muda: os caminhos guardados deixam de valer. */
const TRACK_VERSION = 2;
/** Largura máxima dos quadros analisados. */
const ANALYSIS_WIDTH = 640;
/** Para trás, o vídeo é lido em pedaços deste tamanho (s), do fim para o começo. */
const BACK_CHUNK = 2;

export interface TrackRequest {
  /** Arquivo do vídeo (o original, nunca o proxy: o quadro é o que vai para o MP4). */
  path: string;
  /** Tamanho do quadro do arquivo (px). */
  width: number;
  height: number;
  /** Quadro marcado (s, no arquivo) e o trecho a rastrear em volta dele. */
  t0: number;
  from: number;
  to: number;
  /** A região no quadro marcado: centro, largura e altura em frações do quadro. */
  region: { x: number; y: number; w: number; h: number };
  /** Quadros por segundo da análise. */
  fps: number;
}

export interface TrackResult {
  samples: TrackSample[];
  lostBefore?: number;
  lostAfter?: number;
  /** A região não tem desenho para seguir (lisa demais). */
  flat?: boolean;
}

type Deps = { ffmpegPath: () => string | null; dir: () => string };

/** O que está na tela em `count` instantes a partir de `start` (s do arquivo), em cinza, no tamanho w×h. */
async function* grayFrames(ffmpeg: string, path: string, start: number, count: number, fps: number, w: number, h: number, signal: AbortSignal, onProc: (p: ChildProcess) => void): AsyncGenerator<Gray> {
  for await (const data of rawFrames({ ffmpeg, path, start, fps, count, vf: `scale=${w}:${h}:flags=area,format=gray`, pixFmt: 'gray', size: w * h }, signal, onProc)) yield { w, h, data };
}

const tick = () => new Promise<void>((r) => setImmediate(r));

export function analysisSize(width: number, height: number): { w: number; h: number } {
  const k = Math.min(1, ANALYSIS_WIDTH / Math.max(1, width));
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { w: even(width * k), h: even(height * k) };
}

export function registerTracker(deps: Deps) {
  const running = new Map<string, AbortController>();

  function keyOf(req: TrackRequest): string | null {
    try {
      const st = statSync(req.path);
      const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
      const sig = JSON.stringify([TRACK_VERSION, req.path, st.size, Math.round(st.mtimeMs), r6(req.t0), r6(req.from), r6(req.to), Object.values(req.region).map(r6), r6(req.fps)]);
      return createHash('sha1').update(sig).digest('hex').slice(0, 32);
    } catch {
      return null;
    }
  }

  /** Rastreia (ou lê o caminho guardado). `progress` recebe de 0 a 1. */
  async function track(id: string, req: TrackRequest, progress: (done: number) => void): Promise<TrackResult | { error: string } | { cancelled: true }> {
    const ff = deps.ffmpegPath();
    if (!ff) return { error: 'O ffmpeg do Diretor não foi encontrado.' };
    if (!(req.width > 0 && req.height > 0) || !(req.fps > 0) || !(req.to > req.from) || req.t0 < req.from - 1e-6 || req.t0 > req.to + 1e-6) return { error: 'Pedido de rastreio inválido.' };
    const key = keyOf(req);
    const file = key ? join(deps.dir(), `${key}.json`) : null;
    if (file && existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as TrackResult;
      } catch {
        /* refaz */
      }
    }
    const ac = new AbortController();
    running.set(id, ac);
    const { w, h } = analysisSize(req.width, req.height);
    const region = { cx: req.region.x * w, cy: req.region.y * h, w: Math.max(6, req.region.w * w), h: Math.max(6, req.region.h * h) };
    const fps = req.fps;
    const total = Math.max(1, Math.round((req.to - req.from) * fps));
    let done = 0;
    let lastSent = 0;
    const step = () => {
      done++;
      const now = Date.now();
      if (now - lastSent > 120) {
        lastSent = now;
        progress(Math.min(0.99, done / total));
      }
    };
    let proc: ChildProcess | null = null;
    const samples: TrackSample[] = [];
    const out: TrackResult = { samples };
    try {
      // Para frente: do quadro marcado até o fim.
      let first: Gray | null = null;
      let tr: RegionTracker | null = null;
      let i = 0;
      for await (const g of grayFrames(ff, req.path, req.t0, Math.floor((req.to - req.t0) * fps + 0.5) + 1, fps, w, h, ac.signal, (p) => (proc = p))) {
        const t = req.t0 + i / fps;
        i++;
        if (t > req.to + 1e-6) break;
        if (!tr) {
          first = g;
          tr = new RegionTracker(g, region);
          if (tr.flat) {
            out.flat = true;
            break;
          }
          samples.push({ t, x: region.cx / w, y: region.cy / h, score: 1 });
          step();
          continue;
        }
        const r = tr.next(g);
        step();
        if (r.score < LOST_SCORE) {
          if (tr.lost >= MAX_LOST) {
            out.lostAfter = Math.max(req.t0, t - (MAX_LOST - 1) / fps);
            break;
          }
          continue;
        }
        samples.push({ t, x: r.cx / w, y: r.cy / h, score: r.score });
        await tick();
      }
      if (ac.signal.aborted) return { cancelled: true };
      if (!first || out.flat) return out.flat ? out : { error: 'Não consegui ler o quadro marcado deste vídeo.' };
      // Para trás: do quadro marcado até o começo, em pedaços lidos do fim para o começo.
      const back = new RegionTracker(first, region);
      let end = req.t0;
      let stopBack = false;
      while (end > req.from + 1e-6 && !stopBack) {
        const start = Math.max(req.from, end - BACK_CHUNK);
        const chunk: { t: number; g: Gray }[] = [];
        let j = 0;
        for await (const g of grayFrames(ff, req.path, start, Math.ceil((end - start) * fps - 0.5), fps, w, h, ac.signal, (p) => (proc = p))) {
          const t = start + j / fps;
          j++;
          if (t < end - 0.5 / fps) chunk.push({ t, g });
        }
        if (ac.signal.aborted) return { cancelled: true };
        if (!chunk.length) break;
        for (let k = chunk.length - 1; k >= 0; k--) {
          const { t, g } = chunk[k];
          const r = back.next(g);
          step();
          if (r.score < LOST_SCORE) {
            if (back.lost >= MAX_LOST) {
              out.lostBefore = Math.min(req.t0, t + (MAX_LOST - 1) / fps);
              stopBack = true;
              break;
            }
            continue;
          }
          samples.push({ t, x: r.cx / w, y: r.cy / h, score: r.score });
          await tick();
          if (ac.signal.aborted) return { cancelled: true };
        }
        end = start;
      }
      samples.sort((a, b) => a.t - b.t);
      for (const s of samples) {
        s.t = Math.round(s.t * 1e6) / 1e6;
        s.x = Math.round(s.x * 1e6) / 1e6;
        s.y = Math.round(s.y * 1e6) / 1e6;
        s.score = Math.round(s.score * 1000) / 1000;
      }
      progress(1);
      if (file) {
        try {
          mkdirSync(deps.dir(), { recursive: true });
          writeFileSync(`${file}.parte`, JSON.stringify(out));
          renameSync(`${file}.parte`, file);
        } catch {
          /* sem guardar: da próxima vez, refaz */
        }
      }
      return out;
    } catch (e) {
      if (ac.signal.aborted) return { cancelled: true };
      return { error: `Não consegui rastrear: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      running.delete(id);
      void proc;
    }
  }

  return {
    track,
    cancel(id: string): boolean {
      const ac = running.get(id);
      ac?.abort();
      return !!ac;
    },
    active: () => running.size > 0,
    stopAll(): void {
      for (const ac of running.values()) ac.abort();
    },
  };
}
