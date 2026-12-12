import type { MediaItem, Project } from '../core/model';
import { inspectTransparency, type TransparencyInspection } from '../core/transparency';
import { mediaUrl } from './video';

const ANALYSIS_SIDE = 512;
const PREVIEW_SIDE = 320;

export interface MediaImageInspection {
  media: { id: string; name: string; width: number; height: number };
  transparency: TransparencyInspection;
  /** PNG base64. A imagem aparece sobre preto à esquerda e sobre branco à direita. */
  png: string;
}

/** Lê uma imagem já indicada pela biblioteca e libera a fonte após o consumo síncrono. */
export async function withInspectionImage<T>(
  media: MediaItem,
  signal: AbortSignal,
  consume: (image: HTMLImageElement) => T,
): Promise<T> {
  signal.throwIfAborted();
  if (!media.still) throw new Error('A mídia indicada não é uma imagem parada.');

  const image = new Image();
  image.crossOrigin = 'anonymous';
  let abort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    image.src = mediaUrl(media.path);
    try {
      await Promise.race([image.decode(), aborted]);
    } catch {
      signal.throwIfAborted();
      throw new Error('Não foi possível carregar a imagem da biblioteca.');
    }
    signal.throwIfAborted();
    return consume(image);
  } finally {
    signal.removeEventListener('abort', abort);
    image.removeAttribute('src');
  }
}

function canvasSize(width: number, height: number, maxSide: number): [number, number] {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

function makePreview(source: HTMLImageElement): string {
  const [width, height] = canvasSize(source.naturalWidth, source.naturalHeight, PREVIEW_SIDE);
  const paneWidth = Math.max(88, width);
  const labelHeight = 24;
  const divider = 4;
  const sheet = document.createElement('canvas');
  sheet.width = paneWidth * 2 + divider;
  sheet.height = height + labelHeight;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = '#20252b';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.font = '12px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [i, [label, background]] of [['Sobre preto', '#000000'], ['Sobre branco', '#ffffff']].entries()) {
    const x = i * (paneWidth + divider);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, x + paneWidth / 2, labelHeight / 2);
    ctx.fillStyle = background;
    ctx.fillRect(x, labelHeight, paneWidth, height);
    ctx.drawImage(source, x + (paneWidth - width) / 2, labelHeight, width, height);
  }
  return sheet.toDataURL('image/png').slice('data:image/png;base64,'.length);
}

export async function inspectImageMedia(project: Project, mediaId: string, signal: AbortSignal): Promise<MediaImageInspection> {
  const media = project.media.find((item) => item.id === mediaId);
  if (!media?.still) throw new Error('Escolha o ID de uma imagem da biblioteca Mídia.');
  return withInspectionImage(media, signal, (image) => {
    const [width, height] = canvasSize(image.naturalWidth, image.naturalHeight, ANALYSIS_SIDE);
    const sample = document.createElement('canvas');
    sample.width = width;
    sample.height = height;
    const ctx = sample.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0, width, height);
    const transparency = inspectTransparency(ctx.getImageData(0, 0, width, height).data, width, height);
    signal.throwIfAborted();
    return {
      media: { id: media.id, name: media.name, width: image.naturalWidth, height: image.naturalHeight },
      transparency,
      png: makePreview(image),
    };
  });
}
