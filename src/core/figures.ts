// Personagens e cenário prontos (Adicionar › Personagens), no estilo recorte de papel: cada um é um grupo com uma junta
// por parte do corpo (um grupo com o ponto em que ela gira) e uma forma por plano de papel. São camadas comuns: dá para
// abrir, trocar a cor, girar uma parte e pôr pontos de animação. Os movimentos prontos ficam em src/core/figureMoves.ts.

import { FIGURE_ART, type FigureArt, type FigurePart, HILLS, type Plane } from './figureArt';
import { figureInfo } from './figureInfo';
import { freshName } from './kit';
import { type Clip, type Project, newId, projectDuration } from './model';
import type { NewClipSpec, Op } from './operations';
import { frontLevelAt } from './stack';
import { flattenPath, polyBox } from './svgPath';
import { round } from './time';

/** As medidas do desenho: um quadro de 941 px de altura por 1671 de largura. */
const ART_W = 1671;
const ART_H = 941;

export interface FigureDef {
  id: string;
  label: string;
  kind: 'personagens' | 'cenario';
  /** O movimento que a tela já liga quando ela entra. */
  move?: 'falar' | 'pastar' | 'abaixar' | 'vento' | 'passear';
}
export const FIGURES: FigureDef[] = [
  { id: 'homem', label: 'Homem de túnica', kind: 'personagens', move: 'falar' },
  { id: 'ovelha', label: 'Ovelha', kind: 'personagens', move: 'pastar' },
  { id: 'ovelha2', label: 'Ovelha de orelha escura', kind: 'personagens', move: 'pastar' },
  { id: 'ovelhaDeitada', label: 'Ovelha deitada', kind: 'personagens', move: 'abaixar' },
  { id: 'campo', label: 'Campo com céu', kind: 'cenario' },
  { id: 'arvore', label: 'Árvore', kind: 'cenario', move: 'vento' },
  { id: 'mato', label: 'Folhagem', kind: 'cenario', move: 'vento' },
  { id: 'nuvem', label: 'Nuvem', kind: 'cenario', move: 'passear' },
  { id: 'pedra', label: 'Pedra', kind: 'cenario' },
  { id: 'papel', label: 'Textura de papel', kind: 'cenario' },
];
export const figureDef = (id: unknown): FigureDef | undefined => FIGURES.find((f) => f.id === id);
export const TINT_LABEL: Record<string, string> = { pele: 'Pele e focinho', cabelo: 'Cabelo e barba', roupa: 'Túnica', manto: 'Manto', couro: 'Cinto e sandália', la: 'Lã', tronco: 'Tronco', copa: 'Copa', folhas: 'Folhas', nuvem: 'Nuvem', pedra: 'Pedra', ceu: 'Céu', campo: 'Campo', sombra: 'Sombra' };

const SKY = ['#bde4f7', '#cdebf9'];
const SHADE = '#0a5f12';
/** O cenário: o céu e os morros, do tamanho do quadro. */
const FIELD: FigureArt = {
  id: 'campo',
  parts: [
    { key: 'fundo', name: '', planes: [['Céu', 'ceu', '0,-20:0 1671,-20:0 1671,660:0 0,660:0', SKY[0], SKY[1], 90], ...HILLS.map(([name, pts, c, c2, a]): Plane => [name, 'campo', pts, c, ...(c2 ? ([c2, a] as [string, number | undefined]) : ([] as [])) ] as Plane)] },
  ],
};
export const figureArt = (id: string): FigureArt | undefined => (id === 'campo' ? FIELD : FIGURE_ART.find((a) => a.id === id));

// ---- desenho

type P3 = [x: number, y: number, r: number];
const points = (s: string): P3[] => s.trim().split(/\s+/).map((q) => {
  const [p, r] = q.split(':');
  const [x, y] = p.split(',').map(Number);
  return [x, y, r === undefined ? 1.5 : Number(r)];
});
const f1 = (v: number) => Math.round(v * 10) / 10 || 0;
/** O polígono com os cantos levemente arredondados (recorte de papel: nem ponta afiada, nem curva lisa). */
function cutPath(P: readonly P3[]): string {
  const n = P.length;
  let out = '';
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [P[(i + n - 1) % n], P[i], P[(i + 1) % n]];
    const la = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
    const lc = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1;
    const r = Math.min(b[2], la * 0.48, lc * 0.48);
    const u = [b[0] + ((a[0] - b[0]) * r) / la, b[1] + ((a[1] - b[1]) * r) / la];
    const v = [b[0] + ((c[0] - b[0]) * r) / lc, b[1] + ((c[1] - b[1]) * r) / lc];
    out += `${i ? 'L' : 'M'}${f1(u[0])} ${f1(u[1])}Q${f1(b[0])} ${f1(b[1])} ${f1(v[0])} ${f1(v[1])}`;
  }
  return `${out}Z`;
}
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

type Lab = [number, number, number];
const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
function oklab(hex: string): Lab {
  const [r, g, b] = [1, 3, 5].map((i) => toLin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLab([L, a, b]: Lab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, toGamma(Math.max(0, v)))) * 255).toString(16).padStart(2, '0')).join('')}`;
}
/** A cor do plano quando a tinta vai de `from` para `to`: a luz e a sombra continuam à mesma distância da cor. */
export function retint(hex: string, from: string, to: string): string {
  if (from.toLowerCase() === to.toLowerCase()) return hex;
  const [c, a, b] = [oklab(hex), oklab(from), oklab(to)];
  // Mais claro ou mais escuro em proporção, para a sombra de uma roupa preta não virar um borrão só.
  const up = c[0] >= a[0];
  const L = up ? b[0] + ((c[0] - a[0]) / Math.max(0.05, 1 - a[0])) * (1 - b[0]) * 0.9 : b[0] * (c[0] / Math.max(0.05, a[0]));
  const was = Math.hypot(a[1], a[2]);
  // Com cor de verdade nas duas, o plano mantém o desvio de tom dele; no cinza, segue a cor nova.
  const k = was > 0.03 ? Math.hypot(c[1], c[2]) / was : 1;
  return fromLab([L, b[1] * k, b[2] * k]);
}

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
      if (a > (big[tint] ?? 0)) [big[tint], out[tint]] = [a, color];
    }
  return out;
}

// ---- montar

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
};
export const ADD_FIGURE_KEYS = ['figure', 'at', 'duration', 'x', 'y', 'scale', 'flip', 'colors', 'name', 'id'];
const px = (v: number) => Math.round(v * 100) / 100 || 0;

/** O ponto do desenho em que a figura se apoia (o grupo de fora): o chão dela, ou o meio. */
export function figureFoot(art: FigureArt): [number, number] {
  if (art.id === 'campo') return [ART_W / 2, ART_H / 2];
  if (art.foot) return art.foot;
  if (art.ground) return [art.ground[0], art.ground[1]];
  const box = artBox(art);
  return [box[0] + box[2] / 2, box[1] + box[3] / 2];
}
export const artBox = (art: FigureArt): [number, number, number, number] => polyBox(art.parts.flatMap((q) => q.planes.map((pl) => ({ pts: points(pl[2]).map(([x, y]): [number, number] => [x, y]), closed: true }))));
/** Onde a figura entra sem lugar pedido: a pessoa com folga em cima, a nuvem no alto, o resto no chão. */
const homeOf = (id: string): [number, number] => (id === 'campo' ? [0, 0] : id === 'nuvem' ? [0, -0.36] : id === 'arvore' ? [0.27, 0.34] : [0, 0.44]);

/** Até o fim do vídeo, se ele acaba logo; senão, uma cena de 8 s. */
const figureDuration = (p: Project, at: number): number => {
  const left = projectDuration(p) - at;
  return left > 0.5 && left <= 15 ? round(left) : 8;
};

/** As camadas da figura, num passo só. */
export function figureOps(p: Project, s: AddFigureSpec): Op[] {
  const def = figureDef(s.figure)!;
  if (s.figure === 'papel') return paperOps(p, s);
  const art = figureArt(s.figure)!;
  const { width: W, height: H } = p.settings;
  const scene = s.figure === 'campo';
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
  const level = frontLevelAt(p, at, at + duration);
  const colors = Object.fromEntries(Object.entries(s.colors ?? {}).map(([a, b]) => [a, b.toLowerCase()]));
  const base = figureTints(s.figure);
  const ops: Op[] = [];
  const add = (clip: Omit<NewClipSpec, 'kind'>) => ops.push({ op: 'addClip', clip: { kind: 'shape', start: at, duration, ...clip } as NewClipSpec });
  add({ id, name: freshName(p, s.name?.trim() || def.label), group: { x: px(x0), y: px(y0), together: true, figure: { id: s.figure, ...(Object.keys(colors).length ? { colors } : {}) } }, ...(level ? { level } : {}) });
  const plane = (pid: string, parentId: string, [name, tint, pts, color, color2, angle]: Plane, opacity = 1, bends?: FigurePart['with']) => {
    const { d, box } = planePath(pts, !!s.flip);
    const paint = (c: string) => (colors[tint] && base[tint] ? retint(c, base[tint], colors[tint]) : c);
    const shape = { type: 'path' as const, radius: 0, d, width: size(box[2] * k), height: size(box[3] * k), color: paint(color), ...(color2 ? { color2: paint(color2), angle: s.flip ? flipAngle(angle ?? 90) : (angle ?? 90) } : {}), ...(bends ? { follow: bends.map(([role, x, y, reach, amount]) => ({ role, at: [X(x), Y(y)] as [number, number], reach: px(reach * k), ...(amount !== undefined ? { amount } : {}) })) } : {}) };
    add({ id: pid, name, parentId, shape });
    // A caixa já vem espelhada: volta para o desenho antes de achar o lugar.
    const cx = X(side * (box[0] + box[2] / 2));
    const cy = Y(box[1] + box[3] / 2);
    if (cx) ops.push({ op: 'setProperty', clipId: pid, prop: 'x', value: cx });
    if (cy) ops.push({ op: 'setProperty', clipId: pid, prop: 'y', value: cy });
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
    }
    part.planes.forEach((pl, i) => plane(`${gid}_${i + 1}`, part.at ? gid : home, pl, 1, part.with));
  }
  return ops;
}
/** A textura de papel: uma forma do tamanho do quadro, na frente do que já está ali, só com o grão. */
function paperOps(p: Project, s: AddFigureSpec): Op[] {
  const at = round(s.at ?? 0);
  const { width, height } = p.settings;
  const id = s.id ?? newId('shp');
  const level = frontLevelAt(p, at, at + round(s.duration ?? figureDuration(p, at)));
  const u = Math.min(width, height) / 1080;
  return [{ op: 'addClip', clip: { kind: 'shape', id, name: freshName(p, s.name?.trim() || 'Textura de papel'), start: at, duration: round(s.duration ?? figureDuration(p, at)), shape: { type: 'rect', width, height, radius: 0, color: '#00000000', pattern: { type: 'paper', color: '#3b2410', size: Math.max(2, px(2 * u)), width: 5 } }, ...(level ? { level } : {}) } }];
}
const tipOf = (q: FigurePart, k: number, side: number): [number, number] => [px((q.tip![0] - q.at![0]) * k * side), px((q.tip![1] - q.at![1]) * k)];
const size = (v: number) => Math.max(1, Math.min(8000, px(v)));
const flipAngle = (a: number) => (((180 - a) % 360) + 360) % 360;

/** O que está errado no pedido. */
export function figureErrors(s: Record<string, unknown>): string[] {
  const out: string[] = [];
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
  const art = figureArt(f.id)!;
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
  const shade = byId.get(`${root.id}_sombra`);
  if (s.colors.sombra && shade?.kind === 'shape') ops.push({ op: 'updateClip', clipId: shade.id, set: { shape: { color: s.colors.sombra } } });
  const g = (root as Extract<Clip, { kind: 'shape' }>).group!;
  ops.push({ op: 'writeClip', clip: { ...root, group: { ...g, figure: { ...f, colors: { ...had, ...s.colors } } } } as Clip });
  return ops;
}
