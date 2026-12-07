// Modelo de dados do projeto. Tudo aqui é JSON puro: é o que vai para o arquivo
// .diretor.json, para o histórico de desfazer e (resumido) para o Claude.

import { DEFAULT_VOICE, normalizeVoice, type VoiceSettings } from './audio/voice';
import { PROPS, sortedKeyframes } from './properties';
import { latticeOk } from './color/cube';
import { dropOrphanTransitions, normalizeTransition, type Transition } from './transitions';

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold';
export const EASINGS: Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold'];

/** Ponto de animação. `t` é em segundos, relativo ao início do clipe. */
export interface Keyframe {
  id: string;
  t: number;
  v: number;
  /** Suavização do trecho que vai deste ponto até o próximo. */
  ease: Easing;
  /** Agrupa pontos de uma mesma animação (ex.: "entrada", "saida"). */
  group?: string;
}

/** Propriedade animável: valor fixo ou pontos de animação. */
export interface AnimProp {
  value: number;
  keyframes: Keyframe[];
}

export type ClipKind = 'video' | 'title' | 'caption' | 'audio';
export type TrackKind = 'video' | 'text' | 'captions' | 'audio';

export interface TextStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  /** Cor da caixa atrás do texto; vazio = sem caixa. */
  background: string;
  align: 'left' | 'center' | 'right';
  shadow: boolean;
}

export type CaptionPreset = 'padrao' | 'caixa' | 'destaque';

interface ClipBase {
  id: string;
  kind: ClipKind;
  trackId: string;
  name: string;
  /** Início na linha do tempo (s). */
  start: number;
  /** Duração na linha do tempo (s). */
  duration: number;
  /** Propriedades animáveis, por nome (ver properties.ts). */
  props: Record<string, AnimProp>;
}

interface MediaClipBase extends ClipBase {
  mediaId: string;
  /** Ponto de entrada no arquivo original (s): o "aparar início". */
  in: number;
  /** Sem som (o volume em dB fica em props.volume, animável). */
  muted: boolean;
  /** Som entrando e saindo aos poucos (s), no começo e no fim do pedaço. */
  fadeIn: number;
  fadeOut: number;
}

/** Ponto de uma curva de cor: [entrada, saída], de 0 a 1. */
export type CurvePoint = [number, number];
/** Curvas da tela Cor: a geral e uma por canal (sem a curva, reta). */
export type ColorCurves = Partial<Record<'master' | 'r' | 'g' | 'b', CurvePoint[]>>;

/**
 * Cor do clipe que não é número animável: as curvas e o look (pronto ou LUT .cube do projeto).
 * Os controles numéricos (temperatura, contraste, rodas...) são propriedades em `props`.
 */
export interface ClipColor {
  curves?: ColorCurves;
  /** Look: id de um look pronto (cinema, quente...) ou de uma LUT do projeto; intensidade de 0 a 100. */
  look?: { id: string; amount: number };
}

export interface VideoClip extends MediaClipBase {
  kind: 'video';
  color?: ClipColor;
  /** Transição na emenda com o vídeo que começa onde este termina (ver transitions.ts). */
  transitionOut?: Transition;
}

/** Som sem imagem (música, locução) numa faixa de áudio. */
export interface AudioClip extends MediaClipBase {
  kind: 'audio';
}

/** Clipe que toca um arquivo (tem `in`, som e volume). */
export type MediaClip = VideoClip | AudioClip;
export const isMediaClip = (c: Clip): c is MediaClip => c.kind === 'video' || c.kind === 'audio';

export interface TitleClip extends ClipBase {
  kind: 'title';
  text: string;
  style: TextStyle;
}

export interface CaptionClip extends ClipBase {
  kind: 'caption';
  text: string;
  preset: CaptionPreset;
  style: TextStyle;
}

export type Clip = VideoClip | TitleClip | CaptionClip | AudioClip;
/** Clipe que aparece na imagem. */
export type VisualClip = VideoClip | TitleClip | CaptionClip;

export interface MediaItem {
  id: string;
  /** Caminho absoluto do arquivo original. O original nunca é alterado. */
  path: string;
  name: string;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

/** LUT 3D importada de um .cube (o arquivo não é preciso depois: a grade fica no projeto). */
export interface LutItem {
  id: string;
  name: string;
  /** Pontos por eixo (33). */
  size: number;
  /** RGB 8 bits, vermelho mais rápido, em base64. */
  data: string;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  hidden: boolean;
  locked: boolean;
  /** Volume da faixa no mixer (dB, −60 a +12). Na faixa de vídeo é a Voz; na de áudio, a Música. */
  gainDb: number;
  /** Som da faixa desligado (a imagem continua). */
  muted: boolean;
}

/** Som do projeto inteiro (tela Áudio). */
export interface ProjectAudio {
  /** Fader Geral (dB, −60 a +12). */
  masterDb: number;
  /** Som cruzado nas emendas (ms, 0 a 150): cada lado continua um pouco além do corte. */
  crossfadeMs: number;
  /** Voz recomendada: limpeza da fala no som dos vídeos (faixa Voz). */
  voice: VoiceSettings;
  /** Abaixar a música quando a pessoa fala (ducking): ligado e quanto (dB, −24 a −3). */
  duck: { on: boolean; depthDb: number };
}

export const DEFAULT_DUCK = { on: true, depthDb: -12 };
export const DEFAULT_AUDIO: ProjectAudio = { masterDb: 0, crossfadeMs: 60, voice: DEFAULT_VOICE, duck: DEFAULT_DUCK };
export const GAIN_MIN_DB = -60;
export const GAIN_MAX_DB = 12;
export const CROSSFADE_MAX_MS = 150;

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
}

export interface Project {
  schema: 'diretor.project';
  version: 1;
  id: string;
  name: string;
  /** Aumenta a cada mudança gravada (manual ou aprovada). */
  revision: number;
  settings: ProjectSettings;
  media: MediaItem[];
  /** Ordem de desenho: do fundo (índice 0) para a frente. */
  tracks: Track[];
  clips: Clip[];
  audio: ProjectAudio;
  /** LUTs importadas (tela Cor). */
  luts?: LutItem[];
}

let idCounter = 0;
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${rand}`;
}

export function createProject(name = 'Sem título'): Project {
  return {
    schema: 'diretor.project',
    version: 1,
    id: newId('prj'),
    name,
    revision: 0,
    settings: { width: 1280, height: 720, fps: 30 },
    media: [],
    tracks: [
      { id: 'trk_video', kind: 'video', name: 'Vídeo', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_text', kind: 'text', name: 'Texto', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_captions', kind: 'captions', name: 'Legendas', hidden: false, locked: false, gainDb: 0, muted: false },
      { id: 'trk_music', kind: 'audio', name: 'Música', hidden: false, locked: false, gainDb: -12, muted: false },
    ],
    clips: [],
    audio: { ...DEFAULT_AUDIO, voice: { ...DEFAULT_VOICE }, duck: { ...DEFAULT_DUCK } },
  };
}

export function projectDuration(p: Project): number {
  let end = 0;
  for (const c of p.clips) end = Math.max(end, c.start + c.duration);
  return end;
}

export function findClip(p: Project, id: string): Clip | undefined {
  return p.clips.find((c) => c.id === id);
}

export function findTrack(p: Project, id: string): Track | undefined {
  return p.tracks.find((t) => t.id === id);
}

export function trackForKind(p: Project, kind: ClipKind): Track | undefined {
  return p.tracks.find((t) => t.kind === trackKindOf(kind));
}

export const trackKindOf = (kind: ClipKind): TrackKind => (kind === 'video' ? 'video' : kind === 'title' ? 'text' : kind === 'audio' ? 'audio' : 'captions');

export function defaultTitleStyle(): TextStyle {
  return {
    fontFamily: 'Segoe UI, Inter, Arial, sans-serif',
    fontSize: 72,
    fontWeight: 800,
    color: '#ffffff',
    background: '',
    align: 'center',
    shadow: true,
  };
}

export function captionStyleForPreset(preset: CaptionPreset): TextStyle {
  const base: TextStyle = {
    fontFamily: 'Segoe UI, Inter, Arial, sans-serif',
    fontSize: 34,
    fontWeight: 600,
    color: '#ffffff',
    background: 'rgba(0,0,0,0.55)',
    align: 'center',
    shadow: false,
  };
  if (preset === 'padrao') return { ...base, background: '', shadow: true };
  if (preset === 'destaque') return { ...base, color: '#0b1d2b', background: '#bfe3ff', fontWeight: 700 };
  return base;
}

const PROP_NAMES: Record<ClipKind, string[]> = {
  video: ['x', 'y', 'scale', 'opacity', 'volume'],
  title: ['x', 'y', 'scale', 'opacity'],
  // Na legenda, y anda a partir da posição normal dela (embaixo).
  caption: ['y', 'opacity'],
  audio: ['volume'],
};
const PROP_DEFAULT: Record<string, number> = { x: 0, y: 0, scale: 1, opacity: 1, volume: 0 };
const clampDb = (v: number) => Math.min(GAIN_MAX_DB, Math.max(GAIN_MIN_DB, v));
/** Volume antigo (0 a 1) em dB. */
export const linToDb = (v: number) => (v > 0 ? clampDb(20 * Math.log10(v)) : GAIN_MIN_DB);

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);

function normalizeStyle(raw: unknown, base: TextStyle): TextStyle {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof TextStyle, unknown>>;
  const align = s.align === 'left' || s.align === 'right' || s.align === 'center' ? s.align : base.align;
  return {
    fontFamily: str(s.fontFamily, base.fontFamily) || base.fontFamily,
    fontSize: Math.min(400, Math.max(6, num(s.fontSize, base.fontSize))),
    fontWeight: Math.min(1000, Math.max(100, num(s.fontWeight, base.fontWeight))),
    color: str(s.color, base.color) || base.color,
    background: str(s.background, base.background),
    align,
    shadow: typeof s.shadow === 'boolean' ? s.shadow : base.shadow,
  };
}

/**
 * Valida e normaliza um projeto lido do disco: estrutura quebrada vira um erro
 * claro (em vez de travar a prévia depois); detalhes faltando recebem o padrão.
 */
export function parseProject(json: unknown): Project {
  const p = json as Record<string, any>;
  if (!p || typeof p !== 'object' || p.schema !== 'diretor.project' || p.version !== 1) {
    throw new Error('Arquivo não é um projeto do Diretor (versão 1).');
  }
  if (!Array.isArray(p.clips) || !Array.isArray(p.tracks) || !Array.isArray(p.media)) {
    throw new Error('Projeto corrompido: faltam faixas, clipes ou mídias.');
  }
  const bad = (m: string): never => {
    throw new Error(`Projeto corrompido: ${m}`);
  };
  const st = p.settings ?? {};
  const settings: ProjectSettings = { width: num(st.width, 0), height: num(st.height, 0), fps: num(st.fps, 0) };
  if (settings.width < 16 || settings.height < 16 || settings.width > 3840 || settings.height > 3840 || settings.fps < 1 || settings.fps > 120)
    bad('formato do vídeo (largura, altura ou fps) inválido.');

  const media: MediaItem[] = p.media.map((m: any, i: number) => {
    if (!m || typeof m.id !== 'string' || typeof m.path !== 'string' || !(num(m.duration, 0) > 0)) bad(`mídia ${i + 1} sem id, caminho ou duração.`);
    return {
      id: m.id,
      path: m.path,
      name: str(m.name, m.path.split(/[\\/]/).pop() ?? m.path),
      duration: m.duration,
      width: num(m.width, 0),
      height: num(m.height, 0),
      hasAudio: m.hasAudio === true,
    };
  });

  const tracks: Track[] = p.tracks
    .filter((t: any) => t && typeof t.id === 'string' && ['video', 'text', 'captions', 'audio'].includes(t.kind))
    .map((t: any) => ({
      id: t.id,
      kind: t.kind,
      name: str(t.name, t.kind),
      hidden: t.hidden === true,
      locked: t.locked === true,
      gainDb: clampDb(num(t.gainDb, t.kind === 'audio' ? -12 : 0)),
      muted: t.muted === true,
    }));
  for (const def of createProject().tracks) if (!tracks.some((t) => t.kind === def.kind)) tracks.push(def);

  const ids = new Set<string>();
  const clips: Clip[] = p.clips.map((c: any, i: number) => {
    if (!c || typeof c.id !== 'string' || !['video', 'title', 'caption', 'audio'].includes(c.kind)) bad(`clipe ${i + 1} sem id ou tipo.`);
    if (ids.has(c.id)) bad(`clipe "${c.id}" repetido.`);
    ids.add(c.id);
    const kind = c.kind as ClipKind;
    const start = num(c.start, -1);
    const duration = num(c.duration, 0);
    if (start < 0 || duration <= 0) bad(`clipe "${c.id}" com início ou duração inválidos.`);
    const tk = trackKindOf(kind);
    const track = tracks.find((t) => t.id === c.trackId && t.kind === tk) ?? tracks.find((t) => t.kind === tk)!;
    const props: Record<string, AnimProp> = {};
    // As de cor só existem quando mudaram (sem elas, vale o padrão).
    const sparse = PROPS.filter((d) => d.sparse && d.kinds.includes(kind) && c.props?.[d.name] && typeof c.props[d.name] === 'object').map((d) => d.name);
    for (const name of [...PROP_NAMES[kind], ...sparse]) {
      const ap = c.props?.[name];
      const keyframes: Keyframe[] = Array.isArray(ap?.keyframes)
        ? ap.keyframes
            .filter((k: any) => k && typeof k.id === 'string' && Number.isFinite(k.t) && Number.isFinite(k.v))
            .map((k: any) => ({
              id: k.id,
              t: k.t,
              v: k.v,
              ease: EASINGS.includes(k.ease) ? k.ease : 'linear',
              ...(typeof k.group === 'string' && k.group ? { group: k.group } : {}),
            }))
        : [];
      // Projeto de antes do motor de áudio: o volume era um número de 0 a 1 no clipe.
      const fallback = name === 'volume' && !ap && typeof c.volume === 'number' ? linToDb(Math.min(1, Math.max(0, c.volume))) : (PROP_DEFAULT[name] ?? 0);
      props[name] = { value: num(ap?.value, fallback), keyframes: sortedKeyframes(keyframes) };
    }
    const base = { id: c.id, trackId: track.id, name: str(c.name, ''), start, duration, props };
    if (kind === 'video' || kind === 'audio') {
      if (!media.some((m) => m.id === c.mediaId)) bad(`o ${kind === 'video' ? 'vídeo' : 'áudio'} "${c.id}" aponta para uma mídia que não está no projeto.`);
      const fade = (v: unknown) => Math.min(duration / 2, Math.max(0, num(v, 0)));
      const mc = { ...base, mediaId: c.mediaId as string, in: Math.max(0, num(c.in, 0)), muted: c.muted === true, fadeIn: fade(c.fadeIn), fadeOut: fade(c.fadeOut) };
      if (kind === 'audio') return { ...mc, kind } satisfies AudioClip;
      const color = normalizeColor(c.color);
      const tr = normalizeTransition(c.transitionOut);
      return { ...mc, kind, ...(color ? { color } : {}), ...(tr ? { transitionOut: tr } : {}) } satisfies VideoClip;
    }
    const text = str(c.text, '');
    if (kind === 'title') return { ...base, kind, text, style: normalizeStyle(c.style, defaultTitleStyle()) } satisfies TitleClip;
    const preset: CaptionPreset = ['padrao', 'caixa', 'destaque'].includes(c.preset) ? c.preset : 'caixa';
    return { ...base, kind, text, preset, style: normalizeStyle(c.style, captionStyleForPreset(preset)) } satisfies CaptionClip;
  });

  const luts: LutItem[] = Array.isArray(p.luts)
    ? p.luts
        .filter((l: any) => l && typeof l.id === 'string' && l.id && latticeOk(l.size, l.data))
        .map((l: any) => ({ id: l.id, name: str(l.name, 'LUT') || 'LUT', size: l.size, data: l.data }))
    : [];
  const project: Project = {
    schema: 'diretor.project',
    version: 1,
    id: str(p.id, newId('prj')) || newId('prj'),
    name: str(p.name, 'Sem título') || 'Sem título',
    revision: Math.max(0, Math.floor(num(p.revision, 0))),
    settings,
    media,
    tracks,
    clips,
    audio: {
      masterDb: clampDb(num(p.audio?.masterDb, DEFAULT_AUDIO.masterDb)),
      crossfadeMs: Math.min(CROSSFADE_MAX_MS, Math.max(0, Math.round(num(p.audio?.crossfadeMs, DEFAULT_AUDIO.crossfadeMs)))),
      voice: normalizeVoice(p.audio?.voice),
      duck: {
        on: typeof p.audio?.duck?.on === 'boolean' ? p.audio.duck.on : DEFAULT_DUCK.on,
        depthDb: Math.min(-3, Math.max(-24, num(p.audio?.duck?.depthDb, DEFAULT_DUCK.depthDb))),
      },
    },
    ...(luts.length ? { luts } : {}),
  };
  // Uma transição só existe numa emenda: a que ficou sem o vídeo do outro lado sai.
  dropOrphanTransitions(project);
  return project;
}

/** Curva válida: 2 a 8 pontos de 0 a 1, com a entrada sempre crescendo. */
export function curveOk(pts: unknown): pts is CurvePoint[] {
  if (!Array.isArray(pts) || pts.length < 2 || pts.length > 8) return false;
  let last = -1;
  for (const pt of pts) {
    if (!Array.isArray(pt) || pt.length !== 2 || !pt.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) return false;
    if (pt[0] <= last + 1e-4) return false;
    last = pt[0];
  }
  return true;
}

function normalizeColor(raw: any): ClipColor | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: ClipColor = {};
  if (raw.curves && typeof raw.curves === 'object') {
    const curves: ColorCurves = {};
    for (const ch of ['master', 'r', 'g', 'b'] as const) if (curveOk(raw.curves[ch])) curves[ch] = raw.curves[ch].map((pt: CurvePoint) => [pt[0], pt[1]]);
    if (Object.keys(curves).length) out.curves = curves;
  }
  if (raw.look && typeof raw.look.id === 'string' && raw.look.id) out.look = { id: raw.look.id, amount: Math.min(100, Math.max(0, num(raw.look.amount, 100))) };
  return out.curves || out.look ? out : null;
}
