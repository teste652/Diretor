// Os movimentos prontos das figuras: falar, acenar, pastar, vento... Cada um escreve pontos de animação comuns nas juntas
// (com uma etiqueta: "falar", "falar 2"), pose a pose, para a pessoa ver e arrastar cada gesto depois. Nada é calculado
// escondido na hora de desenhar. Refazer com outra força, ritmo ou trecho troca só os pontos daquela etiqueta.

import { FORCE, figureInfo, type FigureInfo, jointsOf, MOVE_IDS, MOVE_LABEL, type MoveId, moveOfTag, type MoveLook, readLook, SPEED } from './figureInfo';
import { type AnimProp, type Clip, type Easing, type Keyframe, type Project, type ShapeClip, newId } from './model';
import { gather, openSky, shine } from './figureSkyMoves';
import { baptize, flow, wadeIn, fillWithLight } from './figureWaterMoves';
import type { Op } from './operations';
import { evalProp, propDef, sortedKeyframes } from './properties';
import { EPS, round } from './time';

/** Os que seguem a voz. */
const VOICED = new Set<MoveId>(['falar', 'brilhar']);
/** Gestos curtos: pela tela, entram na agulha com esta duração; os outros valem a figura inteira. */
export const SHORT_MOVES: Partial<Record<MoveId, number>> = { acenar: 2.5, andar: 3, abaixar: 3.5 };

export type MoveFigureSpec = {
  /** O grupo da figura. */
  clipId: string;
  /** O movimento; null tira (com `tag`, só aquele; sem, todos). */
  move: MoveId | null;
  /** O trecho, em segundos desde o começo da figura. Sem: a figura inteira. */
  from?: number;
  to?: number;
  force?: number;
  speed?: number;
  seed?: number;
  /** Trechos com fala (segundos desde o começo da figura): os gestos ficam dentro deles. Sem: os de antes, as legendas, ou frases inventadas. null: esquece a fala. */
  speech?: [number, number][] | null;
  /** Refazer este (o nome que aparece nos pontos: "falar", "falar 2"). */
  tag?: string;
};
export const MOVE_FIGURE_KEYS = ['clipId', 'move', 'from', 'to', 'force', 'speed', 'seed', 'speech', 'tag'];

type Key = [t: number, v: number, ease?: Easing];
type Part = { clip: ShapeClip; role: string; pivot: [number, number]; tip: [number, number] };
type Rig = { root: ShapeClip; parts: Part[]; /** Os planos dos olhos: é neles que a piscada é escrita. */ eyes: Part[]; /** As penas de cada junta da asa: fecham e abrem na altura. */ quills: Part[]; by: (role: string) => Part | undefined; all: (re: RegExp) => Part[]; k: number; facing: 1 | -1; dips: (q: Part, deg: number) => number };
/** `cold`: começa já na primeira chave, e não no repouso da parte (quem entra em cena vem de longe). */
type Out = (part: Part | undefined, prop: 'rotZ' | 'x' | 'y' | 'scale' | 'stretchY' | 'opacity', keys: Key[], cold?: boolean) => void;
export type { Ctx, Key, Out, Part, Rig };
type Ctx = MoveLook & { from: number; to: number; speech?: [number, number][]; rnd: () => number };

/** Sorteio de sempre: a mesma semente, os mesmos gestos. */
function dice(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Os desenhos de dentro da junta dos olhos. */
const eyesOf = (p: Project, joints: readonly Clip[]): ShapeClip[] => {
  const homes = joints.filter((c) => c.kind === 'shape' && /^(b_)?olhos$/.test(c.group?.joint?.role ?? '')).map((c) => c.id);
  return p.clips.filter((c): c is ShapeClip => c.kind === 'shape' && !c.group && homes.includes(c.parentId ?? ''));
};
/** Os desenhos de dentro das juntas das asas (`role`: a junta em que estão). */
const quillsOf = (p: Project, joints: readonly Clip[]): Part[] =>
  joints.flatMap((g) => {
    const role = g.kind === 'shape' ? (g.group?.joint?.role ?? '') : '';
    return WING.test(role) ? p.clips.filter((c): c is ShapeClip => c.kind === 'shape' && !c.group && c.parentId === g.id).map((clip): Part => ({ clip, role, pivot: [0, 0], tip: [0, 0] })) : [];
  });
const WING = /^(asa|ponta)(Perto|Longe)$/;
function rigOf(p: Project, root: ShapeClip): Rig {
  const parts = jointsOf(p, root).map((clip): Part => ({ clip, role: clip.group!.joint!.role, pivot: [clip.group!.x, clip.group!.y], tip: clip.group!.joint!.tip }));
  const by = (role: string) => parts.find((q) => q.role === role);
  // O tamanho da figura (1 = num quadro de 1080) sai das próprias juntas; para que lado ela olha, da cabeça.
  const ys = parts.flatMap((q) => [q.pivot[1], q.pivot[1] + q.tip[1]]);
  const tall = ys.length ? Math.max(...ys, root.group!.y) - Math.min(...ys) : 200;
  const head = by('cabeca');
  const body = by('corpo');
  // Quanto o pé desceria com a perna girada `deg` graus: os cantos de baixo do que está nela.
  const dips = (q: Part, deg: number): number => {
    const a = (deg * Math.PI) / 180;
    const low = p.clips.flatMap((c) => {
      if (c.kind !== 'shape' || c.group || c.parentId !== q.clip.id) return [];
      const [x, y, h] = [c.props.x?.value ?? 0, (c.props.y?.value ?? 0) + c.shape.height / 2, c.shape.width / 2];
      return [x - h, x + h].map((v) => [v - q.pivot[0], y - q.pivot[1]]);
    });
    if (!low.length) return 0;
    return Math.max(...low.map(([x, y]) => x * Math.sin(a) + y * Math.cos(a))) - Math.max(...low.map(([, y]) => y));
  };
  const eyes = eyesOf(p, parts.map((q) => q.clip)).map((clip): Part => ({ clip, role: clip.parentId!.endsWith('_b_olhos') ? 'b_olho' : 'olho', pivot: [0, 0], tip: [0, 0] }));
  return { root, parts, eyes, quills: quillsOf(p, parts.map((q) => q.clip)), by, dips, all: (re) => parts.filter((q) => re.test(q.role)), k: tall / (by('pescoco') ? 300 : 1000), facing: head && body && head.pivot[0] + head.tip[0] < body.pivot[0] ? -1 : 1 };
}

// ---- os movimentos

/** Um vai e vem suave de `from` a `to`, com o ponto de partida e o de chegada no repouso. */
function sway(c: Ctx, amp: number, period: number, late = 0, uneven = 0.25): Key[] {
  const keys: Key[] = [[c.from, 0]];
  let t = c.from + period * (0.25 + late);
  let side = 1;
  while (t < c.to - period * 0.3) {
    keys.push([t, side * amp * (1 - uneven + c.rnd() * uneven * 2)]);
    side = -side;
    t += (period / 2) * (1 - uneven / 2 + c.rnd() * uneven);
  }
  keys.push([c.to, 0]);
  return keys;
}

/** As frases: a fala mandada, ou frases de 1,6 a 3,2 s com uma pausa curta entre elas. */
function phrases(c: Ctx): [number, number][] {
  if (c.speech) {
    const out: [number, number][] = [];
    for (const [a, b] of [...c.speech].sort((x, y) => x[0] - y[0])) {
      const [s, e] = [Math.max(a, c.from), Math.min(b, c.to)];
      if (e - s < 0.2) continue;
      const last = out.at(-1);
      // Um respiro curto no meio da frase não para o gesto.
      if (last && s - last[1] < 0.35) last[1] = Math.max(last[1], e);
      else out.push([s, e]);
    }
    return out;
  }
  const out: [number, number][] = [];
  for (let t = c.from + 0.1; t < c.to - 0.6; ) {
    const e = Math.min(c.to - 0.1, t + (1.6 + c.rnd() * 1.6) / c.speed);
    out.push([t, e]);
    t = e + (0.35 + c.rnd() * 0.3) / c.speed;
  }
  return out;
}

/** Poses seguradas: vai para a pose em `move` segundos e fica nela até a próxima. */
function pose(keys: Key[], t: number, v: number, move: number): void {
  const last = keys.at(-1)!;
  const start = Math.max(last[0], t);
  if (start > last[0] + 0.02) keys.push([start, last[1]]);
  keys.push([start + move, v]);
}

/** O rosto vivo: pisca de vez em quando e, entre uma piscada e outra, olha um pouco para o lado e volta. */
function gaze(r: Rig, c: Ctx, out: Out): void {
  if (!r.eyes.length) return;
  // Um sorteio só dele: o rosto não muda os gestos que a mesma semente já dava.
  const rnd = dice(Math.round(c.rnd() * 1e6) + 7);
  const [lid, look]: Key[][] = [[[c.from, 0]], [[c.from, 0]]];
  let side = false;
  for (let t = c.from + 0.5 + rnd() * 1.8; t < c.to - 0.5; t += 2.2 + rnd() * 2.6) {
    lid.push([t, 0], [t + 0.08, -0.9], [t + 0.13, -0.9], [t + 0.25, 0]);
    // O olhar muda com o olho fechado, como acontece de verdade. Só para dentro do rosto: para fora, o olho de longe sairia dele.
    if (rnd() < 0.6 || side) pose(look, t + 0.05, side ? 0 : -r.facing * (4 + rnd() * 3) * r.k, 0.08);
    side = look.at(-1)![1] !== 0;
  }
  if (side) pose(look, Math.max(look.at(-1)![0], c.to - 0.3), 0, 0.2);
  lid.push([c.to, 0]);
  look.push([c.to, 0]);
  for (const eye of r.eyes) out(eye, 'stretchY', lid);
  out(r.by('olhos'), 'x', look);
}

/** Uma pessoa ou um bicho só: a dupla do batismo tem movimentos próprios. */
const alone = (r: Rig): boolean => !r.by('batizado');
const MOVES: Record<MoveId, { can: (r: Rig) => boolean; write: (r: Rig, c: Ctx, out: Out) => void }> = {
  falar: {
    can: (r) => alone(r) && !!r.by('cabeca') && !r.by('pescoco') && !r.quills.length,
    write: (r, c, out) => {
      const talk = phrases(c);
      const [head, nod, body, hand, palm, left, elbow]: Key[][] = Array.from({ length: 7 }, () => [[c.from, 0]]);
      // Com os dois braços soltos, quem fala é o antebraço: ele sobe aberto, e o braço só acompanha.
      const brow: Key[] = [[c.from, 0]];
      const fore = r.by('maoD') ? undefined : r.by('antebracoD');
      const near = fore ?? (r.by('maoD') || !r.by('bracoE') ? r.by('bracoD') : r.by('bracoE'));
      const up = near ? raise(r, near) : 1;
      const other = near && near.role !== 'bracoE' ? r.by('antebracoE') : undefined;
      let lean = c.rnd() < 0.5 ? 1 : -1;
      let openTo = 0;
      let lift = false;
      let busy = c.from;
      talk.forEach(([a, b], n) => {
        // A cabeça: um aceno por batida da fala (desce e volta), virando um pouco para um lado e para o outro.
        for (const k of [head, nod]) if (a - k.at(-1)![0] > 0.05) k.push([a, k.at(-1)![1]]);
        for (let t = a; t < b - 0.16; ) {
          const beat = (0.36 + c.rnd() * 0.3) / c.speed;
          const strong = t === a || c.rnd() < 0.35;
          const tilt = lean * (1.2 + c.rnd() * 1.6) * c.force;
          if (c.rnd() < 0.6) lean = -lean;
          const end = Math.min(b, t + beat);
          // A palavra forte levanta a sobrancelha.
          if (strong && t - brow.at(-1)![0] > 0.5) brow.push([t, 0], [t + 0.14, -3.2 * r.k * Math.min(1.3, c.force)], [t + 0.36, -2.6 * r.k * Math.min(1.3, c.force)], [t + 0.6, 0]);
          head.push([t + (end - t) * 0.45, tilt], [end, tilt * 0.45]);
          nod.push([t + (end - t) * 0.4, (strong ? 3.5 : 2) * r.k * c.force], [end, c.rnd() * 0.5 * r.k]);
          t = end;
        }
        // A mão: abre o gesto no começo da frase e marca as ideias com poses seguras.
        let t = Math.max(busy, a - 0.1);
        let first = true;
        while (t < b - 0.3) {
          let go = (0.3 + c.rnd() * 0.12) / c.speed;
          const rest = (0.3 + c.rnd() * 0.6) / c.speed;
          // Alterna alto e baixo: nunca duas poses quase iguais seguidas.
          if (fore) lift = !lift;
          else openTo = openTo > 2 ? -4 - c.rnd() * 9 : 12 + c.rnd() * 13;
          if (first && openTo < 0) openTo = 12 + c.rnd() * 10;
          first = false;
          if (fore) {
            const was = openTo;
            openTo = lift ? 74 + c.rnd() * 16 : 48 + c.rnd() * 14;
            // Gesto grande leva mais tempo: o braço sobe sem estalar.
            go *= Math.max(1, Math.abs(openTo - was) / 42);
          }
          pose(hand, t, openTo * up * c.force, go);
          if (fore) pose(palm, t, 10 * up * c.force, go);
          else pose(palm, t + 0.07, (openTo > 0 ? 1 : -1) * (6 + c.rnd() * 12) * up * c.force, go);
          t += go;
          // Um toque curto no meio da pose, como quem marca a palavra.
          if (rest > 0.5 && t + 0.34 < b) {
            hand.push([t + 0.1, openTo * up * c.force], [t + 0.22, (openTo - 8) * up * c.force], [t + 0.38, openTo * up * c.force]);
            t += 0.38;
          }
          t += rest;
        }
        busy = t;
        // De vez em quando o outro braço dobra e a mão vem para a frente do corpo, acompanhando a ideia.
        if (other && b - a > 1.1 && c.rnd() < 0.7) {
          const bend = -raise(r, other) * Math.min(95, (62 + c.rnd() * 22) * c.force);
          const t0 = a + 0.1 + c.rnd() * 0.3;
          pose(left, t0, bend, 0.56 / c.speed);
          const beat = left.at(-1)![0];
          if (b - beat > 0.9) left.push([beat + 0.3, bend], [beat + 0.45, bend * 0.86], [beat + 0.65, bend]);
          pose(elbow, t0, raise(r, other) * 9 * c.force, 0.56 / c.speed);
          for (const k of [left, elbow]) pose(k, Math.max(a + 0.9, b - 0.15), 0, 0.55 / c.speed);
        }
        body.push([(a + b) / 2, (n % 2 ? -1 : 1) * (0.9 + c.rnd() * 0.8) * c.force]);
        const next = talk[n + 1]?.[0] ?? c.to;
        // Na pausa, tudo volta devagar para perto do repouso.
        if (next - b > 0.25) {
          const back = Math.min(next, b + Math.min(0.6, next - b));
          head.push([back, 0]);
          nod.push([back, 0]);
          if (next - b > 0.9) for (const k of [hand, palm]) pose(k, Math.max(b, k.at(-1)![0]), 0, 0.55);
        }
      });
      // No fim, os braços têm tempo de descer: sem isso, a fala que vai até o fim acabava num tranco.
      for (const k of [hand, palm, left, elbow]) while (k.length > 1 && k.at(-1)![0] > c.to - 0.7) k.pop();
      for (const k of [head, nod, body, hand, palm, left, elbow]) k.push([c.to, 0]);
      out(r.by('cabeca'), 'rotZ', head);
      out(r.by('cabeca'), 'y', nod);
      out(r.by('corpo'), 'rotZ', body);
      out(near, 'rotZ', hand);
      out(fore ? r.by('bracoD') : near?.role === 'bracoD' ? r.by('maoD') : r.by('antebracoE'), 'rotZ', palm);
      if (brow.at(-1)![0] < c.to) brow.push([c.to, 0]);
      out(r.by('sobrancelhas'), 'y', brow);
      out(other, 'rotZ', left);
      if (other) out(r.by('bracoE'), 'rotZ', elbow);
      cloth(r, c, out);
      gaze(r, c, out);
    },
  },
  ouvir: {
    can: (r) => alone(r) && !!r.by('cabeca') && !r.by('pescoco') && !r.quills.length,
    write: (r, c, out) => {
      // Quem ouve: o corpo respira, a cabeça vira devagar e, de vez em quando, concorda duas vezes.
      const [nod, body]: Key[][] = [[[c.from, 0]], [[c.from, 1]]];
      for (let t = c.from + 0.4 + c.rnd() * 2.6; t < c.to - 1.2; t += (2.4 + c.rnd() * 3.2) / c.speed) {
        const deep = (5 + c.rnd() * 3) * r.k * c.force;
        nod.push([t, 0], [t + 0.24, deep], [t + 0.5, deep * 0.15], [t + 0.72, deep * 0.7], [t + 1, 0]);
      }
      const breath = (3 + c.rnd() * 0.9) / c.speed;
      for (let t = c.from + breath * (0.3 + c.rnd() * 0.4), n = 0; t < c.to - breath * 0.2; t += breath / 2, n++) body.push([t, n % 2 ? 1 : 1 + 0.008 * c.force]);
      nod.push([c.to, 0]);
      body.push([c.to, 1]);
      out(r.by('cabeca'), 'y', nod);
      out(r.by('cabeca'), 'rotZ', sway(c, 2.4 * c.force, (4.4 + c.rnd() * 1.6) / c.speed, c.rnd() * 0.2, 0.4));
      out(r.by('corpo'), 'scale', body);
      cloth(r, c, out);
      gaze(r, c, out);
    },
  },
  acenar: {
    can: (r) => alone(r) && !!(r.by('bracoE') ?? r.by('bracoD')),
    write: (r, c, out) => {
      const arm = (r.by('bracoE') ?? r.by('bracoD'))!;
      const up = raise(r, arm);
      const fore = r.by(arm.role === 'bracoE' ? 'antebracoE' : 'maoD');
      // Até o braço ficar de pé, um pouco para fora.
      const now = (Math.atan2(arm.tip[1], arm.tip[0]) * 180) / Math.PI;
      const goal = arm.pivot[0] < r.root.group!.x ? -128 : -52;
      const turn = up > 0 ? (((goal - now) % 360) + 360) % 360 : -((((now - goal) % 360) + 360) % 360);
      const rise = Math.min(0.72 / c.speed, (c.to - c.from) * 0.3);
      const end = c.to - rise;
      out(arm, 'rotZ', [[c.from, 0], [c.from + rise, turn], [Math.max(c.from + rise, end), turn], [c.to, 0]]);
      const wave: Key[] = [[c.from, 0]];
      const half = 0.24 / c.speed;
      let side = 1;
      for (let t = c.from + rise * 0.85; t < end - half * 0.5; t += half, side = -side) wave.push([t, side * 20 * c.force]);
      wave.push([c.to, 0]);
      out(fore, 'rotZ', wave);
      out(r.by('cabeca'), 'rotZ', [[c.from, 0], [c.from + rise, 4 * up * c.force], [end, 4 * up * c.force], [c.to, 0]]);
    },
  },
  parado: {
    can: (r) => alone(r) && !!r.by('corpo'),
    write: (r, c, out) => {
      const breath = 3.4 / c.speed;
      const keys: Key[] = [[c.from, 1]];
      for (let t = c.from + breath / 2, n = 0; t < c.to - breath * 0.2; t += breath / 2, n++) keys.push([t, n % 2 ? 1 : 1 + 0.008 * c.force]);
      keys.push([c.to, 1]);
      out(r.by('corpo'), 'scale', keys);
      out(r.by('pescoco') ?? r.by('cabeca'), 'rotZ', sway(c, 1.6 * c.force, 5.2 / c.speed, 0.1));
      flick(r, c, out);
      cloth(r, c, out);
      gaze(r, c, out);
    },
  },
  andar: {
    can: (r) => alone(r) && r.all(/^perna/).length > 1,
    write: (r, c, out) => {
      const legs = r.all(/^perna/);
      const long = Math.max(...legs.map((q) => Math.hypot(...q.tip)));
      const amp = 17 * c.force;
      const step = 0.46 / c.speed;
      const n = Math.max(1, Math.round((c.to - c.from) / step));
      const each = (c.to - c.from) / n;
      legs.forEach((q, i) => {
        // Quatro patas andam em diagonal; duas pernas, uma de cada vez.
        const first = legs.length > 2 ? i === 0 || i === 3 : i === 0;
        const turn = Array.from({ length: n + 1 }, (_, j): Key => [c.from + j * each, j === 0 || j === n ? 0 : (j % 2 === (first ? 1 : 0) ? 1 : -1) * amp]);
        out(q, 'rotZ', turn);
        // O pé comprido não entra no chão quando a perna gira.
        out(q, 'y', turn.map(([t, v]): Key => [t, -Math.max(0, r.dips(q, v))]));
      });
      // O corpo acompanha o passo: a túnica vai com as pernas e os braços balançam ao contrário delas.
      const swing = (deg: number, late = 0): Key[] => [[c.from, 0], ...Array.from({ length: n - 1 }, (_, j): Key => [c.from + (j + 1 + late) * each, (j % 2 ? 1 : -1) * deg * c.force]), [c.to, 0]];
      out(r.by('saia'), 'rotZ', swing(1.6, 0.1));
      out(r.by('bracoE'), 'rotZ', swing(-9));
      out(r.by('antebracoE'), 'rotZ', swing(-7, 0.15));
      out(r.by('bracoD'), 'rotZ', swing(r.by('antebracoD') ? 9 : 4));
      out(r.by('antebracoD'), 'rotZ', swing(7, 0.15));
      const bob: Key[] = [[c.from, 0]];
      for (let j = 0; j < n; j++) bob.push([c.from + (j + 0.5) * each, -long * 0.05 * c.force], [c.from + (j + 1) * each, 0]);
      out(r.by('corpo'), 'y', bob);
      out(r.by('pescoco') ?? r.by('cabeca'), 'rotZ', sway({ ...c }, 2.5 * c.force, step * 2, 0, 0.05));
      // Anda o quanto as pernas andam: o pé não escorrega.
      const stride = 2 * long * Math.sin((amp * Math.PI) / 180);
      out({ clip: r.root, role: '', pivot: [0, 0], tip: [0, 0] }, 'x', [[c.from, 0, 'linear'], [c.to, r.facing * stride * n]]);
      cloth(r, c, out);
      gaze(r, c, out);
    },
  },
  pastar: { can: (r) => !!r.by('pescoco'), write: (r, c, out) => graze(r, c, out, 1) },
  abaixar: {
    can: (r) => alone(r) && !!(r.by('pescoco') ?? r.by('cabeca')) && !r.quills.length,
    write: (r, c, out) => {
      if (r.by('pescoco')) return graze(r, c, out, 0.6);
      const head = r.by('cabeca')!;
      const keys: [Key[], Key[]] = [[[c.from, 0]], [[c.from, 0]]];
      const go = Math.min(0.8 / c.speed, (c.to - c.from) / 2.2);
      const lean = c.rnd() < 0.5 ? -1 : 1;
      for (const [i, v] of [lean * 5 * c.force, 26 * r.k * c.force].entries()) keys[i].push([c.from + go, v], [c.to - go, v], [c.to, 0]);
      out(head, 'rotZ', keys[0]);
      out(head, 'y', keys[1]);
    },
  },
  vento: {
    can: (r) => r.all(/^(folha|copa|chama)/).length > 0,
    write: (r, c, out) => {
      // Os pedaços da copa balançam juntos, em volta do mesmo ponto: cada um no seu ritmo, eles se descolam e abre fresta.
      const top = r.all(/^copa/);
      const mid = [0, 1].map((n) => top.reduce((v, q) => v + q.pivot[n], 0) / Math.max(1, top.length));
      const turn = sway(c, 1.1 * c.force, 4.2 / c.speed, 0);
      top.forEach((q) => {
        const [dx, dy] = [((q.pivot[0] - mid[0]) * Math.PI) / 180, ((q.pivot[1] - mid[1]) * Math.PI) / 180];
        out(q, 'rotZ', turn);
        out(q, 'x', turn.map(([t, v, e]): Key => [t, -v * dy, e]));
        out(q, 'y', turn.map(([t, v, e]): Key => [t, v * dx, e]));
      });
      r.all(/^(folha|chama)/).forEach((q, i) => out(q, 'rotZ', sway(c, 4.5 * c.force, 2.6 / c.speed, (i % 4) * 0.1)));
    },
  },
  passear: {
    can: (r) => !r.by('cabeca') && !r.all(/^(folha|copa|chama|agua|raio|luz)/).length,
    write: (r, c, out) => out({ clip: r.root, role: '', pivot: [0, 0], tip: [0, 0] }, 'x', [[c.from, 0, 'linear'], [c.to, 9 * c.force * c.speed * (c.to - c.from)]]),
  },
  voar: { can: (r) => r.quills.length > 0, write: (r, c, out) => fly(r, c, out) },
  correr: { can: (r) => r.all(/^agua/).length > 0, write: (r, c, out) => flow(r, c, out) },
  entrar: { can: (r) => !!r.by('batizado'), write: (r, c, out) => wadeIn(r, c, out) },
  batizar: { can: (r) => !!r.by('batizado'), write: (r, c, out) => baptize(r, c, out) },
  iluminar: { can: (r) => !!r.by('centelha'), write: (r, c, out) => fillWithLight(r, c, out) },
  olhar: { can: (r) => !!r.by('cabeca') && !r.by('pescoco') && !r.quills.length, write: (r, c, out) => lookUp(r, c, out) },
  abrir: { can: (r) => !!r.by('raio1'), write: (r, c, out) => openSky(r, c, out) },
  juntar: { can: (r) => r.all(/^luz\d/).length > 0, write: (r, c, out) => gather(r, c, out) },
  brilhar: { can: (r) => r.all(/^luz\d/).length > 0, write: (r, c, out) => shine(r, c, out) },
};

/** Para que lado o giro levanta este braço: para fora do corpo. */
const raise = (r: Rig, q: Part): 1 | -1 => ((r.by('corpo')?.pivot[0] ?? r.root.group!.x) > q.pivot[0] ? 1 : -1);

/** Levanta o rosto devagar, fica olhando e volta: o corpo respira. Na dupla do batismo, os dois olham. */
function lookUp(r: Rig, c: Ctx, out: Out): void {
  const go = Math.min(0.9 / c.speed, (c.to - c.from) * 0.3);
  const s = r.facing;
  [['', s], ['b_', -s]].forEach(([own, side], i) => {
    const head = r.by(`${own}cabeca`);
    if (!head) return;
    const t0 = c.from + i * 0.18;
    const up = -15 * Number(side) * c.force;
    const keys: Key[] = [[c.from, 0], [t0, 0], [t0 + go, up]];
    for (let t = t0 + go + 1.3, n = 0; t < c.to - 1; t += 1.3, n++) keys.push([t, up * (n % 2 ? 1 : 0.82)]);
    out(head, 'rotZ', [...keys, [c.to, up]]);
    const breath: Key[] = [[c.from, 1]];
    for (let t = c.from + 0.9 + i * 0.5, n = 0; t < c.to - 0.5; t += 1.6, n++) breath.push([t, n % 2 ? 1 : 1.009]);
    out(r.by(`${own}corpo`), 'scale', [...breath, [c.to, 1]]);
    if (own) out(r.by('b_corpoFrente'), 'scale', [...breath, [c.to, 1]]);
  });
  cloth(r, c, out);
  gaze(r, { ...c, rnd: dice(c.seed + 5) }, (part, prop, keys) => (prop === 'x' ? undefined : out(part, prop, keys)));
}

/** O pano e a ponta do cinto balançam atrasados, um pouco mais devagar. */
function cloth(r: Rig, c: Ctx, out: Out): void {
  out(r.by('manto'), 'rotZ', sway(c, 1.4 * c.force, 3.1 / c.speed, 0.12));
  out(r.by('faixa'), 'rotZ', sway(c, 1.9 * c.force, 2.3 / c.speed, 0.2));
}

/** A orelha mexe de vez em quando, rápido: duas batidinhas. Com `hang` (os giros do pescoço), ela pende para o chão enquanto ele desce. */
function flick(r: Rig, c: Ctx, out: Out, hang: Key[] = []): void {
  out(r.by('rabo'), 'rotZ', sway(c, 9 * c.force, 2.1 / c.speed, 0.15, 0.4));
  const ear = r.by('orelha');
  if (!ear) return;
  const s = (ear.tip[0] < 0 ? 1 : -1) * 16 * c.force;
  const keys: Key[] = [[c.from, 0]];
  for (let t = c.from + 0.6 + c.rnd() * 1.6; t < c.to - 0.7; t += (1.9 + c.rnd() * 2.6) / c.speed) keys.push([t, 0], [t + 0.1, s], [t + 0.2, s * 0.2], [t + 0.3, s * 0.8], [t + 0.5, 0]);
  keys.push([c.to, 0]);
  out(ear, 'rotZ', hang.length ? sum(keys, hang.map(([t, v]): Key => [t, -0.3 * v])) : keys);
}

/** Dois movimentos na mesma parte, somados. */
function sum(a: Key[], b: Key[]): Key[] {
  const curve = (k: Key[]) => ({ value: 0, keyframes: k.map(([t, v], i): Keyframe => ({ id: String(i), t, v, ease: 'easeInOut' })) });
  const [x, y] = [curve(a), curve(b)];
  return [...new Set([...a, ...b].map((k) => round(k[0])))].sort((p, q) => p - q).map((t): Key => [t, evalProp(x, t, 0) + evalProp(y, t, 0)]);
}

/**
 * Bate as asas. De lado, a asa que desce não gira no papel: ela fecha na altura até sumir de perfil e abre do outro lado. Cada
 * pena encolhe em volta da junta (a altura e o lugar juntos), e a ponta vai atrasada do braço, que é o que dá a maciez.
 */
function fly(r: Rig, c: Ctx, out: Out): void {
  const beat = 0.52 / c.speed;
  const n = Math.max(1, Math.round((c.to - c.from) / beat));
  const each = (c.to - c.from) / n;
  const long = Math.abs(r.by('asaPerto')?.tip[1] ?? 44 * r.k);
  // Quanto cada batida abre: nunca duas iguais.
  const size = Array.from({ length: n + 1 }, () => (0.9 + c.rnd() * 0.14) * Math.min(1.15, 0.45 + 0.55 * c.force));
  /** A abertura da asa (1 = toda para cima, 0 = de perfil, negativo = para baixo), de extremo a extremo, `late` de uma batida depois. */
  const beats = (top: number, low: number, late: number): Key[] => {
    const keys: Key[] = [[c.from, 1, 'easeIn']];
    for (let i = 0; i < n; i++) {
      const t = c.from + (i + late) * each;
      if (i || late) keys.push([t, r2(top * size[i]), 'easeIn']);
      // Desce em menos tempo do que sobe: é a batida que empurra o ar.
      keys.push([t + each * 0.22, 0, 'easeOut'], [t + each * 0.46, r2(-low * size[i]), 'easeIn'], [t + each * 0.74, 0, 'easeOut']);
    }
    return [...keys.filter(([t]) => t < c.to - 0.05), [c.to, 1]];
  };
  for (const side of ['Perto', 'Longe']) {
    const arm = r.by(`asa${side}`);
    const hand = r.by(`ponta${side}`);
    if (!arm) continue;
    const lag = side === 'Perto' ? 0 : 0.03;
    const open: [Part | undefined, Key[]][] = [[arm, beats(0.96, 0.7, lag)], [hand, beats(1, 0.92, lag + 0.1)]];
    for (const [part, keys] of open) {
      if (!part) continue;
      for (const q of r.quills.filter((x) => x.role === part.role)) {
        // A de baixo nasce fechada (altura 0); a de cima, aberta.
        const down = (q.clip.props.stretchY?.value ?? 1) === 0;
        const off = (q.clip.props.y?.value ?? 0) - part.pivot[1];
        const tall = keys.map(([t, v, e]): Key => [t, Math.max(0, down ? -v : v), e]);
        out(q, 'stretchY', tall.map(([t, v, e]): Key => [t, down ? v : v - 1, e]));
        out(q, 'y', tall.map(([t, v, e]): Key => [t, off * (v - 1), e]));
      }
    }
    // O punho vai com a ponta do braço.
    out(hand, 'y', open[0][1].map(([t, v, e]): Key => [t, long * (1 - v), e]));
  }
  // O corpo sobe quando a asa empurra o ar; a cabeça quase não sai do lugar, e o rabo acompanha atrasado.
  const lift = (amp: number, late: number): Key[] => [[c.from, 0], ...Array.from({ length: n }, (_, i): Key[] => [[c.from + (i + 0.1 + late) * each, amp * 0.5], [c.from + (i + 0.58 + late) * each, -amp * 0.5]]).flat().filter(([t]) => t < c.to - 0.05), [c.to, 0]];
  out(r.by('corpo'), 'y', lift(long * 0.16 * c.force, 0));
  out(r.by('cabeca'), 'y', lift(-long * 0.1 * c.force, 0));
  out(r.by('rabo'), 'rotZ', lift(5 * c.force * r.facing, 0.12));
}

/** Abaixa o pescoço (`reach` = 1: até o focinho chegar no chão), mastiga, levanta, olha e abaixa de novo. */
function graze(r: Rig, c: Ctx, out: Out, reach: number): void {
  const neck = r.by('pescoco')!;
  const head = r.by('cabeca');
  const s = r.facing;
  const DEG = Math.PI / 180;
  const ground = r.root.group!.y;
  // O focinho a partir da junta do pescoço, com a cabeça já virada para baixo.
  const bend = 5 * reach;
  const tipAt = (turn: number): number => {
    if (!head) return neck.pivot[1] + Math.hypot(...neck.tip) * Math.sin(turn * DEG);
    const [hx, hy] = [(head.pivot[0] - neck.pivot[0]) * s, head.pivot[1] - neck.pivot[1]];
    const rot = (x: number, y: number, a: number) => x * Math.sin(a * DEG) + y * Math.cos(a * DEG);
    return neck.pivot[1] + rot(hx, hy, turn) + rot(head.tip[0] * s, head.tip[1], turn + bend);
  };
  let down = 8;
  while (down < 68 && tipAt(down) < ground - 4 * r.k) down += 1;
  // O que ainda falta, o pescoço estica um pouco (o pelo tampa a emenda).
  const miss = Math.max(0, Math.min(34 * r.k, ground - 4 * r.k - tipAt(down)));
  down *= reach * (reach === 1 ? Math.min(1, c.force) : c.force);
  const [turn, drop, nose]: Key[][] = [[[c.from, 0]], [[c.from, 0]], [[c.from, 0]]];
  const go = 1.15 / c.speed;
  let t = c.from + c.rnd() * Math.min(2.4, (c.to - c.from) * 0.2);
  while (t + go * 2 + 0.6 < c.to) {
    const deep = reach === 1 ? 1 : 0.7 + c.rnd() * 0.6;
    const eat = Math.min((1.8 + c.rnd() * 3) / c.speed, c.to - t - go * 2);
    turn.push([t, 0], [t + go, down * deep * s]);
    drop.push([t, 0], [t + go, miss * reach]);
    nose.push([t, 0], [t + go, bend * s]);
    // Mastigando: puxões curtos do focinho, com o pescoço acompanhando de leve.
    const chew = 0.34 / c.speed;
    let i = 1;
    for (let q = t + go + chew; q < t + go + eat - chew * 0.5; q += chew, i++) {
      nose.push([q, (bend + (i % 2 ? -7 : 2) * c.force) * s]);
      if (i % 3 === 0) turn.push([q, (down * deep - 3.5 * c.force * reach) * s]);
      else if (i % 3 === 1) turn.push([q, down * deep * s]);
    }
    const up = t + go + eat;
    turn.push([up, down * deep * s], [up + go, 0]);
    drop.push([up, miss * reach], [up + go, 0]);
    nose.push([up, bend * s], [up + go * 0.9, 0]);
    t = up + go + (0.7 + c.rnd() * 1.5) / c.speed;
  }
  for (const k of [turn, drop, nose]) k.push([c.to, 0]);
  out(neck, 'rotZ', turn);
  out(neck, 'y', drop);
  out(head, 'rotZ', nose);
  out(r.by('corpo'), 'rotZ', turn.map(([a, v, e]): Key => [a, v * 0.05 * reach, e]));
  flick(r, c, out, turn);
}

// ---- a tela e a IA

/** Os movimentos que esta figura sabe fazer, na ordem dos botões. */
export function movesFor(p: Project, root: Clip | undefined): MoveId[] {
  if (!figureInfo(root)) return [];
  const r = rigOf(p, root as ShapeClip);
  return MOVE_IDS.filter((m) => MOVES[m].can(r));
}
export type MoveRun = MoveLook & { tag: string; move: MoveId; from: number; to: number };
/** Os movimentos que estão na figura, com o trecho de cada um (dos próprios pontos de animação). */
export function runsOf(p: Project, root: Clip): MoveRun[] {
  const info = figureInfo(root);
  if (!info) return [];
  const at = new Map<string, [number, number]>();
  const joints = jointsOf(p, root);
  for (const c of [root, ...joints, ...eyesOf(p, joints), ...quillsOf(p, joints).map((q) => q.clip)])
    for (const ap of Object.values(c.props))
      for (const k of ap.keyframes) {
        if (!moveOfTag(k.group)) continue;
        // Uma parte pode ter sido aparada: o tempo vale a partir do começo da figura.
        const t = k.t + c.start - root.start;
        const r = at.get(k.group!);
        if (r) [r[0], r[1]] = [Math.min(r[0], t), Math.max(r[1], t)];
        else at.set(k.group!, [t, t]);
      }
  return [...at].map(([tag, [from, to]]) => ({ tag, move: moveOfTag(tag)!, from: round(from), to: round(to), ...readLook(info.moves?.[tag]) })).sort((a, b) => a.from - b.from || a.tag.localeCompare(b.tag));
}

/** A fala das legendas em cima da figura (s desde o começo dela); undefined: não há legendas. */
function captionSpeech(p: Project, root: Clip): [number, number][] | undefined {
  const list = p.clips.filter((c) => c.kind === 'caption' && c.start < root.start + root.duration && c.start + c.duration > root.start);
  return list.length ? list.map((c): [number, number] => [c.start - root.start, c.start + c.duration - root.start]) : undefined;
}

export function moveErrors(p: Project, s: Record<string, unknown>): string[] {
  const out: string[] = [];
  const root = p.clips.find((c) => c.id === s.clipId);
  const info = figureInfo(root);
  if (!root || !info) return ['clipId: o grupo de uma figura (addFigure, ou um SVG com data-junta).'];
  if (s.move !== null && !MOVE_IDS.includes(s.move as MoveId)) out.push(`move: ${MOVE_IDS.join(', ')}, ou null para tirar.`);
  else if (s.move !== null && !movesFor(p, root).includes(s.move as MoveId)) out.push(`"${root.name}" não sabe ${MOVE_LABEL[s.move as MoveId].toLowerCase()}. Esta figura faz: ${movesFor(p, root).join(', ') || 'nenhum movimento pronto'}.`);
  const num = (k: string, a: number, b: number) => {
    const v = s[k];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < a || v > b)) out.push(`${k} vai de ${a} a ${Math.round(b * 1000) / 1000}.`);
  };
  num('from', 0, root.duration);
  num('to', 0, root.duration + EPS);
  num('force', ...FORCE);
  num('speed', ...SPEED);
  num('seed', 1, 999_999);
  const [from, to] = [typeof s.from === 'number' ? s.from : 0, typeof s.to === 'number' ? s.to : root.duration];
  if (s.move !== null && to - from < 0.5) out.push('O movimento precisa de pelo menos 0,5 s (de from a to).');
  if (s.speech !== undefined && s.speech !== null && !(Array.isArray(s.speech) && s.speech.every((x) => Array.isArray(x) && x.length === 2 && x.every((v) => typeof v === 'number' && Number.isFinite(v)) && x[1] > x[0]))) out.push('speech: [[começo, fim], ...] em segundos desde o começo da figura.');
  if (s.tag !== undefined && !runsOf(p, root).some((r) => r.tag === s.tag)) out.push(`tag: esta figura tem ${runsOf(p, root).map((r) => `"${r.tag}"`).join(', ') || 'nenhum movimento'}.`);
  return out;
}

const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** As camadas da figura com o movimento escrito nelas. */
export function moveOps(p: Project, s: MoveFigureSpec): Op[] {
  const root = p.clips.find((c) => c.id === s.clipId) as ShapeClip;
  const rig = rigOf(p, root);
  const info = figureInfo(root)!;
  const layers: Clip[] = [root, ...[...rig.parts, ...rig.eyes, ...rig.quills].map((q) => q.clip)];
  const next = new Map<string, Clip>();
  const edit = (c: Clip): Clip => {
    let got = next.get(c.id);
    if (!got) next.set(c.id, (got = structuredClone(c)));
    return got;
  };
  /** Tira pontos das etiquetas dos movimentos: os que `drop` aceita. */
  const strip = (drop: (k: Keyframe) => boolean) => {
    for (const c of layers)
      for (const name of Object.keys(c.props)) {
        if (!c.props[name].keyframes.some((k) => moveOfTag(k.group) && drop(k))) continue;
        const ap = edit(c).props[name];
        ap.keyframes = ap.keyframes.filter((k) => !(moveOfTag(k.group) && drop(k)));
      }
  };
  const moves = { ...info.moves };
  const had = s.tag ? runsOf(p, root).find((r) => r.tag === s.tag) : undefined;
  if (s.move === null) {
    strip((k) => !s.tag || k.group === s.tag);
    for (const t of Object.keys(moves)) if (!s.tag || t === s.tag) delete moves[t];
  } else {
    const look = readLook({ ...had, ...Object.fromEntries((['force', 'speed', 'seed', 'speech'] as const).flatMap((k) => (s[k] === undefined ? [] : [[k, s[k]]]))) });
    const from = round(s.from ?? had?.from ?? 0);
    const to = round(Math.min(root.duration, s.to ?? had?.to ?? root.duration));
    if (s.tag) strip((k) => k.group === s.tag);
    const used = new Set(runsOf(p, root).map((r) => r.tag).filter((t) => t !== s.tag));
    let tag: string = s.move;
    for (let n = 2; used.has(tag); n++) tag = `${s.move} ${n}`;
    // O mesmo movimento por cima de si mesmo, no mesmo trecho: é refazer, não um segundo.
    const ctx: Ctx = { ...look, from, to, rnd: dice(look.seed), speech: look.speech ?? (VOICED.has(s.move) && s.speech !== null ? captionSpeech(p, root) : undefined) };
    if (!VOICED.has(s.move)) delete look.speech;
    MOVES[s.move].write(rig, ctx, (part, prop, keys, cold) => {
      if (!part) return;
      const c = edit(part.clip);
      const ap: AnimProp = (c.props[prop] ??= { value: propDef(prop)!.default, keyframes: [] });
      const shift = root.start - c.start;
      const before = { value: ap.value, keyframes: [...ap.keyframes] };
      const [a, b] = [from + shift, to + shift];
      const kept = ap.keyframes.filter((k) => !moveOfTag(k.group) || k.t < a - EPS || k.t > b + EPS);
      // Nas pontas, continua de onde a parte já estava; sem nada antes, sai do repouso dela.
      const startsAt = kept.some((k) => k.t < a) ? evalProp(before, a, ap.value) : ap.value;
      const endsAt = kept.some((k) => k.t > b) ? evalProp(before, b, ap.value) : undefined;
      const own = tidy(keys, a, b, shift).map(([t, v, ease], i, all): Keyframe => {
        const val = prop === 'scale' ? ap.value * v : ap.value + v;
        const at = i === 0 && !(cold && !kept.some((k) => k.t < a)) ? startsAt : i === all.length - 1 && endsAt !== undefined ? endsAt : val;
        return { id: newId('kf'), t, v: prop === 'scale' ? r4(at) : r2(at), ease: ease ?? 'easeInOut', group: tag };
      });
      // Um ponto feito à mão manda no instante dele.
      ap.keyframes = sortedKeyframes([...kept, ...own.filter((k) => !kept.some((q) => Math.abs(q.t - k.t) < 0.02))]);
    });
    moves[tag] = look;
  }
  const top = edit(root) as ShapeClip;
  // Só os ajustes dos movimentos que ainda têm pontos.
  const left = new Set(layers.flatMap((c) => Object.values((next.get(c.id) ?? c).props).flatMap((ap) => ap.keyframes.map((k) => k.group))));
  const kept = Object.fromEntries(Object.entries(moves).filter(([t]) => left.has(t)));
  const figure: FigureInfo = { ...info, moves: kept };
  if (!Object.keys(kept).length) delete figure.moves;
  top.group = { ...top.group!, figure };
  return [...next.values()].map((clip): Op => ({ op: 'writeClip', clip }));
}

/** Em ordem, dentro do trecho, sem pontos grudados e sem pontos no meio de um valor parado. */
function tidy(keys: Key[], a: number, b: number, shift: number): Key[] {
  const out: Key[] = [];
  for (const [t, v, ease] of [...keys].map(([t, v, e], i) => ({ k: [t + shift, v, e] as Key, i })).sort((x, y) => x.k[0] - y.k[0] || x.i - y.i).map((x) => x.k)) {
    const at = round(Math.min(b, Math.max(a, t)));
    const last = out.at(-1);
    if (last && at - last[0] < 0.045) {
      if (at >= b - EPS) out[out.length - 1] = [at, v, ease];
      continue;
    }
    out.push([at, v, ease]);
  }
  return out.filter(([, v], i) => i === 0 || i === out.length - 1 || v !== out[i - 1][1] || v !== out[i + 1][1]);
}
