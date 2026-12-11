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
/** Tocando só um trecho (conferir um rascunho da IA): para sozinha aqui. */
let rangeEnd: number | null = null;

export const playback = {
  get: () => clock,
  epoch: () => seekEpoch,
  set(next: Partial<ClockState>) {
    clock = { ...clock, ...next };
    if (!clock.playing && clock.rate !== 1) clock = { ...clock, rate: 1 };
    if (rangeEnd !== null && (!clock.playing || clock.rate < 0)) rangeEnd = null;
    else if (rangeEnd !== null && clock.time >= rangeEnd) {
      clock = { ...clock, playing: false, rate: 1, time: rangeEnd };
      rangeEnd = null;
      seekEpoch++;
      session.setPlayhead(clock.time);
    }
    for (const fn of clockListeners) fn();
  },
  subscribe(fn: () => void) {
    clockListeners.add(fn);
    return () => clockListeners.delete(fn);
  },
  /** Posiciona o playhead (e informa a sessão, para o contexto do Claude). */
  seek(t: number) {
    const time = Math.max(0, Number.isFinite(t) ? t : 0);
    rangeEnd = null;
    seekEpoch++;
    playback.set({ time });
    if (!clock.playing) session.setPlayhead(time);
  },
  /** Toca de `start` até `end` e para no fim (o mesmo Play/Pausa interrompe). */
  playRange(start: number, end: number) {
    playback.set({ playing: false });
    playback.seek(start);
    if (!(end > start)) return;
    rangeEnd = end;
    playback.set({ playing: true, rate: 1 });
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

/** O que a prévia mostra: no "Antes", o projeto gravado (só com rascunho que corta ou empurra); senão, a view. */
export function shownProject(): Project {
  return compare.get() && session.draftInfo.ripple ? session.project : session.view;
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
  const whole = Math.floor(s + 1e-6);
  const m = Math.floor(whole / 60);
  const sec = whole % 60;
  const base = `${m}:${sec.toString().padStart(2, '0')}`;
  if (!fps) return base;
  const cs = Math.min(99, Math.floor((s - whole) * 100 + 1e-6));
  return `${base}.${Math.max(0, cs).toString().padStart(2, '0')}`;
}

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
 * clipe). Liga ao pôr uma máscara; desliga ao escolher outro clipe.
 */
let maskEditId: string | null = null;
const maskEditListeners = new Set<() => void>();
export const maskEdit = {
  get: () => maskEditId,
  set(clipId: string | null) {
    if (clipId === maskEditId) return;
    maskEditId = clipId;
    for (const fn of maskEditListeners) fn();
  },
  subscribe(fn: () => void) {
    maskEditListeners.add(fn);
    return () => maskEditListeners.delete(fn);
  },
};
export function useMaskEdit(): string | null {
  return useSyncExternalStore(maskEdit.subscribe, maskEdit.get);
}
session.subscribe(() => {
  if (maskEditId && session.selection.clipIds[0] !== maskEditId) maskEdit.set(null);
});
