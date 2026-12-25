// Miniaturas dos clipes de vídeo (faixa de clipes da tela Cor): um quadro do meio
// de cada clipe, tirado uma vez (do proxy, se houver) e guardado. Um vídeo por vez,
// em segundo plano: a tela não espera por elas.
import { useSyncExternalStore } from 'react';
import { fileKey } from '../core/fileRev';
import { mediaUrl } from './video';

const WIDTH = 160;
const cache = new Map<string, HTMLCanvasElement | 'erro'>();
const queue: { key: string; path: string; time: number }[] = [];
let busy = false;
let version = 0;
const listeners = new Set<() => void>();

const notify = () => {
  version++;
  for (const fn of listeners) fn();
};

/** O quadro do arquivo `path` no instante `time` (null enquanto não fica pronto). */
export function thumbFor(path: string, time: number): HTMLCanvasElement | null {
  const key = `${fileKey(path)}@${time.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit) return hit === 'erro' ? null : hit;
  if (!queue.some((q) => q.key === key)) {
    queue.push({ key, path, time });
    void pump();
  }
  return null;
}

async function grab(path: string, time: number): Promise<HTMLCanvasElement | null> {
  const el = document.createElement('video');
  el.muted = true;
  el.preload = 'auto';
  // Como os vídeos da prévia: sem isso o quadro "suja" o canvas e a placa de vídeo recusa a imagem.
  el.crossOrigin = 'anonymous';
  el.src = mediaUrl(path);
  try {
    await new Promise<void>((ok, fail) => {
      const t = setTimeout(() => fail(new Error('tempo')), 8000);
      el.addEventListener('loadedmetadata', () => (clearTimeout(t), ok()), { once: true });
      el.addEventListener('error', () => (clearTimeout(t), fail(new Error('erro'))), { once: true });
    });
    await new Promise<void>((ok, fail) => {
      const t = setTimeout(() => fail(new Error('tempo')), 8000);
      el.addEventListener('seeked', () => (clearTimeout(t), ok()), { once: true });
      el.currentTime = Math.min(Math.max(0, time), Math.max(0, el.duration - 0.05));
    });
    const w = WIDTH;
    const h = Math.max(1, Math.round((WIDTH * el.videoHeight) / Math.max(1, el.videoWidth)));
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    cv.getContext('2d')!.drawImage(el, 0, 0, w, h);
    return cv;
  } catch {
    return null;
  } finally {
    el.removeAttribute('src');
    el.load();
  }
}

async function pump(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const job = queue.shift()!;
      if (cache.has(job.key)) continue;
      cache.set(job.key, (await grab(job.path, job.time)) ?? 'erro');
      if (cache.size > 400) cache.delete(cache.keys().next().value!);
      notify();
    }
  } finally {
    busy = false;
  }
}

export function useThumbs(): number {
  return useSyncExternalStore(
    (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    () => version,
  );
}
