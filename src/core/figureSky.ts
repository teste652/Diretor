// O céu que se abre e o céu que fala (recorte de papel): as nuvens são as mesmas do campo, em tamanhos e lados diferentes, cada
// banco numa junta, para se partirem ou se juntarem; a luz de dentro de cada uma é uma peça macia que clareia. As coordenadas
// são as do quadro do desenho (1671 × 941). Os movimentos estão em figureSkyMoves.ts.

import { FIGURE_ART, type FigureArt, type FigurePart, type Plane } from './figureArt';

const SEED = FIGURE_ART.find((a) => a.id === 'nuvem')!.parts[0].planes;
const f1 = (v: number) => Math.round(v * 10) / 10 || 0;
/** A nuvem do campo com o meio em (x, y), `k` vezes maior; `flip`: virada. `tone`: as cores de cima, da sombra e de baixo. */
type Tone = [top: string, shade: string, low: string];
const cloud = (x: number, y: number, k: number, flip = false, tone: Tone = DAY, seed: Plane[] = SEED): Plane[] =>
  seed.map(([name, tint, pts]): Plane => [name, tint, pts.replace(/(-?[\d.]+),(-?[\d.]+)(?::([\d.]+))?/g, (_, a, b, r) => `${f1(x + (Number(a) - 162) * k * (flip ? -1 : 1))},${f1(y + (Number(b) - 142) * k)}:${f1(Number(r ?? 2) * k)}`), name.includes('embaixo') ? tone[2] : name.includes('sombra') ? tone[1] : tone[0]]);
const DAY: Tone = ['#fdeee2', '#dbdfe4', '#84baca'];
const FAR: Tone = ['#eef1f3', '#cdd9e2', '#9cc8d8'];
const bank = (key: string, name: string, at: [number, number], planes: Plane[], more: Partial<FigurePart> = {}): FigurePart => ({ key, name, at, tip: [at[0] + 150, at[1]], planes, ...more });
/** Uma mancha de luz macia, de lados visíveis, sem beirada. */
const glow = (name: string, x: number, y: number, w: number, h: number, color: string, soft: number): Plane => [name, 'luz', Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * Math.PI * 2; return `${f1(x + (Math.cos(a) * w) / 2)},${f1(y + (Math.sin(a) * h) / 2)}:20`; }).join(' '), color, undefined, undefined, soft];

// ---- o céu se abre: a fresta fica em (MID, 90) e a luz desce dela

const MID = 835;
/** Um raio de luz, da fresta para baixo: nasce estreito, abre e some antes do chão. */
const ray = (i: number, top: number, low: number, wide: number, power: string): FigurePart => ({ key: `raio${i}`, name: 'Raio de luz', at: [MID + top, 20], tip: [MID + low, 700], planes: [
  ['Raio', 'luz', `${MID + top - 26},-10:0 ${MID + top + 26},-10:0 ${MID + low + wide},860:0 ${MID + low - wide},860:0`, `#fff6cf${power}`, '#fff6cf00', 90, 5],
] });
const OPENING: FigureArt = { id: 'ceuAberto', foot: [MID, 470], parts: [
  bank('clarao', 'Clarão', [MID, 90], [glow('Clarão', MID, 110, 1300, 760, '#fff0b4d0', 70), glow('Clarão: meio', MID, 70, 820, 460, '#fffbe6', 50)]),
  ray(1, -170, -430, 86, '8c'), ray(2, -70, -170, 78, 'b8'), ray(3, 10, 20, 104, 'd0'), ray(4, 90, 215, 74, 'b0'), ray(5, 180, 460, 88, '88'),
  bank('nuvemE2', 'Nuvens de trás, esquerda', [300, 170], [...cloud(500, 96, 1.9, true, FAR), ...cloud(180, 214, 2.4, false, FAR), ...cloud(-180, 110, 2.5, true, FAR), ...cloud(-560, 190, 2.5, false, FAR)]),
  bank('nuvemD2', 'Nuvens de trás, direita', [1370, 170], [...cloud(1170, 108, 1.9, false, FAR), ...cloud(1490, 210, 2.4, true, FAR), ...cloud(1850, 116, 2.5, false, FAR), ...cloud(2230, 190, 2.5, true, FAR)]),
  bank('nuvemE1', 'Nuvens da esquerda', [200, 60], [...cloud(330, 14, 2.5), ...cloud(-60, 96, 3.1, true), ...cloud(-540, 40, 3.1)]),
  bank('nuvemD1', 'Nuvens da direita', [1470, 60], [...cloud(1340, 20, 2.5, true), ...cloud(1730, 102, 3.1), ...cloud(2210, 40, 3.1, true)]),
] };

// ---- a voz do céu: as nuvens enchem o quadro inteiro, umas na frente das outras, e algumas têm a sua luz de dentro

/** A nuvem cheia: cinco gomos de topo reto, para um céu só de nuvens não parecer de pedras. */
// prettier-ignore
const PUFFY: Plane[] = [
  ['Nuvem: embaixo', 'nuvem', '14,156 30,165 290,165 304,160 305,182:4 294,196:4 280,199 40,199:3 24,192:4 14,176:4', ''],
  ['Nuvem', 'nuvem', '17,171:4 12,151:4 22,137:4 43,134:2.5 47,115:4 61,102:4 89,101:2.5 96,83:4 113,73:4 151,74:4 167,84:4 175,97:2.5 205,96:4 221,107:4 226,121:2.5 256,120:4 271,131:4 276,144:2.5 296,146:4 307,159:4 301,175:4 287,180 32,180:4', ''],
  ['Nuvem: sombra', 'nuvem', '32,180 58,168:3 93,168:3 106,152:4 138,151:3 152,159:2.5 166,138:4 198,137:3 212,148:2.5 232,138:4 254,142:3 266,156:2.5 292,156:3 305,164 301,175:4 287,180', ''],
];
const puff = (x: number, y: number, k: number, flip: boolean, tone: Tone): Plane[] => cloud(x, y, k, flip, tone, PUFFY);
const LOUD: Tone = ['#d9e2f0', '#aabedb', '#5f88bd'];
const MILD: Tone = ['#c6d4e9', '#9ab1d5', '#567eb4'];
const BACK: Tone = ['#b3c5e0', '#88a2cb', '#4d75ab'];
/** A luz de dentro, por cima das peças da nuvem: nasce apagada, e acende devagar com a voz. */
const lamp = (n: number, x: number, y: number, k: number, flip: boolean): FigurePart => ({ ...bank(`luz${n}`, `Luz de dentro ${n}`, [x, y], [
  // A nuvem inteira clareia um pouco, e o meio dela, muito.
  ...puff(x, y, k, flip, ['#fff8da', '#ffecb0', '#f5d8a2']),
  glow('Luz de dentro', x - 14 * k * (flip ? -1 : 1), y + 2 * k, 170 * k, 66 * k, '#fffdf0', 15 * k),
]), in: `nuvem${n}`, faint: true });
/**
 * As fileiras, da mais longe (em cima) para a mais perto (embaixo): a altura, o tamanho e onde fica cada nuvem. Cada uma tampa
 * a barriga da de trás. O meio serve ao vídeo deitado e ao em pé: por isso as duas de cima e as duas de baixo são estreitas.
 */
const ROWS: [y: number, k: number, tone: Tone, xs: number[]][] = [
  [-330, 3.5, BACK, [450, 890, 1290]],
  [-170, 3.6, BACK, [340, 760, 1200]],
  [0, 3.7, BACK, [60, 500, 960, 1400, 1760]],
  [165, 3.5, BACK, [-60, 330, 790, 1180, 1610]],
  [330, 3.7, MILD, [120, 590, 1040, 1490, 1800]],
  [505, 3.9, MILD, [-90, 330, 850, 1310, 1700]],
  [680, 3.7, LOUD, [90, 590, 1080, 1560]],
  [850, 3.9, LOUD, [-100, 340, 830, 1300, 1760]],
  [1020, 3.9, LOUD, [110, 580, 1070, 1550]],
  [1190, 3.9, LOUD, [380, 850, 1300]],
  [1360, 3.9, LOUD, [500, 1000]],
];
/** A sombra que a nuvem faz nas de trás: é ela que marca a beirada de cada uma. */
const cast = (x: number, y: number, k: number, flip: boolean): Plane => ['Sombra atrás', 'nuvem', puff(x + 2 * k, y + 5 * k, k * 1.03, flip, DAY)[1][2], '#2f5d9ec0', undefined, undefined, 7 * k];
// Em cada fileira, metade passa na frente da fileira de baixo: aparece a barriga reta, e elas não viram morros.
const SKYFUL = ROWS.flatMap(([y, k, tone, xs], row) => xs.map((x, i) => ({ x, y: y + [0, -26, 18, -12, 24][(i * 2 + row) % 5], k: f1(k * [1, 0.94, 1.06][(i + row) % 3]), flip: (i + row) % 2 === 1, tone, row, near: row + (i % 2 ? 1.5 : 0) }))).sort((a, b) => a.near - b.near);
/** As nuvens que acendem, da do meio para as de volta (o número é a ordem em que entram no desenho). */
export const LAMPS = SKYFUL.map((c, i) => ({ n: i + 1, far: Math.hypot((c.x - MID) * 0.7, c.y - 500) })).sort((a, b) => a.far - b.far).slice(0, 8).map((c) => c.n);
const VOICE: FigureArt = { id: 'ceuVoz', foot: [MID, 470], parts: [
  ...SKYFUL.flatMap((c, i): FigurePart[] => [
    bank(`nuvem${i + 1}`, `Nuvem ${i + 1}`, [c.x, c.y], [cast(c.x, c.y, c.k, c.flip), ...puff(c.x, c.y, c.k, c.flip, c.tone)]),
    ...(LAMPS.includes(i + 1) ? [lamp(i + 1, c.x, c.y, c.k, c.flip)] : []),
  ]),
  // O clarão passa por cima de todas: as vizinhas também clareiam.
  bank('clarao', 'Clarão', [MID, 470], [glow('Clarão', MID, 470, 1350, 800, '#fff0b85c', 110), glow('Clarão: meio', MID, 470, 760, 420, '#fff8dc78', 70)], { faint: true }),
] };
/** Só o céu, do tamanho do quadro. */
export const SKY_ART: FigureArt = { id: 'ceu', parts: [{ key: 'fundo', name: '', planes: [['Céu', 'ceu', '0,-20:0 1671,-20:0 1671,960:0 0,960:0', '#8fcbee', '#cdebf9', 90]] }] };
export const SKY_SCENERY: FigureArt[] = [OPENING, VOICE];
