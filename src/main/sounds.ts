// Sons prontos e sons da internet: grava o WAV de um som pronto (feito na hora, src/core/audio/sounds.ts) e baixa músicas e
// efeitos livres (src/core/stockSounds.ts). Tudo vai para a pasta Música/Diretor, para o projeto continuar achando depois.
// Quem pede nunca passa um endereço: o download usa só o que veio da última busca.

import { app, type BrowserWindow, dialog, ipcMain, net, shell } from 'electron';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { readySound, SOUNDS_VERSION, soundWav } from '../core/audio/sounds';
import { freeSoundName, kindBySeconds, MY_SOUND_ID, type MySound, type MySoundKind, newMySoundId, parseMySounds, soundNameFromFile } from '../core/mySounds';
import { AUDIO_EXTENSIONS } from '../shared/mediaFiles';
import { slugify } from '../core/stockPhotos';
import { parseSounds, publicSound, type SoundResult, soundExtension, soundFileName, soundsRequest, type StockSound, type StockSoundKind } from '../core/stockSounds';

const recent = new Map<string, StockSound>();
const REMEMBER = 300;
const MAX_BYTES = 120 * 1024 * 1024;

export const soundsDir = () => process.env.DIRETOR_SOUNDS_DIR || join(app.getPath('music'), 'Diretor');

const has = (path: string) => existsSync(path) && statSync(path).size > 0;

export interface SoundFile {
  path: string;
  name: string;
  credit?: string;
}

function readyFile(id: unknown): SoundFile | { error: string } {
  const d = typeof id === 'string' ? readySound(id) : undefined;
  if (!d) return { error: 'Som não encontrado.' };
  const dir = join(soundsDir(), 'Sons prontos');
  const path = join(dir, `${slugify(d.label)}${SOUNDS_VERSION > 1 ? `-${SOUNDS_VERSION}` : ''}.wav`);
  try {
    if (!has(path)) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${path}.part`, soundWav(d.id)!);
      renameSync(`${path}.part`, path);
    }
    return { path, name: basename(path) };
  } catch (e) {
    rmSync(`${path}.part`, { force: true });
    return { error: `Não consegui gravar o som: ${e instanceof Error ? e.message : e}.` };
  }
}

async function search(query: string, kind?: StockSoundKind): Promise<{ sounds: SoundResult[] } | { error: string }> {
  const req = soundsRequest(query, { kind }, app.getVersion());
  let res: Response;
  try {
    res = await net.fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(20_000), cache: 'no-store' });
  } catch (e) {
    if (e instanceof Error && e.name === 'TimeoutError') return { error: 'A busca demorou demais. Confira a internet e tente de novo.' };
    return { error: 'Não consegui falar com o acervo de sons. Confira a internet.' };
  }
  if (res.status === 429) return { error: 'O acervo pediu uma pausa (muitas buscas seguidas). Espere um pouco e tente de novo.' };
  if (!res.ok) return { error: `O acervo de sons respondeu ${res.status}. Tente de novo em alguns minutos.` };
  let list: StockSound[];
  try {
    list = parseSounds(await res.json());
  } catch {
    return { error: 'O acervo de sons respondeu algo que não entendi. Tente de novo.' };
  }
  for (const s of list) {
    recent.delete(s.id);
    recent.set(s.id, s);
  }
  while (recent.size > REMEMBER) recent.delete(recent.keys().next().value!);
  return { sounds: list.map(publicSound) };
}

const going = new Map<string, Promise<SoundFile | { error: string }>>();

async function download(s: StockSound): Promise<SoundFile | { error: string }> {
  const dir = soundsDir();
  const done = join(dir, soundFileName(s));
  const credit = s.credit ? { credit: s.credit } : {};
  if (has(done)) return { path: done, name: basename(done), ...credit };
  let res: Response;
  try {
    res = await net.fetch(s.downloadUrl, { signal: AbortSignal.timeout(120_000), redirect: 'follow', credentials: 'omit' });
  } catch (e) {
    if (e instanceof Error && e.name === 'TimeoutError') return { error: 'O download demorou demais. Tente de novo, ou escolha outro som.' };
    return { error: 'Não consegui baixar o som. Confira a internet.' };
  }
  if (!res.ok || !res.body) return { error: `O site do som respondeu ${res.status}. Escolha outro.` };
  const type = res.headers.get('content-type');
  if (type && !/^(audio|video)\/|octet-stream|ogg/i.test(type)) return { error: 'O endereço não entregou um som. Escolha outro.' };
  // Sem o tipo na busca, vale o que o site disse agora (e fica anotado para achar o arquivo na próxima vez).
  if (type && !/octet-stream/i.test(type)) s.ext = soundExtension(s.ext === 'mp3' ? '' : s.ext, s.downloadUrl, type);
  const path = join(dir, soundFileName(s));
  const part = `${path}.part`;
  try {
    mkdirSync(dir, { recursive: true });
    const out = createWriteStream(part);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    let got = 0;
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      got += value.byteLength;
      if (got > MAX_BYTES) throw new Error('o arquivo é grande demais (mais de 120 MB)');
      await new Promise<void>((ok, bad) => out.write(value, (err) => (err ? bad(err) : ok())));
    }
    await new Promise<void>((ok, bad) => out.end((err?: Error | null) => (err ? bad(err) : ok())));
    if (!got) throw new Error('o arquivo veio vazio');
    renameSync(part, path);
  } catch (e) {
    rmSync(part, { force: true });
    return { error: `Não consegui baixar o som: ${e instanceof Error ? e.message : e}.` };
  }
  return { path, name: basename(path), ...credit };
}

export interface SoundsDeps {
  probe: (path: string) => Promise<{ duration: number; hasAudio: boolean } | { error: string }>;
  window: () => BrowserWindow | null;
}

// ---------- Meus sons ----------
function mySounds(deps: SoundsDeps) {
  const index = () => join(app.getPath('userData'), 'meus-sons.json');
  const dir = () => join(soundsDir(), 'Meus sons');
  /** Os guardados cujo arquivo ainda existe (apagado por fora, some da lista e fica fora da próxima gravação). */
  const read = (): MySound[] => {
    try {
      return parseMySounds(JSON.parse(readFileSync(index(), 'utf8'))).filter((s) => has(s.file));
    } catch {
      return [];
    }
  };
  const write = (list: MySound[]) => {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(`${index()}.part`, JSON.stringify(list, null, 2));
    renameSync(`${index()}.part`, index());
  };
  const change = (id: unknown, fn: (s: MySound, rest: MySound[]) => void): MySound[] | { error: string } => {
    const list = read();
    const s = typeof id === 'string' && MY_SOUND_ID.test(id) ? list.find((x) => x.id === id) : undefined;
    if (!s) return { error: 'Este som não está mais nos seus sons.' };
    try {
      fn(s, list.filter((x) => x !== s));
      write(list);
      return list;
    } catch (e) {
      return { error: `Não consegui gravar os seus sons: ${e instanceof Error ? e.message : e}.` };
    }
  };

  async function add(o: { path?: unknown; name?: unknown; credit?: unknown }): Promise<{ sound: MySound; already?: true } | { error: string }> {
    const path = typeof o?.path === 'string' && o.path ? resolve(o.path) : '';
    const ext = extname(path).slice(1).toLowerCase();
    if (!path || !has(path)) return { error: 'Não achei o arquivo do som.' };
    if (!AUDIO_EXTENSIONS.includes(ext)) return { error: `Meus sons guarda só arquivo de som (${AUDIO_EXTENSIONS.join(', ')}).` };
    const list = read();
    const same = list.find((s) => s.from === path || s.file === path);
    if (same) return { sound: same, already: true };
    const info = await deps.probe(path);
    if ('error' in info || !info.hasAudio || !(info.duration > 0)) return { error: 'Não consegui ler este som.' };
    const id = newMySoundId();
    const given = typeof o.name === 'string' ? o.name : '';
    const name = freeSoundName(given.trim() || soundNameFromFile(path), list.map((s) => s.name));
    const file = join(dir(), `${slugify(name) || 'som'}-${id.slice(4)}.${ext}`);
    try {
      mkdirSync(dir(), { recursive: true });
      copyFileSync(path, `${file}.part`);
      renameSync(`${file}.part`, file);
      const credit = typeof o.credit === 'string' ? o.credit.trim().slice(0, 400) : '';
      const sound: MySound = { id, name, file, from: path, kind: kindBySeconds(info.duration), secs: Math.round(info.duration * 100) / 100, ...(credit ? { credit } : {}), at: Date.now() };
      write([...list, sound]);
      return { sound };
    } catch (e) {
      rmSync(`${file}.part`, { force: true });
      return { error: `Não consegui guardar o som: ${e instanceof Error ? e.message : e}.` };
    }
  }

  ipcMain.handle('sounds:mine', () => read());
  ipcMain.handle('sounds:mineAdd', (_e, o: { path?: unknown; name?: unknown; credit?: unknown }) => add(o));
  ipcMain.handle('sounds:minePick', async (): Promise<string[]> => {
    const opts = { title: 'Guardar nos meus sons', properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[], filters: [{ name: 'Som ou música', extensions: AUDIO_EXTENSIONS }] };
    const w = deps.window();
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('sounds:mineRename', (_e, id: unknown, name: unknown) =>
    change(id, (s, rest) => {
      const n = typeof name === 'string' ? name.trim() : '';
      if (n) s.name = freeSoundName(n, rest.map((x) => x.name));
    }),
  );
  ipcMain.handle('sounds:mineKind', (_e, id: unknown, kind: unknown) => change(id, (s) => void (s.kind = (kind === 'music' ? 'music' : 'sound_effect') satisfies MySoundKind)));
  /** A cópia vai para a Lixeira. Os projetos que já usam o som continuam com ele até a Lixeira ser esvaziada: o aviso diz isso. */
  ipcMain.handle('sounds:mineRemove', async (_e, id: unknown): Promise<MySound[] | { error: string }> => {
    const list = read();
    const s = typeof id === 'string' ? list.find((x) => x.id === id) : undefined;
    if (!s) return list;
    try {
      if (has(s.file)) await shell.trashItem(s.file);
      const rest = list.filter((x) => x !== s);
      write(rest);
      return rest;
    } catch (e) {
      return { error: `Não consegui tirar o som: ${e instanceof Error ? e.message : e}.` };
    }
  });
}

export function registerSounds(deps: SoundsDeps): void {
  mySounds(deps);

  ipcMain.handle('sounds:ready', (_e, id: unknown) => readyFile(id));
  ipcMain.handle('sounds:search', (_e, o: { query?: unknown; kind?: unknown }) => {
    const query = typeof o?.query === 'string' ? o.query.trim().slice(0, 200) : '';
    if (!query) return { error: 'Diga o que procurar (ex.: "chuva" ou "guitarra calma").' };
    return search(query, o.kind === 'music' || o.kind === 'sound_effect' ? o.kind : undefined);
  });
  ipcMain.handle('sounds:download', (_e, id: unknown) => {
    const s = typeof id === 'string' ? recent.get(id) : undefined;
    if (!s) return { error: 'Som fora das últimas buscas. Busque de novo.' };
    // Ouvir e pôr na linha do tempo ao mesmo tempo: um download só.
    let p = going.get(s.id);
    if (!p) {
      p = download(s).finally(() => going.delete(s.id));
      going.set(s.id, p);
    }
    return p;
  });
}
