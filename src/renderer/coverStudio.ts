// O trabalho da tela Título e thumb: pedir títulos e ideias à IA, criar as imagens e pôr cada uma na thumb. Fica fora da
// tela para continuar quando a pessoa troca de aba.
import type { AiKind } from '../main/assistant';
import type { CoverResult } from '../main/cover';
import {
  type Cover,
  type CoverIdea,
  type CoverImage,
  type CoverLayer,
  IDEA_RULES,
  TITLE_RULES,
  ideasPrompt,
  parseIdeas,
  parseTitles,
  personLayer,
  personPrompt,
  placeImage,
  sceneLayer,
  scenePrompt,
  textLayers,
  titlesPrompt,
} from '../core/cover';
import { type AnsweredBy, chosenModelLabel, cleanPref, codexOptions, effortLabel, isCodexModelId, type ModelOption, type ModelPref, MODELS } from '../shared/aiModels';
import { chat } from './chat';
import type { DiretorApi } from '../preload/preload';
import { coverImage, drawCover, measureText } from './coverDraw';
import { fontsReady } from './fonts';
import { renderStill } from './frameImage';
import { playback, session } from './store';
import { run, showToast } from './ui';

export type CoverJob = 'titulos' | 'ideias' | 'cena' | 'pessoa' | 'recorte';
export interface CoverError {
  job: CoverJob;
  kind: AiKind;
  message: string;
  login?: boolean;
  fix?: 'git' | 'update_codex';
  missing?: boolean;
}
interface StudioState {
  job: { id: string; what: CoverJob; since: number } | null;
  error: CoverError | null;
  cli: Record<AiKind, string | null> | null;
  /** Quem escreve os títulos e as ideias. */
  writer: AiKind;
  /** Modelo e raciocínio de cada tela, separados dos do chat: uma análise longa no Máximo demora e gasta bem mais. */
  prefs: Record<AskScreen, Record<AiKind, ModelPref>>;
  /** Os modelos da conta do Codex (null: o programa não diz). */
  codexModels: string[] | null;
  /** Quem respondeu por último nesta tela, no projeto `loads`. */
  answered: { by: AnsweredBy; loads: number; what: CoverJob } | null;
}
export type AskScreen = 'momentos' | 'capa' | 'estilos' | 'filtro';

const WRITER_KEY = 'diretor.capa.ia';
const PREFS_KEY = 'diretor.telas.modelo';
function savedPrefs(): StudioState['prefs'] {
  let saved: Partial<Record<AskScreen, Partial<Record<AiKind, ModelPref>>>> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
  } catch {
    /* estragado: vale o padrão */
  }
  const of = (s: AskScreen) => {
    const codex = saved?.[s]?.codex;
    // O catálogo da conta só chega depois: até lá, vale o modelo guardado (check() confere).
    return { claude: cleanPref('claude', saved?.[s]?.claude), codex: cleanPref('codex', codex, isCodexModelId(codex?.model) ? codexOptions([codex.model]) : undefined) };
  };
  return { momentos: of('momentos'), capa: of('capa'), estilos: of('estilos'), filtro: of('filtro') };
}
let state: StudioState = { job: null, error: null, cli: null, writer: localStorage.getItem(WRITER_KEY) === 'codex' ? 'codex' : 'claude', prefs: savedPrefs(), codexModels: null, answered: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<StudioState>) => {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
};

export const setCover = (patch: { [K in keyof Cover]?: Cover[K] | null }, label: string): boolean => run([{ op: 'setCover', set: patch }], label);
const cover = (): Cover => session.project.cover ?? {};
const picked = (): CoverIdea | undefined => (cover().pick === undefined ? undefined : cover().ideas?.[cover().pick!]);

/**
 * Um trabalho por vez. `work` devolve o que fazer com o resultado; se outro projeto foi aberto no meio, nada entra nele.
 */
async function job<T extends object>(what: CoverJob, kind: AiKind, work: (id: string) => Promise<CoverResult<T>>, done: (r: T) => void | Promise<void>): Promise<boolean> {
  if (state.job) return false;
  const id = `capa-${Date.now().toString(36)}`;
  const loads = session.loads;
  set({ job: { id, what, since: Date.now() }, error: null });
  let r: CoverResult<T>;
  try {
    r = await work(id);
  } catch (e) {
    r = { error: e instanceof Error ? e.message : String(e) };
  }
  set({ job: null });
  if ('cancelled' in r) return false;
  if ('error' in r) {
    set({ error: { job: what, kind, message: r.error, login: r.login, fix: r.fix, missing: !!r.missing } });
    return false;
  }
  if (session.loads !== loads) {
    showToast('Outro projeto foi aberto: o que a IA criou não entrou nele.', true);
    return false;
  }
  await done(r as T);
  return true;
}

async function ratio(path: string): Promise<number | null> {
  const s = coverImage(path);
  await s.done;
  return s.ready ? s.img.naturalHeight / s.img.naturalWidth : null;
}

async function put(path: string, make: (ar: number) => CoverImage, label: string): Promise<void> {
  const loads = session.loads;
  const ar = await ratio(path);
  if (session.loads !== loads) return;
  if (!ar) return showToast('Não consegui abrir esta imagem.', true);
  setCover({ layers: placeImage(cover().layers ?? [], make(ar)) }, 'Imagem da thumb');
}

async function cutAndPlace(path: string): Promise<boolean> {
  return job<{ path: string }>('recorte', 'codex', () => window.diretor!.coverCutout(path), (r) => put(r.path, (ar) => personLayer(r.path, ar, picked()?.person?.side ?? 'centro'), 'Pessoa da thumb'));
}

export const studio = {
  get: () => state,
  subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  async check(): Promise<void> {
    const s = await window.diretor?.aiStatus().catch(() => null);
    if (!s) return;
    const cli = { claude: s.claude, codex: s.codex };
    // Só um dos dois instalado: é ele.
    const writer = cli[state.writer] ? state.writer : cli.claude ? 'claude' : cli.codex ? 'codex' : state.writer;
    const codexModels = s.codexModels ?? null;
    const codex = (p: ModelPref) => (codexModels ? cleanPref('codex', p, codexOptions(codexModels)) : p);
    const { momentos, capa, estilos, filtro } = state.prefs;
    set({ cli, writer, codexModels, prefs: { momentos: { ...momentos, codex: codex(momentos.codex) }, capa: { ...capa, codex: codex(capa.codex) }, estilos: { ...estilos, codex: codex(estilos.codex) }, filtro: { ...filtro, codex: codex(filtro.codex) } } });
  },
  setWriter(writer: AiKind) {
    localStorage.setItem(WRITER_KEY, writer);
    set({ writer });
  },
  models: (kind: AiKind): ModelOption[] => (kind === 'codex' ? codexOptions(state.codexModels) : MODELS.claude),
  setPref(screen: AskScreen, kind: AiKind, patch: Partial<ModelPref>) {
    const prefs = { ...state.prefs, [screen]: { ...state.prefs[screen], [kind]: cleanPref(kind, { ...state.prefs[screen][kind], ...patch }, studio.models(kind)) } };
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    set({ prefs });
  },
  /** O modelo que o "Padrão" é de fato, quando já se sabe. */
  defaultIs: (kind: AiKind): string | undefined => (kind === 'claude' ? chat.get().defaultIs.claude : (chat.get().codexModel ?? chat.get().defaultIs.codex)),
  /** O que vai ser usado agora: "Opus 5.5 · Profundo". */
  asking(screen: AskScreen, kind: AiKind): string {
    const p = state.prefs[screen][kind];
    const m = studio.models(kind).find((x) => x.id === p.model) ?? studio.models(kind)[0];
    return `${chosenModelLabel(m, studio.defaultIs(kind))} · ${effortLabel(p.effort)}`;
  },
  /** Uma pergunta à IA com o modelo e o raciocínio da tela; a resposta diz quem respondeu. */
  async ask(screen: AskScreen, o: Omit<Parameters<DiretorApi['coverAsk']>[0], 'model' | 'effort'>): Promise<CoverResult<{ text: string; by: AnsweredBy }>> {
    const p = state.prefs[screen][o.kind];
    const r = await window.diretor!.coverAsk({ ...o, ...p });
    if (!('text' in r)) return r;
    if (p.model === 'default' && r.model) chat.defaultSeen(o.kind, r.model);
    return { text: r.text, by: { kind: o.kind, model: r.model, effort: p.effort } };
  },
  clearError: () => set({ error: null }),
  stop: () => void (state.job && window.diretor?.coverStop(state.job.id)),

  suggestTitles(): Promise<boolean> {
    const c = cover();
    const kind = state.writer;
    const old = c.titles ?? [];
    return job<{ text: string; by: AnsweredBy }>(
      'titulos',
      kind,
      async (id) => {
        const r = await studio.ask('capa', { id, kind, instructions: TITLE_RULES, text: titlesPrompt(c.theme ?? '', !!c.reference, old.map((t) => t.text)), reference: c.reference });
        return 'text' in r && !parseTitles(r.text).length ? { error: 'A IA respondeu de um jeito que não entendi. Tente de novo.' } : r;
      },
      (r) => {
        setCover({ titles: parseTitles(r.text) }, 'Títulos sugeridos');
        set({ answered: { by: r.by, loads: session.loads, what: 'titulos' } });
      },
    );
  },

  suggestIdeas(): Promise<boolean> {
    const c = cover();
    const kind = state.writer;
    const person = c.person ?? 'ia';
    return job<{ text: string; by: AnsweredBy }>(
      'ideias',
      kind,
      async (id) => {
        const r = await studio.ask('capa', { id, kind, instructions: IDEA_RULES, text: ideasPrompt({ theme: c.theme ?? '', title: c.title ?? '', person, hasReference: !!c.reference }), reference: c.reference });
        return 'text' in r && !parseIdeas(r.text, person).length ? { error: 'A IA respondeu de um jeito que não entendi. Tente de novo.' } : r;
      },
      (r) => {
        setCover({ ideas: parseIdeas(r.text, person), pick: null }, 'Ideias de thumb');
        set({ answered: { by: r.by, loads: session.loads, what: 'ideias' } });
      },
    );
  },

  /** Monta a ideia: as cores e os textos na hora; depois as imagens, uma de cada vez. */
  async build(index: number): Promise<void> {
    if (state.job) return;
    const c = cover();
    const idea = c.ideas?.[index];
    if (!idea) return;
    const own = c.person === 'foto' && !!idea.person;
    // A foto é escolhida antes: depois disso a pessoa pode sair de perto.
    const photo = own ? await window.diretor!.coverPick('Escolher a foto da pessoa') : null;
    await fontsReady();
    const texts = textLayers(idea, (text) => measureText({ text, font: 'Montserrat', weight: 900, size: 100 }).w);
    const bg: [string, string] = [idea.colors[0], darker(idea.colors[0])];
    if (!setCover({ pick: index, bg, layers: texts }, `Ideia: ${idea.name}`)) return;
    if (photo && !(await cutAndPlace(photo))) return;
    if (!state.cli?.codex) return showToast('Sem o Codex, crie as imagens no ChatGPT com “Copiar pedido” e traga aqui.', false, { ms: 7000 });
    if (!(await studio.makeScene())) return;
    if (idea.person && !own) await studio.makePerson();
  },

  makeScene(): Promise<boolean> {
    const idea = picked();
    if (!idea) return Promise.resolve(false);
    return job<{ path: string }>('cena', 'codex', (id) => window.diretor!.coverImage({ id, prompt: scenePrompt(idea), name: `${session.project.name} cenário` }), (r) => put(r.path, (ar) => sceneLayer(r.path, ar), 'Cenário da thumb'));
  },

  async makePerson(): Promise<boolean> {
    const idea = picked();
    if (!idea) return false;
    let made = '';
    const ok = await job<{ path: string }>('pessoa', 'codex', (id) => window.diretor!.coverImage({ id, prompt: personPrompt(idea), name: `${session.project.name} pessoa` }), (r) => void (made = r.path));
    return ok && cutAndPlace(made);
  },

  copyPrompt(role: 'scene' | 'person'): void {
    const idea = picked();
    if (!idea) return;
    void navigator.clipboard.writeText(role === 'scene' ? scenePrompt(idea) : personPrompt(idea)).then(
      () => showToast('Pedido copiado: cole no ChatGPT, baixe a imagem e use “Trazer”.'),
      () => showToast('Não consegui copiar.', true),
    );
  },

  /** Uma imagem do computador: como cenário, como pessoa (recortada) ou como uma peça a mais. */
  async bring(role: 'scene' | 'person' | 'extra'): Promise<void> {
    const path = await window.diretor!.coverPick(role === 'scene' ? 'Escolher o cenário' : role === 'person' ? 'Escolher a foto da pessoa' : 'Escolher a imagem');
    if (!path) return;
    if (role === 'person') return void (await cutAndPlace(path));
    if (role === 'scene') return put(path, (ar) => sceneLayer(path, ar), 'Cenário da thumb');
    const id = `img${Date.now().toString(36)}`;
    await put(path, (ar) => ({ id, kind: 'image', path, ar, w: Math.min(700, 700 / ar), x: 960, y: 540, rot: 0, shadow: 40, outline: 0, outlineColor: '#ffffff', sat: 100, light: 100 }), 'Imagem na thumb');
  },

  /** O quadro da agulha como cenário: a thumb combina com o vídeo porque é o vídeo. */
  async fromVideo(): Promise<void> {
    try {
      const png = await renderStill(session.project, playback.get().time);
      const r = await window.diretor!.coverKeep(`${session.project.name} quadro`, new Uint8Array(await png.arrayBuffer()));
      if ('path' in r) await put(r.path, (ar) => sceneLayer(r.path, ar), 'Quadro do vídeo na thumb');
      else if ('error' in r) showToast(r.error, true);
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), true);
    }
  },

  async referenceFromLink(link: string): Promise<boolean> {
    const r = await window.diretor!.coverFromLink(link);
    if ('path' in r) return setCover({ reference: r.path }, 'Thumb de referência');
    if ('error' in r) showToast(r.error, true);
    return false;
  },

  async save(): Promise<string | null> {
    const c = cover();
    const layers: CoverLayer[] = c.layers ?? [];
    await fontsReady();
    const imgs = layers.filter((l): l is CoverImage => l.kind === 'image' && !l.hidden);
    await Promise.all(imgs.map((l) => coverImage(l.path).done));
    const missing = imgs.find((l) => !coverImage(l.path).ready);
    if (missing) {
      showToast(`Não encontrei esta imagem da thumb: ${missing.path}`, true, { ms: 6000 });
      return null;
    }
    const name = (c.title || session.project.name || 'thumb').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    const file = await window.diretor!.frameChoosePath(`${name} - thumb.jpg`);
    if (!file) return null;
    const canvas = new OffscreenCanvas(1920, 1080);
    drawCover(canvas.getContext('2d')!, c.bg, layers);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    const r = await window.diretor!.frameWrite(file, new Uint8Array(await png.arrayBuffer()));
    if ('error' in r) {
      showToast(r.error, true);
      return null;
    }
    showToast('Thumb salva.');
    return r.path;
  },
};

/** A mesma cor, mais escura: o fundo escurece nas beiradas e o meio salta. */
function darker(hex: string): string {
  return `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.45).toString(16).padStart(2, '0')).join('')}`;
}
