// Zoom da cena e zoom que atravessa o corte. Os dois viram poucos keyframes de Tamanho e Posição do próprio vídeo, com a
// mesma curva nos três: assim o ponto focal não sai do lugar em nenhum quadro, e a pessoa continua podendo mexer em cada
// ponto e em cada curva. As camadas de cima (títulos, imagens, formas) vão junto presas ao quadro do vídeo (`framePin`),
// sem keyframe nenhum. O tamanho nunca passa do que o vídeo cobre: sem borda preta (src/core/bars.ts).

import { type ClipPin, groupOf, settled } from './attach';
import { coverAnywhere, coverScale, coverSpot, NO_BARS, type Spot, type UsefulBox, usefulBox } from './bars';
import { type SceneSolve, toVideo, videoPlace } from './glue';
import { type Clip, type Curve, type Easing, type ImageClip, in3D, type Keyframe, type Layer3DClip, type Project, type VideoClip, findClip, newId } from './model';
import type { Op } from './operations';
import { evalClipProp, evalProp, flatTurn, propDef } from './properties';
import { toSource } from './speed';
import { round } from './time';
import { seamAfter } from './transitions';

export type SceneZoomOp = {
  op: 'sceneZoom';
  clipId: string;
  /** Tamanho (o mesmo do painel: 1 = 100%) no começo e no fim. */
  from?: number;
  to?: number;
  /** Quando começa e acaba (s da linha do tempo). */
  start?: number;
  end?: number;
  /** O ponto focal, em px do projeto, visto no instante `time`. */
  at?: [number, number];
  time?: number;
  /** O ponto focal vai para o meio do quadro (senão, fica onde está). */
  center?: boolean;
  ease?: Easing;
  curve?: Curve;
  /** Títulos, imagens e formas de cima vão junto. */
  carry?: boolean;
  /** Aceita borda preta. */
  bars?: boolean;
  remove?: boolean;
};

export type CutZoomOp = {
  op: 'cutZoom';
  /** O vídeo de antes do corte. */
  clipId: string;
  dir?: 'in' | 'out';
  /** Quanto cresce (ou encolhe) antes e depois do corte: 1.3 = 30%. */
  zoom?: number;
  zoomAfter?: number;
  /** Segundos de cada lado. */
  before?: number;
  after?: number;
  at?: [number, number];
  carry?: boolean;
  remove?: boolean;
};

/** Os keyframes de cada zoom têm um grupo próprio (é por ele que o painel lê de volta o que está valendo). */
export const ZOOM = 'zoom da cena';
export const ZOOM_CENTER = 'zoom ao meio';
export const CUT_BEFORE = 'zoom até o corte';
export const CUT_AFTER = 'zoom depois do corte';
const SCENE = [ZOOM, ZOOM_CENTER];
const CUT = [CUT_BEFORE, CUT_AFTER];

export const CUT_ZOOM = { dir: 'in' as const, zoom: 1.3, before: 0.4, after: 0.4 };
export const ZOOM_STEP = 1.25;
export const CUT_ZOOM_MAX = 4;
const MIN_SPAN = 0.05;
const PROPS = ['scale', 'x', 'y'] as const;
type ZoomProp = (typeof PROPS)[number];
type Zoomed = VideoClip | ImageClip;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export function zoomBlock(c: Clip | undefined): string | null {
  if (!c || (c.kind !== 'video' && c.kind !== 'image')) return 'O zoom da cena é de um vídeo ou de uma imagem.';
  if (in3D(c)) return 'Com o 3D ligado, use a câmera (Motion 3D) no lugar do zoom da cena.';
  return null;
}

// ---------- o lugar do clipe sem o zoom ----------

const keysOf = (c: Clip, prop: string, groups: readonly string[]): Keyframe[] => (c.props[prop]?.keyframes ?? []).filter((k) => k.group !== undefined && groups.includes(k.group));

/** Valor de `prop` em `at` (s do clipe) sem os pontos dos grupos `skip`. */
function rest(c: Clip, prop: ZoomProp, at: number, skip: readonly string[]): number {
  const ap = c.props[prop];
  const d = propDef(prop)!.default;
  if (!ap) return d;
  const keys = ap.keyframes.filter((k) => !k.group || !skip.includes(k.group));
  return keys.length ? evalProp({ value: ap.value, keyframes: keys }, at, d) : ap.value;
}

interface Place extends Spot {
  s: number;
}
const placeAt = (c: Clip, at: number, skip: readonly string[]): Place => ({
  s: rest(c, 'scale', at, skip),
  x: rest(c, 'x', at, skip),
  y: rest(c, 'y', at, skip),
  turn: flatTurn(c, c.start + at),
});

/** O ponto da tela `q` (px a partir do meio do quadro) nos eixos do clipe, no tamanho 100%; e o contrário. */
function toClip(at: Place, [x, y]: readonly [number, number]): [number, number] {
  const a = (at.turn * Math.PI) / 180;
  const [dx, dy] = [x - at.x, y - at.y];
  const s = Math.max(1e-6, at.s);
  return [(Math.cos(a) * dx + Math.sin(a) * dy) / s, (Math.cos(a) * dy - Math.sin(a) * dx) / s];
}
function reach(turn: number, s: number, [u, v]: readonly [number, number]): [number, number] {
  const a = (turn * Math.PI) / 180;
  return [(Math.cos(a) * u - Math.sin(a) * v) * s, (Math.sin(a) * u + Math.cos(a) * v) * s];
}
/** O clipe no tamanho `s` com o ponto `u` dele no lugar `q` da tela. */
function placed(turn: number, s: number, u: readonly [number, number], q: readonly [number, number]): Place {
  const [x, y] = reach(turn, s, u);
  return { s, x: q[0] - x, y: q[1] - y, turn };
}

// ---------- sem borda preta ----------

/** A área do clipe que precisa continuar cobrindo o quadro (null: ele já não cobria antes do zoom). */
function guard(p: Project, c: Zoomed, base: Place): UsefulBox | null {
  for (const box of [usefulBox(p, c), usefulBox(p, c, NO_BARS)]) if (box && coverScale(p, box, base) <= base.s * 1.002) return box;
  return null;
}
function keepCover(p: Project, box: UsefulBox | null, q: Place): Place {
  if (!box) return q;
  // Com folga de um fio: a conta exata deixaria a borda no limite do ponto.
  const s = Math.max(q.s, Math.ceil(coverAnywhere(p, box, q.turn) * 1000) / 1000);
  return { ...q, s, ...coverSpot(p, box, s === q.s ? q : { ...q, x: (q.x * s) / Math.max(1e-6, q.s), y: (q.y * s) / Math.max(1e-6, q.s) }, s) };
}

// ---------- ler de volta ----------

export interface ZoomInfo {
  from: number;
  to: number;
  /** s da linha do tempo. */
  start: number;
  end: number;
  center: boolean;
  ease: Easing;
  curve?: Curve;
  /** O ponto focal na imagem (px do projeto no tamanho 100%, a partir do meio do clipe). */
  focus: [number, number];
}

const edges = (c: Clip, groups: readonly string[]): { a: Keyframe; b: Keyframe; A: Place; B: Place } | null => {
  const keys = keysOf(c, 'scale', groups);
  if (keys.length < 2) return null;
  const [a, b] = [keys[0], keys[keys.length - 1]];
  const at = (k: Keyframe): Place => ({ s: k.v, x: evalProp(c.props.x, k.t, 0), y: evalProp(c.props.y, k.t, 0), turn: flatTurn(c, c.start + k.t) });
  return { a, b, A: at(a), B: at(b) };
};

/** O ponto da tela que não sai do lugar entre os dois tamanhos. */
function fixedPoint(A: Place, B: Place): [number, number] {
  const d = B.s - A.s;
  if (Math.abs(d) < 1e-6) return [0, 0];
  return [(A.x * B.s - B.x * A.s) / d, (A.y * B.s - B.y * A.s) / d];
}

/** O zoom da cena que está no clipe, lido dos keyframes (null: nenhum). */
export function readZoom(c: Clip): ZoomInfo | null {
  const e = edges(c, SCENE);
  if (!e) return null;
  const center = e.a.group === ZOOM_CENTER;
  const near = e.A.s > e.B.s ? e.A : e.B;
  return {
    from: e.a.v,
    to: e.b.v,
    start: c.start + e.a.t,
    end: c.start + e.b.t,
    center,
    ease: e.a.ease,
    ...(e.a.curve ? { curve: e.a.curve } : {}),
    focus: center ? toClip(near, [0, 0]) : toClip(e.A, fixedPoint(e.A, e.B)),
  };
}

export interface CutZoomInfo {
  dir: 'in' | 'out';
  zoom: number;
  zoomAfter: number;
  before: number;
  after: number;
  /** O ponto da tela que fica parado (px a partir do meio do quadro). */
  at: [number, number];
  /** Sem sobra para afastar: o vídeo de antes já fica mais perto até o corte. */
  tight: boolean;
}

/** O zoom que atravessa a emenda entre `a` e `b` (null: nenhum). */
export function readCutZoom(a: Clip, b: Clip): CutZoomInfo | null {
  const A = edges(a, [CUT_BEFORE]);
  const B = edges(b, [CUT_AFTER]);
  if (!A || !B) return null;
  const dir = A.B.s >= A.A.s && B.B.s >= B.A.s ? 'in' : 'out';
  const ratio = (e: { A: Place; B: Place }) => r4(Math.max(e.A.s, e.B.s) / Math.max(1e-6, Math.min(e.A.s, e.B.s)));
  const still = fixedPoint(A.A, A.B);
  return { dir, zoom: ratio(A), zoomAfter: ratio(B), before: r4(A.b.t - A.a.t), after: r4(B.b.t - B.a.t), at: [Math.round(still[0]) || 0, Math.round(still[1]) || 0], tight: dir === 'out' && Math.abs(A.B.s - rest(a, 'scale', A.b.t, [CUT_BEFORE])) < 1e-3 };
}

// ---------- levar as camadas junto ----------

/** O "caminho" de quem só anda com o quadro do vídeo: nada se mexe dentro dele. */
export function frameSolve(mediaId: string, duration: number): SceneSolve {
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  return { id: `quadro-${mediaId}`, mediaId, kind: 'surface', frame: true, t: [0, Math.max(1, duration)], m: [m, m], focal: 1, t0: 0, miss: 0, orbit: 0, center: [0, 0] };
}
export const isFramePin = (pin: ClipPin | undefined): boolean => !!pin?.solve.frame;

/** A camada presa ao quadro do vídeo `v` (zoom, posição e giro dele), ficando onde está no instante `t`. */
export function framePin(p: Project, c: Clip, v: VideoClip, t: number): ClipPin | null {
  const m = p.media.find((x) => x.id === v.mediaId);
  const when = clamp(t, v.start, v.start + v.duration);
  const q = m && videoPlace(p, settled(p, v, when).c, when);
  if (!m || !q) return null;
  const at = toVideo(p, q, [p.settings.width / 2 + evalClipProp(c, 'x', when), p.settings.height / 2 + evalClipProp(c, 'y', when)]);
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  return {
    solve: frameSolve(m.id, m.duration),
    videoId: v.id,
    ref: r(toSource(v, when)),
    at: [r(at[0]), r(at[1])],
    home: { w: q.w, x: q.x, y: q.y, turn: r((Math.atan2(q.sin, q.cos) * 180) / Math.PI) },
    size: 100,
    turn: 100,
    smooth: 0,
  };
}

/** Quanto a camada pode passar das pontas do vídeo e ainda ser da cena dele (s). */
const OVER = 0.12;

/** As camadas da cena do vídeo: as que aparecem só enquanto ele está na tela (uma marca d'água no vídeo todo não é da cena). */
export function sceneLayers(p: Project, v: Clip): Layer3DClip[] {
  if (v.kind !== 'video') return [];
  const out = new Map<string, Layer3DClip>();
  for (const c of p.clips) {
    if (c.kind !== 'title' && c.kind !== 'image' && c.kind !== 'shape') continue;
    if (c.start < v.start - OVER || c.start + c.duration > v.start + v.duration + OVER) continue;
    // De um grupo, vai o grupo inteiro.
    let top: Layer3DClip = c;
    for (let g = groupOf(p, top), n = 0; g && n < 8; g = groupOf(p, top), n++) top = g;
    if (in3D(top) || top.glue || (top.parentId && !groupOf(p, top)) || (top.pin && !isFramePin(top.pin))) continue;
    if (p.tracks.find((t) => t.id === top.trackId)?.locked) continue;
    out.set(top.id, top);
  }
  return [...out.values()];
}

/** As camadas de cima já vão junto com este vídeo? */
export const carried = (p: Project, v: Clip): Layer3DClip[] => sceneLayers(p, v).filter((c) => isFramePin(c.pin) && c.pin!.videoId === v.id);

function carryOps(p: Project, v: Clip, t: number, want: boolean): Op[] {
  if (v.kind !== 'video') return [];
  if (!want) return carried(p, v).map((c): Op => ({ op: 'setPin', clipId: c.id, pin: null }));
  return sceneLayers(p, v).flatMap((c): Op[] => {
    if (c.pin) return [];
    // Cada camada fica onde está quando aparece.
    const pin = framePin(p, c, v, Math.max(t, c.start));
    return pin ? [{ op: 'setPin', clipId: c.id, pin }] : [];
  });
}

// ---------- os keyframes ----------

/** Dois pontos (Tamanho e Posição) no lugar de tudo o que havia entre eles; `mine`: os grupos deste zoom, que saem todos. */
function keyOps(c: Clip, mine: readonly string[], group: string, ta: number, tb: number, A: Place, B: Place, ease: Easing, curve?: Curve): Op[] {
  const ops: Op[] = mine.filter((g) => PROPS.some((k) => keysOf(c, k, [g]).length)).map((g) => ({ op: 'clearKeyframes', clipId: c.id, group: g }));
  for (const prop of PROPS) {
    const others = (c.props[prop]?.keyframes ?? []).filter((k) => !k.group || !mine.includes(k.group));
    for (const k of others) if (k.t > ta - 1e-4 && k.t < tb + 1e-4) ops.push({ op: 'removeKeyframe', clipId: c.id, prop, keyframeId: k.id });
    const d = prop === 'scale' ? 's' : prop;
    const [va, vb] = [A[d], B[d]].map((v) => (prop === 'scale' ? r4(v) : Math.round(v * 100) / 100));
    // Sem mudar de lugar (o ponto focal é o meio do clipe), só o Tamanho ganha pontos.
    const still = c.props[prop]?.value ?? propDef(prop)!.default;
    if (prop !== 'scale' && !others.length && Math.abs(va - still) < 0.01 && Math.abs(vb - still) < 0.01) continue;
    const lim = propDef(prop)!;
    const key = (t: number, v: number, e: Easing): Op => ({ op: 'setKeyframe', clipId: c.id, prop, t: round(t), v: clamp(v, lim.min, lim.max), ease: e, ...(e === 'custom' && curve ? { curve } : {}), group, keyframeId: newId('kf') });
    ops.push(key(ta, va, ease), key(tb, vb, 'linear'));
  }
  return ops;
}

/**
 * As operações do zoom da cena, ou o que está errado no pedido. `limited`: o tamanho pedido abriria borda preta e foi
 * segurado. `alone`: nenhum zoom de corte usa as camadas presas (ao tirar, elas soltam).
 */
export function planSceneZoom(p: Project, o: SceneZoomOp, alone = !keysOf(findClip(p, o.clipId)!, 'scale', CUT).length): { ops: Op[]; limited: boolean } | { error: string } {
  const c = findClip(p, o.clipId) as Zoomed;
  const block = zoomBlock(c);
  if (block) return { error: block };
  const was = readZoom(c);
  if (o.remove) {
    if (!was) return { error: 'Este clipe não tem zoom da cena.' };
    const ops: Op[] = SCENE.filter((g) => PROPS.some((k) => keysOf(c, k, [g]).length)).map((g) => ({ op: 'clearKeyframes', clipId: c.id, group: g }));
    return { ops: [...ops, ...(alone ? carryOps(p, c, c.start, false) : [])], limited: false };
  }
  const start = clamp(o.start ?? was?.start ?? c.start, c.start, c.start + c.duration);
  const end = clamp(o.end ?? was?.end ?? c.start + c.duration, c.start, c.start + c.duration);
  if (end - start < MIN_SPAN) return { error: `O zoom precisa de pelo menos ${MIN_SPAN} s dentro do clipe (start e end são da linha do tempo).` };
  const [ta, tb] = [start - c.start, end - c.start];
  const base = placeAt(c, ta, SCENE);
  const from = o.from ?? was?.from ?? base.s;
  const to = o.to ?? was?.to ?? from * ZOOM_STEP;
  const center = o.center ?? was?.center ?? false;
  let focus: [number, number];
  if (o.at) {
    const t = clamp(o.time ?? start, c.start, c.start + c.duration);
    const now: Place = { s: evalClipProp(c, 'scale', t), x: evalClipProp(c, 'x', t), y: evalClipProp(c, 'y', t), turn: flatTurn(c, t) };
    focus = toClip(now, [o.at[0] - p.settings.width / 2, o.at[1] - p.settings.height / 2]);
  } else focus = was?.focus ?? toClip(base, [0, 0]);
  // Onde o ponto focal está na tela sem o zoom: é ali que ele fica (ou dali que ele vai para o meio).
  const [hx, hy] = reach(base.turn, base.s, focus);
  const home: [number, number] = [base.x + hx, base.y + hy];
  const box = o.bars ? null : guard(p, c, base);
  const wantA = placed(base.turn, from, focus, center && from > to ? [0, 0] : home);
  const wantB = placed(base.turn, to, focus, center && to >= from ? [0, 0] : home);
  const [A, B] = [keepCover(p, box, wantA), keepCover(p, box, wantB)];
  const ease = o.ease ?? (o.curve ? 'custom' : (was?.ease ?? 'easeInOut'));
  const curve = o.curve ?? (o.ease ? undefined : was?.curve);
  // Na primeira vez as camadas da cena vão junto; depois, vale o que estava (o que apareceu de novo entra também).
  const carry = o.carry ?? (!was || carried(p, c).length > 0);
  return {
    ops: [...carryOps(p, c, start, carry), ...keyOps(c, SCENE, center ? ZOOM_CENTER : ZOOM, ta, tb, A, B, ease, curve)],
    limited: A.s > from + 1e-3 || B.s > to + 1e-3,
  };
}

/** Força do lado de depois que continua na mesma velocidade do lado de antes (a entrada acelera, a saída freia). */
export function matchingZoom(dir: 'in' | 'out', zoom: number, before: number, after: number): number {
  const k = after / Math.max(1e-3, before);
  return r4(clamp(dir === 'in' ? 1 + ((zoom - 1) / zoom) * k : 1 / (1 - Math.min(0.75, (zoom - 1) * k)), 1.01, CUT_ZOOM_MAX));
}

/** As operações do zoom que atravessa o corte, ou o que está errado no pedido. */
export function planCutZoom(p: Project, o: CutZoomOp): { ops: Op[] } | { error: string } {
  const pair = seamAfter(p, o.clipId);
  if (!pair) return { error: 'clipId deve ser o vídeo de antes de um corte (com outro vídeo logo depois, na mesma faixa).' };
  const { a, b } = pair;
  for (const c of [a, b]) {
    const block = zoomBlock(c);
    if (block) return { error: block };
  }
  const was = readCutZoom(a, b);
  const left = (c: Clip, g: string): Op[] => (PROPS.some((k) => keysOf(c, k, [g]).length) ? [{ op: 'clearKeyframes', clipId: c.id, group: g }] : []);
  if (o.remove) {
    if (!left(a, CUT_BEFORE).length && !left(b, CUT_AFTER).length) return { error: 'Este corte não tem zoom.' };
    const free = (c: Clip, g: string) => (keysOf(c, 'scale', [...SCENE, ...CUT].filter((x) => x !== g)).length ? [] : carryOps(p, c, c.start, false));
    return { ops: [...left(a, CUT_BEFORE), ...left(b, CUT_AFTER), ...free(a, CUT_BEFORE), ...free(b, CUT_AFTER)] };
  }
  const dir = o.dir ?? was?.dir ?? CUT_ZOOM.dir;
  const zoom = o.zoom ?? was?.zoom ?? CUT_ZOOM.zoom;
  // Os zooms das outras emendas dos mesmos clipes ficam com o pedaço deles.
  const taken = Math.max(0, ...keysOf(a, 'scale', [CUT_AFTER]).map((k) => k.t));
  const free = Math.min(b.duration, ...keysOf(b, 'scale', [CUT_BEFORE]).map((k) => k.t));
  const before = Math.min(o.before ?? was?.before ?? CUT_ZOOM.before, a.duration - taken);
  const after = Math.min(o.after ?? was?.after ?? CUT_ZOOM.after, free);
  if (before < MIN_SPAN || after < MIN_SPAN) return { error: 'Um dos dois vídeos é curto demais para o zoom no corte.' };
  // O mesmo pedido de antes nos dois lados: a força de depois acompanha, a não ser que tenha sido escolhida.
  const zoomAfter = o.zoomAfter ?? matchingZoom(dir, zoom, before, after);
  const at: [number, number] = o.at ? [o.at[0] - p.settings.width / 2, o.at[1] - p.settings.height / 2] : (was?.at ?? [0, 0]);
  const others = (c: Clip, mine: string) => (c.props.scale?.keyframes ?? []).some((k) => k.group !== mine);
  const grown = (q: Place, k: number, box: UsefulBox | null) => keepCover(p, box, placed(q.turn, q.s * k, toClip(q, at), at));
  const roomy = (q: Place, k: number, box: UsefulBox | null) => !box || q.s / k >= coverAnywhere(p, box, q.turn) - 1e-3;

  // Antes do corte.
  const [ta, tb] = [a.duration - before, a.duration];
  const a0 = placeAt(a, ta, [CUT_BEFORE]);
  const a1 = placeAt(a, tb, [CUT_BEFORE]);
  const boxA = guard(p, a, a1);
  let A: [Place, Place];
  if (dir === 'in') A = [a0, grown(a1, zoom, boxA)];
  // Afastar sem sobra em volta: o vídeo já fica mais perto até ali e volta ao tamanho dele no corte.
  else if (roomy(a1, zoom, boxA) || others(a, CUT_BEFORE)) A = [a0, grown(a1, 1 / zoom, boxA)];
  else A = [grown(a1, zoom, boxA), a1];

  // Depois do corte.
  const b0 = placeAt(b, 0, [CUT_AFTER]);
  const b1 = placeAt(b, after, [CUT_AFTER]);
  const boxB = guard(p, b, b1);
  let B: [Place, Place];
  if (dir === 'out') B = [grown(b0, zoomAfter, boxB), b1];
  else if (roomy(b1, zoomAfter, boxB)) B = [grown(b1, 1 / zoomAfter, boxB), b1];
  else B = [b0, grown(b1, zoomAfter, boxB)];

  const carry = o.carry ?? (!was || carried(p, a).length + carried(p, b).length > 0);
  return {
    ops: [
      ...carryOps(p, a, a.start + ta, carry),
      ...carryOps(p, b, b.start + after, carry),
      ...keyOps(a, [CUT_BEFORE], CUT_BEFORE, ta, tb, A[0], A[1], 'easeIn'),
      ...keyOps(b, [CUT_AFTER], CUT_AFTER, 0, after, B[0], B[1], 'easeOut'),
    ],
  };
}

// ---------- os dois zooms no mesmo clipe ----------

type Run = (p: Project, ops: Op[]) => { project: Project; applied: Op[] };

/** Junta passos que dependem um do outro: cada um vê o projeto já com os de antes. */
function chainOps(p: Project, run: Run) {
  let now = p;
  const applied: Op[] = [];
  return {
    get project() {
      return now;
    },
    applied,
    add(plan: { ops: Op[] } | { error: string }) {
      if ('error' in plan) throw new Error(plan.error);
      if (!plan.ops.length) return;
      const r = run(now, plan.ops);
      now = r.project;
      applied.push(...r.applied);
    },
  };
}

const cutsOf = (p: Project, id: string): { a: VideoClip; b: VideoClip; info: CutZoomInfo }[] =>
  p.clips.flatMap((x) => {
    const s = x.kind === 'video' ? seamAfter(p, x.id) : null;
    const info = s && (s.a.id === id || s.b.id === id) ? readCutZoom(s.a, s.b) : null;
    return s && info ? [{ ...s, info }] : [];
  });
const clearCut = (a: Clip, b: Clip): Op[] => [
  { op: 'clearKeyframes', clipId: a.id, group: CUT_BEFORE },
  { op: 'clearKeyframes', clipId: b.id, group: CUT_AFTER },
];
const again = (p: Project, a: Clip, i: CutZoomInfo, carry: boolean): CutZoomOp => ({
  op: 'cutZoom',
  clipId: a.id,
  dir: i.dir,
  zoom: i.zoom,
  zoomAfter: i.zoomAfter,
  before: i.before,
  after: i.after,
  at: [i.at[0] + p.settings.width / 2, i.at[1] + p.settings.height / 2],
  carry,
});

/** O zoom da cena, com os zooms dos cortes do mesmo clipe refeitos por cima do tamanho novo. */
export function sceneZoomOps(p: Project, o: SceneZoomOp, run: Run): Op[] {
  const c = findClip(p, o.clipId)!;
  const cuts = cutsOf(p, c.id);
  if (!cuts.length) {
    const plan = planSceneZoom(p, o);
    if ('error' in plan) throw new Error(plan.error);
    return run(p, plan.ops).applied;
  }
  const gap = 1 / p.settings.fps;
  const lo = Math.max(c.start, ...cuts.filter((q) => q.b.id === c.id).map((q) => c.start + q.info.after + gap));
  const hi = Math.min(c.start + c.duration, ...cuts.filter((q) => q.a.id === c.id).map((q) => c.start + c.duration - q.info.before - gap));
  const was = readZoom(c);
  const went = cuts.map((q) => carried(p, q.a).length + carried(p, q.b).length > 0);
  const chain = chainOps(p, run);
  for (const q of cuts) chain.add({ ops: clearCut(q.a, q.b) });
  chain.add(planSceneZoom(chain.project, o.remove ? o : { ...o, carry: o.carry ?? (!was || carried(p, c).length > 0), start: clamp(o.start ?? was?.start ?? lo, lo, hi), end: clamp(o.end ?? was?.end ?? hi, lo, hi) }, false));
  cuts.forEach((q, i) => chain.add(planCutZoom(chain.project, again(p, q.a, q.info, o.carry ?? went[i]))));
  return chain.applied;
}

/** O zoom do corte, com o zoom da cena dos dois clipes acabando antes dele (ou começando depois). */
export function cutZoomOps(p: Project, o: CutZoomOp, run: Run): Op[] {
  const pair = seamAfter(p, o.clipId);
  const was = pair && readCutZoom(pair.a, pair.b);
  if (!pair || o.remove) {
    const plan = planCutZoom(p, o);
    if ('error' in plan) throw new Error(plan.error);
    return run(p, plan.ops).applied;
  }
  const { a, b } = pair;
  const gap = 1 / p.settings.fps;
  const before = o.before ?? was?.before ?? CUT_ZOOM.before;
  const after = o.after ?? was?.after ?? CUT_ZOOM.after;
  const full: CutZoomOp = {
    ...o,
    dir: o.dir ?? was?.dir,
    zoom: o.zoom ?? was?.zoom,
    before,
    after,
    ...(o.at || !was ? {} : { at: [was.at[0] + p.settings.width / 2, was.at[1] + p.settings.height / 2] }),
    carry: o.carry ?? (!was || carried(p, a).length + carried(p, b).length > 0),
  };
  // Uma força de depois escolhida à mão fica quando só os tempos mudam.
  if (was && o.zoomAfter === undefined && o.zoom === undefined && o.dir === undefined && Math.abs(was.zoomAfter - matchingZoom(was.dir, was.zoom, was.before, was.after)) > 0.01) full.zoomAfter = was.zoomAfter;
  const chain = chainOps(p, run);
  if (was) chain.add({ ops: clearCut(a, b) });
  const za = readZoom(findClip(chain.project, a.id)!);
  const zb = readZoom(findClip(chain.project, b.id)!);
  const end = a.start + a.duration - before - gap;
  const start = b.start + after + gap;
  if (za && za.end > end + 1e-6 && end - za.start >= MIN_SPAN) chain.add(planSceneZoom(chain.project, { op: 'sceneZoom', clipId: a.id, end, carry: carried(p, a).length > 0 }, false));
  if (zb && zb.start < start - 1e-6 && zb.end - start >= MIN_SPAN) chain.add(planSceneZoom(chain.project, { op: 'sceneZoom', clipId: b.id, start, carry: carried(p, b).length > 0 }, false));
  chain.add(planCutZoom(chain.project, full));
  return chain.applied;
}
