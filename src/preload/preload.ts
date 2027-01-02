import type { PhoneInfo } from '../main/phone';
import type { PhoneJob } from '../shared/phone';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { CoverResult } from '../main/cover';
import type { StylePiece, StyleTimes } from '../main/styles';
import type { StyleEntry, VideoStyle } from '../core/videoStyle';
import type { FilterTimes, UserSpec } from '../main/shortFilter';
import type { Evaluation, EvaluationEntry } from '../core/shortFilter';
import type { MomentsEntry, MomentsFail, MomentsRead } from '../main/moments';
import type { MomentComment, MomentsSaved, Word } from '../core/moments';
import type { SeparateEvent, SeparateReply } from '../main/separate';
import type { SeparateSpec } from '../core/separateSpec';
import type { AiEvent, AiImage, AiKind, TerminalAction } from '../main/assistant';
import type { Effort } from '../shared/aiModels';
import type { UpdateStart, UpdateState } from '../shared/update';
import type { ConfigState, ConnectResult, McpEntry } from '../main/claudeDesktop';
import type { CookieBrowser, DownloadMode, Section, VideoInfo } from '../core/download';
import type { DownloadEvent, ToolStatus } from '../main/downloader';
import type { ProxyStatus } from '../main/proxies';
import type { WaveStatus } from '../main/audioCache';
import type { LoudnessMeasure, VolumeMode } from '../core/export';
import type { ProjectCard } from '../core/projectList';
import type { SpeechPhrase } from '../core/speechTimes';

/** Como codificar (tela Exportar): tamanho, fps, taxas, Quick Sync e a medida do volume. */
export interface EncodeRequest {
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  audioBitrate: number;
  /** Quadros entre os pontos de parada do vídeo. */
  gop?: number;
  quickSync: boolean;
  loudness: LoudnessMeasure | null;
  /** Vídeo e áudio (padrão), só o vídeo (sem som) ou só o áudio (MP3 ou WAV, sem quadros). */
  content?: 'both' | 'video' | 'audio';
  audioFormat?: 'mp3' | 'wav';
  /** Fundo transparente: um .mov (ProRes 4444), sem som. */
  alpha?: boolean;
}

const api = {
  openMediaDialog: (only?: 'drawing' | 'video' | 'audio'): Promise<string[]> => ipcRenderer.invoke('media:openDialog', only),
  /** O caminho de um arquivo arrastado do Explorer ('' se não for um arquivo do disco). */
  pathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  /** Fontes do usuário (Documentos/Diretor/Fontes): os arquivos, para carregar junto com as embutidas. */
  userFontsList: (): Promise<{ file: string; data: Uint8Array }[]> => ipcRenderer.invoke('fonts:list'),
  /** "+ Adicionar fonte": copia para a pasta (sem `paths`, pergunta quais: .ttf, .otf, .woff ou o .zip). null: cancelou. */
  userFontsAdd: (paths?: string[]): Promise<import('../main/userFonts').AddFontsResult> => ipcRenderer.invoke('fonts:add', paths),
  /** Tela Cor: escolher um .cube. */
  openCube: (): Promise<{ name: string; text: string } | { error: string } | null> => ipcRenderer.invoke('color:openCube'),
  probeMedia: (path: string) => ipcRenderer.invoke('media:probe', path),
  /** Escolher onde está agora um arquivo da Mídia que saiu do lugar (`was`: o caminho de antes). */
  locateMediaDialog: (name: string, kind: 'video' | 'audio' | 'image', was: string): Promise<string | null> => ipcRenderer.invoke('media:locateDialog', name, kind, was),
  mediaExists: (path: string): Promise<boolean> => ipcRenderer.invoke('media:exists', path),
  /** O tamanho e a data de cada arquivo (null: não está lá): a janela sabe quando um foi trocado por outro com o mesmo nome. */
  mediaStamps: (paths: string[]): Promise<Record<string, string | null>> => ipcRenderer.invoke('media:stamps', paths),
  /** import_media: confere o caminho que a IA mandou (completo, tipo aceito, existe e abre) e devolve como o Diretor guarda. */
  mediaCheckImport: (path: string): Promise<import('../main/importFile').ImportCheck> => ipcRenderer.invoke('media:checkImport', path),
  readNumbersFile: (path: string): Promise<{ text: string } | { error: string; message: string }> => ipcRenderer.invoke('media:readNumbers', path),
  openProject: (path?: string): Promise<{ path: string; json: unknown } | { error: string } | null> => ipcRenderer.invoke('project:open', path),
  /** Salvar uma cópia (pergunta onde, sem `path`): a cópia leva o nome do arquivo e entra na tela Projetos. */
  saveProject: (project: unknown, path?: string): Promise<{ path: string } | { error: string } | null> => ipcRenderer.invoke('project:save', { project, path }),
  // ---------- tela Projetos (os projetos se salvam sozinhos em Documentos/Diretor/Projetos) ----------
  projectsList: (): Promise<{ dir: string; items: ProjectCard[]; error?: string }> => ipcRenderer.invoke('projects:list'),
  /** Salvar sozinho: sem `path`, o projeto nasce na pasta dos projetos; devolve onde ficou. */
  projectsSave: (project: unknown, path?: string | null): Promise<{ path: string } | { error: string }> => ipcRenderer.invoke('projects:save', { project, path }),
  projectsRename: (path: string, name: string): Promise<{ path: string } | { error: string }> => ipcRenderer.invoke('projects:rename', path, name),
  projectsDuplicate: (path: string): Promise<{ path: string } | { error: string }> => ipcRenderer.invoke('projects:duplicate', path),
  /** Tirar da lista (o arquivo continua no disco). */
  projectsRemove: (path: string): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('projects:remove', path),
  /** Excluir projeto: o arquivo vai para a Lixeira e sai da lista. Se a Lixeira recusar, nada é apagado. */
  projectsDelete: (path: string): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('projects:delete', path),
  projectsThumb: (path: string, jpeg: Uint8Array): Promise<boolean> => ipcRenderer.invoke('projects:thumb', path, jpeg),
  /** Onde salvar o quadro como imagem (PNG ou JPG). null: cancelou. */
  frameChoosePath: (name: string): Promise<string | null> => ipcRenderer.invoke('frame:choosePath', name),
  frameWrite: (path: string, png: Uint8Array): Promise<{ path: string } | { error: string }> => ipcRenderer.invoke('frame:write', path, png),
  exportStart: (
    project: unknown,
    outPath?: string,
    encode?: EncodeRequest,
    cache?: { key: string; range: { start: number; end: number } },
    /** Como os quadros vão chegar no exportFrame: RGBA (padrão) ou já em NV12 (convertidos pela placa de vídeo). */
    pixels?: 'rgba' | 'nv12',
  ): Promise<{ jobId: number; outPath: string; encoder: 'x264' | 'qsv' } | { error: string } | null> => ipcRenderer.invoke('export:start', { project, outPath, encode, cache, pixels }),
  /** Cache de render: o arquivo de cada trecho já renderizado (pelas chaves). */
  renderCacheHas: (keys: string[]): Promise<Record<string, string>> => ipcRenderer.invoke('renderCache:has', keys),
  exportFrame: (jobId: number, frame: Uint8Array): Promise<boolean> => ipcRenderer.invoke('export:frame', jobId, frame),
  /** Quadros de um vídeo em sequência (exportação): abre um ffmpeg do instante `from` em diante, no tamanho pedido. */
  framesOpen: (path: string, from: number, width: number, height: number): Promise<{ id: number } | { error: string }> =>
    ipcRenderer.invoke('frames:open', { path, from, width, height }),
  /**
   * O quadro (YUV 4:2:0) mostrado no instante `t` do arquivo; os instantes só crescem. `have`: o tempo do quadro que
   * quem pede já tem; se o quadro de `t` é esse mesmo, a resposta é só `same` (sem os dados de novo).
   */
  framesGet: (id: number, t: number, have?: number): Promise<{ data: Uint8Array; pts: number } | { same: true; pts: number } | { error: string }> =>
    ipcRenderer.invoke('frames:get', id, t, have),
  framesClose: (id: number): Promise<boolean> => ipcRenderer.invoke('frames:close', id),
  /** Uma exportação está sendo preparada (os vídeos, as imagens...), antes de haver o que gravar. */
  exportPreparing: (on: boolean): void => ipcRenderer.send('export:preparing', on),
  /** Uma linha no registro das exportações (<dados do app>/exportacao.log): o tempo de cada etapa. */
  exportLog: (line: string): Promise<boolean> => ipcRenderer.invoke('export:log', line),
  exportFinish: (jobId: number, abandon?: boolean): Promise<{ ok: boolean; outPath?: string; error?: string; warning?: string; cancelled?: boolean }> =>
    ipcRenderer.invoke('export:finish', jobId, abandon),
  exportCancel: (jobId: number) => ipcRenderer.invoke('export:cancel', jobId),
  // ---------- tela Exportar ----------
  exportEncoders: (): Promise<{ qsv: boolean }> => ipcRenderer.invoke('export:encoders'),
  exportDefaultDir: (): Promise<string> => ipcRenderer.invoke('export:defaultDir'),
  exportChooseDir: (current?: string): Promise<string | null> => ipcRenderer.invoke('export:chooseDir', current),
  /** Caminho livre na pasta; `alt` (o formato) entra no nome quando ele já existe; `ext`: mp4, mp3 ou wav. */
  exportFreePath: (dir: string, name: string, taken: string[], alt?: string, ext?: string): Promise<{ path: string } | { error: string }> =>
    ipcRenderer.invoke('export:freePath', dir, name, taken, alt, ext),
  /** Mede o volume da exportação  e, com `mode` (Confortável ou Redes sociais), acha o ganho que chega ao volume dele. */
  exportLoudness: (reqId: number, project: unknown, fps: number, mode?: VolumeMode): Promise<{ measure: LoudnessMeasure | null } | { error: string } | { cancelled: true }> =>
    ipcRenderer.invoke('export:loudness', reqId, project, fps, mode),
  exportLoudnessCancel: (reqId: number): Promise<boolean> => ipcRenderer.invoke('export:loudnessCancel', reqId),
  appInfo: (): Promise<{ version: string; packaged: boolean; ffmpeg: string; mcp: McpEntry; bridgeFile: string; platform: string }> => ipcRenderer.invoke('app:info'),
  /** Encaixa o Diretor à esquerda no monitor atual, se a área útil couber na janela mínima. */
  dockWindowLeft: (): Promise<boolean> => ipcRenderer.invoke('window:dockLeft'),
  /** Ctrl+(+) e Ctrl+(−): o processo principal intercepta (senão o menu padrão do Electron daria zoom na página inteira) e avisa aqui. */
  onZoomKey: (fn: (dir: 'in' | 'out') => void) => {
    const h = (_e: unknown, dir: 'in' | 'out') => fn(dir);
    ipcRenderer.on('window:zoomKey', h);
    return () => {
      ipcRenderer.removeListener('window:zoomKey', h);
    };
  },
  /** fresh: conferir agora se o Claude Desktop está aberto, sem usar a resposta dos últimos segundos. */
  claudeStatus: (fresh?: boolean): Promise<{ configs: ConfigState[]; serverFound: boolean; claudeRunning: boolean | null }> =>
    ipcRenderer.invoke('claude:status', fresh === true),
  connectClaude: (): Promise<{ results?: ConnectResult[]; error?: string; claudeRunning?: boolean | null }> => ipcRenderer.invoke('claude:connect'),
  copyClaudeConfig: (): Promise<boolean> => ipcRenderer.invoke('claude:copyConfig'),
  showItem: (p: string) => ipcRenderer.invoke('shell:showItem', p),
  openUrl: (url: string) => ipcRenderer.invoke('shell:openUrl', url),
  onBridgeRequest: (fn: (req: { id: number; method: string; params: unknown; client?: 'claude' | 'codex' }) => void) => {
    const h = (_e: unknown, req: { id: number; method: string; params: unknown; client?: 'claude' | 'codex' }) => fn(req);
    ipcRenderer.on('bridge:request', h);
    return () => ipcRenderer.removeListener('bridge:request', h);
  },
  onBridgeCancel: (fn: (id: number) => void) => {
    const h = (_e: unknown, msg: { id: number }) => fn(msg.id);
    ipcRenderer.on('bridge:cancel', h);
    return () => ipcRenderer.removeListener('bridge:cancel', h);
  },
  /** Onde estão o Claude Code e o Codex neste computador (null = não instalado). */
  aiStatus: (): Promise<{ claude: string | null; codex: string | null; platform: string; codexModel?: string | null; codexModels?: string[] | null }> => ipcRenderer.invoke('ai:status'),
  /** model e effort: os da lista do chat (src/shared/aiModels.ts); o resto é ignorado. */
  aiSend: (msg: {
    id: string;
    kind: AiKind;
    text: string;
    sessionId?: string;
    images?: AiImage[];
    model?: string;
    effort?: Effort;
  }): Promise<{ ok?: boolean; path?: string; error?: string }> => ipcRenderer.invoke('ai:send', msg),
  aiStop: (id: string): Promise<void> => ipcRenderer.invoke('ai:stop', id),
  /** "Nova conversa": apaga do computador as transcrições da conversa antiga (Claude Code ou Codex). */
  aiForget: (o: { kind: AiKind; sessionIds: string[] }): Promise<void> => ipcRenderer.invoke('ai:forget', o),
  aiTerminal: (kind: AiKind, action: TerminalAction): Promise<{ ok?: boolean; error?: string }> => ipcRenderer.invoke('ai:terminal', { kind, action }),
  onAiEvent: (fn: (msg: { id: string; ev: AiEvent }) => void) => {
    const h = (_e: unknown, msg: { id: string; ev: AiEvent }) => fn(msg);
    ipcRenderer.on('ai:event', h);
    return () => ipcRenderer.removeListener('ai:event', h);
  },
  // Título e thumb: uma pergunta só à IA, a imagem pelo Codex, o recorte da pessoa e os arquivos (Documentos/Diretor/Thumbs).
  coverAsk: (o: { id: string; kind: AiKind; instructions: string; text: string; reference?: string; jpeg?: Uint8Array; jpegs?: Uint8Array[]; long?: boolean; model?: string; effort?: Effort }): Promise<CoverResult<{ text: string; model: string | null }>> => ipcRenderer.invoke('cover:ask', o),
  coverImage: (o: { id: string; prompt: string; name: string }): Promise<CoverResult<{ path: string }>> => ipcRenderer.invoke('cover:image', o),
  coverCutout: (path: string): Promise<CoverResult<{ path: string }>> => ipcRenderer.invoke('cover:cutout', path),
  coverStop: (id: string): Promise<void> => ipcRenderer.invoke('cover:stop', id),
  coverPick: (title: string): Promise<string | null> => ipcRenderer.invoke('cover:pick', title),
  coverKeep: (name: string, png: Uint8Array): Promise<CoverResult<{ path: string }>> => ipcRenderer.invoke('cover:keep', name, png),
  // ---------- Melhores momentos (src/main/moments.ts) ----------
  momentsRead: (o: { url: string; cookies?: string | null }): Promise<MomentsRead | MomentsFail> => ipcRenderer.invoke('moments:read', o),
  momentsSpeech: (o: { id: string; analysisId: string }): Promise<{ words: Word[] } | MomentsFail> => ipcRenderer.invoke('moments:speech', o),
  momentsComments: (o: { id: string; url: string; login?: string | null; duration: number }): Promise<{ comments: MomentComment[] | null } | MomentsFail> => ipcRenderer.invoke('moments:comments', o),
  momentsAudio: (o: { id: string; analysisId: string }): Promise<{ path: string } | MomentsFail> => ipcRenderer.invoke('moments:audio', o),
  momentsDrop: (path: string): Promise<void> => ipcRenderer.invoke('moments:drop', path),
  momentsSheet: (url: string): Promise<Uint8Array | null> => ipcRenderer.invoke('moments:sheet', url),
  momentsStop: (id: string): Promise<void> => ipcRenderer.invoke('moments:stop', id),
  momentsSave: (s: MomentsSaved): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('moments:save', s),
  momentsLoad: (id: string): Promise<MomentsSaved | null> => ipcRenderer.invoke('moments:load', id),
  momentsList: (): Promise<MomentsEntry[]> => ipcRenderer.invoke('moments:list'),
  momentsDelete: (id: string): Promise<void> => ipcRenderer.invoke('moments:delete', id),

  // ---------- Estilos (src/main/styles.ts) ----------
  /** Uma pasta temporária para o vídeo baixado só para analisar; stylesDrop apaga. */
  stylesTemp: (): Promise<string> => ipcRenderer.invoke('styles:temp'),
  stylesDrop: (dir: string): Promise<void> => ipcRenderer.invoke('styles:drop', dir),
  stylesStills: (p: StylePiece, times: number[], side: number): Promise<(Uint8Array | null)[]> => ipcRenderer.invoke('styles:stills', p, times, side),
  stylesStrip: (p: StylePiece, from: number, span: number, count: number, side: number): Promise<Uint8Array | null> => ipcRenderer.invoke('styles:strip', p, from, span, count, side),
  stylesMeasure: (p: StylePiece, hasAudio: boolean, soft: number[]): Promise<StyleTimes | { error: string }> => ipcRenderer.invoke('styles:measure', p, hasAudio, soft),
  stylesList: (): Promise<StyleEntry[]> => ipcRenderer.invoke('styles:list'),
  stylesLoad: (id: string): Promise<VideoStyle | null> => ipcRenderer.invoke('styles:load', id),
  stylesSave: (s: VideoStyle): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('styles:save', s),
  stylesDelete: (id: string): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('styles:delete', id),
  // Filtro de Vídeos Curtos: medir o vídeo, as avaliações guardadas e o arquivo de critérios.
  filterMeasure: (p: StylePiece, hasAudio: boolean, soft: number[]): Promise<FilterTimes | { error: string }> => ipcRenderer.invoke('filter:measure', p, hasAudio, soft),
  filterList: (): Promise<EvaluationEntry[]> => ipcRenderer.invoke('filter:list'),
  filterLoad: (id: string): Promise<Evaluation | null> => ipcRenderer.invoke('filter:load', id),
  filterSave: (e: Evaluation): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('filter:save', e),
  filterDelete: (id: string): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('filter:delete', id),
  filterSpec: (): Promise<UserSpec | null> => ipcRenderer.invoke('filter:spec'),
  filterSpecPick: (): Promise<{ ok: true; versao: string; warnings: string[] } | { error: string } | null> => ipcRenderer.invoke('filter:specPick'),
  filterSpecReset: (): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('filter:specReset'),
  /** Baixa a thumb de um vídeo do YouTube pelo link. */
  coverFromLink: (link: string): Promise<CoverResult<{ path: string }>> => ipcRenderer.invoke('cover:fromLink', link),
  // ---------- Separar do fundo (src/main/separate.ts) ----------
  separateRun: (path: string, spec: SeparateSpec): Promise<SeparateReply> => ipcRenderer.invoke('separate:run', path, spec),
  separateKeep: (files: { object: string; back: string | null }, name: string): Promise<{ object: string; back: string | null } | { error: string }> => ipcRenderer.invoke('separate:keep', files, name),
  separateCancel: (): Promise<void> => ipcRenderer.invoke('separate:cancel'),
  onSeparate: (fn: (e: SeparateEvent) => void) => {
    const h = (_e: unknown, e: SeparateEvent) => fn(e);
    ipcRenderer.on('separate:event', h);
    return () => ipcRenderer.removeListener('separate:event', h);
  },
  voiceDictate: (): Promise<{ ok?: boolean; error?: string }> => ipcRenderer.invoke('voice:dictate'),
  // Voz dentro do Diretor (Parakeet no whisper.cpp, local): configuração, descarga do modelo (uma vez) e andamento.
  voiceConfig: (): Promise<{ model: string; simulated: string | null; /** O modelo já está no computador. */ ready: boolean }> => ipcRenderer.invoke('voice:config'),
  voiceEnsureModel: (): Promise<{ ok: true } | { ok: false; error: string }> => ipcRenderer.invoke('voice:ensure'),
  /** Confere o motor de voz e deixa o modelo na memória do sistema: pronto antes de a pessoa parar de falar. */
  voiceStart: (): Promise<{ ok: true; device: string } | { ok: false; error: string }> => ipcRenderer.invoke('voice:start'),
  /** Áudio mono 16 kHz → texto. */
  voiceTranscribe: (pcm: Float32Array): Promise<{ ok: true; text: string } | { ok: false; error: string }> => ipcRenderer.invoke('voice:transcribe', pcm),
  /** Testes: o motor de voz que veio com o app abre e responde? */
  voiceSelfTest: (): Promise<{ ok: boolean; installed: boolean; error?: string; [k: string]: unknown }> => ipcRenderer.invoke('voice:selftest'),
  /** Áudio mono 16 kHz → frases com os tempos (Legendar pela fala). */
  voiceSegments: (pcm: Float32Array): Promise<{ ok: true; segments: { start: number | null; end: number | null; text: string }[] } | { ok: false; error: string }> =>
    ipcRenderer.invoke('voice:segments', pcm),
  voicePhrases: (pcm: Float32Array): Promise<{ ok: true; phrases: SpeechPhrase[] } | { ok: false; error: string }> => ipcRenderer.invoke('voice:phrases', pcm),
  /** Legendar pela fala: `duration` s do som do arquivo a partir de `from`, em 16 kHz mono (com `speed`, esticado sem mudar o tom). */
  captionsAudio: (path: string, from: number, duration: number, speed?: number): Promise<{ ok: true; pcm: Float32Array } | { ok: false; error: string }> =>
    ipcRenderer.invoke('captions:audio', path, from, duration, speed),
  onVoiceProgress: (fn: (p: { file: string; index: number; total: number; gotBytes: number; totalBytes: number }) => void) => {
    const h = (_e: unknown, p: { file: string; index: number; total: number; gotBytes: number; totalBytes: number }) => fn(p);
    ipcRenderer.on('voice:progress', h);
    return () => ipcRenderer.removeListener('voice:progress', h);
  },
  // ---------- atualização do Diretor (src/main/updater.ts) ----------
  updateGet: (): Promise<UpdateState> => ipcRenderer.invoke('update:get'),
  /** Uma vez, ao abrir: "acabou de atualizar" e onde a pessoa estava antes de reiniciar. */
  updateStart: (): Promise<UpdateStart> => ipcRenderer.invoke('update:start'),
  /** O botão "Procurar atualização" (o resultado também chega por onUpdateState). */
  updateCheck: (): Promise<UpdateState> => ipcRenderer.invoke('update:check'),
  /** Reinicia para instalar a versão pronta (grava o projeto antes). */
  updateInstall: (): Promise<boolean> => ipcRenderer.invoke('update:install'),
  /** O que, no processo principal, um reinício interromperia agora (null: nada). */
  updateBusy: (): Promise<string | null> => ipcRenderer.invoke('update:busy'),
  onUpdateState: (fn: (s: UpdateState) => void) => {
    const h = (_e: unknown, s: UpdateState) => fn(s);
    ipcRenderer.on('update:state', h);
    return () => {
      ipcRenderer.removeListener('update:state', h);
    };
  },
  bridgeRespond: (id: number, result: unknown) => ipcRenderer.send('bridge:response', { id, result }),

  // ---------- página Mídia e Baixar ----------
  downloadStatus: (): Promise<ToolStatus & { defaultDir: string }> => ipcRenderer.invoke('download:status'),
  /** Instala o baixador (na primeira vez) ou procura versão nova dele. */
  downloadUpdate: (): Promise<{ ok: true; version: string | null; changed?: boolean } | { error: string }> => ipcRenderer.invoke('download:update'),
  downloadAnalyze: (
    url: string,
    cookies: CookieBrowser | null,
  ): Promise<{ ok: true; info: VideoInfo; analysisId: string | null; thumb: string | null; login?: CookieBrowser | null } | { error: string; update?: boolean }> =>
    ipcRenderer.invoke('download:analyze', { url, cookies }),
  downloadStart: (o: {
    id: string;
    url: string;
    analysisId: string | null;
    mode: DownloadMode;
    res: number | null;
    dest: string;
    cookies: CookieBrowser | null;
    site: string;
    /** Só este pedaço (segundos); null = o vídeo inteiro. */
    section: Section | null;
  }): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('download:start', o),
  downloadCancel: (id: string): Promise<void> => ipcRenderer.invoke('download:cancel', id),
  /** Apaga os pedaços guardados de um download com erro (o item saiu da lista). */
  downloadDiscard: (id: string): Promise<void> => ipcRenderer.invoke('download:discard', id),
  downloadChooseFolder: (current?: string): Promise<string | null> => ipcRenderer.invoke('download:chooseFolder', current),
  readClipboardText: (): Promise<string> => ipcRenderer.invoke('clipboard:readText'),

  // ---------- fotos da internet (chat da IA) ----------
  photosSearch: (o: {
    query: string;
    orientation?: 'horizontal' | 'vertical' | 'quadrada';
    perPage?: number;
    pexelsKey?: string;
    category?: 'photograph';
  }): Promise<import('../main/photos').PhotoSearchResult | { error: string }> => ipcRenderer.invoke('photos:search', o),
  inspectStockPhotos: (photoIds: string[]): Promise<import('../main/photos').PhotoInspectResult | { error: string }> =>
    ipcRenderer.invoke('photos:inspect', photoIds),
  photosDownload: (photoId: string): Promise<{ path: string; name: string; photo: Record<string, unknown> } | { error: string }> =>
    ipcRenderer.invoke('photos:download', photoId),
  // ---------- sons prontos, sons da internet e batidas ----------
  /** Compara dois vídeos quadro a quadro (src/main/compareVideos.ts). `opts`: onde o primeiro começa no segundo, o trecho e se é de perto. */
  videosCompare: (a: import('../main/compareVideos').CompareInput, b: import('../main/compareVideos').CompareInput, fps: number, opts?: import('../main/compareVideos').CompareOptions): Promise<(import('../core/compareVideos').VideoComparison & { error?: undefined }) | { error: string }> =>
    ipcRenderer.invoke('videos:compare', a, b, fps, opts),
  onCompareProgress: (fn: (u: number) => void) => {
    const h = (_e: unknown, u: number) => fn(u);
    ipcRenderer.on('videos:compare:progress', h);
    return () => ipcRenderer.removeListener('videos:compare:progress', h);
  },
  // ---------- gravar a tela (src/main/screenRecord.ts) ----------
  screenSources: (): Promise<import('../main/screenRecord').ScreenSource[] | { error: string }> => ipcRenderer.invoke('screen:sources'),
  /** A tela que o próximo getDisplayMedia vai receber. */
  screenChoose: (id: string, sound: boolean): Promise<{ error?: string }> => ipcRenderer.invoke('screen:choose', id, sound),
  screenStart: (): Promise<{ error?: string }> => ipcRenderer.invoke('screen:start'),
  screenChunk: (data: Uint8Array): Promise<boolean> => ipcRenderer.invoke('screen:chunk', data),
  screenFinish: (fps: number): Promise<{ path: string } | { error: string }> => ipcRenderer.invoke('screen:finish', fps),
  screenCancel: (): Promise<void> => ipcRenderer.invoke('screen:cancel'),
  onScreenStop: (fn: () => void) => {
    const h = () => fn();
    ipcRenderer.on('screen:stop', h);
    return () => ipcRenderer.removeListener('screen:stop', h);
  },
  /** Um som pronto (src/core/audio/sounds.ts) como arquivo WAV na pasta Música/Diretor. */
  soundReady: (id: string): Promise<import('../main/sounds').SoundFile | { error: string }> => ipcRenderer.invoke('sounds:ready', id),
  soundsSearch: (o: { query: string; kind?: import('../core/stockSounds').StockSoundKind }): Promise<{ sounds: import('../core/stockSounds').SoundResult[] } | { error: string }> => ipcRenderer.invoke('sounds:search', o),
  soundsMine: (): Promise<import('../core/mySounds').MySound[]> => ipcRenderer.invoke('sounds:mine'),
  soundsMineAdd: (o: { path: string; name?: string; credit?: string }): Promise<{ sound: import('../core/mySounds').MySound; already?: true } | { error: string }> => ipcRenderer.invoke('sounds:mineAdd', o),
  soundsMinePick: (): Promise<string[]> => ipcRenderer.invoke('sounds:minePick'),
  soundsMineRename: (id: string, name: string): Promise<import('../core/mySounds').MySound[] | { error: string }> => ipcRenderer.invoke('sounds:mineRename', id, name),
  soundsMineKind: (id: string, kind: import('../core/mySounds').MySoundKind): Promise<import('../core/mySounds').MySound[] | { error: string }> => ipcRenderer.invoke('sounds:mineKind', id, kind),
  soundsMineRemove: (id: string): Promise<import('../core/mySounds').MySound[] | { error: string }> => ipcRenderer.invoke('sounds:mineRemove', id),
  soundDownload: (id: string): Promise<import('../main/sounds').SoundFile | { error: string }> => ipcRenderer.invoke('sounds:download', id),
  /** O andamento e o tempo de cada batida (s do arquivo); null: sem batida clara. */
  /** Onde começa cada palavra, pelo som (s do arquivo). */
  findWords: (path: string): Promise<number[] | { error: string }> => ipcRenderer.invoke('beats:words', path),
  /** Quanto de cada lado do quadro é faixa preta gravada no arquivo, em cada instante (null: quadro escuro demais). */
  readBars: (path: string, width: number, height: number, times: number[]): Promise<(import('../core/bars').Bars | null)[]> => ipcRenderer.invoke('bars:read', path, width, height, times),
  findBeats: (path: string): Promise<import('../core/beats').Beats | null | { error: string }> => ipcRenderer.invoke('beats:find', path),
  onDownloadEvent: (fn: (msg: { id: string; ev: DownloadEvent }) => void) => {
    const h = (_e: unknown, msg: { id: string; ev: DownloadEvent }) => fn(msg);
    ipcRenderer.on('download:event', h);
    return () => ipcRenderer.removeListener('download:event', h);
  },
  onDownloadTool: (fn: (s: ToolStatus) => void) => {
    const h = (_e: unknown, s: ToolStatus) => fn(s);
    ipcRenderer.on('download:tool', h);
    return () => ipcRenderer.removeListener('download:tool', h);
  },

  // ---------- espaço do cache (src/main/cacheSpace.ts) ----------
  cacheInfo: (): Promise<import('../main/cacheSpace').CacheInfo> => ipcRenderer.invoke('cache:info'),
  cacheClean: (mode: 'orphans' | 'all'): Promise<{ freed: number; info: import('../main/cacheSpace').CacheInfo } | { error: string }> => ipcRenderer.invoke('cache:clean', mode),
  cacheSetLimit: (gb: number | null): Promise<import('../main/cacheSpace').CacheInfo> => ipcRenderer.invoke('cache:setLimit', gb),

  // ---------- prévia leve ----------
  /** Pede os proxies destes vídeos (os que faltam entram na fila) e devolve a situação de cada um. */
  proxyEnsure: (paths: string[]): Promise<ProxyStatus[]> => ipcRenderer.invoke('proxy:ensure', paths),
  onProxyEvent: (fn: (s: ProxyStatus) => void) => {
    const h = (_e: unknown, s: ProxyStatus) => fn(s);
    ipcRenderer.on('proxy:event', h);
    return () => ipcRenderer.removeListener('proxy:event', h);
  },

  // ---------- tela Áudio ----------
  /** Pede a forma de onda destes vídeos (as que faltam entram na fila) e devolve a situação de cada um. */
  audioEnsure: (paths: string[]): Promise<WaveStatus[]> => ipcRenderer.invoke('audio:ensure', paths),
  /** Os picos da forma de onda (pares mínimo/máximo, int8), ou null. */
  audioPeaks: (path: string): Promise<Uint8Array | null> => ipcRenderer.invoke('audio:peaks', path),
  /** O arquivo do som decodificado (PCM) de um vídeo pronto, que o motor de áudio da prévia lê. */
  audioPcmFile: (path: string, chain?: string | null, range?: [number, number] | null): Promise<{ file: string | null; pending: boolean; partial?: boolean } | null> =>
    ipcRenderer.invoke('audio:pcmUrl', path, chain ?? null, range ?? null),
  /** Respirações e pausas de um vídeo (segundos do arquivo). */
  /** "Ouvir" um efeito de som: um pedacinho do arquivo (segundos do arquivo) pela cadeia, na hora. */
  audioFxSample: (path: string, from: number, dur: number, chain: string): Promise<{ pcm?: Uint8Array | null; error?: string }> =>
    ipcRenderer.invoke('audio:fxSample', path, from, dur, chain),
  audioAnalyze: (path: string): Promise<import('../core/audio/breaths').AudioAnalysis | { error: string }> => ipcRenderer.invoke('audio:analyze', path),
  /** Andamento da Voz recomendada (o som processado de cada vídeo). */
  onAudioFx: (cb: (list: { source: string; path: string; state: string }[]) => void) => {
    const h = (_e: unknown, list: { source: string; path: string; state: string }[]) => cb(list);
    ipcRenderer.on('audio:fx', h);
    return () => ipcRenderer.removeListener('audio:fx', h);
  },
  onAudioEvent: (fn: (s: WaveStatus) => void) => {
    const h = (_e: unknown, s: WaveStatus) => fn(s);
    ipcRenderer.on('audio:event', h);
    return () => ipcRenderer.removeListener('audio:event', h);
  },

  // ---------- rastreio (máscara e camadas seguindo um objeto) ----------
  /** Rastreia uma região do vídeo (no processo principal, um quadro por vez); o andamento chega por onTrackProgress. */
  trackStart: (id: string, req: import('../main/tracker').TrackRequest): Promise<import('../main/tracker').TrackResult | { error: string } | { cancelled: true }> =>
    ipcRenderer.invoke('track:start', id, req),
  trackCancel: (id: string): Promise<boolean> => ipcRenderer.invoke('track:cancel', id),
  /** Segue a borda da máscara quadro a quadro (no processo principal); o andamento chega por onEdgeProgress. */
  edgeStart: (id: string, req: import('../main/edgeTracker').EdgeRequest): Promise<import('../main/edgeTracker').EdgeResult | { error: string } | { cancelled: true }> =>
    ipcRenderer.invoke('edge:start', id, req),
  edgeCancel: (id: string): Promise<boolean> => ipcRenderer.invoke('edge:cancel', id),
  onEdgeProgress: (fn: (p: { id: string; done: number }) => void) => {
    const h = (_e: unknown, p: { id: string; done: number }) => fn(p);
    ipcRenderer.on('edge:progress', h);
    return () => ipcRenderer.removeListener('edge:progress', h);
  },
  onTrackProgress: (fn: (p: { id: string; done: number }) => void) => {
    const h = (_e: unknown, p: { id: string; done: number }) => fn(p);
    ipcRenderer.on('track:progress', h);
    return () => ipcRenderer.removeListener('track:progress', h);
  },

  /** Acha o 3D de um objeto do vídeo (num processo à parte); o andamento chega por onSolveProgress. */
  solveStart: (id: string, req: import('../main/solver').SolveRequest): Promise<import('../main/solver').SolveResult | { error: string } | { cancelled: true }> =>
    ipcRenderer.invoke('solve:start', id, req),
  solveCancel: (id: string): Promise<boolean> => ipcRenderer.invoke('solve:cancel', id),
  onSolveProgress: (fn: (p: { id: string; done: number }) => void) => {
    const h = (_e: unknown, p: { id: string; done: number }) => fn(p);
    ipcRenderer.on('solve:progress', h);
    return () => ipcRenderer.removeListener('solve:progress', h);
  },

  // ---------- apagar do vídeo (riscos e manchas) ----------
  /** O pedaço refeito de uma área (src/core/erase.ts sabe abrir), pronto ou feito agora. */
  eraseMake: (id: string, path: string, item: import('../core/erase').EraseItem): Promise<Uint8Array | { error: string } | { cancelled: true }> => ipcRenderer.invoke('erase:make', id, path, item),
  /** Os riscos que piscam num trecho do arquivo (s). */
  eraseFlashes: (id: string, path: string, from: number, to: number): Promise<{ fps: number; phase: number; flashes: import('../core/erase').Flash[] } | { error: string } | { cancelled: true }> => ipcRenderer.invoke('erase:flashes', id, path, from, to),
  eraseCancel: (id: string): Promise<boolean> => ipcRenderer.invoke('erase:cancel', id),
  onEraseProgress: (fn: (e: { id: string; done: number }) => void) => {
    const h = (_e: unknown, e: { id: string; done: number }) => fn(e);
    ipcRenderer.on('erase:progress', h);
    return () => ipcRenderer.removeListener('erase:progress', h);
  },

  // ---------- recorte automático da pessoa ----------
  /** Os blocos do recorte que já existem e os quadros por segundo do original. */
  cutoutInfo: (path: string): Promise<import('../main/cutouts').CutoutInfo | { error: string }> => ipcRenderer.invoke('cutout:info', path),
  /** O arquivo de um bloco (src/core/cutout.ts sabe abrir). */
  cutoutRead: (path: string, block: string): Promise<Uint8Array | null> => ipcRenderer.invoke('cutout:read', path, block),
  /** Recorta os blocos pedidos (baixa a IA na primeira vez); o andamento chega por onCutout. */
  cutoutRun: (path: string, blocks: string[]): Promise<{ ok: true } | { error: string } | { cancelled: true }> => ipcRenderer.invoke('cutout:run', path, blocks),
  cutoutCancel: (): Promise<void> => ipcRenderer.invoke('cutout:cancel'),
  onCutout: (fn: (e: import('../main/cutouts').CutoutEvent) => void) => {
    const h = (_e: unknown, e: import('../main/cutouts').CutoutEvent) => fn(e);
    ipcRenderer.on('cutout:event', h);
    return () => ipcRenderer.removeListener('cutout:event', h);
  },

  // ---------- o Diretor no celular ----------
  phoneInfo: (): Promise<PhoneInfo> => ipcRenderer.invoke('phone:info'),
  /** Liga a conta Cloudflare (token colado pela pessoa). `accounts`: há mais de uma, falta escolher. */
  phoneConnect: (token: string, accountId?: string): Promise<{ ok: true } | { accounts: { id: string; name: string }[] } | { error: string; fix?: 'token' | 'r2' }> => ipcRenderer.invoke('phone:connect', token, accountId),
  /** O endereço do QR code: vale uma vez, por 10 minutos. */
  phonePair: (): Promise<{ url: string; until: number } | { error: string }> => ipcRenderer.invoke('phone:pair'),
  phonePhones: (): Promise<PhoneInfo> => ipcRenderer.invoke('phone:phones'),
  phoneForget: (): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:forget'),
  phoneOff: (): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:off'),
  phoneAlone: (on: boolean): Promise<PhoneInfo> => ipcRenderer.invoke('phone:alone', on),
  /** "Mudanças da IA": aceitar tudo (true) ou esperar o ok; `at`: quando a pessoa mudou. */
  phoneDirect: (on: boolean, at: number): Promise<PhoneInfo> => ipcRenderer.invoke('phone:direct', on, at),
  phoneAsk: (project: string): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:ask', project),
  phoneAnswer: (project: string, yes: boolean): Promise<{ ok: true; task?: string } | { error: string }> => ipcRenderer.invoke('phone:answer', project, yes),
  phonePlan: (project: string, items?: import('../shared/phone').PhonePlan['items']): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:plan', project, items),
  phoneShot: (task: string, jpg: Uint8Array, at: number): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:shot', task, jpg, at),
  phoneAuto: (project: string): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:auto', project),
  phoneMaterial: (task: string): Promise<{ paths: string[]; missing: string[] } | { error: string }> => ipcRenderer.invoke('phone:material', task),
  phoneCreated: (task: string, project: string, next: 'edit' | 'video' | null, note: string): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:created', task, project, next, note),
  phoneCancel: (id: string): Promise<{ ok: true }> => ipcRenderer.invoke('phone:cancel', id),
  phoneStep: (id: string, patch: Partial<Pick<PhoneJob, 'step' | 'percent' | 'from' | 'version' | 'retryAt' | 'answers' | 'note' | 'log'>>): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:step', id, patch),
  /** Guarda o projeto como a versão de agora (igual à de agora: devolve o mesmo número; `refresh: false` não mexe na cópia dela). */
  phoneKeep: (project: string, json: unknown, label: string, refresh = true): Promise<{ n: number; isNew: boolean } | { error: string }> => ipcRenderer.invoke('phone:keep', project, json, label, refresh),
  /** Uma versão guardada (0: o projeto como está no arquivo). */
  phoneVersion: (project: string, n: number): Promise<unknown> => ipcRenderer.invoke('phone:version', project, n),
  phoneCurrent: (project: string, n: number): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:current', project, n),
  phoneHasVideo: (project: string, n: number): Promise<boolean> => ipcRenderer.invoke('phone:hasVideo', project, n),
  /** Onde exportar o vídeo leve; `phoneSend` manda esse arquivo para a caixa. */
  phoneTemp: (sound = false): Promise<string> => ipcRenderer.invoke('phone:temp', sound),
  /** Só o som mudou: o vídeo leve da versão `n` com o som exportado em phoneTemp(true) fica pronto para o phoneSend. */
  phoneSound: (project: string, n: number): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:sound', project, n),
  phoneSend: (project: string, n: number): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:send', project, n),
  /** Uma capa que está no celular, com o jeito como foi montada. */
  phoneCover: (project: string, id: string): Promise<import('../shared/phone').PhoneCover | { error: string }> => ipcRenderer.invoke('phone:cover', project, id),
  /** Manda capas prontas (o JPG e a miniatura) para o celular. */
  phoneCovers: (project: string, made: { cover: import('../shared/phone').PhoneCover; big: Uint8Array; small: Uint8Array }[]): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:covers', project, made),
  /** Manda o vídeo em alta qualidade (exportado em phoneTemp) do pedido `id`, da versão `n`. */
  phoneFinal: (id: string, n: number): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:final', id, n),
  /** Põe na fila o vídeo leve do projeto, com um recado, e dá as marcações dele por atendidas. */
  phoneShow: (project: string, note: string): Promise<{ ok: true } | { error: string }> => ipcRenderer.invoke('phone:show', project, note),
  onPhone: (fn: (i: PhoneInfo) => void) => {
    const h = (_e: unknown, i: PhoneInfo) => fn(i);
    ipcRenderer.on('phone:changed', h);
    return () => ipcRenderer.removeListener('phone:changed', h);
  },

  // ---------- vídeo de referência (receita para a IA) ----------
  /** Mede o vídeo inteiro (ritmo dos cortes, transições, movimento, cor, batida) no processo principal. */
  referenceAnalyze: (req: import('../main/referenceAnalyzer').ReferenceRequest): Promise<import('../core/referenceAnalysis').ReferenceAnalysis | { error: string }> =>
    ipcRenderer.invoke('reference:analyze', req),
};

export type DiretorApi = typeof api;
contextBridge.exposeInMainWorld('diretor', api);
