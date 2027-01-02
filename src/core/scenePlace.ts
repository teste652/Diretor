// O lugar do que entra depois numa cena pronta (addFigure e addDrawing com `inside`): quem tem os pés mais embaixo fica na
// frente, como no chão de verdade, e a textura de papel continua por cima de tudo.

import { isGroup } from './attach';
import { figureInfo } from './figureInfo';
import { LEVEL_MAX } from './layerExtras';
import type { Clip, Layer3DFields, Project, ShapeClip } from './model';
import type { Op } from './operations';
import { evalClipProp } from './properties';

export type PlaceInScene = {
  /** O grupo em que entra (uma cena pronta). */
  inside?: string;
  /** Logo atrás desta figura da cena. */
  behind?: string;
  /** Logo na frente desta figura da cena (o vaso em cima da mesa). */
  over?: string;
  /** Na frente de todos. */
  front?: boolean;
};
export const PLACE_KEYS = ['inside', 'behind', 'over', 'front'];

const levelOf = (c: Clip): number => (c as Layer3DFields).level ?? 0;
const isGrain = (c: Clip): boolean => c.kind === 'shape' && c.shape.pattern?.type === 'paper';
const isBack = (c: Clip): boolean => ['campo', 'sala'].includes(figureInfo(c)?.id ?? '');
const kidsOf = (p: Project, id: string): Clip[] =>
  p.clips.map((c, i) => ({ c, i })).filter(({ c }) => (c as Layer3DFields).parentId === id).sort((a, b) => levelOf(a.c) - levelOf(b.c) || a.i - b.i).map(({ c }) => c);

export function placeErrors(p: Project, s: Record<string, unknown>): string[] {
  const find = (id: unknown) => (typeof id === 'string' ? p.clips.find((c) => c.id === id) : undefined);
  const scene = find(s.inside);
  if (s.inside === undefined) return PLACE_KEYS.slice(1).some((k) => s[k] !== undefined) ? ['behind, over e front só valem com inside (o grupo da cena).'] : [];
  if (!scene || !isGroup(scene)) return ['inside: o id de um grupo (uma cena de addScene).'];
  const out: string[] = [];
  for (const k of ['behind', 'over'] as const) if (s[k] !== undefined && (find(s[k]) as Layer3DFields | undefined)?.parentId !== s.inside) out.push(`${k}: o id de uma figura que está dentro dessa cena (${kidsOf(p, scene.id).filter((c) => !isGrain(c)).map((c) => c.id).slice(0, 20).join(', ')}).`);
  if (s.front !== undefined && typeof s.front !== 'boolean') out.push('front: true ou false.');
  if (['behind', 'over', 'front'].filter((k) => s[k]).length > 1) out.push('behind, over ou front: um só.');
  return out;
}

/** O nível do que entra com os pés em `y`, e quem sobe um nível para continuar na frente dele. */
export function placeInScene(p: Project, s: PlaceInScene, y: number): { level?: number; lift: Op[] } {
  if (!s.inside) return { lift: [] };
  const kids = kidsOf(p, s.inside);
  const foot = (c: Clip): number => (isGroup(c) ? ((c as ShapeClip).group?.y ?? 0) + evalClipProp(c, 'y', c.start) : evalClipProp(c, 'y', c.start) + (c.kind === 'shape' ? c.shape.height / 2 : 0));
  const grain = kids.findIndex(isGrain);
  const top = grain < 0 ? kids.length : grain;
  const floor = kids.reduce((last, c, i) => (isBack(c) ? i : last), -1) + 1;
  const near = kids.findIndex((c, i) => i >= floor && i < top && foot(c) > y + 1);
  const at = s.behind ? kids.findIndex((c) => c.id === s.behind) : s.over ? kids.findIndex((c) => c.id === s.over) + 1 : s.front || near < 0 ? top : near;
  const level = at > 0 ? levelOf(kids[at - 1]) : 0;
  // Quem está dali para a frente sobe junto: a ordem entre eles não muda.
  const lift = kids.slice(at).map((c): Op => ({ op: 'updateClip', clipId: c.id, set: { level: Math.min(LEVEL_MAX, levelOf(c) + 1) } }));
  return { ...(level ? { level } : {}), lift };
}
/** O que entra numa cena sem tempo pedido fica nela do começo ao fim. */
export function timeInScene<T extends PlaceInScene & { at?: number; duration?: number }>(p: Project, s: T): T {
  const g = s.inside ? p.clips.find((c) => c.id === s.inside) : undefined;
  if (!g || (s.at !== undefined && s.duration !== undefined)) return s;
  const at = s.at ?? g.start;
  return { ...s, at, duration: s.duration ?? Math.max(0.1, g.start + g.duration - at) };
}
/** A cor da sombra no chão desta cena (verde no campo, areia no deserto, marrom dentro de casa). */
export const shadeOfScene = (p: Project, scene: string | undefined): string | undefined => {
  const kids = new Set(p.clips.filter((c) => scene && (c as Layer3DFields).parentId === scene).map((c) => c.id));
  const c = p.clips.find((q): q is ShapeClip => q.kind === 'shape' && q.id.endsWith('_sombra') && kids.has(q.parentId ?? ''));
  return c?.shape.color;
};
