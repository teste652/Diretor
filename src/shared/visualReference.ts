import { z } from 'zod';

const time = z.number().finite().min(0);
const color = z.string().regex(/^#[\da-f]{6}([\da-f]{2})?$/i);
const position = z.number().finite().min(-200).max(300);
const dimension = z.number().finite().min(0.1).max(300);
const layer = z.object({
  x: position,
  y: position,
  color,
  opacity: z.number().min(0).max(1).optional(),
  rotation: z.number().min(-360).max(360).optional(),
});

const shape = layer.extend({
  kind: z.enum(['rect', 'ellipse']),
  width: dimension,
  height: dimension,
  radius: z.number().min(0).max(50).optional(),
});
const title = layer.extend({
  kind: z.literal('text'),
  text: z.string().min(1).max(500),
  size: dimension,
  weight: z.number().int().min(100).max(900).optional(),
  font: z.string().max(50).optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
});

export const visualReferenceInput = z.object({
  frames: z.array(z.object({
    time,
    background: color.optional(),
    layers: z.array(z.union([shape, title])).max(24),
  })).min(1).max(3),
});

export const visualPreviewInput = z.object({
  baseRevision: z.number().int().min(0),
  times: z.array(time).min(1).max(3),
  ops: z.array(z.record(z.unknown())).min(1),
  appendTo: z.string().min(1).optional(),
});

export const referenceVideoInput = z.object({
  video: z.string().trim().min(1).max(512).optional(),
  times: z.array(time).min(1).max(4).optional(),
});

export type VisualReferenceFrame = z.infer<typeof visualReferenceInput>['frames'][number];
export type VisualPreviewInput = z.infer<typeof visualPreviewInput>;
export type ReferenceVideoInput = z.infer<typeof referenceVideoInput>;

export interface VisualSheet {
  times: number[];
  /** Base64 de um PNG produzido em memória, sem arquivo nem anexo no chat do editor. */
  png: string;
  mediaPlaceholders?: boolean;
}

export interface ReferenceVideoSheet extends VisualSheet {
  media: { id: string; name: string; duration: number };
}

const visualOperations = new Set([
  'addTemplate', 'animate', 'followTrack', 'retimeGroup', 'setCanvas', 'setClipColor',
  'setColor', 'setMask', 'setTransition', 'styleCaptions',
]);
const visualClipChanges = new Set([
  'anchor', 'counter', 'emoji', 'emphasis', 'mask', 'parentId', 'preset', 'shape', 'solid', 'style', 'text', 'threeD',
]);

/** Distingue criação e composição visual de operações como corte, áudio ou exclusão. */
export function changesComposition(ops: Record<string, unknown>[]): boolean {
  return ops.some(({ op, clip, set, prop }) => {
    if (typeof op !== 'string') return false;
    if (visualOperations.has(op)) return true;
    if (op === 'addClip') return !!clip && (clip as { kind?: unknown }).kind !== 'audio';
    if (op === 'updateClip') return !!set && typeof set === 'object' && Object.keys(set).some((key) => visualClipChanges.has(key));
    return ['setProperty', 'setKeyframe', 'removeKeyframe', 'clearKeyframes'].includes(op) && prop !== 'volume';
  });
}

export const VISUAL_REFERENCE_INSTRUCTIONS =
  'Antes de criar ou alterar títulos, gráficos, composições, animações ou outros ajustes visuais, faça uma imagem de referência interna com create_visual_reference. Para movimento, esboce as poses no começo, durante e no fim do trecho, com os segundos corretos; no fim de um clipe, confira o último quadro ativo. Planeje primeiro aparência, posições, tamanhos, alinhamento e cores. Depois traduza a imagem em operações editáveis do Diretor. Confira as operações com preview_visual_edit nos mesmos tempos, na revisão atual e com o mesmo appendTo caso continue um rascunho. Compare as duas imagens, corrija o que divergir e só depois envie para propose_edit as mesmas operações conferidas, na mesma ordem. Nos quadros de verificação, mídia importada é representada por áreas neutras: use-as para conferir proporções, posições e recortes. Essas imagens são internas; não as mostre nem as adicione ao projeto. Não faça referência para pedidos de áudio, corte, exclusão, navegação ou exportação.';

export const VIDEO_REFERENCE_INSTRUCTIONS =
  'Use inspect_reference_video quando a pessoa pedir explicitamente para você ver ou usar como inspiração um vídeo da biblioteca Mídia. Informe o nome que ela indicou (ou o ID do vídeo ou clipe); se ela pedir “este vídeo” sem nome, use o vídeo selecionado. Em caso de nomes ambíguos, peça para escolher um dos resultados antes de abrir. Se indicar um trecho, use times em segundos do arquivo de origem; caso contrário, use a amostra automática. Os quadros são internos: use composição, cores, enquadramento e poses observadas para orientar create_visual_reference. Consulte tempos mais próximos se precisar conferir o movimento. Não abra outros vídeos por conta própria e não mostre nem insira as capturas no projeto.';
