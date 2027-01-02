// Camada única de operações de edição. A interface (mão) e o Claude (MCP) usam
// exatamente estas operações: o editor valida alvo, parâmetros e intervalo antes
// de aplicar qualquer uma delas.

import { isPlanBlock, normalizeShortPlan, PLAN_BLOCKS, PLAN_MAX_ROWS, type ShortPlan } from './shortPlan';
import { type Cover, normalizeCover } from './cover';
import { type ClipGlue, type GlueMark, normalizeGlue } from './glue';
import { type ClipPin, groupMembers, isGroup, normalizePin } from './attach';
import { isWave, wavesChanged } from './waves';
import { MATCH_KEYS, MATCH_LIMITS, type MatchLayerOp, planMatch } from './matchLayer';
import { CUT_ZOOM_MAX, cutZoomOps, type CutZoomOp, planCutZoom, planSceneZoom, sceneZoomOps, type SceneZoomOp } from './sceneZoom';
import { groupBlock, groupOps, moveAll, pinBlock, pinOps, planPin, simplifyOps, SMOOTH_PROPS, ungroupOps } from './attachOps';
import { ARRANGE_KEYS, type ArrangeSpec, arrangeErrors, arrangeOps } from './arrange';
import { planBeatCuts } from './beatCuts';
import { ADD_DRAWING_KEYS, type AddDrawingSpec, drawingErrors, drawingOps } from './svgImport';
import { ADD_CHAT_KEYS, type AddChatSpec, chatClips, chatMessageOf, planChat, SET_CHAT_KEYS, type SetChatSpec } from './chat';
import { chatErrors, type ChatInfo, isChat, readChatInfo } from './chatInfo';
import { type MapInfo, readMapInfo } from './mapInfo';
import { ADD_MAP_KEYS, ADD_TO_MAP_KEYS, type AddMapSpec, type AddToMapSpec, addToMapOps, mapErrors, mapOps } from './maps';
import { ADD_SCENE_KEYS, type AddSceneSpec, sceneErrors, sceneOps, SCENES } from './figureScenes';
import { placeErrors } from './scenePlace';
import { ADD_FIGURE_KEYS, type AddFigureSpec, figureDef, figureErrors, figureOps, paintErrors, type PaintFigureSpec, paintOps } from './figures';
import { type FigureInfo, figureInfo, followErrors, type FollowSpec, type JointInfo, MOVE_LABEL, moveOfTag, readFigure, readJoint } from './figureInfo';
import { moveErrors, MOVE_FIGURE_KEYS, type MoveFigureSpec, moveOps, runsOf } from './figureMoves';
import { ADD_PIECE_KEYS, type AddPieceSpec, CLICK_KEYS, type ClickSpec, clickErrors, clickOps, pieceDef, pieceErrors, pieceOps } from './kit';
import { changeExtras, extrasErrors, LEVEL_MAX, type LayerRepeat, type LayerShadow, readExtras } from './layerExtras';
import { type MorphSpec, morphErrors, normalizeMorph } from './morph';
import { DEFAULT_WAVE, normalizeWave, WAVE_DURATION, WAVE_DURATION_LIMITS, type WaveSpec, waveErrors } from './waveSpec';
import { isLinked } from './link';
import { isKeyboard, KEYBOARD_KEYS, keyboardErrors, type KeyboardSpec, mergeKeyboard, newKeyboard, splitKeyboard } from './keyboard';
import { glassErrors, type GlassSpec, normalizeGlass } from './glass';
import { normalizeRim, rimErrors, type RimSpec } from './rim';
import { cameraDistance } from './scene3d';
import { hasLook, lookHint, lookNow, lookPatch } from './look';
import { centerPoints, pointsNow } from './shapePath';
import { flattenPath, polyBox } from './svgPath';
import { canHaveLayerBlur, canHaveSceneLight, LAYER_BLUR_MAX, normalizeLayerBlur, normalizeSceneLight, type SceneLight, sceneLightErrors } from './sceneLight';
import { glueOps, planGlueOp } from './glueOps';
import {
  type CaptionClip,
  type CaptionPreset,
  type Clip,
  type ClipKind,
  type Easing,
  EASINGS,
  isCurve,
  type Curve,
  type MediaItem,
  type Project,
  type TextStyle,
  type TitleClip,
  type VideoClip,
  type AudioClip,
  type SfxClip,
  canHaveVideoFx,
  captionStyleForPreset,
  defaultTitleStyle,
  findClip,
  findTrack,
  CROSSFADE_MAX_MS,
  DEFAULT_AUDIO,
  DEFAULT_DUCK,
  GAIN_MAX_DB,
  GAIN_MIN_DB,
  newId,
  isMediaClip,
  SOUND_LANES,
  type SoundLane,
  type MediaClip,
  soundLaneTrack,
  isVideoRow,
  VIDEO_ROW_MAX,
  videoRow,
  trackForKind,
  type ColorCurves,
  type LutItem,
  curveOk,
  type ImageClip,
  type ImageFit,
  IMAGE_FITS,
  BLEND_MODES,
  type BlendMode,
  isBlendMode,
  canHaveColorKey,
  type ClipColorKey,
  normalizeClipColorKey,
  defaultImageFit,
  type ShapeClip,
  type CameraClip,
  type EffectClip,
  type Layer3DClip,
  type ShapeSpec,
  type Solid3D,
  DEFAULT_SHAPE,
  LINE_POINTS_MAX,
  LINE_TIPS,
  LINK_SIDES,
  type LineTip,
  type LinkSide,
  DEFAULT_SOLID,
  MATERIALS_3D,
  SHAPE_SIZE_MAX,
  SHAPE_TYPES,
  SOLID_BEVEL_MAX,
  SOLID_ROUND_MAX,
  COUNTER_STEP_MAX,
  SOLID_DEPTH_MAX,
  dropBrokenMattes,
  dropBrokenParents,
  isLayer3DKind,
  is3D,
  normalizeShape,
  RADIAL_MAX,
  RADIAL_REACH_MAX,
  normalizeSolid,
  parentLoops,
  projectDuration,
  normalizeClip,
  CAPTION_PRESET_IDS,
  STROKE_MAX,
  textScale,
  COUNTER_DECIMALS_MAX,
  normalizeCounter,
  SHAPE_ANCHORS,
  type ShapeAnchor,
  TEXT_ANCHORS,
  type TextAnchor,
  canBeBehind,
  PATTERN_TYPES,
  PATTERN_SIZE_MAX,
  PATTERN_SIZE_MIN,
  PATTERN_MOVE_MAX,
  REACT_LIMITS,
  normalizeReact,
  SPIN_MAX,
  LIGHTS_MAX,
  type ShapePattern,
  type TagColor,
  type TimelineTag,
  isTagColor,
  TAG_NAME_MAX,
  type GroupSound,
  readGroupSound,
  isVideoKind, kindOfSize, type VideoKind,
} from './model';
import { READY_SOUNDS } from './audio/sounds';
import { nextTagNumber, tagColorFor } from './tags';
import { type AddBackgroundSpec, BACKGROUND_IDS, backgroundDef, backgroundOps } from './backgrounds';
import { CAMERA_PASS_LABEL, CAMERA_PASS_MAX, CAMERA_PASS_MIN, type CameraPassSpec, cameraPassLayers, cameraPassOps, canLeadCameraPass } from './cameraPass';
import { type AddEffectSpec, type CameraFields, type ClipVideoFx, EFFECT_DEFAULT_AMOUNT, EFFECT_PRESET_IDS, effectDurationAt, effectName, effectPreset, effectSpecFor, type EffectSpec, isEffectDate, isEffectPreset, isEffectTime, nextShine, normalizeCamera, normalizeClipVideoFx } from './effects';
import { shineErrors } from './shine';
import { colorKeyErrors, mergeColorKey } from './colorKey';
import { ADD_SHINE_KEYS, type AddShineSpec, addShineErrors, addShineOps } from './shineOps';
import { eachInnerFx, fxActiveAt, retimeFx, spanErrors, splitFx } from './clipFx';
import {
  FX_AMOUNT_MAX,
  FX_AMOUNT_MIN,
  FX_COLORS_MAX,
  FX_DURATION_MAX,
  FX_DURATION_MIN,
  FX_SOFT_MAX,
  FX_SOFT_MIN,
  CURVE,
  CURVE_KEYS,
  FX_EXTRA_KEYS,
  FX_EXTRAS,
  type FxExtra,
  hasExtra,
  LETTER_TIMED,
  type LetterOrder,
  LETTER_ORDERS,
  TEXT_FX_SLOTS,
  type TextFx,
  type TextFxPick,
  type TextFxSlot,
  mergeTextFx,
  effectsFor,
  slotOf,
  splitTextFx,
  textEffect,
} from './textFx';
import { TYPING_KEYS, typingErrors, type TypingOptions } from './typing';
import { type AddTemplateSpec, TEMPLATE_MAX_DURATION, TEMPLATE_MIN_DURATION, TITLE_TEMPLATE_IDS, templateIds, templateOps, titleTemplate } from './titles';
import { captionTemplate, captionWords, emojiError, emojiFor, tallCaptionY } from './captions';
import { CAPTION_SPLITS, type CaptionSplit, captionTitleId, captionTitleOps } from './captionTitles';
import { canonicalFamily } from './fonts';
import { normalizeWords, wordErrors, type WordStyle } from './words';
import { boxErrors, normalizeBox } from './textBox';
import { FONT_SIZE_MAX, fitErrors, normalizeFit, refitTitle, stretchTo } from './textFit';
import { NEON_FILLS, NEON_KEYS, NEON_LIMITS, normalizeNeon } from './neon';
import { FREEZE_DEFAULT, FREEZE_MAX, freezePlacement, freezeTarget, isFrozen } from './freeze';
import { clipsSpan, freshKeyframeIds, relinkClips, withEffects } from './clipboard';
import { topLevelAt } from './stack';
import { COLOR_PROPS, isColorProp } from './color/grade';
import { isBuiltinLook, LOOKS } from './color/looks';
import { latticeOk } from './color/cube';
import {
  type ClipMask,
  type ClipMatte,
  fromMaskItems,
  genericMaskProp,
  isMaskKind,
  canHavePerson,
  isMaskProp,
  MASK_KEYS,
  MASK_MODES,
  MASK_PROPS,
  MASK_SHAPES,
  MASK_TEMPLATES,
  type MaskItem,
  maskCount,
  maskIndexOfProp,
  maskItems,
  type MaskMode,
  type MaskPoint,
  type MaskProp,
  maskPropName,
  maskPropsOf,
  type MaskShape,
  matteSources,
  MATTE_MODES,
  type MatteMode,
  MASK_POINT_LIMIT,
  MAX_MASK_POINTS,
  MAX_MASKS,
  MIN_MASK_POINTS,
  normalizeMask,
  normalizeMatte,
  pointsForShape,
  readMaskPoint,
  dropBrokenShapes,
  insertPt,
  maskPathIndex,
  maskPathProp,
  pathPointsAt,
  ptsOf,
  shapeKeysWithout,
  shapeKeysWithPoint,
  sideFraction,
  withPts,
  densifyAt,
  densifyCounts,
  densifyFlags,
  densifyPts,
  sidesBetween,
  finalPxPerPlanePx,
} from './mask';
import { type PaintOp, type PaintStroke, normalizePaint, planPaint } from './cutoutPaint';
import { ERASE_POINTS_MAX, ERASE_SOFT_MAX, type EraseItem, type EraseOp, normalizeErase, planErase } from './erase';
import { type CutoutTune, mergeTune, normalizeTune, tuneError } from './cutoutTune';
import { edgeTrackStore, followEdgeOps } from './edgeFollow';
import { DEPTH_MAX, SEPARATE_IMAGE_KEYS, type SeparateImageOp, separateOps, separateProblem } from './separate';
import type { MediaCut } from './separateSpec';
import { solveStore } from './glue';
import { followShapeOps } from './maskFollow';
import { KEYS_MAX } from './keyText';
import { speedAt, speedCurve, syncSpeed, toTimeline } from './speed';
import { closeVideoSeams } from './videoSeams';
import { edgePlaceAt } from './render';
import {
  type EdgeEdit,
  EDGE_BLEND_MAX,
  EDGE_BLEND_MIN,
  EDGE_EDIT_MAX,
  EDGE_PUSH_MAX,
  EDGE_SOFT_MAX,
  EDGE_SPAN_MAX,
  edgeEditToFinal,
  readEdgeEdit,
  remapAtInsert,
  remapAtRemove,
  remapEdgeEdits,
  retimeEdgeEdits,
} from './maskEdges';
import { DEFAULT_VOICE, type VoiceSettings, voiceErrors } from './audio/voice';
import { type ClipSoundFx, isSoundFxPreset, mergeSoundFx, normalizeSoundFx, SOUND_FX_IDS, soundFxErrors, soundFxName, soundFxPreset } from './audio/soundFx';
import { echoErrors, type EchoPatch, mergeEcho } from './audio/echo';
import { mergeTone, toneErrors, type ToneKey } from './audio/tone';
import { normalizeBeats, normalizeForce } from './beats';
import { FOLLOW_TOLERANCE_MAX, FOLLOW_TOLERANCE_MIN, type FollowTarget, followOps, trackStore } from './tracking';
import { cutKeyframes, partitionKeyframes, remapKeyframes, retimeKeyframes, sameGroup } from './keyframes';
import { colorToNum, defaultProps, ease, evalClipProp, evalProp, evalShape, isRgbProp, numToColor, isShapeProp, isSpaceProp, keyframeAt, keyframeGroups, propDef, readShapePts, shapeMark, sortedKeyframes } from './properties';
import { OVERLAP_SEAMS_MAX, OVERLAP_TAIL_MAX, type OverlapSeam, overlapSeamOps } from './overlapSeams';
import { MAX_RANGES, type RippleOptions, type TimeRange, planInsert, planRemoveRanges, pushAfter, speedRipple, trimRipple } from './ripple';
import {
  DIRECTIONS,
  TRANSITION_MAX,
  TRANSITION_MIN,
  TRANSITIONS,
  type TransitionDirection,
  type TransitionType,
  dropOrphanTransitions,
  isDirection,
  isTransitionType,
  maxTransitionDuration,
  partnerOf,
  seamNear,
  transitionDef,
  transitionLabel,
} from './transitions';
import { EPS, MIN_DURATION, SAME_T, round } from './time';
import { normalizeSpeed, sourceEnd, SPEED_MAX, SPEED_MIN, speedLabel, speedOf, toSource } from './speed';
import { REFRAME_FITS, type ReframeFit, reframeProject } from './reframe';
import { formatLabel } from './projectList';

export type ClipChanges = {
  name?: string;
  /** Áudio: muda de faixa (voz, som ou música), com o volume e os efeitos dele. */
  track?: SoundLane;
  start?: number;
  duration?: number;
  in?: number;
  text?: string;
  style?: Partial<TextStyle>;
  preset?: CaptionPreset;
  muted?: boolean;
  fadeIn?: number;
  fadeOut?: number;
  /**
   * Vídeo e música: velocidade (0,1 a 10; 0,5 = câmera lenta, 2 = duas vezes mais rápido). Sem `duration`, o clipe
   * mostra o mesmo trecho do arquivo e a duração muda junto; num vídeo, o que vem depois anda junto e as legendas de
   * dentro dele acompanham a fala.
   */
  speed?: number;
  /** Tela Motion 3D: liga ou desliga o 3D da camada (vídeo, título, imagem, forma). */
  threeD?: boolean;
  /** Camada 3D: aparece como se estivesse no meio do quadro, onde quer que esteja (false ou null: a perspectiva da câmera). */
  ownPerspective?: boolean | null;
  /** Seguir outra camada 3D ou câmera (null solta). */
  parentId?: string | null;
  /** Volume do texto, da forma ou da imagem 3D (null tira: fica plano). */
  solid?: Partial<Solid3D> | null;
  /** Forma: tipo, largura, altura, cantos, cor e (fundo) degradê, quadriculado e luzes; pattern/lights null tiram. */
  shape?: ShapeChanges;
  /** Imagem e forma: fundo (fica atrás de tudo, inclusive do vídeo). */
  behind?: boolean;
  /** Vídeo, título, imagem e forma: o modo de mistura (BLEND_MODES; "normal" ou null volta ao normal). */
  blend?: BlendMode | null;
  /** Título e imagem: desfoque da camada em px do projeto (0 ou null tira). */
  blur?: number | null;
  /** Título, imagem e forma: luz da cena (os números mudados entram por cima dos de agora; null tira). */
  sceneLight?: Partial<SceneLight> | null;
  /** Sombra, cópias e desfoque de movimento (src/core/layerExtras.ts): muda só o que veio; null tira. */
  /** Onda em círculo: muda só o que veio (a forma tem de ser uma onda). */
  wave?: Omit<Partial<WaveSpec>, 'follow'> & { follow?: string | null };
  shadow?: Partial<LayerShadow> | null;
  /** A segunda e a terceira sombra (ficam por baixo da primeira). */
  shadow2?: Partial<LayerShadow> | null;
  shadow3?: Partial<LayerShadow> | null;
  repeat?: Partial<LayerRepeat> | null;
  motionBlur?: number | null;
  /** Quanto maior, mais na frente das outras camadas (0 ou null: a ordem da faixa). */
  level?: number | null;
  /** Vídeo, imagem e forma: espelhada na horizontal / de cabeça para baixo (false ou null: normal). */
  flipX?: boolean | null;
  flipY?: boolean | null;
  /** Câmera: a cor da neblina (null: a de fábrica). */
  fogColor?: string | null;
  /**
   * Vídeo e imagem: Selecionar por cor (src/core/colorKey.ts: colors, tolerance, hue/sat/val, limpeza; invert tira as
   * cores). Os campos mudados entram por cima dos de agora; null tira.
   */
  colorKey?: Record<string, unknown> | null;
  /** Título e legenda: efeitos de texto por lugar (in, loop, out, look); null num lugar tira, null no todo tira tudo. */
  textFx?: TextFxPatch | null;
  /** Título: a frase de antes vira esta (src/core/morph.ts); muda só o que veio, null tira. */
  morph?: Partial<MorphSpec> | null;
  /** Máscaras: a forma, os pontos, o inverter e as outras (`more`); null tira as máscaras e os números delas. */
  mask?: Partial<ClipMask> | null;
  /** Recorte por outra camada (null tira). */
  matte?: ClipMatte | null;
  /** Legenda: as palavras destacadas (posição no texto, a partir de 0); [] tira. */
  emphasis?: number[];
  /** Título: a cor e o peso de cada palavra (a lista inteira); null ou [] tira. */
  words?: WordStyle[] | null;
  /** Legenda: o emoji em cima ("" tira). */
  emoji?: string;
  /** Título: o contador (o # do texto vira o número da prop `count`); null tira o contador e o número. */
  counter?: { decimals?: number; step?: number } | null;
  /** Título: a Posição X é a borda esquerda ou direita do texto (null: o meio). */
  anchor?: ShapeAnchor | null;
  /** Imagem: encaixe no quadro (Preencher, Ajustar ou Original). */
  fit?: ImageFit;
  /** Vídeo: na frente das imagens e formas (false volta para trás delas). */
  front?: boolean;
  /** Vídeo: recorte automático da pessoa, para as camadas "Atrás da pessoa" (false tira). */
  cutout?: boolean;
  /** Vídeo: como a IA olha o vídeo e como a borda do recorte é tratada (null num campo tira ele; null aqui tira todos). */
  cutoutTune?: { [K in keyof CutoutTune]?: CutoutTune[K] | null } | null;
  /** Vídeo: a linha na faixa Vídeo (0 = a de baixo, a principal; cada linha acima fica por cima na imagem). */
  row?: number;
  /** Efeito de vídeo: troca o modelo, a semente ou os letreiros da câmera (camera null tira os que foram mudados). */
  effect?: { preset?: string; seed?: number; camera?: Partial<CameraFields> | null; shine?: Record<string, unknown> | null };
  /**
   * Vídeo e música: o efeito de som do pedaço (eco, robô...); sem preset muda só a força; from/to (s do clipe) dizem o
   * trecho dentro dele (sem eles, fica o trecho de agora; 0 e a duração = o clipe inteiro); null tira. No bloco da
   * faixa Efeitos de som (kind "sfx"): o modelo e a força do bloco.
   */
  soundFx?: Partial<ClipSoundFx> | null;
  /** Vídeo e música: equalizador e tom (só os campos que mudam; um campo null volta ao normal; null tira tudo). */
  tone?: Partial<Record<ToneKey, number | null>> | null;
  /** Eco numa frase (vídeo e áudio): from/to (s do clipe), gap, times, volume, drop e muffle; null tira. */
  echo?: EchoPatch | null;
  /**
   * Vídeo, imagem e forma: efeito de vídeo DENTRO do clipe (só nele, não no que está embaixo nem nos textos): o modelo
   * (os mesmos de addEffect), a força (0 a 100) e o trecho from/to (s do clipe; sem eles, fica o de agora ou o clipe
   * inteiro). null tira.
   */
  videoFx?: VideoFxPatch | null;
};

/** Mudança no efeito de vídeo de dentro do clipe. */
export type VideoFxPatch = {
  preset?: string;
  amount?: number;
  from?: number;
  to?: number;
  seed?: number;
  camera?: Partial<CameraFields> | null;
  /** Brilho de metal: os campos mudados (src/core/shine.ts; null num campo volta ao do modelo, null tudo volta ao modelo). */
  shine?: Record<string, unknown> | null;
};

/** Mudança na forma: o quadriculado e as luzes mudam só o que vier (null tira). */
export type ShapeChanges = Omit<Partial<ShapeSpec>, 'glass' | 'rim' | 'keyboard' | 'pattern' | 'lights' | 'tip' | 'tail' | 'linkA' | 'linkB' | 'follow'> & {
  /** As juntas do personagem com que a forma dobra (null: nenhuma). */
  follow?: FollowSpec[] | null;
  /** Linha: as pontas (null tira) e as camadas em que ela se prende (null solta). */
  tip?: LineTip | null;
  tail?: LineTip | null;
  linkA?: { clipId: string; side?: LinkSide } | null;
  linkB?: { clipId: string; side?: LinkSide } | null;
  keyboard?: { [K in keyof KeyboardSpec]?: KeyboardSpec[K] | null } | null;
  pattern?: Partial<ShapePattern> | null;
  /** Vidro: muda só o que vier (null: deixa de ser vidro). */
  glass?: Partial<GlassSpec> | null;
  /** Sombra na beirada, para dentro: muda só o que vier (null tira). */
  rim?: Partial<RimSpec> | null;
  lights?: { colors?: string[]; speed?: number } | null;
};
/** Mudança nos efeitos de texto: uma escolha por lugar (null tira aquele lugar). */
export type TextFxPatch = Partial<Record<TextFxSlot, Partial<TextFxPick> | null>>;

export type AnimationPreset =
  | 'fadeIn'
  | 'fadeOut'
  | 'slideUpIn'
  | 'slideDownIn'
  | 'slideLeftIn'
  | 'slideRightIn'
  | 'slideUpOut'
  | 'slideDownOut'
  | 'popIn'
  | 'popOut'
  | 'slowZoom'
  | 'enterLeft'
  | 'enterRight'
  | 'dropIn'
  | 'riseIn'
  | 'zoomIn'
  | 'springIn'
  | 'exitLeft'
  | 'exitRight'
  | 'dropOut'
  | 'zoomOut'
  | 'crossRight'
  | 'crossLeft'
  | 'crossUp'
  | 'crossDown'
  | 'driftLeft'
  | 'driftRight'
  | 'driftUp'
  | 'driftDown'
  | 'blink'
  | 'pulse'
  | 'float'
  | 'shake'
  | 'punch'
  | 'kenBurns'
  | 'spinIn'
  | 'flipIn'
  | 'flyIn'
  | 'spinOut'
  | 'flyOut'
  | 'turntable'
  | 'pushIn'
  | 'orbit'
  | 'pullOut'
  | 'truckLeft'
  | 'truckRight'
  | 'craneUp'
  | 'craneDown'
  | 'handheld'
  | 'vertigo'
  | 'drawOn'
  | 'drawOff'
  | 'maskRevealRight'
  | 'maskRevealLeft'
  | 'maskRevealUp'
  | 'maskRevealDown'
  | 'maskOpen'
  | 'maskWipeRight'
  | 'maskWipeLeft'
  | 'maskClose';

export interface AnimationPresetDef {
  name: AnimationPreset;
  label: string;
  kind: 'in' | 'out' | 'span';
  /** Só para camada 3D ('3d'), câmera ('camera'), camada com máscara ('mask') ou forma com contorno ('line'). */
  needs?: '3d' | 'camera' | 'mask' | 'line';
  /** Duração padrão (s) de uma entrada ou saída (sem: 0,6). */
  dur?: number;
  /** Suavização padrão (sem: desacelerar na entrada, acelerar na saída). */
  ease?: Easing;
  /** O que ela faz, numa frase (dica na galeria). */
  hint?: string;
  /** "O tempo todo" que fica entre a entrada e a saída do clipe (não briga com elas). */
  between?: boolean;
}

export const ANIMATION_PRESETS: AnimationPresetDef[] = [
  { name: 'fadeIn', label: 'Aparecer', kind: 'in' },
  { name: 'fadeOut', label: 'Desaparecer', kind: 'out' },
  { name: 'slideUpIn', label: 'Subir e aparecer', kind: 'in' },
  { name: 'slideDownIn', label: 'Descer e aparecer', kind: 'in' },
  { name: 'slideLeftIn', label: 'Entrar pela direita', kind: 'in' },
  { name: 'slideRightIn', label: 'Entrar pela esquerda', kind: 'in' },
  { name: 'slideUpOut', label: 'Subir e sumir', kind: 'out' },
  { name: 'slideDownOut', label: 'Descer e sumir', kind: 'out' },
  { name: 'popIn', label: 'Surgir crescendo', kind: 'in' },
  { name: 'popOut', label: 'Sumir encolhendo', kind: 'out' },
  { name: 'slowZoom', label: 'Zoom lento', kind: 'span' },
  // Galeria de animações prontas: entram e saem pelas bordas do quadro, saltam, quicam, atravessam...
  { name: 'enterLeft', label: 'Vir da esquerda', kind: 'in', dur: 0.7, ease: 'easeOut', hint: 'Entra de fora do quadro, pela esquerda.' },
  { name: 'enterRight', label: 'Vir da direita', kind: 'in', dur: 0.7, ease: 'easeOut', hint: 'Entra de fora do quadro, pela direita.' },
  { name: 'dropIn', label: 'Cair e quicar', kind: 'in', dur: 0.9, ease: 'bounce', hint: 'Cai do alto e quica no lugar.' },
  { name: 'riseIn', label: 'Subir de baixo', kind: 'in', dur: 0.7, ease: 'backOut', hint: 'Sobe de fora do quadro, passa um pouco e volta.' },
  { name: 'zoomIn', label: 'Chegar de perto', kind: 'in', dur: 0.6, ease: 'easeOut', hint: 'Começa grande e transparente e encaixa no lugar.' },
  { name: 'springIn', label: 'Saltar', kind: 'in', dur: 0.8, ease: 'spring', hint: 'Cresce de pequeno com efeito de mola.' },
  { name: 'exitLeft', label: 'Sair pela esquerda', kind: 'out', dur: 0.6, ease: 'backIn', hint: 'Recua um pouco e sai do quadro pela esquerda.' },
  { name: 'exitRight', label: 'Sair pela direita', kind: 'out', dur: 0.6, ease: 'backIn', hint: 'Recua um pouco e sai do quadro pela direita.' },
  { name: 'dropOut', label: 'Cair para fora', kind: 'out', dur: 0.6, ease: 'easeIn', hint: 'Cai e sai por baixo do quadro.' },
  { name: 'zoomOut', label: 'Crescer e sumir', kind: 'out', dur: 0.5, ease: 'easeIn', hint: 'Cresce e some, como se viesse para a câmera.' },
  { name: 'crossRight', label: 'Atravessar →', kind: 'span', ease: 'linear', hint: 'Entra pela esquerda e sai pela direita, no trecho todo.' },
  { name: 'crossLeft', label: 'Atravessar ←', kind: 'span', ease: 'linear', hint: 'Entra pela direita e sai pela esquerda, no trecho todo.' },
  { name: 'crossUp', label: 'Atravessar ↑', kind: 'span', ease: 'linear', hint: 'Entra por baixo e sai por cima, no trecho todo.' },
  { name: 'crossDown', label: 'Atravessar ↓', kind: 'span', ease: 'linear', hint: 'Entra por cima e sai por baixo, no trecho todo.' },
  // Letreiro: a camada anda devagar e sem parar no trecho todo (fileiras de texto correndo, faixas, fundos).
  { name: 'driftLeft', label: 'Correr ←', kind: 'span', ease: 'linear', hint: 'Anda devagar para a esquerda, sem parar (letreiro).' },
  { name: 'driftRight', label: 'Correr →', kind: 'span', ease: 'linear', hint: 'Anda devagar para a direita, sem parar (letreiro).' },
  { name: 'driftUp', label: 'Correr ↑', kind: 'span', ease: 'linear', hint: 'Sobe devagar, sem parar (coluna de texto correndo).' },
  { name: 'driftDown', label: 'Correr ↓', kind: 'span', ease: 'linear', hint: 'Desce devagar, sem parar (coluna de texto correndo).' },
  { name: 'blink', label: 'Piscar', kind: 'span', dur: 0.8, ease: 'hold', hint: 'Pisca (some e volta) rápido, como um alerta.' },
  { name: 'pulse', label: 'Pulsar', kind: 'span', ease: 'easeInOut', between: true, hint: 'Cresce e volta, sem parar, entre a entrada e a saída.' },
  { name: 'float', label: 'Flutuar', kind: 'span', ease: 'easeInOut', between: true, hint: 'Sobe e desce devagar, entre a entrada e a saída.' },
  { name: 'shake', label: 'Tremer', kind: 'span', dur: 0.5, ease: 'easeInOut', hint: 'Treme para os lados por meio segundo.' },
  { name: 'punch', label: 'Batida', kind: 'span', dur: 0.35, ease: 'easeOut', hint: 'Cresce rápido e volta, bom para marcar uma batida.' },
  { name: 'kenBurns', label: 'Ken Burns', kind: 'span', ease: 'easeInOut', between: true, hint: 'Aproxima devagar e anda um pouco para o lado (bom em fotos).' },
  // Tela Motion 3D (camada com o 3D ligado).
  { name: 'spinIn', label: 'Girar e aparecer (3D)', kind: 'in', needs: '3d', dur: 0.8, ease: 'spring' },
  { name: 'flipIn', label: 'Virar e aparecer (3D)', kind: 'in', needs: '3d', dur: 0.8, ease: 'spring' },
  { name: 'flyIn', label: 'Vir de longe (3D)', kind: 'in', needs: '3d', dur: 0.9, ease: 'easeOut' },
  { name: 'spinOut', label: 'Girar e sumir (3D)', kind: 'out', needs: '3d', dur: 0.6, ease: 'easeIn' },
  { name: 'flyOut', label: 'Ir para longe (3D)', kind: 'out', needs: '3d', dur: 0.7, ease: 'easeIn' },
  { name: 'turntable', label: 'Girar sem parar (3D)', kind: 'span', needs: '3d', ease: 'linear' },
  // Câmera.
  { name: 'pushIn', label: 'Câmera aproxima', kind: 'span', needs: 'camera', ease: 'easeInOut' },
  { name: 'orbit', label: 'Câmera gira em volta', kind: 'span', needs: 'camera', ease: 'easeInOut' },
  { name: 'pullOut', label: 'Câmera afasta', kind: 'span', needs: 'camera', ease: 'easeInOut' },
  { name: 'truckLeft', label: 'Passeio para a esquerda', kind: 'span', needs: 'camera', ease: 'easeInOut', hint: 'A câmera anda de lado: o que está perto passa mais rápido' },
  { name: 'truckRight', label: 'Passeio para a direita', kind: 'span', needs: 'camera', ease: 'easeInOut', hint: 'A câmera anda de lado: o que está perto passa mais rápido' },
  { name: 'craneUp', label: 'Câmera sobe', kind: 'span', needs: 'camera', ease: 'easeInOut', hint: 'Sobe olhando para o meio da cena' },
  { name: 'craneDown', label: 'Câmera desce', kind: 'span', needs: 'camera', ease: 'easeInOut', hint: 'Desce olhando para o meio da cena' },
  { name: 'handheld', label: 'Câmera na mão', kind: 'span', needs: 'camera', ease: 'easeInOut', hint: 'Um balanço leve, como uma câmera segurada' },
  { name: 'vertigo', label: 'Vertigem', kind: 'span', needs: 'camera', ease: 'easeInOut', hint: 'Chega perto abrindo a lente: o fundo se afasta e o meio fica do mesmo tamanho' },
  { name: 'drawOn', label: 'Desenhar o contorno', kind: 'in', needs: 'line', dur: 1, ease: 'easeInOut', hint: 'A linha (ou o contorno da forma) se desenha do começo ao fim' },
  { name: 'drawOff', label: 'Apagar o contorno', kind: 'out', needs: 'line', dur: 0.8, ease: 'easeInOut', hint: 'A linha some do começo para o fim' },
  // Máscara (a camada aparece ou some pela máscara; a forma e o lugar dela não mudam no fim).
  { name: 'maskRevealRight', label: 'Revelar →', kind: 'in', needs: 'mask', dur: 0.8, ease: 'easeInOut', hint: 'A máscara abre da esquerda para a direita.' },
  { name: 'maskRevealLeft', label: 'Revelar ←', kind: 'in', needs: 'mask', dur: 0.8, ease: 'easeInOut', hint: 'A máscara abre da direita para a esquerda.' },
  { name: 'maskRevealUp', label: 'Revelar ↑', kind: 'in', needs: 'mask', dur: 0.8, ease: 'easeInOut', hint: 'A máscara abre de baixo para cima.' },
  { name: 'maskRevealDown', label: 'Revelar ↓', kind: 'in', needs: 'mask', dur: 0.8, ease: 'easeInOut', hint: 'A máscara abre de cima para baixo.' },
  { name: 'maskOpen', label: 'Abrir do meio', kind: 'in', needs: 'mask', dur: 0.8, ease: 'easeOut', hint: 'A máscara cresce do meio até o tamanho dela.' },
  { name: 'maskWipeRight', label: 'Esconder →', kind: 'out', needs: 'mask', dur: 0.7, ease: 'easeInOut', hint: 'A máscara fecha andando para a direita.' },
  { name: 'maskWipeLeft', label: 'Esconder ←', kind: 'out', needs: 'mask', dur: 0.7, ease: 'easeInOut', hint: 'A máscara fecha andando para a esquerda.' },
  { name: 'maskClose', label: 'Fechar no meio', kind: 'out', needs: 'mask', dur: 0.7, ease: 'easeIn', hint: 'A máscara encolhe até sumir no meio.' },
];

/** Presets que valem para legendas (a legenda tem posição fixa). */
export const CAPTION_PRESETS: AnimationPreset[] = ['fadeIn', 'fadeOut'];

/** As animações prontas que este clipe aceita (as do 3D só com o 3D ligado; a câmera só as dela; as da máscara ficam na seção Máscara). */
export function presetsFor(c: Clip): AnimationPresetDef[] {
  if (c.kind === 'camera') return ANIMATION_PRESETS.filter((p) => p.needs === 'camera');
  // O efeito de vídeo não anda nem cresce: só a Força anima (pontos à mão).
  if (c.kind === 'effect' || c.kind === 'sfx') return [];
  if (c.kind === 'caption') return ANIMATION_PRESETS.filter((p) => CAPTION_PRESETS.includes(p.name));
  return ANIMATION_PRESETS.filter((p) => !p.needs || (p.needs === '3d' && is3D(c)) || (p.needs === 'line' && hasLook(c, 'drawTo')));
}

/** As animações da máscara (só para camada com máscara). */
export function maskPresetsFor(c: Clip): AnimationPresetDef[] {
  return (c as { mask?: ClipMask }).mask && isMaskKind(c.kind) ? ANIMATION_PRESETS.filter((p) => p.needs === 'mask') : [];
}

/** Proporção (largura ÷ altura) do plano de uma camada, para as máscaras prontas (o texto é uma estimativa). */
/** O tamanho aproximado do plano da camada em px do projeto (vídeo e imagem encaixados; forma; o resto, o quadro). */
export function planePx(p: Project, c: Clip): { w: number; h: number } {
  if (c.kind === 'video' || c.kind === 'image') {
    const m = p.media.find((x) => x.id === c.mediaId);
    if (m && m.width > 0 && m.height > 0) {
      const k = Math.min(p.settings.width / m.width, p.settings.height / m.height);
      return { w: m.width * k, h: m.height * k };
    }
  }
  // O plano do grupo é o quadro inteiro (a máscara dele vale para o desenho de todas as camadas juntas).
  if (c.kind === 'shape' && !c.group) return { w: c.shape.width, h: c.shape.height };
  return { w: p.settings.width, h: p.settings.height };
}

export function planeAspect(p: Project, c: Clip): number {
  if (c.kind === 'video' || c.kind === 'image') {
    const m = p.media.find((x) => x.id === c.mediaId);
    if (m && m.width > 0 && m.height > 0) return m.width / m.height;
    return p.settings.width / p.settings.height;
  }
  if (c.kind === 'shape') return c.group ? p.settings.width / p.settings.height : c.shape.width / Math.max(1, c.shape.height);
  if (c.kind === 'title' || c.kind === 'caption') {
    const lines = c.text.split('\n');
    const fs = c.style.fontSize;
    const longest = Math.max(1, ...lines.map((l) => l.length));
    return (longest * fs * 0.55 + fs * 0.9) / (lines.length * fs * 1.2 + fs * 0.4);
  }
  return p.settings.width / p.settings.height;
}

export type NewClipSpec = {
  /** Áudio: "voice" põe como voz (faixa Áudio, abaixa a música), "sounds" na faixa Sons (efeitos, em 0 dB); sem ele, na Música. */
  track?: SoundLane;
  kind: ClipKind;
  id?: string;
  name?: string;
  start?: number;
  duration?: number;
  text?: string;
  mediaId?: string;
  in?: number;
  /** Vídeo e música: velocidade (0,1 a 10). Sem `duration`, o clipe vai até o fim do arquivo nessa velocidade. */
  speed?: number;
  style?: Partial<TextStyle>;
  preset?: CaptionPreset;
  /** Forma (kind "shape"): tipo, tamanho, cantos e cor. */
  shape?: Partial<ShapeSpec>;
  /** Máscara (vídeo, título, imagem, forma). */
  mask?: Partial<ClipMask>;
  /** Recorte por outra camada (vídeo, título, imagem, forma). */
  matte?: ClipMatte;
  /** Já no espaço 3D (vídeo, título, imagem, forma). */
  threeD?: boolean;
  /** Camada 3D: aparece como se estivesse no meio do quadro, onde quer que esteja (false ou null: a perspectiva da câmera). */
  ownPerspective?: boolean | null;
  /** Segue esta camada 3D ou câmera. */
  parentId?: string;
  /** Só na forma: é um grupo (invisível), com o ponto do meio (px, a partir do meio do quadro). Use a operação group. */
  group?: { x: number; y: number; together?: boolean; map?: MapInfo; chat?: ChatInfo; figure?: FigureInfo; joint?: JointInfo };
  /** Só na forma: é uma Onda em círculo (src/core/waveSpec.ts), a transição entre duas camadas ou grupos. */
  wave?: Partial<WaveSpec>;
  /** Volume (título, forma e imagem 3D). */
  solid?: Partial<Solid3D>;
  /** Legenda: palavras destacadas e o emoji em cima. */
  emphasis?: number[];
  /** Título: a cor e o peso de cada palavra. */
  words?: WordStyle[];
  emoji?: string;
  /** Título: contador (o # do texto vira o número da prop `count`) e a âncora da Posição X. */
  counter?: { decimals?: number; step?: number };
  anchor?: ShapeAnchor;
  /** Vídeo: um quadro parado (o do instante `in` do arquivo), sem som, pelo tempo de `duration` (padrão 3 s). */
  freeze?: boolean;
  /** Imagem e forma: fundo (atrás de tudo, inclusive do vídeo). */
  behind?: boolean;
  /** Modo de mistura (vídeo, título, imagem, forma): BLEND_MODES. */
  blend?: BlendMode;
  /** Título e imagem: desfoque (px). Título, imagem e forma: luz da cena. */
  blur?: number;
  sceneLight?: Partial<SceneLight>;
  /** Sombra, cópias e desfoque de movimento (src/core/layerExtras.ts). */
  shadow?: Partial<LayerShadow>;
  shadow2?: Partial<LayerShadow>;
  shadow3?: Partial<LayerShadow>;
  repeat?: Partial<LayerRepeat>;
  motionBlur?: number;
  level?: number;
  flipX?: boolean;
  flipY?: boolean;
  fogColor?: string;
  /** Vídeo e imagem: Selecionar por cor. */
  colorKey?: Record<string, unknown>;
  /** Título e legenda: efeitos de texto (src/core/textFx.ts). */
  textFx?: TextFx;
  /** Título: a frase de antes (`from`) vira esta (src/core/morph.ts). */
  morph?: Partial<MorphSpec>;
  /** Imagem: encaixe no quadro. Sem ele, Preencher quando a proporção bate com a do quadro; senão, Original. */
  fit?: ImageFit;
  /** Vídeo: na frente das imagens e formas. */
  front?: boolean;
  /** Vídeo: recorte automático da pessoa. */
  cutout?: boolean;
  /** Vídeo: como a IA olha o vídeo e como a borda do recorte é tratada (null num campo tira ele; null aqui tira todos). */
  cutoutTune?: { [K in keyof CutoutTune]?: CutoutTune[K] | null } | null;
  /** Vídeo: a linha na faixa Vídeo (sem ela, 0 = a de baixo; 1 = por cima da de baixo, 2 = por cima da 1...). */
  row?: number;
  /** Efeito de vídeo (kind "effect"): o modelo e, na câmera, os letreiros. */
  effect?: Partial<EffectSpec>;
  /** Efeito de som por fora (kind "sfx", faixa Efeitos de som): o modelo e a força. */
  soundFx?: Partial<ClipSoundFx>;
};

export type TrimEdge = 'start' | 'end';

/** Curvas a mudar: um canal com pontos troca a curva; com null, volta a ser reta. */
export type ColorCurvesPatch = { [K in keyof ColorCurves]?: ColorCurves[K] | null };
/** Look: um pronto (cinema, quente, frio, pb, vintage, vivo, natural) ou o id de uma LUT do projeto; intensidade de 0 a 100. */
export type LookSpec = { id: string; amount?: number };

/** O que o relinkMedia guarda do arquivo que entra no lugar. */
export type RelinkFile = Pick<MediaItem, 'path' | 'name' | 'duration' | 'width' | 'height' | 'hasAudio'>;

export type Op =
  | { op: 'addMedia'; media: MediaItem }
  | { op: 'addClip'; clip: NewClipSpec }
  /** Com `set.speed` num vídeo, o que vem depois anda junto e as legendas de dentro acompanham (ripple: false não mexe). */
  /** `slip`: com `set.in`, desliza só o conteúdo (keyframes, máscara animada e efeitos ficam onde estão na linha do tempo). */
  | { op: 'updateClip'; clipId: string; set: ClipChanges; ripple?: boolean; slip?: boolean }
  | { op: 'removeClip'; clipId: string }
  /** Tira um arquivo da Mídia do projeto e os clipes que usam ele (o arquivo no computador continua lá). */
  | { op: 'removeMedia'; mediaId: string }
  /** O arquivo mudou de lugar (ou outro entra no lugar dele): os clipes, cortes e efeitos continuam. */
  | { op: 'relinkMedia'; mediaId: string; file: RelinkFile; cut?: MediaCut }
  | { op: 'setProperty'; clipId: string; prop: string; value: number }
  | {
      op: 'setKeyframe';
      clipId: string;
      prop: string;
      /** Segundos relativos ao início do clipe. */
      t: number;
      v: number;
      ease?: Easing;
      /** Com ease 'custom' (ou sem ease): a curva própria [x1, y1, x2, y2] do trecho até o próximo ponto. */
      curve?: Curve;
      /**
       * Zoom constante junto com a curva do trecho (qualquer uma, menos hold): o valor cresce na mesma porcentagem a
       * cada passo da curva. Ligue no Tamanho e, com os mesmos tempos, na Posição X e Y: o ponto do zoom não escorrega.
       */
      even?: boolean;
      group?: string;
      /** Se existir, edita esse ponto; senão cria um ponto com esse id. */
      keyframeId?: string;
      /**
       * Só na forma da máscara por pontos (maskPath, mask2Path...): os pontos da forma neste instante ([x, y] em % da
       * caixa, tantos quantos a máscara tem). Sem eles, um ponto novo guarda a forma de agora e um que já existe fica
       * com a dele. `v` não vale nessas propriedades.
       */
      pts?: ([number, number] | { x: number; y: number })[];
    }
  | { op: 'removeKeyframe'; clipId: string; prop: string; keyframeId: string }
  | { op: 'clearKeyframes'; clipId: string; prop?: string; group?: string }
  | { op: 'retimeGroup'; clipId: string; group: string; start: number; duration: number }
  /**
   * Apara uma borda do clipe. `delta` é quanto a borda anda na linha do tempo
   * (positivo = para a direita). No vídeo, aparar o início mantém o clipe no
   * lugar; com ripple (o padrão), aparar vale como apagar ou abrir aquele pedaço
   * em todas as faixas, sem buraco. A animação de entrada fica no começo, a de
   * saída no fim, e o resto acompanha o conteúdo.
   */
  | { op: 'trimClip'; clipId: string; edge: TrimEdge; delta: number; ripple?: boolean }
  /** Divide o clipe em `at` (segundos da linha do tempo): a parte da direita vira o clipe `newId`. */
  | { op: 'splitClip'; clipId: string; at: number; newId?: string }
  /** Move vários clipes de uma vez (`delta` em segundos); nenhum começa antes do zero. */
  /** `alone`: só estes; as camadas de um grupo da lista não andam junto (o plano de corte já diz quanto cada uma anda). */
  | { op: 'shiftClips'; clipIds: string[]; delta: number; alone?: boolean }
  /** Tira o trecho [t0, t1] (segundos relativos ao início do clipe) de um título ou legenda. */
  | { op: 'cutTextTime'; clipId: string; t0: number; t1: number }
  /**
   * Macro: apaga trechos [início, fim] (segundos da linha do tempo) em todas as faixas menos a Música; o que vem depois
   * anda para trás. A música fica inteira e no lugar; com `shortenMusic`, ela acompanha o corte encurtando no fim, sem
   * pular (cortar respirações e pausas da fala). O áudio separado de um vídeo (faixa Áudio) é cortado junto; com
   * `keepVoice` (o corte é só do vídeo: apagar um vídeo escolhido, fechar o buraco dele), ele fica inteiro e no lugar.
   */
  | { op: 'removeRanges'; ranges: TimeRange[]; shortenMusic?: boolean; keepVoice?: boolean }
  /**
   * Macro: emendas em zigue-zague (cortar respirações encavalado). Em cada emenda `at` da faixa Vídeo (linha de baixo),
   * o pedaço de antes continua `tail` segundos por baixo do seguinte, que vai para a outra linha (0 ↔ 1); o som dos dois
   * toca junto ali, o de antes sumindo aos poucos. Nada anda: o vídeo continua do mesmo tamanho.
   */
  | { op: 'overlapSeams'; seams: OverlapSeam[] }
  | { op: 'updateTrack'; trackId: string; set: { hidden?: boolean; locked?: boolean; gainDb?: number; muted?: boolean } }
  /** Som do projeto: fader Geral (dB) e o som cruzado nas emendas (ms). */
  | { op: 'setAudio'; set: { masterDb?: number; musicDb?: number; voiceDb?: number; soundsDb?: number; crossfadeMs?: number; voice?: Partial<VoiceSettings>; duck?: { on?: boolean; depthDb?: number } } }
  | { op: 'renameProject'; name: string }
  /** O título e a thumb do vídeo: os campos em `set` trocam os de agora (null tira). */
  | { op: 'setCover'; set: { [K in keyof Cover]?: Cover[K] | null } }
  /** O roteiro do vídeo curto (tela Roteiro): os campos em `set` trocam os de agora (null tira). Não muda a linha do tempo. */
  | { op: 'setShortPlan'; set: { [K in keyof ShortPlan]?: ShortPlan[K] | null } }
  | { op: 'setCanvas'; width: number; height: number; fps?: number; /** O formato foi escolha da pessoa: o primeiro vídeo importado não o troca. */ chosen?: boolean }
  | { op: 'setTimelineFps'; fps: 30 | 60 }
  /**
   * Troca o formato de um projeto que já tem coisas (ex.: 16:9 → 9:16) e reenquadra o que está nele: o que ocupa o
   * quadro continua ocupando (`fit` "fill" cobre, cortando as sobras; "fit" mostra inteiro), o resto fica do mesmo
   * tamanho e no mesmo lugar. O FPS não muda.
   */
  | { op: 'setFormat'; width: number; height: number; fit?: ReframeFit }
  /** Curto ou longo (botão do formato): não muda nada do que está no vídeo. */
  | { op: 'setVideoKind'; kind: VideoKind }
  /**
   * Macro da tela Cor: a mesma cor em um ou vários vídeos ("all" = todos). `set` = controles (temperatura,
   * contraste, rodas...); `relative` soma ao valor atual; `curves` e `look` (null tira); `reset` volta ao
   * neutro antes. Vira uma setClipColor por vídeo.
   */
  | { op: 'setColor'; clipIds: string[] | 'all'; set?: Record<string, number>; relative?: boolean; curves?: ColorCurvesPatch | null; look?: LookSpec | null; reset?: boolean }
  /** A cor de um vídeo (valores fixos: um controle com pontos de animação passa a valor fixo). */
  | { op: 'setClipColor'; clipId: string; set?: Record<string, number>; curves?: ColorCurvesPatch | null; look?: LookSpec | null; reset?: boolean }
  /** LUT importada de um .cube (só o usuário importa). */
  | { op: 'addLut'; lut: LutItem }
  /**
   * Transição na emenda entre dois vídeos seguidos: `clipId` é o vídeo de antes do corte (ou `at`, o tempo do corte
   * na linha do tempo). `type` null tira a transição. Sem `duration`, fica a que já havia ou a padrão do tipo.
   */
  | { op: 'setTransition'; clipId?: string; at?: number; type: TransitionType | null; duration?: number; direction?: TransitionDirection }
  /**
   * Macro da máscara: põe (ou muda) a máscara de um clipe com a forma, o inverter, um modelo pronto (`template`) e
   * valores fixos (`set`, em % do clipe; um número com pontos de animação passa a valor fixo). `remove` tira.
   */
  | {
      op: 'setMask';
      clipId: string;
      /** Qual máscara (0 = a 1ª; o número de máscaras que o clipe tem = uma nova). Sem: a 1ª. */
      index?: number;
      shape?: MaskShape;
      invert?: boolean;
      /** Da 2ª máscara em diante: soma, tira ou cruza com as de antes. */
      mode?: MaskMode;
      /** Máscara por pontos: os pontos em % da caixa, a partir do meio ({x, y, smooth?} ou [x, y]). */
      points?: (MaskPoint | [number, number] | [number, number, boolean])[];
      template?: string;
      set?: Partial<Record<MaskProp, number>>;
      /**
       * Recorte da pessoa (vídeo ou imagem): esta máscara não recorta o clipe; ela marca a pessoa, e quem está "Atrás
       * da pessoa" (setMatte mode "person") some ali. false volta a ser máscara comum.
       */
      person?: boolean;
      /** Retoque do recorte automático (cutout): soma, tira ou cerca o que a IA achou. Já vale como person. */
      retouch?: MaskMode;
      remove?: boolean;
    }
  /**
   * Macro da forma animada da máscara por pontos (rotoscopia): a forma da máscara `index` no instante `t` (segundos do
   * clipe) vira um ponto de animação (o que já está ali é trocado). Entre dois pontos, cada ponto da forma anda em linha
   * reta com a suavização `ease` (do ponto da esquerda). Os pontos são os mesmos da máscara, na mesma ordem e
   * quantidade; [x, y, true] muda o ponto para curva (em todos os instantes). Sem máscara por pontos ainda, ela é
   * posta com estes pontos.
   */
  | {
      op: 'setMaskShape';
      clipId: string;
      index?: number;
      t: number;
      points: (MaskPoint | [number, number] | [number, number, boolean])[];
      ease?: Easing;
      curve?: Curve;
    }
  /**
   * Ponto novo na máscara por pontos, depois do ponto `after` (no lado que vai dele ao seguinte), em (x, y) da forma
   * no instante `t` (segundos do clipe; sem, 0). Na forma animada, entra em todos os pontos de animação, na mesma
   * fração daquele lado (no de `t`, exatamente em x, y).
   */
  | { op: 'addMaskPoint'; clipId: string; index?: number; after: number; x: number; y: number; t?: number; smooth?: boolean }
  /** Tira o ponto `point` da máscara por pontos (e de todos os pontos de animação da forma). Ficam pelo menos 3. */
  | { op: 'removeMaskPoint'; clipId: string; index?: number; point: number }
  /**
   * Macro do pincel da borda: põe (ou muda, pelo id) um ajuste local da borda na máscara por pontos `index`. `at` é o
   * lugar no contorno (ponto + fração do lado), `push` empurra a borda (px: + cresce a máscara, − encolhe), `soft`
   * suaviza só ali (px), `span`/`blend` a largura (px ao longo do contorno) e `from`/`to`/`fade` o trecho do tempo (s do
   * clipe). Vira updateClip com a máscara.
   */
  | { op: 'setEdgeEdit'; clipId: string; index?: number; edit: Partial<EdgeEdit> & { x?: number; y?: number; time?: number } }
  /** Tira um ajuste local da borda (pelo id) ou todos (`all`). */
  | { op: 'removeEdgeEdit'; clipId: string; index?: number; id?: string; all?: boolean }
  /**
   * Mais pontos na máscara por pontos `index`: cada lado (entre os pontos `from` e `to`, andando para a frente; sem
   * eles, todos) ganha pontos novos em cima da própria borda até nenhum lado passar de `spacing` px, em todos os
   * pontos de animação da forma. A imagem não muda; a borda fica com pontos para seguir o contorno de perto.
   */
  | { op: 'densifyMask'; clipId: string; index?: number; spacing: number; from?: number; to?: number }
  /**
   * Macro do Seguir a borda: a forma da máscara por pontos passa a seguir a borda achada quadro a quadro
   * (`edgeTrackId`, do botão Seguir a borda ou de track_mask_edge). Os pontos de animação da forma no trecho seguido
   * saem e entram os quadros que bastam (erro de até `tolerance` px, padrão 0,35).
   */
  | { op: 'followEdge'; edgeTrackId: string; tolerance?: number }
  /** Macro: põe no projeto o recorte pronto de uma foto (separate_photo ou o botão Separar do fundo): objeto e fundo. */
  | ({ op: 'separateImage' } & SeparateImageOp)
  /** A máscara por pontos `index` anda, cresce e gira com o objeto (solveId do track_point); `time`: o quadro em que ela está certa. */
  /**
   * Muitos pontos de uma vez numa propriedade: [segundos do clipe, valor]. Com `replace` (o comum), os de antes saem.
   * `ease`: a curva de todos (sem: linear, que é o certo para um movimento medido quadro a quadro).
   */
  | { op: 'setKeyframes'; clipId: string; prop: string; keys: [number, number][]; ease?: Easing; replace?: boolean; group?: string; even?: boolean }
  /** Troca o arquivo do clipe por outro da Mídia, do mesmo tipo: fica tudo o que foi feito nele (posição, keyframes, máscara, cor). */
  | { op: 'swapMedia'; clipId: string; mediaId: string; in?: number; /** O clipe passa a durar o arquivo novo inteiro. */ whole?: boolean; /** Com whole: o que vem depois anda a diferença. */ push?: boolean }
  | { op: 'followShape'; clipId: string; index?: number; solveId: string; time?: number; tolerance?: number }
  /**
   * Macro do recorte por outra camada (track matte): `source` vira o molde do clipe (e some da imagem). `mode` alpha
   * (onde a outra tem imagem) ou luma (onde ela é clara); `invert` mostra o contrário; `remove` tira.
   */
  | { op: 'setMatte'; clipId: string; source?: string; mode?: MatteMode; invert?: boolean; remove?: boolean }
  /**
   * Macro do rastreio: faz `target` seguir o objeto rastreado (`trackId`, de track_object ou do botão Rastrear) no
   * vídeo `clipId`: "mask" (a máscara do próprio vídeo) ou o id de um título, imagem ou forma que aparece junto. Vira
   * pontos de animação comuns (x/y ou maskX/maskY, grupo "rastreio"), que a pessoa pode ajustar um a um.
   */
  | {
      op: 'followTrack';
      trackId: string;
      clipId: string;
      target: FollowTarget;
      /** Só camada: o tamanho também acompanha o zoom do vídeo (Grudar na cena). */
      size?: boolean;
      /** Erro aceito no caminho (px do projeto, padrão 1): mais alto, menos pontos de animação. */
      tolerance?: number;
    }
  /**
   * Macro do Prender no 3D do vídeo: a camada `clipId` (título, imagem ou forma) vira parte de um objeto do vídeo, com a
   * perspectiva dele em cada quadro. `solveId` vem de track_scene3d (ou do painel); `marks` diz onde, em px do projeto:
   * 1 ponto (fica como está na tela nesse quadro), 2 pontos (a linha em que ela se apoia) ou 4 cantos (a superfície). O
   * mesmo lugar marcado em dois quadros de ângulos diferentes fica exato. `turn` e `size` (0 a 100): quanto ela vira e
   * muda de tamanho com o objeto. `inside`: só aparece dentro dos 4 cantos. `x`, `y` e `scale`: ajuste a partir do ponto
   * preso. Sem `marks`, muda só os ajustes de uma camada já presa. `remove` solta.
   * Com os 4 cantos prontos de um arquivo (load_corners), só `solveId`: a camada cai exatamente neles. `box` diz qual
   * retângulo dela (esquerda, topo, direita, pé, px do meio dela) os cantos mostram; sem ele, a largura e as letras.
   */
  | {
      op: 'glue3d';
      clipId: string;
      solveId?: string;
      marks?: GlueMark[];
      turn?: number;
      size?: number;
      inside?: { radius?: number; feather?: number } | null;
      /** O maior tamanho que cabe na superfície dos 4 cantos, no meio dela. */
      fill?: true;
      x?: number;
      y?: number;
      scale?: number;
      box?: [number, number, number, number];
      remove?: boolean;
    }
  /** Primitiva do Prender no 3D: o lugar da camada no objeto (null solta). */
  | { op: 'setGlue'; clipId: string; glue: ClipGlue | null }
  /**
   * Prender no vídeo: título, imagem, forma ou grupo anda com um ponto seguido do vídeo (`solveId` de track_point), sem
   * keyframe nenhum. A posição da camada continua dela: mexer em x/y muda o lugar sem mexer no caminho. `at` (px do
   * projeto): o ponto preso, no instante `time` (nele a camada fica onde está); sem ele, o meio do pedaço marcado.
   * `size` e `turn` (0 a 100): quanto cresce e gira junto (padrão 100 e 0). `smooth` (0 a 100, padrão 20): 0 colado, mais
   * é mais macio. `from`/`to` (s; null tira): só anda com o vídeo nesse trecho e fica parada fora dele. `fix`: neste
   * instante, sair do caminho em dx, dy px (null apaga as correções). `clear`: tira os keyframes de posição que a camada
   * tinha. `remove`: solta (fica onde está em `time`); com `keyframes`, o caminho vira poucos keyframes editáveis.
   */
  | {
      op: 'pin';
      clipId: string;
      solveId?: string;
      /** No lugar de solveId: o vídeo cujo quadro a camada acompanha (zoom, posição e giro), sem seguir nada dentro dele. */
      videoId?: string;
      at?: [number, number];
      time?: number;
      size?: number;
      turn?: number;
      smooth?: number;
      from?: number | null;
      to?: number | null;
      fix?: { time: number; dx: number; dy: number } | null;
      clear?: boolean;
      remove?: boolean;
      keyframes?: boolean;
      tolerance?: number;
    }
  | { op: 'setPin'; clipId: string; pin: ClipPin | null }
  /** Macros: o zoom da cena e o zoom que atravessa o corte viram keyframes de Tamanho e Posição (src/core/sceneZoom.ts). */
  | SceneZoomOp
  | MatchLayerOp
  | CutZoomOp
  /** Pincel do recorte automático: "é pessoa" / "é fundo" (src/core/cutoutPaint.ts). */
  | PaintOp
  /** O resultado do paintCutout (só a interface e as macros usam). */
  | { op: 'setPaint'; clipId: string; strokes: PaintStroke[] | null }
  /** Apagar do vídeo: um risco, uma mancha (src/core/erase.ts). */
  | EraseOp
  /** O resultado do erase (só a interface e as macros usam). */
  | { op: 'setErase'; clipId: string; items: EraseItem[] | null }
  /** Batidas de um arquivo da Mídia (s do arquivo): marcam a música na linha do tempo e puxam o ímã. null tira. */
  | { op: 'setBeats'; mediaId: string; beats: number[] | null; /** A força de cada batida (0 a 1), uma para cada tempo. */ force?: number[] }
  /** O começo de cada palavra (s do arquivo), achado pelo som: marca o clipe e acerta os títulos na voz. null tira. */
  | { op: 'setWordStarts'; mediaId: string; words: number[] | null }
  /**
   * Agrupar: as camadas passam a ter um dono invisível (`id`) com posição, tamanho, giro e opacidade próprios, em volta
   * do meio delas. Os keyframes do grupo valem para todas; cada uma guarda os seus. Desagrupar deixa tudo onde está.
   */
  | { op: 'group'; clipIds: string[]; id?: string; name?: string }
  | { op: 'ungroup'; clipId: string }
  /**
   * O que vale só para o grupo. `clipBy`: Recortar pela forma (o id de uma forma de dentro do grupo; null tira): ela
   * continua aparecendo e o resto do grupo só aparece dentro dela. `restore`: num projeto antigo, o que estava guardado
   * no grupo e não aparecia ("on" liga, "drop" apaga). Máscara, molde, sombra, desfoque (shape.blur), mistura, efeito
   * de vídeo e rastro do grupo são os mesmos campos de qualquer camada (updateClip, setMatte...).
   */
  | { op: 'setGroupLook'; clipId: string; clipBy?: string | null; restore?: 'on' | 'drop'; sound?: GroupSound | null; together?: boolean }
  /** Menos keyframes para o mesmo movimento (erro até `tolerance` px, padrão 0,5) e, com `smooth` (0 a 100), mais macio. */
  | { op: 'simplifyKeyframes'; clipId: string; props?: string[]; tolerance?: number; smooth?: number }
  /** Soma `by` ao valor fixo ou a todos os keyframes da propriedade, sem mudar as curvas (o caminho inteiro anda). */
  | { op: 'offsetProperty'; clipId: string; prop: string; by: number }
  /**
   * Macro do congelar quadro: no vídeo `clipId` (sem ele, o de cima na agulha), em `at` (segundos da linha do tempo),
   * entra um pedaço parado de `duration` s (padrão 3) com o quadro daquele instante; o vídeo é dividido ali e o que
   * vem depois anda para a direita em todas as faixas. O pedaço parado mantém a cor, a posição, a máscara e o 3D.
   */
  /** `push: false`: o quadro parado toma o lugar dos próximos `duration` s do vídeo e nada anda na linha do tempo. */
  | { op: 'freezeFrame'; clipId?: string; at: number; duration?: number; push?: boolean }
  /** Primitiva do congelar: cópia parada do vídeo `clipId` (o quadro e os valores do instante `t`, relativo a ele), em `start`. */
  | { op: 'insertFreeze'; clipId: string; t: number; start: number; duration: number; newId: string }
  /** Macro do Ctrl+V: cola clipes copiados (cópias completas) a partir de `at`; com vídeo entre eles, abre espaço (inserir). */
  | { op: 'pasteClips'; clips: unknown[]; at: number; /** As mídias dos clipes copiados: as que faltam neste projeto entram junto. */ media?: MediaItem[] }
  /** Primitiva do colar: um clipe completo (com id novo), conferido como ao abrir um projeto. */
  | { op: 'insertClip'; clip: unknown; after?: string }
  /**
   * Separar o áudio de um vídeo: o som vira um clipe de áudio na faixa Áudio (`newId`), no mesmo lugar e com o mesmo
   * trecho, volume, entrada/saída do som, velocidade e efeito de som; o vídeo fica mudo. Depois, cada um se edita sozinho.
   */
  | { op: 'detachAudio'; clipId: string; newId?: string }
  /** Ctrl+Alt+V: os efeitos (animação, máscara, 3D e, entre vídeos, a cor) de `from` no clipe `clipId`. */
  | { op: 'pasteEffects'; clipId: string; from: unknown }
  /**
   * Macro dos modelos de legenda: o mesmo modelo (`preset`) e/ou estilo (`style`, por cima do modelo) em várias
   * legendas ("all" = todas). Vira uma updateClip por legenda; no modelo Emoji, cada uma ganha o emoji do texto dela.
   */
  | { op: 'styleCaptions'; clipIds: string[] | 'all'; preset?: CaptionPreset; style?: Partial<TextStyle> }
  /**
   * Legenda em títulos (src/core/captionTitles.ts): a legenda sai e entram títulos comuns no lugar dela, com o mesmo
   * estilo e efeitos. `by` word (padrão): um título por palavra, no tempo dela; whole: um título com o texto todo.
   */
  | { op: 'captionToTitles'; clipId: string; by?: CaptionSplit; id?: string }
  /**
   * Macro dos modelos de título (src/core/titles.ts): chamada grande, nome e cargo, contador, etiqueta, inscreva-se e
   * faixa em `at`, como camadas comuns (títulos, forma, máscara e pontos de animação), num passo só de desfazer.
   */
  | ({ op: 'addTemplate' } & AddTemplateSpec)
  /**
   * Macro dos fundos prontos (src/core/backgrounds.ts): uma forma do tamanho do quadro, atrás do vídeo (cor, degradê,
   * grid, pontos, xadrez, listras, aurora, grade retrô...), num passo só.
   */
  | ({ op: 'addBackground' } & AddBackgroundSpec)
  /**
   * Forma ou peça pronta (as mesmas de Adicionar › Formas, src/core/kit.ts): seta, linha que liga duas camadas, cursor, botão,
   * janela, celular, balão, notificação... Vira camadas comuns (uma peça é um grupo com os pedaços dentro).
   */
  | ({ op: 'addPiece' } & AddPieceSpec)
  | ({ op: 'addDrawing' } & AddDrawingSpec)
  /**
   * Personagem ou cenário de recorte de papel (Estilos › Animação Nutshell, src/core/figures.ts): um grupo com uma junta por parte do
   * corpo. moveFigure escreve nele um movimento pronto (falar, pastar, vento...) em pontos de animação comuns; paintFigure troca
   * a cor da roupa, da pele, da lã.
   */
  | ({ op: 'addFigure' } & AddFigureSpec)
  | ({ op: 'addScene' } & AddSceneSpec)
  | ({ op: 'moveFigure' } & MoveFigureSpec)
  | ({ op: 'paintFigure' } & PaintFigureSpec)
  /**
   * Mapa (Adicionar › Mapas, src/core/maps.ts): o contorno de um país, estado ou cidade, com divisas, vizinhos, destaques, cartões
   * com número, rotas, scanner e o zoom do globo. Vira um grupo de camadas comuns. addToMap põe mais coisas num que já existe.
   */
  | ({ op: 'addMap' } & AddMapSpec)
  | ({ op: 'addToMap' } & AddToMapSpec)
  /**
   * Uma conversa de celular pronta (src/core/chat.ts) a partir da lista das mensagens: celular, topo, balões, hora,
   * vistos, pontinhos, digitação com teclado e sons. Vira um grupo de camadas comuns. setChat muda uma que já existe.
   */
  | ({ op: 'addChat' } & AddChatSpec)
  | ({ op: 'setChat' } & SetChatSpec)
  /** Interna: troca uma camada inteira pela mesma, mudada (a conversa se arrumando). */
  | { op: 'writeClip'; clip: Clip }
  /** Clique na agulha: a camada (o cursor) aperta, o botão (`target`) desce junto e um anel abre no lugar. */
  | ({ op: 'click' } & ClickSpec)
  /** Várias camadas juntas (src/core/arrange.ts): alinhar, distribuir, entrar uma depois da outra, acabar juntas. */
  | ({ op: 'arrange' } & ArrangeSpec)
  /** Cortar na batida: cada vídeo de `clipIds` (fileira principal) passa a durar `every` batidas, um atrás do outro; "strong": até a próxima batida forte. */
  | { op: 'beatCut'; clipIds: string[]; every: number | 'strong' }
  /**
   * Efeito de vídeo pronto (os mesmos do botão Efeitos: VHS, anos 80, glitch, hacker, filme antigo, câmera): um bloco
   * na faixa Efeitos que muda tudo o que está embaixo dele no trecho. Vira uma addClip (e a força, se pedida).
   */
  | ({ op: 'addEffect' } & AddEffectSpec)
  /**
   * Efeito de som por fora (os mesmos do botão Efeitos de som: eco, robô, esquilo...): um bloco na faixa Efeitos de som
   * que muda TODO som que toca no trecho (o dos vídeos, o da faixa Áudio e a música). Para um som só, use updateClip
   * com soundFx no clipe. Vira uma addClip de kind "sfx".
   */
  | ({ op: 'addSoundEffect' } & AddSoundEffectSpec)
  /**
   * Câmera atravessando (src/core/cameraPass.ts): a câmera anda para dentro da cena e atravessa as camadas do trecho
   * (o do meio só cresce; o de cima sai por cima, o de baixo por baixo), passando pelo ponto (x, y). As camadas ganham
   * 3D e profundidade pela ordem, sem mudar o primeiro quadro. Vira updateClip/setProperty/addClip/setKeyframe comuns.
   */
  | ({ op: 'cameraPass' } & CameraPassSpec)
  /**
   * Brilho de metal (src/core/shineOps.ts): uma faixa de luz atravessa a área na diagonal, no trecho pedido (at/duration
   * ou duas etiquetas). Com clipId, dentro do clipe (só no que ele desenha, ou só na cor escolhida em key); sem, um
   * bloco na faixa Efeitos. Vira updateClip com videoFx ou addEffect.
   */
  | ({ op: 'addShine' } & AddShineSpec)
  /**
   * Macro dos efeitos de texto (src/core/textFx.ts): põe o efeito no lugar dele (entrada, o tempo todo, saída ou
   * estilo) de um título ou legenda. `effect` null tira o efeito do lugar `slot` (sem slot: tira todos). Vira uma
   * updateClip com textFx.
   */
  | ({ op: 'textEffect'; clipId: string; effect: string | null; slot?: TextFxSlot; duration?: number; amount?: number; colors?: string[]; soft?: number } & Pick<TextFxPick, (typeof CURVE_KEYS)[number] | FxExtra> & { [K in keyof TypingOptions]?: TypingOptions[K] | null })
  /**
   * Etiquetas (src/core/tags.ts): setinhas num quadro, na régua (`at` da linha do tempo) ou presas num clipe (`clipId`
   * e `at` dentro dele). São só da pessoa (USER_ONLY_OPS); apagar um trecho (removeRanges) leva as da régua junto com
   * o vídeo, e as de clipe andam com o clipe.
   */
  | { op: 'addTag'; tag: NewTagSpec }
  | { op: 'updateTag'; tagId: string; set: { name?: string; color?: TagColor; at?: number } }
  | { op: 'removeTag'; tagId: string }
  /** Troca o número (e o nome) de várias etiquetas de uma vez: uma por uma, dois números se repetiriam no meio. */
  | { op: 'numberTags'; tags: { id: string; n: number; name?: string }[] }
  /** Macro: vira pontos de animação editáveis (setKeyframe) ao ser preparada. */
  | {
      op: 'animate';
      clipId: string;
      preset: AnimationPreset;
      start?: number;
      duration?: number;
      ease?: Easing;
      curve?: Curve;
      group?: string;
    };

/** Uma etiqueta nova: sem id, número ou cor, o editor escolhe (o número seguinte e a cor dele). */
export interface NewTagSpec {
  id?: string;
  n?: number;
  name?: string;
  color?: TagColor;
  /** O instante (s): da linha do tempo, ou dentro do clipe quando tem `clipId`. */
  at: number;
  clipId?: string;
}

/** As operações das etiquetas: não mexem em clipe nenhum (o rascunho da IA aberto continua valendo). */
export const TAG_OPS: Op['op'][] = ['addTag', 'updateTag', 'removeTag', 'numberTags'];
export const isTagOnly = (ops: Op[]): boolean => ops.length > 0 && ops.every((o) => TAG_OPS.includes(o.op));

/** Operações que só a interface usa (o Claude não importa arquivos, não trava/esconde faixas nem mexe nas etiquetas). */
export const USER_ONLY_OPS: Op['op'][] = ['addMedia', 'removeMedia', 'relinkMedia', 'updateTrack', 'addLut', 'setGlue', 'setPin', 'setPaint', 'setErase', 'insertFreeze', 'pasteClips', 'insertClip', 'pasteEffects', 'setTimelineFps', 'setCover', ...TAG_OPS];

/**
 * O FPS do projeto é só da pessoa: a IA não o troca (nem num projeto antigo em "Auto"). Devolve a mensagem
 * de recusa quando alguma op da IA mudaria o FPS, ou null.
 */
export function aiFpsChange(ops: unknown[], p: Project): string | null {
  const bad = ops.find((o) => {
    const op = o as { op?: unknown; fps?: unknown } | null;
    return op?.op === 'setCanvas' && op.fps !== undefined && op.fps !== p.settings.fps;
  });
  return bad ? `O FPS do projeto (${p.settings.fps}) é escolha do usuário: a IA não muda. Mande setCanvas só com width e height.` : null;
}

export interface OpError {
  index: number;
  op: string;
  code: 'target_not_found' | 'invalid_param' | 'out_of_range' | 'locked' | 'unknown_op' | 'not_allowed';
  message: string;
}

export class OpValidationError extends Error {
  constructor(public errors: OpError[]) {
    super(errors.map((e) => `#${e.index} ${e.op}: ${e.message}`).join('; '));
  }
}

export { MIN_DURATION } from './time';
const MIN_GROUP_DURATION = 0.01;
const MAX_TEXT = 2000;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const speedOk = (v: unknown): v is number => isNum(v) && v >= SPEED_MIN - 1e-9 && v <= SPEED_MAX + 1e-9;
const SPEED_RANGE_TEXT = `speed vai de ${SPEED_MIN} a ${SPEED_MAX} (0.5 = câmera lenta, 1 = normal, 2 = duas vezes mais rápido).`;
/** Duração do clipe na velocidade `sp` mostrando o mesmo trecho do arquivo. */
const speedDuration = (c: Clip, sp: number): number => round((c.duration * speedOf(c)) / sp);
const CAPTION_PRESET_NAMES: CaptionPreset[] = CAPTION_PRESET_IDS;
const PRESET_LIST = CAPTION_PRESET_IDS.join(', ');
const COLOR_RE = /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|(rgb|rgba|hsl|hsla)\([\d\s.,%+-]+\)|[a-z]{3,24})$/i;
const STYLE_KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'color', 'background', 'align', 'shadow', 'stroke', 'strokeWidth', 'stroke2', 'stroke2Width', 'caps', 'accent', 'wrap', 'letterSpacing', 'wordSpacing', 'lineHeight', 'glow', 'neon', 'box', 'fit'];
const CHANGE_KEYS = ['name', 'start', 'duration', 'in', 'speed', 'text', 'style', 'preset', 'muted', 'fadeIn', 'fadeOut', 'threeD', 'parentId', 'solid', 'shape', 'mask', 'matte', 'emphasis', 'words', 'emoji', 'counter', 'anchor', 'fit', 'front', 'cutoutTune', 'cutout', 'row', 'behind', 'textFx', 'morph', 'effect', 'soundFx', 'tone', 'echo', 'videoFx', 'blend', 'blur', 'sceneLight', 'wave', 'shadow', 'shadow2', 'shadow3', 'repeat', 'motionBlur', 'level', 'fogColor', 'colorKey', 'flipX', 'flipY', 'ownPerspective', 'track'];
const TRACK_HELP = 'track vale só para áudio: "voice" (voz, abaixa a música), "sounds" (som) ou "music" (música).';
/** Campos de updateClip que aceitam null (tirar). */
const NULLABLE_KEYS = ['words', 'parentId', 'solid', 'mask', 'matte', 'counter', 'anchor', 'textFx', 'morph', 'soundFx', 'tone', 'echo', 'videoFx', 'blend', 'blur', 'sceneLight', 'shadow', 'shadow2', 'shadow3', 'repeat', 'motionBlur', 'level', 'fogColor', 'colorKey', 'flipX', 'flipY', 'ownPerspective'];
/** A faixa do clipe novo: a Sons, quando pedida, ou a do tipo dele. */
const specTrack = (p: Project, s: Pick<NewClipSpec, 'kind' | 'track'>) => (s.track ? soundLaneTrack(p, s.track) : trackForKind(p, s.kind));
const CLIP_SPEC_KEYS = ['kind', 'track', 'id', 'name', 'start', 'duration', 'text', 'mediaId', 'in', 'speed', 'style', 'preset', 'shape', 'threeD', 'parentId', 'group', 'solid', 'mask', 'matte', 'emphasis', 'words', 'emoji', 'counter', 'anchor', 'fit', 'front', 'cutoutTune', 'cutout', 'row', 'behind', 'textFx', 'morph', 'effect', 'soundFx', 'blend', 'blur', 'sceneLight', 'wave', 'shadow', 'shadow2', 'shadow3', 'repeat', 'motionBlur', 'level', 'fogColor', 'colorKey', 'flipX', 'flipY', 'ownPerspective', 'freeze'];
const MASK_FIELDS = ['shape', 'invert', 'points', 'person', 'retouch', 'edits', 'more'];
const MASK_ITEM_FIELDS = ['retouch', 'shape', 'invert', 'points', 'mode', 'person', 'edits'];
const MATTE_FIELDS = ['clipId', 'mode', 'invert'];
const SHAPE_KEYS = ['keyboard', 'type', 'width', 'height', 'radius', 'color', 'color2', 'angle', 'radial', 'radialX', 'radialY', 'radialReach', 'color3At', 'stroke', 'strokeWidth', 'hollow', 'blur', 'color3', 'spin', 'pattern', 'lights', 'points', 'smooth', 'bend', 'sCurve', 'd', 'evenodd', 'from', 'to', 'drawStart', 'drawBack', 'tip', 'tail', 'dash', 'gap', 'dashMove', 'linkA', 'linkB', 'glass', 'rim', 'follow'];
const PATTERN_KEYS = ['type', 'color', 'size', 'width', 'moveX', 'moveY', 'fade', 'react'];
const FX_PICK_KEYS = ['effect', 'duration', 'amount', 'colors', 'soft', ...CURVE_KEYS, ...FX_EXTRA_KEYS, ...TYPING_KEYS];
const SOLID_KEYS = ['depth', 'bevel', 'material', 'side', 'sideBack', 'drawn', 'round'];
/** Campos aceitos em cada operação (além de "op"): um campo com nome errado é recusado, não ignorado. */
const OP_KEYS: Record<Op['op'], string[]> = {
  addMedia: ['media'],
  addClip: ['clip'],
  updateClip: ['clipId', 'set', 'ripple', 'slip'],
  removeClip: ['clipId'],
  removeMedia: ['mediaId'],
  relinkMedia: ['mediaId', 'file', 'cut'],
  setProperty: ['clipId', 'prop', 'value'],
  setKeyframe: ['clipId', 'prop', 't', 'v', 'ease', 'curve', 'even', 'group', 'keyframeId', 'pts'],
  removeKeyframe: ['clipId', 'prop', 'keyframeId'],
  clearKeyframes: ['clipId', 'prop', 'group'],
  retimeGroup: ['clipId', 'group', 'start', 'duration'],
  trimClip: ['clipId', 'edge', 'delta', 'ripple'],
  splitClip: ['clipId', 'at', 'newId'],
  shiftClips: ['clipIds', 'delta', 'alone'],
  cutTextTime: ['clipId', 't0', 't1'],
  removeRanges: ['ranges', 'shortenMusic', 'keepVoice'],
  overlapSeams: ['seams'],
  updateTrack: ['trackId', 'set'],
  setAudio: ['set'],
  renameProject: ['name'],
  setCover: ['set'],
  setShortPlan: ['set'],
  setCanvas: ['width', 'height', 'fps', 'chosen'],
  setTimelineFps: ['fps'],
  setFormat: ['width', 'height', 'fit'],
  setVideoKind: ['kind'],
  setColor: ['clipIds', 'set', 'relative', 'curves', 'look', 'reset'],
  setClipColor: ['clipId', 'set', 'curves', 'look', 'reset'],
  addLut: ['lut'],
  setTransition: ['clipId', 'at', 'type', 'duration', 'direction'],
  setMask: ['clipId', 'index', 'shape', 'invert', 'mode', 'points', 'template', 'set', 'person', 'retouch', 'remove'],
  setMaskShape: ['clipId', 'index', 't', 'points', 'ease', 'curve'],
  addMaskPoint: ['clipId', 'index', 'after', 'x', 'y', 't', 'smooth'],
  removeMaskPoint: ['clipId', 'index', 'point'],
  setEdgeEdit: ['clipId', 'index', 'edit'],
  removeEdgeEdit: ['clipId', 'index', 'id', 'all'],
  densifyMask: ['clipId', 'index', 'spacing', 'from', 'to'],
  followEdge: ['edgeTrackId', 'tolerance'],
  separateImage: SEPARATE_IMAGE_KEYS,
  setKeyframes: ['clipId', 'prop', 'keys', 'ease', 'replace', 'group', 'even'],
  swapMedia: ['clipId', 'mediaId', 'in', 'whole', 'push'],
  followShape: ['clipId', 'index', 'solveId', 'time', 'tolerance'],
  setMatte: ['clipId', 'source', 'mode', 'invert', 'remove'],
  followTrack: ['trackId', 'clipId', 'target', 'size', 'tolerance'],
  glue3d: ['clipId', 'solveId', 'marks', 'turn', 'size', 'inside', 'fill', 'x', 'y', 'scale', 'box', 'remove'],
  setGlue: ['clipId', 'glue'],
  pin: ['clipId', 'solveId', 'videoId', 'at', 'time', 'size', 'turn', 'smooth', 'from', 'to', 'fix', 'clear', 'remove', 'keyframes', 'tolerance'],
  setPin: ['clipId', 'pin'],
  sceneZoom: ['clipId', 'from', 'to', 'start', 'end', 'at', 'time', 'center', 'ease', 'curve', 'carry', 'bars', 'remove'],
  matchLayer: MATCH_KEYS,
  cutZoom: ['clipId', 'dir', 'zoom', 'zoomAfter', 'before', 'after', 'at', 'carry', 'remove'],
  paintCutout: ['clipId', 'id', 'mode', 'points', 'time', 'size', 'soft', 'pick', 'from', 'to', 'solveId', 'remove'],
  setPaint: ['clipId', 'strokes'],
  erase: ['clipId', 'id', 'at', 'to', 'area', 'soft', 'off', 'remove'],
  setErase: ['clipId', 'items'],
  setBeats: ['mediaId', 'beats', 'force'],
  setWordStarts: ['mediaId', 'words'],
  group: ['clipIds', 'id', 'name'],
  ungroup: ['clipId'],
  setGroupLook: ['clipId', 'clipBy', 'restore', 'sound', 'together'],
  simplifyKeyframes: ['clipId', 'props', 'tolerance', 'smooth'],
  offsetProperty: ['clipId', 'prop', 'by'],
  freezeFrame: ['clipId', 'at', 'duration', 'push'],
  insertFreeze: ['clipId', 't', 'start', 'duration', 'newId'],
  pasteClips: ['clips', 'at', 'media'],
  insertClip: ['clip', 'after'],
  detachAudio: ['clipId', 'newId'],
  pasteEffects: ['clipId', 'from'],
  styleCaptions: ['clipIds', 'preset', 'style'],
  addTemplate: ['template', 'at', 'id', 'text', 'text2', 'from', 'to', 'decimals', 'accent', 'duration', 'vertical'],
  addBackground: ['background', 'at', 'duration', 'id', 'colors'],
  addPiece: ADD_PIECE_KEYS,
  addDrawing: ADD_DRAWING_KEYS,
  addFigure: ADD_FIGURE_KEYS,
  addScene: ADD_SCENE_KEYS,
  moveFigure: MOVE_FIGURE_KEYS,
  paintFigure: ['clipId', 'colors'],
  addMap: ADD_MAP_KEYS,
  addToMap: ADD_TO_MAP_KEYS,
  addChat: ADD_CHAT_KEYS,
  setChat: SET_CHAT_KEYS,
  writeClip: ['clip'],
  click: CLICK_KEYS,
  arrange: ARRANGE_KEYS,
  beatCut: ['clipIds', 'every'],
  addEffect: ['effect', 'at', 'duration', 'id', 'amount', 'camera', 'seed', 'shine'],
  addShine: ADD_SHINE_KEYS,
  addSoundEffect: ['effect', 'at', 'duration', 'id', 'amount'],
  cameraPass: ['clipId', 'at', 'duration', 'x', 'y', 'id'],
  textEffect: ['clipId', 'effect', 'slot', 'duration', 'amount', 'colors', 'soft', ...CURVE_KEYS, ...FX_EXTRA_KEYS, ...TYPING_KEYS],
  captionToTitles: ['clipId', 'by', 'id'],
  animate: ['clipId', 'preset', 'start', 'duration', 'ease', 'curve', 'group'],
  addTag: ['tag'],
  updateTag: ['tagId', 'set'],
  removeTag: ['tagId'],
  numberTags: ['tags'],
};
const TAG_SPEC_KEYS = ['id', 'n', 'name', 'color', 'at', 'clipId'];
const TAG_SET_KEYS = ['name', 'color', 'at'];
const TAG_COLOR_TEXT = 'color: verde, azul, amarelo, roxo, rosa ou ciano.';

/** O instante de uma etiqueta: 0 ≤ at e, presa num clipe que existe, até o fim dele. */
function checkTagAt(p: Project, clipId: unknown, at: unknown, push: (code: OpError['code'], m: string) => void): void {
  if (clipId !== undefined) {
    const c = isStr(clipId) ? findClip(p, clipId) : undefined;
    if (!c) return push('target_not_found', 'tag.clipId: id de um clipe que existe.');
    if (!isNum(at) || at < 0 || at > c.duration + EPS) push('out_of_range', `at: segundos dentro do clipe, de 0 a ${round(c.duration)}.`);
  } else if (!isNum(at) || at < 0) push('out_of_range', 'at: segundos da linha do tempo, de 0 em diante.');
}

function err(index: number, op: string, code: OpError['code'], message: string): OpError {
  return { index, op, code, message };
}

function trackLocked(p: Project, clip: Clip): boolean {
  return !!findTrack(p, clip.trackId)?.locked;
}

/**
 * Primeira faixa travada que um plano de corte mudaria: os clipes que já existem
 * e que as operações nomeiam. Ids novos (pedaços que o plano ainda vai criar) não
 * contam. Sem nada travado, null.
 */
export function lockedTrackError(p: Project, ops: Op[]): string | null {
  const clips = new Map(p.clips.map((c) => [c.id, c]));
  for (const o of ops) {
    const ids =
      o.op === 'shiftClips'
        ? o.clipIds
        : o.op === 'splitClip' || o.op === 'removeClip' || o.op === 'cutTextTime' || o.op === 'updateClip' || o.op === 'trimClip'
          ? [o.clipId]
          : [];
    for (const id of ids) {
      const c = clips.get(id);
      const track = c && findTrack(p, c.trackId);
      if (track?.locked) return `A faixa "${track.name}" está travada e mudaria junto com o corte. Destrave a faixa para continuar.`;
    }
  }
  return null;
}

/** Intervalo de uma animação pronta, com os mesmos padrões na validação e na expansão. */
export function animateRange(
  c: Clip,
  o: { preset: AnimationPreset; start?: number; duration?: number },
): { start: number; duration: number; end: number; kind: 'in' | 'out' | 'span' } {
  const pr = ANIMATION_PRESETS.find((x) => x.name === o.preset);
  const kind = pr?.kind ?? 'in';
  // "O tempo todo" entre a entrada e a saída: começa onde a entrada termina e acaba onde a saída começa.
  let lo = 0;
  let hi = c.duration;
  if (pr?.between && o.start === undefined && o.duration === undefined) {
    for (const g of keyframeGroups(c)) {
      if (g.group === 'entrada') lo = Math.max(lo, g.end);
      if (g.group === 'saida') hi = Math.min(hi, g.start);
    }
    if (hi - lo < 0.2) (lo = 0), (hi = c.duration);
  }
  const from = o.start ?? lo;
  const room = kind === 'out' && o.start === undefined ? c.duration : hi - from;
  const duration = o.duration ?? (kind === 'span' ? (pr?.dur ? Math.min(pr.dur, room) : room) : Math.min(pr?.dur ?? 0.6, room));
  const start = o.start ?? (kind === 'out' ? c.duration - duration : lo);
  return { start, duration, end: start + duration, kind };
}

function validateStyle(style: unknown, push: (code: OpError['code'], m: string) => void): void {
  if (style === undefined) return;
  if (!isObj(style)) return push('invalid_param', 'style deve ser um objeto.');
  for (const k of Object.keys(style)) if (!STYLE_KEYS.includes(k)) push('invalid_param', `style.${k} não existe (use ${STYLE_KEYS.join(', ')}).`);
  const s = style as Partial<Record<keyof TextStyle, unknown>>;
  if (s.fontFamily !== undefined && (!isStr(s.fontFamily) || !s.fontFamily.trim() || s.fontFamily.length > 200)) push('invalid_param', 'style.fontFamily deve ser um nome de fonte.');
  if (s.fontSize !== undefined && (!isNum(s.fontSize) || s.fontSize < 6 || s.fontSize > FONT_SIZE_MAX)) push('out_of_range', `style.fontSize vai de 6 a ${FONT_SIZE_MAX}.`);
  if (s.fontWeight !== undefined && (!isNum(s.fontWeight) || s.fontWeight < 100 || s.fontWeight > 1000)) push('out_of_range', 'style.fontWeight vai de 100 a 1000.');
  if (s.color !== undefined && (!isStr(s.color) || !COLOR_RE.test(s.color.trim()))) push('invalid_param', 'style.color deve ser uma cor CSS (ex.: #ffffff).');
  if (s.background !== undefined && (!isStr(s.background) || (s.background !== '' && !COLOR_RE.test(s.background.trim()))))
    push('invalid_param', 'style.background deve ser uma cor CSS ou "" (sem caixa).');
  if (s.align !== undefined && !['left', 'center', 'right'].includes(s.align as string)) push('invalid_param', 'style.align: left, center ou right.');
  if (s.shadow !== undefined && typeof s.shadow !== 'boolean') push('invalid_param', 'style.shadow deve ser true ou false.');
  if (s.stroke !== undefined && (!isStr(s.stroke) || (s.stroke !== '' && !COLOR_RE.test(s.stroke.trim())))) push('invalid_param', 'style.stroke (contorno) deve ser uma cor CSS ou "" (sem contorno).');
  if (s.strokeWidth !== undefined && (!isNum(s.strokeWidth) || s.strokeWidth < 0 || s.strokeWidth > STROKE_MAX)) push('out_of_range', `style.strokeWidth (espessura do contorno) vai de 0 a ${STROKE_MAX} px.`);
  if (s.stroke2 !== undefined && (!isStr(s.stroke2) || (s.stroke2 !== '' && !COLOR_RE.test(s.stroke2.trim()))))
    push('invalid_param', 'style.stroke2 (contorno de fora) deve ser uma cor CSS ou "" (sem ele).');
  if (s.stroke2Width !== undefined && (!isNum(s.stroke2Width) || s.stroke2Width < 0 || s.stroke2Width > STROKE_MAX))
    push('out_of_range', `style.stroke2Width (espessura do contorno de fora) vai de 0 a ${STROKE_MAX} px.`);
  if (s.caps !== undefined && typeof s.caps !== 'boolean') push('invalid_param', 'style.caps (caixa alta) deve ser true ou false.');
  if (s.accent !== undefined && (!isStr(s.accent) || (s.accent !== '' && !COLOR_RE.test(s.accent.trim())))) push('invalid_param', 'style.accent (cor de destaque) deve ser uma cor CSS ou "".');
  if (s.wrap !== undefined && typeof s.wrap !== 'boolean') push('invalid_param', 'style.wrap deve ser true ou false (false = uma linha só).');
  if (s.letterSpacing !== undefined && (!isNum(s.letterSpacing) || s.letterSpacing < -50 || s.letterSpacing > 200)) push('out_of_range', 'style.letterSpacing vai de −50 a 200 px.');
  if (s.wordSpacing !== undefined && (!isNum(s.wordSpacing) || s.wordSpacing < -100 || s.wordSpacing > 500)) push('out_of_range', 'style.wordSpacing (espaço a mais entre as palavras) vai de −100 a 500 px.');
  if (s.lineHeight !== undefined && (!isNum(s.lineHeight) || s.lineHeight < 0.6 || s.lineHeight > 3)) push('out_of_range', 'style.lineHeight vai de 0,6 a 3.');
  if (s.glow !== undefined && (!isStr(s.glow) || (s.glow !== '' && !COLOR_RE.test(s.glow.trim())))) push('invalid_param', 'style.glow (brilho) deve ser uma cor CSS ou "".');
  if (s.fit !== undefined) for (const e of fitErrors(s.fit)) push('invalid_param', e);
  if (s.box !== undefined) for (const e of boxErrors(s.box, (v) => COLOR_RE.test(v))) push('invalid_param', e);
  if (s.neon !== undefined && s.neon !== null && s.neon !== '') {
    if (isStr(s.neon)) {
      if (!COLOR_RE.test(s.neon.trim())) push('invalid_param', 'style.neon deve ser uma cor CSS, {"color","power"?,"size"?,"tube"?} ou "" (tira).');
    } else if (!isObj(s.neon)) push('invalid_param', 'style.neon deve ser uma cor CSS, {"color","power"?,"size"?,"tube"?} ou "" (tira).');
    else {
      const n = s.neon as Record<string, unknown>;
      for (const k of Object.keys(n)) if (!(NEON_KEYS as readonly string[]).includes(k)) push('invalid_param', `style.neon.${k} não existe (use ${NEON_KEYS.join(', ')}).`);
      if (n.color !== undefined && (!isStr(n.color) || !COLOR_RE.test(n.color.trim()))) push('invalid_param', 'style.neon.color deve ser uma cor CSS (ex.: #ff2bd6).');
      for (const k of ['power', 'size'] as const) {
        const [lo, hi] = NEON_LIMITS[k];
        if (n[k] !== undefined && (!isNum(n[k]) || (n[k] as number) < lo || (n[k] as number) > hi)) push('out_of_range', `style.neon.${k} vai de ${lo} a ${hi}.`);
      }
      for (const k of ['tube', 'unlit']) if (n[k] !== undefined && typeof n[k] !== 'boolean') push('invalid_param', `style.neon.${k} deve ser true ou false.`);
      if (n.fill !== undefined && !(NEON_FILLS as readonly unknown[]).includes(n.fill)) push('invalid_param', `style.neon.fill (o miolo): ${NEON_FILLS.join(', ')}.`);
    }
  }
}

/** Palavras destacadas e emoji de uma legenda nova ou mudada. */
function validateCaptionExtras(kind: ClipKind, f: { emphasis?: unknown; emoji?: unknown; words?: unknown }, push: (code: OpError['code'], m: string) => void): void {
  if (f.words !== undefined && f.words !== null) {
    if (kind !== 'title') push('invalid_param', 'words (cor e peso de cada palavra) vale só para título.');
    else for (const e of wordErrors(f.words, (v) => COLOR_RE.test(v))) push('invalid_param', e);
  }
  if (f.emphasis === undefined && f.emoji === undefined) return;
  if (kind === 'title' && f.emoji !== undefined) return push('invalid_param', 'emoji vale só para legenda.');
  if (kind !== 'caption' && kind !== 'title') return push('invalid_param', 'emphasis vale para legenda e título; emoji, só para legenda.');
  if (f.emphasis !== undefined && (!Array.isArray(f.emphasis) || f.emphasis.length > 100 || !f.emphasis.every((i) => Number.isInteger(i) && i >= 0 && i < 500)))
    push('invalid_param', 'emphasis: lista com a posição das palavras destacadas (0 = a primeira), ex.: [2].');
  if (f.emoji !== undefined) {
    const why = emojiError(f.emoji);
    if (why) push('invalid_param', why);
  }
}

/** Contador e âncora de um título novo ou mudado (null tira). */
function validateTitleExtras(kind: ClipKind, f: { counter?: unknown; anchor?: unknown }, push: (code: OpError['code'], m: string) => void): void {
  if (f.counter === undefined && f.anchor === undefined) return;
  if (kind === 'shape' && f.counter === undefined) {
    if (f.anchor !== null && !SHAPE_ANCHORS.includes(f.anchor as ShapeAnchor)) push('invalid_param', `anchor da forma: ${SHAPE_ANCHORS.join(', ')} (a Posição é o meio dessa borda, que fica parada) ou null (o meio).`);
    return;
  }
  if (kind !== 'title') return push('invalid_param', 'counter vale só para título, e anchor para título e forma.');
  if (f.counter !== undefined && f.counter !== null) {
    const c = f.counter as Record<string, unknown>;
    if (!isObj(c) || Object.keys(c).some((k) => k !== 'decimals' && k !== 'step')) push('invalid_param', 'counter deve ser {decimals?, step?} (casas depois da vírgula; de quanto em quanto o número anda) ou null.');
    else if (c.decimals !== undefined && (!Number.isInteger(c.decimals) || (c.decimals as number) < 0 || (c.decimals as number) > COUNTER_DECIMALS_MAX))
      push('out_of_range', `counter.decimals vai de 0 a ${COUNTER_DECIMALS_MAX}.`);
    if (isObj(c) && c.step !== undefined && (!isNum(c.step) || c.step < 0 || c.step > COUNTER_STEP_MAX)) push('out_of_range', `counter.step (de quanto em quanto) vai de 0 (sem pular) a ${COUNTER_STEP_MAX}.`);
  }
  if (f.anchor !== undefined && f.anchor !== null && !TEXT_ANCHORS.includes(f.anchor as TextAnchor)) push('invalid_param', 'anchor: left (a Posição X é a borda esquerda do texto), right ou null (o meio).');
}

/** Os campos de um efeito de vídeo (semente e, na câmera, os letreiros), para o modelo `preset`. */
function validateEffectChange(preset: string, v: { seed?: unknown; camera?: unknown; shine?: unknown }, push: (code: OpError['code'], m: string) => void, prev?: EffectSpec): void {
  if (v.seed !== undefined && (!isNum(v.seed) || v.seed < 0)) push('invalid_param', 'seed deve ser um número ≥ 0.');
  if (v.shine !== undefined && v.shine !== null) {
    if (effectPreset(preset)?.type !== 'shine') push('invalid_param', 'shine vale só para os efeitos de brilho (brilho-metal, brilho-vidro, brilho-fino).');
    else {
      // A escolha por cor que já existe continua (no mesmo modelo ou trocando entre os de brilho).
      const hasKey = !!prev?.shine?.key && effectPreset(prev.preset)?.type === 'shine';
      for (const m of shineErrors(v.shine, 'shine', hasKey)) push('invalid_param', m);
    }
  }
  if (v.camera === undefined || v.camera === null) return;
  if (effectPreset(preset)?.type !== 'camera') {
    push('invalid_param', 'camera (data, hora, número) vale só para os efeitos de câmera.');
    return;
  }
  if (!isObj(v.camera)) {
    push('invalid_param', 'camera deve ser um objeto: date (AAAA-MM-DD), time (HH:MM), cam (1 a 99), showDate.');
    return;
  }
  const c = v.camera as Record<string, unknown>;
  const extra = Object.keys(c).filter((k) => !['date', 'time', 'cam', 'showDate'].includes(k));
  if (extra.length) push('invalid_param', `Campo desconhecido em camera: ${extra.join(', ')} (aceitos: date, time, cam, showDate).`);
  if (c.date !== undefined && !isEffectDate(c.date)) push('invalid_param', 'camera.date: uma data AAAA-MM-DD (ex.: 1996-12-14).');
  if (c.time !== undefined && !isEffectTime(c.time)) push('invalid_param', 'camera.time: uma hora HH:MM (ex.: 20:45).');
  if (c.cam !== undefined && (!isNum(c.cam) || c.cam < 1 || c.cam > 99)) push('out_of_range', 'camera.cam: o número da câmera, de 1 a 99.');
  if (c.showDate !== undefined && typeof c.showDate !== 'boolean') push('invalid_param', 'camera.showDate deve ser true ou false.');
}

/** A operação do efeito: um bloco na faixa Efeitos (e a força, se pedida). */
export function effectOps(p: Project, s: AddEffectSpec): Op[] {
  const at = round(s.at ?? 0);
  const id = s.id ?? newId('fx');
  const duration = round(s.duration ?? effectDurationAt(projectDuration(p), at));
  const shine = nextShine(undefined, s.effect, s.shine as Record<string, unknown> | undefined);
  const ops: Op[] = [{ op: 'addClip', clip: { kind: 'effect', id, name: effectName(s.effect), start: at, duration, effect: effectSpecFor(s.effect, id, s.camera, s.seed, shine) } }];
  if (s.amount !== undefined && Math.round(s.amount) !== 100) ops.push({ op: 'setProperty', clipId: id, prop: 'amount', value: Math.round(s.amount) });
  return ops;
}

/** Os campos da operação addSoundEffect (botão Efeitos de som e IA). */
export type AddSoundEffectSpec = {
  /** O modelo (SOUND_FX_IDS: eco, robo, esquilo...). */
  effect: string;
  /** Onde começa (segundos da linha do tempo; sem: 0). */
  at?: number;
  /** Quanto dura (sem: até o fim do projeto, ou 5 s num projeto vazio). */
  duration?: number;
  id?: string;
  /** Força de 0 a 100 (sem: a padrão do modelo). */
  amount?: number;
};

/** A operação do efeito de som por fora: um bloco na faixa Efeitos de som. */
export function soundEffectOps(p: Project, s: AddSoundEffectSpec): Op[] {
  const at = round(s.at ?? 0);
  const id = s.id ?? newId('sfx');
  const duration = round(s.duration ?? effectDurationAt(projectDuration(p), at));
  const amount = s.amount !== undefined ? Math.round(s.amount) : (soundFxPreset(s.effect)?.def ?? 100);
  return [{ op: 'addClip', clip: { kind: 'sfx', id, name: soundFxName(s.effect), start: at, duration, soundFx: { preset: s.effect, amount } } }];
}

/** Erros de um videoFx de updateClip (`cur`: o efeito de agora; `dur`: a duração do clipe depois da mudança). */
function videoFxErrors(raw: unknown, cur: ClipVideoFx | undefined, dur: number, push: (code: OpError['code'], m: string) => void): void {
  if (raw === null) return;
  if (!isObj(raw)) return push('invalid_param', 'videoFx deve ser um objeto {"preset","amount"?,"from"?,"to"?} ou null (tira o efeito).');
  for (const k of Object.keys(raw)) if (!['preset', 'amount', 'from', 'to', 'seed', 'camera', 'shine'].includes(k)) push('invalid_param', `videoFx: campo desconhecido ${k}.`);
  if (raw.preset !== undefined && !isEffectPreset(raw.preset)) return push('invalid_param', `videoFx.preset: ${EFFECT_PRESET_IDS.join(', ')}.`);
  const preset = (raw.preset as string | undefined) ?? cur?.preset;
  if (!preset) return push('invalid_param', 'videoFx.preset é obrigatório num clipe sem efeito.');
  if (raw.amount !== undefined && (!isNum(raw.amount) || raw.amount < 0 || raw.amount > 100)) push('out_of_range', 'videoFx.amount (força) vai de 0 a 100.');
  validateEffectChange(preset, { camera: raw.camera, seed: raw.seed, shine: raw.shine }, push, cur);
  const span = { from: raw.from !== undefined ? raw.from : cur?.from, to: raw.to !== undefined ? raw.to : cur?.to };
  for (const m of spanErrors('videoFx', span, dur)) push('out_of_range', m);
}

/** O efeito de vídeo de dentro do clipe depois de uma mudança (null tira). */
function mergeVideoFx(c: Clip, cur: ClipVideoFx | undefined, patch: VideoFxPatch | null, dur: number): ClipVideoFx | null {
  if (patch === null) return null;
  const preset = patch.preset ?? cur!.preset;
  const same = !!cur && cur.preset === preset;
  // Câmera: os letreiros mudados entram por cima dos de agora (null volta ao padrão).
  const isCam = effectPreset(preset)?.type === 'camera';
  const cam = !isCam ? undefined : patch.camera === null ? undefined : normalizeCamera({ ...(same ? (cur?.camera ?? {}) : {}), ...(patch.camera ?? {}) });
  const spec = effectSpecFor(preset, c.id, cam, patch.seed !== undefined ? Math.abs(Math.round(patch.seed)) % 1_000_000 : same ? cur!.seed : undefined, nextShine(cur, preset, patch.shine));
  const amount = patch.amount ?? (same ? cur!.amount : EFFECT_DEFAULT_AMOUNT);
  const from = patch.from !== undefined ? patch.from : cur?.from;
  const to = patch.to !== undefined ? patch.to : cur?.to;
  return normalizeClipVideoFx({ ...spec, amount, from, to }, dur);
}

function validateShape(p: Project, id: string | undefined, v: unknown, push: (code: OpError['code'], m: string) => void, cur?: ShapeSpec): void {
  if (v === undefined) return;
  if (!isObj(v)) return push('invalid_param', 'shape deve ser um objeto {type?, width?, height?, radius?, color?}.');
  for (const k of Object.keys(v)) if (!SHAPE_KEYS.includes(k)) push('invalid_param', `shape.${k} não existe (use ${SHAPE_KEYS.join(', ')}).`);
  const sh = v as Partial<Record<keyof ShapeSpec, unknown>>;
  if (sh.type !== undefined && !SHAPE_TYPES.includes(sh.type as ShapeSpec['type'])) push('invalid_param', 'shape.type: rect (retângulo), ellipse (círculo/elipse) ou path (linha por points, ou desenho por d).');
  validateLine(p, id, sh, push, cur);
  for (const k of ['width', 'height'] as const)
    if (sh[k] !== undefined && (!isNum(sh[k]) || (sh[k] as number) < 1 || (sh[k] as number) > SHAPE_SIZE_MAX)) push('out_of_range', `shape.${k} vai de 1 a ${SHAPE_SIZE_MAX} px.`);
  if (sh.radius !== undefined && (!isNum(sh.radius) || sh.radius < 0 || sh.radius > SHAPE_SIZE_MAX / 2)) push('out_of_range', 'shape.radius (cantos) vai de 0 a metade do menor lado.');
  if (sh.color !== undefined && (!isStr(sh.color) || !COLOR_RE.test(sh.color.trim()))) push('invalid_param', 'shape.color deve ser uma cor CSS (ex.: #7cc4ff).');
  for (const k of ['color2', 'stroke'] as const)
    if (sh[k] !== undefined && (!isStr(sh[k]) || (sh[k] !== '' && !COLOR_RE.test((sh[k] as string).trim())))) push('invalid_param', `shape.${k} deve ser uma cor CSS ou "" (tira).`);
  if (sh.angle !== undefined && (!isNum(sh.angle) || sh.angle < -360 || sh.angle > 360)) push('out_of_range', 'shape.angle (direção do degradê) vai de −360 a 360 graus.');
  const round = sh.radial ?? cur?.radial;
  for (const k of ['radialX', 'radialY'] as const) {
    if (sh[k] === undefined) continue;
    if (!isNum(sh[k]) || Math.abs(sh[k] as number) > RADIAL_MAX) push('out_of_range', `shape.${k} (centro do degradê redondo, px a partir do meio da forma) vai de −${RADIAL_MAX} a ${RADIAL_MAX}.`);
    else if (!round) push('invalid_param', `shape.${k} vale só no degradê redondo: mande junto "radial": true e "color2".`);
  }
  if (sh.radialReach !== undefined) {
    if (!isNum(sh.radialReach) || sh.radialReach < 0 || sh.radialReach > RADIAL_REACH_MAX) push('out_of_range', `shape.radialReach (até onde o degradê redondo vai, px) vai de 1 a ${RADIAL_REACH_MAX}; 0 = automático (até a borda).`);
    else if (!round) push('invalid_param', 'shape.radialReach vale só no degradê redondo: mande junto "radial": true e "color2".');
  }
  if (sh.color3At !== undefined) {
    if (!isNum(sh.color3At) || sh.color3At < 0 || sh.color3At > 100) push('out_of_range', 'shape.color3At (lugar da cor do meio no degradê) vai de 0 a 100 %.');
    else if (!(sh.color3 ?? cur?.color3)) push('invalid_param', 'shape.color3At vale só com a cor do meio: mande junto "color3".');
  }
  if (sh.strokeWidth !== undefined && (!isNum(sh.strokeWidth) || sh.strokeWidth < 0 || sh.strokeWidth > 200)) push('out_of_range', 'shape.strokeWidth (contorno) vai de 0 a 200 px.');
  if (sh.blur !== undefined && (!isNum(sh.blur) || sh.blur < 0 || sh.blur > 400)) push('out_of_range', 'shape.blur (desfoque) vai de 0 a 400 px.');
  for (const k of ['radial', 'hollow'] as const) if (sh[k] !== undefined && typeof sh[k] !== 'boolean') push('invalid_param', `shape.${k} deve ser true ou false.`);
  if (sh.color3 !== undefined && (!isStr(sh.color3) || (sh.color3 !== '' && !COLOR_RE.test(sh.color3.trim())))) push('invalid_param', 'shape.color3 (a cor do meio do degradê) deve ser uma cor CSS ou "" (tira).');
  if (sh.spin !== undefined && (!isNum(sh.spin) || Math.abs(sh.spin) > SPIN_MAX)) push('out_of_range', `shape.spin (degradê girando, graus por segundo) vai de −${SPIN_MAX} a ${SPIN_MAX}.`);
  validatePattern(sh.pattern, push, !!cur?.pattern);
  validateReact(p, id, sh.pattern, push, cur);
  for (const m of followErrors(sh.follow)) push(m.includes(' vai de ') ? 'out_of_range' : 'invalid_param', m);
  for (const m of rimErrors(sh.rim, (v) => COLOR_RE.test(v))) push(m.includes(' vai de ') ? 'out_of_range' : 'invalid_param', m);
  if (sh.rim && (sh.points ?? (sh.type === undefined || sh.type === 'path' ? cur?.points : undefined))) push('invalid_param', 'shape.rim (sombra na beirada) vale em retângulo, círculo e desenho fechado, não numa linha.');
  for (const m of glassErrors(sh.glass)) push(m.includes(' vai de ') ? 'out_of_range' : 'invalid_param', m);
  if (sh.glass && (sh.points ?? (sh.type === undefined || sh.type === 'path' ? cur?.points : undefined))) push('invalid_param', 'shape.glass (vidro) vale em retângulo, círculo e desenho fechado, não numa linha.');
  if (sh.keyboard !== undefined && sh.keyboard !== null) {
    if (!isObj(sh.keyboard)) push('invalid_param', `shape.keyboard deve ser um objeto {${KEYBOARD_KEYS.map((k) => `${k}?`).join(', ')}} ou null (tira).`);
    else for (const m of keyboardErrors(p, sh.keyboard)) push('invalid_param', m);
    if ((sh.type ?? cur?.type ?? 'rect') !== 'rect') push('invalid_param', 'shape.keyboard (teclado de celular) vale num retângulo.');
  }
  if (sh.lights !== undefined && sh.lights !== null) {
    const l = sh.lights as Record<string, unknown>;
    if (!isObj(l) || Object.keys(l).some((k) => k !== 'colors' && k !== 'speed')) push('invalid_param', 'shape.lights deve ser {colors:[cores], speed?} ou null (tira).');
    else {
      if (l.colors !== undefined || !cur?.lights) {
        if (!Array.isArray(l.colors) || !l.colors.length || l.colors.length > LIGHTS_MAX || !l.colors.every((c) => isStr(c) && COLOR_RE.test(c.trim())))
          push('invalid_param', `shape.lights.colors: de 1 a ${LIGHTS_MAX} cores CSS (as luzes que passeiam no fundo).`);
      }
      if (l.speed !== undefined && (!isNum(l.speed) || l.speed < 0 || l.speed > 5)) push('out_of_range', 'shape.lights.speed vai de 0 (paradas) a 5 (1 = normal).');
    }
  }
}

/** Linha por pontos, desenho do SVG, o pedaço do contorno que aparece, pontas, tracejado e ligação com camadas. */
function validateLine(p: Project, id: string | undefined, sh: Partial<Record<keyof ShapeSpec, unknown>>, push: (code: OpError['code'], m: string) => void, cur?: ShapeSpec): void {
  const pts = sh.points as unknown[];
  if (sh.points !== undefined && (!Array.isArray(pts) || pts.length < 2 || pts.length > LINE_POINTS_MAX || !pts.every((q) => Array.isArray(q) && q.length === 2 && q.every((n) => isNum(n) && Math.abs(n) <= SHAPE_SIZE_MAX))))
    push('invalid_param', `shape.points: de 2 a ${LINE_POINTS_MAX} pontos [x, y], em px a partir do meio da camada.`);
  if (sh.d !== undefined && (!isStr(sh.d) || !flattenPath(sh.d, 1e9).length)) push('invalid_param', 'shape.d deve ser um traçado do SVG, o que vai no atributo d de um <path> (ex.: "M0 0 L100 0 L50 80 Z").');
  if (sh.points !== undefined && sh.d !== undefined) push('invalid_param', 'shape: use points (linha) ou d (desenho do SVG), não os dois.');
  const links = [sh.linkA, sh.linkB].some((l) => l !== undefined && l !== null);
  const n = Array.isArray(pts) ? pts.length : sh.d !== undefined ? 0 : (cur?.points?.length ?? (links && cur?.type !== 'path' ? 2 : 0));
  if (sh.type === 'path' && !n && sh.d === undefined && !cur?.d && !links) push('invalid_param', 'shape.type path precisa de points (linha) ou d (desenho do SVG).');
  if (sh.drawBack !== undefined && typeof sh.drawBack !== 'boolean') push('invalid_param', 'shape.drawBack (o contorno se desenha ao contrário) deve ser true ou false.');
  for (const [k, max] of [['from', 100], ['to', 100], ['drawStart', 100], ['dash', 2000], ['gap', 2000]] as const)
    if (sh[k] !== undefined && (!isNum(sh[k]) || (sh[k] as number) < 0 || (sh[k] as number) > max)) push('out_of_range', `shape.${k} vai de 0 a ${max}${max === 100 ? ' (% do contorno)' : ' px'}.`);
  if (sh.dashMove !== undefined && (!isNum(sh.dashMove) || Math.abs(sh.dashMove) > 5000)) push('out_of_range', 'shape.dashMove (o tracejado andando) vai de −5000 a 5000 px por segundo.');
  if (sh.bend !== undefined && (!isNum(sh.bend) || Math.abs(sh.bend) > 200)) push('out_of_range', 'shape.bend (curva da linha) vai de −200 a 200 (% do tamanho dela).');
  if (sh.bend && n !== 2) push('invalid_param', 'shape.bend vale na linha de 2 pontos; com mais pontos, use smooth: true.');
  if (sh.sCurve && n !== 2) push('invalid_param', 'shape.sCurve (curva em S) vale na linha de 2 pontos; com mais pontos, use smooth: true.');
  for (const k of ['smooth', 'sCurve', 'evenodd'] as const) if (sh[k] !== undefined && typeof sh[k] !== 'boolean') push('invalid_param', `shape.${k} deve ser true ou false.`);
  for (const k of ['tip', 'tail'] as const) if (sh[k] !== undefined && sh[k] !== null && !LINE_TIPS.includes(sh[k] as LineTip)) push('invalid_param', `shape.${k}: ${LINE_TIPS.join(', ')} ou null (sem ponta).`);
  for (const k of ['linkA', 'linkB'] as const) {
    const l = sh[k] as Record<string, unknown> | null | undefined;
    if (l === undefined || l === null) continue;
    if (!isObj(l) || !isStr(l.clipId)) {
      push('invalid_param', `shape.${k} deve ser {clipId, side?} ou null (solta).`);
      continue;
    }
    const to = findClip(p, l.clipId);
    if (!to) push('target_not_found', `shape.${k}: a camada "${l.clipId}" não foi encontrada.`);
    else if (!isLayer3DKind(to.kind)) push('invalid_param', `shape.${k}: a linha se prende em vídeo, título, imagem, forma ou grupo.`);
    else if (to.id === id || isLinked(to)) push('invalid_param', `shape.${k}: uma linha não se prende nela mesma nem em outra linha presa.`);
    if (l.side !== undefined && !LINK_SIDES.includes(l.side as LinkSide)) push('invalid_param', `shape.${k}.side: ${LINK_SIDES.join(', ')}.`);
    if (n !== 2) push('invalid_param', `shape.${k} vale na linha de 2 pontos.`);
  }
}

/**
 * Os pontos que reagem a uma onda (shape.pattern.react; null tira): só no quadriculado de pontos, e `to` é uma Onda em
 * círculo ou uma forma redonda (o círculo é o tamanho e a posição dela em cada instante).
 */
function validateReact(p: Project, id: string | undefined, pattern: unknown, push: (code: OpError['code'], m: string) => void, cur?: ShapeSpec): void {
  if (!isObj(pattern) || pattern.react === undefined || pattern.react === null) return;
  const v = pattern.react;
  const keys = ['to', ...Object.keys(REACT_LIMITS)];
  if (!isObj(v)) return push('invalid_param', 'shape.pattern.react deve ser {"to":<id da onda ou de uma forma redonda>, "band"?, "force"?, "grow"?, "glow"?} ou null (tira).');
  for (const k of Object.keys(v)) if (!keys.includes(k)) push('invalid_param', `shape.pattern.react.${k} não existe (use ${keys.join(', ')}).`);
  if ((pattern.type ?? cur?.pattern?.type) !== 'dots') push('invalid_param', 'shape.pattern.react (pontos que se afastam da onda) vale só no quadriculado de pontos: "type":"dots".');
  const self = id ? findClip(p, id) : undefined;
  if (self && is3D(self)) push('invalid_param', 'shape.pattern.react não vale numa forma 3D: os pontos que reagem ficam num fundo plano.');
  const to = v.to ?? cur?.pattern?.react?.to;
  if (!isStr(to) || !to) push('invalid_param', 'shape.pattern.react.to é o id da Onda em círculo (ou de uma forma redonda) que passa pelos pontos.');
  else {
    const src = findClip(p, to);
    if (!src) push('target_not_found', `shape.pattern.react.to: a camada "${to}" não existe.`);
    else if (to === id || src.kind !== 'shape' || !!src.group || is3D(src as Clip) || (!src.wave && src.shape.type !== 'ellipse')) push('invalid_param', 'shape.pattern.react.to tem de ser uma Onda em círculo ou uma forma redonda (ellipse) plana.');
  }
  const names = { band: 'largura da faixa, px', force: 'força, px', grow: 'aumento do ponto', glow: 'brilho a mais' } as const;
  for (const k of Object.keys(REACT_LIMITS) as (keyof typeof REACT_LIMITS)[]) {
    const n = v[k];
    if (n !== undefined && (!isNum(n) || n < REACT_LIMITS[k][0] || n > REACT_LIMITS[k][1])) push('out_of_range', `shape.pattern.react.${k} (${names[k]}) vai de ${REACT_LIMITS[k][0]} a ${REACT_LIMITS[k][1]}.`);
  }
}

/** O quadriculado de uma forma nova ou mudada (null tira). `has`: a forma já tem um (a mudança pode vir sem tipo e cor). */
function validatePattern(v: unknown, push: (code: OpError['code'], m: string) => void, has: boolean): void {
  if (v === undefined || v === null) return;
  if (!isObj(v)) return push('invalid_param', 'shape.pattern deve ser um objeto {type, color, size?, width?, moveX?, moveY?, fade?, react?} ou null (tira).');
  for (const k of Object.keys(v)) if (!PATTERN_KEYS.includes(k)) push('invalid_param', `shape.pattern.${k} não existe (use ${PATTERN_KEYS.join(', ')}).`);
  const pt = v as Partial<Record<keyof ShapePattern, unknown>>;
  if (pt.type === undefined ? !has : !PATTERN_TYPES.includes(pt.type as ShapePattern['type'])) push('invalid_param', `shape.pattern.type: ${PATTERN_TYPES.join(', ')}.`);
  if (pt.color === undefined ? !has : !isStr(pt.color) || !COLOR_RE.test(pt.color.trim())) push('invalid_param', 'shape.pattern.color deve ser uma cor CSS (ex.: "#ffffff40" para linhas brancas transparentes).');
  if (pt.size !== undefined && (!isNum(pt.size) || pt.size < PATTERN_SIZE_MIN || pt.size > PATTERN_SIZE_MAX)) push('out_of_range', `shape.pattern.size (tamanho da casa) vai de ${PATTERN_SIZE_MIN} a ${PATTERN_SIZE_MAX} px.`);
  if (pt.width !== undefined && (!isNum(pt.width) || pt.width < 0.5 || pt.width > 400)) push('out_of_range', 'shape.pattern.width (espessura da linha, tamanho do ponto) vai de 0,5 a 400 px.');
  for (const k of ['moveX', 'moveY'] as const)
    if (pt[k] !== undefined && (!isNum(pt[k]) || Math.abs(pt[k] as number) > PATTERN_MOVE_MAX)) push('out_of_range', `shape.pattern.${k} (movimento, px por segundo) vai de −${PATTERN_MOVE_MAX} a ${PATTERN_MOVE_MAX}.`);
  if (pt.fade !== undefined && (!isNum(pt.fade) || pt.fade < 0 || pt.fade > 1)) push('out_of_range', 'shape.pattern.fade (sumir nas bordas) vai de 0 a 1.');
}

/** Modo de mistura: só nas camadas (vídeo, título, imagem, forma). */
function validateBlend(kind: ClipKind, v: unknown, push: (code: OpError['code'], m: string) => void): void {
  if (v === undefined || v === null) return;
  if (!isBlendMode(v)) return push('invalid_param', `blend: ${BLEND_MODES.map((b) => `${b.id} (${b.label})`).join(', ')}.`);
  if (!isLayer3DKind(kind)) push('invalid_param', 'blend (modo de mistura) vale para vídeo, título, imagem e forma.');
}

/** Desfoque da camada e luz da cena. */
function validateSoft(kind: ClipKind, ch: { blur?: unknown; sceneLight?: unknown; shadow?: unknown; shadow2?: unknown; shadow3?: unknown; repeat?: unknown; motionBlur?: unknown; level?: unknown; flipX?: unknown; flipY?: unknown }, push: (code: OpError['code'], m: string) => void): void {
  for (const e of extrasErrors(kind, ch)) push('invalid_param', e);
  if (ch.blur !== undefined && ch.blur !== null) {
    if (!canHaveLayerBlur(kind)) push('invalid_param', 'blur (desfoque da camada) vale para vídeo, título e imagem; na forma, use shape.blur.');
    else if (!isNum(ch.blur) || ch.blur < 0 || ch.blur > LAYER_BLUR_MAX) push('out_of_range', `blur (desfoque) vai de 0 a ${LAYER_BLUR_MAX} px.`);
  }
  if (ch.sceneLight !== undefined && ch.sceneLight !== null) {
    if (!canHaveSceneLight(kind)) push('invalid_param', 'sceneLight (luz da cena) vale para título, imagem e forma.');
    else for (const e of sceneLightErrors(ch.sceneLight)) push('invalid_param', e);
  }
}

/** As letras andam de um título ao outro no plano da tela: com um deles no 3D, o caminho não bate. */
const MORPH_FLAT = 'morph (uma frase virando a outra) ainda não vale com título no 3D: desligue o 3D dos dois títulos (threeD: false).';

/**
 * Uma frase virando a outra: os dois são títulos diferentes, e a corrente não dá a volta (A vira B, B vira A).
 * `whole`: passagem nova (traz o título de origem). `fxIn`: o título fica com efeito de Entrada.
 */
function validateMorph(p: Project, kind: ClipKind, self: string, raw: unknown, whole: boolean, fxIn: boolean, deep: boolean, push: (code: OpError['code'], m: string) => void): void {
  if (kind !== 'title') return push('invalid_param', 'morph (uma frase virando a outra) vale só entre dois títulos.');
  if (deep) push('invalid_param', MORPH_FLAT);
  const errs = morphErrors(raw, whole);
  for (const m of errs) push('invalid_param', m);
  if (errs.length || !isObj(raw)) return;
  if (fxIn) push('invalid_param', 'morph é a entrada do título (a frase de antes vira ele): não vale junto com um efeito de Entrada. Tire com {"textFx":{"in":null}}.');
  if (!isStr(raw.from)) return;
  const src = findClip(p, raw.from);
  if (!src) return push('target_not_found', `morph.from: o título "${raw.from}" não existe.`);
  if (src.kind !== 'title') return push('invalid_param', `morph.from: "${raw.from}" tem de ser um título.`);
  if (src.id === self) return push('invalid_param', 'morph.from: escolha outro título (a frase de antes).');
  if (is3D(src)) return push('invalid_param', MORPH_FLAT);
  const seen = new Set([self]);
  for (let x: Clip | undefined = src; x && x.kind === 'title' && x.morph; x = findClip(p, x.morph.from)) {
    if (seen.has(x.morph.from)) return push('invalid_param', 'morph.from: essa frase já vem desta (a corrente daria a volta).');
    seen.add(x.id);
  }
}

function dropBrokenWaves(p: Project): void {
  // O teclado cujo texto saiu do projeto fica parado.
  for (const c of p.clips) if (isKeyboard(c) && c.shape.keyboard!.from && !findClip(p, c.shape.keyboard!.from)) c.shape = { ...c.shape, keyboard: (({ from: _f, ...rest }) => rest)(c.shape.keyboard!) };
  const reacts = (c: Clip): c is ShapeClip => c.kind === 'shape' && !!c.shape.pattern?.react;
  if (!p.clips.some((c) => isWave(c) || reacts(c))) return;
  const ids = new Set(p.clips.map((c) => c.id));
  // Os pontos que reagiam a uma onda (ou forma) que saiu do projeto voltam a ficar parados.
  for (const c of p.clips) if (reacts(c) && !ids.has(c.shape.pattern!.react!.to)) c.shape = { ...c.shape, pattern: (({ react: _r, ...rest }) => rest)(c.shape.pattern!) };
  p.clips = p.clips.filter((c) => !isWave(c) || (ids.has(c.wave.out) && ids.has(c.wave.in)));
  for (const c of p.clips) if (isWave(c) && c.wave.follow && !ids.has(c.wave.follow)) delete c.wave.follow;
}

/**
 * Onda em círculo: as duas cenas existem, são camadas de imagem (ou grupos) diferentes e nenhuma é uma onda. `ok`: a
 * camada pode ser uma onda (uma forma comum, plana). `whole`: onda nova (traz as duas cenas).
 */
function validateWave(p: Project, ok: boolean, raw: unknown, whole: boolean, self: string, duration: unknown, push: (code: OpError['code'], m: string) => void): void {
  if (!ok) return push('invalid_param', whole ? 'wave (Onda em círculo) vale numa forma comum: kind "shape", sem group, threeD nem behind.' : 'Esta camada não é uma Onda em círculo: crie uma com addClip kind "shape" e "wave":{"out","in"}.');
  const errs = waveErrors(raw, whole);
  for (const m of errs) push('invalid_param', m);
  if (errs.length || !isObj(raw)) return;
  for (const k of ['out', 'in', 'follow'] as const) {
    const id = raw[k];
    if (!isStr(id)) continue;
    const c = findClip(p, id);
    const what = k === 'follow' ? 'wave.follow' : `wave.${k}`;
    if (!c) push('target_not_found', `${what}: a camada "${id}" não existe.`);
    else if (!isMaskKind(c.kind)) push('invalid_param', `${what}: "${id}" tem de ser vídeo, título, imagem, forma ou grupo.`);
    else if (isWave(c) || id === self) push('invalid_param', `${what}: uma Onda em círculo não entra em outra onda.`);
    else if (k === 'follow' && isGroup(c)) push('invalid_param', 'wave.follow: escolha uma camada (não um grupo).');
  }
  const now = !whole && self ? (findClip(p, self) as ShapeClip | undefined)?.wave : undefined;
  const [a, b] = [isStr(raw.out) ? raw.out : now?.out, isStr(raw.in) ? raw.in : now?.in];
  if (a && a === b) push('invalid_param', 'wave.out e wave.in têm de ser duas cenas diferentes.');
  if (whole && duration !== undefined && isNum(duration) && (duration < WAVE_DURATION_LIMITS[0] || duration > WAVE_DURATION_LIMITS[1])) push('out_of_range', `A Onda em círculo dura de ${WAVE_DURATION_LIMITS[0]} a ${WAVE_DURATION_LIMITS[1]} s (padrão ${WAVE_DURATION}).`);
}

/**
 * Um grupo não tem desenho próprio: o que só mudaria a forma dele (e não apareceria) é recusado. O que vale para o
 * grupo inteiro (máscara, molde, sombra, desfoque, mistura, efeito, rastro, cópias, nível) passa.
 */
function validateGroupChange(ch: ClipChanges, push: (code: OpError['code'], m: string) => void): void {
  const no = 'Um grupo não tem desenho próprio: mude isso nas camadas de dentro. No grupo valem posição, tamanho, giro, opacidade, máscara, molde (matte), sombra, desfoque (shape.blur), mistura, efeito de vídeo, rastro, cópias e nível.';
  if (isObj(ch.shape)) {
    const keys = Object.keys(ch.shape).filter((k) => k !== 'blur');
    if (keys.length) push('invalid_param', `shape.${keys[0]} não vale num grupo. ${no}`);
  }
  for (const k of ['solid', 'behind', 'anchor'] as const) if (ch[k] !== undefined && ch[k] !== null && ch[k] !== false) push('invalid_param', `${k} não vale num grupo. ${no}`);
  if (isObj(ch.mask) && (ch.mask as { person?: unknown }).person) push('invalid_param', 'A máscara de pessoa vale só no vídeo e na imagem, não num grupo.');
}

/** Selecionar por cor: só vídeo e imagem (`hasKey`: o clipe já tem uma, a mudança pode vir só com a tolerância). */
function validateColorKey(kind: ClipKind, v: unknown, push: (code: OpError['code'], m: string) => void, hasKey = false): void {
  if (v === undefined || v === null) return;
  if (!canHaveColorKey(kind)) return push('invalid_param', 'colorKey (Selecionar por cor) vale para vídeo e imagem.');
  if (!isObj(v)) return push('invalid_param', 'colorKey deve ser um objeto: {"colors":["#rrggbb",...],"tolerance"?,"invert"?} ou null (tira).');
  const { invert, ...rest } = v;
  if (invert !== undefined && invert !== null && typeof invert !== 'boolean') push('invalid_param', 'colorKey.invert deve ser true ou false.');
  for (const m of colorKeyErrors(rest, 'colorKey', hasKey)) push('invalid_param', m);
}

/** A cor da neblina: só na câmera (a força e o Z dela são propriedades: fog, fogFrom, fogTo). */
function validateFogColor(kind: ClipKind, v: unknown, push: (code: OpError['code'], m: string) => void): void {
  if (v === undefined || v === null) return;
  if (kind !== 'camera') push('invalid_param', 'fogColor (cor da neblina) vale só para a câmera.');
  else if (!isStr(v) || !/^#[0-9a-f]{6}$/i.test(v)) push('invalid_param', 'fogColor deve ser uma cor #rrggbb.');
}

/** Fundo (atrás do vídeo): só imagem e forma. */
function validateBehind(kind: ClipKind, v: unknown, push: (code: OpError['code'], m: string) => void): void {
  if (v === undefined) return;
  if (typeof v !== 'boolean') return push('invalid_param', 'behind deve ser true ou false.');
  if (!canBeBehind(kind)) push('invalid_param', 'behind (fundo atrás do vídeo) vale só para imagem e forma.');
}

/** Uma escolha de efeito de texto num lugar (`partial`: numa mudança, o efeito pode vir sem nome se o lugar já tem um). */
function validateFxPick(slot: TextFxSlot, v: unknown, push: (code: OpError['code'], m: string) => void, has: boolean): void {
  if (!isObj(v)) return push('invalid_param', `textFx.${slot} deve ser {effect, duration?, amount?, colors?} ou null (tira).`);
  for (const k of Object.keys(v)) if (!FX_PICK_KEYS.includes(k)) push('invalid_param', `textFx.${slot}.${k} não existe (use ${FX_PICK_KEYS.join(', ')}).`);
  const f = v as Partial<Record<keyof TextFxPick, unknown>>;
  if (f.effect === undefined) {
    if (!has) push('invalid_param', `textFx.${slot}.effect: o nome do efeito (${textEffectList(slot)}).`);
  } else if (!isStr(f.effect) || textEffect(f.effect)?.slot !== slot) {
    const other = isStr(f.effect) ? slotOf(f.effect) : undefined;
    push('invalid_param', other ? `O efeito "${String(f.effect)}" é de ${other}, não de ${slot}.` : `textFx.${slot}.effect: ${textEffectList(slot)}.`);
  }
  validateFxNumbers(slot, f, push, `textFx.${slot}.`);
  if (f.soft !== undefined && isStr(f.effect) && f.effect !== 'gradient') push('invalid_param', `textFx.${slot}.soft (suavizar cores) vale só no Degradê (gradient).`);
  validateCurve(isStr(f.effect) ? f.effect : undefined, f as Record<string, unknown>, push, `textFx.${slot}.`);
}

/** As opções dos efeitos com o tempo de cada letra à mostra (LETTER_TIMED): só neles, cada uma no limite dela. `effect` sem: a mudança mantém o efeito. */
function validateCurve(effect: string | undefined, f: Record<string, unknown>, push: (code: OpError['code'], m: string) => void, prefix = ''): void {
  for (const k of FX_EXTRA_KEYS) {
    const v = f[k];
    if (v === undefined) continue;
    const x = FX_EXTRAS[k];
    if (effect !== undefined && !hasExtra(effect, k)) push('invalid_param', `${prefix}${k} vale só em ${x.in.join(', ')}.`);
    else if (!('min' in x)) typeof v !== 'boolean' && push('invalid_param', `${prefix}${k} deve ser true ou false.`);
    else if (!isNum(v) || v < x.min || v > x.max) push('out_of_range', `${prefix}${k} vai de ${x.min} a ${x.max}.`);
  }
  const typing = TYPING_KEYS.filter((k) => f[k] !== undefined);
  if (typing.length && effect !== undefined && effect !== 'typewriter') push('invalid_param', `${prefix}${typing.join(', ')} vale(m) só no Digitando (typewriter).`);
  else if (typing.length) for (const m of typingErrors(f, prefix)) push('invalid_param', m);
  const used = CURVE_KEYS.filter((k) => f[k] !== undefined);
  if (!used.length) return;
  if (effect !== undefined && !LETTER_TIMED[effect as TextFxPick['effect']]) return push('invalid_param', `${prefix}${used.join(', ')} vale(m) só em ${Object.keys(LETTER_TIMED).join(', ')}.`);
  const px = (k: 'rise' | 'side', lo: number) => {
    const v = f[k];
    if (v !== undefined && (!isNum(v) || v < lo || v > CURVE.RISE_MAX)) push('out_of_range', `${prefix}${k} vai de ${lo} a ${CURVE.RISE_MAX} px.`);
  };
  px('rise', 0);
  px('side', -CURVE.RISE_MAX);
  if (f.by !== undefined && f.by !== 'letter' && f.by !== 'word') push('invalid_param', `${prefix}by: letter ou word.`);
  if (f.dir !== undefined && f.dir !== 'up' && f.dir !== 'down') push('invalid_param', `${prefix}dir (para onde as letras andam): up ou down.`);
  if (f.ease !== undefined && !EASINGS.includes(f.ease as Easing)) push('invalid_param', `${prefix}ease: ${EASINGS.join(', ')}.`);
  if (f.curve !== undefined && !isCurve(f.curve)) push('invalid_param', `${prefix}curve: [x1, y1, x2, y2], com x de 0 a 1.`);
  if (f.ease === 'custom' && f.curve === undefined) push('invalid_param', `${prefix}ease "custom" pede curve.`);
  for (const k of ['overshoot', 'fade', 'cut'] as const) if (f[k] !== undefined && typeof f[k] !== 'boolean') push('invalid_param', `${prefix}${k} deve ser true ou false.`);
  if (f.fadeTime !== undefined && (!isNum(f.fadeTime) || f.fadeTime < 5 || f.fadeTime > 100)) push('out_of_range', `${prefix}fadeTime (quanto do tempo de cada letra o surgimento leva) vai de 5 a 100 %.`);
  if (f.fadeEase !== undefined && (f.fadeEase === 'custom' || !EASINGS.includes(f.fadeEase as Easing))) push('invalid_param', `${prefix}fadeEase (curva do surgimento): ${EASINGS.filter((e) => e !== 'custom').join(', ')}.`);
  if (f.gap !== undefined && (!isNum(f.gap) || f.gap < 0 || f.gap > CURVE.GAP_MAX)) push('out_of_range', `${prefix}gap (segundos entre uma letra e a próxima) vai de 0 a ${CURVE.GAP_MAX}.`);
  if (f.each !== undefined && (!isNum(f.each) || f.each < CURVE.EACH_MIN || f.each > CURVE.EACH_MAX)) push('out_of_range', `${prefix}each (segundos de cada letra) vai de ${CURVE.EACH_MIN} a ${CURVE.EACH_MAX}.`);
  if (f.order !== undefined && !LETTER_ORDERS.includes(f.order as LetterOrder)) push('invalid_param', `${prefix}order: ${LETTER_ORDERS.join(', ')}.`);
}

/** Duração, intensidade e cores de um efeito de texto (`prefix` para a mensagem). */
function validateFxNumbers(slot: TextFxSlot | undefined, f: { duration?: unknown; amount?: unknown; colors?: unknown; soft?: unknown }, push: (code: OpError['code'], m: string) => void, prefix = ''): void {
  if (f.duration !== undefined) {
    if (slot && slot !== 'in' && slot !== 'out') push('invalid_param', `${prefix}duration vale só para entrada e saída.`);
    else if (!isNum(f.duration) || f.duration < FX_DURATION_MIN || f.duration > FX_DURATION_MAX) push('out_of_range', `${prefix}duration vai de ${FX_DURATION_MIN} a ${FX_DURATION_MAX} s.`);
  }
  if (f.amount !== undefined && (!isNum(f.amount) || f.amount < FX_AMOUNT_MIN || f.amount > FX_AMOUNT_MAX)) push('out_of_range', `${prefix}amount (intensidade) vai de ${FX_AMOUNT_MIN} a ${FX_AMOUNT_MAX} (1 = normal).`);
  if (f.colors !== undefined && (!Array.isArray(f.colors) || !f.colors.length || f.colors.length > FX_COLORS_MAX || !f.colors.every((c) => isStr(c) && COLOR_RE.test(c.trim()))))
    push('invalid_param', `${prefix}colors: de 1 a ${FX_COLORS_MAX} cores CSS.`);
  if (f.soft !== undefined && (!isNum(f.soft) || f.soft < FX_SOFT_MIN || f.soft > FX_SOFT_MAX)) push('out_of_range', `${prefix}soft (suavizar cores) vai de ${FX_SOFT_MIN} a ${FX_SOFT_MAX} (%).`);
}

const textEffectList = (slot: TextFxSlot) => effectsFor(slot).map((d) => d.id).join(', ');

/** Os efeitos de texto de um clipe novo ou mudado (`cur`: os de agora, para uma mudança parcial). */
function validateTextFx(kind: ClipKind, v: unknown, push: (code: OpError['code'], m: string) => void, cur?: TextFx): void {
  if (v === undefined || v === null) return;
  if (kind !== 'title' && kind !== 'caption') return push('invalid_param', 'textFx (efeitos de texto) vale só para título e legenda.');
  if (!isObj(v)) return push('invalid_param', 'textFx deve ser {in?, loop?, out?, look?} ou null (tira todos).');
  for (const k of Object.keys(v)) {
    if (!TEXT_FX_SLOTS.includes(k as TextFxSlot)) {
      push('invalid_param', `textFx.${k} não existe (lugares: in = entrada, loop = o tempo todo, out = saída, look = estilo).`);
      continue;
    }
    const pick = (v as Record<string, unknown>)[k];
    if (pick !== null) validateFxPick(k as TextFxSlot, pick, push, !!cur?.[k as TextFxSlot]);
  }
}

/** `round`: a borda do volume de agora é arredondada. */
function validateSolid(v: unknown, round: boolean, push: (code: OpError['code'], m: string) => void): void {
  if (v === undefined || v === null) return;
  if (!isObj(v)) return push('invalid_param', 'solid deve ser um objeto {depth?, bevel?, material?, side?, sideBack?, drawn?, round?} ou null.');
  for (const k of Object.keys(v)) if (!SOLID_KEYS.includes(k)) push('invalid_param', `solid.${k} não existe (use ${SOLID_KEYS.join(', ')}).`);
  const so = v as Partial<Record<keyof Solid3D, unknown>>;
  if (so.depth !== undefined && (!isNum(so.depth) || so.depth < 0 || so.depth > SOLID_DEPTH_MAX)) push('out_of_range', `solid.depth (profundidade) vai de 0 a ${SOLID_DEPTH_MAX} px.`);
  if (so.round !== undefined && typeof so.round !== 'boolean') push('invalid_param', 'solid.round (borda arredondada) deve ser true ou false.');
  const edge = so.round === false || (so.round === undefined && !round) ? SOLID_BEVEL_MAX : SOLID_ROUND_MAX;
  if (so.bevel !== undefined && (!isNum(so.bevel) || so.bevel < 0 || so.bevel > edge)) push('out_of_range', `solid.bevel (${edge === SOLID_ROUND_MAX ? 'raio da borda arredondada' : 'chanfro'}) vai de 0 a ${edge} px${edge === SOLID_ROUND_MAX ? '' : ` (com solid.round true, até ${SOLID_ROUND_MAX})`}.`);
  if (so.drawn !== undefined && typeof so.drawn !== 'boolean') push('invalid_param', 'solid.drawn (manter o desenho do texto) deve ser true ou false.');
  if (so.material !== undefined && !MATERIALS_3D.includes(so.material as Solid3D['material'])) push('invalid_param', `solid.material: ${MATERIALS_3D.join(', ')}.`);
  if (so.side !== undefined && (!isStr(so.side) || (so.side !== '' && !COLOR_RE.test(so.side.trim())))) push('invalid_param', 'solid.side (cor da lateral) deve ser uma cor CSS ou "" (automática).');
  if (so.sideBack !== undefined && (!isStr(so.sideBack) || (so.sideBack !== '' && !COLOR_RE.test(so.sideBack.trim())))) push('invalid_param', 'solid.sideBack (cor da lateral no fundo) deve ser uma cor CSS ou "" (sem degradê).');
}

/** Os pontos de uma máscara por pontos. */
function validatePoints(v: unknown, where: string, push: (code: OpError['code'], m: string) => void): void {
  if (!Array.isArray(v)) return push('invalid_param', `${where} deve ser uma lista de pontos [{"x","y","smooth"?}] (ou [x, y]), em % da caixa a partir do meio.`);
  if (v.length < MIN_MASK_POINTS || v.length > MAX_MASK_POINTS) return push('invalid_param', `${where}: de ${MIN_MASK_POINTS} a ${MAX_MASK_POINTS} pontos.`);
  v.forEach((pt, i) => {
    if (!readMaskPoint(pt)) push('invalid_param', `${where}[${i}] deve ser {"x": número, "y": número, "smooth"?: true} ou [x, y].`);
    else if (isObj(pt)) {
      const extra = Object.keys(pt).filter((k) => !['x', 'y', 'smooth'].includes(k));
      if (extra.length) push('invalid_param', `${where}[${i}].${extra[0]} não existe (use x, y e smooth).`);
      if (pt.smooth !== undefined && typeof pt.smooth !== 'boolean') push('invalid_param', `${where}[${i}].smooth deve ser true ou false.`);
    }
  });
}

/**
 * Uma máscara (a 1ª ou uma das outras): a forma, os pontos, o inverter e o modo. `cur`: a que já existe. `autoPoints`:
 * a forma por pontos sem pontos vale (o setMask usa os da forma de agora).
 */
function validateMaskItem(
  v: Record<string, unknown>,
  where: string,
  withMode: boolean,
  cur: MaskItem | undefined,
  push: (code: OpError['code'], m: string) => void,
  autoPoints = false,
  kind?: ClipKind,
): void {
  if (v.shape !== undefined && !MASK_SHAPES.includes(v.shape as MaskShape)) push('invalid_param', `${where}shape: ${MASK_SHAPES.join(', ')}.`);
  if (v.person !== undefined) {
    if (typeof v.person !== 'boolean') push('invalid_param', `${where}person deve ser true ou false.`);
    else if (v.person && kind && !canHavePerson(kind)) push('invalid_param', 'O recorte da pessoa vale só em vídeo e imagem (é onde a pessoa está).');
  }
  if (v.retouch !== undefined) {
    if (!MASK_MODES.includes(v.retouch as MaskMode)) push('invalid_param', `${where}retouch: ${MASK_MODES.join(', ')} (o que esta forma faz no recorte automático da pessoa).`);
    else if (kind && kind !== 'video') push('invalid_param', 'retouch vale só em vídeo (o retoque do recorte automático da pessoa).');
  }
  if (v.invert !== undefined && typeof v.invert !== 'boolean') push('invalid_param', `${where}invert deve ser true ou false.`);
  if (v.points !== undefined) {
    validatePoints(v.points, `${where}points`, push);
    if ((v.shape ?? cur?.shape) !== 'path') push('invalid_param', `${where}points só vale com shape "path" (máscara por pontos).`);
  } else if (v.shape === 'path' && !autoPoints && !(cur?.shape === 'path' && cur.points?.length)) push('invalid_param', `${where}shape "path" precisa de points (os pontos do contorno).`);
  if (v.mode !== undefined) {
    if (!withMode) push('invalid_param', 'mode vale da 2ª máscara em diante (a 1ª é a base).');
    else if (!MASK_MODES.includes(v.mode as MaskMode)) push('invalid_param', `${where}mode: ${MASK_MODES.join(', ')}.`);
  }
}

/** As máscaras de um clipe novo ou mudado (null tira). `cur`: as que já existem. */
function validateMask(kind: ClipKind, v: unknown, push: (code: OpError['code'], m: string) => void, cur?: ClipMask): void {
  if (v === undefined || v === null) return;
  if (!isMaskKind(kind)) return push('invalid_param', 'mask (máscara) vale só para vídeo, título, imagem e forma.');
  if (!isObj(v)) return push('invalid_param', 'mask deve ser um objeto {shape?, invert?, points?, more?} ou null.');
  for (const k of Object.keys(v))
    if (!MASK_FIELDS.includes(k))
      push('invalid_param', `mask.${k} não existe (use shape, invert, points e more; os números são as props maskX, maskY, maskW, maskH, maskRadius e maskFeather).`);
  const curItems = maskItems(cur);
  validateMaskItem(v, 'mask.', false, curItems[0], push, false, kind);
  if (v.more !== undefined) {
    if (!Array.isArray(v.more) || v.more.length > MAX_MASKS - 1) return push('invalid_param', `mask.more deve ser uma lista de até ${MAX_MASKS - 1} máscaras {shape, invert?, points?, mode?}.`);
    v.more.forEach((it, i) => {
      if (!isObj(it)) return push('invalid_param', `mask.more[${i}] deve ser um objeto {shape, invert?, points?, mode?}.`);
      for (const k of Object.keys(it)) if (!MASK_ITEM_FIELDS.includes(k)) push('invalid_param', `mask.more[${i}].${k} não existe (use shape, invert, points, mode e person).`);
      validateMaskItem(it, `mask.more[${i}].`, true, curItems[i + 1], push, false, kind);
    });
  }
}

/** O recorte por outra camada de um clipe novo ou mudado (null tira). `c`: o clipe (num novo, o tipo e o id). */
function validateMatte(p: Project, c: { id?: string; kind: ClipKind }, v: unknown, push: (code: OpError['code'], m: string) => void): void {
  if (v === undefined || v === null) return;
  if (!isMaskKind(c.kind)) return push('invalid_param', 'O recorte por outra camada vale só para vídeo, título, imagem e forma.');
  if (!isObj(v)) return push('invalid_param', 'matte deve ser um objeto {clipId, mode?, invert?} ou null.');
  for (const k of Object.keys(v)) if (!MATTE_FIELDS.includes(k)) push('invalid_param', `matte.${k} não existe (use clipId, mode e invert).`);
  if (v.mode !== undefined && !MATTE_MODES.includes(v.mode as MatteMode))
    push('invalid_param', `matte.mode: ${MATTE_MODES.join(', ')} (alpha: onde a outra camada tem imagem; luma: onde ela é clara; person: atrás da pessoa do vídeo).`);
  if (v.invert !== undefined && typeof v.invert !== 'boolean') push('invalid_param', 'matte.invert deve ser true ou false.');
  const person = v.mode === 'person';
  if (person && v.invert === true) push('invalid_param', 'O "Atrás da pessoa" não inverte (a camada some onde a pessoa está).');
  if (!isStr(v.clipId) || !v.clipId) return push('invalid_param', 'matte.clipId é o id da camada que recorta (vídeo, título, imagem ou forma).');
  const src = findClip(p, v.clipId);
  if (!src) return push('target_not_found', `Camada "${v.clipId}" não existe.`);
  if (c.id && src.id === c.id) return push('invalid_param', 'Uma camada não recorta a si mesma: escolha outra camada como molde.');
  if (!isMaskKind(src.kind)) return push('invalid_param', `Só vídeo, título, imagem ou forma recortam outra camada ("${src.id}" é ${src.kind}).`);
  if (person) {
    if (!canHavePerson(src.kind)) return push('invalid_param', `A pessoa fica num vídeo ou numa imagem ("${src.id}" é ${src.kind}).`);
  } else if ((src as Layer3DClip).matte) push('invalid_param', `A camada "${src.id}" já é recortada por outra: um molde não pode ter recorte (tire o dela antes).`);
  if (c.id && matteSources(p).has(c.id)) {
    const user = p.clips.find((x) => (x as Layer3DClip).matte?.clipId === c.id);
    push('invalid_param', `Esta camada já é o molde de "${user?.id ?? '?'}": um molde não pode ter recorte.`);
  }
}

/** Camada que pode se prender no 3D do vídeo. */
const isGlueKind = (c: Clip): c is TitleClip | ImageClip | ShapeClip => c.kind === 'title' || c.kind === 'image' || c.kind === 'shape';

/** threeD, parentId e solid de um clipe novo ou mudado (`c` é o clipe; num clipe novo, o tipo e o id dele). */
/** O encaixe da imagem (fit), o vídeo na frente das imagens (front), o recorte automático da pessoa (cutout) e a linha do vídeo na faixa Vídeo (row). */
function validateLayerOrder(kind: ClipKind, f: { fit?: unknown; front?: unknown; cutout?: unknown; cutoutTune?: unknown; row?: unknown }, push: (code: OpError['code'], m: string) => void): void {
  if (f.row !== undefined) {
    if (kind !== 'video') push('invalid_param', 'row vale só para vídeo (a linha na faixa Vídeo, para pôr um vídeo por cima de outro).');
    else if (!isVideoRow(f.row)) push('invalid_param', `row deve ser um inteiro de 0 a ${VIDEO_ROW_MAX} (0 = a linha de baixo; cada linha acima fica por cima).`);
  }
  if (f.fit !== undefined) {
    if (kind !== 'image') push('invalid_param', 'fit vale só para imagem.');
    else if (!IMAGE_FITS.includes(f.fit as ImageFit)) push('invalid_param', `fit: ${IMAGE_FITS.join(', ')} (fill = preenche o quadro todo, fit = inteira dentro do quadro, original = no tamanho do arquivo).`);
  }
  if (f.front !== undefined) {
    if (kind !== 'video') push('invalid_param', 'front vale só para vídeo (o vídeo na frente das imagens e formas).');
    else if (typeof f.front !== 'boolean') push('invalid_param', 'front deve ser true ou false.');
  }
  if (f.cutout !== undefined) {
    if (kind !== 'video') push('invalid_param', 'cutout vale só para vídeo (o recorte automático da pessoa).');
    else if (typeof f.cutout !== 'boolean') push('invalid_param', 'cutout deve ser true ou false.');
  }
  if (f.cutoutTune !== undefined) {
    const bad = kind !== 'video' ? 'cutoutTune vale só para vídeo (o recorte automático da pessoa).' : tuneError(f.cutoutTune);
    if (bad) push('invalid_param', bad);
  }
}

function validate3dFields(
  p: Project,
  c: { id?: string; kind: ClipKind },
  f: { threeD?: unknown; parentId?: unknown; solid?: unknown; ownPerspective?: unknown },
  push: (code: OpError['code'], m: string) => void,
): void {
  if (f.ownPerspective !== undefined && f.ownPerspective !== null) {
    if (typeof f.ownPerspective !== 'boolean') push('invalid_param', 'ownPerspective deve ser true ou false.');
    else if (!isLayer3DKind(c.kind)) push('invalid_param', 'ownPerspective (perspectiva própria) vale para vídeo, título, imagem e forma no 3D.');
  }
  if (f.threeD !== undefined) {
    if (typeof f.threeD !== 'boolean') push('invalid_param', 'threeD deve ser true ou false.');
    else if (!isLayer3DKind(c.kind)) push('invalid_param', c.kind === 'camera' ? 'A câmera já está sempre no 3D.' : `${c.kind} não vai para o espaço 3D (só vídeo, título, imagem e forma).`);
  }
  if (f.parentId !== undefined && f.parentId !== null) {
    if (!isStr(f.parentId) || !f.parentId) push('invalid_param', 'parentId deve ser o id de uma camada 3D ou câmera (ou null para soltar).');
    else if (!isLayer3DKind(c.kind) && c.kind !== 'camera') push('invalid_param', `${c.kind} não segue outra camada (só vídeo, título, imagem, forma e câmera).`);
    else {
      const par = findClip(p, f.parentId);
      if (!par) push('target_not_found', `Camada "${f.parentId}" não existe.`);
      else if (!isLayer3DKind(par.kind) && par.kind !== 'camera') push('invalid_param', `Só dá para seguir uma camada de vídeo, título, imagem, forma ou uma câmera ("${par.id}" é ${par.kind}).`);
      else if (c.id && (par.id === c.id || parentLoops(p, { id: c.id } as Clip, par.id))) push('invalid_param', 'Essa ligação fecharia uma volta (uma camada seguindo a outra em círculo).');
    }
  }
  if (f.solid !== undefined) {
    if (!isSolidKind(c.kind)) push('invalid_param', 'solid (volume 3D) vale só para título, forma e imagem.');
    else validateSolid(f.solid, !!(c.id && (findClip(p, c.id) as ShapeClip | undefined)?.solid?.round), push);
  }
}

/** Valida uma operação contra o estado atual. Lista vazia = ok. */
/** Nas propriedades de cor, o valor pode vir como "#rrggbb": aqui ele vira o número que os pontos de animação guardam. */
function readColors(o: Op): Op {
  if (!isObj(o) || !isStr((o as { prop?: unknown }).prop) || !isRgbProp((o as { prop: string }).prop)) return o;
  const n = (v: unknown) => (typeof v === 'string' ? (colorToNum(v) ?? v) : v) as number;
  if (o.op === 'setProperty') return { ...o, value: n(o.value) };
  if (o.op === 'setKeyframe') return { ...o, v: n(o.v) };
  if (o.op === 'setKeyframes' && Array.isArray(o.keys)) return { ...o, keys: o.keys.map((k) => (Array.isArray(k) ? [k[0], n(k[1])] : k) as [number, number]) };
  return o;
}

export function validateOp(p: Project, o: Op, index = 0): OpError[] {
  o = readColors(o);
  const e: OpError[] = [];
  const name = isObj(o) && isStr((o as { op?: unknown }).op) ? (o as { op: string }).op : '?';
  const push = (code: OpError['code'], message: string) => e.push(err(index, name, code, message));
  if (!isObj(o)) {
    push('invalid_param', 'Cada operação deve ser um objeto com "op".');
    return e;
  }
  const allowed = Object.prototype.hasOwnProperty.call(OP_KEYS, name) ? OP_KEYS[name as Op['op']] : undefined;
  const extra = allowed ? Object.keys(o).filter((k) => k !== 'op' && !allowed.includes(k)) : [];
  if (extra.length) {
    push('invalid_param', `Campo desconhecido em ${name}: ${extra.join(', ')} (aceitos: ${allowed!.join(', ')}).`);
    return e;
  }
  const need = (clipId: unknown): Clip | undefined => {
    if (!isStr(clipId) || !clipId) {
      push('invalid_param', 'clipId é obrigatório.');
      return undefined;
    }
    const c = findClip(p, clipId);
    if (!c) push('target_not_found', `Clipe "${clipId}" não existe nesta revisão.`);
    else if (trackLocked(p, c)) push('locked', `A faixa do clipe "${clipId}" está travada.`);
    return c;
  };
  const checkGroup = (g: unknown, required: boolean) => {
    if (g === undefined && !required) return;
    if (!isStr(g) || !g.trim() || g.length > 40) push('invalid_param', 'group deve ser um nome (texto não vazio, até 40 caracteres).');
  };
  const checkEase = (ez: unknown, curve: unknown, keepCustom = false) => {
    if (ez !== undefined && !EASINGS.includes(ez as Easing)) push('invalid_param', `ease: ${EASINGS.join(', ')}.`);
    if (curve !== undefined) {
      if (!isCurve(curve)) push('invalid_param', 'curve deve ser [x1, y1, x2, y2], com x1 e x2 entre 0 e 1 e y1 e y2 entre −1 e 2.');
      if (ez !== undefined && ez !== 'custom') push('invalid_param', "curve só vale com ease 'custom' (ou sem ease).");
    } else if (ez === 'custom' && !keepCustom) push('invalid_param', "ease 'custom' precisa de curve [x1, y1, x2, y2].");
  };
  switch (o.op) {
    case 'addMedia': {
      const m = o.media;
      // Uma imagem (still) não tem duração, mas tem tamanho.
      if (!isObj(m) || !isStr(m.id) || !m.id || !isStr(m.path) || !m.path || !isNum(m.duration) || !isNum(m.width) || !isNum(m.height) || (m.still ? !(m.width > 0 && m.height > 0) : m.duration <= 0))
        push('invalid_param', 'Mídia precisa de id, caminho, duração e tamanho.');
      else if (p.media.some((x) => x.id === m.id)) push('invalid_param', `Mídia "${m.id}" já existe.`);
      break;
    }
    case 'addClip': {
      const c = o.clip as NewClipSpec | undefined;
      if (!isObj(c) || !['video', 'title', 'caption', 'audio', 'image', 'shape', 'camera', 'effect', 'sfx'].includes(c.kind as string)) {
        push('invalid_param', 'clip.kind deve ser video, audio, title, caption, image, shape, camera, effect ou sfx.');
        break;
      }
      const extraC = Object.keys(c).filter((k) => !CLIP_SPEC_KEYS.includes(k));
      if (extraC.length) {
        push('invalid_param', `Campo desconhecido em clip: ${extraC.join(', ')} (aceitos: ${CLIP_SPEC_KEYS.join(', ')}; o fim é start + duration).`);
        break;
      }
      if (c.id !== undefined && (!isStr(c.id) || !c.id.trim())) push('invalid_param', 'clip.id deve ser um texto.');
      else if (c.id && findClip(p, c.id)) push('invalid_param', `Já existe um clipe "${c.id}".`);
      if (c.name !== undefined && (!isStr(c.name) || c.name.length > 200)) push('invalid_param', 'name deve ser um texto.');
      if (c.start !== undefined && (!isNum(c.start) || c.start < 0)) push('out_of_range', 'start deve ser um número ≥ 0.');
      if (c.duration !== undefined && (!isNum(c.duration) || c.duration < MIN_DURATION)) push('out_of_range', `duration deve ser ≥ ${MIN_DURATION}s.`);
      if (c.track !== undefined && (c.kind !== 'audio' || !SOUND_LANES.includes(c.track as SoundLane))) push('invalid_param', TRACK_HELP);
      const tr = specTrack(p, c as NewClipSpec);
      if (!tr) push('target_not_found', 'Não há faixa para esse tipo de clipe.');
      else if (tr.locked) push('locked', `A faixa "${tr.name}" está travada.`);
      validate3dFields(p, { kind: c.kind }, c, push);
      validateMask(c.kind, c.mask, push);
      validateMatte(p, { kind: c.kind, ...(isStr(c.id) ? { id: c.id } : {}) }, c.matte, push);
      validateBehind(c.kind, c.behind, push);
      if (c.freeze !== undefined && (typeof c.freeze !== 'boolean' || (c.freeze && c.kind !== 'video'))) push('invalid_param', 'freeze (quadro parado) deve ser true ou false e vale só para vídeo.');
      validateFogColor(c.kind, c.fogColor, push);
      validateBlend(c.kind, c.blend, push);
      validateSoft(c.kind, c, push);
      validateColorKey(c.kind, c.colorKey, push);
      validateTextFx(c.kind, c.textFx, push);
      if (c.morph !== undefined) validateMorph(p, c.kind, isStr(c.id) ? c.id : '', c.morph, true, !!(isObj(c.textFx) && c.textFx.in), c.threeD === true, push);
      if (c.shape !== undefined && c.kind !== 'shape') push('invalid_param', 'shape vale só para kind "shape".');
      if (c.group !== undefined && (c.kind !== 'shape' || !isObj(c.group) || !isNum(c.group.x) || !isNum(c.group.y))) push('invalid_param', 'group vale só para kind "shape", com {x, y} (use a operação group).');
      if (c.wave !== undefined) validateWave(p, c.kind === 'shape' && !c.group && !c.threeD && !c.behind, c.wave, true, isStr(c.id) ? c.id : '', c.duration, push);
      if (c.kind === 'shape' && c.threeD && isObj(c.shape) && isObj(c.shape.pattern) && c.shape.pattern.react) push('invalid_param', 'shape.pattern.react não vale numa forma 3D: os pontos que reagem ficam num fundo plano.');
      if (c.effect !== undefined && c.kind !== 'effect') push('invalid_param', 'effect vale só para kind "effect".');
      if (c.kind === 'effect') {
        if (!isObj(c.effect) || !isEffectPreset(c.effect.preset)) push('invalid_param', `effect.preset: ${EFFECT_PRESET_IDS.join(', ')}.`);
        else validateEffectChange(c.effect.preset, c.effect, push);
      }
      if (c.soundFx !== undefined && c.kind !== 'sfx') push('invalid_param', 'soundFx no addClip vale só para kind "sfx" (num vídeo ou música, use updateClip).');
      if (c.kind === 'sfx') {
        if (!isObj(c.soundFx) || !isSoundFxPreset(c.soundFx.preset)) push('invalid_param', `soundFx.preset: ${SOUND_FX_IDS.join(', ')}.`);
        else {
          for (const k of Object.keys(c.soundFx)) if (k !== 'preset' && k !== 'amount') push('invalid_param', `soundFx.${k} não vale no bloco (o bloco é o trecho).`);
          if (c.soundFx.amount !== undefined && (!isNum(c.soundFx.amount) || c.soundFx.amount < 0 || c.soundFx.amount > 100)) push('out_of_range', 'soundFx.amount vai de 0 a 100.');
        }
      }
      if (c.kind === 'image' || c.kind === 'shape' || c.kind === 'camera' || c.kind === 'effect' || c.kind === 'sfx') {
        if (c.text !== undefined || c.style !== undefined || c.preset !== undefined || c.in !== undefined || c.speed !== undefined)
          push('invalid_param', `text, style, preset, in e speed não valem para ${c.kind}.`);
        if (c.kind === 'image') {
          const m = p.media.find((x) => x.id === c.mediaId);
          if (!m) push('target_not_found', `Mídia "${String(c.mediaId)}" não existe.`);
          else if (!m.still) push('invalid_param', `A mídia "${m.id}" não é uma imagem (vídeo usa kind "video").`);
        } else if (c.mediaId !== undefined) push('invalid_param', `mediaId não vale para ${c.kind}.`);
        if (c.kind === 'shape') validateShape(p, isStr(c.id) ? c.id : undefined, c.shape, push);
      } else if (c.kind === 'video' || c.kind === 'audio') {
        if (c.text !== undefined || c.style !== undefined || c.preset !== undefined) push('invalid_param', 'text, style e preset não valem para vídeo nem áudio.');
        const m = p.media.find((x) => x.id === c.mediaId);
        if (!m) push('target_not_found', `Mídia "${String(c.mediaId)}" não existe.`);
        else if (c.kind === 'video' && !(m.width > 0)) push('invalid_param', `A mídia "${m.id}" só tem som: use kind "audio" (faixa Música).`);
        else if (c.kind === 'audio' && !m.hasAudio) push('invalid_param', `A mídia "${m.id}" não tem som.`);
        else {
          const inn = c.in ?? 0;
          const sp = c.speed ?? 1;
          if (c.speed !== undefined && !speedOk(c.speed)) push('out_of_range', SPEED_RANGE_TEXT);
          else if (!isNum(inn) || inn < 0 || inn > m.duration - MIN_DURATION) push('out_of_range', `in deve ficar entre 0 e ${(m.duration - MIN_DURATION).toFixed(2)}s.`);
          else if (c.freeze === true) {
            // Quadro parado: não anda no arquivo, então dura o que for pedido.
            if (c.kind !== 'video') push('invalid_param', 'freeze (quadro parado) vale só para vídeo.');
            else if (c.speed !== undefined && c.speed !== 1) push('invalid_param', 'Quadro parado não tem velocidade: mande freeze sem speed.');
            else if (c.duration !== undefined && isNum(c.duration) && c.duration > FREEZE_MAX) push('out_of_range', `duration do quadro parado vai até ${FREEZE_MAX} s.`);
          } else {
            const dur = c.duration ?? (m.duration - inn) / sp;
            if (inn + dur * sp > m.duration + 0.05) push('out_of_range', `Trecho além do arquivo (duração ${m.duration.toFixed(2)}s${sp !== 1 ? `; em ${speedLabel(sp)} cabem ${((m.duration - inn) / sp).toFixed(2)}s a partir de in` : ''}).`);
          }
        }
      } else {
        if (c.in !== undefined || c.mediaId !== undefined || c.speed !== undefined) push('invalid_param', 'in, speed e mediaId só valem para vídeo e áudio.');
        if (c.text !== undefined && (!isStr(c.text) || c.text.length > MAX_TEXT)) push('invalid_param', `text deve ser um texto (até ${MAX_TEXT} caracteres).`);
        validateStyle(c.style, push);
        if (c.preset !== undefined && (c.kind !== 'caption' || !CAPTION_PRESET_NAMES.includes(c.preset))) push('invalid_param', `preset só vale para legenda: ${PRESET_LIST}.`);
      }
      validateCaptionExtras(c.kind, c, push);
      validateTitleExtras(c.kind, c, push);
      validateLayerOrder(c.kind, c, push);
      break;
    }
    case 'updateClip': {
      const c = need(o.clipId);
      if (!c) break;
      if (!isObj(o.set)) {
        push('invalid_param', 'set deve ser um objeto com os campos a mudar.');
        break;
      }
      const s = o.set as Record<string, unknown>;
      for (const k of Object.keys(s)) {
        if (k === 'volume') push('invalid_param', 'O volume agora é em dB e animável: use {"op":"setProperty","prop":"volume","value":dB} (−60 = sem som, 0 = original, até +12) ou setKeyframe.');
        else if (!CHANGE_KEYS.includes(k)) push('invalid_param', `Campo desconhecido: ${k}.`);
        else if (s[k] === null && !NULLABLE_KEYS.includes(k)) push('invalid_param', `${k} não pode ser null (omita o campo para não mudar).`);
      }
      if (e.length) break;
      const ch = o.set;
      if (isGroup(c)) validateGroupChange(ch, push);
      if (ch.wave !== undefined) validateWave(p, isWave(c), ch.wave, false, c.id, ch.duration, push);
      if (ch.threeD === true && c.kind === 'shape' && c.shape.pattern?.react && !(isObj(ch.shape) && isObj(ch.shape.pattern) && ch.shape.pattern.react === null))
        push('invalid_param', 'Esta forma tem pontos que reagem a uma onda, e isso só vale num fundo plano: tire antes com {"shape":{"pattern":{"react":null}}}.');
      if (isWave(c)) {
        if (ch.duration !== undefined && isNum(ch.duration) && (ch.duration < WAVE_DURATION_LIMITS[0] || ch.duration > WAVE_DURATION_LIMITS[1])) push('out_of_range', `A Onda em círculo dura de ${WAVE_DURATION_LIMITS[0]} a ${WAVE_DURATION_LIMITS[1]} s.`);
        if (ch.threeD || ch.behind || ch.solid) push('invalid_param', 'A Onda em círculo é plana e fica por cima das duas cenas: threeD, behind e solid não valem nela.');
      }
      validate3dFields(p, c, ch, push);
      validateMask(c.kind, ch.mask, push, (c as Layer3DClip).mask);
      validateMatte(p, c, ch.matte, push);
      validateBehind(c.kind, ch.behind, push);
      validateFogColor(c.kind, ch.fogColor, push);
      validateBlend(c.kind, ch.blend, push);
      validateSoft(c.kind, ch, push);
      if ((ch.flipX || ch.flipY) && isGroup(c) && !is3D(c)) push('invalid_param', 'Espelhar não vale num grupo comum: espelhe as camadas dele, ou ligue o 3D do grupo.');
      validateColorKey(c.kind, ch.colorKey, push, 'colorKey' in c && !!c.colorKey);
      validateTextFx(c.kind, ch.textFx, push, (c as { textFx?: TextFx }).textFx);
      {
        // A frase virando a outra é a entrada do título: não vale junto com um efeito de Entrada.
        const had = c.kind === 'title' ? c.morph : undefined;
        const fxIn = ch.textFx === null ? false : isObj(ch.textFx) && ch.textFx.in !== undefined ? ch.textFx.in !== null : !!(c as { textFx?: TextFx }).textFx?.in;
        const deep = ch.threeD !== undefined ? ch.threeD === true : is3D(c);
        if (ch.morph !== undefined && ch.morph !== null) validateMorph(p, c.kind, c.id, ch.morph, !had, fxIn, deep, push);
        else if (ch.threeD === true && ((had && ch.morph === undefined) || p.clips.some((x) => x.kind === 'title' && x.morph?.from === c.id))) push('invalid_param', MORPH_FLAT);
        else if (had && ch.morph === undefined && isObj(ch.textFx) && ch.textFx.in) push('invalid_param', 'Este título já entra com a frase de antes virando ele (morph): tire a passagem com {"morph":null} antes de pôr um efeito de Entrada.');
      }
      if (ch.shape !== undefined) {
        if (c.kind !== 'shape') push('invalid_param', 'shape vale só para forma.');
        else validateShape(p, c.id, ch.shape, push, c.shape);
      }
      if (ch.effect !== undefined) {
        if (c.kind !== 'effect') push('invalid_param', 'effect vale só para um efeito de vídeo.');
        else if (!isObj(ch.effect)) push('invalid_param', 'effect deve ser um objeto (preset, seed, camera).');
        else if (ch.effect.preset !== undefined && !isEffectPreset(ch.effect.preset)) push('invalid_param', `effect.preset: ${EFFECT_PRESET_IDS.join(', ')}.`);
        else validateEffectChange(ch.effect.preset ?? c.effect.preset, ch.effect, push, c.effect);
      }
      if (ch.name !== undefined && (!isStr(ch.name) || ch.name.length > 200)) push('invalid_param', 'name deve ser um texto.');
      if (ch.track !== undefined) {
        const to = SOUND_LANES.includes(ch.track) ? soundLaneTrack(p, ch.track) : undefined;
        if (c.kind !== 'audio' || !SOUND_LANES.includes(ch.track)) push('invalid_param', TRACK_HELP);
        else if (!to) push('target_not_found', 'Não há essa faixa neste projeto.');
        else if (to.locked) push('locked', `A faixa "${to.name}" está travada.`);
      }
      const start = ch.start ?? c.start;
      // Velocidade sem duração: o mesmo trecho do arquivo, então a duração muda junto.
      const sp = ch.speed !== undefined && isNum(ch.speed) ? normalizeSpeed(ch.speed) : speedOf(c);
      const dur = ch.duration ?? (ch.speed !== undefined ? speedDuration(c, sp) : c.duration);
      if (!isNum(start) || start < 0) push('out_of_range', 'start deve ser um número ≥ 0.');
      if (!isNum(dur) || dur < MIN_DURATION) push('out_of_range', `duration deve ser ≥ ${MIN_DURATION}s.`);
      if (isMediaClip(c)) {
        if (ch.text !== undefined || ch.style !== undefined || ch.preset !== undefined) push('invalid_param', 'text, style e preset não valem para vídeo nem áudio.');
        const m = p.media.find((x) => x.id === c.mediaId);
        const inn = ch.in ?? c.in;
        if (ch.speed !== undefined) {
          if (isFrozen(c)) push('invalid_param', 'O quadro parado não tem velocidade (é sempre o mesmo quadro).');
          else if (!speedOk(ch.speed)) push('out_of_range', SPEED_RANGE_TEXT);
        }
        if (!isNum(inn) || inn < 0) push('out_of_range', 'in deve ser um número ≥ 0.');
        else if (m && isNum(dur) && !isFrozen(c) && inn + dur * sp > m.duration + 0.05)
          push('out_of_range', `Trecho além do arquivo (duração ${m.duration.toFixed(2)}s${sp !== 1 ? `; em ${speedLabel(sp)} cabem ${Math.max(0, (m.duration - inn) / sp).toFixed(2)}s a partir de in` : ''}).`);
        if (ch.muted !== undefined && typeof ch.muted !== 'boolean') push('invalid_param', 'muted deve ser true ou false.');
        if (ch.soundFx !== undefined) {
          if (isFrozen(c)) push('invalid_param', 'O quadro parado não tem som (não leva efeito de som).');
          else {
            for (const m of soundFxErrors(ch.soundFx, c.soundFx)) push('invalid_param', m);
            if (isObj(ch.soundFx) && isNum(dur)) {
              const span = { from: ch.soundFx.from !== undefined ? ch.soundFx.from : c.soundFx?.from, to: ch.soundFx.to !== undefined ? ch.soundFx.to : c.soundFx?.to };
              for (const m of spanErrors('soundFx', span, dur)) push('out_of_range', m);
            }
          }
        }
        if (ch.tone !== undefined) {
          if (isFrozen(c)) push('invalid_param', 'O quadro parado não tem som (não leva equalizador).');
          else for (const m of toneErrors(ch.tone)) push('invalid_param', m);
        }
        if (ch.echo !== undefined) {
          if (isFrozen(c)) push('invalid_param', 'O quadro parado não tem som (não leva eco).');
          else if (isNum(dur)) for (const m of echoErrors(ch.echo, c.echo, dur)) push('invalid_param', m);
        }
        for (const k of ['fadeIn', 'fadeOut'] as const) {
          const v = ch[k];
          if (v !== undefined && (!isNum(v) || v < 0 || v > 10)) push('out_of_range', `${k} vai de 0 a 10 s.`);
        }
        // Velocidade sem fades: os de agora encolhem junto se não couberem (a aplicação ajusta).
        const fi = ch.fadeIn ?? (ch.speed !== undefined ? 0 : c.fadeIn);
        const fo = ch.fadeOut ?? (ch.speed !== undefined ? 0 : c.fadeOut);
        if (isNum(fi) && isNum(fo) && isNum(dur) && fi + fo > dur + EPS) push('out_of_range', 'fadeIn + fadeOut não cabem no pedaço.');
      } else if (c.kind === 'sfx') {
        // O bloco de efeito de som: só o modelo e a força (o trecho é o próprio bloco).
        if (ch.in !== undefined || ch.muted !== undefined || ch.fadeIn !== undefined || ch.fadeOut !== undefined || ch.speed !== undefined || ch.text !== undefined || ch.style !== undefined || ch.tone !== undefined || ch.echo !== undefined)
          push('invalid_param', 'O bloco de efeito de som só muda o tempo (start, duration) e o soundFx (preset, amount).');
        if (ch.soundFx === null) push('invalid_param', 'Para tirar o bloco de efeito de som, use removeClip.');
        else if (ch.soundFx !== undefined) {
          for (const m of soundFxErrors(ch.soundFx, c.soundFx)) push('invalid_param', m);
          if (isObj(ch.soundFx) && (ch.soundFx.from !== undefined || ch.soundFx.to !== undefined)) push('invalid_param', 'soundFx.from/to não valem no bloco: mude start e duration.');
        }
      } else {
        if (ch.in !== undefined || ch.muted !== undefined || ch.fadeIn !== undefined || ch.fadeOut !== undefined || ch.speed !== undefined || ch.soundFx !== undefined || ch.tone !== undefined || ch.echo !== undefined)
          push('invalid_param', 'in, speed, muted, fadeIn, fadeOut, soundFx, tone e echo só valem para vídeo e áudio.');
        if ((ch.text !== undefined || ch.style !== undefined) && c.kind !== 'title' && c.kind !== 'caption') push('invalid_param', 'text e style valem só para título e legenda.');
        if (ch.text !== undefined && (!isStr(ch.text) || ch.text.length > MAX_TEXT)) push('invalid_param', `text deve ser um texto (até ${MAX_TEXT} caracteres).`);
        validateStyle(ch.style, push);
        if (ch.preset !== undefined && (c.kind !== 'caption' || !CAPTION_PRESET_NAMES.includes(ch.preset))) push('invalid_param', `preset só vale para legenda: ${PRESET_LIST}.`);
      }
      if (ch.videoFx !== undefined) {
        if (!canHaveVideoFx(c)) push('invalid_param', 'videoFx (efeito dentro do clipe) vale para vídeo, imagem e forma. Para tudo o que está no trecho, use addEffect.');
        else if (isNum(dur)) videoFxErrors(ch.videoFx, c.videoFx, dur, push);
      }
      validateCaptionExtras(c.kind, ch, push);
      validateTitleExtras(c.kind, ch, push);
      validateLayerOrder(c.kind, ch, push);
      if (o.slip !== undefined && typeof o.slip !== 'boolean') push('invalid_param', 'slip deve ser true ou false.');
      else if (o.slip && o.set.in === undefined) push('invalid_param', 'slip desliza o conteúdo: mande junto o in novo em set.');
      if (o.ripple !== undefined && typeof o.ripple !== 'boolean') push('invalid_param', 'ripple deve ser true ou false.');
      if (!e.length) {
        const locked = lockedTrackError(p, speedRippleOps(p, o));
        if (locked) push('locked', locked);
      }
      break;
    }
    case 'removeClip':
      need(o.clipId);
      break;
    case 'relinkMedia': {
      const m = p.media.find((x) => x.id === o.mediaId);
      const f = o.file as RelinkFile | undefined;
      if (!m) push('target_not_found', `Mídia "${String(o.mediaId)}" não encontrada.`);
      else if (!isObj(f) || !isStr(f.path) || !f.path || !isStr(f.name) || !f.name || !isNum(f.duration) || !isNum(f.width) || !isNum(f.height)) push('invalid_param', 'O arquivo precisa de caminho, nome, duração e tamanho.');
      else if (m.still ? !(f.width > 0 && f.height > 0) : !(f.duration > 0) || f.width > 0 !== m.width > 0) push('invalid_param', `Escolha ${m.still ? 'uma imagem' : m.width > 0 ? 'um vídeo' : 'um arquivo de som'}: “${m.name}” era ${m.still ? 'uma imagem' : m.width > 0 ? 'um vídeo' : 'um som'}.`);
      break;
    }
    case 'removeMedia': {
      if (!isStr(o.mediaId) || !p.media.some((m) => m.id === o.mediaId)) {
        push('target_not_found', `Mídia "${String(o.mediaId)}" não encontrada.`);
        break;
      }
      const users = p.clips.filter((c) => 'mediaId' in c && c.mediaId === o.mediaId);
      const locked = users.find((c) => trackLocked(p, c));
      if (locked) push('locked', `A faixa "${findTrack(p, locked.trackId)?.name ?? ''}" está travada e tem um clipe deste arquivo. Destrave a faixa para tirar a mídia.`);
      break;
    }
    case 'trimClip': {
      const c = need(o.clipId);
      if (!c) break;
      if (o.edge !== 'start' && o.edge !== 'end') {
        push('invalid_param', 'edge: start ou end.');
        break;
      }
      if (!isNum(o.delta)) {
        push('invalid_param', 'delta deve ser um número (segundos).');
        break;
      }
      if (o.ripple !== undefined && typeof o.ripple !== 'boolean') push('invalid_param', 'ripple deve ser true ou false.');
      const lim = trimLimits(p, c, o.edge);
      if (o.delta < lim.min - EPS || o.delta > lim.max + EPS)
        push('out_of_range', `Para aparar ${o.edge === 'start' ? 'o início' : 'o fim'}, delta vai de ${lim.min.toFixed(3)} a ${lim.max.toFixed(3)}s.`);
      if (!e.length && o.ripple !== false && c.kind === 'video' && !videoRow(c)) {
        const locked = lockedTrackError(p, trimRipple(p, c, o.edge, o.delta));
        if (locked) push('locked', locked);
      }
      break;
    }
    case 'splitClip': {
      const c = need(o.clipId);
      if (c && isGroup(c)) {
        push('invalid_param', 'Um grupo não se divide: divida as camadas de dentro.');
        break;
      }
      if (!c) break;
      if (!isNum(o.at)) push('invalid_param', 'at deve ser um número (segundos da linha do tempo).');
      else {
        const lo = c.start + MIN_DURATION;
        const hi = c.start + c.duration - MIN_DURATION;
        const at = round(o.at);
        if (at < lo - EPS || at > hi + EPS)
          push('out_of_range', `Para dividir, at fica entre ${lo.toFixed(3)} e ${hi.toFixed(3)}s (pelo menos ${MIN_DURATION}s de cada lado).`);
      }
      if (o.newId !== undefined && (!isStr(o.newId) || !o.newId.trim())) push('invalid_param', 'newId deve ser um texto.');
      else if (o.newId && findClip(p, o.newId)) push('invalid_param', `Já existe um clipe "${o.newId}".`);
      break;
    }
    case 'shiftClips': {
      const ids = o.clipIds;
      if (!Array.isArray(ids) || !ids.length || ids.some((id) => !isStr(id) || !id)) {
        push('invalid_param', 'clipIds deve ser uma lista de ids.');
        break;
      }
      if (new Set(ids).size < ids.length) {
        push('invalid_param', 'clipIds tem ids repetidos.');
        break;
      }
      if (!isNum(o.delta)) {
        push('invalid_param', 'delta deve ser um número (segundos).');
        break;
      }
      if (o.alone !== undefined && typeof o.alone !== 'boolean') {
        push('invalid_param', 'alone deve ser true ou false.');
        break;
      }
      for (const id of ids) {
        const c = need(id);
        if (c && c.start + o.delta < -EPS) push('out_of_range', `O clipe "${id}" começaria antes do zero.`);
      }
      break;
    }
    case 'cutTextTime': {
      const c = need(o.clipId);
      if (!c) break;
      if (c.kind === 'video') {
        push('invalid_param', 'cutTextTime vale para título, legenda, música, imagem, forma e câmera (não para vídeo).');
        break;
      }
      if (!isNum(o.t0) || !isNum(o.t1) || o.t0 < -EPS || o.t1 > c.duration + EPS || o.t1 - o.t0 <= EPS) {
        push('out_of_range', `t0 e t1 (relativos ao clipe) ficam entre 0 e ${c.duration.toFixed(3)}s, com t0 < t1.`);
        break;
      }
      if (c.duration - round(o.t1 - o.t0) < MIN_DURATION - EPS) push('out_of_range', `O texto ficaria com menos de ${MIN_DURATION}s; remova o clipe.`);
      break;
    }
    case 'overlapSeams': {
      const seams: unknown = o.seams;
      if (!Array.isArray(seams) || !seams.length || seams.length > OVERLAP_SEAMS_MAX) {
        push('invalid_param', `seams deve ser uma lista de 1 a ${OVERLAP_SEAMS_MAX} emendas {"at","tail"} (segundos).`);
        break;
      }
      const bad = seams.findIndex((x) => !isObj(x) || !isNum(x.at) || x.at < 0 || !isNum(x.tail) || x.tail < 0 || x.tail > OVERLAP_TAIL_MAX);
      if (bad >= 0) {
        push('invalid_param', `Emenda ${bad + 1}: {"at": tempo da emenda (s), "tail": de 0 a ${OVERLAP_TAIL_MAX} s}.`);
        break;
      }
      // Sem emenda achada (ou sem sobra no arquivo), não faz nada: o corte que veio antes na mesma etapa continua valendo.
      const locked = lockedTrackError(p, overlapSeamOps(p, o.seams));
      if (locked) push('locked', locked);
      break;
    }
    case 'removeRanges': {
      const ranges: unknown = o.ranges;
      if (!Array.isArray(ranges) || !ranges.length) {
        push('invalid_param', 'ranges deve ser uma lista de trechos [início, fim] em segundos.');
        break;
      }
      if (ranges.length > MAX_RANGES) {
        push(
          'invalid_param',
          `Até ${MAX_RANGES} trechos por removeRanges (vieram ${ranges.length}). Envie várias removeRanges na mesma etapa, começando pelos trechos do fim do vídeo.`,
        );
        break;
      }
      const bad = ranges.findIndex((r) => !Array.isArray(r) || r.length !== 2 || !isNum(r[0]) || !isNum(r[1]) || r[0] < 0 || r[0] >= r[1]);
      if (bad >= 0) {
        push('invalid_param', `Trecho ${bad + 1}: use [início, fim] em segundos, com 0 ≤ início < fim.`);
        break;
      }
      if (o.shortenMusic !== undefined && typeof o.shortenMusic !== 'boolean') {
        push('invalid_param', 'shortenMusic deve ser true ou false.');
        break;
      }
      if (o.keepVoice !== undefined && typeof o.keepVoice !== 'boolean') {
        push('invalid_param', 'keepVoice deve ser true ou false.');
        break;
      }
      const plan = planRemoveRanges(p, o.ranges, removeRangesOptions(o));
      const locked = lockedTrackError(p, plan);
      if (locked) push('locked', locked);
      else if (!plan.length) push('out_of_range', 'Nada para apagar nesses trechos.');
      break;
    }
    case 'setProperty':
    case 'setKeyframe':
    case 'removeKeyframe':
    case 'clearKeyframes':
    case 'retimeGroup':
    case 'animate': {
      const c = need(o.clipId);
      if (!c) break;
      const needsProp = o.op === 'setProperty' || o.op === 'setKeyframe' || o.op === 'removeKeyframe';
      const prop = 'prop' in o ? o.prop : undefined;
      if (prop === undefined && needsProp) {
        push('invalid_param', 'prop é obrigatório (x, y, scale ou opacity).');
        break;
      }
      if (prop !== undefined) {
        const d = isStr(prop) ? propDef(prop) : undefined;
        if (!d || !d.kinds.includes(c.kind)) {
          push('invalid_param', `Propriedade "${String(prop)}" não existe para ${c.kind}.`);
          break;
        }
        if ((o.op === 'setProperty' || o.op === 'setKeyframe') && d.group === 'counter' && !(c as TitleClip).counter)
          push('invalid_param', `${d.label} só vale num título com contador: mande antes {"op":"updateClip","clipId":"${c.id}","set":{"counter":{}}} (o # do texto vira o número).`);
        const mi = maskIndexOfProp(d.name);
        if ((o.op === 'setProperty' || o.op === 'setKeyframe') && mi > 0 && mi >= maskCount(c))
          push('invalid_param', `${d.label} é da ${mi + 1}ª máscara, que este clipe não tem: ponha antes com {"op":"setMask","clipId":"${c.id}","index":${maskCount(c)},"shape":"rect"}.`);
        if (d.shape) {
          // A forma da máscara por pontos: os pontos de animação guardam pontos, não um número.
          const pi = maskPathIndex(d.name);
          const it = maskItems((c as Layer3DClip).mask)[pi];
          if (o.op === 'setProperty') push('invalid_param', `${d.label} não é um número: use {"op":"setMaskShape","clipId":"${c.id}","index":${pi},"t",...,"points":[[x,y],...]} para a forma num instante.`);
          else if (o.op === 'setKeyframe') {
            const n = it?.shape === 'path' ? (it.points?.length ?? 0) : 0;
            if (!n) push('invalid_param', `${d.label} é a forma de uma máscara por pontos: ponha antes {"op":"setMask","clipId":"${c.id}","index":${pi},"points":[[x,y],...]}.`);
            else if (o.pts !== undefined) {
              const pts = readShapePts(o.pts);
              if (!Array.isArray(o.pts) || pts.length !== o.pts.length) push('invalid_param', 'pts deve ser uma lista de pontos [x, y] (em % da caixa da máscara).');
              else if (pts.length !== n) push('invalid_param', `pts: a máscara tem ${n} pontos; mande ${n} (para pôr ou tirar ponto, addMaskPoint e removeMaskPoint).`);
            }
          }
        } else if (o.op === 'setKeyframe' && o.pts !== undefined) push('invalid_param', 'pts só vale na forma da máscara por pontos (maskPath, mask2Path...).');
        if ((o.op === 'setProperty' || o.op === 'setKeyframe') && isSpaceProp(d.name) && c.kind !== 'camera' && !(c as Layer3DClip).threeD)
          push('invalid_param', `${d.label} só vale com o 3D da camada ligado: mande antes {"op":"updateClip","clipId":"${c.id}","set":{"threeD":true}}.`);
        if ((o.op === 'setProperty' || o.op === 'setKeyframe') && (d.name === 'stretchX' || d.name === 'stretchY') && isGroup(c) && !is3D(c))
          push('invalid_param', `Um grupo plano muda de tamanho por igual (scale). Para a largura e a altura separadas, ligue antes o 3D dele: {"op":"updateClip","clipId":"${c.id}","set":{"threeD":true}}.`);
        if (o.op === 'setProperty' && d.name === 'speed') push('invalid_param', `A velocidade parada é do clipe: {"op":"updateClip","clipId":"${c.id}","set":{"speed":2}}. Para ela mudar ao longo do clipe (curva de velocidade), use setKeyframe com prop "speed".`);
        if (o.op === 'setKeyframe' && d.name === 'speed' && isFrozen(c)) push('invalid_param', 'O quadro parado não anda no arquivo: não tem curva de velocidade.');
        if ((o.op === 'setProperty' || o.op === 'setKeyframe') && d.look && !hasLook(c, d.name))
          push('invalid_param', `${d.label} só vale com essa parte ligada: mande antes {"op":"updateClip","clipId":"${c.id}","set":${lookHint(d.name)}}.`);
        if ((o.op === 'setProperty' || o.op === 'setKeyframe') && !d.shape) {
          const val = o.op === 'setProperty' ? o.value : o.v;
          const field = o.op === 'setProperty' ? 'value' : 'v';
          if (d.rgb && (!isNum(val) || val < d.min)) push('invalid_param', `${field} deve ser uma cor "#rrggbb".`);
          else if (!isNum(val)) push('invalid_param', `${field} deve ser um número.`);
          else if (val < d.min - EPS || val > d.max + EPS) push('out_of_range', `${d.label} vai de ${d.min} a ${d.max}.`);
        }
        if (o.op === 'setProperty' && c.props[d.name]?.keyframes.length)
          push('invalid_param', `${d.label} tem pontos de animação: use setKeyframe para mudar um ponto, ou clearKeyframes antes de fixar um valor.`);
      }
      if (o.op === 'setKeyframe' && o.even !== undefined) {
        const d = isStr(o.prop) ? propDef(o.prop) : undefined;
        if (typeof o.even !== 'boolean') push('invalid_param', 'even (zoom constante junto com a curva) deve ser true ou false.');
        else if (o.even && (d?.rgb || d?.shape)) push('invalid_param', 'even (zoom constante) vale para números, como o Tamanho e a Posição.');
        else if (o.even && o.ease === 'hold') push('invalid_param', 'even (zoom constante) não combina com a curva hold.');
      }
      if (o.op === 'setKeyframe') {
        const existing = isStr(o.keyframeId) ? c.props[o.prop]?.keyframes.find((k) => k.id === o.keyframeId) : undefined;
        // Um ponto que já existe pode ter valor/suavização editados sem mexer no tempo.
        const unchangedT = !!existing && isNum(o.t) && Math.abs(existing.t - o.t) < EPS;
        if (!isNum(o.t) || (!unchangedT && (o.t < -EPS || o.t > c.duration + EPS)))
          push('out_of_range', `t (relativo ao clipe) deve ficar entre 0 e ${c.duration.toFixed(3)}s.`);
        if (o.keyframeId !== undefined && (!isStr(o.keyframeId) || !o.keyframeId)) push('invalid_param', 'keyframeId deve ser um texto.');
        checkEase(o.ease, o.curve, existing?.ease === 'custom' && !!existing.curve);
        checkGroup(o.group, false);
      }
      if (o.op === 'removeKeyframe' && !c.props[o.prop]?.keyframes.some((k) => k.id === o.keyframeId))
        push('target_not_found', `Ponto "${String(o.keyframeId)}" não existe.`);
      if (o.op === 'clearKeyframes') checkGroup(o.group, false);
      if (o.op === 'retimeGroup') {
        checkGroup(o.group, true);
        const has = Object.values(c.props).some((pp) => pp.keyframes.some((k) => k.group === o.group));
        if (isStr(o.group) && o.group && !has) push('target_not_found', `Grupo de animação "${o.group}" não existe.`);
        if (!isNum(o.start) || !isNum(o.duration) || o.start < -EPS || o.duration < MIN_GROUP_DURATION || o.start + o.duration > c.duration + EPS)
          push('out_of_range', `Intervalo deve caber no clipe (0 a ${c.duration.toFixed(3)}s) e durar pelo menos ${MIN_GROUP_DURATION}s.`);
      }
      if (o.op === 'animate') {
        const pr = ANIMATION_PRESETS.find((x) => x.name === o.preset);
        if (!pr) {
          push('invalid_param', `preset: ${ANIMATION_PRESETS.map((x) => x.name).join(', ')}.`);
          break;
        }
        if (c.kind === 'caption' && !CAPTION_PRESETS.includes(o.preset)) push('invalid_param', 'Legendas só aceitam fadeIn/fadeOut.');
        if (c.kind === 'audio') push('invalid_param', 'Música não tem animação pronta: use setKeyframe no volume, ou fadeIn/fadeOut no updateClip.');
        if (c.kind === 'effect') push('invalid_param', 'Efeito de vídeo não tem animação pronta: use setKeyframe na prop "amount" (a força, 0 a 100).');
        if (c.kind === 'camera' && pr.needs !== 'camera')
          push('invalid_param', `A câmera aceita ${ANIMATION_PRESETS.filter((x) => x.needs === 'camera').map((x) => x.name).join(', ')}.`);
        if (pr.needs === 'camera' && c.kind !== 'camera') push('invalid_param', `${o.preset} é da câmera (crie uma com addClip kind "camera").`);
        if (pr.needs === 'line' && !hasLook(c, 'drawTo')) push('invalid_param', `${o.preset} vale para uma linha ou forma com contorno: ponha antes com {"op":"updateClip","clipId":"${c.id}","set":${lookHint('drawTo')}}.`);
        if (pr.needs === 'mask' && !(isMaskKind(c.kind) && (c as Layer3DClip).mask))
          push('invalid_param', `${o.preset} é uma animação da máscara: ponha antes uma máscara ({"op":"setMask","clipId":"${c.id}","shape":"rect"}).`);
        if (pr.needs === '3d' && c.kind !== 'camera' && !(c as Layer3DClip).threeD)
          push('invalid_param', `${o.preset} é uma animação 3D: ligue antes o 3D da camada ({"op":"updateClip","clipId":"${c.id}","set":{"threeD":true}}).`);
        if (o.start !== undefined && (!isNum(o.start) || o.start < -EPS)) push('out_of_range', 'start deve ser um número ≥ 0.');
        if (o.duration !== undefined && (!isNum(o.duration) || o.duration <= 0)) push('out_of_range', 'duration deve ser > 0.');
        if (!e.length) {
          const r = animateRange(c, o);
          if (r.duration <= 0 || r.start < -EPS || r.end > c.duration + EPS)
            push('out_of_range', `A animação precisa caber no clipe (0 a ${c.duration.toFixed(3)}s, contados do início do clipe: start é relativo ao clipe).`);
        }
        checkEase(o.ease, o.curve);
        checkGroup(o.group, false);
      }
      break;
    }
    case 'updateTrack':
      if (!findTrack(p, o.trackId)) push('target_not_found', `Faixa "${String(o.trackId)}" não existe.`);
      else if (!isObj(o.set)) push('invalid_param', 'set deve ser um objeto.');
      else if (Object.keys(o.set).some((k) => !['hidden', 'locked', 'gainDb', 'muted'].includes(k))) push('invalid_param', 'set da faixa aceita só hidden, locked, gainDb e muted.');
      else if (['hidden', 'locked', 'muted'].some((k) => (o.set as Record<string, unknown>)[k] !== undefined && typeof (o.set as Record<string, unknown>)[k] !== 'boolean'))
        push('invalid_param', 'hidden, locked e muted devem ser true ou false.');
      else if (o.set.gainDb !== undefined && (!isNum(o.set.gainDb) || o.set.gainDb < GAIN_MIN_DB || o.set.gainDb > GAIN_MAX_DB)) push('out_of_range', 'gainDb vai de −60 a +12.');
      break;
    case 'setAudio':
      if (!isObj(o.set)) push('invalid_param', 'set deve ser um objeto.');
      else if (Object.keys(o.set).some((k) => !['masterDb', 'musicDb', 'voiceDb', 'soundsDb', 'crossfadeMs', 'voice', 'duck'].includes(k))) push('invalid_param', 'set do som aceita só masterDb, musicDb, voiceDb, soundsDb, crossfadeMs, voice e duck.');
      else {
        for (const k of ['masterDb', 'musicDb', 'voiceDb', 'soundsDb'] as const) if (o.set[k] !== undefined && (!isNum(o.set[k]) || o.set[k] < GAIN_MIN_DB || o.set[k] > GAIN_MAX_DB)) push('out_of_range', `${k} vai de −60 a +12.`);
        if (o.set.crossfadeMs !== undefined && (!isNum(o.set.crossfadeMs) || o.set.crossfadeMs < 0 || o.set.crossfadeMs > CROSSFADE_MAX_MS)) push('out_of_range', 'crossfadeMs vai de 0 a 150.');
        if (o.set.voice !== undefined) for (const m of voiceErrors(o.set.voice)) push('invalid_param', m);
        const dk = o.set.duck as Record<string, unknown> | undefined;
        if (dk !== undefined) {
          if (!isObj(dk) || Object.keys(dk).some((k) => !['on', 'depthDb'].includes(k))) push('invalid_param', 'duck aceita só on e depthDb.');
          else {
            if (dk.on !== undefined && typeof dk.on !== 'boolean') push('invalid_param', 'duck.on deve ser true ou false.');
            if (dk.depthDb !== undefined && (!isNum(dk.depthDb) || dk.depthDb < -24 || dk.depthDb > -3)) push('out_of_range', 'duck.depthDb vai de −24 a −3 dB.');
          }
        }
      }
      break;
    case 'setColor':
    case 'setClipColor': {
      if (o.op === 'setColor') {
        if (o.clipIds === 'all') {
          const videos = p.clips.filter((c) => c.kind === 'video');
          if (!videos.length) push('target_not_found', 'O projeto não tem vídeo.');
          else if (videos.every((c) => trackLocked(p, c))) push('locked', 'A faixa Vídeo está travada.');
        } else if (!Array.isArray(o.clipIds) || !o.clipIds.length || o.clipIds.some((id) => !isStr(id) || !id)) push('invalid_param', 'clipIds deve ser "all" ou uma lista de ids de vídeos.');
        else for (const id of o.clipIds) {
          const c = need(id);
          if (c && c.kind !== 'video') push('invalid_param', `A cor vale só para vídeo ("${id}" é ${c.kind}).`);
        }
        if (o.relative !== undefined && typeof o.relative !== 'boolean') push('invalid_param', 'relative deve ser true ou false.');
      } else {
        const c = need(o.clipId);
        if (c && c.kind !== 'video') push('invalid_param', `A cor vale só para vídeo ("${o.clipId}" é ${c.kind}).`);
      }
      validateColorFields(p, o, push, o.op === 'setColor' && o.relative === true);
      break;
    }
    case 'addLut': {
      const l = o.lut as Partial<LutItem> | undefined;
      if (!isObj(l) || !isStr(l.id) || !l.id || !isStr(l.name) || !isNum(l.size) || !latticeOk(l.size, l.data)) push('invalid_param', 'LUT precisa de id, nome, tamanho (2 a 64) e a grade em base64.');
      else if (p.luts?.some((x) => x.id === l.id) || isBuiltinLook(l.id)) push('invalid_param', `Já existe uma LUT "${l.id}".`);
      break;
    }
    case 'setTransition': {
      if ((o.clipId === undefined) === (o.at === undefined)) {
        push('invalid_param', 'Informe clipId (o vídeo de antes do corte) ou at (o tempo do corte em segundos), um dos dois.');
        break;
      }
      let a: Clip | undefined;
      if (o.at !== undefined) {
        if (!isNum(o.at) || o.at < 0) {
          push('invalid_param', 'at deve ser o tempo do corte (segundos da linha do tempo).');
          break;
        }
        a = seamNear(p, o.at);
        if (!a) {
          push('target_not_found', `Não há emenda entre dois vídeos perto de ${o.at.toFixed(2)}s (a emenda fica onde um vídeo termina e o seguinte começa).`);
          break;
        }
        if (trackLocked(p, a)) push('locked', 'A faixa Vídeo está travada.');
      } else {
        a = need(o.clipId);
        if (!a) break;
        if (a.kind !== 'video') {
          push('invalid_param', `A transição fica entre dois vídeos ("${o.clipId}" é ${a.kind}).`);
          break;
        }
      }
      const b = partnerOf(p, a as VideoClip);
      if (!b) {
        push('target_not_found', `Não há vídeo logo depois de "${a.id}": a transição fica na emenda entre dois vídeos seguidos.`);
        break;
      }
      if (o.type !== null && !isTransitionType(o.type)) {
        push('invalid_param', `type: ${TRANSITIONS.map((d) => d.id).join(', ')} (ou null para tirar).`);
        break;
      }
      if (o.type === null) {
        if (o.duration !== undefined || o.direction !== undefined) push('invalid_param', 'Para tirar a transição (type null), não mande duration nem direction.');
        break;
      }
      const max = maxTransitionDuration(a, b);
      if (o.duration !== undefined) {
        if (!isNum(o.duration) || o.duration < TRANSITION_MIN - EPS || o.duration > TRANSITION_MAX + EPS) push('out_of_range', `duration vai de ${TRANSITION_MIN} a ${TRANSITION_MAX} s.`);
        else if (o.duration > max + EPS)
          push('out_of_range', `Nesta emenda a transição dura no máximo ${max.toFixed(2)} s (cada vídeo cede no máximo metade dele).`);
      } else if (max < TRANSITION_MIN - EPS) push('out_of_range', `Os vídeos desta emenda são curtos demais para uma transição (mínimo ${TRANSITION_MIN} s).`);
      if (o.direction !== undefined) {
        if (!isDirection(o.direction)) push('invalid_param', `direction: ${DIRECTIONS.map((d) => d.id).join(', ')}.`);
        else if (transitionDef(o.type)!.turns && o.direction !== 'left' && o.direction !== 'right') push('invalid_param', 'direction do giro: right (horário) ou left (anti-horário).');
        else if (!transitionDef(o.type)!.directional)
          push('invalid_param', `direction só vale para ${TRANSITIONS.filter((d) => d.directional).map((d) => d.id).join(', ')}.`);
      }
      break;
    }
    case 'setMask': {
      const c = need(o.clipId);
      if (!c) break;
      if (!isMaskKind(c.kind)) {
        push('invalid_param', 'Máscara vale só para vídeo, título, imagem e forma (a legenda fica sempre inteira).');
        break;
      }
      const items = maskItems((c as Layer3DClip).mask);
      if (o.index !== undefined && (!Number.isInteger(o.index) || o.index < 0 || o.index >= MAX_MASKS)) {
        push('invalid_param', `index vai de 0 a ${MAX_MASKS - 1} (0 = a 1ª máscara).`);
        break;
      }
      const i = o.index ?? 0;
      if (o.remove !== undefined && o.remove !== true) push('invalid_param', 'remove deve ser true (ou omitido).');
      if (o.remove) {
        if (o.shape !== undefined || o.invert !== undefined || o.template !== undefined || o.set !== undefined || o.mode !== undefined || o.points !== undefined || o.person !== undefined || o.retouch !== undefined)
          push('invalid_param', 'remove tira a máscara: não mande outros campos junto.');
        if (!items.length) push('target_not_found', 'Este clipe não tem máscara.');
        else if (i >= items.length) push('target_not_found', `Este clipe tem ${items.length} máscara${items.length > 1 ? 's' : ''} (index de 0 a ${items.length - 1}).`);
        break;
      }
      if (i > items.length)
        push('invalid_param', items.length ? `Este clipe tem ${items.length} máscara${items.length > 1 ? 's' : ''}: index ${items.length} põe uma nova.` : 'Ponha antes a 1ª máscara (index 0).');
      if (o.shape !== undefined && o.points !== undefined && o.shape !== 'path') push('invalid_param', 'points só vale com shape "path" (ou sem shape).');
      validateMaskItem(
        { ...(o.shape !== undefined ? { shape: o.shape } : {}), ...(o.invert !== undefined ? { invert: o.invert } : {}), ...(o.mode !== undefined ? { mode: o.mode } : {}), ...(o.person !== undefined ? { person: o.person } : {}), ...(o.retouch !== undefined ? { retouch: o.retouch } : {}) },
        '',
        i > 0,
        items[i],
        push,
        true,
        c.kind,
      );
      if (o.points !== undefined) validatePoints(o.points, 'points', push);
      if (o.template !== undefined && !MASK_TEMPLATES.some((m) => m.id === o.template)) push('invalid_param', `template: ${MASK_TEMPLATES.map((m) => m.id).join(', ')}.`);
      if (o.set !== undefined) {
        if (!isObj(o.set)) push('invalid_param', 'set deve ser um objeto {maskX?, maskY?, maskW?, maskH?, maskRadius?, maskFeather?}.');
        else
          for (const [k, v] of Object.entries(o.set)) {
            const d = propDef(k);
            const gk = genericMaskProp(k);
            if (!isMaskProp(k) || !d || !gk || (k !== gk && maskIndexOfProp(k) !== i)) push('invalid_param', `set.${k} não existe (use ${MASK_PROPS.join(', ')}; index diz qual máscara).`);
            else if (!isNum(v)) push('invalid_param', `set.${k} deve ser um número.`);
            else if (v < d.min - EPS || v > d.max + EPS) push('out_of_range', `${k} vai de ${d.min} a ${d.max}.`);
          }
      }
      break;
    }
    case 'setMaskShape':
    case 'addMaskPoint':
    case 'densifyMask':
    case 'removeMaskPoint': {
      const c = need(o.clipId);
      if (!c) break;
      if (!isMaskKind(c.kind)) {
        push('invalid_param', 'Máscara vale só para vídeo, título, imagem e forma (a legenda fica sempre inteira).');
        break;
      }
      const items = maskItems((c as Layer3DClip).mask);
      if (o.index !== undefined && (!Number.isInteger(o.index) || o.index < 0 || o.index >= MAX_MASKS)) {
        push('invalid_param', `index vai de 0 a ${MAX_MASKS - 1} (0 = a 1ª máscara).`);
        break;
      }
      const i = o.index ?? 0;
      const it = items[i];
      const n = it?.shape === 'path' ? (it.points?.length ?? 0) : 0;
      if (o.op === 'setMaskShape') {
        if (!isNum(o.t) || o.t < -EPS || o.t > c.duration + EPS) push('out_of_range', `t (relativo ao clipe) deve ficar entre 0 e ${c.duration.toFixed(3)}s.`);
        if (i > items.length) push('invalid_param', items.length ? `Este clipe tem ${items.length} máscara${items.length > 1 ? 's' : ''}: index ${items.length} põe uma nova.` : 'Ponha antes a 1ª máscara (index 0).');
        if (!Array.isArray(o.points)) push('invalid_param', 'points deve ser a lista dos pontos da forma: [[x, y], ...] (em % da caixa da máscara).');
        else {
          validatePoints(o.points, 'points', push);
          if (n && o.points.length !== n) push('invalid_param', `points: a máscara ${i + 1} tem ${n} pontos; mande ${n} na mesma ordem (para pôr ou tirar ponto, addMaskPoint e removeMaskPoint; setMask com points recomeça a forma).`);
        }
        checkEase(o.ease, o.curve);
        break;
      }
      if (!n) {
        push('invalid_param', `A máscara ${i + 1} deste clipe não é por pontos: ponha antes {"op":"setMask","clipId":"${c.id}","index":${i},"points":[[x,y],...]}.`);
        break;
      }
      if (o.op === 'densifyMask') {
        if (!isNum(o.spacing) || o.spacing < 2 - EPS || o.spacing > 400 + EPS) push('out_of_range', 'spacing (px entre os pontos) vai de 2 a 400.');
        for (const k of ['from', 'to'] as const)
          if (o[k] !== undefined && (!Number.isInteger(o[k]) || o[k]! < 0 || o[k]! >= n)) push('invalid_param', `${k} é o número de um ponto, de 0 a ${n - 1}.`);
        if ((o.from === undefined) !== (o.to === undefined)) push('invalid_param', 'from e to vão juntos (os pontos do trecho); sem os dois, a borda inteira.');
        if (n >= MAX_MASK_POINTS) push('out_of_range', `A máscara já tem ${MAX_MASK_POINTS} pontos (o máximo).`);
        break;
      }
      if (o.op === 'addMaskPoint') {
        if (!Number.isInteger(o.after) || o.after < 0 || o.after >= n) push('invalid_param', `after vai de 0 a ${n - 1} (o ponto novo entra depois dele).`);
        if (!isNum(o.x) || !isNum(o.y)) push('invalid_param', 'x e y (em % da caixa da máscara) devem ser números.');
        if (o.t !== undefined && (!isNum(o.t) || o.t < -EPS || o.t > c.duration + EPS)) push('out_of_range', `t (relativo ao clipe) deve ficar entre 0 e ${c.duration.toFixed(3)}s.`);
        if (o.smooth !== undefined && typeof o.smooth !== 'boolean') push('invalid_param', 'smooth deve ser true ou false.');
        if (n >= MAX_MASK_POINTS) push('out_of_range', `A máscara já tem ${MAX_MASK_POINTS} pontos (o máximo).`);
      } else {
        if (!Number.isInteger(o.point) || o.point < 0 || o.point >= n) push('invalid_param', `point vai de 0 a ${n - 1}.`);
        if (n <= MIN_MASK_POINTS) push('out_of_range', `A máscara precisa de pelo menos ${MIN_MASK_POINTS} pontos.`);
      }
      break;
    }
    case 'setKeyframes': {
      const c = need(o.clipId);
      if (!c) break;
      if (!Array.isArray(o.keys) || !o.keys.length || o.keys.length > KEYS_MAX || !o.keys.every((k) => Array.isArray(k) && k.length === 2 && isNum(k[0]) && (isNum(k[1]) || (isStr(o.prop) && isRgbProp(o.prop))))) {
        push('invalid_param', `keys: de 1 a ${KEYS_MAX} pontos [segundos desde o começo do clipe, valor].`);
        break;
      }
      if (o.replace !== undefined && typeof o.replace !== 'boolean') push('invalid_param', 'replace deve ser true ou false.');
      if (isStr(o.prop) && isShapeProp(o.prop)) push('invalid_param', 'A forma da máscara não é um número: use setMaskShape em cada instante.');
      if (e.length) break;
      try {
        applyOps(p, keysOps(p, o));
      } catch (err) {
        if (!(err instanceof OpValidationError)) throw err;
        push(err.errors[0].code, err.errors[0].message);
      }
      break;
    }
    case 'swapMedia': {
      const c = need(o.clipId);
      if (!c) break;
      const m = p.media.find((x) => x.id === o.mediaId);
      if (c.kind !== 'video' && c.kind !== 'audio' && c.kind !== 'image') push('invalid_param', 'swapMedia vale para vídeo, imagem e áudio.');
      else if (!m) push('target_not_found', `Mídia "${String(o.mediaId)}" não existe.`);
      else if (!swapFits(c, m)) push('invalid_param', `Troque ${c.kind === 'image' ? 'uma imagem por outra imagem' : c.kind === 'video' ? 'um vídeo por outro vídeo' : 'um áudio por outro arquivo com som'}.`);
      else if (o.in !== undefined && (!isNum(o.in) || o.in < 0 || (c.kind !== 'image' && o.in > m.duration - MIN_DURATION))) push('out_of_range', `in vai de 0 a ${(m.duration - MIN_DURATION).toFixed(2)} s neste arquivo.`);
      for (const k of ['whole', 'push'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') push('invalid_param', `${k} deve ser true ou false.`);
      if (o.whole && (c.kind === 'image' || isFrozen(c))) push('invalid_param', 'whole vale para vídeo e áudio.');
      else if (o.push && !o.whole) push('invalid_param', 'push vale junto com whole:true (o clipe com a duração do arquivo novo).');
      break;
    }
    case 'followShape': {
      const c = need(o.clipId);
      if (!c) break;
      if (o.time !== undefined && !isNum(o.time)) push('invalid_param', 'time deve ser um número (segundos da linha do tempo).');
      if (o.tolerance !== undefined && (!isNum(o.tolerance) || o.tolerance < 0.05 || o.tolerance > FOLLOW_TOLERANCE_MAX)) push('out_of_range', `tolerance vai de 0.05 a ${FOLLOW_TOLERANCE_MAX} px.`);
      if (e.length) break;
      const plan = shapeFollow(p, o);
      if ('error' in plan) push('invalid_param', plan.error);
      break;
    }
    case 'followEdge': {
      const tr = isStr(o.edgeTrackId) ? edgeTrackStore.get(o.edgeTrackId) : undefined;
      if (!tr) {
        push('target_not_found', `Borda seguida "${String(o.edgeTrackId)}" não encontrada: siga a borda de novo (track_mask_edge).`);
        break;
      }
      const c = need(tr.clipId);
      if (!c) break;
      const it = maskItems((c as Layer3DClip).mask)[tr.index];
      if (it?.shape !== 'path' || it.points?.length !== tr.count)
        push('invalid_param', `A máscara ${tr.index + 1} mudou de pontos depois de seguir a borda (tinha ${tr.count}): siga a borda de novo.`);
      if (o.tolerance !== undefined && (!isNum(o.tolerance) || o.tolerance < 0.05 - EPS || o.tolerance > 10 + EPS)) push('out_of_range', 'tolerance (px) vai de 0,05 a 10.');
      if (tr.frames.some((f) => f.t > c.duration + 1e-3)) push('invalid_param', 'O clipe ficou mais curto que o trecho seguido: siga a borda de novo.');
      break;
    }
    case 'setEdgeEdit':
    case 'removeEdgeEdit': {
      const c = need(o.clipId);
      if (!c) break;
      if (o.index !== undefined && (!Number.isInteger(o.index) || o.index < 0 || o.index >= MAX_MASKS)) {
        push('invalid_param', `index vai de 0 a ${MAX_MASKS - 1} (0 = a 1ª máscara).`);
        break;
      }
      const i = o.index ?? 0;
      const it = maskItems((c as Layer3DClip).mask)[i];
      const n = it?.shape === 'path' ? (it.points?.length ?? 0) : 0;
      if (!n) {
        push('invalid_param', `O ajuste da borda vale só numa máscara por pontos: a máscara ${i + 1} deste clipe não é (ponha antes setMask com points).`);
        break;
      }
      const edits = it!.edits ?? [];
      if (o.op === 'removeEdgeEdit') {
        if (o.all !== undefined && o.all !== true) push('invalid_param', 'all deve ser true (ou omitido).');
        if (!o.all && !isStr(o.id)) push('invalid_param', 'Passe id (o ajuste a tirar) ou all:true (todos).');
        else if (!o.all && !edits.some((e) => e.id === o.id)) push('target_not_found', `A máscara ${i + 1} não tem o ajuste "${String(o.id)}".`);
        break;
      }
      const e = o.edit as Record<string, unknown> | undefined;
      if (!isObj(e)) {
        push('invalid_param', 'edit deve ser {"at","push"?,"soft"?,"span"?,"blend"?,"from"?,"to"?,"fade"?,"id"?}.');
        break;
      }
      for (const k of Object.keys(e))
        if (!['id', 'at', 'x', 'y', 'time', 'span', 'blend', 'push', 'soft', 'from', 'to', 'fade'].includes(k))
          push('invalid_param', `edit.${k} não existe (use at ou x/y/time, push, soft, span, blend, from, to, fade e id).`);
      const cur = isStr(e.id) ? edits.find((x) => x.id === e.id) : undefined;
      if (e.id !== undefined && !isStr(e.id)) push('invalid_param', 'edit.id deve ser um texto.');
      if (!cur && edits.length >= EDGE_EDIT_MAX) push('out_of_range', `A máscara já tem ${EDGE_EDIT_MAX} ajustes da borda (o máximo): junte ou tire alguns.`);
      const byXY = e.x !== undefined || e.y !== undefined || e.time !== undefined;
      if (byXY) {
        // O lugar pela tela: x/y em % do quadro, no instante time (s da linha do tempo).
        if (e.at !== undefined) push('invalid_param', 'Mande at OU x/y (o lugar na tela), não os dois.');
        else if (!isNum(e.x) || !isNum(e.y)) push('invalid_param', 'edit.x e edit.y (% do quadro, 0,0 = canto de cima à esquerda) vão juntos.');
        else if (e.time !== undefined && !isNum(e.time)) push('invalid_param', 'edit.time (s da linha do tempo) deve ser um número.');
        else {
          const when = edgeXYTime(c, e);
          if (when < c.start - EPS || when > c.start + c.duration + EPS) push('out_of_range', `edit.time (${round(when)} s) fica fora do clipe (${round(c.start)} a ${round(c.start + c.duration)} s da linha do tempo).`);
          else {
            const q = edgePlaceAt(p, c, i, when, e.x as number, e.y as number);
            if ('error' in q) push('invalid_param', q.error);
            else if (q.dist > EDGE_XY_NEAR) push('out_of_range', `O ponto (${e.x}%, ${e.y}%) fica a ${q.dist} px da borda da máscara em ${round(when)} s: mande um ponto em cima da borda (até ${EDGE_XY_NEAR} px).`);
          }
        }
      } else if (!cur && e.at === undefined) push('invalid_param', `edit.at (o lugar no contorno: ponto + fração, de 0 a ${n}) ou edit.x/edit.y (o lugar na tela) é obrigatório num ajuste novo.`);
      const num = (k: string, a: number, b: number, what: string) => {
        if (e[k] === undefined) return;
        if (!isNum(e[k])) push('invalid_param', `edit.${k} deve ser um número.`);
        else if ((e[k] as number) < a - EPS || (e[k] as number) > b + EPS) push('out_of_range', `edit.${k} (${what}) vai de ${a} a ${b}.`);
      };
      num('at', 0, n, 'lugar no contorno: o ponto mais a fração do lado');
      num('push', -EDGE_PUSH_MAX, EDGE_PUSH_MAX, 'px do vídeo final; + cresce a máscara, − encolhe');
      num('soft', 0, EDGE_SOFT_MAX, 'px do vídeo final de borda suave só ali');
      num('span', 0, EDGE_SPAN_MAX, 'px do vídeo final de meia largura ao longo do contorno');
      num('blend', EDGE_BLEND_MIN, EDGE_BLEND_MAX, 'px em que a força cai');
      num('fade', 0, 10, 's de entrada e saída');
      const from = e.from ?? cur?.from;
      const to = e.to ?? cur?.to;
      if ((e.from === null) !== (e.to === null)) push('invalid_param', 'Para valer no clipe todo, mande from e to null juntos.');
      else if (e.from !== null) {
        if ((from === undefined) !== (to === undefined)) push('invalid_param', 'from e to vão juntos (s do clipe); sem os dois, vale no clipe todo.');
        else if (from !== undefined) {
          if (!isNum(from) || !isNum(to)) push('invalid_param', 'from e to devem ser números (s do clipe).');
          else if (from < -EPS || to > c.duration + EPS || to < from - EPS) push('out_of_range', `from e to (s do clipe) ficam entre 0 e ${c.duration.toFixed(3)}, com to ≥ from.`);
        }
      }
      const push0 = e.push ?? cur?.push ?? 0;
      const soft0 = e.soft ?? cur?.soft ?? 0;
      if (isNum(push0) && isNum(soft0) && !push0 && !soft0) push('invalid_param', 'O ajuste precisa de push (empurrar a borda) ou soft (suavizar): com os dois em 0 ele não faz nada (para tirar, removeEdgeEdit).');
      break;
    }
    case 'setMatte': {
      const c = need(o.clipId);
      if (!c) break;
      if (o.remove !== undefined && o.remove !== true) push('invalid_param', 'remove deve ser true (ou omitido).');
      if (o.remove) {
        if (o.source !== undefined || o.mode !== undefined || o.invert !== undefined) push('invalid_param', 'remove tira o recorte: não mande outros campos junto.');
        if (!(c as Layer3DClip).matte) push('target_not_found', 'Este clipe não tem recorte por outra camada.');
        break;
      }
      const cur = (c as Layer3DClip).matte;
      if (o.source === undefined && !cur) {
        push('invalid_param', 'source é o id da camada que recorta (vídeo, título, imagem ou forma).');
        break;
      }
      const mode = o.mode ?? cur?.mode;
      // Trocar para o modo pessoa deixa o inverter de antes para trás (ele não vale lá).
      const invert = o.invert ?? (mode === 'person' ? undefined : cur?.invert);
      validateMatte(p, c, { clipId: o.source ?? cur!.clipId, ...(mode !== undefined ? { mode } : {}), ...(invert !== undefined ? { invert } : {}) }, push);
      break;
    }
    case 'followTrack': {
      const c = need(o.clipId);
      if (!c) break;
      if (c.kind !== 'video') {
        push('invalid_param', 'clipId é o vídeo em que o objeto foi rastreado.');
        break;
      }
      const tr = isStr(o.trackId) ? trackStore.get(o.trackId) : undefined;
      if (!tr) {
        push('target_not_found', `Rastreio "${String(o.trackId)}" não encontrado: rastreie de novo (track_object).`);
        break;
      }
      if (tr.mediaId !== c.mediaId) {
        push('invalid_param', 'Este rastreio foi feito em outro vídeo.');
        break;
      }
      if (!isStr(o.target) || !o.target) {
        push('invalid_param', 'target: "mask" (a máscara do vídeo) ou o id de um título, imagem ou forma.');
        break;
      }
      if (o.target === 'mask') {
        if (!(c as { mask?: ClipMask }).mask) push('invalid_param', `O vídeo não tem máscara: ponha uma antes ({"op":"setMask","clipId":"${c.id}","template":"circle"}).`);
        else if (is3D(c)) push('invalid_param', 'Com o 3D ligado, a máscara não segue o objeto (desligue o 3D do vídeo).');
      } else {
        const l = findClip(p, o.target);
        if (!l) push('target_not_found', `Camada ${o.target} não encontrada.`);
        else if (!(l.kind === 'title' || l.kind === 'image' || l.kind === 'shape')) push('invalid_param', 'Só título, imagem ou forma seguem o objeto (ou "mask").');
        else if (l.start >= c.start + c.duration - EPS || l.start + l.duration <= c.start + EPS) push('invalid_param', 'A camada não aparece junto com o vídeo.');
        else if (is3D(l)) push('invalid_param', 'Uma camada 3D não segue o objeto: desligue o 3D dela.');
      }
      if (o.size !== undefined && typeof o.size !== 'boolean') push('invalid_param', 'size deve ser true ou false.');
      else if (o.size && o.target === 'mask') push('invalid_param', 'size vale só para uma camada (a máscara segue só a posição).');
      if (o.tolerance !== undefined && (!isNum(o.tolerance) || o.tolerance < FOLLOW_TOLERANCE_MIN || o.tolerance > FOLLOW_TOLERANCE_MAX))
        push('out_of_range', `tolerance vai de ${FOLLOW_TOLERANCE_MIN} a ${FOLLOW_TOLERANCE_MAX} px.`);
      if (!e.length && !followOps(p, c, tr, o.target, { size: o.size, tolerance: o.tolerance }).length) push('invalid_param', 'O rastreio não cobre o trecho em que a camada aparece.');
      break;
    }
    case 'setGlue': {
      const c = need(o.clipId);
      if (!c) break;
      if (!isGlueKind(c)) push('invalid_param', 'Só título, imagem ou forma se prendem no 3D do vídeo.');
      else if (o.glue !== null && !normalizeGlue(o.glue)) push('invalid_param', 'glue inválido.');
      else if (o.glue !== null && !is3D(c)) push('invalid_param', 'Ligue o 3D da camada antes.');
      break;
    }
    case 'setPin': {
      const c = need(o.clipId);
      if (!c) break;
      if (!isGlueKind(c)) push('invalid_param', 'Só título, imagem, forma ou grupo se prende num ponto do vídeo.');
      else if (o.pin !== null && !normalizePin(o.pin)) push('invalid_param', 'pin inválido.');
      break;
    }
    case 'setWordStarts': {
      const m = p.media.find((x) => x.id === o.mediaId);
      if (!m || !m.hasAudio) push('target_not_found', `A mídia "${String(o.mediaId)}" não existe ou não tem som.`);
      else if (o.words !== null && !normalizeBeats(o.words, m.duration)) push('invalid_param', 'words: a lista de onde começa cada palavra (segundos do arquivo), ou null para tirar.');
      break;
    }
    case 'setBeats': {
      const m = p.media.find((x) => x.id === o.mediaId);
      if (!m || !m.hasAudio) push('target_not_found', `A mídia "${String(o.mediaId)}" não existe ou não tem som.`);
      else if (o.beats !== null && !normalizeBeats(o.beats, m.duration)) push('invalid_param', 'beats: a lista dos tempos das batidas (segundos do arquivo), ou null para tirar.');
      else if (o.force !== undefined && (!Array.isArray(o.force) || o.force.some((v) => !isNum(v) || v < 0 || v > 1))) push('invalid_param', 'force: a força de cada batida, de 0 a 1, uma para cada tempo de beats.');
      break;
    }
    case 'setPaint':
    case 'setErase':
      need(o.clipId);
      break;
    case 'erase': {
      if (!need(o.clipId)) break;
      for (const k of ['at', 'to'] as const) if (o[k] !== undefined && !isNum(o[k])) push('invalid_param', `${k} deve ser um número (segundos da linha do tempo).`);
      if (o.soft !== undefined && (!isNum(o.soft) || o.soft < 0 || o.soft > ERASE_SOFT_MAX)) push('out_of_range', `soft (a emenda macia, em milésimos da altura do vídeo) vai de 0 a ${ERASE_SOFT_MAX}.`);
      if (o.area !== undefined && (!Array.isArray(o.area) || o.area.length < 2 || o.area.length > ERASE_POINTS_MAX || !o.area.every((q) => Array.isArray(q) && q.length === 2 && q.every(isNum)))) push('invalid_param', `area deve ser [[x, y], [x, y]] (2 cantos) ou o contorno com 3 a ${ERASE_POINTS_MAX} pontos, em px do projeto.`);
      for (const k of ['off', 'remove'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') push('invalid_param', `${k} deve ser true ou false.`);
      if (e.length) break;
      const plan = planErase(p, o, 'novo');
      if ('error' in plan) push('invalid_param', plan.error);
      break;
    }
    case 'paintCutout': {
      if (!need(o.clipId)) break;
      for (const k of ['time', 'from', 'to'] as const) if (o[k] !== undefined && !(o[k] === null && k !== 'time') && !isNum(o[k])) push('invalid_param', `${k} deve ser um número (segundos da linha do tempo).`);
      if (o.mode !== undefined && o.mode !== 'person' && o.mode !== 'back') push('invalid_param', 'mode deve ser "person" (é pessoa) ou "back" (é fundo).');
      if (o.size !== undefined && (!isNum(o.size) || o.size < 1 || o.size > 600)) push('out_of_range', 'size (px do vídeo final) vai de 1 a 600.');
      if (o.soft !== undefined && (!isNum(o.soft) || o.soft < 0 || o.soft > 100)) push('out_of_range', 'soft vai de 0 a 100.');
      if (o.pick !== undefined && o.pick !== null && !(typeof o.pick === 'object' && typeof o.pick.color === 'string' && /^#[0-9a-f]{6}$/i.test(o.pick.color) && (o.pick.tol === undefined || (isNum(o.pick.tol) && o.pick.tol >= 1 && o.pick.tol <= 100)))) push('invalid_param', 'pick deve ser {"color":"#rrggbb","tol"?: 1 a 100} (só esta cor debaixo do traço) ou null (o traço todo).');
      if (o.points !== undefined && (!Array.isArray(o.points) || !o.points.every((q) => Array.isArray(q) && q.length === 2 && q.every(isNum)))) push('invalid_param', 'points deve ser [[x, y], ...] em px do projeto.');
      if (o.remove !== undefined && typeof o.remove !== 'boolean') push('invalid_param', 'remove deve ser true ou false.');
      if (e.length) break;
      const plan = planPaint(p, o, 'novo');
      if ('error' in plan) push('invalid_param', plan.error);
      break;
    }
    case 'pin': {
      const c = need(o.clipId);
      if (!c) break;
      const block = pinBlock(p, c);
      if (block) {
        push('invalid_param', block);
        break;
      }
      for (const k of ['clear', 'remove', 'keyframes'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') push('invalid_param', `${k} deve ser true ou false.`);
      if (o.time !== undefined && !isNum(o.time)) push('invalid_param', 'time deve ser um número (segundos da linha do tempo).');
      if (o.tolerance !== undefined && (!isNum(o.tolerance) || o.tolerance < 0.05 || o.tolerance > FOLLOW_TOLERANCE_MAX)) push('out_of_range', `tolerance vai de 0.05 a ${FOLLOW_TOLERANCE_MAX} px.`);
      if (o.remove) {
        if (!(c as Layer3DClip).pin) push('target_not_found', 'Esta camada não está presa num ponto do vídeo.');
        break;
      }
      if (o.keyframes) push('invalid_param', 'keyframes vale com remove: true (solta e grava o caminho).');
      for (const k of ['size', 'turn', 'smooth'] as const) if (o[k] !== undefined && (!isNum(o[k]) || o[k] < 0 || o[k] > 100)) push('out_of_range', `${k} vai de 0 a 100.`);
      for (const k of ['from', 'to'] as const) if (o[k] !== undefined && o[k] !== null && !isNum(o[k])) push('invalid_param', `${k} deve ser um número (segundos da linha do tempo) ou null.`);
      if (o.at !== undefined && (!Array.isArray(o.at) || o.at.length !== 2 || !o.at.every(isNum))) push('invalid_param', 'at deve ser [x, y] em px do projeto.');
      if (o.fix !== undefined && o.fix !== null && (!isObj(o.fix) || ![o.fix.time, o.fix.dx, o.fix.dy].every(isNum))) push('invalid_param', 'fix deve ser {time, dx, dy} (ou null para apagar as correções).');
      if (e.length) break;
      const plan = planPin(p, o);
      if ('error' in plan) push('invalid_param', plan.error);
      break;
    }
    case 'matchLayer': {
      if (!need(o.clipId)) break;
      if (!isStr(o.to) || !o.to) push('invalid_param', 'to: "frame" (a tela cheia) ou o id da outra camada.');
      if (!isNum(o.at)) push('invalid_param', 'at: quando a animação começa (segundos da linha do tempo).');
      for (const k of ['duration', 'motionBlur'] as const) {
        const [lo, hi] = MATCH_LIMITS[k];
        if (o[k] !== undefined && (!isNum(o[k]) || o[k]! < lo || o[k]! > hi)) push('out_of_range', `${k} vai de ${lo} a ${hi}.`);
      }
      for (const k of ['reverse', 'corners', 'turn', 'hideOther'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') push('invalid_param', `${k} deve ser true ou false.`);
      checkEase(o.ease, o.curve);
      if (e.length) break;
      const plan = planMatch(p, o);
      if ('error' in plan) push('invalid_param', plan.error);
      break;
    }
    case 'sceneZoom':
    case 'cutZoom': {
      const c = need(o.clipId);
      if (!c) break;
      const size = (k: string, v: unknown, lo: number, hi: number) => v !== undefined && (!isNum(v) || v < lo || v > hi) && push('out_of_range', `${k} vai de ${lo} a ${hi}.`);
      if (o.at !== undefined && (!Array.isArray(o.at) || o.at.length !== 2 || !o.at.every(isNum))) push('invalid_param', 'at deve ser [x, y] em px do projeto.');
      for (const k of ['carry', 'remove'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') push('invalid_param', `${k} deve ser true ou false.`);
      if (o.op === 'sceneZoom') {
        size('from', o.from, 0.05, 10);
        size('to', o.to, 0.05, 10);
        for (const k of ['start', 'end', 'time'] as const) if (o[k] !== undefined && !isNum(o[k])) push('invalid_param', `${k} deve ser um número (segundos da linha do tempo).`);
        for (const k of ['center', 'bars'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') push('invalid_param', `${k} deve ser true ou false.`);
        checkEase(o.ease, o.curve);
      } else {
        if (o.dir !== undefined && o.dir !== 'in' && o.dir !== 'out') push('invalid_param', 'dir: in (aproximar) ou out (afastar).');
        size('zoom', o.zoom, 1.01, CUT_ZOOM_MAX);
        size('zoomAfter', o.zoomAfter, 1.01, CUT_ZOOM_MAX);
        size('before', o.before, 0.05, 5);
        size('after', o.after, 0.05, 5);
      }
      if (e.length) break;
      const plan = o.op === 'sceneZoom' ? planSceneZoom(p, o) : planCutZoom(p, o);
      if ('error' in plan) push('invalid_param', plan.error);
      break;
    }
    case 'group': {
      if (!Array.isArray(o.clipIds) || !o.clipIds.length || !o.clipIds.every(isStr) || new Set(o.clipIds).size < o.clipIds.length) {
        push('invalid_param', 'clipIds deve ser uma lista de ids, sem repetir.');
        break;
      }
      if (o.clipIds.map((id) => need(id)).includes(undefined as never)) break;
      if (e.length) break;
      if (o.id !== undefined && (!isStr(o.id) || !o.id || findClip(p, o.id))) push('invalid_param', 'id deve ser um id novo.');
      if (o.name !== undefined && !isStr(o.name)) push('invalid_param', 'name deve ser texto.');
      const block = groupBlock(p, o.clipIds);
      if (block) push('invalid_param', block);
      break;
    }
    case 'ungroup': {
      const c = need(o.clipId);
      if (c && !isGroup(c)) push('invalid_param', 'Esta camada não é um grupo.');
      break;
    }
    case 'setGroupLook': {
      const c = need(o.clipId);
      if (!c) break;
      if (c.kind !== 'shape' || !c.group) {
        push('invalid_param', 'Esta camada não é um grupo.');
        break;
      }
      for (const k of Object.keys(o)) if (!['op', 'clipId', 'clipBy', 'restore', 'sound', 'together'].includes(k)) push('invalid_param', `Campo desconhecido: ${k} (use clipBy, sound, together e restore).`);
      if (o.together !== undefined && typeof o.together !== 'boolean') push('invalid_param', 'together deve ser true (as camadas do grupo ficam seguidas na ordem) ou false.');
      if (o.sound !== undefined && o.sound !== null && !readGroupSound(o.sound)) push('invalid_param', `sound: {"id","volume"?(dB)} com um dos sons prontos (${READY_SOUNDS.map((x) => x.id).join(', ')}), ou null.`);
      if (o.clipBy === undefined && o.restore === undefined && o.sound === undefined && o.together === undefined) push('invalid_param', 'Diga o que mudar: clipBy (o id de uma forma de dentro do grupo, ou null), sound, together ou restore ("on" ou "drop").');
      if (o.clipBy !== undefined && o.clipBy !== null) {
        const by = isStr(o.clipBy) ? findClip(p, o.clipBy) : undefined;
        if (!by) push('target_not_found', `Camada "${String(o.clipBy)}" não existe.`);
        else if (by.kind !== 'shape' || isGroup(by)) push('invalid_param', 'Recortar pela forma: clipBy é uma forma (retângulo, elipse ou desenho) de dentro do grupo.');
        else if (!groupMembers(p, c.id).some((m) => m.id === by.id)) push('invalid_param', `A forma "${by.id}" não está dentro deste grupo: ponha a forma no grupo antes.`);
      }
      if (o.restore !== undefined) {
        if (o.restore !== 'on' && o.restore !== 'drop') push('invalid_param', 'restore: "on" (liga o que estava guardado no grupo) ou "drop" (apaga).');
        else if (!c.group.unused) push('target_not_found', 'Este grupo não tem nada guardado de antes.');
      }
      break;
    }
    case 'simplifyKeyframes': {
      const c = need(o.clipId);
      if (!c) break;
      if (o.props !== undefined && (!Array.isArray(o.props) || !o.props.every((k) => isStr(k) && propDef(k)?.kinds.includes(c.kind)))) push('invalid_param', 'props deve ser uma lista de propriedades desta camada.');
      if (o.tolerance !== undefined && (!isNum(o.tolerance) || o.tolerance < 0.05 || o.tolerance > FOLLOW_TOLERANCE_MAX)) push('out_of_range', `tolerance vai de 0.05 a ${FOLLOW_TOLERANCE_MAX} px.`);
      if (o.smooth !== undefined && (!isNum(o.smooth) || o.smooth < 0 || o.smooth > 100)) push('out_of_range', 'smooth vai de 0 a 100.');
      if (!e.length && !(o.props ?? SMOOTH_PROPS).some((k) => (c.props[k]?.keyframes.length ?? 0) > 2)) push('invalid_param', 'Não há keyframes para simplificar (são precisos 3 ou mais numa propriedade).');
      break;
    }
    case 'offsetProperty': {
      const c = need(o.clipId);
      if (!c) break;
      const d = propDef(o.prop);
      if (!d || !d.kinds.includes(c.kind)) push('invalid_param', `Propriedade "${String(o.prop)}" não existe nesta camada.`);
      if (!isNum(o.by)) push('invalid_param', 'by deve ser um número.');
      if (d?.rgb) push('invalid_param', 'offsetProperty não vale para cor.');
      if (d?.look && !hasLook(c, d.name)) push('invalid_param', `${d.label}: ligue antes com {"op":"updateClip","clipId":"${c.id}","set":${lookHint(d.name)}}.`);
      break;
    }
    case 'glue3d': {
      const c = need(o.clipId);
      if (!c) break;
      if (!isGlueKind(c)) {
        push('invalid_param', 'Só título, imagem ou forma se prendem no 3D do vídeo.');
        break;
      }
      if (o.remove !== undefined) {
        if (o.remove !== true) push('invalid_param', 'remove deve ser true (ou omitido).');
        else if (Object.keys(o).length > 3) push('invalid_param', 'remove solta a camada: não mande outros campos junto.');
        else if (!c.glue) push('target_not_found', 'Esta camada não está presa no 3D do vídeo.');
        break;
      }
      for (const k of ['turn', 'size'] as const) if (o[k] !== undefined && (!isNum(o[k]) || o[k] < 0 || o[k] > 100)) push('out_of_range', `${k} vai de 0 a 100 (100 = acompanha o objeto de verdade).`);
      for (const k of ['x', 'y', 'scale'] as const) {
        const d = propDef(k)!;
        if (o[k] !== undefined && (!isNum(o[k]) || o[k] < d.min || o[k] > d.max)) push('out_of_range', `${k} vai de ${d.min} a ${d.max}.`);
      }
      if (o.inside !== undefined && o.inside !== null && (!isObj(o.inside) || Object.entries(o.inside).some(([k, v]) => !['radius', 'feather'].includes(k) || !isNum(v) || v < 0)))
        push('invalid_param', 'inside deve ser {"radius"?,"feather"?} em px (ou null para aparecer inteira).');
      if (o.box !== undefined && !(Array.isArray(o.box) && o.box.length === 4 && o.box.every(isNum) && o.box[2] - o.box[0] >= 1 && o.box[3] - o.box[1] >= 1))
        push('invalid_param', 'box: [esquerda, topo, direita, pé] em px a partir do meio da camada (y para baixo).');
      if (o.box !== undefined && o.marks !== undefined) push('invalid_param', 'box vai com os cantos prontos (load_corners), sem marks.');
      if (o.marks !== undefined && !(Array.isArray(o.marks) && o.marks.length > 0 && o.marks.length <= 24 && o.marks.every((m) => isObj(m) && isNum(m.time) && Array.isArray(m.points) && m.points.every((q) => Array.isArray(q) && q.length === 2 && q.every(isNum)))))
        push('invalid_param', 'marks: [{"time": s da linha do tempo, "points": [[x, y], ...]}] em px do projeto a partir do canto de cima à esquerda (1 ponto, 2 da linha ou 4 cantos).');
      if (e.length) break;
      const plan = planGlueOp(p, o);
      if ('error' in plan) push('invalid_param', plan.error);
      else if (o.fill !== undefined && (o.fill !== true || plan.glue.spots.length !== 4)) push('invalid_param', 'fill: true preenche a superfície dos 4 cantos: marque os 4 cantos (ou não mande fill).');
      else if (o.fill && (o.x !== undefined || o.y !== undefined || o.scale !== undefined)) push('invalid_param', 'fill já dá x, y e scale: mande um ou outro.');
      break;
    }
    case 'freezeFrame': {
      if (!isNum(o.at) || o.at < 0) {
        push('invalid_param', 'at deve ser um número ≥ 0 (segundos da linha do tempo).');
        break;
      }
      if (o.duration !== undefined && (!isNum(o.duration) || o.duration < 0.1 || o.duration > FREEZE_MAX)) push('out_of_range', `duration vai de 0,1 a ${FREEZE_MAX} s.`);
      if (o.push !== undefined && typeof o.push !== 'boolean') push('invalid_param', 'push deve ser true (o resto anda, o padrão) ou false (congela no lugar, sem empurrar nada).');
      if (o.push === false) {
        // No lugar: o quadro parado cobre o próprio vídeo, então tem de caber no que resta dele.
        const c = freezeTarget(p, o.at, o.clipId);
        const left = c ? round(c.start + c.duration - o.at) : 0;
        if (c && left < MIN_DURATION) push('out_of_range', 'Sem empurrar, o quadro parado fica por cima do próprio vídeo: a agulha tem de estar antes do fim dele.');
        else if (c && isNum(o.duration) && o.duration > left + EPS) push('out_of_range', `Sem empurrar, o quadro parado cabe em até ${left} s (o que resta do vídeo depois de ${o.at}s). Mande duration menor, ou push: true.`);
      }
      if (o.clipId !== undefined) {
        const c = need(o.clipId);
        if (c && c.kind !== 'video') push('invalid_param', 'Só vídeo congela (clipId de um vídeo).');
        else if (c && !freezeTarget(p, o.at, c.id)) push('out_of_range', `O vídeo "${c.id}" não aparece em ${o.at}s (vai de ${c.start} a ${round(c.start + c.duration)}s).`);
      } else if (!freezeTarget(p, o.at)) push('target_not_found', `Nenhum vídeo aparece em ${o.at}s para congelar.`);
      else {
        const c = freezeTarget(p, o.at)!;
        if (trackLocked(p, c)) push('locked', 'A faixa do vídeo está travada.');
      }
      break;
    }
    case 'insertFreeze': {
      const c = need(o.clipId);
      if (!c) break;
      if (c.kind !== 'video') push('invalid_param', 'insertFreeze vale só para vídeo.');
      if (!isNum(o.t) || o.t < -EPS || o.t > c.duration + EPS) push('out_of_range', `t (relativo ao clipe) fica entre 0 e ${c.duration.toFixed(3)}s.`);
      if (!isNum(o.start) || o.start < 0) push('out_of_range', 'start deve ser um número ≥ 0.');
      if (!isNum(o.duration) || o.duration < MIN_DURATION || o.duration > FREEZE_MAX) push('out_of_range', `duration vai de ${MIN_DURATION} a ${FREEZE_MAX} s.`);
      if (!isStr(o.newId) || !o.newId.trim()) push('invalid_param', 'newId deve ser um texto.');
      else if (findClip(p, o.newId)) push('invalid_param', `Já existe um clipe "${o.newId}".`);
      break;
    }
    case 'pasteClips': {
      if (!Array.isArray(o.clips) || !o.clips.length || o.clips.length > PASTE_MAX) {
        push('invalid_param', `clips deve ser uma lista de 1 a ${PASTE_MAX} clipes copiados.`);
        break;
      }
      if (o.media !== undefined && (!Array.isArray(o.media) || !o.media.every((m) => isObj(m) && isStr(m.id) && isStr(m.path) && isNum(m.duration)))) {
        push('invalid_param', 'media deve ser a lista das mídias dos clipes copiados.');
        break;
      }
      const full = withPastedMedia(p, o.media);
      if (!isNum(o.at) || o.at < 0) push('invalid_param', 'at deve ser um número ≥ 0.');
      for (const raw of o.clips) {
        const why = pastedClipError(full, raw);
        if (why) {
          push('invalid_param', why);
          break;
        }
      }
      break;
    }
    case 'insertClip': {
      const why = pastedClipError(p, o.clip);
      if (why) push('invalid_param', why);
      else if (findClip(p, (o.clip as { id: string }).id)) push('invalid_param', `Já existe um clipe "${(o.clip as { id: string }).id}".`);
      else {
        const tr = findTrack(p, pastedClip(p, o.clip).trackId);
        if (tr?.locked) push('locked', `A faixa "${tr.name}" está travada.`);
      }
      break;
    }
    case 'detachAudio': {
      const c = need(o.clipId);
      if (!c) break;
      if (c.kind !== 'video') push('invalid_param', 'Só um vídeo tem o áudio para separar.');
      else if (c.freeze) push('invalid_param', 'O quadro parado não tem som.');
      else if (c.detachedAudio) push('invalid_param', 'O áudio deste vídeo já foi separado (está na faixa Áudio).');
      else if (!p.media.find((m) => m.id === c.mediaId)?.hasAudio) push('invalid_param', 'Este vídeo não tem som.');
      const voice = p.tracks.find((t) => t.kind === 'voice');
      if (!voice) push('target_not_found', 'Não há faixa Áudio neste projeto.');
      else if (voice.locked) push('locked', `A faixa "${voice.name}" está travada.`);
      if (o.newId !== undefined && (!isStr(o.newId) || !o.newId.trim())) push('invalid_param', 'newId deve ser um texto.');
      else if (o.newId && findClip(p, o.newId)) push('invalid_param', `Já existe um clipe "${o.newId}".`);
      break;
    }
    case 'pasteEffects': {
      const c = need(o.clipId);
      if (!c) break;
      const why = pastedClipError(p, o.from);
      if (why) push('invalid_param', why);
      else if (['audio', 'camera', 'effect', 'sfx'].includes(c.kind) || ['audio', 'camera', 'effect', 'sfx'].includes((o.from as Clip).kind))
        push('invalid_param', 'Colar efeitos vale para vídeo, título, legenda, imagem e forma.');
      break;
    }
    case 'captionToTitles': {
      const c = need(o.clipId);
      if (!c) break;
      if (c.kind !== 'caption') push('invalid_param', `"${c.id}" não é uma legenda.`);
      else if (trackLocked(p, c)) push('invalid_param', 'A faixa das legendas está travada.');
      if (o.by !== undefined && !CAPTION_SPLITS.includes(o.by)) push('invalid_param', 'by: word (um título por palavra) ou whole (um título com a frase toda).');
      if (o.id !== undefined) {
        if (!isStr(o.id) || !o.id.trim() || o.id.length > 100) push('invalid_param', 'id deve ser um texto.');
        else if (c?.kind === 'caption')
          for (let i = 0; i < Math.max(1, captionWords(c.text).length); i++) if (findClip(p, captionTitleId(o.id, i))) push('invalid_param', `Já existe um clipe "${captionTitleId(o.id, i)}".`);
      }
      break;
    }
    case 'styleCaptions': {
      if (o.clipIds !== 'all' && (!Array.isArray(o.clipIds) || !o.clipIds.length || !o.clipIds.every((id) => isStr(id) && id))) {
        push('invalid_param', 'clipIds: lista de ids de legendas ou "all" (todas).');
        break;
      }
      if (o.preset === undefined && o.style === undefined) push('invalid_param', 'Mande preset (o modelo) e/ou style.');
      if (o.preset !== undefined && !CAPTION_PRESET_NAMES.includes(o.preset)) push('invalid_param', `preset: ${PRESET_LIST}.`);
      validateStyle(o.style, push);
      if (o.clipIds === 'all') {
        if (!p.clips.some((c) => c.kind === 'caption' && !trackLocked(p, c))) push('target_not_found', 'O projeto não tem legendas (ou a faixa delas está travada).');
      } else
        for (const id of o.clipIds) {
          const c = need(id);
          if (c && c.kind !== 'caption') push('invalid_param', `"${id}" não é uma legenda (títulos mudam com updateClip).`);
        }
      break;
    }
    case 'addTemplate': {
      const def = isStr(o.template) ? titleTemplate(o.template) : undefined;
      if (!def) {
        push('invalid_param', `template: ${TITLE_TEMPLATE_IDS.join(', ')}.`);
        break;
      }
      if (o.at !== undefined && (!isNum(o.at) || o.at < 0)) push('out_of_range', 'at deve ser um número ≥ 0 (segundos da linha do tempo).');
      if (o.duration !== undefined && (!isNum(o.duration) || o.duration < TEMPLATE_MIN_DURATION || o.duration > TEMPLATE_MAX_DURATION))
        push('out_of_range', `duration vai de ${TEMPLATE_MIN_DURATION} a ${TEMPLATE_MAX_DURATION} s.`);
      if (o.text !== undefined && (!isStr(o.text) || !o.text.trim() || o.text.length > MAX_TEXT)) push('invalid_param', `text deve ser um texto (de 1 a ${MAX_TEXT} caracteres).`);
      if (o.text2 !== undefined) {
        if (def.text2 === undefined) push('invalid_param', `text2 vale só para ${TITLE_TEMPLATE_IDS.filter((id) => titleTemplate(id)!.text2 !== undefined).join(' e ')}.`);
        else if (!isStr(o.text2) || o.text2.length > MAX_TEXT) push('invalid_param', 'text2 deve ser um texto ("" tira a segunda linha).');
      }
      for (const k of ['from', 'to', 'decimals'] as const) if (o[k] !== undefined && !def.counter) push('invalid_param', `${k} vale só para o contador.`);
      for (const k of ['from', 'to'] as const) if (o[k] !== undefined && (!isNum(o[k]) || Math.abs(o[k]!) > 1e9)) push('out_of_range', `${k} deve ser um número (até 1 bilhão).`);
      if (o.decimals !== undefined && (!Number.isInteger(o.decimals) || o.decimals < 0 || o.decimals > COUNTER_DECIMALS_MAX)) push('out_of_range', `decimals vai de 0 a ${COUNTER_DECIMALS_MAX}.`);
      if (o.accent !== undefined && (!isStr(o.accent) || !COLOR_RE.test(o.accent.trim()))) push('invalid_param', 'accent deve ser uma cor CSS (ex.: #ffd400).');
      if (o.vertical !== undefined && (typeof o.vertical !== 'boolean' || def.id !== 'letreiro')) push('invalid_param', 'vertical (true ou false) vale só para o letreiro.');
      if (o.id !== undefined) {
        if (!isStr(o.id) || !o.id.trim() || o.id.length > 100) push('invalid_param', 'id deve ser um texto.');
        else for (const id of Object.values(templateIds(o.id))) if (findClip(p, id)) push('invalid_param', `Já existe um clipe "${id}".`);
      }
      if (e.length) break;
      // O resto (faixa travada, animação que não cabe) é conferido pelas próprias operações do modelo.
      try {
        applyOps(p, templateOps(p, o));
      } catch (x) {
        if (x instanceof OpValidationError) for (const er of x.errors) push(er.code, er.message);
        else push('invalid_param', x instanceof Error ? x.message : String(x));
      }
      break;
    }
    case 'addPiece':
      for (const e of pieceErrors(p, o as unknown as Record<string, unknown>)) push('invalid_param', e);
      if (o.id !== undefined && (!isStr(o.id) || findClip(p, o.id))) push('invalid_param', `id "${String(o.id)}" já existe ou não vale.`);
      break;
    case 'addDrawing':
      for (const e of drawingErrors(o as unknown as Record<string, unknown>)) push('invalid_param', e);
      for (const e of placeErrors(p, o as unknown as Record<string, unknown>)) push('invalid_param', e);
      if (o.id !== undefined && (!isStr(o.id) || findClip(p, o.id))) push('invalid_param', `id "${String(o.id)}" já existe ou não vale.`);
      break;
    case 'addFigure':
      for (const e of figureErrors(o as unknown as Record<string, unknown>)) push('invalid_param', e);
      for (const e of placeErrors(p, o as unknown as Record<string, unknown>)) push('invalid_param', e);
      if (o.id !== undefined && (!isStr(o.id) || findClip(p, o.id))) push('invalid_param', `id "${String(o.id)}" já existe ou não vale.`);
      break;
    case 'addScene':
      for (const e of sceneErrors(o as unknown as Record<string, unknown>)) push('invalid_param', e);
      if (o.id !== undefined && (!isStr(o.id) || findClip(p, o.id))) push('invalid_param', `id "${String(o.id)}" já existe ou não vale.`);
      break;
    case 'moveFigure':
    case 'paintFigure': {
      const c = need(o.clipId);
      if (!c) break;
      const spec = o as unknown as Record<string, unknown>;
      for (const e of o.op === 'moveFigure' ? moveErrors(p, spec) : paintErrors(p, spec)) push('invalid_param', e);
      if (trackLocked(p, c)) push('locked', 'A faixa desta figura está travada.');
      break;
    }
    case 'addMap':
      for (const e of mapErrors(p, o as unknown as Record<string, unknown>, false)) push('invalid_param', e);
      if (o.id !== undefined && (!isStr(o.id) || findClip(p, o.id))) push('invalid_param', `id "${String(o.id)}" já existe ou não vale.`);
      break;
    case 'addToMap':
      for (const e of mapErrors(p, o as unknown as Record<string, unknown>, true)) push('invalid_param', e);
      break;
    case 'separateImage': {
      const c = need(o.clipId);
      if (!c) break;
      const why = separateProblem(p, o as unknown as SeparateImageOp);
      if (why) push('invalid_param', why);
      if (o.layers !== undefined && o.layers !== 'both' && o.layers !== 'object') push('invalid_param', 'layers: "both" (objeto e fundo) ou "object" (só o objeto).');
      if (o.text !== undefined && !isStr(o.text)) push('invalid_param', 'text deve ser um texto (o título entre o objeto e o fundo).');
      if (o.depth !== undefined && (!isNum(o.depth) || o.depth < 0 || o.depth > DEPTH_MAX)) push('out_of_range', `depth vai de 0 a ${DEPTH_MAX} (%).`);
      if (o.layers === 'object' && (o.text || o.depth)) push('invalid_param', 'text e depth precisam das duas camadas (layers "both").');
      break;
    }
    case 'addChat': {
      const chat = o as unknown as Record<string, unknown>;
      for (const e of chatErrors(chat, (id) => p.media.some((m) => m.id === id && !!m.still))) push('invalid_param', e);
      for (const [k, a, b] of [['at', 0, 36_000], ['x', -10_000, 10_000], ['y', -10_000, 10_000], ['scale', 0.05, 5]] as const) if (chat[k] !== undefined && (!isNum(chat[k]) || (chat[k] as number) < a || (chat[k] as number) > b)) push('out_of_range', `${k} vai de ${a} a ${b}.`);
      if (o.id !== undefined && (!isStr(o.id) || !o.id || findClip(p, o.id))) push('invalid_param', `id "${String(o.id)}" já existe ou não vale.`);
      break;
    }
    case 'setChat': {
      const c = need(o.clipId);
      if (!c) break;
      if (!isChat(c)) {
        push('invalid_param', 'Esta camada não é uma Conversa: use o id do grupo que o addChat criou.');
        break;
      }
      for (const e of chatErrors(o as unknown as Record<string, unknown>, (id) => p.media.some((m) => m.id === id && !!m.still))) push('invalid_param', e);
      const ids = new Set(c.group!.chat!.messages.map((m) => m.id));
      if (Array.isArray(o.messages)) for (const m of o.messages) if (isObj(m) && m.id !== undefined && !ids.has(String(m.id)) && (m.at === undefined || (!m.text && !m.photo))) push('invalid_param', `A mensagem "${String(m.id)}" não existe nesta conversa (tem ${[...ids].join(', ')}). Uma nova vai sem id, com who, text e at.`);
      if (o.hand !== undefined && o.hand !== 'keep' && o.hand !== 'replace') push('invalid_param', 'hand: "keep" (deixa o que foi ajustado à mão) ou "replace".');
      break;
    }
    case 'writeClip': {
      const why = pastedClipError(p, o.clip);
      const c = why ? undefined : findClip(p, o.clip.id);
      if (why) push('invalid_param', why);
      else if (!c) push('target_not_found', `Clipe "${o.clip.id}" não existe.`);
      else if (trackLocked(p, c)) push('locked', 'A faixa desta camada está travada.');
      break;
    }
    case 'arrange':
      for (const e of arrangeErrors(p, o as unknown as Record<string, unknown>)) push('invalid_param', e);
      break;
    case 'beatCut': {
      if (!Array.isArray(o.clipIds) || !o.clipIds.every(isStr)) {
        push('invalid_param', 'clipIds: a lista dos vídeos a cortar na batida.');
        break;
      }
      const plan = planBeatCuts(p, o.clipIds, o.every);
      if (plan.error) push('invalid_param', plan.error);
      else if (!plan.cut) push('invalid_param', 'Nenhum destes vídeos chega a uma batida: o arquivo acaba antes, ou a música termina antes deles.');
      // Faixa travada no caminho: quem recusa é cada trimClip, na hora de expandir.
      break;
    }
    case 'click':
      for (const e of clickErrors(p, o as unknown as Record<string, unknown>)) push('invalid_param', e);
      if (o.id !== undefined && (!isStr(o.id) || findClip(p, o.id))) push('invalid_param', `id "${String(o.id)}" já existe ou não vale.`);
      break;
    case 'addBackground': {
      const def = isStr(o.background) ? backgroundDef(o.background) : undefined;
      if (!def) {
        push('invalid_param', `background: ${BACKGROUND_IDS.join(', ')}.`);
        break;
      }
      if (o.at !== undefined && (!isNum(o.at) || o.at < 0)) push('out_of_range', 'at deve ser um número ≥ 0 (segundos da linha do tempo).');
      if (o.duration !== undefined && (!isNum(o.duration) || o.duration < MIN_DURATION || o.duration > 36000)) push('out_of_range', `duration vai de ${MIN_DURATION} s a 10 horas.`);
      if (o.colors !== undefined && (!Array.isArray(o.colors) || !o.colors.length || o.colors.length > def.colors.length || !o.colors.every((c) => isStr(c) && COLOR_RE.test(c.trim()))))
        push('invalid_param', `colors: até ${def.colors.length} cores CSS, na ordem ${def.colorLabels.join(', ')}.`);
      if (o.id !== undefined) {
        if (!isStr(o.id) || !o.id.trim() || o.id.length > 100) push('invalid_param', 'id deve ser um texto.');
        else if (findClip(p, o.id)) push('invalid_param', `Já existe um clipe "${o.id}".`);
      }
      if (e.length) break;
      try {
        applyOps(p, backgroundOps(p, o));
      } catch (x) {
        if (x instanceof OpValidationError) for (const er of x.errors) push(er.code, er.message);
        else push('invalid_param', x instanceof Error ? x.message : String(x));
      }
      break;
    }
    case 'addEffect': {
      if (!isEffectPreset(o.effect)) {
        push('invalid_param', `effect: ${EFFECT_PRESET_IDS.join(', ')}.`);
        break;
      }
      if (o.at !== undefined && (!isNum(o.at) || o.at < 0)) push('out_of_range', 'at deve ser um número ≥ 0 (segundos da linha do tempo).');
      if (o.duration !== undefined && (!isNum(o.duration) || o.duration < MIN_DURATION || o.duration > 36000)) push('out_of_range', `duration vai de ${MIN_DURATION} s a 10 horas.`);
      if (o.amount !== undefined && (!isNum(o.amount) || o.amount < 0 || o.amount > 100)) push('out_of_range', 'amount (força) vai de 0 a 100.');
      validateEffectChange(o.effect, { camera: o.camera, seed: o.seed, shine: o.shine }, push);
      if (o.id !== undefined) {
        if (!isStr(o.id) || !o.id.trim() || o.id.length > 100) push('invalid_param', 'id deve ser um texto.');
        else if (findClip(p, o.id)) push('invalid_param', `Já existe um clipe "${o.id}".`);
      }
      if (e.length) break;
      try {
        applyOps(p, effectOps(p, o));
      } catch (x) {
        if (x instanceof OpValidationError) for (const er of x.errors) push(er.code, er.message);
        else push('invalid_param', x instanceof Error ? x.message : String(x));
      }
      break;
    }
    case 'addSoundEffect': {
      if (!isSoundFxPreset(o.effect)) {
        push('invalid_param', `effect: ${SOUND_FX_IDS.join(', ')}.`);
        break;
      }
      if (o.at !== undefined && (!isNum(o.at) || o.at < 0)) push('out_of_range', 'at deve ser um número ≥ 0 (segundos da linha do tempo).');
      if (o.duration !== undefined && (!isNum(o.duration) || o.duration < MIN_DURATION || o.duration > 36000)) push('out_of_range', `duration vai de ${MIN_DURATION} s a 10 horas.`);
      if (o.amount !== undefined && (!isNum(o.amount) || o.amount < 0 || o.amount > 100)) push('out_of_range', 'amount (força) vai de 0 a 100.');
      if (o.id !== undefined) {
        if (!isStr(o.id) || !o.id.trim() || o.id.length > 100) push('invalid_param', 'id deve ser um texto.');
        else if (findClip(p, o.id)) push('invalid_param', `Já existe um clipe "${o.id}".`);
      }
      if (e.length) break;
      try {
        applyOps(p, soundEffectOps(p, o));
      } catch (x) {
        if (x instanceof OpValidationError) for (const er of x.errors) push(er.code, er.message);
        else push('invalid_param', x instanceof Error ? x.message : String(x));
      }
      break;
    }
    case 'addShine': {
      for (const er of addShineErrors(p, o)) push(er.code, er.message);
      if (e.length) break;
      try {
        applyOps(p, addShineOps(p, o));
      } catch (x) {
        if (x instanceof OpValidationError) for (const er of x.errors) push(er.code, er.message);
        else push('invalid_param', x instanceof Error ? x.message : String(x));
      }
      break;
    }
    case 'cameraPass': {
      const main = o.clipId !== undefined ? need(o.clipId) : undefined;
      if (o.clipId !== undefined && !main) break;
      if (main && !canLeadCameraPass(main)) push('invalid_param', 'clipId: a camada principal deve ser um vídeo, título, imagem ou forma.');
      if (o.at !== undefined && (!isNum(o.at) || o.at < 0)) push('out_of_range', 'at deve ser um número ≥ 0 (segundos da linha do tempo).');
      if (o.duration !== undefined && (!isNum(o.duration) || o.duration < CAMERA_PASS_MIN || o.duration > CAMERA_PASS_MAX))
        push('out_of_range', `duration (o tempo até atravessar) vai de ${CAMERA_PASS_MIN} a ${CAMERA_PASS_MAX} s.`);
      for (const k of ['x', 'y'] as const) if (o[k] !== undefined && (!isNum(o[k]) || Math.abs(o[k]) > 20000)) push('out_of_range', `${k} (por onde a câmera passa) vai de −20000 a 20000 px.`);
      if (o.id !== undefined) {
        if (!isStr(o.id) || !o.id.trim() || o.id.length > 100) push('invalid_param', 'id deve ser um texto.');
        else if (findClip(p, o.id)) push('invalid_param', `Já existe um clipe "${o.id}".`);
      }
      if (e.length) break;
      if (!cameraPassLayers(p, o).length)
        push('invalid_param', 'Nenhuma camada para a câmera atravessar nesse trecho: ela atravessa vídeo, título, imagem e forma que aparecem no trecho e acabam até o fim dele (o que continua depois fica como está).');
      if (e.length) break;
      try {
        applyOps(p, cameraPassOps(p, o));
      } catch (x) {
        if (x instanceof OpValidationError) for (const er of x.errors) push(er.code, er.message);
        else push('invalid_param', x instanceof Error ? x.message : String(x));
      }
      break;
    }
    case 'textEffect': {
      const c = need(o.clipId);
      if (!c) break;
      if (c.kind !== 'title' && c.kind !== 'caption') {
        push('invalid_param', 'Efeitos de texto valem só para título e legenda.');
        break;
      }
      if (o.slot !== undefined && !TEXT_FX_SLOTS.includes(o.slot)) push('invalid_param', 'slot: in (entrada), loop (o tempo todo), out (saída) ou look (estilo).');
      if (o.effect === null) {
        if (o.duration !== undefined || o.amount !== undefined || o.colors !== undefined || o.soft !== undefined || [...CURVE_KEYS, ...FX_EXTRA_KEYS, ...TYPING_KEYS].some((k) => o[k] !== undefined))
          push('invalid_param', 'Para tirar (effect null), mande só o slot (sem slot: tira todos).');
        break;
      }
      const slot = isStr(o.effect) ? slotOf(o.effect) : undefined;
      if (!slot) {
        push('invalid_param', `effect: entradas ${textEffectList('in')}; o tempo todo ${textEffectList('loop')}; saídas ${textEffectList('out')}; estilos ${textEffectList('look')}; ou null (tira).`);
        break;
      }
      if (o.slot !== undefined && o.slot !== slot) push('invalid_param', `O efeito "${o.effect}" é de ${slot}, não de ${o.slot}.`);
      validateFxNumbers(slot, o, push);
      if (o.soft !== undefined && o.effect !== 'gradient') push('invalid_param', 'soft (suavizar cores) vale só no Degradê (gradient).');
      validateCurve(o.effect, o as unknown as Record<string, unknown>, push);
      break;
    }
    case 'addTag': {
      const t = o.tag as unknown;
      if (!isObj(t)) {
        push('invalid_param', 'tag deve ser um objeto.');
        break;
      }
      const extra = Object.keys(t).filter((k) => !TAG_SPEC_KEYS.includes(k));
      if (extra.length) push('invalid_param', `Campo desconhecido em tag: ${extra.join(', ')}.`);
      if (t.id !== undefined && (!isStr(t.id) || !t.id || (p.tags ?? []).some((x) => x.id === t.id))) push('invalid_param', 'tag.id vazio ou repetido.');
      if (t.n !== undefined && (!Number.isInteger(t.n) || (t.n as number) < 1 || (p.tags ?? []).some((x) => x.n === t.n))) push('invalid_param', 'tag.n: número inteiro de 1 em diante, sem repetir.');
      if (t.name !== undefined && (!isStr(t.name) || t.name.length > TAG_NAME_MAX)) push('invalid_param', `tag.name: texto de até ${TAG_NAME_MAX} letras.`);
      if (t.color !== undefined && !isTagColor(t.color)) push('invalid_param', TAG_COLOR_TEXT);
      checkTagAt(p, t.clipId, t.at, push);
      break;
    }
    case 'updateTag': {
      const tag = (p.tags ?? []).find((x) => x.id === o.tagId);
      if (!tag) {
        push('target_not_found', `Etiqueta "${o.tagId}" não existe nesta revisão.`);
        break;
      }
      if (!isObj(o.set) || !Object.keys(o.set).length) {
        push('invalid_param', 'set: name, color ou at.');
        break;
      }
      const extra = Object.keys(o.set).filter((k) => !TAG_SET_KEYS.includes(k));
      if (extra.length) push('invalid_param', `Campo desconhecido em set: ${extra.join(', ')}.`);
      if (o.set.name !== undefined && (!isStr(o.set.name) || o.set.name.length > TAG_NAME_MAX)) push('invalid_param', `name: texto de até ${TAG_NAME_MAX} letras ("" volta ao número).`);
      if (o.set.color !== undefined && !isTagColor(o.set.color)) push('invalid_param', TAG_COLOR_TEXT);
      if (o.set.at !== undefined) checkTagAt(p, tag.clipId, o.set.at, push);
      break;
    }
    case 'removeTag':
      if (!(p.tags ?? []).some((x) => x.id === o.tagId)) push('target_not_found', `Etiqueta "${o.tagId}" não existe nesta revisão.`);
      break;
    case 'numberTags': {
      const list = o.tags as unknown;
      if (!Array.isArray(list) || !list.length || !list.every((t) => isObj(t) && Number.isInteger(t.n) && (t.n as number) >= 1 && (t.name === undefined || (isStr(t.name) && t.name.length <= TAG_NAME_MAX)))) {
        push('invalid_param', `tags: uma lista de { id, n (inteiro de 1 em diante), name (até ${TAG_NAME_MAX} letras) }.`);
        break;
      }
      const lost = o.tags.find((t) => !(p.tags ?? []).some((x) => x.id === t.id));
      if (lost) push('target_not_found', `Etiqueta "${lost.id}" não existe nesta revisão.`);
      const after = (p.tags ?? []).map((x) => o.tags.find((t) => t.id === x.id)?.n ?? x.n);
      if (new Set(after).size !== after.length || new Set(o.tags.map((t) => t.id)).size !== o.tags.length) push('invalid_param', 'tags: números ou ids repetidos.');
      break;
    }
    case 'setCover':
      if (!isObj(o.set) || !Object.keys(o.set).length) push('invalid_param', 'set deve ter algum campo.');
      break;
    case 'setShortPlan': {
      const keys = ['question', 'answer', 'missing', 'rows'];
      if (!isObj(o.set) || !Object.keys(o.set).length || Object.keys(o.set).some((k) => !keys.includes(k))) {
        push('invalid_param', `set deve ter um ou mais destes campos: ${keys.join(', ')}.`);
        break;
      }
      const rows = o.set.rows as unknown;
      if (rows === undefined || rows === null) break;
      if (!Array.isArray(rows) || rows.length > PLAN_MAX_ROWS) push('invalid_param', `rows: uma lista de até ${PLAN_MAX_ROWS} linhas.`);
      else if (rows.some((r) => !isObj(r) || !isPlanBlock(r.block))) push('invalid_param', `rows: cada linha precisa de block: ${PLAN_BLOCKS.map((b) => b.id).join(', ')}.`);
      break;
    }
    case 'renameProject':
      if (!isStr(o.name) || !o.name.trim() || o.name.length > 200) push('invalid_param', 'Nome vazio.');
      break;
    case 'setCanvas':
      if (!isNum(o.width) || !isNum(o.height) || o.width < 16 || o.height < 16 || o.width > 3840 || o.height > 3840 || o.width % 2 || o.height % 2)
        push('out_of_range', 'Largura e altura pares, entre 16 e 3840.');
      if (o.fps !== undefined && (!isNum(o.fps) || o.fps < 1 || o.fps > 120)) push('out_of_range', 'fps entre 1 e 120.');
      if (o.chosen !== undefined && typeof o.chosen !== 'boolean') push('invalid_param', 'chosen: true ou false.');
      break;
    case 'setTimelineFps':
      if (o.fps !== 30 && o.fps !== 60) push('out_of_range', 'Escolha 30 ou 60 FPS.');
      break;
    case 'setFormat':
      if (!isNum(o.width) || !isNum(o.height) || o.width < 16 || o.height < 16 || o.width > 3840 || o.height > 3840 || o.width % 2 || o.height % 2)
        push('out_of_range', 'Largura e altura pares, entre 16 e 3840.');
      if (o.fit !== undefined && !REFRAME_FITS.includes(o.fit)) push('invalid_param', 'fit: "fill" (cobre o quadro novo, cortando as sobras) ou "fit" (inteiro, com faixas).');
      break;
    case 'setVideoKind':
      if (!isVideoKind(o.kind)) push('invalid_param', 'kind: "curto" ou "longo".');
      break;
    default:
      push('unknown_op', `Operação desconhecida "${name}".`);
  }
  return e;
}

/** Quantos clipes entram numa colagem só. */
const PASTE_MAX = 5000;

/** O projeto com as mídias que vieram na colagem (só para conferir e ler os clipes copiados). */
const withPastedMedia = (p: Project, media: MediaItem[] | undefined): Project => (media?.length ? { ...p, media: [...p.media, ...media.filter((m) => !p.media.some((x) => x.id === m.id))] } : p);

/** Um clipe copiado (com todos os campos) que dá para colar neste projeto: o motivo, quando não dá. */
function pastedClipError(p: Project, raw: unknown): string | null {
  if (!isObj(raw) || !isStr(raw.id) || !raw.id || !isStr(raw.kind)) return 'Clipe copiado inválido.';
  try {
    normalizeClip(raw, p.tracks, p.media, (m) => {
      throw new Error(m);
    });
    return null;
  } catch (e) {
    return `Clipe copiado inválido: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** O clipe copiado, conferido e com os padrões (só depois de pastedClipError dizer que está bom). */
const pastedClip = (p: Project, raw: unknown): Clip =>
  normalizeClip(raw, p.tracks, p.media, (m) => {
    throw new Error(m);
  });

/** Campos de cor de setColor e setClipColor (controles, curvas, look e reset). */
function validateColorFields(
  p: Project,
  o: { set?: unknown; curves?: unknown; look?: unknown; reset?: unknown },
  push: (code: OpError['code'], m: string) => void,
  relative: boolean,
): void {
  if (o.reset !== undefined && typeof o.reset !== 'boolean') push('invalid_param', 'reset deve ser true ou false.');
  if (o.set !== undefined) {
    if (!isObj(o.set)) push('invalid_param', 'set deve ser um objeto {controle: valor}.');
    else
      for (const [k, v] of Object.entries(o.set)) {
        const d = propDef(k);
        if (!d || !isColorProp(k)) push('invalid_param', `"${k}" não é um controle de cor (use ${COLOR_PROPS.join(', ')}).`);
        else if (!isNum(v)) push('invalid_param', `${k} deve ser um número.`);
        else if (!relative && (v < d.min - EPS || v > d.max + EPS)) push('out_of_range', `${d.label} vai de ${d.min} a ${d.max}.`);
      }
  }
  if (o.curves !== undefined && o.curves !== null) {
    if (!isObj(o.curves)) push('invalid_param', 'curves deve ser um objeto {master?, r?, g?, b?} ou null.');
    else
      for (const [k, v] of Object.entries(o.curves)) {
        if (!['master', 'r', 'g', 'b'].includes(k)) push('invalid_param', `Curva "${k}" não existe (use master, r, g, b).`);
        else if (v !== null && !curveOk(v)) push('invalid_param', `Curva ${k}: de 2 a 8 pontos [entrada, saída] de 0 a 1, com a entrada crescendo.`);
      }
  }
  if (o.look !== undefined && o.look !== null) {
    const l = o.look as Record<string, unknown>;
    if (!isObj(l) || !isStr(l.id) || Object.keys(l).some((k) => k !== 'id' && k !== 'amount')) push('invalid_param', 'look deve ser {id, amount?} ou null.');
    else if (!isBuiltinLook(l.id) && !p.luts?.some((x) => x.id === l.id))
      push('invalid_param', `Filtro (look) "${l.id}" não existe (prontos: ${LOOKS.map((x) => x.id).join(', ')}; ou o id de uma LUT importada).`);
    else if (l.amount !== undefined && (!isNum(l.amount) || l.amount < 0 || l.amount > 100)) push('out_of_range', 'look.amount (intensidade) vai de 0 a 100.');
  }
}

/** Quanto cada borda pode andar (segundos), respeitando o arquivo e a duração mínima. */
export function trimLimits(p: Project, c: Clip, edge: TrimEdge): { min: number; max: number } {
  const room = c.duration - MIN_DURATION;
  // Quadro parado: o mesmo quadro o tempo todo, então as bordas não dependem do arquivo (só o começo, do zero).
  if (isFrozen(c)) {
    const grow = Math.max(0, FREEZE_MAX - c.duration);
    return edge === 'start' ? { min: -grow, max: room } : { min: -room, max: grow };
  }
  if (isMediaClip(c)) {
    const m = p.media.find((x) => x.id === c.mediaId);
    // As bordas andam na linha do tempo; com velocidade, um segundo da tela gasta `speed` segundos do arquivo.
    const sp = speedOf(c);
    const mediaDur = m?.duration ?? sourceEnd(c);
    // Com curva de velocidade, o que entra a mais anda na velocidade da ponta (o primeiro ou o último ponto da curva).
    if (edge === 'start') return { min: -c.in / (speedCurve(c) ? speedAt(c, c.start) : sp), max: room };
    return { min: -room, max: Math.max(0, (mediaDur - sourceEnd(c)) / (speedCurve(c) ? speedAt(c, c.start + c.duration) : sp)) };
  }
  if (edge === 'start') return { min: -c.start, max: room };
  return { min: -room, max: 3600 };
}

/** Limita o deslocamento de uma borda ao permitido (arrastes na linha do tempo). */
export function clampTrimDelta(p: Project, c: Clip, edge: TrimEdge, delta: number): number {
  const lim = trimLimits(p, c, edge);
  const d = Math.min(lim.max, Math.max(lim.min, delta));
  // Arredonda para dentro do limite (nunca para fora).
  const r = round(d);
  const out = r > lim.max ? Math.floor(d * 1000) / 1000 : r < lim.min ? Math.ceil(d * 1000) / 1000 : r;
  return out + 0; // sem -0
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** A música numa removeRanges (no lugar, ou encurtando no fim com `shortenMusic`) e o áudio separado (cortado, ou inteiro com `keepVoice`). */
const removeRangesOptions = (o: Extract<Op, { op: 'removeRanges' }>): RippleOptions => ({
  ...(o.shortenMusic ? { music: 'shorten' } : {}),
  ...(o.keepVoice ? { voice: 'keep' } : {}),
});

/**
 * O ripple de mudar a velocidade de um vídeo (só a velocidade, sem início nem duração na mesma mudança): o que começa
 * depois do fim dele anda junto e as legendas de dentro dele acompanham. Vazio para música, quadro parado ou com
 * `ripple: false`.
 */
function speedRippleOps(p: Project, o: Extract<Op, { op: 'updateClip' }>): Op[] {
  const s = o.set;
  if (o.ripple === false || s.speed === undefined || s.start !== undefined || s.duration !== undefined || !isNum(s.speed)) return [];
  const c = findClip(p, o.clipId);
  // Um vídeo numa linha de cima é uma camada: mudar a velocidade não empurra o resto.
  if (c?.kind !== 'video' || isFrozen(c) || videoRow(c)) return [];
  return speedRipple(p, c, Math.max(MIN_DURATION, speedDuration(c, normalizeSpeed(s.speed))));
}

const ID_PREFIX: Record<ClipKind, string> = { video: 'vid', audio: 'aud', title: 'ttl', caption: 'cap', image: 'img', shape: 'shp', camera: 'cam', effect: 'fx', sfx: 'sfx' };

/** Um número de máscara fixo (sem os pontos de animação dele). */
function fixedMaskValue(c: Clip, prop: string, v: number): Op[] {
  const d = propDef(prop)!;
  const ops: Op[] = [];
  if (c.props[prop]?.keyframes.length) ops.push({ op: 'clearKeyframes', clipId: c.id, prop });
  ops.push({ op: 'setProperty', clipId: c.id, prop, value: Math.min(d.max, Math.max(d.min, Math.round(v * 100) / 100)) });
  return ops;
}

/**
 * As primitivas do setMask: a lista de máscaras nova (updateClip) e os números de repouso da máscara mexida. Tirar
 * uma máscara do meio passa os números (com os pontos de animação) das seguintes uma casa para trás.
 */
function setMaskOps(p: Project, o: Extract<Op, { op: 'setMask' }>): Op[] {
  const c = findClip(p, o.clipId)!;
  const items = maskItems((c as Layer3DClip).mask);
  const i = o.index ?? 0;
  if (o.remove) {
    if (o.index === undefined || items.length <= 1) return [{ op: 'updateClip', clipId: c.id, set: { mask: null } }];
    const ops: Op[] = [];
    for (let j = i + 1; j < items.length; j++) {
      for (const key of MASK_KEYS) {
        const from = c.props[maskPropName(j, key)];
        const to = maskPropName(j - 1, key);
        if (c.props[to]?.keyframes.length) ops.push({ op: 'clearKeyframes', clipId: c.id, prop: to });
        ops.push({ op: 'setProperty', clipId: c.id, prop: to, value: from?.value ?? propDef(to)!.default });
        for (const kf of from?.keyframes ?? [])
          ops.push({ op: 'setKeyframe', clipId: c.id, prop: to, t: kf.t, v: kf.v, ...(kf.ease === 'custom' && kf.curve ? { curve: kf.curve } : { ease: kf.ease }), ...(kf.group ? { group: kf.group } : {}), keyframeId: newId('kf') });
      }
    }
    const rest = items.filter((_, j) => j !== i);
    // A que vira a 1ª deixa de ter modo (ela é a base).
    ops.push({ op: 'updateClip', clipId: c.id, set: { mask: fromMaskItems(rest) } });
    // A forma animada das seguintes anda junto (depois da lista nova: os pontos de animação conferem com a máscara).
    for (let j = i; j < items.length; j++) {
      const to = maskPathProp(j);
      const from = j + 1 < items.length ? c.props[maskPathProp(j + 1)] : undefined;
      if (c.props[to]?.keyframes.length) ops.push({ op: 'clearKeyframes', clipId: c.id, prop: to });
      for (const kf of from?.keyframes ?? [])
        if (kf.pts) ops.push({ op: 'setKeyframe', clipId: c.id, prop: to, t: kf.t, v: kf.v, pts: kf.pts, ...(kf.ease === 'custom' && kf.curve ? { curve: kf.curve } : { ease: kf.ease }), keyframeId: newId('kf') });
    }
    return ops;
  }
  const existing = items[i] as MaskItem | undefined;
  const tpl = o.template !== undefined ? MASK_TEMPLATES.find((m) => m.id === o.template) : undefined;
  const given = o.points?.map(readMaskPoint).filter((x): x is MaskPoint => !!x);
  const shape: MaskShape = given ? 'path' : (o.shape ?? tpl?.shape ?? existing?.shape ?? 'rect');
  const invert = o.invert ?? (tpl ? tpl.invert === true : existing?.invert === true);
  const wasPath = existing?.shape === 'path' && !!existing.points?.length;
  // Virar máscara por pontos sem dizer os pontos: os da forma de agora (a imagem não muda).
  const points = shape === 'path' ? (given ?? (wasPath ? existing!.points! : pointsForShape(existing?.shape ?? 'rect'))) : undefined;
  const retouch = o.retouch ?? (o.person === false ? undefined : existing?.retouch);
  const person = retouch !== undefined || (o.person ?? existing?.person === true);
  const item: MaskItem = {
    shape,
    ...(invert ? { invert: true } : {}),
    ...(points ? { points } : {}),
    ...(i > 0 ? { mode: o.mode ?? existing?.mode ?? 'add' } : {}),
    ...(person ? { person: true } : {}),
    ...(retouch ? { retouch } : {}),
    // Os ajustes da borda ficam enquanto o número de pontos não muda (com outro número, a forma recomeça).
    ...(points && existing?.edits?.length && existing.points?.length === points.length ? { edits: existing.edits } : {}),
  };
  const next = [...items];
  next[i] = item;
  const values: Partial<Record<MaskProp, number>> = {};
  // Um modelo começa da máscara de repouso (o que ele não diz volta ao padrão); sem modelo, só muda o que veio.
  if (tpl) for (const k of MASK_PROPS) values[k] = propDef(k)!.default;
  else if (given && !wasPath) Object.assign(values, { maskX: 0, maskY: 0, maskW: 100, maskH: 100 });
  else if (!existing) for (const k of ['maskW', 'maskH'] as const) values[k] = propDef(k)!.default;
  Object.assign(values, tpl?.values(planeAspect(p, c)) ?? {});
  for (const [k, v] of Object.entries(o.set ?? {})) values[genericMaskProp(k)!] = v;
  const ops: Op[] = [{ op: 'updateClip', clipId: c.id, set: { mask: fromMaskItems(next) } }];
  for (const [k, v] of Object.entries(values) as [MaskProp, number][]) ops.push(...fixedMaskValue(c, maskPropName(i, k.slice(4) as (typeof MASK_KEYS)[number]), v));
  return ops;
}

/**
 * As primitivas do setMaskShape: a máscara por pontos (quando ainda não há; ou só o curva/canto dos pontos, quando
 * mudou) e o ponto de animação da forma no instante.
 */
function setMaskShapeOps(p: Project, o: Extract<Op, { op: 'setMaskShape' }>): Op[] {
  const c = findClip(p, o.clipId)!;
  const i = o.index ?? 0;
  const it = maskItems((c as Layer3DClip).mask)[i];
  const given = o.points.map(readMaskPoint).filter((x): x is MaskPoint => !!x);
  const ops: Op[] = [];
  const cur = it?.shape === 'path' ? it.points : undefined;
  if (!cur?.length) ops.push(...setMaskOps(p, { op: 'setMask', clipId: c.id, index: i, points: given }));
  else if (given.some((q, j) => !!q.smooth !== !!cur[j]?.smooth))
    ops.push({ op: 'updateClip', clipId: c.id, set: { mask: withItemAt(c, i, { ...it!, points: cur.map((q, j) => ({ x: q.x, y: q.y, ...(given[j]?.smooth ? { smooth: true } : {}) })) }) } });
  const prop = maskPathProp(i);
  const near = keyframeAt(c.props[prop], o.t, SAME_T);
  ops.push({
    op: 'setKeyframe',
    clipId: c.id,
    prop,
    t: o.t,
    v: 0,
    pts: ptsOf(given),
    ...(o.curve ? { curve: o.curve } : o.ease ? { ease: o.ease } : {}),
    keyframeId: near?.id ?? newId('kf'),
  });
  return ops;
}

/** Os ajustes da borda (com trecho no tempo) depois de o tempo do clipe mudar; `map`: instante de antes → de agora. */
function retimeEdges(c: Clip, newDur: number, map: (t: number) => number | null): void {
  const l = c as Layer3DClip;
  const items = maskItems(l.mask);
  if (!items.some((it) => it.edits?.some((e) => e.from !== undefined))) return;
  l.mask = fromMaskItems(items.map((it) => (it.edits?.length ? { ...it, edits: retimeEdgeEdits(it.edits, newDur, map) } : it)))!;
}

/** O arquivo serve no lugar do que o clipe usa? */
/** Quanto dura na linha do tempo o arquivo inteiro (a partir de `inn`) posto neste clipe, na velocidade dele. */
export function swapDuration(p: Project, c: MediaClip, mediaId: string, inn = 0): number {
  const m = p.media.find((x) => x.id === mediaId)!;
  return Math.max(MIN_DURATION, Math.floor(((m.duration - inn) / speedOf(c)) * 1000) / 1000);
}

export function swapFits(c: Clip, m: MediaItem): boolean {
  if (c.kind === 'image') return !!m.still;
  if (c.kind === 'video') return !m.still && m.width > 0;
  return c.kind === 'audio' && !m.still && m.hasAudio;
}

/**
 * Dois setKeyframes na mesma camada e propriedade, na mesma etapa: o segundo apaga os pontos do primeiro (a menos que
 * mande "replace": false). Um aviso por propriedade, para quem mandou juntar as listas.
 */
export function repeatedKeyframes(steps: { label?: string; ops: Op[] }[]): string[] {
  const out: string[] = [];
  steps.forEach((s, i) => {
    /** Por camada e propriedade: os grupos já escritos ('' = sem grupo). Sem grupo, o de agora apaga todos. */
    const seen = new Map<string, Set<string>>();
    const told = new Set<string>();
    for (const o of Array.isArray(s?.ops) ? s.ops : []) {
      if (!isObj(o) || o.op !== 'setKeyframes') continue;
      const key = JSON.stringify([o.clipId, o.prop]);
      const groups = seen.get(key) ?? new Set<string>();
      if ((o.group === undefined ? groups.size > 0 : groups.has(o.group)) && o.replace !== false && !told.has(key)) {
        told.add(key);
        out.push(`Etapa ${i + 1}: há mais de um setKeyframes em "${o.prop}" da camada "${o.clipId}", e o último apagou os pontos dos anteriores. Para ficar com todos, junte as listas num só ou mande "replace": false nos seguintes.`);
      }
      seen.set(key, groups.add(o.group ?? ''));
    }
  });
  return out;
}

/** Os pontos do setKeyframes, um por um. */
function keysOps(p: Project, o: Extract<Op, { op: 'setKeyframes' }>): Op[] {
  const c = findClip(p, o.clipId)!;
  const clear = o.replace !== false && !!c.props[o.prop]?.keyframes.length;
  return [
    ...(clear ? [{ op: 'clearKeyframes' as const, clipId: c.id, prop: o.prop, ...(o.group !== undefined ? { group: o.group } : {}) }] : []),
    ...o.keys.map(([t, v]): Op => ({ op: 'setKeyframe', clipId: c.id, prop: o.prop, t: round(t), v, ease: o.ease ?? 'linear', ...(o.even ? { even: true } : {}), ...(o.group !== undefined ? { group: o.group } : {}) })),
  ];
}

/** Os pontos de animação do followShape. */
function shapeFollow(p: Project, o: Extract<Op, { op: 'followShape' }>): Op[] | { error: string } {
  const c = findClip(p, o.clipId);
  if (c?.kind !== 'video') return { error: 'followShape vale para a máscara por pontos de um vídeo.' };
  if (c.threeD) return { error: 'Com o 3D ligado, a máscara não segue o objeto (desligue o 3D do vídeo).' };
  const s = solveStore.get(o.solveId);
  if (!s) return { error: `O caminho "${o.solveId}" não existe mais: use track_point de novo.` };
  if (s.mediaId !== c.mediaId || s.kind !== 'surface') return { error: 'Use o solveId do track_point feito neste vídeo.' };
  return followShapeOps(p, c, o.index ?? 0, s, o.time ?? toTimeline(c, s.t0), planePx(p, c), o.tolerance);
}

/** Até onde (px do vídeo final) o ponto x/y de um setEdgeEdit pode ficar da borda da máscara. */
const EDGE_XY_NEAR = 40;

/** O instante (s da linha do tempo) do x/y de um setEdgeEdit: time, ou o começo do trecho (from), ou o do clipe. */
function edgeXYTime(c: Clip, e: Record<string, unknown>): number {
  if (isNum(e.time)) return e.time;
  if (isNum(e.from)) return c.start + e.from;
  return c.start;
}

/** O meio do trecho de um ajuste da borda (s do clipe); 0 no do clipe todo. */
const edgeEditMid = (e: EdgeEdit): number => (e.from !== undefined && e.to !== undefined ? (e.from + e.to) / 2 : 0);

/** As primitivas do pincel da borda: a máscara com o ajuste posto, mudado ou tirado. */
function edgeEditOps(p: Project, o: Extract<Op, { op: 'setEdgeEdit' } | { op: 'removeEdgeEdit' }>): Op[] {
  const c = findClip(p, o.clipId)!;
  const i = o.index ?? 0;
  const it = maskItems((c as Layer3DClip).mask)[i];
  const n = it.points!.length;
  const edits = [...(it.edits ?? [])];
  if (o.op === 'removeEdgeEdit') {
    const next = o.all ? [] : edits.filter((e) => e.id !== o.id);
    return [{ op: 'updateClip', clipId: c.id, set: { mask: withItemAt(c, i, { ...it, edits: next }) } }];
  }
  const raw = { ...(o.edit as Record<string, unknown>) };
  // O lugar pela tela vira o lugar no contorno (o que fica guardado: anda junto com a borda na forma animada).
  if (isNum(raw.x) && isNum(raw.y)) {
    const q = edgePlaceAt(p, c, i, edgeXYTime(c, raw), raw.x, raw.y);
    if ('at' in q) raw.at = q.at;
  }
  delete raw.x;
  delete raw.y;
  delete raw.time;
  const at = edits.findIndex((e) => e.id === raw.id);
  // Os números que chegam são px do vídeo final. Um traço antigo (px do plano) passa para px do vídeo final antes de
  // juntar, sem mudar o que aparece (com o Tamanho do meio do trecho dele).
  const base: Partial<EdgeEdit> = at >= 0 ? edgeEditToFinal(edits[at], finalPxPerPlanePx(c, c.start + edgeEditMid(edits[at]))) : {};
  const merged: Record<string, unknown> = { ...base, ...raw, px: 'final' };
  // null nos dois: vale no clipe todo.
  if (raw.from === null || raw.to === null) {
    delete merged.from;
    delete merged.to;
    delete merged.fade;
  }
  const ed = readEdgeEdit(merged, n, typeof raw.id === 'string' && raw.id ? raw.id : newId('borda'));
  if (!ed) return [];
  if (at >= 0) edits[at] = ed;
  else edits.push(ed);
  return [{ op: 'updateClip', clipId: c.id, set: { mask: withItemAt(c, i, { ...it, edits }) } }];
}

/** A forma de agora (no tempo `t` do clipe) da máscara da propriedade `prop`: a animada ou a parada. */
function shapeNow(c: Clip, prop: string, t: number): [number, number][] {
  const i = maskPathIndex(prop);
  const pts = pathPointsAt(c, i, t) ?? [];
  return pts.map((q) => [Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100]);
}

/** A forma da máscara da propriedade `prop` fica parada em `pts` (sem pontos de animação). */
function settleShape(c: Clip, prop: string, pts: [number, number][]): void {
  const i = maskPathIndex(prop);
  const it = maskItems((c as Layer3DClip).mask)[i];
  if (!it?.points || it.points.length !== pts.length) return;
  (c as Layer3DClip).mask = withItemAt(c, i, { ...it, points: withPts(it.points, pts) });
}

/** As máscaras do clipe com a de `i` trocada (no formato guardado). */
function withItemAt(c: Clip, i: number, it: MaskItem): ClipMask {
  const items = maskItems((c as Layer3DClip).mask);
  items[i] = it;
  return fromMaskItems(items)!;
}

/** Transforma macros (animate) em operações primitivas e preenche ids. */
/** Aplica e devolve só o projeto (para quem monta camadas num projeto de rascunho). */
const plainApply = (p: Project, ops: Op[]): Project => applyOps(p, ops).project;

/**
 * Aparar um grupo com personagens (uma cena pronta, ou um personagem só): o que ia até a ponta vai junto, e os movimentos
 * são refeitos no tamanho novo, para a cena esticada não acabar parada. null: não é um grupo assim.
 */
function trimFigures(p: Project, o: Extract<Op, { op: 'trimClip' }>): Op[] | null {
  const root = findClip(p, o.clipId)!;
  if (root.kind !== 'shape' || !isGroup(root)) return null;
  const all = [root, ...groupMembers(p, root.id)];
  const figures = all.filter((c) => figureInfo(c));
  if (!figures.length) return null;
  const edge = (c: Clip) => (o.edge === 'start' ? c.start : c.start + c.duration);
  const left = (c: Clip) => c.duration + (o.edge === 'start' ? -o.delta : o.delta);
  const going = all.filter((c) => Math.abs(edge(c) - edge(root)) < 0.01 && left(c) >= MIN_DURATION - EPS);
  const ids = new Set(going.map((c) => c.id));
  // Só o grupo e as legendas (a fala que os gestos seguem): o resto do projeto não muda.
  let q: Project = structuredClone({ ...p, tags: [], clips: [...all, ...p.clips.filter((c) => c.kind === 'caption' && !all.includes(c))] });
  for (const c of going) applyPrimitive(q, { ...o, clipId: c.id, ripple: false });
  const moves: Op[] = [];
  const shift = o.edge === 'start' ? -o.delta : 0;
  for (const f of figures) {
    if (!ids.has(f.id)) continue;
    const now = findClip(q, f.id)!;
    const tags = runsOf(q, now).map((r) => r.tag);
    for (const r of runsOf(p, f)) {
      const from = r.from < 0.05 ? 0 : round(Math.max(0, r.from + shift));
      const to = r.to > f.duration - 0.05 ? now.duration : round(Math.min(now.duration, r.to + shift));
      if (o.edge === 'end' && to === r.to) continue;
      const tag = tags.includes(r.tag) ? { tag: r.tag } : {};
      if (to - from >= 0.5) moves.push({ op: 'moveFigure', clipId: f.id, move: r.move, from, to, force: r.force, speed: r.speed, seed: r.seed, ...tag, ...(r.speech ? { speech: r.speech.map(([a, b]): [number, number] => [round(a + shift), round(b + shift)]) } : {}) });
      else if ('tag' in tag) moves.push({ op: 'moveFigure', clipId: f.id, move: null, ...tag });
    }
  }
  if (moves.length) q = applyOps(q, moves).project;
  return q.clips.filter((c) => ids.has(c.id)).map((clip): Op => ({ op: 'writeClip', clip }));
}

export function expandOp(p: Project, o: Op): Op[] {
  if (o.op === 'addClip') {
    const s = o.clip;
    // Um título novo nasce à vista: com camadas de número em "Na frente" por ali, ele entra na altura da maior delas
    // (e, na mesma altura, os textos ficam por cima das formas).
    const start = s.start ?? 0;
    const level = s.kind === 'title' && s.level === undefined && !(s.parentId && isGroup(findClip(p, s.parentId)!)) ? topLevelAt(p, start, start + (s.duration ?? 3)) : 0;
    // A Onda em círculo nasce por cima de tudo o que está na tela enquanto ela passa (o anel fica na frente das duas cenas).
    const over = s.kind === 'shape' && s.wave && s.level === undefined ? Math.min(LEVEL_MAX, topLevelAt(p, start, start + (s.duration ?? WAVE_DURATION)) + 1) : 0;
    if (!s.id || level > 0 || over > 0) return [{ ...o, clip: { ...s, id: s.id ?? newId(ID_PREFIX[s.kind]), ...(level > 0 ? { level } : {}), ...(over > 0 ? { level: over } : {}) } }];
  }
  if (o.op === 'detachAudio' && !o.newId) return [{ ...o, newId: newId('aud') }];
  if (o.op === 'splitClip' && !o.newId) {
    const kind = findClip(p, o.clipId)!.kind;
    return [{ ...o, newId: newId(ID_PREFIX[kind]) }];
  }
  // O visual da camada mora no próprio clipe: fixar o valor é mudar o campo de sempre.
  if (o.op === 'setProperty' && propDef(o.prop)?.look)
    return [{ op: 'updateClip', clipId: o.clipId, set: lookPatch(o.prop, isRgbProp(o.prop) ? numToColor(o.value) : o.value) as ClipChanges }];
  if (o.op === 'setKeyframe' && !o.keyframeId) {
    // Edita o ponto que já está nesse instante (do mesmo grupo, se o grupo foi informado).
    const c = findClip(p, o.clipId);
    const near = (c?.props[o.prop]?.keyframes ?? []).filter((k) => Math.abs(k.t - o.t) < SAME_T && (o.group === undefined || sameGroup(k.group, o.group)));
    const existing = near[near.length - 1];
    return [{ ...o, keyframeId: existing?.id ?? newId('kf') }];
  }
  if (o.op === 'removeRanges') return planRemoveRanges(p, o.ranges, removeRangesOptions(o));
  if (o.op === 'overlapSeams') return overlapSeamOps(p, o.seams);
  if (o.op === 'addTag' && (o.tag.id === undefined || o.tag.n === undefined || o.tag.color === undefined)) {
    const n = o.tag.n ?? nextTagNumber(p);
    return [{ op: 'addTag', tag: { ...o.tag, id: o.tag.id ?? newId('tag'), n, color: o.tag.color ?? tagColorFor(n) } }];
  }
  if (o.op === 'setTransition') {
    const a = (o.clipId !== undefined ? findClip(p, o.clipId) : seamNear(p, o.at!)) as VideoClip;
    if (o.type === null) return [{ op: 'setTransition', clipId: a.id, type: null }];
    const b = partnerOf(p, a)!;
    const def = transitionDef(o.type)!;
    const cur = a.transitionOut;
    const duration = round(Math.max(TRANSITION_MIN, Math.min(o.duration ?? cur?.duration ?? def.duration, maxTransitionDuration(a, b))));
    const prim: Op = { op: 'setTransition', clipId: a.id, type: o.type, duration };
    if (def.directional) {
      // A direção que estava continua, menos entre andar e girar (o giro só tem dois sentidos; novo, começa no horário).
      const kept = cur && !!transitionDef(cur.type)?.turns === !!def.turns ? cur.direction : undefined;
      prim.direction = o.direction ?? kept ?? (def.turns ? 'right' : 'left');
    }
    return [prim];
  }
  if (o.op === 'setColor') {
    const ids = o.clipIds === 'all' ? p.clips.filter((c) => c.kind === 'video' && !trackLocked(p, c)).map((c) => c.id) : o.clipIds;
    return ids.map((id) => {
      const c = findClip(p, id)!;
      let set = o.set;
      if (set && o.relative) {
        // Soma ao valor de agora (no começo do clipe) e fica dentro do limite de cada controle.
        set = Object.fromEntries(
          Object.entries(set).map(([k, v]) => {
            const d = propDef(k)!;
            const cur = o.reset ? d.default : evalProp(c.props[k], 0, d.default);
            return [k, Math.min(d.max, Math.max(d.min, round(cur + v)))];
          }),
        );
      }
      const prim: Op = { op: 'setClipColor', clipId: id };
      if (o.reset) prim.reset = true;
      if (set) prim.set = set;
      if (o.curves !== undefined) prim.curves = o.curves;
      if (o.look !== undefined) prim.look = o.look;
      return prim;
    });
  }
  if (o.op === 'styleCaptions') {
    const ids = o.clipIds === 'all' ? p.clips.filter((c) => c.kind === 'caption' && !trackLocked(p, c)).map((c) => c.id) : o.clipIds;
    return ids.map((clipId) => ({ op: 'updateClip', clipId, set: { ...(o.preset !== undefined ? { preset: o.preset } : {}), ...(o.style !== undefined ? { style: o.style } : {}) } }));
  }
  // Modelo de título: as operações do modelo já aplicadas (ids, máscara e pontos prontos), num passo só.
  if (o.op === 'addTemplate') {
    // A faixa atrás do título fica na mesma altura que ele, na frente do que já está ali.
    const ops = templateOps(p, o);
    const level = Math.max(0, topLevelAt(p, o.at ?? 0, (o.at ?? 0) + (o.duration ?? titleTemplate(o.template)!.duration)));
    return applyOps(p, level ? ops.map((x): Op => (x.op === 'addClip' ? { ...x, clip: { ...x.clip, level } } : x)) : ops).applied;
  }
  if (o.op === 'captionToTitles') return applyOps(p, captionTitleOps(p, findClip(p, o.clipId) as CaptionClip, o.by, o.id)).applied;
  if (o.op === 'addBackground') return applyOps(p, backgroundOps(p, o)).applied;
  if (o.op === 'addPiece') return applyOps(p, pieceOps(p, o)).applied;
  if (o.op === 'addDrawing') return applyOps(p, drawingOps(p, o)).applied;
  if (o.op === 'addFigure') return applyOps(p, figureOps(p, o)).applied;
  // Montada à parte: ela só depende do projeto no nível, no nome e no que há embaixo dela.
  if (o.op === 'addScene') return applyOps({ ...p, clips: [], tags: [] }, sceneOps(p, o)).applied;
  if (o.op === 'moveFigure') return applyOps(p, moveOps(p, o)).applied;
  if (o.op === 'trimClip') {
    const figures = trimFigures(p, o);
    if (figures) return figures;
  }
  if (o.op === 'paintFigure') return applyOps(p, paintOps(p, o)).applied;
  if (o.op === 'addMap') return applyOps(p, mapOps(p, o)).applied;
  if (o.op === 'addToMap') return applyOps(p, addToMapOps(p, o)).applied;
  if (o.op === 'addChat') return applyOps(p, chatClips(p, o, plainApply).map((clip): Op => ({ op: 'insertClip', clip }))).applied;
  if (o.op === 'setChat') return applyOps(p, planChat(p, o, plainApply).ops).applied;
  if (o.op === 'arrange') return applyOps(p, arrangeOps(p, o)).applied;
  if (o.op === 'beatCut') return applyOps(p, planBeatCuts(p, o.clipIds, o.every).ops).applied;
  if (o.op === 'click') return applyOps(p, clickOps(p, o)).applied;
  if (o.op === 'addEffect') return applyOps(p, effectOps(p, o)).applied;
  if (o.op === 'addSoundEffect') return applyOps(p, soundEffectOps(p, o)).applied;
  if (o.op === 'cameraPass') return applyOps(p, cameraPassOps(p, o)).applied;
  if (o.op === 'addShine') return applyOps(p, addShineOps(p, o)).applied;
  if (o.op === 'textEffect') {
    if (o.effect === null) return [{ op: 'updateClip', clipId: o.clipId, set: { textFx: o.slot ? { [o.slot]: null } : null } }];
    const slot = slotOf(o.effect)!;
    const pick: Partial<TextFxPick> = { effect: o.effect as TextFxPick['effect'] };
    if (o.duration !== undefined) pick.duration = o.duration;
    if (o.amount !== undefined) pick.amount = o.amount;
    if (o.colors !== undefined) pick.colors = o.colors.map((c) => c.trim());
    if (o.soft !== undefined) pick.soft = o.soft;
    for (const k of [...CURVE_KEYS, ...FX_EXTRA_KEYS, ...TYPING_KEYS]) if (o[k] !== undefined) (pick as Record<string, unknown>)[k] = o[k];
    return [{ op: 'updateClip', clipId: o.clipId, set: { textFx: { [slot]: pick } } }];
  }
  if (o.op === 'followTrack') return followOps(p, findClip(p, o.clipId) as VideoClip, trackStore.get(o.trackId)!, o.target, { size: o.size, tolerance: o.tolerance });
  if (o.op === 'glue3d') return glueOps(p, o);
  if (o.op === 'pin') return applyOps(p, pinOps(p, o)).applied;
  if (o.op === 'matchLayer') {
    const plan = planMatch(p, o);
    if ('error' in plan) throw new Error(plan.error);
    return applyOps(p, plan.ops).applied;
  }
  if (o.op === 'sceneZoom') return sceneZoomOps(p, o, applyOps);
  if (o.op === 'cutZoom') return cutZoomOps(p, o, applyOps);
  if (o.op === 'paintCutout') {
    const plan = planPaint(p, o, newId('trc'));
    if ('error' in plan) throw new Error(plan.error);
    return [{ op: 'setPaint', clipId: o.clipId, strokes: plan.strokes.length ? plan.strokes : null }];
  }
  if (o.op === 'erase') {
    const plan = planErase(p, o, newId('apg'));
    if ('error' in plan) throw new Error(plan.error);
    return [{ op: 'setErase', clipId: o.clipId, items: plan.items.length ? plan.items : null }];
  }
  if (o.op === 'group') return applyOps(p, groupOps(p, o)).applied;
  if (o.op === 'ungroup') return applyOps(p, ungroupOps(p, o.clipId)).applied;
  if (o.op === 'offsetProperty') return applyOps(p, moveAll(findClip(p, o.clipId)!, o.prop, o.by)).applied;
  if (o.op === 'simplifyKeyframes') return applyOps(p, simplifyOps(p, findClip(p, o.clipId)!, o.props ?? SMOOTH_PROPS, o.tolerance ?? 0.5, o.smooth ?? 0)).applied;
  if (o.op === 'removeClip') {
    // Apagar um grupo apaga o que está dentro (Desagrupar solta).
    const c = findClip(p, o.clipId)!;
    return isGroup(c) ? [...groupMembers(p, c.id).map((m): Op => ({ op: 'removeClip', clipId: m.id })), o] : [o];
  }
  if (o.op === 'shiftClips') {
    // Um grupo anda no tempo com as camadas dele.
    if (o.alone) return [o];
    const ids = new Set(o.clipIds);
    for (const id of o.clipIds) if (isGroup(findClip(p, id)!)) for (const m of groupMembers(p, id)) ids.add(m.id);
    return [ids.size === o.clipIds.length ? o : { ...o, clipIds: [...ids] }];
  }
  if (o.op === 'updateClip' && (o.set.start !== undefined || o.set.threeD !== undefined) && isGroup(findClip(p, o.clipId)!)) {
    // O grupo leva as camadas dele: no tempo, e para o espaço 3D (ou de volta).
    const c = findClip(p, o.clipId)!;
    const { start, ...set } = o.set;
    const { threeD } = set;
    const inside = groupMembers(p, c.id);
    const delta = start === undefined ? 0 : round(start - c.start);
    // O tempo vai numa operação só, com o grupo e as camadas: a proposta passa por aqui de novo ao ser aceita, e um
    // `start` que continuasse no pedido levaria as camadas duas vezes.
    const move = inside.length > 0 && Math.abs(delta) > EPS;
    const ops: Op[] = !move ? [o] : Object.keys(set).length ? [{ ...o, set }] : [];
    if (move) ops.push({ op: 'shiftClips', clipIds: [c.id, ...inside.map((m) => m.id)], delta });
    if (threeD !== undefined) for (const m of inside) if (is3D(m) !== threeD) ops.push({ op: 'updateClip', clipId: m.id, set: { threeD } });
    return ops;
  }
  if (o.op === 'updateClip' && o.set.text !== undefined) {
    // O texto de um balão da Conversa: a lista dela muda junto, e as mensagens de baixo se arrumam.
    const hit = chatMessageOf(p, o.clipId);
    if (hit && hit.message.text !== o.set.text && o.set.text.trim()) {
      const { text, ...set } = o.set;
      const messages = hit.home.group!.chat!.messages.map(({ id }) => (id === hit.message.id ? { id, text } : { id }));
      const ops: Op[] = [{ op: 'setChat', clipId: hit.home.id, messages }];
      if (Object.keys(set).length) ops.push({ ...o, set });
      return applyOps(p, ops).applied;
    }
  }
  if (o.op === 'setMask') return setMaskOps(p, o);
  if (o.op === 'setMaskShape') return setMaskShapeOps(p, o);
  if (o.op === 'setEdgeEdit' || o.op === 'removeEdgeEdit') return edgeEditOps(p, o);
  if (o.op === 'setKeyframes') return applyOps(p, keysOps(p, o)).applied;
  if (o.op === 'swapMedia' && o.whole) {
    const c = findClip(p, o.clipId) as MediaClip;
    const duration = swapDuration(p, c, o.mediaId, o.in);
    const ops: Op[] = [{ op: 'swapMedia', clipId: c.id, mediaId: o.mediaId, in: o.in ?? 0 }];
    if (duration > c.duration) ops.push({ op: 'updateClip', clipId: c.id, set: { duration } });
    if (o.push) ops.push(...pushAfter(p, c.start + c.duration, duration - c.duration, c.id));
    return ops;
  }
  if (o.op === 'swapMedia' && o.in === undefined) {
    const c = findClip(p, o.clipId)!;
    // Uma imagem não tem começo nem duração de arquivo.
    if (!isMediaClip(c)) return [o];
    // Arquivo mais curto: começa antes e, se nem assim couber, o clipe encurta.
    const m = p.media.find((x) => x.id === o.mediaId)!;
    const need = isFrozen(c) ? 0 : c.duration * speedOf(c);
    return [{ ...o, in: round(Math.max(0, Math.min(c.in, m.duration - Math.max(need, MIN_DURATION)))) }];
  }
  if (o.op === 'followShape') {
    const ops = shapeFollow(p, o);
    if ('error' in ops) throw new Error(ops.error);
    return applyOps(p, ops).applied;
  }
  if (o.op === 'separateImage') return applyOps(p, separateOps(p, o)).applied;
  if (o.op === 'followEdge') {
    const tr = edgeTrackStore.get(o.edgeTrackId)!;
    const c = findClip(p, tr.clipId)!;
    const plane = planePx(p, c);
    const box = (k: 'W' | 'H') => evalProp(c.props[maskPropName(tr.index, k)], tr.frames[0].t, propDef(maskPropName(tr.index, k))!.default) / 100;
    return applyOps(p, followEdgeOps(p, tr, box('W') * plane.w, box('H') * plane.h, o.tolerance)).applied;
  }
  if (o.op === 'setMatte') {
    const c = findClip(p, o.clipId) as Layer3DClip;
    if (o.remove) return [{ op: 'updateClip', clipId: c.id, set: { matte: null } }];
    const cur = c.matte;
    const mode = o.mode ?? cur?.mode ?? 'alpha';
    const matte: ClipMatte = { clipId: o.source ?? cur!.clipId, mode, ...(mode !== 'person' && (o.invert ?? cur?.invert) ? { invert: true } : {}) };
    return [{ op: 'updateClip', clipId: c.id, set: { matte } }];
  }
  if (o.op === 'freezeFrame') {
    const c = freezeTarget(p, o.at, o.clipId)!;
    const pl = freezePlacement(c, round(o.at), p.settings.fps);
    if (o.push === false) {
      // No lugar: o quadro parado cobre os próximos segundos do próprio vídeo, que continua depois dele de onde estaria
      // (esse trecho do vídeo não aparece, e o som dele fica mudo). Nada mais sai do lugar.
      const at = round(Math.max(c.start, o.at));
      const left = round(c.start + c.duration - at);
      const d = round(Math.min(o.duration ?? FREEZE_DEFAULT, left));
      const freeze: Op = { op: 'insertFreeze', clipId: c.id, t: round(at - c.start), start: at, duration: d, newId: newId('vid') };
      const rest = round(left - d);
      const starts = at - c.start < MIN_DURATION - EPS;
      // O que sobra depois do quadro parado é curto demais para ser um pedaço: o vídeo acaba no quadro parado.
      if (rest < MIN_DURATION - EPS) return starts ? [freeze, { op: 'removeClip', clipId: c.id }] : [freeze, { op: 'trimClip', clipId: c.id, edge: 'end', delta: -left, ripple: false }];
      // Aparar o começo de um vídeo deixa-o no lugar: depois ele anda para o fim do quadro parado.
      if (starts) return [freeze, { op: 'trimClip', clipId: c.id, edge: 'start', delta: d, ripple: false }, { op: 'shiftClips', clipIds: [c.id], delta: d }];
      const after = newId('vid');
      return [freeze, { op: 'splitClip', clipId: c.id, at, newId: after }, { op: 'trimClip', clipId: after, edge: 'start', delta: d, ripple: false }, { op: 'shiftClips', clipIds: [after], delta: d }];
    }
    const d = round(o.duration ?? FREEZE_DEFAULT);
    const at = round(pl.at);
    // Primeiro o pedaço parado (cópia do vídeo inteiro, antes de dividir), depois a divisão e o empurrão do resto.
    const freeze: Op = { op: 'insertFreeze', clipId: c.id, t: round(pl.t), start: at, duration: d, newId: newId('vid') };
    return [freeze, ...planInsert(p, at, d, pl.edge === 'middle' ? [c.id] : []).ops];
  }
  if (o.op === 'pasteClips') {
    const read = o.clips.map((raw) => pastedClip(withPastedMedia(p, o.media), raw));
    // A mídia que falta neste projeto entra junto; a que já está nele (o mesmo arquivo) é a que vale.
    const media = new Map<string, string>();
    const added: MediaItem[] = [];
    for (const m of o.media ?? []) {
      const same = p.media.find((x) => x.path === m.path);
      if (!same && !read.some((c) => 'mediaId' in c && c.mediaId === m.id)) continue;
      const taken = !same && p.media.some((x) => x.id === m.id);
      if (!same) added.push(taken ? { ...m, id: newId('med') } : m);
      media.set(m.id, same?.id ?? added[added.length - 1].id);
    }
    const ids = new Map(read.map((c) => [c.id, newId(ID_PREFIX[c.kind])]));
    const clips = relinkClips({ ...p, media: [...p.media, ...added] }, read, ids, media);
    const { origin, span } = clipsSpan(clips);
    let at = round(o.at);
    const ops: Op[] = added.map((m): Op => ({ op: 'addMedia', media: m }));
    // Com vídeo entre os colados, abre espaço na agulha (inserir); sem vídeo, os textos e gráficos ficam por cima.
    if (clips.some((c) => c.kind === 'video')) {
      const ins = planInsert(p, at, span, 'all');
      at = ins.at;
      ops.push(...ins.ops);
    }
    for (const c of clips) ops.push({ op: 'insertClip', clip: { ...c, start: round(at + (c.start - origin)), props: freshKeyframeIds(c.props) } });
    return ops;
  }
  if (o.op === 'updateClip' && o.set.speed !== undefined && o.ripple !== false) {
    // Velocidade num vídeo: o que vem depois anda junto (como aparar) e as legendas de dentro acompanham a fala.
    return [{ ...o, ripple: false }, ...speedRippleOps(p, o)];
  }
  if (o.op === 'trimClip') {
    const c = findClip(p, o.clipId)!;
    // Um vídeo numa linha de cima (por cima de outro) é uma camada: aparar não empurra nada.
    if (o.ripple === false || c.kind !== 'video' || videoRow(c)) return [{ ...o, ripple: false }];
    // Vídeo: aparar vale como apagar (ou abrir) o pedaço em todas as faixas; o ripple sai do mesmo planejador.
    return [{ ...o, ripple: false }, ...trimRipple(p, c, o.edge, o.delta)];
  }
  if (o.op !== 'animate') return [o];
  const c = findClip(p, o.clipId)!;
  const pr = ANIMATION_PRESETS.find((x) => x.name === o.preset)!;
  const { start, end, kind } = animateRange(c, o);
  // As da máscara têm grupos próprios: abrir a máscara e entrar (aparecer, subir...) podem andar juntos.
  const maskish = pr.needs === 'mask';
  const group = o.group ?? (kind === 'in' ? (maskish ? 'mascara-entrada' : 'entrada') : kind === 'out' ? (maskish ? 'mascara-saida' : 'saida') : o.preset);
  const easeIn: Easing = pr.ease ?? 'easeOut';
  const easeOut: Easing = pr.ease ?? 'easeIn';
  /**
   * Valor-base de cada propriedade, sem o próprio grupo (reaplicar é idempotente).
   * Entrada: o valor onde ela termina; saída: onde ela começa; zoom do clipe
   * inteiro: o valor de repouso (sem entrada/saída).
   */
  const base = (prop: string) => {
    const ap = c.props[prop];
    const d = propDef(prop)!;
    if (!ap) return (d.look ? lookNow(c, prop, c.start) : undefined) ?? d.default;
    const others = ap.keyframes.filter((k) => (kind === 'span' ? k.group === undefined : k.group !== group));
    const at = kind === 'in' ? end : start;
    return others.length ? evalProp({ value: ap.value, keyframes: others }, at, d.default) : ap.value;
  };
  const off = 60;
  const ops: Op[] = [{ op: 'clearKeyframes', clipId: c.id, group }];
  const clampT = (t: number) => Math.min(c.duration, Math.max(0, round(t)));
  const kf = (prop: string, t: number, v: number, ez: Easing) => {
    const d = propDef(prop)!;
    ops.push({ op: 'setKeyframe', clipId: c.id, prop, t: clampT(t), v: Math.min(d.max, Math.max(d.min, round(v))), ease: ez, group, keyframeId: newId('kf') });
  };
  const inOut = (prop: string, from: number, to: number) => {
    const ez = pr.kind === 'out' ? easeOut : easeIn;
    kf(prop, start, from, ez);
    kf(prop, end, to, 'linear');
  };
  const W = p.settings.width;
  const H = p.settings.height;
  /**
   * Um ciclo passa pelos valores de `peaks` (o último volta ao repouso) e se repete no trecho, começando e
   * terminando em `rest`: no máximo 60 ciclos (num clipe longo, cada ciclo fica mais lento).
   */
  const wave = (prop: string, rest: number, peaks: number[], period: number, ez: Easing) => {
    const span = end - start;
    const cycles = Math.max(1, Math.min(60, Math.round(span / period)));
    const n = cycles * peaks.length;
    for (let j = 0; j <= n; j++) kf(prop, start + (span * j) / n, j === 0 || j === n ? rest : peaks[(j - 1) % peaks.length], j === n ? 'linear' : ez);
  };
  const by = base('y');
  const bx = base('x');
  const bs = base('scale');
  const bo = base('opacity');
  switch (o.preset) {
    case 'fadeIn':
      inOut('opacity', 0, bo);
      break;
    case 'fadeOut':
      inOut('opacity', bo, 0);
      break;
    case 'slideUpIn':
      inOut('y', by + off, by);
      inOut('opacity', 0, bo);
      break;
    case 'slideDownIn':
      inOut('y', by - off, by);
      inOut('opacity', 0, bo);
      break;
    case 'slideLeftIn':
      inOut('x', bx + off * 2, bx);
      inOut('opacity', 0, bo);
      break;
    case 'slideRightIn':
      inOut('x', bx - off * 2, bx);
      inOut('opacity', 0, bo);
      break;
    case 'slideUpOut':
      inOut('y', by, by - off);
      inOut('opacity', bo, 0);
      break;
    case 'slideDownOut':
      inOut('y', by, by + off);
      inOut('opacity', bo, 0);
      break;
    case 'popIn':
      inOut('scale', bs * 0.6, bs);
      inOut('opacity', 0, bo);
      break;
    case 'popOut':
      inOut('scale', bs, bs * 0.6);
      inOut('opacity', bo, 0);
      break;
    case 'slowZoom':
      kf('scale', start, bs, 'linear');
      kf('scale', end, bs * 1.15, 'linear');
      break;
    // Pelas bordas: o deslocamento de um quadro inteiro tira do quadro qualquer camada que caiba nele.
    case 'enterLeft':
      inOut('x', bx - W, bx);
      break;
    case 'enterRight':
      inOut('x', bx + W, bx);
      break;
    case 'dropIn':
      inOut('y', by - H, by);
      break;
    case 'riseIn':
      inOut('y', by + H, by);
      break;
    case 'zoomIn':
      inOut('scale', bs * 1.8, bs);
      inOut('opacity', 0, bo);
      break;
    case 'springIn':
      inOut('scale', bs * 0.3, bs);
      // A opacidade não pode passar de 1 com a mola: aparece reta no primeiro terço.
      kf('opacity', start, 0, 'linear');
      kf('opacity', start + (end - start) * 0.35, bo, 'linear');
      break;
    case 'exitLeft':
      inOut('x', bx, bx - W);
      break;
    case 'exitRight':
      inOut('x', bx, bx + W);
      break;
    case 'dropOut':
      inOut('y', by, by + H);
      break;
    case 'zoomOut':
      inOut('scale', bs, bs * 1.6);
      inOut('opacity', bo, 0);
      break;
    case 'crossRight':
      kf('x', start, bx - W, easeIn);
      kf('x', end, bx + W, 'linear');
      break;
    case 'crossLeft':
      kf('x', start, bx + W, easeIn);
      kf('x', end, bx - W, 'linear');
      break;
    case 'crossUp':
      kf('y', start, by + H, easeIn);
      kf('y', end, by - H, 'linear');
      break;
    case 'crossDown':
      kf('y', start, by - H, easeIn);
      kf('y', end, by + H, 'linear');
      break;
    // Letreiro: uns 120 px por segundo a partir de onde a camada está (o texto longo continua cobrindo o quadro).
    case 'driftLeft':
    case 'driftRight':
    case 'driftUp':
    case 'driftDown': {
      const dist = Math.min(4000, 120 * (end - start));
      const horiz = o.preset === 'driftLeft' || o.preset === 'driftRight';
      const sign = o.preset === 'driftLeft' || o.preset === 'driftUp' ? -1 : 1;
      const prop = horiz ? 'x' : 'y';
      const b0 = horiz ? bx : by;
      kf(prop, start, b0 - (sign * dist) / 2, 'linear');
      kf(prop, end, b0 + (sign * dist) / 2, 'linear');
      break;
    }
    case 'blink': {
      // Some e volta a cada 0,1 s (no máximo 60 piscadas), e termina visível.
      const n = Math.max(2, Math.min(120, Math.round((end - start) / 0.1)));
      for (let j = 0; j <= n; j++) kf('opacity', start + ((end - start) * j) / n, j === n || j % 2 === 0 ? bo : 0, j === n ? 'linear' : 'hold');
      break;
    }
    case 'pulse':
      wave('scale', bs, [bs * 1.07, bs], 0.8, easeIn);
      break;
    case 'float':
      wave('y', by, [by - 10, by, by + 10, by], 2, easeIn);
      break;
    case 'shake': {
      const amp = [0, -14, 12, -10, 8, -6, 4, -2, 0];
      amp.forEach((d, i) => kf('x', start + ((end - start) * i) / (amp.length - 1), bx + d, i === amp.length - 1 ? 'linear' : easeIn));
      break;
    }
    case 'punch':
      kf('scale', start, bs, 'easeOut');
      kf('scale', start + (end - start) * 0.35, bs * 1.18, 'easeInOut');
      kf('scale', end, bs, 'linear');
      break;
    case 'kenBurns':
      kf('scale', start, bs, easeIn);
      kf('scale', end, bs * 1.2, 'linear');
      kf('x', start, bx, easeIn);
      kf('x', end, bx - W * 0.04, 'linear');
      break;
    // 3D: girar no eixo Y (como uma porta), virar no X, vir de longe ou ir para longe em Z.
    case 'maskRevealRight':
    case 'maskRevealLeft':
    case 'maskRevealUp':
    case 'maskRevealDown':
    case 'maskOpen':
    case 'maskWipeRight':
    case 'maskWipeLeft':
    case 'maskClose': {
      // A máscara abre (ou fecha) a partir do tamanho e do lugar de repouso dela; nas que andam, uma borda fica parada.
      const mx = base('maskX');
      const my = base('maskY');
      const mw = base('maskW');
      const mh = base('maskH');
      const horiz = o.preset === 'maskRevealRight' || o.preset === 'maskRevealLeft' || o.preset === 'maskWipeRight' || o.preset === 'maskWipeLeft';
      const vert = o.preset === 'maskRevealUp' || o.preset === 'maskRevealDown';
      // Onde fica a borda parada (em % do plano, a partir do centro).
      const fixed =
        o.preset === 'maskRevealRight' || o.preset === 'maskWipeLeft'
          ? mx - mw / 2
          : o.preset === 'maskRevealLeft' || o.preset === 'maskWipeRight'
            ? mx + mw / 2
            : o.preset === 'maskRevealUp'
              ? my + mh / 2
              : my - mh / 2;
      const opening = pr.kind === 'in';
      const pair = (prop: string, closed: number, open: number) => (opening ? inOut(prop, closed, open) : inOut(prop, open, closed));
      if (horiz) {
        pair('maskW', 0, mw);
        pair('maskX', fixed, mx);
      } else if (vert) {
        pair('maskH', 0, mh);
        pair('maskY', fixed, my);
      } else {
        pair('maskW', 0, mw);
        pair('maskH', 0, mh);
      }
      break;
    }
    case 'spinIn':
      inOut('rotY', base('rotY') - 90, base('rotY'));
      inOut('opacity', 0, bo);
      break;
    case 'flipIn':
      inOut('rotX', base('rotX') + 90, base('rotX'));
      inOut('opacity', 0, bo);
      break;
    case 'flyIn':
      inOut('z', base('z') - 1500, base('z'));
      inOut('opacity', 0, bo);
      break;
    case 'spinOut':
      inOut('rotY', base('rotY'), base('rotY') + 90);
      inOut('opacity', bo, 0);
      break;
    case 'flyOut':
      inOut('z', base('z'), base('z') - 1500);
      inOut('opacity', bo, 0);
      break;
    case 'turntable':
      kf('rotY', start, base('rotY'), easeIn);
      kf('rotY', end, base('rotY') + 360, 'linear');
      break;
    // Câmera: aproximar pela lente e girar em volta do ponto para onde ela olha.
    case 'pushIn':
      kf('zoom', start, base('zoom'), easeIn);
      kf('zoom', end, base('zoom') * 1.25, 'linear');
      break;
    case 'orbit':
      kf('rotY', start, base('rotY') - 20, easeIn);
      kf('rotY', end, base('rotY') + 20, 'linear');
      break;
    case 'pullOut':
      kf('zoom', start, base('zoom') * 1.25, easeIn);
      kf('zoom', end, base('zoom'), 'linear');
      break;
    case 'truckLeft':
    case 'truckRight': {
      const go = (o.preset === 'truckRight' ? 1 : -1) * W * 0.18;
      kf('x', start, bx - go, easeIn);
      kf('x', end, bx + go, 'linear');
      break;
    }
    case 'craneUp':
    case 'craneDown': {
      // O giro da câmera é em volta do ponto para onde ela olha: ela sobe e continua olhando para ele.
      const go = o.preset === 'craneUp' ? 16 : -16;
      const rx = base('rotX');
      kf('rotX', start, rx + go * 0.4, easeIn);
      kf('rotX', end, rx - go, 'linear');
      break;
    }
    case 'handheld':
      // Três balanços de tempos diferentes: não parece repetir.
      wave('x', bx, [W * 0.006, -W * 0.004, W * 0.003, -W * 0.007], 4.2, 'easeInOut');
      wave('y', by, [-H * 0.003, H * 0.004, -H * 0.005, H * 0.002], 3.1, 'easeInOut');
      wave('rotZ', base('rotZ'), [0.35, -0.25, 0.2, -0.4], 5.3, 'easeInOut');
      break;
    case 'vertigo': {
      // A distância cai e a lente abre na mesma proporção em cada instante: o que está no meio não muda de tamanho.
      const D = cameraDistance(W, H);
      const bz = base('z');
      const zoom = base('zoom');
      const steps = 12;
      for (let i = 0; i <= steps; i++) {
        const u = ease(easeIn, i / steps);
        const near = D * 0.45 * u;
        kf('z', start + ((end - start) * i) / steps, bz - near, 'linear');
        kf('zoom', start + ((end - start) * i) / steps, zoom * ((D + bz - near) / (D + bz || 1)), 'linear');
      }
      break;
    }
    case 'drawOn':
      kf('drawTo', start, base('drawFrom'), easeIn);
      kf('drawTo', end, base('drawTo'), 'linear');
      break;
    case 'drawOff':
      kf('drawFrom', start, base('drawFrom'), easeOut);
      kf('drawFrom', end, base('drawTo'), 'linear');
      break;
  }
  if (o.ease !== undefined || o.curve) {
    // Cada propriedade gera pontos em ordem de tempo. A curva pertence aos trechos
    // internos do preset, por isso o último ponto de cada propriedade fica como veio.
    const seenProps = new Set<string>();
    for (let i = ops.length - 1; i >= 0; i--) {
      const op = ops[i];
      if (op.op !== 'setKeyframe') continue;
      if (seenProps.has(op.prop)) {
        op.ease = o.curve ? 'custom' : o.ease;
        if (o.curve) op.curve = [...o.curve];
      }
      seenProps.add(op.prop);
    }
  }
  return ops;
}

/**
 * Completa em `next` o traçado que veio em `ch` (linha por pontos ou desenho do SVG): os pontos em volta do meio, a caixa
 * do tamanho deles e a linha pintada. Devolve quanto o meio da camada anda para a linha ficar onde os pontos dizem.
 */
function lineSpec(next: Record<string, unknown>, ch: ShapeChanges, cur?: ShapeSpec): [number, number] {
  const links = !!ch.linkA || !!ch.linkB;
  if (ch.d !== undefined) {
    for (const k of ['points', 'smooth', 'bend', 'sCurve', 'linkA', 'linkB']) delete next[k];
    next.type = 'path';
    const [, , w, h] = polyBox(flattenPath(ch.d, 1e9));
    const big = Math.max(w, h, 1e-6);
    // Sem tamanho pedido: na proporção do desenho, com 400 px no lado maior.
    if (ch.width === undefined && ch.height === undefined) (next.width = (w / big) * 400), (next.height = (h / big) * 400);
    else if (ch.height === undefined) next.height = w > 0 ? (ch.width! * h) / w : ch.width;
    else if (ch.width === undefined) next.width = h > 0 ? (ch.height * w) / h : ch.height;
    return [0, 0];
  }
  const isNew = (ch.points !== undefined || links) && !cur?.points;
  if (isNew) {
    delete next.d;
    next.type = 'path';
    next.points ??= [[-200, 0], [200, 0]];
    // Uma linha é só o traço, na cor da forma, a não ser que peçam outra coisa.
    if (ch.hollow === undefined) next.hollow = true;
    if (!next.stroke) next.stroke = next.color ?? DEFAULT_SHAPE.color;
    next.strokeWidth ??= 8;
  }
  if (next.type !== 'path' || !next.points || (!isNew && ch.points === undefined && ch.smooth === undefined && ch.bend === undefined && ch.sCurve === undefined)) return [0, 0];
  const pts = ch.points ?? (cur?.points ? pointsNow(cur) : (next.points as [number, number][]));
  if (pts.length !== 2 || !next.sCurve) delete next.sCurve;
  // Ligar o S numa linha reta já mostra a curva.
  else if (!cur?.sCurve && ch.bend === undefined && !next.bend) next.bend = 50;
  const box = centerPoints(pts, { smooth: next.smooth === true, bend: pts.length === 2 ? ((next.bend as number | undefined) ?? 0) : 0, sCurve: next.sCurve === true });
  next.points = box.points;
  next.width = ch.width ?? box.width;
  next.height = ch.height ?? box.height;
  return [box.x, box.y];
}

/** O visual da camada para no valor `v` (o do último ponto de animação tirado). */
function settleLook(p: Project, c: Clip, prop: string, v: number): void {
  delete c.props[prop];
  applyPrimitive(p, { op: 'updateClip', clipId: c.id, set: lookPatch(prop, isRgbProp(prop) ? numToColor(v) : v) as ClipChanges });
}

/** Anda com a camada (px no espaço dela, antes do giro e do tamanho), com os keyframes de posição juntos. */
function moveOwn(c: Clip, dx: number, dy: number): void {
  const k = evalClipProp(c, 'scale', c.start);
  const a = (evalClipProp(c, 'rotZ', c.start) * Math.PI) / 180;
  for (const [name, by] of [
    ['x', (dx * Math.cos(a) - dy * Math.sin(a)) * k],
    ['y', (dx * Math.sin(a) + dy * Math.cos(a)) * k],
  ] as const) {
    const ap = (c.props[name] ??= { value: 0, keyframes: [] });
    ap.value = Math.round((ap.value + by) * 100) / 100;
    for (const f of ap.keyframes) f.v = Math.round((f.v + by) * 100) / 100;
  }
}

/** Os campos da tela Motion 3D de updateClip (3D, seguir, volume e forma). */
/**
 * A camada acompanha o 3D do grupo em que está: ao entrar num grupo 3D ela vai para o espaço dele (senão ficava
 * chapada na frente das outras), e ao sair volta a ser plana, se era plana antes de entrar (`flatOutside`).
 * `flat`: ela era plana antes desta mudança.
 */
function follow3dGroup(p: Project, c: Clip, s: Pick<ClipChanges, 'threeD' | 'parentId'>, flat: boolean): void {
  if (!isLayer3DKind(c.kind)) return;
  const l = c as Layer3DClip;
  const par = l.parentId ? findClip(p, l.parentId) : undefined;
  const inSpace = !!par && isGroup(par) && is3D(par);
  const all = (on: boolean) => {
    for (const x of [c, ...(isGroup(c) ? groupMembers(p, c.id) : [])] as Layer3DClip[]) {
      if (!isLayer3DKind(x.kind) || is3D(x) === on) continue;
      if (on) (x.threeD = true), (x.flatOutside = true);
      else {
        delete x.threeD;
        delete x.glue;
        delete x.flatOutside;
      }
    }
  };
  if (s.threeD !== undefined) {
    // Ligado à mão, o 3D é da camada. Ligado porque o grupo dela foi para o 3D, ela volta a ser plana ao sair dele.
    if (s.threeD && flat && inSpace) l.flatOutside = true;
    else delete l.flatOutside;
    return;
  }
  if (s.parentId === undefined) return;
  if (inSpace) {
    if (flat) all(true);
  } else if (l.flatOutside) all(false);
}

function apply3dChanges(c: Clip, s: ClipChanges): void {
  if (s.ownPerspective !== undefined && isLayer3DKind(c.kind)) {
    if (s.ownPerspective) (c as Layer3DClip).ownPerspective = true;
    else delete (c as Layer3DClip).ownPerspective;
  }
  if (s.threeD !== undefined && isLayer3DKind(c.kind)) {
    const l = c as Layer3DClip;
    if (s.threeD) l.threeD = true;
    else {
      delete l.threeD;
      // Plana, a camada não tem como ficar presa no 3D do vídeo.
      delete l.glue;
    }
  }
  if (s.parentId !== undefined && (isLayer3DKind(c.kind) || c.kind === 'camera')) {
    const l = c as Layer3DClip | CameraClip;
    if (s.parentId === null) delete l.parentId;
    else l.parentId = s.parentId;
  }
  if (s.solid !== undefined && (c.kind === 'title' || c.kind === 'shape' || c.kind === 'image')) {
    if (s.solid === null) delete c.solid;
    else c.solid = roundSolid(normalizeSolid({ ...(c.solid ?? DEFAULT_SOLID), ...s.solid })!);
  }
  if (s.anchor !== undefined && c.kind === 'shape') {
    if (s.anchor && !c.group) c.anchor = s.anchor;
    else delete c.anchor;
  }
  if (s.shape && c.kind === 'shape') {
    // O quadriculado e as luzes mudam só o que veio (null tira).
    const next: Record<string, unknown> = { ...c.shape, ...s.shape };
    if (s.shape.pattern !== undefined) {
      next.pattern = s.shape.pattern === null ? undefined : { ...(c.shape.pattern ?? {}), ...s.shape.pattern };
      // Os pontos que reagem: muda só o que veio (null tira).
      const react = s.shape.pattern?.react;
      if (next.pattern && react !== undefined) (next.pattern as Record<string, unknown>).react = react === null ? undefined : (normalizeReact(react, c.shape.pattern?.react) ?? undefined);
    }
    if (s.shape.glass !== undefined) next.glass = s.shape.glass === null ? undefined : (normalizeGlass(s.shape.glass, c.shape.glass) ?? undefined);
    if (s.shape.rim !== undefined) next.rim = s.shape.rim === null ? undefined : (normalizeRim(s.shape.rim, c.shape.rim) ?? undefined);
    if (s.shape.lights !== undefined) next.lights = s.shape.lights === null ? undefined : { ...(c.shape.lights ?? { speed: 1 }), ...s.shape.lights };
    if (s.shape.keyboard !== undefined) Object.assign(next, mergeKeyboard(c.shape, s.shape.keyboard as Record<string, unknown> | null, s.shape.color));
    const [mx, my] = lineSpec(next, s.shape, c.shape);
    c.shape = roundShape(normalizeShape(next));
    // Uma linha não tem borda para prender: as pontas dela já dizem o lugar.
    if (c.shape.type === 'path') delete c.anchor;
    if (mx || my) moveOwn(c, mx, my);
  }
  if (s.fogColor !== undefined && c.kind === 'camera') {
    if (s.fogColor) c.fogColor = s.fogColor;
    else delete c.fogColor;
  }
  if (s.behind !== undefined && (c.kind === 'image' || c.kind === 'shape')) {
    if (s.behind) c.behind = true;
    else delete c.behind;
  }
  if (s.colorKey !== undefined && (c.kind === 'video' || c.kind === 'image')) {
    if (s.colorKey === null) delete c.colorKey;
    else {
      const { invert, ...rest } = s.colorKey;
      const next = Object.keys(rest).length ? mergeColorKey(c.colorKey, rest) : (c.colorKey ?? mergeColorKey(null, {}));
      const inv = invert === undefined ? !!c.colorKey?.invert : invert === true;
      const { invert: _old, ...keyOnly } = next as ClipColorKey;
      c.colorKey = inv ? { ...keyOnly, invert: true } : keyOnly;
    }
  }
  if (s.blend !== undefined && isLayer3DKind(c.kind)) {
    const l = c as Layer3DClip;
    if (s.blend && s.blend !== 'normal') l.blend = s.blend;
    else delete l.blend;
  }
  if (s.blur !== undefined && canHaveLayerBlur(c.kind)) {
    const l = c as Layer3DClip;
    if (normalizeLayerBlur(s.blur)) l.blur = normalizeLayerBlur(s.blur);
    else delete l.blur;
  }
  if (s.sceneLight !== undefined && canHaveSceneLight(c.kind)) {
    const l = c as Layer3DClip;
    const light = normalizeSceneLight(s.sceneLight, l.sceneLight);
    if (light) l.sceneLight = light;
    else delete l.sceneLight;
  }
  changeExtras(c as Layer3DClip, s);
  if (s.wave && c.kind === 'shape' && c.wave) c.wave = normalizeWave(s.wave, c.wave) ?? c.wave;
  if (s.mask !== undefined && isMaskKind(c.kind)) {
    const l = c as Layer3DClip;
    const merged = s.mask === null ? null : normalizeMask({ ...(l.mask ?? { shape: 'rect' }), ...s.mask });
    if (merged) l.mask = merged;
    else delete l.mask;
    // Os números das máscaras que saíram também saem (não ficam pontos de animação órfãos).
    for (let i = maskItems(merged).length; i < MAX_MASKS; i++) for (const k of maskPropsOf(i)) delete l.props[k];
  }
  if (s.matte !== undefined && isMaskKind(c.kind)) {
    const l = c as Layer3DClip;
    const m = s.matte === null ? null : normalizeMatte(s.matte);
    if (m) l.matte = m;
    else delete l.matte;
  }
}

/** O quadro mudou de tamanho: os títulos ajustados ao espaço seguem a largura nova. */
const refitAll = (p: Project) => p.clips.forEach((c) => c.kind === 'title' && refitTitle(p, c));

/** O estilo com as mudanças por cima (o nome da fonte como está na lista; a espessura do contorno arredondada). */
function withStyle(base: TextStyle, patch: Partial<TextStyle> | undefined): TextStyle {
  const out: TextStyle = { ...base, ...(patch ?? {}) };
  out.fontFamily = canonicalFamily(out.fontFamily);
  if (patch && 'neon' in patch) {
    const neon = normalizeNeon(patch.neon, base.neon);
    if (neon) out.neon = neon;
    else delete out.neon;
  }
  if (patch && 'box' in patch) {
    // Só as chaves enviadas mudam; null numa chave volta ao padrão dela, e null na caixa volta à de sempre.
    const box = normalizeBox(patch.box, base.box);
    if (box) out.box = box;
    else delete out.box;
  }
  if (patch && 'fit' in patch) {
    const fit = normalizeFit(patch.fit, base.fit);
    if (fit) out.fit = fit;
    else delete out.fit;
  }
  // Contorno sem espessura: uma espessura boa para o tamanho da letra.
  if (out.stroke && out.strokeWidth === undefined) out.strokeWidth = Math.max(2, Math.round(out.fontSize * 0.08));
  if (out.strokeWidth !== undefined) out.strokeWidth = Math.round(out.strokeWidth * 10) / 10;
  if (out.stroke2 && out.stroke2Width === undefined) out.stroke2Width = Math.max(2, Math.round(out.fontSize * 0.06));
  if (out.stroke2Width !== undefined) out.stroke2Width = Math.round(out.stroke2Width * 10) / 10;
  return out;
}

const roundSolid = (v: Solid3D): Solid3D => ({ depth: Math.round(v.depth * 10) / 10, bevel: Math.round(v.bevel * 10) / 10, material: v.material, ...(v.side ? { side: v.side } : {}), ...(v.sideBack ? { sideBack: v.sideBack } : {}), ...(v.drawn ? { drawn: true } : {}), ...(v.round ? { round: true } : {}) });
/** Os tipos de clipe que ganham volume 3D. */
const isSolidKind = (k: ClipKind) => k === 'title' || k === 'shape' || k === 'image';
const roundShape = (v: ShapeSpec): ShapeSpec => {
  // O traçado guarda a medida certa: arredondada, a ponta da linha sairia do lugar.
  const size = (n: number) => (v.type === 'path' ? Math.round(n * 100) / 100 : Math.round(n));
  return { ...v, width: size(v.width), height: size(v.height), radius: Math.round(v.radius), color: v.color.trim() };
};

/** Duração padrão de uma camada nova sem duração: imagem e forma 5 s; câmera até o fim do projeto (pelo menos 5 s). */
function defaultLayerDuration(p: Project, kind: ClipKind, start: number): number {
  if (kind === 'camera') return Math.max(5, round(projectDuration(p) - start));
  return 5;
}

/**
 * A duração de um vídeo no milissegundo, arredondando as pontas e não o tamanho: com terços de segundo (2,8333 +
 * 1,3333), arredondar cada número sozinho deixava 1 ms de vão até o vídeo seguinte, e o quadro que caía nele saía preto.
 */
const spanDuration = (start: number, duration: number): number => round(round(start + duration) - round(start));

function applyPrimitive(p: Project, o: Op): void {
  switch (o.op) {
    case 'addMedia':
      p.media.push({ ...o.media });
      return;
    case 'addClip': {
      const s = o.clip;
      const track = specTrack(p, s)!;
      // Tempos no milissegundo, como os que o corte e a divisão gravam: um início de 0,0666… (o passo
      // de 1/30 do campo "Início") faria cada Ctrl+B deixar um vão de quadro preto entre os pedaços.
      const base = {
        id: s.id!,
        trackId: track.id,
        start: round(s.start ?? 0),
        props: defaultProps(s.kind),
      };
      let clip: Clip;
      const l3d = {
        ...(s.threeD ? { threeD: true } : {}),
        ...(s.ownPerspective && isLayer3DKind(s.kind) ? { ownPerspective: true } : {}),
        ...(s.parentId ? { parentId: s.parentId } : {}),
        ...(s.mask && isMaskKind(s.kind) && normalizeMask(s.mask) ? { mask: normalizeMask(s.mask) as ClipMask } : {}),
        ...(s.matte && isMaskKind(s.kind) && normalizeMatte(s.matte) ? { matte: normalizeMatte(s.matte) as ClipMatte } : {}),
        ...(s.blend && s.blend !== 'normal' && isLayer3DKind(s.kind) ? { blend: s.blend } : {}),
        ...(canHaveLayerBlur(s.kind) && normalizeLayerBlur(s.blur) ? { blur: normalizeLayerBlur(s.blur) } : {}),
        ...(s.sceneLight && canHaveSceneLight(s.kind) ? { sceneLight: normalizeSceneLight(s.sceneLight)! } : {}),
        ...readExtras(s.kind, s),
        ...(s.colorKey && canHaveColorKey(s.kind) && normalizeClipColorKey(s.colorKey) ? { colorKey: normalizeClipColorKey(s.colorKey)! } : {}),
      };
      const dur = () => round(s.duration ?? defaultLayerDuration(p, s.kind, base.start));
      if (s.kind === 'image') {
        const m = p.media.find((x) => x.id === s.mediaId)!;
        // Sem encaixe pedido: Preencher quando a proporção bate com a do quadro (sem borda preta); senão, Original.
        const fit = s.fit ?? defaultImageFit(p, m);
        clip = {
          ...base,
          kind: 'image',
          name: s.name ?? m.name,
          duration: dur(),
          mediaId: m.id,
          ...l3d,
          ...(fit !== 'original' ? { fit } : {}),
          ...(s.solid ? { solid: roundSolid(normalizeSolid({ ...DEFAULT_SOLID, ...s.solid })!) } : {}),
          ...(s.behind ? { behind: true } : {}),
        } satisfies ImageClip;
      } else if (s.kind === 'shape') {
        // A onda: uma bolinha pequena marca o centro (a alça na prévia); o desenho dela é o anel.
        const wave = s.wave && !s.group ? normalizeWave(s.wave) : undefined;
        const look: Record<string, unknown> = { ...DEFAULT_SHAPE, ...(wave ? { type: 'ellipse', width: 120, height: 120 } : {}), ...(s.shape ?? {}), ...(s.shape?.keyboard ? newKeyboard(p, s.shape) : {}) };
        const [mx, my] = s.shape ? lineSpec(look, s.shape as ShapeChanges) : [0, 0];
        clip = {
          ...base,
          kind: 'shape',
          name: s.name ?? (wave ? 'Onda em círculo' : ''),
          duration: wave && s.duration === undefined ? WAVE_DURATION : dur(),
          ...(wave ? { wave } : {}),
          shape: roundShape(normalizeShape(look)),
          ...(s.group ? { group: { x: s.group.x, y: s.group.y, ...(s.group.together ? { together: true as const } : {}), ...(readMapInfo(s.group.map) ? { map: readMapInfo(s.group.map)! } : {}), ...(readChatInfo(s.group.chat) ? { chat: readChatInfo(s.group.chat)! } : {}), ...(readFigure(s.group.figure) ? { figure: readFigure(s.group.figure)! } : {}), ...(readJoint(s.group.joint) ? { joint: readJoint(s.group.joint)! } : {}) } } : {}),
          ...(s.anchor && !s.group && look.type !== 'path' ? { anchor: s.anchor } : {}),
          ...l3d,
          ...(s.solid ? { solid: roundSolid(normalizeSolid({ ...DEFAULT_SOLID, ...s.solid })!) } : {}),
          ...(s.behind ? { behind: true } : {}),
        } satisfies ShapeClip;
        if (mx || my) moveOwn(clip, mx, my);
      } else if (s.kind === 'effect') {
        const preset = s.effect!.preset!;
        const shine = nextShine(undefined, preset, s.effect?.shine as Record<string, unknown> | undefined);
        clip = { ...base, kind: 'effect', name: s.name ?? effectName(preset), duration: dur(), effect: effectSpecFor(preset, base.id, s.effect?.camera, s.effect?.seed, shine) } satisfies EffectClip;
      } else if (s.kind === 'sfx') {
        const fx = normalizeSoundFx(s.soundFx)!;
        clip = { ...base, kind: 'sfx', name: s.name ?? soundFxName(fx.preset), duration: dur(), soundFx: fx } satisfies SfxClip;
      } else if (s.kind === 'camera') {
        const n = p.clips.filter((c) => c.kind === 'camera').length + 1;
        clip = { ...base, kind: 'camera', name: s.name ?? `Câmera ${n}`, duration: dur(), ...(s.parentId ? { parentId: s.parentId } : {}), ...(s.fogColor ? { fogColor: s.fogColor } : {}) } satisfies CameraClip;
      } else if (s.kind === 'video' || s.kind === 'audio') {
        const m = p.media.find((x) => x.id === s.mediaId)!;
        const inn = round(s.in ?? 0);
        const sp = normalizeSpeed(s.speed ?? 1);
        const tune = s.cutoutTune ? normalizeTune(s.cutoutTune) : undefined;
        const frozen = s.kind === 'video' && s.freeze === true;
        const mc = {
          ...base,
          name: s.name ?? m.name,
          mediaId: m.id,
          in: inn,
          duration: round(s.duration ?? (frozen ? FREEZE_DEFAULT : (m.duration - inn) / sp)),
          muted: frozen,
          fadeIn: 0,
          fadeOut: 0,
          ...(sp !== 1 && !frozen ? { speed: sp } : {}),
          ...(frozen ? { freeze: true } : {}),
        };
        if (s.kind === 'video' && s.duration !== undefined) mc.duration = spanDuration(s.start ?? 0, s.duration);
        clip =
          s.kind === 'video'
            ? ({ ...mc, kind: 'video', ...l3d, ...(s.front ? { front: true } : {}), ...(s.cutout ? { cutout: true } : {}), ...(tune ? { cutoutTune: tune } : {}), ...(s.row ? { row: s.row } : {}) } satisfies VideoClip)
            : ({ ...mc, kind: 'audio' } satisfies AudioClip);
      } else if (s.kind === 'title') {
        clip = {
          ...base,
          kind: 'title',
          name: s.name ?? 'Título',
          duration: round(s.duration ?? 3),
          text: s.text ?? 'Título',
          style: withStyle(defaultTitleStyle(), s.style),
          ...l3d,
          ...(s.solid ? { solid: roundSolid(normalizeSolid({ ...DEFAULT_SOLID, ...s.solid })!) } : {}),
          ...(s.counter ? { counter: normalizeCounter(s.counter)! } : {}),
          ...(s.anchor ? { anchor: s.anchor as TextAnchor } : {}),
          ...(s.emphasis?.length ? { emphasis: [...new Set(s.emphasis)].sort((a, b) => a - b) } : {}),
          ...(normalizeWords(s.words) ? { words: normalizeWords(s.words)! } : {}),
          ...(s.textFx && mergeTextFx(undefined, s.textFx) ? { textFx: mergeTextFx(undefined, s.textFx)! } : {}),
          ...(normalizeMorph(s.morph) ? { morph: normalizeMorph(s.morph)! } : {}),
        } satisfies TitleClip;
      } else {
        const preset = s.preset ?? 'caixa';
        const text = s.text ?? 'Nova legenda';
        const emoji = s.emoji !== undefined ? s.emoji.trim() : preset === 'emoji' ? emojiFor(text) : '';
        // No vídeo em pé, a legenda nova já nasce um pouco abaixo do meio (fora do nome da conta e das hashtags).
        const y = tallCaptionY(p.settings.width, p.settings.height);
        if (y) base.props.y = { value: y, keyframes: [] };
        clip = {
          ...base,
          kind: 'caption',
          name: s.name ?? 'Legenda',
          duration: round(s.duration ?? 2),
          text,
          preset,
          style: withStyle(captionStyleForPreset(preset, textScale(p)), s.style),
          ...(s.emphasis?.length ? { emphasis: [...new Set(s.emphasis)].sort((a, b) => a - b) } : {}),
          ...(emoji ? { emoji } : {}),
          ...(s.textFx && mergeTextFx(undefined, s.textFx) ? { textFx: mergeTextFx(undefined, s.textFx)! } : {}),
        } satisfies CaptionClip;
      }
      if (clip.kind === 'title') refitTitle(p, clip);
      p.clips.push(clip);
      // Criada dentro de um grupo 3D sem dizer se é 3D: entra no espaço dele.
      if (s.threeD === undefined && s.parentId) follow3dGroup(p, clip, { parentId: s.parentId }, true);
      return;
    }
    case 'swapMedia': {
      const c = findClip(p, o.clipId) as VideoClip | AudioClip | ImageClip;
      const old = p.media.find((x) => x.id === c.mediaId);
      const m = p.media.find((x) => x.id === o.mediaId)!;
      if (!c.name || c.name === old?.name) c.name = m.name;
      c.mediaId = m.id;
      if (!isMediaClip(c)) return;
      const inn = round(o.in ?? 0);
      const fits = isFrozen(c) ? c.duration : Math.max(MIN_DURATION, Math.floor(((m.duration - inn) / speedOf(c)) * 1000) / 1000);
      c.in = inn;
      if (fits < c.duration) applyPrimitive(p, { op: 'updateClip', clipId: c.id, set: { duration: fits } });
      // Os traços do pincel do recorte e o que foi apagado eram da imagem antiga.
      if (c.kind === 'video') {
        delete c.cutoutPaint;
        delete c.erase;
      }
      return;
    }
    case 'updateClip': {
      const c = findClip(p, o.clipId)!;
      const s = o.set;
      // Velocidade: o clipe continua mostrando o mesmo trecho do arquivo, então a duração e os pontos de animação
      // acompanham; os fades que não cabem mais encolhem junto.
      if (isMediaClip(c) && s.speed !== undefined) {
        const sp = normalizeSpeed(s.speed);
        const ratio = speedOf(c) / sp;
        const scaled = Math.max(MIN_DURATION, round(c.duration * ratio));
        retimeKeyframes(c, scaled, ratio);
        // A curva de velocidade inteira sobe ou desce junto: a forma dela fica, a média vira a velocidade pedida.
        const curve = speedCurve(c);
        if (curve) curve.keyframes = curve.keyframes.map((k) => ({ ...k, v: Math.min(SPEED_MAX, Math.max(SPEED_MIN, k.v / ratio)) }));
        retimeClipTags(p, c.id, (at) => at * ratio);
        eachInnerFx(c, (fx) => retimeFx(fx, c.duration, scaled, (t) => t * ratio));
        retimeEdges(c, scaled, (t) => t * ratio);
        c.duration = scaled;
        if (sp === 1) delete c.speed;
        else c.speed = sp;
        const fades = c.fadeIn + c.fadeOut;
        if (fades > scaled) {
          c.fadeIn = round((c.fadeIn * scaled) / fades);
          c.fadeOut = round((c.fadeOut * scaled) / fades);
        }
      }
      // Tempos no milissegundo (a validação confere os valores recebidos).
      const newDur = s.duration === undefined ? c.duration : c.kind === 'video' ? spanDuration(s.start ?? c.start, s.duration) : round(s.duration);
      const newIn = isMediaClip(c) && s.in !== undefined ? round(s.in) : undefined;
      // O conteúdo anda na tela 1/speed segundos para cada segundo do arquivo.
      const shift = isMediaClip(c) && newIn !== undefined && !o.slip ? -(newIn - c.in) / speedOf(c) : 0;
      remapKeyframes(c, newDur, shift);
      if (Math.abs(newDur - c.duration) > EPS || Math.abs(shift) > EPS) {
        eachInnerFx(c, (fx) => retimeFx(fx, c.duration, newDur, (t) => t + shift));
        retimeEdges(c, newDur, (t) => (t + shift < -EPS || t + shift > newDur + EPS ? null : t + shift));
      }
      if (s.name !== undefined) c.name = s.name;
      // Outra faixa: o volume, os pontos e os efeitos são do clipe e vão com ele.
      if (s.track !== undefined) c.trackId = soundLaneTrack(p, s.track)!.id;
      if (s.start !== undefined) c.start = round(s.start);
      c.duration = newDur;
      if (c.kind === 'image' && s.fit !== undefined) {
        if (s.fit === 'original') delete c.fit;
        else c.fit = s.fit;
      }
      if (c.kind === 'video' && s.row !== undefined) {
        if (s.row) c.row = s.row;
        else delete c.row;
      }
      if (c.kind === 'video' && s.front !== undefined) {
        if (s.front) c.front = true;
        else delete c.front;
      }
      if (c.kind === 'video' && s.cutout !== undefined) {
        if (s.cutout) c.cutout = true;
        else delete c.cutout;
      }
      if (c.kind === 'video' && s.cutoutTune !== undefined) {
        const tune = mergeTune(c.cutoutTune, s.cutoutTune);
        if (tune) c.cutoutTune = tune;
        else delete c.cutoutTune;
      }
      if (c.kind === 'effect' && s.effect) {
        const preset = s.effect.preset ?? c.effect.preset;
        const isCam = effectPreset(preset)?.type === 'camera';
        // Letreiros: os mudados entram por cima dos de agora; null volta ao padrão; trocar para um efeito que não é
        // câmera tira os letreiros (e voltar para a câmera começa com a data de hoje).
        const cam = !isCam ? undefined : s.effect.camera === null ? undefined : normalizeCamera({ ...(c.effect.camera ?? {}), ...(s.effect.camera ?? {}) });
        const next = effectSpecFor(preset, c.id, cam, s.effect.seed !== undefined ? Math.abs(Math.round(s.effect.seed)) % 1_000_000 : c.effect.seed, nextShine(c.effect, preset, s.effect.shine));
        if (isCam && c.effect.camera && !s.effect.camera && s.effect.camera !== null) next.camera = { ...c.effect.camera };
        c.effect = next;
        if (s.effect.preset && s.name === undefined) c.name = effectName(preset);
      }
      if (isMediaClip(c)) {
        if (newIn !== undefined) c.in = newIn;
        if (s.muted !== undefined) c.muted = s.muted;
        // O som do vídeo ligado de novo: ele volta a ser do vídeo (o áudio separado, se ainda existir, continua).
        if (c.kind === 'video' && s.muted === false) delete c.detachedAudio;
        if (s.fadeIn !== undefined) c.fadeIn = round(s.fadeIn);
        if (s.fadeOut !== undefined) c.fadeOut = round(s.fadeOut);
        if (s.soundFx !== undefined) {
          const fx = mergeSoundFx(c.soundFx, s.soundFx, c.duration);
          if (fx) c.soundFx = fx;
          else delete c.soundFx;
        }
        if (s.tone !== undefined) {
          const tone = mergeTone(c.tone, s.tone);
          if (tone) c.tone = tone;
          else delete c.tone;
        }
        if (s.echo !== undefined) {
          const echo = mergeEcho(c.echo, s.echo, c.duration);
          if (echo) c.echo = echo;
          else delete c.echo;
        }
      } else if (c.kind === 'title' || c.kind === 'caption') {
        if (s.text !== undefined) c.text = s.text;
        if (c.kind === 'caption' && s.preset !== undefined) {
          // O modelo troca o visual inteiro (a letra cresce junto com o quadro); o emoji é do modelo Emoji.
          c.preset = s.preset;
          c.style = captionStyleForPreset(s.preset, textScale(p));
          if (s.preset === 'emoji' && !c.emoji && s.emoji === undefined) c.emoji = emojiFor(c.text);
          if (s.preset !== 'emoji' && s.emoji === undefined) delete c.emoji;
        }
        const fitted = c.style.fit;
        if (s.style) c.style = withStyle(c.style, s.style);
        // Mexer na letra à mão desliga o Ajustar ao espaço; tirar a altura dele tira a esticada.
        if (s.style?.fontSize !== undefined && !s.style.fit) delete c.style.fit;
        if (c.kind === 'caption') delete c.style.fit;
        else if (fitted?.h && !c.style.fit?.h && !(s.style?.fontSize !== undefined)) stretchTo(c, 1);
        if (c.kind === 'title') {
          if (s.counter === null) {
            // Sem contador, o número também sai (não fica um ponto de animação órfão).
            delete c.counter;
            delete c.props.count;
          } else if (s.counter) c.counter = normalizeCounter({ ...(c.counter ?? {}), ...s.counter })!;
          if (s.anchor === null) delete c.anchor;
          else if (s.anchor) c.anchor = s.anchor as TextAnchor;
          if (s.words !== undefined) {
            const words = normalizeWords(s.words);
            if (words) c.words = words;
            else delete c.words;
          }
          if (s.emphasis !== undefined) {
            if (s.emphasis.length) c.emphasis = [...new Set(s.emphasis)].sort((a, b) => a - b);
            else delete c.emphasis;
          }
        }
        if (c.kind === 'caption') {
          if (s.emphasis !== undefined) {
            if (s.emphasis.length) c.emphasis = [...new Set(s.emphasis)].sort((a, b) => a - b);
            else delete c.emphasis;
          }
          if (s.emoji !== undefined) {
            if (s.emoji.trim()) c.emoji = s.emoji.trim();
            else delete c.emoji;
          }
        }
        if (c.kind === 'title' && c.style.fit && (s.style?.fit || (!c.style.fit.once && (s.text !== undefined || s.style || s.words !== undefined || s.counter !== undefined)))) refitTitle(p, c);
        if (s.textFx !== undefined) {
          const fx = s.textFx === null ? null : mergeTextFx(c.textFx, s.textFx);
          if (fx) c.textFx = fx;
          else delete c.textFx;
        }
        if (s.morph !== undefined && c.kind === 'title') {
          const m = s.morph === null ? undefined : normalizeMorph(s.morph, c.morph);
          if (m) c.morph = m;
          else delete c.morph;
        }
      }
      if (c.kind === 'sfx' && s.soundFx) {
        const fx = mergeSoundFx(c.soundFx, { preset: s.soundFx.preset, amount: s.soundFx.amount });
        if (fx) {
          if (fx.preset !== c.soundFx.preset && s.name === undefined) c.name = soundFxName(fx.preset);
          c.soundFx = fx;
        }
      }
      if (canHaveVideoFx(c) && s.videoFx !== undefined) {
        const fx = mergeVideoFx(c, c.videoFx, s.videoFx, c.duration);
        if (fx) c.videoFx = fx;
        else delete c.videoFx;
      }
      const flat = !is3D(c);
      apply3dChanges(c, s);
      follow3dGroup(p, c, s, flat);
      return;
    }
    case 'trimClip': {
      const c = findClip(p, o.clipId)!;
      const d = o.delta;
      if (o.edge === 'end') {
        const nd = round(c.duration + d);
        remapKeyframes(c, nd, 0);
        eachInnerFx(c, (fx) => retimeFx(fx, c.duration, nd, (t) => t));
        retimeEdges(c, nd, (t) => (t > nd + EPS ? null : t));
        c.duration = nd;
        return;
      }
      // Início: o conteúdo anda -d dentro do clipe. O vídeo fica no lugar (sem
      // buraco no começo); o texto mantém o fim no lugar.
      const nd = round(c.duration - d);
      // Com curva de velocidade, o arquivo no corte novo é o quadro que a imagem mostrava ali (antes de os pontos andarem).
      const cutSrc = isMediaClip(c) && speedCurve(c) ? toSource(c, c.start + d) : null;
      remapKeyframes(c, nd, -d);
      retimeClipTags(p, c.id, (at) => at - d);
      eachInnerFx(c, (fx) => retimeFx(fx, c.duration, nd, (t) => t - d));
      retimeEdges(c, nd, (t) => (t - d < -EPS ? null : t - d));
      c.duration = nd;
      // O quadro parado não anda no arquivo: o mesmo quadro continua.
      if (isFrozen(c)) return;
      // Com velocidade, cada segundo da tela é `speed` segundos do arquivo.
      if (isMediaClip(c)) c.in = Math.max(0, cutSrc ?? round(c.in + d * speedOf(c)));
      else c.start = round(c.start + d);
      return;
    }
    case 'splitClip': {
      const i = p.clips.findIndex((x) => x.id === o.clipId);
      const c = p.clips[i];
      const L = round(round(o.at) - c.start);
      const R = round(c.duration - L);
      const { left, right } = partitionKeyframes(c, L);
      // Clone inteiro: todos os campos do clipe (inclusive os que vierem depois) passam às duas partes.
      const piece = structuredClone(c);
      piece.id = o.newId!;
      piece.start = round(c.start + L);
      piece.duration = R;
      piece.props = right;
      // in = c.in + L × velocidade, sem arredondar: o arquivo continua exatamente onde o original para. O quadro parado
      // fica no mesmo quadro.
      // Com curva de velocidade, é o quadro que a imagem mostra no corte (cada pedaço fica com a média da parte dele).
      if (isMediaClip(piece) && !isFrozen(piece)) piece.in = isMediaClip(c) && speedCurve(c) ? toSource(c, c.start + L) : piece.in + L * speedOf(piece);
      // O som entra aos poucos no começo do primeiro pedaço e sai aos poucos no fim do último.
      if (isMediaClip(piece) && isMediaClip(c)) {
        piece.fadeIn = 0;
        c.fadeOut = 0;
      }
      // O efeito de dentro fica em cada pedaço só no que cai nele.
      const D = c.duration;
      eachInnerFx(c, (fx) => splitFx(fx, D, L).left);
      eachInnerFx(piece, (fx) => splitFx(fx, D, L).right);
      retimeEdges(c, L, (t) => (t > L + EPS ? null : t));
      retimeEdges(piece, round(D - L), (t) => (t < L - EPS ? null : t - L));
      c.duration = L;
      c.props = left;
      // Efeitos de texto: a entrada fica no primeiro pedaço e a saída no último.
      if ((c.kind === 'title' || c.kind === 'caption') && (piece.kind === 'title' || piece.kind === 'caption') && c.textFx) {
        const fx = splitTextFx(c.textFx);
        if (fx.left) c.textFx = fx.left;
        else delete c.textFx;
        if (fx.right) piece.textFx = fx.right;
        else delete piece.textFx;
      }
      // O teclado de celular sobe no primeiro pedaço e desce no último.
      if (isKeyboard(c) && isKeyboard(piece)) {
        const [a, b] = splitKeyboard(c.shape.keyboard!);
        c.shape = { ...c.shape, keyboard: a };
        piece.shape = { ...piece.shape, keyboard: b };
      }
      // A transição fica na emenda do fim: vai com o pedaço da direita.
      if (c.kind === 'video') delete c.transitionOut;
      p.clips.splice(i + 1, 0, piece);
      // A etiqueta presa no clipe fica no pedaço onde está o quadro dela (no ponto do corte, o da direita).
      if (p.tags?.some((t) => t.clipId === c.id && t.at >= L - EPS))
        p.tags = p.tags.map((t) => (t.clipId === c.id && t.at >= L - EPS ? { ...t, clipId: piece.id, at: round(Math.max(0, t.at - L)) } : t));
      return;
    }
    case 'shiftClips': {
      const ids = new Set(o.clipIds);
      for (const c of p.clips) if (ids.has(c.id)) c.start = Math.max(0, round(c.start + o.delta));
      return;
    }
    case 'cutTextTime': {
      const c = findClip(p, o.clipId)!;
      c.props = cutKeyframes(c, o.t0, o.t1);
      const cutD = round(o.t1 - o.t0);
      eachInnerFx(c, (fx) => retimeFx(fx, c.duration, round(c.duration - cutD), (t) => (t <= o.t0 ? t : t >= o.t1 ? t - cutD : o.t0)));
      retimeEdges(c, round(c.duration - cutD), (t) => (t <= o.t0 ? t : t >= o.t1 ? t - cutD : o.t0));
      c.duration = round(c.duration - round(o.t1 - o.t0));
      // A etiqueta no pedaço cortado vai para o corte; a de depois anda junto (a música só acaba antes: fica onde está).
      if (c.kind !== 'audio') retimeClipTags(p, c.id, (at) => (at <= o.t0 ? at : at >= o.t1 ? at - (o.t1 - o.t0) : o.t0));
      // Música encurtada: o som continua do mesmo ponto; o fade de saída cabe no que sobrou.
      if (c.kind === 'audio') {
        c.fadeIn = Math.min(c.fadeIn, c.duration / 2);
        c.fadeOut = Math.min(c.fadeOut, c.duration / 2);
      }
      return;
    }
    case 'insertFreeze': {
      const i = p.clips.findIndex((x) => x.id === o.clipId);
      const c = p.clips[i] as VideoClip;
      const f = structuredClone(c);
      f.id = o.newId;
      f.start = round(o.start);
      f.duration = round(o.duration);
      // O quadro do instante t (um quadro parado de um quadro parado é o mesmo quadro), preso ao arquivo.
      const m = p.media.find((x) => x.id === c.mediaId);
      f.in = isFrozen(c) ? c.in : Math.min(toSource(c, c.start + o.t), m ? Math.max(0, m.duration - 1 / p.settings.fps) : Infinity);
      f.freeze = true;
      // O efeito de dentro: o quadro parado fica com ele (inteiro) se ele valia naquele instante.
      if (c.videoFx && fxActiveAt(c.videoFx, c.duration, o.t)) {
        const { from: _a, to: _b, ...whole } = c.videoFx;
        f.videoFx = whole;
      } else delete f.videoFx;
      // O quadro parado não anda no arquivo: sem velocidade.
      delete f.speed;
      f.muted = true;
      delete f.detachedAudio;
      f.fadeIn = 0;
      f.fadeOut = 0;
      // A imagem fica como estava naquele instante: cada propriedade animada vira o valor dela ali.
      for (const [name, ap] of Object.entries(c.props)) f.props[name] = { value: round4(evalProp(ap, o.t, propDef(name)?.default ?? ap.value)), keyframes: [] };
      // Depois do fim do vídeo, a transição que ele tinha com o seguinte passa para o quadro parado (que fica no meio).
      const atEnd = Math.abs(f.start - (c.start + c.duration)) <= SAME_T;
      if (atEnd && c.transitionOut) delete c.transitionOut;
      else delete f.transitionOut;
      p.clips.splice(i + 1, 0, f);
      return;
    }
    case 'insertClip': {
      const c = pastedClip(p, o.clip);
      const at = o.after ? p.clips.findIndex((x) => x.id === o.after) : -1;
      if (at >= 0) p.clips.splice(at + 1, 0, c);
      else p.clips.push(c);
      return;
    }
    case 'detachAudio': {
      const i = p.clips.findIndex((x) => x.id === o.clipId);
      const v = p.clips[i] as VideoClip;
      const voice = p.tracks.find((t) => t.kind === 'voice')!;
      const vol = v.props.volume ?? { value: 0, keyframes: [] };
      const audio: AudioClip = {
        id: o.newId!,
        kind: 'audio',
        trackId: voice.id,
        name: v.name,
        start: v.start,
        duration: v.duration,
        props: { ...defaultProps('audio'), volume: structuredClone(vol) },
        mediaId: v.mediaId,
        in: v.in,
        muted: v.muted,
        fadeIn: v.fadeIn,
        fadeOut: v.fadeOut,
        ...(v.speed !== undefined && v.speed !== 1 ? { speed: v.speed } : {}),
        ...(v.soundFx ? { soundFx: structuredClone(v.soundFx) } : {}),
        ...(v.tone ? { tone: { ...v.tone } } : {}),
        ...(v.echo ? { echo: { ...v.echo } } : {}),
      };
      // O som (volume, entrada e saída, efeito) foi para o áudio: o vídeo fica mudo e sem as marcas de som.
      v.muted = true;
      v.detachedAudio = true;
      v.fadeIn = 0;
      v.fadeOut = 0;
      delete v.soundFx;
      delete v.tone;
      delete v.echo;
      if (v.props.volume) v.props.volume = { value: 0, keyframes: [] };
      p.clips.splice(i + 1, 0, audio);
      return;
    }
    case 'writeClip': {
      const i = p.clips.findIndex((x) => x.id === o.clip.id);
      p.clips[i] = pastedClip(p, o.clip);
      return;
    }
    case 'pasteEffects': {
      const i = p.clips.findIndex((x) => x.id === o.clipId);
      const next = withEffects(p.clips[i], pastedClip(p, o.from));
      p.clips[i] = pastedClip(p, next);
      return;
    }
    case 'removeClip': {
      // O vídeo de depois de uma transição saiu: a transição (guardada no de antes) sai junto, não passa para o próximo.
      const gone = findClip(p, o.clipId);
      if (gone?.kind === 'video')
        for (const c of p.clips) if (c.kind === 'video' && c.transitionOut && partnerOf(p, c)?.id === gone.id) delete c.transitionOut;
      p.clips = p.clips.filter((c) => c.id !== o.clipId);
      return;
    }
    case 'relinkMedia': {
      const m = p.media.find((x) => x.id === o.mediaId)!;
      const { path, name, duration, width, height, hasAudio } = o.file;
      // O nome que a pessoa (ou a IA) deu continua; o que era o nome do arquivo acompanha o arquivo.
      if (m.name === m.path.split(/[\\/]/).pop()) {
        for (const c of p.clips) if ('mediaId' in c && c.mediaId === m.id && c.name === m.name) c.name = name;
        m.name = name;
      }
      // As batidas e o começo das palavras são do som: outra duração, outro som.
      if (!m.still && Math.abs(duration - m.duration) > 0.05) {
        delete m.beats;
        delete m.beatForce;
        delete m.wordStarts;
      }
      Object.assign(m, { path, width, height }, m.still ? {} : { duration, hasAudio }, o.cut ? { cut: o.cut } : {});
      return;
    }
    case 'removeMedia': {
      // Cada clipe do arquivo sai como num removeClip (com a transição que dependia dele); depois, o arquivo sai da lista.
      for (const c of p.clips.filter((x) => 'mediaId' in x && x.mediaId === o.mediaId)) applyPrimitive(p, { op: 'removeClip', clipId: c.id });
      p.media = p.media.filter((m) => m.id !== o.mediaId);
      return;
    }
    case 'setTransition': {
      const c = findClip(p, o.clipId!) as VideoClip;
      if (o.type === null) delete c.transitionOut;
      else c.transitionOut = { type: o.type, duration: o.duration!, ...(o.direction ? { direction: o.direction } : {}) };
      return;
    }
    case 'setProperty': {
      const c = findClip(p, o.clipId)!;
      const ap = (c.props[o.prop] ??= { value: propDef(o.prop)!.default, keyframes: [] });
      ap.value = o.value;
      return;
    }
    case 'setKeyframe': {
      const c = findClip(p, o.clipId)!;
      const ap = (c.props[o.prop] ??= { value: (propDef(o.prop)!.look ? lookNow(c, o.prop, c.start) : undefined) ?? propDef(o.prop)!.default, keyframes: [] });
      const existing = ap.keyframes.find((k) => k.id === o.keyframeId);
      // A forma da máscara por pontos: o ponto guarda os pontos (os mandados, ou a forma de agora num ponto novo).
      const shape = isShapeProp(o.prop);
      const given = shape && o.pts !== undefined ? readShapePts(o.pts) : undefined;
      if (existing) {
        existing.t = o.t;
        if (!shape) existing.v = o.v;
        else if (given) {
          existing.pts = given;
          existing.v = shapeMark(given);
        }
        if (o.curve) {
          existing.ease = 'custom';
          existing.curve = [...o.curve] as Curve;
        } else if (o.ease) existing.ease = o.ease;
        if (existing.ease !== 'custom') delete existing.curve;
        if (o.even !== undefined) {
          if (o.even) existing.even = true;
          else delete existing.even;
        }
        // O zoom constante sozinho e o Segurar não combinam com o botão.
        if (existing.ease === 'zoomEven' || existing.ease === 'hold') delete existing.even;
        if (o.group !== undefined) existing.group = o.group;
        // Um gesto do movimento pronto mudado à mão passa a ser da pessoa: refazer o movimento não mexe mais nele.
        else if (moveOfTag(existing.group)) delete existing.group;
        // Arrastar um ponto para cima de outro do mesmo grupo junta os dois.
        ap.keyframes = ap.keyframes.filter((k) => k === existing || !(Math.abs(k.t - o.t) < SAME_T && sameGroup(k.group, existing.group)));
      } else {
        // Um ponto por instante em cada grupo: substitui o do mesmo grupo nesse tempo.
        ap.keyframes = ap.keyframes.filter((k) => !(Math.abs(k.t - o.t) < SAME_T && sameGroup(k.group, o.group)));
        const pts = shape ? (given ?? shapeNow(c, o.prop, o.t)) : undefined;
        ap.keyframes.push({
          id: o.keyframeId!,
          t: o.t,
          v: pts ? shapeMark(pts) : o.v,
          // A forma (rotoscopia) anda em ritmo constante entre os pontos: sem parar em cada um.
          ...(o.curve ? { ease: 'custom' as const, curve: [...o.curve] as Curve } : { ease: o.ease ?? (shape ? 'linear' : 'easeInOut') }),
          ...(o.even && o.ease !== 'zoomEven' && o.ease !== 'hold' ? { even: true as const } : {}),
          ...(o.group ? { group: o.group } : {}),
          ...(pts ? { pts } : {}),
        });
      }
      ap.keyframes = sortedKeyframes(ap.keyframes);
      return;
    }
    case 'removeKeyframe': {
      const ap = findClip(p, o.clipId)!.props[o.prop];
      const removed = ap.keyframes.find((k) => k.id === o.keyframeId);
      ap.keyframes = sortedKeyframes(ap.keyframes.filter((k) => k.id !== o.keyframeId));
      // A forma sem pontos de animação fica parada na forma do último ponto tirado.
      if (ap.keyframes.length === 0 && removed?.pts) settleShape(findClip(p, o.clipId)!, o.prop, removed.pts);
      // Ponto feito à mão: o valor que ele tinha passa a ser o valor fixo. Pontos
      // de animação pronta (com grupo) não mexem no valor de repouso.
      else if (ap.keyframes.length === 0 && removed && !removed.group) {
        ap.value = removed.v;
        if (propDef(o.prop)?.look) settleLook(p, findClip(p, o.clipId)!, o.prop, removed.v);
      }
      return;
    }
    case 'clearKeyframes': {
      // O valor fixo (repouso) não muda: é a base que as animações prontas usam.
      const c = findClip(p, o.clipId)!;
      for (const [name, ap] of Object.entries(c.props)) {
        if (o.prop && name !== o.prop) continue;
        const first = ap.keyframes.find((k) => k.pts);
        ap.keyframes = sortedKeyframes(ap.keyframes.filter((k) => (o.group ? k.group !== o.group : false)));
        // A forma sem pontos de animação fica parada na forma do primeiro.
        if (!ap.keyframes.length && first?.pts) settleShape(c, name, first.pts);
        // O visual sem animação volta ao valor parado, que mora no clipe.
        if (!ap.keyframes.length && propDef(name)?.look) delete c.props[name];
      }
      return;
    }
    case 'addMaskPoint': {
      const c = findClip(p, o.clipId)! as Layer3DClip;
      const i = o.index ?? 0;
      const it = maskItems(c.mask)[i];
      const cur = it.points!;
      const t = o.t ?? 0;
      const ap = c.props[maskPathProp(i)];
      const animated = !!ap?.keyframes.length;
      const now = (animated ? evalShape(ap, t) : null) ?? ptsOf(cur);
      const f = sideFraction(now, o.after, o.x, o.y);
      const lim = (v: number) => Math.round(Math.min(MASK_POINT_LIMIT, Math.max(-MASK_POINT_LIMIT, v)) * 100) / 100;
      const at: [number, number] = [lim(o.x), lim(o.y)];
      const flags = cur.map((q) => !!q.smooth);
      flags.splice(o.after + 1, 0, o.smooth === true);
      const pts = insertPt(ptsOf(cur), o.after, f, animated ? undefined : at);
      const edits = remapEdgeEdits(it.edits, (a) => remapAtInsert(a, o.after, f, cur.length));
      c.mask = withItemAt(c, i, { ...it, points: pts.map(([x, y], j) => ({ x, y, ...(flags[j] ? { smooth: true } : {}) })), ...(edits ? { edits } : {}) });
      if (animated) ap.keyframes = shapeKeysWithPoint(ap, o.after, f, t, at);
      return;
    }
    case 'densifyMask': {
      const c = findClip(p, o.clipId)! as Layer3DClip;
      const i = o.index ?? 0;
      const it = maskItems(c.mask)[i];
      const cur = it.points!;
      const flags = cur.map((q) => !!q.smooth);
      const ap = c.props[maskPathProp(i)];
      const shapes = [ptsOf(cur), ...(ap?.keyframes ?? []).filter((k) => k.pts?.length === cur.length).map((k) => k.pts!)];
      const plane = planePx(p, c);
      const local = 0;
      const bw = Math.max(1, (evalProp(c.props[maskPropName(i, 'W')], local, propDef(maskPropName(i, 'W'))!.default) / 100) * plane.w);
      const bh = Math.max(1, (evalProp(c.props[maskPropName(i, 'H')], local, propDef(maskPropName(i, 'H'))!.default) / 100) * plane.h);
      const counts = densifyCounts(shapes, flags, bw, bh, o.spacing, sidesBetween(cur.length, o.from, o.to));
      if (!counts.some((k) => k > 0)) return;
      const nextFlags = densifyFlags(flags, counts);
      const pts = densifyPts(ptsOf(cur), flags, counts);
      const edits = remapEdgeEdits(it.edits, (a) => densifyAt(a, counts));
      c.mask = withItemAt(c, i, { ...it, points: pts.map(([x, y], j) => ({ x, y, ...(nextFlags[j] ? { smooth: true } : {}) })), ...(edits ? { edits } : {}) });
      if (ap?.keyframes.length)
        ap.keyframes = ap.keyframes.map((k) => {
          if (k.pts?.length !== cur.length) return k;
          const q = densifyPts(k.pts, flags, counts);
          return { ...k, pts: q, v: shapeMark(q) };
        });
      return;
    }
    case 'removeMaskPoint': {
      const c = findClip(p, o.clipId)! as Layer3DClip;
      const i = o.index ?? 0;
      const it = maskItems(c.mask)[i];
      const edits = remapEdgeEdits(it.edits, (a) => remapAtRemove(a, o.point, it.points!.length));
      c.mask = withItemAt(c, i, { ...it, points: it.points!.filter((_, j) => j !== o.point), ...(edits ? { edits } : {}) });
      const ap = c.props[maskPathProp(i)];
      if (ap?.keyframes.length) ap.keyframes = shapeKeysWithout(ap, o.point);
      return;
    }
    case 'retimeGroup': {
      const c = findClip(p, o.clipId)!;
      let s0 = Infinity;
      let s1 = -Infinity;
      for (const ap of Object.values(c.props))
        for (const k of ap.keyframes) if (k.group === o.group) (s0 = Math.min(s0, k.t)), (s1 = Math.max(s1, k.t));
      const span = s1 - s0;
      for (const ap of Object.values(c.props)) {
        for (const k of ap.keyframes) {
          if (k.group !== o.group) continue;
          k.t = Math.min(c.duration, round(span > 0 ? o.start + ((k.t - s0) / span) * o.duration : o.start));
        }
        ap.keyframes = sortedKeyframes(ap.keyframes);
      }
      return;
    }
    case 'updateTrack': {
      const t = findTrack(p, o.trackId)!;
      if (o.set.hidden !== undefined) t.hidden = o.set.hidden;
      if (o.set.locked !== undefined) t.locked = o.set.locked;
      if (o.set.gainDb !== undefined) t.gainDb = Math.round(o.set.gainDb * 10) / 10;
      if (o.set.muted !== undefined) t.muted = o.set.muted;
      return;
    }
    case 'setAudio':
      p.audio = { ...(p.audio ?? DEFAULT_AUDIO) };
      if (o.set.masterDb !== undefined) p.audio.masterDb = Math.round(o.set.masterDb * 10) / 10;
      // Os faders Música, Voz e Sons do mixer moram nas faixas.
      for (const [db, kind] of [[o.set.musicDb, 'audio'], [o.set.voiceDb, 'video'], [o.set.soundsDb, 'sounds']] as const) {
        const t = db === undefined ? undefined : p.tracks.find((x) => x.kind === kind);
        if (t) t.gainDb = Math.round(db! * 10) / 10;
      }
      if (o.set.crossfadeMs !== undefined) p.audio.crossfadeMs = Math.round(o.set.crossfadeMs);
      if (o.set.voice) p.audio.voice = { ...(p.audio.voice ?? DEFAULT_VOICE), ...o.set.voice };
      if (o.set.duck) {
        const cur = p.audio.duck ?? DEFAULT_DUCK;
        p.audio.duck = { on: o.set.duck.on ?? cur.on, depthDb: o.set.duck.depthDb !== undefined ? Math.round(o.set.duck.depthDb) : cur.depthDb };
      }
      return;
    case 'setClipColor': {
      const c = findClip(p, o.clipId) as VideoClip;
      if (o.reset) {
        for (const name of COLOR_PROPS) delete c.props[name];
        delete c.color;
      }
      if (o.set)
        for (const [k, v] of Object.entries(o.set)) {
          const val = Math.round(v * 100) / 100;
          // Sem mudança (e sem animação), o controle não é guardado: vale o padrão.
          if (val === propDef(k)!.default) delete c.props[k];
          else c.props[k] = { value: val, keyframes: [] };
        }
      if (o.curves !== undefined) {
        const cur: ColorCurves = { ...(c.color?.curves ?? {}) };
        if (o.curves === null) for (const k of Object.keys(cur)) delete cur[k as keyof ColorCurves];
        else
          for (const [k, v] of Object.entries(o.curves)) {
            if (v === null || v === undefined) delete cur[k as keyof ColorCurves];
            else cur[k as keyof ColorCurves] = v.map((pt) => [round(pt[0]), round(pt[1])] as [number, number]);
          }
        c.color = { ...(c.color ?? {}), curves: cur };
        if (!Object.keys(cur).length) delete c.color.curves;
      }
      if (o.look !== undefined) {
        c.color = { ...(c.color ?? {}) };
        if (o.look === null) delete c.color.look;
        else c.color.look = { id: o.look.id, amount: Math.round((o.look.amount ?? 100) * 10) / 10 };
      }
      if (c.color && !c.color.curves && !c.color.look) delete c.color;
      return;
    }
    case 'setGlue': {
      const c = findClip(p, o.clipId) as Layer3DClip;
      // Um rascunho guardado numa versão antiga também passa pelo acerto dos cantos.
      const glue = o.glue && normalizeGlue(o.glue);
      if (glue) c.glue = glue;
      else delete c.glue;
      return;
    }
    case 'setGroupLook': {
      const c = findClip(p, o.clipId) as ShapeClip;
      const g = { ...c.group! };
      if (o.clipBy !== undefined) {
        if (o.clipBy) g.clipBy = o.clipBy;
        else delete g.clipBy;
      }
      if (o.sound !== undefined) {
        const sound = o.sound && readGroupSound(o.sound);
        if (sound) g.sound = sound;
        else delete g.sound;
      }
      if (o.together !== undefined) {
        if (o.together) g.together = true;
        else delete g.together;
      }
      const kept = o.restore ? g.unused : undefined;
      if (o.restore) delete g.unused;
      c.group = g;
      if (o.restore === 'on' && kept) {
        // O que estava guardado volta pelos mesmos caminhos de sempre (cada campo é conferido e arrumado).
        const { blur, ...rest } = kept;
        const set = { ...rest, ...(isNum(blur) && blur > 0 ? { shape: { blur: Math.min(400, blur) } } : {}) } as ClipChanges;
        if (Object.keys(set).length) applyPrimitive(p, { op: 'updateClip', clipId: c.id, set });
      }
      return;
    }
    case 'setPin': {
      const c = findClip(p, o.clipId) as Layer3DClip;
      const pin = o.pin && normalizePin(o.pin);
      if (pin) c.pin = pin;
      else delete c.pin;
      return;
    }
    case 'setPaint': {
      const c = findClip(p, o.clipId) as VideoClip;
      const strokes = normalizePaint(o.strokes);
      if (strokes) c.cutoutPaint = strokes;
      else delete c.cutoutPaint;
      return;
    }
    case 'setWordStarts': {
      const m = p.media.find((x) => x.id === o.mediaId)!;
      const words = normalizeBeats(o.words, m.duration);
      if (words) m.wordStarts = words;
      else delete m.wordStarts;
      return;
    }
    case 'setBeats': {
      const m = p.media.find((x) => x.id === o.mediaId)!;
      const beats = normalizeBeats(o.beats, m.duration);
      if (beats) m.beats = beats;
      else delete m.beats;
      // A força só vale junto com as batidas dela (a lista que veio, sem nenhuma tirada na arrumação).
      const force = Array.isArray(o.beats) && beats?.length === o.beats.length ? normalizeForce(o.force, beats) : null;
      if (force) m.beatForce = force;
      else delete m.beatForce;
      return;
    }
    case 'setErase': {
      const c = findClip(p, o.clipId) as VideoClip;
      const items = normalizeErase(o.items);
      if (items) c.erase = items;
      else delete c.erase;
      return;
    }
    case 'paintCutout':
    case 'erase':
    case 'pin':
    case 'matchLayer':
    case 'sceneZoom':
    case 'cutZoom':
    case 'group':
    case 'ungroup':
    case 'simplifyKeyframes':
    case 'offsetProperty':
      throw new Error(`${o.op} deve ser expandida antes de aplicar`);
    case 'glue3d':
      throw new Error('glue3d deve ser expandida antes de aplicar');
    case 'addLut':
      p.luts = [...(p.luts ?? []), { ...o.lut }];
      return;
    case 'setColor':
      throw new Error('setColor deve ser expandida antes de aplicar');
    case 'addTag': {
      const t = o.tag;
      const name = t.name?.trim();
      const tag: TimelineTag = {
        id: t.id!,
        n: t.n!,
        color: t.color!,
        ...(name ? { name } : {}),
        at: round(t.at),
        ...(t.clipId ? { clipId: t.clipId } : {}),
      };
      p.tags = [...(p.tags ?? []), tag];
      return;
    }
    case 'updateTag': {
      p.tags = (p.tags ?? []).map((x) => {
        if (x.id !== o.tagId) return x;
        const t = { ...x };
        if (o.set.name !== undefined) {
          const name = o.set.name.trim();
          if (name) t.name = name;
          else delete t.name;
        }
        if (o.set.color !== undefined) t.color = o.set.color;
        if (o.set.at !== undefined) t.at = round(o.set.at);
        return t;
      });
      return;
    }
    case 'removeTag':
      p.tags = (p.tags ?? []).filter((x) => x.id !== o.tagId);
      if (!p.tags.length) delete p.tags;
      return;
    case 'numberTags':
      p.tags = (p.tags ?? []).map((x) => {
        const t = o.tags.find((y) => y.id === x.id);
        return t ? { ...x, n: t.n, ...(t.name?.trim() ? { name: t.name.trim() } : {}) } : x;
      });
      return;
    case 'setCover': {
      const cover = normalizeCover({ ...p.cover, ...o.set });
      if (cover) p.cover = cover;
      else delete p.cover;
      return;
    }
    case 'setShortPlan': {
      const plan = normalizeShortPlan({ ...p.shortPlan, ...o.set });
      if (plan) p.shortPlan = plan;
      else delete p.shortPlan;
      return;
    }
    case 'renameProject':
      p.name = o.name.trim();
      return;
    case 'setCanvas':
      if (o.chosen) keepKind(p, o.width, o.height);
      p.settings = { width: o.width, height: o.height, fps: p.fpsChosen ? p.settings.fps : o.fps ?? p.settings.fps };
      if (o.chosen) p.formatChosen = true;
      refitAll(p);
      return;
    case 'setTimelineFps':
      p.settings.fps = o.fps;
      p.fpsChosen = true;
      return;
    case 'setVideoKind':
      p.videoKind = o.kind;
      return;
    case 'setFormat':
      keepKind(p, o.width, o.height);
      reframeProject(p, o.width, o.height, o.fit);
      refitAll(p);
      return;
    case 'animate':
      throw new Error('animate deve ser expandida antes de aplicar');
    case 'removeRanges':
      throw new Error('removeRanges deve ser expandida antes de aplicar');
    case 'overlapSeams':
      throw new Error('overlapSeams deve ser expandida antes de aplicar');
  }
}

/** Trocar de deitado para em pé (ou o contrário) desfaz a escolha de curto ou longo: o formato novo diz qual é. */
function keepKind(p: Project, width: number, height: number): void {
  if (kindOfSize(p.settings.width, p.settings.height) !== kindOfSize(width, height)) delete p.videoKind;
}

export interface ApplyResult {
  project: Project;
  /** Operações efetivamente aplicadas (macros expandidas, ids preenchidos). */
  applied: Op[];
}

/**
 * Valida e aplica uma lista de operações, em sequência, sobre uma cópia do
 * projeto. Não altera `project` nem a revisão. Lança OpValidationError.
 */
export function applyOps(project: Project, ops: Op[]): ApplyResult {
  if (!Array.isArray(ops)) throw new OpValidationError([err(0, '?', 'invalid_param', 'ops deve ser uma lista de operações.')]);
  const p: Project = structuredClone(project);
  const applied: Op[] = [];
  const errors: OpError[] = [];
  const before = new Set(project.clips.map((c) => c.id));
  /** Os vídeos que estas operações puseram ou mudaram de tempo: as pontas deles são conferidas no fim. */
  const timed = new Set<string>();
  ops.forEach((raw, i) => {
    if (errors.length) return;
    const o = readColors(raw);
    const v = validateOp(p, o, i);
    if (v.length) {
      errors.push(...v);
      return;
    }
    for (const prim of expandOp(p, o)) {
      const v2 = validateOp(p, prim, i);
      if (v2.length) {
        errors.push(...v2);
        return;
      }
      applyPrimitive(p, prim);
      // Curva de velocidade: a média (speed do clipe) acompanha os pontos e a duração de agora.
      for (const c of p.clips) if (c.kind === 'video' && c.props.speed) syncSpeed(c, p.media.find((m) => m.id === c.mediaId)?.duration);
      wavesChanged();
      applied.push(prim);
    }
    if (o.op === 'updateClip' && (o.set.start !== undefined || o.set.duration !== undefined)) timed.add(o.clipId);
    if (o.op === 'addClip') for (const c of p.clips) if (!before.has(c.id)) timed.add(c.id);
  });
  if (errors.length) throw new OpValidationError(errors);
  // No fim, e não a cada operação: numa troca de ordem, o vizinho do meio do caminho ainda vai sair dali.
  if (timed.size) closeVideoSeams(p, timed);
  // Uma transição só existe numa emenda: a que ficou sem o vídeo do outro lado (mover, aparar sem ripple) sai.
  dropOrphanTransitions(p);
  // Uma camada que seguia outra que saiu do projeto passa a andar sozinha.
  dropBrokenParents(p);
  // O recorte por uma camada que saiu do projeto (ou que não vale mais) sai junto.
  dropBrokenMattes(p);
  // A forma animada de uma máscara que não é mais por pontos (ou mudou o número de pontos) sai.
  for (const c of p.clips) if (isMaskKind(c.kind)) dropBrokenShapes(c);
  // A etiqueta presa num clipe que saiu do projeto sai junto; a que passou do fim do clipe fica no fim.
  dropBrokenTags(p);
  // A Onda em círculo que ficou sem uma das duas cenas sai; a que seguia uma camada que saiu fica onde está.
  dropBrokenWaves(p);
  // A frase que virava de um título que saiu do projeto volta a entrar sozinha.
  for (const c of p.clips) if (c.kind === 'title' && c.morph && !p.clips.some((x) => x.id === c.morph!.from && x.kind === 'title')) delete c.morph;
  wavesChanged();
  return { project: p, applied };
}

/** Tira as etiquetas presas em clipes que não existem mais e traz para dentro do clipe a que passou da ponta dele. */
function dropBrokenTags(p: Project): void {
  if (!p.tags?.some((t) => t.clipId)) return;
  const clips = new Map(p.clips.map((c) => [c.id, c]));
  const fits = (t: TimelineTag) => !t.clipId || (clips.has(t.clipId) && t.at >= 0 && t.at <= clips.get(t.clipId)!.duration + EPS);
  if (p.tags.every(fits)) return;
  p.tags = p.tags
    .filter((t) => !t.clipId || clips.has(t.clipId))
    .map((t) => (fits(t) ? t : { ...t, at: round(Math.min(clips.get(t.clipId!)!.duration, Math.max(0, t.at))) }));
  if (!p.tags.length) delete p.tags;
}

/** Leva as etiquetas presas no clipe para o novo instante dentro dele (o mesmo conteúdo depois de aparar ou mudar a velocidade). */
function retimeClipTags(p: Project, clipId: string, f: (at: number) => number): void {
  if (p.tags?.some((t) => t.clipId === clipId)) p.tags = p.tags.map((t) => (t.clipId === clipId ? { ...t, at: round(f(t.at)) } : t));
}

/** Ids de clipes tocados por uma lista de operações. */
export function touchedClipIds(ops: Op[]): string[] {
  const ids = new Set<string>();
  for (const o of ops) {
    if ('clipId' in o && typeof o.clipId === 'string') ids.add(o.clipId);
    if (o.op === 'addClip' && o.clip.id) ids.add(o.clip.id);
    if (o.op === 'splitClip' && o.newId) ids.add(o.newId);
    if (o.op === 'insertFreeze') ids.add(o.newId);
    if (o.op === 'insertClip' && isObj(o.clip) && isStr(o.clip.id)) ids.add(o.clip.id);
    if (o.op === 'detachAudio' && o.newId) ids.add(o.newId);
    if (o.op === 'shiftClips') for (const id of o.clipIds) ids.add(id);
    if (o.op === 'setColor' && Array.isArray(o.clipIds)) for (const id of o.clipIds) ids.add(id);
    if (o.op === 'styleCaptions' && Array.isArray(o.clipIds)) for (const id of o.clipIds) ids.add(id);
    if (o.op === 'addEffect' && isStr(o.id)) ids.add(o.id);
    if (o.op === 'addSoundEffect' && isStr(o.id)) ids.add(o.id);
    if (o.op === 'cameraPass' && isStr(o.id)) ids.add(o.id);
    if ((o.op === 'arrange' || o.op === 'beatCut') && Array.isArray(o.clipIds)) for (const id of o.clipIds) ids.add(id);
    if ((o.op === 'addPiece' || o.op === 'addDrawing' || o.op === 'addFigure' || o.op === 'addScene' || o.op === 'addMap' || o.op === 'addChat' || o.op === 'click') && isStr(o.id)) ids.add(o.id);
    if (o.op === 'writeClip') ids.add(o.clip.id);
    if (o.op === 'addShine' && isStr(o.id) && o.clipId === undefined) ids.add(o.id);
  }
  return [...ids];
}

/** Uma descrição curta, em português, de cada operação (para cartões e histórico). */
export function describeOp(o: Op): string {
  switch (o.op) {
    case 'addMedia':
      return `Importar ${o.media.name}`;
    case 'addClip':
      return {
        video: 'Adicionar vídeo',
        audio: 'Adicionar música',
        title: `Adicionar ${o.clip.threeD ? 'texto 3D' : 'título'} "${o.clip.text ?? ''}"`,
        caption: `Adicionar legenda "${o.clip.text ?? ''}"`,
        image: 'Adicionar imagem',
        shape: o.clip.wave ? 'Onda em círculo' : 'Adicionar forma',
        camera: 'Adicionar câmera',
        effect: `Efeito: ${o.clip.effect?.preset ? effectName(o.clip.effect.preset) : 'efeito'}`,
        sfx: `Efeito de som: ${o.clip.soundFx?.preset ? soundFxName(o.clip.soundFx.preset) : 'efeito'}`,
      }[o.clip.kind];
    case 'updateClip':
      if (o.set.wave !== undefined) return 'Mudar a Onda em círculo';
      if (o.set.threeD !== undefined && Object.keys(o.set).length === 1) return o.set.threeD ? 'Ligar o 3D' : 'Desligar o 3D';
      if (o.set.parentId !== undefined && Object.keys(o.set).length === 1) return o.set.parentId ? 'Seguir camada' : 'Soltar camada';
      if (o.set.solid !== undefined) return 'Volume 3D';
      if (o.set.textFx !== undefined) return o.set.textFx === null ? 'Tirar os efeitos de texto' : 'Efeito de texto';
      if (o.set.colorKey !== undefined && Object.keys(o.set).length === 1) return o.set.colorKey === null ? 'Tirar Selecionar por cor' : 'Selecionar por cor';
      if (o.set.blend !== undefined && Object.keys(o.set).length === 1) return `Mistura: ${BLEND_MODES.find((b) => b.id === (o.set.blend ?? 'normal'))?.label ?? 'Normal'}`;
      if (o.set.sceneLight !== undefined && Object.keys(o.set).length === 1) return o.set.sceneLight === null ? 'Tirar a luz da cena' : 'Luz da cena';
      if (o.set.blur !== undefined && Object.keys(o.set).length === 1) return o.set.blur ? 'Desfoque' : 'Tirar o desfoque';
      if (o.set.shadow !== undefined && Object.keys(o.set).length === 1) return o.set.shadow === null ? 'Tirar a sombra' : 'Sombra';
      if (o.set.repeat !== undefined && Object.keys(o.set).length === 1) return o.set.repeat === null ? 'Tirar as cópias' : 'Repetir a camada';
      if ((o.set.flipX !== undefined || o.set.flipY !== undefined) && Object.keys(o.set).every((k) => k === 'flipX' || k === 'flipY')) return 'Espelhar';
      if (o.set.level !== undefined && Object.keys(o.set).length === 1) return o.set.level ? 'Trazer para a frente' : 'Voltar para a ordem da faixa';
      if (o.set.motionBlur !== undefined && Object.keys(o.set).length === 1) return o.set.motionBlur ? 'Desfoque de movimento' : 'Tirar o desfoque de movimento';
      if (o.set.behind !== undefined && Object.keys(o.set).length === 1) return o.set.behind ? 'Mandar para trás do vídeo' : 'Trazer para a frente do vídeo';
      if (o.set.shape !== undefined) return 'Editar forma';
      if (o.set.effect !== undefined) return o.set.effect.preset ? `Trocar efeito: ${effectName(o.set.effect.preset)}` : o.set.effect.camera !== undefined ? 'Letreiros da câmera' : 'Editar efeito';
      if (o.set.mask !== undefined) return o.set.mask === null ? 'Tirar a máscara' : 'Máscara';
      if (o.set.soundFx !== undefined) return o.set.soundFx === null ? 'Tirar o efeito de som' : o.set.soundFx.preset ? `Efeito de som: ${soundFxName(o.set.soundFx.preset)}` : o.set.soundFx.amount === undefined ? 'Trecho do efeito de som' : 'Força do efeito de som';
      if (o.set.echo !== undefined) return o.set.echo === null ? 'Tirar o eco da frase' : 'Eco na frase';
      if (o.set.tone !== undefined) return o.set.tone === null ? 'Som sem equalizador' : 'Equalizador e tom';
      if (o.set.videoFx !== undefined) return o.set.videoFx === null ? 'Tirar o efeito do clipe' : o.set.videoFx.preset ? `Efeito no clipe: ${effectName(o.set.videoFx.preset)}` : o.set.videoFx.amount === undefined ? 'Trecho do efeito' : 'Força do efeito';
      if (o.set.speed !== undefined && isNum(o.set.speed)) return `Velocidade ${speedLabel(normalizeSpeed(o.set.speed))}`;
      return 'Editar clipe';
    case 'trimClip':
      return o.edge === 'start' ? 'Aparar início' : 'Aparar fim';
    case 'splitClip':
      return 'Dividir clipe';
    case 'shiftClips':
      return 'Mover clipes';
    case 'cutTextTime':
      return 'Encurtar texto';
    case 'removeRanges':
      return o.ranges.length === 1 ? 'Apagar trecho' : `Apagar ${o.ranges.length} trechos`;
    case 'overlapSeams':
      return 'Emendas em zigue-zague';
    case 'removeClip':
      return 'Remover clipe';
    case 'removeMedia':
      return 'Tirar da mídia';
    case 'relinkMedia':
      return `Localizar ${o.file.name}`;
    case 'setProperty':
      return `Definir ${propDef(o.prop)?.label ?? o.prop}`;
    case 'setKeyframe':
      return `Ponto de ${propDef(o.prop)?.label ?? o.prop} em ${Number(o.t).toFixed(2)}s`;
    case 'removeKeyframe':
      return 'Remover ponto de animação';
    case 'clearKeyframes':
      return 'Limpar animação';
    case 'retimeGroup':
      return `Ajustar duração de "${o.group}"`;
    case 'updateTrack':
      return 'Editar faixa';
    case 'setAudio':
      return o.set.duck ? (o.set.duck.on === false ? 'Música sem abaixar' : 'Abaixar a música na fala') : o.set.voice ? 'Voz recomendada' : o.set.crossfadeMs !== undefined ? `Som cruzado nas emendas: ${o.set.crossfadeMs} ms` : o.set.musicDb !== undefined ? 'Volume da música' : o.set.voiceDb !== undefined ? 'Volume da voz' : o.set.soundsDb !== undefined ? 'Volume dos sons' : 'Volume geral';
    case 'setColor':
    case 'setClipColor': {
      const look = o.look ? LOOKS.find((l) => l.id === o.look!.id) : undefined;
      const where = o.op === 'setColor' && o.clipIds === 'all' ? ' em todos os vídeos' : o.op === 'setColor' && o.clipIds.length > 1 ? ` em ${o.clipIds.length} vídeos` : '';
      if (look) return `Filtro ${look.label} ${Math.round(o.look!.amount ?? 100)}%${where}`;
      if (o.look) return `LUT importada${where}`;
      if (o.reset && !o.set && o.curves === undefined) return `Tirar a cor${where}`;
      return `Ajustar cor${where}`;
    }
    case 'addLut':
      return `Importar LUT ${o.lut.name}`;
    case 'setTransition':
      return o.type === null ? 'Tirar transição' : `Transição ${o.duration !== undefined ? transitionLabel({ type: o.type, duration: o.duration, direction: o.direction }) : (transitionDef(o.type)?.label ?? o.type)}`;
    case 'paintCutout':
      return o.remove ? 'Tirar traço do recorte' : o.id && !o.points ? 'Ajuste do traço do recorte' : o.mode === 'back' ? 'Pincel do recorte: é fundo' : 'Pincel do recorte: é pessoa';
    case 'setPaint':
      return 'Pincel do recorte';
    case 'erase':
      return o.remove ? 'Voltar o que foi apagado' : o.id && !o.area ? 'Ajuste do que foi apagado' : 'Apagar do vídeo';
    case 'setErase':
      return 'Apagar do vídeo';
    case 'setBeats':
      return o.beats === null ? 'Tirar as batidas' : 'Batidas da música';
    case 'setWordStarts':
      return o.words === null ? 'Tirar o começo das palavras' : 'Começo das palavras';
    case 'pin':
      return o.remove ? (o.keyframes ? 'Prender no vídeo: virar keyframes' : 'Soltar do vídeo') : o.fix ? 'Corrigir o lugar no vídeo' : 'Prender no vídeo';
    case 'setPin':
      return o.pin ? 'Prender no vídeo' : 'Soltar do vídeo';
    case 'matchLayer':
      return o.to === 'frame' ? (o.reverse ? 'Sair da tela cheia' : 'Abrir em tela cheia') : 'Virar outra camada';
    case 'sceneZoom':
      return o.remove ? 'Tirar o zoom da cena' : 'Zoom da cena';
    case 'cutZoom':
      return o.remove ? 'Tirar o zoom do corte' : 'Zoom no corte';
    case 'group':
      return `Agrupar ${o.clipIds.length} camadas`;
    case 'ungroup':
      return 'Desagrupar';
    case 'setGroupLook':
      return o.together !== undefined ? (o.together ? 'Juntar na ordem' : 'Soltar na ordem') : o.restore === 'on' ? 'Ligar o visual do grupo' : o.restore === 'drop' ? 'Apagar o visual antigo do grupo' : o.clipBy ? 'Recortar pela forma' : 'Tirar o recorte pela forma';
    case 'simplifyKeyframes':
      return 'Simplificar keyframes';
    case 'offsetProperty':
      return `Mover toda a animação de ${propDef(o.prop)?.label ?? o.prop}`;
    case 'glue3d':
      return o.remove ? 'Soltar do 3D do vídeo' : 'Prender no 3D do vídeo';
    case 'setGlue':
      return o.glue ? 'Prender no 3D do vídeo' : 'Soltar do 3D do vídeo';
    case 'followTrack':
      return o.target === 'mask' ? 'Máscara seguindo o objeto' : 'Camada seguindo o objeto';
    case 'setMask':
      if (o.remove) return o.index ? `Tirar a máscara ${o.index + 1}` : 'Tirar a máscara';
      if (o.template) return `Máscara: ${MASK_TEMPLATES.find((m) => m.id === o.template)?.label ?? o.template}`;
      if (o.points) return 'Máscara por pontos';
      return o.index ? `Máscara ${o.index + 1}` : 'Máscara';
    case 'setMaskShape':
      return `Forma da máscara em ${Number(o.t).toFixed(2)}s`;
    case 'addMaskPoint':
      return 'Novo ponto na máscara';
    case 'removeMaskPoint':
      return 'Apagar ponto da máscara';
    case 'setEdgeEdit': {
      const e = o.edit;
      const push = typeof e.push === 'number' ? e.push : 0;
      if (push > 0) return 'Pincel da borda: esconder mais';
      if (push < 0) return 'Pincel da borda: mostrar mais';
      return e.soft ? 'Pincel da borda: suavizar' : 'Ajuste da borda';
    }
    case 'removeEdgeEdit':
      return o.all ? 'Tirar os ajustes da borda' : 'Tirar ajuste da borda';
    case 'densifyMask':
      return 'Mais pontos na borda da máscara';
    case 'setKeyframes':
      return `${o.keys.length} pontos em ${propDef(o.prop)?.label ?? o.prop}`;
    case 'swapMedia':
      return 'Trocar a mídia';
    case 'followShape':
      return 'Máscara seguindo o objeto';
    case 'separateImage':
      return 'Separar do fundo';
    case 'followEdge':
      return 'Máscara seguindo a borda';
    case 'setMatte':
      return o.remove ? 'Tirar o recorte' : 'Recorte por outra camada';
    case 'freezeFrame':
    case 'insertFreeze':
      return 'Congelar quadro';
    case 'pasteClips':
      return o.clips.length === 1 ? 'Colar clipe' : `Colar ${o.clips.length} clipes`;
    case 'insertClip':
      return 'Colar clipe';
    case 'detachAudio':
      return 'Separar o áudio';
    case 'pasteEffects':
      return 'Colar efeitos';
    case 'styleCaptions': {
      const tpl = o.preset ? (captionTemplate(o.preset)?.label ?? o.preset) : '';
      const where = o.clipIds === 'all' ? ' em todas' : o.clipIds.length > 1 ? ` em ${o.clipIds.length} legendas` : '';
      return tpl ? `Modelo de legenda: ${tpl}${where}` : `Estilo da legenda${where}`;
    }
    case 'addTemplate':
      return `Título pronto: ${titleTemplate(o.template)?.label ?? o.template}`;
    case 'captionToTitles':
      return o.by === 'whole' ? 'Legenda em título' : 'Legenda em títulos (por palavra)';
    case 'addBackground':
      return `Fundo: ${backgroundDef(o.background)?.label ?? o.background}`;
    case 'addPiece':
      return pieceDef(o.piece)?.label ?? 'Forma pronta';
    case 'addDrawing':
      return o.name ? `Desenho: ${o.name}` : 'Desenho';
    case 'addFigure':
      return figureDef(o.figure)?.label ?? 'Personagem';
    case 'addScene':
      return `Cena: ${SCENES.find((d) => d.id === o.scene)?.label ?? o.scene}`;
    case 'moveFigure':
      return o.move ? `Movimento: ${MOVE_LABEL[o.move] ?? o.move}` : 'Tirar o movimento';
    case 'paintFigure':
      return 'Cor do personagem';
    case 'addMap':
      return `Mapa: ${o.place}`;
    case 'addToMap':
      return 'Pôr no mapa';
    case 'addChat':
      return 'Conversa';
    case 'setChat':
      return 'Mudar a conversa';
    case 'writeClip':
      return `Arrumar ${o.clip.name || 'camada'}`;
    case 'arrange':
      return o.value ? `Mudar em várias: ${o.value.prop === 'level' ? 'Na frente' : (propDef(o.value.prop)?.label ?? o.value.prop)}` : o.words !== undefined ? 'Acertar na voz' : o.beats ? 'Na batida da música' : o.align ? 'Alinhar camadas' : o.distribute ? 'Distribuir camadas' : o.stagger !== undefined ? 'Uma depois da outra' : 'Acabar juntas';
    case 'beatCut':
      return 'Cortar na batida';
    case 'click':
      return 'Clique';
    case 'addEffect':
      return effectName(o.effect);
    case 'addSoundEffect':
      return `Efeito de som: ${soundFxName(o.effect)}`;
    case 'cameraPass':
      return CAMERA_PASS_LABEL;
    case 'addShine':
      return effectName(o.preset ?? 'brilho-metal');
    case 'textEffect':
      return o.effect === null ? 'Tirar efeito de texto' : `Efeito de texto: ${textEffect(o.effect)?.label ?? o.effect}`;
    case 'addTag':
      return 'Marcar com etiqueta';
    case 'updateTag':
      return o.set.at !== undefined ? 'Mover a etiqueta' : o.set.color !== undefined ? 'Cor da etiqueta' : 'Nome da etiqueta';
    case 'removeTag':
      return 'Tirar etiqueta';
    case 'numberTags':
      return 'Numerar as etiquetas';
    case 'setCover':
      return 'Título e thumb';
    case 'setShortPlan':
      return 'Roteiro do vídeo';
    case 'renameProject':
      return 'Renomear projeto';
    case 'setCanvas':
      return `Formato ${o.width}×${o.height}`;
    case 'setTimelineFps':
      return `${o.fps} FPS na linha do tempo`;
    case 'setVideoKind':
      return o.kind === 'curto' ? 'Vídeo curto' : 'Vídeo longo';
    case 'setFormat':
      return `Formato ${formatLabel(o.width, o.height)}`;
    case 'animate':
      return `Animação ${ANIMATION_PRESETS.find((p) => p.name === o.preset)?.label ?? o.preset}`;
    default:
      return 'Edição';
  }
}
