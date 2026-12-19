// Cache de render na interface: os trechos pesados do projeto (laranja na régua),
// os já renderizados (verde), o trecho sendo renderizado e onde a prévia tocando
// tropeçou. Renderizar usa a mesma exportação (mesmo compositor, mesmo som), só
// do trecho, em tamanho de prévia e a partir dos proxies; o arquivo vai para a
// pasta dos proxies (teto de 10 GB junto com eles). O vídeo exportado nunca usa o cache.
import { useSyncExternalStore } from 'react';
import type { MediaItem, Project } from '../core/model';
import { proxySize } from '../core/proxy';
import { type DecodeSize, type HeavyRange, heavyRanges, pieceAt, pieces, RENDER_BITRATE, readyRangeAt, renderSize } from '../core/renderCache';
import { cancelExport, exporterBusy, exportProject } from './exporter';
import { proxies } from './proxies';
import { showToast } from './ui';

export type RangeState = 'heavy' | 'rendering' | 'ready';

export interface CacheRange extends HeavyRange {
  state: RangeState;
  /** Andamento da renderização (0 a 1), em `rendering`. */
  progress?: number;
  /** O arquivo, em `ready`. */
  path?: string;
}

/** Chave → arquivo dos trechos que existem no disco. */
const files = new Map<string, string>();
/** Chaves já perguntadas ao processo principal (as que não existem também). */
const asked = new Set<string>();
/** Pedaços (chaves) em que a prévia tocando não acompanhou, nesta sessão. */
const slow = new Set<string>();
const failedAuto = new Set<string>();
let job: { key: string; progress: number; signal: { cancelled: boolean }; done: Promise<void> } | null = null;

let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

/** O tamanho do quadro que a prévia decodifica: o do proxy pronto (com o proxy ligado, ou com o original apagado) ou o do original. */
export const decodeSize: DecodeSize = (m: MediaItem) => {
  const st = proxies.status(m.path);
  if (st?.state === 'ready' && proxies.pathFor(m) !== m.path) {
    if (st.width && st.height) return { width: st.width, height: st.height };
    return proxySize(m.width, m.height);
  }
  return { width: m.width, height: m.height };
};

let slowVersion = 0;
let memo: { p: Project; pv: number; v: number; list: HeavyRange[] } | null = null;
let allMemo: { p: Project; pv: number; list: HeavyRange[] } | null = null;

/** Pedaços de até quatro segundos, inclusive os leves: a fila automática cobre o vídeo inteiro. */
function allOf(p: Project): HeavyRange[] {
  const pv = proxies.version();
  if (allMemo?.p === p && allMemo.pv === pv) return allMemo.list;
  const list = pieces(p, decodeSize).map((pc) => ({
    start: pc.start, end: pc.end, cost: pc.cost, reasons: pc.reasons, key: pc.key, pieces: [pc.key],
  }));
  allMemo = { p, pv, list };
  return list;
}

function heavyOf(p: Project): HeavyRange[] {
  const pv = proxies.version();
  if (memo && memo.p === p && memo.pv === pv && memo.v === slowVersion) return memo.list;
  const list = heavyRanges(p, decodeSize, slow);
  memo = { p, pv, v: slowVersion, list };
  return list;
}

/** Pergunta ao processo principal quais destas chaves já têm arquivo. */
function ask(keys: string[]): void {
  const api = window.diretor;
  const missing = keys.filter((k) => !asked.has(k));
  if (!missing.length || !api?.renderCacheHas) return;
  for (const k of missing) asked.add(k);
  void api
    .renderCacheHas(missing)
    .then((found) => {
      let changed = false;
      for (const [k, path] of Object.entries(found)) {
        if (files.get(k) !== path) {
          files.set(k, path);
          changed = true;
        }
      }
      if (changed) emit();
    })
    .catch(() => {
      for (const k of missing) asked.delete(k);
    });
}

export const renderCache = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,

  /** Os trechos pesados do projeto, cada um com a situação dele. */
  ranges(p: Project): CacheRange[] {
    const heavy = heavyOf(p);
    const heavyKeys = new Set(heavy.map((r) => r.key));
    const list = [...heavy, ...allOf(p).filter((r) => !heavyKeys.has(r.key) && (files.has(r.key) || job?.key === r.key))];
    ask(allOf(p).map((r) => r.key));
    return list.map((r) => {
      if (job?.key === r.key) return { ...r, state: 'rendering', progress: job.progress };
      const path = files.get(r.key);
      return path ? { ...r, state: 'ready', path } : { ...r, state: 'heavy' };
    });
  },

  /** Trecho renderizado que contém `t`: a prévia tocando mostra o arquivo dele. */
  readyAt(p: Project, t: number): CacheRange | undefined {
    return readyRangeAt(
      renderCache.ranges(p).filter((r) => r.state === 'ready'),
      t,
    );
  },

  /** Próximo trecho renderizado que começa em até `within` segundos (para deixar o arquivo pronto antes). */
  nextReady(p: Project, t: number, within: number): CacheRange | undefined {
    return renderCache.ranges(p).find((r) => r.state === 'ready' && r.start > t && r.start - t <= within);
  },

  /** A prévia tocando não acompanhou no instante `t`: o pedaço vira trecho pesado. */
  markSlow(p: Project, t: number): void {
    const pc = pieceAt(pieces(p, decodeSize), t);
    if (!pc || slow.has(pc.key)) return;
    slow.add(pc.key);
    slowVersion++;
    emit();
  },

  /** Esquece os tropeços medidos (o Automático trocou de nível, o proxy ficou pronto...). Só para os testes. */
  clearSlow(): void {
    slow.clear();
    slowVersion++;
    emit();
  },

  rendering: () => job?.key ?? null,

  /** Prepara a timeline aos poucos enquanto a edição está parada, começando perto da agulha. */
  autoNext(p: Project, time: number): void {
    // Deixa as cópias leves dos vídeos terminarem primeiro: o cache usa essas
    // cópias e não deve competir com elas por CPU e disco.
    if (job || exporterBusy() || proxies.summary(p).working > 0) return;
    const list = allOf(p);
    ask(list.map((r) => r.key));
    const readyHeavy = heavyOf(p).filter((r) => files.has(r.key));
    const missing = list.filter((r) => !files.has(r.key) && !failedAuto.has(r.key) && !readyHeavy.some((h) => h.start <= r.start && h.end >= r.end));
    if (!missing.length) return;
    missing.sort((a, b) => Math.abs(a.start - time) - Math.abs(b.start - time));
    const key = missing[0].key;
    void renderCache.render(p, key, true).then((ok) => { if (!ok) failedAuto.add(key); });
  },

  /** Renderiza um trecho pesado. Devolve true se ficou pronto. */
  async render(p: Project, key: string, quiet = false): Promise<boolean> {
    const r = [...heavyOf(p), ...allOf(p)].find((x) => x.key === key);
    if (!r) return false;
    if (job) {
      if (!quiet) showToast('Já há um trecho sendo renderizado.');
      return false;
    }
    if (exporterBusy()) {
      if (!quiet) showToast('Espere a exportação terminar para renderizar o trecho.');
      return false;
    }
    const signal = { cancelled: false };
    const size = renderSize(p.settings.width, p.settings.height);
    let resolveDone!: () => void;
    const done = new Promise<void>((res) => (resolveDone = res));
    job = { key, progress: 0, signal, done };
    emit();
    try {
      const res = await exportProject(p, {
        signal,
        output: { ...size, fps: p.settings.fps, videoBitrate: RENDER_BITRATE, audioBitrate: 160_000, quickSync: true, volume: 'original' },
        cache: { key, range: { start: r.start, end: r.end }, resolve: (m) => proxies.readyPath(m) },
        onProgress: (pr) => {
          if (!job || pr.phase !== 'frames') return;
          const v = pr.total ? pr.frame / pr.total : 0;
          if (Math.floor(v * 100) !== Math.floor(job.progress * 100)) {
            job.progress = v;
            emit();
          }
        },
      });
      if (res.ok && res.outPath) {
        files.set(key, res.outPath);
        asked.add(key);
        return true;
      }
      if (!quiet && !res.cancelled && !signal.cancelled) showToast(`Não consegui renderizar o trecho: ${res.error ?? 'erro desconhecido'}`, true);
      return false;
    } finally {
      job = null;
      resolveDone();
      emit();
    }
  },

  /** Para a renderização em andamento (o arquivo pela metade some). */
  async cancel(): Promise<void> {
    const j = job;
    if (!j) return;
    // Respeita o cancelamento do usuário: a fila não deve reiniciar o mesmo trecho.
    failedAuto.add(j.key);
    j.signal.cancelled = true;
    await cancelExport();
    await j.done;
  },
};

export function useRenderCache(): typeof renderCache {
  useSyncExternalStore(renderCache.subscribe, renderCache.version);
  return renderCache;
}

// A situação dos trechos depende dos proxies (o tamanho que a prévia decodifica).
proxies.subscribe(emit);

