// O som das teclas (Digitando com "Som em cada tecla"): um toque curtinho para cada tecla, no quadro em que a letra
// aparece. Sai direto do texto, na hora de mixar: não há arquivo nem clipe para refazer quando a frase ou a velocidade
// muda. Passa pelo volume e pelo mudo da faixa Sons. O som de um grupo que aparece (`group.sound`: a mensagem da Conversa)
// é feito do mesmo jeito, com um dos sons prontos.

import { GAIN_MIN_DB, type Project, type TitleClip } from '../model';
import { typedAt } from '../textFx';
import { SAMPLE_RATE } from '../time';
import { ENTER, ERASE, type KeySoundKind, letterCount } from '../typing';
import { dbToLin, type PlanSegment } from './plan';
import { KEY_FRAMES, KEY_TAKES, keyTake, readyPcm } from './sounds';

const PREFIX = 'tecla:';
export const isKeySound = (source: string): boolean => source.startsWith(PREFIX);

/** Lê o toque como se fosse um arquivo (fora dele: zero). */
export function readKey(source: string, frame: number, n: number): Int16Array {
  const [, kind, take] = source.split(':');
  const pcm = kind === 'pronto' ? readyPcm(take) : keyTake(kind as KeySoundKind, Number(take));
  const out = new Int16Array(n * 2);
  const a = Math.max(0, frame);
  const b = Math.min(pcm.length / 2, frame + n);
  if (b > a) out.set(pcm.subarray(a * 2, b * 2), (a - frame) * 2);
  return out;
}

/** O segundo da linha do tempo em que cada tecla é ouvida: o do quadro em que a letra aparece. */
export function strokeTimes(c: TitleClip, fps: number): { at: number; key: string }[] {
  const k = typedAt(c, 0, letterCount(c.text));
  if (!k) return [];
  return k.strokes.flatMap(({ t, key }) => {
    const at = Math.ceil((c.start + t) * fps - 1e-3) / fps;
    return at < c.start + c.duration ? [{ at, key }] : [];
  });
}

/** Os toques de todos os textos digitados com som e o som dos grupos que aparecem, como pedaços do plano. */
export function strokeSounds(p: Project, master: number): PlanSegment[] {
  const out: PlanSegment[] = [];
  const sounds = p.tracks.find((t) => t.kind === 'sounds');
  if (sounds && (sounds.muted || sounds.hidden || sounds.gainDb <= GAIN_MIN_DB)) return out;
  const add = (source: string, at: number, n: number, volume: number) => {
    const tl0 = Math.round(at * SAMPLE_RATE);
    out.push({
      track: PREFIX,
      duck: null,
      path: '',
      fx: null,
      speed: 1,
      source: `${PREFIX}${source}`,
      tl0,
      src0: 0,
      n,
      pre: 0,
      post: 0,
      edgeIn: { len: 0, cross: false },
      edgeOut: { len: 0, cross: false },
      volume: { value: volume, keyframes: [] },
      clipStart: tl0,
      clipEnd: tl0 + n,
      fadeIn: 0,
      fadeOut: 0,
      gain: dbToLin(sounds?.gainDb ?? 0) * master,
    });
  };
  for (const c of p.clips) {
    if (p.tracks.find((t) => t.id === c.trackId)?.hidden) continue;
    if (c.kind === 'shape' && c.group?.sound) {
      const { id, volume = 0 } = c.group.sound;
      const n = readyPcm(id).length / 2;
      // No quadro em que o grupo aparece.
      if (n) add(`pronto:${id}`, Math.ceil(c.start * p.settings.fps - 1e-3) / p.settings.fps, n, volume);
      continue;
    }
    if (c.kind !== 'title' || c.textFx?.in?.effect !== 'typewriter' || !c.textFx.in.keySound) continue;
    const { kind, volume = 0 } = c.textFx.in.keySound;
    strokeTimes(c, p.settings.fps).forEach(({ at, key }, i) => {
      const wide = key === ' ' || key === ERASE || key === ENTER;
      // Nunca o mesmo toque duas vezes seguidas.
      const take = wide ? KEY_TAKES - 1 : (i * 3 + (i >> 2)) % (KEY_TAKES - 1);
      add(`${kind}:${take}`, at, KEY_FRAMES, volume);
    });
  }
  return out;
}
