// Camadas planas que andam com outra coisa: presas num pedaço do vídeo (Prender no vídeo, `pin`) ou dentro de um grupo
// (`parentId` de um grupo). O movimento de fora nunca vira keyframe: a posição da camada continua sendo só dela, e a
// conta junta os dois na hora de desenhar. Assim dá para acertar o lugar da letra sem mexer no rastreio, e o contrário.
//
// Tudo o que elas recebem é andar, girar e mudar de tamanho por igual. Por isso o resultado é a mesma camada com outro
// lugar, giro e tamanho: `settle` devolve o projeto do instante já assim, e quem desenha (prévia, exportação, máscara,
// recorte, clique na tela) não precisa saber de nada.

import { type GroupFade, type GroupWrap, wrapsGroup } from './groupFade';
import { waveCutsNow } from './waves';
import { type SceneSolve, frameIndex, glueVideo, videoPlace } from './glue';
import { type AnimProp, type Clip, type Layer3DFields, type Project, type ShapeClip, type VideoClip, findClip, growSide, in3D, is3D } from './model';
import { copyId, repeatCopies } from './layerExtras';
import { isKeyboard, resolveKeyboard } from './keyboard';
import { followIndex, follows, resolveFollow } from './follow';
import { isLinked, resolveLink } from './link';
import { isMaskKind } from './mask';
import { hasLookMotion, lookClip } from './look';
import { evalClipProp } from './properties';
import type { ShownTime } from './scene3d';
import { toSource, toTimeline } from './speed';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Presa num pedaço do vídeo (o caminho dele, quadro a quadro, vem do seguidor de src/core/surface.ts). */
export interface ClipPin {
  solve: SceneSolve;
  videoId: string;
  /** O quadro em que a camada foi presa (s, no arquivo): nele ela fica exatamente onde a posição dela diz. */
  ref: number;
  /** O ponto preso, no quadro marcado do caminho (larguras do vídeo, a partir do meio dele). */
  at: [number, number];
  /** Como o vídeo estava na tela ali: largura (px), meio (px, a partir do meio do quadro) e giro (graus). */
  home: { w: number; x: number; y: number; turn: number };
  /** 0 a 100: quanto a camada cresce e gira junto. */
  size: number;
  turn: number;
  /** 0 a 100: 0 = colada; mais = mais macia (tira o tremido e deixa escorregar um pouco). */
  smooth: number;
  /** Só anda com o vídeo entre estes instantes (s, no arquivo): antes e depois fica parada onde estiver. */
  from?: number;
  to?: number;
  /** Correções à mão: em cada instante (s, no arquivo), quanto sair do caminho (larguras do vídeo). */
  fix?: { src: number; dx: number; dy: number }[];
}

/** Andar, girar (rad) e mudar de tamanho por igual, em px do projeto a partir do meio do quadro. */
export interface Sim {
  k: number;
  a: number;
  x: number;
  y: number;
}
const STILL: Sim = { k: 1, a: 0, x: 0, y: 0 };
/** A camada na tela já com o que ela recebe de fora: primeiro `b`, depois `a`. */
export function join(a: Sim, b: Sim): Sim {
  const [x, y] = applySim(a, b.x, b.y);
  return { k: a.k * b.k, a: a.a + b.a, x, y };
}
export function applySim(s: Sim, x: number, y: number): [number, number] {
  const c = Math.cos(s.a) * s.k;
  const n = Math.sin(s.a) * s.k;
  return [c * x - n * y + s.x, n * x + c * y + s.y];
}
/** O que leva o ponto (x0, y0) para (x1, y1), girando e crescendo em volta dele. */
const about = (x0: number, y0: number, x1: number, y1: number, k: number, a: number): Sim => {
  const [x, y] = applySim({ k, a, x: 0, y: 0 }, x0, y0);
  return { k, a, x: x1 - x, y: y1 - y };
};

// ---------- o caminho do pedaço ----------

interface Path {
  t: number[];
  /** Lugar do ponto preso (larguras do vídeo), tamanho (logaritmo) e giro (rad), por quadro. */
  v: Float64Array[];
}
const paths = new WeakMap<SceneSolve, Map<string, Path>>();

/** Regressão reta com peso gaussiano em volta de cada quadro: tira o tremido sem atrasar nem encolher o movimento. */
export function smoothSeries(t: readonly number[], v: Float64Array, sigma: number): Float64Array {
  if (!(sigma > 0)) return v;
  const out = new Float64Array(v.length);
  let lo = 0;
  for (let i = 0; i < t.length; i++) {
    while (t[i] - t[lo] > 3 * sigma) lo++;
    let [s, sx, sy, sxx, sxy] = [0, 0, 0, 0, 0];
    for (let j = lo; j < t.length && t[j] - t[i] <= 3 * sigma; j++) {
      const x = t[j] - t[i];
      const w = Math.exp((-x * x) / (2 * sigma * sigma));
      s += w;
      sx += w * x;
      sy += w * v[j];
      sxx += w * x * x;
      sxy += w * x * v[j];
    }
    const det = s * sxx - sx * sx;
    out[i] = det > 1e-12 * s * s ? (sxx * sy - sx * sxy) / det : v[i];
  }
  return out;
}

/** Suavidade 0 a 100 em segundos: 30 dá a janela de 0,12 s que ficou boa nas letras presas no personagem. */
export const pinSigma = (smooth: number): number => (clamp(smooth, 0, 100) / 100) * 0.4;

function pathOf(s: SceneSolve, at: readonly [number, number], smooth: number): Path {
  const key = `${at[0]}|${at[1]}|${smooth}`;
  let m = paths.get(s);
  if (!m) paths.set(s, (m = new Map()));
  let p = m.get(key);
  if (!p) {
    const v = Array.from({ length: 4 }, () => new Float64Array(s.t.length));
    s.m.forEach((q, i) => {
      const [x, y] = at;
      const w = q[8] * x + q[9] * y + q[11];
      const X = (q[0] * x + q[1] * y + q[3]) / w;
      const Y = (q[4] * x + q[5] * y + q[7]) / w;
      // Como o pedaço cresceu e girou em volta do ponto (na perspectiva, a média dos lados).
      const [a, b, c, d] = [(q[0] - X * q[8]) / w, (q[1] - X * q[9]) / w, (q[4] - Y * q[8]) / w, (q[5] - Y * q[9]) / w];
      v[0][i] = X;
      v[1][i] = Y;
      v[2][i] = Math.log(Math.max(1e-6, Math.sqrt(Math.abs(a * d - b * c))));
      const turn = Math.atan2(c - b, a + d);
      // Sem pulo de uma volta inteira entre dois quadros.
      v[3][i] = i ? turn + 2 * Math.PI * Math.round((v[3][i - 1] - turn) / (2 * Math.PI)) : turn;
    });
    const sigma = pinSigma(smooth);
    p = { t: s.t, v: v.map((q) => smoothSeries(s.t, q, sigma)) };
    if (m.size > 8) m.clear();
    m.set(key, p);
  }
  return p;
}

/** O caminho no quadro que está na tela em `src`. Onde faltam quadros (algo passou na frente), o meio-termo. */
function pathAt(s: SceneSolve, p: Path, src: number): [number, number, number, number] {
  const i = frameIndex(s, src);
  const j = Math.min(p.t.length - 1, i + 1);
  const gap = p.t[j] - p.t[i];
  const u = gap > 0.051 ? clamp((src - p.t[i]) / gap, 0, 1) : 0;
  return p.v.map((v) => v[i] + (v[j] - v[i]) * u) as [number, number, number, number];
}

function fixAt(pin: ClipPin, src: number): [number, number] {
  const f = pin.fix;
  if (!f?.length) return [0, 0];
  let i = 0;
  while (i < f.length - 1 && f[i + 1].src <= src) i++;
  const a = f[i];
  const b = f[Math.min(f.length - 1, i + 1)];
  const u = b.src > a.src ? clamp((src - a.src) / (b.src - a.src), 0, 1) : 0;
  return [a.dx + (b.dx - a.dx) * u, a.dy + (b.dy - a.dy) * u];
}

const attachedTo = (c: Clip) => !!(c as Layer3DFields).pin || !!(c as Layer3DFields).parentId;
/** Contas uma dentro da outra (camada presa num vídeo que está num grupo que está preso...): um círculo para aqui. */
let deep = 0;

/** O que uma camada presa recebe do vídeo no instante `t` (null: o vídeo não está no projeto). */
export function pinSim(p: Project, pin: ClipPin, t: number, shown?: ShownTime): Sim | null {
  deep++;
  try {
    return pinSimAt(p, pin, t, shown);
  } finally {
    deep--;
  }
}

function pinSimAt(p: Project, pin: ClipPin, t: number, shown?: ShownTime): Sim | null {
  let v = glueVideo(p, pin, t);
  if (!v) return null;
  let src = shown?.(v) ?? toSource(v, clamp(t, v.start, v.start + v.duration));
  const held = clamp(src, pin.from ?? -Infinity, pin.to ?? Infinity);
  let when = clamp(t, v.start, v.start + v.duration);
  if (held !== src) {
    // Parada: vale o instante em que ela começa (ou deixa) de andar com o vídeo.
    src = held;
    const other = p.clips.find((c) => c.kind === 'video' && c.mediaId === v!.mediaId && !in3D(c) && held >= c.in - 1e-3 && toTimeline(c, held) <= c.start + c.duration + 1e-3);
    if (other?.kind === 'video') v = other;
    when = clamp(toTimeline(v, held), v.start, v.start + v.duration);
  }
  // O vídeo também pode estar num grupo.
  const q = videoPlace(p, attachedTo(v) && deep < 4 ? settleClip(p, v, when, shown) : v, when);
  if (!q) return null;
  const path = pathOf(pin.solve, pin.at, pin.smooth);
  const now = pathAt(pin.solve, path, src);
  const ref = pathAt(pin.solve, path, pin.ref);
  const [fx, fy] = fixAt(pin, src);
  const [rx, ry] = fixAt(pin, pin.ref);
  const h = (pin.home.turn * Math.PI) / 180;
  const put = (x: number, y: number, w: number, c: number, n: number, ox: number, oy: number): [number, number] => [ox + (c * x - n * y) * w, oy + (n * x + c * y) * w];
  const from = put(ref[0] + rx, ref[1] + ry, pin.home.w, Math.cos(h), Math.sin(h), pin.home.x, pin.home.y);
  const to = put(now[0] + fx, now[1] + fy, q.w, q.cos, q.sin, q.x, q.y);
  const k = ((q.w / pin.home.w) * Math.exp(now[2] - ref[2])) ** (pin.size / 100);
  let a = Math.atan2(q.sin, q.cos) - h;
  a -= 2 * Math.PI * Math.round(a / (2 * Math.PI));
  return about(from[0], from[1], to[0], to[1], k, ((a + now[3] - ref[3]) * pin.turn) / 100);
}

// ---------- grupo ----------

/** O grupo em que a camada está (undefined: solta). */
export function groupOf(p: Project, c: Clip): ShapeClip | undefined {
  const id = (c as Layer3DFields).parentId;
  if (!id) return undefined;
  const g = findClip(p, id);
  return g?.kind === 'shape' && g.group ? g : undefined;
}
export const isGroup = (c: Clip): boolean => c.kind === 'shape' && !!c.group;

/** As camadas de dentro de um grupo (as dos grupos de dentro também). */
export function groupMembers(p: Project, id: string): Clip[] {
  const out: Clip[] = [];
  const seen = new Set([id]);
  for (let more = true; more; ) {
    more = false;
    for (const c of p.clips) {
      const par = (c as Layer3DFields).parentId;
      if (!par || seen.has(c.id) || !seen.has(par) || !groupOf(p, c)) continue;
      seen.add(c.id);
      out.push(c);
      more = true;
    }
  }
  return out;
}

/** Os ids com as camadas de dentro dos grupos que estão entre eles. */
export function withMembers(p: Project, ids: readonly string[]): string[] {
  const out = new Set(ids);
  for (const id of ids) {
    const c = findClip(p, id);
    if (c && isGroup(c)) for (const m of groupMembers(p, id)) out.add(m.id);
  }
  return [...out];
}

/** O último lugar calculado de cada grupo: num quadro, todas as camadas de dentro pedem o mesmo. */
const groupSims = new WeakMap<ShapeClip, { t: number; sim: Sim }>();
function groupSim(p: Project, g: ShapeClip, t: number): Sim {
  const had = groupSims.get(g);
  if (had && had.t === t) return had.sim;
  const { x, y } = g.group!;
  const sim = about(x, y, x + evalClipProp(g, 'x', t), y + evalClipProp(g, 'y', t), Math.max(1e-6, evalClipProp(g, 'scale', t)), (evalClipProp(g, 'rotZ', t) * Math.PI) / 180);
  groupSims.set(g, { t, sim });
  return sim;
}

/**
 * Onde o plano de um grupo plano (o quadro inteiro, onde vale a máscara dele) aparece na tela no instante `t`: o
 * lugar, o tamanho e o giro do grupo e dos grupos de fora, em volta do meio do quadro. null: o grupo (ou um de fora)
 * está no espaço 3D, e o plano dele é o da matriz 3D.
 */
export function groupPlaneSim(p: Project, g: ShapeClip, t: number, shown?: ShownTime): Sim | null {
  let at = STILL;
  const seen = new Set<string>();
  for (let h: ShapeClip | undefined = g; h && !seen.has(h.id); h = groupOf(p, h)) {
    if (is3D(h as Clip)) return null;
    seen.add(h.id);
    seen.add(h.id);
    at = join(groupSim(p, h, t), at);
    const held = h.pin && pinSim(p, h.pin, t, shown);
    if (held) at = join(held, at);
  }
  return at;
}

/**
 * Tudo o que a camada recebe de fora (o vídeo em que está presa e os grupos) e a opacidade dos grupos. null: nada.
 * `only`: só até este (o id da própria camada: só o vídeo; o de um grupo: até ele).
 */
export function outerOf(p: Project, c: Clip, t: number, shown?: ShownTime, drag?: Drag, only?: string, copy?: CopyAt): { sim: Sim; opacity: number; fades: GroupFade[]; blur?: number } | null {
  let sim: Sim | null = null;
  let opacity = 1;
  const fades: GroupFade[] = [];
  /** O desfoque de movimento do grupo mais de dentro que tem: vale para a camada que não tem o dela. */
  let blur: number | undefined;
  if (copy) sim = copy.join(c.id, STILL);
  const pin = (c as Layer3DFields).pin;
  const held = pin && pinSim(p, pin, t, shown);
  if (held) sim = sim ? join(held, sim) : held;
  const seen = new Set([c.id]);
  let inner = c;
  /**
   * A camada 3D já passou por um grupo 3D: daí para fora, o lugar, o tamanho e o giro dos grupos comuns chegam a ela
   * pelo grupo 3D (que os recebe e é o pai dela na worldMatrix). Somar aqui também valia duas vezes: a camada saía com
   * metade do tamanho num grupo de fora em 50%, e andava o dobro.
   */
  let carried = false;
  for (let g = only === c.id ? undefined : groupOf(p, c); g && !seen.has(g.id); g = g.id === only ? undefined : groupOf(p, g)) {
    seen.add(g.id);
    const own = copy ? copy.time(g.id) : t;
    // Num grupo 3D, o lugar dele entra pela corrente do espaço 3D (worldMatrix); daqui vai só a opacidade.
    const space = is3D(inner) && is3D(g);
    sim = space || carried ? (sim ?? STILL) : join(groupSim(p, g, own), sim ?? STILL);
    inner = g;
    const fade = clamp(evalClipProp(g, 'opacity', own), 0, 1) * (copy?.fade(g.id) ?? 1);
    opacity *= fade;
    // O grupo como uma peça só: o plano dele começa parado e recebe tudo o que o grupo (e os de fora) recebem.
    const wrap: GroupWrap | undefined = wrapsGroup(g) || waveCutsNow(p, (g as Clip).id, own) ? { g: lookClip(g, own), t: own, ...(space ? { space: true } : { sim: STILL }) } : undefined;
    if (fade < 1 || wrap) fades.push({ id: copy?.key(g.id) ?? g.id, opacity: fade, ...(wrap ? { wrap } : {}) });
    if (blur === undefined && g.motionBlur) blur = g.motionBlur;
    const steps: Sim[] = space ? [] : [groupSim(p, g, own)];
    const held = g.pin && pinSim(p, g.pin, t, shown);
    if (held) {
      if (!carried) sim = join(held, sim);
      steps.push(held);
    }
    // Arrastando o grupo na prévia: as camadas dele andam na hora.
    if (drag && drag.clipId === g.id && !space) {
      if (!carried) sim = { ...sim, x: sim.x + drag.dx, y: sim.y + drag.dy };
      steps.push({ k: 1, a: 0, x: drag.dx, y: drag.dy });
    }
    if (copy) sim = copy.join(g.id, sim);
    for (const f of fades) {
      if (!f.wrap?.sim) continue;
      let at = f.wrap.sim;
      for (const s of steps) at = join(s, at);
      f.wrap.sim = copy ? copy.join(g.id, at) : at;
    }
    if (space) carried = true;
  }
  return sim ? { sim, opacity, fades, ...(blur ? { blur } : {}) } : null;
}

/**
 * Uma cópia: junta o lugar dela (na camada ou no grupo `id`) ao que ela já recebe, o instante em que cada um está, quanto
 * a cópia do grupo some e o nome dela (as camadas da mesma cópia do grupo somem juntas).
 */
interface CopyAt {
  fade: (id: string) => number;
  key: (id: string) => string;
  join: (id: string, sim: Sim) => Sim;
  time: (id: string) => number;
}

type Drag = { clipId: string; dx: number; dy: number } | null;

const still = (value: number): AnimProp => ({ value, keyframes: [] });

/** A camada no instante `t` já com o que ela recebe de fora (a mesma, se não recebe nada). */
export function settleClip<C extends Clip>(p: Project, own: C, t: number, shown?: ShownTime, drag?: Drag, only?: string, copy?: CopyAt): C {
  const o = outerOf(p, own, t, shown, drag, only, copy);
  // A cópia que começa depois: a camada no passado dela, e o que está em volta, agora.
  if (copy) t = copy.time(own.id);
  const c = lookClip(own, t);
  if (!o) return c;
  const [x, y] = applySim(o.sim, evalClipProp(c, 'x', t), evalClipProp(c, 'y', t));
  return {
    ...c,
    props: {
      ...c.props,
      x: still(x),
      y: still(y),
      scale: still(evalClipProp(c, 'scale', t) * o.sim.k),
      rotZ: still(evalClipProp(c, 'rotZ', t) + (o.sim.a * 180) / Math.PI),
      // O texto que cresce para um lado (âncora) precisa saber para onde o lado dele virou.
      ...(c.kind === 'title' && growSide(c) ? { outerSize: still(o.sim.k), outerTurn: still(o.sim.a) } : {}),
      // Com grupo que se desenha como uma peça só, a opacidade já sai parada no valor da hora (quem junta as camadas conta com isso).
      ...(o.opacity < 1 || o.fades.length ? { opacity: still(evalClipProp(c, 'opacity', t) * o.opacity) } : {}),
    },
    ...(o.fades.length ? { fades: o.fades } : {}),
    ...(o.blur && isMaskKind(c.kind) && !isGroup(c) && !(c as Layer3DFields).motionBlur ? { motionBlur: o.blur } : {}),
  };
}

const roots = new WeakMap<Project, Project>();
/** O projeto de verdade de um projeto do instante (para guardar contas que valem para o vídeo todo). */
export const rootProject = (p: Project): Project => roots.get(p) ?? p;

/** O projeto tem camada presa ou grupo? (Sem guardar: durante uma edição os clipes mudam no lugar.) */
export const hasAttached = (p: Project): boolean => p.clips.some((c) => !!(c as Layer3DFields).pin || isGroup(c));
/** Alguma coisa muda a camada antes de desenhar: presa, em grupo, com o visual animado, com cópias ou ligada a outra. */
const needsSettle = (p: Project): boolean => p.clips.some((c) => !!(c as Layer3DFields).pin || isGroup(c) || !!(c as Layer3DFields).repeat || isLinked(c) || isKeyboard(c)) || hasLookMotion(p);

/** Quem repete a camada, de dentro para fora: ela mesma e os grupos em que está. */
function repeaters(p: Project, c: Clip): { id: string; sim: (i: number, t: number) => Sim; n: number; delay: number; fade: (i: number) => number }[] {
  const out: ReturnType<typeof repeaters> = [];
  const seen = new Set<string>();
  for (let x: Clip | undefined = c; x && !seen.has(x.id); x = groupOf(p, x)) {
    seen.add(x.id);
    const r = (x as Layer3DFields).repeat;
    if (!r) continue;
    const list = repeatCopies(r);
    const at = x;
    out.push({
      id: x.id,
      n: list.length,
      delay: r.delay,
      fade: (i) => list[i].opacity,
      // Em volta do meio da camada (ou do grupo), no tamanho e no giro dela: a fila cresce e gira junto.
      sim: (i, t) => {
        const q = list[i];
        const g = at.kind === 'shape' ? at.group : undefined;
        // Num grupo 3D as cópias ficam no espaço dele, que o próprio grupo leva junto.
        if (g && is3D(at) && is3D(c)) return about(g.x, g.y, g.x + q.x, g.y + q.y, q.scale, (q.turn * Math.PI) / 180);
        const [x0, y0] = [(g?.x ?? 0) + evalClipProp(at, 'x', t), (g?.y ?? 0) + evalClipProp(at, 'y', t)];
        const k = evalClipProp(at, 'scale', t);
        const [dx, dy] = applySim({ k, a: (evalClipProp(at, 'rotZ', t) * Math.PI) / 180, x: 0, y: 0 }, q.x, q.y);
        return about(x0, y0, x0 + dx, y0 + dy, q.scale, (q.turn * Math.PI) / 180);
      },
    });
  }
  return out;
}

/** As cópias da camada (a primeira é ela). Cada uma é a camada andada, girada e mais tarde: quem desenha não sabe delas. */
function copiesOf(p: Project, c: Clip, t: number, shown?: ShownTime, drag?: Drag): Clip[] {
  const reps = repeaters(p, c);
  if (!reps.length) return [settleClip(p, c, t, shown, drag)];
  // De dentro para fora: a camada, o grupo dela, o de fora...
  const chain = [c.id];
  for (let g = groupOf(p, c); g && !chain.includes(g.id); g = groupOf(p, g)) chain.push(g.id);
  const out: Clip[] = [];
  const pick = (level: number, at: number[]): void => {
    if (level < reps.length) {
      for (let i = 0; i < reps[level].n; i++) pick(level + 1, [...at, i]);
      return;
    }
    if (out.length >= COPIES_MAX) return;
    if (!at.some((i) => i > 0)) return void out.push(settleClip(p, c, t, shown, drag));
    // A cópia que começa depois vive no passado: o mesmo desenho de tantos segundos atrás. O atraso das cópias de um
    // grupo vale para ele e para o que está dentro; o que está em volta (o grupo de fora, o vídeo) anda agora.
    const lateFrom = (id: string) => at.reduce((n, i, j) => (chain.indexOf(reps[j].id) >= chain.indexOf(id) ? n + i * reps[j].delay : n), 0);
    const late = lateFrom(c.id);
    if (late && t - late < c.start) return;
    let q: Clip = settleClip(p, c, t, shown, drag, undefined, {
      time: (id) => t - lateFrom(id),
      fade: (id) => reps.reduce((n, r, j) => (r.id === id ? n * r.fade(at[j]) : n), 1),
      key: (id) => at.reduce((n, i, j) => (chain.indexOf(reps[j].id) >= chain.indexOf(id) ? `${n}~${i}` : n), id),
      join: (id, sim) => {
        const j = reps.findIndex((r) => r.id === id);
        return j < 0 || !at[j] ? sim : join(reps[j].sim(at[j], t - lateFrom(id)), sim);
      },
    });
    const fade = reps[0].id === c.id ? reps[0].fade(at[0]) : 1;
    // Os keyframes que sobraram na camada (e o efeito de entrada) contam o tempo a partir do começo dela.
    q = { ...q, id: at.reduce((id, i) => copyId(id, i), c.id), start: c.start + late, duration: Math.max(0.001, c.duration - late) };
    if (fade < 1) q.props = { ...q.props, opacity: still(evalClipProp(q, 'opacity', t) * fade) };
    // Arrastando a camada na prévia, as cópias vão junto (a primeira, quem desenha já leva).
    if (drag && drag.clipId === c.id) q.props = { ...q.props, x: still(evalClipProp(q, 'x', t) + drag.dx), y: still(evalClipProp(q, 'y', t) + drag.dy) };
    out.push(q);
  };
  pick(0, []);
  return out;
}
const COPIES_MAX = 600;

/** O projeto no instante `t` com cada camada já no lugar, no visual e nas cópias da hora. Sem nada disso, o próprio projeto. */
export function settle(p: Project, t: number, shown?: ShownTime, drag?: Drag): Project {
  if (roots.has(p) || !needsSettle(p)) return p;
  // O pano que dobra com o braço: antes de tudo, no espaço do personagem parado.
  const ix = p.clips.some(follows) ? followIndex(p) : null;
  const q: Project = {
    ...p,
    clips: p.clips.flatMap((c) => {
      if (t < c.start - 0.5 || t > c.start + c.duration + 0.5) return [c];
      return copiesOf(p, ix && follows(c) ? resolveFollow(ix, c, t) : c, t, shown, drag);
    }),
  };
  roots.set(q, p);
  // O teclado de celular: a tecla da hora, pelo texto digitado.
  if (q.clips.some(isKeyboard)) q.clips = q.clips.map((c) => (isKeyboard(c) && t >= c.start - 0.5 && t <= c.start + c.duration + 0.5 ? resolveKeyboard(q, c, t) : c));
  // Por fim as linhas ligadas: as camadas em que elas se prendem já estão no lugar.
  if (q.clips.some(isLinked)) q.clips = q.clips.map((c) => (isLinked(c) && t >= c.start - 0.5 && t <= c.start + c.duration + 0.5 ? resolveLink(q, c, t, drag) : c));
  return q;
}

/** O projeto e a camada como estão na tela no instante `t`. */
export function settled<C extends Clip>(p: Project, c: C, t: number, shown?: ShownTime): { p: Project; c: C } {
  const q = settle(p, t, shown);
  return q === p ? { p, c } : { p: q, c: (findClip(q, c.id) as C | undefined) ?? c };
}

/** Um arraste na tela (px do projeto), no espaço da posição da própria camada. */
export function dragToOwn(p: Project, c: Clip, t: number, dx: number, dy: number): { x: number; y: number } {
  const o = outerOf(p, c, t);
  if (!o) return { x: dx, y: dy };
  const s = o.sim;
  const [x, y] = applySim({ k: 1 / s.k, a: -s.a, x: 0, y: 0 }, dx, dy);
  return { x, y };
}

/** Resumo do que muda a imagem (para saber se um trecho já renderizado ainda vale). */
export const pinKey = (g: ClipPin): unknown[] => [g.solve.id, g.solve.t.length, g.videoId, g.ref, g.at, g.home, g.size, g.turn, g.smooth, g.from ?? null, g.to ?? null, g.fix ?? null];

// ---------- arquivo do projeto ----------

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Arruma o `pin` lido do projeto (null: estragado). */
export function normalizePin(v: unknown): ClipPin | null {
  const o = v as ClipPin | null | undefined;
  const s = o?.solve;
  if (!o || typeof o !== 'object' || !s || typeof s !== 'object' || typeof o.videoId !== 'string' || typeof s.mediaId !== 'string') return null;
  if (!Array.isArray(s.t) || s.t.length < 1 || !Array.isArray(s.m) || s.m.length !== s.t.length || !s.t.every(num) || !s.m.every((m) => Array.isArray(m) && m.length === 12 && m.every(num))) return null;
  if (!num(o.ref) || !Array.isArray(o.at) || !num(o.at[0]) || !num(o.at[1]) || !o.home || ![o.home.w, o.home.x, o.home.y, o.home.turn].every(num) || !(o.home.w > 0)) return null;
  const pct = (x: unknown, d: number) => (num(x) ? clamp(x, 0, 100) : d);
  const fix = Array.isArray(o.fix) ? o.fix.filter((f) => f && num(f.src) && num(f.dx) && num(f.dy)).sort((a, b) => a.src - b.src) : [];
  return {
    solve: s,
    videoId: o.videoId,
    ref: o.ref,
    at: [o.at[0], o.at[1]],
    home: { w: o.home.w, x: o.home.x, y: o.home.y, turn: o.home.turn },
    size: pct(o.size, 100),
    turn: pct(o.turn, 0),
    smooth: pct(o.smooth, 20),
    ...(num(o.from) ? { from: o.from } : {}),
    ...(num(o.to) ? { to: o.to } : {}),
    ...(fix.length ? { fix } : {}),
  };
}
