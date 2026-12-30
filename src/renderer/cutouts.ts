// Recorte automático da pessoa na interface: descobre que pedaços de que vídeos precisam do recorte (só onde uma camada
// "Atrás da pessoa" aparece), pede um de cada vez ao processo principal e entrega o recorte de cada quadro para o
// desenho. O recorte vale por quadro do arquivo: a prévia, a exportação e as conferências usam o mesmo.
import { forgetOnCanvasLoss } from '../core/lostCanvases';
import { useSyncExternalStore } from 'react';
import { cutoutBlock, type CutoutBlockData, cutoutId, cutoutSpans, decodeMatte, matteBox, parseCutoutId, spanBlocks, unpackBlock } from '../core/cutout';
import { cutoutTag, parseVariant, variantFrame } from '../core/cutoutVariant';
import { span } from '../core/exportProbe';
import { type FrameGrid, gridFrame } from '../core/frameGrid';
import { onFileChanged } from '../core/fileRev';
import type { Project, VideoClip } from '../core/model';
import { setCutoutSource, sourceTime, type VideoFrame } from '../core/render';
import type { PrepPoint } from '../core/prepWatch';
import { FRAME_SLACK } from '../core/time';
import './matteEdgePass';
import './lumaPass';
import './glassPass';
import { session } from './store';

export type CutoutState =
  /** Baixando a IA (só na primeira vez). `progress` de 0 a 1. */
  | { phase: 'download'; progress: number }
  | { phase: 'working'; progress: number }
  | { phase: 'failed'; error: string }
  | { phase: 'cancelled' }
  | { phase: 'ready' };

interface Source extends FrameGrid {
  /** Blocos prontos (cutoutId: o número e a variante). */
  blocks: Set<string>;
}
interface Loaded {
  data: CutoutBlockData;
  size: number;
}

/** Recortes abertos na memória (o arquivo já é compacto: uns 10 MB por 10 s de vídeo). */
const MEMORY = 256 * 2 ** 20;
/** Quadros já virados imagem. */
const IMAGES = 4;

const sources = new Map<string, Source>();
const infos = new Map<string, Promise<Source>>();
const failed = new Map<string, string>();
const cancelledPaths = new Set<string>();
const loaded = new Map<string, Loaded>();
const loading = new Map<string, Promise<boolean>>();
const images = new Map<string, { canvas: OffscreenCanvas; frame: VideoFrame }>();
// A placa reiniciou: os recortes abertos ficaram vazios; os dados continuam na memória e abrem de novo.
forgetOnCanvasLoss(() => images.clear());
let memory = 0;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

// O andamento de um recorte (cada punhado de quadros, cada pedaço do download) muda só o que os painéis mostram. A
// IMAGEM só muda quando chega um recorte que algum desenho pediu e não tinha: é disso que a prévia quer saber. Antes,
// qualquer aviso refazia o quadro parado inteiro, e o app travava a cada instante enquanto a IA recortava um vídeo.
let imageVersion = 0;
const imageListeners = new Set<() => void>();
/** O que um desenho pediu e ainda não estava pronto: o vídeo (sem os dados dele) ou `caminho|bloco`. */
const missed = new Set<string>();
const MISSED_MAX = 512;
const miss = (key: string): void => {
  if (missed.size >= MISSED_MAX) missed.clear();
  missed.add(key);
};
/** Chegou algo: se um desenho esperava por isto, avisa quem desenha. */
function arrived(keys: Iterable<string>): void {
  let hit = false;
  for (const k of keys) if (missed.delete(k)) hit = true;
  if (!hit) return;
  imageVersion++;
  for (const fn of imageListeners) fn();
}
/** O vídeo ganhou (ou pode ter ganhado) blocos: tudo o que se esperava dele. */
const arrivedFrom = (path: string): void => arrived([...missed].filter((k) => k === path || k.startsWith(`${path}|`)));

/** Os avisos que chegaram do processo que recorta (cada quadro, cada pedaço do download). */
let heard = 0;
/** O pedido em andamento. */
let job: { path: string; blocks: string[]; frames: number; total: number; download: number | null; done: Promise<void> } | null = null;

const mediaOf = (p: Project, c: VideoClip) => p.media.find((m) => m.id === c.mediaId);

/** Os quadros por segundo do original e os blocos que já existem (uma leitura por vídeo). */
function source(path: string): Promise<Source> {
  let s = infos.get(path);
  if (!s) {
    s = (async () => {
      const r = await window.diretor!.cutoutInfo(path);
      if ('error' in r) throw new Error(r.error);
      const src = { fps: r.fps, phase: r.phase, blocks: new Set(r.blocks) };
      sources.set(path, src);
      emit();
      arrivedFrom(path);
      return src;
    })();
    infos.set(path, s);
    s.catch((e: unknown) => {
      infos.delete(path);
      failed.set(path, e instanceof Error ? e.message : String(e));
      emit();
    });
  }
  return s;
}

/** Os blocos de cada vídeo que o projeto precisa. */
async function needed(p: Project): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  for (const s of cutoutSpans(p)) {
    const m = mediaOf(p, s.clip);
    if (!m || m.still) continue;
    const src = await source(m.path);
    const set = out.get(m.path) ?? new Set<string>();
    const tag = cutoutTag(p, s.clip);
    for (const b of spanBlocks(s, src, m.duration)) set.add(cutoutId(b, tag));
    out.set(m.path, set);
  }
  return out;
}

const missingOf = (path: string, blocks: Iterable<string>) => [...blocks].filter((b) => !sources.get(path)?.blocks.has(b));

async function runJob(path: string, blocks: string[]): Promise<void> {
  const api = window.diretor!;
  const src = await source(path);
  let finish = () => {};
  const mine = { path, blocks, frames: 0, total: blocks.length * 64, download: null, done: new Promise<void>((r) => (finish = r)) };
  job = mine;
  emit();
  try {
    const r = await api.cutoutRun(path, blocks);
    if ('ok' in r) {
      const again = await api.cutoutInfo(path);
      if (!('error' in again)) for (const b of again.blocks) src.blocks.add(b);
      failed.delete(path);
    } else if ('cancelled' in r) cancelledPaths.add(path);
    else failed.set(path, r.error);
  } catch (e) {
    failed.set(path, e instanceof Error ? e.message : String(e));
  } finally {
    job = null;
    finish();
    emit();
    arrivedFrom(path);
  }
}

let listening = false;
function listen(): void {
  if (listening || !window.diretor?.onCutout) return;
  listening = true;
  window.diretor.onCutout((e) => {
    if (!job || job.path !== e.path) return;
    heard++;
    if (e.phase === 'download') job.download = e.total > 0 ? e.got / e.total : 0;
    else {
      job.download = null;
      job.frames += e.frames;
      // Um bloco pronto já aparece na prévia, sem esperar os outros.
      if (e.block !== undefined) {
        sources.get(e.path)?.blocks.add(e.block);
        arrived([`${e.path}|${e.block}`]);
      }
    }
    emit();
  });
}

let turn: Promise<unknown> = Promise.resolve();
/** Faz o que falta para este projeto, um vídeo por vez. Devolve os erros. */
function complete(p: Project, stop: () => boolean = () => false): Promise<string[]> {
  listen();
  const mine = turn.then(async () => {
    const errors: string[] = [];
    let need: Map<string, Set<string>>;
    try {
      need = await needed(p);
    } catch (e) {
      return [e instanceof Error ? e.message : String(e)];
    }
    for (const [path, blocks] of need) {
      if (stop()) return errors;
      const miss = missingOf(path, blocks);
      if (!miss.length) continue;
      const why = failed.get(path) ?? (cancelledPaths.has(path) ? 'O recorte da pessoa foi cancelado.' : null);
      if (!why) await runJob(path, miss);
      const after = failed.get(path) ?? (cancelledPaths.has(path) ? 'O recorte da pessoa foi cancelado.' : null);
      if (after) errors.push(after);
    }
    return errors;
  });
  turn = mine.catch(() => undefined);
  return mine;
}

function keep(key: string, data: CutoutBlockData, size: number): void {
  loaded.set(key, { data, size });
  memory += size;
  for (const [k, l] of loaded) {
    if (memory <= MEMORY || k === key) break;
    loaded.delete(k);
    memory -= l.size;
  }
}

/** Abre um bloco pronto (false: não existe ou está estragado). */
function load(path: string, block: string): Promise<boolean> {
  const key = `${path}|${block}`;
  if (loaded.has(key)) return Promise.resolve(true);
  let l = loading.get(key);
  if (!l) {
    l = (async () => {
      const bytes = await window.diretor!.cutoutRead(path, block);
      const data = bytes && unpackBlock(new Uint8Array(bytes));
      if (!data) {
        // Saiu do cache ou estragou: é refeito.
        sources.get(path)?.blocks.delete(block);
        return false;
      }
      keep(key, data, bytes.length);
      return true;
    })().finally(() => {
      loading.delete(key);
      emit();
      arrived([key]);
    });
    loading.set(key, l);
  }
  return l;
}

/** Onde o recorte do clipe está no instante `src` do arquivo. */
function placeOf(p: Project, c: VideoClip, srcT: number): { path: string; block: number; id: string; index: number; media: { width: number; height: number } } | null {
  const m = mediaOf(p, c);
  const src = m && sources.get(m.path);
  if (!m || !src) {
    if (m && !m.still && !failed.has(m.path) && window.diretor?.cutoutInfo) {
      miss(m.path);
      void source(m.path).catch(() => undefined);
    }
    return null;
  }
  const f = gridFrame(Math.min(srcT, Math.max(0, m.duration - 0.5 / src.fps)), src);
  const block = cutoutBlock(f);
  return { path: m.path, block, id: cutoutId(block, cutoutTag(p, c)), index: f - block * 64, media: m };
}

/** Outro recorte já pronto do mesmo bloco, para a prévia não ficar sem pessoa enquanto o pedido novo não termina. */
function standIn(has: Set<string>, block: number): string | null {
  if (has.has(cutoutId(block))) return cutoutId(block);
  for (const id of has) if (parseCutoutId(id)?.block === block) return id;
  return null;
}

/** O recorte no instante `src` do arquivo, na hora (null: ainda não; pede o arquivo, e a prévia redesenha quando ele abre). */
function frameAt(p: Project, c: VideoClip, srcT: number): VideoFrame | null {
  const at = placeOf(p, c, srcT);
  if (!at) return null;
  const has = sources.get(at.path)!.blocks;
  const use = has.has(at.id) ? at.id : standIn(has, at.block);
  // O recorte certo ainda não existe (nenhum, ou só um de antes no lugar): quando chegar, o quadro é refeito.
  if (use !== at.id) miss(`${at.path}|${at.id}`);
  if (!use) return null;
  const tag = parseCutoutId(use)!.tag;
  const key = `${at.path}|${use}`;
  const hit = loaded.get(key);
  // O próximo bloco abre antes de a agulha chegar nele.
  const next = cutoutId(at.block + 1, tag);
  if (at.index >= 24 && has.has(next) && !loaded.has(`${at.path}|${next}`)) void load(at.path, next);
  if (!hit) {
    miss(key);
    void load(at.path, use);
    return null;
  }
  loaded.delete(key);
  loaded.set(key, hit);
  const { w, h, frames } = hit.data;
  const index = Math.min(at.index, frames.length - 1);
  const id = `${key}|${index}`;
  const cached = images.get(id);
  if (cached) {
    images.delete(id);
    images.set(id, cached);
    return cached.frame;
  }
  // Reaproveita a imagem mais antiga (a mesma memória a cada quadro).
  let canvas: OffscreenCanvas | null = null;
  if (images.size >= IMAGES) {
    const [old, img] = images.entries().next().value!;
    images.delete(old);
    canvas = img.canvas;
  }
  if (!canvas || canvas.width !== w || canvas.height !== h) canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d')!;
  g.clearRect(0, 0, w, h);
  const box = matteBox(frames[index]);
  if (box)
    span(
      'abrir o recorte da pessoa',
      () => {
        const px = g.createImageData(box.w, box.h);
        decodeMatte(frames[index], px.data);
        g.putImageData(px, box.x, box.y);
      },
      box.w * box.h,
    );
  // O Capricho é só um pedaço do quadro: diz onde ele fica.
  const cut = tag ? variantFrame(parseVariant(tag), at.media.width, at.media.height).src : undefined;
  const { width: mw, height: mh } = at.media;
  const frame: VideoFrame = cut ? { image: canvas, width: mw, height: mh, crop: { x: cut.x / mw, y: cut.y / mh, w: cut.w / mw, h: cut.h / mh } } : { image: canvas, width: w, height: h };
  images.set(id, { canvas, frame });
  return frame;
}

export const cutouts = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  /**
   * Avisa só quando a imagem pode ter mudado: chegou um recorte que algum desenho pediu e não tinha. O andamento do
   * recorte (subscribe) não redesenha nada.
   */
  onImage(fn: () => void): () => void {
    imageListeners.add(fn);
    return () => imageListeners.delete(fn);
  },
  imageVersion: () => imageVersion,
  /** Há um recorte sendo feito (o preparo dos trechos pesados espera). */
  busy: () => job !== null,
  /** Faz em segundo plano o que falta para o projeto aberto. */
  request(p: Project): void {
    if (!window.diretor?.cutoutRun) return;
    if (cutoutSpans(p).length) void complete(p);
  },
  /** Todos os recortes do projeto prontos (faz os que faltam); devolve os motivos do que não deu certo. */
  ready(p: Project, signal?: AbortSignal): Promise<string[]> {
    if (!cutoutSpans(p).length) return Promise.resolve([]);
    if (!window.diretor?.cutoutRun) return Promise.resolve(['O recorte da pessoa só funciona no aplicativo.']);
    return complete(p, () => !!signal?.aborted);
  },
  /** Em que ponto o preparo do recorte está (para quem espera por ele saber se ainda anda). */
  point: (): PrepPoint => ({ mark: `${sources.size}|${job?.path ?? ''}|${heard}`, file: job?.path }),
  /** Os recortes do instante `t` abertos na memória, antes de desenhar um quadro que não pode sair sem eles. */
  async open(p: Project, t: number): Promise<void> {
    for (const s of cutoutSpans(p)) {
      if (t < s.from - FRAME_SLACK || t > s.to + 1e-6) continue;
      const m = mediaOf(p, s.clip);
      if (!m || m.still) continue;
      await source(m.path);
      const at = placeOf(p, s.clip, sourceTime(s.clip, t))!;
      if (!(await load(at.path, at.id))) throw new Error('O recorte da pessoa não está pronto neste trecho.');
    }
  },
  /** Como está o recorte deste vídeo no projeto (null: nenhuma camada precisa dele). */
  state(p: Project, clip: VideoClip): CutoutState | null {
    const m = mediaOf(p, clip);
    const spans = m ? cutoutSpans(p).filter((s) => s.clip.mediaId === clip.mediaId) : [];
    if (!m || !spans.length) return null;
    const error = failed.get(m.path);
    if (error) return { phase: 'failed', error };
    if (job?.path === m.path) return job.download !== null ? { phase: 'download', progress: job.download } : { phase: 'working', progress: Math.min(1, job.frames / job.total) };
    if (cancelledPaths.has(m.path)) return { phase: 'cancelled' };
    const src = sources.get(m.path);
    if (!src || spans.some((s) => spanBlocks(s, src, m.duration).some((b) => !src.blocks.has(cutoutId(b, cutoutTag(p, s.clip)))))) return { phase: 'working', progress: 0 };
    return { phase: 'ready' };
  },
  cancel(): void {
    void window.diretor?.cutoutCancel();
  },
  /** Tentar de novo (depois de cancelar ou falhar). */
  retry(p: Project): void {
    // Um vídeo que tinha falhado volta a ser pedido pelo desenho: o quadro parado é refeito agora.
    const again = [...failed.keys()];
    failed.clear();
    cancelledPaths.clear();
    emit();
    for (const path of again) miss(path);
    arrived(again);
    cutouts.request(p);
  },
};

// O mesmo recorte em tudo o que desenha o projeto: prévia, exportação, miniaturas e conferências.
setCutoutSource(frameAt);

// O vídeo foi trocado por outro com o mesmo nome: os recortes eram do antigo. Tudo dele é perguntado de novo.
onFileChanged((path) => {
  infos.delete(path);
  sources.delete(path);
  failed.delete(path);
  cancelledPaths.delete(path);
  const mine = (key: string) => key.startsWith(`${path}|`);
  for (const [k, l] of loaded) if (mine(k)) (loaded.delete(k), (memory -= l.size));
  for (const k of images.keys()) if (mine(k)) images.delete(k);
  miss(path);
  arrivedFrom(path);
  emit();
});

/** Pede o que falta sempre que o projeto muda (depois de um instante parado). Devolve como desligar. */
export function initCutouts(): () => void {
  let seen: Project | null = null;
  let timer = 0;
  const check = () => {
    if (session.view === seen) return;
    seen = session.view;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => cutouts.request(session.view), 400);
  };
  check();
  const off = session.subscribe(check);
  return () => {
    off();
    window.clearTimeout(timer);
  };
}

export function useCutouts(): number {
  return useSyncExternalStore(cutouts.subscribe, cutouts.version);
}

/** Para quem desenha o quadro: só muda quando a imagem do recorte pode ter mudado (não a cada passo do andamento). */
export function useCutoutImages(): number {
  return useSyncExternalStore(cutouts.onImage, cutouts.imageVersion);
}
