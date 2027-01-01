// Mapas (Adicionar › Mapas): o contorno de um país, de um estado ou de uma cidade, com as divisas, os vizinhos, destaques,
// cartões com número, rotas, um scanner e o zoom do globo até o lugar. Tudo sai em camadas comuns (formas, títulos e
// keyframes) dentro de um grupo: dá para abrir, mudar a cor, o texto, o tempo e a curva de cada pedaço.
//
// Os desenhos vêm de src/core/geo (dados livres). O grupo guarda como o mapa está enquadrado (`group.map`), e por isso
// dá para pôr mais coisas nele depois (addToMap) sem mexer no que a pessoa já ajustou.

import { type Areas, type Place, areaOf, aroundOf, bordersOf, childrenOf, geoReady, placeById, readPlace, ufPlace } from './geo/data';
import { type MapView, type Outline, type Region, fitView, insidePoint, outline, ringsOf, toScreen } from './geo/view';
import { freshName } from './kit';
import { type MapInfo, mapHome, mapInfo } from './mapInfo';
import { type Clip, type Curve, type Easing, type Project, type ShapeClip, type ShapeSpec, findClip, formatCount, newId } from './model';
import type { NewClipSpec, Op } from './operations';
import { colorToNum, evalClipProp, numToColor } from './properties';
import { frontLevelAt } from './stack';
import { bornWidth } from './thinLines';
import { round } from './time';

type P2 = [number, number];

// ---------- visuais ----------

export interface MapLook {
  id: string;
  label: string;
  /** O fundo (o mar), do meio para a borda. Sem: o mapa entra por cima do vídeo. */
  sea?: [string, string];
  /** As terras em volta e as divisas delas. */
  land: string;
  line: string;
  /** O lugar: a cor de dentro, a do contorno e a das divisas de dentro. */
  fill: string;
  accent: string;
  inner: string;
  /** O que está marcado dentro dele (sem: o contorno, mais claro). */
  hot?: string;
  text: string;
  /** A borda das letras, para ler em cima de qualquer cor. */
  halo: string;
  card: string;
  cardText: string;
  /** O contorno acende em volta. */
  glow?: boolean;
}
export const MAP_LOOKS: MapLook[] = [
  { id: 'escuro', label: 'Escuro', sea: ['#14233f', '#070d1a'], land: '#22314d', line: '#3a4d70', fill: '#1d4ed8', accent: '#60a5fa', inner: '#8fbcff80', text: '#ffffff', halo: '#0a1426', card: '#0b1428f2', cardText: '#ffffff', glow: true },
  { id: 'neon', label: 'Neon', sea: ['#0a0714', '#020105'], land: '#1d1536', line: '#46346d', fill: '#123a5c', accent: '#22e6ff', inner: '#22e6ff55', text: '#ffffff', halo: '#0a0616', card: '#0a0616f2', cardText: '#ffffff', glow: true },
  { id: 'radar', label: 'Radar', sea: ['#04170d', '#010503'], land: '#0a2417', line: '#17452c', fill: '#0d3b22', accent: '#3dff8f', inner: '#3dff8f59', text: '#d9ffe8', halo: '#02100a', card: '#02100af2', cardText: '#d9ffe8', glow: true },
  { id: 'claro', label: 'Claro', sea: ['#e6eef7', '#cfdceb'], land: '#ffffff', line: '#c3cfde', fill: '#2563eb', accent: '#1e40af', inner: '#ffffff99', hot: '#fbbf24', text: '#0f172a', halo: '#ffffff', card: '#ffffff', cardText: '#0f172a' },
  { id: 'papel', label: 'Papel antigo', sea: ['#e9d9b6', '#cdb583'], land: '#f4e8cb', line: '#a98f5e', fill: '#b4552d', accent: '#6b2c12', inner: '#f4e8cb99', hot: '#e9b44c', text: '#3b1d0c', halo: '#fbf3df', card: '#fbf3df', cardText: '#3b1d0c' },
  { id: 'dourado', label: 'Dourado', sea: ['#1b1710', '#080705'], land: '#3a3223', line: '#625537', fill: '#8a6a1f', accent: '#ffd36b', inner: '#ffd36b66', text: '#fff6df', halo: '#120f0a', card: '#120f0af2', cardText: '#fff6df', glow: true },
  { id: 'contorno', label: 'Transparente', land: '#ffffff14', line: '#ffffff40', fill: '#ffffff33', accent: '#ffffff', inner: '#ffffff80', text: '#ffffff', halo: '#0b0f18', card: '#0b0f18e6', cardText: '#ffffff' },
];
export const MAP_LOOK_IDS = MAP_LOOKS.map((l) => l.id);

const rgb = (c: string): [number, number, number] => {
  const n = colorToNum(c.slice(0, 7)) ?? 0;
  const h = numToColor(n);
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
};
const mix = (a: string, b: string, k: number): string => `#${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
const fade = (c: string, alpha: number): string => `${mix(c, c, 0)}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;

const light = (c: string): number => rgb(c).reduce((n, v, i) => n + v * [0.299, 0.587, 0.114][i], 0);
/** A cor das siglas: a que mais se lê em cima da cor do lugar. */
const readable = (l: MapLook): string => (l.sea && Math.abs(light(l.halo) - light(l.fill)) > Math.abs(light(l.text) - light(l.fill)) ? l.halo : l.text);

/** O visual com a cor que a pessoa escolheu para o lugar. */
function lookOf(id: string | undefined, color?: string): MapLook {
  const l = MAP_LOOKS.find((x) => x.id === id) ?? MAP_LOOKS[0];
  if (!color) return l;
  const dark = !l.glow && !!l.sea;
  return { ...l, accent: dark ? mix(color, '#000000', 0.35) : mix(color, '#ffffff', l.glow ? 0.35 : 0), fill: l.sea ? (l.glow ? mix(color, l.sea[1], 0.35) : color) : fade(color, 0.35), inner: fade(dark ? '#ffffff' : mix(color, '#ffffff', 0.5), 0.45), ...(dark ? { hot: mix(color, '#000000', 0.5) } : {}) };
}

// ---------- operações ----------

/** Um lugar marcado no mapa: um estado (pinta), uma cidade (ponto que pulsa) ou uma coordenada. */
export type MapItem = {
  place?: string;
  lat?: number;
  lon?: number;
  /** O nome que aparece (sem: o do lugar; "": sem nome). */
  name?: string;
  color?: string;
  /** Número que conta até o valor, num cartão ligado ao lugar por uma linha. */
  value?: number;
  /** O texto do cartão; o # é o número ("# compradores", "R$ # mi"). */
  text?: string;
  /** "area" pinta o contorno; "ponto" põe só o ponto. Sem: o que couber no tamanho em que o lugar aparece. */
  as?: 'area' | 'ponto';
};
export type MapScan = 'down' | 'up' | 'right' | 'left';
export const MAP_SCANS: { id: MapScan; label: string }[] = [
  { id: 'down', label: 'De cima para baixo' },
  { id: 'right', label: 'Da esquerda para a direita' },
  { id: 'up', label: 'De baixo para cima' },
  { id: 'left', label: 'Da direita para a esquerda' },
];
type MapParts = {
  places?: MapItem[];
  /** Linhas curvas de um lugar a outro, que se desenham: [["São Paulo, SP","Lisboa"],...]. */
  routes?: [string, string][];
  /** Uma luz varre o lugar, e cada coisa marcada aparece quando ela passa. */
  scan?: MapScan | boolean;
  /** Segundos do scanner. */
  scanTime?: number;
};
export type AddMapSpec = MapParts & {
  place: string;
  id?: string;
  at?: number;
  duration?: number;
  look?: string;
  color?: string;
  /** Quanto do quadro o lugar ocupa (0,2 a 5; acima de 1, só um pedaço dele aparece) e onde fica o meio dele (px, a partir do meio do quadro). */
  size?: number;
  x?: number;
  y?: number;
  /** Os vizinhos em volta e as divisas de dentro (sem: aparecem). */
  around?: boolean;
  borders?: boolean;
  /** false: sem a cor de dentro (só a linha do contorno). */
  fill?: boolean;
  /** false: sem a linha de fora do lugar. */
  edge?: boolean;
  /** false: sem o fundo do visual (o mapa por cima do vídeo). */
  background?: boolean;
  /** Começa no globo e desce até o lugar; em segundos ou true (3 s). */
  zoom?: boolean | number;
  /** false: o contorno já aparece pronto. */
  draw?: boolean;
  /** A sigla ou o nome em cada pedaço (estado, país). */
  names?: boolean;
};
export type AddToMapSpec = MapParts & { mapId: string; at?: number; names?: boolean };
const PART_KEYS = ['places', 'routes', 'scan', 'scanTime', 'names'];
export const ADD_MAP_KEYS = ['place', 'id', 'at', 'duration', 'look', 'color', 'size', 'x', 'y', 'around', 'borders', 'fill', 'edge', 'background', 'zoom', 'draw', ...PART_KEYS];
export const ADD_TO_MAP_KEYS = ['mapId', 'at', ...PART_KEYS];
const ITEM_KEYS = ['place', 'lat', 'lon', 'name', 'color', 'value', 'text', 'as'];
export const MAP_ITEMS_MAX = 60;

const ZOOM_TIME = 3.2;
const DRAW_TIME = 1.4;
const SCAN_TIME = 2.6;
const PX_MAX = 7900;

interface Spot {
  item: MapItem;
  place?: Place;
  at: P2;
  area?: Outline;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const px = (v: number) => Math.round(v * 10) / 10 || 0;

function itemPlace(it: MapItem, map: Place): Place | string {
  return readPlace(it.place!, { ...(map.country ? { inside: map.country } : {}), city: it.as === 'ponto' });
}

/**
 * O que a pessoa digitou no cartão, como a operação quer: "32.000 compradores" vira o número que conta e "# compradores".
 * `unit` completa quem só pôs o número. Um ano no meio de uma frase ("Desde 1998") continua texto: ele não conta.
 */
export function readFigure(raw: string, unit = ''): Pick<MapItem, 'value' | 'text'> {
  const text = raw.trim().slice(0, 80);
  if (!text) return {};
  const m = /-?\d{1,3}(?:\.\d{3})+(?:,\d+)?|-?\d+(?:,\d+)?/.exec(text);
  const value = m ? Number(m[0].replace(/\./g, '').replace(',', '.')) : NaN;
  if (!m || Math.abs(value) > 1e9 || text.includes('#') || (/^(1[5-9]|20)\d\d$/.test(m[0]) && text !== m[0])) return { text };
  const rest = `${text.slice(0, m.index)}#${text.slice(m.index + m[0].length)}`;
  return { value, text: rest === '#' && unit.trim() ? `# ${unit.trim()}` : rest };
}

/** O que está errado no pedido (addMap e addToMap). */
export function mapErrors(p: Project, s: Record<string, unknown>, adding: boolean): string[] {
  if (!geoReady()) return ['Os mapas ainda estão abrindo. Tente de novo em um segundo.'];
  const out: string[] = [];
  const num = (k: string, a: number, b: number) => {
    if (s[k] !== undefined && (!isNum(s[k]) || (s[k] as number) < a || (s[k] as number) > b)) out.push(`${k} vai de ${a} a ${b}.`);
  };
  let map: Place | undefined;
  if (adding) {
    const c = typeof s.mapId === 'string' ? findClip(p, s.mapId) : undefined;
    const info = mapInfo(c);
    if (!info) return ['mapId é o id do grupo de um mapa que já está no projeto (addMap).'];
    map = placeById(info.place);
    if (isNum(s.at) && (s.at < c!.start || s.at > c!.start + c!.duration - 0.3)) out.push('at fica dentro do mapa (em segundos da linha do tempo).');
  } else {
    const r = typeof s.place === 'string' ? readPlace(s.place) : 'place: o nome do país, do estado ou da cidade.';
    if (typeof r === 'string') return [r];
    if (r.id === 'continente:AN' || r.id === 'AQ') return ['A Antártida não tem mapa.'];
    map = r;
    if (s.look !== undefined && !MAP_LOOK_IDS.includes(s.look as string)) out.push(`look: ${MAP_LOOK_IDS.join(', ')}.`);
    if (s.color !== undefined && colorToNum(String(s.color)) === null) out.push('color deve ser uma cor #rrggbb.');
    num('duration', 1, 36_000);
    num('size', 0.2, 5);
    num('x', -10_000, 10_000);
    num('y', -10_000, 10_000);
    if (s.zoom !== undefined && typeof s.zoom !== 'boolean') num('zoom', 1, 20);
    for (const k of ['around', 'borders', 'fill', 'edge', 'background', 'draw'] as const) if (s[k] !== undefined && typeof s[k] !== 'boolean') out.push(`${k} deve ser true ou false.`);
  }
  num('at', 0, 36_000);
  num('scanTime', 0.5, 30);
  if (s.names !== undefined && typeof s.names !== 'boolean') out.push('names deve ser true ou false.');
  if (s.scan !== undefined && typeof s.scan !== 'boolean' && !MAP_SCANS.some((x) => x.id === s.scan)) out.push(`scan: true, ${MAP_SCANS.map((x) => x.id).join(', ')}.`);
  const items = s.places;
  if (items !== undefined && (!Array.isArray(items) || items.length > MAP_ITEMS_MAX)) out.push(`places é uma lista de até ${MAP_ITEMS_MAX} lugares: [{"place":"Bahia","value"?,"text"?,"name"?,"color"?,"as"?}].`);
  else
    for (const it of (items as Record<string, unknown>[] | undefined) ?? []) {
      if (!it || typeof it !== 'object') {
        out.push('Cada lugar de places é um objeto com place (o nome) ou lat e lon.');
        continue;
      }
      const extra = Object.keys(it).filter((k) => !ITEM_KEYS.includes(k));
      if (extra.length) out.push(`Campo desconhecido em places: ${extra.join(', ')} (aceitos: ${ITEM_KEYS.join(', ')}).`);
      if (it.place === undefined) {
        if (!isNum(it.lat) || !isNum(it.lon) || Math.abs(it.lat) > 90 || Math.abs(it.lon) > 180) out.push('Um lugar sem place precisa de lat (−90 a 90) e lon (−180 a 180).');
      } else {
        const r = typeof it.place === 'string' ? itemPlace(it as MapItem, map!) : 'place deve ser o nome do lugar.';
        if (typeof r === 'string') out.push(r);
      }
      if (it.color !== undefined && colorToNum(String(it.color)) === null) out.push('places.color deve ser uma cor #rrggbb.');
      if (it.value !== undefined && (!isNum(it.value) || Math.abs(it.value) > 1e9)) out.push('places.value deve ser um número (até 1 bilhão).');
      for (const k of ['name', 'text'] as const) if (it[k] !== undefined && (typeof it[k] !== 'string' || (it[k] as string).length > 80)) out.push(`places.${k} deve ser um texto de até 80 letras.`);
      if (it.as !== undefined && it.as !== 'area' && it.as !== 'ponto') out.push('places.as: area ou ponto.');
    }
  if (s.routes !== undefined && (!Array.isArray(s.routes) || s.routes.length > 30 || !s.routes.every((r) => Array.isArray(r) && r.length === 2 && r.every((x) => typeof x === 'string')))) out.push('routes é uma lista de pares: [["São Paulo, SP","Lisboa"]].');
  else
    for (const r of ((s.routes as [string, string][] | undefined) ?? []).flat()) {
      const x = itemPlace({ place: r, as: 'ponto' }, map!);
      if (typeof x === 'string') out.push(x);
    }
  // O que caiu fora do mapa não aparece: melhor dizer do que sumir calado.
  if (!out.length) {
    const info = adding ? mapInfo(findClip(p, s.mapId as string))! : undefined;
    const view = info?.view ?? viewFor(p, s as unknown as AddMapSpec, map!);
    const { width: W, height: H } = p.settings;
    for (const it of [...((items as MapItem[] | undefined) ?? []), ...((s.routes as [string, string][] | undefined) ?? []).flat().map((place): MapItem => ({ place, as: 'ponto' }))]) {
      const spot = spotOf(it, map!, view);
      if (!spot || Math.abs(spot.at[0]) > W / 2 || Math.abs(spot.at[1]) > H / 2) out.push(`${it.place === undefined ? 'O ponto' : (itemPlace(it, map!) as Place).name} fica fora deste mapa (${map!.name}). Use um mapa maior (o país, o continente ou o mundo) ou um size menor.`);
    }
  }
  return out;
}

/** O enquadramento do mapa novo. */
export function viewFor(p: Project, s: Pick<AddMapSpec, 'size' | 'x' | 'y' | 'zoom' | 'places' | 'fill' | 'edge' | 'borders' | 'around'>, place: Place): MapView {
  const { width: W, height: H } = p.settings;
  const size = s.size ?? (place.kind === 'mundo' ? 1 : 0.8);
  const area = onlyMarked(s, place) ?? placeArea(place);
  return fitView(area, place.kind === 'mundo' ? 'mundo' : s.zoom ? 'globo' : 'plano', W * size * (W > H ? 0.94 : 1.1), H * size * (W > H ? 1.08 : 0.94), s.x ?? 0, s.y ?? 0);
}

/** Sem nada do lugar além do que está marcado (alguns estados soltos), o quadro é o deles. */
function onlyMarked(s: Pick<AddMapSpec, 'places' | 'fill' | 'edge' | 'borders' | 'around'>, map: Place): Areas | null {
  if (s.fill !== false || s.edge !== false || s.borders !== false || s.around !== false) return null;
  const list = (s.places ?? []).filter((it) => it.place !== undefined && it.as !== 'ponto').map((it) => itemPlace(it, map) as Place).filter((x) => x.kind !== 'cidade' && x.kind !== 'mundo');
  return list.length ? list.flatMap(placeArea) : null;
}

/** O contorno do lugar do mapa (uma cidade do mundo, que só tem o ponto, vale um círculo de uns 60 km). */
function placeArea(place: Place): Areas {
  if (place.kind === 'cidade') {
    const [lon, lat] = place.point!;
    const r = 0.55;
    return [[Array.from({ length: 49 }, (_, i) => [lon + (Math.cos((-i / 24) * Math.PI) * r) / Math.max(0.1, Math.cos((lat * Math.PI) / 180)), lat + Math.sin((-i / 24) * Math.PI) * r] as [number, number])]];
  }
  return areaOf(place.id, place.country === 'BR' && place.kind === 'estado');
}

function spotOf(it: MapItem, map: Place, v: MapView): Spot | null {
  if (it.place === undefined) {
    const at = toScreen(v, [it.lon!, it.lat!]);
    return at && { item: it, at };
  }
  const place = itemPlace(it, map) as Place;
  const has = place.kind !== 'cidade' && place.kind !== 'mundo';
  const region: Region = { x0: -PX_MAX / 2, y0: -PX_MAX / 2, x1: PX_MAX / 2, y1: PX_MAX / 2 };
  const area = has && it.as !== 'ponto' && place.id !== map.id ? outline(v, { areas: [areaOf(place.id, map.kind === 'estado' || map.kind === 'municipio')] }, { region, small: 1 }) : null;
  // Um município no mapa do país tem o tamanho de um ponto: aí ele vira um ponto.
  const big = area && (it.as === 'area' || !place.point || Math.max(area.w, area.h) >= 44);
  const at = place.point ? toScreen(v, place.point) : (insidePoint(v, areaOf(place.id))?.at ?? null);
  return at && { item: it, place, at, ...(big ? { area: area! } : {}) };
}

// ---------- montagem ----------

/** Junta as operações das camadas de um mapa, com o tempo contado do começo dele. */
class Build {
  ops: Op[] = [];
  private long = new Map<string, number>();
  constructor(
    readonly at: number,
    readonly end: number,
  ) {}
  /** Uma camada que entra em `t` e fica até o fim (ou até `until`). */
  add(clip: Omit<NewClipSpec, 'start' | 'duration'>, t: number, place?: { x: number; y: number }, until?: number): string {
    const start = round(this.at + t);
    const duration = round(Math.max(0.1, this.at + (until ?? this.end) - start));
    this.long.set(clip.id!, duration);
    this.ops.push({ op: 'addClip', clip: { ...clip, start, duration } as NewClipSpec });
    for (const a of ['x', 'y'] as const) if (place && px(place[a])) this.set(clip.id!, a, px(place[a]));
    return clip.id!;
  }
  set(id: string, prop: string, value: number) {
    this.ops.push({ op: 'setProperty', clipId: id, prop, value });
  }
  /** Pontos de animação, em segundos do começo da camada. */
  keys(id: string, prop: string, list: [number, number, Easing?][]) {
    for (const [t, v, ease] of list) this.ops.push({ op: 'setKeyframe', clipId: id, prop, t: this.inside(id, t), v: Math.round(v * 1000) / 1000, ease: ease ?? 'linear' });
  }
  /** O instante dentro da camada (a que entra no fim do mapa não tem tempo para a animação inteira). */
  inside(id: string, t: number): number {
    return round(Math.min(this.long.get(id)!, Math.max(0, t)));
  }
  /** Um desenho do mapa. */
  draw(id: string, name: string, o: Outline | null, shape: Partial<ShapeSpec>, parentId: string, t: number, extra: Partial<NewClipSpec> = {}, until?: number): string | null {
    if (!o) return null;
    return this.add({ kind: 'shape', id, name, parentId, shape: { type: 'path', d: o.d, width: Math.min(8000, o.w), height: Math.min(8000, o.h), evenodd: true, ...shape }, ...extra }, t, o, until);
  }
}

const unit = (p: Project) => Math.min(p.settings.width, p.settings.height) / 1080;
/** A largura de um texto grosso, por alto e com folga (quem mede de verdade é o desenho). */
const wide = (text: string, size: number) => [...text].reduce((n, c) => n + (/[MWmw@%]/.test(c) ? 1 : /[ilI.,:;'|!]/.test(c) ? 0.34 : /[A-ZÀ-Ú0-9]/.test(c) ? 0.74 : /[ tfrj]/.test(c) ? 0.44 : 0.66), 0) * size;

const label = (text: string, size: number, color: string, weight = 700): Partial<NewClipSpec> => ({
  kind: 'title',
  text,
  style: { fontFamily: 'Montserrat', fontSize: Math.min(400, Math.max(6, px(size))), fontWeight: weight, color, background: '', shadow: false, wrap: false },
});

/** O texto com a borda que o separa do mapa. */
const halo = (t: Partial<NewClipSpec>, l: MapLook, u: number): Partial<NewClipSpec> => ({ ...t, style: { ...t.style, stroke: l.halo, strokeWidth: px(5 * u) } });

/** O pedaço de uma curva de Bézier entre dois instantes, como outra curva de 0 a 1. */
function cutCurve([x1, y1, x2, y2]: Curve, a: number, b: number): Curve {
  const at = (u0: number, u1: number, u2: number, p: number[]) => {
    const l = (u: number, m: number, n: number) => m + (n - m) * u;
    const q = [0, 1, 2].map((i) => l(u0, p[i], p[i + 1]));
    const r = [0, 1].map((i) => l(u1, q[i], q[i + 1]));
    return l(u2, r[0], r[1]);
  };
  const [X, Y] = [[0, x1, x2, 1], [0, y1, y2, 1]];
  const pts = ([[a, a, a], [a, a, b], [a, b, b], [b, b, b]] as const).map((u) => [at(...u, X), at(...u, Y)]);
  const [w, h] = [pts[3][0] - pts[0][0] || 1, pts[3][1] - pts[0][1] || 1];
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
  return [c((pts[1][0] - pts[0][0]) / w), c((pts[1][1] - pts[0][1]) / h), c((pts[2][0] - pts[0][0]) / w), c((pts[2][1] - pts[0][1]) / h)];
}
const bez = (u: number, a: number, b: number) => 3 * u * (1 - u) ** 2 * a + 3 * u * u * (1 - u) * b + u ** 3;
/** O `u` em que a curva chega neste valor. */
function solve(v: number, a: number, b: number): number {
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (bez(m, a, b) < v) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}
/** Sai devagar, desce rápido e freia chegando. */
const ZOOM_CURVE: Curve = [0.6, 0, 0.25, 1];

/** As camadas de base: as terras em volta, o chão do lugar e as divisas. */
function ground(b: Build, v: MapView, place: Place, l: MapLook, o: { parent: string; id: string; region: Region; near: number; u: number; around: boolean; borders: boolean; t: number; until?: number; tol?: number; land?: boolean }) {
  const { parent, id, u, t, until } = o;
  const how = { region: o.region, near: o.near, ...(o.tol ? { tol: o.tol } : {}) };
  const line = { color: l.land, stroke: l.line, strokeWidth: px(1.6 * u) };
  if (o.around) {
    const around = aroundOf(place.id);
    b.draw(`${id}_paises`, place.kind === 'mundo' ? 'Países' : 'Países vizinhos', outline(v, { areas: around.countries }, { ...how, small: 1.5 * u }), line, parent, t, {}, until);
    b.draw(`${id}_estados`, 'Estados vizinhos', outline(v, { areas: around.states }, { ...how, small: 1.5 * u }), line, parent, t, {}, until);
    if (place.kind === 'municipio') {
      b.draw(`${id}_estado`, 'Estado', outline(v, { areas: [areaOf(ufPlace(place.id), true)] }, how), line, parent, t, {}, until);
      b.draw(`${id}_municipios`, 'Divisas dos municípios', outline(v, { lines: [bordersOf(ufPlace(place.id))] }, how), { hollow: true, stroke: fade(l.line, 0.7), strokeWidth: px(1.2 * u), evenodd: false }, parent, t, {}, until);
    }
  }
  if (o.land !== false) b.draw(`${id}_chao`, `${place.name}: chão`, outline(v, { areas: [placeArea(place)] }, { ...how, small: 1.5 * u }), line, parent, t, {}, until);
}

/** O mapa inteiro, num passo só. */
export function mapOps(p: Project, s: AddMapSpec): Op[] {
  const place = readPlace(s.place) as Place;
  const { width: W, height: H } = p.settings;
  const u = unit(p);
  const base = lookOf(s.look, s.color);
  // O mundo com lugares acesos: o resto fica na cor de terra comum, para eles saltarem.
  const look = place.kind === 'mundo' && s.places?.length && !s.color ? { ...base, fill: base.land, inner: base.line, ...(base.sea && !base.glow ? { hot: base.fill } : {}) } : base;
  const l = s.fill === false ? { ...look, fill: fade(look.fill, 0) } : look;
  const view = viewFor(p, s, place);
  const id = s.id ?? newId('grp');
  const near = Math.max(W, H) / 2;
  const [x, y] = [view.x, view.y];
  const zoomTime = s.zoom && place.kind !== 'mundo' ? (typeof s.zoom === 'number' ? s.zoom : ZOOM_TIME) : 0;
  const around = s.around !== false;
  const borders = s.borders !== false;
  const drawTime = s.draw === false ? 0.4 : DRAW_TIME;
  // O contorno começa um pouco antes de o zoom parar.
  const t1 = zoomTime ? zoomTime * 0.82 : 0.15;
  const t2 = t1 + drawTime * 0.85;
  const scan = scanOf(s);
  const scanTime = scan ? (s.scanTime ?? SCAN_TIME) : 0;
  const count = (s.places?.length ?? 0) + (s.routes?.length ?? 0);
  const busy = t2 + (scan ? scanTime + 0.6 : Math.min(6, count * STEP)) + (s.routes?.length ? 2.5 : count ? 1 : 0);
  const duration = round(s.duration ?? Math.max(5, Math.ceil((busy + 2) * 2) / 2));
  const b = new Build(round(s.at ?? 0), duration);
  // Com o zoom, o mapa que fica no fim é um grupo dentro deste (o que cresce); os dois guardam o enquadramento.
  const parent = zoomTime ? `${id}_mapa` : id;
  const map = { place: place.id, look: l.id, ...(s.color ? { color: s.color } : {}), view };
  const level = frontLevelAt(p, b.at, b.at + duration);
  b.add({ kind: 'shape', id, name: freshName(p, `Mapa: ${place.name}`), group: { x: px(x), y: px(y), map }, ...(level ? { level } : {}) }, 0);
  if (l.sea && s.background !== false) b.add({ kind: 'shape', id: `${id}_fundo`, name: 'Fundo', parentId: id, shape: { type: 'rect', width: Math.min(8000, W * 1.02), height: Math.min(8000, H * 1.02), radius: 0, color: l.sea[0], color2: l.sea[1], radial: true, radialX: px(x), radialY: px(y), radialReach: px(Math.max(W, H) * 0.62) } }, 0);

  let from = 0;
  if (zoomTime) from = zoomIn(b, p, { id, place, l, view, zoomTime, u, near, map });
  // Com o zoom, o mapa aparece encolhido antes de chegar: o desenho cobre o que o quadro vai mostrar até lá.
  const wide = zoomTime ? lastRatio(p) : 1.7;
  const region: Region = { x0: x - Math.min(PX_MAX, W * wide) / 2, y0: y - Math.min(PX_MAX, H * wide) / 2, x1: x + Math.min(PX_MAX, W * wide) / 2, y1: y + Math.min(PX_MAX, H * wide) / 2 };
  ground(b, view, place, l, { parent, id, region, near, u, around, borders, t: from, land: around && place.kind !== 'mundo' });

  // O lugar: a cor de dentro, as divisas e o contorno por cima.
  const area = placeArea(place);
  const shape = outline(view, { areas: [area] }, { region, small: 1.2 * u });
  const soft = l.glow ? { shadow: { x: 0, y: 0, blur: px(26 * u), power: 75, color: l.accent } } : {};
  const fill = s.fill === false ? null : b.draw(`${id}_lugar`, place.name, shape, { color: l.fill }, parent, zoomTime ? from : t1);
  if (fill) {
    if (zoomTime) {
      // Ele já vem pintado do globo; com o scanner, apaga um pouco antes de a luz passar.
      if (scan) b.keys(fill, 'opacity', [[t1 - from, 1, 'easeInOut'], [t2 - from, 0.35]]);
    } else if (scan) {
      // O scanner acende o lugar por onde passa: antes dele, só um tom da cor.
      b.keys(fill, 'opacity', [[drawTime * 0.3, 0, 'easeOut'], [drawTime * 0.9, 0.35, 'linear']]);
    } else b.keys(fill, 'opacity', [[drawTime * 0.35, 0, 'easeOut'], [drawTime, 1]]);
  }
  if (borders) {
    const inner = b.draw(`${id}_divisas`, 'Divisas', outline(view, { lines: [bordersOf(place.id)] }, { region }), { hollow: true, stroke: l.inner, strokeWidth: px((childrenOf(place.id).length > 80 ? 1 : 1.8) * u), evenodd: false }, parent, t1, { level: 1 });
    if (inner) b.keys(inner, 'opacity', [[drawTime * 0.5, 0, 'easeOut'], [drawTime * 1.1, 1]]);
  }
  // No mundo, cada país já tem a borda dele; sem as terras pintadas, sobra o contorno delas.
  if (s.edge !== false && (place.kind !== 'mundo' || s.fill === false)) {
    const edge = b.draw(`${id}_contorno`, 'Contorno', outline(view, { lines: [ringsOf(area)] }, { region, small: 5 * u }), { hollow: true, stroke: l.accent, strokeWidth: px(4 * u), evenodd: false }, parent, t1, { level: 1, ...soft });
    if (edge) b.keys(edge, s.draw === false ? 'opacity' : 'drawTo', s.draw === false ? [[0, 0, 'easeOut'], [drawTime, 1]] : [[0, 0, 'easeInOut'], [drawTime, 100]]);
  }
  parts(b, p, { ...s, id, parent, place, view, l, t: t2, u, taken: [] });
  return b.ops;
}

const scanOf = (s: MapParts): MapScan | null => (!s.scan ? null : s.scan === true ? 'down' : s.scan);
const STEP = 0.35;
const lastRatio = (p: Project) => Math.min(4, PX_MAX / Math.max(p.settings.width, p.settings.height));

/**
 * O zoom do globo até o lugar: o globo inteiro, um ou mais mapas no meio do caminho (quando o lugar é pequeno) e o mapa
 * final, cada um num grupo que cresce. Todos crescem pela mesma curva, então um entra no lugar do outro sem pulo.
 * Devolve quando o mapa final começa a aparecer.
 */
function zoomIn(b: Build, p: Project, o: { id: string; place: Place; l: MapLook; view: MapView; zoomTime: number; u: number; near: number; map: MapInfo }): number {
  const { id, place, l, view, zoomTime, u } = o;
  const { width: W, height: H } = p.settings;
  const r0 = Math.min(W, H) * 0.42;
  const total = Math.max(1.05, view.k / r0);
  const [, y1, , y2] = ZOOM_CURVE;
  /** Quando a Terra chega neste raio (o `u` da curva e os segundos). */
  const when = (radius: number) => {
    const v = Math.log(radius / r0) / Math.log(total);
    const at = v <= 0 ? 0 : v >= 1 ? 1 : solve(v, y1, y2);
    return { u: at, t: bez(at, ZOOM_CURVE[0], ZOOM_CURVE[2]) * zoomTime };
  };
  /** O grupo cresce de um raio ao outro, com o pedaço da curva que cabe nele. */
  const grow = (group: string, own: number, a: number, z: number, start: number) => {
    const [from, to] = [when(a), when(z)];
    const curve = cutCurve(ZOOM_CURVE, from.u, to.u);
    b.ops.push({ op: 'setKeyframe', clipId: group, prop: 'scale', t: b.inside(group, from.t - start), v: Math.round((a / own) * 1e5) / 1e5, ease: 'custom', curve, even: true });
    b.ops.push({ op: 'setKeyframe', clipId: group, prop: 'scale', t: b.inside(group, to.t - start), v: Math.round((z / own) * 1e5) / 1e5, ease: 'linear' });
  };
  // Os raios em que cada mapa entra (cada um cobre até ~8 vezes de zoom).
  const last = lastRatio(p);
  const steps: number[] = [];
  let enter = Math.max(r0 * Math.min(total ** 0.55, 2.6), view.k / last);
  for (let n = 0; n < 6 && enter > r0 * 7; n++) {
    steps.unshift(enter);
    enter = Math.max(r0 * 2.6, enter / 7);
  }
  steps.unshift(enter);
  // `steps[i]` é o raio em que o mapa i entra; o último é o do mapa final.
  const group = (gid: string, name: string, start: number, until: number, lvl: number, map?: MapInfo) => b.add({ kind: 'shape', id: gid, name, parentId: id, group: { x: px(view.x), y: px(view.y), ...(map ? { map } : {}) }, ...(lvl ? { level: lvl } : {}) }, start, undefined, until);
  const SOFT = 1.35;
  /** O de cima some depois que o de baixo já apareceu inteiro. */
  const leave = (gid: string, start: number, radius: number) => b.keys(gid, 'opacity', [[when(radius).t - start, 1, 'easeInOut'], [when(Math.min(view.k, radius * SOFT)).t - start, 0]]);

  // O globo.
  const globe = `${id}_globo`;
  const out0 = when(Math.min(view.k, steps[0] * SOFT)).t;
  group(globe, 'Globo', 0, out0, steps.length + 1);
  const gv: MapView = { ...view, k: r0 };
  b.add({ kind: 'shape', id: `${globe}_mar`, name: 'Mar', parentId: globe, shape: { type: 'ellipse', width: px(r0 * 2), height: px(r0 * 2), color: l.sea ? mix(l.sea[0], l.glow ? l.accent : '#ffffff', 0.12) : fade(l.accent, 0.12), ...(l.sea ? { color2: l.sea[0], radial: true, radialX: px(-r0 * 0.35), radialY: px(-r0 * 0.4), radialReach: px(r0 * 1.7) } : {}), stroke: fade(l.accent, 0.7), strokeWidth: px(2 * u) }, ...(l.glow ? { shadow: { x: 0, y: 0, blur: px(90 * u), power: 60, color: l.accent } } : {}) }, 0, view, out0);
  const all: Region = { x0: view.x - r0 * 1.1, y0: view.y - r0 * 1.1, x1: view.x + r0 * 1.1, y1: view.y + r0 * 1.1 };
  const world = placeById('mundo')!;
  b.draw(`${globe}_terras`, 'Terras', outline(gv, { areas: [areaOf('mundo')] }, { region: all, tol: 0.12, small: 1 }), { color: l.land, stroke: l.line, strokeWidth: px(0.9 * u) }, globe, 0, {}, out0);
  b.draw(`${globe}_paises`, 'Fronteiras', outline(gv, { lines: [bordersOf(world.id)] }, { region: all, tol: 0.12 }), { hollow: true, stroke: l.line, strokeWidth: px(0.6 * u), evenodd: false }, globe, 0, {}, out0);
  const country = place.country && place.kind !== 'pais' ? areaOf(place.country) : placeArea(place);
  b.draw(`${globe}_lugar`, 'O lugar', outline(gv, { areas: [country] }, { region: all, tol: 0.08 }), { color: l.fill, stroke: l.accent, strokeWidth: px(1.2 * u) }, globe, 0, {}, out0);
  b.keys(globe, 'opacity', [[0, 0, 'easeOut'], [0.35, 1]]);
  grow(globe, r0, r0, Math.min(view.k, steps[0] * SOFT), 0);
  leave(globe, 0, steps[0] * 1.02);

  // Os do meio e o final.
  let final = 0;
  steps.forEach((radius, i) => {
    const end = i === steps.length - 1;
    // O de baixo já está pronto antes de o de cima começar a sair.
    const start = round(when(radius / 1.12).t);
    const a = radius / 1.12;
    if (end) {
      group(`${id}_mapa`, 'Mapa', start, b.end, 1, o.map);
      grow(`${id}_mapa`, view.k, a, view.k, start);
      b.keys(`${id}_mapa`, 'opacity', [[0, 0, 'easeOut'], [when(radius).t - start, 1]]);
      final = start;
      return;
    }
    const stop = Math.min(view.k, steps[i + 1] * SOFT);
    const own = Math.sqrt(a * stop);
    const until = when(stop).t;
    const gid = `${id}_zoom${i + 1}`;
    group(gid, `Zoom ${i + 1}`, start, until, steps.length - i);
    const far = Math.min(PX_MAX / Math.max(W, H), (own / a) * 1.05);
    const v: MapView = { ...view, k: own };
    const region: Region = { x0: v.x - (W * far) / 2, y0: v.y - (H * far) / 2, x1: v.x + (W * far) / 2, y1: v.y + (H * far) / 2 };
    const host = placeById(place.country ?? place.id) ?? place;
    ground(b, v, host, l, { parent: gid, id: gid, region, near: o.near, u, around: true, borders: true, t: start, until, tol: 0.12 });
    b.draw(`${gid}_divisas`, 'Divisas', outline(v, { lines: [bordersOf(host.id)] }, { region, tol: 0.12 }), { hollow: true, stroke: l.line, strokeWidth: px(1.2 * u), evenodd: false }, gid, start, {}, until);
    b.draw(`${gid}_lugar`, 'O lugar', outline(v, { areas: [placeArea(place)] }, { region, tol: 0.1 }), { color: l.fill, stroke: l.accent, strokeWidth: px(1.6 * u) }, gid, start, {}, until);
    b.keys(gid, 'opacity', [[0, 0, 'easeOut'], [when(radius).t - start, 1]]);
    grow(gid, own, a, stop, start);
    leave(gid, start, steps[i + 1] * 1.02);
  });
  return final;
}

interface PartsIn extends MapParts {
  id: string;
  parent: string;
  place: Place;
  view: MapView;
  l: MapLook;
  /** Quando as coisas começam a aparecer. */
  t: number;
  u: number;
  names?: boolean;
  /** Os cartões que já estão no mapa (px). */
  taken: Box[];
}
type Box = { x: number; y: number; w: number; h: number };

/** Destaques, cidades, cartões, rotas, nomes e o scanner. */
function parts(b: Build, p: Project, o: PartsIn): void {
  const { id, parent, place, view, l, u } = o;
  const { width: W, height: H } = p.settings;
  const region: Region = { x0: view.x - W, y0: view.y - H, x1: view.x + W, y1: view.y + H };
  const body = outline(view, { areas: [mainPart(placeArea(place), view, W, H)] }, { region, small: 1.2 * u });
  const scan = scanOf(o);
  const S = o.scanTime ?? SCAN_TIME;
  const spots = (o.places ?? []).map((it) => spotOf(it, place, view)).filter((x): x is Spot => !!x);
  const free = (key: string) => {
    let n = 1;
    while (findClip(p, `${id}_${key}${n}`) || b.ops.some((q) => q.op === 'addClip' && q.clip.id === `${id}_${key}${n}`)) n++;
    return `${id}_${key}${n}`;
  };

  // Quando cada coisa aparece: na passagem do scanner, ou uma depois da outra.
  let next = 0;
  const show = (at: P2): number => {
    if (scan && body) {
      const [a, len, v] = scan === 'down' || scan === 'up' ? [body.y - body.h / 2, body.h, at[1]] : [body.x - body.w / 2, body.w, at[0]];
      const k = Math.min(1, Math.max(0, (v - a) / len));
      return o.t + S * (scan === 'up' || scan === 'left' ? 1 - k : k);
    }
    return o.t + next++ * Math.min(STEP, 6 / Math.max(1, spots.length));
  };

  if (scan && body) scanner(b, o, body, scan, S, free('scanner'), bornWidth(p, 'grid', px(1.4 * o.u), px(34 * o.u)));

  // Estados pintados: com número em dois ou mais, quem tem mais fica com a cor mais forte.
  const valued = spots.filter((s) => s.area && s.item.value !== undefined && !s.item.color);
  const top = Math.max(...valued.map((s) => Math.abs(s.item.value!)), 0);
  const strong = l.hot ?? (l.glow ? mix(l.accent, '#ffffff', 0.12) : l.accent);
  const weak = l.sea ? mix(l.fill, strong, l.hot ? 0.4 : 0.25) : fade(l.accent, 0.4);
  const cards: { s: Spot; t: number; dot: string }[] = [];
  const placed: Box[] = [...o.taken];
  for (const s of spots) {
    const t = show(s.at);
    const name = s.item.name ?? s.place?.name ?? '';
    const color = s.item.color ?? (s.area && valued.length > 1 && s.item.value !== undefined ? (l.sea ? mix(weak, strong, top ? Math.abs(s.item.value) / top : 1) : fade(l.accent, 0.35 + 0.6 * (top ? Math.abs(s.item.value) / top : 1))) : l.sea ? strong : fade(l.accent, 0.75));
    const card = s.item.value !== undefined || !!s.item.text;
    if (s.area) {
      const hit = b.draw(free('area'), name || 'Destaque', s.area, { color, stroke: l.glow ? '#ffffff' : l.accent, strokeWidth: px(2.4 * u) }, parent, t, { level: 1, ...(l.glow ? { shadow: { x: 0, y: 0, blur: px(30 * u), power: 60, color: s.item.color ?? l.accent } } : {}) });
      if (hit) {
        b.keys(hit, 'opacity', [[0, 0, 'easeOut'], [0.35, 1]]);
        b.keys(hit, 'scale', [[0, 0.9, 'backOut'], [0.45, 1]]);
      }
    }
    const dot = free('ponto');
    const mark = s.item.color ?? (l.glow ? '#ffffff' : l.accent);
    if (!s.area || card) {
      const r = s.area ? 9 * u : 15 * u;
      b.add({ kind: 'shape', id: dot, name: `${name || 'Lugar'}: ponto`, parentId: parent, level: 3, shape: { type: 'ellipse', width: px(r), height: px(r), color: mark, stroke: l.glow ? l.accent : '#ffffff', strokeWidth: px(3 * u) } }, t, { x: s.at[0], y: s.at[1] });
      b.keys(dot, 'scale', [[0, 0, 'backOut'], [0.35, 1]]);
    }
    if (!s.area) pulse(b, free('onda'), name, parent, s.at, t, l.accent, u);
    if (card) cards.push({ s, t, dot });
    else if (name) placed.push(nameTag(b, free('nome'), name, s, t, o, placed));
  }
  // Os cartões depois dos nomes: eles desviam do que já está no lugar.
  const dots = spots.map((s): Box => ({ x: s.at[0], y: s.at[1], w: 30 * u, h: 30 * u }));
  const links: [P2, P2][] = [];
  // O lugar mais para fora escolhe primeiro: a linha dele não precisa passar por cima dos outros.
  const far = ({ s }: { s: Spot }) => (body ? Math.hypot((s.at[0] - body.x) / body.w, (s.at[1] - body.y) / body.h) : 0);
  cards.sort((a, c) => far(c) - far(a));
  for (const c of cards) placed.push(cardOn(b, free('cartao'), c.s, c.t, c.dot, o, placed, dots, links, W, H, body));
  const seen = new Set(spots.flatMap((s) => (s.area || !s.place ? [] : [s.place.id])));
  for (const r of o.routes ?? []) route(b, r, o, show, free, seen, placed);
  if (o.names) names(b, o, spots, free, placed);
}

/** Sem as ilhas longe do quadro: o scanner passa no que se vê. */
function mainPart(area: Areas, v: MapView, W: number, H: number): Areas {
  const seen = area.filter((poly) => {
    const at = toScreen(v, poly[0][0]);
    return at && Math.abs(at[0]) < W / 2 && Math.abs(at[1]) < H / 2;
  });
  return seen.length ? seen : area;
}

/** A luz que varre o lugar: a faixa (recortada pelo contorno), a linha e o quadriculado que fica aceso por onde ela passou. */
function scanner(b: Build, o: PartsIn, body: Outline, dir: MapScan, S: number, id: string, grid: number): void {
  const { parent, l, u, t } = o;
  const tall = dir === 'down' || dir === 'up';
  const back = dir === 'up' || dir === 'left';
  const [c, len, cross] = tall ? [body.y, body.h, body.w] : [body.x, body.w, body.h];
  const [a, z] = back ? [c + len / 2, c - len / 2] : [c - len / 2, c + len / 2];
  const axis = tall ? 'y' : 'x';
  const still = tall ? { x: body.x, y: 0 } : { x: 0, y: body.y };
  const until = t + S + 0.35;
  const lit = b.draw(`${id}_aceso`, 'Scanner: aceso', body, { color: l.fill, pattern: { type: 'grid', color: fade(l.accent, l.glow ? 0.34 : 0.25), size: px(34 * u), width: grid } }, parent, t, { mask: { shape: 'rect' } })!;
  b.set(lit, tall ? 'maskW' : 'maskH', 110);
  // A máscara cresce a partir do lado por onde a luz entra.
  b.keys(lit, tall ? 'maskH' : 'maskW', [[0, 0], [S, 100]]);
  b.keys(lit, tall ? 'maskY' : 'maskX', [[0, back ? 50 : -50], [S, 0]]);
  const mold = b.draw(`${id}_molde`, 'Scanner: molde', body, { color: '#ffffff' }, parent, t, {}, until)!;
  const beam = 210 * u;
  const light = b.add({ kind: 'shape', id: `${id}_luz`, name: 'Scanner: luz', parentId: parent, level: 2, matte: { clipId: mold, mode: 'alpha' }, shape: { type: 'rect', width: px(tall ? cross + 40 * u : beam), height: px(tall ? beam : cross + 40 * u), radius: 0, color: fade(l.accent, back ? 0.85 : 0), color2: fade(l.accent, back ? 0 : 0.85), angle: tall ? 90 : 0 } }, t, still, until);
  const lag = (back ? 1 : -1) * (beam / 2);
  b.keys(light, axis, [[0, a + lag], [S, z + lag]]);
  const line = b.add({ kind: 'shape', id: `${id}_linha`, name: 'Scanner: linha', parentId: parent, level: 2, shape: { type: 'rect', width: px(tall ? cross + 130 * u : 5 * u), height: px(tall ? 5 * u : cross + 130 * u), radius: px(2.5 * u), color: l.glow ? mix(l.accent, '#ffffff', 0.55) : l.accent }, shadow: { x: 0, y: 0, blur: px(34 * u), spread: px(3 * u), power: 100, color: l.accent } }, t, still, until);
  b.keys(line, axis, [[0, a], [S, z]]);
  for (const q of [light, line]) b.keys(q, 'opacity', [[0, 0, 'easeOut'], [0.15, 1, 'linear'], [S, 1, 'easeIn'], [S + 0.3, 0]]);
}

/** Anéis que abrem em volta da cidade, um atrás do outro. */
function pulse(b: Build, id: string, name: string, parent: string, at: P2, t: number, color: string, u: number): void {
  const ring = b.add({ kind: 'shape', id, name: `${name || 'Lugar'}: onda`, parentId: parent, level: 2, shape: { type: 'ellipse', width: px(92 * u), height: px(92 * u), hollow: true, stroke: color, strokeWidth: px(4 * u) } }, t, { x: at[0], y: at[1] });
  const loop = 1.5;
  const n = Math.min(12, Math.max(1, Math.floor((b.end - t) / loop)));
  const [size, fade]: [number, number, Easing?][][] = [[], []];
  for (let i = 0; i < n; i++) {
    size.push([i * loop, 0.15, 'easeOut'], [i * loop + loop - 0.05, 1, 'hold']);
    fade.push([i * loop, 0.95, 'easeIn'], [i * loop + loop - 0.05, 0, 'hold']);
  }
  b.keys(ring, 'scale', size);
  b.keys(ring, 'opacity', fade);
}

/** Quanto dois trechos se cobrem (meio e tamanho de cada um). */
const lap = (a: number, la: number, b: number, lb: number) => Math.max(0, Math.min(a + la / 2, b + lb / 2) - Math.max(a - la / 2, b - lb / 2));
const hits = (a: Box, c: Box, gap: number) => Math.abs(a.x - c.x) < (a.w + c.w) / 2 + gap && Math.abs(a.y - c.y) < (a.h + c.h) / 2 + gap;

/** A linha de `a` até `z` passa por dentro da caixa. */
const crosses = (a: P2, z: P2, box: Box) => {
  for (let i = 1; i < 24; i++) {
    const [x, y] = [a[0] + ((z[0] - a[0]) * i) / 24, a[1] + ((z[1] - a[1]) * i) / 24];
    if (Math.abs(x - box.x) < box.w / 2 && Math.abs(y - box.y) < box.h / 2) return true;
  }
  return false;
};

/** O nome ao lado do ponto (ou no meio do estado pintado), do lado que estiver livre. */
function nameTag(b: Build, id: string, name: string, s: Spot, t: number, o: PartsIn, placed: Box[]): Box {
  const { l, u, parent } = o;
  const size = (s.area ? 30 : 32) * u;
  const w = wide(name, size);
  const h = size * 1.2;
  const inside = s.area && w < s.area.w * 0.9;
  const gap = 24 * u;
  const around: P2[] = inside ? [[0, 0]] : [[w / 2 + gap, 0], [-w / 2 - gap, 0], [0, -h / 2 - gap], [0, h / 2 + gap]];
  const pick = around.find(([dx, dy]) => !placed.some((q) => hits(q, { x: s.at[0] + dx, y: s.at[1] + dy, w, h }, 4 * u))) ?? around[0];
  const box = { x: s.at[0] + pick[0], y: s.at[1] + pick[1], w, h };
  const tag = b.add({ ...halo(label(name, size, l.text), l, u), kind: 'title', id, name, parentId: parent, level: 3 }, t + 0.1, box);
  b.keys(tag, 'opacity', [[0, 0, 'easeOut'], [0.3, 1]]);
  return box;
}

/** O cartão com o nome e o número, ligado ao lugar por uma linha que acompanha os dois. */
function cardOn(b: Build, id: string, s: Spot, t: number, dot: string, o: PartsIn, placed: Box[], dots: Box[], links: [P2, P2][], W: number, H: number, body: Outline | null): Box {
  const { l, u, parent } = o;
  const name = s.item.name ?? s.place?.name ?? '';
  const text = s.item.text ?? '#';
  const { value } = s.item;
  const decimals = value !== undefined && !Number.isInteger(value) ? Math.min(3, (String(value).split('.')[1] ?? '').length) : 0;
  const full = value !== undefined ? text.replace('#', formatCount(value, decimals)) : text;
  const [small, big] = [28 * u, (full.length > 16 ? 34 : 46) * u];
  const pad = 26 * u;
  const w = Math.max(name ? wide(name, small) : 0, wide(full, big), 120 * u) + pad * 2;
  const h = (name ? small * 1.25 : 0) + big * 1.2 + pad * 1.35;
  const edge = 36 * u;
  // Em volta do ponto, do mais perto para o mais longe: fica no primeiro lugar livre, de preferência fora do desenho.
  let best: Box = { x: s.at[0], y: s.at[1] - h, w, h };
  let score = Infinity;
  for (const far of [90, 150, 220, 300, 400, 520, 660])
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const [dx, dy] = [Math.cos(a), Math.sin(a)];
      const box: Box = { x: s.at[0] + dx * (far * u + w / 2), y: s.at[1] + dy * (far * u + h / 2), w, h };
      const out = Math.max(0, Math.abs(box.x) + w / 2 + edge - W / 2) + Math.max(0, Math.abs(box.y) + h / 2 + edge - H / 2);
      const over = placed.filter((q) => hits(q, box, 16 * u)).length * 4 + dots.filter((q) => hits(q, box, 8 * u)).length * 3;
      // A linha de um cartão não passa por trás do outro.
      const tied = placed.filter((q) => crosses(s.at, [box.x, box.y], q)).length + links.filter(([from, to]) => crosses(from, to, box)).length;
      const onMap = body ? (lap(box.x, w, body.x, body.w) * lap(box.y, h, body.y, body.h)) / (w * h) : 0;
      // Do lado de fora do mapa, para o lado em que o ponto já está.
      const away = body ? -(dx * Math.sign(s.at[0] - body.x) * Math.min(1, Math.abs(s.at[0] - body.x) / (body.w / 4))) : 0;
      const n = out * 20 + (over * 2500 + tied * 900) * u + far * u + onMap * 220 * u + away * 60 * u + Math.abs(dy) * 30 * u;
      if (n < score) (score = n), (best = box);
    }
  best = { ...best, x: Math.max(-W / 2 + edge + w / 2, Math.min(W / 2 - edge - w / 2, best.x)), y: Math.max(-H / 2 + edge + h / 2, Math.min(H / 2 - edge - h / 2, best.y)) };
  const { x, y } = best;
  const at = t + 0.12;
  const accent = s.item.color ?? l.accent;
  b.add({ kind: 'shape', id, name: `Cartão: ${name || full}`, parentId: parent, level: 5, group: { x: px(x), y: px(y) } }, at);
  b.add({ kind: 'shape', id: `${id}_fundo`, name: 'Fundo', parentId: id, shape: { type: 'rect', width: px(w), height: px(h), radius: px(18 * u), color: l.card, stroke: accent, strokeWidth: px(2.4 * u) }, shadow: { x: 0, y: px(10 * u), blur: px(30 * u), power: 35, color: '#000000' } }, at, best);
  const left = x - w / 2 + pad;
  if (name) b.add({ ...label(name, small, mix(l.cardText, l.sea?.[1] ?? '#0b0f18', 0.25), 600), kind: 'title', id: `${id}_nome`, name: 'Nome', parentId: id, anchor: 'left' }, at, { x: left, y: y - h / 2 + pad * 0.68 + small * 0.62 });
  const num = b.add({ ...label(text, big, l.cardText, 800), kind: 'title', id: `${id}_valor`, name: 'Número', parentId: id, anchor: 'left', ...(value !== undefined ? { counter: { decimals } } : {}) }, at, { x: left, y: y + h / 2 - pad * 0.62 - big * 0.6 });
  if (value !== undefined) b.keys(num, 'count', [[0.1, 0, 'easeOut'], [1.2, value]]);
  b.keys(id, 'opacity', [[0, 0, 'easeOut'], [0.25, 1]]);
  b.keys(id, 'scale', [[0, 0.7, 'backOut'], [0.4, 1]]);
  const link = b.add({ kind: 'shape', id: `${id}_linha`, name: `Linha: ${name || full}`, parentId: parent, level: 4, shape: { type: 'path', points: [s.at, [x, y]], stroke: accent, strokeWidth: px(3 * u), hollow: true, linkA: { clipId: dot, side: 'center' }, linkB: { clipId: `${id}_fundo`, side: 'auto' } } }, at);
  b.keys(link, 'drawTo', [[0, 0, 'easeOut'], [0.35, 100]]);
  links.push([s.at, [x, y]]);
  return best;
}

/** Uma linha curva de um lugar ao outro, com um ponto em cada ponta. */
function route(b: Build, [from, to]: [string, string], o: PartsIn, show: (at: P2) => number, free: (key: string) => string, seen: Set<string>, placed: Box[]): void {
  const { l, u, parent, view, place } = o;
  const [a, z] = [from, to].map((x) => spotOf({ place: x, as: 'ponto' }, place, view));
  if (!a || !z) return;
  const t = show(a.at);
  const long = Math.hypot(z.at[0] - a.at[0], z.at[1] - a.at[1]);
  const time = Math.min(2, 0.7 + long / (1400 * u));
  const id = free('rota');
  const line = b.add({ kind: 'shape', id, name: `Rota: ${a.place!.name} a ${z.place!.name}`, parentId: parent, level: 2, shape: { type: 'path', points: [a.at, z.at], bend: z.at[0] >= a.at[0] ? -24 : 24, stroke: l.glow ? mix(l.accent, '#ffffff', 0.35) : l.accent, strokeWidth: px(5 * u), hollow: true }, ...(l.glow ? { shadow: { x: 0, y: 0, blur: px(18 * u), power: 80, color: l.accent } } : {}) }, t);
  b.keys(line, 'drawTo', [[0, 0, 'easeInOut'], [time, 100]]);
  for (const [s, at, key] of [[a, t, 'saida'], [z, t + time, 'chegada']] as const) {
    // Várias rotas do mesmo lugar: um ponto só.
    if (seen.has(s.place!.id)) continue;
    seen.add(s.place!.id);
    const dot = b.add({ kind: 'shape', id: `${id}_${key}`, name: `${s.place!.name}: ponto`, parentId: parent, level: 3, shape: { type: 'ellipse', width: px(16 * u), height: px(16 * u), color: l.glow ? '#ffffff' : l.accent, stroke: l.glow ? l.accent : '#ffffff', strokeWidth: px(3 * u) } }, at, { x: s.at[0], y: s.at[1] });
    b.keys(dot, 'scale', [[0, 0, 'backOut'], [0.35, 1]]);
    pulse(b, `${id}_${key}_onda`, s.place!.name, parent, s.at, at, l.accent, u);
    placed.push(nameTag(b, `${id}_${key}_nome`, s.place!.name, s, at, o, placed));
  }
}

/** A sigla (Brasil, Estados Unidos) ou o nome de cada pedaço, onde couber. */
function names(b: Build, o: PartsIn, spots: Spot[], free: (key: string) => string, placed: Box[]): void {
  const { place, view, l, u, parent, t } = o;
  const used = new Set(spots.map((s) => s.place?.id));
  const short = place.country === 'BR' || place.id === 'US';
  let n = 0;
  // Todas num grupo: mudam de opacidade, de lugar e de tempo de uma vez.
  const all = free('nomes');
  for (const c of childrenOf(place.id)) {
    if (used.has(c.id) || n >= MAP_ITEMS_MAX) continue;
    const spot = insidePoint(view, areaOf(c.id, place.kind === 'estado'));
    if (!spot) continue;
    const text = short && c.kind === 'estado' ? c.id.slice(3) : c.name;
    const size = Math.min(26 * u, (spot.room * 2.4 * 22 * u) / Math.max(1, wide(text, 22 * u)));
    if (size < 11 * u || placed.some((q) => hits(q, { x: spot.at[0], y: spot.at[1], w: wide(text, size), h: size }, 6 * u))) continue;
    if (!n) b.add({ kind: 'shape', id: all, name: short ? 'Siglas' : 'Nomes', parentId: parent, group: { x: px(view.x), y: px(view.y) } }, t);
    const tag = b.add({ ...label(text, size, fade(readable(l), 0.85), 600), kind: 'title', id: free('sigla'), name: text, parentId: all }, t + Math.min(1, n * 0.03), { x: spot.at[0], y: spot.at[1] });
    b.keys(tag, 'opacity', [[0, 0, 'easeOut'], [0.35, 1]]);
    n++;
  }
}

/** Mais coisas num mapa que já existe. O que já está nele não muda. */
export function addToMapOps(p: Project, s: AddToMapSpec): Op[] {
  const g = findClip(p, s.mapId) as ShapeClip;
  const info = g.group!.map!;
  const place = placeById(info.place)!;
  const home = mapHome(p, g);
  const parent = home.id;
  const b = new Build(g.start, round(g.duration));
  // Cartões que já estão no mapa (onde a pessoa deixou).
  const taken = p.clips.flatMap((c): Box[] => {
    if (c.kind !== 'shape' || !c.group || (c as { parentId?: string }).parentId !== parent) return [];
    const back = findClip(p, `${c.id}_fundo`);
    if (back?.kind !== 'shape') return [];
    const t = c.start + c.duration;
    return [{ x: evalClipProp(back, 'x', t) + evalClipProp(c, 'x', t), y: evalClipProp(back, 'y', t) + evalClipProp(c, 'y', t), w: back.shape.width, h: back.shape.height }];
  });
  const t = Math.max(s.at !== undefined ? s.at - g.start : 0, home.start - g.start, 0);
  parts(b, p, { ...s, id: g.id, parent, place, view: info.view, l: lookOf(info.look, info.color), t, u: unit(p), taken });
  return b.ops;
}
