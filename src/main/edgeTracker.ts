// Seguir a borda (a máscara por pontos grudando na borda de verdade, quadro a quadro) no processo principal: o ffmpeg
// do app entrega só o pedaço do quadro em volta da máscara, em RGB e no tamanho do arquivo (a borda do cabelo precisa
// dos pixels de verdade), e o seguidor de src/core/edgeFollow.ts acha a borda em cada quadro, na ordem.
//
// Roda como tarefa em segundo plano (um quadro por vez, a janela continua respondendo), com o andamento e o cancelar.

import type { ChildProcess } from 'node:child_process';
import { EdgeFollower, smoothFrames } from '../core/edgeFollow';
import { rawFrames } from './tracker';

/** Lado máximo do pedaço analisado (px): maior que isso, o pedaço é reduzido (a faixa encolhe junto). */
const MAX_SIDE = 1800;

export interface EdgeRequest {
  /** O original do vídeo (nunca o proxy: a borda é a do arquivo que vai para o MP4). */
  path: string;
  /** Tamanho do quadro do arquivo (px). */
  width: number;
  height: number;
  /** Tempo do primeiro quadro (s, no arquivo) e quadros por segundo do arquivo entre um e outro. */
  start: number;
  fps: number;
  /** O palpite de cada quadro: os pontos da forma em frações do quadro do vídeo (0 a 1). */
  guesses: [number, number][][];
  /** Quais pontos podem andar. */
  active: boolean[];
  /** Até onde cada ponto pode andar (px do arquivo). */
  band: number;
  /** Borda borrada (px do arquivo, 0 = nítida): segue o meio do degradê entre a cor da pessoa e a do fundo. */
  soft?: number;
}

export interface EdgeResult {
  /** Os pontos achados em cada quadro (frações do quadro do vídeo). */
  frames: [number, number][][];
  conf: number[][];
  score: number[];
}

type Deps = { ffmpegPath: () => string | null };

const tick = () => new Promise<void>((r) => setImmediate(r));
const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

/** O pedaço do quadro (px do arquivo) que cobre todos os palpites com a faixa e uma folga. */
export function cropFor(req: Pick<EdgeRequest, 'width' | 'height' | 'guesses' | 'band' | 'soft'>): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const g of req.guesses)
    for (const [u, v] of g) {
      x0 = Math.min(x0, u * req.width);
      x1 = Math.max(x1, u * req.width);
      y0 = Math.min(y0, v * req.height);
      y1 = Math.max(y1, v * req.height);
    }
  if (!Number.isFinite(x0)) return null;
  const pad = req.band + (req.soft ?? 0) / 2 + 8;
  const X0 = Math.max(0, Math.floor((x0 - pad) / 2) * 2);
  const Y0 = Math.max(0, Math.floor((y0 - pad) / 2) * 2);
  const X1 = Math.min(req.width, Math.ceil(x1 + pad));
  const Y1 = Math.min(req.height, Math.ceil(y1 + pad));
  const w = even(X1 - X0);
  const h = even(Y1 - Y0);
  if (w < 8 || h < 8) return null;
  return { x: X0, y: Y0, w, h };
}

export function registerEdgeTracker(deps: Deps) {
  const running = new Map<string, AbortController>();

  async function follow(id: string, req: EdgeRequest, progress: (done: number) => void): Promise<EdgeResult | { error: string } | { cancelled: true }> {
    const ff = deps.ffmpegPath();
    if (!ff) return { error: 'O ffmpeg do Diretor não foi encontrado.' };
    const F = req.guesses?.length ?? 0;
    const n = req.active?.length ?? 0;
    if (!(req.width > 0 && req.height > 0) || !(req.fps > 0) || F < 1 || n < 3 || req.guesses.some((g) => g.length !== n)) return { error: 'Pedido de seguir a borda inválido.' };
    const crop = cropFor(req);
    if (!crop) return { error: 'A máscara está fora do vídeo.' };
    const k = Math.min(1, MAX_SIDE / Math.max(crop.w, crop.h));
    const w = k < 1 ? even(crop.w * k) : crop.w;
    const h = k < 1 ? even(crop.h * k) : crop.h;
    const sx = w / crop.w;
    const sy = h / crop.h;
    const ac = new AbortController();
    running.set(id, ac);
    let proc: ChildProcess | null = null;
    const follower = new EdgeFollower({ band: Math.max(1, req.band * Math.min(sx, sy)), soft: Math.max(0, (req.soft ?? 0) * Math.min(sx, sy)) });
    const found: [number, number][][] = [];
    const conf: number[][] = [];
    const score: number[] = [];
    let last = 0;
    try {
      const vf = `fps=${req.fps},crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}${k < 1 ? `,scale=${w}:${h}:flags=area` : ''},format=rgb24`;
      const dur = (F - 0.5) / req.fps;
      for await (const data of rawFrames(ff, req.path, req.start, dur + 0.5 / req.fps, vf, 'rgb24', w * h * 3, ac.signal, (p) => (proc = p))) {
        const f = found.length;
        if (f >= F) break;
        // Do quadro do vídeo (frações) para o pedaço analisado (px) e de volta.
        const guess = req.guesses[f].map(([u, v]) => [(u * req.width - crop.x) * sx, (v * req.height - crop.y) * sy] as [number, number]);
        const r = follower.next({ w, h, data }, guess, req.active);
        found.push(r.pts);
        conf.push(r.conf);
        score.push(r.score);
        const now = Date.now();
        if (now - last > 120) {
          last = now;
          progress(Math.min(0.99, found.length / F));
        }
        await tick();
        if (ac.signal.aborted) return { cancelled: true };
      }
      if (ac.signal.aborted) return { cancelled: true };
      if (!found.length) return { error: 'Não consegui ler os quadros deste vídeo.' };
      // O fim do arquivo pode chegar antes: os quadros que faltam repetem o último.
      while (found.length < F) {
        found.push(found.at(-1)!);
        conf.push(conf.at(-1)!);
        score.push(0);
      }
      const smooth = smoothFrames(found, req.active, 2);
      const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
      progress(1);
      return {
        frames: smooth.map((pts) => pts.map(([x, y]) => [r6((x / sx + crop.x) / req.width), r6((y / sy + crop.y) / req.height)] as [number, number])),
        conf,
        score,
      };
    } catch (e) {
      if (ac.signal.aborted) return { cancelled: true };
      return { error: `Não consegui seguir a borda: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      running.delete(id);
      void proc;
    }
  }

  return {
    follow,
    cancel(id: string): boolean {
      const ac = running.get(id);
      ac?.abort();
      return !!ac;
    },
    stopAll(): void {
      for (const ac of running.values()) ac.abort();
    },
  };
}
