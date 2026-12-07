// Proxies na interface: a situação de cada vídeo do projeto (na fila, fazendo,
// pronto) e a escolha "prévia com proxy" ou com o original, guardada neste computador.
import { useSyncExternalStore } from 'react';
import type { MediaItem, Project } from '../core/model';
import { isPreviewQuality, type PreviewQuality } from '../core/previewQuality';
import type { ProxyStatus } from '../main/proxies';
import { session } from './store';

const PROXY_KEY = 'diretor.previa.proxy';
const QUALITY_KEY = 'diretor.previa.qualidade';

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* sem armazenamento: vale até fechar */
  }
};

let enabled = read(PROXY_KEY) !== 'off';
let quality: PreviewQuality = (() => {
  const q = read(QUALITY_KEY);
  return isPreviewQuality(q) ? q : 'auto';
})();
const byPath = new Map<string, ProxyStatus>();
/** Proxies que o Chromium não abriu: a prévia volta ao original desse vídeo. */
const broken = new Set<string>();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

/** Ordem do andamento: uma resposta atrasada da fila não volta um proxy pronto para "na fila". */
const RANK: Record<ProxyStatus['state'], number> = { queued: 0, working: 1, none: 2, ready: 2, failed: 2 };

function apply(st: ProxyStatus, fromList: boolean): void {
  const cur = byPath.get(st.path);
  if (fromList && cur && RANK[cur.state] > RANK[st.state]) return;
  byPath.set(st.path, st);
}

export const proxies = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  /** A prévia usa os proxies prontos? */
  enabled: () => enabled,
  setEnabled(v: boolean): void {
    if (v === enabled) return;
    enabled = v;
    write(PROXY_KEY, v ? 'on' : 'off');
    emit();
  },
  quality: () => quality,
  setQuality(q: PreviewQuality): void {
    if (q === quality) return;
    quality = q;
    write(QUALITY_KEY, q);
    emit();
  },
  status: (path: string): ProxyStatus | undefined => byPath.get(path),
  /** O arquivo que a prévia abre para este vídeo: o proxy pronto (com o proxy ligado) ou o original. */
  pathFor(m: MediaItem): string {
    const st = byPath.get(m.path);
    return enabled && st?.state === 'ready' && st.proxyPath && !broken.has(st.proxyPath) ? st.proxyPath : m.path;
  },
  /** O proxy pronto, mesmo com a prévia no original (o cache de render parte dele: é mais rápido e sai em tamanho de prévia). */
  readyPath(m: MediaItem): string {
    const st = byPath.get(m.path);
    return st?.state === 'ready' && st.proxyPath && !broken.has(st.proxyPath) ? st.proxyPath : m.path;
  },
  /** Este arquivo é um proxy? */
  isProxyFile(path: string): boolean {
    for (const st of byPath.values()) if (st.proxyPath === path) return true;
    return false;
  },
  /** O Chromium não abriu este proxy: a prévia volta ao original. */
  markBroken(proxyPath: string): void {
    if (broken.has(proxyPath)) return;
    broken.add(proxyPath);
    emit();
  },
  /** Resumo dos vídeos do projeto, para o botão da prévia. */
  summary(p: Project): { relevant: boolean; ready: number; working: number; progress: number | null } {
    let relevant = false;
    let ready = 0;
    let working = 0;
    let progress: number | null = null;
    for (const m of p.media) {
      const st = byPath.get(m.path);
      if (!st || st.state === 'none') continue;
      relevant = true;
      if (st.state === 'ready' && st.proxyPath && !broken.has(st.proxyPath)) ready++;
      if (st.state === 'queued' || st.state === 'working') {
        working++;
        if (st.state === 'working' && progress === null) progress = st.progress ?? 0;
      }
    }
    return { relevant, ready, working, progress };
  },
};

export function useProxies(): typeof proxies {
  useSyncExternalStore(proxies.subscribe, proxies.version);
  return proxies;
}

/** Vídeos já pedidos ao processo principal (cada um uma vez por sessão da interface). */
const requested = new Set<string>();

function ensureFor(p: Project): void {
  const api = window.diretor;
  if (!api?.proxyEnsure) return;
  // Só vídeo tem proxy (música e imagem não).
  const missing = [...new Set(p.media.filter((m) => m.width > 0 && !m.still).map((m) => m.path))].filter((path) => !requested.has(path));
  if (!missing.length) return;
  for (const path of missing) requested.add(path);
  api
    .proxyEnsure(missing)
    .then((list) => {
      for (const st of list) apply(st, true);
      emit();
    })
    .catch(() => {
      for (const path of missing) requested.delete(path);
    });
}

let started = false;

/** Começa a acompanhar os proxies: pede os dos vídeos do projeto e de cada vídeo que entrar. */
export function initProxies(): void {
  if (started) return;
  started = true;
  window.diretor?.onProxyEvent?.((st) => {
    apply(st, false);
    emit();
  });
  ensureFor(session.project);
  session.subscribe(() => ensureFor(session.project));
}
