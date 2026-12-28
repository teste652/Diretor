// Separar do fundo, a parte pesada: acha o objeto (ou o céu) com uma IA pequena, faz a borda fina pela cor da foto e grava
// o objeto (PNG transparente) e o fundo completado. Roda uma foto por vez no processo à parte (cutoutWorker.ts), que fecha
// no fim e devolve toda a memória.
//
// As duas IAs, medidas numa foto de 1188×2112 com 2 linhas de processamento:
//   - MobileSAM (Apache 2.0; os arquivos ONNX são da conversão do Acly, MIT), 45 MB: aponta um lugar e ela acha o que é.
//     Serve para o céu e para os cliques. Pico de uns 490 MB, 1 s.
//   - IS-Net general use (Apache 2.0, na conversão do rembg), 179 MB: acha o objeto principal sozinha. Pico de uns 870 MB, 1,5 s.
// O BiRefNet lite passou de 6 GB na mesma foto: não cabe num notebook de 8 GB.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { cutObject, distanceTo, fillBehind, paintStrokes, refineMatte, stretchMap, toPlanes, tuneEdge } from '../core/separateMatte';
import type { SeparatePoint, SeparateSpec } from '../core/separateSpec';
import { type Ort, readRgb, writeImage } from './cutoutStill';

export interface SeparateJob {
  separate: true;
  ffmpeg: string;
  path: string;
  spec: SeparateSpec;
  /** Os modelos; null no de mentira dos testes (o fundo é a cor do canto de cima). */
  models: { encoder: string; decoder: string; object: string | null } | null;
  /** Onde fica o mapa da IA: mexer só na borda ou no pincel não roda a IA de novo. */
  map: string;
  object: string;
  back: string;
}
export interface SeparateDone {
  found: 'sky' | 'object' | 'click';
  width: number;
  height: number;
  /** Quanto da foto é objeto (0 a 1). */
  share: number;
}
/** O Automático não achou céu e a outra IA ainda não foi baixada. */
export const NEEDS_OBJECT = 'precisa-da-ia-do-objeto';

/** Lado maior do recorte (px): de sobra para um vídeo de 1920 com zoom. */
export const SEPARATE_SIDE = 2400;
const LONG = 1024;
const RUN = { executionProviders: ['cpu'], enableCpuMemArena: false, enableMemPattern: false, intraOpNumThreads: 2 };

interface Mapped {
  w: number;
  h: number;
  /** 1: objeto. */
  data: Float32Array;
  found: SeparateDone['found'];
  /** Até onde o mapa pode errar a borda, em parte do lado maior. */
  slack: number;
}

const scaled = (ffmpeg: string, path: string, w: number, h: number) =>
  new Promise<Buffer>((resolve, reject) =>
    execFile(ffmpeg, ['-v', 'error', '-i', path, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=bilinear,format=rgb24`, '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: w * h * 3 + 1000, windowsHide: true }, (err, out) =>
      err || out.length < w * h * 3 ? reject(new Error('não consegui abrir esta foto')) : resolve(out),
    ),
  );

/** Pontos no alto da foto que têm a mesma cor (o céu, uma parede): os que caem num mastro ou num galho ficam de fora. */
function topPoints(rgb: Uint8Array, w: number, h: number): [number, number][] {
  const y = Math.round(h * 0.05);
  const at = [0.08, 0.25, 0.42, 0.58, 0.75, 0.92].map((x) => {
    const c = [0, 0, 0];
    let n = 0;
    for (let j = -4; j <= 4; j++)
      for (let i = -4; i <= 4; i++, n++) {
        const o = (Math.min(h - 1, Math.max(0, y + j)) * w + Math.min(w - 1, Math.max(0, Math.round(x * w) + i))) * 3;
        for (let k = 0; k < 3; k++) c[k] += rgb[o + k];
      }
    return { x, c: c.map((v) => v / n) };
  });
  const mid = [0, 1, 2].map((k) => at.map((p) => p.c[k]).sort((a, b) => a - b)[3]);
  const off = (c: number[]) => Math.max(...c.map((v, k) => Math.abs(v - mid[k])));
  const kept = at.filter((p) => off(p.c) < 45);
  const pick = kept.length > 3 ? [kept[0], kept[kept.length >> 1], kept[kept.length - 1]] : kept;
  return pick.map((p) => [p.x, y / h]);
}

/** O mapa do alto da foto é mesmo um céu (ou uma parede lisa)? Ele pega o alto quase todo, sobra foto e é liso. */
function looksLikeSky(sky: Float32Array, rgb: Uint8Array, w: number, h: number): boolean {
  let top = 0;
  for (let x = 0; x < w; x++) if (sky[Math.round(h * 0.02) * w + x] > 0.5) top++;
  let [n, rough] = [0, 0];
  for (let y = 1; y < h; y++)
    for (let x = 1; x < w; x++) {
      const i = y * w + x;
      if (!(sky[i] > 0.5 && sky[i - 1] > 0.5 && sky[i - w] > 0.5)) continue;
      n++;
      rough += Math.abs(rgb[i * 3 + 1] - rgb[(i - 1) * 3 + 1]) + Math.abs(rgb[i * 3 + 1] - rgb[(i - w) * 3 + 1]);
    }
  const share = n / (w * h);
  return top > w * 0.5 && share > 0.06 && share < 0.93 && rough / n < 8;
}

/** Fecha os vãos finos entre as partes que valem `v` (engorda `r` px e emagrece de volta). */
function closeSeams(map: Float32Array, w: number, h: number, v: 0 | 1, r: number): void {
  const out = distanceTo((i) => map[i] === v, w, h);
  const back = distanceTo((i) => out[i] > r, w, h);
  for (let i = 0; i < map.length; i++) if (back[i] > r) map[i] = v;
}

/** O meio do maior pedaço liso que encosta no céu achado e tem quase a cor dele ali (null: não há). */
function restOfSky(sky: Float32Array, rgb: Uint8Array, w: number, h: number): [number, number] | null {
  const n = w * h;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  let [head, tail] = [0, 0];
  for (let i = 0; i < n; i++) if (sky[i]) (seen[i] = 1), (queue[tail++] = i);
  const start = tail;
  // A média de 5 pontos em cruz tira o granulado da foto.
  const at = (i: number, k: number) => {
    const j = Math.min(n - w - 1, Math.max(w, i));
    return (rgb[i * 3 + k] + rgb[(j - 1) * 3 + k] + rgb[(j + 1) * 3 + k] + rgb[(j - w) * 3 + k] + rgb[(j + w) * 3 + k]) / 5;
  };
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= n || seen[j]) continue;
      if (Math.abs(at(i, 0) - at(j, 0)) + Math.abs(at(i, 1) - at(j, 1)) + Math.abs(at(i, 2) - at(j, 2)) > 7) continue;
      seen[j] = 1;
      queue[tail++] = j;
    }
  }
  if (tail - start < n * 0.01) return null;
  const more = Float32Array.from(seen, (v, i) => (v && !sky[i] ? 1 : 0));
  const deep = distanceTo((i) => !more[i], w, h);
  let best = 0;
  for (let i = 1; i < n; i++) if (deep[i] > deep[best]) best = i;
  return deep[best] < w * 0.02 ? null : [(best % w) / w, Math.floor(best / w) / h];
}

async function findObject(ort: Ort, job: SeparateJob, w0: number, h0: number): Promise<Mapped> {
  const { spec } = job;
  const k = LONG / Math.max(w0, h0);
  const [w, h] = [Math.max(16, Math.round(w0 * k)), Math.max(16, Math.round(h0 * k))];
  if (!job.models) {
    const rgb = await scaled(job.ffmpeg, job.path, w, h);
    const data = Float32Array.from({ length: w * h }, (_, i) => (Math.max(...[0, 1, 2].map((c) => Math.abs(rgb[i * 3 + c] - rgb[c]))) > 40 ? 1 : 0));
    return { w, h, data, found: spec.what === 'click' ? 'click' : spec.what === 'object' ? 'object' : 'sky', slack: 1 / 130 };
  }
  if (spec.what !== 'object') {
    const rgb = await scaled(job.ffmpeg, job.path, w, h);
    const encoder = await ort.InferenceSession.create(job.models.encoder, RUN);
    let seen;
    try {
      seen = await encoder.run({ input_image: new ort.Tensor('float32', Float32Array.from(rgb), [h, w, 3]) });
    } finally {
      await encoder.release();
    }
    const decoder = await ort.InferenceSession.create(job.models.decoder, RUN);
    /** O que está nos pontos `on` (e não nos `off`): positivo dentro. */
    const segment = async (points: SeparatePoint[]): Promise<Float32Array> => {
      const n = points.length + 1;
      const out = await decoder.run({
        ...seen,
        point_coords: new ort.Tensor('float32', new Float32Array([...points.flatMap((p) => [p[0] * w, p[1] * h]), 0, 0]), [1, n, 2]),
        point_labels: new ort.Tensor('float32', new Float32Array([...points.map((p) => (p[2] ? 1 : 0)), -1]), [1, n]),
        mask_input: new ort.Tensor('float32', new Float32Array(65536), [1, 1, 256, 256]),
        has_mask_input: new ort.Tensor('float32', new Float32Array([0]), [1]),
        orig_im_size: new ort.Tensor('float32', new Float32Array([h, w]), [2]),
      });
      const score = [...(out.iou_predictions.data as Float32Array)];
      const best = score.indexOf(Math.max(...score));
      return (out.masks.data as Float32Array).slice(best * w * h, (best + 1) * w * h);
    };
    try {
      if (spec.what === 'click') {
        // Cada clique acrescenta o que está debaixo dele; os do fundo seguram a borda. Só cliques no fundo: o objeto é o resto.
        const on = spec.points.some((p) => p[2]);
        const off = on ? spec.points.filter((p) => !p[2]) : [];
        const data = new Float32Array(w * h).fill(on ? 0 : 1);
        for (const [x, y, object] of spec.points) {
          if (on && !object) continue;
          const m = await segment([[x, y, true], ...off]);
          for (let i = 0; i < m.length; i++) if (m[i] > 0) data[i] = on ? 1 : 0;
        }
        // Dois pedaços vizinhos deixam um fio entre eles: fecha o que tem até uns 8 px.
        if (spec.points.length > 1) closeSeams(data, w, h, on ? 1 : 0, 4);
        return { w, h, data, found: 'click', slack: 1 / 130 };
      }
      const tops = topPoints(rgb, w, h);
      const points = tops.map(([x, y]): SeparatePoint => [x, y, true]);
      const sky = points.length ? (await segment(points)).map((v) => (v > 0 ? 1 : 0)) : new Float32Array(w * h);
      // Um céu com nuvem às vezes sai em pedaços: o que continua dele, sem borda no meio, vira mais um ponto.
      for (let k = 0; k < 4 && points.length; k++) {
        const more = restOfSky(sky, rgb, w, h);
        if (!more) break;
        const m = await segment([[more[0], more[1], true]]);
        for (let i = 0; i < m.length; i++) if (m[i] > 0) sky[i] = 1;
      }
      if (spec.what === 'sky' || looksLikeSky(sky, rgb, w, h)) {
        if (!sky.some(Boolean)) throw new Error('não achei céu nem fundo liso no alto desta foto. Tente Objeto principal ou Clicar na foto');
        return { w, h, data: sky.map((v) => 1 - v), found: 'sky', slack: 1 / 130 };
      }
    } finally {
      await decoder.release();
    }
  }
  if (!job.models.object) throw new Error(NEEDS_OBJECT);
  const S = 1024;
  const rgb = await scaled(job.ffmpeg, job.path, S, S);
  const x = new Float32Array(S * S * 3);
  for (let i = 0; i < S * S; i++) for (let c = 0; c < 3; c++) x[S * S * c + i] = rgb[i * 3 + c] / 255 - 0.5;
  const session = await ort.InferenceSession.create(job.models.object, RUN);
  try {
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, S, S]) }, [session.outputNames[0]]);
    const raw = out[session.outputNames[0]].data as Float32Array;
    let [lo, hi] = [Infinity, -Infinity];
    for (const v of raw) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    // Sem nada que se destaque, o mapa inteiro fica fraco: melhor dizer do que devolver um borrão.
    if (hi < 0.35) throw new Error('não achei um objeto que se destaque nesta foto. Tente Clicar na foto');
    return { w: S, h: S, data: Float32Array.from(raw, (v) => (v - lo) / (hi - lo)), found: 'object', slack: 1 / 220 };
  } finally {
    await session.release();
  }
}

/** O mapa guardado: uma linha de cabeçalho e um byte por ponto. */
function readMap(file: string): Mapped | null {
  if (!existsSync(file)) return null;
  const b = readFileSync(file);
  const end = b.indexOf(10);
  try {
    const { w, h, found, slack } = JSON.parse(b.subarray(0, end).toString()) as Mapped;
    const px = b.subarray(end + 1);
    return px.length === w * h ? { w, h, found, slack, data: Float32Array.from(px, (v) => v / 255) } : null;
  } catch {
    return null;
  }
}
function keepMap(file: string, m: Mapped): void {
  mkdirSync(dirname(file), { recursive: true });
  const { w, h, found, slack } = m;
  writeFileSync(file, Buffer.concat([Buffer.from(`${JSON.stringify({ w, h, found, slack })}\n`), Buffer.from(Uint8Array.from(m.data, (v) => Math.round(v * 255)))]));
}

export async function runSeparate(ort: Ort, job: SeparateJob): Promise<SeparateDone> {
  const { spec } = job;
  const { w, h, rgb } = await readRgb(job.ffmpeg, job.path, SEPARATE_SIDE);
  let map = readMap(job.map);
  if (!map) keepMap(job.map, (map = await findObject(ort, job, w, h)));
  const n = w * h;
  const long = Math.max(w, h);
  const prob = stretchMap(map.data, map.w, map.h, w, h);
  // O pincel entra antes (a borda se acerta em volta dele) e depois (dentro dele vale o que a pessoa disse).
  paintStrokes(prob, w, h, spec.strokes);
  let alpha = refineMatte(toPlanes(rgb, n), prob, w, h, Math.max(3, Math.round(long * map.slack)), spec.holes);
  paintStrokes(alpha, w, h, spec.strokes);
  alpha = tuneEdge(alpha, w, h, spec.grow, spec.soft);
  let share = 0;
  for (const a of alpha) share += a / n;
  if (share < 0.002) throw new Error('não sobrou objeto nenhum. Tente Clicar na foto ou pinte com o pincel');
  if (share > 0.998) throw new Error('não achei o fundo desta foto. Tente Clicar na foto ou pinte com o pincel');
  await writeImage(job.ffmpeg, cutObject(rgb, alpha, w, h, spec.clean), 'rgba', w, h, job.object);
  if (spec.fill) await writeImage(job.ffmpeg, fillBehind(rgb, alpha, w, h, Math.max(3, Math.round(long / 300))), 'rgb24', w, h, job.back);
  return { found: map.found, width: w, height: h, share };
}
