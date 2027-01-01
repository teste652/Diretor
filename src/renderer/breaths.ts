// Cortar respirações e pausas na interface: a análise de cada vídeo (feita no
// processo principal e guardada), a revisão (cortar ou manter cada uma, a que está
// em foco) e o corte de todas as marcadas de uma vez, num passo só do desfazer.

import { useSyncExternalStore } from 'react';
import type { AudioAnalysis } from '../core/audio/breaths';
import { type BreathItem, LEAVE_MIN, breathItems, cutRanges, defaultCut, removeOps, savedSeconds, zigzagPlan } from '../core/audio/breathCuts';
import { type SpeechMap, duckPaths, speechOnTimeline, voiceClips } from '../core/audio/plan';
import { fileKey, onFileChanged } from '../core/fileRev';
import type { Project } from '../core/model';
import type { TimeRange } from '../core/ripple';
import { SAMPLE_RATE } from '../core/time';
import type { Op } from '../core/operations';

type State = 'working' | AudioAnalysis | { error: string };

const byPath = new Map<string, State>();
const decisions = new Map<string, 'cut' | 'keep'>();
let open = false;
let focus: string | null = null;
/** Emendas em zigue-zague (a fala seguinte encavalada no fim da anterior): a escolha fica guardada no computador. */
const ZIGZAG_KEY = 'diretor.breathZigzag';
let zigzag = (() => {
  try {
    return localStorage.getItem(ZIGZAG_KEY) === '1';
  } catch {
    return false;
  }
})();
/** Quanto silêncio fica entre as falas em cada corte, e o menor corte que vale a pena (s): guardados no computador. */
const LEAVE_KEY = 'diretor.breathLeave';
const MIN_KEY = 'diretor.breathMin';
export const LEAVE_CHOICES: [number, string][] = [
  [LEAVE_MIN, 'Quase nada'],
  [0.15, 'Curta'],
  [0.25, 'Natural'],
  [0.4, 'Longa'],
];
export const MIN_CHOICES = [0.07, 0.15, 0.3, 0.5];
const DEFAULT_MIN = 0.15;
const saved = (key: string, choices: number[], fallback: number): number => {
  try {
    const v = Number(localStorage.getItem(key));
    return choices.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
};
let leave = saved(LEAVE_KEY, LEAVE_CHOICES.map((c) => c[0]), LEAVE_MIN);
let minCut = saved(MIN_KEY, MIN_CHOICES, DEFAULT_MIN);
const keep = (key: string, v: number) => {
  try {
    localStorage.setItem(key, String(v));
  } catch {
    /* sem onde guardar: vale só agora */
  }
};
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

// O arquivo foi trocado por outro com o mesmo nome: as respirações e a fala eram do som antigo.
onFileChanged((path) => {
  if (byPath.delete(path)) emit();
});

function pathsOf(p: Project): string[] {
  const media = new Map(p.media.map((m) => [m.id, m.path]));
  return [...new Set(voiceClips(p).map((c) => media.get(c.mediaId)!))];
}

export const breaths = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  isOpen: () => open,
  /** Abre a revisão e analisa os vídeos que faltam. */
  open(p: Project): void {
    open = true;
    this.analyze(p);
    emit();
  },
  close(): void {
    open = false;
    emit();
  },
  analyze(p: Project, paths = pathsOf(p)): Promise<void> {
    const api = window.diretor;
    const jobs: Promise<void>[] = [];
    for (const path of paths) {
      const cur = byPath.get(path);
      if (cur === 'working' || (cur && 'marks' in cur)) continue;
      byPath.set(path, 'working');
      const key = fileKey(path);
      jobs.push(
        (api?.audioAnalyze ? api.audioAnalyze(path) : Promise.resolve({ error: 'só no aplicativo' }))
          .then((r): State => ('marks' in r && !Array.isArray(r.speech) ? { ...r, speech: [] } : r))
          .catch((e): State => ({ error: e instanceof Error ? e.message : String(e) }))
          // Trocado no meio da análise: ela era do som antigo.
          .then((r) => void (fileKey(path) === key && byPath.set(path, r)))
          .finally(emit),
      );
    }
    if (jobs.length) emit();
    return Promise.all(jobs).then(() => undefined);
  },
  /**
   * Fala de cada vídeo, para a música abaixar (prévia). Pede a análise que falta;
   * enquanto ela não chega, a música toca sem abaixar.
   */
  speech(p: Project): SpeechMap {
    const paths = duckPaths(p);
    const out: SpeechMap = new Map();
    if (!paths.length) return out;
    const missing = paths.filter((x) => !byPath.has(x));
    if (missing.length) queueMicrotask(() => void this.analyze(p, missing.filter((x) => !byPath.has(x))));
    for (const x of paths) {
      const s = byPath.get(x);
      if (s && typeof s === 'object' && 'speech' in s) out.set(x, s.speech);
    }
    return out;
  },
  /** Os trechos com fala na linha do tempo (s), já com a análise que faltava. */
  async spoken(p: Project): Promise<[number, number][]> {
    await this.analyze(p);
    const out: SpeechMap = new Map();
    for (const x of pathsOf(p)) {
      const s = byPath.get(x);
      if (s && typeof s === 'object' && 'speech' in s) out.set(x, s.speech);
    }
    return speechOnTimeline(p, out).map(([a, b]) => [a / SAMPLE_RATE, b / SAMPLE_RATE]);
  },
  /** Vídeos ainda sendo analisados. */
  pending: (p: Project) => pathsOf(p).filter((x) => byPath.get(x) === 'working').length,
  errors: (p: Project) => pathsOf(p).flatMap((x) => {
    const s = byPath.get(x);
    return s && typeof s === 'object' && 'error' in s ? [s.error] : [];
  }),
  items(p: Project): BreathItem[] {
    const marks = new Map<string, AudioAnalysis['marks']>();
    for (const [path, s] of byPath) if (typeof s === 'object' && 'marks' in s) marks.set(path, s.marks);
    return breathItems(p, marks, { leave, min: minCut });
  },
  isCut: (it: BreathItem) => (decisions.get(it.id) ?? (defaultCut(it) ? 'cut' : 'keep')) === 'cut',
  set(it: BreathItem, d: 'cut' | 'keep'): void {
    decisions.set(it.id, d);
    emit();
  },
  setAll(items: BreathItem[], d: 'cut' | 'keep' | null): void {
    for (const it of items) {
      if (d) decisions.set(it.id, d);
      else decisions.delete(it.id);
    }
    emit();
  },
  /** O silêncio que fica entre as falas em cada corte (s). */
  leave: () => leave,
  setLeave(v: number): void {
    leave = v;
    keep(LEAVE_KEY, v);
    emit();
  },
  /** Corte menor que isto não é feito (s). */
  minCut: () => minCut,
  setMinCut(v: number): void {
    minCut = v;
    keep(MIN_KEY, v);
    emit();
  },
  zigzag: () => zigzag,
  setZigzag(on: boolean): void {
    zigzag = on;
    try {
      localStorage.setItem(ZIGZAG_KEY, on ? '1' : '0');
    } catch {
      /* sem onde guardar: vale só agora */
    }
    emit();
  },
  focus: () => focus,
  setFocus(id: string | null): void {
    focus = id;
    emit();
  },
  /**
   * As operações que cortam as marcadas (removeRanges de até 500 trechos, dos do fim para os do começo). A música
   * acompanha encurtando no fim (shortenMusic): continua acabando junto com a fala, sem pular. No zigue-zague, depois
   * do corte, cada emenda fica encavalada (overlapSeams): o fim da frase continua por baixo da fala seguinte.
   */
  ops(items: BreathItem[], p?: Project, check = false): { ops: Op[]; ranges: TimeRange[]; saved: number; zigzag: number } {
    const cut = items.filter((it) => breaths.isCut(it));
    const plan = zigzag && p && cut.length ? zigzagPlan(p, cut, check) : { ranges: cutRanges(cut), seams: [] };
    const { ranges, seams } = plan;
    const ops = removeOps(ranges);
    if (seams.length) ops.push({ op: 'overlapSeams', seams });
    return { ops, ranges, saved: savedSeconds(ranges), zigzag: seams.length };
  },
};

export function useBreaths(): typeof breaths {
  useSyncExternalStore(breaths.subscribe, breaths.version);
  return breaths;
}
