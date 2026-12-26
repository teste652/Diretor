import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { fileKey } from '../core/fileRev';
import type { MediaItem, VideoClip } from '../core/model';
import { exporterBusy } from './exporter';
import { proxies } from './proxies';
import { playback } from './store';
import { mediaUrl, seekExact } from './video';
import './timeline-filmstrip.css';
import { speedCurve, speedOf, toSource } from '../core/speed';

const MIN_CLIP_WIDTH = 48;
const TILE_WIDTH = 64;
const MAX_VIEWPORT_TILES = 20;
const CACHE_SIZE = 192;
const IMAGE_WIDTH = 120;
const IMAGE_HEIGHT = 68;

type Sample = { key: string; time: number };
type Job = Sample & { path: string; original: string; users: number };

const cache = new Map<string, string | null>();
const queue = new Map<string, Job>();
const ignoredPaths = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
let scheduled = false;
let active: { job: Job; controller: AbortController } | null = null;
let decoder: { key: string; video: HTMLVideoElement } | null = null;

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function releaseDecoder(): void {
  if (!decoder) return;
  decoder.video.removeAttribute('src');
  decoder.video.load();
  decoder = null;
}

function decodePath(path: string): HTMLVideoElement {
  const key = fileKey(path);
  if (decoder?.key === key) return decoder.video;
  releaseDecoder();
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.crossOrigin = 'anonymous';
  video.src = mediaUrl(path);
  decoder = { key, video };
  return video;
}

async function captureFrame(path: string, time: number, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted || (ignoredPaths.get(fileKey(path)) ?? 0) > Date.now()) return null;
  try {
    const video = decodePath(path);
    await seekExact(video, time, signal);
    if (signal.aborted) return null;
    if (video.error || video.readyState < HTMLMediaElement.HAVE_METADATA) {
      ignoredPaths.set(fileKey(path), Date.now() + 30_000);
      if (ignoredPaths.size > 32) ignoredPaths.delete(ignoredPaths.keys().next().value!);
      releaseDecoder();
      return null;
    }
    if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) return null;

    const canvas = document.createElement('canvas');
    canvas.width = IMAGE_WIDTH;
    canvas.height = IMAGE_HEIGHT;
    const scale = Math.max(IMAGE_WIDTH / video.videoWidth, IMAGE_HEIGHT / video.videoHeight);
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    canvas.getContext('2d')!.drawImage(video, (IMAGE_WIDTH - width) / 2, (IMAGE_HEIGHT - height) / 2, width, height);
    return canvas.toDataURL('image/jpeg', 0.66);
  } catch {
    return null;
  }
}

async function load(job: Job, controller: AbortController): Promise<void> {
  const { signal } = controller;
  try {
    let image = await captureFrame(job.path, job.time, signal);
    if (!image && !signal.aborted && job.path !== job.original) {
      image = await captureFrame(job.original, job.time, signal);
    }
    if (signal.aborted) return;
    cache.set(job.key, image);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
    queue.delete(job.key);
    version++;
    for (const listener of listeners) listener();
  } finally {
    active = null;
    schedule();
  }
}

function shouldPause(): boolean {
  return playback.get().playing || document.visibilityState !== 'visible';
}

function schedule(): void {
  if (active || scheduled) return;
  if (!queue.size || shouldPause()) {
    releaseDecoder();
    return;
  }
  scheduled = true;
  if (exporterBusy()) {
    releaseDecoder();
    setTimeout(() => {
      scheduled = false;
      schedule();
    }, 500);
    return;
  }
  // Um quadro de cada vez, somente quando o navegador tem espaço entre as outras tarefas.
  requestIdleCallback(() => {
    scheduled = false;
    if (shouldPause() || exporterBusy()) return schedule();
    const job = queue.values().next().value;
    if (!job) return releaseDecoder();
    const controller = new AbortController();
    active = { job, controller };
    void load(job, controller);
  });
}

function refresh(): void {
  if (shouldPause()) {
    active?.controller.abort();
    releaseDecoder();
  } else {
    schedule();
  }
}

let playing = playback.get().playing;
playback.subscribe(() => {
  const next = playback.get().playing;
  if (next === playing) return;
  playing = next;
  refresh();
});
document.addEventListener('visibilitychange', refresh);

function requestSamples(samples: Sample[], path: string, original: string): () => void {
  const requested: Job[] = [];
  for (const sample of samples) {
    const hit = cache.get(sample.key);
    if (hit !== undefined) {
      cache.delete(sample.key);
      cache.set(sample.key, hit);
      continue;
    }
    const job = queue.get(sample.key) ?? { ...sample, path, original, users: 0 };
    if (job.users === 0) queue.set(job.key, job);
    job.users++;
    requested.push(job);
  }
  schedule();
  return () => {
    for (const job of requested) {
      if (--job.users || queue.get(job.key) !== job) continue;
      queue.delete(job.key);
      if (active?.job === job) {
        active.controller.abort();
        releaseDecoder();
      }
    }
  };
}

export const TimelineFilmstrip = memo(function TimelineFilmstrip({ clip, media, left, width, pps, viewportLeft, viewportWidth }: {
  clip: VideoClip;
  media: MediaItem;
  left: number;
  width: number;
  pps: number;
  viewportLeft: number;
  viewportWidth: number;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const path = useSyncExternalStore(proxies.subscribe, () => proxies.readyPath(media));
  useSyncExternalStore(subscribe, () => version);
  /** O arquivo com a marca do conteúdo: trocado no disco, as miniaturas são tiradas de novo. */
  const file = fileKey(path);
  const tileWidth = Math.max(TILE_WIDTH, Math.ceil(viewportWidth / MAX_VIEWPORT_TILES));
  const first = Math.max(0, Math.floor((viewportLeft - left) / tileWidth));
  const last = Math.min(Math.ceil(width / tileWidth), Math.ceil((viewportLeft + viewportWidth - left) / tileWidth));
  const showStrip = width >= MIN_CLIP_WIDTH;
  const { in: sourceIn, duration, freeze } = clip;
  // Com velocidade, cada segundo da tela mostra `speed` segundos do arquivo.
  const sp = speedOf(clip);
  // Com curva de velocidade, cada miniatura mostra o quadro que a imagem mostra ali.
  const curve = speedCurve(clip)?.keyframes;
  const samples = useMemo(() => {
    if (!visible || !showStrip || viewportWidth <= 0 || first >= last) return [];
    const tiles: (Sample & { x: number; width: number })[] = [];
    for (let index = first; index < last; index++) {
      const x = index * tileWidth;
      const size = Math.min(tileWidth, width - x);
      const t = curve ? toSource(clip, clip.start + (x + size / 2) / pps) : sourceIn + ((x + size / 2) / pps) * sp;
      // A grade de 1/8 s mantém a miniatura reaproveitável após alterações pequenas no zoom.
      const time = freeze ? sourceIn : Math.max(sourceIn, Math.min(sourceIn + duration * sp - 0.001, Math.round(t * 8) / 8));
      tiles.push({ key: `${file}\0${time.toFixed(3)}`, time, x, width: size });
    }
    return tiles;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, last, file, pps, freeze, sourceIn, duration, sp, curve, showStrip, tileWidth, viewportWidth, width, visible]);

  useEffect(() => {
    const el = strip.current;
    if (!el) {
      setVisible(false);
      return;
    }
    // Também exclui as faixas abaixo da rolagem vertical e o editor oculto em outra tela.
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting && entry.intersectionRatio > 0), { threshold: [0, 0.001] });
    observer.observe(el);
    return () => observer.disconnect();
  }, [showStrip]);

  useEffect(() => {
    if (samples.length) return requestSamples(samples, path, media.path);
  }, [media.path, path, samples]);

  if (!showStrip) return null;
  return (
    <div ref={strip} className="timeline-filmstrip" aria-hidden="true" data-testid="timeline-filmstrip">
      {samples.map(({ key, x, width }) => {
        const src = cache.get(key);
        return src ? <img key={x} src={src} alt="" draggable={false} style={{ left: x, width }} /> : null;
      })}
    </div>
  );
});
