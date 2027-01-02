// O trabalho dos Estilos (Mídia › Estilos): baixar o vídeo do link numa pasta temporária, medir, tirar os quadros, pedir a
// descrição à IA, guardar só a análise e apagar o vídeo baixado. Fica fora da tela para continuar com ela fechada, e é o
// mesmo que a IA comanda pelo conector (add_style, get_styles). Também guarda o que foi escolhido para o próximo pedido.
import { useSyncExternalStore } from 'react';
import { clockText, type CookieBrowser, normalizeUrl, overallFraction, type Section, sectionFrom } from '../core/download';
import { userFontList } from '../core/fonts';
import type { MediaItem } from '../core/model';
import { type AnimEvent, CUT_BEFORE, CUT_FRAMES, CUT_SPAN, designTimes, eventStats, flatColors, hookTimes, pickCuts, pickEvents, type Pixels, tonesOf, withCuts } from '../core/styleMeasure';
import {
  addToOwn,
  type BlockId,
  builtInFonts,
  filledBlocks,
  freeName,
  measuredPoints,
  measureOf,
  mentionedStyles,
  mixStyles,
  OWN_STYLE_NAME,
  OWN_STYLE_RULES,
  ownStyle,
  ownStylePrompt,
  type OwnReading,
  parseOwnReading,
  parseReading,
  presetPicks,
  styleFromRules,
  picksLabel,
  STYLE_MAX_SECONDS,
  STYLE_RULES,
  type StyleEntry,
  type StylePick,
  stylePrompt,
  type StylePromptInput,
  styleRequest,
  type StyleReading,
  type StyleSource,
  togglePick,
  type VideoStyle,
} from '../core/videoStyle';
import { SCENES } from '../core/figureScenes';
import { paperStyle, refreshPaper } from '../core/paperStyle';
import { oldStyles, parseLibrary } from '../core/styleLibrary';
import type { DownloadEvent } from '../main/downloader';
import type { StylePiece } from '../main/styles';
import type { AiKind } from '../shared/aiModels';
import type { ChatImage } from './chat';
import { studio } from './coverStudio';
import { downloads, initDownloads } from './downloads';
import { PAPER_COVERS, PAPER_REFERENCE } from './paperCovers';
import { showToast } from './ui';
import { prepareStt } from './voice';

export type StyleStep = 'baixar' | 'medir' | 'quadros' | 'fala' | 'ia';
export type StepState = { state: 'wait' | 'doing' | 'done' | 'skip'; note?: string };
export interface StylesError {
  message: string;
  kind?: AiKind;
  login?: boolean;
  fix?: 'git' | 'update_codex';
  missing?: boolean;
  update?: boolean;
  /** O vídeo já foi lido: dá para pedir só a descrição de novo. */
  again?: boolean;
}

/** De onde vem o vídeo a analisar. */
type Target =
  | { kind: 'link'; url: string; title: string; channel?: string; duration: number | null; analysisId: string | null; login: CookieBrowser | null; thumb: string | null }
  | { kind: 'midia'; path: string; title: string; duration: number; width: number; height: number; hasAudio: boolean };

interface StylesState {
  /** A janela aberta, e o que ela mostra do lado direito. */
  open: boolean;
  view: 'novo' | 'estilo';
  entries: StyleEntry[];
  /** A lista já foi lida do disco. */
  loaded: boolean;
  current: VideoStyle | null;
  /** O estilo como estava antes da última mudança feita na janela. */
  undo: VideoStyle | null;
  /** O vídeo passa do limite (ou não diz a duração): falta escolher o pedaço. */
  choosing: Target | null;
  /** `own`: não há vídeo, a IA só arruma o que a pessoa escreveu (Meu estilo). */
  busy: { since: number; title: string; steps: Record<StyleStep, StepState>; own?: true } | null;
  /** A IA está arrumando o que a pessoa contou a mais no estilo próprio aberto. */
  telling: boolean;
  error: StylesError | null;
  /** O que vai junto do próximo pedido no chat. */
  picks: StylePick[];
  /** A pessoa citou um estilo sem dizer as partes: o chat mostra as caixinhas antes de mandar. */
  asking: string[];
}

let state: StylesState = { open: false, view: 'novo', entries: [], loaded: false, current: null, undo: null, choosing: null, busy: null, telling: false, error: null, picks: [], asking: [] };
const listeners = new Set<() => void>();
const set = (patch: Partial<StylesState>) => {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
};

const WAIT: StepState = { state: 'wait' };
const setStep = (step: StyleStep, s: StepState) => state.busy && set({ busy: { ...state.busy, steps: { ...state.busy.steps, [step]: s } } });

class Halt extends Error {
  constructor(readonly info: StylesError) {
    super(info.message);
  }
}

/** Cada análise tem um número: parar ou começar outra troca o número, e a antiga não mexe mais na tela. */
let turn = 0;
/** Como parar o que está rodando agora (o download ou a pergunta à IA). */
let halt: (() => void) | null = null;
/** O que foi lido do último vídeo: se a IA falhar, a descrição é pedida de novo sem baixar outra vez. */
let material: Material | null = null;

interface Material {
  source: StyleSource;
  prompt: StylePromptInput;
  jpegs: Uint8Array[];
  measure: VideoStyle['measure'];
  prints: { t: number; img: ImageBitmap }[];
  strips: { t: number; duration: number; img: ImageBitmap }[];
  /** Todas as tirinhas de corte mandadas à IA: ela diz quais ficam. */
  cuts: { t: number; img: ImageBitmap }[];
}

async function work(title: string, first: Partial<Record<StyleStep, StepState>>, fn: (alive: () => void) => Promise<VideoStyle>, own = false): Promise<VideoStyle | null> {
  const me = ++turn;
  halt = null;
  set({ busy: { since: Date.now(), title, steps: { baixar: WAIT, medir: WAIT, quadros: WAIT, fala: WAIT, ia: WAIT, ...first }, ...(own ? { own: true as const } : {}) }, error: null, choosing: null, view: 'novo' });
  const alive = () => {
    if (me !== turn) throw new Halt({ message: '' });
  };
  try {
    const made = await fn(alive);
    alive();
    set({ busy: null, current: made, undo: null, view: 'estilo' });
    if (!state.open) showToast(`Estilo “${made.name}” pronto. Veja em Mídia › Estilos.`, false, { ms: 6000 });
    return made;
  } catch (e) {
    if (me === turn) {
      set({ busy: null, error: e instanceof Halt ? (e.info.message ? e.info : null) : { message: e instanceof Error ? e.message : String(e) } });
      if (!state.open && state.error) showToast(`O estilo não ficou pronto: ${state.error.message}`, true, { ms: 7000 });
    }
    return null;
  }
}

// ---------- imagens ----------
const dataUrl = (b: Blob): Promise<string> =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(r.error);
    r.readAsDataURL(b);
  });
const jpegOf = (c: OffscreenCanvas, quality: number) => c.convertToBlob({ type: 'image/jpeg', quality });
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
type Drawable = ImageBitmap | HTMLImageElement;

/** Os quadros de cada tirinha de animação, e o vão entre eles (px), como o ffmpeg monta (styles:strip). */
const STRIP_FRAMES = 6;
const STRIP_GAP = 4;

/**
 * Uma cópia pequena para guardar. Com `top`, endireita cada quadro (`cells` lado a lado) de um vídeo que está deitado
 * dentro de um arquivo em pé.
 */
async function shrink(img: ImageBitmap, side: number, top: StyleReading['top'] = 'cima', cells = 1): Promise<string> {
  const w = (img.width - STRIP_GAP * (cells - 1)) / cells;
  const lying = top === 'direita' || top === 'esquerda';
  const cw = lying ? img.height : w;
  const ch = lying ? w : img.height;
  const all = cw * cells + STRIP_GAP * (cells - 1);
  const k = Math.min(1, side / Math.max(all, ch));
  const c = new OffscreenCanvas(Math.round(all * k), Math.round(ch * k));
  const g = c.getContext('2d')!;
  for (let i = 0; i < cells; i++) {
    g.setTransform(k, 0, 0, k, (i * (cw + STRIP_GAP) + cw / 2) * k, (ch / 2) * k);
    g.rotate({ cima: 0, direita: -Math.PI / 2, esquerda: Math.PI / 2, baixo: Math.PI }[top]);
    g.drawImage(img, i * (w + STRIP_GAP), 0, w, img.height, -w / 2, -img.height / 2, w, img.height);
  }
  return dataUrl(await jpegOf(c, 0.8));
}

/** Uma folha de imagens com um rótulo em cima de cada uma. */
async function sheet(items: { img: Drawable; label: string }[], cols: number, width = 1560): Promise<Blob> {
  const GAP = 8;
  const LABEL = 26;
  const { width: iw, height: ih } = items[0].img;
  const w = Math.min(iw, Math.floor((width - GAP * (cols + 1)) / cols));
  const h = Math.round((w * ih) / iw);
  const c = new OffscreenCanvas(GAP + Math.min(cols, items.length) * (w + GAP), GAP + Math.ceil(items.length / cols) * (h + LABEL + GAP));
  const g = c.getContext('2d')!;
  g.fillStyle = '#111';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  g.font = '600 18px sans-serif';
  for (const [i, it] of items.entries()) {
    const x = GAP + (i % cols) * (w + GAP);
    const y = GAP + Math.floor(i / cols) * (h + LABEL + GAP);
    g.fillText(it.label, x + 2, y + 19);
    g.drawImage(it.img, x, y + LABEL, w, h);
  }
  return jpegOf(c, 0.86);
}

const pixels = (img: ImageBitmap): Pixels => {
  const k = Math.min(1, 240 / Math.max(img.width, img.height));
  const c = new OffscreenCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  // Sem alisar: misturar os pontos inventaria cores que não existem no vídeo.
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0, c.width, c.height);
  return g.getImageData(0, 0, c.width, c.height);
};
const sec = (t: number) => `${(Math.round(t * 10) / 10).toString().replace('.', ',')} s`;

// ---------- etapas ----------
/** Baixa o vídeo (ou o pedaço) para a pasta temporária. */
async function fetchVideo(t: Extract<Target, { kind: 'link' }>, dest: string, section: Section | null, alive: () => void): Promise<string> {
  const api = window.diretor!;
  const id = `estilo-${Date.now().toString(36)}`;
  let part = 0;
  let parts = 1;
  let off = () => {};
  const done = new Promise<Extract<DownloadEvent, { type: 'done' }>>((ok) => {
    off = api.onDownloadEvent((m) => {
      if (m.id !== id) return;
      const ev = m.ev;
      if (ev.type === 'format') parts = Math.max(1, ev.parts);
      else if (ev.type === 'progress' && ev.status === 'finished') part = Math.min(part + 1, parts - 1);
      else if (ev.type === 'progress') setStep('baixar', { state: 'doing', note: `${Math.round(overallFraction({ part, parts, downloaded: ev.downloaded, total: ev.total, fragment: ev.fragment, fragments: ev.fragments }) * 100)}%` });
      else if (ev.type === 'done') ok(ev);
    });
  });
  halt = () => void api.downloadCancel(id);
  try {
    // 720p basta para ler os textos, e baixa bem mais rápido.
    const r = await api.downloadStart({ id, url: t.url, analysisId: t.analysisId, mode: 'video', res: 720, dest, cookies: t.login ?? downloads.get().settings.cookies, site: '', section });
    if ('error' in r) throw new Halt({ message: String(r.error) });
    // Parou enquanto o download começava: o cancelar de antes não achou nada para parar.
    try {
      alive();
    } catch (e) {
      void api.downloadCancel(id);
      throw e;
    }
    const end = await done;
    alive();
    if (!end.ok) {
      void api.downloadDiscard(id);
      throw new Halt({ message: end.cancelled ? '' : (end.error ?? 'Não consegui baixar o vídeo.'), update: end.update });
    }
    return end.path;
  } finally {
    off();
    halt = null;
  }
}

/** A fala, se o modelo de voz já está no computador (ele tem 670 MB: não é baixado só por isto). */
async function listen(p: StylePiece, alive: () => void): Promise<StylePromptInput['speech']> {
  const api = window.diretor!;
  const cfg = await api.voiceConfig();
  if (!cfg.simulated && !cfg.ready) {
    setStep('fala', { state: 'skip', note: 'a voz do Diretor ainda não foi baixada' });
    return [];
  }
  setStep('fala', { state: 'doing' });
  try {
    const stt = await prepareStt();
    const got = await api.captionsAudio(p.path, p.from, p.seconds);
    alive();
    if (!got.ok) throw new Error(got.error);
    const segs = 'simulated' in stt ? [{ start: 0, end: p.seconds, text: stt.simulated }] : await stt.segments(got.pcm);
    const speech = segs.filter((s) => s.text.trim()).map((s) => ({ t: s.start ?? 0, text: s.text.trim() }));
    setStep('fala', speech.length ? { state: 'done' } : { state: 'skip', note: 'ninguém fala' });
    return speech;
  } catch (e) {
    if (e instanceof Halt) throw e;
    // Sem a fala o resto continua valendo: a IA fica sabendo que ela não foi ouvida.
    setStep('fala', { state: 'skip', note: 'não consegui ouvir' });
    return [];
  }
}

async function read(p: StylePiece, hasAudio: boolean, once: boolean, source: StyleSource, alive: () => void): Promise<Material> {
  const api = window.diretor!;
  setStep('medir', { state: 'doing' });
  const rough = await api.referenceAnalyze({ path: p.path, width: p.width, height: p.height, duration: p.seconds, hasAudio, once, ...(p.from ? { from: p.from } : {}) });
  alive();
  if ('error' in rough) throw new Halt({ message: rough.error });
  const fine = await api.stylesMeasure(p, hasAudio, rough.passages.filter((x) => x.type === 'dissolver').map((x) => x.t));
  alive();
  if ('error' in fine) throw new Halt({ message: fine.error });
  const { events } = fine;
  const a = withCuts(rough, fine, fine.onsets);
  setStep('medir', { state: 'done' });

  setStep('quadros', { state: 'doing' });
  const bitmap = (b: Uint8Array | null) => (b ? createImageBitmap(new Blob([b as BlobPart], { type: 'image/jpeg' })).catch(() => null) : null);
  const stills = async (times: number[], side: number) => {
    const list = await Promise.all((await api.stylesStills(p, times, side)).map(bitmap));
    return times.flatMap((t, i) => (list[i] ? [{ t, img: list[i]! }] : []));
  };
  const hook = await stills(hookTimes(a.analyzed), 520);
  alive();
  const design = await stills(designTimes(a, events), 900);
  alive();
  if (!design.length) throw new Halt({ message: 'Não consegui tirar os quadros deste vídeo.' });
  const tall = p.height > p.width * 1.2;
  const best = pickEvents(events, 8);
  const strips: { e: AnimEvent; img: ImageBitmap }[] = [];
  for (const e of best) {
    const from = Math.max(0, e.t - 0.08);
    const bytes = await api.stylesStrip(p, from, Math.min(p.seconds - from, e.t + e.duration - from + 0.12), STRIP_FRAMES, tall ? 300 : 250);
    alive();
    const img = await bitmap(bytes);
    if (img) strips.push({ e, img });
  }
  const cuts: { t: number; img: ImageBitmap }[] = [];
  for (const t of pickCuts(a.passages, events, tall ? 8 : 16)) {
    const from = Math.max(0, t - CUT_BEFORE);
    const img = await bitmap(await api.stylesStrip(p, from, Math.min(CUT_SPAN, p.seconds - from), CUT_FRAMES, tall ? 300 : 200));
    alive();
    if (img) cuts.push({ t, img });
  }
  const px = design.map((d) => pixels(d.img));
  const measure = measureOf(a, eventStats(events, a.analyzed), tonesOf(px));
  const jpegs: Uint8Array[] = [];
  const sheets: string[] = [];
  const add = async (b: Blob, what: string) => {
    jpegs.push(await bytesOf(b));
    sheets.push(what);
  };
  if (hook.length) await add(await sheet(hook.map((x) => ({ img: x.img, label: sec(x.t) })), 3, tall ? 1100 : 1560), 'O gancho: os 3 primeiros segundos.');
  for (let i = 0; i < design.length; i += 4) {
    const part = design.slice(i, i + 4);
    await add(await sheet(part.map((x) => ({ img: x.img, label: sec(x.t) })), tall ? 4 : 2), `O design, de ${sec(part[0].t)} a ${sec(part.at(-1)!.t)}.`);
  }
  const perSheet = tall ? 4 : 8;
  for (let i = 0; i < strips.length; i += perSheet) {
    const part = strips.slice(i, i + perSheet);
    await add(
      await sheet(part.map((x) => ({ img: x.img, label: `aos ${sec(x.e.t)}, dura ${String(Math.round(x.e.duration * 100) / 100).replace('.', ',')} s, na área x ${x.e.box[0]}% y ${x.e.box[1]}% largura ${x.e.box[2]}% altura ${x.e.box[3]}%` })), 1),
      'Animações: cada linha é uma, em 6 quadros seguidos da esquerda para a direita.',
    );
  }
  for (let i = 0; i < cuts.length; i += perSheet) {
    const part = cuts.slice(i, i + perSheet);
    await add(
      await sheet(part.map((x, j) => ({ img: x.img, label: `Corte ${i + j + 1}, aos ${sec(x.t)}` })), 1),
      `Cortes ${i + 1} a ${i + part.length}: cada linha é um, em ${CUT_FRAMES} quadros seguidos, de ${sec(CUT_BEFORE)} antes a ${sec(CUT_SPAN - CUT_BEFORE)} depois.`,
    );
  }
  // O que fica guardado: 6 quadros espalhados e as 3 animações mais fortes. Um quadro quase vazio pesa pouco em JPEG: fica
  // fora, se sobrarem outros.
  const heavy = await Promise.all(design.map(async (x) => (await shrink(x.img, 240)).length));
  const full = design.filter((_, i) => heavy[i] > Math.max(...heavy) * 0.45);
  const good = full.length >= 3 ? full : design;
  const prints = good.length <= 6 ? good : Array.from({ length: 6 }, (_, i) => good[Math.round((i * (good.length - 1)) / 5)]);
  const top = [...strips].sort((x, y) => y.e.weight - x.e.weight).slice(0, 3).sort((x, y) => x.e.t - y.e.t);
  setStep('quadros', { state: 'done', note: `${hook.length + design.length} quadros e ${strips.length} ${strips.length === 1 ? 'animação' : 'animações'}` });

  const speech = hasAudio ? await listen(p, alive) : (setStep('fala', { state: 'skip', note: 'sem som' }), []);
  alive();
  return {
    source,
    prompt: { title: source.title, seconds: a.analyzed, width: p.width, height: p.height, measured: measuredPoints(a, measure, fine), cuts: a.passages.map((x) => x.t), colors: flatColors(px), fonts: [...builtInFonts(), ...userFontList().map((f) => f.family)], speech, sheets },
    jpegs,
    measure,
    prints,
    strips: top.map((x) => ({ t: x.e.t, duration: x.e.duration, img: x.img })),
    cuts,
  };
}

const newStyleId = () => `est_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5).padEnd(3, '0')}`;

/** A IA descreve o que as medidas não alcançam, e o estilo é guardado. */
async function describe(m: Material, alive: () => void, name?: string): Promise<VideoStyle> {
  const api = window.diretor!;
  await studio.check();
  const kind = studio.get().writer;
  setStep('ia', { state: 'doing', note: studio.asking('estilos', kind) });
  const id = `estilos-ia-${Date.now().toString(36)}`;
  halt = () => void api.coverStop(id);
  const r = await studio.ask('estilos', { id, kind, instructions: STYLE_RULES, text: stylePrompt(m.prompt), jpegs: m.jpegs, long: true });
  halt = null;
  alive();
  if ('cancelled' in r) throw new Halt({ message: '' });
  if ('error' in r) throw new Halt({ message: r.error, kind, login: r.login, fix: r.fix, missing: !!r.missing, again: true });
  const got = parseReading(r.text, m.prompt);
  if (!got) throw new Halt({ message: 'A IA respondeu de um jeito que não entendi.', kind, again: true });
  await styles.refresh();
  const { bestCuts, top, ...reading } = got;
  const signature = bestCuts.flatMap((n) => m.cuts[n - 1] ?? []);
  const style: VideoStyle = {
    v: 1,
    id: newStyleId(),
    at: Date.now(),
    source: top === 'direita' || top === 'esquerda' ? { ...m.source, width: m.source.height, height: m.source.width } : m.source,
    ...reading,
    name: freeName(name?.trim() || got.name || m.source.title, state.entries.map((e) => e.name)),
    measure: m.measure,
    prints: await Promise.all(m.prints.map(async (x) => ({ t: x.t, img: await shrink(x.img, 480, top) }))),
    strips: await Promise.all(m.strips.map(async (x) => ({ t: x.t, duration: x.duration, img: await shrink(x.img, 1000, top, STRIP_FRAMES) }))),
    cuts: await Promise.all((signature.length ? signature : m.cuts.slice(0, 3)).sort((a, b) => a.t - b.t).map(async (x) => ({ t: x.t, img: await shrink(x.img, 1200, top, CUT_FRAMES) }))),
    by: r.by,
  };
  const saved = await api.stylesSave(style);
  if ('error' in saved) throw new Halt({ message: saved.error, again: true });
  setStep('ia', { state: 'done' });
  material = null;
  await styles.refresh();
  return style;
}

async function analyze(t: Target, section: Section | null, name?: string): Promise<VideoStyle | null> {
  const api = window.diretor!;
  material = null;
  return work(t.title, t.kind === 'midia' ? { baixar: { state: 'skip', note: 'já está aqui' } } : {}, async (alive) => {
    let temp: string | null = null;
    try {
      const from = section?.start ?? 0;
      const base = { kind: t.kind, title: t.title, ...(t.kind === 'link' ? { url: t.url, ...(t.channel ? { channel: t.channel } : {}) } : {}) };
      if (t.kind === 'midia') {
        const seconds = Math.min(STYLE_MAX_SECONDS, (section?.end ?? t.duration) - from);
        material = await read({ path: t.path, from, seconds, width: t.width, height: t.height }, t.hasAudio, false, { ...base, from, to: from + seconds, width: t.width, height: t.height }, alive);
      } else {
        setStep('baixar', { state: 'doing' });
        temp = await api.stylesTemp();
        const path = await fetchVideo(t, temp, section, alive);
        const info = (await api.probeMedia(path)) as { duration: number; width: number; height: number; hasAudio: boolean } | { error: string } | null;
        alive();
        if (!info || 'error' in info || !(info.width > 0)) throw new Halt({ message: 'O link baixou, mas não tem vídeo para analisar.' });
        setStep('baixar', { state: 'done' });
        const seconds = Math.min(STYLE_MAX_SECONDS, info.duration);
        material = await read({ path, from: 0, seconds, width: info.width, height: info.height }, info.hasAudio, true, { ...base, from, to: from + seconds, width: info.width, height: info.height }, alive);
      }
    } finally {
      if (temp) void api.stylesDrop(temp);
    }
    return describe(material, alive, name);
  });
}

/** Meu estilo: a IA arruma nas sete partes o que a pessoa escreveu (com `have`, só o que é novo). */
async function askOwn(said: string, have?: VideoStyle): Promise<{ got: OwnReading; by: VideoStyle['by'] } | { halt: StylesError }> {
  const api = window.diretor!;
  await studio.check();
  const kind = studio.get().writer;
  if (state.busy) setStep('ia', { state: 'doing', note: studio.asking('estilos', kind) });
  const id = `estilos-meu-${Date.now().toString(36)}`;
  halt = () => void api.coverStop(id);
  const r = await studio.ask('estilos', { id, kind, instructions: OWN_STYLE_RULES, text: ownStylePrompt(said, have), jpegs: [] });
  halt = null;
  if ('cancelled' in r) return { halt: { message: '' } };
  if ('error' in r) return { halt: { message: r.error, kind, login: r.login, fix: r.fix, missing: !!r.missing } };
  const got = parseOwnReading(r.text);
  return got ? { got, by: r.by } : { halt: { message: have ? 'A IA não achou nada novo para guardar no que você escreveu.' : 'A IA respondeu de um jeito que não entendi. Tente de novo ou comece em branco.', kind } };
}

// As antigas "Regras de estilo" do resumo do pedido (guardadas no navegador do app) viram estilos de verdade, uma vez só.
const OLD_LIBRARY = 'diretor.chat.estilos';
const OLD_RULES = 'diretor.chat.estilo';
const OLD_MOVED = 'diretor.estilos.prontos';
let moving: Promise<void> | null = null;
async function moveOldStyles(): Promise<void> {
  const api = window.diretor;
  if (!api?.stylesSave || localStorage.getItem(OLD_MOVED) === '1') return;
  const read = (key: string): unknown => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  };
  const have = new Set(((await api.stylesList().catch(() => [])) ?? []).map((e) => e.name.toLowerCase()));
  // Do último para o primeiro: a lista mostra o mais novo em cima, e a ordem de antes se mantém.
  const old = oldStyles(parseLibrary(read(OLD_LIBRARY), read(OLD_RULES))).reverse();
  let at = Date.now() - old.length;
  for (const { preset, on } of old) {
    // Já existe um com este nome (os dados do app voltaram de uma cópia, por exemplo): não duplica.
    if (have.has(preset.name.toLowerCase())) continue;
    const r = await api.stylesSave(styleFromRules({ id: newStyleId(), name: preset.name, at: at++, summary: preset.hint, rules: preset.rules, kind: preset.builtIn ? 'pronto' : 'meu', always: on }));
    if ('error' in r) return;
  }
  localStorage.setItem(OLD_MOVED, '1');
}
/**
 * A "Animação Nutshell" entra na lista uma vez só, também para quem já usa o Diretor; quem excluir não a recebe de novo. Quando
 * as regras ou as imagens dela mudam no Diretor (PAPER_EDITION), a guardada se atualiza, sem perder o que a pessoa escreveu.
 */
const PAPER_ADDED = 'diretor.estilos.recorte';
const PAPER_EDITION = '2';
async function addPaperStyle(): Promise<void> {
  const api = window.diretor;
  const had = localStorage.getItem(PAPER_ADDED);
  if (!api?.stylesSave || had === PAPER_EDITION) return;
  const have = (await api.stylesList()) ?? [];
  const prints = [PAPER_REFERENCE, ...SCENES.map((s) => PAPER_COVERS[s.id])];
  const mine = have.filter((e) => e.kit === 'recorte');
  for (const e of mine) {
    // (Uma mistura que usa o desenho dele é da pessoa: fica como está.)
    if (e.source.kind !== 'pronto') continue;
    const style = await api.stylesLoad(e.id);
    if (!style || 'error' in (await api.stylesSave(refreshPaper(style, prints)))) return;
  }
  // (Sem nenhum e com a marca: a pessoa excluiu.)
  if (!had && !mine.length) {
    const style = paperStyle(newStyleId(), Date.now(), prints);
    const r = await api.stylesSave({ ...style, name: freeName(style.name, have.map((e) => e.name)) });
    if ('error' in r) return;
  }
  localStorage.setItem(PAPER_ADDED, PAPER_EDITION);
}

/** A pessoa tirou o estilo que o pedido citava. */
let refused = false;

export const styles = {
  get: () => state,
  subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  async refresh(): Promise<void> {
    await (moving ??= moveOldStyles()
      .catch(() => undefined)
      .then(addPaperStyle)
      .catch(() => undefined));
    const entries = (await window.diretor?.stylesList().catch(() => [])) ?? [];
    const ids = new Set(entries.map((e) => e.id));
    set({ entries, loaded: true, picks: state.picks.filter((p) => ids.has(p.id)) });
  },

  // ---------- a janela ----------
  show(view?: 'novo'): void {
    initDownloads();
    set({ open: true, ...(view ? { view, error: state.busy ? state.error : null } : {}) });
    void studio.check();
    void styles.refresh().then(() => {
      if (view || state.busy || state.choosing || state.error || state.current) return;
      if (state.entries[0]) void styles.open(state.entries[0].id);
      else set({ view: 'novo' });
    });
  },
  hide: () => set({ open: false }),
  newOne: () => set({ view: 'novo', ...(state.busy ? {} : { error: null }) }),
  async open(id: string): Promise<boolean> {
    const s = await window.diretor?.stylesLoad(id);
    if (!s) {
      showToast('Não consegui abrir este estilo.', true);
      void styles.refresh();
      return false;
    }
    set({ current: s, undo: null, view: 'estilo' });
    return true;
  },

  // ---------- criar ----------
  /** Lê o link. Até 3 minutos, já analisa; maior, a janela pede o pedaço. */
  async addLink(link: string, o: { name?: string; section?: Section } = {}): Promise<VideoStyle | null> {
    const api = window.diretor;
    const url = normalizeUrl(link);
    if (state.busy || !api) return null;
    if (!url) {
      set({ error: { message: 'Isso não parece um link. Copie o endereço do vídeo (no app: Compartilhar, Copiar link) e cole aqui.' }, view: 'novo' });
      return null;
    }
    initDownloads();
    const me = ++turn;
    set({ busy: { since: Date.now(), title: url, steps: { baixar: { state: 'doing', note: 'lendo o link' }, medir: WAIT, quadros: WAIT, fala: WAIT, ia: WAIT } }, error: null, choosing: null, view: 'novo' });
    const r = await api.downloadAnalyze(url, downloads.get().settings.cookies);
    if (me !== turn) return null;
    if ('error' in r) {
      set({ busy: null, error: { message: r.error, update: r.update } });
      return null;
    }
    if (r.info.isLive) {
      set({ busy: null, error: { message: 'Este vídeo ainda está ao vivo. Espere a transmissão terminar.' } });
      return null;
    }
    const t: Target = { kind: 'link', url, title: r.info.title, channel: r.info.uploader ?? undefined, duration: r.info.duration, analysisId: r.analysisId, login: r.login ?? null, thumb: r.thumb };
    if (!o.section && (t.duration ?? 0) > STYLE_MAX_SECONDS + 5) {
      set({ busy: null, choosing: t });
      return null;
    }
    return analyze(t, o.section ?? null, o.name);
  },
  /** Um vídeo que já está na Mídia (ele só é lido, nunca apagado). */
  async addMedia(m: MediaItem, o: { name?: string; section?: Section } = {}): Promise<VideoStyle | null> {
    if (state.busy) {
      showToast('Já estou analisando um vídeo. Espere terminar.', true);
      return null;
    }
    const t: Target = { kind: 'midia', path: m.path, title: m.name.replace(/\.[a-z0-9]{2,4}$/i, ''), duration: m.duration, width: m.width, height: m.height, hasAudio: m.hasAudio };
    if (!o.section && m.duration > STYLE_MAX_SECONDS + 5) {
      set({ choosing: t, error: null, view: 'novo' });
      return null;
    }
    return analyze(t, o.section ?? null, o.name);
  },
  /** O pedaço escolhido na janela. Devolve o que está errado, se estiver. */
  choosePiece(from: string, to: string): string | null {
    const t = state.choosing;
    if (!t) return null;
    const s = sectionFrom(from, to, t.duration);
    if ('error' in s) return s.error;
    const sec = s.section ?? { start: 0, end: t.duration ?? STYLE_MAX_SECONDS };
    if (sec.end - sec.start > STYLE_MAX_SECONDS + 0.5) return `Escolha até ${STYLE_MAX_SECONDS / 60} minutos.`;
    void analyze(t, sec);
    return null;
  },
  cancelPiece: () => set({ choosing: null }),
  /** Só a descrição da IA, com o que já foi lido do vídeo. */
  again(): Promise<VideoStyle | null> {
    const m = material;
    if (!m || state.busy) return Promise.resolve(null);
    const done: StepState = { state: 'done' };
    return work(m.source.title, { baixar: done, medir: done, quadros: done, fala: done }, (alive) => describe(m, alive));
  },
  stop(): void {
    turn++;
    halt?.();
    halt = null;
    set({ busy: null });
  },
  clearError: () => set({ error: null }),

  // ---------- meu estilo ----------
  /** Um estilo escrito pela própria pessoa: a IA arruma o texto nas sete partes. Sem texto, fica em branco para ela escrever. */
  async addOwn(said: string, name = OWN_STYLE_NAME): Promise<VideoStyle | null> {
    const api = window.diretor;
    if (!api || state.busy) return null;
    const make = async (fill?: { got: OwnReading; by: VideoStyle['by'] }) => {
      await styles.refresh();
      const style = ownStyle(newStyleId(), freeName(name.trim() || OWN_STYLE_NAME, state.entries.map((e) => e.name)), Date.now());
      if (fill) (addToOwn(style, fill.got), (style.by = fill.by));
      const saved = await api.stylesSave(style);
      if ('error' in saved) throw new Halt({ message: saved.error });
      await styles.refresh();
      return style;
    };
    if (!said.trim()) {
      const made = await make().catch((e) => (showToast(e instanceof Error ? e.message : String(e), true), null));
      if (made) set({ current: made, undo: null, view: 'estilo', error: null });
      return made;
    }
    const skip: StepState = { state: 'skip' };
    return work(name.trim() || OWN_STYLE_NAME, { baixar: skip, medir: skip, quadros: skip, fala: skip }, async (alive) => {
      const r = await askOwn(said);
      alive();
      if ('halt' in r) throw new Halt(r.halt);
      return make(r);
    }, true);
  },
  /** Contar mais no estilo próprio aberto: a IA guarda só o que é novo. Devolve quantas coisas entraram (null: não deu). */
  async tellMore(said: string): Promise<number | null> {
    const cur = state.current;
    if (!cur || cur.source.kind !== 'meu' || state.telling || !said.trim()) return null;
    set({ telling: true });
    try {
      const r = await askOwn(said, cur);
      if ('halt' in r) {
        if (r.halt.message) showToast(r.halt.message, true, { ms: 7000 });
        return null;
      }
      // A pessoa pode ter aberto outro estilo enquanto a IA respondia: o que chegou entra no estilo certo.
      if (state.current?.id === cur.id) {
        let added = 0;
        await styles.edit((s) => (added = addToOwn(s, r.got)));
        return added;
      }
      const other = await window.diretor!.stylesLoad(cur.id);
      if (!other) return null;
      const added = addToOwn(other, r.got);
      await styles.write(other);
      return added;
    } finally {
      set({ telling: false });
    }
  },

  // ---------- vídeo novo ----------
  /** O estilo aberto já vem (ou não) marcado quando a pessoa pede um vídeo novo. */
  setAlways: (on: boolean): Promise<void> => styles.edit((s) => void (on ? (s.always = true) : delete s.always)),
  /** Pedido de vídeo novo sem estilo escolhido: marca os "de sempre". Devolve se há estilo guardado para oferecer. */
  async preset(): Promise<boolean> {
    await styles.refresh();
    if (!state.picks.length) set({ picks: presetPicks(state.entries), asking: [] });
    return state.entries.some((e) => e.blocks.length > 0);
  },

  // ---------- mudar ----------
  /** Muda o estilo aberto e grava. `note`: o que dizer no aviso, com o Desfazer ao lado do nome. */
  async edit(change: (s: VideoStyle) => void): Promise<void> {
    const before = state.current;
    if (!before) return;
    const next = structuredClone(before);
    change(next);
    set({ current: next, undo: before });
    await styles.write(next);
  },
  async undo(): Promise<void> {
    const back = state.undo;
    if (!back) return;
    set({ current: back, undo: null });
    await styles.write(back);
  },
  async write(s: VideoStyle): Promise<void> {
    const r = await window.diretor!.stylesSave(s);
    if ('error' in r) showToast(r.error, true);
    await styles.refresh();
  },
  async rename(id: string, name: string): Promise<void> {
    const n = name.trim();
    if (!n) return;
    if (state.current?.id !== id && !(await styles.open(id))) return;
    if (n === state.current!.name) return;
    await styles.edit((s) => (s.name = freeName(n, state.entries.filter((e) => e.id !== id).map((e) => e.name))));
  },
  /** Vai para a Lixeira. Os vídeos feitos com ele não mudam: o estilo só foi lido na hora de editar. */
  async remove(id: string): Promise<boolean> {
    const r = await window.diretor!.stylesDelete(id);
    if ('error' in r) {
      showToast(r.error, true);
      return false;
    }
    if (state.current?.id === id) set({ current: null, undo: null });
    await styles.refresh();
    if (!state.current) {
      if (state.entries[0]) await styles.open(state.entries[0].id);
      else set({ view: 'novo' });
    }
    return true;
  },

  // ---------- usar ----------
  toggle: (id: string, block: BlockId, on: boolean) => set({ picks: togglePick(state.picks, id, block, on) }),
  /** Liga ou desliga todas as partes de um estilo. */
  toggleAll(id: string, on: boolean): void {
    const e = state.entries.find((x) => x.id === id);
    let picks = state.picks;
    for (const b of e?.blocks ?? []) picks = togglePick(picks, id, b, on);
    set({ picks });
  },
  clearPicks(): void {
    // Tirou o estilo que o pedido citava: na hora de mandar, não oferece de novo.
    refused = state.asking.length > 0;
    set({ picks: [], asking: [] });
  },
  /** Mostra (ou esconde) as caixinhas das partes, na caixa do chat. */
  askParts: (on: boolean) => set({ asking: on ? state.picks.map((p) => p.id) : [] }),
  label(): string {
    return picksLabel(state.picks.flatMap((p) => {
      const e = state.entries.find((x) => x.id === p.id);
      return e ? [{ name: e.name, blocks: p.blocks, all: e.blocks.every((b) => p.blocks.includes(b)) }] : [];
    }));
  },
  /**
   * Antes de mandar um pedido: se ele cita um estilo pelo nome e ainda não há nada escolhido, escolhe. `true`: as partes
   * ficaram na caixa para a pessoa conferir, e o pedido ainda não vai.
   */
  notice(message: string): boolean {
    const skip = refused || state.asking.length > 0;
    refused = false;
    if (state.picks.length || skip) {
      set({ asking: [] });
      return false;
    }
    const m = mentionedStyles(message, state.entries);
    if (!m) return false;
    set({ picks: m.picks, asking: m.sure ? [] : m.picks.map((p) => p.id) });
    return !m.sure;
  },
  /** O que vai junto do pedido (o texto para a IA e uma folha com os quadros). O escolhido vale para um pedido só. */
  async take(o: { image: boolean }): Promise<{ text: string; image: ChatImage | null; label: string } | null> {
    const label = styles.label();
    const parts = await styles.parts();
    set({ picks: [], asking: [] });
    if (!parts.length) return null;
    return { text: styleRequest(parts), image: o.image ? await styles.imageFor(parts) : null, label };
  },
  async parts(): Promise<{ style: VideoStyle; blocks: BlockId[] }[]> {
    const list = await Promise.all(state.picks.map(async (p) => ({ style: await window.diretor!.stylesLoad(p.id), blocks: p.blocks })));
    return list.flatMap((x) => (x.style ? [{ style: x.style, blocks: x.blocks }] : []));
  },
  /** Os quadros guardados, numa folha só: os do design e, com Animações, as tirinhas. null: as partes não pedem imagem. */
  async imageFor(parts: { style: VideoStyle; blocks: BlockId[] }[]): Promise<ChatImage | null> {
    const items: { img: HTMLImageElement; label: string }[] = [];
    const rows: Blob[] = [];
    const open = async (src: string) => {
      // A página não deixa buscar data: por fetch; a imagem abre direto.
      const img = new Image();
      img.src = src;
      await img.decode();
      return img;
    };
    for (const p of parts) {
      if (p.blocks.some((b) => b === 'design' || b === 'cor' || b === 'textos')) for (const [i, x] of p.style.prints.entries()) {
        const img = await open(x.img);
        // A imagem de referência da Animação Nutshell vai sozinha e grande: é com ela que a IA compara o traço do que fez.
        if (p.style.kit && !i && p.style.prints.length > 1) rows.push(await sheet([{ img, label: `${p.style.name} · imagem de referência: o traço, as cores e a luz são estes` }], 1, 1100));
        else items.push({ img, label: p.style.kit ? `${p.style.name} · cena` : `${p.style.name} · ${sec(x.t)}` });
      }
    }
    if (items.length) rows.push(await sheet(items, Math.min(items.length, 6), 1560));
    const strips = await Promise.all(parts.filter((p) => p.blocks.includes('animacoes')).flatMap((p) => p.style.strips.map(async (x) => ({ img: await open(x.img), label: `${p.style.name} · animação de ${Math.round(x.duration * 100) / 100} s` }))));
    const cuts = await Promise.all(parts.filter((p) => p.blocks.includes('cortes')).flatMap((p) => p.style.cuts.map(async (x) => ({ img: await open(x.img), label: `${p.style.name} · corte em ${CUT_FRAMES} quadros` }))));
    if (strips.length || cuts.length) rows.push(await sheet([...strips, ...cuts], 1, 1100));
    if (!rows.length) return null;
    const imgs = await Promise.all(rows.map((b) => createImageBitmap(b)));
    const c = new OffscreenCanvas(Math.max(...imgs.map((i) => i.width)), imgs.reduce((h, i) => h + i.height, 0));
    const g = c.getContext('2d')!;
    let y = 0;
    for (const i of imgs) {
      g.drawImage(i, 0, y);
      y += i.height;
    }
    const url = await dataUrl(await jpegOf(c, 0.85));
    return { url, mime: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
  },
  /** O que está escolhido vira um estilo novo. */
  async saveMix(): Promise<VideoStyle | null> {
    const parts = await styles.parts();
    if (parts.length < 2) return null;
    const mix = mixStyles(parts, newStyleId(), freeName(parts.map((p) => p.style.name).join(' + '), state.entries.map((e) => e.name)), Date.now());
    const r = await window.diretor!.stylesSave(mix);
    if ('error' in r) {
      showToast(r.error, true);
      return null;
    }
    set({ picks: [{ id: mix.id, blocks: filledBlocks(mix) }] });
    await styles.refresh();
    set({ current: mix, undo: null, view: 'estilo' });
    return mix;
  },
};

export const useStyles = () => useSyncExternalStore(styles.subscribe, styles.get);
