// Modelos de legenda: o que cada um é, a palavra da vez do karaokê, a palavra destacada automática e o emoji que
// combina com o texto. Puro (sem canvas): usado pelo desenho (src/core/render.ts), pelas operações e pelo Claude.

import type { CaptionClip, CaptionPreset } from './model';

export interface CaptionTemplate {
  id: CaptionPreset;
  label: string;
  /** O que ele faz, curto (dica ao parar o mouse). */
  hint: string;
}

/**
 * No vídeo em pé (Reels, Shorts, TikTok), a legenda fica um pouco abaixo do meio, onde se lê no celular: a base a 65%
 * da altura, longe do nome da conta e sem cobrir o rosto. No resto, a base fica a 90% (a Posição Y conta a partir dela).
 */
export const CAPTION_TALL_BASE = 0.65;
/** A Posição Y que leva a legenda da base normal (90%) para a do vídeo em pé, em px do quadro; 0 fora do vídeo em pé. */
export const tallCaptionY = (width: number, height: number): number => (height / width >= 1.6 ? Math.round((CAPTION_TALL_BASE - 0.9) * height) : 0);

export const CAPTION_TEMPLATES: CaptionTemplate[] = [
  { id: 'padrao', label: 'Sombra', hint: 'Letra branca com sombra, sem caixa.' },
  { id: 'caixa', label: 'Caixa', hint: 'Letra branca numa caixa escura.' },
  { id: 'destaque', label: 'Destaque', hint: 'Letra escura numa caixa azul-clara.' },
  { id: 'contorno', label: 'Contorno', hint: 'Letra grossa, em caixa alta, com contorno preto.' },
  { id: 'palavra', label: 'Palavra', hint: 'Uma palavra em amarelo. Clique nas palavras para escolher.' },
  { id: 'karaoke', label: 'Karaokê', hint: 'A palavra da vez acende, no tempo da legenda.' },
  { id: 'emoji', label: 'Emoji', hint: 'Um emoji grande em cima, que combina com o texto.' },
];

export const captionTemplate = (id: CaptionPreset): CaptionTemplate | undefined => CAPTION_TEMPLATES.find((t) => t.id === id);

/** As palavras do texto, na ordem (o que o desenho conta: separadas por espaço ou quebra de linha). */
export function captionWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** Só as letras e números de uma palavra (sem pontuação), para comparar. */
const bare = (w: string) =>
  w
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/** Pesos do karaokê: o tempo de cada palavra cresce com o tamanho dela (uma palavra longa leva mais para falar). */
export function wordWeights(words: string[]): number[] {
  return words.map((w) => Math.max(2, bare(w).length) + 1);
}

/**
 * A palavra da vez no karaokê, no instante `local` (segundos desde o começo da legenda): o tempo da legenda é
 * dividido pelas palavras, cada uma pelo tamanho dela. −1: a legenda não tem palavras.
 */
export function karaokeWord(c: Pick<CaptionClip, 'text' | 'duration'>, local: number): number {
  const words = captionWords(c.text);
  if (!words.length) return -1;
  const w = wordWeights(words);
  const total = w.reduce((a, b) => a + b, 0);
  const u = Math.min(1, Math.max(0, local / Math.max(1e-6, c.duration))) * total;
  let acc = 0;
  for (let i = 0; i < w.length; i++) {
    acc += w[i];
    if (u < acc) return i;
  }
  return words.length - 1;
}

/** Quando cada palavra do karaokê começa (segundos desde o começo da legenda). */
export function karaokeTimes(c: Pick<CaptionClip, 'text' | 'duration'>): number[] {
  const words = captionWords(c.text);
  const w = wordWeights(words);
  const total = w.reduce((a, b) => a + b, 0) || 1;
  const out: number[] = [];
  let acc = 0;
  for (const x of w) {
    out.push((acc / total) * c.duration);
    acc += x;
  }
  return out;
}

/** A palavra destacada quando a pessoa não escolheu: a mais longa (a primeira, no empate). −1: sem palavras. */
export function autoEmphasis(text: string): number {
  const words = captionWords(text);
  let best = -1;
  let len = 0;
  words.forEach((w, i) => {
    const n = bare(w).length;
    if (n > len) (best = i), (len = n);
  });
  return best;
}

/** As palavras destacadas da legenda: as escolhidas ou, no modelo Palavra, a automática. */
export function emphasisOf(c: Pick<CaptionClip, 'text' | 'preset' | 'emphasis'>): number[] {
  const n = captionWords(c.text).length;
  const chosen = (c.emphasis ?? []).filter((i) => i < n);
  if (chosen.length) return chosen;
  if (c.preset === 'palavra') {
    const a = autoEmphasis(c.text);
    return a >= 0 ? [a] : [];
  }
  return [];
}

/** Emojis prontos do seletor (os mais usados em legenda). */
export const EMOJI_CHOICES = ['🔥', '😂', '❤️', '💰', '💡', '✅', '❌', '⚠️', '🎯', '🚀', '✨', '👀', '🤔', '😱', '🙏', '💪', '🎉', '📈', '⏰', '🏆'];

/** Começo de palavra → emoji (sem acentos, minúsculas; as de até 3 letras valem só inteiras). O primeiro que aparece no texto vale. */
const EMOJI_WORDS: [string[], string][] = [
  [['dinheiro', 'grana', 'real', 'reais', 'lucro', 'venda', 'vender', 'pagar', 'pago', 'preco', 'caro', 'barato', 'rico', 'salario', 'investi'], '💰'],
  [['amor', 'amo', 'amei', 'coracao', 'paixao', 'apaixon', 'carinho'], '❤️'],
  [['fogo', 'quente', 'incrivel', 'brabo', 'insano', 'absurdo', 'top'], '🔥'],
  [['ideia', 'dica', 'truque', 'segredo'], '💡'],
  [['kkk', 'haha', 'rir', 'risada', 'engracad', 'piada'], '😂'],
  [['medo', 'assust', 'chocad', 'choque', 'socorro'], '😱'],
  [['atencao', 'cuidado', 'alerta', 'perigo', 'aviso'], '⚠️'],
  [['certo', 'pronto', 'feito', 'consegui', 'funciona', 'sim'], '✅'],
  [['errado', 'erro', 'nunca', 'pare', 'proibid'], '❌'],
  [['meta', 'objetivo', 'alvo', 'foco', 'focar'], '🎯'],
  [['rapido', 'acelera', 'lancamento', 'lancar', 'decol', 'foguete'], '🚀'],
  [['olha', 'olhe', 'veja', 'repara', 'presta'], '👀'],
  [['pergunta', 'duvida', 'porque', 'pensa', 'sera'], '🤔'],
  [['obrigad', 'gratidao', 'deus', 'fe', 'reza'], '🙏'],
  [['forca', 'treino', 'academia', 'forte', 'musculo'], '💪'],
  [['festa', 'parabens', 'comemor', 'aniversario'], '🎉'],
  [['cresc', 'aument', 'subiu', 'subir', 'resultado', 'vendas'], '📈'],
  [['tempo', 'hora', 'minuto', 'agora', 'hoje', 'prazo'], '⏰'],
  [['ganh', 'venc', 'vitoria', 'campeao', 'melhor', 'sucesso'], '🏆'],
  [['novo', 'nova', 'novidade', 'magia', 'lindo', 'linda', 'brilh'], '✨'],
  [['triste', 'chor', 'saudade'], '😢'],
  [['comida', 'fome', 'comer', 'receita', 'delicia'], '🍔'],
  [['musica', 'cantar', 'som'], '🎵'],
  [['video', 'filme', 'gravar', 'camera'], '🎬'],
  [['foto', 'fotografia'], '📸'],
  [['celular', 'telefone', 'app', 'aplicativo'], '📱'],
  [['trabalho', 'empresa', 'negocio', 'cliente', 'chefe'], '💼'],
  [['estud', 'aprend', 'escola', 'livro', 'aula', 'curso'], '📚'],
  [['dormir', 'sono', 'cansad'], '😴'],
  [['viagem', 'viajar', 'praia', 'ferias'], '🌴'],
  [['casa', 'lar'], '🏠'],
  [['carro', 'dirigir'], '🚗'],
];

/** Um emoji que combina com o texto (o do primeiro assunto que aparece; sem nenhum, ✨). */
export function emojiFor(text: string): string {
  const words = captionWords(text).map(bare).filter(Boolean);
  for (const w of words)
    for (const [keys, emoji] of EMOJI_WORDS) if (keys.some((k) => (k.length <= 3 && k !== 'kkk' ? w === k : w.startsWith(k)))) return emoji;
  return text.includes('?') ? '🤔' : '✨';
}

/** Emoji válido para guardar (um ou poucos caracteres, sem letras comuns). */
export function emojiError(v: unknown): string | null {
  if (typeof v !== 'string') return 'emoji deve ser um texto (ex.: "🔥") ou "" para tirar.';
  if (v.length > 16) return 'emoji: um só (até 16 caracteres).';
  if (/[a-z0-9]/i.test(v)) return 'emoji: mande o próprio emoji (ex.: "🔥"), não o nome dele.';
  return null;
}

/**
 * Dividir uma legenda no instante `local` (Ctrl+D): o texto se parte na palavra cujo começo (no tempo do karaokê)
 * fica mais perto do corte, com pelo menos uma palavra de cada lado. null: uma palavra só, não dá para partir.
 */
export function splitCaptionText(c: Pick<CaptionClip, 'text' | 'duration'>, local: number): [string, string] | null {
  const words = captionWords(c.text);
  if (words.length < 2) return null;
  const times = karaokeTimes(c);
  let best = 1;
  for (let i = 1; i < words.length; i++) if (Math.abs(times[i] - local) < Math.abs(times[best] - local)) best = i;
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')];
}
