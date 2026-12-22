// Recorte automático da pessoa na interface: descobre que pedaços de que vídeos precisam do recorte (só onde uma camada
// "Atrás da pessoa" aparece), pede um de cada vez ao processo principal e entrega o recorte de cada quadro para o
// desenho. O recorte vale por quadro do arquivo: a prévia, a exportação e as conferências usam o mesmo.
import { useSyncExternalStore } from 'react';
import { cutoutBlock, type CutoutBlockData, cutoutFrame, cutoutSpans, decodeMatte, matteBox, spanBlocks, unpackBlock } from '../core/cutout';
import type { Project, VideoClip } from '../core/model';
import { setCutoutSource, sourceTime, type VideoFrame } from '../core/render';
import { session } from './store';

export type CutoutState =
  /** Baixando a IA (só na primeira vez). `progress` de 0 a 1. */
  | { phase: 'download'; progress: number }
  | { phase: 'working'; progress: number }
  | { phase: 'failed'; error: string }
  | { phase: 'cancelled' }
  | { phase: 'ready' };

interface Source {
  fps: number;
  blocks: Set<number>;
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
let memory = 0;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};

/** O pedido em andamento. */
let job: { path: string; blocks: number[]; frames: number; total: number; download: number | null; done: Promise<void> } | null = null;

const mediaOf = (p: Project, c: VideoClip) => p.media.find((m) => m.id === c.mediaId);

/** Os quadros por segundo do original e os blocos que já existem (uma leitura por vídeo). */
function source(path: string): Promise<Source> {
  let s = infos.get(path);
  if (!s) {
    s = (async () => {
      const r = await window.diretor!.cutoutInfo(path);
      if ('error' in r) throw new Error(r.error);
      const src = { fps: r.fps, blocks: new Set(r.blocks) };
      sources.set(path, src);
      emit();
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
async function needed(p: Project): Promise<Map<string, Set<number>>> {
  const out = new Map<string, Set<number>>();
  for (const s of cutoutSpans(p)) {
    const m = mediaOf(p, s.clip);
    if (!m || m.still) continue;
    const src = await source(m.path);
    const set = out.get(m.path) ?? new Set<number>();
    for (const b of spanBlocks(s, src.fps, m.duration)) set.add(b);
    out.set(m.path, set);
  }
  return out;
}

const missingOf = (path: string, blocks: Iterable<number>) => [...blocks].filter((b) => !sources.get(path)?.blocks.has(b)).sort((a, b) => a - b);

async function runJob(path: string, blocks: number[]): Promise<void> {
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
  }
}

let listening = false;
function listen(): void {
  if (listening || !window.diretor?.onCutout) return;
  listening = true;
  window.diretor.onCutout((e) => {
    if (!job || job.path !== e.path) return;
    if (e.phase === 'download') job.download = e.total > 0 ? e.got / e.total : 0;
    else {
      job.download = null;
      job.frames += e.frames;
      // Um bloco pronto já aparece na prévia, sem esperar os outros.
      if (e.block !== undefined) sources.get(e.path)?.blocks.add(e.block);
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
    let need: Map<string, Set<number>>;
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
function load(path: string, block: number): Promise<boolean> {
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
    });
    loading.set(key, l);
  }
  return l;
}

/** Onde o recorte do clipe está no instante `t`. */
function placeOf(p: Project, c: VideoClip, t: number): { path: string; block: number; index: number } | null {
  const m = mediaOf(p, c);
  const src = m && sources.get(m.path);
  if (!m || !src) {
    if (m && !m.still && !failed.has(m.path) && window.diretor?.cutoutInfo) void source(m.path).catch(() => undefined);
    return null;
  }
  const f = cutoutFrame(Math.min(sourceTime(c, t), Math.max(0, m.duration - 0.5 / src.fps)), src.fps);
  const block = cutoutBlock(f);
  return { path: m.path, block, index: f - block * 64 };
}

/** O recorte no instante `t`, na hora (null: ainda não; pede o arquivo, e a prévia redesenha quando ele abre). */
function frameAt(p: Project, c: VideoClip, t: number): VideoFrame | null {
  const at = placeOf(p, c, t);
  if (!at) return null;
  const has = sources.get(at.path)!.blocks;
  if (!has.has(at.block)) return null;
  const key = `${at.path}|${at.block}`;
  const hit = loaded.get(key);
  // O próximo bloco abre antes de a agulha chegar nele.
  if (at.index >= 24 && has.has(at.block + 1) && !loaded.has(`${at.path}|${at.block + 1}`)) void load(at.path, at.block + 1);
  if (!hit) {
    void load(at.path, at.block);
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
  if (box) {
    const px = g.createImageData(box.w, box.h);
    decodeMatte(frames[index], px.data);
    g.putImageData(px, box.x, box.y);
  }
  const frame = { image: canvas, width: w, height: h };
  images.set(id, { canvas, frame });
  return frame;
}

export const cutouts = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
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
  /** Os recortes do instante `t` abertos na memória, antes de desenhar um quadro que não pode sair sem eles. */
  async open(p: Project, t: number): Promise<void> {
    for (const s of cutoutSpans(p)) {
      if (t < s.from - 1e-6 || t > s.to + 1e-6) continue;
      const m = mediaOf(p, s.clip);
      if (!m || m.still) continue;
      await source(m.path);
      const at = placeOf(p, s.clip, t)!;
      if (!(await load(at.path, at.block))) throw new Error('O recorte da pessoa não está pronto neste trecho.');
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
    if (!src || spans.some((s) => spanBlocks(s, src.fps, m.duration).some((b) => !src.blocks.has(b)))) return { phase: 'working', progress: 0 };
    return { phase: 'ready' };
  },
  cancel(): void {
    void window.diretor?.cutoutCancel();
  },
  /** Tentar de novo (depois de cancelar ou falhar). */
  retry(p: Project): void {
    failed.clear();
    cancelledPaths.clear();
    emit();
    cutouts.request(p);
  },
};

// O mesmo recorte em tudo o que desenha o projeto: prévia, exportação, miniaturas e conferências.
setCutoutSource(frameAt);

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
