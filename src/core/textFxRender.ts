// Desenho dos efeitos de texto (src/core/textFx.ts): cada letra no lugar dela, com o deslocamento, o tamanho, o giro,
// a opacidade, a troca de letra e a cor do instante; e os efeitos do texto inteiro (glitch, eco, brilho passando,
// cursor, degradê, holográfico, cromado, vidro, vazado, negativo e sombra longa). Chamado pelo drawText (render.ts) quando o
// texto tem efeito naquele instante: a prévia, a placa de vídeo, o 3D e a exportação desenham igual.

import type { CaptionClip, TextStyle, TitleClip } from './model';
import { textOutlines, type TextLayout } from './render';
import type { GlyphFx, TextFxFrame } from './textFx';
import { HOLO_COLORS } from './textFx';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** O que o drawText já preparou e o desenho dos efeitos usa. */
export interface FxKit {
  /** Topo do bloco das linhas, largura e altura das linhas (px do texto, a partir do meio). */
  top: number;
  tw: number;
  th: number;
  lineY: (i: number) => number;
  shadow: () => void;
  noShadow: () => void;
  glow: () => void;
  /** A transformação do contexto antes de ir para o meio do texto (o quadro do projeto) e o tamanho do quadro. */
  base: DOMMatrix | null;
  frame?: { w: number; h: number };
}

interface Glyph {
  ch: string;
  line: number;
  /** Borda esquerda e largura da letra (px do texto). */
  x: number;
  w: number;
  space: boolean;
  /** Posição entre as letras visíveis e a palavra (−1 nos espaços). */
  i: number;
  word: number;
}

/** Larguras acumuladas de cada linha (a mesma letra, o mesmo espaço entre letras): medir uma vez por linha. */
const prefixCache = new Map<string, number[]>();
function prefixWidths(ctx: Ctx2D, chars: string[]): number[] {
  const key = `${ctx.font}|${(ctx as { letterSpacing?: string }).letterSpacing ?? ''}|${chars.join('')}`;
  const hit = prefixCache.get(key);
  if (hit) return hit;
  const out = [0];
  let s = '';
  for (const ch of chars) {
    s += ch;
    out.push(ctx.measureText(s).width);
  }
  if (prefixCache.size > 400) prefixCache.clear();
  prefixCache.set(key, out);
  return out;
}

/** Onde fica cada letra de cada linha (a mesma conta do alinhamento do drawText). */
export function layoutGlyphs(ctx: Ctx2D, lines: string[], align: TextStyle['align'], tw: number): Glyph[] {
  const out: Glyph[] = [];
  let vi = 0;
  let word = -1;
  lines.forEach((line, li) => {
    const chars = Array.from(line);
    const pre = prefixWidths(ctx, chars);
    const lw = pre[pre.length - 1];
    const x0 = align === 'left' ? -tw / 2 : align === 'right' ? tw / 2 - lw : -lw / 2;
    let prevSpace = true;
    chars.forEach((ch, j) => {
      const space = /\s/.test(ch);
      if (!space && prevSpace) word++;
      prevSpace = space;
      out.push({ ch, line: li, x: x0 + pre[j], w: pre[j + 1] - pre[j], space, i: space ? -1 : vi++, word: space ? -1 : word });
    });
  });
  return out;
}

/** A cor em `color` com opacidade `a` (o canvas devolve a cor normalizada: #rrggbb ou rgba()). */
export function withAlpha(ctx: Ctx2D, color: string, a: number): string {
  const prev = ctx.fillStyle;
  ctx.fillStyle = '#000000';
  ctx.fillStyle = color;
  const norm = String(ctx.fillStyle);
  ctx.fillStyle = prev;
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(norm);
  if (m) return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})`;
  const r = /^rgba?\(([^,]+),([^,]+),([^,)]+)(?:,([^)]+))?\)$/i.exec(norm.replace(/\s+/g, ''));
  if (r) return `rgba(${r[1]}, ${r[2]}, ${r[3]}, ${(r[4] !== undefined ? Number(r[4]) : 1) * a})`;
  return color;
}

/** Um degradê que repete as cores sem emenda (holográfico): `phase` faz as cores correrem. */
function cyclicGradient(ctx: Ctx2D, x0: number, y0: number, x1: number, y1: number, colors: string[], phase: number): CanvasGradient {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  const list = colors.length ? colors : HOLO_COLORS;
  const n = list.length;
  const steps = 12;
  for (let j = 0; j <= steps; j++) {
    // Uma volta e meia das cores na largura do texto, andando com o tempo.
    const pos = (((j / steps) * 1.5 + phase) % 1 + 1) % 1;
    const f = pos * n;
    const a = Math.floor(f) % n;
    // O canvas mistura as cores entre as paradas; aqui basta pôr a cor mais perto (com 12 paradas fica liso).
    g.addColorStop(j / steps, list[f - Math.floor(f) < 0.5 ? a : (a + 1) % n]);
  }
  return g;
}

/** Faixa de luz branca em `p` (0 a 1 do caminho de x0 a x1), meia largura `w`, transparente fora dela. */
function bandGradient(ctx: Ctx2D, x0: number, y0: number, x1: number, y1: number, p: number, w: number, peak: number): CanvasGradient {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  const at = (q: number) => `rgba(255,255,255,${Math.max(0, 1 - Math.abs(q - p) / w) * peak})`;
  const stops = [0, p - w, p, p + w, 1].map((q) => Math.max(0, Math.min(1, q)));
  for (const q of stops) g.addColorStop(q, at(q));
  return g;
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

const hasOffscreen = () => typeof OffscreenCanvas !== 'undefined';
const scratchPool = new Map<string, OffscreenCanvas>();
function scratch(w: number, h: number, tag: string): OffscreenCanvas | null {
  if (!hasOffscreen() || w < 1 || h < 1 || w > 8192 || h > 8192) return null;
  const key = `${tag}${w}x${h}`;
  let cv = scratchPool.get(key);
  if (!cv) {
    if (scratchPool.size > 6) scratchPool.clear();
    cv = new OffscreenCanvas(w, h);
    scratchPool.set(key, cv);
  }
  return cv;
}

type Paint = string | CanvasGradient;

/**
 * Desenha os efeitos de texto. O contexto já está no meio do texto (com giro e tamanho), com a opacidade do clipe,
 * a fonte e a caixa de fundo prontas; quem chama restaura o contexto depois.
 */
export function drawTextFx(ctx: Ctx2D, c: TitleClip | CaptionClip, L: TextLayout, k: number, kit: FxKit): void {
  if ((L.fx as TextFxFrame).look?.id === 'invert') drawInverted(ctx, kit, (g, gk) => paintTextFx(g, c, L, k, gk));
  else paintTextFx(ctx, c, L, k, kit);
}

/**
 * As paradas do degradê de cima para baixo: cada cor pura no seu lugar (a primeira no topo, a última embaixo) e a troca
 * entre duas vizinhas ocupando `soft`% do caminho entre elas (100 ou sem: a mistura toda; 0: faixas de corte seco).
 */
export function gradientStops(colors: string[], soft = 100): [number, string][] {
  if (colors.length < 2) return colors.length ? [[0, colors[0]!]] : [];
  const d = 1 / (colors.length - 1);
  const hold = ((1 - Math.max(0, Math.min(100, soft)) / 100) * d) / 2;
  const out: [number, string][] = [];
  colors.forEach((c, i) => {
    const at = i * d;
    if (hold > 0 && i > 0) out.push([Math.max(0, at - hold), c]);
    out.push([at, c]);
    if (hold > 0 && i < colors.length - 1) out.push([Math.min(1, at + hold), c]);
  });
  return out;
}

/** De onde a tinta das letras começa (a primeira linha) até onde termina (a última), em px do texto; null sem a medida. */
function inkSpan(ctx: Ctx2D, lines: string[], lineY: (i: number) => number): [number, number] | null {
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return null;
  let last = lines.length - 1;
  while (last > first && !lines[last]!.trim()) last--;
  const base = ctx.textBaseline;
  ctx.textBaseline = 'middle';
  const a = ctx.measureText(lines[first]!).actualBoundingBoxAscent;
  const d = ctx.measureText(lines[last]!).actualBoundingBoxDescent;
  ctx.textBaseline = base;
  if (!Number.isFinite(a) || !Number.isFinite(d)) return null;
  const y0 = lineY(first) - a;
  const y1 = lineY(last) + d;
  return y1 - y0 > 1 ? [y0, y1] : null;
}

/** O texto com os efeitos dele, em `ctx` (o quadro ou, no negativo, um canvas à parte). */
function paintTextFx(ctx: Ctx2D, c: TitleClip | CaptionClip, L: TextLayout, k: number, kit: FxKit): void {
  const fr = L.fx as TextFxFrame;
  const s = c.style;
  const fs = s.fontSize;
  const { top, tw, th, lineY } = kit;
  const glyphs = layoutGlyphs(ctx, L.lines, s.align, tw);
  const n = glyphs.reduce((m, g) => (g.space ? m : m + 1), 0);
  const words = glyphs.reduce((m, g) => Math.max(m, g.word + 1), 0);
  const tfs: (GlyphFx | null)[] = glyphs.map((g) =>
    g.space ? null : fr.glyph({ i: g.i, n, word: g.word, words, ch: g.ch, x: g.x + g.w / 2, y: lineY(g.line) }),
  );
  fr.faded = fr.alpha < 1 || tfs.some((t) => t && t.alpha < 1);
  const baseAlpha = ctx.globalAlpha * (L.whole ? 1 : Math.max(0, Math.min(1, fr.alpha)));
  if (baseAlpha <= 0) return;
  ctx.globalAlpha = baseAlpha;
  // Desfoque do texto inteiro: o filtro é em pixels do canvas (a escala do contexto não chega nele).
  const m = ctx.getTransform();
  const devScale = Math.hypot(m.a, m.b) || 1;
  const blurPx = fr.blur * fs * devScale;
  if (blurPx > 0.05) ctx.filter = `blur(${Math.round(blurPx * 100) / 100}px)`;

  const accent = s.accent || '#ffd400';
  const em = new Set(L.emphasis ?? []);
  const look = fr.look;
  // O preenchimento das letras: a cor (de destaque nas palavras escolhidas) ou o estilo (degradê, holográfico, cromo).
  let lookFill: Paint | null = null;
  if (look) {
    const x0 = -tw / 2;
    const x1 = tw / 2;
    if (look.id === 'gradient') {
      // Do alto das letras da primeira linha ao pé das da última (não a caixa da linha, que sobra embaixo):
      // a última cor aparece de verdade no pé das letras.
      const ink = inkSpan(ctx, L.lines, lineY);
      const g = ctx.createLinearGradient(0, ink?.[0] ?? top, 0, ink?.[1] ?? top + th);
      for (const [at, color] of gradientStops([s.color, ...(look.colors.length ? look.colors : [accent])], look.soft)) g.addColorStop(at, color);
      lookFill = g;
    } else if (look.id === 'holo') {
      // Na diagonal, como a luz batendo num adesivo holográfico.
      lookFill = cyclicGradient(ctx, x0, top, x1, top + th + tw * 0.25, look.colors, look.phase);
    } else if (look.id === 'chrome') {
      const g = ctx.createLinearGradient(0, top + th * 0.05, 0, top + th * 0.95);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.42, '#c9d1d9');
      g.addColorStop(0.5, '#5d6874');
      g.addColorStop(0.56, '#eef2f5');
      g.addColorStop(1, '#8e98a3');
      lookFill = g;
    }
  }
  const colorOf = (g: Glyph, t: GlyphFx): Paint => t.color ?? lookFill ?? (em.has(g.word) && g.word !== L.active ? accent : s.color);

  /** Cada letra no lugar do instante, em `g` (o próprio contexto ou um canvas à parte), com `paint` ou a cor dela. */
  const paintGlyphs = (g: Ctx2D, mode: 'fill' | 'stroke', ox = 0, oy = 0, paint?: Paint, alphaMul = 1) => {
    const a0 = g.globalAlpha;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    glyphs.forEach((gl, idx) => {
      const t = tfs[idx];
      if (!t || t.alpha <= 0) return;
      const ch = t.ch ?? gl.ch;
      const cx = gl.x + gl.w / 2 + t.dx + ox;
      const cy = lineY(gl.line) + t.dy + oy;
      g.globalAlpha = a0 * (L.whole ? 1 : Math.min(1, t.alpha)) * alphaMul;
      if (mode === 'fill') g.fillStyle = paint ?? colorOf(gl, t);
      const moved = t.rot !== 0 || t.scale !== 1 || t.scaleY !== 1;
      if (t.cut) {
        // Escondida embaixo da linha: o corte fica logo depois da perna das letras (g, p, q).
        g.save();
        g.beginPath();
        const foot = lineY(gl.line) + oy + fs * 0.6;
        g.rect(cx - fs * 4, foot - fs * 8, fs * 8, fs * 8);
        g.clip();
      }
      if (moved) {
        g.save();
        g.translate(cx, cy);
        if (t.rot) g.rotate((t.rot * Math.PI) / 180);
        g.scale(t.scale, t.scale * t.scaleY);
        if (mode === 'fill') g.fillText(ch, 0, 0);
        else g.strokeText(ch, 0, 0);
        g.restore();
      } else if (mode === 'fill') g.fillText(ch, cx, cy);
      else g.strokeText(ch, cx, cy);
      if (t.cut) g.restore();
    });
    g.globalAlpha = a0;
  };

  // Karaokê: a caixa da palavra da vez, atrás das letras.
  if (L.active !== undefined && L.active >= 0) {
    const ws = glyphs.filter((g) => g.word === L.active && tfs[glyphs.indexOf(g)]);
    if (ws.length) {
      const x0 = Math.min(...ws.map((g) => g.x));
      const x1 = Math.max(...ws.map((g) => g.x + g.w));
      const px = fs * 0.18;
      const h = fs * 1.18;
      ctx.fillStyle = accent;
      roundRect(ctx, x0 - px, lineY(ws[0].line) - h / 2, x1 - x0 + px * 2, h, fs * 0.22);
      ctx.fill();
    }
  }

  const stroke = s.stroke && (s.strokeWidth ?? 0) > 0 ? s.stroke : '';

  // ---------- vazado e vidro: precisam do que está atrás ----------
  if (look?.id === 'cutout' || look?.id === 'glass') {
    const done = look.id === 'cutout' ? drawCutout(ctx, kit, look.colors[0] ?? '#0e0e12', paintGlyphs) : drawGlass(ctx, kit, fs, look.amount, paintGlyphs, stroke ? (s.strokeWidth ?? 0) : 0);
    if (done) {
      drawCursor();
      ctx.filter = 'none';
      return;
    }
  }

  // Sombra longa: cópias sólidas na diagonal, de longe para perto, atrás das letras.
  if (look?.id === 'longShadow') {
    kit.noShadow();
    const len = fs * 0.35 * look.amount;
    const step = Math.max(0.75, fs * 0.02);
    const shade = look.colors[0] ?? '#1b1b2f';
    for (let d = len; d > 0; d -= step) paintGlyphs(ctx, 'fill', d, d, shade);
  }

  // Eco: cópias só do contorno, em cima e embaixo.
  if (fr.echo) {
    kit.noShadow();
    ctx.lineWidth = Math.max(1, fs * 0.03);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = s.color;
    for (let j = 1; j <= fr.echo.copies; j++) {
      const off = j * fr.echo.gap * fs * 1.1;
      paintGlyphs(ctx, 'stroke', 0, -off, undefined, 0.6 / j);
      paintGlyphs(ctx, 'stroke', 0, off, undefined, 0.6 / j);
    }
  }

  /** O desenho de sempre (contornos com sombra, letra com brilho), com as letras deslocadas em (ox, oy). */
  const main = (ox: number, oy: number) => {
    const outlines = textOutlines(s);
    if (outlines.length) {
      if (s.glow) kit.glow();
      else if (s.shadow) kit.shadow();
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      for (const o of outlines) {
        ctx.strokeStyle = o.color;
        ctx.lineWidth = o.width;
        paintGlyphs(ctx, 'stroke', ox, oy);
        // A sombra vai só no de fora.
        kit.noShadow();
      }
    } else if (s.shadow && !s.glow) kit.shadow();
    if (s.glow) {
      kit.glow();
      paintGlyphs(ctx, 'fill', ox, oy);
      paintGlyphs(ctx, 'fill', ox, oy);
    } else paintGlyphs(ctx, 'fill', ox, oy);
    kit.noShadow();
    // Reflexo passando (brilho e cromado): uma faixa de luz por cima, só dentro das letras.
    const shineAt = fr.shine ?? (look?.id === 'chrome' ? -0.3 + ((look.phase * 0.8) % 1) * 1.9 : undefined);
    if (shineAt !== undefined) {
      const band = bandGradient(ctx, -tw / 2 - fs, top, tw / 2 + fs, top + th, shineAt, 0.12, 0.9);
      paintGlyphs(ctx, 'fill', ox, oy, band);
    }
  };

  if (fr.glitch) {
    const gl = fr.glitch;
    kit.noShadow();
    // As cores separadas: ciano para um lado, magenta para o outro, por baixo do texto.
    if (gl.split > 0.002) {
      paintGlyphs(ctx, 'fill', -gl.split * fs, 0, '#00e5ff', 0.85);
      paintGlyphs(ctx, 'fill', gl.split * fs, 0, '#ff2a6d', 0.85);
    }
    // Faixas: cada uma recortada e deslocada para o lado (a primeira e a última vão até bem longe do texto).
    gl.slices.forEach(([a, b, dx], j) => {
      const y0 = j === 0 ? top - fs * 3 : top + a * th;
      const y1 = j === gl.slices.length - 1 ? top + th + fs * 3 : top + b * th;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-tw - fs * 6, y0, tw * 2 + fs * 12, y1 - y0);
      ctx.clip();
      main(dx * fs, 0);
      ctx.restore();
    });
  } else main(0, 0);

  drawCursor();
  ctx.filter = 'none';

  /** O cursor de digitação: uma barra fina logo depois da última letra que apareceu. */
  function drawCursor() {
    const cur = fr.cursor;
    if (!cur || !cur.on) return;
    const visible = glyphs.filter((g) => !g.space);
    let x: number;
    let line: number;
    if (cur.after < 0 || !visible.length) {
      const first = visible[0] ?? glyphs[0];
      x = first ? first.x : 0;
      line = first ? first.line : 0;
    } else {
      const g = visible[Math.min(cur.after, visible.length - 1)];
      x = g.x + g.w + fs * 0.04;
      line = g.line;
    }
    const prevFilter = ctx.filter;
    ctx.filter = 'none';
    kit.noShadow();
    ctx.fillStyle = s.color;
    const w = Math.max(1.5, fs * 0.07);
    ctx.fillRect(x, lineY(line) - fs * 0.48, w, fs * 0.96);
    ctx.filter = prevFilter;
  }
}

type GlyphPainter = (g: Ctx2D, mode: 'fill' | 'stroke', ox?: number, oy?: number, paint?: Paint, alphaMul?: number) => void;

/** Copia a fonte do contexto para outro (o canvas à parte desenha as mesmas letras). */
function copyFont(from: Ctx2D, to: Ctx2D): void {
  to.font = from.font;
  (to as { letterSpacing?: string }).letterSpacing = (from as { letterSpacing?: string }).letterSpacing ?? '0px';
}

/** A sombra do contexto (cor, desfoque e deslocamento) copiada para outro. */
function copyShadow(from: Ctx2D, to: Ctx2D): void {
  to.shadowColor = from.shadowColor;
  to.shadowBlur = from.shadowBlur;
  to.shadowOffsetX = from.shadowOffsetX;
  to.shadowOffsetY = from.shadowOffsetY;
}

/**
 * Negativo: o texto inteiro (com a entrada, o glitch, o contorno...) desenhado num canvas à parte e posto no quadro pela
 * "diferença": onde a letra é branca, o que está atrás aparece com a cor invertida (no escuro fica quase branco, no claro
 * vira a cor oposta); outra cor de texto muda o tom. À parte porque, direto no quadro, a letra pintada duas vezes (o
 * brilho pinta duas) desinverteria. Atrás de nada (3D, máscara) sai o texto comum.
 */
function drawInverted(ctx: Ctx2D, kit: FxKit, paint: (g: Ctx2D, kit: FxKit) => void): void {
  const cv = ctx.canvas as { width: number; height: number };
  const layer = scratch(cv.width, cv.height, 'inv');
  if (!layer) {
    ctx.globalCompositeOperation = 'difference';
    paint(ctx, kit);
    return;
  }
  const lc = layer.getContext('2d')!;
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalCompositeOperation = 'source-over';
  lc.globalAlpha = 1;
  lc.filter = 'none';
  lc.clearRect(0, 0, cv.width, cv.height);
  lc.setTransform(ctx.getTransform());
  lc.globalAlpha = ctx.globalAlpha;
  copyFont(ctx, lc);
  copyShadow(ctx, lc);
  // A sombra e o brilho que o drawText prepara no quadro vão para o canvas à parte.
  const onLayer = (set: () => void) => () => {
    set();
    copyShadow(ctx, lc);
  };
  paint(lc, { ...kit, shadow: onLayer(kit.shadow), noShadow: onLayer(kit.noShadow), glow: onLayer(kit.glow) });
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  kit.noShadow();
  ctx.globalCompositeOperation = 'difference';
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

/**
 * Vazado: o quadro inteiro coberto pela cor, com as letras recortadas (o que está atrás aparece por dentro delas).
 * false: sem canvas à parte (quem chamou desenha o texto comum).
 */
function drawCutout(ctx: Ctx2D, kit: FxKit, cover: string, paintGlyphs: GlyphPainter): boolean {
  const cv = ctx.canvas as { width: number; height: number };
  const layer = scratch(cv.width, cv.height, 'cut');
  if (!layer || !kit.base || !kit.frame) return false;
  const lc = layer.getContext('2d')!;
  const T = ctx.getTransform();
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalCompositeOperation = 'source-over';
  lc.globalAlpha = 1;
  lc.filter = 'none';
  lc.clearRect(0, 0, cv.width, cv.height);
  lc.setTransform(kit.base);
  lc.fillStyle = cover;
  lc.fillRect(0, 0, kit.frame.w, kit.frame.h);
  lc.setTransform(T);
  copyFont(ctx, lc);
  lc.globalCompositeOperation = 'destination-out';
  lc.filter = ctx.filter;
  paintGlyphs(lc, 'fill', 0, 0, '#000');
  lc.filter = 'none';
  lc.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = 'none';
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
  return true;
}

/**
 * Vidro: o que está atrás das letras, borrado, mais claro e um pouco ampliado (como uma lente), só dentro delas; por
 * cima, um véu branco de cima para baixo e a borda acesa. false: sem canvas à parte.
 */
function drawGlass(ctx: Ctx2D, kit: FxKit, fs: number, amount: number, paintGlyphs: GlyphPainter, strokeW: number): boolean {
  const cv = ctx.canvas as CanvasImageSource & { width: number; height: number };
  const T = ctx.getTransform();
  const pad = fs * 0.4 + strokeW;
  const corners = [
    [-kit.tw / 2 - pad, kit.top - pad],
    [kit.tw / 2 + pad, kit.top - pad],
    [-kit.tw / 2 - pad, kit.top + kit.th + pad],
    [kit.tw / 2 + pad, kit.top + kit.th + pad],
  ].map(([x, y]) => ({ x: T.a * x + T.c * y + T.e, y: T.b * x + T.d * y + T.f }));
  const bx = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))));
  const by = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))));
  const bx1 = Math.min(cv.width, Math.ceil(Math.max(...corners.map((p) => p.x))));
  const by1 = Math.min(cv.height, Math.ceil(Math.max(...corners.map((p) => p.y))));
  const bw = bx1 - bx;
  const bh = by1 - by;
  if (bw < 1 || bh < 1) return true;
  const layer = scratch(bw, bh, 'glass');
  if (!layer) return false;
  const g = layer.getContext('2d')!;
  const devScale = Math.hypot(T.a, T.b) || 1;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, bw, bh);
  // O fundo, borrado e com mais cor e luz; um pouco ampliado em volta do meio (a lente "puxa" o que está atrás).
  const blur = Math.max(1, fs * 0.08 * amount * devScale);
  const zoom = 1.08;
  const sw = bw / zoom;
  const sh = bh / zoom;
  g.filter = `blur(${Math.round(blur * 10) / 10}px) saturate(1.7) brightness(1.3)`;
  g.drawImage(cv, bx + (bw - sw) / 2, by + (bh - sh) / 2, sw, sh, -blur * 2, -blur * 2, bw + blur * 4, bh + blur * 4);
  g.filter = 'none';
  // Só dentro das letras.
  g.setTransform(T.a, T.b, T.c, T.d, T.e - bx, T.f - by);
  copyFont(ctx, g);
  g.globalCompositeOperation = 'destination-in';
  paintGlyphs(g, 'fill', 0, 0, '#000');
  g.globalCompositeOperation = 'source-over';
  // Véu branco (mais forte em cima) e a borda acesa, como a luz batendo no vidro.
  const veil = g.createLinearGradient(0, kit.top, 0, kit.top + kit.th);
  veil.addColorStop(0, 'rgba(255,255,255,0.5)');
  veil.addColorStop(0.5, 'rgba(255,255,255,0.2)');
  veil.addColorStop(1, 'rgba(255,255,255,0.3)');
  paintGlyphs(g, 'fill', 0, 0, veil);
  const rim = g.createLinearGradient(-kit.tw / 2, kit.top, kit.tw / 2, kit.top + kit.th);
  rim.addColorStop(0, 'rgba(255,255,255,0.95)');
  rim.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  rim.addColorStop(1, 'rgba(255,255,255,0.8)');
  g.strokeStyle = rim;
  g.lineWidth = Math.max(1 / devScale, fs * 0.028);
  g.lineJoin = 'round';
  paintGlyphs(g, 'stroke');
  // Pronto: volta para o quadro com uma sombra suave embaixo (o vidro descola do fundo).
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = 'none';
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = fs * 0.18 * devScale;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = fs * 0.06 * devScale;
  ctx.drawImage(layer, bx, by);
  ctx.restore();
  return true;
}
