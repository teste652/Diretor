// Tamanho das áreas da tela Editar: a altura da linha do tempo, a largura dos painéis da esquerda e da
// direita e a altura da janela de keyframes (Alt+K). A pessoa arrasta as divisórias; o Diretor lembra
// os tamanhos (localStorage) e o clique duplo numa divisória volta ao padrão dela.

export type Side = 'left' | 'right';
export type Widths = Record<Side, number>;
export type SavedSizes = {
  /** Larguras dos painéis com a janela larga. */
  wide?: Partial<Widths>;
  /** Larguras dos painéis no modo compacto (janela estreita). */
  compact?: Partial<Widths>;
  /** Altura da linha do tempo, em px. */
  timeline?: number;
  /** Altura da janela de keyframes, em px. */
  keyframes?: number;
};

const KEY = 'diretor.areas';

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);
const widths = (v: unknown): Partial<Widths> | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const out: Partial<Widths> = {};
  const left = finite(o.left);
  const right = finite(o.right);
  if (left) out.left = left;
  if (right) out.right = right;
  return left || right ? out : undefined;
};

/** Lê o que foi guardado, ignorando valores estragados (o app sempre abre, mesmo com lixo guardado). */
export function parseSizes(raw: string | null): SavedSizes {
  if (!raw) return {};
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!o || typeof o !== 'object') return {};
  const r = o as Record<string, unknown>;
  const out: SavedSizes = {};
  const wide = widths(r.wide);
  const compact = widths(r.compact);
  const timeline = finite(r.timeline);
  const keyframes = finite(r.keyframes);
  if (wide) out.wide = wide;
  if (compact) out.compact = compact;
  if (timeline) out.timeline = timeline;
  if (keyframes) out.keyframes = keyframes;
  return out;
}

function read(): SavedSizes {
  try {
    return typeof localStorage === 'undefined' ? {} : parseSizes(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

let state: SavedSizes = read();
const listeners = new Set<() => void>();

export const areaSizes = {
  get: () => state,
  /** Troca uma parte do que está guardado (undefined tira o valor e volta ao padrão). */
  set(patch: Partial<SavedSizes>) {
    const next: SavedSizes = { ...state, ...patch };
    for (const k of Object.keys(next) as (keyof SavedSizes)[]) if (next[k] === undefined) delete next[k];
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* sem espaço ou bloqueado: vale só nesta sessão */
    }
    for (const fn of listeners) fn();
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export const clampSize = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), max));

// ---------- linha do tempo ----------

/** Altura mínima da imagem do vídeo na prévia. */
export const PREVIEW_MIN = 240;
/** A linha do tempo nunca passa desta fração da altura da janela. */
export const TIMELINE_MAX_SHARE = 0.6;
/** Padrão: um pouco menor que antes (era 32% da altura, até 300 px). */
export const TIMELINE_DEFAULT_SHARE = 0.26;
export const TIMELINE_DEFAULT_MAX = 264;
/** Altura de uma faixa da linha do tempo. */
export const LANE_HEIGHT = 48;
/** Folga para a barra de rolagem de baixo, que aparece com o zoom. */
const SCROLLBAR = 10;

export type TimelineMetrics = {
  /** Altura da janela. */
  windowHeight: number;
  /** Espaço vertical para a área de cima e a linha do tempo juntas. */
  available: number;
  /** O que a linha do tempo gasta fora das faixas: barra de ferramentas, margens e bordas. */
  timelineChrome: number;
  /** Altura da régua dos tempos. */
  ruler: number;
  /** O que a área de cima gasta fora da imagem do vídeo: botões de tocar, margens. */
  previewChrome: number;
  /** Altura do mapa da linha do tempo, com a margem dele (0: escondido). Ele ganha espaço próprio, sem tirar faixa. */
  map?: number;
};

/** Antes de medir (primeiro quadro), valores parecidos com os de uma janela comum. */
export const fallbackMetrics = (windowHeight: number): TimelineMetrics => ({
  windowHeight,
  available: windowHeight - 92,
  timelineChrome: 62,
  ruler: 28,
  previewChrome: 72,
});

export type Limits = { min: number; max: number; standard: number };

/**
 * Limites da linha do tempo: nunca menor que a barra de ferramentas + 2 faixas; nunca maior que 60% da
 * janela nem a ponto de a imagem do vídeo ficar com menos de 240 px. Numa janela baixa demais para os
 * dois, a linha do tempo fica no mínimo dela (sem a barra e duas faixas ela não dá para usar).
 */
export function timelineLimits(m: TimelineMetrics): Limits {
  const map = m.map ?? 0;
  const min = Math.round(m.timelineChrome + m.ruler + 2 * LANE_HEIGHT + SCROLLBAR + map);
  const max = Math.max(min, Math.floor(Math.min(m.windowHeight * TIMELINE_MAX_SHARE, m.available - m.previewChrome - PREVIEW_MIN)));
  const standard = clampSize(Math.min(m.windowHeight * TIMELINE_DEFAULT_SHARE, TIMELINE_DEFAULT_MAX) + map, min, max);
  return { min, max, standard };
}

/** A altura de agora: a escolhida pela pessoa (dentro dos limites desta janela) ou o padrão. */
export const timelineHeight = (chosen: number | undefined, l: Limits) => (chosen === undefined ? l.standard : clampSize(chosen, l.min, l.max));

// ---------- janela de keyframes ----------

export const KEYFRAMES_MIN = 150;

/** Limites da janela de keyframes: no máximo até um pouco abaixo da barra do alto. */
export function keyframesLimits(bottom: number, titlebarBottom: number) {
  const max = Math.max(KEYFRAMES_MIN, Math.floor(bottom - titlebarBottom - 8));
  return { min: KEYFRAMES_MIN, max };
}
