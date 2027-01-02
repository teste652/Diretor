// O pano acompanha o braço: uma forma de dentro de um personagem dobra junto com uma junta dele (shape.follow). Perto do
// ponto em que as duas se tocam, ela anda e gira com a junta; dali para longe, cada vez menos, até ficar parada. Nada
// vira ponto de animação: a conta é feita na hora de desenhar (`settle`, src/core/attach.ts), a partir do giro da junta.
// Por isso vale em qualquer pose: a do movimento pronto, a da IA e a que a pessoa arrasta na prévia.

import { type FollowSpec, figureInfo, figureOf } from './figureInfo';
import type { AnimProp, Clip, Project, ShapeClip, ShapeSpec } from './model';
import { evalClipProp } from './properties';
import { polysD, shapePolys } from './shapePath';
import { type P2, type Poly, polyBox } from './svgPath';

export const follows = (c: Clip): c is ShapeClip => c.kind === 'shape' && !!c.shape.follow?.length && !c.group;

const parentOf = (c: Clip): string | undefined => (c as { parentId?: string }).parentId;

/** As camadas por id e as juntas de cada personagem por papel, montadas uma vez por instante. */
export interface FollowIndex {
  byId: Map<string, Clip>;
  joint: (c: Clip, role: string) => ShapeClip | undefined;
}
export function followIndex(p: Project): FollowIndex {
  const byId = new Map(p.clips.map((c) => [c.id, c]));
  const rootOf = (c: Clip): string | undefined => {
    for (let x: Clip | undefined = c, n = 0; x && n < 50; n++) {
      if (figureInfo(x)) return x.id;
      const up = parentOf(x);
      x = up ? byId.get(up) : undefined;
    }
    return undefined;
  };
  let roles: Map<string, ShapeClip> | null = null;
  return {
    byId,
    joint: (c, role) => {
      if (!roles) {
        roles = new Map();
        for (const q of p.clips) {
          const j = q.kind === 'shape' ? q.group?.joint : undefined;
          const key = j && `${rootOf(q)}|${j.role}`;
          if (key && !roles.has(key)) roles.set(key, q as ShapeClip);
        }
      }
      const root = rootOf(c);
      return root ? roles.get(`${root}|${role}`) : undefined;
    },
  };
}

/** As juntas entre a que puxa e a forma, de dentro para fora: quem já leva a forma junto não conta de novo. */
function chainOf(ix: FollowIndex, c: Clip, role: string): ShapeClip[] {
  const over = new Set<string>();
  for (let id = parentOf(c), n = 0; id && n < 50; n++) {
    over.add(id);
    const g = ix.byId.get(id);
    id = g && parentOf(g);
  }
  const out: ShapeClip[] = [];
  for (let g: Clip | undefined = ix.joint(c, role), n = 0; g && !over.has(g.id) && n < 50; n++) {
    if (g.kind === 'shape' && g.group) out.push(g);
    const up = parentOf(g);
    g = up ? ix.byId.get(up) : undefined;
  }
  return out;
}

/** Onde a forma e a junta se tocam e até onde a dobra chega. Sem nada escrito: o meio da parte, e três quartos dela. */
export function touchOf(f: FollowSpec, joint: ShapeClip): { at: P2; reach: number } {
  const { x, y, joint: j } = joint.group!;
  const [dx, dy] = j!.tip;
  return { at: f.at ?? [Math.round(x + dx * 0.45), Math.round(y + dy * 0.45)], reach: f.reach ?? Math.max(1, Math.round(Math.hypot(dx, dy) * 0.75)) };
}

/** Os pedaços do personagem que dobram do mesmo jeito que `c` (os planos de cor do mesmo pano), com ele. */
export function bentAlike(p: Project, root: Clip, c: ShapeClip): ShapeClip[] {
  const key = JSON.stringify(c.shape.follow ?? null);
  return follows(c) ? p.clips.filter((q): q is ShapeClip => follows(q) && JSON.stringify(q.shape.follow) === key && figureOf(p, q)?.id === root.id) : [c];
}

/** Até um terço do alcance a forma vai inteira com a junta; daí some devagar até o fim dele. */
const CORE = 0.33;
function pull(f: { at: P2; reach: number; amount?: number }, x: number, y: number): number {
  const d = Math.hypot(x - f.at[0], y - f.at[1]) / Math.max(1, f.reach);
  const u = Math.min(1, Math.max(0, (1 - d) / (1 - CORE)));
  return u * u * (3 - 2 * u) * (f.amount ?? 1);
}

const still = (value: number): AnimProp => ({ value, keyframes: [] });
/** O maior pedaço reto (px) na parte que dobra: acima disso ele é dividido, para a borda curvar por igual. */
const STEP = 14;

/** As linhas da forma parada: o desenho de origem não muda de um quadro para o outro. */
const outlines = new WeakMap<ShapeSpec, Poly[]>();
function outlineOf(s: ShapeSpec): Poly[] {
  let l = outlines.get(s);
  if (!l) outlines.set(s, (l = shapePolys(s)));
  return l;
}

/** A forma no instante `t`, dobrada pelas juntas que ela acompanha (a mesma, se nenhuma saiu do lugar). */
export function resolveFollow(ix: FollowIndex, c: ShapeClip, t: number): ShapeClip {
  if (c.anchor) return c;
  const moves = (c.shape.follow ?? []).flatMap((f) => {
    const steps = chainOf(ix, c, f.role).map((g) => ({
      x: g.group!.x,
      y: g.group!.y,
      dx: evalClipProp(g, 'x', t),
      dy: evalClipProp(g, 'y', t),
      a: (evalClipProp(g, 'rotZ', t) * Math.PI) / 180,
      k: Math.max(1e-3, evalClipProp(g, 'scale', t)),
    }));
    return steps.some((s) => s.dx || s.dy || s.a || s.k !== 1) ? [{ f: { ...f, ...touchOf(f, ix.joint(c, f.role)!) }, steps }] : [];
  });
  if (!moves.length) return c;
  const size = evalClipProp(c, 'scale', t);
  if (!(size > 0)) return c;
  const [x0, y0, turn] = [evalClipProp(c, 'x', t), evalClipProp(c, 'y', t), (evalClipProp(c, 'rotZ', t) * Math.PI) / 180];
  const [cos, sin] = [Math.cos(turn) * size, Math.sin(turn) * size];
  const mirror = c as { flipX?: boolean; flipY?: boolean };
  const [sx, sy] = [mirror.flipX ? -1 : 1, mirror.flipY ? -1 : 1];
  // Do espaço da forma para o do personagem parado, onde estão as juntas, e a volta.
  const out = ([x, y]: P2): P2 => [x0 + x * sx * cos - y * sy * sin, y0 + x * sx * sin + y * sy * cos];
  const back = ([x, y]: P2): P2 => {
    const [dx, dy] = [(x - x0) / (size * size), (y - y0) / (size * size)];
    return [(dx * cos + dy * sin) * sx, (-dx * sin + dy * cos) * sy];
  };
  const weigh = (q: P2): number[] => moves.map(({ f }) => pull(f, q[0], q[1]));
  let moved = false;
  const bend = (own: P2): P2 => {
    const q = out(own);
    const w = weigh(q);
    if (!w.some((v) => v)) return own;
    let [x, y] = [0, 0];
    // Duas juntas puxando o mesmo ponto: cada uma soma o que ela o faria andar.
    moves.forEach(({ steps }, i) => {
      if (!w[i]) return;
      let [px, py] = q;
      for (const s of steps) {
        const [a, k] = [s.a * w[i], s.k ** w[i]];
        const [ux, uy] = [px - s.x, py - s.y];
        px = s.x + s.dx * w[i] + (ux * Math.cos(a) - uy * Math.sin(a)) * k;
        py = s.y + s.dy * w[i] + (ux * Math.sin(a) + uy * Math.cos(a)) * k;
      }
      x += px - q[0];
      y += py - q[1];
    });
    moved = true;
    return back([q[0] + x, q[1] + y]);
  };
  const polys = outlineOf(c.shape).map((l) => {
    const pts: P2[] = [];
    l.pts.forEach((b, i) => {
      const a = l.pts[i - 1];
      const n = a ? Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) * size) / STEP) : 1;
      for (let j = 1; j < n && n < 500; j++) pts.push(bend([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n]));
      pts.push(bend(b));
    });
    return { closed: l.closed, pts };
  });
  if (!moved) return c;
  const [bx, by, bw, bh] = polyBox(polys);
  const [mx, my] = out([bx + bw / 2, by + bh / 2]);
  const { points: _p, smooth: _s, bend: _b, sCurve: _c, follow: _f, ...rest } = c.shape;
  const shape: ShapeSpec = { ...rest, type: 'path', d: polysD(polys, 0, 0, 1), width: Math.max(1, bw), height: Math.max(1, bh) };
  return { ...c, shape, props: { ...c.props, x: still(mx), y: still(my) } };
}

/** O que identifica a dobra para um trecho já preparado: cada junta que puxa, com o giro dela ao longo do tempo. */
export function followKey(ix: FollowIndex, c: ShapeClip, a: number, props: (c: Clip) => unknown): unknown[] {
  return (c.shape.follow ?? []).map((f) => chainOf(ix, c, f.role).map((g) => [g.group!.x, g.group!.y, Math.round((g.start - a) * 1e6) / 1e6, props(g)]));
}
