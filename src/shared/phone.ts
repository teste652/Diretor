// O Diretor no celular: o que o site (src/phone/site), a caixa na Cloudflare (src/phone/worker.ts) e o Diretor do
// computador (src/main/phone.ts, src/renderer/phoneStudio.ts) dividem. Sem Electron e sem Node: roda nos três.
//
// O celular nunca fala com o computador. Ele grava pedidos na caixa; o Diretor busca de tempos em tempos, edita, gera um
// vídeo leve e põe na caixa, com o estado de cada projeto.

/** Uma marcação: o segundo do vídeo e o que a pessoa quer ali. */
export interface PhoneMark {
  n: number;
  at: number;
  text: string;
}

/** edit: editar; video: gerar o vídeo leve de como o projeto está; restore: voltar para uma versão guardada. */
export type PhoneRequestKind = 'edit' | 'video' | 'restore';

export interface PhoneRequest {
  id: string;
  /** Quando chegou à caixa (relógio da caixa). */
  at: number;
  project: string;
  kind: PhoneRequestKind;
  /** edit: a versão que a pessoa estava vendo; restore: para qual voltar. */
  version?: number;
  marks?: PhoneMark[];
  /** Pedido para o vídeo todo. */
  general?: string;
  /** Nome de um estilo guardado no Diretor. */
  style?: string;
}

export type PhoneStep =
  /** Na fila do Diretor. */
  | 'waiting'
  | 'opening'
  | 'editing'
  | 'rendering'
  | 'sending'
  | 'done'
  | 'failed'
  /** O uso da assinatura da IA acabou: tenta de novo sozinho. */
  | 'limit';

export interface PhoneAnswer {
  /** O número da marcação (0: o pedido geral). */
  n: number;
  ok: boolean;
  text: string;
}

/** Um pedido, como o celular acompanha. */
export interface PhoneJob {
  id: string;
  project: string;
  kind: PhoneRequestKind;
  at: number;
  step: PhoneStep;
  /** Quantas marcações vieram. */
  marks: number;
  /** 0 a 100, no vídeo leve. */
  percent?: number;
  answers?: PhoneAnswer[];
  /** O recado da IA, ou o que deu errado. */
  note?: string;
  /** A versão que saiu deste pedido, e a de antes. */
  version?: number;
  from?: number;
  /** limit: quando tenta de novo. */
  retryAt?: number;
  endedAt?: number;
}

export interface PhoneVersion {
  n: number;
  at: number;
  label: string;
  /** O vídeo leve desta versão está na caixa. */
  video?: boolean;
}

export interface PhoneProject {
  id: string;
  name: string;
  width: number;
  height: number;
  duration: number;
  updatedAt: number;
  /** Marca da miniatura (muda quando ela muda; 0: sem miniatura). */
  thumb: number;
  /** A versão de agora (null: nunca foi ao celular). */
  version: number | null;
  /** O projeto mudou no computador depois do vídeo da versão de agora. */
  changed?: boolean;
  versions: PhoneVersion[];
  /** O projeto usa o Rastro ao andar, que o vídeo leve não mostra. */
  trail?: boolean;
  /** O pedido em andamento ou na fila. */
  job?: PhoneJob;
  /** O último que terminou. */
  last?: PhoneJob;
}

export interface PhoneState {
  /** Quando o Diretor mandou (relógio da caixa). */
  at: number;
  /** "Editar sozinho" ligado. */
  alone: boolean;
  /** Os estilos guardados no Diretor. */
  styles: string[];
  projects: PhoneProject[];
}

/** O que o celular recebe: o estado, a hora da caixa e os pedidos que o Diretor ainda não buscou. */
export interface PhoneView extends PhoneState {
  now: number;
  inbox: { id: string; project: string; kind: PhoneRequestKind; at: number }[];
}

/** Sem notícia do Diretor por este tempo, o celular mostra o computador como desligado (ele avisa a cada minuto). */
export const PHONE_OFFLINE_MS = 150_000;
/** De quanto em quanto tempo o Diretor procura pedidos. */
export const PHONE_POLL_MS = 10_000;
export const PHONE_MAX_MARKS = 40;
export const PHONE_MAX_TEXT = 1500;
export const PHONE_MAX_GENERAL = 6000;
/** Pedidos esperando na caixa. */
export const PHONE_MAX_INBOX = 50;

/** Ids de projeto e de pedido: viram nome de arquivo e endereço. */
export const PHONE_ID = /^[A-Za-z0-9_-]{4,64}$/;

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');
const version = (v: unknown): number | undefined => (Number.isInteger(v) && (v as number) >= 1 && (v as number) < 1e6 ? (v as number) : undefined);

/** Confere um pedido vindo do celular (na caixa e de novo no computador: ele vem da internet). null: não vale. */
export function cleanPhoneRequest(raw: unknown, at: number): PhoneRequest | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  if (typeof r.id !== 'string' || !PHONE_ID.test(r.id) || typeof r.project !== 'string' || !PHONE_ID.test(r.project)) return null;
  const base = { id: r.id, at, project: r.project };
  const v = version(r.version);
  if (r.kind === 'video') return { ...base, kind: 'video' };
  if (r.kind === 'restore') return v ? { ...base, kind: 'restore', version: v } : null;
  if (r.kind !== 'edit') return null;
  const marks: PhoneMark[] = [];
  for (const m of Array.isArray(r.marks) ? r.marks.slice(0, PHONE_MAX_MARKS) : []) {
    const t = text((m as PhoneMark | null)?.text, PHONE_MAX_TEXT);
    const s = Number((m as PhoneMark | null)?.at);
    if (t && Number.isFinite(s) && s >= 0 && s < 86_400) marks.push({ n: marks.length + 1, at: Math.round(s * 1000) / 1000, text: t });
  }
  const general = text(r.general, PHONE_MAX_GENERAL);
  const style = text(r.style, 120);
  if (!marks.length && !general && !style) return null;
  return { ...base, kind: 'edit', ...(v ? { version: v } : {}), ...(marks.length ? { marks } : {}), ...(general ? { general } : {}), ...(style ? { style } : {}) };
}

/** 0:04, 12:31. */
export function phoneClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds + 1e-6));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
}
