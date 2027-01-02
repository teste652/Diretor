// O céu que se abre e o céu que fala (recorte de papel): as nuvens são as mesmas do campo, em tamanhos e lados diferentes, cada
// banco numa junta, para se partirem ou se juntarem; a luz de dentro de cada uma é uma peça macia que clareia. As coordenadas
// são as do quadro do desenho (1671 × 941). Os movimentos estão em figureSkyMoves.ts.

import { FIGURE_ART, type FigureArt, type FigurePart, type Plane } from './figureArt';

const SEED = FIGURE_ART.find((a) => a.id === 'nuvem')!.parts[0].planes;
const f1 = (v: number) => Math.round(v * 10) / 10 || 0;
/** A nuvem do campo com o meio em (x, y), `k` vezes maior; `flip`: virada. `tone`: as cores de cima, da sombra e de baixo. */
type Tone = [top: string, shade: string, low: string];
const cloud = (x: number, y: number, k: number, flip = false, tone: Tone = DAY): Plane[] =>
  SEED.map(([name, tint, pts]): Plane => [name, tint, pts.replace(/(-?[\d.]+),(-?[\d.]+)(?::([\d.]+))?/g, (_, a, b, r) => `${f1(x + (Number(a) - 162) * k * (flip ? -1 : 1))},${f1(y + (Number(b) - 142) * k)}:${f1(Number(r ?? 2) * k)}`), name.includes('embaixo') ? tone[2] : name.includes('sombra') ? tone[1] : tone[0]]);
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

// ---- a voz do céu: seis nuvens grandes no meio, cada uma com a sua luz de dentro, e mais nuvens iguais em volta, até encher o quadro

const LOUD: Tone = ['#dfe7f2', '#b3c4de', '#6a92c4'];
const BACK: Tone = ['#c3d2e7', '#9ab2d3', '#5f86b9'];
const FARTHER: Tone = ['#b4c7e1', '#8fa9ce', '#577eb3'];
/** A sombra que a nuvem faz nas de trás: marca a beirada de cada uma. */
const cast = (x: number, y: number, k: number, flip: boolean): Plane[] => {
  const all = cloud(x + 1.5 * k, y + 4 * k, k * 1.02, flip);
  return [all[1], all[3], all[0]].map(([, tint, pts]): Plane => ['Sombra atrás', tint, pts, '#33629f8c', undefined, undefined, 6 * k]);
};
type Spot = [x: number, y: number, k: number, flip: boolean, tone: Tone];
/** As que enchem o quadro, da mais longe para a mais perto. O quadro em pé usa as de cima e as de baixo; o deitado, as dos lados. */
// prettier-ignore
const AROUND: Spot[] = [
  [347, -400, 3.6, false, FARTHER], [641, -269, 3.3, true, BACK], [953, -393, 3.0, true, BACK], [355, -107, 3.8, false, FARTHER],
  [1207, -249, 3.3, false, FARTHER], [120, 41, 3.3, true, BACK], [1330, 32, 3.8, true, BACK], [934, -116, 3.8, true, BACK],
  [-141, 217, 3.3, false, FARTHER], [1075, 178, 3.0, false, FARTHER], [737, 39, 3.8, false, FARTHER], [175, 338, 3.3, true, BACK],
  [1331, 372, 3.3, true, BACK], [428, 186, 3.8, true, BACK], [1669, 191, 3.3, true, BACK], [-123, 502, 3.3, false, FARTHER],
  [1030, 487, 3.8, false, FARTHER], [740, 340, 3.6, false, FARTHER], [172, 666, 3.6, true, LOUD], [1324, 647, 3.6, true, LOUD],
  [421, 501, 3.6, true, BACK], [1624, 499, 3.6, true, BACK], [-128, 797, 3.6, false, BACK], [1050, 808, 3.3, false, BACK],
  [758, 671, 3.0, false, BACK], [180, 950, 3.0, true, LOUD], [1343, 952, 3.8, true, LOUD], [464, 798, 3.8, true, LOUD],
  [1623, 794, 3.3, true, LOUD], [328, 1080, 3.0, false, BACK], [721, 963, 3.8, false, BACK], [648, 1243, 3.0, true, LOUD],
  [939, 1090, 3.3, true, LOUD], [357, 1411, 3.6, false, BACK], [1222, 1260, 3.8, false, BACK], [949, 1407, 3.6, true, LOUD],
];
/** As do meio, que acendem. */
// prettier-ignore
const MIDDLE: Spot[] = [
  [420, 330, 2.5, true, BACK], [1260, 310, 2.5, false, BACK], [840, 240, 2.4, false, BACK],
  [470, 590, 3, false, LOUD], [1230, 600, 3, true, LOUD], [850, 480, 3.9, false, LOUD],
];
/** A nuvem e, por cima das peças dela, a luz de dentro: nasce apagada, e acende devagar com a voz. */
const lamp = (n: number, [x, y, k, flip, tone]: Spot): FigurePart[] => [
  bank(`nuvem${n}`, `Nuvem ${n}`, [x, y], [...cast(x, y, k, flip), ...cloud(x, y, k, flip, tone)]),
  { ...bank(`luz${n}`, `Luz de dentro ${n}`, [x, y], [
    // A nuvem inteira clareia um pouco, e o meio dela, muito.
    ...cloud(x, y, k, flip, ['#fff8da', '#ffecb0', '#f5d8a2']),
    glow('Luz de dentro', x - 14 * k, y + 2 * k, 170 * k, 66 * k, '#fffdf0', 15 * k),
  ]), in: `nuvem${n}`, faint: true },
];
const VOICE: FigureArt = { id: 'ceuVoz', foot: [MID, 470], parts: [
  ...AROUND.map(([x, y, k, flip, tone], i) => bank(`nuvem${i + 7}`, `Nuvem ${i + 7}`, [x, y], [...cast(x, y, k, flip), ...cloud(x, y, k, flip, tone)])),
  bank('clarao', 'Clarão', [MID, 450], [glow('Clarão', MID, 450, 1500, 860, '#fff0b8a0', 90), glow('Clarão: meio', MID, 440, 900, 500, '#fff8dcd0', 60)], { faint: true }),
  ...MIDDLE.flatMap((c, i) => lamp(i + 1, c)),
] };
/** As luzes de dentro, com as vizinhas de cada uma: o clarão passa de uma para a outra. */
export const LAMPS = [6, 4, 5, 3, 1, 2];
/** Só o céu, do tamanho do quadro. */
export const SKY_ART: FigureArt = { id: 'ceu', parts: [{ key: 'fundo', name: '', planes: [['Céu', 'ceu', '0,-20:0 1671,-20:0 1671,960:0 0,960:0', '#8fcbee', '#cdebf9', 90]] }] };
export const SKY_SCENERY: FigureArt[] = [OPENING, VOICE];
