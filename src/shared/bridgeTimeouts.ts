// Tempos limite das chamadas da IA ao editor, num lugar só para o processo principal
// e o servidor MCP não divergirem: o editor desiste primeiro e responde com uma mensagem
// clara; o MCP espera um pouco mais, sempre abaixo dos ~60 s que o Claude Desktop espera.

/** Espera máxima de get_proposal e get_user_messages (o editor também limita). */
export const MAX_WAIT_SECONDS = 45;

/** Chamadas que podem esperar (waitSeconds) uma decisão do usuário. */
const WAITS = new Set(['get_proposal', 'get_user_messages']);

/** Trabalhos que a interface espera até ~40 s e, se não acabarem, devolvem "pending" para a IA chamar de novo. */
const LONG = new Set([
  'find_breaths', 'find_flashes', 'track_object', 'track_scene3d', 'track_point',
  // Separar o objeto do fundo de uma foto (na primeira vez, baixa a IA).
  'separate_photo',
  // Seguir a borda da máscara (o ffmpeg lê o trecho) e conferir quadro a quadro o "Atrás da pessoa".
  'track_mask_edge', 'check_behind_person',
  // Medir o vídeo de referência inteiro (o ffmpeg lê tudo) e montar os quadros da conferência.
  'analyze_reference_video', 'review_edit',
  // Renderizar o rascunho quadro a quadro.
  'render_draft',
  // Busca e download na internet: pode passar dos 20 s numa conexão lenta.
  'search_photos', 'inspect_stock_photos', 'add_photo', 'search_sounds', 'add_sound',
  // Achar as batidas de uma música: o ffmpeg lê o arquivo inteiro.
  'find_beats',
  // Comparar dois vídeos inteiros, quadro a quadro.
  'compare_videos',
  // Ler um vídeo grande de um disco externo ou da rede (import_media) pode passar dos 15 s.
  'import_media',
  // Ler e escolher os trechos de um vídeo do YouTube, e baixar um deles.
  'find_moments', 'bring_moment',
  // Baixar e analisar um vídeo para os Estilos.
  'add_style',
  // Montar (ou baixar), medir e avaliar um vídeo curto pelo filtro.
  'check_short_video', 'check_short_script',
  // Ouvir a fala de um vídeo (o motor de voz leva cerca de um sexto da duração).
  'get_speech',
  // Olhar o vídeo em muitos instantes para achar a capa, e desenhar a escolhida no tamanho cheio.
  'suggest_covers', 'create_cover',
  // Salvar um projeto grande antes de mandar para o celular.
  'send_to_phone',
  // Abrir outro projeto: espera a pessoa responder na tela.
  'open_project',
]);

function waitSeconds(params: unknown): number {
  return Math.min(Math.max(Number((params as { waitSeconds?: unknown })?.waitSeconds) || 0, 0), MAX_WAIT_SECONDS);
}

/** Quanto o processo principal espera a interface responder. */
export function editorTimeoutMs(method: string, params: unknown): number {
  if (LONG.has(method)) return 50_000;
  // Lê todas as fotos e vídeos nos pixels reais (até 30 s) e monta a folha (no roteiro, os prints dos momentos).
  if (method === 'preview_visual_edit' || method === 'propose_storyboard' || method === 'inspect_color_key') return 40_000;
  // Um anúncio inteiro numa proposta (7 mil operações) leva alguns segundos para conferir e mostrar num computador fraco.
  if (method === 'propose_edit') return 40_000;
  if (WAITS.has(method)) return Math.min(55_000, (waitSeconds(params) + 8) * 1000);
  return 15_000;
}

/** Quanto o servidor MCP espera o editor: um pouco mais que o editor, para a resposta dele chegar antes. */
export function callTimeoutMs(method: string, params: unknown): number {
  if (WAITS.has(method)) return Math.min(57_000, (waitSeconds(params) + 10) * 1000);
  return editorTimeoutMs(method, params) + 5_000;
}
