// Limpeza das cópias (proxies/ e audio-cache/): lê as duas pastas e os projetos, decide o que sai
// (src/core/cacheSpace.ts) e apaga. Roda sozinha pouco depois de abrir o Diretor e depois de cada
// cópia nova; os botões da tela Projetos ("Espaço usado") chamam a mesma coisa.
//
// O teto vale para as duas pastas juntas (padrão 10 GB) e fica em <dados>/cache.json. O que cada
// projeto usa fica guardado em <dados>/cache-projetos.json: um projeto que sumiu do disco (HD
// externo desligado) continua protegendo os vídeos dele.
import { ipcMain } from 'electron';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { audioSources } from '../core/export';
import { fxKey } from '../core/audio/voice';
import { parseProject } from '../core/model';
import {
  type CacheEntry,
  type CacheSummary,
  type CacheUse,
  type CleanMode,
  cleanPlan,
  DEFAULT_LIMIT_GB,
  groupCache,
  parseLimit,
  summarize,
} from '../core/cacheSpace';
import { originalId } from './knownOriginals';

/** O que o cache de cada tipo sabe dos vídeos. */
export interface CacheOwner {
  /** Chave da cópia deste original agora (null: o original não está no disco). */
  keyOf: (path: string) => string | null;
  /** A última cópia feita deste original (originais.json). */
  knownKey: (path: string) => string | undefined;
  /** Chaves usadas nesta sessão (o projeto aberto e o que está na fila): nunca saem. */
  sessionKeys: () => Set<string>;
}

interface Deps {
  dataDir: () => string;
  proxiesDir: () => string;
  audioDir: () => string;
  proxies: CacheOwner;
  audio: CacheOwner;
  /** Todos os arquivos de projeto conhecidos. */
  projectFiles: () => string[];
}

export interface CacheInfo extends CacheSummary {
  /** Teto em GB (null: sem teto). */
  limitGb: number | null;
}

export interface CacheSpace {
  /** Limpa (sozinha: o que sobrou há dias e o teto). Várias chamadas seguidas viram uma só. */
  auto: () => void;
  clean: (mode: CleanMode) => Promise<{ freed: number; info: CacheInfo }>;
  info: () => Promise<CacheInfo>;
}

const CONFIG = 'cache.json';
const MEMORY = 'cache-projetos.json';

/** O que um projeto usa: os vídeos e as variações do som (caminho e cadeia). */
interface ProjectUse {
  media: string[];
  fx: [string, string][];
}

export function registerCacheSpace(deps: Deps): CacheSpace {
  const startedAt = Date.now();

  const readJson = (file: string): unknown => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  };
  const writeJson = (file: string, data: unknown) => {
    try {
      mkdirSync(deps.dataDir(), { recursive: true });
      writeFileSync(`${file}.parte`, JSON.stringify(data));
      renameSync(`${file}.parte`, file);
    } catch {
      /* fica para a próxima */
    }
  };

  const limitGb = (): number | null => {
    const raw = readJson(join(deps.dataDir(), CONFIG)) as { limitGb?: unknown } | null;
    return raw && 'limitGb' in raw ? parseLimit(raw.limitGb) : DEFAULT_LIMIT_GB;
  };

  /** Os arquivos das duas pastas. */
  function listFiles(): CacheEntry[] {
    const out: CacheEntry[] = [];
    for (const [dir, path] of [
      ['proxies', deps.proxiesDir()],
      ['audio', deps.audioDir()],
    ] as const) {
      let names: string[];
      try {
        names = readdirSync(path);
      } catch {
        continue;
      }
      for (const name of names) {
        try {
          const st = statSync(join(path, name));
          if (st.isFile()) out.push({ dir, name, size: st.size, mtime: st.mtimeMs });
        } catch {
          /* saiu no meio */
        }
      }
    }
    return out;
  }

  /** Lê todos os projetos (um que não abre usa o que foi lido dele da última vez). */
  async function projectUses(): Promise<{ uses: ProjectUse[]; complete: boolean }> {
    const memFile = join(deps.dataDir(), MEMORY);
    const old = (readJson(memFile) as { items?: Record<string, ProjectUse> } | null)?.items ?? {};
    const next: Record<string, ProjectUse> = {};
    const uses: ProjectUse[] = [];
    let complete = true;
    for (const file of deps.projectFiles()) {
      const id = originalId(file);
      let use: ProjectUse | null = null;
      try {
        const json = JSON.parse(await readFile(file, 'utf8')) as { media?: { path?: unknown }[] };
        try {
          const p = parseProject(json);
          use = { media: p.media.map((m) => m.path), fx: audioSources(p).flatMap((s) => (s.fx ? [[s.path, s.fx] as [string, string]] : [])) };
        } catch {
          // Projeto de outra versão: os vídeos ainda dá para tirar; as variações do som, não.
          const media = Array.isArray(json?.media) ? json.media.map((m) => m?.path).filter((p): p is string => typeof p === 'string') : [];
          use = { media, fx: old[id]?.fx ?? [] };
          if (!old[id]) complete = false;
        }
      } catch {
        use = old[id] ?? null;
        // Arquivo que nunca foi lido e não abre agora: não dá para saber o que ele usa.
        if (!use && statOk(file)) complete = false;
      }
      if (!use) continue;
      next[id] = use;
      uses.push(use);
    }
    writeJson(memFile, { v: 1, items: next });
    return { uses, complete };
  }

  const statOk = (file: string) => {
    try {
      statSync(file);
      return true;
    } catch {
      return false;
    }
  };

  async function usage(): Promise<CacheUse> {
    const { uses, complete } = await projectUses();
    const proxyKeys = new Set<string>();
    const soundKeys = new Set<string>();
    const variants = new Set<string>();
    const missing = new Set<string>();
    const seen = new Set<string>();
    for (const u of uses) {
      for (const path of u.media) {
        if (seen.has(path)) continue;
        seen.add(path);
        for (const [owner, keys] of [
          [deps.proxies, proxyKeys],
          [deps.audio, soundKeys],
        ] as const) {
          const key = owner.keyOf(path);
          // A última cópia conhecida também fica: o original mudou de data (baixado de novo) e ela ainda pode ser aproveitada.
          const last = owner.knownKey(path);
          if (key) keys.add(key);
          if (last) keys.add(last);
          if (!key && last) missing.add(last);
        }
      }
      for (const [path, chain] of u.fx) {
        for (const key of [deps.audio.keyOf(path), deps.audio.knownKey(path)]) if (key) variants.add(`${key}-${fxKey(chain)}`);
      }
    }
    return { proxyKeys, soundKeys, variants, missing, sessionProxy: deps.proxies.sessionKeys(), sessionSound: deps.audio.sessionKeys(), startedAt, complete };
  }

  const dirOf = (d: 'proxies' | 'audio') => (d === 'proxies' ? deps.proxiesDir() : deps.audioDir());

  let running: Promise<unknown> = Promise.resolve();
  /** Uma limpeza por vez (a sozinha e os botões não se cruzam). */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const r = running.then(fn, fn);
    running = r.catch(() => undefined);
    return r;
  };

  async function run(mode: CleanMode): Promise<{ freed: number; info: CacheInfo }> {
    const use = await usage();
    const limitBytes = (() => {
      // Testes: um teto em bytes.
      if (Number(process.env.DIRETOR_CACHE_LIMIT_BYTES) > 0) return Number(process.env.DIRETOR_CACHE_LIMIT_BYTES);
      const gb = limitGb();
      return gb === null ? null : gb * 1024 ** 3;
    })();
    const now = Date.now();
    const plan = cleanPlan(groupCache(listFiles()), use, { mode, limit: limitBytes, now });
    let freed = 0;
    for (const g of plan) {
      for (const f of g.files) {
        try {
          rmSync(join(dirOf(f.dir), f.name), { force: true });
          freed += f.size;
        } catch {
          /* em uso (Windows): fica para a próxima */
        }
      }
    }
    return { freed, info: { ...summarize(groupCache(listFiles()), use, Date.now()), limitGb: limitGb() } };
  }

  let autoQueued = false;
  const auto = () => {
    if (autoQueued) return;
    autoQueued = true;
    void serial(async () => {
      autoQueued = false;
      await run('auto');
    }).catch(() => undefined);
  };

  const info = () => serial(async () => ({ ...summarize(groupCache(listFiles()), await usage(), Date.now()), limitGb: limitGb() }));
  const clean = (mode: CleanMode) => serial(() => run(mode));

  ipcMain.handle('cache:info', () => info());
  ipcMain.handle('cache:clean', (_e, mode: unknown) => (mode === 'orphans' || mode === 'all' ? clean(mode) : { error: 'pedido inválido' }));
  ipcMain.handle('cache:setLimit', async (_e, gb: unknown) => {
    writeJson(join(deps.dataDir(), CONFIG), { limitGb: parseLimit(gb) });
    // Teto menor: já apaga o que passou dele.
    return (await clean('auto')).info;
  });

  return { auto, clean, info };
}
