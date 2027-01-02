// Cenas prontas em recorte de papel (Estilos › Animação Nutshell): o cenário, as pessoas no lugar certo e cada uma já se
// mexendo, dentro de um grupo só. São as mesmas figuras de src/core/figures.ts: dá para trocar, tirar, mudar de lugar e
// refazer o movimento de uma só. Há um arranjo para o vídeo deitado e outro para o vídeo em pé.

import { lookOf } from './figureCast';
import type { MoveId } from './figureInfo';
import { figureDef, figureErrors } from './figures';
import { freshName } from './kit';
import { newId, type Project, projectDuration } from './model';
import type { NewClipSpec, Op } from './operations';
import { frontLevelAt } from './stack';
import { round } from './time';

export const SCENE_IDS = ['povo', 'rebanho', 'caminho', 'conversa', 'casa', 'pasto', 'batismo', 'ceuAberto', 'vozDoCeu'] as const;
export type SceneId = (typeof SCENE_IDS)[number];
/** `main` vazio: a cena já vem com as pessoas dela (as cores mudam com paintFigure). */
export const SCENES: { id: SceneId; label: string; hint: string; main: string }[] = [
  { id: 'povo', label: 'Falando ao povo', hint: 'uma pessoa fala de pé e a multidão escuta em volta, sentada, de pé e de costas', main: 'jesus' },
  { id: 'rebanho', label: 'Pastor e ovelhas', hint: 'o pastor fala no campo com as ovelhas pastando', main: 'pessoa-pano-barba-manto-longa' },
  { id: 'caminho', label: 'Caminhando', hint: 'uma pessoa anda na frente e duas vão atrás', main: 'jesus' },
  { id: 'conversa', label: 'Conversa a dois', hint: 'uma pessoa fala com outra, frente a frente', main: 'jesus' },
  { id: 'casa', label: 'Dentro de casa', hint: 'uma pessoa fala numa casa da época, ao lado da mesa com pão, vaso e lamparina; o lugar é sempre a casa', main: 'jesus' },
  { id: 'pasto', label: 'No pasto', hint: 'o pastor com o boi e a vaca pastando e a casa ao fundo', main: 'pastor' },
  { id: 'batismo', label: 'Batismo no rio', hint: 'Jesus entra no rio, João Batista segura ele pelas costas, deita na água e levanta; a água corre e espirra; de 4 a 8 s', main: '' },
  { id: 'ceuAberto', label: 'O céu se abre', hint: 'depois do batismo, com Jesus e João ainda na água: as nuvens se partem, a luz desce, a pomba vem de cima batendo as asas, entra em Jesus como um espírito e o corpo dele brilha; de 4 a 9 s', main: '' },
  { id: 'vozDoCeu', label: 'A voz do céu', hint: 'só o céu: as nuvens se juntam até encher o quadro e brilham por dentro a cada palavra; passe em speech as palavras (trecho.palavras do get_speech)', main: '' },
];
export const PLACES = { campo: 'Campo', deserto: 'Deserto' } as const;
export type PlaceId = keyof typeof PLACES;

export type AddSceneSpec = {
  scene: SceneId;
  at?: number;
  duration?: number;
  place?: PlaceId;
  /** Quem é o personagem principal (uma pessoa de `figures`), no lugar do de fábrica. */
  main?: string;
  mainColors?: Record<string, string>;
  /** Trechos com fala (s desde o começo da cena): os gestos do principal ficam neles. */
  speech?: [number, number][];
  name?: string;
  id?: string;
};
export const ADD_SCENE_KEYS = ['scene', 'at', 'duration', 'place', 'main', 'mainColors', 'speech', 'name', 'id'];

/** Roupas de quem está em volta: tons de terra apagados, para a cor forte ficar só com o principal. */
const TONE = { areia: '#d99a4e', oliva: '#7f9c6a', telha: '#c7785a', lilas: '#8f86b0', trigo: '#e0bd7c', azul: '#6f9fa3', cru: '#f1dfc2', palha: '#e3c79a', couro: '#7a3412', cinza: '#efe6da' };
type Item = { figure: string; x: number; y: number; scale: number; flip?: true; roupa?: string; manto?: string; cabelo?: string; move?: MoveId; force?: number; role?: 'main'; key?: string; /** O que ela faz nesta cena, quando não é um movimento só do começo ao fim. */ act?: Act; colors?: Record<string, string> };
type Act = (c: { id: string; duration: number; u: number; speech?: [number, number][] }) => Op[];
const one = (figure: string, x: number, y: number, scale: number, more: Partial<Item> = {}): Item => ({ figure, x, y, scale, ...more });

// ---- as cenas do batismo: o que acontece, e quando (em pedaços da duração, para caberem na fala)
const does = (clipId: string, move: MoveId, more: Partial<Extract<Op, { op: 'moveFigure' }>> = {}): Op => ({ op: 'moveFigure', clipId, move, ...more });
/** Entra no rio, é batizado e fica de pé na água. */
const baptized: Act = ({ id, duration: d }) => {
  const into = round(Math.min(2.6, d * 0.34));
  return [does(id, 'correr', { seed: 4 }), does(id, 'entrar', { to: into }), does(id, 'batizar', { from: into, to: d })];
};
/** Quando a pomba entra no quadro, chega em cima de Jesus e acaba de entrar nele. Depois disso o corpo dele brilha. */
const coming = (d: number) => { const reach = round(d * 0.6); return { from: round(Math.min(1.4, d * 0.2)), reach, gone: round(reach + Math.min(0.7, d * 0.12)) }; };
const watching: Act = ({ id, duration: d }) => [does(id, 'correr', { seed: 4 }), does(id, 'olhar', { from: round(Math.min(0.4, d * 0.1)), to: d }), does(id, 'iluminar', { from: round(coming(d).reach + 0.1), to: d })];
/**
 * A pomba vem de fora do quadro, por cima, batendo as asas; chega em cima da cabeça e entra como um espírito: encolhe, some e vira
 * a luz. Meio transparente e com um brilho em volta, para a beirada não ser dura. `dx`, `dy`: de onde vem; `into`: até o peito.
 */
const descends = (dx: number, dy: number, into: number): Act => ({ id, duration: d, u }) => {
  const { from, reach, gone } = coming(d);
  const at = (k: number) => round(from + (reach - from) * k);
  const keys = (prop: string, v: [number, number][], ease = 'easeInOut'): Op => ({ op: 'setKeyframes', clipId: id, prop, ease, keys: v }) as Op;
  const px = (v: [number, number][]): [number, number][] => v.map(([t, x]) => [t, round(x * u)]);
  return [
    { op: 'updateClip', clipId: id, set: { shadow: { color: '#ffc63a', x: 0, y: 0, blur: round(54 * u), spread: round(12 * u), power: 92 }, shadow2: { color: '#ffe48c', x: 0, y: 0, blur: round(150 * u), spread: round(44 * u), power: 100 } } } as Op,
    does(id, 'voar', { seed: 5, speed: 0.95 }),
    keys('x', px([[0, dx], [from, dx], [at(0.4), dx * 0.45], [at(0.75), dx * 0.1], [reach, 0]])),
    keys('y', px([[0, dy], [from, dy], [at(0.5), dy * 0.42], [reach, 0], [gone, into]])),
    keys('rotZ', [[0, 14], [at(0.3), 12], [at(0.75), 4], [reach, -5]]),
    keys('scale', [[0, 1], [reach, 1], [gone, 0.34]]),
    keys('opacity', [[0, 0.9], [at(0.8), 0.9], [reach, 0.76], [gone, 0]]),
  ];
};
const speaks: Act = ({ id, duration: d, speech }) => [does(id, 'juntar', { to: round(Math.max(0.5, d)) }), does(id, 'brilhar', speech ? { speech } : {})];

/** Px a partir do meio, num quadro com 1080 no lado menor; `y` é o chão (os pés). Do fundo para a frente. */
const LAYOUT: { [K in SceneId]?: { wide: Item[]; tall: Item[] } } = {
  povo: {
    wide: [
      one('nuvem', -672, -402, 0.9, { move: 'passear' }),
      one('nuvem', 338, -437, 0.7, { move: 'passear', force: 0.7 }),
      one('arvore', 866, 103, 0.62, { move: 'vento' }),
      one('mato', -890, 103, 0.7, { move: 'vento' }),
      one('mato', 395, 34, 0.5, { move: 'vento' }),
      one('pessoa-pano-barba', 286, 223, 0.5, { flip: true, roupa: TONE.oliva, manto: TONE.cru }),
      one('pessoa-veu-longa-fino', 493, 217, 0.49, { flip: true, roupa: TONE.telha, manto: TONE.palha }),
      one('pessoa-curto-barba', 694, 227, 0.51, { flip: true, roupa: TONE.lilas }),
      one('pessoa-veu-longa-fino', -632, 217, 0.49, { roupa: TONE.azul, manto: TONE.cru }),
      one('pessoa-longo-barba-longa-cajado', -878, 252, 0.52, { roupa: TONE.trigo, cabelo: TONE.cinza }),
      one('', -270, 378, 0.78, { role: 'main' }),
      one('pessoa-pano-barba-sentado', 235, 384, 0.56, { flip: true, roupa: TONE.areia, manto: TONE.cru }),
      one('pessoa-curto-sentado-crianca', 458, 435, 0.6, { flip: true, roupa: '#e9a23b' }),
      one('pessoa-veu-longa-sentado', 671, 392, 0.56, { flip: true, roupa: TONE.azul, manto: TONE.palha }),
      one('pessoa-pano-sentado-costas', -741, 579, 0.72, { roupa: TONE.telha, manto: TONE.cru }),
      one('pessoa-veu-longa-sentado-costas', 51, 642, 0.72, { roupa: TONE.lilas, manto: TONE.palha }),
      one('pessoa-curto-sentado-costas', 877, 619, 0.74, { roupa: TONE.oliva }),
    ],
    tall: [
      one('nuvem', -300, -640, 0.9, { move: 'passear' }),
      one('nuvem', 250, -760, 0.7, { move: 'passear', force: 0.7 }),
      one('arvore', 420, 190, 0.66, { move: 'vento' }),
      one('pessoa-longo-barba-longa-cajado', -440, 330, 0.5, { roupa: TONE.trigo, cabelo: TONE.cinza }),
      one('pessoa-veu-longa-fino', 420, 350, 0.48, { flip: true, roupa: TONE.telha, manto: TONE.palha }),
      one('', -190, 560, 0.86, { role: 'main' }),
      one('pessoa-veu-longa-sentado', 400, 590, 0.56, { flip: true, roupa: TONE.azul, manto: TONE.palha }),
      one('pessoa-curto-sentado-crianca', 210, 660, 0.6, { flip: true, roupa: '#e9a23b' }),
      one('pessoa-pano-sentado-costas', -330, 985, 0.78, { roupa: TONE.telha, manto: TONE.cru }),
      one('pessoa-veu-longa-sentado-costas', 300, 1010, 0.78, { roupa: TONE.lilas, manto: TONE.palha }),
    ],
  },
  rebanho: {
    wide: [
      one('nuvem', -770, -376, 1, { move: 'passear' }),
      one('nuvem', -67, -361, 0.63, { move: 'passear', force: 0.7 }),
      one('mato', -804, 167, 1, { move: 'vento' }),
      one('mato', 425, 45, 0.66, { move: 'vento' }),
      one('mato', 862, 316, 0.85, { move: 'vento' }),
      one('arvore', 614, 321, 1, { move: 'vento' }),
      one('pedra', 845, 378, 1),
      one('ovelha', 80, 312, 1),
      one('ovelha2', 648, 378, 1),
      one('ovelhaDeitada', 321, 518, 1),
      one('', -362, 509, 0.95, { role: 'main' }),
      one('mato', 791, 519, 0.9, { move: 'vento' }),
    ],
    tall: [
      one('nuvem', -300, -640, 0.9, { move: 'passear' }),
      one('nuvem', 260, -760, 0.7, { move: 'passear', force: 0.7 }),
      one('arvore', -390, 260, 0.85, { move: 'vento' }),
      one('mato', 430, 250, 0.9, { move: 'vento' }),
      one('ovelha', 330, 480, 0.9),
      one('', -170, 640, 0.95, { role: 'main' }),
      one('ovelha2', 320, 700, 1),
      one('ovelhaDeitada', -210, 850, 1.05),
      one('mato', 430, 880, 0.9, { move: 'vento' }),
    ],
  },
  caminho: {
    wide: [
      one('nuvem', -560, -390, 0.9, { move: 'passear' }),
      one('nuvem', 420, -430, 0.7, { move: 'passear', force: 0.7 }),
      one('arvore', 850, 170, 0.72, { move: 'vento' }),
      one('mato', -800, 120, 0.8, { move: 'vento' }),
      one('mato', 180, 60, 0.6, { move: 'vento' }),
      one('pessoa-veu-longa', -1130, 330, 0.66, { roupa: TONE.azul, manto: TONE.palha, move: 'andar' }),
      one('pessoa-pano-barba-longa', -915, 350, 0.68, { roupa: TONE.areia, manto: TONE.cru, move: 'andar' }),
      one('', -600, 430, 0.82, { role: 'main', move: 'andar' }),
      one('mato', -560, 540, 1, { move: 'vento' }),
      one('mato', 820, 560, 1.1, { move: 'vento' }),
    ],
    tall: [
      one('nuvem', -280, -640, 0.9, { move: 'passear' }),
      one('nuvem', 250, -760, 0.7, { move: 'passear', force: 0.7 }),
      one('arvore', 430, 180, 0.55, { move: 'vento' }),
      one('mato', -430, 260, 0.9, { move: 'vento' }),
      one('pessoa-veu-longa', -890, 490, 0.54, { roupa: TONE.azul, manto: TONE.palha, move: 'andar' }),
      one('pessoa-pano-barba-longa', -740, 540, 0.57, { roupa: TONE.areia, manto: TONE.cru, move: 'andar' }),
      one('', -420, 640, 0.8, { role: 'main', move: 'andar' }),
      one('mato', -400, 860, 1.1, { move: 'vento' }),
      one('mato', 400, 900, 1.2, { move: 'vento' }),
    ],
  },
  conversa: {
    wide: [
      one('nuvem', -610, -390, 0.9, { move: 'passear' }),
      one('nuvem', 120, -430, 0.65, { move: 'passear', force: 0.7 }),
      one('arvore', 850, 230, 0.85, { move: 'vento' }),
      one('mato', -780, 150, 0.9, { move: 'vento' }),
      one('mato', -60, 70, 0.6, { move: 'vento' }),
      one('', -330, 480, 0.92, { role: 'main' }),
      one('pessoa-veu-longa', 330, 480, 0.84, { flip: true, roupa: TONE.azul, manto: TONE.palha }),
      one('mato', 840, 540, 1, { move: 'vento' }),
    ],
    tall: [
      one('nuvem', -280, -640, 0.9, { move: 'passear' }),
      one('nuvem', 250, -760, 0.7, { move: 'passear', force: 0.7 }),
      one('arvore', -400, 250, 0.8, { move: 'vento' }),
      one('mato', 430, 280, 0.9, { move: 'vento' }),
      one('', -270, 660, 0.76, { role: 'main' }),
      one('pessoa-veu-longa', 345, 660, 0.66, { flip: true, roupa: TONE.azul, manto: TONE.palha }),
      one('mato', -420, 900, 1.1, { move: 'vento' }),
    ],
  },
  casa: {
    wide: [
      one('mesa', 395, 436, 1),
      one('vaso', 166, 53, 0.95),
      one('paes', 418, 61, 1),
      one('lamparina', 648, 57, 0.9, { move: 'vento' }),
      one('banco', 740, 493, 1),
      one('', -385, 499, 0.9, { role: 'main' }),
    ],
    tall: [
      one('mesa', 290, 520, 0.7),
      one('vaso', 160, 250, 0.56),
      one('paes', 300, 257, 0.7),
      one('lamparina', 455, 254, 0.64, { move: 'vento' }),
      one('', -230, 640, 0.88, { role: 'main' }),
      one('banco', 330, 800, 0.95),
    ],
  },
  pasto: {
    wide: [
      one('nuvem', -790, -390, 0.8, { move: 'passear' }),
      one('nuvem', 200, -368, 0.6, { move: 'passear', force: 0.7 }),
      one('mato', 338, 40, 0.55, { move: 'vento' }),
      one('casa', 636, 57, 0.56),
      one('mato', -867, 137, 0.8, { move: 'vento' }),
      one('boi', 74, 206, 0.8),
      one('vaca', 608, 470, 1.02),
      one('mato', 63, 519, 0.9, { move: 'vento' }),
      one('', -557, 499, 0.9, { role: 'main' }),
    ],
    tall: [
      one('nuvem', -300, -640, 0.9, { move: 'passear' }),
      one('nuvem', 250, -760, 0.7, { move: 'passear', force: 0.7 }),
      one('casa', 280, 170, 0.56),
      one('mato', -440, 230, 0.8, { move: 'vento' }),
      one('boi', 300, 400, 0.62),
      one('', -215, 640, 0.86, { role: 'main' }),
      one('vaca', 285, 830, 0.82),
      one('mato', -400, 900, 1.1, { move: 'vento' }),
    ],
  },
};
Object.assign(LAYOUT, {
  batismo: {
    wide: [
      one('nuvem', -640, -420, 0.9, { move: 'passear' }),
      one('nuvem', 560, -455, 0.7, { move: 'passear', force: 0.7 }),
      one('arvore', 800, 6, 0.42, { move: 'vento' }),
      one('mato', -820, 8, 0.6, { move: 'vento' }),
      one('mato', -560, 2, 0.4, { move: 'vento' }),
      one('rio', 0, 190, 1, { move: 'correr' }),
      one('batismo', 40, 190, 0.95, { act: baptized }),
    ],
    tall: [
      one('nuvem', -300, -640, 0.9, { move: 'passear' }),
      one('nuvem', 250, -760, 0.7, { move: 'passear', force: 0.7 }),
      one('arvore', -400, 126, 0.42, { move: 'vento' }),
      one('mato', 440, 128, 0.7, { move: 'vento' }),
      one('rio', 0, 320, 1.06, { move: 'correr' }),
      one('batismo', 105, 320, 0.94, { act: baptized }),
    ],
  },
  ceuAberto: {
    wide: [
      one('ceuAberto', 0, 0, 1.04, { move: 'abrir' }),
      one('mato', -760, 196, 0.5, { move: 'vento' }),
      one('rio', 0, 356, 0.95, { move: 'correr' }),
      one('batismo', 70, 356, 0.66, { act: watching }),
      one('pombaLuz', -21, -124, 0.86, { act: descends(-70, -560, 130) }),
    ],
    tall: [
      one('ceuAberto', 0, -420, 1.1, { move: 'abrir' }),
      one('mato', -400, 356, 0.6, { move: 'vento' }),
      one('rio', 0, 520, 1, { move: 'correr' }),
      one('batismo', 90, 520, 0.84, { act: watching }),
      one('pombaLuz', -25, -92, 1.02, { act: descends(-90, -1040, 165) }),
    ],
  },
  vozDoCeu: {
    wide: [one('ceuVoz', 0, 0, 1, { act: speaks })],
    tall: [one('ceuVoz', 0, 0, 1, { act: speaks })],
  },
} satisfies typeof LAYOUT);
/** Nestas, o lugar faz parte da história: não trocam de campo nem de deserto. */
const FIXED = new Set<SceneId>(['casa', 'batismo', 'ceuAberto', 'vozDoCeu']);
/** Onde o campo fica atrás do rio (os morros mais altos que a margem) ou se ele nem aparece. */
const BACK: Partial<Record<SceneId, { wide: Partial<Item>; tall: Partial<Item> }>> = {
  batismo: { wide: { y: -150, scale: 1.2 }, tall: { y: -60 } },
  ceuAberto: { wide: { y: 70, scale: 1.15 }, tall: { y: 190, scale: 1.2 } },
};
/** Dentro de casa, a sombra no chão é da cor do barro. */
const INDOOR = '#7a3c12';
const ANIMAL = /^(ovelha|vaca|boi|pomba)/;
/** Quanto a pessoa anda na cena "Caminhando" (px, num quadro com 1080 no lado menor). */
const WALK = { wide: 760, tall: 480 };

/** No deserto: a areia no lugar da grama, palha no lugar do mato verde, e pedras no lugar da árvore. */
const DRY = { campo: { campo: '#f3c987', ceu: '#c6e6f5' }, mato: { folhas: '#b59a4a' }, sombra: '#b5793a' };

const sceneDuration = (p: Project, at: number): number => {
  const left = projectDuration(p) - at;
  return left > 0.5 && left <= 15 ? round(left) : 8;
};
const isPerson = (figure: string) => figureDef(figure)?.kind === 'personagens' && !ANIMAL.test(figure);

export function sceneErrors(s: Record<string, unknown>): string[] {
  const def = SCENES.find((d) => d.id === s.scene);
  if (!def) return [`scene: ${SCENE_IDS.join(', ')}.`];
  const out: string[] = [];
  if (s.at !== undefined && !(typeof s.at === 'number' && s.at >= 0 && s.at <= 36_000)) out.push('at vai de 0 a 36000.');
  if (s.duration !== undefined && !(typeof s.duration === 'number' && s.duration >= 1 && s.duration <= 600)) out.push('duration vai de 1 a 600 (s).');
  if (s.place !== undefined && !(typeof s.place === 'string' && Object.hasOwn(PLACES, s.place))) out.push(`place: ${Object.keys(PLACES).join(', ')}.`);
  if (s.name !== undefined && (typeof s.name !== 'string' || s.name.length > 120)) out.push('name deve ser um texto de até 120 letras.');
  const main = s.main ?? def.main;
  if (!def.main && (s.main !== undefined || s.mainColors !== undefined)) out.push(`main: a cena "${def.id}" já vem com as pessoas dela; troque as cores depois, com paintFigure.`);
  else if (s.main !== undefined || s.mainColors !== undefined) {
    const bad = figureErrors({ figure: main, ...(s.mainColors !== undefined ? { colors: s.mainColors } : {}) });
    if (bad.length) out.push(...bad.map((e) => `main: ${e}`));
    else if (!isPerson(String(main))) out.push('main: uma pessoa.');
    else if (lookOf(main)?.some((w) => w === 'sentado' || w === 'costas')) out.push('main: o principal fica de pé e de frente (sem sentado nem costas).');
  }
  if (s.speech !== undefined && !(Array.isArray(s.speech) && s.speech.length <= 500 && s.speech.every((x) => Array.isArray(x) && x.length === 2 && x.every((v) => typeof v === 'number' && Number.isFinite(v)) && x[1] > x[0]))) out.push('speech: [[início, fim], ...] em segundos desde o começo da cena.');
  return out;
}

/** O grupo da cena e, dentro, as figuras com os movimentos. Os ids: <id>_fundo, <id>_principal, <id>_1, <id>_2..., <id>_papel. */
export function sceneOps(p: Project, s: AddSceneSpec): Op[] {
  const def = SCENES.find((d) => d.id === s.scene)!;
  const { width: W, height: H } = p.settings;
  const u = Math.min(W, H) / 1080;
  const shape = H > W * 1.05 ? 'tall' : 'wide';
  const indoor = def.id === 'casa';
  const back = BACK[def.id]?.[shape];
  const dry = !FIXED.has(def.id) && s.place === 'deserto';
  const at = round(s.at ?? 0);
  const duration = round(s.duration ?? sceneDuration(p, at));
  const id = s.id ?? newId('cena');
  const level = frontLevelAt(p, at, at + duration);
  // A ordem do arranjo é a que vale: cada uma entra na frente da anterior.
  const time = { at, duration, inside: id, front: true };
  const ops: Op[] = [{ op: 'addClip', clip: { kind: 'shape', id, name: freshName(p, s.name?.trim() || `Cena: ${def.label}`), start: at, duration, group: { x: 0, y: 0, together: true }, ...(level ? { level } : {}) } as NewClipSpec }];
  const moves: Op[] = [];
  // Em pé, a casa anda para o lado: a janela fica no meio do quadro.
  if (indoor) ops.push({ op: 'addFigure', figure: 'sala', id: `${id}_fundo`, ...time, ...(shape === 'tall' ? { x: round(-612 * (H / 1920)) } : {}) });
  else if (def.id === 'vozDoCeu') ops.push({ op: 'addFigure', figure: 'ceu', id: `${id}_fundo`, ...time, colors: { ceu: '#5fa6da' } });
  else ops.push({ op: 'addFigure', figure: 'campo', id: `${id}_fundo`, ...time, ...(back?.y ? { y: round(back.y * u) } : {}), ...(back?.scale ? { scale: back.scale } : {}), ...(dry ? { colors: DRY.campo } : {}) });
  let n = 0;
  for (const it of LAYOUT[def.id]![shape]) {
    const main = it.role === 'main';
    const figure = main ? (s.main ?? def.main) : dry && it.figure === 'arvore' ? 'pedra' : it.figure;
    const fid = `${id}_${main ? 'principal' : ++n}`;
    const person = isPerson(figure);
    const colors = main
      ? { ...(s.mainColors ?? {}) }
      : { ...it.colors, ...(it.roupa ? { roupa: it.roupa, couro: TONE.couro } : {}), ...(it.manto ? { manto: it.manto } : {}), ...(it.cabelo ? { cabelo: it.cabelo } : {}), ...(dry && it.figure === 'mato' ? DRY.mato : {}) };
    if (indoor) Object.assign(colors, { sombra: INDOOR });
    if (dry && !['nuvem'].includes(figure)) Object.assign(colors, { sombra: DRY.sombra });
    ops.push({ op: 'addFigure', figure, id: fid, ...time, x: round(it.x * u), y: round(it.y * u), scale: it.scale, ...(it.flip ? { flip: true } : {}), ...(Object.keys(colors).length ? { colors } : {}), ...(main ? { name: lookOf(figure) ? `${figureDef(figure)!.label} (principal)` : figureDef(figure)!.label } : {}) });
    const seed = 3 + n * 7;
    const go = (move: MoveId, more: Partial<Extract<Op, { op: 'moveFigure' }>> = {}) => moves.push({ op: 'moveFigure', clipId: fid, move, seed, ...(it.force ? { force: it.force } : {}), ...more });
    if (it.act) moves.push(...it.act({ id: fid, duration, u, ...(s.speech ? { speech: s.speech } : {}) }));
    else if (it.move === 'andar') {
      // O passo dá uns 245 px por segundo na figura de tamanho 1: o ritmo sai da distância, e quem chega para e respira.
      const pace = 245 * it.scale * u;
      const far = WALK[shape] * u;
      const speed = Math.min(1.1, Math.max(0.55, far / (pace * duration)));
      const stop = Math.min(duration, round(far / (pace * speed)));
      go('andar', { speed: round(speed), to: stop });
      if (duration - stop > 1.5) go(main ? 'falar' : 'ouvir', { from: stop });
    } else if (it.move && figure !== 'pedra') go(it.move);
    else if (main) go('falar', s.speech ? { speech: s.speech } : {});
    else if (person) go('ouvir');
    else if (figure === 'ovelhaDeitada') go('abaixar');
    else if (ANIMAL.test(figure)) go('pastar');
  }
  ops.push({ op: 'addFigure', figure: 'papel', id: `${id}_papel`, ...time });
  // Por cima de uma gravação, a cena entra e sai com uma passagem curta; sem nada embaixo, é corte seco.
  const under = (t: number) => p.clips.some((c) => c.kind === 'video' && c.start < t && c.start + c.duration > t);
  const fade: [number, number][] = [
    ...(under(at - 0.1) ? ([[0, 0], [0.2, 1]] as [number, number][]) : []),
    ...(under(at + duration + 0.1) ? ([[duration - 0.2, 1], [duration, 0]] as [number, number][]) : []),
  ];
  if (fade.length) moves.push({ op: 'setKeyframes', clipId: id, prop: 'opacity', keys: fade } as Op);
  return [...ops, ...moves];
}
