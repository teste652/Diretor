import { cssFont, DEFAULT_FONT, fontDef } from '../core/fonts';
import type { ImageClip, Project, VideoClip } from '../core/model';
import { applyOps, OpValidationError, USER_ONLY_OPS, type Op } from '../core/operations';
import { type RenderOptions, renderFrame, type VideoFrame } from '../core/render';
import type { VisualPreviewInput, SheetRegion, VisualReferenceFrame, VisualSheet } from '../shared/visualReference';
import { colorize } from './colorPass';
import { fontsReady } from './fonts';
import { scene3d, sure3d } from './scene3dPass';
import { cutouts } from './cutouts';
import { erases } from './erases';
import { transition } from './transitionPass';
import { effect } from './effectPass';
import { createVisualMediaReader } from './visualMedia';

const FRAME_SIDE = 384;
const GUTTER = 8;
const LABEL_HEIGHT = 24;

/** Monta uma folha com os quadros e seus tempos, sem desenhar na prévia ou gravar arquivos. */
async function makeSheet(
  project: Project,
  times: number[],
  draw: (frame: HTMLCanvasElement, time: number, index: number) => void | Promise<void>,
  labels?: string[],
  cell: { width: number; height: number; side: number } = { ...project.settings, side: FRAME_SIDE },
): Promise<VisualSheet> {
  const { width, height } = cell;
  const scale = cell.side / Math.max(width, height);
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
  for (const [index, time] of times.entries()) {
    await draw(frame, time, index);
    const x = GUTTER + (vertical ? 0 : index * cellWidth);
    const y = GUTTER + (vertical ? index * cellHeight : 0);
    ctx.fillText(labels?.[index] ?? `${Number(time.toFixed(3))} s`, x + 4, y + 15);
    ctx.drawImage(frame, x, y + LABEL_HEIGHT);
  }
  return { times, png: sheet.toDataURL('image/png').slice('data:image/png;base64,'.length) };
}

/** Desenha a direção de arte indicada pelo modelo. Nenhuma camada é adicionada ao projeto. */
export async function makeVisualReference(project: Project, frames: VisualReferenceFrame[], signal: AbortSignal): Promise<VisualSheet> {
  await fontsReady();
  signal.throwIfAborted();
  return makeSheet(project, frames.map(({ time }) => time), (canvas, _time, index) => {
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

/** Quanto um quadro de conferência espera pelo recorte automático da pessoa. */
const CUTOUT_WAIT_MS = 8_000;

/** Cartão no lugar de uma mídia que não abriu a tempo: mantém o enquadramento e a máscara, e a falha vem em mediaErrors. */
function mediaPlaceholders(project: Project) {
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
    ctx.fillStyle = '#5a3a3a';
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = '#f0d9d9';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(source.still ? 'Imagem não abriu' : 'Vídeo não abriu', 80, 50);
    const image = { image: canvas, width: source.width, height: source.height };
    byMedia.set(clip.mediaId, image);
    return image;
  };
}

/**
 * Os quadros de `times` com os pixels reais de todas as mídias que aparecem neles (a mesma composição da exportação),
 * cada um com o lado maior `side`. `expected`: mídias que o pedido exige ver; se faltarem nos quadros, vêm em mediaErrors.
 */
export async function renderProjectFrames(
  project: Project,
  times: number[],
  signal: AbortSignal,
  expected: readonly string[] = [],
  side = FRAME_SIDE,
  extra: Pick<RenderOptions, 'keyView'> = {},
): Promise<{ frames: HTMLCanvasElement[]; mediaPlaceholders?: true; mediaUsed?: string[]; mediaErrors?: { id: string; message: string }[] }> {
  await fontsReady();
  signal.throwIfAborted();
  const placeholder = mediaPlaceholders(project);
  const reader = createVisualMediaReader(project, expected, side, signal);
  const scale = side / Math.max(project.settings.width, project.settings.height);
  let hasPlaceholder = false;
  try {
    // O recorte da pessoa pode levar mais que o tempo da ferramenta: ele continua em segundo plano, e o aviso vai junto.
    const cut = await Promise.race([cutouts.ready(project, signal), new Promise<null>((r) => setTimeout(() => r(null), CUTOUT_WAIT_MS))]);
    const cutError = cut === null ? 'O recorte da pessoa ainda está sendo feito: nesta imagem a camada aparece NA FRENTE dela. Confira de novo em um minuto.' : cut.join(' ');
    const erased = await Promise.race([erases.ready(project, signal), new Promise<null>((r) => setTimeout(() => r(null), CUTOUT_WAIT_MS))]);
    const eraseError = erased === null ? 'O que foi apagado do vídeo ainda está sendo refeito: nesta imagem o risco ainda aparece. Confira de novo em um minuto.' : erased.join(' ');
    const frames: HTMLCanvasElement[] = [];
    for (const time of times) {
      const samples = await reader.framesAt(time);
      if (!cutError) await cutouts.open(project, time);
      if (!eraseError) await erases.open(project, time);
      signal.throwIfAborted();
      const getFrame = (clip: VideoClip | ImageClip) => {
        const frame = clip.kind === 'video' ? samples.videoClips.get(clip.id) : samples.images.get(clip.mediaId);
        if (frame) {
          reader.markUsed(clip.mediaId);
          return frame;
        }
        hasPlaceholder = true;
        return placeholder(clip);
      };
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(project.settings.width * scale));
      canvas.height = Math.max(1, Math.round(project.settings.height * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: !!extra.keyView })!;
      await sure3d(() => renderFrame(ctx, project, time, { getVideoFrame: getFrame, getImage: getFrame, colorize, scene3d, transition, effect, scale, ...extra }), () => signal.aborted);
      signal.throwIfAborted();
      frames.push(canvas);
    }
    const summary = reader.summary();
    return {
      frames,
      ...(hasPlaceholder ? { mediaPlaceholders: true as const } : {}),
      ...summary,
      ...(cutError || eraseError
        ? {
            mediaErrors: [
              ...summary.mediaErrors,
              ...(cutError ? [{ id: 'recorte-da-pessoa', message: cutError }] : []),
              ...(eraseError ? [{ id: 'apagar-do-video', message: eraseError }] : []),
            ],
          }
        : {}),
    };
  } finally {
    reader.close();
  }
}

/** Folha com quadros já desenhados (o rótulo de cada um: `labels` ou o tempo). */
export function sheetOf(project: Project, times: number[], frames: HTMLCanvasElement[], labels?: string[]): Promise<VisualSheet> {
  return makeSheet(project, times, (canvas, _time, index) => {
    canvas.getContext('2d')!.drawImage(frames[index], 0, 0, canvas.width, canvas.height);
  }, labels);
}

/**
 * Composição interna com os pixels reais de todas as mídias que aparecem nos quadros (a mesma da exportação).
 * `expected`: mídias que o pedido exige ver; se faltarem nos quadros, vêm em mediaErrors.
 */
export async function renderProjectSheet(
  project: Project,
  times: number[],
  signal: AbortSignal,
  expected: readonly string[] = [],
  region?: SheetRegion,
): Promise<VisualSheet> {
  if (!region) {
    const { frames, ...rest } = await renderProjectFrames(project, times, signal, expected, FRAME_SIDE);
    return { ...(await sheetOf(project, times, frames)), ...rest };
  }
  const { width: W, height: H } = project.settings;
  const x = Math.max(0, Math.min(W - 16, Math.round(region[0])));
  const y = Math.max(0, Math.min(H - 16, Math.round(region[1])));
  const w = Math.max(16, Math.min(W - x, Math.round(region[2])));
  const h = Math.max(16, Math.min(H - y, Math.round(region[3])));
  // Um quadro só sai maior; a folha inteira tem de caber no que a IA consegue ver.
  const zoom = Math.min(4, (times.length === 1 ? 1400 : 760) / Math.max(w, h));
  const k = Math.min(1, zoom);
  const { frames, ...rest } = await renderProjectFrames(project, times, signal, expected, Math.round(Math.max(W, H) * k));
  const sheet = await makeSheet(
    project,
    times,
    (canvas, _time, index) => {
      const f = frames[index];
      const [sx, sy] = [f.width / W, f.height / H];
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(f, x * sx, y * sy, w * sx, h * sy, 0, 0, canvas.width, canvas.height);
    },
    undefined,
    { width: w, height: h, side: Math.max(w, h) * zoom },
  );
  return { ...sheet, region: [x, y, w, h], zoom: Math.round(zoom * 100) / 100, ...rest };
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
  return renderProjectSheet(candidate, input.times, signal, input.mediaIds, input.region);
}
