import type { MediaItem, Project } from '../core/model';
import { type VideoFrame, videosToShow, visibleClipsAt } from '../core/render';
import { withInspectionImage } from './imageInspection';
import { mediaUrl, SEEK_EPSILON, seekExact } from './video';

const DECODE_TIMEOUT_MS = 12_000;
const MAX_VIDEO_FRAMES_PER_TIME = 16;

function compactFrame(source: CanvasImageSource, width: number, height: number, maxSide: number): VideoFrame {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { image: canvas, width, height };
}

async function captureVideo(video: HTMLVideoElement, time: number, maxSide: number, signal: AbortSignal): Promise<VideoFrame> {
  signal.throwIfAborted();
  await seekExact(video, time, signal);
  signal.throwIfAborted();
  if (video.error || !video.videoWidth || !video.videoHeight) throw new Error('Não consegui abrir o vídeo.');
  if (Number.isFinite(video.duration) && time > video.duration + 0.001) throw new Error('O vídeo não contém o instante solicitado.');
  const end = Math.max(0, (video.duration || time) - 0.001);
  const target = Math.min(time + SEEK_EPSILON, end);
  // seekExact também resolve no timeout. Nunca use o quadro anterior como se fosse o novo.
  if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || Math.abs(video.currentTime - target) > 1e-5) {
    throw new Error('Não consegui posicionar o vídeo no quadro solicitado.');
  }
  return compactFrame(video, video.videoWidth, video.videoHeight, maxSide);
}

/** Abre somente mídias selecionadas por ID, em elementos que não participam da reprodução. */
export function createVisualMediaReader(project: Project, mediaIds: readonly string[], maxSide: number, signal: AbortSignal) {
  const selected = new Map<string, MediaItem>();
  const errors = new Map<string, string>();
  const used = new Set<string>();
  const images = new Map<string, VideoFrame>();
  const videos = new Map<string, HTMLVideoElement>();
  const decodeSignal = AbortSignal.any([signal, AbortSignal.timeout(DECODE_TIMEOUT_MS)]);

  for (const id of new Set(mediaIds)) {
    const media = project.media.find((item) => item.id === id);
    if (!media) errors.set(id, 'A mídia não existe no projeto.');
    else if (media.width <= 0 || media.height <= 0) errors.set(id, 'A mídia não contém imagem de vídeo ou foto.');
    else selected.set(id, media);
  }

  function videoOf(media: MediaItem): HTMLVideoElement {
    let video = videos.get(media.id);
    if (video) return video;
    video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.crossOrigin = 'anonymous';
    video.src = mediaUrl(media.path);
    videos.set(media.id, video);
    return video;
  }

  function recordError(id: string, error: unknown) {
    signal.throwIfAborted();
    const message = decodeSignal.aborted
      ? 'A mídia demorou demais para carregar ou buscar um quadro.'
      : error instanceof Error ? error.message : 'Não consegui carregar um quadro da mídia.';
    errors.set(id, message);
  }

  return {
    async framesAt(time: number) {
      signal.throwIfAborted();
      const videoClips = new Map<string, VideoFrame>();
      const byTime = new Map<string, Map<number, VideoFrame>>();
      const imageIds = new Set<string>();

      for (const clip of visibleClipsAt(project, time)) {
        if (clip.kind === 'image' && selected.get(clip.mediaId)?.still) imageIds.add(clip.mediaId);
      }
      for (const id of imageIds) {
        if (images.has(id) || errors.has(id)) continue;
        try {
          const frame = await withInspectionImage(selected.get(id)!, decodeSignal, (image) =>
            compactFrame(image, image.naturalWidth, image.naturalHeight, maxSide),
          );
          images.set(id, frame);
        } catch (error) {
          recordError(id, error);
        }
      }

      let decodedFrames = 0;
      for (const { clip, src } of videosToShow(project, time)) {
        const media = selected.get(clip.mediaId);
        if (!media || media.still) continue;
        const frames = byTime.get(media.id) ?? new Map<number, VideoFrame>();
        byTime.set(media.id, frames);
        let frame = frames.get(src);
        if (!frame) {
          if (decodedFrames >= MAX_VIDEO_FRAMES_PER_TIME) {
            errors.set(media.id, 'Alguns trechos simultâneos ficaram acima do limite de quadros da conferência.');
            continue;
          }
          try {
            decodeSignal.throwIfAborted();
            frame = await captureVideo(videoOf(media), src, maxSide, decodeSignal);
            frames.set(src, frame);
            decodedFrames++;
          } catch (error) {
            recordError(media.id, error);
            continue;
          }
        }
        videoClips.set(clip.id, frame);
      }
      return { videoClips, images };
    },
    markUsed(id: string) { used.add(id); },
    summary() {
      for (const id of selected.keys()) {
        if (!used.has(id) && !errors.has(id)) errors.set(id, 'A mídia não aparece nos quadros solicitados.');
      }
      return {
        mediaUsed: [...used],
        mediaErrors: [...errors].map(([id, message]) => ({ id, message })),
      };
    },
    close() {
      for (const video of videos.values()) {
        video.removeAttribute('src');
        video.load();
      }
      videos.clear();
      images.clear();
    },
  };
}
