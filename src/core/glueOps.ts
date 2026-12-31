// As operações do Prender no 3D do vídeo (glue3d): do pedido (o 3D achado e o que foi marcado) para as mudanças na
// camada. A conta do lugar fica no src/core/glue.ts.

import { LAST_IN } from './time';
import { type ClipGlue, type GlueMark, type GluePlan, type SolveData, glueCameraMatrix, gluePoints, glueTime, glueVideo, insideOf, planCorners, planGlue, solveStore } from './glue';
import { type Layer3DClip, type Project, type VideoClip, findClip, in3D } from './model';
import type { Op } from './operations';
import { evalClipProp, propDef } from './properties';
import { imageFit, layoutText, textOutlineReach } from './render';
import { apply, cameraAt, project } from './scene3d';
import { toTimeline } from './speed';

export type GlueOp = Extract<Op, { op: 'glue3d' }>;

/** As propriedades que contam a partir do ponto preso (os keyframes delas saem ao prender). */
const PLACE_PROPS = ['x', 'y', 'z', 'rotX', 'rotY', 'rotZ', 'scale'] as const;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Do meio da camada até o pé dela, em tamanho 1 (px): no texto, até o pé das letras (com o contorno). */
export function layerFoot(p: Project, c: Layer3DClip, t: number): number {
  if (c.kind === 'shape') return c.shape.height / 2;
  if (c.kind === 'image') {
    const m = p.media.find((x) => x.id === c.mediaId);
    return m && m.width > 0 ? imageFit(p, m, c.fit).h / 2 : 0;
  }
  if (c.kind !== 'title') return 0;
  const s = c.style;
  const lh = s.fontSize * (s.lineHeight ?? 1.2);
  if (typeof OffscreenCanvas === 'undefined') return ((c.text.split('\n').length - 1) * lh) / 2 + s.fontSize * 0.36;
  const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
  const L = layoutText(ctx, p, c, t);
  // Com a caixa própria, o pé é o dela.
  if (L.box) return L.box.h / 2;
  ctx.textBaseline = 'middle';
  const foot = Math.max(...L.lines.map((line, i) => (i - (L.lines.length - 1) / 2) * lh + (line.trim() ? ctx.measureText(line).actualBoundingBoxDescent : 0)));
  return foot + textOutlineReach(s);
}

/**
 * O retângulo da camada que os 4 cantos prontos mostram (esquerda, topo, direita e pé, px em tamanho 1, do meio dela):
 * no título, a largura do texto e do topo ao pé das letras, sem o contorno; nas outras, a camada inteira.
 */
export function layerBox(p: Project, c: Layer3DClip): [number, number, number, number] {
  if (c.kind !== 'title') {
    const m = c.kind === 'image' ? p.media.find((x) => x.id === c.mediaId) : undefined;
    const { w, h } = c.kind === 'shape' ? { w: c.shape.width, h: c.shape.height } : c.kind === 'image' && m && m.width > 0 ? imageFit(p, m, c.fit) : { w: p.settings.width, h: p.settings.height };
    return [-w / 2, -h / 2, w / 2, h / 2];
  }
  // Sem a animação das letras: vale o texto inteiro, já formado.
  const still = { ...c, textFx: undefined };
  const s = c.style;
  const lh = s.fontSize * (s.lineHeight ?? 1.2);
  if (typeof OffscreenCanvas === 'undefined') {
    const rows = c.text.split('\n');
    const half = (Math.max(1, ...rows.map((l) => l.length)) * s.fontSize) / 4;
    const tall = ((rows.length - 1) * lh) / 2 + s.fontSize * 0.36;
    return [-half, -tall, half, tall];
  }
  const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
  const L = layoutText(ctx, p, still, c.start);
  if (L.box) return [-L.box.w / 2, -L.box.h / 2, L.box.w / 2, L.box.h / 2];
  ctx.textBaseline = 'middle';
  const rows = L.lines.flatMap((line, i) => {
    const y = (i - (L.lines.length - 1) / 2) * lh;
    const m = ctx.measureText(line);
    return line.trim() ? [[y - m.actualBoundingBoxAscent, y + m.actualBoundingBoxDescent]] : [];
  });
  if (!rows.length) return [-L.width / 2, -L.height / 2, L.width / 2, L.height / 2];
  return [-L.width / 2, Math.min(...rows.map((r) => r[0])), L.width / 2, Math.max(...rows.map((r) => r[1]))];
}

/** O 3D pedido: um desta sessão, o que já está na camada ou o de outra camada do projeto. */
export function glueSolve(p: Project, c: Layer3DClip, id: string | undefined): SolveData | undefined {
  if (id !== undefined && solveStore.has(id)) return solveStore.get(id);
  const from = [c, ...p.clips].map((x) => (x as Layer3DClip).glue).filter((g): g is ClipGlue => !!g);
  const own = id === undefined ? c.glue : from.find((g) => g.solve.id === id);
  if (!own) return undefined;
  const have = solveStore.get(own.solve.id);
  if (have) return have;
  // Depois de reabrir o projeto, a lista de pontos do 3D não existe mais: os lugares já presos nele dizem a distância.
  const last = own.solve.t.length - 1;
  return { ...own.solve, points: from.filter((g) => g.solve.id === own.solve.id).flatMap((g) => gluePoints(g).map((q) => [...q, 0, last])) };
}

/** O que o pedido vira (o lugar no objeto), ou o que está errado nele. Sem `marks`, o lugar de agora com os ajustes novos. */
export function planGlueOp(p: Project, o: GlueOp): GluePlan | { glue: ClipGlue; placed?: true } | { error: string } {
  const c = findClip(p, o.clipId) as Layer3DClip;
  const ready = !o.marks && (o.solveId !== undefined || o.box) ? glueSolve(p, c, o.solveId) : undefined;
  if (ready?.corners) {
    const start = ready.t[0];
    const video = [findClip(p, c.glue?.videoId ?? ''), ...p.clips].find((v): v is VideoClip => v?.kind === 'video' && v.mediaId === ready.mediaId && !in3D(v) && isOn(toTimeline(v, start), v));
    if (!video) return { error: 'O vídeo destes cantos não está na linha do tempo (ou está com o 3D ligado).' };
    const inside = o.inside === undefined ? c.glue?.inside : o.inside === null ? undefined : insideOf(o.inside);
    return { glue: planCorners(ready, video, o.box ?? layerBox(p, c), { turn: o.turn, size: o.size, inside }), placed: true };
  }
  if (o.box) return { error: 'box só vale com os cantos prontos (load_corners).' };
  if (!o.marks) {
    const cur = c.glue;
    if (!cur) return { error: 'Mande solveId e marks (onde a camada fica no objeto).' };
    if (o.solveId !== undefined && o.solveId !== cur.solve.id) return { error: 'Para usar outro 3D, mande marks também.' };
    if (o.inside && cur.spots.length !== 4) return { error: 'inside pede uma superfície: marque os 4 cantos.' };
    const { inside, ...rest } = cur;
    const next = o.inside === undefined ? inside : o.inside === null ? undefined : insideOf({ ...inside, ...o.inside });
    return { glue: { ...rest, turn: o.turn ?? cur.turn, size: o.size ?? cur.size, ...(next ? { inside: next } : {}) } };
  }
  const solve = glueSolve(p, c, o.solveId);
  if (!solve) return { error: o.solveId === undefined ? 'Mande solveId (de track_scene3d).' : `3D "${o.solveId}" não encontrado: ache de novo (track_scene3d).` };
  const video = glueSource(p, solve, o.marks);
  if (!video) return { error: 'O vídeo deste 3D não está na linha do tempo no instante marcado (ou está com o 3D ligado).' };
  if (o.inside && o.marks[0]?.points.length !== 4) return { error: 'inside pede uma superfície: marque os 4 cantos.' };
  const cur = c.glue;
  return planGlue(p, { solve, video, marks: o.marks, turn: o.turn ?? cur?.turn, size: o.size ?? cur?.size, inside: o.inside === undefined ? cur?.inside : o.inside });
}

const isOn = (t: number, v: VideoClip) => t >= v.start - 1e-3 && t <= v.start + v.duration + 1e-3;

function glueSource(p: Project, solve: SolveData, marks: GlueMark[]): VideoClip | undefined {
  const t = marks[0]?.time;
  return p.clips.find((c): c is VideoClip => c.kind === 'video' && c.mediaId === solve.mediaId && !in3D(c) && t >= c.start - 1e-3 && t <= c.start + c.duration + 1e-3);
}

/** O maior tamanho em que a camada cabe na superfície marcada (4 cantos), no meio dela. */
function fillIn(p: Project, c: Layer3DClip, g: ClipGlue): { x: number; y: number; scale: number } {
  const xs = g.spots.map((q) => q[0]);
  const ys = g.spots.map((q) => q[1]);
  // Lado médio, e não a caixa em volta: a área marcada à mão nunca é um retângulo perfeito.
  const side = (a: number, b: number) => Math.hypot(g.spots[a][0] - g.spots[b][0], g.spots[a][1] - g.spots[b][1]);
  const [x0, y0, x1, y1] = layerBox(p, c);
  const top = propDef('scale')!.max;
  const scale = Math.min(top, (side(0, 1) + side(2, 3)) / 2 / Math.max(1, x1 - x0), (side(1, 2) + side(3, 0)) / 2 / Math.max(1, y1 - y0));
  const mid = (v: number[]) => v.reduce((q, w) => q + w, 0) / v.length;
  return { x: r2(mid(xs) - ((x0 + x1) / 2) * scale), y: r2(mid(ys) - ((y0 + y1) / 2) * scale), scale: Math.round(scale * 1e4) / 1e4 };
}

/** As operações do glue3d (já conferido). */
export function glueOps(p: Project, o: GlueOp): Op[] {
  const c = findClip(p, o.clipId) as Layer3DClip;
  const set = (prop: string, value: number): Op => ({ op: 'setProperty', clipId: c.id, prop, value });
  const place = (value: Record<(typeof PLACE_PROPS)[number], number>): Op[] =>
    PLACE_PROPS.flatMap((prop) => [...(c.props[prop]?.keyframes.length ? [{ op: 'clearKeyframes', clipId: c.id, prop } as Op] : []), set(prop, value[prop])]);
  if (o.remove) return [...place(looseAt(p, c)), { op: 'setGlue', clipId: c.id, glue: null }, { op: 'updateClip', clipId: c.id, set: { threeD: false } }];
  const plan = planGlueOp(p, o);
  if ('error' in plan) return [];
  if (o.fill) o = { ...o, ...fillIn(p, c, plan.glue) };
  const only = (['x', 'y', 'scale'] as const).filter((k) => o[k] !== undefined).flatMap((k) => [...(o.fill && c.props[k]?.keyframes.length ? [{ op: 'clearKeyframes', clipId: c.id, prop: k } as Op] : []), set(k, o[k]!)]);
  const free: Op[] = [
    ...(in3D(c) ? [] : [{ op: 'updateClip', clipId: c.id, set: { threeD: true } } as Op]),
    ...(c.parentId ? [{ op: 'updateClip', clipId: c.id, set: { parentId: null } } as Op] : []),
  ];
  // Os cantos prontos já dizem o lugar e o tamanho: a camada cai neles, sem ajuste nenhum (a não ser o pedido).
  if ('placed' in plan) return [...free, ...place({ x: o.x ?? 0, y: o.y ?? 0, z: 0, rotX: 0, rotY: 0, rotZ: 0, scale: o.scale ?? 1 }), { op: 'setGlue', clipId: c.id, glue: plan.glue }];
  if (!('origin' in plan)) return [{ op: 'setGlue', clipId: c.id, glue: plan.glue }, ...only];
  const mark = o.marks![0];
  const n = mark.points.length;
  const t = clamp(mark.time, c.start, c.start + Math.max(0, c.duration - LAST_IN));
  let auto: number[];
  let scale = o.scale ?? evalClipProp(c, 'scale', t);
  let turn = 0;
  // Já presa e sem lugar novo pedido: marcar de novo não desfaz o ajuste de posição que a pessoa fez.
  if (c.glue && c.glue.spots.length === n && n !== 1) auto = [evalClipProp(c, 'x', t), evalClipProp(c, 'y', t)];
  else if (n === 1) {
    const now = c.glue ? looseAt(p, c, t) : { x: evalClipProp(c, 'x', t), y: evalClipProp(c, 'y', t), rotZ: evalClipProp(c, 'rotZ', t), scale };
    auto = [now.x - plan.origin[0], now.y - plan.origin[1]];
    scale = o.scale ?? now.scale;
    turn = now.rotZ;
  } else auto = [0, n === 2 ? -layerFoot(p, c, t) * scale : 0];
  return [
    ...free,
    ...place({ x: r2(o.x ?? auto[0]), y: r2(o.y ?? auto[1]), z: 0, rotX: 0, rotY: 0, rotZ: r2(turn), scale: Math.round(scale * 1e4) / 1e4 }),
    { op: 'setGlue', clipId: c.id, glue: plan.glue },
  ];
}

/** Onde a camada presa aparece no instante `t` (sem ele, no quadro marcado), como uma camada plana. */
function looseAt(p: Project, c: Layer3DClip, at?: number): Record<(typeof PLACE_PROPS)[number], number> {
  const g = c.glue!;
  const { width: W, height: H } = p.settings;
  const cam = cameraAt({ ...p, clips: p.clips.filter((x) => x.kind !== 'camera') }, 0);
  const mark = glueTime(p, g, g.ref)?.time ?? c.start;
  const v = glueVideo(p, g, mark);
  const t = clamp(at ?? mark, c.start, c.start + Math.max(0, c.duration - LAST_IN));
  const D = cam.world[14];
  const m = v && glueCameraMatrix(p, g, t, cam.focal, D);
  const local = { x: evalClipProp(c, 'x', t), y: evalClipProp(c, 'y', t), rotZ: evalClipProp(c, 'rotZ', t), scale: evalClipProp(c, 'scale', t) };
  const see = (dx: number) => {
    const a = (local.rotZ * Math.PI) / 180;
    const q = m && apply(m, [local.x + dx * Math.cos(a), -(local.y + dx * Math.sin(a)), 0]);
    return q ? project(cam, W, H, [q[0], q[1], q[2] + D]) : null;
  };
  const a = see(0);
  const b = see(50);
  if (!a || !b) return { x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0, scale: local.scale };
  return {
    x: r2(a.x - W / 2),
    y: r2(a.y - H / 2),
    z: 0,
    rotX: 0,
    rotY: 0,
    rotZ: r2((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI),
    scale: Math.round(((local.scale * Math.hypot(b.x - a.x, b.y - a.y)) / 50) * 1e4) / 1e4,
  };
}
