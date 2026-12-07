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
// Velocidade: vários pedaços ao mesmo tempo (DASH/HLS), aria2c com 16 conexões quando ele está
// instalado (fora do YouTube, que recusa), e o JSON da análise é reaproveitado no download (o link
// não é lido duas vezes).
//
// Variáveis de ambiente (testes):
// - DIRETOR_YTDLP=<caminho>: usa esse yt-dlp e não baixa nem atualiza nada.
import { app, type BrowserWindow, clipboard, dialog, ipcMain, net } from 'electron';
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import {
  aria2Allowed,
  analyzeArgs,
  type CookieBrowser,
  COOKIE_BROWSERS,
  type DownloadMode,
  downloadArgs,
  friendlyError,
  parseInfo,
  parseLine,
  parseVersion,
  pickEntry,
  type ProgressEvent,
  sha256For,
  suggestsUpdate,
  ytDlpAsset,
} from '../core/download';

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
  aria2c: boolean;
  /** O Diretor não sabe baixar o yt-dlp para este sistema (nem há um no PATH). */
  unsupported?: boolean;
};

type Job = { proc: ChildProcess; dir: string; cancelled: boolean; done: Promise<void> };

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
  const aria2c = which('aria2c');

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
   * Para o yt-dlp e tudo o que ele abriu (ffmpeg, aria2c). No Windows, o yt-dlp.exe é um pacote que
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
  const runYt = (args: string[], timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean; spawnError?: string }> =>
    new Promise((resolve) => {
      let p: ChildProcess;
      try {
        p = spawnYt(args);
      } catch (e) {
        resolve({ code: -1, stdout: '', stderr: '', timedOut: false, spawnError: e instanceof Error ? e.message : String(e) });
        return;
      }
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
    aria2c: !!aria2c,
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

  ipcMain.handle('download:analyze', async (_e, { url, cookies }: { url: string; cookies?: unknown }) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return { error: 'Isso não parece um link de vídeo.' };
    const ready = await ensureReady();
    if ('error' in ready) return ready;
    const r = await runYt(analyzeArgs({ url, jsRuntime: process.execPath, cookies: validCookies(cookies) }), 120_000);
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
      return { error, update: suggestsUpdate(error) };
    }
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
    return { ok: true, info, analysisId: saved ? id : null, thumb: await fetchThumb(info.thumbnail) };
  });

  ipcMain.handle(
    'download:start',
    async (_e, o: { id: string; url: string; analysisId?: string | null; mode: DownloadMode; res: number | null; dest: string; cookies?: unknown; site?: string }) => {
      if (typeof o?.id !== 'string' || !/^[\w-]{1,40}$/.test(o.id) || jobs.has(o.id)) return { error: 'Pedido inválido.' };
      if (typeof o.url !== 'string' || !/^https?:\/\//i.test(o.url)) return { error: 'Isso não parece um link de vídeo.' };
      if (o.mode !== 'video' && o.mode !== 'audio') return { error: 'Formato desconhecido.' };
      if (typeof o.dest !== 'string' || !o.dest) return { error: 'Escolha a pasta onde o vídeo vai ficar.' };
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
      const args = downloadArgs({
        url: o.url,
        infoJson,
        mode: o.mode,
        res: typeof o.res === 'number' && o.res > 0 ? Math.round(o.res) : null,
        dest: o.dest,
        tempDir: join(dir, 'partes'),
        pathFile,
        ffmpeg: deps.ffmpegPath(),
        jsRuntime: process.execPath,
        aria2c: aria2c && aria2Allowed(String(o.site ?? ''), o.url) ? aria2c : null,
        cookies: validCookies(o.cookies),
      });
      let proc: ChildProcess;
      try {
        proc = spawnYt(args);
      } catch (e) {
        await quietRm(dir);
        return { error: `Não consegui abrir o baixador (${e instanceof Error ? e.message : String(e)}).` };
      }
      const emit = (ev: DownloadEvent) => send('download:event', { id: o.id, ev });
      let stderr = '';
      let lastProgress = 0;
      let pendingProgress: ProgressEvent | null = null;
      let spawnError: string | null = null;
      const onLine = (line: string) => {
        const ev = parseLine(line);
        if (!ev) return;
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
      const job: Job = { proc, dir, cancelled: false, done: Promise.resolve() };
      job.done = new Promise<void>((resolve) => {
        proc.on('error', (e) => (spawnError = e.message));
        proc.on('close', (code) => {
          void (async () => {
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
            // Os pedaços (e, se cancelou, o que estava pela metade) saem antes de avisar a tela.
            await quietRm(dir);
            jobs.delete(o.id);
            if (job.cancelled) emit({ type: 'done', ok: false, cancelled: true });
            else if (code === 0 && finalPath && existsSync(finalPath)) emit({ type: 'done', ok: true, path: finalPath });
            else if (spawnError) emit({ type: 'done', ok: false, error: `Não consegui abrir o baixador (${spawnError}). O antivírus pode ter bloqueado o yt-dlp.`, update: true });
            else {
              const error = code === 0 ? 'O download terminou, mas não achei o arquivo pronto na pasta.' : friendlyError(stderr);
              emit({ type: 'done', ok: false, error, update: suggestsUpdate(error) });
            }
            resolve();
          })();
        });
      });
      jobs.set(o.id, job);
      emit({ type: 'started' });
      return { ok: true };
    },
  );

  const cancel = async (id: string) => {
    const job = jobs.get(id);
    if (!job) return;
    job.cancelled = true;
    await killTree(job.proc);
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
