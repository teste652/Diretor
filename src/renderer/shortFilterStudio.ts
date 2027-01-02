// O trabalho do Filtro de Vídeos Curtos: pegar o vídeo (o projeto aberto, um arquivo da Mídia ou um link), medir os fatos
// (quadros, textos, cortes, tempos, fala), pedir as notas à IA, fechar o veredito por conta e guardar a avaliação com a
// versão do filtro. Fica fora da janela para continuar com ela fechada, e é o mesmo que a IA comanda pelo conector
// (check_short_video, get_short_checks). O vídeo baixado ou exportado só para avaliar fica numa pasta temporária e é apagado.
import { useSyncExternalStore } from 'react';
import { type CookieBrowser, normalizeUrl, overallFraction } from '../core/download';
import { AUDIO_BITRATE, draftFormat, hasAudio as projectHasAudio, videoBitrate } from '../core/exportSettings';
import { type MediaItem, type Project, projectDuration } from '../core/model';
import { coveredTexts } from '../core/safeArea';
import {
  answerQuestion,
  aroundChange,
  buildEvaluation,
  builtInSpec,
  type CreatorAnswer,
  type Evaluation,
  type EvaluationEntry,
  FILTER_MAX_SECONDS,
  filterInstructions,
  filterPrompt,
  filterRequest,
  type FilterSpec,
  firstChanges,
  type MeasuredFacts,
  newEvaluationId,
  parseAnswer,
  parseFilterSpec,
  parsePostResult,
  type PostResult,
  preJudge,
  type PreJudged,
  profileMedian,
  restTimes,
  retryNote,
  secText,
  type SheetNote,
  type SpeechWarning,
  startTimes,
  versionCompare,
} from '../core/shortFilter';
import { STT_RATE, speechSpans } from '../core/autoCaptions';
import { combineReadings } from '../core/shortFilterReadings';
import { preJudgeScript, scriptFacts, type ScriptLine, scriptLines, scriptPrompt, timeScript } from '../core/shortScript';
import { type CutPoint, cutsWithoutPause, soundCuts, speechWarnings } from '../core/speechWarnings';
import { withCuts } from '../core/styleMeasure';
import type { DownloadEvent } from '../main/downloader';
import type { FilterTimes } from '../main/shortFilter';
import type { StylePiece } from '../main/styles';
import { timelineAudio } from './autoCaptions';
import type { AiKind } from '../shared/aiModels';
import { studio } from './coverStudio';
import { downloads, initDownloads } from './downloads';
import { exporterBusy, exportProject } from './exporter';
import { session } from './store';
import { showToast } from './ui';
import { prepareStt } from './voice';

export type FilterStep = 'preparar' | 'medir' | 'quadros' | 'fala' | 'ia';
export type StepState = { state: 'wait' | 'doing' | 'done' | 'skip'; note?: string };
export interface FilterError {
  message: string;
  kind?: AiKind;
  login?: boolean;
  fix?: 'git' | 'update_codex';
  missing?: boolean;
  update?: boolean;
  /** O vídeo já foi medido: dá para pedir só as notas de novo. */
  again?: boolean;
}

/** O que o criador informa (tudo opcional): para quem é o vídeo, o objetivo e o formato pretendido. */
export interface FilterForm {
  publico: string;
  objetivo: string;
  formato: string;
}

/** De onde vem o vídeo a avaliar. */
export type FilterTarget = { kind: 'projeto' } | { kind: 'midia'; media: MediaItem } | { kind: 'link'; url: string } | { kind: 'roteiro'; linhas: ScriptLine[]; titulo: string };

interface FilterState {
  open: boolean;
  view: 'nova' | 'avaliacao';
  entries: EvaluationEntry[];
  loaded: boolean;
  current: Evaluation | null;
  /** Os critérios em uso, e de onde vieram: os que vêm com o Diretor ou o arquivo que a pessoa trocou. */
  spec: FilterSpec;
  specFrom: 'diretor' | 'arquivo';
  /** O arquivo trocado não está valendo (está errado ou é mais antigo): por quê. */
  specNote: string | null;
  /** Os avisos do arquivo trocado que está valendo (um texto cortado, um fato que este Diretor não mede). */
  specWarnings: string[];
  /** A voz do Diretor (para ouvir a fala): null enquanto não se sabe. */
  voice: { ready: boolean; downloading: boolean } | null;
  form: FilterForm;
  /** A janela foi aberta por um vídeo da Mídia: ele já vem escolhido (o id dele). */
  preset: string | null;
  /** A janela foi aberta pela tela Roteiro: o roteiro já vem escrito. */
  script: { text: string; title: string } | null;
  busy: { since: number; title: string; steps: Record<FilterStep, StepState> } | null;
  error: FilterError | null;
}

const FORM_KEY = 'diretor.filtro.entrada';
function savedForm(): FilterForm {
  try {
    const v = JSON.parse(localStorage.getItem(FORM_KEY) ?? 'null') as Partial<FilterForm> | null;
    return { publico: String(v?.publico ?? '').slice(0, 300), objetivo: String(v?.objetivo ?? '').slice(0, 120), formato: '' };
  } catch {
    return { publico: '', objetivo: '', formato: '' };
  }
}

let state: FilterState = { open: false, view: 'nova', entries: [], loaded: false, current: null, spec: builtInSpec(), specFrom: 'diretor', specNote: null, specWarnings: [], voice: null, form: savedForm(), preset: null, script: null, busy: null, error: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<FilterState>) => {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
};

const WAIT: StepState = { state: 'wait' };
const DONE: StepState = { state: 'done' };
const setStep = (step: FilterStep, s: StepState) => state.busy && set({ busy: { ...state.busy, steps: { ...state.busy.steps, [step]: s } } });

class Halt extends Error {
  constructor(readonly info: FilterError) {
    super(info.message);
  }
}

/** Cada avaliação tem um número: parar ou começar outra troca o número, e a antiga não mexe mais na tela. */
let turn = 0;
/** Como parar o que está rodando agora (a exportação, o download ou a pergunta à IA). */
let halt: (() => void) | null = null;
/** O que foi medido do último vídeo: se a IA falhar, as notas são pedidas de novo sem medir outra vez. */
let material: Material | null = null;
/** Quantas leituras a avaliação em andamento pede e as que já ficaram prontas: se a IA falhar no meio, "tentar de novo" continua dali. */
let pending: { readings: number; done: Evaluation[] } = { readings: 1, done: [] };
/** O que foi medido da última avaliação pronta com uma leitura só: dá para conferir com mais leituras sem medir outra vez. */
let confirmable: { m: Material; id: string } | null = null;
/** Com quantas leituras a IA confere um vídeo: em cada critério vale a nota que se repetiu. */
export const CONFIRM_READINGS = 3;

interface Material {
  spec: FilterSpec;
  title: string;
  url?: string;
  facts: MeasuredFacts;
  pre: PreJudged;
  text: string;
  jpegs: Uint8Array[];
  prints: { s: number; img: string }[];
  warnings: SpeechWarning[];
}

async function work(title: string, first: Partial<Record<FilterStep, StepState>>, fn: (alive: () => void) => Promise<Evaluation>): Promise<Evaluation | null> {
  const me = ++turn;
  halt = null;
  set({ busy: { since: Date.now(), title, steps: { preparar: WAIT, medir: WAIT, quadros: WAIT, fala: WAIT, ia: WAIT, ...first } }, error: null, view: 'nova' });
  const alive = () => {
    if (me !== turn) throw new Halt({ message: '' });
  };
  try {
    const made = await fn(alive);
    alive();
    set({ busy: null, current: made, view: 'avaliacao' });
    if (!state.open) showToast(`Avaliação de “${made.titulo}” pronta: ${made.veredito_nome}. Veja em Exportar › Avaliar antes de postar.`, false, { ms: 7000 });
    return made;
  } catch (e) {
    if (me === turn) {
      set({ busy: null, error: e instanceof Halt ? (e.info.message ? e.info : null) : { message: e instanceof Error ? e.message : String(e) } });
      if (!state.open && state.error) showToast(`A avaliação não ficou pronta: ${state.error.message}`, true, { ms: 7000 });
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

/** Uma cópia pequena para guardar com a avaliação. */
async function shrink(img: ImageBitmap, side: number): Promise<string> {
  const k = Math.min(1, side / Math.max(img.width, img.height));
  const c = new OffscreenCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return dataUrl(await jpegOf(c, 0.8));
}

/** Uma folha de quadros com um rótulo em cima de cada um. */
async function sheet(items: { img: ImageBitmap; label: string }[], cols: number, width = 1560): Promise<Blob> {
  const GAP = 8;
  const LABEL = 28;
  const { width: iw, height: ih } = items[0].img;
  const w = Math.min(iw, Math.floor((width - GAP * (cols + 1)) / cols));
  const h = Math.round((w * ih) / iw);
  const c = new OffscreenCanvas(GAP + Math.min(cols, items.length) * (w + GAP), GAP + Math.ceil(items.length / cols) * (h + LABEL + GAP));
  const g = c.getContext('2d')!;
  g.fillStyle = '#111';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  g.font = '600 19px sans-serif';
  for (const [i, it] of items.entries()) {
    const x = GAP + (i % cols) * (w + GAP);
    const y = GAP + Math.floor(i / cols) * (h + LABEL + GAP);
    g.fillText(it.label, x + 2, y + 20, w - 4);
    g.drawImage(it.img, x, y + LABEL, w, h);
  }
  return jpegOf(c, 0.86);
}

// ---------- etapas ----------
type LinkInfo = { url: string; title: string; duration: number | null; analysisId: string | null; login: CookieBrowser | null };

/** Baixa o vídeo do link para a pasta temporária. */
async function fetchVideo(t: LinkInfo, dest: string, alive: () => void): Promise<string> {
  const api = window.diretor!;
  const id = `filtro-${Date.now().toString(36)}`;
  let part = 0;
  let parts = 1;
  let off = () => {};
  const done = new Promise<Extract<DownloadEvent, { type: 'done' }>>((ok) => {
    off = api.onDownloadEvent((m) => {
      if (m.id !== id) return;
      const ev = m.ev;
      if (ev.type === 'format') parts = Math.max(1, ev.parts);
      else if (ev.type === 'progress' && ev.status === 'finished') part = Math.min(part + 1, parts - 1);
      else if (ev.type === 'progress') setStep('preparar', { state: 'doing', note: `baixando, ${Math.round(overallFraction({ part, parts, downloaded: ev.downloaded, total: ev.total, fragment: ev.fragment, fragments: ev.fragments }) * 100)}%` });
      else if (ev.type === 'done') ok(ev);
    });
  });
  halt = () => void api.downloadCancel(id);
  try {
    // 720p basta para ler os textos, e baixa bem mais rápido.
    const r = await api.downloadStart({ id, url: t.url, analysisId: t.analysisId, mode: 'video', res: 720, dest, cookies: t.login ?? downloads.get().settings.cookies, site: '', section: null });
    if ('error' in r) throw new Halt({ message: String(r.error) });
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

/** O projeto como está gravado, num arquivo pequeno só para avaliar (a mesma imagem e o mesmo som da exportação). */
async function renderProject(p: Project, dest: string, alive: () => void): Promise<string> {
  if (exporterBusy() === 'export') throw new Halt({ message: 'Há uma exportação em andamento. Espere ela terminar e avalie de novo.' });
  const fmt = draftFormat(p.settings);
  const signal = { cancelled: false };
  halt = () => void (signal.cancelled = true);
  const out = `${dest}${dest.includes('\\') ? '\\' : '/'}avaliar.mp4`;
  try {
    const r = await exportProject(structuredClone(p), {
      outPath: out,
      signal,
      output: { ...fmt, videoBitrate: videoBitrate(fmt.width, fmt.height, fmt.fps, 'media'), audioBitrate: AUDIO_BITRATE.leve, quickSync: false, volume: 'original', content: projectHasAudio(p) ? 'both' : 'video', draft: true },
      onProgress: (x) => setStep('preparar', { state: 'doing', note: x.phase === 'frames' || !x.phase ? `montando o vídeo, ${Math.round((x.frame / Math.max(1, x.total)) * 100)}%` : 'montando o vídeo' }),
    });
    alive();
    if (!r.ok) throw new Halt({ message: r.cancelled ? '' : (r.error ?? 'Não consegui montar o vídeo do projeto para avaliar.') });
    return r.outPath ?? out;
  } finally {
    halt = null;
  }
}

type Speech = Pick<MeasuredFacts, 'fala' | 'fala_obs'>;
/** A fala e o som de onde ela saiu (16 kHz), para conferir os cortes. */
type Heard = Speech & { pcm: Float32Array | null };

/** A fala com o tempo, se a voz do Diretor já está no computador (ela tem 670 MB: não é baixada só por isto). */
async function listen(p: StylePiece, alive: () => void): Promise<Heard> {
  const api = window.diretor!;
  const cfg = await api.voiceConfig();
  if (!cfg.simulated && !cfg.ready) {
    setStep('fala', { state: 'skip', note: 'a voz do Diretor não está baixada' });
    return { fala: null, fala_obs: 'a voz do Diretor não está baixada', pcm: null };
  }
  setStep('fala', { state: 'doing' });
  try {
    const stt = await prepareStt();
    const got = await api.captionsAudio(p.path, p.from, p.seconds);
    alive();
    if (!got.ok) throw new Error(got.error);
    const segs = 'simulated' in stt ? [{ start: 0, end: p.seconds, text: stt.simulated }] : await stt.segments(got.pcm);
    alive();
    const fala = segs.filter((s) => s.text.trim()).map((s) => ({ de_s: Math.round((s.start ?? 0) * 100) / 100, ate_s: s.end === null ? null : Math.round(s.end * 100) / 100, texto: s.text.trim() }));
    setStep('fala', fala.length ? DONE : { state: 'skip', note: 'ninguém fala' });
    return { fala, fala_obs: fala.length ? '' : 'ninguém fala no vídeo', pcm: got.pcm };
  } catch (e) {
    if (e instanceof Halt) throw e;
    // Sem a fala o resto continua valendo: os critérios que dependem dela ficam como "não observado".
    setStep('fala', { state: 'skip', note: 'não consegui ouvir' });
    return { fala: null, fala_obs: 'não consegui ouvir o som do vídeo', pcm: null };
  }
}

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

/** Os títulos e as legendas do projeto, com o tempo exato da linha do tempo, e os que os botões do Instagram cobrem. */
function projectTexts(p: Project, w: number, h: number): Pick<MeasuredFacts, 'textos' | 'cobertos'> & { entries: { t: number }[] } {
  const textos = p.clips
    .flatMap((c) => ((c.kind === 'title' || c.kind === 'caption') && c.text.trim() ? [{ de_s: Math.round(c.start * 100) / 100, ate_s: Math.round((c.start + c.duration) * 100) / 100, texto: c.text.trim().replace(/\s+/g, ' '), palavras: words(c.text), tipo: c.kind === 'caption' ? ('legenda' as const) : ('titulo' as const) }] : []))
    .sort((a, b) => a.de_s - b.de_s);
  // Cada título novo conta como mudança; das legendas (que trocam a cada frase), só a primeira.
  const firstCaption = textos.find((t) => t.tipo === 'legenda');
  const entries = textos.filter((t) => t.tipo === 'titulo' || t === firstCaption).map((t) => ({ t: t.de_s }));
  let cobertos: MeasuredFacts['cobertos'] = null;
  if (h > w) {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) cobertos = coveredTexts(ctx, p, w, h, 'reels').map((c) => ({ texto: c.text.trim().replace(/\s+/g, ' '), em_s: Math.round(c.at * 100) / 100, onde: c.where }));
  }
  return { textos, cobertos, entries };
}

/** Mede o vídeo e monta o que vai para a IA. */
/**
 * Os segundos para o criador ouvir com atenção. Num projeto, os cortes são os da própria fala (onde cada pedaço dela
 * começa e acaba), conferidos no som só da voz. Num vídeo pronto só se conhece o corte da imagem, conferido no som todo.
 */
async function warningsOf(pictureCuts: number[], fine: Pick<FilterTimes, 'freezes' | 'silences'>, fala: NonNullable<MeasuredFacts['fala']>, heard: Float32Array | null, duration: number, project: Project | undefined, alive: () => void): Promise<SpeechWarning[]> {
  let cuts: CutPoint[] = pictureCuts.map((t) => ({ t }));
  let sound = heard;
  if (project) {
    const voice = speechSpans(project, 0, duration);
    if (voice.fromMusic || !voice.spans.length) cuts = [];
    else {
      cuts = soundCuts(voice.spans);
      let live = true;
      sound = cuts.length
        ? await timelineAudio(voice.spans, 0, duration, () => {
            try {
              alive();
            } catch {
              live = false;
            }
            return live;
          }).catch(() => null)
        : null;
      alive();
    }
  }
  return speechWarnings({ cuts: sound && cuts.length ? cutsWithoutPause(sound, STT_RATE, cuts, fala) : [], freezes: fine.freezes ?? [], silences: fine.silences ?? [] });
}

async function read(spec: FilterSpec, p: StylePiece, o: { origem: MeasuredFacts['origem']; title: string; url?: string; hasAudio: boolean; once: boolean; project?: Project; form: FilterForm }, alive: () => void): Promise<Material> {
  const api = window.diretor!;
  setStep('medir', { state: 'doing' });
  const rough = await api.referenceAnalyze({ path: p.path, width: p.width, height: p.height, duration: p.seconds, hasAudio: o.hasAudio, once: o.once });
  alive();
  if ('error' in rough) throw new Halt({ message: rough.error });
  const fine = await api.filterMeasure(p, o.hasAudio, rough.passages.filter((x) => x.type === 'dissolver').map((x) => x.t));
  alive();
  if ('error' in fine) throw new Halt({ message: fine.error });
  const a = withCuts(rough, fine, fine.onsets);
  const duration = p.seconds;
  const fromProject = o.project ? projectTexts(o.project, p.width, p.height) : null;
  const changes = firstChanges(spec, a.passages.map((x) => ({ t: x.t, type: x.type, duration: x.duration })), fine.events, duration, fromProject?.entries ?? []);
  setStep('medir', { state: 'done', note: `${a.passages.length} ${a.passages.length === 1 ? 'corte' : 'cortes'}` });

  setStep('quadros', { state: 'doing' });
  const tall = p.height > p.width * 1.2;
  const side = tall ? 560 : 640;
  const bitmap = (b: Uint8Array | null) => (b ? createImageBitmap(new Blob([b as BlobPart], { type: 'image/jpeg' })).catch(() => null) : null);
  const stills = async (times: number[]) => {
    const list = await Promise.all((await api.stylesStills(p, times, side)).map(bitmap));
    return times.map((t, i) => ({ t, img: list[i] ?? null }));
  };
  const got = <T extends { img: ImageBitmap | null }>(l: T[]) => l.filter((x): x is T & { img: ImageBitmap } => !!x.img);
  const start = got(await stills(startTimes(spec, duration)));
  alive();
  if (!start.length) throw new Halt({ message: 'Não consegui tirar os quadros deste vídeo.' });
  const rest = got(await stills(restTimes(spec, duration, a.passages.map((x) => x.t), start.map((x) => x.t))));
  alive();
  const around = changes.map((c) => aroundChange(c, duration));
  const pairs = await stills(around.flat());
  alive();
  const shown: { n: number; before: { t: number; img: ImageBitmap }; after: { t: number; img: ImageBitmap } }[] = [];
  changes.forEach((c, i) => {
    const [b, af] = [pairs[i * 2], pairs[i * 2 + 1]];
    if (b?.img && af?.img) {
      c.quadros = true;
      shown.push({ n: i + 1, before: { t: b.t, img: b.img }, after: { t: af.t, img: af.img } });
    }
  });

  const jpegs: Uint8Array[] = [];
  const sheets: SheetNote[] = [];
  const add = async (b: Blob, what: string) => {
    jpegs.push(await bytesOf(b));
    sheets.push({ what });
  };
  const per = tall ? 5 : 6;
  const cols = tall ? 5 : 3;
  for (let i = 0; i < start.length; i += per) {
    const part = start.slice(i, i + per);
    await add(await sheet(part.map((x) => ({ img: x.img, label: secText(x.t) })), cols), `Começo do vídeo: os quadros de ${part.map((x) => secText(x.t)).join(', ')}.`);
  }
  for (let i = 0; i < shown.length; i += 3) {
    const part = shown.slice(i, i + 3);
    await add(
      await sheet(part.flatMap((x) => [{ img: x.before.img, label: `${x.n} antes · ${secText(x.before.t)}` }, { img: x.after.img, label: `${x.n} depois · ${secText(x.after.t)}` }]), tall ? 6 : 2),
      `Mudanças medidas ${part.map((x) => x.n).join(', ')}: para cada uma, o quadro de antes e o de depois.`,
    );
  }
  for (let i = 0; i < rest.length; i += per) {
    const part = rest.slice(i, i + per);
    const last = i + per >= rest.length;
    await add(await sheet(part.map((x) => ({ img: x.img, label: secText(x.t) })), cols), `Resto do vídeo, de ${secText(part[0].t)} a ${secText(part.at(-1)!.t)}${last ? ' (os últimos quadros são o fim do vídeo)' : ''}.`);
  }
  setStep('quadros', { state: 'done', note: `${start.length + rest.length + shown.length * 2} quadros` });

  const { pcm: heard, ...speech }: Heard = o.hasAudio ? await listen(p, alive) : (setStep('fala', { state: 'skip', note: 'o vídeo não tem som' }), { fala: [], fala_obs: 'o vídeo não tem som', pcm: null });
  alive();
  const warnings = spec.perguntados.length && speech.fala?.length ? await warningsOf(a.passages.filter((x) => x.type === 'corte').map((x) => x.t), fine, speech.fala, heard, duration, o.project, alive) : [];
  alive();
  const facts: MeasuredFacts = {
    origem: o.origem,
    duracao_s: Math.round(duration * 100) / 100,
    largura: p.width,
    altura: p.height,
    quadros_inicio_s: start.map((x) => x.t),
    quadros_resto_s: rest.map((x) => x.t),
    textos: fromProject?.textos ?? null,
    ...speech,
    mudancas: changes,
    cortes: a.passages.map((x) => ({ s: Math.round(x.t * 100) / 100, tipo: x.type, duracao_s: Math.round(x.duration * 100) / 100 })),
    inicio: { escuro_ate_s: fine.edges.darkUntil, parado_ate_s: fine.edges.stillUntil },
    fim: { ultima_mudanca_s: fine.edges.lastMove, escuro_desde_s: fine.edges.darkFrom },
    batida: a.audio ? { bpm: a.audio.bpm ?? null, cortes_na_batida: a.audio.cutsOnBeat ?? null } : null,
    cobertos: fromProject?.cobertos ?? null,
    publico: o.form.publico.trim(),
    objetivo: o.form.objetivo.trim(),
    formato_pretendido: spec.formatos.some((f) => f.id === o.form.formato) ? o.form.formato : '',
  };
  const pre = preJudge(spec, facts);
  // O que fica guardado para reconhecer o vídeo: três quadros do começo e três do resto.
  const pick = <T,>(l: T[], n: number): T[] => (l.length <= n ? l : Array.from({ length: n }, (_, i) => l[Math.round((i * (l.length - 1)) / (n - 1))]));
  const keep = [...pick(start.slice(0, 5), 3), ...pick(rest, 3)];
  const prints = await Promise.all(keep.map(async (x) => ({ s: x.t, img: await shrink(x.img, 220) })));
  return { spec, title: o.title, ...(o.url ? { url: o.url } : {}), facts, pre, text: filterPrompt(spec, facts, o.title, sheets, pre), jpegs, prints, warnings };
}

/**
 * A IA dá as notas; o veredito é conta; a avaliação é guardada com a versão do filtro. Com mais de uma leitura, a IA
 * recebe o mesmo pedido outras vezes e em cada critério vale a nota que se repetiu. `done` são as leituras que já
 * estavam prontas: a primeira é a base (a avaliação que está sendo conferida fica com o mesmo lugar na lista).
 */
async function judge(m: Material, alive: () => void, o: { readings?: number; done?: Evaluation[] } = {}): Promise<Evaluation> {
  const api = window.diretor!;
  const total = Math.max(1, o.readings ?? 1);
  const made: Evaluation[] = [...(o.done ?? [])];
  pending = { readings: total, done: made };
  await studio.check();
  const kind = studio.get().writer;
  const rules = filterInstructions(m.spec);
  const saying = (text: string) => setStep('ia', { state: 'doing', note: total > 1 ? `leitura ${made.length + 1} de ${total}: ${text}` : text });
  const ask = async (extra: string) => {
    const id = `filtro-ia-${Date.now().toString(36)}`;
    halt = () => void api.coverStop(id);
    const r = await studio.ask('filtro', { id, kind, ...filterRequest(rules, m.text + extra), jpegs: m.jpegs, long: true });
    halt = null;
    alive();
    if ('cancelled' in r) throw new Halt({ message: '' });
    if ('error' in r) throw new Halt({ message: r.error, kind, login: r.login, fix: r.fix, missing: !!r.missing, again: true });
    return r;
  };
  while (made.length < total) {
    saying(studio.asking('filtro', kind));
    let r = await ask('');
    let got = parseAnswer(m.spec, r.text, m.facts, m.pre);
    if ('error' in got) {
      // Só uma nova tentativa: o que for recusado de novo vira "não observado".
      saying('a resposta veio incompleta: pedindo de novo');
      r = await ask(`\n\n${retryNote(got.refused ?? [], m.facts)}`);
      got = parseAnswer(m.spec, r.text, m.facts, m.pre, true);
      if ('error' in got) throw new Halt({ message: got.error, kind, again: true });
    }
    made.push(buildEvaluation(m.spec, { id: newEvaluationId(), at: Date.now(), title: m.title, url: m.url, facts: m.facts, reading: got.reading, by: r.by, prints: m.prints, warnings: m.warnings }));
  }
  const joined = made.length > 1 ? combineReadings(m.spec, made) : made[0];
  if ('error' in joined) throw new Halt({ message: joined.error, again: true });
  const saved = await api.filterSave(joined);
  if ('error' in saved) throw new Halt({ message: saved.error, again: true });
  setStep('ia', DONE);
  material = null;
  pending = { readings: 1, done: [] };
  confirmable = joined.leituras ? null : { m, id: joined.id };
  await shortFilter.refresh();
  return joined;
}

const tooLong = (seconds: number) => new Halt({ message: `O filtro avalia vídeos de até ${FILTER_MAX_SECONDS / 60} minutos, e este tem ${secText(seconds)}. Ele lê a estrutura do vídeo inteiro, então não serve avaliar só um pedaço.` });
type Probe = { duration: number; width: number; height: number; hasAudio: boolean } | { error: string } | null;

async function evaluate(t: FilterTarget, form: FilterForm, readings = 1): Promise<Evaluation | null> {
  const api = window.diretor;
  if (!api) return null;
  if (state.busy) {
    showToast('Já estou avaliando um vídeo. Espere terminar.', true);
    return null;
  }
  material = null;
  pending = { readings: 1, done: [] };
  confirmable = null;
  const spec = state.spec;
  const title = t.kind === 'projeto' ? session.project.name : t.kind === 'midia' ? t.media.name.replace(/\.[a-z0-9]{2,4}$/i, '') : t.kind === 'roteiro' ? t.titulo.trim() || 'Roteiro escrito' : t.url;
  const written: StepState = { state: 'skip', note: 'roteiro escrito' };
  return work(title, t.kind === 'midia' ? { preparar: { state: 'skip', note: 'já está aqui' } } : t.kind === 'roteiro' ? { preparar: written, medir: written, quadros: written, fala: written } : {}, async (alive) => {
    let temp: string | null = null;
    try {
      if (t.kind === 'roteiro') {
        // O vídeo ainda escrito: nada é medido. O que cada critério precisa para ter nota vem do arquivo de critérios.
        if (!spec.roteiro_escrito) throw new Halt({ message: `Os critérios em uso (versão ${spec.versao}) não trazem as regras para avaliar um roteiro escrito. Elas vêm no arquivo de critérios a partir da versão 0.3.3.` });
        const lines = scriptLines(t.linhas);
        if (!lines.length) throw new Halt({ message: 'O roteiro está vazio. Escreva uma linha por frase: fala | o que aparece | texto na tela.' });
        const timed = timeScript(lines, spec.roteiro_escrito.palavras_por_segundo);
        if (timed.duracao_s > FILTER_MAX_SECONDS + 0.5) throw tooLong(timed.duracao_s);
        const facts = scriptFacts(timed, { publico: form.publico, objetivo: form.objetivo, formato: spec.formatos.some((f) => f.id === form.formato) ? form.formato : '' });
        const pre = preJudgeScript(spec, timed);
        material = { spec, title, facts, pre, text: scriptPrompt(spec, facts, title, pre, timed.tempo_estimavel), jpegs: [], prints: [], warnings: [] };
      } else if (t.kind === 'midia') {
        const m = t.media;
        if (m.duration > FILTER_MAX_SECONDS + 0.5) throw tooLong(m.duration);
        material = await read(spec, { path: m.path, from: 0, seconds: m.duration, width: m.width, height: m.height }, { origem: 'midia', title, hasAudio: m.hasAudio, once: false, form }, alive);
      } else if (t.kind === 'projeto') {
        const p = session.project;
        if (!p.clips.length) throw new Halt({ message: 'O projeto está vazio: não há vídeo para avaliar.' });
        if (projectDuration(p) > FILTER_MAX_SECONDS + 0.5) throw tooLong(projectDuration(p));
        setStep('preparar', { state: 'doing', note: 'montando o vídeo' });
        temp = await api.stylesTemp();
        const path = await renderProject(p, temp, alive);
        const info = (await api.probeMedia(path)) as Probe;
        alive();
        if (!info || 'error' in info || !(info.width > 0)) throw new Halt({ message: 'Não consegui ler o vídeo montado do projeto.' });
        setStep('preparar', DONE);
        material = await read(spec, { path, from: 0, seconds: info.duration, width: info.width, height: info.height }, { origem: 'projeto', title, hasAudio: info.hasAudio, once: true, project: p, form }, alive);
      } else {
        initDownloads();
        setStep('preparar', { state: 'doing', note: 'lendo o link' });
        const r = await api.downloadAnalyze(t.url, downloads.get().settings.cookies);
        alive();
        if ('error' in r) throw new Halt({ message: r.error, update: r.update });
        if (r.info.isLive) throw new Halt({ message: 'Este vídeo ainda está ao vivo. Espere a transmissão terminar.' });
        if ((r.info.duration ?? 0) > FILTER_MAX_SECONDS + 5) throw tooLong(r.info.duration!);
        if (state.busy) set({ busy: { ...state.busy, title: r.info.title } });
        temp = await api.stylesTemp();
        const path = await fetchVideo({ url: t.url, title: r.info.title, duration: r.info.duration, analysisId: r.analysisId, login: r.login ?? null }, temp, alive);
        const info = (await api.probeMedia(path)) as Probe;
        alive();
        if (!info || 'error' in info || !(info.width > 0)) throw new Halt({ message: 'O link baixou, mas não tem vídeo para avaliar.' });
        if (info.duration > FILTER_MAX_SECONDS + 0.5) throw tooLong(info.duration);
        setStep('preparar', DONE);
        material = await read(spec, { path, from: 0, seconds: info.duration, width: info.width, height: info.height }, { origem: 'link', title: r.info.title, url: t.url, hasAudio: info.hasAudio, once: true, form }, alive);
      }
    } finally {
      if (temp) void api.stylesDrop(temp);
    }
    return judge(material, alive, { readings });
  });
}

export const shortFilter = {
  get: () => state,
  subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  async refresh(): Promise<void> {
    const entries = (await window.diretor?.filterList().catch(() => [])) ?? [];
    set({ entries, loaded: true });
  },
  /** Os critérios em uso: o arquivo que a pessoa trocou, se estiver certo e não for mais antigo que o do Diretor. */
  async loadSpec(): Promise<void> {
    const base = builtInSpec();
    const user = await window.diretor?.filterSpec().catch(() => null);
    if (!user) return set({ spec: base, specFrom: 'diretor', specNote: null, specWarnings: [] });
    const r = parseFilterSpec(user.raw);
    if ('errors' in r) return set({ spec: base, specFrom: 'diretor', specWarnings: [], specNote: `O arquivo de critérios que você trocou não está valendo: ${r.errors.slice(0, 3).join(' ')}` });
    if (versionCompare(r.spec.versao, base.versao) < 0) return set({ spec: base, specFrom: 'diretor', specWarnings: [], specNote: `O arquivo de critérios que você trocou (versão ${r.spec.versao}) é mais antigo que o do Diretor (versão ${base.versao}): vale o do Diretor.` });
    set({ spec: r.spec, specFrom: 'arquivo', specNote: null, specWarnings: r.warnings });
  },
  async loadVoice(): Promise<void> {
    const cfg = await window.diretor?.voiceConfig().catch(() => null);
    if (cfg) set({ voice: { ready: cfg.ready || !!cfg.simulated, downloading: state.voice?.downloading ?? false } });
  },
  /** Baixa a voz do Diretor (670 MB), para a fala entrar na avaliação. */
  async downloadVoice(): Promise<void> {
    const api = window.diretor;
    if (!api || state.voice?.downloading) return;
    set({ voice: { ready: false, downloading: true } });
    const r = await api.voiceEnsureModel().catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    set({ voice: { ready: r.ok, downloading: false } });
    if (!r.ok) showToast(`Não consegui baixar a voz: ${r.error}`, true);
  },

  // ---------- a janela ----------
  show(view?: 'nova', mediaId?: string, script?: { text: string; title: string }): void {
    set({ open: true, preset: mediaId ?? null, script: script ?? null, ...(view ? { view, error: state.busy ? state.error : null } : {}) });
    void studio.check();
    void shortFilter.loadSpec();
    void shortFilter.loadVoice();
    void shortFilter.refresh().then(() => {
      if (view || state.busy || state.error || state.current) return;
      if (state.entries[0]) void shortFilter.open(state.entries[0].id);
      else set({ view: 'nova' });
    });
  },
  hide: () => set({ open: false }),
  newOne: () => set({ view: 'nova', ...(state.busy ? {} : { error: null }) }),
  async open(id: string): Promise<boolean> {
    const e = await window.diretor?.filterLoad(id);
    if (!e) {
      showToast('Não consegui abrir esta avaliação.', true);
      void shortFilter.refresh();
      return false;
    }
    set({ current: e, view: 'avaliacao' });
    return true;
  },
  setForm(patch: Partial<FilterForm>): void {
    const form = { ...state.form, ...patch };
    localStorage.setItem(FORM_KEY, JSON.stringify({ publico: form.publico, objetivo: form.objetivo }));
    set({ form });
  },

  // ---------- avaliar ----------
  evaluateProject: (form: FilterForm = state.form, readings = 1) => evaluate({ kind: 'projeto' }, form, readings),
  evaluateMedia: (media: MediaItem, form: FilterForm = state.form, readings = 1) => evaluate({ kind: 'midia', media }, form, readings),
  /** O vídeo ainda escrito: uma linha por frase, com a fala, o que aparece na tela e o texto na tela. */
  evaluateScript: (linhas: ScriptLine[], titulo: string, form: FilterForm = state.form, readings = 1) => evaluate({ kind: 'roteiro', linhas, titulo }, form, readings),
  evaluateLink(link: string, form: FilterForm = state.form, readings = 1): Promise<Evaluation | null> {
    const url = normalizeUrl(link);
    if (!url) {
      set({ error: { message: 'Isso não parece um link. Copie o endereço do vídeo (no app: Compartilhar, Copiar link) e cole aqui.' }, view: 'nova' });
      return Promise.resolve(null);
    }
    return evaluate({ kind: 'link', url }, form, readings);
  },
  /** Só as notas da IA, com o que já foi medido do vídeo. */
  again(): Promise<Evaluation | null> {
    const m = material;
    if (!m || state.busy) return Promise.resolve(null);
    const { readings, done } = pending;
    return work(m.title, { preparar: DONE, medir: DONE, quadros: DONE, fala: DONE }, (alive) => judge(m, alive, { readings, done }));
  },
  canRetry: () => !!material,
  /** A avaliação foi feita com uma leitura só e o que foi medido dela ainda está aqui: dá para conferir sem medir outra vez. */
  canConfirm: (e: Pick<Evaluation, 'id' | 'leituras'>) => !!confirmable && !state.busy && e.id === confirmable.id && !e.leituras,
  /** Pede à IA as leituras que faltam para a avaliação aberta e fica, em cada critério, com a nota que se repetiu. */
  confirm(): Promise<Evaluation | null> {
    const c = confirmable;
    const e = state.current;
    if (!c || !e || state.busy || e.id !== c.id || e.leituras) return Promise.resolve(null);
    // Se a IA falhar no meio, "tentar de novo" continua das leituras prontas.
    material = c.m;
    return work(c.m.title, { preparar: DONE, medir: DONE, quadros: DONE, fala: DONE }, (alive) => judge(c.m, alive, { readings: CONFIRM_READINGS, done: [e] }));
  },
  stop(): void {
    turn++;
    halt?.();
    halt = null;
    set({ busy: null });
  },
  clearError: () => set({ error: null }),

  // ---------- depois de postar ----------
  /** A mediana do perfil que o Diretor consegue calcular para esta avaliação, nesta idade (null: o campo fica manual). */
  median: (id: string, age: number | null, link: string) => profileMedian(state.spec, state.entries, age, id, link),
  /** Guarda os números reais do post na avaliação. */
  async saveResult(id: string, v: Omit<PostResult, 'anotado_em'>): Promise<boolean> {
    const api = window.diretor!;
    const e = state.current?.id === id ? state.current : await api.filterLoad(id);
    if (!e) return false;
    const next: Evaluation = { ...e, resultado_real: parsePostResult({ ...v, anotado_em: Date.now() }) };
    const r = await api.filterSave(next);
    if ('error' in r) {
      showToast(r.error, true);
      return false;
    }
    if (state.current?.id === id) set({ current: next });
    await shortFilter.refresh();
    return true;
  },
  /** A resposta do criador a uma pergunta (sim ou não): entra na avaliação guardada e o veredito é fechado de novo. */
  async answer(id: string, codigo: string, resposta: CreatorAnswer): Promise<boolean> {
    const api = window.diretor!;
    const e = state.current?.id === id ? state.current : await api.filterLoad(id);
    if (!e) return false;
    const next = answerQuestion(state.spec, e, codigo, resposta);
    const r = 'error' in next ? next : await api.filterSave(next);
    if ('error' in r) {
      showToast(r.error, true);
      return false;
    }
    if (state.current?.id === id) set({ current: next as Evaluation });
    await shortFilter.refresh();
    return true;
  },
  /** Vai para a Lixeira. */
  async remove(id: string): Promise<boolean> {
    const r = await window.diretor!.filterDelete(id);
    if ('error' in r) {
      showToast(r.error, true);
      return false;
    }
    if (state.current?.id === id) set({ current: null });
    await shortFilter.refresh();
    if (!state.current) {
      if (state.entries[0]) await shortFilter.open(state.entries[0].id);
      else set({ view: 'nova' });
    }
    return true;
  },

  // ---------- o arquivo de critérios ----------
  async pickSpec(): Promise<void> {
    const r = await window.diretor?.filterSpecPick();
    if (!r) return;
    if ('error' in r) return showToast(r.error, true, { ms: 12000 });
    await shortFilter.loadSpec();
    if (state.specFrom === 'arquivo') showToast(`Critérios trocados: versão ${r.versao}. As próximas avaliações usam este arquivo.${r.warnings.length ? ` Aviso: ${r.warnings[0]}` : ''}`, false, { ms: 7000 });
    else if (state.specNote) showToast(state.specNote, true, { ms: 9000 });
  },
  async resetSpec(): Promise<void> {
    const r = await window.diretor?.filterSpecReset();
    if (r && 'error' in r) showToast(r.error, true);
    await shortFilter.loadSpec();
  },
};

export const useShortFilter = () => useSyncExternalStore(shortFilter.subscribe, shortFilter.get);
