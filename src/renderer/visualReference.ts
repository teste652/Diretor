import { cssFont, DEFAULT_FONT, fontDef } from '../core/fonts';
import type { ImageClip, Project, VideoClip } from '../core/model';
import { applyOps, OpValidationError, USER_ONLY_OPS, type Op } from '../core/operations';
import { renderFrame, type VideoFrame } from '../core/render';
import type { VisualPreviewInput, VisualReferenceFrame, VisualSheet } from '../shared/visualReference';
import { colorize } from './colorPass';
import { fontsReady } from './fonts';
import { scene3d } from './scene3dPass';
import { transition } from './transitionPass';

const FRAME_SIDE = 384;
const GUTTER = 8;
const LABEL_HEIGHT = 24;

/** Monta uma folha com os quadros e seus tempos, sem desenhar na prévia ou gravar arquivos. */
function makeSheet(project: Project, times: number[], draw: (frame: HTMLCanvasElement, index: number) => void): VisualSheet {
  const { width, height } = project.settings;
  const scale = FRAME_SIDE / Math.max(width, height);
  const frame = document.createElement('canvas');
  frame.width = Math.max(1, Math.round(width * scale));
  frame.height = Math.max(1, Math.round(height * scale));
  // Deitado fica mais legível em linhas; em pé, lado a lado.
  const vertical = width >= height;
  const cellWidth = frame.width + GUTTER;
  const cellHeight = frame.height + LABEL_HEIGHT + GUTTER;
  const sheet = document.createElement('canvas');
  sheet.width = (vertical ? 1 : times.length) * cellWidth + GUTTER;
  sheet.height = (vertical ? times.length : 1) * cellHeight + GUTTER;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = '#22262c';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.fillStyle = '#e8edf3';
  ctx.font = '13px sans-serif';
  times.forEach((time, index) => {
    draw(frame, index);
    const x = GUTTER + (vertical ? 0 : index * cellWidth);
    const y = GUTTER + (vertical ? index * cellHeight : 0);
    ctx.fillText(`${Number(time.toFixed(3))} s`, x + 4, y + 15);
    ctx.drawImage(frame, x, y + LABEL_HEIGHT);
  });
  return { times, png: sheet.toDataURL('image/png').slice('data:image/png;base64,'.length) };
}

/** Desenha a direção de arte indicada pelo modelo. Nenhuma camada é adicionada ao projeto. */
export async function makeVisualReference(project: Project, frames: VisualReferenceFrame[], signal: AbortSignal): Promise<VisualSheet> {
  await fontsReady();
  signal.throwIfAborted();
  return makeSheet(project, frames.map(({ time }) => time), (canvas, index) => {
    const { width, height } = canvas;
    const { background, layers } = frames[index];
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = background ?? '#000000';
    ctx.fillRect(0, 0, width, height);
    for (const layer of layers) {
      ctx.save();
      ctx.globalAlpha = layer.opacity ?? 1;
      ctx.translate(width * layer.x / 100, height * layer.y / 100);
      ctx.rotate((layer.rotation ?? 0) * Math.PI / 180);
      ctx.fillStyle = layer.color;
      if (layer.kind === 'text') {
        const size = height * layer.size / 100;
        ctx.font = cssFont({ fontFamily: fontDef(layer.font)?.family ?? DEFAULT_FONT, fontWeight: layer.weight ?? 700, fontSize: size });
        ctx.textAlign = layer.align ?? 'center';
        ctx.textBaseline = 'middle';
        const lines = layer.text.split('\n');
        lines.forEach((line, i) => ctx.fillText(line, 0, (i - (lines.length - 1) / 2) * size * 1.2));
      } else {
        const w = width * layer.width / 100;
        const h = height * layer.height / 100;
        ctx.beginPath();
        if (layer.kind === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, 2 * Math.PI);
        else ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) * (layer.radius ?? 0) / 100);
        ctx.fill();
      }
      ctx.restore();
    }
  });
}

/** Mantém o enquadramento e a máscara, sem abrir ou enviar pixels do arquivo original. */
function mediaPlaceholders(project: Project) {
  const palette = ['#353e4a', '#483e49', '#344742', '#474234'];
  const byMedia = new Map<string, VideoFrame>();
  return (clip: VideoClip | ImageClip): VideoFrame | null => {
    const existing = byMedia.get(clip.mediaId);
    if (existing) return existing;
    const source = project.media.find(({ id }) => id === clip.mediaId);
    if (!source || source.width <= 0 || source.height <= 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = palette[byMedia.size % palette.length];
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = '#d0d9e4';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(source.still ? 'Imagem' : 'Vídeo', 80, 50);
    const image = { image: canvas, width: source.width, height: source.height };
    byMedia.set(clip.mediaId, image);
    return image;
  };
}

/** Quadros de um projeto já montado (com placeholders no lugar das mídias), para a autoavaliação. */
export async function renderProjectSheet(project: Project, times: number[], signal: AbortSignal): Promise<VisualSheet> {
  await fontsReady();
  signal.throwIfAborted();
  const getFrame = mediaPlaceholders(project);
  const sheet = makeSheet(project, times, (canvas, index) => {
    renderFrame(canvas.getContext('2d')!, project, times[index], {
      getVideoFrame: getFrame,
      getImage: getFrame,
      colorize,
      scene3d,
      transition,
      scale: FRAME_SIDE / Math.max(project.settings.width, project.settings.height),
    });
  });
  return { ...sheet, mediaPlaceholders: project.clips.some((clip) => clip.kind === 'video' || clip.kind === 'image') };
}

/** Simula as operações na cópia e usa a mesma composição que a exportação. */
export async function previewVisualEdit(project: Project, input: VisualPreviewInput, signal: AbortSignal) {
  const ops = input.ops as Op[];
  const editorOnly = ops.find(({ op }) => USER_ONLY_OPS.includes(op));
  if (editorOnly) return { error: 'not_allowed', message: `A operação ${editorOnly.op} só pode ser feita no editor.` };
  let candidate: Project;
  try {
    candidate = applyOps(project, ops).project;
  } catch (error) {
    if (error instanceof OpValidationError) return { error: 'invalid_ops', message: error.message, details: error.errors };
    throw error;
  }
  await fontsReady();
  signal.throwIfAborted();
  const getFrame = mediaPlaceholders(candidate);
  const sheet = makeSheet(candidate, input.times, (canvas, index) => {
    renderFrame(canvas.getContext('2d')!, candidate, input.times[index], {
      getVideoFrame: getFrame,
      getImage: getFrame,
      colorize,
      scene3d,
      transition,
      scale: FRAME_SIDE / Math.max(candidate.settings.width, candidate.settings.height),
    });
  });
  return { ...sheet, mediaPlaceholders: candidate.clips.some((clip) => clip.kind === 'video' || clip.kind === 'image') };
}
