// Área livre do vídeo em pé (Reels, Shorts e TikTok): embaixo ficam o nome da conta, a descrição e as hashtags; à
// direita, os botões de curtir, comentar e compartilhar; no alto, as abas do app. Texto, legenda, logo ou vídeo
// pequeno ali fica tampado. Ao trocar o projeto para 9:16, o Diretor tira essas camadas dessas áreas: sobe ou desce
// o que está na faixa de cima ou de baixo, e puxa para a esquerda (diminuindo, se não couber) o que fica embaixo dos
// botões. O vídeo principal, as fotos de fundo e os fundos prontos (o que atravessa o quadro) não mudam.

import { outerOf, settled } from './attach';
import { CAPTION_TALL_BASE } from './captions';
import { coveredBy, fitTransform, type FramePlace, type Platform, SAFE_MARGIN, SAFE_ZONE_ALL, SAFE_ZONES, type SafeZone, safeShift } from './exportSettings';
import { type Clip, type Project, type VisualClip } from './model';
import { matteSources } from './mask';
import type { Op } from './operations';
import { evalClipProp, propDef } from './properties';
import { imageRect, layoutText, shapeRect, shownSize, videoRect } from './render';

export { SAFE_ZONE_ALL };

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Vídeo em pé de rede (9:16, ou mais alto): o formato que tem a interface por cima. */
export const isTallFormat = (width: number, height: number): boolean => height / width >= 1.6;

/** Atravessa o quadro (98% da largura ou da altura): é fundo ou o vídeo principal, não uma camada para mover. */
const SPAN = 0.98;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A camada é molde de outra (track matte): ela some da imagem. O vídeo do "Atrás da pessoa" continua aparecendo. */
const isMatteSource = (p: Project, id: string) => matteSources(p).has(id);

/** A caixa (px do projeto) de uma camada no instante `t`, com o giro na tela; null: sem tamanho ou invisível. */
function layerBox(ctx: Ctx2D, p: Project, c: VisualClip, t: number): Box | null {
  ({ p, c } = settled(p, c, t));
  let cx: number;
  let cy: number;
  let hw: number;
  let hh: number;
  if (c.kind === 'title' || c.kind === 'caption') {
    const L = layoutText(ctx, p, c, t);
    if (L.opacity <= 0.05 || L.scale <= 0) return null;
    cx = L.cx;
    cy = L.cy;
    const [w, h] = shownSize(L);
    hw = (w * L.scale * (L.stretch?.[0] ?? 1)) / 2;
    hh = (h * L.scale * (L.stretch?.[1] ?? 1)) / 2;
  } else {
    let r: { x: number; y: number; w: number; h: number; opacity: number };
    if (c.kind === 'shape') r = shapeRect(p, c, t);
    else {
      const m = p.media.find((x) => x.id === c.mediaId);
      if (!m || !(m.width > 0 && m.height > 0)) return null;
      r = c.kind === 'video' ? videoRect(p, c, m, t) : imageRect(p, c, m, t);
    }
    if (r.opacity <= 0.05 || r.w <= 0 || r.h <= 0) return null;
    cx = r.x + r.w / 2;
    cy = r.y + r.h / 2;
    hw = r.w / 2;
    hh = r.h / 2;
  }
  const a = (c.kind === 'caption' ? 0 : evalClipProp(c, 'rotZ', t) * Math.PI) / 180;
  const ex = hw * Math.abs(Math.cos(a)) + hh * Math.abs(Math.sin(a));
  const ey = hw * Math.abs(Math.sin(a)) + hh * Math.abs(Math.cos(a));
  return { x0: cx - ex, y0: cy - ey, x1: cx + ex, y1: cy + ey };
}

/** Uma mudança para tirar uma camada da área coberta: andar `dx`/`dy` (px) e, se não coube, diminuir (`scale`). */
export interface SafeMove {
  clipId: string;
  dx: number;
  dy: number;
  scale: number;
}

/** O quadro todo, sem interface por cima (16:9, 4:3, 1:1, 4:5): só para o título que ficou maior que o quadro novo. */
export const FRAME_ZONE: SafeZone = { top: 0, bottom: 0, left: 0, right: 0, rail: { x0: 1, y0: 0, x1: 1, y1: 0 } };

const hasKeys = (c: Clip, prop: string) => !!c.props[prop]?.keyframes.length;

/**
 * As camadas de um projeto que ficam embaixo da interface da rede (`zone`, com a folga `margin` da altura e da
 * largura) e o que fazer com cada uma. `textsOnly`: só os títulos e as legendas. `before`: o projeto antes da troca de
 * formato (a ordem de cima para baixo e o que já se cobria vêm dele). `ctx` mede os textos (com as fontes já
 * carregadas).
 */
export function safeAreaMoves(
  ctx: Ctx2D,
  p: Project,
  zone: SafeZone = SAFE_ZONE_ALL,
  opts: { margin?: number; textsOnly?: boolean; before?: Project } = {},
): SafeMove[] {
  const { width: W, height: H } = p.settings;
  // As caixas de antes, na escala do quadro de agora (só a ordem e as folgas importam).
  const was = (c: Clip, t: number): Box | null => {
    const q = opts.before;
    const old = q?.clips.find((x) => x.id === c.id);
    if (!q || !old || old.kind === 'audio' || old.kind === 'camera') return null;
    const b = layerBox(ctx, q, old as VisualClip, t);
    if (!b) return null;
    const kx = W / q.settings.width;
    const ky = H / q.settings.height;
    return { x0: b.x0 * kx, y0: b.y0 * ky, x1: b.x1 * kx, y1: b.y1 * ky };
  };
  const hidden = new Set(p.tracks.filter((tr) => tr.hidden).map((tr) => tr.id));
  const m = opts.margin ?? SAFE_MARGIN;
  const top = (zone.top + m) * H;
  const bottom = (1 - zone.bottom - m) * H;
  const left = (zone.left + m) * W;
  const right = (1 - zone.right - m) * W;
  const railLeft = (zone.rail.x0 - m) * W;
  // No vídeo em pé, a legenda que estava embaixo do nome da conta vai para o lugar dela: um pouco abaixo do meio.
  const home = zone !== FRAME_ZONE && isTallFormat(W, H) ? Math.min(CAPTION_TALL_BASE * H, bottom) : bottom;
  const items: Item[] = [];
  for (const c of p.clips) {
    if (c.kind === 'audio' || c.kind === 'camera' || hidden.has(c.trackId)) continue;
    const text = c.kind === 'title' || c.kind === 'caption';
    if (opts.textsOnly && !text) continue;
    // No 3D a câmera decide onde a camada aparece; quem segue outra anda com ela; o molde de um recorte não aparece.
    if ((c as { threeD?: boolean }).threeD || (c as { parentId?: string }).parentId || isMatteSource(p, c.id)) continue;
    // Fundo pronto, luz desfocada: enfeite, pode ficar embaixo da interface.
    if (c.kind === 'shape' && (c.behind || (c.shape.blur ?? 0) > 0)) continue;
    const t = c.start + Math.min(c.duration / 2, 1.5);
    const b = layerBox(ctx, p, c as VisualClip, t);
    // Fora do quadro nesse instante (entrando ou saindo): não há o que mover.
    if (!b || b.x1 <= 0 || b.x0 >= W || b.y1 <= 0 || b.y0 >= H) continue;
    // O que atravessa o quadro é fundo (ou o vídeo principal): fica onde está.
    const spanX = !text && b.x1 - b.x0 >= W * SPAN;
    const spanY = !text && b.y1 - b.y0 >= H * SPAN;
    if (spanX && spanY) continue;
    const it: Item = { c, b0: was(c, t) ?? { ...b }, b: { ...b }, t0: c.start, t1: c.start + c.duration, spanX, spanY, dx: 0, dy: 0, k: 1 };
    // Faixa de cima e de baixo: sobe ou desce até logo fora dela (se couber entre as duas). Com animação, os pontos
    // andam juntos (a camada continua entrando e saindo do mesmo jeito).
    if (!spanY && b.y1 - b.y0 <= bottom - top) {
      const floor = c.kind === 'caption' && b.y1 - b.y0 <= home - top ? home : bottom;
      if (b.y1 > bottom) moveY(it, floor - b.y1);
      else if (b.y0 < top) moveY(it, top - b.y0);
    }
    items.push(it);
  }
  // O que subiu (ou desceu) não fica em cima de outra camada: a legenda, o nome e o cargo de baixo viram uma pilha, na
  // ordem em que estavam, e o título que estava logo acima anda junto. Camadas que já se cobriam (texto na placa) não
  // se separam.
  stack(items, H, top, bottom, 1);
  stack(items, H, top, bottom, -1);
  // Botões da direita (e as beiradas). A legenda fica sempre no meio e quebra a linha antes de chegar neles.
  // Um letreiro correndo (texto maior que o quadro, andando de lado) é assim de propósito.
  for (const it of items) {
    const { c, b } = it;
    if (it.spanX || c.kind === 'caption' || (hasKeys(c, 'x') && b.x1 - b.x0 > W)) continue;
    const underRail = b.y1 > zone.rail.y0 * H && b.y0 < zone.rail.y1 * H;
    const lim = underRail ? Math.min(right, railLeft) : right;
    const room = lim - left;
    const w = b.x1 - b.x0;
    // Não cabe: diminui, com o meio no meio do espaço livre.
    if (w > room) {
      it.k = room / w;
      it.dx = (left + lim) / 2 - (b.x0 + b.x1) / 2;
    } else if (b.x1 > lim) it.dx = lim - b.x1;
    else if (b.x0 < left) it.dx = left - b.x0;
  }
  return items
    .filter((it) => Math.abs(it.dx) >= 0.5 || Math.abs(it.dy) >= 0.5 || it.k < 0.999)
    .map((it) => ({ clipId: it.c.id, dx: Math.round(it.dx), dy: Math.round(it.dy), scale: Math.round(it.k * 1e4) / 1e4 }));
}

interface Item {
  c: Clip;
  /** A caixa antes da troca (ou antes de mexer) e a de agora. */
  b0: Box;
  b: Box;
  t0: number;
  t1: number;
  spanX: boolean;
  spanY: boolean;
  dx: number;
  dy: number;
  k: number;
}

function moveY(it: Item, d: number): void {
  it.dy += d;
  it.b.y0 += d;
  it.b.y1 += d;
}

const crossX = (a: Box, b: Box) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1;
const crossY = (a: Box, b: Box) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1;
const together = (a: Item, b: Item) => Math.min(a.t1, b.t1) - Math.max(a.t0, b.t0) > 1e-6;

/**
 * Empilha o que ficou em cima de outra camada depois de sair da faixa: `dir` 1 é a pilha de baixo (de baixo para
 * cima: quem está mais acima sobe), −1 a de cima (quem está mais abaixo desce). Ninguém passa da faixa do outro lado.
 */
function stack(items: Item[], H: number, top: number, bottom: number, dir: 1 | -1): void {
  const half = (b: Box) => (b.y0 + b.y1) / 2;
  const side = items.filter((it) => !it.spanY && (dir === 1 ? half(it.b) > H / 2 : half(it.b) <= H / 2));
  // Da borda para o meio, na ordem em que estavam antes.
  side.sort((a, b) => (dir === 1 ? b.b0.y1 - a.b0.y1 || b.b.y1 - a.b.y1 : a.b0.y0 - b.b0.y0 || a.b.y0 - b.b.y0));
  const placed: Item[] = [];
  for (const it of side) {
    for (let guard = 0; guard < placed.length + 1; guard++) {
      // Quem estava mais para o meio continua mais para o meio: o nome que estava acima da legenda fica acima dela,
      // mesmo quando a legenda sobe mais que ele (no vídeo em pé, ela vai para um pouco abaixo do meio).
      const inward = (q: Item) => (dir === 1 ? it.b.y1 > q.b.y0 + 1 : it.b.y0 < q.b.y1 - 1);
      const hit = placed.find((q) => together(it, q) && crossX(it.b, q.b) && inward(q) && !(crossX(it.b0, q.b0) && crossY(it.b0, q.b0)));
      if (!hit) break;
      // A folga que havia entre as duas (até 1,5% da altura), ou 1% se uma não estava do lado da outra.
      const was = dir === 1 ? hit.b0.y0 - it.b0.y1 : it.b0.y0 - hit.b0.y1;
      const gap = was >= 0 ? Math.min(was, 0.015 * H) : 0.01 * H;
      const d = dir === 1 ? hit.b.y0 - gap - it.b.y1 : hit.b.y1 + gap - it.b.y0;
      // Sem espaço até a faixa do outro lado: fica como está.
      if (dir === 1 ? it.b.y0 + d < top : it.b.y1 + d > bottom) break;
      moveY(it, d);
    }
    placed.push(it);
  }
}

/** Ops que mudam uma propriedade (o valor fixo ou cada ponto, mantendo a animação). */
function propOps(c: Clip, prop: string, fn: (v: number) => number, digits = 0): Op[] {
  const d = propDef(prop)!;
  const q = 10 ** digits;
  const fit = (v: number) => Math.round(Math.min(d.max, Math.max(d.min, fn(v))) * q) / q;
  const ap = c.props[prop];
  if (ap?.keyframes.length) return ap.keyframes.map((kf) => ({ op: 'setKeyframe' as const, clipId: c.id, prop, t: kf.t, v: fit(kf.v), ease: kf.ease, keyframeId: kf.id }));
  return [{ op: 'setProperty', clipId: c.id, prop, value: fit(ap?.value ?? d.default) }];
}

/** As ops das mudanças: Posição X e Y andam (com os pontos de animação) e a Escala diminui. */
export function safeAreaOps(p: Project, moves: SafeMove[]): Op[] {
  const ops: Op[] = [];
  for (const mv of moves) {
    const c = p.clips.find((x) => x.id === mv.clipId);
    if (!c) continue;
    if (mv.scale < 0.999) ops.push(...propOps(c, 'scale', (v) => v * mv.scale, 4));
    if (mv.dx && c.kind !== 'caption') ops.push(...propOps(c, 'x', (v) => v + mv.dx));
    if (mv.dy) ops.push(...propOps(c, 'y', (v) => v + mv.dy));
  }
  return ops;
}

/** Um texto que a interface da rede cobre. */
export interface Covered {
  clipId: string;
  text: string;
  at: number;
  where: 'topo' | 'rodapé' | 'botões';
  /** Quanto a Posição Y precisa andar (px do projeto) para sair da faixa; null = não resolve mudando a altura. */
  shiftPx: number | null;
  /** Está dentro de um grupo (ou preso em algo): mover só ele desmontaria o desenho. */
  held: boolean;
}

/** Textos (títulos e legendas) que a interface da rede cobre, num tempo do meio de cada um. */
export function coveredTexts(ctx: Ctx2D, project: Project, outW: number, outH: number, platform: Platform, place: FramePlace = 'middle'): Covered[] {
  const fit = fitTransform(project.settings.width, project.settings.height, outW, outH, place);
  const out: Covered[] = [];
  for (const c of project.clips) {
    if (c.kind !== 'title' && c.kind !== 'caption') continue;
    const t = c.start + Math.min(c.duration / 2, 1.5);
    // Onde ele está na tela, contando os grupos em volta.
    const at = settled(project, c, t);
    const L = layoutText(ctx, at.p, at.c, t);
    if (L.opacity <= 0.05 || L.scale <= 0) continue;
    // Texto girado: a caixa em volta dele inteiro.
    const a = ((L.turn ?? 0) * Math.PI) / 180;
    const w2 = (L.width * L.scale) / 2;
    const h2 = (L.height * L.scale) / 2;
    const hw = w2 * Math.abs(Math.cos(a)) + h2 * Math.abs(Math.sin(a));
    const hh = w2 * Math.abs(Math.sin(a)) + h2 * Math.abs(Math.cos(a));
    const box = {
      x0: (fit.x + (L.cx - hw) * fit.scale) / outW,
      y0: (fit.y + (L.cy - hh) * fit.scale) / outH,
      x1: (fit.x + (L.cx + hw) * fit.scale) / outW,
      y1: (fit.y + (L.cy + hh) * fit.scale) / outH,
    };
    const where = coveredBy(box, SAFE_ZONES[platform]);
    if (!where) continue;
    // A legenda embaixo do nome da conta vai para o lugar dela no vídeo em pé (um pouco abaixo do meio).
    const held = !!outerOf(project, c, t);
    const shift = held ? null : safeShift(box, SAFE_ZONES[platform], c.kind === 'caption' && outH / outW >= 1.6 ? CAPTION_TALL_BASE : undefined);
    out.push({ clipId: c.id, text: c.text, at: c.start, where, shiftPx: shift === null ? null : (shift * outH) / fit.scale, held });
  }
  return out;
}
