// O Diretor no celular, no processo principal: liga a caixa na Cloudflare da pessoa, busca os pedidos, guarda a fila em disco
// (um reinício não perde nada), manda o estado dos projetos e os vídeos leves. Quem edita é a interface
// (src/renderer/phoneStudio.ts). Só conexões de saída: ninguém entra neste computador.
import { app, type BrowserWindow, ipcMain, net, powerMonitor, powerSaveBlocker, safeStorage } from 'electron';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { open, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spokenIds } from '../core/coverPicks';
import { parseMySounds } from '../core/mySounds';
import { soundOf } from '../core/phoneSound';
import { cleanPhoneRequest, PHONE_GOP, PHONE_ID, PHONE_NEW, PHONE_POLL_MS, PHONE_SIDE, type PhoneAnswer, type PhoneAsk, type PhoneCover, type PhoneJob, type PhoneMark, PHONE_DIRECT, PHONE_MAX_PLAN, PHONE_WORK_MS, phoneAskTarget, type PhonePlan, type PhoneProject, type PhoneRequest, type PhoneState, type PhoneStep } from '../shared/phone';
import { CloudError, type Fetch, PhoneCloud, sha256Hex } from './phoneCloud';
import { coverKeys, finalKey, PhoneFiles } from './phoneFiles';
import { makeStrip, smoothArgs } from './phoneStrip';
import { PhoneVersions, projectHash } from './phoneVersions';
import { runFfmpeg } from './referenceAnalyzer';
import { listProjects, projectsDir, writeAtomic } from './projects';
import { parseProject, type Project, projectDuration } from '../core/model';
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
  /** "Notebook sempre pronto": na tomada não dorme, abre com o Windows e faz os pedidos sem ninguém aqui. */
  alone: boolean;
  /** "Mudanças da IA": true aceita tudo; false espera o ok. Mudou nos dois lados: vale a última. */
  direct?: { on: boolean; at: number };
}

/** Um pedido na fila deste computador: o que foi pedido e o andamento que o celular vê. */
export interface PhoneTask {
  request: PhoneRequest;
  job: PhoneJob;
  /** Para a tela do Diretor. */
  projectName: string;
  path: string;
  /** Ninguém pediu: o Diretor, parado, adianta o vídeo de um projeto mexido há pouco. */
  auto?: boolean;
}

/** As marcações que a pessoa fez no celular para explicar ao Claude de fora, por áudio (a tool get_phone_marks). */
export interface PhoneTalk {
  id: string;
  at: number;
  project: string;
  projectName: string;
  version?: number;
  marks: PhoneMark[];
  general?: string;
}

export interface PhoneInfo {
  connected: boolean;
  url: string;
  account: string;
  alone: boolean;
  direct?: { on: boolean; at: number };
  /** As mudanças da IA que esperam o ok, por projeto. */
  asks?: Record<string, PhoneAsk>;
  phones: { at: number; name: string }[];
  tasks: PhoneTask[];
  talks: PhoneTalk[];
  /** Projetos mexidos há pouco cujo vídeo no celular falta ou está velho: o primeiro é o próximo a adiantar. */
  stale: string[];
  /** A última conversa com a caixa não deu certo. */
  offline: boolean;
  /** Abre com o Windows (ligado junto do "Notebook sempre pronto"). */
  opensWithSystem: boolean;
}

const STATE_EVERY = 60_000;
const MAX_PROJECTS = 60;
const DONE_IDS = 200;
/** O plano grátis da Cloudflare vai até 10 GB e cobra o que passar: os vídeos mais antigos saem antes disso. */
const MAX_CLOUD_BYTES = 8_000_000_000;
/** O maior vídeo em alta que vai para a caixa, e o tamanho de cada parte do envio. */
const MAX_FINAL_BYTES = 2_000_000_000;
const PART_BYTES = 24 << 20;
/** Um vídeo pausado segura o que já fez por este tempo; depois, continuar recomeça. */
const PAUSE_MS = 10 * 60_000;
const EDITING_MS = 60_000;
/** Os vídeos que vão sozinhos: só de projetos mexidos nesta semana, curtos (um longo prenderia o computador), e com folga na caixa. */
const AUTO = { days: 7, projects: 8, seconds: 300, cloud: 6_000_000_000, tries: 2 };
const ENDED: PhoneStep[] = ['done', 'failed'];
const hasCaptions = (project: unknown): boolean => {
  try {
    return spokenIds(project as Project).length > 0;
  } catch {
    return false;
  }
};
const soundIn = (project: unknown): PhoneProject['sound'] => {
  try {
    return soundOf(parseProject(project));
  } catch {
    return undefined;
  }
};
/** O vídeo leve de uma versão e a tira dele. */
const videoKeys = (id: string, n: number): [string, string] => [`video/${id}/${n}.mp4`, `video/${id}/${n}.jpg`];
const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function registerPhone(deps: { window: () => BrowserWindow | null; working: (on: boolean) => void; ffmpegPath: () => string; exporting: () => boolean }) {
  const dir = () => join(app.getPath('userData'), 'celular');
  const configFile = () => join(dir(), 'config.json');
  const filesFile = () => join(dir(), 'arquivos.json');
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
  /** A última capa ou vídeo em alta que não deu certo, por projeto. */
  let sideLast: Record<string, PhoneJob> = {};
  let talks: PhoneTalk[] = [];
  /** O último projeto pedido no celular que não deu para criar. */
  let createFailed: PhoneJob | null = null;
  /** De que pedido do celular nasceu cada projeto novo: ele abre sozinho lá, com o que a pessoa já tinha escrito. */
  let born: [project: string, request: string][] = [];
  /** As mudanças da IA que esperam o ok: a versão de antes, por projeto. */
  let asks: Record<string, number> = {};
  /** Os projetos em que o Claude de fora está trabalhando. */
  let plans: Record<string, PhonePlan> = {};
  let stale: string[] = [];
  /** Quantas vezes cada conteúdo já foi adiantado: o que falha ou é sempre interrompido não fica em laço. */
  const autoTried = new Map<string, number>();
  const files = new PhoneFiles(() => read(filesFile()), (all) => write(filesFile(), all));
  let offline = false;
  let phones: PhoneInfo['phones'] = [];
  const saveQueue = () => write(queueFile(), { tasks, known, last, sideLast, talks, createFailed, born, asks, plans });

  // ---------- a caixa ----------
  /** Desligando: nada mais é mandado para a caixa, só o pedido que a esvazia. */
  let leaving = false;
  const EVERYTHING = '/pc/everything';
  /** Os arquivos grandes a caminho da caixa: desligar cancela, para nenhum chegar depois da limpeza. */
  let sending = new AbortController();
  const box = async (path: string, init: { method?: string; body?: string | Uint8Array<ArrayBuffer>; url?: string; key?: string; slow?: boolean } = {}): Promise<Response> => {
    if ((!config || (leaving && path !== EVERYTHING)) && !init.url) throw new Error('desligado');
    const big = init.body instanceof Uint8Array && init.body.length > 1_000_000;
    const time = AbortSignal.timeout(init.slow || init.body instanceof Uint8Array ? 15 * 60_000 : 30_000);
    const r = await fetcher(`${init.url ?? config!.url}${path}`, { method: init.method ?? 'GET', headers: { authorization: `Bearer ${init.key ?? unseal(config!.key)}` }, body: init.body, signal: big || init.slow ? AbortSignal.any([time, sending.signal]) : time });
    if (!r.ok) throw new Error(`a caixa respondeu ${r.status}`);
    return r;
  };
  /** O mesmo, para mandar um arquivo: a internet de casa falha às vezes, então tenta com calma antes de desistir. */
  const upload = async (path: string, init: { method?: string; body?: string | Uint8Array<ArrayBuffer> }): Promise<Response> => {
    for (let i = 0; ; i++) {
      try {
        return await box(path, init);
      } catch (e) {
        if (i >= 4) throw new Error(`Não consegui mandar o arquivo para a caixa (${errorOf(e)}).`);
        await new Promise((r) => setTimeout(r, 5000 * 2 ** i));
      }
    }
  };
  const drop = async (keys: string[]) => {
    for (const k of keys) await box(`/pc/${k}`, { method: 'DELETE' }).catch(() => undefined);
  };
  /** Abre lugar para um arquivo que vai chegar: primeiro saem os vídeos em alta mais antigos, depois os leves. */
  const makeRoom = async (bytes: number, final?: string) => {
    const out = files.makeRoom(MAX_CLOUD_BYTES, versions.total(), bytes, final);
    out.push(...versions.trim(MAX_CLOUD_BYTES - files.total() - bytes).flatMap((v) => videoKeys(v.id, v.n)));
    await drop(out);
  };
  const workerCode = () => readFileSync(join(__dirname, '..', 'phone', 'worker.js'), 'utf8');

  // ---------- o estado para o celular ----------
  const hashes = new Map<string, { mtime: number; hash: string; captions: boolean; sound?: PhoneProject['sound'] }>();
  const fileOf = (c: ProjectCard): { hash: string; captions: boolean; sound?: PhoneProject['sound'] } | null => {
    const h = hashes.get(c.id);
    if (h?.mtime === c.updatedAt) return h;
    // Gravado agora há pouco: a pessoa está editando. Mudou, e a conta do arquivo inteiro espera ela parar (este processo
    // entrega o mouse à janela).
    if (Date.now() - c.updatedAt < EDITING_MS) return { hash: '', captions: h?.captions ?? false, sound: h?.sound };
    try {
      const raw = readFileSync(c.path, 'utf8');
      const project = JSON.parse(raw);
      const f = { mtime: c.updatedAt, hash: projectHash(project), captions: hasCaptions(project), sound: soundIn(project) };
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
    const project = v && versions.read(id, v.n);
    if (v) hashes.set(id, { mtime: c.updatedAt, hash: v.hash, captions: hasCaptions(project), sound: soundIn(project) });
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
  let soundsSeen = { at: -1, list: [] as NonNullable<PhoneState['sounds']> };
  /** As músicas dos Meus sons (os efeitos ficam de fora). */
  const soundNames = (): NonNullable<PhoneState['sounds']> => {
    const file = join(app.getPath('userData'), 'meus-sons.json');
    try {
      const at = statSync(file).mtimeMs;
      if (at !== soundsSeen.at) soundsSeen = { at, list: parseMySounds(read(file)).filter((s) => s.kind === 'music').slice(0, 60).map(({ id, name, secs }) => ({ id, name, secs })) };
      return soundsSeen.list;
    } catch {
      return [];
    }
  };
  /** A mudança que espera o ok: só depois que a versão com ela existe. */
  const askOf = (id: string): PhoneAsk | undefined => {
    const now = versions.current(id)?.n;
    const from = asks[id];
    if (!from || !now || now === from) return undefined;
    const l = last[id];
    return { from, ...(l?.version === now && l.answers ? { answers: l.answers } : {}), ...(l?.version === now && l.note ? { note: l.note } : {}) };
  };
  const allAsks = (): Record<string, PhoneAsk> => Object.fromEntries(Object.keys(asks).flatMap((id) => (askOf(id) ? [[id, askOf(id)!]] : [])));
  const planNow = (id: string): PhonePlan | undefined => {
    const p = plans[id];
    // Um dia sem notícia: esse trabalho não volta mais.
    return p && Date.now() - p.at < (p.items.length ? 86_400_000 : PHONE_WORK_MS) ? p : undefined;
  };
  const stateNow = (list: ProjectCard[]): PhoneState => ({
    at: 0,
    alone: !!config?.alone,
    direct: config?.direct?.on ?? true,
    styles: styleNames(),
    sounds: soundNames(),
    projects: list.slice(0, MAX_PROJECTS).map((c): PhoneProject => {
      const v = versions.list(c.id);
      const mine = tasks.filter((t) => t.job.project === c.id).map((t) => t.job);
      const job = mine.find((j) => !PHONE_SIDE.includes(j.kind));
      const side = mine.filter((j) => PHONE_SIDE.includes(j.kind));
      const talk = talks.find((t) => t.project === c.id);
      const from = born.find((x) => x[0] === c.id)?.[1];
      const now = versions.current(c.id);
      const file = now && fileOf(c);
      const ask = askOf(c.id);
      const plan = planNow(c.id);
      return {
        id: c.id,
        name: c.name,
        width: c.width,
        height: c.height,
        duration: Math.round(c.duration * 100) / 100,
        updatedAt: c.updatedAt,
        thumb: sentThumbs[c.id] ?? 0,
        ...(from ? { born: from } : {}),
        version: v.current,
        ...(now && file?.hash !== now.hash ? { changed: true } : {}),
        versions: v.versions,
        ...(job ? { job } : {}),
        ...(last[c.id] ? { last: last[c.id] } : {}),
        ...(file?.captions ? { captions: true } : {}),
        ...(file?.sound ? { sound: file.sound } : {}),
        ...files.list(c.id),
        ...(side.length ? { side } : {}),
        ...(sideLast[c.id] ? { sideLast: sideLast[c.id] } : {}),
        ...(talk ? { talk: { id: talk.id, marks: talk.marks.length } } : {}),
        ...(ask ? { ask } : {}),
        ...(plan ? { plan } : {}),
      };
    }),
    ...(tasks.some((t) => t.job.kind === 'create') ? { creating: tasks.filter((t) => t.job.kind === 'create').map((t) => t.job) } : {}),
    ...(createFailed ? { createFailed } : {}),
  });
  /** Os projetos cujo vídeo vale a pena adiantar, do mexido por último para o mais antigo. */
  const autoKey = (id: string, hash: string) => `${id}:${hash}`;
  const findStale = (list: ProjectCard[]): string[] => {
    if (versions.total() + files.total() > AUTO.cloud) return [];
    return list
      .slice(0, AUTO.projects)
      .filter((c) => {
        if (!(c.duration > 0) || c.duration > AUTO.seconds || Date.now() - c.updatedAt > AUTO.days * 86_400_000 || tasks.some((t) => t.job.project === c.id)) return false;
        const hash = fileOf(c)?.hash;
        const now = versions.current(c.id);
        return !!hash && (now?.hash !== hash || !now.video) && (autoTried.get(autoKey(c.id, hash)) ?? 0) < AUTO.tries;
      })
      .map((c) => c.id);
  };

  /** As miniaturas que já estão na caixa (id → quando foi feita). */
  let sentThumbs: Record<string, number> = {};
  const thumbsFile = () => join(dir(), 'miniaturas.json');
  let pushing: Promise<void> | null = null;
  let again = false;
  let lastPush = 0;
  let lastSent = '';
  /** Manda o estado (e as miniaturas novas). Um de cada vez; o que mudou no meio vai logo depois. */
  const push = (force = false): Promise<void> => {
    if (!config || leaving) return Promise.resolve();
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
          for (const id of new Set([...Object.keys(sentThumbs), ...versions.projects(), ...files.projects()])) {
            if (all.has(id)) continue;
            await box(`/pc/project/${id}`, { method: 'DELETE' });
            delete sentThumbs[id];
            delete last[id];
            delete sideLast[id];
            talks = talks.filter((t) => t.project !== id);
            files.forget(id);
            versions.forget(id);
            write(thumbsFile(), sentThumbs);
          }
          const due = findStale(list);
          if (due.join() !== stale.join()) {
            stale = due;
            tell();
          }
          const body = JSON.stringify(stateNow(list));
          if (force || body !== lastSent || Date.now() - lastPush >= STATE_EVERY) {
            await box('/pc/state', { method: 'PUT', body });
            lastSent = body;
            lastPush = Date.now();
          }
          setOffline(false);
        } while (again && config && !leaving);
      } catch {
        if (!leaving) setOffline(true);
      } finally {
        pushing = null;
      }
    })();
    return pushing;
  };

  /** Quanto dura o vídeo de uma versão guardada. */
  const lengthOf = (id: string, n: number): number => projectDuration(versions.read(id, n) as Project);
  const stripTried = new Map<string, number>();
  let stripping = false;
  /** O último envio da tira de um vídeo antigo: desligar espera por ele. */
  let stripSent: Promise<unknown> = Promise.resolve();
  /** Os vídeos que foram para o celular antes de existir a tira: um por vez, sem gerar o projeto de novo. */
  const oldVideos = async (): Promise<void> => {
    if (!config || leaving || stripping || offline || deps.exporting() || tasks.some((t) => t.job.step !== 'waiting' && t.job.step !== 'limit')) return;
    const c = cards().find((x) => {
      const v = versions.current(x.id);
      return v?.video && !v.strip && (stripTried.get(`${x.id}:${v.n}`) ?? 0) < 2;
    });
    if (!c) return;
    stripping = true;
    const { n } = versions.current(c.id)!;
    stripTried.set(`${c.id}:${n}`, (stripTried.get(`${c.id}:${n}`) ?? 0) + 1);
    const was = join(dir(), 'video-antigo.mp4');
    const better = join(dir(), 'video-antigo-novo.mp4');
    try {
      const [video, picture] = videoKeys(c.id, n);
      await writeFile(was, new Uint8Array(await (await box(`/pc/${video}`, { slow: true })).arrayBuffer()));
      await runFfmpeg(deps.ffmpegPath(), smoothArgs(was, better, PHONE_GOP), 0);
      const strip = await makeStrip(deps.ffmpegPath(), better, lengthOf(c.id, n));
      const body = new Uint8Array(await readFile(better));
      const send = async () => {
        await box(`/pc/${picture}`, { method: 'PUT', body: strip.jpg });
        await box(`/pc/${video}`, { method: 'PUT', body });
      };
      await (stripSent = send());
      await drop(versions.videoSent(c.id, n, body.length, strip.every).flatMap((old) => videoKeys(c.id, old)));
      changed();
    } catch {
      /* fica com a linha do tempo lisa; tenta mais uma vez */
    } finally {
      for (const f of [was, better]) rmSync(f, { force: true });
      stripping = false;
    }
  };

  const info = (): PhoneInfo => ({
    connected: !!config,
    url: config?.url ?? '',
    account: config?.account ?? '',
    alone: !!config?.alone,
    direct: config?.direct,
    asks: allAsks(),
    phones,
    tasks,
    talks,
    stale,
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
    // Com "Esperar meu ok", a mudança já está no vídeo e a versão de antes fica à mão até a pessoa responder.
    if (step === 'done' && t.job.kind === 'edit' && config?.direct?.on === false && t.job.from && t.job.version !== t.job.from) asks[t.job.project] ??= t.job.from;
    if (step === 'done' && t.job.kind === 'restore') delete asks[t.job.project];
    if (t.job.kind === 'quick' && t.request.files?.length) void box(`/pc/material/${t.job.id}`, { method: 'DELETE' }).catch(() => undefined);
    if (t.job.kind === 'create') {
      if (step === 'failed') createFailed = t.job;
      void box(`/pc/material/${t.job.id}`, { method: 'DELETE' }).catch(() => undefined);
    } else if (t.auto) {
      // Ninguém pediu: terminou ou não deu, o celular não precisa de um aviso.
    } else if (!PHONE_SIDE.includes(t.job.kind)) last[t.job.project] = t.job;
    else if (step === 'failed' || t.job.note) sideLast[t.job.project] = t.job;
    else delete sideLast[t.job.project];
    saveQueue();
  };
  /** "Mudanças da IA", mudada aqui ou no celular. Aceitar tudo vale também para a que esperava. */
  const setDirect = (on: boolean, at: number) => {
    if (!config || (config.direct && config.direct.at >= at)) return;
    config.direct = { on, at };
    if (on) asks = {};
    write(configFile(), config);
    saveQueue();
  };
  /** O ok, a escolha e, na tela Baixados, pausar, continuar, cancelar ou excluir. */
  const control = async (r: PhoneRequest): Promise<void> => {
    if (r.act === 'direct') return setDirect(r.target === PHONE_DIRECT.on, r.at);
    if (r.act === 'accept') {
      const now = versions.current(r.project)?.n;
      if (now && r.target === phoneAskTarget(now)) delete asks[r.project];
      return;
    }
    const t = tasks.find((x) => x.request.id === r.target && PHONE_SIDE.includes(x.job.kind));
    if (r.act === 'delete') return drop(files.remove(r.project, r.target!));
    if (!t) return;
    // Quem está gerando o vídeo vê que o pedido saiu da fila e para.
    if (r.act === 'cancel') tasks = tasks.filter((x) => x !== t);
    else if (r.act === 'pause') t.job = { ...t.job, paused: true };
    else {
      t.job = { ...t.job };
      delete t.job.paused;
    }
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
          // O mesmo pedido outra vez (um toque repetido, a resposta que se perdeu): já há um na fila que serve.
          const double = tasks.some(
            (t) =>
              t.request.kind === r.kind &&
              t.job.project === r.project &&
              ((r.kind === 'video' && t.job.step === 'waiting') ||
                (r.kind === 'final' && t.request.version === r.version && t.request.volume === r.volume) ||
                (r.kind === 'cover' && t.request.version === r.version && t.request.time === r.time && t.request.captions === r.captions)),
          );
          if (r.kind === 'control') {
            await control(r);
            got = true;
          } else if (r.kind === 'create') {
            createFailed = null;
            tasks.push({ request: r, job: { id: r.id, project: PHONE_NEW, kind: 'create', at: r.at, step: 'waiting', marks: 0, name: r.name }, projectName: r.name!, path: '' });
            got = true;
          } else if (card && r.kind === 'talk') {
            // Fica guardado para o Claude de fora ler: não é trabalho para a fila.
            talks = [{ id: r.id, at: r.at, project: r.project, projectName: card.name, ...(r.version ? { version: r.version } : {}), marks: r.marks ?? [], ...(r.general ? { general: r.general } : {}) }, ...talks.filter((t) => t.project !== r.project)];
            got = true;
          } else if (card && !double) {
            tasks.push({ request: r, job: { id: r.id, project: r.project, kind: r.kind, at: r.at, step: 'waiting', marks: r.marks?.length ?? 0, ...(r.kind === 'final' ? { of: r.version, volume: r.volume } : {}) }, projectName: card.name, path: card.path });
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
    timer ??= setInterval(() => void poll().then(() => push()).then(() => oldVideos()), every);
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
    const q = read<{ tasks: PhoneTask[]; known: string[]; last: Record<string, PhoneJob>; sideLast?: Record<string, PhoneJob>; talks?: PhoneTalk[]; createFailed?: PhoneJob | null; born?: typeof born; asks?: typeof asks; plans?: typeof plans }>(queueFile());
    tasks = (q?.tasks ?? []).map((t) => ({ ...t, job: { ...t.job, step: t.job.step === 'limit' ? 'limit' : 'waiting' } }));
    known = q?.known ?? [];
    last = q?.last ?? {};
    sideLast = q?.sideLast ?? {};
    talks = q?.talks ?? [];
    createFailed = q?.createFailed ?? null;
    born = q?.born ?? [];
    asks = q?.asks ?? {};
    plans = q?.plans ?? {};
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
    files.clear();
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
    // Para de mandar antes de apagar. Um estado que ainda estivesse a caminho chegaria depois da limpeza e ficaria na
    // nuvem: a caixa não sairia vazia, e a Cloudflare não apaga um depósito com arquivo dentro.
    leaving = true;
    sending.abort();
    halt();
    if (soon) clearTimeout(soon.timer);
    soon = null;
    try {
      await pushing;
      await stripSent.catch(() => undefined);
      await box(EVERYTHING, { method: 'DELETE' }).catch(() => undefined);
      await new PhoneCloud(unseal(config.token), fetcher, apiBase).remove(config.accountId);
      openWithSystem(false);
      config = null;
      tasks = [];
      phones = [];
      last = {};
      sideLast = {};
      talks = [];
      createFailed = null;
      files.clear();
      sentThumbs = {};
      versions.noVideos(cards().map((c) => c.id));
      for (const f of [configFile(), queueFile(), thumbsFile(), filesFile()]) rmSync(f, { force: true });
      halt();
    } finally {
      leaving = false;
      sending = new AbortController();
    }
    tell();
    return { ok: true };
  });
  handle('phone:direct', (on: boolean, at: number) => {
    setDirect(!!on, Number(at) || Date.now());
    changed(0);
    return info();
  });
  /** O Claude de fora vai editar direto: o que ele mudar a partir da versão de agora espera o ok. */
  handle('phone:ask', (project: string) => {
    const { id } = cardOf(project);
    const now = versions.current(id)?.n;
    if (now && !asks[id] && config?.direct?.on === false) {
      asks[id] = now;
      saveQueue();
    }
    return { ok: true };
  });
  /** A resposta dada aqui. Recusar é um pedido de voltar para a versão de antes (devolve o id dele). */
  handle('phone:answer', (project: string, yes: boolean) => {
    const card = cardOf(project);
    const from = asks[card.id];
    if (!from) return { ok: true };
    const id = `r${randomBytes(8).toString('hex')}`;
    const at = Date.now();
    if (yes) delete asks[card.id];
    else tasks.push({ request: { id, at, project: card.id, kind: 'restore', version: from }, job: { id, project: card.id, kind: 'restore', at, step: 'waiting', marks: 0 }, projectName: card.name, path: card.path });
    saveQueue();
    changed(0);
    return { ok: true, ...(yes ? {} : { task: id }) };
  });
  /** O Claude de fora está neste projeto. Com `items`: o que já entrou e o que falta (vazio, ou tudo pronto: acabou). */
  handle('phone:plan', (project: string, items?: PhonePlan['items']) => {
    const id = cardOf(project).id;
    if (items) {
      const list = items.slice(0, PHONE_MAX_PLAN).map((x) => ({ text: String(x.text).slice(0, 80), ...(x.done ? { done: true } : {}) }));
      if (list.some((x) => !x.done)) plans[id] = { at: Date.now(), items: list };
      else delete plans[id];
    } else plans[id] = { at: Date.now(), items: plans[id]?.items ?? [] };
    saveQueue();
    changed(items ? 0 : 4000);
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
  handle('phone:step', (id: string, patch: { step?: PhoneStep; percent?: number; from?: number; version?: number; retryAt?: number; answers?: PhoneAnswer[]; note?: string; log?: string[] }) => {
    const t = taskOf(id);
    const working = patch.step && patch.step !== 'waiting' && patch.step !== 'limit' && !ENDED.includes(patch.step);
    if (patch.step) deps.working(!!working);
    if (patch.step === 'done' || patch.step === 'failed') {
      t.job = { ...t.job, ...patch };
      delete t.job.log;
      delete t.job.shot;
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
  /** Como a edição está agora, para quem acompanha no celular. */
  handle('phone:shot', async (taskId: string, jpg: Uint8Array<ArrayBuffer>, at: number) => {
    const t = taskOf(taskId);
    await box(`/pc/cover/${t.job.project}/agora.jpg`, { method: 'PUT', body: jpg });
    t.job = { ...t.job, shot: { v: Date.now(), at } };
    changed(0);
    return { ok: true };
  });
  /** O Diretor está parado: adianta o vídeo deste projeto. */
  handle('phone:auto', (project: string) => {
    const card = cardOf(project);
    const hash = fileOf(card)?.hash ?? '';
    autoTried.set(autoKey(project, hash), (autoTried.get(autoKey(project, hash)) ?? 0) + 1);
    stale = stale.filter((x) => x !== project);
    const id = `a${randomBytes(8).toString('hex')}`;
    const at = Date.now();
    tasks.push({ request: { id, at, project, kind: 'video' }, job: { id, project, kind: 'video', at, step: 'waiting', marks: 0 }, projectName: card.name, path: card.path, auto: true });
    saveQueue();
    changed(0);
    return { ok: true };
  });
  /** O material de um projeto novo, da caixa para uma pasta ao lado dos projetos. Um arquivo que não veio não segura os outros. */
  handle('phone:material', async (taskId: string) => {
    const t = taskOf(taskId);
    const wanted = t.request.files ?? [];
    const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 80);
    const to = join(projectsDir(), 'Do celular', `${safe(t.projectName) || 'Projeto'} ${t.job.id.slice(-4)}`);
    const got: string[] = [];
    const missing: string[] = [];
    for (const [i, f] of wanted.entries()) {
      const ext = extname(f.file);
      const base = safe(f.name.replace(/\.[a-z0-9]{2,5}$/i, '')) || 'arquivo';
      const path = join(to, `${i + 1} ${base}${ext}`);
      mkdirSync(to, { recursive: true });
      for (let n = 0; !existsSync(path); n++) {
        if (!tasks.includes(t)) throw new Error('O pedido foi tirado da fila.');
        try {
          const r = await fetcher(`${config!.url}/pc/material/${t.job.id}/${f.file}`, { headers: { authorization: `Bearer ${unseal(config!.key)}` }, signal: AbortSignal.timeout(30 * 60_000) });
          if (r.status === 404) break;
          if (!r.ok || !r.body) throw new Error(`a caixa respondeu ${r.status}`);
          await pipeline(Readable.fromWeb(r.body as never), createWriteStream(`${path}.parte`));
          renameSync(`${path}.parte`, path);
        } catch (e) {
          rmSync(`${path}.parte`, { force: true });
          if (n >= 3) throw new Error(`Não consegui buscar os arquivos que o celular mandou (${errorOf(e)}).`);
          await new Promise((ok) => setTimeout(ok, 5000 * 2 ** n));
        }
      }
      if (existsSync(path)) got.push(path);
      else missing.push(f.name);
      t.job = { ...t.job, percent: Math.round(((i + 1) / wanted.length) * 100) };
      changed(2000);
    }
    return { paths: got, missing };
  });
  /** O projeto nasceu: o pedido de criar vira a primeira edição dele (edit), só o vídeo leve (video), ou acaba aqui (null). */
  handle('phone:created', (taskId: string, project: string, next: 'edit' | 'video' | null, note: string) => {
    const t = taskOf(taskId);
    const card = cardOf(project);
    const at = Date.now();
    end(t, 'done');
    born = [[project, taskId] as [string, string], ...born].slice(0, 20);
    const job: PhoneJob = { id: `n${randomBytes(8).toString('hex')}`, project, kind: next ?? 'video', at, step: 'waiting', marks: 0, fresh: true, ...(note ? { note } : {}) };
    if (next) tasks.push({ request: { ...t.request, id: job.id, at, project, kind: next, fresh: true }, job, projectName: card.name, path: card.path });
    else if (note) last[project] = { ...job, step: 'failed', endedAt: at };
    saveQueue();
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
  const tempSound = () => join(dir(), 'som.wav');
  handle('phone:temp', (sound?: boolean) => {
    const file = sound ? tempSound() : tempVideo();
    mkdirSync(dir(), { recursive: true });
    rmSync(file, { force: true });
    return file;
  });
  /** Só o som mudou: o vídeo leve da versão `n`, que já está na caixa, com o som novo (phoneTemp), sem desenhar nada de novo. */
  handle('phone:sound', async (project: string, n: number) => {
    const was = join(dir(), 'video-de-antes.mp4');
    try {
      await writeFile(was, new Uint8Array(await (await box(`/pc/${videoKeys(cardOf(project).id, n)[0]}`, { slow: true })).arrayBuffer()));
      rmSync(tempVideo(), { force: true });
      await runFfmpeg(deps.ffmpegPath(), ['-y', '-i', was, '-i', tempSound(), '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', tempVideo()], 0);
      return { ok: true };
    } finally {
      for (const f of [was, tempSound()]) rmSync(f, { force: true });
    }
  });
  handle('phone:send', async (project: string, n: number) => {
    const file = tempVideo();
    const id = cardOf(project).id;
    if (!existsSync(file) || !statSync(file).size) throw new Error('O vídeo leve não foi gerado.');
    const body = new Uint8Array(await readFile(file));
    await makeRoom(body.length);
    const [video, picture] = videoKeys(id, n);
    // Sem a tira o vídeo vai do mesmo jeito: a linha do tempo do celular fica lisa.
    const strip = await makeStrip(deps.ffmpegPath(), file, lengthOf(id, n)).catch(() => null);
    if (strip) await upload(`/pc/${picture}`, { method: 'PUT', body: strip.jpg });
    await upload(`/pc/${video}`, { method: 'PUT', body });
    rmSync(file, { force: true });
    await drop(versions.videoSent(id, n, body.length, strip?.every).flatMap((old) => videoKeys(id, old)));
    return { ok: true };
  });
  handle('phone:cover', (project: string, id: string) => files.cover(cardOf(project).id, id) ?? { error: 'Esta capa não está mais na lista.' });
  handle('phone:covers', async (project: string, made: { cover: PhoneCover; big: Uint8Array<ArrayBuffer>; small: Uint8Array<ArrayBuffer> }[]) => {
    const id = cardOf(project).id;
    if (made.some((m) => !PHONE_ID.test(m.cover.id))) throw new Error('Esta capa veio com um nome inválido.');
    await makeRoom(made.reduce((t, m) => t + m.big.length + m.small.length, 0));
    for (const m of made) {
      const [big, small] = coverKeys(id, m.cover.id);
      await upload(`/pc/${big}`, { method: 'PUT', body: m.big });
      await upload(`/pc/${small}`, { method: 'PUT', body: m.small });
    }
    await drop(files.addCovers(id, made.map((m) => ({ ...m.cover, bytes: m.big.length + m.small.length }))));
    changed(0);
    return { ok: true };
  });
  /** Manda o vídeo em alta qualidade, em partes (um envio só vai até 100 MB no plano grátis). */
  handle('phone:final', async (taskId: string, n: number) => {
    const t = taskOf(taskId);
    const id = cardOf(t.job.project).id;
    const file = tempVideo();
    const bytes = existsSync(file) ? statSync(file).size : 0;
    if (!bytes) throw new Error('O vídeo não foi gerado.');
    if (bytes > MAX_FINAL_BYTES) {
      rmSync(file, { force: true });
      throw new Error('O vídeo em alta qualidade passa de 2 GB: exporte pelo notebook.');
    }
    await makeRoom(bytes, id);
    const at = `/pc/${finalKey(id, taskId)}`;
    const { id: up } = (await (await upload(at, { method: 'POST' })).json()) as { id: string };
    const where = `${at}?envio=${encodeURIComponent(up)}`;
    const f = await open(file);
    try {
      const parts: unknown[] = [];
      for (let pos = 0; pos < bytes; pos += PART_BYTES) {
        for (const since = Date.now(); t.job.paused && tasks.includes(t); await new Promise((r) => setTimeout(r, 300)))
          // Pausado por muito tempo, ou com outro pedido esperando: larga o envio, e ele recomeça quando a pessoa continuar.
          if (Date.now() - since > PAUSE_MS || tasks.some((x) => x !== t && !x.job.paused)) throw new Error('pausado');
        if (!tasks.includes(t)) throw new Error('O pedido foi tirado da fila.');
        const part = new Uint8Array(Math.min(PART_BYTES, bytes - pos));
        await f.read(part, 0, part.length, pos);
        parts.push(await (await upload(`${where}&parte=${parts.length + 1}`, { method: 'PUT', body: part })).json());
        t.job = { ...t.job, percent: Math.floor(((pos + part.length) / bytes) * 100) };
        changed(4000);
      }
      await upload(where, { method: 'POST', body: JSON.stringify({ parts }) });
    } catch (e) {
      await box(where, { method: 'DELETE' }).catch(() => undefined);
      throw e;
    } finally {
      await f.close();
    }
    rmSync(file, { force: true });
    files.addFinal(id, { id: taskId, version: n, at: Date.now(), bytes, ...(t.request.volume ? { volume: t.request.volume } : {}) });
    return { ok: true };
  });
  /** Um pedido que nasce aqui: o Claude de fora terminou e quer o vídeo no celular. As marcações que ele leu estão atendidas. */
  handle('phone:show', (project: string, note: string) => {
    if (!config) throw new Error('desligado');
    const card = cardOf(project);
    talks = talks.filter((t) => t.project !== card.id);
    if (!plans[card.id]?.items.length) delete plans[card.id];
    const old = tasks.find((t) => t.request.kind === 'video' && t.job.project === card.id && t.job.step === 'waiting');
    const id = old?.request.id ?? `d${randomBytes(8).toString('hex')}`;
    if (!old) tasks.push({ request: { id, at: Date.now(), project: card.id, kind: 'video' }, job: { id, project: card.id, kind: 'video', at: Date.now(), step: 'waiting', marks: 0 }, projectName: card.name, path: card.path });
    const t = taskOf(id);
    if (note) t.job.note = note;
    saveQueue();
    changed(0);
    return { ok: true };
  });

  return { start, stop: halt, active: (): boolean => tasks.some((t) => !['waiting', 'limit'].includes(t.job.step)) };
}
