// Volume de um pedaço (vídeo ou música) pela barrinha: a de Propriedades, na tela Editar, e a do bloco
// "Volume do pedaço", na tela Áudio. É o mesmo volume da linha amarela da tela Áudio (`clip.props.volume`,
// em dB): sem pontos, vale para o pedaço todo; com pontos ◆, a barrinha mexe no ponto do tempo da agulha
// (ou cria um ali), e o volume muda com o tempo.
import { type AnimProp, findClip, type Keyframe, type MediaClip, newId, type Project } from '../model';
import type { Op } from '../operations';
import { evalProp, keyframeAt, propDef, sortedKeyframes } from '../properties';

const VOL = propDef('volume')!;
/** −60 dB: sem som. */
export const VOLUME_MIN = VOL.min;
/** +12 dB: o motor de áudio suaviza os picos acima de 0 dB. */
export const VOLUME_MAX = VOL.max;
/** O passo da barrinha e da linha amarela. */
export const VOLUME_STEP = 0.5;

/** Dentro de −60 a +12 dB, no passo de 0,5 dB. */
export const clampVolume = (v: number): number => Math.min(VOL.max, Math.max(VOL.min, Math.round(v / VOLUME_STEP) * VOLUME_STEP));

/** "−6,0 dB", "+3,5 dB", "0,0 dB"; no fundo, "sem som". */
export const fmtVolume = (v: number): string =>
  v <= VOL.min ? 'sem som' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1).replace('.', ',')} dB`;

/** O volume gravado no pedaço (sem nada gravado, 0 dB o tempo todo). */
export const volumeOf = (c: MediaClip): AnimProp => c.props.volume ?? { value: VOL.default, keyframes: [] };

/** O valor no tempo `local` (segundos desde o começo do pedaço) e o ponto que está ali, se houver. */
export function volumeAt(ap: AnimProp, local: number): { value: number; keyframe?: Keyframe } {
  return { value: evalProp(ap, local, VOL.default), keyframe: keyframeAt(ap, local) };
}

/**
 * O volume com o valor `v` no tempo `local`: sem pontos, o pedaço todo; com pontos, o ponto desse tempo (o que já
 * está ali ou um novo, com a linha reta até os vizinhos). É o que `volumeOps` grava: a onda e a linha amarela
 * mostram isso enquanto a barrinha é arrastada, antes de soltar.
 */
export function withVolumeAt(ap: AnimProp, local: number, v: number): AnimProp {
  if (!ap.keyframes.length) return { value: v, keyframes: [] };
  const here = keyframeAt(ap, local);
  if (here) return { value: ap.value, keyframes: ap.keyframes.map((k) => (k.id === here.id ? { ...k, v } : k)) };
  return { value: ap.value, keyframes: sortedKeyframes([...ap.keyframes, { id: 'kf-ao-vivo', t: local, v, ease: 'linear' }]) };
}

/** A operação que grava o valor `v` no tempo `local` (um passo só no Ctrl+Z). */
export function volumeOps(c: MediaClip, local: number, v: number): Op[] {
  const ap = volumeOf(c);
  if (!ap.keyframes.length) return [{ op: 'setProperty', clipId: c.id, prop: 'volume', value: v }];
  const here = keyframeAt(ap, local);
  return [
    here
      ? { op: 'setKeyframe', clipId: c.id, prop: 'volume', t: here.t, v, keyframeId: here.id }
      : { op: 'setKeyframe', clipId: c.id, prop: 'volume', t: local, v, ease: 'linear', keyframeId: newId('kf') },
  ];
}

/**
 * O losango ◆ do volume: tira o ponto que está no tempo `local` ou põe um ali com o valor de agora. Os pontos
 * do volume são ligados por linha reta, como os que o clique duplo na linha amarela põe.
 */
export function volumeKeyframeOp(c: MediaClip, local: number): Op {
  const ap = volumeOf(c);
  const { value, keyframe } = volumeAt(ap, local);
  return keyframe
    ? { op: 'removeKeyframe', clipId: c.id, prop: 'volume', keyframeId: keyframe.id }
    : { op: 'setKeyframe', clipId: c.id, prop: 'volume', t: local, v: value, ease: 'linear', keyframeId: newId('kf') };
}

/**
 * Os sons escolhidos, na ordem em que foram escolhidos: música, falas, efeitos e vídeos com som. Ficam de fora os que
 * não têm volume para mudar (vídeo sem som, com o áudio separado ou parado) e os de faixa travada.
 */
export function chosenSounds(p: Project, ids: readonly string[]): MediaClip[] {
  return ids.flatMap((id) => {
    const c = findClip(p, id);
    if (!c || (c.kind !== 'audio' && c.kind !== 'video') || p.tracks.find((t) => t.id === c.trackId)?.locked) return [];
    const heard = c.kind === 'audio' || (!c.freeze && !c.detachedAudio && !!p.media.find((m) => m.id === c.mediaId)?.hasAudio);
    return heard ? [c] : [];
  });
}

/** O volume `by` dB acima (ou abaixo), com os pontos: a diferença entre um som e outro continua a mesma. */
export function shiftVolume(ap: AnimProp, by: number): AnimProp {
  const at = (v: number) => Math.min(VOL.max, Math.max(VOL.min, Math.round((v + by) * 100) / 100));
  return { value: at(ap.value), keyframes: ap.keyframes.map((k) => ({ ...k, v: at(k.v) })) };
}

/** Quanto falta para o som voltar a 0 dB (com pontos, o mais alto deles). */
export const toZero = (ap: AnimProp): number => -(ap.keyframes.length ? Math.max(...ap.keyframes.map((k) => k.v)) : ap.value);

/** As operações que gravam `shiftVolume` em cada som (um passo só no Ctrl+Z). */
export function shiftVolumeOps(list: readonly MediaClip[], by: (ap: AnimProp) => number): Op[] {
  return list.flatMap((c): Op[] => {
    const ap = volumeOf(c);
    const next = shiftVolume(ap, by(ap));
    if (!ap.keyframes.length) return next.value === ap.value ? [] : [{ op: 'setProperty', clipId: c.id, prop: 'volume', value: next.value }];
    return next.keyframes.filter((k, i) => k.v !== ap.keyframes[i].v).map((k) => ({ op: 'setKeyframe', clipId: c.id, prop: 'volume', t: k.t, v: k.v, keyframeId: k.id }));
  });
}
