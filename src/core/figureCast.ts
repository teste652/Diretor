// O elenco: as outras pessoas do estilo recorte de papel. Nascem do homem de túnica (figureArt.ts), com a cabeça, a roupa
// e a pose trocadas: assim todas têm o mesmo traço, a mesma luz e as mesmas juntas, e os movimentos prontos servem em todas.

import { FIGURE_ART, type FigureArt, type FigurePart, type Plane } from './figureArt';
import { retint } from './tint';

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
  planes: q.planes.map(([n, t, pts, c, c2, a]): Plane => [n, t, movePts(pts, f, r), c, ...((c2 ? [c2, ((Math.round(turn(a ?? 90)) % 360) + 360) % 360] : []) as [string?, number?])]),
});
const shift = (dx: number, dy: number): Move => ([x, y]) => [x + dx, y + dy];
/** Cresce a partir de (cx, cy). */
const grow = (cx: number, cy: number, kx: number, ky = kx): Move => ([x, y]) => [cx + (x - cx) * kx, cy + (y - cy) * ky];
const spin = (cx: number, cy: number, deg: number): Move => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return ([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
};
/** As cores de fábrica de cada um: troca a tinta inteira, e a luz e a sombra acompanham. */
const BASE: Record<string, string> = { roupa: '#fdd8b2', manto: '#e80720', couro: '#c54510', cabelo: '#6b1d0e', pele: '#fc7233' };
const dyed = (parts: FigurePart[], to: Record<string, string>): FigurePart[] =>
  parts.map((q) => ({ ...q, planes: q.planes.map((pl): Plane => (to[pl[1]] ? ([pl[0], pl[1], pl[2], retint(pl[3], BASE[pl[1]], to[pl[1]]), ...(pl[4] ? [retint(pl[4], BASE[pl[1]], to[pl[1]]), pl[5]] : [])] as Plane) : pl)) }));

// ---- as cabeças

const face = part('cabeca').planes.slice(2);
const NECK = face.slice(0, 2);
const FACE = face.slice(2);
const head = (planes: Plane[]): FigurePart => ({ ...part('cabeca'), planes });

// prettier-ignore
const LONG_HAIR: Plane[] = [
  ['Cabelo', 'cabelo', '560,140 588,138 597,170 598,205:8 586,232:8 566,240:6 552,210', '#4f1408', '#3a0d04', 30],
  ['Cabelo', 'cabelo', '420,176 424,136 434,100 450,68:8 478,38:8 514,22:8 552,20:8 582,34:8 596,58:6 594,78 580,82 565,100 540,130 520,160 522,205 510,240:10 478,256:10 446,250:10 426,230:10 418,204', '#6b1d0e', '#451204', 49],
  ['Cabelo: luz', 'cabelo', '420,176 424,136 434,100 450,68:8 478,38:8 514,22:8 552,20:8 582,34:8 562,42 530,52 504,70 484,94 474,130 462,176 446,214:6 424,222:6 418,204', '#a8311c', '#8e2815', 75],
];
/** A barba curta, no queixo. */
// prettier-ignore
const BEARD: Plane[] = [
  ['Barba', 'cabelo', '494,118 506,122 516,134:6 540,138:5 560,132:5 574,122:4 588,120:4 594,138:8 592,162:10 578,182:10 556,190:10 532,182:10 510,164:8 496,142:6', '#6b1d0e', '#541508', 49],
  ['Barba: sombra', 'cabelo', '574,122:4 588,120:4 594,138:8 592,162:10 578,182:10 556,190:10 545,187 566,168 576,146', '#3f0f04'],
];
/** O pano da cabeça (véu): em volta do rosto e caído nos ombros. */
// prettier-ignore
const VEIL: Plane[] = [
  ['Véu', 'manto', '596,62:8 586,38:8 556,18:8 518,14:8 478,32:10 446,68:10 430,118 420,172 402,210:6 408,250:10 440,282:10 500,300:10 556,292:10 600,262:10 618,226:8 608,196:8 588,176 566,172 538,166:6 510,150:6 494,122:6 492,94:6 506,70:6 532,58:6 566,54:4', '#e80720', '#c90113', 60],
  ['Véu: luz', 'manto', '586,38:8 556,18:8 518,14:8 478,32:10 446,68:10 430,118 420,172 402,210:6 408,250:8 424,240 442,190 452,130 470,86 500,54 540,36', '#fd2a3c', '#f5142a', 75],
  ['Véu: sombra', 'manto', '494,122:6 510,150:6 538,166:6 566,172 588,176 608,196:8 618,226:8 600,262:10 556,292:10 548,250 520,206 490,166 480,140', '#b00115', '#96000f', 40],
];
const FRINGE: Plane = ['Cabelo', 'cabelo', '492,112 494,86 510,64 534,54 572,50 582,68 556,66 528,74 510,92 504,112', '#6b1d0e'];
/** O cabelo da têmpora: fecha o vão entre a orelha e o pano. */
const TEMPLE: Plane = ['Cabelo', 'cabelo', '470,90 520,58 572,54 570,80 520,112 500,132 478,128', '#6b1d0e'];
/** O pano curto com uma faixa na testa. */
// prettier-ignore
const HEADCLOTH: Plane[] = [
  ['Pano da cabeça', 'manto', '596,58:6 584,34:8 552,16:8 512,14:8 474,32:10 444,66:10 430,116 424,170 412,226:8 430,256:10 468,262:10 496,236:8 506,190 500,140 490,112 496,84 516,70 560,64', '#e80720', '#c90113', 60],
  ['Pano da cabeça: luz', 'manto', '584,34:8 552,16:8 512,14:8 474,32:10 444,66:10 430,116 424,170 412,226:8 426,250:6 444,196 454,136 470,92 500,58 544,40', '#fd2a3c', '#f5142a', 75],
  ['Faixa da testa', 'couro', '597,48:3 600,66:3 556,70 516,78 492,96 462,118:3 448,112:3 452,96:3 482,76 512,58 556,50', '#c54510', '#9f2b02', 87],
];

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
/** O braço do outro lado: o mesmo, espelhado, com a luz ainda vindo da esquerda. */
const armD = (long: boolean): FigurePart[] =>
  armE(long).map((q) => {
    const m = moved(q, mirror, 1, other);
    const shade: Record<string, Partial<[string, string]>> = { 'Manga: luz': ['#f4bb84', '#e8aa6e'], 'Manga: sombra': ['#fde8d5', '#fde0c4'], 'Braço: sombra': ['#fd8a42', '#fc7a34'] };
    return {
      ...m,
      key: q.key.replace(/E$/, 'D'),
      name: q.name.replace('esquerdo', 'direito'),
      ...(q.in ? { in: q.in.replace(/E$/, 'D') } : {}),
      planes: m.planes.map((pl): Plane => (shade[pl[0]] ? [pl[0].replace('luz', 'sombra'), pl[1], pl[2], shade[pl[0]][0]!, shade[pl[0]][1]!, pl[5] ?? 90] : pl)),
    };
  });

// ---- os corpos

const LEGS = [part('pernaE'), part('pernaD')];
/** O peito sem a sobra que o manto do homem de túnica tampa. */
const BODY: FigurePart = { ...part('corpo'), planes: part('corpo').planes.map((p): Plane => [p[0], p[1], '452,204 491,185 567,183 596,206 606,262 470,262', p[3], p[4], p[5]]) };
const SKIRT = [part('saia'), part('faixa')];
const CHEST = part('tronco');
const MANTLE = MAN.parts.filter((q) => ['mantoAtras', 'bracoDAtras', 'bracoD', 'maoD', 'mantoPreso', 'manto'].includes(q.key));
/** O véu prende na cabeça e cai nos ombros: em cima vira com ela, embaixo fica. */
const drape = (planes: Plane[]): FigurePart => ({ key: 'veu', name: '', in: 'corpo', with: [['cabeca', 530, 110, 235]], planes });
/** Costas: a túnica sem gola. */
const BACK: FigurePart = { ...CHEST, planes: CHEST.planes.filter((p) => !/^Gola/.test(p[0])).map((p): Plane => (p[0] === 'Túnica' ? [p[0], p[1], '436,196 491,181 567,179 616,191 645,300 605,388 440,386:6 424,378 404,330 385,260 392,215 410,203', p[3]] : p)) };

/** Mais estreito e um pouco mais baixo, com a cabeça do mesmo tamanho. */
const slim = (parts: FigurePart[], kx: number, ky: number): FigurePart[] => {
  const f = grow(524, 914, kx, ky);
  const neck = f([524, 196]);
  const top = shift(neck[0] - 524, neck[1] - 196);
  return parts.map((q) => moved(q, q.key === 'cabeca' || q.key === 'veu' ? top : f));
};
/** O tamanho inteiro, com a cabeça mudando menos (criança). */
const small = (parts: FigurePart[], k: number, headK: number, neckY = 200): FigurePart[] => {
  const f = grow(524, 914, k);
  const neck = f([524, neckY]);
  return parts.map((q) => (q.key === 'cabeca' || q.key === 'veu' ? moved(q, ([x, y]) => [neck[0] + (x - 524) * headK, neck[1] + (y - neckY) * headK], headK) : moved(q, f, k)));
};

/** Sentado no chão: o tronco desce até as pernas cruzadas e as mãos descansam no colo. */
const DOWN = 352;
// prettier-ignore
const LAP: FigurePart = { key: 'colo', name: '', in: 'corpo', planes: [
  ['Pernas', 'roupa', '440,762:10 606,762:10 690,792:14 760,838:16 766,884:12 738,908:10 312,908:10 284,884:12 290,838:16 360,792:14', '#fdd8b2', '#fccea5', 90],
  ['Pernas: luz', 'roupa', '440,762:10 470,764 420,800 352,850 330,908 312,908:10 284,884:12 290,838:16 360,792:14', '#fde8d5'],
  ['Pernas: sombra', 'roupa', '606,762:10 690,792:14 760,838:16 766,884:12 738,908:10 560,908 640,872 660,830 600,790', '#f4bb84', '#e8aa6e', 161],
  ['Dobra', 'roupa', '420,852:8 520,832:8 640,850:8 660,876:8 560,890 440,886:8', '#e9a768', '#e19c5b', 90],
  ['Barra', 'couro', '304,894:4 744,894:4 738,908:6 312,908:6', '#c54510', '#9f2b02', 0],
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
  ['Cabelo', 'cabelo', '452,120 454,78:8 472,44:10 506,22:10 544,22:10 578,42:10 598,78:8 600,122:6 590,160:10 560,180:10 494,180:10 462,160:10', '#6b1d0e', '#451204', 20],
  ['Cabelo: luz', 'cabelo', '452,120 454,78:8 472,44:10 506,22:10 544,22:10 520,40 492,66 478,104 474,150 462,160:8', '#a8311c', '#8e2815', 75],
];
// prettier-ignore
const VEIL_BACK: Plane[] = [
  ['Véu', 'manto', '448,120 450,76:10 470,40:10 506,18:10 546,18:10 582,40:10 602,76:10 606,130 620,190 650,240:12 636,300:12 590,330:10 524,338:10 462,330:10 416,300:12 404,240:12 432,190', '#e80720', '#c90113', 20],
  ['Véu: luz', 'manto', '448,120 450,76:10 470,40:10 506,18:10 546,18:10 514,42 486,80 476,140 462,200 440,262 430,308 416,300:12 404,240:12 432,190', '#fd2a3c', '#f5142a', 75],
  ['Véu: dobra', 'manto', '560,150 580,210 590,280 574,332 540,336 552,270 548,200', '#b00115', '#96000f', 40],
];

/** Na ordem do papel: pernas, corpo, cabeça, saia, tronco e braços. */
const person = (h: FigurePart, o: { long?: boolean; back?: boolean; over?: FigurePart } = {}): FigurePart[] => [...LEGS, BODY, ...armD(!!o.long), h, ...SKIRT.slice(0, o.back ? 1 : 2), o.back ? BACK : CHEST, ...(o.over ? [o.over] : []), ...armE(!!o.long)];

// prettier-ignore
const CLOTH_BACK: Plane[] = [
  ['Pano da cabeça', 'manto', '448,120 450,74:10 470,40:10 506,18:10 546,18:10 582,40:10 602,74:10 606,130 614,210 600,262:10 524,272:10 448,262:10 438,210', '#e80720', '#c90113', 20],
  ['Pano da cabeça: luz', 'manto', '448,120 450,74:10 470,40:10 506,18:10 546,18:10 514,42 486,80 474,140 466,210 464,264 448,262:8 438,210', '#fd2a3c', '#f5142a', 75],
  ['Faixa da testa', 'couro', '449,94 603,94 604,116 448,116', '#c54510', '#9f2b02', 0],
];

/** O cajado fica na mão direita, parado: quem gesticula é a outra. */
// prettier-ignore
const STAFF: FigurePart = { key: 'cajado', name: 'Cajado', in: 'corpo', at: [790, 560], tip: [790, 300], planes: [
  ['Cajado', 'madeira', '778,212:6 786,196:8 806,194:8 818,206:8 816,224:6 804,222 802,212 794,212 792,230 800,912:3 784,912:3 780,560', '#9a4a1c', '#7a3610', 0],
  ['Cajado: sombra', 'madeira', '794,300 792,230 800,912 792,912', '#5d260a'],
] };

/** A coroa, por cima do cabelo. */
// prettier-ignore
const CROWN: Plane[] = [
  ['Coroa', 'ouro', '456,84:2 448,30:3 478,48:2 494,6:3 518,36:2 546,0:3 562,32:2 592,14:3 592,58:2 560,62 520,66 486,78', '#f6b62c', '#e59a14', 80],
  ['Coroa: sombra', 'ouro', '546,0:3 562,32:2 592,14:3 592,58:2 560,62 548,40', '#c97c0c', '#b86a08', 80],
];
/** O capacete do soldado, com a crista. */
// prettier-ignore
const HELMET: Plane[] = [
  ['Crista', 'manto', '440,128:6 428,92:8 434,40:10 466,4:10 514,-12:10 560,-8:8 584,8:6 560,22 510,24 476,46 460,84 458,126', '#e80720', '#b00115', 40],
  ['Capacete', 'metal', '446,160:6 446,100:8 460,56:10 492,26:10 540,16:10 582,34:8 600,66:5 566,64 530,72 506,88 500,116 508,150:6 496,176:8 468,180:8', '#b9a078', '#9c835c', 60],
  ['Capacete: luz', 'metal', '446,160:6 446,100:8 460,56:10 492,26:10 540,16:8 514,36 486,64 472,104 470,150 468,180:6', '#dcc79f', '#cdb68b', 75],
];

// prettier-ignore
const HELMET_BACK: Plane[] = [
  ['Capacete', 'metal', '446,172:6 448,90:10 466,46:10 504,18:10 548,18:10 586,46:10 604,90:10 606,172:6 580,184:6 472,184:6', '#b9a078', '#9c835c', 60],
  ['Capacete: luz', 'metal', '446,172:6 448,90:10 466,46:10 504,18:10 490,60 476,110 472,184:6', '#dcc79f', '#cdb68b', 75],
  ['Crista', 'manto', '512,16:3 514,-10:6 540,-10:6 542,16:3 546,150:4 508,150:4', '#e80720', '#b00115', 40],
];

// ---- a pessoa montada de pedaços

/** O que dá para combinar. A pessoa é o nome dela: "pessoa-longo-barba-manto". */
export const LOOKS = {
  cabeca: ['curto', 'longo', 'pano', 'veu', 'coroa', 'capacete'],
  roupa: ['manto', 'longa', 'cajado'],
  pose: ['sentado', 'costas'],
  porte: ['fino', 'crianca'],
  rosto: ['barba'],
} as const;
export const LOOK_LABEL: Record<string, string> = { curto: 'cabelo curto', longo: 'cabelo comprido', pano: 'pano na cabeça', veu: 'véu', coroa: 'coroa', capacete: 'capacete', manto: 'manto no ombro e braço estendido', longa: 'manga comprida', cajado: 'cajado na mão', sentado: 'sentado no chão', costas: 'de costas', fino: 'corpo mais fino', crianca: 'criança', barba: 'barba' };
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
  const she = has('fino') || (has('veu') && !has('barba'));
  const who = has('crianca') ? 'Criança' : she ? 'Mulher' : 'Homem';
  const top = has('coroa') ? ' de coroa' : has('capacete') ? ' de capacete' : has('veu') ? ' de véu' : has('pano') ? ' de pano' : has('barba') && !has('costas') ? ' de barba' : '';
  return `${who}${top}${has('cajado') ? ' com cajado' : ''}${has('sentado') ? (who === 'Homem' ? ' sentado' : ' sentada') : ''}${has('costas') ? ' de costas' : ''}`;
}
/** Por que não dá para montar (ou vazio). */
export function lookErrors(id: string): string[] {
  const words = id.split('-').slice(1);
  const bad = words.filter((w) => !WORDS.includes(w));
  if (!words.length || bad.length) return [`figure: ${bad.length ? `"${bad.join(', ')}" não existe. ` : ''}Monte com pessoa-... e estas palavras: ${WORDS.join(', ')}.`];
  const out: string[] = [];
  const has = (w: string) => words.includes(w);
  if (words.filter((w) => (LOOKS.cabeca as readonly string[]).includes(w)).length > 1) out.push(`figure: escolha uma cabeça só (${LOOKS.cabeca.join(', ')}).`);
  if (has('manto') && (has('sentado') || has('costas') || has('cajado') || has('fino'))) out.push('figure: o manto é para quem está de pé, de frente, com a mão livre (sem sentado, costas, cajado nem fino).');
  if (has('cajado') && (has('sentado') || has('costas'))) out.push('figure: o cajado é para quem está de pé, de frente.');
  if (has('fino') && has('crianca')) out.push('figure: fino ou crianca, um só.');
  return out;
}

function build(words: readonly string[]): { parts: FigurePart[]; ground: NonNullable<FigureArt['ground']> } {
  const has = (w: string) => words.includes(w);
  const top = LOOKS.cabeca.find(has) ?? 'curto';
  const back = has('costas');
  const long = has('longa');
  const beard = has('barba') && !back ? BEARD : [];
  const cover = { curto: [], longo: [], pano: [], veu: [], coroa: CROWN, capacete: HELMET }[top];
  const face = back
    ? [...HAIR_BACK, ...(top === 'capacete' ? HELMET_BACK : cover)]
    : top === 'veu'
      ? [...NECK, TEMPLE, ...FACE, FRINGE]
      : top === 'pano'
        ? [...HEADCLOTH.slice(0, 2), ...NECK, TEMPLE, ...FACE, ...beard, HEADCLOTH[2]]
        : [...(top === 'longo' || top === 'coroa' ? LONG_HAIR : top === 'capacete' ? [TEMPLE] : part('cabeca').planes.slice(0, 2)), ...NECK, ...FACE, ...beard, ...cover];
  const h = head(face);
  const over = top === 'veu' ? drape(back ? VEIL_BACK : VEIL) : back && top === 'pano' ? drape(CLOTH_BACK) : undefined;
  const chest = back ? BACK : CHEST;
  if (has('sentado')) {
    const parts = sit([...armD(long), ...armE(long)], [h, chest, ...(over ? [over] : [])], back);
    return { parts: has('crianca') ? small(parts, 0.66, 0.8, 200 + DOWN) : parts, ground: has('crianca') ? [524, 908, 370, 30] : [524, 906, 560, 40] };
  }
  const parts = has('manto')
    ? [...LEGS, BODY, MANTLE[0], h, ...SKIRT, chest, ...MANTLE.slice(1), ...armE(long)]
    : has('cajado')
      ? [...LEGS, BODY, STAFF, ...armD(long).map((q) => ({ ...moved(q, spin(644, 238, -15), 1, (a) => a - 15), key: q.key.replace('braco', 'apoio'), ...(q.in ? { in: q.in.replace('braco', 'apoio') } : {}) })), h, ...SKIRT, chest, ...(over ? [over] : []), ...armE(long)]
      : person(h, { long, back, over });
  if (has('crianca')) return { parts: small(parts, 0.6, 0.78), ground: [520, 914, 340, 34] };
  if (has('fino')) return { parts: slim(parts, 0.86, 0.95), ground: [520, 914, 480, 42] };
  return { parts, ground: MAN.ground! };
}

const made = new Map<string, FigureArt>();
/** O desenho de uma pessoa montada, com as cores de fábrica dela. */
export function personArt(id: string, dye: Record<string, string> = {}): FigureArt | undefined {
  const words = lookOf(id);
  if (!words || lookErrors(id).length) return undefined;
  let got = made.get(id);
  if (!got) {
    const { parts, ground } = build(words);
    made.set(id, (got = { id, ground, parts: dyed(parts, dye) }));
  }
  return got;
}

/** Os prontos: cada um é uma combinação com nome e cores. */
// prettier-ignore
export const CAST: { id: string; label: string; look: string; dye: Record<string, string>; move: 'falar' | 'ouvir' }[] = [
  { id: 'jesus', label: 'Jesus', look: 'longo-barba-manto-longa', dye: { roupa: '#fff3e2' }, move: 'falar' },
  { id: 'homemBarba', label: 'Homem de barba', look: 'pano-barba', dye: { roupa: '#d99a4e', manto: '#f1dfc2', couro: '#7a3412', pele: '#d5692f' }, move: 'ouvir' },
  { id: 'mulher', label: 'Mulher de véu', look: 'veu-longa-fino', dye: { roupa: '#2f8f9d', manto: '#f3c14b', couro: '#8a3a12' }, move: 'ouvir' },
  { id: 'idoso', label: 'Idoso com cajado', look: 'longo-barba-longa-cajado', dye: { roupa: '#8d7bb5', cabelo: '#efe6da', couro: '#5b3a78' }, move: 'ouvir' },
  { id: 'crianca', label: 'Criança', look: 'curto-crianca', dye: { roupa: '#f2a33a', couro: '#8a3a12' }, move: 'ouvir' },
  { id: 'rei', label: 'Rei', look: 'coroa-barba-manto-longa', dye: { roupa: '#f6e3b4', manto: '#6b3fa0', couro: '#a8741a' }, move: 'falar' },
  { id: 'soldado', label: 'Soldado', look: 'capacete', dye: { roupa: '#c9402c', couro: '#7a4a1c' }, move: 'ouvir' },
  { id: 'sentado', label: 'Homem sentado', look: 'pano-barba-sentado', dye: { roupa: '#6a8f4e', manto: '#f1dfc2', couro: '#7a3412', pele: '#d5692f' }, move: 'ouvir' },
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
