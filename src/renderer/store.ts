import { useSyncExternalStore } from 'react';
import type { Project } from '../core/model';
import { mapPlayhead } from '../core/pieces';
import { EditorSession } from '../core/session';
import type { Marks } from './timelineLogic';

export const session = new EditorSession();

// O modo econômico e o "aplicar direto" ficam salvos neste computador (valem na próxima vez que
// abrir). O teto não é mais ajustável na tela: um teto salvo por uma versão antiga (ex.: 1 KB) é
// ignorado e vale o padrão. Na interface o "aplicar direto" começa ligado: a IA aplica o que
// entendeu e Ctrl+Z desfaz (desligado, cada edição vira rascunho para aceitar ou descartar).
const SETTINGS_KEY = 'diretor.settings';
try {
  const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
  session.updateSettings({
    ...(saved && typeof saved.economy === 'boolean' ? { economy: saved.economy } : {}),
    ...(saved && typeof saved.pexelsKey === 'string' ? { pexelsKey: saved.pexelsKey } : {}),
    autoApply: saved && typeof saved.autoApply === 'boolean' ? saved.autoApply : true,
  });
} catch {
  session.updateSettings({ autoApply: true });
}
let lastSettings = JSON.stringify(session.settings);
session.subscribe(() => {
  const now = JSON.stringify(session.settings);
  if (now === lastSettings) return;
  lastSettings = now;
  try {
    localStorage.setItem(SETTINGS_KEY, now);
  } catch {
    /* ignora */
  }
});

export function useSession(): EditorSession {
  useSyncExternalStore(
    (fn) => session.subscribe(fn),
    () => session.version,
  );
  return session;
}

// Relógio de reprodução separado da sessão: muda a cada quadro sem
// re-renderizar a interface inteira. `rate` é a velocidade da prévia tocando (J e L: 2×, 4×, 8× e ao contrário;
// só a conferida muda, o projeto não). Parada, volta a 1×.
type ClockState = { time: number; playing: boolean; rate: number };
let clock: ClockState = { time: 0, playing: false, rate: 1 };
const clockListeners = new Set<() => void>();
/** Aumenta a cada salto do usuário (a reprodução usa para reposicionar o relógio). */
let seekEpoch = 0;

export const playback = {
  get: () => clock,
  epoch: () => seekEpoch,
  set(next: Partial<ClockState>) {
    clock = { ...clock, ...next };
    if (!clock.playing && clock.rate !== 1) clock = { ...clock, rate: 1 };
    for (const fn of clockListeners) fn();
  },
  subscribe(fn: () => void) {
    clockListeners.add(fn);
    return () => clockListeners.delete(fn);
  },
  /** Posiciona o playhead (e informa a sessão, para o contexto do Claude). */
  seek(t: number) {
    const time = Math.max(0, Number.isFinite(t) ? t : 0);
    seekEpoch++;
    playback.set({ time });
    if (!clock.playing) session.setPlayhead(time);
  },
};

export function usePlayback(): ClockState {
  return useSyncExternalStore(playback.subscribe, playback.get);
}

// Marcas I e O da régua: o trecho que "Apagar trecho" (Shift+Delete) tira de todas as faixas.
let markState: Marks = { in: null, out: null };
const markListeners = new Set<() => void>();

export const marks = {
  get: () => markState,
  set(next: Marks) {
    markState = next;
    for (const fn of markListeners) fn();
  },
  subscribe(fn: () => void) {
    markListeners.add(fn);
    return () => markListeners.delete(fn);
  },
};

export function useMarks(): Marks {
  return useSyncExternalStore(marks.subscribe, marks.get);
}

// Repetir (botão ao lado dos de tocar): ao chegar no fim do trecho marcado com I e O (sem trecho, do vídeo), a prévia
// volta para o começo dele e continua tocando. Vale só para a conferida; desligado a cada vez que o app abre.
let loopOn = false;
const loopListeners = new Set<() => void>();

export const loopPlay = {
  get: () => loopOn,
  set(on: boolean) {
    if (on === loopOn) return;
    loopOn = on;
    for (const fn of loopListeners) fn();
  },
  subscribe(fn: () => void) {
    loopListeners.add(fn);
    return () => loopListeners.delete(fn);
  },
};

export function useLoopPlay(): boolean {
  return useSyncExternalStore(loopPlay.subscribe, loopPlay.get);
}

// Outro projeto carregado (abrir ou novo): as marcas eram tempos do anterior e saem, como a seleção.
let seenLoads = session.loads;
session.subscribe(() => {
  if (session.loads === seenLoads) return;
  seenLoads = session.loads;
  marks.set({ in: null, out: null });
});

// Antes/Depois: com um rascunho que corta ou empurra clipes, a prévia pode mostrar o projeto gravado.
let comparing = false;
/** O projeto que o "Antes" mostra: guardado ao ligar (não muda com o rascunho aberto) e solto ao desligar. */
let antes: Project | null = null;
const compareListeners = new Set<() => void>();

export const compare = {
  get: () => comparing,
  set(v: boolean) {
    if (v === comparing) return;
    comparing = v;
    antes = v ? session.project : null;
    for (const fn of compareListeners) fn();
  },
  subscribe(fn: () => void) {
    compareListeners.add(fn);
    return () => compareListeners.delete(fn);
  },
};

export function useCompare(): boolean {
  return useSyncExternalStore(compare.subscribe, compare.get);
}

// Uma etapa do rascunho que ainda está na fila, aberta no cartão: só a prévia a mostra (a linha do tempo continua no
// rascunho aberto). Vale enquanto a view for a mesma de quando abriu: qualquer mudança no projeto ou na proposta tira.
export interface Peek {
  project: Project;
  /** A view em que a prévia da etapa foi montada. */
  base: Project;
  stepId: string;
  label: string;
}
let peekState: Peek | null = null;
const peekListeners = new Set<() => void>();

export const peek = {
  get: (): Peek | null => (peekState && peekState.base === session.view ? peekState : null),
  set(next: Peek | null) {
    if (next === peekState) return;
    peekState = next;
    for (const fn of peekListeners) fn();
  },
  subscribe(fn: () => void) {
    peekListeners.add(fn);
    return () => peekListeners.delete(fn);
  },
};

export function usePeek(): Peek | null {
  return useSyncExternalStore(peek.subscribe, peek.get);
}

session.subscribe(() => {
  if (peekState && peekState.base !== session.view) peek.set(null);
});

/** O que a prévia mostra: a etapa da fila aberta no cartão; no "Antes", o projeto gravado (só com rascunho que corta ou empurra); senão, a view. */
export function shownProject(): Project {
  const pk = peek.get();
  if (pk) return pk.project;
  return compare.get() && session.draftInfo.ripple ? session.project : session.view;
}

let stretchTimer = 0;
/** Toca um trecho na prévia e para no fim dele (ou quando a pessoa pausa ou leva a agulha para outro lugar). */
export function playStretch(start: number, end: number): void {
  window.clearInterval(stretchTimer);
  playback.set({ playing: false });
  playback.seek(start);
  playback.set({ playing: true });
  const epoch = playback.epoch();
  stretchTimer = window.setInterval(() => {
    const st = playback.get();
    if (st.playing && st.time < end && playback.epoch() === epoch) return;
    window.clearInterval(stretchTimer);
    if (st.playing && playback.epoch() === epoch) playback.set({ playing: false });
  }, 40);
}

/** Tempo da agulha na view: no "Antes" de um rascunho que corta, a agulha está no projeto gravado. */
export function draftTime(t: number): number {
  return compare.get() && session.draftInfo.ripple ? mapPlayhead(session.project, session.view, t) : t;
}

/** Antes/Depois: troca o projeto da prévia e leva a agulha ao mesmo ponto do vídeo no outro. */
export function setCompare(before: boolean): void {
  if (before === compare.get()) return;
  const from = shownProject();
  compare.set(before);
  playback.seek(mapPlayhead(from, shownProject(), playback.get().time));
}

// Rascunho aceito ou descartado, outra etapa ou sem corte: a prévia volta ao "Depois" e a agulha vai do projeto que
// o "Antes" mostrava para o mesmo ponto do vídeo na view (no descarte a view é esse projeto, e ela fica onde está).
// Entre uma etapa e a seguinte a sessão sempre avisa uma vez sem etapa em rascunho, então a próxima nunca abre no "Antes".
session.subscribe(() => {
  if (!comparing || session.draftInfo.ripple) return;
  const from = antes;
  compare.set(false);
  if (from) playback.seek(mapPlayhead(from, session.view, playback.get().time));
});

export function fmtTime(t: number, fps?: number): string {
  // Com fps, tudo sai do tempo alinhado ao quadro (senão 1,0 s apareceria como 0:00.99).
  const s = fps ? Math.round(Math.max(0, t) * fps) / fps : Math.max(0, t);
  if (!fps) {
    const whole = Math.floor(s + 1e-6);
    return `${Math.floor(whole / 60)}:${(whole % 60).toString().padStart(2, '0')}`;
  }
  // Centésimos ARREDONDADOS (não cortados): o quadro 508 a 60 fps (8,4667 s) aparece 8,47, o tempo que a pessoa (e a
  // IA) digitam e leem para esse quadro. A 60 fps cada quadro continua com um tempo diferente.
  const all = Math.round(s * 100);
  const whole = Math.floor(all / 100);
  const m = Math.floor(whole / 60);
  const sec = whole % 60;
  return `${m}:${sec.toString().padStart(2, '0')}.${(all % 100).toString().padStart(2, '0')}`;
}

/**
 * Lê um tempo digitado na agulha: "8,47", "8.47", "0:08.47", "1:02,5" (s ou m:s). null: não é um tempo. Quem usa leva
 * ao quadro mais perto.
 */
export function parseClock(text: string): number | null {
  const v = text.trim().replace(/\s+/g, '').replace(/s$/i, '').replace(',', '.');
  const m = /^(?:(\d+):)?(\d+(?:\.\d*)?|\.\d+)$/.exec(v);
  if (!m) return null;
  const t = (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
  return Number.isFinite(t) ? t : null;
}

/** Lê um tempo ("8,47", "0:08.47") ou um quadro ("q508", "quadro 508") digitado; devolve em s. null: não entendi. */
export function parseTimeOrFrame(text: string, fps: number): number | null {
  const q = /^\s*(?:q|quadro)\s*(\d+)\s*$/i.exec(text);
  if (q) return Number(q[1]) / fps;
  return parseClock(text);
}

/** O tempo do quadro mais perto de `t`, dentro do vídeo (o último quadro começa 1 quadro antes do fim). */
export const nearestFrameTime = (t: number, fps: number, total: number): number => {
  const last = Math.max(0, Math.ceil(total * fps - 1e-6) - 1);
  return Math.min(last, Math.max(0, Math.round(t * fps))) / fps;
};

/** Número do quadro (a partir de 0) no tempo `t`. */
export const frameAt = (t: number, fps: number) => Math.round(Math.max(0, t) * fps);

// Emenda selecionada na linha do tempo (o vídeo de antes do corte): o painel mostra a transição dela. Fica fora da
// sessão para não desatualizar um rascunho do Claude; clicar num clipe tira a seleção da emenda.
let seamSel: string | null = null;
const seamListeners = new Set<() => void>();

export const seamSelection = {
  get: () => seamSel,
  set(clipId: string | null) {
    if (clipId === seamSel) return;
    seamSel = clipId;
    for (const fn of seamListeners) fn();
  },
  subscribe(fn: () => void) {
    seamListeners.add(fn);
    return () => seamListeners.delete(fn);
  },
};

export function useSeamSelection(): string | null {
  return useSyncExternalStore(seamSelection.subscribe, seamSelection.get);
}

let seamLoads = session.loads;
session.subscribe(() => {
  const loaded = session.loads !== seamLoads;
  seamLoads = session.loads;
  if (seamSel && (session.selection.clipIds.length || loaded)) seamSelection.set(null);
});

/**
 * Mexer na máscara pela prévia: o clipe cuja máscara mostra as alças (arrastar dentro dela move a máscara, não o
 * clipe) e qual das máscaras dele está escolhida (`index`, 0 = a 1ª; a camada pode ter várias). Liga ao pôr uma
 * máscara; desliga ao escolher outro clipe.
 */
let maskEditId: string | null = null;
let maskIndex = 0;
/**
 * Desenhando uma máscara por pontos na prévia: o clipe, qual máscara (a de `index`, nova ou refeita), o modo dela e se
 * é o recorte da pessoa (`person`).
 */
export type MaskDrawing = { clipId: string; index: number; mode?: 'add' | 'subtract' | 'intersect'; person?: boolean; retouch?: 'add' | 'subtract' | 'intersect' };
let maskDrawState: MaskDrawing | null = null;
const maskEditListeners = new Set<() => void>();
const maskEditChanged = () => {
  for (const fn of maskEditListeners) fn();
};
export const maskEdit = {
  get: () => maskEditId,
  /** A máscara escolhida do clipe (0 = a 1ª). */
  index: () => maskIndex,
  set(clipId: string | null, index?: number) {
    const i = clipId === null ? 0 : (index ?? (clipId === maskEditId ? maskIndex : 0));
    if (clipId === maskEditId && i === maskIndex) return;
    maskEditId = clipId;
    maskIndex = i;
    maskEditChanged();
  },
  /** Escolhe outra máscara do mesmo clipe (sem ligar as alças). */
  setIndex(index: number) {
    if (index === maskIndex) return;
    maskIndex = index;
    maskEditChanged();
  },
  subscribe(fn: () => void) {
    maskEditListeners.add(fn);
    return () => maskEditListeners.delete(fn);
  },
};
export const maskDraw = {
  get: () => maskDrawState,
  set(v: MaskDrawing | null) {
    const same = (a: MaskDrawing, b: MaskDrawing) => a.clipId === b.clipId && a.index === b.index && a.mode === b.mode && !!a.person === !!b.person && a.retouch === b.retouch;
    if (v === maskDrawState || (v && maskDrawState && same(v, maskDrawState))) return;
    maskDrawState = v;
    maskEditChanged();
  },
};
export function useMaskEdit(): string | null {
  return useSyncExternalStore(maskEdit.subscribe, maskEdit.get);
}
export function useMaskIndex(): number {
  return useSyncExternalStore(maskEdit.subscribe, maskEdit.index);
}
export function useMaskDraw(): MaskDrawing | null {
  return useSyncExternalStore(maskEdit.subscribe, maskDraw.get);
}

/**
 * O pincel da borda ligado na máscara por pontos `index` do clipe: `mode` hide (empurra a borda para fora: esconde
 * mais da letra), show (para dentro: mostra mais) ou soft (só suaviza); `size` (px do plano) a largura do pincel,
 * `strength` os px que a borda anda (ou de borda suave) e `when` quanto tempo o ajuste vale em volta da agulha.
 */
/** `when: 'range'`: o ajuste vale de `from` a `to` (s da linha do tempo), digitados no painel (sem mover a agulha). */
export type MaskBrush = { clipId: string; index: number; mode: 'hide' | 'show' | 'soft'; size: number; strength: number; when: 'frame' | 'near' | 'all' | 'range'; from?: number; to?: number };
let maskBrushState: MaskBrush | null = null;
/** Os ajustes da borda que o painel destaca na prévia (o escolhido na lista). */
let edgeEditFocus: string | null = null;
/** Os pontos escolhidos (Shift+clique) na máscara que está sendo mexida: clipe, máscara e os números. */
let maskPickedState: { clipId: string; index: number; points: number[] } | null = null;
export const maskBrush = {
  get: () => maskBrushState,
  set(v: MaskBrush | null) {
    if (v === maskBrushState) return;
    maskBrushState = v;
    maskEditChanged();
  },
  focus: () => edgeEditFocus,
  setFocus(id: string | null) {
    if (id === edgeEditFocus) return;
    edgeEditFocus = id;
    maskEditChanged();
  },
  picked: () => maskPickedState,
  setPicked(v: { clipId: string; index: number; points: number[] } | null) {
    const same = (a: typeof v, b: typeof v) => !!a && !!b && a.clipId === b.clipId && a.index === b.index && a.points.join() === b.points.join();
    if (v === maskPickedState || same(v, maskPickedState) || (!v?.points.length && !maskPickedState)) return;
    maskPickedState = v && v.points.length ? v : null;
    maskEditChanged();
  },
};
export function useMaskBrush(): MaskBrush | null {
  return useSyncExternalStore(maskEdit.subscribe, maskBrush.get);
}
export function useEdgeFocus(): string | null {
  return useSyncExternalStore(maskEdit.subscribe, maskBrush.focus);
}
export function useMaskPicked(): { clipId: string; index: number; points: number[] } | null {
  return useSyncExternalStore(maskEdit.subscribe, maskBrush.picked);
}
/**
 * Marcando na prévia o pedaço do vídeo `videoId` em que a camada `layerId` fica presa (Prender no vídeo), ou o que
 * apagar dele (`erase`: "nova" ou o id da área que muda de lugar; a camada é o próprio vídeo), ou o ponto focal do zoom
 * da cena (`focus`: a camada é o próprio clipe).
 */
export type ScenePick = { layerId: string; videoId: string; erase?: string; focus?: boolean; /** Riscar uma borda reta, de uma ponta à outra. */ edge?: boolean };
let scenePickState: ScenePick | null = null;
const scenePickListeners = new Set<() => void>();
export const scenePick = {
  get: () => scenePickState,
  set(v: ScenePick | null) {
    if (v === scenePickState) return;
    scenePickState = v;
    if (v) gluePick.set(null);
    for (const fn of scenePickListeners) fn();
  },
  subscribe(fn: () => void) {
    scenePickListeners.add(fn);
    return () => scenePickListeners.delete(fn);
  },
};
export function useScenePick(): ScenePick | null {
  return useSyncExternalStore(scenePick.subscribe, scenePick.get);
}
/** O pincel do recorte automático ligado no vídeo `clipId` (`layerId`: a camada escolhida quando ele foi ligado). */
export type CutoutBrush = { clipId: string; layerId: string; mode: 'person' | 'back'; size: number; soft: number; when: 'frame' | 'near' | 'scene' };
let cutoutBrushState: CutoutBrush | null = null;
const cutoutBrushListeners = new Set<() => void>();
export const cutoutBrush = {
  get: () => cutoutBrushState,
  set(v: CutoutBrush | null) {
    if (v === cutoutBrushState) return;
    cutoutBrushState = v;
    if (v) {
      scenePick.set(null);
      gluePick.set(null);
      maskDraw.set(null);
    }
    for (const fn of cutoutBrushListeners) fn();
  },
  subscribe(fn: () => void) {
    cutoutBrushListeners.add(fn);
    return () => cutoutBrushListeners.delete(fn);
  },
};
export const useCutoutBrush = (): CutoutBrush | null => useSyncExternalStore(cutoutBrush.subscribe, cutoutBrush.get);
/** Corrigir o lugar de uma camada presa no vídeo: arrastar ela na prévia muda o caminho neste quadro, não a posição. */
let pinFixId: string | null = null;
const pinFixListeners = new Set<() => void>();
export const pinFix = {
  get: () => pinFixId,
  set(id: string | null) {
    if (id === pinFixId) return;
    pinFixId = id;
    for (const fn of pinFixListeners) fn();
  },
  subscribe(fn: () => void) {
    pinFixListeners.add(fn);
    return () => pinFixListeners.delete(fn);
  },
};
export const usePinFix = (): string | null => useSyncExternalStore(pinFix.subscribe, pinFix.get);
/**
 * Prender no 3D do vídeo, na prévia. "area": arrastar em volta do objeto no vídeo `videoId`; "points": clicar os `count`
 * lugares do 3D `solveId`; "adjust": as marcas da camada com alças, para corrigir em qualquer quadro.
 */
export type GluePick =
  | { layerId: string; mode: 'area'; videoId: string; kind: 'object' | 'plane' }
  | { layerId: string; mode: 'points'; solveId: string; count: 1 | 2 | 4 }
  | { layerId: string; mode: 'adjust' };
let gluePickState: GluePick | null = null;
const gluePickListeners = new Set<() => void>();
export const gluePick = {
  get: () => gluePickState,
  set(v: GluePick | null) {
    if (v === gluePickState) return;
    gluePickState = v;
    if (v) scenePick.set(null);
    for (const fn of gluePickListeners) fn();
  },
  subscribe(fn: () => void) {
    gluePickListeners.add(fn);
    return () => gluePickListeners.delete(fn);
  },
};
export function useGluePick(): GluePick | null {
  return useSyncExternalStore(gluePick.subscribe, gluePick.get);
}
session.subscribe(() => {
  const sel = session.selection.clipIds[0];
  if (gluePickState && sel !== gluePickState.layerId) gluePick.set(null);
  if (scenePickState && sel !== scenePickState.layerId) scenePick.set(null);
  if (cutoutBrushState && (sel !== cutoutBrushState.layerId || !session.view.clips.some((c) => c.id === cutoutBrushState!.clipId && c.kind === 'video' && c.cutout))) cutoutBrush.set(null);
  if (pinFixId && (sel !== pinFixId || !session.view.clips.some((c) => c.id === pinFixId && 'pin' in c && c.pin))) pinFix.set(null);
  if (maskEditId && sel !== maskEditId) maskEdit.set(null);
  if (maskDrawState && sel !== maskDrawState.clipId) maskDraw.set(null);
  // A máscara escolhida saiu (desfazer, tirar): volta para a última que sobrou.
  if (maskEditId && maskIndex > 0) {
    const c = session.view.clips.find((x) => x.id === maskEditId) as { mask?: { more?: unknown[] } } | undefined;
    const n = c?.mask ? 1 + (c.mask.more?.length ?? 0) : 0;
    if (maskIndex >= n) maskEdit.setIndex(Math.max(0, n - 1));
  }
});
