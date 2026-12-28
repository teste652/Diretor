// A largura e a altura de um título (px, no Tamanho 100%; com a caixa inteira quando ele tem uma: style.box). Quem sabe medir letras é o desenho (render.ts), que liga a conta
// aqui; quem posiciona no espaço 3D (scene3d.ts) usa. Num arquivo só dela para os dois não dependerem um do outro.

import type { Clip, Project, TitleClip } from './model';

type TextSize = (p: Project, c: Clip, t: number) => [number, number];
let measure: TextSize = () => [0, 0];
export const setTextSize = (f: TextSize): void => void (measure = f);
export const textSize: TextSize = (p, c, t) => measure(p, c, t);

/** A tinta do título, sem quebrar a linha: a linha mais larga, a altura das maiúsculas da fonte e quantas linhas. */
export interface TextInk {
  w: number;
  cap: number;
  lines: number;
}
let ink: (p: Project, c: TitleClip) => TextInk = () => ({ w: 0, cap: 0, lines: 1 });
export const setTextInk = (f: typeof ink): void => void (ink = f);
export const textInk = (p: Project, c: TitleClip): TextInk => ink(p, c);
