// O que o grupo de uma conversa guarda (src/core/chat.ts): a lista das mensagens e as escolhas do painel, para mudar uma
// mensagem depois e o resto se arrumar sozinho.

import type { Clip, ShapeClip } from './model';

export type ChatLook = 'green' | 'blue' | 'gray';
export type ChatEnter = 'spring' | 'rise' | 'none';
export interface ChatMessage {
  /** m1, m2...: não muda quando a lista muda, e dá nome às camadas da mensagem. */
  id: string;
  /** Quem fala: a pessoa do celular (balão da direita) ou o contato. */
  who: 'me' | 'them';
  text: string;
  /** Uma foto da Mídia no lugar do texto. */
  photo?: string;
  /** O segundo em que ela aparece (do começo da conversa). */
  at: number;
  /** Quanto os três pontinhos ficam antes dela (s; 0: sem). */
  dots: number;
  /** Escrita no campo, com o teclado, antes de enviar (só de quem está com o celular). */
  typed: boolean;
  /** A hora dela (sem: a da conversa; "": sem hora). */
  time?: string;
  /** Um ou dois vistos, ou nenhum (só nas da direita). */
  ticks: 0 | 1 | 2;
  /** O segundo em que os vistos ficam azuis (sem, ou −1: sozinho, logo depois; null: nunca). */
  read?: number | null;
}
export const CHAT_COLORS = ['me', 'meText', 'them', 'themText', 'back', 'accent'] as const;
export type ChatColors = Partial<Record<(typeof CHAT_COLORS)[number], string>>;
export interface ChatInfo {
  messages: ChatMessage[];
  name: string;
  /** A foto do contato (da Mídia). Sem: a primeira letra do nome. */
  photo?: string;
  /** Embaixo do nome ("online"; "": sem). */
  status: string;
  /** A hora do celular e das mensagens. */
  clock: string;
  look: ChatLook;
  dark: boolean;
  colors?: ChatColors;
  enter: ChatEnter;
  /** Som ao enviar e ao receber. */
  sounds: boolean;
  /** Com o celular em volta. */
  frame: boolean;
  /** Quanto dura (sem: até um pouco depois da última mensagem). */
  duration?: number;
  /** O lugar e o tamanho com que foi montada, e o quadro de então. */
  place: { x: number; y: number; scale: number; w: number; h: number };
  /** As camadas que não têm o id de fábrica (uma conversa colada): pedaço → id. */
  parts?: Record<string, string>;
}

export const CHAT_LOOKS: { id: ChatLook; label: string }[] = [
  { id: 'green', label: 'Verde' },
  { id: 'blue', label: 'Azul' },
  { id: 'gray', label: 'Cinza' },
];
export const CHAT_ENTERS: { id: ChatEnter; label: string }[] = [
  { id: 'spring', label: 'Mola' },
  { id: 'rise', label: 'Subir' },
  { id: 'none', label: 'Sem animação' },
];
export const CHAT_DOTS = 1.1;
export const CHAT_MAX = 40;
export const CHAT_TEXT_MAX = 600;
/** Os campos que se pedem em addChat e setChat. */
export const CHAT_KEYS = ['messages', 'name', 'photo', 'status', 'clock', 'look', 'dark', 'colors', 'enter', 'sounds', 'frame', 'duration'] as const;
export const CHAT_MESSAGE_KEYS = ['id', 'who', 'text', 'photo', 'at', 'dots', 'typed', 'time', 'ticks', 'read'];

/** A mensagem como se pede: o que falta sai do padrão. */
export type ChatMessageSpec = Partial<Omit<ChatMessage, 'photo'>> & { photo?: string | null };
export type ChatChanges = {
  messages?: ChatMessageSpec[];
  name?: string;
  photo?: string | null;
  status?: string;
  clock?: string;
  look?: ChatLook;
  dark?: boolean;
  colors?: { [K in keyof ChatColors]?: string | null } | null;
  enter?: ChatEnter;
  sounds?: boolean;
  frame?: boolean;
  duration?: number | null;
};

export const EXAMPLE_MESSAGES: ChatMessageSpec[] = [
  { who: 'me', text: 'Oi! Tudo bem?', at: 2.2, typed: true },
  { who: 'them', text: 'Tudo ótimo! Como posso ajudar?', at: 4.2 },
];
export const EMPTY_CHAT: Omit<ChatInfo, 'place'> = { messages: [], name: 'Nome do contato', status: 'online', clock: '19:22', look: 'green', dark: false, enter: 'spring', sounds: true, frame: true };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const ms = (v: number) => Math.round(v * 1000) / 1000;
const COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const text = (v: unknown, max: number, def: string) => (typeof v === 'string' ? v.slice(0, max) : def);

/** As mensagens arrumadas: em ordem de tempo, com id. `old`: as de antes (o que não veio continua como estava). */
function readMessages(raw: unknown, old: ChatMessage[]): ChatMessage[] {
  const list = (Array.isArray(raw) ? raw : []).filter(isObj).slice(0, CHAT_MAX);
  const used = new Set<string>([...list.map((m) => String(m.id ?? '')), ...old.map((m) => m.id)]);
  const fresh = () => {
    let n = 1;
    while (used.has(`m${n}`)) n++;
    used.add(`m${n}`);
    return `m${n}`;
  };
  const seen = new Set<string>();
  const first = list.findIndex((m) => m.who !== 'them' && !m.photo);
  return list
    .map((m, i): ChatMessage => {
      const id = typeof m.id === 'string' && /^m\d+$/.test(m.id) && !seen.has(m.id) ? m.id : fresh();
      seen.add(id);
      const was = old.find((x) => x.id === id);
      const v = { ...was, ...Object.fromEntries(Object.entries(m).filter(([, x]) => x !== undefined)) } as Record<string, unknown>;
      const who = v.who === 'them' ? 'them' : 'me';
      const photo = typeof v.photo === 'string' && v.photo ? v.photo : undefined;
      return {
        id,
        who,
        text: text(v.text, CHAT_TEXT_MAX, ''),
        ...(photo ? { photo } : {}),
        at: ms(Math.max(0, isNum(v.at) ? v.at : 0)),
        dots: ms(Math.min(20, Math.max(0, isNum(v.dots) ? v.dots : who === 'them' ? CHAT_DOTS : 0))),
        // Numa conversa nova, a primeira mensagem escrita por quem tem o celular é digitada no campo.
        typed: who === 'me' && !photo && (typeof v.typed === 'boolean' ? v.typed : !old.length && i === first),
        ...(typeof v.time === 'string' ? { time: v.time.slice(0, 12) } : {}),
        ticks: v.ticks === 0 || v.ticks === 1 ? v.ticks : 2,
        ...(v.read === null ? { read: null } : isNum(v.read) && v.read >= 0 ? { read: ms(v.read) } : {}),
      };
    })
    .sort((a, b) => a.at - b.at);
}

/** A conversa com a mudança pedida por cima (sem o campo: continua como estava). */
export function mergeChat(cur: ChatInfo, ch: ChatChanges): ChatInfo {
  const colors = ch.colors === null ? {} : { ...cur.colors, ...ch.colors };
  const own = Object.fromEntries(CHAT_COLORS.flatMap((k) => (typeof colors[k] === 'string' && COLOR.test(colors[k]) ? [[k, colors[k]]] : [])));
  const photo = ch.photo === undefined ? cur.photo : typeof ch.photo === 'string' && ch.photo ? ch.photo : undefined;
  const duration = ch.duration === undefined ? cur.duration : isNum(ch.duration) ? ms(Math.min(36_000, Math.max(1, ch.duration))) : undefined;
  return {
    messages: ch.messages === undefined ? cur.messages : readMessages(ch.messages, cur.messages),
    name: text(ch.name, 60, cur.name),
    ...(photo ? { photo } : {}),
    status: text(ch.status, 40, cur.status),
    clock: text(ch.clock, 12, cur.clock),
    look: CHAT_LOOKS.some((x) => x.id === ch.look) ? ch.look! : cur.look,
    dark: typeof ch.dark === 'boolean' ? ch.dark : cur.dark,
    ...(Object.keys(own).length ? { colors: own } : {}),
    enter: CHAT_ENTERS.some((x) => x.id === ch.enter) ? ch.enter! : cur.enter,
    sounds: typeof ch.sounds === 'boolean' ? ch.sounds : cur.sounds,
    frame: typeof ch.frame === 'boolean' ? ch.frame : cur.frame,
    ...(duration ? { duration } : {}),
    place: cur.place,
    ...(cur.parts ? { parts: cur.parts } : {}),
  };
}

/** A conversa lida do disco (undefined: não é uma). */
export function readChatInfo(raw: unknown): ChatInfo | undefined {
  if (!isObj(raw) || !isObj(raw.place) || !Array.isArray(raw.messages)) return undefined;
  const pl = raw.place as Record<string, unknown>;
  if (![pl.x, pl.y, pl.scale, pl.w, pl.h].every(isNum) || !((pl.scale as number) > 0) || !((pl.w as number) > 0) || !((pl.h as number) > 0)) return undefined;
  const parts = isObj(raw.parts) ? Object.fromEntries(Object.entries(raw.parts).filter(([, v]) => typeof v === 'string' && v)) : {};
  const place = { x: pl.x, y: pl.y, scale: pl.scale, w: pl.w, h: pl.h } as ChatInfo['place'];
  // As mensagens gravadas dizem tudo: nenhuma vira digitada por falta do campo.
  const messages = (raw.messages as unknown[]).map((m) => (isObj(m) ? { ...m, typed: m.typed === true } : m));
  return mergeChat({ ...EMPTY_CHAT, place, ...(Object.keys(parts).length ? { parts: parts as Record<string, string> } : {}) }, { ...(raw as ChatChanges), messages: messages as ChatMessageSpec[] });
}

/** A conversa que este clipe é (undefined: não é uma). */
export const chatInfo = (c: Clip | undefined): ChatInfo | undefined => (c?.kind === 'shape' ? c.group?.chat : undefined);
export const isChat = (c: Clip | undefined): c is ShapeClip => !!chatInfo(c);

/** O que está errado num pedido de addChat ou setChat. */
export function chatErrors(o: Record<string, unknown>, isImage: (id: string) => boolean): string[] {
  const out: string[] = [];
  const str = (k: string, v: unknown, max: number) => {
    if (v !== undefined && (typeof v !== 'string' || v.length > max)) out.push(`${k} deve ser um texto de até ${max} letras.`);
  };
  const num = (k: string, v: unknown, a: number, b: number) => {
    if (v !== undefined && (!isNum(v) || v < a || v > b)) out.push(`${k} vai de ${a} a ${b}.`);
  };
  const bool = (k: string, v: unknown) => {
    if (v !== undefined && typeof v !== 'boolean') out.push(`${k} deve ser true ou false.`);
  };
  const image = (k: string, v: unknown) => {
    if (v !== undefined && v !== null && (typeof v !== 'string' || !isImage(v))) out.push(`${k}: o mediaId de uma imagem da Mídia.`);
  };
  str('name', o.name, 60);
  str('status', o.status, 40);
  str('clock', o.clock, 12);
  image('photo', o.photo);
  bool('dark', o.dark);
  bool('sounds', o.sounds);
  bool('frame', o.frame);
  if (o.duration !== null) num('duration', o.duration, 1, 36_000);
  if (o.look !== undefined && !CHAT_LOOKS.some((x) => x.id === o.look)) out.push(`look: ${CHAT_LOOKS.map((x) => x.id).join(', ')}.`);
  if (o.enter !== undefined && !CHAT_ENTERS.some((x) => x.id === o.enter)) out.push(`enter: ${CHAT_ENTERS.map((x) => x.id).join(', ')}.`);
  if (o.colors !== undefined && o.colors !== null) {
    if (!isObj(o.colors)) out.push(`colors: {${CHAT_COLORS.join(', ')}} em #rrggbb, ou null.`);
    else for (const [k, v] of Object.entries(o.colors)) if (!(CHAT_COLORS as readonly string[]).includes(k) || (v !== null && (typeof v !== 'string' || !COLOR.test(v)))) out.push(`colors.${k}: use ${CHAT_COLORS.join(', ')}, com uma cor #rrggbb.`);
  }
  if (o.messages !== undefined) {
    if (!Array.isArray(o.messages) || !o.messages.length || o.messages.length > CHAT_MAX) out.push(`messages: a lista de 1 a ${CHAT_MAX} mensagens.`);
    else
      o.messages.forEach((m, i) => {
        const at = `messages[${i}]`;
        if (!isObj(m)) return void out.push(`${at} deve ser {"who","text" ou "photo","at"}.`);
        for (const k of Object.keys(m)) if (!CHAT_MESSAGE_KEYS.includes(k)) out.push(`${at}.${k} não existe (use ${CHAT_MESSAGE_KEYS.join(', ')}).`);
        if (m.who !== undefined && m.who !== 'me' && m.who !== 'them') out.push(`${at}.who: "me" (quem está com o celular, à direita) ou "them" (o contato).`);
        str(`${at}.text`, m.text, CHAT_TEXT_MAX);
        str(`${at}.time`, m.time, 12);
        image(`${at}.photo`, m.photo);
        if (m.id === undefined && !m.photo && !(typeof m.text === 'string' && m.text.trim())) out.push(`${at}: falta o text ou a photo.`);
        if (m.id === undefined && m.at === undefined) out.push(`${at}.at: o segundo em que ela aparece, do começo da conversa.`);
        num(`${at}.at`, m.at, 0, 3600);
        num(`${at}.dots`, m.dots, 0, 20);
        bool(`${at}.typed`, m.typed);
        if (m.ticks !== undefined && m.ticks !== 0 && m.ticks !== 1 && m.ticks !== 2) out.push(`${at}.ticks: 0, 1 ou 2.`);
        if (m.read !== null) num(`${at}.read`, m.read, -1, 3600);
      });
  }
  return out;
}
