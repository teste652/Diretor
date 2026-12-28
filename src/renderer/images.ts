// As imagens (PNG, JPG, WebP) das camadas de imagem: cada arquivo é lido uma vez
// e fica decodificado na memória, para a prévia, a tela Motion 3D e a exportação.
import type { ImageClip, MediaItem, Project } from '../core/model';
import { reducedStill, type VideoFrame } from '../core/render';
import { alphaGridFromPixels, type ImageAlpha, imageAlphaChanged, OPAQUE_EXT, setImageAlphaSource } from '../core/coverage';
import { mediaUrl } from './video';
import { IMAGE_EXTENSIONS } from '../shared/mediaFiles';

/** `alpha`: a transparência medida (src/core/coverage.ts), feita na primeira vez que alguém pergunta. */
type Slot = { img: HTMLImageElement; ready: boolean; error: string | null; done: Promise<void>; alpha?: ImageAlpha };

/** Quanto se espera a imagem ficar decodificada de antemão (ver `warm`). */
const WARM_MS = 500;

/**
 * Deixa a imagem decodificada antes de aparecer, para o primeiro desenho dela não engasgar a prévia. É só isso: depois do
 * `onload` ela já pode ser desenhada (quem desenha num canvas decodifica na hora). Com a janela minimizada ou escondida o
 * Chromium não responde ao `decode()`, e quem esperava por ele (a exportação) ficava parado para sempre: escondida, não
 * se espera; à vista, só um instante.
 */
function warm(img: HTMLImageElement): Promise<void> {
  if (document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    const onHide = () => {
      if (document.hidden) done();
    };
    const done = () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHide);
      resolve();
    };
    const timer = setTimeout(done, WARM_MS);
    document.addEventListener('visibilitychange', onHide);
    img.decode().then(done, done);
  });
}

/** Lado da imagem reduzida em que a transparência é medida (16×16 pedaços de 8×8 pixels). */
const ALPHA_SIDE = 128;

/** Extensões de imagem que entram como camada (o Chromium decodifica todas). */
export { IMAGE_EXTENSIONS };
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
    if (!s) this.byPath.set(path, (s = this.open(mediaUrl(path))));
    return s;
  }

  private open(url: string): Slot {
    const img = new Image();
    // Sem isto o canvas da exportação ficaria "sujo" e não daria para ler os pixels.
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    const slot: Slot = { img, ready: false, error: null, done: Promise.resolve() };
    slot.done = new Promise<void>((resolve) => {
      img.onload = () => {
        void warm(img).then(() => {
          slot.ready = img.naturalWidth > 0;
          if (!slot.ready) slot.error = 'imagem vazia';
          // Agora dá para medir a transparência: os avisos de vídeo coberto e borda preta refazem a conta.
          if (slot.ready) imageAlphaChanged();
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
    img.src = url;
    return slot;
  }

  /**
   * O arquivo foi trocado no disco: lê o de agora e só então ele entra no lugar do antigo (até lá a prévia continua com
   * a imagem de antes). Se o novo não abre, a de antes fica.
   */
  async reload(path: string, rev: string): Promise<{ width: number; height: number } | { error: string }> {
    const s = this.open(mediaUrl(path, rev));
    await s.done;
    if (!s.ready) return { error: s.error ?? 'não abriu' };
    this.byPath.set(path, s);
    return { width: s.img.naturalWidth, height: s.img.naturalHeight };
  }

  /** A imagem do clipe, se já carregou (pede o arquivo na primeira vez). */
  frame(c: ImageClip, p: Project): VideoFrame | null {
    const m = p.media.find((x) => x.id === c.mediaId);
    if (!m) return null;
    const s = this.slot(m.path);
    return s.ready ? { image: s.img, width: s.img.naturalWidth, height: s.img.naturalHeight } : null;
  }

  /**
   * A transparência da imagem da mídia (para os avisos de vídeo coberto e borda preta). JPG e BMP são opacos sem abrir;
   * as outras pedem o arquivo e respondem undefined até ele carregar.
   */
  alphaOf(m: MediaItem): ImageAlpha {
    if (!m.still) return undefined;
    if (OPAQUE_EXT.test(m.path)) return 'opaque';
    const s = this.slot(m.path);
    if (!s.ready) return undefined;
    if (s.alpha === undefined) s.alpha = measureAlpha(s.img);
    return s.alpha;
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

  /** Carrega todas as imagens usadas no projeto (antes de exportar). Devolve as que não abriram. `onFile`: a que está sendo esperada. */
  async ready(p: Project, abort?: AbortSignal, onFile?: (path: string) => void): Promise<string[]> {
    const used = new Set(p.clips.filter((c) => c.kind === 'image').map((c) => (c as ImageClip).mediaId));
    const bad: string[] = [];
    for (const m of p.media) {
      if (abort?.aborted) break;
      if (!used.has(m.id)) continue;
      onFile?.(m.path);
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

/** Mede a transparência numa cópia reduzida da imagem; sem canvas (ou com a imagem bloqueada), não se sabe. */
function measureAlpha(img: HTMLImageElement): ImageAlpha {
  if (typeof OffscreenCanvas === 'undefined') return undefined;
  try {
    const cv = new OffscreenCanvas(ALPHA_SIDE, ALPHA_SIDE);
    const g = cv.getContext('2d', { willReadFrequently: true });
    if (!g) return undefined;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, ALPHA_SIDE, ALPHA_SIDE);
    return alphaGridFromPixels(g.getImageData(0, 0, ALPHA_SIDE, ALPHA_SIDE).data, ALPHA_SIDE, ALPHA_SIDE);
  } catch {
    return undefined;
  }
}

export const imagePool = new ImagePool();
// Os avisos de vídeo coberto e borda preta (linha do tempo, get_context, review_edit) usam a transparência das imagens carregadas.
setImageAlphaSource((m) => imagePool.alphaOf(m));

/** O gancho `getImage` do renderFrame (com o projeto que está sendo desenhado). */
export const imageGetter = (p: Project) => (c: ImageClip) => imagePool.frame(c, p);

/**
 * O `getImage` de quem desenha com `k` pixels por pixel do projeto (prévia tocando em 1/2 ou 1/4, trecho renderizado):
 * as imagens grandes viram uma cópia leve com o lado maior do tamanho do quadro desenhado (arredondado para cima). Uma
 * imagem quadrada num quadro em pé ou deitado ainda fica com quase o dobro dos pixels que aparecem, folga para a câmera
 * chegar perto. Em 1 (prévia parada, Cheia, exportação), as originais.
 */
export const previewImageGetter = (p: Project, k: number) => {
  if (!(k < 1)) return imageGetter(p);
  const maxSide = Math.max(p.settings.width, p.settings.height) * k;
  return (c: ImageClip) => {
    const f = imagePool.frame(c, p);
    // Imagem com volume: o contorno e a lateral saem da imagem; a cópia leve refaria o volume a cada tocar e pausar.
    return f && !c.solid ? reducedStill(f, maxSide) : f;
  };
};
