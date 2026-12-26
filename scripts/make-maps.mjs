// Refaz os mapas do Diretor (src/core/geo/*.json). Só é preciso rodar para trocar os dados: os arquivos prontos vão no repositório.
//
//   node scripts/make-maps.mjs [pasta para os arquivos baixados]
//
// De onde vêm (todos podem ir num programa pago; os créditos ficam em build/licencas-dos-mapas.txt):
// - Países, estados e cidades do mundo: Natural Earth 1:10m, domínio público (naturalearthdata.com). Fronteiras na
//   versão do Brasil (arquivo "_bra").
// - Contorno dos municípios do Brasil: malha municipal do IBGE de 2020, dado público aberto (uso comercial liberado, com
//   crédito ao IBGE), dos arquivos do pacote geobr, do Ipea.
// - Lugar de cada município (a sede): kelvins/municipios-brasileiros, MIT.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dir = resolve(process.argv[2] ?? join(tmpdir(), 'diretor-mapas'));
const out = resolve(import.meta.dirname, '../src/core/geo');
mkdirSync(dir, { recursive: true });
const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
const get = (name, url) => {
  const path = join(dir, name);
  if (!existsSync(path)) execFileSync('curl', ['-sSfL', '-o', path, url], { stdio: 'inherit' });
  return path;
};
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const mapshaper = (args) => execFileSync('npx', ['--yes', '--package=mapshaper@0.6', 'mapshaper-xl', '8gb', ...args], { stdio: 'inherit', cwd: dir, shell: process.platform === 'win32' });

// ---------- o mundo ----------

const CONTINENT = { Asia: 'AS', Africa: 'AF', Europe: 'EU', 'North America': 'NA', 'South America': 'SA', Oceania: 'OC', Antarctica: 'AN' };
const countries = json(get('paises.geojson', `${NE}ne_10m_admin_0_countries_bra.geojson`));
/** ADM0_A3 → código de duas letras. */
const iso = new Map();
/** Sigla → o mais populoso dos que a usam. */
const main = new Map();
for (const { properties: p } of countries.features) if (/^[A-Z]{2}$/.test(p.ISO_A2_EH) && !(main.get(p.ISO_A2_EH)?.POP_EST >= p.POP_EST)) main.set(p.ISO_A2_EH, p);
for (const f of countries.features) {
  const p = f.properties;
  // Uma ilha distante leva a sigla do dono (Clipperton é "FR"): ela fica só com o país.
  const id = main.get(p.ISO_A2_EH) === p ? p.ISO_A2_EH : '';
  if (id) iso.set(p.ADM0_A3, id);
  f.properties = { id, n: p.NAME_PT || p.NAME, e: p.NAME_EN || p.NAME, c: CONTINENT[p.CONTINENT] ?? '' };
}
writeFileSync(join(dir, 'p.geojson'), JSON.stringify(countries));

/** Países que o Natural Earth divide fino demais (condados, províncias): valem as regiões, que é como se fala deles. */
const REGIONS = { ITA: 'region', ESP: 'region', FRA: 'region', SVN: 'region', GBR: 'geonunit' };
const NAMES = {
  England: 'Inglaterra', Scotland: 'Escócia', Wales: 'País de Gales', 'Northern Ireland': 'Irlanda do Norte',
  Sicily: 'Sicília', Sardegna: 'Sardenha', Lombardia: 'Lombardia', Apulia: 'Puglia', Andalucía: 'Andaluzia', Cataluña: 'Catalunha', Galicia: 'Galiza', 'País Vasco': 'País Basco',
  'Foral de Navarra': 'Navarra', 'Canary Is.': 'Canárias', 'Islas Baleares': 'Ilhas Baleares', Valenciana: 'Comunidade Valenciana', Bretagne: 'Bretanha', Normandie: 'Normandia', Corse: 'Córsega', Federal: 'Distrito Federal',
};
const states = json(get('estados.geojson', `${NE}ne_10m_admin_1_states_provinces.geojson`));
states.features = states.features.filter((f) => iso.has(f.properties.adm0_a3));
states.features.forEach((f, i) => {
  const p = f.properties;
  const a2 = iso.get(p.adm0_a3);
  const by = REGIONS[p.adm0_a3];
  const region = by && p[by];
  const code = region ? `${a2}-${region}` : /^[A-Z]{2}-[A-Z0-9]+$/.test(p.iso_3166_2 ?? '') ? p.iso_3166_2 : `${a2}-x${i}`;
  const name = region || p.name_pt || p.name || '';
  f.properties = { id: code, n: NAMES[name] ?? name, p: a2 };
});
writeFileSync(join(dir, 'e.geojson'), JSON.stringify(states));
mapshaper(['-i', 'p.geojson', 'e.geojson', 'combine-files', '-rename-layers', 'paises,estados', '-dissolve2', 'id', 'copy-fields=n,p', 'target=estados', '-simplify', '16%', 'weighted', 'keep-shapes', '-o', 'target=paises,estados', join(out, 'mundo.json'), 'format=topojson', 'quantization=200000', 'force']);

// ---------- o Brasil ----------

const UFS = [11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 35, 41, 42, 43, 50, 51, 52, 53];
const malha = UFS.map((uf) => (get(`${uf}.gpkg`, `https://github.com/ipeaGIT/geobr/releases/download/v1.7.0/${uf}municipality_2020_simplified.gpkg`), `${uf}.gpkg`));
mapshaper(['-i', ...malha, 'combine-files', '-merge-layers', 'force', '-rename-layers', 'mun', '-each', 'id = String(Math.round(code_muni))', '-filter-fields', 'id', '-clean', 'snap-interval=0.0003', 'gap-fill-area=15km2', '-simplify', '50%', 'weighted', 'keep-shapes', '-o', join(out, 'brasil.json'), 'format=topojson', 'quantization=100000', 'force']);

// ---------- cidades ----------

const UF = { 11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF' };
const r3 = (v) => Math.round(v * 1000) / 1000;
const world = [];
const people = new Map();
for (const { properties: p } of json(get('cidades.geojson', `${NE}ne_10m_populated_places.geojson`)).features) {
  const a2 = /^[A-Z]{2}$/.test(p.ISO_A2) ? p.ISO_A2 : '';
  const name = p.NAME_PT || p.NAME;
  const pop = Math.max(0, Math.round(p.POP_MAX / 1000));
  if (a2 === 'BR') people.set(p.NAME, Math.max(pop, people.get(p.NAME) ?? 0));
  else world.push([name, p.NAME !== name ? p.NAME : 0, r3(p.LONGITUDE), r3(p.LATITUDE), a2, p.ADM1NAME || '', pop, p.ADM0CAP ? 1 : 0]);
}
const brazil = readFileSync(get('municipios.csv', 'https://raw.githubusercontent.com/kelvins/municipios-brasileiros/main/csv/municipios.csv'), 'utf8')
  .split(/\r?\n/)
  .slice(1)
  .filter(Boolean)
  .map((l) => l.split(','))
  // Milhares de pessoas só para ordenar a busca: a capital na frente das xarás.
  .map(([id, name, lat, lon, capital, uf]) => [name, id, r3(+lon), r3(+lat), 'BR', UF[uf], Math.max(people.get(name) ?? 0, capital === '1' ? 300 : 0), name === 'Brasília' ? 1 : 0]);
writeFileSync(join(out, 'cidades.json'), JSON.stringify([...brazil, ...world]));
