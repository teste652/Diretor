// As faixas pretas gravadas nos vídeos do projeto, pedidas ao processo principal na primeira vez que alguém pergunta.
import { useSyncExternalStore } from 'react';
import { type Bars, joinBars, setBarsSource } from '../core/bars';
import { imageAlphaChanged } from '../core/coverage';
import { fileKey } from '../core/fileRev';
import type { MediaItem } from '../core/model';

/** Um quadro a cada tantos segundos do arquivo, e no máximo tantos por trecho. */
const GRID = 4;
const PER_CLIP = 5;

const known = new Map<string, Bars | null>();
const joined = new Map<string, Bars>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let queue: Promise<void> = Promise.resolve();

/** Os instantes conferidos num trecho: os mesmos para dois pedaços vizinhos do mesmo arquivo. */
function timesIn(from: number, to: number): number[] {
  const all: number[] = [];
  for (let t = Math.ceil(from / GRID) * GRID; t < to - 0.05; t += GRID) all.push(t);
  if (all.length < 2) return [0.2, 0.5, 0.8].map((u) => Math.round((from + (to - from) * u) * 10) / 10);
  if (all.length <= PER_CLIP) return all;
  return Array.from({ length: PER_CLIP }, (_, i) => all[Math.round((i * (all.length - 1)) / (PER_CLIP - 1))]);
}

function barsFor(m: MediaItem, from: number, to: number): Bars | undefined {
  if (m.still || !(m.width > 0) || !(to > from)) return undefined;
  // Com a marca do conteúdo: um arquivo trocado no disco é conferido de novo.
  const file = fileKey(m.path);
  const id = `${file}|${from.toFixed(1)}|${to.toFixed(1)}`;
  const hit = joined.get(id);
  if (hit) return hit;
  const times = timesIn(from, to);
  const at = (t: number) => `${file}|${t}`;
  const missing = times.filter((t) => !known.has(at(t)));
  if (!missing.length) {
    const b = joinBars(times.map((t) => known.get(at(t)) ?? null));
    joined.set(id, b);
    return b;
  }
  const fresh = missing.filter((t) => !asked.has(at(t)));
  if (fresh.length) {
    for (const t of fresh) asked.add(at(t));
    queue = queue.then(async () => {
      const r = (await window.diretor?.readBars(m.path, m.width, m.height, fresh).catch(() => null)) ?? [];
      fresh.forEach((t, i) => known.set(at(t), r[i] ?? null));
      version++;
      imageAlphaChanged();
      for (const fn of listeners) fn();
    });
  }
  return undefined;
}
setBarsSource(barsFor);

/** Redesenha quando as faixas de um vídeo ficam conhecidas. */
export function useBars(): number {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => version,
  );
}
