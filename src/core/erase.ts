// Apagar do vídeo (riscos, manchas, uma linha que pisca): a lista de áreas do clipe, em que quadros cada uma vale e o
// arquivo com o pedaço refeito. A conta que refaz a imagem está em eraseFill.ts.
import { settled } from './attach';
import { type FrameGrid, gridFrame, gridTime } from './frameGrid';
import { areaOnVideo } from './glue';
import { findClip, in3D, type Project, type VideoClip } from './model';
import { toSource } from './speed';
import { SHOWN_SLACK } from './time';

/** A área, em frações do quadro do arquivo de vídeo: 2 pontos = os cantos de um retângulo; 3 ou mais = o contorno. */
export type EraseArea = [number, number][];

/** Uma área apagada do vídeo. */
export interface EraseItem {
  id: string;
  /** De quando a quando, em segundos do arquivo (o quadro que começa em `to` já não entra). */
  from: number;
  to: number;
  area: EraseArea;
  /** Emenda macia em volta, em milésimos da altura do quadro (padrão ERASE_SOFT). */
  soft?: number;
  /** Desligada: mostra o vídeo como é. */
  off?: true;
}

export const ERASE_SOFT = 8;
export const ERASE_SOFT_MAX = 60;
export const ERASE_MAX = 40;
/** Até quantos segundos uma área pode durar: o quadro limpo de antes ou de depois precisa ainda ser parecido. */
export const ERASE_MAX_SECONDS = 3;
export const ERASE_POINTS_MAX = 60;

/** Muda quando a conta muda: os pedaços guardados deixam de valer. */
export const ERASE_VERSION = 2;

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const r5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** O retângulo ou o contorno, como polígono. */
export const areaPoly = (a: EraseArea): EraseArea => (a.length === 2 ? [a[0], [a[1][0], a[0][1]], a[1], [a[0][0], a[1][1]]] : a);

/** Os quadros do arquivo que a área pega: o primeiro e quantos. */
export function eraseFrames(e: Pick<EraseItem, 'from' | 'to'>, g: FrameGrid): { first: number; count: number } {
  // O quadro na tela em `from` até o último que aparece antes de `to` (com a folga do tempo arredondado).
  const first = gridFrame(e.from, g);
  return { first, count: Math.max(1, Math.ceil((e.to - g.phase - SHOWN_SLACK) * g.fps) - first) };
}

/** O nome do pedaço pronto (o resto da chave é o arquivo do vídeo). */
export function eraseKey(e: EraseItem, g: FrameGrid): string {
  const { first, count } = eraseFrames(e, g);
  return JSON.stringify([ERASE_VERSION, first, count, e.soft ?? ERASE_SOFT, e.area.map((q) => q.map(r4))]);
}

/** As áreas ligadas do clipe que valem neste tempo do arquivo, com a conta do quadro. */
export function erasesAt(c: VideoClip, src: number, g: FrameGrid): { item: EraseItem; index: number }[] {
  if (!c.erase?.length) return [];
  const n = gridFrame(src, g);
  const out: { item: EraseItem; index: number }[] = [];
  for (const item of c.erase) {
    if (item.off) continue;
    const { first, count } = eraseFrames(item, g);
    if (n >= first && n < first + count) out.push({ item, index: n - first });
  }
  return out;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A lista guardada no projeto, conferida (undefined: nada que valha). */
export function normalizeErase(v: unknown): EraseItem[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: EraseItem[] = [];
  for (const x of v.slice(0, ERASE_MAX) as Partial<EraseItem>[]) {
    if (typeof x?.id !== 'string' || !x.id || out.some((o) => o.id === x.id) || !isNum(x.from) || !isNum(x.to) || !(x.to > x.from) || x.from < 0) continue;
    if (!Array.isArray(x.area) || x.area.length < 2 || x.area.length > ERASE_POINTS_MAX || !x.area.every((q) => Array.isArray(q) && q.length === 2 && q.every(isNum))) continue;
    out.push({
      id: x.id,
      from: r5(x.from),
      to: r5(x.to),
      area: x.area.map(([a, b]) => [r5(Math.min(1, Math.max(0, a))), r5(Math.min(1, Math.max(0, b)))]),
      ...(isNum(x.soft) ? { soft: Math.min(ERASE_SOFT_MAX, Math.max(0, x.soft)) } : {}),
      ...(x.off === true ? { off: true as const } : {}),
    });
  }
  return out.length ? out : undefined;
}

/** O pedido da interface e da IA: criar, mudar ou tirar uma área apagada. */
export type EraseOp = {
  op: 'erase';
  clipId: string;
  /** Uma área que já existe (mudar ou tirar). */
  id?: string;
  /** Do quadro na tela em `at` até antes de `to` (s da linha do tempo). Sem `to`, um quadro só. */
  at?: number;
  to?: number;
  /** Na tela em `at` (px do projeto): 2 cantos ou o contorno. */
  area?: [number, number][];
  soft?: number;
  off?: boolean;
  remove?: boolean;
};

/** A lista do clipe depois do pedido, ou o motivo de não dar. */
export function planErase(p: Project, o: EraseOp, id: string): { items: EraseItem[] } | { error: string } {
  const c = findClip(p, o.clipId);
  if (c?.kind !== 'video') return { error: 'Apagar do vídeo vale só para vídeo.' };
  const list = c.erase ?? [];
  const old = o.id ? list.find((x) => x.id === o.id) : undefined;
  if (o.remove) return !o.id ? { items: [] } : old ? { items: list.filter((x) => x !== old) } : { error: `Não há área "${o.id}" neste vídeo (há: ${list.map((x) => x.id).join(', ') || 'nenhuma'}).` };
  if (!old && !o.area) return { error: 'Falta area: os 2 cantos (ou o contorno) do que apagar, em px do projeto.' };
  if (!old && list.length >= ERASE_MAX) return { error: `Já há ${ERASE_MAX} áreas apagadas neste vídeo.` };
  if (c.freeze) return { error: 'Este vídeo é um quadro parado: apague no vídeo antes de congelar.' };
  const end = c.start + c.duration;
  const frame = 1 / p.settings.fps;
  const next: EraseItem = old ? { ...old } : { id: o.id ?? id, from: 0, to: 0, area: [] };
  const at = o.at ?? (old ? undefined : c.start);
  if (at !== undefined && (at < c.start - 1e-6 || at > end - frame / 2)) return { error: 'at fica fora do clipe.' };
  if (at !== undefined) next.from = r5(toSource(c, at));
  if (o.to !== undefined) next.to = r5(toSource(c, Math.min(end, o.to)));
  else if (at !== undefined && (!old || next.to <= next.from)) next.to = r5(toSource(c, at + frame));
  if (!(next.to > next.from)) return { error: 'to tem de vir depois de at.' };
  if (next.to - next.from > ERASE_MAX_SECONDS + 1e-6) return { error: `Uma área apaga até ${ERASE_MAX_SECONDS} s de vídeo: ela é refeita com os quadros limpos de antes e depois. Divida em partes ou cubra com uma imagem.` };
  if (o.area) {
    if (in3D(c)) return { error: 'O vídeo está com o 3D ligado: desligue o 3D dele para marcar a área.' };
    const t = Math.min(end, Math.max(c.start, at ?? c.start));
    const area = areaOnVideo(p, settled(p, c, t).c, o.area, t)?.map(([x, y]): [number, number] => [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]);
    if (!area) return { error: 'O arquivo deste vídeo não está no projeto.' };
    const [xs, ys] = [area.map((q) => q[0]), area.map((q) => q[1])];
    if (Math.max(...xs) - Math.min(...xs) < 1e-3 || Math.max(...ys) - Math.min(...ys) < 1e-3) return { error: 'A área fica fora do vídeo ou é fina demais.' };
    next.area = area;
  }
  if (o.soft !== undefined) next.soft = o.soft;
  if (o.off !== undefined) {
    if (o.off) next.off = true;
    else delete next.off;
  }
  return { items: old ? list.map((x) => (x === old ? next : x)) : [...list, next] };
}

/** Um risco achado na busca, como área do clipe. */
export const flashItem = (f: Flash, g: FrameGrid, id: string): EraseItem => ({
  id,
  from: r5(Math.max(0, gridTime(f.first, g))),
  to: r5(gridTime(f.first + f.count, g)),
  area: f.across ? [[0, r5(f.from)], [1, r5(f.to)]] : [[r5(f.from), 0], [r5(f.to), 1]],
});

/** As duas áreas pegam o mesmo lugar no mesmo tempo. */
export function sameSpot(a: EraseItem, b: EraseItem): boolean {
  const box = (e: EraseItem) => {
    const [xs, ys] = [e.area.map((q) => q[0]), e.area.map((q) => q[1])];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const [p, q] = [box(a), box(b)];
  return a.from < b.to && b.from < a.to && p[0] < q[2] && q[0] < p[2] && p[1] < q[3] && q[1] < p[3];
}

export interface EraseBox {
  /** O pedaço lido do vídeo (com sobra em volta, para achar o movimento), em px do arquivo. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Dentro dele, o pedaço que vai para a tela (a área e a emenda). */
  px: number;
  py: number;
  pw: number;
  ph: number;
}

/** Que pedaço do quadro ler para refazer a área. */
export function eraseBox(area: EraseArea, width: number, height: number, soft: number): EraseBox {
  const xs = area.map((q) => q[0] * width);
  const ys = area.map((q) => q[1] * height);
  const clampX = (v: number) => Math.min(width, Math.max(0, v));
  const clampY = (v: number) => Math.min(height, Math.max(0, v));
  const pad = Math.ceil(soft) + 1;
  const [l, t] = [clampX(Math.floor(Math.min(...xs)) - pad), clampY(Math.floor(Math.min(...ys)) - pad)];
  const [r, b] = [Math.max(l + 1, clampX(Math.ceil(Math.max(...xs)) + pad)), Math.max(t + 1, clampY(Math.ceil(Math.max(...ys)) + pad))];
  const sobra = Math.round(Math.max(48, Math.min(width, height) * 0.13));
  const x = clampX(l - sobra);
  const y = clampY(t - sobra);
  return { x, y, w: clampX(r + sobra) - x, h: clampY(b + sobra) - y, px: l - x, py: t - y, pw: r - l, ph: b - t };
}

/** A área no pedaço lido: o que refazer (`dirty`) e a transparência da emenda (0 a 255, macia para fora). */
export function eraseMask(area: EraseArea, b: EraseBox, width: number, height: number, soft: number): { dirty: Uint8Array; alpha: Uint8Array } {
  const poly = areaPoly(area).map(([px, py]): [number, number] => [px * width - b.x, py * height - b.y]);
  const alpha = new Uint8Array(b.w * b.h);
  const dirty = new Uint8Array(b.w * b.h);
  const s = Math.max(1, soft);
  for (let y = Math.max(0, b.py - 2); y < Math.min(b.h, b.py + b.ph + 2); y++)
    for (let x = Math.max(0, b.px - 2); x < Math.min(b.w, b.px + b.pw + 2); x++) {
      const [cx, cy] = [x + 0.5, y + 0.5];
      let inside = false;
      let best = Infinity;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [ax, ay] = poly[j];
        const [bx, by] = poly[i];
        if (ay > cy !== by > cy && cx < ((bx - ax) * (cy - ay)) / (by - ay) + ax) inside = !inside;
        const len = (bx - ax) ** 2 + (by - ay) ** 2;
        const u = len ? Math.max(0, Math.min(1, ((cx - ax) * (bx - ax) + (cy - ay) * (by - ay)) / len)) : 0;
        best = Math.min(best, Math.hypot(cx - ax - (bx - ax) * u, cy - ay - (by - ay) * u));
      }
      const i = y * b.w + x;
      const u = inside ? 0 : best / s;
      // A emenda começa cheia na borda da área e some para fora.
      alpha[i] = u >= 1 ? 0 : Math.round(255 * (1 - u * u * (3 - 2 * u)));
      // A borda do risco é macia: um quarto da emenda também não serve de referência.
      dirty[i] = inside || best < s * 0.25 ? 1 : 0;
    }
  return { dirty, alpha };
}

export interface EraseHead extends FrameGrid {
  /** Onde o pedaço fica (px do arquivo) e o tamanho. */
  x: number;
  y: number;
  w: number;
  h: number;
  first: number;
  /** Quantos lados tinham quadro limpo (0: completou só com o que está em volta). */
  clean: number;
}

/** O arquivo: uma linha com o cabeçalho e, depois, cada quadro (RGBA) compactado. */
export function packErase(head: EraseHead, chunks: Uint8Array[]): Uint8Array {
  const line = new TextEncoder().encode(`${JSON.stringify({ ...head, sizes: chunks.map((c) => c.length) })}\n`);
  const out = new Uint8Array(line.length + chunks.reduce((n, c) => n + c.length, 0));
  out.set(line);
  let o = line.length;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export function unpackErase(data: Uint8Array): { head: EraseHead; frames: Uint8Array[] } | null {
  const end = data.indexOf(10);
  if (end < 0) return null;
  try {
    const { sizes, ...head } = JSON.parse(new TextDecoder().decode(data.subarray(0, end))) as EraseHead & { sizes: number[] };
    let o = end + 1;
    const frames = sizes.map((n) => data.subarray(o, (o += n)));
    return frames.at(-1)?.length === sizes.at(-1) ? { head, frames } : null;
  } catch {
    return null;
  }
}

// ---------- riscos que piscam ----------

/** Um risco achado: de que lado a que lado (frações), em que quadros. */
export interface Flash {
  /** Deitado (atravessa da esquerda à direita) ou em pé. */
  across: boolean;
  /** Começo e fim na altura (deitado) ou na largura (em pé), de 0 a 1. */
  from: number;
  to: number;
  first: number;
  count: number;
}

/** Vizinhas (de cada lado) que servem de comparação, e quantas pulam por serem parte do próprio risco. */
const AROUND = 14;
/** Quanto a linha precisa destoar das vizinhas (níveis de brilho) e por quantos quadros, no máximo, ela aparece. */
const FLASH_LEVEL = 9;
export const FLASH_FRAMES = 6;

/** Quanto cada linha do quadro destoa das vizinhas de cima e de baixo, de um lado ao outro da imagem. */
export function flashRows(gray: Uint8Array, w: number, h: number, down: boolean): Float32Array {
  const [len, strips] = down ? [h, w] : [w, h];
  const at = (i: number, s: number) => (down ? gray[i * w + s] : gray[s * w + i]);
  const out = new Float32Array(len);
  const vals: number[] = new Array(strips);
  const sum = new Float32Array(len + 1);
  const cols: Float32Array[] = [];
  for (let s = 0; s < strips; s++) {
    for (let i = 0; i < len; i++) sum[i + 1] = sum[i] + at(i, s);
    const c = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const a = Math.max(0, i - AROUND);
      const b = Math.min(len, i + AROUND + 1);
      c[i] = at(i, s) - (sum[b] - sum[a]) / (b - a);
    }
    cols.push(c);
  }
  for (let i = 0; i < len; i++) {
    for (let s = 0; s < strips; s++) vals[s] = cols[s][i];
    // Só conta o que destoa em três quartos da largura: o risco atravessa a imagem, uma borda da cena quase nunca.
    vals.sort((x, y) => x - y);
    const [low, high] = [vals[strips >> 2], vals[strips - 1 - (strips >> 2)]];
    out[i] = low > 0 ? low : high < 0 ? high : 0;
  }
  return out;
}

/**
 * Até onde vai o brilho em volta do risco: a partir dele, enquanto a cor de cada linha destoa da mesma linha nos quadros
 * vizinhos. Recebe o quadro do risco, o de antes e o de depois, resumidos em poucas faixas (RGB).
 */
export function glowReach(cur: Uint8Array, before: Uint8Array | null, after: Uint8Array | null, strips: number, len: number, across: boolean, a: number, b: number): [number, number] {
  const at = (f: Uint8Array, i: number, s: number, k: number) => (across ? f[(i * strips + s) * 3 + k] : f[(s * len + i) * 3 + k]);
  const refs = [before, after].filter((x): x is Uint8Array => !!x);
  if (!refs.length) return [a, b];
  const off = new Float32Array(len);
  const vals: number[] = new Array(strips);
  for (let i = 0; i < len; i++)
    for (let k = 0; k < 3; k++) {
      for (let s = 0; s < strips; s++) vals[s] = at(cur, i, s, k) - refs.reduce((n, f) => n + at(f, i, s, k), 0) / refs.length;
      vals.sort((x, y) => x - y);
      off[i] = Math.max(off[i], Math.abs(vals[strips >> 1]));
    }
  // O que já é diferente longe do risco (a cena andando) não é brilho dele.
  const base = [...off].sort((x, y) => x - y)[len >> 1];
  const limit = base + 3;
  const most = Math.round(len * 0.08);
  let [from, to] = [a, b];
  while (from > 0 && a - from < most && off[from - 1] > limit) from--;
  while (to < len && to - b < most && off[to] > limit) to++;
  return [from, to];
}

/** Junta as linhas que aparecem e somem em poucos quadros. Uma borda da cena continua lá no quadro seguinte: não conta. */
export function linkFlashes(rows: readonly Float32Array[], across: boolean, firstFrame: number): Flash[] {
  const len = rows[0]?.length ?? 0;
  const hits: { f: number; a: number; b: number }[] = [];
  for (let f = 0; f < rows.length; f++) {
    // O quanto ela já destoava antes e continua destoando depois (o que é da cena).
    const before = rows[Math.max(0, f - FLASH_FRAMES - 1)];
    const after = rows[Math.min(rows.length - 1, f + FLASH_FRAMES + 1)];
    const runs: { a: number; b: number; sign: number; peak: number }[] = [];
    for (let i = 0; i < len; i++) {
      const v = rows[f][i];
      if (Math.abs(v) <= FLASH_LEVEL) continue;
      // A cena pode ter andado: compara com o que há por perto.
      let still = 0;
      for (let k = Math.max(0, i - 24); k <= Math.min(len - 1, i + 24); k++) {
        if (f > 0) still = Math.max(still, Math.sign(v) * before[k]);
        if (f < rows.length - 1) still = Math.max(still, Math.sign(v) * after[k]);
      }
      if (Math.abs(v) - still <= FLASH_LEVEL) continue;
      const last = runs.at(-1);
      if (last && last.b === i && last.sign === Math.sign(v)) (last.b = i + 1), (last.peak = Math.max(last.peak, Math.abs(v)));
      else runs.push({ a: i, b: i + 1, sign: Math.sign(v), peak: Math.abs(v) });
    }
    // Ao lado de um risco claro, as linhas vizinhas parecem escuras só pela comparação com ele: não são outro risco.
    const echo = (r: (typeof runs)[number]) => runs.some((o) => o.sign !== r.sign && o.peak > r.peak * 1.5 && r.a <= o.b + AROUND + 2 && r.b >= o.a - AROUND - 2);
    for (const r of runs) if (!echo(r)) hits.push({ f, a: r.a, b: r.b });
  }
  const out: { first: number; last: number; a: number; b: number }[] = [];
  for (const h of hits) {
    const same = out.find((o) => h.f - o.last <= 1 && h.a <= o.b + 12 && h.b >= o.a - 12);
    if (same) (same.last = h.f), (same.a = Math.min(same.a, h.a)), (same.b = Math.max(same.b, h.b));
    else out.push({ first: h.f, last: h.f, a: h.a, b: h.b });
  }
  return out
    .filter((o) => o.last - o.first < FLASH_FRAMES && o.b - o.a < len * 0.06)
    .map((o) => ({ across, from: o.a / len, to: o.b / len, first: firstFrame + o.first, count: o.last - o.first + 1 }));
}
