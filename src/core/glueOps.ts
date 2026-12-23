// As operações do Prender no 3D do vídeo (glue3d): do pedido (o 3D achado e o que foi marcado) para as mudanças na
// camada. A conta do lugar fica no src/core/glue.ts.

import { type ClipGlue, type GlueMark, type GluePlan, type SolveData, glueCameraMatrix, gluePoints, glueTime, glueVideo, insideOf, planGlue, solveStore } from './glue';
import { type Layer3DClip, type Project, type VideoClip, findClip, in3D } from './model';
import type { Op } from './operations';
import { evalClipProp } from './properties';
import { imageFit, layoutText, textOutlineReach } from './render';
import { apply, cameraAt, project } from './scene3d';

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
  ctx.textBaseline = 'middle';
  const foot = Math.max(...L.lines.map((line, i) => (i - (L.lines.length - 1) / 2) * lh + (line.trim() ? ctx.measureText(line).actualBoundingBoxDescent : 0)));
  return foot + textOutlineReach(s);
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
export function planGlueOp(p: Project, o: GlueOp): GluePlan | { glue: ClipGlue } | { error: string } {
  const c = findClip(p, o.clipId) as Layer3DClip;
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

function glueSource(p: Project, solve: SolveData, marks: GlueMark[]): VideoClip | undefined {
  const t = marks[0]?.time;
  return p.clips.find((c): c is VideoClip => c.kind === 'video' && c.mediaId === solve.mediaId && !in3D(c) && t >= c.start - 1e-3 && t <= c.start + c.duration + 1e-3);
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
  const only = (['x', 'y', 'scale'] as const).filter((k) => o[k] !== undefined).map((k) => set(k, o[k]!));
  if (!('origin' in plan)) return [{ op: 'setGlue', clipId: c.id, glue: plan.glue }, ...only];
  const mark = o.marks![0];
  const n = mark.points.length;
  const t = clamp(mark.time, c.start, c.start + Math.max(0, c.duration - 1e-3));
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
    ...(in3D(c) ? [] : [{ op: 'updateClip', clipId: c.id, set: { threeD: true } } as Op]),
    ...(c.parentId ? [{ op: 'updateClip', clipId: c.id, set: { parentId: null } } as Op] : []),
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
  const t = clamp(at ?? mark, c.start, c.start + Math.max(0, c.duration - 1e-3));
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
