// Proxies: cópias leves (540p) dos vídeos para a prévia, feitas em segundo plano
// pelo ffmpeg, uma de cada vez e com prioridade baixa (a edição continua leve
// enquanto isso). A exportação usa sempre o original.
//
// Ficam na pasta de dados do Diretor (proxies/), com nome tirado do tamanho e de
// pedaços do conteúdo do original (começo, meio e fim): se o original mudar, o
// proxy é refeito; se só a data mudar (o mesmo vídeo baixado de novo, copiado), o
// proxy continua valendo. Um proxy de antes (nome antigo, com o caminho e a data)
// é reaproveitado quando o vídeo confere (duração e miniaturas). A pasta entra
// no teto do cache (cacheSpace.ts): passando dele, saem as cópias usadas há mais tempo.
//
// Codificador: o Quick Sync (h264_qsv, o do processador Intel), se o ffmpeg e o
// computador tiverem (encoders.ts); senão, o x264. Testes: DIRETOR_PROXY_ENCODER=x264 força o x264.
import { type BrowserWindow, ipcMain } from 'electron';
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { constants as osConstants, setPriority } from 'node:os';
import { join, resolve } from 'node:path';
import { parseFfmpegProbe } from '../core/export';
import {
  fingerprintRanges,
  needsProxy,
  parseProbeExtras,
  progressFromLine,
  PROXY_VERSION,
  proxyArgs,
  proxyAudio,
  type ProxyEncoder,
  proxySize,
  sameVideo,
  THUMB_SIDE,
  thumbTimes,
} from '../core/proxy';
import { detectQsv } from './encoders';
import type { CacheOwner } from './cacheSpace';
import { knownOriginals } from './knownOriginals';

export type ProxyState = 'none' | 'queued' | 'working' | 'ready' | 'failed';

/** Situação do proxy de um vídeo. `none`: o vídeo já é leve e não precisa de proxy. */
export interface ProxyStatus {
  /** Caminho do original. */
  path: string;
  state: ProxyState;
  /** Andamento, de 0 a 1 (só em `working`). */
  progress?: number;
  /** O arquivo do proxy (só em `ready`). */
  proxyPath?: string;
  /** Largura e altura do proxy. */
  width?: number;
  height?: number;
  error?: string;
  /** O original sumiu do disco: a prévia usa o proxy feito antes (a exportação precisa do original). */
  originalMissing?: boolean;
}

interface Deps {
  /** null: sem ffmpeg. */
  ffmpegPath: () => string | null;
  getWindow: () => BrowserWindow | null;
  /** Pasta dos proxies (lida na hora: nos testes, a pasta de dados muda depois de abrir). */
  dir: () => string;
  /** Um proxy novo ficou pronto (a limpeza do cache confere o teto). */
  changed?: () => void;
}

interface Running {
  path: string;
  proc: ChildProcess;
  part: string;
  done: Promise<number | null>;
  cancelled: boolean;
}

const PART = '.parte.mp4';

export function registerProxies(deps: Deps): { active: () => number; stopAll: () => Promise<void>; evict: () => void; hold: (on: boolean) => void; owner: CacheOwner } {
  const status = new Map<string, ProxyStatus>();
  /** Chave do original com que cada proxy pronto foi feito (o original mudou: refaz). */
  const keys = new Map<string, string>();
  const queue: string[] = [];
  let running: Running | null = null;
  /** Um proxy sendo feito (da leitura do vídeo até o fim do ffmpeg). */
  let busy = false;
  let stopped = false;
  /** Exportando um vídeo: nenhuma cópia leve é feita (as duas coisas disputam o processador, a placa e o disco). */
  let held = false;

  const send = (st: ProxyStatus) => {
    status.set(st.path, st);
    const w = deps.getWindow();
    if (w && !w.isDestroyed()) w.webContents.send('proxy:event', st);
  };

  /** A chave já calculada de cada original, enquanto o tamanho e a data dele não mudam (não relê o arquivo). */
  const memo = new Map<string, { stamp: string; key: string }>();
  /** Chave do original: o tamanho e pedaços do conteúdo (o mesmo vídeo com outra data ou noutra pasta dá a mesma). */
  const keyOf = (path: string): string | null => {
    try {
      const st = statSync(path);
      if (!st.isFile()) return null;
      const id = resolve(path);
      const stamp = `${st.size}|${Math.round(st.mtimeMs)}`;
      const m = memo.get(id);
      if (m?.stamp === stamp) return m.key;
      const h = createHash('sha1').update(`${PROXY_VERSION}|${st.size}|`);
      const fd = openSync(path, 'r');
      try {
        for (const r of fingerprintRanges(st.size)) {
          const b = Buffer.alloc(r.len);
          const n = readSync(fd, b, 0, r.len, r.at);
          h.update(b.subarray(0, n));
        }
      } finally {
        closeSync(fd);
      }
      const key = h.digest('hex').slice(0, 24);
      memo.set(id, { stamp, key });
      return key;
    } catch {
      return null;
    }
  };
  /** O nome que o proxy tinha antes (caminho, tamanho e data do original). */
  const legacyKeyOf = (path: string): string | null => {
    try {
      const st = statSync(path);
      if (!st.isFile()) return null;
      return createHash('sha1').update(`${PROXY_VERSION}|${resolve(path)}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex').slice(0, 24);
    } catch {
      return null;
    }
  };
  /** Proxy com o nome antigo deste mesmo original (mesma data): passa para o nome novo, sem refazer. */
  const adoptLegacy = (path: string, key: string): void => {
    const old = legacyKeyOf(path);
    if (!old || old === key || existsSync(fileOf(key)) || !existsSync(fileOf(old))) return;
    try {
      renameSync(fileOf(old), fileOf(key));
    } catch {
      /* em uso: fica para a próxima abertura */
    }
  };
  const fileOf = (key: string) => join(deps.dir(), `${key}.mp4`);
  /** O último proxy de cada original, guardado no disco: se o original sumir, a prévia ainda acha o proxy depois de reiniciar. */
  const known = knownOriginals(deps.dir, (key) => existsSync(fileOf(key)));
  /** Original que sumiu do disco: o último proxy feito dele, se ainda estiver lá. */
  const lastProxy = (path: string): ProxyStatus | null => {
    const key = known.get(path);
    const file = key ? fileOf(key) : null;
    if (!file || !existsSync(file)) return null;
    touch(file);
    return { path, state: 'ready', proxyPath: file, originalMissing: true };
  };

  /** O que o `ffmpeg -i` escreve sobre o arquivo (null: sem ffmpeg). */
  const probe = (ff: string, path: string) =>
    new Promise<string | null>((done) => {
      let p: ChildProcess;
      try {
        p = spawn(ff, ['-hide_banner', '-i', path], { windowsHide: true });
      } catch {
        done(null);
        return;
      }
      let err = '';
      p.stderr?.on('data', (d) => (err += d));
      p.on('error', () => done(null));
      p.on('close', () => done(err));
    });

  /** Quick Sync funciona aqui? (o teste é o mesmo da exportação, feito uma vez). */
  const pickEncoder = async (ff: string): Promise<ProxyEncoder> =>
    process.env.DIRETOR_PROXY_ENCODER === 'x264' ? 'x264' : (await detectQsv(ff)) ? 'qsv' : 'x264';

  /** Proxy pronto ainda vale? (arquivo no lugar e o original igual ao de quando foi feito). */
  const stillReady = (st: ProxyStatus): boolean => {
    if (st.state !== 'ready' || !st.proxyPath) return false;
    // Pelo proxy de um original que sumiu: vale enquanto o original não volta.
    if (st.originalMissing) return keyOf(st.path) === null && existsSync(st.proxyPath);
    const key = keyOf(st.path);
    return !!key && keys.get(st.path) === key && existsSync(st.proxyPath);
  };

  const touch = (file: string) => {
    try {
      const now = new Date();
      utimesSync(file, now, now);
    } catch {
      /* só serve para a ordem de limpeza */
    }
  };

  /** Trocados no disco enquanto a cópia era feita: feitos de novo. */
  const again = new Set<string>();

  function ensure(paths: string[]): ProxyStatus[] {
    const out: ProxyStatus[] = [];
    for (const path of paths) {
      if (typeof path !== 'string' || !path) continue;
      const cur = status.get(path);
      if (cur && cur.state !== 'ready' && cur.state !== 'failed') {
        // Trocado por outro com o mesmo nome: o que era leve pode não ser mais; sendo feito, é feito de novo no fim.
        const key = cur.state === 'queued' ? null : keyOf(path);
        if (!key || key === keys.get(path)) {
          out.push(cur);
          continue;
        }
        if (cur.state === 'working') {
          again.add(path);
          out.push(cur);
          continue;
        }
      }
      if (cur?.state === 'ready' && stillReady(cur)) {
        touch(cur.proxyPath!);
        out.push(cur);
        continue;
      }
      if (cur?.state === 'failed' && keys.get(path) === keyOf(path)) {
        out.push(cur);
        continue;
      }
      const key = keyOf(path);
      if (!key) {
        const st: ProxyStatus = lastProxy(path) ?? { path, state: 'failed', error: 'arquivo não encontrado' };
        status.set(path, st);
        out.push(st);
        continue;
      }
      keys.set(path, key);
      adoptLegacy(path, key);
      const file = fileOf(key);
      if (existsSync(file)) {
        touch(file);
        known.set(path, key);
        const st: ProxyStatus = { path, state: 'ready', proxyPath: file };
        status.set(path, st);
        out.push(st);
        continue;
      }
      const st: ProxyStatus = { path, state: 'queued' };
      status.set(path, st);
      queue.push(path);
      out.push(st);
    }
    pump();
    return out;
  }

  function pump(): void {
    if (busy || stopped || held) return;
    const path = queue.shift();
    if (!path) return;
    busy = true;
    void make(path).finally(() => {
      busy = false;
      running = null;
      if (again.delete(path) && !stopped) {
        status.delete(path);
        for (const st of ensure([path])) send(st);
      } else pump();
    });
  }

  /** Roda o ffmpeg; devolve o código de saída. */
  function encode(ff: string, path: string, args: string[], part: string, duration: number): Promise<number | null> {
    let proc: ChildProcess;
    try {
      proc = spawn(ff, args, { windowsHide: true });
    } catch {
      return Promise.resolve(null);
    }
    try {
      if (proc.pid) setPriority(proc.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      /* sem permissão para mudar a prioridade: segue normal */
    }
    let last = -1;
    let buf = '';
    proc.stdout?.on('data', (d) => {
      buf += d;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const p = progressFromLine(line, duration);
        // Um aviso por ponto percentual basta.
        if (p !== null && Math.floor(p * 100) > last) {
          last = Math.floor(p * 100);
          send({ path, state: 'working', progress: p });
        }
      }
    });
    let err = '';
    proc.stderr?.on('data', (d) => (err = (err + d).slice(-4000)));
    const done = new Promise<number | null>((res) => {
      proc.on('error', () => res(null));
      proc.on('close', (code) => {
        if (code !== 0 && err.trim()) console.error(`proxy de ${path}: ${err.trim()}`);
        res(code);
      });
    });
    running = { path, proc, part, done, cancelled: false };
    return done;
  }

  async function make(path: string): Promise<void> {
    const ff = deps.ffmpegPath();
    if (!ff) {
      send({ path, state: 'failed', error: 'sem o ffmpeg' });
      return;
    }
    const text = await probe(ff, path);
    const info = text ? parseFfmpegProbe(text) : null;
    if (stopped) return;
    if (!text || !info) {
      send({ path, state: 'failed', error: 'não consegui ler o vídeo' });
      return;
    }
    const extras = parseProbeExtras(text);
    const src = { ...info, ...extras };
    if (!(info.width > 0) || !needsProxy(src)) {
      send({ path, state: 'none' });
      return;
    }
    const key = keyOf(path);
    if (!key) {
      send({ path, state: 'failed', error: 'arquivo não encontrado' });
      return;
    }
    keys.set(path, key);
    const out = fileOf(key);
    const part = out.slice(0, -'.mp4'.length) + PART;
    try {
      mkdirSync(deps.dir(), { recursive: true });
    } catch (e) {
      send({ path, state: 'failed', error: `não consegui criar a pasta dos proxies: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    const size = proxySize(info.width, info.height);
    // O proxy de antes deste original (a data mudou: baixado de novo, por exemplo) ainda no disco e do mesmo vídeo:
    // vale o mesmo, sem horas de ffmpeg de novo.
    if (await reuse(ff, path, key, info.duration, size)) {
      known.set(path, key);
      send({ path, state: 'ready', proxyPath: out, ...size });
      return;
    }
    if (stopped) return;
    const audio = proxyAudio(src);
    const enc = await pickEncoder(ff);
    if (stopped) return;
    // Uma exportação começou enquanto o vídeo era lido: volta para a fila.
    if (held) {
      again.add(path);
      return;
    }
    send({ path, state: 'working', progress: 0 });
    let code = await encode(ff, path, proxyArgs({ src: path, out: part, ...size, audio, encoder: enc }), part, info.duration);
    // O Quick Sync falhou neste vídeo: tenta pelo processador.
    if (code !== 0 && enc === 'qsv' && !running?.cancelled && !stopped) {
      code = await encode(ff, path, proxyArgs({ src: path, out: part, ...size, audio, encoder: 'x264' }), part, info.duration);
    }
    const cancelled = running?.cancelled || stopped;
    if (code !== 0 || cancelled) {
      rmSync(part, { force: true });
      if (cancelled) status.delete(path);
      else send({ path, state: 'failed', error: 'o ffmpeg não conseguiu fazer a cópia leve' });
      return;
    }
    try {
      renameSync(part, out);
    } catch (e) {
      rmSync(part, { force: true });
      send({ path, state: 'failed', error: e instanceof Error ? e.message : String(e) });
      return;
    }
    known.set(path, key);
    send({ path, state: 'ready', proxyPath: out, ...size });
    evict();
  }

  /** Miniatura cinza (16×16) do quadro em `at` segundos; null se o ffmpeg não conseguiu. */
  const thumb = (ff: string, file: string, at: number) =>
    new Promise<Uint8Array | null>((done) => {
      let p: ChildProcess;
      try {
        p = spawn(
          ff,
          ['-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', String(at), '-i', file, '-map', '0:v:0', '-frames:v', '1', '-vf', `scale=${THUMB_SIDE}:${THUMB_SIDE}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'],
          { windowsHide: true },
        );
      } catch {
        done(null);
        return;
      }
      const parts: Buffer[] = [];
      p.stdout?.on('data', (d: Buffer) => parts.push(d));
      p.on('error', () => done(null));
      p.on('close', (code) => {
        const b = Buffer.concat(parts);
        done(code === 0 && b.length === THUMB_SIDE * THUMB_SIDE ? new Uint8Array(b) : null);
      });
    });

  /**
   * O último proxy feito deste original (outra chave: a data ou o conteúdo de começo/fim mudou) ainda está no disco e
   * mostra o mesmo vídeo (duração, tamanho e miniaturas em 3 pontos)? Então passa a valer com a chave nova.
   */
  async function reuse(ff: string, path: string, key: string, duration: number, size: { width: number; height: number }): Promise<boolean> {
    const prev = known.get(path);
    if (!prev || prev === key) return false;
    const old = fileOf(prev);
    if (!existsSync(old)) return false;
    const text = await probe(ff, old);
    const pinfo = text ? parseFfmpegProbe(text) : null;
    if (!pinfo || stopped) return false;
    const times = thumbTimes(duration);
    const a = { duration, ...size, thumbs: [] as (Uint8Array | null)[] };
    const b = { duration: pinfo.duration, width: pinfo.width, height: pinfo.height, thumbs: [] as (Uint8Array | null)[] };
    // Antes das miniaturas (que buscam no original), o que é de graça.
    if (Math.abs(duration - pinfo.duration) > 0.05 || pinfo.width !== size.width || pinfo.height !== size.height) return false;
    for (const t of times) {
      a.thumbs.push(await thumb(ff, path, t));
      b.thumbs.push(await thumb(ff, old, t));
      if (stopped) return false;
    }
    if (!sameVideo(a, b)) return false;
    // Outro vídeo aberto pode usar o mesmo proxy (uma cópia dele noutra pasta): o nome antigo fica para ele.
    const shared = [...status.values()].some((st) => st.path !== path && st.state === 'ready' && st.proxyPath === old);
    try {
      // Um segundo nome para o mesmo arquivo (instantâneo e sem ocupar mais disco); sem isso, renomeia.
      linkSync(old, fileOf(key));
    } catch {
      if (shared) return false;
      try {
        renameSync(old, fileOf(key));
        return true;
      } catch {
        return false;
      }
    }
    if (!shared)
      try {
        rmSync(old, { force: true });
      } catch {
        /* aberto (Windows): o nome antigo sai na limpeza da pasta */
      }
    return true;
  }

  /** Uma cópia nova entrou: a limpeza do cache (cacheSpace.ts) confere o teto e o que sobrou. */
  function evict(): void {
    deps.changed?.();
  }

  /** O que a limpeza do cache precisa saber destes proxies. */
  const owner: CacheOwner = {
    keyOf,
    knownKey: (path) => known.get(path),
    sessionKeys: () => {
      const out = new Set(keys.values());
      // O proxy de um original que sumiu (a chave não está em `keys`): pelo nome do arquivo.
      for (const st of status.values()) if (st.proxyPath) out.add(st.proxyPath.split(/[\\/]/).pop()!.replace(/\.mp4$/, ''));
      return out;
    },
  };

  ipcMain.handle('proxy:ensure', (_e, paths: unknown) => ensure(Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []));

  return {
    evict: () => evict(),
    owner,
    active: () => (stopped ? 0 : (busy ? 1 : 0) + queue.length),
    /**
     * Liga ao começar uma exportação de verdade e desliga no fim. A cópia leve que estava sendo feita para e volta para
     * a fila (recomeça depois); as outras esperam. A prévia continua com o original enquanto isso.
     */
    hold: (on: boolean) => {
      if (held === on) return;
      held = on;
      if (!on) return pump();
      const r = running;
      if (!r || r.cancelled) return;
      again.add(r.path);
      r.cancelled = true;
      r.proc.kill();
    },
    stopAll: async () => {
      stopped = true;
      queue.length = 0;
      const r = running;
      if (!r) return;
      r.cancelled = true;
      r.proc.kill();
      const timeout = new Promise<'timeout'>((res) => setTimeout(() => res('timeout'), 2000));
      if ((await Promise.race([r.done, timeout])) === 'timeout') {
        r.proc.kill('SIGKILL');
        await Promise.race([r.done, new Promise((res) => setTimeout(res, 2000))]);
      }
      rmSync(r.part, { force: true });
    },
  };
}
