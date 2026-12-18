// Etiquetas (a parte da tela): marcar o quadro da agulha (M ou o botão Etiqueta), a etiqueta escolhida, o menu dela
// e levar a etiqueta para o pedido no chat. O modelo e as operações estão em src/core/tags.ts e src/core/operations.ts.

import { useSyncExternalStore } from 'react';
import { type TagColor, type TimelineTag } from '../core/model';
import { tagLabel, tagTime } from '../core/tags';
import { snapToFrame } from '../core/time';
import { playback, session, setCompare } from './store';
import { run, showToast } from './ui';

function makeStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (next === value) return;
      value = next;
      for (const fn of listeners) fn();
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** A etiqueta escolhida (um clique nela): fica destacada na linha do tempo e o Delete tira. */
export const tagSelection = makeStore<string | null>(null);
export const useTagSelection = (): string | null => useSyncExternalStore(tagSelection.subscribe, tagSelection.get);

/** O menu de uma etiqueta (nome, cor, levar para o pedido, tocar, tirar), aberto no ponto do clique. */
export const tagMenu = makeStore<{ tagId: string; x: number; y: number } | null>(null);
export const useTagMenu = () => useSyncExternalStore(tagMenu.subscribe, tagMenu.get);

// Escolher um clipe, ou abrir outro projeto, solta a etiqueta escolhida (e a que sumiu do projeto também sai).
let seenLoads = session.loads;
session.subscribe(() => {
  const loaded = session.loads !== seenLoads;
  seenLoads = session.loads;
  const id = tagSelection.get();
  if (id && (loaded || session.selection.clipIds.length || !findTag(id))) tagSelection.set(null);
  const menu = tagMenu.get();
  if (menu && (loaded || !findTag(menu.tagId))) tagMenu.set(null);
});

export const findTag = (id: string): TimelineTag | undefined => session.view.tags?.find((t) => t.id === id);

/** Escolhe a etiqueta (solta os clipes escolhidos). */
export function selectTag(id: string | null): void {
  if (id && session.selection.clipIds.length) session.setSelection({ clipIds: [] });
  tagSelection.set(id);
}

function addTag(spec: { at: number; clipId?: string }): boolean {
  const before = new Set((session.project.tags ?? []).map((t) => t.id));
  if (!run([{ op: 'addTag', tag: spec }], 'Marcar com etiqueta')) return false;
  const made = session.project.tags?.find((t) => !before.has(t.id));
  if (made) {
    selectTag(made.id);
    showToast(`${tagLabel(made)} marcada. No pedido, é só dizer “na etiqueta ${made.n}”.`);
  }
  return true;
}

/**
 * M e o botão Etiqueta: uma setinha no quadro da agulha. Com um clipe escolhido que passa pela agulha, ela fica presa
 * nele (anda junto com ele); senão, na régua (a linha do tempo inteira). Pelo botão direito num clipe (`on`), fica
 * nesse clipe, no ponto do clique.
 */
export function markWithTag(on?: { clipId: string; time: number }): void {
  setCompare(false);
  const view = session.view;
  const fps = view.settings.fps;
  const half = 0.5 / fps;
  const time = snapToFrame(on?.time ?? playback.get().time, fps);
  const inClip = (id: string) => view.clips.find((c) => c.id === id && time >= c.start - half && time <= c.start + c.duration + half);
  const clip = on ? view.clips.find((c) => c.id === on.clipId) : session.selection.clipIds.map(inClip).find((c) => !!c);
  if (clip && !session.project.clips.some((c) => c.id === clip.id))
    return showToast('Este clipe ainda é rascunho da IA: aceite o rascunho antes de pôr etiqueta nele.');
  // No mesmo quadro (e no mesmo lugar: régua ou o mesmo clipe), não põe outra: escolhe a que já está.
  const same = view.tags?.find((t) => t.clipId === clip?.id && Math.abs((tagTime(view, t) ?? -1) - time) < half);
  if (same) {
    selectTag(same.id);
    return showToast(`A ${tagLabel(same).toLowerCase()} já está neste quadro.`);
  }
  // Com um rascunho aberto, a etiqueta é gravada no projeto no quadro que vai parar aqui na tela.
  const at = clip ? session.clipTagAt(clip.id, Math.min(clip.duration, Math.max(0, time - clip.start))) : null;
  if (clip && at === null) return showToast('Este pedaço do clipe ainda é rascunho da IA: aceite o rascunho antes de pôr etiqueta nele.');
  addTag(clip ? { at: at!, clipId: clip.id } : { at: Math.max(0, session.toProjectTime(time)) });
}

/** Muda o nome, a cor ou o quadro de uma etiqueta (`at` da régua em tempo da tela; o de clipe, dentro do clipe). */
export function updateTag(id: string, set: { name?: string; color?: TagColor; at?: number }): boolean {
  const out = { ...set };
  const tag = findTag(id);
  if (out.at !== undefined && tag) {
    const at = tag.clipId ? session.clipTagAt(tag.clipId, out.at) : Math.max(0, session.toProjectTime(out.at));
    if (at === null) {
      showToast('Este pedaço do clipe ainda é rascunho da IA: aceite o rascunho antes de levar a etiqueta para lá.');
      return false;
    }
    out.at = at;
  }
  const label = set.at !== undefined ? 'Mover a etiqueta' : set.color !== undefined ? 'Cor da etiqueta' : 'Nome da etiqueta';
  return run([{ op: 'updateTag', tagId: id, set: out }], label);
}

export function removeTag(id: string): boolean {
  if (!run([{ op: 'removeTag', tagId: id }], 'Tirar etiqueta')) return false;
  if (tagSelection.get() === id) tagSelection.set(null);
  if (tagMenu.get()?.tagId === id) tagMenu.set(null);
  return true;
}

/** Delete com uma etiqueta escolhida: tira a etiqueta (não o clipe). Devolve se havia uma. */
export function deleteSelectedTag(): boolean {
  const id = tagSelection.get();
  if (!id || !findTag(id)) return false;
  removeTag(id);
  return true;
}

/** Leva a agulha ao quadro da etiqueta. */
export function seekToTag(t: TimelineTag): void {
  const at = tagTime(session.view, t);
  if (at !== null) playback.seek(at);
}

/**
 * Escreve "na etiqueta 2" na caixa do chat, para a pessoa completar o pedido. O chat ouve o evento (e marca
 * `handled`); fechado, só avisa.
 */
export function tagToChat(t: TimelineTag): void {
  const detail = { text: `na etiqueta ${t.n}${t.name ? ` (${t.name})` : ''} `, handled: false };
  window.dispatchEvent(new CustomEvent('diretor:chat-insert', { detail }));
  if (!detail.handled) showToast('Abra o chat para escrever o pedido.');
}
