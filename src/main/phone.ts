// O Diretor no celular, no processo principal: liga a caixa na Cloudflare da pessoa, busca os pedidos, guarda a fila em disco
// (um reinício não perde nada), manda o estado dos projetos e os vídeos leves. Quem edita é a interface
// (src/renderer/phoneStudio.ts). Só conexões de saída: ninguém entra neste computador.
import { app, type BrowserWindow, ipcMain, net, powerMonitor, powerSaveBlocker, safeStorage } from 'electron';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanPhoneRequest, PHONE_POLL_MS, type PhoneAnswer, type PhoneJob, type PhoneProject, type PhoneRequest, type PhoneState, type PhoneStep } from '../shared/phone';
import { CloudError, type Fetch, PhoneCloud, sha256Hex } from './phoneCloud';
import { PhoneVersions, projectHash } from './phoneVersions';
import { listProjects, writeAtomic } from './projects';
import type { ProjectCard } from '../core/projectList';

interface Config {
  accountId: string;
  account: string;
  url: string;
  /** Cifrados pelo sistema (safeStorage). */
  key: string;
  token: string;
  /** O resumo do programa que está no ar: mudou nesta versão do Diretor, ele manda o novo. */
  worker: string;
  alone: boolean;
}

/** Um pedido na fila deste computador: o que foi pedido e o andamento que o celular vê. */
export interface PhoneTask {
  request: PhoneRequest;
  job: PhoneJob;
  /** Para a tela do Diretor. */
  projectName: string;
  path: string;
}

export interface PhoneInfo {
  connected: boolean;
  url: string;
  account: string;
  alone: boolean;
  phones: { at: number; name: string }[];
  tasks: PhoneTask[];
  /** A última conversa com a caixa não deu certo. */
  offline: boolean;
  /** Abre com o Windows (ligado junto do "Editar sozinho"). */
  opensWithSystem: boolean;
}

const STATE_EVERY = 60_000;
const MAX_PROJECTS = 60;
const DONE_IDS = 200;
/** O plano grátis da Cloudflare vai até 10 GB e cobra o que passar: os vídeos mais antigos saem antes disso. */
const MAX_CLOUD_BYTES = 8_000_000_000;
const EDITING_MS = 60_000;
/** O Rastro ao andar ligado em alguma camada. */
const TRAIL = /"motionBlur":\s*(?:[1-9]|0\.)/;
const ENDED: PhoneStep[] = ['done', 'failed'];
const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function registerPhone(deps: { window: () => BrowserWindow | null; working: (on: boolean) => void }) {
  const dir = () => join(app.getPath('userData'), 'celular');
  const configFile = () => join(dir(), 'config.json');
  const queueFile = () => join(dir(), 'fila.json');
  const versions = new PhoneVersions(() => join(app.getPath('userData'), 'versoes'));
  const fetcher: Fetch = (url, init) => net.fetch(url, init as never) as unknown as Promise<Response>;
  const apiBase = process.env.DIRETOR_CELULAR_API || undefined;

  // ---------- o que fica em disco ----------
  const read = <T,>(file: string): T | null => {
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as T;
    } catch {
      return null;
    }
  };
  const write = (file: string, v: unknown) => {
    mkdirSync(dir(), { recursive: true });
    writeAtomic(file, JSON.stringify(v));
  };
  const seal = (s: string): string => {
    if (safeStorage.isEncryptionAvailable()) return safeStorage.encryptString(s).toString('base64');
    // Só na versão de desenvolvimento e nos testes: no Windows a cifra existe sempre.
    if (!app.isPackaged) return `aberto:${s}`;
    throw new Error('Este computador não deixa guardar o código com segurança.');
  };
  const unseal = (s: string): string => {
    if (s.startsWith('aberto:')) return s.slice(7);
    return safeStorage.decryptString(Buffer.from(s, 'base64'));
  };

  let config: Config | null = null;
  let tasks: PhoneTask[] = [];
  /** Os últimos pedidos já recebidos: o mesmo não entra duas vezes. */
  let known: string[] = [];
  /** O último pedido terminado de cada projeto (o celular mostra o resultado). */
  let last: Record<string, PhoneJob> = {};
  let offline = false;
  let phones: PhoneInfo['phones'] = [];
  const saveQueue = () => write(queueFile(), { tasks, known, last });

  // ---------- a caixa ----------
  const box = async (path: string, init: { method?: string; body?: string | Uint8Array<ArrayBuffer>; url?: string; key?: string } = {}): Promise<Response> => {
    if (!config && !init.url) throw new Error('desligado');
    const r = await fetcher(`${init.url ?? config!.url}${path}`, { method: init.method ?? 'GET', headers: { authorization: `Bearer ${init.key ?? unseal(config!.key)}` }, body: init.body, signal: AbortSignal.timeout(init.body instanceof Uint8Array ? 15 * 60_000 : 30_000) });
    if (!r.ok) throw new Error(`a caixa respondeu ${r.status}`);
    return r;
  };
  const workerCode = () => readFileSync(join(__dirname, '..', 'phone', 'worker.js'), 'utf8');

  // ---------- o estado para o celular ----------
  const hashes = new Map<string, { mtime: number; hash: string; trail: boolean }>();
  const fileOf = (c: ProjectCard): { hash: string; trail: boolean } | null => {
    const h = hashes.get(c.id);
    if (h?.mtime === c.updatedAt) return h;
    // Gravado agora há pouco: a pessoa está editando. Mudou, e a conta do arquivo inteiro espera ela parar (este processo
    // entrega o mouse à janela).
    if (Date.now() - c.updatedAt < EDITING_MS) return { hash: '', trail: h?.trail ?? false };
    try {
      const raw = readFileSync(c.path, 'utf8');
      const f = { mtime: c.updatedAt, hash: projectHash(JSON.parse(raw)), trail: TRAIL.test(raw) };
      hashes.set(c.id, f);
      return f;
    } catch {
      return null;
    }
  };
  /** O arquivo acabou de ser gravado igual à versão de agora. */
  const sameAsVersion = (id: string) => {
    const c = cardOf(id);
    const v = versions.current(id);
    if (v) hashes.set(id, { mtime: c.updatedAt, hash: v.hash, trail: TRAIL.test(JSON.stringify(versions.read(id, v.n))) });
  };
  const cards = (): ProjectCard[] => listProjects().filter((c) => !c.missing);
  let stylesSeen = { at: -1, names: [] as string[] };
  const styleNames = (): string[] => {
    const d = join(app.getPath('userData'), 'estilos');
    try {
      // Guardar, mudar ou apagar um estilo troca um arquivo da pasta: sem isso, a lista é a mesma.
      const at = statSync(d).mtimeMs;
      if (at === stylesSeen.at) return stylesSeen.names;
      const names = readdirSync(d)
        .filter((f) => f.endsWith('.json'))
        .flatMap((f) => {
          const name = read<{ name?: unknown }>(join(d, f))?.name;
          return typeof name === 'string' && name ? [name.slice(0, 120)] : [];
        })
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .slice(0, 30);
      stylesSeen = { at, names };
      return names;
    } catch {
      return [];
    }
  };
  const stateNow = (list: ProjectCard[]): PhoneState => ({
    at: 0,
    alone: !!config?.alone,
    styles: styleNames(),
    projects: list.slice(0, MAX_PROJECTS).map((c): PhoneProject => {
      const v = versions.list(c.id);
      const job = tasks.find((t) => t.job.project === c.id)?.job;
      const now = versions.current(c.id);
      const file = now && fileOf(c);
      return {
        id: c.id,
        name: c.name,
        width: c.width,
        height: c.height,
        duration: Math.round(c.duration * 100) / 100,
        updatedAt: c.updatedAt,
        thumb: sentThumbs[c.id] ?? 0,
        version: v.current,
        ...(now && file?.hash !== now.hash ? { changed: true } : {}),
        ...(file?.trail ? { trail: true } : {}),
        versions: v.versions,
        ...(job ? { job } : {}),
        ...(last[c.id] ? { last: last[c.id] } : {}),
      };
    }),
  });

  /** As miniaturas que já estão na caixa (id → quando foi feita). */
  let sentThumbs: Record<string, number> = {};
  const thumbsFile = () => join(dir(), 'miniaturas.json');
  let pushing: Promise<void> | null = null;
  let again = false;
  let lastPush = 0;
  let lastSent = '';
  /** Manda o estado (e as miniaturas novas). Um de cada vez; o que mudou no meio vai logo depois. */
  const push = (force = false): Promise<void> => {
    if (!config) return Promise.resolve();
    if (pushing) {
      again = true;
      return pushing;
    }
    pushing = (async () => {
      // Sem nada para mandar, tudo abaixo roda de uma vez: esta volta garante que `pushing` já existe quando ele é limpo.
      await null;
      try {
        do {
          again = false;
          const every = listProjects();
          const list = every.filter((c) => !c.missing);
          for (const c of list.slice(0, MAX_PROJECTS)) {
            if (!c.thumb || !c.thumbAt || sentThumbs[c.id] === c.thumbAt) continue;
            await box(`/pc/thumb/${c.id}.jpg`, { method: 'PUT', body: new Uint8Array(await readFile(c.thumb)) });
            sentThumbs[c.id] = c.thumbAt;
            write(thumbsFile(), sentThumbs);
          }
          // Projeto excluído aqui: o vídeo dele sai da caixa, e as cópias deste computador também.
          const all = new Set(every.map((c) => c.id));
          for (const id of new Set([...Object.keys(sentThumbs), ...versions.projects()])) {
            if (all.has(id)) continue;
            await box(`/pc/project/${id}`, { method: 'DELETE' });
            delete sentThumbs[id];
            delete last[id];
            versions.forget(id);
            write(thumbsFile(), sentThumbs);
          }
          const body = JSON.stringify(stateNow(list));
          if (force || body !== lastSent || Date.now() - lastPush >= STATE_EVERY) {
            await box('/pc/state', { method: 'PUT', body });
            lastSent = body;
            lastPush = Date.now();
          }
          setOffline(false);
        } while (again && config);
      } catch {
        setOffline(true);
      } finally {
        pushing = null;
      }
    })();
    return pushing;
  };

  const info = (): PhoneInfo => ({
    connected: !!config,
    url: config?.url ?? '',
    account: config?.account ?? '',
    alone: !!config?.alone,
    phones,
    tasks,
    offline,
    opensWithSystem: !!config?.alone && process.platform === 'win32' && app.isPackaged,
  });
  const tell = () => {
    const w = deps.window();
    if (w && !w.isDestroyed()) w.webContents.send('phone:changed', info());
  };
  const setOffline = (v: boolean) => {
    if (offline === v) return;
    offline = v;
    tell();
  };
  let soon: { timer: NodeJS.Timeout; at: number } | null = null;
  const changed = (wait = 300) => {
    tell();
    const at = Date.now() + wait;
    if (soon && soon.at <= at) return;
    if (soon) clearTimeout(soon.timer);
    soon = {
      at,
      timer: setTimeout(() => {
        soon = null;
        void push();
      }, wait),
    };
  };

  // ---------- os pedidos ----------
  const end = (t: PhoneTask, step: 'done' | 'failed', note?: string) => {
    t.job = { ...t.job, step, endedAt: Date.now(), ...(note ? { note } : {}) };
    delete t.job.percent;
    delete t.job.retryAt;
    tasks = tasks.filter((x) => x !== t);
    last[t.job.project] = t.job;
    saveQueue();
  };
  let polling = false;
  const poll = async (): Promise<void> => {
    if (!config || polling) return;
    polling = true;
    try {
      const { items } = (await (await box('/pc/inbox')).json()) as { items: { key: string; request: unknown }[] };
      let got = false;
      for (const it of items) {
        // Veio da internet: conferido de novo aqui.
        const r = cleanPhoneRequest(it.request, Number((it.request as PhoneRequest | null)?.at) || Date.now());
        if (r && !known.includes(r.id)) {
          const card = cards().find((c) => c.id === r.project);
          known = [...known, r.id].slice(-DONE_IDS);
          const double = r.kind === 'video' && tasks.some((t) => t.request.kind === 'video' && t.job.project === r.project && t.job.step === 'waiting');
          if (card && !double) {
            tasks.push({ request: r, job: { id: r.id, project: r.project, kind: r.kind, at: r.at, step: 'waiting', marks: r.marks?.length ?? 0 }, projectName: card.name, path: card.path });
            got = true;
          }
          saveQueue();
        }
      }
      if (got) {
        tell();
        await push();
      }
      // Só sai da caixa depois de estar na fila em disco e no estado que o celular lê: ele nunca vê o pedido sumir.
      for (const it of items) await box(`/pc/inbox?key=${encodeURIComponent(it.key)}`, { method: 'DELETE' });
      setOffline(false);
    } catch {
      setOffline(true);
    } finally {
      polling = false;
    }
  };
  const loadPhones = async () => {
    try {
      phones = ((await (await box('/pc/phones')).json()) as { phones: PhoneInfo['phones'] }).phones;
      tell();
    } catch {
      /* sem internet: fica a lista de antes */
    }
  };

  // ---------- o computador acordado ----------
  let blocker: number | null = null;
  const keepAwake = () => {
    const want = !!config?.alone && !powerMonitor.isOnBatteryPower();
    if (want === (blocker !== null)) return;
    if (want) blocker = powerSaveBlocker.start('prevent-app-suspension');
    else {
      powerSaveBlocker.stop(blocker!);
      blocker = null;
    }
  };
  const openWithSystem = (on: boolean) => {
    if (process.platform === 'win32' && app.isPackaged) app.setLoginItemSettings({ openAtLogin: on });
  };

  let timer: NodeJS.Timeout | null = null;
  const every = Number(process.env.DIRETOR_CELULAR_MS) || PHONE_POLL_MS;
  const begin = () => {
    timer ??= setInterval(() => void poll().then(() => push()), every);
    keepAwake();
    void poll().then(() => push(true));
    void loadPhones();
  };
  const halt = () => {
    if (timer) clearInterval(timer);
    timer = null;
    keepAwake();
  };

  /** Chamado com o app pronto: retoma a fila e atualiza o programa da caixa se ele mudou. */
  const start = () => {
    config = read<Config>(configFile());
    const q = read<{ tasks: PhoneTask[]; known: string[]; last: Record<string, PhoneJob> }>(queueFile());
    tasks = (q?.tasks ?? []).map((t) => ({ ...t, job: { ...t.job, step: t.job.step === 'limit' ? 'limit' : 'waiting' } }));
    known = q?.known ?? [];
    last = q?.last ?? {};
    sentThumbs = read<Record<string, number>>(thumbsFile()) ?? {};
    powerMonitor.on('on-ac', keepAwake);
    powerMonitor.on('on-battery', keepAwake);
    powerMonitor.on('resume', () => void poll());
    if (!config) return;
    begin();
    const code = workerCode();
    if (sha256Hex(code) !== config.worker)
      void new PhoneCloud(unseal(config.token), fetcher, apiBase)
        .deploy(config.accountId, code, sha256Hex(unseal(config.key)))
        .then(() => {
          if (!config) return;
          config.worker = sha256Hex(code);
          write(configFile(), config);
        })
        .catch(() => undefined);
  };

  const handle = <A extends unknown[], R>(name: string, fn: (...a: A) => R | Promise<R>) =>
    ipcMain.handle(name, async (_e, ...a) => {
      try {
        return await fn(...(a as A));
      } catch (e) {
        return { error: errorOf(e), ...(e instanceof CloudError && e.fix ? { fix: e.fix } : {}) };
      }
    });
  const taskOf = (id: string): PhoneTask => {
    const t = tasks.find((x) => x.request.id === id);
    if (!t) throw new Error('Este pedido não está mais na fila.');
    return t;
  };

  handle('phone:info', () => {
    if (config) void loadPhones();
    return info();
  });
  handle('phone:connect', async (token: string, accountId?: string) => {
    const code = String(token).trim();
    if (!/^[\w-]{20,200}$/.test(code)) throw new CloudError('Isto não parece o código da Cloudflare. Copie ele inteiro e cole aqui.', 'token');
    const cloud = new PhoneCloud(code, fetcher, apiBase);
    const accounts = await cloud.accounts();
    if (!accounts.length) throw new CloudError('O código não mostra nenhuma conta da Cloudflare. Crie outro pelo botão.', 'token');
    const account = accountId ? accounts.find((a) => a.id === accountId) : accounts.length === 1 ? accounts[0] : undefined;
    if (!account) return { accounts };
    const key = randomBytes(32).toString('hex');
    const script = workerCode();
    const real = await cloud.deploy(account.id, script, sha256Hex(key));
    const url = process.env.DIRETOR_CELULAR_CAIXA || real;
    // Um endereço novo da Cloudflare leva um tempo para responder no mundo todo.
    const until = Date.now() + 180_000;
    for (;;) {
      try {
        await box('/pc/ping', { url, key });
        break;
      } catch (e) {
        if (Date.now() > until) throw new Error(`A caixa foi criada, mas ainda não respondeu (${errorOf(e)}). Espere uns minutos e clique em Ligar de novo.`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    config = { accountId: account.id, account: account.name, url, key: seal(key), token: seal(code), worker: sha256Hex(script), alone: config?.alone ?? false };
    write(configFile(), config);
    sentThumbs = {};
    lastSent = '';
    versions.noVideos(cards().map((c) => c.id));
    begin();
    tell();
    return { ok: true };
  });
  handle('phone:pair', async () => {
    const code = randomBytes(16).toString('hex');
    await box('/pc/pair', { method: 'POST', body: JSON.stringify({ hash: sha256Hex(code), minutes: 10 }) });
    return { url: `${config!.url}/#ligar=${code}`, until: Date.now() + 10 * 60_000 };
  });
  handle('phone:phones', async () => {
    await loadPhones();
    return info();
  });
  handle('phone:forget', async () => {
    await box('/pc/phones', { method: 'DELETE' });
    phones = [];
    tell();
    return { ok: true };
  });
  handle('phone:off', async () => {
    if (!config) return { ok: true };
    await box('/pc/everything', { method: 'DELETE' }).catch(() => undefined);
    await new PhoneCloud(unseal(config.token), fetcher, apiBase).remove(config.accountId);
    openWithSystem(false);
    config = null;
    tasks = [];
    phones = [];
    last = {};
    sentThumbs = {};
    versions.noVideos(cards().map((c) => c.id));
    for (const f of [configFile(), queueFile(), thumbsFile()]) rmSync(f, { force: true });
    halt();
    tell();
    return { ok: true };
  });
  handle('phone:alone', (on: boolean) => {
    if (!config) return info();
    config.alone = !!on;
    write(configFile(), config);
    openWithSystem(config.alone);
    keepAwake();
    changed(0);
    return info();
  });

  // ---------- o que a interface faz com um pedido ----------
  handle('phone:step', (id: string, patch: { step?: PhoneStep; percent?: number; from?: number; version?: number; retryAt?: number; answers?: PhoneAnswer[]; note?: string }) => {
    const t = taskOf(id);
    const working = patch.step && patch.step !== 'waiting' && patch.step !== 'limit' && !ENDED.includes(patch.step);
    if (patch.step) deps.working(!!working);
    if (patch.step === 'done' || patch.step === 'failed') {
      t.job = { ...t.job, ...patch };
      end(t, patch.step, patch.note);
      changed(0);
    } else {
      t.job = { ...t.job, ...patch };
      if (patch.step !== 'rendering') delete t.job.percent;
      if (patch.step && !patch.retryAt) delete t.job.retryAt;
      saveQueue();
      // A porcentagem muda toda hora: vai de poucos em poucos segundos.
      changed(patch.step ? 0 : 4000);
    }
    return { ok: true };
  });
  handle('phone:cancel', (id: string) => {
    const t = tasks.find((x) => x.request.id === id);
    if (t) end(t, 'failed', 'Você tirou este pedido da fila no notebook.');
    changed(0);
    return { ok: true };
  });
  const cardOf = (id: string): ProjectCard => {
    const c = cards().find((x) => x.id === id);
    if (!c) throw new Error('O projeto não está mais na lista do Diretor.');
    return c;
  };
  handle('phone:keep', (id: string, project: unknown, label: string, refresh = true) => {
    const r = versions.keep(cardOf(id).id, project, String(label), refresh !== false);
    sameAsVersion(id);
    return r;
  });
  // 0: o projeto como está no arquivo.
  handle('phone:version', (id: string, n: number) => (n === 0 ? JSON.parse(readFileSync(cardOf(id).path, 'utf8')) : versions.read(cardOf(id).id, n)));
  handle('phone:current', (id: string, n: number) => {
    versions.setCurrent(cardOf(id).id, n);
    sameAsVersion(id);
    return { ok: true };
  });
  handle('phone:hasVideo', (id: string, n: number) => !!versions.list(cardOf(id).id).versions.find((v) => v.n === n)?.video);
  const tempVideo = () => join(dir(), 'video-leve.mp4');
  handle('phone:temp', () => {
    mkdirSync(dir(), { recursive: true });
    rmSync(tempVideo(), { force: true });
    return tempVideo();
  });
  handle('phone:send', async (project: string, n: number) => {
    const file = tempVideo();
    const id = cardOf(project).id;
    if (!existsSync(file) || !statSync(file).size) throw new Error('O vídeo leve não foi gerado.');
    const body = new Uint8Array(await readFile(file));
    // A internet de casa falha às vezes: tenta com calma antes de desistir.
    for (let i = 0; ; i++) {
      try {
        await box(`/pc/video/${id}/${n}.mp4`, { method: 'PUT', body });
        break;
      } catch (e) {
        if (i >= 4) throw new Error(`Não consegui mandar o vídeo (${errorOf(e)}).`);
        await new Promise((r) => setTimeout(r, 5000 * 2 ** i));
      }
    }
    rmSync(file, { force: true });
    const gone = [...versions.videoSent(id, n, body.length).map((old) => ({ id, n: old })), ...versions.trim(MAX_CLOUD_BYTES, { id, n })];
    for (const old of gone) await box(`/pc/video/${old.id}/${old.n}.mp4`, { method: 'DELETE' }).catch(() => undefined);
    return { ok: true };
  });

  return { start, stop: halt, active: (): boolean => tasks.some((t) => !['waiting', 'limit'].includes(t.job.step)) };
}
