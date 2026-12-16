// Etiquetas na linha do tempo (a parte da tela): marcar (M ou o botão Etiqueta), a etiqueta escolhida, o menu dela e
// levar a etiqueta para o pedido no chat. O modelo e as operações estão em src/core/tags.ts e src/core/operations.ts.

import { useSyncExternalStore } from 'react';
import { MIN_TAG_LENGTH, type TagColor, type TimelineTag, projectDuration } from '../core/model';
import { mapPlayhead } from '../core/pieces';
import { tagLabel, tagSpan } from '../core/tags';
import { snapToFrame } from '../core/time';
import { marks, playback, playStretch, session, setCompare } from './store';
import { markedRange } from './timelineLogic';
import { run, showToast } from './ui';

/** Quanto dura a etiqueta posta na agulha, sem clipe escolhido nem pedaço marcado (s). */
const AT_PLAYHEAD = 2;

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

/**
 * Um tempo da tela no projeto gravado: com um rascunho da IA que corta aberto, a linha do tempo mostra os tempos do
 * rascunho, e a etiqueta é gravada no projeto.
 */
export function toProjectTime(t: number): number {
  return session.draftInfo.ripple ? mapPlayhead(session.view, session.project, t) : t;
}

/** Escolhe a etiqueta (solta os clipes escolhidos). */
export function selectTag(id: string | null): void {
  if (id && session.selection.clipIds.length) session.setSelection({ clipIds: [] });
  tagSelection.set(id);
}

/** Grava uma etiqueta de tempo nova (tempos da tela) e a escolhe. */
export function addTimeTag(start: number, end: number): boolean {
  const a = Math.max(0, toProjectTime(Math.min(start, end)));
  const b = Math.max(a + MIN_TAG_LENGTH, toProjectTime(Math.max(start, end)));
  return addTag({ start: a, end: b });
}

function addTag(spec: { start?: number; end?: number; clipIds?: string[] }): boolean {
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
 * M e o botão Etiqueta: marca o pedaço marcado na régua (I e O, ou Shift+arrastar), senão os clipes escolhidos,
 * senão 2 s a partir da agulha (as pontas se arrastam depois, na faixa Etiquetas).
 */
export function markWithTag(from: 'any' | 'clip' = 'any'): void {
  setCompare(false);
  const view = session.view;
  // Pelo botão direito num clipe, a etiqueta vai no clipe (mesmo com um pedaço marcado na régua).
  const range = from === 'clip' ? null : markedRange(marks.get());
  if (range) {
    if (addTimeTag(range[0], range[1])) marks.set({ in: null, out: null });
    return;
  }
  const ids = session.selection.clipIds.filter((id) => view.clips.some((c) => c.id === id));
  if (ids.length) {
    if (ids.some((id) => !session.project.clips.some((c) => c.id === id)))
      return showToast('Este clipe ainda é rascunho da IA: aceite o rascunho antes de pôr etiqueta nele.');
    const same = view.tags?.find((t) => t.clipIds && t.clipIds.length === ids.length && ids.every((id) => t.clipIds!.includes(id)));
    if (same) {
      selectTag(same.id);
      return showToast(`Já está marcado com a ${tagLabel(same).toLowerCase()}.`);
    }
    addTag({ clipIds: ids });
    return;
  }
  const fps = view.settings.fps;
  const total = projectDuration(view);
  const a = snapToFrame(playback.get().time, fps);
  const b = total > a + 0.5 ? Math.min(total, a + AT_PLAYHEAD) : a + AT_PLAYHEAD;
  addTimeTag(a, b);
}

/** Muda o nome, a cor ou o pedaço (tempos da tela) de uma etiqueta. */
export function updateTag(id: string, set: { name?: string; color?: TagColor; start?: number; end?: number }): boolean {
  const out = { ...set };
  if (out.start !== undefined) out.start = Math.max(0, toProjectTime(out.start));
  if (out.end !== undefined) out.end = Math.max(0, toProjectTime(out.end));
  const label = set.start !== undefined || set.end !== undefined ? 'Mudar o pedaço da etiqueta' : set.color !== undefined ? 'Cor da etiqueta' : 'Nome da etiqueta';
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

/** Leva a agulha ao começo da etiqueta. */
export function seekToTag(t: TimelineTag): void {
  const span = tagSpan(session.view, t);
  if (span) playback.seek(span[0]);
}

/** Toca só o pedaço da etiqueta. */
export function playTag(t: TimelineTag): void {
  const span = tagSpan(session.view, t);
  if (span) playStretch(span[0], span[1]);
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
