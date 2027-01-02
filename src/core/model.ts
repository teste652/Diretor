// Modelo de dados do projeto. Tudo aqui é JSON puro: é o que vai para o arquivo
// .diretor.json, para o histórico de desfazer e (resumido) para o Claude.

import { type FigureInfo, type FollowSpec, type JointInfo, readFigure, readFollow, readJoint } from './figureInfo';
import { type Cover, normalizeCover } from './cover';
import { normalizeShortPlan, type ShortPlan } from './shortPlan';
import { normalizeWords, type WordStyle } from './words';
import { type ClipGlue, normalizeGlue } from './glue';
import { type ClipPin, normalizePin } from './attach';
import { type LayerExtras, readExtras } from './layerExtras';
import { normalizeWave, type WaveSpec } from './waveSpec';
import { type ChatInfo, readChatInfo } from './chatInfo';
import { readySound } from './audio/sounds';
import { type MapInfo, readMapInfo } from './mapInfo';
import { type MediaCut, readCut } from './separateSpec';
import { type MorphSpec, normalizeMorph } from './morph';
import { flattenPath } from './svgPath';
import { canHaveLayerBlur, canHaveSceneLight, normalizeLayerBlur, normalizeSceneLight, type SceneLight } from './sceneLight';
import { DEFAULT_VOICE, normalizeVoice, type VoiceSettings } from './audio/voice';
import { type ClipSoundFx, normalizeSoundFx, soundFxName } from './audio/soundFx';
import { normalizeEcho, type PhraseEcho } from './audio/echo';
import { normalizeTone, type SoundTone } from './audio/tone';
import { normalizeBeats, normalizeForce } from './beats';
import { evalProp, isShapeProp, isSparseFor, PROPS, readPts, sortedKeyframes } from './properties';
import { latticeOk } from './color/cube';
import { dropOrphanTransitions, normalizeTransition, type Transition } from './transitions';
import { type PaintStroke, normalizePaint } from './cutoutPaint';
import { type EraseItem, normalizeErase } from './erase';
import { type CutoutTune, normalizeTune } from './cutoutTune';
import { canHavePerson, type ClipMask, type ClipMatte, dropBrokenShapes, isMaskKind, isPersonMatte, matteSources, normalizeMask, normalizeMatte, personEdgeToFinalPx } from './mask';
import { type ColorKey, normalizeColorKey } from './colorKey';
import { canonicalFamily, DEFAULT_FONT, weightBefore500 } from './fonts';
import { type NeonStyle, normalizeNeon } from './neon';
import { normalizeSpeed, syncSpeed } from './speed';
import { closeSavedSeams } from './videoSeams';
import { type KeyboardSpec, normalizeKeyboard } from './keyboard';
import { type GlassSpec, normalizeGlass } from './glass';
import { normalizeRim, type RimSpec } from './rim';
import { normalizeBox, type TextBox } from './textBox';
import { FONT_SIZE_MAX, normalizeFit, type TextFit } from './textFit';
import { normalizeTextFx, type TextFx } from './textFx';
import { type ClipVideoFx, type EffectSpec, effectName, normalizeClipVideoFx, normalizeEffect } from './effects';

/**
 * Suavização (curva) de um trecho de animação. Mola passa um pouco do ponto e volta; Pulo quica no fim;
 * Elástico balança mais vezes; backOut passa e volta (uma vez), backIn recua antes de ir, backInOut faz os
 * dois; strongInOut é um S mais forte; softLand arranca e chega bem devagar; custom é uma curva de Bézier própria (`Keyframe.curve`).
 */
export type Easing =
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'hold'
  | 'spring'
  | 'bounce'
  | 'strongInOut'
  | 'softLand'
  | 'backOut'
  | 'backIn'
  | 'backInOut'
  /** Zoom constante: cresce sempre na mesma proporção (de 1 para 2 no mesmo tempo que de 2 para 4), sem frear no fim. */
  | 'zoomEven'
  | 'elastic'
  | 'custom';
export const EASINGS: Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold', 'spring', 'bounce', 'strongInOut', 'softLand', 'backOut', 'backIn', 'backInOut', 'elastic', 'zoomEven', 'custom'];

/**
 * Curva própria de um trecho, como o cubic-bezier do CSS: os dois pontos de controle (x1, y1) e (x2, y2) do
 * quadrado que vai de (0, 0) (o ponto) a (1, 1) (o ponto seguinte). x fica entre 0 e 1 (o tempo só anda para
 * frente); y vai de −1 a 2 (passar do ponto ou recuar antes dele).
 */
export type Curve = [number, number, number, number];
export const CURVE_Y_MIN = -1;
export const CURVE_Y_MAX = 2;

/** A curva é válida? (quatro números, x entre 0 e 1, y entre −1 e 2) */
export function isCurve(c: unknown): c is Curve {
  return (
    Array.isArray(c) &&
    c.length === 4 &&
    c.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    c[0] >= 0 &&
    c[0] <= 1 &&
    c[2] >= 0 &&
    c[2] <= 1 &&
    c[1] >= CURVE_Y_MIN &&
    c[1] <= CURVE_Y_MAX &&
    c[3] >= CURVE_Y_MIN &&
    c[3] <= CURVE_Y_MAX
  );
}

/** A suavização de um ponto para copiar para outro (com a curva própria, quando houver). */
export function easeOf(k: { ease: Easing; curve?: Curve; even?: boolean } | undefined): { ease: Easing; curve?: Curve; even?: true } {
  if (!k) return { ease: 'linear' };
  return { ...(k.ease === 'custom' && k.curve ? { ease: 'custom', curve: [...k.curve] as Curve } : { ease: k.ease }), ...(k.even ? { even: true } : {}) };
}

/** O ponto `k` com a suavização (e a curva, se houver) de `from`. */
export function withEase(k: Keyframe, from: { ease: Easing; curve?: Curve; even?: boolean } | undefined): Keyframe {
  const { curve: _drop, even: _even, ...rest } = k;
  return { ...rest, ...easeOf(from) };
}

/** Ponto de animação. `t` é em segundos, relativo ao início do clipe. */
export interface Keyframe {
  id: string;
  t: number;
  v: number;
  /** Suavização do trecho que vai deste ponto até o próximo. */
  ease: Easing;
  /** Só com `ease: 'custom'`: a curva própria do trecho. */
  curve?: Curve;
  /**
   * Zoom constante junto com a curva do trecho: o valor cresce na mesma porcentagem a cada passo da curva
   * (A × (B ÷ A) ^ curva), e a Posição com o mesmo trecho acompanha o Tamanho. (A curva 'zoomEven' é isto em linha reta.)
   */
  even?: true;
  /** Agrupa pontos de uma mesma animação (ex.: "entrada", "saida"). */
  group?: string;
  /**
   * Só na forma de uma máscara por pontos (props maskPath, mask2Path...): os pontos da forma neste instante, [x, y]
   * em % da caixa da máscara a partir do meio dela, na ordem do contorno. Entre dois pontos de animação, cada ponto
   * da forma anda em linha reta, com a suavização do ponto da esquerda. `v` guarda só uma marca da forma (formas
   * iguais, marcas iguais), para as contas genéricas de keyframes saberem quando a forma muda.
   */
  pts?: ShapePts;
}

/** Os pontos de uma forma: [x, y] de cada um, na ordem do contorno. */
export type ShapePts = [number, number][];

/** Propriedade animável: valor fixo ou pontos de animação. */
export interface AnimProp {
  value: number;
  keyframes: Keyframe[];
}

export type ClipKind = 'video' | 'title' | 'caption' | 'audio' | 'image' | 'shape' | 'camera' | 'effect' | 'sfx';
/**
 * Faixas: Vídeo, Gráficos (imagens e formas), Texto, Legendas, Efeitos, Câmera (tela Motion 3D), Efeitos de som (kind
 * "sfx"), Áudio (o som separado dos vídeos, kind "voice"), Sons (sons prontos e efeitos, kind "sounds") e Música.
 */
export type TrackKind = 'video' | 'graphics' | 'effects' | 'text' | 'captions' | 'camera' | 'sfx' | 'voice' | 'sounds' | 'audio';
/** Ordem das faixas no projeto (do fundo para a frente; câmera, efeitos de som e música não aparecem na imagem). */
/**
 * Os efeitos (VHS, filme...) da faixa Efeitos mudam tudo o que está embaixo deles: vídeo, imagens, formas, textos e
 * legendas. Para mudar um clipe só, o efeito vai dentro dele (videoFx).
 */
export const TRACK_ORDER: TrackKind[] = ['video', 'graphics', 'text', 'captions', 'effects', 'camera', 'sfx', 'voice', 'sounds', 'audio'];
/** Faixa só de som (não aparece na imagem): Áudio (o som separado dos vídeos), Sons e Música. */
export const isSoundTrack = (k: TrackKind): boolean => k === 'voice' || k === 'sounds' || k === 'audio';
/** Faixa que não aparece na imagem: as de som, a Câmera (tela Motion 3D) e a Efeitos de som. */
export const isOffImageTrack = (k: TrackKind): boolean => isSoundTrack(k) || k === 'camera' || k === 'sfx';

export interface TextStyle {
  /** Uma fonte embutida (src/core/fonts.ts: Inter, Montserrat, Bebas Neue...) ou, num projeto antigo, a do sistema. */
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  /** Cor da caixa atrás do texto; vazio = sem caixa. */
  background: string;
  align: 'left' | 'center' | 'right';
  shadow: boolean;
  /** Contorno em volta das letras (cor; vazio ou sem = sem contorno). */
  stroke?: string;
  /** Espessura do contorno (px do projeto). */
  strokeWidth?: number;
  /**
   * Contorno de fora (o 2º, em volta do primeiro, como no logo do GTA VI): a cor e quanto ele passa do 1º (px do
   * projeto). Vazio ou sem = sem ele.
   */
  stroke2?: string;
  stroke2Width?: number;
  /** CAIXA ALTA (o texto continua guardado como foi escrito). */
  caps?: boolean;
  /** Cor de destaque: as palavras destacadas e, no karaokê, a caixa da palavra da vez. */
  accent?: string;
  /** false: o texto fica numa linha só, mesmo maior que o quadro (letreiro, fileira de texto correndo). */
  wrap?: boolean;
  /** Espaço entre as letras (px do projeto; negativo aperta). */
  letterSpacing?: number;
  /** Espaço a mais entre as palavras (px do projeto; negativo aperta). */
  wordSpacing?: number;
  /** Altura da linha em relação à letra (padrão 1,2; 0,85 = linhas coladas, como em pôster). */
  lineHeight?: number;
  /** Brilho (neon) em volta das letras, nesta cor; vazio ou sem = sem brilho. */
  glow?: string;
  /** Neon: a letra vira um tubo de luz que ilumina o vídeo em volta (src/core/neon.ts). Sem = desligado. */
  neon?: NeonStyle;
  /** Ajustar ao espaço: a letra se acerta para a frase ocupar esta largura (src/core/textFit.ts). Só em título. Sem = desligado. */
  fit?: TextFit;
  /** A caixa do texto: folga, cantos, rabicho, largura máxima e para onde ela cresce (src/core/textBox.ts). Sem = a de sempre. */
  box?: TextBox;
}

/**
 * Modelos de legenda (src/core/captions.ts): sombra, caixa escura, destaque azul, contorno, palavra destacada,
 * karaokê (a palavra da vez acende) e emoji (um emoji grande em cima).
 */
export type CaptionPreset = 'padrao' | 'caixa' | 'destaque' | 'contorno' | 'palavra' | 'karaoke' | 'emoji';
export const CAPTION_PRESET_IDS: CaptionPreset[] = ['padrao', 'caixa', 'destaque', 'contorno', 'palavra', 'karaoke', 'emoji'];
export const STROKE_MAX = 40;

interface ClipBase {
  id: string;
  kind: ClipKind;
  trackId: string;
  name: string;
  /** Início na linha do tempo (s). */
  start: number;
  /** Duração na linha do tempo (s). */
  duration: number;
  /** Propriedades animáveis, por nome (ver properties.ts). */
  props: Record<string, AnimProp>;
}

interface MediaClipBase extends ClipBase {
  mediaId: string;
  /** Ponto de entrada no arquivo original (s): o "aparar início". */
  in: number;
  /** Sem som (o volume em dB fica em props.volume, animável). */
  muted: boolean;
  /** Som entrando e saindo aos poucos (s), no começo e no fim do pedaço. */
  fadeIn: number;
  fadeOut: number;
  /**
   * Velocidade (src/core/speed.ts): 0,5 = câmera lenta, 2 = duas vezes mais rápido. Sem o campo, 1×. O clipe mostra
   * `duration × speed` segundos do arquivo, a partir de `in`; o som acompanha sem mudar o tom.
   */
  speed?: number;
  /** Efeito de som do pedaço (eco, robô, esquilo...: src/core/audio/soundFx.ts). Sem o campo, o som como é. */
  soundFx?: ClipSoundFx;
  /** Equalizador e tom do pedaço (src/core/audio/tone.ts). Sem o campo, normal. */
  tone?: SoundTone;
  /** Eco numa frase: um trecho da fala se repete por baixo do que vem depois (src/core/audio/echo.ts). */
  echo?: PhraseEcho;
}

/** Ponto de uma curva de cor: [entrada, saída], de 0 a 1. */
export type CurvePoint = [number, number];
/** Curvas da tela Cor: a geral e uma por canal (sem a curva, reta). */
export type ColorCurves = Partial<Record<'master' | 'r' | 'g' | 'b', CurvePoint[]>>;

/**
 * Cor do clipe que não é número animável: as curvas e o look (pronto ou LUT .cube do projeto).
 * Os controles numéricos (temperatura, contraste, rodas...) são propriedades em `props`.
 */
export interface ClipColor {
  curves?: ColorCurves;
  /** Look: id de um look pronto (cinema, quente...) ou de uma LUT do projeto; intensidade de 0 a 100. */
  look?: { id: string; amount: number };
}

/** Material de um objeto com volume (texto, forma e imagem 3D). `cor`: sem luz, a cor sai exatamente a escolhida. */
export type Material3D = 'fosco' | 'brilho' | 'metal' | 'cor';
export const MATERIALS_3D: Material3D[] = ['fosco', 'brilho', 'metal', 'cor'];

/**
 * Volume de um texto, forma ou imagem 3D: profundidade e chanfro em pixels do projeto (profundidade 0 = plano). Na
 * imagem, o volume segue o contorno da parte visível (um logo em PNG transparente vira uma peça recortada) e o chanfro
 * não vale.
 */
export interface Solid3D {
  depth: number;
  bevel: number;
  material: Material3D;
  /** Cor da lateral. Sem ela: a cor da frente mais escura (texto e forma) ou a cor da beirada da imagem. */
  side?: string;
  /** Cor da lateral lá no fundo: ela vai em degradê da cor junto da frente até esta. Sem ela, uma cor só. */
  sideBack?: string;
  /**
   * Só no título: a frente continua com o desenho do texto (degradê, contornos, letras entrando uma a uma) e o volume sai
   * do contorno dele. Sem isto, as letras viram uma peça de uma cor só, com chanfro.
   */
  drawn?: boolean;
  /**
   * Só na forma e no título sem `drawn`: a borda do volume é uma curva lisa (como a lataria de um carro), em vez do
   * chanfro, e `bevel` é o raio dela, que pode ir até o meio da peça (aí ela vira uma almofada).
   */
  round?: boolean;
}

/** Campos da tela Motion 3D numa camada que aparece na imagem (vídeo, título, imagem e forma). */
/**
 * Modo de mistura da camada (como ela se junta ao que está embaixo): Normal, Clarear (screen: só clareia, o preto some),
 * Somar (add: soma a luz, estoura rápido), Sobrepor (overlay), Luz suave (soft light) e Multiplicar (só escurece, o
 * branco some). Vale nas camadas planas (no 3D, a camada sai normal).
 */
export type BlendMode = 'normal' | 'screen' | 'add' | 'overlay' | 'softLight' | 'multiply';
export const BLEND_MODES: { id: BlendMode; label: string; hint: string; op: GlobalCompositeOperation }[] = [
  { id: 'normal', label: 'Normal', hint: 'A camada cobre o que está embaixo.', op: 'source-over' },
  { id: 'screen', label: 'Clarear', hint: 'Só clareia: o preto da camada some e o claro acende o que está embaixo (luzes, brilhos, fumaça em fundo preto).', op: 'screen' },
  { id: 'add', label: 'Somar', hint: 'Soma a luz da camada à de baixo: mais forte que Clarear, estoura para branco.', op: 'lighter' },
  { id: 'overlay', label: 'Sobrepor', hint: 'Aumenta o contraste: o claro clareia e o escuro escurece o que está embaixo (texturas).', op: 'overlay' },
  { id: 'softLight', label: 'Luz suave', hint: 'Como Sobrepor, mas mais leve.', op: 'soft-light' },
  { id: 'multiply', label: 'Multiplicar', hint: 'Só escurece: o branco da camada some (sombras, papel, tinta).', op: 'multiply' },
];
export const isBlendMode = (v: unknown): v is BlendMode => BLEND_MODES.some((b) => b.id === v);

/**
 * Selecionar por cor (vídeo e imagem): a camada fica só onde tem estas cores (src/core/colorKey.ts), quadro a quadro,
 * depois das máscaras de forma (as duas valem juntas). `invert`: tira as cores (fica o resto, como um chroma key).
 */
export type ClipColorKey = ColorKey & { invert?: boolean };
export const canHaveColorKey = (c: Pick<Clip, 'kind'> | ClipKind): boolean => {
  const k = typeof c === 'string' ? c : c.kind;
  return k === 'video' || k === 'image';
};
export function normalizeClipColorKey(raw: unknown): ClipColorKey | null {
  const k = normalizeColorKey(raw);
  if (!k) return null;
  return (raw as { invert?: unknown }).invert === true ? { ...k, invert: true } : k;
}

export interface Layer3DFields extends LayerExtras {
  /** Vídeo e imagem: Selecionar por cor (sem o campo: a camada inteira). */
  colorKey?: ClipColorKey;
  /** Modo de mistura (sem o campo: Normal). */
  blend?: Exclude<BlendMode, 'normal'>;
  /** Título e imagem: desfoque da camada (px do projeto; sem o campo: nítida). */
  blur?: number;
  /** Título, imagem e forma: pega a luz e a cor do que está atrás (src/core/sceneLight.ts). */
  sceneLight?: SceneLight;
  /** A camada está no espaço 3D: ganha posição Z, giro X/Y/Z e passa a ser vista pela câmera. */
  threeD?: boolean;
  /** Ficou 3D por estar num grupo 3D: ao sair dele, volta a ser plana. */
  flatOutside?: boolean;
  /** No 3D: a camada aparece como se estivesse no meio do quadro, onde quer que esteja (src/core/scene3d.ts, ownView). */
  ownPerspective?: boolean;
  /** Segue outra camada 3D (ou uma câmera): a posição, o giro e o tamanho dela somam aos desta. */
  parentId?: string;
  /** Máscaras (src/core/mask.ts): a forma, os pontos e o inverter; os números são as propriedades mask* do clipe. */
  mask?: ClipMask;
  /** Recorte por outra camada (track matte): a outra some da imagem e vira o molde desta. */
  matte?: ClipMatte;
  /** Presa no 3D do vídeo (src/core/glue.ts): as propriedades de lugar contam a partir do ponto preso. */
  glue?: ClipGlue;
  /** Presa num pedaço do vídeo (src/core/attach.ts): o movimento dele soma ao da camada, sem virar keyframe. */
  pin?: ClipPin;
}

export interface VideoClip extends MediaClipBase, Layer3DFields {
  kind: 'video';
  color?: ClipColor;
  /** Transição na emenda com o vídeo que começa onde este termina (ver transitions.ts). */
  transitionOut?: Transition;
  /**
   * Quadro parado (congelar): o clipe mostra sempre o quadro `in` do arquivo, sem som. Dá para esticar à vontade
   * (usar de fundo); a cor, a posição, a máscara e o 3D continuam valendo.
   */
  freeze?: boolean;
  /**
   * Na frente das imagens: o vídeo é desenhado logo depois da faixa Gráficos (por cima das imagens e formas, por baixo
   * dos títulos e legendas). Sem o campo, o vídeo fica atrás dos gráficos, como sempre.
   */
  front?: boolean;
  /**
   * Recorte automático da pessoa (IA): as camadas "Atrás da pessoa" deste vídeo usam o contorno que a IA achou em cada
   * quadro. As máscaras de pessoa, se houver, retocam: a base cerca (fora dela, nada é pessoa) e as outras somam ou
   * tiram. O recorte em si fica no cache (src/core/cutout.ts).
   */
  cutout?: boolean;
  /** Como a IA olha o vídeo e como a borda do recorte é tratada (src/core/cutoutTune.ts). */
  cutoutTune?: CutoutTune;
  /** Os traços do pincel do recorte: "é pessoa" / "é fundo" (src/core/cutoutPaint.ts). */
  cutoutPaint?: PaintStroke[];
  /** Riscos e manchas apagados do vídeo, refeitos com os quadros limpos de antes e depois (src/core/erase.ts). */
  erase?: EraseItem[];
  /**
   * Linha na faixa Vídeo (vídeo por cima de vídeo): sem o campo, a linha de baixo (a principal, a do ripple); cada
   * linha acima é desenhada POR CIMA das de baixo. Um vídeo numa linha de cima não empurra nada ao aparar ou mudar a
   * velocidade (é uma camada, como um texto).
   */
  row?: number;
  /**
   * O som foi separado (Separar áudio): ele virou um clipe de áudio na faixa Áudio, que se edita sozinho, e este
   * vídeo ficou mudo. Ligar o som do vídeo de novo tira a marca.
   */
  detachedAudio?: boolean;
  /** Efeito de vídeo dentro do clipe (só nele), num trecho dele (ver src/core/clipFx.ts). */
  videoFx?: ClipVideoFx;
}

/**
 * Som sem imagem numa faixa de som: na faixa Música (kind "audio"), a música ou uma locução importada; na faixa Áudio
 * (kind "voice"), o som separado de um vídeo, que vale como a voz (Voz recomendada, fader Voz e faz a música abaixar).
 */
export interface AudioClip extends MediaClipBase {
  kind: 'audio';
}

/** Clipe que toca um arquivo (tem `in`, som e volume). */
export type MediaClip = VideoClip | AudioClip;
export const isMediaClip = (c: Clip): c is MediaClip => c.kind === 'video' || c.kind === 'audio';

/** Linhas da faixa Vídeo, além da de baixo (a 0): até 9 vídeos um em cima do outro. */
export const VIDEO_ROW_MAX = 8;
/** A linha do vídeo na faixa Vídeo (0 = a de baixo, a principal); outros clipes, 0. */
export const videoRow = (c: Clip): number => (c.kind === 'video' ? (c.row ?? 0) : 0);
/** Número de linha válido para a faixa Vídeo (inteiro de 0 a VIDEO_ROW_MAX). */
export const isVideoRow = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= VIDEO_ROW_MAX;

export interface TitleClip extends ClipBase, Layer3DFields {
  kind: 'title';
  text: string;
  style: TextStyle;
  /** Texto 3D com volume (só vale com o 3D ligado e profundidade acima de 0). */
  solid?: Solid3D;
  /**
   * Contador: o `#` do texto vira o número da propriedade animável `count` no instante (10.000, 2,5), então o número
   * sobe (ou desce) pelos pontos de animação dela. Sem `#`, o número vem antes do texto.
   */
  counter?: TitleCounter;
  /**
   * Onde fica a Posição X: na borda esquerda (ou direita) do texto, em vez do meio. Mudar o texto cresce para um lado
   * só (o nome de um "nome e cargo" continua alinhado com a faixa). No 3D, o texto volta a ficar centrado no ponto.
   */
  anchor?: TextAnchor;
  /** Palavras na cor de destaque (style.accent), pela posição no texto (0 = a primeira): título de duas cores. */
  emphasis?: number[];
  /** Palavras com cor ou peso próprios (src/core/words.ts). */
  words?: WordStyle[];
  /** Efeitos de texto (src/core/textFx.ts): entrada, o tempo todo, saída e estilo. */
  textFx?: TextFx;
  /** A frase de antes vira esta (src/core/morph.ts): as letras iguais andam, as que sobram saem, as que faltam entram. */
  morph?: MorphSpec;
}

/** Contador do título: casas depois da vírgula (0 a 3) e de quanto em quanto o número anda (sem `step`: sem pular). */
export interface TitleCounter {
  decimals: number;
  step?: number;
}
export const COUNTER_STEP_MAX = 1e9;
export const COUNTER_DECIMALS_MAX = 3;
export type TextAnchor = 'left' | 'right';
/** Que borda da forma fica parada quando ela muda de tamanho ou gira. */
export type ShapeAnchor = TextAnchor | 'top' | 'bottom';
export const SHAPE_ANCHORS: ShapeAnchor[] = ['left', 'right', 'top', 'bottom'];
/** Do ponto preso até o meio da camada, em larguras e alturas dela (y para baixo). */
/**
 * Para onde um título cresce (o ponto preso na horizontal e o "Cresce para" da caixa na vertical), em partes da largura e
 * da altura dele. null: do meio.
 */
export function growSide(c: TitleClip): [number, number] | null {
  const up = hasTextBox(c) ? c.style.box?.grow : undefined;
  return c.anchor || up ? [c.anchor === 'left' ? 0.5 : c.anchor === 'right' ? -0.5 : 0, up === 'down' ? 0.5 : up === 'up' ? -0.5 : 0] : null;
}
/** O texto tem a caixa própria (style.box). O título com volume não tem: as letras são de verdade, sem fundo. */
export const hasTextBox = (c: TitleClip | CaptionClip): boolean => !!c.style.box && !(c.kind === 'title' && c.solid && !c.solid.drawn && c.threeD);
export const ANCHOR_SIDE: Record<ShapeAnchor, readonly [number, number]> = { left: [0.5, 0], right: [-0.5, 0], top: [0, 0.5], bottom: [0, -0.5] };
export const TEXT_ANCHORS: TextAnchor[] = ['left', 'right'];

/** Um número como no Brasil: ponto nos milhares e vírgula nas casas (10.000, 1.234,5). Igual em qualquer computador. */
export function formatCount(v: number, decimals = 0): string {
  const d = Math.min(COUNTER_DECIMALS_MAX, Math.max(0, Math.round(Number.isFinite(decimals) ? decimals : 0)));
  const f = 10 ** d;
  const n = Math.round(Math.abs(Number.isFinite(v) ? v : 0) * f);
  const int = Math.floor(n / f);
  const frac = n - int * f;
  const sign = v < 0 && n > 0 ? '-' : '';
  return sign + String(int).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (d ? `,${String(frac).padStart(d, '0')}` : '');
}

/**
 * O número do contador no instante `local`. Com `step` (de 100 em 100), ele para nos múltiplos; os valores dos pontos de
 * animação saem exatos (de 0 a 9.750 de 100 em 100 acaba em 9.750), e o arredondamento nunca passa deles.
 */
export function counterValue(c: TitleClip, local: number): number {
  const v = evalProp(c.props.count, local, 0);
  const step = c.counter?.step;
  if (!step) return v;
  const ends = (c.props.count?.keyframes ?? []).map((k) => k.v);
  if (ends.some((e) => Math.abs(e - v) < 1e-6)) return v;
  const near = Math.round(v / step) * step;
  const [lo, hi] = [Math.min(...ends), Math.max(...ends)];
  // (Com Mola, o número passa do fim de propósito e volta: aí ele não fica preso.)
  return ends.length && v > lo && v < hi ? Math.min(hi, Math.max(lo, near)) : near;
}

/** O texto do contador no instante `local` (segundos do clipe): o `#` vira o número. */
export function counterText(c: TitleClip, local: number): string {
  const n = formatCount(counterValue(c, local), c.counter?.decimals ?? 0);
  return c.text.includes('#') ? c.text.replaceAll('#', n) : c.text.trim() ? `${n} ${c.text}` : n;
}

/**
 * Como a imagem entra no quadro: Preencher (cobre o quadro todo, cortando o que sobra), Ajustar (inteira dentro do
 * quadro, ampliando se for pequena) ou Original (no tamanho do arquivo; só encolhe se for maior que o quadro).
 */
export type ImageFit = 'fill' | 'fit' | 'original';
export const IMAGE_FITS: ImageFit[] = ['fill', 'fit', 'original'];
export const IMAGE_FIT_LABEL: Record<ImageFit, string> = { fill: 'Preencher', fit: 'Ajustar', original: 'Original' };

/** Imagem (PNG, JPG, WebP) de uma mídia parada, na faixa Gráficos. */
export interface ImageClip extends ClipBase, Layer3DFields {
  kind: 'image';
  mediaId: string;
  /** Fundo: fica atrás de tudo, inclusive do vídeo. */
  behind?: boolean;
  /** Encaixe no quadro (sem o campo: Original, o de antes desta opção). */
  fit?: ImageFit;
  /** Imagem 3D com volume (só vale com o 3D ligado e profundidade acima de 0). */
  solid?: Solid3D;
  /** Efeito de vídeo dentro da imagem (só nela), num trecho dela. */
  videoFx?: ClipVideoFx;
}

/** Diferença tolerada entre a proporção da imagem e a do quadro para ela entrar preenchendo (3%: corta quase nada). */
export const FIT_ASPECT_TOLERANCE = 0.03;

/** A imagem tem a proporção do quadro (1672×941 num 1920×1080, por exemplo)? */
export function sameAspect(p: Project, m: { width: number; height: number }): boolean {
  if (!(m.width > 0 && m.height > 0)) return false;
  const a = m.width / m.height / (p.settings.width / p.settings.height);
  return Math.abs(a - 1) <= FIT_ASPECT_TOLERANCE;
}

/**
 * Encaixe de uma imagem nova: Preencher quando a proporção bate com a do quadro (uma imagem um pouco menor não deixa
 * borda preta, nem quando a câmera anda); senão, Original (um logo ou um recorte ficam no tamanho deles).
 */
export function defaultImageFit(p: Project, m: { width: number; height: number }): ImageFit {
  return sameAspect(p, m) ? 'fill' : 'original';
}

export type ShapeType = 'rect' | 'ellipse' | 'path';
export const SHAPE_TYPES: ShapeType[] = ['rect', 'ellipse', 'path'];
export type LineTip = 'arrow' | 'dot';
export const LINE_TIPS: LineTip[] = ['arrow', 'dot'];
export const LINE_POINTS_MAX = 200;
/** De que lado de uma camada uma ligação sai. `auto`: o mais perto da outra ponta. */
export type LinkSide = 'auto' | 'center' | 'left' | 'right' | 'top' | 'bottom';
export const LINK_SIDES: LinkSide[] = ['auto', 'center', 'left', 'right', 'top', 'bottom'];
export interface LineLink {
  clipId: string;
  side: LinkSide;
}

/** Forma desenhada pelo editor: retângulo (com cantos arredondados) ou elipse, numa cor. */
export interface ShapeSpec {
  type: ShapeType;
  /** Tamanho em pixels do projeto (o Tamanho animável multiplica). */
  width: number;
  height: number;
  /** Raio dos cantos do retângulo (px). */
  radius: number;
  color: string;
  /** Degradê: a segunda cor (sem: cor sólida). */
  color2?: string;
  /** Direção do degradê em graus (0 = da esquerda para a direita, 90 = de cima para baixo). */
  angle?: number;
  /** Degradê "radial": do meio para fora (color no meio, color2 na borda). */
  radial?: boolean;
  /** Degradê redondo: onde fica o centro dele (px, a partir do meio da forma) e até onde vai (px; sem: até a borda). */
  radialX?: number;
  radialY?: number;
  radialReach?: number;
  /** Onde a cor do meio (color3) fica no degradê (0 a 100 %; sem: 50). */
  color3At?: number;
  /** Só o contorno (cor e espessura em px): um anel, uma moldura. Sem cor de dentro quando hollow. */
  stroke?: string;
  strokeWidth?: number;
  /** true: sem preenchimento (fica só o contorno). */
  hollow?: boolean;
  /** Desfoque (px do projeto): bolas de luz suaves no fundo, brilhos. */
  blur?: number;
  /** Degradê de três cores: a do meio (entre color e color2). */
  color3?: string;
  /** Degradê girando sem parar (graus por segundo): fundo animado. */
  spin?: number;
  /** Teclado de celular que aperta as teclas de um texto digitado (src/core/keyboard.ts). */
  keyboard?: KeyboardSpec;
  /** Quadriculado por cima da cor: grid, pontos, xadrez, listras... (src/core/backgrounds.ts). */
  pattern?: ShapePattern;
  /** Vidro (liquid glass): a forma entorta, desfoca e ilumina o que está atrás dela (src/core/glass.ts). A cor é a do vidro. */
  glass?: GlassSpec;
  /** Sombra macia na beirada, para dentro da forma (src/core/rim.ts). */
  rim?: RimSpec;
  /** Luzes suaves de cor passeando dentro da forma (fundo aurora), na velocidade `speed` (1 = normal). */
  lights?: { colors: string[]; speed: number };
  /** Só no traçado (`path`), um dos dois: os pontos de uma linha (px, em volta do meio da forma)... */
  points?: [number, number][];
  /** ... ligados em curva suave, ... */
  smooth?: boolean;
  /** ... ou, com dois pontos, arqueados para um lado (% do tamanho da linha). */
  bend?: number;
  /** Em S em vez de arco: a linha sai e chega retinha, e `bend` é o quanto ela faz a curva. */
  sCurve?: boolean;
  /** (Só no instante, nunca no arquivo.) Para onde a linha presa sai de cada camada, na curva em S. */
  ends?: [[number, number] | undefined, [number, number] | undefined];
  /** Ou um desenho no formato do SVG, na unidade dele: ele é esticado até a largura e a altura da forma. */
  d?: string;
  /** O desenho tem furos pela regra par/ímpar do SVG (fill-rule="evenodd"). */
  evenodd?: boolean;
  /** O pedaço do contorno que aparece (0 a 100 %): de 0 a 100 animado, a linha se desenha sozinha. */
  from?: number;
  to?: number;
  /**
   * Onde o desenho do contorno começa numa forma fechada (0 a 100 % da volta, a partir do ponto de sempre: o meio do
   * lado de cima, no sentido do relógio) e se ele anda ao contrário (`drawBack`; numa linha aberta, do fim para o começo).
   */
  drawStart?: number;
  drawBack?: boolean;
  /** O que fica no fim e no começo da linha. */
  tip?: LineTip;
  tail?: LineTip;
  /** Contorno tracejado: o traço, o vão (px) e quanto ele anda (px por segundo). */
  dash?: number;
  gap?: number;
  dashMove?: number;
  /** As pontas de uma linha de 2 pontos presas em camadas (src/core/link.ts). */
  linkA?: LineLink;
  linkB?: LineLink;
  /** Dentro de um personagem: as juntas com que a forma dobra junto (o pano com o braço, src/core/follow.ts). */
  follow?: FollowSpec[];
}

/** Tipos de quadriculado: grade, linhas (de TV), pontos, cruzes, xadrez, listras na diagonal, grade retrô (chão em perspectiva) e a textura de papel (`size`: o grão; `width`: a força, em %). */
export type PatternType = 'grid' | 'lines' | 'dots' | 'cross' | 'checker' | 'diagonal' | 'perspective' | 'paper';
export const PATTERN_TYPES: PatternType[] = ['grid', 'lines', 'dots', 'cross', 'checker', 'diagonal', 'perspective', 'paper'];
export const PATTERN_LABEL: Record<PatternType, string> = {
  grid: 'Grid',
  lines: 'Linhas',
  dots: 'Pontos',
  cross: 'Cruzes',
  checker: 'Xadrez',
  diagonal: 'Listras',
  perspective: 'Grade retrô',
  paper: 'Papel',
};

/** O quadriculado de uma forma: a cor, o tamanho de cada casa, a espessura da linha e o movimento. */
export interface ShapePattern {
  type: PatternType;
  color: string;
  /** Tamanho de cada casa (px da forma). */
  size: number;
  /** Espessura da linha, tamanho do ponto ou largura da listra (px da forma). */
  width: number;
  /** O desenho anda sem parar (px por segundo). */
  moveX?: number;
  moveY?: number;
  /** Some perto das bordas (0 a 1): grid com vinheta. */
  fade?: number;
  /** Só nos pontos: eles se afastam de uma onda (ou de um círculo animado) que passa por eles. */
  react?: PatternReact;
}
/**
 * Pontos que reagem: perto da borda do círculo de `to` (uma Onda em círculo, ou uma forma redonda, que vale pelo
 * tamanho e pela posição dela em cada instante), cada ponto é empurrado para longe do centro, cresce e fica mais forte.
 */
export interface PatternReact {
  to: string;
  /** Largura da faixa em volta da borda do círculo onde os pontos reagem (px). */
  band: number;
  /** Quanto o ponto anda para longe do centro, no máximo (px; negativo: puxa para o centro). */
  force: number;
  /** Quanto o ponto cresce, no máximo (1 = dobra de tamanho). */
  grow: number;
  /** Quanto de opacidade o ponto ganha, no máximo (0 a 1). */
  glow: number;
}
export const DEFAULT_REACT: Omit<PatternReact, 'to'> = { band: 300, force: 64, grow: 1.5, glow: 0.55 };
export const REACT_LIMITS = { band: [20, 1000], force: [-300, 300], grow: [0, 4], glow: [0, 1] } as const;
/** A reação dos pontos lida do disco ou de uma mudança (por cima de `base`). null: não tem. */
export function normalizeReact(raw: unknown, base?: PatternReact): PatternReact | null {
  if (!raw || typeof raw !== 'object') return base ?? null;
  const r = raw as Record<string, unknown>;
  const out: PatternReact = { ...DEFAULT_REACT, to: '', ...base };
  if (typeof r.to === 'string' && r.to) out.to = r.to;
  if (!out.to) return null;
  for (const k of Object.keys(REACT_LIMITS) as (keyof typeof REACT_LIMITS)[]) {
    const v = r[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(Math.min(REACT_LIMITS[k][1], Math.max(REACT_LIMITS[k][0], v)) * 1000) / 1000;
  }
  return out;
}
export const PATTERN_SIZE_MIN = 2;
export const PATTERN_SIZE_MAX = 2000;
export const PATTERN_MOVE_MAX = 3000;
export const SPIN_MAX = 720;
export const LIGHTS_MAX = 4;

export interface ShapeClip extends ClipBase, Layer3DFields {
  kind: 'shape';
  shape: ShapeSpec;
  /** A Posição é o meio desta borda, e a forma cresce, encolhe e gira a partir dela (sem isto, a partir do meio). */
  anchor?: ShapeAnchor;
  solid?: Solid3D;
  /** Fundo: fica atrás de tudo, inclusive do vídeo (os fundos prontos de Adicionar › Fundos). */
  behind?: boolean;
  /** Efeito de vídeo dentro da forma (só nela), num trecho dela. */
  videoFx?: ClipVideoFx;
  /**
   * É um grupo (src/core/attach.ts): não aparece; a posição, o tamanho, o giro e a opacidade dele valem para as camadas
   * com `parentId` dele, em volta deste ponto (px, a partir do meio do quadro).
   */
  group?: GroupSpec;
  /** É uma Onda em círculo (src/core/waveSpec.ts): a transição entre duas cenas, com o anel de luz na borda. */
  wave?: WaveSpec;
}

/** Um grupo: o ponto central e o que vale só para ele. */
export interface GroupSpec {
  x: number;
  y: number;
  /**
   * Recortar pela forma: o id de uma forma de dentro do grupo. Ela continua aparecendo e o resto do grupo só aparece
   * dentro dela (a janela, o celular, o cartão).
   */
  clipBy?: string;
  /**
   * As camadas do grupo ficam seguidas na ordem de desenho, a partir do lugar da que está mais embaixo: o texto de um
   * cartão não passa por cima do cartão da frente (src/core/stack.ts, `gather`). Os grupos novos (Ctrl+G) nascem assim;
   * sem ele (os de antes), cada camada fica na ordem da faixa dela.
   */
  together?: true;
  /**
   * Projeto de antes do grupo valer como uma peça só: máscara, molde, sombra, desfoque, mistura, efeito e luz que
   * estavam guardados no grupo e nunca apareceram. Ficam aqui, desligados, para o vídeo abrir igual; o painel do grupo
   * oferece ligar.
   */
  unused?: Record<string, unknown>;
  /** É um mapa (src/core/maps.ts): o lugar e o enquadramento, para pôr mais coisas nele depois. */
  map?: MapInfo;
  /** É uma conversa de celular (src/core/chat.ts): a lista das mensagens, para mudar depois. */
  chat?: ChatInfo;
  /** É uma figura animada (src/core/figures.ts): qual é, as cores trocadas e os movimentos prontos. */
  figure?: FigureInfo;
  /** É uma junta de uma figura: o papel (cabeça, braço...) e a ponta dela. */
  joint?: JointInfo;
  /** O som que toca quando o grupo aparece (um dos prontos), com o volume em dB. */
  sound?: GroupSound;
}
export interface GroupSound {
  id: string;
  volume?: number;
}
/** O som do grupo, arrumado (null: não é um dos prontos). */
export function readGroupSound(raw: unknown): GroupSound | null {
  const r = raw as GroupSound | undefined;
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !readySound(r.id)) return null;
  const volume = typeof r.volume === 'number' && Number.isFinite(r.volume) ? Math.min(12, Math.max(-40, r.volume)) : 0;
  return { id: r.id, ...(volume ? { volume } : {}) };
}

/** O que um grupo guardava e não aparecia antes de ele valer como uma peça só (`GroupSpec.unused`). */
export const GROUP_LOOK_KEYS = ['mask', 'matte', 'shadow', 'shadow2', 'shadow3', 'blend', 'videoFx', 'sceneLight', 'motionBlur', 'blur'] as const;
export type GroupLookKey = (typeof GROUP_LOOK_KEYS)[number];
export const GROUP_LOOK_LABEL: Record<GroupLookKey, string> = { mask: 'máscara', matte: 'molde', shadow: 'sombra', shadow2: 'segunda sombra', shadow3: 'terceira sombra', blend: 'mistura', videoFx: 'efeito de vídeo', sceneLight: 'luz da cena', motionBlur: 'rastro ao andar', blur: 'desfoque' };

function normalizeGroup(raw: any): GroupSpec {
  const unused: Record<string, unknown> = {};
  if (raw.unused && typeof raw.unused === 'object') for (const k of GROUP_LOOK_KEYS) if (raw.unused[k] !== undefined && raw.unused[k] !== null) unused[k] = raw.unused[k];
  return { x: num(raw.x, 0), y: num(raw.y, 0), ...(typeof raw.clipBy === 'string' && raw.clipBy ? { clipBy: raw.clipBy } : {}), ...(raw.together === true ? { together: true as const } : {}), ...(Object.keys(unused).length ? { unused } : {}), ...(raw.map && readMapInfo(raw.map) ? { map: readMapInfo(raw.map)! } : {}), ...(raw.chat && readChatInfo(raw.chat) ? { chat: readChatInfo(raw.chat)! } : {}), ...(readFigure(raw.figure) ? { figure: readFigure(raw.figure)! } : {}), ...(readJoint(raw.joint) ? { joint: readJoint(raw.joint)! } : {}), ...(readGroupSound(raw.sound) ? { sound: readGroupSound(raw.sound)! } : {}) };
}

/**
 * Projeto de antes do grupo valer como uma peça só: o que estava guardado no grupo e nunca apareceu (máscara, molde,
 * sombra, desfoque, mistura, efeito, luz, rastro) sai do lugar e fica em `group.unused`, desligado. O vídeo abre
 * igual, e o painel do grupo oferece ligar. Devolve quantos grupos tinham algo guardado.
 */
export function stashGroupLook(p: Project): number {
  let n = 0;
  for (const c of p.clips) {
    if (c.kind !== 'shape' || !c.group) continue;
    const from = c as unknown as Record<string, unknown>;
    const unused: Record<string, unknown> = { ...c.group.unused };
    for (const k of GROUP_LOOK_KEYS) {
      if (k === 'blur') {
        if (c.shape.blur) unused.blur = c.shape.blur;
        delete c.shape.blur;
      } else if (from[k] !== undefined) {
        unused[k] = from[k];
        delete from[k];
      }
    }
    if (!Object.keys(unused).length) continue;
    c.group = { ...c.group, unused };
    n++;
  }
  return n;
}

/** Imagem ou forma que pode ir para trás do vídeo (fundo). */
export const canBeBehind = (k: ClipKind): boolean => k === 'image' || k === 'shape';
/** A camada é um fundo (atrás de tudo). */
export const isBehind = (c: Clip): boolean => (c.kind === 'image' || c.kind === 'shape') && c.behind === true;

/** Câmera da tela Motion 3D: vê as camadas 3D. Sem câmera, vale a câmera padrão (o quadro igual ao da tela Editar). */
export interface CameraClip extends ClipBase {
  kind: 'camera';
  parentId?: string;
  /** A cor da neblina (src/core/lens.ts). */
  fogColor?: string;
}

export interface CaptionClip extends ClipBase {
  kind: 'caption';
  text: string;
  preset: CaptionPreset;
  style: TextStyle;
  /** Palavras destacadas (posição de cada uma no texto, a partir de 0), na cor de destaque. */
  emphasis?: number[];
  /** Emoji grande em cima da legenda. */
  emoji?: string;
  /** Efeitos de texto (src/core/textFx.ts): entrada, o tempo todo, saída e estilo. */
  textFx?: TextFx;
}

/**
 * Efeito de vídeo (botão Efeitos: VHS, anos 80, glitch, hacker, filme antigo, câmera): muda tudo o que está embaixo dele
 * no trecho que cobre. A força fica na prop `amount` (0 a 100, animável). Ver src/core/effects.ts.
 */
export interface EffectClip extends ClipBase {
  kind: 'effect';
  effect: EffectSpec;
}

/**
 * Efeito de som por fora (faixa Efeitos de som: eco, robô...): todo som que toca no trecho que ele cobre passa pelo
 * efeito (o dos vídeos, o da faixa Áudio e a música). Ver src/core/audio/soundFx.ts.
 */
export interface SfxClip extends ClipBase {
  kind: 'sfx';
  soundFx: ClipSoundFx;
}

export type Clip = VideoClip | TitleClip | CaptionClip | AudioClip | ImageClip | ShapeClip | CameraClip | EffectClip | SfxClip;
/** Clipe que pode ter efeito de vídeo dentro (só nele). */
export type VideoFxClip = VideoClip | ImageClip | ShapeClip;
export const canHaveVideoFx = (c: Clip): c is VideoFxClip => c.kind === 'video' || c.kind === 'image' || c.kind === 'shape';
/** Clipe que aparece na imagem. */
export type VisualClip = VideoClip | TitleClip | CaptionClip | ImageClip | ShapeClip;
/** Clipe que pode ir para o espaço 3D. */
export type Layer3DClip = VideoClip | TitleClip | ImageClip | ShapeClip;
export const isLayer3DKind = (k: ClipKind): boolean => k === 'video' || k === 'title' || k === 'image' || k === 'shape';
/** A camada está no espaço 3D (vista pela câmera). */
export const is3D = (c: Clip): c is Layer3DClip => isLayer3DKind(c.kind) && (c as Layer3DClip).threeD === true;
/** Mesma pergunta de is3D, sem estreitar o tipo (para quem testa vários tipos em seguida). */
export const in3D = (c: Clip): boolean => is3D(c);
/** Título ou legenda (os clipes com texto e estilo). */
export const isTextClip = (c: Clip): c is TitleClip | CaptionClip => c.kind === 'title' || c.kind === 'caption';
const SHAPE_NAME: Record<ShapeType, string> = { rect: 'Retângulo', ellipse: 'Círculo', path: 'Desenho' };
/** O nome comum de uma forma: a linha por pontos é uma Linha; o traçado importado, um Desenho. */
export const shapeName = (sh: ShapeSpec): string => (sh.points ? (sh.linkA || sh.linkB ? 'Ligação' : 'Linha') : SHAPE_NAME[sh.type]);
/** Nome curto do clipe para a interface (linha do tempo, camadas, cartões). */
export function clipLabel(c: Clip): string {
  // O contador mostra o número em que ele termina.
  if (c.kind === 'title' && c.counter) return counterText(c, c.duration);
  if (c.kind === 'title' || c.kind === 'caption') return c.text;
  if (c.kind === 'shape') return c.name || shapeName(c.shape);
  if (c.kind === 'camera') return c.name || 'Câmera';
  if (c.kind === 'effect') return c.name || effectName(c.effect.preset);
  if (c.kind === 'sfx') return c.name || soundFxName(c.soundFx.preset);
  return c.name;
}
/** Clipe que existe no espaço 3D: uma camada 3D ou uma câmera (pode seguir ou ser seguido). */
export const isSpatial = (c: Clip): c is Layer3DClip | CameraClip => c.kind === 'camera' || is3D(c);

export interface MediaItem {
  id: string;
  /** Caminho absoluto do arquivo original. O original nunca é alterado. */
  path: string;
  name: string;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  /** Imagem parada (PNG, JPG, WebP): vira camada de imagem, sem duração própria. */
  still?: boolean;
  /** Feita pelo Separar do fundo: de qual foto saiu e com que ajustes (src/core/separate.ts). */
  cut?: MediaCut;
  /** Crédito que a licença pede (som ou foto baixados da internet): vai na descrição do vídeo. */
  credit?: string;
  /** Onde cai cada batida da música (s do arquivo, src/core/beats.ts). */
  beats?: number[];
  /** A força de cada batida (0 a 1), pelo som dela: uma para cada tempo de `beats`. Sem isto, todas valem igual. */
  beatForce?: number[];
  /** Onde começa cada palavra falada ou cantada, pelo som (s do arquivo, src/core/beats.ts). */
  wordStarts?: number[];
}

/** LUT 3D importada de um .cube (o arquivo não é preciso depois: a grade fica no projeto). */
export interface LutItem {
  id: string;
  name: string;
  /** Pontos por eixo (33). */
  size: number;
  /** RGB 8 bits, vermelho mais rápido, em base64. */
  data: string;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  hidden: boolean;
  locked: boolean;
  /** Volume da faixa no mixer (dB, −60 a +12). Na faixa de vídeo é a Voz; na de áudio, a Música. */
  gainDb: number;
  /** Som da faixa desligado (a imagem continua). */
  muted: boolean;
}

/** Som do projeto inteiro (tela Áudio). */
export interface ProjectAudio {
  /** Fader Geral (dB, −60 a +12). */
  masterDb: number;
  /** Som cruzado nas emendas (ms, 0 a 150): cada lado continua um pouco além do corte. */
  crossfadeMs: number;
  /** Voz recomendada: limpeza da fala no som dos vídeos (faixa Voz). */
  voice: VoiceSettings;
  /** Abaixar a música quando a pessoa fala (ducking): ligado e quanto (dB, −24 a −3). */
  duck: { on: boolean; depthDb: number };
}

export const DEFAULT_DUCK = { on: true, depthDb: -12 };
export const DEFAULT_AUDIO: ProjectAudio = { masterDb: 0, crossfadeMs: 60, voice: DEFAULT_VOICE, duck: DEFAULT_DUCK };
export const GAIN_MIN_DB = -60;
export const GAIN_MAX_DB = 12;
export const CROSSFADE_MAX_MS = 150;

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
}

export interface Project {
  schema: 'diretor.project';
  version: 1;
  id: string;
  name: string;
  /** Aumenta a cada mudança gravada (manual ou aprovada). */
  revision: number;
  settings: ProjectSettings;
  /** O formato foi escolhido pela pessoa (ao criar o projeto): o primeiro vídeo importado não o troca. */
  formatChosen?: boolean;
  /** Curto ou longo, escolhido pela pessoa (Novo projeto ou botão do formato). Sem ele, vale o formato: ver `videoKind`. */
  videoKind?: VideoKind;
  /** Criado pela IA (create_project) e ainda só com o que ela fez: a proposta oferece Aceitar tudo. A primeira edição da pessoa tira. */
  startedByAi?: boolean;
  /**
   * O FPS foi escolhido pela pessoa (ao criar o projeto, na linha do tempo ou na tela Exportar): fica
   * travado, e importar vídeo ou a IA não o trocam. Sem ele (projeto antigo, "Auto"), o FPS segue o primeiro vídeo.
   */
  fpsChosen?: boolean;
  /**
   * Os ajustes da borda do "Atrás da pessoa" (Degradê atrás, Contorno geral, lados e Topo) estão em px do vídeo final.
   * Sem ele (projeto de antes de 21/dez/2026), estavam em px da camada: ao abrir, viram px do vídeo final (vezes o
   * Tamanho do vídeo), sem mudar o que aparece.
   */
  edgePx?: 'final';
  /**
   * O grupo vale como uma peça só também na máscara, no molde, na sombra, no desfoque, na mistura e no efeito. Sem ele
   * (projeto de antes), o que estava guardado num grupo e não aparecia é desligado ao abrir (`stashGroupLook`), para o
   * vídeo continuar igual.
   */
  groupPiece?: true;
  /**
   * As fontes Inter, Montserrat e Poppins já com o peso 500. Sem ele (projeto de antes), um 500 guardado aparecia no peso
   * mais perto que existia: ao abrir, ele passa a dizer esse peso, e o texto continua igual.
   */
  weight500?: true;
  media: MediaItem[];
  /** Ordem de desenho: do fundo (índice 0) para a frente. */
  tracks: Track[];
  clips: Clip[];
  audio: ProjectAudio;
  /** LUTs importadas (tela Cor). */
  luts?: LutItem[];
  /** O que cada etapa da IA criou ou mudou (aba Camadas): fica gravado no projeto, para achar e ajustar depois. */
  aiSteps?: AiStepRecord[];
  /** Etiquetas (setinhas num quadro) que a pessoa pôs na linha do tempo ou num clipe, para citar nos pedidos à IA. */
  tags?: TimelineTag[];
  /** O título e a thumb do vídeo (tela Título e thumb). */
  cover?: Cover;
  /** O roteiro do vídeo curto, antes de montar (tela Roteiro). */
  shortPlan?: ShortPlan;
}

/**
 * As cores das etiquetas, na ordem em que as novas vão recebendo (sem vermelho, a pedido do Bruno). O id é o nome
 * da cor: é como a pessoa chama a etiqueta no pedido ("na etiqueta verde").
 */
export const TAG_COLORS = [
  { id: 'verde', hex: '#5fe08f' },
  { id: 'azul', hex: '#6cb4ff' },
  { id: 'amarelo', hex: '#ffd54a' },
  { id: 'roxo', hex: '#c69bff' },
  { id: 'rosa', hex: '#ff8ccb' },
  { id: 'ciano', hex: '#4fdde6' },
] as const;
export type TagColor = (typeof TAG_COLORS)[number]['id'];
export const isTagColor = (v: unknown): v is TagColor => TAG_COLORS.some((c) => c.id === v);
/** Nome de uma etiqueta com mais letras que isso é cortado. */
export const TAG_NAME_MAX = 40;

/**
 * Uma etiqueta: uma setinha apontando um quadro (como os marcadores dos editores de vídeo). Sem `clipId`, fica na
 * régua e aponta o instante `at` da linha do tempo inteira (s). Com `clipId`, fica presa no clipe (vídeo, áudio,
 * efeito...) e `at` é o instante dentro dele (s desde o começo do clipe): anda junto quando o clipe anda.
 */
export interface TimelineTag {
  id: string;
  /** O número da etiqueta (1, 2, 3...): o nome dela quando não tem outro. */
  n: number;
  name?: string;
  color: TagColor;
  at: number;
  clipId?: string;
}

/** Uma etapa da IA que entrou no projeto (aplicada direto ou aceita) e os clipes que ela criou ou mudou. */
export interface AiStepRecord {
  id: string;
  /** A proposta da etapa: as etapas de um mesmo pedido ficam juntas. */
  proposalId: string;
  /** O título do pedido (ex.: "Televisão ligando"). */
  title: string;
  /** O nome da etapa (ex.: "Chiado na tela"). */
  label: string;
  /** Quando entrou (ms desde 1970). */
  at: number;
  clipIds: string[];
}

/** Quantas etapas da IA o projeto guarda (as mais antigas saem). */
export const AI_STEPS_MAX = 200;

let idCounter = 0;
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${rand}`;
}

/** Vídeo curto (Reels, TikTok, Shorts) ou longo (YouTube): cada um com o seu começo. */
export type VideoKind = 'curto' | 'longo';
export const isVideoKind = (v: unknown): v is VideoKind => v === 'curto' || v === 'longo';
/** O que o formato sugere: em pé, quadrado, retrato e 4:3 (que sai em pé) são curto; deitado é longo. */
export const kindOfSize = (width: number, height: number): VideoKind => (width / height > 1.34 ? 'longo' : 'curto');
/** Curto ou longo: a escolha da pessoa ou, sem ela (projeto antigo, criado pela IA ou pelo celular), o que o formato sugere. */
export const videoKind = (p: Pick<Project, 'settings' | 'videoKind'>): VideoKind => p.videoKind ?? kindOfSize(p.settings.width, p.settings.height);

/** Formatos prontos da tela de novo projeto (e o padrão, que segue o primeiro vídeo importado). */
export const PROJECT_FORMATS: { id: string; label: string; hint: string; width: number; height: number }[] = [
  { id: '16x9', label: 'YouTube', hint: 'Deitado 16:9 (1920×1080): YouTube e telas de computador e TV.', width: 1920, height: 1080 },
  { id: '9x16', label: 'Vídeo curto', hint: 'Em pé 9:16 (1080×1920): TikTok, Reels e Shorts.', width: 1080, height: 1920 },
  { id: '4x3', label: 'Curto em 4:3', hint: 'Você edita em 4:3 e o vídeo sai no tamanho do Reels (1080×1920), com o 4:3 em cima e o resto preto: a ideia é ele continuar à vista com os comentários abertos.', width: 1440, height: 1080 },
  { id: '1x1', label: 'Quadrado', hint: 'Quadrado 1:1 (1080×1080): feed do Instagram e do LinkedIn.', width: 1080, height: 1080 },
  { id: '4x5', label: 'Retrato', hint: 'Retrato 4:5 (1080×1350): foto de feed, ocupa mais tela no celular.', width: 1080, height: 1350 },
];

/** Os FPS que a pessoa escolhe para o projeto (Novo projeto, linha do tempo e Exportar). */
export const PROJECT_FPS = [30, 60] as const;
export type ProjectFps = (typeof PROJECT_FPS)[number];
export const isProjectFps = (v: unknown): v is ProjectFps => v === 30 || v === 60;

/** `fps` (30 ou 60): o FPS escolhido ao criar, travado até o fim (fpsChosen). Sem ele: 30, seguindo o primeiro vídeo. */
export function createProject(name = 'Sem título', format?: { width: number; height: number; fps?: number }, fps?: ProjectFps): Project {
  const size = format ? { width: format.width, height: format.height } : { width: 1280, height: 720 };
  return {
    schema: 'diretor.project',
    version: 1,
    id: newId('prj'),
    name,
    revision: 0,
    settings: { ...size, fps: fps ?? format?.fps ?? 30 },
    ...(format ? { formatChosen: true } : {}),
    ...(fps ? { fpsChosen: true } : {}),
    edgePx: 'final',
    groupPiece: true,
    weight500: true,
    media: [],
    tracks: [
      { id: 'trk_video', kind: 'video', name: 'Vídeo', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_graphics', kind: 'graphics', name: 'Gráficos', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_text', kind: 'text', name: 'Texto', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_captions', kind: 'captions', name: 'Legendas', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_effects', kind: 'effects', name: 'Efeitos', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_camera', kind: 'camera', name: 'Câmera', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_sfx', kind: 'sfx', name: 'Efeitos de som', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_voice', kind: 'voice', name: 'Áudio', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_sounds', kind: 'sounds', name: 'Sons', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_music', kind: 'audio', name: 'Música', hidden: false, locked: false, gainDb: -12, muted: false },
    ],
    clips: [],
    audio: { ...DEFAULT_AUDIO, voice: { ...DEFAULT_VOICE }, duck: { ...DEFAULT_DUCK } },
  };
}

export function projectDuration(p: Project): number {
  let end = 0;
  for (const c of p.clips) end = Math.max(end, c.start + c.duration);
  return end;
}

export function findClip(p: Project, id: string): Clip | undefined {
  return p.clips.find((c) => c.id === id);
}

export function findTrack(p: Project, id: string): Track | undefined {
  return p.tracks.find((t) => t.id === id);
}

export function trackForKind(p: Project, kind: ClipKind): Track | undefined {
  return p.tracks.find((t) => t.kind === trackKindOf(kind));
}

const TRACK_OF: Record<ClipKind, TrackKind> = { video: 'video', image: 'graphics', shape: 'graphics', effect: 'effects', title: 'text', caption: 'captions', camera: 'camera', audio: 'audio', sfx: 'sfx' };
/** A faixa padrão do tipo de clipe (o áudio vai para a Música; o som separado de um vídeo, para a faixa Áudio). */
export const trackKindOf = (kind: ClipKind): TrackKind => TRACK_OF[kind];
/** As faixas que aceitam um arquivo de som, com o nome que as operações usam: voz (abaixa a música), som pronto e música. */
export type SoundLane = 'voice' | 'sounds' | 'music';
export const SOUND_LANES: SoundLane[] = ['voice', 'sounds', 'music'];
export const soundLaneTrack = (p: Pick<Project, 'tracks'>, lane: SoundLane): Track | undefined => p.tracks.find((t) => t.kind === (lane === 'music' ? 'audio' : lane));
/** Em que faixa de som está este clipe de áudio. */
export const soundLaneOf = (p: Pick<Project, 'tracks'>, c: AudioClip): SoundLane => (isVoiceAudio(p, c) ? 'voice' : isSoundClip(p, c) ? 'sounds' : 'music');

/** O clipe pode ficar numa faixa desse tipo: a do tipo dele, ou as faixas Áudio e Sons para um clipe de áudio. */
export const fitsTrack = (kind: ClipKind, track: TrackKind): boolean => track === TRACK_OF[kind] || (kind === 'audio' && (track === 'voice' || track === 'sounds'));

/** Clipe de áudio na faixa Sons (som pronto ou efeito): não abaixa na fala e tem o próprio fader. */
export function isSoundClip(p: Pick<Project, 'tracks'>, c: Clip): c is AudioClip {
  return c.kind === 'audio' && p.tracks.find((t) => t.id === c.trackId)?.kind === 'sounds';
}

/** Clipe de áudio na faixa Áudio: o som separado de um vídeo ou um arquivo posto como voz (conta como voz, não como música). */
export function isVoiceAudio(p: Pick<Project, 'tracks'>, c: Clip): c is AudioClip {
  return c.kind === 'audio' && p.tracks.find((t) => t.id === c.trackId)?.kind === 'voice';
}

/** Clipe de áudio na faixa Música ou na Sons: os dois ficam no lugar quando o vídeo é cortado. */
export function isMusicClip(p: Pick<Project, 'tracks'>, c: Clip): c is AudioClip {
  return c.kind === 'audio' && !isVoiceAudio(p, c);
}

/** O som da fala: o de um vídeo (com som, não parado) ou um áudio na faixa Áudio. */
export function isVoiceClip(p: Pick<Project, 'tracks'>, c: Clip): c is MediaClip {
  return (c.kind === 'video' && !c.freeze) || isVoiceAudio(p, c);
}

export function defaultTitleStyle(): TextStyle {
  return {
    fontFamily: DEFAULT_FONT,
    fontSize: 72,
    fontWeight: 800,
    color: '#ffffff',
    background: '',
    align: 'center',
    shadow: true,
  };
}

/**
 * O estilo de um modelo de legenda. `k` aumenta a letra e o contorno junto com o quadro (1 num projeto de 720 px no
 * lado menor; 1,5 num de 1080).
 */
export function captionStyleForPreset(preset: CaptionPreset, k = 1): TextStyle {
  const base: TextStyle = {
    fontFamily: DEFAULT_FONT,
    fontSize: 34,
    fontWeight: 600,
    color: '#ffffff',
    background: 'rgba(0,0,0,0.55)',
    align: 'center',
    shadow: false,
  };
  const bold: TextStyle = { ...base, fontFamily: 'Montserrat', fontSize: 38, fontWeight: 800, background: '', stroke: '#000000', strokeWidth: 4, caps: true };
  const st: TextStyle =
    preset === 'padrao'
      ? { ...base, background: '', shadow: true }
      : preset === 'destaque'
        ? { ...base, color: '#0b1d2b', background: '#bfe3ff', fontWeight: 700 }
        : preset === 'contorno'
          ? { ...bold, fontWeight: 900, shadow: true }
          : preset === 'palavra'
            ? { ...bold, accent: '#ffd400' }
            : preset === 'karaoke'
              ? { ...bold, fontFamily: 'Poppins', strokeWidth: 3, accent: '#7c3aed' }
              : preset === 'emoji'
                ? { ...bold, fontSize: 36, strokeWidth: 3 }
                : base;
  if (k === 1) return st;
  const r = (v: number) => Math.round(v * k * 10) / 10;
  return { ...st, fontSize: Math.min(400, r(st.fontSize)), ...(st.strokeWidth ? { strokeWidth: Math.min(STROKE_MAX, r(st.strokeWidth)) } : {}) };
}

/** Quanto a letra de um modelo cresce neste projeto (o lado menor do quadro ÷ 720). */
export const textScale = (p: Project): number => Math.max(0.25, Math.min(6, Math.min(p.settings.width, p.settings.height) / 720));

const PROP_NAMES: Record<ClipKind, string[]> = {
  video: ['x', 'y', 'scale', 'opacity', 'volume'],
  title: ['x', 'y', 'scale', 'opacity'],
  // Na legenda, y anda a partir da posição normal dela (embaixo). O tamanho (scale) só fica guardado quando muda.
  caption: ['y', 'opacity'],
  audio: ['volume'],
  image: ['x', 'y', 'scale', 'opacity'],
  shape: ['x', 'y', 'scale', 'opacity'],
  // Posição, giro e zoom da câmera ficam no registro (sparse): sem eles, a câmera padrão.
  camera: ['x', 'y'],
  // Efeito: a força (0 a 100%), animável.
  effect: ['amount'],
  // Efeito de som por fora: a força fica no soundFx (o som é processado de uma vez, sem animação).
  sfx: [],
};
const PROP_DEFAULT: Record<string, number> = { x: 0, y: 0, scale: 1, opacity: 1, volume: 0, amount: 100 };
const clampDb = (v: number) => Math.min(GAIN_MAX_DB, Math.max(GAIN_MIN_DB, v));
/** Volume antigo (0 a 1) em dB. */
export const linToDb = (v: number) => (v > 0 ? clampDb(20 * Math.log10(v)) : GAIN_MIN_DB);

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);

const titleEmphasis = (v: unknown): number[] =>
  Array.isArray(v) ? [...new Set<number>(v.filter((i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < 500))].sort((a, b) => a - b) : [];

function normalizeStyle(raw: unknown, base: TextStyle): TextStyle {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof TextStyle, unknown>>;
  const align = s.align === 'left' || s.align === 'right' || s.align === 'center' ? s.align : base.align;
  // Os campos novos (contorno, caixa alta, destaque) só existem quando usados: um projeto antigo fica igual. Desligado
  // à mão, o campo fica guardado vazio (o modelo da legenda não o traz de volta ao abrir).
  const has = (k: keyof TextStyle) => Object.prototype.hasOwnProperty.call(s, k) && s[k] !== undefined;
  const out: TextStyle = {
    fontFamily: canonicalFamily(str(s.fontFamily, base.fontFamily) || base.fontFamily),
    fontSize: Math.min(FONT_SIZE_MAX, Math.max(6, num(s.fontSize, base.fontSize))),
    fontWeight: Math.min(1000, Math.max(100, num(s.fontWeight, base.fontWeight))),
    color: str(s.color, base.color) || base.color,
    background: str(s.background, base.background),
    align,
    shadow: typeof s.shadow === 'boolean' ? s.shadow : base.shadow,
  };
  if (has('stroke') || base.stroke !== undefined) {
    out.stroke = has('stroke') ? str(s.stroke, '') : (base.stroke ?? '');
    out.strokeWidth = Math.min(STROKE_MAX, Math.max(0, num(s.strokeWidth, base.strokeWidth ?? 4)));
  }
  if (has('stroke2') || base.stroke2 !== undefined) {
    out.stroke2 = has('stroke2') ? str(s.stroke2, '') : (base.stroke2 ?? '');
    out.stroke2Width = Math.min(STROKE_MAX, Math.max(0, num(s.stroke2Width, base.stroke2Width ?? 6)));
  }
  if (has('caps') || base.caps !== undefined) out.caps = typeof s.caps === 'boolean' ? s.caps : base.caps === true;
  if (has('accent') || base.accent !== undefined) out.accent = has('accent') ? str(s.accent, '') : (base.accent ?? '');
  // Tipografia de motion (linha só, espaço entre letras, altura da linha e brilho): só quando usados.
  if (s.wrap === false) out.wrap = false;
  if (has('letterSpacing')) out.letterSpacing = Math.min(200, Math.max(-50, num(s.letterSpacing, 0)));
  if (has('wordSpacing')) out.wordSpacing = Math.min(500, Math.max(-100, num(s.wordSpacing, 0)));
  if (has('lineHeight')) out.lineHeight = Math.min(3, Math.max(0.6, num(s.lineHeight, 1.2)));
  if (has('glow')) out.glow = str(s.glow, '');
  const neon = normalizeNeon(s.neon);
  if (neon) out.neon = neon;
  const box = normalizeBox(s.box);
  if (box) out.box = box;
  const fit = normalizeFit(s.fit);
  if (fit) out.fit = fit;
  return out;
}

/**
 * Valida e normaliza um projeto lido do disco: estrutura quebrada vira um erro
 * claro (em vez de travar a prévia depois); detalhes faltando recebem o padrão.
 */
export function parseProject(json: unknown): Project {
  const p = json as Record<string, any>;
  if (!p || typeof p !== 'object' || p.schema !== 'diretor.project' || p.version !== 1) {
    throw new Error('Arquivo não é um projeto do Diretor (versão 1).');
  }
  if (!Array.isArray(p.clips) || !Array.isArray(p.tracks) || !Array.isArray(p.media)) {
    throw new Error('Projeto corrompido: faltam faixas, clipes ou mídias.');
  }
  const bad = (m: string): never => {
    throw new Error(`Projeto corrompido: ${m}`);
  };
  const st = p.settings ?? {};
  const settings: ProjectSettings = { width: num(st.width, 0), height: num(st.height, 0), fps: num(st.fps, 0) };
  if (settings.width < 16 || settings.height < 16 || settings.width > 3840 || settings.height > 3840 || settings.fps < 1 || settings.fps > 120)
    bad('formato do vídeo (largura, altura ou fps) inválido.');

  const media: MediaItem[] = p.media.map((m: any, i: number) => {
    const still = m?.still === true;
    // Uma imagem não tem duração; vídeo e música têm.
    if (!m || typeof m.id !== 'string' || typeof m.path !== 'string' || (!still && !(num(m.duration, 0) > 0))) bad(`mídia ${i + 1} sem id, caminho ou duração.`);
    if (still && !(num(m.width, 0) > 0 && num(m.height, 0) > 0)) bad(`a imagem ${i + 1} não tem tamanho.`);
    const beats = still ? null : normalizeBeats(m.beats, m.duration);
    const wordStarts = still ? null : normalizeBeats(m.wordStarts, m.duration);
    const beatForce = normalizeForce(m.beatForce, beats);
    return {
      id: m.id,
      path: m.path,
      name: str(m.name, m.path.split(/[\\/]/).pop() ?? m.path),
      duration: still ? 0 : m.duration,
      width: num(m.width, 0),
      height: num(m.height, 0),
      hasAudio: !still && m.hasAudio === true,
      ...(still ? { still: true } : {}),
      ...(still && readCut(m.cut) ? { cut: readCut(m.cut)! } : {}),
      ...(typeof m.credit === 'string' && m.credit.trim() ? { credit: m.credit.trim().slice(0, 500) } : {}),
      ...(beats ? { beats } : {}),
      ...(beatForce ? { beatForce } : {}),
      ...(wordStarts ? { wordStarts } : {}),
    };
  });

  const tracks: Track[] = p.tracks
    .filter((t: any) => t && typeof t.id === 'string' && TRACK_ORDER.includes(t.kind))
    .map((t: any) => ({
      id: t.id,
      kind: t.kind,
      name: str(t.name, t.kind),
      hidden: t.hidden === true,
      locked: t.locked === true,
      gainDb: clampDb(num(t.gainDb, t.kind === 'audio' ? -12 : 0)),
      muted: t.muted === true,
    }));
  // A faixa Efeitos ficava entre Gráficos e Texto (o texto saía limpo). Agora ela fica por cima de tudo o que aparece
  // na imagem: num projeto antigo, ela sobe para depois da última faixa de imagem.
  const fxAt = tracks.findIndex((t) => t.kind === 'effects');
  if (fxAt >= 0) {
    const [fx] = tracks.splice(fxAt, 1);
    let last = -1;
    tracks.forEach((t, i) => {
      if (!isOffImageTrack(t.kind)) last = i;
    });
    tracks.splice(last + 1, 0, fx);
  }
  // Faixa que faltava (projeto de antes dela): entra no lugar dela na ordem, não por cima das outras.
  for (const def of createProject().tracks) {
    if (tracks.some((t) => t.kind === def.kind)) continue;
    const rank = TRACK_ORDER.indexOf(def.kind);
    const after = tracks.findIndex((t) => TRACK_ORDER.indexOf(t.kind) > rank);
    if (after < 0) tracks.push(def);
    else tracks.splice(after, 0, def);
  }

  const ids = new Set<string>();
  const clips: Clip[] = p.clips.map((c: any, i: number) => {
    if (!c || typeof c.id !== 'string' || !CLIP_KINDS.includes(c.kind)) bad(`clipe ${i + 1} sem id ou tipo.`);
    if (ids.has(c.id)) bad(`clipe "${c.id}" repetido.`);
    ids.add(c.id);
    return normalizeClip(c, tracks, media, bad);
  });

  const luts: LutItem[] = Array.isArray(p.luts)
    ? p.luts
        .filter((l: any) => l && typeof l.id === 'string' && l.id && latticeOk(l.size, l.data))
        .map((l: any) => ({ id: l.id, name: str(l.name, 'LUT') || 'LUT', size: l.size, data: l.data }))
    : [];
  const project: Project = {
    schema: 'diretor.project',
    version: 1,
    id: str(p.id, newId('prj')) || newId('prj'),
    name: str(p.name, 'Sem título') || 'Sem título',
    revision: Math.max(0, Math.floor(num(p.revision, 0))),
    settings,
    ...(p.formatChosen === true ? { formatChosen: true } : {}),
    ...(isVideoKind(p.videoKind) ? { videoKind: p.videoKind } : {}),
    ...(p.startedByAi === true ? { startedByAi: true } : {}),
    ...(p.fpsChosen === true && (settings.fps === 30 || settings.fps === 60) ? { fpsChosen: true } : {}),
    edgePx: 'final',
    groupPiece: true,
    weight500: true,
    media,
    tracks,
    clips,
    audio: {
      masterDb: clampDb(num(p.audio?.masterDb, DEFAULT_AUDIO.masterDb)),
      crossfadeMs: Math.min(CROSSFADE_MAX_MS, Math.max(0, Math.round(num(p.audio?.crossfadeMs, DEFAULT_AUDIO.crossfadeMs)))),
      voice: normalizeVoice(p.audio?.voice),
      duck: {
        on: typeof p.audio?.duck?.on === 'boolean' ? p.audio.duck.on : DEFAULT_DUCK.on,
        depthDb: Math.min(-3, Math.max(-24, num(p.audio?.duck?.depthDb, DEFAULT_DUCK.depthDb))),
      },
    },
    ...(luts.length ? { luts } : {}),
  };
  const aiSteps = normalizeAiSteps(p.aiSteps, ids);
  if (aiSteps.length) project.aiSteps = aiSteps;
  const tags = normalizeTags(p.tags, project.clips);
  if (tags.length) project.tags = tags;
  const cover = normalizeCover(p.cover);
  if (cover) project.cover = cover;
  const shortPlan = normalizeShortPlan(p.shortPlan);
  if (shortPlan) project.shortPlan = shortPlan;
  // Um vão de menos de meio quadro entre dois vídeos (arredondamento de versões antigas) fecha: nele cabia um quadro preto.
  closeSavedSeams(project);
  // Uma transição só existe numa emenda: a que ficou sem o vídeo do outro lado sai.
  dropOrphanTransitions(project);
  // Seguir só vale para uma camada 3D (ou câmera) que existe, sem voltas: o resto solta.
  dropBrokenParents(project);
  dropBrokenMattes(project);
  // A forma animada da máscara por pontos que não confere com a máscara (outro número de pontos) sai.
  for (const c of project.clips) if (isMaskKind(c.kind)) dropBrokenShapes(c);
  // Curva de velocidade: a média (speed do clipe) sai dos pontos.
  for (const c of project.clips) if (c.kind === 'video' && c.props.speed) syncSpeed(c, project.media.find((m) => m.id === c.mediaId)?.duration);
  if (p.edgePx !== 'final') for (const c of project.clips) personEdgeToFinalPx(c);
  if (p.groupPiece !== true) stashGroupLook(project);
  if (p.weight500 !== true) keepOldWeights(project);
  return project;
}


/** Projeto de antes do peso 500: cada texto guarda o peso que ele de fato mostrava. */
function keepOldWeights(p: Project): void {
  for (const c of p.clips) {
    if (c.kind !== 'title' && c.kind !== 'caption') continue;
    c.style.fontWeight = weightBefore500(c.style.fontFamily, c.style.fontWeight);
    if (c.kind === 'title') for (const w of c.words ?? []) if (w.weight !== undefined) w.weight = weightBefore500(c.style.fontFamily, w.weight);
  }
  for (const l of p.cover?.layers ?? []) if (l.kind === 'text') l.weight = weightBefore500(l.font, l.weight);
}

/** As etapas da IA gravadas no projeto: só as que ainda têm algum clipe do projeto. */
function normalizeAiSteps(raw: unknown, clipIds: Set<string>): AiStepRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: AiStepRecord[] = [];
  for (const r of raw as any[]) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id || !Array.isArray(r.clipIds)) continue;
    const ids = [...new Set((r.clipIds as unknown[]).filter((id): id is string => typeof id === 'string' && clipIds.has(id)))];
    if (!ids.length) continue;
    out.push({ id: r.id, proposalId: str(r.proposalId, ''), title: str(r.title, ''), label: str(r.label, '') || 'Etapa da IA', at: num(r.at, 0), clipIds: ids });
  }
  return out.slice(-AI_STEPS_MAX);
}

/**
 * As etiquetas gravadas no projeto: as de clipe só com o clipe que ainda existe (o instante dentro dele); números e ids
 * sem repetir. As da primeira versão (um pedaço de start a end, ou clipIds) viram a setinha no começo do pedaço ou do
 * primeiro clipe.
 */
export function normalizeTags(raw: unknown, clips: readonly Pick<Clip, 'id' | 'duration'>[]): TimelineTag[] {
  if (!Array.isArray(raw)) return [];
  const out: TimelineTag[] = [];
  const seen = new Set<string>();
  const numbers = new Set<number>();
  for (const r of raw as any[]) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    const n = Math.floor(num(r.n, 0));
    if (n < 1 || numbers.has(n)) continue;
    const color: TagColor = isTagColor(r.color) ? r.color : TAG_COLORS[(n - 1) % TAG_COLORS.length].id;
    const name = str(r.name, '').trim().slice(0, TAG_NAME_MAX);
    const base = { id: r.id, n, color, ...(name ? { name } : {}) };
    const clipId = typeof r.clipId === 'string' ? r.clipId : Array.isArray(r.clipIds) ? (r.clipIds as unknown[]).find((id) => clips.some((c) => c.id === id)) : undefined;
    if (clipId !== undefined || Array.isArray(r.clipIds)) {
      const clip = clips.find((c) => c.id === clipId);
      if (!clip) continue;
      out.push({ ...base, at: Math.min(clip.duration, Math.max(0, num(r.at, 0))), clipId: clip.id });
    } else {
      const at = num(r.at, num(r.start, -1));
      if (at < 0) continue;
      out.push({ ...base, at });
    }
    seen.add(r.id);
    numbers.add(n);
  }
  return out;
}
/**
 * Valida e normaliza um clipe lido do disco (ou colado de outro lugar): estrutura quebrada chama `bad` (que lança);
 * detalhes faltando recebem o padrão. A faixa é a do tipo do clipe (a de `trackId`, se for desse tipo).
 */
export function normalizeClip(c: any, tracks: Track[], media: MediaItem[], bad: (m: string) => never): Clip {
  if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id || !CLIP_KINDS.includes(c.kind)) bad('clipe sem id ou tipo.');
  const kind = c.kind as ClipKind;
  const start = num(c.start, -1);
  const duration = num(c.duration, 0);
  if (start < 0 || duration <= 0) bad(`clipe "${c.id}" com início ou duração inválidos.`);
  const tk = trackKindOf(kind);
  // O áudio pode estar na faixa Áudio (o som separado de um vídeo); o resto vai para a faixa do tipo.
  const track = tracks.find((t) => t.id === c.trackId && fitsTrack(kind, t.kind)) ?? tracks.find((t) => t.kind === tk)!;
  const props: Record<string, AnimProp> = {};
  // As de cor só existem quando mudaram (sem elas, vale o padrão).
  const sparse = PROPS.filter((d) => isSparseFor(d, kind) && d.kinds.includes(kind) && c.props?.[d.name] && typeof c.props[d.name] === 'object').map((d) => d.name);
  for (const name of [...PROP_NAMES[kind], ...sparse]) {
    const ap = c.props?.[name];
    const keyframes: Keyframe[] = Array.isArray(ap?.keyframes)
      ? ap.keyframes
          .filter((k: any) => k && typeof k.id === 'string' && Number.isFinite(k.t) && Number.isFinite(k.v))
          .map((k: any) => ({
            id: k.id,
            t: k.t,
            v: k.v,
            ...(k.ease === 'custom' ? (isCurve(k.curve) ? { ease: 'custom' as const, curve: [...k.curve] as Curve } : { ease: 'easeInOut' as const }) : { ease: EASINGS.includes(k.ease) ? k.ease : 'linear' }),
            ...(k.even === true && k.ease !== 'zoomEven' && k.ease !== 'hold' ? { even: true as const } : {}),
            ...(typeof k.group === 'string' && k.group ? { group: k.group } : {}),
            ...(isShapeProp(name) ? readPts(k.pts) : {}),
          }))
      : [];
    // Projeto de antes do motor de áudio: o volume era um número de 0 a 1 no clipe.
    const fallback =
      name === 'volume' && !ap && typeof c.volume === 'number' ? linToDb(Math.min(1, Math.max(0, c.volume))) : (PROP_DEFAULT[name] ?? PROPS.find((d) => d.name === name)?.default ?? 0);
    props[name] = { value: num(ap?.value, fallback), keyframes: sortedKeyframes(keyframes) };
  }
  const base = { id: c.id, trackId: track.id, name: str(c.name, ''), start, duration, props };
  // Tela Motion 3D: camada no espaço 3D e a camada que ela segue (conferida depois, com todos os clipes lidos). E a máscara.
  const mask = isLayer3DKind(kind) ? normalizeMask(c.mask) : null;
  const matte = isLayer3DKind(kind) ? normalizeMatte(c.matte) : null;
  const glue = isLayer3DKind(kind) && kind !== 'video' ? normalizeGlue(c.glue) : null;
  const pin = isLayer3DKind(kind) && kind !== 'video' && !(glue && c.threeD === true) ? normalizePin(c.pin) : null;
  const ckey = canHaveColorKey(kind) && c.colorKey ? normalizeClipColorKey(c.colorKey) : null;
  const l3d = isLayer3DKind(kind)
    ? {
        ...(c.threeD === true ? { threeD: true } : {}),
        ...(c.threeD === true && c.flatOutside === true && typeof c.parentId === 'string' && c.parentId ? { flatOutside: true } : {}),
        ...(c.ownPerspective === true ? { ownPerspective: true } : {}),
        ...(typeof c.parentId === 'string' && c.parentId ? { parentId: c.parentId } : {}),
        ...(mask ? { mask } : {}),
        ...(matte ? { matte } : {}),
        ...(isBlendMode(c.blend) && c.blend !== 'normal' ? { blend: c.blend } : {}),
        ...(canHaveLayerBlur(kind) && normalizeLayerBlur(c.blur) ? { blur: normalizeLayerBlur(c.blur) } : {}),
        ...(canHaveSceneLight(kind) && normalizeSceneLight(c.sceneLight) ? { sceneLight: normalizeSceneLight(c.sceneLight)! } : {}),
        ...(ckey ? { colorKey: ckey } : {}),
        ...readExtras(kind, c),
        ...(glue && c.threeD === true ? { glue } : {}),
        ...(pin ? { pin } : {}),
      }
    : {};
  if (kind === 'camera') return { ...base, kind, ...(typeof c.parentId === 'string' && c.parentId ? { parentId: c.parentId } : {}), ...(typeof c.fogColor === 'string' && /^#[0-9a-f]{6}$/i.test(c.fogColor) ? { fogColor: c.fogColor } : {}) } satisfies CameraClip;
  if (kind === 'effect') {
    const effect = normalizeEffect(c.effect);
    if (!effect) bad(`o efeito "${c.id}" não tem um modelo conhecido.`);
    return { ...base, kind, effect } satisfies EffectClip;
  }
  if (kind === 'sfx') {
    const soundFx = normalizeSoundFx(c.soundFx);
    if (!soundFx) bad(`o efeito de som "${c.id}" não tem um modelo conhecido.`);
    return { ...base, kind, soundFx } satisfies SfxClip;
  }
  // Efeito de vídeo dentro do clipe (vídeo, imagem ou forma): o que não cabe no clipe sai.
  const vfx = kind === 'video' || kind === 'image' || kind === 'shape' ? normalizeClipVideoFx(c.videoFx, duration) : null;
  const videoFx = vfx ? { videoFx: vfx } : {};
  if (kind === 'image') {
    if (!media.some((m) => m.id === c.mediaId && m.still)) bad(`a imagem "${c.id}" aponta para uma mídia que não é imagem ou não está no projeto.`);
    // Original é o padrão (o campo só existe com Preencher ou Ajustar).
    const fit = c.fit === 'fill' || c.fit === 'fit' ? (c.fit as ImageFit) : null;
    const solid = normalizeSolid(c.solid);
    return { ...base, kind, mediaId: c.mediaId as string, ...l3d, ...(fit ? { fit } : {}), ...(solid ? { solid } : {}), ...(c.behind === true ? { behind: true } : {}), ...videoFx } satisfies ImageClip;
  }
  if (kind === 'shape') {
    const solid = normalizeSolid(c.solid);
    const shape = normalizeShape(c.shape);
    const anchor = SHAPE_ANCHORS.includes(c.anchor) && shape.type !== 'path' && !c.group ? { anchor: c.anchor as ShapeAnchor } : {};
    return { ...base, kind, shape, ...anchor, ...(c.group && typeof c.group === 'object' ? { group: normalizeGroup(c.group) } : {}), ...(!c.group && normalizeWave(c.wave) ? { wave: normalizeWave(c.wave)! } : {}), ...l3d, ...(solid ? { solid } : {}), ...(c.behind === true ? { behind: true } : {}), ...videoFx } satisfies ShapeClip;
  }
  if (kind === 'video' || kind === 'audio') {
    if (!media.some((m) => m.id === c.mediaId)) bad(`o ${kind === 'video' ? 'vídeo' : 'áudio'} "${c.id}" aponta para uma mídia que não está no projeto.`);
    const fade = (v: unknown) => Math.min(duration / 2, Math.max(0, num(v, 0)));
    // Velocidade só fora de 1× (um projeto antigo fica igual); o quadro parado não anda no arquivo.
    const speed = c.freeze === true && kind === 'video' ? 1 : normalizeSpeed(c.speed ?? 1);
    const soundFx = normalizeSoundFx(c.soundFx, duration);
    const tone = normalizeTone(c.tone);
    const echo = normalizeEcho(c.echo, duration);
    const mc = {
      ...base,
      mediaId: c.mediaId as string,
      in: Math.max(0, num(c.in, 0)),
      muted: c.muted === true,
      fadeIn: fade(c.fadeIn),
      fadeOut: fade(c.fadeOut),
      ...(speed !== 1 ? { speed } : {}),
      ...(soundFx ? { soundFx } : {}),
      ...(tone ? { tone } : {}),
      ...(echo ? { echo } : {}),
    };
    if (kind === 'audio') return { ...mc, kind } satisfies AudioClip;
    const color = normalizeColor(c.color);
    const tr = normalizeTransition(c.transitionOut);
    const tune = normalizeTune(c.cutoutTune);
    const paint = normalizePaint(c.cutoutPaint);
    const erase = normalizeErase(c.erase);
    return {
      ...mc,
      kind,
      ...(color ? { color } : {}),
      ...(tr ? { transitionOut: tr } : {}),
      ...(c.freeze === true ? { freeze: true } : {}),
      ...(c.front === true ? { front: true } : {}),
      ...(c.cutout === true ? { cutout: true } : {}),
      ...(tune ? { cutoutTune: tune } : {}),
      ...(paint ? { cutoutPaint: paint } : {}),
      ...(erase ? { erase } : {}),
      ...(isVideoRow(c.row) && c.row > 0 ? { row: c.row } : {}),
      ...(c.detachedAudio === true && c.freeze !== true ? { detachedAudio: true } : {}),
      ...l3d,
      ...videoFx,
    } satisfies VideoClip;
  }
  const text = str(c.text, '');
  const textFx = normalizeTextFx(c.textFx);
  if (kind === 'title') {
    const solid = normalizeSolid(c.solid);
    const counter = normalizeCounter(c.counter);
    // O número do contador só existe com o contador.
    if (!counter) delete props.count;
    const anchor = TEXT_ANCHORS.includes(c.anchor) ? (c.anchor as TextAnchor) : null;
    return {
      ...base,
      kind,
      text,
      style: normalizeStyle(c.style, defaultTitleStyle()),
      ...l3d,
      ...(solid ? { solid } : {}),
      ...(counter ? { counter } : {}),
      ...(titleEmphasis(c.emphasis).length ? { emphasis: titleEmphasis(c.emphasis) } : {}),
      ...(normalizeWords(c.words) ? { words: normalizeWords(c.words)! } : {}),
      ...(anchor ? { anchor } : {}),
      ...(textFx ? { textFx } : {}),
      ...(normalizeMorph(c.morph) ? { morph: normalizeMorph(c.morph)! } : {}),
    } satisfies TitleClip;
  }
  const preset: CaptionPreset = CAPTION_PRESET_IDS.includes(c.preset) ? c.preset : 'caixa';
  const emphasis = Array.isArray(c.emphasis) ? [...new Set<number>(c.emphasis.filter((i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < 500))].sort((a, b) => a - b) : [];
  const emoji = typeof c.emoji === 'string' && c.emoji.trim() ? c.emoji.trim().slice(0, 16) : '';
  return {
    ...base,
    kind,
    text,
    preset,
    style: normalizeStyle(c.style, captionStyleForPreset(preset)),
    ...(emphasis.length ? { emphasis } : {}),
    ...(emoji ? { emoji } : {}),
    ...(textFx ? { textFx } : {}),
  } satisfies CaptionClip;
}

const CLIP_KINDS: ClipKind[] = ['video', 'title', 'caption', 'audio', 'image', 'shape', 'camera', 'effect', 'sfx'];

/**
 * A camada que `c` segue, quando vale agora: as duas no espaço 3D (uma camada 3D ou uma câmera). Com o 3D desligado
 * numa delas, a ligação fica guardada e volta a valer quando o 3D voltar.
 */
export function parentOf(p: Project, c: Clip): (Layer3DClip | CameraClip) | undefined {
  const id = (c as Layer3DFields).parentId;
  if (!id || !isSpatial(c)) return undefined;
  const par = p.clips.find((x) => x.id === id);
  return par && par.id !== c.id && isSpatial(par) ? par : undefined;
}

/** Seguir `parentId` a partir de `c` volta para `c`? (ou passa por uma camada que não existe mais) */
export function parentLoops(p: Project, c: Clip, parentId: string, byId?: ReadonlyMap<string, Clip>): boolean {
  const seen = new Set<string>([c.id]);
  let id: string | undefined = parentId;
  while (id) {
    if (seen.has(id)) return true;
    seen.add(id);
    const par: Clip | undefined = byId ? byId.get(id) : p.clips.find((x) => x.id === id);
    if (!par) return false;
    id = (par as Layer3DFields).parentId;
  }
  return false;
}

/** Tira o `parentId` que não vale mais (a camada seguida sumiu ou a ligação fecha uma volta). Muda `p`. Devolve quantos saíram. */
export function dropBrokenParents(p: Project): number {
  let n = 0;
  const byId = new Map(p.clips.map((c) => [c.id, c]));
  for (const c of p.clips) {
    const f = c as Layer3DFields;
    if (!f.parentId) continue;
    const par = byId.get(f.parentId);
    if (!par || par.id === c.id || !(par.kind === 'camera' || isLayer3DKind(par.kind)) || parentLoops(p, c, f.parentId, byId)) {
      delete f.parentId;
      n++;
    }
  }
  return n;
}

/**
 * Tira o recorte por outra camada que não vale mais: o molde saiu do projeto, é a própria camada, não pode recortar,
 * ou também tem recorte (molde de molde não vale: o mais antigo fica). Muda `p`. Devolve quantos saíram.
 */
export function dropBrokenMattes(p: Project): number {
  let n = 0;
  for (const c of p.clips) {
    const f = c as Layer3DFields;
    if (!f.matte) continue;
    const src = p.clips.find((x) => x.id === f.matte!.clipId);
    if (!src || src.id === c.id || !isMaskKind(src.kind) || !isMaskKind(c.kind) || (isPersonMatte(f.matte) && !canHavePerson(src.kind))) {
      delete f.matte;
      n++;
    }
  }
  // Um molde não tem recorte: quem é molde de alguém perde o próprio (o vídeo do "Atrás da pessoa" não é molde).
  const sources = matteSources(p);
  for (const c of p.clips) {
    const f = c as Layer3DFields;
    if (f.matte && sources.has(c.id)) {
      delete f.matte;
      n++;
    }
  }
  return n;
}

/** O contador de um título (casas de 0 a 3 e o passo); sem ele, null. */
export function normalizeCounter(raw: unknown): TitleCounter | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = (raw as Record<string, unknown>).decimals;
  const step = num((raw as Record<string, unknown>).step, 0);
  return { decimals: Math.min(COUNTER_DECIMALS_MAX, Math.max(0, Math.round(num(d, 0)))), ...(step > 0 ? { step: Math.min(COUNTER_STEP_MAX, step) } : {}) };
}

export const DEFAULT_SOLID: Solid3D = { depth: 40, bevel: 6, material: 'brilho' };
export const SOLID_DEPTH_MAX = 1000;
export const SOLID_BEVEL_MAX = 60;
/** O raio da borda arredondada (`round`). */
export const SOLID_ROUND_MAX = 1000;

export function normalizeSolid(raw: unknown): Solid3D | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    depth: Math.min(SOLID_DEPTH_MAX, Math.max(0, num(r.depth, DEFAULT_SOLID.depth))),
    bevel: Math.min(r.round === true ? SOLID_ROUND_MAX : SOLID_BEVEL_MAX, Math.max(0, num(r.bevel, DEFAULT_SOLID.bevel))),
    material: MATERIALS_3D.includes(r.material as Material3D) ? (r.material as Material3D) : DEFAULT_SOLID.material,
    // Cor da lateral só quando escolhida ("" volta para a automática).
    ...(str(r.side, '').trim() ? { side: str(r.side, '').trim() } : {}),
    ...(str(r.sideBack, '').trim() ? { sideBack: str(r.sideBack, '').trim() } : {}),
    ...(r.drawn === true ? { drawn: true } : {}),
    ...(r.round === true ? { round: true } : {}),
  };
}

export const DEFAULT_SHAPE: ShapeSpec = { type: 'rect', width: 480, height: 270, radius: 36, color: '#7cc4ff' };
export const SHAPE_SIZE_MAX = 8000;

/** Degradê redondo: até onde o centro sai do meio da forma e até onde o degradê vai (px). */
export const RADIAL_MAX = 5000;
export const RADIAL_REACH_MAX = 10_000;

export function normalizeShape(raw: unknown): ShapeSpec {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const width = Math.min(SHAPE_SIZE_MAX, Math.max(1, num(r.width, DEFAULT_SHAPE.width)));
  const height = Math.min(SHAPE_SIZE_MAX, Math.max(1, num(r.height, DEFAULT_SHAPE.height)));
  return {
    type: SHAPE_TYPES.includes(r.type as ShapeType) ? (r.type as ShapeType) : DEFAULT_SHAPE.type,
    width,
    height,
    radius: Math.min(Math.min(width, height) / 2, Math.max(0, num(r.radius, DEFAULT_SHAPE.radius))),
    color: str(r.color, DEFAULT_SHAPE.color) || DEFAULT_SHAPE.color,
    // Degradê, contorno e desfoque: só quando usados (uma forma antiga fica igual). "" tira.
    ...(str(r.color2, '') ? { color2: str(r.color2, ''), angle: Math.max(-360, Math.min(360, num(r.angle, 90))) } : {}),
    ...(str(r.color2, '') && r.radial === true ? { radial: true } : {}),
    ...(str(r.color2, '') && r.radial === true && num(r.radialX, 0) ? { radialX: Math.max(-RADIAL_MAX, Math.min(RADIAL_MAX, num(r.radialX, 0))) } : {}),
    ...(str(r.color2, '') && r.radial === true && num(r.radialY, 0) ? { radialY: Math.max(-RADIAL_MAX, Math.min(RADIAL_MAX, num(r.radialY, 0))) } : {}),
    ...(str(r.color2, '') && r.radial === true && num(r.radialReach, 0) > 0 ? { radialReach: Math.min(RADIAL_REACH_MAX, num(r.radialReach, 0)) } : {}),
    ...(str(r.color2, '') && str(r.color3, '') && typeof r.color3At === 'number' && Number.isFinite(r.color3At) && r.color3At !== 50 ? { color3At: Math.max(0, Math.min(100, r.color3At)) } : {}),
    ...(str(r.stroke, '') && num(r.strokeWidth, 8) > 0 ? { stroke: str(r.stroke, ''), strokeWidth: Math.min(200, num(r.strokeWidth, 8)) } : {}),
    ...(r.hollow === true ? { hollow: true } : {}),
    ...(num(r.blur, 0) > 0 ? { blur: Math.min(400, num(r.blur, 0)) } : {}),
    // Fundos (src/core/backgrounds.ts): degradê de três cores e girando, quadriculado e luzes. Só quando usados.
    ...(str(r.color2, '') && str(r.color3, '') ? { color3: str(r.color3, '') } : {}),
    ...(str(r.color2, '') && num(r.spin, 0) !== 0 ? { spin: Math.max(-SPIN_MAX, Math.min(SPIN_MAX, num(r.spin, 0))) } : {}),
    ...(normalizePattern(r.pattern) ? { pattern: normalizePattern(r.pattern)! } : {}),
    ...(normalizeLights(r.lights) ? { lights: normalizeLights(r.lights)! } : {}),
    ...(normalizeKeyboard(r.keyboard) ? { keyboard: normalizeKeyboard(r.keyboard)! } : {}),
    // (Uma linha não tem miolo para virar vidro.)
    ...(normalizeGlass(r.glass) && !(r.type === 'path' && r.points) ? { glass: normalizeGlass(r.glass)! } : {}),
    ...(normalizeRim(r.rim) && !(r.type === 'path' && r.points) ? { rim: normalizeRim(r.rim)! } : {}),
    ...(readFollow(r.follow) ? { follow: readFollow(r.follow)! } : {}),
    ...normalizeLine(r),
  };
}

const linePoints = (v: unknown): [number, number][] | null =>
  Array.isArray(v) && v.length >= 2 && v.length <= LINE_POINTS_MAX && v.every((q) => Array.isArray(q) && q.length === 2 && q.every((x) => Number.isFinite(x))) ? v.map((q) => [q[0], q[1]]) : null;

const lineLink = (v: unknown): LineLink | null => {
  const l = v as LineLink | null;
  return l && typeof l === 'object' && typeof l.clipId === 'string' && l.clipId ? { clipId: l.clipId, side: LINK_SIDES.includes(l.side) ? l.side : 'auto' } : null;
};

/** O traçado (linha por pontos ou desenho do SVG), o pedaço do contorno que aparece, as pontas e o tracejado. */
function normalizeLine(r: Record<string, unknown>): Partial<ShapeSpec> {
  const out: Partial<ShapeSpec> = {};
  if (r.type === 'path') {
    const points = linePoints(r.points);
    if (points) {
      out.points = points;
      if (r.smooth === true) out.smooth = true;
      if (points.length === 2) {
        if (num(r.bend, 0)) out.bend = Math.max(-200, Math.min(200, num(r.bend, 0)));
        if (r.sCurve === true) out.sCurve = true;
        const [a, b] = [lineLink(r.linkA), lineLink(r.linkB)];
        if (a) out.linkA = a;
        if (b) out.linkB = b;
      }
    } else if (typeof r.d === 'string' && flattenPath(r.d, 1e9).length) {
      out.d = r.d;
      if (r.evenodd === true) out.evenodd = true;
      // Sem ponto nem traçado que se leia: vira um retângulo.
    } else out.type = 'rect';
  }
  const pct = (v: unknown, d: number) => Math.max(0, Math.min(100, num(v, d)));
  if (pct(r.from, 0) > 0) out.from = pct(r.from, 0);
  if (pct(r.to, 100) < 100) out.to = pct(r.to, 100);
  if (pct(r.drawStart, 0) > 0 && pct(r.drawStart, 0) < 100) out.drawStart = pct(r.drawStart, 0);
  if (r.drawBack === true) out.drawBack = true;
  if (LINE_TIPS.includes(r.tip as LineTip)) out.tip = r.tip as LineTip;
  if (LINE_TIPS.includes(r.tail as LineTip)) out.tail = r.tail as LineTip;
  if (num(r.dash, 0) > 0) {
    out.dash = Math.min(2000, num(r.dash, 0));
    out.gap = Math.max(0.5, Math.min(2000, num(r.gap, num(r.dash, 0))));
    if (num(r.dashMove, 0)) out.dashMove = Math.max(-5000, Math.min(5000, num(r.dashMove, 0)));
  }
  return out;
}

/** O quadriculado lido do disco (ou pedido): tipo e cor válidos; o resto recebe o padrão e fica nos limites. */
export function normalizePattern(raw: unknown): ShapePattern | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!PATTERN_TYPES.includes(r.type as PatternType)) return null;
  const color = str(r.color, '');
  if (!color) return null;
  const clampMove = (v: unknown) => Math.max(-PATTERN_MOVE_MAX, Math.min(PATTERN_MOVE_MAX, num(v, 0)));
  const fade = Math.max(0, Math.min(1, num(r.fade, 0)));
  return {
    type: r.type as PatternType,
    color,
    size: Math.max(PATTERN_SIZE_MIN, Math.min(PATTERN_SIZE_MAX, num(r.size, 80))),
    width: Math.max(0.5, Math.min(400, num(r.width, 2))),
    ...(clampMove(r.moveX) ? { moveX: clampMove(r.moveX) } : {}),
    ...(clampMove(r.moveY) ? { moveY: clampMove(r.moveY) } : {}),
    ...(fade > 0 ? { fade } : {}),
    ...(r.type === 'dots' && normalizeReact(r.react) ? { react: normalizeReact(r.react)! } : {}),
  };
}

/** As luzes de aurora lidas do disco: de 1 a 4 cores e a velocidade (0 a 5). */
export function normalizeLights(raw: unknown): { colors: string[]; speed: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const colors = Array.isArray(r.colors) ? r.colors.filter((c): c is string => typeof c === 'string' && !!c.trim()).slice(0, LIGHTS_MAX) : [];
  if (!colors.length) return null;
  return { colors, speed: Math.max(0, Math.min(5, num(r.speed, 1))) };
}

/** Curva válida: 2 a 8 pontos de 0 a 1, com a entrada sempre crescendo. */
export function curveOk(pts: unknown): pts is CurvePoint[] {
  if (!Array.isArray(pts) || pts.length < 2 || pts.length > 8) return false;
  let last = -1;
  for (const pt of pts) {
    if (!Array.isArray(pt) || pt.length !== 2 || !pt.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) return false;
    if (pt[0] <= last + 1e-4) return false;
    last = pt[0];
  }
  return true;
}

function normalizeColor(raw: any): ClipColor | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: ClipColor = {};
  if (raw.curves && typeof raw.curves === 'object') {
    const curves: ColorCurves = {};
    for (const ch of ['master', 'r', 'g', 'b'] as const) if (curveOk(raw.curves[ch])) curves[ch] = raw.curves[ch].map((pt: CurvePoint) => [pt[0], pt[1]]);
    if (Object.keys(curves).length) out.curves = curves;
  }
  if (raw.look && typeof raw.look.id === 'string' && raw.look.id) out.look = { id: raw.look.id, amount: Math.min(100, Math.max(0, num(raw.look.amount, 100))) };
  return out.curves || out.look ? out : null;
}
