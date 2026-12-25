// Volume 3D de uma imagem (logo em PNG transparente): o contorno da parte visível
// da imagem vira a lateral de um objeto com espessura, como uma peça de acrílico
// recortada no formato do logo. Só contas (sem DOM nem WebGL): o
// src/renderer/scene3dPass.ts lê os pixels, chama daqui e desenha.
//
// - traceAlpha: os contornos onde a transparência cruza o meio (alfa 128), com os
//   furos (o miolo do "O"), já simplificados;
// - bleedColors: a cor da borda espalhada para fora, para a lateral sair com a
//   cor da beirada da imagem (sem a franja preta dos pixels transparentes);
// - sideWalls: a malha da lateral (posição, direção da luz e onde ler a cor).

/** Um contorno fechado: [x0, y0, x1, y1, ...] de 0 a 1 na imagem (y para baixo), com a parte visível à direita. */
export type Loop = number[];

export interface TraceOptions {
  /** Alfa (0-255) que separa o visível do transparente. */
  threshold?: number;
  /** Quanto o contorno simplificado pode se afastar do exato (pixels da imagem lida). */
  tolerance?: number;
  /** Contornos menores que isto (pixels²) são sujeira e saem. */
  minArea?: number;
  /** Teto de pontos somando todos os contornos (a simplificação aperta até caber). */
  maxPoints?: number;
}

/**
 * Os contornos da parte visível (alfa ≥ limite) de uma imagem `w`×`h`, pelo método dos quadradinhos (marching
 * squares) entre os centros dos pixels, com uma borda transparente em volta (tudo fecha). Andando no contorno, a parte
 * visível fica sempre à direita (com y para baixo): o de fora gira num sentido e o furo no outro.
 */
export function traceAlpha(alpha: ArrayLike<number>, w: number, h: number, opts: TraceOptions = {}): Loop[] {
  const T = opts.threshold ?? 128;
  const tol = opts.tolerance ?? 0.5;
  const minArea = opts.minArea ?? 6;
  const maxPoints = opts.maxPoints ?? 12000;
  if (w < 1 || h < 1) return [];
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= w || j >= h ? 0 : alpha[j * w + i]);
  const W2 = w + 2;
  // Ponto do contorno numa aresta entre duas amostras: a chave é a aresta (cada uma tem no máximo um ponto).
  const hKey = (i: number, j: number) => ((j + 1) * W2 + (i + 1)) * 2;
  const vKey = (i: number, j: number) => ((j + 1) * W2 + (i + 1)) * 2 + 1;
  const pts = new Map<number, [number, number]>();
  const cross = (a: number, b: number) => (a === b ? 0.5 : Math.min(1, Math.max(0, (T - a) / (b - a))));
  const hPoint = (i: number, j: number) => {
    const k = hKey(i, j);
    if (!pts.has(k)) pts.set(k, [i + 0.5 + cross(at(i, j), at(i + 1, j)), j + 0.5]);
    return k;
  };
  const vPoint = (i: number, j: number) => {
    const k = vKey(i, j);
    if (!pts.has(k)) pts.set(k, [i + 0.5, j + 0.5 + cross(at(i, j), at(i, j + 1))]);
    return k;
  };
  // Cada segmento vai de um ponto para o próximo: next[de] = para.
  const next = new Map<number, number>();
  for (let j = -1; j < h; j++) {
    for (let i = -1; i < w; i++) {
      const tl = at(i, j) >= T;
      const tr = at(i + 1, j) >= T;
      const br = at(i + 1, j + 1) >= T;
      const bl = at(i, j + 1) >= T;
      const idx = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const edgeKey = (e: Edge) => (e === 'T' ? hPoint(i, j) : e === 'B' ? hPoint(i, j + 1) : e === 'L' ? vPoint(i, j) : vPoint(i + 1, j));
      const centerIn = (at(i, j) + at(i + 1, j) + at(i + 1, j + 1) + at(i, j + 1)) / 4 >= T;
      for (const [from, to] of segmentsOf(idx, centerIn)) next.set(edgeKey(from), edgeKey(to));
    }
  }
  // Junta os segmentos em contornos fechados.
  const loops: number[][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const ring: number[] = [];
    let k: number | undefined = start;
    while (k !== undefined && !seen.has(k)) {
      seen.add(k);
      const p = pts.get(k)!;
      ring.push(p[0], p[1]);
      k = next.get(k);
    }
    if (ring.length >= 6 && Math.abs(signedArea(ring)) >= minArea) loops.push(ring);
  }
  // Simplifica até caber no teto de pontos (no máximo 4 px de desvio); se ainda passar, ficam os contornos maiores.
  let t = tol;
  const count = (ls: number[][]) => ls.reduce((s, l) => s + l.length / 2, 0);
  let out = loops.map((l) => simplifyLoop(l, t));
  while (count(out) > maxPoints && t < 4) {
    t *= 1.5;
    out = loops.map((l) => simplifyLoop(l, t));
  }
  if (count(out) > maxPoints) {
    const kept: number[][] = [];
    let total = 0;
    for (const l of [...out].sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))) {
      if (total + l.length / 2 > maxPoints) continue;
      kept.push(l);
      total += l.length / 2;
    }
    out = kept;
  }
  return out.filter((l) => l.length >= 6).map((l) => l.map((v, i) => (i % 2 ? v / h : v / w)));
}

type Edge = 'T' | 'R' | 'B' | 'L';

/**
 * Os segmentos de um quadradinho, já no sentido certo (a parte visível à direita de quem anda, com y para baixo). As
 * arestas: T em cima, R à direita, B embaixo, L à esquerda; os cantos visíveis: 8 em cima à esquerda, 4 em cima à
 * direita, 2 embaixo à direita, 1 embaixo à esquerda. Na sela (5 e 10) decide o meio do quadradinho.
 */
function segmentsOf(idx: number, centerIn: boolean): [Edge, Edge][] {
  switch (idx) {
    case 1:
      return [['L', 'B']];
    case 2:
      return [['B', 'R']];
    case 3:
      return [['L', 'R']];
    case 4:
      return [['R', 'T']];
    case 5:
      return centerIn
        ? [
            ['L', 'T'],
            ['R', 'B'],
          ]
        : [
            ['R', 'T'],
            ['L', 'B'],
          ];
    case 6:
      return [['B', 'T']];
    case 7:
      return [['L', 'T']];
    case 8:
      return [['T', 'L']];
    case 9:
      return [['T', 'B']];
    case 10:
      return centerIn
        ? [
            ['T', 'R'],
            ['B', 'L'],
          ]
        : [
            ['T', 'L'],
            ['B', 'R'],
          ];
    case 11:
      return [['T', 'R']];
    case 12:
      return [['R', 'L']];
    case 13:
      return [['R', 'B']];
    case 14:
      return [['B', 'L']];
    default:
      return [];
  }
}

/** Área com sinal de um contorno [x0, y0, ...] (positiva quando gira no sentido horário com y para baixo). */
export function signedArea(l: number[]): number {
  let a = 0;
  const n = l.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += l[j * 2] * l[i * 2 + 1] - l[i * 2] * l[j * 2 + 1];
  return a / 2;
}

/** Douglas-Peucker num contorno fechado: começa nos dois pontos mais distantes entre si. */
function simplifyLoop(l: number[], tol: number): number[] {
  const n = l.length / 2;
  if (n <= 4) return l;
  let far = 0;
  let best = -1;
  for (let i = 1; i < n; i++) {
    const d = (l[i * 2] - l[0]) ** 2 + (l[i * 2 + 1] - l[1]) ** 2;
    if (d > best) (best = d), (far = i);
  }
  const keep = new Uint8Array(n);
  keep[0] = keep[far] = 1;
  // O ponto mais longe do segmento a-b (b pode ser n: o ponto 0 de novo, fechando o contorno).
  const worstOf = (a: number, b: number): [number, number] => {
    const ax = l[a * 2];
    const ay = l[a * 2 + 1];
    const dx = l[(b % n) * 2] - ax;
    const dy = l[(b % n) * 2 + 1] - ay;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let wi = -1;
    for (let i = a + 1; i < b; i++) {
      const px = l[i * 2] - ax;
      const py = l[i * 2 + 1] - ay;
      const d = len2 ? (px * dy - py * dx) ** 2 / len2 : px * px + py * py;
      if (d > worst) (worst = d), (wi = i);
    }
    return [wi, worst];
  };
  const stack: [number, number][] = [];
  // As duas metades guardam sempre o ponto mais longe: o contorno nunca vira uma linha.
  for (const [a, b] of [
    [0, far],
    [far, n],
  ]) {
    const [wi] = worstOf(a, b);
    if (wi < 0) continue;
    keep[wi] = 1;
    stack.push([a, wi], [wi, b]);
  }
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [wi, worst] = worstOf(a, b);
    if (wi >= 0 && worst > t2) {
      keep[wi] = 1;
      stack.push([a, wi], [wi, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(l[i * 2], l[i * 2 + 1]);
  return out;
}

/**
 * Espalha a cor da parte visível (alfa ≥ `threshold`) para os pixels transparentes, pelo vizinho visível mais perto
 * (busca em largura), e deixa tudo opaco. A lateral lê a cor bem na beirada: sem isto, pegaria o preto (ou o lixo) que
 * os PNG guardam embaixo do transparente. Sem nenhum pixel visível, tudo cinza. `reach`: até quantos pixels espalhar
 * (a lateral só lê na beirada; num texto que muda a cada quadro, encher a imagem toda é tempo jogado fora).
 */
export function bleedColors(rgba: Uint8ClampedArray, w: number, h: number, threshold = 160, reach = Infinity): void {
  const n = w * h;
  const known = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++)
    if (rgba[i * 4 + 3] >= threshold) {
      known[i] = 1;
      queue[tail++] = i;
    }
  if (!tail) {
    for (let i = 0; i < n; i++) rgba.set([128, 128, 128, 255], i * 4);
    return;
  }
  // `ring`: onde acaba a volta de agora na fila (cada volta anda um pixel para fora).
  for (let step = 0, ring = tail; head < tail; ) {
    if (head === ring) ((ring = tail), step++);
    if (step >= reach) break;
    const p = queue[head++];
    const x = p % w;
    const y = (p - x) / w;
    const visit = (q: number) => {
      if (known[q]) return;
      known[q] = 1;
      rgba[q * 4] = rgba[p * 4];
      rgba[q * 4 + 1] = rgba[p * 4 + 1];
      rgba[q * 4 + 2] = rgba[p * 4 + 2];
      queue[tail++] = q;
    };
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (y > 0) visit(p - w);
    if (y < h - 1) visit(p + w);
  }
  for (let i = 0; i < n; i++) rgba[i * 4 + 3] = 255;
}

export interface WallMesh {
  /** Triângulos soltos (3 números por vértice). */
  position: Float32Array;
  normal: Float32Array;
  /** Onde a lateral lê a cor na imagem (a da beirada, igual em toda a espessura). */
  uv: Float32Array;
}

/** Ângulo a partir do qual a quina fica marcada (abaixo dele a lateral é lisa, como numa curva). */
const CREASE = Math.cos((40 * Math.PI) / 180);

/**
 * A lateral de uma imagem `w`×`h` (pixels do projeto, centrada na origem, y para cima) com os contornos `loops`, de
 * z = 0 (a frente, onde fica a imagem) até z = −`depth`. Cada parede olha para fora da parte visível (para dentro do
 * furo, num furo), com as faces na ordem certa para a placa de vídeo descartar as de trás.
 */
export function sideWalls(loops: Loop[], w: number, h: number, depth: number): WallMesh {
  const total = loops.reduce((s, l) => s + l.length / 2, 0);
  const position = new Float32Array(total * 18);
  const normal = new Float32Array(total * 18);
  const uv = new Float32Array(total * 12);
  let o = 0;
  let u = 0;
  for (const l of loops) {
    const n = l.length / 2;
    const X = (i: number) => (l[((i + n) % n) * 2] - 0.5) * w;
    const Y = (i: number) => (0.5 - l[((i + n) % n) * 2 + 1]) * h;
    // A normal de cada parede: à esquerda de quem anda (a parte visível continua à direita, é o mesmo desenho).
    const en: number[] = [];
    for (let i = 0; i < n; i++) {
      const dx = X(i + 1) - X(i);
      const dy = Y(i + 1) - Y(i);
      const len = Math.hypot(dx, dy) || 1;
      en.push(-dy / len, dx / len);
    }
    const vn = (i: number, own: number): [number, number] => {
      // Normal no ponto i para a parede `own`: lisa (média com a vizinha) se a quina é suave.
      const a = ((i - 1 + n) % n) * 2;
      const b = (i % n) * 2;
      const dot = en[a] * en[b] + en[a + 1] * en[b + 1];
      if (dot < CREASE) return [en[own * 2], en[own * 2 + 1]];
      const x = en[a] + en[b];
      const y = en[a + 1] + en[b + 1];
      const len = Math.hypot(x, y) || 1;
      return [x / len, y / len];
    };
    for (let i = 0; i < n; i++) {
      const ax = X(i);
      const ay = Y(i);
      const bx = X(i + 1);
      const by = Y(i + 1);
      const na = vn(i, i);
      const nb = vn(i + 1, i);
      const ua = [l[i * 2], 1 - l[i * 2 + 1]];
      const j = ((i + 1) % n) * 2;
      const ub = [l[j], 1 - l[j + 1]];
      // A0 = (a, 0), A1 = (a, −depth), B1, B0: triângulos A0 B0 B1 e A0 B1 A1 (vistos de fora, no sentido anti-horário).
      const verts: [number, number, number, [number, number], number[]][] = [
        [ax, ay, 0, na, ua],
        [bx, by, 0, nb, ub],
        [bx, by, -depth, nb, ub],
        [ax, ay, 0, na, ua],
        [bx, by, -depth, nb, ub],
        [ax, ay, -depth, na, ua],
      ];
      for (const [x, y, z, nn, t] of verts) {
        position[o] = x;
        position[o + 1] = y;
        position[o + 2] = z;
        normal[o] = nn[0];
        normal[o + 1] = nn[1];
        normal[o + 2] = 0;
        o += 3;
        uv[u++] = t[0];
        uv[u++] = t[1];
      }
    }
  }
  return { position, normal, uv };
}
