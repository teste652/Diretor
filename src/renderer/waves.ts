// Formas de onda na interface: a situação de cada vídeo (na fila, lendo, pronta)
// e os picos já carregados, para a faixa Áudio da tela Editar e a tela Áudio.
import { useSyncExternalStore } from 'react';
import { onFileChanged } from '../core/fileRev';
import type { Project } from '../core/model';
import type { WaveStatus } from '../main/audioCache';
import { session } from './store';

const byPath = new Map<string, WaveStatus>();
const peaks = new Map<string, Int8Array>();
const loading = new Set<string>();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

function load(path: string): void {
  const api = window.diretor;
  if (!api?.audioPeaks || peaks.has(path) || loading.has(path)) return;
  loading.add(path);
  void api
    .audioPeaks(path)
    .then((b) => {
      if (b) {
        peaks.set(path, new Int8Array(b.buffer, b.byteOffset, b.byteLength));
        emit();
      }
    })
    .finally(() => loading.delete(path));
}

function apply(st: WaveStatus): void {
  byPath.set(st.path, st);
  if (st.state === 'ready') load(st.path);
}

export const waves = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  status: (path: string): WaveStatus | undefined => byPath.get(path),
  peaks: (path: string): Int8Array | undefined => peaks.get(path),
  /** Quantos vídeos do projeto ainda estão com a forma de onda sendo preparada. */
  pending(p: Project): number {
    return p.media.filter((m) => m.hasAudio && ['queued', 'working'].includes(byPath.get(m.path)?.state ?? '')).length;
  },
};

export function useWaves(): typeof waves {
  useSyncExternalStore(waves.subscribe, waves.version);
  return waves;
}

const requested = new Set<string>();

function ensureFor(p: Project): void {
  const api = window.diretor;
  if (!api?.audioEnsure) return;
  const missing = [...new Set(p.media.filter((m) => m.hasAudio).map((m) => m.path))].filter((path) => !requested.has(path));
  if (!missing.length) return;
  for (const path of missing) requested.add(path);
  api
    .audioEnsure(missing)
    .then((list) => {
      for (const st of list) apply(st);
      emit();
    })
    .catch(() => {
      for (const path of missing) requested.delete(path);
    });
}

let started = false;

/** Começa a acompanhar as formas de onda dos vídeos do projeto e de cada vídeo que entrar. */
export function initWaves(): void {
  if (started) return;
  started = true;
  window.diretor?.onAudioEvent?.((st) => {
    apply(st);
    emit();
  });
  ensureFor(session.project);
  session.subscribe(() => ensureFor(session.project));
  // O arquivo foi trocado por outro com o mesmo nome: a forma de onda era do antigo.
  onFileChanged((path) => {
    byPath.delete(path);
    peaks.delete(path);
    if (!requested.delete(path)) return;
    ensureFor(session.project);
    emit();
  });
}
