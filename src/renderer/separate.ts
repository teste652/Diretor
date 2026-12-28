// Separar do fundo, na interface: pede o recorte ao processo principal, guarda os arquivos e põe as camadas no projeto. A
// janela (SeparateDialog.tsx), o Claude (separate_photo) e a foto trocada passam por aqui.

import { newId, type ImageClip, type MediaItem } from '../core/model';
import type { Op } from '../core/operations';
import { cutSource, type SeparateLayers, separatedStore } from '../core/separate';
import type { SeparateSpec } from '../core/separateSpec';
import type { SeparateEvent, SeparateFiles, SeparateReply } from '../main/separate';
import { session } from './store';
import { run, showToast } from './ui';

export interface SeparateOptions {
  layers?: SeparateLayers;
  text?: string;
  depth?: number;
}

/** Roda uma vez. `onEvent`: a descarga da IA (só na primeira vez) e o começo da conta. */
export async function askSeparate(path: string, spec: SeparateSpec, onEvent?: (e: SeparateEvent) => void): Promise<SeparateReply> {
  const d = window.diretor;
  if (!d) return { error: 'O Separar do fundo só funciona no aplicativo.' };
  const off = onEvent ? d.onSeparate(onEvent) : null;
  try {
    return await d.separateRun(path, spec);
  } finally {
    off?.();
  }
}

/** Guarda os dois arquivos na pasta do Diretor e deixa o recorte pronto para a operação separateImage. */
export async function keepSeparated(media: MediaItem, spec: SeparateSpec, files: SeparateFiles): Promise<{ cutId: string } | { error: string }> {
  const kept = await window.diretor!.separateKeep({ object: files.object, back: files.back }, media.name.replace(/\.[a-z0-9]{2,5}$/i, ''));
  if ('error' in kept) return kept;
  const id = newId('cut');
  separatedStore.set(id, { id, mediaId: media.id, src: media.path, spec, found: files.found, width: files.width, height: files.height, ...kept });
  return { cutId: id };
}

export async function placeSeparated(clip: ImageClip, media: MediaItem, spec: SeparateSpec, files: SeparateFiles, o: SeparateOptions = {}): Promise<boolean> {
  const loads = session.loads;
  const r = await keepSeparated(media, spec, files);
  if (session.loads !== loads) return false;
  if ('error' in r) {
    showToast(r.error, true);
    return false;
  }
  return run([{ op: 'separateImage', clipId: clip.id, cutId: r.cutId, ...o }], 'Separar do fundo');
}

/** A foto de um recorte foi trocada por outro arquivo: refaz o recorte com os mesmos ajustes. */
export async function redoCuts(mediaIds: readonly string[]): Promise<void> {
  const loads = session.loads;
  for (const id of mediaIds) {
    const p = session.project;
    const src = p.media.find((m) => m.id === id);
    const cuts = new Map(p.media.flatMap((m) => (src && m.cut?.from === id && m.cut.src !== src.path ? [[m.cut.id, m]] : [])));
    for (const m of cuts.values()) {
      const clip = p.clips.find((c): c is ImageClip => c.kind === 'image' && !!p.media.find((x) => x.id === c.mediaId && x.cut?.id === m.cut!.id));
      if (!clip || cutSource(p, clip)?.id !== id) continue;
      showToast('A foto mudou: refazendo o recorte dela.');
      const files = await askSeparate(src!.path, m.cut!.spec);
      if (session.loads !== loads || 'cancelled' in files) return;
      if ('error' in files) showToast(files.error, true);
      else await placeSeparated(clip, src!, m.cut!.spec, files);
    }
  }
}

/** As mídias que estas operações trocaram de arquivo. */
export const relinked = (ops: readonly Op[]): string[] => ops.flatMap((o) => (o.op === 'relinkMedia' && !o.cut ? [o.mediaId] : []));
