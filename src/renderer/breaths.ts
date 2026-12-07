// Cortar respirações e pausas na interface: a análise de cada vídeo (feita no
// processo principal e guardada), a revisão (cortar ou manter cada uma, a que está
// em foco) e o corte de todas as marcadas de uma vez, num passo só do desfazer.

import { useSyncExternalStore } from 'react';
import type { AudioMark } from '../core/audio/breaths';
import { type BreathItem, breathItems, cutRanges, defaultCut, savedSeconds } from '../core/audio/breathCuts';
import { audibleClips } from '../core/audio/plan';
import type { Project } from '../core/model';
import { MAX_RANGES, type TimeRange } from '../core/ripple';
import type { Op } from '../core/operations';

type State = 'working' | { marks: AudioMark[] } | { error: string };

const byPath = new Map<string, State>();
const decisions = new Map<string, 'cut' | 'keep'>();
let open = false;
let focus: string | null = null;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

function pathsOf(p: Project): string[] {
  const media = new Map(p.media.map((m) => [m.id, m.path]));
  return [...new Set(audibleClips(p).map((c) => media.get(c.mediaId)!))];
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
  analyze(p: Project): Promise<void> {
    const api = window.diretor;
    const jobs: Promise<void>[] = [];
    for (const path of pathsOf(p)) {
      const cur = byPath.get(path);
      if (cur === 'working' || (cur && 'marks' in cur)) continue;
      byPath.set(path, 'working');
      jobs.push(
        (api?.audioAnalyze ? api.audioAnalyze(path) : Promise.resolve({ error: 'só no aplicativo' }))
          .then((r) => void byPath.set(path, r))
          .catch((e) => void byPath.set(path, { error: e instanceof Error ? e.message : String(e) }))
          .finally(emit),
      );
    }
    emit();
    return Promise.all(jobs).then(() => undefined);
  },
  /** Vídeos ainda sendo analisados. */
  pending: (p: Project) => pathsOf(p).filter((x) => byPath.get(x) === 'working').length,
  errors: (p: Project) => pathsOf(p).flatMap((x) => {
    const s = byPath.get(x);
    return s && typeof s === 'object' && 'error' in s ? [s.error] : [];
  }),
  items(p: Project): BreathItem[] {
    const marks = new Map<string, AudioMark[]>();
    for (const [path, s] of byPath) if (typeof s === 'object' && 'marks' in s) marks.set(path, s.marks);
    return breathItems(p, marks);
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
  focus: () => focus,
  setFocus(id: string | null): void {
    focus = id;
    emit();
  },
  /** As operações que cortam as marcadas (removeRanges de até 500 trechos, dos do fim para os do começo). */
  ops(items: BreathItem[]): { ops: Op[]; ranges: TimeRange[]; saved: number } {
    const ranges = cutRanges(items.filter((it) => breaths.isCut(it)));
    const ops: Op[] = [];
    for (let end = ranges.length; end > 0; end -= MAX_RANGES) ops.push({ op: 'removeRanges', ranges: ranges.slice(Math.max(0, end - MAX_RANGES), end) });
    return { ops, ranges, saved: savedSeconds(ranges) };
  },
};

export function useBreaths(): typeof breaths {
  useSyncExternalStore(breaths.subscribe, breaths.version);
  return breaths;
}
