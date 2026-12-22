// Efeitos de vídeo (botão Efeitos da linha do tempo): VHS, anos 80, glitch, hacker, filme antigo e câmera. Por fora, o
// efeito é um bloco na faixa Efeitos (a do alto) e muda tudo no trecho que ele cobre: vídeo, imagens, fundos, textos e
// legendas. Por dentro, ele fica num clipe só (vídeo, imagem ou forma, ClipVideoFx) e muda só aquele clipe.
//
// Aqui fica só a conta, sem placa de vídeo: os modelos prontos (receitas com os números de cada camada do defeito), a
// força (0 a 100%), os sorteios de cada quadro (riscos do filme, rajadas do glitch, a faixa de tracking) e os letreiros
// da câmera (REC, contador, data, bateria) com a letra de matriz de pontos das câmeras antigas. O desenho na placa de
// vídeo fica em src/renderer/effectShader.ts. Os sorteios dependem só do quadro e da semente do efeito: a prévia e o
// MP4 saem iguais, quadro a quadro.
//
// O Brilho de metal (tipo "shine") é diferente: não é um shader, é uma faixa de luz que passa na área escolhida (a
// camada toda ou só uma cor dela), pintada nos pixels do quadro pelo mesmo código em todo lugar (src/core/shine.ts).

import { cleanSpan } from './clipFx';
import { mergeShine, normalizeShine, resolveShine, type ShineLook, type ShineSettings, shineAt } from './shine';

export type EffectType = 'vhs' | 'retro' | 'glitch' | 'hacker' | 'film' | 'camera' | 'light' | 'shine';

/** Letreiros da câmera: gravando (visor da filmadora), fita tocando (videocassete) ou câmera de segurança. */
export type CameraMode = 'rec' | 'play' | 'cctv';

export interface CameraOsd {
  mode: CameraMode;
  /** Data mostrada (AAAA-MM-DD). Sem: a data em que o efeito foi posto. */
  date?: string;
  /** Hora no começo do efeito (HH:MM). O relógio anda com o vídeo. */
  time?: string;
  /** Número da câmera (câmera de segurança). */
  cam?: number;
  /** Mostrar a data e a hora (padrão: sim). */
  showDate?: boolean;
}

/** O que a pessoa (ou a IA) muda nos letreiros da câmera: o modo vem do modelo. */
export type CameraFields = Omit<CameraOsd, 'mode'>;

export interface EffectSpec {
  /** O modelo pronto (EFFECT_PRESETS), que também diz o tipo. */
  preset: string;
  /** Semente dos sorteios (riscos, rajadas, ruído): dois blocos do mesmo efeito não repetem o mesmo desenho. */
  seed: number;
  /** Letreiros da câmera (só no tipo câmera). */
  camera?: CameraFields;
  /** Brilho (só no tipo brilho): o que muda da receita do modelo (área, ângulo, largura, risco...). */
  shine?: ShineSettings;
}

/** Os números de um efeito (a receita). Cada tipo usa os seus; os que faltam valem o "limpo" do tipo. */
export type EffectParams = Record<string, number>;

export interface EffectPreset {
  id: string;
  type: EffectType;
  label: string;
  /** Uma linha do que ele faz (dica da galeria e catálogo da IA). */
  hint: string;
  params: EffectParams;
  /** Câmera: os letreiros e o tratamento da imagem embaixo deles (outro efeito, numa força própria). */
  camera?: { mode: CameraMode; base: { preset: string; amount: number } };
}

export const EFFECT_TYPES: { id: EffectType; label: string }[] = [
  { id: 'vhs', label: 'VHS' },
  { id: 'retro', label: 'Anos 80' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'hacker', label: 'Hacker' },
  { id: 'film', label: 'Filme antigo' },
  { id: 'camera', label: 'Câmera' },
  { id: 'light', label: 'Luz' },
  { id: 'shine', label: 'Brilho' },
];

/**
 * O "limpo" de cada tipo: com a força em 0 o quadro sai igual ao de entrada. A força leva cada número do limpo até
 * o valor da receita.
 */
const CLEAN: Record<EffectType, EffectParams> = {
  vhs: {
    soft: 0, // desfoque horizontal da imagem (pontos de vídeo da fita)
    smear: 0, // rastro para a direita (o filtro do aparelho atrasa a imagem)
    sharpen: 0, // contorno claro/escuro em volta das bordas (o "realce" do videocassete)
    chromaBlur: 0, // a cor borrada na horizontal (a fita grava a cor com pouca definição)
    chromaShift: 0, // a cor atrasada para a direita
    chromaNoise: 0, // manchas de cor arrastadas
    lumaNoise: 0, // chuvisco fino
    snow: 0, // riscos brancos (falhas da fita)
    jitter: 0, // tremor de cada linha
    wave: 0, // ondulação lenta das linhas
    headSwitch: 0, // a faixa torta embaixo (troca das cabeças)
    tracking: 0, // faixa de tracking (chiado que anda)
    trackRoll: 0, // a faixa de tracking sobe pela tela
    sat: 1,
    fade: 0, // preto acinzentado
    warm: 0,
    edge: 0, // borda preta irregular nos lados
    colorWobble: 0, // a cor oscilando (fita com defeito)
  },
  retro: {
    curvature: 0,
    mask: 0, // máscara de fósforo (RGB da TV de tubo)
    scan: 0, // linhas de varredura
    lines: 480, // quantas linhas de varredura
    bloom: 0,
    sat: 1,
    fade: 0,
    warm: 0,
    contrast: 1,
    aberration: 0,
    grain: 0,
    vignette: 0,
    soft: 0,
    tint: 0, // força das cores de sombra e luz
    shadowR: 0,
    shadowG: 0,
    shadowB: 0,
    highR: 1,
    highG: 1,
    highB: 1,
    mono: 0,
    flicker: 0,
  },
  glitch: {
    rate: 0, // rajadas por segundo
    burst: 0, // quanto dura cada rajada (quadros)
    slices: 0, // faixas deslocadas
    blocks: 0, // blocos corrompidos (compressão quebrada)
    blockSize: 16,
    rgb: 0, // separação das cores
    dct: 0, // padrão de compressão nos blocos
    corrupt: 0, // cores trocadas e posterizadas
    base: 0, // tremor fino o tempo todo
  },
  hacker: {
    mono: 0,
    hue: 0.36,
    rain: 0,
    darken: 0,
    scan: 0,
    glow: 0,
    glitch: 0,
    flicker: 0,
    vignette: 0,
  },
  film: {
    grain: 0,
    grainSize: 1.4,
    bw: 0,
    sepia: 0,
    warm: 0,
    fade: 0,
    contrast: 1,
    sat: 1,
    flicker: 0,
    weave: 0,
    dust: 0,
    scratches: 0,
    hair: 0,
    vignette: 0,
    gate: 0,
    halation: 0,
    soft: 0,
    jump: 0,
  },
  camera: {},
  light: {
    bloom: 0, // brilho colado em volta do que é claro
    haze: 0, // névoa larga de luz (filtro de lente "mist")
    streak: 0, // risco azul na horizontal em volta das luzes (lente anamórfica)
    rays: 0, // raios saindo do que é claro, na direção contrária à fonte de luz
    leak: 0, // luz vazando pelos cantos do filme
    duo: 0, // duas luzes coloridas, uma de cada lado
    police: 0, // giroflex: vermelho e azul piscando, um de cada lado
    dark: 0, // cena escurecida (para as luzes aparecerem)
    sat: 1,
    contrast: 1,
    warm: 0,
    vignette: 0,
  },
  // O brilho não passa pelo shader: a receita são os números dele (src/core/shine.ts).
  shine: {},
};
/** O limpo de cada tipo (para os testes). */
export const EFFECT_CLEAN: Readonly<typeof CLEAN> = CLEAN;

export const EFFECT_PRESETS: EffectPreset[] = [
  // ---------- VHS ----------
  {
    id: 'vhs-caseira',
    type: 'vhs',
    label: 'Fita caseira',
    hint: 'Fita VHS boa, de festa de família: cor vazando, imagem macia, chiado leve e a faixa torta embaixo.',
    params: { soft: 1.25, smear: 1.6, sharpen: 1.4, chromaBlur: 5.5, chromaShift: 2.2, chromaNoise: 0.04, lumaNoise: 0.03, snow: 0.18, jitter: 0.35, wave: 0.55, headSwitch: 1, sat: 0.86, fade: 0.045, warm: 0.25, edge: 0.6 },
  },
  {
    id: 'vhs-gasta',
    type: 'vhs',
    label: 'Fita gasta',
    hint: 'Fita muito assistida, gravada em LP: mais borrada, cor desbotada e escorrida, tremor e chiado de tracking embaixo.',
    params: { soft: 1.9, smear: 2.6, sharpen: 1.6, chromaBlur: 8.5, chromaShift: 3.6, chromaNoise: 0.075, lumaNoise: 0.045, snow: 0.55, jitter: 0.75, wave: 1.4, headSwitch: 1.35, tracking: 0.3, sat: 0.7, fade: 0.075, warm: 0.12, edge: 1, colorWobble: 0.25 },
  },
  {
    id: 'vhs-defeito',
    type: 'vhs',
    label: 'Fita com defeito',
    hint: 'Fita mastigada: faixas de chiado subindo pela tela, linhas pulando, cor oscilando e falhas brancas.',
    params: { soft: 1.7, smear: 2.3, sharpen: 1.5, chromaBlur: 8, chromaShift: 3.2, chromaNoise: 0.11, lumaNoise: 0.055, snow: 1, jitter: 1.3, wave: 2.4, headSwitch: 1.6, tracking: 1, trackRoll: 1, sat: 0.74, fade: 0.06, warm: 0.1, edge: 1.2, colorWobble: 0.8 },
  },
  // ---------- Anos 80 ----------
  {
    id: 'retro-cor',
    type: 'retro',
    label: 'Cor anos 80',
    hint: 'As cores de filme dos anos 80: quentes, pretos lavados, brilho em volta das luzes e grão fino.',
    params: { scan: 0.12, lines: 540, bloom: 0.55, sat: 1.1, fade: 0.08, warm: 0.35, contrast: 0.95, aberration: 0.55, grain: 0.22, vignette: 0.35, soft: 0.55, tint: 0.3, shadowR: 0.2, shadowG: 0.12, shadowB: 0.34, highR: 1, highG: 0.86, highB: 0.66 },
  },
  {
    id: 'retro-tv',
    type: 'retro',
    label: 'TV de tubo',
    hint: 'O vídeo numa TV de tubo: tela curva, linhas, os pontinhos RGB do vidro e brilho em volta das luzes.',
    params: { curvature: 0.13, mask: 0.55, scan: 0.75, lines: 300, bloom: 0.6, sat: 1.08, fade: 0.02, warm: 0.06, contrast: 1.05, aberration: 0.45, grain: 0.06, vignette: 0.45, soft: 0.3, flicker: 0.25 },
  },
  {
    id: 'retro-neon',
    type: 'retro',
    label: 'Neon synthwave',
    hint: 'Clima synthwave: sombras roxas, luzes rosa, muito brilho, linhas finas e cores separadas nas bordas.',
    params: { scan: 0.35, lines: 540, bloom: 0.6, sat: 1.2, fade: 0.03, contrast: 1.12, aberration: 1.1, grain: 0.12, vignette: 0.55, soft: 0.3, tint: 0.8, shadowR: 0.12, shadowG: 0.04, shadowB: 0.4, highR: 1, highG: 0.52, highB: 0.86 },
  },
  // ---------- Glitch ----------
  {
    id: 'glitch-leve',
    type: 'glitch',
    label: 'Glitch leve',
    hint: 'Falhas digitais rápidas de vez em quando: faixas que pulam e cores separadas por um instante.',
    params: { rate: 0.7, burst: 4, slices: 0.6, blocks: 0.25, blockSize: 16, rgb: 0.6, dct: 0.4, corrupt: 0.2, base: 0.15 },
  },
  {
    id: 'glitch-digital',
    type: 'glitch',
    label: 'Glitch digital',
    hint: 'Sinal digital quebrando: blocos de compressão, quadradinhos fora do lugar, faixas e cores separadas.',
    params: { rate: 1.7, burst: 7, slices: 1, blocks: 0.7, blockSize: 16, rgb: 1, dct: 1, corrupt: 0.6, base: 0.35 },
  },
  {
    id: 'glitch-pane',
    type: 'glitch',
    label: 'Pane total',
    hint: 'O sinal caindo de vez: falhas o tempo todo, blocos grandes, cores trocadas e a imagem rasgando.',
    params: { rate: 5, burst: 10, slices: 1.4, blocks: 1.2, blockSize: 24, rgb: 1.6, dct: 1.2, corrupt: 1, base: 0.8 },
  },
  // ---------- Hacker ----------
  {
    id: 'hacker-terminal',
    type: 'hacker',
    label: 'Terminal verde',
    hint: 'Monitor de fósforo verde: imagem em tons de verde, linhas finas, brilho e pequenas falhas.',
    params: { mono: 1, hue: 0.36, scan: 0.6, glow: 0.6, glitch: 0.2, flicker: 0.3, vignette: 0.5 },
  },
  {
    id: 'hacker-chuva',
    type: 'hacker',
    label: 'Chuva de código',
    hint: 'Código caindo em colunas na frente do vídeo verde, com a ponta de cada coluna acesa.',
    params: { mono: 0.85, hue: 0.36, rain: 1, darken: 0.45, scan: 0.3, glow: 0.7, glitch: 0.12, flicker: 0.15, vignette: 0.45 },
  },
  {
    id: 'hacker-invasao',
    type: 'hacker',
    label: 'Invasão',
    hint: 'Alerta vermelho de sistema invadido: imagem vermelha, código caindo, falhas fortes e tela piscando.',
    params: { mono: 1, hue: 0.0, rain: 0.4, darken: 0.25, scan: 0.6, glow: 0.65, glitch: 0.85, flicker: 0.6, vignette: 0.55 },
  },
  // ---------- Filme antigo ----------
  {
    id: 'filme-pb',
    type: 'film',
    label: 'Filme P&B antigo',
    hint: 'Cinema mudo: preto e branco, grão forte, luz piscando, riscos, poeira, fios de cabelo e a imagem balançando.',
    params: { grain: 0.55, grainSize: 1.5, bw: 1, sepia: 0.12, fade: 0.06, contrast: 1.28, flicker: 0.09, weave: 0.7, dust: 0.75, scratches: 0.7, hair: 0.35, vignette: 0.7, soft: 0.55, jump: 0.35 },
  },
  {
    id: 'filme-super8',
    type: 'film',
    label: 'Super 8',
    hint: 'Filme caseiro dos anos 70: cores quentes, bordas arredondadas, grão, brilho vermelho nas luzes e a imagem dançando.',
    params: { grain: 0.42, grainSize: 1.9, warm: 0.35, fade: 0.1, contrast: 1.1, sat: 1.1, flicker: 0.045, weave: 1, dust: 0.35, scratches: 0.15, hair: 0.15, vignette: 0.5, gate: 1, halation: 0.5, soft: 0.85 },
  },
  {
    id: 'filme-sepia',
    type: 'film',
    label: 'Sépia',
    hint: 'Foto antiga em movimento: tons de sépia, grão, poeira, riscos finos e cantos escuros.',
    params: { grain: 0.4, grainSize: 1.5, bw: 1, sepia: 1, fade: 0.08, contrast: 1.12, flicker: 0.05, weave: 0.45, dust: 0.45, scratches: 0.4, hair: 0.2, vignette: 0.6, soft: 0.45, jump: 0.1 },
  },
  // ---------- Câmera ----------
  {
    id: 'camera-rec',
    type: 'camera',
    label: 'Gravando (REC)',
    hint: 'Visor de filmadora: REC piscando, contador andando, bateria, data e hora, cantos do visor e imagem de fita.',
    params: {},
    camera: { mode: 'rec', base: { preset: 'vhs-caseira', amount: 0.45 } },
  },
  {
    id: 'camera-play',
    type: 'camera',
    label: 'Fita tocando (PLAY)',
    hint: 'Fita no videocassete: PLAY ▶ no canto, velocidade SP, contador, data e a imagem com cara de VHS.',
    params: {},
    camera: { mode: 'play', base: { preset: 'vhs-caseira', amount: 0.85 } },
  },
  {
    id: 'camera-seguranca',
    type: 'camera',
    label: 'Câmera de segurança',
    hint: 'Câmera de vigilância: CAM 01, data e hora com segundos, imagem cinza com lente curva, linhas e chuvisco.',
    params: {},
    camera: { mode: 'cctv', base: { preset: 'cctv', amount: 1 } },
  },
  // ---------- Luz ----------
  {
    id: 'luz-suave',
    type: 'light',
    label: 'Brilho suave',
    hint: 'Filtro de lente de cinema: as luzes ganham um halo macio e a imagem fica com ar de sonho.',
    params: { bloom: 0.8, haze: 0.7, sat: 1.05, contrast: 1.04, warm: 0.12, vignette: 0.15 },
  },
  {
    id: 'luz-vazando',
    type: 'light',
    label: 'Luz vazando',
    hint: 'Luz laranja e rosa entrando pelos cantos e andando devagar, como em filme de rolo com a câmera entreaberta.',
    params: { leak: 0.85, bloom: 0.25, haze: 0.2, warm: 0.3, sat: 1.06 },
  },
  {
    id: 'luz-raios',
    type: 'light',
    label: 'Raios de sol',
    hint: 'Raios de luz descem do que é claro no alto da imagem, como sol passando por janela ou árvores.',
    params: { rays: 0.9, haze: 0.25, warm: 0.4, contrast: 1.05, vignette: 0.2 },
  },
  {
    id: 'luz-cinema',
    type: 'light',
    label: 'Reflexo de cinema',
    hint: 'Risco azul na horizontal saindo das luzes, como na lente anamórfica dos filmes de ação.',
    params: { streak: 0.9, bloom: 0.3, contrast: 1.08, sat: 1.04, warm: -0.12, vignette: 0.25 },
  },
  {
    id: 'luz-noite-neon',
    type: 'light',
    label: 'Noite neon',
    hint: 'Escurece a cena e banha a imagem de rosa de um lado e azul do outro, como rua de letreiros. Combina com texto em neon.',
    params: { duo: 0.8, dark: 0.45, bloom: 0.6, haze: 0.35, contrast: 1.1, sat: 1.1, vignette: 0.45 },
  },
  {
    id: 'luz-policia',
    type: 'light',
    label: 'Polícia',
    hint: 'Giroflex: luz vermelha e azul piscando, uma de cada lado, com a cena mais escura.',
    params: { police: 1, dark: 0.35, bloom: 0.4, haze: 0.2, contrast: 1.08, vignette: 0.35 },
  },
  // ---------- Brilho (src/core/shine.ts) ----------
  {
    id: 'brilho-metal',
    type: 'shine',
    label: 'Brilho de metal',
    hint: 'Uma faixa de luz passa na diagonal, como o sol num metal polido, com um risco fino atrás; os detalhes escuros ficam em relevo.',
    params: { angle: 28, width: 80, halo: 30, haloWidth: 350, streak: 85, streakGap: 95, streakWidth: 20, texture: 100, relief: 55 },
  },
  {
    id: 'brilho-vidro',
    type: 'shine',
    label: 'Brilho de vidro',
    hint: 'Um reflexo largo e macio passa na diagonal, como luz num vidro ou num plástico brilhante.',
    params: { angle: 35, width: 170, halo: 22, haloWidth: 500, streak: 0, texture: 0, relief: 0 },
  },
  {
    id: 'brilho-fino',
    type: 'shine',
    label: 'Reflexo fino',
    hint: 'Um reflexo fino e forte, com um segundo risco colado: bom em letras e logos pequenas.',
    params: { angle: 22, width: 34, halo: 15, haloWidth: 160, streak: 70, streakGap: 46, streakWidth: 10, texture: 45, relief: 25 },
  },
];

/** Receitas que só servem de base para a câmera (não aparecem na galeria). */
const BASE_PRESETS: EffectPreset[] = [
  {
    id: 'cctv',
    type: 'retro',
    label: 'Câmera de segurança (imagem)',
    hint: '',
    params: { curvature: 0.07, scan: 0.3, lines: 480, bloom: 0.25, sat: 1, mono: 0.94, fade: 0.05, contrast: 1.18, grain: 0.38, vignette: 0.45, soft: 0.6, tint: 0.35, shadowR: 0.02, shadowG: 0.06, shadowB: 0.05, highR: 0.92, highG: 1, highB: 0.94, flicker: 0.15 },
  },
];

export const EFFECT_PRESET_IDS = EFFECT_PRESETS.map((e) => e.id);
export const isEffectPreset = (id: unknown): id is string => typeof id === 'string' && EFFECT_PRESET_IDS.includes(id);
export const effectPreset = (id: string): EffectPreset | undefined => EFFECT_PRESETS.find((e) => e.id === id) ?? BASE_PRESETS.find((e) => e.id === id);
export const effectTypeLabel = (t: EffectType): string => EFFECT_TYPES.find((e) => e.id === t)?.label ?? t;
/** Força padrão de um efeito novo (0 a 100). */
export const EFFECT_DEFAULT_AMOUNT = 100;
/** Duração de um efeito novo sem vídeo embaixo (s). */
export const EFFECT_DEFAULT_DURATION = 5;

/** Nome do bloco na linha do tempo e nas camadas (ex.: "VHS: Fita gasta"). */
export function effectName(preset: string): string {
  const p = effectPreset(preset);
  return p ? `${effectTypeLabel(p.type)}: ${p.label}` : 'Efeito';
}

// ---------- sorteios ----------

/** Número de 0 a 1 que só depende das entradas (o mesmo em qualquer computador). */
export function rand(...n: number[]): number {
  let h = 0x811c9dc5;
  for (const v of n) {
    // Inteiros (quadro, semente, índice): o número entra bit a bit.
    let x = Math.floor(v) | 0;
    for (let i = 0; i < 4; i++) {
      h ^= x & 0xff;
      h = Math.imul(h, 0x01000193);
      x >>>= 8;
    }
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Ruído suave de 1 dimensão (o mesmo valor em x inteiro; curva macia entre eles), de -1 a 1. */
export function smoothNoise(x: number, ...salt: number[]): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = rand(i, ...salt) * 2 - 1;
  const b = rand(i + 1, ...salt) * 2 - 1;
  return a + (b - a) * u;
}

/** Uma faixa deslocada pelo glitch: de `y0` a `y1` (0 a 1 da altura), andando `dx` (fração da largura). */
export interface GlitchSlice {
  y0: number;
  y1: number;
  dx: number;
}

/** Um risco do filme: posição x (0 a 1), largura (pontos da imagem de 1080), força e claro (1) ou escuro (-1). */
export interface FilmScratch {
  x: number;
  width: number;
  alpha: number;
  polarity: number;
}

/** Um fio de cabelo no filme: começo (0 a 1), direção (radianos), comprimento (fração do lado menor), curva e força. */
export interface FilmHair {
  x: number;
  y: number;
  angle: number;
  length: number;
  curl: number;
  alpha: number;
}

/** Tudo o que o desenho de um quadro precisa: números já com a força aplicada e os sorteios do quadro. */
export interface EffectFrame {
  type: Exclude<EffectType, 'camera' | 'shine'>;
  /** Força (0 a 1). */
  amount: number;
  params: EffectParams;
  /** Quadro (a partir do começo do efeito) e tempo (s). */
  frame: number;
  time: number;
  /** Semente (0 a 1000). */
  seed: number;
  /** Glitch: quanto a rajada está forte neste quadro (0 a 1) e a semente dos blocos. */
  glitch?: { on: number; seed: number; slices: GlitchSlice[]; rgb: number; blocks: number };
  /** VHS: centro das faixas de tracking (0 a 1, de cima para baixo) e altura (fração da altura). */
  tracking?: { bands: { y: number; h: number; k: number }[]; wobble: number };
  /** Filme: brilho do quadro, balanço (fração do quadro), riscos e cabelos. */
  film?: { flicker: number; weaveX: number; weaveY: number; jump: number; scratches: FilmScratch[]; hairs: FilmHair[] };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** A receita com a força aplicada: cada número sai do "limpo" do tipo e vai até o da receita. */
export function paramsAt(type: Exclude<EffectType, 'camera' | 'shine'>, recipe: EffectParams, amount: number): EffectParams {
  const clean = CLEAN[type];
  const out: EffectParams = { ...clean };
  const a = clamp01(amount);
  for (const [k, v] of Object.entries(recipe)) {
    const c = clean[k] ?? 0;
    // Números de "forma" (quantas linhas, tamanho do bloco, matiz) não mudam com a força: só a intensidade muda.
    out[k] = k === 'lines' || k === 'blockSize' || k === 'hue' || k === 'grainSize' || k === 'burst' ? v : c + (v - c) * a;
  }
  return out;
}

/**
 * O quadro `frame` (contado do começo do efeito, no FPS do projeto) de um efeito que não é câmera: a receita com a
 * força e os sorteios. `null` para a câmera (ela vira a base dela, por cameraBase).
 */
export function effectFrame(presetId: string, amount: number, frame: number, fps: number, seed: number): EffectFrame | null {
  const pr = effectPreset(presetId);
  if (!pr || pr.type === 'camera' || pr.type === 'shine') return null;
  const type = pr.type;
  const params = paramsAt(type, pr.params, amount);
  const time = frame / fps;
  const out: EffectFrame = { type, amount: clamp01(amount), params, frame, time, seed: seed % 1000 };
  if (type === 'glitch' || (type === 'hacker' && params.glitch > 0)) out.glitch = glitchAt(type === 'hacker' ? hackerGlitch(params) : params, frame, fps, seed);
  if (type === 'vhs') out.tracking = trackingAt(params, frame, fps, seed);
  if (type === 'film') out.film = filmAt(params, frame, fps, seed);
  return out;
}

/** A câmera: o efeito da imagem embaixo dos letreiros (com a força da câmera vezes a da base). */
export function cameraBase(presetId: string, amount: number): { preset: string; amount: number } | null {
  const pr = effectPreset(presetId);
  if (!pr?.camera) return null;
  return { preset: pr.camera.base.preset, amount: clamp01(amount) * pr.camera.base.amount };
}

/** O glitch do hacker: rajadas mais raras e menores, só de faixas e cores. */
function hackerGlitch(p: EffectParams): EffectParams {
  const g = p.glitch;
  return { rate: 0.4 + 2.2 * g, burst: 5, slices: 0.9 * g, blocks: 0.15 * g, blockSize: 16, rgb: 0.7 * g, dct: 0, corrupt: 0, base: 0.1 * g };
}

/**
 * As rajadas do glitch no quadro `f`: cada quadro pode começar uma rajada (chance = rajadas por segundo ÷ FPS), que
 * dura alguns quadros e treme (falha digital não é suave). Dentro dela, faixas da imagem andam para os lados.
 */
export function glitchAt(p: EffectParams, f: number, fps: number, seed: number): NonNullable<EffectFrame['glitch']> {
  const rate = Math.max(0, p.rate);
  const burstFrames = Math.max(1, Math.round((p.burst || 4) * (fps / 30)));
  let on = 0;
  let start = -1;
  if (rate > 0) {
    // Uma rajada por janela de 1/rajadas-por-segundo, num ponto sorteado dela (e às vezes nenhuma): irregular, mas sem
    // passar segundos sem nada nem amontoar tudo num lugar.
    const win = Math.max(1, fps / rate);
    const wi = Math.floor(f / win);
    for (let w = wi; w >= Math.max(0, wi - Math.ceil((burstFrames * 2) / win) - 1); w--) {
      // A primeira janela sempre tem rajada, logo no começo: um glitch curto "na virada" falha na hora. Depois, às
      // vezes a janela fica sem rajada, mas nunca duas seguidas (senão o glitch leve podia passar 5 s ou mais sem nada).
      if (w > 0 && rand(seed, w, 15) > 0.85 && !(w > 1 && rand(seed, w - 1, 15) > 0.85)) continue;
      const s = w === 0 ? Math.floor(rand(seed, w, 11) * Math.min(win * 0.3, fps * 0.15)) : Math.floor(w * win + rand(seed, w, 11) * win * 0.85);
      if (s > f) continue;
      const len = Math.max(1, Math.round(burstFrames * (0.5 + rand(seed, s, 12))));
      if (f - s < len) {
        const strength = 0.55 + 0.45 * rand(seed, s, 13);
        // A rajada pisca: alguns quadros dentro dela vêm mais fracos.
        const flick = rand(seed, f, 14) < 0.3 ? 0.35 : 1;
        const v = strength * flick;
        if (v > on) {
          on = v;
          start = s;
        }
      }
    }
  }
  const slices: GlitchSlice[] = [];
  const nSlices = on > 0 ? Math.min(8, Math.round((1 + rand(seed, f, 20) * 5) * Math.min(1.5, p.slices))) : 0;
  for (let i = 0; i < nSlices; i++) {
    const y0 = rand(seed, f, 21, i);
    const h = 0.004 + Math.pow(rand(seed, f, 22, i), 2.2) * 0.14;
    const dir = rand(seed, f, 23, i) < 0.5 ? -1 : 1;
    const dx = dir * (0.01 + Math.pow(rand(seed, f, 24, i), 1.6) * 0.16) * on * Math.min(1.6, p.slices);
    slices.push({ y0, y1: Math.min(1, y0 + h), dx });
  }
  return {
    on: clamp01(on),
    seed: start >= 0 ? Math.floor(rand(seed, start, f, 30) * 997) : 0,
    slices,
    rgb: (p.rgb * on * (0.6 + 0.8 * rand(seed, f, 31))) as number,
    blocks: p.blocks * on,
  };
}

/** A faixa de tracking do VHS: perto do pé da tela (parada, tremendo) ou subindo pela tela (fita com defeito). */
function trackingAt(p: EffectParams, f: number, fps: number, seed: number): NonNullable<EffectFrame['tracking']> {
  const t = f / fps;
  const bands: { y: number; h: number; k: number }[] = [];
  if (p.tracking > 0.001) {
    if (p.trackRoll > 0.5) {
      // Duas faixas subindo em velocidades diferentes, com a força oscilando.
      for (let i = 0; i < 2; i++) {
        const speed = 0.11 + 0.07 * i + 0.03 * rand(seed, i, 40);
        const y = 1.15 - (((t * speed + rand(seed, i, 41)) % 1.3) + 1.3) % 1.3;
        const k = p.tracking * (0.55 + 0.45 * (0.5 + 0.5 * smoothNoise(t * 1.7, seed, i, 42)));
        bands.push({ y, h: 0.045 + 0.03 * i, k });
      }
    } else {
      const y = 0.93 + 0.015 * smoothNoise(t * 2.3, seed, 43);
      bands.push({ y, h: 0.035, k: p.tracking * (0.7 + 0.3 * smoothNoise(t * 3.1, seed, 44)) });
    }
  }
  return { bands, wobble: p.colorWobble * smoothNoise(t * 2.2, seed, 45) };
}

/**
 * O filme no quadro `f`: o brilho piscando, o balanço da imagem na janela do projetor, os pulos de emenda, os riscos
 * (que ficam alguns segundos, andando de leve) e os fios de cabelo (de vez em quando, perto da borda).
 */
function filmAt(p: EffectParams, f: number, fps: number, seed: number): NonNullable<EffectFrame['film']> {
  const t = f / fps;
  // Piscar: um sorteio por quadro (a luz do projetor) mais uma oscilação lenta.
  const flicker = 1 + p.flicker * (0.65 * (rand(seed, f, 50) * 2 - 1) + 0.35 * smoothNoise(t * 3, seed, 51));
  // Balanço: lento e um tremor por quadro, mais na vertical (o filme sobe e desce na janela).
  const w = p.weave * 0.0016;
  const weaveX = w * (0.7 * smoothNoise(t * 1.3, seed, 52) + 0.3 * (rand(seed, f, 53) * 2 - 1));
  const weaveY = w * 1.4 * (0.6 * smoothNoise(t * 1.7, seed, 54) + 0.4 * (rand(seed, f, 55) * 2 - 1));
  // Pulo de emenda: raro, 1 ou 2 quadros com a imagem fora do lugar.
  let jump = 0;
  if (p.jump > 0) {
    const win = Math.floor(f / 2);
    if (rand(seed, win, 56) < p.jump * 0.012) jump = (rand(seed, win, 57) < 0.5 ? -1 : 1) * (0.03 + 0.08 * rand(seed, win, 58));
  }
  const scratches: FilmScratch[] = [];
  if (p.scratches > 0) {
    // Cada risco vive numa janela de ~1,5 a 4 s; em cada janela, a chance de ele existir cresce com a força.
    for (let i = 0; i < 4; i++) {
      const span = 1.5 + 2.5 * rand(seed, i, 60);
      const win = Math.floor((t + rand(seed, i, 61) * span) / span);
      if (rand(seed, i, win, 62) > p.scratches * (i < 2 ? 0.9 : 0.5)) continue;
      // Some e volta (o risco não aparece em todos os quadros).
      if (rand(seed, i, f, 63) < 0.12) continue;
      const x0 = 0.08 + 0.84 * rand(seed, i, win, 64);
      const x = x0 + 0.004 * smoothNoise(t * 2, seed, i, 65) + 0.0012 * (rand(seed, i, f, 66) * 2 - 1);
      scratches.push({ x, width: 0.7 + 1.6 * rand(seed, i, win, 67), alpha: (0.35 + 0.55 * rand(seed, i, f, 68)) * Math.min(1, p.scratches * 1.2), polarity: rand(seed, i, win, 69) < 0.7 ? 1 : -1 });
    }
  }
  const hairs: FilmHair[] = [];
  if (p.hair > 0) {
    for (let i = 0; i < 2; i++) {
      const span = 0.6 + 0.8 * rand(seed, i, 70);
      const win = Math.floor(t / span);
      if (rand(seed, i, win, 71) > p.hair * 0.35) continue;
      // Perto de uma borda (o cabelo preso na janela do projetor), tremendo um pouco a cada quadro.
      const side = Math.floor(rand(seed, i, win, 72) * 4);
      const along = 0.15 + 0.7 * rand(seed, i, win, 73);
      const x = side === 0 ? 0.03 : side === 1 ? 0.97 : along;
      const y = side === 2 ? 0.04 : side === 3 ? 0.96 : along;
      hairs.push({
        x: x + 0.002 * (rand(seed, i, f, 74) * 2 - 1),
        y: y + 0.002 * (rand(seed, i, f, 75) * 2 - 1),
        angle: rand(seed, i, win, 76) * Math.PI * 2,
        length: 0.05 + 0.1 * rand(seed, i, win, 77),
        curl: (rand(seed, i, win, 78) * 2 - 1) * 2.5,
        alpha: 0.55 + 0.35 * rand(seed, i, win, 79),
      });
    }
  }
  return { flicker, weaveX, weaveY, jump, scratches, hairs };
}

// ---------- letreiros da câmera ----------

/** A letra de matriz de pontos (5×7) dos letreiros de filmadora e videocassete. */
const GLYPHS: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '10001', '11001', '10101', '10011', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '/': ['00001', '00001', '00010', '00100', '01000', '10000', '10000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  // ▶ (tocar), ● (gravando) e ❚❚ (pausa) na mesma grade.
  '▶': ['10000', '11000', '11100', '11110', '11100', '11000', '10000'],
  '●': ['00000', '01110', '11111', '11111', '11111', '01110', '00000'],
};

const MONTHS = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

/** Um letreiro: o texto, onde fica (fração da largura e da altura do quadro, pelo canto) e a cor. */
export interface OsdItem {
  text: string;
  /** Canto de onde o texto parte: x e y do canto (0 a 1). */
  x: number;
  y: number;
  align: 'left' | 'right';
  color: string;
  /** Tamanho da letra em relação ao padrão. */
  size?: number;
}

/** Os desenhos que não são letra: bateria, cantos do visor. */
export interface OsdShape {
  kind: 'battery' | 'corners';
  x: number;
  y: number;
  /** Bateria: tracinhos cheios (0 a 3). */
  level?: number;
}

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0');

/** Data de hoje no formato do campo (AAAA-MM-DD). */
export function todayIso(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A data (AAAA-MM-DD) mais `secs` segundos a partir de `time` (HH:MM): o dia pode virar. */
function clockAt(osd: CameraOsd, secs: number): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const [y, mo, d] = (osd.date && /^\d{4}-\d{2}-\d{2}$/.test(osd.date) ? osd.date : todayIso()).split('-').map(Number);
  const [h0, mi0] = (osd.time && /^\d{1,2}:\d{2}$/.test(osd.time) ? osd.time : '10:30').split(':').map(Number);
  const base = Date.UTC(y, mo - 1, d, h0, mi0, 0) + Math.floor(Math.max(0, secs)) * 1000;
  const t = new Date(base);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds() };
}

/** Os letreiros da câmera no tempo `local` (s desde o começo do efeito). */
export function cameraOsd(osd: CameraOsd, local: number): { items: OsdItem[]; shapes: OsdShape[] } {
  const items: OsdItem[] = [];
  const shapes: OsdShape[] = [];
  const c = clockAt(osd, local);
  const secs = Math.floor(Math.max(0, local));
  const counter = `${Math.floor(secs / 3600)}:${pad((secs / 60) % 60)}:${pad(secs % 60)}`;
  const showDate = osd.showDate !== false;
  const white = '#f4f4f0';
  if (osd.mode === 'rec') {
    // O ● pisca uma vez por segundo (aceso na primeira metade).
    const blink = local % 1 < 0.6;
    items.push({ text: blink ? '●' : ' ', x: 0.075, y: 0.085, align: 'left', color: '#ff2a2a' });
    items.push({ text: 'REC', x: 0.075, y: 0.085, align: 'left', color: white, size: 1 });
    items.push({ text: counter, x: 0.075, y: 0.085, align: 'left', color: white });
    shapes.push({ kind: 'battery', x: 0.925, y: 0.085, level: 3 });
    items.push({ text: 'SP', x: 0.925, y: 0.085, align: 'right', color: white });
    if (showDate) {
      // Embaixo, a data fica na última linha e a hora em cima dela.
      items.push({ text: `${pad(c.d)} ${MONTHS[c.mo - 1]} ${c.y}`, x: 0.925, y: 0.915, align: 'right', color: white });
      items.push({ text: `${pad(c.h)}:${pad(c.mi)}`, x: 0.925, y: 0.915, align: 'right', color: white });
    }
    shapes.push({ kind: 'corners', x: 0.04, y: 0.05 });
  } else if (osd.mode === 'play') {
    items.push({ text: 'PLAY ▶', x: 0.075, y: 0.085, align: 'left', color: white });
    items.push({ text: 'SP', x: 0.075, y: 0.085, align: 'left', color: white });
    items.push({ text: counter, x: 0.925, y: 0.085, align: 'right', color: white });
    if (showDate) {
      items.push({ text: `${pad(c.d)} ${MONTHS[c.mo - 1]} ${c.y}`, x: 0.075, y: 0.915, align: 'left', color: white });
      items.push({ text: `${pad(c.h)}:${pad(c.mi)}`, x: 0.075, y: 0.915, align: 'left', color: white });
    }
  } else {
    const cam = Math.min(99, Math.max(1, Math.round(osd.cam ?? 1)));
    items.push({ text: `CAM ${pad(cam)}`, x: 0.06, y: 0.07, align: 'left', color: white });
    if (showDate) {
      items.push({ text: `${pad(c.d)}/${pad(c.mo)}/${c.y}`, x: 0.94, y: 0.07, align: 'right', color: white });
      items.push({ text: `${pad(c.h)}:${pad(c.mi)}:${pad(c.s)}`, x: 0.94, y: 0.07, align: 'right', color: white });
    }
    const blink = local % 1 < 0.6;
    items.push({ text: blink ? '● REC' : '  REC', x: 0.06, y: 0.93, align: 'left', color: '#ff3b3b' });
  }
  return { items, shapes };
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Largura de um texto na letra de pontos, em "pontos" (5 por letra mais 1 de espaço). */
export function osdTextWidth(text: string): number {
  return Math.max(0, [...text].length * 6 - 1);
}

/**
 * Desenha os letreiros no quadro de `W`×`H` (pixels do projeto, já na escala do contexto). Letra de pontos branca com
 * contorno preto, um pouco borrada, como o gerador de letreiros das câmeras antigas. Os itens no mesmo canto descem
 * (ou sobem, embaixo) um embaixo do outro; os do mesmo canto e linha seguem lado a lado quando cabem.
 */
export function drawCameraOsd(ctx: Ctx2D, W: number, H: number, osd: { items: OsdItem[]; shapes: OsdShape[] }, mode: CameraMode): void {
  const S = Math.min(W, H);
  // Tamanho do ponto da letra: no lado menor cabem ~190 pontos (letra de ~3,7% da altura num vídeo deitado).
  const dot = S / 190;
  const lineH = dot * 10;
  ctx.save();
  // Cantos do visor primeiro (atrás das letras).
  for (const sh of osd.shapes) {
    if (sh.kind !== 'corners') continue;
    const mx = W * sh.x;
    const my = H * sh.y;
    const len = S * 0.07;
    const lw = Math.max(1, dot * 0.9);
    const path = (g: Ctx2D) => {
      g.beginPath();
      for (const [cx, cy, sx, sy] of [
        [mx, my, 1, 1],
        [W - mx, my, -1, 1],
        [mx, H - my, 1, -1],
        [W - mx, H - my, -1, -1],
      ]) {
        g.moveTo(cx, cy + sy * len);
        g.lineTo(cx, cy);
        g.lineTo(cx + sx * len, cy);
      }
    };
    ctx.lineJoin = 'miter';
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = lw * 2.6;
    path(ctx);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(244,244,240,0.92)';
    ctx.lineWidth = lw;
    path(ctx);
    ctx.stroke();
  }
  // Letras: cada canto empilha as suas.
  const stacks = new Map<string, number>();
  const rowOf = (it: OsdItem) => {
    const key = `${it.x}|${it.y}|${it.align}`;
    const n = stacks.get(key) ?? 0;
    stacks.set(key, n + 1);
    return n;
  };
  // REC: o ● e a palavra REC ficam na mesma linha.
  const sameLine = (i: number) => mode === 'rec' && i === 1;
  let lastRow = 0;
  osd.items.forEach((it, i) => {
    const row = sameLine(i) ? lastRow : rowOf(it);
    lastRow = row;
    const sz = dot * (it.size ?? 1);
    const down = it.y < 0.5;
    const y0 = down ? H * it.y + row * lineH : H * it.y - (row + 1) * lineH + dot * 3;
    let x0 = it.align === 'left' ? W * it.x : W * it.x - osdTextWidth(it.text) * sz;
    if (sameLine(i)) x0 += 7 * sz;
    drawDots(ctx, it.text, x0, y0, sz, it.color);
  });
  for (const sh of osd.shapes) {
    if (sh.kind !== 'battery') continue;
    const row = rowOf({ text: '', x: sh.x, y: sh.y, align: 'right', color: '' });
    const w = dot * 15;
    const h = dot * 7;
    const x = W * sh.x - w;
    const y = H * sh.y + row * lineH;
    drawBattery(ctx, x, y, w, h, dot, sh.level ?? 3);
  }
  ctx.restore();
}

/** Uma linha de texto na letra de pontos: contorno preto e a letra por cima, com um brilho leve (sinal analógico). */
function drawDots(ctx: Ctx2D, text: string, x: number, y: number, dot: number, color: string): void {
  const cells: [number, number][] = [];
  let cx = 0;
  for (const ch of text) {
    const g = GLYPHS[ch] ?? GLYPHS[ch.toUpperCase()] ?? GLYPHS[' '];
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (g[r][c] === '1') cells.push([cx + c, r]);
    cx += 6;
  }
  // Contorno: cada ponto aumentado para todos os lados, em preto meio transparente.
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  const o = dot * 0.55;
  for (const [c, r] of cells) ctx.fillRect(x + c * dot - o, y + r * dot - o, dot + o * 2, dot + o * 2);
  // Brilho: a letra espalhada de leve (o gerador de letreiros não é nítido como um pixel de computador).
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = color;
  const b = dot * 0.35;
  for (const [c, r] of cells) ctx.fillRect(x + c * dot - b, y + r * dot - b * 0.4, dot + b * 2, dot + b * 0.8);
  ctx.globalAlpha = 1;
  for (const [c, r] of cells) ctx.fillRect(x + c * dot, y + r * dot, dot * 1.02, dot * 1.02);
}

/** O desenho da bateria: corpo com contorno, o polo e os tracinhos de carga. */
function drawBattery(ctx: Ctx2D, x: number, y: number, w: number, h: number, dot: number, level: number): void {
  const lw = dot;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(x - dot * 0.6, y - dot * 0.6, w + dot * 2.2, h + dot * 1.2);
  ctx.fillStyle = '#f4f4f0';
  // Corpo: as quatro bordas.
  ctx.fillRect(x, y, w, lw);
  ctx.fillRect(x, y + h - lw, w, lw);
  ctx.fillRect(x, y, lw, h);
  ctx.fillRect(x + w - lw, y, lw, h);
  // Polo.
  ctx.fillRect(x + w, y + h * 0.3, dot, h * 0.4);
  // Tracinhos.
  const n = 3;
  const gap = dot;
  const bw = (w - lw * 2 - gap * (n + 1)) / n;
  for (let i = 0; i < Math.min(n, level); i++) ctx.fillRect(x + lw + gap + i * (bw + gap), y + lw + gap, bw, h - lw * 2 - gap * 2);
}

// ---------- leitura e mudança ----------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;
export const isEffectDate = (v: unknown): v is string => typeof v === 'string' && DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
export const isEffectTime = (v: unknown): v is string => typeof v === 'string' && TIME_RE.test(v);

/** Os letreiros lidos do disco ou de uma operação (o que estiver errado fica de fora). */
export function normalizeCamera(c: unknown): CameraFields | undefined {
  if (!c || typeof c !== 'object') return undefined;
  const o = c as Record<string, unknown>;
  const out: CameraFields = {
    ...(isEffectDate(o.date) ? { date: o.date } : {}),
    ...(isEffectTime(o.time) ? { time: o.time.padStart(5, '0') } : {}),
    ...(typeof o.cam === 'number' && Number.isFinite(o.cam) ? { cam: Math.min(99, Math.max(1, Math.round(o.cam))) } : {}),
    ...(o.showDate === false ? { showDate: false } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/** O efeito lido do disco: modelo conhecido, semente inteira e letreiros (só na câmera). null: modelo desconhecido. */
export function normalizeEffect(e: unknown): EffectSpec | null {
  if (!e || typeof e !== 'object') return null;
  const o = e as Record<string, unknown>;
  if (!isEffectPreset(o.preset)) return null;
  const seed = typeof o.seed === 'number' && Number.isFinite(o.seed) ? Math.abs(Math.round(o.seed)) % 1_000_000 : 1;
  const type = effectPreset(o.preset)!.type;
  const camera = type === 'camera' ? normalizeCamera(o.camera) : undefined;
  const shine = type === 'shine' ? normalizeShine(o.shine) : undefined;
  return { preset: o.preset, seed, ...(camera ? { camera } : {}), ...(shine ? { shine } : {}) };
}

/**
 * Efeito de vídeo DENTRO de um clipe (vídeo, imagem ou forma): muda só aquele clipe, não o que está embaixo nem em cima
 * dele. A força (0 a 100) é fixa; `from`/`to` são o trecho em que ele vale (s do clipe, ver src/core/clipFx.ts; sem
 * eles, o clipe inteiro). O tempo do efeito (riscos, rajadas, relógio da câmera) conta do começo do trecho.
 */
export interface ClipVideoFx extends EffectSpec {
  amount: number;
  from?: number;
  to?: number;
}

/** O efeito de dentro do clipe lido do disco (ou pedido), num clipe de `duration` s. null: modelo desconhecido ou trecho que não cabe. */
export function normalizeClipVideoFx(raw: unknown, duration: number): ClipVideoFx | null {
  const spec = normalizeEffect(raw);
  if (!spec) return null;
  const o = raw as Record<string, unknown>;
  const amount = typeof o.amount === 'number' && Number.isFinite(o.amount) ? Math.round(Math.max(0, Math.min(100, o.amount))) : EFFECT_DEFAULT_AMOUNT;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const span = cleanSpan(n(o.from), n(o.to), duration);
  return span ? { ...spec, amount, ...span } : null;
}

/** O que o efeito faz num instante: o tratamento da imagem (null: nenhum) e os letreiros da câmera (null: não é câmera). */
export interface EffectLook {
  frame: EffectFrame | null;
  osd: { items: OsdItem[]; shapes: OsdShape[]; mode: CameraMode } | null;
  /** Brilho de metal: a faixa de luz deste quadro (src/core/shine.ts). */
  shine?: ShineLook;
}

/** O brilho do efeito, com a receita do modelo e o que foi mudado (null: o efeito não é um brilho). */
export function shineOf(spec: EffectSpec) {
  const pr = effectPreset(spec.preset);
  return pr?.type === 'shine' ? resolveShine(pr.params, spec.shine) : null;
}

/**
 * O efeito `spec` com a força `amount` (0 a 1), `local` segundos depois do começo dele, num vídeo de `fps` quadros por
 * segundo. `span`: quanto dura o trecho do efeito (s; o brilho atravessa a área nesse tempo). null: força zero (nada
 * muda) ou um brilho fora da hora de passar.
 */
export function effectLook(spec: EffectSpec, amount: number, local: number, fps: number, span?: number): EffectLook | null {
  const a = clamp01(amount);
  if (a < 0.005) return null;
  const sh = shineOf(spec);
  if (sh) {
    const look = shineAt(sh, a, local, span ?? EFFECT_DEFAULT_DURATION);
    return look ? { frame: null, osd: null, shine: look } : null;
  }
  const frame = Math.max(0, Math.floor(local * fps + 1e-6));
  const cam = cameraOf(spec);
  const base = cam ? cameraBase(spec.preset, a) : null;
  const fr = base ? (base.amount >= 0.005 ? effectFrame(base.preset, base.amount, frame, fps, spec.seed) : null) : effectFrame(spec.preset, a, frame, fps, spec.seed);
  return { frame: fr, osd: cam ? { ...cameraOsd(cam, local), mode: cam.mode } : null };
}

/** Letreiros da câmera com o modo do modelo (null: o efeito não é câmera). */
export function cameraOf(spec: EffectSpec): CameraOsd | null {
  const pr = effectPreset(spec.preset);
  if (!pr?.camera) return null;
  return { mode: pr.camera.mode, ...(spec.camera ?? {}) };
}

// ---------- operação addEffect ----------

/** Os campos da operação addEffect (botão Efeitos e IA). */
export type AddEffectSpec = {
  /** O modelo (EFFECT_PRESET_IDS). */
  effect: string;
  /** Onde começa (segundos da linha do tempo; sem: 0). */
  at?: number;
  /** Quanto dura (sem: até o fim do projeto, ou 5 s num projeto vazio). */
  duration?: number;
  id?: string;
  /** Força de 0 a 100 (sem: 100, o modelo como foi feito). */
  amount?: number;
  /** Câmera: data (AAAA-MM-DD), hora no começo (HH:MM), número da câmera e mostrar a data. */
  camera?: CameraFields;
  seed?: number;
  /** Brilho: área (a cor escolhida no quadro), ângulo, largura, risco... (src/core/shine.ts). */
  shine?: ShineSettings;
};

/** Semente que sai do id do bloco (o mesmo efeito, o mesmo desenho, ao refazer). */
export function seedOf(id: string): number {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  return Math.abs(h) % 1_000_000;
}

/** A duração do efeito que começa em `at` sem duração pedida: até o fim do que já existe, ou 5 s. */
export function effectDurationAt(end: number, at: number): number {
  return Math.round((end - at > 0.5 ? end - at : EFFECT_DEFAULT_DURATION) * 1000) / 1000;
}

/** A hora de agora (HH:MM): a câmera nasce com a data e a hora em que foi posta, e não muda depois. */
export function nowHm(d = new Date()): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * O brilho de um efeito depois de uma mudança para o modelo `preset` (`prev`: o efeito de agora). Mesmo modelo: a
 * mudança entra por cima do que já foi mexido. Outro modelo de brilho: ficam só a área e a cor escolhida (o "onde"), os
 * números passam a ser os do modelo novo. undefined: o modelo não é de brilho, ou nada mudou do modelo.
 */
export function nextShine(prev: EffectSpec | undefined, preset: string, patch: Record<string, unknown> | null | undefined): ShineSettings | undefined {
  if (effectPreset(preset)?.type !== 'shine') return undefined;
  let base: ShineSettings | undefined;
  if (prev?.shine) {
    if (prev.preset === preset) base = prev.shine;
    else if (effectPreset(prev.preset)?.type === 'shine') base = { ...(prev.shine.area ? { area: prev.shine.area } : {}), ...(prev.shine.key ? { key: prev.shine.key } : {}) };
  }
  return mergeShine(base, patch);
}

/** Os campos do bloco de efeito (sem o id e os tempos). A câmera ganha a data e a hora de agora, se faltarem. */
export function effectSpecFor(preset: string, id: string, camera?: CameraFields, seed?: number, shine?: ShineSettings): EffectSpec {
  const pr = effectPreset(preset)!;
  const cam = pr.type === 'camera' ? { date: todayIso(), time: nowHm(), ...(normalizeCamera(camera) ?? {}) } : undefined;
  const sh = pr.type === 'shine' ? normalizeShine(shine) : undefined;
  return { preset, seed: seed ?? seedOf(id), ...(cam ? { camera: cam } : {}), ...(sh ? { shine: sh } : {}) };
}
