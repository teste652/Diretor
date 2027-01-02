// Estado da página Mídia e Baixar: o link em análise, a fila de downloads e o baixador (yt-dlp).
// Fica fora dos componentes: os downloads continuam (e a barra mostra o andamento) em qualquer tela.
import { useSyncExternalStore } from 'react';
import {
  choiceLabel,
  type CookieBrowser,
  COOKIE_BROWSERS,
  type DownloadChoice,
  type DownloadMode,
  clockText,
  humanEta,
  humanSize,
  normalizeUrl,
  overallFraction,
  processingLabel,
  type Section,
  sectionFrom,
  sectionLabel,
  stalledSeconds,
  type VideoInfo,
} from '../core/download';
import type { MomentPart } from '../core/momentCuts';
import type { DownloadEvent, ToolStatus } from '../main/downloader';
import { addVideoPart, importPaths } from './MediaPanel';
import { cutInMoments } from './momentMarks';
import { pages } from './pages';
import { session } from './store';
import { showToast } from './ui';

/** Quantos downloads ao mesmo tempo (os outros esperam na fila). */
export const MAX_PARALLEL = 3;

export type DlStatus = 'queued' | 'starting' | 'downloading' | 'processing' | 'done' | 'error' | 'cancelled';

export type DlItem = {
  id: string;
  url: string;
  analysisId: string | null;
  title: string;
  site: string;
  thumb: string | null;
  mode: DownloadMode;
  res: number | null;
  qualityLabel: string;
  /** Só este pedaço do vídeo (null: o vídeo inteiro). */
  section: Section | null;
  /** As resoluções que o vídeo tem (da análise): as opções para baixar de novo em outra qualidade. */
  resolutions: number[];
  dest: string;
  cookies: CookieBrowser | null;
  addToProject: boolean;
  status: DlStatus;
  fraction: number;
  part: number;
  parts: number;
  downloaded: number | null;
  total: number | null;
  speed: number | null;
  eta: number | null;
  step: string | null;
  /** Quando o download andou pela última vez (bytes novos, outra parte, outra etapa): para ver se travou. */
  movedAt: number;
  /** Parado pelo botão "Trocar qualidade": a lista pede a qualidade nova. */
  switching: boolean;
  path: string | null;
  error: string | null;
  update: boolean;
  /** O erro deixou guardado o que já foi baixado: "Tentar de novo" continua de onde parou. */
  kept: boolean;
  /** Já está na mídia do projeto. */
  added: boolean;
  /** Entrando no projeto agora (logo depois de terminar). */
  adding: boolean;
  /** Por que não entrou sozinho no projeto (o botão "Pôr no projeto" aparece). */
  addNote: string | null;
  /** Veio da tela Melhores momentos: a sobra (s) antes e depois do trecho e quanto ele dura, para entrar no projeto já cortado. */
  moment?: { key: string; pad: number; length: number };
  /** Também de lá, mas o vídeo inteiro: os trechos em que ele é cortado quando chega (null: vem sem cortes). */
  whole?: { videoId: string; parts: MomentPart[] | null };
};

export type Analysis = {
  url: string;
  loading: boolean;
  info: VideoInfo | null;
  thumb: string | null;
  analysisId: string | null;
  error: string | null;
  update: boolean;
  /** O vídeo pediu conta (restrição de idade, Instagram) e abriu com o login deste navegador: só ele baixa com login. */
  login?: CookieBrowser | null;
};

export type DlSettings = { dest: string; mode: DownloadMode; addToProject: boolean; cookies: CookieBrowser | null };

/** "Quanto baixar" do vídeo analisado: inteiro ou só um pedaço (o texto das caixas "Do" e "até"). */
export type Piece = { on: boolean; from: string; to: string };

type State = {
  items: DlItem[];
  analysis: Analysis | null;
  tool: (ToolStatus & { error?: string | null }) | null;
  settings: DlSettings;
  /** Qualidade escolhida no seletor (lado menor do vídeo; null = a melhor). */
  res: number | null;
  piece: Piece;
};

const SETTINGS_KEY = 'diretor.baixar';

function loadSettings(): DlSettings {
  const base: DlSettings = { dest: '', mode: 'video', addToProject: true, cookies: null };
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    if (!s || typeof s !== 'object') return base;
    return {
      dest: typeof s.dest === 'string' ? s.dest : '',
      mode: s.mode === 'audio' ? 'audio' : 'video',
      addToProject: s.addToProject !== false,
      cookies: (COOKIE_BROWSERS as readonly unknown[]).includes(s.cookies) ? s.cookies : null,
    };
  } catch {
    return base;
  }
}

const NO_PIECE: Piece = { on: false, from: '', to: '' };

let state: State = { items: [], analysis: null, tool: null, settings: loadSettings(), res: null, piece: NO_PIECE };
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  for (const fn of listeners) fn();
}

function patchItem(id: string, patch: Partial<DlItem>) {
  set({ items: state.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) });
}

export const downloads = {
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function useDownloads(): State {
  return useSyncExternalStore(downloads.subscribe, downloads.get);
}

export function updateSettings(patch: Partial<DlSettings>) {
  const settings = { ...state.settings, ...patch };
  set({ settings });
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* sem armazenamento: vale até fechar */
  }
}

export function setQuality(res: number | null) {
  set({ res });
}

/**
 * Muda o "Quanto baixar". Ligando o pedaço pela primeira vez, as caixas começam no vídeo inteiro (link
 * direto não diz quanto dura: o "até" fica vazio para a pessoa escrever).
 */
export function setPiece(patch: Partial<Piece>) {
  const dur = state.analysis?.info?.duration ?? null;
  const piece = { ...state.piece, ...patch };
  if (piece.on && !piece.from && !piece.to) Object.assign(piece, { from: clockText(0), to: dur ? clockText(Math.ceil(dur)) : '' });
  set({ piece });
}

/** O pedaço escolhido agora para o vídeo analisado (null: o vídeo inteiro), ou o erro. */
export function currentSection(): { section: Section | null } | { error: string } {
  const { piece, analysis } = state;
  if (!piece.on || !analysis?.info || analysis.info.isLive) return { section: null };
  return sectionFrom(piece.from, piece.to, analysis.info.duration);
}

const ACTIVE: DlStatus[] = ['starting', 'downloading', 'processing'];
export const isActive = (it: DlItem) => ACTIVE.includes(it.status);
export const activeCount = () => state.items.filter(isActive).length;
/** Downloads que ainda vão acontecer ou estão acontecendo (para avisar antes de fechar). */
export const pendingCount = () => state.items.filter((it) => isActive(it) || it.status === 'queued').length;

// ---------- baixador ----------
let started = false;
/** Liga os avisos do processo principal e lê o estado do baixador (uma vez). */
export function initDownloads(): void {
  const api = window.diretor;
  if (started || !api) return;
  started = true;
  api.onDownloadTool((tool) => set({ tool: { ...tool, error: state.tool?.error ?? null } }));
  api.onDownloadEvent(({ id, ev }) => onEvent(id, ev));
  void api.downloadStatus().then(
    (s) => {
      const { defaultDir, ...tool } = s;
      set({ tool: { ...tool, error: null } });
      if (!state.settings.dest && defaultDir) updateSettings({ dest: defaultDir });
    },
    () => undefined,
  );
}

export async function updateTool(): Promise<void> {
  const api = window.diretor;
  if (!api) return;
  set({ tool: state.tool ? { ...state.tool, error: null } : state.tool });
  const r = await api.downloadUpdate();
  if ('error' in r) set({ tool: state.tool ? { ...state.tool, error: r.error } : { installed: false, version: null, busy: null, error: r.error } });
  else set({ tool: state.tool ? { ...state.tool, version: r.version, error: null, installed: true } : state.tool });
}

// ---------- análise ----------
let analysisSeq = 0;

export async function analyze(text: string): Promise<void> {
  const api = window.diretor;
  if (!api) return;
  const url = normalizeUrl(text);
  if (!url) {
    set({ analysis: { url: text.trim(), loading: false, info: null, thumb: null, analysisId: null, error: 'Isso não parece um link. Copie o endereço do vídeo (no app: Compartilhar → Copiar link) e cole aqui.', update: false } });
    return;
  }
  const seq = ++analysisSeq;
  set({ analysis: { url, loading: true, info: null, thumb: null, analysisId: null, error: null, update: false }, res: null, piece: NO_PIECE });
  const r = await api.downloadAnalyze(url, state.settings.cookies);
  // Um link novo foi colado enquanto este era lido: o resultado antigo não serve mais.
  if (seq !== analysisSeq) return;
  if ('error' in r) {
    set({ analysis: { url, loading: false, info: null, thumb: null, analysisId: null, error: r.error, update: !!r.update } });
    return;
  }
  set({ analysis: { url, loading: false, info: r.info, thumb: r.thumb, analysisId: r.analysisId, error: null, update: false, login: r.login ?? null }, res: null });
}

export function clearAnalysis() {
  analysisSeq++;
  set({ analysis: null, res: null, piece: NO_PIECE });
}

// ---------- fila ----------
let idSeq = 0;
const newId = () => `dl${Date.now().toString(36)}${(++idSeq).toString(36)}`;

/** Um item novo na fila, com o andamento zerado. */
function newItem(o: Pick<DlItem, 'url' | 'analysisId' | 'title' | 'site' | 'thumb' | 'mode' | 'res' | 'section' | 'resolutions' | 'cookies' | 'addToProject' | 'moment' | 'whole'>): DlItem {
  return {
    ...o,
    id: newId(),
    qualityLabel: itemLabel(o.mode, o.res, o.section),
    dest: state.settings.dest,
    status: 'queued',
    fraction: 0,
    part: 0,
    parts: 1,
    downloaded: null,
    total: null,
    speed: null,
    eta: null,
    step: null,
    movedAt: Date.now(),
    switching: false,
    path: null,
    error: null,
    update: false,
    kept: false,
    added: false,
    adding: false,
    addNote: null,
  };
}

/** Folga baixada antes e depois de um trecho dos Melhores momentos, para dar para esticar o corte na edição. */
const MOMENT_PAD = 2;
export const momentSection = (start: number, end: number, duration: number): Section => ({ start: Math.max(0, start - MOMENT_PAD), end: Math.min(duration, end + MOMENT_PAD) });

/** Baixa um trecho da tela Melhores momentos e põe na Mídia do projeto aberto. Devolve o item da fila. */
export function enqueueMoment(o: { key: string; url: string; analysisId: string | null; title: string; thumb: string | null; start: number; end: number; duration: number; login: CookieBrowser | null }): string {
  const section = momentSection(o.start, o.end, o.duration);
  const item = newItem({
    url: o.url,
    analysisId: o.analysisId,
    title: o.title,
    site: 'Youtube',
    thumb: o.thumb,
    mode: 'video',
    // Vídeo curto sai em Full HD: acima disso só pesa mais para baixar e editar.
    res: 1080,
    section,
    resolutions: [],
    cookies: o.login ?? state.settings.cookies,
    addToProject: true,
    moment: { key: o.key, pad: o.start - section.start, length: o.end - o.start },
  });
  set({ items: [item, ...state.items] });
  pump();
  return item.id;
}

/** Baixa o vídeo inteiro da tela Melhores momentos, já cortado nos trechos quando a pessoa quer (`parts`). */
export function enqueueWhole(o: { url: string; videoId: string; analysisId: string | null; title: string; thumb: string | null; login: CookieBrowser | null; parts: MomentPart[] | null }): string {
  const item = newItem({
    url: o.url,
    analysisId: o.analysisId,
    title: o.title,
    site: 'Youtube',
    thumb: o.thumb,
    mode: 'video',
    res: 1080,
    section: null,
    resolutions: [],
    cookies: o.login ?? state.settings.cookies,
    addToProject: true,
    whole: { videoId: o.videoId, parts: o.parts },
  });
  set({ items: [item, ...state.items] });
  pump();
  return item.id;
}

/** Baixa o vídeo de um link (ou só o som dele) e espera chegar: projeto novo pedido no celular, música pedida à IA. Não entra no projeto aberto. */
export async function fetchLink(text: string, onPercent: (n: number) => void, quit: () => void, mode: DownloadMode = 'video'): Promise<{ path: string; title: string } | { error: string }> {
  const url = normalizeUrl(text);
  if (!url) return { error: 'não parece um link de vídeo.' };
  const r = await window.diretor!.downloadAnalyze(url, state.settings.cookies);
  if ('error' in r) return { error: r.error };
  const item = newItem({ url, analysisId: r.analysisId, title: r.info.title, site: r.info.site, thumb: r.thumb, mode, res: mode === 'video' ? 1080 : null, section: null, resolutions: r.info.resolutions, cookies: r.login ?? state.settings.cookies, addToProject: false });
  set({ items: [item, ...state.items] });
  pump();
  try {
    for (;;) {
      await new Promise((ok) => setTimeout(ok, 500));
      quit();
      const it = state.items.find((x) => x.id === item.id);
      if (!it || it.status === 'cancelled') return { error: 'o download foi cancelado no notebook.' };
      if (it.status === 'error') return { error: it.error ?? 'não deu para baixar.' };
      if (it.status === 'done' && it.path) return { path: it.path, title: it.title };
      onPercent(Math.round(it.fraction * 100));
    }
  } catch (e) {
    void cancel(item.id);
    throw e;
  }
}

export const setWholeParts = (id: string, parts: MomentPart[] | null) => patchItem(id, { whole: { ...state.items.find((x) => x.id === id)!.whole!, parts } });

/** Põe o vídeo analisado na fila com as opções da tela. */
export function enqueueCurrent(): string | null {
  const a = state.analysis;
  if (!a?.info || a.loading) return null;
  const { settings } = state;
  const sec = currentSection();
  if ('error' in sec) return null;
  const section = sec.section;
  const res = settings.mode === 'video' ? state.res : null;
  const item = newItem({
    url: a.url,
    analysisId: a.analysisId,
    title: a.info.title,
    site: a.info.site,
    thumb: a.thumb,
    mode: settings.mode,
    res,
    section,
    resolutions: a.info.resolutions,
    cookies: a.login ?? settings.cookies,
    addToProject: settings.mode === 'video' && settings.addToProject,
  });
  set({ items: [item, ...state.items] });
  pump();
  return item.id;
}

/** Começa os que estão na fila, até MAX_PARALLEL ao mesmo tempo (o mais antigo primeiro). */
function pump() {
  const api = window.diretor;
  if (!api) return;
  let free = MAX_PARALLEL - activeCount();
  const queued = state.items.filter((it) => it.status === 'queued').reverse();
  for (const it of queued) {
    if (free <= 0) break;
    free--;
    patchItem(it.id, { status: 'starting', error: null, movedAt: Date.now() });
    void api
      .downloadStart({ id: it.id, url: it.url, analysisId: it.analysisId, mode: it.mode, res: it.res, dest: it.dest, cookies: it.cookies, site: it.site, section: it.section })
      .then(
        (r) => {
          if ('error' in r) {
            patchItem(it.id, { status: 'error', error: r.error });
            pump();
          }
        },
        (e) => {
          patchItem(it.id, { status: 'error', error: e instanceof Error ? e.message : String(e) });
          pump();
        },
      );
  }
}

function onEvent(id: string, ev: DownloadEvent) {
  const it = state.items.find((x) => x.id === id);
  if (!it) return;
  switch (ev.type) {
    case 'started':
      return patchItem(id, { status: 'downloading', movedAt: Date.now() });
    case 'format':
      return patchItem(id, { parts: ev.parts, movedAt: Date.now() });
    case 'progress': {
      if (ev.status === 'finished') {
        const part = Math.min(it.part + 1, Math.max(0, it.parts - 1));
        // Última parte terminada: o que vem agora é juntar e salvar.
        const last = it.part >= it.parts - 1;
        return patchItem(id, { part: last ? it.part : part, fraction: last ? 1 : overallFraction({ part, parts: it.parts, downloaded: 0, total: 1 }), speed: null, eta: null, movedAt: Date.now() });
      }
      const fraction = overallFraction({ part: it.part, parts: it.parts, downloaded: ev.downloaded, total: ev.total, fragment: ev.fragment, fragments: ev.fragments });
      // O yt-dlp continua mandando a mesma linha enquanto espera um site parado: só bytes novos contam como andar.
      const moved = (ev.downloaded ?? 0) > (it.downloaded ?? 0) || fraction > it.fraction;
      return patchItem(id, {
        status: 'downloading',
        downloaded: ev.downloaded,
        total: ev.total,
        speed: ev.speed,
        eta: ev.eta,
        fraction,
        ...(moved ? { movedAt: Date.now() } : {}),
      });
    }
    case 'processing':
      return patchItem(id, { status: 'processing', step: processingLabel(ev.step), fraction: 1, movedAt: Date.now() });
    case 'error':
      // A mensagem final (em português) vem no "done"; esta é só a linha crua do yt-dlp.
      return;
    case 'done': {
      if (ev.ok) {
        patchItem(id, { status: 'done', path: ev.path, fraction: 1, speed: null, eta: null, step: null, adding: it.addToProject && it.mode === 'video' });
        if (it.addToProject) void addToProject(id);
      } else if (ev.cancelled) patchItem(id, { status: 'cancelled', speed: null, eta: null });
      else patchItem(id, { status: 'error', error: ev.error ?? 'Não consegui baixar o vídeo.', update: !!ev.update, kept: !!ev.kept, speed: null, eta: null });
      pump();
      return;
    }
  }
}

export async function cancel(id: string): Promise<void> {
  const it = state.items.find((x) => x.id === id);
  if (!it) return;
  if (it.status === 'queued') return patchItem(id, { status: 'cancelled' });
  if (isActive(it)) await window.diretor?.downloadCancel(id);
}

/**
 * "Trocar qualidade" num download em andamento (ou travado): para o download (os pedaços somem) e o
 * item fica na lista pedindo a qualidade nova, sem precisar colar o link de novo.
 */
export async function switchQuality(id: string): Promise<void> {
  const it = state.items.find((x) => x.id === id);
  if (!it || !(isActive(it) || it.status === 'queued')) return;
  patchItem(id, { switching: true });
  await cancel(id);
}

/** Há quantos segundos um download em andamento está parado (0 se está andando). */
export function stalledFor(it: DlItem, now = Date.now()): number {
  // "Começando" não conta: o baixador pode estar se atualizando (uma vez por dia), e a tela mostra isso.
  return stalledSeconds({ downloading: it.status === 'downloading', movedAt: it.movedAt, hasData: (it.downloaded ?? 0) > 0 }, now);
}

/**
 * Baixa de novo (depois de um erro, de cancelar ou de trocar a qualidade), no mesmo item da lista. Com
 * `choice`, em outra qualidade (ou só o áudio). O link é lido de novo: se o erro veio de endereços que o
 * site parou de aceitar, a nova leitura traz endereços novos.
 */
export function retry(id: string, choice?: DownloadChoice) {
  const it = state.items.find((x) => x.id === id);
  if (!it || (it.status !== 'error' && it.status !== 'cancelled')) return;
  const mode = choice?.mode ?? it.mode;
  const res = mode === 'video' ? (choice ? choice.res : it.res) : null;
  // Do MP3 para o vídeo, vale a opção da tela de pôr na mídia do projeto.
  const addToProject = mode === 'video' && (it.mode === 'video' ? it.addToProject : state.settings.addToProject);
  patchItem(id, {
    mode,
    res,
    qualityLabel: itemLabel(mode, res, it.section),
    addToProject,
    analysisId: null,
    status: 'queued',
    switching: false,
    error: null,
    update: false,
    kept: false,
    fraction: 0,
    part: 0,
    parts: 1,
    downloaded: null,
    total: null,
    speed: null,
    eta: null,
    step: null,
    addNote: null,
    movedAt: Date.now(),
  });
  pump();
}

export function remove(id: string) {
  const it = state.items.find((x) => x.id === id);
  if (!it || isActive(it)) return;
  if (it.kept) void window.diretor?.downloadDiscard(id);
  set({ items: state.items.filter((x) => x.id !== id) });
}

export function clearFinished() {
  for (const it of state.items) if (it.kept && it.status === 'error') void window.diretor?.downloadDiscard(it.id);
  set({ items: state.items.filter((x) => isActive(x) || x.status === 'queued') });
}

/**
 * Põe o vídeo baixado na mídia do projeto. Num projeto sem vídeo ele também entra na linha do tempo
 * (e o projeto pega o formato dele); com vídeo, fica só na mídia, para a pessoa usar quando quiser.
 */
export async function addToProject(id: string): Promise<void> {
  const it = state.items.find((x) => x.id === id);
  if (!it?.path || it.mode !== 'video') return;
  if (session.project.media.some((m) => m.path === it.path)) return patchItem(id, { added: true, adding: false, addNote: null });
  patchItem(id, { adding: true });
  const ok = it.moment ? await addMomentFile(it.path, it.moment) : await importPaths([it.path], { timeline: 'ifEmpty' });
  const parts = it.whole?.parts;
  const media = ok && parts && session.project.media.find((m) => m.path === it.path);
  if (media) {
    if (session.project.clips.some((c) => c.kind === 'video' && c.mediaId === media.id)) cutInMoments(media, parts);
    else showToast('O vídeo inteiro está na Mídia. Para pôr na linha do tempo já cortado: Melhores momentos › Cortar nos trechos.');
  }
  patchItem(id, ok ? { added: true, adding: false, addNote: null } : { adding: false, addNote: 'Não consegui pôr no projeto. Tente "Pôr no projeto" de novo.' });
}

/** O trecho entra na Mídia com a folga; num projeto sem vídeo, também na linha do tempo, já no corte certo. */
async function addMomentFile(path: string, m: NonNullable<DlItem['moment']>): Promise<boolean> {
  if (!(await importPaths([path], { timeline: 'never' }))) return false;
  const media = session.project.media.find((x) => x.path === path);
  if (!media) return false;
  if (session.project.clips.some((c) => c.kind === 'video')) return true;
  // Quem está escolhendo trechos continua onde está: pôr na linha do tempo leva ao Editar.
  const at = pages.get();
  const ok = await addVideoPart(media, m.pad, m.pad + m.length);
  pages.set(at);
  return ok;
}

/** O que a lista mostra ao lado de "Vídeo MP4": a qualidade e, se for, o pedaço. */
function itemLabel(mode: DownloadMode, res: number | null, section: Section | null): string {
  const base = choiceLabel({ mode, res });
  return section ? `${base} · ${sectionLabel(section)}` : base;
}

/** O texto da linha de andamento de um download. */
export function statusText(it: DlItem): string {
  switch (it.status) {
    case 'queued':
      return 'Na fila (começa quando um dos downloads terminar)';
    case 'starting':
      return 'Começando…';
    case 'downloading': {
      const what = it.parts > 1 ? `${it.part === 0 ? 'Vídeo' : 'Áudio'} (${it.part + 1} de ${it.parts})` : 'Baixando';
      const pct = `${Math.floor(it.fraction * 100)}%`;
      const size = it.total ? `${humanSize(it.downloaded)} de ${humanSize(it.total)}` : it.downloaded ? humanSize(it.downloaded) : '';
      const speed = it.speed ? `${humanSize(it.speed)}/s` : '';
      const eta = it.eta ? `faltam ${humanEta(it.eta)}` : '';
      return [what, pct, size, speed, eta].filter(Boolean).join(' · ');
    }
    case 'processing':
      return it.step ?? 'Processando…';
    case 'done':
      if (it.adding) return 'Pondo no projeto…';
      return it.path ? `Pronto · ${it.path}` : 'Pronto';
    case 'error':
      return it.error ?? 'Não consegui baixar o vídeo.';
    case 'cancelled':
      return it.switching ? 'Parado para trocar a qualidade: escolha a nova e clique em baixar de novo.' : 'Cancelado';
  }
}
