// Apagar do vídeo na interface: pede ao processo principal o pedaço refeito de cada área e põe cada um por cima do quadro
// dele. O pedaço vale por quadro do arquivo: a prévia, a exportação e as conferências usam o mesmo.
import { forgetOnCanvasLoss } from '../core/lostCanvases';
import { useSyncExternalStore } from 'react';
import { type EraseHead, type EraseItem, flashItem, sameSpot, unpackErase } from '../core/erase';
import { fileKey } from '../core/fileRev';
import { gridFrame } from '../core/frameGrid';
import { newId, type Project, type VideoClip } from '../core/model';
import type { PrepPoint } from '../core/prepWatch';
import { setEraseSource, sourceTime, type VideoFrame } from '../core/render';
import { sourceEnd } from '../core/speed';
import { session } from './store';

export type EraseState = { phase: 'working'; progress: number } | { phase: 'failed'; error: string } | { phase: 'ready'; clean: number };

type Entry =
  | { phase: 'waiting' }
  | { phase: 'working'; id: string; progress: number }
  | { phase: 'failed'; error: string }
  | { phase: 'ready'; head: EraseHead; frames: Uint8Array[]; used: number };

/** Pedaços abertos na memória (compactados) e quadros já virados imagem. */
const OPEN = 60;
const IMAGES = 40;

const entries = new Map<string, Entry>();
const images = new Map<string, OffscreenCanvas>();
const decoding = new Map<string, Promise<void>>();
/** A imagem do quadro já limpo, uma por clipe (a mesma memória a cada quadro). */
const composed = new Map<string, OffscreenCanvas>();
// A placa reiniciou: as imagens abertas ficaram vazias; os pedaços compactados continuam na memória e abrem de novo.
forgetOnCanvasLoss(() => {
  images.clear();
  composed.clear();
});
let stamp = 0;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

// O andamento de um pedaço sendo refeito muda só o painel. A IMAGEM só muda quando fica pronto algo que um desenho
// pediu e não tinha: é disso que a prévia quer saber (antes, cada aviso refazia o quadro parado inteiro).
let imageVersion = 0;
const imageListeners = new Set<() => void>();
/** O que um desenho pediu e ainda não estava pronto: o pedaço (`chave`) ou um quadro dele (`chave|n`). */
const missed = new Set<string>();
const miss = (key: string): void => {
  if (missed.size >= 512) missed.clear();
  missed.add(key);
};
function arrived(key: string): void {
  if (!missed.delete(key)) return;
  imageVersion++;
  for (const fn of imageListeners) fn();
}

/** O arquivo entra com a marca do conteúdo (fileRev.ts): trocado no disco, o pedaço é refeito. */
const keyOf = (path: string, e: EraseItem) => `${fileKey(path)}|${JSON.stringify([e.from, e.to, e.soft ?? null, e.area])}`;
const pathOf = (p: Project, c: VideoClip) => p.media.find((m) => m.id === c.mediaId && !m.still)?.path;

/** As áreas ligadas que aparecem no pedaço do vídeo que o clipe usa. */
const itemsOf = (c: VideoClip): EraseItem[] => (c.freeze ? (c.erase ?? []).filter((e) => !e.off && e.from <= c.in + 1e-6 && e.to > c.in) : (c.erase ?? []).filter((e) => !e.off && e.from < sourceEnd(c) && e.to > c.in));

function needed(p: Project): { path: string; item: EraseItem; key: string }[] {
  const out = new Map<string, { path: string; item: EraseItem; key: string }>();
  for (const c of p.clips) {
    if (c.kind !== 'video' || !c.erase?.length) continue;
    const path = pathOf(p, c);
    if (path) for (const item of itemsOf(c)) out.set(keyOf(path, item), { path, item, key: keyOf(path, item) });
  }
  return [...out.values()];
}

let listening = false;
function listen(): void {
  if (listening || !window.diretor?.onEraseProgress) return;
  listening = true;
  window.diretor.onEraseProgress(({ id, done }) => {
    for (const e of entries.values())
      if (e.phase === 'working' && e.id === id) {
        e.progress = done;
        emit();
      }
  });
}

let count = 0;
let busy = 0;
/** O pedaço sendo feito agora. */
let making: { id: string; path: string } | null = null;
let turn: Promise<unknown> = Promise.resolve();

/** Faz (ou abre) um pedaço. */
async function make(path: string, item: EraseItem, key: string): Promise<void> {
  const id = `apagar-${++count}`;
  entries.set(key, { phase: 'working', id, progress: 0 });
  making = { id, path };
  busy++;
  emit();
  try {
    const r = await window.diretor!.eraseMake(id, path, item);
    if ('cancelled' in r) entries.delete(key);
    else if ('error' in r) entries.set(key, { phase: 'failed', error: r.error });
    else {
      const u = unpackErase(new Uint8Array(r));
      entries.set(key, u ? { phase: 'ready', ...u, used: ++stamp } : { phase: 'failed', error: 'O pedaço refeito veio estragado.' });
    }
  } catch (e) {
    entries.set(key, { phase: 'failed', error: e instanceof Error ? e.message : String(e) });
  } finally {
    making = null;
    busy--;
    // Os mais esquecidos saem da memória (o arquivo continua guardado).
    const open = [...entries].filter((x): x is [string, Extract<Entry, { phase: 'ready' }>] => x[1].phase === 'ready').sort((a, b) => a[1].used - b[1].used);
    for (const [k] of open.slice(0, Math.max(0, open.length - OPEN))) entries.delete(k);
    emit();
    arrived(key);
  }
}

/** Faz o que falta para este projeto, um pedaço por vez. Devolve os erros. */
function complete(p: Project, stop: () => boolean = () => false): Promise<string[]> {
  listen();
  const list = needed(p);
  for (const n of list) if (!entries.has(n.key)) entries.set(n.key, { phase: 'waiting' });
  const mine = turn.then(async () => {
    const errors: string[] = [];
    for (const n of list) {
      if (stop()) return errors;
      // Mudou enquanto esperava (arrastando De/Até): o pedido velho não vale mais.
      const e = entries.get(n.key);
      if (e?.phase === 'waiting' && p !== session.view && !needed(session.view).some((x) => x.key === n.key) && !wanted.has(p)) {
        entries.delete(n.key);
        continue;
      }
      if (!e || e.phase === 'waiting') await make(n.path, n.item, n.key);
      const after = entries.get(n.key);
      if (after?.phase === 'failed') errors.push(`Apagar do vídeo: ${after.error}`);
    }
    return errors;
  });
  turn = mine.catch(() => undefined);
  return mine;
}
/** Projetos que alguém está esperando ficar prontos (exportação, conferência). */
const wanted = new Set<Project>();

async function inflate(data: Uint8Array): Promise<Uint8ClampedArray<ArrayBuffer>> {
  const s = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8ClampedArray(await new Response(s).arrayBuffer());
}

/** Abre a imagem de um quadro do pedaço. */
function decode(key: string, e: Extract<Entry, { phase: 'ready' }>, index: number): Promise<void> {
  const id = `${key}|${index}`;
  if (images.has(id)) return Promise.resolve();
  let d = decoding.get(id);
  if (!d) {
    d = (async () => {
      const px = await inflate(e.frames[index]);
      const cv = new OffscreenCanvas(e.head.w, e.head.h);
      cv.getContext('2d')!.putImageData(new ImageData(px, e.head.w, e.head.h), 0, 0);
      images.set(id, cv);
      while (images.size > IMAGES) images.delete(images.keys().next().value!);
    })().finally(() => {
      decoding.delete(id);
      emit();
      arrived(id);
    });
    decoding.set(id, d);
  }
  return d;
}

/** Os pedaços prontos que valem neste tempo do arquivo. */
function at(p: Project, c: VideoClip, src: number): { key: string; entry: Extract<Entry, { phase: 'ready' }>; index: number }[] {
  const path = pathOf(p, c);
  if (!path) return [];
  const out: { key: string; entry: Extract<Entry, { phase: 'ready' }>; index: number }[] = [];
  for (const item of c.erase ?? []) {
    if (item.off) continue;
    const key = keyOf(path, item);
    const entry = entries.get(key);
    if (entry?.phase !== 'ready') {
      // Ainda não foi feito (ou está sendo): quando ficar pronto, o quadro é desenhado de novo.
      if (entry?.phase !== 'failed') miss(key);
      continue;
    }
    const index = gridFrame(src, entry.head) - entry.head.first;
    // Um pouco antes, já abre: tocando, o quadro chega com a imagem pronta.
    if (index >= -12 && index < 0) void decode(key, entry, 0);
    if (index < 0 || index >= entry.frames.length) continue;
    entry.used = ++stamp;
    if (index + 1 < entry.frames.length) void decode(key, entry, index + 1);
    out.push({ key, entry, index });
  }
  return out;
}

const sizeOf = (image: CanvasImageSource): [number, number] => {
  if (image instanceof HTMLVideoElement) return [image.videoWidth, image.videoHeight];
  if ('displayWidth' in image) return [image.displayWidth, image.displayHeight];
  const i = image as { width: number; height: number };
  return [i.width, i.height];
};

/** O quadro com os pedaços refeitos por cima (o mesmo quadro, se nada vale aqui ou ainda não está pronto). */
function clean(p: Project, c: VideoClip, src: number, f: VideoFrame): VideoFrame {
  const list = at(p, c, src);
  if (!list.length) return f;
  const ready = list.flatMap((x) => {
    const img = images.get(`${x.key}|${x.index}`);
    if (!img) {
      miss(`${x.key}|${x.index}`);
      void decode(x.key, x.entry, x.index);
    }
    return img ? [{ img, head: x.entry.head }] : [];
  });
  if (!ready.length) return f;
  const [w, h] = sizeOf(f.image);
  let cv = composed.get(c.id);
  if (!cv || cv.width !== w || cv.height !== h) composed.set(c.id, (cv = new OffscreenCanvas(w, h)));
  const g = cv.getContext('2d', { alpha: false })!;
  g.drawImage(f.image, 0, 0, w, h);
  const [kx, ky] = [w / f.width, h / f.height];
  for (const { img, head } of ready) g.drawImage(img, head.x * kx, head.y * ky, head.w * kx, head.h * ky);
  return { ...f, image: cv };
}

/** A busca de riscos que piscam, por clipe. */
export type FlashSearch = { state: 'running'; id: string; done: number } | { state: 'done'; found: number } | { state: 'error'; message: string };
const searches = new Map<string, FlashSearch>();
/** Trecho máximo de uma busca (s do arquivo). */
export const FLASH_MAX_SECONDS = 120;

const searching = new Map<string, Promise<EraseItem[] | { error: string } | null>>();

async function search(p: Project, c: VideoClip): Promise<EraseItem[] | { error: string } | null> {
  const path = pathOf(p, c);
  if (!path || !window.diretor?.eraseFlashes) return { error: 'Só funciona no aplicativo, com o arquivo do vídeo no lugar.' };
  if (c.freeze) return { error: 'Este vídeo é um quadro parado: não há o que piscar.' };
  if (sourceEnd(c) - c.in > FLASH_MAX_SECONDS) return { error: `A busca vai até ${FLASH_MAX_SECONDS / 60} minutos de vídeo por vez: corte o pedaço em que o risco aparece.` };
  const id = `riscos-${++count}`;
  const job: FlashSearch = { state: 'running', id, done: 0 };
  searches.set(c.id, job);
  busy++;
  emit();
  const off = window.diretor.onEraseProgress((e) => {
    if (e.id !== id) return;
    job.done = e.done;
    emit();
  });
  const end = (s: FlashSearch | null) => (s ? searches.set(c.id, s) : searches.delete(c.id));
  try {
    const r = await window.diretor.eraseFlashes(id, path, Math.max(0, c.in), sourceEnd(c));
    if ('cancelled' in r) return end(null), null;
    if ('error' in r) return end({ state: 'error', message: r.error }), { error: r.error };
    const list = r.flashes.map((f) => flashItem(f, r, newId('apg')));
    const fresh = list.filter((x) => !(c.erase ?? []).some((o) => sameSpot(o, x)));
    end({ state: 'done', found: fresh.length });
    return fresh;
  } finally {
    off();
    busy--;
    emit();
  }
}

export const erases = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  /** Avisa só quando a imagem pode ter mudado (ficou pronto um pedaço que algum desenho pediu e não tinha). */
  onImage(fn: () => void): () => void {
    imageListeners.add(fn);
    return () => imageListeners.delete(fn);
  },
  imageVersion: () => imageVersion,
  busy: () => busy > 0,
  /** Faz em segundo plano o que falta para o projeto aberto. */
  request(p: Project): void {
    if (window.diretor?.eraseMake && needed(p).length) void complete(p);
  },
  /** Todos os pedaços do projeto prontos (faz os que faltam); devolve os motivos do que não deu certo. */
  async ready(p: Project, signal?: AbortSignal): Promise<string[]> {
    if (!needed(p).length) return [];
    if (!window.diretor?.eraseMake) return ['Apagar do vídeo só funciona no aplicativo.'];
    wanted.add(p);
    try {
      return await complete(p, () => !!signal?.aborted);
    } finally {
      wanted.delete(p);
    }
  },
  /** Em que ponto o preparo está (para quem espera por ele saber se ainda anda). */
  point(): PrepPoint {
    const now = making;
    const e = now && [...entries.values()].find((x) => x.phase === 'working' && x.id === now.id);
    return { mark: `${now?.id ?? ''}|${e?.phase === 'working' ? e.progress : ''}`, file: now?.path };
  },
  /** As imagens do instante `t` abertas, antes de desenhar um quadro que não pode sair sem elas. */
  async open(p: Project, t: number): Promise<void> {
    for (const c of p.clips) {
      if (c.kind !== 'video' || !c.erase?.length || t < c.start - 2 || t > c.start + c.duration + 2) continue;
      for (const x of at(p, c, sourceTime(c, t))) await decode(x.key, x.entry, x.index);
    }
  },
  /** Tocando, o vídeo está passando por um pedaço apagado (a prévia precisa do quadro exato). */
  near(c: VideoClip, src: number): boolean {
    return !!c.erase?.some((e) => !e.off && src > e.from - 0.25 && src < e.to + 0.25);
  },
  state(p: Project, c: VideoClip, item: EraseItem): EraseState | null {
    const path = pathOf(p, c);
    const e = path ? entries.get(keyOf(path, item)) : undefined;
    if (!e) return null;
    if (e.phase === 'waiting') return { phase: 'working', progress: 0 };
    if (e.phase === 'working') return { phase: 'working', progress: e.progress };
    return e.phase === 'failed' ? e : { phase: 'ready', clean: e.head.clean };
  },
  search: (clipId: string): FlashSearch | undefined => searches.get(clipId),
  /**
   * Procura os riscos que piscam no pedaço do vídeo que o clipe usa. Devolve só os que ainda não estão na lista dele
   * (null: cancelada).
   */
  findFlashes(p: Project, c: VideoClip): Promise<EraseItem[] | { error: string } | null> {
    // Já procurando neste clipe: a mesma busca serve para quem pediu de novo.
    const same = searching.get(c.id);
    if (same) return same;
    const mine = search(p, c).finally(() => searching.delete(c.id));
    searching.set(c.id, mine);
    return mine;
  },
  cancelSearch(clipId: string): void {
    const s = searches.get(clipId);
    if (s?.state === 'running') void window.diretor?.eraseCancel(s.id);
  },
  retry(p: Project): void {
    for (const [k, e] of entries) if (e.phase === 'failed') entries.delete(k);
    emit();
    erases.request(p);
  },
};

// O mesmo quadro limpo em tudo o que desenha o projeto: prévia, exportação, miniaturas e conferências.
setEraseSource(clean);

/** Pede o que falta sempre que o projeto muda (depois de um instante parado). Devolve como desligar. */
export function initErases(): () => void {
  let seen: Project | null = null;
  let timer = 0;
  const check = () => {
    if (session.view === seen) return;
    seen = session.view;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => erases.request(session.view), 400);
  };
  check();
  const off = session.subscribe(check);
  return () => {
    off();
    window.clearTimeout(timer);
  };
}

export function useErases(): number {
  return useSyncExternalStore(erases.subscribe, erases.version);
}

/** Para quem desenha o quadro: só muda quando a imagem pode ter mudado (não a cada passo do andamento). */
export function useEraseImages(): number {
  return useSyncExternalStore(erases.onImage, erases.imageVersion);
}
