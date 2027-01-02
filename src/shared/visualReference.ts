import { z } from 'zod';

const time = z.number().finite().min(0);
const mediaIds = z.array(z.string().trim().min(1).max(256)).min(1).max(64);
const times = z.array(time).min(1).max(4);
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
    layers: z.array(z.union([shape, title])).max(60),
  })).min(1).max(4),
});

/** Um pedaço do quadro, em pixels do vídeo (0,0 = canto de cima à esquerda): sai no tamanho real ou ampliado. */
export type SheetRegion = readonly [number, number, number, number];
// Lista simples de 4 números, e não .tuple(): a tupla vira uma lista de formatos em `items` no JSON Schema, e o Claude
// de fora recusa a ferramenta inteira.
const region = z
  .array(z.number())
  .length(4)
  .refine((r) => r[2] >= 16 && r[3] >= 16, 'A largura e a altura do pedaço vão de 16 px para cima.')
  .transform((r) => r as unknown as SheetRegion)
  .optional()
  .describe('[x, y, largura, altura] em px do vídeo, 0,0 = canto de cima à esquerda: mostra só esse pedaço, no tamanho real (ou ampliado até 4x), para conferir borda, encaixe e poucos pixels. O quadro inteiro, ex. [0,0,1080,1920], sai em tamanho grande. Sem: o quadro inteiro em miniatura.');

export const visualPreviewInput = z.object({
  baseRevision: z.number().int().min(0),
  times,
  ops: z.array(z.record(z.unknown())).min(1),
  appendTo: z.string().min(1).optional(),
  replaceStep: z.number().int().min(1).optional(),
  region,
  mediaIds: mediaIds.optional().describe('Opcional. Todas as mídias já aparecem com os pixels reais; as mídias indicadas aqui são cobradas: se não aparecerem nos quadros, vêm em mediaErrors.'),
});

export const reviewEditInput = z.object({
  proposalId: z.string().optional(),
  reference: z.string().trim().min(1).max(512).optional(),
  maxStillSeconds: z.number().min(1).max(30).optional(),
  times: times.optional().describe('Momentos específicos da edição para conferir na folha de quadros.'),
  region: visualPreviewInput.shape.region,
  mediaIds: visualPreviewInput.shape.mediaIds,
  singleShot: z.boolean().optional().describe('true quando o pedido é uma cena num plano só, sem cortes: o ritmo vem do movimento dentro dela.'),
});

export const renderDraftInput = z.object({
  proposalId: z.string().optional().describe('A proposta a conferir (sem: o rascunho aberto, ou o projeto gravado).'),
  checkId: z.string().optional().describe('O checkId de uma conferência que voltou com state "pending".'),
  fps: z.number().min(1).max(60).optional().describe('Quadros por segundo (padrão: o do projeto, até 900 quadros no trecho).'),
  start: z.number().min(0).optional().describe('Começo do trecho, em segundos da linha do tempo (padrão 0).'),
  end: z.number().min(0).optional().describe('Fim do trecho (padrão: o fim do vídeo).'),
});

export const referenceVideoInput = z.object({
  video: z.string().trim().min(1).max(512).optional(),
  times: z.array(time).min(1).max(4).optional(),
});

export const colorKeyInput = z.object({
  clipId: z.string().min(1).optional().describe('O vídeo, imagem ou forma com o brilho (ou o bloco do brilho na faixa Efeitos). Sem: o brilho que aparece no instante.'),
  time: time.describe('O instante, em segundos da linha do tempo.'),
  key: z.record(z.unknown()).optional().describe('Uma escolha por cor para testar sem mudar nada (colors, tolerance, hue, sat, val, smooth, minArea, fillHoles, grow, feather). Sem: a do brilho.'),
  pick: z.array(z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) })).max(12).optional().describe('Pontos (% do quadro, 0,0 = canto de cima à esquerda) para ler a cor de verdade (o conta-gotas).'),
  of: z
    .enum(['shine', 'clip'])
    .optional()
    .describe('Qual escolha ver: "shine" = a do brilho; "clip" = o Selecionar por cor do vídeo/imagem (colorKey). Sem: a do brilho, se o clipe tiver um.'),
});
export type ColorKeyInput = z.infer<typeof colorKeyInput>;

export type VisualReferenceFrame = z.infer<typeof visualReferenceInput>['frames'][number];
export type VisualPreviewInput = z.infer<typeof visualPreviewInput>;
export type ReferenceVideoInput = z.infer<typeof referenceVideoInput>;
export type RenderDraftInput = z.infer<typeof renderDraftInput>;

export interface VisualSheet {
  times: number[];
  /** Base64 de um PNG produzido em memória, sem arquivo nem anexo no chat do editor. */
  png: string;
  /** O pedaço mostrado (px do vídeo) e quantas vezes ele foi ampliado (1 = tamanho real). */
  region?: number[];
  zoom?: number;
  mediaPlaceholders?: boolean;
  mediaUsed?: string[];
  mediaErrors?: { id: string; message: string }[];
}

export interface ReferenceVideoSheet extends VisualSheet {
  media: { id: string; name: string; duration: number };
}

const visualOperations = new Set([
  'addBackground', 'addPiece', 'addDrawing', 'addFigure', 'addScene', 'moveFigure', 'paintFigure', 'addMap', 'addToMap', 'click', 'arrange', 'erase', 'addEffect', 'addShine', 'addTemplate', 'cameraPass', 'animate', 'followTrack', 'glue3d', 'pin', 'group', 'ungroup', 'setGroupLook', 'simplifyKeyframes', 'offsetProperty', 'setKeyframes', 'swapMedia', 'followShape', 'paintCutout', 'retimeGroup', 'setCanvas', 'setClipColor', 'setFormat',
  'setColor', 'setMask', 'setMaskShape', 'addMaskPoint', 'removeMaskPoint', 'setEdgeEdit', 'removeEdgeEdit', 'densifyMask', 'followEdge', 'setMatte', 'setTransition', 'styleCaptions', 'captionToTitles', 'textEffect',
]);
const visualClipChanges = new Set([
  'anchor', 'behind', 'counter', 'effect', 'emoji', 'emphasis', 'mask', 'matte', 'parentId', 'preset', 'shape', 'solid', 'style', 'text', 'textFx', 'threeD', 'videoFx', 'blend', 'blur', 'sceneLight', 'colorKey', 'shadow', 'repeat', 'motionBlur', 'level',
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
  'Antes de criar ou alterar títulos, gráficos, composições ou animações, esboce a aparência com create_visual_reference. Para movimento, desenhe o começo, a transição e o fim com os segundos certos. No fim de um clipe, use o último quadro ativo. Planeje posições, tamanhos, alinhamento e cores. Traduza o esboço em operações editáveis do Diretor. Use preview_visual_edit nos mesmos tempos, na revisão atual e com o mesmo appendTo do rascunho. Compare os quadros, corrija as diferenças e envie ao propose_edit as operações conferidas, na mesma ordem. ' +
  'O preview_visual_edit e o review_edit mostram todas as fotos e vídeos do projeto com os pixels reais, na mesma composição da exportação. Se a aparência depender de uma foto ou vídeo que a pessoa pediu para usar (ou de imagens que você escolheu e importou para o pedido), passe os IDs em mediaIds: a que não aparecer nos quadros vem em mediaErrors. Um cartão "não abriu" marca uma mídia que falhou ao carregar. Se a mídia esperada não aparecer, confira se o clipe está ativo no tempo escolhido ou resolva a falha de leitura antes de confirmar o resultado. Use inspect_image_media para verificar a transparência de um recorte sobre preto e branco. As imagens de verificação são internas. Use-as para edição visual, sem mostrá-las ou adicioná-las ao projeto.';

export const IMAGE_SELECTION_INSTRUCTIONS =
  'Reaproveite a mídia indicada no projeto quando ela corresponder ao pedido. Para achar outra, busque em search_photos com descrição específica da aparência e orientação. Use category "photograph" para foto realista e examine até quatro candidatas com inspect_stock_photos antes de escolher e baixar com add_photo. Veja se assunto, enquadramento, materiais e estilo correspondem. Se precisar de um recorte, depois de importar confira o canal alfa com inspect_image_media. Um fundo quadriculado incorporado à imagem ou um corte que perde parte do objeto exige outra candidata ou uma máscara que preserve o objeto. Não confirme o resultado pelo título ou pelo nome do arquivo. Informe o crédito devolvido pelo banco quando usar a foto.';

export const VIDEO_REFERENCE_INSTRUCTIONS =
  'Quando a pessoa pedir um vídeo parecido, no estilo ou com a receita de um vídeo da Mídia (ou o resumo do pedido trouxer uma Referência), comece por analyze_reference_video: ele mede o vídeo inteiro e devolve a receita com números (duração dos planos, transições, movimento, paleta, cor e batida). Siga esses números no vídeo novo, em vez de adivinhar pelo olho: corte a cada pacing.avgShot s (variando entre o mais curto e o mais longo), as mesmas transições na mesma proporção, cortes na batida se a receita disser, e o setColor da receita como ponto de partida. ' +
  'Use inspect_reference_video quando a pessoa pedir explicitamente para você ver ou usar como inspiração um vídeo da biblioteca Mídia, ou para ver de perto um trecho da receita. Informe o nome que ela indicou (ou o ID do vídeo ou clipe); se ela pedir “este vídeo” sem nome, use o vídeo selecionado. Em caso de nomes ambíguos, peça para escolher um dos resultados antes de abrir. Se indicar um trecho, use times em segundos do arquivo de origem; caso contrário, use a amostra automática. Os quadros são internos: use composição, cores, enquadramento e poses observadas para orientar create_visual_reference. Consulte tempos mais próximos se precisar conferir o movimento. Não abra outros vídeos por conta própria e não mostre nem insira as capturas no projeto.';

/**
 * Como montar um vídeo animado com cara de profissional: o que diferencia um "título que aparece" de motion design.
 * Vale para o chat do editor e para o Claude Desktop (instruções do servidor MCP).
 */
export const MOTION_DESIGN_INSTRUCTIONS =
  'Planeje a animação pelo pedido original e pelos ajustes do usuário. Extraia o formato, o assunto, o estilo e a aparência dos materiais, o fundo, o foco do olhar, as mudanças de estado e o ritmo. Se há luz, defina sua origem, a intensidade e a área que ela ilumina. Use pose inicial, transição e pose final com tempos coerentes. Preserve o contraste e o enquadramento pedidos. Uma pausa intencional faz parte da direção. ' +
  'Com uma referência de design do usuário, reproduza primeiro a composição (posições, tamanhos, cores, fontes, inclinações) e depois anime. Monte camadas com propósito, por exemplo, formas desfocadas com baixa opacidade para luz localizada, máscaras para conter brilhos e sobreposições, e elementos ligados ao objeto principal quando se movem juntos. Quando o pedido trouxer texto, preserve as palavras escritas e a tipografia pedida. Use nomes como "Máscara", "Brilho" ou "Saída" só para identificar camadas e etapas. Acrescente texto visível apenas se o pedido ou a mensagem a comunicar pedir texto. ' +
  'Para peças com mais energia, considere entradas escalonadas, punch, letreiros, transições e mudanças a cada 3 a 5 s quando o ritmo combinar. Para movimentos suaves, use a curva indicada pela pessoa (S suave: easeInOut). Deixe as curvas e a composição editáveis. Organize em etapas com nome e confira se o texto permanece legível, sem sobreposição nem cortes de borda indesejados. ' +
  'Antes de entregar um vídeo completo, chame review_edit com o proposalId e o vídeo de referência se houver. Passe times nos momentos decisivos, como antes, durante e depois de acender uma luz. Compare os quadros com o pedido: mídia certa, movimento e recorte coerentes, luz no lugar e intensidade certos, texto aprovado e continuidade do começo ao fim. Use maxStillSeconds para pausas intencionais. Uma cena num plano só (sem cortes) é válida: o ritmo vem do movimento dentro dela (câmera, camadas andando, luz), não de cortes. ' +
  'Depois, antes de dizer que terminou ou de pedir o aceite, chame render_draft: ele renderiza o vídeo inteiro como vai ficar, quadro a quadro em baixa resolução, e aponta trocas (uma imagem dando lugar a outra parecida no mesmo lugar, como um objeto que muda de modelo), saltos, piscadas e buracos. Olhe a folha do vídeo inteiro e os quadros de antes e depois de cada aviso: o objeto principal tem de ser o mesmo do começo ao fim. Para mudar o estado de um objeto (acender, piscar, mostrar texto), use uma imagem só para ele e camadas por cima, nunca outra imagem gerada separada. Se vier state "pending", chame de novo com o checkId. Corrija divergências em até três rodadas com appendTo e diga o que foi conferido. ' +
  'Quando a resposta do propose_edit trouxer "conferir", essas conferências são obrigatórias antes de terminar: rode cada uma, leia "conferencia" na resposta (ok = bom o bastante) e siga o "next" dela. Depois da última rodada, pare e conte o que sobrou, em que segundos.';
