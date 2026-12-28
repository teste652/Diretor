// Virar outra camada: uma foto, um vídeo ou uma forma abre até a tela cheia ou vai até o lugar, o tamanho, o giro e os
// cantos de outra camada (ou sai de lá e chega ao próprio lugar). Lê a área que cada uma ocupa na tela no instante
// certo e escreve keyframes comuns de posição, tamanho, giro e máscara: nada escondido, dá para abrir e ajustar cada um.
// A conta desfaz o grupo em que a camada está, então o cartão fica para trás e só a foto anda.

import { applySim, groupMembers, isGroup, outerOf, settled } from './attach';
import { fromMaskItems, type MaskGeom, maskAt, maskItems } from './mask';
import { ANCHOR_SIDE, type Clip, type Curve, type Easing, type ImageClip, type Layer3DClip, type Project, type ShapeClip, type VideoClip, findClip, in3D, isLayer3DKind } from './model';
import type { Op } from './operations';
import { evalClipProp, evalProp, propDef, stretchOf } from './properties';
import { imageFit, layerQuad, videoFit } from './render';
import { boxCorners } from './textBox';
import { round } from './time';

export type MatchLayerOp = {
  op: 'matchLayer';
  clipId: string;
  /** 'frame' (a tela cheia) ou o id da outra camada. */
  to: string;
  /** Quando começa (s da linha do tempo). */
  at: number;
  /** Quanto dura (s). */
  duration?: number;
  ease?: Easing;
  curve?: Curve;
  /** Ao contrário: começa no lugar da outra e chega ao próprio lugar. */
  reverse?: boolean;
  /** false: fica com os cantos (ou o giro) que já tem. */
  corners?: boolean;
  turn?: boolean;
  /** Rastro ao andar (0 a 100). */
  motionBlur?: number;
  /** false: as duas continuam aparecendo depois da troca. */
  hideOther?: boolean;
};
export const MATCH_KEYS = ['clipId', 'to', 'at', 'duration', 'ease', 'curve', 'reverse', 'corners', 'turn', 'motionBlur', 'hideOther'];
export const MATCH_TIME = 0.45;
export const MATCH_LIMITS = { duration: [0.1, 5], motionBlur: [0, 100] } as const;

/** O que a camada mostra na tela: um retângulo (px a partir do meio do quadro) com giro e cantos. */
interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
  turn: number;
  /** Cantos redondos (px na tela). */
  radius: number;
  oval: boolean;
  /** Foto e vídeo: a imagem inteira, com a parte que a máscara mostra (frações dela). */
  media?: { id: string; x: number; y: number; w: number; h: number; mask: MaskBox | null };
}
interface MaskBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
  radius: number;
}

const DEG = Math.PI / 180;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const SAME = 0.05;
const rotate = (x: number, y: number, deg: number): [number, number] => [x * Math.cos(deg * DEG) - y * Math.sin(deg * DEG), x * Math.sin(deg * DEG) + y * Math.cos(deg * DEG)];
const nameOf = (c: Clip) => `"${c.name || c.id}"`;
/** O giro equivalente mais perto de `near` (a camada não dá uma volta à toa). */
const nearest = (deg: number, near: number) => near + ((((deg - near) % 360) + 540) % 360) - 180;

/** Os quatro cantos são um retângulo (sem perspectiva)? O meio, a largura, a altura e o giro dele. */
function flatRect(q: readonly (readonly [number, number])[]): { x: number; y: number; w: number; h: number; turn: number } | null {
  const [a, b, c, d] = q;
  const u = [b[0] - a[0], b[1] - a[1]];
  const v = [d[0] - a[0], d[1] - a[1]];
  const [w, h] = [Math.hypot(...u), Math.hypot(...v)];
  if (!(w > 0.01) || !(h > 0.01)) return null;
  const off = Math.hypot(a[0] + u[0] + v[0] - c[0], a[1] + u[1] + v[1] - c[1]);
  if (off > 0.75 || Math.abs(u[0] * v[0] + u[1] * v[1]) / (w * h) > 0.003) return null;
  return { x: (a[0] + c[0]) / 2, y: (a[1] + c[1]) / 2, w, h, turn: Math.atan2(u[1], u[0]) / DEG };
}

/** A parte da camada que a máscara mostra, dentro dela (frações, a partir do meio). null: a camada inteira. */
function maskBox(c: Clip, t: number, w: number, h: number): MaskBox | null {
  if (maskItems((c as Layer3DClip).mask).length !== 1) return null;
  const g = maskAt(c, t) as MaskGeom;
  if (g.invert) return null;
  const [l, r] = [Math.max(-0.5, g.cx - g.w / 2), Math.min(0.5, g.cx + g.w / 2)];
  const [a, b] = [Math.max(-0.5, g.cy - g.h / 2), Math.min(0.5, g.cy + g.h / 2)];
  if (!(r > l) || !(b > a)) return null;
  return { cx: (l + r) / 2, cy: (a + b) / 2, w: r - l, h: b - a, radius: (g.shape === 'ellipse' ? 0.5 : g.shape === 'rect' ? g.radius : 0) * Math.min((r - l) * w, (b - a) * h) };
}

/** A área que `clip` ocupa na tela no instante `t`, já com o grupo dela, a máscara e o giro. */
function areaAt(p: Project, clip: Clip, t: number): Area | string {
  const s = settled(p, clip, t);
  const quad = layerQuad(s.p, s.c, t);
  if (!quad) return `Não dá para saber o tamanho de ${nameOf(clip)} neste instante.`;
  const r = flatRect(quad);
  if (!r) return `${nameOf(clip)} está em perspectiva no 3D: deixe ela de frente (Giro X e Y em 0) ou escolha outra camada.`;
  const c = s.c;
  if (c.kind === 'shape' && !isGroup(c)) {
    const k = r.w / Math.max(1e-6, c.shape.width);
    return { ...r, radius: c.shape.type === 'rect' ? Math.min(c.shape.radius * k, Math.min(r.w, r.h) / 2) : c.shape.type === 'ellipse' ? Math.min(r.w, r.h) / 2 : 0, oval: c.shape.type === 'ellipse' };
  }
  if ((c.kind === 'title' || c.kind === 'caption') && c.style.background) return { ...r, radius: Math.min(boxCorners(c.style)[0] * evalClipProp(c, 'scale', t), Math.min(r.w, r.h) / 2), oval: false };
  const m = isLayer3DKind(c.kind) && !isGroup(c) ? maskBox(c, t, r.w, r.h) : null;
  const [dx, dy] = m ? rotate(m.cx * r.w, m.cy * r.h, r.turn) : [0, 0];
  const seen = m ? { x: r.x + dx, y: r.y + dy, w: m.w * r.w, h: m.h * r.h } : r;
  const oval = !!m && maskItems((c as Layer3DClip).mask)[0].shape === 'ellipse';
  return { ...seen, turn: r.turn, radius: m?.radius ?? 0, oval, ...(c.kind === 'image' || c.kind === 'video' ? { media: { id: c.mediaId, x: r.x, y: r.y, w: r.w, h: r.h, mask: m } } : {}) };
}

/** Tamanho da foto ou do vídeo em 100%. */
function mediaSize(p: Project, c: ImageClip | VideoClip): { w: number; h: number } | null {
  const m = p.media.find((x) => x.id === c.mediaId);
  if (!m || !(m.width > 0) || !(m.height > 0)) return null;
  return c.kind === 'video' ? videoFit(p, m) : imageFit(p, m, c.fit);
}

type Values = Record<string, number>;

/**
 * Os valores da própria camada (com o grupo dela descontado) para ela cobrir a área `d` no instante `t`. `mine`: a área
 * dela na outra ponta da animação, de onde saem os cantos e o giro que ela mantém.
 */
function valuesFor(p: Project, c: ImageClip | VideoClip | ShapeClip, t: number, other: number, d: Area, mine: Area, o: MatchLayerOp): Values {
  const sim = outerOf(p, c, t)?.sim ?? { k: 1, a: 0, x: 0, y: 0 };
  const turn = o.turn === false ? mine.turn : d.turn;
  const radius = o.corners === false ? mine.radius : d.radius;
  const [ex, ey] = stretchOf(c, t) ?? [1, 1];
  const out: Values = { rotZ: nearest(turn - sim.a / DEG, evalClipProp(c, 'rotZ', other)) };
  /** O meio da camada em (x, y) na tela: de volta para a posição dela, dentro do grupo. */
  const place = (x: number, y: number) => {
    const [px, py] = applySim({ k: 1 / sim.k, a: -sim.a, x: 0, y: 0 }, x - sim.x, y - sim.y);
    Object.assign(out, { x: px, y: py });
  };
  if (c.kind === 'shape') {
    if (c.shape.type === 'path') {
      out.scale = Math.max(d.w / (c.shape.width * ex), d.h / (c.shape.height * ey)) / sim.k;
      place(d.x, d.y);
      return out;
    }
    const k = evalClipProp(c, 'scale', other) * sim.k;
    // Um círculo que vira um quadro cobre os cantos dele.
    const grow = c.shape.type === 'ellipse' && !d.oval ? Math.SQRT2 : 1;
    const [w, h] = [d.w * grow, d.h * grow];
    out.scale = evalClipProp(c, 'scale', other);
    out.shapeWidth = w / (k * ex);
    out.shapeHeight = h / (k * ey);
    if (c.shape.type === 'rect') out.shapeRadius = Math.min(radius, Math.min(w, h) / 2) / k;
    const side = c.anchor ? ANCHOR_SIDE[c.anchor] : [0, 0];
    const [ax, ay] = rotate(side[0] * w, side[1] * h, turn);
    place(d.x - ax, d.y - ay);
    return out;
  }
  const size = mediaSize(p, c)!;
  const [w0, h0] = [size.w * ex, size.h * ey];
  const same = d.media && d.media.id === c.mediaId && Math.abs(d.media.w / d.media.h / (w0 / h0) - 1) < 0.004 ? d.media : null;
  if (same) {
    // O mesmo arquivo dos dois lados: a imagem cai exatamente em cima da outra, com o mesmo recorte.
    const k = same.w / w0;
    out.scale = k / sim.k;
    const m = same.mask ?? { cx: 0, cy: 0, w: 1, h: 1 };
    // Mantendo o giro próprio, a imagem gira em volta do meio da parte que aparece.
    const [ox, oy] = rotate(m.cx * same.w, m.cy * same.h, turn);
    place(d.x - ox, d.y - oy);
    Object.assign(out, { maskX: m.cx * 100, maskY: m.cy * 100, maskW: m.w * 100, maskH: m.h * 100 });
  } else {
    const k = Math.max(d.w / w0, d.h / h0);
    out.scale = k / sim.k;
    place(d.x, d.y);
    // Na tela cheia, a foto inteira aparece (o quadro corta o que sobra).
    const full = o.to === 'frame';
    Object.assign(out, { maskX: 0, maskY: 0, maskW: full ? 100 : (100 * d.w) / (w0 * k), maskH: full ? 100 : (100 * d.h) / (h0 * k) });
  }
  out.maskRadius = Math.min(50, (100 * radius) / Math.max(1e-6, Math.min(d.w, d.h)));
  return out;
}

/** O que impede a própria camada de virar outra (null: nada). */
export function matchBlocked(p: Project, c: Clip): string | null {
  if (!(c.kind === 'image' || c.kind === 'video' || c.kind === 'shape') || isGroup(c)) return 'Virar outra camada vale para imagem, vídeo e forma.';
  if (in3D(c)) return 'Com o 3D ligado, esta camada não vira outra: desligue o 3D dela.';
  const items = maskItems(c.mask);
  if (c.kind === 'shape') return items.length ? 'Esta forma tem máscara: tire a máscara para ela virar outra camada.' : null;
  if (!mediaSize(p, c)) return 'O tamanho do arquivo desta camada não é conhecido.';
  if (items.length > 1 || items.some((m) => m.shape === 'path' || m.invert)) return 'Esta camada tem mais de uma máscara, máscara por pontos ou invertida: deixe só um Quadro ou Círculo.';
  return null;
}

/** As camadas que podem ser o destino de `c`: as que aparecem na tela, menos ela, o que há dentro e o grupo dela. */
export function matchTargets(p: Project, c: Clip): Clip[] {
  const holders = new Set<string>([c.id]);
  for (let g = (c as Layer3DClip).parentId; g && !holders.has(g); g = (findClip(p, g) as Layer3DClip | undefined)?.parentId) holders.add(g);
  return p.clips.filter((x) => isLayer3DKind(x.kind) && !holders.has(x.id) && !(isGroup(x) && groupMembers(p, x.id).some((m) => m.id === c.id)));
}

/** Os keyframes que fazem a camada virar a outra, e o que vale avisar. */
export function planMatch(p: Project, o: MatchLayerOp): { ops: Op[]; warnings: string[] } | { error: string } {
  const c = findClip(p, o.clipId) as ImageClip | VideoClip | ShapeClip;
  const blocked = matchBlocked(p, c);
  if (blocked) return { error: blocked };
  const dest = o.to === 'frame' ? null : findClip(p, o.to);
  if (o.to !== 'frame' && (!dest || !matchTargets(p, c).includes(dest))) return { error: dest ? 'O destino não pode ser a própria camada nem o grupo em que ela está.' : `A camada "${o.to}" não existe (use "frame" para a tela cheia).` };
  const { width: W, height: H, fps } = p.settings;
  const frame = 1 / fps;
  const snap = (t: number) => Math.round(t * fps) / fps;
  const warnings: string[] = [];
  const t0 = snap(o.at);
  const end = c.start + c.duration;
  if (t0 < c.start - frame / 2 || t0 > end - frame + 1e-6) return { error: `${nameOf(c)} não aparece em ${round(o.at)} s (vai de ${round(c.start)} a ${round(end)} s).` };
  let t1 = t0 + Math.max(frame, snap(o.duration ?? MATCH_TIME));
  if (t1 > end + 1e-6) {
    t1 = Math.max(t0 + frame, snap(end));
    warnings.push(`${nameOf(c)} acaba antes: a animação ficou com ${round(t1 - t0)} s.`);
  }
  /** Quando a troca acontece: no fim, ou no começo quando ela sai do lugar da outra. */
  const swap = o.reverse ? t0 : t1;
  const there = o.reverse ? t0 : t1;
  const here = o.reverse ? t1 : t0;
  const shown = (x: Clip, t: number) => Math.min(Math.max(t, x.start), Math.max(x.start, x.start + x.duration - frame));

  const mine = areaAt(p, c, shown(c, here));
  if (typeof mine === 'string') return { error: mine };
  let d: Area | string = { x: 0, y: 0, w: W, h: H, turn: 0, radius: 0, oval: false };
  if (dest) {
    const td = shown(dest, there);
    d = areaAt(p, dest, td);
    if (typeof d === 'string') return { error: d };
    const next = areaAt(p, dest, shown(dest, td + 2 * frame));
    if (typeof next !== 'string' && Math.hypot(next.x - d.x, next.y - d.y) + Math.abs(next.w - d.w) + Math.abs(next.h - d.h) > 1) warnings.push(`${nameOf(dest)} está andando na hora da troca: vale o lugar dela em ${round(td)} s.`);
    if (d.oval && Math.abs(d.w - d.h) > 1) warnings.push(`${nameOf(dest)} é oval: os cantos ficam redondos, não ovais.`);
  }
  const items = c.kind === 'shape' ? [] : maskItems(c.mask);
  const round0 = items[0]?.shape === 'ellipse';
  if (round0 && Math.abs(mine.w - mine.h) > Math.max(1.5, mine.w * 0.01)) return { error: 'A máscara desta camada é oval: deixe ela redonda ou troque por Quadro.' };

  const target = valuesFor(p, c, there, shown(c, here), d, mine, o);
  const ops: Op[] = [];
  const now: Values = {};
  for (const prop of Object.keys(target)) now[prop] = evalClipProp(c, prop, shown(c, here));
  if (c.kind !== 'shape') {
    if (!items.length) {
      Object.assign(now, { maskX: 0, maskY: 0, maskW: 100, maskH: 100, maskRadius: 0 });
      // Sem recorte em nenhuma das pontas, a camada não ganha máscara.
      if (Math.min(target.maskW, target.maskH) > 100 - SAME && target.maskRadius < SAME) for (const k of ['maskX', 'maskY', 'maskW', 'maskH', 'maskRadius']) delete target[k];
      else {
        ops.push({ op: 'updateClip', clipId: c.id, set: { mask: { shape: 'rect' } } } as Op);
        for (const k of ['maskW', 'maskH']) ops.push({ op: 'setProperty', clipId: c.id, prop: k, value: 100 });
      }
    } else if (round0) {
      // O círculo é um quadro com os cantos no máximo: assim ele pode ir abrindo os cantos.
      ops.push({ op: 'updateClip', clipId: c.id, set: { mask: fromMaskItems([{ ...items[0], shape: 'rect' }]) } } as Op);
      now.maskRadius = 50;
    }
  } else if (c.shape.type !== 'path') Object.assign(now, { shapeWidth: evalProp(c.props.shapeWidth, here - c.start, c.shape.width), shapeHeight: evalProp(c.props.shapeHeight, here - c.start, c.shape.height), ...(c.shape.type === 'rect' ? { shapeRadius: evalProp(c.props.shapeRadius, here - c.start, c.shape.radius) } : {}) });

  const [from, to] = o.reverse ? [target, now] : [now, target];
  const [l0, l1] = [round(Math.max(0, t0 - c.start)), round(t1 - c.start)];
  const ease = o.curve ? { curve: o.curve } : { ease: o.ease ?? ('easeInOut' as Easing) };
  let later = false;
  for (const prop of Object.keys(target)) {
    const keys = c.props[prop]?.keyframes ?? [];
    const def = propDef(prop)!;
    const fit = (v: number) => r3(Math.min(def.max ?? Infinity, Math.max(def.min ?? -Infinity, v)));
    const [a, b] = [fit(from[prop]), fit(to[prop])];
    if (Math.abs(a - b) < 1e-3 && !keys.length && Math.abs(a - now[prop]) < 1e-3) continue;
    for (const k of keys) if (k.t > l0 - frame / 2 && k.t < l1 + frame / 2) ops.push({ op: 'removeKeyframe', clipId: c.id, prop, keyframeId: k.id });
    later ||= keys.some((k) => k.t >= l1 + frame / 2);
    ops.push({ op: 'setKeyframe', clipId: c.id, prop, t: l0, v: a, ...ease } as Op, { op: 'setKeyframe', clipId: c.id, prop, t: l1, v: b, ease: 'linear' });
  }
  if (later && !o.reverse) warnings.push(`${nameOf(c)} tem outros pontos de animação depois de ${round(t1)} s: ela sai do destino por causa deles.`);
  if (o.motionBlur !== undefined) ops.push({ op: 'updateClip', clipId: c.id, set: { motionBlur: o.motionBlur } } as Op);
  if (dest && o.hideOther !== false) {
    // A troca: até ela aparece uma; dali em diante, a outra. O destino só some enquanto esta camada está no lugar dele: a
    // foto do chat aparece antes de a camada entrar e volta quando ela acaba.
    const end = c.start + c.duration;
    if (o.reverse) ops.push(...hide(dest, swap, end, frame), ...cut(c, swap, frame, true));
    else ops.push(...cut(c, swap, frame, false), ...hide(dest, c.start, swap, frame));
  }
  return { ops, warnings };
}

/** Esconde a camada só entre `a` e `b` (linha do tempo), de um quadro para o outro. Já escondida ali, só o fim muda. */
function hide(c: Clip, a: number, b: number, frame: number): Op[] {
  const [A, B] = [round(a - c.start), round(b - c.start)];
  if (B <= frame / 2 || A >= c.duration - 1e-6) return [];
  const keys = c.props.opacity?.keyframes ?? [];
  const value = (local: number) => r3(evalClipProp(c, 'opacity', c.start + Math.max(0, local)));
  // Como a camada fica quando aparece: a de agora ou, já escondida por outra troca, a de antes dela.
  const back = value(B) || [...keys].reverse().find((k) => k.t < B && k.v > 0)?.v || c.props.opacity?.value || 1;
  const hidden = B - frame >= 0 && value(B - frame) === 0;
  const own = keys.filter((k) => k.t <= B + frame / 2 && k.v > 0).pop();
  const key = (t: number, v: number, ease: Easing, curve?: Curve): Op => ({ op: 'setKeyframe', clipId: c.id, prop: 'opacity', t: round(t), v, ...(ease === 'custom' && curve ? { curve } : { ease }) }) as Op;
  const from = hidden ? B - frame : A;
  const drop = keys.filter((k) => k.t > from - frame / 2 && k.t < B + frame / 2).map((k): Op => ({ op: 'removeKeyframe', clipId: c.id, prop: 'opacity', keyframeId: k.id }));
  const gone = hidden ? [key(B - frame, 0, 'hold')] : A > frame / 2 ? [key(Math.max(0, A - frame), value(A - frame), 'hold'), key(A, 0, 'hold')] : [key(0, 0, 'hold')];
  return [...drop, ...gone, ...(B < c.duration - frame / 2 ? [key(B, back, own?.ease === 'hold' ? 'linear' : (own?.ease ?? 'linear'), own?.curve)] : [])];
}

/** Esconde a camada de `at` em diante (`from` false) ou até `at` (`from` true), de um quadro para o outro. */
function cut(c: Clip, at: number, frame: number, from: boolean): Op[] {
  if (from ? c.start > at - frame / 2 : c.start + c.duration < at + frame / 2) return [];
  if (from ? c.start + c.duration <= at + 1e-6 : c.start >= at - 1e-6) return [];
  const t = round(at - c.start);
  const prev = round(Math.max(0, at - frame - c.start));
  const keys = c.props.opacity?.keyframes ?? [];
  const value = (local: number) => r3(evalClipProp(c, 'opacity', c.start + local));
  const own = keys.filter((k) => k.t <= t + frame / 2).pop();
  const gone = keys.filter((k) => (from ? k.t < t + frame / 2 : k.t > prev - frame / 2));
  const drop = gone.map((k): Op => ({ op: 'removeKeyframe', clipId: c.id, prop: 'opacity', keyframeId: k.id }));
  const key = (local: number, v: number, ease: Easing, curve?: Curve): Op => ({ op: 'setKeyframe', clipId: c.id, prop: 'opacity', t: local, v, ...(ease === 'custom' && curve ? { curve } : { ease }) }) as Op;
  return from ? [...drop, key(prev, 0, 'hold'), key(t, value(t), own?.ease ?? 'linear', own?.curve)] : [...drop, key(prev, value(prev), 'hold'), key(t, 0, 'linear')];
}

/** Os avisos de cada matchLayer de uma proposta, na ordem das etapas. */
export function matchWarnings(p: Project, steps: { ops: Op[] }[], apply: (p: Project, ops: Op[]) => { project: Project }): string[] {
  if (!steps.some((s) => s.ops.some((o) => o.op === 'matchLayer'))) return [];
  const out: string[] = [];
  let q = p;
  steps.forEach((s, i) => {
    for (const o of s.ops) {
      if (o.op === 'matchLayer') {
        const plan = planMatch(q, o);
        if ('warnings' in plan) out.push(...plan.warnings.map((w) => `Etapa ${i + 1}: ${w}`));
      }
      q = apply(q, [o]).project;
    }
  });
  return out;
}
