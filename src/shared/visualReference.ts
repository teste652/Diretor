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
    layers: z.array(z.union([shape, title])).max(60),
  })).min(1).max(4),
});

export const visualPreviewInput = z.object({
  baseRevision: z.number().int().min(0),
  times: z.array(time).min(1).max(4),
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
  'Quando a pessoa pedir um vídeo parecido, no estilo ou com a receita de um vídeo da Mídia (ou o resumo do pedido trouxer uma Referência), comece por analyze_reference_video: ele mede o vídeo inteiro e devolve a receita com números (duração dos planos, transições, movimento, paleta, cor e batida). Siga esses números no vídeo novo, em vez de adivinhar pelo olho: corte a cada pacing.avgShot s (variando entre o mais curto e o mais longo), as mesmas transições na mesma proporção, cortes na batida se a receita disser, e o setColor da receita como ponto de partida. ' +
  'Use inspect_reference_video quando a pessoa pedir explicitamente para você ver ou usar como inspiração um vídeo da biblioteca Mídia, ou para ver de perto um trecho da receita. Informe o nome que ela indicou (ou o ID do vídeo ou clipe); se ela pedir “este vídeo” sem nome, use o vídeo selecionado. Em caso de nomes ambíguos, peça para escolher um dos resultados antes de abrir. Se indicar um trecho, use times em segundos do arquivo de origem; caso contrário, use a amostra automática. Os quadros são internos: use composição, cores, enquadramento e poses observadas para orientar create_visual_reference. Consulte tempos mais próximos se precisar conferir o movimento. Não abra outros vídeos por conta própria e não mostre nem insira as capturas no projeto.';

/**
 * Como montar um vídeo animado com cara de profissional: o que diferencia um "título que aparece" de motion design.
 * Vale para o chat do editor e para o Claude Desktop (instruções do servidor MCP).
 */
export const MOTION_DESIGN_INSTRUCTIONS =
  'Quando o pedido for um vídeo animado, abertura, anúncio, vinheta, "motion", "profissional", "tipografia cinética" ou parecido (ou vier uma imagem de design para animar), trabalhe como motion designer, não como um editor apressado: um título com fade sozinho não é o resultado. ' +
  'Receita: (1) Planeje para você mesmo 3 a 6 batidas de 0,4 a 1,5 s, dizendo o que entra, o que se mexe e o que sai em cada uma. ' +
  '(2) Monte em camadas: fundo com profundidade (forma do tamanho do quadro com degradê color/color2, ou cor escura com 2 luzes: elipses grandes com blur 150-250 e opacity 0,4-0,6, com float); elementos de apoio (letreiro de texto vazado correndo com addTemplate "letreiro", formas com contorno ou hollow, pílulas, faixas inclinadas de −4° a −8° com rotZ, estrelas e pontos); e na frente a mensagem em tipografia grande (Anton, Bebas Neue, Archivo Black ou Montserrat 800-900; no máximo 2 fontes; letra de 6 a 25% da altura; letterSpacing e lineHeight 0,9 para blocos de pôster). ' +
  '(3) Paleta curta e contrastada: um fundo escuro, uma cor de texto e 1 ou 2 destaques fortes; palavras-chave em outra cor com emphasis + style.accent, glow para neon. ' +
  '(4) Nada parado: entradas escalonadas (0,1 a 0,25 s entre camadas) com curvas fortes (backOut, strongInOut, spring), punch nas palavras de impacto, blink ou shake em alerta, letreiros correndo (driftUp/driftDown nas colunas, driftLeft/driftRight nas fileiras, sentidos opostos), pulse/float nos enfeites e saída (popOut, exitLeft, maskWipe...) antes do fim. Para frase falada ou "palavra por palavra", use addTemplate "palavras" (cortes secos no ritmo). ' +
  '(5) Use quantas camadas precisar (20 a 80 operações é normal numa abertura de 5 s) em etapas com nome (Fundo, Apoio, Título, Detalhes, Saída): mande a primeira logo e as outras com appendTo. ' +
  '(6) Confira nos quadros de referência e de verificação: nada encavalado (acentos de letra grande ocupam espaço acima da linha), tudo dentro de 5% das bordas, texto legível no celular. ' +
  '(7) Autoavaliação antes de entregar: depois da última etapa de um vídeo inteiro (ou quando o resumo pedir para conferir no fim), chame review_edit com o proposalId (e reference, se houver vídeo de referência). Para cada trecho parado, repetido ou fora da receita, acrescente etapas com appendTo que consertem (um momento novo a cada 3 a 5 s, de tipo diferente do vizinho), sem perguntar, e chame review_edit de novo; no máximo 3 rodadas. Só então diga ao usuário que terminou, numa frase com o que conferiu e corrigiu. ' +
  'Com uma imagem de design do usuário, reproduza a composição dela camada por camada (posições, tamanhos, cores, fontes, inclinações) e só depois anime, sem simplificar.';
