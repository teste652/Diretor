// Máscaras de um clipe (vídeo, título, imagem ou forma) e o recorte por outra camada (track matte).
//
// Máscara: um retângulo de cantos arredondados, uma elipse ou uma forma por pontos (com cantos retos, arredondados
// ou em curva) que recorta a camada, com a borda suave e a opção de inverter (mostrar só o que fica fora). Uma camada
// tem até MAX_MASKS máscaras: a 1ª é a base e cada outra soma, tira ou cruza com o que veio antes (como no After
// Effects).
//
// A máscara mora no espaço do próprio clipe (o "plano" da camada: o vídeo encaixado no quadro, a imagem, a forma
// ou a caixa do texto, antes da escala animável). Assim ela anda, cresce e some junto com a camada, e um rastreio
// feito nos quadros do vídeo vale direto (a fração do quadro do vídeo é a fração do plano).
//
// Os números são propriedades animáveis (esparsas, grupo 'mask'), uma série por máscara: maskX… na 1ª, mask2X… na
// 2ª, e assim por diante. Posição e tamanho da "caixa" em % do plano, cantos em % do lado menor (50 = pílula) e a
// borda suave em pixels do plano. Os pontos de uma máscara por pontos ficam em % da caixa, a partir do meio dela
// (−50 e 50 são as bordas): mover ou mudar o tamanho da caixa (inclusive pelo rastreio e pelas animações prontas)
// leva a forma junto. A forma, os pontos, o modo e o inverter ficam em `clip.mask`.
//
// Puro (sem DOM): a prévia, a exportação, o compositor da placa de vídeo e o 3D pintam a mesma imagem da máscara
// (`fillMaskAlpha`), então todos os caminhos recortam igual.

import type { AnimProp, Clip, ClipKind, Keyframe, ShapePts } from './model';
import { evalClipProp, evalProp, evalShape, onKeyframe, propDef, shapeMark, sortedKeyframes } from './properties';
import { type EdgeEdit, type EdgeEditNow, applyEdgeEdits, edgeEditsAt, readEdgeEdits } from './maskEdges';

export type MaskShape = 'rect' | 'ellipse' | 'path';
export const MASK_SHAPES: MaskShape[] = ['rect', 'ellipse', 'path'];

/** Como uma máscara (da 2ª em diante) entra no que as de antes deixaram: soma, tira ou fica só onde as duas cobrem. */
export type MaskMode = 'add' | 'subtract' | 'intersect';
export const MASK_MODES: MaskMode[] = ['add', 'subtract', 'intersect'];
export const MASK_MODE_LABEL: Record<MaskMode, string> = { add: 'Somar', subtract: 'Subtrair', intersect: 'Cruzar' };

/** Máscaras por camada (a 1ª e mais três). */
export const MAX_MASKS = 4;
/** Pontos de uma máscara por pontos. */
export const MIN_MASK_POINTS = 3;
export const MAX_MASK_POINTS = 240;
/** Até onde um ponto pode ir (em % da caixa, a partir do meio). */
export const MASK_POINT_LIMIT = 400;

/** Um ponto da máscara por pontos, em % da caixa a partir do meio dela. `smooth`: a forma passa em curva pelo ponto. */
export interface MaskPoint {
  x: number;
  y: number;
  smooth?: boolean;
}

/** Uma máscara: a forma, os pontos (forma "path"), o inverter e o modo (da 2ª em diante). */
export interface MaskItem {
  shape: MaskShape;
  /** Mostra o que fica fora da forma (esconde o de dentro). */
  invert?: boolean;
  /** Os pontos do contorno, na ordem (só na forma "path"). */
  points?: MaskPoint[];
  /** Da 2ª máscara em diante: como ela entra nas de antes (padrão: somar). */
  mode?: MaskMode;
  /**
   * Recorte da pessoa: esta máscara não recorta a própria camada. Ela marca onde está a pessoa (ou o objeto) do vídeo,
   * e um título, imagem ou forma com "Atrás da pessoa" (`behindPerson`) some ali, como se ficasse atrás dela. As
   * máscaras de pessoa de uma camada se juntam entre elas (com o modo de cada uma, a 1ª delas é a base).
   */
  person?: boolean;
  /**
   * Só na máscara de pessoa: retoque do recorte automático (`cutout` do vídeo). Soma (é pessoa), tira (não é pessoa) ou
   * cruza (só vale aqui dentro) o que a IA achou. Sem o recorte automático ligado, o retoque não faz nada; e com ele
   * ligado, o contorno à mão (sem `retouch`) fica guardado, sem valer.
   */
  retouch?: MaskMode;
  /**
   * Só na forma por pontos: ajustes locais da borda (o pincel da borda), presos a um lugar do contorno. Empurram um
   * trecho para fora ou para dentro e/ou suavizam só ali, sem mexer nos pontos (src/core/maskEdges.ts).
   */
  edits?: EdgeEdit[];
}

/** As máscaras de um clipe: a 1ª nos campos de cima (como sempre foi) e as outras em `more`. */
export interface ClipMask extends MaskItem {
  more?: MaskItem[];
}

/** As máscaras do clipe, na ordem (a 1ª primeiro). */
export function maskItems(m: ClipMask | null | undefined): MaskItem[] {
  if (!m) return [];
  const { more, ...first } = m;
  return [first, ...(more ?? [])];
}

/** Junta a lista de volta no formato guardado (a 1ª sem modo). */
export function fromMaskItems(items: MaskItem[]): ClipMask | null {
  if (!items.length) return null;
  const [first, ...rest] = items;
  // Tudo dito (inverter e a lista das outras, mesmo vazia): quem recebe troca a máscara inteira, sem sobrar nada da antiga.
  const item = (it: MaskItem) => ({
    shape: it.shape,
    invert: it.invert === true,
    ...(it.shape === 'path' && it.points ? { points: it.points } : {}),
    ...(it.person ? { person: true } : {}),
    ...(it.person && it.retouch ? { retouch: it.retouch } : {}),
    ...(it.shape === 'path' && it.edits?.length ? { edits: it.edits } : {}),
  });
  // A 1ª diz também que não é de pessoa (quem recebe junta os campos dela com os da antiga).
  // E que não tem ajustes da borda (senão os da antiga ficariam).
  return {
    ...item(first),
    ...(first.person ? {} : { person: false }),
    ...(first.shape === 'path' && !first.edits?.length ? { edits: [] } : {}),
    ...(first.person && !first.retouch ? { retouch: undefined } : {}),
    more: rest.map((it) => ({ ...item(it), mode: it.mode ?? 'add' })),
  };
}

/** Quantas máscaras o clipe tem. */
export const maskCount = (c: Clip): number => maskItems((c as { mask?: ClipMask }).mask).length;

// ---------- as propriedades de cada máscara ----------

export const MASK_KEYS = ['X', 'Y', 'W', 'H', 'Radius', 'Feather'] as const;
export type MaskKey = (typeof MASK_KEYS)[number];

/** O nome da propriedade `key` da máscara `index` (0 = a 1ª: maskX; 1 = a 2ª: mask2X...). */
export const maskPropName = (index: number, key: MaskKey): string => (index === 0 ? `mask${key}` : `mask${index + 1}${key}`);

/** As propriedades animáveis da 1ª máscara (todas esparsas, no grupo 'mask'). */
export const MASK_PROPS = ['maskX', 'maskY', 'maskW', 'maskH', 'maskRadius', 'maskFeather'] as const;
export type MaskProp = (typeof MASK_PROPS)[number];

/** As propriedades da máscara `index`, na ordem de MASK_PROPS. */
export const maskPropsOf = (index: number): string[] => MASK_KEYS.map((k) => maskPropName(index, k));
/** Todas as propriedades de todas as máscaras. */
export const ALL_MASK_PROPS: string[] = Array.from({ length: MAX_MASKS }, (_, i) => maskPropsOf(i)).flat();

const MASK_PROP_RE = /^mask([2-9])?(X|Y|W|H|Radius|Feather)$/;
export const isMaskProp = (name: string): boolean => {
  const m = MASK_PROP_RE.exec(name);
  return !!m && (m[1] === undefined || Number(m[1]) <= MAX_MASKS);
};
/** De qual máscara é a propriedade (0 = a 1ª); −1: não é de máscara. */
export function maskIndexOfProp(name: string): number {
  const m = MASK_PROP_RE.exec(name);
  if (!m) return -1;
  const i = m[1] === undefined ? 0 : Number(m[1]) - 1;
  return i < MAX_MASKS ? i : -1;
}
// ---------- a forma animada da máscara por pontos ----------
//
// A forma de uma máscara por pontos anima como uma propriedade: maskPath (1ª máscara), mask2Path (2ª)... Cada ponto de
// animação dela guarda TODOS os pontos da forma naquele instante (`Keyframe.pts`, em % da caixa). Entre dois, cada
// ponto anda em linha reta com a suavização do da esquerda: a forma "segue" uma pessoa ponto por ponto (rotoscopia).
// Todos os pontos de animação têm o mesmo número de pontos que `points` da máscara; o "curva ou canto" de cada ponto
// (smooth) é da máscara (vale em todos). Sem pontos de animação, vale `points`.

/** A propriedade da forma da máscara `index` (0 = a 1ª: maskPath; 1 = a 2ª: mask2Path...). */
export const maskPathProp = (index: number): string => (index === 0 ? 'maskPath' : `mask${index + 1}Path`);
const MASK_PATH_RE = /^mask([2-9])?Path$/;
/** De qual máscara é a forma `name` (0 = a 1ª); −1: não é a forma de uma máscara. */
export function maskPathIndex(name: string): number {
  const m = MASK_PATH_RE.exec(name);
  if (!m) return -1;
  const i = m[1] === undefined ? 0 : Number(m[1]) - 1;
  return i < MAX_MASKS ? i : -1;
}

/** Os pontos [x, y] da máscara (o formato dos pontos de animação da forma). */
export const ptsOf = (points: MaskPoint[]): ShapePts => points.map((q) => [q.x, q.y]);

/** Os pontos da máscara com as posições `pts` (o curva/canto de cada ponto continua o da máscara). */
export const withPts = (points: MaskPoint[], pts: ShapePts): MaskPoint[] =>
  points.map((q, i) => ({ x: r2(pts[i]?.[0] ?? q.x), y: r2(pts[i]?.[1] ?? q.y), ...(q.smooth ? { smooth: true } : {}) }));

/** A forma da máscara `index` está animada (tem pontos de animação)? */
export const shapeAnimated = (c: Clip, index = 0): boolean => !!c.props[maskPathProp(index)]?.keyframes.length;

/**
 * Os pontos da máscara `index` no tempo `local` (segundos do clipe): os da forma animada, ou `points` da máscara.
 * undefined: a máscara não é por pontos.
 */
export function pathPointsAt(c: Clip, index: number, local: number): MaskPoint[] | undefined {
  const it = maskItems((c as { mask?: ClipMask }).mask)[index];
  if (!it || it.shape !== 'path' || !it.points) return undefined;
  const path = c.props[maskPathProp(index)];
  const pts = evalShape(path, onKeyframe(path, local));
  if (!pts || pts.length !== it.points.length) return it.points;
  return it.points.map((q, i) => ({ x: pts[i][0], y: pts[i][1], ...(q.smooth ? { smooth: true } : {}) }));
}

/**
 * Tira os pontos de animação de forma que não valem mais: a máscara não existe, não é por pontos, ou o número de pontos
 * não bate com o dela. Muda `c`. Devolve quantas propriedades saíram.
 */
export function dropBrokenShapes(c: Clip): number {
  let n = 0;
  const items = maskItems((c as { mask?: ClipMask }).mask);
  for (const name of Object.keys(c.props)) {
    const i = maskPathIndex(name);
    if (i < 0) continue;
    const it = items[i];
    const count = it?.shape === 'path' ? (it.points?.length ?? 0) : 0;
    const ap = c.props[name];
    const ok = ap.keyframes.filter((k) => k.pts?.length === count && count >= MIN_MASK_POINTS);
    if (ok.length === ap.keyframes.length && ok.length) continue;
    if (ok.length) ap.keyframes = ok;
    else delete c.props[name];
    n++;
  }
  return n;
}

/**
 * Onde fica (0 a 1) o ponto mais perto de (x, y) no lado que vai do ponto `after` ao seguinte, na forma `pts`: o
 * ponto novo entra nessa mesma fração em cada ponto de animação da forma.
 */
export function sideFraction(pts: ShapePts, after: number, x: number, y: number): number {
  const a = pts[after];
  const b = pts[(after + 1) % pts.length];
  if (!a || !b) return 0.5;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-12) return 0.5;
  return Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
}

/** A forma com um ponto novo depois de `after`, na fração `f` do lado (ou em `at`, quando dado). */
export function insertPt(pts: ShapePts, after: number, f: number, at?: [number, number]): ShapePts {
  const a = pts[after];
  const b = pts[(after + 1) % pts.length];
  const q: [number, number] = at ?? [r2(a[0] + (b[0] - a[0]) * f), r2(a[1] + (b[1] - a[1]) * f)];
  return [...pts.slice(0, after + 1), q, ...pts.slice(after + 1)];
}

/** Os pontos de animação da forma com o ponto novo (o do instante `t` fica com `at` exato; os outros, na fração). */
export function shapeKeysWithPoint(ap: AnimProp, after: number, f: number, t: number, at: [number, number]): Keyframe[] {
  return sortedKeyframes(
    ap.keyframes.map((k) => {
      if (!k.pts) return k;
      const pts = insertPt(k.pts, after, f, Math.abs(k.t - t) < 1e-3 ? at : undefined);
      return { ...k, pts, v: shapeMark(pts) };
    }),
  );
}

/** Os pontos de animação da forma sem o ponto `j`. */
export function shapeKeysWithout(ap: AnimProp, j: number): Keyframe[] {
  return ap.keyframes.map((k) => {
    if (!k.pts) return k;
    const pts = k.pts.filter((_, n) => n !== j);
    return { ...k, pts, v: shapeMark(pts) };
  });
}

// ---------- mais pontos na borda (para seguir o contorno de perto) ----------

/**
 * O ponto da forma no lado que vai do ponto `j` ao seguinte, na fração `u` (0 a 1): na reta, ou na curva que a forma
 * desenha ali (as mesmas alças de pathPolygon). Pontos em % da caixa; a conta não depende do tamanho da caixa.
 */
export function sidePoint(pts: ShapePts, smooth: readonly boolean[], j: number, u: number): [number, number] {
  const n = pts.length;
  const a = pts[j];
  const b = pts[(j + 1) % n];
  const pa = pts[(j + n - 1) % n];
  const nb = pts[(j + 2) % n];
  const h1 = smooth[j] ? [(b[0] - pa[0]) / 6, (b[1] - pa[1]) / 6] : [0, 0];
  const h2 = smooth[(j + 1) % n] ? [-(nb[0] - a[0]) / 6, -(nb[1] - a[1]) / 6] : [0, 0];
  const v = 1 - u;
  const k0 = v * v * v;
  const k1 = 3 * v * v * u;
  const k2 = 3 * v * u * u;
  const k3 = u * u * u;
  return [
    r2(k0 * a[0] + k1 * (a[0] + h1[0]) + k2 * (b[0] + h2[0]) + k3 * b[0]),
    r2(k0 * a[1] + k1 * (a[1] + h1[1]) + k2 * (b[1] + h2[1]) + k3 * b[1]),
  ];
}

/** Lados (j, do ponto j ao seguinte) entre os pontos `from` e `to`, andando para a frente; sem os dois: todos. */
export function sidesBetween(n: number, from?: number, to?: number): number[] {
  if (from === undefined || to === undefined || from === to) return Array.from({ length: n }, (_, j) => j);
  const out: number[] = [];
  for (let j = from; j !== to; j = (j + 1) % n) out.push(j);
  return out;
}

/**
 * Quantos pontos novos entram em cada lado para nenhum lado passar de `spacing` px em nenhuma das formas `shapes`
 * (cada forma em % da caixa; `bw` e `bh` = o tamanho da caixa em px). Só nos lados `sides`; sem passar de `max`
 * pontos no total.
 */
export function densifyCounts(shapes: ShapePts[], smooth: readonly boolean[], bw: number, bh: number, spacing: number, sides: number[], max = MAX_MASK_POINTS): number[] {
  const n = shapes[0]?.length ?? 0;
  const counts = new Array(n).fill(0);
  if (n < MIN_MASK_POINTS || !(spacing > 0)) return counts;
  const px = (q: [number, number]) => [(q[0] / 100) * bw, (q[1] / 100) * bh];
  for (const j of sides) {
    let len = 0;
    for (const pts of shapes) {
      // O comprimento do lado na forma (curva: em 8 pedaços).
      let l = 0;
      let prev = px(pts[j]);
      for (let s = 1; s <= 8; s++) {
        const q = px(sidePoint(pts, smooth, j, s / 8));
        l += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
        prev = q;
      }
      len = Math.max(len, l);
    }
    counts[j] = Math.max(0, Math.ceil(len / spacing) - 1);
  }
  // Teto: corta proporcionalmente.
  const total = counts.reduce((a, b) => a + b, 0);
  const room = Math.max(0, max - n);
  if (total > room) {
    const k = room / total;
    for (let j = 0; j < n; j++) counts[j] = Math.floor(counts[j] * k);
  }
  return counts;
}

/** A forma com `counts[j]` pontos novos igualmente espaçados em cada lado j (na curva). */
export function densifyPts(pts: ShapePts, smooth: readonly boolean[], counts: readonly number[]): ShapePts {
  const out: ShapePts = [];
  for (let j = 0; j < pts.length; j++) {
    out.push(pts[j]);
    const k = counts[j] ?? 0;
    for (let s = 1; s <= k; s++) out.push(sidePoint(pts, smooth, j, s / (k + 1)));
  }
  return out;
}

/** O curva/canto dos pontos depois de densifyPts: um ponto novo é curva se o lado era curva numa das pontas. */
export function densifyFlags(smooth: readonly boolean[], counts: readonly number[]): boolean[] {
  const n = smooth.length;
  const out: boolean[] = [];
  for (let j = 0; j < n; j++) {
    out.push(smooth[j]);
    const s = smooth[j] || smooth[(j + 1) % n];
    for (let k = 0; k < (counts[j] ?? 0); k++) out.push(s);
  }
  return out;
}

/** O lugar no contorno (ponto + fração) depois de densifyPts. */
export function densifyAt(at: number, counts: readonly number[]): number {
  const n = counts.length;
  const a = ((at % n) + n) % n;
  const side = Math.floor(a);
  const u = a - side;
  let before = 0;
  for (let j = 0; j < side; j++) before += counts[j] + 1;
  return before + u * (counts[side] + 1);
}

/** A propriedade no nome da 1ª máscara (mask2X → maskX). */
export function genericMaskProp(name: string): MaskProp | null {
  const m = MASK_PROP_RE.exec(name);
  return m ? (`mask${m[2]}` as MaskProp) : null;
}

/** Clipes que aceitam máscara (a legenda fica sempre inteira, para continuar legível). */
export const isMaskKind = (k: ClipKind): boolean => k === 'video' || k === 'title' || k === 'image' || k === 'shape';

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Um ponto lido de qualquer jeito razoável ({x, y, smooth?} ou [x, y, smooth?]); null: não é um ponto. */
export function readMaskPoint(raw: unknown): MaskPoint | null {
  let x: unknown;
  let y: unknown;
  let smooth: unknown;
  if (Array.isArray(raw)) [x, y, smooth] = raw;
  else if (raw && typeof raw === 'object') ({ x, y, smooth } = raw as Record<string, unknown>);
  if (!fin(x) || !fin(y)) return null;
  const lim = (v: number) => r2(Math.min(MASK_POINT_LIMIT, Math.max(-MASK_POINT_LIMIT, v)));
  return { x: lim(x), y: lim(y), ...(smooth === true ? { smooth: true } : {}) };
}

function normalizeItem(raw: unknown, withMode: boolean): MaskItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  let shape: MaskShape = MASK_SHAPES.includes(r.shape as MaskShape) ? (r.shape as MaskShape) : 'rect';
  let points: MaskPoint[] | undefined;
  if (shape === 'path') {
    points = Array.isArray(r.points) ? (r.points.map(readMaskPoint).filter(Boolean) as MaskPoint[]).slice(0, MAX_MASK_POINTS) : [];
    // Uma forma por pontos sem pontos que bastem vira o retângulo da caixa.
    if (points.length < MIN_MASK_POINTS) {
      shape = 'rect';
      points = undefined;
    }
  }
  const mode: MaskMode = MASK_MODES.includes(r.mode as MaskMode) ? (r.mode as MaskMode) : 'add';
  const edits = points ? readEdgeEdits(r.edits, points.length) : [];
  return {
    shape,
    ...(r.invert === true ? { invert: true } : {}),
    ...(points ? { points } : {}),
    ...(withMode ? { mode } : {}),
    ...(r.person === true ? { person: true } : {}),
    ...(r.person === true && MASK_MODES.includes(r.retouch as MaskMode) ? { retouch: r.retouch as MaskMode } : {}),
    ...(edits.length ? { edits } : {}),
  };
}

export function normalizeMask(raw: unknown): ClipMask | null {
  const first = normalizeItem(raw, false);
  if (!first) return null;
  const more = Array.isArray((raw as { more?: unknown }).more)
    ? ((raw as { more: unknown[] }).more.map((m) => normalizeItem(m, true)).filter(Boolean) as MaskItem[]).slice(0, MAX_MASKS - 1)
    : [];
  return { ...first, ...(more.length ? { more } : {}) };
}

/** Os pontos que desenham a mesma forma de um retângulo ou elipse da caixa (para virar uma máscara por pontos). */
export function pointsForShape(shape: MaskShape): MaskPoint[] {
  if (shape === 'ellipse') {
    // Oito pontos em curva em volta da caixa: a curva que passa por eles fica bem perto da elipse.
    return Array.from({ length: 8 }, (_, i) => {
      const a = (i * Math.PI) / 4;
      return { x: r2(50 * Math.cos(a)), y: r2(50 * Math.sin(a)), smooth: true };
    });
  }
  return [
    { x: -50, y: -50 },
    { x: 50, y: -50 },
    { x: 50, y: 50 },
    { x: -50, y: 50 },
  ];
}

// ---------- o recorte por outra camada (track matte) ----------

/**
 * Alfa: a camada aparece onde a outra tem imagem. Luz: onde a outra é clara (branco mostra, preto esconde). Pessoa
 * ("Atrás da pessoa"): a camada some onde está o recorte da pessoa do vídeo (as máscaras de pessoa dele), e o vídeo
 * continua aparecendo.
 */
export type MatteMode = 'alpha' | 'luma' | 'person';
export const MATTE_MODES: MatteMode[] = ['alpha', 'luma', 'person'];
/** Os modos do recorte por outra camada (o de pessoa tem a seção dele, "Atrás da pessoa"). */
export const TRACK_MATTE_MODES: MatteMode[] = ['alpha', 'luma'];
export const MATTE_MODE_LABEL: Record<MatteMode, string> = { alpha: 'Alfa', luma: 'Luz', person: 'Pessoa' };

/** O recorte de uma camada por outra: a outra some da imagem e vira o molde desta. */
export interface ClipMatte {
  /** A camada que recorta (vídeo, título, imagem ou forma; no modo pessoa, o vídeo ou a imagem com a pessoa). */
  clipId: string;
  mode: MatteMode;
  /** Mostra o contrário: onde a outra NÃO tem imagem (ou é escura). Não vale no modo pessoa. */
  invert?: boolean;
}

export function normalizeMatte(raw: unknown): ClipMatte | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.clipId !== 'string' || !r.clipId) return null;
  const mode: MatteMode = MATTE_MODES.includes(r.mode as MatteMode) ? (r.mode as MatteMode) : 'alpha';
  return { clipId: r.clipId, mode, ...(r.invert === true && mode !== 'person' ? { invert: true } : {}) };
}

/** O recorte é o "Atrás da pessoa" (a outra camada continua aparecendo). */
export const isPersonMatte = (m: ClipMatte | null | undefined): boolean => m?.mode === 'person';

/**
 * Os ids das camadas que servem de molde para outra (essas não aparecem sozinhas na imagem). O vídeo do "Atrás da
 * pessoa" continua aparecendo: só a pessoa dele recorta.
 */
export function matteSources(p: { clips: Clip[] }): Set<string> {
  const out = new Set<string>();
  for (const c of p.clips) {
    const m = (c as { matte?: ClipMatte }).matte;
    if (m && isMaskKind(c.kind) && !isPersonMatte(m)) out.add(m.clipId);
  }
  return out;
}

/**
 * O clipe só com o recorte da pessoa, como máscaras comuns (as de pessoa viram as 1ªs, na ordem, com os números e a
 * forma animada delas): desenhado, ele mostra só a pessoa. null: o clipe não tem máscara de pessoa.
 */
export function personClone<C extends Clip>(c: C): C | null {
  const all = maskItems((c as { mask?: ClipMask }).mask);
  const keep = all.map((it, i) => ({ it, i })).filter((x) => x.it.person && !x.it.retouch);
  if (!keep.length || !isMaskKind(c.kind)) return null;
  const props = { ...c.props };
  for (const name of Object.keys(props)) if (maskIndexOfProp(name) >= 0 || maskPathIndex(name) >= 0) delete props[name];
  keep.forEach(({ i }, j) => {
    for (const key of MASK_KEYS) {
      const ap = c.props[maskPropName(i, key)];
      if (ap) props[maskPropName(j, key)] = ap;
    }
    const sh = c.props[maskPathProp(i)];
    if (sh) props[maskPathProp(j)] = sh;
  });
  const mask = fromMaskItems(keep.map(({ it }, j) => ({ shape: it.shape, invert: it.invert, points: it.points, ...(it.edits ? { edits: it.edits } : {}), ...(j ? { mode: it.mode ?? 'add' } : {}) })));
  return { ...c, props, mask } as C;
}

/** Os ajustes da borda do "Atrás da pessoa" (no vídeo da pessoa), em px do vídeo final. */
export const PERSON_EDGE_PROPS = ['personEdgeFeather', 'personEdgeOffset', 'personEdgeLeft', 'personEdgeTop', 'personEdgeRight'] as const;

/**
 * Quantos px do vídeo final vale 1 px do plano da camada no instante (o Tamanho dela). Na camada 3D é só uma
 * aproximação (a câmera também muda o tamanho).
 */
export const finalPxPerPlanePx = (c: Clip, timelineT: number): number => Math.max(0.01, evalClipProp(c, 'scale', timelineT));

/**
 * Projeto de antes de 21/dez/2026: os ajustes da borda estavam em px do plano (o vídeo com zoom 4,7× multiplicava o
 * degradê por 4,7). Passa para px do vídeo final sem mudar o que aparece: cada valor vezes o Tamanho daquele instante.
 */
export function personEdgeToFinalPx(c: Clip): void {
  const sc = c.props.scale;
  const at = (local: number) => Math.max(0.01, evalProp(sc, local, 1));
  for (const name of PERSON_EDGE_PROPS) {
    const ap = c.props[name];
    if (!ap) continue;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    c.props[name] = { ...ap, value: r2(ap.value * at(0)), keyframes: ap.keyframes.map((k) => ({ ...k, v: r2(k.v * at(k.t)) })) };
  }
}

/**
 * Molde da pessoa para camadas atrás: o degradê extra cresce para fora, nunca para dentro do cabelo. Os ajustes estão
 * em px do vídeo final; o desenho da máscara trabalha em px do plano (antes do Tamanho), então divide pelo Tamanho.
 */
export function personMatteClone<C extends Clip>(c: C, timelineT: number): C | null {
  const clone = personClone(c);
  if (!clone) return null;
  const k = finalPxPerPlanePx(c, timelineT);
  const tuning = {
    feather: evalClipProp(c, 'personEdgeFeather', timelineT) / k,
    offset: evalClipProp(c, 'personEdgeOffset', timelineT) / k,
    left: evalClipProp(c, 'personEdgeLeft', timelineT) / k,
    top: evalClipProp(c, 'personEdgeTop', timelineT) / k,
    right: evalClipProp(c, 'personEdgeRight', timelineT) / k,
  };
  if (Object.values(tuning).every((v) => v === 0)) return clone;
  return { ...clone, matteTuning: tuning } as C;
}

/** Luminância (0 a 1) de uma cor de 0 a 255 (Rec. 709, como o After Effects faz no recorte por luz). */
export const lumaOf = (r: number, g: number, b: number): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/**
 * Transforma uma imagem RGBA (não pré-multiplicada, como a getImageData devolve) no recorte por luz: branca, com a luz
 * vezes a opacidade de cada pixel no alfa.
 */
export function lumaToAlpha(data: Uint8ClampedArray): void {
  for (let o = 0; o < data.length; o += 4) {
    const a = data[o + 3];
    const v = a ? Math.round(lumaOf(data[o], data[o + 1], data[o + 2]) * a) : 0;
    data[o] = 255;
    data[o + 1] = 255;
    data[o + 2] = 255;
    data[o + 3] = v;
  }
}

// ---------- a máscara num instante ----------

/** Uma máscara num instante, pronta para desenhar. Posição e tamanho em frações do plano. */
export interface MaskGeom {
  shape: MaskShape;
  invert: boolean;
  /** Da 2ª em diante: como entra nas de antes (a 1ª é sempre a base). */
  mode?: MaskMode;
  /** Centro da caixa da máscara a partir do centro do plano (fração da largura e da altura do plano). */
  cx: number;
  cy: number;
  /** Largura e altura da caixa (fração do plano). */
  w: number;
  h: number;
  /** Cantos: fração do lado menor da máscara (0 a 0,5). Na forma por pontos, arredonda os pontos que não são curva. */
  radius: number;
  /** Borda suave (pixels do plano, na escala 1). */
  feather: number;
  /** Só no molde das camadas atrás da pessoa: parte extra da borda suave fica fora do contorno. */
  outerFeather?: number;
  /** Deslocamento do recorte usado apenas nas camadas atrás da pessoa, em pixels do plano. */
  edgeOffset?: number;
  edgeLeft?: number;
  edgeTop?: number;
  edgeRight?: number;
  /** Forma por pontos: os pontos em % da caixa. */
  points?: MaskPoint[];
  /** Forma por pontos: os ajustes locais da borda que valem neste instante (com a força do instante). */
  edits?: EdgeEditNow[];
}

/** Todas as máscaras de um clipe num instante, e o que a imagem da máscara guarda. */
export interface MaskSet {
  items: MaskGeom[];
  /**
   * Fora de todas as formas, a camada aparece (a 1ª invertida, por exemplo). Aí a imagem guarda o que ESCONDE (quem
   * desenha corta com `destination-out`) e o resto da camada, além do plano, continua aparecendo. Sem `cut`, a
   * imagem guarda o que MOSTRA (`destination-in`).
   */
  cut: boolean;
}

/** A máscara `index` do clipe no tempo `t` da linha do tempo (null: o clipe não tem essa máscara). */
export function maskAt(c: Clip, t: number, index = 0): MaskGeom | null {
  const m = (c as { mask?: ClipMask }).mask;
  if (!m || !isMaskKind(c.kind)) return null;
  const it = maskItems(m)[index];
  if (!it) return null;
  const local = t - c.start;
  const val = (key: MaskKey) => {
    const name = maskPropName(index, key);
    return evalProp(c.props[name], local, propDef(name)?.default ?? 0);
  };
  const tuning = (c as Clip & { matteTuning?: { feather: number; offset: number; left: number; top: number; right: number } }).matteTuning;
  const outerFeather = Math.max(0, tuning?.feather ?? 0);
  const edits = it.shape === 'path' && it.points ? edgeEditsAt(it.edits, local, finalPxPerPlanePx(c, t)) : [];
  return {
    shape: it.shape,
    invert: it.invert === true,
    ...(index > 0 ? { mode: it.mode ?? 'add' } : {}),
    cx: val('X') / 100,
    cy: val('Y') / 100,
    w: Math.max(0, val('W') / 100),
    h: Math.max(0, val('H') / 100),
    radius: Math.min(0.5, Math.max(0, val('Radius') / 100)),
    feather: Math.max(0, val('Feather')) + outerFeather,
    ...(outerFeather ? { outerFeather } : {}),
    ...(tuning?.offset ? { edgeOffset: tuning.offset } : {}),
    ...(tuning?.left ? { edgeLeft: tuning.left } : {}),
    ...(tuning?.top ? { edgeTop: tuning.top } : {}),
    ...(tuning?.right ? { edgeRight: tuning.right } : {}),
    ...(it.shape === 'path' && it.points ? { points: pathPointsAt(c, index, local) ?? it.points } : {}),
    ...(edits.length ? { edits } : {}),
  };
}

/** O que sobra do lado de fora de todas as formas (cobertura 0 em cada uma): 0 ou 1. */
function outsideValue(items: MaskGeom[]): number {
  let a = 0;
  items.forEach((g, i) => {
    const v = g.invert ? 1 : 0;
    a = i === 0 ? v : combine(a, v, g.mode ?? 'add');
  });
  return a;
}

/** Junta a máscara `v` no que as de antes deixaram (`a`). */
export function combine(a: number, v: number, mode: MaskMode): number {
  if (mode === 'subtract') return a * (1 - v);
  if (mode === 'intersect') return a * v;
  return a + v - a * v;
}

/**
 * As máscaras que recortam o clipe no tempo `t` (null: sem máscara). As de pessoa (recorte da pessoa) ficam de fora:
 * elas não recortam a própria camada.
 */
export function masksAt(c: Clip, t: number): MaskSet | null {
  return maskSetOf(c, t, false);
}

/** O recorte da pessoa do clipe no tempo `t`: as máscaras de pessoa juntas (null: o clipe não tem). */
export function personMasksAt(c: Clip, t: number): MaskSet | null {
  return maskSetOf(c, t, true);
}

function maskSetOf(c: Clip, t: number, person: boolean): MaskSet | null {
  const all = maskItems((c as { mask?: ClipMask }).mask);
  if (!all.length || !isMaskKind(c.kind)) return null;
  const items: MaskGeom[] = [];
  all.forEach((it, i) => {
    if (!!it.person !== person || it.retouch) return;
    const g = maskAt(c, t, i)!;
    // A 1ª do conjunto é a base (sem modo), mesmo que não seja a 1ª da lista.
    if (!items.length) delete g.mode;
    else g.mode ??= 'add';
    items.push(g);
  });
  if (!items.length) return null;
  return { items, cut: outsideValue(items) > 0.5 };
}

/** Todas as máscaras do clipe no tempo `t`, na ordem da lista (as de pessoa também): para desenhar na prévia. */
export function allMasksAt(c: Clip, t: number): MaskGeom[] {
  const n = maskCount(c);
  if (!n || !isMaskKind(c.kind)) return [];
  return Array.from({ length: n }, (_, i) => maskAt(c, t, i)!);
}

/** A pessoa foi contornada à mão neste clipe (uma máscara de pessoa)? */
export const hasPersonMask = (c: Clip): boolean => isMaskKind(c.kind) && maskItems((c as { mask?: ClipMask }).mask).some((it) => it.person && !it.retouch);

/** O clipe tem recorte da pessoa (automático ou contornado à mão)? */
export const hasPerson = (c: Clip): boolean => (c.kind === 'video' && c.cutout === true) || hasPersonMask(c);

/** Quem pode ter o recorte da pessoa: vídeo e imagem (uma foto). */
export const canHavePerson = (k: ClipKind): boolean => k === 'video' || k === 'image';

const toSet = (g: MaskGeom | MaskSet): MaskSet => ('items' in g ? g : { items: [g], cut: g.invert });

// ---------- o contorno da forma por pontos ----------

/** Bézier cúbica achatada em `n` passos (sem o primeiro ponto). */
function flatten(out: number[], x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
  const len = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
  const n = Math.max(4, Math.min(48, Math.ceil(len / 6)));
  for (let s = 1; s <= n; s++) {
    const u = s / n;
    const v = 1 - u;
    const a = v * v * v;
    const b = 3 * v * v * u;
    const c = 3 * v * u * u;
    const d = u * u * u;
    out.push(a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3);
  }
}

/** Quanto a alça puxa para o canto no arco arredondado (a cúbica que imita um quarto de círculo). */
const KAPPA = 0.5523;

/**
 * Os pontos (pixels do plano, a partir do canto de cima à esquerda) que a forma por pontos liga, já em retas curtas:
 * as curvas (pontos `smooth`, pela curva que passa por todos, Catmull-Rom) e os cantos arredondados (o raio da
 * máscara) achatados. [x0, y0, x1, y1, ...]; vazio com menos de 3 pontos.
 */
export function pathPolygon(g: PathGeom, pw: number, ph: number): number[] {
  return pathShape(g, pw, ph).poly;
}

type PathGeom = Pick<MaskGeom, 'cx' | 'cy' | 'w' | 'h' | 'radius' | 'points' | 'edgeLeft' | 'edgeTop' | 'edgeRight' | 'edits'>;

/** O contorno achatado e, com ajustes de suavizar, a borda suave a mais de cada vértice (px do plano). */
interface PathShape {
  poly: number[];
  soft: Float32Array | null;
}

/**
 * O contorno achatado da forma por pontos (o de `pathPolygon`) com os ajustes locais da borda já aplicados, e a borda
 * suave a mais em cada vértice (dos ajustes de suavizar).
 */
function pathShape(g: PathGeom, pw: number, ph: number): PathShape {
  const { poly, where, n } = basePath(g, pw, ph);
  if (!g.edits?.length || n < MIN_MASK_POINTS) return { poly, soft: null };
  return applyEdgeEdits(poly, where, n, g.edits);
}

/** O contorno achatado sem os ajustes locais, com o lugar (ponto + fração) de cada vértice. */
function basePath(g: PathGeom, pw: number, ph: number): { poly: number[]; where: number[]; n: number } {
  const src = g.points ?? [];
  const n = src.length;
  if (n < MIN_MASK_POINTS) return { poly: [], where: [], n };
  const bx = pw / 2 + g.cx * pw;
  const by = ph / 2 + g.cy * ph;
  const bw = g.w * pw;
  const bh = g.h * ph;
  const xs = src.map((p) => bx + (p.x / 100) * bw);
  const ys = src.map((p) => by + (p.y / 100) * bh);
  // Corrige uma região sem reescrever os keyframes rastreados. A influência cai suavemente até o lado oposto.
  if (g.edgeLeft || g.edgeRight || g.edgeTop) {
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    for (let i = 0; i < n; i++) {
      const u = (xs[i] - minX) / spanX;
      const v = (ys[i] - minY) / spanY;
      xs[i] += (g.edgeRight ?? 0) * u - (g.edgeLeft ?? 0) * (1 - u);
      ys[i] -= (g.edgeTop ?? 0) * (1 - v);
    }
  }
  const r = g.radius > 0 ? g.radius * Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) : 0;
  // Para cada ponto: onde a forma chega nele (entry), de onde ela sai (exit) e as alças das retas/curvas vizinhas.
  const entry: [number, number][] = [];
  const exit: [number, number][] = [];
  const hin: [number, number][] = [];
  const hout: [number, number][] = [];
  const corner: (number[] | null)[] = [];
  for (let i = 0; i < n; i++) {
    const pi = (i + n - 1) % n;
    const ni = (i + 1) % n;
    const vx = xs[i];
    const vy = ys[i];
    if (src[i].smooth) {
      const tx = (xs[ni] - xs[pi]) / 2;
      const ty = (ys[ni] - ys[pi]) / 2;
      entry.push([vx, vy]);
      exit.push([vx, vy]);
      hin.push([-tx / 3, -ty / 3]);
      hout.push([tx / 3, ty / 3]);
      corner.push(null);
      continue;
    }
    hin.push([0, 0]);
    hout.push([0, 0]);
    const lin = Math.hypot(xs[pi] - vx, ys[pi] - vy);
    const lout = Math.hypot(xs[ni] - vx, ys[ni] - vy);
    const rr = Math.min(r, lin / 2, lout / 2);
    if (rr > 1e-6 && lin > 1e-9 && lout > 1e-9) {
      const e: [number, number] = [vx + ((xs[pi] - vx) * rr) / lin, vy + ((ys[pi] - vy) * rr) / lin];
      const x: [number, number] = [vx + ((xs[ni] - vx) * rr) / lout, vy + ((ys[ni] - vy) * rr) / lout];
      entry.push(e);
      exit.push(x);
      const arc: number[] = [];
      flatten(arc, e[0], e[1], e[0] + (vx - e[0]) * KAPPA, e[1] + (vy - e[1]) * KAPPA, x[0] + (vx - x[0]) * KAPPA, x[1] + (vy - x[1]) * KAPPA, x[0], x[1]);
      corner.push(arc);
    } else {
      entry.push([vx, vy]);
      exit.push([vx, vy]);
      corner.push(null);
    }
  }
  const out: number[] = [];
  // O lugar de cada vértice no contorno (número do ponto + fração do lado): os ajustes locais da borda se prendem nele.
  const where: number[] = [];
  const mark = (from: number, to: number) => {
    const added = out.length / 2 - where.length;
    for (let k = 1; k <= added; k++) where.push(from + ((to - from) * k) / added);
  };
  for (let i = 0; i < n; i++) {
    const ni = (i + 1) % n;
    if (i === 0) {
      out.push(entry[0][0], entry[0][1]);
      where.push(0);
    }
    const arc = corner[i];
    if (arc) {
      out.push(...arc);
      mark(i, i);
    }
    const [ax, ay] = exit[i];
    const [bx2, by2] = entry[ni];
    const straight = !hout[i][0] && !hout[i][1] && !hin[ni][0] && !hin[ni][1];
    if (straight) {
      if (ni !== 0) {
        out.push(bx2, by2);
        mark(i, i + 1);
      }
    } else {
      flatten(out, ax, ay, ax + hout[i][0], ay + hout[i][1], bx2 + hin[ni][0], by2 + hin[ni][1], bx2, by2);
      mark(i, i + 1);
      // A volta para o primeiro ponto já está no começo.
      if (ni === 0) {
        out.length -= 2;
        where.length -= 1;
      }
    }
  }
  return { poly: out, where, n };
}

/** O contorno da forma por pontos (sem os ajustes locais) para achar lugares nele: vértices, lugares e comprimentos. */
export interface ContourPlaces {
  poly: number[];
  where: number[];
  /** Comprimento ao longo do contorno até cada vértice (px do plano); o último é o contorno inteiro. */
  cum: number[];
  n: number;
}

export function contourPlaces(g: MaskGeom, pw: number, ph: number): ContourPlaces {
  const { poly, where, n } = basePath(g, pw, ph);
  const m = poly.length / 2;
  const cum = [0];
  for (let k = 0; k < m; k++) {
    const kn = (k + 1) % m;
    cum.push(cum[k] + Math.hypot(poly[kn * 2] - poly[k * 2], poly[kn * 2 + 1] - poly[k * 2 + 1]));
  }
  return { poly, where, cum, n };
}

/** O lugar do contorno mais perto do ponto (x, y) (px do plano): o lugar (ponto + fração), o comprimento até ali e a distância. */
export function placeNear(cp: ContourPlaces, x: number, y: number): { at: number; arc: number; dist: number } | null {
  const m = cp.poly.length / 2;
  if (m < 3) return null;
  let best = { at: 0, arc: 0, dist: Infinity };
  for (let k = 0; k < m; k++) {
    const kn = (k + 1) % m;
    const d = segDist(x, y, cp.poly[k * 2], cp.poly[k * 2 + 1], cp.poly[kn * 2], cp.poly[kn * 2 + 1]);
    if (d < best.dist) {
      const pa = cp.where[k];
      const pb = kn === 0 ? cp.n : cp.where[kn];
      best = { at: (pa + (pb - pa) * segU) % cp.n, arc: cp.cum[k] + (cp.cum[k + 1] - cp.cum[k]) * segU, dist: d };
    }
  }
  return best;
}

/** O lugar (ponto + fração) a `arc` px do começo, ao longo do contorno (dá a volta). */
export function placeAtArc(cp: ContourPlaces, arc: number): number {
  const m = cp.poly.length / 2;
  const L = cp.cum[m];
  if (!(L > 0)) return 0;
  const a = ((arc % L) + L) % L;
  let k = 0;
  while (k < m - 1 && cp.cum[k + 1] < a) k++;
  const u = cp.cum[k + 1] > cp.cum[k] ? (a - cp.cum[k]) / (cp.cum[k + 1] - cp.cum[k]) : 0;
  const pa = cp.where[k];
  const pb = k + 1 < m ? cp.where[k + 1] : cp.n;
  return (pa + (pb - pa) * u) % cp.n;
}

/**
 * O contorno de qualquer máscara (pixels do plano, a partir do canto de cima à esquerda), para desenhar na prévia:
 * o retângulo com os cantos, a elipse ou a forma por pontos. [x0, y0, x1, y1, ...].
 */
export function maskOutline(g: MaskGeom, pw: number, ph: number): number[] {
  if (g.shape === 'path') return pathPolygon(g, pw, ph);
  const cx = pw / 2 + g.cx * pw;
  const cy = ph / 2 + g.cy * ph;
  const hw = (g.w * pw) / 2;
  const hh = (g.h * ph) / 2;
  if (g.shape === 'ellipse') {
    const out: number[] = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      out.push(cx + hw * Math.cos(a), cy + hh * Math.sin(a));
    }
    return out;
  }
  return pathPolygon({ cx: g.cx, cy: g.cy, w: g.w, h: g.h, radius: g.radius, points: pointsForShape('rect') }, pw, ph);
}

const polyCache = new WeakMap<MaskGeom, { pw: number; ph: number; shape: PathShape }>();
function cachedShape(g: MaskGeom, pw: number, ph: number): PathShape {
  const hit = polyCache.get(g);
  if (hit && hit.pw === pw && hit.ph === ph) return hit.shape;
  const shape = pathShape(g, pw, ph);
  polyCache.set(g, { pw, ph, shape });
  return shape;
}
const cachedPolygon = (g: MaskGeom, pw: number, ph: number): number[] => cachedShape(g, pw, ph).poly;

/** A maior borda suave a mais dos ajustes locais (px do plano). */
const maxEditSoft = (g: MaskGeom): number => (g.edits?.length ? Math.max(0, ...g.edits.map((e) => e.soft)) : 0);

/** Onde (0 a 1) caiu, no segmento, o ponto mais perto da última conta de segDist. */
let segU = 0;
/** Distância do ponto (px, py) ao segmento (ax, ay)–(bx, by). */
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let u = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  segU = u;
  return Math.hypot(px - (ax + u * dx), py - (ay + u * dy));
}

/** A distância com sinal até a borda da forma por pontos e a borda suave a mais do ajuste local mais perto. */
function pathDistance(g: MaskGeom, x: number, y: number, pw: number, ph: number): { d: number; soft: number } {
  const { poly, soft } = cachedShape(g, pw, ph);
  const n = poly.length / 2;
  if (n < 3) return { d: Infinity, soft: 0 };
  let d = Infinity;
  let sf = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const v = segDist(x, y, poly[j * 2], poly[j * 2 + 1], poly[i * 2], poly[i * 2 + 1]);
    if (v < d) {
      d = v;
      if (soft) sf = soft[j] + (soft[i] - soft[j]) * segU;
    }
  }
  return { d: insidePoly(poly, x, y) ? -d : d, soft: sf };
}

/** O ponto está dentro do polígono (regra par-ímpar)? */
function insidePoly(poly: number[], x: number, y: number): boolean {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = poly[i * 2];
    const ay = poly[i * 2 + 1];
    const bx = poly[j * 2];
    const by = poly[j * 2 + 1];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/**
 * Distância com sinal (pixels do plano) do ponto (`x`, `y`) — também em pixels do plano, a partir do canto de cima à
 * esquerda — até a borda da máscara: negativa dentro, positiva fora. Na elipse é a aproximação de Quílez (exata nos
 * eixos e boa o bastante para a borda suave).
 */
export function maskDistance(g: MaskGeom, x: number, y: number, pw: number, ph: number): number {
  if (g.shape === 'path') return pathDistance(g, x, y, pw, ph).d;
  const hw = (g.w * pw) / 2;
  const hh = (g.h * ph) / 2;
  if (hw <= 0 || hh <= 0) return Infinity;
  const px = Math.abs(x - (pw / 2 + g.cx * pw));
  const py = Math.abs(y - (ph / 2 + g.cy * ph));
  if (g.shape === 'ellipse') {
    const k0 = Math.hypot(px / hw, py / hh);
    const k1 = Math.hypot(px / (hw * hw), py / (hh * hh));
    if (k1 === 0) return -Math.min(hw, hh);
    return (k0 * (k0 - 1)) / k1;
  }
  const r = g.radius * 2 * Math.min(hw, hh);
  const qx = px - hw + r;
  const qy = py - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/** A curva em S da borda suave: 1 dentro, 0 fora, `ramp` de largura centrada na borda. */
function soft(d: number, ramp: number): number {
  const u = Math.min(1, Math.max(0, 0.5 - d / ramp));
  return u * u * (3 - 2 * u);
}

/**
 * Quanto do ponto fica (0 a 1) pela forma, sem o inverter: 1 dentro, 0 fora, e a borda suave no meio (uma curva em
 * S de largura `feather` centrada na borda). `pixel` é o tamanho de um pixel da imagem da máscara em pixels do plano:
 * sem borda suave, a borda ainda fica lisa nessa largura.
 */
export function maskCoverage(g: MaskGeom, x: number, y: number, pw: number, ph: number, pixel = 1): number {
  // A borda suave a mais de um ajuste local (o pincel de suavizar) soma à da máscara, só perto dele.
  const { d, soft: extra } = g.shape === 'path' ? pathDistance(g, x, y, pw, ph) : { d: maskDistance(g, x, y, pw, ph), soft: 0 };
  if (d === Infinity) return 0;
  return soft(d - (g.outerFeather ?? 0) / 2 - (g.edgeOffset ?? 0), Math.max(g.feather, pixel) + extra);
}

/** O que vale na imagem: a cobertura, ou o contrário dela com o inverter. */
export function maskAlpha(g: MaskGeom, x: number, y: number, pw: number, ph: number, pixel = 1): number {
  const a = maskCoverage(g, x, y, pw, ph, pixel);
  return g.invert ? 1 - a : a;
}

/** Quanto do ponto aparece pelo conjunto das máscaras (com inverter e modos). */
export function maskSetAlpha(set: MaskSet, x: number, y: number, pw: number, ph: number, pixel = 1): number {
  let a = 0;
  set.items.forEach((g, i) => {
    const v = maskAlpha(g, x, y, pw, ph, pixel);
    a = i === 0 ? v : combine(a, v, g.mode ?? 'add');
  });
  return a;
}

/** Maior lado da imagem da máscara (a placa de vídeo estica o resto). */
export const MASK_MAX_SIDE = 2048;

/**
 * Tamanho da imagem da máscara de um plano de `pw`×`ph` pixels do projeto desenhado na escala `k` (pixels do canvas
 * por pixel do projeto): o tamanho em que ele aparece na escala 1, sem passar de MASK_MAX_SIDE.
 */
export function maskImageSize(pw: number, ph: number, k: number): { w: number; h: number } {
  const s = Math.min(k, MASK_MAX_SIDE / Math.max(1, pw), MASK_MAX_SIDE / Math.max(1, ph));
  return { w: Math.max(1, Math.round(pw * s)), h: Math.max(1, Math.round(ph * s)) };
}

/** A borda suave ocupa pelo menos tantos pixels da imagem reduzida (ver softMaskScale). */
const SOFT_MASK_RAMP = 64;
/** A imagem da máscara de borda larga encolhe no máximo tantas vezes em cada lado. */
const SOFT_MASK_MAX = 8;

/** Para o teste de ponta a ponta comparar a imagem com e sem a imagem reduzida; `reduced` conta as vezes. */
export const softMask = { enabled: true, reduced: 0 };

/**
 * A escala em que a imagem da máscara pode ser pintada quando quem desenha a estica sobre o plano com suavização (o
 * canvas comum e a placa de vídeo): com a borda suave bem larga em todas as formas, a imagem não tem detalhe fino, e
 * uma imagem até 8 vezes menor em cada lado, esticada, dá a mesma transparência (diferença de 1 ou 2 em 255, só onde
 * a borda faz quina). Máscara animada é repintada e mandada à placa a cada quadro: com 16 a 64 vezes menos pixels,
 * isso quase some. Sem borda larga, ou com ajuste local da borda (pincel), devolve `k`.
 */
export function softMaskScale(gs: MaskGeom | MaskSet, pw: number, ph: number, k: number): number {
  const items = 'items' in gs ? gs.items : [gs];
  if (!softMask.enabled || !items.length || items.some((g) => g.edits?.length)) return k;
  const { w } = maskImageSize(pw, ph, k);
  // Pixels da imagem por pixel do plano, como ela seria pintada inteira.
  const s = w / Math.max(1, pw);
  const ramp = Math.min(...items.map((g) => g.feather)) * s;
  const by = Math.min(SOFT_MASK_MAX, Math.floor(ramp / SOFT_MASK_RAMP));
  if (by < 2) return k;
  softMask.reduced++;
  return s / by;
}

/** A caixa (em pixels da imagem) que a forma pode cobrir, com a borda suave. */
function coverBox(g: MaskGeom, iw: number, ih: number, pw: number, ph: number): [number, number, number, number] | null {
  const sx = pw / iw;
  const sy = ph / ih;
  const pixel = Math.max(sx, sy);
  const pad = (Math.max(g.feather, pixel) + maxEditSoft(g)) / 2 + (g.outerFeather ?? 0) / 2 + Math.abs(g.edgeOffset ?? 0) + pixel;
  let l: number;
  let r: number;
  let t: number;
  let b: number;
  if (g.shape === 'path') {
    const poly = cachedPolygon(g, pw, ph);
    if (poly.length < 6) return null;
    l = r = poly[0];
    t = b = poly[1];
    for (let i = 2; i < poly.length; i += 2) {
      l = Math.min(l, poly[i]);
      r = Math.max(r, poly[i]);
      t = Math.min(t, poly[i + 1]);
      b = Math.max(b, poly[i + 1]);
    }
  } else {
    l = pw / 2 + g.cx * pw - (g.w * pw) / 2;
    r = l + g.w * pw;
    t = ph / 2 + g.cy * ph - (g.h * ph) / 2;
    b = t + g.h * ph;
  }
  const x0 = Math.max(0, Math.floor((l - pad) / sx));
  const x1 = Math.min(iw, Math.ceil((r + pad) / sx));
  const y0 = Math.max(0, Math.floor((t - pad) / sy));
  const y1 = Math.min(ih, Math.ceil((b + pad) / sy));
  return x1 > x0 && y1 > y0 ? [x0, x1, y0, y1] : null;
}

/** Um pedaço da imagem da máscara, em pixels dela: [x0, x1) × [y0, y1). */
export type MaskRegion = [x0: number, x1: number, y0: number, y1: number];

/**
 * Onde o conjunto de máscaras pode mostrar alguma coisa, em pixels da imagem da máscara (`iw`×`ih` para um plano de
 * `pw`×`ph`), com a borda suave: fora dessa caixa a imagem é toda transparente. null: pode mostrar em qualquer lugar
 * (invertida, o que mostra é o lado de fora) ou nada. Uma faixa fina do logo ocupa uma tira da imagem: quem recorta só
 * precisa desse pedaço.
 */
export function maskShowBox(gs: MaskGeom | MaskSet, iw: number, ih: number, pw: number, ph: number): MaskRegion | null {
  const set = toSet(gs);
  if (set.cut || !set.items.length) return null;
  type Area = MaskRegion | 'all' | 'none';
  const join = (a: Area, v: Area): Area =>
    a === 'none' ? v : v === 'none' ? a : a === 'all' || v === 'all' ? 'all' : [Math.min(a[0], v[0]), Math.max(a[1], v[1]), Math.min(a[2], v[2]), Math.max(a[3], v[3])];
  const cross = (a: Area, v: Area): Area => {
    if (a === 'none' || v === 'all') return a;
    if (v === 'none') return 'none';
    const r: MaskRegion = a === 'all' ? v : [Math.max(a[0], v[0]), Math.min(a[1], v[1]), Math.max(a[2], v[2]), Math.min(a[3], v[3])];
    return r[1] <= r[0] || r[3] <= r[2] ? 'none' : r;
  };
  let a: Area = 'none';
  for (let i = 0; i < set.items.length; i++) {
    const g = set.items[i];
    const v: Area = g.invert ? 'all' : (coverBox(g, iw, ih, pw, ph) ?? 'none');
    const mode = i === 0 ? 'add' : (g.mode ?? 'add');
    // Tirar nunca aumenta o que aparece; somar junta as caixas; cruzar fica com o pedaço comum.
    if (mode === 'add') a = join(a, v);
    else if (mode === 'intersect') a = cross(a, v);
  }
  return a === 'all' || a === 'none' ? null : a;
}

/**
 * A cobertura (0 a 1, sem o inverter) de uma forma em `buf` (zerado antes), só na caixa dela. `buf` guarda o pedaço
 * `region` da imagem iw×ih (a imagem inteira, sem ele). A forma por pontos vai linha a linha: dentro/fora pelos
 * cruzamentos da linha com o contorno, e a distância exata só perto da borda (onde a borda suave muda o valor).
 */
function coverInto(buf: Float32Array, iw: number, ih: number, g: MaskGeom, pw: number, ph: number, region: MaskRegion = [0, iw, 0, ih]): void {
  const box = coverBox(g, iw, ih, pw, ph);
  if (!box) return;
  const [rx0, rx1, ry0, ry1] = region;
  const rw = rx1 - rx0;
  const x0 = Math.max(box[0], rx0);
  const x1 = Math.min(box[1], rx1);
  const y0 = Math.max(box[2], ry0);
  const y1 = Math.min(box[3], ry1);
  if (x1 <= x0 || y1 <= y0) return;
  const sx = pw / iw;
  const sy = ph / ih;
  const pixel = Math.max(sx, sy);
  if (g.shape !== 'path') {
    // No retângulo, o miolo de cada linha está todo dentro (cobertura 1, sem conta): só a faixa da borda é calculada.
    // Uma máscara que se mexe é pintada de novo a cada quadro, e o miolo é quase toda a imagem.
    const hw = (g.w * pw) / 2;
    const hh = (g.h * ph) / 2;
    const mx = pw / 2 + g.cx * pw;
    const my = ph / 2 + g.cy * ph;
    const r = g.radius * 2 * Math.min(hw, hh);
    // Distância (negativa: dentro) a partir da qual a cobertura já é 1, com uma folga mínima.
    const full = (g.outerFeather ?? 0) / 2 + (g.edgeOffset ?? 0) - Math.max(g.feather, pixel) / 2 - 1e-6;
    const lim = Math.min(0, full + r);
    const core = g.shape === 'rect' && hw > 0 && hh > 0 ? hw - r + lim : -1;
    for (let j = y0; j < y1; j++) {
      const y = (j + 0.5) * sy;
      let i0 = x1;
      let i1 = x1;
      if (core > 0 && Math.abs(y - my) - hh + r <= lim) {
        // Os pixels com o centro a até `core` do meio da máscara.
        i0 = Math.max(x0, Math.ceil((mx - core) / sx - 0.5));
        i1 = Math.min(x1, Math.floor((mx + core) / sx - 0.5) + 1);
        if (i1 <= i0) i0 = i1 = x1;
      }
      let o = (j - ry0) * rw + (x0 - rx0);
      for (let i = x0; i < i0; i++, o++) buf[o] = maskCoverage(g, (i + 0.5) * sx, y, pw, ph, pixel);
      for (let i = i0; i < i1; i++, o++) buf[o] = 1;
      for (let i = i1; i < x1; i++, o++) buf[o] = maskCoverage(g, (i + 0.5) * sx, y, pw, ph, pixel);
    }
    return;
  }
  const { poly, soft: vsoft } = cachedShape(g, pw, ph);
  const n = poly.length / 2;
  const ramp = Math.max(g.feather, pixel);
  const shift = (g.outerFeather ?? 0) / 2 + (g.edgeOffset ?? 0);
  const R = (ramp + (vsoft ? maxEditSoft(g) : 0)) / 2 + Math.abs(shift);
  const dist = new Float64Array(x1 - x0);
  // A borda suave a mais do segmento mais perto de cada pixel (ajustes locais de suavizar).
  const dsoft = vsoft ? new Float32Array(x1 - x0) : null;
  const xs: number[] = [];
  for (let j = y0; j < y1; j++) {
    const y = (j + 0.5) * sy;
    xs.length = 0;
    dist.fill(Infinity);
    for (let a = 0, b = n - 1; a < n; b = a++) {
      const ax = poly[a * 2];
      const ay = poly[a * 2 + 1];
      const bx = poly[b * 2];
      const by = poly[b * 2 + 1];
      if (ay > y !== by > y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      // Perto da borda: só o pedaço do segmento que fica a menos de R desta linha.
      const lo = Math.min(ay, by);
      const hi = Math.max(ay, by);
      if (lo - R > y || hi + R < y) continue;
      let ex0: number;
      let ex1: number;
      if (hi - lo < 1e-9) {
        ex0 = Math.min(ax, bx);
        ex1 = Math.max(ax, bx);
      } else {
        const ua = Math.min(1, Math.max(0, (y - R - ay) / (by - ay)));
        const ub = Math.min(1, Math.max(0, (y + R - ay) / (by - ay)));
        const xa = ax + ua * (bx - ax);
        const xb = ax + ub * (bx - ax);
        ex0 = Math.min(xa, xb);
        ex1 = Math.max(xa, xb);
      }
      const i0 = Math.max(x0, Math.floor((ex0 - R) / sx));
      const i1 = Math.min(x1, Math.ceil((ex1 + R) / sx));
      for (let i = i0; i < i1; i++) {
        const d = segDist((i + 0.5) * sx, y, ax, ay, bx, by);
        if (d < dist[i - x0]) {
          dist[i - x0] = d;
          // O segmento vai de b (o de antes) até a: segU conta a partir de a.
          if (dsoft) dsoft[i - x0] = vsoft![a] + (vsoft![b] - vsoft![a]) * segU;
        }
      }
    }
    xs.sort((p, q) => p - q);
    let k = 0;
    let inside = false;
    for (let i = x0, o = (j - ry0) * rw + (x0 - rx0); i < x1; i++, o++) {
      const x = (i + 0.5) * sx;
      while (k < xs.length && xs[k] <= x) {
        inside = !inside;
        k++;
      }
      const d = dist[i - x0];
      buf[o] = d >= R ? (inside ? 1 : 0) : soft((inside ? -d : d) - shift, dsoft ? ramp + dsoft[i - x0] : ramp);
    }
  }
}

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/**
 * Pinta a imagem da máscara (RGBA, branco com o valor no alfa) de `iw`×`ih` pixels para um plano de `pw`×`ph`. Com
 * uma máscara só, é a cobertura da forma (sem o inverter: quem desenha inverte, com `destination-out`). Com várias,
 * o conjunto já combinado: o que mostra, ou (com `cut`) o que esconde. Com `region`, só esse pedaço da imagem
 * (`out` do tamanho dele): os mesmos pixels que a imagem inteira teria ali.
 */
export function fillMaskAlpha(out: Uint8ClampedArray, iw: number, ih: number, gs: MaskGeom | MaskSet, pw: number, ph: number, region: MaskRegion = [0, iw, 0, ih]): void {
  const set = toSet(gs);
  out.fill(0);
  if (!set.items.length) return;
  // Um pixel por vez numa escrita só (branco com o valor no alfa), quando a memória deixa: a imagem de uma máscara
  // que se mexe é pintada a cada quadro.
  const words = LITTLE_ENDIAN && out.byteOffset % 4 === 0 ? new Uint32Array(out.buffer, out.byteOffset, out.length >> 2) : null;
  const put = (o: number, a: number) => {
    if (a <= 0) return;
    out[o * 4] = 255;
    out[o * 4 + 1] = 255;
    out[o * 4 + 2] = 255;
    out[o * 4 + 3] = Math.round(Math.min(1, a) * 255);
  };
  const buf = new Float32Array((region[1] - region[0]) * (region[3] - region[2]));
  if (set.items.length === 1) {
    coverInto(buf, iw, ih, set.items[0], pw, ph, region);
    if (words) {
      for (let o = 0; o < buf.length; o++) {
        const a = buf[o];
        if (a > 0) words[o] = a >= 1 ? 0xffffffff : ((Math.round(a * 255) << 24) | 0xffffff) >>> 0;
      }
    } else for (let o = 0; o < buf.length; o++) put(o, buf[o]);
    return;
  }
  const acc = new Float32Array(buf.length);
  set.items.forEach((g, i) => {
    if (i > 0) buf.fill(0);
    coverInto(buf, iw, ih, g, pw, ph, region);
    const mode = g.mode ?? 'add';
    for (let o = 0; o < buf.length; o++) {
      const v = g.invert ? 1 - buf[o] : buf[o];
      acc[o] = i === 0 ? v : combine(acc[o], v, mode);
    }
  });
  for (let o = 0; o < acc.length; o++) put(o, set.cut ? 1 - acc[o] : acc[o]);
}

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Chave da imagem da máscara (a mesma imagem serve enquanto as formas e o tamanho não mudam). */
export function maskKey(gs: MaskGeom | MaskSet, iw: number, ih: number, pw: number, ph: number): string {
  const set = toSet(gs);
  const parts = set.items.map((g) =>
    [g.shape, set.items.length > 1 ? `${g.invert ? 'i' : ''}${g.mode ?? ''}` : '', r4(g.cx), r4(g.cy), r4(g.w), r4(g.h), r4(g.radius), r4(g.feather), r4(g.outerFeather ?? 0), r4(g.edgeOffset ?? 0), r4(g.edgeLeft ?? 0), r4(g.edgeTop ?? 0), r4(g.edgeRight ?? 0), g.points ? JSON.stringify(g.points) : '', g.edits?.length ? JSON.stringify(g.edits.map((e) => [r4(e.at), r4(e.span), r4(e.blend), r4(e.push), r4(e.soft)])) : ''].join(','),
  );
  return [...parts, set.items.length > 1 && set.cut ? 'cut' : '', iw, ih, r4(pw), r4(ph)].join('|');
}

/** Valores de repouso de uma máscara nova (em % do plano; cantos em % do lado menor; borda em px). */
export const MASK_DEFAULTS: Record<MaskProp, number> = { maskX: 0, maskY: 0, maskW: 60, maskH: 60, maskRadius: 0, maskFeather: 0 };

/** Máscaras prontas da galeria: a forma e os números de partida. `aspect` = largura ÷ altura do plano. */
export interface MaskTemplate {
  id: string;
  label: string;
  hint: string;
  shape: MaskShape;
  invert?: boolean;
  values: (aspect: number) => Partial<Record<MaskProp, number>>;
}

/** Altura (%) que faz a máscara de largura `w` (%) ser um quadrado num plano de proporção `aspect`. */
const square = (w: number, aspect: number) => Math.round(Math.min(100, w * aspect) * 10) / 10;

export const MASK_TEMPLATES: MaskTemplate[] = [
  { id: 'rect', label: 'Quadro', hint: 'Um retângulo no meio: arraste as alças na prévia.', shape: 'rect', values: () => ({ maskW: 60, maskH: 60 }) },
  {
    id: 'rounded',
    label: 'Redondo',
    hint: 'Quadrado de cantos arredondados no meio.',
    shape: 'rect',
    values: (a) => ({ maskW: Math.round(Math.min(50, 50 / Math.max(a, 1e-3)) * 10) / 10, maskH: square(Math.min(50, 50 / Math.max(a, 1e-3)), a), maskRadius: 22 }),
  },
  { id: 'circle', label: 'Círculo', hint: 'Um círculo no meio (bom para um rosto).', shape: 'ellipse', values: (a) => ({ maskW: Math.round(Math.min(45, 45 / Math.max(a, 1e-3)) * 10) / 10, maskH: square(Math.min(45, 45 / Math.max(a, 1e-3)), a) }) },
  { id: 'spot', label: 'Foco', hint: 'Elipse com a borda bem suave: escurece os cantos (vinheta).', shape: 'ellipse', values: () => ({ maskW: 95, maskH: 95, maskFeather: 160 }) },
  { id: 'band', label: 'Cinema', hint: 'Corta em cima e embaixo, como num filme.', shape: 'rect', values: () => ({ maskW: 100, maskH: 76 }) },
  { id: 'left', label: 'Esquerda', hint: 'Só a metade da esquerda (tela dividida).', shape: 'rect', values: () => ({ maskX: -25, maskW: 50, maskH: 100 }) },
  { id: 'right', label: 'Direita', hint: 'Só a metade da direita (tela dividida).', shape: 'rect', values: () => ({ maskX: 25, maskW: 50, maskH: 100 }) },
  { id: 'hole', label: 'Furo', hint: 'Esconde um círculo no meio e mostra o resto (inverter).', shape: 'ellipse', invert: true, values: (a) => ({ maskW: 30, maskH: square(30, a), maskFeather: 8 }) },
];
