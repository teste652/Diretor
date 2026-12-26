// O que o grupo de um mapa guarda (src/core/maps.ts): o lugar, o visual e o enquadramento, para pôr mais coisas nele
// depois sem mexer no que já está lá.

import type { MapView } from './geo/view';
import type { Clip, Project, ShapeClip } from './model';

export interface MapInfo {
  place: string;
  look: string;
  color?: string;
  view: MapView;
}

export function readMapInfo(raw: unknown): MapInfo | undefined {
  const r = raw as MapInfo | undefined;
  const v = r?.view;
  if (!r || typeof r.place !== 'string' || !v || !['plano', 'globo', 'mundo'].includes(v.proj) || ![v.lon, v.lat, v.x, v.y, v.k].every((n) => typeof n === 'number' && Number.isFinite(n)) || !(v.k > 0)) return undefined;
  return {
    place: r.place,
    look: typeof r.look === 'string' ? r.look : 'escuro',
    ...(typeof r.color === 'string' ? { color: r.color } : {}),
    view: { proj: v.proj, lon: v.lon, lat: v.lat, x: v.x, y: v.y, k: v.k },
  };
}

/** O mapa que este clipe é (undefined: não é um mapa). */
export const mapInfo = (c: Clip | undefined): MapInfo | undefined => (c?.kind === 'shape' ? c.group?.map : undefined);

/** Onde entram as coisas novas do mapa: no grupo dele, ou, com o zoom do globo, no mapa de dentro (o que fica no fim). */
export const mapHome = (p: Project, g: ShapeClip): ShapeClip => (p.clips.find((c) => (c as { parentId?: string }).parentId === g.id && !!mapInfo(c)) as ShapeClip | undefined) ?? g;
