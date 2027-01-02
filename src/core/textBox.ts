// A caixa do texto (style.box): o Fundo do texto que cresce com a frase, com folga, cantos, rabicho, contorno e sombra
// só dela. Sem `box`, a caixa é a de sempre (0,45 e 0,2 da letra de folga, cantos de 0,3). Quem mede as letras é o
// layoutText (render.ts), que guarda em `TextLayout.box` o tamanho da caixa e o lugar do texto dentro dela; aqui fica a
// conta que não depende da fonte e o desenho da caixa, um só para a prévia, a placa, o 3D e a exportação.

import type { TextStyle } from './model';
import { ERASE, graphemes, type TypingClock } from './typing';
import { type LayerShadow, normalizeShadow, SHADOW_LIMITS } from './layerExtras';

export interface TextTail {
  side: 'left' | 'right';
  at: 'top' | 'bottom';
  /** A altura do rabicho (px). */
  size: number;
}

/** A sombra só da caixa (a mesma da camada, sem o tamanho). */
export type BoxShadow = Omit<LayerShadow, 'spread'>;

export interface TextBox {
  /** Folga dos lados e de cima/baixo (px). Sem: 0,45 e 0,2 do tamanho da letra. */
  padX?: number;
  padY?: number;
  /** Cantos (px): um número para os quatro ou [cima esq., cima dir., baixo dir., baixo esq.]. Sem: 0,3 da letra. */
  radius?: number | [number, number, number, number];
  /** Largura máxima da caixa, com a folga (px): o texto quebra linha sozinho. Sem: a do texto. */
  maxWidth?: number;
  /** A caixa nunca fica menor que isto (px). */
  minWidth?: number;
  minHeight?: number;
  tail?: TextTail;
  /** Contorno da caixa (cor) e a espessura (px). */
  stroke?: string;
  strokeWidth?: number;
  shadow?: BoxShadow;
  /** Para onde a caixa cresce na vertical (o outro lado fica parado). Sem: do meio. Para os lados, é o `anchor` do título. */
  grow?: 'up' | 'down';
  /** A caixa acompanha as letras do Digitando e do Apagando. */
  typing?: boolean;
  /** Quanto a caixa leva para crescer quando acompanha a digitação (s). */
  growTime?: number;
  /** Espaço guardado no canto de baixo, à direita, para a hora e o visto (largura em px). */
  corner?: number;
  /** Espaço guardado em cima do texto, para o nome de quem mandou (altura em px). */
  head?: number;
}

export const BOX_KEYS = ['padX', 'padY', 'radius', 'maxWidth', 'minWidth', 'minHeight', 'tail', 'stroke', 'strokeWidth', 'shadow', 'grow', 'typing', 'growTime', 'corner', 'head'] as const;
export const BOX_LIMITS = { padX: [0, 200], padY: [0, 200], radius: [0, 200], maxWidth: [0, 4000], minWidth: [0, 4000], minHeight: [0, 4000], tail: [4, 200], strokeWidth: [0, 40], growTime: [0, 1], corner: [0, 1000], head: [0, 1000] } as const;
/** Os que são só um número (sem os cantos e o rabicho). */
export const BOX_NUMBERS = ['padX', 'padY', 'maxWidth', 'minWidth', 'minHeight', 'strokeWidth', 'growTime', 'corner', 'head'] as const;
export const GROW_TIME = 0.12;
export const DEFAULT_BOX_SHADOW: BoxShadow = { color: '#000000', x: 0, y: 3, blur: 10, power: 25 };

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const r1 = (v: number) => Math.round(v * 10) / 10;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Folga da caixa (px): a pedida ou a de sempre. */
export const boxPad = (s: TextStyle): [number, number] => [s.box?.padX ?? s.fontSize * 0.45, s.box?.padY ?? s.fontSize * 0.2];
/** Os quatro cantos (px), de cima à esquerda no sentido do relógio. */
export function boxCorners(s: TextStyle): [number, number, number, number] {
  const r = s.box?.radius ?? s.fontSize * 0.3;
  return Array.isArray(r) ? r : [r, r, r, r];
}

const NO_ZERO = new Set<string>(['maxWidth', 'minWidth', 'minHeight', 'corner', 'head']);

/**
 * A caixa como fica guardada: `raw` por cima de `base` (uma chave em null volta ao padrão). undefined: sem ajuste nenhum,
 * a caixa de sempre.
 */
export function normalizeBox(raw: unknown, base?: TextBox): TextBox | undefined {
  if (raw === undefined) return base;
  if (!isObj(raw)) return undefined;
  const out: Record<string, unknown> = { ...base };
  for (const k of BOX_NUMBERS) {
    if (!(k in raw)) continue;
    const v = raw[k];
    const [lo, hi] = BOX_LIMITS[k];
    if (isNum(v) && !(v <= 0 && NO_ZERO.has(k))) out[k] = k === 'growTime' ? Math.round(clamp(v, lo, hi) * 1000) / 1000 : r1(clamp(v, lo, hi));
    else delete out[k];
  }
  if ('radius' in raw) {
    const v = raw.radius;
    const one = (n: unknown) => r1(clamp(isNum(n) ? n : 0, ...BOX_LIMITS.radius));
    if (isNum(v)) out.radius = one(v);
    else if (Array.isArray(v) && v.length === 4) out.radius = v.every((n) => n === v[0]) ? one(v[0]) : v.map(one);
    else delete out.radius;
  }
  if ('tail' in raw) {
    const t = raw.tail;
    if (isObj(t)) {
      const old = base?.tail;
      const size = isNum(t.size) ? t.size : (old?.size ?? 28);
      out.tail = { side: t.side === 'right' || t.side === 'left' ? t.side : (old?.side ?? 'left'), at: t.at === 'top' || t.at === 'bottom' ? t.at : (old?.at ?? 'bottom'), size: r1(clamp(size, ...BOX_LIMITS.tail)) };
    } else delete out.tail;
  }
  if ('stroke' in raw) {
    if (typeof raw.stroke === 'string' && raw.stroke.trim()) out.stroke = raw.stroke.trim();
    else delete out.stroke;
  }
  if (out.stroke && out.strokeWidth === undefined) out.strokeWidth = 3;
  if ('shadow' in raw) {
    const sh = normalizeShadow(raw.shadow, { spread: 0, ...(base?.shadow ?? DEFAULT_BOX_SHADOW) });
    if (sh) out.shadow = { color: sh.color, x: sh.x, y: sh.y, blur: sh.blur, power: sh.power };
    else delete out.shadow;
  }
  if ('grow' in raw) {
    if (raw.grow === 'up' || raw.grow === 'down') out.grow = raw.grow;
    else delete out.grow;
  }
  if ('typing' in raw) {
    if (raw.typing === true) out.typing = true;
    else delete out.typing;
  }
  return Object.keys(out).length ? (out as TextBox) : undefined;
}

/** O que há de errado num `style.box` pedido (frases para a IA). */
export function boxErrors(raw: unknown, isColor: (v: string) => boolean): string[] {
  if (raw === null) return [];
  if (!isObj(raw)) return ['style.box deve ser um objeto (ou null: volta à caixa de sempre).'];
  const out: string[] = [];
  const range = (name: string, v: unknown, [lo, hi]: readonly [number, number]) => {
    if (!isNum(v) || v < lo || v > hi) out.push(`style.box.${name} vai de ${lo} a ${hi}.`);
  };
  for (const [k, v] of Object.entries(raw)) {
    if (!(BOX_KEYS as readonly string[]).includes(k)) out.push(`style.box.${k} não existe (use ${BOX_KEYS.join(', ')}).`);
    else if (v === null) continue;
    else if ((BOX_NUMBERS as readonly string[]).includes(k)) range(k, v, BOX_LIMITS[k as (typeof BOX_NUMBERS)[number]]);
    else if (k === 'radius') {
      if (Array.isArray(v)) v.length === 4 ? v.forEach((n) => range('radius', n, BOX_LIMITS.radius)) : out.push('style.box.radius: um número ou quatro ([cima esq., cima dir., baixo dir., baixo esq.]).');
      else range('radius', v, BOX_LIMITS.radius);
    } else if (k === 'tail') {
      if (!isObj(v)) out.push('style.box.tail: {"side":"left"|"right","at":"top"|"bottom","size"?} ou null.');
      else {
        if (v.side !== undefined && v.side !== 'left' && v.side !== 'right') out.push('style.box.tail.side: left ou right.');
        if (v.at !== undefined && v.at !== 'top' && v.at !== 'bottom') out.push('style.box.tail.at: top ou bottom.');
        if (v.size !== undefined) range('tail.size', v.size, BOX_LIMITS.tail);
      }
    } else if (k === 'stroke') {
      if (typeof v !== 'string' || (v !== '' && !isColor(v.trim()))) out.push('style.box.stroke (contorno da caixa) deve ser uma cor CSS ou "".');
    } else if (k === 'shadow') {
      if (!isObj(v)) out.push('style.box.shadow: {"color"?,"x"?,"y"?,"blur"?,"power"?} ou null.');
      else {
        for (const [q, n] of Object.entries(v)) {
          if (q === 'color') {
            if (typeof n !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(n.trim())) out.push('style.box.shadow.color deve ser #rrggbb.');
          } else if (q === 'x' || q === 'y' || q === 'blur' || q === 'power') range(`shadow.${q}`, n, SHADOW_LIMITS[q]);
          else out.push(`style.box.shadow.${q} não existe (use color, x, y, blur, power).`);
        }
      }
    } else if (k === 'grow' && v !== 'up' && v !== 'down') out.push('style.box.grow: up, down ou null (do meio).');
    else if (k === 'typing' && typeof v !== 'boolean') out.push('style.box.typing deve ser true ou false.');
  }
  return out;
}

/** A caixa num quadro `u` vezes maior (a troca de formato). */
export function scaleBox(b: TextBox, u: number): TextBox {
  const px = (v: number) => v * u;
  const out: Record<string, unknown> = { ...b };
  for (const k of BOX_NUMBERS) if (k !== 'growTime' && b[k] !== undefined) out[k] = px(b[k]!);
  if (b.radius !== undefined) out.radius = Array.isArray(b.radius) ? b.radius.map(px) : px(b.radius);
  if (b.tail) out.tail = { ...b.tail, size: px(b.tail.size) };
  if (b.shadow) out.shadow = { ...b.shadow, x: px(b.shadow.x), y: px(b.shadow.y), blur: px(b.shadow.blur) };
  return normalizeBox(out)!;
}

// ---------- a medida ----------

/** Tamanho do que vai dentro da caixa: as linhas (largura de cada uma) e o espaço guardado no canto. */
export function boxContent(widths: number[], lineHeight: number, align: TextStyle['align'], corner = 0, room = Infinity): [number, number] {
  const w = Math.max(0, ...widths);
  const h = lineHeight * Math.max(1, widths.length);
  if (!corner) return [w, h];
  // A hora fica do lado da última linha quando cabe; senão, embaixo dela (a caixa ganha uma linha).
  const last = widths[widths.length - 1] ?? 0;
  const beside = align === 'left' ? last + corner : align === 'center' ? last + corner * 2 : Infinity;
  return beside <= Math.max(w, room) ? [Math.max(w, beside), h] : [Math.max(w, corner), h + lineHeight];
}

/** O texto digitado até a letra `n` (sem contar espaços), com o que foi escrito errado depois dela: as linhas que já têm letra. */
export function typedLines(lines: string[], n: number, wrong = '', glue = false): string[] {
  const out: string[] = [];
  let left = n;
  let ended = true;
  for (const line of lines) {
    if (left <= 0) break;
    const chars = graphemes(line);
    let end = chars.length;
    for (let i = 0; i < chars.length; i++) {
      if (/^\s+$/.test(chars[i])) continue;
      if (--left === 0) {
        end = i + 1;
        ended = !chars.slice(end).join('').trim();
        break;
      }
    }
    out.push(chars.slice(0, end).join(''));
  }
  // O erro sai onde a letra certa sairia: na mesma linha, ou na próxima se a de agora acabou.
  if (wrong && (glue || !ended) && out.length) out[out.length - 1] += (glue ? '' : ' ') + wrong;
  else if (wrong) out.push(...lines.slice(out.length).slice(0, Math.max(0, lines.slice(out.length).findIndex((l) => l.trim()))), wrong);
  return out.length ? out : [''];
}

/**
 * O tamanho do conteúdo no instante `local`, crescendo em `grow` segundos: a caixa já está pronta quando a letra aparece,
 * e encolhe depois que ela some. Sai só do instante, sem guardar nada: igual indo e voltando na linha do tempo.
 */
export function growingSize(size: (s: TypingClock['first']) => [number, number], k: TypingClock, local: number, grow: number): [number, number] {
  const soft = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
  const now = k.done ? k.strokes[k.done - 1] : k.first;
  if (grow <= 0) return size(now);
  // De quando o tamanho já assentou para cá: cada tecla soma (ou tira) o pedaço dela.
  let i = k.done;
  while (i > 0 && k.strokes[i - 1].t > local - grow) i--;
  let before = size(i ? k.strokes[i - 1] : k.first);
  const out: [number, number] = [...before];
  for (; i < k.strokes.length && k.strokes[i].t - grow < local; i++) {
    const s = k.strokes[i];
    const next = size(s);
    const at = soft((local - (s.key === ERASE ? s.t : s.t - grow)) / grow);
    out[0] += (next[0] - before[0]) * at;
    out[1] += (next[1] - before[1]) * at;
    before = next;
  }
  return out;
}

// ---------- o desenho ----------

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Quanto o rabicho sai para o lado, em relação à altura dele. */
const TAIL_OUT = 0.72;

/** Até onde o rabicho, o contorno e a sombra passam da caixa (px): a folga da imagem do texto. */
export function boxReach(s: TextStyle): number {
  const b = s.box;
  if (!b) return 0;
  const sh = b.shadow?.power ? b.shadow : undefined;
  return Math.max(b.tail ? b.tail.size * TAIL_OUT : 0, 0) + (b.stroke ? (b.strokeWidth ?? 0) : 0) + (sh ? Math.max(Math.abs(sh.x), Math.abs(sh.y)) + sh.blur * 1.5 : 0);
}

/** O contorno da caixa com os quatro cantos e o rabicho, num traçado só (a cor transparente e o contorno saem inteiros). */
export function boxPath(ctx: Ctx2D, x: number, y: number, w: number, h: number, corners: readonly number[], tail?: TextTail): void {
  const most = Math.min(w, h) / 2;
  const r = corners.map((v) => Math.max(0, Math.min(v, most)));
  const pts: [number, number][] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const tailAt = !tail ? -1 : tail.at === 'top' ? (tail.side === 'left' ? 0 : 1) : tail.side === 'right' ? 2 : 3;
  // O rabicho não invade o canto do outro lado.
  const other = tailAt < 0 ? 0 : r[3 - tailAt];
  const size = tail ? Math.max(0, Math.min(tail.size, h - other)) : 0;
  const out = size * TAIL_OUT * (tail?.side === 'left' ? -1 : 1);
  const down = tail?.at === 'top' ? size : -size;
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y);
  for (const i of [1, 2, 3, 0]) {
    const [px, py] = pts[i];
    // O próximo vértice (depois do último, volta ao meio de cima).
    const [nx, ny] = i === 0 ? [x + w / 2, y] : pts[(i + 1) % 4];
    if (i !== tailAt || size <= 0) {
      if (r[i]) ctx.arcTo(px, py, nx, ny, r[i]);
      else ctx.lineTo(px, py);
      continue;
    }
    const tip = size * 0.1;
    // Pelo lado de cima ou de baixo se chega na ponta (cantos 1 e 3) ou se sai dela (2 e 0).
    if (i === 1 || i === 3) {
      ctx.arcTo(px + out, py, px, py + down, tip);
      ctx.lineTo(px, py + down);
    } else {
      ctx.lineTo(px, py + down);
      ctx.arcTo(px + out, py, nx, py, tip);
    }
  }
  ctx.closePath();
}

/** Pinta a caixa de `w`×`h` com o meio em (0, `y`) do contexto, que já está no lugar, no giro e no tamanho do texto. */
export function paintBox(ctx: Ctx2D, s: TextStyle, w: number, h: number, y: number): void {
  const b = s.box;
  const line = b?.stroke && b.strokeWidth ? b.strokeWidth : 0;
  if (!s.background && !line) return;
  boxPath(ctx, -w / 2, y - h / 2, w, h, boxCorners(s), b?.tail);
  const sh = b?.shadow;
  if (sh?.power) {
    // A sombra do canvas não acompanha o giro nem o tamanho do contexto: vai à mão, em pixels dele.
    const m = ctx.getTransform();
    ctx.shadowColor = `${sh.color}${Math.round((Math.min(100, sh.power) / 100) * 255).toString(16).padStart(2, '0')}`;
    ctx.shadowBlur = sh.blur * (Math.hypot(m.a, m.b) || 1);
    ctx.shadowOffsetX = m.a * sh.x + m.c * sh.y;
    ctx.shadowOffsetY = m.b * sh.x + m.d * sh.y;
  }
  if (s.background) {
    ctx.fillStyle = s.background;
    ctx.fill();
  }
  if (line) {
    if (s.background) ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.strokeStyle = b!.stroke!;
    ctx.lineWidth = line;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}
