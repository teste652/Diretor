// Pincel do recorte automático: traços que dizem "é pessoa" ou "é fundo" onde a IA errou (a manga da cor da parede, o
// vão da alça da mochila). Cada traço vale num trecho do vídeo e, seguindo o movimento, anda com o pedaço da imagem em
// que foi pintado (o caminho vem do seguidor de src/core/surface.ts).
//
// Tudo é guardado em larguras do vídeo, a partir do meio dele, e em tempo do arquivo: zoom, posição, velocidade e corte
// do clipe podem mudar depois sem tirar o traço do lugar.

import { settled } from './attach';
import { type SceneSolve, frameIndex, solveStore, toVideo, videoPlace } from './glue';
import type { TuneColor } from './cutoutTune';
import { type Project, type VideoClip, findClip, in3D } from './model';
import { sourceEnd, toSource } from './speed';
import { inv33, mul33 } from './surface';

export interface PaintStroke {
  id: string;
  mode: 'person' | 'back';
  /** Os pontos do traço no quadro pintado (larguras do vídeo, a partir do meio). */
  pts: [number, number][];
  /** Largura do pincel (larguras do vídeo). */
  size: number;
  /** Borda macia, 0 a 100% do pincel. */
  soft: number;
  /** Só o que tem esta cor debaixo do traço (a moldura escura do para-brisa, o fio de cabelo). Sem ela, o traço todo. */
  pick?: TuneColor;
  /** O quadro pintado e o trecho em que o traço vale (s, no arquivo). Sem trecho, o clipe todo. */
  src: number;
  from?: number;
  to?: number;
  /** Seguindo o movimento: em cada quadro, a conta [a b c; d e f] que leva do quadro pintado para ele. */
  path?: { t: number[]; m: [number, number, number, number, number, number][] };
}

export const PAINT_MAX = 60;
const POINTS_MAX = 400;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

const HEX = /^#[0-9a-f]{6}$/i;
const okPick = (v: unknown): v is TuneColor => !!v && typeof v === 'object' && typeof (v as TuneColor).color === 'string' && HEX.test((v as TuneColor).color);
const tidyPick = (v: Partial<TuneColor> & { color: string }): TuneColor => ({ color: v.color.toLowerCase(), tol: Math.round(Math.min(100, Math.max(1, isNum(v.tol) ? v.tol : 25))) });

/** Arruma o que veio do projeto (undefined: nenhum traço). */
export function normalizePaint(v: unknown): PaintStroke[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: PaintStroke[] = [];
  for (const o of v as Partial<PaintStroke>[]) {
    if (!o || typeof o !== 'object' || typeof o.id !== 'string' || (o.mode !== 'person' && o.mode !== 'back') || !isNum(o.size) || !isNum(o.src) || !Array.isArray(o.pts)) continue;
    const pts = o.pts.filter((q) => Array.isArray(q) && isNum(q[0]) && isNum(q[1])).slice(0, POINTS_MAX);
    if (!pts.length) continue;
    const path = o.path;
    const ok = !!path && Array.isArray(path.t) && path.t.length > 0 && path.t.every(isNum) && Array.isArray(path.m) && path.m.length === path.t.length && path.m.every((m) => Array.isArray(m) && m.length === 6 && m.every(isNum));
    out.push({
      id: o.id,
      mode: o.mode,
      pts,
      size: Math.min(1, Math.max(0.0005, o.size)),
      soft: isNum(o.soft) ? Math.min(100, Math.max(0, o.soft)) : 0,
      ...(okPick(o.pick) ? { pick: tidyPick(o.pick) } : {}),
      src: o.src,
      ...(isNum(o.from) ? { from: o.from } : {}),
      ...(isNum(o.to) ? { to: o.to } : {}),
      ...(ok ? { path } : {}),
    });
    if (out.length >= PAINT_MAX) break;
  }
  return out.length ? out : undefined;
}

/** Metade do quadro mais lento que se usa (24 q/s): o traço de "só este quadro" vale só no quadro dele. */
const EDGE = 1e-3;
export const paintOn = (s: PaintStroke, src: number): boolean => src >= (s.from ?? -Infinity) - EDGE && src <= (s.to ?? Infinity) + EDGE;

/** Onde os pontos do traço estão no quadro `src`, e quanto o pincel cresceu. */
export function paintAt(s: PaintStroke, src: number): { pts: [number, number][]; k: number } {
  if (!s.path) return { pts: s.pts, k: 1 };
  const [a, b, c, d, e, f] = s.path.m[frameIndex(s.path, src)];
  return { pts: s.pts.map(([x, y]) => [a * x + b * y + c, d * x + e * y + f]), k: Math.sqrt(Math.abs(a * e - b * d)) || 1 };
}

/** O caminho do pedaço seguido, contado a partir do quadro pintado. null: o seguidor não passou por ele. */
export function paintPath(s: Pick<SceneSolve, 't' | 'm'>, src: number): PaintStroke['path'] | null {
  const step = s.t.length > 1 ? s.t[1] - s.t[0] : 0.05;
  if (!s.t.length || src < s.t[0] - step || src > s.t.at(-1)! + step) return null;
  const flat = (m: number[]) => [m[0], m[1], m[3], m[4], m[5], m[7], m[8], m[9], m[11]];
  const back = inv33(flat(s.m[frameIndex(s, src)]));
  if (!back) return null;
  return {
    t: s.t,
    m: s.m.map((q) => {
      const m = mul33(flat(q), back);
      return m.slice(0, 6).map((v) => Math.round((v / m[8]) * 1e6) / 1e6) as [number, number, number, number, number, number];
    }),
  };
}

export type PaintOp = {
  op: 'paintCutout';
  clipId: string;
  /** Um traço que já existe (sem ele, um novo). */
  id?: string;
  mode?: 'person' | 'back';
  /** px do projeto, do canto de cima à esquerda, no instante `time` (s da linha do tempo). */
  points?: [number, number][];
  time?: number;
  /** px do vídeo final. */
  size?: number;
  soft?: number;
  /** Só esta cor debaixo do traço ({"color":"#rrggbb","tol"?: 1 a 100}); null: o traço todo. */
  pick?: { color: string; tol?: number } | null;
  /** s da linha do tempo; null: desde o começo (até o fim) do clipe. */
  from?: number | null;
  to?: number | null;
  /** O pedaço que o traço segue (track_point); null: parado. */
  solveId?: string | null;
  remove?: boolean;
};

/** Os traços do clipe depois da operação. */
export function planPaint(p: Project, o: PaintOp, id: string): { strokes: PaintStroke[] } | { error: string } {
  const c = findClip(p, o.clipId);
  if (c?.kind !== 'video') return { error: 'O pincel do recorte vale só para vídeo.' };
  if (!c.cutout) return { error: 'Ligue o recorte automático deste vídeo antes de pintar (cutout: true).' };
  const list = c.cutoutPaint ?? [];
  const old = o.id ? list.find((s) => s.id === o.id) : undefined;
  if (o.id && !old) return { error: `Não há traço "${o.id}" neste recorte (há: ${list.map((s) => s.id).join(', ') || 'nenhum'}).` };
  if (o.remove) return old ? { strokes: list.filter((s) => s !== old) } : { strokes: [] };
  if (!old && !o.points?.length) return { error: 'Falta points: por onde o pincel passa ([[x, y], ...] em px do projeto).' };
  if (!old && !o.mode) return { error: 'Falta mode: "person" (é pessoa) ou "back" (é fundo).' };
  if (!old && list.length >= PAINT_MAX) return { error: `Já há ${PAINT_MAX} traços neste recorte.` };
  if (in3D(c)) return { error: 'O vídeo está com o 3D ligado: desligue o 3D dele para pintar o recorte.' };
  const end = c.start + c.duration;
  const t = o.time ?? c.start;
  if (o.points && (t < c.start - 1e-6 || t > end + 1e-6)) return { error: 'time fica fora do clipe.' };
  const at = Math.min(end, Math.max(c.start, t));
  const q = videoPlace(p, settled(p, c, at).c, at);
  if (!q) return { error: 'O arquivo deste vídeo não está no projeto.' };
  const next: PaintStroke = old ? { ...old } : { id, mode: o.mode!, pts: [], size: 0, soft: 30, src: 0 };
  if (o.mode) next.mode = o.mode;
  if (o.points) {
    next.pts = thin(o.points.map((a) => toVideo(p, q, a))).map(([x, y]) => [r5(x), r5(y)]);
    next.src = r4(toSource(c, t));
    delete next.path;
  }
  if (o.size !== undefined || !old) next.size = r5((o.size ?? 20) / q.w);
  if (o.soft !== undefined) next.soft = Math.round(o.soft);
  if (o.pick === null) delete next.pick;
  else if (o.pick) next.pick = tidyPick(o.pick);
  const edge = (v: number | null | undefined, key: 'from' | 'to') => {
    if (v === undefined) return;
    if (v === null) delete next[key];
    else next[key] = r4(toSource(c, Math.min(end, Math.max(c.start, v))));
  };
  edge(o.from, 'from');
  edge(o.to, 'to');
  if (next.from !== undefined && next.to !== undefined && next.from > next.to) return { error: 'from tem de vir antes de to.' };
  if (o.solveId === null) delete next.path;
  else if (o.solveId) {
    const s = solveStore.get(o.solveId);
    if (!s) return { error: `O caminho "${o.solveId}" não existe mais: use track_point de novo.` };
    if (s.mediaId !== c.mediaId) return { error: 'Este caminho é de outro vídeo.' };
    if (s.kind !== 'surface') return { error: 'Para seguir, use o solveId do track_point.' };
    const path = paintPath(s, next.src);
    if (!path) return { error: 'O caminho não passa pelo quadro pintado.' };
    // Só os quadros em que o traço vale; onde o pedaço some ou a cena muda, o traço para.
    const a = Math.max(next.from ?? Math.min(c.in, path.t[0]), path.t[0]);
    const b = Math.min(next.to ?? Math.max(sourceEnd(c), path.t.at(-1)!), path.t.at(-1)!);
    const keep = path.t.map((v, i) => [v, i] as const).filter(([v]) => v >= a - 0.05 && v <= b + 0.05);
    next.path = { t: keep.map(([v]) => v), m: keep.map(([, i]) => path.m[i]) };
    next.from = r4(a);
    next.to = r4(b);
  }
  return { strokes: old ? list.map((s) => (s === old ? next : s)) : [...list, next] };
}

/** Tira os pontos que não mudam o traço (até 0,02% da largura do vídeo). */
function thin(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a];
    const dx = pts[b][0] - ax;
    const dy = pts[b][1] - ay;
    const l2 = dx * dx + dy * dy;
    let far = 0.0002;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const u = l2 ? Math.min(1, Math.max(0, ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / l2)) : 0;
      const d = Math.hypot(pts[i][0] - ax - u * dx, pts[i][1] - ay - u * dy);
      if (d > far) [far, at] = [d, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  const out = pts.filter((_, i) => keep[i]);
  const step = Math.ceil(out.length / POINTS_MAX);
  return step > 1 ? out.filter((_, i) => i % step === 0 || i === out.length - 1) : out;
}

/** A área (px do projeto) que o seguidor olha em volta do traço: o traço com uma folga, e nunca pequena demais. */
export function paintArea(p: Project, c: VideoClip, points: readonly (readonly [number, number])[], size: number, t: number): [number, number][] | null {
  const q = videoPlace(p, c, t);
  if (!q) return null;
  const xs = points.map((a) => a[0]);
  const ys = points.map((a) => a[1]);
  const min = 0.09 * q.w;
  const span = (a: number, b: number): [number, number] => {
    const h = Math.max(min, b - a + size * 2) / 2;
    return [(a + b) / 2 - h, (a + b) / 2 + h];
  };
  const [x0, x1] = span(Math.min(...xs), Math.max(...xs));
  const [y0, y1] = span(Math.min(...ys), Math.max(...ys));
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}
