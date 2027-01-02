// O guarda-roupa do estilo recorte de papel: cabelos, barbas, panos, roupas e objetos dos tempos bíblicos, prontos para
// vestir o homem de túnica (figureCast.ts junta tudo). Aqui só há desenho, no mesmo traço do original: lados retos visíveis
// e cantos pouco arredondados (r de 2 a 5), a luz à esquerda e a sombra à direita. O que se usava em cada época e de onde
// veio a informação está em docs/roupas-da-epoca.md.

import type { Plane } from './figureArt';

type Pt = [number, number];
const say = (pts: readonly Pt[], r?: number): string => pts.map(([x, y]) => `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}${r === undefined ? '' : `:${r}`}`).join(' ');

// ---- cabelos e barbas
/** O rosto e o pescoço escurecem, macio, o cabelo ou o pano que encosta neles. */
const contact = (name: string, tint: string, color: string, short = false): Plane => [`${name}: sombra do rosto`, tint, short ? '504,76 486,98 480,124 492,140 540,130 560,90 540,70' : '500,80 482,98 478,126 486,150 478,186 462,204 500,198 540,130 560,90 540,70', color, undefined, undefined, 9];
// prettier-ignore
export const LONG_HAIR: Plane[] = [
  ['Cabelo de trás', 'cabelo', '552,140 582,140 586,160:6 584,212:7 566,222:6 550,210', '#4f1408', '#3a0d04', 30],
  ['Cabelo', 'cabelo', '416,134:5 450,102:2 449,80:5 502,27:5 560,16:5 591,42:5 591,62:5 580,80 565,100 540,130 520,165 520,226:7 498,254:8 440,254:8 416,226:7', '#792a1c', '#581609', 20],
  ['Cabelo: luz', 'cabelo', '416,134:5 450,102:2 449,80:5 502,27:5 560,16:5 580,32 516,60 474,86:5 464,116:4 452,206:4 430,242 416,226:6', '#c6472c', '#b5351d', 15],
  contact('Cabelo', 'cabelo', '#340a02'),
];
// prettier-ignore
export const TRIMMED_HAIR: Plane[] = [
  ['Cabelo', 'cabelo', '450,78:6 502,27:5 560,16:5 591,42:5 591,62:5 580,80 565,100 540,130 502,152 472,152:8 450,128:7', '#792a1c', '#581609', 20],
  ['Cabelo: luz', 'cabelo', '450,78:6 502,27:5 560,16:5 580,32 516,60 478,84:5 466,124:4 450,128:5', '#c6472c', '#b5351d', 15],
  contact('Cabelo', 'cabelo', '#340a02'),
];
// prettier-ignore
export const CURLY_HAIR: Plane[] = [
  ['Cabelo', 'cabelo', '592,68:4 604,46:7 582,14:7 530,6:7 492,24:3 460,30:7 444,70:6 450,82:3 430,104:7 436,144:7 474,160:7 504,148 540,130 580,80', '#792a1c', '#581609', 20],
  ['Cabelo: luz', 'cabelo', '590,26 582,14:7 530,6:7 492,24:3 460,30:7 444,70:6 450,82:3 430,104:7 431,116 462,104:4 474,74:4 514,56:4 556,46:4', '#c6472c', '#b5351d', 15],
  contact('Cabelo', 'cabelo', '#340a02', true)
];
// prettier-ignore
/** A cabeça e o rosto numa peça só, com o cabelo que sobrou dos lados. */
export const BALD_HEAD: Plane[] = [
  ['Rosto', 'pele', '574,48:7 580,80:6 591,136:14 586,152:12 570,156:10 553,155:8 530,151:6 512,145 499,140 498,133:2 490,129:5 483,119:6 483,112 460,110 456,66:8 494,25:8 548,22:8', '#fd7c35', '#f2601d', 20],
  ['Cabelo', 'cabelo', '444,94:6 464,74:5 490,80:4 499,98 491,114 497,140:5 476,157:7 448,146:7', '#792a1c', '#581609', 20],
  ['Cabelo: luz', 'cabelo', '444,94:6 464,74:5 478,78 462,104 458,149 448,146:6', '#c6472c', '#b5351d', 15],
];
/** O cabelo da nuca, para quem tem a cabeça coberta. */
export const NAPE: Plane = ['Cabelo', 'cabelo', '456,84 482,92 494,108 500,136 480,162:7 452,154:7 446,112:5', '#792a1c', '#581609', 20];
/** O cabelo da têmpora: fecha o vão entre a orelha e o pano. */
export const TEMPLE: Plane = ['Cabelo da têmpora', 'cabelo', '470,90 520,58 572,54 570,80 520,112 500,132 478,128', '#6b1d0e'];
export const FRINGE: Plane = ['Cabelo da testa', 'cabelo', '490,112 496,84:4 530,57:4 572,50:5 579,58:5 574,69:5 540,71:4 508,94:4 504,112:3', '#6b1d0e'];
// prettier-ignore
export const BEARD: Plane[] = [
  ['Barba', 'cabelo', '509,149:3 534,142:6 556,129:3 568,119:5 589,115:6 595,158:8 572,186:8 544,187:8 520,171:7', '#792a1c', '#581609', 20],
  ['Barba: luz', 'cabelo', '509,149:3 534,142:6 556,129:3 560,135 546,160:5 556,186.6 544,187:8 520,171:7', '#a23520', '#8c2815', 15],
  ['Barba: bigode', 'cabelo', '546,149:3 556,130:4 568,119.5:5 588.5,115.5:6 591,125:3 578,131:5 563,146:4', '#b03a24', '#9a2e1a', 15],
];
/** A barba comprida: cai por cima do peito. */
// prettier-ignore
export const LONG_BEARD: Plane[] = [
  ['Barba', 'cabelo', '509,149:3 534,142:6 556,129:3 568,119:5 589,115:6 595,170:7 586,236:8 566,258:8 542,252:8 518,190:8', '#792a1c', '#581609', 20],
  ['Barba: luz', 'cabelo', '509,149:3 534,142:6 556,129:3 560,135 546,164:5 558,256 542,252:8 518,190:8', '#a23520', '#8c2815', 15],
  ['Barba: bigode', 'cabelo', '546,149:3 556,130:4 568,119.5:5 588.5,115.5:6 591,125:3 578,131:5 563,146:4', '#b03a24', '#9a2e1a', 15],
];

// ---- o que vai na cabeça
// prettier-ignore
export const VEIL: Plane[] = [
  ['Véu', 'manto', '601,66:7 602,48:7 588,32:7 554,15:7 502,18:7 454,62:7 428,136:6 424,172:4 402,206:6 404,262:8 440,296:8 556,296:8 606,258:8 612,208:8 586,176:5 538,167:4 500,134:5 492,98:5 512,74:6 560,62:4', '#e80720', '#c90113', 60],
  ['Véu: luz', 'manto', '588,32:7 554,15:7 502,18:7 454,62:7 428,136:6 424,172:4 402,206:6 404,262:6 440,206 464,122 498,64 546,38', '#fd2a3c', '#f5142a', 75],
  ['Véu: sombra', 'manto', '500,134:5 538,167:4 586,176:5 612,208:8 606,258:8 556,296:6 542,240 482,148', '#b00115', '#96000f', 40],
  ['Véu: dobra', 'manto', '448,190 502,296 462,296 436,216', '#cc0419', '#b80216', 40],
];
// prettier-ignore
export const VEIL_BACK: Plane[] = [
  ['Véu', 'manto', '448,124:5 454,62:7 496,20:7 556,20:7 598,62:7 606,134:5 646,230:7 644,296:8 590,338:8 464,338:8 408,296:8 406,234:7', '#e80720', '#c90113', 20],
  ['Véu: luz', 'manto', '448,124:5 454,62:7 496,20:7 556,20:7 508,52 482,96 470,190 434,316 408,296:7 406,234:7', '#fd2a3c', '#f5142a', 75],
  ['Véu: dobra', 'manto', '560,150 592,280 576,337 540,338 548,200', '#b00115', '#96000f', 40],
];
/** O pano solto preso por um cordão na testa. */
// prettier-ignore
export const HEADCLOTH: Plane[] = [
  ['Pano da cabeça', 'manto', '598,56:4 588,36:6 554,14:6 502,17:6 454,60:7 428,134:6 408,214:7 424,256:7 474,262:7 504,216:6 500,150 490,112 496,84 516,70 560,64', '#e80720', '#c90113', 60],
  ['Pano da cabeça: luz', 'manto', '588,36:6 554,14:6 502,17:6 454,60:7 428,134:6 408,214:7 424,256:6 448,196 466,104 500,62 548,38', '#fd2a3c', '#f5142a', 75],
  ['Pano da cabeça: dobra', 'manto', '498,140 504,216:6 474,262:7 468,216 484,136', '#b00115', '#96000f', 60],
  contact('Pano da cabeça', 'manto', '#7a000c'),
];
export const HEADBAND: Plane = ['Cordão da testa', 'couro', '597,45:5 601,63:5 544,71 494,93 461,114:6 447,106:6 455,89 488,70 540,52', '#c54510', '#9f2b02', 20];
// prettier-ignore
export const CLOTH_BACK: Plane[] = [
  ['Pano da cabeça', 'manto', '448,124:5 454,62:7 496,20:7 556,20:7 598,62:7 606,134:5 614,216:7 592,264:8 460,264:8 438,216:7', '#e80720', '#c90113', 20],
  ['Pano da cabeça: luz', 'manto', '448,124:5 454,62:7 496,20:7 556,20:7 508,52 482,96 472,190 464,264 460,264:7 438,216:7', '#fd2a3c', '#f5142a', 75],
  ['Cordão da testa', 'couro', '450,92:3 602,92:3 604,110:3 448,110:3', '#c54510', '#9f2b02', 0],
];
/** O turbante de linho enrolado. */
// prettier-ignore
export const TURBAN: Plane[] = [
  ['Turbante', 'roupa', '600,62:4 602,36:6 566,2:7 500,-1:7 450,36:7 444,80:6 462,102:4 498,84 560,67', '#fdd8b2', '#fccea5', 60],
  ['Turbante: luz', 'roupa', '590,24:5 566,2:7 500,-1:7 450,36:7 444,80:5 494,42 556,28', '#fde8d5'],
  ['Turbante: volta', 'roupa', '446,76 494,42 556,28 592,26:3 601,42:3 548,50 500,68 464,101 450,90:4', '#f4c798', '#eeb684', 40],
  ['Turbante: volta de baixo', 'roupa', '601,44:3 600,62:4 560,67 498,84 464,101:3 486,76 548,52', '#fde0c4', '#f6c99c', 20],
];
/** A lâmina de ouro na frente do turbante do sumo sacerdote. */
export const GOLD_PLATE: Plane = ['Lâmina de ouro', 'ouro', '545,49:2 602,42:2 601,61:2 548,69:2', '#f6b62c', '#dc930f', 20];
// prettier-ignore
/**
 * A coroa: reta e chapada, com quatro pontas iguais, de (x0, y0) a (x1, y1) pela beirada de baixo. Começa na linha da
 * sobrancelha de longe e acaba onde o cabelo acaba; o cabelo aparece um pouco entre as pontas.
 */
const crown = (x0: number, y0: number, x1: number, y1: number): Plane[] => {
  // As pontas ficam em pé mesmo com a beirada inclinada, e os dois lados, retos.
  const at = (u: number, up: number, r?: number): string => `${Math.round((x0 + u * (x1 - x0)) * 10) / 10},${Math.round((y0 + u * (y1 - y0) - up) * 10) / 10}${r ? `:${r}` : ''}`;
  const [aro, vale, ponta] = [17, 37, 71];
  // Pontas e vãos com a mesma largura no fim, para arredondarem igual.
  const end = (u: number, up: number): string[] => [at(u - 0.022, up, 3), at(u + 0.022, up, 3)];
  const top = [at(0, ponta, 3), at(0.05, ponta, 3), ...end(0.2, vale), ...end(0.35, ponta), ...end(0.5, vale), ...end(0.65, ponta), ...end(0.8, vale), at(0.95, ponta, 3), at(1, ponta, 3)];
  return [
    ['Coroa', 'ouro', [at(0, 0, 4), ...top, at(1, 0, 4)].join(' '), '#f6b62c', '#e59a14', 80],
    ['Coroa: aro', 'ouro', [at(0, 0, 4), at(0, aro), at(1, aro), at(1, 0, 4)].join(' '), '#ffd05a', '#f0ae2c', 20],
  ];
};
export const CROWN: Plane[] = crown(454, 86, 581, 68);
/** De costas, sem inclinar. */
export const CROWN_BACK: Plane[] = crown(450, 84, 604, 84);
/** A crista do centurião. */
// prettier-ignore
export const CREST: Plane[] = [
  ['Crista', 'manto', '452,110:4 428,104:5 430,50:7 472,0:7 540,-15:7 588,6:6 588,24:4 540,12 490,26 460,60', '#e80720', '#b00115', 40],
  ['Crista: luz', 'manto', '428,104:5 430,50:7 472,0:7 540,-15:7 480,18 446,58 442,107', '#fd2a3c', '#f5142a', 75],
];
/** O capacete romano: a tigela, a aba da testa, a da nuca e a que desce no rosto. */
// prettier-ignore
export const HELMET: Plane[] = [
  ['Aba da nuca', 'metal', '455,96 448,130:5 450,152:5 484,156:4 498,128 490,98', '#8f7752', '#74603f', 60],
  ['Capacete', 'metal', '600,60:3 588,30:6 546,10:7 494,20:7 458,58:7 455,107:4 500,97 522,77 562,66', '#b9a078', '#9c835c', 50],
  ['Capacete: luz', 'metal', '572,22 546,10:7 494,20:7 458,58:7 455,107:4 472,103 482,62 512,36', '#e2cfa9', '#d0b98d', 75],
  ['Aba do rosto', 'metal', '496,94 522,80 530,100 526,126:5 538,150:5 514,157:5 496,130', '#c8b088', '#a58b62', 60],
  ['Aba da testa', 'metal', '497,86:3 540,65 601,51:3 604,64:3 548,77 503,99:3', '#e2cfa9', '#b39a70', 20],
];
// prettier-ignore
export const HELMET_BACK: Plane[] = [
  ['Capacete', 'metal', '446,150:3 450,64:7 494,18:7 558,18:7 602,64:7 606,150:3 624,172:4 612,183:4 440,183:4 428,172:4', '#b9a078', '#9c835c', 60],
  ['Capacete: luz', 'metal', '446,150:3 450,64:7 494,18:7 526,18 484,74 470,183 440,183:4 428,172:4', '#e2cfa9', '#d0b98d', 75],
];
export const CREST_BACK: Plane = ['Crista', 'manto', '510,18:3 512,-12:4 542,-12:4 544,18:3 548,146:3 506,146:3', '#e80720', '#b00115', 40];

// ---- a túnica: os lados da saia em cada altura, para as faixas nascerem do desenho dela
const LEFT: Pt[] = [[443, 420], [425, 500], [400, 620], [375, 735], [361, 790], [362, 800]];
const RIGHT: Pt[] = [[600, 420], [640, 755], [643, 806]];
const on = (side: readonly Pt[], y: number): number => {
  const i = Math.max(1, side.findIndex((p) => p[1] >= y));
  const [a, b] = [side[i - 1], side[i < 1 ? side.length - 1 : i]];
  return a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1] || 1);
};
/** Uma faixa atravessada na saia, de `a` a `b`, com a curva de quem dá a volta no corpo. */
const hoop = (a: number, b: number): string => {
  const edge = (y: number): Pt[] => {
    const [l, r] = [on(LEFT, y), on(RIGHT, y)];
    const bow = 18 * ((y - 420) / 380);
    return [[l, y], [l + (r - l) * 0.24, y + bow * 0.7], [l + (r - l) * 0.55, y + bow], [l + (r - l) * 0.82, y + bow * 0.7], [r, y]];
  };
  return say([...edge(a), ...edge(b).reverse()], 1);
};
/** As duas faixas finas do ombro à barra, as mais comuns no tempo de Jesus. */
// prettier-ignore
export const STRIPES_TOP: Plane[] = [
  ['Faixa do ombro', 'detalhe', '455,200 467,200 474,300 480,386 466,386 460,300', '#a8381a', '#8d2b10', 90],
  ['Faixa do ombro direito', 'detalhe', '586,200 598,200 594,300 584,386 571,386 580,300', '#7d240c', '#6b1d08', 90],
];
// prettier-ignore
export const STRIPES_SKIRT: Plane[] = [
  ['Faixa da saia', 'detalhe', '462,436 476,436 458,600 440,812 420,809 444,600', '#a8381a', '#8d2b10', 90],
  ['Faixa direita da saia', 'detalhe', '567,436 581,436 596,600 611,812 592,815 580,600', '#7d240c', '#6b1d08', 90],
];
/** As listras largas e coloridas, do tempo dos patriarcas. */
// prettier-ignore
export const BANDS_TOP: Plane[] = [
  ['Listra do peito', 'detalhe', '388,268 420,282 500,290 580,288 638,276 642,294 580,308 500,310 420,302 392,290', '#a8381a', '#8d2b10', 20],
  ['Listra da cintura', 'detalhe', '404,336 440,346 520,350 580,348 626,338 618,358 580,366 520,368 440,364 412,354', '#2f6f8f', '#225a77', 20],
];
// prettier-ignore
export const BANDS_SKIRT: Plane[] = [
  ['Listra 1', 'detalhe', hoop(486, 510), '#a8381a', '#8d2b10', 20],
  ['Listra 2', 'detalhe', hoop(540, 552), '#2f6f8f', '#225a77', 20],
  ['Listra 3', 'detalhe', hoop(584, 610), '#a8381a', '#8d2b10', 20],
  ['Listra 4', 'detalhe', hoop(642, 654), '#2f6f8f', '#225a77', 20],
  ['Listra 5', 'detalhe', hoop(688, 714), '#a8381a', '#8d2b10', 20],
];
/** A franja da barra: dentes grandes, cortados à tesoura. */
export const FRINGE_HEM: Plane = (() => {
  const top: Pt[] = [[362, 788], [400, 800], [460, 810], [520, 814], [570, 812], [643, 800]];
  const teeth: Pt[] = [];
  for (let i = 11; i >= 0; i--) {
    const x = 364 + (i / 11) * 277;
    const y = 800 + 15 * Math.sin((i / 11) * Math.PI);
    teeth.push([x + 8, y + 2], [x + 6, y + 26], [x - 6, y + 26], [x - 8, y + 2]);
  }
  return ['Franja', 'detalhe', say([...top, ...teeth], 1), '#a8381a', '#7d240c', 0];
})();
/** A barra desfiada de uma camada de pelos: mechas largas e desiguais, de lados retos e ponta quadrada (o Bruno reprovou as redondas), de um ponto ao outro. `deep`: até onde descem. */
const shag = ([x0, y0]: Pt, [x1, y1]: Pt, deep: number, widths: readonly number[], seed = 0): Pt[] => {
  const sum = widths.reduce((a, b) => a + b, 0);
  const long = Math.hypot(x1 - x0, y1 - y0);
  // Ao longo da beirada (0 a 1) e para fora dela (px).
  const at = (k: number, out: number): Pt => [x0 + (x1 - x0) * k - ((y1 - y0) / long) * out, y0 + (y1 - y0) * k + ((x1 - x0) / long) * out];
  let done = 0;
  return widths.flatMap((w, i): Pt[] => {
    const [a, b] = [done / sum, (done + w) / sum];
    done += w;
    const cut = Math.min((b - a) * 0.2, 7 / long);
    const h = deep * [1, 0.72, 0.9, 0.64, 0.96][(i + seed) % 5];
    return [at(a + 0.012, 0), at(a + cut, h * 0.86), at(b - cut, h), at(b - 0.012, 0)];
  }).reverse();
};
/** A roupa de pelos de camelo (João Batista e Elias): duas camadas no peito e três na saia, cada uma por cima da de baixo. */
const coat = (name: string, top: Pt[], edge: Pt[], light: string, dark: string): Plane => [name, 'roupa', `${say(top)} ${say(edge, 3)}`, light, dark, 62];
export const FUR_TOP: Plane[] = [
  coat('Pelos do peito', [[394, 252], [470, 236], [560, 240], [630, 252], [642, 292]], shag([404, 302], [638, 302], 34, [3, 4, 3.4, 4.4, 3]), '#fff0df', '#e8ad73'),
];
export const FUR_SKIRT: Plane[] = [
  coat('Pelos de baixo', [[420, 522], [618, 522], [636, 706]], shag([386, 694], [634, 700], 38, [4, 3, 4.6, 3.4, 4, 3], 2), '#fff0df', '#e3a468'),
  coat('Pelos de cima', [[441, 430], [601, 430], [617, 556]], shag([418, 552], [616, 556], 36, [3.4, 4.4, 3, 4, 3.6], 1), '#fff0df', '#e3a468'),
];
/** A barra de pelos, sem faixa costurada. */
export const FUR_HEM: Plane = coat('Barra de pelos', [[364, 770], [641, 770], [643, 806]], shag([364, 808], [642, 808], 34, [4, 3.2, 4.6, 3, 4.2, 3.4], 3), '#e3a468', '#cf8a4c');
/** A beirada desfiada da manga. */
export const FUR_CUFF: Plane = ['Pelos da manga', 'roupa', `332,326 436,362 ${say(shag([318, 350], [430, 388], 21, [3, 4, 3.4], 1), 3)}`, '#fee3c6', '#eeb47c', 100];
/** A gola lisa, de quem não tinha roupa bordada. */
export const PLAIN_TUNIC = '440,196 470,190 484,212 504,230 530,236 556,226 574,206 582,188 612,194 645,300 605,388 440,386:6 424,378 404,330 385,260 392,215 410,203';
/** A gola do homem sem o manto por cima: o lado de lá, que o manto esconde, acaba igual ao de cá. */
export const SQUARE_TUNIC = '440,196 450,216 498,222 506,262 556,262 562,222 583,222 594,192 616,191 645,300 605,388 440,386:6 424,378 404,330 385,260 392,215 410,203';
export const SQUARE_COLLAR: Plane[] = [
  ['Gola', 'couro', '440,196 463,191 471,212:3 513,212 522,253:2 539,253:2 546,212 578,212:3 586,191 606,196 594,229:4 563,229:2 558,266:5 553,272:4 509,271:5 504,264 498,231:2 458,231:4 454,226', '#ba3f09', '#9f3004', 56],
  ['Gola: fio claro', 'roupa', '462,192 470,190 477,204:3 517,204:3 530,244:2 534,244:2 540,207:5 546,204 572,204:3 579,190 587,191 579,212:3 546,212 539,253:2 522,253:2 513,212 471,212:3', '#fdd0a1', '#fdc68e', 326],
];
export const PLAIN_COLLAR: Plane = ['Gola', 'couro', '456,194:4 471,190:4 484,212 504,230 530,236 556,226 574,206 581,188:4 596,192:4 582,214 561,237 531,248 499,241 474,220', '#ba3f09', '#9f3004', 20];

// ---- as pernas de quem usa a túnica no joelho
// prettier-ignore
export const SHIN_E: Plane[] = [
  ['Pele', 'pele', '404,590 488,590 484,690:5 475,742:5 459,800 452,850 452,906 343,906 342,900 347,890:4 360,880 372,870 383,840 388,790 394,732:5 399,690:5', '#fd7e31', '#f56520', 354],
  ['Pele: sombra', 'pele', '452,590 488,590 484,690:5 475,742:5 459,800 452,850 452,906 428,906 431,822 446,742', '#e04f12', '#cf4209', 90],
  ['Sombra da túnica', 'pele', '400,640 488,640 485,690 440,690 399,676', '#b33807', '#aa3003', 274],
];
// prettier-ignore
export const SHIN_D: Plane[] = [
  ['Pele', 'pele', '540,590 628,590 636,690:5 646,742:5 645,800 649,850 668,866 683,872 700,882 720,883:5 730,895:6 731,906 573,906 576,870 574,800 563,742:5 551,690:5', '#f76720', '#e6591f', 236],
  ['Pele: sombra', 'pele', '598,590 628,590 636,690:5 646,742:5 645,800 649,850 630,842 618,800 618,742 606,690', '#d2460e', '#c23c08', 90],
  ['Sombra da túnica', 'pele', '545,640 632,640 636,682 592,694 550,694', '#a13007', '#972803', 257],
];

// ---- os mantos e as roupas de ofício
/** O manto aberto: as costas, e as duas bandas da frente com a borla azul nas pontas. */
export const OPEN_BACK: Plane[] = [['Manto: atrás', 'manto', '430,200 620,196 660,260:4 688,420 704,600 712,736:5 700,766:5 560,776 480,776 342,768:5 330,740:5 340,600 356,420 388,260:4', '#a80014', '#8a000c', 90]];
// prettier-ignore
export const OPEN_FRONT: Plane[] = [
  ['Manto', 'manto', '442,193:3 470,188:3 480,214 472,262 464,330 457,420 447,540 431,660 416,776:4 374,784:4 349,770:4 357,640 374,500 396,390 404,300 398,236 412,205:4', '#e80720', '#c90113', 60],
  ['Manto: luz', 'manto', '412,205:4 442,193:3 436,240 430,330 414,440 396,560 382,680 374,784:4 349,770:4 357,640 374,500 396,390 404,300 398,236', '#fd2a3c', '#f5142a', 75],
  ['Manto do outro lado', 'manto', '610,193:3 582,187:3 572,214 582,262 592,330 598,420 609,540 626,660 642,776:4 684,782:4 706,764:4 697,640 680,500 656,390 646,300 652,236 638,205:4', '#cf0419', '#b00115', 60],
  ['Manto do outro lado: dobra', 'manto', '638,205:4 652,236 646,300 656,390 680,500 697,640 706,764:4 684,782:4 668,660 646,520 628,400 620,300 624,240', '#a30012', '#8a000c', 60],
];
// prettier-ignore
export const TASSELS: Plane[] = [
  ['Borla', 'detalhe', '352,768:1 366,778:1 364,812:1 350,810:1', '#2f6f8f', '#225a77', 90],
  ['Borla do outro lado', 'detalhe', '690,778:1 704,764:1 708,806:1 694,810:1', '#225a77', '#194a63', 90],
];
/** O xale de oração, curto, com as listras na ponta. */
// prettier-ignore
export const SHAWL: Plane[] = [
  ['Xale', 'manto', '436,196:3 470,188:3 482,214 480,300 474,400 466,500:3 462,566:3 394,560:3 398,480 404,380 402,300 396,240 408,206:4', '#e80720', '#c90113', 60],
  ['Xale: luz', 'manto', '408,206:4 436,196:3 430,300 424,420 416,562:2 394,560:3 398,480 404,380 402,300 396,240', '#fd2a3c', '#f5142a', 75],
  ['Xale: listra', 'detalhe', '397,500 468,506 466,520 396,514', '#2f6f8f', '#225a77', 20],
  ['Xale: listra 2', 'detalhe', '396,526 465,532 464,542 395,536', '#2f6f8f', '#225a77', 20],
  ['Xale do outro lado', 'manto', '616,196:3 582,187:3 570,214 576,300 584,400 594,500:3 598,566:3 664,560:3 658,480 650,380 650,300 656,240 644,206:4', '#cf0419', '#b00115', 60],
  ['Xale do outro lado: listra', 'detalhe', '592,506 661,500 662,514 593,520', '#225a77', '#194a63', 20],
  ['Xale do outro lado: listra 2', 'detalhe', '595,532 663,526 664,536 597,542', '#225a77', '#194a63', 20],
];
/** O manto azul do sumo sacerdote, com romãs e sinos na barra, o colete e o peitoral das doze pedras. */
const HEM_BELLS: Plane[] = Array.from({ length: 9 }, (_, i): Plane => {
  const [l, r] = [on(LEFT, 742), on(RIGHT, 742)];
  const x = l + 14 + ((r - l - 28) * i) / 8;
  const y = 742 + 14 * Math.sin((i / 8) * Math.PI);
  return i % 2
    ? ['Sino', 'ouro', say([[x - 3, y], [x + 3, y], [x + 8, y + 17], [x - 8, y + 17]], 1), '#f6b62c', '#dc930f', 0]
    : ['Romã', 'gemas', say([[x - 4, y], [x + 4, y], [x + 9, y + 7], [x + 8, y + 16], [x, y + 21], [x - 8, y + 16], [x - 9, y + 7]], 2), '#c2203a', '#8f1230', 30];
});
// prettier-ignore
export const PRIEST_ROBE_SKIRT: Plane[] = [
  ['Manto azul', 'manto', `443,420 600,420 ${say([[on(RIGHT, 738), 738]])}:2 590,750 520,757 450,752 ${say([[on(LEFT, 738), 738]])}:2 400,620 425,500`, '#e80720', '#c90113', 30],
  ['Manto azul: luz', 'manto', `443,430 462,430 440,505 415,612 398,743 ${say([[on(LEFT, 738), 738]])}:2 400,620 425,500`, '#fd2a3c', '#f5142a', 75],
  ...HEM_BELLS,
];
const GEMS = ['#c2203a', '#e59a14', '#2f9a5a', '#2aa39a', '#2c5fb8', '#dfe6ea', '#c9571c', '#8a5bb0', '#7d3fa0', '#d8b62c', '#22242c', '#4fa36b'];
// prettier-ignore
export const EPHOD: Plane[] = [
  ['Colete', 'detalhe', '468,214 590,214 606,388 446,388', '#8c2f6b', '#6f2154', 30],
  ['Colete: ombro', 'detalhe', '446,196 474,189 488,216 466,220', '#a33d7e', '#8c2f6b', 30],
  ['Colete: outro ombro', 'detalhe', '610,195 580,188 568,216 592,220', '#7a2660', '#651c4e', 30],
  ['Colete: fio de ouro', 'ouro', '467,214 590,214 591,224 466,224', '#f6b62c', '#dc930f', 20],
  ['Peitoral', 'ouro', '480,246:2 574,246:2 578,346:2 476,346:2', '#f6b62c', '#dc930f', 40],
  ...GEMS.map((c, i): Plane => {
    const [x, y] = [489 + (i % 3) * 28.5, 254 + Math.floor(i / 3) * 22.5];
    return ['Pedra', 'gemas', say([[x, y], [x + 20, y], [x + 20, y + 15], [x, y + 15]], 3), c];
  }),
  ['Colete: saia', 'detalhe', '444,440 606,440 617,540:2 424,540:2', '#8c2f6b', '#6f2154', 30],
  ['Colete: barra de ouro', 'ouro', '425,530 616,530 617,542:2 423,542:2', '#f6b62c', '#dc930f', 20],
];
/** A cota de malha do soldado, com o cinturão e as tiras. */
// prettier-ignore
export const MAIL: Plane[] = [
  ['Cota de malha', 'metal', '432,202:4 462,193 486,214 528,226 566,212 588,192 620,200:4 645,300 610,392 618,470 626,530:2 600,540:2 574,530:2 548,540:2 522,530:2 496,540:2 470,530:2 444,540:2 417,528:2 432,450 434,388 404,330 388,260 396,216', '#a89880', '#867660', 40],
  ['Cota de malha: luz', 'metal', '432,202:4 462,193 462,290 458,390 440,535 417,528:2 432,450 434,388 404,330 388,260 396,216', '#cfc0a4', '#bbaa8c', 75],
  ['Cota de malha: sombra', 'metal', '588,192 620,200:4 645,300 610,392 618,470 626,530:2 600,540:2 586,470 582,388 600,300', '#75664f', '#655640', 60],
  ['Cinturão', 'couro', '433,386:2 609,386:2 613,416:2 432,416:2', '#a8441a', '#7f2a08', 20],
  ['Fivela', 'ouro', '500,380:2 532,380:2 532,422:2 500,422:2', '#f0c060', '#c08a28', 40],
  ['Tira 1', 'couro', '490,416 506,416 503,500:2 486,500:2', '#a8441a', '#7f2a08', 90],
  ['Tira 2', 'couro', '510,416 526,416 526,508:2 509,508:2', '#a8441a', '#7f2a08', 90],
  ['Tira 3', 'couro', '530,416 546,416 550,500:2 533,500:2', '#8f3510', '#6b2205', 90],
];

// ---- o que se leva na mão esquerda do desenho (vai com o antebraço)
// prettier-ignore
export const CARRY: Record<string, { under: Plane[]; over: Plane[] }> = {
  jarro: { under: [
    ['Alça', 'objeto', '326,546 364,546 392,604:3 394,646 380,646 376,612 354,568 336,568 314,612 310,646 296,646 298,604:3', '#a04a1c', '#843a12', 20],
    ['Jarro', 'objeto', '314,594:3 376,594:3 380,608:3 368,614 368,626 402,658:7 402,708:8 368,750:6 322,750:6 288,708:8 288,658:7 322,626 322,614 310,608:3', '#c8662e', '#b05420', 30],
    ['Jarro: luz', 'objeto', '314,594:3 334,594 334,626 308,662 308,708 334,750 322,750:6 288,708:8 288,658:7 322,626 322,614 310,608:3', '#e88a4c', '#dc7838', 75],
    ['Jarro: sombra', 'objeto', '368,626 402,658:7 402,708:8 368,750:6 346,750 380,704 380,660', '#8f3d14', '#7a300c', 60],
  ], over: [] },
  cesto: { under: [
    ['Alça', 'objeto', '322,546 368,546 400,600:3 408,650 394,650 386,606 356,566 334,566 304,606 296,650 282,650 290,600:3', '#9a5a20', '#7f4614', 20],
    ['Pães', 'roupa', '288,652 296,630:4 318,620:4 338,628:3 352,616:4 376,618:4 388,632:3 402,636:3 406,652', '#f0b878', '#d9975a', 60],
    ['Cesto', 'objeto', '274,644:3 416,644:3 410,690 398,736:4 380,746:4 310,746:4 292,736:4 280,690', '#c8862e', '#a96c1e', 30],
    ['Cesto: luz', 'objeto', '274,644:3 312,644 310,690 318,746 310,746:4 292,736:4 280,690', '#e4a850', '#d4953c', 75],
    ['Cesto: trama', 'objeto', '278,668 412,668 410,680 280,680', '#8f5a14', '#7a4a0c', 0],
    ['Cesto: trama 2', 'objeto', '284,702 406,702 402,714 288,714', '#8f5a14', '#7a4a0c', 0],
  ], over: [] },
  rede: { under: [
    ['Rede', 'objeto', '326,540 366,540 412,656:7 418,744:8 378,808:8 316,808:8 276,744:8 282,656:7', '#b98d5a', '#98703f', 30],
    ['Rede: luz', 'objeto', '326,540 342,540 306,664 306,746 332,808 316,808:8 276,744:8 282,656:7', '#d9b27e', '#c9a06a', 75],
    ['Corda', 'objeto', '338,560 346,560 400,790:1 392,794:1', '#6e4c24'],
    ['Corda 2', 'objeto', '352,560 360,560 412,690 408,700', '#6e4c24'],
    ['Corda 3', 'objeto', '354,560 346,556 292,780:1 300,786:1', '#6e4c24'],
    ['Corda 4', 'objeto', '284,654 344,672 412,652 414,662 344,682 283,664', '#6e4c24'],
    ['Corda 5', 'objeto', '277,722 344,742 418,720 418,730 344,752 277,732', '#6e4c24'],
  ], over: [] },
  rolo: { under: [
    ['Vara', 'madeira', '262,556:2 272,552 420,574 430,582:2 428,592:2 416,592 270,572 260,566:2', '#7a3610', '#5d260a', 0],
    ['Rolo', 'papiro', '280,538:3 414,558:3 418,576:3 412,602:3 278,582:3 273,560:3', '#f3dcae', '#d9b67c', 98],
    ['Rolo: luz', 'papiro', '280,538:3 414,558:3 416,566 276,546', '#fff1d0'],
  ], over: [] },
  escudo: { under: [], over: [
    ['Escudo', 'objeto', '296,394:9 364,394:9 422,464:10 430,540:3 422,616:10 364,686:9 296,686:9 238,616:10 230,540:3 238,464:10', '#b03a22', '#8f2812', 40],
    ['Escudo: luz', 'objeto', '296,394:9 322,394 272,466 262,540 272,614 306,686 296,686:9 238,616:10 230,540:3 238,464:10', '#d4573a', '#c4492e', 75],
    ['Escudo: aro', 'metal', '322,394 338,394 338,686 322,686', '#dcc79f', '#a58b62', 0],
    ['Escudo: aro atravessado', 'metal', '230,532 430,532 430,548 230,548', '#dcc79f', '#a58b62', 0],
    ['Escudo: bossa', 'metal', '330,504:4 356,514:4 366,540:4 356,566:4 330,576:4 304,566:4 294,540:4 304,514:4', '#e2cfa9', '#9c835c', 45],
  ] },
};
/** O cajado e a lança ficam na outra mão, parados. */
// prettier-ignore
export const STAFF: Plane[] = [
  ['Cajado', 'madeira', '778,212:5 785,197:5 796,191:4 808,195:5 818,207:5 816,224:5 804,222 802,212 794,212 792,230 800,912:3 784,912:3 780,560', '#9a4a1c', '#7a3610', 0],
  ['Cajado: sombra', 'madeira', '794,300 792,230 800,912 792,912', '#5d260a'],
];
// prettier-ignore
export const SPEAR: Plane[] = [
  ['Lança', 'madeira', '785,70 795,70 799,912:2 785,912:2', '#9a4a1c', '#7a3610', 0],
  ['Ponta da lança', 'metal', '790,-14:1 803,26:2 801,50:2 796,76 784,76 779,50:2 777,26:2', '#e2cfa9', '#8f7752', 20],
];
