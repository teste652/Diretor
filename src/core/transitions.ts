// Transições entre dois vídeos seguidos. A transição fica guardada na emenda (no
// vídeo de antes, `transitionOut`), nunca como clipes sobrepostos: a linha do
// tempo não muda de tamanho, a validação "sem buraco" e o plano de som continuam
// valendo, e dividir ou apagar trechos leva a transição junto com a emenda.
//
// Centrada no corte: metade da duração usa a sobra do vídeo de antes depois do fim
// dele e metade a sobra do de depois antes do começo dele. Sem sobra (um vídeo
// importado inteiro), o último ou o primeiro quadro fica parado, com aviso.
//
// Puro (sem DOM): a prévia, a exportação, o compositor da placa de vídeo, o cache
// de render e o plano de som leem as mesmas emendas daqui.

import { clipsEpoch } from './epoch';
import { rootProject } from './attach';
import { originalId } from './layerExtras';
import { byLevel, gatheredPlaces, hasTogether, levelPath } from './stack';
import { type Clip, type EffectClip, isOffImageTrack, type Project, type VideoClip, type VisualClip } from './model';
import { FRAME_SLACK, SAME_T } from './time';
import { shownSource, sourceEnd, speedOf, toSource } from './speed';

export type TransitionType =
  | 'dissolve'
  | 'fadeBlack'
  | 'flashWhite'
  | 'push'
  | 'slide'
  | 'wipe'
  | 'iris'
  | 'zoom'
  | 'whip'
  | 'blurDissolve'
  | 'zoomBlur'
  | 'lightLeak'
  | 'filmBurn'
  | 'spin'
  | 'speedRamp';

/** Para onde a imagem anda (empurrar, deslizar, cortina, chicote): "left" = a imagem nova entra pela direita e anda para a esquerda. */
export type TransitionDirection = 'left' | 'right' | 'up' | 'down';

export interface Transition {
  type: TransitionType;
  /** Duração (s), centrada no corte. */
  duration: number;
  direction?: TransitionDirection;
}

export type TransitionGroup = 'basica' | 'premium' | 'luz';

export interface TransitionDef {
  id: TransitionType;
  label: string;
  group: TransitionGroup;
  /** Duração padrão (s). */
  duration: number;
  /** Aceita direção. */
  directional: boolean;
  /** A direção é o sentido do giro: só "right" (horário) e "left" (anti-horário). */
  turns?: boolean;
  /** Uma frase sobre o efeito (dica do botão e ajuda do Claude). */
  hint: string;
}

export const TRANSITIONS: TransitionDef[] = [
  { id: 'dissolve', label: 'Dissolver', group: 'basica', duration: 0.8, directional: false, hint: 'uma imagem se mistura na outra' },
  { id: 'fadeBlack', label: 'Pelo preto', group: 'basica', duration: 1, directional: false, hint: 'escurece até o preto e clareia na cena nova' },
  { id: 'flashWhite', label: 'Flash branco', group: 'basica', duration: 0.5, directional: false, hint: 'um clarão branco esconde o corte' },
  { id: 'push', label: 'Empurrar', group: 'basica', duration: 0.6, directional: true, hint: 'a cena nova empurra a antiga para fora' },
  { id: 'slide', label: 'Deslizar', group: 'basica', duration: 0.6, directional: true, hint: 'a cena nova desliza por cima da antiga' },
  { id: 'wipe', label: 'Cortina', group: 'basica', duration: 0.7, directional: true, hint: 'uma linha suave atravessa a tela trocando a cena' },
  { id: 'iris', label: 'Círculo', group: 'basica', duration: 0.7, directional: false, hint: 'a cena nova abre num círculo do meio para fora' },
  { id: 'zoom', label: 'Zoom', group: 'basica', duration: 0.5, directional: false, hint: 'mergulha na cena antiga e sai da nova' },
  { id: 'whip', label: 'Chicote', group: 'premium', duration: 0.4, directional: true, hint: 'giro rápido de câmera com rastro de movimento' },
  { id: 'blurDissolve', label: 'Desfoque cruzado', group: 'premium', duration: 0.8, directional: false, hint: 'a cena antiga desfoca enquanto a nova entra em foco' },
  { id: 'zoomBlur', label: 'Zoom com desfoque', group: 'premium', duration: 0.5, directional: false, hint: 'zoom rápido com rastro do centro para fora' },
  { id: 'lightLeak', label: 'Vazamento de luz', group: 'luz', duration: 1.2, directional: false, hint: 'luz quente de filme passa pela tela na troca' },
  { id: 'filmBurn', label: 'Queima de filme', group: 'luz', duration: 1.2, directional: false, hint: 'a película queima em laranja e branco e revela a cena nova' },
  { id: 'spin', label: 'Giro', group: 'premium', duration: 0.6, directional: true, turns: true, hint: 'a cena antiga sai girando cada vez mais rápido e a nova chega girando e freia, com rastro' },
  { id: 'speedRamp', label: 'Rampa de velocidade', group: 'premium', duration: 0.8, directional: false, hint: 'o vídeo acelera até o corte e a cena nova chega rápida e freia; o som segue normal' },
];

export const TRANSITION_GROUPS: { id: TransitionGroup; label: string }[] = [
  { id: 'basica', label: 'Básicas' },
  { id: 'premium', label: 'Premium' },
  { id: 'luz', label: 'Luz e filme' },
];

export const DIRECTIONS: { id: TransitionDirection; label: string; arrow: string }[] = [
  { id: 'left', label: 'para a esquerda', arrow: '←' },
  { id: 'right', label: 'para a direita', arrow: '→' },
  { id: 'up', label: 'para cima', arrow: '↑' },
  { id: 'down', label: 'para baixo', arrow: '↓' },
];

/** Os dois sentidos do giro (transição "Giro"). */
export const TURNS: { id: TransitionDirection; label: string; arrow: string }[] = [
  { id: 'left', label: 'no sentido anti-horário', arrow: '↺' },
  { id: 'right', label: 'no sentido horário', arrow: '↻' },
];

/** Menor e maior duração (s). */
export const TRANSITION_MIN = 0.1;
export const TRANSITION_MAX = 4;

export const transitionDef = (type: string): TransitionDef | undefined => TRANSITIONS.find((d) => d.id === type);
export const isTransitionType = (v: unknown): v is TransitionType => typeof v === 'string' && TRANSITIONS.some((d) => d.id === v);
export const isDirection = (v: unknown): v is TransitionDirection => v === 'left' || v === 'right' || v === 'up' || v === 'down';

/** Uma transição na linha do tempo, já resolvida: os dois vídeos, a janela e o que falta de sobra. */
export interface TransitionSpan {
  a: VideoClip;
  b: VideoClip;
  type: TransitionType;
  direction: TransitionDirection;
  /** Onde fica o corte (fim de A = começo de B). */
  cut: number;
  /** Duração que vale (a pedida, limitada pelos dois vídeos). */
  duration: number;
  /** Janela [t0, t1) em que os dois aparecem. */
  t0: number;
  t1: number;
  /** Quanto da janela (s) o último quadro de A fica parado por falta de sobra no arquivo; o mesmo para o primeiro de B. */
  holdA: number;
  holdB: number;
  /** Semente estável dos efeitos com acaso (vazamento de luz, queima): o mesmo corte desenha sempre igual. */
  seed: number;
}

const isVideo = (c: Clip): c is VideoClip => c.kind === 'video';
/** A linha do vídeo na faixa Vídeo (o mesmo que videoRow do model, aqui sem importar valores de lá: model importa daqui). */
const videoRow = (c: Clip): number => (c.kind === 'video' ? (c.row ?? 0) : 0);

/**
 * O vídeo que começa onde `a` termina, na mesma faixa e na mesma linha dela (o primeiro na ordem do projeto, se houver
 * mais de um). Um vídeo de outra linha (por cima ou por baixo) não faz emenda com ele.
 */
export function partnerOf(p: Project, a: VideoClip): VideoClip | undefined {
  const end = a.start + a.duration;
  const row = videoRow(a);
  let best: VideoClip | undefined;
  for (const c of p.clips) {
    if (!isVideo(c) || c.id === a.id || c.trackId !== a.trackId || videoRow(c) !== row) continue;
    if (Math.abs(c.start - end) > SAME_T) continue;
    if (!best) best = c;
  }
  return best;
}

/** O vídeo que termina onde `b` começa e cuja transição de saída cai em `b`. */
export function incomingOf(p: Project, b: VideoClip): VideoClip | undefined {
  for (const c of p.clips) if (isVideo(c) && c.id !== b.id && c.transitionOut && partnerOf(p, c)?.id === b.id) return c;
  return undefined;
}

/** A maior duração possível na emenda de `a` com `b`: cada lado cede no máximo metade de si (duas transições num pedaço nunca se encostam). */
export function maxTransitionDuration(a: Clip, b: Clip): number {
  return Math.max(0, Math.min(TRANSITION_MAX, a.duration, b.duration));
}

function seedOf(a: VideoClip, b: VideoClip): number {
  // Pelo conteúdo dos dois lados (não pelo id nem pelo lugar): empurrar a emenda com um corte antes não muda o desenho.
  const s = `${a.mediaId}|${sourceEnd(a).toFixed(3)}|${b.mediaId}|${b.in.toFixed(3)}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

// ---------- rampa de velocidade ----------

/** Quantas vezes mais rápido o vídeo anda no corte. */
export const RAMP_PEAK = 4;
/** Quanto de arquivo (em s da linha do tempo) cada lado da rampa gasta além do tempo que passa. */
export const rampExtra = (duration: number): number => ((duration / 2) * (RAMP_PEAK - 1)) / 4;

/**
 * O instante que o vídeo mostra em `t` dentro da rampa e a velocidade dele ali. O de antes vai de 1× a RAMP_PEAK× até
 * o corte (adianta); o de depois começa atrasado o mesmo tanto, a RAMP_PEAK×, e chega a 1× no fim da janela.
 */
export function rampTime(s: TransitionSpan, side: 'a' | 'b', t: number): { t: number; rate: number } {
  const half = s.duration / 2;
  const q = Math.min(1, Math.max(0, (side === 'a' ? t - s.t0 : s.t1 - t) / half));
  const off = rampExtra(s.duration) * q ** 4;
  return { t: side === 'a' ? t + off : t - off, rate: 1 + (RAMP_PEAK - 1) * q ** 3 };
}

/** A rampa de velocidade em que o vídeo `c` está no instante `t` (só o lado que aparece: antes do corte, o de antes). */
export function rampAt(p: Project, c: Clip, t: number): { span: TransitionSpan; side: 'a' | 'b' } | undefined {
  if (c.kind !== 'video') return undefined;
  for (const s of transitionSpans(p)) {
    if (s.type !== 'speedRamp' || t < s.t0 - 1e-9 || t >= s.t1 - 1e-9) continue;
    if (s.a.id === c.id && t < s.cut - FRAME_SLACK) return { span: s, side: 'a' };
    if (s.b.id === c.id && t >= s.cut - FRAME_SLACK) return { span: s, side: 'b' };
  }
  return undefined;
}

const spanCache = new WeakMap<Project, TransitionSpan[]>();

/**
 * Transições do projeto, na ordem dos clipes. Só vale a que tem um vídeo do outro lado do corte, na mesma faixa.
 * Guardado por projeto (o projeto de uma revisão nunca muda: cada edição faz uma cópia).
 */
export function transitionSpans(p: Project): TransitionSpan[] {
  const hit = spanCache.get(p);
  if (hit) return hit;
  const media = new Map(p.media.map((m) => [m.id, m]));
  const out: TransitionSpan[] = [];
  for (const a of p.clips) {
    if (!isVideo(a) || !a.transitionOut) continue;
    const b = partnerOf(p, a);
    if (!b) continue;
    const tr = a.transitionOut;
    const duration = Math.min(tr.duration, maxTransitionDuration(a, b));
    if (!(duration >= TRANSITION_MIN - 1e-9)) continue;
    const cut = b.start;
    const half = duration / 2;
    const mA = media.get(a.mediaId);
    // Um quadro parado tem sobra sem fim (é o mesmo quadro antes e depois). A sobra conta no tempo da linha do tempo:
    // com velocidade, um segundo do arquivo dura 1/speed na tela.
    const tailA = a.freeze ? Infinity : mA ? (mA.duration - sourceEnd(a)) / speedOf(a) : Infinity;
    // Na rampa de velocidade cada lado só aparece no próprio pedaço, mas gasta mais arquivo do que o tempo que passa.
    const need = tr.type === 'speedRamp' ? rampExtra(duration) : half;
    out.push({
      a,
      b,
      type: tr.type,
      direction: tr.direction ?? 'left',
      cut,
      duration,
      t0: cut - half,
      t1: cut + half,
      holdA: Math.max(0, need - Math.max(0, tailA)),
      holdB: b.freeze ? 0 : Math.max(0, need - b.in / speedOf(b)),
      seed: seedOf(a, b),
    });
  }
  spanCache.set(p, out);
  return out;
}

/** A transição em que o instante `t` cai, com o vídeo `c` num dos lados. */
export function spanOf(spans: readonly TransitionSpan[], c: Clip, t: number): TransitionSpan | undefined {
  return spans.find((s) => (s.a.id === c.id || s.b.id === c.id) && t >= s.t0 - 1e-9 && t < s.t1 - 1e-9);
}

/** Andamento da transição no instante `t` (0 no começo da janela, 1 no fim). */
export function progressAt(s: TransitionSpan, t: number): number {
  return Math.min(1, Math.max(0, (t - s.t0) / s.duration));
}

/** Pedaço da linha do tempo em que o vídeo aparece: o dele mais as metades das transições dos dois lados. */
export function visualExtent(p: Project, c: Clip): [number, number] {
  let s = c.start;
  let e = c.start + c.duration;
  if (c.kind === 'video') {
    for (const sp of transitionSpans(p)) {
      // Na rampa de velocidade cada vídeo só aparece no próprio pedaço.
      if (sp.type === 'speedRamp') continue;
      if (sp.a.id === c.id) e = Math.max(e, sp.t1);
      if (sp.b.id === c.id) s = Math.min(s, sp.t0);
    }
  }
  return [s, e];
}

/** Margem para não parar exatamente no fim do arquivo (o Chromium não teria quadro ali). */
const END_MARGIN = 1e-3;

/** Tempo no arquivo do vídeo `c` no instante `t`, preso ao arquivo: fora dele, o primeiro ou o último quadro fica parado. */
export function heldSourceTime(p: Project, c: VideoClip, t: number): { src: number; hold: boolean; rate?: number } {
  const m = p.media.find((x) => x.id === c.mediaId);
  const last = m ? Math.max(0, m.duration - END_MARGIN) : Infinity;
  // Quadro parado: o mesmo quadro o tempo todo (o elemento fica parado nele, como o lado sem sobra de uma transição).
  if (c.freeze) return { src: Math.min(c.in, last), hold: true };
  // Na rampa de velocidade o arquivo anda mais rápido que o relógio: o instante mostrado é outro.
  const ramp = rampAt(p, c, t);
  const warp = ramp ? rampTime(ramp.span, ramp.side, t) : null;
  const raw = warp ? toSource(c, warp.t) : shownSource(c, t);
  if (raw < 0) return { src: 0, hold: true };
  if (raw > last) return { src: last, hold: true };
  return warp ? { src: raw, hold: false, rate: warp.rate } : { src: raw, hold: false };
}

/**
 * Uma camada do quadro: um clipe sozinho, os dois lados de uma transição ou um efeito de vídeo (que muda tudo o que já
 * foi desenhado embaixo dele).
 */
export type Layer = { kind: 'clip'; clip: VisualClip } | { kind: 'transition'; span: TransitionSpan; u: number } | { kind: 'effect'; clip: EffectClip };

/**
 * O que aparece no instante `t`, do fundo para a frente: os clipes à vista e, numa transição, os dois vídeos dela
 * como uma camada só, no lugar do que estaria à vista sem ela.
 */
/**
 * Os clipes na ordem de desenho de cada faixa: a do projeto e, na faixa Vídeo, linha por linha (a de baixo primeiro;
 * cada linha acima fica por cima). Guardado por lista de clipes: a prévia pede isto a cada quadro.
 */
const drawOrderCache = new WeakMap<readonly Clip[], readonly Clip[]>();
function drawOrder(clips: readonly Clip[]): readonly Clip[] {
  const hit = drawOrderCache.get(clips);
  if (hit) return hit;
  const out = clips.some((c) => videoRow(c) > 0) ? clips.map((c, i) => ({ c, i })).sort((x, y) => videoRow(x.c) - videoRow(y.c) || x.i - y.i).map((x) => x.c) : clips;
  drawOrderCache.set(clips, out);
  return out;
}

export function layersAt(p: Project, t: number, isActive: (c: Clip, t: number) => boolean): Layer[] {
  const out = trackLayers(p, t, isActive, transitionSpans(p));
  const places = drawPlaces(p);
  if (!places) return out;
  // Uma camada que não está na conta (não deve acontecer) fica logo depois da anterior.
  let last: number[] = [-1];
  return out
    .map((layer) => {
      const id = layer.kind === 'transition' ? layer.span.a.id : layer.clip.id;
      last = places.get(id) ?? places.get(originalId(id)) ?? last;
      return { layer, at: last };
    })
    .sort((a, b) => comparePlaces(a.at, b.at))
    .map((x) => x.layer);
}

export const comparePlaces = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};

const placesCache = new WeakMap<readonly Clip[], { epoch: number; n: number; tracks: string; places: Map<string, number[]> | null }>();
/** O lugar de cada camada na ordem de desenho, com os grupos `together` seguidos (null: nenhum grupo assim). */
export function drawPlaces(p: Project): Map<string, number[]> | null {
  const root = rootProject(p);
  const tracks = root.tracks.map((x) => x.id).join('|');
  const had = placesCache.get(root.clips);
  if (had && had.epoch === clipsEpoch() && had.n === root.clips.length && had.tracks === tracks) return had.places;
  let places: Map<string, number[]> | null = null;
  if (hasTogether(root.clips)) {
    const all = { ...root, tracks: root.tracks.map((x) => ({ ...x, hidden: false })) };
    const list = (levels: boolean) => trackLayers(all, 0, () => true, [], levels).flatMap((l) => (l.kind === 'transition' ? [] : [l.clip]));
    places = gatheredPlaces(root.clips, list(true), list(false));
  }
  placesCache.set(root.clips, { epoch: clipsEpoch(), n: root.clips.length, tracks, places });
  return places;
}

/** A ordem das faixas (e dos níveis), sem juntar os grupos. */
function trackLayers(p: Project, t: number, isActive: (c: Clip, t: number) => boolean, spans: TransitionSpan[], levels = true): Layer[] {
  const ordered = drawOrder(p.clips);
  const out: Layer[] = [];
  const added = new Set<TransitionSpan>();
  // Fundos (imagem ou forma "atrás do vídeo"): antes de tudo, na ordem das faixas e dos clipes.
  const behind = (c: Clip) => (c.kind === 'shape' || c.kind === 'image') && c.behind === true;
  for (const tr of p.tracks) {
    if (tr.hidden || isOffImageTrack(tr.kind)) continue;
    for (const c of p.clips) if (c.trackId === tr.id && behind(c) && isActive(c, t)) out.push({ kind: 'clip', clip: c as VisualClip });
  }
  // Vídeos "na frente das imagens" (VideoClip.front): entram logo depois da faixa Gráficos (escondida ou não).
  let front: Layer[] | null = null;
  let graphicsDone = false;
  const flush = () => {
    if (front) out.push(...front);
    front = null;
  };
  // Quem tem nível na frente (src/core/stack.ts) entra depois de todas as faixas, menos as legendas e os efeitos.
  const pathOf = levels ? levelPath(p) : () => undefined;
  const raised: { path: number[]; layer: Layer }[] = [];
  let raisedDone = false;
  const raise = () => {
    if (raised.length) out.push(...byLevel(raised).map((x) => x.layer));
    raised.length = 0;
    raisedDone = true;
  };
  for (const tr of p.tracks) {
    if (tr.kind === 'captions') raise();
    if (tr.kind === 'video') front = [];
    // Música, câmera e efeitos de som não aparecem na imagem.
    if (!tr.hidden && !isOffImageTrack(tr.kind)) {
      for (const c of ordered) {
        if (c.trackId !== tr.id || (c.kind === 'shape' && c.group) || c.kind === 'audio' || c.kind === 'camera' || c.kind === 'sfx' || behind(c)) continue;
        if (c.kind === 'effect') {
          if (isActive(c, t)) out.push({ kind: 'effect', clip: c });
          continue;
        }
        const path = raisedDone ? undefined : pathOf(c);
        if (path && c.kind !== 'video') {
          if (isActive(c, t)) raised.push({ path, layer: { kind: 'clip', clip: c } });
          continue;
        }
        const dest = c.kind === 'video' && front ? front : out;
        if (c.kind === 'video' && spans.length) {
          const s = spanOf(spans, c, t);
          // A rampa de velocidade não mistura os dois lados: cada vídeo aparece no próprio pedaço, só mais rápido.
          if (s && s.type !== 'speedRamp') {
            if (!added.has(s)) {
              added.add(s);
              // Numa transição, os dois lados ficam juntos: na frente, se um deles está na frente.
              (s.a.front || s.b.front ? dest : out).push({ kind: 'transition', span: s, u: progressAt(s, t) });
            }
            continue;
          }
        }
        if (isActive(c, t)) (c.kind === 'video' && c.front ? dest : out).push({ kind: 'clip', clip: c });
      }
    }
    // Gráficos antes do vídeo (uma ordem de faixas fora do padrão): "na frente" já é a vez do próprio vídeo.
    if (tr.kind === 'graphics' || (tr.kind === 'video' && graphicsDone)) flush();
    if (tr.kind === 'graphics') graphicsDone = true;
  }
  flush();
  raise();
  return out;
}

/** Cada vídeo que precisa de quadro no instante `t` e o ponto do arquivo dele (os da transição também). */
export function videosAt(p: Project, t: number, isActive: (c: Clip, t: number) => boolean): { clip: VideoClip; src: number; hold: boolean; rate?: number }[] {
  const out: { clip: VideoClip; src: number; hold: boolean; rate?: number }[] = [];
  for (const l of layersAt(p, t, isActive)) {
    if (l.kind === 'clip') {
      if (l.clip.kind === 'video') out.push({ clip: l.clip, ...heldSourceTime(p, l.clip, t) });
    } else if (l.kind === 'transition') for (const c of [l.span.a, l.span.b]) out.push({ clip: c, ...heldSourceTime(p, c, t) });
  }
  return out;
}

/**
 * Tira as transições que ficaram sem emenda (o vídeo de depois saiu ou o de antes mudou de lugar). Muda `p`.
 * Devolve quantas saíram.
 */
export function dropOrphanTransitions(p: Project): number {
  let n = 0;
  for (const c of p.clips) {
    if (!isVideo(c) || !c.transitionOut) continue;
    if (!partnerOf(p, c)) {
      delete c.transitionOut;
      n++;
    }
  }
  return n;
}

/** A emenda mais perto do instante `at` (até 0,25 s): o vídeo de antes dela. */
export function seamNear(p: Project, at: number, tol = 0.25): VideoClip | undefined {
  let best: VideoClip | undefined;
  let bestD = Infinity;
  for (const c of p.clips) {
    if (!isVideo(c) || !partnerOf(p, c)) continue;
    const d = Math.abs(c.start + c.duration - at);
    if (d <= tol + 1e-9 && d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

/** Texto curto da transição (cartões, linha do tempo e resumo para o Claude). */
export function transitionLabel(tr: Transition): string {
  const d = transitionDef(tr.type);
  const dir = d?.directional ? ` ${(d.turns ? TURNS : DIRECTIONS).find((x) => x.id === (tr.direction ?? 'left'))?.arrow ?? ''}` : '';
  return `${d?.label ?? tr.type}${dir} ${tr.duration.toFixed(1).replace('.', ',')} s`;
}

/** Normaliza uma transição lida do disco (ou null se não serve). */
export function normalizeTransition(raw: unknown): Transition | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isTransitionType(r.type)) return null;
  const d = typeof r.duration === 'number' && Number.isFinite(r.duration) ? r.duration : transitionDef(r.type)!.duration;
  const out: Transition = { type: r.type, duration: Math.min(TRANSITION_MAX, Math.max(TRANSITION_MIN, Math.round(d * 1000) / 1000)) };
  if (isDirection(r.direction) && transitionDef(r.type)!.directional) out.direction = r.direction;
  return out;
}

/** Ids dos clipes de uma transição (para a seleção e para a dica). */
export function spanForClip(p: Project, aId: string): TransitionSpan | undefined {
  return transitionSpans(p).find((s) => s.a.id === aId);
}

/** O par da emenda depois do vídeo `aId`, com ou sem transição (null se não há vídeo logo depois). */
export function seamAfter(p: Project, aId: string): { a: VideoClip; b: VideoClip } | null {
  const a = p.clips.find((c) => c.id === aId);
  if (!a || a.kind !== 'video') return null;
  const b = partnerOf(p, a);
  return b ? { a, b } : null;
}

const seamCache = new WeakMap<Project, { a: VideoClip; b: VideoClip; at: number }[]>();

/** Emendas entre vídeos seguidos da mesma faixa (onde cabe uma transição), em ordem de tempo. */
export function videoSeams(p: Project): { a: VideoClip; b: VideoClip; at: number }[] {
  const hit = seamCache.get(p);
  if (hit) return hit;
  // Por faixa e linha: a emenda é entre vídeos seguidos da mesma linha.
  const byTrack = new Map<string, VideoClip[]>();
  for (const c of p.clips) {
    if (!isVideo(c)) continue;
    const key = `${c.trackId}|${videoRow(c)}`;
    const list = byTrack.get(key);
    if (list) list.push(c);
    else byTrack.set(key, [c]);
  }
  const out: { a: VideoClip; b: VideoClip; at: number }[] = [];
  for (const list of byTrack.values()) {
    // Por começo: para cada vídeo, o primeiro (na ordem do projeto) que começa onde ele termina.
    const starts = list.map((c, i) => ({ c, i })).sort((x, y) => x.c.start - y.c.start || x.i - y.i);
    for (const a of list) {
      const end = a.start + a.duration;
      let lo = 0;
      let hi = starts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid].c.start < end - SAME_T) lo = mid + 1;
        else hi = mid;
      }
      let best: { c: VideoClip; i: number } | undefined;
      for (let k = lo; k < starts.length && starts[k].c.start <= end + SAME_T; k++) if (starts[k].c.id !== a.id && (!best || starts[k].i < best.i)) best = starts[k];
      if (best) out.push({ a, b: best.c, at: best.c.start });
    }
  }
  out.sort((x, y) => x.at - y.at);
  seamCache.set(p, out);
  return out;
}
