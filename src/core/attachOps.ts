// As operações das camadas que andam com outra coisa: Prender no vídeo (`pin`), Agrupar e Desagrupar, virar keyframes,
// e as duas que arrumam keyframes que já existem (simplificar e mover todos juntos). As contas ficam em attach.ts.

import { type ClipPin, groupMembers, groupOf, isGroup, outerOf, pinSigma, settled, settleClip, smoothSeries } from './attach';
import { type SceneSolve, type SolveData, frameIndex, fromVideo, glueVideo, solveStore, toVideo, videoPlace } from './glue';
import { layerBox } from './glueOps';
import { type Clip, type Layer3DClip, type Layer3DFields, type Project, type VideoClip, findClip, in3D, is3D, isLayer3DKind, newId, parentOf } from './model';
import { lookNow } from './look';
import type { Op } from './operations';
import { evalClipProp, evalProp, flatTurn, propDef } from './properties';
import { type Mat4, localMatrix, multiply, translation } from './scene3d';
import { framePin } from './sceneZoom';
import { sourceEnd, toSource, toTimeline } from './speed';
import { inv33, mul33 } from './surface';
import { LAST_IN, round } from './time';
import { reducePath } from './tracking';

export type PinOp = Extract<Op, { op: 'pin' }>;
export type GroupOp = Extract<Op, { op: 'group' }>;

/** Erro aceito (px do projeto) ao transformar um caminho em poucos keyframes: menos do que se vê. */
export const BAKE_TOLERANCE = 0.12;
/** Nome do grupo de animação dos keyframes que saem de um caminho. */
const BAKED = 'preso';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export const canPin = (c: Clip): c is Layer3DClip => c.kind === 'title' || c.kind === 'image' || c.kind === 'shape';

/** O caminho pedido: um desta sessão, o da própria camada ou o de outra camada do projeto. */
export function pinSolve(p: Project, c: Clip, id: string | undefined): SceneSolve | undefined {
  const own = (c as Layer3DFields).pin?.solve;
  if (id === undefined) return own;
  const s = solveStore.get(id);
  if (s) {
    const { points: _p, like: _l, ...solve } = s as SolveData;
    return solve;
  }
  return [c, ...p.clips].map((x) => (x as Layer3DFields).pin?.solve).find((x) => x?.id === id);
}

/** Por que a camada não pode ser presa num ponto do vídeo (null: pode). */
export function pinBlock(p: Project, c: Clip): string | null {
  if (!canPin(c)) return 'Só título, imagem, forma ou grupo se prende num ponto do vídeo.';
  if (c.glue) return 'Esta camada está presa no 3D do vídeo: solte antes.';
  if (parentOf(p, c)) return 'Esta camada segue outra no 3D: solte antes (ou prenda a outra).';
  return null;
}

/** O que o pedido vira na camada, ou o que está errado nele. */
export function planPin(p: Project, o: PinOp): ClipPin | { error: string } {
  const c = findClip(p, o.clipId) as Layer3DClip;
  let cur = c.pin;
  if (o.videoId !== undefined) {
    // Só com o quadro do vídeo: o zoom, a posição e o giro dele.
    const v = findClip(p, o.videoId);
    if (v?.kind !== 'video' || in3D(v)) return { error: 'videoId deve ser um vídeo da linha do tempo (sem 3D).' };
    if (o.solveId !== undefined || o.at || o.fix) return { error: 'Com videoId a camada só acompanha o quadro do vídeo: sem solveId, at e fix.' };
    const pin = framePin(p, c, v, o.time ?? c.start);
    if (!pin) return { error: 'Não sei o tamanho deste vídeo.' };
    cur = pin;
    o = { ...o, videoId: undefined, time: undefined };
  }
  const solve = cur && o.solveId === undefined ? cur.solve : pinSolve(p, c, o.solveId);
  if (!solve) return { error: o.solveId === undefined ? 'Mande solveId (de track_point), ou videoId para só acompanhar o zoom e a posição do vídeo.' : `Caminho "${o.solveId}" não encontrado: siga o ponto de novo (track_point).` };
  if (solve.kind !== 'surface') return { error: 'Este solveId é de um 3D (track_scene3d): use glue3d, ou siga o ponto com track_point.' };
  const fresh = !cur || solve.id !== cur.solve.id || !!o.at || o.time !== undefined;
  let base: ClipPin;
  if (fresh) {
    const video = videoOf(p, solve, o.time, cur?.videoId);
    if (!video) return { error: 'O vídeo deste caminho não está na linha do tempo nesse instante (ou está com o 3D ligado).' };
    // O quadro em que ela fica como está: o pedido ou, sem ele, o marcado (o mais perto em que a camada aparece).
    const last = c.start + Math.max(0, c.duration - 1 / p.settings.fps);
    const span = [Math.max(video.start, toTimeline(video, solve.t[0])), Math.min(video.start + video.duration - LAST_IN, toTimeline(video, solve.t.at(-1)!))];
    const when = clamp(o.time ?? clamp(toTimeline(video, solve.t0), c.start, last), span[0], Math.max(span[0], span[1]));
    const ref = toSource(video, when);
    const q = videoPlace(p, settled(p, video, when).c, when);
    if (!q) return { error: 'Não sei o tamanho deste vídeo.' };
    let at = solve.center ?? cur?.at ?? [0, 0];
    if (o.at) {
      const back = backTo(solve, ref, toVideo(p, q, o.at));
      if (!back) return { error: 'O ponto não dá para seguir neste quadro.' };
      at = back;
    }
    base = {
      solve,
      videoId: video.id,
      ref: r6(ref),
      at: [r6(at[0]), r6(at[1])],
      home: { w: r3(q.w), x: r3(q.x), y: r3(q.y), turn: r3((Math.atan2(q.sin, q.cos) * 180) / Math.PI) },
      // Numa borda reta, a camada gira junto e fica à mesma distância dela (o comprimento da borda muda quando o objeto
      // vira de lado, sem ele crescer); num pedaço qualquer, ela cresce junto e fica reta até a pessoa pedir.
      size: solve.edge && !cur?.solve.edge ? 0 : (cur?.size ?? 100),
      turn: solve.edge && !cur?.solve.edge ? 100 : (cur?.turn ?? 0),
      smooth: cur?.smooth ?? 20,
      // As correções à mão valem para o caminho em que foram feitas.
      ...(cur?.fix && cur.solve.id === solve.id ? { fix: cur.fix } : {}),
      ...(cur?.from !== undefined ? { from: cur.from } : {}),
      ...(cur?.to !== undefined ? { to: cur.to } : {}),
    };
  } else base = { ...cur! };
  for (const k of ['size', 'turn', 'smooth'] as const) if (o[k] !== undefined) base[k] = o[k]!;
  const video = findClip(p, base.videoId) as VideoClip | undefined;
  for (const k of ['from', 'to'] as const) {
    if (o[k] === null) delete base[k];
    else if (o[k] !== undefined) {
      if (!video) return { error: 'O vídeo deste caminho não está na linha do tempo.' };
      base[k] = r6(toSource(video, clamp(o[k]!, video.start, video.start + video.duration)));
    }
  }
  if (base.from !== undefined && base.to !== undefined && base.to < base.from) return { error: 'from deve vir antes de to.' };
  if (o.fix === null) delete base.fix;
  else if (o.fix) {
    const v = glueVideo(p, base, o.fix.time);
    const q = v && videoPlace(p, settled(p, v, o.fix.time).c, o.fix.time);
    if (!v || !q) return { error: 'O vídeo deste caminho não está na tela nesse instante.' };
    const src = r6(toSource(v, o.fix.time));
    // Do arraste na tela para o vídeo (sem o giro dele), por cima da correção que já valia ali.
    const dx = (q.cos * o.fix.dx + q.sin * o.fix.dy) / q.w;
    const dy = (q.cos * o.fix.dy - q.sin * o.fix.dx) / q.w;
    const list = base.fix?.length ? [...base.fix] : [{ src: base.ref, dx: 0, dy: 0 }];
    const was = fixValue(list, src);
    const near = 0.5 / Math.max(1, p.settings.fps);
    const next = list.filter((f) => Math.abs(f.src - src) > near);
    next.push({ src, dx: r6(was[0] + dx), dy: r6(was[1] + dy) });
    base.fix = next.sort((a, b) => a.src - b.src);
  }
  return base;
}

function fixValue(f: { src: number; dx: number; dy: number }[], src: number): [number, number] {
  let i = 0;
  while (i < f.length - 1 && f[i + 1].src <= src) i++;
  const a = f[i];
  const b = f[Math.min(f.length - 1, i + 1)];
  const u = b.src > a.src ? clamp((src - a.src) / (b.src - a.src), 0, 1) : 0;
  return [a.dx + (b.dx - a.dx) * u, a.dy + (b.dy - a.dy) * u];
}

/** Um ponto do quadro `src` levado de volta ao quadro marcado do caminho. */
function backTo(s: SceneSolve, src: number, [X, Y]: [number, number]): [number, number] | null {
  const q = s.m[frameIndex(s, src)];
  // (q0 − X·q8)x + (q1 − X·q9)y = X·q11 − q3, e o mesmo para Y.
  const [a, b, e] = [q[0] - X * q[8], q[1] - X * q[9], X * q[11] - q[3]];
  const [c, d, f] = [q[4] - Y * q[8], q[5] - Y * q[9], Y * q[11] - q[7]];
  const det = a * d - b * c;
  return Math.abs(det) > 1e-9 ? [(e * d - b * f) / det, (a * f - e * c) / det] : null;
}

/**
 * O caminho `a` com o de `b` emendado antes ou depois: os dois passam pelo mesmo quadro da ponta de `a`, e o pedaço novo
 * é contado a partir dali. null: `b` não passa por essa ponta.
 */
export function joinPaths(a: SceneSolve, b: SceneSolve, side: 'before' | 'after', id: string): SceneSolve | null {
  const edge = side === 'before' ? 0 : a.t.length - 1;
  const te = a.t[edge];
  const step = a.t.length > 1 ? (a.t.at(-1)! - a.t[0]) / (a.t.length - 1) : 1 / 30;
  if (!b.t.length || te < b.t[0] - step || te > b.t.at(-1)! + step) return null;
  const flat = (m: number[]) => [m[0], m[1], m[3], m[4], m[5], m[7], m[8], m[9], m[11]];
  const back = inv33(flat(b.m[frameIndex(b, te)]));
  if (!back) return null;
  const link = mul33(back, flat(a.m[edge]));
  const keep = b.t.map((_, i) => i).filter((i) => (side === 'before' ? b.t[i] < te - step / 2 : b.t[i] > te + step / 2));
  const m = keep.map((i) => {
    const q = mul33(flat(b.m[i]), link);
    const [x0, x1, x2, y0, y1, y2, w0, w1, w2] = q.map((v) => Math.round((v / q[8]) * 1e7) / 1e7);
    return [x0, x1, 0, x2, y0, y1, 0, y2, w0, w1, 0, w2];
  });
  const t = keep.map((i) => b.t[i]);
  const { cutBefore, lostBefore, cutAfter, lostAfter, ...rest } = a;
  const ends = side === 'before' ? { cutBefore: b.cutBefore, lostBefore: b.lostBefore, cutAfter, lostAfter } : { cutBefore, lostBefore, cutAfter: b.cutAfter, lostAfter: b.lostAfter };
  return {
    ...rest,
    id,
    t: side === 'before' ? [...t, ...a.t] : [...a.t, ...t],
    m: side === 'before' ? [...m, ...a.m] : [...a.m, ...m],
    miss: Math.max(a.miss, b.miss),
    ...Object.fromEntries(Object.entries(ends).filter(([, v]) => v !== undefined)),
  };
}

/** Onde o ponto preso está no quadro (px do projeto), no instante `t` do vídeo `v`. */
export function pinnedAt(p: Project, pin: ClipPin, v: VideoClip, t: number): [number, number] | null {
  const q = videoPlace(p, settled(p, v, t).c, t);
  const m = pin.solve.m[frameIndex(pin.solve, toSource(v, t))];
  if (!q || !m) return null;
  const [x, y] = pin.at;
  const w = m[8] * x + m[9] * y + m[11];
  return fromVideo(p, q, [(m[0] * x + m[1] * y + m[3]) / w, (m[4] * x + m[5] * y + m[7]) / w]);
}

/**
 * O pedaço da linha do tempo em que a camada presa aparece e o caminho não chega (o clipe foi esticado depois de
 * prender). Onde a cena muda ou o lugar some não falta nada: não há o que seguir. `at`: a ponta do caminho.
 */
export function pathGaps(p: Project, c: Clip): { side: 'before' | 'after'; video: VideoClip; at: number; start: number; end: number }[] {
  const pin = (c as Layer3DClip).pin;
  if (!pin || !pin.solve.t.length) return [];
  const s = pin.solve;
  const last = s.t.at(-1)!;
  const step = s.t.length > 1 ? (last - s.t[0]) / (s.t.length - 1) : 1 / 30;
  const slack = Math.max(2 * step, 2 / p.settings.fps);
  const out: ReturnType<typeof pathGaps> = [];
  const over = (src: number) => p.clips.find((v): v is VideoClip => v.kind === 'video' && v.mediaId === s.mediaId && !in3D(v) && !v.freeze && src >= v.in - 1e-3 && src <= sourceEnd(v) + 1e-3);
  if (s.cutBefore === undefined && s.lostBefore === undefined) {
    const v = over(s.t[0]);
    if (v) {
      const from = Math.max(toSource(v, Math.max(v.start, c.start)), pin.from ?? -Infinity);
      if (from < s.t[0] - slack) out.push({ side: 'before', video: v, at: toTimeline(v, s.t[0]), start: toTimeline(v, from), end: toTimeline(v, s.t[0]) });
    }
  }
  if (s.cutAfter === undefined && s.lostAfter === undefined) {
    const v = over(last);
    if (v) {
      const to = Math.min(toSource(v, Math.min(v.start + v.duration, c.start + c.duration)), pin.to ?? Infinity);
      if (to > last + slack) out.push({ side: 'after', video: v, at: toTimeline(v, last), start: toTimeline(v, last), end: toTimeline(v, to) });
    }
  }
  return out;
}

function videoOf(p: Project, s: SceneSolve, time: number | undefined, id: string | undefined): VideoClip | undefined {
  const list = p.clips.filter((v): v is VideoClip => v.kind === 'video' && v.mediaId === s.mediaId && !in3D(v) && !v.freeze);
  const on = (v: VideoClip) => (time !== undefined ? time >= v.start - 1e-3 && time <= v.start + v.duration + 1e-3 : s.t0 >= v.in - 1e-3 && s.t0 <= sourceEnd(v) + 1e-3);
  return list.find((v) => v.id === id && on(v)) ?? list.find(on);
}

/** As operações do pin (já conferido). */
export function pinOps(p: Project, o: PinOp): Op[] {
  const c = findClip(p, o.clipId) as Layer3DClip;
  if (o.remove) {
    if (o.keyframes) return [...bakeOps(p, c, c.id, o.tolerance), { op: 'setPin', clipId: c.id, pin: null }];
    // Solta e fica onde estava no instante pedido.
    const t = clamp(o.time ?? c.start, c.start, c.start + c.duration);
    const was = settleClip(p, c, t, undefined, undefined, c.id);
    return [
      ...(['x', 'y', 'rotZ'] as const).flatMap((k) => moveAll(c, k, evalClipProp(was, k, t) - evalClipProp(c, k, t))),
      ...moveAll(c, 'scale', evalClipProp(was, 'scale', t) / Math.max(1e-6, evalClipProp(c, 'scale', t)), true),
      { op: 'setPin', clipId: c.id, pin: null },
    ];
  }
  const pin = planPin(p, o);
  if ('error' in pin) return [];
  const t = o.time ?? c.start;
  const still = o.clear ? (['x', 'y'] as const).filter((k) => c.props[k]?.keyframes.length) : [];
  const at = clamp(t, c.start, c.start + c.duration);
  return [
    ...still.flatMap((prop): Op[] => [
      { op: 'clearKeyframes', clipId: c.id, prop },
      { op: 'setProperty', clipId: c.id, prop, value: r3(evalClipProp(c, prop, at)) },
    ]),
    { op: 'setPin', clipId: c.id, pin },
  ];
}

/** Uma propriedade inteira somada (ou multiplicada): o valor fixo ou todos os keyframes, com as curvas deles. */
export function moveAll(c: Clip, prop: string, by: number, times = false): Op[] {
  if (Math.abs(times ? by - 1 : by) < 1e-6) return [];
  const d = propDef(prop);
  const put = (v: number) => clamp(r3(times ? v * by : v + by), d?.min ?? -Infinity, d?.max ?? Infinity);
  const ap = c.props[prop];
  if (!ap?.keyframes.length) return [{ op: 'setProperty', clipId: c.id, prop, value: put((d?.look ? lookNow(c, prop, c.start) : ap?.value) ?? d?.default ?? 0) }];
  return ap.keyframes.map((k): Op => ({ op: 'setKeyframe', clipId: c.id, prop, t: k.t, v: put(k.v), keyframeId: k.id }));
}

/** O que muda nos keyframes ao gravar um caminho: a unidade vira px na borda de meia largura do quadro. */
const PROPS = ['scale', 'rotZ', 'opacity'] as const;

/**
 * O que a camada recebe de fora (só até `only`: o id dela = só o vídeo; o de um grupo = até ele) vira valor ou poucos
 * keyframes dela mesma, sem ela sair do lugar.
 */
export function bakeOps(p: Project, c: Clip, only: string, tolerance = BAKE_TOLERANCE): Op[] {
  const fps = Math.max(1, p.settings.fps);
  const n = Math.max(1, Math.ceil(c.duration * fps));
  const times = Array.from({ length: n + 1 }, (_, i) => Math.min(c.duration, i / fps));
  const outer = times.map((t) => outerOf(p, c, c.start + t, undefined, undefined, only));
  if (!outer[0]) return [];
  const same = outer.every((o) => o && Math.abs(o.sim.k - outer[0]!.sim.k) < 1e-6 && Math.abs(o.sim.a - outer[0]!.sim.a) < 1e-6 && Math.hypot(o.sim.x - outer[0]!.sim.x, o.sim.y - outer[0]!.sim.y) < 1e-3 && o.opacity === outer[0]!.opacity);
  const { sim, opacity } = outer[0];
  // Parado e sem giro: cada keyframe só muda de valor, e as curvas da pessoa ficam.
  if (same && (Math.abs(sim.a) < 1e-9 || (!c.props.x?.keyframes.length && !c.props.y?.keyframes.length))) {
    const q = settleClip(p, c, c.start, undefined, undefined, only);
    const place = (k: 'x' | 'y', to: number): Op[] => (c.props[k]?.keyframes.length ? [...linear(c, k, sim.k, to)] : [{ op: 'setProperty', clipId: c.id, prop: k, value: fit(k, evalClipProp(q, k, c.start)) }]);
    return [...place('x', sim.x), ...place('y', sim.y), ...moveAll(c, 'scale', sim.k, true), ...moveAll(c, 'rotZ', (sim.a * 180) / Math.PI), ...moveAll(c, 'opacity', opacity, true)];
  }
  const half = p.settings.width / 2;
  const at = times.map((t) => settleClip(p, c, c.start + t, undefined, undefined, only));
  const val = (i: number, k: string) => evalClipProp(at[i], k, c.start + times[i]);
  const ops: Op[] = [];
  const write = (prop: string, pts: { t: number; v: number }[]) => {
    ops.push({ op: 'clearKeyframes', clipId: c.id, prop });
    if (pts.every((q) => Math.abs(q.v - pts[0].v) < 1e-6)) ops.push({ op: 'setProperty', clipId: c.id, prop, value: fit(prop, pts[0].v) });
    else for (const q of pts) ops.push({ op: 'setKeyframe', clipId: c.id, prop, t: round(q.t), v: fit(prop, q.v), ease: 'linear', group: BAKED });
  };
  const path = reducePath(times.map((t, i) => ({ t, x: val(i, 'x'), y: val(i, 'y') })), tolerance);
  write('x', path.map((q) => ({ t: q.t, v: q.x })));
  write('y', path.map((q) => ({ t: q.t, v: q.y })));
  for (const k of PROPS) {
    if (outer.every((o) => (k === 'scale' ? Math.abs(o!.sim.k - 1) < 1e-6 : k === 'rotZ' ? Math.abs(o!.sim.a) < 1e-9 : o!.opacity === 1))) continue;
    const unit = k === 'rotZ' ? (half * Math.PI) / 180 : k === 'scale' ? half : half / 4;
    const pts = reducePath(times.map((t, i) => ({ t, x: val(i, k) * unit, y: 0 })), tolerance);
    write(k, pts.map((q) => ({ t: q.t, v: q.x / unit })));
  }
  return ops;
}
const fit = (prop: string, v: number) => {
  const d = propDef(prop);
  return clamp(r3(v), d?.min ?? -Infinity, d?.max ?? Infinity);
};
const linear = (c: Clip, prop: string, k: number, b: number): Op[] => c.props[prop].keyframes.map((q) => ({ op: 'setKeyframe', clipId: c.id, prop, t: q.t, v: fit(prop, q.v * k + b), keyframeId: q.id }));

// ---------- grupo ----------

/** Por que estas camadas não podem virar um grupo (null: podem). */
export function groupBlock(p: Project, ids: readonly string[]): string | null {
  const list = ids.map((id) => findClip(p, id));
  const bad = list.find((c) => !c || !isLayer3DKind(c.kind));
  if (bad !== undefined || list.includes(undefined)) return 'Só vídeo, título, imagem, forma e outros grupos entram num grupo.';
  const parents = new Set(list.map((c) => (c as Layer3DFields).parentId ?? ''));
  if (parents.size > 1) return 'Estas camadas já estão em grupos diferentes: desagrupe antes.';
  if ([...parents][0] && !groupOf(p, list[0]!)) return 'Estas camadas seguem outra no 3D: solte antes.';
  return null;
}

/** O meio das camadas (px, a partir do meio do quadro), cada uma no meio do tempo dela. */
function middleOf(p: Project, list: Clip[]): { x: number; y: number } {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of list.flatMap((m) => (isGroup(m) ? groupMembers(p, m.id).filter((x) => !isGroup(x)) : [m]))) {
    const t = c.start + c.duration / 2;
    const s = settled(p, c, t);
    const [l, top, r, b] = c.kind === 'video' ? [-p.settings.width / 2, -p.settings.height / 2, p.settings.width / 2, p.settings.height / 2] : layerBox(p, c as Layer3DClip);
    const k = evalClipProp(s.c, 'scale', t);
    const a = (flatTurn(s.c, t) * Math.PI) / 180;
    const [cx, cy] = [evalClipProp(s.c, 'x', t), evalClipProp(s.c, 'y', t)];
    for (const [px, py] of [
      [l, top],
      [r, top],
      [r, b],
      [l, b],
    ]) {
      const x = cx + (Math.cos(a) * px - Math.sin(a) * py) * k;
      const y = cy + (Math.sin(a) * px + Math.cos(a) * py) * k;
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
  }
  return x1 >= x0 ? { x: Math.round((x0 + x1) / 2), y: Math.round((y0 + y1) / 2) } : { x: 0, y: 0 };
}

export function groupOps(p: Project, o: GroupOp): Op[] {
  const list = o.clipIds.map((id) => findClip(p, id)!);
  const start = Math.min(...list.map((c) => c.start));
  const end = Math.max(...list.map((c) => c.start + c.duration));
  const id = o.id ?? newId('grp');
  const parentId = (list[0] as Layer3DFields).parentId;
  const n = p.clips.filter(isGroup).length + 1;
  // As camadas do grupo ficam seguidas na ordem. Com um vídeo "na frente das imagens" passando na mesma hora, não: o
  // texto, que estava por cima dele, desceria para trás.
  const together = !p.clips.some((v) => v.kind === 'video' && v.front && list.some((c) => c.start < v.start + v.duration && v.start < c.start + c.duration));
  return [
    { op: 'addClip', clip: { kind: 'shape', id, name: o.name ?? `Grupo ${n}`, start: round(start), duration: round(end - start), group: { ...middleOf(p, list), ...(together ? { together: true as const } : {}) }, ...(parentId ? { parentId } : {}), ...(list.every(is3D) ? { threeD: true } : {}) } },
    ...list.map((c): Op => ({ op: 'updateClip', clipId: c.id, set: { parentId: id } })),
  ];
}

/** Desagrupar: cada camada fica onde está na tela, com o movimento do grupo gravado nela. */
export function ungroupOps(p: Project, clipId: string): Op[] {
  const g = findClip(p, clipId)!;
  const up = (g as Layer3DFields).parentId ?? null;
  const kids = p.clips.filter((c) => (c as Layer3DFields).parentId === g.id);
  const ops: Op[] = [];
  for (const c of kids) {
    if (is3D(g) && is3D(c)) {
      ops.push(...bake3D(p, c, g as Layer3DClip), { op: 'updateClip', clipId: c.id, set: { parentId: up } });
      continue;
    }
    const pinned = !!(c as Layer3DFields).pin;
    const moves = times5(c).some((t) => {
      const o = outerOf(p, c, t, undefined, undefined, g.id);
      const own = pinned ? outerOf(p, c, t, undefined, undefined, c.id) : null;
      return !!o && (Math.abs(o.sim.k - (own?.sim.k ?? 1)) > 1e-6 || Math.abs(o.sim.a - (own?.sim.a ?? 0)) > 1e-6 || Math.hypot(o.sim.x - (own?.sim.x ?? 0), o.sim.y - (own?.sim.y ?? 0)) > 1e-3 || o.opacity !== 1);
    });
    // Um grupo de dentro anda em volta do ponto dele: grava nas camadas dele também seria demais; o próprio grupo recebe.
    if (moves) {
      ops.push(...(isGroup(c) ? bakeGroup(p, c, g.id) : bakeOps(p, c, g.id)));
      if (pinned) ops.push({ op: 'setPin', clipId: c.id, pin: null });
    }
    ops.push({ op: 'updateClip', clipId: c.id, set: { parentId: up } });
  }
  ops.push({ op: 'removeClip', clipId: g.id });
  return ops;
}

/** Instantes espalhados pela camada, e os keyframes de um grupo ficam entre eles: basta para saber se ele mexe nela. */
const times5 = (c: Clip) => Array.from({ length: 41 }, (_, i) => c.start + (c.duration * i) / 40);

const DEG = Math.PI / 180;
const BAKED_3D = ['x', 'y', 'z', 'rotX', 'rotY', 'rotZ', 'scale', 'stretchX', 'stretchY'] as const;

/** Os números de uma camada 3D cuja matriz é `m` (o contrário de `compose`; o entortado de um giro esticado se perde). */
function placeOf(m: Mat4): Record<(typeof BAKED_3D)[number], number> {
  const [sx, sy, sz] = [0, 4, 8].map((i) => Math.max(1e-6, Math.hypot(m[i], m[i + 1], m[i + 2])));
  const rotY = Math.asin(clamp(m[8] / sz, -1, 1));
  const flat = Math.abs(m[8] / sz) > 0.999999;
  const rotX = flat ? Math.atan2(m[6] / sy, m[5] / sy) : Math.atan2(-m[9], m[10]);
  const rotZ = flat ? 0 : Math.atan2(-m[4] / sy, m[0] / sx);
  return { x: m[12], y: -m[13], z: m[14], rotX: rotX / DEG, rotY: rotY / DEG, rotZ: -rotZ / DEG, scale: sz, stretchX: sx / sz, stretchY: sy / sz };
}

/** O movimento do grupo 3D `g` gravado na camada `c` (ou no grupo de dentro), que fica onde está. */
function bake3D(p: Project, c: Clip, g: Layer3DClip): Op[] {
  const n = Math.max(1, Math.ceil(c.duration * Math.max(1, p.settings.fps)));
  const times = Array.from({ length: n + 1 }, (_, i) => Math.min(c.duration, i / Math.max(1, p.settings.fps)));
  const own = (c as { group?: { x: number; y: number } }).group;
  const fade = times.map((t) => clamp(evalClipProp(g, 'opacity', c.start + t), 0, 1));
  const spots: ReturnType<typeof placeOf>[] = [];
  let still = fade.every((v) => v === 1);
  for (const t of times) {
    const outer = localMatrix(p, g, c.start + t);
    still &&= translation([0, 0, 0]).every((v, i) => Math.abs(v - outer[i]) < 1e-6);
    const m = multiply(outer, localMatrix(p, c as Layer3DClip, c.start + t));
    const q = placeOf(own ? multiply(m, translation([own.x, -own.y, 0])) : m);
    if (own) (q.x -= own.x), (q.y += -own.y);
    const last = spots[spots.length - 1];
    // Sem pulo de uma volta inteira entre dois quadros.
    if (last) for (const k of ['rotX', 'rotY', 'rotZ'] as const) q[k] += 360 * Math.round((last[k] - q[k]) / 360);
    spots.push(q);
  }
  if (still) return [];
  const ops: Op[] = [];
  const write = (prop: string, v: number[], unit: number) => {
    const same = v.every((x) => Math.abs(x - v[0]) < 1e-6);
    if (same && !c.props[prop]?.keyframes.length && Math.abs(v[0] - (c.props[prop]?.value ?? propDef(prop)!.default)) < 1e-4) return;
    if (c.props[prop]?.keyframes.length) ops.push({ op: 'clearKeyframes', clipId: c.id, prop });
    if (same) return void ops.push({ op: 'setProperty', clipId: c.id, prop, value: fit(prop, v[0]) });
    for (const q of reducePath(times.map((t, i) => ({ t, x: v[i] * unit, y: 0 })), BAKE_TOLERANCE)) ops.push({ op: 'setKeyframe', clipId: c.id, prop, t: round(q.t), v: fit(prop, q.x / unit), ease: 'linear', group: BAKED });
  };
  const half = p.settings.width / 2;
  for (const k of BAKED_3D) write(k, spots.map((q) => q[k]), k.startsWith('rot') ? half * DEG : k === 'scale' || k.startsWith('stretch') ? half : 1);
  if (fade.some((v) => v < 1)) write('opacity', times.map((t, i) => evalClipProp(c, 'opacity', c.start + t) * fade[i]), half / 4);
  return ops;
}

/** Um grupo dentro do que está sendo desfeito: o lugar dele conta a partir do ponto do meio. */
function bakeGroup(p: Project, c: Clip, only: string): Op[] {
  const at = (c as { group?: { x: number; y: number } }).group!;
  const shifted = (k: 'x' | 'y', by: number) => ({ ...c.props[k], value: (c.props[k]?.value ?? 0) + by, keyframes: (c.props[k]?.keyframes ?? []).map((q) => ({ ...q, v: q.v + by })) });
  // Como se fosse uma camada no lugar do ponto do meio; depois, volta a contar a partir dele.
  const as = { ...c, props: { ...c.props, x: shifted('x', at.x), y: shifted('y', at.y) } } as Clip;
  const q: Project = { ...p, clips: p.clips.map((x) => (x.id === c.id ? as : x)) };
  return bakeOps(q, as, only).map((o) => {
    if ((o.op !== 'setKeyframe' && o.op !== 'setProperty') || (o.prop !== 'x' && o.prop !== 'y')) return o;
    return o.op === 'setKeyframe' ? { ...o, v: r3(o.v - at[o.prop]) } : { ...o, value: r3(o.value - at[o.prop]) };
  });
}

// ---------- arrumar keyframes ----------

/** Propriedades que se simplificam juntas (o caminho na tela) e sozinhas. */
export const SMOOTH_PROPS = ['x', 'y', 'scale', 'rotZ', 'rotX', 'rotY', 'z', 'opacity'] as const;

/**
 * Menos keyframes para o mesmo movimento: só os que fazem diferença maior que `tolerance` (px), depois de amaciar
 * (`smooth`, 0 a 100, a mesma régua do Prender no vídeo).
 */
export function simplifyOps(p: Project, c: Clip, props: readonly string[], tolerance: number, smooth: number): Op[] {
  const ops: Op[] = [];
  const todo = props.filter((k) => (c.props[k]?.keyframes.length ?? 0) > 2);
  const half = p.settings.width / 2;
  const curve = (k: string) => {
    const kfs = c.props[k].keyframes;
    const [a, b] = [kfs[0].t, kfs.at(-1)!.t];
    const n = Math.max(2, Math.ceil((b - a) * p.settings.fps));
    const t = Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
    const unit = k === 'scale' ? half : k === 'opacity' ? half / 4 : k.startsWith('rot') ? (half * Math.PI) / 180 : 1;
    const v = Float64Array.from(t, (x) => evalProp(c.props[k], x, propDef(k)?.default ?? 0) * unit);
    return { t, v: smoothSeries(t, v, pinSigma(smooth)), unit };
  };
  const write = (k: string, pts: { t: number; v: number }[]) => {
    if (pts.length >= c.props[k].keyframes.length && !(smooth > 0)) return;
    ops.push({ op: 'clearKeyframes', clipId: c.id, prop: k });
    for (const q of pts) ops.push({ op: 'setKeyframe', clipId: c.id, prop: k, t: round(q.t), v: fit(k, q.v), ease: 'linear', ...(c.props[k].keyframes[0].group ? { group: c.props[k].keyframes[0].group } : {}) });
  };
  for (const k of todo) {
    const { t, v, unit } = curve(k);
    write(k, reducePath(t.map((x, i) => ({ t: x, x: v[i], y: 0 })), tolerance).map((q) => ({ t: q.t, v: q.x / unit })));
  }
  return ops;
}
