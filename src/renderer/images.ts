// As imagens (PNG, JPG, WebP) das camadas de imagem: cada arquivo é lido uma vez
// e fica decodificado na memória, para a prévia, a tela Motion 3D e a exportação.
import type { ImageClip, MediaItem, Project } from '../core/model';
import type { VideoFrame } from '../core/render';
import { mediaUrl } from './video';

type Slot = { img: HTMLImageElement; ready: boolean; error: string | null; done: Promise<void> };

/** Extensões de imagem que entram como camada (o Chromium decodifica todas). */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];
export const isImagePath = (path: string) => IMAGE_EXTENSIONS.includes(path.split('.').pop()?.toLowerCase() ?? '');

class ImagePool {
  private byPath = new Map<string, Slot>();
  private listeners = new Set<() => void>();

  /** Avisa quando uma imagem termina de carregar (a prévia redesenha). */
  onLoad(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private slot(path: string): Slot {
    let s = this.byPath.get(path);
    if (s) return s;
    const img = new Image();
    // Sem isto o canvas da exportação ficaria "sujo" e não daria para ler os pixels.
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    const slot: Slot = { img, ready: false, error: null, done: Promise.resolve() };
    slot.done = new Promise<void>((resolve) => {
      img.onload = () => {
        img
          .decode()
          .catch(() => undefined)
          .finally(() => {
            slot.ready = img.naturalWidth > 0;
            if (!slot.ready) slot.error = 'imagem vazia';
            resolve();
            for (const fn of this.listeners) fn();
          });
      };
      img.onerror = () => {
        slot.error = 'formato não suportado ou arquivo não encontrado';
        resolve();
        for (const fn of this.listeners) fn();
      };
    });
    img.src = mediaUrl(path);
    this.byPath.set(path, slot);
    return slot;
  }

  /** A imagem do clipe, se já carregou (pede o arquivo na primeira vez). */
  frame(c: ImageClip, p: Project): VideoFrame | null {
    const m = p.media.find((x) => x.id === c.mediaId);
    if (!m) return null;
    const s = this.slot(m.path);
    return s.ready ? { image: s.img, width: s.img.naturalWidth, height: s.img.naturalHeight } : null;
  }

  /** Espera a imagem da mídia carregar (pede o arquivo na primeira vez). null: pronta; senão, o motivo da falha. */
  async whenReady(m: MediaItem): Promise<string | null> {
    const s = this.slot(m.path);
    await s.done;
    return s.ready ? null : (s.error ?? 'não abriu');
  }

  /** Lê um arquivo e devolve o tamanho (para importar). */
  async probe(path: string): Promise<{ width: number; height: number } | { error: string }> {
    const s = this.slot(path);
    await s.done;
    if (!s.ready) {
      this.byPath.delete(path);
      return { error: s.error ?? 'não abriu' };
    }
    return { width: s.img.naturalWidth, height: s.img.naturalHeight };
  }

  /** Carrega todas as imagens usadas no projeto (antes de exportar). Devolve as que não abriram. */
  async ready(p: Project, abort?: AbortSignal): Promise<string[]> {
    const used = new Set(p.clips.filter((c) => c.kind === 'image').map((c) => (c as ImageClip).mediaId));
    const bad: string[] = [];
    for (const m of p.media) {
      if (abort?.aborted) break;
      if (!used.has(m.id)) continue;
      const s = this.slot(m.path);
      await s.done;
      if (!s.ready) bad.push(`${m.name} (${s.error ?? 'não abriu'}): ${m.path}`);
    }
    return bad;
  }

  /** Esquece um arquivo (para tentar de novo depois de um erro). */
  forget(m: MediaItem): void {
    this.byPath.delete(m.path);
  }
}

export const imagePool = new ImagePool();

/** O gancho `getImage` do renderFrame (com o projeto que está sendo desenhado). */
export const imageGetter = (p: Project) => (c: ImageClip) => imagePool.frame(c, p);
