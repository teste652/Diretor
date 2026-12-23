// Espaço 3D da tela Motion 3D, só com contas (sem DOM nem WebGL): a câmera, a
// posição de cada camada 3D (com a camada que ela segue) e a projeção na tela.
// A prévia, a exportação, o compositor da placa de vídeo, a tela Motion 3D (o
// gizmo e o clique) e os testes leem daqui; quem desenha é o src/renderer/scene3dPass.ts.
//
// Eixos do projeto: x para a direita e y para baixo a partir do meio do quadro
// (os mesmos da tela Editar) e z vindo para perto da câmera. As matrizes estão
// nos eixos do three.js (y para cima): ponto (x, y, z) do projeto = (x, −y, z).
//
// Câmera padrão: o plano z = 0 aparece pixel por pixel como na tela Editar. Ligar
// o 3D de uma camada não muda nada na imagem até ela andar em Z ou girar.

import { type CameraClip, type Clip, type Layer3DClip, type Project, type VideoClip, is3D, isSpatial, parentOf } from './model';
import { type ClipGlue, glueCameraMatrix, glueLine } from './glue';
import { evalClipProp } from './properties';

/** Matriz 4×4 em colunas (como Matrix4.elements do three.js). */
export type Mat4 = number[];
export type Vec3 = [number, number, number];

const DEG = Math.PI / 180;

export function identity(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}

/**
 * Translação · giro · escala, com o giro em ângulos de Euler na ordem XYZ do three.js (radianos): a matriz é a mesma
 * que Object3D.matrix com position, rotation e scale.
 */
export function compose(pos: Vec3, rot: Vec3, scale: Vec3): Mat4 {
  const [x, y, z] = rot;
  const a = Math.cos(x);
  const b = Math.sin(x);
  const c = Math.cos(y);
  const d = Math.sin(y);
  const e = Math.cos(z);
  const f = Math.sin(z);
  const ae = a * e;
  const af = a * f;
  const be = b * e;
  const bf = b * f;
  const [sx, sy, sz] = scale;
  return [
    c * e * sx,
    (af + be * d) * sx,
    (bf - ae * d) * sx,
    0,
    -c * f * sy,
    (ae - bf * d) * sy,
    (be + af * d) * sy,
    0,
    d * sz,
    -b * c * sz,
    a * c * sz,
    0,
    pos[0],
    pos[1],
    pos[2],
    1,
  ];
}

export function translation(v: Vec3): Mat4 {
  return compose(v, [0, 0, 0], [1, 1, 1]);
}

export function apply(m: Mat4, p: Vec3): Vec3 {
  const [x, y, z] = p;
  const w = m[3] * x + m[7] * y + m[11] * z + m[15] || 1;
  return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w];
}

/** Inversa de uma matriz afim (giro, escala e translação). */
export function invert(m: Mat4): Mat4 {
  const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!det) return identity();
  const k = 1 / det;
  const r = [
    A * k,
    (c * h - b * i) * k,
    (b * f - c * e) * k,
    0,
    B * k,
    (a * i - c * g) * k,
    (c * d - a * f) * k,
    0,
    C * k,
    (b * g - a * h) * k,
    (a * e - b * d) * k,
    0,
    0,
    0,
    0,
    1,
  ];
  r[12] = -(r[0] * x + r[4] * y + r[8] * z);
  r[13] = -(r[1] * x + r[5] * y + r[9] * z);
  r[14] = -(r[2] * x + r[6] * y + r[10] * z);
  return r;
}

/** Distância da câmera padrão ao plano z = 0, em pixels: a lente "normal" (50 mm) no lado maior do quadro. */
export function cameraDistance(W: number, H: number): number {
  return 1.389 * Math.max(W, H);
}

export interface Camera3D {
  /** Onde a câmera está e para onde olha (olha para −Z da matriz, com +Y para cima). */
  world: Mat4;
  /** Ângulo de visão vertical (graus). */
  fovY: number;
  /** Distância focal em pixels: um objeto a essa distância aparece no tamanho real. */
  focal: number;
  near: number;
  far: number;
  /** A câmera da linha do tempo (null: a câmera padrão). */
  clip: CameraClip | null;
}

/** Giro de uma camada ou câmera no instante `t`, nos eixos do three.js. */
function rotationAt(c: Clip, t: number): Vec3 {
  return [evalClipProp(c, 'rotX', t) * DEG, evalClipProp(c, 'rotY', t) * DEG, -evalClipProp(c, 'rotZ', t) * DEG];
}

/**
 * O tempo no arquivo do quadro de cada vídeo que está na tela agora (a prévia tocando pode mostrar um quadro que não é
 * o do relógio); null: o do instante pedido.
 */
export type ShownTime = (v: VideoClip) => number | null;

/** Onde fica a superfície do vídeo em que a camada está presa (src/core/glue.ts), na frente da câmera que vale. */
function glueMatrix(p: Project, c: Layer3DClip, t: number, shown?: ShownTime): Mat4 | null {
  if (!c.glue) return null;
  // A câmera que segue esta camada não pode dizer onde ela está (uma pergunta chamaria a outra sem fim): vale a padrão.
  let clip = activeCamera(p, t);
  const seen = new Set<string>();
  for (let x: Clip | undefined = clip ?? undefined; x && !seen.has(x.id); x = parentOf(p, x)) {
    seen.add(x.id);
    if (x !== clip && (x as Layer3DClip).glue) clip = null;
  }
  const cam = cameraAt(p, t, clip);
  const m = glueCameraMatrix(p, c.glue, t, cam.focal, cameraDistance(p.settings.width, p.settings.height), shown);
  return m && multiply(cam.world, m);
}

/** Matriz própria (sem a camada seguida) de uma camada 3D ou câmera no instante `t`. Presa no vídeo, a partir do ponto preso. */
export function localMatrix(p: Project, c: Layer3DClip | CameraClip, t: number, shown?: ShownTime): Mat4 {
  const glued = c.kind !== 'camera' && glueMatrix(p, c, t, shown);
  if (glued) return multiply(glued, freeMatrix(p, c, t));
  return freeMatrix(p, c, t);
}

function freeMatrix(p: Project, c: Layer3DClip | CameraClip, t: number): Mat4 {
  const pos: Vec3 = [evalClipProp(c, 'x', t), -evalClipProp(c, 'y', t), evalClipProp(c, 'z', t)];
  if (c.kind === 'camera') {
    // A câmera gira em volta do ponto para onde olha (órbita), a uma distância fixa na frente dela.
    const D = cameraDistance(p.settings.width, p.settings.height);
    return multiply(compose(pos, rotationAt(c, t), [1, 1, 1]), translation([0, 0, D]));
  }
  const s = Math.max(1e-6, evalClipProp(c, 'scale', t));
  return compose(pos, rotationAt(c, t), [s, s, s]);
}

/** Matriz no espaço 3D: a própria vezes a da camada seguida (e a dela, até o fim da corrente). */
export function worldMatrix(p: Project, c: Layer3DClip | CameraClip, t: number, shown?: ShownTime): Mat4 {
  let m = localMatrix(p, c, t, shown);
  const seen = new Set([c.id]);
  let par = parentOf(p, c);
  while (par && !seen.has(par.id)) {
    seen.add(par.id);
    // Seguir uma câmera é seguir o ponto para onde ela olha (não o corpo dela, que fica longe).
    const pm = par.kind === 'camera' ? multiply(localMatrix(p, par, t), translation([0, 0, -cameraDistance(p.settings.width, p.settings.height)])) : localMatrix(p, par, t, shown);
    m = multiply(pm, m);
    par = parentOf(p, par);
  }
  return m;
}

const isActive = (c: Clip, t: number) => t >= c.start - 1e-9 && t < c.start + c.duration - 1e-9;

/** A câmera que vale no instante `t`: a última da faixa Câmera que está ativa (faixa oculta: a padrão). */
export function activeCamera(p: Project, t: number): CameraClip | null {
  const track = p.tracks.find((tr) => tr.kind === 'camera');
  if (!track || track.hidden) return null;
  let cam: CameraClip | null = null;
  for (const c of p.clips) if (c.kind === 'camera' && c.trackId === track.id && isActive(c, t)) cam = c;
  return cam;
}

/** A câmera do instante `t` (ou a padrão). */
export function cameraAt(p: Project, t: number, clip: CameraClip | null = activeCamera(p, t)): Camera3D {
  const { width: W, height: H } = p.settings;
  const D = cameraDistance(W, H);
  const zoom = clip ? Math.max(0.1, evalClipProp(clip, 'zoom', t) / 100) : 1;
  const focal = D * zoom;
  const world = clip ? worldMatrix(p, clip, t) : translation([0, 0, D]);
  return { world, focal, fovY: (2 * Math.atan(H / 2 / focal)) / DEG, near: Math.max(1, D * 0.01), far: D * 100, clip };
}

/** Uma camada 3D pronta para desenhar. */
export interface Node3D {
  clip: Layer3DClip;
  world: Mat4;
  opacity: number;
  /**
   * Recorte por outra camada (src/core/mask.ts): a imagem do quadro inteiro, do tamanho da cena desenhada, com o
   * molde no alfa (a luz já virou alfa). `invert`: mostra onde o molde não cobre. `strength` (só no inverter, o
   * "Atrás da pessoa"): quanto o molde esconde (1 = tudo; sem ela, 1).
   */
  matte?: { image: CanvasImageSource; invert: boolean; strength?: number };
  /** Presa numa superfície do vídeo e só aparecendo dentro dela: do espaço 3D para os eixos da superfície, e a área. */
  inside?: { toSurface: Mat4; corners: [number, number][]; radius: number; feather: number };
  /** Arco do título: quanto o meio dele sobe (px da camada). */
  arc?: number;
  /** A curva dos cantos prontos: cada coluna x da imagem sobe altura·4u(1−u) (px do projeto: começo, fim, altura). */
  line?: [number, number, number];
}

export interface Scene3D {
  /** O projeto (o texto é medido como na tela Editar). */
  project: Project;
  /** Tamanho do quadro do projeto (px). */
  width: number;
  height: number;
  time: number;
  camera: Camera3D;
  nodes: Node3D[];
}

/** A cena com estas camadas 3D (na ordem de desenho) no instante `t`. */
export function sceneAt(
  p: Project,
  t: number,
  clips: Layer3DClip[],
  camera: Camera3D = cameraAt(p, t),
  drag?: { clipId: string; dx: number; dy: number } | null,
  shown?: ShownTime,
): Scene3D {
  // Arrastando na prévia: a camada (e quem a segue) anda no plano da tela, na hora.
  const moved = drag && (drag.dx || drag.dy) ? new Set([drag.clipId, ...followers(p, drag.clipId).map((c) => c.id)]) : null;
  const shift = drag ? translation([drag.dx, -drag.dy, 0]) : null;
  return {
    project: p,
    width: p.settings.width,
    height: p.settings.height,
    time: t,
    camera,
    nodes: clips.map((c) => {
      const world = worldMatrix(p, c, t, shown);
      const g = c.glue;
      const arc = c.kind === 'title' ? evalClipProp(c, 'arc', t) : 0;
      const line = g && glueLine(p, g, t, shown);
      const surface = g?.inside ? glueMatrix(p, c, t, shown) : null;
      return {
        clip: c,
        world: moved?.has(c.id) && shift ? multiply(shift, world) : world,
        opacity: Math.min(1, Math.max(0, evalClipProp(c, 'opacity', t))),
        ...(arc ? { arc } : {}),
        ...(line && line[2] ? { line } : {}),
        ...(surface ? { inside: { toSurface: invert(surface), corners: g!.spots, ...g!.inside! } } : {}),
      };
    }),
  };
}

/**
 * Ponto do espaço 3D (eixos do three.js) na tela, em pixels do projeto, pela câmera `cam`. null: atrás da câmera.
 * `depth` é a distância na frente da câmera.
 */
export function project(cam: Camera3D, W: number, H: number, pt: Vec3): { x: number; y: number; depth: number } | null {
  const v = apply(invert(cam.world), pt);
  const depth = -v[2];
  if (depth <= 1e-6) return null;
  return { x: W / 2 + (cam.focal * v[0]) / depth, y: H / 2 - (cam.focal * v[1]) / depth, depth };
}

/** Onde os lugares marcados da camada presa no 3D do vídeo aparecem no instante `t` (px do projeto), sem o ajuste de virar e de tamanho. */
export function glueOnScreen(p: Project, g: ClipGlue, t: number): { x: number; y: number }[] | null {
  const { width: W, height: H } = p.settings;
  const cam = cameraAt(p, t, null);
  const m = glueCameraMatrix(p, { ...g, turn: 100, size: 100 }, t, cam.focal, cameraDistance(W, H));
  if (!m) return null;
  const world = multiply(cam.world, m);
  const out = g.spots.map(([x, y]) => project(cam, W, H, apply(world, [x, -y, 0])));
  return out.every((q) => q) ? (out as { x: number; y: number }[]) : null;
}

/**
 * A camada presa anda (dx, dy) px na tela: quanto isso é nos eixos da superfície dela (x e y das propriedades). Numa
 * superfície de lado, 10 px na tela são mais que 10 px da camada.
 */
export function glueShift(p: Project, c: Layer3DClip, t: number, dx: number, dy: number): { x: number; y: number } {
  const { width: W, height: H } = p.settings;
  const cam = cameraAt(p, t);
  const surface = glueMatrix(p, c, t);
  const z = evalClipProp(c, 'z', t);
  const see = (x: number, y: number) => surface && project(cam, W, H, apply(surface, [x, -y, z]));
  const x0 = evalClipProp(c, 'x', t);
  const y0 = evalClipProp(c, 'y', t);
  let [x, y] = [x0, y0];
  const from = see(x, y);
  if (!from) return { x: dx, y: dy };
  for (let i = 0; i < 8; i++) {
    const at = see(x, y);
    const ax = see(x + 1, y);
    const ay = see(x, y + 1);
    if (!at || !ax || !ay) return { x: dx, y: dy };
    const [a, b, c2, d] = [ax.x - at.x, ay.x - at.x, ax.y - at.y, ay.y - at.y];
    const det = a * d - b * c2;
    if (Math.abs(det) < 1e-9) return { x: dx, y: dy };
    const ex = from.x + dx - at.x;
    const ey = from.y + dy - at.y;
    x += (d * ex - b * ey) / det;
    y += (a * ey - c2 * ex) / det;
  }
  return { x: x - x0, y: y - y0 };
}

/** Os quatro cantos (na tela) de um plano `w`×`h` centrado na origem da camada, ou null se algum fica atrás da câmera. */
export function projectedQuad(cam: Camera3D, W: number, H: number, world: Mat4, w: number, h: number): { x: number; y: number }[] | null {
  const out: { x: number; y: number }[] = [];
  for (const [x, y] of [
    [-w / 2, h / 2],
    [w / 2, h / 2],
    [w / 2, -h / 2],
    [-w / 2, -h / 2],
  ]) {
    const s = project(cam, W, H, apply(world, [x, y, 0]));
    if (!s) return null;
    out.push(s);
  }
  return out;
}

/** O ponto está dentro do quadrilátero (convexo ou não, pela regra par-ímpar)? */
export function insideQuad(q: { x: number; y: number }[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const a = q[i];
    const b = q[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Os clipes que esta camada 3D (ou câmera) faz andar junto: os que a seguem, direta ou indiretamente. */
export function followers(p: Project, id: string): Clip[] {
  const out: Clip[] = [];
  const queue = [id];
  const seen = new Set(queue);
  while (queue.length) {
    const cur = queue.shift()!;
    for (const c of p.clips) {
      if ((c as { parentId?: string }).parentId === cur && !seen.has(c.id)) {
        seen.add(c.id);
        out.push(c);
        queue.push(c.id);
      }
    }
  }
  return out;
}

/** O projeto tem algo no espaço 3D (uma camada 3D)? A câmera sozinha não muda a imagem. */
export const has3D = (p: Project): boolean => p.clips.some(is3D);

/** O clipe existe no espaço 3D? (reexportado para quem só importa daqui) */
export { isSpatial };
