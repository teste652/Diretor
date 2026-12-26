// O mapa de escolher da tela Mapa: a pessoa anda pelo mundo com zoom, e o que está debaixo do mouse depende de quão perto
// ela está (o país, o estado, a cidade). Aqui fica a conta; o desenho é do MapExplorer. A projeção é a dos mapas da
// internet (Mercator): de perto, todo lugar aparece com a forma certa.

import { type Areas, type LonLat, type Place, areaOf, childrenOf, citiesOf, inArea, placeById, ringSize, ufPlace } from './data';

type P2 = [number, number];
/** x0, y0, x1, y1 no plano do mapa (graus; o y cresce para baixo, como na tela). */
export type Box = [number, number, number, number];
/** O ponto do plano que está no meio da tela, e quantos pixels tem um grau. */
export interface Camera {
  x: number;
  y: number;
  k: number;
}
export interface Size {
  w: number;
  h: number;
}

const RAD = Math.PI / 180;
const LAT_MAX = 84;
export const toPlane = ([lon, lat]: LonLat): P2 => [lon, -Math.log(Math.tan(Math.PI / 4 + (Math.max(-LAT_MAX, Math.min(LAT_MAX, lat)) * RAD) / 2)) / RAD];
export const fromPlane = ([x, y]: P2): LonLat => [x, (2 * Math.atan(Math.exp(-y * RAD)) - Math.PI / 2) / RAD];
/** O mundo que se vê: sem a Antártida, que ninguém escolhe e ocupa um terço da tela. */
export const WORLD: Box = [-180, toPlane([0, 82])[1], 180, toPlane([0, -57])[1]];

export const onScreen = (c: Camera, s: Size, [x, y]: P2): P2 => [(x - c.x) * c.k + s.w / 2, (y - c.y) * c.k + s.h / 2];
export const offScreen = (c: Camera, s: Size, [x, y]: P2): P2 => [(x - s.w / 2) / c.k + c.x, (y - s.h / 2) / c.k + c.y];

// ---------- câmera ----------

const K_MAX = 6000;
/** O zoom que mostra o mundo inteiro, e a câmera sempre com mapa na tela. */
export function clampCamera(c: Camera, s: Size): Camera {
  const [x0, y0, x1, y1] = WORLD;
  const k = Math.min(K_MAX, Math.max(Math.min(s.w / (x1 - x0), s.h / (y1 - y0)), c.k));
  const hold = (v: number, a: number, b: number, half: number) => (b - a <= half * 2 ? (a + b) / 2 : Math.max(a + half, Math.min(b - half, v)));
  return { x: hold(c.x, x0, x1, s.w / 2 / k), y: hold(c.y, y0, y1, s.h / 2 / k), k };
}
export function fitBox([x0, y0, x1, y1]: Box, s: Size, room = 0.78): Camera {
  return clampCamera({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, k: Math.min((s.w * room) / Math.max(1e-6, x1 - x0), (s.h * room) / Math.max(1e-6, y1 - y0)) }, s);
}
/** Zoom com o ponto debaixo do mouse parado. */
export function zoomAt(c: Camera, s: Size, at: P2, times: number): Camera {
  const [x, y] = offScreen(c, s, at);
  const { k } = clampCamera({ ...c, k: c.k * times }, s);
  return clampCamera({ x: x - (at[0] - s.w / 2) / k, y: y - (at[1] - s.h / 2) / k, k }, s);
}

// ---------- os pedaços ----------

export interface Piece {
  place: Place;
  area: Areas;
  /** Tudo dele, e a parte principal (sem as ilhas longe: o Alasca, a Guiana Francesa). */
  box: Box;
  main: Box;
  /** Onde o nome cabe: o meio do trecho mais largo da parte maior, e a largura dele. */
  label: { at: P2; room: number };
}
/** O trecho de dentro mais comprido de umas linhas deitadas que cortam a parte maior. */
function labelSpot(ring: readonly LonLat[]): Piece['label'] {
  const pts = ring.map(toPlane);
  const [, y0, , y1] = boxOfRings([[ring as LonLat[]]]);
  let best = { at: pts[0], room: 0, score: -1 };
  for (let i = 1; i < 12; i++) {
    const y = y0 + ((y1 - y0) * i) / 12;
    const xs: number[] = [];
    for (let a = pts.length - 1, b = 0; b < pts.length; a = b++) if (pts[a][1] > y !== pts[b][1] > y) xs.push(pts[a][0] + ((pts[b][0] - pts[a][0]) * (y - pts[a][1])) / (pts[b][1] - pts[a][1]));
    xs.sort((p, q) => p - q);
    // Entre dois trechos parecidos, o mais perto do meio.
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const room = xs[k + 1] - xs[k];
      const score = room * (1 - Math.abs(i - 6) * 0.06);
      if (score > best.score) best = { at: [(xs[k] + xs[k + 1]) / 2, y], room, score };
    }
  }
  return { at: best.at, room: best.room };
}
const boxOfRings = (polys: Areas): Box => {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of polys)
    for (const q of poly[0]) {
      const [x, y] = toPlane(q);
      b[0] = Math.min(b[0], x);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x);
      b[3] = Math.max(b[3], y);
    }
  return b;
};
/** O estado do Brasil usa o contorno do IBGE, que casa com o dos municípios dele. */
const fine = (p: Place) => p.kind === 'estado' && p.country === 'BR';
function piece(place: Place): Piece {
  const area = areaOf(place.id, fine(place));
  const sizes = area.map((poly) => ringSize(poly[0]));
  const top = Math.max(...sizes);
  return { place, area, box: boxOfRings(area), main: boxOfRings(area.filter((_, i) => sizes[i] >= top * 0.2)), label: area.length ? labelSpot(area[sizes.indexOf(top)][0]) : { at: [0, 0], room: 0 } };
}
const ones = new Map<string, Piece>();
export function pieceOf(place: Place): Piece {
  let p = ones.get(place.id);
  if (!p) ones.set(place.id, (p = piece(place)));
  return p;
}
const lists = new Map<string, Piece[]>();
/** Os pedaços de um lugar (países do mundo, estados do país, municípios do estado), já medidos. */
export function piecesOf(id: string): Piece[] {
  let l = lists.get(id);
  if (!l) lists.set(id, (l = childrenOf(id).map(pieceOf).filter((p) => p.area.length)));
  return l;
}
export const seen = (b: Box, view: Box): boolean => b[0] < view[2] && b[2] > view[0] && b[1] < view[3] && b[3] > view[1];
export function pieceAt(id: string, at: LonLat): Piece | undefined {
  const [x, y] = toPlane(at);
  return piecesOf(id).find((p) => x >= p.box[0] && x <= p.box[2] && y >= p.box[1] && y <= p.box[3] && inArea(p.area, at));
}

/** Para onde a câmera vai quando o lugar é escolhido. */
export function boxOf(place: Place): Box {
  if (place.kind === 'mundo') return WORLD;
  if (place.kind === 'cidade') {
    const [x, y] = toPlane(place.point!);
    return [x - 1.5, y - 1.5, x + 1.5, y + 1.5];
  }
  if (place.kind === 'continente' || place.kind === 'regiao') {
    const all = piecesOf(place.id).map((p) => p.main);
    // A Rússia inteira na Europa deixaria os outros países pequenos demais para clicar.
    const list = place.id === 'continente:EU' ? all.filter((b) => b[2] < 60) : all;
    return [Math.min(...list.map((b) => b[0])), Math.min(...list.map((b) => b[1])), Math.max(...list.map((b) => b[2])), Math.max(...list.map((b) => b[3]))];
  }
  return pieceOf(place).main;
}

// ---------- o que está debaixo do mouse ----------

/** O lugar e os de que ele faz parte, do mundo para dentro. */
export function trail(place: Place): Place[] {
  const up: string[] = place.kind === 'mundo' ? [] : place.kind === 'municipio' ? ['mundo', 'BR', ufPlace(place.id)] : place.country && place.kind !== 'pais' ? ['mundo', place.country] : ['mundo'];
  return [...up.map((id) => placeById(id)).filter((p): p is Place => !!p), place];
}
/** `p` fica dentro de `outer` (e não é o próprio). */
export function isInside(p: Place, outer: Place): boolean {
  if (p.id === outer.id) return false;
  if (outer.kind === 'mundo') return true;
  const line = trail(p).map((x) => x.id);
  if (outer.kind === 'continente' || outer.kind === 'regiao') return childrenOf(outer.id).some((c) => line.includes(c.id));
  return line.includes(outer.id);
}

/**
 * Já dá para escolher os pedaços deste lugar: ele é o escolhido (ou o escolhido está dentro dele) e ocupa boa parte da
 * tela, ou a pessoa chegou tão perto que ele não cabe mais nela.
 */
export function isOpen(p: Piece, c: Camera, s: Size, chosen: Place): boolean {
  const span = Math.max(((p.main[2] - p.main[0]) * c.k) / s.w, ((p.main[3] - p.main[1]) * c.k) / s.h);
  return span > 1.15 || (span > 0.42 && trail(chosen).some((x) => x.id === p.place.id));
}

/** As cidades de fora do Brasil que já aparecem como ponto: as maiores primeiro, mais conforme se chega perto. */
export function dotsOf(country: string, c: Camera): Place[] {
  const least = c.k < 12 ? 1500 : c.k < 30 ? 500 : c.k < 70 ? 150 : c.k < 160 ? 40 : 0;
  return citiesOf(country).filter((p) => (p.people ?? 0) >= least);
}

/** O lugar neste ponto da tela, no nível em que a pessoa está. */
export function placeUnder(c: Camera, s: Size, at: P2, chosen: Place): Place | undefined {
  const earth = fromPlane(offScreen(c, s, at));
  const country = pieceAt('mundo', earth);
  if (!country) return undefined;
  if (!isOpen(country, c, s, chosen)) return country.place;
  if (country.place.id !== 'BR') {
    const near = dotsOf(country.place.id, c)
      .map((p) => ({ p, d: Math.hypot(...(onScreen(c, s, toPlane(p.point!)).map((v, i) => v - at[i]) as P2)) }))
      .filter((x) => x.d < 8)
      .sort((a, b) => a.d - b.d)[0];
    if (near) return near.p;
  }
  const state = pieceAt(country.place.id, earth);
  if (!state) return country.place;
  if (country.place.id !== 'BR' || !isOpen(state, c, s, chosen)) return state.place;
  return pieceAt(state.place.id, earth)?.place ?? state.place;
}
