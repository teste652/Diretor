// O que os grupos de uma figura guardam (src/core/figures.ts): o grupo de fora diz que figura é, com que cores e que
// movimentos ela tem; o grupo de cada junta diz o papel dela (cabeça, braço...) e onde fica a ponta, para girar na prévia.

import type { Clip, Project, ShapeClip } from './model';

export const MOVE_IDS = ['falar', 'acenar', 'parado', 'andar', 'pastar', 'abaixar', 'vento', 'passear'] as const;
export type MoveId = (typeof MOVE_IDS)[number];
export const MOVE_LABEL: Record<MoveId, string> = { falar: 'Falar', acenar: 'Acenar', parado: 'Respirar', andar: 'Andar', pastar: 'Pastar', abaixar: 'Abaixar a cabeça', vento: 'Vento', passear: 'Passear' };

/** O ajuste de um movimento pronto. O trecho dele são os próprios pontos de animação (src/core/figureMoves.ts). */
export type MoveLook = {
  /** O tamanho dos gestos e o ritmo (1 = de fábrica). */
  force: number;
  speed: number;
  /** O sorteio: o mesmo número dá sempre os mesmos gestos. */
  seed: number;
  /** Só no Falar: os trechos com fala que ele segue (s desde o começo da figura). */
  speech?: [number, number][];
};
export interface FigureInfo {
  /** Qual das figuras prontas ("desenho": veio de um SVG com juntas). */
  id: string;
  /** As cores trocadas, por tinta (pele, roupa, la...). */
  colors?: Record<string, string>;
  /** O ajuste de cada movimento, pela etiqueta dos pontos dele ("falar", "falar 2"...). */
  moves?: Record<string, MoveLook>;
}
/** A junta: o papel e a ponta (px, a partir do ponto em que ela gira). */
export interface JointInfo {
  role: string;
  tip: [number, number];
}

const num = (v: unknown, a: number, b: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d);
export const FORCE = [0.1, 3] as const;
export const SPEED = [0.3, 3] as const;
const HEX = /^#[0-9a-f]{6}$/i;
const NAME = /^[a-z][a-z0-9_-]{0,39}$/i;

/** O movimento de uma etiqueta de pontos ("falar 2" é um Falar); undefined: não é de figura. */
export const moveOfTag = (tag: string | undefined): MoveId | undefined => {
  const m = /^([a-z]+)(?: \d{1,3})?$/.exec(tag ?? '')?.[1];
  return MOVE_IDS.find((x) => x === m);
};
export const readLook = (raw: unknown): MoveLook => {
  const r = (raw ?? {}) as Partial<MoveLook>;
  const speech = Array.isArray(r.speech) ? r.speech.filter((x) => Array.isArray(x) && x.length === 2 && x.every((v) => Number.isFinite(v)) && x[1] > x[0]).map(([a, b]): [number, number] => [Math.round(a * 100) / 100, Math.round(b * 100) / 100]) : [];
  return { force: num(r.force, ...FORCE, 1), speed: num(r.speed, ...SPEED, 1), seed: Math.round(num(r.seed, 1, 999_999, 1)), ...(speech.length ? { speech } : {}) };
};
export function readFigure(raw: unknown): FigureInfo | null {
  const r = raw as Partial<FigureInfo> | undefined;
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !NAME.test(r.id)) return null;
  const colors = Object.fromEntries(Object.entries(r.colors ?? {}).filter(([k, v]) => NAME.test(k) && typeof v === 'string' && HEX.test(v)));
  const moves = Object.fromEntries(Object.entries(r.moves ?? {}).flatMap(([k, v]) => (moveOfTag(k) ? [[k, readLook(v)]] : [])));
  return { id: r.id, ...(Object.keys(colors).length ? { colors } : {}), ...(Object.keys(moves).length ? { moves } : {}) };
}
export function readJoint(raw: unknown): JointInfo | null {
  const r = raw as Partial<JointInfo> | undefined;
  if (!r || typeof r !== 'object' || typeof r.role !== 'string' || !NAME.test(r.role) || !Array.isArray(r.tip)) return null;
  return { role: r.role, tip: [num(r.tip[0], -20_000, 20_000, 0), num(r.tip[1], -20_000, 20_000, 60)] };
}

export const figureInfo = (c: Clip | undefined): FigureInfo | undefined => (c?.kind === 'shape' ? c.group?.figure : undefined);
export const jointInfo = (c: Clip | undefined): JointInfo | undefined => (c?.kind === 'shape' ? c.group?.joint : undefined);

/** A figura em que a camada está (ela mesma, se for o grupo de fora). */
export function figureOf(p: Project, c: Clip | undefined): ShapeClip | undefined {
  for (let x = c, n = 0; x && n < 50; n++) {
    if (figureInfo(x)) return x as ShapeClip;
    const up = (x as { parentId?: string }).parentId;
    x = up ? p.clips.find((q) => q.id === up) : undefined;
  }
  return undefined;
}

/** As juntas da figura, de fora para dentro (na ordem em que foram postas). */
export function jointsOf(p: Project, root: Clip): ShapeClip[] {
  const inside = new Set([root.id]);
  const out: ShapeClip[] = [];
  const left = p.clips.filter((c): c is ShapeClip => c.kind === 'shape' && !!c.group && !!c.parentId);
  for (let more = true; more; ) {
    more = false;
    for (const c of left) {
      if (inside.has(c.id) || !inside.has(c.parentId!)) continue;
      inside.add(c.id);
      more = true;
      if (c.group!.joint) out.push(c);
    }
  }
  return out;
}
