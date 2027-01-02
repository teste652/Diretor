// As capas do próprio vídeo: desenha o vídeo em alguns instantes, sem a legenda, dá nota a cada quadro e guarda os
// melhores. Roda sozinho quando a tela pede, sem IA. Fica fora da tela para não refazer a conta ao trocar de aba.
import { sizeOf } from '../core/cover';
import { AI_FRAMES, choosePicks, coverTimes, type FrameLook, lookAt, momentBonus, PICKS, spokenIds, titlesAt, without } from '../core/coverPicks';
import { type Project, projectDuration } from '../core/model';
import { type CoverTile, phrase, studio } from './coverStudio';
import { drawCover } from './coverDraw';
import { print } from './draftRender';
import { exporterBusy } from './exporter';
import { session } from './store';
import { renderProjectFrames } from './visualReference';

/** O lado maior de cada quadro olhado: dá para a nota, para a miniatura e para a IA ver. */
const SIDE = 480;
/** Num projeto pesado, o que deu para ver neste tempo já cobre o vídeo inteiro (coverTimes vai do geral ao detalhe). */
const BUDGET_MS = 25_000;
const BATCH = 4;

export interface PickFrame {
  t: number;
  canvas: HTMLCanvasElement;
  look: FrameLook;
  bonus: number;
  titles: { id: string; text: string }[];
}
export interface PickTile extends CoverTile {
  id: string;
  /** A miniatura. */
  url: string;
  why?: string;
}
interface PicksState {
  status: 'idle' | 'looking' | 'ready' | 'error';
  /** Parte já olhada (0 a 1). */
  part: number;
  /** Os melhores quadros, do melhor para o pior (os que a IA vê). */
  frames: PickFrame[];
  tiles: PickTile[];
  /** As capas com a frase da IA. */
  phrases: PickTile[];
  /** O vídeo em miniaturas, do começo ao fim, para a tira que a pessoa arrasta. */
  strip: string[];
  error?: string;
}

const STRIP = 9;
const EMPTY: PicksState = { status: 'idle', part: 0, frames: [], tiles: [], phrases: [], strip: [] };
let state = EMPTY;
/** De que vídeo são as capas guardadas. */
let key = '';
let running: { key: string; ctrl: AbortController; done: Promise<void> } | null = null;
const listeners = new Set<() => void>();
const set = (patch: Partial<PicksState>) => {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
};

/** Muda quando a imagem do vídeo muda; a capa, o nome e as marcas não contam. */
const keyNow = () => {
  const p = session.project;
  return print([session.loads, p.settings, p.tracks, p.clips, p.media.map((m) => [m.id, m.path])]);
};

function tileOf(f: PickFrame, t: CoverTile, n: string, why?: string): PickTile {
  const { w, h } = sizeOf(true);
  const c = document.createElement('canvas');
  c.width = 324;
  c.height = 576;
  const g = c.getContext('2d')!;
  g.scale(c.width / w, c.height / h);
  drawCover(g, undefined, phrase(t), sizeOf(true), { image: f.canvas, ar: f.canvas.height / f.canvas.width });
  return { ...t, id: n, url: c.toDataURL('image/jpeg', 0.88), ...(why ? { why } : {}) };
}

/** O quadro olhado mais perto de cada pedaço da tira. */
function stripOf(seen: readonly PickFrame[], duration: number): string[] {
  const c = document.createElement('canvas');
  c.width = 81;
  c.height = 88;
  const g = c.getContext('2d')!;
  return Array.from({ length: seen.length ? STRIP : 0 }, (_, i) => {
    const t = ((i + 0.5) / STRIP) * duration;
    const { canvas: f } = seen.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    const h = (f.width * c.height) / c.width;
    g.drawImage(f, 0, (f.height - h) / 2, f.width, h, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  });
}

/** Olha o vídeo em vários instantes, sem a legenda, e dá nota a cada quadro. */
/** Os quadros destes instantes, na ordem, sem a legenda falada. Um que não abriu fica de fora. */
export async function framesAt(project: Project, times: readonly number[], signal: AbortSignal): Promise<PickFrame[]> {
  const clean = without(project, spokenIds(project));
  const out: PickFrame[] = [];
  for (let i = 0; i < times.length; i += BATCH) {
    const part = times.slice(i, i + BATCH);
    const r = await renderProjectFrames(clean, part, signal, [], SIDE);
    signal.throwIfAborted();
    if (!r.mediaPlaceholders) out.push(...[...r.frames].map((canvas, k) => ({ t: part[k], canvas, look: { score: 1, tiny: [] }, bonus: 0, titles: titlesAt(clean, part[k]) })));
  }
  return out;
}

export async function lookAround(project: Project, signal: AbortSignal, onPart: (part: number) => void): Promise<{ seen: PickFrame[]; spoken: string[]; failed: string }> {
  const spoken = spokenIds(project);
  const clean = without(project, spoken);
  const times = coverTimes(project);
  const small = document.createElement('canvas');
  small.width = 180;
  small.height = 320;
  const g = small.getContext('2d', { willReadFrequently: true })!;
  const seen: PickFrame[] = [];
  const since = performance.now();
  let failed = '';
  for (let i = 0; i < times.length; i += BATCH) {
    if (seen.length >= AI_FRAMES && performance.now() - since > BUDGET_MS) break;
    const part = times.slice(i, i + BATCH);
    const r = await renderProjectFrames(clean, part, signal, [], SIDE);
    signal.throwIfAborted();
    // Um arquivo que não abriu deixa um cartão no lugar dele: esse quadro não serve de capa.
    if (r.mediaPlaceholders) failed = r.mediaErrors?.[0]?.message ?? 'Não consegui abrir um arquivo do vídeo.';
    else
      for (const [k, canvas] of r.frames.entries()) {
        g.drawImage(canvas, 0, 0, small.width, small.height);
        seen.push({ t: part[k], canvas, look: lookAt(g.getImageData(0, 0, small.width, small.height).data, small.width, small.height), bonus: momentBonus(project, part[k]), titles: titlesAt(clean, part[k]) });
      }
    onPart(Math.min(1, (i + BATCH) / times.length));
    // A tela respira entre um grupo e outro.
    await new Promise((ok) => setTimeout(ok, 30));
  }
  signal.throwIfAborted();
  return { seen, spoken, failed };
}

async function look(mine: string, signal: AbortSignal): Promise<void> {
  const project = session.project;
  const { seen, spoken, failed } = await lookAround(project, signal, (part) => set({ part }));
  const frames = choosePicks(seen, AI_FRAMES);
  const strip = stripOf(seen, projectDuration(project));
  key = mine;
  if (!frames.length) return set({ ...EMPTY, strip, status: 'error', error: failed || 'Não achei nenhum quadro que sirva de capa: o vídeo está vazio ou quase todo preto.' });
  set({ status: 'ready', part: 1, strip, frames, tiles: frames.slice(0, PICKS).map((f, n) => tileOf(f, { at: f.t, hide: spoken }, `quadro${n + 1}`)), phrases: [], error: undefined });
}

/** A folha numerada que a IA vê. */
export function picksSheet(frames: readonly PickFrame[]): HTMLCanvasElement {
  const GAP = 10;
  const LABEL = 34;
  const { width: w, height: h } = frames[0].canvas;
  const cols = Math.min(3, frames.length);
  const c = document.createElement('canvas');
  c.width = GAP + cols * (w + GAP);
  c.height = GAP + Math.ceil(frames.length / cols) * (h + LABEL + GAP);
  const g = c.getContext('2d')!;
  g.fillStyle = '#111';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  g.font = '700 24px sans-serif';
  for (const [i, f] of frames.entries()) {
    const x = GAP + (i % cols) * (w + GAP);
    const y = GAP + Math.floor(i / cols) * (h + LABEL + GAP);
    g.fillText(`Quadro ${i + 1}`, x + 2, y + 25);
    g.drawImage(f.canvas, x, y + LABEL);
  }
  return c;
}

export const picks = {
  get: () => state,
  subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  /** As capas do vídeo de agora: procura se ainda não procurou, ou se o vídeo mudou. */
  ensure(): Promise<void> {
    if (!session.project.clips.length) return Promise.resolve();
    const now = keyNow();
    if (running?.key === now) return running.done;
    if (key === now && state.status !== 'idle') return Promise.resolve();
    // Um vídeo saindo usa o computador inteiro: as capas esperam (quem chama tenta de novo quando a fila acaba).
    if (exporterBusy() === 'export') return Promise.resolve();
    running?.ctrl.abort();
    const ctrl = new AbortController();
    set({ ...EMPTY, status: 'looking' });
    const done = look(now, ctrl.signal)
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        key = now;
        set({ ...EMPTY, status: 'error', error: e instanceof Error ? e.message : String(e) });
      })
      .finally(() => {
        if (running?.ctrl === ctrl) running = null;
      });
    running = { key: now, ctrl, done };
    return done;
  },
  /** Saiu da tela no meio da procura: ela para e recomeça na volta. */
  pause(): void {
    if (!running) return;
    running.ctrl.abort();
    running = null;
    set(EMPTY);
  },
  again(): Promise<void> {
    key = '';
    return picks.ensure();
  },
  /** As três capas com frase, feitas pela IA em cima dos quadros achados. */
  async ask(): Promise<boolean> {
    const { frames } = state;
    if (!frames.length) return false;
    const mine = key;
    const blob = await new Promise<Blob | null>((ok) => picksSheet(frames).toBlob(ok, 'image/jpeg', 0.88));
    const made = blob && (await studio.suggestPhrases(new Uint8Array(await blob.arrayBuffer()), frames));
    if (!made || key !== mine) return false;
    const spoken = spokenIds(session.project);
    set({
      phrases: made.map((d, n) => {
        const f = frames[d.frame];
        return tileOf(f, { at: f.t, hide: [...spoken, ...d.hide], lines: d.lines, place: d.place }, `frase${n + 1}`, d.why);
      }),
    });
    // O título que a IA tirou ainda está no quadro olhado: a miniatura é refeita sem ele.
    for (const [n, d] of made.entries()) {
      if (!d.hide.length) continue;
      const f = frames[d.frame];
      const hide = [...spoken, ...d.hide];
      const r = await renderProjectFrames(without(session.project, hide), [f.t], new AbortController().signal, [], SIDE).catch(() => null);
      if (!r || key !== mine) continue;
      const tile = tileOf({ ...f, canvas: r.frames[0] }, { at: f.t, hide, lines: d.lines, place: d.place }, `frase${n + 1}`, d.why);
      set({ phrases: state.phrases.map((x) => (x.id === tile.id ? tile : x)) });
    }
    return true;
  },
};
