// A opacidade de um grupo vale para ele como uma peça só: com o grupo em 50%, o texto dentro do cartão não deixa ver o
// cartão por baixo dele. Cada camada do instante já sai com a opacidade dos grupos multiplicada (o certo para uma camada
// sozinha) e leva junto quanto veio de cada um; quem desenha tira essa parte das camadas que se juntam, desenha o
// conjunto num canvas à parte e põe tudo no quadro de uma vez, com a opacidade do grupo (`drawItemsAt`, render.ts).

//
// O mesmo vale para o resto do visual de um grupo (`wrap`): máscara, molde, desfoque, sombra, mistura, efeito de vídeo,
// luz da cena e o recorte por uma forma de dentro. Com um deles ligado, as camadas do grupo sempre se juntam.

import type { Clip, ShapeClip } from './model';
import type { ClipMask, ClipMatte } from './mask';

/** Quanto da opacidade da camada veio de um grupo. `id`: o grupo (e qual das cópias dele). */
export interface GroupFade {
  id: string;
  opacity: number;
  /** O grupo vale como uma peça só também no visual (não só na opacidade). */
  wrap?: GroupWrap;
}

/** O grupo como uma peça só, no instante: o próprio grupo (com o visual da hora) e onde fica o plano dele. */
export interface GroupWrap {
  /** O grupo no instante `t` (o visual animado já no valor da hora). */
  g: ShapeClip;
  t: number;
  /** Grupo plano: o que leva o quadro parado do grupo para a tela (posição, tamanho e giro dele e dos de fora). */
  sim?: { k: number; a: number; x: number; y: number };
  /** Grupo 3D com camadas 3D: o plano dele é o do espaço 3D. */
  space?: boolean;
}

/**
 * O grupo tem alguma coisa que só vale para ele inteiro? (A opacidade não conta aqui: uma camada sozinha já a leva.)
 * O desfoque de movimento também não: cada camada de dentro o recebe (src/core/attach.ts).
 */
export function wrapsGroup(g: Clip): g is ShapeClip {
  if (g.kind !== 'shape' || !g.group) return false;
  const x = g as ShapeClip & { mask?: ClipMask; matte?: ClipMatte };
  return !!(x.mask || x.matte || x.blend || x.videoFx || x.sceneLight || g.group.clipBy || x.shape.blur || x.props.shapeBlur?.keyframes.length || x.shadow || x.shadow2 || x.shadow3);
}
/** Os grupos meio transparentes da camada, do de dentro para o de fora, e os que já saíram da opacidade dela. */
type Faded = { fades?: GroupFade[]; lifted?: string[] };

export const fadesOf = (c: Clip): readonly GroupFade[] => (c as Faded).fades ?? [];

/** A camada sem a opacidade destes grupos. */
function lift<C extends Clip>(c: C, ids: readonly string[]): C {
  const f = fadesOf(c);
  const off = f.filter((x) => ids.includes(x.id));
  const own = c.props.opacity;
  if (!off.length || !own) return c;
  const by = off.reduce((n, x) => n * x.opacity, 1);
  return { ...c, fades: f.filter((x) => !ids.includes(x.id)), lifted: [...((c as Faded).lifted ?? []), ...off.map((x) => x.id)], props: { ...c.props, opacity: { value: by > 0 ? own.value / by : 0, keyframes: [] } } };
}
/** A camada sem a opacidade do grupo mais de fora. */
export const liftOuter = <C extends Clip>(c: C): C => (fadesOf(c).length ? lift(c, [fadesOf(c).at(-1)!.id]) : c);
/** `c` com as mesmas opacidades de grupo tiradas que `like` já teve (a mesma camada noutro instante, ou o molde dela). */
export const liftLike = <C extends Clip>(like: Clip, c: C): C => ((like as Faded).lifted ? lift(c, (like as Faded).lifted!) : c);
