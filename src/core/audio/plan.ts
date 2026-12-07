// Motor de áudio, parte 1: o plano. Do projeto (com o rascunho, se houver) sai a
// lista de trechos de som a tocar, em amostras a 48 kHz, com tudo o que o ganho
// precisa. Puro e sem estado: a prévia e a exportação compilam o mesmo plano e o
// mesmo mixer (mix.ts) soma as mesmas amostras, então o que se ouve é o que sai.

import { type AnimProp, type Project, type VideoClip, DEFAULT_AUDIO, GAIN_MIN_DB } from '../model';
import { SAMPLE_RATE } from '../time';
import { sourceOf, voiceChain } from './voice';

/** Borda sem vizinho (começo ou fim de som ao lado do silêncio): rampa curtinha contra estalo. */
export const EDGE_FADE_FRAMES = Math.round(0.003 * SAMPLE_RATE);

export interface PlanSegment {
  /** Arquivo de onde vem o som. */
  path: string;
  /** Cadeia da Voz recomendada aplicada a este som (null: o som original). */
  fx: string | null;
  /** O que o leitor de PCM lê: o caminho, ou o caminho com a cadeia (o som processado). */
  source: string;
  /** Começo do pedaço na linha do tempo e no arquivo, e o tamanho (amostras). */
  tl0: number;
  src0: number;
  n: number;
  /** Amostras lidas além das bordas, para o som cruzado com o vizinho. */
  pre: number;
  post: number;
  /** Rampa de entrada e de saída nas bordas (amostras): igual-potência quando cruza, linear curta senão. */
  edgeIn: { len: number; cross: boolean };
  edgeOut: { len: number; cross: boolean };
  /** Volume (dB) do clipe, animável, em segundos relativos ao começo do clipe. */
  volume: AnimProp;
  /** Começo do clipe inteiro (o pedaço pode ser só parte dele) e fades do clipe, em amostras. */
  clipStart: number;
  clipEnd: number;
  fadeIn: number;
  fadeOut: number;
  /** Ganho fixo: faixa × geral (linear). */
  gain: number;
}

export interface AudioPlan {
  segments: PlanSegment[];
  /** Total de amostras da linha do tempo. */
  frames: number;
}

const fr = (t: number) => Math.round(t * SAMPLE_RATE);
export const dbToLin = (db: number) => (db <= GAIN_MIN_DB ? 0 : Math.pow(10, db / 20));

/** Pedaços de vídeo que soam: sem mudo, faixa visível e com som, mídia com som. */
export function audibleClips(p: Project): VideoClip[] {
  const media = new Map(p.media.map((m) => [m.id, m]));
  return p.clips.filter((c): c is VideoClip => {
    if (c.kind !== 'video' || c.muted || !media.get(c.mediaId)?.hasAudio) return false;
    const t = p.tracks.find((x) => x.id === c.trackId);
    return !!t && !t.hidden && !t.muted && t.gainDb > GAIN_MIN_DB;
  });
}

/** Volume do clipe sem nada (sem pontos e no −60): não entra no plano. */
const silent = (ap: AnimProp | undefined) => !!ap && ap.keyframes.length === 0 && ap.value <= GAIN_MIN_DB;

export function compileAudioPlan(p: Project): AudioPlan {
  const audio = p.audio ?? DEFAULT_AUDIO;
  const master = dbToLin(audio.masterDb);
  const media = new Map(p.media.map((m) => [m.id, m]));
  let end = 0;
  for (const c of p.clips) end = Math.max(end, c.start + c.duration);
  const frames = fr(end);
  if (master === 0) return { segments: [], frames };
  const segs: PlanSegment[] = [];
  const voiceFx = voiceChain(audio.voice);
  for (const c of audibleClips(p)) {
    if (silent(c.props.volume)) continue;
    const m = media.get(c.mediaId)!;
    const track = p.tracks.find((t) => t.id === c.trackId)!;
    const tl0 = fr(c.start);
    const n = fr(c.start + c.duration) - tl0;
    if (n <= 0) continue;
    // A Voz recomendada vale para o som dos vídeos (a faixa Voz).
    const fx = track.kind === 'video' ? voiceFx : null;
    segs.push({
      path: m.path,
      fx,
      source: sourceOf(m.path, fx),
      tl0,
      src0: fr(c.in),
      n,
      pre: 0,
      post: 0,
      edgeIn: { len: 0, cross: false },
      edgeOut: { len: 0, cross: false },
      volume: c.props.volume ?? { value: 0, keyframes: [] },
      clipStart: tl0,
      clipEnd: tl0 + n,
      fadeIn: fr(c.fadeIn ?? 0),
      fadeOut: fr(c.fadeOut ?? 0),
      gain: dbToLin(track.gainDb) * master,
    });
  }
  segs.sort((a, b) => a.tl0 - b.tl0 || a.src0 - b.src0);
  // Bordas: cada fim que encosta no começo de outro pedaço é uma emenda.
  const half = Math.round((Math.min(150, Math.max(0, audio.crossfadeMs)) / 2 / 1000) * SAMPLE_RATE);
  const mediaFrames = new Map(p.media.map((m) => [m.path, fr(m.duration)]));
  const startsAt = new Map<number, PlanSegment[]>();
  for (const s of segs) {
    const k = s.tl0;
    startsAt.set(k, [...(startsAt.get(k) ?? []), s]);
  }
  const joined = new Set<PlanSegment>();
  const hasNext = new Set<PlanSegment>();
  const findNext = (s: PlanSegment): PlanSegment | undefined => {
    const e = s.tl0 + s.n;
    for (const k of [e, e - 1, e + 1]) {
      const hit = startsAt.get(k)?.find((x) => x !== s && !joined.has(x));
      if (hit) return hit;
    }
    return undefined;
  };
  for (const s of segs) {
    const nx = findNext(s);
    if (!nx) continue;
    joined.add(nx);
    hasNext.add(s);
    // Continua o mesmo arquivo do ponto exato (dividir sem cortar): sem rampa nenhuma, sai igual a um pedaço só.
    if (nx.source === s.source && Math.abs(nx.src0 - (s.src0 + s.n)) <= 1) continue;
    const total = mediaFrames.get(s.path) ?? Infinity;
    const canCross = half > 0 && s.src0 + s.n + half <= total && nx.src0 - half >= 0;
    if (canCross) {
      // Som cruzado: o de antes continua `half` depois do corte e o de depois começa `half` antes.
      s.post = half;
      nx.pre = half;
      s.edgeOut = { len: 2 * half, cross: true };
      nx.edgeIn = { len: 2 * half, cross: true };
    } else {
      s.edgeOut = { len: EDGE_FADE_FRAMES, cross: false };
      nx.edgeIn = { len: EDGE_FADE_FRAMES, cross: false };
    }
  }
  for (const s of segs) {
    if (!joined.has(s)) s.edgeIn = { len: EDGE_FADE_FRAMES, cross: false };
    if (!hasNext.has(s)) s.edgeOut = { len: EDGE_FADE_FRAMES, cross: false };
  }
  return { segments: segs, frames };
}


/** Ganho do desenho da onda: volume do pedaço (sem a animação) × faixa × geral, até 2×; mudo fica baixinho. */
export function clipGain(p: Project, c: VideoClip): number {
  const t = p.tracks.find((x) => x.id === c.trackId);
  if (t?.muted) return 0.12;
  return Math.min(2, dbToLin(c.props.volume?.value ?? 0) * dbToLin(t?.gainDb ?? 0) * dbToLin((p.audio ?? DEFAULT_AUDIO).masterDb));
}
