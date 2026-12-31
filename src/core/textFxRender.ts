// Desenho dos efeitos de texto (src/core/textFx.ts): cada letra no lugar dela, com o deslocamento, o tamanho, o giro,
// a opacidade, a troca de letra e a cor do instante; e os efeitos do texto inteiro (glitch, eco, brilho passando,
// cursor, degradê, holográfico, cromado, vidro, vazado, negativo e sombra longa). Chamado pelo drawText (render.ts) quando o
// texto tem efeito naquele instante: a prévia, a placa de vídeo, o 3D e a exportação desenham igual.

import type { CaptionClip, TextStyle, TitleClip } from './model';
import { inWord, setTextFont, textOutlines, type TextLayout } from './render';
import type { GlyphFx, TextFxFrame } from './textFx';
import { letterColor, type WordStyle } from './words';
import { HOLO_COLORS, type VideoFill } from './textFx';
import { graphemes } from './typing';
import { forgetOnCanvasLoss } from './lostCanvases';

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
  /** O quadro sem os textos, para o Vídeo na letra e a Cor transparente. */
  behind?: OffscreenCanvas | null;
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
  /** Posição dentro da palavra. */
  at?: number;
  /** Escrita errada, por cima da linha (Errar e corrigir). */
  typo?: boolean;
}

/** As letras erradas, uma depois da outra, a partir da última certa (`glue`) ou do lugar da próxima. */
function typoGlyphs(ctx: Ctx2D, glyphs: Glyph[], typo: NonNullable<TextFxFrame['typo']>): Glyph[] {
  const last = glyphs.find((g) => g.i === typo.after - 1);
  const next = glyphs.find((g) => g.i === typo.after);
  const from = typo.glue ? last : (next ?? last);
  if (!from) return [];
  const x0 = from === last ? from.x + from.w : from.x;
  const chars = graphemes(typo.text);
  const pre = prefixWidths(ctx, chars);
  return chars.map((ch, j) => ({ ch, line: from.line, x: x0 + pre[j], w: pre[j + 1] - pre[j], space: /\s/.test(ch), i: typo.after + j, word: from.word, typo: true }));
}

/** Larguras acumuladas de cada linha (a mesma letra, o mesmo espaço entre letras): medir uma vez por linha. */
const prefixCache = new Map<string, number[]>();
function prefixWidths(ctx: Ctx2D, chars: string[]): number[] {
  const key = `${ctx.font}|${(ctx as { letterSpacing?: string }).letterSpacing ?? ''}|${(ctx as { wordSpacing?: string }).wordSpacing ?? ''}|${chars.join('')}`;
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

/** O mesmo, com o peso próprio de cada palavra (`before`: a posição da última palavra das linhas de cima). */
function weightedWidths(ctx: Ctx2D, chars: string[], style: TextStyle, words: WordStyle[], before: number): number[] {
  const out = [0];
  let word = before;
  let at = 0;
  while (at < chars.length) {
    const space = /\s/.test(chars[at]);
    let end = at + 1;
    while (end < chars.length && /\s/.test(chars[end]) === space) end++;
    if (!space) word++;
    const x = out[out.length - 1];
    const part = chars.slice(at, end);
    const pre = space ? prefixWidths(ctx, part) : inWord(ctx, style, words, word, () => prefixWidths(ctx, part));
    for (const w of pre.slice(1)) out.push(x + w);
    at = end;
  }
  return out;
}

/** Onde fica cada letra de cada linha (a mesma conta do alinhamento do drawText). */
export function layoutGlyphs(ctx: Ctx2D, lines: string[], style: TextStyle, tw: number, words?: WordStyle[]): Glyph[] {
  const { align } = style;
  const out: Glyph[] = [];
  let vi = 0;
  let word = -1;
  const heavy = !!words?.some((w) => w.weight);
  lines.forEach((line, li) => {
    const chars = graphemes(line);
    const pre = heavy ? weightedWidths(ctx, chars, style, words!, word) : prefixWidths(ctx, chars);
    const lw = pre[pre.length - 1];
    const x0 = align === 'left' ? -tw / 2 : align === 'right' ? tw / 2 - lw : -lw / 2;
    let prevSpace = true;
    let at = 0;
    chars.forEach((ch, j) => {
      const space = /\s/.test(ch);
      if (!space && prevSpace) word++, (at = 0);
      prevSpace = space;
      // A letra encosta na direita do espaço dela: o aperto entre duas letras (o "kerning") puxa a segunda para
      // perto da primeira, e a letra desenhada sozinha tem de cair onde a linha inteira a põe.
      const own = space ? pre[j + 1] - pre[j] : heavy ? inWord(ctx, style, words, word, () => prefixWidths(ctx, [ch])[1]) : prefixWidths(ctx, [ch])[1];
      out.push({ ch, line: li, x: x0 + pre[j + 1] - own, w: own, space, i: space ? -1 : vi++, word: space ? -1 : word, at: space ? -1 : at++ });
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
forgetOnCanvasLoss(() => scratchPool.clear());
function scratch(w: number, h: number, tag: string): OffscreenCanvas | null {
  if (!hasOffscreen() || w < 1 || h < 1 || w > 8192 || h > 8192) return null;
  const key = `${tag}${w}x${h}`;
  let cv = scratchPool.get(key);
  if (!cv) {
    if (scratchPool.size > 10) scratchPool.clear();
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
  const fr = L.fx as TextFxFrame;
  const paint = (g: Ctx2D, gk: FxKit) => (fr.sweep && L.part !== 'solid' ? drawSwept(g, gk, fr.sweep, (h, hk) => paintTextFx(h, c, L, k, hk)) : paintTextFx(g, c, L, k, gk));
  if (fr.look?.id === 'invert') drawInverted(ctx, kit, paint);
  else if (fr.look?.id === 'tint') drawTinted(ctx, kit, fr.look.see ?? 0, paint);
  else paint(ctx, kit);
}

// ---------- a linha que escreve ----------

const lengthCache = new Map<string, number>();
/**
 * O comprimento do contorno mais longo da letra (px do texto, na fonte do contexto). O canvas não diz: mede com um traço
 * que vai crescendo até a letra parar de ganhar tinta. Uma vez por letra e por fonte.
 */
export function outlineLength(ctx: Ctx2D, ch: string, fs: number): number {
  const M = 64;
  const font = ctx.font.replace(/(\d+(?:\.\d+)?)px/, `${M}px`);
  const key = `${font}|${ch}`;
  const hit = lengthCache.get(key);
  if (hit !== undefined) return hit * fs;
  let len = 6;
  if (hasOffscreen()) {
    const g = new OffscreenCanvas(M * 3, M * 3).getContext('2d', { willReadFrequently: true })!;
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 2;
    const ink = (dash: number[]) => {
      g.clearRect(0, 0, M * 3, M * 3);
      g.setLineDash(dash);
      g.strokeText(ch, M * 1.5, M * 1.5);
      const d = g.getImageData(0, 0, M * 3, M * 3).data;
      let sum = 0;
      for (let i = 3; i < d.length; i += 4) sum += d[i];
      return sum;
    };
    const full = ink([]) * 0.998;
    if (full > 0) {
      let lo = 0;
      let hi = M * 24;
      while (hi - lo > 1) {
        const mid = (lo + hi) / 2;
        if (ink([mid, 1e5]) >= full) hi = mid;
        else lo = mid;
      }
      len = hi / M;
    }
  }
  if (lengthCache.size > 600) lengthCache.clear();
  lengthCache.set(key, len);
  return len * fs;
}

/** O que o texto desenha neste momento: tudo, só as letras acesas, as letras inteiras (o tubo apagado) ou só a linha. */
export type TextPart = 'lit' | 'solid' | 'trace';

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
  const glyphs = layoutGlyphs(ctx, L.lines, s, tw, L.words);
  const n = L.typed?.n ?? glyphs.reduce((m, g) => (g.space ? m : m + 1), 0);
  const words = L.typed?.words ?? glyphs.reduce((m, g) => Math.max(m, g.word + 1), 0);
  // Digitando, a palavra errada antes de corrigir: as letras dela entram na linha, onde a certa sairia.
  if (fr.typo && !L.typed) glyphs.push(...typoGlyphs(ctx, glyphs, fr.typo));
  const seen = fr.typo ? fr.typo.after - 1 : Infinity;
  const tfs: (GlyphFx | null)[] = glyphs.map((g) =>
    g.space ? null : fr.glyph({ i: g.i > seen && (L.typed || g.typo) ? seen : g.i, n, word: g.word, words, ch: g.ch, x: g.x + g.w / 2, y: lineY(g.line) }),
  );
  // Apagada é só transparente, a não ser no tubo apagado do neon, que mostra a letra inteira.
  const lit = L.part === 'solid' ? () => 1 : (t: GlyphFx) => t.light ?? 1;
  const shine0 = L.part === 'solid' ? 1 : fr.light;
  fr.faded = fr.alpha * fr.light < 1 || tfs.some((t) => t && (t.alpha * (t.light ?? 1) < 1 || t.trace));
  const baseAlpha = ctx.globalAlpha * (L.whole ? 1 : Math.max(0, Math.min(1, fr.alpha * shine0)));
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
  const own = new Map((L.words ?? []).map((w) => [w.i, w]));
  const colorOf = (g: Glyph, t: GlyphFx): Paint => t.color ?? letterColor(own.get(g.word), g.at ?? -1) ?? lookFill ?? (em.has(g.word) && g.word !== L.active ? accent : s.color);

  /** Cada letra no lugar do instante, em `g` (o próprio contexto ou um canvas à parte), com `paint` ou a cor dela. */
  const weighted = !!L.words?.some((w) => w.weight);
  /** A fonte da letra `gl` em `g` (o peso próprio da palavra dela). */
  const fontOf = (g: Ctx2D, gl: Glyph) => weighted && setTextFont(g, { ...s, fontWeight: own.get(gl.word)?.weight ?? s.fontWeight });
  const paintGlyphs = (g: Ctx2D, mode: 'fill' | 'stroke', ox = 0, oy = 0, paint?: Paint, alphaMul = 1, only?: number) => {
    const a0 = g.globalAlpha;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // O desfoque de uma letra só: o filtro é em pixels do canvas, por cima do desfoque do texto inteiro.
    const f0 = g.filter;
    const blurOf = (px: number) => `blur(${Math.round(Math.hypot(px * devScale, blurPx) * 100) / 100}px)`;
    // As letras da frase de antes (uma frase virando a outra), por baixo: com a letra, o tamanho e a cor delas.
    if (fr.ghosts?.length && L.part !== 'trace' && !only) {
      for (const gh of fr.ghosts) {
        if (gh.alpha <= 0 || (mode === 'stroke' && !gh.stroke)) continue;
        setTextFont(g, gh.style);
        g.globalAlpha = a0 * (L.whole ? 1 : Math.min(1, gh.alpha)) * alphaMul;
        if (mode === 'fill') g.fillStyle = paint ?? gh.color;
        if (gh.blur * devScale > 0.05) g.filter = blurOf(gh.blur);
        g.save();
        g.translate(gh.x + ox, gh.y + oy);
        if (gh.rot) g.rotate((gh.rot * Math.PI) / 180);
        g.scale(gh.scale, gh.scale);
        if (mode === 'fill') g.fillText(gh.ch, 0, 0);
        else g.strokeText(gh.ch, 0, 0);
        g.restore();
        g.filter = f0;
      }
      setTextFont(g, s);
    }
    glyphs.forEach((gl, idx) => {
      if (only !== undefined && idx !== only) return;
      const t = tfs[idx];
      if (!t || t.alpha * lit(t) <= 0) return;
      const ch = t.ch ?? gl.ch;
      fontOf(g, gl);
      const soft = !!t.blur && t.blur * devScale > 0.05;
      if (soft) g.filter = blurOf(t.blur!);
      const cx = gl.x + gl.w / 2 + t.dx + ox;
      const cy = lineY(gl.line) + t.dy + oy;
      g.globalAlpha = a0 * (L.whole ? 1 : Math.min(1, t.alpha * lit(t))) * alphaMul;
      if (mode === 'fill') g.fillStyle = paint ?? colorOf(gl, t);
      const moved = t.rot !== 0 || t.scale !== 1 || t.scaleY !== 1;
      if (t.cut) {
        // Escondida embaixo da linha: o corte fica logo depois da perna das letras (g, p, q). Ou em cima, depois do acento.
        g.save();
        g.beginPath();
        const edge = lineY(gl.line) + oy + fs * (t.cut === 'top' ? -0.66 : 0.6);
        g.rect(cx - fs * 4, t.cut === 'top' ? edge : edge - fs * 8, fs * 8, fs * 8);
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
      if (soft) g.filter = f0;
    });
    g.globalAlpha = a0;
  };

  /** Escrever em luz: a linha que já andou no contorno de cada letra e o ponto aceso na ponta dela. */
  const drawTrace = () => {
    if (!fr.trace || L.part === 'solid' || L.part === 'lit') return;
    const { thick, dot } = fr.trace;
    // No neon, quem chama já manda a cor da linha como a cor do texto.
    const color = L.part ? s.color : (fr.trace.color ?? s.color);
    const a0 = ctx.globalAlpha;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    glyphs.forEach((gl, idx) => {
      const t = tfs[idx];
      if (!t?.trace || t.trace.a <= 0 || t.trace.p <= 0) return;
      const ch = t.ch ?? gl.ch;
      fontOf(ctx, gl);
      const len = outlineLength(ctx, ch, fs);
      const at = t.trace.p * len;
      const rest = len * 2 + fs;
      const cx = gl.x + gl.w / 2 + t.dx;
      const cy = lineY(gl.line) + t.dy;
      ctx.globalAlpha = a0 * Math.min(1, t.alpha * t.trace.a);
      ctx.lineWidth = thick;
      ctx.lineDashOffset = 0;
      ctx.setLineDash(t.trace.p >= 1 ? [] : [Math.max(0.01, at), rest]);
      ctx.strokeText(ch, cx, cy);
      if (!dot || t.trace.p >= 1) return;
      // O ponto: um traço de comprimento quase zero, com a ponta redonda, na posição em que a linha está.
      ctx.setLineDash([0.01, rest]);
      ctx.lineDashOffset = -at;
      ctx.lineWidth = thick * 2.6;
      if (!L.part) {
        ctx.shadowColor = color;
        ctx.shadowBlur = thick * 5 * devScale;
        ctx.strokeStyle = '#ffffff';
      }
      ctx.strokeText(ch, cx, cy);
      ctx.strokeStyle = color;
      kit.noShadow();
    });
    ctx.restore();
  };
  if (L.part === 'trace') {
    drawTrace();
    ctx.filter = 'none';
    return;
  }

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

  // Vídeo na letra: sem o quadro de trás (no 3D), sai o texto comum.
  if (look?.fill && kit.behind && kit.base && kit.frame) {
    const cells = glyphs.flatMap((g, idx) => {
      const t = tfs[idx];
      if (!t || t.alpha * lit(t) <= 0) return [];
      const r = Math.max(g.w, fs) * 1.2 * Math.max(1, t.scale) + (t.blur ?? 0) * 3;
      return [{ idx, i: g.i, x: g.x + g.w / 2 + t.dx, y: lineY(g.line) + t.dy, r }];
    });
    if (drawVideoFill(ctx, { ...kit, behind: kit.behind, base: kit.base, frame: kit.frame }, fs, look.fill, cells, paintGlyphs, () => {
      for (const o of textOutlines(s)) {
        ctx.strokeStyle = o.color;
        ctx.lineWidth = o.width;
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        paintGlyphs(ctx, 'stroke');
      }
    })) {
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

  drawTrace();
  drawCursor();
  ctx.filter = 'none';

  /** O cursor de digitação: uma barra fina logo depois da última letra que apareceu. */
  function drawCursor() {
    const cur = fr.cursor;
    if (!cur || !cur.on) return;
    const visible = glyphs.filter((g) => !g.space);
    let x: number;
    let line: number;
    const slip = fr.typo && visible.filter((g) => (L.typed ? g.i >= fr.typo!.after : g.typo)).at(-1);
    if (slip) {
      x = slip.x + slip.w + fs * 0.04;
      line = slip.line;
    } else if (cur.after < 0 || !visible.length) {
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
    ctx.fillStyle = cur.color ?? s.color;
    const w = cur.width ?? Math.max(1.5, fs * 0.07);
    ctx.fillRect(x, lineY(line) - fs * 0.48, w, fs * 0.96);
    ctx.filter = prevFilter;
  }
}

type GlyphPainter = (g: Ctx2D, mode: 'fill' | 'stroke', ox?: number, oy?: number, paint?: Paint, alphaMul?: number, only?: number) => void;

/** Copia a fonte do contexto para outro (o canvas à parte desenha as mesmas letras). */
function copyFont(from: Ctx2D, to: Ctx2D): void {
  to.font = from.font;
  (to as { letterSpacing?: string }).letterSpacing = (from as { letterSpacing?: string }).letterSpacing ?? '0px';
  (to as { wordSpacing?: string }).wordSpacing = (from as { wordSpacing?: string }).wordSpacing ?? '0px';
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
  const layer = paintApart(ctx, kit, 'inv', paint);
  if (!layer) {
    ctx.globalCompositeOperation = 'difference';
    paint(ctx, kit);
    return;
  }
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
 * Cor transparente: o texto inteiro à parte, na cor dele, escurecido pela luz do que está atrás (cor × (1 − luz)): o
 * escuro da cena deixa a cor pura, e o claro aparece escuro dentro da letra. Sem o quadro de trás (no 3D), sai o texto comum.
 */
function drawTinted(ctx: Ctx2D, kit: FxKit, see: number, paint: (g: Ctx2D, kit: FxKit) => void): void {
  const cv = ctx.canvas as { width: number; height: number };
  const { behind, base, frame } = kit;
  const layer = behind && base && frame ? paintApart(ctx, kit, 'tint', paint) : null;
  const dark = layer && scratch(cv.width, cv.height, 'tint-dark');
  if (!behind || !base || !frame || !layer || !dark) return paint(ctx, kit);
  const g = dark.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, cv.width, cv.height);
  // A cor passa um pixel da beirada (o recorte abaixo tira): sem isso, a borda da letra ganharia um fio claro.
  for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1], [0, 0]]) g.drawImage(layer, x!, y!);
  if (see > 0) {
    const inv = scratch(cv.width, cv.height, 'tint-light');
    if (inv) {
      const ig = inv.getContext('2d')!;
      ig.setTransform(1, 0, 0, 1, 0, 0);
      ig.globalAlpha = 1;
      ig.fillStyle = '#fff';
      ig.fillRect(0, 0, cv.width, cv.height);
      ig.globalAlpha = Math.min(1, see);
      ig.filter = 'grayscale(1) invert(1)';
      ig.drawImage(behind, base.e, base.f, frame.w * base.a, frame.h * base.d);
      ig.filter = 'none';
      g.globalCompositeOperation = 'multiply';
      g.drawImage(inv, 0, 0);
    }
  }
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(layer, 0, 0);
  g.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  kit.noShadow();
  ctx.drawImage(dark, 0, 0);
  ctx.restore();
}

/**
 * Revelar na diagonal: o texto num canvas à parte, apagado do lado de lá de uma borda macia e inclinada que atravessa o
 * texto inteiro no tempo da entrada. Sem canvas à parte, sai o texto comum (só com as letras subindo).
 */
function drawSwept(ctx: Ctx2D, kit: FxKit, sw: NonNullable<TextFxFrame['sweep']>, paint: (g: Ctx2D, kit: FxKit) => void): void {
  const layer = paintApart(ctx, kit, 'sweep', paint);
  if (!layer) return paint(ctx, kit);
  const lc = layer.getContext('2d')!;
  const a = (sw.angle * Math.PI) / 180;
  const dx = Math.cos(a) * (sw.back ? -1 : 1);
  const dy = Math.sin(a);
  // Metade do texto medida na direção em que a borda anda, com a folga das letras que ainda estão subindo.
  const half = (Math.abs(dx) * kit.tw + Math.abs(dy) * kit.th) / 2 + kit.th * 0.2;
  const edge = Math.max(0.5, sw.edge);
  const front = -half + (half * 2 + edge) * sw.p;
  const cy = kit.top + kit.th / 2;
  const at = (d: number): [number, number] => [dx * d, cy + dy * d];
  const g = lc.createLinearGradient(...at(front - edge), ...at(front));
  // A borda desce em curva (sem quina no começo nem no fim).
  for (let i = 0; i <= 8; i++) {
    const u = i / 8;
    g.addColorStop(u, `rgba(0,0,0,${Math.round((1 - u * u * (3 - 2 * u)) * 1000) / 1000})`);
  }
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.shadowColor = 'rgba(0,0,0,0)';
  lc.filter = 'none';
  lc.globalAlpha = 1;
  lc.globalCompositeOperation = 'destination-in';
  const T = ctx.getTransform();
  lc.setTransform(T);
  lc.fillStyle = g;
  const inv = T.inverse();
  const corners = [[0, 0], [layer.width, 0], [0, layer.height], [layer.width, layer.height]].map(([x, y]) => [inv.a * x + inv.c * y + inv.e, inv.b * x + inv.d * y + inv.f]);
  const x0 = Math.min(...corners.map((q) => q[0]));
  const y0 = Math.min(...corners.map((q) => q[1]));
  lc.fillRect(x0, y0, Math.max(...corners.map((q) => q[0])) - x0, Math.max(...corners.map((q) => q[1])) - y0);
  lc.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  kit.noShadow();
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

/** O texto num canvas à parte do tamanho do quadro, com a mesma fonte, opacidade e sombra. null: sem canvas à parte. */
function paintApart(ctx: Ctx2D, kit: FxKit, tag: string, paint: (g: Ctx2D, kit: FxKit) => void): OffscreenCanvas | null {
  const cv = ctx.canvas as { width: number; height: number };
  const layer = scratch(cv.width, cv.height, tag);
  if (!layer) return null;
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
  return layer;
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

/** Pinta `src` em volta de `g` espelhado para os lados: fora do quadro o vídeo continua, sem borda nem buraco. */
function mirrorTiles(g: Ctx2D, src: OffscreenCanvas, x: number, y: number, w: number, h: number, box: Box): void {
  for (let i = Math.floor((box.x - x) / w); x + i * w < box.x + box.w; i++) {
    for (let j = Math.floor((box.y - y) / h); y + j * h < box.y + box.h; j++) {
      const [fx, fy] = [i % 2 ? -1 : 1, j % 2 ? -1 : 1];
      g.setTransform(fx, 0, 0, fy, x + (i + (fx < 0 ? 1 : 0)) * w, y + (j + (fy < 0 ? 1 : 0)) * h);
      g.drawImage(src, 0, 0, w, h);
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}
type Box = { x: number; y: number; w: number; h: number };

/**
 * Vídeo na letra: cada letra é uma janela para outro pedaço do quadro (com o tamanho, o lugar e a luz escolhidos), com
 * uma sombra que a separa da cena e um brilho da cor do que está dentro dela. O vídeo de dentro fica sempre em pé, mesmo
 * com o texto girado. false: sem canvas à parte (quem chamou desenha o texto comum).
 */
function drawVideoFill(
  ctx: Ctx2D,
  kit: FxKit & { behind: OffscreenCanvas; base: DOMMatrix; frame: { w: number; h: number } },
  fs: number,
  fill: VideoFill,
  cells: { idx: number; i: number; x: number; y: number; r: number }[],
  paintGlyphs: GlyphPainter,
  outlines: () => void,
): boolean {
  const cv = ctx.canvas as { width: number; height: number };
  const all = scratch(cv.width, cv.height, 'vfill');
  const one = scratch(cv.width, cv.height, 'vfill1');
  if (!all || !one) return false;
  const T = ctx.getTransform();
  const dev = Math.hypot(T.a, T.b) || 1;
  /** A caixa de cada letra em pixels do canvas (redonda: vale com o texto girado). */
  const boxOf = (c: { x: number; y: number; r: number }): Box | null => {
    const r = c.r * Math.max(dev, Math.hypot(T.c, T.d));
    const [cx, cy] = [T.a * c.x + T.c * c.y + T.e, T.b * c.x + T.d * c.y + T.f];
    const [x0, y0] = [Math.max(0, Math.floor(cx - r)), Math.max(0, Math.floor(cy - r))];
    const [x1, y1] = [Math.min(cv.width, Math.ceil(cx + r)), Math.min(cv.height, Math.ceil(cy + r))];
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };
  // O quadro do projeto em pixels deste canvas e o vídeo de dentro, crescendo em volta do meio do texto.
  const fw = kit.frame.w * kit.base.a;
  const fh = kit.frame.h * kit.base.d;
  const { zoom } = fill;
  const place = (i: number): [number, number] => {
    // Os pedaços das letras vizinhas caem longe um do outro (sequência da razão áurea), sempre os mesmos.
    const sx = fill.spread * (((i * 0.618034 + 0.5) % 1) - 0.5);
    const sy = fill.spread * 0.7 * (((i * 0.754878 + 0.5) % 1) - 0.5);
    return [T.e + (kit.base.e - T.e - (fill.x + sx) * fw) * zoom, T.f + (kit.base.f - T.f - (fill.y + sy) * fh) * zoom];
  };
  const clear = (g: Ctx2D, box?: Box) => {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.filter = 'none';
    if (box) g.clearRect(box.x, box.y, box.w, box.h);
    else g.clearRect(0, 0, cv.width, cv.height);
  };
  /** As letras de `only` (ou todas) preenchidas, em `g`, dentro da caixa. */
  const fillIn = (g: Ctx2D, box: Box, i: number, only?: number) => {
    g.save();
    g.beginPath();
    g.rect(box.x, box.y, box.w, box.h);
    g.clip();
    g.setTransform(T);
    copyFont(ctx, g);
    g.filter = ctx.filter;
    paintGlyphs(g, 'fill', 0, 0, '#000', 1, only);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.filter = fill.light !== 1 ? `brightness(${Math.max(0, fill.light).toFixed(3)})` : 'none';
    g.globalCompositeOperation = 'source-atop';
    const [x, y] = place(i);
    mirrorTiles(g, kit.behind, x, y, fw * zoom, fh * zoom, box);
    g.restore();
  };
  const boxes = cells.flatMap((c) => {
    const box = boxOf(c);
    return box ? [{ ...c, box }] : [];
  });
  if (!boxes.length) return true;
  const x0 = Math.min(...boxes.map((b) => b.box.x));
  const y0 = Math.min(...boxes.map((b) => b.box.y));
  const whole: Box = { x: x0, y: y0, w: Math.max(...boxes.map((b) => b.box.x + b.box.w)) - x0, h: Math.max(...boxes.map((b) => b.box.y + b.box.h)) - y0 };
  const ag = all.getContext('2d')!;
  clear(ag);
  if (fill.spread <= 0) fillIn(ag, whole, 0);
  else {
    const og = one.getContext('2d')!;
    for (const c of boxes) {
      clear(og, c.box);
      fillIn(og, c.box, c.i, c.idx);
      ag.drawImage(one, c.box.x, c.box.y, c.box.w, c.box.h, c.box.x, c.box.y, c.box.w, c.box.h);
    }
  }

  const filter = ctx.filter;
  const a0 = ctx.globalAlpha;
  const put = () => ctx.drawImage(all, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = 'none';
  if (fill.shadow > 0) {
    // Só a sombra: o desenho fica fora do quadro e ela cai no lugar. Uma justa, que recorta a letra, e uma larga e macia.
    const far = cv.width * 2;
    const drop = (blur: number, off: number, power: number) => {
      ctx.shadowColor = `rgba(0,0,0,${(power * fill.shadow).toFixed(3)})`;
      ctx.shadowBlur = fs * blur * dev;
      ctx.shadowOffsetX = far + fs * off * dev;
      ctx.shadowOffsetY = fs * off * dev;
      ctx.drawImage(all, -far, 0);
    };
    drop(0.22, 0.05, 0.75);
    drop(0.06, 0.025, 0.9);
    kit.noShadow();
  }
  if (fill.glow > 0) {
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = a0 * fill.glow;
    ctx.filter = `blur(${(fs * 0.16 * dev).toFixed(2)}px) saturate(1.4)`;
    put();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = a0;
    ctx.filter = 'none';
  }
  ctx.setTransform(T);
  ctx.filter = filter;
  outlines();
  ctx.filter = 'none';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  put();
  ctx.restore();
  return true;
}
