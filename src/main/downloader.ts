// Página "Mídia e Baixar": baixa vídeos da internet (YouTube, TikTok, Instagram e o que mais o
// yt-dlp conhece) para editar no Diretor.
//
// O baixador é o yt-dlp oficial, baixado do GitHub na primeira vez que a pessoa usa a página (o
// SHA-256 é conferido com a lista publicada na mesma versão) e guardado na pasta de dados do
// Diretor. Ele se atualiza sozinho (os sites mudam e versões velhas param de funcionar): no máximo
// uma conferência por dia, antes de analisar um link, e no botão "Atualizar o baixador".
//
// Para o YouTube, o yt-dlp precisa rodar JavaScript: ele usa o Deno, se o computador tiver, ou o
// próprio Diretor rodando como Node (ELECTRON_RUN_AS_NODE), com o modelo de permissões do Node
// (sem acesso a arquivos nem a programas).
//
// Velocidade: vários pedaços ao mesmo tempo (DASH/HLS), e o JSON da análise é reaproveitado no
// download (o link não é lido duas vezes). O aria2c não é usado: com ele, o yt-dlp só avisa o
// andamento no fim, e a barra ficaria parada o download inteiro.
//
// Variáveis de ambiente (testes):
// - DIRETOR_YTDLP=<caminho>: usa esse yt-dlp e não baixa nem atualiza nada.
// - DIRETOR_PEDACO_PELO_YTDLP=1: o pedaço sai sempre pelo --download-sections do yt-dlp (o caminho de HLS/DASH).
// - DIRETOR_PEDACO_PARTE=<bytes>: tamanho das partes pedidas ao site no pedaço (no app, 10 MB).
//
// Só um pedaço do vídeo: o yt-dlp lê o vídeo (sem baixar) e o ffmpeg do Diretor baixa só o pedaço, por
// um intermediário local que pede ao site em partes de 10 MB (src/main/rangeProxy.ts; ver o porquê lá).
import { app, type BrowserWindow, clipboard, dialog, ipcMain, net } from 'electron';
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, delimiter, extname, join } from 'node:path';
import {
  AGE_LOGIN_ERROR,
  analyzeArgs,
  browserProfileDirs,
  type CookieBrowser,
  COOKIE_BROWSERS,
  type DownloadMode,
  downloadArgs,
  type FfProgress,
  friendlyError,
  isAgeGate,
  needsLogin,
  parseInfo,
  parseLine,
  parseVersion,
  pickEntry,
  type ProgressEvent,
  readFfProgress,
  type Section,
  sectionFfmpegArgs,
  sectionOutputName,
  sectionPlan,
  sectionProgress,
  sectionResolveArgs,
  sha256For,
  suggestsUpdate,
  type VideoInfo,
  ytDlpAsset,
} from '../core/download';
import { type RangeProxy, startRangeProxy } from './rangeProxy';

const RELEASES = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** A análise (com os endereços dos arquivos) vale por pouco tempo: no YouTube, os endereços expiram em algumas horas. */
const ANALYSIS_TTL_MS = 60 * 60 * 1000;

export type DownloadEvent =
  | ProgressEvent
  | { type: 'started' }
  | { type: 'done'; ok: true; path: string }
  | { type: 'done'; ok: false; cancelled?: boolean; error?: string; update?: boolean };

export type ToolStatus = {
  /** O baixador está pronto para usar. */
  installed: boolean;
  version: string | null;
  /** O que ele está fazendo agora (a tela mostra e espera). */
  busy: null | 'installing' | 'updating';
  /** Bytes recebidos e total, durante a instalação ou atualização. */
  received?: number;
  total?: number;
  /** O Diretor não sabe baixar o yt-dlp para este sistema (nem há um no PATH). */
  unsupported?: boolean;
};

type Job = {
  /** O programa rodando agora (yt-dlp ou ffmpeg), para parar ao cancelar. */
  proc: ChildProcess | null;
  proxy: RangeProxy | null;
  /** Arquivos pela metade fora da pasta de trabalho (o pedaço sendo gravado na pasta escolhida). */
  leftovers: string[];
  dir: string;
  cancelled: boolean;
  done: Promise<void>;
};

type DoneEvent = Extract<DownloadEvent, { type: 'done' }>;

/** O pedaço pedido pela tela, conferido (null: o vídeo inteiro; 'invalid': não serve). */
function validSection(v: unknown): Section | null | 'invalid' {
  if (v === null || v === undefined) return null;
  const o = v as { start?: unknown; end?: unknown };
  if (typeof o !== 'object' || typeof o.start !== 'number' || typeof o.end !== 'number' || !Number.isFinite(o.start) || !Number.isFinite(o.end)) return 'invalid';
  const start = Math.max(0, o.start);
  return o.end > start ? { start, end: o.end } : 'invalid';
}

/** Um nome que ainda não existe na pasta: "nome.mp4", "nome (2).mp4"... */
function freeName(path: string): string {
  if (!existsSync(path)) return path;
  const ext = extname(path);
  const stem = path.slice(0, path.length - ext.length);
  for (let i = 2; i < 1000; i++) {
    const p = `${stem} (${i})${ext}`;
    if (!existsSync(p)) return p;
  }
  return `${stem} (${Date.now()})${ext}`;
}

/** O erro do pedaço em português: do site (pelo intermediário) ou do ffmpeg. */
function sectionError(failure: string | null, stderr: string): string {
  if (failure) {
    const f = failure
      .replace(/ECONNRESET|socket hang up/i, 'connection reset')
      .replace(/ETIMEDOUT/i, 'timed out')
      .replace(/ENOTFOUND|EAI_AGAIN/i, 'getaddrinfo');
    return friendlyError(`ERROR: [download] Got error: ${f}`);
  }
  const msg = friendlyError(stderr);
  return msg.startsWith('Não consegui baixar:') ? msg.replace('Não consegui baixar:', 'Não consegui baixar o pedaço:') : msg;
}

type Deps = { ffmpegPath: () => string | null; getWindow: () => BrowserWindow | null };

/** Apaga sem lançar erro. No Windows, o arquivo pode ficar preso por alguns instantes depois que o programa fecha. */
async function quietRm(path: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    try {
      rmSync(path, { recursive: true, force: true });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

/** Procura um programa no PATH (com as extensões do Windows). */
function which(name: string): string | null {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean) : [''];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const f = join(dir.replace(/^"|"$/g, ''), name + ext.toLowerCase());
      try {
        if (statSync(f).isFile()) {
          if (process.platform !== 'win32') accessSync(f, constants.X_OK);
          return f;
        }
      } catch {
        /* não está aqui */
      }
    }
  }
  return null;
}

export function registerDownloader(deps: Deps): { active: () => number; stopAll: () => Promise<void> } {
  const toolsDir = () => join(app.getPath('userData'), 'ferramentas');
  const workDir = () => join(app.getPath('userData'), 'baixando');
  const asset = ytDlpAsset(process.platform, process.arch);
  const ownFile = () => join(toolsDir(), process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  const checkedFile = () => join(toolsDir(), 'yt-dlp-conferido.json');
  const fixed = process.env.DIRETOR_YTDLP || null;

  const jobs = new Map<string, Job>();
  const analyses = new Map<string, { file: string; at: number; url: string }>();
  let version: string | null = null;
  let busy: ToolStatus['busy'] = null;
  let progress: { received: number; total: number } | null = null;
  let toolTask: Promise<{ ok: true } | { error: string }> | null = null;

  // Restos de uma sessão anterior (o Diretor fechou no meio de um download) saem no primeiro uso.
  // (Não na abertura: aqui a pasta de dados ainda pode mudar, nos testes.)
  let cleaned = false;
  const freshWorkDir = (): string => {
    if (!cleaned) {
      cleaned = true;
      try {
        rmSync(workDir(), { recursive: true, force: true });
      } catch {
        /* fica para a próxima */
      }
    }
    return workDir();
  };

  const send = (channel: string, payload: unknown) => {
    const w = deps.getWindow();
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  };

  const ytPath = (): string | null => {
    if (fixed) return fixed;
    if (existsSync(ownFile())) return ownFile();
    // Sistema para o qual não há yt-dlp oficial: usa o do PATH, se houver.
    return asset ? null : which('yt-dlp');
  };

  /** Ambiente do yt-dlp: o Diretor serve de Node para os desafios do YouTube; saída em UTF-8. */
  const ytEnv = (): NodeJS.ProcessEnv => ({ ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' });

  const spawnYt = (args: string[]): ChildProcess =>
    spawn(ytPath()!, args, { env: ytEnv(), windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });

  const exited = (p: ChildProcess) => p.exitCode !== null || p.signalCode !== null;
  /** Espera o processo sair, até `ms`. */
  const exitWithin = (p: ChildProcess, ms: number): Promise<boolean> =>
    exited(p)
      ? Promise.resolve(true)
      : new Promise((resolve) => {
          const t = setTimeout(() => resolve(exited(p)), ms);
          p.once('exit', () => (clearTimeout(t), resolve(true)));
        });
  /** Roda um comando do sistema e devolve a saída (vazia se ele falhar), sem travar a janela. */
  const capture = (cmd: string, args: string[], timeoutMs = 10_000): Promise<string> =>
    new Promise((resolve) => {
      let out = '';
      try {
        const c = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        const t = setTimeout(() => c.kill(), timeoutMs);
        c.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
        c.on('error', () => (clearTimeout(t), resolve('')));
        c.on('close', () => (clearTimeout(t), resolve(out)));
      } catch {
        resolve('');
      }
    });

  /**
   * Para o yt-dlp e tudo o que ele abriu (o ffmpeg, por exemplo). No Windows, o yt-dlp.exe é um pacote que
   * se descompacta numa pasta temporária e abre uma cópia de si, que faz o trabalho: parando primeiro
   * essa cópia (e o que ela abriu), o pacote apaga a pasta temporária antes de sair. Se ele não sair, para tudo.
   */
  const killTree = async (p: ChildProcess): Promise<void> => {
    if (exited(p) || !p.pid) return;
    const pid = p.pid;
    if (process.platform === 'win32') {
      const kids = (
        await capture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | ForEach-Object { $_.ProcessId }`])
      )
        .split(/\s+/)
        .filter((x) => /^\d+$/.test(x));
      for (const k of kids) await capture('taskkill', ['/pid', k, '/T', '/F']);
      if (await exitWithin(p, kids.length ? 5000 : 0)) return;
      await capture('taskkill', ['/pid', String(pid), '/T', '/F']);
      await exitWithin(p, 5000);
      return;
    }
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      p.kill('SIGTERM');
    }
    if (await exitWithin(p, 2000)) return;
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      p.kill('SIGKILL');
    }
    await exitWithin(p, 2000);
  };

  /** Roda o yt-dlp até o fim e devolve as duas saídas. */
  const runYt = (args: string[], timeoutMs: number, onSpawn?: (p: ChildProcess) => void): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean; spawnError?: string }> =>
    new Promise((resolve) => {
      let p: ChildProcess;
      try {
        p = spawnYt(args);
      } catch (e) {
        resolve({ code: -1, stdout: '', stderr: '', timedOut: false, spawnError: e instanceof Error ? e.message : String(e) });
        return;
      }
      onSpawn?.(p);
      const out: Buffer[] = [];
      let err = '';
      let timedOut = false;
      let spawnError: string | undefined;
      const timer = setTimeout(() => {
        timedOut = true;
        void killTree(p);
      }, timeoutMs);
      p.stdout!.on('data', (d: Buffer) => out.push(d));
      p.stderr!.on('data', (d: Buffer) => (err = (err + d.toString('utf8')).slice(-40_000)));
      p.on('error', (e) => (spawnError = e.message));
      p.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? -1, stdout: Buffer.concat(out).toString('utf8'), stderr: err, timedOut, spawnError });
      });
    });

  const readVersion = async (): Promise<string | null> => {
    if (!ytPath()) return null;
    const r = await runYt(['--version'], 30_000);
    return r.code === 0 ? parseVersion(r.stdout) : null;
  };

  const status = (): ToolStatus => ({
    installed: !!ytPath(),
    version,
    busy,
    ...(progress ? { received: progress.received, total: progress.total } : {}),
    ...(!asset && !ytPath() ? { unsupported: true } : {}),
  });
  const pushStatus = () => send('download:tool', status());

  /** Um arquivo da versão mais nova do yt-dlp, com o andamento. */
  const fetchBytes = async (url: string, onProgress?: (received: number, total: number) => void): Promise<Buffer> => {
    const res = await net.fetch(url, { cache: 'no-store' });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || 0;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      onProgress?.(received, total);
    }
    return Buffer.concat(chunks);
  };

  const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

  const markChecked = () => {
    try {
      writeFileSync(checkedFile(), JSON.stringify({ at: Date.now() }));
    } catch {
      /* confere de novo na próxima vez */
    }
  };
  const lastChecked = (): number => {
    try {
      return Number(JSON.parse(readFileSync(checkedFile(), 'utf8')).at) || 0;
    } catch {
      return 0;
    }
  };

  /**
   * Instala ou atualiza: compara o SHA-256 do arquivo atual com a lista da versão mais nova e só
   * baixa se for diferente. O arquivo novo só entra no lugar depois de conferido.
   */
  const installOrUpdate = (kind: 'installing' | 'updating'): Promise<{ ok: true } | { error: string }> => {
    if (toolTask) return toolTask;
    if (fixed) return Promise.resolve({ ok: true });
    if (!asset) return Promise.resolve({ error: 'O Diretor não sabe baixar o baixador (yt-dlp) para este sistema. Instale o yt-dlp e deixe no PATH.' });
    if (kind === 'updating' && jobs.size) return Promise.resolve({ error: 'Espere os downloads em andamento terminarem para atualizar o baixador.' });
    busy = kind;
    progress = null;
    pushStatus();
    toolTask = (async (): Promise<{ ok: true } | { error: string }> => {
      try {
        let expected: string | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const sums = (await fetchBytes(`${RELEASES}/SHA2-256SUMS`)).toString('utf8');
            expected = sha256For(sums, asset);
            if (!expected) return { error: 'A lista de arquivos do baixador veio sem o arquivo para este sistema. Tente de novo mais tarde.' };
            if (existsSync(ownFile()) && sha256(readFileSync(ownFile())) === expected) {
              markChecked();
              return { ok: true };
            }
            let shown = 0;
            const bytes = await fetchBytes(`${RELEASES}/${asset}`, (received, total) => {
              progress = { received, total };
              // A tela não precisa de mais que uns 6 avisos por segundo.
              if (Date.now() - shown < 150) return;
              shown = Date.now();
              pushStatus();
            });
            // Uma versão nova pode sair entre os dois pedidos: tenta de novo (a lista e o arquivo têm de ser da mesma).
            if (sha256(bytes) !== expected) {
              if (attempt < 2) continue;
              return { error: 'O baixador veio diferente do publicado (o arquivo não confere). Tente de novo mais tarde.' };
            }
            mkdirSync(toolsDir(), { recursive: true });
            const tmp = `${ownFile()}.${randomBytes(3).toString('hex')}.novo`;
            writeFileSync(tmp, bytes);
            if (process.platform !== 'win32') chmodSync(tmp, 0o755);
            try {
              renameSync(tmp, ownFile());
            } catch (e) {
              await quietRm(tmp);
              throw e;
            }
            markChecked();
            return { ok: true };
          } catch (e) {
            if (attempt === 2) throw e;
          }
        }
        return { error: 'Não consegui baixar o baixador.' };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return {
          error:
            kind === 'installing'
              ? `Não consegui preparar o baixador (${msg}). Confira a internet e tente de novo. Se continuar, o antivírus pode estar bloqueando o yt-dlp.`
              : `Não consegui atualizar o baixador (${msg}). Confira a internet e tente de novo.`,
        };
      } finally {
        version = await readVersion();
        busy = null;
        progress = null;
        toolTask = null;
        pushStatus();
      }
    })();
    return toolTask;
  };

  /** Antes de usar: instala na primeira vez e confere se há versão nova uma vez por dia. */
  const ensureReady = async (): Promise<{ ok: true } | { error: string }> => {
    if (fixed) return existsSync(fixed) ? { ok: true } : { error: `DIRETOR_YTDLP aponta para um arquivo que não existe: ${fixed}` };
    if (!ytPath()) return installOrUpdate('installing');
    if (asset && !jobs.size && Date.now() - lastChecked() > CHECK_EVERY_MS) {
      // Sem internet para conferir, segue com o que tem: o download ainda pode funcionar.
      await installOrUpdate('updating');
    }
    return { ok: true };
  };

  /** A miniatura do vídeo, como data: (a interface não carrega imagens da internet). */
  const fetchThumb = async (url: string | null): Promise<string | null> => {
    if (!url || !/^https:\/\//i.test(url)) return null;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      const res = await net.fetch(url, { signal: ctrl.signal });
      clearTimeout(t);
      const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
      if (!res.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > 3 * 1024 * 1024) return null;
      return `data:${type};base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  };

  const validCookies = (c: unknown): CookieBrowser | null => ((COOKIE_BROWSERS as readonly unknown[]).includes(c) ? (c as CookieBrowser) : null);

  ipcMain.handle('download:status', async () => {
    if (!version && ytPath() && !busy) version = await readVersion();
    return { ...status(), defaultDir: app.getPath('downloads') };
  });

  ipcMain.handle('download:update', async () => {
    if (fixed) return { ok: true, version: (version = await readVersion()) };
    const before = version;
    const r = await installOrUpdate(ytPath() ? 'updating' : 'installing');
    if ('error' in r) return r;
    return { ok: true, version, changed: before !== version };
  });

  type Analyzed = { ok: true; info: VideoInfo; json: unknown } | { error: string; update?: boolean; raw?: string };

  /** Lê o link uma vez (com o login de um navegador, ou sem login). */
  const analyzeOnce = async (url: string, cookies: CookieBrowser | null): Promise<Analyzed> => {
    const r = await runYt(analyzeArgs({ url, jsRuntime: process.execPath, cookies }), 120_000);
    if (r.spawnError) return { error: `Não consegui abrir o baixador (${r.spawnError}). O antivírus pode ter bloqueado o yt-dlp: clique em "Atualizar o baixador".`, update: true };
    if (r.timedOut) return { error: 'O site demorou demais para responder. Tente de novo.' };
    let json: unknown = null;
    try {
      json = r.stdout.trim() ? JSON.parse(r.stdout) : null;
    } catch {
      json = null;
    }
    const info = json ? parseInfo(json) : null;
    if (!info || r.code !== 0) {
      const error = friendlyError(r.stderr || r.stdout);
      return { error, update: suggestsUpdate(error), raw: r.stderr || r.stdout };
    }
    return { ok: true, info, json };
  };

  /** Os navegadores que existem neste computador, na ordem de tentar (o Firefox primeiro). */
  const installedBrowsers = (): CookieBrowser[] =>
    browserProfileDirs(process.platform, process.env, app.getPath('home'))
      .filter((b) => existsSync(b.dir))
      .map((b) => b.browser);

  ipcMain.handle('download:analyze', async (_e, { url, cookies }: { url: string; cookies?: unknown }) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return { error: 'Isso não parece um link de vídeo.' };
    const ready = await ensureReady();
    if ('error' in ready) return ready;
    const chosen = validCookies(cookies);
    let r = await analyzeOnce(url, chosen);
    // Vídeo que pede conta (restrição de idade, login do Instagram): sem um navegador escolhido, tenta com o
    // login de cada navegador do computador. Só este vídeo usa o login; os outros continuam sem.
    let usedLogin: CookieBrowser | null = null;
    if ('error' in r && !chosen && r.raw && needsLogin(r.raw)) {
      const first = r;
      for (const b of installedBrowsers()) {
        const t = await analyzeOnce(url, b);
        if ('ok' in t) {
          r = t;
          usedLogin = b;
          break;
        }
      }
      if ('error' in r && first.raw && isAgeGate(first.raw)) r = { error: AGE_LOGIN_ERROR };
    }
    if ('error' in r) return { error: r.error, update: r.update };
    const { info, json } = r;
    if (!version) version = await readVersion();
    // Guarda a análise: o download usa este JSON e não lê o link de novo.
    const id = randomBytes(6).toString('hex');
    const dir = join(freshWorkDir(), 'analises');
    let saved = false;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${id}.json`), JSON.stringify(pickEntry(json)!.entry));
      saved = true;
    } catch {
      /* baixa pelo link, que funciona igual */
    }
    if (saved) analyses.set(id, { file: join(dir, `${id}.json`), at: Date.now(), url });
    return { ok: true, info, analysisId: saved ? id : null, thumb: await fetchThumb(info.thumbnail), login: usedLogin };
  });

  /**
   * Roda o yt-dlp baixando e acompanha o andamento. Devolve o fim (sem avisar a tela: quem chama limpa a
   * pasta de trabalho antes). Com `sectionLength`, o yt-dlp baixa um pedaço pelo ffmpeg, e o andamento vem
   * do tempo que o ffmpeg escreve.
   */
  const runYtDownload = (job: Job, args: string[], pathFile: string, emit: (ev: DownloadEvent) => void, sectionLength: number | null): Promise<DoneEvent> =>
    new Promise((resolve) => {
      if (job.cancelled) return resolve({ type: 'done', ok: false, cancelled: true });
      let proc: ChildProcess;
      try {
        proc = spawnYt(args);
      } catch (e) {
        return resolve({ type: 'done', ok: false, error: `Não consegui abrir o baixador (${e instanceof Error ? e.message : String(e)}).`, update: true });
      }
      job.proc = proc;
      const startedAt = Date.now();
      let stderr = '';
      let lastProgress = 0;
      let pendingProgress: ProgressEvent | null = null;
      let spawnError: string | null = null;
      const onLine = (line: string) => {
        let ev = parseLine(line);
        if (!ev) return;
        if (ev.type === 'fftime') {
          if (!sectionLength) return;
          ev = sectionProgress({ time: ev.time, size: ev.size ?? 0, length: sectionLength, elapsedS: (Date.now() - startedAt) / 1000 });
        }
        if (ev.type === 'progress' && ev.status === 'downloading') {
          // No máximo 5 por segundo: a tela não precisa de mais.
          const now = Date.now();
          if (now - lastProgress < 200) {
            pendingProgress = ev;
            return;
          }
          lastProgress = now;
          pendingProgress = null;
        }
        emit(ev);
      };
      const lines = (stream: NodeJS.ReadableStream, keep: boolean) => {
        let buf = '';
        stream.on('data', (d: Buffer) => {
          const text = d.toString('utf8');
          if (keep) stderr = (stderr + text).slice(-40_000);
          buf += text;
          const parts = buf.split(/\r?\n|\r/);
          buf = parts.pop() ?? '';
          for (const l of parts) onLine(l);
        });
        stream.on('end', () => buf && onLine(buf));
      };
      lines(proc.stdout!, false);
      lines(proc.stderr!, true);
      proc.on('error', (e) => (spawnError = e.message));
      proc.on('close', (code) => {
        if (pendingProgress) emit(pendingProgress);
        let finalPath: string | null = null;
        try {
          finalPath =
            readFileSync(pathFile, 'utf8')
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)
              .at(-1) ?? null;
        } catch {
          finalPath = null;
        }
        if (job.cancelled) resolve({ type: 'done', ok: false, cancelled: true });
        else if (code === 0 && finalPath && existsSync(finalPath)) resolve({ type: 'done', ok: true, path: finalPath });
        else if (spawnError) resolve({ type: 'done', ok: false, error: `Não consegui abrir o baixador (${spawnError}). O antivírus pode ter bloqueado o yt-dlp.`, update: true });
        else {
          const error = code === 0 ? 'O download terminou, mas não achei o arquivo pronto na pasta.' : friendlyError(stderr);
          resolve({ type: 'done', ok: false, error, update: suggestsUpdate(error) });
        }
      });
    });

  /** Roda o ffmpeg do pedaço e manda o andamento (do -progress) para a tela. */
  const runFfmpeg = (job: Job, ffmpeg: string, args: string[], length: number, emit: (ev: DownloadEvent) => void): Promise<{ code: number; stderr: string }> =>
    new Promise((resolve) => {
      if (job.cancelled) return resolve({ code: -1, stderr: '' });
      let p: ChildProcess;
      try {
        p = spawn(ffmpeg, args, { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) {
        return resolve({ code: -1, stderr: e instanceof Error ? e.message : String(e) });
      }
      job.proc = p;
      const cur: FfProgress = { time: 0, size: 0, end: false };
      const startedAt = Date.now();
      let last = 0;
      let stderr = '';
      let buf = '';
      p.stdout!.on('data', (d: Buffer) => {
        buf += d.toString('utf8');
        const parts = buf.split(/\r?\n/);
        buf = parts.pop() ?? '';
        for (const l of parts) {
          if (!readFfProgress(l, cur)) continue;
          const now = Date.now();
          if (!cur.end && now - last < 200) continue;
          last = now;
          emit(sectionProgress({ time: cur.time, size: cur.size, length, elapsedS: (now - startedAt) / 1000 }));
        }
      });
      p.stderr!.on('data', (d: Buffer) => (stderr = (stderr + d.toString('utf8')).slice(-20_000)));
      p.on('error', (e) => (stderr += `\n${e.message}`));
      p.on('close', (code) => resolve({ code: code ?? -1, stderr }));
    });

  /**
   * Só um pedaço: o yt-dlp lê o vídeo (que arquivos, os endereços e o nome do arquivo pronto) e o ffmpeg
   * baixa só o pedaço, pelo intermediário que pede ao site em partes. HLS/DASH (ou DIRETOR_PEDACO_PELO_YTDLP):
   * o próprio yt-dlp baixa o pedaço.
   */
  const runSection = async (
    job: Job,
    p: { url: string; infoJson: string | null; mode: DownloadMode; res: number | null; dest: string; cookies: CookieBrowser | null; section: Section; pathFile: string },
    emit: (ev: DownloadEvent) => void,
  ): Promise<DoneEvent> => {
    const cancelled: DoneEvent = { type: 'done', ok: false, cancelled: true };
    const length = p.section.end - p.section.start;
    const common = { url: p.url, infoJson: p.infoJson, mode: p.mode, res: p.res, dest: p.dest, jsRuntime: process.execPath, cookies: p.cookies };
    const r = await runYt(sectionResolveArgs({ ...common, section: p.section }), 180_000, (proc) => (job.proc = proc));
    if (job.cancelled) return cancelled;
    if (r.spawnError) return { type: 'done', ok: false, error: `Não consegui abrir o baixador (${r.spawnError}). O antivírus pode ter bloqueado o yt-dlp.`, update: true };
    if (r.timedOut) return { type: 'done', ok: false, error: 'O site demorou demais para responder. Tente de novo.' };
    const plan = r.code === 0 ? sectionPlan(r.stdout) : null;
    if (!plan) {
      const error = friendlyError(r.stderr || r.stdout);
      return { type: 'done', ok: false, error, update: suggestsUpdate(error) };
    }
    if (!plan.inputs || process.env.DIRETOR_PEDACO_PELO_YTDLP === '1') {
      const args = downloadArgs({ ...common, tempDir: join(job.dir, 'partes'), pathFile: p.pathFile, ffmpeg: deps.ffmpegPath(), section: p.section });
      return runYtDownload(job, args, p.pathFile, emit, length);
    }
    const ffmpeg = deps.ffmpegPath();
    if (!ffmpeg) return { type: 'done', ok: false, error: 'Não encontrei o ffmpeg que vem com o Diretor (às vezes o antivírus apaga). Instale o Diretor de novo.' };
    // O nome que o yt-dlp daria (título, id e o pedaço), sempre na pasta escolhida.
    const finalPath = freeName(join(p.dest, basename(sectionOutputName(plan.filename ?? `pedaço.${p.mode === 'audio' ? 'mp3' : 'mp4'}`, p.mode))));
    // Gravando ao lado do arquivo final (na mesma pasta, o nome muda na hora no fim); some se cancelar ou der erro.
    const temp = `${finalPath}.baixando`;
    job.leftovers.push(temp);
    let proxy: RangeProxy;
    try {
      proxy = await startRangeProxy(
        plan.inputs.map((i) => ({ url: i.url, headers: i.headers })),
        { chunk: Number(process.env.DIRETOR_PEDACO_PARTE) || undefined },
      );
    } catch (e) {
      return { type: 'done', ok: false, error: `Não consegui preparar o download (${e instanceof Error ? e.message : String(e)}).` };
    }
    job.proxy = proxy;
    try {
      if (job.cancelled) return cancelled;
      const args = sectionFfmpegArgs({ inputs: plan.inputs.map((inp, i) => ({ ...inp, url: proxy.urlFor(i) })), section: p.section, mode: p.mode, out: temp });
      const out = await runFfmpeg(job, ffmpeg, args, length, emit);
      if (job.cancelled) return cancelled;
      const failure = proxy.failure();
      let size = 0;
      try {
        size = statSync(temp).size;
      } catch {
        size = 0;
      }
      if (out.code === 0 && !failure && size > 0) {
        renameSync(temp, finalPath);
        return { type: 'done', ok: true, path: finalPath };
      }
      const error = sectionError(failure, out.stderr);
      return { type: 'done', ok: false, error, update: suggestsUpdate(error) };
    } finally {
      job.proxy = null;
      await proxy.close();
    }
  };

  ipcMain.handle(
    'download:start',
    async (
      _e,
      o: { id: string; url: string; analysisId?: string | null; mode: DownloadMode; res: number | null; dest: string; cookies?: unknown; site?: string; section?: unknown },
    ) => {
      if (typeof o?.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id) || jobs.has(o.id)) return { error: 'Pedido inválido.' };
      if (typeof o.url !== 'string' || !/^https?:\/\//i.test(o.url)) return { error: 'Isso não parece um link de vídeo.' };
      if (o.mode !== 'video' && o.mode !== 'audio') return { error: 'Formato desconhecido.' };
      if (typeof o.dest !== 'string' || !o.dest) return { error: 'Escolha a pasta onde o vídeo vai ficar.' };
      const section = validSection(o.section);
      if (section === 'invalid') return { error: 'O pedaço escolhido não está certo: confira o começo e o fim.' };
      try {
        mkdirSync(o.dest, { recursive: true });
        accessSync(o.dest, constants.W_OK);
      } catch {
        return { error: `Não consigo gravar na pasta ${o.dest}. Escolha outra pasta.` };
      }
      const ready = await ensureReady();
      if ('error' in ready) return ready;
      const dir = join(freshWorkDir(), o.id);
      try {
        mkdirSync(join(dir, 'partes'), { recursive: true });
      } catch (e) {
        return { error: `Não consegui preparar o download (${e instanceof Error ? e.message : String(e)}).` };
      }
      const a = o.analysisId ? analyses.get(o.analysisId) : undefined;
      const infoJson = a && a.url === o.url && Date.now() - a.at < ANALYSIS_TTL_MS && existsSync(a.file) ? a.file : null;
      const pathFile = join(dir, 'arquivo.txt');
      const res = typeof o.res === 'number' && o.res > 0 ? Math.round(o.res) : null;
      const cookies = validCookies(o.cookies);
      const emit = (ev: DownloadEvent) => send('download:event', { id: o.id, ev });
      const job: Job = { proc: null, proxy: null, leftovers: [], dir, cancelled: false, done: Promise.resolve() };
      jobs.set(o.id, job);
      emit({ type: 'started' });
      job.done = (async () => {
        let result: DoneEvent;
        try {
          result = section
            ? await runSection(job, { url: o.url, infoJson, mode: o.mode, res, dest: o.dest, cookies, section, pathFile }, emit)
            : await runYtDownload(
                job,
                downloadArgs({ url: o.url, infoJson, mode: o.mode, res, dest: o.dest, tempDir: join(dir, 'partes'), pathFile, ffmpeg: deps.ffmpegPath(), jsRuntime: process.execPath, cookies }),
                pathFile,
                emit,
                null,
              );
        } catch (e) {
          result = { type: 'done', ok: false, error: `Não consegui baixar o vídeo (${e instanceof Error ? e.message : String(e)}).` };
        }
        // Os pedaços (e, se cancelou, o que estava pela metade) saem antes de avisar a tela.
        if (job.cancelled || !result.ok) for (const f of job.leftovers) await quietRm(f);
        await quietRm(dir);
        jobs.delete(o.id);
        emit(job.cancelled ? { type: 'done', ok: false, cancelled: true } : result);
      })();
      return { ok: true };
    },
  );

  const cancel = async (id: string) => {
    const job = jobs.get(id);
    if (!job) return;
    job.cancelled = true;
    // Sem o intermediário, o ffmpeg do pedaço para sozinho; o yt-dlp e o ffmpeg ainda são parados de vez.
    await job.proxy?.close();
    if (job.proc) await killTree(job.proc);
    await Promise.race([job.done, new Promise((r) => setTimeout(r, 8000))]);
  };

  ipcMain.handle('download:cancel', (_e, id: string) => cancel(id));

  ipcMain.handle('download:chooseFolder', async (_e, current?: string) => {
    const w = deps.getWindow();
    const opts = { title: 'Onde salvar os vídeos baixados', defaultPath: typeof current === 'string' && current ? current : app.getPath('downloads'), properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle('clipboard:readText', () => clipboard.readText());

  return {
    active: () => jobs.size,
    stopAll: async () => {
      await Promise.all([...jobs.keys()].map((id) => cancel(id)));
    },
  };
}
