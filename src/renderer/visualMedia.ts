import type { ImageClip, MediaItem, Project } from '../core/model';
import { type VideoFrame, videosToShow, visibleClipsAt } from '../core/render';
import { imagePool } from './images';
import { proxies } from './proxies';
import { mediaUrl, SEEK_EPSILON, seekExact } from './video';

/** Cada leitura (uma imagem ou um quadro de vídeo) tem este tempo; abrir um arquivo de horas pela primeira vez leva mais. */
const STEP_TIMEOUT_MS = 8_000;
const OPEN_TIMEOUT_MS = 20_000;
/** A folha inteira: passou disso, o que faltar vira cartão (e entra em mediaErrors), sem estourar o tempo da ferramenta. */
const BUDGET_MS = 30_000;
const MAX_VIDEO_FRAMES_PER_TIME = 24;

function compactFrame(source: CanvasImageSource, width: number, height: number, maxSide: number): VideoFrame {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { image: canvas, width, height };
}

const CANT_OPEN = 'Não consegui abrir o vídeo.';

async function captureVideo(video: HTMLVideoElement, time: number, maxSide: number, signal: AbortSignal): Promise<VideoFrame> {
  signal.throwIfAborted();
  await seekExact(video, time, signal);
  signal.throwIfAborted();
  if (video.error || !video.videoWidth || !video.videoHeight) throw new Error(CANT_OPEN);
  if (Number.isFinite(video.duration) && time > video.duration + 0.001) throw new Error('O vídeo não contém o instante solicitado.');
  const end = Math.max(0, (video.duration || time) - 0.001);
  const target = Math.min(time + SEEK_EPSILON, end);
  // seekExact também resolve no timeout. Nunca use o quadro anterior como se fosse o novo.
  if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || Math.abs(video.currentTime - target) > 1e-5) {
    throw new Error('Não consegui posicionar o vídeo no quadro solicitado.');
  }
  return compactFrame(video, video.videoWidth, video.videoHeight, maxSide);
}

/** A imagem da mídia, do mesmo depósito da prévia e da exportação (decodificada uma vez só). */
async function loadImage(project: Project, clip: ImageClip, signal: AbortSignal): Promise<VideoFrame> {
  const ready = imagePool.frame(clip, project);
  if (ready) return ready;
  const media = project.media.find(({ id }) => id === clip.mediaId)!;
  let stop = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    const error = await Promise.race([imagePool.whenReady(media), aborted]);
    if (error) throw new Error(`Não consegui abrir a imagem (${error}).`);
  } finally {
    signal.removeEventListener('abort', stop);
  }
  const frame = imagePool.frame(clip, project);
  if (!frame) throw new Error('Não consegui abrir a imagem.');
  return frame;
}

/**
 * Lê os pixels reais de TODAS as mídias que aparecem nos quadros pedidos (fotos e vídeos), para a IA ver a composição
 * inteira. Os vídeos abrem em elementos próprios, que não participam da reprodução: a prévia da pessoa não anda.
 * `expected` são as mídias que o pedido exige: se não aparecerem, entram em mediaErrors.
 */
export function createVisualMediaReader(project: Project, expected: readonly string[], maxSide: number, signal: AbortSignal) {
  const visual = new Map<string, MediaItem>();
  for (const media of project.media) if (media.width > 0 && media.height > 0) visual.set(media.id, media);
  const errors = new Map<string, string>();
  const used = new Set<string>();
  const images = new Map<string, VideoFrame>();
  const videos = new Map<string, HTMLVideoElement>();
  const budget = AbortSignal.timeout(BUDGET_MS);
  const expectedIds = new Set(expected);

  for (const id of expectedIds) {
    const media = project.media.find((item) => item.id === id);
    if (!media) errors.set(id, 'A mídia não existe no projeto.');
    else if (!visual.has(id)) errors.set(id, 'A mídia não contém imagem de vídeo ou foto.');
  }

  function videoOf(media: MediaItem): HTMLVideoElement {
    let video = videos.get(media.id);
    if (video) return video;
    video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.crossOrigin = 'anonymous';
    // Original apagado: o quadro sai da cópia leve que a prévia usa.
    video.src = mediaUrl(proxies.fallbackPath(media));
    videos.set(media.id, video);
    return video;
  }

  /** Cada leitura tem o seu tempo; o orçamento da folha vale para todas. */
  const stepSignal = (ms = STEP_TIMEOUT_MS) => AbortSignal.any([signal, budget, AbortSignal.timeout(ms)]);

  function dropVideo(id: string): void {
    const video = videos.get(id);
    videos.delete(id);
    video?.removeAttribute('src');
    video?.load();
  }

  /** O quadro do vídeo. Sem decodificador livre (outra leitura estava saindo), o vídeo abre de novo, uma vez. */
  async function readVideo(media: MediaItem, src: number): Promise<VideoFrame> {
    for (let again = true; ; again = false) {
      const video = videoOf(media);
      try {
        return await captureVideo(video, src, maxSide, stepSignal(video.readyState < HTMLMediaElement.HAVE_METADATA ? OPEN_TIMEOUT_MS : STEP_TIMEOUT_MS));
      } catch (error) {
        if (!again || signal.aborted || budget.aborted || !(error instanceof Error) || error.message !== CANT_OPEN) throw error;
        dropVideo(media.id);
        await new Promise((ok) => setTimeout(ok, 400));
      }
    }
  }

  function recordError(id: string, error: unknown) {
    signal.throwIfAborted();
    const message = budget.aborted
      ? 'A conferência passou do tempo antes de ler esta mídia: ela aparece como cartão.'
      : error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')
        ? 'A mídia demorou demais para carregar ou buscar um quadro.'
        : error instanceof Error ? error.message : 'Não consegui carregar um quadro da mídia.';
    errors.set(id, message);
  }

  return {
    async framesAt(time: number) {
      signal.throwIfAborted();
      const videoClips = new Map<string, VideoFrame>();
      const byTime = new Map<string, Map<number, VideoFrame>>();

      for (const clip of visibleClipsAt(project, time)) {
        if (clip.kind !== 'image' || images.has(clip.mediaId) || errors.has(clip.mediaId)) continue;
        if (!visual.get(clip.mediaId)?.still) continue;
        try {
          if (budget.aborted) throw budget.reason;
          images.set(clip.mediaId, await loadImage(project, clip, stepSignal()));
        } catch (error) {
          recordError(clip.mediaId, error);
        }
      }

      let decodedFrames = 0;
      for (const { clip, src } of videosToShow(project, time)) {
        const media = visual.get(clip.mediaId);
        if (!media || media.still || errors.has(media.id)) continue;
        const frames = byTime.get(media.id) ?? new Map<number, VideoFrame>();
        byTime.set(media.id, frames);
        let frame = frames.get(src);
        if (!frame) {
          if (decodedFrames >= MAX_VIDEO_FRAMES_PER_TIME) {
            errors.set(media.id, 'Alguns trechos simultâneos ficaram acima do limite de quadros da conferência.');
            continue;
          }
          try {
            if (budget.aborted) throw budget.reason;
            frame = await readVideo(media, src);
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
      for (const id of expectedIds) {
        if (!used.has(id) && !errors.has(id)) errors.set(id, 'A mídia não aparece nos quadros solicitados.');
      }
      return {
        mediaUsed: [...used],
        mediaErrors: [...errors].map(([id, message]) => ({ id, message })),
      };
    },
    close() {
      for (const id of [...videos.keys()]) dropVideo(id);
      images.clear();
    },
  };
}
