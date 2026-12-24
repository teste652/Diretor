// A lente da câmera (tela Motion 3D): foco e neblina nas camadas 3D, pela distância de cada uma até a câmera.
// - `focus`: o Z que fica nítido, contado a partir do ponto para onde a câmera olha (com a câmera parada, é o Z da camada);
// - `focusBlur`: quanto o que sai do foco desfoca (0 desliga);
// - `fog`, `fogFrom`, `fogTo`: a força da neblina, o Z onde ela começa e o Z onde ela fica cheia; a cor é `fogColor`.
// Cada camada tem um desfoque e uma neblina só (os do meio dela): uma camada muito deitada não muda da frente para trás.

import type { Clip, Layer3DClip, Project } from './model';
import { evalClipProp } from './properties';
import { activeCamera, cameraAt, cameraDistance, type Mat4, worldMatrix } from './scene3d';

export const LENS_PROPS = ['focus', 'focusBlur', 'fog', 'fogFrom', 'fogTo'] as const;
export const DEFAULT_FOG_COLOR = '#c9d3e0';
/** O desfoque (px num quadro de 1080) de um ponto no infinito com a força em 100. */
const BLUR_MAX = 120;

export interface Lens {
  world: Mat4;
  /** A distância da câmera até o ponto para onde ela olha. */
  D: number;
  focus: number;
  power: number;
  unit: number;
  fog: { power: number; from: number; to: number; color: string } | null;
}

/** A lente ligada no instante `t` (null: sem câmera, ou sem foco e sem neblina). */
export function lensAt(p: Project, t: number): Lens | null {
  const cam = activeCamera(p, t);
  if (!cam) return null;
  const v = (k: string) => evalClipProp(cam, k, t);
  const power = Math.max(0, v('focusBlur')) / 100;
  const fog = Math.min(1, Math.max(0, v('fog') / 100));
  if (!power && !fog) return null;
  const { width, height } = p.settings;
  return {
    world: cameraAt(p, t, cam).world,
    D: cameraDistance(width, height),
    focus: v('focus'),
    power,
    unit: Math.min(width, height) / 1080,
    fog: fog ? { power: fog, from: v('fogFrom'), to: v('fogTo'), color: cam.fogColor ?? DEFAULT_FOG_COLOR } : null,
  };
}

/** A distância do meio da camada até a câmera, no eixo para onde ela olha (px do projeto). */
function depthOf(p: Project, c: Layer3DClip, t: number, w: Mat4): number {
  const m = worldMatrix(p, c, t);
  // A câmera olha para −Z do espaço dela: a distância é a projeção de (camada − câmera) nesse eixo.
  const n = Math.hypot(w[8], w[9], w[10]) || 1;
  return -((m[12] - w[12]) * w[8] + (m[13] - w[13]) * w[9] + (m[14] - w[14]) * w[10]) / n;
}

/** A distância de cada camada até a câmera do instante. */
export function cameraDepth(p: Project, t: number): (c: Layer3DClip) => number {
  const { world } = cameraAt(p, t);
  return (c) => depthOf(p, c, t, world);
}

/** O Z da camada como o foco conta (o que pôr em `focus` para ela ficar nítida agora). */
export function focusFor(p: Project, c: Layer3DClip, t: number): number {
  const { width, height } = p.settings;
  return cameraDistance(width, height) - depthOf(p, c, t, cameraAt(p, t).world);
}

export interface LensLook {
  depth: number;
  blur: number;
  fog: { color: string; amount: number } | null;
}
export function lensLook(p: Project, c: Layer3DClip, t: number, lens: Lens): LensLook {
  const depth = depthOf(p, c, t, lens.world);
  const near = Math.max(lens.D * 0.02, depth);
  const at = Math.max(lens.D * 0.02, lens.D - lens.focus);
  // O círculo de confusão de uma lente: cresce com a distância do foco e mais depressa perto da câmera.
  const blur = Math.min(300, lens.power * BLUR_MAX * lens.unit * Math.abs(1 - at / near));
  const f = lens.fog;
  const z = lens.D - depth;
  const span = f ? f.from - f.to : 0;
  const amount = f ? f.power * (Math.abs(span) < 1 ? (z < f.from ? 1 : 0) : Math.min(1, Math.max(0, (f.from - z) / span))) : 0;
  return { depth, blur: blur > 0.3 * lens.unit ? blur : 0, fog: f && amount > 0.004 ? { color: f.color, amount } : null };
}

/** Uma camada do instante já com o desfoque e a neblina da lente (a camada do projeto não muda). */
export type Fogged = { fog?: { color: string; amount: number } };
export function throughLens<C extends Clip>(c: C, look: LensLook): C & Fogged {
  if (!look.blur && !look.fog) return c;
  const own = (c as { blur?: number }).blur ?? 0;
  return { ...c, ...(look.blur ? { blur: Math.hypot(own, look.blur) } : {}), ...(look.fog ? { fog: look.fog } : {}) };
}
