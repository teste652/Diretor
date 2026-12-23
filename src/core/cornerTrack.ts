// Prender pelos 4 cantos, quadro a quadro: os números já vêm prontos num arquivo (uma simulação ou um rastreio feito
// fora do app) e a camada passa EXATAMENTE por eles, sem keyframe e sem suavizar.
//
// Aqui fica a leitura do arquivo (JSON ou CSV) e a conta que vira cada quadro numa superfície do Prender no 3D do vídeo
// (src/core/glue.ts, um 3D do tipo "plane" com `corners`). Os cantos viram números do vídeo, não da tela: se o zoom ou
// a posição do clipe mudar depois, a camada vai junto.

import { type SolveData, type VideoPlace, toVideo, videoPlace } from './glue';
import type { MediaItem, Project, VideoClip } from './model';
import { PLANE_FOCAL } from './solve3d';
import { toSource } from './speed';

type Pt = [number, number];

/** Os 4 cantos num instante: cima à esquerda, cima à direita, baixo à direita, baixo à esquerda (px do projeto). */
export interface CornerFrame {
  /** Segundos da linha do tempo. */
  time: number;
  points: Pt[];
}

/** Uma linha curva na tela: cada coluna x da imagem sobe `arc`·4u(1−u) px, com u de 0 em `a` a 1 em `b`. */
export interface CornerLine {
  a: Pt;
  b: Pt;
  arc: number;
}

export interface CornerFile {
  /** Uma camada (uma palavra) por nome; sem nome no arquivo, uma só com o nome "". */
  tracks: { name: string; frames: CornerFrame[] }[];
  /** A linha de cada instante (s, arredondado a 0,1 ms), a mesma para as camadas que a usam. */
  lines: Map<number, CornerLine>;
}

const MAX_FRAMES = 20_000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPt = (v: unknown): v is Pt => Array.isArray(v) && v.length === 2 && v.every(num);
const isQuad = (v: unknown): v is Pt[] => Array.isArray(v) && v.length === 4 && v.every(isPt);
const lineKey = (t: number) => Math.round(t * 1e4);
const first = (o: Record<string, unknown>, ...names: string[]) => names.map((n) => o[n]).find((v) => v !== undefined);

/**
 * A ordem dos cantos no arquivo. "top": cima à esquerda, cima à direita, baixo à direita, baixo à esquerda; "foot":
 * pé esquerdo, pé direito, topo direito, topo esquerdo. Sem dizer, sai dos números (o topo é o lado mais alto na tela).
 */
export type CornerOrder = 'top' | 'foot';

function ordered(frames: CornerFrame[], order: CornerOrder | undefined): CornerFrame[] {
  const foot = order ? order === 'foot' : frames.filter(({ points: q }) => q[0][1] + q[1][1] > q[2][1] + q[3][1]).length > frames.length / 2;
  return foot ? frames.map((f) => ({ ...f, points: [f.points[3], f.points[2], f.points[1], f.points[0]] })) : frames;
}

/**
 * Lê o arquivo. JSON: a lista de quadros (direta, ou em "quadros"/"frames"), cada um com "t" (ou "time") em segundos da
 * linha do tempo e "cantos" (ou "corners"/"points"): os 4 pontos [x, y], ou um objeto {nome: 4 pontos} com várias
 * camadas; "linha" (ou "line") opcional, {"a":[x,y],"b":[x,y],"arco":px}. CSV: t,x1,y1,x2,y2,x3,y3,x4,y4 por linha.
 */
export function parseCorners(text: string, order?: CornerOrder): CornerFile | { error: string } {
  const src = text.replace(/^\uFEFF/, '').trim();
  if (!src) return { error: 'O arquivo está vazio.' };
  const by = new Map<string, CornerFrame[]>();
  const lines: CornerFile['lines'] = new Map();
  const add = (name: string, time: number, points: Pt[]) => {
    const list = by.get(name) ?? [];
    by.set(name, list);
    list.push({ time, points });
  };
  if (/^[[{]/.test(src)) {
    let json: unknown;
    try {
      json = JSON.parse(src);
    } catch (e) {
      return { error: `O JSON não abriu: ${e instanceof Error ? e.message : String(e)}` };
    }
    const rows = Array.isArray(json) ? json : isObj(json) ? first(json, 'quadros', 'frames') : null;
    if (!Array.isArray(rows)) return { error: 'O JSON precisa da lista "quadros" (ou "frames").' };
    if (rows.length > MAX_FRAMES) return { error: `Quadros demais (até ${MAX_FRAMES}).` };
    for (const [i, r] of rows.entries()) {
      const time = isObj(r) ? first(r, 't', 'time') : undefined;
      if (!isObj(r) || !num(time)) return { error: `Quadro ${i}: falta o tempo "t" (segundos da linha do tempo).` };
      const q = first(r, 'cantos', 'corners', 'points');
      if (isQuad(q)) add('', time, q);
      else if (isObj(q)) {
        for (const [name, pts] of Object.entries(q)) {
          if (!isQuad(pts)) return { error: `Quadro ${i}, "${name}": são 4 cantos [x, y].` };
          add(name, time, pts);
        }
      } else if (q !== undefined && q !== null) return { error: `Quadro ${i}: "cantos" são 4 pontos [x, y], ou {"nome": 4 pontos}.` };
      const l = first(r, 'linha', 'line');
      if (l === undefined || l === null) continue;
      const arc = isObj(l) ? first(l, 'arco', 'arc') : undefined;
      if (!isObj(l) || !isPt(l.a) || !isPt(l.b) || !num(arc)) return { error: `Quadro ${i}: "linha" é {"a":[x,y],"b":[x,y],"arco":px}.` };
      lines.set(lineKey(time), { a: l.a, b: l.b, arc });
    }
  } else {
    const rows = src.split(/\r?\n/).filter((l) => l.trim());
    if (rows.length > MAX_FRAMES) return { error: `Quadros demais (até ${MAX_FRAMES}).` };
    // No CSV do Excel em português, ";" separa e a vírgula é a decimal.
    const cells = (l: string) => (l.includes(';') ? l.split(';').map((v) => v.replace(',', '.')) : l.split(/[,\t]/)).map((v) => (v.trim() ? Number(v) : NaN));
    for (const [i, l] of rows.entries()) {
      const v = cells(l);
      if (v.length >= 9 && v.slice(0, 9).every(Number.isFinite)) add('', v[0], [[v[1], v[2]], [v[3], v[4]], [v[5], v[6]], [v[7], v[8]]]);
      else if (i > 0) return { error: `Linha ${i + 1} do CSV: são 9 números (t,x1,y1,x2,y2,x3,y3,x4,y4).` };
    }
  }
  if (!by.size) return { error: 'Não achei nenhum quadro com 4 cantos no arquivo.' };
  return { tracks: [...by].map(([name, frames]) => ({ name, frames: ordered([...frames].sort((a, b) => a.time - b.time), order) })), lines };
}

/** A homografia (3×3, linhas primeiro) que leva o retângulo `w`×`h`, com o meio na origem, para os 4 cantos `q`. */
function rectTo(q: Pt[], w: number, h: number): number[] {
  // Do quadrado de 0 a 1 para o quadrilátero (a conta fechada de Heckbert), e do retângulo para o quadrado.
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const k = (dx1 * sy - sx * dy1) / det;
  const H = [x1 - x0 + g * x1, x3 - x0 + k * x3, x0, y1 - y0 + g * y1, y3 - y0 + k * y3, y0, g, k, 1];
  return [0, 1, 2].flatMap((r) => [H[r * 3] / w, H[r * 3 + 1] / h, H[r * 3 + 2] + (H[r * 3] + H[r * 3 + 1]) / 2]);
}

/** O quadrilátero é convexo e não está espelhado nem virado do avesso? (px, y para baixo) */
function convex(q: Pt[]): boolean {
  return q.every((a, i) => {
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 1e-6;
  });
}

/**
 * A lente (em larguras do vídeo) que explica os cantos: a superfície é um retângulo que gira na frente da câmera, então
 * os dois lados dela continuam perpendiculares e com a mesma proporção em todos os quadros. É o que dá a profundidade de
 * uma letra com volume. Sem giro que baste para saber, a suposta (PLANE_FOCAL).
 */
export function cornerLens(rows: { H: number[]; area: number }[]): number {
  const cost = (f: number) => {
    let sum = 0;
    let all = 0;
    const ratio: [number, number][] = [];
    for (const { H, area } of rows) {
      const x = [H[0] / f, H[3] / f, H[6]];
      const y = [H[1] / f, H[4] / f, H[7]];
      const [lx, ly] = [Math.hypot(...x), Math.hypot(...y)];
      const c = (x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) / (lx * ly);
      const k = Math.sqrt(area);
      sum += k * c * c;
      all += k;
      ratio.push([Math.log(lx / ly), k]);
    }
    const mean = ratio.reduce((s, [r, k]) => s + r * k, 0) / all;
    return (sum + ratio.reduce((s, [r, k]) => s + k * (r - mean) ** 2, 0)) / all;
  };
  const base = cost(PLANE_FOCAL);
  let best = PLANE_FOCAL;
  let least = base;
  let most = base;
  for (let f = 0.4; f < 12; f *= 1.02) {
    const c = cost(f);
    if (c < least) [best, least] = [f, c];
    most = Math.max(most, c);
  }
  // Todas as lentes explicam quase igual (ela não gira): não dá para saber.
  return most < 1e-4 || least > most * 0.5 || best < 0.41 || best > 11.5 ? PLANE_FOCAL : best;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Os cantos de uma camada, presos no vídeo `v`: um 3D "plane" que o glue3d usa sem precisar de marcas. */
export function solveCorners(p: Project, v: VideoClip, id: string, frames: CornerFrame[], lines?: CornerFile['lines']): SolveData | { error: string } {
  const media = p.media.find((m) => m.id === v.mediaId) as MediaItem | undefined;
  if (!media || !(media.width > 0)) return { error: 'O arquivo deste vídeo não está no projeto.' };
  const fps = p.settings.fps;
  const rows: { src: number; q: Pt[]; area: number; line: [number, number, number] | null; place: VideoPlace }[] = [];
  for (const f of frames) {
    // O tempo escrito com poucas casas (30,1833) é o do quadro (30,18333…).
    const grid = Math.round(f.time * fps) / fps;
    const time = Math.abs(grid - f.time) < 0.0015 ? grid : f.time;
    if (time < v.start - 1e-3 || time > v.start + v.duration - 1e-4) continue;
    if (!convex(f.points)) return { error: `Em ${f.time} s os 4 cantos não formam uma superfície de frente (confira a ordem: order "top" ou "foot").` };
    const place = videoPlace(p, v, time);
    if (!place) return { error: 'O vídeo não aparece nesse instante.' };
    const src = toSource(v, time);
    const last = rows.at(-1);
    if (last && src <= last.src + 1e-6) continue;
    const q = f.points.map((c) => toVideo(p, place, c));
    const [a, b, c, d] = q;
    const l = lines?.get(lineKey(f.time));
    rows.push({
      src,
      q,
      area: Math.abs((c[0] - a[0]) * (d[1] - b[1]) - (c[1] - a[1]) * (d[0] - b[0])) / 2,
      line: l ? [toVideo(p, place, l.a)[0], toVideo(p, place, l.b)[0], l.arc / place.w] : null,
      place,
    });
  }
  if (!rows.length) return { error: 'Nenhum quadro do arquivo cai dentro deste vídeo na linha do tempo ("t" é o tempo do projeto, em segundos).' };
  // O quadro em que ela aparece maior: nele, tamanho 1 é o tamanho da tela (a imagem do texto sai nítida em todos).
  const ref = rows.reduce((m, r) => (r.area > m.area ? r : m));
  const [a, b, c, d] = ref.q;
  const w = (dist(a, b) + dist(d, c)) / 2;
  const h = (dist(a, d) + dist(b, c)) / 2;
  // A escala da homografia é livre: a distância do meio sai do tamanho dos lados, já com a lente.
  const Hs = rows.map((r) => ({ H: rectTo(r.q, w, h), area: r.area }));
  const f = cornerLens(Hs);
  const side = (H: number[]) => Math.sqrt(Math.hypot(H[0] / f, H[3] / f, H[6]) * Math.hypot(H[1] / f, H[4] / f, H[7])) / H[8];
  const side0 = side(Hs[rows.indexOf(ref)].H);
  const m = Hs.map(({ H: H0 }) => {
    const s = side0 / side(H0) / H0[8];
    const H = H0.map((x) => x * s);
    // A direção para fora da superfície, com a lente suposta.
    const x = [H[0] / f, H[3] / f, H[6]];
    const y = [H[1] / f, H[4] / f, H[7]];
    const n = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    const k = Math.sqrt(Math.hypot(...x) * Math.hypot(...y)) / (Math.hypot(...n) || 1);
    return [H[0], H[1], n[0] * k * f, H[2], H[3], H[4], n[1] * k * f, H[5], H[6], H[7], n[2] * k, H[8]];
  });
  return {
    id,
    mediaId: v.mediaId,
    kind: 'plane',
    t: rows.map((r) => r.src),
    m,
    focal: f,
    t0: ref.src,
    miss: 0,
    orbit: 0,
    corners: [w, h],
    ...(rows.some((r) => r.line) ? { line: rows.map((r) => r.line) } : {}),
    points: [],
  };
}
