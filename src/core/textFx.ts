// Efeitos de texto próprios (galeria "Efeitos de texto", na tela Editar): animações letra a letra e visuais que o
// keyframe sozinho não faz. Digitando, hacker, quicar letra a letra, glitch, onda, arco-íris, apagando, letras
// caindo, texto de vidro, vazado, negativo, holográfico, cromado...
//
// Cada título (ou legenda) tem até quatro escolhas, uma por lugar: a entrada (no começo do clipe), o "o tempo todo"
// (o clipe inteiro), a saída (no fim) e o estilo (o visual das letras). Nada vira ponto de animação: o desenho é
// calculado a cada quadro a partir do tempo do clipe, no mesmo compositor da prévia e da exportação (render.ts).
// Esticar o clipe leva a saída junto com o fim; dividir deixa a entrada no primeiro pedaço e a saída no último.
//
// Aqui fica só a conta (pura, sem canvas): o que cada letra faz no instante. O desenho está em textFxRender.ts.

import { type AnimProp, type Clip, type Curve, type Easing, EASINGS, isCurve, type TextStyle } from './model';
import { ease, evalClipProp } from './properties';
import { clockAt, CURSOR_END, mergeTyping, normalizeTyping, strokesOf, type TypingClock, type TypingOptions, typingTime } from './typing';

export type TextFxSlot = 'in' | 'loop' | 'out' | 'look';
export const TEXT_FX_SLOTS: TextFxSlot[] = ['in', 'loop', 'out', 'look'];
export const TEXT_FX_SLOT_LABEL: Record<TextFxSlot, string> = { in: 'Entrada', loop: 'O tempo todo', out: 'Saída', look: 'Estilo' };

export type TextEffectId =
  // Entrada
  | 'typewriter'
  | 'decode'
  | 'letterFade'
  | 'letterBounce'
  | 'letterRise'
  | 'letterCurve'
  | 'lineRise'
  | 'letterPop'
  | 'blurIn'
  | 'glitchIn'
  | 'neonOn'
  | 'neonWrite'
  | 'diagonalReveal'
  | 'wordByWord'
  | 'spreadIn'
  // O tempo todo
  | 'glitch'
  | 'wave'
  | 'jitter'
  | 'rainbow'
  | 'flicker'
  | 'shine'
  | 'echo'
  | 'scramble'
  // Saída
  | 'backspace'
  | 'encode'
  | 'letterFadeOut'
  | 'letterFall'
  | 'lineFall'
  | 'blurOut'
  | 'glitchOut'
  | 'spreadOut'
  // Estilo
  | 'gradient'
  | 'holo'
  | 'chrome'
  | 'glass'
  | 'cutout'
  | 'invert'
  | 'videoFill'
  | 'tint'
  | 'longShadow';

export interface TextEffectDef {
  id: TextEffectId;
  slot: TextFxSlot;
  label: string;
  /** O que ele faz, numa frase (dica ao parar o mouse). */
  hint: string;
  /** A situação de edição em que um editor precisa dele (a "simulação" que deu origem ao efeito). */
  scenario: string;
  /** Entrada e saída: duração padrão (s). Sem: depende do tamanho do texto (digitando, hacker, apagando). */
  dur?: number;
  /** Segundos por letra (digitando e apagando) e o mínimo e o máximo. */
  perChar?: [number, number, number];
  /** Estilo: as cores padrão (degradê, holográfico, cor da tampa do vazado, sombra longa). */
  colors?: string[];
  /** Quantas cores o efeito usa (para a interface mostrar os seletores). */
  colorSlots?: string[];
  /** Precisa ver o que está atrás do texto (vidro, vazado, negativo, vídeo na letra e cor transparente): a prévia tocando usa o canvas comum. */
  backdrop?: boolean;
}

export const HOLO_COLORS = ['#ff9ad5', '#b69cff', '#7fe7ff', '#9dffcb', '#fff59a'];

export const TEXT_EFFECTS: TextEffectDef[] = [
  // ---------- Entrada ----------
  {
    id: 'typewriter',
    slot: 'in',
    label: 'Digitando',
    hint: 'As letras aparecem uma a uma, com o cursor piscando, como se alguém estivesse digitando.',
    scenario: 'Vídeo de dica rápida: a pergunta tem que surgir na tela como se estivesse sendo digitada no celular.',
    perChar: [0.06, 0.4, 3],
  },
  {
    id: 'decode',
    slot: 'in',
    label: 'Hacker',
    hint: 'Letras e símbolos trocando sem parar até formar a palavra, da esquerda para a direita.',
    scenario: 'Vídeo de tecnologia ou de mistério: a palavra tem que aparecer como se um hacker estivesse decifrando.',
    dur: 1.2,
  },
  {
    id: 'letterFade',
    slot: 'in',
    label: 'Surgir letra a letra',
    hint: 'Cada letra vai de 0 a 100% de opacidade, uma depois da outra.',
    scenario: 'Vlog calmo ou frase de reflexão: o texto tem que aparecer suave, sem pular na tela.',
    dur: 1,
  },
  {
    id: 'letterBounce',
    slot: 'in',
    label: 'Quicar letra a letra',
    hint: 'Cada letra cai do alto e quica no lugar (bounce).',
    scenario: 'Vídeo animado para criança ou anúncio divertido: as letras têm que cair e quicar.',
    dur: 1.1,
  },
  {
    id: 'letterRise',
    slot: 'in',
    label: 'Subir letra a letra',
    hint: 'As letras sobem de baixo, passam um pouco e voltam, em sequência.',
    scenario: 'Abertura de vídeo de lifestyle: título elegante que sobe letra por letra.',
    dur: 0.9,
  },
  {
    id: 'letterCurve',
    slot: 'in',
    label: 'Subir em curva',
    hint: 'Cada letra sobe de baixo fazendo uma curva de lado, uma depois da outra. Dá para mudar a altura, o lado, o tempo de cada letra e a ordem.',
    scenario: 'Abertura com logo de jogo: as letras sobem uma a uma, em curva, até o lugar.',
  },
  {
    id: 'lineRise',
    slot: 'in',
    label: 'Sair de trás da linha',
    hint: 'O texto sobe de trás de uma linha invisível, uma palavra depois da outra, sem ficar transparente.',
    scenario: 'Anúncio de aplicativo ou de marca: o título tem que nascer limpo, como se saísse de uma fresta.',
  },
  {
    id: 'letterPop',
    slot: 'in',
    label: 'Saltar letra a letra',
    hint: 'Cada letra nasce pequena e cresce com efeito de mola.',
    scenario: 'Corte de reação ou meme: a palavra tem que pipocar na tela letra por letra.',
    dur: 0.9,
  },
  {
    id: 'blurIn',
    slot: 'in',
    label: 'Foco',
    hint: 'O texto chega desfocado e um pouco maior e entra em foco.',
    scenario: 'Trailer ou vídeo cinematográfico: o título tem que entrar como se a lente estivesse focando.',
    dur: 0.8,
  },
  {
    id: 'glitchIn',
    slot: 'in',
    label: 'Glitch entrando',
    hint: 'O texto aparece falhando, com as cores separadas e pedaços pulando, até firmar.',
    scenario: 'Edição de jogo ou de música eletrônica: o nome tem que chegar com falha digital.',
    dur: 0.7,
  },
  {
    id: 'neonOn',
    slot: 'in',
    label: 'Neon acendendo',
    hint: 'O texto pisca algumas vezes, como uma placa de neon ligando, e fica aceso.',
    scenario: 'Vídeo noturno ou de bar: a placa de neon tem que acender piscando (combina com o Neon do estilo).',
    dur: 1.1,
  },
  {
    id: 'neonWrite',
    slot: 'in',
    label: 'Escrever em luz',
    hint: 'Uma linha acesa percorre o contorno de cada letra, com um ponto brilhante na ponta, e a letra acende. Dá para mudar a cor, a espessura, o tempo e a ordem.',
    scenario: 'Vídeo de noite ou letra de música: o nome tem que ser desenhado no ar como um letreiro de neon.',
  },
  {
    id: 'diagonalReveal',
    slot: 'in',
    label: 'Revelar na diagonal',
    hint: 'As letras sobem uma a uma enquanto o texto surge de um canto ao outro, com a borda macia e inclinada.',
    scenario: 'Vídeo de letra de música: a palavra tem que se formar suave, na diagonal, no ritmo da voz.',
  },
  {
    id: 'wordByWord',
    slot: 'in',
    label: 'Palavra por palavra',
    hint: 'A frase vai se formando, uma palavra de cada vez, no mesmo texto.',
    scenario: 'Corte de podcast: a frase de impacto tem que se montar no ritmo da fala.',
    dur: 1.2,
  },
  {
    id: 'spreadIn',
    slot: 'in',
    label: 'Letras se juntando',
    hint: 'As letras chegam espalhadas e se juntam no meio, aparecendo.',
    scenario: 'Abertura de documentário: o título se forma com as letras se aproximando.',
    dur: 1,
  },
  // ---------- O tempo todo ----------
  {
    id: 'glitch',
    slot: 'loop',
    label: 'Glitch',
    hint: 'De vez em quando o texto falha: as cores se separam e faixas pulam para o lado.',
    scenario: 'Edição de gamer ou de terror: o texto não pode ficar parado, tem que falhar de vez em quando.',
  },
  {
    id: 'wave',
    slot: 'loop',
    label: 'Onda',
    hint: 'As letras sobem e descem em onda, sem parar.',
    scenario: 'Vídeo de praia ou de música: o texto tem que balançar como uma onda.',
  },
  {
    id: 'jitter',
    slot: 'loop',
    label: 'Tremor',
    hint: 'Cada letra treme um pouco, sem parar (medo, frio, raiva).',
    scenario: 'Vídeo de susto ou de frio: as letras têm que tremer.',
  },
  {
    id: 'rainbow',
    slot: 'loop',
    label: 'Arco-íris',
    hint: 'As cores do arco-íris correm pelas letras.',
    scenario: 'Vídeo de festa ou de orgulho: o texto tem que ficar colorido e mudando de cor.',
  },
  {
    id: 'flicker',
    slot: 'loop',
    label: 'Neon piscando',
    hint: 'O texto (ou uma letra ou outra) apaga por um instante, como neon com mau contato.',
    scenario: 'Cena de cidade à noite: a placa de neon tem que falhar de vez em quando.',
  },
  {
    id: 'shine',
    slot: 'loop',
    label: 'Brilho passando',
    hint: 'Um reflexo de luz atravessa as letras de tempos em tempos.',
    scenario: 'Anúncio de produto ou de promoção: o preço tem que brilhar como metal.',
  },
  {
    id: 'echo',
    slot: 'loop',
    label: 'Eco',
    hint: 'Cópias só do contorno, em cima e embaixo, que abrem e fecham.',
    scenario: 'Edição de música ou de moda: a palavra repetida em contorno, pulsando em volta dela.',
  },
  {
    id: 'scramble',
    slot: 'loop',
    label: 'Letras trocando',
    hint: 'De vez em quando uma letra vira um símbolo por um instante e volta.',
    scenario: 'Vídeo de mistério ou de código: o texto parece instável, trocando letras de vez em quando.',
  },
  // ---------- Saída ----------
  {
    id: 'backspace',
    slot: 'out',
    label: 'Apagando',
    hint: 'As letras são apagadas do fim para o começo, com o cursor (como apertar a tecla de apagar).',
    scenario: 'Vídeo de dica: a resposta errada tem que ser apagada antes da certa aparecer.',
    perChar: [0.04, 0.3, 2],
  },
  {
    id: 'encode',
    slot: 'out',
    label: 'Hacker saindo',
    hint: 'As letras viram símbolos e somem, do fim para o começo.',
    scenario: 'Fechamento de vídeo de tecnologia: o texto se desfaz como código.',
    dur: 1,
  },
  {
    id: 'letterFadeOut',
    slot: 'out',
    label: 'Sumir letra a letra',
    hint: 'Cada letra vai de 100% a 0 de opacidade, uma depois da outra.',
    scenario: 'Frase de reflexão: o texto tem que sumir suave, letra por letra.',
    dur: 0.9,
  },
  {
    id: 'letterFall',
    slot: 'out',
    label: 'Letras caindo',
    hint: 'As letras se soltam, girando, e caem para fora.',
    scenario: 'Meme ou "deu ruim": a palavra desmorona e cai.',
    dur: 1.1,
  },
  {
    id: 'lineFall',
    slot: 'out',
    label: 'Descer para trás da linha',
    hint: 'O texto desce para trás de uma linha invisível, uma palavra depois da outra.',
    scenario: 'Anúncio de aplicativo ou de marca: a frase sai limpa para dar lugar à próxima.',
    dur: 0.7,
  },
  {
    id: 'blurOut',
    slot: 'out',
    label: 'Desfocar e sumir',
    hint: 'O texto perde o foco, cresce um pouco e some.',
    scenario: 'Fim de cena cinematográfica: o título sai como se a lente desfocasse.',
    dur: 0.7,
  },
  {
    id: 'glitchOut',
    slot: 'out',
    label: 'Glitch saindo',
    hint: 'O texto falha cada vez mais até sumir.',
    scenario: 'Corte seco de gamer: o texto some com falha digital antes do próximo trecho.',
    dur: 0.6,
  },
  {
    id: 'spreadOut',
    slot: 'out',
    label: 'Letras se afastando',
    hint: 'As letras se espalham para os lados e somem.',
    scenario: 'Fim de abertura: o título se desfaz abrindo para os lados.',
    dur: 0.9,
  },
  // ---------- Estilo ----------
  {
    id: 'gradient',
    slot: 'look',
    label: 'Degradê',
    hint: 'As letras com degradê de cima para baixo: a cor do texto em cima e as outras (até 4) descendo. Suavizar cores: 100% mistura tudo, 0% faz faixas.',
    scenario: 'Capa de vídeo colorida: o título não pode ser de uma cor só.',
    colors: ['#ff4fa3'],
    colorSlots: ['Cor de baixo'],
  },
  {
    id: 'holo',
    slot: 'look',
    label: 'Holográfico',
    hint: 'As letras como um espelho holográfico: as cores mudam e correm por dentro delas.',
    scenario: 'Edição estética ou de moda: o texto tem que parecer um adesivo holográfico, mudando de cor.',
    colors: HOLO_COLORS,
    colorSlots: ['Cor 1', 'Cor 2', 'Cor 3', 'Cor 4'],
  },
  {
    id: 'chrome',
    slot: 'look',
    label: 'Cromado',
    hint: 'Letras de metal espelhado, com um reflexo passando.',
    scenario: 'Vídeo de carro, de rap ou de anos 2000: o título tem que ser prateado como cromo.',
  },
  {
    id: 'glass',
    slot: 'look',
    label: 'Vidro',
    hint: 'Letras de vidro: dá para ver o que está atrás delas, borrado e com a cor mudando, e a borda brilha.',
    scenario: 'Fundo colorido que se mexe atrás do título: as letras têm que ser de vidro (o "liquid glass").',
    backdrop: true,
  },
  {
    id: 'cutout',
    slot: 'look',
    label: 'Vazado',
    hint: 'A tela fica coberta por uma cor, e as letras viram janelas: o vídeo aparece por dentro delas.',
    scenario: 'Abertura de vlog de viagem: o vídeo tem que aparecer só por dentro das letras do título.',
    colors: ['#0e0e12'],
    colorSlots: ['Cor da tampa'],
    backdrop: true,
  },
  {
    id: 'invert',
    slot: 'look',
    label: 'Negativo',
    hint: 'As letras ficam transparentes e mostram o vídeo de trás com a cor invertida: no escuro ficam claras, no claro a cor vira a oposta. A cor do texto dá o tom (branco inverte tudo).',
    scenario: 'Vídeo de letra de música (lyrics): a palavra grande tem que mudar de cor sozinha conforme a cena passa atrás dela.',
    backdrop: true,
  },
  {
    id: 'videoFill',
    slot: 'look',
    label: 'Vídeo na letra',
    hint: 'As letras ficam preenchidas com o próprio vídeo, mostrando outro pedaço dele, e uma sombra as separa da cena. Dá para mudar o tamanho e o lugar do vídeo dentro delas, a sombra e a luz.',
    scenario: 'Edit de filme ou de música: a palavra tem que parecer feita da própria cena, com o vídeo passando dentro dela.',
    backdrop: true,
  },
  {
    id: 'tint',
    slot: 'look',
    label: 'Cor transparente',
    hint: 'As letras com a cor que você escolher e o vídeo de trás marcado nelas: o que é escuro na cena fica na cor pura, e o que é claro (um farol, uma luz) aparece escuro dentro da letra.',
    scenario: 'Edit de carro ou de música: a palavra tem que ser vermelha, mas deixar ver os detalhes da cena que passa atrás.',
    backdrop: true,
  },
  {
    id: 'longShadow',
    slot: 'look',
    label: 'Sombra longa',
    hint: 'Uma sombra comprida e sólida, na diagonal, como em cartaz retrô.',
    scenario: 'Vídeo com cara de cartaz retrô: o título precisa de profundidade sem ir para o 3D.',
    colors: ['#1b1b2f'],
    colorSlots: ['Cor da sombra'],
  },
];

export const TEXT_EFFECT_IDS = TEXT_EFFECTS.map((d) => d.id);
export const textEffect = (id: string): TextEffectDef | undefined => TEXT_EFFECTS.find((d) => d.id === id);
export const effectsFor = (slot: TextFxSlot): TextEffectDef[] => TEXT_EFFECTS.filter((d) => d.slot === slot);

/** Uma escolha: o efeito e, opcionais, a duração (entrada e saída), a intensidade e as cores (estilo). */
export interface TextFxPick extends TypingOptions {
  effect: TextEffectId;
  /** Entrada e saída: segundos (sem: o padrão do efeito). */
  duration?: number;
  /** Intensidade/velocidade (0,2 a 3; 1 = normal). */
  amount?: number;
  /** Estilo: as cores do efeito (até 4). */
  colors?: string[];
  /** Degradê: quanto as cores se misturam, 0 (faixas) a 100 (a mistura toda; sem: 100). */
  soft?: number;
  // Só nos que sobem com o tempo de cada letra à mostra (LETTER_TIMED tem o de fábrica de cada um):
  /** De quantos px abaixo a letra sai. */
  rise?: number;
  /** Quantos px de lado (+ vem da esquerda, − da direita). */
  side?: number;
  /** Passa um pouco do lugar e volta. */
  overshoot?: boolean;
  /** A letra surge aos poucos enquanto sobe. */
  fade?: boolean;
  /**
   * O surgimento (com `fade`): quanto do tempo de cada letra ele leva (5 a 100 %; sem: 40, como sempre foi) e a curva
   * dele (sem: reta). Separados da curva do movimento: a letra pode chegar devagar e aparecer logo, ou o contrário.
   */
  fadeTime?: number;
  fadeEase?: Easing;
  /** Segundos entre uma letra (ou palavra) e a próxima. */
  gap?: number;
  /** Segundos de cada uma. */
  each?: number;
  /** Quem sobe primeiro. */
  order?: LetterOrder;
  /** Escondida embaixo da linha do texto: só aparece o que já passou dela. */
  cut?: boolean;
  /** Sobe letra por letra ou palavra por palavra. */
  by?: 'letter' | 'word';
  /** Para onde as letras andam: na entrada, 'up' vem de baixo; na saída, 'up' vai para cima. */
  dir?: 'up' | 'down';
  /** A curva do movimento de cada letra (`curve`: os pontos da curva própria). Sem: a de fábrica do efeito. */
  ease?: Easing;
  curve?: Curve;
  /** Desfoque (px do texto) com que a letra nasce, ou some na saída: vai a 0 no lugar dela, na mesma curva. */
  blur?: number;
  /** Neon acendendo e Escrever em luz: segundos apagado antes de começar. No Digitando, com o cursor piscando. */
  wait?: number;
  // Escrever em luz:
  /** Espessura da linha (px do projeto; sem: acompanha o tamanho da letra). */
  thick?: number;
  /** false: sem o ponto brilhante na ponta da linha. */
  dot?: boolean;
  // Revelar na diagonal:
  /** Inclinação da borda em graus: 0 é em pé (da esquerda para a direita), 90 deitada (de cima para baixo). */
  angle?: number;
  /** O tamanho da borda macia (px do projeto; sem: acompanha o tamanho da letra). */
  edge?: number;
}

/** A ordem das letras no Subir em curva: da esquerda, da direita ou do meio para as pontas. */
export type LetterOrder = 'left' | 'right' | 'middle';
export const LETTER_ORDERS: LetterOrder[] = ['left', 'right', 'middle'];
export const LETTER_ORDER_LABEL: Record<LetterOrder, string> = { left: 'Da esquerda', right: 'Da direita', middle: 'Do meio' };
/** Subir em curva: o padrão e os limites de cada opção. */
export const CURVE = {
  rise: 0.45,
  side: 0.13,
  gap: 0.07,
  each: 0.38,
  RISE_MAX: 2000,
  GAP_MAX: 2,
  EACH_MIN: 0.05,
  EACH_MAX: 5,
} as const;
/** As opções que só alguns efeitos têm: em quais valem, o de fábrica (`fs`: × o tamanho da letra) e os limites. */
export const FX_EXTRAS = {
  wait: { in: ['neonOn', 'neonWrite', 'typewriter'], def: 0, min: 0, max: 20 },
  thick: { in: ['neonWrite'], def: 0.045, fs: true, min: 0.5, max: 60 },
  dot: { in: ['neonWrite'], def: true },
  angle: { in: ['diagonalReveal'], def: 30, min: -90, max: 90 },
  edge: { in: ['diagonalReveal'], def: 0.65, fs: true, min: 0, max: 2000 },
  blur: { in: ['letterCurve', 'letterRise', 'lineRise', 'letterFade', 'diagonalReveal', 'lineFall'], def: 0, min: 0, max: 200 },
} as const;
export type FxExtra = keyof typeof FX_EXTRAS;
export const FX_EXTRA_KEYS = Object.keys(FX_EXTRAS) as FxExtra[];
export const hasExtra = (effect: string | undefined, k: FxExtra): boolean => (FX_EXTRAS[k].in as readonly string[]).includes(effect ?? '');
/** Os campos dos efeitos com o tempo de cada letra à mostra. */
export const CURVE_KEYS = ['rise', 'side', 'overshoot', 'fade', 'fadeTime', 'fadeEase', 'gap', 'each', 'order', 'cut', 'by', 'dir', 'ease', 'curve'] as const;
/** O surgimento de cada letra leva esta parte do tempo dela (%), se ninguém disser outra. */
export const FADE_TIME = 40;
type Timed = { dir?: 'down'; rise: number; side: number; gap: number; each: number; overshoot: boolean; fade: boolean; cut: boolean; by: 'letter' | 'word' };
/** O de fábrica de cada um (`rise` e `side` × o tamanho da letra). */
export const LETTER_TIMED: Partial<Record<TextEffectId, Timed>> = {
  letterCurve: { rise: CURVE.rise, side: CURVE.side, gap: CURVE.gap, each: CURVE.each, overshoot: false, fade: true, cut: false, by: 'letter' },
  letterRise: { rise: 0.8, side: 0, gap: 0.06, each: 0.38, overshoot: true, fade: true, cut: false, by: 'letter' },
  lineRise: { rise: 1.15, side: 0, gap: 0.1, each: 0.6, overshoot: false, fade: false, cut: true, by: 'word' },
  letterFade: { rise: 0, side: 0, gap: 0.06, each: 0.4, overshoot: false, fade: true, cut: false, by: 'letter' },
  neonWrite: { rise: 0, side: 0, gap: 0.3, each: 1.1, overshoot: false, fade: true, cut: false, by: 'letter' },
  diagonalReveal: { rise: 0.55, side: 0, gap: 0.07, each: 0.55, overshoot: false, fade: true, cut: false, by: 'letter' },
  lineFall: { rise: 1.15, side: 0, gap: 0.1, each: 0.42, overshoot: false, fade: false, cut: true, by: 'word', dir: 'down' },
};
/** Estes, sem nenhuma opção mexida, continuam com a conta de sempre (a duração deles é a do efeito todo). */
const timedOf = (pick: TextFxPick): Timed | undefined =>
  (pick.effect === 'letterRise' || pick.effect === 'letterFade' || pick.effect === 'lineFall') && !pick.blur && !CURVE_KEYS.some((k) => pick[k] !== undefined) ? undefined : LETTER_TIMED[pick.effect];
export const wordsOf = (text: string): number => Math.max(1, text.trim().split(/\s+/).length);
export type TextFx = Partial<Record<TextFxSlot, TextFxPick>>;

export const FX_DURATION_MIN = 0.1;
export const FX_DURATION_MAX = 30;
export const FX_AMOUNT_MIN = 0.2;
export const FX_AMOUNT_MAX = 3;
export const FX_COLORS_MAX = 4;
export const FX_SOFT_MIN = 0;
export const FX_SOFT_MAX = 100;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Uma escolha lida do disco (ou colada): o efeito tem que existir e combinar com o lugar. null: não vale. */
export function normalizePick(raw: unknown, slot: TextFxSlot): TextFxPick | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const def = typeof r.effect === 'string' ? textEffect(r.effect) : undefined;
  if (!def || def.slot !== slot) return null;
  const out: TextFxPick = { effect: def.id };
  if (isNum(r.duration) && (slot === 'in' || slot === 'out')) out.duration = r3(Math.min(FX_DURATION_MAX, Math.max(FX_DURATION_MIN, r.duration)));
  if (isNum(r.amount) && r.amount !== 1) out.amount = r3(Math.min(FX_AMOUNT_MAX, Math.max(FX_AMOUNT_MIN, r.amount)));
  if (Array.isArray(r.colors)) {
    const colors = r.colors.filter((c): c is string => typeof c === 'string' && !!c.trim() && c.length < 60).slice(0, FX_COLORS_MAX);
    if (colors.length) out.colors = colors.map((c) => c.trim());
  }
  if (isNum(r.soft) && def.id === 'gradient' && r.soft < FX_SOFT_MAX) out.soft = Math.round(Math.max(FX_SOFT_MIN, r.soft));
  const own = LETTER_TIMED[def.id];
  if (own) {
    const px = (v: number, lo: number) => Math.round(Math.min(CURVE.RISE_MAX, Math.max(lo, v)) * 10) / 10;
    if (isNum(r.rise)) out.rise = px(r.rise, 0);
    if (isNum(r.side)) out.side = px(r.side, -CURVE.RISE_MAX);
    for (const k of ['overshoot', 'fade', 'cut'] as const) if (typeof r[k] === 'boolean' && r[k] !== own[k]) out[k] = r[k] as boolean;
    if ((r.by === 'letter' || r.by === 'word') && r.by !== own.by) out.by = r.by;
    if ((r.dir === 'up' || r.dir === 'down') && r.dir !== (own.dir ?? 'up')) out.dir = r.dir;
    if (isCurve(r.curve) && (r.ease === undefined || r.ease === 'custom')) Object.assign(out, { ease: 'custom', curve: [...r.curve] });
    else if (typeof r.ease === 'string' && r.ease !== 'custom' && EASINGS.includes(r.ease as Easing)) out.ease = r.ease as Easing;
    if (isNum(r.fadeTime) && Math.round(r.fadeTime) !== FADE_TIME) out.fadeTime = Math.round(Math.min(100, Math.max(5, r.fadeTime)));
    if (typeof r.fadeEase === 'string' && r.fadeEase !== 'custom' && r.fadeEase !== 'linear' && EASINGS.includes(r.fadeEase as Easing)) out.fadeEase = r.fadeEase as Easing;
    if (isNum(r.gap)) out.gap = r3(Math.min(CURVE.GAP_MAX, Math.max(0, r.gap)));
    if (isNum(r.each)) out.each = r3(Math.min(CURVE.EACH_MAX, Math.max(CURVE.EACH_MIN, r.each)));
    if (typeof r.order === 'string' && LETTER_ORDERS.includes(r.order as LetterOrder) && r.order !== 'left') out.order = r.order as LetterOrder;
  }
  for (const k of FX_EXTRA_KEYS) {
    if (!hasExtra(def.id, k)) continue;
    const x = FX_EXTRAS[k];
    if (k === 'dot') {
      if (r.dot === false) out.dot = false;
      continue;
    }
    const v = r[k];
    if (!isNum(v) || !('min' in x) || (v === x.def && !('fs' in x))) continue;
    out[k] = Math.round(Math.min(x.max, Math.max(x.min, v)) * (k === 'wait' ? 1000 : 10)) / (k === 'wait' ? 1000 : 10);
  }
  if (def.id === 'typewriter') {
    Object.assign(out, normalizeTyping(r));
    if (out.rate) delete out.duration;
  }
  return out;
}

/** Os efeitos de um clipe lidos do disco: só os que valem; sem nenhum, null (o campo some). */
export function normalizeTextFx(raw: unknown): TextFx | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const out: TextFx = {};
  for (const slot of TEXT_FX_SLOTS) {
    const pick = normalizePick(r[slot], slot);
    if (pick) out[slot] = pick;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Junta mudanças nos efeitos: cada lugar com uma escolha troca (as opções que não vieram ficam se o efeito é o mesmo),
 * com null sai. Devolve null quando não sobra nenhum.
 */
export function mergeTextFx(cur: TextFx | undefined, patch: Partial<Record<TextFxSlot, Partial<TextFxPick> | null>>): TextFx | null {
  const out: TextFx = { ...(cur ?? {}) };
  for (const slot of TEXT_FX_SLOTS) {
    if (!(slot in patch)) continue;
    const v = patch[slot];
    if (v === null || v === undefined) {
      if (v === null) delete out[slot];
      continue;
    }
    const prev = out[slot];
    const effect = v.effect ?? prev?.effect;
    const base = prev && prev.effect === effect ? prev : {};
    const pick = normalizePick({ ...(effect === 'typewriter' ? mergeTyping(base, v) : { ...base, ...v }), ...(v.curve && !v.ease ? { ease: 'custom' } : {}), effect }, slot);
    if (pick) out[slot] = pick;
  }
  return Object.keys(out).length ? out : null;
}

/** Vídeo na letra e Cor transparente: o desenho recebe uma cópia do quadro sem os textos. */
export const needsBehind = (fx: TextFx | undefined): boolean => fx?.look?.effect === 'videoFill' || fx?.look?.effect === 'tint';

/** Os ajustes do Vídeo na letra num instante (as propriedades `fill...` do clipe, com pontos de animação). */
export interface VideoFill {
  /** Tamanho do vídeo dentro das letras (1 = o mesmo da cena). */
  zoom: number;
  /** De que ponto da cena ele vem, em fração do quadro (+ = da direita, de baixo). */
  x: number;
  y: number;
  /** 0: uma imagem só passando por todas as letras; 1: cada letra com um pedaço bem diferente. */
  spread: number;
  shadow: number;
  glow: number;
  /** Luz do vídeo dentro das letras (1 = a mesma da cena). */
  light: number;
}
export const FILL_PROPS = ['fillZoom', 'fillX', 'fillY', 'fillSpread', 'fillLight', 'fillShadow', 'fillGlow'] as const;

/** O lugar de um efeito pelo id (o que a operação textEffect usa para saber onde pôr). */
export const slotOf = (id: string): TextFxSlot | undefined => textEffect(id)?.slot;

/** O efeito precisa ver o que está atrás do texto (vidro, vazado, negativo, vídeo na letra, cor transparente). */
export const needsBackdrop = (fx: TextFx | undefined): boolean => !!fx?.look && !!textEffect(fx.look.effect)?.backdrop;

/** Duração padrão de uma entrada ou saída para um texto com `chars` letras (`text`: para os espaços e o erro da digitação). */
export function fxDuration(pick: TextFxPick, chars: number, words = 1, text?: string): number {
  // O tempo apagado antes de acender não conta na velocidade do efeito: soma na frente.
  if (pick.wait) return r3(pick.wait + fxDuration({ ...pick, wait: undefined }, chars, words, text));
  if (pick.duration !== undefined) return pick.duration;
  if (timedOf(pick)) return r3(curveNatural(pick, chars, words));
  const def = textEffect(pick.effect);
  if (def?.perChar) {
    const [each, min, max] = def.perChar;
    const auto = (n: number) => Math.min(max, Math.max(min, each * Math.max(1, n)));
    return r3(pick.effect === 'typewriter' ? typingTime(pick, chars, text, auto) : auto(chars));
  }
  return def?.dur ?? 0.8;
}

/** A vez de cada letra no Subir em curva (0 = a primeira a subir; letras na mesma distância do meio sobem juntas). */
export function curveRank(order: LetterOrder | undefined, i: number, n: number): number {
  if (order === 'right') return n - 1 - i;
  if (order === 'middle') return Math.floor(Math.abs(i - (n - 1) / 2));
  return i;
}

/** Quanto a subida leva com `chars` letras em `words` palavras: a última começa depois das outras e leva o tempo dela. */
export function curveNatural(pick: TextFxPick, chars: number, words = 1): number {
  const own = LETTER_TIMED[pick.effect] ?? LETTER_TIMED.letterCurve!;
  const n = Math.max(1, (pick.by ?? own.by) === 'word' ? words : chars);
  const last = curveRank(pick.order, pick.order === 'right' ? 0 : n - 1, n);
  return (pick.each ?? own.each) + (pick.gap ?? own.gap) * last;
}

/** Entrada e saída dividem o clipe quando as duas não cabem (cada uma encolhe na proporção). */
export function fxSpans(fx: TextFx, clipDuration: number, chars: number, words = 1, text?: string): { inDur: number; outDur: number } {
  let inDur = fx.in ? fxDuration(fx.in, chars, words, text) : 0;
  let outDur = fx.out ? fxDuration(fx.out, chars, words, text) : 0;
  const room = Math.max(0.05, clipDuration);
  if (inDur + outDur > room) {
    const k = room / (inDur + outDur);
    inDur *= k;
    outDur *= k;
  }
  return { inDur, outDur };
}

const typed = new WeakMap<TextFx, { key: string; k: ReturnType<typeof strokesOf>; outStart: number }>();
/**
 * O relógio da digitação de um texto com `chars` letras no instante `local`: quantas aparecem, o que está escrito errado
 * e todas as teclas, cada uma no tempo dela (Digitando e Apagando). null: o texto não é digitado. O desenho, a caixa que
 * cresce, o teclado e o som das teclas usam a mesma conta.
 */
export function typedAt(c: TextFxClip, local: number, chars: number): TypingClock | null {
  const fx = c.textFx;
  if (!fx || (fx.in?.effect !== 'typewriter' && fx.out?.effect !== 'backspace')) return null;
  const text = c.text ?? '';
  const key = `${c.duration}|${chars}|${text}`;
  let hit = typed.get(fx);
  if (hit?.key !== key) {
    const words = wordsOf(text);
    const { inDur, outDur } = fxSpans(fx, c.duration, chars, words, text);
    const from = fx.in?.wait ? (fx.in.wait / fxDuration(fx.in, chars, words, text)) * inDur : 0;
    const outStart = fx.out?.effect === 'backspace' ? c.duration - outDur : Infinity;
    // O ritmo sai da frase: a cópia de um texto digita igual a ele.
    const seed = seedOf(text);
    hit = { key, outStart, k: strokesOf(fx, chars, text, { from, span: inDur - from, outStart, outDur }, (i, salt) => rnd(seed, i, salt)) };
    typed.set(fx, hit);
  }
  return clockAt(hit!.k, chars, local, hit!.outStart);
}

// ---------- o quadro: o que cada letra faz no instante ----------

/** Uma letra no instante: deslocamento (px do projeto), tamanho, giro (graus), opacidade, troca de letra e cor. */
export interface GlyphFx {
  dx: number;
  dy: number;
  scale: number;
  /** Achatar na vertical (1 = normal). */
  scaleY: number;
  rot: number;
  alpha: number;
  /** Outra letra no lugar (hacker, glitch). */
  ch?: string;
  /** Outra cor (arco-íris). */
  color?: string;
  /** Só aparece acima da linha do texto (o que está embaixo dela fica escondido); 'top': só embaixo do topo dela. */
  cut?: boolean | 'top';
  /** Quanto a letra está acesa (neon piscando, sendo escrita). Sem: 1. Apagada, some, ou mostra o tubo (neon.unlit). */
  light?: number;
  /** Sendo escrita: até onde a linha já andou no contorno (0 a 1) e a opacidade dela. */
  trace?: { p: number; a: number };
  /** Desfoque só desta letra (px do texto). */
  blur?: number;
}

/** Uma letra de outro título desenhada junto (a frase de antes, saindo: src/core/morph.ts), no espaço deste texto. */
export interface GhostGlyph {
  ch: string;
  /** O meio da letra (px do texto, a partir do meio dele), o tamanho (× a letra dela), o giro (graus) e a opacidade. */
  x: number;
  y: number;
  scale: number;
  rot: number;
  alpha: number;
  /** Desfoque (px do texto). */
  blur: number;
  color: string;
  /** A letra dela (fonte, peso, tamanho) e se tem contorno. */
  style: TextStyle;
  stroke: boolean;
}

/** O que a conta de uma letra recebe: a posição dela entre as letras e as palavras, a letra e o meio dela. */
export interface GlyphInfo {
  /** Posição entre as letras visíveis (sem os espaços) e quantas são. */
  i: number;
  n: number;
  /** Posição da palavra e quantas são. */
  word: number;
  words: number;
  ch: string;
  /** Meio da letra em relação ao meio do texto (px do projeto). */
  x: number;
  y: number;
}

export interface TextFxFrame {
  /** Muda quando o desenho muda (a placa de vídeo guarda a imagem do texto por esta chave). */
  key: string;
  /** Folga em volta do texto (× tamanho da letra) para as letras que saem do lugar. */
  pad: number;
  /** Opacidade do texto inteiro (neon acendendo, piscando). */
  alpha: number;
  /** Quanto o texto inteiro está aceso (como o `light` de cada letra). */
  light: number;
  /** Neste instante alguma letra pode estar apagada: é quando o tubo apagado do neon aparece. */
  dims?: boolean;
  /** Escrevendo: a linha que percorre o contorno. */
  trace?: { thick: number; dot: boolean; color?: string };
  /** Revelando na diagonal: o andamento (0 a 1), a inclinação (graus), a borda macia (px) e se vem da direita. */
  sweep?: { p: number; angle: number; edge: number; back: boolean };
  /** Desfoque do texto inteiro (× tamanho da letra). */
  blur: number;
  /** A conta de cada letra (null: a letra não aparece). */
  glyph: (g: GlyphInfo) => GlyphFx | null;
  /** Letras da frase de antes, desenhadas por baixo das deste texto (uma frase virando a outra). */
  ghosts?: GhostGlyph[];
  /** Cursor de digitação: depois da letra `after` (−1 = antes da primeira), aceso ou não. */
  cursor?: { after: number; on: boolean; color?: string; width?: number };
  /** Digitando, a palavra errada antes de corrigir: as letras dela, no lugar da letra `after` (ou grudada na de antes). */
  typo?: { after: number; text: string; glue: boolean };
  /** Glitch: separação das cores (× letra) e faixas [início, fim (0 a 1 da altura), deslocamento (× letra)]. */
  glitch?: { split: number; slices: [number, number, number][] };
  /** Eco: cópias do contorno, a distância entre elas (× letra). */
  echo?: { copies: number; gap: number };
  /** Brilho passando: onde está o reflexo (−0,3 a 1,3 da largura). */
  shine?: number;
  /** Estilo das letras. */
  look?: { id: TextEffectId; colors: string[]; phase: number; amount: number; soft?: number; fill?: VideoFill; /** Cor transparente: quanto do fundo aparece (0 a 1). */ see?: number };
  /** Anotado ao desenhar: alguma letra está meio transparente (entrando ou saindo). */
  faded?: boolean;
}

/** Embaralha (inteiro de 32 bits) e devolve um número de 0 a 1, sempre o mesmo para os mesmos números. */
export function rnd(a: number, b = 0, c = 0): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x9e3779b9, 0x85ebca6b) ^ Math.imul((c | 0) + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Um número do id do clipe (cada título falha e treme do seu jeito). */
export function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h | 0;
}

const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&@*+=?!<>/\\';
/** Uma letra de hacker para a letra `i` no momento `bucket`. */
export const randomGlyph = (seed: number, i: number, bucket: number) => GLYPHS[Math.floor(rnd(seed, i * 131 + 7, bucket) * GLYPHS.length)];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (u: number) => ease('easeOut', u);
const easeIn = (u: number) => ease('easeIn', u);
const easeInOut = (u: number) => ease('easeInOut', u);

/** Andamento de cada letra numa animação letra a letra: as letras começam espalhadas em `spread` do tempo. */
export function letterU(u: number, i: number, n: number, spread = 0.6): number {
  if (n <= 1) return clamp01(u);
  const s = Math.min(0.95, Math.max(0, spread));
  return clamp01((u - (s * i) / (n - 1)) / (1 - s));
}

const idle = (): GlyphFx => ({ dx: 0, dy: 0, scale: 1, scaleY: 1, rot: 0, alpha: 1 });

/** Junta a conta de dois lugares numa letra: deslocamentos e giros somam, tamanho e opacidade multiplicam. */
function combine(a: GlyphFx, b: GlyphFx): GlyphFx {
  return {
    dx: a.dx + b.dx,
    dy: a.dy + b.dy,
    scale: a.scale * b.scale,
    scaleY: a.scaleY * b.scaleY,
    rot: a.rot + b.rot,
    alpha: a.alpha * b.alpha,
    ...(a.ch ?? b.ch ? { ch: a.ch ?? b.ch } : {}),
    ...(a.color ?? b.color ? { color: a.color ?? b.color } : {}),
    ...(a.cut || b.cut ? { cut: a.cut || b.cut } : {}),
    ...(a.light !== undefined || b.light !== undefined ? { light: (a.light ?? 1) * (b.light ?? 1) } : {}),
    ...(a.trace ?? b.trace ? { trace: a.trace ?? b.trace } : {}),
    ...(a.blur !== undefined || b.blur !== undefined ? { blur: Math.max(a.blur ?? 0, b.blur ?? 0) } : {}),
  };
}

/** Força do glitch no momento (`bucket` de 1/12 s): 0 quase sempre, às vezes um surto. */
function glitchBurst(seed: number, bucket: number, amount: number): number {
  if (rnd(seed, bucket, 1) < Math.min(0.85, 0.22 * amount)) return 0.45 + 0.55 * rnd(seed, bucket, 2);
  return 0;
}

/** As faixas do glitch com força `s`: seis faixas de alturas diferentes; algumas pulam para o lado. */
function glitchSlices(seed: number, bucket: number, s: number): [number, number, number][] {
  const cuts = [0];
  for (let j = 1; j < 6; j++) cuts.push(clamp01(j / 6 + (rnd(seed, bucket, 10 + j) - 0.5) * 0.12));
  cuts.push(1);
  cuts.sort((a, b) => a - b);
  const out: [number, number, number][] = [];
  for (let j = 0; j < cuts.length - 1; j++) {
    const jump = rnd(seed, bucket, 30 + j) < 0.5 ? (rnd(seed, bucket, 50 + j) - 0.5) * 0.7 * s : 0;
    out.push([cuts[j], cuts[j + 1], jump]);
  }
  return out;
}

const caretLook = (c: TypingOptions['cursor']) => ({ ...(c?.color ? { color: c.color } : {}), ...(c?.width ? { width: c.width } : {}) });

/** O neon ligando: aceso ou apagado no andamento `u` (pisca algumas vezes e fica). */
const NEON_STEPS: [number, number][] = [
  [0, 0],
  [0.1, 1],
  [0.16, 0],
  [0.3, 1],
  [0.34, 0.15],
  [0.44, 1],
  [0.5, 0],
  [0.58, 1],
];
function neonAt(u: number): number {
  let v = 0;
  for (const [t, a] of NEON_STEPS) if (u >= t) v = a;
  return v;
}

export interface TextFxClip {
  id: string;
  duration: number;
  textFx?: TextFx;
  text?: string;
  /** Os ajustes do Vídeo na letra (`fill...`). */
  props?: Record<string, AnimProp>;
}

/**
 * O quadro dos efeitos de um texto no instante `local` (segundos do clipe), para um texto com `chars` letras
 * visíveis em letra de `fs` px (os deslocamentos saem em px do projeto). null: nada muda neste instante (o texto sai
 * como sempre, pelo caminho comum).
 */
export function textFxFrame(c: TextFxClip, local: number, chars: number, fs: number): TextFxFrame | null {
  const fx = c.textFx;
  if (!fx) return null;
  const seed = seedOf(c.id);
  const D = c.duration;
  const words = wordsOf(c.text ?? '');
  const { inDur, outDur } = fxSpans(fx, D, chars, words, c.text);
  // O tempo apagado antes de começar encolhe junto quando a entrada não cabe no clipe.
  const wait = fx.in?.wait ? (fx.in.wait / fxDuration(fx.in, chars, words, c.text)) * inDur : 0;
  const inSpan = inDur - wait;
  const inU = fx.in && inDur > 0 && local < inDur ? clamp01((local - wait) / inSpan) : null;
  const outStart = D - outDur;
  const outU = fx.out && outDur > 0 && local >= outStart ? clamp01((local - outStart) / outDur) : null;
  // Digitando: o cursor ainda pisca um pouco depois da última letra.
  const typing = typedAt(c, local, chars);
  const caret = fx.in?.effect === 'typewriter' ? fx.in.cursor : undefined;
  const caretAfterIn = fx.in?.effect === 'typewriter' && caret?.on !== false && inU === null && local < inDur + (caret?.end ?? CURSOR_END) && (outU === null || fx.out?.effect !== 'backspace');
  if (inU === null && outU === null && !fx.loop && !fx.look && !caretAfterIn) return null;

  const fns: ((g: GlyphInfo) => GlyphFx | null)[] = [];
  const keys: string[] = [];
  let pad = 0;
  let alpha = 1;
  let light = 1;
  let dims = false;
  let trace: TextFxFrame['trace'];
  let sweep: TextFxFrame['sweep'];
  let blur = 0;
  let cursor: TextFxFrame['cursor'];
  let typo: TextFxFrame['typo'];
  let glitch: TextFxFrame['glitch'];
  let echo: TextFxFrame['echo'];
  let shine: number | undefined;
  let look: TextFxFrame['look'];
  const bucket = (hz: number) => Math.floor(local * hz);

  /**
   * Cada letra (ou palavra) na vez dela (gap), pelo tempo dela (each), com o andamento que desacelera no fim. Sobe em
   * linha (altura) e chega de lado mais cedo (o lado vai com o quadrado): o caminho vira uma curva.
   */
  const riseTimed = (pk: TextFxPick, u: number, inSpan: number, leaving = false) => {
    const own = LETTER_TIMED[pk.effect]!;
    const up = (pk.dir ?? own.dir ?? 'up') === 'up';
    const rise = (pk.rise ?? own.rise * fs) * (up === leaving ? -1 : 1);
    const side = pk.side ?? own.side * fs;
    const natural = curveNatural(pk, chars, words);
    const k = natural > 0 ? inSpan / natural : 1;
    const gap = (pk.gap ?? own.gap) * k;
    const each = Math.max(1e-3, (pk.each ?? own.each) * k);
    const [over, fade, cut, by] = [pk.overshoot ?? own.overshoot, pk.fade ?? own.fade, pk.cut ?? own.cut, pk.by ?? own.by];
    const t = u * inSpan;
    const soft = pk.blur ?? 0;
    pad = Math.max(pad, (Math.abs(rise) + Math.abs(side) + soft * 2) / Math.max(1, fs) + 0.3);
    if (soft) keys.push(`b:${soft}`);
    // O surgimento: a parte do tempo da letra que ele leva e a curva dele.
    const fadeSpan = Math.min(1, Math.max(0.05, (pk.fadeTime ?? FADE_TIME) / 100));
    const fadeCurve = (x: number) => (pk.fadeEase ? clamp01(ease(pk.fadeEase, x)) : x);
    keys.push(`c:${rise}:${side}:${over ? 1 : 0}:${fade ? 1 : 0}:${cut ? 1 : 0}:${by}:${gap}:${each}:${pk.order ?? 'left'}${pk.ease ? `:${pk.ease}:${pk.curve ?? ''}` : ''}${fade && (pk.fadeTime || pk.fadeEase) ? `:f${pk.fadeTime ?? ''}${pk.fadeEase ?? ''}` : ''}`);
    // De trás da linha de baixo (o texto sobe) ou da de cima (ele desce).
    const hide = cut ? { cut: rise < 0 ? ('top' as const) : true } : {};
    fns.push((g) => {
      const [i, n] = by === 'word' ? [g.word, g.words] : [g.i, g.n];
      const lu = clamp01((t - curveRank(pk.order, i, n) * gap) / each);
      if (pk.effect === 'neonWrite') {
        // A linha dá a volta no contorno e, no fim dela, a letra acende e a linha se apaga.
        return { ...idle(), light: easeInOut(clamp01((lu - 0.66) / 0.34)), ...(lu > 0 && lu < 1 ? { trace: { p: easeInOut(clamp01(lu / 0.8)), a: 1 - clamp01((lu - 0.82) / 0.18) } } : {}) };
      }
      if (leaving) {
        if (lu >= 1) return null;
        const e = pk.ease ? ease(pk.ease, lu, pk.curve) : over ? ease('backIn', lu) : easeIn(lu);
        return { ...idle(), dx: side * e * Math.abs(e), dy: rise * e, alpha: fade ? 1 - fadeCurve(clamp01((lu - (1 - fadeSpan)) / fadeSpan)) : 1, ...(soft ? { blur: soft * clamp01(e) } : {}), ...hide };
      }
      if (lu <= 0) return null;
      const e = pk.ease ? ease(pk.ease, lu, pk.curve) : over ? ease('backOut', lu) : easeOut(lu);
      const left = 1 - e;
      const shown = pk.effect === 'letterFade' && !rise && !side && !pk.fadeTime && !pk.fadeEase ? easeOut(lu) : fadeCurve(clamp01(lu / fadeSpan));
      return { ...idle(), dx: -side * left * Math.abs(left), dy: rise * left, alpha: fade ? shown : 1, ...(soft ? { blur: soft * clamp01(left) } : {}), ...hide };
    });
  };

  // ---------- entrada ----------
  if (inU !== null && fx.in) {
    const u = inU;
    const id = fx.in.effect;
    keys.push(`i:${id}:${Math.round(u * 1000)}`);
    switch (id) {
      case 'typewriter': {
        // Letra por letra; o cursor fica logo depois da última que apareceu.
        const { shown, wrong, glue } = typing!;
        fns.push((g) => (g.i < shown ? idle() : null));
        // Esperando para começar, o cursor pisca; digitando, fica aceso.
        const on = local >= wait || Math.floor(local * 4) % 2 === 0;
        if (caret?.on !== false) cursor = { after: shown - 1, on, ...caretLook(caret) };
        if (wrong) typo = { after: shown, text: wrong, glue };
        keys.push(`c${shown}:${wrong}:${on ? 1 : 0}`);
        break;
      }
      case 'decode': {
        const b = bucket(20);
        keys.push(`b${b}`);
        fns.push((g) => {
          // As letras entram em cascata (todas em até 25% do tempo) e se acertam da esquerda para a direita.
          const appear = (g.n > 1 ? g.i / (g.n - 1) : 0) * 0.25;
          if (u < appear) return null;
          const fixAt = 0.3 + (0.7 * (g.i + 1)) / Math.max(1, g.n);
          if (u >= fixAt) return idle();
          return { ...idle(), ch: randomGlyph(seed, g.i, b), alpha: 0.75 };
        });
        break;
      }
      case 'letterFade':
        if (timedOf(fx.in)) {
          riseTimed(fx.in, u, inSpan);
          break;
        }
        fns.push((g) => {
          const lu = letterU(u, g.i, g.n, 0.7);
          return lu <= 0 ? null : { ...idle(), alpha: easeOut(lu) };
        });
        break;
      case 'letterBounce':
        pad = Math.max(pad, 1.4);
        fns.push((g) => {
          const lu = letterU(u, g.i, g.n, 0.55);
          if (lu <= 0) return null;
          return { ...idle(), dy: -(1 - ease('bounce', lu)) * 1.2 * fs, alpha: Math.min(1, lu * 5) };
        });
        break;
      case 'letterRise':
        if (timedOf(fx.in)) {
          riseTimed(fx.in, u, inSpan);
          break;
        }
        pad = Math.max(pad, 1);
        fns.push((g) => {
          const lu = letterU(u, g.i, g.n, 0.6);
          if (lu <= 0) return null;
          return { ...idle(), dy: (1 - ease('backOut', lu)) * 0.8 * fs, alpha: easeOut(lu) };
        });
        break;
      case 'letterCurve':
      case 'lineRise':
        riseTimed(fx.in, u, inSpan);
        break;
      case 'neonWrite':
        riseTimed(fx.in, u, inSpan);
        dims = true;
        trace = { thick: fx.in.thick ?? FX_EXTRAS.thick.def * fs, dot: fx.in.dot ?? true, ...(fx.in.colors?.[0] ? { color: fx.in.colors[0] } : {}) };
        pad = Math.max(pad, (trace.thick * 2) / Math.max(1, fs));
        keys.push(`t:${trace.thick}:${trace.dot ? 1 : 0}:${trace.color ?? ''}`);
        break;
      case 'diagonalReveal':
        riseTimed(fx.in, u, inSpan);
        sweep = { p: u, angle: fx.in.angle ?? FX_EXTRAS.angle.def, edge: fx.in.edge ?? FX_EXTRAS.edge.def * fs, back: fx.in.order === 'right' };
        keys.push(`d:${sweep.angle}:${sweep.edge}`);
        break;
      case 'letterPop':
        pad = Math.max(pad, 0.4);
        fns.push((g) => {
          const lu = letterU(u, g.i, g.n, 0.6);
          if (lu <= 0) return null;
          return { ...idle(), scale: Math.max(0.001, ease('spring', lu)), alpha: Math.min(1, lu * 4) };
        });
        break;
      case 'blurIn': {
        const e = easeOut(u);
        const s = 1 + 0.15 * (1 - e);
        blur = Math.max(blur, 0.35 * (1 - e));
        pad = Math.max(pad, 0.8);
        fns.push((g) => ({ ...idle(), dx: g.x * (s - 1), dy: g.y * (s - 1), scale: s, alpha: e }));
        break;
      }
      case 'glitchIn': {
        const b = bucket(12);
        const s = Math.pow(1 - u, 1.1);
        keys.push(`b${b}`);
        if (s > 0.02) glitch = { split: 0.08 * s, slices: glitchSlices(seed, b, s) };
        pad = Math.max(pad, 0.6);
        // Falha: some e volta, e algumas letras trocam.
        if (rnd(seed, b, 3) < (1 - u) * 0.45) alpha *= 0.15;
        fns.push((g) => (rnd(seed, g.i, b) < (1 - u) * 0.35 ? { ...idle(), ch: randomGlyph(seed, g.i, b) } : idle()));
        break;
      }
      case 'neonOn': {
        light *= neonAt(u);
        dims = true;
        // Uma letra ou outra demora um pouco mais para acender.
        fns.push((g) => (rnd(seed, g.i, 77) < 0.25 && u < 0.75 && u > 0.1 && neonAt(Math.min(1, u * 1.3 - 0.1)) < 0.5 ? { ...idle(), light: 0.2 } : idle()));
        break;
      }
      case 'wordByWord':
        pad = Math.max(pad, 0.3);
        fns.push((g) => {
          const ws = g.words > 0 ? g.word / g.words : 0;
          const wu = clamp01((u - ws) * g.words * 1.6);
          if (wu <= 0) return null;
          const s = 0.7 + 0.3 * ease('backOut', wu);
          return { ...idle(), scale: s, alpha: Math.min(1, wu * 3) };
        });
        break;
      case 'spreadIn': {
        pad = Math.max(pad, 1.5);
        const e = easeOut(u);
        fns.push((g) => ({ ...idle(), dx: g.x * (1 - e) * 1.4, alpha: e }));
        break;
      }
      default:
        break;
    }
  } else if (caretAfterIn) {
    // Depois de digitar: o cursor pisca (duas vezes por segundo) mais um pouco.
    const on = Math.floor((local - inDur) * 4) % 2 === 0;
    cursor = { after: chars - 1, on, ...caretLook(caret) };
    keys.push(`k${on ? 1 : 0}`);
  }

  // ---------- saída ----------
  if (outU !== null && fx.out) {
    const v = outU;
    const id = fx.out.effect;
    keys.push(`o:${id}:${Math.round(v * 1000)}`);
    switch (id) {
      case 'backspace': {
        const left = typing!.shown;
        fns.push((g) => (g.i < left ? idle() : null));
        if (caret?.on !== false) cursor = { after: left - 1, on: true, ...caretLook(caret) };
        keys.push(`c${left}`);
        break;
      }
      case 'encode': {
        const b = bucket(20);
        keys.push(`b${b}`);
        fns.push((g) => {
          const ri = g.n - 1 - g.i;
          const t0 = (0.5 * ri) / Math.max(1, g.n);
          if (v < t0) return idle();
          if (v >= t0 + 0.5) return null;
          return { ...idle(), ch: randomGlyph(seed, g.i, b), alpha: 0.75 };
        });
        break;
      }
      case 'letterFadeOut':
        fns.push((g) => {
          const lu = letterU(v, g.i, g.n, 0.7);
          return lu >= 1 ? null : { ...idle(), alpha: 1 - easeIn(lu) };
        });
        break;
      case 'letterFall':
        pad = Math.max(pad, 3);
        fns.push((g) => {
          const delay = rnd(seed, g.i, 91) * 0.45;
          const lu = clamp01((v - delay) / (1 - 0.45));
          if (lu >= 1) return null;
          const fall = lu * lu;
          return { ...idle(), dy: fall * 2.8 * fs, dx: (rnd(seed, g.i, 92) - 0.5) * 0.6 * fs * lu, rot: (rnd(seed, g.i, 93) - 0.5) * 140 * lu, alpha: lu < 0.6 ? 1 : 1 - (lu - 0.6) / 0.4 };
        });
        break;
      case 'lineFall':
        if (timedOf(fx.out)) {
          riseTimed(fx.out, v, outDur, true);
          break;
        }
        pad = Math.max(pad, 1.5);
        fns.push((g) => {
          const lu = letterU(v, g.word, g.words, 0.4);
          return lu >= 1 ? null : { ...idle(), dy: easeIn(lu) * LETTER_TIMED.lineRise!.rise * fs, cut: true };
        });
        break;
      case 'blurOut': {
        const e = easeIn(v);
        const s = 1 + 0.15 * e;
        blur = Math.max(blur, 0.35 * e);
        pad = Math.max(pad, 0.8);
        fns.push((g) => ({ ...idle(), dx: g.x * (s - 1), dy: g.y * (s - 1), scale: s, alpha: 1 - e }));
        break;
      }
      case 'glitchOut': {
        const b = bucket(12);
        const s = Math.pow(v, 0.9);
        keys.push(`b${b}`);
        if (s > 0.02) glitch = { split: 0.09 * s, slices: glitchSlices(seed, b, s) };
        pad = Math.max(pad, 0.6);
        if (v > 0.97 || rnd(seed, b, 4) < v * 0.5) alpha *= v > 0.97 ? 0 : 0.15;
        fns.push((g) => (rnd(seed, g.i, b + 999) < v * 0.4 ? { ...idle(), ch: randomGlyph(seed, g.i, b) } : idle()));
        break;
      }
      case 'spreadOut':
        pad = Math.max(pad, 1.5);
        fns.push((g) => {
          const e = easeIn(v);
          return { ...idle(), dx: g.x * e * 1.4, alpha: 1 - e };
        });
        break;
      default:
        break;
    }
  }

  // ---------- o tempo todo ----------
  if (fx.loop) {
    const a = fx.loop.amount ?? 1;
    switch (fx.loop.effect) {
      case 'glitch': {
        const b = bucket(12);
        const s = glitchBurst(seed, b, a);
        keys.push(`g${b}`);
        pad = Math.max(pad, 0.6);
        if (s > 0) {
          glitch = { split: Math.max(glitch?.split ?? 0, 0.07 * s * Math.min(2, a)), slices: glitchSlices(seed, b, s * Math.min(2, a)) };
          fns.push((g) => (rnd(seed, g.i, b + 5000) < 0.1 * s ? { ...idle(), ch: randomGlyph(seed, g.i, b) } : idle()));
        }
        break;
      }
      case 'wave': {
        pad = Math.max(pad, 0.4 * a);
        keys.push(`w${Math.round(local * 60)}`);
        fns.push((g) => ({ ...idle(), dy: Math.sin(local * Math.PI * 2 * 0.9 - g.i * 0.55) * 0.12 * a * fs }));
        break;
      }
      case 'jitter': {
        const b = bucket(15);
        keys.push(`j${b}`);
        pad = Math.max(pad, 0.2 * a);
        fns.push((g) => ({
          ...idle(),
          dx: (rnd(seed, g.i, b * 3) - 0.5) * 0.07 * a * fs,
          dy: (rnd(seed, g.i, b * 3 + 1) - 0.5) * 0.07 * a * fs,
          rot: (rnd(seed, g.i, b * 3 + 2) - 0.5) * 7 * a,
        }));
        break;
      }
      case 'rainbow': {
        keys.push(`r${Math.round(local * 60)}`);
        fns.push((g) => ({ ...idle(), color: `hsl(${Math.round((((local * 140 * a - g.i * 24) % 360) + 360) % 360)}, 95%, 62%)` }));
        break;
      }
      case 'flicker': {
        const b = bucket(10);
        keys.push(`f${b}`);
        dims = true;
        if (rnd(seed, b, 21) < 0.09 * a) light *= rnd(seed, b, 22) < 0.5 ? 0.12 : 0.45;
        fns.push((g) => (rnd(seed, g.i, b + 700) < 0.035 * a ? { ...idle(), light: 0.15 } : idle()));
        break;
      }
      case 'shine': {
        const period = 2.2 / Math.max(0.2, a);
        const ph = (local % period) / period;
        shine = -0.3 + ph * 1.9;
        keys.push(`s${Math.round(local * 60)}`);
        break;
      }
      case 'echo': {
        const open = 0.6 + 0.4 * Math.sin(local * 2.6 * a);
        echo = { copies: 3, gap: 0.55 * open };
        pad = Math.max(pad, 2);
        keys.push(`e${Math.round(local * 60)}`);
        break;
      }
      case 'scramble': {
        const b = bucket(8);
        keys.push(`x${b}`);
        fns.push((g) => (rnd(seed, g.i, b + 300) < 0.07 * a ? { ...idle(), ch: randomGlyph(seed, g.i, b) } : idle()));
        break;
      }
      default:
        break;
    }
  }

  // ---------- estilo ----------
  if (fx.look) {
    const def = textEffect(fx.look.effect);
    const a = fx.look.amount ?? 1;
    const colors = fx.look.colors?.length ? fx.look.colors : (def?.colors ?? []);
    const animated = fx.look.effect === 'holo' || fx.look.effect === 'chrome';
    const phase = animated ? local * 0.35 * a : 0;
    look = { id: fx.look.effect, colors, phase, amount: a, ...(fx.look.soft !== undefined ? { soft: fx.look.soft } : {}) };
    const at = (name: string) => evalClipProp({ start: 0, props: c.props ?? {} } as Clip, name, local) / 100;
    if (fx.look.effect === 'tint') keys.push(String((look.see = at('tintSee'))));
    if (fx.look.effect === 'videoFill') {
      look.fill = { zoom: Math.max(0.1, at('fillZoom')), x: at('fillX'), y: at('fillY'), spread: at('fillSpread'), shadow: at('fillShadow'), glow: at('fillGlow'), light: 1 + at('fillLight') };
      keys.push(Object.values(look.fill).join(','));
    }
    if (fx.look.effect === 'longShadow') pad = Math.max(pad, 0.5 * a);
    keys.push(`l:${fx.look.effect}:${colors.join(',')}:${a}${fx.look.soft !== undefined ? `:s${fx.look.soft}` : ''}${animated ? `:${Math.round(local * 60)}` : ''}`);
  }

  const glyph = (g: GlyphInfo): GlyphFx | null => {
    let out = idle();
    for (const fn of fns) {
      const r = fn(g);
      if (!r) return null;
      out = combine(out, r);
    }
    return out;
  };
  return {
    key: keys.join('|'),
    pad,
    alpha,
    light,
    blur,
    glyph,
    ...(dims ? { dims } : {}),
    ...(trace ? { trace } : {}),
    ...(sweep ? { sweep } : {}),
    ...(cursor ? { cursor } : {}),
    ...(typo ? { typo } : {}),
    ...(glitch ? { glitch } : {}),
    ...(echo ? { echo } : {}),
    ...(shine !== undefined ? { shine } : {}),
    ...(look ? { look } : {}),
  };
}

/** Para a dica do clipe e o resumo da IA: os nomes dos efeitos escolhidos. */
export function textFxSummary(fx: TextFx | undefined): string {
  if (!fx) return '';
  return TEXT_FX_SLOTS.filter((s) => fx[s])
    .map((s) => textEffect(fx[s]!.effect)?.label ?? fx[s]!.effect)
    .join(' + ');
}

/** Dividir um texto em `L` (segundos do clipe): a entrada fica no primeiro pedaço e a saída no último. */
export function splitTextFx(fx: TextFx | undefined): { left: TextFx | null; right: TextFx | null } {
  if (!fx) return { left: null, right: null };
  const { out, ...left } = fx;
  const { in: _in, ...right } = fx;
  return { left: Object.keys(left).length ? left : null, right: Object.keys(right).length ? right : null };
}
