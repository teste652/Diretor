// Conferência das cenas com personagens de papel: o que o olho pega numa cena pronta (um rosto tapado, a mão em cima de
// outra pessoa, a cabeça fora do quadro, duas figuras mexendo iguais), achado pela conta das juntas e dos recortes nos
// instantes em que cada gesto está no ponto mais alto e no mais baixo. Vai como aviso para a IA que montou a cena.

import { applySim, groupPlaneSim } from './attach';
import { figureInfo, jointsOf } from './figureInfo';
import { runsOf } from './figureMoves';
import type { Clip, Project, ShapeClip } from './model';
import { evalClipProp } from './properties';
import { flattenPath, inPolygon, polyBox } from './svgPath';
import { round } from './time';
import { comparePlaces, drawPlaces } from './transitions';

type P2 = [number, number];
type Body = { root: ShapeClip; joints: ShapeClip[]; planes: ShapeClip[]; homes: Map<string, ShapeClip>; place: number };
const SPEAKS = new Set(['falar', 'acenar']);
const MAX = 8;

function bodiesOf(p: Project): Body[] {
  // Na ordem de desenho (os níveis e o lugar dentro da cena contam).
  const places = drawPlaces(p);
  const rank = new Map(places ? [...places.keys()].sort((a, b) => comparePlaces(places.get(a)!, places.get(b)!)).map((id, i) => [id, i]) : []);
  return p.clips.flatMap((c, i): Body[] => {
    if (c.kind !== 'shape') return [];
    if (!figureInfo(c)) {
      // O que a IA desenhou com o acabamento do estilo (o poço, o barco) também tapa rosto.
      const own = c.group && !c.group.joint ? p.clips.filter((q): q is ShapeClip => q.kind === 'shape' && q.parentId === c.id && !q.group && !!q.shape.d) : [];
      return own.some((q) => q.shape.rim && !figureInfo(q)) ? [{ root: c, joints: [], planes: own.filter((q) => !q.id.endsWith('_sombra')), homes: new Map([[c.id, c]]), place: rank.get(own[0].id) ?? i }] : [];
    }
    const joints = jointsOf(p, c);
    const homes = new Map<string, ShapeClip>([c, ...joints].map((g) => [g.id, g]));
    const planes = p.clips.filter((q): q is ShapeClip => q.kind === 'shape' && !q.group && !!q.shape.d && homes.has(q.parentId ?? '') && !q.id.endsWith('_sombra'));
    return [{ root: c, joints, planes, homes, place: rank.get(planes[0]?.id ?? '') ?? i }];
  });
}
const joint = (b: Body, ...roles: string[]) => roles.map((r) => b.joints.find((g) => g.group!.joint!.role === r)).find(Boolean);
const isPerson = (b: Body) => !!joint(b, 'cabeca') && !joint(b, 'pescoco') && !joint(b, 'asaPerto') && !!joint(b, 'corpo');
const fromBack = (b: Body) => figureInfo(b.root)!.id.includes('costas');
/** Um ponto da parte, na tela: `far` = 0 na junta, 1 na ponta. */
function spot(p: Project, g: ShapeClip, t: number, far: number): P2 | null {
  const sim = groupPlaneSim(p, g, t);
  const { x, y, joint: j } = g.group!;
  return sim ? (applySim(sim, x + j!.tip[0] * far, y + j!.tip[1] * far) as P2) : null;
}
/** O recorte de cada plano e a caixa dele, no desenho. */
const cuts = new WeakMap<object, { pts: P2[]; box: [number, number, number, number] }>();
function cutOf(s: ShapeClip['shape']) {
  let c = cuts.get(s);
  if (!c) {
    const polys = flattenPath(s.d!, 2);
    cuts.set(s, (c = { pts: polys[0]?.pts ?? [], box: polyBox(polys) }));
  }
  return c;
}
/** O recorte do plano, na tela (sem a dobra da roupa). */
function outline(p: Project, b: Body, c: ShapeClip, t: number): P2[] {
  const sim = groupPlaneSim(p, b.homes.get(c.parentId!)!, t);
  if (!sim) return [];
  const { pts, box: [bx, by, bw, bh] } = cutOf(c.shape);
  const [x, y] = [evalClipProp(c, 'x', t), evalClipProp(c, 'y', t)];
  // A asa fechada não tapa nada.
  const tall = c.props.stretchY ? evalClipProp(c, 'stretchY', t) : 1;
  if (tall < 0.02) return [];
  const [kx, ky] = [c.shape.width / (bw || 1), (c.shape.height / (bh || 1)) * tall];
  return pts.map(([a, q]) => applySim(sim, x + (a - bx - bw / 2) * kx, y + (q - by - bh / 2) * ky) as P2);
}
const over = (p: Project, b: Body, at: P2, t: number): boolean => b.planes.some((c) => c.start <= t && t < c.start + c.duration && inPolygon(at[0], at[1], outline(p, b, c, t)));

/** Quando a mão está no ponto mais alto e no mais baixo (s da linha do tempo). */
function extremes(p: Project, b: Body): number[] {
  const hand = joint(b, 'maoD', 'antebracoD', 'bracoE');
  const arms = ['bracoD', 'maoD', 'antebracoD', 'bracoE', 'antebracoE'].flatMap((r) => joint(b, r) ?? []);
  if (!hand) return [];
  const times = [...new Set(arms.flatMap((g) => (g.props.rotZ?.keyframes ?? []).map((k) => round(g.start + k.t))))].filter((t) => t >= b.root.start && t < b.root.start + b.root.duration);
  const at = times.flatMap((t) => {
    const q = spot(p, hand, t, 1);
    return q ? [{ t, y: q[1] }] : [];
  });
  if (!at.length) return [];
  at.sort((x, y) => x.y - y.y);
  return [...new Set([at[0].t, at.at(-1)!.t])];
}

/** Os avisos das figuras que mudaram de `before` para `after` (vazio: nada a dizer). */
export function figureWarnings(before: Project, after: Project): string[] {
  const old = new Map(before.clips.map((c) => [c.id, c]));
  const all = bodiesOf(after);
  const changed = (c: Clip) => old.get(c.id) !== c && JSON.stringify(old.get(c.id)) !== JSON.stringify(c);
  const touched = all.filter((b) => [b.root, ...b.joints].some(changed));
  if (!touched.length) return [];
  const { width: W, height: H } = after.settings;
  const out: string[] = [];
  const say = (s: string) => void (out.includes(s) || out.length >= MAX || out.push(s));
  const people = all.filter(isPerson);
  const live = (b: Body, t: number) => b.root.start <= t && t < b.root.start + b.root.duration;
  const looks: number[] = [];
  const speakers = touched.filter((b) => isPerson(b) && runsOf(after, b.root).some((r) => SPEAKS.has(r.move)));
  for (const b of speakers) {
    for (const t of extremes(after, b)) {
      looks.push(t);
      for (const g of [joint(b, 'maoD', 'antebracoD'), joint(b, 'antebracoE', 'bracoE')]) {
        const q = g && spot(after, g, t, 1);
        if (!q) continue;
        const hit = people.find((o) => o !== b && live(o, t) && over(after, o, q, t));
        if (hit) say(`Aos ${round(t)} s, a mão de "${b.root.name}" encosta em "${hit.root.name}": afaste um do outro ou diminua a force do gesto.`);
      }
    }
  }
  const times = [...new Set([...looks, ...touched.map((b) => round(b.root.start + Math.min(1, b.root.duration / 2)))])].slice(0, 12);
  for (const t of times)
    for (const b of people) {
      if (!live(b, t)) continue;
      const q = spot(after, joint(b, 'cabeca')!, t, 0.55);
      if (!q) continue;
      if (Math.abs(q[0]) > W / 2 || Math.abs(q[1]) > H / 2) {
        if (touched.includes(b) && !runsOf(after, b.root).some((r) => r.move === 'andar')) say(`A cabeça de "${b.root.name}" está fora do quadro.`);
        continue;
      }
      if (fromBack(b)) continue;
      const hit = all.find((o) => o !== b && o.place > b.place && live(o, t) && (touched.includes(o) || touched.includes(b)) && over(after, o, q, t));
      if (hit) say(`Aos ${round(t)} s, o rosto de "${b.root.name}" fica escondido atrás de "${hit.root.name}": mude o x ou o y de um dos dois.`);
    }
  const same = new Map<string, string>();
  for (const b of touched)
    for (const r of runsOf(after, b.root)) {
      if (r.move === 'andar' || r.move === 'passear') continue;
      const key = `${r.move} ${r.seed} ${r.speed} ${figureInfo(b.root)!.id} ${b.root.start}`;
      const other = same.get(key);
      if (other) say(`"${b.root.name}" e "${other}" se mexem iguais: dê um seed diferente a cada um.`);
      else same.set(key, b.root.name);
    }
  if (looks.length) out.push(`Confira as imagens destes instantes, em que os gestos estão no ponto mais alto e no mais baixo: ${[...new Set(looks)].sort((a, b) => a - b).slice(0, 6).map((t) => `${round(t)} s`).join(', ')}.`);
  return out;
}
