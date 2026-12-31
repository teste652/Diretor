// Achar o 3D de um objeto do vídeo (src/core/solve3d.ts): o ffmpeg do app entrega os quadros do original em cinza, um a
// um e com o tempo de cada um, e as contas saem daqui. Os quadros são os do próprio arquivo (sem repetir nem pular para
// caber noutro FPS): assim cada matriz vale exatamente no quadro em que foi medida.
//
// Sem Electron: roda no processo à parte (solveWorker.ts) e nos testes.
import { type ChildProcess, spawn } from 'node:child_process';
import type { SolveData } from '../core/glue';
import { type Area, PLANE_FOCAL, PointTracker, solveObject, solvePlane } from '../core/solve3d';
import { inv33, isCut, mul33, SURFACE_GAP, surfaceImage, type FollowModel, SurfaceTracker, thumb } from '../core/surface';
import { EdgeLineTracker } from '../core/edgeLine';
import { SHOWN_SLACK } from '../core/time';
import { FILE_CLOCK, showinfoTimes } from './showinfo';

export interface SolveRequest {
  /** Arquivo do vídeo (o original) e o tamanho do quadro dele. */
  path: string;
  width: number;
  height: number;
  /** Quadro marcado e o trecho a olhar (s, no arquivo). */
  t0: number;
  from: number;
  to: number;
  /** A área do objeto no quadro marcado: um polígono em frações do quadro do vídeo (pode passar da borda). */
  area: [number, number][];
  /** "object": o 3D; "plane": uma coisa plana; "surface": o lugar, o tamanho e o giro de um pedaço (Prender no vídeo). */
  kind: 'object' | 'plane' | 'surface';
  /** Só no "surface": o que pode mudar no pedaço; "edge": `area` são as duas pontas de uma borda reta. */
  model?: FollowModel;
}

export type SolveResult = Omit<SolveData, 'id' | 'mediaId'>;

/** Pixels do quadro analisado: o bastante para seguir cantinhos com folga de tempo. */
const ANALYSIS_PIXELS = 720 * 1280;
/** Trecho máximo (quadros): acima disto, a conta e o projeto ficariam pesados demais. */
export const SOLVE_MAX_FRAMES = 900;

const r = (v: number, d = 7) => Number(v.toPrecision(d));

export function solveSize(width: number, height: number): { w: number; h: number } {
  const k = Math.min(1, Math.sqrt(ANALYSIS_PIXELS / Math.max(1, width * height)));
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { w: even(width), h: even(height) };
}

/** Os quadros do trecho em cinza, com o tempo de cada um, na ordem. */
async function readFrames(ffmpeg: string, req: Pick<SolveRequest, 'path' | 'from' | 'to'>, w: number, h: number, onProc: (p: ChildProcess) => void, each: (g: Uint8Array, t: number) => void): Promise<void> {
  // Mesma leitura da exportação (frameReader.ts): o tempo do showinfo, no relógio do <video>.
  const args = ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'info', '-noaccurate_seek', ...FILE_CLOCK, '-ss', Math.max(0, req.from).toFixed(6), '-i', req.path];
  args.push('-map', '0:v:0', '-an', '-sn', '-dn', '-vf', `showinfo=checksum=0,scale=${w}:${h}:flags=area,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1');
  const proc = spawn(ffmpeg, args, { windowsHide: true });
  onProc(proc);
  const size = w * h;
  const times: number[] = [];
  const timeOf = showinfoTimes();
  const frames: Uint8Array[] = [];
  let pending: Buffer = Buffer.alloc(0);
  let text = '';
  let tail = '';
  let end = false;
  /** O último quadro que começa até `from` é o que está na tela ali: fica guardado até o próximo dizer se ele vale. */
  let held: { g: Uint8Array; t: number } | null = null;
  const drain = () => {
    while (!end && frames.length && times.length) {
      const g = frames.shift()!;
      const t = times.shift()!;
      if (t > req.to + SHOWN_SLACK) {
        end = true;
        proc.kill('SIGKILL');
        break;
      }
      if (t <= req.from + SHOWN_SLACK) {
        held = { g, t };
        continue;
      }
      if (held) each(held.g, held.t);
      held = null;
      each(g, t);
    }
  };
  await new Promise<void>((resolve, reject) => {
    proc.on('error', reject);
    proc.stderr.on('data', (d: Buffer) => {
      text += d.toString();
      const lines = text.split(/\r?\n/);
      text = lines.pop() ?? '';
      for (const l of lines) {
        const t = timeOf(l);
        if (t !== null && Number.isFinite(t)) times.push(t);
        else if (t === null) tail = (tail + l + '\n').slice(-600);
      }
      drain();
    });
    proc.stdout.on('data', (chunk: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= size) {
        frames.push(new Uint8Array(pending.subarray(0, size)));
        pending = pending.subarray(size);
      }
      drain();
    });
    proc.on('close', (code) => {
      drain();
      if (!end && code) reject(new Error(tail.trim().split('\n').pop() || `ffmpeg saiu com ${code}`));
      else resolve();
    });
  });
  if (held) each((held as { g: Uint8Array; t: number }).g, (held as { g: Uint8Array; t: number }).t);
}

export async function runSolve(ffmpeg: string, req: SolveRequest, progress: (done: number) => void = () => undefined, onProc: (p: ChildProcess) => void = () => undefined): Promise<SolveResult | { error: string }> {
  const { w, h } = solveSize(req.width, req.height);
  if (req.kind === 'surface') return runSurface(ffmpeg, req, w, h, progress, onProc);
  const tracker = new PointTracker();
  const t: number[] = [];
  const span = Math.max(1e-3, req.to - req.from);
  await readFrames(ffmpeg, req, w, h, onProc, (data, at) => {
    if (t.length && at <= t.at(-1)!) return;
    if (t.length >= SOLVE_MAX_FRAMES) return;
    t.push(at);
    tracker.next({ w, h, data });
    progress(0.8 * Math.min(1, Math.max(0, (at - req.from) / span)));
  });
  if (t.length < 3) return { error: 'O trecho é curto demais: preciso de alguns quadros com o objeto se mexendo.' };
  let ref = 0;
  while (ref < t.length - 1 && t[ref + 1] <= req.t0 + SHOWN_SLACK) ref++;
  const area: Area = req.area.map(([x, y]) => ({ x: x * w - 0.5, y: y * h - 0.5 }));
  const s = req.kind === 'plane' ? solvePlane(tracker.tracks, t.length, w, h, ref, area) : solveObject(tracker.tracks, t.length, w, h, ref, area);
  if ('error' in s) return s;
  progress(1);
  // O quadro analisado é arredondado para número par: a altura volta à proporção do arquivo.
  const fix = (w / h) * (req.height / req.width);
  return {
    kind: req.kind,
    t: t.slice(s.from, s.from + s.cams.length).map((v) => r(v, 9)),
    m: s.cams.map((m) => m.map((v, i) => r(i >= 4 && i < 8 ? v * fix : v))),
    focal: r(s.focal),
    t0: r(t[Math.min(s.from + s.cams.length - 1, Math.max(s.from, ref))], 9),
    miss: r((s.miss * req.width) / w, 3),
    orbit: r(s.orbit, 3),
    points: s.points.slice(0, 1500).map((p) => [...p.X.map((v) => r(v, 5)), p.from - s.from, p.to - s.from]),
  };
}

/** Para trás, o vídeo é lido em pedaços deste tamanho (s), do fim para o começo. */
const BACK_CHUNK = 1.5;

/**
 * Segue um pedaço do vídeo (src/core/surface.ts) do quadro marcado para a frente e para trás, até o fim do trecho, um
 * corte de cena ou o pedaço sumir. Quadros em que algo passou na frente saem do meio dos dois lados.
 */
async function runSurface(ffmpeg: string, req: SolveRequest, w: number, h: number, progress: (done: number) => void, onProc: (p: ChildProcess) => void): Promise<SolveResult | { error: string }> {
  const area: Area = req.area.map(([x, y]) => ({ x: x * w - 0.5, y: y * h - 0.5 }));
  const model = req.model ?? 'turn';
  const span = Math.max(1e-3, req.to - req.from);
  const found: { t: number; M: number[]; like: number }[] = [];
  const out: { cutBefore?: number; cutAfter?: number; lostBefore?: number; lostAfter?: number } = {};
  let first: { g: Uint8Array; t: number } | null = null;
  let flat = false;
  /** Um lado: recebe os quadros na ordem em que devem ser seguidos. */
  const side = (back: boolean) => {
    let tr: SurfaceTracker | EdgeLineTracker | null = null;
    let small: Float32Array | null = null;
    let usual = 2;
    let last = 0;
    let stop = false;
    return {
      stopped: () => stop,
      push(data: Uint8Array, t: number): void {
        if (stop) return;
        const g = { w, h, data };
        const s = thumb(g);
        if (small) {
          const c = isCut(small, s, usual);
          if (c.cut) {
            stop = true;
            // O corte é o começo do quadro novo; para trás, o do último quadro desta cena.
            if (back) out.cutBefore = last;
            else out.cutAfter = t;
            return;
          }
          usual = usual * 0.8 + c.diff * 0.2;
        }
        small = s;
        const img = surfaceImage(g);
        if (!tr) {
          tr = model === 'edge' ? new EdgeLineTracker(img[0], [area[0].x, area[0].y], [area[1].x, area[1].y]) : new SurfaceTracker(img, area, model);
          if (tr.flat) flat = stop = true;
          else if (!back) found.push({ t, M: [1, 0, 0, 0, 1, 0, 0, 0, 1], like: 1 });
          last = t;
          return;
        }
        const r = tr.next(img);
        if (r) {
          found.push({ t, ...r });
          last = t;
        } else if (tr.lost >= SURFACE_GAP) {
          stop = true;
          if (back) out.lostBefore = last;
          else out.lostAfter = last;
        }
        progress(Math.min(0.99, back ? 1 - (t - req.from) / span : (t - req.t0) / span));
      },
      end: () => {
        // O trecho acabou com o pedaço ainda sumido.
        if (tr && tr.lost && !stop) {
          if (back) out.lostBefore = last;
          else out.lostAfter = last;
        }
      },
    };
  };
  const ahead = side(false);
  let proc: ChildProcess | null = null;
  const track = (p: ChildProcess) => {
    proc = p;
    onProc(p);
  };
  await readFrames(ffmpeg, { path: req.path, from: req.t0, to: req.to }, w, h, track, (g, t) => {
    first ??= { g, t };
    ahead.push(g, t);
    if (ahead.stopped()) proc?.kill('SIGKILL');
  });
  if (!first) return { error: 'Não consegui ler o quadro marcado deste vídeo.' };
  if (flat && model === 'edge') return { error: 'Não achei uma borda aí. Arraste de uma ponta à outra de uma borda reta que apareça bem (a beirada do celular, da mesa, da porta).' };
  if (flat) return { error: 'Este pedaço é liso demais para seguir. Marque um lugar com desenho: uma borda, uma dobra da roupa, uma placa.' };
  ahead.end();
  const start = first as { g: Uint8Array; t: number };
  const behind = side(true);
  behind.push(start.g, start.t);
  for (let end = start.t; end > req.from + 1e-4 && !behind.stopped(); ) {
    const from = Math.max(req.from, end - BACK_CHUNK);
    const chunk: { g: Uint8Array; t: number }[] = [];
    await readFrames(ffmpeg, { path: req.path, from, to: end }, w, h, track, (g, t) => {
      if (t < end - 1e-4) chunk.push({ g, t });
    });
    for (const f of chunk.reverse()) behind.push(f.g, f.t);
    if (!chunk.length) break;
    end = Math.min(from, chunk.at(-1)!.t);
  }
  behind.end();
  found.sort((a, b) => a.t - b.t);
  if (found.length < 2 && model === 'edge') return { error: 'Não achei esta borda nos outros quadros. Marque num quadro em que ela aparece inteira e bem nítida.' };
  if (found.length < 2) return { error: 'Não achei este pedaço nos outros quadros. Marque um lugar um pouco maior, com mais desenho.' };
  progress(1);
  // Do pixel analisado para larguras do vídeo, a partir do meio dele.
  const fy = (h * req.width) / (w * req.height);
  const toPx = [w, 0, w / 2 - 0.5, 0, w * fy, h / 2 - 0.5, 0, 0, 1];
  const toUnit = inv33(toPx)!;
  const xs = req.area.map((q) => q[0]);
  const ys = req.area.map((q) => q[1]);
  const middle: [number, number] = [r((Math.min(...xs) + Math.max(...xs)) / 2 - 0.5, 6), r((((Math.min(...ys) + Math.max(...ys)) / 2 - 0.5) * req.height) / req.width, 6)];
  const m = found.map((f) => {
    const q = mul33(mul33(toUnit, f.M), toPx);
    const k = q[8] || 1;
    return [q[0], q[1], 0, q[2], q[3], q[4], 0, q[5], q[6], q[7], 0, q[8]].map((v) => r(v / k, 7));
  });
  const edge = model === 'edge' ? { edge: req.area.slice(0, 2).map(([x, y]) => [r(x - 0.5, 6), r(((y - 0.5) * req.height) / req.width, 6)]) as SolveResult['edge'] } : {};
  return { kind: 'surface', ...edge, t: found.map((f) => r(f.t, 9)), m, focal: PLANE_FOCAL, t0: r(start.t, 9), miss: 0, orbit: 0, points: [], center: middle, like: found.map((f) => r(f.like, 3)), ...Object.fromEntries(Object.entries(out).map(([k, v]) => [k, r(v as number, 9)])) };
}
