// Sons prontos e sons da internet na tela: ouvir antes, pôr na agulha e os créditos que a licença pede.
import { useSyncExternalStore } from 'react';
import { type ReadySound, readySound } from '../core/audio/sounds';
import { type MySound, type MySoundKind, mySoundIdOf, mySoundRef } from '../core/mySounds';
import { type AudioClip, findClip, type MediaItem, newId, type Project } from '../core/model';
import type { Op } from '../core/operations';
import type { SoundResult } from '../core/stockSounds';
import { round } from '../core/time';
import { fetchLink } from './downloads';
import { revealClip } from './reveal';
import { mediaUrl } from './video';
import { playback, session } from './store';
import { run, showToast } from './ui';

// ---------- ouvir ----------

type Listening = { id: string; state: 'loading' | 'playing' } | null;
let now: Listening = null;
let audio: HTMLAudioElement | null = null;
const listeners = new Set<() => void>();
const set = (v: Listening) => {
  now = v;
  for (const fn of listeners) fn();
};
export const useListening = (): Listening =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => now,
  );

export function stopListening(): void {
  audio?.pause();
  audio = null;
  if (now) set(null);
}

/** `title`: o nome que o som leva na Mídia (sem ele, o nome do arquivo). */
type File = { path: string; name: string; credit?: string; title?: string };
const fileOfMine = (s: MySound): File => ({ path: s.file, name: s.name, title: s.name, ...(s.credit ? { credit: s.credit } : {}) });
const fileOf = async (id: string): Promise<File | null> => {
  const api = window.diretor;
  const own = mySoundIdOf(id);
  if (own) {
    const s = (await loadMySounds()).find((x) => x.id === own);
    if (!s) showToast('Este som não está mais nos seus sons.', true);
    return s ? fileOfMine(s) : null;
  }
  const r = readySound(id) ? await api?.soundReady(id) : await api?.soundDownload(id);
  if (!r) return null;
  if ('error' in r) {
    showToast(r.error, true);
    return null;
  }
  return r;
};

/** Toca o som (de novo no mesmo: para). Um da internet é baixado antes. */
export async function listen(id: string): Promise<void> {
  if (now?.id === id) return stopListening();
  stopListening();
  if (playback.get().playing) playback.set({ playing: false });
  set({ id, state: 'loading' });
  const f = await fileOf(id);
  if (now?.id !== id) return;
  if (!f) return set(null);
  const el = new Audio(mediaUrl(f.path));
  audio = el;
  const end = () => {
    if (audio === el) stopListening();
  };
  el.onended = end;
  el.onerror = end;
  try {
    await el.play();
    if (audio === el) set({ id, state: 'playing' });
  } catch {
    end();
  }
}

// ---------- pôr no projeto ----------

/** O arquivo na Mídia: o que já está lá ou um novo (com o crédito). null: não deu para ler. */
async function mediaFor(f: File): Promise<{ media: MediaItem; ops: Op[] } | null> {
  const old = session.project.media.find((m) => m.path === f.path);
  if (old) return { media: old, ops: [] };
  const info = await window.diretor?.probeMedia(f.path);
  if (!info || 'error' in info || !info.hasAudio) {
    showToast(info && 'error' in info ? String(info.error) : 'Não consegui ler este som.', true);
    return null;
  }
  const media: MediaItem = { id: newId('med'), path: f.path, name: f.title ?? info.name, duration: info.duration, width: 0, height: 0, hasAudio: true, ...(f.credit ? { credit: f.credit } : {}) };
  return { media, ops: [{ op: 'addMedia', media }] };
}

/** Onde o som começa para o momento forte dele cair em `t`: perto do 0, ele entra já andado. */
export function soundStart(t: number, hit = 0): { start: number; in?: number } {
  return t >= hit ? { start: round(t - hit) } : { start: 0, in: round(hit - t) };
}

type Imported = { mediaId: string; name: string; duration: number; credit?: string } | { error: string };
/** O som para a Mídia (sem linha do tempo). */
async function toMedia(f: File): Promise<Imported> {
  const m = await mediaFor(f);
  if (!m) return { error: 'Não consegui ler o som.' };
  if (m.ops.length && !run(m.ops, `Importar ${m.media.name}`)) return { error: 'O projeto não aceitou o som.' };
  return { mediaId: m.media.id, name: m.media.name, duration: m.media.duration, ...(m.media.credit ? { credit: m.media.credit } : {}) };
}

/** Só o som de um link que a pessoa mandou. Usado pela IA. */
export async function importSoundLink(link: string, quit: () => void): Promise<Imported> {
  const f = await fetchLink(link, () => undefined, quit, 'audio');
  return 'error' in f ? f : toMedia({ path: f.path, name: f.title, title: f.title });
}

/** Um arquivo de som do computador para a Mídia. */
export const importSoundFile = (path: string, name: string): Promise<Imported> => toMedia({ path, name, title: name });

/** Traz um som guardado, um pronto ou um da busca para a Mídia (sem linha do tempo). Usado pela IA. */
export async function importSound(id: string): Promise<Imported> {
  const api = window.diretor;
  const own = mySoundIdOf(id);
  const mine = own ? (await loadMySounds()).find((x) => x.id === own) : undefined;
  if (own && !mine) return { error: 'Este som não está nos sons guardados do usuário (Meus sons). Veja a lista com search_sounds e "mine": true.' };
  const f: File | { error: string } | undefined = mine ? fileOfMine(mine) : readySound(id) ? await api?.soundReady(id) : await api?.soundDownload(id);
  if (!f) return { error: 'Esta versão do Diretor não traz sons.' };
  return 'error' in f ? f : toMedia(f);
}

const show = (id: string) => {
  session.setSelection({ clipIds: [id] });
  revealClip(id);
};

/** Põe o som na agulha: música na faixa Música, som pronto e efeito na Sons, em 0 dB (num som pronto, o momento forte dele cai na agulha), e escolhe ele. */
export async function addSound(s: ReadySound | SoundResult): Promise<boolean> {
  const t = playback.get().time;
  const f = await fileOf(s.id);
  const m = f && (await mediaFor(f));
  if (!m) return false;
  stopListening();
  const id = newId('mus');
  const name = 'label' in s ? s.label : s.title;
  const music = !('label' in s) && s.kind === 'music';
  const ok = run([...m.ops, { op: 'addClip', clip: { kind: 'audio', ...(music ? {} : { track: 'sounds' as const }), id, mediaId: m.media.id, name, ...soundStart(t, 'hit' in s ? s.hit : 0) } }], `Som: ${name}`);
  if (ok) show(id);
  return ok;
}

/** Só o som de um vídeo da Mídia, na faixa Música, a partir da agulha. */
export function addSoundOf(m: MediaItem): void {
  const id = newId('mus');
  if (run([{ op: 'addClip', clip: { kind: 'audio', id, mediaId: m.id, name: `Som de ${m.name}`, start: round(playback.get().time) } }], `Só o som de ${m.name}`)) show(id);
}

// ---------- meus sons ----------

let mine: MySound[] = [];
let mineLoaded = false;
const mineListeners = new Set<() => void>();
const setMine = (list: MySound[]) => {
  mine = list;
  mineLoaded = true;
  for (const fn of mineListeners) fn();
};
export const useMySounds = (): MySound[] =>
  useSyncExternalStore(
    (fn) => {
      mineListeners.add(fn);
      return () => mineListeners.delete(fn);
    },
    () => mine,
  );
export async function refreshMySounds(): Promise<MySound[]> {
  setMine((await window.diretor?.soundsMine?.().catch(() => [])) ?? []);
  return mine;
}
/** A lista dos guardados (lida do disco na primeira vez). */
export const loadMySounds = async (): Promise<MySound[]> => (mineLoaded ? mine : refreshMySounds());

/** Guarda um arquivo de som nos Meus sons (uma cópia dele, para todos os projetos). `quiet`: sem o aviso na tela. */
export async function saveMySound(o: { path: string; name?: string; credit?: string }, quiet = false): Promise<{ sound: MySound; already?: true } | { error: string }> {
  const r = (await window.diretor?.soundsMineAdd?.(o)) ?? { error: 'Esta versão do Diretor não guarda sons.' };
  if ('error' in r) {
    if (!quiet) showToast(r.error, true);
    return r;
  }
  await refreshMySounds();
  if (!quiet) showToast(r.already ? `Já está nos seus sons, como “${r.sound.name}”.` : `Guardado em Meus sons, como “${r.sound.name}”.`);
  return r;
}

/** Guarda um som pronto ou um da internet (baixa antes). */
export async function saveSoundById(id: string, name: string): Promise<void> {
  const f = await fileOf(id);
  if (f) await saveMySound({ path: f.path, name, ...(f.credit ? { credit: f.credit } : {}) });
}

/** Escolher arquivos do computador para guardar. */
export async function pickMySounds(): Promise<void> {
  const paths = (await window.diretor?.soundsMinePick?.()) ?? [];
  for (const path of paths) await saveMySound({ path }, paths.length > 1);
  if (paths.length > 1) showToast(`${paths.length} arquivos guardados em Meus sons.`);
}

const changed = (r: MySound[] | { error: string } | undefined): boolean => {
  if (!r || 'error' in r) {
    showToast(r?.error ?? 'Esta versão do Diretor não guarda sons.', true);
    return false;
  }
  setMine(r);
  return true;
};
export const renameMySound = async (id: string, name: string): Promise<boolean> => changed(await window.diretor?.soundsMineRename?.(id, name));
export const setMySoundKind = async (id: string, kind: MySoundKind): Promise<boolean> => changed(await window.diretor?.soundsMineKind?.(id, kind));
export async function removeMySound(s: MySound): Promise<boolean> {
  if (now?.id === mySoundRef(s.id)) stopListening();
  return changed(await window.diretor?.soundsMineRemove?.(s.id));
}

/** Põe um som guardado na agulha: música na faixa Música, efeito na Sons. */
export async function addMySound(s: MySound): Promise<boolean> {
  const m = await mediaFor(fileOfMine(s));
  if (!m) return false;
  stopListening();
  const id = newId('mus');
  const ok = run([...m.ops, { op: 'addClip', clip: { kind: 'audio', ...(s.kind === 'music' ? {} : { track: 'sounds' as const }), id, mediaId: m.media.id, name: s.name, start: round(playback.get().time) } }], `Som: ${s.name}`);
  if (ok) show(id);
  return ok;
}

// ---------- créditos ----------

/** Os créditos dos arquivos que estão na linha do tempo, um por linha, sem repetir. */
export function creditsOf(p: Project): string[] {
  const used = new Set(p.clips.flatMap((c) => ('mediaId' in c ? [c.mediaId] : [])));
  return [...new Set(p.media.flatMap((m) => (m.credit && used.has(m.id) ? [m.credit] : [])))];
}

export async function copyCredits(): Promise<void> {
  await navigator.clipboard.writeText(creditsOf(session.project).join('\n'));
  showToast('Créditos copiados. Cole na descrição do vídeo.');
}

// ---------- batidas ----------

/** Acha as batidas do arquivo e marca (um passo de desfazer). Devolve as batidas ou por que não deu. */
export async function markBeats(m: MediaItem): Promise<{ bpm: number; times: number[] } | { error: string }> {
  const r = await window.diretor?.findBeats(m.path);
  if (r === undefined) return { error: 'Esta versão do Diretor não acha batidas.' };
  if (r && 'error' in r) return r;
  if (!r?.times.length) return { error: 'Não achei uma batida clara neste som.' };
  return run([{ op: 'setBeats', mediaId: m.id, beats: r.times, ...(r.force?.length === r.times.length ? { force: r.force } : {}) }], 'Achar batidas') ? r : { error: 'O projeto não aceitou as batidas.' };
}

export async function findBeatsOf(clipId: string): Promise<void> {
  const c = findClip(session.project, clipId) as AudioClip | undefined;
  const m = session.project.media.find((x) => x.id === c?.mediaId);
  const r = m && (await markBeats(m));
  if (r && 'error' in r) showToast(r.error, true);
}

/** Acha onde começa cada palavra, pelo som, e marca (um passo de desfazer). */
export async function markWords(m: MediaItem): Promise<number[] | { error: string }> {
  const r = await window.diretor?.findWords(m.path);
  if (r === undefined) return { error: 'Esta versão do Diretor não acha o começo das palavras.' };
  if ('error' in r) return r;
  if (!r.length) return { error: 'Não achei nenhuma palavra começando neste som.' };
  return run([{ op: 'setWordStarts', mediaId: m.id, words: r }], 'Achar o começo das palavras') ? r : { error: 'O projeto não aceitou as marcas.' };
}

export async function findWordsOf(clipId: string): Promise<void> {
  const c = findClip(session.project, clipId) as AudioClip | undefined;
  const m = session.project.media.find((x) => x.id === c?.mediaId);
  const r = m && (await markWords(m));
  if (r && 'error' in r) showToast(r.error, true);
}
