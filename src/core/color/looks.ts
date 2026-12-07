// Looks prontos da tela Cor. Cada um é uma receita com os mesmos controles da tela
// (Básico, rodas e curvas), "assada" numa LUT 3D de 33 pontos (grade.ts): assim o
// look e um .cube importado passam pelo mesmo caminho, com a mesma Intensidade.
//
// Puro: só dados.

import type { ColorCurves } from '../model';

export interface LookRecipe {
  id: string;
  label: string;
  /** Para a dica e para o Claude. */
  hint: string;
  values: Record<string, number>;
  curves?: ColorCurves;
}

export const LOOKS: LookRecipe[] = [
  {
    id: 'cinema',
    label: 'Cinema',
    hint: 'Contraste suave, sombras azul-petróleo e luzes alaranjadas, cor um pouco contida.',
    values: { contrast: 18, highlights: -18, shadows: 8, saturation: -8, wheelShadowsX: 28, wheelShadowsY: -22, wheelHighsX: -22, wheelHighsY: 16 },
    curves: { master: [[0, 0.03], [0.25, 0.22], [0.75, 0.8], [1, 0.97]] },
  },
  {
    id: 'quente',
    label: 'Quente',
    hint: 'Mais quente e dourado, com a pele protegida.',
    values: { temperature: 28, tint: 4, vibrance: 12, wheelHighsX: -12, wheelHighsY: 10 },
  },
  {
    id: 'frio',
    label: 'Frio',
    hint: 'Mais frio e azulado, um pouco mais limpo.',
    values: { temperature: -28, tint: -3, contrast: 6, saturation: -6, wheelShadowsX: 14, wheelShadowsY: -4 },
  },
  {
    id: 'pb',
    label: 'Preto e branco',
    hint: 'Preto e branco com contraste.',
    values: { saturation: -100, contrast: 22 },
    curves: { master: [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]] },
  },
  {
    id: 'vintage',
    label: 'Vintage',
    hint: 'Desbotado e quente, pretos levantados, como filme antigo.',
    values: { contrast: -14, saturation: -22, temperature: 14, wheelShadowsX: -12, wheelShadowsY: -6, wheelHighsX: -14, wheelHighsY: 8 },
    curves: { master: [[0, 0.09], [0.5, 0.52], [1, 0.93]] },
  },
  {
    id: 'vivo',
    label: 'Vivo',
    hint: 'Cores fortes e mais contraste.',
    values: { vibrance: 38, saturation: 14, contrast: 14, highlights: -8 },
  },
  {
    id: 'natural',
    label: 'Natural',
    hint: 'Correção leve: um pouco mais de vida sem parecer filtro.',
    values: { contrast: 6, vibrance: 10, highlights: -10, shadows: 8 },
  },
];

export const isBuiltinLook = (id: string) => LOOKS.some((l) => l.id === id);
export const lookRecipe = (id: string) => LOOKS.find((l) => l.id === id);
