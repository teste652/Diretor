// O que o grupo de uma conversa guarda (src/core/chat.ts): a lista das mensagens e as escolhas do painel, para mudar uma
// mensagem depois e o resto se arrumar sozinho.

import type { Clip, ShapeClip } from './model';

export type ChatLook = 'green' | 'blue' | 'gray';
export type ChatEnter = 'spring' | 'rise' | 'none';
export interface ChatMessage {
  /** m1, m2...: não muda quando a lista muda, e dá nome às camadas da mensagem. */
  id: string;
  /** Quem fala: a pessoa do celular (balão da direita) ou o contato. 'notice': um aviso no meio ("Hoje", "anos depois"). */
  who: 'me' | 'them' | 'notice';
  /** Conversa em grupo: o nome de quem mandou, escrito no balão (só em 'them'). */
  from?: string;
  text: string;
  /** Uma foto da Mídia no lugar do texto. */
  photo?: string;
  /** O segundo em que ela aparece (do começo da conversa). */
  at: number;
  /** Já está na tela quando a conversa começa: sem animação, sem som e sem pontinhos (só com `at` 0). */
  shown?: boolean;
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
  /** Conversa em grupo: a cor do nome de cada pessoa que fala. */
  people?: Record<string, string>;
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
  /** Em cartão, com esta altura (px do quadro em que foi montada): sem celular, sem campo de escrever e sem teclado. */
  height?: number;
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
export const CHAT_FROM_MAX = 30;
export const CHAT_HEIGHT = [200, 8000] as const;
/** As cores dos nomes num grupo, que se leem no balão claro e no escuro. */
export const PEOPLE_COLORS = ['#c2338b', '#2277dd', '#c45a10', '#16885f', '#8a55d8', '#a37200', '#0b8599', '#d2434b'];
/** Os campos que se pedem em addChat e setChat. */
export const CHAT_KEYS = ['messages', 'people', 'name', 'photo', 'status', 'clock', 'look', 'dark', 'colors', 'enter', 'sounds', 'frame', 'height', 'duration'] as const;
export const CHAT_MESSAGE_KEYS = ['id', 'who', 'from', 'text', 'photo', 'at', 'shown', 'dots', 'typed', 'time', 'ticks', 'read'];

/** A mensagem como se pede: o que falta sai do padrão. */
export type ChatMessageSpec = Partial<Omit<ChatMessage, 'photo' | 'from'>> & { photo?: string | null; from?: string | null };
export type ChatChanges = {
  messages?: ChatMessageSpec[];
  people?: Record<string, string | null>;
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
  height?: number | null;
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
  const first = list.findIndex((m) => m.who !== 'them' && m.who !== 'notice' && !m.photo);
  return list
    .map((m, i): ChatMessage => {
      const id = typeof m.id === 'string' && /^m\d+$/.test(m.id) && !seen.has(m.id) ? m.id : fresh();
      seen.add(id);
      const was = old.find((x) => x.id === id);
      const v = { ...was, ...Object.fromEntries(Object.entries(m).filter(([, x]) => x !== undefined)) } as Record<string, unknown>;
      const who = v.who === 'them' || v.who === 'notice' ? v.who : 'me';
      const photo = who !== 'notice' && typeof v.photo === 'string' && v.photo ? v.photo : undefined;
      const from = who === 'them' && typeof v.from === 'string' ? v.from.trim().slice(0, CHAT_FROM_MAX) : '';
      const at = m.shown === true && m.at === undefined ? 0 : ms(Math.max(0, isNum(v.at) ? v.at : 0));
      // No tempo 0, uma mensagem nova (ou trazida para lá) já está na tela; as conversas de antes continuam entrando.
      const shown = at === 0 && (typeof m.shown === 'boolean' ? m.shown : was ? !!was.shown || was.at > 0 : true);
      return {
        id,
        who,
        ...(from ? { from } : {}),
        text: text(v.text, CHAT_TEXT_MAX, ''),
        ...(photo ? { photo } : {}),
        at,
        ...(shown ? { shown } : {}),
        dots: ms(Math.min(20, Math.max(0, isNum(v.dots) ? v.dots : who === 'them' ? CHAT_DOTS : 0))),
        // Numa conversa nova, a primeira mensagem escrita por quem tem o celular é digitada no campo.
        typed: who === 'me' && !photo && !shown && (typeof v.typed === 'boolean' ? v.typed : !old.length && i === first),
        ...(typeof v.time === 'string' ? { time: v.time.slice(0, 12) } : {}),
        ticks: v.ticks === 0 || v.ticks === 1 ? v.ticks : 2,
        ...(v.read === null ? { read: null } : isNum(v.read) && v.read >= 0 ? { read: ms(v.read) } : {}),
      };
    })
    .sort((a, b) => a.at - b.at);
}

/** A cor do nome de cada pessoa do grupo: a pedida, a que ela já tinha ou a próxima livre. */
function readPeople(messages: ChatMessage[], cur: ChatInfo['people'], asked: unknown): ChatInfo['people'] {
  const names = [...new Set(messages.flatMap((m) => m.from ?? []))];
  if (!names.length) return undefined;
  const pick = (from: unknown, name: string) => {
    const v = isObj(from) && Object.hasOwn(from, name) ? from[name] : undefined;
    return v === null || (typeof v === 'string' && COLOR.test(v)) ? v : undefined;
  };
  const own = new Map(names.map((name) => [name, pick(asked, name) ?? (pick(asked, name) === null ? undefined : pick(cur, name))]));
  const used = new Set(own.values());
  names.forEach((name, i) => {
    if (own.get(name)) return;
    const color = PEOPLE_COLORS.find((x) => !used.has(x)) ?? PEOPLE_COLORS[i % PEOPLE_COLORS.length];
    used.add(color);
    own.set(name, color);
  });
  return Object.fromEntries(own) as Record<string, string>;
}

/** Embaixo do nome: num grupo, "online" vira quem está nele. */
export function chatStatus(c: ChatInfo): string {
  if (!c.people || c.status !== 'online') return c.status;
  const all = [...Object.keys(c.people), 'você'].join(', ');
  return all.length > 28 ? `${all.slice(0, 27).replace(/[\s,]+$/, '')}…` : all;
}

/** A conversa com a mudança pedida por cima (sem o campo: continua como estava). */
export function mergeChat(cur: ChatInfo, ch: ChatChanges): ChatInfo {
  const colors = ch.colors === null ? {} : { ...cur.colors, ...ch.colors };
  const own = Object.fromEntries(CHAT_COLORS.flatMap((k) => (typeof colors[k] === 'string' && COLOR.test(colors[k]) ? [[k, colors[k]]] : [])));
  const photo = ch.photo === undefined ? cur.photo : typeof ch.photo === 'string' && ch.photo ? ch.photo : undefined;
  const duration = ch.duration === undefined ? cur.duration : isNum(ch.duration) ? ms(Math.min(36_000, Math.max(1, ch.duration))) : undefined;
  const messages = ch.messages === undefined ? cur.messages : readMessages(ch.messages, cur.messages);
  const people = readPeople(messages, cur.people, ch.people);
  // Com altura é cartão; pedir o celular em volta desfaz o cartão.
  const asked = ch.height === undefined ? cur.height : isNum(ch.height) ? Math.round(Math.min(CHAT_HEIGHT[1], Math.max(CHAT_HEIGHT[0], ch.height))) : undefined;
  const height = ch.frame === true ? undefined : asked;
  return {
    messages,
    ...(people ? { people } : {}),
    name: text(ch.name, 60, cur.name),
    ...(photo ? { photo } : {}),
    status: text(ch.status, 40, cur.status),
    clock: text(ch.clock, 12, cur.clock),
    look: CHAT_LOOKS.some((x) => x.id === ch.look) ? ch.look! : cur.look,
    dark: typeof ch.dark === 'boolean' ? ch.dark : cur.dark,
    ...(Object.keys(own).length ? { colors: own } : {}),
    enter: CHAT_ENTERS.some((x) => x.id === ch.enter) ? ch.enter! : cur.enter,
    sounds: typeof ch.sounds === 'boolean' ? ch.sounds : cur.sounds,
    frame: height ? false : typeof ch.frame === 'boolean' ? ch.frame : cur.frame,
    ...(height ? { height } : {}),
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
  // As mensagens gravadas dizem tudo: nenhuma vira digitada, nem já na tela, por falta do campo.
  const messages = (raw.messages as unknown[]).map((m) => (isObj(m) ? { ...m, typed: m.typed === true, shown: m.shown === true } : m));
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
  if (o.height !== null) num('height', o.height, ...CHAT_HEIGHT);
  if (o.frame === true && isNum(o.height)) out.push('height é do cartão, que não tem o celular em volta: tire o frame.');
  if (o.people !== undefined) {
    if (!isObj(o.people)) out.push('people: {"Nome":"#rrggbb"}, com a cor de cada pessoa do grupo.');
    else for (const [k, v] of Object.entries(o.people)) if (v !== null && (typeof v !== 'string' || !COLOR.test(v))) out.push(`people.${k}: uma cor #rrggbb, ou null para a automática.`);
  }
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
        if (m.who !== undefined && m.who !== 'me' && m.who !== 'them' && m.who !== 'notice') out.push(`${at}.who: "me" (quem está com o celular, à direita), "them" (o contato) ou "notice" (aviso no meio).`);
        if (m.from !== null) str(`${at}.from`, m.from, CHAT_FROM_MAX);
        bool(`${at}.shown`, m.shown);
        if (m.shown === true && isNum(m.at) && m.at > 0) out.push(`${at}.shown: só vale com at 0.`);
        str(`${at}.text`, m.text, CHAT_TEXT_MAX);
        str(`${at}.time`, m.time, 12);
        image(`${at}.photo`, m.photo);
        if (m.id === undefined && !m.photo && !(typeof m.text === 'string' && m.text.trim())) out.push(`${at}: falta o text ou a photo.`);
        if (m.id === undefined && m.at === undefined && m.shown !== true) out.push(`${at}.at: o segundo em que ela aparece, do começo da conversa.`);
        num(`${at}.at`, m.at, 0, 3600);
        num(`${at}.dots`, m.dots, 0, 20);
        bool(`${at}.typed`, m.typed);
        if (m.ticks !== undefined && m.ticks !== 0 && m.ticks !== 1 && m.ticks !== 2) out.push(`${at}.ticks: 0, 1 ou 2.`);
        if (m.read !== null) num(`${at}.read`, m.read, -1, 3600);
      });
  }
  return out;
}
