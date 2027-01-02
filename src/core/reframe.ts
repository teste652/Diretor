// Trocar o formato de um projeto que já tem coisas (16:9 do YouTube para 9:16 de Shorts e Reels, 1:1, 4:5 e de
// volta): o quadro muda de tamanho e o que está nele é reenquadrado para o vídeo continuar parecendo o mesmo.
// - O vídeo principal, a foto de fundo e os fundos prontos (o que ocupa o quadro todo, ou um lado inteiro dele)
//   continuam ocupando o quadro: Preencher cobre o quadro novo (cortando as sobras, sem faixa preta) e Ajustar
//   mostra o vídeo inteiro (com faixas). O zoom que já existia (1,2× de um punch) continua por cima.
// - O resto (logo, vídeo pequeno no canto, títulos, formas) fica do mesmo tamanho em relação ao lado menor do
//   quadro e no mesmo lugar: perto de uma borda continua preso nela, no meio fica no meio, e o que entra de fora
//   do quadro continua entrando de fora.
// - A legenda acompanha a altura. Levar textos para a área livre do celular é com a tela (src/renderer/formatChange.ts),
//   que mede o texto de verdade.

import { figureInfo } from './figureInfo';
import { isBackdrop } from './figures';
import { type ClipPin, groupOf } from './attach';
import { scaleGlass } from './glass';
import { scaleRim } from './rim';
import { chatHalf } from './chat';
import { chatInfo } from './chatInfo';
import { videoPlace } from './glue';
import { normalizeLayerBlur, normalizeSceneLight } from './sceneLight';
import { type AnimProp, type CaptionClip, type Clip, type ImageClip, type ImageFit, type MediaItem, type Project, type ShapeClip, type TitleClip, type VideoClip, findClip, growSide, STROKE_MAX, SHAPE_SIZE_MAX, PATTERN_SIZE_MAX, PATTERN_MOVE_MAX } from './model';
import { type LayerExtras, normalizeRepeat, normalizeShadow, SHADOW_KEYS } from './layerExtras';
import { LOOK_PROPS } from './look';
import { propDef } from './properties';
import { toTimeline } from './speed';
import { boxPad, scaleBox } from './textBox';
import { FONT_SIZE_MAX, normalizeFit } from './textFit';

/** Como o vídeo e as fotos de tela cheia entram no formato novo: Preencher (cobre, corta as sobras) ou Ajustar (inteiros). */
export type ReframeFit = 'fill' | 'fit';
export const REFRAME_FITS: ReframeFit[] = ['fill', 'fit'];

/** Ocupa o quadro (ou um lado inteiro dele) a partir de 98%: um vídeo encaixado, uma foto de fundo. */
const FULL = 0.98;
/** A menos de 15% da borda, a camada fica presa a ela (um logo no canto continua no canto). */
const EDGE = 0.15;
/** Até 2% do meio conta como no meio (e a folga mínima da borda, no formato novo). */
const MID = 0.02;

const round1 = (v: number) => Math.round(v * 10) / 10;
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** Os valores de uma propriedade (o fixo ou os pontos). */
function valuesOf(ap: AnimProp | undefined, def: number): number[] {
  if (!ap) return [def];
  return ap.keyframes.length ? ap.keyframes.map((k) => k.v) : [ap.value];
}

/** O valor "de repouso": o fixo, ou a mediana de cima dos pontos (num pop 0 → 1,1 → 1, o 1; num 1 → 1,3, o 1,3). */
function restOf(ap: AnimProp | undefined, def: number): number {
  const vs = valuesOf(ap, def).slice().sort((a, b) => a - b);
  return vs[Math.floor(vs.length / 2)];
}

/** Muda o valor fixo e todos os pontos de uma propriedade (no limite dela), criando-a se o padrão mudar. */
function mapProp(c: Clip, name: string, fn: (v: number) => number, round: (v: number) => number = round1): void {
  const d = propDef(name);
  if (!d) return;
  const fit = (v: number) => {
    const r = round(Math.min(d.max, Math.max(d.min, fn(v))));
    return Object.is(r, -0) ? 0 : r;
  };
  const ap = c.props[name];
  if (!ap) {
    const v = fit(d.default);
    if (v !== d.default) c.props[name] = { value: v, keyframes: [] };
    return;
  }
  ap.value = fit(ap.value);
  for (const k of ap.keyframes) k.v = fit(k.v);
}

/**
 * Onde fica, no formato novo, uma camada que não ocupa o quadro: `v` é o centro dela a partir do meio do quadro (num
 * eixo de tamanho `S`, que vira `S2`), `h` é a metade do tamanho dela e `u` quanto as coisas crescem.
 */
export function placeAxis(v: number, h: number, S: number, S2: number, u: number): number {
  const a = Math.abs(v);
  const sign = v < 0 ? -1 : 1;
  const h2 = h * u;
  if (a <= S * MID) return v * (S2 / S);
  // Toda fora do quadro (o começo de uma entrada pela borda): continua toda fora, à mesma distância.
  if (a - h >= S / 2) return sign * Math.max(a * (S2 / S), S2 / 2 + h2 + (a - h - S / 2) * u);
  const margin = S / 2 - a - h;
  // Perto da borda (ou passando dela): mantém a distância até essa borda.
  if (margin < S * EDGE) return sign * Math.max(0, S2 / 2 - h2 - margin * u);
  // No meio: o mesmo lugar em proporção, sem sair do quadro.
  return sign * Math.min(a * (S2 / S), Math.max(0, S2 / 2 - h2 - S2 * MID));
}

/** Tamanho em que a mídia entra no quadro (sem a escala): encaixada, cobrindo e a do encaixe dela. */
function mediaK(W: number, H: number, m: { width: number; height: number }, fit: ImageFit | 'video') {
  const fitK = Math.min(W / m.width, H / m.height);
  const coverK = Math.max(W / m.width, H / m.height);
  const base = fit === 'video' || fit === 'fit' ? fitK : fit === 'fill' ? coverK : Math.min(1, fitK);
  return { fitK, coverK, base };
}

/** Camada parada na tela (sem giro e sem 3D): dá para garantir que ela cubra o quadro. */
const flat = (c: Clip): boolean => !(c as { threeD?: boolean }).threeD && valuesOf(c.props.rotZ, 0).every((v) => v === 0);

function reframeMedia(c: VideoClip | ImageClip, m: MediaItem, W: number, H: number, W2: number, H2: number, u: number, fit: ReframeFit): void {
  const kindFit: ImageFit | 'video' = c.kind === 'video' ? 'video' : (c.fit ?? 'original');
  const old = mediaK(W, H, m, kindFit);
  const sRest = restOf(c.props.scale, 1);
  const k = old.base * sRest;
  if (!(k > 0)) return;
  if (k >= old.fitK * FULL) {
    // Ocupa o quadro (ou um lado inteiro): continua ocupando, coberto ou inteiro, com o zoom que tinha a mais.
    if (c.kind === 'image') c.fit = fit;
    const neu = mediaK(W2, H2, m, c.kind === 'video' ? 'video' : fit);
    const target = (fit === 'fill' ? neu.coverK : neu.fitK) * Math.max(1, k / old.coverK);
    const scaleBy = target / (neu.base * sRest);
    const moveBy = target / k;
    mapProp(c, 'scale', (v) => v * scaleBy, round4);
    // O mesmo ponto da imagem continua no meio do quadro.
    const oldLim = { x: Math.max(0, (m.width * k - W) / 2), y: Math.max(0, (m.height * k - H) / 2) };
    const lim = { x: Math.max(0, (m.width * target - W2) / 2), y: Math.max(0, (m.height * target - H2) / 2) };
    const cover = fit === 'fill' && flat(c);
    for (const ax of ['x', 'y'] as const)
      mapProp(c, ax, (v) => {
        const nv = v * moveBy;
        // Cobria o quadro: continua cobrindo (sem mostrar a borda preta no lado que encolheu).
        return cover && Math.abs(v) <= oldLim[ax] + 0.5 ? Math.max(-lim[ax], Math.min(lim[ax], nv)) : nv;
      });
    return;
  }
  // Logo, foto pequena, vídeo no canto: o mesmo tamanho em relação ao lado menor, no mesmo lugar.
  const neu = mediaK(W2, H2, m, kindFit);
  const scaleBy = (u * old.base) / neu.base;
  mapProp(c, 'scale', (v) => v * scaleBy, round4);
  mapProp(c, 'x', (v) => placeAxis(v, (m.width * k) / 2, W, W2, u));
  mapProp(c, 'y', (v) => placeAxis(v, (m.height * k) / 2, H, H2, u));
}

/** Os keyframes do visual que são medidas em px crescem com o resto (cor, % e graus ficam). */
function scaleLook(c: Clip, u: number): void {
  for (const d of LOOK_PROPS) if (!d.rgb && d.unit === 'px') mapProp(c, d.name, (v) => Math.min(d.max, Math.max(d.min, v * u)));
}

/** Sombra e cópias: distâncias em px. */
function scaleExtras(c: Clip, u: number): void {
  if (u === 1) return;
  scaleLook(c, u);
  for (const k of SHADOW_KEYS) {
    const sh = (c as LayerExtras)[k];
    if (sh) (c as LayerExtras)[k] = normalizeShadow({ x: sh.x * u, y: sh.y * u, blur: sh.blur * u, spread: sh.spread * u }, sh)!;
  }
  if ('repeat' in c && c.repeat) c.repeat = normalizeRepeat({ x: c.repeat.x * u, y: c.repeat.y * u, radius: c.repeat.radius * u, scatter: c.repeat.scatter * u }, c.repeat)!;
}

function reframeShape(c: ShapeClip, W: number, H: number, W2: number, H2: number, u: number): void {
  const s = c.shape;
  const sRest = restOf(c.props.scale, 1);
  // Um lado que atravessa o quadro (o fundo, uma faixa de lado a lado) estica com ele; o outro segue o lado menor.
  // O teclado de celular cresce inteiro, sem esticar as teclas.
  const spanX = !s.keyboard && s.width * sRest >= W * FULL;
  const spanY = s.height * sRest >= H * FULL;
  const hw = (s.width * sRest) / 2;
  const hh = (s.height * sRest) / 2;
  const size = (v: number) => Math.min(SHAPE_SIZE_MAX, Math.max(1, Math.round(v)));
  s.width = size(s.width * (spanX ? W2 / W : u));
  s.height = size(s.height * (spanY ? H2 / H : u));
  s.radius = Math.min(Math.round(s.radius * u), Math.floor(Math.min(s.width, s.height) / 2));
  if (s.strokeWidth) s.strokeWidth = Math.min(200, round1(s.strokeWidth * u));
  for (const k of ['dash', 'gap', 'dashMove'] as const) if (s[k]) s[k] = round1(s[k]! * u);
  if (s.blur) s.blur = Math.min(400, round1(s.blur * u));
  if (s.glass) s.glass = scaleGlass(s.glass, u);
  if (s.rim) s.rim = scaleRim(s.rim, u);
  if (s.pattern) {
    const pt = s.pattern;
    if (pt.size !== undefined) pt.size = Math.min(PATTERN_SIZE_MAX, round1(pt.size * u));
    if (pt.width !== undefined) pt.width = Math.min(400, Math.max(0.5, round1(pt.width * u)));
    if (pt.moveX) pt.moveX = Math.max(-PATTERN_MOVE_MAX, Math.min(PATTERN_MOVE_MAX, round1(pt.moveX * u)));
    if (pt.moveY) pt.moveY = Math.max(-PATTERN_MOVE_MAX, Math.min(PATTERN_MOVE_MAX, round1(pt.moveY * u)));
  }
  mapProp(c, 'x', (v) => (spanX ? v * (W2 / W) : placeAxis(v, hw, W, W2, u)));
  mapProp(c, 'y', (v) => (spanY ? v * (H2 / H) : placeAxis(v, hh, H, H2, u)));
}

/**
 * Uma conversa cresce ou encolhe inteira, pelo grupo dela, para ocupar no quadro novo o que ocupava no de antes: o que
 * está dentro fica como foi montado, e mudar uma mensagem depois continua batendo com o resto.
 */
function reframeChat(c: ShapeClip, W: number, H: number, W2: number, H2: number): void {
  const chat = chatInfo(c)!;
  const half = (w: number, h: number) => chatHalf({ ...chat, place: { ...chat.place, w, h } });
  const grow = half(W2, H2).w / half(W, H).w;
  const own = chatHalf(chat);
  const sRest = restOf(c.props.scale, 1);
  const { x, y } = c.group!;
  mapProp(c, 'scale', (v) => v * grow, round4);
  mapProp(c, 'x', (v) => placeAxis(v + x, own.w * sRest, W, W2, grow) - x);
  mapProp(c, 'y', (v) => placeAxis(v + y, own.h * sRest, H, H2, grow) - y);
}

/** Uma figura também muda inteira, pelo ponto em que se apoia: as juntas e os movimentos dela ficam como estão. */
function reframeFigure(c: ShapeClip, W: number, H: number, W2: number, H2: number, u: number): void {
  // O cenário continua cobrindo o quadro; quem está nele fica no mesmo lugar em proporção.
  const grow = isBackdrop(c.group!.figure!.id) ? Math.max(W2 / W, H2 / H) : u;
  const { x, y } = c.group!;
  mapProp(c, 'scale', (v) => v * grow, round4);
  mapProp(c, 'x', (v) => (v + x) * (W2 / W) - x);
  mapProp(c, 'y', (v) => (v + y) * (H2 / H) - y);
}

/** Letra, contorno e espaço entre letras do tamanho novo. */
function scaleStyle(c: TitleClip | CaptionClip, u: number): void {
  if (u === 1) return;
  const st = c.style;
  st.fontSize = Math.min(FONT_SIZE_MAX, Math.max(6, round1(st.fontSize * u)));
  if (st.fit) st.fit = normalizeFit({ ...st.fit, ...(st.fit.px ? { w: st.fit.w * u } : {}), ...(st.fit.h ? { h: st.fit.h * u } : {}) });
  if (st.strokeWidth) st.strokeWidth = Math.min(STROKE_MAX, round1(st.strokeWidth * u));
  if (st.stroke2Width) st.stroke2Width = Math.min(STROKE_MAX, round1(st.stroke2Width * u));
  if (st.letterSpacing) st.letterSpacing = round1(st.letterSpacing * u);
  if (st.wordSpacing) st.wordSpacing = round1(st.wordSpacing * u);
  if (st.box) st.box = scaleBox(st.box, u);
  const caret = c.textFx?.in?.cursor;
  if (caret?.width) c.textFx = { ...c.textFx, in: { ...c.textFx!.in!, cursor: { ...caret, width: round1(caret.width * u) } } };
}

/**
 * A caixa de um título sem medir a fonte (a tela mede de verdade depois): cada letra com uns 55% da altura, as linhas
 * quebrando em 90% da largura do quadro.
 */
export function roughTextBox(c: TitleClip, W: number): { w: number; h: number } {
  const fs = c.style.fontSize;
  const each = fs * 0.55 + (c.style.letterSpacing ?? 0);
  const b = c.style.box;
  const [padX, padY] = boxPad(c.style);
  // Na linha só, a largura máxima da caixa ainda quebra o texto.
  const oneLine = c.style.wrap === false && !b?.maxWidth;
  const maxW = Math.max(fs, Math.min(c.style.wrap === false ? Infinity : W * 0.9, b?.maxWidth ? b.maxWidth - padX * 2 : Infinity));
  let w = 0;
  let lines = 0;
  for (const line of c.text.split('\n')) {
    const lw = Math.max(fs * 0.3, Array.from(line).length * each + (line.split(' ').length - 1) * (c.style.wordSpacing ?? 0));
    if (oneLine) {
      w = Math.max(w, lw);
      lines += 1;
    } else {
      w = Math.max(w, Math.min(lw, maxW));
      lines += Math.max(1, Math.ceil(lw / maxW));
    }
  }
  const h = lines * fs * (c.style.lineHeight ?? 1.2);
  return b ? { w: Math.max(b.minWidth ?? 0, w + padX * 2), h: Math.max(b.minHeight ?? 0, h + padY * 2 + (b.head ?? 0)) } : { w, h };
}

function reframeTitle(c: TitleClip, W: number, H: number, W2: number, H2: number, u: number): void {
  const sRest = restOf(c.props.scale, 1);
  const box = roughTextBox(c, W);
  const hw = (box.w * sRest) / 2;
  const hh = (box.h * sRest) / 2;
  scaleStyle(c, u);
  // Com a âncora, a Posição X é a borda do texto: o meio dele fica meia largura para dentro.
  const [side, rise] = (growSide(c) ?? [0, 0]).map((v) => v * 2);
  mapProp(c, 'x', (v) => placeAxis(v + side * hw, hw, W, W2, u) - side * hw * u);
  mapProp(c, 'y', (v) => placeAxis(v + rise * hh, hh, H, H2, u) - rise * hh * u);
}

/**
 * Muda o formato do projeto `p` (já uma cópia) para `width`×`height` e reenquadra o que está nele. O FPS não muda, e o
 * formato fica como escolha da pessoa (o primeiro vídeo importado não o troca mais).
 */
export function reframeProject(p: Project, width: number, height: number, fit: ReframeFit = 'fill'): void {
  const { width: W, height: H } = p.settings;
  p.settings = { ...p.settings, width, height };
  p.formatChosen = true;
  if (W === width && H === height) return;
  const u = Math.min(width, height) / Math.min(W, H);
  const media = new Map(p.media.map((m) => [m.id, m]));
  const pins = pinnedHomes({ ...p, settings: { ...p.settings, width: W, height: H } });
  const inChat = (c: Clip): boolean => {
    for (let g = groupOf(p, c), n = 0; g && n < 50; g = groupOf(p, g), n++) if (chatInfo(g) || figureInfo(g)) return true;
    return false;
  };
  for (const c of p.clips) {
    // Foto ou vídeo preso a outra camada: o encaixe no quadro muda com o formato, o tamanho dele junto dela não.
    if ((c as { parentId?: string }).parentId && (c.kind === 'video' || c.kind === 'image')) {
      const m = media.get(c.mediaId);
      if (m && m.width > 0 && m.height > 0) {
        const kind = c.kind === 'video' ? 'video' : (c.fit ?? 'original');
        const by = mediaK(W, H, m, kind).base / mediaK(width, height, m, kind).base;
        if (by !== 1) mapProp(c, 'scale', (v) => v * by, round4);
      }
    }
    if (inChat(c)) continue;
    // O desfoque da camada e o da luz da cena são em px: crescem com o resto.
    if ('blur' in c && c.blur) c.blur = normalizeLayerBlur(c.blur * u);
    if ('sceneLight' in c && c.sceneLight) c.sceneLight = normalizeSceneLight({ radius: c.sceneLight.radius * u }, c.sceneLight)!;
    scaleExtras(c, u);
    // Quem segue outra camada anda e cresce com ela: a posição dele é a partir dela.
    if ((c as { parentId?: string }).parentId) continue;
    if (c.kind === 'video' || c.kind === 'image') {
      const m = media.get(c.mediaId);
      if (m && m.width > 0 && m.height > 0) reframeMedia(c, m, W, H, width, height, u, fit);
    } else if (c.kind === 'shape' && chatInfo(c)) reframeChat(c, W, H, width, height);
    else if (c.kind === 'shape' && figureInfo(c)) reframeFigure(c, W, H, width, height, u);
    else if (c.kind === 'shape') reframeShape(c, W, H, width, height, u);
    else if (c.kind === 'title') reframeTitle(c, W, H, width, height, u);
    else if (c.kind === 'caption') {
      // A legenda fica presa embaixo: a Posição Y (a partir da posição normal dela) acompanha a altura.
      scaleStyle(c, u);
      mapProp(c, 'y', (v) => v * (height / H));
    }
  }
  for (const fix of pins) fix(p);
}

/**
 * Camadas presas no vídeo: elas guardam como ele estava na tela quando foram presas. No formato novo ele tem outro
 * tamanho e outro lugar, e a lembrança muda igual (senão a camada pularia). Chamar antes de mudar; o resultado, depois.
 */
function pinnedHomes(p: Project): ((next: Project) => void)[] {
  return p.clips.flatMap((c) => {
    const pin = (c as { pin?: ClipPin }).pin;
    const v = pin && findClip(p, pin.videoId);
    if (!pin || v?.kind !== 'video') return [];
    const at = Math.min(v.start + v.duration, Math.max(v.start, toTimeline(v, pin.ref)));
    const was = videoPlace(p, v, at);
    if (!was) return [];
    return [
      (next: Project) => {
        const now = videoPlace(next, findClip(next, v.id) as VideoClip, at);
        if (!now) return;
        const k = now.w / was.w;
        const h = pin.home;
        (c as { pin?: ClipPin }).pin = { ...pin, home: { ...h, w: h.w * k, x: now.x + (h.x - was.x) * k, y: now.y + (h.y - was.y) * k } };
      },
    ];
  });
}
