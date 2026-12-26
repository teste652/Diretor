// Os lugares do mapa: países, estados, municípios do Brasil e cidades do mundo, com nome, busca e contorno. Os dados
// (src/core/geo/*.json, feitos por scripts/make-maps.mjs) são pesados e ficam fora do código: quem usa carrega antes
// com `setGeo` (na janela, src/renderer/geo.ts).

import { merge, mesh } from 'topojson-client';
import type { GeometryCollection, MultiPolygon as TopoPolygons, Polygon as TopoPolygon, Topology } from 'topojson-specification';

export type LonLat = [number, number];
/** Contornos em longitude e latitude: [polígono][anel][ponto]. O primeiro anel é a borda; os outros, furos. */
export type Areas = LonLat[][][];
/** Linhas em longitude e latitude. */
export type Lines = LonLat[][];

interface CountryProps { id: string; n: string; e: string; c: string }
interface StateProps { id: string; n: string; p: string }
interface TownProps { id: string }
type World = Topology<{ paises: GeometryCollection<CountryProps>; estados: GeometryCollection<StateProps> }>;
type Brazil = Topology<{ mun: GeometryCollection<TownProps> }>;
/** [nome, outro nome (ou o código do IBGE, no Brasil), longitude, latitude, país, estado, milhares de pessoas, é capital do país]. */
type CityRow = [string, string | 0, number, number, string, string, number, 0 | 1];
export interface GeoData {
  mundo: World;
  brasil: Brazil;
  cidades: CityRow[];
}

export type PlaceKind = 'mundo' | 'continente' | 'pais' | 'regiao' | 'estado' | 'municipio' | 'cidade';
export interface Place {
  /** "mundo", "continente:SA", "BR", "regiao:BR-NE", "BR-SP", "3550308" (município, código do IBGE) ou "cidade:Paris,FR". */
  id: string;
  kind: PlaceKind;
  name: string;
  /** De onde é, para diferenciar os xarás: "Brasil", "SP, Brasil". */
  of: string;
  /** Código do país. */
  country?: string;
  /** Onde fica a cidade ou a sede do município. */
  point?: LonLat;
  /** Milhares de pessoas (só para ordenar a busca). */
  people?: number;
}

type AreaGeom = TopoPolygon | TopoPolygons;
type Named<P> = AreaGeom & { properties: P };

const CONTINENTS: Record<string, string> = { SA: 'América do Sul', NA: 'América do Norte', EU: 'Europa', AF: 'África', AS: 'Ásia', OC: 'Oceania', AN: 'Antártida' };
const REGIONS: Record<string, [string, string]> = {
  N: ['Norte', 'AC AM AP PA RO RR TO'],
  NE: ['Nordeste', 'AL BA CE MA PB PE PI RN SE'],
  CO: ['Centro-Oeste', 'DF GO MS MT'],
  SE: ['Sudeste', 'ES MG RJ SP'],
  S: ['Sul', 'PR RS SC'],
};
const UF_OF: Record<string, string> = { 11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF' };
/** Como as pessoas também chamam. */
const NICKNAMES: Record<string, string> = { eua: 'US', usa: 'US', 'estados unidos da america': 'US', inglaterra: 'GB-England', 'reino unido': 'GB', holanda: 'NL', 'coreia do sul': 'KR', 'coreia do norte': 'KP', world: 'mundo', 'mundo todo': 'mundo', 'planeta terra': 'mundo', df: 'BR-DF', 'nova york': 'cidade:Nova Iorque,US', 'new york': 'cidade:Nova Iorque,US' };

/** Sem acento, sem maiúscula e sem espaço sobrando. */
export const plain = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

interface Loaded {
  world: World;
  brazil: Brazil;
  countries: Map<string, Named<CountryProps>>;
  states: Map<string, Named<StateProps>>;
  towns: Map<string, Named<TownProps>>;
  places: Map<string, Place>;
  /** Para a busca: [nome sem acento, outros nomes, lugar]. */
  index: { name: string; others: string[]; place: Place }[];
}
let geo: Loaded | null = null;
const shapes = new Map<string, Areas>();
const lines = new Map<string, Lines>();

export const geoReady = (): boolean => !!geo;

export function setGeo(d: GeoData): void {
  if (geo) return;
  const countries = new Map((d.mundo.objects.paises.geometries as Named<CountryProps>[]).map((g) => [g.properties.id || `?${g.properties.n}`, g]));
  const states = new Map((d.mundo.objects.estados.geometries as Named<StateProps>[]).map((g) => [g.properties.id, g]));
  const towns = new Map((d.brasil.objects.mun.geometries as Named<TownProps>[]).map((g) => [g.properties.id, g]));
  const index: Loaded['index'] = [];
  const add = (place: Place, others: (string | 0 | undefined)[] = []) => index.push({ name: plain(place.name), others: others.filter((x): x is string => !!x).map(plain), place });
  add({ id: 'mundo', kind: 'mundo', name: 'Mundo', of: '' });
  for (const [id, name] of Object.entries(CONTINENTS)) add({ id: `continente:${id}`, kind: 'continente', name, of: 'Continente' });
  for (const [id, g] of countries) if (!id.startsWith('?')) add({ id, kind: 'pais', name: g.properties.n, of: CONTINENTS[g.properties.c] ?? 'País', country: id }, [g.properties.e, id]);
  for (const [id, [name]] of Object.entries(REGIONS)) add({ id: `regiao:BR-${id}`, kind: 'regiao', name, of: 'Região do Brasil', country: 'BR' }, [`regiao ${name}`]);
  const nameOf = (c: string) => countries.get(c)?.properties.n ?? '';
  for (const [id, g] of states) if (g.properties.n) add({ id, kind: 'estado', name: g.properties.n, of: nameOf(g.properties.p), country: g.properties.p }, [id, ...(g.properties.p === 'BR' ? [id.slice(3)] : [])]);
  const used = new Set<string>();
  for (const [name, other, lon, lat, country, state, people, capital] of d.cidades) {
    const point: LonLat = [lon, lat];
    const of = country === 'BR' ? `${state}, Brasil` : [state, nameOf(country)].filter(Boolean).join(', ');
    if (country === 'BR') add({ id: String(other), kind: 'municipio', name, of, country, point, people: people + capital }, [`${name} ${state}`]);
    else {
      // As xarás do mesmo país levam o estado no nome.
      let id = `cidade:${name},${country}`;
      if (used.has(id)) id = `cidade:${name},${country},${state}`;
      if (used.has(id)) continue;
      used.add(id);
      add({ id, kind: 'cidade', name, of, country, point, people: people + capital }, [other]);
    }
  }
  geo = { world: d.mundo, brazil: d.brasil, countries, states, towns, places: new Map(index.map((x) => [x.place.id, x.place])), index };
}

function need(): Loaded {
  if (!geo) throw new Error('Os mapas ainda estão abrindo. Tente de novo em um segundo.');
  return geo;
}

/** O lugar com este id (o que a busca devolve). */
export const placeById = (id: string): Place | undefined => need().places.get(id);

// ---------- busca ----------

const RANK: Record<PlaceKind, number> = { mundo: 0, continente: 1, pais: 1, regiao: 2, estado: 2, municipio: 3, cidade: 3 };

/** O que é o lugar, para separar as xarás na busca (São Paulo, o estado e a cidade). */
export const placeHint = (p: Place): string => (p.kind === 'estado' ? `estado, ${p.of}` : p.kind === 'municipio' || p.kind === 'cidade' ? `cidade, ${p.of}` : p.of);

/** Os lugares cujo nome parece com `text`, do mais provável para o menos. `inside`: os deste país primeiro. */
export function searchPlaces(text: string, limit = 8, inside?: string): Place[] {
  const g = need();
  const q = plain(text);
  if (!q) return [];
  const found: { s: number; place: Place }[] = [];
  for (const { name, others, place } of g.index) {
    const whole = name === q || others.includes(q);
    const starts = !whole && (name.startsWith(q) || others.some((x) => x.startsWith(q)));
    const within = !whole && !starts && q.length > 2 && name.includes(` ${q}`);
    if (!whole && !starts && !within) continue;
    const size = Math.log10(1 + (place.people ?? 0));
    found.push({ s: (whole ? 100 : starts ? 50 : 20) - RANK[place.kind] * 8 + size * 5 + (inside && place.country === inside ? (whole && place.kind === 'estado' ? 28 : 12) : 0) - name.length * 0.05, place });
  }
  return found.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.place);
}

/**
 * O lugar que a pessoa (ou a IA) escreveu: o id, o nome ("Brasil", "São Paulo") ou o nome com o de onde é ("São Paulo,
 * SP", "Paris, França"). Só o nome igual vale; no xará, o maior (o país antes do estado, o estado antes da cidade, menos
 * a cidade grande de fora com o nome do estado, como Nova York). `city` prefere a cidade, e "(cidade)" ou "(estado)" no
 * fim escolhe. Um texto: o que está errado, com as opções.
 */
export function readPlace(text: string, opts: { inside?: string; city?: boolean } = {}): Place | string {
  const g = need();
  const raw = text.trim();
  const direct = g.places.get(raw) ?? g.places.get(raw.toUpperCase()) ?? g.places.get(NICKNAMES[plain(raw)] ?? '');
  if (direct) return direct;
  const [first, ...rest] = raw.split(',').map((x) => x.trim());
  const [q, of] = [plain(first.replace(/\s*\((cidade|estado|pa[ií]s)\)$/i, '')), plain(rest.join(' '))];
  const wantCity = opts.city || /\(cidade\)$/i.test(first);
  const wantState = /\(estado\)$/i.test(first);
  const same = g.index.filter((x) => x.name === q || x.others.includes(q));
  const near = same.filter((x) => {
    if (!of) return true;
    const p = x.place;
    const words = plain(`${p.of} ${p.country ?? ''} ${p.kind === 'municipio' ? '' : p.id}`).split(' ');
    return of.split(' ').every((w) => words.includes(w));
  });
  // "São Paulo, SP": quem escreve o estado está falando da cidade.
  const score = (p: Place) => (p.kind === 'municipio' || p.kind === 'cidade' ? (wantCity || of ? 0 : !wantState && p.kind === 'cidade' && (p.people ?? 0) > 500 ? 1.5 : 3) : RANK[p.kind]) - (opts.inside && p.country === opts.inside ? 5 : 0) - Math.log10(1 + (p.people ?? 0)) * 0.1;
  const best = near.sort((a, b) => score(a.place) - score(b.place))[0]?.place;
  if (best) return best;
  const like = searchPlaces(first, 5, opts.inside);
  return `Não achei o lugar "${text}".${like.length ? ` Parecidos: ${like.map((p) => `${p.name}${p.of ? ` (${p.of})` : ''}`).join('; ')}.` : ' Escreva o nome do país, do estado ou da cidade em português.'}`;
}

// ---------- contornos ----------

/** Pontos a mais nos trechos compridos: na projeção, uma divisa reta (o paralelo 49) tem de seguir a latitude dela. */
function dense(ring: readonly number[][], step = 1.5): LonLat[] {
  const out: LonLat[] = [];
  ring.forEach((b, i) => {
    const a = ring[i - 1];
    if (a) {
      const n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / step);
      for (let j = 1; j < n; j++) out.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n]);
    }
    out.push([b[0], b[1]]);
  });
  return out;
}
const signed = (r: readonly LonLat[]): number => r.reduce((n, [x, y], i) => n + (r[(i + 1) % r.length][0] - x) * (r[(i + 1) % r.length][1] + y), 0);
/** O tamanho de um anel, por alto (graus ao quadrado, já com o aperto da latitude). */
export const ringSize = (r: readonly LonLat[]): number => (Math.abs(signed(r)) / 2) * Math.cos((r.reduce((n, q) => n + q[1], 0) / r.length) * (Math.PI / 180));

/** Junta os pedaços num contorno só, com a borda no sentido do relógio e os furos ao contrário (como o d3-geo lê). */
function united(t: Topology, geoms: AreaGeom[]): Areas {
  const m = merge(t as never, geoms as never) as unknown as { coordinates: number[][][][] };
  return m.coordinates.map((poly) =>
    poly.map((r, i) => {
      const ring = dense(r);
      return signed(ring) > 0 === (i === 0) ? ring : ring.reverse();
    }),
  );
}
/** As divisas de dentro: só as linhas entre dois pedaços da lista. */
function between(t: Topology, geoms: AreaGeom[], same: (a: AreaGeom, b: AreaGeom) => boolean = () => false): Lines {
  const m = mesh(t as never, { type: 'GeometryCollection', geometries: geoms } as never, (a, b) => a !== b && !same(a as unknown as AreaGeom, b as unknown as AreaGeom)) as unknown as { coordinates: number[][][] };
  return m.coordinates.map((l) => dense(l));
}

const ufOfTown = (id: string): string => UF_OF[id.slice(0, 2)];
const townsOf = (uf: string): Named<TownProps>[] => [...need().towns.values()].filter((g) => ufOfTown(g.properties.id) === uf);
const statesOf = (country: string): Named<StateProps>[] => [...need().states.values()].filter((g) => g.properties.p === country);
const ufsOf = (region: string): string[] => (REGIONS[region.replace('regiao:BR-', '')]?.[1] ?? '').split(' ');
const countriesOf = (id: string): Named<CountryProps>[] =>
  [...need().countries.values()].filter((g) => (id === 'mundo' ? g.properties.c !== 'AN' : g.properties.c === id.replace('continente:', '')));

const keep = <T>(m: Map<string, T>, key: string, make: () => T): T => {
  let v = m.get(key);
  if (!v) {
    v = make();
    if (m.size > 400) m.delete(m.keys().next().value!);
    m.set(key, v);
  }
  return v;
};

/** Os estados do Brasil têm dois contornos: o do mapa do mundo e o do IBGE (`fine`), que casa com os municípios. */
export function areaOf(id: string, fine = false): Areas {
  const g = need();
  return keep(shapes, `${id}|${fine}`, () => {
    if (id === 'mundo' || id.startsWith('continente:')) return united(g.world, countriesOf(id));
    if (id.startsWith('regiao:')) return united(g.world, ufsOf(id).map((uf) => g.states.get(`BR-${uf}`)!));
    if (g.towns.has(id)) return united(g.brazil, [g.towns.get(id)!]);
    if (fine && /^BR-[A-Z]{2}$/.test(id)) return united(g.brazil, townsOf(id.slice(3)));
    const one = g.states.get(id) ?? g.countries.get(id);
    return one ? united(g.world, [one]) : [];
  });
}

/** As divisas de dentro do lugar: estados do país, municípios do estado, países do continente. */
export function bordersOf(id: string): Lines {
  const g = need();
  return keep(lines, id, () => {
    const p = g.places.get(id);
    if (!p) return [];
    if (p.kind === 'mundo' || p.kind === 'continente') return between(g.world, countriesOf(id));
    if (p.kind === 'pais') return between(g.world, statesOf(id));
    if (p.kind === 'regiao') return between(g.world, ufsOf(id).map((uf) => g.states.get(`BR-${uf}`)!));
    if (p.kind === 'estado' && p.country === 'BR') return between(g.brazil, townsOf(id.slice(3)));
    return [];
  });
}

/** Os pedaços que dá para escolher dentro do lugar. */
export function childrenOf(id: string): Place[] {
  const g = need();
  const p = g.places.get(id);
  if (!p) return [];
  const list = (ids: string[]) => ids.map((x) => g.places.get(x)).filter((x): x is Place => !!x);
  if (p.kind === 'mundo' || p.kind === 'continente') return list(countriesOf(id).map((c) => c.properties.id));
  if (p.kind === 'pais') return list(statesOf(id).map((s) => s.properties.id));
  if (p.kind === 'regiao') return list(ufsOf(id).map((uf) => `BR-${uf}`));
  if (p.kind === 'estado' && p.country === 'BR') return list(townsOf(id.slice(3)).map((t) => t.properties.id));
  return [];
}

const cities = new Map<string, Place[]>();
/** As cidades de fora do Brasil que os dados trazem (só o ponto), da maior para a menor. */
export function citiesOf(country: string): Place[] {
  return keep(cities, country, () => [...need().places.values()].filter((p) => p.kind === 'cidade' && p.country === country).sort((a, b) => (b.people ?? 0) - (a.people ?? 0)));
}

/** O estado do município e o país do estado: o que aparece em volta. */
export const ufPlace = (townId: string): string => `BR-${ufOfTown(townId)}`;

/** O que fica em volta do lugar, em duas camadas: os países e os estados vizinhos (do mesmo país). */
export function aroundOf(id: string): { countries: Areas[]; states: Areas[] } {
  const g = need();
  const p = g.places.get(id);
  if (!p || p.kind === 'mundo') return { countries: [], states: [] };
  const inside = new Set(p.kind === 'continente' ? countriesOf(id).map((c) => c.properties.id) : [p.country]);
  const countries = [...g.countries].filter(([c]) => !inside.has(c) && c !== 'AQ').map(([c]) => areaOf(c));
  if (p.kind === 'pais' || p.kind === 'continente') return { countries, states: [] };
  const mine = new Set(p.kind === 'regiao' ? ufsOf(id).map((uf) => `BR-${uf}`) : [p.kind === 'municipio' ? ufPlace(id) : id]);
  const fine = p.country === 'BR' && p.kind !== 'regiao';
  return { countries, states: statesOf(p.country!).filter((s) => !mine.has(s.properties.id)).map((s) => areaOf(s.properties.id, fine)) };
}

const inRing = (r: readonly LonLat[], [x, y]: LonLat): boolean => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
  return inside;
};
export const inArea = (a: Areas, at: LonLat): boolean => a.some((poly) => poly.reduce((n, r) => n !== inRing(r, at), false));

