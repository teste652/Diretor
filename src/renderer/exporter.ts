import { type AudioFormat, exportDuration, frameCount, type LoudnessMeasure, loudnessToApply, rangeFrameCount, type VolumeMode, volumeWarning } from '../core/export';
import { type ExportLook, nearLook } from '../core/exportRange';
import { type ExportContent, fitTransform, type FramePlace } from '../core/exportSettings';
import type { MediaItem, Project, VideoClip } from '../core/model';
import { unreadVideos } from '../core/forgotten';
import { renderFrame, videosToShow } from '../core/render';
import { canvasLoss, checkCanvases } from '../core/lostCanvases';
import { VideoPool, preflight, seekExact } from './video';
import { colorize } from './colorPass';
import { transition } from './transitionPass';
import { effect } from './effectPass';
import { scene3d, sure3d } from './scene3dPass';
import { cutouts } from './cutouts';
import { erases } from './erases';
import { fileWatch } from './fileWatch';
import { imageGetter, imagePool, previewImageGetter } from './images';
import { fontsPoint, fontsReady } from './fonts';
import { ExportVideos } from './exportVideos';
import { ExportTimer } from './exportTimer';
import { framesAgree, hasPicture, isRealGpu, READER_MATCH_LIMIT } from '../core/exportSurface';
import { rgbaToNv12 } from '../core/nv12';
import { FRAMES_AHEAD, Nv12Reader } from './nv12Pass';
import { ExportProbe, isProbeFrame } from '../core/exportProbe';
import { waitGpu, watchNatives } from './exportNatives';
import { frameWork } from '../core/exportWork';
import { orCancel, PrepCancelled, PrepStalled, prepStep } from '../core/prepWatch';
import { missingOriginalNote } from './proxies';

/** Quadro do preparo da prévia que passa disto prende a tela a ponto de se notar. */
const SLOW_FRAME_MS = 100;
/** No registro, os tempos por segundo do vídeo viram no máximo tantos trechos (a linha de um vídeo longo tem de caber). */
const LOG_SPANS = 90;

/** O trabalho acumulado dos quadros (ver frameWork). null: não deu para contar, e a previsão conta os quadros iguais. */
function workOf(project: Project, fps: number, total: number, from: number, k: number, trail: boolean): Float64Array | null {
  try {
    const w = frameWork(project, fps, total, from, k, trail);
    return w[total] > 0 ? w : null;
  } catch {
    return null;
  }
}

export interface ExportProgress {
  frame: number;
  total: number;
  /** Conferindo os vídeos, medindo o volume, gerando os quadros, finalizando o MP4 ou gravando o som (Só o áudio). */
  phase?: 'checking' | 'measuring' | 'frames' | 'finishing' | 'audio';
  /** Parte do trabalho dos quadros já feita (0 a 1), contando que uns quadros pesam mais que outros. */
  work?: number;
}

/** O vídeo que sai (tela Exportar). Sem: o tamanho e o fps do projeto, em qualidade constante, como antes. */
export interface ExportOutput {
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  audioBitrate: number;
  /** Quadros entre os pontos de parada (o vídeo do celular: perto um do outro, para arrastar sem engasgar). */
  gop?: number;
  quickSync: boolean;
  /** Volume: como está, Confortável (−12 LUFS, sobe no máximo 14 dB) ou Redes sociais (−9 LUFS). */
  volume: VolumeMode;
  /** Vídeo e áudio (padrão), só o vídeo (MP4 sem som) ou só o áudio (MP3 ou WAV). */
  content?: ExportContent;
  audioFormat?: AudioFormat;
  /** Rascunho rápido: sem o Rastro ao andar (o tamanho e o fps menores já vêm em width, height e fps). */
  draft?: boolean;
  /** Onde o quadro fica quando a proporção é outra (sem isto, no meio). */
  place?: FramePlace;
  /** Fundo transparente (um .mov, sem som): onde não há camada, não sai preto. */
  alpha?: boolean;
}

/** Em que quadros a exportação confere se a placa está ocupada demais para o Quick Sync (depois de 5 e de 25 s a 60 fps). */
const GPU_BUSY_CHECKS = [300, 1500];
/** Espera média pela placa, por quadro, a partir da qual o codificador vai para o processador. */
const GPU_BUSY_READ_MS = 35;
/** Para os testes: desliga a troca, ou (`test`) faz a troca acontecer nesse quadro da primeira tentativa, com qualquer codificador. */
export const gpuBusyCheck: { off: boolean; test: number | null } = { off: false, test: null };

export type ExportResult = {
  ok: boolean;
  outPath?: string;
  error?: string;
  warning?: string;
  cancelled?: boolean;
  /** Quem codificou: o Quick Sync ou o processador (x264). */
  encoder?: 'x264' | 'qsv';
  /** O Quick Sync falhou e o vídeo foi refeito pelo x264. */
  fellBack?: boolean;
  /** A placa de vídeo estava ocupada com o desenho: a exportação recomeça com o codificador no processador. */
  gpuBusy?: { frames: number; readMs: number };
  /** Quadros e segundos gastos neles (para estimar a próxima exportação). */
  frames?: number;
  seconds?: number;
};

/** `paused`: o vídeo espera no quadro em que está, e continua dele. */
export interface ExportSignal {
  cancelled: boolean;
  paused?: boolean;
}

/**
 * Exportação em andamento. O botão Cancelar age em qualquer fase: conferência dos
 * vídeos, medida do volume, quadros e finalização. `jobId` só existe depois de escolhido o arquivo.
 */
let current: { jobId: number | null; scanId: number | null; signal: ExportSignal; abort: AbortController; cache: boolean } | null = null;
let scanSeq = 0;

/** Há um ffmpeg gravando um vídeo (fechar a janela agora cancelaria a exportação). O cache de render não conta. */
export function isExporting(): boolean {
  return current?.jobId != null && !current.cache;
}

/** O ffmpeg está ocupado com uma exportação ou um trecho do cache de render. */
export function exporterBusy(): 'export' | 'cache' | null {
  return current ? (current.cache ? 'cache' : 'export') : null;
}

/** Trecho do cache de render da prévia: só [start, end), num arquivo da pasta dos proxies. */
export interface CacheTarget {
  key: string;
  range: { start: number; end: number };
  /** O arquivo que a prévia abre para cada vídeo (o proxy, quando pronto). */
  resolve: (m: MediaItem) => string;
  /**
   * Chamado antes de cada quadro: uma promessa segura o preparo até ela resolver (a pessoa deu play ou voltou a
   * editar; os quadros são desenhados nesta mesma janela). null: segue.
   */
  hold?: (lastFrameMs: number) => Promise<void> | null;
}

export async function cancelExport(): Promise<void> {
  const job = current;
  if (!job) return;
  job.signal.cancelled = true;
  job.abort.abort();
  if (job.scanId != null) await window.diretor?.exportLoudnessCancel(job.scanId);
  if (job.jobId != null) await window.diretor?.exportCancel(job.jobId);
}

/** Quanto se espera o preparo de um trecho parar antes de seguir sem ele. */
const CACHE_STOP_MS = 5_000;

/**
 * Para o preparo de um trecho, se há um. Ele costuma parar no quadro em que está; preso numa espera do Chromium (um
 * vídeo que não responde com a janela escondida), fica para trás: já está cancelado, termina sozinho quando a espera
 * dele acabar, e não segura a exportação. Volta antes se `signal` for cancelado.
 */
export async function stopCacheJob(signal?: { cancelled: boolean }): Promise<void> {
  const job = current;
  if (!job?.cache) return;
  void cancelExport().catch(() => undefined);
  const until = performance.now() + CACHE_STOP_MS;
  while (current === job && !signal?.cancelled && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 25));
  if (current === job && !signal?.cancelled) current = null;
}

/**
 * Exporta usando o mesmo renderFrame da prévia. Cada quadro: posiciona os
 * vídeos no tempo exato, compõe no canvas (no tamanho da saída, com faixas pretas
 * se a proporção for outra) e envia o RGBA para o ffmpeg. Com o Quick Sync, se ele
 * falhar, refaz uma vez pelo processador. Só um trecho: `project` é a cópia cortada (som e duração) e `look`, de onde
 * sai a imagem.
 */
export async function exportProject(
  project: Project,
  opts: { outPath?: string; onProgress?: (p: ExportProgress) => void; signal?: ExportSignal; output?: ExportOutput; cache?: CacheTarget; look?: ExportLook } = {},
): Promise<ExportResult> {
  const api = window.diretor;
  if (!api) return { ok: false, error: 'Exportação disponível apenas no aplicativo.' };
  if (project.clips.length === 0) return { ok: false, error: 'O projeto está vazio.' };
  // O cache automático usa o mesmo exportador; uma exportação pedida pela pessoa tem prioridade.
  const signal: ExportSignal = opts.signal ?? { cancelled: false };
  if (current?.cache && !opts.cache) await stopCacheJob(signal);
  if (signal.cancelled) return { ok: false, cancelled: true };
  if (current) return { ok: false, error: 'Já há uma exportação em andamento.' };
  const me = { jobId: null as number | null, scanId: null as number | null, signal, abort: new AbortController(), cache: !!opts.cache };
  current = me;
  const cancelled: ExportResult = { ok: false, cancelled: true };
  const pool = new VideoPool(() => undefined, false, undefined, opts.cache?.resolve);
  const out = opts.output;
  const progress = opts.onProgress;
  // Só o áudio: sem quadros (nem vídeos para abrir no Chromium, imagens ou fontes); o som sai direto no processo principal.
  const audioOnly = out?.content === 'audio' && !opts.cache;
  let look = opts.look;
  // Cada espera de antes do primeiro quadro solta na hora ao cancelar e desiste (dizendo onde parou) sem andar por 60 s.
  const abort = me.abort.signal;
  let opening: string | undefined;
  const onFile = (path: string) => void (opening = path);
  const atFile = () => ({ mark: opening ?? '', file: opening });
  // Janela minimizada ou escondida: sem isto, o Chromium segura os temporizadores já nesta parte.
  if (!opts.cache) api.exportPreparing?.(true);
  try {
    if (!opts.cache) {
      // Um arquivo da Mídia trocado por outro com o mesmo nome entra no vídeo como está agora.
      progress?.({ frame: 0, total: 1, phase: 'checking' });
      const sync = (p: Project) => prepStep('conferir os arquivos da Mídia', abort, () => fileWatch.sync(p), fileWatch.point);
      project = await sync(project);
      if (look) look = { ...look, project: await sync(look.project) };
      if (signal.cancelled) return cancelled;
    }
    if (!audioOnly) {
      // Antes de pedir o arquivo de saída: todos os vídeos abrem? (Cancelar aqui não abre a janela de salvar.)
      progress?.({ frame: 0, total: 1, phase: 'checking' });
      const seen = look ? nearLook(look, exportDuration(project)) : project;
      const bad = await prepStep('abrir os vídeos', abort, () => preflight(pool, seen, abort, onFile), atFile);
      if (signal.cancelled) return cancelled;
      if (bad.length) return { ok: false, error: `Não consegui abrir estes vídeos:\n${bad.join('\n')}${missingOriginalNote(seen)}` };
      opening = undefined;
      const badImages = await prepStep('abrir as imagens', abort, () => imagePool.ready(seen, abort, onFile), atFile);
      if (signal.cancelled) return cancelled;
      // As fontes embutidas prontas antes do primeiro quadro (o MP4 nunca sai com a fonte de reserva).
      await prepStep('abrir as fontes', abort, fontsReady, fontsPoint);
      if (signal.cancelled) return cancelled;
      if (badImages.length) return { ok: false, error: `Não consegui abrir estas imagens:\n${badImages.join('\n')}` };
      // O recorte automático da pessoa pronto no projeto todo (o vídeo nunca sai com o texto na frente dela por engano).
      const badCuts = await prepStep('recortar a pessoa', abort, () => cutouts.ready(seen, abort), cutouts.point);
      if (signal.cancelled) return cancelled;
      if (badCuts.length) return { ok: false, error: `Não consegui recortar a pessoa:\n${badCuts.join('\n')}` };
      // Os riscos apagados refeitos (o vídeo nunca sai com eles de volta).
      const badErases = await prepStep('apagar do vídeo', abort, () => erases.ready(seen, abort), erases.point);
      if (signal.cancelled) return cancelled;
      if (badErases.length) return { ok: false, error: badErases.join('\n') };
    }
    const fps = out?.fps ?? project.settings.fps;
    // Volume: mede o som antes (primeira passada) e a exportação aplica um ganho só, com os picos segurados.
    // Só o vídeo sai sem som: nada a medir.
    const mode: VolumeMode = out && out.content !== 'video' ? out.volume : 'original';
    let loudness: LoudnessMeasure | null = null;
    let loudWarning: string | undefined;
    if (mode !== 'original') {
      progress?.({ frame: 0, total: 1, phase: 'measuring' });
      me.scanId = ++scanSeq;
      const r = await orCancel(api.exportLoudness(me.scanId, project, fps, mode), abort);
      me.scanId = null;
      if (signal.cancelled || 'cancelled' in r) return cancelled;
      if ('error' in r) loudWarning = `${r.error} ${audioOnly ? 'O áudio' : 'O vídeo'} saiu com o volume original.`;
      else {
        // Confortável: um som muito baixo sobe só 10 dB (o chiado de fundo não sobe muito).
        loudness = loudnessToApply(mode, r.measure);
        loudWarning = volumeWarning(mode, r.measure, audioOnly);
      }
    }
    if (audioOnly) {
      const res = await encodeAudioOnly(project, me, opts, loudness);
      if (res.ok && loudWarning) res.warning = [res.warning, loudWarning].filter(Boolean).join(' ');
      return res;
    }
    const attempt = (quickSync: boolean, swapped?: { frames: number; readMs: number }) => renderAndEncode(project, pool, me, { ...opts, look, output: out ? { ...out, quickSync } : undefined }, loudness, swapped);
    let res = await attempt(!!out?.quickSync);
    // A placa não dava conta do desenho e do Quick Sync juntos: recomeça com o codificador no processador.
    if (!res.ok && res.gpuBusy && !signal.cancelled) res = await attempt(false, res.gpuBusy);
    // O Quick Sync falhou (driver, placa ocupada): o vídeo sai pelo processador, sem a pessoa ter de fazer nada.
    if (!res.ok && !res.cancelled && res.encoder === 'qsv' && !signal.cancelled) {
      const first = res.error;
      res = await attempt(false);
      if (res.ok) {
        res.fellBack = true;
        res.warning = [res.warning, 'O Quick Sync falhou neste vídeo; ele foi exportado pelo processador (mais devagar).'].filter(Boolean).join(' ');
      } else if (res.error && first) res.error = `${res.error}\n(Antes, pelo Quick Sync: ${first})`;
    }
    if (res.ok && loudWarning) res.warning = [res.warning, loudWarning].filter(Boolean).join(' ');
    return res;
  } catch (e) {
    if (e instanceof PrepCancelled) return cancelled;
    if (!(e instanceof PrepStalled)) throw e;
    // Solta o que a etapa deixou rodando, para a próxima tentativa não esperar pelo mesmo.
    me.abort.abort();
    void api.exportLog?.(JSON.stringify({ kind: opts.cache ? 'trecho' : 'video', ok: false, parouEm: e.stage, arquivo: e.file ?? null, semAvancar: e.seconds }));
    return { ok: false, error: e.message };
  } finally {
    if (!opts.cache) api.exportPreparing?.(false);
    if (current === me) current = null;
    pool.dispose();
  }
}

/**
 * Começa a gravação no processo principal (que antes mistura o som, demorado num vídeo longo). Cancelar não espera por
 * isso: o que começar depois de cancelado é parado assim que responder.
 */
async function startJob(start: ReturnType<NonNullable<typeof window.diretor>['exportStart']>, abort: AbortSignal): ReturnType<NonNullable<typeof window.diretor>['exportStart']> {
  try {
    return await orCancel(start, abort);
  } catch (e) {
    if (e instanceof PrepCancelled) void start.then((s) => (s && 'jobId' in s ? window.diretor?.exportCancel(s.jobId) : undefined)).catch(() => undefined);
    throw e;
  }
}

/**
 * Só o áudio: o processo principal mistura o som (o mesmo motor da prévia) e o ffmpeg
 * grava o MP3 ou o WAV; aqui só se espera o fim (ou se cancela).
 */
async function encodeAudioOnly(
  project: Project,
  me: { jobId: number | null; signal: ExportSignal; abort: AbortController },
  opts: { outPath?: string; onProgress?: (p: ExportProgress) => void; output?: ExportOutput },
  loudness: LoudnessMeasure | null,
  swapped?: { frames: number; readMs: number },
): Promise<ExportResult> {
  const api = window.diretor!;
  const signal = me.signal;
  const cancelled: ExportResult = { ok: false, cancelled: true };
  const out = opts.output!;
  opts.onProgress?.({ frame: 0, total: 1, phase: 'audio' });
  const encode = {
    width: out.width,
    height: out.height,
    fps: out.fps,
    videoBitrate: 0,
    audioBitrate: out.audioBitrate,
    quickSync: false,
    loudness,
    content: 'audio' as const,
    audioFormat: out.audioFormat ?? 'mp3',
  };
  const started = await startJob(api.exportStart(project, opts.outPath, encode), me.abort.signal);
  if (!started) return cancelled;
  if ('error' in started) return { ok: false, error: started.error };
  const { jobId, outPath } = started;
  me.jobId = jobId;
  try {
    if (signal.cancelled) {
      await api.exportCancel(jobId);
      return cancelled;
    }
    const res = await api.exportFinish(jobId);
    if (res.ok) return { ok: true, outPath: res.outPath ?? outPath, warning: res.warning };
    if (res.cancelled || signal.cancelled) return cancelled;
    return { ok: false, error: res.error };
  } finally {
    me.jobId = null;
  }
}

/**
 * Onde o quadro da exportação é montado. Na placa de vídeo, o resultado de cada passe (cor, efeito, transição, 3D) e
 * cada camada montada à parte (máscara, neon, mistura) entram no quadro sem sair da placa, e o quadro pronto é lido
 * uma vez só. No processador (como era sempre, e como continua num computador sem placa), cada um deles tinha de ser
 * lido da placa antes de entrar no quadro: várias leituras por quadro, cada uma parando tudo até a placa terminar.
 * `willReadFrequently: false` (escrito, não deixado em branco) segura o canvas na placa: em branco, o Chromium passa o
 * canvas para o processador na segunda leitura.
 */
type ExportSurface = { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D; gpu: boolean };
function exportSurface(w: number, h: number, gpu: boolean): ExportSurface {
  const canvas = new OffscreenCanvas(w, h);
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: !gpu })!, gpu };
}

/** Quantos quadros antes de um vídeo entrar o ffmpeg dele é ligado (ver ExportVideos.preopen). */
const OPEN_AHEAD = 20;

let gpuName: string | null = null;
/** O nome da placa de vídeo, como o WebGL informa ('' se não há WebGL). */
function gpuRenderer(): string {
  if (gpuName !== null) return gpuName;
  gpuName = '';
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl');
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      gpuName = String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    /* sem WebGL: fica no processador */
  }
  return gpuName;
}

function hasRealGpu(): boolean {
  const forced = (window as { __diretorExportCanvas?: 'placa' | 'processador' }).__diretorExportCanvas;
  if (forced) return forced === 'placa';
  return isRealGpu(gpuRenderer());
}

/** A placa já desenhou certo um trecho do preparo da prévia nesta sessão. */
let cacheSurfaceSure = false;

/** Quadros em que a conferência da placa ainda procura um quadro com imagem (depois disso, fica como está). */
const SURFACE_CHECK_FRAMES = 120;

async function renderAndEncode(
  project: Project,
  pool: VideoPool,
  me: { jobId: number | null; signal: ExportSignal; abort: AbortController },
  opts: { outPath?: string; onProgress?: (p: ExportProgress) => void; output?: ExportOutput; cache?: CacheTarget; look?: ExportLook },
  loudness: LoudnessMeasure | null,
  swapped?: { frames: number; readMs: number },
): Promise<ExportResult> {
  const api = window.diretor!;
  const signal = me.signal;
  const cancelled: ExportResult = { ok: false, cancelled: true };
  const out = opts.output;
  /** O projeto desenhado (só um trecho: o inteiro, do começo do trecho em diante). */
  const view = opts.look?.project ?? project;
  // Os vídeos de cada instante, sem os escondidos que nada usa: esperar o quadro deles só atrasava os que aparecem.
  const unread = unreadVideos(view);
  const videosFor = (at: number) => videosToShow(view, at).filter((x) => !unread.has(x.clip.id));
  const { width: W, height: H } = project.settings;
  const outW = out?.width ?? W;
  const outH = out?.height ?? H;
  const fps = out?.fps ?? project.settings.fps;
  const encode = out
    ? { width: outW, height: outH, fps, videoBitrate: out.videoBitrate, audioBitrate: out.audioBitrate, ...(out.gop ? { gop: out.gop } : {}), quickSync: out.quickSync, loudness, content: out.content === 'video' ? ('video' as const) : ('both' as const), ...(out.alpha ? { alpha: true } : {}) }
    : undefined;
  const cache = opts.cache;
  const onGpu = hasRealGpu();
  // Na placa, ela mesma converte e lê o quadro pronto, enquanto os seguintes são desenhados. O ffmpeg é avisado de que
  // os quadros chegam em NV12, e continua assim até o fim (se a leitura falhar no meio, o processador converte).
  // Com transparência, o quadro vai inteiro em RGBA (o NV12 não tem lugar para ela).
  let reader = onGpu && !out?.alpha && !(window as { __diretorDirectRead?: boolean }).__diretorDirectRead ? Nv12Reader.open(outW, outH) : null;
  const nv12 = !!reader;
  const started = await startJob(api.exportStart(project, opts.outPath, encode, cache ? { key: cache.key, range: cache.range } : undefined, nv12 ? 'nv12' : 'rgba'), me.abort.signal).catch((e: unknown) => {
    reader?.dispose();
    throw e;
  });
  if (!started || 'error' in started) {
    reader?.dispose();
    return started ? { ok: false, error: started.error } : cancelled;
  }
  const { jobId, outPath, encoder } = started;
  me.jobId = jobId;
  if (signal.cancelled) {
    reader?.dispose();
    await api.exportCancel(jobId);
    return cancelled;
  }
  let surface = exportSurface(outW, outH, onGpu);
  /** O quadro na placa já foi conferido com o do processador (ou a exportação está no processador). */
  // O preparo da prévia confere uma vez por sessão: são muitos arquivos pequenos, e conferir desenha o quadro duas vezes.
  let surfaceChecked = !surface.gpu || (!!cache && cacheSurfaceSure);
  let surfaceNote: string | undefined;
  // Outro tamanho: o quadro do projeto é escalado; outra proporção, ele fica no meio com faixas pretas.
  const fit = fitTransform(W, H, outW, outH, out?.place);
  const fitted = outW !== W || outH !== H;
  const total = cache ? rangeFrameCount(cache.range, fps) : frameCount(project, fps);
  const from = cache?.range.start ?? opts.look?.start ?? 0;
  // Trecho renderizado (prévia leve): as imagens grandes vão como cópia leve, do tamanho do vídeo dele.
  const images = cache && fitted ? previewImageGetter(view, fit.scale) : imageGetter(view);
  // Quanto cada quadro pesa, para a previsão do tempo que falta (o preparo da prévia não mostra previsão).
  const work = cache ? null : workOf(view, fps, total, from, fit.scale, !out?.draft);
  const t0 = performance.now();
  // Os vídeos em sequência pelo ffmpeg (cada clipe confere o 1º quadro com o <video>; o que não bate é posicionado como antes).
  const videos = new ExportVideos(pool, cache?.resolve ?? ((m) => m.path), !(window as { __diretorSeekVideos?: boolean }).__diretorSeekVideos, surface.gpu);
  const timer = new ExportTimer(fps);
  // Em alguns quadros de amostra, o tempo de cada tipo de camada, para o registro dizer o que pesa.
  const probe = new ExportProbe();
  // O quadro anterior ainda indo para o ffmpeg enquanto este é desenhado (no máximo um de cada vez).
  let sending: Promise<boolean> | null = null;
  /** Quantos quadros já foram para o ffmpeg (o próximo a mandar é este). */
  let sent = 0;
  const send = async (bytes: Uint8Array): Promise<boolean> => {
    if (sending) {
      const accepted = await timer.timeAsync('encode', () => sending!);
      sending = null;
      // false = o ffmpeg parou (erro, falta de espaço...) ou o usuário cancelou.
      if (!accepted) return false;
    }
    sending = api.exportFrame(jobId, bytes);
    sent++;
    return true;
  };
  let readerLosses = 0;
  let readNote: string | undefined;
  const dropReader = (why: string) => {
    reader?.dispose();
    reader = null;
    readNote = why;
  };
  /** Busca os quadros que a placa já leu, na ordem, até sobrarem `keep` nela, e manda ao ffmpeg. */
  const collect = async (keep: number): Promise<'ok' | 'parou' | 'perdido'> => {
    while (reader && reader.pending > keep) {
      const r = reader;
      const bytes = await timer.timeAsync('read', () => r.pull());
      if (!bytes) return 'perdido';
      if (!(await send(bytes))) return 'parou';
    }
    return 'ok';
  };
  const FFMPEG_STOPPED = 'O ffmpeg parou antes do fim da exportação.';
  const stop = async (error: string): Promise<ExportResult> => {
    if (sending) await sending.catch(() => false);
    sending = null;
    if (signal.cancelled) {
      await api.exportCancel(jobId);
      return cancelled;
    }
    // Falhou no meio: para o ffmpeg sem gravar nada no destino.
    const res = await api.exportFinish(jobId, true);
    return { ok: false, encoder, error: res?.error ? `${error}\n${res.error}` : error };
  };
  // O 3D conta à parte no registro (é o que mais pesa num projeto com muitas camadas 3D).
  const timed3d: typeof scene3d = (...a) => timer.time('scene3d', () => scene3d(...a));
  try {
    // Quanto o último quadro do preparo demorou (ele trava a tela enquanto desenha: quadro pesado pede mais sossego).
    let lastMs = 0;
    for (let f = 0; f < total; f++) {
      // Depois de um quadro demorado, a vez é dos cliques e do mouse que ficaram esperando: só então olha se a pessoa mexeu.
      if (cache?.hold && lastMs > SLOW_FRAME_MS) await new Promise((r) => setTimeout(r, 0));
      for (let wait = cache?.hold?.(lastMs); wait && !signal.cancelled; wait = cache?.hold?.(lastMs)) await wait;
      while (signal.paused && !signal.cancelled) await new Promise((r) => setTimeout(r, 200));
      const began = performance.now();
      if (signal.cancelled) return await stop('Cancelado.');
      // O Quick Sync usa a mesma placa que desenha o quadro. Se a espera pela placa já é grande, os dois disputam e o
      // vídeo todo sai mais devagar: melhor recomeçar agora com o codificador no processador (medido num notebook com
      // Iris Xe, num vídeo de 9 minutos: 41 min 44 s com o Quick Sync, 28 min 46 s sem).
      const forced = gpuBusyCheck.test === f && !swapped && !cache;
      if (forced || (encoder === 'qsv' && !cache && surface.gpu && GPU_BUSY_CHECKS.includes(f) && total >= f * 4 && !gpuBusyCheck.off)) {
        const readMs = timer.total('read') / Math.max(1, f);
        if (forced || readMs >= GPU_BUSY_READ_MS) {
          const res = await stop('A placa de vídeo está ocupada com o desenho.');
          return res.cancelled ? res : { ...res, gpuBusy: { frames: f, readMs: Math.round(readMs * 10) / 10 } };
        }
      }
      const t = from + f / fps;
      timer.frame(t);
      // Os vídeos do quadro (os dois lados de uma transição também), cada um no seu ponto do arquivo.
      const shown = videosFor(t);
      // Os pedaços do quadro não tomam o elemento um do outro.
      const protect = new Set(shown.map((x) => x.clip.id));
      await timer.timeAsync('video', async () => {
        // Um clipe que entra agora abre sozinho (confere o primeiro quadro com o <video>); os que já estão abertos
        // pedem o quadro seguinte todos juntos: com dois ou mais vídeos no quadro, a espera de um não soma à do outro.
        const open = shown.filter((x) => videos.isOpen(x.clip.id));
        // O instante que cada vídeo vai pedir no quadro seguinte: já fica pedido, e chega enquanto este é desenhado.
        const next = new Map(f + 1 < total ? videosFor(from + (f + 1) / fps).map((x) => [x.clip.id, x.src] as const) : []);
        for (const { clip, src } of shown) if (!videos.isOpen(clip.id)) await videos.prepare(clip, view, src, protect, next.get(clip.id));
        await Promise.all(open.map(({ clip, src }) => videos.prepare(clip, view, src, protect, next.get(clip.id))));
        videos.release(protect);
        // E os vídeos que entram daqui a pouco começam a abrir agora.
        if (f + OPEN_AHEAD < total) for (const { clip, src } of videosFor(from + (f + OPEN_AHEAD) / fps)) videos.preopen(clip, view, src);
      });
      if (pool.failed.size) return await stop(`Um vídeo parou de abrir durante a exportação: ${[...pool.failed.keys()].join(', ')}`);
      await cutouts.open(view, t);
      await erases.open(view, t);
      const sample = isProbeFrame(f);
      // A placa falhou com quadros ainda nela: volta ao primeiro que não saiu (cada quadro é sempre desenhado igual).
      const rewind = () => {
        if (surface.ctx.isContextLost?.()) {
          dropReader('a placa reiniciou');
          surfaceNote = 'a placa reiniciou';
          cacheSurfaceSure = false;
          surface = exportSurface(outW, outH, false);
          surfaceChecked = true;
          videos.setGpu(false);
        } else {
          dropReader('a leitura pela placa falhou');
          if (++readerLosses <= 2) reader = Nv12Reader.open(outW, outH);
          // O quadro na placa pode ter ido junto sem ela ter avisado ainda: o próximo é conferido de novo.
          surfaceChecked = false;
          cacheSurfaceSure = false;
        }
        f = sent - 1;
      };
      // Busca o que a placa já leu antes de pedir o desenho deste quadro (depois, a busca esperaria a vez dele na placa).
      // No quadro de amostra ela termina todos os anteriores, senão o tempo deles entraria na conta deste.
      const before = await collect(sample ? 0 : FRAMES_AHEAD - 1);
      if (before === 'parou') return await stop(FFMPEG_STOPPED);
      if (before === 'perdido') {
        rewind();
        continue;
      }
      const draw = (on: ExportSurface, mark?: (kind: string, draws?: number) => void) =>
        renderFrame(on.ctx, view, t, {
          ...(mark ? { probe: mark } : {}),
          getVideoFrame: (c) => videos.frame(c) ?? pool.frame(c),
          getImage: images,
          colorize,
          transition,
          scene3d: timed3d,
          effect,
          ...(out?.draft ? { trail: false } : {}),
          ...(out?.alpha ? { clear: true } : {}),
          ...(fitted ? { scale: fit.scale, offset: { x: fit.x, y: fit.y } } : {}),
        });
      const paint = (on: ExportSurface) =>
        sure3d(
          () =>
            timer.time('render', () =>
              // Quadro de amostra: uma leitura de 1 ponto depois de cada coisa faz a placa terminar o que foi pedido, e
              // as partes do desenho (e as chamadas do Chromium que prendem o processador) são medidas uma a uma.
              sample
                ? probe.sample(
                    () => waitGpu(on.ctx),
                    (mark) => watchNatives(() => draw(on, mark)),
                    t,
                  )
                : draw(on),
            ),
          () => signal.cancelled,
        );
      const read = (on: ExportSurface) =>
        timer.time('read', () => {
          const began = performance.now();
          const px = on.ctx.getImageData(0, 0, outW, outH).data;
          // No quadro de amostra a placa já terminou tudo: o que sobra aqui é só trazer o quadro.
          if (sample) probe.read(performance.now() - began);
          return px;
        });
      const lossesBefore = canvasLoss.count;
      await paint(surface);
      if (signal.cancelled) return await stop('Cancelado.');
      checkCanvases();
      if (!surface.gpu && canvasLoss.count !== lossesBefore) {
        // A placa reiniciou enquanto este quadro era montado no processador: as imagens guardadas (máscaras, recortes)
        // podem ter entrado vazias. Já foram esquecidas; o mesmo quadro é montado de novo.
        if (surface.ctx.isContextLost?.()) surface = exportSurface(outW, outH, false);
        surfaceNote ??= 'a placa reiniciou';
        await paint(surface);
        if (signal.cancelled) return await stop('Cancelado.');
      }
      const progressed = () => {
        if (cache && surface.gpu && surfaceChecked && reader) cacheSurfaceSure = true;
        lastMs = performance.now() - began;
        opts.onProgress?.({ frame: f + 1, total, phase: f + 1 >= total ? 'finishing' : 'frames', ...(work ? { work: work[f + 1] / work[total] } : {}) });
      };
      if (reader && surfaceChecked) {
        const r0 = performance.now();
        const pushed = timer.time('read', () => reader!.push(surface.canvas)) && !surface.ctx.isContextLost?.();
        // Só no fim e no quadro de amostra há o que buscar já.
        const got = pushed ? await collect(sample || f + 1 >= total ? 0 : FRAMES_AHEAD) : 'perdido';
        if (got === 'parou') return await stop(FFMPEG_STOPPED);
        if (got === 'perdido') {
          rewind();
          continue;
        }
        if (sample) probe.read(performance.now() - r0);
        progressed();
        continue;
      }
      let data = read(surface);
      if (surface.gpu && (surface.ctx.isContextLost?.() || !surfaceChecked)) {
        // A placa reiniciou no meio (o quadro lido não vale), ou o quadro na placa ainda não foi conferido: o mesmo
        // quadro montado no processador. Se a placa falhou ou os dois não batem, o resto sai pelo processador.
        const lost = surface.ctx.isContextLost?.() ?? false;
        const cpu = exportSurface(outW, outH, false);
        await paint(cpu);
        if (signal.cancelled) return await stop('Cancelado.');
        const sure = read(cpu);
        if (lost || !framesAgree(data, sure)) {
          cacheSurfaceSure = false;
          surfaceNote = lost ? 'a placa reiniciou' : 'o quadro da placa não bateu com o do processador';
          surface = cpu;
          videos.setGpu(false);
          surfaceChecked = true;
          data = sure;
          if (reader) dropReader(surfaceNote);
        } else {
          if (hasPicture(sure) || f + 1 >= SURFACE_CHECK_FRAMES) surfaceChecked = true;
          // A leitura convertida pela placa tem de dar o mesmo que converter aqui o quadro lido do jeito comum.
          if (reader) {
            const quick = reader.push(surface.canvas) ? await reader.pull() : null;
            if (!quick || !framesAgree(quick, rgbaToNv12(data, outW, outH), READER_MATCH_LIMIT)) dropReader('a leitura pela placa não bateu com a comum');
          }
        }
      }
      if (!(await send(nv12 ? rgbaToNv12(data, outW, outH) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)))) return await stop(FFMPEG_STOPPED);
      progressed();
    }
    if (sending) {
      const accepted = await timer.timeAsync('encode', () => sending!);
      sending = null;
      if (!accepted) return await stop(FFMPEG_STOPPED);
    }
    // Os leitores de vídeo (ffmpeg) já não servem: fecha antes de esperar o arquivo final.
    await videos.dispose();
    const seconds = (performance.now() - t0) / 1000;
    if (signal.cancelled) return await stop('Cancelado.');
    const res = await api.exportFinish(jobId);
    // Vídeo longo: os tempos por segundo vão juntados (no máximo ~90 trechos), para a linha caber inteira no registro.
    const every = Math.ceil(total / fps / LOG_SPANS);
    void api.exportLog?.(
      timer.report({ ...(swapped ? { trocouCodificador: swapped } : {}), kind: cache ? 'trecho' : 'video', ok: res.ok, encoder, size: `${outW}x${outH}`, fps, frames: total, seconds, videos: videos.report(), quadro: surface.gpu ? 'placa' : 'processador', placa: gpuRenderer().slice(0, 80), amostra: probe.report(every), ...(surfaceNote ? { quadroNota: surfaceNote } : {}), leitura: reader ? 'adiantada' : 'direta', ...(readNote ? { leituraNota: readNote } : {}) }, every),
    );
    if (res.ok) return { ok: true, outPath: res.outPath ?? outPath, warning: res.warning, encoder, frames: total, seconds };
    // Cancelar enquanto o ffmpeg finaliza é cancelamento, não "Falha na exportação".
    if (res.cancelled || signal.cancelled) return cancelled;
    return { ok: false, encoder, error: res.error };
  } catch (e) {
    await api.exportCancel(jobId);
    return { ok: false, encoder, error: e instanceof Error ? e.message : String(e) };
  } finally {
    me.jobId = null;
    reader?.dispose();
    await videos.dispose();
  }
}

