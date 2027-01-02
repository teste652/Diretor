// Desenho em SVG (logo, ícone, ilustração do Figma) virado em camadas do Diretor: cada pedaço vira uma forma com nome,
// cor, degradê e contorno próprios, tudo dentro de um grupo. Nada fica preso numa imagem: dá para trocar a cor de um
// pedaço, animar outro e fazer o contorno se desenhar sozinho. Sem DOM: vale igual na tela, para a IA e nos testes.

import { type P3, cutPath } from './figureCorners';
import { FOLLOW_MAX, type FollowSpec } from './figureInfo';
import { FONT_NAMES } from './fonts';
import { type Project, type ShapeSpec, type TextStyle, newId } from './model';
import type { NewClipSpec, Op } from './operations';
import { frontLevelAt } from './stack';
import { type P2, PATH_MAX, flattenPath, parsePath, polyBox } from './svgPath';
import { paperParts } from './paperFinish';
import type { RimSpec } from './rim';
import { PLACE_KEYS, type PlaceInScene, placeInScene, shadeOfScene, timeInScene } from './scenePlace';
import { round } from './time';
import { freshName, pieceDuration } from './kit';

/** Quantas letras o arquivo pode ter e quantos pedaços ele pode virar. */
export const SVG_MAX = 1_500_000;
export const SVG_PARTS_MAX = 150;

// ---------- leitura do arquivo ----------

interface Node {
  tag: string;
  at: Record<string, string>;
  kids: Node[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITIES[e] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });

/** O XML em árvore (só o que um SVG usa). null: não é um SVG. */
function parseXml(text: string): Node | null {
  const root: Node = { tag: '', at: {}, kids: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/gi;
  for (const m of text.matchAll(re)) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[6] !== undefined) top.text += decode(m[6]);
    else if (m[2]) {
      const tag = m[2].replace(/^svg:/, '');
      const i = stack.map((n) => n.tag).lastIndexOf(tag);
      if (i > 0) stack.length = i;
    } else if (m[3]) {
      const at: Record<string, string> = {};
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) at[a[1]] = decode(a[2] ?? a[3] ?? '');
      const n: Node = { tag: m[3].replace(/^svg:/, ''), at, kids: [], text: '' };
      top.kids.push(n);
      // Um arquivo mal formado, aberto sem fim, não pode virar uma árvore sem fundo.
      if (!m[5] && stack.length < 200) stack.push(n);
    }
  }
  return root.kids.find((n) => n.tag === 'svg') ?? null;
}

// ---------- cores ----------

const NAMED = new Map(
  (
    'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32'
      .match(/\S+ \S+/g) ?? []
  ).map((s) => s.split(' ') as [string, string]),
);

/** A cor em [#rrggbb, opacidade]; null: não dá para ler. */
function readColor(v: string): [string, number] | null {
  const s = v.trim().toLowerCase();
  if (s === 'transparent') return ['#000000', 0];
  const named = NAMED.get(s);
  if (named) return [`#${named}`, 1];
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    if (full.length !== 6 && full.length !== 8) return null;
    return [`#${full.slice(0, 6)}`, full.length === 8 ? parseInt(full.slice(6), 16) / 255 : 1];
  }
  const fn = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(s);
  if (!fn) return null;
  const parts = fn[2].split(/[\s,/]+/).filter(Boolean);
  const val = (x: string | undefined, of: number) => (x === undefined ? NaN : x.endsWith('%') ? (parseFloat(x) / 100) * of : parseFloat(x));
  const a = parts[3] === undefined ? 1 : val(parts[3], 1);
  let rgb: number[];
  if (fn[1] === 'rgb') rgb = [0, 1, 2].map((i) => val(parts[i], 255));
  else {
    const [h, sat, l] = [parseFloat(parts[0] ?? ''), val(parts[1], 1), val(parts[2], 1)];
    const f = (n: number) => {
      const k = (((n + h / 30) % 12) + 12) % 12;
      return 255 * (l - sat * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    rgb = [f(0), f(8), f(4)];
  }
  if (![...rgb, a].every(Number.isFinite)) return null;
  return [`#${rgb.map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0')).join('')}`, Math.max(0, Math.min(1, a))];
}

const withAlpha = (c: string, a: number) => (a >= 0.999 ? c : c + Math.round(Math.max(0, a) * 255).toString(16).padStart(2, '0'));

// ---------- contas ----------

type Mat = [number, number, number, number, number, number];
const ID: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, n: Mat): Mat => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const on = (m: Mat, x: number, y: number): P2 => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const sizeOf = (m: Mat) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

function readTransform(v: string | undefined): Mat {
  let m = ID;
  for (const [, fn, args] of (v ?? '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const a = (args.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? []).map(Number);
    const rad = ((a[0] ?? 0) * Math.PI) / 180;
    if (fn === 'matrix' && a.length === 6) m = mul(m, a as unknown as Mat);
    else if (fn === 'translate') m = mul(m, [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0]);
    else if (fn === 'scale') m = mul(m, [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0]);
    else if (fn === 'rotate') m = mul(mul(mul(m, [1, 0, 0, 1, a[1] ?? 0, a[2] ?? 0]), [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0]), [1, 0, 0, 1, -(a[1] ?? 0), -(a[2] ?? 0)]);
    else if (fn === 'skewX') m = mul(m, [1, 0, Math.tan(rad), 1, 0, 0]);
    else if (fn === 'skewY') m = mul(m, [1, Math.tan(rad), 0, 1, 0, 0]);
  }
  return m;
}

/** Um arco do SVG em curvas (o arco não aguenta esticar torto; a curva aguenta). */
function arcCurves(p: P2, a: number[]): number[][] {
  let [rx, ry] = [Math.abs(a[0]), Math.abs(a[1])];
  const end: P2 = [a[5], a[6]];
  if (!(rx > 0) || !(ry > 0) || (p[0] === end[0] && p[1] === end[1])) return [[...p, ...end, ...end]];
  const phi = (a[2] * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const [hx, hy] = [(p[0] - end[0]) / 2, (p[1] - end[1]) / 2];
  const [x1, y1] = [cos * hx + sin * hy, -sin * hx + cos * hy];
  const big = (x1 / rx) ** 2 + (y1 / ry) ** 2;
  if (big > 1) (rx *= Math.sqrt(big)), (ry *= Math.sqrt(big));
  const k = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1))) * (a[3] === a[4] ? -1 : 1);
  const [cx1, cy1] = [(k * rx * y1) / ry, (-k * ry * x1) / rx];
  const m: Mat = [cos * rx, sin * rx, -sin * ry, cos * ry, cos * cx1 - sin * cy1 + (p[0] + end[0]) / 2, sin * cx1 + cos * cy1 + (p[1] + end[1]) / 2];
  const t0 = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx);
  let dt = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - t0;
  if (a[4] && dt < 0) dt += 2 * Math.PI;
  else if (!a[4] && dt > 0) dt -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-6));
  const h = (4 / 3) * Math.tan(dt / n / 4);
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const [u, v] = [t0 + (dt * i) / n, t0 + (dt * (i + 1)) / n];
    out.push([...on(m, Math.cos(u) - h * Math.sin(u), Math.sin(u) + h * Math.cos(u)), ...on(m, Math.cos(v) + h * Math.sin(v), Math.sin(v) - h * Math.cos(v)), ...(i === n - 1 ? end : on(m, Math.cos(v), Math.sin(v)))]);
  }
  return out;
}

/** O traçado depois de girar, esticar e mudar de lugar, só com M, L, C, Q e Z. '' : não é um traçado. */
export function movePath(d: string, m: Mat): string {
  const cmds = parsePath(d);
  if (!cmds) return '';
  const size = polyBox(flattenPath(d, 1e9));
  const digits = Math.max(0, Math.min(6, 4 - Math.floor(Math.log10(Math.max(1e-6, Math.max(size[2], size[3]) * sizeOf(m))))));
  const f = (v: number) => String(Number(v.toFixed(digits)));
  let out = '';
  const put = (c: string, a: readonly number[]) => {
    out += c;
    for (let i = 0; i < a.length; i += 2) out += `${i ? ' ' : ''}${on(m, a[i], a[i + 1]).map(f).join(' ')}`;
  };
  let [p, start]: [P2, P2] = [
    [0, 0],
    [0, 0],
  ];
  let ctrl: P2 | null = null;
  let was = '';
  for (const [c, a] of cmds) {
    let next: P2 | null = null;
    const mirror = (): P2 => (ctrl && (c === 'S' ? 'CS' : 'QT').includes(was) ? [2 * p[0] - ctrl[0], 2 * p[1] - ctrl[1]] : p);
    if (c === 'Z') {
      out += 'Z';
      p = start;
    } else {
      const end: P2 = c === 'H' ? [a[0], p[1]] : c === 'V' ? [p[0], a[0]] : [a[a.length - 2], a[a.length - 1]];
      if (c === 'M') put('M', (start = end));
      else if (c === 'C') put('C', a), (next = [a[2], a[3]]);
      else if (c === 'S') put('C', [...mirror(), ...a]), (next = [a[0], a[1]]);
      else if (c === 'Q') put('Q', a), (next = [a[0], a[1]]);
      else if (c === 'T') put('Q', [...(next = mirror()), ...end]);
      else if (c === 'A') for (const q of arcCurves(p, a)) put('C', q);
      else put('L', end);
      p = end;
    }
    ctrl = next;
    was = c;
  }
  return out;
}

// ---------- estilos ----------

/** O que passa do grupo para os pedaços. */
const INHERIT = ['fill', 'stroke', 'stroke-width', 'fill-rule', 'fill-opacity', 'stroke-opacity', 'stroke-dasharray', 'color', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'visibility', 'letter-spacing'];
const OWN = ['opacity', 'display', 'stop-color', 'stop-opacity', 'clip-path', 'mask', 'filter'];
type Css = Record<string, string>;

const readDecls = (s: string): Css => {
  const out: Css = {};
  for (const part of s.split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).replace(/!important/i, '').trim();
  }
  return out;
};

/** As regras simples do <style>: .classe, #id, nome da peça e *. */
function readRules(css: string): { sel: string; rank: number; decls: Css }[] {
  const out: { sel: string; rank: number; decls: Css }[] = [];
  for (const [, sels, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g))
    for (const raw of sels.split(',')) {
      const sel = raw.trim();
      if (/^(\*|[.#]?[\w-]+)$/.test(sel)) out.push({ sel, rank: sel[0] === '#' ? 3 : sel[0] === '.' ? 2 : sel === '*' ? 0 : 1, decls: readDecls(body) });
    }
  return out.sort((a, b) => a.rank - b.rank);
}

const len = (v: string | undefined, of = 0): number => {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)/i.exec(v ?? '');
  if (!m) return NaN;
  const unit = m[2].toLowerCase();
  return Number(m[1]) * (unit === '%' ? of / 100 : unit === 'pt' ? 4 / 3 : unit === 'mm' ? 96 / 25.4 : unit === 'cm' ? 96 / 2.54 : unit === 'in' ? 96 : unit === 'em' || unit === 'rem' ? 16 : 1);
};

// ---------- os pedaços ----------

/** Um pedaço do desenho, na unidade do arquivo. */
export interface SvgPart {
  name: string;
  /** O meio e o tamanho. */
  x: number;
  y: number;
  w: number;
  h: number;
  opacity: number;
  /** A junta em que ele está (o `key` de SvgJoint). */
  joint?: string;
  /** As juntas com que ele dobra (data-segue), na unidade do arquivo. */
  follow?: FollowSpec[];
  shape?: Partial<ShapeSpec>;
  text?: { text: string; size: number; font: string; weight: number; color: string; anchor: 'left' | 'center' | 'right'; spacing: number };
}
/** Um <g data-junta="cabeca" data-pivot="x,y" data-tip="x,y">: uma parte que gira, para os movimentos prontos (figureMoves.ts). */
export interface SvgJoint {
  key: string;
  name: string;
  in?: string;
  pivot: [number, number];
  tip?: [number, number];
}
export interface SvgDrawing {
  /** A área do desenho: [esquerda, topo, largura, altura]. */
  box: [number, number, number, number];
  name: string;
  parts: SvgPart[];
  joints: SvgJoint[];
  /** O que o arquivo tem e não veio, em português. */
  left: string[];
}

const LABEL: Record<string, string> = { path: 'Desenho', polygon: 'Desenho', polyline: 'Linha', line: 'Linha', rect: 'Retângulo', circle: 'Círculo', ellipse: 'Elipse', text: 'Texto' };
const K = 0.5522847498;

/** O traçado de uma peça simples (retângulo, círculo, linha...). */
function basicPath(n: Node, W: number, H: number): string {
  const v = (k: string, of = 0) => len(n.at[k], of) || 0;
  switch (n.tag) {
    case 'path':
      return n.at.d ?? '';
    case 'line':
      return `M${v('x1', W)} ${v('y1', H)}L${v('x2', W)} ${v('y2', H)}`;
    case 'polyline':
    case 'polygon': {
      const q = (n.at.points ?? '').match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? [];
      if (q.length < 4) return '';
      return `M${q.slice(0, q.length - (q.length % 2)).join(' ')}${n.tag === 'polygon' ? 'Z' : ''}`;
    }
    case 'circle':
    case 'ellipse': {
      const [cx, cy] = [v('cx', W), v('cy', H)];
      const [rx, ry] = n.tag === 'circle' ? [v('r'), v('r')] : [v('rx', W), v('ry', H)];
      if (!(rx > 0) || !(ry > 0)) return '';
      const [kx, ky] = [rx * K, ry * K];
      return `M${cx} ${cy - ry}C${cx + kx} ${cy - ry} ${cx + rx} ${cy - ky} ${cx + rx} ${cy}C${cx + rx} ${cy + ky} ${cx + kx} ${cy + ry} ${cx} ${cy + ry}C${cx - kx} ${cy + ry} ${cx - rx} ${cy + ky} ${cx - rx} ${cy}C${cx - rx} ${cy - ky} ${cx - kx} ${cy - ry} ${cx} ${cy - ry}Z`;
    }
    case 'rect': {
      const [x, y, w, h] = [v('x', W), v('y', H), v('width', W), v('height', H)];
      if (!(w > 0) || !(h > 0)) return '';
      const [rx, ry] = corners(n, w, h, W, H);
      if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      const a = `A${rx} ${ry} 0 0 1 `;
      return `M${x + rx} ${y}H${x + w - rx}${a}${x + w} ${y + ry}V${y + h - ry}${a}${x + w - rx} ${y + h}H${x + rx}${a}${x} ${y + h - ry}V${y + ry}${a}${x + rx} ${y}Z`;
    }
  }
  return '';
}

function corners(n: Node, w: number, h: number, W: number, H: number): [number, number] {
  const [rx, ry] = [len(n.at.rx, W), len(n.at.ry, H)];
  const a = Number.isFinite(rx) ? rx : Number.isFinite(ry) ? ry : 0;
  return [Math.min(Math.max(0, a), w / 2), Math.min(Math.max(0, Number.isFinite(ry) ? ry : a), h / 2)];
}

/** O SVG em pedaços; texto: o que está errado, em português. */
export function readSvg(source: string): SvgDrawing | string {
  if (typeof source !== 'string' || !source.trim()) return 'O desenho está vazio.';
  if (source.length > SVG_MAX) return 'Este desenho é pesado demais (mais de 1,5 MB). Salve uma versão mais simples.';
  const svg = parseXml(source);
  if (!svg) return 'Este arquivo não é um desenho em SVG.';
  const ids = new Map<string, Node>();
  let css = '';
  const scan = (n: Node) => {
    if (n.at.id && !ids.has(n.at.id)) ids.set(n.at.id, n);
    if (n.tag === 'style') css += n.text;
    n.kids.forEach(scan);
  };
  scan(svg);
  const rules = readRules(css);
  const styleOf = (n: Node): Css => {
    const out: Css = {};
    for (const k of [...INHERIT, ...OWN]) if (n.at[k] !== undefined) out[k] = n.at[k];
    const cls = (n.at.class ?? '').split(/\s+/);
    for (const r of rules) if (r.sel === '*' || r.sel === n.tag || (r.sel[0] === '.' && cls.includes(r.sel.slice(1))) || (r.sel[0] === '#' && r.sel.slice(1) === n.at.id)) Object.assign(out, r.decls);
    return Object.assign(out, readDecls(n.at.style ?? ''));
  };

  const vb = (svg.at.viewBox ?? '').split(/[\s,]+/).map(Number);
  let box: SvgDrawing['box'] | null = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0 ? [vb[0], vb[1], vb[2], vb[3]] : null;
  const [sw, sh] = [len(svg.at.width), len(svg.at.height)];
  if (!box && !/%/.test(`${svg.at.width}${svg.at.height}`) && sw > 0 && sh > 0) box = [0, 0, sw, sh];
  const [W, H] = box ? [box[2], box[3]] : [100, 100];

  const parts: SvgPart[] = [];
  const joints: SvgJoint[] = [];
  /** A junta em que o passeio está agora. */
  let inJoint: string | undefined;
  let bends: FollowSpec[] = [];
  const left = new Set<string>();
  const href = (n: Node) => ids.get((n.at.href ?? n.at['xlink:href'] ?? '').replace(/^#/, ''));

  /** Uma tinta do SVG: cor ou degradê (nas cores do Diretor). null: sem tinta. */
  const paint = (v: string | undefined, css: Css, alpha: number, m: Mat, b: [number, number, number, number]): Partial<ShapeSpec> | null => {
    const s = (v ?? '').trim();
    if (!s || s === 'none') return null;
    if (s === 'currentColor' || s === 'inherit') return paint(css.color && css.color !== 'currentColor' ? css.color : '#000000', css, alpha, m, b);
    const url = /^url\(\s*['"]?#([^'")]+)['"]?\s*\)\s*(.*)$/.exec(s);
    if (!url) {
      const c = readColor(s);
      if (!c) return paint('#000000', css, alpha, m, b);
      return c[1] * alpha > 0.003 ? { color: withAlpha(c[0], c[1] * alpha) } : null;
    }
    const g = ids.get(url[1]);
    if (!g || !/^(linear|radial)Gradient$/.test(g.tag)) {
      if (g?.tag === 'pattern') left.add('estampas');
      return url[2] ? paint(url[2], css, alpha, m, b) : null;
    }
    // O degradê pode herdar as cores e a direção de outro.
    const chain = [g];
    for (let n = href(g); n && chain.length < 6 && !chain.includes(n); n = href(n)) chain.push(n);
    const at = (k: string) => chain.find((n) => n.at[k] !== undefined)?.at[k];
    const stops = (chain.find((n) => n.kids.some((s) => s.tag === 'stop'))?.kids ?? [])
      .filter((s) => s.tag === 'stop')
      .map((s): [number, string] => {
        const st = styleOf(s);
        const c = readColor(st['stop-color'] === 'currentColor' ? (css.color ?? '#000000') : (st['stop-color'] ?? '#000000')) ?? ['#000000', 1];
        const o = parseFloat(st['stop-opacity'] ?? '1');
        const off = (s.at.offset ?? '0').trim();
        return [off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off) || 0, withAlpha(c[0], c[1] * (Number.isFinite(o) ? o : 1) * alpha)];
      });
    if (!stops.length) return null;
    const [first, last] = [stops[0], stops[stops.length - 1]];
    if (stops.length === 1) return { color: first[1] };
    const mid = stops.length > 2 ? stops.slice(1, -1).reduce((a, q) => (Math.abs(q[0] - 0.5) < Math.abs(a[0] - 0.5) ? q : a)) : null;
    if (stops.length > 3) left.add('degradê com mais de 3 cores (ficaram 3)');
    const out: Partial<ShapeSpec> = { color: first[1], color2: last[1], ...(mid ? { color3: mid[1] } : {}) };
    if (g.tag === 'radialGradient') return { ...out, radial: true };
    const pct = (k: string, d: string) => len(at(k) ?? d, 1);
    const user = at('gradientUnits') === 'userSpaceOnUse';
    let a: P2 = [pct('x1', '0%'), pct('y1', '0%')];
    let e: P2 = [pct('x2', '100%'), pct('y2', '0%')];
    const gt = readTransform(at('gradientTransform'));
    a = on(gt, ...a);
    e = on(gt, ...e);
    if (!user) {
      // Medido na caixa da peça antes de girar.
      const inBox = (q: P2): P2 => on(m, b[0] + q[0] * b[2], b[1] + q[1] * b[3]);
      [a, e] = [inBox(a), inBox(e)];
    } else [a, e] = [on(m, ...a), on(m, ...e)];
    const angle = Math.round((Math.atan2(e[1] - a[1], e[0] - a[0]) * 180) / Math.PI);
    return { ...out, angle };
  };

  const label = (n: Node) => {
    const title = n.kids.find((k) => k.tag === 'title')?.text.trim();
    const given = title || n.at['inkscape:label'] || n.at['data-name'] || n.at.id || '';
    const clean = given.replace(/_x([0-9A-F]{2})_/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/[_-]+/g, ' ').trim();
    // Um id de máquina ("path1234", "SVGID 1", "c2") não diz nada.
    return !clean || /^[a-z]{1,2}\d*$/i.test(clean) || /^(path|rect|circle|ellipse|polygon|polyline|line|g|text|tspan|use|svgid|layer|vector|shape)?\s*[\d ]*$/i.test(clean) ? '' : clean.slice(0, 40);
  };

  const readJoint = (n: Node, m: Mat): SvgJoint | null => {
    const key = (n.at['data-junta'] ?? n.at['data-joint'] ?? '').trim();
    const point = (v: string | undefined): P2 | null => {
      const q = (v ?? '').trim().split(/[\s,]+/).map(Number);
      return q.length === 2 && q.every(Number.isFinite) ? on(m, q[0], q[1]) : null;
    };
    const pivot = point(n.at['data-pivot']);
    if (!/^[a-z][a-z0-9]{0,30}$/i.test(key) || !pivot || joints.some((j) => j.key === key)) {
      if (key) left.add('juntas sem data-pivot="x,y", ou repetidas');
      return null;
    }
    const tip = point(n.at['data-tip'] ?? n.at['data-ponta']);
    return { key, name: label(n) || key, pivot, ...(tip ? { tip } : {}) };
  };

  /** data-segue="bracoD 760,348 168 80%; maoD": a junta, e se vierem, onde se tocam, até onde a dobra chega e quanto. */
  const readBends = (v: string, m: Mat): FollowSpec[] =>
    v.split(';').flatMap((one): FollowSpec[] => {
      if (!one.trim()) return [];
      const r = /^\s*([a-z][a-z0-9]{0,30})(?:\s+(-?[\d.]+)\s*,\s*(-?[\d.]+))?(?:\s+([\d.]+)(?!\s*%|[\d.]))?(?:\s+([\d.]+)\s*%)?\s*$/i.exec(one);
      if (!r) return left.add('data-segue que não deu para ler (use "bracoD x,y alcance")'), [];
      return [{ role: r[1], ...(r[2] ? { at: on(m, +r[2], +r[3]) } : {}), ...(r[4] ? { reach: +r[4] * sizeOf(m) } : {}), ...(r[5] ? { amount: +r[5] / 100 } : {}) }];
    });

  const walk = (n: Node, m0: Mat, from: Css, alpha: number, depth: number, group: string) => {
    if (depth > 40 || parts.length > 20_000) return;
    if (['defs', 'symbol', 'clipPath', 'mask', 'filter', 'linearGradient', 'radialGradient', 'pattern', 'marker', 'style', 'title', 'desc', 'metadata', 'script'].includes(n.tag)) return;
    const st = styleOf(n);
    if (st.display === 'none') return;
    const css: Css = { ...from };
    for (const k of INHERIT) if (st[k] !== undefined && st[k] !== 'inherit') css[k] = st[k];
    const o = parseFloat(st.opacity ?? '1') * (/%\s*$/.test(st.opacity ?? '') ? 0.01 : 1);
    const a = alpha * (Number.isFinite(o) ? Math.max(0, Math.min(1, o)) : 1);
    if (st['clip-path'] && st['clip-path'] !== 'none') left.add('recortes');
    if (st.mask && st.mask !== 'none') left.add('máscaras');
    if (st.filter && st.filter !== 'none') left.add('sombras e desfoques');
    let m = mul(m0, readTransform(n.at.transform));
    const own = n.at['data-segue'];
    if (own !== undefined && n.tag !== 'text') {
      // Vale para tudo o que está dentro.
      const was = bends;
      bends = readBends(own, m);
      walk({ ...n, at: { ...n.at, 'data-segue': undefined as unknown as string } }, m0, from, alpha, depth, group);
      bends = was;
      return;
    }
    if (n.tag === 'g' || n.tag === 'a' || n.tag === 'switch') {
      const was = inJoint;
      const j = readJoint(n, m);
      if (j) joints.push({ ...j, ...(was ? { in: was } : {}) }), (inJoint = j.key);
      n.kids.forEach((k) => walk(k, m, css, a, depth + 1, label(n) || group));
      inJoint = was;
      return;
    }
    if (n.tag === 'svg') {
      if (depth) m = mul(m, [1, 0, 0, 1, len(n.at.x, W) || 0, len(n.at.y, H) || 0]);
      return n.kids.forEach((k) => walk(k, m, css, a, depth + 1, group));
    }
    if (n.tag === 'use') {
      const to = href(n);
      if (!to) return;
      m = mul(m, [1, 0, 0, 1, len(n.at.x, W) || 0, len(n.at.y, H) || 0]);
      if (to.tag !== 'symbol') return walk(to, m, css, a, depth + 1, label(n) || group);
      const v = (to.at.viewBox ?? '').split(/[\s,]+/).map(Number);
      const [w, h] = [len(n.at.width ?? to.at.width, W), len(n.at.height ?? to.at.height, H)];
      if (v.length === 4 && v[2] > 0 && v[3] > 0) {
        const s = w > 0 && h > 0 ? Math.min(w / v[2], h / v[3]) : 1;
        m = mul(m, [s, 0, 0, s, -v[0] * s + (w > 0 ? (w - v[2] * s) / 2 : 0), -v[1] * s + (h > 0 ? (h - v[3] * s) / 2 : 0)]);
      }
      return to.kids.forEach((k) => walk(k, m, css, a, depth + 1, label(n) || label(to) || group));
    }
    if (n.tag === 'image') return void left.add('fotos dentro do desenho');
    if (css.visibility === 'hidden' || a < 0.003) return;
    const name = label(n) || group || LABEL[n.tag];
    if (!name) return;
    if (n.tag === 'text') return addText(n, m, css, a, name);
    const d = basicPath(n, W, H);
    const flat = flattenPath(d, 1e9);
    if (!flat.length) return;
    const num = (k: string, def: number) => (Number.isFinite(parseFloat(css[k] ?? '')) ? parseFloat(css[k]) * (css[k].trim().endsWith('%') ? 0.01 : 1) : def);
    const b0 = polyBox(flattenPath(d, Math.max(W, H) / 5000));
    const open = n.tag === 'line';
    const fill = open ? null : paint(css.fill ?? '#000000', css, num('fill-opacity', 1), m, b0);
    const line = paint(css.stroke, css, num('stroke-opacity', 1), m, b0);
    const width = (Number.isFinite(len(css['stroke-width'], W)) ? len(css['stroke-width'], W) : 1) * sizeOf(m);
    const stroked = !!line && width > 0;
    if (!fill && !stroked) return;
    if (line?.color2) left.add('degradê no contorno (ficou a primeira cor)');
    const moved = movePath(d, m);
    if (!moved || moved.length > PATH_MAX) return void left.add('pedaços pesados demais');
    const [x, y, w, h] = polyBox(flattenPath(moved, Math.max(W, H) / 5000));
    const shape: Partial<ShapeSpec> = { ...(fill ?? { color: line!.color, hollow: true }) };
    if (stroked) {
      Object.assign(shape, { stroke: line!.color, strokeWidth: width });
      const dash = (css['stroke-dasharray'] ?? '').split(/[\s,]+/).map((q) => len(q, W)).filter((q) => q >= 0);
      if (dash.some((q) => q > 0)) Object.assign(shape, { dash: dash[0] * sizeOf(m), gap: (dash[1] ?? dash[0]) * sizeOf(m) });
    }
    // Sem giro nem inclinação, o retângulo e o círculo continuam retângulo e círculo (com os cantos para mexer).
    const straight = Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;
    const [rx, ry] = n.tag === 'rect' ? corners(n, b0[2], b0[3], W, H) : [0, 0];
    if (straight && (n.tag === 'circle' || n.tag === 'ellipse')) shape.type = 'ellipse';
    else if (straight && n.tag === 'rect' && Math.abs(rx * Math.abs(m[0]) - ry * Math.abs(m[3])) < 0.01 * Math.max(w, h)) Object.assign(shape, { type: 'rect', radius: rx * Math.abs(m[0]) });
    else Object.assign(shape, { type: 'path', d: moved, ...(css['fill-rule'] === 'evenodd' ? { evenodd: true } : {}) });
    parts.push({ name, ...(inJoint ? { joint: inJoint } : {}), ...(bends.length ? { follow: bends } : {}), x: x + w / 2, y: y + h / 2, w, h, opacity: a, shape });
  };

  const addText = (n: Node, m: Mat, css: Css, a: number, name: string) => {
    /** Cada <tspan> com lugar próprio é uma linha. */
    const run = (q: Node, c: Css, x: number, y: number) => {
      const st = styleOf(q);
      const own: Css = { ...c };
      for (const k of INHERIT) if (st[k] !== undefined && st[k] !== 'inherit') own[k] = st[k];
      const [px, py] = [len((q.at.x ?? '').split(/[\s,]+/)[0], W), len((q.at.y ?? '').split(/[\s,]+/)[0], H)];
      x = (Number.isFinite(px) ? px : x) + (len(q.at.dx) || 0);
      const size = len(own['font-size']) || 16;
      const dy = /em\s*$/.test(q.at.dy ?? '') ? parseFloat(q.at.dy) * size : len(q.at.dy) || 0;
      y = (Number.isFinite(py) ? py : y) + dy;
      const text = q.text.replace(/\s+/g, ' ').trim();
      const color = paint(own.fill ?? '#000000', own, 1, m, [0, 0, 1, 1]);
      if (text && color) {
        const k = sizeOf(m);
        const [cx, cy] = on(m, x, y - size * 0.35);
        const wanted = (own['font-family'] ?? '').split(',').map((f) => f.replace(/['"]/g, '').trim().toLowerCase());
        const w = own['font-weight'] === 'bold' ? 700 : parseInt(own['font-weight'] ?? '400', 10) || 400;
        const anchor = own['text-anchor'] === 'middle' ? 'center' : own['text-anchor'] === 'end' ? 'right' : 'left';
        parts.push({ name: name === LABEL.text ? text.slice(0, 40) : name, ...(inJoint ? { joint: inJoint } : {}), x: cx, y: cy, w: 0, h: size * k, opacity: a, text: { text: text.slice(0, 500), size: size * k, font: FONT_NAMES.find((f) => wanted.includes(f.toLowerCase())) ?? 'Inter', weight: w, color: color.color!, anchor, spacing: (len(own['letter-spacing']) || 0) * k } });
        if (Math.abs(m[1]) > 1e-6) left.add('giro dos textos');
      }
      for (const kid of q.kids) if (kid.tag === 'tspan' || kid.tag === 'a') run(kid, own, x, y);
    };
    run(n, css, 0, 0);
  };

  walk(svg, ID, {}, 1, 0, '');
  if (!parts.length) return left.size ? `Este desenho não tem nenhum traçado que o Diretor saiba ler (só ${[...left].join(', ')}). Exporte como PNG e adicione a imagem.` : 'Este desenho está vazio.';
  if (!box) {
    const xs = parts.flatMap((q) => [q.x - q.w / 2, q.x + q.w / 2]);
    const ys = parts.flatMap((q) => [q.y - q.h / 2, q.y + q.h / 2]);
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    box = [x, y, Math.max(1e-3, Math.max(...xs) - x), Math.max(1e-3, Math.max(...ys) - y)];
  }
  const joined = parts.length > SVG_PARTS_MAX ? joinSame(parts) : parts;
  if (joined.length > SVG_PARTS_MAX) return `Este desenho tem ${joined.length} pedaços (o máximo é ${SVG_PARTS_MAX}). Salve uma versão mais simples, ou exporte como PNG e adicione a imagem.`;
  const title = svg.kids.find((k) => k.tag === 'title')?.text.trim().slice(0, 40) ?? '';
  return { box, name: title, parts: joined, joints, left: [...left] };
}

/** Pedaços vizinhos com a mesma tinta viram um só (ilustração com centenas de traços). */
function joinSame(parts: readonly SvgPart[]): SvgPart[] {
  const out: SvgPart[] = [];
  const paintKey = (q: SvgPart) => (q.shape?.type === 'path' && !q.shape.color2 ? JSON.stringify([{ ...q.shape, d: '' }, q.opacity, q.joint, q.follow]) : '');
  for (const q of parts) {
    const was = out[out.length - 1];
    const key = paintKey(q);
    if (!was || !key || paintKey(was) !== key || was.shape!.d!.length + q.shape!.d!.length > PATH_MAX) {
      out.push(q);
      continue;
    }
    const d = was.shape!.d! + q.shape!.d!;
    const [x0, y0] = [Math.min(was.x - was.w / 2, q.x - q.w / 2), Math.min(was.y - was.h / 2, q.y - q.h / 2)];
    const [w, h] = [Math.max(was.x + was.w / 2, q.x + q.w / 2) - x0, Math.max(was.y + was.h / 2, q.y + q.h / 2) - y0];
    out[out.length - 1] = { ...was, x: x0 + w / 2, y: y0 + h / 2, w, h, shape: { ...was.shape, d } };
  }
  return out;
}

// ---------- operação ----------

/** Os campos da operação addDrawing (um `type`, para caber no tipo Op). */
export type AddDrawingSpec = {
  /** O texto do arquivo SVG. */
  svg: string;
  name?: string;
  at?: number;
  duration?: number;
  x?: number;
  y?: number;
  /** 1 = cabe com folga no quadro. */
  scale?: number;
  /** Os contornos se desenham sozinhos, um depois do outro, neste tempo (s). */
  draw?: number;
  id?: string;
  /** Com o acabamento da Animação Nutshell (src/core/paperFinish.ts). O `y` passa a ser o do chão, como nas figuras. */
  paper?: boolean;
  /** Com `paper`: uma sombra no chão, na cor da cena. */
  ground?: boolean;
} & PlaceInScene;
export const ADD_DRAWING_KEYS = ['svg', 'name', 'at', 'duration', 'x', 'y', 'scale', 'draw', 'id', 'paper', 'ground', ...PLACE_KEYS];

export function drawingErrors(s: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [k, a, b] of [['at', 0, 36_000], ['duration', 0.1, 36_000], ['x', -10_000, 10_000], ['y', -10_000, 10_000], ['scale', 0.02, 50], ['draw', 0.1, 60]] as const) {
    const v = s[k];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < a || v > b)) out.push(`${k} vai de ${a} a ${b}.`);
  }
  if (s.name !== undefined && (typeof s.name !== 'string' || s.name.length > 80)) out.push('name deve ser um texto de até 80 letras.');
  for (const k of ['paper', 'ground']) if (s[k] !== undefined && typeof s[k] !== 'boolean') out.push(`${k}: true ou false.`);
  if (s.paper && s.draw) out.push('draw não combina com paper: o desenho do estilo não tem contorno para se desenhar.');
  const read = readCached(String(s.svg ?? ''));
  if (typeof read === 'string') out.push(read);
  return out;
}

/** O último arquivo lido (conferir e aplicar leem o mesmo). */
let lastRead: [string, SvgDrawing | string] | null = null;
function readCached(svg: string): SvgDrawing | string {
  if (lastRead?.[0] !== svg) lastRead = [svg, readSvg(svg)];
  return lastRead![1];
}
/** O que o arquivo tem e o Diretor não trouxe. */
export const drawingLeft = (svg: string): string[] => {
  const r = readCached(svg);
  return typeof r === 'string' ? [] : r.left;
};

const px = (v: number) => Math.round(v * 100) / 100 || 0;

/** As camadas do desenho, num passo só: um grupo com um pedaço por camada (um pedaço sozinho vem sem grupo). */
export function drawingOps(p: Project, spec: AddDrawingSpec): Op[] {
  const s = timeInScene(p, spec);
  const d = readCached(s.svg);
  if (typeof d === 'string') throw new Error(d);
  const { width: W, height: H } = p.settings;
  const [bx, by, bw, bh] = d.box;
  // Do tamanho do quadro (uma tela do Figma): entra cobrindo o quadro. O resto, com folga.
  const full = Math.abs(bw / bh / (W / H) - 1) < 0.01 && bw >= 300;
  const k = Math.min(W / bw, H / bh) * (full ? 1 : 0.6) * (s.scale ?? 1);
  const at = round(s.at ?? 0);
  const duration = round(s.duration ?? pieceDuration(p, at));
  const [x, y] = [s.x ?? 0, s.y ?? 0];
  const unit = Math.min(W, H) / 941;
  const list: { part: SvgPart; rim?: RimSpec }[] = s.paper ? paperParts(d.parts, k, unit) : d.parts.map((part) => ({ part }));
  const alone = list.length === 1 && !s.ground;
  const id = s.id ?? newId(alone ? 'shp' : 'grp');
  const name = freshName(p, s.name?.trim() || d.name || 'Desenho');
  // No estilo, o lugar pedido é o do chão (embaixo do desenho), como o dos pés das figuras.
  const y0 = s.paper ? y - (bh / 2) * k : y;
  const place = placeInScene(p, s, s.paper ? y : y + (bh / 2) * k);
  const level = s.inside ? (place.level ?? 0) : frontLevelAt(p, at, at + duration);
  const front = { ...(level ? { level } : {}), ...(s.inside ? { parentId: s.inside } : {}) };
  const ops: Op[] = [...place.lift];
  // Com juntas é um personagem: o grupo se apoia no chão (embaixo do desenho), e cada junta é um grupo dentro dele.
  const jointed = d.joints.length > 0;
  const spot = ([jx, jy]: [number, number]): [number, number] => [px(x + (jx - bx - bw / 2) * k), px(y0 + (jy - by - bh / 2) * k)];
  if (!alone) ops.push({ op: 'addClip', clip: { kind: 'shape', id, name, start: at, duration, group: { x: px(x), y: px(jointed || s.paper ? y0 + (bh / 2) * k : y0), ...(jointed || s.paper ? { together: true } : {}), ...(jointed ? { figure: { id: 'desenho' } } : {}) }, ...front } });
  if (s.ground) {
    const [gw, gh] = [bw * k * 1.12, Math.max(14 * unit, Math.min(bw * k * 0.09, 46 * unit))];
    const pts = Array.from({ length: 14 }, (_, i): P3 => [Math.cos((i / 14) * Math.PI * 2) * (gw / 2), Math.sin((i / 14) * Math.PI * 2) * (gh / 2), 4 * unit]);
    ops.push({ op: 'addClip', clip: { kind: 'shape', id: `${id}_sombra`, name: 'Sombra no chão', start: at, duration, parentId: id, shape: { type: 'path', radius: 0, d: cutPath(pts), width: size(gw), height: size(gh), color: shadeOfScene(p, s.inside) ?? '#0a5f12' } } });
    for (const [prop, value] of [['x', px(x)], ['y', px(y0 + (bh / 2) * k - gh * 0.12)], ['opacity', 0.8]] as const) if (value) ops.push({ op: 'setProperty', clipId: `${id}_sombra`, prop, value });
  }
  const homes = new Set<string>();
  const homeOf = (key: string | undefined): string => (key && !alone ? `${id}_${key}` : id);
  const openJoint = (key: string | undefined): void => {
    const j = key && !alone ? d.joints.find((q) => q.key === key) : undefined;
    if (!j || homes.has(j.key)) return;
    openJoint(j.in);
    homes.add(j.key);
    const [jx, jy] = spot(j.pivot);
    // Sem ponta no arquivo: o lado em que o desenho da parte está.
    const own = d.parts.filter((q) => q.joint === j.key);
    const mid = own.length ? spot([own.reduce((s, q) => s + q.x, 0) / own.length, own.reduce((s, q) => s + q.y, 0) / own.length]) : [jx, jy + 60];
    const [tx, ty] = j.tip ? spot(j.tip) : [jx + (mid[0] - jx) * 1.8, jy + (mid[1] - jy) * 1.8];
    ops.push({ op: 'addClip', clip: { kind: 'shape', id: homeOf(j.key), name: j.name, start: at, duration, parentId: homeOf(j.in), group: { x: jx, y: jy, joint: { role: j.key, tip: [px(tx - jx), px(ty - jy)] } } } });
  };
  const used = new Map<string, number>();
  const step = s.draw ? s.draw / (d.parts.length + 1) : 0;
  list.forEach(({ part: q, rim }, i) => {
    const pid = alone ? id : `${id}_${i + 1}`;
    openJoint(q.joint);
    const n = (used.get(q.name) ?? 0) + 1;
    used.set(q.name, n);
    const spec: NewClipSpec = { kind: q.shape ? 'shape' : 'title', id: pid, name: alone ? name : n > 1 ? `${q.name} ${n}` : q.name, start: at, duration, ...(alone ? front : { parentId: homeOf(q.joint) }) };
    if (q.shape) {
      const sh = { ...q.shape };
      for (const f of ['strokeWidth', 'radius', 'dash', 'gap'] as const) if (sh[f] !== undefined) sh[f] = px(Math.min(f === 'strokeWidth' ? 200 : 2000, sh[f]! * k));
      const follow = alone ? [] : (q.follow ?? []).filter((f) => d.joints.some((j) => j.key === f.role)).slice(0, FOLLOW_MAX);
      const bends = follow.map((f) => ({ ...f, ...(f.at ? { at: spot(f.at) } : {}), ...(f.reach ? { reach: Math.max(1, px(f.reach * k)) } : {}) }));
      spec.shape = { ...sh, width: size(q.w * k), height: size(q.h * k), ...(rim ? { rim } : {}), ...(bends.length ? { follow: bends } : {}) };
    } else {
      const t = q.text!;
      const style: Partial<TextStyle> = { fontFamily: t.font, fontWeight: Math.max(100, Math.min(900, Math.round(t.weight / 100) * 100)), color: t.color, background: '', shadow: false, wrap: false, align: t.anchor, fontSize: px(Math.min(400, Math.max(6, t.size * k))) };
      if (t.spacing) style.letterSpacing = px(t.spacing * k);
      Object.assign(spec, { text: t.text, style });
      if (t.anchor !== 'center') spec.anchor = t.anchor;
    }
    ops.push({ op: 'addClip', clip: spec });
    const place = { x: px(x + (q.x - bx - bw / 2) * k), y: px(y0 + (q.y - by - bh / 2) * k), opacity: Math.round(q.opacity * 1000) / 1000 };
    for (const a of ['x', 'y'] as const) if (place[a]) ops.push({ op: 'setProperty', clipId: pid, prop: a, value: place[a] });
    if (place.opacity < 1) ops.push({ op: 'setProperty', clipId: pid, prop: 'opacity', value: place.opacity });
    if (!step) return;
    const [t0, t1] = [round(i * step), round(Math.min(duration, i * step + step * 2))];
    if (t0 >= duration) return;
    // Com contorno, ele se desenha; sem contorno, o pedaço aparece aos poucos.
    if (q.shape?.stroke) ops.push({ op: 'setKeyframe', clipId: pid, prop: 'drawTo', t: t0, v: 0, ease: 'easeInOut' }, { op: 'setKeyframe', clipId: pid, prop: 'drawTo', t: t1, v: 100, ease: 'linear' });
    if (!q.shape?.stroke || !q.shape.hollow) ops.push({ op: 'setKeyframe', clipId: pid, prop: 'opacity', t: t0, v: 0, ease: 'easeOut' }, { op: 'setKeyframe', clipId: pid, prop: 'opacity', t: t1, v: place.opacity, ease: 'linear' });
  });
  return ops;
}

const size = (v: number) => Math.max(1, Math.min(8000, px(v)));
