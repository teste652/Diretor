// O rio do recorte de papel e o batismo. A água são tiras de papel com a beirada em ondas, uma na frente da outra: as de trás
// (figura "rio") ficam atrás das pessoas e as da frente ("agua") passam na frente delas, um pouco transparentes, e é isso que
// põe alguém DENTRO do rio. No "batismo", as duas pessoas, a água da frente e as ondas em volta são uma figura só: os braços
// de um passam por trás e pela frente do outro, e tudo se mexe no mesmo tempo. Coordenadas do desenho original (figureArt.ts).

import type { FigureArt, FigurePart, Plane } from './figureArt';
import { castArt, mirrored, personArt } from './figureCast';

type Pt = [number, number];
const f1 = (v: number) => Math.round(v * 10) / 10 || 0;

/** A linha da água no desenho: na altura do quadril de quem está de pé. */
export const WATERLINE = 540;
/** O meio da figura: entre os dois do batismo. */
const MID = 640;
const HALF = 1900;
const DEEP = 1330;

/** A beirada em ondas de (MID - HALF) a (MID + HALF): cristas e vales de topo reto e canto redondo, nunca iguais. */
function crest(y: number, high: number, long: number, seed: number): string[] {
  const out: string[] = [];
  let n = seed;
  for (let x = MID - HALF; x < MID + HALF; n++) {
    const w = long * [1, 0.8, 1.25, 0.92, 1.1][n % 5];
    const h = high * [1, 0.72, 0.9, 1.15, 0.8][(n * 3) % 5];
    out.push(`${f1(x + w * 0.14)},${f1(y + h * 0.5)}:${f1(w * 0.12)}`, `${f1(x + w * 0.36)},${f1(y - h * 0.5)}:${f1(w * 0.12)}`, `${f1(x + w * 0.6)},${f1(y - h * 0.5)}:${f1(w * 0.12)}`, `${f1(x + w * 0.84)},${f1(y + h * 0.5)}:${f1(w * 0.12)}`);
    x += w;
  }
  return out;
}
/** Uma tira de água, com a luz na beirada de cima. */
function strip(key: string, y: number, high: number, long: number, seed: number, color: string, color2: string, light: string, thick: number, bottom = DEEP): FigurePart {
  const top = crest(y, high, long, seed);
  const under = crest(y + thick, high, long, seed).reverse();
  return {
    key, name: 'Água', at: [MID, y], tip: [MID + 200, y], planes: [
      ['Água', 'agua', [...top, `${MID + HALF + 40},${bottom}:0`, `${MID - HALF},${bottom}:0`].join(' '), color, color2, 90],
      ['Água: luz', 'agua', [...top, ...under].join(' '), light],
    ],
  };
}
/** Um brilho na água: uma barra deitada de ponta redonda, que aparece e some. */
const glint = (key: string, x: number, y: number, w: number, h: number, color: string): FigurePart => ({ key, name: 'Brilho da água', at: [x, y], tip: [x + w / 2, y], faint: true, planes: [['Brilho da água', 'brilho', `${x - w / 2},${y}:${h / 2} ${x - w / 2 + h},${y - h / 2}:${h / 2} ${x + w / 2 - h},${y - h / 2}:${h / 2} ${x + w / 2},${y}:${h / 2} ${x + w / 2 - h},${y + h / 2}:${h / 2} ${x - w / 2 + h},${y + h / 2}:${h / 2}`, color]] });

const Y = WATERLINE;
const bank = (y: number, h: number, seed: number): string[] => Array.from({ length: 12 }, (_, i) => `${f1(MID - HALF + (i * HALF * 2) / 11)},${f1(y + h * [0, 0.8, 0.3, 1, 0.5, 0.1, 0.9][(i + seed) % 7])}:14`);
const RIVER: FigureArt = {
  id: 'rio', foot: [MID, Y], parts: [
    { key: 'margem', name: '', planes: [
      ['Margem', 'areia', [...bank(Y - 176, 14, 0), `${MID + HALF},${Y}:0`, `${MID - HALF},${Y}:0`].join(' '), '#f0cf8e', '#dcae66', 90],
      ['Margem: sombra', 'areia', [...bank(Y - 150, 10, 3), `${MID + HALF},${Y}:0`, `${MID - HALF},${Y}:0`].join(' '), '#c48f4b', '#b07a3a', 90],
    ] },
    strip('aguaFundo1', Y - 138, 6, 150, 0, '#8ad6f2', '#6ac4ea', '#c3ecfa', 6),
    strip('aguaFundo2', Y - 98, 8, 190, 2, '#62c0e8', '#48afe0', '#9bdcf5', 7),
    glint('brilho1', 210, Y - 76, 120, 8, '#d9f4fd'), glint('brilho2', 1180, Y - 82, 96, 8, '#d9f4fd'), glint('brilho3', -230, Y - 70, 110, 8, '#d9f4fd'),
    strip('aguaFundo3', Y - 50, 10, 230, 1, '#41abdd', '#2f99d2', '#7fd0f0', 8),
    glint('brilho4', 980, Y - 22, 130, 9, '#c3ecfa'), glint('brilho5', 20, Y - 26, 110, 9, '#c3ecfa'),
  ],
};
const FRONT: FigurePart[] = [
  // A primeira tira deixa ver, apagado, o que está embaixo da água.
  strip('aguaFrente1', Y, 10, 210, 3, '#2f9ad6d4', '#1f7fc4f2', '#8fd8f4e6', 9),
  glint('brilho6', 1090, Y + 46, 150, 10, '#a9e2f7'), glint('brilho7', 110, Y + 62, 130, 10, '#a9e2f7'),
  strip('aguaFrente2', Y + 118, 16, 300, 0, '#2487cb', '#1b76bb', '#5fbce8', 11),
  glint('brilho8', 760, Y + 176, 170, 11, '#7accef'), glint('brilho9', -160, Y + 190, 150, 11, '#7accef'), glint('brilho10', 1560, Y + 150, 150, 11, '#7accef'),
  strip('aguaFrente3', Y + 236, 22, 380, 2, '#1a70b4', '#145f9f', '#3f9fd6', 13),
  strip('aguaFrente4', Y + 380, 26, 460, 4, '#125a98', '#0d4a82', '#2b86c0', 14),
];
const WATER: FigureArt = { id: 'agua', foot: [MID, Y], parts: FRONT };

// ---- as ondas em volta de quem está na água

/** A beirada de uma elipse, de `a` a `b` graus, com os lados visíveis. */
const arc = (cx: number, cy: number, rx: number, ry: number, a: number, b: number, n: number): Pt[] =>
  Array.from({ length: n + 1 }, (_, i) => { const q = ((a + ((b - a) * i) / n) * Math.PI) / 180; return [cx + Math.cos(q) * rx, cy + Math.sin(q) * ry]; });
const line = (pts: Pt[], r: number): string[] => pts.map(([x, y]) => `${f1(x)},${f1(y)}:${r}`);
/** A onda na frente da pessoa: uma lua deitada, mais grossa no meio. */
const moon = (cx: number, cy: number, rx: number, ry: number, thick: number): string => [...line(arc(cx, cy, rx, ry, 4, 176, 10), 8), ...line(arc(cx, cy - thick * 0.3, rx * 0.93, ry - thick, 172, 8, 10), 8)].join(' ');
/** O anel inteiro, que se abre na água. */
const ring = (cx: number, cy: number, rx: number, ry: number, thick: number): string => {
  const [a, b] = [arc(cx, cy, rx, ry, 0, 360, 20), arc(cx, cy, rx - thick * 1.9, ry - thick, 360, 0, 20)];
  return [...a, ...b].map(([x, y], i) => `${f1(x)},${f1(y)}:${i === 0 || i === 20 || i === 21 || i === 41 ? 0 : 9}`).join(' ');
};
const wake = (key: string, x: number): FigurePart => ({ key, name: 'Ondas em volta', at: [x, Y + 6], tip: [x + 150, Y + 6], planes: [
  ['Onda', 'brilho', moon(x, Y + 2, 178, 34, 9), '#b9e8f9d9'],
  ['Onda de dentro', 'brilho', moon(x, Y, 136, 22, 8), '#e2f7fee6'],
] });
const burst = (key: string, x: number): FigurePart => ({ key, name: 'Anel na água', at: [x, Y + 14], tip: [x + 200, Y + 14], faint: true, planes: [['Anel', 'brilho', ring(x, Y + 14, 210, 42, 9), '#d2f1fce6']] });
/** As gotas: [de onde saem, para onde vão no alto, tamanho]. */
export const DROPS: [x: number, dx: number, up: number, size: number][] = [
  [230, -170, 218, 25], [280, -120, 288, 19], [320, -80, 240, 28], [370, -50, 322, 21], [400, -20, 250, 25], [430, 0, 200, 18], [180, -220, 150, 18], [350, -100, 170, 16],
  [470, -60, 70, 16], [430, -90, 60, 18], [400, -40, 90, 15], [450, -110, 100, 18],
];
const drop = ([x, , , r]: (typeof DROPS)[number], i: number): FigurePart => ({ key: `gota${i + 1}`, name: 'Gota', at: [x, Y], tip: [x, Y - 30], faint: true, planes: [
  ['Gota', 'brilho', `${x - r * 0.3},${Y - r * 1.2}:${f1(r * 0.3)} ${x + r * 0.3},${Y - r * 1.2}:${f1(r * 0.3)} ${x + r * 0.75},${Y + r * 0.2}:${f1(r * 0.45)} ${x + r * 0.35},${Y + r * 0.85}:${f1(r * 0.35)} ${x - r * 0.35},${Y + r * 0.85}:${f1(r * 0.35)} ${x - r * 0.75},${Y + r * 0.2}:${f1(r * 0.45)}`, '#dff6fe', '#8fd6f3', 70],
] });

// ---- o batismo: quem é batizado à esquerda, olhando para quem batiza

/** De um ao outro, e a altura em que os dois giram (o quadril, na linha da água). */
export const APART = 268;
const HIP = WATERLINE + 20;
/** Quem batiza ganha tintas e juntas com nome próprio, para as cores e os movimentos não se misturarem com os do outro. */
const OWN: Record<string, string> = { roupa: 'roupa2', cabelo: 'cabelo2', pele: 'pele2', couro: 'couro2', olhos: 'olhos2' };
const named = (parts: FigurePart[], root: string): FigurePart[] => parts.map((q) => ({
  ...q, key: `b_${q.key}`, in: q.in ? `b_${q.in}` : root,
  ...(q.with ? { with: q.with.map(([role, ...rest]) => [`b_${role}`, ...rest] as NonNullable<FigurePart['with']>[number]) } : {}),
  planes: q.planes.map(([n, t, ...rest]): Plane => [n, OWN[t] ?? t, ...rest] as Plane),
}));
const hold = (key: string, x: number): FigurePart => ({ key, name: key === 'batizado' ? 'Quem é batizado' : 'Quem batiza', at: [x, HIP], tip: [x, 40], planes: [] });
const pair = (): FigurePart[] => {
  const john = mirrored(castArt('joaoBatista')!, 520 + APART);
  const front = (q: FigurePart) => /(braco|manga)E$/.test(q.key);
  // O ombro redondo: o braço da frente atravessa o corpo, e o canto da manga não pode sobrar para fora.
  const round = (q: FigurePart): FigurePart => (q.key === 'mangaE' ? { ...q, planes: q.planes.filter((p) => p[0] !== 'Manga: luz').map((p): Plane => (p[0] === 'Manga' ? [p[0], p[1], p[2].replace(/^\S+/, `${520 + APART + 520 - 428},200:16`), ...(p.slice(3) as [string])] : p)) } : q);
  const body = john.find((q) => q.key === 'corpo')!;
  const jesus = personArt('pessoa-longo-barba-longa-simples-ponta', { roupa: '#fff3e2' })!.parts;
  const glow = shining(jesus);
  return [
    glow.aura, hold('batista', 520 + APART), ...named(john.filter((q) => !front(q)), 'batista'),
    hold('batizado', 520), ...glow.parts.map((q) => (q.in ? q : { ...q, in: 'batizado' })),
    { key: 'centelha', name: 'Luz que entra', in: 'batizado', at: [520, 20], tip: [520, -60], faint: true, planes: [
      ['Luz que entra', 'luz', line(arc(520, 20, 74, 74, 0, 345, 15), 12).join(' '), '#fff3bcd8', undefined, undefined, 26],
      ['Luz que entra: meio', 'luz', line(arc(520, 20, 34, 34, 0, 340, 11), 8).join(' '), '#fffdf2', undefined, undefined, 10],
    ] },
    // O braço da frente, num corpo igual que vai junto: ele passa por cima de quem é batizado.
    { ...hold('batistaFrente', 520 + APART), name: 'Braço da frente de quem batiza' },
    { ...body, key: 'b_corpoFrente', name: '', in: 'batistaFrente', planes: [] },
    ...named(john.filter(front).map(round), 'batistaFrente').map((q) => (q.in === 'b_corpo' ? { ...q, in: 'b_corpoFrente' } : q)),
  ];
};
// ---- a luz que enche quem foi batizado

/** Os planos inteiros de uma parte (sem a luz e a sombra de dentro deles): a silhueta dela. */
const whole = (q: FigurePart): Plane[] => q.planes.filter(([n]) => !/:|^(Dobra|Olho|Sobrancelha|Gola|Faixa da|Barra|Punho)/.test(n));
const lit = (q: FigurePart, name: string, soft?: number): Plane[] => whole(q).map(([, , pts]): Plane => [name, 'luz', pts, soft ? '#ffe27a' : '#fff7d2', undefined, undefined, soft]);
/** A luz por cima de cada parte do corpo (apagada), e a que sai em volta dele, atrás dos dois. */
function shining(jesus: FigurePart[]): { aura: FigurePart; parts: FigurePart[] } {
  const body = jesus.find((q) => q.key === 'corpo')!;
  const aura: FigurePart = { key: 'aura', name: 'Luz em volta', at: body.at, tip: body.tip, faint: true, planes: [
    ['Luz em volta', 'luz', line(arc(520, 250, 330, 330, 0, 345, 23), 20).join(' '), '#ffe48ab0', undefined, undefined, 75],
    // Os raios saem do peito, um comprido e um curto, e somem na ponta.
    ...Array.from({ length: 13 }, (_, i): Plane => {
      const deg = -195 + i * 17.5;
      const [c, n] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
      const at = (far: number, wide: number): string => `${f1(520 + c * far - n * wide)},${f1(250 + n * far + c * wide)}:0`;
      const far = i % 2 ? 400 : 540;
      return ['Raio em volta', 'luz', `${at(60, 10)} ${at(far, 38)} ${at(far, -38)} ${at(60, -10)}`, '#ffdf78c8', '#ffe9a000', ((Math.round(deg) % 360) + 360) % 360, 5];
    }),
    ...jesus.flatMap((q) => lit(q, 'Luz em volta', 24)),
  ] };
  const parts = jesus.flatMap((q): FigurePart[] => {
    const planes = lit(q, 'Luz do corpo');
    // No peito, uma luz macia que passa da beirada do corpo.
    if (q.key === 'tronco') planes.push(['Luz do peito', 'luz', line(arc(520, 285, 120, 130, 0, 345, 15), 12).join(' '), '#fffbe2e0', undefined, undefined, 44]);
    if (!planes.length || /^(olhos|sobrancelhas|perna)/.test(q.key)) return [q];
    return [q, { key: `luz_${q.key}`, name: 'Luz do corpo', in: q.at ? q.key : q.in, at: q.at ?? body.at, tip: q.tip ?? body.tip, faint: true, planes, ...(q.with ? { with: q.with } : {}) }];
  });
  return { aura, parts };
}
let baptism: FigureArt | undefined;
/** Os dois dentro do rio, com a água da frente, as ondas e as gotas. */
export const baptismArt = (): FigureArt => (baptism ??= { id: 'batismo', foot: [MID, Y], parts: [
  ...pair(), FRONT[0], wake('ondaBatista', 520 + APART), wake('ondaBatizado', 520), burst('anel1', 330), burst('anel2', 330), burst('anel3', 480), ...DROPS.map(drop), ...FRONT.slice(1),
] });
export const WATER_ART: FigureArt[] = [RIVER, WATER];
