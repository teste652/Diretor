// Tela Projetos: as contas e os textos da lista (sem Electron, para testar sozinho).
// Os projetos se salvam sozinhos (como no CapCut) em Documentos/Diretor/Projetos; a lista e as miniaturas
// ficam na pasta do app (userData). Cada projeto é um arquivo .diretor.json.

import { isProjectFps, type Project, type ProjectFps, projectDuration } from './model';

export const PROJECT_EXT = '.diretor.json';

/** O caminho como chave: no Windows o mesmo arquivo pode vir com barras e maiúsculas diferentes. */
export const pathKey = (path: string): string => path.replace(/\\/g, '/').toLowerCase();

/** Um projeto da lista, como a tela Projetos mostra. */
export interface ProjectCard {
  /** O id na lista (o caminho muda ao renomear; este não). */
  id: string;
  path: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  /** Segundos. */
  duration: number;
  /** Última vez que o arquivo foi gravado (ms). */
  updatedAt: number;
  /** O arquivo da miniatura (JPEG na pasta do app), ou null se ainda não tem. */
  thumb: string | null;
  /** Quando a miniatura foi gravada (a interface pede a imagem de novo quando muda). */
  thumbAt: number;
  /** O arquivo sumiu (foi movido ou apagado fora do Diretor). */
  missing: boolean;
  /** Fica na pasta Documentos/Diretor/Projetos (os outros foram abertos de outra pasta). */
  managed: boolean;
}

/** O que a lista guarda de cada projeto, para não abrir todos os arquivos a cada vez. */
export interface ProjectMeta {
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
}

export function projectMeta(p: Project): ProjectMeta {
  return { name: p.name || 'Sem título', width: p.settings.width, height: p.settings.height, fps: p.settings.fps, duration: projectDuration(p) };
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** "9:16", "16:9", "1:1", "4:5"... ou "1280×720" quando a proporção não é das comuns. */
export function formatLabel(width: number, height: number): string {
  const w = Math.round(width);
  const h = Math.round(height);
  if (!(w > 0 && h > 0)) return '';
  const g = gcd(w, h);
  const a = w / g;
  const b = h / g;
  if (a <= 21 && b <= 21) return `${a}:${b}`;
  // Tamanhos que quase batem (1366×768 é 16:9 arredondado).
  const r = w / h;
  for (const [x, y] of [[16, 9], [9, 16], [4, 3], [3, 4], [4, 5], [5, 4], [21, 9], [1, 1]] as const) if (Math.abs(r - x / y) < 0.01) return `${x}:${y}`;
  return `${w}×${h}`;
}

/** "0:32", "4:05", "1:02:09". */
export function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "editado agora", "editado há 5 min", "editado há 3 h", "editado ontem", "editado há 4 dias", "editado em 3 de nov". */
export function editedAgo(at: number, now = Date.now()): string {
  const diff = Math.max(0, now - at);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'editado agora';
  if (min < 60) return `editado há ${min} min`;
  const d = new Date(at);
  const today = new Date(now);
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(today) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return `editado há ${Math.floor(min / 60)} h`;
  if (days === 1) return 'editado ontem';
  if (days < 7) return `editado há ${days} dias`;
  const sameYear = d.getFullYear() === today.getFullYear();
  return `editado em ${d.getDate()} de ${MESES[d.getMonth()]}${sameYear ? '' : ` de ${d.getFullYear()}`}`;
}

// Nomes que o Windows não aceita como nome de arquivo.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** O nome do projeto como nome de arquivo (sem os caracteres que o Windows recusa). */
export function safeFileBase(name: string): string {
  let base = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // O Windows não aceita nome terminado em ponto ou espaço.
    .replace(/[. ]+$/, '');
  if (base.length > 80) base = base.slice(0, 80).trim();
  if (!base) base = 'Projeto';
  if (RESERVED.test(base)) base = `${base} (projeto)`;
  return base;
}

/** O nome do arquivo de um projeto chamado `name`, sem repetir os que já existem (comparação sem maiúsculas). */
export function freeFileName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  const base = safeFileBase(name);
  for (let n = 1; ; n++) {
    const file = `${base}${n === 1 ? '' : ` (${n})`}${PROJECT_EXT}`;
    if (!used.has(file.toLowerCase())) return file;
  }
}

/** O arquivo já tem o nome que o projeto pede (o próprio nome ou com um número de desempate)? */
export function fileMatchesName(fileName: string, name: string): boolean {
  const base = safeFileBase(name).toLowerCase();
  const f = fileName.toLowerCase();
  if (!f.endsWith(PROJECT_EXT)) return false;
  const stem = f.slice(0, -PROJECT_EXT.length);
  return stem === base || new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(\\d+\\)$`).test(stem);
}

/** Nome de um projeto novo: "Projeto 1", "Projeto 2"... (o próximo número depois do maior da lista). */
export function nextProjectName(names: Iterable<string>): string {
  let max = 0;
  for (const n of names) {
    const m = /^Projeto (\d+)$/.exec(n.trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Projeto ${max + 1}`;
}

/** Nome da cópia: "Viagem (cópia)", "Viagem (cópia 2)"... */
export function copyName(name: string, names: Iterable<string>): string {
  const base = name.replace(/ \(cópia(?: \d+)?\)$/, '');
  const used = new Set([...names].map((n) => n.toLowerCase()));
  for (let n = 1; ; n++) {
    const c = `${base} (cópia${n === 1 ? '' : ` ${n}`})`;
    if (!used.has(c.toLowerCase())) return c;
  }
}

/** O nome da cópia num outro formato: "Viagem (9:16)", "Viagem (9:16 2)"... (sem empilhar o formato de antes). */
export function formatCopyName(name: string, ratio: string, names: Iterable<string>): string {
  const base = name.replace(/ \((?:\d+:\d+|\d+×\d+)(?: \d+)?\)$/, '') || 'Projeto';
  const used = new Set([...names].map((n) => n.toLowerCase()));
  for (let n = 1; ; n++) {
    const c = `${base} (${ratio}${n === 1 ? '' : ` ${n}`})`;
    if (!used.has(c.toLowerCase())) return c;
  }
}

/** Para a busca: sem acentos e sem maiúsculas ("ação" acha "acao"). */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Os projetos cujo nome tem todas as palavras da busca. */
export function filterCards<T extends { name: string }>(cards: T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return cards;
  return cards.filter((c) => {
    const n = fold(c.name);
    return words.every((w) => n.includes(w));
  });
}

/** Mais recentes primeiro; os que sumiram vão para o fim. */
export function sortCards<T extends { updatedAt: number; missing: boolean; name: string }>(cards: T[]): T[] {
  return [...cards].sort((a, b) => Number(a.missing) - Number(b.missing) || b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
}

/** A busca aparece quando a lista cresce. */
export const SEARCH_FROM = 7;

/** O instante da miniatura: um pouco depois do começo (o primeiro quadro costuma ser preto ou estar entrando). */
export function thumbTime(duration: number, fps: number): number {
  if (!(duration > 0)) return 0;
  const last = Math.max(0, duration - 1 / Math.max(1, fps));
  return Math.min(last, Math.min(1, duration * 0.25));
}

// ---------- os projetos para o Claude de fora (list_projects, create_project, open_project) ----------
const nameKey = (name: string) => name.normalize('NFC').trim().toLowerCase();

/** Os projetos com este nome (sem diferença de maiúsculas). */
export const cardsNamed = <T extends { name: string }>(cards: T[], name: string): T[] => cards.filter((c) => nameKey(c.name) === nameKey(name));

/** Data e hora do computador da pessoa, para a IA: "2026-12-25 14:03". */
export function localStamp(at: number): string {
  const d = new Date(at);
  const n = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${n(d.getMonth() + 1)}-${n(d.getDate())} ${n(d.getHours())}:${n(d.getMinutes())}`;
}

/** Um projeto da lista como a IA lê. `path` só quando o nome se repete (é o que separa um do outro). */
export function projectForAi(c: ProjectCard, opts: { open?: boolean; path?: boolean } = {}): Record<string, unknown> {
  return {
    name: c.name,
    duration: Math.round(c.duration * 1000) / 1000,
    width: c.width,
    height: c.height,
    fps: Math.round(c.fps * 1000) / 1000,
    edited: localStamp(c.updatedAt),
    ...(opts.open ? { open: true } : {}),
    ...(c.missing ? { missing: true } : {}),
    ...(opts.path ? { path: c.path } : {}),
  };
}

/** O nome mais comprido de um projeto criado pela IA. */
export const PROJECT_NAME_MAX = 80;
/** Os lados do quadro (px, pares): os mesmos limites da operação setCanvas. */
export const CANVAS_SIDE = { min: 16, max: 3840 };

/** Confere o pedido de um projeto novo: os mesmos limites da tela, e nunca um nome que já existe. */
export function newProjectInput(
  raw: { name?: unknown; width?: unknown; height?: unknown; fps?: unknown },
  names: Iterable<string>,
): { name: string; width: number; height: number; fps: ProjectFps } | { error: string; message: string } {
  const bad = (message: string) => ({ error: 'invalid_param', message });
  const name = typeof raw.name === 'string' ? raw.name.replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > PROJECT_NAME_MAX) return bad(`name: o nome do projeto, de 1 a ${PROJECT_NAME_MAX} letras.`);
  const side = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v % 2 === 0 && v >= CANVAS_SIDE.min && v <= CANVAS_SIDE.max;
  if (!side(raw.width) || !side(raw.height)) return bad(`width e height: a largura e a altura em px, números pares de ${CANVAS_SIDE.min} a ${CANVAS_SIDE.max} (ex.: 1080 e 1920).`);
  if (!isProjectFps(raw.fps)) return bad('fps: 30 ou 60 (o Diretor trabalha nesses dois).');
  if ([...names].some((n) => nameKey(n) === nameKey(name)))
    return { error: 'name_taken', message: `Já existe um projeto chamado "${name}": nada foi criado nem mudado. Escolha outro nome, ou abra o que existe com open_project.` };
  return { name, width: raw.width, height: raw.height, fps: raw.fps };
}

const NO_PROJECT = 'Nenhum projeto aberto no Diretor. Peça para a pessoa abrir um projeto (ou criar um novo) na tela Projetos, ou use list_projects e open_project (ela confirma na tela), e chame de novo.';

/** A resposta do editor ao Claude (MCP) sem projeto aberto: o status diz que o editor está lá; o resto pede para abrir um. */
export function noProject(method: string): Record<string, unknown> {
  if (method === 'status') return { editor: 'aberto', project: null, message: NO_PROJECT };
  return { error: 'no_project', message: NO_PROJECT };
}
