// A largura do texto de um título (px, no Tamanho 100%). Quem sabe medir letras é o desenho (render.ts), que liga a conta
// aqui; quem posiciona no espaço 3D (scene3d.ts) usa. Num arquivo só dela para os dois não dependerem um do outro.

import type { Clip, Project } from './model';

type TextWidth = (p: Project, c: Clip, t: number) => number;
let measure: TextWidth = () => 0;
export const setTextWidth = (f: TextWidth): void => void (measure = f);
export const textWidth: TextWidth = (p, c, t) => measure(p, c, t);
