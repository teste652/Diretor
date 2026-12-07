// Composição de um quadro. É o MESMO código na prévia e na exportação: o que
// você vê é o que vai para o MP4 (enquadramento, tempo, legendas e animação).

import type { CaptionClip, Clip, Project, TextStyle, TitleClip, VideoClip, VisualClip } from './model';
import { evalClipProp } from './properties';
import { hasColor } from './color/grade';
import { layersAt, type TransitionSpan, videosAt } from './transitions';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface VideoFrame {
  image: CanvasImageSource;
  width: number;
  height: number;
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
}

/** Tamanho em que a cor é feita: o que o vídeo ocupa no canvas, sem passar do tamanho do próprio vídeo. */
export function colorSize(r: { w: number; h: number }, f: { width: number; height: number }, k: number): { w: number; h: number } {
  const w = Math.max(1, Math.min(Math.ceil(r.w * k), f.width, 4096));
  const h = Math.max(1, Math.min(Math.ceil(r.h * k), f.height, 4096));
  return { w, h };
}

/**
 * Folga de `isActiveAt` (s): só absorve o ruído do ponto flutuante nas pontas do
 * clipe. Quem precisa decidir do mesmo jeito qual trecho mostra um instante (a
 * agulha do Antes/Depois, os testes) usa esta constante, não o número solto.
 */
export const ACTIVE_EPS = 1e-9;

export function isActiveAt(c: Clip, t: number): boolean {
  return t >= c.start - ACTIVE_EPS && t < c.start + c.duration - ACTIVE_EPS;
}

/** Tempo no arquivo original para o tempo `t` da linha do tempo. */
export function sourceTime(c: VideoClip, t: number): number {
  return c.in + (t - c.start);
}

/** Cada vídeo que precisa de quadro no instante `t` (os dois de uma transição também) e o ponto do arquivo dele. */
export const videosToShow = (p: Project, t: number) => videosAt(p, t, isActiveAt);

/**
 * Clipes que aparecem no instante `t`, do fundo para a frente. Numa transição, os dois vídeos dela (o de antes e o de
 * depois do corte), um seguido do outro.
 */
export function visibleClipsAt(p: Project, t: number): VisualClip[] {
  const out: VisualClip[] = [];
  for (const l of layersAt(p, t, isActiveAt)) {
    if (l.kind === 'clip') out.push(l.clip);
    else out.push(l.span.a, l.span.b);
  }
  return out;
}

export function fontFor(style: TextStyle): string {
  return `${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
}

export interface TextLayout {
  lines: string[];
  lineHeight: number;
  width: number;
  height: number;
  /** Centro do bloco, em pixels do projeto (antes da escala). */
  cx: number;
  cy: number;
  scale: number;
  opacity: number;
}

function wrap(ctx: Ctx2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`;
      if (ctx.measureText(test).width > maxWidth) {
        out.push(line);
        line = words[i];
      } else line = test;
    }
    out.push(line);
  }
  return out;
}

export function layoutText(ctx: Ctx2D, p: Project, c: TitleClip | CaptionClip, t: number, drag?: RenderOptions['dragOffset']): TextLayout {
  const { width: W, height: H } = p.settings;
  ctx.font = fontFor(c.style);
  const maxW = W * (c.kind === 'caption' ? 0.8 : 0.9);
  const lines = wrap(ctx, c.text, maxW);
  const lineHeight = c.style.fontSize * 1.2;
  const width = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
  const height = lineHeight * lines.length;
  const opacity = evalClipProp(c, 'opacity', t);
  if (c.kind === 'caption') {
    // Legenda: centralizada, com a base a 90% da altura; a Posição Y sobe ou desce a partir daí.
    let cy = H * 0.9 - height / 2 + evalClipProp(c, 'y', t);
    if (drag && drag.clipId === c.id) cy += drag.dy;
    return { lines, lineHeight, width, height, cx: W / 2, cy, scale: 1, opacity };
  }
  let cx = W / 2 + evalClipProp(c, 'x', t);
  let cy = H / 2 + evalClipProp(c, 'y', t);
  if (drag && drag.clipId === c.id) (cx += drag.dx), (cy += drag.dy);
  return { lines, lineHeight, width, height, cx, cy, scale: evalClipProp(c, 'scale', t), opacity };
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function drawText(ctx: Ctx2D, c: TitleClip | CaptionClip, L: TextLayout, k = 1): void {
  if (L.opacity <= 0 || L.scale <= 0) return;
  const s = c.style;
  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, L.opacity));
  ctx.translate(L.cx, L.cy);
  ctx.scale(L.scale, L.scale);
  ctx.font = fontFor(s);
  ctx.textBaseline = 'middle';
  ctx.textAlign = s.align;
  const padX = s.fontSize * 0.45;
  const padY = s.fontSize * 0.2;
  if (s.background) {
    ctx.fillStyle = s.background;
    roundRect(ctx, -L.width / 2 - padX, -L.height / 2 - padY, L.width + padX * 2, L.height + padY * 2, s.fontSize * 0.3);
    ctx.fill();
  }
  if (s.shadow) {
    // A sombra não acompanha a escala do canvas: na prévia reduzida, encolhe junto à mão.
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = s.fontSize * 0.12 * k;
    ctx.shadowOffsetY = s.fontSize * 0.04 * k;
  }
  ctx.fillStyle = s.color;
  const x = s.align === 'left' ? -L.width / 2 : s.align === 'right' ? L.width / 2 : 0;
  L.lines.forEach((line, i) => {
    const y = -L.height / 2 + L.lineHeight * (i + 0.5);
    ctx.fillText(line, x, y);
  });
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
export function renderFrame(ctx: Ctx2D, p: Project, t: number, opts: RenderOptions): void {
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
  ctx.fillRect(0, 0, W, H);
  for (const l of layersAt(p, t, isActiveAt)) {
    if (l.kind === 'transition') {
      const sp = l.span;
      const cw = Math.max(1, Math.round(W * k));
      const ch = Math.max(1, Math.round(H * k));
      const paint = (lc: Ctx2D, side: 'a' | 'b') => {
        lc.save();
        lc.setTransform(k, 0, 0, k, 0, 0);
        drawVideo(lc, p, side === 'a' ? sp.a : sp.b, t, opts, k);
        lc.restore();
      };
      const img = opts.transition?.(sp, l.u, paint, cw, ch) ?? null;
      if (img) ctx.drawImage(img, 0, 0, W, H);
      else drawVideo(ctx, p, t < sp.cut ? sp.a : sp.b, t, opts, k);
      continue;
    }
    const c = l.clip;
    if (c.kind === 'video') drawVideo(ctx, p, c, t, opts, k);
    else drawText(ctx, c, layoutText(ctx, p, c, t, opts.dragOffset), k);
  }
  ctx.restore();
}

/** Um vídeo no quadro (com posição, escala, opacidade e cor), no contexto já na escala do projeto. */
function drawVideo(ctx: Ctx2D, p: Project, c: VideoClip, t: number, opts: RenderOptions, k: number): void {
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
  ctx.globalAlpha = Math.min(1, r.opacity);
  ctx.drawImage(img, r.x, r.y, r.w, r.h);
  ctx.restore();
}

/** Clipe visual sob o ponto (pixels do projeto), do topo para o fundo. */
export function hitTest(ctx: Ctx2D, p: Project, t: number, x: number, y: number, frames: (c: VideoClip) => VideoFrame | null): Clip | null {
  const clips = visibleClipsAt(p, t).reverse();
  for (const c of clips) {
    if (c.kind === 'video') {
      const f = frames(c);
      if (!f) continue;
      const r = videoRect(p, c, f, t);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return c;
    } else {
      const L = layoutText(ctx, p, c, t);
      const hw = (L.width / 2 + c.style.fontSize * 0.45) * L.scale;
      const hh = (L.height / 2 + c.style.fontSize * 0.2) * L.scale;
      if (Math.abs(x - L.cx) <= hw && Math.abs(y - L.cy) <= hh) return c;
    }
  }
  return null;
}
