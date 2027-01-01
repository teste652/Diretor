// Prender no 3D do vídeo: uma camada (título, imagem ou forma) vira parte de um objeto do vídeo, como um letreiro
// aparafusado num carro. A câmera do vídeo gira em volta e a perspectiva da camada muda junto, sem keyframe nenhum.
//
// O 3D do objeto vem do src/core/solve3d.ts (uma matriz por quadro do arquivo). Aqui fica o lugar da camada no objeto
// (`base`) e a conta que leva esse lugar para o espaço 3D do Diretor em cada instante: a imagem bate com o vídeo com
// qualquer zoom e posição do clipe, porque a conta usa os dele naquele instante. Mudar o zoom do vídeo depois não
// solta a camada.
//
// Eixos da superfície: x para a direita e y para baixo (px do projeto no quadro marcado), z saindo dela para quem olha.
// As propriedades da camada (x, y, z, giro, tamanho) contam a partir do ponto preso, nesses eixos.

import { type Clip, type MediaItem, type Project, type VideoClip, findClip, in3D } from './model';
import { evalClipProp, flatTurn } from './properties';
import { sourceEnd, toSource, toTimeline } from './speed';
import { coversFrame, SHOWN_SLACK } from './time';
import { renewCorners } from './cornerLens';
import { median, triangulate } from './solve3d';

/** O 3D de um objeto (ou o plano de uma coisa plana), quadro a quadro. */
export interface SceneSolve {
  id: string;
  mediaId: string;
  /** "object": o 3D de verdade; "plane": uma coisa plana (espelho, placa, tela). */
  kind: 'object' | 'plane' | 'surface';
  /** Tempo de cada quadro no arquivo (s): um quadro vale do tempo dele até o do próximo. */
  t: number[];
  /** Matriz 3×4 (linhas primeiro) de cada quadro: do objeto para a imagem, em larguras do vídeo a partir do meio dele. */
  m: number[][];
  /** Lente, em larguras do vídeo. */
  focal: number;
  /** Quadro marcado (s, no arquivo). */
  t0: number;
  /** Erro típico, em px do arquivo. */
  miss: number;
  /** Quanto a câmera gira em volta (graus). */
  orbit: number;
  /**
   * Os 4 cantos vieram prontos, quadro a quadro (src/core/cornerTrack.ts): largura e altura do retângulo que os cantos
   * mostram, em larguras do vídeo, com o meio na origem da superfície.
   */
  corners?: [number, number];
  /**
   * Com os cantos, a curva de cada quadro: [x do começo, x do fim, altura], em larguras do vídeo a partir do meio dele.
   * Depois da perspectiva, cada coluna da imagem sobe altura·4u(1−u), com as letras em pé.
   */
  line?: ([number, number, number] | null)[];
  /** O quadro do vídeo inteiro: nada se mexe dentro dele (a camada só acompanha o zoom, a posição e o giro do clipe). */
  frame?: boolean;
  /** Só no "surface": o meio do pedaço no quadro marcado (larguras do vídeo) e onde a cena muda ou ele some (s, no arquivo). */
  center?: [number, number];
  /** Só ao seguir uma borda reta (src/core/edgeLine.ts): as duas pontas marcadas, na mesma medida do meio. */
  edge?: [[number, number], [number, number]];
  cutBefore?: number;
  cutAfter?: number;
  lostBefore?: number;
  lostAfter?: number;
}

/** O 3D com os pontos achados no objeto: só nesta sessão (servem para achar a distância de um lugar marcado). */
export interface SolveData extends SceneSolve {
  /** [x, y, z, primeiro quadro, último quadro] de cada ponto. */
  points: number[][];
  /** Só no "surface": a semelhança de cada quadro (0 a 1). */
  like?: number[];
}

/** Os 3D prontos nesta sessão (a interface põe aqui; a operação glue3d lê daqui). */
export const solveStore = new Map<string, SolveData>();

/** Pontos marcados na tela, num instante da linha do tempo: px do projeto a partir do canto de cima à esquerda. */
export interface GlueMark {
  time: number;
  points: [number, number][];
}

/** Aparecer só dentro da superfície marcada (o vidro do espelho, a tela da TV). */
export interface GlueInside {
  /** Cantos arredondados e borda suave (px). */
  radius: number;
  feather: number;
}

export interface ClipGlue {
  solve: SceneSolve;
  /** O vídeo em que a camada está presa (dividido, vale o pedaço do mesmo arquivo que estiver na agulha). */
  videoId: string;
  /** Lugar no objeto, 3×4 (linhas primeiro): os eixos x, y e z da superfície e o ponto preso. */
  base: number[];
  /** O quadro marcado (s, no arquivo): nele, 1 px da camada é 1 px na tela. */
  ref: number;
  /** Quanto a camada vira com o objeto: 100 = colada de verdade; 0 = sempre com o ângulo do quadro marcado. */
  turn: number;
  /** Quanto ela cresce e encolhe com a distância: 100 = colada de verdade; 0 = sempre do mesmo tamanho. */
  size: number;
  /** O que foi marcado (1 ponto, 2 de uma linha ou 4 cantos), nos eixos da superfície (px). */
  spots: [number, number][];
  /** A camada só aparece dentro dos 4 cantos. */
  inside?: GlueInside;
  /**
   * O que foi marcado em cada quadro (para corrigir depois): o tempo no arquivo e os pontos em larguras do vídeo a
   * partir do meio dele. Assim o zoom do vídeo pode mudar sem estragar as marcas.
   */
  marks: { src: number; points: [number, number][] }[];
}

type M34 = number[];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Índice do quadro na tela no instante `src` do arquivo: o último que começa até ele (a regra do <video>). */
export function frameIndex(s: Pick<SceneSolve, 't'>, src: number): number {
  let lo = 0;
  let hi = s.t.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s.t[mid] <= src + SHOWN_SLACK) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * O quadro do 3D para o instante `src` do arquivo; `shown`: é o tempo do quadro que o <video> mostra. Os cantos prontos
 * têm um valor por quadro do PROJETO, que cai um pouco depois do começo do quadro do vídeo: vale o primeiro a partir
 * dele (o de antes seria do quadro anterior).
 */
function solveFrame(s: SceneSolve, src: number, shown: boolean): number {
  const i = frameIndex(s, src);
  return shown && s.corners && s.t[i] < src - 1e-4 ? Math.min(s.t.length - 1, i + 1) : i;
}

/** O vídeo que segura a camada no instante `t`: o marcado, ou outro pedaço do mesmo arquivo que esteja na agulha. */
export function glueVideo(p: Project, g: { solve: SceneSolve; videoId: string }, t: number): VideoClip | null {
  const on = (c: Clip) => coversFrame(c, t);
  const own = findClip(p, g.videoId);
  const v = own?.kind === 'video' && own.mediaId === g.solve.mediaId ? own : null;
  if (v && on(v)) return v;
  const other = p.clips.find((c): c is VideoClip => c.kind === 'video' && c.mediaId === g.solve.mediaId && !in3D(c) && on(c));
  return other ?? v;
}

/** Como o vídeo está na tela: a largura e a altura, onde o meio dele fica (a partir do meio do quadro, px do projeto) e o giro. */
export interface VideoPlace {
  w: number;
  h: number;
  x: number;
  y: number;
  cos: number;
  sin: number;
}

export function videoPlace(p: Project, v: VideoClip, t: number): VideoPlace | null {
  const m = p.media.find((x) => x.id === v.mediaId) as MediaItem | undefined;
  if (!m || !(m.width > 0) || !(m.height > 0)) return null;
  const k = Math.min(p.settings.width / m.width, p.settings.height / m.height) * evalClipProp(v, 'scale', t);
  const a = (flatTurn(v, t) * Math.PI) / 180;
  return { w: m.width * k, h: m.height * k, x: evalClipProp(v, 'x', t), y: evalClipProp(v, 'y', t), cos: Math.cos(a), sin: Math.sin(a) };
}

/** Do quadro do projeto (px, do canto de cima à esquerda) para o vídeo, em larguras dele a partir do meio. */
export function toVideo(p: Project, q: VideoPlace, [x, y]: readonly [number, number]): [number, number] {
  const dx = x - p.settings.width / 2 - q.x;
  const dy = y - p.settings.height / 2 - q.y;
  return [(q.cos * dx + q.sin * dy) / q.w, (q.cos * dy - q.sin * dx) / q.w];
}

/** O contrário. */
export function fromVideo(p: Project, q: VideoPlace, [x, y]: readonly [number, number]): [number, number] {
  return [p.settings.width / 2 + q.x + (q.cos * x - q.sin * y) * q.w, p.settings.height / 2 + q.y + (q.sin * x + q.cos * y) * q.w];
}

/** Uma área marcada na tela (px do projeto) no instante `t`, em frações do quadro do vídeo. */
export function areaOnVideo(p: Project, v: VideoClip, area: [number, number][], t: number): [number, number][] | null {
  const q = videoPlace(p, v, t);
  if (!q) return null;
  return area.map((c) => {
    const [x, y] = toVideo(p, q, c);
    return [round6(x + 0.5), round6((y * q.w) / q.h + 0.5)];
  });
}

/** O contrário: uma área em frações do quadro do vídeo, em px do projeto no instante `t`. */
export function areaOnScreen(p: Project, v: VideoClip, area: readonly [number, number][], t: number): [number, number][] | null {
  const q = videoPlace(p, v, t);
  return q && area.map(([x, y]) => fromVideo(p, q, [x - 0.5, ((y - 0.5) * q.h) / q.w]));
}

/** O pedaço do vídeo em que o instante `src` do arquivo aparece, e quando (s da linha do tempo). null: foi cortado. */
export function glueTime(p: Project, g: ClipGlue, src: number): { video: VideoClip; time: number } | null {
  const has = (c: Clip): c is VideoClip => c.kind === 'video' && c.mediaId === g.solve.mediaId && !c.freeze && !in3D(c) && src >= c.in - 1e-3 && src <= sourceEnd(c) + 1e-3;
  const own = findClip(p, g.videoId);
  const video = own && has(own) ? own : p.clips.find(has);
  return video ? { video, time: clamp(toTimeline(video, src), video.start, video.start + video.duration) } : null;
}

/** O que foi marcado, em px do projeto e na linha do tempo de agora (o que caiu num pedaço cortado fica de fora). */
export function glueMarks(p: Project, g: ClipGlue): GlueMark[] {
  return g.marks.flatMap(({ src, points }) => {
    const at = glueTime(p, g, src);
    const place = at && videoPlace(p, at.video, at.time);
    if (!place) return [];
    return [{ time: at.time, points: points.map((q) => fromVideo(p, place, q).map(round2) as [number, number]) }];
  });
}

/** Os lugares marcados no espaço do objeto (sem a lista de pontos do 3D, dizem a distância dos lugares perto). */
export function gluePoints(g: ClipGlue): number[][] {
  const b = g.base;
  return g.spots.map(([x, y]) => [0, 1, 2].map((r) => b[r * 4] * x + b[r * 4 + 1] * y + b[r * 4 + 3]));
}

/** P·B: a matriz 3×4 `P` vezes a 3×4 `B` (com a linha 0 0 0 1). */
function chain(P: M34, B: M34): M34 {
  const o = new Array<number>(12);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 4; c++) o[r * 4 + c] = P[r * 4] * B[c] + P[r * 4 + 1] * B[4 + c] + P[r * 4 + 2] * B[8 + c] + (c === 3 ? P[r * 4 + 3] : 0);
  return o;
}

// ---------- giros ----------

const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: number[]) => {
  const n = Math.hypot(a[0], a[1], a[2]) || 1;
  return a.map((v) => v / n);
};

/** Os eixos (colunas) de uma matriz de giro, a partir de dois vetores quase perpendiculares. */
function axes(x: number[], y: number[]): number[][] {
  const a = unit(x);
  const d = dot(a, y);
  const b = unit(y.map((v, i) => v - d * a[i]));
  return [a, b, cross(a, b)];
}

/** Giro no meio do caminho entre `A` e `B` (colunas), por `k` de 0 a 1. */
function between(A: number[][], B: number[][], k: number): number[][] {
  // D = B·Aᵀ: o giro que leva A em B; anda só uma parte dele.
  const D = [0, 1, 2].map((r) => [0, 1, 2].map((c) => A[0][c] * B[0][r] + A[1][c] * B[1][r] + A[2][c] * B[2][r]));
  const cos = clamp((D[0][0] + D[1][1] + D[2][2] - 1) / 2, -1, 1);
  const ang = Math.acos(cos);
  let ax = [D[2][1] - D[1][2], D[0][2] - D[2][0], D[1][0] - D[0][1]];
  if (Math.hypot(...ax) < 1e-9) {
    if (cos > 0) return B;
    ax = A[1];
  }
  const u = unit(ax);
  const a = ang * k;
  const s = Math.sin(a);
  const c = Math.cos(a);
  return A.map((v) => {
    const w = cross(u, v);
    const d = dot(u, v) * (1 - c);
    return v.map((q, i) => q * c + w[i] * s + u[i] * d);
  });
}

const col = (Q: M34, c: number, f: number) => [Q[c] / f, Q[4 + c] / f, Q[8 + c]];

/** A superfície vista no quadro `i` (3×4, em larguras do vídeo), já com o Virar junto e o Tamanho junto. */
export function glueView(g: ClipGlue, i: number): M34 {
  const Q = chain(g.solve.m[i], g.base);
  if (g.turn >= 100 && g.size >= 100) return Q;
  const R = chain(g.solve.m[frameIndex(g.solve, g.ref)], g.base);
  const f = g.solve.focal;
  let X = [col(Q, 0, f), col(Q, 1, f), col(Q, 2, f)];
  if (g.turn < 100) {
    const ref = [col(R, 0, f), col(R, 1, f)];
    const len = Math.sqrt(Math.hypot(...X[0]) * Math.hypot(...X[1]));
    // z para quem olha: x × y aponta para dentro da tela (y para baixo), então o sinal troca.
    X = between(axes(ref[0], ref[1]), axes(X[0], X[1]), g.turn / 100).map((v, k) => v.map((q) => q * len * (k === 2 ? -1 : 1)));
  }
  const d = Q[11];
  const d0 = R[11];
  const k = d > 1e-9 && d0 > 1e-9 ? (d / d0) ** (1 - clamp(g.size, 0, 100) / 100) : 1;
  return [0, 1, 2].flatMap((r) => [...X.map((v) => v[r] * k * (r < 2 ? f : 1)), Q[r * 4 + 3]]);
}

function frameAt(g: ClipGlue, v: VideoClip, at: number, shown?: (v: VideoClip) => number | null): number {
  const live = shown?.(v) ?? null;
  return solveFrame(g.solve, live ?? clamp(toSource(v, at), v.in, sourceEnd(v)), live !== null);
}

/** A curva da linha neste instante (só dos cantos prontos): x do começo e do fim e a altura, em px do projeto. */
export function glueLine(p: Project, g: ClipGlue, t: number, shown?: (v: VideoClip) => number | null): [number, number, number] | null {
  const v = g.solve.line ? glueVideo(p, g, t) : null;
  const at = v && clamp(t, v.start, v.start + v.duration);
  const place = v && videoPlace(p, v, at!);
  const l = place && g.solve.line![frameAt(g, v, at!, shown)];
  if (!l) return null;
  const x = (q: number) => p.settings.width / 2 + place.x + q * place.w;
  return [x(l[0]), x(l[1]), l[2] * place.w];
}

/**
 * A matriz (4×4 em colunas, eixos do three.js) da superfície na frente da câmera do Diretor, com `focal` px de lente e
 * o plano do quadro à distância `D`. `shown`: o tempo no arquivo do quadro que está na tela (a prévia tocando pode
 * estar um quadro atrás do relógio); sem ele, o do instante `t`. null: o vídeo saiu do projeto.
 */
export function glueCameraMatrix(p: Project, g: ClipGlue, t: number, focal: number, D: number, shown?: (v: VideoClip) => number | null): number[] | null {
  const v = glueVideo(p, g, t);
  if (!v || !g.solve.m.length) return null;
  const at = clamp(t, v.start, v.start + v.duration);
  const place = videoPlace(p, v, at);
  if (!place) return null;
  const Q = glueView(g, frameAt(g, v, at, shown));
  // Sempre a mesma escala de profundidade: no quadro marcado, o ponto preso fica no plano do quadro.
  const d0 = chain(g.solve.m[frameIndex(g.solve, g.ref)], g.base)[11];
  const k = D / (d0 > 1e-9 ? d0 : 1);
  const kx = k / focal;
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) {
    // A camada é desenhada com y para cima: o eixo y troca de sinal.
    const s = c === 1 ? -1 : 1;
    const w = Q[8 + c];
    out[c * 4] = s * kx * (place.w * (place.cos * Q[c] - place.sin * Q[4 + c]) + place.x * w);
    out[c * 4 + 1] = -s * kx * (place.w * (place.sin * Q[c] + place.cos * Q[4 + c]) + place.y * w);
    out[c * 4 + 2] = -s * k * w;
  }
  out[15] = 1;
  return out;
}

// ---------- achar o lugar da camada no objeto ----------

interface View {
  i: number;
  /** Os pontos marcados, em larguras do vídeo a partir do meio dele. */
  pts: [number, number][];
}

/** Onde o ponto marcado fica no objeto, e se foi por mais de um quadro (exato) ou pela distância dos pontos perto. */
function locate(s: SolveData, views: View[], n: number): { X: number[]; miss: number; exact: boolean } | null {
  const at = views.filter((v) => v.pts[n]);
  if (!at.length) return null;
  const { focal: f } = s;
  const look = ({ i, pts }: View) => {
    const m = s.m[i];
    return { R: [m[0] / f, m[1] / f, m[2] / f, m[4] / f, m[5] / f, m[6] / f, m[8], m[9], m[10]], t: [m[3] / f, m[7] / f, m[11]], f, u: pts[n][0], v: pts[n][1] };
  };
  const project = (X: number[], i: number) => {
    const m = s.m[i];
    const w = m[8] * X[0] + m[9] * X[1] + m[10] * X[2] + m[11];
    return [(m[0] * X[0] + m[1] * X[1] + m[2] * X[2] + m[3]) / w, (m[4] * X[0] + m[5] * X[1] + m[6] * X[2] + m[7]) / w, w];
  };
  if (s.kind === 'plane') {
    // Numa coisa plana, cada marca já diz o lugar; várias, a média.
    const all = at.map(({ i, pts }) => {
      const m = s.m[i];
      const [u, v] = pts[n];
      const a = m[0] - u * m[8];
      const b = m[1] - u * m[9];
      const c = m[4] - v * m[8];
      const d = m[5] - v * m[9];
      const e = u * m[11] - m[3];
      const g = v * m[11] - m[7];
      const det = a * d - b * c;
      return [(e * d - b * g) / det, (a * g - e * c) / det, 0];
    });
    const X = [0, 1, 2].map((k) => all.reduce((q, w) => q + w[k], 0) / all.length);
    return { X, miss: Math.max(...at.map((v) => Math.hypot(project(X, v.i)[0] - v.pts[n][0], project(X, v.i)[1] - v.pts[n][1]))), exact: true };
  }
  if (at.length > 1) {
    const X = triangulate(at.map(look));
    if (X) {
      const first = look(at[0]);
      const last = look(at.at(-1)!);
      const c = (l: typeof first) => [0, 1, 2].map((k) => -(l.R[k] * l.t[0] + l.R[3 + k] * l.t[1] + l.R[6 + k] * l.t[2]));
      const spread = Math.max(...at.map((a) => Math.acos(clamp(dot(unit(X.map((q, k) => q - c(look(a))[k])), unit(X.map((q, k) => q - c(first)[k]))), -1, 1))), Math.acos(clamp(dot(unit(X.map((q, k) => q - c(last)[k])), unit(X.map((q, k) => q - c(first)[k]))), -1, 1)));
      const miss = Math.max(...at.map((v) => Math.hypot(project(X, v.i)[0] - v.pts[n][0], project(X, v.i)[1] - v.pts[n][1])));
      // Dois quadros quase do mesmo ângulo não dizem a distância.
      if (spread > 0.05 && project(X, at[0].i)[2] > 0) return { X, miss, exact: true };
    }
  }
  // Um quadro só: a distância dos pontos do objeto que aparecem mais perto dali.
  const { i, pts } = at[0];
  const [u, v] = pts[n];
  const close = s.points
    .map((q) => ({ q, s: project(q, i) }))
    .filter((o) => o.s[2] > 0)
    .map((o) => ({ d: Math.hypot(o.s[0] - u, o.s[1] - v) * (o.q[3] <= i && i <= o.q[4] ? 1 : 2), w: o.s[2] }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 7);
  if (!close.length) return null;
  const w = median(close.map((o) => o.w));
  const m = look(at[0]);
  const c = [(u / f) * w - m.t[0], (v / f) * w - m.t[1], w - m.t[2]];
  return { X: [0, 1, 2].map((k) => m.R[k] * c[0] + m.R[3 + k] * c[1] + m.R[6 + k] * c[2]), miss: 0, exact: false };
}

export interface GlueRequest {
  solve: SolveData;
  video: VideoClip;
  /** O que foi marcado: 1 ponto (de frente para a câmera no quadro marcado), 2 (a linha em que a camada se apoia) ou 4 (a superfície: cantos de cima à esquerda, cima à direita, baixo à direita e baixo à esquerda). */
  marks: GlueMark[];
  turn?: number;
  size?: number;
  /** Com 4 cantos: a camada só aparece dentro deles. */
  inside?: { radius?: number; feather?: number } | null;
}

export interface GluePlan {
  glue: ClipGlue;
  /** O ponto preso na tela, no quadro marcado (px do projeto a partir do meio do quadro). */
  origin: [number, number];
  /** O maior erro entre o marcado e o lugar achado, em px do projeto. */
  miss: number;
  /** false: a distância é estimada pelos pontos perto (marcar o mesmo lugar em outro quadro acerta). */
  exact: boolean;
}

/** Acha o lugar da camada no objeto a partir do que foi marcado. Erro: texto para a pessoa. */
export function planGlue(p: Project, r: GlueRequest): GluePlan | { error: string } {
  const { solve: s, video: v, marks } = r;
  const n = marks[0]?.points.length;
  if (!marks.length || !(n === 1 || n === 2 || n === 4)) return { error: 'Marque 1 ponto, 2 pontos (uma linha) ou 4 cantos (uma superfície).' };
  if (marks.some((m) => m.points.length !== n)) return { error: 'Cada quadro marcado precisa ter a mesma quantidade de pontos, na mesma ordem.' };
  const views: View[] = [];
  const W2 = p.settings.width / 2;
  const H2 = p.settings.height / 2;
  let refW = 0;
  for (const m of marks) {
    const place = videoPlace(p, v, m.time);
    const src = toSource(v, m.time);
    if (!place || m.time < v.start - 1e-3 || m.time > v.start + v.duration + 1e-3) return { error: 'O instante marcado está fora do vídeo.' };
    if (src < s.t[0] - 0.05 || src > s.t.at(-1)! + 0.1) return { error: 'O instante marcado está fora do trecho em que o 3D foi achado.' };
    refW ||= place.w;
    views.push({ i: frameIndex(s, src), pts: m.points.map((q) => toVideo(p, place, q)) });
  }
  const spots = Array.from({ length: n }, (_, k) => locate(s, views, k));
  if (spots.some((q) => !q)) return { error: 'Não achei esse lugar no objeto.' };
  const X = spots.map((q) => q!.X);
  const m0 = s.m[views[0].i];
  const f = s.focal;
  // Os eixos da câmera no quadro marcado, no espaço do objeto.
  const right = s.kind === 'plane' ? [1, 0, 0] : [m0[0] / f, m0[1] / f, m0[2] / f];
  const down = s.kind === 'plane' ? [0, 1, 0] : [m0[4] / f, m0[5] / f, m0[6] / f];
  const sub = (a: number[], b: number[]) => a.map((q, k) => q - b[k]);
  const O = [0, 1, 2].map((k) => X.reduce((q, w) => q + w[k], 0) / X.length);
  let E: number[][];
  if (n === 1) E = axes(right, down);
  else if (n === 2) {
    const line = sub(X[1], X[0]);
    if (Math.hypot(...line) < 1e-9) return { error: 'Os dois pontos da linha estão no mesmo lugar.' };
    E = axes(line, down);
  } else {
    const x = sub(X[1], X[0]).map((q, k) => q + X[2][k] - X[3][k]);
    const y = sub(X[3], X[0]).map((q, k) => q + X[2][k] - X[1][k]);
    if (Math.hypot(...x) < 1e-9 || Math.hypot(...y) < 1e-9 || Math.hypot(...cross(unit(x), unit(y))) < 0.05) return { error: 'Os 4 cantos não formam uma superfície. Marque na ordem: cima à esquerda, cima à direita, baixo à direita, baixo à esquerda.' };
    E = axes(x, y);
  }
  // Um px da camada é um px na tela, no ponto preso e no quadro marcado.
  const depth = m0[8] * O[0] + m0[9] * O[1] + m0[10] * O[2] + m0[11];
  if (!(depth > 0)) return { error: 'Esse lugar ficou atrás da câmera no quadro marcado.' };
  const k = s.kind === 'plane' ? 1 / refW : depth / (f * refW);
  const z = cross(E[0], E[1]).map((q) => -q);
  const base = [0, 1, 2].flatMap((c) => [E[0][c] * k, E[1][c] * k, z[c] * k, O[c]]);
  const origin: [number, number] = [marks[0].points.reduce((q, w) => q + w[0], 0) / n - W2, marks[0].points.reduce((q, w) => q + w[1], 0) / n - H2];
  const at = X.map((q): [number, number] => {
    const d = sub(q, O);
    return [round2(dot(d, E[0]) / k), round2(dot(d, E[1]) / k)];
  });
  const { points: _p, ...solve } = s;
  return {
    glue: {
      solve,
      videoId: v.id,
      base,
      ref: s.t[views[0].i],
      turn: clamp(r.turn ?? 100, 0, 100),
      size: clamp(r.size ?? 100, 0, 100),
      spots: at,
      ...(n === 4 && r.inside ? { inside: insideOf(r.inside) } : {}),
      marks: marks.map((m, i) => ({ src: toSource(v, m.time), points: views[i].pts.map(([a, b]): [number, number] => [round6(a), round6(b)]) })),
    },
    origin,
    miss: Math.max(...spots.map((q) => q!.miss)) * refW,
    exact: spots.every((q) => q!.exact),
  };
}

/**
 * A camada presa pelos cantos prontos do 3D: `box` (esquerda, topo, direita e pé dela, em px da camada em tamanho 1) cai
 * exatamente nos 4 cantos de cada quadro.
 */
export function planCorners(s: SolveData, video: VideoClip, box: [number, number, number, number], r: { turn?: number; size?: number; inside?: GlueInside } = {}): ClipGlue {
  const [w, h] = s.corners!;
  const [x0, y0, x1, y1] = box;
  const kx = w / (x1 - x0);
  const ky = h / (y1 - y0);
  const { points: _p, ...solve } = s;
  return {
    solve,
    videoId: video.id,
    // Os eixos x, y e z (para fora, na direção de quem olha) e a origem da camada (o meio do texto), que não é o meio da
    // caixa das letras.
    base: [kx, 0, 0, -w / 2 - x0 * kx, 0, ky, 0, -h / 2 - y0 * ky, 0, 0, -Math.sqrt(kx * ky), 0],
    ref: s.t0,
    turn: clamp(r.turn ?? 100, 0, 100),
    size: clamp(r.size ?? 100, 0, 100),
    spots: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]): [number, number] => [round2(x), round2(y)]),
    ...(r.inside ? { inside: r.inside } : {}),
    marks: [],
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Cantos arredondados e borda suave do "só dentro", dentro da faixa. */
export const insideOf = (v: { radius?: number; feather?: number }): GlueInside => ({ radius: clamp(v.radius ?? 0, 0, 2000), feather: clamp(v.feather ?? 1, 0, 200) });

// ---------- ler do arquivo do projeto ----------

const nums = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** Confere o que veio do arquivo do projeto (ou de uma operação); o que não serve vira null (a camada solta). */
export function normalizeGlue(v: unknown): ClipGlue | null {
  const g = v as ClipGlue | null;
  const s = g?.solve;
  if (!g || typeof g !== 'object' || !s || typeof s !== 'object') return null;
  if (typeof s.id !== 'string' || typeof s.mediaId !== 'string' || !(s.kind === 'object' || s.kind === 'plane') || typeof g.videoId !== 'string') return null;
  if (!Array.isArray(s.t) || !s.t.length || !nums(s.t, s.t.length) || s.t.some((x, i) => i > 0 && x <= s.t[i - 1])) return null;
  if (!Array.isArray(s.m) || s.m.length !== s.t.length || !s.m.every((m) => nums(m, 12)) || !nums(g.base, 12)) return null;
  if (s.corners !== undefined && !(nums(s.corners, 2) && s.corners.every((x) => x > 0))) return null;
  if (s.line !== undefined && !(Array.isArray(s.line) && s.line.length === s.t.length && s.line.every((l) => l === null || nums(l, 3)))) return null;
  if (![s.focal, s.t0, s.miss, s.orbit, g.ref, g.turn, g.size].every((x) => typeof x === 'number' && Number.isFinite(x)) || !(s.focal > 0)) return null;
  const pair = (q: unknown): q is [number, number] => nums(q, 2);
  if (!Array.isArray(g.spots) || ![1, 2, 4].includes(g.spots.length) || !g.spots.every(pair)) return null;
  const marks = (Array.isArray(g.marks) ? g.marks : []).filter((m) => m && Number.isFinite(m.src) && Array.isArray(m.points) && m.points.length === g.spots.length && m.points.every(pair)).map((m) => ({ src: m.src, points: m.points }));
  // Cantos presos antes do volume (o eixo z para o outro lado): a espessura empurrava a letra para a frente.
  const old = !!s.corners && g.base[10] > 0;
  const { focal, m } = old ? renewCorners(s.m, s.corners as [number, number], Math.max(0, s.t.indexOf(s.t0))) : s;
  return {
    solve: { id: s.id, mediaId: s.mediaId, kind: s.kind, t: s.t, m, focal, t0: s.t0, miss: s.miss, orbit: s.orbit, ...(s.corners ? { corners: s.corners } : {}), ...(s.line ? { line: s.line } : {}) },
    videoId: g.videoId,
    base: old ? g.base.map((x, i) => (i === 10 ? -x : x)) : g.base,
    ref: g.ref,
    turn: clamp(g.turn, 0, 100),
    size: clamp(g.size, 0, 100),
    spots: g.spots,
    ...(g.spots.length === 4 && g.inside && typeof g.inside === 'object' ? { inside: insideOf({ radius: Number(g.inside.radius) || 0, feather: Number(g.inside.feather) || 0 }) } : {}),
    marks,
  };
}

/** O que muda a imagem, para a chave do cache: o 3D vai pelo id (nunca muda depois de pronto). */
export const glueKey = ({ solve, marks: _m, ...g }: ClipGlue) => ({ ...g, solve: [solve.id, solve.t.length] });

/** O resumo para a IA (sem as matrizes). */
export const glueSummary = (g: ClipGlue, p?: Project) => ({
  solveId: g.solve.id,
  kind: g.solve.kind,
  videoId: g.videoId,
  turn: g.turn,
  size: g.size,
  /** Em px do projeto a partir do canto de cima à esquerda, como o glue3d recebe. */
  ...(g.solve.corners ? { corners: 'de arquivo' } : { marks: p ? glueMarks(p, g) : g.marks.length }),
  ...(g.inside ? { inside: g.inside } : {}),
});
