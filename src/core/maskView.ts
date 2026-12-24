// Onde o plano de uma camada aparece no quadro, para editar a máscara por cima da prévia: um ponto do plano (pixels
// do plano, a partir do canto de cima à esquerda, sem a escala) vira um ponto do quadro (pixels do projeto) e o
// contrário. Na camada plana é o retângulo dela com o giro; na camada 3D é a projeção pela câmera da cena (um plano
// visto em perspectiva), e o caminho de volta é o raio da câmera cruzando o plano da camada.

import { applySim, groupPlaneSim, settled } from './attach';
import { type Clip, type ImageClip, type Layer3DClip, type Project, type VideoClip, in3D } from './model';
import { flatTurn } from './properties';
import { planeRect, planeSize, type VideoFrame } from './render';
import { apply, type Camera3D, cameraAt, invert, planeMatrix, project, type Vec3, type Mat4, worldMatrix } from './scene3d';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface PlaneMap {
  /** Tamanho do plano (pixels do projeto, sem a escala animável). */
  pw: number;
  ph: number;
  /** Ponto do plano → ponto do quadro (null: atrás da câmera). */
  toFrame(u: number, v: number): { x: number; y: number } | null;
  /** Ponto do quadro → ponto do plano (null: o raio não cruza o plano na frente da câmera). */
  fromFrame(x: number, y: number): { u: number; v: number } | null;
}

/**
 * O ponto (x, y) do quadro visto pela câmera `cam`, levado até o plano z = 0 da camada de matriz `world`: as
 * coordenadas dele nesse plano (eixos do three.js, y para cima). null: o raio não cruza o plano na frente da câmera.
 */
export function unprojectToPlane(cam: Camera3D, W: number, H: number, world: Mat4, x: number, y: number): { x: number; y: number } | null {
  const o = apply(cam.world, [0, 0, 0]);
  const tip = apply(cam.world, [(x - W / 2) / cam.focal, -(y - H / 2) / cam.focal, -1]);
  const inv = invert(world);
  const ol = apply(inv, o);
  const tl = apply(inv, tip);
  const d: Vec3 = [tl[0] - ol[0], tl[1] - ol[1], tl[2] - ol[2]];
  if (Math.abs(d[2]) < 1e-9) return null;
  const s = -ol[2] / d[2];
  if (!(s > 0)) return null;
  return { x: ol[0] + s * d[0], y: ol[1] + s * d[1] };
}

/**
 * O plano de um grupo é o quadro inteiro, levado junto com o grupo: o lugar, o tamanho e o giro dele (e dos grupos de
 * fora) ou, no espaço 3D, a matriz dele vista pela câmera.
 */
function groupPlaneMap(p: Project, g: Extract<Clip, { kind: 'shape' }>, t: number): PlaneMap | null {
  const { width: W, height: H } = p.settings;
  const sim = groupPlaneSim(p, g, t);
  if (sim) {
    const k = sim.k || 1e-9;
    const back = { k: 1 / k, a: -sim.a, x: 0, y: 0 };
    return {
      pw: W,
      ph: H,
      toFrame: (u, v) => {
        const [x, y] = applySim(sim, u - W / 2, v - H / 2);
        return { x: x + W / 2, y: y + H / 2 };
      },
      fromFrame: (x, y) => {
        const [u, v] = applySim(back, x - W / 2 - sim.x, y - H / 2 - sim.y);
        return { u: u + W / 2, v: v + H / 2 };
      },
    };
  }
  const world = worldMatrix(p, g as Layer3DClip, t);
  const cam = cameraAt(p, t);
  return {
    pw: W,
    ph: H,
    toFrame: (u, v) => {
      const q = project(cam, W, H, apply(world, [u - W / 2, H / 2 - v, 0]));
      return q ? { x: q.x, y: q.y } : null;
    },
    fromFrame: (x, y) => {
      const l = unprojectToPlane(cam, W, H, world, x, y);
      return l ? { u: l.x + W / 2, v: H / 2 - l.y } : null;
    },
  };
}

/** O mapa do plano da camada `c` no instante `t` (null: ainda sem quadro ou imagem). */
export function layerPlaneMap(
  ctx: Ctx2D,
  p: Project,
  c: Clip,
  t: number,
  frames: (c: VideoClip) => VideoFrame | null,
  images?: (c: ImageClip) => VideoFrame | null,
): PlaneMap | null {
  if (c.kind !== 'video' && c.kind !== 'title' && c.kind !== 'image' && c.kind !== 'shape') return null;
  if (c.kind === 'shape' && c.group) return groupPlaneMap(p, c, t);
  ({ p, c } = settled(p, c, t));
  const { width: W, height: H } = p.settings;
  if (in3D(c)) {
    const sz = planeSize(ctx, p, c, t, frames, images);
    if (!sz || !(sz.w > 0) || !(sz.h > 0)) return null;
    const world = planeMatrix(p, c as Layer3DClip, t);
    const cam = cameraAt(p, t);
    const { w: pw, h: ph } = sz;
    return {
      pw,
      ph,
      toFrame: (u, v) => {
        const q = project(cam, W, H, apply(world, [u - pw / 2, ph / 2 - v, 0]));
        return q ? { x: q.x, y: q.y } : null;
      },
      fromFrame: (x, y) => {
        const l = unprojectToPlane(cam, W, H, world, x, y);
        return l ? { u: l.x + pw / 2, v: ph / 2 - l.y } : null;
      },
    };
  }
  const pr = planeRect(ctx, p, c, t, { getVideoFrame: frames, getImage: images });
  if (!pr || !(pr.pw > 0) || !(pr.ph > 0)) return null;
  const a = (flatTurn(c, t) * Math.PI) / 180;
  const cx = pr.x + pr.w / 2;
  const cy = pr.y + pr.h / 2;
  const sx = pr.w / pr.pw;
  const sy = pr.h / pr.ph;
  const co = Math.cos(a);
  const si = Math.sin(a);
  return {
    pw: pr.pw,
    ph: pr.ph,
    toFrame: (u, v) => {
      const dx = (u - pr.pw / 2) * sx;
      const dy = (v - pr.ph / 2) * sy;
      return { x: cx + dx * co - dy * si, y: cy + dx * si + dy * co };
    },
    fromFrame: (x, y) => {
      const dx = x - cx;
      const dy = y - cy;
      const rx = dx * co + dy * si;
      const ry = -dx * si + dy * co;
      return { u: pr.pw / 2 + rx / (sx || 1e-9), v: pr.ph / 2 + ry / (sy || 1e-9) };
    },
  };
}
