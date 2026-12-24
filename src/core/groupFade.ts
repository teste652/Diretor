// A opacidade de um grupo vale para ele como uma peça só: com o grupo em 50%, o texto dentro do cartão não deixa ver o
// cartão por baixo dele. Cada camada do instante já sai com a opacidade dos grupos multiplicada (o certo para uma camada
// sozinha) e leva junto quanto veio de cada um; quem desenha tira essa parte das camadas que se juntam, desenha o
// conjunto num canvas à parte e põe tudo no quadro de uma vez, com a opacidade do grupo (`drawItemsAt`, render.ts).

import type { Clip } from './model';

/** Quanto da opacidade da camada veio de um grupo. `id`: o grupo (e qual das cópias dele). */
export interface GroupFade {
  id: string;
  opacity: number;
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
