// Cache de render na interface: os trechos pesados do projeto (laranja na régua),
// os já renderizados (verde), o trecho sendo renderizado e onde a prévia tocando
// tropeçou. Renderizar usa a mesma exportação (mesmo compositor, mesmo som), só
// do trecho, em tamanho de prévia e a partir dos proxies; o arquivo vai para a
// pasta dos proxies (teto de espaço junto com eles). O vídeo exportado nunca usa o cache.
//
// Um pedaço com Rastro ao andar é feito duas vezes: primeiro a versão rápida (sem o rastro, que desenha a cena até 32
// vezes por quadro, e com metade dos quadros), para o vídeo inteiro tocar no tempo certo logo; depois a completa.
//
// O preparo é automático: com a pessoa parada, um pedaço pesado de cada vez, do mais perto da agulha para a frente. Os
// quadros são desenhados nesta janela, então ele espera (sem perder o que fez) quando alguém dá play ou mexe.
import { useSyncExternalStore } from 'react';
import type { MediaItem, Project } from '../core/model';
import { proxySize } from '../core/proxy';
import {
  type BarState,
  calmFor,
  type DecodeSize,
  type HeavyRange,
  heavyRanges,
  nextPart,
  pieceAt,
  pieces,
  type PiecePart,
  quickFps,
  quickKey,
  rangeBars,
  RENDER_BITRATE,
  readyRangeAt,
  renderSize,
} from '../core/renderCache';
import { activity, IDLE_MS } from './activity';
import { exporterBusy, exportProject, stopCacheJob } from './exporter';
import { cutouts } from './cutouts';
import { erases } from './erases';
import { proxies } from './proxies';
import { playback, session } from './store';
import { showToast } from './ui';

export type RangeState = BarState;

export interface CacheRange extends HeavyRange {
  state: RangeState;
  /** Andamento do que falta neste trecho (0 a 1), em `rendering`. */
  progress?: number;
  /** O arquivo, em `ready`. */
  path?: string;
}

/** Como anda o preparo do projeto (para a frase embaixo da prévia). */
export interface Preparing {
  /** Pedaços pesados do projeto, os já prontos e os que esperam (a cópia leve do vídeo ainda está sendo feita). */
  total: number;
  done: number;
  waitingProxy: number;
  /** Os que falharam três vezes ou que a pessoa cancelou. */
  given: number;
  /** Um pedaço está sendo feito agora (parado enquanto a pessoa mexe: `held`). */
  running: boolean;
  held: boolean;
  progress: number;
  /** Pedaços que já tocam na versão rápida e ainda vão ganhar a completa, com o Rastro ao andar. */
  polishing: number;
}

/** Chave → arquivo dos trechos que existem no disco. */
const files = new Map<string, string>();
/** Chaves já perguntadas ao processo principal (as que não existem também). */
const asked = new Set<string>();
/** Pedaços (marcas) em que a prévia tocando não acompanhou, nesta sessão. */
const slow = new Set<string>();
/** Pedaços que falharam: quantas vezes e quando tentar de novo. */
const failed = new Map<string, { times: number; at: number }>();
const MAX_TRIES = 3;
const RETRY_MS = 30_000;
/** Pedaços que a pessoa cancelou clicando no andamento: só voltam se ela pedir. */
const skipped = new Set<string>();
/** Pedaços que a pessoa pediu primeiro (clicando no trecho). */
let first: string[] = [];
let job: { key: string; part: PiecePart; quick: boolean; progress: number; held: boolean; signal: { cancelled: boolean }; done: Promise<void> } | null = null;

const AUTO_KEY = 'diretor.prepararSozinho';
let auto = readAuto();
function readAuto(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== 'off';
  } catch {
    return true;
  }
}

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

/** O tamanho que a prévia vai decodificar quando as cópias leves que estão na fila ficarem prontas. */
const futureSize: DecodeSize = (m) => {
  const st = proxies.status(m.path);
  return proxies.enabled() && (st?.state === 'queued' || st?.state === 'working') ? proxySize(m.width, m.height) : decodeSize(m);
};

let slowVersion = 0;
let memo: { p: Project; pv: number; v: number; list: HeavyRange[] } | null = null;
let futureMemo: { p: Project; pv: number; v: number; keys: Set<string> } | null = null;
let rangesMemo: { p: Project; v: number; list: CacheRange[] } | null = null;

/** Os pedaços que continuam pesados com as cópias leves prontas: só esses valem o preparo antes delas. */
function heavyLater(p: Project): Set<string> {
  const pv = proxies.stateVersion();
  if (futureMemo?.p === p && futureMemo.pv === pv && futureMemo.v === slowVersion) return futureMemo.keys;
  const keys = new Set(heavyRanges(p, futureSize, slow).flatMap((r) => r.pieces));
  futureMemo = { p, pv, v: slowVersion, keys };
  return keys;
}

function heavyOf(p: Project): HeavyRange[] {
  const pv = proxies.stateVersion();
  if (memo && memo.p === p && memo.pv === pv && memo.v === slowVersion) return memo.list;
  const list = heavyRanges(p, decodeSize, slow);
  memo = { p, pv, v: slowVersion, list };
  return list;
}

/** O arquivo com que a prévia toca este pedaço: o completo ou, enquanto ele não sai, a versão rápida. */
const fileOf = (x: PiecePart): string | undefined => files.get(x.key) ?? (x.trail ? files.get(quickKey(x.key)) : undefined);
/** Os arquivos que um pedaço pode ter. */
const namesOf = (x: PiecePart): string[] => (x.trail ? [x.key, quickKey(x.key)] : [x.key]);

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

  /**
   * Os trechos pesados do projeto, cada pedaço pronto por si (é um arquivo) e o que falta de cada trecho numa barra só.
   */
  ranges(p: Project): CacheRange[] {
    if (rangesMemo?.p === p && rangesMemo.v === version) return rangesMemo.list;
    const heavy = heavyOf(p);
    ask(heavy.flatMap((r) => r.parts.flatMap(namesOf)));
    const list = heavy.flatMap((r) => {
      const ready = new Set(r.parts.filter(fileOf).map((x) => x.key));
      return rangeBars(r.parts, (k) => ready.has(k), job?.key ?? null).map((b): CacheRange => {
        const base = { start: b.start, end: b.end, cost: r.cost, reasons: r.reasons, key: b.parts[0].key, pieces: b.parts.map((x) => x.key), parts: b.parts, state: b.state };
        if (b.state === 'ready') return { ...base, path: fileOf(b.parts[0]) };
        return b.state === 'rendering' ? { ...base, progress: (job?.progress ?? 0) / b.parts.length } : base;
      });
    });
    rangesMemo = { p, v: version, list };
    return list;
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

  /** Por que o instante `t` pesa (null: não pesa, ou já está pronto). */
  heavyAt(p: Project, t: number): string[] | null {
    const r = renderCache.ranges(p).find((x) => x.state !== 'ready' && t >= x.start && t < x.end);
    return r ? r.reasons : null;
  },

  /** A prévia tocando não acompanhou no instante `t`: o pedaço vira trecho pesado. */
  markSlow(p: Project, t: number): void {
    // Já é um trecho pesado: não há o que marcar (refazer a lista no meio do play travava justamente quem já ia devagar).
    if (heavyOf(p).some((r) => t >= r.start && t < r.end)) return;
    const pc = pieceAt(pieces(p, decodeSize), t);
    if (!pc || slow.has(pc.mark)) return;
    slow.add(pc.mark);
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

  /** O app prepara os trechos pesados sozinho? */
  auto: () => auto,
  setAuto(v: boolean): void {
    if (v === auto) return;
    auto = v;
    try {
      localStorage.setItem(AUTO_KEY, v ? 'on' : 'off');
    } catch {
      /* sem armazenamento: vale só nesta sessão */
    }
    if (!v) void renderCache.cancel();
    emit();
  },

  /** Como anda o preparo do projeto. */
  preparing(p: Project): Preparing {
    const parts = heavyOf(p).flatMap((r) => r.parts);
    const later = heavyLater(p);
    const missing = parts.filter((x) => !fileOf(x));
    const polish = job && !job.quick && !missing.some((x) => x.key === job!.key);
    return {
      total: parts.length,
      done: parts.length - missing.length,
      waitingProxy: missing.filter((x) => !later.has(x.key)).length,
      given: missing.filter((x) => skipped.has(x.key) || (failed.get(x.key)?.times ?? 0) >= MAX_TRIES).length,
      running: !!job && !polish,
      held: !!job?.held,
      progress: job?.progress ?? 0,
      polishing: auto ? parts.filter((x) => fileOf(x) && !files.has(x.key) && !skipped.has(x.key) && (failed.get(x.key)?.times ?? 0) < MAX_TRIES).length : 0,
    };
  },

  /**
   * Prepara os trechos pesados sozinho, um pedaço de cada vez, começando pela agulha. Chamado de tempos em tempos: só
   * começa com a pessoa parada. Um pedaço que só pesa enquanto a cópia leve do vídeo não fica pronta espera por ela.
   */
  autoNext(p: Project, time: number): void {
    // O recorte da pessoa usa o processador inteiro (e o trecho precisa dele pronto).
    if (job || exporterBusy() || cutouts.busy() || erases.busy() || !activity.idle()) return;
    const now = Date.now();
    const parts = heavyOf(p).flatMap((r) => r.parts);
    ask(parts.flatMap(namesOf));
    const missing = parts.filter((x) => !files.has(x.key));
    const unready = missing.filter((x) => !fileOf(x));
    first = first.filter((k) => unready.some((x) => x.key === k));
    const wanted = unready.find((x) => x.key === first[0]);
    if (!wanted && !auto) return;
    const later = heavyLater(p);
    const can = (x: PiecePart) => {
      const f = failed.get(x.key);
      return later.has(x.key) && !skipped.has(x.key) && !(f && (f.times >= MAX_TRIES || now < f.at));
    };
    // Primeiro o que ainda não toca pronto; depois, a versão completa de cada um.
    const next = wanted ?? nextPart(unready.filter(can), time) ?? nextPart(missing.filter((x) => fileOf(x) && can(x)), time);
    if (next) void renderPart(p, next, !!next.trail && !fileOf(next));
  },

  /** A pessoa pediu este trecho (a chave de uma barra): os pedaços dele passam na frente. */
  request(p: Project, key: string): void {
    const r = renderCache.ranges(p).find((x) => x.key === key);
    if (!r || r.state === 'ready') return;
    for (const k of r.pieces) {
      skipped.delete(k);
      failed.delete(k);
    }
    first = [...r.pieces, ...first.filter((k) => !r.pieces.includes(k))];
    emit();
    if (exporterBusy() === 'export') showToast('O trecho vai ser preparado quando a exportação terminar.');
  },

  /** A pessoa cancelou o trecho que está sendo feito: ele não recomeça sozinho. */
  async skip(p: Project): Promise<void> {
    const key = job?.key;
    if (!key) return;
    const r = renderCache.ranges(p).find((x) => x.pieces.includes(key));
    for (const k of r?.pieces ?? [key]) skipped.add(k);
    first = first.filter((k) => !skipped.has(k));
    await renderCache.cancel();
  },

  /** O projeto mudou: o pedaço que está sendo feito só continua se ainda é o mesmo. */
  dropStale(p: Project): void {
    if (job && !heavyOf(p).some((r) => r.pieces.includes(job!.key))) void renderCache.cancel();
  },

  /** Para a renderização em andamento (o arquivo pela metade some). Ela recomeça sozinha depois. */
  async cancel(): Promise<void> {
    const j = job;
    if (!j) return;
    j.signal.cancelled = true;
    await stopCacheJob();
    // Parou (o aviso do fim chega já em seguida) ou ficou preso e foi deixado para trás: nada espera por ele sem limite.
    await Promise.race([j.done, new Promise((r) => setTimeout(r, 200))]);
    if (job === j) {
      job = null;
      emit();
    }
  },
};

/** Enquanto a pessoa mexe ou a prévia toca, o preparo espera (olha de novo daqui a pouco). */
function hold(lastFrameMs = 0): Promise<void> | null {
  const held = !activity.idleFor(calmFor(lastFrameMs, IDLE_MS));
  if (job && job.held !== held) {
    job.held = held;
    emit();
  }
  return held ? new Promise((r) => setTimeout(r, 150)) : null;
}

/** Renderiza um pedaço. Devolve true se ficou pronto. */
async function renderPart(p: Project, part: PiecePart, quick: boolean): Promise<boolean> {
  const { key } = part;
  const file = quick ? quickKey(key) : key;
  const signal = { cancelled: false };
  const size = renderSize(p.settings.width, p.settings.height);
  let resolveDone!: () => void;
  const done = new Promise<void>((res) => (resolveDone = res));
  const mine = { key, part, quick, progress: 0, held: false, signal, done };
  job = mine;
  emit();
  try {
    const res = await exportProject(p, {
      signal,
      output: { ...size, fps: quick ? quickFps(p.settings.fps) : p.settings.fps, videoBitrate: RENDER_BITRATE, audioBitrate: 160_000, quickSync: true, volume: 'original', ...(quick ? { draft: true } : {}) },
      cache: { key: file, range: { start: part.start, end: part.end }, resolve: (m) => proxies.readyPath(m), hold },
      onProgress: (pr) => {
        if (job !== mine || pr.phase !== 'frames') return;
        const v = pr.total ? pr.frame / pr.total : 0;
        if (Math.floor(v * 100) !== Math.floor(mine.progress * 100)) {
          mine.progress = v;
          emit();
        }
      },
    });
    if (res.ok && res.outPath) {
      files.set(file, res.outPath);
      asked.add(file);
      failed.delete(key);
      return true;
    }
    if (!res.cancelled && !signal.cancelled) {
      const times = (failed.get(key)?.times ?? 0) + 1;
      failed.set(key, { times, at: Date.now() + RETRY_MS });
      const asking = first.includes(key);
      first = first.filter((k) => k !== key);
      if (asking || times === MAX_TRIES) showToast(`Não consegui preparar o trecho: ${res.error ?? 'erro desconhecido'}`, true);
    }
    return false;
  } finally {
    if (job === mine) job = null;
    resolveDone();
    emit();
  }
}

/** Liga o preparo automático. Devolve como desligar. */
export function initRenderCache(): () => void {
  let seen = session.view;
  const off = session.subscribe(() => {
    if (session.view === seen) return;
    seen = session.view;
    renderCache.dropStale(seen);
  });
  const timer = window.setInterval(() => renderCache.autoNext(session.view, playback.get().time), 500);
  return () => {
    off();
    window.clearInterval(timer);
  };
}

export function useRenderCache(): typeof renderCache {
  useSyncExternalStore(renderCache.subscribe, renderCache.version);
  return renderCache;
}

// A situação dos trechos depende dos proxies (o tamanho que a prévia decodifica).
proxies.subscribe(emit);

