import type { MediaItem, Project } from '../core/model';
import type { ReferenceVideoInput, ReferenceVideoSheet } from '../shared/visualReference';
import { proxies } from './proxies';
import { mediaUrl, SEEK_EPSILON } from './video';

const MAX_FRAME_SIDE = 384;
const PADDING = 8;
const LABEL_HEIGHT = 22;
const VIDEO_WAIT_MS = 7_000;
const MAX_MATCHES = 8;

type VideoInfo = ReferenceVideoSheet['media'];
type ReferenceError = { error: string; message: string; matches?: VideoInfo[] };

function videoInfo(media: MediaItem): VideoInfo {
  return { id: media.id, name: media.name, duration: media.duration };
}

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').trim().toLowerCase();
}

function withoutExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function ambiguous(matches: MediaItem[]): ReferenceError {
  return {
    error: 'ambiguous_video',
    message: 'Encontrei mais de um vídeo. Use o nome completo ou o ID de um vídeo da lista.',
    matches: [...new Map(matches.map((media) => [media.id, videoInfo(media)])).values()].slice(0, MAX_MATCHES),
  };
}

export function findReferenceVideo(project: Project, selectedClipIds: string[], query?: string): MediaItem | ReferenceError {
  const videos = project.media.filter((media) => !media.still && media.width > 0 && media.height > 0);
  const mediaOfClip = (clipId: string) => {
    const clip = project.clips.find((entry) => entry.id === clipId);
    return clip?.kind === 'video' ? videos.find((media) => media.id === clip.mediaId) : undefined;
  };

  if (!query) {
    const byId = new Map<string, MediaItem>();
    for (const clipId of selectedClipIds) {
      const media = mediaOfClip(clipId);
      if (media) byId.set(media.id, media);
    }
    const selected = [...byId.values()];
    if (selected.length > 1) return ambiguous(selected);
    return selected[0] ?? { error: 'no_video_selected', message: 'Informe o nome de um vídeo da biblioteca ou selecione um vídeo na linha do tempo.' };
  }

  const exactId = videos.find((media) => media.id === query) ?? mediaOfClip(query);
  if (exactId) return exactId;

  const name = normalize(query);
  const missing = { error: 'video_not_found', message: 'Não encontrei esse vídeo na biblioteca do projeto.' };
  if (!name) return missing;
  const candidates = videos.map((media) => {
    const original = media.path.split(/[\\/]/).pop() ?? media.name;
    return { media, names: [normalize(media.name), normalize(original)] };
  });
  const matches = candidates.filter(({ names }) => names.includes(name));
  const exact = matches.length ? matches : candidates.filter(({ names }) => names.some((item) => withoutExtension(item) === name));
  const found = exact.length ? exact : candidates.filter(({ names }) => names.some((item) => item.includes(name)));
  if (found.length > 1) return ambiguous(found.map(({ media }) => media));
  return found[0]?.media ?? missing;
}

function waitForVideo(video: HTMLVideoElement, event: 'loadedmetadata' | 'loadeddata' | 'seeked', signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener('error', fail);
      signal.removeEventListener('abort', abort);
    };
    const finish = (error?: unknown) => {
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    const ready = () => finish();
    const fail = () => finish(new Error('O arquivo não pôde ser aberto como vídeo.'));
    const abort = () => finish(signal.reason ?? new DOMException('Operação cancelada.', 'AbortError'));
    const timer = setTimeout(() => finish(new Error('O vídeo demorou demais para carregar ou buscar um quadro.')), VIDEO_WAIT_MS);

    if (video.error) return fail();
    video.addEventListener(event, ready, { once: true });
    video.addEventListener('error', fail, { once: true });
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Lê apenas quadros de um arquivo já importado. O vídeo fica separado da reprodução e do projeto. */
export async function inspectReferenceVideo(
  project: Project,
  selectedClipIds: string[],
  input: ReferenceVideoInput,
  signal: AbortSignal,
): Promise<ReferenceVideoSheet | ReferenceError> {
  signal.throwIfAborted();
  const media = findReferenceVideo(project, selectedClipIds, input.video?.trim());
  if ('error' in media) return media;

  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.crossOrigin = 'anonymous';
  video.src = mediaUrl(proxies.fallbackPath(media));
  try {
    if (video.readyState < HTMLMediaElement.HAVE_METADATA) await waitForVideo(video, 'loadedmetadata', signal);
    if (!video.videoWidth || !video.videoHeight) throw new Error('O arquivo não tem quadros de vídeo.');

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : media.duration;
    const last = Math.max(0, duration - 0.001);
    const requested = input.times ?? [0.12, 0.5, 0.88].map((fraction) => fraction * duration);
    const times = [...new Set(requested.map((time) => Math.min(time, last)))].sort((a, b) => a - b);
    const scale = Math.min(1, MAX_FRAME_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const columns = times.length > 2 ? 2 : width < height ? times.length : 1;
    const rows = Math.ceil(times.length / columns);
    const cellWidth = width + PADDING;
    const cellHeight = height + LABEL_HEIGHT + PADDING;
    const sheet = document.createElement('canvas');
    sheet.width = columns * cellWidth + PADDING;
    sheet.height = rows * cellHeight + PADDING;
    const context = sheet.getContext('2d')!;
    context.fillStyle = '#22262c';
    context.fillRect(0, 0, sheet.width, sheet.height);
    context.fillStyle = '#e8edf3';
    context.font = '13px sans-serif';

    for (const [index, time] of times.entries()) {
      signal.throwIfAborted();
      const target = Math.min(last, time + SEEK_EPSILON);
      if (Math.abs(video.currentTime - target) > 1e-5) video.currentTime = target;
      if (video.seeking) await waitForVideo(video, 'seeked', signal);
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) await waitForVideo(video, 'loadeddata', signal);
      if (video.error) throw new Error('Não consegui decodificar um dos quadros.');
      const x = PADDING + (index % columns) * cellWidth;
      const y = PADDING + Math.floor(index / columns) * cellHeight;
      context.fillText(`${Number(time.toFixed(3))} s`, x + 4, y + 15);
      context.drawImage(video, x, y + LABEL_HEIGHT, width, height);
    }

    signal.throwIfAborted();
    const png = sheet.toDataURL('image/png').slice('data:image/png;base64,'.length);
    return { media: { ...videoInfo(media), duration }, times, png };
  } catch (error) {
    signal.throwIfAborted();
    const reason = error instanceof Error ? error.message : 'Não consegui extrair os quadros.';
    return { error: 'video_unavailable', message: `${media.name}. ${reason}` };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}
