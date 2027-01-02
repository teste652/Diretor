// Animais, casas e objetos do recorte de papel, desenhados com as mesmas regras das ovelhas e da árvore do desenho original:
// poucas linhas longas com canto de quadrado arredondado, três tons por cor (luz em cima e à esquerda, sombra embaixo e à
// direita) e a sombra macia da beirada. As coordenadas são as do desenho original (1671 × 941), como em figureArt.ts.

import type { FigureArt, FigurePart, Plane } from './figureArt';
import { roundTips } from './figureCorners';

// ---- vaca e boi (virados para a esquerda, como a ovelha2)

type Coat = { base: string; light: string; shade: string; dark: string; legs: string };
const leg = (key: string, name: string, x: number, c: Coat, back: boolean): FigurePart => ({
  key, name, at: [x, 285], tip: [x, 400], planes: [
    ['Perna', 'pelo', `${x - 24},258 ${x + 24},258 ${x + 19},330 ${x + 19},404:3 ${x - 19},404:3 ${x - 19},330`, back ? c.dark : c.legs, back ? c.dark : c.dark, 70],
    ['Casco', 'casco', `${x - 20},392:2 ${x + 20},392:2 ${x + 22},420:4 ${x - 23},420:4`, '#4a1d0a', '#361305', 60],
  ],
});
const cattle = (id: string, c: Coat, spots: Plane[], horns: Plane[], udder: Plane[]): FigureArt => ({
  id, ground: [330, 418, 470, 34], parts: [
    leg('perna1', 'Perna da frente 1', 222, c, true),
    leg('perna2', 'Perna de trás 1', 420, c, true),
    leg('perna3', 'Perna da frente 2', 182, c, false),
    leg('perna4', 'Perna de trás 2', 474, c, false),
    { key: 'rabo', name: 'Rabo', at: [508, 150], tip: [530, 300], planes: [
      ['Rabo', 'pelo', '498,136:4 516,142:6 530,176:6 534,262:3 520,262:3 514,188:6 498,166', c.shade, c.dark, 80],
      ['Ponta do rabo', 'mancha', '517,254:3 537,254:3 546,290:7 538,316:7 522,316:7 512,290:7', '#6b2a10', '#4d1b08', 60],
    ] },
    { key: 'corpo', name: 'Corpo', at: [330, 290], tip: [490, 130], planes: [
      ...udder,
      ['Pelo', 'pelo', '170,112:10 420,104:6 484,120:14 512,160:12 516,232:14 498,284:14 466,304:10 424,300:6 392,284:6 262,290:6 232,306:10 186,302:14 158,268:14 150,180:12', c.base],
      ...spots,
      ['Pelo: luz', 'pelo', '176,111 420,104:6 484,120:14 494,134 440,127 206,134', c.light],
      ['Pelo: sombra', 'pelo', '158,262 190,274:4 262,266 306,238 430,234 512,172 516,232:14 498,284:14 466,304:10 424,300:6 392,284:6 262,290:6 232,306:10 186,302:14 160,274', `${c.shade}`, c.dark, 75],
    ] },
    { key: 'pescoco', name: 'Pescoço', in: 'corpo', at: [196, 190], tip: [96, 110], planes: [
      ['Pelo do pescoço', 'pelo', '92,86:6 142,76:8 196,104:8 250,112:16 262,206:20 226,268:18 176,272:14 148,232:10 128,176 92,142', c.base],
      ['Pelo do pescoço: luz', 'pelo', '92,86:6 142,76:8 196,104:8 236,110 190,120:6 140,98 96,100', c.light],
      ['Pelo do pescoço: sombra', 'pelo', '128,172 166,222:6 214,264:6 226,268:10 176,272:14 148,232:10', c.shade, c.dark, 75],
    ] },
    { key: 'cabeca', name: 'Cabeça', in: 'pescoco', at: [126, 112], tip: [34, 186], planes: [
      ...horns,
      ['Cabeça', 'pelo', '70,84:7 92,70:6 134,74:7 150,96:7 146,130:9 120,158:6 78,196:6 40,186 44,148:4', c.base, c.shade, 40],
      ['Cabeça: luz', 'pelo', '70,84:7 92,70:6 112,72 86,122 60,160 42,160 44,148:4', c.light],
      ['Focinho', 'focinho', '44,142:5 72,152:4 96,180:5 84,202:9 52,212:10 28,202:9 22,176:9', '#f0a07a', '#d97a52', 50],
      ['Focinho: luz', 'focinho', '44,142:5 60,148 40,182 24,186 22,176:9', '#fcc09c'],
      ['Focinho: sombra', 'focinho', '26,194 62,196 92,172 96,180:5 84,202:9 52,212:10 28,202:9', '#c0603a', '#a94e2b', 70],
    ] },
    { key: 'orelha', name: 'Orelha', in: 'pescoco', at: [140, 98], tip: [196, 124], planes: [
      ['Orelha', 'pelo', '134,88:4 152,84:5 190,100:7 204,122:7 192,136:7 162,130:7 140,112', c.shade, c.dark, 40],
    ] },
  ],
});
const COW: Coat = { base: '#fbe3c8', light: '#fff1e0', shade: '#e9b98c', dark: '#cf9566', legs: '#f0cba4' };
const OX: Coat = { base: '#b5521f', light: '#d9702f', shade: '#8a3710', dark: '#652305', legs: '#9a4216' };
const ANIMALS: FigureArt[] = [
  cattle('vaca', COW, [
    ['Mancha', 'mancha', '286,108 388,105 410,150:5 372,204:7 318,196:7 280,152:5', '#a5461c', '#8a3612', 60],
    ['Mancha de trás', 'mancha', '452,112 484,120:14 512,160:12 516,226 478,222:7 446,168:6', '#a5461c', '#8a3612', 60],
  ], [
    ['Chifre de longe', 'chifre', '90,76 104,72 104,48:4 94,34:3 86,38:3 90,54', '#d8b98e', '#b9956a', 90],
    ['Chifre', 'chifre', '112,76 130,76 134,48:4 126,30:3 117,34:3 118,54', '#f6e3c2', '#d8b98e', 90],
  ], [['Úbere', 'focinho', '384,276 448,276 450,312:10 434,328:7 404,328:7 384,312:10', '#f0a07a', '#d97a52', 70]]),
  cattle('boi', OX, [], [
    ['Chifre de longe', 'chifre', '86,80 104,74 98,50 78,34:4 58,34:3 56,42:3 74,54:5', '#d8b98e', '#b9956a', 90],
    ['Chifre', 'chifre', '110,78 134,78 146,52:6 138,20:4 126,8:3 118,13:3 126,38:5 118,58', '#f6e3c2', '#d8b98e', 90],
  ], []),
];

// ---- a pomba, voando para a direita

/** Um desenho da asa: os pontos são [para a frente, para a ponta] a partir da junta, com ela aberta para cima. */
type Feather = [name: string, pts: string, color: string, color2?: string, angle?: number];
/** A asa aberta para cima (`up` = -1) ou para baixo (1): a mesma, no espelho. */
const wing = (list: Feather[], [x, y]: [number, number], up: 1 | -1): Plane[] =>
  list.map(([name, pts, c, c2, a]): Plane => [name, 'pena', pts.replace(/(-?[\d.]+),(-?[\d.]+)/g, (_, f, l) => `${x + Number(f)},${y + up * Number(l)}`), c, ...(c2 ? ([c2, a] as [string, number | undefined]) : ([] as [])) ] as Plane);
/** O braço da asa (curto) e a ponta, com as penas largas de canto redondo. */
const ARM = '26,-6:7 29,24:7 21,56:7 -30,46:7 -54,24:7 -47,-4:8';
const HAND = '19,-10:6 20,26:9 10,70:10 -10,110:8 -27,107:6 -30,90:3 -44,88:6 -47,64:3 -58,61:6 -59,34:3 -66,27:6 -50,-10:7';
const feathers = (base: string, light: string, shade: string, dark: string): { arm: Feather[]; hand: Feather[] } => ({
  arm: [['Asa', ARM, base], ['Asa: luz', '26,-6:7 29,24:7 21,56:7 4,52 12,22 8,-6', light], ['Asa: sombra', '-30,46:7 -54,24:7 -47,-4:8 -30,-4 -34,20 -14,49', shade]],
  hand: [
    ['Ponta da asa', HAND, base, shade, 205],
    ['Ponta da asa: luz', '19,-10:6 20,26:9 10,70:10 -10,110:8 -15,100 -2,64 4,26 2,-10', light],
    ['Ponta da asa: sombra', '-30,90:3 -44,88:6 -47,64:3 -58,61:6 -59,34:3 -66,27:6 -50,-10:7 -36,-10 -44,20 -32,50 -20,84', dark],
  ],
});
const NEAR = feathers('#f8ecda', '#fffdf7', '#e6d0b0', '#dcc19b');
const FAR = feathers('#decaae', '#eddcc2', '#c9ae8a', '#bb9d76');
/** As penas de uma asa: a ponta atrás, o braço por cima dela; a asa de baixo nasce fechada e abre quando a de cima fecha. */
const wingParts = (key: string, label: string, at: [number, number], f: ReturnType<typeof feathers>): FigurePart[] => {
  const wrist: [number, number] = [at[0], at[1] - 44];
  return [
    { key: `asa${key}`, name: `Asa${label}`, in: 'corpo', at, tip: wrist, planes: [] },
    { key: `ponta${key}`, name: `Ponta da asa${label}`, in: `asa${key}`, at: wrist, tip: [wrist[0] - 10, wrist[1] - 110], planes: wing(f.hand, wrist, -1) },
    { key: `ponta${key}Baixo`, name: '', in: `ponta${key}`, shut: true, planes: wing(f.hand, wrist, 1) },
    { key: `asa${key}Cima`, name: '', in: `asa${key}`, planes: wing(f.arm, at, -1) },
    { key: `asa${key}Baixo`, name: '', in: `asa${key}`, shut: true, planes: wing(f.arm, at, 1) },
  ];
};
const DOVE: FigureArt = { id: 'pomba', foot: [110, 190], parts: [
  { key: 'corpo', name: 'Corpo', at: [110, 190], tip: [176, 180], planes: [] },
  ...wingParts('Longe', ' de longe', [146, 172], FAR),
  { key: 'rabo', name: 'Rabo', in: 'corpo', at: [66, 190], tip: [0, 192], planes: [
    ['Rabo', 'pena', '86,174:5 42,169:5 16,160:6 5,167:5 7,182:3 -5,188:5 -1,202:3 -3,213:5 8,221:6 40,214:5 84,206:5', '#f3e4cd', '#e2cba9', 90],
    ['Rabo: luz', 'pena', '86,174:5 42,169:5 16,160:6 5,167:5 7,182:3 40,184 84,186', '#fffaf0'],
    ['Rabo: sombra', 'pena', '-1,202:3 -3,213:5 8,221:6 40,214:5 84,206:5 84,198 40,200', '#d6bb94'],
  ] },
  { key: 'tronco', name: '', in: 'corpo', planes: [
    ['Corpo', 'pena', '56,180:8 96,164:10 142,156:8 172,140:6 198,154:6 204,182:14 186,212:14 142,228:16 92,218:14 56,202:8', '#fbf2e4', '#f2e2c9', 80],
    ['Corpo: luz', 'pena', '56,180:8 96,164:10 142,156:8 172,140:6 186,152 148,170:6 100,178 62,190', '#fffdf7'],
    ['Corpo: sombra', 'pena', '56,194 96,206:6 144,210:6 182,194:6 203,172 204,182:14 186,212:14 142,228:16 92,218:14 56,202:8', '#e2cdae', '#d5ba92', 80],
  ] },
  { key: 'cabeca', name: 'Cabeça', in: 'corpo', at: [178, 160], tip: [214, 142], planes: [
    ['Bico', 'bico', '208,137:3 221,139:3 232,147:4 228,152:3 208,153:3', '#f08a34', '#d9691c', 80],
    ['Cabeça', 'pena', '158,160:6 163,134:8 176,119:9 198,117:9 213,130:8 214,148:8 204,166:8 180,176:8', '#fbf2e4', '#f0dfc4', 70],
    ['Cabeça: luz', 'pena', '163,134:8 176,119:9 198,117:9 206,123 182,128:5 170,146 160,152', '#fffaf1'],
    ['Olho', 'olhos', '196.5,133:1 201,133:1 204,136:1 204,140.4:1 201,143.4:1 196.5,143.4:1 193.5,140.4:1 193.5,136:1', '#1c1513', '#0c0808', 60],
  ] },
  ...wingParts('Perto', '', [128, 184], NEAR),
] };

/** A pomba feita de luz (o Espírito Santo): a mesma, quase branca, com a sombra bem de leve. */
const pale = (hex: string, much: number): string => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - much) + [255, 253, 244][(i - 1) / 2] * much).toString(16).padStart(2, '0')).join('')}`;
const LIGHT_DOVE: FigureArt = { ...DOVE, id: 'pombaLuz', parts: DOVE.parts.map((q) => ({ ...q, planes: q.planes.map(([n, t, pts, c, c2, a]): Plane => { const m = t === 'olhos' ? 0.2 : t === 'bico' ? 0.25 : 0.55; return [n, t, pts, pale(c, m), c2 && pale(c2, m), a]; }) })) };

// ---- a casa por fora

const HOUSES: FigureArt[] = [
  { id: 'casa', ground: [335, 506, 720, 44], parts: [
    { key: 'tudo', name: '', planes: [
      ['Parede do lado', 'parede', '440,112 640,140:3 640,504:3 440,508', '#c9814a', '#b06a36', 80],
      ['Parede', 'parede', '20,112 442,112 442,508 20,508:3', '#f2c791', '#e6ad72', 50],
      ['Parede: luz', 'parede', '20,112 250,112 90,508 20,508:3', '#fad8ab'],
      ['Parede: sombra do telhado', 'parede', '20,112 442,112 640,140 640,172 442,146 20,146', '#c47c44'],
      ['Tijolo', 'parede', '320,196:3 372,196:3 372,218:3 320,218:3', '#dd9f63'],
      ['Tijolo', 'parede', '346,222:3 398,222:3 398,244:3 346,244:3', '#dd9f63'],
      ['Tijolo', 'parede', '36,410:3 86,410:3 86,432:3 36,432:3', '#eab97f'],
      ['Tijolo', 'parede', '56,436:3 106,436:3 106,458:3 56,458:3', '#eab97f'],
      ['Telhado: lado', 'parede', '444,64 660,94:4 660,142:4 444,114', '#b9713a', '#a0602d', 80],
      ['Telhado', 'parede', '0,64:5 446,64:3 446,114:3 0,114:5', '#eeb878', '#dd9f5f', 60],
      ['Telhado: luz', 'parede', '0,64:5 30,46:4 470,46 660,78 660,96 446,66 0,70', '#fde0b4'],
      ...[40, 130, 220, 310, 400].map((x): Plane => ['Viga', 'madeira', `${x - 13},104:4 ${x + 13},104:4 ${x + 13},132:4 ${x - 13},132:4`, '#8d3f14', '#6b2a0a', 60]),
      ['Porta: vão', 'madeira', '150,508 150,262:10 178,232:8 252,232:8 280,262:10 280,508', '#5b2408', '#3f1603', 80],
      ['Porta: luz do vão', 'parede', '280,508 280,262:10 252,232:8 264,232:8 296,258:10 296,508', '#fbdcb0'],
      ['Porta', 'madeira', '150,508 150,264:9 178,236:7 206,240 206,508', '#b65a22', '#8d3f14', 50],
      ['Porta: tábua', 'madeira', '176,508 176,240 182,238 182,508', '#8d3f14'],
      ['Janela: vão', 'madeira', '334,284:5 404,284:5 404,366:3 334,366:3', '#5b2408', '#3f1603', 70],
      ['Janela: luz do vão', 'parede', '404,284:5 416,290 416,366 404,366', '#fbdcb0'],
      ['Janela: peitoril', 'madeira', '324,364:3 426,364:3 426,382:3 324,382:3', '#c96a2b', '#a04a18', 80],
      ['Janela do lado', 'madeira', '520,262:5 570,269:5 570,346:3 520,342:3', '#4a1d06'],
      ['Degrau', 'pedra', '128,496:4 318,496:4 334,516:4 112,516:4', '#c9b29d', '#9d8a79', 80],
    ] },
  ] },
];

// ---- a casa por dentro: o fundo, do tamanho do quadro

const slab = (pts: string, c: string): Plane => ['Laje', 'chao', pts, c];
const ROOM: FigureArt = { id: 'sala', parts: [{ key: 'fundo', name: '', planes: [
  ['Parede', 'parede', '0,-20:0 1671,-20:0 1671,660:0 0,660:0', '#f3c892', '#e3a86c', 30],
  ['Parede: luz', 'parede', '0,-20:0 760,-20:0 470,660:0 0,660:0', '#f8d5a5', '#f3c892', 20],
  ['Parede: sombra', 'parede', '1420,-20:0 1671,-20:0 1671,660:0 1300,660:0', '#d4935a', '#c27f47', 40],
  ...['610,300 690,300 690,334 610,334', '652,340 732,340 732,374 652,374', '60,520 140,520 140,554 60,554', '102,560 182,560 182,594 102,594', '1400,470 1480,470 1480,504 1400,504', '1358,510 1438,510 1438,544 1358,544', '820,520 900,520 900,554 820,554']
    .map((t): Plane => ['Tijolo', 'parede', t.replace(/(\d+,\d+)/g, '$1:5'), '#e2a76d', '#dc9f64', 40]),
  // a janela
  ['Janela: sombra na parede', 'parede', '966,112 1318,112 1330,452 978,452', '#a4622f', undefined, undefined, 14],
  ['Janela: moldura', 'madeira', '960,100:5 1310,100:5 1310,430:5 960,430:5', '#b65a22', '#8d3f14', 50],
  ['Janela: vão', 'parede', '986,126:3 1284,126:3 1284,410:3 986,410:3', '#c98550', '#a9683a', 20],
  ['Janela: luz do vão', 'parede', '1256,150 1284,126:3 1284,410:3 1256,392', '#ffe6c0'],
  ['Céu', 'ceu', '1008,148 1258,148 1258,394 1008,394', '#bde4f7', '#cdebf9', 90],
  ['Morro de trás', 'campo', '1008,318 1080,296 1160,304 1258,284 1258,394 1008,394', '#8fdc46', '#6fd037', 80],
  ['Morro', 'campo', '1008,350 1100,334 1190,342 1258,326 1258,394 1008,394', '#55c42c', '#3fb21f', 80],
  ['Janela: travessa', 'madeira', '1124,148 1142,148 1142,394 1124,394', '#a54e1b', '#8d3f14', 0],
  ['Janela: travessa', 'madeira', '1008,256 1258,256 1258,272 1008,272', '#b65a22', '#8d3f14', 90],
  ['Janela: peitoril', 'madeira', '938,412:5 1332,412:5 1332,446:5 938,446:5', '#c96a2b', '#a04a18', 80],
  ['Janela: peitoril, luz', 'madeira', '938,412:5 1332,412:5 1326,422 944,422', '#e88a45'],
  // o nicho com as vasilhas
  ['Nicho', 'parede', '84,420:3 84,240:12 124,200:12 276,200:12 316,240:12 316,420:3', '#b06a36', '#9a5727', 50],
  ['Nicho: luz', 'parede', '84,420:3 84,240:12 124,200:12 150,200 112,246 112,420', '#8a4a1e'],
  ['Vaso', 'barro', '132,416:4 120,376:9 134,338:8 152,324 150,306:3 194,306:3 192,324 210,338:8 224,376:9 212,416:4', '#d0602a', '#a8430f', 30],
  ['Vaso: luz', 'barro', '132,416:4 120,376:9 134,338:8 152,324 150,306:3 164,306 160,330 146,352 142,380 150,416', '#ee8448'],
  ['Tigela', 'barro', '228,378:3 304,378:3 294,406:8 282,416:3 250,416:3 238,406:8', '#f0c08c', '#d0945c', 50],
  ['Prateleira', 'madeira', '66,414:4 334,414:4 334,440:4 66,440:4', '#c96a2b', '#a04a18', 80],
  // o teto
  ['Sombra do teto', 'parede', '-40,20 1711,20 1711,72 -40,72', '#a4622f', undefined, undefined, 16],
  ['Teto', 'madeira', '0,-20:0 1671,-20:0 1671,46:0 0,46:0', '#9a4216', '#7a2f0c', 90],
  ['Teto: luz', 'madeira', '0,38:0 1671,38:0 1671,52:0 0,52:0', '#c0622a'],
  ...[150, 480, 810, 1140, 1470].flatMap((x): Plane[] => [
    ['Viga', 'madeira', `${x - 30},-20 ${x + 30},-20 ${x + 30},78:6 ${x - 30},78:6`, '#a54e1b', '#7a2f0c', 40],
    ['Viga: luz', 'madeira', `${x - 30},-20 ${x - 14},-20 ${x - 14},78 ${x - 30},78:6`, '#cf7234'],
  ]),
  // o chão
  ['Chão', 'chao', '0,640:0 1671,640:0 1671,960:0 0,960:0', '#d08a50', '#b96d36', 80],
  slab('0,690 250,690 170,790 0,790', '#d99659'), slab('274,690 610,690 570,790 196,790', '#c97f45'), slab('1010,690 1360,690 1430,790 1050,790', '#d99659'),
  slab('0,812 150,812 40,941 0,941', '#c27840'), slab('590,812 1036,812 1064,941 548,941', '#cf894e'), slab('1446,812 1671,812 1671,941 1540,941', '#b76c35'),
  ['Luz da janela no chão', 'chao', '700,690 980,690 860,860 520,860', '#eeb273', '#e0a063', 110],
  ['Sombra da parede no chão', 'chao', '-40,630 1711,630 1711,662 -40,662', '#8a4718', undefined, undefined, 8],
  ['Rodapé', 'parede', '0,612:0 1671,612:0 1671,646:0 0,646:0', '#c27f47', '#ad6c38', 0],
  ['Rodapé: luz', 'parede', '0,606:0 1671,606:0 1671,618:0 0,618:0', '#f0c08c', '#d99a5e', 0],
] }] };

// ---- os objetos

const THINGS: FigureArt[] = [
  { id: 'mesa', ground: [350, 366, 760, 46], parts: [{ key: 'tudo', name: '', planes: [
    ['Pé de trás', 'madeira', '110,70 150,70 146,340:3 114,340:3', '#6b2a0a'],
    ['Pé de trás', 'madeira', '550,70 590,70 586,340:3 554,340:3', '#5b2408'],
    ['Trave', 'madeira', '74,214 626,214 626,240 74,240', '#7a2f0c', '#652305', 90],
    ['Pé', 'madeira', '40,84 98,84 90,366:4 48,366:4', '#b65a22', '#8d3f14', 30],
    ['Pé: luz', 'madeira', '40,84 60,84 62,366 48,366:4', '#dd7e3c'],
    ['Pé', 'madeira', '602,84 660,84 652,366:4 610,366:4', '#a54e1b', '#7a2f0c', 30],
    ['Pé: luz', 'madeira', '602,84 618,84 622,366 610,366:4', '#cf7234'],
    ['Sombra do tampo', 'madeira', '40,88 98,88 97,124 41,112', '#652305'],
    ['Sombra do tampo', 'madeira', '602,88 660,88 659,124 603,112', '#5b2408'],
    ['Tampo: borda', 'madeira', '0,54:4 700,54:4 700,96:6 0,96:6', '#b9571f', '#8d3f14', 20],
    ['Tampo', 'madeira', '64,0:5 636,0:5 700,58:4 0,58:4', '#e88f4c', '#d0722f', 30],
    ['Tampo: luz', 'madeira', '64,0:5 330,0 230,58 0,58:4', '#f5a763'],
    ['Tampo: tábua', 'madeira', '40,26 662,26 667,31 34,31', '#c4682b'],
  ] }] },
  { id: 'banco', ground: [130, 190, 280, 26], parts: [{ key: 'tudo', name: '', planes: [
    ['Pé', 'madeira', '40,40 76,40 62,190:4 28,190:4', '#a54e1b', '#7a2f0c', 40],
    ['Pé', 'madeira', '184,40 220,40 232,190:4 198,190:4', '#8d3f14', '#652305', 40],
    ['Assento: borda', 'madeira', '0,26:5 260,26:5 260,58:6 0,58:6', '#b9571f', '#8d3f14', 20],
    ['Assento', 'madeira', '26,0:5 234,0:5 260,30:4 0,30:4', '#e88f4c', '#d0722f', 30],
    ['Assento: luz', 'madeira', '26,0:5 130,0 90,30 0,30:4', '#f5a763'],
  ] }] },
  { id: 'vaso', ground: [80, 196, 130, 16], parts: [{ key: 'tudo', name: '', planes: [
    ['Alça', 'barro', '44,46:5 22,54:8 16,82:7 30,104 40,98 30,80:5 34,66:5 50,60', '#b34c17', '#8f3506', 60],
    ['Alça', 'barro', '116,46:5 138,54:8 144,82:7 130,104 120,98 130,80:5 126,66:5 110,60', '#9a3b0a', '#7a2a04', 60],
    ['Vaso', 'barro', '52,196:4 20,138:14 32,92:12 58,70 54,26:3 106,26:3 102,70 128,92:12 140,138:14 108,196:4', '#d8652c', '#b0470f', 25],
    ['Vaso: luz', 'barro', '52,196:4 20,138:14 32,92:12 58,70 54,26 70,26 72,76 50,104 46,140 72,196', '#f28a4c'],
    ['Vaso: sombra', 'barro', '108,196:4 140,138:14 128,92:12 112,80 116,130 88,196', '#9a3b0a'],
    ['Vaso: faixa', 'detalhe', '27,112 133,112 137,126 23,126', '#fbe0b8', '#dcae78', 10],
    ['Vaso: boca', 'barro', '44,14:5 116,14:5 116,32:5 44,32:5', '#f09355', '#c55a20', 20],
  ] }] },
  { id: 'paes', ground: [110, 84, 220, 14], parts: [{ key: 'tudo', name: '', planes: [
    ['Pão de trás', 'pao', '66,58 62,32:9 82,14:9 130,12:9 154,30:9 152,58', '#d98a3c', '#b9671f', 50],
    ['Pão de trás: luz', 'pao', '62,32:9 82,14:9 130,12:9 140,20 92,26 68,46', '#f5b868'],
    ['Pão', 'pao', '20,72 18,48:10 38,32:10 86,32:10 108,50:10 104,72', '#e39a49', '#c0702a', 50],
    ['Pão: luz', 'pao', '18,48:10 38,32:10 86,32:10 94,38 48,44 24,62', '#fbc77c'],
    ['Pão', 'pao', '112,72 108,50:10 128,34:10 176,34:10 200,50:10 198,72', '#da8c3d', '#b4631f', 50],
    ['Pão: luz', 'pao', '108,50:10 128,34:10 176,34:10 184,40 138,46 114,64', '#f5b868'],
    ['Prato', 'madeira', '0,64:5 220,64:5 196,86:6 24,86:6', '#b65a22', '#8d3f14', 30],
    ['Prato: luz', 'madeira', '0,64:5 220,64:5 214,71 6,71', '#e08543'],
  ] }] },
  { id: 'lamparina', ground: [66, 70, 120, 12], parts: [
    { key: 'chama', name: 'Chama', at: [116, 34], tip: [116, 4], planes: [
      ['Chama', 'chama', '116,-8:3 128,14:6 124,32:5 110,32:5 105,14:6', '#ffb52e', '#f57a12', 90],
      ['Chama: meio', 'chama', '116,8:2 121,22:3 118,31:3 113,31:3 111,22:3', '#fff0a8'],
    ] },
    { key: 'tudo', name: '', planes: [
      ['Alça', 'barro', '18,34:6 0,30:6 -6,44:6 4,58:6 20,54 16,47 6,48 6,40 18,43', '#a8430f'],
      ['Lamparina', 'barro', '12,32:8 40,24:5 84,26:5 122,32:3 124,40:3 102,52:5 92,70:4 36,70:4 14,52:8', '#d8652c', '#a8430f', 50],
      ['Lamparina: luz', 'barro', '12,32:8 40,24:5 84,26:5 122,32 86,36 40,38 18,46', '#f59257'],
    ] },
  ] },
];

/** O que entra com addFigure além das pessoas e do campo de fábrica. */
export const PLACE_ART: FigureArt[] = [...ANIMALS, DOVE, LIGHT_DOVE, ...HOUSES, ...THINGS].map((a) => ({ ...a, parts: a.parts.map((q) => ({ ...q, planes: q.planes.map((p): Plane => (p[0].includes(':') ? p : [p[0], p[1], roundTips(p[2]), ...(p.slice(3) as [string])])) })) }));
/** Os fundos do tamanho do quadro, além do campo. */
export const BACKDROPS: FigureArt[] = [ROOM];
