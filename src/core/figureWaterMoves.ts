// Os movimentos da água e do batismo (figureMoves.ts chama): a água vai e vem em tiras, quem é batizado entra no rio, e quem
// batiza segura pelas costas, deita na água e levanta. As mãos ficam presas no corpo do outro o tempo todo: a conta acha o
// giro do braço e do antebraço em cada instante e escreve pontos comuns, para a pessoa ver e mudar.

import type { Ctx, Key, Out, Part, Rig } from './figureMoves';
import { APART, DROPS } from './figureWater';

type V = [number, number];
const RAD = Math.PI / 180;
const turn = ([x, y]: V, deg: number): V => { const [c, s] = [Math.cos(deg * RAD), Math.sin(deg * RAD)]; return [x * c - y * s, x * s + y * c]; };
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
const angle = (v: V): number => Math.atan2(v[1], v[0]) / RAD;
const near = (deg: number): number => ((((deg + 180) % 360) + 360) % 360) - 180;
/** De 0 a 1, saindo e chegando devagar. */
const ease = (t: number, a: number, b: number): number => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * k * (k * (k * 6 - 15) + 10); };

/** A água: cada tira vai e vem para um lado, no seu ritmo, e sobe e desce um pouco; os brilhos passam e somem. */
export function flow(r: Rig, c: Ctx, out: Out): void {
  const u = Math.hypot(...(r.by('aguaFrente1') ?? r.all(/^agua/)[0]).tip) / 200;
  const long = c.to - c.from;
  const beat = (amp: number, period: number, late: number): Key[] => {
    const keys: Key[] = [];
    // Meia volta por ponto, sem começo nem fim parados: a água já vem mexendo.
    let side = late > 0.5 ? 1 : -1;
    const first = c.from - period * 0.5 * (late % 0.5) * 2;
    for (let t = first; t < c.to + period * 0.5; t += period * 0.5, side = -side) keys.push([t, side * amp * (0.85 + c.rnd() * 0.3)]);
    return cut(keys, c.from, c.to);
  };
  r.all(/^agua/).forEach((q, i) => {
    out(q, 'x', beat((34 + i * 4) * u * c.force, (3.6 + (i % 3) * 0.7) / c.speed, (i * 0.37) % 1), true);
    out(q, 'y', beat((i % 2 ? 3.5 : 5) * u * c.force, (2.5 + (i % 2) * 0.5) / c.speed, (i * 0.61) % 1), true);
  });
  r.all(/^brilho/).forEach((q, i) => {
    const life = (2.6 + (i % 3) * 0.5) / c.speed;
    const [glow, go]: Key[][] = [[], []];
    for (let t = c.from - life * ((i * 0.43) % 1); t < c.to; t += life * 1.25) {
      glow.push([t, 0], [t + life * 0.35, 0.9], [t + life * 0.65, 0.9], [t + life, 0]);
      go.push([t, -46 * u * r.facing, 'linear'], [t + life, 46 * u * r.facing, 'linear'], [t + life * 1.13, -46 * u * r.facing, 'linear']);
    }
    out(q, 'opacity', cut(glow, c.from, Math.min(c.to, c.from + long)), true);
    out(q, 'x', cut(go, c.from, c.to), true);
  });
}
/** Os pontos só de `a` a `b`, com o valor certo nas duas pontas. */
function cut(keys: Key[], a: number, b: number): Key[] {
  const at = (t: number): number => {
    const i = keys.findIndex((k) => k[0] >= t);
    if (i <= 0) return keys.at(i)![1];
    const [p, q] = [keys[i - 1], keys[i]];
    const k = (t - p[0]) / (q[0] - p[0] || 1);
    return p[1] + (q[1] - p[1]) * (p[2] === 'linear' ? k : k * k * (3 - 2 * k));
  };
  const mode = keys[0]?.[2];
  return [[a, at(a), mode], ...keys.filter(([t]) => t > a + 0.05 && t < b - 0.05), [b, at(b), mode]];
}

/** As peças da dupla e a escala do desenho. */
function pairOf(r: Rig) {
  const [he, john, arm] = ['batizado', 'batista', 'batistaFrente'].map((k) => r.by(k)!);
  const wide = john.pivot[0] - he.pivot[0];
  return { he, john, arm, u: Math.abs(wide) / APART, s: wide < 0 ? -1 : 1 };
}
const ripple = (out: Out, q: Part | undefined, c: Ctx, from: number, to: number): void => {
  const keys: Key[] = [[c.from, 1], [from, 1]];
  for (let t = from + 0.5, n = 0; t < to - 0.3; t += 0.62 / c.speed, n++) keys.push([t, n % 2 ? 0.97 : 1.07]);
  out(q, 'scale', [...keys, [c.to, 1]]);
};

/** Entra no rio andando: vem de onde é mais raso, um pouco mais alto, e para na frente de quem batiza. */
export function wadeIn(r: Rig, c: Ctx, out: Out): void {
  const { he, john, arm, u, s } = pairOf(r);
  const long = c.to - c.from;
  const stop = c.to - Math.min(0.35, long * 0.15);
  const far = Math.min(900, 330 * (stop - c.from) * c.speed);
  const n = Math.max(2, Math.round((stop - c.from) / (0.5 / c.speed)));
  const each = (stop - c.from) / n;
  // O passo na água é pesado: avança com a perna e quase para entre um e outro.
  const way: Key[] = Array.from({ length: n + 1 }, (_, i): Key => [c.from + i * each, -s * far * u * (1 - i / n), i ? 'easeInOut' : 'easeInOut']);
  const x = way.flatMap(([t, v], i): Key[] => (i === n ? [[t, v]] : [[t, v, 'linear'], [t + each * 0.5, v + (way[i + 1][1] - v) * 0.62, 'linear']]));
  const shallow = Math.min(76, far * 0.14);
  const y = way.flatMap(([t], i): Key[] => { const h = -shallow * u * (1 - i / n) ** 1.3; return i === n ? [[t, 0]] : [[t, h], [t + each * 0.5, h - 7 * u]]; });
  out(he, 'x', [...x, [c.to, 0]], true);
  out(he, 'y', [...y, [c.to, 0]], true);
  out(he, 'rotZ', [[c.from, 0], ...way.slice(1, -1).map(([t], i): Key => [t, (i % 2 ? 1 : -1) * 1.8]), [stop, 0], [c.to, 0]]);
  const swing = (deg: number): Key[] => way.map(([t], i): Key => [t, i === n ? 0 : (i % 2 ? 1 : -1) * deg]);
  out(r.by('pernaE'), 'rotZ', swing(13), true);
  out(r.by('pernaD'), 'rotZ', swing(-13), true);
  // Os braços abrem um pouco, para se equilibrar na água.
  const open = (deg: number, k: number): Key[] => [...way.map(([t], i): Key => [t, i === n ? 0 : deg * s + (i % 2 ? k : -k)]), [c.to, 0]];
  out(r.by('bracoE'), 'rotZ', open(12, 7), true);
  out(r.by('bracoD'), 'rotZ', open(-2, 5), true);
  out(r.by('antebracoE'), 'rotZ', open(-10, 5), true);
  out(r.by('antebracoD'), 'rotZ', open(2, 4), true);
  out(r.by('faixa'), 'rotZ', swing(3));
  out(r.by('ondaBatizado'), 'x', [...x, [c.to, 0]], true);
  ripple(out, r.by('ondaBatizado'), c, c.from, c.to);
  ripple(out, r.by('ondaBatista'), c, c.from + 0.2, c.to);
  // Quem espera se vira para ele e cumprimenta com a cabeça.
  const nod = c.from + long * 0.62;
  out(r.by('b_cabeca'), 'rotZ', [[c.from, 0], [nod, 0], [nod + 0.25, -5 * s], [nod + 0.6, 0], [c.to, 0]]);
  for (const q of [john, arm]) out(q, 'rotZ', [[c.from, 0], [c.from + long * 0.4, 1.4 * s], [c.to, 0]]);
  blink(r, out, c, [nod + 0.1]);
}
function blink(r: Rig, out: Out, c: Ctx, at: number[], shut?: [number, number]): void {
  for (const eye of r.eyes) {
    const keys: Key[] = [[c.from, 0]];
    const own = eye.role === 'olho' && shut;
    for (const t of at) if (!own || t < shut[0] - 0.3 || t > shut[1] + 0.3) keys.push([t, 0], [t + 0.08, -0.9], [t + 0.13, -0.9], [t + 0.25, 0]);
    if (own) keys.push([shut[0], 0], [shut[0] + 0.15, -0.9], [shut[1], -0.9], [shut[1] + 0.2, 0]);
    out(eye, 'stretchY', [...keys.sort((a, b) => a[0] - b[0]), [c.to, 0]]);
  }
}

/** O batismo: a mão nas costas e a outra no peito, ele deita para trás até sumir na água e volta a ficar de pé. */
export function baptize(r: Rig, c: Ctx, out: Out): void {
  const { he, john, arm, u, s } = pairOf(r);
  const long = c.to - c.from;
  // O tempo natural de cada parte; sobrando tempo, as mãos esperam antes, debaixo da água e depois.
  const [reach, lower, under, raise, settle] = [0.55, 0.85, 0.4, 0.85, 0.65].map((v) => v / c.speed);
  const need = reach + lower + under + raise + settle;
  const k = Math.min(1, long / need);
  const spare = Math.max(0, long - need);
  const held = c.from + reach * k;
  const down0 = held + Math.min(1.6, spare * 0.35);
  const down1 = down0 + lower * k;
  const up0 = down1 + under * k + Math.min(0.5, spare * 0.15);
  const up1 = up0 + raise * k;
  const gone = Math.min(c.to, up1 + settle * k + Math.min(0.8, spare * 0.2));
  const dip = (t: number) => ease(t, down0, down1) * (1 - ease(t, up0, up1));
  const grip = (t: number) => ease(t, c.from, held) * (1 - ease(t, up1 + 0.1 * k, gone));

  // ---- onde cada corpo está em cada instante
  const P = { tilt: -76 * s, sink: 205 * u, slide: 46 * u * s };
  const body = (t: number) => { const d = dip(t); return { a: P.tilt * d, at: [P.slide * d, P.sink * d] as V }; };
  const lean = (t: number) => { const [d, g] = [dip(t), grip(t)]; return { a: -s * (3 * g + 17 * d), at: [-s * (14 * g + 64 * d) * u, 72 * d * u] as V }; };
  const arms = (['D', 'E'] as const).map((side) => {
    const [up, low] = [r.by(`b_braco${side}`)!, r.by(`b_antebraco${side}`)!];
    const bone: V = [low.pivot[0] - up.pivot[0], low.pivot[1] - up.pivot[1]];
    const hand: V = [low.tip[0] * 0.9, low.tip[1] * 0.9];
    // A mão de longe vai por trás, nas costas; a de perto, pela frente, no peito.
    const spot: V = side === 'D' ? [-92 * u * s, -232 * u] : [34 * u * s, -214 * u];
    return { up, low, bone, hand, spot, side };
  });
  const bend = (t: number, q: (typeof arms)[number]): V => {
    const [j, b] = [lean(t), body(t)];
    const shoulder = add(add(john.pivot, j.at), turn([q.up.pivot[0] - john.pivot[0], q.up.pivot[1] - john.pivot[1]], j.a));
    const goal = add(add(he.pivot, b.at), turn(q.spot, b.a));
    const [l1, l2] = [Math.hypot(...q.bone), Math.hypot(...q.hand)];
    const to: V = [goal[0] - shoulder[0], goal[1] - shoulder[1]];
    const d = Math.min(l1 + l2 - 0.5 * u, Math.max(Math.abs(l1 - l2) + u, Math.hypot(...to)));
    // O cotovelo dobra para baixo.
    const open = Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)))) / RAD;
    const a1 = angle(to) - s * open;
    const elbow = turn([l1, 0], a1);
    const a2 = angle([turn([d, 0], angle(to))[0] - elbow[0], turn([d, 0], angle(to))[1] - elbow[1]]);
    const r1 = near(a1 - angle(q.bone) - j.a);
    return [r1, near(a2 - angle(q.hand) - j.a - r1)];
  };
  // Um ponto a cada 0,1 s enquanto os corpos andam: a mão não solta das costas.
  const times: number[] = [];
  const steps = Math.max(8, Math.round((gone - c.from) / 0.1));
  for (let i = 0; i <= steps; i++) times.push(c.from + ((gone - c.from) * i) / steps);
  const track = (f: (t: number) => number): Key[] => [...times.map((t): Key => [t, f(t), 'linear']), [c.to, 0]];
  out(he, 'rotZ', track((t) => body(t).a));
  out(he, 'x', track((t) => body(t).at[0]));
  out(he, 'y', track((t) => body(t).at[1]));
  for (const q of [john, arm]) {
    out(q, 'rotZ', track((t) => lean(t).a));
    out(q, 'x', track((t) => lean(t).at[0]));
    out(q, 'y', track((t) => lean(t).at[1]));
  }
  for (const q of arms) {
    out(q.up, 'rotZ', track((t) => bend(t, q)[0] * grip(t)));
    out(q.low, 'rotZ', track((t) => bend(t, q)[1] * grip(t)));
  }
  // Quem batiza olha para ele, e ele fecha os olhos e cruza a mão no peito.
  out(r.by('b_cabeca'), 'rotZ', [[c.from, 0], [held, -3 * s], [down1, -7 * s], [up0, -7 * s], [up1, -2 * s], [gone, 0], [c.to, 0]]);
  out(r.by('cabeca'), 'rotZ', [[c.from, 0], [down0, 0], [down1, 4 * s], [up0, 4 * s], [up1, -3 * s], [gone, 0], [c.to, 0]]);
  const cross = (deg: number): Key[] => [[c.from, 0], [held, deg * 0.4], [down0 + 0.2, deg], [up1 - 0.1, deg], [gone, 0], [c.to, 0]];
  out(r.by('bracoE'), 'rotZ', cross(8 * s));
  out(r.by('antebracoE'), 'rotZ', cross(-96 * s));
  out(r.by('antebracoD'), 'rotZ', cross(40 * s));
  out(r.by('faixa'), 'rotZ', [[c.from, 0], [down1, 5 * s], [up1, -5 * s], [gone, 0], [c.to, 0]]);
  blink(r, out, c, [c.from + 0.3, gone - 0.1], [down0 + 0.1, up1 - 0.05]);

  // ---- a água: as ondas abrem quando ele entra e quando sai, e as gotas pulam
  const hit = down0 + (down1 - down0) * 0.8;
  const rise = up0 + (up1 - up0) * 0.34;
  const spread = (key: string, t0: number, life: number, a: number, b: number) => {
    const end = Math.min(c.to, t0 + life);
    out(r.by(key), 'scale', [[c.from, a], [t0, a, 'easeOut'], [end, b], [c.to, b]], true);
    out(r.by(key), 'opacity', [[c.from, 0], [t0, 0], [t0 + 0.12, 1, 'easeIn'], [end, 0], [c.to, 0]]);
  };
  spread('anel1', hit, 1.1, 0.35, 1.7);
  spread('anel2', hit + 0.28, 1.2, 0.3, 1.45);
  spread('anel3', rise, 1.2, 0.3, 1.6);
  out(r.by('ondaBatizado'), 'opacity', [[c.from, 0], [down0 + 0.2, 0], [hit, -1], [rise, -1], [up1, 0], [c.to, 0]]);
  ripple(out, r.by('ondaBatista'), c, c.from + 0.1, c.to);
  DROPS.forEach(([, dx, up], i) => {
    // As oito primeiras pulam quando ele afunda; as outras escorrem dele quando sai.
    const first = i < 8;
    const t0 = first ? hit - 0.06 + (i % 4) * 0.035 : up1 - 0.2 * k + (i % 4) * 0.11;
    // As primeiras já caíram quando o rosto dele volta a aparecer.
    const fly = first ? Math.min(0.3 + up / 900, Math.max(0.16, (up0 + 0.1 - t0) / 2)) : 0.5 * Math.max(0.75, k);
    const q = r.by(`gota${i + 1}`);
    const high = first ? up : 250 + up;
    const pts: Key[] = first
      ? [[c.from, 0], [t0, 0, 'easeOut'], [t0 + fly, -high * u * c.force, 'easeIn'], [t0 + fly * 2, 0]]
      : [[c.from, 0], [t0 - 0.05, -high * u * 0.5, 'easeIn'], [t0 + fly, 0]];
    const end = first ? t0 + fly * 2 : t0 + fly;
    if (end > c.to) return;
    out(q, 'y', [...pts, [c.to, 0]]);
    out(q, 'x', [[c.from, 0], [t0, 0, 'linear'], [end, dx * (first ? 1 : 0.3) * u * s], [c.to, dx * (first ? 1 : 0.3) * u * s]]);
    out(q, 'opacity', [[c.from, 0], [t0 - 0.01, 0, 'hold'], [t0 + 0.05, 1], [end - 0.06, 1], [end, 0], [c.to, 0]]);
  });
}

/** A luz entra pelo alto da cabeça, desce até o peito e o corpo de quem foi batizado se enche dela; depois fica, pulsando devagar. */
export function fillWithLight(r: Rig, c: Ctx, out: Out): void {
  const u = pairOf(r).u;
  const go = Math.min(0.9, (c.to - c.from) * 0.3) / c.speed;
  const spark = r.by('centelha');
  out(spark, 'y', [[c.from, 0], [c.from + go * 0.25, 0, 'easeInOut'], [c.from + go, 300 * u]], true);
  out(spark, 'opacity', [[c.from, 0], [c.from + go * 0.3, 1], [c.from + go * 0.8, 0.9], [c.from + go * 1.5, 0], [c.to, 0]]);
  out(spark, 'scale', [[c.from, 0.5], [c.from + go * 0.3, 0.8], [c.from + go * 1.3, 2.2], [c.to, 2.2]], true);
  const level = (late: number, top: number, rest: number): Key[] => {
    const t0 = c.from + go * (0.45 + late);
    const keys: Key[] = [[c.from, 0], [t0, 0], [t0 + go * 0.6, top * c.force], [t0 + go * 1.3, rest * c.force]];
    for (let t = t0 + go * 1.3 + 0.8, n = 0; t < c.to - 0.3; t += 0.8, n++) keys.push([t, (n % 2 ? rest : rest + (top - rest) * 0.45) * c.force]);
    return [...keys.filter(([t]) => t < c.to - 0.05), [c.to, rest * c.force]];
  };
  out(r.by('aura'), 'opacity', level(0.1, 1, 0.72));
  // Do peito para fora: primeiro o tronco, depois os braços e a cabeça. O rosto clareia menos, para não sumir.
  for (const q of r.all(/^luz_/)) out(q, 'opacity', level(/tronco|corpo/.test(q.role) ? 0 : 0.25, /cabeca/.test(q.role) ? 0.3 : 0.75, /cabeca/.test(q.role) ? 0.14 : 0.42));
}
