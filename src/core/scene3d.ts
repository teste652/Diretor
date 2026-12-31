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

import { textSize } from './textWidth';
import { ANCHOR_SIDE, growSide, type CameraClip, type Clip, type Layer3DClip, type Project, type VideoClip, is3D, isSpatial, parentOf } from './model';
import { type ClipGlue, glueCameraMatrix, glueLine } from './glue';
import { evalClipProp, stretchOf } from './properties';
import { coversFrame } from './time';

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
export function localMatrix(p: Project, c: Layer3DClip | CameraClip, t: number, shown?: ShownTime, plane = false): Mat4 {
  const glued = c.kind !== 'camera' && glueMatrix(p, c, t, shown);
  if (glued) return multiply(glued, freeMatrix(p, c, t, plane));
  return freeMatrix(p, c, t, plane);
}

function freeMatrix(p: Project, c: Layer3DClip | CameraClip, t: number, plane: boolean): Mat4 {
  const pos: Vec3 = [evalClipProp(c, 'x', t), -evalClipProp(c, 'y', t), evalClipProp(c, 'z', t)];
  if (c.kind === 'camera') {
    // A câmera gira em volta do ponto para onde olha (órbita), a uma distância fixa na frente dela.
    const D = cameraDistance(p.settings.width, p.settings.height);
    return multiply(compose(pos, rotationAt(c, t), [1, 1, 1]), translation([0, 0, D]));
  }
  const s = Math.max(1e-6, evalClipProp(c, 'scale', t));
  const [ex, ey] = stretchOf(c, t) ?? [1, 1];
  // Espelhada: o plano dela vira no lugar (largura ou altura com o sinal trocado).
  const flip = c as { flipX?: boolean; flipY?: boolean };
  const size: Vec3 = [s * Math.max(1e-6, ex) * (flip.flipX ? -1 : 1), s * Math.max(1e-6, ey) * (flip.flipY ? -1 : 1), s];
  // O grupo gira e cresce em volta do ponto central dele; as camadas de dentro continuam nos lugares do quadro.
  if (c.kind === 'shape' && c.group) {
    const { x, y } = c.group;
    return multiply(compose([pos[0] + x, pos[1] - y, pos[2]], rotationAt(c, t), size), translation([-x, y, 0]));
  }
  const grow = c.kind === 'title' ? growSide(c) : null;
  if (plane && grow) {
    // Como na camada plana (layoutText): a borda fica na posição, e o giro e o Tamanho são em volta do meio do texto.
    const [w, h] = textSize(p, c, t);
    const k = c.props.outerSize?.value ?? 1;
    const [ox, oy] = [grow[0] * w * k, grow[1] * h * k];
    const tilt = c.props.outerTurn?.value ?? 0;
    pos[0] += ox * Math.cos(tilt) - oy * Math.sin(tilt);
    pos[1] -= ox * Math.sin(tilt) + oy * Math.cos(tilt);
  }
  const m = compose(pos, rotationAt(c, t), size);
  if (!plane || c.kind !== 'shape' || !c.anchor) return m;
  const [ax, ay] = ANCHOR_SIDE[c.anchor];
  return multiply(m, translation([ax * c.shape.width, -ay * c.shape.height, 0]));
}

/** Onde fica o meio do desenho da camada: a matriz dela, mais o que o ponto preso afasta (quem a segue não vai junto). */
export const planeMatrix = (p: Project, c: Layer3DClip, t: number, shown?: ShownTime): Mat4 => worldMatrix(p, c, t, shown, true);

/** Matriz no espaço 3D: a própria vezes a da camada seguida (e a dela, até o fim da corrente). */
export function worldMatrix(p: Project, c: Layer3DClip | CameraClip, t: number, shown?: ShownTime, plane = false): Mat4 {
  let m = localMatrix(p, c, t, shown, plane);
  const seen = new Set([c.id]);
  let par = parentOf(p, c);
  while (par && !seen.has(par.id)) {
    seen.add(par.id);
    // Seguir uma câmera é seguir o ponto para onde ela olha (não o corpo dela, que fica longe).
    const pm = par.kind === 'camera' ? multiply(localMatrix(p, par, t), translation([0, 0, -cameraDistance(p.settings.width, p.settings.height)])) : localMatrix(p, par, t, shown);
    m = multiply(pm, m);
    par = parentOf(p, par);
  }
  return c.kind === 'camera' ? m : ownView(p, c, t, shown, m);
}

/**
 * Perspectiva própria (`ownPerspective`): a camada aparece como se estivesse no meio do quadro, onde quer que esteja.
 * Sem isto, a mesma camada virada 50° no canto sai mais estreita ou mais larga que no meio, porque a câmera a vê de
 * lado. A conta: no espaço da câmera, a camada vai para o eixo dela e volta para o lugar inclinando junto com a
 * profundidade (o mesmo que deslocar a lente só para ela); o meio dela fica no mesmo ponto da tela e na mesma
 * distância. Vale a de quem está mais para fora na corrente (o grupo, ou a camada seguida): os de dentro vão juntos,
 * como uma peça só.
 */
function ownView(p: Project, c: Layer3DClip, t: number, shown: ShownTime | undefined, m: Mat4): Mat4 {
  let owner: Layer3DClip | null = c.ownPerspective ? c : null;
  const seen = new Set([c.id]);
  for (let par = parentOf(p, c); par && !seen.has(par.id); par = parentOf(p, par)) {
    seen.add(par.id);
    if (par.kind !== 'camera' && par.ownPerspective) owner = par;
  }
  if (!owner) return m;
  const cam = cameraAt(p, t).world;
  const view = invert(cam);
  // O meio de quem manda, sem a própria correção (senão um chamaria o outro sem fim).
  const center = owner === c ? apply(m, [0, 0, 0]) : apply(rawWorld(p, owner, t, shown), [0, 0, 0]);
  const [cx, cy, cz] = apply(view, center);
  if (!(cz < -1e-6) || (Math.abs(cx) < 1e-9 && Math.abs(cy) < 1e-9)) return m;
  // prettier-ignore
  const lens: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, cx / cz, cy / cz, 1, 0, -cx, -cy, 0, 1];
  return multiply(cam, multiply(lens, multiply(view, m)));
}

/** A matriz da corrente sem a perspectiva própria. */
function rawWorld(p: Project, c: Layer3DClip, t: number, shown?: ShownTime): Mat4 {
  let m = localMatrix(p, c, t, shown);
  const seen = new Set([c.id]);
  for (let par = parentOf(p, c); par && !seen.has(par.id); par = parentOf(p, par)) {
    seen.add(par.id);
    m = multiply(par.kind === 'camera' ? multiply(localMatrix(p, par, t), translation([0, 0, -cameraDistance(p.settings.width, p.settings.height)])) : localMatrix(p, par, t, shown), m);
  }
  return m;
}

/** A câmera que vale no instante `t`: a última da faixa Câmera que está ativa (faixa oculta: a padrão). */
export function activeCamera(p: Project, t: number): CameraClip | null {
  const track = p.tracks.find((tr) => tr.kind === 'camera');
  if (!track || track.hidden) return null;
  let cam: CameraClip | null = null;
  for (const c of p.clips) if (c.kind === 'camera' && c.trackId === track.id && coversFrame(c, t)) cam = c;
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
  /** Camadas que não aparecem nesta cena (já foram desenhadas), mas escondem o que está atrás delas. */
  occluders?: Node3D[];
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
      const world = planeMatrix(p, c, t, shown);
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

/** Afastado menos que isso (px do projeto) do plano da outra, a camada está no mesmo plano: vale a ordem das camadas. */
const SAME_PLANE = 0.75;

/**
 * A ordem de desenho das camadas da cena, da de trás para a da frente (a posição de cada uma na fila). `quads`: os 4
 * cantos de cada camada, na ordem das camadas. Comparar só a distância do meio erra quando elas estão viradas: o texto
 * colado num cartão girado tem o meio mais longe que o do cartão e mesmo assim fica por cima. Aqui, quem está do lado
 * da câmera do plano da outra vem depois; no mesmo plano, vale a ordem das camadas; atravessadas, a distância do meio.
 */
export function paintOrder(
  quads: readonly (readonly [Vec3, Vec3, Vec3, Vec3])[],
  cam: Camera3D,
  W: number,
  H: number,
  /** Entre as que já podem entrar, qual vem antes (maior primeiro), dada a que entrou por último. Sem ele: a mais longe. */
  prefer?: (i: number, last: number | null) => number,
): number[] {
  const n = quads.length;
  const eye = apply(cam.world, [0, 0, 0]);
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const inv = invert(cam.world);
  const info = quads.map((q) => {
    const u = sub(q[1], q[0]);
    const v = sub(q[3], q[0]);
    let normal: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...normal);
    // Virada para a câmera; de perfil (ou sem tamanho), o plano dela não diz nada.
    const side = len > 1e-9 ? dot(normal, sub(eye, q[0])) / len : 0;
    const flat = Math.abs(side) > 1e-3;
    normal = normal.map((k) => (k / (len || 1)) * (side < 0 ? -1 : 1)) as Vec3;
    const depth = q.reduce((s, c) => s - apply(inv, c)[2], 0) / 4;
    const at = q.map((c) => project(cam, W, H, c));
    const box = at.every(Boolean) ? [Math.min(...at.map((c) => c!.x)), Math.min(...at.map((c) => c!.y)), Math.max(...at.map((c) => c!.x)), Math.max(...at.map((c) => c!.y))] : null;
    return { q, normal, flat, depth, box };
  });
  /** De que lado de `a` está `b`: 1 na frente (do lado da câmera), −1 atrás, 0 no mesmo plano, null atravessada. */
  const side = (a: (typeof info)[number], b: (typeof info)[number]): 1 | 0 | -1 | null => {
    if (!a.flat) return null;
    const d = b.q.map((c) => dot(a.normal, sub(c, a.q[0])));
    const lo = Math.min(...d);
    const hi = Math.max(...d);
    if (lo > -SAME_PLANE && hi < SAME_PLANE) return 0;
    return lo > -SAME_PLANE ? 1 : hi < SAME_PLANE ? -1 : null;
  };
  // after[i]: as que têm de vir depois de i. `wait`: quantas ainda faltam antes de cada uma.
  const after: number[][] = info.map(() => []);
  const wait = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const a = info[i];
      const b = info[j];
      if (a.box && b.box && (a.box[0] > b.box[2] || b.box[0] > a.box[2] || a.box[1] > b.box[3] || b.box[1] > a.box[3])) continue;
      let front: number | null = side(a, b);
      if (front === null || front === 0) {
        const back = side(b, a);
        front = back === null ? front : back === 0 ? 0 : -back;
      }
      const first = front === null ? (a.depth >= b.depth - 1e-3 ? i : j) : front >= 0 ? i : j;
      const next = first === i ? j : i;
      after[first].push(next);
      wait[next]++;
    }
  const rank = new Array<number>(n).fill(-1);
  let last: number | null = null;
  for (let k = 0; k < n; k++) {
    let best = -1;
    for (let i = 0; i < n; i++) {
      if (rank[i] >= 0) continue;
      if (best < 0) {
        best = i;
        continue;
      }
      // Livres primeiro; entre elas (ou se todas se prendem numa volta), a mais longe.
      const free = Number(wait[i] === 0) - Number(wait[best] === 0);
      const liked = free === 0 && prefer ? prefer(i, last) - prefer(best, last) : 0;
      if (free > 0 || liked > 0 || (free === 0 && liked === 0 && info[i].depth > info[best].depth + 1e-3)) best = i;
    }
    rank[best] = k;
    last = best;
    for (const j of after[best]) wait[j]--;
  }
  return rank;
}
