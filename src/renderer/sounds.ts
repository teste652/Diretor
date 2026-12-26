// Sons prontos e sons da internet na tela: ouvir antes, pôr na agulha e os créditos que a licença pede.
import { useSyncExternalStore } from 'react';
import { type ReadySound, readySound } from '../core/audio/sounds';
import { type AudioClip, findClip, type MediaItem, newId, type Project } from '../core/model';
import type { Op } from '../core/operations';
import type { SoundResult } from '../core/stockSounds';
import { round } from '../core/time';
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

type File = { path: string; name: string; credit?: string };
const fileOf = async (id: string): Promise<File | null> => {
  const api = window.diretor;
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
  const media: MediaItem = { id: newId('med'), path: f.path, name: info.name, duration: info.duration, width: 0, height: 0, hasAudio: true, ...(f.credit ? { credit: f.credit } : {}) };
  return { media, ops: [{ op: 'addMedia', media }] };
}

/** Onde o som começa para o momento forte dele cair em `t`: perto do 0, ele entra já andado. */
export function soundStart(t: number, hit = 0): { start: number; in?: number } {
  return t >= hit ? { start: round(t - hit) } : { start: 0, in: round(hit - t) };
}

/** Traz o som para a Mídia (sem linha do tempo). Usado pela IA. */
export async function importSound(id: string): Promise<{ mediaId: string; name: string; duration: number; credit?: string } | { error: string }> {
  const api = window.diretor;
  const f = readySound(id) ? await api?.soundReady(id) : await api?.soundDownload(id);
  if (!f) return { error: 'Esta versão do Diretor não traz sons.' };
  if ('error' in f) return f;
  const m = await mediaFor(f);
  if (!m) return { error: 'Não consegui ler o som.' };
  if (m.ops.length && !run(m.ops, `Importar ${m.media.name}`)) return { error: 'O projeto não aceitou o som.' };
  return { mediaId: m.media.id, name: m.media.name, duration: m.media.duration, ...(m.media.credit ? { credit: m.media.credit } : {}) };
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
