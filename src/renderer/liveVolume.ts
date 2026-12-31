// O volume de um pedaço enquanto ele é arrastado (a barrinha de Volume ou a linha amarela da tela Áudio), antes
// de virar operação: a onda da linha do tempo, a linha amarela e a barrinha acompanham ao vivo, e ao soltar o
// valor é gravado (um passo só no Ctrl+Z) e isto volta a vazio.
import { useSyncExternalStore } from 'react';
import type { AnimProp } from '../core/model';

export interface LiveVolume {
  clipId: string;
  /** O volume do pedaço como ficaria se soltasse agora. */
  volume: AnimProp;
  /** Quem está arrastando: a barrinha ou a linha amarela. */
  from: 'slider' | 'line';
}

let cur: LiveVolume | null = null;
/** Com vários sons escolhidos, os outros mudam junto com o que é arrastado. */
let others = new Map<string, LiveVolume>();
const of = (clipId: string | undefined): LiveVolume | undefined => (cur && cur.clipId === clipId ? cur : others.get(clipId ?? ''));
const subs = new Set<() => void>();

export const liveVolume = {
  get: (): LiveVolume | null => cur,
  /** O volume ao vivo deste pedaço, seja o arrastado ou um que muda junto. */
  of,
  set(v: LiveVolume | null, along: LiveVolume[] = []): void {
    if (v === cur) return;
    cur = v;
    others = new Map(along.map((x) => [x.clipId, x]));
    for (const fn of subs) fn();
  },
  /** Limpa só se quem está ali é este pedaço (e quem arrasta é `from`). */
  clear(clipId: string, from?: LiveVolume['from']): void {
    if (cur && cur.clipId === clipId && (!from || cur.from === from)) liveVolume.set(null);
  },
  subscribe(fn: () => void): () => void {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  },
};

/** O volume ao vivo do pedaço `clipId` (undefined quando ninguém está arrastando o volume dele). */
export function useLiveVolume(clipId: string | undefined): LiveVolume | undefined {
  return useSyncExternalStore(liveVolume.subscribe, () => of(clipId));
}

/** O volume ao vivo de qualquer pedaço (para as faixas da tela Áudio, que desenham vários). */
export function useAnyLiveVolume(): LiveVolume | null {
  return useSyncExternalStore(liveVolume.subscribe, liveVolume.get);
}
