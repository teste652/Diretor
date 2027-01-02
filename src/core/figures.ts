// Personagens e cenário prontos (Estilos › Animação Nutshell), no estilo recorte de papel: cada um é um grupo com uma junta
// por parte do corpo (um grupo com o ponto em que ela gira) e uma forma por plano de papel. São camadas comuns: dá para
// abrir, trocar a cor, girar uma parte e pôr pontos de animação. Os movimentos prontos ficam em src/core/figureMoves.ts.

import { BACKDROPS, PLACE_ART } from './figurePlaces';
import { FIGURE_ART, type FigureArt, type FigurePart, HILLS, type Plane } from './figureArt';
import { CAST, castArt, lookErrors, lookName, lookOf, turnLight } from './figureCast';
import { SKY_ART, SKY_SCENERY } from './figureSky';
import { baptismArt, WATER_ART } from './figureWater';
import { type P3, cutPath, f1, points } from './figureCorners';
import { figureInfo } from './figureInfo';
import { PLACE_KEYS, type PlaceInScene, placeInScene, timeInScene } from './scenePlace';
import { freshName } from './kit';
import { type Clip, type Project, newId, projectDuration } from './model';
import type { NewClipSpec, Op } from './operations';
import { frontLevelAt } from './stack';
import { type RimSpec, scaleRim } from './rim';
import { flattenPath, polyBox } from './svgPath';
import { retint, shadeOf } from './tint';
import { round } from './time';

/** As medidas do desenho: um quadro de 941 px de altura por 1671 de largura. */
const ART_W = 1671;
const ART_H = 941;

export interface FigureDef {
  id: string;
  label: string;
  kind: 'personagens' | 'cenario';
  /** O movimento que a tela já liga quando ela entra. */
  move?: 'voar' | 'correr' | 'batizar' | 'abrir' | 'brilhar' | 'falar' | 'ouvir' | 'pastar' | 'abaixar' | 'vento' | 'passear';
}
export const FIGURES: FigureDef[] = [
  { id: 'homem', label: 'Homem de túnica', kind: 'personagens', move: 'falar' },
  ...CAST.map(({ id, label, move }): FigureDef => ({ id, label, kind: 'personagens', move })),
  { id: 'ovelha', label: 'Ovelha', kind: 'personagens', move: 'pastar' },
  { id: 'ovelha2', label: 'Ovelha de orelha escura', kind: 'personagens', move: 'pastar' },
  { id: 'ovelhaDeitada', label: 'Ovelha deitada', kind: 'personagens', move: 'abaixar' },
  { id: 'campo', label: 'Campo com céu', kind: 'cenario' },
  { id: 'arvore', label: 'Árvore', kind: 'cenario', move: 'vento' },
  { id: 'mato', label: 'Folhagem', kind: 'cenario', move: 'vento' },
  { id: 'nuvem', label: 'Nuvem', kind: 'cenario', move: 'passear' },
  { id: 'pedra', label: 'Pedra', kind: 'cenario' },
  { id: 'vaca', label: 'Vaca', kind: 'personagens', move: 'pastar' },
  { id: 'boi', label: 'Boi', kind: 'personagens', move: 'pastar' },
  { id: 'pomba', label: 'Pomba', kind: 'personagens', move: 'voar' },
  { id: 'pombaLuz', label: 'Pomba de luz', kind: 'personagens', move: 'voar' },
  { id: 'rio', label: 'Rio', kind: 'cenario', move: 'correr' },
  { id: 'agua', label: 'Água na frente', kind: 'cenario', move: 'correr' },
  { id: 'batismo', label: 'Batismo no rio', kind: 'cenario', move: 'batizar' },
  { id: 'ceu', label: 'Só o céu', kind: 'cenario' },
  { id: 'ceuAberto', label: 'Céu se abrindo', kind: 'cenario', move: 'abrir' },
  { id: 'ceuVoz', label: 'Nuvens que brilham', kind: 'cenario', move: 'brilhar' },
  { id: 'casa', label: 'Casa', kind: 'cenario' },
  { id: 'sala', label: 'Dentro de casa', kind: 'cenario' },
  { id: 'mesa', label: 'Mesa', kind: 'cenario' },
  { id: 'banco', label: 'Banco', kind: 'cenario' },
  { id: 'vaso', label: 'Vaso de barro', kind: 'cenario' },
  { id: 'paes', label: 'Pães', kind: 'cenario' },
  { id: 'lamparina', label: 'Lamparina', kind: 'cenario', move: 'vento' },
  { id: 'papel', label: 'Textura de papel', kind: 'cenario' },
];
/** Uma pessoa montada de pedaços ("pessoa-longo-barba") também é uma figura. */
export const figureDef = (id: unknown): FigureDef | undefined => FIGURES.find((f) => f.id === id) ?? (lookOf(id) && !lookErrors(String(id)).length ? { id: String(id), label: lookName(lookOf(id)!), kind: 'personagens', move: 'ouvir' } : undefined);
export const TINT_LABEL: Record<string, string> = { pele: 'Pele e focinho', cabelo: 'Cabelo e barba', roupa: 'Túnica', manto: 'Manto', couro: 'Cinto e sandália', la: 'Lã', madeira: 'Cajado', ouro: 'Coroa', metal: 'Capacete', tronco: 'Tronco', copa: 'Copa', folhas: 'Folhas', nuvem: 'Nuvem', pedra: 'Pedra', ceu: 'Céu', campo: 'Campo', sombra: 'Sombra', olhos: 'Olhos', detalhe: 'Faixas e franja', objeto: 'O que leva na mão', papiro: 'Rolo', gemas: 'Pedras', pelo: 'Pelo', pena: 'Penas', agua: 'Água', areia: 'Areia', brilho: 'Brilho', luz: 'Luz', pele2: 'Pele de quem batiza', cabelo2: 'Cabelo de quem batiza', roupa2: 'Roupa de quem batiza', couro2: 'Cinto de quem batiza', olhos2: 'Olhos de quem batiza', bico: 'Bico', mancha: 'Manchas', focinho: 'Focinho', chifre: 'Chifres', casco: 'Cascos', parede: 'Parede', chao: 'Chão', barro: 'Barro', pao: 'Pão', chama: 'Chama' };

const SKY = ['#bde4f7', '#cdebf9'];
const SHADE = '#0a5f12';
/** O cenário: o céu e os morros, do tamanho do quadro. */
const FIELD: FigureArt = {
  id: 'campo',
  parts: [
    { key: 'fundo', name: '', planes: [['Céu', 'ceu', '0,-20:0 1671,-20:0 1671,660:0 0,660:0', SKY[0], SKY[1], 90], ...HILLS.map(([name, pts, c, c2, a]): Plane => [name, 'campo', pts, c, ...(c2 ? ([c2, a] as [string, number | undefined]) : ([] as [])) ] as Plane)] },
  ],
};
/** O fundo do tamanho do quadro (campo, sala): cobre o quadro inteiro em qualquer formato. */
export const isBackdrop = (id: string): boolean => id === 'campo' || id === 'ceu' || BACKDROPS.some((b) => b.id === id);
export const figureArt = (id: string): FigureArt | undefined => (id === 'campo' ? FIELD : id === 'batismo' ? baptismArt() : ([...FIGURE_ART, ...PLACE_ART, ...WATER_ART, ...SKY_SCENERY, SKY_ART, ...BACKDROPS].find((a) => a.id === id) ?? castArt(id)));

/** O desenho com a luz do lado certo. */
function litArt(art: FigureArt, flip: boolean | undefined): FigureArt {
  if (!flip || !art.parts.some((q) => q.key === 'corpo')) return art;
  const base = figureTints(art.id);
  return { ...art, parts: art.parts.map((q) => ({ ...q, planes: turnLight(q.planes, base) })) };
}

// ---- desenho

const drawn = new Map<string, { d: string; box: [number, number, number, number] }>();
function planePath(pts: string, flip: boolean) {
  const key = (flip ? '-' : '') + pts;
  let got = drawn.get(key);
  if (!got) {
    const d = cutPath(points(pts).map(([x, y, r]): P3 => [flip ? -x : x, y, r]));
    drawn.set(key, (got = { d, box: polyBox(flattenPath(d)) }));
  }
  return got;
}

/** A sombra no chão: uma bolacha de lados visíveis, mais larga que alta. */
const shadowPts = ([x, y, w, h]: [number, number, number, number]): string =>
  Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2;
    return `${f1(x + (Math.cos(a) * w) / 2)},${f1(y + (Math.sin(a) * h) / 2)}:4`;
  }).join(' ');

// ---- cores

export { retint };
const area = (pts: string): number => {
  const P = points(pts);
  let s = 0;
  for (let i = 0; i < P.length; i++) s += P[i][0] * P[(i + 1) % P.length][1] - P[(i + 1) % P.length][0] * P[i][1];
  return Math.abs(s / 2);
};
/** As tintas da figura e a cor de cada uma: a do plano maior. */
export function figureTints(id: string): Record<string, string> {
  const big: Record<string, number> = {};
  const out: Record<string, string> = {};
  for (const part of figureArt(id)?.parts ?? [])
    for (const [, tint, pts, color] of part.planes) {
      const a = area(pts);
      if (a > (big[tint] ?? 0)) [big[tint], out[tint]] = [a, color.slice(0, 7)];
    }
  return out;
}

// ---- montar

/** A camada só com a sombra da beirada não tem cor de dentro. */
const CLEAR = '#00000000';
const rimId = (gid: string, i: number) => `${gid}_${i + 1}_beirada`;

export type AddFigureSpec = {
  figure: string;
  at?: number;
  duration?: number;
  /** O lugar dos pés (o chão da figura), em px a partir do meio do quadro. */
  x?: number;
  y?: number;
  scale?: number;
  /** Virada para o outro lado. */
  flip?: boolean;
  /** Cores por tinta: { pele, cabelo, roupa, manto, couro, la... }. */
  colors?: Record<string, string>;
  name?: string;
  id?: string;
} & PlaceInScene;
export const ADD_FIGURE_KEYS = ['figure', 'at', 'duration', 'x', 'y', 'scale', 'flip', 'colors', 'name', 'id', ...PLACE_KEYS];
const px = (v: number) => Math.round(v * 100) / 100 || 0;

/** O ponto do desenho em que a figura se apoia (o grupo de fora): o chão dela, ou o meio. */
export function figureFoot(art: FigureArt): [number, number] {
  if (isBackdrop(art.id)) return [ART_W / 2, ART_H / 2];
  if (art.foot) return art.foot;
  if (art.ground) return [art.ground[0], art.ground[1]];
  const box = artBox(art);
  return [box[0] + box[2] / 2, box[1] + box[3] / 2];
}
export const artBox = (art: FigureArt): [number, number, number, number] => polyBox(art.parts.flatMap((q) => q.planes.map((pl) => ({ pts: points(pl[2]).map(([x, y]): [number, number] => [x, y]), closed: true }))));
/** Onde a figura entra sem lugar pedido: a pessoa com folga em cima, a nuvem no alto, o resto no chão. */
const homeOf = (id: string): [number, number] => (isBackdrop(id) ? [0, 0] : id === 'nuvem' ? [0, -0.36] : id.startsWith('pomba') ? [0, -0.2] : id === 'arvore' ? [0.27, 0.34] : [0, 0.44]);

/** Até o fim do vídeo, se ele acaba logo; senão, uma cena de 8 s. */
const figureDuration = (p: Project, at: number): number => {
  const left = projectDuration(p) - at;
  return left > 0.5 && left <= 15 ? round(left) : 8;
};

/** As camadas da figura, num passo só. */
export function figureOps(p: Project, spec: AddFigureSpec): Op[] {
  const s = timeInScene(p, spec);
  const def = figureDef(s.figure)!;
  if (s.figure === 'papel') return paperOps(p, s);
  const art = litArt(figureArt(s.figure)!, s.flip);
  const { width: W, height: H } = p.settings;
  const scene = isBackdrop(s.figure);
  const k = (scene ? Math.max(W / ART_W, H / ART_H) : Math.min(W, H) / ART_H) * (s.scale ?? 1);
  const at = round(s.at ?? 0);
  const duration = round(s.duration ?? figureDuration(p, at));
  const [hx, hy] = homeOf(s.figure);
  const [x0, y0] = [s.x ?? px(hx * W), s.y ?? px(hy * H)];
  const foot = figureFoot(art);
  const side = s.flip ? -1 : 1;
  const X = (x: number) => px(x0 + (x - foot[0]) * k * side);
  const Y = (y: number) => px(y0 + (y - foot[1]) * k);
  const id = s.id ?? newId('fig');
  const place = placeInScene(p, s, y0);
  const level = s.inside ? (place.level ?? 0) : frontLevelAt(p, at, at + duration);
  const colors = Object.fromEntries(Object.entries(s.colors ?? {}).map(([a, b]) => [a, b.toLowerCase()]));
  const base = figureTints(s.figure);
  const ops: Op[] = [...place.lift];
  const add = (clip: Omit<NewClipSpec, 'kind'>) => ops.push({ op: 'addClip', clip: { kind: 'shape', start: at, duration, ...clip } as NewClipSpec });
  add({ id, name: freshName(p, s.name?.trim() || def.label), group: { x: px(x0), y: px(y0), together: true, figure: { id: s.figure, ...(s.flip ? { flip: true } : {}), ...(Object.keys(colors).length ? { colors } : {}) } }, ...(s.inside ? { parentId: s.inside } : {}), ...(level ? { level } : {}) });
  const plane = (pid: string, parentId: string, [name, tint, pts, color, color2, angle, soft]: Plane, opacity = 1, bends?: FigurePart['with'], rim?: RimSpec, shut?: boolean) => {
    const { d, box } = planePath(pts, !!s.flip);
    const paint = (c: string) => (colors[tint] && base[tint] ? retint(c, base[tint], colors[tint]) : c);
    const shape = { type: 'path' as const, radius: 0, d, width: size(box[2] * k), height: size(box[3] * k), ...(rim ? { color: CLEAR, rim: scaleRim({ ...rim, color: dusk(paint(color), [name, tint, pts, color]) }, k) } : { color: paint(color) }), ...(soft ? { blur: px(soft * k) } : {}), ...(color2 && !rim ? { color2: paint(color2), angle: s.flip ? flipAngle(angle ?? 90) : (angle ?? 90) } : {}), ...(bends ? { follow: bends.map(([role, x, y, reach, amount]) => ({ role, at: [X(x), Y(y)] as [number, number], reach: px(reach * k), ...(amount !== undefined ? { amount } : {}) })) } : {}) };
    add({ id: pid, name, parentId, shape });
    // A caixa já vem espelhada: volta para o desenho antes de achar o lugar.
    const cx = X(side * (box[0] + box[2] / 2));
    const cy = Y(box[1] + box[3] / 2);
    if (cx) ops.push({ op: 'setProperty', clipId: pid, prop: 'x', value: cx });
    if (cy) ops.push({ op: 'setProperty', clipId: pid, prop: 'y', value: cy });
    if (shut) ops.push({ op: 'setProperty', clipId: pid, prop: 'stretchY', value: 0 });
    if (opacity < 1) ops.push({ op: 'setProperty', clipId: pid, prop: 'opacity', value: opacity });
  };
  if (art.ground) plane(`${id}_sombra`, id, ['Sombra no chão', 'sombra', shadowPts(art.ground), colors.sombra ?? SHADE], 0.8);
  const ids = new Map<string, string>();
  for (const part of art.parts) {
    const home = part.in ? ids.get(part.in)! : id;
    const gid = `${id}_${part.key}`;
    if (part.at) {
      ids.set(part.key, gid);
      add({ id: gid, name: part.name, parentId: home, group: { x: X(part.at[0]), y: Y(part.at[1]), joint: { role: part.key, tip: tipOf(part, k, side) } } });
      if (part.faint) ops.push({ op: 'setProperty', clipId: gid, prop: 'opacity', value: 0 });
    }
    part.planes.forEach((pl, i) => {
      plane(`${gid}_${i + 1}`, part.at ? gid : home, pl, 1, part.with, undefined, part.shut);
      const edge = rimAfter(part.planes, i);
      if (edge) plane(rimId(gid, i), part.at ? gid : home, [`${edge.base[0]}: beirada`, ...edge.base.slice(1)] as Plane, 1, part.with, edge.rim, part.shut);
    });
  }
  return ops;
}
/** A textura de papel: uma forma do tamanho do quadro, na frente do que já está ali, só com o grão. */
function paperOps(p: Project, s: AddFigureSpec): Op[] {
  const at = round(s.at ?? 0);
  const { width, height } = p.settings;
  const id = s.id ?? newId('shp');
  const level = s.inside ? 0 : frontLevelAt(p, at, at + round(s.duration ?? figureDuration(p, at)));
  const u = Math.min(width, height) / 1080;
  return [{ op: 'addClip', clip: { kind: 'shape', id, name: freshName(p, s.name?.trim() || 'Textura de papel'), start: at, duration: round(s.duration ?? figureDuration(p, at)), shape: { type: 'rect', width, height, radius: 0, color: '#00000000', pattern: { type: 'paper', color: '#3b2410', size: Math.max(2, px(2 * u)), width: 5 } }, ...(s.inside ? { parentId: s.inside } : {}), ...(level ? { level } : {}) } }];
}
const tipOf = (q: FigurePart, k: number, side: number): [number, number] => [px((q.tip![0] - q.at![0]) * k * side), px((q.tip![1] - q.at![1]) * k)];
const size = (v: number) => Math.max(1, Math.min(8000, px(v)));
const flipAngle = (a: number) => (((180 - a) % 360) + 360) % 360;

/** O que está errado no pedido. */
export function figureErrors(s: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof s.figure === 'string' && s.figure.startsWith('pessoa') && lookErrors(s.figure).length) return lookErrors(s.figure);
  if (!figureDef(s.figure)) return [`figure: ${FIGURES.map((f) => f.id).join(', ')}.`];
  const num = (k: string, a: number, b: number) => {
    const v = s[k];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < a || v > b)) out.push(`${k} vai de ${a} a ${b}.`);
  };
  num('at', 0, 36_000);
  num('duration', 0.1, 36_000);
  num('x', -10_000, 10_000);
  num('y', -10_000, 10_000);
  num('scale', 0.05, 10);
  if (s.flip !== undefined && typeof s.flip !== 'boolean') out.push('flip: true ou false.');
  if (s.name !== undefined && (typeof s.name !== 'string' || s.name.length > 120)) out.push('name deve ser um texto de até 120 letras.');
  out.push(...colorErrors(String(s.figure), s.colors));
  return out;
}
function colorErrors(figure: string, colors: unknown): string[] {
  if (colors === undefined) return [];
  if (!colors || typeof colors !== 'object' || Array.isArray(colors)) return ['colors: {"pele":"#rrggbb", ...}.'];
  const tints = [...Object.keys(figureTints(figure)), 'sombra'];
  return Object.entries(colors).flatMap(([k, v]) => (!tints.includes(k) ? [`colors: esta figura tem ${tints.join(', ')}.`] : typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v) ? [`colors.${k}: uma cor #rrggbb.`] : []));
}

// ---- trocar as cores depois

export type PaintFigureSpec = { clipId: string; colors: Record<string, string> };
export function paintErrors(p: Project, s: Record<string, unknown>): string[] {
  const f = figureInfo(p.clips.find((c) => c.id === s.clipId));
  if (!f) return ['clipId: o grupo de uma figura (addFigure).'];
  if (!figureArt(f.id)) return ['Esta figura veio de um desenho: troque a cor de cada forma.'];
  return s.colors === undefined ? ['colors: {"pele":"#rrggbb", ...}.'] : colorErrors(f.id, s.colors);
}
/** Troca a cor de uma tinta em todos os planos dela. Um plano que a pessoa pintou à mão fica como ela deixou. */
export function paintOps(p: Project, s: PaintFigureSpec): Op[] {
  const root = p.clips.find((c) => c.id === s.clipId)!;
  const f = figureInfo(root)!;
  const art = litArt(figureArt(f.id)!, f.flip);
  const base = figureTints(f.id);
  const had = f.colors ?? {};
  const byId = new Map<string, Clip>(p.clips.map((c) => [c.id, c]));
  const ops: Op[] = [];
  const planes: [string, Plane][] = art.parts.flatMap((q) => q.planes.map((pl, i): [string, Plane] => [`${root.id}_${q.key}_${i + 1}`, pl]));
  for (const [pid, [, tint, , color, color2]] of planes) {
    const to = s.colors[tint];
    const c = byId.get(pid);
    if (!to || c?.kind !== 'shape') continue;
    const of = (hex: string, by: string | undefined) => (by ? retint(hex, base[tint], by) : hex);
    const set: Record<string, string> = {};
    if (c.shape.color === of(color, had[tint])) set.color = of(color, to);
    if (color2 && c.shape.color2 === of(color2, had[tint])) set.color2 = of(color2, to);
    if (Object.keys(set).length) ops.push({ op: 'updateClip', clipId: pid, set: { shape: set } });
  }
  for (const q of art.parts)
    q.planes.forEach((_, i) => {
      const edge = rimAfter(q.planes, i);
      const c = edge && byId.get(rimId(`${root.id}_${q.key}`, i));
      const to = edge && s.colors[edge.base[1]];
      if (!to || c?.kind !== 'shape' || !c.shape.rim) return;
      const [, tint, , color] = edge.base;
      const of = (by: string | undefined) => dusk(by ? retint(color, base[tint], by) : color, edge.base);
      if (c.shape.rim.color === of(had[tint])) ops.push({ op: 'updateClip', clipId: c.id, set: { shape: { rim: { color: of(to) } } } });
    });
  const shade = byId.get(`${root.id}_sombra`);
  if (s.colors.sombra && shade?.kind === 'shape') ops.push({ op: 'updateClip', clipId: shade.id, set: { shape: { color: s.colors.sombra } } });
  const g = (root as Extract<Clip, { kind: 'shape' }>).group!;
  ops.push({ op: 'writeClip', clip: { ...root, group: { ...g, figure: { ...f, colors: { ...had, ...s.colors } } } } as Clip });
  return ops;
}

// ---- a sombra suave na beirada

/** A sombra da beirada de cada tinta: a força, o escuro dela (vezes a claridade da cor), até onde entra e para onde pesa. */
const RIM: Record<string, [power: number, dark: number, size: number, shift: number]> = { cabelo: [0.8, 0.5, 30, -5], pele: [1, 0.8, 30, -14], couro: [0.7, 0.55, 26, -4], manto: [0.4, 0.66, 40, -6], metal: [0.5, 0.6, 32, -6], ouro: [0.45, 0.65, 20, -3], objeto: [0.6, 0.6, 32, -6], madeira: [0.4, 0.6, 20, -3], roupa: [0.35, 0.84, 34, -6], la: [0.3, 0.84, 34, -6], tronco: [0.5, 0.6, 40, -6], copa: [0.3, 0.66, 46, -8], folhas: [0.4, 0.6, 22, -4], nuvem: [0.35, 0.84, 26, -4], pedra: [0.5, 0.6, 26, -5], pelo: [0.55, 0.72, 40, -8], pena: [0.4, 0.78, 16, -3], agua: [0.3, 0.7, 30, -4], bico: [0.4, 0.7, 7, -1], focinho: [0.5, 0.7, 20, -4], mancha: [0.5, 0.66, 24, -4], chifre: [0.5, 0.7, 12, -2], parede: [0.35, 0.72, 46, -8], barro: [0.6, 0.6, 26, -6], pao: [0.5, 0.66, 20, -4] };
const NO_RIM = /^(Sombra|Asa$|(Pelo|Lã) do pescoço|Tira|Sola|Braço|Mão|Dedos|Polegar|Manga|Peito$|Pele|Pescoço|Dobra|Faixa|Listra|Fio|Gola do manto|Corda|Pedra|Sino|Romã|Borla|Punho|Alça|Pães|Barra|Sobrancelha|Olho)/;
/** A sombra da beirada que entra depois do plano `i`: a da peça que acaba nele ("Cabelo", "Cabelo: luz"...). null: nenhuma. */
export function rimAfter(planes: readonly Plane[], i: number): { base: Plane; rim: RimSpec } | null {
  const own = planes[i];
  if (own[1] === 'manto' && FOLD.test(own[0])) return { base: own, rim: foldRim(own) };
  if (planes[i + 1]?.[0].includes(':')) return null;
  let j = i;
  while (j > 0 && planes[j][0].includes(':')) j--;
  const base = planes[j];
  const look = rimLook(base);
  if (!look || NO_RIM.test(base[0]) || (j !== i && !planes[i][0].startsWith(base[0]))) return null;
  return { base, rim: { color: dusk(base[3], base), size: look[2], x: look[3], y: base[1] === 'pele' ? -2 : look[3] * 0.7 } };
}
/** As dobras do manto: cada uma escurece por si. Onde o pano foi cortado na cintura (os pontos com canto 0) a sombra não entra, senão o corte aparece. */
const FOLD = /^(Dobra|Ponta (direita|esquerda))/;
const foldRim = (fold: Plane): RimSpec => {
  const pts = fold[2].trim().split(/\s+/).map((t) => t.split(/[,:]/).map(Number));
  const i = pts.findIndex((q, n) => q[2] === 0 && pts[(n + 1) % pts.length][2] === 0);
  const side = fold[0].includes('sombra') ? 7 : -7;
  const look = { color: dusk(fold[3], fold), size: 30, x: side, y: 0 };
  if (i < 0) return look;
  // Anda ao longo dos lados do pano, para fora do corte: a sombra dos lados fica igual nos dois pedaços.
  const at = (n: number) => pts[(i + n + pts.length) % pts.length];
  const way = (from: number[], to: number[]) => { const d = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1; return [(to[0] - from[0]) / d, (to[1] - from[1]) / d]; };
  const [a, b] = [way(at(-1), at(0)), way(at(2), at(1))];
  return { ...look, x: px(side + (a[0] + b[0]) * 12), y: px((a[1] + b[1]) * 12) };
};
/** O focinho, a orelha e a pata dos bichos são peças pequenas: com a sombra do rosto de gente, ficariam vermelhos. */
const rimLook = (p: Plane) => RIM[p[1] === 'pele' && /^(Focinho|Orelha|Pata|Perna)\b/.test(p[0]) ? 'focinho' : p[1].replace(/2$/, '')];
const dusk = (hex: string, p: Plane): string => `${shadeOf(hex, rimLook(p)[1])}${Math.round(rimLook(p)[0] * 255).toString(16).padStart(2, '0')}`;
