// Volume com a borda arredondada (solid.round): a frente desce até a lateral numa curva lisa, como a lataria de um carro
// ou a tela de um celular. Só contas (sem DOM nem WebGL): o src/renderer/scene3dPass.ts dá o contorno e desenha.
//
// O chanfro do ExtrudeGeometry empurra o contorno todo para dentro pela mesma medida, e com um raio grande o contorno se
// cruza (o arco da roda, o vão da letra). Aqui cada ponto do contorno anda para dentro só até o meio da peça (o centro
// da maior bola que encosta na borda ali): num raio maior que a peça, ela vira uma almofada, sem dobrar em si mesma.

export type Pt = readonly [number, number];
export interface RoundMesh {
  position: number[];
  normal: number[];
  /** Os triângulos da frente e das costas (o pedaço reto) e os da borda e da lateral. */
  face: number[];
  side: number[];
}

/** Degraus da curva, da lateral até a frente. */
const RINGS = 12;
/** Quina que vira menos que isto (radianos) é uma curva: a luz passa lisa por ela. */
const SMOOTH = 0.6;
/** Em quantos pedaços, no máximo, o contorno é dividido. */
const PIECES = 420;

interface Edge {
  x: number;
  y: number;
  /** Para dentro da peça. */
  nx: number;
  ny: number;
  /** Até onde dá para entrar (px). */
  room: number;
}

const far = (a: Pt, b: Pt): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-4;
const area = (l: readonly Pt[]) => l.reduce((s, [x, y], i) => s + x * l[(i + 1) % l.length][1] - l[(i + 1) % l.length][0] * y, 0) / 2;

/** Os pontos de um contorno com a direção de dentro. `hole`: é um furo. */
function edgeOf(raw: readonly Pt[], hole: boolean, step: number): Edge[] {
  let l = raw.filter((p, i) => far(p, raw[(i + 1) % raw.length]));
  if (l.length < 3) return [];
  // Com o de fora no sentido anti-horário (y para cima) e o furo no horário, a peça fica sempre à esquerda.
  if (area(l) > 0 === hole) l = [...l].reverse();
  const n = l.length;
  const normals = l.map(([x, y], i): Pt => {
    const [bx, by] = l[(i + 1) % n];
    const len = Math.hypot(bx - x, by - y);
    return [-(by - y) / len, (bx - x) / len];
  });
  const out: Edge[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y] = l[i];
    const a = normals[(i + n - 1) % n];
    const b = normals[i];
    const turn = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
    const put = (px: number, py: number, nx: number, ny: number, room: number) => out.push({ x: px, y: py, nx, ny, room });
    if (Math.abs(turn) < SMOOTH) {
      const len = Math.hypot(a[0] + b[0], a[1] + b[1]);
      put(x, y, (a[0] + b[0]) / len, (a[1] + b[1]) / len, Infinity);
    } else if (turn > 0) {
      // Quina para fora: os dois lados se encontram ali mesmo, com um vinco.
      put(x, y, a[0], a[1], 0);
      put(x, y, b[0], b[1], 0);
    } else {
      // Quina para dentro: a curva dá a volta nela.
      const parts = Math.ceil(-turn / 0.2);
      for (let k = 0; k <= parts; k++) {
        const g = (turn * k) / parts;
        put(x, y, a[0] * Math.cos(g) - a[1] * Math.sin(g), a[0] * Math.sin(g) + a[1] * Math.cos(g), Infinity);
      }
    }
    const [ex, ey] = l[(i + 1) % n];
    // Os pontos ficam às mesmas distâncias das duas pontas: na quina, os de um lado se juntam com os do outro no mesmo lugar.
    const len = Math.hypot(ex - x, ey - y);
    if (len <= step) continue;
    const half: number[] = [];
    for (let d = step; d < len / 2 - step / 4; d += step) half.push(d);
    for (const d of [...half, len / 2, ...half.reverse().map((v) => len - v)]) put(x + ((ex - x) * d) / len, y + ((ey - y) * d) / len, b[0], b[1], Infinity);
  }
  return out;
}

/** Tira do contorno os pontos repetidos e o que vai e volta pelo mesmo caminho (a quina, onde os dois lados se juntaram). */
function trimmed(loop: number[], at: (i: number) => Pt): number[] {
  const out: number[] = [];
  const push = (p: number) => {
    if (out.length && !far(at(p), at(out[out.length - 1]))) return;
    if (out.length > 1 && !far(at(p), at(out[out.length - 2]))) out.pop();
    else out.push(p);
  };
  loop.forEach(push);
  // O mesmo na emenda do fim com o começo.
  while (out.length > 2) {
    const n = out.length;
    if (!far(at(out[0]), at(out[n - 1]))) out.pop();
    else if (!far(at(out[1]), at(out[n - 1]))) out.splice(0, 1);
    else if (!far(at(out[0]), at(out[n - 2]))) out.pop();
    else break;
  }
  return out;
}

/**
 * Os triângulos de dentro usando todos os pontos da beirada: a triangulação pula os que estão no meio de um lado reto, e
 * entre um lado inteiro e o mesmo lado em pedaços a placa de vídeo deixa furinhos.
 */
function sewn(tris: number[][], loops: Pt[][]): number[][] {
  const used = new Set(tris.flat());
  const spot = loops.flatMap((l, k) => l.map((_, i) => ({ k, i })));
  const base = loops.map((_, k) => loops.slice(0, k).reduce((s, l) => s + l.length, 0));
  const all = loops.flat();
  /** Os pontos pulados entre `a` e `b`, seguindo o contorno. */
  const between = (a: number, b: number): number[] => {
    if (spot[a].k !== spot[b].k) return [];
    const { k, i } = spot[a];
    const n = loops[k].length;
    const len = Math.hypot(all[b][0] - all[a][0], all[b][1] - all[a][1]) || 1;
    const out: number[] = [];
    for (let j = 1; j < n; j++) {
      const at = base[k] + ((i + j) % n);
      if (at === b) return out;
      const off = ((all[b][0] - all[a][0]) * (all[at][1] - all[a][1]) - (all[b][1] - all[a][1]) * (all[at][0] - all[a][0])) / len;
      if (used.has(at) || Math.abs(off) > 0.01) return [];
      out.push(at);
    }
    return [];
  };
  const out: number[][] = [];
  const left = [...tris];
  while (left.length) {
    const t = left.pop()!;
    let cut = false;
    for (let i = 0; i < 3 && !cut; i++) {
      const [a, b, c] = [t[i], t[(i + 1) % 3], t[(i + 2) % 3]];
      const mid = between(a, b);
      const line = [a, ...(mid.length ? mid : between(b, a).reverse()), b];
      if (line.length < 3) continue;
      cut = true;
      // (Marcados: os pedaços novos não se dividem de novo no mesmo lado.)
      for (const m of line) used.add(m);
      for (let j = 0; j + 1 < line.length; j++) left.push([line[j], line[j + 1], c]);
    }
    if (!cut) out.push(t);
  }
  return out;
}

/**
 * A malha de uma peça (contorno de fora e furos, y para cima) com `depth` px de espessura para trás e a borda arredondada
 * com `radius` px, na frente e atrás. `triangulate`: os triângulos de um contorno com furos (índices seguidos).
 */
export function roundSolid(outer: readonly Pt[], holes: readonly (readonly Pt[])[], depth: number, radius: number, triangulate: (outer: Pt[], holes: Pt[][]) => number[][]): RoundMesh {
  const mesh: RoundMesh = { position: [], normal: [], face: [], side: [] };
  const size = [outer, ...holes].reduce((s, l) => s + l.reduce((q, [x, y], i) => q + Math.hypot(x - l[(i + 1) % l.length][0], y - l[(i + 1) % l.length][1]), 0), 0);
  if (!(size > 0)) return mesh;
  const loops = [edgeOf(outer, false, size / PIECES), ...holes.map((h) => edgeOf(h, true, size / PIECES))].filter((l) => l.length);
  const all = loops.flat();
  const r = Math.max(0.01, radius);
  const rz = Math.min(r, depth / 2);
  // Os pedaços do contorno: de `x`,`y` até `x + dx`,`y + dy`, com a direção de dentro (`mx`, `my`).
  const walls = loops.flatMap((l) =>
    l.flatMap((e, i) => {
      const q = l[(i + 1) % l.length];
      const [dx, dy] = [q.x - e.x, q.y - e.y];
      const len = Math.hypot(dx, dy);
      return len > 1e-4 ? [{ x: e.x, y: e.y, dx: dx / len, dy: dy / len, len, mx: -dy / len, my: dx / len }] : [];
    }),
  );
  for (const e of all) {
    if (!e.room) continue;
    // A maior bola que encosta na borda neste ponto e não passa de nenhum outro lugar dela: nem das pontas dos pedaços
    // nem do meio deles.
    let room = r;
    for (const w of walls) {
      const [px, py] = [w.x - e.x, w.y - e.y];
      const into = px * e.nx + py * e.ny;
      const d2 = px * px + py * py;
      if (into > 1e-3 * Math.sqrt(d2) && d2 < 2 * into * room) room = d2 / (2 * into);
      const away = -px * w.mx - py * w.my;
      const slant = 1 - (e.nx * w.mx + e.ny * w.my);
      if (away < 1e-4 || away >= room * slant) continue;
      const at = away / slant;
      const foot = (at * e.nx - px) * w.dx + (at * e.ny - py) * w.dy;
      if (foot > 0 && foot < w.len) room = at;
    }
    // (Um fio antes do meio: os dois lados não se cruzam, e o miolo é sempre um contorno que dá para preencher.)
    e.room = room < r ? room * 0.98 : r;
  }
  const add = (x: number, y: number, z: number, nx: number, ny: number, nz: number): number => {
    mesh.position.push(x, y, z);
    const len = Math.hypot(nx, ny, nz) || 1;
    mesh.normal.push(nx / len, ny / len, nz / len);
    return mesh.position.length / 3 - 1;
  };
  // `back`: a mesma curva do outro lado, virada para trás.
  const cap = (back: boolean): number[][] => {
    const s = back ? -1 : 1;
    const base = back ? -depth : 0;
    let first: number[][] = [];
    let last: number[][] = [];
    for (let j = 0; j <= RINGS; j++) {
      const angle = (j / RINGS) * (Math.PI / 2);
      const ring = loops.map((l) =>
        l.map((e) => {
          const into = Math.min(e.room, r * (1 - Math.cos(angle)));
          const c = 1 - into / r;
          const h = Math.sqrt(Math.max(0, 1 - c * c));
          // Quase plano vira plano na luz: dali saem triângulos compridos, e um fio de brilho atravessaria a frente toda.
          const lean = j === RINGS && c < 0.3 ? c * (c / 0.3) ** 2 : c;
          return add(e.x + e.nx * into, e.y + e.ny * into, base - s * rz * (1 - h), -e.nx * lean * rz, -e.ny * lean * rz, s * h * r);
        }),
      );
      if (j) join(last, ring, back);
      else first = ring;
      last = ring;
    }
    const at = (i: number): Pt => [mesh.position[i * 3], mesh.position[i * 3 + 1]];
    // Os pontos que se juntaram no meio da peça entram uma vez só.
    const kept = last.map((l) => trimmed(l, at));
    if (kept[0].length < 3) return first;
    const inner = kept.slice(1).filter((l) => l.length > 2);
    const flat = [kept[0], ...inner].flat();
    for (const [a, b, c] of sewn(triangulate(kept[0].map(at), inner.map((l) => l.map(at))), [kept[0], ...inner].map((l) => l.map(at)))) mesh.face.push(...(back ? [flat[c], flat[b], flat[a]] : [flat[a], flat[b], flat[c]]));
    return first;
  };
  /** Uma faixa entre dois anéis (o segundo mais para dentro, ou mais para trás com `flip`). */
  const join = (a: number[][], b: number[][], flip: boolean) =>
    a.forEach((l, k) =>
      l.forEach((p, i) => {
        const q = l[(i + 1) % l.length];
        const [p2, q2] = [b[k][i], b[k][(i + 1) % l.length]];
        mesh.side.push(...(flip ? [p, q2, q, p, p2, q2] : [p, q, q2, p, q2, p2]));
      }),
    );
  const front = cap(false);
  const behind = cap(true);
  // A lateral reta entre as duas curvas (a luz é a mesma da beirada delas).
  if (depth - rz * 2 > 1e-3) join(front, behind, true);
  return mesh;
}
