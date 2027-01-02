// Conversa de celular (Adicionar › Peças de aplicativo › Conversa): só a lista das mensagens vira um grupo de camadas
// comuns, com nome (Mensagem 1, Pontinhos 2, Teclado...), que dá para abrir e ajustar uma por uma. O grupo guarda a lista
// (chatInfo.ts). Mudar uma mensagem refaz a conta da conversa de antes e a da nova, e só muda nas camadas o que é
// diferente entre as duas: o que a pessoa ajustou à mão fica.
//
// As medidas são as de uma tela de celular com 1000 de largura. O desenho é próprio, sem marca de aplicativo nenhum.

import { CHAT_KEYS, type ChatChanges, type ChatInfo, type ChatMessage, chatInfo, chatStatus, EMPTY_CHAT, EXAMPLE_MESSAGES, mergeChat } from './chatInfo';
import { keyboardHeight, type KeyboardSpec } from './keyboard';
import { freshName } from './kit';
import { type AnimProp, type Clip, createProject, type Easing, findClip, type Keyframe, newId, type Project, type ShapeClip, type TextStyle, type TitleClip } from './model';
import type { NewClipSpec, Op } from './operations';
import { imageFit } from './render';
import { frontLevelAt } from './stack';
import { colorToNum } from './properties';
import type { TextBox } from './textBox';
import { typedAt } from './textFx';
import { textSize } from './textWidth';
import { round } from './time';
import { letterCount } from './typing';

export type AddChatSpec = ChatChanges & {
  /** Onde começa na linha do tempo (s). */
  at?: number;
  /** O meio dela (px, a partir do meio do quadro) e o tamanho (1 = o de fábrica). */
  x?: number;
  y?: number;
  scale?: number;
  id?: string;
};
export type SetChatSpec = ChatChanges & {
  clipId: string;
  /** O que a pessoa ajustou à mão e a mudança também mexe: 'keep' deixa o ajuste dela (padrão), 'replace' usa o novo. */
  hand?: 'keep' | 'replace';
};
export const ADD_CHAT_KEYS = [...CHAT_KEYS, 'at', 'x', 'y', 'scale', 'id'];
export const SET_CHAT_KEYS = ['clipId', ...CHAT_KEYS, 'hand'];

// ---------- as medidas ----------

const TOP = 262;
const BAR = 172;
const PILL = { x: 82, w: 774, h: 112 };
const SIDE = 26;
const BUBBLE = { max: 780, font: 58, padX: 32, padY: 22, radius: 34, tail: 26 };
const HOUR = 30;
/** O nome de quem mandou, num grupo, e o lugar dele em cima do texto. */
const FROM = { font: 46, h: 62 };
const NOTICE = { font: 42, padX: 30, padY: 16, radius: 26, max: 860 };
/** No cartão o topo não tem a hora nem a bateria do celular. */
const CARD = { cut: 116, radius: 44, wide: 0.9, min: 360 };
const PHOTO = 640;
const SLIDE = 0.35;
const PUSH = 0.24;
/** O celular em volta da tela e o canto dela. */
const EDGE = 22;
const CORNER = 118;
const TALL = 2100;

type Theme = { me: string; meText: string; them: string; themText: string; back: string; accent: string; bar: string; barText: string; soft: string; field: string; line: string; tick: string; read: string; notice: string; noticeText: string };
const LIGHT = { bar: '#fbfaf8', barText: '#111111', soft: '#7a7a7a', field: '#ffffff', line: '#dcd8d2', them: '#ffffff', themText: '#111111', notice: '#e1e4e9', noticeText: '#4b5563' };
const DARK = { bar: '#1c2226', barText: '#f1f3f4', soft: '#9aa3a9', field: '#2a3238', line: '#2d353a', them: '#262e33', themText: '#f1f3f4', notice: '#2b333a', noticeText: '#b6bec4' };
const THEMES: Record<ChatInfo['look'], [Theme, Theme]> = {
  green: [
    { ...LIGHT, notice: '#d3e9f3', noticeText: '#3d5561', me: '#d9fdd3', meText: '#111111', back: '#efe7de', accent: '#1fa855', tick: '#8fa08d', read: '#53bdeb' },
    { ...DARK, me: '#0b5c4b', meText: '#f1f3f4', back: '#0f1518', accent: '#21c063', tick: '#8fb5a9', read: '#53bdeb' },
  ],
  blue: [
    { ...LIGHT, me: '#1d7cf2', meText: '#ffffff', them: '#e9e9ee', back: '#ffffff', accent: '#1d7cf2', tick: '#b9d5fb', read: '#ffffff' },
    { ...DARK, me: '#1d7cf2', meText: '#ffffff', back: '#0b0d10', accent: '#3b93ff', tick: '#b9d5fb', read: '#ffffff' },
  ],
  gray: [
    { ...LIGHT, me: '#d5d9e0', meText: '#111111', back: '#f3f4f6', accent: '#4b5563', tick: '#8b94a1', read: '#2f80ed' },
    { ...DARK, me: '#4a515b', meText: '#ffffff', back: '#14171b', accent: '#9aa4b2', tick: '#a7afba', read: '#6cb2ff' },
  ],
};
const themeOf = (c: ChatInfo): Theme => ({ ...THEMES[c.look][c.dark ? 1 : 0], ...c.colors });
/** A cor que vale agora (para o painel). */
export const chatColor = (c: ChatInfo, k: keyof NonNullable<ChatInfo['colors']>): string => themeOf(c)[k];

/** Metade da largura e da altura da conversa montada, em px do quadro dela. */
export function chatHalf(c: ChatInfo): { w: number; h: number } {
  const { s, h } = screenOf(c);
  const edge = c.frame ? EDGE : 0;
  return { w: (500 + edge) * s, h: (h / 2 + edge) * s };
}

/** px por unidade e a altura da tela (em unidades). */
function screenOf(c: ChatInfo): { s: number; h: number } {
  const { w: W, h: H, scale } = c.place;
  if (c.frame) return { s: Math.min((0.9 * H) / (TALL + EDGE * 2), (0.86 * W) / (1000 + EDGE * 2)) * scale, h: TALL };
  const wide = Math.min(W, H * 0.5625);
  if (c.height) {
    const s = ((wide * CARD.wide) / 1000) * scale;
    return { s, h: Math.max(CARD.min, c.height / s) };
  }
  return { s: (wide / 1000) * scale, h: (H / wide) * 1000 };
}

// ---------- a montagem ----------

type Point = [t: number, v: number, ease?: Easing];
/** Uma mudança de valor que começa em `t` e leva `dur`. */
type Ramp = { t: number; dur: number; d: number; ease: Easing };

/** Os pontos de uma soma de mudanças, uma depois da outra (a que ainda anda quando a próxima começa termina ali). */
function rampKeys(ramps: Ramp[], from = 0): Point[] {
  const list = ramps.filter((r) => Math.abs(r.d) > 0.01).sort((a, b) => a.t - b.t);
  if (!list.length) return from ? [[0, from, 'hold']] : [];
  const out: Point[] = [[0, from, 'hold']];
  let v = from;
  for (let i = 0; i < list.length; i++) {
    let r = list[i];
    // As que começam juntas viram uma só.
    while (list[i + 1] && list[i + 1].t - r.t < 0.02) r = { ...r, d: r.d + list[++i].d, dur: Math.max(r.dur, list[i].dur) };
    const next = list[i + 1]?.t ?? Infinity;
    const dur = Math.min(r.dur, next - r.t);
    const last = out[out.length - 1];
    if (dur > 0) {
      if (Math.abs(last[0] - r.t) < 1e-3) last[2] = r.ease;
      else out.push([r.t, v, r.ease]);
    }
    v += r.d;
    if (dur <= 0 && Math.abs(last[0] - r.t) < 1e-3) last[1] = v;
    else out.push([r.t + Math.max(0, dur), v, 'hold']);
  }
  return out;
}

/** Quando cada coisa acontece (segundos da conversa). */
interface Typing {
  m: ChatMessage;
  /** O teclado: sobe, desce; o texto começa e termina. */
  up: number;
  down: number;
  from: number;
  to: number;
  only?: KeyboardSpec['only'];
}
function typings(messages: ChatMessage[]): Typing[] {
  const out: Typing[] = [];
  messages.forEach((m, i) => {
    if (!m.typed || !letterCount(m.text)) return;
    const before = i ? messages[i - 1].at + 0.1 : 0;
    const to = Math.max(0.1, m.at - 0.3);
    const dur = Math.max(0.1, Math.min(letterCount(m.text) / 11, to - before - (before ? SLIDE + 0.05 : 0.1)));
    const from = Math.max(0, to - dur);
    const up = Math.max(before, from - SLIDE - 0.05);
    const t: Typing = { m, up: round(up), down: round(m.at + 0.15 + SLIDE), from: round(from), to: round(to) };
    // No começo da conversa o teclado já está lá; entre duas digitadas perto uma da outra, ele não desce.
    if (up < 0.2) Object.assign(t, { up: 0, only: 'out' });
    const last = out[out.length - 1];
    if (last && t.up < last.down + 0.1) {
      last.down = t.up = round(Math.max(last.m.at + 0.02, t.up));
      last.only = last.only ? 'none' : 'in';
      t.only = 'out';
    }
    out.push(t);
  });
  return out;
}

/** O segundo em que os vistos ficam azuis (null: nunca). */
function readTime(c: ChatInfo, i: number): number | null {
  const m = c.messages[i];
  if (m.read !== undefined) return m.read === null ? null : Math.max(m.at, m.read);
  if (m.shown) return m.at;
  const next = c.messages.slice(i + 1).find((x) => x.who === 'them');
  return round(next ? Math.min(m.at + 0.45, Math.max(m.at, next.at - next.dots)) : m.at + 0.8);
}

/** Quanto os três pontinhos ficam antes desta mensagem. */
function dotsOf(c: ChatInfo, i: number): number {
  const m = c.messages[i];
  return m.who === 'them' && !m.shown ? Math.min(m.dots, m.at - (c.messages[i - 1]?.at ?? 0)) : 0;
}

/** Quanto a conversa dura. */
export function chatDuration(c: ChatInfo): number {
  const last = c.messages[c.messages.length - 1]?.at ?? 0;
  return c.duration ? Math.max(c.duration, round(last + 0.5)) : Math.max(3, Math.ceil((last + 2.5) * 2) / 2);
}

const ICON = {
  back: 'M10 2 L2 11 L10 20',
  video: 'M2 4 L15 4 L15 16 L2 16 Z M15 9 L22 5 L22 15 L15 11',
  phone: 'M4 2 L8 2 L10 7 L7.5 9 C8.7 11.6 10.4 13.3 13 14.5 L15 12 L20 14 L20 18 C20 19.2 19.2 20 18 20 C9.8 19.6 2.4 12.2 2 4 C2 2.8 2.8 2 4 2 Z',
  send: 'M3 4 L56 28 L3 52 L8 32 L32 28 L8 24 Z',
  tick1: 'M3 15 L12 24 L30 4',
  tick2: 'M3 15 L12 24 L30 4 M20 22 L23 24 L42 4',
};

/** A conta da conversa: as camadas dela, por pedaço (sem o grupo de fora). `idOf`: o id de cada uma. */
class Build {
  readonly ops: Op[] = [];
  readonly keys: string[] = [];
  readonly theme: Theme;
  readonly s: number;
  readonly h: number;
  readonly dur: number;
  private ruler: TitleClip;
  constructor(
    private p: Project,
    readonly c: ChatInfo,
    private start: number,
    readonly idOf: (key: string) => string,
    private apply: Apply,
  ) {
    this.theme = themeOf(c);
    ({ s: this.s, h: this.h } = screenOf(c));
    this.dur = chatDuration(c);
    this.ruler = apply(blank(p), [{ op: 'addClip', clip: { kind: 'title', id: 'regua', text: 'x', start: 0, duration: 1 } }]).clips[0] as TitleClip;
  }
  px = (v: number) => Math.round(v * this.s * 10) / 10 || 0;
  /** O lugar de um ponto da tela, a partir do meio do quadro. */
  at = (x: number, y: number): [number, number] => [Math.round((this.c.place.x + (x - 500) * this.s) * 10) / 10 || 0, Math.round((this.c.place.y + (y - this.h / 2) * this.s) * 10) / 10 || 0];
  add(key: string, name: string, parent: string, from: number, to: number, x: number, y: number, spec: Omit<NewClipSpec, 'id'>, level = 1): void {
    const start = Math.max(0, from);
    const id = this.idOf(key);
    this.keys.push(key);
    const [cx, cy] = this.at(x, y);
    const group = spec.group !== undefined;
    this.ops.push({ op: 'addClip', clip: { ...spec, ...(group ? { group: { x: cx, y: cy } } : {}), id, name, parentId: this.idOf(parent), start: round(this.start + start), duration: round(Math.max(0.05, Math.min(this.dur, to) - start)), level } });
    if (!group) for (const [prop, v] of [['x', cx], ['y', cy]] as const) if (v) this.ops.push({ op: 'setProperty', clipId: id, prop, value: v });
  }
  group(key: string, name: string, parent: string, from: number, to: number, x: number, y: number, level = 1, sound?: string): void {
    this.add(key, name, parent, from, to, x, y, { kind: 'shape', group: { x: 0, y: 0 } }, level);
    if (sound) this.ops.push({ op: 'setGroupLook', clipId: this.idOf(key), sound: { id: sound, ...(sound === 'pop' ? { volume: -4 } : {}) } });
  }
  rect(key: string, name: string, parent: string, from: number, to: number, x: number, y: number, w: number, h: number, color: string, o: { r?: number; round?: boolean; stroke?: string; line?: number; level?: number; spec?: Partial<NewClipSpec> } = {}): void {
    this.add(key, name, parent, from, to, x, y, { kind: 'shape', shape: { type: o.round ? 'ellipse' : 'rect', width: Math.max(1, this.px(w)), height: Math.max(1, this.px(h)), radius: this.px(o.r ?? 0), color, ...(o.stroke ? { stroke: o.stroke, strokeWidth: this.px(o.line ?? 2) } : {}) }, ...o.spec }, o.level);
  }
  icon(key: string, name: string, parent: string, from: number, to: number, x: number, y: number, w: number, h: number, d: string, color: string, line = 0, level = 2): void {
    this.add(key, name, parent, from, to, x, y, { kind: 'shape', shape: { type: 'path', d, radius: 0, width: Math.max(1, this.px(w)), height: Math.max(1, this.px(h)), ...(line ? { stroke: color, strokeWidth: this.px(line), hollow: true } : { color }) } }, level);
  }
  style(size: number, color: string, more: Partial<TextStyle> = {}): Partial<TextStyle> {
    return { fontFamily: 'Inter', fontWeight: 400, color, background: '', shadow: false, wrap: false, align: 'left', ...more, fontSize: Math.min(400, Math.max(6, this.px(size))) };
  }
  text(key: string, name: string, parent: string, from: number, to: number, x: number, y: number, text: string, style: Partial<TextStyle>, o: { anchor?: 'left' | 'right'; level?: number; textFx?: NewClipSpec['textFx'] } = {}): void {
    this.add(key, name, parent, from, to, x, y, { kind: 'title', text, style: { ...style, align: o.anchor ? 'left' : 'center' }, ...(o.anchor ? { anchor: o.anchor } : {}), ...(o.textFx ? { textFx: o.textFx } : {}) }, o.level ?? 2);
  }
  anim(key: string, prop: string, pts: Point[]): void {
    const clean: Point[] = [];
    for (const [t, v, ease] of pts) {
      const at = Math.max(0, round(t));
      if (clean.length && at - clean[clean.length - 1][0] < 0.002) clean[clean.length - 1] = [clean[clean.length - 1][0], v, ease];
      else clean.push([at, v, ease]);
    }
    for (const [t, v, ease] of clean) this.ops.push({ op: 'setKeyframe', clipId: this.idOf(key), prop, t, v: Math.round(v * 1000) / 1000, ease: ease ?? 'linear' });
  }
  /** O tamanho de um texto com a caixa dele, em unidades da tela. */
  measure(text: string, style: Partial<TextStyle>, t = 0, textFx?: TitleClip['textFx']): [number, number] {
    const c = { ...this.ruler, duration: 3600, text, style: { ...this.ruler.style, ...style }, ...(textFx ? { textFx } : {}) } as TitleClip;
    const [w, h] = textSize(this.p, c, t);
    return [w / this.s, h / this.s];
  }
}

type Apply = (p: Project, ops: Op[]) => Project;
/** Um projeto vazio, com o quadro e a Mídia deste. */
function blank(p: Project): Project {
  const q = createProject();
  q.settings = { ...p.settings };
  q.media = p.media;
  return q;
}

function build(p: Project, c: ChatInfo, start: number, idOf: (key: string) => string, apply: Apply): Map<string, Clip> {
  const b = new Build(p, c, start, idOf, apply);
  const status = chatStatus(c);
  const { theme: k, h: H, dur: D } = b;
  const media = (id: string | undefined) => (id ? p.media.find((m) => m.id === id && !!m.still) : undefined);
  const HOME = '';
  const card = !!c.height;
  const cut = card ? CARD.cut : 0;

  if (c.frame) b.rect('corpo', 'Celular', HOME, 0, D, 500, H / 2, 1000 + EDGE * 2, H + EDGE * 2, '#0b0b0f', { r: CORNER + EDGE, stroke: '#3f3f46', line: 4, spec: { shadow: { x: 0, y: b.px(16), blur: b.px(46), power: 32 } } });
  if (card) b.rect('corpo', 'Cartão', HOME, 0, D, 500, H / 2, 1000, H, k.back, { r: CARD.radius, spec: { shadow: { x: 0, y: b.px(12), blur: b.px(36), power: 30 } } });
  b.group('tela', 'Tela', HOME, 0, D, 500, H / 2, 2);
  b.rect('papel', 'Fundo da conversa', 'tela', 0, D, 500, H / 2, 1000, H, k.back, { r: c.frame ? CORNER : card ? CARD.radius : 0 });
  b.ops.push({ op: 'setGroupLook', clipId: idOf('tela'), clipBy: idOf('papel') });

  // Embaixo da barra do topo: as mensagens e o campo, que sobem juntos com o teclado.
  const typed = card ? [] : typings(c.messages);
  const kbH = (keyboardHeight(1000, 'iphone', false) * 1000) / 1000;
  const lift = kbH - 24;
  b.group('baixo', card ? 'Mensagens' : 'Mensagens e campo', 'tela', 0, D, 500, H / 2, 2);
  const lifts: Ramp[] = [];
  let up = false;
  for (const t of typed) {
    if (!up && !(t.up === 0 && (t.only === 'out' || t.only === 'none'))) lifts.push({ t: t.up, dur: SLIDE, d: -lift, ease: 'easeOut' });
    up = t.only === 'in' || t.only === 'none';
    if (!up) lifts.push({ t: t.down - SLIDE, dur: SLIDE, d: lift, ease: 'easeIn' });
  }
  const early = typed[0]?.up === 0 && (typed[0].only === 'out' || typed[0].only === 'none');
  b.anim('baixo', 'y', rampKeys(lifts, early ? -lift : 0).map(([t, v, e]) => [t, v * b.s, e]));

  // O campo de escrever.
  const barTop = H - BAR;
  const pillY = barTop + 20 + PILL.h / 2;
  const pillBottom = pillY + PILL.h / 2;
  if (!card) {
    b.group('campo', 'Campo de mensagem', 'baixo', 0, D, 500, pillY, 3);
    b.rect('campo_barra', 'Barra de baixo', 'campo', 0, D, 500, H, 1000, BAR, k.bar, { spec: { anchor: 'bottom' } });
    b.rect('campo_caixa', 'Caixa de escrever', 'campo', 0, D, PILL.x + PILL.w / 2, pillY, PILL.w, PILL.h, k.field, { r: 44, stroke: k.line, line: 2, level: 2 });
    b.icon('campo_mais', 'Mais', 'campo', 0, D, 42, pillY, 34, 34, 'M12 2 L12 22 M2 12 L22 12', k.barText, 4);
    b.rect('enviar', 'Botão de enviar', 'campo', 0, D, 928, pillY, 104, 104, k.accent, { round: true, level: 2 });
    b.icon('enviar_seta', 'Seta de enviar', 'campo', 0, D, 931, pillY, 50, 45, ICON.send, '#ffffff', 0, 3);
    const press = typed.flatMap(({ m }): Point[] => [[m.at - 0.16, 1, 'easeOut'], [m.at - 0.05, 0.8, 'easeOut'], [m.at + 0.14, 1]]);
    b.anim('enviar', 'scale', press);
    b.anim('enviar_seta', 'scale', press);
    b.text('campo_dica', 'Mensagem (dica)', 'campo', 0, D, PILL.x + BUBBLE.padX, pillY, 'Mensagem', b.style(48, k.soft), { anchor: 'left', level: 3 });
    if (typed.length) b.anim('campo_dica', 'opacity', [[0, typed[0].from <= 0.05 ? 0 : 1, 'hold'], ...typed.flatMap(({ m, from }): Point[] => [[from, 0, 'hold'], [m.at, 1, 'hold']])]);
  }
  const growth: Ramp[] = [];
  typed.forEach((t) => {
    const key = `escrita_${t.m.id}`;
    const pad = (PILL.h - 54 * 1.2) / 2;
    const box: TextBox = { padX: b.px(BUBBLE.padX), padY: b.px(pad), radius: b.px(44), minWidth: b.px(PILL.w), maxWidth: b.px(PILL.w), minHeight: b.px(PILL.h), grow: 'up', typing: true };
    const style = b.style(54, k.barText, { background: k.field, box, lineHeight: 1.2 });
    const wait = round(t.from - t.up);
    const fx = { in: { effect: 'typewriter' as const, duration: Math.max(0.1, round(t.to - t.from)), ...(wait > 0 ? { wait } : {}), rhythm: 'human' as const, cursor: { color: k.accent }, ...(c.sounds ? { keySound: { kind: 'celular' as const, volume: -9 } } : {}) } };
    b.text(key, `Digitando: ${short(t.m.text)}`, 'campo', t.up, t.m.at, PILL.x, pillBottom, t.m.text, style, { anchor: 'left', level: 3, textFx: fx });
    // Cada linha nova no campo empurra as mensagens e a barra.
    const clip = { id: idOf(key), text: t.m.text, duration: t.m.at - t.up, textFx: fx } as unknown as TitleClip;
    const size = (at: number) => b.measure(t.m.text, style, at, fx as TitleClip['textFx'])[1];
    let tall = PILL.h;
    for (const st of typedAt(clip, 0, letterCount(t.m.text))?.strokes ?? []) {
      const h = size(st.t + 0.01);
      if (h - tall > 4) {
        growth.push({ t: t.up + Math.max(0, st.t - 0.12), dur: 0.12, d: h - tall, ease: 'easeOut' });
        tall = h;
      }
    }
    if (tall > PILL.h) growth.push({ t: t.m.at, dur: 0.15, d: PILL.h - tall, ease: 'easeOut' });
    b.add(`teclado_${t.m.id}`, 'Teclado', 'tela', t.up, t.down, 500, H - kbH / 2, { kind: 'shape', shape: { type: 'rect', width: b.px(1000), height: b.px(kbH), radius: 0, keyboard: { from: idOf(key), look: 'iphone', theme: c.dark ? 'dark' : 'light', press: 'bubble', hold: 0.09, slide: SLIDE, ...(t.only ? { only: t.only } : {}) } } }, 3);
  });
  const grown = rampKeys(growth);
  if (!card) b.anim('campo_barra', 'shapeHeight', grown.map(([t, v, e]) => [t, (BAR + v) * b.s, e]));

  // As mensagens: cada uma embaixo da anterior; a lista sobe quando uma chega.
  b.group('lista', 'Lista de mensagens', 'baixo', 0, D, 500, H / 2, 1);
  const base = card ? H - 30 : barTop - 24;
  const pushes: Ramp[] = growth.map((g) => ({ ...g, d: -g.d }));
  const push = c.enter === 'none' ? 0 : PUSH;
  // O quanto a lista já subiu com as mensagens que começam na tela.
  let held = 0;
  const arrive = (m: ChatMessage, d: number) => (m.shown ? (held -= d) : pushes.push({ t: m.at, dur: push, d: -d, ease: 'easeOut' }));
  let y = base;
  c.messages.forEach((m, i) => {
    const prev = c.messages[i - 1];
    const again = prev?.who === m.who && prev.from === m.from;
    const gap = !prev ? 0 : again ? 14 : 34;
    const n = i + 1;
    const me = m.who === 'me';
    const first = !again;
    const dots = dotsOf(c, i);
    const top = y + gap;
    const g = `msg_${m.id}`;
    const still = c.enter === 'none' || !!m.shown;
    if (m.who === 'notice') {
      const look = b.style(NOTICE.font, k.noticeText, { fontWeight: 500, align: 'center', background: k.notice, lineHeight: 1.22, box: { padX: b.px(NOTICE.padX), padY: b.px(NOTICE.padY), radius: b.px(NOTICE.radius), maxWidth: b.px(NOTICE.max) } });
      const h = b.measure(m.text || ' ', look)[1];
      b.group(g, `Aviso ${n}`, 'lista', m.at, D, 500, top + h / 2, 2);
      b.text(`${g}_balao`, `Aviso: ${short(m.text)}`, g, m.at, D, 500, top + h / 2, m.text || ' ', look, { level: 1 });
      if (!still) b.anim(g, 'opacity', [[0, 0, 'linear'], [0.2, 1]]);
      arrive(m, gap + h);
      y = top + h;
      return;
    }
    // Os três pontinhos, no lugar em que a resposta vai aparecer.
    let shown = 0;
    if (dots >= 0.1) {
      const from = round(m.at - dots);
      const g = `pontinhos_${m.id}`;
      const said = m.from ? `${m.from.length > 14 ? `${m.from.slice(0, 13)}…` : m.from} está digitando...` : 'digitando...';
      b.group(g, `Pontinhos ${n}`, 'lista', from, m.at, SIDE, top);
      b.rect(`${g}_balao`, 'Balão', g, from, m.at, SIDE + 88, top + 52, 176, 104, k.them, { r: BUBBLE.radius, spec: { shadow: soft(b) } });
      [44, 88, 132].forEach((x, j) => {
        const id = `${g}_${j + 1}`;
        b.rect(id, `Ponto ${j + 1}`, g, from, m.at, SIDE + x, top + 52, 24, 24, k.soft, { round: true, level: 2 });
        const rest = b.at(0, top + 52)[1];
        const pts: Point[] = [[0, rest, 'hold']];
        for (let t = 0.06 + j * 0.12; t + 0.3 < dots; t += 0.72) pts.push([t, rest, 'easeOut'], [t + 0.15, rest - 16 * b.s, 'easeIn'], [t + 0.3, rest, 'hold']);
        b.anim(id, 'y', pts);
      });
      if (c.enter !== 'none') b.anim(g, 'scale', [[0, 0.4, 'easeOut'], [Math.min(0.16, dots / 2), 1]]);
      shown = 104 + gap;
      pushes.push({ t: from, dur: Math.min(push, dots), d: -shown, ease: 'easeOut' });
      b.text(`digitando_${m.id}`, 'digitando...', 'topo', from, m.at, 226, (status ? 212 : 216) - cut, said, b.style(34, k.accent), { anchor: 'left' });
    }
    const time = m.time ?? c.clock;
    const ticks = me ? m.ticks : 0;
    const hourW = time ? b.measure(time, b.style(HOUR, k.soft))[0] : 0;
    const photo = media(m.photo);
    // O nome de quem mandou, no primeiro balão de cada vez que a pessoa fala.
    const nameStyle = first && m.from ? b.style(FROM.font, c.people?.[m.from] ?? k.accent, { fontWeight: 600 }) : undefined;
    const nameW = nameStyle ? b.measure(m.from!, nameStyle)[0] : 0;
    const head = nameStyle ? FROM.h : 0;
    const corner = (time ? hourW + 18 : 0) + (ticks ? 50 : 0) + (time || ticks ? 6 : 0);
    const style = b.style(BUBBLE.font, me ? k.meText : k.themText, {
      background: me ? k.me : k.them,
      lineHeight: 1.22,
      box: { padX: b.px(BUBBLE.padX), padY: b.px(BUBBLE.padY), radius: b.px(BUBBLE.radius), maxWidth: b.px(BUBBLE.max), grow: 'down', shadow: soft(b), ...(corner ? { corner: b.px(corner) } : {}), ...(head ? { head: b.px(head), minWidth: b.px(nameW + BUBBLE.padX * 2) } : {}), ...(first ? { tail: { side: me ? 'right' : 'left', at: 'top', size: Math.max(4, b.px(BUBBLE.tail)) } } : {}) },
    });
    // A foto mostra a proporção dela, até um limite para cima e para os lados.
    const ratio = photo && photo.width > 0 ? photo.height / photo.width : 1;
    const tall = PHOTO * Math.min(1.3, Math.max(0.55, ratio));
    const [w, h] = photo ? [PHOTO + 16, tall + 16 + (head ? head + 14 : 0)] : b.measure(m.text || ' ', style);
    const [left, right] = me ? [1000 - SIDE - w, 1000 - SIDE] : [SIDE, SIDE + w];
    b.group(g, `Mensagem ${n}`, 'lista', m.at, D, me ? right : left, me ? top + h : top, 2, c.sounds && !m.shown ? (me ? 'enviada' : 'pop') : undefined);
    const ink = photo ? '#ffffff' : fade(me ? k.meText : k.themText);
    if (photo) {
      const fits = ratio * PHOTO;
      const wide = fits < tall ? (fits / tall) * 100 : 100;
      b.rect(`${g}_balao`, 'Balão', g, m.at, D, (left + right) / 2, top + h / 2, w, h, me ? k.me : k.them, { r: BUBBLE.radius, spec: { shadow: soft(b) } });
      b.add(`${g}_foto`, 'Foto', g, m.at, D, (left + right) / 2, top + h - 8 - tall / 2, { kind: 'image', mediaId: photo.id, fit: 'original', mask: { shape: 'rect' } }, 2);
      const scale = (b.px(PHOTO) / imageFit(p, photo).w) * (100 / wide);
      const set = { scale: Math.round(scale * 1e5) / 1e5, maskW: Math.round(wide * 10) / 10, maskH: Math.round(Math.min(100, (tall / fits) * wide) * 10) / 10, maskRadius: 4.5 };
      for (const [prop, value] of Object.entries(set)) b.ops.push({ op: 'setProperty', clipId: idOf(`${g}_foto`), prop, value });
    } else b.text(`${g}_balao`, `Balão: ${short(m.text)}`, g, m.at, D, me ? right : left, top, m.text || ' ', style, { anchor: me ? 'right' : 'left', level: 1 });
    if (nameStyle) b.text(`${g}_nome`, 'Nome de quem mandou', g, m.at, D, left + BUBBLE.padX, top + BUBBLE.padY + 27, m.from!, nameStyle, { anchor: 'left', level: 3 });
    const foot = top + h - (photo ? 34 : 30);
    const inner = right - (photo ? 30 : 24);
    if (time) b.text(`${g}_hora`, 'Hora', g, m.at, D, inner - (ticks ? 50 : 0), foot, time, b.style(HOUR, ink), { anchor: 'right', level: 3 });
    if (ticks) {
      b.icon(`${g}_visto`, ticks === 2 ? 'Vistos' : 'Visto', g, m.at, D, inner - 19, foot, ticks === 2 ? 39 : 27, 20, ticks === 2 ? ICON.tick2 : ICON.tick1, k.tick, 4.5, 3);
      const read = readTime(c, i);
      if (read !== null && read < D) {
        if (read - m.at < 0.02) b.ops.push({ op: 'updateClip', clipId: idOf(`${g}_visto`), set: { shape: { stroke: k.read } } });
        else for (const [t, v] of [[0, k.tick], [round(read - m.at), k.read]] as const) b.ops.push({ op: 'setKeyframe', clipId: idOf(`${g}_visto`), prop: 'strokeColor', t, v: colorToNum(v)!, ease: 'hold' });
      }
    }
    if (c.enter === 'spring' && !still) b.anim(g, 'scale', [[0, me ? 0.6 : 0.4, 'spring'], [0.5, 1]]);
    if (c.enter === 'rise' && !still) b.anim(g, 'y', [[0, 90 * b.s, 'easeOut'], [0.3, 0]]);
    if (!still) b.anim(g, 'opacity', [[0, 0, 'linear'], [0.08, 1]]);
    arrive(m, gap + h - shown);
    y = top + h;
  });
  b.anim('lista', 'y', rampKeys(pushes, held).map(([t, v, e]) => [t, v * b.s, e]));

  // A barra do topo, por cima das mensagens.
  const top = TOP - cut;
  const row = 190 - cut;
  b.group('topo', 'Barra do topo', 'tela', 0, D, 500, top / 2, 4);
  b.rect('topo_fundo', 'Fundo do topo', 'topo', 0, D, 500, top / 2, 1000, top, k.bar);
  b.rect('topo_linha', 'Linha do topo', 'topo', 0, D, 500, top, 1000, 2, k.line, { level: 2 });
  if (!card) {
    b.text('topo_hora', 'Hora do celular', 'topo', 0, D, 78, 76, c.clock || ' ', b.style(42, k.barText, { fontWeight: 600 }), { anchor: 'left' });
    if (c.frame) b.rect('topo_camera', 'Câmera', 'topo', 0, D, 500, 66, 230, 62, '#0b0b0f', { r: 31, level: 2 });
    [14, 21, 28, 35].forEach((h, i) => b.rect(`topo_sinal${i + 1}`, `Sinal ${i + 1}`, 'topo', 0, D, 786 + i * 13, 93 - h / 2, 8, h, k.barText, { r: 3, level: 2 }));
    b.rect('topo_bateria', 'Bateria', 'topo', 0, D, 888, 76, 62, 30, k.bar, { r: 9, stroke: k.barText, line: 3, level: 2 });
    b.rect('topo_carga', 'Carga da bateria', 'topo', 0, D, 885, 76, 46, 19, k.barText, { r: 5, level: 3 });
  }
  b.icon('topo_voltar', 'Voltar', 'topo', 0, D, 46, row, 22, 40, ICON.back, k.barText, 5);
  const face = media(c.photo);
  if (face && face.width > 0) {
    const small = Math.min(face.width, face.height);
    const size = b.px(104) / (small * (imageFit(p, face).w / face.width));
    b.add('topo_foto', 'Foto do contato', 'topo', 0, D, 142, row, { kind: 'image', mediaId: face.id, fit: 'original', mask: { shape: 'ellipse' } }, 2);
    const set = { scale: Math.round(size * 1e5) / 1e5, maskW: Math.round((small / face.width) * 1000) / 10, maskH: Math.round((small / face.height) * 1000) / 10 };
    for (const [prop, value] of Object.entries(set)) b.ops.push({ op: 'setProperty', clipId: idOf('topo_foto'), prop, value });
  } else {
    b.rect('topo_foto', 'Foto do contato', 'topo', 0, D, 142, row, 104, 104, k.accent, { round: true, level: 2 });
    b.text('topo_letra', 'Letra do contato', 'topo', 0, D, 142, row, ([...c.name.trim()][0] ?? '?').toLocaleUpperCase('pt-BR'), b.style(52, '#ffffff', { fontWeight: 600 }), { level: 3 });
  }
  b.text('topo_nome', 'Nome do contato', 'topo', 0, D, 226, status ? row - 22 : row, c.name || ' ', b.style(45, k.barText, { fontWeight: 600 }), { anchor: 'left' });
  if (status) {
    b.text('topo_status', 'Online', 'topo', 0, D, 226, 216 - cut, status, b.style(34, k.soft), { anchor: 'left' });
    const off = c.messages.filter((_m, i) => dotsOf(c, i) >= 0.1);
    if (off.length) b.anim('topo_status', 'opacity', [[0, 1, 'hold'], ...off.flatMap((m): Point[] => [[m.at - Math.min(m.dots, m.at), 0, 'hold'], [m.at, 1, 'hold']])]);
  }
  b.icon('topo_video', 'Vídeo', 'topo', 0, D, 812, row, 58, 40, ICON.video, k.barText, 5);
  b.icon('topo_ligar', 'Ligar', 'topo', 0, D, 922, row, 44, 44, ICON.phone, k.barText, 5);

  // Os donos primeiro: a barra do topo é citada por pedaços criados antes dela.
  const groups = new Set(['tela', 'baixo', 'campo', 'lista', 'topo'].map(idOf));
  const lead = b.ops.filter((o) => o.op === 'addClip' && groups.has(o.clip.id!)).sort((x, z) => depth(x, idOf) - depth(z, idOf));
  const clipBy = b.ops.filter((o) => o.op === 'setGroupLook' && o.clipBy !== undefined);
  const rest = b.ops.filter((o) => !lead.includes(o) && !clipBy.includes(o));
  const q = blank(p);
  const home = { op: 'addClip', clip: { kind: 'shape', id: idOf(HOME), start, duration: D, group: { x: 0, y: 0 } } } as Op;
  const made = new Map(apply(q, [home, ...lead, ...rest, ...clipBy]).clips.map((x) => [x.id, x]));
  return new Map(b.keys.map((key) => [key, made.get(idOf(key))!]));
}
const DEPTH = ['tela', 'topo', 'baixo', 'campo', 'lista'];
const depth = (o: Op, idOf: (k: string) => string) => DEPTH.findIndex((k) => o.op === 'addClip' && o.clip.id === idOf(k));
const soft = (b: Build) => ({ color: '#000000', x: 0, y: b.px(3), blur: b.px(6), power: 14 });
const short = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > 24 ? `${one.slice(0, 23)}…` : one;
};
/** A tinta da hora: a do texto, mais clara. */
const fade = (color: string) => `${color.slice(0, 7)}99`;

// ---------- criar e mudar ----------

const idFor = (id: string, c: ChatInfo) => (key: string) => (key ? (c.parts?.[key] ?? `${id}_${key}`) : id);

/** A conversa nova, em camadas prontas (o grupo de fora primeiro). */
export function chatClips(p: Project, s: AddChatSpec, apply: Apply): Clip[] {
  const { width: w, height: h } = p.settings;
  const { at, x, y, scale, id: given, ...ch } = s;
  const place = { x: x ?? 0, y: y ?? 0, scale: scale ?? 1, w, h };
  const chat = mergeChat({ ...EMPTY_CHAT, place }, { ...ch, messages: ch.messages ?? EXAMPLE_MESSAGES });
  const id = given ?? newId('grp');
  const start = round(at ?? 0);
  const duration = chatDuration(chat);
  const level = frontLevelAt(p, start, start + duration);
  const home = apply(blank(p), [{ op: 'addClip', clip: { kind: 'shape', id, name: freshName(p, 'Conversa'), start, duration, group: { x: place.x, y: place.y, chat }, ...(level ? { level } : {}) } }]).clips[0];
  return [home, ...build(p, chat, start, idFor(id, chat), apply).values()];
}

/** O que a pessoa ajustou à mão e a mudança também mexe. */
export interface ChatConflict {
  clipId: string;
  /** "Mensagem 2: posição". */
  what: string;
}
export interface ChatPlan {
  ops: Op[];
  conflicts: ChatConflict[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isProp = (v: unknown): v is AnimProp => isObj(v) && Array.isArray(v.keyframes);
/** O valor para comparar: sem o id dos pontos (cada montagem tem os dela) e com os campos em ordem. */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (isProp(v)) return { value: v.keyframes.length ? 0 : v.value, keyframes: v.keyframes.map(({ id: _i, ...k }: Keyframe) => plain(k)) };
  if (isObj(v)) return Object.fromEntries(Object.keys(v).sort().flatMap((k) => (v[k] === undefined ? [] : [[k, plain(v[k])]])));
  return v;
}
/** Uma troca de formato arredonda o tamanho das fotos na quarta casa: essa sobra não é ajuste de ninguém. */
const SLACK = 3e-4;
function near(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= SLACK;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => near(v, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && near(a[k], b[k]));
}
const same = (a: unknown, b: unknown) => a === b || near(plain(a), plain(b));

/** `cur` com o que mudou de `old` para `next`; onde a pessoa mexeu e a conta também, avisa em `clash`. */
function merge(old: unknown, next: unknown, cur: unknown, path: string[], replace: boolean, clash: (path: string[]) => void): unknown {
  if (same(old, next) || same(cur, next)) return cur;
  if (same(cur, old)) return next;
  if (isObj(old) && isObj(next) && isObj(cur) && !isProp(cur) && !isProp(next)) {
    const out: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(cur), ...Object.keys(next)])) {
      const v = merge(old[k], next[k], cur[k], [...path, k], replace, clash);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  clash(path);
  return replace ? next : cur;
}

const WORDS: Record<string, string> = { text: 'texto', style: 'estilo do texto', start: 'início', duration: 'duração', name: 'nome', x: 'posição', y: 'posição', scale: 'tamanho', opacity: 'opacidade', textFx: 'efeito do texto', shadow: 'sombra', mask: 'recorte', maskW: 'recorte', maskH: 'recorte', group: 'ponto do meio', mediaId: 'foto' };
const wordOf = (path: string[]) => WORDS[path[0] === 'props' ? path[1] : path[0]] ?? (path[0] === 'shape' || path[0] === 'props' ? 'forma' : 'ajuste');

/** A mudança na conversa: só as camadas e os campos que a conta nova muda. */
export function planChat(p: Project, o: SetChatSpec, apply: Apply): ChatPlan {
  const home = findClip(p, o.clipId) as ShapeClip;
  const before = chatInfo(home)!;
  const { clipId: _c, hand, ...ch } = o;
  const after = mergeChat(before, ch);
  const idOf = idFor(home.id, before);
  const start = home.start;
  const old = build(p, before, start, idOf, apply);
  const next = build(p, after, start, idOf, apply);
  const ops: Op[] = [];
  const conflicts: ChatConflict[] = [];
  const label = (c: Clip) => {
    const parent = findClip(p, (c as { parentId?: string }).parentId ?? '');
    return parent && parent.id !== home.id && /^(Mensagem|Pontinhos|Aviso) /.test(parent.name) ? `${parent.name} › ${c.name}` : c.name;
  };
  const change = (cur: Clip, was: Clip, will: Clip) => {
    if (cur.kind !== will.kind) return void ops.push({ op: 'removeClip', clipId: cur.id }, { op: 'insertClip', clip: will });
    const seen = new Set<string>();
    const merged = merge(was, will, cur, [], hand === 'replace', (path) => {
      const what = `${label(cur)}: ${wordOf(path)}`;
      if (!seen.has(what)) conflicts.push({ clipId: cur.id, what });
      seen.add(what);
    }) as Clip;
    if (!same(merged, cur)) ops.push({ op: 'writeClip', clip: merged });
  };
  // O grupo de fora: a lista nova e, se a conversa ficou mais longa ou mais curta, a duração.
  const longer = chatDuration(before) !== chatDuration(after);
  ops.push({ op: 'writeClip', clip: { ...home, ...(longer ? { duration: chatDuration(after) } : {}), group: { ...home.group!, chat: after } } });
  const gone = new Set<string>();
  for (const [key, was] of old) {
    const cur = findClip(p, idOf(key));
    // Tirar um grupo já tira o que está dentro dele.
    const parent = (cur as { parentId?: string } | undefined)?.parentId;
    if (cur && parent && gone.has(parent) && !next.has(key)) continue;
    if (!next.has(key) && cur) gone.add(cur.id);
    if (!next.has(key) && cur) ops.push({ op: 'removeClip', clipId: cur.id });
    else if (next.has(key) && cur) change(cur, was, next.get(key)!);
  }
  // O que a pessoa apagou à mão continua apagado; o que é novo entra (os donos vêm antes dos pedaços).
  for (const [key, will] of next) if (!old.has(key) && !findClip(p, idOf(key))) ops.push({ op: 'insertClip', clip: will });
  return { ops, conflicts };
}

/** A mensagem que esta camada mostra (o balão ou o texto do campo), para mudar o texto dela pela conversa. */
export function chatMessageOf(p: Project, clipId: string): { home: ShapeClip; message: ChatMessage } | null {
  let c = findClip(p, clipId);
  if (c?.kind !== 'title') return null;
  for (let i = 0; c && !chatInfo(c) && i < 8; i++) c = findClip(p, (c as { parentId?: string }).parentId ?? '');
  const chat = chatInfo(c);
  if (!chat) return null;
  const idOf = idFor(c!.id, chat);
  const message = chat.messages.find((m) => !m.photo && (idOf(`msg_${m.id}_balao`) === clipId || idOf(`escrita_${m.id}`) === clipId));
  return message ? { home: c as ShapeClip, message } : null;
}

/** A conversa de que esta camada faz parte. */
export function chatHome(p: Project, c: Clip): ShapeClip | null {
  let x: Clip | undefined = c;
  for (let i = 0; x && i < 8; i++) {
    x = findClip(p, (x as { parentId?: string }).parentId ?? '');
    if (chatInfo(x)) return x as ShapeClip;
  }
  return null;
}
