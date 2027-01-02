// O que os grupos de uma figura guardam (src/core/figures.ts): o grupo de fora diz que figura é, com que cores e que
// movimentos ela tem; o grupo de cada junta diz o papel dela (cabeça, braço...) e onde fica a ponta, para girar na prévia.

import type { Clip, Project, ShapeClip } from './model';

export const MOVE_IDS = ['falar', 'ouvir', 'acenar', 'parado', 'andar', 'pastar', 'abaixar', 'vento', 'passear', 'voar', 'correr', 'entrar', 'batizar', 'olhar', 'abrir', 'juntar', 'brilhar', 'iluminar'] as const;
export type MoveId = (typeof MOVE_IDS)[number];
export const MOVE_LABEL: Record<MoveId, string> = { falar: 'Falar', ouvir: 'Ouvir', acenar: 'Acenar', parado: 'Respirar', andar: 'Andar', pastar: 'Pastar', abaixar: 'Abaixar a cabeça', vento: 'Vento', passear: 'Passear', voar: 'Voar', correr: 'Água correndo', entrar: 'Entrar na água', batizar: 'Batizar', olhar: 'Olhar para o céu', abrir: 'Abrir o céu', juntar: 'Juntar as nuvens', brilhar: 'Brilhar com a voz', iluminar: 'Encher de luz' };

/** O ajuste de um movimento pronto. O trecho dele são os próprios pontos de animação (src/core/figureMoves.ts). */
export type MoveLook = {
  /** O tamanho dos gestos e o ritmo (1 = de fábrica). */
  force: number;
  speed: number;
  /** O sorteio: o mesmo número dá sempre os mesmos gestos. */
  seed: number;
  /** Só no Falar e no Brilhar: os trechos com fala que ele segue (s desde o começo da figura). */
  speech?: [number, number][];
};
export interface FigureInfo {
  /** Qual das figuras prontas ("desenho": veio de um SVG com juntas). */
  id: string;
  /** As cores trocadas, por tinta (pele, roupa, la...). */
  colors?: Record<string, string>;
  /** O ajuste de cada movimento, pela etiqueta dos pontos dele ("falar", "falar 2"...). */
  moves?: Record<string, MoveLook>;
  /** Entrou virada: a luz e a sombra de lado estão trocadas nos planos. */
  flip?: true;
}
/** A junta: o papel e a ponta (px, a partir do ponto em que ela gira). */
export interface JointInfo {
  role: string;
  tip: [number, number];
}

/** Uma forma que dobra junto com uma junta do mesmo personagem: o pano com o braço (src/core/follow.ts). */
export interface FollowSpec {
  /** O papel da junta (bracoD, pernaE...). */
  role: string;
  /** Onde ela e a junta se tocam (px a partir do meio do quadro, com o personagem na pose de fábrica). Sem: o meio da parte. */
  at?: [number, number];
  /** Até onde a dobra chega (px em volta desse ponto). Sem: conforme o tamanho da parte. */
  reach?: number;
  /** Quanto acompanha (1, sem: inteira no ponto em que se tocam). */
  amount?: number;
}
export const FOLLOW_MAX = 4;

const num = (v: unknown, a: number, b: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d);
export const FORCE = [0.1, 3] as const;
export const SPEED = [0.3, 3] as const;
const HEX = /^#[0-9a-f]{6}$/i;
const NAME = /^[a-z][a-z0-9_-]{0,119}$/i;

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
  return { id: r.id, ...(Object.keys(colors).length ? { colors } : {}), ...(Object.keys(moves).length ? { moves } : {}), ...(r.flip === true ? { flip: true as const } : {}) };
}
export function readJoint(raw: unknown): JointInfo | null {
  const r = raw as Partial<JointInfo> | undefined;
  if (!r || typeof r !== 'object' || typeof r.role !== 'string' || !NAME.test(r.role) || !Array.isArray(r.tip)) return null;
  return { role: r.role, tip: [num(r.tip[0], -20_000, 20_000, 0), num(r.tip[1], -20_000, 20_000, 60)] };
}

/** O que a forma acompanha, lido do disco ou pedido (undefined: nada). */
export function readFollow(raw: unknown): FollowSpec[] | undefined {
  const list = (Array.isArray(raw) ? raw : []).flatMap((v): FollowSpec[] => {
    const r = v as Partial<FollowSpec> | null;
    if (!r || typeof r !== 'object' || typeof r.role !== 'string' || !NAME.test(r.role)) return [];
    const at = Array.isArray(r.at) && r.at.length === 2 && r.at.every((n) => Number.isFinite(n)) ? r.at : null;
    const amount = num(r.amount, 0, 2, 1);
    return amount ? [{ role: r.role, ...(at ? { at: [num(at[0], -20_000, 20_000, 0), num(at[1], -20_000, 20_000, 0)] } : {}), ...(r.reach !== undefined ? { reach: num(r.reach, 1, 20_000, 150) } : {}), ...(amount !== 1 ? { amount } : {}) }] : [];
  });
  return list.length ? list.slice(0, FOLLOW_MAX) : undefined;
}
/** O que está errado em shape.follow. */
export function followErrors(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > FOLLOW_MAX) return [`shape.follow: até ${FOLLOW_MAX} juntas, [{"role","at"?:[x,y],"reach"?,"amount"?}], ou null (não acompanha).`];
  return v.flatMap((q) => {
    const r = (q ?? {}) as Record<string, unknown>;
    const extra = Object.keys(r).filter((k) => !['role', 'at', 'reach', 'amount'].includes(k));
    if (extra.length) return [`shape.follow.${extra[0]} não existe (use role, at, reach, amount).`];
    if (typeof r.role !== 'string' || !NAME.test(r.role)) return ['shape.follow.role: o papel da junta (bracoD, pernaE...).'];
    if (r.at !== undefined && (!Array.isArray(r.at) || r.at.length !== 2 || !r.at.every((n) => typeof n === 'number' && Number.isFinite(n)))) return ['shape.follow.at: [x, y], onde a forma toca a junta (px a partir do meio do quadro).'];
    if (r.reach !== undefined && !(typeof r.reach === 'number' && r.reach >= 1 && r.reach <= 20_000)) return ['shape.follow.reach (até onde a dobra chega, px) vai de 1 a 20000.'];
    if (r.amount !== undefined && !(typeof r.amount === 'number' && r.amount >= 0 && r.amount <= 2)) return ['shape.follow.amount (quanto acompanha) vai de 0 a 2.'];
    return [];
  });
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
