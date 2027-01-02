import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, net, powerMonitor, powerSaveBlocker, protocol, screen, shell } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { constants as osConstants, setPriority } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { audioOnlyArgs, audioSources, hasAudio, buildFfmpegArgs, exportAudioFrames, fitLimiter, limiterScanArgs, type LoudnessMeasure, loudnessScanArgs, loudnessToApply, parseFfmpegProbe, parseLoudness, volumeMode } from '../core/export';
import { type SpeechMap, compileAudioPlan, duckPaths } from '../core/audio/plan';
import { mixFileArgs, mixToFfmpeg, type MixRun } from './audioMix';
import { candidateName } from '../core/exportSettings';
import { isRenderKey, renderFileName } from '../core/renderCache';
import type { Project } from '../core/model';
import type { Effort } from '../shared/aiModels';
import { editorTimeoutMs } from '../shared/bridgeTimeouts';
import { bridgeFilePath } from '../shared/paths';
import { AUDIO_EXTENSIONS, DRAWING_EXTENSIONS, IMAGE_EXTENSIONS, VIDEO_EXTENSIONS } from '../shared/mediaFiles';
import { zoomKeyAction } from '../shared/zoomKeys';
import { editorOwnsKey } from '../shared/menuKeys';
import { type AiImage, type AiKind, claudeArgs, claudeInput, codexArgs, codexConfiguredModel, codexDefaultModel, codexRuntime, findChatCodex, findCli, forgetChatSessions, runAssistant, type TerminalAction, terminalScript } from './assistant';
import { startBridge } from './bridge';
import { claudeConfigDirs, claudeDesktopRunning, connectClaude, type McpEntry, readClaudeConfigs, unpackedPath } from './claudeDesktop';
import { registerDownloader } from './downloader';
import { registerPhotos } from './photos';
import { registerSounds } from './sounds';
import { registerBars } from './bars';
import { registerBeats } from './beats';
import { registerCompareVideos } from './compareVideos';
import { registerScreenRecord } from './screenRecord';
import { checkImportFile, readNumbersFile } from './importFile';
import { registerUserFonts } from './userFonts';
import { detectQsv } from './encoders';
import { registerAudioCache } from './audioCache';
import { registerProxies } from './proxies';
import { registerCacheSpace } from './cacheSpace';
import { registerCutouts } from './cutouts';
import { registerSeparate } from './separate';
import { registerCover } from './cover';
import { registerMoments } from './moments';
import { registerStyles } from './styles';
import { registerShortFilter } from './shortFilter';
import { registerPhone } from './phone';
import { registerErases } from './erases';
import { registerFrameReaders } from './frameReader';
import { registerReferenceAnalyzer, type ReferenceRequest } from './referenceAnalyzer';
import { type SolveRequest, registerSolver } from './solver';
import { registerTracker, type TrackRequest } from './tracker';
import { type EdgeRequest, registerEdgeTracker } from './edgeTracker';
import { type MoveResult, moveIntoPlace } from './replace';
import { fechamentoCancelado, iniciarAtualizacao } from './updater';
import { knownProjectFiles, registerProject, registerProjects, writeProjectFile } from './projects';
import { VOICE_MODEL_FILE, ensureVoiceModel, removeOldVoiceModels, voiceModelRoot } from './voiceModel';
import { ParakeetEngine, parakeetExe } from './parakeet';
import { extractSpeechPcm } from './speechAudio';

app.setName('Diretor');
// A placa de vídeo que cai mais de uma vez fazia o Chromium negar o WebGL até o app fechar: as letras em 3D sumiam da
// prévia e da exportação. A janela só abre o que é do próprio Diretor, então pode tentar de novo.
app.disableDomainBlockingFor3DAPIs();

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, bypassCSP: true, corsEnabled: true } },
]);

let win: BrowserWindow | null = null;

function ffmpegPath(): string {
  if (process.env.DIRETOR_FFMPEG) return process.env.DIRETOR_FFMPEG;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const p: string | null = require('ffmpeg-static');
    if (p && existsSync(p.replace('app.asar', 'app.asar.unpacked'))) return p.replace('app.asar', 'app.asar.unpacked');
  } catch {
    /* sem ffmpeg-static */
  }
  return 'ffmpeg';
}

const FFMPEG_MISSING = app.isPackaged
  ? 'Não encontrei o ffmpeg que vem com o Diretor. Instale o Diretor de novo (às vezes o antivírus apaga o ffmpeg.exe).'
  : 'Não encontrei o ffmpeg. Rode "npm install" de novo ou instale o ffmpeg e coloque no PATH (ou aponte a variável DIRETOR_FFMPEG para o ffmpeg.exe).';

// Página Mídia e Baixar: o yt-dlp usa o mesmo ffmpeg do Diretor para juntar vídeo e áudio.
const downloader = registerDownloader({
  ffmpegPath: () => {
    const p = ffmpegPath();
    return p === 'ffmpeg' ? null : p;
  },
  getWindow: () => win,
});

// Fotos da internet para o chat da IA (busca e download por id).
registerPhotos();
registerSounds({ probe: async (path) => (await probe(path)) ?? { error: 'Não consegui ler este som.' }, window: () => win });
// Fontes do usuário (Documentos/Diretor/Fontes): carregadas junto com as embutidas; "+ Adicionar fonte" copia para lá.
registerUserFonts(() => win);
// Tela Projetos: lista, miniaturas e o salvar sozinho.
registerProjects(ipcMain);

// Prévia leve: cópias de 540p dos vídeos, feitas em segundo plano, só para a prévia.
const proxiesDir = () => join(app.getPath('userData'), 'proxies');
const proxies = registerProxies({
  ffmpegPath,
  getWindow: () => win,
  dir: proxiesDir,
  changed: () => cacheSpace.auto(),
});

// Exportação: os quadros de cada vídeo em sequência, por um ffmpeg (em vez de posicionar o <video> quadro a quadro).
const frameReaders = registerFrameReaders({ ffmpegPath });

// Forma de onda de cada vídeo (tela Áudio e faixa Áudio), tirada uma vez em segundo plano.
const audioCache = registerAudioCache({
  ffmpegPath: () => {
    const p = ffmpegPath();
    return p || null;
  },
  getWindow: () => win,
  dir: () => audioCacheDir(),
  changed: () => cacheSpace.auto(),
});
function audioCacheDir(): string {
  return join(app.getPath('userData'), 'audio-cache');
}

// Espaço das cópias (proxies e som): um teto só para as duas pastas, o que nenhum projeto usa sai sozinho.
const cacheSpace = registerCacheSpace({
  dataDir: () => app.getPath('userData'),
  proxiesDir,
  audioDir: audioCacheDir,
  proxies: proxies.owner,
  audio: audioCache.owner,
  projectFiles: knownProjectFiles,
});

// Recorte automático da pessoa (texto atrás dela): a IA roda num processo à parte; o recorte fica com as cópias dos vídeos.
const cutouts = registerCutouts({
  ffmpegPath: () => ffmpegPath() || null,
  getWindow: () => win,
  dir: proxiesDir,
  keyOf: proxies.owner.keyOf,
  probe,
  changed: () => cacheSpace.auto(),
});

// Separar do fundo (objeto e fundo de uma foto em duas camadas): uma foto por vez, num processo à parte.
const separating = registerSeparate({ ffmpegPath: () => ffmpegPath() || null, getWindow: () => win });

// Tela Título e thumb: títulos e ideias pela IA, imagens pelo Codex e o recorte da pessoa.
const moments = registerMoments(downloader.reader);
const styles = registerStyles({ ffmpegPath: () => ffmpegPath() || null });
registerShortFilter({ ffmpegPath: () => ffmpegPath() || null, window: () => win });
/** Um pedido do celular em andamento: a janela não pode ser segurada em segundo plano. */
let phoneWorking = false;
const phone = registerPhone({
  window: () => win,
  ffmpegPath: () => ffmpegPath(),
  exporting: () => jobs.size > 0,
  working: (on) => {
    phoneWorking = on;
    exportPace();
  },
});
const covers = registerCover({ still: cutouts.still, window: () => win, workDir: () => join(app.getPath('userData'), 'ia-thumb') });

// Apagar do vídeo (riscos e manchas refeitos com os quadros vizinhos): conta pesada, num processo à parte.
const erases = registerErases({
  ffmpegPath: () => ffmpegPath() || null,
  dir: proxiesDir,
  keyOf: proxies.owner.keyOf,
  probe,
  changed: () => cacheSpace.auto(),
});

// Batidas da música (andamento e onde cai cada uma).
registerBars({ ffmpegPath: () => ffmpegPath() || null, keyOf: proxies.owner.keyOf });
registerBeats({ ffmpegPath: () => ffmpegPath() || null, keyOf: proxies.owner.keyOf });
registerCompareVideos({ ffmpegPath: () => ffmpegPath() || null });
const screenRecord = registerScreenRecord({ ffmpegPath: () => ffmpegPath() || null, window: () => win });

// Rastreio de objetos (máscara e camadas seguindo um objeto): tarefa em segundo plano, um quadro por vez.
const tracker = registerTracker({
  ffmpegPath: () => ffmpegPath() || null,
  dir: () => join(app.getPath('userData'), 'tracks'),
});
ipcMain.handle('track:start', async (e, id: string, req: TrackRequest) =>
  tracker.track(String(id), req, (done) => {
    if (!e.sender.isDestroyed()) e.sender.send('track:progress', { id, done });
  }),
);
ipcMain.handle('track:cancel', (_e, id: string) => tracker.cancel(String(id)));

// Achar o 3D de um objeto do vídeo (Prender no 3D do vídeo): conta pesada, num processo à parte.
const solver = registerSolver({
  ffmpegPath: () => ffmpegPath() || null,
  dir: () => join(app.getPath('userData'), 'tracks'),
});
ipcMain.handle('solve:start', async (e, id: string, req: SolveRequest) =>
  solver.solve(String(id), req, (done) => {
    if (!e.sender.isDestroyed()) e.sender.send('solve:progress', { id, done });
  }),
);
ipcMain.handle('solve:cancel', (_e, id: string) => solver.cancel(String(id)));

// Seguir a borda (a máscara da pessoa grudando na borda de verdade, quadro a quadro): tarefa em segundo plano.
const edgeTracker = registerEdgeTracker({ ffmpegPath: () => ffmpegPath() || null });
ipcMain.handle('edge:start', async (e, id: string, req: EdgeRequest) =>
  edgeTracker.follow(String(id), req, (done) => {
    if (!e.sender.isDestroyed()) e.sender.send('edge:progress', { id, done });
  }),
);
ipcMain.handle('edge:cancel', (_e, id: string) => edgeTracker.cancel(String(id)));

// Vídeo de referência: o ritmo, as transições, a cor e a batida viram uma receita para a IA.
const referenceAnalyzer = registerReferenceAnalyzer({
  ffmpegPath: () => ffmpegPath() || null,
  dir: () => join(app.getPath('userData'), 'referencias'),
});
ipcMain.handle('reference:analyze', (_e, req: ReferenceRequest) => referenceAnalyzer.analyze(req));

/** Mixagens em andamento (medir o volume ou preparar o som de uma exportação): fechar a janela para todas. */
const mixes = new Set<MixRun>();
const audioWaits = new Set<AbortController>();

/**
 * Espera o PCM de todos os vídeos com som e devolve o mapa caminho → arquivo .pcm.
 * Um vídeo cujo som não pôde ser lido vira erro em pt-BR.
 */
async function audioFilesFor(project: Project, signal?: AbortSignal): Promise<{ files: Map<string, string>; speech: SpeechMap } | { error: string } | { cancelled: true }> {
  const items = audioSources(project);
  const ac = new AbortController();
  audioWaits.add(ac);
  const stop = () => ac.abort();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const r = await audioCache.waitReady(items, ac.signal);
    if (r.cancelled) return { cancelled: true };
    if (r.failed.length) return { error: `Não consegui ler o som de: ${r.failed.map((f) => `${basename(f.path)} (${f.error})`).join(', ')}.` };
    const files = new Map<string, string>();
    for (const it of items) {
      const f = audioCache.pcmFile(it.path, it.fx, it.range);
      if (f) files.set(it.source, f);
    }
    // Música que abaixa quando a pessoa fala: a fala de cada vídeo (análise guardada; sem ela, a música não abaixa ali).
    const speech: SpeechMap = new Map();
    for (const path of duckPaths(project)) {
      if (ac.signal.aborted) return { cancelled: true };
      const a = await audioCache.analyze(path);
      if ('speech' in a) speech.set(path, a.speech);
    }
    return { files, speech };
  } finally {
    audioWaits.delete(ac);
    signal?.removeEventListener('abort', stop);
  }
}

/** Grava o som mixado de [frame0, frame0 + frames) num WAV temporário. */
async function mixToFile(project: Project, files: Map<string, string>, speech: SpeechMap, frame0: number, frames: number, out: string, raw: boolean): Promise<{ ok: true } | { error: string } | { cancelled: true }> {
  const run = mixToFfmpeg(ffmpegPath(), compileAudioPlan(project, speech), files, frame0, frames, mixFileArgs(out), raw);
  mixes.add(run);
  const r = await run.done;
  mixes.delete(run);
  if (r.code === -2) return { cancelled: true };
  if (r.code !== 0) return { error: `Não consegui preparar o som: ${r.stderr.trim().split('\n').slice(-3).join(' ')}` };
  return { ok: true };
}

/**
 * Trechos já renderizados (cache de render da prévia): devolve o arquivo de cada
 * chave que existe. Marca o uso, para a limpeza do teto apagar primeiro os esquecidos.
 */
ipcMain.handle('renderCache:has', (_e, keys: unknown) => {
  const out: Record<string, string> = {};
  if (!Array.isArray(keys)) return out;
  const now = new Date();
  for (const key of keys.slice(0, 500)) {
    if (!isRenderKey(key)) continue;
    const file = join(proxiesDir(), renderFileName(key));
    if (!existsSync(file)) continue;
    try {
      utimesSync(file, now, now);
    } catch {
      /* só serve para a ordem de limpeza */
    }
    out[key] = file;
  }
  return out;
});

function probe(path: string): Promise<ReturnType<typeof parseFfmpegProbe> | { error: string }> {
  return new Promise((resolve) => {
    let p: ChildProcessWithoutNullStreams;
    try {
      p = spawn(ffmpegPath(), ['-hide_banner', '-i', path]);
    } catch {
      resolve({ error: FFMPEG_MISSING });
      return;
    }
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    // 'error' (ffmpeg ausente) chega antes de 'close'; a primeira resposta vale.
    p.on('error', (e: NodeJS.ErrnoException) => resolve(e.code === 'ENOENT' || e.code === 'EACCES' ? { error: FFMPEG_MISSING } : null));
    p.on('close', () => resolve(parseFfmpegProbe(err)));
  });
}

/** Caminho real (resolve atalhos, junções e 8.3 do Windows); para arquivo novo, resolve a pasta. */
function canonical(p: string): string {
  const abs = resolve(p);
  try {
    return realpathSync.native(abs);
  } catch {
    /* ainda não existe */
  }
  try {
    return join(realpathSync.native(dirname(abs)), basename(abs));
  } catch {
    return abs;
  }
}

/** Mesmo arquivo? Compara o caminho real (sem diferenciar maiúsculas fora do Linux) e, se ambos existem, o próprio arquivo no disco. */
function samePath(a: string, b: string): boolean {
  const na = canonical(a);
  const nb = canonical(b);
  if (process.platform === 'linux' ? na === nb : na.toLowerCase() === nb.toLowerCase()) return true;
  try {
    const sa = statSync(a, { bigint: true });
    const sb = statSync(b, { bigint: true });
    return sa.ino !== 0n && sa.ino === sb.ino && sa.dev === sb.dev;
  } catch {
    return false;
  }
}

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  // Camadas de imagem (tela Motion 3D e Editar).
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  // O desenho é lido como texto (vira camadas), nunca aberto como página.
  '.svg': 'text/plain; charset=utf-8',
};

/** Caminho local a partir de media://local/<caminho codificado>. */
function mediaPathFromUrl(raw: string): string {
  const url = new URL(raw);
  return decodeURIComponent(url.pathname.slice(1));
}

function serveMedia(req: Request): Response {
  let path: string;
  try {
    path = mediaPathFromUrl(req.url);
  } catch {
    return new Response('bad request', { status: 400 });
  }
  // Só arquivos de mídia (e o som decodificado do cache de áudio): o protocolo não serve outros arquivos do disco.
  const ext = extname(path).toLowerCase();
  const inAudioCache = ext === '.pcm' && resolve(dirname(path)) === resolve(audioCacheDir());
  const type = inAudioCache ? 'application/octet-stream' : MIME[ext];
  if (!type) return new Response('forbidden', { status: 403 });
  if (!existsSync(path)) return new Response('not found', { status: 404 });
  const size = statSync(path).size;
  const cors = { 'access-control-allow-origin': '*' };
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') ?? '');
  if (range) {
    // "bytes=-N" pede os últimos N bytes.
    const suffix = !range[1] && !!range[2];
    const start = suffix ? Math.max(0, size - Number(range[2])) : range[1] ? Number(range[1]) : 0;
    const end = suffix ? size - 1 : range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return new Response('range not satisfiable', { status: 416, headers: { ...cors, 'content-range': `bytes */${size}` } });
    const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
    return new Response(body, {
      status: 206,
      headers: { ...cors, 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) },
    });
  }
  const body = Readable.toWeb(createReadStream(path)) as ReadableStream;
  return new Response(body, { status: 200, headers: { ...cors, 'content-type': type, 'accept-ranges': 'bytes', 'content-length': String(size) } });
}

// ---------- voz (Parakeet no whisper.cpp, local) ----------
/** O motor: em resources/whisper no app instalado; em desenvolvimento, vendor/whisper (npm run fetch:whisper). */
function voiceBinDir(): string {
  if (process.env.DIRETOR_WHISPER_DIR) return process.env.DIRETOR_WHISPER_DIR;
  return app.isPackaged ? join(process.resourcesPath, 'whisper') : join(__dirname, '..', '..', 'vendor', 'whisper');
}
let voiceEngineInstance: ParakeetEngine | null = null;
function voiceEngine(): ParakeetEngine {
  voiceEngineInstance ??= new ParakeetEngine({ binDir: voiceBinDir(), modelDir: voiceModelRoot(app.getPath('userData')), modelFile: VOICE_MODEL_FILE });
  return voiceEngineInstance;
}
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Baixa o modelo de voz (uma vez; chamadas juntas esperam a mesma descarga). */
let voiceEnsure: Promise<{ ok: true } | { ok: false; error: string }> | null = null;
ipcMain.handle('voice:ensure', () => {
  if (process.env.DIRETOR_STT_SIMULADO) return { ok: true };
  // Sem o motor, nem baixa os 670 MB do modelo.
  if (!voiceEngine().installed()) return { ok: false, error: 'O motor de voz não veio com este Diretor. Reinstale o Diretor pelo link de sempre.' };
  const userData = app.getPath('userData');
  voiceEnsure ??= ensureVoiceModel(userData, (u, init) => net.fetch(u, { redirect: 'follow', ...init }), (prog) => {
    if (win && !win.isDestroyed()) win.webContents.send('voice:progress', prog);
  }).then((r) => {
    if (!r.ok) voiceEnsure = null; // falhou (sem internet?): o próximo clique continua de onde parou
    else {
      try {
        removeOldVoiceModels(userData);
      } catch {
        /* o modelo antigo fica; não atrapalha */
      }
    }
    return r;
  });
  return voiceEnsure;
});

ipcMain.handle('voice:config', () => ({ model: VOICE_MODEL_FILE, simulated: process.env.DIRETOR_STT_SIMULADO || null, ready: existsSync(join(voiceModelRoot(app.getPath('userData')), VOICE_MODEL_FILE)) }));

/** Confere o motor e o modelo e deixa o modelo na memória do sistema: chamado ao começar a gravar. */
ipcMain.handle('voice:start', async () => {
  try {
    await voiceEngine().start();
    return { ok: true, device: 'cpu' };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
});

ipcMain.handle('voice:transcribe', async (_e, pcm: unknown) => {
  if (!(pcm instanceof Float32Array)) return { ok: false, error: 'Áudio inválido.' };
  try {
    return { ok: true, text: await voiceEngine().transcribe(pcm) };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
});

ipcMain.handle('voice:segments', async (_e, pcm: unknown) => {
  if (!(pcm instanceof Float32Array)) return { ok: false, error: 'Áudio inválido.' };
  try {
    return { ok: true, segments: await voiceEngine().segments(pcm) };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
});

// A fala em trechos curtos, com o tempo de cada palavra acertado pelo som (o filtro de vídeos curtos e a fala lida pela IA).
ipcMain.handle('voice:phrases', async (_e, pcm: unknown) => {
  if (!(pcm instanceof Float32Array)) return { ok: false, error: 'Áudio inválido.' };
  try {
    return { ok: true, phrases: await voiceEngine().phrases(pcm) };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
});

/**
 * Para os testes (npm run test:stt e o roteiro de ponta a ponta): o motor que veio com o app abre e responde?
 * Com DIRETOR_VOICE_TEST_MODEL (um modelo Parakeet), transcreve 2 s de áudio de verdade; sem ele, só confere
 * que o programa e as DLLs carregam (parakeet-cli -h).
 */
ipcMain.handle('voice:selftest', async () => {
  const binDir = voiceBinDir();
  const exe = parakeetExe(binDir);
  if (!existsSync(exe)) return { ok: false, installed: false, error: `sem ${exe}` };
  const testModel = process.env.DIRETOR_VOICE_TEST_MODEL;
  if (!testModel) {
    return await new Promise((done) => {
      let outText = '';
      const p = spawn(exe, ['-h'], { windowsHide: true });
      p.stdout.on('data', (d) => (outText += d));
      p.stderr.on('data', (d) => (outText += d));
      p.on('error', (e) => done({ ok: false, installed: true, error: e.message }));
      p.on('close', (code) => done({ ok: code === 0 && /usage/i.test(outText), installed: true, help: true, code, out: outText.slice(-600) }));
    });
  }
  const engine = new ParakeetEngine({ binDir, modelDir: dirname(testModel), modelFile: basename(testModel) });
  try {
    // 2 s de uma vogal sintética: o importante é o caminho todo responder (programa, DLLs, modelo e a leitura das peças com tempo).
    const pcm = new Float32Array(32000).map((_, i) => 0.2 * Math.sin((2 * Math.PI * 140 * i) / 16000) + 0.1 * Math.sin((2 * Math.PI * 700 * i) / 16000));
    const t0 = Date.now();
    const text = await engine.transcribe(pcm);
    const ms = Date.now() - t0;
    const segments = await engine.segments(pcm);
    return { ok: true, installed: true, ms, text, segments };
  } catch (e) {
    return { ok: false, installed: true, error: errorText(e) };
  }
});

// Legendar pela fala: o som de um pedaço de mídia em 16 kHz mono, para o motor de voz (voice:segments).
ipcMain.handle('captions:audio', (_e, path: unknown, from: unknown, duration: unknown, speed: unknown) =>
  extractSpeechPcm(ffmpegPath(), FFMPEG_MISSING, path, from, duration, speed),
);

// ---------- ponte MCP ----------
let reqSeq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; timer: NodeJS.Timeout }>();

/** Tempo para o editor responder: sempre abaixo dos ~60 s que o Claude Desktop espera. */
function askRenderer(method: string, params: unknown, signal?: AbortSignal, client?: string): Promise<unknown> {
  if (!win || win.isDestroyed()) return Promise.resolve({ error: 'editor_closed', message: 'O editor não está aberto.' });
  if (signal?.aborted) return Promise.resolve({ error: 'cancelled' });
  const id = ++reqSeq;
  return new Promise((resolve) => {
    // Quem chamou desistiu (ou o tempo acabou): a interface para de esperar e guarda as notas para a próxima chamada.
    const giveUp = (result: unknown) => {
      if (!pending.has(id)) return;
      clearTimeout(pending.get(id)!.timer);
      pending.delete(id);
      signal?.removeEventListener('abort', onAbort);
      if (win && !win.isDestroyed()) win.webContents.send('bridge:cancel', { id });
      resolve(result);
    };
    const onAbort = () => giveUp({ error: 'cancelled' });
    const timer = setTimeout(() => giveUp({ error: 'timeout', message: 'O editor não respondeu a tempo.' }), editorTimeoutMs(method, params));
    pending.set(id, {
      resolve: (v) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(v);
      },
      timer,
    });
    signal?.addEventListener('abort', onAbort, { once: true });
    win!.webContents.send('bridge:request', { id, method, params, client });
  });
}

/** A interface recarregou ou caiu: quem esperava resposta recebe um erro na hora. */
function failPending(reason: string): void {
  for (const [id, p] of pending) {
    clearTimeout(p.timer);
    pending.delete(id);
    p.resolve({ error: 'editor_reloaded', message: reason });
  }
}

ipcMain.on('bridge:response', (_e, { id, result }: { id: number; result: unknown }) => {
  const p = pending.get(id);
  if (!p) return;
  clearTimeout(p.timer);
  pending.delete(id);
  p.resolve(result);
});

// ---------- arquivos ----------
ipcMain.handle('media:openDialog', async (_e, only?: 'drawing' | 'video' | 'audio') => {
  const drawing = { name: 'Desenho (SVG)', extensions: DRAWING_EXTENSIONS };
  const r = await dialog.showOpenDialog(win!, {
    title: only === 'drawing' ? 'Importar desenho' : only === 'video' ? 'Comparar com qual vídeo?' : only === 'audio' ? 'Trocar por qual áudio?' : 'Adicionar mídia',
    properties: only === 'video' || only === 'audio' ? ['openFile'] : ['openFile', 'multiSelections'],
    filters:
      only === 'drawing'
        ? [drawing]
        : only === 'video'
          ? [{ name: 'Vídeo', extensions: VIDEO_EXTENSIONS }]
          : only === 'audio'
          ? [{ name: 'Áudio', extensions: AUDIO_EXTENSIONS }]
          : [
            { name: 'Vídeo, música, imagem ou desenho', extensions: [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...IMAGE_EXTENSIONS, ...DRAWING_EXTENSIONS] },
            { name: 'Vídeo MP4', extensions: VIDEO_EXTENSIONS },
            { name: 'Música', extensions: AUDIO_EXTENSIONS },
            { name: 'Imagem', extensions: IMAGE_EXTENSIONS },
            drawing,
          ],
  });
  return r.canceled ? [] : r.filePaths;
});

/** Um arquivo da Mídia que saiu do lugar: a pessoa aponta onde ele está agora (abre na pasta em que ele estava, se ela ainda existe). */
ipcMain.handle('media:locateDialog', async (_e, name: unknown, kind: unknown, was: unknown): Promise<string | null> => {
  const type = kind === 'image' ? { name: 'Imagem', extensions: IMAGE_EXTENSIONS } : kind === 'audio' ? { name: 'Música ou som', extensions: AUDIO_EXTENSIONS } : { name: 'Vídeo', extensions: VIDEO_EXTENSIONS };
  const dir = dirname(String(was ?? ''));
  const r = await dialog.showOpenDialog(win!, {
    title: `Onde está ${String(name ?? 'o arquivo')}?`,
    properties: ['openFile'],
    filters: [type],
    ...(existsSync(dir) ? { defaultPath: dir } : {}),
  });
  return r.canceled ? null : (r.filePaths[0] ?? null);
});

/** Tela Cor: escolher um .cube (LUT 3D). Devolve o nome e o texto (a conversão é feita na interface). */
ipcMain.handle('color:openCube', async () => {
  const r = await dialog.showOpenDialog(win!, { title: 'Importar LUT (.cube)', properties: ['openFile'], filters: [{ name: 'LUT 3D (.cube)', extensions: ['cube'] }] });
  const file = r.canceled ? null : r.filePaths[0];
  if (!file) return null;
  try {
    if (statSync(file).size > 40 * 1024 * 1024) return { error: 'Esse .cube é grande demais (mais de 40 MB).' };
    return { name: basename(file).replace(/\.cube$/i, ''), text: readFileSync(file, 'utf8') };
  } catch (e) {
    return { error: `Não consegui abrir ${basename(file)}: ${e instanceof Error ? e.message : String(e)}` };
  }
});

/** O arquivo ainda está lá? (para dizer "foi movido ou apagado" em vez de "formato não suportado"). */
ipcMain.handle('media:exists', (_e, path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
});

/**
 * O tamanho e a data de cada arquivo da Mídia ("tamanho|data em ms"; null: não está lá), para a janela saber quando um
 * foi trocado por outro com o mesmo nome. Só os que ela pede, e nunca o conteúdo.
 */
ipcMain.handle('media:stamps', async (_e, paths: unknown): Promise<Record<string, string | null>> => {
  const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string' && !!p).slice(0, 5000) : [];
  const all = await Promise.all(
    list.map(async (path): Promise<[string, string | null]> => {
      try {
        const st = await stat(path);
        return [path, st.isFile() ? `${st.size}|${Math.round(st.mtimeMs)}` : null];
      } catch {
        return [path, null];
      }
    }),
  );
  return Object.fromEntries(all);
});

/** O arquivo que a IA pediu para pôr na Mídia (import_media): caminho completo, tipo aceito, existe e abre. */
ipcMain.handle('media:checkImport', (_e, path: string) => checkImportFile(String(path ?? '')));
/** O arquivo com os 4 cantos por quadro (load_corners). */
ipcMain.handle('media:readNumbers', (_e, path: string) => readNumbersFile(String(path ?? '')));

ipcMain.handle('media:probe', async (_e, path: string) => {
  const info = await probe(path);
  if (info && 'error' in info) return info;
  return info ? { ...info, name: basename(path), path } : null;
});

ipcMain.handle('project:open', async (_e, path?: string) => {
  let file = path;
  if (!file) {
    const r = await dialog.showOpenDialog(win!, { title: 'Abrir projeto', filters: [{ name: 'Projeto Diretor', extensions: ['json'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    file = r.filePaths[0];
  }
  try {
    const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
    // Aberto de qualquer pasta: passa a aparecer na tela Projetos.
    try {
      registerProject(file, json);
    } catch {
      /* a lista é só um atalho: abrir continua valendo */
    }
    return { path: file, json };
  } catch (e) {
    return { error: `Não consegui abrir ${basename(file)}: ${e instanceof Error ? e.message : String(e)}` };
  }
});

/** Salvar uma cópia (o projeto aberto se salva sozinho): a cópia leva o nome do arquivo escolhido e entra na lista. */
ipcMain.handle('project:save', async (_e, { path, project }: { path?: string; project: Project }) => {
  let file = path;
  if (!file) {
    const r = await dialog.showSaveDialog(win!, {
      title: 'Salvar uma cópia do projeto',
      defaultPath: join(app.getPath('documents'), `${(project.name || 'projeto').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'projeto'} (cópia).diretor.json`),
      filters: [{ name: 'Projeto Diretor', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return null;
    file = r.filePath;
  }
  if (!/\.json$/i.test(file)) file = `${file}.diretor.json`;
  const name = basename(file).replace(/\.diretor\.json$|\.json$/i, '').trim() || project.name;
  const copy = { ...project, name };
  try {
    writeProjectFile(file, copy);
  } catch (e) {
    return { error: `Não consegui salvar em ${file}: ${e instanceof Error ? e.message : String(e)}` };
  }
  try {
    registerProject(file, copy);
  } catch {
    /* a cópia foi gravada; só não entrou na lista */
  }
  return { path: file };
});

// ---------- exportação ----------
// O ffmpeg grava num temporário na mesma pasta; o arquivo escolhido só é trocado
// quando o MP4 fica pronto. Cancelar, fechar ou recarregar nunca estraga nem apaga
// um arquivo que já existia no destino.
type ExportJob = {
  proc: ChildProcessWithoutNullStreams;
  outPath: string;
  tmpPath: string;
  /** O grafo de filtros do ffmpeg, ao lado do temporário. Sai junto com ele, ou assim que o ffmpeg termina bem. */
  scriptPath: string;
  stderr: string;
  exited: boolean;
  done: Promise<number>;
  cancelling?: Promise<void>;
  /** O MP4 está pronto e indo para o destino (com novas tentativas se ele estiver preso). */
  moving?: Promise<MoveResult>;
  /** Cancelar durante essas tentativas: o destino não muda e o temporário é apagado. */
  stopMove?: AbortController;
  /** Tela Exportar: se o destino aparecer até o fim, grava como "nome (1).mp4" em vez de substituir. */
  noReplace?: boolean;
  /** Trecho do cache de render da prévia (fechar o Diretor não pergunta por ele). */
  cache?: boolean;
  /** O som mixado (WAV temporário ao lado). */
  audioPath?: string;
  /** Só o áudio: o próprio mixer escreve o som no ffmpeg e fecha a entrada quando acaba. */
  audioOnly?: boolean;
  /** Para o mixer junto com o ffmpeg (Só o áudio). */
  stop?: () => void;
};
/** Onde a janela está: entra no registro da exportação (uma exportação com a janela atrás de outra pode sair mais lenta). */
function windowPlace(): string {
  if (!win || win.isDestroyed()) return 'fechada';
  if (win.isMinimized()) return 'minimizada';
  if (!win.isVisible()) return 'escondida';
  return win.isFocused() ? 'na frente' : 'atrás';
}

/** O bloqueio de suspensão ligado enquanto há exportação de verdade (null: nenhuma). */
let fullPower: number | null = null;
/** Onde a janela estava quando a exportação de agora começou. */
let exportBeganAt = '';
/** A interface está preparando uma exportação (os vídeos, as imagens, as fontes...). */
let preparing = false;
/** O Chromium não segura a janela em segundo plano. */
let unthrottled = false;

/**
 * Exportando um vídeo (não o preparo da prévia, que roda enquanto a pessoa edita), o Diretor continua com a força
 * toda mesmo com a janela minimizada ou atrás de outra: sem isto, o Chromium trata a janela como parada, segura os
 * temporizadores e baixa a prioridade do processo que desenha os quadros (no Windows 11, vai para os núcleos de
 * economia). É o caso de quem deixa exportando e vai fazer outra coisa, e de quando a IA exporta com a janela atrás.
 */
function exportPace(): void {
  const busy = [...jobs.values()].some((j) => !j.cache);
  // Já na conferência dos vídeos e imagens, antes de haver um ffmpeg gravando.
  const awake = busy || preparing || phoneWorking;
  if (awake !== unthrottled) {
    unthrottled = awake;
    try {
      if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(!awake);
    } catch {
      /* janela fechando */
    }
  }
  if (busy === (fullPower !== null)) return;
  // As cópias leves (proxies) esperam: feitas junto, a exportação levava bem mais (medido: 116 ms por quadro contra 81).
  proxies.hold(busy);
  if (busy) {
    exportBeganAt = windowPlace();
    fullPower = powerSaveBlocker.start('prevent-app-suspension');
  } else {
    if (fullPower !== null) powerSaveBlocker.stop(fullPower);
    fullPower = null;
  }
}

class ExportJobs extends Map<number, ExportJob> {
  override set(id: number, job: ExportJob): this {
    super.set(id, job);
    exportPace();
    return this;
  }
  override delete(id: number): boolean {
    const had = super.delete(id);
    exportPace();
    return had;
  }
}
const jobs = new ExportJobs();
let jobSeq = 0;

const audioPathOf = (job: ExportJob) => job.audioPath ?? '';

function removeQuietly(path: string): void {
  if (!path) return;
  try {
    rmSync(path, { force: true });
  } catch {
    /* pode estar em uso; fica para o usuário apagar */
  }
}

/** Apaga o temporário e o script de filtros. Pode ser chamada mais de uma vez e nunca lança erro. */
function removeTemps(job: ExportJob): void {
  removeQuietly(job.tmpPath);
  removeQuietly(job.scriptPath);
  if (job.audioPath) removeQuietly(job.audioPath);
}

const within = (p: Promise<unknown>, ms: number) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);

/**
 * Para o ffmpeg de verdade. Só o SIGTERM não basta no Linux/macOS: ele fica
 * preso esperando o próximo quadro. Fechar a entrada solta essa espera; se ainda
 * assim não sair, SIGKILL. (No Windows, kill() já encerra na hora.)
 */
async function stopFfmpeg(job: ExportJob): Promise<void> {
  if (job.exited) return;
  job.stop?.();
  job.proc.stdin.destroy();
  job.proc.kill();
  if (await within(job.done, 2000)) return;
  job.proc.kill('SIGKILL');
  await within(job.done, 2000);
}

/**
 * Para o ffmpeg (ou as tentativas de gravar no destino) e apaga os temporários. O
 * destino nunca muda por causa de um cancelamento; se a troca já tinha acontecido
 * (ela é atômica), fica feita. Chamar duas vezes espera o mesmo encerramento.
 */
function abortExport(id: number, job: ExportJob): Promise<void> {
  job.cancelling ??= (async () => {
    if (job.moving) {
      job.stopMove?.abort();
      if ('cancelled' in (await job.moving)) removeTemps(job);
    } else {
      await stopFfmpeg(job);
      removeTemps(job);
    }
    jobs.delete(id);
  })();
  return job.cancelling;
}

/** Janela fechada, recarregada ou que caiu: nenhuma exportação fica órfã. */
function abortAllExports(): Promise<void> {
  preparing = false;
  exportPace();
  frameReaders.closeAll();
  for (const m of mixes) m.cancel();
  for (const w of audioWaits) w.abort();
  return Promise.all([...jobs].map(([id, job]) => abortExport(id, job))).then(() => undefined);
}

/** Como codificar, vindo da tela Exportar. Sem: o tamanho e o fps do projeto, x264 CRF 18 (como antes). */
interface EncodeRequest {
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  audioBitrate: number;
  /** Quadros entre os pontos de parada do vídeo. */
  gop?: number;
  /** Usar o Quick Sync se ele funciona neste computador. */
  quickSync: boolean;
  loudness: LoudnessMeasure | null;
  /** Vídeo e áudio (padrão), só o vídeo (sem som) ou só o áudio (MP3 ou WAV, sem quadros). */
  content?: 'both' | 'video' | 'audio';
  audioFormat?: 'mp3' | 'wav';
  /** Fundo transparente: um .mov (ProRes 4444), sem som. */
  alpha?: boolean;
}

/** Cache de render da prévia: um trecho da linha do tempo gravado como MP4 leve, na pasta dos proxies. */
interface CacheRequest {
  key: string;
  range: { start: number; end: number };
}

ipcMain.handle('export:start', async (_e, { project, outPath, encode, cache, pixels }: { project: Project; outPath?: string; encode?: EncodeRequest; cache?: CacheRequest; pixels?: 'rgba' | 'nv12' }) => {
  let file = outPath;
  /** A pessoa escolheu o nome agora (e o Windows já perguntou se pode trocar o que existe). */
  let asked = false;
  const content = cache ? 'both' : (encode?.content ?? 'both');
  const audioFormat = encode?.audioFormat === 'wav' ? 'wav' : 'mp3';
  if (cache) {
    if (!isRenderKey(cache.key) || !(cache.range?.end > cache.range?.start)) return { error: 'Trecho inválido.' };
    try {
      mkdirSync(proxiesDir(), { recursive: true });
    } catch (e) {
      return { error: `Não consegui criar a pasta do cache (${e instanceof Error ? e.message : String(e)}).` };
    }
    file = join(proxiesDir(), renderFileName(cache.key));
  }
  if (!file) {
    const ext = content === 'audio' ? audioFormat : encode?.alpha ? 'mov' : 'mp4';
    const r = await dialog.showSaveDialog(win!, { title: `Exportar ${ext.toUpperCase()}`, defaultPath: `${project.name || 'video'}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled || !r.filePath) return null;
    file = r.filePath;
    asked = true;
  }
  if (project.media.some((m) => samePath(m.path, file!))) return { error: 'O arquivo de saída não pode substituir um original.' };
  const id = ++jobSeq;
  // Nome curto (não repete o nome escolhido, que pode ser longo) e sem ".mp4", para o
  // Explorer não gerar miniatura nem prender o arquivo. O formato vai explícito ao ffmpeg.
  // O sufixo aleatório evita colidir com um temporário deixado por um travamento antigo.
  const tmpPath = join(dirname(file), `.diretor-${process.pid}-${id}-${randomBytes(3).toString('hex')}.part`);
  try {
    closeSync(openSync(tmpPath, 'wx'));
  } catch (e) {
    return { error: `Não consigo criar arquivos na pasta ${dirname(file)} (${e instanceof Error ? e.message : String(e)}). Escolha outra pasta.` };
  }
  // O grafo de filtros vai num arquivo ao lado do temporário, com o mesmo nome.
  const scriptPath = tmpPath.replace(/\.part$/, '.filtro');
  const audioPath = tmpPath.replace(/\.part$/, '.som');
  // Falhou antes de o ffmpeg começar: não sobra nenhum dos três.
  const fail = (error: string) => {
    removeQuietly(tmpPath);
    removeQuietly(scriptPath);
    removeQuietly(audioPath);
    return { error };
  };
  // O som: o motor de áudio mistura tudo (o mesmo que a prévia toca) num WAV ao lado.
  const fpsOut = encode?.fps ?? project.settings.fps;
  const span = exportAudioFrames(project, fpsOut, cache?.range);
  // Só o áudio: o mixer manda o som direto ao ffmpeg, que grava o MP3 ou o WAV (sem quadros).
  if (content === 'audio') {
    if (!hasAudio(project)) return fail('O projeto não tem som para exportar.');
    const af = await audioFilesFor(project);
    if ('cancelled' in af) return fail('Cancelado.');
    if ('error' in af) return fail(af.error);
    const loud = encode?.loudness ?? null;
    let mix: MixRun;
    try {
      mix = mixToFfmpeg(ffmpegPath(), compileAudioPlan(project, af.speech), af.files, span.frame0, span.frames, audioOnlyArgs(tmpPath, audioFormat, encode?.audioBitrate ?? 320_000, loud), !!loud);
    } catch (e) {
      return fail(`Não consegui iniciar o ffmpeg: ${e instanceof Error ? e.message : String(e)}`);
    }
    const job: ExportJob = { proc: mix.proc, outPath: file, tmpPath, scriptPath, stderr: '', exited: false, done: Promise.resolve(-1), noReplace: !!encode, audioPath, audioOnly: true, stop: mix.cancel };
    job.done = mix.done.then((r) => {
      job.exited = true;
      // Sem nenhuma mensagem e código −1: o ffmpeg nem abriu.
      job.stderr = r.code === -1 && !r.stderr.trim() ? FFMPEG_MISSING : r.stderr;
      return r.code;
    });
    jobs.set(id, job);
    return { jobId: id, outPath: file, encoder: 'x264' as const };
  }
  let withAudio = false;
  // Só o vídeo: sem mixar nada, o MP4 sai sem a faixa de som.
  if (content !== 'video' && hasAudio(project)) {
    const af = await audioFilesFor(project);
    if ('cancelled' in af) return fail('Cancelado.');
    if ('error' in af) return fail(af.error);
    const m = await mixToFile(project, af.files, af.speech, span.frame0, span.frames, audioPath, !!encode?.loudness);
    if ('cancelled' in m) return fail('Cancelado.');
    if ('error' in m) return fail(m.error);
    withAudio = true;
  }
  let args: string[];
  let script: string;
  const encoder = encode?.quickSync && !encode.alpha && (await detectQsv(ffmpegPath())) ? 'qsv' : 'x264';
  try {
    // Projeto que abre arquivos demais para a linha de comando: o erro já vem em pt-BR.
    const input = { pixels: pixels === 'nv12' ? ('nv12' as const) : ('rgba' as const), ...(withAudio ? { audioFile: audioPath } : {}) };
    ({ args, script } = buildFfmpegArgs(project, tmpPath, scriptPath, encode ? { ...encode, encoder, ...(cache ? { range: cache.range } : {}), ...input } : input));
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  try {
    writeFileSync(scriptPath, script);
  } catch (e) {
    return fail(`Não consigo criar arquivos na pasta ${dirname(file)} (${e instanceof Error ? e.message : String(e)}). Escolha outra pasta.`);
  }
  let proc: ChildProcessWithoutNullStreams;
  try {
    proc = spawn(ffmpegPath(), args);
  } catch (e) {
    return fail(`Não consegui iniciar o ffmpeg: ${e instanceof Error ? e.message : String(e)}`);
  }
  // O cache de render roda enquanto a pessoa edita: prioridade baixa, como os proxies.
  if (cache && proc.pid) {
    try {
      setPriority(proc.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      /* sem permissão: segue normal */
    }
  }
  // Da tela Exportar (com ajustes de saída): o nome foi escolhido livre e nunca substitui nada.
  const job: ExportJob = { proc, outPath: file, tmpPath, scriptPath, stderr: '', exited: false, done: Promise.resolve(-1), noReplace: !!encode && !cache && !asked, cache: !!cache, audioPath };
  job.done = new Promise<number>((res) => {
    proc.on('close', (code) => {
      job.exited = true;
      res(code ?? -1);
    });
    proc.on('error', (e: NodeJS.ErrnoException) => {
      // ffmpeg ausente ou sem permissão: vira erro na tela, não travamento.
      job.exited = true;
      job.stderr += `\n${e.code === 'ENOENT' || e.code === 'EACCES' ? FFMPEG_MISSING : e.message}`;
      res(-1);
    });
  });
  proc.stderr.on('data', (d) => {
    job.stderr = (job.stderr + d).slice(-20_000);
  });
  proc.stdin.on('error', () => undefined);
  jobs.set(id, job);
  return { jobId: id, outPath: file, encoder };
});

/**
 * Quanto a exportação esperou o ffmpeg aceitar quadros (a entrada dele cheia: o codificador é quem está segurando).
 * Vai para o registro: separa a espera do codificador do custo de mandar o quadro de um processo para o outro.
 */
const ffmpegWait = { ms: 0, waits: 0, frames: 0 };

ipcMain.handle('export:frame', async (_e, jobId: number, frame: Uint8Array) => {
  const job = jobs.get(jobId);
  const stdin = job?.proc.stdin;
  if (!job || !stdin || job.exited || stdin.destroyed || !stdin.writable) return false;
  const ok = stdin.write(Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength));
  ffmpegWait.frames++;
  if (!ok) {
    const waited = performance.now();
    ffmpegWait.waits++;
    // Espera o ffmpeg consumir, mas desiste se ele fechar ou der erro (sem travar a exportação).
    await new Promise<void>((resolve) => {
      const done = () => {
        stdin.off('drain', done);
        stdin.off('error', done);
        stdin.off('close', done);
        resolve();
      };
      stdin.on('drain', done);
      stdin.on('error', done);
      stdin.on('close', done);
      void job.done.then(done);
    });
    ffmpegWait.ms += performance.now() - waited;
  }
  return !job.exited && !stdin.destroyed && stdin.writable;
});

/** Fim da exportação. `abandon`: a exportação falhou no meio; para o ffmpeg e não grava nada. */
ipcMain.handle('export:finish', async (_e, jobId: number, abandon?: boolean) => {
  const job = jobs.get(jobId);
  if (!job) return { ok: false, error: 'Exportação não encontrada.' };
  if (abandon) await stopFfmpeg(job);
  else if (!job.audioOnly) {
    // Só o áudio: quem fecha a entrada é o mixer, quando o som acaba.
    try {
      job.proc.stdin.end();
    } catch {
      /* já fechado */
    }
  }
  const code = await job.done;
  // Cancelado enquanto o ffmpeg finalizava o arquivo: é cancelamento, não falha.
  if (job.cancelling) {
    await job.cancelling;
    return { ok: false, cancelled: true };
  }
  const stderr = job.stderr.trim().slice(-2000);
  if (abandon || code !== 0) {
    jobs.delete(jobId);
    removeTemps(job);
    return { ok: false, error: abandon ? stderr : stderr || `ffmpeg saiu com código ${code}` };
  }
  // O ffmpeg terminou bem: o script de filtros e o som temporário não servem mais.
  removeQuietly(job.scriptPath);
  removeQuietly(audioPathOf(job));
  // Destino preso (player, antivírus): tenta de novo e, se continuar, grava como
  // "nome (1).mp4" em vez de perder o vídeo. Cancelar ou fechar nessa hora cancela.
  job.stopMove = new AbortController();
  const moving = moveIntoPlace(job.tmpPath, job.outPath, { signal: job.stopMove.signal, noReplace: job.noReplace });
  job.moving = moving;
  const moved = await moving;
  if ('cancelled' in moved) {
    await job.cancelling;
    return { ok: false, cancelled: true };
  }
  jobs.delete(jobId);
  if (job.cache) cacheSpace.auto();
  const name = basename(job.outPath);
  const what = job.audioOnly ? 'O áudio' : 'O vídeo';
  if ('error' in moved) {
    const where = moved.kept ? ` ${what} pronto ficou em ${moved.kept} (renomeie para ${extname(job.outPath) || '.mp4'}).` : '';
    return { ok: false, error: `Não consegui gravar ${name}: ${moved.error}.${where}` };
  }
  if (moved.fallback) {
    return {
      ok: true,
      outPath: moved.path,
      warning: job.noReplace
        ? `Apareceu um arquivo ${name} enquanto ${what.toLowerCase()} era feito; o Diretor não substitui arquivos e salvou este como ${basename(moved.path)}.`
        : `${name} está aberto em outro programa (ou protegido) e não pôde ser substituído. ${what} foi salvo como ${basename(moved.path)}.`,
    };
  }
  return { ok: true, outPath: moved.path };
});

/**
 * Registro das exportações em <dados do app>/exportacao.log: quanto tempo cada etapa levou (vídeos, desenho, 3D,
 * leitura do quadro, codificação), para entender uma exportação lenta na máquina da pessoa. Guarda só o fim (~400 KB).
 * Cada linha vai até 40 mil caracteres: com 20 mil, a de um vídeo de 9 minutos saía cortada antes do total das etapas.
 */
ipcMain.handle('export:log', (_e, line: string) => {
  if (typeof line !== 'string') return false;
  try {
    const dir = app.getPath('userData');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'exportacao.log');
    let old = '';
    try {
      old = readFileSync(file, 'utf8');
    } catch {
      /* primeiro registro */
    }
    // Junto com os tempos: a versão do app, onde a janela estava (no começo e no fim) e se o notebook estava na
    // bateria. Os três mudam muito o tempo e não dava para saber depois.
    const place = windowPlace();
    let onBattery: boolean | null = null;
    try {
      onBattery = powerMonitor.isOnBatteryPower();
    } catch {
      /* sem essa informação neste sistema */
    }
    const began = exportBeganAt || place;
    const extra = JSON.stringify({ app: app.getVersion(), janela: began === place ? place : `${began} → ${place}`, bateria: onBattery, ffmpegCheio: { ms: Math.round(ffmpegWait.ms), vezes: ffmpegWait.waits, quadros: ffmpegWait.frames } }).slice(1, -1);
    ffmpegWait.ms = ffmpegWait.waits = ffmpegWait.frames = 0;
    const full = line.startsWith('{') ? `{${extra},${line.slice(1)}` : line;
    const text = `${old}${new Date().toISOString()} ${full.slice(0, 40_000)}\n`;
    writeFileSync(file, text.length > 400_000 ? text.slice(text.indexOf('\n', text.length - 300_000) + 1) : text);
    return true;
  } catch {
    return false;
  }
});

ipcMain.on('export:preparing', (_e, on: unknown) => {
  preparing = on === true;
  exportPace();
});

ipcMain.handle('export:cancel', async (_e, jobId: number) => {
  const job = jobs.get(jobId);
  if (job) await abortExport(jobId, job);
  return true;
});

// ---------- tela Exportar ----------
/** O Quick Sync funciona neste computador? (a tela mostra a opção ligada ou explica por que não). */
ipcMain.handle('export:encoders', async () => ({ qsv: await detectQsv(ffmpegPath()) }));

// ---------- salvar quadro como imagem (a capa do vídeo) ----------
/** A pasta do último quadro salvo nesta sessão (o próximo abre nela). */
let lastFrameDir: string | null = null;

ipcMain.handle('frame:choosePath', async (_e, name: unknown) => {
  const file = typeof name === 'string' && name ? basename(name) : 'quadro.png';
  const opts = {
    title: 'Salvar quadro como imagem',
    defaultPath: join(lastFrameDir ?? app.getPath('pictures'), file),
    filters: [
      { name: 'Imagem PNG', extensions: ['png'] },
      { name: 'Imagem JPG', extensions: ['jpg', 'jpeg'] },
    ],
  };
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return null;
  // Sem extensão (ou outra): PNG, que é o que a imagem já é.
  const ext = extname(r.filePath).toLowerCase();
  return ['.png', '.jpg', '.jpeg'].includes(ext) ? r.filePath : `${r.filePath}.png`;
});

/** Grava o PNG do quadro; num .jpg, converte (qualidade 92). Grava num temporário e troca, como o projeto. */
ipcMain.handle('frame:write', async (_e, file: unknown, png: unknown) => {
  if (typeof file !== 'string' || !(png instanceof Uint8Array)) return { error: 'Pedido inválido.' };
  const ext = extname(file).toLowerCase();
  if (!['.png', '.jpg', '.jpeg'].includes(ext)) return { error: 'O quadro só sai em PNG ou JPG.' };
  let data: Buffer = Buffer.from(png);
  if (ext !== '.png') {
    const img = nativeImage.createFromBuffer(data);
    if (img.isEmpty()) return { error: 'Não consegui converter o quadro para JPG.' };
    data = img.toJPEG(92);
  }
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(tmp, data);
    renameSync(tmp, file);
    lastFrameDir = dirname(file);
    return { path: file };
  } catch (e) {
    removeQuietly(tmp);
    return { error: `Não consegui salvar em ${file}: ${e instanceof Error ? e.message : String(e)}` };
  }
});

/** Pasta padrão dos vídeos exportados: Vídeos\Diretor. */
ipcMain.handle('export:defaultDir', () => join(app.getPath('videos'), 'Diretor'));

ipcMain.handle('export:chooseDir', async (_e, current?: string) => {
  const opts = { title: 'Onde salvar os vídeos exportados', defaultPath: typeof current === 'string' && current ? current : app.getPath('videos'), properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});

/**
 * Caminho livre para um vídeo novo: "nome.mp4", ou "nome (2).mp4"... se já existe
 * um arquivo com esse nome ou outro vídeo da fila vai para ele. Cria a pasta.
 * `ext`: mp4, ou mp3 e wav no Só o áudio.
 */
ipcMain.handle('export:freePath', (_e, dir: string, name: string, taken: string[] = [], alt?: string, ext?: string) => {
  if (typeof dir !== 'string' || !dir || typeof name !== 'string' || !name) return { error: 'Pasta ou nome vazio.' };
  try {
    mkdirSync(dir, { recursive: true });
  } catch (e) {
    return { error: `Não consegui criar a pasta ${dir}: ${e instanceof Error ? e.message : String(e)}` };
  }
  const used = new Set((Array.isArray(taken) ? taken : []).map((t) => resolve(t).toLowerCase()));
  // Nome já usado: "Vídeo (YouTube).mp4" (o formato diz qual versão é), depois "Vídeo (YouTube 2).mp4"...
  for (let n = 1; n < 1000; n++) {
    const path = join(dir, candidateName(name, typeof alt === 'string' ? alt : undefined, n, typeof ext === 'string' ? ext : 'mp4'));
    if (!existsSync(path) && !used.has(resolve(path).toLowerCase())) return { path };
  }
  return { error: 'Nomes demais iguais nesta pasta.' };
});

/**
 * Primeira passada do volume: mede o som que a exportação vai ter. Com `mode` (Confortável ou Redes sociais),
 * acha também o ganho que chega ao volume dele com os picos segurados. Cancelável pelo mesmo número do pedido. { measure: null } = sem som para ajustar.
 */
const scans = new Map<number, { cancel: () => void }>();
ipcMain.handle('export:loudness', async (_e, reqId: number, project: Project, fps: number, mode?: unknown) => {
  const volume = volumeMode(mode) ?? 'original';
  if (!hasAudio(project)) return { measure: null };
  let cancelled = false;
  const ac = new AbortController();
  scans.set(reqId, { cancel: () => ((cancelled = true), ac.abort()) });
  try {
    const af = await audioFilesFor(project, ac.signal);
    if (cancelled || 'cancelled' in af) return { cancelled: true };
    if ('error' in af) return { error: af.error };
    const span = exportAudioFrames(project, fps);
    const plan = compileAudioPlan(project, af.speech);
    let failed = '';
    const scan = async (args: string[]) => {
      if (cancelled) return null;
      const run = mixToFfmpeg(ffmpegPath(), plan, af.files, span.frame0, span.frames, args, volume !== 'original');
      mixes.add(run);
      scans.set(reqId, { cancel: () => ((cancelled = true), run.cancel()) });
      const r = await run.done;
      mixes.delete(run);
      if (r.code === -2) cancelled = true;
      else if (r.code !== 0) failed = `Não consegui medir o volume: ${r.stderr.trim().split('\n').slice(-3).join(' ')}`;
      return r.code === 0 ? parseLoudness(r.stderr) : null;
    };
    let measure = await scan(loudnessScanArgs());
    const goal = loudnessToApply(volume, measure)?.target;
    if (measure && goal !== undefined) measure = await fitLimiter(measure, goal, (gain) => scan(limiterScanArgs(gain)));
    if (cancelled) return { cancelled: true };
    if (failed) return { error: failed };
    return { measure };
  } finally {
    scans.delete(reqId);
  }
});
ipcMain.handle('export:loudnessCancel', (_e, reqId: number) => {
  const scan = scans.get(reqId);
  if (!scan) return false;
  scans.delete(reqId);
  scan.cancel();
  return true;
});

// ---------- Claude Desktop ----------
/**
 * Como o Claude Desktop inicia o servidor MCP: o próprio executável do Diretor
 * rodando como Node (ELECTRON_RUN_AS_NODE), então não precisa instalar o Node.
 * No instalador, o servidor fica fora do app.asar para poder ser executado.
 */
function mcpEntry(): McpEntry {
  return { command: process.execPath, args: [unpackedPath(join(__dirname, '..', 'mcp', 'server.cjs'))], env: { ELECTRON_RUN_AS_NODE: '1' } };
}

/** O mesmo servidor, marcado com quem o usa no chat do painel (o editor mostra o nome certo e sabe quem fez cada proposta). */
function chatMcpEntry(kind: AiKind): McpEntry {
  const e = mcpEntry();
  return { ...e, env: { ...e.env, DIRETOR_CLIENT: kind, DIRETOR_BRIDGE_FILE: bridgeFilePath() } };
}

/**
 * O Claude Desktop está aberto? No Windows, a resposta vem do PowerShell, que custa caro
 * para rodar a cada 5 s com o cartão na tela: uma consulta por vez (quem chega durante uma
 * espera por ela), e a resposta vale por `maxAgeMs` depois de chegar (curto quando a pessoa
 * acabou de voltar para a janela ou clicou em Conectar). O tempo é o do performance.now(),
 * que não volta quando alguém acerta o relógio do computador.
 */
let runningCheck: { at: number; pending: boolean; result: Promise<boolean | null> } | null = null;
function claudeRunning(maxAgeMs: number): Promise<boolean | null> {
  if (runningCheck && (runningCheck.pending || performance.now() - runningCheck.at <= maxAgeMs)) return runningCheck.result;
  const check = { at: performance.now(), pending: true, result: claudeDesktopRunning() };
  void check.result.then(() => {
    check.pending = false;
    check.at = performance.now();
  });
  runningCheck = check;
  return check.result;
}

ipcMain.handle('claude:status', async (_e, fresh?: unknown) => {
  const entry = mcpEntry();
  const configs = readClaudeConfigs(claudeConfigDirs(), entry);
  // Só o cartão com os passos usa (sem o Claude, já conectado ou com o arquivo com erro, não precisa).
  const steps = configs.length > 0 && !configs.every((c) => c.state === 'connected') && !configs.every((c) => c.state === 'invalid');
  return { configs, serverFound: existsSync(entry.args[0]), claudeRunning: steps ? await claudeRunning(fresh === true ? 1000 : 15_000) : null };
});

ipcMain.handle('claude:connect', async () => {
  const entry = mcpEntry();
  if (!existsSync(entry.args[0])) return { error: `Não encontrei o servidor do Claude em ${entry.args[0]}. Instale o Diretor de novo.` };
  // Aberto ou não na hora do clique: muda o que o cartão diz para fazer depois.
  const [results, running] = await Promise.all([connectClaude(claudeConfigDirs(), entry), claudeRunning(1000)]);
  return { results, claudeRunning: running };
});

/** O trecho para colar à mão no claude_desktop_config.json. */
ipcMain.handle('claude:copyConfig', () => {
  clipboard.writeText(JSON.stringify({ mcpServers: { diretor: mcpEntry() } }, null, 2));
  return true;
});

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  packaged: app.isPackaged,
  ffmpeg: ffmpegPath(),
  mcp: mcpEntry(),
  bridgeFile: bridgeFilePath(),
  platform: process.platform,
}));

ipcMain.handle('shell:showItem', (_e, p: string) => shell.showItemInFolder(p));
// Abre uma página no navegador da pessoa (só https, e nunca um caminho de arquivo).
ipcMain.handle('shell:openUrl', (_e, url: string) => {
  if (typeof url === 'string' && /^https:\/\//i.test(url)) void shell.openExternal(url);
});

// ---------- chat com a IA (Claude Code e Codex instalados no computador) ----------
/** Pasta de trabalho da IA: vazia de propósito (nenhum projeto ou CLAUDE.md de outro lugar entra na conversa). */
function aiDir(): string {
  const d = join(app.getPath('userData'), 'ia');
  mkdirSync(d, { recursive: true });
  return d;
}

const aiRuns = new Map<string, { stop: () => void }>();
const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

ipcMain.handle('ai:status', async () => {
  const dir = aiDir();
  const codex = await findChatCodex(dir);
  const runtime = codex ? await codexRuntime(codex, dir) : undefined;
  return {
    claude: findCli('claude')?.path ?? null,
    codex: codex?.path ?? null,
    platform: process.platform,
    codexModel: codexDefaultModel(runtime, codexConfiguredModel()),
    codexModels: runtime?.models ?? null,
  };
});

ipcMain.handle(
  'ai:send',
  async (
    e,
    { id, kind, text, sessionId, images = [], model, effort }: { id: string; kind: AiKind; text: string; sessionId?: string; images?: AiImage[]; model?: string; effort?: Effort },
  ) => {
    if (kind !== 'claude' && kind !== 'codex') return { error: 'Assistente desconhecido.' };
    if (aiRuns.has(id)) return { error: 'Esta mensagem já está sendo respondida.' };
    const dir = aiDir();
    let launch: ReturnType<typeof findCli> = null;
    let runtime: Awaited<ReturnType<typeof codexRuntime>> | undefined;
    if (kind === 'codex') {
      // A descoberta do CLI pode demorar. Reserve o id para que Parar também
      // funcione antes de existir um processo respondendo a esta mensagem.
      let stopped = false;
      aiRuns.set(id, { stop: () => { stopped = true; } });
      try {
        launch = await findChatCodex(dir);
        if (launch && !stopped) runtime = await codexRuntime(launch, dir);
      } finally {
        aiRuns.delete(id);
      }
      if (stopped || e.sender.isDestroyed()) {
        if (!e.sender.isDestroyed()) e.sender.send('ai:event', { id, ev: { type: 'done', ok: false } });
        return { ok: true, path: launch?.path };
      }
    } else {
      launch = findCli(kind);
    }
    if (!launch) return { error: 'not_found' };
    const imgs = images.filter((i) => IMAGE_EXT[i.mime] && typeof i.data === 'string').slice(0, 8);
    const temp: string[] = [];
    let args: string[];
    let input: string;
    if (kind === 'claude') {
      const cfg = join(dir, 'mcp.json');
      writeFileSync(cfg, JSON.stringify({ mcpServers: { diretor: chatMcpEntry('claude') } }, null, 2));
      // Modelo e raciocínio: claudeArgs/codexArgs só aceitam valores da lista do chat.
      args = claudeArgs({ mcpConfigFile: cfg, sessionId, model, effort });
      input = claudeInput(text, imgs);
    } else {
      // O Codex recebe imagens como arquivos: ficam numa pasta temporária até a resposta terminar.
      const imgDir = join(dir, 'imagens');
      if (imgs.length) mkdirSync(imgDir, { recursive: true });
      imgs.forEach((img, n) => {
        const f = join(imgDir, `${randomBytes(6).toString('hex')}-${n}.${IMAGE_EXT[img.mime]}`);
        writeFileSync(f, Buffer.from(img.data, 'base64'));
        temp.push(f);
      });
      args = codexArgs({ mcp: chatMcpEntry('codex'), cwd: dir, sessionId, imageFiles: temp, model, effort, runtime, configuredModel: codexConfiguredModel() });
      input = text || 'Veja a imagem.';
    }
    const sender = e.sender;
    const run = runAssistant({
      kind,
      launch,
      args,
      input,
      cwd: dir,
      onEvent: (ev) => {
        if (!sender.isDestroyed()) sender.send('ai:event', { id, ev });
        if (ev.type !== 'done') return;
        aiRuns.delete(id);
        for (const f of temp) removeQuietly(f);
      },
    });
    aiRuns.set(id, run);
    return { ok: true, path: launch.path };
  },
);

ipcMain.handle('ai:stop', (_e, id: string) => {
  aiRuns.get(id)?.stop();
});

/** Ids de conversa dos dois programas: UUIDs (nada de "/" ou "..", que mudariam o caminho). */
const AI_SESSION_ID = /^[0-9a-zA-Z-]{8,64}$/;

/** "Nova conversa": apaga do computador as transcrições que o Claude Code ou o Codex guardaram da conversa antiga. */
ipcMain.handle('ai:forget', (_e, { kind, sessionIds }: { kind: AiKind; sessionIds?: string[] }) => {
  if (kind !== 'claude' && kind !== 'codex') return;
  const ids = (Array.isArray(sessionIds) ? sessionIds : []).filter((s) => typeof s === 'string' && AI_SESSION_ID.test(s));
  const dir = aiDir();
  // Logo depois de Parar, o programa pode ainda estar fechando (Windows segura o arquivo): tenta de novo.
  if (!forgetChatSessions(kind, ids, dir)) {
    setTimeout(() => {
      if (!forgetChatSessions(kind, ids, dir)) setTimeout(() => forgetChatSessions(kind, ids, dir), 8_000);
    }, 2_000);
  }
});

function stopAllAi(): void {
  for (const r of aiRuns.values()) r.stop();
}

/** Imagens que foram para o Codex: não ficam no disco depois (nem se o Diretor fechou no meio de uma resposta). */
function clearAiImages(): void {
  try {
    rmSync(join(app.getPath('userData'), 'ia', 'imagens'), { recursive: true, force: true });
  } catch {
    /* em uso: fica para a próxima vez */
  }
}

/** Abre uma janela do PowerShell (que a pessoa vê) para instalar ou entrar na conta (ou, para o Claude Code, instalar o Git). */
ipcMain.handle('ai:terminal', async (_e, { kind, action }: { kind: AiKind; action: TerminalAction }) => {
  if (process.platform !== 'win32') return { error: 'Abra um terminal e rode o programa para entrar na conta.' };
  if (kind !== 'claude' && kind !== 'codex') return { error: 'Pedido inválido.' };
  if (action !== 'install' && action !== 'login' && !(action === 'git' && kind === 'claude') && !(action === 'update' && kind === 'codex')) return { error: 'Pedido inválido.' };
  const cli = kind === 'codex' && action === 'login' ? await findChatCodex(aiDir()) : findCli(kind);
  // O script vai codificado (sem problema de aspas) e o caminho do programa vai por variável, nunca no texto.
  const encoded = Buffer.from(terminalScript(kind, action), 'utf16le').toString('base64');
  // "start" do cmd abre uma janela de console de verdade, com teclado, que fica aberta (-NoExit)
  // até a pessoa fechar, mesmo se o Diretor fechar antes. (Com detached, o PowerShell não ganha janela.)
  const p = spawn('cmd.exe', ['/d', '/c', `start "Diretor" powershell.exe -NoProfile -NoExit -ExecutionPolicy Bypass -EncodedCommand ${encoded}`], {
    windowsVerbatimArguments: true,
    windowsHide: true,
    // A janela abre na pasta do chat (a mesma das conversas), não na pasta instalada do Diretor:
    // é por ela que o Claude Code pergunta "você confia nesta pasta?".
    cwd: aiDir(),
    stdio: 'ignore',
    env: { ...process.env, DIRETOR_CLI: cli?.path ?? '' },
  });
  p.on('error', () => undefined);
  return { ok: true };
});

/**
 * Ditado por voz: aperta Windows+H, que abre a digitação por voz do próprio Windows no campo
 * com o cursor (a caixa do chat). Gratuito e em português; nada passa pelo Diretor.
 * Um PowerShell fica aberto em segundo plano depois do primeiro uso, para a tecla sair na hora.
 */
let voiceShell: ChildProcessWithoutNullStreams | null = null;
let lastDictate = 0;
ipcMain.handle('voice:dictate', () => {
  if (process.platform !== 'win32') return { error: 'O ditado por voz usa o Windows+H do Windows.' };
  // Dois pedidos seguidos abririam e fechariam o painel do ditado.
  if (performance.now() - lastDictate < 800) return { ok: true };
  lastDictate = performance.now();
  if (!voiceShell || voiceShell.exitCode !== null) {
    voiceShell = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true });
    voiceShell.on('error', () => (voiceShell = null));
    voiceShell.stdout.resume();
    voiceShell.stderr.resume();
    voiceShell.stdin.on('error', () => undefined);
    voiceShell.stdin.write(
      "Add-Type -Namespace DiretorVoz -Name Teclas -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte b, byte s, uint f, System.UIntPtr e);'\n",
    );
  }
  voiceShell.stdin.write(
    // Solta o Ctrl e o Shift antes (Ctrl+Shift+Windows+H não abre o ditado), depois Windows+H.
    '$z=[System.UIntPtr]::Zero; foreach ($k in 0x11,0xA2,0xA3,0x10,0xA0,0xA1) { [DiretorVoz.Teclas]::keybd_event($k,0,2,$z) }; [DiretorVoz.Teclas]::keybd_event(0x5B,0,0,$z); [DiretorVoz.Teclas]::keybd_event(0x48,0,0,$z); [DiretorVoz.Teclas]::keybd_event(0x48,0,2,$z); [DiretorVoz.Teclas]::keybd_event(0x5B,0,2,$z)\n',
  );
  return { ok: true };
});

// ---------- janela ----------
const WINDOW_MIN_WIDTH = 760;
const WINDOW_MIN_HEIGHT = 560;

/** Encaixa somente o Diretor, sem mudar a janela que estiver ao lado. */
ipcMain.handle('window:dockLeft', (event) => {
  const window = win;
  if (!window || event.sender !== window.webContents || event.senderFrame !== event.sender.mainFrame) return false;
  // Confira o monitor antes de desmaximizar, pois a janela restaurada pode voltar para outro.
  const { workArea } = screen.getDisplayMatching(window.getBounds());
  if (workArea.width < WINDOW_MIN_WIDTH || workArea.height < WINDOW_MIN_HEIGHT) return false;
  const bounds = { ...workArea, width: Math.max(WINDOW_MIN_WIDTH, Math.floor(workArea.width / 2)) };
  const dock = () => {
    if (window.isDestroyed()) return;
    if (window.isMaximized()) window.unmaximize();
    window.setBounds(bounds);
  };
  if (window.isFullScreen()) {
    // No macOS, só podemos reposicionar a janela depois de ela sair da tela cheia.
    window.once('leave-full-screen', dock);
    window.setFullScreen(false);
  } else {
    dock();
  }
  return true;
});

function createWindow(): void {
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: WINDOW_MIN_WIDTH,
    minHeight: WINDOW_MIN_HEIGHT,
    backgroundColor: '#16181c',
    title: 'Diretor',
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? undefined : { color: '#16181c', symbolColor: '#dfe7f0', height: 52 },
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  const dev = process.env.DIRETOR_DEV_URL;
  if (dev) void win.loadURL(dev);
  else void win.loadFile(join(__dirname, '..', 'renderer', 'index.html'));
  // Ctrl (ou Cmd) com + e −: zoom da linha do tempo, nunca da página. Sem esta interceptação, o menu
  // padrão do Electron dá zoom na página inteira (e o Chromium guarda esse zoom): a interface encolhe,
  // a prévia parece crescer e Ctrl+(+) "não volta". Ctrl+0 volta a página ao tamanho normal na hora.
  win.webContents.on('before-input-event', (event, input) => {
    // Ctrl+Q (apagar antes) e Ctrl+W (só lembra que o apagar depois é Ctrl+P): o menu padrão não fecha a janela nem sai com elas.
    if ((input.type === 'keyDown' || input.type === 'rawKeyDown') && win && !win.isDestroyed()) win.webContents.setIgnoreMenuShortcuts(editorOwnsKey(input));
    const action = zoomKeyAction(input);
    if (!action || !win || win.isDestroyed()) return;
    event.preventDefault();
    if (action === 'reset') win.webContents.setZoomLevel(0);
    else win.webContents.send('window:zoomKey', action);
  });
  // Um zoom de página que ficou guardado (de antes desta correção) volta ao normal ao abrir.
  win.webContents.on('did-finish-load', () => {
    if (win && !win.isDestroyed() && win.webContents.getZoomLevel() !== 0) win.webContents.setZoomLevel(0);
  });
  // Fechar: antes, a interface grava o que ainda não foi salvo sozinho (os projetos se salvam sozinhos e
  // nada se perde ao fechar). Com a interface travada ou caída, fecha depois de alguns segundos mesmo assim.
  let flushedForClose = false;
  win.on('close', (event) => {
    const w = win;
    if (flushedForClose || !w || w.isDestroyed() || w.webContents.isCrashed() || w.webContents.isLoading()) return;
    event.preventDefault();
    const flush = w.webContents.executeJavaScript('window.__diretorFlush ? window.__diretorFlush() : true', true).catch(() => false);
    void Promise.race([flush, new Promise((ok) => setTimeout(ok, 6000))]).then(() => {
      if (w.isDestroyed()) return;
      flushedForClose = true;
      w.close();
    });
  });
  // Fechar ou recarregar com algo que se perderia: a interface segura (beforeunload) e aqui perguntamos.
  win.webContents.on('will-prevent-unload', (event) => {
    const exporting = [...jobs.values()].some((j) => !j.cache);
    const downloading = downloader.active();
    const choice = dialog.showMessageBoxSync(
      win!,
      exporting
        ? {
            type: 'question',
            buttons: ['Sair e cancelar a exportação', 'Continuar'],
            defaultId: 1,
            cancelId: 1,
            title: 'Exportação em andamento',
            message: 'Uma exportação está em andamento.',
            detail: 'Se sair agora, ela será cancelada e o arquivo de destino não será alterado. Ajustes num rascunho do Claude que ainda não foram aceitos, se houver, também se perdem (o resto do projeto já está salvo).',
          }
        : downloading
          ? {
              type: 'question',
              buttons: ['Sair e cancelar os downloads', 'Continuar'],
              defaultId: 1,
              cancelId: 1,
              title: 'Download em andamento',
              message: downloading === 1 ? 'Um vídeo ainda está sendo baixado.' : `${downloading} vídeos ainda estão sendo baixados.`,
              detail: 'Se sair agora, os downloads em andamento serão cancelados (o que já terminou fica na pasta). Ajustes num rascunho do Claude que ainda não foram aceitos, se houver, também se perdem (o resto do projeto já está salvo).',
            }
          : {
              type: 'question',
              buttons: ['Sair sem guardar', 'Cancelar'],
              defaultId: 1,
              cancelId: 1,
              title: 'Mudanças que se perderiam',
              message: 'Algumas mudanças ainda não estão no projeto.',
              detail:
                'Ajustes seus num rascunho do Claude só entram no projeto depois de Aceitar. Se o Diretor não conseguiu salvar o projeto (o aviso aparece no alto, ao lado do nome), as últimas mudanças também se perdem. Para guardar, cancele e aceite o rascunho (ou confira o aviso).',
            },
    );
    if (choice === 0) event.preventDefault();
    else {
      // Ficou aberto: na próxima vez que fechar, a interface salva de novo antes.
      flushedForClose = false;
      // Se era o reinício para atualizar, a versão nova fica para depois.
      fechamentoCancelado();
    }
  });
  win.webContents.on('did-start-loading', () => {
    failPending('O editor recarregou. Chame a ferramenta de novo.');
    stopAllAi();
    void abortAllExports();
    void downloader.stopAll();
  });
  win.webContents.on('render-process-gone', () => {
    failPending('A interface do editor fechou inesperadamente. Abra o editor e tente de novo.');
    stopAllAi();
    void abortAllExports();
    void downloader.stopAll();
  });
  win.on('closed', () => {
    win = null;
    failPending('O editor foi fechado.');
    stopAllAi();
    void abortAllExports();
    void downloader.stopAll();
  });
}

let closeBridge: (() => void) | null = null;

// Testes: um perfil próprio, para não esbarrar num Diretor de verdade aberto na mesma máquina.
if (process.env.DIRETOR_USER_DATA) app.setPath('userData', process.env.DIRETOR_USER_DATA);

// Uma instância só: duas brigariam pelo arquivo da ponte e o Claude falaria com a errada.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  protocol.handle('media', serveMedia);
  createWindow();
  clearAiImages();
  phone.start();
  // A limpeza do cache espera o projeto abrir (as cópias dele ficam protegidas) e a prévia começar.
  setTimeout(() => cacheSpace.auto(), Number(process.env.DIRETOR_CACHE_CLEAN_MS) >= 0 && process.env.DIRETOR_CACHE_CLEAN_MS ? Number(process.env.DIRETOR_CACHE_CLEAN_MS) : 30_000);
  iniciarAtualizacao({
    janela: () => win,
    // O que um reinício sozinho (para atualizar) interromperia, do lado do processo principal.
    ocupado: () => {
      if ([...jobs.values()].some((j) => !j.cache)) return 'Exportando um vídeo';
      if (phone.active()) return 'Fazendo um pedido do celular';
      if (screenRecord.active()) return 'Gravando a tela';
      if (downloader.active()) return 'Baixando vídeos';
      if (aiRuns.size) return 'A IA está respondendo';
      if (covers.active()) return 'A IA está respondendo';
      if (moments.active()) return 'Lendo um vídeo do YouTube';
      if (pending.size) return 'O Claude está mexendo no projeto';
      if (scans.size) return 'Medindo o volume';
      if (proxies.active()) return 'Preparando a prévia leve dos vídeos';
      if (audioCache.active()) return 'Preparando a forma de onda';
      return null;
    },
  });
  try {
    const b = await startBridge(bridgeFilePath(), askRenderer);
    closeBridge = b.close;
  } catch (e) {
    console.error('Ponte MCP não iniciou:', e);
  }
});

app.on('window-all-closed', () => {
  closeBridge?.();
  stopAllAi();
  voiceShell?.kill();
  voiceEngineInstance?.stop();
  app.quit();
});

// Sair no meio de uma exportação, de um download ou de um proxy: espera o ffmpeg (e o yt-dlp) parar e os temporários sumirem.
app.on('will-quit', (event) => {
  clearAiImages();
  screenRecord.stop();
  // Uma medida de volume no meio: o ffmpeg dela não fica rodando sozinho.
  for (const scan of scans.values()) scan.cancel();
  scans.clear();
  tracker.stopAll();
  edgeTracker.stopAll();
  solver.stopAll();
  erases.stopAll();
  cutouts.stopAll();
  separating.stopAll();
  covers.stopAll();
  moments.stopAll();
  styles.stopAll();
  phone.stop();
  if (!jobs.size && !downloader.active() && !proxies.active() && !audioCache.active()) return;
  event.preventDefault();
  void Promise.all([abortAllExports(), downloader.stopAll(), proxies.stopAll(), audioCache.stopAll()]).finally(() => app.quit());
});
