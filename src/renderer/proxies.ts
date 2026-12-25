// Proxies na interface: a situação de cada vídeo do projeto (na fila, fazendo,
// pronto) e a escolha "prévia com proxy" ou com o original, guardada neste computador.
import { useSyncExternalStore } from 'react';
import { onFileChanged } from '../core/fileRev';
import type { MediaItem, Project } from '../core/model';
import { isPreviewQuality, type PreviewQuality } from '../core/previewQuality';
import type { ProxyStatus } from '../main/proxies';
import { session } from './store';
import { showToast } from './ui';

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
/**
 * Muda só quando o arquivo que a prévia abre pode ter mudado (um proxy ficou pronto, quebrou, o original sumiu ou
 * voltou, o proxy foi ligado ou desligado, a qualidade trocou). O andamento de um proxy sendo feito (um aviso por ponto
 * percentual) não conta: antes, cada aviso refazia o quadro parado da prévia, e num projeto pesado o app travava a cada
 * instante enquanto um vídeo comprido era preparado.
 */
let sourceVersion = 0;
/** Muda quando o estado de algum proxy muda (na fila, sendo feito, pronto, falhou), sem contar o andamento. */
let stateVersion = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

/** Ordem do andamento: uma resposta atrasada da fila não volta um proxy pronto para "na fila". */
const RANK: Record<ProxyStatus['state'], number> = { queued: 0, working: 1, none: 2, ready: 2, failed: 2 };

function apply(st: ProxyStatus, fromList: boolean): void {
  const cur = byPath.get(st.path);
  // O original voltou (baixado de novo, HD ligado): o proxy dele recomeça, mesmo que o antigo estivesse pronto.
  if (fromList && cur && RANK[cur.state] > RANK[st.state] && !cur.originalMissing) return;
  byPath.set(st.path, st);
  if (usable(cur) !== usable(st) || !!cur?.originalMissing !== !!st.originalMissing) sourceVersion++;
  if (!cur || cur.state !== st.state || cur.proxyPath !== st.proxyPath || !!cur.originalMissing !== !!st.originalMissing || cur.width !== st.width || cur.height !== st.height) stateVersion++;
  if (st.originalMissing) warnMissing(st.path);
}

/** Avisados nesta sessão: um aviso por vídeo. */
const warned = new Set<string>();
/** O original sumiu: a prévia segue com a cópia leve, mas o vídeo final precisa dele. */
function warnMissing(path: string): void {
  if (warned.has(path)) return;
  warned.add(path);
  const name = session.project.media.find((m) => m.path === path)?.name;
  showToast(`${name ? `"${name}"` : 'Um vídeo'} não está mais no computador: a prévia usa a cópia leve. Para exportar, ponha o vídeo de volta no mesmo lugar.`, false, { ms: 9000 });
}

/** A cópia leve pronta e que abre (ou undefined). */
const usable = (st: ProxyStatus | undefined): string | undefined => (st?.state === 'ready' && st.proxyPath && !broken.has(st.proxyPath) ? st.proxyPath : undefined);

export const proxies = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  /** Muda quando o arquivo que a prévia abre pode ter mudado (não a cada passo do andamento de um proxy). */
  sourceVersion: () => sourceVersion,
  /** Muda quando o estado de um proxy muda ou a prévia troca de arquivo (não a cada passo do andamento). */
  stateVersion: () => stateVersion + sourceVersion,
  /** A prévia usa os proxies prontos? */
  enabled: () => enabled,
  setEnabled(v: boolean): void {
    if (v === enabled) return;
    enabled = v;
    write(PROXY_KEY, v ? 'on' : 'off');
    sourceVersion++;
    emit();
  },
  quality: () => quality,
  setQuality(q: PreviewQuality): void {
    if (q === quality) return;
    quality = q;
    write(QUALITY_KEY, q);
    sourceVersion++;
    emit();
  },
  status: (path: string): ProxyStatus | undefined => byPath.get(path),
  /** O arquivo que a prévia abre para este vídeo: o proxy pronto (com o proxy ligado, ou se o original sumiu) ou o original. */
  pathFor(m: MediaItem): string {
    const st = byPath.get(m.path);
    return ((enabled || st?.originalMissing) && usable(st)) || m.path;
  },
  /** O proxy pronto, mesmo com a prévia no original (o cache de render parte dele: é mais rápido e sai em tamanho de prévia). */
  readyPath(m: MediaItem): string {
    return usable(byPath.get(m.path)) ?? m.path;
  },
  /** O original; se ele sumiu do disco, o proxy feito antes (as conferências da IA e as miniaturas continuam). */
  fallbackPath(m: MediaItem): string {
    const st = byPath.get(m.path);
    return (st?.originalMissing && usable(st)) || m.path;
  },
  /** O original deste vídeo sumiu e a prévia está na cópia leve? */
  originalMissing: (path: string): boolean => !!byPath.get(path)?.originalMissing,
  /** Este arquivo é um proxy? */
  isProxyFile(path: string): boolean {
    for (const st of byPath.values()) if (st.proxyPath === path) return true;
    return false;
  },
  /** O Chromium não abriu este proxy: a prévia volta ao original. */
  markBroken(proxyPath: string): void {
    if (broken.has(proxyPath)) return;
    broken.add(proxyPath);
    sourceVersion++;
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

/**
 * Para o erro da exportação (e do quadro salvo como imagem): algum vídeo da linha do tempo está na cópia leve
 * porque o original sumiu? Explica por que a prévia mostra e o vídeo final não sai ('' se não).
 */
export function missingOriginalNote(p: Project): string {
  const used = new Set(p.clips.filter((c) => c.kind === 'video').map((c) => c.mediaId));
  return p.media.some((m) => used.has(m.id) && byPath.get(m.path)?.originalMissing)
    ? '\nA prévia mostra a cópia leve (540p), mas o vídeo final precisa do original: ponha o arquivo de volta nesse lugar (ou baixe de novo com o mesmo nome).'
    : '';
}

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
  // O original foi trocado por outro com o mesmo nome: a cópia leve era do antigo. A prévia vai para o original até a nova ficar pronta.
  onFileChanged((path) => {
    byPath.delete(path);
    if (!requested.delete(path)) return;
    sourceVersion++;
    stateVersion++;
    ensureFor(session.project);
    emit();
  });
  // Voltando para o Diretor (depois de baixar de novo ou ligar o HD): confere se o original que sumiu voltou.
  window.addEventListener('focus', () => {
    let again = false;
    for (const st of byPath.values()) if (st.originalMissing && requested.delete(st.path)) again = true;
    if (again) ensureFor(session.project);
  });
}
