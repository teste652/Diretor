// Espaço das cópias que o Diretor guarda na pasta de dados (proxies/ e audio-cache/): o que é
// cada arquivo, quanto ocupa e o que pode sair. Puro (sem Node nem DOM): o processo principal
// lê as pastas e os projetos, chama isto e apaga o que vier na lista.
//
// Nunca sai: o que foi usado nesta sessão (o projeto aberto) e a cópia de um vídeo cujo original
// sumiu enquanto algum projeto ainda usa esse vídeo (a prévia desse projeto depende dela).

/** O que é cada grupo de arquivos. */
export type CacheKind = 'proxy' | 'sound' | 'variant' | 'render' | 'cutout' | 'part';

export interface CacheEntry {
  /** Pasta (proxies ou audio-cache). */
  dir: 'proxies' | 'audio';
  name: string;
  size: number;
  /** Último uso (mtime, ms). */
  mtime: number;
}

export interface CacheGroup {
  id: string;
  kind: CacheKind;
  dir: 'proxies' | 'audio';
  /** Chave do original (24 hex): proxy, som e variações. */
  key?: string;
  /** Variação do som (Voz recomendada, velocidade, efeito): "<chave>-<cadeia>". */
  variant?: string;
  files: CacheEntry[];
  size: number;
  /** Último uso do grupo. */
  used: number;
}

const HEX24 = '[0-9a-f]{24}';
const PROXY = new RegExp(`^(${HEX24})\\.mp4$`);
/** Recorte automático da pessoa (cutout.ts), qualquer versão: um arquivo por bloco de quadros, todos do mesmo vídeo juntos. */
const CUTOUT = new RegExp(`^(${HEX24})\\.(?:recorte\\d+-\\d+(?:-[a-z0-9_]+)?|apagar\\d+-[0-9a-f]+)\\.bin$`);
const RENDER = /^render-[0-9a-f]{32}\.mp4$/;
const SOUND = new RegExp(`^(${HEX24})\\.(pcm|picos|semsom|marcas-[^/\\\\]+\\.json)$`);
const VARIANT = new RegExp(`^((${HEX24})-[0-9a-f]{8})(?:\\.b\\d+-\\d+)?\\.pcm$`);
/** Cópia sendo feita (ou largada por um travamento). */
const PART = /\.parte(\.mp4)?$/;

/** Junta os arquivos das duas pastas em grupos (o som de um vídeo = PCM, picos, marcas). O que não é do cache fica de fora. */
export function groupCache(entries: readonly CacheEntry[]): CacheGroup[] {
  const groups = new Map<string, CacheGroup>();
  const add = (id: string, kind: CacheKind, e: CacheEntry, extra: Partial<CacheGroup> = {}) => {
    let g = groups.get(id);
    if (!g) {
      g = { id, kind, dir: e.dir, files: [], size: 0, used: 0, ...extra };
      groups.set(id, g);
    }
    g.files.push(e);
    g.size += e.size;
    g.used = Math.max(g.used, e.mtime);
  };
  for (const e of entries) {
    let m: RegExpExecArray | null;
    if (PART.test(e.name)) add(`part:${e.dir}:${e.name}`, 'part', e);
    else if (e.dir === 'proxies' && (m = PROXY.exec(e.name))) add(`proxy:${m[1]}`, 'proxy', e, { key: m[1] });
    else if (e.dir === 'proxies' && (m = CUTOUT.exec(e.name))) add(`cutout:${m[1]}`, 'cutout', e, { key: m[1] });
    else if (e.dir === 'proxies' && RENDER.test(e.name)) add(`render:${e.name}`, 'render', e);
    else if (e.dir === 'audio' && (m = VARIANT.exec(e.name))) add(`variant:${m[1]}`, 'variant', e, { key: m[2], variant: m[1] });
    else if (e.dir === 'audio' && (m = SOUND.exec(e.name))) add(`sound:${m[1]}`, 'sound', e, { key: m[1] });
  }
  return [...groups.values()];
}

/** O que os projetos usam e o que não pode sair agora. */
export interface CacheUse {
  /** Chaves de proxy dos vídeos dos projetos. */
  proxyKeys: ReadonlySet<string>;
  /** Chaves do som dos vídeos dos projetos. */
  soundKeys: ReadonlySet<string>;
  /** Variações do som usadas ("<chave>-<cadeia>"). */
  variants: ReadonlySet<string>;
  /** Chaves (proxy ou som) de vídeos dos projetos cujo original sumiu: a prévia depende delas. */
  missing: ReadonlySet<string>;
  /** Usadas nesta sessão (o projeto aberto): nunca saem. */
  sessionProxy: ReadonlySet<string>;
  sessionSound: ReadonlySet<string>;
  /** Quando o Diretor abriu (ms): trechos renderizados usados depois disso são desta sessão. */
  startedAt: number;
  /** Todos os projetos foram lidos? Se algum não pôde ser lido, a limpeza sozinha não apaga por "não estar em projeto". */
  complete: boolean;
}

/** Cópia de um vídeo que nenhum projeto usa, sem uso há este tempo: sai sozinha. */
export const ORPHAN_AGE_MS = 2 * 24 * 3600_000;
/** Trecho renderizado sem uso há este tempo: sai sozinho (a edição mudou e ele não serve mais). */
export const RENDER_AGE_MS = 7 * 24 * 3600_000;
/** Cópia pela metade sem mudar há este tempo: largada por um travamento. */
export const PART_AGE_MS = 24 * 3600_000;

const inSession = (g: CacheGroup, u: CacheUse): boolean => {
  if (g.kind === 'proxy' || g.kind === 'cutout') return u.sessionProxy.has(g.key!);
  if (g.kind === 'sound' || g.kind === 'variant') return u.sessionSound.has(g.key!);
  if (g.kind === 'render') return g.used >= u.startedAt;
  return false;
};

/** O original sumiu e um projeto usa o vídeo: só esta cópia sobrou. */
const isMissingCopy = (g: CacheGroup, u: CacheUse): boolean => (g.kind === 'proxy' || g.kind === 'cutout' || g.kind === 'sound' || g.kind === 'variant') && !!g.key && u.missing.has(g.key) && inProjects(g, u);

const inProjects = (g: CacheGroup, u: CacheUse): boolean => {
  if (g.kind === 'proxy' || g.kind === 'cutout') return u.proxyKeys.has(g.key!);
  if (g.kind === 'sound') return u.soundKeys.has(g.key!);
  if (g.kind === 'variant') return u.variants.has(g.variant!);
  return false;
};

/** Não pode sair de jeito nenhum agora. */
export const isProtected = (g: CacheGroup, u: CacheUse): boolean => inSession(g, u) || isMissingCopy(g, u);

/** Nenhum projeto usa (ou, no trecho renderizado e na cópia pela metade, ficou velho). */
function isOrphan(g: CacheGroup, u: CacheUse, now: number, aged: boolean): boolean {
  if (g.kind === 'part') return now - g.used >= (aged ? PART_AGE_MS : 60_000);
  if (g.kind === 'render') return !aged || now - g.used >= RENDER_AGE_MS;
  if (inProjects(g, u)) return false;
  return !aged || now - g.used >= ORPHAN_AGE_MS;
}

export type CleanMode =
  /** Sozinha (ao abrir e depois de cada cópia nova): o que sobrou há dias e o teto. */
  | 'auto'
  /** Botão "Apagar o que não está em projetos". */
  | 'orphans'
  /** Botão "Apagar tudo": tudo, menos o projeto aberto e as cópias de originais apagados. */
  | 'all';

/**
 * Os grupos a apagar. `limit`: teto em bytes (null: sem teto). Primeiro o que sobrou (cópias de
 * vídeos fora dos projetos, variações do som que nenhum clipe usa, trechos velhos, cópias pela
 * metade); depois, se ainda passa do teto, os usados há mais tempo.
 */
export function cleanPlan(groups: readonly CacheGroup[], use: CacheUse, opts: { mode: CleanMode; limit: number | null; now: number }): CacheGroup[] {
  const out: CacheGroup[] = [];
  const taken = new Set<string>();
  const take = (g: CacheGroup) => {
    out.push(g);
    taken.add(g.id);
  };
  for (const g of groups) {
    if (isProtected(g, use)) continue;
    if (opts.mode === 'all') {
      // A cópia pela metade que ainda está sendo feita fica.
      if (g.kind !== 'part' || isOrphan(g, use, opts.now, false)) take(g);
    }
    // Sem ler todos os projetos, a limpeza sozinha não sabe se a cópia de um vídeo é de algum deles.
    else if (opts.mode === 'auto' && !use.complete && g.kind !== 'part' && g.kind !== 'render') continue;
    else if (isOrphan(g, use, opts.now, opts.mode === 'auto')) take(g);
  }
  if (opts.limit !== null) {
    let total = groups.reduce((s, g) => s + (taken.has(g.id) ? 0 : g.size), 0);
    for (const g of [...groups].sort((a, b) => a.used - b.used)) {
      if (total <= opts.limit) break;
      if (taken.has(g.id) || isProtected(g, use) || g.kind === 'part') continue;
      take(g);
      total -= g.size;
    }
  }
  return out;
}

export interface CacheSummary {
  total: number;
  proxies: number;
  sound: number;
  /** Variações do som (Voz recomendada, velocidade, efeitos). */
  variants: number;
  render: number;
  /** Recortes automáticos da pessoa. */
  cutouts: number;
  parts: number;
  /** Cópias de originais apagados que algum projeto usa (não saem com os botões). */
  missing: number;
  /** O que "Apagar o que não está em projetos" liberaria agora. */
  orphans: number;
}

export function summarize(groups: readonly CacheGroup[], use: CacheUse, now: number): CacheSummary {
  const s: CacheSummary = { total: 0, proxies: 0, sound: 0, variants: 0, render: 0, cutouts: 0, parts: 0, missing: 0, orphans: 0 };
  for (const g of groups) {
    s.total += g.size;
    if (g.kind === 'proxy') s.proxies += g.size;
    else if (g.kind === 'sound') s.sound += g.size;
    else if (g.kind === 'variant') s.variants += g.size;
    else if (g.kind === 'render') s.render += g.size;
    else if (g.kind === 'cutout') s.cutouts += g.size;
    else s.parts += g.size;
    if (isMissingCopy(g, use)) s.missing += g.size;
  }
  for (const g of cleanPlan(groups, use, { mode: 'orphans', limit: null, now })) s.orphans += g.size;
  return s;
}

/** Tetos que a pessoa escolhe (GB; null = sem teto). */
export const CACHE_LIMITS_GB = [5, 10, 20, 50, null] as const;
export const DEFAULT_LIMIT_GB = 10;
export const parseLimit = (raw: unknown): number | null =>
  raw === null ? null : typeof raw === 'number' && (CACHE_LIMITS_GB as readonly (number | null)[]).includes(raw) ? raw : DEFAULT_LIMIT_GB;
