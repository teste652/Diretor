// O som das teclas (Digitando com "Som em cada tecla"): um toque curtinho para cada tecla, no quadro em que a letra
// aparece. Sai direto do texto, na hora de mixar: não há arquivo nem clipe para refazer quando a frase ou a velocidade
// muda. Passa pelo volume e pelo mudo da faixa Sons.

import { GAIN_MIN_DB, type Project, type TitleClip } from '../model';
import { typedAt } from '../textFx';
import { SAMPLE_RATE } from '../time';
import { ENTER, ERASE, type KeySoundKind, letterCount } from '../typing';
import { dbToLin, type PlanSegment } from './plan';
import { KEY_FRAMES, KEY_TAKES, keyTake } from './sounds';

const PREFIX = 'tecla:';
export const isKeySound = (source: string): boolean => source.startsWith(PREFIX);

/** Lê o toque como se fosse um arquivo (fora dele: zero). */
export function readKey(source: string, frame: number, n: number): Int16Array {
  const [, kind, take] = source.split(':');
  const pcm = keyTake(kind as KeySoundKind, Number(take));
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

/** Os toques de todos os textos digitados com som, como pedaços do plano. */
export function strokeSounds(p: Project, master: number): PlanSegment[] {
  const out: PlanSegment[] = [];
  const sounds = p.tracks.find((t) => t.kind === 'sounds');
  if (sounds && (sounds.muted || sounds.hidden || sounds.gainDb <= GAIN_MIN_DB)) return out;
  for (const c of p.clips) {
    if (c.kind !== 'title' || c.textFx?.in?.effect !== 'typewriter' || !c.textFx.in.keySound) continue;
    if (p.tracks.find((t) => t.id === c.trackId)?.hidden) continue;
    const { kind, volume = 0 } = c.textFx.in.keySound;
    strokeTimes(c, p.settings.fps).forEach(({ at, key }, i) => {
      const wide = key === ' ' || key === ERASE || key === ENTER;
      // Nunca o mesmo toque duas vezes seguidas.
      const take = wide ? KEY_TAKES - 1 : (i * 3 + (i >> 2)) % (KEY_TAKES - 1);
      const tl0 = Math.round(at * SAMPLE_RATE);
      out.push({
        track: PREFIX,
        duck: null,
        path: '',
        fx: null,
        speed: 1,
        source: `${PREFIX}${kind}:${take}`,
        tl0,
        src0: 0,
        n: KEY_FRAMES,
        pre: 0,
        post: 0,
        edgeIn: { len: 0, cross: false },
        edgeOut: { len: 0, cross: false },
        volume: { value: volume, keyframes: [] },
        clipStart: tl0,
        clipEnd: tl0 + KEY_FRAMES,
        fadeIn: 0,
        fadeOut: 0,
        gain: dbToLin(sounds?.gainDb ?? 0) * master,
      });
    });
  }
  return out;
}
