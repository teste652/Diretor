// Teclado de celular: uma forma só (`shape.keyboard`) que aperta a tecla certa enquanto o texto ligado é digitado. A
// tecla da hora sai da mesma conta do Digitando (typedAt), refeita a cada instante em `settle`, sem ponto de animação:
// trocar a frase ou a velocidade muda as teclas sozinho. O desenho é próprio, com a letra Inter.

import { type AnimProp, type Clip, type Project, type ShapeClip, type ShapeSpec, findClip } from './model';
import { evalClipProp } from './properties';
import { typedAt } from './textFx';
import { ENTER, ERASE, letterCount } from './typing';

export type KeyboardLook = 'iphone' | 'android';
export type KeyboardTheme = 'light' | 'dark';
export type KeyPress = 'dim' | 'sink' | 'bubble';
export interface KeyboardSpec {
  /** O título digitado que ele acompanha. */
  from?: string;
  look: KeyboardLook;
  theme: KeyboardTheme;
  /** Cores próprias (sem: as do tema). O fundo é a cor da forma. */
  colors?: { key?: string; special?: string; letter?: string; pressed?: string };
  press: KeyPress;
  /** Quanto tempo a tecla fica apertada (s). */
  hold: number;
  /** Barra de sugestões: as três palavras. */
  bar?: string[];
  /** Sobe no começo e desce no fim em tantos segundos (0: já está no lugar). */
  slide: number;
  /** Pedaço de um teclado dividido: só sobe ('in'), só desce ('out') ou nenhum dos dois. */
  only?: 'in' | 'out' | 'none';
  /** (Só no instante, nunca no arquivo.) A tecla apertada, quanto, qual parte do teclado aparece e se a maiúscula está acesa. */
  now?: KeyboardNow;
}
export interface KeyboardNow {
  key?: string;
  press: number;
  layer: KeyLayer;
  shift: boolean;
}
export type KeyLayer = 'abc' | '123' | 'mais';

export const KEYBOARD_KEYS = ['from', 'look', 'theme', 'colors', 'press', 'hold', 'bar', 'slide', 'only'];
export const KEYBOARD_LOOKS: { id: KeyboardLook; label: string }[] = [
  { id: 'iphone', label: 'iPhone' },
  { id: 'android', label: 'Android' },
];
export const KEYBOARD_THEMES: { id: KeyboardTheme; label: string }[] = [
  { id: 'light', label: 'Claro' },
  { id: 'dark', label: 'Escuro' },
];
export const KEY_PRESSES: { id: KeyPress; label: string }[] = [
  { id: 'dim', label: 'Escurecer' },
  { id: 'sink', label: 'Afundar' },
  { id: 'bubble', label: 'Balãozinho' },
];
export const KEYBOARD_HOLD = [0.03, 0.4] as const;
export const KEYBOARD_SLIDE = [0, 3] as const;
export const DEFAULT_KEYBOARD: KeyboardSpec = { look: 'iphone', theme: 'light', press: 'dim', hold: 0.09, slide: 0.45 };
export const DEFAULT_BAR = ['Oi', 'Eu', 'Não'];

type Colors = { back: string; key: string; special: string; letter: string; pressed: string };
const THEME: Record<KeyboardLook, Record<KeyboardTheme, Colors>> = {
  iphone: {
    light: { back: '#d1d4db', key: '#ffffff', special: '#abb1bc', letter: '#0b0b0f', pressed: '#a3a9b5' },
    dark: { back: '#26272b', key: '#6a6b70', special: '#45464b', letter: '#ffffff', pressed: '#9b9ca3' },
  },
  android: {
    light: { back: '#e9edf2', key: '#ffffff', special: '#cfd8e3', letter: '#1f2328', pressed: '#a9bbd3' },
    dark: { back: '#1f2226', key: '#3b4046', special: '#2c3035', letter: '#e8eaed', pressed: '#6d7a8b' },
  },
};
export const keyboardBack = (look: KeyboardLook, theme: KeyboardTheme): string => THEME[look][theme].back;
/** As cores das teclas que valem agora: as próprias, por cima das do tema. */
export const keyboardColors = (k: KeyboardSpec): Omit<Colors, 'back'> => {
  const { back: _b, ...theme } = THEME[k.look][k.theme];
  return { ...theme, ...k.colors };
};
const isBack = (color: string) => (['iphone', 'android'] as const).some((l) => (['light', 'dark'] as const).some((t) => THEME[l][t].back === color.toLowerCase()));

// ---------- o arquivo e as mudanças ----------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const COLOR_KEYS = ['key', 'special', 'letter', 'pressed'] as const;
const has = <T extends { id: string }>(list: T[], v: unknown): v is T['id'] => list.some((x) => x.id === v);

/** Um teclado lido do disco (ou depois de uma mudança), arrumado. null: não é um teclado. */
export function normalizeKeyboard(v: unknown): KeyboardSpec | null {
  if (!isObj(v)) return null;
  const clamp = (x: unknown, [lo, hi]: readonly [number, number], def: number) => (isNum(x) ? Math.round(Math.min(hi, Math.max(lo, x)) * 1000) / 1000 : def);
  const colors = isObj(v.colors) ? Object.fromEntries(COLOR_KEYS.flatMap((k) => (typeof (v.colors as Record<string, unknown>)[k] === 'string' && COLOR.test(String((v.colors as Record<string, unknown>)[k])) ? [[k, (v.colors as Record<string, string>)[k]]] : []))) : {};
  return {
    ...(typeof v.from === 'string' && v.from ? { from: v.from } : {}),
    look: has(KEYBOARD_LOOKS, v.look) ? v.look : DEFAULT_KEYBOARD.look,
    theme: has(KEYBOARD_THEMES, v.theme) ? v.theme : DEFAULT_KEYBOARD.theme,
    ...(Object.keys(colors).length ? { colors } : {}),
    press: has(KEY_PRESSES, v.press) ? v.press : DEFAULT_KEYBOARD.press,
    hold: clamp(v.hold, KEYBOARD_HOLD, DEFAULT_KEYBOARD.hold),
    ...(Array.isArray(v.bar) && v.bar.length ? { bar: [0, 1, 2].map((i) => String((v.bar as unknown[])[i] ?? '').slice(0, 20)) } : {}),
    slide: clamp(v.slide, KEYBOARD_SLIDE, DEFAULT_KEYBOARD.slide),
    ...(v.only === 'in' || v.only === 'out' || v.only === 'none' ? { only: v.only } : {}),
  };
}

/** A forma com a mudança pedida no teclado (null tira; dentro dele, null volta ao de fábrica): trocar o tema leva o fundo junto. */
export function mergeKeyboard(cur: ShapeSpec, patch: Record<string, unknown> | null, color?: string): Partial<ShapeSpec> {
  if (patch === null) return { keyboard: undefined };
  const colors = isObj(patch.colors) && isObj(cur.keyboard?.colors) ? { ...cur.keyboard.colors, ...patch.colors } : patch.colors;
  const next = normalizeKeyboard({ ...(cur.keyboard ?? {}), ...patch, ...('colors' in patch ? { colors } : {}) })!;
  const back = color === undefined && (!cur.keyboard || isBack(cur.color)) ? { color: keyboardBack(next.look, next.theme) } : {};
  return { keyboard: next, ...back };
}

/** O teclado de uma forma nova: sem tamanho, a largura do quadro e a altura de sempre. */
export function newKeyboard(p: Project, s: { keyboard?: unknown; width?: number; height?: number; radius?: number; color?: string }): Partial<ShapeSpec> {
  const keyboard = normalizeKeyboard(s.keyboard)!;
  const width = s.width ?? p.settings.width;
  return { type: 'rect', width, height: s.height ?? keyboardHeight(width, keyboard.look, !!keyboard.bar), radius: s.radius ?? 0, color: s.color ?? keyboardBack(keyboard.look, keyboard.theme), keyboard };
}

export function keyboardErrors(p: Project, v: Record<string, unknown>): string[] {
  const out: string[] = [];
  const at = (k: string) => `shape.keyboard.${k}`;
  for (const k of Object.keys(v)) if (!KEYBOARD_KEYS.includes(k)) out.push(`${at(k)} não existe (use ${KEYBOARD_KEYS.join(', ')}).`);
  if (v.from !== undefined && v.from !== null) {
    const c = typeof v.from === 'string' ? findClip(p, v.from) : undefined;
    if (!c || c.kind !== 'title') out.push(`${at('from')}: o id do título com o efeito Digitando.`);
  }
  for (const [k, list] of [['look', KEYBOARD_LOOKS], ['theme', KEYBOARD_THEMES], ['press', KEY_PRESSES]] as const)
    if (v[k] !== undefined && v[k] !== null && !has(list as { id: string }[], v[k])) out.push(`${at(k)}: ${list.map((x) => x.id).join(', ')}.`);
  if (v.only !== undefined && v.only !== null && v.only !== 'in' && v.only !== 'out' && v.only !== 'none') out.push(`${at('only')}: in (só sobe), out (só desce), none ou null (sobe e desce).`);
  for (const [k, [lo, hi]] of [['hold', KEYBOARD_HOLD], ['slide', KEYBOARD_SLIDE]] as const) {
    const n = v[k];
    if (n !== undefined && n !== null && (!isNum(n) || n < lo || n > hi)) out.push(`${at(k)} vai de ${lo} a ${hi} s.`);
  }
  if (v.bar !== undefined && v.bar !== null && (!Array.isArray(v.bar) || v.bar.length !== 3 || v.bar.some((x) => typeof x !== 'string' || x.length > 20))) out.push(`${at('bar')}: as três palavras (até 20 letras cada), ou null (sem a barra).`);
  if (v.colors !== undefined && v.colors !== null) {
    if (!isObj(v.colors)) out.push(`${at('colors')} deve ser {"key"?,"special"?,"letter"?,"pressed"?} ou null.`);
    else
      for (const [k, c] of Object.entries(v.colors))
        if (!(COLOR_KEYS as readonly string[]).includes(k)) out.push(`${at(`colors.${k}`)} não existe (use ${COLOR_KEYS.join(', ')}; o fundo é shape.color).`);
        else if (c !== null && (typeof c !== 'string' || !COLOR.test(c))) out.push(`${at(`colors.${k}`)} deve ser uma cor #rrggbb.`);
  }
  return out;
}

export const isKeyboard = (c: Clip): c is ShapeClip => c.kind === 'shape' && !!c.shape.keyboard;

// ---------- as teclas ----------

const ABC = ['qwertyuiop', 'asdfghjklç', 'zxcvbnm'];
const NUM = ['1234567890', '-/:;()$&@"', ".,?!'"];
const MORE = ['[]{}#%^*+=', '_\\|~<>€£¥•', ".,?!'"];
const ROWS: Record<KeyLayer, string[]> = { abc: ABC, '123': NUM, mais: MORE };

/** Que tecla faz a letra `ch` (com acento: a letra sem ele; o que o teclado não tem, a carinha). */
export function keyFor(ch: string): { key: string; layer: KeyLayer | null; shift: boolean } {
  if (ch === ERASE) return { key: 'apagar', layer: null, shift: false };
  if (ch === ENTER) return { key: 'enter', layer: null, shift: false };
  if (ch === ' ') return { key: 'espaco', layer: null, shift: false };
  const low = ch.toLocaleLowerCase('pt-BR').normalize('NFC');
  const key = low === 'ç' ? low : (low.normalize('NFD')[0] ?? '');
  if (ABC.some((r) => r.includes(key)) && key) return { key, layer: 'abc', shift: low !== ch.normalize('NFC') };
  for (const layer of ['123', 'mais'] as const) if (key && ROWS[layer].some((r) => r.includes(key))) return { key, layer, shift: false };
  const like: Record<string, string> = { '“': '"', '”': '"', '’': "'", '‘': "'", '–': '-', '—': '-', '…': '.' };
  return like[ch] ? { key: like[ch], layer: '123', shift: false } : { key: ch ? 'carinha' : '', layer: null, shift: false };
}

/** O teclado no instante `t`, pelo texto ligado. */
export function keyboardNow(p: Project, k: KeyboardSpec, t: number): KeyboardNow {
  const c = k.from ? findClip(p, k.from) : undefined;
  const local = c ? t - c.start : 0;
  const clock = c?.kind === 'title' && t < c.start + c.duration ? typedAt(c, local, letterCount(c.text)) : null;
  if (!clock) return { press: 0, layer: 'abc', shift: false };
  const last = clock.done ? clock.strokes[clock.done - 1] : undefined;
  const next = clock.strokes[clock.done];
  const since = last ? (local - last.t) / k.hold : 1;
  // Solta aos poucos no fim do toque, em poucos passos (cada um é um desenho guardado).
  const press = since >= 1 ? 0 : Math.ceil(Math.min(1, (1 - since) / 0.3) * 4) / 4;
  // Entre duas teclas, ele troca de parte (letras, números) e acende a maiúscula na metade do caminho.
  const ahead = next && press === 0 && (!last || local >= (last.t + next.t) / 2);
  const about = keyFor((ahead ? next : last)?.key ?? '');
  // Espaço, apagar e enter existem em todas: fica a parte de onde ele veio.
  const from = ahead ? clock.strokes.slice(0, clock.done + 1) : clock.strokes.slice(0, clock.done);
  let layer = about.layer;
  for (let i = from.length - 1; !layer && i >= 0; i--) layer = keyFor(from[i].key).layer;
  return { ...(press && last ? { key: keyFor(last.key).key } : {}), press, layer: layer ?? 'abc', shift: about.shift };
}

const still = (value: number): AnimProp => ({ value, keyframes: [] });
const smooth = (u: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, u)), 3);

/** O teclado como está no instante: a tecla da hora e, subindo ou descendo, o lugar. */
export function resolveKeyboard(p: Project, c: ShapeClip, t: number): ShapeClip {
  const k = c.shape.keyboard!;
  const local = t - c.start;
  const span = Math.min(k.slide, c.duration / 2);
  const up = k.only !== 'out' && k.only !== 'none';
  const down = k.only !== 'in' && k.only !== 'none';
  const out = span > 0 ? Math.max(up ? 1 - smooth(local / span) : 0, down ? 1 - smooth((c.duration - local) / span) : 0) : 0;
  const shape = { ...c.shape, keyboard: { ...k, now: keyboardNow(p, k, t) } };
  if (out <= 0) return { ...c, shape };
  const [size, turn] = [evalClipProp(c, 'scale', t), (evalClipProp(c, 'rotZ', t) * Math.PI) / 180];
  const far = c.shape.height * size * 1.03 * out;
  return { ...c, shape, props: { ...c.props, x: still(evalClipProp(c, 'x', t) - Math.sin(turn) * far), y: still(evalClipProp(c, 'y', t) + Math.cos(turn) * far) } };
}

/** O teclado dividido: o primeiro pedaço só sobe, o segundo só desce. */
export function splitKeyboard(k: KeyboardSpec): [KeyboardSpec, KeyboardSpec] {
  const { only, ...rest } = k;
  return [{ ...rest, only: only === 'out' || only === 'none' ? 'none' : 'in' }, { ...rest, only: only === 'in' || only === 'none' ? 'none' : 'out' }];
}

/** O que muda as teclas (para saber se um trecho já renderizado ainda vale). */
export const keyboardKey = (p: Project, c: ShapeClip): unknown => {
  const from = c.shape.keyboard?.from ? findClip(p, c.shape.keyboard.from) : undefined;
  return from?.kind === 'title' ? [from.text, from.textFx ?? 0, from.start - c.start, from.duration] : 0;
};

// ---------- o desenho ----------

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** Um teclado de 390 de largura: a altura das linhas, da barra de sugestões e das folgas. */
const UNIT = { w: 390, row: 54, top: 8, bar: 46, foot: { iphone: 42, android: 22 } };
/** A altura natural de um teclado de `width` px. */
export const keyboardHeight = (width: number, look: KeyboardLook, bar: boolean): number => Math.round((width / UNIT.w) * (UNIT.top + UNIT.row * 4 + UNIT.foot[look] + (bar ? UNIT.bar : 0)));

interface Key {
  id: string;
  label?: string;
  icon?: 'shift' | 'erase' | 'enter' | 'smile';
  x: number;
  y: number;
  w: number;
  h: number;
  special?: boolean;
}

/** As teclas de uma parte do teclado, em unidades de 390 de largura. */
export function keyboardKeys(look: KeyboardLook, layer: KeyLayer, shift: boolean): Key[] {
  const out: Key[] = [];
  const gap = look === 'iphone' ? 6 : 5;
  const pad = look === 'iphone' ? 3 : 4;
  const w = (UNIT.w - pad * 2 - gap * 9) / 10;
  const h = look === 'iphone' ? 43 : 44;
  const rowY = (i: number) => UNIT.top + UNIT.row * i + (UNIT.row - h) / 2 - 2;
  ROWS[layer].forEach((row, i) => {
    const keys = [...row];
    const wide = i === 2 && layer !== 'abc' ? w * 1.42 : w;
    const x0 = (UNIT.w - keys.length * wide - (keys.length - 1) * gap) / 2;
    keys.forEach((ch, j) => out.push({ id: ch, label: shift && layer === 'abc' ? ch.toLocaleUpperCase('pt-BR') : ch, x: x0 + j * (wide + gap), y: rowY(i), w: wide, h }));
  });
  const side = w * 1.32;
  const third = rowY(2);
  out.push({ id: 'shift', ...(layer === 'abc' ? { icon: 'shift' as const } : { label: layer === '123' ? '#+=' : '123' }), x: pad, y: third, w: side, h, special: true });
  out.push({ id: 'apagar', icon: 'erase', x: UNIT.w - pad - side, y: third, w: side, h, special: true });
  const y = rowY(3);
  const num = layer === 'abc' ? (look === 'iphone' ? '123' : '?123') : 'ABC';
  const row: [string, number, Partial<Key>][] =
    look === 'iphone'
      ? [['numeros', 46, { label: num, special: true }], ['carinha', 42, { icon: 'smile', special: true }], ['espaco', 0, { label: 'espaço' }], ['enter', 92, { label: 'retorno', special: true }]]
      : [['numeros', 52, { label: num, special: true }], [',', w, { label: ',', special: true }], ['carinha', w, { icon: 'smile', special: true }], ['espaco', 0, { label: 'Português' }], ['.', w, { label: '.', special: true }], ['enter', 52, { icon: 'enter', special: true }]];
  const room = UNIT.w - pad * 2 - gap * (row.length - 1) - row.reduce((a, [, n]) => a + n, 0);
  let x = pad;
  for (const [id, n, rest] of row) {
    const width = n || room;
    out.push({ id, x, y, w: width, h, ...rest });
    x += width + gap;
  }
  return out;
}

const round = (ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
};

function icon(ctx: Ctx2D, kind: NonNullable<Key['icon']>, cx: number, cy: number, color: string, on: boolean): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.7;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (kind === 'shift') {
    ctx.moveTo(0, -8.5);
    for (const [x, y] of [[8.5, 0.5], [4, 0.5], [4, 7], [-4, 7], [-4, 0.5], [-8.5, 0.5]]) ctx.lineTo(x, y);
    ctx.closePath();
    if (on) ctx.fill();
    ctx.stroke();
  } else if (kind === 'erase') {
    ctx.moveTo(-10.5, 0);
    for (const [x, y] of [[-4, -7], [10, -7], [10, 7], [-4, 7]]) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.moveTo(0, -3);
    ctx.lineTo(6, 3);
    ctx.moveTo(6, -3);
    ctx.lineTo(0, 3);
    ctx.stroke();
  } else if (kind === 'enter') {
    ctx.moveTo(8, -6);
    ctx.lineTo(8, 1.5);
    ctx.lineTo(-8, 1.5);
    ctx.moveTo(-3.5, -3);
    ctx.lineTo(-8, 1.5);
    ctx.lineTo(-3.5, 6);
    ctx.stroke();
  } else {
    ctx.arc(0, 0, 9.2, 0, Math.PI * 2);
    ctx.moveTo(5, 2.4);
    ctx.arc(0, 1.6, 5, 0.15, Math.PI - 0.15);
    ctx.stroke();
    for (const x of [-3.2, 3.2]) {
      ctx.beginPath();
      ctx.arc(x, -2.6, 1.25, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Pinta as teclas por cima do fundo da forma, em (x, y, w, h). */
export function paintKeyboard(ctx: Ctx2D, sh: ShapeSpec, x: number, y: number, w: number, h: number): void {
  const k = sh.keyboard!;
  const now = k.now ?? { press: 0, layer: 'abc' as const, shift: false };
  const c = keyboardColors(k);
  const phone = k.look === 'iphone';
  const bar = k.bar ? UNIT.bar : 0;
  const tall = UNIT.top + UNIT.row * 4 + UNIT.foot[k.look] + bar;
  ctx.save();
  // A medida da altura e a da largura são separadas (a forma pode ser esticada); as letras e os cantos não deformam.
  const [ux, uy] = [w / UNIT.w, h / tall];
  const u = Math.min(ux, uy);
  ctx.translate(x, y);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = (s: string, cx: number, cy: number, size: number, color: string, weight = 400) => {
    ctx.save();
    ctx.translate(cx * ux, cy * uy);
    ctx.scale(u, u);
    ctx.font = `${weight} ${size}px Inter, system-ui, sans-serif`;
    ctx.fillStyle = color;
    ctx.fillText(s, 0, size * 0.04);
    ctx.restore();
  };
  if (k.bar) {
    const third = UNIT.w / 3;
    k.bar.forEach((s, i) => text(s, third * (i + 0.5), bar / 2 + 3, 17, c.letter));
    ctx.fillStyle = c.letter;
    ctx.globalAlpha *= 0.18;
    for (const i of [1, 2]) ctx.fillRect((third * i - 0.5) * ux, (bar / 2 - 9) * uy, Math.max(1, ux), 24 * uy);
    ctx.globalAlpha /= 0.18;
  }
  const keys = keyboardKeys(k.look, now.layer, now.shift);
  const bright = (key: Key) => key.id === 'shift' && now.layer === 'abc' && now.shift;
  const draw = (key: Key) => {
    const press = now.key === key.id ? now.press : 0;
    const bubble = k.press === 'bubble' && press > 0 && !key.special && !!key.label && key.id !== 'espaco';
    const [cx, cy] = [key.x + key.w / 2, key.y + bar + key.h / 2];
    ctx.save();
    if (k.press === 'sink' && press) {
      ctx.translate(cx * ux, (cy + 1.5 * press) * uy);
      ctx.scale(1 - 0.09 * press, 1 - 0.09 * press);
      ctx.translate(-cx * ux, -cy * uy);
    }
    const [kx, ky, kw, kh] = [key.x * ux, (key.y + bar) * uy, key.w * ux, key.h * uy];
    const r = (phone ? 5.5 : key.id === 'enter' || key.id === 'numeros' ? 22 : 7) * u;
    // A linha de sombra embaixo da tecla.
    if (phone) {
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      round(ctx, kx, ky + (k.press === 'sink' ? 1 - press : 1) * 1.2 * u, kw, kh, r);
      ctx.fill();
    }
    const paint = (color: string, alpha = 1) => {
      const a = ctx.globalAlpha;
      ctx.globalAlpha = a * alpha;
      ctx.fillStyle = color;
      round(ctx, kx, ky, kw, kh, r);
      ctx.fill();
      ctx.globalAlpha = a;
    };
    paint(key.special && !bright(key) ? c.special : c.key);
    if (press && !bubble) paint(c.pressed, k.press === 'sink' ? press * 0.6 : press);
    const ink = bright(key) && phone && k.theme === 'dark' ? '#ffffff' : c.letter;
    if (key.icon) {
      ctx.save();
      ctx.translate(cx * ux, cy * uy);
      ctx.scale(u, u);
      icon(ctx, key.icon, 0, 0, ink, bright(key));
      ctx.restore();
    } else {
      const long = [...key.label!].length > 1;
      const faint = key.id === 'espaco' && !phone;
      const a = ctx.globalAlpha;
      if (faint) ctx.globalAlpha = a * 0.6;
      text(key.label!, cx, cy, long ? (faint ? 14 : 16) : 23, ink);
      ctx.globalAlpha = a;
    }
    ctx.restore();
  };
  keys.filter((key) => key.id !== now.key).forEach(draw);
  const down = keys.find((key) => key.id === now.key);
  if (down) {
    draw(down);
    // O balãozinho com a letra, por cima de tudo, sem sair do teclado.
    if (k.press === 'bubble' && now.press > 0 && !down.special && down.label && down.id !== 'espaco') {
      const bw = down.w + 20;
      const bh = 52;
      const bx = Math.min(UNIT.w - bw - 1, Math.max(1, down.x - 10));
      const by = Math.max(1, down.y + bar - bh + 6);
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = 7 * u;
      ctx.shadowOffsetY = 1.5 * u;
      ctx.fillStyle = c.key;
      ctx.beginPath();
      ctx.roundRect(bx * ux, by * uy, bw * ux, bh * uy, 11 * u);
      if (by + bh < down.y + bar + down.h) ctx.roundRect(down.x * ux, (by + bh - 12) * uy, down.w * ux, (down.y + bar + down.h - by - bh + 12) * uy, 5.5 * u);
      ctx.fill();
      ctx.restore();
      text(down.label, bx + bw / 2, by + bh / 2 - 1, 32, c.letter);
    }
  }
  // A barrinha de baixo do iPhone.
  if (phone) {
    ctx.fillStyle = c.letter;
    round(ctx, (UNIT.w / 2 - 67) * ux, (tall - 13) * uy, 134 * ux, 5 * uy, 3 * u);
    ctx.fill();
  }
  ctx.restore();
}
