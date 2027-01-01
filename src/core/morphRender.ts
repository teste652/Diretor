// Uma frase virando a outra (src/core/morph.ts) no desenho: mede as letras dos dois títulos como estão na tela e monta
// o quadro das letras do instante (as que ficam andando, as que saem, as que entram). Quem chama é o layoutText
// (render.ts): daí em diante o texto sai pelo mesmo caminho dos efeitos de texto (textFxRender.ts), na prévia, na placa
// de vídeo e na exportação.

import { rootProject, settleClip } from './attach';
import { originalId } from './layerExtras';
import { findClip, type Project, type TextStyle, type TitleClip } from './model';
import { mixHex, type MorphGlyph, morphPlan, type MorphPlan, type MorphSpec, morphStart, morphSources } from './morph';
import { ease } from './properties';
import { setTextFont, type TextLayout } from './render';
import type { GhostGlyph, GlyphFx, TextFxFrame } from './textFx';
import { layoutGlyphs } from './textFxRender';
import { letterColor } from './words';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Layout = (ctx: Ctx2D, p: Project, c: TitleClip, t: number) => TextLayout;

/** O título não aparece neste instante: é a frase de antes e a seguinte já nasceu dela, ou a passagem dele ainda não começou. */
export function hiddenByMorph(p: Project, c: TitleClip, t: number): boolean {
  if (c.morph && t < morphStart(c)) return true;
  const gone = morphSources(p).get(originalId(c.id));
  return gone !== undefined && t >= gone;
}

const DEG = Math.PI / 180;

/** Um título na tela: de px do texto (a partir do meio dele) para px do projeto, e de volta. */
interface Side {
  L: TextLayout;
  style: TextStyle;
  sx: number;
  sy: number;
  cos: number;
  sin: number;
  /** O meio das linhas dentro da caixa própria (style.box), a partir do meio do título. */
  ox: number;
  oy: number;
  /** As letras visíveis: a letra, a linha, a palavra e o meio dela (px do texto). */
  glyphs: { ch: string; line: number; word: number; at: number; x: number; y: number }[];
}

function sideOf(ctx: Ctx2D, c: TitleClip, L: TextLayout): Side {
  setTextFont(ctx, c.style);
  const a = (L.turn ?? 0) * DEG;
  const top = -(L.textHeight ?? L.height) / 2;
  return {
    L,
    style: c.style,
    sx: L.scale * (L.stretch?.[0] ?? 1) || 1,
    sy: L.scale * (L.stretch?.[1] ?? 1) || 1,
    cos: Math.cos(a),
    sin: Math.sin(a),
    ox: L.box?.tx ?? 0,
    oy: L.box?.ty ?? 0,
    glyphs: layoutGlyphs(ctx, L.lines, c.style, L.textWidth ?? L.width, L.words)
      .filter((g) => !g.space)
      .map((g) => ({ ch: g.ch, line: g.line, word: g.word, at: g.at ?? 0, x: g.x + g.w / 2, y: top + L.lineHeight * (g.line + 0.5) })),
  };
}
const toFrame = (s: Side, tx: number, ty: number): [number, number] => {
  const [x, y] = [tx + s.ox, ty + s.oy];
  return [s.L.cx + x * s.sx * s.cos - y * s.sy * s.sin, s.L.cy + x * s.sx * s.sin + y * s.sy * s.cos];
};
const toText = (s: Side, X: number, Y: number): [number, number] => {
  const [dx, dy] = [X - s.L.cx, Y - s.L.cy];
  return [(dx * s.cos + dy * s.sin) / s.sx - s.ox, (-dx * s.sin + dy * s.cos) / s.sy - s.oy];
};
const onFrame = (s: Side): MorphGlyph[] => s.glyphs.map((g) => ({ ch: g.ch, line: g.line, x: toFrame(s, g.x, g.y)[0], y: toFrame(s, g.x, g.y)[1] }));
const spanOf = (s: Side): [number, number] => {
  const w = (s.L.textWidth ?? s.L.width) / 2;
  const [a, b] = [toFrame(s, -w, 0)[0], toFrame(s, w, 0)[0]];
  return [Math.min(a, b), Math.max(a, b)];
};

interface MorphState {
  m: MorphSpec;
  plan: MorphPlan;
  src: Side;
  dst: Side;
  srcClip: TitleClip;
  /** Cada letra da frase de antes no espaço do título novo (px do texto dele). */
  at: [number, number][];
  /** A letra de antes em relação à nova: o tamanho na tela, e o giro (graus). */
  size: number;
  rot: number;
}

/** O mais tarde que a passagem pode acabar, sem medir as letras (para não medir a frase de antes o clipe inteiro). */
function latest(m: MorphSpec, p: Project, L: TextLayout): number {
  const far = (Math.max(p.settings.width, p.settings.height) * 2) / 1000;
  const lines = Math.max(0, L.lines.length - 1);
  return Math.max(m.stayWait + m.stayTime, m.leaveStep * far + m.leaveTime, m.enterWait + m.enterStep * far + m.enterLine * lines + m.enterTime);
}

/** Os dois títulos medidos no instante `t` e a conta das letras. null: o título de antes não existe mais. */
function morphState(ctx: Ctx2D, p: Project, c: TitleClip, t: number, L: TextLayout, layout: Layout): MorphState | null {
  const m = c.morph!;
  const root = rootProject(p);
  const raw = findClip(root, m.from);
  if (!raw || raw.kind !== 'title') return null;
  // A frase de antes como estava no fim dela (ou agora, se ainda não acabou): parada no lugar, sem os efeitos dela.
  const ts = Math.min(t, raw.start + raw.duration);
  const srcClip = { ...settleClip(root, raw, ts), textFx: undefined, morph: undefined } as TitleClip;
  const src = sideOf(ctx, srcClip, layout(ctx, p, srcClip, ts));
  const dst = sideOf(ctx, c, L);
  const plan = morphPlan(m, onFrame(src), onFrame(dst), spanOf(src), spanOf(dst));
  const at = src.glyphs.map((g) => toText(dst, ...toFrame(src, g.x, g.y)));
  return { m, plan, src, dst, srcClip, at, size: src.sy / dst.sy, rot: (src.L.turn ?? 0) - (dst.L.turn ?? 0) };
}

const NONE: GlyphFx = { dx: 0, dy: 0, scale: 1, scaleY: 1, rot: 0, alpha: 1 };
/** O andamento (0 a 1, já com a curva) de uma letra que começa em `at` e leva `time`. */
const progress = (tau: number, at: number, time: number, kind: MorphSpec['stayEase'], curve?: MorphSpec['stayCurve']): number => {
  const u = (tau - at) / Math.max(1e-6, time);
  return u <= 0 ? 0 : u >= 1 ? 1 : ease(kind, u, curve);
};
/** A cor de uma letra do título: a da palavra dela, a de destaque ou a do texto. */
const colorOf = (c: TitleClip, { word, at }: { word: number; at: number }): string => letterColor(c.words?.find((w) => w.i === word), at) ?? (c.emphasis?.includes(word) ? c.style.accent || '#ffd400' : c.style.color);
const weightOf = (c: TitleClip, word: number): TextStyle => {
  const w = c.words?.find((x) => x.i === word)?.weight;
  return w ? { ...c.style, fontWeight: w } : c.style;
};
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * O quadro das letras de um título que nasce de outro, no instante `t`. 'before': a passagem ainda não começou (o
 * título não aparece). null: a passagem acabou (o título sai parado, pelo caminho comum) ou a frase de antes sumiu.
 * `base`: os efeitos de texto do próprio título neste instante, que continuam valendo por baixo.
 */
export function morphFrame(ctx: Ctx2D, p: Project, c: TitleClip, t: number, L: TextLayout, layout: Layout, base?: TextFxFrame): TextFxFrame | 'before' | null {
  const m = c.morph;
  if (!m) return null;
  const tau = t - morphStart(c);
  if (tau < 0) return 'before';
  if (tau >= latest(m, p, L)) return null;
  const st = morphState(ctx, p, c, t, L, layout);
  setTextFont(ctx, c.style);
  if (!st || tau >= st.plan.total) return null;
  const { plan, src, dst, srcClip, at, size, rot } = st;
  const fs = c.style.fontSize;
  const fsFrom = srcClip.style.fontSize;
  // Letra diferente (outra fonte ou outro peso): a de antes anda e some enquanto a nova aparece no lugar dela.
  const sameFont = (i: number, j: number) => {
    const [a, b] = [weightOf(srcClip, src.glyphs[i].word), weightOf(c, dst.glyphs[j].word)];
    return a.fontFamily === b.fontFamily && a.fontWeight === b.fontWeight;
  };
  const stroke = !!srcClip.style.stroke && (srcClip.style.strokeWidth ?? 0) > 0;
  const ghost = (i: number, x: number, y: number, scale: number, turn: number, alpha: number, blur: number): GhostGlyph => ({
    ch: src.glyphs[i].ch, x, y, scale, rot: turn, alpha, blur, color: colorOf(srcClip, src.glyphs[i]), style: weightOf(srcClip, src.glyphs[i].word), stroke,
  });
  const ghosts: GhostGlyph[] = [];
  // As que saem: sobem e somem desfocadas, cada uma na vez dela.
  for (const s of plan.leave) {
    const e = progress(tau, s.at, m.leaveTime, m.leaveEase, m.leaveCurve);
    if (e >= 1) continue;
    ghosts.push(ghost(s.a, at[s.a][0], at[s.a][1] - (m.leaveRise / 100) * fsFrom * size * e, size, rot, 1 - e, (m.leaveBlur * e) / dst.sy));
  }
  const role = new Map<number, { stay: (typeof plan.stay)[number] } | { enter: (typeof plan.enter)[number] }>();
  for (const s of plan.stay) {
    role.set(s.b, { stay: s });
    if (sameFont(s.a, s.b)) continue;
    const e = progress(tau, s.at, m.stayTime, m.stayEase, m.stayCurve);
    const g = dst.glyphs[s.b];
    ghosts.push(ghost(s.a, at[s.a][0] + (g.x - at[s.a][0]) * e, at[s.a][1] + (g.y - at[s.a][1]) * e, size + (fs / fsFrom - size) * e, rot * (1 - e), 1 - e, 0));
  }
  for (const s of plan.enter) role.set(s.b, { enter: s });
  // A letra de antes no tamanho da letra nova (as duas medidas no mesmo espaço).
  const grow = (fsFrom * size) / fs;
  const mixes = m.mix && !base?.look;
  const glyph = (g: Parameters<TextFxFrame['glyph']>[0]): GlyphFx | null => {
    const b = base ? base.glyph(g) : NONE;
    const r = role.get(g.i);
    if (!b || !r) return b;
    const here = dst.glyphs[g.i];
    if ('stay' in r) {
      const e = progress(tau, r.stay.at, m.stayTime, m.stayEase, m.stayCurve);
      const [x, y] = at[r.stay.a];
      const color = mixes && e < 1 ? mixHex(colorOf(srcClip, src.glyphs[r.stay.a]), colorOf(c, here), e) : null;
      return {
        ...b,
        dx: b.dx + (x - here.x) * (1 - e),
        dy: b.dy + (y - here.y) * (1 - e),
        scale: b.scale * (grow + (1 - grow) * e),
        rot: b.rot + rot * (1 - e),
        alpha: b.alpha * (sameFont(r.stay.a, g.i) ? 1 : e),
        ...(color ? { color } : {}),
      };
    }
    // As que entram: nascem de baixo, desfocadas, cada uma na vez dela.
    const e = progress(tau, r.enter.at, m.enterTime, m.enterEase, m.enterCurve);
    if (e <= 0) return null;
    return { ...b, dy: b.dy + (m.enterRise / 100) * fs * (1 - e), alpha: b.alpha * e, blur: (m.enterBlur * (1 - e)) / dst.sy };
  };
  // A folga da imagem do texto: até onde uma letra de antes pode estar, com a subida e o desfoque dela.
  const [hw, hh] = [(L.textWidth ?? L.width) / 2, (L.textHeight ?? L.height) / 2];
  const out = Math.max(0, ...at.map(([x, y]) => Math.max(Math.abs(x) - hw, Math.abs(y) - hh)));
  const reach = out + Math.max(fsFrom * size * (1 + Math.abs(m.leaveRise) / 100) + (3 * m.leaveBlur) / dst.sy, fs * (Math.abs(m.enterRise) / 100) + (3 * m.enterBlur) / dst.sy);
  const where = toText(dst, src.L.cx, src.L.cy);
  const key = `${base?.key ?? ''}|morph${Math.round(tau * 1e5)}|${JSON.stringify([src.L.lines, srcClip.style, srcClip.words ?? 0, srcClip.emphasis ?? 0, r2(where[0]), r2(where[1]), Math.round(size * 1e4), r2(rot), src.L.width, m])}`;
  return { ...(base ?? { alpha: 1, light: 1, blur: 0 }), key, pad: (base?.pad ?? 0) + reach / fs, glyph, ghosts };
}

/**
 * O quanto a letra que mais anda se move na tela (px do projeto) entre dois instantes da passagem: o desfoque de
 * movimento conta com isso, porque o título em si fica parado.
 */
export function morphTravel(ctx: Ctx2D, p: Project, c: TitleClip, from: number, to: number, layout: Layout): number {
  const m = c.morph;
  if (!m) return 0;
  const [a, b] = [from - morphStart(c), to - morphStart(c)];
  if (b <= 0) return 0;
  const L = layout(ctx, p, { ...c, morph: undefined, textFx: undefined } as TitleClip, to);
  if (a >= latest(m, p, L)) return 0;
  const st = morphState(ctx, p, c, to, L, layout);
  if (!st || a >= st.plan.total) return 0;
  const { plan, src, dst } = st;
  const step = (at: number, time: number, kind: MorphSpec['stayEase'], curve?: MorphSpec['stayCurve']) => Math.abs(progress(b, at, time, kind, curve) - progress(a, at, time, kind, curve));
  let far = 0;
  for (const s of plan.stay) {
    const [x, y] = toFrame(src, src.glyphs[s.a].x, src.glyphs[s.a].y);
    const [X, Y] = toFrame(dst, dst.glyphs[s.b].x, dst.glyphs[s.b].y);
    far = Math.max(far, Math.hypot(X - x, Y - y) * step(s.at, m.stayTime, m.stayEase, m.stayCurve));
  }
  const rise = (pct: number, size: number, scale: number) => (Math.abs(pct) / 100) * size * scale;
  for (const s of plan.leave) far = Math.max(far, rise(m.leaveRise, st.srcClip.style.fontSize, src.sy) * step(s.at, m.leaveTime, m.leaveEase, m.leaveCurve));
  for (const s of plan.enter) far = Math.max(far, rise(m.enterRise, c.style.fontSize, dst.sy) * step(s.at, m.enterTime, m.enterEase, m.enterCurve));
  return far;
}
