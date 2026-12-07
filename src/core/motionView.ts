// As vistas de edição da tela Motion 3D (Câmera, Frente, Topo, Lado), a conta do
// gizmo (setas X, Y, Z e o anel de girar) e a conversão de um arraste na tela em
// mudança de posição da camada. Puro (sem DOM): a tela só desenha o que sai daqui.
//
// Eixos: os do three.js (x para a direita, y para cima, z para a câmera). A
// propriedade "y" da camada é para baixo (como na tela Editar): y = −Y do espaço.
import type { Clip, Layer3DClip, CameraClip, Project } from './model';
import type { Op } from './operations';
import { keyframeAt, propDef } from './properties';
import { type Camera3D, type Mat4, type Vec3, apply, cameraDistance, invert, localMatrix, multiply, project, worldMatrix } from './scene3d';

export type ViewKind = 'camera' | 'front' | 'top' | 'side';
export const VIEWS: ViewKind[] = ['camera', 'front', 'top', 'side'];
export const VIEW_LABEL: Record<ViewKind, string> = { camera: 'Câmera', front: 'Frente', top: 'Topo', side: 'Lado' };

/** Uma vista: a câmera dela e, nas vistas de fora (sem perspectiva), quantos pixels do projeto cabem na altura. */
export interface EditView {
  kind: ViewKind;
  camera: Camera3D;
  orthoHeight?: number;
}

type Basis = { r: Vec3; u: Vec3; b: Vec3 };
/** Direita, cima e "para trás" (de onde a vista olha) de cada vista de fora. */
const BASIS: Record<Exclude<ViewKind, 'camera'>, Basis> = {
  front: { r: [1, 0, 0], u: [0, 1, 0], b: [0, 0, 1] },
  // De cima: o fundo da cena (Z negativo) fica no alto da vista.
  top: { r: [1, 0, 0], u: [0, 0, -1], b: [0, 1, 0] },
  // Da direita: a frente da cena (perto da câmera) fica à esquerda.
  side: { r: [0, 0, -1], u: [0, 1, 0], b: [1, 0, 0] },
};

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const scaleV = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

/**
 * Vista de fora (Frente, Topo ou Lado) enquadrando os pontos `points` (o quadro, as camadas e a câmera), com folga.
 * `zoom` > 1 aproxima.
 */
export function orthoView(kind: Exclude<ViewKind, 'camera'>, p: Project, points: Vec3[], zoom = 1): EditView {
  const { width: W, height: H } = p.settings;
  const { r, u, b } = BASIS[kind];
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const pt of points) {
    const x = dot(pt, r);
    const y = dot(pt, u);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (!Number.isFinite(x0)) {
    x0 = -W / 2;
    x1 = W / 2;
    y0 = -H / 2;
    y1 = H / 2;
  }
  const aspect = W / H;
  const height = Math.max(H * 0.5, y1 - y0, (x1 - x0) / aspect) * 1.3;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const D = cameraDistance(W, H);
  const center = add(scaleV(r, cx), u, cy);
  const pos = add(center, b, D * 20);
  const world: Mat4 = [...r, 0, ...u, 0, ...b, 0, ...pos, 1];
  const camera: Camera3D = { world, fovY: 50, focal: D, near: 1, far: D * 100, clip: null };
  return { kind, camera, orthoHeight: height / Math.max(0.05, zoom) };
}

/** Ponto da tela de uma vista desenhada em `cw`×`ch` pixels (o quadro do projeto tem `W`×`H`). */
export type Projector = (pt: Vec3) => { x: number; y: number; depth: number } | null;

export function projector(view: EditView, W: number, H: number, cw: number, ch: number): Projector {
  if (!view.orthoHeight) {
    const k = cw / W;
    return (pt) => {
      const s = project(view.camera, W, H, pt);
      return s && { x: s.x * k, y: s.y * (ch / H), depth: s.depth };
    };
  }
  const inv = invert(view.camera.world);
  const s = ch / view.orthoHeight;
  return (pt) => {
    const v = apply(inv, pt);
    return { x: cw / 2 + v[0] * s, y: ch / 2 - v[1] * s, depth: -v[2] };
  };
}

/** Os eixos da câmera da vista no espaço (direita e cima). */
export function viewAxes(view: EditView): { right: Vec3; up: Vec3 } {
  const m = view.camera.world;
  const n = (v: Vec3) => scaleV(v, 1 / (Math.hypot(...v) || 1));
  return { right: n([m[0], m[1], m[2]]), up: n([m[4], m[5], m[6]]) };
}

/** Pixels da vista por unidade do espaço, perto do ponto `o` (no plano da tela). */
export function pixelsPerUnit(view: EditView, proj: Projector, o: Vec3): number {
  const { right } = viewAxes(view);
  const a = proj(o);
  const b = proj(add(o, right, 10));
  if (!a || !b) return 1;
  return Math.max(1e-6, Math.hypot(b.x - a.x, b.y - a.y) / 10);
}

/** A matriz de onde a camada está pendurada (a camada seguida; sem ela, o próprio espaço). */
export function parentFrame(p: Project, c: Layer3DClip | CameraClip, t: number): Mat4 {
  return multiply(worldMatrix(p, c, t), invert(localMatrix(p, c, t)));
}

/** Um deslocamento no espaço (`d`) em mudança das propriedades x, y e z da camada (no sistema da seguida). */
export function worldToPropDelta(p: Project, c: Layer3DClip | CameraClip, t: number, d: Vec3): { x: number; y: number; z: number } {
  const inv = invert(parentFrame(p, c, t));
  const a = apply(inv, d);
  const o = apply(inv, [0, 0, 0]);
  return { x: a[0] - o[0], y: -(a[1] - o[1]), z: a[2] - o[2] };
}

/** Onde fica o gizmo da camada (a câmera: o corpo dela, não o ponto para onde olha). */
export function originOf(p: Project, c: Layer3DClip | CameraClip, t: number): Vec3 {
  return apply(worldMatrix(p, c, t), [0, 0, 0]);
}

export interface Gizmo {
  o: { x: number; y: number };
  /** A ponta de cada seta na tela (null: o eixo aponta para quem olha e some). */
  axes: Record<'x' | 'y' | 'z', { x: number; y: number } | null>;
  /** O anel de girar: uma elipse na tela em volta do centro (raios em pixels da vista). */
  ring: { rx: number; ry: number };
  /** Comprimento das setas no espaço. */
  length: number;
}

/** O gizmo de uma camada na vista: setas com `sizePx` pixels de tela e o anel. */
export function gizmoFor(view: EditView, proj: Projector, o3: Vec3, sizePx = 72): Gizmo | null {
  const o = proj(o3);
  if (!o) return null;
  const L = sizePx / pixelsPerUnit(view, proj, o3);
  const tip = (d: Vec3) => {
    const s = proj(add(o3, d, L));
    if (!s) return null;
    // Seta curta demais (o eixo aponta para a tela): não dá para pegar, some.
    return Math.hypot(s.x - o.x, s.y - o.y) < 10 ? null : { x: s.x, y: s.y };
  };
  return { o: { x: o.x, y: o.y }, axes: { x: tip([1, 0, 0]), y: tip([0, 1, 0]), z: tip([0, 0, 1]) }, ring: { rx: sizePx * 0.62, ry: sizePx * 0.24 }, length: L };
}

/** Arrastar o anel: para os lados gira em Y, para cima e para baixo gira em X (graus). */
export function ringRotation(dx: number, dy: number, pxPerDegree: number): { rotY: number; rotX: number } {
  return { rotY: dx / pxPerDegree, rotX: dy / pxPerDegree };
}

/** Quanto a camada anda no eixo (unidades do espaço) com o ponteiro andando (dx, dy) pixels da vista. */
export function axisAmount(o: { x: number; y: number }, tip: { x: number; y: number }, length: number, dx: number, dy: number): number {
  const vx = tip.x - o.x;
  const vy = tip.y - o.y;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-9) return 0;
  return ((dx * vx + dy * vy) / len2) * length;
}

/** Arrastar a camada pelo corpo: anda no plano da tela da vista. */
export function screenDragDelta(view: EditView, ppu: number, dx: number, dy: number): Vec3 {
  const { right, up } = viewAxes(view);
  return add(scaleV(right, dx / ppu), up, -dy / ppu);
}

/**
 * As operações que põem estes valores na camada no instante `t` da linha do tempo: na propriedade animada, um ponto
 * nesse instante (o que já existe ali é editado); na fixa, o valor.
 */
export function valueOps(c: Clip, values: Record<string, number>, t: number): Op[] {
  const local = Math.min(Math.max(t - c.start, 0), c.duration);
  const ops: Op[] = [];
  for (const [prop, raw] of Object.entries(values)) {
    const d = propDef(prop);
    const v = d ? Math.min(d.max, Math.max(d.min, raw)) : raw;
    const ap = c.props[prop];
    if (ap?.keyframes.length) ops.push({ op: 'setKeyframe', clipId: c.id, prop, t: local, v: round3(v), keyframeId: keyframeAt(ap, local)?.id });
    else ops.push({ op: 'setProperty', clipId: c.id, prop, value: round3(v) });
  }
  return ops;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** O losango de um grupo (posição, giro, tamanho): todos com ponto neste instante, alguns animados, ou nenhum. */
export function groupKeyState(c: Clip, props: string[], t: number): 'all' | 'animated' | 'none' {
  const local = Math.min(Math.max(t - c.start, 0), c.duration);
  if (props.every((p) => keyframeAt(c.props[p], local))) return 'all';
  return props.some((p) => c.props[p]?.keyframes.length) ? 'animated' : 'none';
}
