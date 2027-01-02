// O elenco: as outras pessoas do estilo recorte de papel. Nascem do homem de túnica (figureArt.ts), com a cabeça, a roupa
// e a pose trocadas: assim todas têm o mesmo traço, a mesma luz e as mesmas juntas, e os movimentos prontos servem em todas.

import { FIGURE_ART, type FigureArt, type FigurePart, type Plane } from './figureArt';
import * as W from './figureWardrobe';
import { roundTips } from './figureCorners';
import { relight, retint } from './tint';

type Pt = [number, number];
type Move = (p: Pt) => Pt;

const MAN = FIGURE_ART.find((a) => a.id === 'homem')!;
const part = (key: string): FigurePart => MAN.parts.find((q) => q.key === key)!;
const f1 = (v: number) => Math.round(v * 10) / 10 || 0;

/** Os pontos de um plano levados por `f`; `r`: quanto o arredondado dos cantos cresce. */
const movePts = (pts: string, f: Move, r = 1): string =>
  pts
    .trim()
    .split(/\s+/)
    .map((q) => {
      const [p, c] = q.split(':');
      const [x, y] = f(p.split(',').map(Number) as Pt);
      return `${f1(x)},${f1(y)}${c !== undefined ? `:${f1(Number(c) * r)}` : r !== 1 ? `:${f1(1.5 * r)}` : ''}`;
    })
    .join(' ');
const moved = (q: FigurePart, f: Move, r = 1, turn: (a: number) => number = (a) => a): FigurePart => ({
  ...q,
  ...(q.at ? { at: f(q.at) } : {}),
  ...(q.tip ? { tip: f(q.tip) } : {}),
  ...(q.with ? { with: q.with.map(([role, x, y, reach, amount]) => [role, ...f([x, y]), reach * r, ...(amount === undefined ? [] : [amount])] as NonNullable<FigurePart['with']>[number]) } : {}),
  planes: q.planes.map(([n, t, pts, c, c2, a, soft]): Plane => [n, t, movePts(pts, f, r), c, ...((c2 || soft ? [c2, ((Math.round(turn(a ?? 90)) % 360) + 360) % 360, ...(soft ? [soft * r] : [])] : []) as [string?, number?, number?])]),
});
const shift = (dx: number, dy: number): Move => ([x, y]) => [x + dx, y + dy];
/** Cresce a partir de (cx, cy). */
const grow = (cx: number, cy: number, kx: number, ky = kx): Move => ([x, y]) => [cx + (x - cx) * kx, cy + (y - cy) * ky];
const spin = (cx: number, cy: number, deg: number): Move => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return ([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
};
/** As peças do guarda-roupa: nelas nenhum canto sai pontudo (pedido do Bruno: sempre canto de quadrado, arredondado). */
const WORN = new Set(Object.values(W).flatMap((v): string[] => (Array.isArray(v) ? (Array.isArray(v[0]) ? (v as Plane[]).map((p) => p[0]) : [v[0] as string]) : [])).filter((n) => !/^(Túnica|Cabelo de trás)/.test(n)));
const blunt = (parts: FigurePart[]): FigurePart[] => parts.map((q) => ({ ...q, planes: q.planes.map((p): Plane => (WORN.has(p[0]) ? [p[0], p[1], roundTips(p[2]), ...(p.slice(3) as [string])] : p)) }));
/** As cores de fábrica de cada um: troca a tinta inteira, e a luz e a sombra acompanham. */
const BASE: Record<string, string> = { roupa: '#fdd8b2', manto: '#e80720', couro: '#c54510', cabelo: '#792a1c', pele: '#fc7233', detalhe: '#a8381a', objeto: '#c8662e' };
const dyed = (parts: FigurePart[], to: Record<string, string>): FigurePart[] =>
  parts.map((q) => ({ ...q, planes: q.planes.map((pl): Plane => (to[pl[1]] ? ([pl[0], pl[1], pl[2], retint(pl[3], BASE[pl[1]], to[pl[1]]), ...(pl[4] || pl[6] ? [pl[4] && retint(pl[4], BASE[pl[1]], to[pl[1]]), pl[5], pl[6]] : [])] as Plane) : pl)) }));

// ---- as cabeças

const face = part('cabeca').planes.slice(3);
const NECK = face.slice(0, 2);
const FACE = face.slice(2);
const head = (planes: Plane[]): FigurePart => ({ ...part('cabeca'), planes });

/** A cabeça inteira: os planos dela, os olhos e as sobrancelhas. De costas, só os planos. */
const headOf = (planes: Plane[], o: { back: boolean; soft: boolean }): FigurePart[] => [head(planes), ...(o.back ? [] : [part('olhos'), o.soft ? SOFT_BROWS : part('sobrancelhas')])];
/** A sobrancelha mais fina, de mulher e de criança. */
const SOFT_BROWS: FigurePart = { ...part('sobrancelhas'), planes: part('sobrancelhas').planes.map((p): Plane => [p[0], p[1], movePts(p[2], ([x, y]) => [x, 81.5 + (y - 81.5) * 0.62 + Math.abs(x - 563) * 0.04]), p[3], p[4], p[5]]) };

// ---- os braços

const mirror: Move = ([x, y]) => [1052 - x, y];
const other = (a: number) => (((180 - a) % 360) + 360) % 360;
/** A manga comprida, até o punho. */
// prettier-ignore
const LONG_SLEEVE: Plane[] = [
  ['Manga', 'roupa', '334,350:6 400,362:6 404,404 392,450 384,512:3 290,508:3 296,462 308,424 326,378', '#fdd8b2', '#fccea5', 197],
  ['Manga: sombra', 'roupa', '384,360 400,362:6 404,404 392,450 384,512:3 352,511 362,450 376,400', '#f4bb84', '#e8aa6e', 161],
  ['Punho', 'couro', '291,494:2 385,498:2 384,514:2 290,510:2', '#de5310', '#8c2601', 0],
];
const armE = (long: boolean): FigurePart[] => {
  const fore = part('antebracoE');
  return [part('bracoE'), long ? { ...fore, planes: [...fore.planes, ...LONG_SLEEVE] } : fore, part('mangaE')];
};
/** O braço do outro lado: o mesmo, espelhado. O Bruno pediu os dois braços sempre da mesma cor. */
const armD = (long: boolean): FigurePart[] =>
  armE(long).map((q) => {
    const m = moved(q, mirror, 1, other);
    return {
      ...m,
      key: q.key.replace(/E$/, 'D'),
      name: q.name.replace('esquerdo', 'direito'),
      ...(q.in ? { in: q.in.replace(/E$/, 'D') } : {}),
      // Sem a faixa de luz de fora, que é só do lado da luz: no resto, os dois braços têm as mesmas cores.
      planes: m.planes.filter((pl) => pl[0] !== 'Manga: luz'),
    };
  });

const FUR_CUFF_D = moved({ key: '', name: '', planes: [W.FUR_CUFF] }, mirror, 1, other).planes[0];

/** Os planos de lado (a borda clara e a borda escura): virada a figura, eles trocam, e a luz continua vindo da esquerda. */
const SIDES = /^(Saia|Manga|Pernas): (luz|sombra)|^Túnica: sombra|^Rosto: sombra|^Barba: sombra|^Braço: sombra|^Punho/;
export const turnLight = (planes: Plane[], base: Record<string, string>): Plane[] => {
  const turn = (c: string, tint: string) => relight(c, base[tint] ?? c);
  return planes.map((pl): Plane => (SIDES.test(pl[0]) ? ([pl[0], pl[1], pl[2], turn(pl[3], pl[1]), ...(pl[4] || pl[6] ? [pl[4] && turn(pl[4], pl[1]), pl[5], pl[6]] : [])] as Plane) : pl));
};
/** A pessoa virada para o outro lado, de pé em `x`, com a luz ainda vindo da esquerda. */
export function mirrored(art: FigureArt, x: number): FigurePart[] {
  const dye = CAST.find((c) => c.id === art.id)?.dye ?? {};
  return art.parts.map((q) => {
    const m = moved(q, ([a, b]) => [x + 520 - a, b], 1, other);
    return { ...m, planes: turnLight(m.planes, { ...BASE, ...dye }) };
  });
}

// ---- os corpos

const LEGS = [part('pernaE'), part('pernaD')];
/** O peito sem a sobra que o manto do homem de túnica tampa. */
const BODY: FigurePart = { ...part('corpo'), planes: part('corpo').planes.map((p): Plane => [p[0], p[1], '452,204 491,185 567,183 596,206 606,262 470,262', p[3], p[4], p[5]]) };
const SKIRT = [part('saia'), part('faixa')];
const CHEST = part('tronco');
const MANTLE = MAN.parts.filter((q) => ['mantoAtras', 'bracoDAtras', 'bracoD', 'maoD', 'mantoPreso', 'manto'].includes(q.key));
/** O véu prende na cabeça e cai nos ombros: em cima vira com ela, embaixo fica. */
const drape = (planes: Plane[], key = 'veu'): FigurePart => ({ key, name: '', in: 'corpo', with: [['cabeca', 530, 110, 235]], planes });
/** Costas: a túnica sem gola. */
const BACK: FigurePart = { ...CHEST, planes: CHEST.planes.filter((p) => !/^Gola/.test(p[0])).map((p): Plane => (p[0] === 'Túnica' ? [p[0], p[1], '436,196 491,181 567,179 616,191 645,300 605,388 440,386:6 424,378 404,330 385,260 392,215 410,203', p[3]] : p)) };

/** O que anda junto com a cabeça quando o corpo muda de tamanho. */
const HEADED = new Set(['cabeca', 'olhos', 'sobrancelhas', 'veu', 'barba']);
/** Mais estreito e um pouco mais baixo, com a cabeça do mesmo tamanho. */
const slim = (parts: FigurePart[], kx: number, ky: number): FigurePart[] => {
  const f = grow(524, 914, kx, ky);
  const neck = f([524, 196]);
  const top = shift(neck[0] - 524, neck[1] - 196);
  return parts.map((q) => moved(q, HEADED.has(q.key) ? top : f));
};
/** O tamanho inteiro, com a cabeça mudando menos (criança). */
const small = (parts: FigurePart[], k: number, headK: number, neckY = 200): FigurePart[] => {
  const f = grow(524, 914, k);
  const neck = f([524, neckY]);
  return parts.map((q) => (HEADED.has(q.key) ? moved(q, ([x, y]) => [neck[0] + (x - 524) * headK, neck[1] + (y - neckY) * headK], headK) : moved(q, f, k)));
};

/** Sentado no chão: o tronco desce até as pernas cruzadas e as mãos descansam no colo. */
const DOWN = 352;
// prettier-ignore
const LAP: FigurePart = { key: 'colo', name: '', in: 'corpo', planes: [
  ['Pernas', 'roupa', '440,762:4 606,762:4 700,786:9 764,842:9 762,896:8 738,909:5 312,909:5 288,896:8 286,842:9 350,786:9', '#fdd8b2', '#fccea5', 90],
  ['Pernas: luz', 'roupa', '440,762:4 470,762 352,846 330,909 312,909:5 288,896:8 286,842:9 350,786:9', '#fde8d5'],
  ['Pernas: sombra', 'roupa', '606,762:4 700,786:9 764,842:9 762,896:8 738,909:5 560,909 650,864 656,812', '#f4bb84', '#e8aa6e', 161],
  ['Dobra', 'roupa', '414,854:5 470,834:5 612,838:5 666,862:5 620,888:5 444,888:5', '#e9a768', '#e19c5b', 90],
  ['Barra', 'couro', '304,894:3 744,894:3 738,909:4 312,909:4', '#c54510', '#9f2b02', 0],
] };
const sit = (arms: FigurePart[], top: FigurePart[], back = false): FigurePart[] => {
  const low = shift(0, DOWN);
  const rest = arms.map((q) => {
    if (!/^antebraco/.test(q.key)) return moved(q, low);
    const side = q.key.endsWith('E') ? -1 : 1;
    const turn = spin(q.at![0], q.at![1], side * 46);
    return moved(q, (p) => low(turn(p)), 1, (a) => a + side * 46);
  });
  const body = { ...moved(BODY, low), at: [524, 905] as Pt, tip: [524, 905 - 380] as Pt };
  const trunk = top.map((q) => moved(q, low));
  // De costas, as mãos ficam do outro lado do corpo.
  return back ? [body, ...rest, ...trunk, { ...LAP, planes: LAP.planes.filter((p) => p[0] !== 'Dobra') }] : [body, ...trunk, LAP, ...rest];
};

// prettier-ignore
const HAIR_BACK: Plane[] = [
  ['Pescoço', 'pele', '494,130 560,130 566,222 482,222', '#e05a1c', '#c94a10', 90],
  ['Cabelo', 'cabelo', '450,122:5 454,66:7 496,22:7 556,22:7 598,66:7 602,122:5 584,170:8 544,184:8 508,184:8 468,170:8', '#792a1c', '#581609', 20],
  ['Cabelo: luz', 'cabelo', '450,122:5 454,66:7 496,22:7 556,22:7 508,52 484,96 478,174 468,170:7', '#c6472c', '#b5351d', 15],
];

/** O que dá para combinar. A pessoa é o nome dela: "pessoa-longo-barba-manto". */
export const LOOKS = {
  cabeca: ['curto', 'aparado', 'cacheado', 'calvo', 'longo', 'pano', 'veu', 'turbante', 'coroa', 'capacete'],
  enfeite: ['crista'],
  rosto: ['barba', 'barbao'],
  tunica: ['curta', 'longa', 'simples'],
  detalhe: ['faixas', 'listras', 'franja', 'pelos', 'ponta'],
  porcima: ['manto', 'aberto', 'xale', 'efode', 'malha'],
  apoio: ['cajado', 'lanca'],
  leva: ['jarro', 'cesto', 'rede', 'rolo', 'escudo'],
  pose: ['sentado', 'costas'],
  porte: ['fino', 'forte', 'crianca'],
} as const;
export const LOOK_LABEL: Record<string, string> = {
  curto: 'cabelo na altura da nuca', aparado: 'cabelo curto', cacheado: 'cabelo cacheado', calvo: 'calvo', longo: 'cabelo comprido', pano: 'pano na cabeça, com cordão', veu: 'véu', turbante: 'turbante de linho', coroa: 'coroa', capacete: 'capacete romano',
  crista: 'crista no capacete (centurião)', barba: 'barba', barbao: 'barba comprida',
  curta: 'túnica no joelho', longa: 'manga comprida', simples: 'gola lisa, sem bordado', faixas: 'duas faixas finas do ombro à barra', listras: 'listras largas coloridas', franja: 'franja na barra', pelos: 'roupa de pelos de camelo (profeta), com cinto de couro', ponta: 'ponta do cinto caindo na frente (é só de Jesus)',
  manto: 'manto no ombro e braço estendido', aberto: 'manto aberto, com borlas', xale: 'xale com listras', efode: 'colete, peitoral de pedras e manto azul do sumo sacerdote', malha: 'cota de malha e cinturão',
  cajado: 'cajado na mão', lanca: 'lança na mão', jarro: 'jarro', cesto: 'cesto de pães', rede: 'rede de pesca', rolo: 'rolo de escritura', escudo: 'escudo',
  sentado: 'sentado no chão', costas: 'de costas', fino: 'corpo mais fino', forte: 'corpo mais largo', crianca: 'criança',
};
const WORDS = Object.values(LOOKS).flat() as string[];
const PERSON = 'pessoa';

/** As palavras de uma pessoa montada (null: não é uma, ou tem palavra que não existe). */
export function lookOf(id: unknown): string[] | null {
  if (typeof id !== 'string' || !id.startsWith(`${PERSON}-`)) return null;
  const words = id.split('-').slice(1);
  return words.length && words.every((w, i) => WORDS.includes(w) && words.indexOf(w) === i) ? words : null;
}
/** O nome de quem foi montado, para achar na lista e nos avisos: "Mulher de véu sentada". */
export function lookName(words: readonly string[]): string {
  const has = (w: string) => words.includes(w);
  const bearded = has('barba') || has('barbao');
  const she = !bearded && (has('fino') || has('veu'));
  const who = has('crianca') ? 'Criança' : she ? 'Mulher' : 'Homem';
  const top = ([['efode', 'sumo sacerdote'], ['coroa', 'de coroa'], ['capacete', 'de capacete'], ['turbante', 'de turbante'], ['veu', 'de véu'], ['pano', 'de pano'], ['calvo', 'calvo']] as const).find(([w]) => has(w))?.[1] ?? (bearded && !has('costas') ? 'de barba' : '');
  const load = (['cajado', 'lanca', 'jarro', 'cesto', 'rede', 'rolo', 'escudo'] as const).find(has);
  const withIt = load ? ` com ${{ cajado: 'cajado', lanca: 'lança', jarro: 'jarro', cesto: 'cesto', rede: 'rede', rolo: 'rolo', escudo: 'escudo' }[load]}` : '';
  return `${who}${top ? ` ${top}` : ''}${withIt}${has('sentado') ? (who === 'Homem' ? ' sentado' : ' sentada') : ''}${has('costas') ? ' de costas' : ''}`;
}
/** Por que não dá para montar (ou vazio). */
export function lookErrors(id: string): string[] {
  const words = id.split('-').slice(1);
  const bad = words.filter((w) => !WORDS.includes(w));
  if (!words.length || bad.length) return [`figure: ${bad.length ? `"${bad.join(', ')}" não existe. ` : ''}Monte com pessoa-... e estas palavras: ${WORDS.join(', ')}.`];
  const out: string[] = [];
  const has = (w: string) => words.includes(w);
  const any = (list: readonly string[]) => list.filter(has);
  const single: [keyof typeof LOOKS, string][] = [['cabeca', 'uma cabeça só'], ['rosto', 'uma barba só'], ['porcima', 'uma roupa só por cima da túnica'], ['apoio', 'um apoio só'], ['leva', 'um objeto só na mão'], ['porte', 'um porte só']];
  for (const [k, what] of single) if (any(LOOKS[k]).length > 1) out.push(`figure: escolha ${what} (${LOOKS[k].join(', ')}).`);
  if (has('crista') && !has('capacete')) out.push('figure: a crista vai no capacete.');
  if (has('faixas') && has('listras')) out.push('figure: faixas ou listras, um só.');
  if (has('pelos') && (has('faixas') || has('listras') || has('franja'))) out.push('figure: a roupa de pelos é sem faixas, listras nem franja.');
  if (has('manto') && (has('sentado') || has('costas') || any(LOOKS.apoio).length || has('fino') || has('forte'))) out.push('figure: o manto é para quem está de pé, de frente, com a mão livre (sem sentado, costas, cajado, lanca, fino nem forte).');
  if (any(LOOKS.apoio).length && (has('sentado') || has('costas'))) out.push('figure: cajado e lança são para quem está de pé, de frente.');
  if (any(LOOKS.leva).length && (has('sentado') || has('costas'))) out.push(`figure: ${LOOKS.leva.join(', ')} são para quem está de pé, de frente.`);
  const wrap = any(['aberto', 'xale', 'efode']);
  if (wrap.length && (has('sentado') || has('costas'))) out.push(`figure: ${wrap[0]} é para quem está de pé, de frente.`);
  if (has('efode') && has('curta')) out.push('figure: o efode é com a túnica comprida.');
  return out;
}

/** A saia até o joelho, com as pernas à mostra. */
const SHORT: Move = ([x, y]) => [x, 420 + (y - 420) * 0.63];
const SHINS: FigurePart[] = [
  { ...LEGS[0], at: [444, 620], planes: [...W.SHIN_E, ...LEGS[0].planes.filter((p) => /^(Tira|Sola)/.test(p[0]))] },
  { ...LEGS[1], at: [588, 620], planes: [...W.SHIN_D, ...LEGS[1].planes.filter((p) => /^(Tira|Sola)/.test(p[0]))] },
];
/** Põe planos no fim (ou logo depois de `after`) de uma parte. */
const plus = (q: FigurePart, planes: readonly Plane[], after?: string): FigurePart => {
  const i = after ? q.planes.reduce((n, p, k) => (p[0].startsWith(after) ? k + 1 : n), 0) : q.planes.length;
  return { ...q, planes: [...q.planes.slice(0, i), ...planes, ...q.planes.slice(i)] };
};

function build(words: readonly string[]): { parts: FigurePart[]; ground: NonNullable<FigureArt['ground']> } {
  const has = (w: string) => words.includes(w);
  const top = LOOKS.cabeca.find(has) ?? 'curto';
  const back = has('costas');
  const long = has('longa');
  const face = facePlanes(top, back, has);
  const soft = has('crianca') || (has('fino') || top === 'veu') && !has('barba') && !has('barbao');
  const h = headOf(face, { back, soft });
  // ---- a túnica
  const short = has('curta') && !has('sentado');
  let [skirt, tail] = SKIRT;
  let chest = back ? BACK : CHEST;
  if (has('simples') && !back) chest = { ...chest, planes: chest.planes.flatMap((p): Plane[] => (p[0] === 'Túnica' ? [[p[0], p[1], W.PLAIN_TUNIC, p[3]]] : p[0] === 'Gola' ? [W.PLAIN_COLLAR] : p[0].startsWith('Gola') ? [] : [p])) };
  if (has('faixas')) [chest, skirt] = [plus(chest, W.STRIPES_TOP, 'Túnica'), plus(skirt, W.STRIPES_SKIRT, 'Saia')];
  if (has('listras')) [chest, skirt] = [plus(chest, W.BANDS_TOP, 'Túnica'), plus(skirt, W.BANDS_SKIRT, 'Saia')];
  if (has('pelos')) {
    chest = plus(chest, W.FUR_TOP, 'Túnica');
    skirt = { ...skirt, planes: [W.FUR_HEM, ...plus({ ...skirt, planes: skirt.planes.filter((p) => !p[0].startsWith('Barra')) }, W.FUR_SKIRT, 'Saia').planes] };
  }
  if (has('franja')) skirt = { ...skirt, planes: [W.FRINGE_HEM, ...skirt.planes] };
  if (!has('simples') && !has('manto') && !back) chest = { ...chest, planes: chest.planes.flatMap((p): Plane[] => (p[0] === 'Túnica' ? [[p[0], p[1], W.SQUARE_TUNIC, p[3]]] : p[0] === 'Gola' ? W.SQUARE_COLLAR : p[0].startsWith('Gola') ? [] : [p])) };
  if (has('efode')) [chest, skirt] = [plus(chest, W.EPHOD, 'Gola'), plus({ ...skirt, planes: skirt.planes.filter((p) => !p[0].startsWith('Barra')) }, W.PRIEST_ROBE_SKIRT, 'Saia')];
  if (short) [skirt, tail] = [moved(skirt, SHORT), moved(tail, SHORT)];
  const legs = short ? SHINS : LEGS;
  // ---- por cima dela
  const layer = (key: string, planes: Plane[]): FigurePart => ({ key, name: '', in: 'corpo', planes });
  const over = top === 'veu' ? [drape(back ? W.VEIL_BACK : W.VEIL)] : back && top === 'pano' ? [drape(W.CLOTH_BACK)] : [];
  const robe = has('aberto') ? [layer('aberto', [...W.OPEN_FRONT, ...W.TASSELS])] : has('xale') ? [layer('xale', W.SHAWL)] : has('malha') ? [layer('malha', back ? W.MAIL.slice(0, 4) : W.MAIL)] : [];
  const beard = has('barbao') && !back ? [drape(W.LONG_BEARD, 'barba')] : [];
  const front = [...robe, ...over, ...beard];
  if (has('sentado')) {
    const parts = sit([...armD(long), ...armE(long)], [...h, chest, ...front], back);
    return { parts: has('crianca') ? small(parts, 0.66, 0.8, 200 + DOWN) : parts, ground: has('crianca') ? [524, 908, 370, 30] : [524, 906, 560, 40] };
  }
  // ---- os braços e o que eles levam
  const sleeve = (arm: FigurePart[]): FigurePart[] => (has('pelos') ? arm.map((q) => (/^manga/.test(q.key) ? plus({ ...q, planes: q.planes.filter((p) => !p[0].startsWith('Faixa')) }, [q.key === 'mangaE' ? W.FUR_CUFF : FUR_CUFF_D]) : q)) : arm);
  const load = W.CARRY[LOOKS.leva.find(has) ?? ''];
  const left = sleeve(armE(long)).map((q) => (load && q.key === 'antebracoE' ? { ...q, planes: [...load.under, ...q.planes, ...load.over] } : q));
  const pole = has('cajado') ? W.STAFF : has('lanca') ? W.SPEAR : null;
  const right = pole ? sleeve(armD(long)).map((q) => ({ ...moved(q, spin(644, 238, -15), 1, (a) => a - 15), key: q.key.replace('braco', 'apoio'), ...(q.in ? { in: q.in.replace('braco', 'apoio') } : {}) })) : sleeve(armD(long));
  const held: FigurePart[] = pole ? [{ key: 'cajado', name: has('lanca') ? 'Lança' : 'Cajado', in: 'corpo', at: [790, 560], tip: [790, 300], planes: pole }] : [];
  const behind = has('aberto') ? [layer('abertoAtras', W.OPEN_BACK)] : [];
  // Sem a ponta do cinto na frente, a sombra da saia é uma dobra só, do lado de lá.
  const plain = back || has('efode') || has('malha') || !has('ponta');
  if (plain) skirt = { ...skirt, planes: skirt.planes.map((p): Plane => (p[0] === 'Saia: sombra' ? [p[0], p[1], movePts('568,430 600,420 640,755 643,806:4 620,812 572,817 560,700 574,560', short ? SHORT : (q) => q), p[3], p[4], p[5]] : p)) };
  const waist = [skirt, ...(plain ? [] : [tail])];
  // Na ordem do papel: pernas, corpo, cabeça, saia, tronco, o que vai por cima e os braços.
  const parts = has('manto')
    ? [...legs, BODY, MANTLE[0], ...h, ...waist, chest, ...MANTLE.slice(1), ...over, ...beard, ...left]
    : [...legs, BODY, ...behind, ...held, ...right, ...h, ...waist, chest, ...front, ...left];
  if (has('crianca')) return { parts: small(parts, 0.6, 0.78), ground: [520, 914, 340, 34] };
  if (has('fino')) return { parts: slim(parts, 0.86, 0.95), ground: [520, 914, 480, 42] };
  if (has('forte')) return { parts: slim(parts, 1.1, 1), ground: [520, 914, 600, 46] };
  return { parts, ground: MAN.ground! };
}
/** Os planos da cabeça, do fundo para a frente. */
function facePlanes(top: (typeof LOOKS.cabeca)[number], back: boolean, has: (w: string) => boolean): Plane[] {
  const crest = has('crista');
  if (back) return [...HAIR_BACK, ...(top === 'capacete' ? [...W.HELMET_BACK, ...(crest ? [W.CREST_BACK] : [])] : top === 'coroa' ? W.CROWN_BACK : top === 'turbante' ? W.TURBAN : [])];
  const beard = has('barba') ? W.BEARD : [];
  const skin = [...NECK, ...FACE];
  switch (top) {
    case 'veu': return [...NECK, W.TEMPLE, ...FACE, W.FRINGE, ...beard];
    case 'pano': return [...W.HEADCLOTH, ...NECK, W.TEMPLE, ...FACE, ...beard, W.HEADBAND];
    case 'turbante': return [W.NAPE, ...NECK, W.TEMPLE, ...FACE, ...beard, ...W.TURBAN, ...(has('efode') ? [W.GOLD_PLATE] : [])];
    case 'capacete': return [...(crest ? W.CREST : []), W.HELMET[0], ...NECK, W.TEMPLE, ...FACE, ...beard, ...W.HELMET.slice(1)];
    case 'calvo': return [...NECK, ...W.BALD_HEAD, ...beard];
    case 'aparado': return [...W.TRIMMED_HAIR, ...skin, ...beard];
    case 'cacheado': return [...W.CURLY_HAIR, ...skin, ...beard];
    case 'longo': return [...W.LONG_HAIR, ...skin, ...beard];
    // O cabelo fica por dentro da coroa: aparece um pouco entre as pontas, e nada passa pelos lados.
    case 'coroa': return [...W.LONG_HAIR.map((pl): Plane => [pl[0], pl[1], pl[2].replace('449,80:5 502,27:5 560,16:5', '458,72 468,38:7 540,20:7').replace('591,42:5 591,62:5 580,80', '566,28:7 572,56 566,76').replace('580,32 516,60', '566,32 516,60'), pl[3], pl[4], pl[5], pl[6]]), ...skin, ...beard, ...W.CROWN];
    default: return [...part('cabeca').planes.slice(0, 3), ...skin, ...beard];
  }
}

const made = new Map<string, FigureArt>();
/** O desenho de uma pessoa montada, com as cores de fábrica dela. */
export function personArt(id: string, dye: Record<string, string> = {}): FigureArt | undefined {
  const words = lookOf(id);
  if (!words || lookErrors(id).length) return undefined;
  let got = made.get(id);
  if (!got) {
    const { parts, ground } = build(words);
    made.set(id, (got = { id, ground, parts: dyed(blunt(parts), dye) }));
  }
  return got;
}

/** Os prontos: cada um é uma combinação com nome e cores. */
// prettier-ignore
export const CAST: { id: string; label: string; look: string; dye: Record<string, string>; move: 'falar' | 'ouvir' }[] = [
  { id: 'jesus', label: 'Jesus', look: 'longo-barba-manto-longa-ponta', dye: { roupa: '#fff3e2' }, move: 'falar' },
  { id: 'homemBarba', label: 'Homem de barba', look: 'pano-barba-simples-faixas', dye: { roupa: '#d99a4e', manto: '#f1dfc2', couro: '#7a3412', pele: '#d5692f' }, move: 'ouvir' },
  { id: 'mulher', label: 'Mulher de véu', look: 'veu-longa-fino', dye: { roupa: '#2f8f9d', manto: '#f3c14b', couro: '#8a3a12' }, move: 'ouvir' },
  { id: 'mulherJarro', label: 'Mulher com jarro', look: 'veu-longa-fino-simples-faixas-jarro', dye: { roupa: '#e8a13c', manto: '#b8433a', couro: '#8a3a12', detalhe: '#8a2f1c' }, move: 'ouvir' },
  { id: 'pescador', label: 'Pescador', look: 'cacheado-barba-curta-simples-rede', dye: { roupa: '#7fa3a8', couro: '#7a4a1c', pele: '#d5692f', cabelo: '#3a1a10' }, move: 'ouvir' },
  { id: 'pastor', label: 'Pastor', look: 'pano-barba-curta-simples-cajado', dye: { roupa: '#c98a4a', manto: '#efe0c4', couro: '#6b3414', pele: '#c65f2a' }, move: 'ouvir' },
  { id: 'patriarca', label: 'Patriarca', look: 'pano-barbao-listras-franja-longa-cajado', dye: { roupa: '#f3dfbd', manto: '#c9553a', cabelo: '#e9e0d4', couro: '#7a3412' }, move: 'falar' },
  { id: 'fariseu', label: 'Mestre da lei', look: 'pano-barbao-longa-xale-rolo', dye: { roupa: '#5d6f86', manto: '#f6ecd9', couro: '#3f4a5c', cabelo: '#4a3a32' }, move: 'falar' },
  { id: 'sacerdote', label: 'Sacerdote', look: 'turbante-barba-longa-simples', dye: { roupa: '#fbf3e6', couro: '#7a4f9a' }, move: 'ouvir' },
  { id: 'sumoSacerdote', label: 'Sumo sacerdote', look: 'turbante-barbao-longa-efode', dye: { roupa: '#fbf3e6', manto: '#2f6fb0', couro: '#b8862a', cabelo: '#d8cdbf' }, move: 'falar' },
  { id: 'idoso', label: 'Idoso com cajado', look: 'longo-barbao-longa-cajado', dye: { roupa: '#8d7bb5', cabelo: '#efe6da', couro: '#5b3a78' }, move: 'ouvir' },
  { id: 'joaoBatista', label: 'João Batista', look: 'longo-barbao-curta-simples-pelos', dye: { roupa: '#b98a55', couro: '#5a2a10', cabelo: '#3f1a0e', pele: '#d5692f' }, move: 'falar' },
  { id: 'crianca', label: 'Criança', look: 'curto-crianca', dye: { roupa: '#f2a33a', couro: '#8a3a12' }, move: 'ouvir' },
  { id: 'rei', label: 'Rei', look: 'coroa-barba-manto-longa', dye: { roupa: '#f6e3b4', manto: '#6b3fa0', couro: '#a8741a' }, move: 'falar' },
  { id: 'soldado', label: 'Soldado romano', look: 'capacete-curta-simples-malha-lanca-escudo', dye: { roupa: '#c9402c', couro: '#7a4a1c' }, move: 'ouvir' },
  { id: 'centuriao', label: 'Centurião', look: 'capacete-crista-curta-simples-malha', dye: { roupa: '#f0d9b8', couro: '#7a4a1c' }, move: 'falar' },
  { id: 'sentado', label: 'Homem sentado', look: 'pano-barba-simples-sentado', dye: { roupa: '#6a8f4e', manto: '#f1dfc2', couro: '#7a3412', pele: '#d5692f' }, move: 'ouvir' },
  { id: 'sentada', label: 'Mulher sentada', look: 'veu-longa-sentado', dye: { roupa: '#c65a7a', manto: '#f6dcc0', couro: '#7a2340' }, move: 'ouvir' },
  { id: 'costasHomem', label: 'Homem de costas', look: 'curto-costas', dye: { roupa: '#5f9ea0', couro: '#7a3412' }, move: 'ouvir' },
  { id: 'costasMulher', label: 'Mulher de costas', look: 'veu-longa-fino-costas', dye: { roupa: '#c65a7a', manto: '#f6dcc0', couro: '#7a2340' }, move: 'ouvir' },
  { id: 'sentadoCostas', label: 'Sentado de costas', look: 'curto-sentado-costas', dye: { roupa: '#d99a4e', couro: '#7a3412' }, move: 'ouvir' },
];
const ready = new Map<string, FigureArt>();
/** O desenho de um pronto ou de uma pessoa montada. */
export function castArt(id: string): FigureArt | undefined {
  const c = CAST.find((x) => x.id === id);
  if (!c) return personArt(id);
  let got = ready.get(id);
  if (!got) {
    const { parts, ground } = build(c.look.split('-'));
    ready.set(id, (got = { id, ground, parts: dyed(parts, c.dye) }));
  }
  return got;
}
