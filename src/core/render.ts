// Composição de um quadro. É o MESMO código na prévia e na exportação: o que
// você vê é o que vai para o MP4 (enquadramento, tempo, legendas e animação).

import { setTextInk, setTextSize } from './textWidth';
import { boxReach, boxContent, boxPad, GROW_TIME, growingSize, paintBox, typedLines } from './textBox';
import { ANCHOR_SIDE, parentOf, BLEND_MODES, type CaptionClip, type Clip, type ClipColorKey, canHaveVideoFx, counterText, type EffectClip, findClip, type ImageClip, type ImageFit, type Layer3DClip, type Project, type ShapeClip, type TextStyle, type TitleClip, type VideoClip, type VisualClip, growSide, hasTextBox, in3D, is3D } from './model';
import { fxActiveAt, fxSpan } from './clipFx';
import { evalClipProp, flatTurn, stretchOf } from './properties';
import { hasColor } from './color/grade';
import { heldSourceTime, type Layer, layersAt, rampAt, type TransitionSpan, transitionSpans, videosAt } from './transitions';
import { apply, cameraAt, insideQuad, invert, type Mat4, multiply, paintOrder, planeMatrix, projectedQuad, type Scene3D, sceneAt, type ShownTime, type Vec3, worldMatrix } from './scene3d';
import {
  canHavePerson,
  type ClipMatte,
  contourPlaces,
  fillMaskAlpha,
  hasPerson,
  finalPxPerPlanePx,
  maskItems,
  isMaskKind,
  isPersonMatte,
  lumaToAlpha,
  type MaskGeom,
  type MaskRegion,
  type MaskSet,
  maskAt,
  masksAt,
  maskImageSize,
  softMaskScale,
  maskKey,
  maskShowBox,
  matteSources,
  personMatteClone,
  placeNear,
} from './mask';
import { paintAt, paintOn } from './cutoutPaint';
import type { TuneColor } from './cutoutTune';
import { type MatteEdge, matteEdgeCpu, matteEdgeIdle } from './matteEdge';
import { paintRim } from './rim';
import { softCanvas, softImage } from './softCache';
import { type GlassField, type GlassFrame, glassFrame, type GlassSpec, halveField, type Mat3, packField, signedDistance } from './glass';
import { groupMembers, groupOf, isGroup, rootProject, settle } from './attach';
import { hasWaves, isWave, type WaveClip, type WaveCut, waveProgress, waveState } from './waves';
import { blurSamples, type LayerShadow, originalId, shadowsOf } from './layerExtras';
import { setLinkQuad } from './link';
import { fadesOf, type GroupFade, type GroupWrap, liftLike, liftOuter } from './groupFade';
import { type Fogged, type Lens, lensAt, lensLook, type LensLook, throughLens } from './lens';
import { drawnLine, lineReach, polysD, shapePolys, tipD, tipSize } from './shapePath';
import { figureOf } from './figureInfo';
import { flattenPath, inPolygon, type P2, type Poly, polyBox } from './svgPath';
import { cssFont } from './fonts';
import { emphasisOf, karaokeWord } from './captions';
import { shownSource } from './speed';
import { coversFrame } from './time';
import { applySceneLight, type SceneLight } from './sceneLight';
import { needsBehind, needsBackdrop, type TextFxFrame, textFxFrame, typedAt } from './textFx';
import { drawTextFx, type TextPart } from './textFxRender';
import { letterCount } from './typing';
import { paintKeyboard } from './keyboard';
import { hiddenByMorph, morphFrame, morphTravel } from './morphRender';
import { colorRuns, textWords, type WordStyle } from './words';
import { drawNeon, type NeonPass, neonReach } from './neon';
import { paintLights, paintPattern, type Reaction } from './backgrounds';
import { drawCameraOsd, type EffectFrame, type EffectLook, effectLook, shineOf } from './effects';
import { paintShine, shineArea, type ShineLook, type ShineResolved } from './shine';
import { hexRgb, selectByColor } from './colorKey';
import { firstInFrame, span } from './exportProbe';
import { checkCanvases, forgetOnCanvasLoss } from './lostCanvases';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface VideoFrame {
  image: CanvasImageSource;
  width: number;
  height: number;
  /**
   * A imagem é só um pedaço do plano (o recorte de uma máscara fina, como uma faixa do logo): onde ele fica, em frações
   * do plano a partir do canto de cima à esquerda. Sem isto, a imagem é o plano inteiro.
   */
  crop?: { x: number; y: number; w: number; h: number };
}

export interface RenderOptions {
  /** Devolve o quadro atual do vídeo do clipe (já posicionado no tempo certo). */
  getVideoFrame: (clip: VideoClip) => VideoFrame | null;
  /** Ajuste temporário de posição durante um arraste (só prévia). */
  dragOffset?: { clipId: string; dx: number; dy: number } | null;
  /**
   * Pixels do canvas por pixel do projeto (padrão 1). A prévia tocando desenha
   * em 1/2 ou 1/4 do tamanho, com o mesmo enquadramento.
   */
  scale?: number;
  /** Sem o preto atrás de tudo: onde não há camada, o quadro sai transparente. */
  clear?: boolean;
  /**
   * Onde o quadro do projeto começa no canvas, em pixels do canvas. Com
   * deslocamento (exportar em outra proporção), o resto do canvas fica preto e
   * nada do projeto passa da borda do quadro dele.
   */
  offset?: { x: number; y: number };
  /**
   * Cor (tela Cor): devolve o quadro do vídeo com a cor do clipe, no tamanho pedido (pixels do canvas). Sem o
   * gancho, ou se ele devolver null, o vídeo entra como está (o "Antes" da tela Cor).
   */
  colorize?: (p: Project, clip: VideoClip, frame: VideoFrame, t: number, width: number, height: number) => CanvasImageSource | null;
  /**
   * Transição (src/core/transitions.ts): recebe a transição, o andamento (0 a 1) e um pintor que desenha um dos
   * lados (A ou B, com posição, escala, opacidade e cor) num canvas transparente do tamanho do quadro em pixels do
   * canvas (`width`×`height`); devolve o quadro misturado nesse tamanho. Sem o gancho, ou se ele devolver null, o
   * corte fica seco (cada lado no seu tempo).
   */
  transition?: (span: TransitionSpan, u: number, paint: (ctx: Ctx2D, side: 'a' | 'b') => void, width: number, height: number) => CanvasImageSource | null;
  /** A imagem (PNG, JPG...) de um clipe de imagem, já carregada. */
  getImage?: (clip: ImageClip) => VideoFrame | null;
  /**
   * Espaço 3D (tela Motion 3D): desenha as camadas 3D da cena, vistas pela câmera, numa imagem transparente de
   * `width`×`height` pixels do canvas. `source` dá o quadro de um vídeo (com a cor) ou a imagem de um clipe. Sem o
   * gancho, as camadas saem planas, como na tela Editar; se ele devolver null (o 3D parou), só as soltas.
   */
  scene3d?: (scene: Scene3D, width: number, height: number, source: (clip: VideoClip | ImageClip) => VideoFrame | null, k: number) => CanvasImageSource | null;
  /** false: sem o Rastro ao andar (exportação de rascunho): cada camada é desenhada uma vez só. */
  trail?: boolean;
  /**
   * Chamado depois de cada coisa desenhada no quadro, com o tipo dela e quantos desenhos de camada foram (o rastro
   * repete). A exportação usa em alguns quadros de amostra para o registro dizer o que pesa (ver exportProbe.ts).
   */
  probe?: (kind: string, draws?: number) => void;
  /**
   * Efeito de vídeo (src/core/effects.ts): recebe o quadro do efeito e o canvas já com tudo o que fica embaixo dele;
   * o quadro do projeto está em (`x`, `y`) com `width`×`height` pixels do canvas. Devolve a imagem com o efeito nesse
   * tamanho. Sem o gancho, ou se ele devolver null, a imagem fica como está (os letreiros da câmera entram igual).
   */
  effect?: (fr: EffectFrame, src: CanvasImageSource, x: number, y: number, width: number, height: number) => CanvasImageSource | null;
  /**
   * Ver a escolha por cor de um brilho (botão Ver máscara e a ferramenta da IA): `id` = o clipe (brilho dentro dele) ou
   * o bloco do brilho. "mask": a área fica como é e o resto da camada escurece, sem a faixa; "plain": a camada sem a
   * faixa (o conta-gotas pega a cor de verdade). `stats` recebe o tamanho da área (frações do quadro).
   */
  keyView?: KeyView | null;
  /** O tempo no arquivo do quadro de cada vídeo na tela agora (a prévia): quem está preso no 3D do vídeo anda com o quadro, não com o relógio. */
  shownTime?: ShownTime;
  /** Texto em neon: a parte dele que está sendo desenhada (a luz ou o tubo) e o molde já pronto das duas. */
  neonPass?: NeonPass;
  matte?: MatteImage;
  /** O quadro que está sendo montado (posto pelo `renderFrame`): o que é igual para várias camadas do mesmo quadro é feito uma vez. */
  frame?: {
    behind?: OffscreenCanvas | null;
    /** Para o vidro: os canvas em que o quadro está sendo montado, do de baixo para o de cima (o quadro e, dentro de um grupo, o dele). */
    under?: { cv: CanvasImageSource; x: number; y: number }[];
  };
}

/** O id do Ver máscara do Selecionar por cor do clipe (o do brilho é o id do próprio clipe). */
export const colorKeyViewId = (clipId: string): string => `${clipId}#key`;

export interface KeyView {
  id: string;
  mode: 'mask' | 'plain';
  stats?: KeyViewStats | null;
}

export interface KeyViewStats {
  /** Quanto do quadro a área cobre (0 a 1). */
  fraction: number;
  /** A caixa da área (frações do quadro, do canto de cima à esquerda); null: nada escolhido. */
  box: { x: number; y: number; w: number; h: number } | null;
}

/** O que um bloco de efeito faz no instante `t`: o tratamento da imagem e os letreiros da câmera. null: nada (força 0). */
export function effectAt(p: Project, c: EffectClip, t: number): EffectLook | null {
  // O tempo conta do começo do bloco: o mesmo bloco desenha o mesmo efeito onde quer que esteja.
  return effectLook(c.effect, evalClipProp(c, 'amount', t) / 100, Math.max(0, t - c.start), p.settings.fps || 30, c.duration);
}

/** Rascunho da área do brilho (reaproveitado entre quadros). */
let shineBuf: Float32Array | null = null;

/**
 * Pinta o brilho de metal na caixa (`x`, `y`, `w`×`h`, pixels do canvas) do contexto, no lugar: lê os pixels, acha a
 * área (a camada toda ou a cor escolhida), passa a faixa e devolve. `k` = pixels do canvas por pixel do projeto;
 * `refArea` = o tamanho do quadro do projeto em pixels do canvas (os pedaços pequenos da escolha por cor contam dele).
 */
export function drawShine(ctx: Ctx2D, look: ShineLook, x: number, y: number, w: number, h: number, k: number, refArea: number): void {
  if (w < 1 || h < 1) return;
  span(
    'brilho de metal',
    () => {
      const img = ctx.getImageData(x, y, w, h);
      const n = w * h;
      if (!shineBuf || shineBuf.length < n) shineBuf = new Float32Array(n);
      const area = shineArea(img.data, w, h, look.s, k, refArea, shineBuf);
      if (paintShine(img.data, w, h, look, area, k)) ctx.putImageData(img, x, y);
    },
    w * h,
  );
}

/** O brilho de dentro do clipe, com todos os números (vale em qualquer instante: o Ver máscara não depende do trecho). */
export function clipShineOf(c: Clip): ShineResolved | null {
  return canHaveVideoFx(c) && c.videoFx ? shineOf(c.videoFx) : null;
}

/**
 * Ver máscara: na caixa (pixels do canvas), a área do brilho fica como é e o resto escurece; `view.stats` recebe o
 * tamanho dela. `cw`×`ch` = o quadro do projeto em pixels do canvas.
 */
function drawKeyView(ctx: Ctx2D, s: ShineResolved, view: KeyView, x: number, y: number, w: number, h: number, k: number, cw: number, ch: number): void {
  if (w < 1 || h < 1) return;
  const img = ctx.getImageData(x, y, w, h);
  const n = w * h;
  if (!shineBuf || shineBuf.length < n) shineBuf = new Float32Array(n);
  const area = shineArea(img.data, w, h, s, k, cw * ch, shineBuf);
  const px = img.data;
  let sum = 0;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let j = 0, i = 0; j < h; j++) {
    for (let q = 0; q < w; q++, i++) {
      const a = area[i];
      const o = i * 4;
      const al = px[o + 3] / 255;
      // A área sem a transparência (a parte da camada que conta): fora dela, a camada fica a 22%.
      const inside = al > 0 ? Math.min(1, a / al) : 0;
      sum += a;
      if (a >= 0.5) {
        if (q < x0) x0 = q;
        if (q > x1) x1 = q;
        if (j < y0) y0 = j;
        if (j > y1) y1 = j;
      }
      if (inside >= 1) continue;
      const f = 0.22 + 0.78 * inside;
      px[o] *= f;
      px[o + 1] *= f;
      px[o + 2] *= f;
    }
  }
  ctx.putImageData(img, x, y);
  view.stats = {
    fraction: Math.round((sum / Math.max(1, cw * ch)) * 1e4) / 1e4,
    box: x1 < 0 ? null : { x: (x + x0) / cw, y: (y + y0) / ch, w: (x1 - x0 + 1) / cw, h: (y1 - y0 + 1) / ch },
  };
}

/**
 * Selecionar por cor na caixa (pixels do canvas) da camada já desenhada: fica só onde tem as cores (com `invert`, só
 * onde não tem). Com o Ver máscara (`view` "mask"), em vez de cortar, o resto escurece e `view.stats` recebe o tamanho.
 */
function applyColorKey(lc: Ctx2D, key: ClipColorKey, view: KeyView | null, x: number, y: number, w: number, h: number, k: number, cw: number, ch: number): void {
  if (w < 1 || h < 1) return;
  const img = lc.getImageData(x, y, w, h);
  const n = w * h;
  if (!shineBuf || shineBuf.length < n) shineBuf = new Float32Array(n);
  const cov = selectByColor(img.data, w, h, key, k, shineBuf, cw * ch);
  const px = img.data;
  const showing = view?.mode === 'mask';
  let sum = 0;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let j = 0, i = 0; j < h; j++) {
    for (let q = 0; q < w; q++, i++) {
      const o = i * 4;
      const a = key.invert ? 1 - cov[i] : cov[i];
      if (showing) {
        const al = px[o + 3] / 255;
        sum += a * al;
        if (a * al >= 0.5) {
          if (q < x0) x0 = q;
          if (q > x1) x1 = q;
          if (j < y0) y0 = j;
          if (j > y1) y1 = j;
        }
        if (a >= 1) continue;
        const f = 0.22 + 0.78 * a;
        px[o] *= f;
        px[o + 1] *= f;
        px[o + 2] *= f;
      } else if (a < 1) px[o + 3] *= a;
    }
  }
  lc.putImageData(img, x, y);
  if (view && showing)
    view.stats = {
      fraction: Math.round((sum / Math.max(1, cw * ch)) * 1e4) / 1e4,
      box: x1 < 0 ? null : { x: (x + x0) / cw, y: (y + y0) / ch, w: (x1 - x0 + 1) / cw, h: (y1 - y0 + 1) / ch },
    };
}

/**
 * O quadro precisa do canvas comum (pixels lidos e pintados aqui, não na placa de vídeo): o brilho de metal pinta nos
 * pixels do quadro. A prévia tocando usa isto para desenhar esse quadro igual à exportação.
 */
export function needsCanvasFrame(p: Project, t: number, items: DrawItem[] = drawItemsAt(p, t), keyView?: KeyView | null, trail?: boolean): boolean {
  if (keyView) return true;
  for (const l of items) {
    if (l.kind === 'effect') {
      if (effectAt(p, l.clip, t)?.shine) return true;
    } else if (l.kind === 'group') return true;
    else if (l.kind === 'scene') {
      if ((l.soft && !(isGlass(l.clips[0]) && !apartIn3D(l.clips[0]))) || motionSamples(p, l.clips, t, 1, { trail })) return true;
    } else if (l.kind === 'clip') {
      if (clipFxAt(p, l.clip, t)?.shine) return true;
      // Modo de mistura e Selecionar por cor: desenhados aqui como na exportação.
      if (blendOp(l.clip) || softClip(l.clip) || motionSamples(p, [l.clip], t, 1, { trail })) return true;
      if ('colorKey' in l.clip && l.clip.colorKey) return true;
      // Espelhada: o desenho virado é feito aqui.
      if ((l.clip as { flipX?: boolean }).flipX || (l.clip as { flipY?: boolean }).flipY) return true;
      // Os pontos reagindo a uma onda são desenhados aqui (a placa guarda a forma pronta, sem o que passa por ela).
      if (l.clip.kind === 'shape' && l.clip.shape.pattern?.react && reactionAt(p, l.clip, t)) return true;
    }
  }
  return false;
}

/** O que se desenha, do fundo para a frente: as camadas planas, as transições e cada grupo seguido de camadas 3D. */
export type DrawItem =
  | Layer
  | {
      kind: 'scene';
      clips: Layer3DClip[];
      /** Uma camada só, com mistura, luz da cena ou desfoque. */
      soft?: boolean;
      /** Do mesmo grupo 3D, já desenhadas numa cena de antes: não aparecem de novo, mas escondem o que está atrás delas. */
      hide?: Layer3DClip[];
    }
  /**
   * Um grupo que vale como uma peça só: as camadas dele se juntam à parte e entram no quadro de uma vez, com a opacidade
   * do grupo e, com `wrap`, a máscara, o molde, o desfoque, a sombra, a mistura e o efeito dele.
   */
  | GroupItem;
export type GroupItem = {
  kind: 'group';
  /** O grupo (e qual das cópias dele). Vazio: não é um grupo, é uma cena cortada por uma Onda em círculo. */
  id: string;
  opacity: number;
  items: DrawItem[];
  wrap?: GroupWrap;
  /** Onda em círculo passando: o que está aqui dentro aparece só dentro (ou só fora) do círculo de cada onda. */
  cuts?: WaveCut[];
  /** A mistura da camada cortada (ela é desenhada à parte, e a mistura vale na hora de entrar no quadro). */
  op?: GlobalCompositeOperation;
};

/** A camada tem sombra, luz da cena ou desfoque: desenhada à parte, inteira, e só então posta no quadro. */
const softClip = (c: Clip): boolean => ('blur' in c && !!c.blur) || ('sceneLight' in c && !!c.sceneLight) || shadowsOf(c).length > 0 || !!(c as Fogged).fog;
/** Numa cena 3D, a camada com mistura, sombra, luz da cena ou desfoque também entra sozinha. */
const apartIn3D = (c: Clip): boolean => softClip(c) || !!blendOp(c);
type GlassClip = ShapeClip & { shape: { glass: GlassSpec } };
/** A forma é de vidro: ela mostra (entortado) o que já está no quadro. */
export const isGlass = (c: Clip): c is GlassClip => c.kind === 'shape' && !!c.shape.glass && !c.shape.points && !isWave(c);

/**
 * As camadas do instante `t` com as 3D seguidas (na ordem de desenho) juntas numa cena só: dentro dela, quem está
 * mais perto da câmera fica na frente. Uma camada plana entre elas separa as cenas (como no After Effects).
 */
export function drawItemsAt(p: Project, t: number): DrawItem[] {
  // A camada que serve de recorte para outra não aparece sozinha (como no After Effects).
  const mattes = hiddenAsMatte(p);
  const waves = hasWaves(p);
  const items = itemsOf(
    p,
    t,
    layersAt(p, t, isActiveAt).filter((l) => l.kind !== 'clip' || (!mattes.has(originalId(l.clip.id)) && !(waves && goneByWave(p, l.clip, t)))),
    lensAt(p, t),
  );
  return waves ? cutByWaves(p, t, items) : items;
}

/** Onda em círculo: a cena que ainda não entrou, ou a que já saiu, não aparece (a camada, ou um grupo em que ela está). */
function goneByWave(p: Project, c: Clip, t: number): boolean {
  const seen = new Set<string>();
  for (let x: Clip | undefined = findClip(p, originalId(c.id)); x && !seen.has(x.id); x = groupOf(p, x)) {
    seen.add(x.id);
    if (waveState(p, x.id, t) === 'hidden') return true;
  }
  return false;
}

/**
 * Onda em círculo passando: cada cena dela (uma camada, ou um grupo, que nessa hora entra como uma peça só) fica
 * dentro de um item à parte, que o desenho corta pelo círculo. Uma camada 3D cortada sai da cena das vizinhas.
 */
function cutByWaves(p: Project, t: number, items: DrawItem[]): DrawItem[] {
  const cutsOf = (id: string): WaveCut[] | null => {
    const s = id ? waveState(p, originalId(id), t) : 'whole';
    return Array.isArray(s) ? s : null;
  };
  const piece = (item: DrawItem, cuts: WaveCut[], op?: GlobalCompositeOperation | null): GroupItem => ({ kind: 'group', id: '', opacity: 1, items: [item], cuts, ...(op ? { op } : {}) });
  const out = items.flatMap<DrawItem>((l) => {
    if (l.kind === 'clip') {
      const cuts = cutsOf(l.clip.id);
      if (!cuts) return [l];
      const op = blendOp(l.clip);
      return [piece(op ? { ...l, clip: { ...l.clip, blend: undefined } as VisualClip } : l, cuts, op)];
    }
    if (l.kind === 'scene') {
      if (!l.clips.some((c) => cutsOf(c.id))) return [l];
      const out: DrawItem[] = [];
      let run: Layer3DClip[] = [];
      const flush = () => {
        if (run.length) out.push({ ...l, clips: run });
        run = [];
      };
      for (const c of l.clips) {
        const cuts = cutsOf(c.id);
        if (!cuts) run.push(c);
        else {
          flush();
          out.push(piece({ ...l, clips: [c] }, cuts));
        }
      }
      flush();
      return out;
    }
    if (l.kind === 'group') {
      const inner: GroupItem = { ...l, items: cutByWaves(p, t, l.items) };
      const cuts = cutsOf(l.id);
      return [cuts ? piece(inner, cuts) : inner];
    }
    return [l];
  });
  // As duas cenas da mesma onda, uma logo depois da outra: juntas à parte, somadas (uma só fora, a outra só dentro do
  // círculo), e só então postas no quadro. Assim a borda não deixa passar o que está atrás (nem um fio escuro).
  const one = (l: DrawItem | undefined): (GroupItem & { cuts: WaveCut[] }) | null => (l?.kind === 'group' && l.cuts?.length === 1 && !l.op ? (l as GroupItem & { cuts: WaveCut[] }) : null);
  for (let i = 0; i + 1 < out.length; i++) {
    const [a, b] = [one(out[i]), one(out[i + 1])];
    if (a && b && a.cuts[0].wave.id === b.cuts[0].wave.id && a.cuts[0].inside !== b.cuts[0].inside) out.splice(i, 2, { kind: 'group', id: '', opacity: 1, items: [a, { ...b, op: 'lighter' }] });
  }
  return out;
}

/**
 * A camada não aparece neste instante: a Opacidade está em 0. Com Rastro ao andar ela pode aparecer noutro instante de
 * dentro do quadro, e com efeito de vídeo os letreiros da câmera são desenhados à parte: essas seguem o caminho normal.
 */
const unseen = (c: VisualClip, t: number): boolean => evalClipProp(c, 'opacity', t) <= 0 && !('motionBlur' in c && c.motionBlur) && !('videoFx' in c && c.videoFx);

/**
 * O que vale a pena desenhar: sem as camadas com Opacidade 0. O quadro sai igual, mas uma camada escondida com máscara,
 * recorte ou Selecionar por cor custava tanto quanto uma que aparece. É a última conta da lista: uma camada plana entre
 * duas 3D separa as cenas mesmo escondida.
 */
export function seenItems(items: DrawItem[], t: number): DrawItem[] {
  return items.flatMap<DrawItem>((l) => {
    if (l.kind === 'clip') return unseen(l.clip, t) ? [] : [l];
    if (l.kind === 'scene') return l.clips.every((c) => unseen(c, t)) ? [] : [l];
    if (l.kind !== 'group' || l.wrap) return [l];
    const inside = l.opacity > 0 ? seenItems(l.items, t) : [];
    return inside.length ? [{ ...l, items: inside }] : [];
  });
}

/**
 * O círculo de uma onda no instante (px do projeto, a partir do canto de cima à esquerda): o centro, o raio de agora
 * e o raio final. O centro é a Posição da onda, somada ao meio da camada que ela segue.
 */
export function waveCircle(p: Project, w: WaveClip, t: number, drag?: RenderOptions['dragOffset']): { x: number; y: number; r: number; max: number } {
  const { width: W, height: H } = p.settings;
  const rect = shapeRect(p, w, t, drag);
  let [x, y] = [rect.x + rect.w / 2, rect.y + rect.h / 2];
  const f = w.wave.follow ? findClip(p, w.wave.follow) : undefined;
  const q = f && isActiveAt(f, t) ? layerQuad(p, f, t) : null;
  if (q) {
    x += q.reduce((a, v) => a + v[0], 0) / q.length;
    y += q.reduce((a, v) => a + v[1], 0) / q.length;
  }
  // Sozinho: até o anel inteiro (e a borda suave) passar do canto mais distante.
  const far = Math.max(Math.hypot(x, y), Math.hypot(W - x, y), Math.hypot(x, H - y), Math.hypot(W - x, H - y));
  const max = w.wave.radius > 0 ? w.wave.radius : far + (w.wave.ring ? w.wave.inner : 0) + w.wave.soft / 2;
  const e = waveProgress(w, t);
  return { x, y, max, r: Math.max(0, max * (w.wave.close ? 1 - e : e)) };
}

/** Em quantos pontos o degradê do rastro da onda é medido. */
const WAVE_STOPS = 96;

/**
 * O rastro da onda (`motionBlur`): os raios que o círculo tem enquanto o quadro fica "aberto", como nas outras camadas.
 * Um raio só: a onda não tem rastro, ou o círculo mal anda neste quadro. O centro é o do instante.
 */
export function waveRadii(p: Project, w: WaveClip, o: { r: number; max: number }, t: number, opts: Pick<RenderOptions, 'trail'>, k: number): number[] {
  if (!w.motionBlur || opts.trail === false) return [o.r];
  const open = w.motionBlur / 100 / p.settings.fps;
  const [from, to] = [Math.max(t - open / 2, w.start), Math.min(t + open / 2, w.start + w.duration)];
  const at = (time: number) => Math.max(0, o.max * (w.wave.close ? 1 - waveProgress(w, time) : waveProgress(w, time)));
  const n = to > from ? blurSamples(Math.abs(at(to) - at(from)) * k) : 1;
  return n < 2 ? [o.r] : Array.from({ length: n }, (_, i) => at(from + ((to - from) * (i + 0.5)) / n));
}

/** Corta o que está no canvas pelo círculo de cada onda (o canvas no tamanho do quadro, já na escala `k`). */
function cutCanvas(g: Ctx2D, p: Project, cuts: WaveCut[], t: number, opts: RenderOptions, k: number): void {
  const { width: W, height: H } = p.settings;
  g.save();
  g.setTransform(k, 0, 0, k, 0, 0);
  g.globalAlpha = 1;
  g.filter = 'none';
  for (const cut of cuts) {
    // A onda do instante (com o que está animado nela já no valor de agora).
    const w = p.clips.find((c) => c.id === cut.wave.id);
    if (!isWave(w)) continue;
    const o = waveCircle(p, w, t, opts.dragOffset);
    const soft = Math.max(1 / k, w.wave.soft);
    const radii = waveRadii(p, w, o, t, opts, k);
    const [near, far] = [Math.max(0, Math.min(...radii) - soft / 2), Math.max(...radii) + soft / 2];
    const disc = g.createRadialGradient(o.x, o.y, near, o.x, o.y, far);
    if (radii.length < 2) {
      disc.addColorStop(0, 'rgba(0,0,0,1)');
      disc.addColorStop(1, 'rgba(0,0,0,0)');
    } else {
      // Com rastro: em cada ponto, a parte do tempo do quadro em que ele esteve dentro do círculo.
      for (let i = 0; i <= WAVE_STOPS; i++) {
        const d = near + ((far - near) * i) / WAVE_STOPS;
        const a = radii.reduce((sum, r) => sum + Math.min(1, Math.max(0, (r + soft / 2 - d) / soft)), 0) / radii.length;
        disc.addColorStop(i / WAVE_STOPS, `rgba(0,0,0,${a.toFixed(4)})`);
      }
    }
    g.globalCompositeOperation = cut.inside ? 'destination-in' : 'destination-out';
    g.fillStyle = disc;
    g.fillRect(0, 0, W, H);
  }
  g.restore();
}

/**
 * Os pontos do fundo que reagem: o círculo (px do projeto) da onda ou da forma redonda que eles acompanham, no
 * instante. null: a forma não reage, ou não há nada passando agora.
 */
export function reactionAt(p: Project, c: ShapeClip, t: number, opts?: RenderOptions): Reaction | null {
  const re = c.shape.pattern?.react;
  if (!re || c.shape.pattern!.type !== 'dots') return null;
  const src = findClip(p, re.to);
  if (!src || src.kind !== 'shape' || src.id === c.id) return null;
  const { to: _to, ...numbers } = re;
  if (isWave(src)) return isActiveAt(src, t) ? { ...waveCircle(p, src, t, opts?.dragOffset), ...numbers } : null;
  if (src.shape.type !== 'ellipse' || isGroup(src) || in3D(src) || !isActiveAt(src, t)) return null;
  const o = shapeRect(p, src, t, opts?.dragOffset);
  return { x: o.x + o.w / 2, y: o.y + o.h / 2, r: (o.w + o.h) / 4, ...numbers };
}

/** Quanto os pontos de um fundo que reage andam (px, no máximo) entre os instantes `a` e `b` do mesmo quadro. */
function reactionTravel(a: Shot, b: Shot, ca: ShapeClip, cb: ShapeClip): number {
  const [ra, rb] = [reactionAt(a.p, ca, a.t), reactionAt(b.p, cb, b.t)];
  if (!ra || !rb) return 0;
  const moved = Math.abs(ra.r - rb.r) + Math.hypot(ra.x - rb.x, ra.y - rb.y);
  // A conta do afastamento (q = u²(3 − 2u)) sobe no máximo 1,5 por faixa.
  return Math.max(Math.abs(ra.force), Math.abs(rb.force)) * Math.min(1, (1.5 * moved) / Math.max(1, Math.min(ra.band, rb.band)));
}

/** As paradas do anel da onda: onde (0 a 1, de dentro para fora), a cor (brilho ou miolo) e a opacidade. */
const RING_STOPS = (at: number): [number, 'glow' | 'core', number][] => [
  [0, 'glow', 0],
  [at * 0.9012, 'glow', 0.34],
  [at, 'core', 0.95],
  [at + (1 - at) * 0.1017, 'glow', 0.42],
  [1, 'glow', 0],
];

/**
 * O degradê do anel (px a partir do centro, com a opacidade já pronta) para o círculo nos raios `radii`: um raio, o anel
 * daquele instante; vários (o rastro), a média deles, com cada cor pesando pela opacidade dela. O anel vai de `inner` px
 * para dentro da borda até `outer` px para fora. Com o círculo ainda pequeno, a parte de dentro não cabe e o degradê é
 * apertado do centro até a borda de fora: o anel nasce aberto em volta do centro, e não como um ponto de luz.
 */
export function waveRingStops(w: WaveClip['wave'], radii: number[], strength: (r: number) => number): { from: number; to: number; stops: { r: number; c: number[] }[] } | null {
  const rgb = { glow: hexRgb(w.glow) ?? [143, 136, 255], core: hexRgb(w.core) ?? [235, 233, 255] };
  const wide = w.inner + w.outer;
  if (wide <= 0) return null;
  const look = RING_STOPS(w.inner / wide).map(([at, tone, a]) => ({ at, c: [...rgb[tone], a] }));
  // Nos primeiros px do raio o anel ainda está acendendo.
  const rings = radii.map((r) => ({ from: Math.max(0, r - w.inner), to: r + w.outer, a: strength(r) * Math.min(1, r / 2) })).filter((x) => x.a > 0 && x.to > x.from);
  if (!rings.length) return null;
  const [from, to] = [Math.min(...rings.map((x) => x.from)), Math.max(...rings.map((x) => x.to))];
  if (radii.length < 2) return { from, to, stops: look.map((s) => ({ r: from + s.at * (to - from), c: [s.c[0], s.c[1], s.c[2], s.c[3] * rings[0].a] })) };
  const stops = Array.from({ length: WAVE_STOPS + 1 }, (_, i) => {
    const r = from + ((to - from) * i) / WAVE_STOPS;
    const sum = [0, 0, 0, 0];
    for (const x of rings) {
      const at = (r - x.from) / (x.to - x.from);
      if (at <= 0 || at >= 1) continue;
      const n = look.findIndex((s) => s.at >= at);
      const [a, b] = [look[n - 1], look[n]];
      const mid = a.c.map((v, j) => v + ((b.c[j] - v) * (at - a.at)) / Math.max(1e-6, b.at - a.at));
      const weight = (mid[3] * x.a) / radii.length;
      for (let j = 0; j < 3; j++) sum[j] += mid[j] * weight;
      sum[3] += weight;
    }
    return { r, c: sum[3] ? [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3], sum[3]] : [...rgb.glow, 0] };
  });
  return { from, to, stops };
}

/** O anel de luz da Onda em círculo, em volta da borda do círculo. Enfraquece conforme o círculo chega ao raio final. */
function drawWaveRing(ctx: Ctx2D, p: Project, c: WaveClip, t: number, opts: RenderOptions, k: number): void {
  const w = c.wave;
  if (!w.ring || !isActiveAt(c, t)) return;
  const o = waveCircle(p, c, t, opts.dragOffset);
  const power = Math.min(1, Math.max(0, evalClipProp(c, 'opacity', t))) * (w.power / 100);
  const ring = waveRingStops(w, waveRadii(p, c, o, t, opts, k), (r) => power * Math.min(1, Math.max(0, 1.15 - (1.1316 * r) / Math.max(1, o.max))));
  if (!ring) return;
  const { from, to, stops } = ring;
  const fill = ctx.createRadialGradient(o.x, o.y, from, o.x, o.y, to);
  for (const s of stops) fill.addColorStop(Math.min(1, Math.max(0, (s.r - from) / (to - from))), `rgba(${Math.round(s.c[0])},${Math.round(s.c[1])},${Math.round(s.c[2])},${s.c[3].toFixed(4)})`);
  ctx.save();
  ctx.fillStyle = fill;
  ctx.fillRect(o.x - to, o.y - to, to * 2, to * 2);
  ctx.restore();
}

/** As camadas que não aparecem sozinhas por serem o molde de outra: a própria e, se o molde é um grupo, as de dentro dele. */
function hiddenAsMatte(p: Project): Set<string> {
  const out = matteSources(p);
  if (!out.size) return out;
  for (const id of [...out]) {
    const g = findClip(p, id);
    if (g && isGroup(g)) for (const m of groupMembers(p, id)) out.add(m.id);
  }
  return out;
}

/** As camadas de dentro do grupo `id` no instante, já juntas como se desenham (para o grupo que serve de molde). */
function groupItemsAt(p: Project, t: number, id: string, copy?: string): DrawItem[] {
  const inside = new Set(groupMembers(p, id).map((m) => m.id));
  // Aqui o grupo é só o desenho dele: sem a opacidade e o visual dele mesmo (e dos de fora).
  const place = (c: VisualClip): number => fadesOf(c).findIndex((x) => (copy ? x.id === copy : originalId(x.id) === id));
  const bare = (c: VisualClip): VisualClip => {
    const at = place(c);
    if (at < 0) return c;
    let out = c;
    for (let i = fadesOf(c).length - 1; i >= at; i--) out = liftOuter(out);
    return out;
  };
  // `copy`: só as camadas desta cópia do grupo (o nome que a cópia leva na opacidade delas).
  const layers = layersAt(p, t, isActiveAt).flatMap((l): Layer[] => (l.kind === 'clip' && inside.has(originalId(l.clip.id)) && (!copy || place(l.clip) >= 0) ? [{ kind: 'clip', clip: bare(l.clip) }] : []));
  return itemsOf(p, t, layers, lensAt(p, t));
}

/** Todas as camadas de dentro de uma lista de coisas a desenhar (as dos grupos e das cenas também). */
function leafClips(items: readonly DrawItem[]): VisualClip[] {
  return items.flatMap((l) => (l.kind === 'clip' ? [l.clip] : l.kind === 'scene' ? (l.clips as VisualClip[]) : l.kind === 'group' ? leafClips(l.items) : []));
}

/** O grupo de fora que some junto com a camada. undefined: nenhum, ou a camada precisa do que está atrás do grupo. */
function fadeOf(c: Clip): GroupFade | undefined {
  const f = fadesOf(c).at(-1);
  if (!f || f.opacity <= 0) return undefined;
  // O grupo com máscara, sombra ou outro visual de peça só leva todas as camadas dele.
  if (f.wrap) return f;
  if (blendOp(c) || ('sceneLight' in c && c.sceneLight)) return undefined;
  return (c.kind === 'title' || c.kind === 'caption') && (c.style.neon || needsBackdrop(c.textFx)) ? undefined : f;
}

/** Junta as camadas de cada grupo meio transparente. Uma camada sozinha não precisa: a opacidade já está nela. */
function fadeGroups(p: Project, t: number, layers: Layer[], lens: Lens | null): (Layer | GroupItem)[] {
  const clips = (id: string) => layers.flatMap((l) => (l.kind === 'clip' && fadeOf(l.clip)?.id === id ? [l.clip] : []));
  const ids = new Set(layers.flatMap((l) => (l.kind === 'clip' && fadeOf(l.clip)?.id) || []));
  // O grupo todo em 3D entra na cena pela distância até a câmera (`itemsOf`).
  for (const id of ids) {
    const list = clips(id);
    if ((list.length < 2 && !fadeOf(list[0])?.wrap) || list.every(is3D)) ids.delete(id);
  }
  if (!ids.size) return layers;
  const out: { id?: string; fade?: GroupFade; layers: Layer[] }[] = [];
  const box = (l: Layer): { x: number; y: number; w: number; h: number } | null => {
    const q = l.kind === 'clip' ? layerQuad(p, l.clip, t) : null;
    if (!q) return null;
    const [xs, ys] = [q.map((v) => v[0]), q.map((v) => v[1])];
    return { x: Math.min(...xs) - 40, y: Math.min(...ys) - 40, w: Math.max(...xs) - Math.min(...xs) + 80, h: Math.max(...ys) - Math.min(...ys) + 80 };
  };
  const apart = (a: Layer, b: Layer): boolean => {
    const [p1, p2] = [box(a), box(b)];
    return !!p1 && !!p2 && (p1.x + p1.w < p2.x || p2.x + p2.w < p1.x || p1.y + p1.h < p2.y || p2.y + p2.h < p1.y);
  };
  for (const l of layers) {
    const fade = l.kind === 'clip' ? fadeOf(l.clip) : undefined;
    if (!fade || !ids.has(fade.id)) {
      out.push({ layers: [l] });
      continue;
    }
    // Com outras camadas no meio (o texto fica numa faixa acima da das formas), só desce até as dele se não passar por
    // baixo de nenhuma: a ordem na tela não muda quando o grupo começa a sumir.
    const at = out.map((x) => x.id).lastIndexOf(fade.id);
    if (at >= 0 && out.slice(at + 1).every((x) => x.layers.every((o) => apart(o, l)))) out[at].layers.push(l);
    else out.push({ id: fade.id, fade, layers: [l] });
  }
  return out.flatMap<Layer | GroupItem>((x) => (x.fade && (x.layers.length > 1 || x.fade.wrap) ? [groupItem(x.fade, itemsOf(p, t, x.layers.map(lifted), lens))] : x.layers));
}
const lifted = (l: Layer): Layer => (l.kind === 'clip' ? { ...l, clip: liftOuter(l.clip) } : l);
const groupItem = (f: GroupFade, items: DrawItem[]): GroupItem => ({ kind: 'group', id: f.id, opacity: f.opacity, items, ...(f.wrap ? { wrap: f.wrap } : {}) });

/**
 * Os quatro cantos de uma camada 3D no espaço (null: sem tamanho conhecido). Para a ordem de desenho entre as camadas
 * e os grupos que entram como uma peça só.
 */
function spaceQuad(p: Project, c: Layer3DClip, t: number): [Vec3, Vec3, Vec3, Vec3] | null {
  let size: { w: number; h: number } | null = null;
  if (c.kind === 'video' || c.kind === 'image') {
    const m = p.media.find((x) => x.id === c.mediaId);
    if (m && m.width > 0 && m.height > 0) size = c.kind === 'video' ? videoFit(p, m) : imageFit(p, m, c.fit);
  } else if (c.kind === 'shape') size = { w: c.shape.width, h: c.shape.height };
  else {
    const g = measureCtx();
    if (g) {
      const [w, h] = shownSize(layoutText(g, p, c, t));
      size = { w, h };
    } else size = { w: Math.max(...c.text.split('\n').map((x) => x.length)) * c.style.fontSize * 0.55, h: c.text.split('\n').length * c.style.fontSize * 1.2 };
  }
  if (!size) return null;
  const m = planeMatrix(p, c, t);
  const [w, h] = [size.w / 2, size.h / 2];
  return [apply(m, [-w, -h, 0]), apply(m, [w, -h, 0]), apply(m, [w, h, 0]), apply(m, [-w, h, 0])];
}

/** Marca de uma camada que entra sozinha na cena partida (não é um grupo). */
const ALONE = '#';

/** Quem está mais para fora na corrente de grupos e camadas 3D que a camada segue (ela mesma, se não segue ninguém). */
function rootOf(p: Project, c: Layer3DClip): string {
  let at: Clip = c;
  const seen = new Set<string>();
  while (!seen.has(at.id)) {
    seen.add(at.id);
    const par: Clip | undefined = parentOf(p, at);
    if (!par || !is3D(par)) break;
    at = par;
  }
  return at.id;
}
/** A camada esconde o que está atrás dela: inteira, sem recorte por outra, mistura nem desfoque. */
const hides = (c: Layer3DClip, t: number): boolean =>
  evalClipProp(c, 'opacity', t) >= 0.999 && !blendOp(c) && !('blur' in c && c.blur) && !('matte' in c && c.matte) && !c.glue?.inside && !isGlass(c) && !(c.kind === 'shape' && c.group);

/** Em cada cena de `items` (e de dentro dos grupos), o que do mesmo grupo 3D já foi desenhado antes: `past`. */
function hideBehind(p: Project, items: DrawItem[], past: Map<string, Layer3DClip[]>): void {
  for (const l of items) {
    if (l.kind === 'group') hideBehind(p, l.items, past);
    else if (l.kind === 'scene') {
      const hide = [...new Set(l.clips.map((c) => rootOf(p, c)))].flatMap((id) => past.get(id) ?? []);
      if (hide.length) l.hide = [...hide, ...(l.hide ?? [])];
    }
  }
}

function itemsOf(p: Project, t: number, layers: Layer[], lens: Lens | null): DrawItem[] {
  const out: DrawItem[] = [];
  const put = (c: Layer3DClip) => {
    const last = out.at(-1);
    // (O vidro também: ele precisa do que está atrás já desenhado.)
    if (apartIn3D(c) || isGlass(c)) out.push({ kind: 'scene', clips: [c], soft: true });
    else if (last?.kind === 'scene' && !last.soft) last.clips.push(c);
    else out.push({ kind: 'scene', clips: [c] });
  };
  // Com foco ou neblina na câmera, as camadas 3D seguidas entram da mais longe para a mais perto: as desfocadas são
  // desenhadas uma a uma, e a ordem entre elas é a distância (não a das faixas).
  let run: { c: Layer3DClip; look: LensLook }[] = [];
  const flush = () => {
    for (const r of run.sort((a, b) => b.look.depth - a.look.depth)) put(throughLens(r.c, r.look));
    run = [];
  };
  // Um grupo 3D meio transparente parte a cena: o que está mais longe do que ele, ele, e o que está mais perto.
  const scene = (list: Layer3DClip[]) => {
    const sets = new Map<string, Layer3DClip[]>();
    for (const c of list) {
      const id = fadeOf(c)?.id;
      if (id) sets.set(id, [...(sets.get(id) ?? []), c]);
    }
    const together = (c: Layer3DClip) => {
      const f = fadeOf(c);
      const s = sets.get(f?.id ?? '');
      return s && (s.length > 1 || f?.wrap) ? s : null;
    };
    // A camada com sombra, desfoque ou mistura é desenhada à parte, sem ver a distância das outras: ela também parte a
    // cena (o número com sombra na tela do celular some quando o celular vira de costas).
    if (!list.some(together) && (lens || list.length < 2 || !list.some(apartIn3D))) {
      for (const c of list) {
        if (lens) run.push({ c, look: lensLook(p, c, t, lens) });
        else put(c);
      }
      return flush();
    }
    // A ordem é a da cena inteira (quem está na frente do plano da outra vem depois; no mesmo plano, a ordem das
    // camadas): ordenar pela distância do meio escondia a camada do mesmo plano que ficava mais longe da câmera.
    const cam = cameraAt(p, t);
    const quads = list.map((c) => {
      const q = spaceQuad(p, c, t);
      if (q) return q;
      const o = apply(planeMatrix(p, c, t), [0, 0, 0]);
      return [o, o, o, o] as [Vec3, Vec3, Vec3, Vec3];
    });
    // Entre as que tanto faz (não se cobrem), as do mesmo grupo ficam seguidas e as soltas vêm antes de abrir um grupo:
    // menos pedaços para juntar.
    const setOf = (i: number) => (together(list[i]) ? fadeOf(list[i])!.id : apartIn3D(list[i]) || isGlass(list[i]) ? `${ALONE}${i}` : null);
    const rank = paintOrder(quads, cam, p.settings.width, p.settings.height, (i, last) => (last !== null && setOf(i) && setOf(i) === setOf(last) ? 2 : setOf(i) ? 0 : 1));
    const sorted = list.map((c, i) => ({ c, r: rank[i] })).sort((a, b) => a.r - b.r);
    // Cada pedaço seguido (as soltas, ou as de um grupo) volta à ordem das camadas: dentro dele, a cena decide quem
    // fica na frente, e no mesmo plano vale a ordem das camadas.
    for (let i = 0; i < sorted.length; ) {
      const id = setOf(list.indexOf(sorted[i].c));
      const run: Layer3DClip[] = [];
      while (i < sorted.length && setOf(list.indexOf(sorted[i].c)) === id) run.push(sorted[i++].c);
      const inside = list.filter((x) => run.includes(x));
      if (id && !id.startsWith(ALONE)) out.push(groupItem(fadeOf(inside[0])!, itemsOf(p, t, inside.map((clip) => ({ kind: 'clip', clip: liftOuter(clip) })), lens)));
      else for (const c of inside) put(lens ? throughLens(c, lensLook(p, c, t, lens)) : c);
    }
  };
  let in3D: Layer3DClip[] = [];
  // Uma camada plana no meio parte o grupo 3D em duas cenas: a segunda continua sabendo o que há na primeira.
  const past = new Map<string, Layer3DClip[]>();
  const close = () => {
    if (!in3D.length) return;
    const from = out.length;
    scene(in3D);
    if (past.size) hideBehind(p, out.slice(from), past);
    for (const c of in3D) {
      const id = c.parentId && hides(c, t) ? rootOf(p, c) : null;
      if (id) past.set(id, [...(past.get(id) ?? []), c]);
    }
    in3D = [];
  };
  for (const l of fadeGroups(p, t, layers, lens)) {
    if (l.kind === 'clip' && is3D(l.clip)) {
      in3D.push(l.clip);
    } else {
      close();
      out.push(l);
    }
  }
  close();
  return out;
}

/** Tamanho em que a cor é feita: o que o vídeo ocupa no canvas, sem passar do tamanho do próprio vídeo. */
export function colorSize(r: { w: number; h: number }, f: { width: number; height: number }, k: number): { w: number; h: number } {
  const w = Math.max(1, Math.min(Math.ceil(r.w * k), f.width, 4096));
  const h = Math.max(1, Math.min(Math.ceil(r.h * k), f.height, 4096));
  return { w, h };
}

/**
 * O clipe aparece no instante `t`? O começo é guardado em milésimos e pode ficar um pouco depois do quadro em que foi
 * posto (a 60 fps, 0,017 s contra 0,01667 s), e o fim soma dois arredondamentos: ele aparece já naquele quadro. As duas pontas têm a mesma folga, em todos
 * os tipos de clipe (`coversFrame`): os que vêm em seguida não se sobrepõem nem deixam um quadro sem nenhum.
 */
export function isActiveAt(c: Clip, t: number): boolean {
  return coversFrame(c, t);
}

/** Tempo no arquivo original para o tempo `t` da linha do tempo. */
export function sourceTime(c: VideoClip, t: number): number {
  // Quadro parado: sempre o mesmo quadro. Com velocidade, o arquivo anda `speed` segundos por segundo.
  return shownSource(c, t);
}

/** Cada vídeo que precisa de quadro no instante `t` (os dois de uma transição também) e o ponto do arquivo dele. */
export const videosToShow = (p: Project, t: number) => videosAt(p, t, isActiveAt);

/**
 * Clipes que aparecem no instante `t`, do fundo para a frente. Numa transição, os dois vídeos dela (o de antes e o de
 * depois do corte), um seguido do outro.
 */
export function visibleClipsAt(p: Project, t: number): VisualClip[] {
  const out: VisualClip[] = [];
  const mattes = matteSources(p);
  for (const l of layersAt(p, t, isActiveAt)) {
    if (l.kind === 'clip') {
      if (!mattes.has(l.clip.id)) out.push(l.clip);
    } else if (l.kind === 'transition') out.push(l.span.a, l.span.b);
  }
  return out;
}

/**
 * Tamanho em que a imagem entra no quadro (sem a escala animável), pelo encaixe dela: Preencher cobre o quadro todo
 * (o que sobra fica fora), Ajustar fica inteira dentro dele (ampliando se for pequena) e Original fica no tamanho do
 * arquivo, só encolhendo se for maior que o quadro (o padrão de sempre).
 */
export function imageFit(p: Project, f: { width: number; height: number }, fit: ImageFit = 'original'): { w: number; h: number } {
  const { width: W, height: H } = p.settings;
  const k = fit === 'fill' ? Math.max(W / f.width, H / f.height) : fit === 'fit' ? Math.min(W / f.width, H / f.height) : Math.min(1, W / f.width, H / f.height);
  return { w: f.width * k, h: f.height * k };
}

/** Tamanho do vídeo encaixado no quadro (sem a escala animável). */
export function videoFit(p: Project, f: { width: number; height: number }): { w: number; h: number } {
  const fit = Math.min(p.settings.width / f.width, p.settings.height / f.height);
  return { w: f.width * fit, h: f.height * fit };
}

/** Retângulo (pixels do projeto) de uma imagem ou forma plana: centro no meio do quadro mais x e y, vezes o tamanho. */
function boxRect(p: Project, c: ImageClip | ShapeClip, w: number, h: number, t: number, drag?: RenderOptions['dragOffset']) {
  const sc = evalClipProp(c, 'scale', t);
  let cx = p.settings.width / 2 + evalClipProp(c, 'x', t);
  let cy = p.settings.height / 2 + evalClipProp(c, 'y', t);
  if (drag && drag.clipId === c.id) (cx += drag.dx), (cy += drag.dy);
  const [ex, ey] = stretchOf(c, t) ?? [1, 1];
  const [bw, bh] = [w * sc * ex, h * sc * ey];
  if (c.kind === 'shape' && c.anchor) {
    // O ponto preso: a posição é o meio da borda, e o meio da forma gira e se afasta em volta dela.
    const [ax, ay] = [ANCHOR_SIDE[c.anchor][0] * bw, ANCHOR_SIDE[c.anchor][1] * bh];
    const a = flatTurn(c, t) * DEG;
    cx += ax * Math.cos(a) - ay * Math.sin(a);
    cy += ax * Math.sin(a) + ay * Math.cos(a);
  }
  return { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh, ex, ey, opacity: evalClipProp(c, 'opacity', t) };
}

const DEG = Math.PI / 180;

/** Gira o contexto em volta do ponto (cx, cy), em graus no sentido horário (o giro da camada plana na tela). */
/** Espelha em volta de (cx, cy) o que for desenhado depois (camada com Espelhar; depois do giro: ela vira no lugar). */
export function flipAbout(ctx: Ctx2D, cx: number, cy: number, c: { flipX?: boolean; flipY?: boolean }): void {
  if (!c.flipX && !c.flipY) return;
  ctx.translate(cx, cy);
  ctx.scale(c.flipX ? -1 : 1, c.flipY ? -1 : 1);
  ctx.translate(-cx, -cy);
}

export function turnAbout(ctx: Ctx2D, cx: number, cy: number, deg: number): void {
  if (!deg) return;
  ctx.translate(cx, cy);
  ctx.rotate(deg * DEG);
  ctx.translate(-cx, -cy);
}

/** O ponto (x, y) visto de dentro de uma camada girada `deg` graus em volta de (cx, cy): desfaz o giro. */
export function unturn(x: number, y: number, cx: number, cy: number, deg: number): { x: number; y: number } {
  if (!deg) return { x, y };
  const a = -deg * DEG;
  const dx = x - cx;
  const dy = y - cy;
  return { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
}

export function imageRect(p: Project, c: ImageClip, f: { width: number; height: number }, t: number, drag?: RenderOptions['dragOffset']) {
  const fit = imageFit(p, f, c.fit);
  return boxRect(p, c, fit.w, fit.h, t, drag);
}

export function shapeRect(p: Project, c: ShapeClip, t: number, drag?: RenderOptions['dragOffset']) {
  return boxRect(p, c, c.shape.width, c.shape.height, t, drag);
}

/** O contorno da forma, num retângulo (x, y, w, h). `k`: quanto o canvas ainda amplia (para a curva do traçado sair lisa). */
export function shapePath(ctx: Ctx2D, c: ShapeClip, x: number, y: number, w: number, h: number, k = 1): void {
  ctx.beginPath();
  shapeOutline(ctx, c, x, y, w, h, k);
}
/** O que identifica o contorno, para guardar a sombra da beirada. */
const rimKey = ({ shape: s }: ShapeClip): string => (s.type === 'path' ? `${s.width}|${s.d}` : `${s.type}|${s.width}|${s.radius}`);
/** O mesmo contorno, somado ao caminho que já está no canvas. */
function shapeOutline(ctx: Ctx2D, c: ShapeClip, x: number, y: number, w: number, h: number, k: number): void {
  if (c.shape.type === 'ellipse') {
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    return;
  }
  const sc = w / Math.max(1e-6, c.shape.width);
  if (c.shape.type === 'path') return addPolys(ctx, shapePolys(c.shape, sc * k), x + w / 2, y + h / 2, sc);
  const r = Math.max(0, Math.min(c.shape.radius * sc, w / 2, h / 2));
  if (r <= 0) ctx.rect(x, y, w, h);
  else addRoundRect(ctx, x, y, w, h, r);
}

function addPolys(ctx: Ctx2D, polys: readonly Poly[], x: number, y: number, sc: number): void {
  for (const l of polys) {
    l.pts.forEach(([a, b], i) => (i ? ctx.lineTo(x + a * sc, y + b * sc) : ctx.moveTo(x + a * sc, y + b * sc)));
    if (l.closed) ctx.closePath();
  }
}

/** Folga (px da forma) que o desfoque, o contorno e as pontas passam da borda: a imagem pronta da forma precisa caber isso. */
export function shapeBleed(c: ShapeClip): number {
  return (c.shape.blur ?? 0) * 2.5 + lineReach(c.shape);
}

/** O contorno: inteiro ou só um pedaço (a linha que se desenha), tracejado ou não, com as pontas. */
function strokeShape(ctx: Ctx2D, c: ShapeClip, x: number, y: number, w: number, h: number, sc: number, k: number, local: number): void {
  const sh = c.shape;
  const color = sh.stroke!;
  const line = sh.type === 'path' || sh.from || sh.to !== undefined || sh.tip || sh.tail ? drawnLine(sh, sc * k) : null;
  ctx.save();
  if (line) {
    ctx.beginPath();
    addPolys(ctx, line.polys, x + w / 2, y + h / 2, sc);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }
  if (sh.dash) {
    ctx.setLineDash([sh.dash * sc, (sh.gap ?? sh.dash) * sc]);
    ctx.lineDashOffset = -(sh.dashMove ?? 0) * local * sc;
    // Traço curto com ponta redonda vira bolinha; no comprido, a ponta redonda comeria o vão.
    ctx.lineCap = sh.dash <= (sh.strokeWidth ?? 0) * 0.5 ? 'round' : 'butt';
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = (sh.strokeWidth ?? 0) * sc;
  ctx.stroke();
  if (line) {
    ctx.fillStyle = color;
    const s = tipSize(sh) * sc;
    for (const [kind, at, back] of [
      [sh.tail, line.start, Math.PI],
      [sh.tip, line.end, 0],
    ] as const) {
      if (!kind || !at) continue;
      ctx.save();
      ctx.translate(x + w / 2 + at.at[0] * sc, y + h / 2 + at.at[1] * sc);
      ctx.rotate(at.angle + back);
      ctx.fill(new Path2D(tipD(kind, s)));
      ctx.restore();
    }
  }
  ctx.restore();
}

/** Desfoque (px) na imagem guardada de uma forma desfocada. */
const SOFT_BLUR = 5;
/** A forma só com cor e desfoque, pela imagem guardada. `false`: ela tem mais coisa, ou é grande demais para o desfoque que tem. */
function paintSoft(ctx: Ctx2D, c: ShapeClip, x: number, y: number, w: number, h: number, sc: number): boolean {
  const { blur = 0, ...sh } = c.shape;
  if (sh.hollow || sh.lights || sh.pattern || sh.rim || sh.keyboard || sh.stroke || sh.spin || sh.points) return false;
  const q = SOFT_BLUR / blur;
  const pad = blur * 3;
  const [fw, fh] = [w / sc, h / sc];
  if (Math.max(fw, fh) * q > 1500) return false;
  const got = softImage(`blur|${blur}|${Math.round(fh * 10)}|${JSON.stringify(sh)}`, () => {
    const made = softCanvas(fw, fh, pad, q);
    const g = made.cv.getContext('2d')!;
    g.filter = `blur(${SOFT_BLUR}px)`;
    g.scale(q, q);
    paintShape(g, { ...c, shape: sh }, pad, pad, fw, fh, q);
    return made;
  });
  ctx.drawImage(got.cv, x - pad * sc, y - pad * sc, (got.cv.width / q) * sc, (got.cv.height / q) * sc);
  return true;
}

/**
 * Pinta a forma em (x, y, w, h): cor sólida ou degradê, luzes, quadriculado, contorno e desfoque. `k` é a escala do
 * canvas que as transformações não alcançam (o desfoque do filtro é em pixels do canvas); `local` é o tempo do clipe
 * (o degradê girando, as luzes e o quadriculado andando).
 */
export function paintShape(ctx: Ctx2D, c: ShapeClip, x: number, y: number, w: number, h: number, k = 1, local = 0, react?: Reaction | null): void {
  const sh = c.shape;
  const sc = w / Math.max(1e-6, sh.width);
  const blur = (sh.blur ?? 0) * sc * k;
  if (blur >= 1.5 && paintSoft(ctx, c, x, y, w, h, sc)) return;
  if (blur > 0.01) ctx.filter = `blur(${Math.round(blur * 100) / 100}px)`;
  shapePath(ctx, c, x, y, w, h, k);
  const rule = sh.evenodd ? 'evenodd' : 'nonzero';
  if (!sh.hollow) {
    if (sh.color2) {
      const cx = x + w / 2;
      const cy = y + h / 2;
      let g: CanvasGradient;
      if (sh.radial) {
        // O centro sai do meio da forma e o alcance é em px da forma (sem ele: até a borda do lado maior).
        const gx = cx + (sh.radialX ?? 0) * sc;
        const gy = cy + (sh.radialY ?? 0) * (h / Math.max(1e-6, sh.height));
        g = ctx.createRadialGradient(gx, gy, 0, gx, gy, sh.radialReach ? sh.radialReach * sc : Math.max(w, h) / 2);
      } else {
        const a = (((sh.angle ?? 90) + (sh.spin ?? 0) * local) * Math.PI) / 180;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        const half = Math.abs((w / 2) * dx) + Math.abs((h / 2) * dy);
        g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
      }
      g.addColorStop(0, sh.color);
      if (sh.color3) g.addColorStop(Math.min(1, Math.max(0, (sh.color3At ?? 50) / 100)), sh.color3);
      g.addColorStop(1, sh.color2);
      ctx.fillStyle = g;
    } else ctx.fillStyle = sh.color;
    ctx.fill(rule);
    if (sh.lights || sh.pattern) {
      // Fundo: as luzes e o quadriculado por cima da cor, só dentro da forma.
      ctx.save();
      ctx.clip(rule);
      if (sh.lights) paintLights(ctx, sh, x, y, w, h, local);
      if (sh.pattern) paintPattern(ctx, sh.pattern, x, y, w, h, sc, local, react);
      ctx.restore();
      shapePath(ctx, c, x, y, w, h, k);
    }
  }
  if (sh.rim && !sh.points) {
    paintRim(ctx, sh.rim, x, y, w, h, sc, rule, rimKey(c), (g, dx, dy) => shapeOutline(g, c, x + dx, y + dy, w, h, k));
    shapePath(ctx, c, x, y, w, h, k);
  }
  if (sh.keyboard) {
    ctx.save();
    ctx.clip(rule);
    paintKeyboard(ctx, sh, x, y, w, h);
    ctx.restore();
    shapePath(ctx, c, x, y, w, h, k);
  }
  if (sh.stroke && (sh.strokeWidth ?? 0) > 0) strokeShape(ctx, c, x, y, w, h, sc, k, local);
  if (blur > 0.01) ctx.filter = 'none';
}

function drawShape(ctx: Ctx2D, p: Project, c: ShapeClip, t: number, opts: RenderOptions): void {
  // A Onda em círculo não tem forma: o desenho dela é o anel.
  if (isWave(c)) return drawWaveRing(ctx, p, c, t, opts, opts.scale ?? 1);
  if (isGlass(c)) {
    if (drawGlass(ctx, p, c, t, opts)) return;
    // Sem placa de vídeo: uma folha meio transparente com a borda clara, no lugar do vidro.
    const [r, g, b] = cssRgba(c.shape.color).map((v) => Math.round(v * 255));
    const flat = withoutGlass(c);
    c = { ...flat, shape: { ...flat.shape, hollow: false, color: `rgba(${r},${g},${b},${0.12 + c.shape.glass.tint / 130})`, stroke: 'rgba(255,255,255,0.7)', strokeWidth: 2 } };
  }
  const r = shapeRect(p, c, t, opts.dragOffset);
  if (r.opacity <= 0 || r.w <= 0 || r.h <= 0) return;
  ctx.save();
  turnAbout(ctx, r.x + r.w / 2, r.y + r.h / 2, flatTurn(c, t));
  flipAbout(ctx, r.x + r.w / 2, r.y + r.h / 2, c);
  ctx.globalAlpha = Math.min(1, r.opacity);
  const k = opts.scale ?? 1;
  // Os pontos que reagem a uma onda: o círculo dela visto de dentro desta forma (sem o giro e o esticado dela).
  const re = reactionAt(p, c, t, opts);
  const [mx, my] = [r.x + r.w / 2, r.y + r.h / 2];
  const seen = re ? { ...re, ...unturn(re.x, re.y, mx, my, flatTurn(c, t)) } : null;
  if (r.ex === 1 && r.ey === 1) paintShape(ctx, c, r.x, r.y, r.w, r.h, k, t - c.start, seen);
  else {
    // Esticada: o traço e os cantos esticam junto.
    const [w, h] = [r.w / r.ex, r.h / r.ey];
    ctx.translate(mx, my);
    ctx.scale(r.ex, r.ey);
    const inside = seen ? { ...seen, x: (seen.x - mx) / r.ex, y: (seen.y - my) / r.ey, r: seen.r / ((r.ex + r.ey) / 2) } : null;
    paintShape(ctx, c, -w / 2, -h / 2, w, h, k * Math.max(1, r.ex, r.ey), t - c.start, inside);
  }
  ctx.restore();
}

function drawImageClip(ctx: Ctx2D, p: Project, c: ImageClip, t: number, opts: RenderOptions): void {
  const f = opts.getImage?.(c);
  if (!f || !f.width || !f.height) return;
  const r = imageRect(p, c, f, t, opts.dragOffset);
  if (r.opacity <= 0) return;
  ctx.save();
  turnAbout(ctx, r.x + r.w / 2, r.y + r.h / 2, flatTurn(c, t));
  flipAbout(ctx, r.x + r.w / 2, r.y + r.h / 2, c);
  ctx.globalAlpha = Math.min(1, r.opacity);
  ctx.drawImage(f.image, r.x, r.y, r.w, r.h);
  ctx.restore();
}

// ---------- vidro (src/core/glass.ts) ----------

/**
 * Desenha o vidro na placa de vídeo (src/renderer/glassPass.ts). `back` pinta num canvas o pedaço do quadro que está
 * atrás dele. Devolve a imagem com o vidro no canto de cima, ou null (sem placa).
 */
export type GlassPass = (fr: GlassFrame, back: (g: OffscreenCanvasRenderingContext2D) => void) => CanvasImageSource | null;
let glassPass: GlassPass | null = null;
export function setGlassPass(fn: GlassPass | null): void {
  glassPass = fn;
}

/** A forma sem o vidro, cheia: o formato dela (como molde de outra camada). */
const withoutGlass = (c: ShapeClip): ShapeClip => {
  const { glass: _g, ...shape } = c.shape;
  return { ...c, shape };
};

/** Desenha `draw` com o canvas `cv` valendo como o que já está no quadro, por cima do que há embaixo (dentro de um grupo). */
function inside(opts: RenderOptions, cv: OffscreenCanvas, draw: () => void): void {
  const under = opts.frame?.under;
  under?.push({ cv, x: 0, y: 0 });
  try {
    draw();
  } finally {
    under?.pop();
  }
}

/** O lado maior da imagem com a distância até a borda de um desenho. */
const FIELD_SIDE = 320;
const glassFields = new Map<string, GlassField | null>();
/** A distância até a borda de uma forma desenhada (coração, estrela, SVG). null: sem miolo para virar vidro. */
function glassField(c: ShapeClip): GlassField | undefined {
  const sh = c.shape;
  const px = Math.max(sh.width, sh.height) / FIELD_SIDE;
  // A imagem depende só do desenho e da proporção: crescer inteiro não refaz a conta.
  const key = JSON.stringify([sh.d, sh.evenodd, Math.round((sh.width / sh.height) * 200)]);
  let f = glassFields.get(key);
  if (f === undefined) {
    const pad = 12;
    const [w, h] = [Math.ceil(sh.width / px) + pad * 2, Math.ceil(sh.height / px) + pad * 2];
    // Medida no dobro do tamanho: a luz na borda sai lisa.
    const [bw, bh] = [w * 2, h * 2];
    const g = new OffscreenCanvas(bw, bh).getContext('2d', { willReadFrequently: true });
    if (g) {
      const [sw, sh2] = [(sh.width / px) * 2, (sh.height / px) * 2];
      shapePath(g, c, (bw - sw) / 2, (bh - sh2) / 2, sw, sh2);
      g.fill(sh.evenodd ? 'evenodd' : 'nonzero');
      const rgba = g.getImageData(0, 0, bw, bh).data;
      const alpha = new Uint8Array(bw * bh);
      let any = false;
      for (let i = 0; i < alpha.length; i++) any = (alpha[i] = rgba[i * 4 + 3]) > 127 || any;
      f = any ? packField(key, halveField(signedDistance(alpha, bw, bh), bw, bh), w, h, 1) : null;
    } else f = null;
    if (glassFields.size > 40) glassFields.clear();
    glassFields.set(key, f);
  }
  return f ? { ...f, range: f.range * px, spanW: f.spanW * px, spanH: f.spanH * px } : undefined;
}

/** Uma cor do CSS em quatro números de 0 a 1. */
const cssColors = new Map<string, [number, number, number, number]>();
function cssRgba(color: string): [number, number, number, number] {
  let v = cssColors.get(color);
  if (!v) {
    const g = measureCtx();
    let s = color.trim();
    if (g) {
      g.fillStyle = '#ffffff';
      g.fillStyle = s;
      s = String(g.fillStyle);
    }
    const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
    const n = hex ? [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) : (s.match(/[\d.]+/g) ?? []).map(Number);
    const a = hex ? (hex[2] ? parseInt(hex[2], 16) / 255 : 1) : (n[3] ?? 1);
    v = n.length >= 3 ? [n[0] / 255, n[1] / 255, n[2] / 255, a] : [1, 1, 1, 1];
    if (cssColors.size > 500) cssColors.clear();
    cssColors.set(color, v);
  }
  return v;
}

/**
 * O vidro da camada no instante `t`, num canvas de `cw`×`ch` com `k` pixels por px do projeto: plana, no lugar dela; no
 * 3D (`space`), como a câmera a vê, já com a máscara dela. null: não aparece.
 */
export function glassAt(p: Project, c: ShapeClip, t: number, opts: Pick<RenderOptions, 'dragOffset' | 'shownTime'>, k: number, cw: number, ch: number, space = false): GlassFrame | null {
  const sh = c.shape;
  const field = sh.type === 'path' ? glassField(c) : undefined;
  if (sh.type === 'path' && !field) return null;
  let m: Mat3;
  let opacity: number;
  if (space) {
    const { width: W, height: H } = p.settings;
    const { camera: cam, nodes } = sceneAt(p, t, [c], undefined, opts.dragOffset, opts.shownTime);
    // Da forma (y para baixo) para o espaço da câmera, e dela para a tela: x' = W/2 + f·x/−z.
    const v = multiply(invert(cam.world), nodes[0].world);
    const row = (x: number, y: number, z: number, one: number): [number, number, number] => [k * ((W / 2) * -z + cam.focal * x), k * ((H / 2) * -z - cam.focal * y), one];
    m = [...row(v[0], v[1], v[2], -v[2]), ...row(-v[4], -v[5], -v[6], v[6]), ...row(v[12], v[13], v[14], -v[14])];
    opacity = nodes[0].opacity;
  } else {
    const r = shapeRect(p, c, t, opts.dragOffset);
    const a = flatTurn(c, t) * DEG;
    const [sx, sy] = [(r.w / sh.width) * k * (c.flipX ? -1 : 1), (r.h / sh.height) * k * (c.flipY ? -1 : 1)];
    m = [Math.cos(a) * sx, Math.sin(a) * sx, 0, -Math.sin(a) * sy, Math.cos(a) * sy, 0, (r.x + r.w / 2) * k, (r.y + r.h / 2) * k, 1];
    opacity = r.opacity;
  }
  const fr = glassFrame(sh.glass!, { type: sh.type, width: sh.width, height: sh.height, radius: sh.radius, color: cssRgba(sh.color), field }, { m, opacity, cw, ch });
  const set = fr && space ? masksAt(c, t) : null;
  const mask = set && maskImage(set, sh.width, sh.height, softMaskScale(set, sh.width, sh.height, k));
  return mask ? { ...fr!, mask: { image: mask.image, key: `${c.id}|${mask.key}`, cut: !!set!.cut } } : fr;
}

/** O vidro em `ctx` (na escala do projeto). false: sem placa, ou fora da montagem de um quadro (sai a forma comum). */
function drawGlass(ctx: Ctx2D, p: Project, c: ShapeClip, t: number, opts: RenderOptions, space = false): boolean {
  const under = opts.frame?.under;
  if (!glassPass || !under || !hasOffscreen()) return false;
  const k = opts.scale ?? 1;
  const cw = Math.max(1, Math.round(p.settings.width * k));
  const ch = Math.max(1, Math.round(p.settings.height * k));
  const fr = glassAt(p, c, t, opts, k, cw, ch, space);
  if (!fr) return true;
  const { from: f, box: b } = fr;
  const img = glassPass(fr, (g) => {
    for (const u of under) g.drawImage(u.cv, f.x + u.x, f.y + u.y, f.w, f.h, 0, 0, f.w, f.h);
  });
  if (!img) return false;
  ctx.drawImage(img, 0, 0, b.w, b.h, b.x / k, b.y / k, b.w / k, b.h / k);
  return true;
}

/** Uma camada de vidro no espaço 3D: com rastro, sombra, mistura ou recorte por outra camada, num canvas à parte. */
function drawGlassScene(ctx: Ctx2D, p: Project, c: ShapeClip & Layer3DClip, t: number, opts: RenderOptions, k: number): void {
  const shots = motionSamples(p, [c], t, k, opts);
  const matte = matteAt(p, c, t) ? matteImage(p, c, t, opts, k) : null;
  if (!shots && !matte && !apartIn3D(c)) return void drawGlass(ctx, p, c, t, opts, true);
  drawApart(ctx, p, c, t, k, blendOp(c) ?? 'source-over', shots, (lc, s) => {
    drawGlass(lc, s?.p ?? p, (s?.clips[0] as ShapeClip | undefined) ?? c, s?.t ?? t, opts, true);
    if (!matte) return;
    lc.save();
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.globalCompositeOperation = matte.invert ? 'destination-out' : 'destination-in';
    if (matte.invert && matte.strength !== undefined) lc.globalAlpha = Math.max(0, Math.min(1, matte.strength));
    lc.drawImage(matte.image, 0, 0, matte.image.width, matte.image.height);
    lc.restore();
  });
}

/** O modo de mistura da camada para o canvas (null: normal). */
export function blendOp(c: Clip): GlobalCompositeOperation | null {
  const b = 'blend' in c ? c.blend : undefined;
  return b ? (BLEND_MODES.find((m) => m.id === b)?.op ?? null) : null;
}

/**
 * A camada inteira (com máscara, efeito, sombra e contorno, desenhada por `draw`) num canvas à parte, que entra no quadro
 * de uma vez: com o modo de mistura (cada pedaço misturado sozinho, o contorno e a letra se misturariam entre si), o
 * desfoque e a luz da cena.
 */
function drawApart(ctx: Ctx2D, p: Project, c: VisualClip, t: number, k: number, op: GlobalCompositeOperation, shots: Shot[] | null, draw: (lc: Ctx2D, shot?: Shot) => void, alpha = 1, box?: Box | null): void {
  const { width: W, height: H } = p.settings;
  const cw = Math.max(1, Math.round(W * k));
  const ch = Math.max(1, Math.round(H * k));
  // Uma camada à parte pode precisar de outra (o molde dela, com desfoque): cada nível tem os canvas dele.
  const level = apartLevel++;
  try {
    let layer = clean(cw, ch, `blend${level}`);
    if (shots) averageShots(layer.g, shots, cw, ch, k, level, draw);
    else {
      layer.g.setTransform(k, 0, 0, k, 0, 0);
      draw(layer.g);
      layer.g.setTransform(1, 0, 0, 1, 0, 0);
    }
    const fog = (c as Fogged).fog;
    if (fog) {
      layer.g.globalCompositeOperation = 'source-atop';
      layer.g.globalAlpha = fog.amount;
      layer.g.fillStyle = fog.color;
      layer.g.fillRect(0, 0, cw, ch);
      layer.g.globalCompositeOperation = 'source-over';
      layer.g.globalAlpha = 1;
    }
    const blur = 'blur' in c ? (c.blur ?? 0) * k : 0;
    if (blur > 0.05) {
      const soft = clean(cw, ch, `soft${level}`);
      soft.g.filter = `blur(${blur.toFixed(3)}px)`;
      soft.g.drawImage(layer.cv, 0, 0);
      soft.g.filter = 'none';
      layer = soft;
    }
    const light = 'sceneLight' in c ? c.sceneLight : undefined;
    if (light) span('luz da cena', () => lightLayer(ctx, layer.cv, layer.g, light, k));
    const shadows = shadowsOf(c);
    if (shadows.length) {
      // A sombra cresce com a camada, mas cai sempre para o mesmo lado da tela (a luz não gira com ela).
      const s = k * Math.max(0, evalClipProp(c, 'scale', t));
      const from = layer.cv;
      // Com rastro, a camada passa da caixa dela: a sombra é procurada no quadro todo.
      const at = box !== undefined ? box : shots ? null : quadBox(p, c, t, k);
      drawShadows(ctx, p, shadows, s, alpha, op, k, at, (24 + ('blur' in c ? (c.blur ?? 0) * 3 : 0)) * k, (g, lw, lh) => {
        g.imageSmoothingQuality = 'high';
        g.drawImage(from, 0, 0, lw, lh);
      });
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.filter = 'none';
    ctx.globalCompositeOperation = op;
    ctx.drawImage(layer.cv, 0, 0, W, H);
    ctx.restore();
  } finally {
    apartLevel--;
  }
}
let apartLevel = 0;

type Box = { x: number; y: number; w: number; h: number };

/** A caixa reta em volta dos cantos da camada, em px do canvas. null: sem tamanho conhecido. */
function quadBox(p: Project, c: Clip, t: number, k: number): Box | null {
  const q = layerQuad(p, c, t);
  if (!q) return null;
  const { width: W, height: H } = p.settings;
  const [xs, ys] = [q.map((v) => v[0]), q.map((v) => v[1])];
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  return { x: (x0 + W / 2) * k, y: (y0 + H / 2) * k, w: (Math.max(...xs) - x0) * k, h: (Math.max(...ys) - y0) * k };
}
/** A caixa em volta de várias (null: nenhuma, ou alguma sem tamanho conhecido). */
function unionBox(list: (Box | null)[]): Box | null {
  if (!list.length || list.some((b) => !b)) return null;
  const all = list as Box[];
  const [x0, y0] = [Math.min(...all.map((b) => b.x)), Math.min(...all.map((b) => b.y))];
  return { x: x0, y: y0, w: Math.max(...all.map((b) => b.x + b.w)) - x0, h: Math.max(...all.map((b) => b.y + b.h)) - y0 };
}

/**
 * As sombras de uma camada (da de baixo para a de cima), postas no quadro antes dela. Cada uma é o formato da camada
 * pintado na cor da sombra, aumentado pelo Tamanho, desfocado e posto no lugar. O desfoque é feito numa cópia pequena
 * do quadro (quanto mais macia a sombra, menor a cópia: a conta fica leve e a imagem é a mesma) e só a região da camada
 * vai para o quadro. `paint` desenha a camada num canvas do tamanho pedido (o quadro inteiro, encolhido).
 * `s`: px do canvas por px da sombra (o Tamanho da camada vezes a escala do desenho). `box`: onde a camada está (px do
 * canvas; null: procura no quadro todo, e o Tamanho da sombra não vale). `ink`: quanto a tinta pode passar da caixa.
 */
function drawShadows(ctx: Ctx2D, p: Project, list: readonly LayerShadow[], s: number, alpha: number, op: GlobalCompositeOperation, k: number, box: Box | null, ink: number, paint: (g: OffscreenCanvasRenderingContext2D, lw: number, lh: number) => void, memo?: string): void {
  const { width: W, height: H } = p.settings;
  const cw = Math.max(1, Math.round(W * k));
  const ch = Math.max(1, Math.round(H * k));
  span('sombra', () => {
    for (let i = list.length - 1; i >= 0; i--) {
      const sh = list[i];
      // No canvas, a maciez é o dobro do desvio do desfoque.
      const sigma = (sh.blur * s) / 2;
      const q = sigma >= 4 ? Math.max(1 / 16, 2 ** -Math.floor(Math.log2(sigma / 2))) : 1;
      const lw = Math.max(1, Math.ceil(cw * q));
      const lh = Math.max(1, Math.ceil(ch * q));
      const [qx, qy] = [lw / cw, lh / ch];
      const lb = box && { x: box.x * qx, y: box.y * qy, w: box.w * qx, h: box.h * qy };
      const grow = sh.spread * s * q;
      let [fx, fy] = [1, 1];
      if (grow && lb && lb.w > 0 && lb.h > 0) {
        fx = (lb.w + 2 * grow) / lb.w;
        fy = (lb.h + 2 * grow) / lb.h;
        // Uma sombra menor que nada: não aparece.
        if (fx <= 0 || fy <= 0) continue;
      }
      const soft = sigma * q;
      const pad = Math.ceil(soft * 3 + Math.max(0, grow) + ink * q + 2);
      // A distância traz para dentro do quadro o desfoque que passou da beirada: ele precisa de lugar no canvas, senão
      // a sombra de uma camada encostada na beirada aparece cortada numa linha reta. (De 8 em 8, para o canvas servir
      // de novo no quadro seguinte.)
      const room = (off: number): number => Math.ceil(Math.min(pad, Math.max(0, off)) / 8) * 8;
      const [ox, oy] = [sh.x * s * qx, sh.y * s * qy];
      const [ml, mt, mr, mb] = [room(ox), room(oy), room(-ox), room(-oy)];
      // A sombra de uma camada que não mudou desde o quadro anterior é a mesma imagem: guardada na 2ª vez seguida, ela
      // entra direto no quadro nas seguintes (a placa não pinta nem desfoca de novo).
      const slot = memo === undefined ? null : `${memo.slice(0, memo.indexOf('|'))}#${i}`;
      const key = slot && `${memo}|${JSON.stringify(sh)}|${s}|${k}|${cw}x${ch}|${lb ? [lb.x, lb.y, lb.w, lb.h].join(',') : ''}|${ink}`;
      const kept = slot ? shadowMemo.get(slot) : undefined;
      let image: OffscreenCanvas;
      if (kept && kept.key === key && kept.cv) {
        image = kept.cv;
        shadowKeeping.hits++;
      } else {
        const a = clean(lw, lh, 'shadow-a');
        paint(a.g, lw, lh);
        a.g.setTransform(1, 0, 0, 1, 0, 0);
        a.g.globalAlpha = 1;
        a.g.filter = 'none';
        a.g.globalCompositeOperation = 'source-in';
        a.g.fillStyle = sh.color;
        a.g.fillRect(0, 0, lw, lh);
        a.g.globalCompositeOperation = 'source-over';
        const b = clean(lw + ml + mr, lh + mt + mb, 'shadow-b');
        b.g.filter = soft > 0.05 ? `blur(${soft.toFixed(3)}px)` : 'none';
        if (lb) b.g.setTransform(fx, 0, 0, fy, ml + (lb.x + lb.w / 2) * (1 - fx), mt + (lb.y + lb.h / 2) * (1 - fy));
        else b.g.setTransform(1, 0, 0, 1, ml, mt);
        b.g.drawImage(a.cv, 0, 0);
        b.g.filter = 'none';
        b.g.setTransform(1, 0, 0, 1, 0, 0);
        image = b.cv;
        if (slot && key) {
          if (kept && kept.key === key) {
            const cv = new OffscreenCanvas(b.cv.width, b.cv.height);
            cv.getContext('2d')!.drawImage(b.cv, 0, 0);
            kept.cv = cv;
          } else {
            if (shadowMemo.size > 24 && !kept) shadowMemo.clear();
            shadowMemo.set(slot, { key, cv: null });
          }
        }
      }
      // Só a região da sombra vai para o quadro.
      const x0 = lb ? Math.max(-ml, Math.floor(lb.x - pad)) : -ml;
      const y0 = lb ? Math.max(-mt, Math.floor(lb.y - pad)) : -mt;
      const x1 = lb ? Math.min(lw + mr, Math.ceil(lb.x + lb.w + pad)) : lw + mr;
      const y1 = lb ? Math.min(lh + mb, Math.ceil(lb.y + lb.h + pad)) : lh + mb;
      if (x1 <= x0 || y1 <= y0) continue;
      ctx.save();
      ctx.globalAlpha = alpha * (sh.power / 100);
      ctx.filter = 'none';
      ctx.globalCompositeOperation = op;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(image, x0 + ml, y0 + mt, x1 - x0, y1 - y0, x0 / qx / k + (sh.x * s) / k, y0 / qy / k + (sh.y * s) / k, (x1 - x0) / qx / k, (y1 - y0) / qy / k);
      ctx.restore();
    }
  });
}

/** A sombra já desfocada de cada camada parada (`drawShadows`): a chave diz de que desenho ela é. */
const shadowMemo = new Map<string, { key: string; cv: OffscreenCanvas | null }>();
forgetOnCanvasLoss(() => shadowMemo.clear());
/** Para o teste de ponta a ponta comparar a imagem com e sem a sombra guardada. */
export const shadowKeeping = { enabled: true, hits: 0 };

/**
 * O que identifica o desenho de uma forma para a sombra dela: a forma inteira com os valores do instante, quando nada
 * nela depende de outra camada (sem pontos que reagem, sem luzes, sem máscara). undefined: não dá para saber se a sombra
 * é a mesma do quadro anterior.
 */
function shadowMemoKey(c: VisualClip, t: number, opts: RenderOptions): string | undefined {
  if (!shadowKeeping.enabled || c.kind !== 'shape' || opts.dragOffset || opts.keyView) return undefined;
  if (c.shape.pattern || c.shape.lights || (c as { mask?: unknown }).mask) return undefined;
  // O que anima entra pelo valor do instante; uma forma animada por pontos fica de fora.
  const now: (string | number)[] = [];
  for (const [name, ap] of Object.entries(c.props)) {
    if (!ap?.keyframes.length) continue;
    if (ap.keyframes.some((kf) => typeof kf.v !== 'number' || 'pts' in kf)) return undefined;
    now.push(name, evalClipProp(c, name, t));
  }
  const still = now.length ? { ...c, props: Object.fromEntries(Object.entries(c.props).filter(([, ap]) => !ap?.keyframes.length)) } : c;
  return `${c.id}|${JSON.stringify(still)}|${now.join(',')}`;
}

/**
 * A camada só precisa do canvas à parte por causa da sombra, e a sombra é macia: dá para desenhar a sombra direto, a
 * partir da camada pintada pequena, e a camada no quadro como qualquer outra (sem o canvas do tamanho do quadro).
 */
function lightShadow(c: VisualClip, k: number, t: number): boolean {
  if (c.kind !== 'shape' && c.kind !== 'image' && c.kind !== 'title') return false;
  const x = c as Layer3DClip & { mask?: unknown; matte?: unknown; blur?: number; sceneLight?: unknown; videoFx?: unknown; colorKey?: unknown };
  // O vidro olha o quadro antes de a sombra dele entrar.
  if (isGlass(c)) return false;
  if (x.mask || x.matte || x.blur || x.sceneLight || x.videoFx || x.colorKey || (c as Fogged).fog) return false;
  if (c.kind === 'title' && (c.style.neon || c.textFx)) return false;
  const list = shadowsOf(c);
  const s = k * Math.max(0, evalClipProp(c, 'scale', t));
  return list.length > 0 && list.every((sh) => (sh.blur * s) / 2 >= 4);
}

/** Um canvas de trabalho do tamanho do quadro, limpo. */
function clean(cw: number, ch: number, tag: string): { cv: OffscreenCanvas; g: OffscreenCanvasRenderingContext2D } {
  const cv = scratch(cw, ch, tag);
  const g = cv.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.filter = 'none';
  g.clearRect(0, 0, cw, ch);
  return { cv, g };
}

/** A cor "#rrggbb" com a força (0 a 1). */
const withAlpha = (hex: string, power: number): string => `${hex}${Math.round(Math.min(1, Math.max(0, power)) * 255).toString(16).padStart(2, '0')}`;

// ---------- desfoque de movimento ----------

/** A camada (ou as da cena 3D) num instante de dentro do quadro. */
interface Shot {
  p: Project;
  clips: VisualClip[];
  t: number;
}
/** Os projetos dos instantes de dentro do quadro, guardados enquanto o quadro é o mesmo: todas as camadas dele usam. */
const shotCache = new WeakMap<Project, Map<number, Project>>();

/** Os quatro cantos de uma camada na tela (px do projeto, a partir do meio do quadro). null: sem tamanho conhecido. */
export function layerQuad(p: Project, c: Clip, t: number): P2[] | null {
  const { width: W, height: H } = p.settings;
  // Um grupo: a caixa em volta das camadas dele.
  if (isGroup(c)) {
    const pts = groupMembers(p, c.id).flatMap((m) => (isGroup(m) || !isActiveAt(m, t) ? [] : (layerQuad(p, m, t) ?? [])));
    if (!pts.length) return null;
    const [xs, ys] = [pts.map((q) => q[0]), pts.map((q) => q[1])];
    const [l, r, a, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return [[l, a], [r, a], [r, b], [l, b]];
  }
  let size: { w: number; h: number } | null = null;
  if (c.kind === 'video' || c.kind === 'image') {
    const m = p.media.find((x) => x.id === c.mediaId);
    if (m && m.width > 0 && m.height > 0) size = c.kind === 'video' ? videoFit(p, m) : imageFit(p, m, c.fit);
  } else if (c.kind === 'shape') size = { w: c.shape.width, h: c.shape.height };
  else if (c.kind === 'title' || c.kind === 'caption') {
    const g = measureCtx();
    if (g) {
      const L = layoutText(g, p, c, t);
      if (!in3D(c)) {
        const [hw, hh] = textHalf(c, L);
        return spin(L.cx - W / 2, L.cy - H / 2, hw, hh, flatTurn(c, t));
      }
      const [w, h] = shownSize(L);
      size = { w, h };
    } else size = { w: Math.max(...c.text.split('\n').map((x) => x.length)) * c.style.fontSize * 0.55, h: c.text.split('\n').length * c.style.fontSize * 1.2 };
  }
  if (!size) return null;
  if (in3D(c)) {
    const q = projectedQuad(cameraAt(p, t), W, H, planeMatrix(p, c as Layer3DClip, t), size.w, size.h);
    return q && q.map((o): P2 => [o.x - W / 2, o.y - H / 2]);
  }
  if (c.kind === 'image' || c.kind === 'shape') {
    const r = boxRect(p, c, size.w, size.h, t);
    return spin(r.x + r.w / 2 - W / 2, r.y + r.h / 2 - H / 2, r.w / 2, r.h / 2, flatTurn(c, t));
  }
  const sc = evalClipProp(c, 'scale', t);
  return spin(evalClipProp(c, 'x', t), evalClipProp(c, 'y', t), (size.w * sc) / 2, (size.h * sc) / 2, flatTurn(c, t));
}
/** Meia largura e meia altura do texto na tela, com a folga da caixa dele. */
/** O tamanho do texto (Tamanho 100%): só o das linhas ou, com a caixa própria (style.box), o dela inteira. */
export const shownSize = (L: TextLayout): [number, number] => (L.box ? [L.box.w, L.box.all] : [L.width, L.height]);
const textHalf = (c: TitleClip | CaptionClip, L: TextLayout): [number, number] => [(L.width / 2 + c.style.fontSize * 0.45) * L.scale * (L.stretch?.[0] ?? 1), (L.height / 2 + c.style.fontSize * 0.2) * L.scale * (L.stretch?.[1] ?? 1)];
function spin(cx: number, cy: number, hw: number, hh: number, deg: number): P2[] {
  const [c, n] = [Math.cos(deg * DEG), Math.sin(deg * DEG)];
  return ([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] as P2[]).map(([x, y]) => [cx + x * c - y * n, cy + x * n + y * c]);
}
let measuring: OffscreenCanvasRenderingContext2D | null | undefined;
const measureCtx = () => (measuring ??= typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(8, 8).getContext('2d'));
setLinkQuad(layerQuad);
setTextSize((p, c, t) => {
  if (c.kind !== 'title') return [0, 0];
  const g = measureCtx();
  if (g) return shownSize(layoutText(g, p, c, t));
  // Sem quem meça (os testes sem tela): uma letra média, com a quebra de linha da caixa.
  const each = c.style.fontSize * 0.55;
  const box = c.style.box;
  const [px, py] = box ? boxPad(c.style) : [0, 0];
  const room = box?.maxWidth ? Math.max(each, box.maxWidth - px * 2) : Infinity;
  const rows = c.text.split('\n').flatMap((row) => row.split(' ').reduce<string[]>((a, w) => (a.length && (a[a.length - 1].length + 1 + w.length) * each <= room ? [...a.slice(0, -1), `${a[a.length - 1]} ${w}`] : [...a, w]), []));
  const [w, h] = [Math.max(...rows.map((x) => x.length)) * each, rows.length * c.style.fontSize * (c.style.lineHeight ?? 1.2)];
  return box ? [Math.max(box.minWidth ?? 0, w + px * 2), Math.max(box.minHeight ?? 0, h + py * 2 + (box.head ?? 0))] : [w, h];
});
setTextInk((_p, c) => {
  const rows = shownText(c, c.start).split('\n');
  const g = measureCtx();
  // Sem quem meça (os testes sem tela): uma letra média.
  if (!g) return { w: Math.max(...rows.map((r) => r.length * (c.style.fontSize * 0.55 + (c.style.letterSpacing ?? 0)))), cap: c.style.fontSize * 0.72, lines: rows.length };
  setTextFont(g, c.style);
  g.textAlign = 'left';
  let first = 0;
  const w = rows.map((r) => {
    // Da tinta da primeira letra à da última; com palavras de pesos diferentes, a soma das larguras.
    const m = c.words?.some((x) => x.weight) ? null : g.measureText(r);
    const wide = m ? m.actualBoundingBoxLeft + m.actualBoundingBoxRight : measureWords(g, c.style, c.words, r, first);
    first += textWords(r).length;
    return wide;
  });
  return { w: Math.max(...w), cap: g.measureText('H').actualBoundingBoxAscent, lines: rows.length };
});

/**
 * Os instantes em que desenhar as camadas `clips` para o rastro sair liso (null: nenhuma tem desfoque de movimento, ou
 * nada anda o bastante neste quadro). O quadro do vídeo continua o de agora: só o lugar das camadas muda.
 */
export function motionSamples(p: Project, clips: readonly Clip[], t: number, k = 1, opts?: TrailOptions): Shot[] | null {
  const span = trailSpan(p, clips, t, k, opts);
  if (!span) return null;
  const { at, from, to, n } = span;
  const out = Array.from({ length: n }, (_, i) => at(from + ((to - from) * (i + 0.5)) / n)).filter((s): s is Shot => !!s);
  return out.length > 1 ? out : null;
}

/** Quantas vezes o rastro faz desenhar as camadas `clips` neste quadro (1: sem rastro). Para a previsão de tempo. */
export const trailShots = (p: Project, clips: readonly Clip[], t: number, k = 1, opts?: TrailOptions): number => trailSpan(p, clips, t, k, opts)?.n ?? 1;

type TrailOptions = Pick<RenderOptions, 'shownTime' | 'dragOffset' | 'trail'>;

/** O intervalo do quadro em que as camadas andam e em quantos instantes dividir (null: sem rastro neste quadro). */
function trailSpan(p: Project, clips: readonly Clip[], t: number, k: number, opts?: TrailOptions): { at: (time: number) => Shot | null; from: number; to: number; n: number } | null {
  if (opts?.trail === false) return null;
  const power = Math.max(0, ...clips.map((c) => ('motionBlur' in c && c.motionBlur) || 0));
  if (!power) return null;
  const root = rootProject(p);
  const open = power / 100 / p.settings.fps;
  let cache = shotCache.get(p);
  if (!cache) shotCache.set(p, (cache = new Map()));
  const at = (time: number): Shot | null => {
    let q = cache!.get(time);
    if (!q) cache!.set(time, (q = settle(root, time, opts?.shownTime, opts?.dragOffset)));
    const list = clips.map((c) => {
      const x = q!.clips.find((v) => v.id === c.id);
      return x && liftLike(c, x);
    });
    return list.every((c) => c && time >= c.start && time <= c.start + c.duration) ? { p: q, clips: list as VisualClip[], t: time } : null;
  };
  // Na entrada e na saída, só a parte do quadro em que a camada existe.
  const from = Math.max(t - open / 2, ...clips.map((c) => c.start));
  const to = Math.min(t + open / 2, ...clips.map((c) => c.start + c.duration));
  const [a, b] = [at(from), at(to)];
  if (!(to > from) || !a || !b) return null;
  let far = 0;
  clips.forEach((c, i) => {
    // A onda faz o rastro dela sozinha (waveRadii): o que anda nela é o raio, não a caixa.
    if (!('motionBlur' in c && c.motionBlur) || isWave(c)) return;
    // O fundo que reage a uma onda: ele fica parado, quem anda são os pontos.
    if (c.kind === 'shape') far = Math.max(far, reactionTravel(a, b, a.clips[i] as ShapeClip, b.clips[i] as ShapeClip));
    const [qa, qb] = [layerQuad(a.p, a.clips[i], from), layerQuad(b.p, b.clips[i], to)];
    if (qa && qb) qa.forEach((v, j) => (far = Math.max(far, Math.hypot(v[0] - qb[j][0], v[1] - qb[j][1]))));
    // A frase que nasce de outra: o título fica parado, quem anda são as letras.
    const g = c.kind === 'title' && c.morph ? measureCtx() : null;
    if (g) far = Math.max(far, morphTravel(g, b.p, b.clips[i] as TitleClip, from, to, layoutText));
  });
  const n = blurSamples(far * k);
  return n < 2 ? null : { at, from, to, n };
}

/**
 * A média dos instantes em `g`: cada um entra com 1/n do peso (com a transparência certa nas bordas do rastro). A conta
 * é feita num canvas de números com vírgula quando o navegador tem: em 8 bits, cada soma arredonda, e numa borda macia
 * (letra desfocada, sombra) os arredondamentos de vários instantes viravam um contorno fino em volta dela.
 */
function averageShots(g: OffscreenCanvasRenderingContext2D, shots: Shot[], cw: number, ch: number, k: number, level: number, draw: (lc: Ctx2D, shot: Shot) => void): void {
  const sum = deepCanvas(cw, ch, `trail${level}`) ?? g;
  shots.forEach((shot, i) => {
    const one = clean(cw, ch, `shot${level}`);
    one.g.setTransform(k, 0, 0, k, 0, 0);
    draw(one.g, shot);
    const a = 1 / (i + 1);
    sum.globalAlpha = a;
    if (i) {
      sum.globalCompositeOperation = 'destination-out';
      sum.fillStyle = '#000';
      sum.fillRect(0, 0, cw, ch);
      sum.globalCompositeOperation = 'lighter';
    }
    sum.drawImage(one.cv, 0, 0);
  });
  sum.globalAlpha = 1;
  sum.globalCompositeOperation = 'source-over';
  if (sum !== g) g.drawImage(sum.canvas, 0, 0);
}

let deepOk: boolean | undefined;
const deepPool = new Map<string, OffscreenCanvasRenderingContext2D>();
forgetOnCanvasLoss(() => deepPool.clear());
/** Um canvas limpo que guarda cada cor com vírgula (float16), para somar muitas imagens sem arredondar. null: o navegador não tem. */
function deepCanvas(w: number, h: number, tag: string): OffscreenCanvasRenderingContext2D | null {
  if (deepOk === false) return null;
  const key = `${tag}${w}x${h}`;
  let g = deepPool.get(key);
  if (!g) {
    const made = new OffscreenCanvas(w, h).getContext('2d', { colorType: 'float16' } as CanvasRenderingContext2DSettings) as OffscreenCanvasRenderingContext2D | null;
    deepOk = (made as unknown as { getContextAttributes?: () => { colorType?: string } } | null)?.getContextAttributes?.().colorType === 'float16';
    if (!made || !deepOk) return null;
    if (deepPool.size > 3) deepPool.clear();
    deepPool.set(key, (g = made));
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.filter = 'none';
  g.clearRect(0, 0, w, h);
  return g;
}

/** Onde a camada tem algum pixel (px do canvas), com folga: lido numa cópia 8 vezes menor. null: vazia. */
function inkBox(cv: OffscreenCanvas): { x: number; y: number; w: number; h: number } | null {
  const w = Math.ceil(cv.width / 8);
  const h = Math.ceil(cv.height / 8);
  const s = scratch(w, h, 'ink');
  const g = s.getContext('2d', { willReadFrequently: true })!;
  g.clearRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  g.drawImage(cv, 0, 0, cv.width / 8, cv.height / 8);
  const d = g.getImageData(0, 0, w, h).data;
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let j = 0, i = 3; j < h; j++)
    for (let q = 0; q < w; q++, i += 4)
      if (d[i]) {
        if (q < x0) x0 = q;
        if (q > x1) x1 = q;
        if (j < y0) y0 = j;
        y1 = j;
      }
  if (x1 < 0) return null;
  const x = Math.max(0, (x0 - 2) * 8);
  const y = Math.max(0, (y0 - 2) * 8);
  return { x, y, w: Math.min(cv.width, (x1 + 3) * 8) - x, h: Math.min(cv.height, (y1 + 3) * 8) - y };
}

/** A luz da cena na camada `cv` (do tamanho do quadro), com o que já está desenhado em `ctx`. */
function lightLayer(ctx: Ctx2D, cv: OffscreenCanvas, g: OffscreenCanvasRenderingContext2D, light: SceneLight, k: number): void {
  const b = inkBox(cv);
  if (!b) return;
  // O quadro no canvas pode ter faixas pretas em volta.
  const m = ctx.getTransform();
  const sigma = light.radius * k;
  const pad = Math.ceil(sigma * 3) + 1;
  const back = scratch(cv.width, cv.height, 'light');
  const bg = back.getContext('2d')!;
  bg.setTransform(1, 0, 0, 1, 0, 0);
  bg.clearRect(0, 0, back.width, back.height);
  bg.filter = sigma > 0.05 ? `blur(${sigma.toFixed(3)}px)` : 'none';
  const x = Math.max(0, b.x - pad);
  const y = Math.max(0, b.y - pad);
  const w = Math.min(cv.width, b.x + b.w + pad) - x;
  const h = Math.min(cv.height, b.y + b.h + pad) - y;
  bg.drawImage(ctx.canvas, x + m.e, y + m.f, w, h, x, y, w, h);
  bg.filter = 'none';
  const img = g.getImageData(b.x, b.y, b.w, b.h);
  // Na beirada do quadro o desfoque mistura com o vazio de fora: a leitura já devolve a cor sem a transparência.
  applySceneLight(img.data, bg.getImageData(b.x, b.y, b.w, b.h).data, light);
  g.putImageData(img, b.x, b.y);
}

/** Uma camada plana (vídeo, título, legenda, imagem ou forma) no contexto já na escala do projeto. */
export function drawFlat(ctx: Ctx2D, p: Project, c: VisualClip, t: number, opts: RenderOptions, k: number): void {
  const op = blendOp(c);
  const shots = hasOffscreen() ? motionSamples(p, [c], t, k, opts) : null;
  if (!op && !shots && hasOffscreen() && lightShadow(c, k, t)) {
    const s = k * Math.max(0, evalClipProp(c, 'scale', t));
    drawShadows(ctx, p, shadowsOf(c), s, 1, 'source-over', k, quadBox(p, c, t, k), 24 * k, (g, lw) => {
      const low = lw / Math.max(1, Math.round(p.settings.width * k));
      g.setTransform(k * low, 0, 0, k * low, 0, 0);
      drawLayer(g, p, c, t, { ...opts, probe: undefined }, k * low, true);
    }, shadowMemoKey(c, t, opts));
    drawFlatPlain(ctx, p, c, t, opts, k);
    return;
  }
  if ((op || shots || softClip(c)) && hasOffscreen()) {
    // O molde é o do quadro: só a camada anda dentro dele.
    const o = shots && matteAt(p, c, t) ? { ...opts, matte: matteImage(p, c, t, opts, k) ?? undefined } : opts;
    return drawApart(ctx, p, c, t, k, op ?? 'source-over', shots, (lc, s) => drawFlatPlain(lc, s?.p ?? p, s?.clips[0] ?? c, s?.t ?? t, o, k));
  }
  if ((c.kind === 'title' || c.kind === 'caption') && c.style.neon && !opts.neonPass && hasOffscreen()) {
    // Neon: primeiro a luz (somada ao que já está no quadro), depois o tubo por cima.
    const matte = matteAt(p, c, t) ? matteImage(p, c, t, opts, k) : null;
    for (const neonPass of ['light', 'tube'] as const) {
      ctx.save();
      if (neonPass === 'light') ctx.globalCompositeOperation = 'screen';
      drawFlatPlain(ctx, p, c, t, { ...opts, neonPass, ...(matte ? { matte: neonMatte(matte, neonPass) } : {}) }, k);
      ctx.restore();
    }
    return;
  }
  drawFlatPlain(ctx, p, c, t, opts, k);
}

function drawFlatPlain(ctx: Ctx2D, p: Project, c: VisualClip, t: number, opts: RenderOptions, k: number): void {
  if (drawWithClipFx(ctx, p, c, t, opts, k, (lc) => drawLayer(lc, p, c, t, opts, k, true))) return;
  drawLayer(ctx, p, c, t, opts, k, true);
}

// ---------- efeito dentro do clipe (videoFx) ----------

/**
 * O efeito de dentro do clipe no instante `t` (vídeo, imagem ou forma): o tratamento da imagem e os letreiros da
 * câmera. O tempo do efeito conta do começo do trecho dele. null: o clipe não tem efeito, ou ele não vale agora.
 */
export function clipFxAt(p: Project, c: Clip, t: number): EffectLook | null {
  const fx = canHaveVideoFx(c) ? c.videoFx : undefined;
  if (!fx) return null;
  const local = t - c.start;
  if (!fxActiveAt(fx, c.duration, local)) return null;
  const [a, b] = fxSpan(fx, c.duration);
  return effectLook(fx, fx.amount / 100, Math.max(0, local - a), p.settings.fps || 30, b - a);
}

/**
 * Onde o clipe aparece no canvas (pixels do canvas, sem o deslocamento das faixas pretas, já com o giro), cortado no
 * quadro `cw`×`ch`: o efeito de dentro do clipe trabalha só nessa caixa. null: o clipe não aparece (sem quadro ou fora).
 */
export function clipFxBox(
  p: Project,
  c: VisualClip,
  t: number,
  opts: Pick<RenderOptions, 'getVideoFrame' | 'getImage' | 'dragOffset'>,
  k: number,
  cw: number,
  ch: number,
): { x: number; y: number; w: number; h: number } | null {
  let r: { x: number; y: number; w: number; h: number } | null = null;
  if (c.kind === 'video') {
    const f = opts.getVideoFrame(c);
    r = f && f.width && f.height ? videoRect(p, c, f, t, opts.dragOffset) : null;
  } else if (c.kind === 'image') {
    const f = opts.getImage?.(c);
    r = f && f.width && f.height ? imageRect(p, c, f, t, opts.dragOffset) : null;
  } else if (c.kind === 'shape') r = shapeRect(p, c, t, opts.dragOffset);
  return r && turnedBox(r, flatTurn(c, t), k, cw, ch);
}

/**
 * A caixa (pixels do canvas `cw`×`ch`, inteiros) em volta do retângulo `r` (px do projeto) girado `deg` graus no centro
 * dele, com `pad` pixels de folga. null: fica toda fora do canvas.
 */
export function turnedBox(r: { x: number; y: number; w: number; h: number }, deg: number, k: number, cw: number, ch: number, pad = 0): { x: number; y: number; w: number; h: number } | null {
  let x0 = r.x;
  let y0 = r.y;
  let x1 = r.x + r.w;
  let y1 = r.y + r.h;
  if (deg) {
    const a = (deg * Math.PI) / 180;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const hw = (Math.abs(Math.cos(a)) * r.w + Math.abs(Math.sin(a)) * r.h) / 2;
    const hh = (Math.abs(Math.sin(a)) * r.w + Math.abs(Math.cos(a)) * r.h) / 2;
    x0 = cx - hw;
    x1 = cx + hw;
    y0 = cy - hh;
    y1 = cy + hh;
  }
  const bx0 = Math.max(0, Math.floor(x0 * k) - pad);
  const by0 = Math.max(0, Math.floor(y0 * k) - pad);
  const bx1 = Math.min(cw, Math.ceil(x1 * k) + pad);
  const by1 = Math.min(ch, Math.ceil(y1 * k) + pad);
  if (bx1 - bx0 < 1 || by1 - by0 < 1) return null;
  return { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };
}

/**
 * Desenha o clipe com o efeito de dentro dele, se vale agora: o clipe (com máscara, giro e opacidade) vai para um
 * canvas à parte do tamanho do quadro, a caixa dele passa pelo gancho `effect` (o mesmo shader dos blocos) e volta
 * recortada pelo desenho do próprio clipe: o efeito não vaza para o que está embaixo. false: sem efeito agora (quem
 * chamou desenha como sempre).
 */
function drawWithClipFx(ctx: Ctx2D, p: Project, c: VisualClip, t: number, opts: RenderOptions, k: number, draw: (lc: Ctx2D) => void): boolean {
  // Ver máscara (ou o conta-gotas) deste clipe: a camada sem a faixa, em qualquer instante.
  const view = opts.keyView?.id === c.id ? opts.keyView : null;
  const viewShine = view ? clipShineOf(c) : null;
  if (view && !viewShine) return false;
  if (view && view.mode === 'plain') {
    draw(ctx);
    return true;
  }
  const e = viewShine ? null : clipFxAt(p, c, t);
  if ((!e && !viewShine) || !hasOffscreen()) return false;
  const { width: W, height: H } = p.settings;
  const cw = Math.max(1, Math.round(W * k));
  const ch = Math.max(1, Math.round(H * k));
  const box = clipFxBox(p, c, t, opts, k, cw, ch);
  if (!box) return false;
  const layer = scratch(cw, ch, 'clipfx');
  const lc = layer.getContext('2d')!;
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalCompositeOperation = 'source-over';
  lc.globalAlpha = 1;
  lc.filter = 'none';
  lc.clearRect(0, 0, cw, ch);
  lc.setTransform(k, 0, 0, k, 0, 0);
  draw(lc);
  lc.setTransform(1, 0, 0, 1, 0, 0);
  // Brilho de metal: a faixa passa nos pixels do próprio clipe (fica só onde ele desenhou).
  if (viewShine && view) drawKeyView(lc, viewShine, view, box.x, box.y, box.w, box.h, k, cw, ch);
  else if (e?.shine) drawShine(lc, e.shine, box.x, box.y, box.w, box.h, k, cw * ch);
  const img = e?.frame && opts.effect ? opts.effect(e.frame, layer, box.x, box.y, box.w, box.h) : null;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  if (img) {
    // O efeito sai sem transparência: fica só onde o clipe desenhou (a forma dele, com máscara, giro e opacidade).
    // Do tamanho do quadro (a caixa muda a cada quadro quando o clipe anda; o canvas fica o mesmo).
    const cut = scratch(cw, ch, 'clipfx-cut');
    const cc = cut.getContext('2d')!;
    cc.setTransform(1, 0, 0, 1, 0, 0);
    cc.globalAlpha = 1;
    cc.globalCompositeOperation = 'copy';
    cc.drawImage(img, box.x, box.y, box.w, box.h);
    cc.globalCompositeOperation = 'destination-in';
    cc.drawImage(layer, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
    cc.globalCompositeOperation = 'source-over';
    ctx.drawImage(cut, box.x, box.y, box.w, box.h, box.x / k, box.y / k, box.w / k, box.h / k);
  } else ctx.drawImage(layer, 0, 0, W, H);
  if (e?.osd) {
    // Os letreiros da câmera ficam dentro da caixa do clipe.
    const bw = box.w / k;
    const bh = box.h / k;
    ctx.beginPath();
    ctx.rect(box.x / k, box.y / k, bw, bh);
    ctx.clip();
    ctx.translate(box.x / k, box.y / k);
    drawCameraOsd(ctx, bw, bh, e.osd, e.osd.mode);
  }
  ctx.restore();
  return true;
}

/** Uma camada plana com as máscaras dela e, com `withMatte`, o recorte por outra camada. */
function drawLayer(ctx: Ctx2D, p: Project, c: VisualClip, t: number, opts: RenderOptions, k: number, withMatte: boolean): void {
  if (c.kind !== 'caption' && drawMasked(ctx, p, c, t, opts, k, (lc) => drawFlatBare(lc, p, c, t, opts, k), withMatte)) return;
  drawFlatBare(ctx, p, c, t, opts, k);
}

function drawFlatBare(ctx: Ctx2D, p: Project, c: VisualClip, t: number, opts: RenderOptions, k: number): void {
  if (c.kind === 'video') drawVideoBare(ctx, p, c, t, opts, k);
  else if (c.kind === 'image') drawImageClip(ctx, p, c, t, opts);
  else if (c.kind === 'shape') drawShape(ctx, p, c, t, opts);
  else drawText(ctx, c, layoutText(ctx, p, c, t, opts.dragOffset), k, opts.neonPass, opts.frame?.behind);
}

// ---------- máscara (src/core/mask.ts) ----------

/**
 * O plano de uma camada no instante: onde ele fica (pixels do projeto, já com a escala e o arraste) e o tamanho dele
 * sem a escala (`pw`×`ph`), que é o espaço da máscara. null: ainda sem quadro ou imagem.
 */
export function planeRect(
  ctx: Ctx2D,
  p: Project,
  c: VideoClip | TitleClip | ImageClip | ShapeClip,
  t: number,
  opts: Pick<RenderOptions, 'getVideoFrame' | 'getImage' | 'dragOffset'>,
): { x: number; y: number; w: number; h: number; pw: number; ph: number } | null {
  if (c.kind === 'video' || c.kind === 'image') {
    const f = c.kind === 'video' ? opts.getVideoFrame(c) : opts.getImage?.(c);
    if (!f || !f.width || !f.height) return null;
    const fit = c.kind === 'video' ? videoFit(p, f) : imageFit(p, f, c.fit);
    const r = c.kind === 'video' ? videoRect(p, c, f, t, opts.dragOffset) : imageRect(p, c, f, t, opts.dragOffset);
    return { x: r.x, y: r.y, w: r.w, h: r.h, pw: fit.w, ph: fit.h };
  }
  if (c.kind === 'shape') {
    const r = shapeRect(p, c, t, opts.dragOffset);
    return { x: r.x, y: r.y, w: r.w, h: r.h, pw: c.shape.width, ph: c.shape.height };
  }
  const L = layoutText(ctx, p, c, t, opts.dragOffset);
  const pw = L.width + c.style.fontSize * 0.9;
  const ph = L.height + c.style.fontSize * 0.4;
  const [hw, hh] = textHalf(c, L);
  return { x: L.cx - hw, y: L.cy - hh, w: hw * 2, h: hh * 2, pw, ph };
}

/**
 * O lugar no contorno (ponto + fração, o `at` do pincel da borda) da máscara por pontos `index` de um vídeo ou imagem
 * mais perto do ponto (`x`, `y`) DO QUADRO (% do quadro do projeto, 0,0 = canto de cima à esquerda) no instante `t`
 * (s da linha do tempo), e a distância dele até a borda (px do vídeo final). Sem quadro de vídeo: o tamanho vem do
 * arquivo (a mídia do projeto).
 */
export function edgePlaceAt(p: Project, c: Clip, index: number, t: number, x: number, y: number): { at: number; dist: number } | { error: string } {
  if (c.kind !== 'video' && c.kind !== 'image') return { error: 'x/y valem na máscara de um vídeo ou imagem (num título ou forma, use at).' };
  if (in3D(c)) return { error: 'Numa camada 3D, use at (o lugar no contorno).' };
  const m = p.media.find((it) => it.id === (c as VideoClip | ImageClip).mediaId);
  if (!m || !(m.width > 0) || !(m.height > 0)) return { error: 'O tamanho do arquivo deste clipe não é conhecido: use at.' };
  const fit = c.kind === 'video' ? videoFit(p, m) : imageFit(p, m, (c as ImageClip).fit);
  const r = c.kind === 'video' ? videoRect(p, c as VideoClip, m, t) : imageRect(p, c as ImageClip, m, t);
  const g = maskAt(c, t, index);
  if (!g || g.shape !== 'path') return { error: `A máscara ${index + 1} não é por pontos.` };
  const q = unturn((x / 100) * p.settings.width, (y / 100) * p.settings.height, r.x + r.w / 2, r.y + r.h / 2, flatTurn(c, t));
  const k = r.w / Math.max(1e-9, fit.w);
  const near = placeNear(contourPlaces(g, fit.w, fit.h), (q.x - r.x) / Math.max(1e-9, k), (q.y - r.y) / Math.max(1e-9, r.h / Math.max(1e-9, fit.h)));
  if (!near) return { error: `A máscara ${index + 1} tem pontos de menos.` };
  return { at: Math.round(near.at * 1000) / 1000, dist: Math.round(near.dist * k * 100) / 100 };
}

const hasOffscreen = () => typeof OffscreenCanvas !== 'undefined';

/** Canvas de rascunho do tamanho pedido (um por tamanho; quem usa desenha e solta na hora). */
const scratchPool = new Map<string, OffscreenCanvas>();
forgetOnCanvasLoss(() => scratchPool.clear());
function scratch(w: number, h: number, tag = ''): OffscreenCanvas {
  const key = `${tag}${w}x${h}`;
  let cv = scratchPool.get(key);
  if (!cv) {
    if (scratchPool.size > 12) scratchPool.clear();
    cv = new OffscreenCanvas(w, h);
    scratchPool.set(key, cv);
  }
  return cv;
}

/**
 * Canvas guardados por chave até um teto de memória: os usados há mais tempo saem primeiro. O teto é em bytes, não em
 * quantidade: um projeto com dezenas de camadas recortadas (o logo partido em faixas) precisa de todas no mesmo quadro,
 * e um teto pequeno jogava fora, a cada quadro, o que o próximo quadro ia pedir de novo (a prévia tocando travava).
 */
class CanvasCache {
  private map = new Map<string, OffscreenCanvas>();
  private bytes = 0;
  constructor(
    private readonly maxBytes: number,
    private readonly minKeep: number,
  ) {}
  get(key: string): OffscreenCanvas | undefined {
    const cv = this.map.get(key);
    if (cv) {
      this.map.delete(key);
      this.map.set(key, cv);
    }
    return cv;
  }
  set(key: string, cv: OffscreenCanvas): void {
    const old = this.map.get(key);
    if (old) {
      this.bytes -= old.width * old.height * 4;
      this.map.delete(key);
    }
    this.map.set(key, cv);
    this.bytes += cv.width * cv.height * 4;
    while (this.bytes > this.maxBytes && this.map.size > this.minKeep) {
      const [k, c] = this.map.entries().next().value!;
      this.map.delete(k);
      this.bytes -= c.width * c.height * 4;
    }
  }
  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }
  get size(): number {
    return this.map.size;
  }
}

/** Para a amostra da exportação: a forma e a borda da máscara que foi pintada (`pixel`: px do plano por px da imagem). */
function maskSpanName(g: MaskGeom | MaskSet, pixel: number): string {
  const items = 'items' in g ? g.items : [g];
  const shape = items.length > 1 ? `${items.length} juntas` : items[0]?.shape === 'path' ? 'pontos' : (items[0]?.shape ?? 'vazia');
  const feather = Math.max(0, ...items.map((it) => it.feather)) / Math.max(1e-6, pixel);
  return `${shape}, ${feather < 2 ? 'borda dura' : feather < 64 ? 'borda suave' : 'borda larga'}`;
}

/** Imagens de máscara já pintadas (até 128 MB; as usadas há mais tempo saem primeiro). */
const maskImages = new CanvasCache(128 * 2 ** 20, 16);
forgetOnCanvasLoss(() => maskImages.clear());

/**
 * A chave da imagem que `maskImage` devolveria, sem pintar nada: quem já tem o recorte feito com essa chave (textura na
 * placa, imagem recortada) não precisa da imagem. null: sem canvas.
 */
export function maskImageKey(g: MaskGeom | MaskSet, pw: number, ph: number, k: number): string | null {
  if (!hasOffscreen() || !(pw > 0) || !(ph > 0)) return null;
  const { w, h } = maskImageSize(pw, ph, k);
  return maskKey(g, w, h, pw, ph);
}

/**
 * A imagem da máscara de um plano de `pw`×`ph` pixels do projeto desenhado na escala `k`: branca, com a cobertura da
 * forma no alfa (sem o inverter) ou, com várias máscaras, o conjunto já combinado (`MaskSet.cut` diz se ela guarda o
 * que mostra ou o que esconde). A mesma imagem vai para o canvas comum, para a placa de vídeo e para o 3D. null: sem
 * canvas.
 */
export function maskImage(g: MaskGeom | MaskSet, pw: number, ph: number, k: number, region?: MaskRegion): { image: OffscreenCanvas; key: string } | null {
  if (!hasOffscreen() || !(pw > 0) || !(ph > 0)) return null;
  const { w, h } = maskImageSize(pw, ph, k);
  // Com `region`, só esse pedaço da imagem da máscara (os mesmos pixels que a inteira teria ali).
  const key = region ? `${maskKey(g, w, h, pw, ph)}|r${region.join(',')}` : maskKey(g, w, h, pw, ph);
  const hit = maskImages.get(key);
  if (hit) return { image: hit, key };
  const rw = region ? region[1] - region[0] : w;
  const rh = region ? region[3] - region[2] : h;
  const cv = new OffscreenCanvas(rw, rh);
  const mc = cv.getContext('2d')!;
  span(
    `pintar máscara (${maskSpanName(g, pw / w)})`,
    () => {
      const data = mc.createImageData(rw, rh);
      fillMaskAlpha(data.data, w, h, g, pw, ph, region);
      mc.putImageData(data, 0, 0);
    },
    rw * rh,
  );
  maskImages.set(key, cv);
  return { image: cv, key };
}

/** O recorte da camada por outra, quando vale (a outra existe e pode recortar). */
export function matteOf(p: Project, c: Clip): (ClipMatte & { source: VisualClip }) | null {
  const m = (c as { matte?: ClipMatte }).matte;
  if (!m || !isMaskKind(c.kind)) return null;
  const src = findClip(p, m.clipId);
  if (!src || src.id === c.id || !isMaskKind(src.kind)) return null;
  if (isPersonMatte(m) && !canHavePerson(src.kind)) return null;
  // Um grupo como molde: nunca o grupo em que a própria camada está (um desenharia o outro sem fim).
  if (isGroup(src) && (isPersonMatte(m) || groupMembers(p, src.id).some((x) => x.id === originalId(c.id)))) return null;
  return { ...m, source: src as VisualClip };
}

/**
 * O recorte que muda a camada no instante `t`. No "Atrás da pessoa", só quando o vídeo está no quadro, tem o recorte
 * da pessoa e o "Ver através" não está em 100% (senão a camada sai inteira, como sem recorte).
 */
export function matteAt(p: Project, c: Clip, t: number): (ClipMatte & { source: VisualClip }) | null {
  const m = matteOf(p, c);
  if (!m) return m;
  // Num grupo meio transparente, o molde de dentro dele também fica sem a opacidade do grupo.
  if (!isPersonMatte(m)) return { ...m, source: liftLike(c, m.source) };
  if (evalClipProp(c, 'matteSee', t) >= 100) return null;
  if (isActiveAt(m.source, t)) return hasPerson(m.source) ? m : null;
  // O vídeo cortado em pedaços: no pedaço de agora (o mesmo arquivo, com a pessoa marcada), a pessoa dele.
  const media = (m.source as { mediaId?: string }).mediaId;
  const part = media ? p.clips.find((x) => x.kind === m.source.kind && (x as { mediaId?: string }).mediaId === media && isActiveAt(x, t) && hasPerson(x)) : undefined;
  return part ? { ...m, source: part as VisualClip } : null;
}

/**
 * O recorte automático da pessoa num instante do vídeo: uma imagem branca com a pessoa na transparência, do quadro
 * inteiro do arquivo (ou de um pedaço dele, `crop`) no instante `src` do arquivo. A interface liga a fonte uma vez (src/renderer/cutouts.ts), e a prévia, a exportação e as
 * conferências usam a mesma. null: ainda não está pronto.
 */
export type CutoutSource = (p: Project, c: VideoClip, src: number) => VideoFrame | null;
let cutoutSource: CutoutSource = () => null;
export function setCutoutSource(fn: CutoutSource): void {
  cutoutSource = fn;
}

/**
 * Trata a borda do recorte (src/core/matteEdge.ts) na placa de vídeo (src/renderer/matteEdgePass.ts). `video`: o quadro do
 * vídeo no mesmo pedaço, só quando há regra de cor. Devolve um canvas do tamanho pedido, ou null (sem placa).
 */
export type MatteEdgePass = (matte: CanvasImageSource, w: number, h: number, e: MatteEdge, video: CanvasImageSource | null) => CanvasImageSource | null;
let matteEdgePass: MatteEdgePass = () => null;
export function setMatteEdgePass(fn: MatteEdgePass): void {
  matteEdgePass = fn;
}

const tuneColor = (c: TuneColor | undefined) => (c ? { rgb: [1, 3, 5].map((i) => parseInt(c.color.slice(i, i + 2), 16) / 255) as [number, number, number], tol: c.tol / 100 } : undefined);

/** O recorte automático retocado: a borda (px do vídeo final) e as máscaras de pessoa. */
const cutoutCanvases = new Map<string, OffscreenCanvas>();
forgetOnCanvasLoss(() => cutoutCanvases.clear());
function retouchedCutout(p: Project, c: VideoClip, t: number, src: number, auto: VideoFrame, opts: RenderOptions): VideoFrame {
  const hand = maskItems(c.mask).map((it, i) => ({ i, mode: it.person ? it.retouch : undefined })).filter((x) => x.mode);
  const plane = videoFit(p, auto);
  const iw = sourceWidth(auto.image, auto.width);
  const ih = sourceHeight(auto.image, auto.height);
  const crop = auto.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  // Um px do vídeo final, em px desta imagem.
  const px = iw / Math.max(1e-6, plane.w * crop.w * finalPxPerPlanePx(c, t));
  const val = (name: string) => evalClipProp(c, name, t) * px;
  const tune = c.cutoutTune;
  const edge: MatteEdge = {
    offset: val('personEdgeOffset'),
    left: val('personEdgeLeft'),
    top: val('personEdgeTop'),
    right: val('personEdgeRight'),
    firm: (tune?.firm ?? 0) / 100,
    trim: (tune?.trim ?? 0) / 100,
    fill: ((tune?.fill ?? 0) / 2) * px,
    hair: tuneColor(tune?.hair),
    skip: tuneColor(tune?.skip),
  };
  const feather = val('personEdgeFeather');
  const idle = matteEdgeIdle(edge);
  const paint = (c.cutoutPaint ?? []).filter((s) => paintOn(s, src));
  if (!hand.length && !paint.length && feather <= 0 && idle) return auto;
  let cv = cutoutCanvases.get(c.id);
  if (!cv || cv.width !== iw || cv.height !== ih) {
    if (cutoutCanvases.size > 4) cutoutCanvases.clear();
    cv = new OffscreenCanvas(iw, ih);
    cutoutCanvases.set(c.id, cv);
  }
  const g = cv.getContext('2d')!;
  const reset = (x: Ctx2D) => {
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1;
    x.filter = 'none';
    x.globalCompositeOperation = 'source-over';
  };
  reset(g);
  g.clearRect(0, 0, iw, ih);
  g.drawImage(idle ? auto.image : edgedMatte(auto.image, iw, ih, edge, c, crop, opts), 0, 0, iw, ih);
  if (feather > 0) {
    const from = scratch(iw, ih, 'cutout');
    const fc = from.getContext('2d')!;
    reset(fc);
    fc.globalCompositeOperation = 'copy';
    fc.drawImage(cv, 0, 0);
    g.globalCompositeOperation = 'copy';
    g.filter = `blur(${(feather / 2).toFixed(2)}px)`;
    g.drawImage(from, 0, 0);
    reset(g);
  }
  // O pincel: "é pessoa" pinta, "é fundo" apaga, na ordem em que os traços foram feitos.
  for (const s of paint) {
    const { pts, k } = paintAt(s, src);
    // Larguras do vídeo, a partir do meio, para px desta imagem.
    const wide = iw / crop.w;
    const at = ([x, y]: [number, number]): [number, number] => [(x + 0.5) * wide - (crop.x / crop.w) * iw, y * wide + ((0.5 - crop.y) / crop.h) * ih];
    const size = Math.max(0.5, s.size * k * wide);
    const blur = (s.soft / 100) * size * 0.25;
    // Só uma cor: o traço vai para um canvas à parte, fica só onde o vídeo tem a cor e aí entra no recorte.
    const alone = s.pick ? scratch(iw, ih, 'cutoutStroke') : null;
    const d = alone ? alone.getContext('2d')! : g;
    if (alone) {
      reset(d);
      d.clearRect(0, 0, iw, ih);
    }
    const mix = s.mode === 'person' ? 'source-over' : 'destination-out';
    d.globalCompositeOperation = alone ? 'source-over' : mix;
    d.filter = blur > 0.2 ? `blur(${blur.toFixed(2)}px)` : 'none';
    d.strokeStyle = '#fff';
    d.lineCap = d.lineJoin = 'round';
    d.lineWidth = Math.max(0.5, size - blur * 2);
    d.beginPath();
    pts.forEach((q, i) => (i ? d.lineTo(...at(q)) : d.moveTo(...at(q))));
    // Um toque só: um ponto redondo.
    if (pts.length === 1) d.lineTo(at(pts[0])[0] + 0.01, at(pts[0])[1]);
    d.stroke();
    if (!alone) continue;
    reset(d);
    const kept = edgedMatte(alone, iw, ih, { ...PLAIN_EDGE, only: tuneColor(s.pick) }, c, crop, opts);
    g.globalCompositeOperation = mix;
    // O chuvisco do vídeo não vira furinho: a cor escolhida entra com a borda de 1 px do vídeo final.
    g.filter = `blur(${Math.max(0.3, px * 0.7).toFixed(2)}px)`;
    g.drawImage(kept, 0, 0, iw, ih);
  }
  reset(g);
  // Os retoques à mão: somam, tiram ou cercam (fora da cerca, nada é pessoa).
  for (const { i, mode } of hand) {
    const geom = { ...maskAt(c, t, i)! };
    delete geom.mode;
    const m = maskImage({ ...geom, invert: false }, plane.w, plane.h, Math.min(iw / (plane.w * crop.w), 4096 / Math.max(plane.w, plane.h)));
    if (!m) continue;
    g.globalCompositeOperation = mode === 'add' ? 'source-over' : mode === 'subtract' ? 'destination-out' : 'destination-in';
    g.drawImage(m.image, (-crop.x / crop.w) * iw, (-crop.y / crop.h) * ih, iw / crop.w, ih / crop.h);
  }
  reset(g);
  return { image: cv, width: auto.width, height: auto.height, ...(auto.crop ? { crop: auto.crop } : {}) };
}

const PLAIN_EDGE: MatteEdge = { offset: 0, left: 0, top: 0, right: 0, firm: 0, trim: 0, fill: 0 };

/** A borda tratada; as regras de cor olham o quadro do vídeo que está na tela. */
function edgedMatte(matte: CanvasImageSource, w: number, h: number, e: MatteEdge, c: VideoClip, crop: NonNullable<VideoFrame['crop']>, opts: RenderOptions): CanvasImageSource {
  let video: OffscreenCanvas | null = null;
  const f = e.hair || e.skip || e.only ? opts.getVideoFrame(c) : null;
  if (f) {
    video = scratch(w, h, 'cutoutVideo');
    const vc = video.getContext('2d')!;
    const fw = sourceWidth(f.image, f.width);
    const fh = sourceHeight(f.image, f.height);
    vc.globalCompositeOperation = 'copy';
    vc.drawImage(f.image, crop.x * fw, crop.y * fh, crop.w * fw, crop.h * fh, 0, 0, w, h);
  }
  const done = span('molde: borda do recorte na placa', () => matteEdgePass(matte, w, h, e, video), w * h);
  if (done) return done;
  return span(
    'molde: borda do recorte no processador',
    () => {
      const cv = scratch(w, h, 'cutout');
      const cc = cv.getContext('2d')!;
      cc.setTransform(1, 0, 0, 1, 0, 0);
      cc.globalCompositeOperation = 'copy';
      cc.drawImage(matte, 0, 0, w, h);
      const d = cc.getImageData(0, 0, w, h);
      const alpha = new Uint8Array(w * h);
      for (let i = 0; i < alpha.length; i++) alpha[i] = d.data[i * 4 + 3];
      const out = matteEdgeCpu(alpha, w, h, e, video?.getContext('2d')!.getImageData(0, 0, w, h).data);
      for (let i = 0; i < alpha.length; i++) d.data.set([255, 255, 255, out[i]], i * 4);
      cc.putImageData(d, 0, 0);
      return cv;
    },
    w * h,
  );
}

/**
 * O molde na parte da luz do neon: atrás da pessoa, um pouco da luz passa para a frente (como a lente vê uma luz forte
 * atrás de alguém).
 */
export const neonMatte = (m: MatteImage, pass: NeonPass | undefined): MatteImage => (pass === 'light' && m.strength !== undefined ? { ...m, strength: m.strength * 0.88 } : m);

/** Canvas do recorte de cada fonte (várias camadas 3D da mesma cena podem ter o seu ao mesmo tempo). */
const matteCanvases = new Map<string, OffscreenCanvas>();
forgetOnCanvasLoss(() => matteCanvases.clear());

/**
 * Várias camadas recortadas pela mesma fonte no mesmo quadro (textos atrás da mesma pessoa, ou pelo mesmo vídeo preto e
 * branco) usam o mesmo molde: ele só depende da fonte, não de quem é recortado. É montado uma vez por quadro, e as
 * outras camadas reaproveitam. `enabled`: para o teste de ponta a ponta comparar a imagem com e sem; `built` e `reused`
 * contam as vezes.
 */
export const matteSharing = { enabled: true, built: 0, reused: 0 };

/**
 * O recorte pela luz na placa de vídeo (src/renderer/lumaPass.ts). `ready`: há placa de verdade para isso; `run`: um
 * canvas do tamanho pedido com a luz da imagem virada transparência, ou null (a placa falhou).
 */
export interface LumaPass {
  ready: () => boolean;
  run: (image: CanvasImageSource, w: number, h: number) => CanvasImageSource | null;
}
let lumaPass: LumaPass | null = null;
export function setLumaPass(pass: LumaPass | null): void {
  lumaPass = pass;
}
/**
 * Para o teste de ponta a ponta: `gpu` desligado compara com a conta do processador; `emulated` deixa usar a placa
 * simulada pelo processador (sem isso, só a de verdade); `onGpu` e `onCpu` contam as vezes.
 */
export const lumaMatte = { gpu: true, emulated: false, onGpu: 0, onCpu: 0 };

/** O que está em cada canvas de molde: o quadro, o projeto, a fonte, o instante e as opções em que foi montado. */
const matteDrawn = new WeakMap<OffscreenCanvas, { frame: object; p: Project; clip: VisualClip; t: number; k: number; opts: RenderOptions }>();

/** As mesmas opções para montar um molde (fora o molde pronto e a medida da amostra, que não mudam o desenho dele). */
function sameMatteOptions(a: RenderOptions, b: RenderOptions): boolean {
  if (a === b) return true;
  const skip = (key: string) => key === 'matte' || key === 'probe';
  const ka = Object.keys(a).filter((x) => !skip(x)) as (keyof RenderOptions)[];
  const kb = Object.keys(b).filter((x) => !skip(x)) as (keyof RenderOptions)[];
  return ka.length === kb.length && ka.every((x) => a[x] === b[x]);
}

/**
 * A imagem do quadro inteiro (`cw`×`ch` pixels do canvas) com o molde que recorta `c`: a outra camada desenhada como
 * apareceria (posição, escala, giro, máscaras, 3D pela câmera) e, no recorte por luz, a luz dela virada alfa. O
 * inverter fica para quem desenha. null: sem recorte (ou sem canvas).
 */
export function matteImage(p: Project, c: Clip, t: number, opts: RenderOptions, k: number): MatteImage | null {
  const m = matteAt(p, c, t);
  if (!m || !hasOffscreen()) return null;
  // Na amostra da exportação: o molde inteiro, e à parte quando a mesma fonte já foi montada neste quadro para outra camada.
  return span(firstInFrame(`molde|${m.source.id}|${m.mode ?? ''}|${t}|${k}`) ? 'molde' : 'molde repetido (mesma fonte, outra camada)', () => matteImageOf(p, c, t, opts, k, m));
}

function matteImageOf(p: Project, c: Clip, t: number, opts: RenderOptions, k: number, m: NonNullable<ReturnType<typeof matteAt>>): MatteImage | null {
  const person = isPersonMatte(m);
  // No "Atrás da pessoa", o molde é o vídeo só com a pessoa (sem a cor: só o formato importa).
  const clip = m.source;
  const { width: W, height: H } = p.settings;
  const cw = Math.max(1, Math.round(W * k));
  const ch = Math.max(1, Math.round(H * k));
  // O molde é o mesmo para todas as camadas recortadas pela mesma fonte: um canvas por fonte (e não por camada) dentro
  // de um quadro.
  const frame = matteSharing.enabled ? opts.frame : undefined;
  const luma = !person && m.mode === 'luma';
  // Pela luz: na placa quando há; sem ela o canvas fica no processador, onde a conta é feita.
  const pass = luma && lumaMatte.gpu && lumaPass?.ready() ? lumaPass : null;
  const slot = `${frame ? (person ? 'pessoa' : luma ? 'luz' : 'forma') : 'camada'}|${frame ? clip.id : c.id}|${pass ? 'placa' : ''}`;
  let cv = matteCanvases.get(slot);
  if (!cv || cv.width !== cw || cv.height !== ch) {
    if (matteCanvases.size > 16) matteCanvases.clear();
    cv = new OffscreenCanvas(cw, ch);
    matteCanvases.set(slot, cv);
  }
  // Atrás da pessoa: esconde onde a pessoa está, com o "Ver através" deixando um pouco da camada por cima dela.
  const strength = person ? 1 - Math.min(100, Math.max(0, evalClipProp(c, 'matteSee', t))) / 100 : 1;
  const drawnBefore = matteDrawn.get(cv);
  if (frame && drawnBefore && drawnBefore.frame === frame && drawnBefore.p === p && drawnBefore.clip === clip && drawnBefore.t === t && drawnBefore.k === k && sameMatteOptions(drawnBefore.opts, opts)) {
    // Já montado neste quadro para outra camada recortada pela mesma fonte.
    matteSharing.reused++;
    return person ? { image: cv, invert: true, strength } : { image: cv, invert: m.invert === true };
  }
  matteDrawn.delete(cv);
  const src = clip.kind === 'video' ? (opts.shownTime?.(clip) ?? sourceTime(clip, t)) : 0;
  const found = person && clip.kind === 'video' && clip.cutout ? cutoutSource(p, clip, src) : null;
  // Recorte automático: o "vídeo" desenhado no molde é o próprio recorte. Enquanto ele não fica pronto, vale o
  // contorno à mão, se houver.
  const auto = found && span('molde: retoques do recorte da pessoa', () => retouchedCutout(p, clip as VideoClip, t, src, found, opts));
  const shape = !person ? clip : auto ? ({ ...clip, mask: undefined, videoFx: undefined, colorKey: undefined } as VisualClip) : personMatteClone(clip, t);
  // Só o formato da pessoa importa: um vídeo quase transparente (ou uma cópia escondida, só de molde) recorta igual.
  const drawn = shape && isGlass(shape) ? withoutGlass(shape) : person && shape?.props.opacity ? ({ ...shape, props: { ...shape.props, opacity: { value: 1, keyframes: [] } } } as VisualClip) : shape;
  if (!drawn) return null;
  const o = person ? { ...opts, colorize: undefined, ...(auto ? { getVideoFrame: () => auto } : {}) } : opts;
  if (frame) {
    matteDrawn.set(cv, { frame, p, clip, t, k, opts });
    matteSharing.built++;
  }
  const mc = cv.getContext('2d', { willReadFrequently: luma && !pass })!;
  mc.setTransform(1, 0, 0, 1, 0, 0);
  mc.globalCompositeOperation = 'source-over';
  mc.globalAlpha = 1;
  mc.clearRect(0, 0, cw, ch);
  /** No recorte por luz: a luz do que foi desenhado vira a transparência. */
  const lumaInPlace = (): void => {
    mc.setTransform(1, 0, 0, 1, 0, 0);
    const done = pass ? span('molde: luz virada transparência na placa', () => pass.run(cv, cw, ch), cw * ch) : null;
    if (done) {
      mc.globalCompositeOperation = 'copy';
      mc.drawImage(done, 0, 0);
      mc.globalCompositeOperation = 'source-over';
      lumaMatte.onGpu++;
    } else {
      // (Se a placa falhou no meio do caminho, a conta do processador vale neste canvas mesmo.)
      span(
        'molde: luz virada transparência',
        () => {
          const d = mc.getImageData(0, 0, cw, ch);
          lumaToAlpha(d.data);
          mc.putImageData(d, 0, 0);
        },
        cw * ch,
      );
      lumaMatte.onCpu++;
    }
  };
  if (isGroup(drawn)) {
    // O molde é um grupo: tudo o que está dentro dele, como apareceria.
    mc.setTransform(k, 0, 0, k, 0, 0);
    drawItems(mc, p, groupItemsAt(p, t, drawn.id), t, o, k, 8);
    if (luma) lumaInPlace();
  } else if (isActiveAt(drawn, t)) {
    if (in3D(drawn)) {
      // A cena do molde sozinho tem de ver o clone (com a pessoa como máscara), não o vídeo do projeto.
      const q = person ? { ...p, clips: p.clips.map((x) => (x.id === drawn.id ? drawn : x)) } : p;
      const img = o.scene3d?.(sceneAt(q, t, [drawn as Layer3DClip], undefined, o.dragOffset, o.shownTime), cw, ch, sceneSource(q, t, o, k), k) ?? null;
      if (img) mc.drawImage(img, 0, 0, cw, ch);
      else {
        mc.setTransform(k, 0, 0, k, 0, 0);
        drawLayer(mc, p, drawn, t, o, k, false);
      }
    } else {
      mc.setTransform(k, 0, 0, k, 0, 0);
      drawLayer(mc, p, drawn, t, o, k, false);
    }
    if (luma) lumaInPlace();
  }
  if (person) return { image: cv, invert: true, strength };
  return { image: cv, invert: m.invert === true };
}

/**
 * O molde pronto: a imagem do quadro inteiro, se inverte (a camada some onde o molde tem imagem) e a força do
 * recorte (só no inverter: 1 = some toda ali; 0,7 = 30% da camada ainda aparece). Sem `strength`, 1.
 */
export interface MatteImage {
  image: OffscreenCanvas;
  invert: boolean;
  strength?: number;
}

/**
 * Camada com máscara e/ou recorte por outra: desenha a camada (`draw`, no contexto na escala do projeto) num canvas à
 * parte do tamanho do quadro, recorta pela imagem das máscaras esticada sobre o plano dela (o que mostra:
 * `destination-in`; o que esconde: `destination-out`), depois pelo molde da outra camada, e põe o resultado em `ctx`.
 * false: a camada não tem máscara nem recorte (ou não há canvas à parte), e quem chamou desenha normal.
 */
function drawMasked(ctx: Ctx2D, p: Project, c: VisualClip, t: number, opts: RenderOptions, k: number, draw: (lc: Ctx2D) => void, withMatte = true): boolean {
  if (c.kind === 'caption') return false;
  const set = masksAt(c, t);
  const hasMatte = withMatte && !!matteAt(p, c, t);
  // Selecionar por cor (o Ver máscara dele; no conta-gotas, a camada inteira).
  const view = opts.keyView?.id === colorKeyViewId(c.id) ? opts.keyView : null;
  const ckey = 'colorKey' in c && c.colorKey && view?.mode !== 'plain' ? c.colorKey : null;
  if ((!set && !hasMatte && !ckey) || !hasOffscreen()) return false;
  const pr = set ? planeRect(ctx, p, c, t, opts) : null;
  if (set && !pr) return true;
  const cw = Math.max(1, Math.round(p.settings.width * k));
  const ch = Math.max(1, Math.round(p.settings.height * k));
  // Máscara que mostra o lado de dentro: nada aparece fora do plano da camada, então desenhar, recortar pela máscara e
  // pelo molde e pôr no quadro só precisa da caixa dele. Recortar no canvas inteiro custa à placa várias passadas no
  // quadro todo por camada, e um título ocupa uma parte pequena dele.
  const boxed = maskBoxing.enabled && !!set && !set.cut && !!pr && !view;
  const box = boxed ? turnedBox(pr!, flatTurn(c, t), k, cw, ch, 2) : null;
  if (boxed && !box) return true;
  // O molde primeiro: desenhar a outra camada usa os mesmos canvas de rascunho que esta vai usar.
  const matte = hasMatte ? (opts.matte ?? matteImage(p, c, t, opts, k)) : null;
  const { width: W, height: H } = p.settings;
  const layer = scratch(cw, ch, 'mask');
  const lc = layer.getContext('2d')!;
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalCompositeOperation = 'source-over';
  lc.globalAlpha = 1;
  lc.clearRect(0, 0, cw, ch);
  if (box) {
    lc.save();
    lc.beginPath();
    lc.rect(box.x, box.y, box.w, box.h);
    lc.clip();
  }
  lc.setTransform(k, 0, 0, k, 0, 0);
  draw(lc);
  if (ckey) {
    lc.setTransform(1, 0, 0, 1, 0, 0);
    const key = clipFxBox(p, c, t, opts, k, cw, ch);
    if (key) span('selecionar por cor', () => applyColorKey(lc, ckey, view, key.x, key.y, key.w, key.h, k, cw, ch), key.w * key.h);
    lc.setTransform(k, 0, 0, k, 0, 0);
  }
  // A imagem é esticada sobre o plano: com a borda bem larga, uma imagem menor dá o mesmo (ver softMaskScale).
  const m = set && pr ? maskImage(set, pr.pw, pr.ph, softMaskScale(set, pr.pw, pr.ph, k)) : null;
  if (m && pr && set) {
    // A máscara gira junto com a camada (ela fica no espaço do próprio clipe).
    lc.save();
    turnAbout(lc, pr.x + pr.w / 2, pr.y + pr.h / 2, flatTurn(c, t));
    lc.globalCompositeOperation = set.cut ? 'destination-out' : 'destination-in';
    lc.drawImage(m.image, pr.x, pr.y, pr.w, pr.h);
    lc.restore();
    lc.globalCompositeOperation = 'source-over';
  }
  if (matte) {
    lc.save();
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.globalCompositeOperation = matte.invert ? 'destination-out' : 'destination-in';
    // A força só vale no inverter (o "Atrás da pessoa"): o destination-out com alfa menor tira menos.
    if (matte.invert && matte.strength !== undefined) lc.globalAlpha = Math.max(0, Math.min(1, matte.strength));
    lc.drawImage(matte.image, 0, 0, cw, ch);
    lc.restore();
    lc.globalCompositeOperation = 'source-over';
  }
  if (box) lc.restore();
  ctx.save();
  ctx.globalAlpha = 1;
  if (box) ctx.drawImage(layer, box.x, box.y, box.w, box.h, (box.x * W) / cw, (box.y * H) / ch, (box.w * W) / cw, (box.h * H) / ch);
  else ctx.drawImage(layer, 0, 0, W, H);
  ctx.restore();
  return true;
}

/** Para o teste de ponta a ponta comparar a imagem com e sem a caixa (desligado, a camada com máscara usa o quadro inteiro). */
export const maskBoxing = { enabled: true };

/**
 * Carimbo do conteúdo de uma imagem: o mesmo carimbo em dois quadros = o mesmo desenho, e quem já subiu essa imagem
 * para a placa de vídeo não precisa subir de novo. O arquivo de imagem não muda (o carimbo só troca com outro arquivo);
 * o canvas recortado pela máscara ganha carimbo novo a cada vez que é redesenhado. null: o conteúdo muda sozinho
 * (vídeo, canvas da cor) e tem de subir todo quadro.
 */
const stamps = new WeakMap<object, { src: string; n: number }>();
let stampSeq = 0;
export function contentStamp(img: unknown): number | null {
  if (!img || typeof img !== 'object') return null;
  const s = stamps.get(img);
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
    if (!img.complete || !img.naturalWidth) return null;
    if (s && s.src === img.currentSrc) return s.n;
    const n = ++stampSeq;
    stamps.set(img, { src: img.currentSrc, n });
    return n;
  }
  return s ? s.n : null;
}

/** Cópias reduzidas das imagens paradas, por imagem e por lado maior (a prévia tocando em 1/4). */
let reducedStills = new WeakMap<object, Map<number, OffscreenCanvas>>();
forgetOnCanvasLoss(() => (reducedStills = new WeakMap()));

/**
 * A imagem parada (arquivo de imagem) com o lado maior em no máximo `maxSide` px (arredondado para cima, de 256 em
 * 256), para a prévia tocando em qualidade menor: como o proxy dos vídeos, uma cópia leve que é feita uma vez e
 * depois só reaproveitada. O tamanho lógico (`width`/`height`) continua o do arquivo, então a camada fica no mesmo
 * lugar e do mesmo tamanho; só há menos pixels para recortar e mandar para a placa. Imagem pequena, vídeo ou canvas
 * que muda: a própria.
 */
export function reducedStill(f: VideoFrame, maxSide: number): VideoFrame {
  const img = f.image;
  if (!hasOffscreen() || contentStamp(img) === null) return f;
  const w = Math.max(1, Math.round(sourceWidth(img, f.width)));
  const h = Math.max(1, Math.round(sourceHeight(img, f.height)));
  const side = Math.max(w, h);
  const target = Math.max(256, Math.ceil(maxSide / 256) * 256);
  if (side <= target * 1.25) return f;
  let sizes = reducedStills.get(img);
  if (!sizes) {
    sizes = new Map();
    reducedStills.set(img, sizes);
  }
  let cv = sizes.get(target);
  if (!cv) {
    const k = target / side;
    cv = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    const g = cv.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, cv.width, cv.height);
    stamps.set(cv, { src: '', n: ++stampSeq });
    sizes.set(target, cv);
  }
  return { image: cv, width: f.width, height: f.height };
}

/**
 * Canvas por camada e tamanho para a textura recortada do 3D (cada camada da cena sobe a sua para a placa). Por
 * tamanho: a prévia tocando em Média ou Leve usa a cópia leve da imagem e, parada, a original; cada uma guarda o seu
 * recorte, e tocar e pausar não refaz nenhum. Até 512 MB (o que cabia antes em 32 imagens de 2048 px; as usadas há
 * mais tempo saem primeiro): em Leve, dezenas de camadas recortadas do mesmo logo cabem com folga.
 */
const maskedSources = new CanvasCache(512 * 2 ** 20, 16);
forgetOnCanvasLoss(() => maskedSources.clear());
/** O que está desenhado em cada canvas recortado (imagem, tamanho, máscara): igual, não redesenha. */
const maskedKeys = new WeakMap<OffscreenCanvas, string>();

/** O pedaço recortado anda em degraus deste tanto (px da imagem): uma máscara que se mexe não troca de tamanho a cada quadro. */
const CROP_STEP = 32;
/** Só vale recortar um pedaço quando ele é bem menor que a imagem (senão, a imagem inteira, como sempre foi). */
const CROP_MAX_AREA = 0.75;
/** Para o teste de ponta a ponta comparar a imagem com e sem o pedaço (desligado, vai sempre a imagem inteira). */
export const maskCropping = { enabled: true };

/**
 * O pedaço da imagem (`iw`×`ih`) que a máscara pode mostrar, em pixels da imagem, e o pedaço da imagem da máscara
 * (`mw`×`mh`) que cobre ele. null: a máscara pode mostrar quase tudo (ou o lado de fora), e vai a imagem inteira.
 */
function maskCrop(g: MaskSet, iw: number, ih: number, mw: number, mh: number, pw: number, ph: number): { img: MaskRegion; mask: MaskRegion } | null {
  const box = maskShowBox(g, mw, mh, pw, ph);
  if (!box) return null;
  const down = (v: number) => Math.max(0, Math.floor(v / CROP_STEP) * CROP_STEP);
  const x0 = down((box[0] * iw) / mw);
  const y0 = down((box[2] * ih) / mh);
  const x1 = Math.min(iw, Math.ceil((box[1] * iw) / mw / CROP_STEP) * CROP_STEP);
  const y1 = Math.min(ih, Math.ceil((box[3] * ih) / mh / CROP_STEP) * CROP_STEP);
  if (x1 <= x0 || y1 <= y0 || (x1 - x0) * (y1 - y0) > CROP_MAX_AREA * iw * ih) return null;
  const mask: MaskRegion = [Math.floor((x0 * mw) / iw), Math.min(mw, Math.ceil((x1 * mw) / iw)), Math.floor((y0 * mh) / ih), Math.min(mh, Math.ceil((y1 * mh) / ih))];
  return { img: [x0, x1, y0, y1], mask };
}

/**
 * A textura de um vídeo ou imagem 3D já recortada pela máscara. Sem máscara (ou sem canvas), a própria imagem. Uma
 * imagem parada com a mesma máscara do quadro anterior devolve o mesmo canvas, sem redesenhar nem pintar a máscara de
 * novo (redesenhar a imagem inteira em todo quadro, com várias camadas, travava a prévia tocando).
 *
 * Uma máscara que mostra só um pedaço (uma faixa fina do logo) vai só com esse pedaço (`crop`): o logo partido em
 * dezenas de faixas, cada uma com a imagem inteira de 2048 px recortada, passava de 2 GB por quadro parado e enchia os
 * guardados, e cada clique na linha do tempo travava o app por segundos.
 */
function maskedSource(c: VideoClip | ImageClip, f: VideoFrame, plane: { w: number; h: number }, t: number): VideoFrame {
  const g = masksAt(c, t);
  if (!g || !hasOffscreen()) return f;
  const iw = Math.max(1, Math.round(sourceWidth(f.image, f.width)));
  const ih = Math.max(1, Math.round(sourceHeight(f.image, f.height)));
  const mk = Math.min(iw / Math.max(1, plane.w), 2);
  // A imagem com volume lê o contorno da imagem inteira: fica sem o pedaço.
  const solid = c.kind === 'image' && !!c.solid && c.solid.depth > 0;
  const ms = maskImageSize(plane.w, plane.h, mk);
  const crop = solid || !maskCropping.enabled || !(plane.w > 0) || !(plane.h > 0) ? null : maskCrop(g, iw, ih, ms.w, ms.h, plane.w, plane.h);
  const cw = crop ? crop.img[1] - crop.img[0] : iw;
  const ch = crop ? crop.img[3] - crop.img[2] : ih;
  // Um canvas por tamanho: a máscara que anda muda o pedaço entre dois tamanhos (os degraus), e cada um é reaproveitado.
  const slot = `${c.id}|${iw}x${ih}|${cw}x${ch}`;
  const out = (image: OffscreenCanvas): VideoFrame =>
    crop ? { image, width: f.width, height: f.height, crop: { x: crop.img[0] / iw, y: crop.img[2] / ih, w: cw / iw, h: ch / ih } } : { image, width: f.width, height: f.height };
  const src = contentStamp(f.image);
  const key = src === null ? null : `${src}|${iw}x${ih}|${maskImageKey(g, plane.w, plane.h, mk) ?? ''}|${g.cut ? 1 : 0}|${crop ? crop.img.join(',') : ''}`;
  let cv = maskedSources.get(slot);
  if (cv && key !== null && maskedKeys.get(cv) === key) return out(cv);
  if (!cv) {
    cv = new OffscreenCanvas(cw, ch);
    maskedSources.set(slot, cv);
  }
  const m = crop ? maskImage(g, plane.w, plane.h, mk, crop.mask) : maskImage(g, plane.w, plane.h, mk);
  const g2 = cv.getContext('2d')!;
  g2.globalCompositeOperation = 'source-over';
  g2.clearRect(0, 0, cw, ch);
  if (crop) g2.drawImage(f.image, crop.img[0], crop.img[2], cw, ch, 0, 0, cw, ch);
  else g2.drawImage(f.image, 0, 0, iw, ih);
  if (m) {
    g2.globalCompositeOperation = g.cut ? 'destination-out' : 'destination-in';
    if (crop) {
      // O pedaço da máscara cobre o pedaço da imagem (com a mesma escala da máscara inteira esticada na imagem).
      const [mx0, mx1, my0, my1] = crop.mask;
      g2.drawImage(m.image, (mx0 * iw) / ms.w - crop.img[0], (my0 * ih) / ms.h - crop.img[2], ((mx1 - mx0) * iw) / ms.w, ((my1 - my0) * ih) / ms.h);
    } else g2.drawImage(m.image, 0, 0, iw, ih);
    g2.globalCompositeOperation = 'source-over';
  }
  if (key === null) {
    maskedKeys.delete(cv);
    stamps.delete(cv);
  } else {
    maskedKeys.set(cv, key);
    stamps.set(cv, { src: '', n: ++stampSeq });
  }
  return out(cv);
}

/** Largura real da imagem (o canvas da cor pode ser menor que o vídeo). */
function sourceWidth(img: CanvasImageSource, fallback: number): number {
  const v = img as { videoWidth?: number; naturalWidth?: number; displayWidth?: number; width?: number | SVGAnimatedLength };
  return v.videoWidth || v.naturalWidth || v.displayWidth || (typeof v.width === 'number' ? v.width : 0) || fallback;
}
function sourceHeight(img: CanvasImageSource, fallback: number): number {
  const v = img as { videoHeight?: number; naturalHeight?: number; displayHeight?: number; height?: number | SVGAnimatedLength };
  return v.videoHeight || v.naturalHeight || v.displayHeight || (typeof v.height === 'number' ? v.height : 0) || fallback;
}

/** O quadro de um vídeo (com a cor do clipe, no tamanho em que aparece) ou a imagem de um clipe, para a cena 3D. */
export function sceneSource(p: Project, t: number, opts: RenderOptions, k: number): (c: VideoClip | ImageClip) => VideoFrame | null {
  return (c) => {
    if (c.kind === 'image') {
      const f = opts.getImage?.(c) ?? null;
      return f && f.width && f.height ? maskedSource(c, f, imageFit(p, f, c.fit), t) : f;
    }
    const f = opts.getVideoFrame(c);
    if (!f || !f.width || !f.height) return null;
    const fit = videoFit(p, f);
    if (opts.colorize && hasColor(c, p)) {
      const sc = Math.max(0.05, evalClipProp(c, 'scale', t));
      const sz = colorSize({ w: fit.w * sc, h: fit.h * sc }, f, k);
      const img = opts.colorize(p, c, f, t, sz.w, sz.h);
      if (img) return maskedSource(c, { image: img, width: f.width, height: f.height }, fit, t);
    }
    return maskedSource(c, f, fit, t);
  };
}

/**
 * Cena 3D (as camadas 3D seguidas) no contexto já na escala do projeto: pelo gancho `scene3d`; sem ele, cada camada
 * plana, no lugar dela.
 */
/**
 * A cena das camadas 3D `clips` no instante, com o molde de cada camada recortada por outra (do tamanho da imagem da
 * cena, `k` pixels do canvas por pixel do projeto). `hide`: as camadas que só escondem o que está atrás delas.
 */
export function sceneWithMattes(p: Project, t: number, clips: Layer3DClip[], opts: RenderOptions, k: number, hide?: Layer3DClip[]): Scene3D {
  const scene = sceneAt(p, t, clips, undefined, opts.dragOffset, opts.shownTime);
  if (hide?.length) scene.occluders = sceneAt(p, t, hide, scene.camera, opts.dragOffset, opts.shownTime).nodes;
  if (!opts.scene3d) return scene;
  for (const n of scene.nodes) {
    if (!matteAt(p, n.clip, t)) continue;
    const m = matteImage(p, n.clip, t, opts, k);
    if (m) n.matte = m;
  }
  return scene;
}

/** Uma cena com várias camadas entra inteira no quadro: sem sombra, desfoque nem luz de uma delas. */
const SCENE = { kind: 'shape', props: {} } as unknown as ShapeClip;

function drawScene(ctx: Ctx2D, p: Project, clips: Layer3DClip[], t: number, opts: RenderOptions, k: number, hide?: Layer3DClip[]): void {
  const { width: W, height: H } = p.settings;
  const cw = Math.max(1, Math.round(W * k));
  const ch = Math.max(1, Math.round(H * k));
  // Vidro no 3D: ele mesmo, no lugar em que a câmera o vê, por cima do que já está no quadro.
  if (opts.scene3d && clips.length === 1 && isGlass(clips[0]) && glassPass && hasOffscreen()) return drawGlassScene(ctx, p, clips[0], t, opts, k);
  const shoot = (s?: Shot) => {
    const at = s ? { p: s.p, t: s.t, clips: s.clips as Layer3DClip[] } : { p, t, clips };
    // (No rastro, quem esconde também está no lugar daquele instante.)
    const over = s && hide ? hide.map((c) => (s.p.clips.find((x) => x.id === c.id) as Layer3DClip | undefined) ?? c) : hide;
    return opts.scene3d?.(sceneWithMattes(at.p, at.t, at.clips, opts, k, over), cw, ch, sceneSource(p, t, opts, k), k) ?? null;
  };
  const apart = !!opts.scene3d && hasOffscreen();
  const soft = apart && clips.length === 1 && apartIn3D(clips[0]);
  // No 3D o desfoque de movimento vale para a cena: as camadas que se cobrem andam juntas.
  const shots = apart ? motionSamples(p, clips, t, k, opts) : null;
  const img = shots ? null : shoot();
  if (shots) {
    const op = soft ? (blendOp(clips[0]) ?? 'source-over') : 'source-over';
    drawApart(ctx, p, soft ? clips[0] : SCENE, t, k, op, shots, (lc, s) => {
      const one = shoot(s);
      if (one) lc.drawImage(one, 0, 0, W, H);
    });
  } else if (img && soft) drawApart(ctx, p, clips[0], t, k, blendOp(clips[0]) ?? 'source-over', null, (lc) => lc.drawImage(img, 0, 0, W, H));
  else if (img) ctx.drawImage(img, 0, 0, W, H);
  else for (const c of flatWithout3D(clips, opts)) drawFlat(ctx, p, c, t, opts, k);
  opts.probe?.(shots ? 'cena 3D com rastro' : soft ? 'cena 3D à parte' : 'cena 3D', clips.length * (shots?.length ?? 1));
}

/**
 * A cena que não saiu em 3D: as camadas soltas vão planas, quase no lugar. Presa numa guia ou no 3D do vídeo, plana ela
 * apareceria parada e gigante: com o 3D parado, fica escondida (a prévia avisa).
 */
export const flatWithout3D = (clips: Layer3DClip[], opts: RenderOptions): Layer3DClip[] => (opts.scene3d ? clips.filter((c) => !c.parentId && !c.glue) : clips);

/**
 * Os contornos das letras, de fora para dentro: o de fora (stroke2, em volta do primeiro) e o de sempre. `width` é a
 * espessura do traço do canvas (o dobro do que passa da letra: metade fica escondida embaixo dela). Vazio: sem contorno.
 */
export function textOutlines(s: TextStyle): { color: string; width: number }[] {
  const inner = s.stroke && (s.strokeWidth ?? 0) > 0 ? (s.strokeWidth ?? 0) : 0;
  const out: { color: string; width: number }[] = [];
  if (s.stroke2 && (s.stroke2Width ?? 0) > 0) out.push({ color: s.stroke2, width: (inner + (s.stroke2Width ?? 0)) * 2 });
  if (inner) out.push({ color: s.stroke!, width: inner * 2 });
  return out;
}

/** Quanto o contorno (ou a luz do neon) passa da letra (px do projeto): a folga em volta do texto. */
export const textOutlineReach = (s: TextStyle): number => (s.neon ? neonReach(s) * s.fontSize : (textOutlines(s)[0]?.width ?? 0) / 2);

/** O `font` do canvas para o estilo (a fonte embutida no peso que existe; uma do sistema como veio). */
export function fontFor(style: TextStyle): string {
  return cssFont(style);
}

/** A fonte e os espaços (entre letras e entre palavras) do estilo no contexto (medir e desenhar usam os dois). */
export function setTextFont(ctx: Ctx2D, style: TextStyle, k = 1): void {
  ctx.font = fontFor(style);
  (ctx as { letterSpacing?: string }).letterSpacing = style.letterSpacing ? `${Math.round(style.letterSpacing * k * 100) / 100}px` : '0px';
  (ctx as { wordSpacing?: string }).wordSpacing = style.wordSpacing ? `${Math.round(style.wordSpacing * k * 100) / 100}px` : '0px';
}

/** Fontes de emoji de cada sistema (o emoji em cima da legenda). */
const EMOJI_FONT = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
/** Tamanho do emoji em cima da legenda, em relação à letra, e o espaço que ele ocupa. */
const EMOJI_SIZE = 1.3;
const EMOJI_BLOCK = 1.15;

export interface TextLayout {
  lines: string[];
  lineHeight: number;
  width: number;
  height: number;
  /** Centro do bloco, em pixels do projeto (antes da escala). */
  cx: number;
  cy: number;
  scale: number;
  /** Esticado na largura e na altura, além do `scale` (sem: não está). */
  stretch?: [number, number];
  opacity: number;
  /** Giro na tela em volta do centro (graus, sentido horário). Sem: não gira (a legenda nunca gira). */
  turn?: number;
  /** Largura e altura só das linhas de texto (sem o emoji em cima): a caixa de fundo fica atrás delas. */
  textWidth?: number;
  textHeight?: number;
  /** Karaokê: a palavra da vez (a posição dela no texto, a partir de 0). */
  active?: number;
  /** Palavras na cor de destaque (posição no texto). */
  emphasis?: number[];
  /** Palavras com cor ou peso próprios (src/core/words.ts). */
  words?: WordStyle[];
  /** Emoji grande em cima do texto e o tamanho dele (px). */
  emoji?: { char: string; size: number };
  /** Efeitos de texto (src/core/textFx.ts) neste instante: sem, o texto sai pelo caminho comum. */
  fx?: TextFxFrame;
  /** As letras que aparecem, todas opacas (o molde do volume: a opacidade de cada uma vai à parte). */
  whole?: boolean;
  /** No neon, o texto sai em partes: as letras acesas, as letras inteiras (o tubo apagado) e a linha que as escreve. */
  part?: TextPart;
  /** Tamanho do quadro do projeto (o vazado cobre o quadro inteiro). */
  frame?: { w: number; h: number };
  /**
   * A caixa própria (style.box): o tamanho dela, o da camada inteira na vertical (com o emoji em cima), onde fica o meio
   * da caixa e o meio das linhas (px, a partir do meio da camada). `width` e `height` saem dela sem a folga de sempre
   * (0,45 e 0,2 da letra), que quem usa soma: assim a seleção, a máscara e as linhas presas pegam a caixa certa.
   */
  box?: { w: number; h: number; all: number; y: number; tx: number; ty: number };
  /** `lines` só tem o que já foi digitado (a caixa acompanha): quantas letras e palavras o texto inteiro tem. */
  typed?: { n: number; words: number };
  /** O texto anda ou cresce na tela: anda em fração de pixel também na vertical (`glideText`). */
  glide?: boolean;
}

/**
 * A largura de uma linha (ou pedaço dela), com o peso próprio de cada palavra; `first`: a posição da primeira palavra no
 * texto. A fonte do contexto volta a ser a do texto.
 */
function measureWords(ctx: Ctx2D, style: TextStyle, words: WordStyle[] | undefined, text: string, first: number): number {
  if (!words?.some((w) => w.weight)) return ctx.measureText(text).width;
  let i = first;
  let sum = 0;
  for (const part of text.split(/(\s+)/)) {
    if (!part) continue;
    if (/\s/.test(part)) sum += ctx.measureText(part).width;
    else sum += inWord(ctx, style, words, i++, () => ctx.measureText(part).width);
  }
  return sum;
}

/**
 * Quanto a imagem de um texto passa das letras, para cada lado (px do projeto): caixa, contorno, sombra (desce e espalha
 * até ~0,5 da letra) e as letras que os efeitos tiram do lugar. Nas letras de pôster (acima de 400) sem sombra, a
 * folga da sombra sai: são dezenas de MB a menos na placa.
 */
export function textMargin(s: TextStyle, L: TextLayout): number {
  const shade = s.fontSize > 400 && !s.shadow && !s.glow && !s.neon ? 0.15 : 0.6;
  return s.fontSize * 0.45 + s.fontSize * shade + textOutlineReach(s) + (L.fx?.pad ?? 0) * s.fontSize + boxReach(s);
}

/** Faz `draw` com o peso da palavra `i` na fonte do contexto (sem peso próprio, na do texto). */
export function inWord<T>(ctx: Ctx2D, style: TextStyle, words: WordStyle[] | undefined, i: number, draw: () => T): T {
  const weight = words?.find((w) => w.i === i)?.weight;
  if (!weight) return draw();
  setTextFont(ctx, { ...style, fontWeight: weight });
  const r = draw();
  setTextFont(ctx, style);
  return r;
}

function wrap(ctx: Ctx2D, text: string, maxWidth: number, measure: (text: string, first: number) => number = (s) => ctx.measureText(s).width): string[] {
  const out: string[] = [];
  let first = 0;
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`;
      if (measure(test, first) > maxWidth) {
        out.push(line);
        first += line.split(' ').length;
        line = words[i];
      } else line = test;
    }
    out.push(line);
    first += line.split(' ').length;
  }
  return out;
}

/** O texto como aparece no instante `t` da linha do tempo (o número do contador nesse instante; em CAIXA ALTA, se pedido). */
export function shownText(c: TitleClip | CaptionClip, t: number): string {
  const text = c.kind === 'title' && c.counter ? counterText(c, t - c.start) : c.text;
  return c.style.caps ? text.toLocaleUpperCase('pt-BR') : text;
}

/** Meia largura da legenda no vídeo em pé: até 2% antes dos botões da direita (SAFE_ZONE_ALL.rail.x0, em safeArea.ts). */
export const CAPTION_TALL_HALF = 0.33;

/** O texto muda de lugar ou de tamanho ao longo do clipe (pontos de animação, grupo ou preso no vídeo). */
function moves(c: TitleClip | CaptionClip): boolean {
  if (c.kind === 'title' && (c.pin || c.parentId)) return true;
  return (c.props.y?.keyframes.length ?? 0) > 1 || (c.props.scale?.keyframes.length ?? 0) > 1;
}

/**
 * O navegador encaixa a linha de base de um texto reto num pixel inteiro: subindo devagar, ele anda em degraus. Uma
 * inclinação que não se vê (menos de 1 px na largura do quadro) tira esse encaixe. O navegador arredonda a inclinação
 * em 1/1024: abaixo de meio passo, ela some e o encaixe volta.
 */
function glideText(ctx: Ctx2D): void {
  const m = ctx.getTransform();
  if (m.b || m.c || !m.a) return;
  ctx.transform(1, 0.75 / 1024 / Math.abs(m.d || m.a), 0, 1, 0, 0);
}

export function layoutText(ctx: Ctx2D, p: Project, c: TitleClip | CaptionClip, t: number, drag?: RenderOptions['dragOffset']): TextLayout {
  const { width: W, height: H } = p.settings;
  setTextFont(ctx, c.style);
  // A legenda do vídeo em pé (Shorts, Reels, TikTok) quebra a linha antes dos botões da direita, com a caixa de fundo.
  const maxW =
    c.kind !== 'caption' ? W * 0.9 : H / W >= 1.6 ? 2 * CAPTION_TALL_HALF * W - (c.style.background ? 0.9 * c.style.fontSize : 0) : W * 0.8;
  const own = c.kind === 'title' ? c.words : undefined;
  const boxed = hasTextBox(c) ? c.style.box : undefined;
  const [padX, padY] = boxPad(c.style);
  // A largura máxima da caixa: o texto quebra dentro dela (até o letreiro de uma linha só).
  const room = boxed?.maxWidth ? Math.max(1, boxed.maxWidth - padX * 2) : Infinity;
  const oneLine = c.style.wrap === false && c.kind === 'title';
  // Linha só (letreiro): quebra apenas onde o texto tem Enter.
  let lines = oneLine && room === Infinity ? shownText(c, t).split('\n') : wrap(ctx, shownText(c, t), oneLine ? room : Math.min(maxW, room), (s, first) => measureWords(ctx, c.style, own, s, first));
  const lineHeight = c.style.fontSize * (c.style.lineHeight ?? 1.2);
  const widthsOf = (list: string[]) => {
    let seen = 0;
    return list.map((l) => measureWords(ctx, c.style, own, l, (seen += textWords(l).length) - textWords(l).length));
  };
  let textWidth = Math.max(1, ...widthsOf(lines));
  let textHeight = lineHeight * lines.length;
  const opacity = evalClipProp(c, 'opacity', t);
  const extra: Partial<TextLayout> = {};
  if (moves(c)) extra.glide = true;
  if (own) extra.words = own;
  const letters = c.textFx ? letterCount(lines.join('')) : 0;
  if (c.textFx) {
    const fx = textFxFrame(c, t - c.start, letters, c.style.fontSize);
    if (fx) Object.assign(extra, { fx, frame: { w: W, h: H } });
  }
  if (boxed) {
    const all = lines;
    const contentOf = (list: string[]) => boxContent(widthsOf(list), lineHeight, c.style.align, boxed.corner, Math.min(oneLine ? Infinity : maxW, room));
    const clock = boxed.typing ? typedAt(c, t - c.start, letters) : null;
    let size: [number, number];
    if (clock) {
      size = growingSize((s) => contentOf(typedLines(all, s.n, s.wrong, s.glue)), clock, t - c.start, boxed.growTime ?? GROW_TIME);
      if (clock.shown < clock.total || clock.wrong) {
        lines = typedLines(all, clock.shown, clock.wrong, clock.glue);
        textWidth = Math.max(1, ...widthsOf(lines));
        textHeight = lineHeight * lines.length;
        extra.typed = { n: clock.total, words: textWords(all.join(' ')).length };
      }
      if (boxed.grow || (c.kind === 'title' && c.anchor)) extra.glide = true;
    } else size = contentOf(lines);
    const w = Math.max(boxed.minWidth ?? 0, size[0] + padX * 2);
    const h = Math.max(boxed.minHeight ?? 0, size[1] + padY * 2 + (boxed.head ?? 0));
    const side = w / 2 - padX - textWidth / 2;
    // As linhas ficam no alto do espaço delas: a caixa crescendo abre lugar embaixo para a linha que vem.
    extra.box = { w, h, all: h, y: 0, tx: c.style.align === 'left' ? -side : c.style.align === 'right' ? side : 0, ty: (textHeight - size[1] + (boxed.head ?? 0)) / 2 };
    Object.assign(extra, { textWidth, textHeight });
  }
  let width = extra.box ? extra.box.w - c.style.fontSize * 0.9 : textWidth;
  let height = extra.box ? extra.box.h - c.style.fontSize * 0.4 : textHeight;
  if (c.kind === 'caption') {
    const em = emphasisOf(c);
    if (em.length && c.style.accent) extra.emphasis = em;
    if (c.preset === 'karaoke') extra.active = karaokeWord(c, t - c.start);
    if (c.emoji) {
      const size = c.style.fontSize * EMOJI_SIZE;
      extra.emoji = { char: c.emoji, size };
      height += size * EMOJI_BLOCK;
      width = Math.max(width, size * 1.2);
      if (extra.box) {
        const y = (size * EMOJI_BLOCK) / 2;
        extra.box = { ...extra.box, all: extra.box.h + size * EMOJI_BLOCK, y, ty: extra.box.ty + y };
      }
    }
    if (extra.emoji || width !== textWidth) Object.assign(extra, { textWidth, textHeight });
    // Legenda: centralizada, com a base a 90% da altura; a Posição Y sobe ou desce a partir daí.
    let cy = H * 0.9 - height / 2 + evalClipProp(c, 'y', t);
    if (drag && drag.clipId === c.id) cy += drag.dy;
    return { lines, lineHeight, width, height, cx: W / 2, cy, scale: evalClipProp(c, 'scale', t), opacity, ...extra };
  }
  // Com a âncora, a Posição X é a borda do texto (ele cresce para um lado só); com a caixa, também para cima ou para baixo.
  const grow = growSide(c);
  // Dentro de um grupo que gira ou cresce, o texto sai da borda dele já virado (src/core/attach.ts).
  const size = c.props.outerSize?.value ?? 1;
  const out = grow ? grow[0] * (extra.box?.w ?? width) * size : 0;
  const down = grow ? grow[1] * (extra.box?.h ?? height) * size : 0;
  const tilt = c.props.outerTurn?.value ?? 0;
  let cx = W / 2 + evalClipProp(c, 'x', t) + out * Math.cos(tilt) - down * Math.sin(tilt);
  let cy = H / 2 + evalClipProp(c, 'y', t) + out * Math.sin(tilt) + down * Math.cos(tilt);
  if (drag && drag.clipId === c.id) (cx += drag.dx), (cy += drag.dy);
  const turn = flatTurn(c, t);
  // Título de duas cores: as palavras escolhidas na cor de destaque.
  if (c.kind === 'title' && c.emphasis?.length) extra.emphasis = c.emphasis;
  const stretch = stretchOf(c, t);
  if (stretch) extra.stretch = stretch;
  const L: TextLayout = { lines, lineHeight, width, height, cx, cy, scale: evalClipProp(c, 'scale', t), opacity, ...(turn ? { turn } : {}), ...extra };
  if (c.kind !== 'title') return L;
  // Uma frase virando a outra: a de antes some quando a seguinte nasce dela, e a seguinte sai letra a letra (morphRender.ts).
  if (hiddenByMorph(p, c, t)) return { ...L, opacity: 0 };
  if (c.morph) {
    const fx = morphFrame(ctx, p, c, t, L, layoutText, L.fx);
    if (fx && fx !== 'before') return { ...L, fx, frame: { w: W, h: H } };
  }
  return L;
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  addRoundRect(ctx, x, y, w, h, r);
}
/** O mesmo, somado ao caminho que já está no canvas. */
function addRoundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Onde cada palavra de cada linha fica (x da esquerda e largura), para colorir uma a uma. */
function wordBoxes(ctx: Ctx2D, L: TextLayout, style: TextStyle): { line: number; x: number; w: number; text: string; index: number }[] {
  const out: { line: number; x: number; w: number; text: string; index: number }[] = [];
  const { align } = style;
  const block = L.textWidth ?? L.width;
  const space = ctx.measureText(' ').width;
  let index = 0;
  L.lines.forEach((line, i) => {
    const lw = measureWords(ctx, style, L.words, line, index);
    let x = align === 'left' ? -block / 2 : align === 'right' ? block / 2 - lw : -lw / 2;
    for (const word of line.split(' ').filter(Boolean)) {
      const w = inWord(ctx, style, L.words, index, () => ctx.measureText(word).width);
      out.push({ line: i, x, w, text: word, index: index++ });
      x += w + space;
    }
  });
  return out;
}

export function drawText(ctx: Ctx2D, c: TitleClip | CaptionClip, L: TextLayout, k = 1, neonPass?: NeonPass, behind?: OffscreenCanvas | null): void {
  if (L.opacity <= 0 || L.scale <= 0) return;
  const s = c.style;
  // O vidro, o vazado e o negativo já são um acabamento da letra inteira: neles o neon não entra.
  if (s.neon && hasOffscreen() && !needsBackdrop(c.textFx)) return drawNeon(ctx, c, L, k, neonPass);
  if (neonPass === 'light') return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, L.opacity));
  // O vazado cobre o quadro inteiro: guarda a transformação do quadro antes de ir para o meio do texto.
  const base = L.fx ? ctx.getTransform() : null;
  ctx.translate(L.cx, L.cy);
  const turn = (L.turn ?? 0) * DEG;
  if (turn) ctx.rotate(turn);
  ctx.scale(L.scale * (L.stretch?.[0] ?? 1), L.scale * (L.stretch?.[1] ?? 1));
  if (L.glide) glideText(ctx);
  ctx.textBaseline = 'middle';
  const padX = s.fontSize * 0.45;
  const padY = s.fontSize * 0.2;
  const tw = L.textWidth ?? L.width;
  const th = L.textHeight ?? L.height;
  // O emoji fica em cima, e as linhas logo abaixo dele. Com a caixa própria, o contexto vai para o meio das linhas.
  const top = L.box ? -th / 2 : -L.height / 2 + (L.height - th);
  if (L.emoji) {
    ctx.font = `${L.emoji.size}px ${EMOJI_FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = s.color;
    ctx.fillText(L.emoji.char, 0, -L.height / 2 + (L.emoji.size * EMOJI_BLOCK) / 2);
  }
  setTextFont(ctx, s);
  if (L.box) {
    paintBox(ctx, s, L.box.w, L.box.h, L.box.y);
    ctx.translate(L.box.tx, L.box.ty);
  } else if (s.background) {
    ctx.fillStyle = s.background;
    roundRect(ctx, -tw / 2 - padX, top - padY, tw + padX * 2, th + padY * 2, s.fontSize * 0.3);
    ctx.fill();
  }
  const lineY = (i: number) => top + L.lineHeight * (i + 0.5);
  const outlines = textOutlines(s);
  const shadow = () => {
    // A sombra não acompanha a escala do canvas: na prévia reduzida, encolhe junto à mão.
    // No texto girado, a sombra gira junto (como na prévia tocando e no 3D, onde ela vem pronta na imagem do texto).
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = s.fontSize * 0.12 * k;
    ctx.shadowOffsetX = -Math.sin(turn) * s.fontSize * 0.04 * k;
    ctx.shadowOffsetY = Math.cos(turn) * s.fontSize * 0.04 * k;
  };
  const noShadow = () => {
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  };
  // Brilho (neon): uma sombra da cor pedida, sem deslocamento, no lugar da sombra comum.
  const glow = () => {
    ctx.shadowColor = s.glow!;
    ctx.shadowBlur = s.fontSize * 0.35 * k;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  };
  const lit = (draw: () => void) => {
    if (!s.glow) return draw();
    glow();
    draw();
    draw();
    noShadow();
  };
  if (L.fx) {
    // Efeitos de texto: cada letra no lugar do instante (textFxRender.ts).
    drawTextFx(ctx, c, L, k, { top, tw, th, lineY, shadow, noShadow, glow, base, behind, ...(L.frame ? { frame: L.frame } : {}) });
    ctx.restore();
    return;
  }
  const perWord = L.active !== undefined || !!L.emphasis?.length || !!L.words;
  const own = new Map((L.words ?? []).map((w) => [w.i, w]));
  if (perWord) {
    // Karaokê e palavra destacada: cada palavra no lugar dela, com a cor (ou a caixa) da vez.
    const words = wordBoxes(ctx, L, s);
    const accent = s.accent || '#ffd400';
    if (L.active !== undefined && L.active >= 0) {
      const b = words.find((w) => w.index === L.active);
      if (b) {
        const px = s.fontSize * 0.18;
        const h = s.fontSize * 1.18;
        ctx.fillStyle = accent;
        roundRect(ctx, b.x - px, lineY(b.line) - h / 2, b.w + px * 2, h, s.fontSize * 0.22);
        ctx.fill();
      }
    }
    ctx.textAlign = 'left';
    const em = new Set(L.emphasis ?? []);
    if (outlines.length) {
      if (s.glow) glow();
      else if (s.shadow) shadow();
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      for (const o of outlines) {
        ctx.strokeStyle = o.color;
        ctx.lineWidth = o.width;
        for (const w of words) inWord(ctx, s, L.words, w.index, () => ctx.strokeText(w.text, w.x, lineY(w.line)));
        // A sombra vai só no de fora.
        noShadow();
      }
    } else if (s.shadow) shadow();
    lit(() => {
      for (const w of words) {
        const common = em.has(w.index) && w.index !== L.active ? accent : s.color;
        inWord(ctx, s, L.words, w.index, () => {
          // Letras com cor própria: cada pedaço encosta onde a palavra inteira o põe (com o aperto entre as letras).
          for (const r of colorRuns(w.text, own.get(w.index))) {
            ctx.fillStyle = r.color ?? common;
            ctx.fillText(r.text, r.before ? w.x + ctx.measureText(r.before + r.text).width - ctx.measureText(r.text).width : w.x, lineY(w.line));
          }
        });
      }
    });
    ctx.restore();
    return;
  }
  ctx.textAlign = s.align;
  const x = s.align === 'left' ? -tw / 2 : s.align === 'right' ? tw / 2 : 0;
  if (outlines.length) {
    // Contorno por baixo (metade dele fica escondida pela letra); a sombra vai no de fora, não duas vezes.
    if (s.glow) glow();
    else if (s.shadow) shadow();
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    for (const o of outlines) {
      ctx.strokeStyle = o.color;
      ctx.lineWidth = o.width;
      L.lines.forEach((line, i) => ctx.strokeText(line, x, lineY(i)));
      noShadow();
    }
  } else if (s.shadow) shadow();
  ctx.fillStyle = s.color;
  lit(() => L.lines.forEach((line, i) => ctx.fillText(line, x, lineY(i))));
  ctx.restore();
}

/** Retângulo (em pixels do projeto) do vídeo encaixado no quadro, com transformações. */
export function videoRect(p: Project, c: VideoClip, f: { width: number; height: number }, t: number, drag?: RenderOptions['dragOffset']) {
  const { width: W, height: H } = p.settings;
  const fit = Math.min(W / f.width, H / f.height);
  const sc = evalClipProp(c, 'scale', t);
  const w = f.width * fit * sc;
  const h = f.height * fit * sc;
  let cx = W / 2 + evalClipProp(c, 'x', t);
  let cy = H / 2 + evalClipProp(c, 'y', t);
  if (drag && drag.clipId === c.id) (cx += drag.dx), (cy += drag.dy);
  return { x: cx - w / 2, y: cy - h / 2, w, h, opacity: evalClipProp(c, 'opacity', t) };
}

/**
 * Desenha o quadro do tempo `t` em `ctx`, cujo tamanho em pixels deve ser o do
 * projeto vezes `opts.scale` (a prévia usa CSS para encaixar o canvas na tela).
 */
/** Quem tem os pedaços refeitos do Apagar do vídeo (src/renderer/erases.ts): o quadro com eles por cima. */
export type EraseSource = (p: Project, clip: VideoClip, src: number, frame: VideoFrame) => VideoFrame;
let eraseSource: EraseSource | null = null;
export const setEraseSource = (f: EraseSource | null): void => void (eraseSource = f);

/** As mesmas opções, com o que foi apagado do vídeo já fora de cada quadro. */
export function withErased(p: Project, t: number, opts: RenderOptions): RenderOptions {
  const from = eraseSource;
  if (!from || !p.clips.some((c) => c.kind === 'video' && c.erase?.length)) return opts;
  return {
    ...opts,
    getVideoFrame: (c) => {
      const f = opts.getVideoFrame(c);
      return f && c.erase?.length ? from(p, c, opts.shownTime?.(c) ?? sourceTime(c, t), f) : f;
    },
  };
}

/**
 * As mesmas opções, com o ponto do arquivo que cada vídeo mostra de fato numa rampa de velocidade: o recorte da pessoa,
 * o que foi apagado e as camadas presas ao vídeo acompanham a imagem, não o relógio.
 */
export function withRamp(p: Project, t: number, opts: RenderOptions): RenderOptions {
  if (!transitionSpans(p).some((s) => s.type === 'speedRamp' && t >= s.t0 - 1e-9 && t < s.t1)) return opts;
  const own = opts.shownTime;
  return { ...opts, shownTime: (c) => own?.(c) ?? (rampAt(p, c, t) ? heldSourceTime(p, c, t).src : null) };
}

export function renderFrame(ctx: Ctx2D, p: Project, t: number, opts: RenderOptions): void {
  checkCanvases();
  opts = { ...withErased(p, t, withRamp(p, t, opts)), frame: { under: [{ cv: ctx.canvas as CanvasImageSource, x: opts.offset?.x ?? 0, y: opts.offset?.y ?? 0 }] } };
  p = settle(p, t, opts.shownTime, opts.dragOffset);
  const { width: W, height: H } = p.settings;
  const k = opts.scale ?? 1;
  const ox = opts.offset?.x ?? 0;
  const oy = opts.offset?.y ?? 0;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000';
  if (ox || oy) {
    // Faixas pretas: o canvas inteiro, e depois só o quadro do projeto recebe desenho.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  }
  ctx.setTransform(k, 0, 0, k, ox, oy);
  if (ox || oy) {
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
  }
  if (opts.clear) ctx.clearRect(0, 0, W, H);
  else ctx.fillRect(0, 0, W, H);
  // Um lado de transição no 3D: a cena só com ele (o vídeo continua onde a câmera o vê durante a troca).
  const side = (lc: Ctx2D, c: VideoClip) => (is3D(c) ? drawScene(lc, p, [c], t, opts, k) : drawVideo(lc, p, c, t, opts, k));
  opts.probe?.('preparo', 0);
  // (No Ver máscara e no conta-gotas, a camada escondida também passa: o painel conta com o tamanho da área dela.)
  const items = opts.keyView ? drawItemsAt(p, t) : seenItems(drawItemsAt(p, t), t);
  const behind = behindTexts(ctx, items, opts, Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k)), ox, oy);
  for (const l of items) {
    behind?.(l);
    if (l.kind === 'group') {
      drawGroup(ctx, p, l, t, opts, k, 0);
      opts.probe?.(l.cuts ? 'onda em círculo' : l.wrap ? 'grupo como peça só' : 'grupo meio transparente', l.items.length);
      continue;
    }
    if (l.kind === 'scene') {
      drawScene(ctx, p, l.clips, t, opts, k, l.hide);
      continue;
    }
    if (l.kind === 'transition') {
      const sp = l.span;
      const cw = Math.max(1, Math.round(W * k));
      const ch = Math.max(1, Math.round(H * k));
      const paint = (lc: Ctx2D, which: 'a' | 'b') => {
        lc.save();
        lc.setTransform(k, 0, 0, k, 0, 0);
        side(lc, which === 'a' ? sp.a : sp.b);
        lc.restore();
      };
      const img = opts.transition?.(sp, l.u, paint, cw, ch) ?? null;
      if (img) ctx.drawImage(img, 0, 0, W, H);
      else side(ctx, t < sp.cut ? sp.a : sp.b);
      opts.probe?.(`transição ${sp.type}`);
      continue;
    }
    if (l.kind === 'effect') {
      drawEffect(ctx, p, l.clip, t, opts, k, ox, oy);
      opts.probe?.(`efeito ${l.clip.effect.preset}`);
      continue;
    }
    drawFlat(ctx, p, l.clip, t, opts, k);
    opts.probe?.(probeKind(l.clip));
  }
  ctx.restore();
}

/**
 * Vídeo na letra e Cor transparente: guarda o quadro como está antes do primeiro texto (um texto não aparece dentro do outro) para as letras
 * mostrarem o que ele tem. Um vídeo, uma foto ou uma cena por cima vale de novo para os textos seguintes. null: nenhum
 * texto deste quadro usa.
 */
function behindTexts(ctx: Ctx2D, items: DrawItem[], opts: RenderOptions, cw: number, ch: number, ox: number, oy: number): ((l: DrawItem) => void) | null {
  const isText = (c: Clip) => c.kind === 'title' || c.kind === 'caption';
  const fills = (l: DrawItem) => leafClips([l]).some((c) => (c.kind === 'title' || c.kind === 'caption') && needsBehind(c.textFx));
  let left = hasOffscreen() ? items.filter(fills).length : 0;
  if (!left) return null;
  let fresh = false;
  return (l) => {
    if (!left) return;
    const clips = leafClips([l]);
    if (clips.some(isText)) {
      if (!fresh) {
        const { cv, g } = clean(cw, ch, 'behind');
        g.drawImage(ctx.canvas, ox, oy, cw, ch, 0, 0, cw, ch);
        opts.frame!.behind = cv;
        fresh = true;
      }
      if (fills(l)) left--;
    } else if (!clips.length || clips.some((c) => c.kind !== 'shape')) fresh = false;
  };
}

/** O que está dentro de um grupo (ou de um molde que é um grupo), no contexto já na escala do projeto. */
function drawItems(g: Ctx2D, p: Project, items: DrawItem[], t: number, opts: RenderOptions, k: number, level: number): void {
  for (const l of items) {
    if (l.kind === 'group') drawGroup(g, p, l, t, opts, k, level + 1);
    else if (l.kind === 'scene') drawScene(g, p, l.clips, t, opts, k, l.hide);
    else if (l.kind === 'clip') drawFlat(g, p, l.clip, t, opts, k);
  }
}

/**
 * Um grupo que vale como uma peça só: as camadas dele num canvas à parte, que entra no quadro de uma vez. Só com a
 * opacidade, é isso. Com o visual do grupo (`wrap`), na ordem: o que está dentro, o recorte pela forma, o efeito de
 * vídeo, a máscara e o molde, o desfoque, a luz da cena, a sombra e por fim a opacidade e a mistura.
 */
function drawGroup(to: Ctx2D, p: Project, item: GroupItem, t: number, opts: RenderOptions, k: number, level: number): void {
  if (!hasOffscreen()) return drawItems(to, p, item.items, t, opts, k, level);
  const { width: W, height: H } = p.settings;
  const cw = Math.max(1, Math.round(W * k));
  const ch = Math.max(1, Math.round(H * k));
  const w = item.wrap;
  if (!w) {
    const all = clean(cw, ch, `${item.cuts ? 'wave' : 'group'}${level}`);
    all.g.setTransform(k, 0, 0, k, 0, 0);
    inside(opts, all.cv, () => drawItems(all.g, p, item.items, t, opts, k, level));
    if (item.cuts) cutCanvas(all.g, p, item.cuts, t, opts, k);
    to.save();
    to.globalAlpha = item.opacity;
    if (item.op) to.globalCompositeOperation = item.op;
    to.drawImage(all.cv, 0, 0, W, H);
    to.restore();
    return;
  }
  const g = w.g;
  // Só uma máscara de borda dura: o recorte vai direto no quadro e as camadas são desenhadas nele, sem canvas à parte.
  const hard = hardGroupClip(p, item, w, t);
  if (hard) {
    groupClipping.hits++;
    to.save();
    to.clip(hard);
    drawItems(to, p, item.items, t, opts, k, level);
    to.restore();
    return;
  }
  // O molde primeiro: desenhar a outra camada usa canvas de rascunho que o grupo também usa.
  const matte = matteAt(p, g, t) ? matteImage(p, g, t, opts, k) : null;
  const still = (value: number) => ({ value, keyframes: [] });
  // Para o desenho à parte, o grupo é uma camada com desfoque, luz e sombra; a sombra cresce com o tamanho dele.
  const as = { kind: 'shape', id: g.id, props: { scale: still(w.sim?.k ?? 1) }, blur: g.shape.blur ?? 0, shadow: g.shadow, shadow2: g.shadow2, shadow3: g.shadow3, sceneLight: g.sceneLight } as unknown as VisualClip;
  // O rastro do grupo que é uma peça só vale para o desenho inteiro (com a máscara e o recorte andando junto): o grupo
  // é desenhado em cada instante de dentro do quadro e as camadas de dentro não fazem o rastro delas de novo.
  const leaves = g.motionBlur || shadowsOf(g).length ? leafClips(item.items) : [];
  const shots = g.motionBlur && leaves.length ? motionSamples(p, leaves, t, k, opts) : null;
  // Onde o grupo está (para a sombra dele): a caixa em volta das camadas de dentro.
  const box = shots || !leaves.length ? null : unionBox(leaves.map((c) => quadBox(p, c, t, k)));
  const inner = g.motionBlur ? { ...opts, trail: false } : opts;
  drawApart(
    to,
    p,
    as,
    t,
    k,
    blendOp(g) ?? 'source-over',
    shots,
    (lc, s) => {
      // Num instante de dentro do quadro: o grupo, as camadas e o plano da máscara daquele instante.
      const then = s && fadesOf(s.p.clips.find((c) => c.id === leaves[0].id) ?? leaves[0]).find((f) => f.id === item.id)?.wrap;
      if (s && !then) return;
      const [q, at, wr, list] = s && then ? [s.p, s.t, then, groupItemsAt(s.p, s.t, originalId(g.id), item.id)] : [p, t, w, item.items];
      const cv = lc.canvas as OffscreenCanvas;
      inside(opts, cv, () => drawItems(lc, q, list, at, inner, k, level));
      lc.save();
      lc.globalAlpha = 1;
      lc.filter = 'none';
      clipByShape(lc, cv, q, wr.g, at, inner, k, level);
      groupFx(lc, cv, q, wr.g, at, opts, k);
      groupMask(lc, q, wr, at, opts, k, cw, ch);
      if (matte) {
        lc.setTransform(1, 0, 0, 1, 0, 0);
        lc.globalCompositeOperation = matte.invert ? 'destination-out' : 'destination-in';
        lc.drawImage(matte.image, 0, 0, cw, ch);
      }
      lc.restore();
    },
    item.opacity,
    box,
  );
}

/** Para o teste de ponta a ponta comparar a imagem com e sem o recorte direto do grupo (desligado, o grupo usa o canvas à parte). */
export const groupClipping = { enabled: true, hits: 0 };

/** A camada só pinta por cima do que já está no quadro (nada nela mistura com o fundo nem lê o que está atrás). */
const paintsOver = (c: VisualClip): boolean => !blendOp(c) && !('sceneLight' in c && c.sceneLight) && !((c.kind === 'title' || c.kind === 'caption') && (c.style.neon || needsBackdrop(c.textFx) || needsBehind(c.textFx)));

/**
 * O contorno da máscara do grupo no quadro (px do projeto), quando o grupo inteiro pode ser desenhado direto no quadro
 * com esse contorno como recorte: a única coisa do visual dele é UMA máscara retangular ou oval, de borda dura, que
 * mostra o lado de dentro; a opacidade é 100%; o plano é o do quadro (não o do espaço 3D); e as camadas de dentro só
 * pintam por cima. O desenho é o mesmo do canvas à parte, a menos da linha de 1 px da borda da máscara (onde duas
 * camadas se cruzam em cima dela), e a placa de vídeo deixa de fazer quatro passadas no quadro todo por grupo.
 * null: o grupo precisa do canvas à parte.
 */
function hardGroupClip(p: Project, item: GroupItem, w: GroupWrap, t: number): Path2D | null {
  if (!groupClipping.enabled || typeof Path2D === 'undefined' || typeof DOMMatrix === 'undefined') return null;
  const g = w.g;
  if (item.opacity < 0.999 || item.op || item.cuts || w.space) return null;
  if (blendOp(g) || shadowsOf(g).length || (g.shape.blur ?? 0) > 0 || g.sceneLight || g.motionBlur || (g as Fogged).fog) return null;
  if (matteAt(p, g, t) || clipFxAt(p, g, t)) return null;
  const plain = (items: readonly DrawItem[]): boolean => items.every((l) => (l.kind === 'clip' ? paintsOver(l.clip) : l.kind === 'group' ? !l.op && plain(l.items) : false));
  if (g.group?.clipBy) return !g.mask && plain(item.items) ? chatScreen(p, g, t) : null;
  const set = masksAt(g, w.t);
  if (!set || set.cut || set.items.length !== 1) return null;
  const m = set.items[0];
  if (m.invert || (m.shape !== 'rect' && m.shape !== 'ellipse') || m.feather > 0.5 || m.outerFeather || m.edgeOffset || m.edgeLeft || m.edgeTop || m.edgeRight) return null;
  if (!plain(item.items)) return null;
  const { width: W, height: H } = p.settings;
  const [hw, hh] = [(m.w * W) / 2, (m.h * H) / 2];
  if (!(hw > 0) || !(hh > 0)) return null;
  const [cx, cy] = [m.cx * W, m.cy * H];
  const shape = new Path2D();
  if (m.shape === 'ellipse') shape.ellipse(cx, cy, hw, hh, 0, 0, Math.PI * 2);
  else shape.roundRect(cx - hw, cy - hh, hw * 2, hh * 2, m.radius * 2 * Math.min(hw, hh));
  // O plano da máscara é o quadro inteiro com o grupo parado: anda, cresce e gira com ele (como em `groupMask`).
  const s = w.sim ?? { k: 1, a: 0, x: 0, y: 0 };
  const [c, n] = [Math.cos(s.a) * s.k, Math.sin(s.a) * s.k];
  const out = new Path2D();
  out.addPath(shape, new DOMMatrix([c, n, -n, c, W / 2 + s.x, H / 2 + s.y]));
  return out;
}

/**
 * A tela da Conversa (src/core/chat.ts), que recorta pela forma do fundo dela: um retângulo liso, sem nada fora dele, é
 * o mesmo recorte direto. Os outros grupos com "Recortar pela forma" continuam pelo canvas à parte, iguais aos de antes.
 */
function chatScreen(p: Project, g: ShapeClip, t: number): Path2D | null {
  const home = p.clips.find((c) => c.id === g.parentId);
  const by = p.clips.find((c) => c.id === g.group!.clipBy);
  if (home?.kind !== 'shape' || !home.group?.chat || by?.kind !== 'shape' || isGroup(by) || !isActiveAt(by, t)) return null;
  const sh = by.shape;
  if (sh.type !== 'rect' || sh.stroke || sh.hollow || sh.blur || sh.color.length > 7 || by.anchor || by.mask || by.solid || in3D(by) || shadowsOf(by).length || matteAt(p, by, t) || by.repeat || by.motionBlur) return null;
  if (Object.entries(by.props).some(([name, a]) => (/^shape/.test(name) && a.keyframes.length > 0) || (/^stretch/.test(name) && (a.keyframes.length > 0 || a.value !== 1)))) return null;
  if (Object.entries(by.props).some(([name, a]) => name === 'opacity' && a.keyframes.some((k) => k.v !== 1))) return null;
  const { width: W, height: H } = p.settings;
  const k = evalClipProp(by, 'scale', t);
  const [w, h] = [sh.width * k, sh.height * k];
  const shape = new Path2D();
  shape.roundRect(-w / 2, -h / 2, w, h, Math.min(sh.radius * k, w / 2, h / 2));
  const a = (evalClipProp(by, 'rotZ', t) * Math.PI) / 180;
  const [c, n] = [Math.cos(a), Math.sin(a)];
  const out = new Path2D();
  out.addPath(shape, new DOMMatrix([c, n, -n, c, W / 2 + evalClipProp(by, 'x', t), H / 2 + evalClipProp(by, 'y', t)]));
  return out;
}

/** A forma `c` como um molde cheio: branca, sem contorno, sem sombra e sem transparência (só o formato dela conta). */
function silhouette(c: ShapeClip): ShapeClip {
  const { color2: _2, color3: _3, stroke: _s, strokeWidth: _w, pattern: _p, lights: _l, glass: _g, ...shape } = c.shape;
  const out = { ...c, id: `${c.id}~forma`, shape: { ...shape, color: '#ffffff', hollow: false, blur: 0 }, props: { ...c.props, opacity: { value: 1, keyframes: [] } } } as ShapeClip & { fades?: unknown; lifted?: unknown };
  for (const key of ['shadow', 'shadow2', 'shadow3', 'blend', 'matte', 'videoFx', 'sceneLight', 'motionBlur', 'solid', 'fades', 'lifted'] as const) delete (out as unknown as Record<string, unknown>)[key];
  return out;
}

/** Uma camada sozinha no canvas `g` (px do canvas): a 3D pela câmera, a plana no lugar dela. */
function drawAlone(g: Ctx2D, p: Project, c: VisualClip, t: number, opts: RenderOptions, k: number, cw: number, ch: number): void {
  g.setTransform(1, 0, 0, 1, 0, 0);
  const img = in3D(c) ? (opts.scene3d?.(sceneAt(p, t, [c as Layer3DClip], undefined, opts.dragOffset, opts.shownTime), cw, ch, sceneSource(p, t, opts, k), k) ?? null) : null;
  if (img) return void g.drawImage(img, 0, 0, cw, ch);
  g.setTransform(k, 0, 0, k, 0, 0);
  drawLayer(g, p, c, t, opts, k, false);
}

/**
 * Recortar pela forma: o que está no grupo só aparece dentro da forma escolhida (o formato dela cheio). O que a própria
 * forma tem para fora dele (o contorno, a sombra dela) continua aparecendo, por baixo.
 */
function clipByShape(lc: Ctx2D, cv: OffscreenCanvas, p: Project, g: ShapeClip, t: number, opts: RenderOptions, k: number, level: number): void {
  const by = g.group?.clipBy ? p.clips.find((c) => c.id === g.group!.clipBy) : undefined;
  if (!by || by.kind !== 'shape' || isGroup(by) || !isActiveAt(by, t)) return;
  const [cw, ch] = [cv.width, cv.height];
  const hole = clean(cw, ch, `clipby${level}`);
  drawAlone(hole.g, p, silhouette(by), t, opts, k, cw, ch);
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalCompositeOperation = 'destination-in';
  lc.drawImage(hole.cv, 0, 0);
  // A forma inteira (sem a opacidade do grupo, que vale para o conjunto), só no que passa do formato dela.
  let whole = by as VisualClip;
  while (fadesOf(whole).length && liftOuter(whole) !== whole) whole = liftOuter(whole);
  const rest = clean(cw, ch, `clipby-rest${level}`);
  rest.g.setTransform(k, 0, 0, k, 0, 0);
  if (in3D(whole)) drawScene(rest.g, p, [whole as Layer3DClip], t, opts, k);
  else drawFlat(rest.g, p, whole, t, opts, k);
  rest.g.setTransform(1, 0, 0, 1, 0, 0);
  rest.g.globalCompositeOperation = 'destination-out';
  rest.g.drawImage(hole.cv, 0, 0);
  rest.g.globalCompositeOperation = 'source-over';
  lc.globalCompositeOperation = 'destination-over';
  lc.drawImage(rest.cv, 0, 0);
  lc.globalCompositeOperation = 'source-over';
}

/** O efeito de vídeo do grupo, no quadro inteiro, só onde o grupo desenhou. */
function groupFx(lc: Ctx2D, cv: OffscreenCanvas, p: Project, g: ShapeClip, t: number, opts: RenderOptions, k: number): void {
  const e = clipFxAt(p, g, t);
  if (!e) return;
  const [cw, ch] = [cv.width, cv.height];
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalCompositeOperation = 'source-over';
  if (e.shine) drawShine(lc, e.shine, 0, 0, cw, ch, k, cw * ch);
  const img = e.frame && opts.effect ? opts.effect(e.frame, cv, 0, 0, cw, ch) : null;
  if (img) {
    // O efeito sai sem transparência: fica só onde o grupo desenhou.
    const cut = scratch(cw, ch, 'groupfx-cut');
    const cc = cut.getContext('2d')!;
    cc.setTransform(1, 0, 0, 1, 0, 0);
    cc.globalAlpha = 1;
    cc.globalCompositeOperation = 'copy';
    cc.drawImage(img, 0, 0, cw, ch);
    cc.globalCompositeOperation = 'destination-in';
    cc.drawImage(cv, 0, 0);
    cc.globalCompositeOperation = 'source-over';
    lc.globalCompositeOperation = 'copy';
    lc.drawImage(cut, 0, 0);
    lc.globalCompositeOperation = 'source-over';
  }
  if (e.osd) {
    lc.setTransform(k, 0, 0, k, 0, 0);
    drawCameraOsd(lc, p.settings.width, p.settings.height, e.osd, e.osd.mode);
  }
}

/** Uma imagem de mentira no lugar do plano do grupo 3D: a máscara dele vista pela câmera. */
const maskPlane = (id: string): ImageClip => ({ kind: 'image', id: `${id}~mascara`, trackId: '', name: '', start: 0, duration: 1e9, mediaId: '', props: {}, threeD: true }) as unknown as ImageClip;

/**
 * As máscaras do grupo no que já está desenhado em `lc`. O plano delas é o quadro inteiro com o grupo parado, e anda,
 * cresce e gira com o grupo (no 3D, inclina com ele): mexer numa camada de dentro não mexe a máscara.
 */
function groupMask(lc: Ctx2D, p: Project, w: GroupWrap, t: number, opts: RenderOptions, k: number, cw: number, ch: number): void {
  const set = masksAt(w.g, w.t);
  if (!set) return;
  const { width: W, height: H } = p.settings;
  const m = maskImage(set, W, H, k);
  if (!m) return;
  lc.globalCompositeOperation = set.cut ? 'destination-out' : 'destination-in';
  const live = w.space ? p.clips.find((c) => c.id === originalId(w.g.id)) : undefined;
  if (live && is3D(live) && opts.scene3d) {
    const scene: Scene3D = { project: p, width: W, height: H, time: t, camera: cameraAt(p, t), nodes: [{ clip: maskPlane(w.g.id) as unknown as Layer3DClip, world: worldMatrix(p, live as Layer3DClip, t, opts.shownTime), opacity: 1 }] };
    const img = opts.scene3d(scene, cw, ch, () => ({ image: m.image, width: W, height: H }), k);
    lc.setTransform(1, 0, 0, 1, 0, 0);
    if (img) lc.drawImage(img, 0, 0, cw, ch);
    else if (!set.cut) lc.clearRect(0, 0, cw, ch);
  } else {
    const s = w.sim ?? { k: 1, a: 0, x: 0, y: 0 };
    const [c, n] = [Math.cos(s.a) * s.k, Math.sin(s.a) * s.k];
    lc.setTransform(k, 0, 0, k, 0, 0);
    lc.translate(W / 2, H / 2);
    lc.transform(c, n, -n, c, s.x, s.y);
    lc.drawImage(m.image, -W / 2, -H / 2, W, H);
  }
  lc.globalCompositeOperation = 'source-over';
}

/** O tipo da camada plana para o registro da exportação: o que ela é e o que a faz custar mais. */
function probeKind(c: Clip): string {
  const extra = [softClip(c) || blendOp(c) ? 'à parte' : '', (c as { matte?: unknown }).matte ? 'com recorte' : '', (c as { mask?: unknown }).mask ? 'com máscara' : ''].filter(Boolean);
  return [c.kind, ...extra].join(' ');
}

/**
 * Um efeito de vídeo: tudo o que já foi desenhado no quadro passa pelo efeito (gancho `effect`) e volta no lugar; os
 * letreiros da câmera vêm por cima, no contexto na escala do projeto.
 */
function drawEffect(ctx: Ctx2D, p: Project, c: EffectClip, t: number, opts: RenderOptions, k: number, ox: number, oy: number): void {
  const { width: W, height: H } = p.settings;
  const view = opts.keyView?.id === c.id ? opts.keyView : null;
  const viewShine = view ? shineOf(c.effect) : null;
  if (view && viewShine) {
    // Ver máscara do brilho por fora: a área no quadro todo (o que já foi desenhado embaixo).
    if (view.mode === 'plain') return;
    const cw = Math.min(ctx.canvas.width - ox, Math.max(1, Math.round(W * k)));
    const ch = Math.min(ctx.canvas.height - oy, Math.max(1, Math.round(H * k)));
    drawKeyView(ctx, viewShine, view, ox, oy, cw, ch, k, cw, ch);
    return;
  }
  const e = effectAt(p, c, t);
  if (!e) return;
  if (e.shine) {
    // Brilho por fora: a faixa passa em tudo o que já está no quadro (ou só na cor escolhida).
    const cw = Math.min(ctx.canvas.width - ox, Math.max(1, Math.round(W * k)));
    const ch = Math.min(ctx.canvas.height - oy, Math.max(1, Math.round(H * k)));
    drawShine(ctx, e.shine, ox, oy, cw, ch, k, cw * ch);
  }
  if (e.frame && opts.effect) {
    const cw = Math.max(1, Math.round(W * k));
    const ch = Math.max(1, Math.round(H * k));
    const img = opts.effect(e.frame, ctx.canvas, ox, oy, cw, ch);
    if (img) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, ox, oy);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      // O efeito sai sem transparência: cobre o quadro inteiro.
      ctx.drawImage(img, 0, 0, cw, ch);
      ctx.restore();
    }
  }
  if (e.osd) drawCameraOsd(ctx, W, H, e.osd, e.osd.mode);
}

/** Um vídeo no quadro (com posição, escala, opacidade, cor, máscara e o efeito de dentro), no contexto já na escala do projeto. */
function drawVideo(ctx: Ctx2D, p: Project, c: VideoClip, t: number, opts: RenderOptions, k: number): void {
  const plain = (lc: Ctx2D) => {
    if (drawMasked(lc, p, c, t, opts, k, (mc) => drawVideoBare(mc, p, c, t, opts, k))) return;
    drawVideoBare(lc, p, c, t, opts, k);
  };
  if (drawWithClipFx(ctx, p, c, t, opts, k, plain)) return;
  plain(ctx);
}

function drawVideoBare(ctx: Ctx2D, p: Project, c: VideoClip, t: number, opts: RenderOptions, k: number): void {
  const f = opts.getVideoFrame(c);
  if (!f || !f.width || !f.height) return;
  const r = videoRect(p, c, f, t, opts.dragOffset);
  if (r.opacity <= 0) return;
  let img = f.image;
  if (opts.colorize && hasColor(c, p)) {
    const sz = colorSize(r, f, k);
    img = opts.colorize(p, c, f, t, sz.w, sz.h) ?? img;
  }
  ctx.save();
  turnAbout(ctx, r.x + r.w / 2, r.y + r.h / 2, flatTurn(c, t));
  flipAbout(ctx, r.x + r.w / 2, r.y + r.h / 2, c);
  ctx.globalAlpha = Math.min(1, r.opacity);
  const q = f.crop;
  if (q) ctx.drawImage(img, r.x + r.w * q.x, r.y + r.h * q.y, r.w * q.w, r.h * q.h);
  else ctx.drawImage(img, r.x, r.y, r.w, r.h);
  ctx.restore();
}

/**
 * Tamanho do plano de uma camada (pixels do projeto, sem a escala animável): o vídeo encaixado, a imagem, a caixa do
 * texto ou a forma. null: ainda sem quadro ou imagem.
 */
export function planeSize(
  ctx: Ctx2D,
  p: Project,
  c: VisualClip,
  t: number,
  frames: (c: VideoClip) => VideoFrame | null,
  images?: (c: ImageClip) => VideoFrame | null,
): { w: number; h: number } | null {
  if (c.kind === 'video') {
    const f = frames(c);
    return f && f.width && f.height ? videoFit(p, f) : null;
  }
  if (c.kind === 'image') {
    const f = images?.(c);
    return f && f.width && f.height ? imageFit(p, f, c.fit) : null;
  }
  if (c.kind === 'shape') return { w: c.shape.width, h: c.shape.height };
  const L = layoutText(ctx, p, c, t);
  return { w: L.width + c.style.fontSize * 0.9, h: L.height + c.style.fontSize * 0.4 };
}

/** O ponto da tela está em cima do traço de uma linha (com folga: uma linha fina também se pega)? */
function nearLine(p: Project, c: ShapeClip, t: number, x: number, y: number): boolean {
  const r = shapeRect(p, c, t);
  const sc = Math.max(1e-6, r.w / r.ex / Math.max(1e-6, c.shape.width));
  const [cx, cy] = [r.x + r.w / 2, r.y + r.h / 2];
  const q = unturn(x, y, cx, cy, flatTurn(c, t));
  const [px, py] = [(q.x - cx) / sc / Math.max(1e-6, r.ex), (q.y - cy) / sc / Math.max(1e-6, r.ey)];
  const reach = (c.shape.strokeWidth ?? 0) / 2 + Math.max(10, p.settings.height / 120) / sc;
  return shapePolys(c.shape, sc).some((l) =>
    l.pts.some((b, i) => {
      if (!i) return false;
      const a = l.pts[i - 1];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const u = Math.min(1, Math.max(0, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(px - a[0] - dx * u, py - a[1] - dy * u) <= reach;
    }),
  );
}

/** Clipe visual sob o ponto (pixels do projeto), do topo para o fundo. Uma camada 3D vale onde a câmera a mostra. */
export function hitTest(
  ctx: Ctx2D,
  p: Project,
  t: number,
  x: number,
  y: number,
  frames: (c: VideoClip) => VideoFrame | null,
  images?: (c: ImageClip) => VideoFrame | null,
): Clip | null {
  return hitTestAll(ctx, p, t, x, y, frames, images, true)[0] ?? null;
}

/** Todos os clipes visuais sob o ponto, do topo para o fundo (`first`: para no primeiro). */
export function hitTestAll(
  ctx: Ctx2D,
  p: Project,
  t: number,
  x: number,
  y: number,
  frames: (c: VideoClip) => VideoFrame | null,
  images?: (c: ImageClip) => VideoFrame | null,
  first = false,
): Clip[] {
  const hits: Clip[] = [];
  const real = p;
  p = settle(p, t);
  const hit = (c: Clip) => {
    const own = real === p ? c : findClip(real, originalId(c.id))!;
    if (!hits.includes(own)) hits.push(own);
    return first;
  };
  const clips = visibleClipsAt(p, t).reverse();
  const { width: W, height: H } = p.settings;
  let cam: ReturnType<typeof cameraAt> | undefined;
  for (const c of clips) {
    // A textura de papel cobre o quadro, mas não é dela que a pessoa quer mexer ao clicar (ela se escolhe pela barra).
    if (c.kind === 'shape' && c.shape.pattern?.type === 'paper' && /^#[0-9a-f]{6}00$/i.test(c.shape.color)) continue;
    if (in3D(c)) {
      const sz = planeSize(ctx, p, c, t, frames, images);
      if (!sz) continue;
      cam ??= cameraAt(p, t);
      const q = projectedQuad(cam, W, H, planeMatrix(p, c as Layer3DClip, t), sz.w, sz.h);
      if (q && insideQuad(q, x, y) && hit(c)) break;
      continue;
    }
    // Camada girada: o ponto entra no espaço dela (sem o giro) e o teste é o do retângulo de sempre.
    const inside = (r: { x: number; y: number; w: number; h: number }) => {
      const q = unturn(x, y, r.x + r.w / 2, r.y + r.h / 2, flatTurn(c, t));
      return q.x >= r.x && q.x <= r.x + r.w && q.y >= r.y && q.y <= r.y + r.h;
    };
    if (c.kind === 'video' || c.kind === 'image') {
      const f = c.kind === 'video' ? frames(c) : images?.(c);
      if (!f) continue;
      if (inside(c.kind === 'video' ? videoRect(p, c, f, t) : imageRect(p, c, f, t)) && hit(c)) break;
    } else if (c.kind === 'shape') {
      if (!(c.shape.type === 'path' && c.shape.hollow ? nearLine(p, c, t, x, y) : inside(shapeRect(p, c, t)))) continue;
      // Num personagem, só o recorte mesmo: numa cena cheia, a caixa de um braço cobre a pessoa de trás.
      if (c.shape.type === 'path' && c.shape.d && !c.shape.hollow && figureOf(p, c)) {
        const r = shapeRect(p, c, t);
        const q = unturn(x, y, r.x + r.w / 2, r.y + r.h / 2, flatTurn(c, t));
        const polys = flattenPath(c.shape.d, 2);
        const [bx, by, bw, bh] = polyBox(polys);
        if (!polys.some((s) => inPolygon(bx + ((q.x - r.x) / (r.w || 1)) * bw, by + ((q.y - r.y) / (r.h || 1)) * bh, s.pts))) continue;
      }
      if (hit(c)) break;
    } else {
      const L = layoutText(ctx, p, c, t);
      const [hw, hh] = textHalf(c, L);
      if (inside({ x: L.cx - hw, y: L.cy - hh, w: hw * 2, h: hh * 2 }) && hit(c)) break;
    }
  }
  return hits;
}

/**
 * O "fundo" da prévia: o vídeo da linha de baixo da faixa Vídeo, ou vídeo/imagem que cobre o quadro inteiro sem giro.
 * Com zoom, arrastar em cima dele move a imagem aproximada (a pessoa quer ver um detalhe, não tirar o vídeo do lugar).
 */
export function isBackdrop(
  p: Project,
  c: Clip,
  t: number,
  frames: (c: VideoClip) => VideoFrame | null,
  images?: (c: ImageClip) => VideoFrame | null,
): boolean {
  if ((c.kind !== 'video' && c.kind !== 'image') || in3D(c)) return false;
  if (c.kind === 'video' && (c.row ?? 0) === 0) return true;
  if (Math.abs(flatTurn(c, t)) % 360 > 0.01) return false;
  const f = c.kind === 'video' ? frames(c) : images?.(c);
  if (!f || !f.width || !f.height) return false;
  const r = c.kind === 'video' ? videoRect(p, c, f, t) : imageRect(p, c, f, t);
  const { width: W, height: H } = p.settings;
  return r.x <= 1 && r.y <= 1 && r.x + r.w >= W - 1 && r.y + r.h >= H - 1;
}
