// Motor de áudio, parte 1: o plano. Do projeto (com o rascunho, se houver) sai a
// lista de trechos de som a tocar, em amostras a 48 kHz, com tudo o que o ganho
// precisa. Puro e sem estado: a prévia e a exportação compilam o mesmo plano e o
// mesmo mixer (mix.ts) soma as mesmas amostras, então o que se ouve é o que sai.

import { type AnimProp, type MediaClip, type Project, type SfxClip, type Track, DEFAULT_AUDIO, DEFAULT_DUCK, GAIN_MIN_DB, isMediaClip, isMusicClip, isVoiceClip } from '../model';
import { fxSpan } from '../clipFx';
import { SAMPLE_RATE } from '../time';
import { transitionSpans } from '../transitions';
import { evalProp } from '../properties';
import { sourceOf, voiceChain } from './voice';
import { type ClipSoundFx, soundFxChain, soundFxChains } from './soundFx';
import { echoSteps, echoTone } from './echo';
import { toneChain, toneThenFx } from './tone';
import { strokeSounds } from './keySound';
import { sourceEnd, speedOf, tempoFilter, toTimelineEven as toTimeline } from '../speed';

/** Borda sem vizinho (começo ou fim de som ao lado do silêncio): rampa curtinha contra estalo. */
export const EDGE_FADE_FRAMES = Math.round(0.003 * SAMPLE_RATE);

/** Cada repetição do eco entra e sai macia: a frase foi cortada no meio da fala. */
export const ECHO_EDGE_FRAMES = Math.round(0.02 * SAMPLE_RATE);

/**
 * Música abaixando quando a pessoa fala: trechos de fala na linha do tempo (amostras,
 * em ordem e sem encostar), quanto abaixa e as rampas. A descida começa antes da fala
 * (`attack`), e a volta só depois que ela acaba (`release`).
 */
export interface DuckEnv {
  runs: [number, number][];
  depthDb: number;
  attack: number;
  release: number;
}

/** Rampas do abaixar (s) e o menor silêncio entre falas que deixa a música voltar. */
export const DUCK_ATTACK = 0.25;
export const DUCK_RELEASE = 0.5;
export const DUCK_HOLD = 0.8;

/** Trechos com fala de cada arquivo (segundos do arquivo), da análise. */
export type SpeechMap = Map<string, [number, number][]>;

export interface PlanSegment {
  /** Clipe de onde veio o pedaço (para achar a transição da emenda). */
  clipId?: string;
  /** Faixa do pedaço (as emendas só valem entre pedaços da mesma faixa). */
  track: string;
  /** Abaixar quando há fala (só na música), ou null. */
  duck: DuckEnv | null;
  /** Arquivo de onde vem o som. */
  path: string;
  /**
   * Cadeia do ffmpeg aplicada a este som (null: o som original): a Voz recomendada e, com velocidade, o atempo no fim
   * (o som esticado sem mudar o tom, feito uma vez em segundo plano).
   */
  fx: string | null;
  /** Velocidade do clipe (1 = normal). Com outra, `src0` conta amostras do som já esticado (o arquivo de `source`). */
  speed: number;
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

/**
 * A faixa que dá o volume e o mudo do pedaço no mixer: a dele; o áudio separado de um vídeo (faixa Áudio) é voz e
 * segue o fader Voz (o da faixa Vídeo).
 */
export function mixTrackOf(p: Project, c: MediaClip): Track | undefined {
  const t = p.tracks.find((x) => x.id === c.trackId);
  return t?.kind === 'voice' ? (p.tracks.find((x) => x.kind === 'video') ?? t) : t;
}

/** Pedaços que soam (vídeo, áudio separado e música): sem mudo, faixa visível e com som, mídia com som. */
export function audibleClips(p: Project): MediaClip[] {
  const media = new Map(p.media.map((m) => [m.id, m]));
  return p.clips.filter((c): c is MediaClip => {
    // O quadro parado não tem som.
    if (!isMediaClip(c) || c.muted || (c.kind === 'video' && c.freeze) || !media.get(c.mediaId)?.hasAudio) return false;
    const t = p.tracks.find((x) => x.id === c.trackId);
    if (!t || t.hidden || t.muted || t.gainDb <= GAIN_MIN_DB) return false;
    // O áudio separado também cala com a Voz no mudo (ou no fundo).
    const mix = mixTrackOf(p, c);
    return !!mix && !mix.muted && mix.gainDb > GAIN_MIN_DB;
  });
}

/**
 * A faixa Música abaixada (ela começa em −12 dB, para dar lugar à voz) num projeto sem nenhuma voz: a
 * prévia e a exportação em Original ficam baixas sem motivo. Devolve a faixa, para a tela Áudio oferecer 0 dB.
 */
export function quietMusicTrack(p: Project): Track | null {
  const t = p.tracks.find((x) => x.kind === 'audio');
  if (!t || t.gainDb > -6) return null;
  const heard = audibleClips(p);
  const voice = heard.some((c) => ['video', 'voice'].includes(p.tracks.find((x) => x.id === c.trackId)?.kind ?? ''));
  // Clipe já aumentado para compensar a faixa: subir a faixa também somaria duas vezes.
  const clipDb = heard.filter((c) => c.trackId === t.id).map((c) => Math.max(c.props.volume?.value ?? 0, ...(c.props.volume?.keyframes ?? []).map((k) => k.v)));
  return !voice && clipDb.length > 0 && t.gainDb + Math.max(...clipDb) <= -6 ? t : null;
}

/** Só a voz (o som dos vídeos, junto ou separado deles), que é o que se corta e o que faz a música abaixar. */
export const voiceClips = (p: Project): MediaClip[] => audibleClips(p).filter((c) => isVoiceClip(p, c));

/** A música do projeto tem algo tocando (e então vale analisar a fala para abaixá-la). */
export const hasMusic = (p: Project): boolean => audibleClips(p).some((c) => isMusicClip(p, c));

/** Arquivos de voz cuja fala precisa ser analisada para abaixar a música (vazio se não há o que abaixar). */
export function duckPaths(p: Project): string[] {
  if (!(p.audio ?? DEFAULT_AUDIO).duck?.on || !hasMusic(p)) return [];
  const media = new Map(p.media.map((m) => [m.id, m.path]));
  return [...new Set(voiceClips(p).map((c) => media.get(c.mediaId)!))];
}

/**
 * Trechos com fala na linha do tempo (amostras): a fala de cada vídeo que soa, no lugar
 * em que ele está, unida quando o silêncio entre duas falas é curto (a música não sobe e
 * desce a cada palavra).
 */
export function speechOnTimeline(p: Project, speech: SpeechMap): [number, number][] {
  const media = new Map(p.media.map((m) => [m.id, m.path]));
  const runs: [number, number][] = [];
  for (const c of voiceClips(p)) {
    if (silent(c.props.volume)) continue;
    const list = speech.get(media.get(c.mediaId)!) ?? [];
    const lo = c.in;
    const hi = sourceEnd(c);
    for (const [s, e] of list) {
      if (e <= lo || s >= hi) continue;
      runs.push([fr(toTimeline(c, Math.max(s, lo))), fr(toTimeline(c, Math.min(e, hi)))]);
    }
  }
  runs.sort((a, b) => a[0] - b[0]);
  const hold = fr(DUCK_HOLD);
  const out: [number, number][] = [];
  for (const r of runs) {
    const last = out.at(-1);
    if (last && r[0] - last[1] < hold) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Quanto a música abaixa (dB, 0 a depthDb) na amostra `f`. */
export function duckDbAt(env: DuckEnv, f: number): number {
  const R = env.runs;
  // Primeiro trecho que ainda não acabou + release antes de f.
  let lo = 0;
  let hi = R.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (R[mid][1] + env.release <= f) lo = mid + 1;
    else hi = mid;
  }
  let w = 0;
  for (let k = lo; k < R.length && k <= lo + 1; k++) {
    const [s, e] = R[k];
    let u: number;
    if (f >= s && f < e) u = 1;
    else if (f < s) u = env.attack > 0 ? 1 - (s - f) / env.attack : 0;
    else u = env.release > 0 ? 1 - (f - e) / env.release : 0;
    if (u > w) w = u;
  }
  if (w <= 0) return 0;
  // Curva suave nas rampas.
  return env.depthDb * ((1 - Math.cos(Math.PI * Math.min(1, w))) / 2);
}

/** Volume do clipe sem nada (sem pontos e no −60): não entra no plano. */
const silent = (ap: AnimProp | undefined) => !!ap && ap.keyframes.length === 0 && ap.value <= GAIN_MIN_DB;

/**
 * A cadeia do ffmpeg do som de um pedaço (null: o som original). A Voz recomendada vale para o som dos vídeos (a
 * faixa Voz); o equalizador e o efeito de som do pedaço vêm depois dela (limpa antes, e o eco não é "limpo"). Com velocidade, o som
 * esticado vem no fim: as amostras do arquivo processado andam junto com a linha do tempo (uma por uma), começando em
 * in / speed.
 */
export function clipFxChain(c: MediaClip, voiceFx: string | null): string | null {
  return [voiceFx, toneThenFx(toneChain(c.tone), soundFxChain(c.soundFx)), tempoFilter(speedOf(c))].filter(Boolean).join(',') || null;
}

/** A cadeia de um pedaço no projeto (com a Voz recomendada, se ele é voz: o som de um vídeo, junto ou separado). */
export function clipFxIn(p: Project, c: MediaClip): string | null {
  return clipFxChain(c, isVoiceClip(p, c) ? voiceChain((p.audio ?? DEFAULT_AUDIO).voice) : null);
}

/** Os blocos da faixa Efeitos de som que valem (faixa à vista e ligada), em ordem de começo. */
export function sfxBlocks(p: Project): SfxClip[] {
  const off = new Set(p.tracks.filter((t) => t.kind === 'sfx' && (t.hidden || t.muted)).map((t) => t.id));
  return p.clips.filter((c): c is SfxClip => c.kind === 'sfx' && !off.has(c.trackId)).sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
}

/** Um efeito de som num trecho da linha do tempo (amostras): o de dentro do clipe ou um bloco da faixa Efeitos de som. */
interface FxWindow {
  a: number;
  b: number;
  fx: ClipSoundFx;
}

/**
 * Os pedaços de um clipe que tocam com efeitos diferentes, em amostras da linha do tempo: onde um efeito (o de dentro
 * do clipe ou um bloco por cima) começa ou acaba, o som troca de arquivo processado. Em cada pedaço, os efeitos que
 * valem ali, na ordem: o de dentro do clipe primeiro, depois os blocos (o que começa antes, antes).
 */
export function clipFxParts(c: MediaClip, blocks: readonly SfxClip[]): { tl0: number; n: number; fx: ClipSoundFx[] }[] {
  const tl0 = fr(c.start);
  const tl1 = fr(c.start + c.duration);
  const wins: FxWindow[] = [];
  if (c.soundFx) {
    const [a, b] = fxSpan(c.soundFx, c.duration);
    wins.push({ a: fr(c.start + a), b: fr(c.start + b), fx: c.soundFx });
  }
  for (const k of blocks) {
    const a = Math.max(tl0, fr(k.start));
    const b = Math.min(tl1, fr(k.start + k.duration));
    if (b > a) wins.push({ a, b, fx: k.soundFx });
  }
  const cuts = new Set<number>([tl0, tl1]);
  for (const w of wins) for (const x of [w.a, w.b]) if (x > tl0 && x < tl1) cuts.add(x);
  const pts = [...cuts].sort((x, y) => x - y);
  const out: { tl0: number; n: number; fx: ClipSoundFx[] }[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (b <= a) continue;
    const fx = wins.filter((w) => w.a <= a && w.b >= b).map((w) => w.fx);
    const last = out.at(-1);
    // Dois pedaços seguidos com os mesmos efeitos são um só.
    if (last && last.fx.length === fx.length && last.fx.every((x, j) => x === fx[j])) last.n += b - a;
    else out.push({ tl0: a, n: b - a, fx });
  }
  return out;
}

export function compileAudioPlan(p: Project, speech?: SpeechMap): AudioPlan {
  const audio = p.audio ?? DEFAULT_AUDIO;
  const master = dbToLin(audio.masterDb);
  const media = new Map(p.media.map((m) => [m.id, m]));
  let end = 0;
  for (const c of p.clips) end = Math.max(end, c.start + c.duration);
  const frames = fr(end);
  if (master === 0) return { segments: [], frames };
  const segs: PlanSegment[] = [];
  const voiceFx = voiceChain(audio.voice);
  const duckCfg = audio.duck ?? DEFAULT_DUCK;
  let duck: DuckEnv | null = null;
  if (duckCfg.on && speech?.size && hasMusic(p)) {
    const runs = speechOnTimeline(p, speech);
    if (runs.length) duck = { runs, depthDb: duckCfg.depthDb, attack: fr(DUCK_ATTACK), release: fr(DUCK_RELEASE) };
  }
  const blocks = sfxBlocks(p);
  // O pedaço de um clipe que continua no próximo pedaço do mesmo clipe (o efeito entrou ou saiu ali).
  const links = new Map<PlanSegment, PlanSegment>();
  // As repetições do eco numa frase tocam por baixo do resto: não têm emenda com ninguém.
  const echoes: PlanSegment[] = [];
  for (const c of audibleClips(p)) {
    if (silent(c.props.volume)) continue;
    const m = media.get(c.mediaId)!;
    const track = p.tracks.find((t) => t.id === c.trackId)!;
    const mixTrack = mixTrackOf(p, c) ?? track;
    const tl0 = fr(c.start);
    const n = fr(c.start + c.duration) - tl0;
    if (n <= 0) continue;
    const speed = speedOf(c);
    const vfx = isVoiceClip(p, c) ? voiceFx : null;
    const tone = toneChain(c.tone);
    let prev: PlanSegment | null = null;
    for (const part of clipFxParts(c, blocks)) {
      const fx = [vfx, toneThenFx(tone, soundFxChains(part.fx)), tempoFilter(speed)].filter(Boolean).join(',') || null;
      const seg: PlanSegment = {
        clipId: c.id,
        track: track.id,
        duck: track.kind === 'audio' ? duck : null,
        path: m.path,
        fx,
        speed,
        source: sourceOf(m.path, fx),
        tl0: part.tl0,
        // O arquivo (o esticado, com velocidade) anda junto com a linha do tempo: o pedaço começa tanto depois.
        src0: fr(c.in / speed) + (part.tl0 - tl0),
        n: part.n,
        pre: 0,
        post: 0,
        edgeIn: { len: 0, cross: false },
        edgeOut: { len: 0, cross: false },
        volume: c.props.volume ?? { value: 0, keyframes: [] },
        clipStart: tl0,
        clipEnd: tl0 + n,
        fadeIn: fr(c.fadeIn ?? 0),
        fadeOut: fr(c.fadeOut ?? 0),
        gain: dbToLin(mixTrack.gainDb) * (mixTrack === track ? 1 : dbToLin(track.gainDb)) * master,
      };
      if (prev) links.set(prev, seg);
      segs.push(seg);
      prev = seg;
    }
    if (c.echo && prev) {
      const [a, b] = fxSpan(c.echo, c.duration).map(fr);
      // O efeito de som que pega a frase inteira vale também nas repetições dela.
      const inner = c.soundFx && fxSpan(c.soundFx, c.duration).map(fr);
      const own = inner && inner[0] <= a && inner[1] >= b ? soundFxChain(c.soundFx) : null;
      const fx = [vfx, toneThenFx(toneChain(echoTone(c.tone, c.echo.muffle)), own), tempoFilter(speed)].filter(Boolean).join(',') || null;
      const edge = { len: Math.min(ECHO_EDGE_FRAMES, Math.floor((b - a) / 2)), cross: false };
      for (const { at, db } of echoSteps(c.echo)) {
        const d = fr(at);
        if (b <= a || tl0 + a + d >= frames) continue;
        echoes.push({
          ...prev,
          fx,
          source: sourceOf(m.path, fx),
          tl0: tl0 + a + d,
          src0: fr(c.in / speed) + a,
          n: Math.min(b - a, frames - (tl0 + a + d)),
          pre: 0,
          post: 0,
          edgeIn: edge,
          edgeOut: edge,
          // O volume e as rampas do clipe valem como na frase, um tempo depois.
          clipStart: tl0 + d,
          clipEnd: tl0 + n + d,
          gain: prev.gain * dbToLin(db),
        });
      }
    }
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
  // O pedaço seguinte do mesmo clipe já tem dono: nenhum outro clipe emenda nele.
  const joined = new Set<PlanSegment>(links.values());
  const hasNext = new Set<PlanSegment>();
  const findNext = (s: PlanSegment): PlanSegment | undefined => {
    const e = s.tl0 + s.n;
    for (const k of [e, e - 1, e + 1]) {
      const hit = startsAt.get(k)?.find((x) => x !== s && x.track === s.track && !joined.has(x));
      if (hit) return hit;
    }
    return undefined;
  };
  // Transição de vídeo na emenda: o som cruza com a mesma duração (centrado no corte), até onde o arquivo tem sobra.
  const spanByA = new Map(transitionSpans(p).map((sp) => [sp.a.id, sp]));
  for (const s of segs) {
    const nx = links.get(s) ?? findNext(s);
    if (!nx) continue;
    joined.add(nx);
    hasNext.add(s);
    // Continua o mesmo arquivo do ponto exato (dividir sem cortar): sem rampa nenhuma, sai igual a um pedaço só.
    if (nx.source === s.source && Math.abs(nx.src0 - (s.src0 + s.n)) <= 1) continue;
    // O som esticado tem o tamanho do arquivo dividido pela velocidade.
    const total = (mediaFrames.get(s.path) ?? Infinity) / s.speed;
    const sp = s.clipId ? spanByA.get(s.clipId) : undefined;
    const tr = sp && sp.b.id === nx.clipId ? sp : undefined;
    let h = half;
    let canCross = half > 0 && s.src0 + s.n + half <= total && nx.src0 - half >= 0;
    if (tr) {
      h = Math.min(fr(tr.duration / 2), Math.max(0, total - (s.src0 + s.n)), Math.max(0, nx.src0));
      canCross = h >= EDGE_FADE_FRAMES;
    }
    if (canCross) {
      // Som cruzado: o de antes continua `h` depois do corte e o de depois começa `h` antes.
      s.post = h;
      nx.pre = h;
      s.edgeOut = { len: 2 * h, cross: true };
      nx.edgeIn = { len: 2 * h, cross: true };
    } else {
      s.edgeOut = { len: EDGE_FADE_FRAMES, cross: false };
      nx.edgeIn = { len: EDGE_FADE_FRAMES, cross: false };
    }
  }
  for (const s of segs) {
    if (!joined.has(s)) s.edgeIn = { len: EDGE_FADE_FRAMES, cross: false };
    if (!hasNext.has(s)) s.edgeOut = { len: EDGE_FADE_FRAMES, cross: false };
  }
  return { segments: [...segs, ...echoes, ...strokeSounds(p, master)], frames };
}


/** Ganho do pedaço para o som da prévia sem o motor: volume do pedaço (sem a animação) × faixa × geral, até 2×. */
export function clipGain(p: Project, c: MediaClip): number {
  const t = mixTrackOf(p, c);
  if (t?.muted) return 0.12;
  return Math.min(2, dbToLin(c.props.volume?.value ?? 0) * dbToLin(t?.gainDb ?? 0) * dbToLin((p.audio ?? DEFAULT_AUDIO).masterDb));
}

/** Pedaço ou faixa no mudo: a onda fica baixinha (dá para ver onde há fala), não some. */
export const MUTED_WAVE_GAIN = 0.12;

/**
 * Altura da onda de um pedaço em cada instante (`local`: segundos desde o começo dele na linha do tempo), como
 * multiplicador da onda a 0 dB: a linha amarela do volume, com os pontos, em amplitude (−6 dB = metade da altura,
 * −20 dB = um décimo, no fundo some). O mixer (Voz ou Música, e o Geral) também encolhe a onda quando abaixa;
 * aumentar acima de 0 dB no mixer não a deixa maior, senão ela estoura a faixa inteira e baixar a linha não
 * mudaria nada à vista. `volume` troca o volume do pedaço (a linha enquanto é arrastada).
 */
export function waveGain(p: Project, c: MediaClip, volume: AnimProp | undefined = c.props.volume): (local: number) => number {
  const t = mixTrackOf(p, c);
  const own = p.tracks.find((x) => x.id === c.trackId);
  if (c.muted || t?.muted || (own !== t && (own?.muted || own?.hidden)) || (t?.gainDb ?? 0) <= GAIN_MIN_DB || (p.audio ?? DEFAULT_AUDIO).masterDb <= GAIN_MIN_DB) return () => MUTED_WAVE_GAIN;
  return volumeGain(p, c, volume);
}

/** O volume do pedaço (com os pontos) vezes o mixer abaixado (aumentado, o mixer não passa de 1). */
function volumeGain(p: Project, c: MediaClip, volume: AnimProp | undefined): (local: number) => number {
  const mix = Math.min(1, dbToLin(mixTrackOf(p, c)?.gainDb ?? 0) * dbToLin((p.audio ?? DEFAULT_AUDIO).masterDb));
  if (!volume?.keyframes.length) {
    const g = mix * dbToLin(volume?.value ?? 0);
    return () => g;
  }
  return (local) => mix * dbToLin(evalProp(volume, local, 0));
}

/**
 * O som do pedaço está desligado: o mudo dele, o da faixa dele (ou a faixa escondida) ou o mudo do fader que vale
 * para ele (o áudio separado segue a Voz).
 */
export function soundOff(p: Project, c: MediaClip): boolean {
  const own = p.tracks.find((x) => x.id === c.trackId);
  return !!(c.muted || own?.muted || own?.hidden || mixTrackOf(p, c)?.muted);
}

/** O vídeo cujo som foi separado: as barrinhas dele ficam baixinhas (o som está na faixa Áudio). */
export const DETACHED_BAR_GAIN = 0.03;

/**
 * Altura das barrinhas da linha do tempo em cada instante, como `waveGain`: o volume do pedaço (com os pontos), de
 * −60 a +12 dB, e o mixer abaixado. Diferente da onda da tela Áudio, o mudo não as encolhe: elas ficam no tamanho
 * do volume (apagadas, ver `soundOff`), e subir ou baixar o volume aparece mesmo com o som desligado.
 */
export function barGain(p: Project, c: MediaClip, volume: AnimProp | undefined = c.props.volume): (local: number) => number {
  if (c.kind === 'video' && c.detachedAudio) return () => DETACHED_BAR_GAIN;
  return volumeGain(p, c, volume);
}
