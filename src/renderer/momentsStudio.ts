// O trabalho da tela Melhores momentos: ler o vídeo, pedir os trechos à IA, tirar os prints e levar um trecho ao projeto.
// Fica fora da tela para continuar quando a pessoa troca de aba, e é o mesmo que o Claude de fora comanda pelo conector.
import { youtubeId } from '../core/cover';
import { clockText, type CookieBrowser, normalizeUrl, sectionFileTag } from '../core/download';
import {
  DEFAULT_LENGTH,
  editRequest,
  LENGTHS,
  LOOK_RULES,
  looksPrompt,
  MOMENT_RULES,
  type ClipOrder,
  inOrder,
  type MomentClip,
  type MomentComment,
  momentsPrompt,
  type MomentsReport,
  type MomentsSaved,
  parseMoments,
  printTimes,
  type PromptInput,
  type Storyboard,
  type SubChoice,
  tileAt,
  withLooks,
  type Word,
  closeWords,
  spread,
} from '../core/moments';
import type { MediaItem } from '../core/model';
import { momentCutOps, type MomentPart } from '../core/momentCuts';
import type { AiKind } from '../main/assistant';
import type { AnsweredBy } from '../shared/aiModels';
import type { MomentsEntry, MomentsFail } from '../main/moments';
import { chat } from './chat';
import { studio } from './coverStudio';
import { addToProject, downloads, type DlItem, enqueueMoment, enqueueWhole, initDownloads, momentSection, retry, setWholeParts } from './downloads';
import { addVideo } from './MediaPanel';
import { cutInMoments, goToMoment, numberMoments } from './momentMarks';
import { pages } from './pages';
import { outside } from './outside';
import { projects } from './projects';
import { session } from './store';
import { showToast } from './ui';
import { prepareStt } from './voice';

export type MomentStep = 'ler' | 'fala' | 'comentarios' | 'escolher' | 'prints';
export type StepState = { state: 'wait' | 'doing' | 'done' | 'skip'; note?: string };
export interface MomentsError {
  message: string;
  kind?: AiKind;
  login?: boolean;
  fix?: 'git' | 'update_codex';
  missing?: boolean;
  update?: boolean;
}
export interface MomentsState {
  /** O link sendo lido (ou da análise aberta). */
  url: string;
  busy: { since: number; steps: Record<MomentStep, StepState> } | null;
  error: MomentsError | null;
  report: MomentsReport | null;
  /** O vídeo não tem legenda no YouTube: falta ouvir o som aqui para a IA escolher. */
  needsListening: boolean;
  maxLength: number;
  wish: string;
  /** A caixinha "Já cortar nos trechos". */
  cutWhole: boolean;
  recent: MomentsEntry[];
  /** A ordem escolhida: os números dos trechos seguem ela na tela, nas etiquetas e para o Claude. */
  order: ClipOrder;
}

const LENGTH_KEY = 'diretor.momentos.tamanho';
const ORDER_KEY = 'diretor.momentos.ordem';
const CUT_KEY = 'diretor.momentos.cortar';
const savedLength = Number(localStorage.getItem(LENGTH_KEY));
let state: MomentsState = {
  url: '',
  busy: null,
  error: null,
  report: null,
  needsListening: false,
  maxLength: LENGTHS.some((l) => l.s === savedLength) ? savedLength : DEFAULT_LENGTH,
  wish: '',
  cutWhole: localStorage.getItem(CUT_KEY) !== 'nao',
  recent: [],
  order: localStorage.getItem(ORDER_KEY) === 'video' ? 'video' : 'melhor',
};
/** O que não precisa estar na tela: a fala inteira, os comentários, as miniaturas e o que o baixador guardou. */
let data: { words: Word[]; comments: MomentComment[]; board: Storyboard | null; analysisId: string | null; login: CookieBrowser | null; subs: SubChoice | null } = { words: [], comments: [], board: null, analysisId: null, login: null, subs: null };

const listeners = new Set<() => void>();
const set = (patch: Partial<MomentsState>) => {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
};
const setStep = (step: MomentStep, s: StepState) => state.busy && set({ busy: { ...state.busy, steps: { ...state.busy.steps, [step]: s } } });
const setReport = (patch: Partial<MomentsReport>) => state.report && set({ report: { ...state.report, ...patch } });

/** Cada análise tem um número: parar ou começar outra troca o número, e a antiga não mexe mais na tela. */
let turn = 0;
let running: string[] = [];
const runId = (what: string) => {
  const id = `momentos-${what}-${Date.now().toString(36)}`;
  running.push(id);
  return id;
};
const steps = (o: Partial<Record<MomentStep, StepState>> = {}): Record<MomentStep, StepState> => ({ ler: { state: 'wait' }, fala: { state: 'wait' }, comentarios: { state: 'wait' }, escolher: { state: 'wait' }, prints: { state: 'wait' }, ...o });

class Halt extends Error {
  constructor(readonly info: MomentsError) {
    super(info.message);
  }
}
/** O resultado bom de uma chamada; erro ou cancelamento param a análise. */
function must<T extends object>(r: T | MomentsFail): T {
  if ('error' in r) throw new Halt({ message: r.error as string, update: (r as { update?: boolean }).update });
  if ('cancelled' in r) throw new Halt({ message: '' });
  return r as T;
}

/** Roda uma etapa da análise com o erro virando aviso na tela. Só a análise mais nova mexe no estado. */
async function work(first: Record<MomentStep, StepState>, fn: (alive: () => void) => Promise<void>): Promise<boolean> {
  if (!window.diretor) return false;
  const me = ++turn;
  running = [];
  set({ busy: { since: Date.now(), steps: first }, error: null });
  const alive = () => {
    if (me !== turn) throw new Halt({ message: '' });
  };
  try {
    await fn(alive);
    alive();
    set({ busy: null });
    return true;
  } catch (e) {
    if (me === turn) set({ busy: null, error: e instanceof Halt ? (e.info.message ? e.info : null) : { message: e instanceof Error ? e.message : String(e) } });
    return false;
  }
}

const save = async () => {
  if (!state.report) return;
  const s: MomentsSaved = { report: state.report, words: data.words, comments: data.comments, board: data.board };
  const r = await window.diretor!.momentsSave(s);
  if ('error' in r) showToast(r.error, true);
  void moments.refresh();
};

const input = (r: MomentsReport): PromptInput => ({ title: r.title, channel: r.channel, duration: r.duration, maxLength: r.maxLength, wish: r.wish, heat: r.heat, chapters: r.chapters, words: data.words, comments: data.comments });

async function ask(kind: AiKind, instructions: string, text: string, jpeg?: Uint8Array): Promise<{ text: string; by: AnsweredBy }> {
  const r = await studio.ask('momentos', { id: runId('ia'), kind, instructions, text, jpeg, long: true });
  if ('cancelled' in r) throw new Halt({ message: '' });
  if ('error' in r) throw new Halt({ message: r.error, kind, login: r.login, fix: r.fix, missing: !!r.missing });
  return r;
}

/** A IA escolhe os trechos; depois os prints deles, e a IA olha os prints para dizer como enquadrar. */
async function choose(alive: () => void): Promise<void> {
  await studio.check();
  const kind = studio.get().writer;
  setStep('escolher', { state: 'doing', note: studio.asking('momentos', kind) });
  setReport({ maxLength: state.maxLength, wish: state.wish.trim(), at: Date.now() });
  const o = input(state.report!);
  const answer = await ask(kind, MOMENT_RULES, momentsPrompt(o));
  const got = parseMoments(answer.text, o);
  alive();
  if (!got) throw new Halt({ message: 'A IA respondeu de um jeito que não entendi. Clique em “Escolher de novo”.', kind });
  if (!got.clips.length) throw new Halt({ message: 'A IA não achou um trecho que funcione sozinho neste tamanho. Tente um tamanho maior ou escreva o que você procura.', kind });
  setReport({ clips: got.clips, audience: got.audience, by: answer.by });
  setStep('escolher', { state: 'done', note: `${got.clips.length} ${got.clips.length === 1 ? 'trecho' : 'trechos'}` });
  if (!data.board) setStep('prints', { state: 'skip', note: 'sem miniaturas' });
  else {
    setStep('prints', { state: 'doing' });
    const clips = await withPrints(got.clips, data.board, alive);
    setReport({ clips });
    if (clips.some((c) => c.prints.length)) {
      // Os trechos já estão na tela: se esta parte falhar, eles continuam valendo.
      const looks = await contactSheet(clips)
        .then((sheet) => ask(kind, LOOK_RULES, looksPrompt(state.report!.title, clips), sheet))
        .then((r) => r.text)
        .catch((e) => {
          if (e instanceof Halt && !e.info.message) throw e;
          return '';
        });
      alive();
      setReport({ clips: withLooks(clips, looks) });
    }
    setStep('prints', { state: 'done' });
  }
  await save();
}

async function withPrints(clips: MomentClip[], board: Storyboard, alive: () => void): Promise<MomentClip[]> {
  const sheets = new Map<number, Promise<ImageBitmap | null>>();
  const sheet = (i: number) => {
    if (!sheets.has(i))
      sheets.set(
        i,
        window.diretor!.momentsSheet(board.sheets[i]).then((b) => (b ? createImageBitmap(new Blob([b as BlobPart])).catch(() => null) : null)),
      );
    return sheets.get(i)!;
  };
  const out: MomentClip[] = [];
  for (const c of clips) {
    const prints: string[] = [];
    for (const t of printTimes(c)) {
      const at = tileAt(board, t);
      const img = await sheet(at.sheet);
      alive();
      if (!img) continue;
      const canvas = new OffscreenCanvas(board.width, board.height);
      canvas.getContext('2d')!.drawImage(img, at.x, at.y, board.width, board.height, 0, 0, board.width, board.height);
      const url = await dataUrl(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 }));
      // Trecho menor que o intervalo das miniaturas: o mesmo print não aparece duas vezes.
      if (!prints.includes(url)) prints.push(url);
    }
    out.push({ ...c, prints });
  }
  return out;
}

const dataUrl = (b: Blob): Promise<string> =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(r.error);
    r.readAsDataURL(b);
  });

/** A folha que a IA vê: uma linha por trecho, com o número. */
async function contactSheet(clips: MomentClip[]): Promise<Uint8Array> {
  const W = 320;
  const H = 180;
  const canvas = new OffscreenCanvas(60 + W * 3 + 16, clips.length * (H + 8) + 8);
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#111';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.font = '700 34px sans-serif';
  g.textBaseline = 'middle';
  for (const [i, c] of clips.entries()) {
    const y = 8 + i * (H + 8);
    g.fillStyle = '#fff';
    g.fillText(String(i + 1), 16, y + H / 2);
    for (const [k, p] of c.prints.entries()) {
      // A página não deixa buscar data: por fetch; a imagem abre direto.
      const img = new Image();
      img.src = p;
      await img.decode();
      const s = Math.min(W / img.width, H / img.height);
      g.drawImage(img, 60 + k * (W + 8) + (W - img.width * s) / 2, y + (H - img.height * s) / 2, img.width * s, img.height * s);
    }
  }
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer());
}

/** Ouve o som em pedaços de 5 minutos com o motor de voz do Diretor. */
const LISTEN_CHUNK = 300;

const partsOf = (r: MomentsReport): MomentPart[] => inOrder(r.clips, state.order).map(({ c, n }) => ({ n, start: c.start, end: c.end, title: c.title }));

export const moments = {
  get: () => state,
  subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  async refresh(): Promise<void> {
    set({ recent: (await window.diretor?.momentsList().catch(() => [])) ?? [] });
  },
  setLength(maxLength: number) {
    localStorage.setItem(LENGTH_KEY, String(maxLength));
    set({ maxLength });
  },
  setOrder(order: ClipOrder) {
    localStorage.setItem(ORDER_KEY, order);
    set({ order });
    // O vídeo inteiro já cortado no projeto aberto acompanha (clicar na ordem que já está escolhida também acerta).
    const r = state.report;
    const media = r && projects.isOpen() ? moments.wholeOf(r) : null;
    if (r && media) numberMoments(media, partsOf(r));
  },
  setWish: (wish: string) => set({ wish: wish.slice(0, 300) }),
  clearError: () => set({ error: null }),
  stop() {
    turn++;
    for (const id of running) void (window.diretor?.momentsStop(id), window.diretor?.coverStop(id));
    running = [];
    set({ busy: null });
  },

  /** `from`: quem pediu. O Claude de fora fica sabendo do que a pessoa analisou na tela. */
  async analyze(link: string, from: 'tela' | 'ia' = 'tela'): Promise<boolean> {
    const api = window.diretor;
    const url = normalizeUrl(link);
    if (!api || !url || !youtubeId(url)) {
      set({ error: { message: 'Cole o link de um vídeo do YouTube.' } });
      return false;
    }
    if (state.busy) return false;
    initDownloads();
    const cookies = downloads.get().settings.cookies;
    set({ url, report: null, needsListening: false });
    const ok = await work(steps({ ler: { state: 'doing' } }), async (alive) => {
      const v = must(await api.momentsRead({ url, cookies }));
      alive();
      data = { words: [], comments: [], board: v.board, analysisId: v.analysisId, login: v.login, subs: v.subs };
      set({
        report: { id: v.id, url: `https://www.youtube.com/watch?v=${v.id}`, title: v.title, channel: v.channel, duration: v.duration, thumb: v.thumb, bytes: v.bytes, stats: v.stats, heat: v.heat, chapters: v.chapters, speech: null, commentCount: null, clips: [], audience: null, maxLength: state.maxLength, wish: state.wish, at: Date.now() },
      });
      setStep('ler', { state: 'done', note: v.heat ? undefined : 'sem o gráfico de mais revistos' });
      const speech = async () => {
        if (!v.subs || !v.analysisId) return setStep('fala', { state: 'skip', note: 'sem legenda no YouTube' });
        setStep('fala', { state: 'doing' });
        const r = must(await api.momentsSpeech({ id: runId('fala'), analysisId: v.analysisId }));
        alive();
        data.words = r.words;
        if (r.words.length) setReport({ speech: 'youtube' });
        setStep('fala', r.words.length ? { state: 'done', note: 'legenda do YouTube' } : { state: 'skip', note: 'sem legenda no YouTube' });
      };
      const comments = async () => {
        setStep('comentarios', { state: 'doing' });
        const r = await api.momentsComments({ id: runId('comentarios'), url, login: v.login, duration: v.duration });
        alive();
        // Sem comentários a análise continua: a tela e a IA ficam sabendo que eles não vieram.
        if (!('comments' in r) || !r.comments) return setStep('comentarios', { state: 'skip', note: 'cancelled' in r || 'error' in r ? 'não consegui ler' : 'desligados neste vídeo' });
        data.comments = r.comments;
        setReport({ commentCount: r.comments.length });
        setStep('comentarios', { state: 'done', note: `${r.comments.length} lidos` });
      };
      await Promise.all([speech(), comments()]);
      if (!data.words.length) {
        set({ needsListening: true });
        return;
      }
      await choose(alive);
    });
    if (ok && from === 'tela' && state.report?.clips.length) {
      const r = state.report;
      outside.tell('message', `Aviso (não é um pedido): o usuário analisou na tela Melhores momentos do Diretor o vídeo "${r.title}" (${r.url}) e saíram ${r.clips.length} trechos. Quando ele falar desse vídeo, leia com get_moments.`);
    }
    return ok;
  },

  /** Sem legenda no YouTube: baixa só o som e ouve aqui no computador. */
  listen(): Promise<boolean> {
    const api = window.diretor!;
    const r = state.report;
    const done: StepState = { state: 'done' };
    if (!r || !data.analysisId) {
      set({ error: { message: 'Leia o vídeo de novo para eu ouvir o som dele.' } });
      return Promise.resolve(false);
    }
    const analysisId = data.analysisId;
    return work(steps({ ler: done, comentarios: r.commentCount === null ? { state: 'skip' } : done, fala: { state: 'doing', note: 'baixando o som' } }), async (alive) => {
      const { path } = must(await api.momentsAudio({ id: runId('som'), analysisId }));
      try {
        alive();
        const stt = await prepareStt();
        const words: Word[] = [];
        for (let from = 0; from < r.duration; from += LISTEN_CHUNK) {
          setStep('fala', { state: 'doing', note: `ouvindo ${clockText(from)} de ${clockText(r.duration)}` });
          const len = Math.min(LISTEN_CHUNK, r.duration - from);
          const got = await api.captionsAudio(path, from, len);
          alive();
          if (!got.ok) throw new Halt({ message: got.error });
          const segs = 'simulated' in stt ? [{ start: 0, end: len, text: stt.simulated }] : await stt.segments(got.pcm);
          alive();
          for (const s of segs) if (s.text.trim()) words.push(...spread(s.text, from + (s.start ?? 0), from + (s.end ?? (s.start ?? 0) + 3)));
        }
        if (!words.length) throw new Halt({ message: 'Não ouvi fala neste vídeo.' });
        data.words = closeWords(words);
      } finally {
        void api.momentsDrop(path);
      }
      set({ needsListening: false });
      setReport({ speech: 'computador' });
      setStep('fala', { state: 'done', note: 'ouvida aqui' });
      await choose(alive);
    });
  },

  /** Outros trechos do mesmo vídeo, sem ler tudo de novo (outro tamanho ou outro pedido). */
  again(): Promise<boolean> {
    const done: StepState = { state: 'done' };
    if (!state.report || !data.words.length || state.busy) return Promise.resolve(false);
    return work(steps({ ler: done, fala: done, comentarios: state.report.commentCount === null ? { state: 'skip' } : done }), choose);
  },

  async open(id: string): Promise<boolean> {
    if (state.busy) return false;
    const s = await window.diretor?.momentsLoad(id);
    if (!s) {
      showToast('Não consegui abrir esta análise.', true);
      return false;
    }
    data = { words: s.words, comments: s.comments, board: s.board, analysisId: null, login: null, subs: null };
    set({ url: s.report.url, report: s.report, error: null, needsListening: false, wish: s.report.wish });
    return true;
  },
  async remove(id: string): Promise<void> {
    await window.diretor?.momentsDelete(id);
    if (state.report?.id === id && !state.busy) set({ report: null, url: '' });
    void moments.refresh();
  },
  close: () => void (state.busy || set({ report: null, url: '', error: null, needsListening: false })),

  // ---------- levar para o projeto ----------
  key: (r: MomentsReport, c: Pick<MomentClip, 'start' | 'end'>) => `${r.id}:${c.start}:${c.end}`,
  /** O download deste trecho, se já foi pedido (o mais novo). */
  itemOf(r: MomentsReport, c: Pick<MomentClip, 'start' | 'end'>): DlItem | null {
    const key = moments.key(r, c);
    return downloads.get().items.find((i) => i.moment?.key === key) ?? null;
  },
  /**
   * A mídia do projeto aberto com este trecho. A lista de downloads some quando o Diretor fecha: depois disso, vale o
   * nome do arquivo, que leva o id do vídeo e o pedaço.
   */
  mediaOf(r: MomentsReport, c: Pick<MomentClip, 'start' | 'end'>): { mediaId: string; from: number; duration: number } | null {
    const it = moments.itemOf(r, c);
    const sec = momentSection(c.start, c.end, r.duration);
    const tag = `[${r.id}] (pedaço ${sectionFileTag(sec)})`;
    const m = session.project.media.find((x) => (it?.path ? x.path === it.path : x.path.includes(tag)));
    return m ? { mediaId: m.id, from: c.start - sec.start, duration: c.end - c.start } : null;
  },
  bring(c: MomentClip): string | null {
    const r = state.report;
    if (!r || !projects.isOpen()) return null;
    const old = moments.itemOf(r, c);
    if (old && (old.status === 'error' || old.status === 'cancelled')) {
      retry(old.id);
      return old.id;
    }
    // Já baixado ou baixando (a não ser que o projeto aberto seja outro, que ainda não tem o arquivo).
    if (old && (old.status !== 'done' || old.adding || moments.mediaOf(r, c))) return old.id;
    return enqueueMoment({ key: moments.key(r, c), url: r.url, analysisId: data.analysisId, title: c.title, thumb: c.prints[0] ?? r.thumb, start: c.start, end: c.end, duration: r.duration, login: data.login });
  },

  /** O download do vídeo inteiro, se já foi pedido (o mais novo). */
  wholeItem: (r: MomentsReport): DlItem | null => downloads.get().items.find((i) => i.whole?.videoId === r.id) ?? null,
  /** O vídeo inteiro na Mídia do projeto aberto (o que foi baixado pela tela Mídia e Baixar também vale). */
  wholeOf: (r: MomentsReport): MediaItem | null => session.project.media.find((m) => m.width > 0 && m.path.includes(`[${r.id}]`) && !m.path.includes(`[${r.id}] (`)) ?? null,
  /** Já cortar o vídeo inteiro nos trechos quando ele chega (a caixinha do Levar para o projeto; lembra a última escolha). */
  setCutWhole(cutWhole: boolean) {
    localStorage.setItem(CUT_KEY, cutWhole ? 'sim' : 'nao');
    set({ cutWhole });
  },
  /** Baixa o vídeo inteiro para o projeto (o que já foi baixado para outro só entra neste, sem baixar de novo). */
  bringWhole(cut = state.cutWhole): void {
    const r = state.report;
    if (!r || !projects.isOpen() || moments.wholeOf(r)) return;
    const old = moments.wholeItem(r);
    if (old && (['queued', 'starting', 'downloading', 'processing'].includes(old.status) || old.adding)) return;
    const parts = cut ? partsOf(r) : null;
    if (old) setWholeParts(old.id, parts);
    if (old && (old.status === 'error' || old.status === 'cancelled')) return retry(old.id);
    if (old?.path && !old.addNote) return void addToProject(old.id);
    enqueueWhole({ url: r.url, videoId: r.id, analysisId: data.analysisId, title: r.title, thumb: r.thumb, login: data.login, parts });
  },
  /** O vídeo inteiro que está no projeto, cortado nos trechos da tela. Só na Mídia: entra antes no fim da linha do tempo. */
  async cutWhole(): Promise<boolean> {
    const r = state.report;
    const media = r && moments.wholeOf(r);
    if (!r || !media) return false;
    const loads = session.loads;
    const inLine = () => session.project.clips.some((c) => c.kind === 'video' && c.mediaId === media.id);
    if (!inLine()) await addVideo(media);
    if (session.loads !== loads || !inLine()) return false;
    return cutInMoments(media, partsOf(r));
  },
  /** Cada trecho já está cortado na linha do tempo. */
  isCut(r: MomentsReport): boolean {
    const media = moments.wholeOf(r);
    const c = media && momentCutOps(session.project, media.id, partsOf(r));
    return !!c && c.found > 0 && !c.ops.length;
  },
  show(c: MomentClip): void {
    const media = state.report && moments.wholeOf(state.report);
    if (media) goToMoment(media, c);
  },

  /** Leva o trecho e, quando ele chega, manda o pedido de edição ao Claude escolhido no canto do chat. */
  async edit(c: MomentClip): Promise<void> {
    const r = state.report;
    if (!r) return;
    const away = outside.goesOutside();
    if (!away && !chat.get().cli.claude) return showToast('Instale o Claude primeiro (no chat, à direita).', true);
    const loads = session.loads;
    // Com o vídeo inteiro já no projeto, não baixa o trecho outra vez.
    const whole = moments.mediaOf(r, c) ? null : moments.wholeOf(r);
    if (!whole && !moments.bring(c)) return;
    const file = whole ? { mediaId: whole.id, from: c.start, duration: c.end - c.start, whole: true } : await arrived(r, c);
    if (!file) return;
    if (session.loads !== loads) return showToast('Outro projeto foi aberto: o trecho está na lista de Mídia e Baixar.', true);
    const n = inOrder(r.clips, state.order).find((x) => x.c.start === c.start && x.c.end === c.end)?.n ?? 1;
    const text = editRequest(r, c, n, file);
    const shown = `Editar o trecho “${c.title}” como vídeo curto`;
    if (away) outside.tell('message', text, {}, shown);
    else if (!(await chat.send('claude', text, [], shown))) return showToast('O Claude ainda está respondendo. O trecho já está na Mídia: peça a edição quando ele terminar.', true);
    if (pages.get() === 'momentos') pages.set('editar');
    showToast(away ? 'Trecho na Mídia. O pedido foi para o Claude Desktop.' : 'Trecho na Mídia. O Claude começou a edição.');
  },
};

/** Espera o trecho entrar na Mídia (null: deu erro, foi cancelado ou saiu da lista; a tela mostra o motivo). */
export function arrived(r: MomentsReport, c: Pick<MomentClip, 'start' | 'end'>): Promise<{ mediaId: string; from: number; duration: number } | null> {
  return new Promise((done) => {
    let off = () => {};
    const look = (): boolean => {
      const got = moments.mediaOf(r, c);
      const it = moments.itemOf(r, c);
      if (!got && it && it.status !== 'error' && it.status !== 'cancelled' && !(it.status === 'done' && !it.adding && it.addNote)) return false;
      if (got && it?.adding) return false;
      off();
      done(got);
      return true;
    };
    if (!look()) off = downloads.subscribe(() => void look());
  });
}
