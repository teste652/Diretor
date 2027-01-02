// Formas e peças prontas (Adicionar › Formas): retângulo, círculo, linha, seta, ligação entre duas camadas e as peças de
// interface que aparecem em anúncio de aplicativo (cursor, botão, janela, celular, balão, notificação...).
// Uma peça é um grupo de camadas comuns, com nome: dá para abrir, trocar o texto, a cor e a animação de cada pedaço.
// Os tamanhos são os de um quadro com 1080 px no lado menor e crescem junto com o projeto.

import { evalClipProp, colorToNum } from './properties';
import { isGroup, settled } from './attach';
import { type Clip, type Easing, type Layer3DClip, type Layer3DFields, type Project, type ShapeSpec, type TextStyle, type TitleClip, findClip, isLayer3DKind, newId, projectDuration } from './model';
import type { NewClipSpec, Op } from './operations';
import { glassFor, glassPreset, scaleGlass } from './glass';
import { scaleRim } from './rim';
import { DEFAULT_KEYBOARD, keyboardHeight } from './keyboard';
import { scaleBox } from './textBox';
import { typedAt } from './textFx';
import { letterCount } from './typing';
import { frontLevelAt } from './stack';
import { round } from './time';

export type PieceGroup = 'formas' | 'desenhos' | 'pecas' | 'vidro';
export const PIECE_GROUPS: { id: PieceGroup; label: string }[] = [
  { id: 'formas', label: 'Formas e linhas' },
  { id: 'desenhos', label: 'Desenhos' },
  { id: 'pecas', label: 'Peças de aplicativo' },
  { id: 'vidro', label: 'Vidro' },
];

const ACCENT = '#3b82f6';
const INK = '#111827';
const SOFT = '#6b7280';

/** Um pedaço da peça: o lugar é em volta do meio dela. */
type Part = {
  key: string;
  name: string;
  x?: number;
  y?: number;
  shape?: Partial<ShapeSpec>;
  text?: string;
  size?: number;
  style?: Partial<TextStyle>;
  /** Texto preso pela borda esquerda. */
  left?: boolean;
  shadow?: { y: number; blur: number; power: number };
  extra?: Partial<NewClipSpec>;
  /** Pontos de animação: [tempo, valor, curva]. */
  keys?: Record<string, [number, number, Easing?][]>;
};

type Given = { color: string; text: string; text2: string };
export interface PieceDef {
  id: string;
  label: string;
  group: PieceGroup;
  /** O texto e a segunda linha de fábrica (as peças com texto). */
  text?: string;
  text2?: string;
  color?: string;
  parts: (g: Given) => Part[];
  /** O ponto do grupo (de onde ele cresce e gira), em volta do meio. Sem: o meio. */
  pivot?: [number, number];
  /** Liga duas camadas: precisa do campo `between`. */
  link?: boolean;
  /** O teclado: fica embaixo do quadro e segue um título digitado (campo `from`). */
  typed?: boolean;
  /** A conversa: quem monta é src/core/chat.ts, pela lista de mensagens (addChat). */
  chat?: boolean;
}

const card = { y: 14, blur: 40, power: 28 };
const one = (id: string, label: string, group: PieceGroup, shape: Partial<ShapeSpec>, color = '#ffffff'): PieceDef => ({
  id,
  label,
  group,
  color,
  parts: (g) => [{ key: '', name: label, shape: { ...shape, ...(shape.stroke ? { stroke: g.color } : { color: g.color }) } }],
});
const line = (id: string, label: string, shape: Partial<ShapeSpec>): PieceDef =>
  one(id, label, 'formas', { type: 'path', stroke: '#ffffff', strokeWidth: 10, hollow: true, points: [[-260, 0], [260, 0]], ...shape });
const drawing = (id: string, label: string, d: string, w: number, h: number, color: string, more: Partial<ShapeSpec> = {}): PieceDef => one(id, label, 'desenhos', { type: 'path', d, width: w, height: h, ...more }, color);
/** Desenho só de traço, que se desenha sozinho. */
const sketch = (id: string, label: string, d: string, w: number, h: number, color: string): PieceDef => ({
  id,
  label,
  group: 'desenhos',
  color,
  parts: (g) => [{ key: '', name: label, shape: { type: 'path', d, width: w, height: h, stroke: g.color, strokeWidth: 26, hollow: true }, keys: { drawTo: [[0, 0, 'easeOut'], [0.6, 100]] } }],
});

/** Uma forma de vidro, num dos modelos de src/core/glass.ts. */
const glassy = (preset: string, sh: Partial<ShapeSpec> & { width: number; height: number }, color?: string): Partial<ShapeSpec> => {
  const m = glassPreset(preset)!;
  return { ...sh, color: color ?? m.color, glass: glassFor(m, sh.width, sh.height) };
};
const pane = (id: string, label: string, preset: string, sh: Partial<ShapeSpec> & { width: number; height: number }): PieceDef => one(id, label, 'vidro', glassy(preset, sh), glassPreset(preset)!.color);
const LENS = 'M17 10 A7 7 0 1 1 3 10 A7 7 0 1 1 17 10 M15 15 L21 21';

/** A setinha do cursor: a ponta é o canto de cima à esquerda. */
const CURSOR = 'M0 0 L0 17.2 L4.1 13.4 L6.8 19.6 L9.6 18.4 L6.9 12.3 L12.4 12.3 Z';

export const PIECES: PieceDef[] = [
  one('retangulo', 'Retângulo', 'formas', { type: 'rect', width: 560, height: 320, radius: 0 }),
  one('arredondado', 'Cantos redondos', 'formas', { type: 'rect', width: 560, height: 320, radius: 48 }),
  one('circulo', 'Círculo', 'formas', { type: 'ellipse', width: 340, height: 340 }),
  one('anel', 'Anel', 'formas', { type: 'ellipse', width: 340, height: 340, hollow: true, stroke: '#ffffff', strokeWidth: 16 }),
  one('moldura', 'Moldura', 'formas', { type: 'rect', width: 560, height: 320, radius: 32, hollow: true, stroke: '#ffffff', strokeWidth: 10 }),
  line('linha', 'Linha', {}),
  line('seta', 'Seta', { tip: 'arrow' }),
  line('curva', 'Seta curva', { tip: 'arrow', bend: 32 }),
  line('tracejada', 'Tracejada', { dash: 26, gap: 22, dashMove: 60 }),
  { ...line('ligacao', 'Ligar 2 camadas', { tip: 'arrow', tail: 'dot', bend: 18 }), link: true },

  drawing('estrela', 'Estrela', 'M12 1.6 L15.2 8.3 L22.6 9.3 L17.2 14.4 L18.5 21.8 L12 18.2 L5.5 21.8 L6.8 14.4 L1.4 9.3 L8.8 8.3 Z', 320, 306, '#facc15'),
  drawing('coracao', 'Coração', 'M12 21 C5 15.6 1.5 12.2 1.5 7.8 C1.5 4.6 4 2.4 6.8 2.4 C8.9 2.4 10.9 3.5 12 5.5 C13.1 3.5 15.1 2.4 17.2 2.4 C20 2.4 22.5 4.6 22.5 7.8 C22.5 12.2 19 15.6 12 21 Z', 320, 284, '#ef4444'),
  drawing('raio', 'Raio', 'M13.5 1 L3.5 13.6 L10.6 13.6 L9.2 23 L20 9.6 L12.6 9.6 Z', 250, 333, '#fde047'),
  drawing('gota', 'Gota', 'M12 1.5 C12 1.5 4 10.4 4 15 A8 8 0 0 0 20 15 C20 10.4 12 1.5 12 1.5 Z', 240, 322, '#38bdf8'),
  sketch('certo', 'Certo', 'M2 12.5 L9 19.5 L22 5', 300, 218, '#22c55e'),
  sketch('errado', 'X', 'M3 3 L21 21 M21 3 L3 21', 240, 240, '#ef4444'),
  sketch('rabisco', 'Sublinhado', 'M1 8 C20 2 40 3 60 5 C75 6.5 88 6 99 3 C80 7 55 9 34 13', 620, 70, '#facc15'),
  sketch('circulado', 'Circulado', 'M60 3 C25 0 3 12 3 26 C3 42 28 50 56 49 C88 48 108 38 107 23 C106 9 80 1 40 6', 620, 290, '#ef4444'),

  {
    id: 'cursor',
    label: 'Cursor',
    group: 'pecas',
    color: '#0b0b0f',
    pivot: [0, 0],
    parts: (g) => [{ key: 'seta', name: 'Setinha', x: 39, y: 61, shape: { type: 'path', d: CURSOR, width: 78, height: 122, color: g.color, stroke: '#ffffff', strokeWidth: 7 }, shadow: { y: 8, blur: 14, power: 40 } }],
  },
  {
    id: 'botao',
    label: 'Botão',
    group: 'pecas',
    text: 'Começar agora',
    color: ACCENT,
    parts: (g) => [
      { key: 'fundo', name: 'Fundo', shape: { type: 'rect', width: Math.max(260, g.text.length * 29 + 130), height: 124, radius: 62, color: g.color }, shadow: { y: 12, blur: 30, power: 30 } },
      { key: 'texto', name: 'Texto', text: g.text, size: 48, style: { fontWeight: 700 } },
    ],
  },
  {
    id: 'janela',
    label: 'Janela do navegador',
    group: 'pecas',
    text: 'seusite.com.br',
    color: '#ffffff',
    parts: (g) => [
      { key: 'fundo', name: 'Janela', shape: { type: 'rect', width: 940, height: 600, radius: 28, color: g.color }, shadow: card },
      { key: 'barra', name: 'Barra', y: -258, shape: { type: 'path', d: 'M0 84 L0 28 A28 28 0 0 1 28 0 L912 0 A28 28 0 0 1 940 28 L940 84 Z', width: 940, height: 84, color: '#e5e7eb' } },
      { key: 'fechar', name: 'Bolinha vermelha', x: -426, y: -258, shape: { type: 'ellipse', width: 22, height: 22, color: '#ef4444' } },
      { key: 'menor', name: 'Bolinha amarela', x: -390, y: -258, shape: { type: 'ellipse', width: 22, height: 22, color: '#f59e0b' } },
      { key: 'maior', name: 'Bolinha verde', x: -354, y: -258, shape: { type: 'ellipse', width: 22, height: 22, color: '#22c55e' } },
      { key: 'endereco', name: 'Endereço: fundo', x: 30, y: -258, shape: { type: 'rect', width: 620, height: 50, radius: 25, color: '#ffffff' } },
      { key: 'texto', name: 'Endereço', x: 30, y: -258, text: g.text, size: 26, style: { color: SOFT, fontWeight: 600 } },
    ],
  },
  {
    id: 'celular',
    label: 'Celular',
    group: 'pecas',
    color: '#f8fafc',
    parts: (g) => [
      { key: 'corpo', name: 'Corpo', shape: { type: 'rect', width: 470, height: 960, radius: 72, color: '#0b0b0f', stroke: '#3f3f46', strokeWidth: 4 }, shadow: card },
      { key: 'tela', name: 'Tela', shape: { type: 'rect', width: 434, height: 924, radius: 56, color: g.color } },
      { key: 'camera', name: 'Câmera', y: -426, shape: { type: 'rect', width: 124, height: 34, radius: 17, color: '#0b0b0f' } },
      { key: 'barra', name: 'Barrinha', y: 440, shape: { type: 'rect', width: 150, height: 8, radius: 4, color: '#a1a1aa' } },
    ],
  },
  {
    id: 'balao',
    label: 'Balão de conversa',
    group: 'pecas',
    text: 'Oi! Tudo bem?',
    color: '#22c55e',
    // Um título só, com a caixa dele (style.box): trocar a frase ajusta o balão, em quantas linhas ela der.
    parts: (g) => [
      {
        key: '',
        name: 'Balão',
        text: g.text,
        size: 46,
        style: { fontWeight: 600, align: 'left', background: g.color, box: { padX: 44, padY: 33, radius: 44, maxWidth: 760, tail: { side: 'left', at: 'bottom', size: 40 }, shadow: { color: '#000000', x: 0, y: 8, blur: 24, power: 22 } } },
      },
    ],
  },
  { id: 'conversa', label: 'Conversa', group: 'pecas', chat: true, parts: () => [] },
  {
    id: 'teclado',
    label: 'Teclado de celular',
    group: 'pecas',
    typed: true,
    parts: () => [{ key: '', name: 'Teclado', shape: { type: 'rect', width: 1080, height: keyboardHeight(1080, 'iphone', false), radius: 0, keyboard: { ...DEFAULT_KEYBOARD } } }],
  },
  {
    id: 'notificacao',
    label: 'Notificação',
    group: 'pecas',
    text: 'Nova mensagem',
    text2: 'Toque para ver',
    color: ACCENT,
    parts: (g) => [
      { key: 'fundo', name: 'Fundo', shape: { type: 'rect', width: 760, height: 168, radius: 44, color: '#ffffff' }, shadow: card },
      { key: 'icone', name: 'Ícone', x: -298, shape: { type: 'rect', width: 104, height: 104, radius: 26, color: g.color } },
      { key: 'sino', name: 'Sino', x: -298, shape: { type: 'path', d: 'M12 2 C8 2 6 5 6 9 C6 14 3.5 15.5 3.5 17 L20.5 17 C20.5 15.5 18 14 18 9 C18 5 16 2 12 2 Z M9.6 19 A2.5 2.5 0 0 0 14.4 19 Z', width: 48, height: 55, color: '#ffffff' } },
      { key: 'texto', name: 'Título', x: -220, y: -26, text: g.text, size: 40, left: true, style: { color: INK, fontWeight: 700 } },
      ...(g.text2 ? [{ key: 'texto2', name: 'Mensagem', x: -220, y: 28, text: g.text2, size: 32, left: true, style: { color: SOFT, fontWeight: 600 } }] : []),
    ],
  },
  {
    id: 'busca',
    label: 'Barra de busca',
    group: 'pecas',
    text: 'o que você procura?',
    color: '#ffffff',
    parts: (g) => [
      { key: 'fundo', name: 'Fundo', shape: { type: 'rect', width: 820, height: 120, radius: 60, color: g.color }, shadow: card },
      { key: 'lupa', name: 'Lupa', x: -346, shape: { type: 'path', d: LENS, width: 46, height: 46, stroke: SOFT, strokeWidth: 7, hollow: true } },
      { key: 'texto', name: 'Texto digitado', x: -296, text: g.text, size: 42, left: true, style: { color: INK, fontWeight: 600 }, extra: { textFx: { in: { effect: 'typewriter' } } } },
    ],
  },
  {
    id: 'pino',
    label: 'Pino de mapa',
    group: 'pecas',
    color: '#ef4444',
    pivot: [0, 104],
    parts: (g) => [
      { key: 'chao', name: 'Sombra no chão', y: 106, shape: { type: 'ellipse', width: 84, height: 24, color: 'rgba(0,0,0,0.35)', blur: 8 } },
      { key: 'pino', name: 'Pino', shape: { type: 'path', d: 'M12 24 C12 24 21 15 21 9.4 A9 9 0 0 0 3 9.4 C3 15 12 24 12 24 Z', width: 156, height: 208, color: g.color } },
      { key: 'furo', name: 'Furo', y: -26, shape: { type: 'ellipse', width: 60, height: 60, color: '#ffffff' } },
    ],
  },
  {
    id: 'interruptor',
    label: 'Interruptor',
    group: 'pecas',
    color: '#22c55e',
    parts: (g): Part[] => [
      { key: 'fundo', name: 'Fundo', shape: { type: 'rect', width: 220, height: 120, radius: 60, color: '#9ca3af' }, keys: { shapeColor: [[0.8, colorToNum('#9ca3af')!, 'easeInOut'], [1.05, colorToNum(g.color) ?? 0]] } },
      { key: 'botao', name: 'Bolinha', x: -50, shape: { type: 'ellipse', width: 100, height: 100, color: '#ffffff' }, shadow: { y: 5, blur: 12, power: 30 }, keys: { x: [[0.8, -50, 'easeInOut'], [1.05, 50]] } },
    ],
  },
  {
    id: 'progresso',
    label: 'Barra de progresso',
    group: 'pecas',
    color: ACCENT,
    parts: (g) => [
      { key: 'trilho', name: 'Trilho', shape: { type: 'path', points: [[-340, 0], [340, 0]], stroke: '#d1d5db', strokeWidth: 36, hollow: true } },
      { key: 'barra', name: 'Barra', shape: { type: 'path', points: [[-340, 0], [340, 0]], stroke: g.color, strokeWidth: 36, hollow: true }, keys: { drawTo: [[0.2, 0, 'easeInOut'], [2, 100]] } },
    ],
  },
  {
    id: 'cartao',
    label: 'Cartão',
    group: 'pecas',
    text: 'Título do cartão',
    text2: 'Uma frase curta explicando',
    color: ACCENT,
    parts: (g) => [
      { key: 'fundo', name: 'Fundo', shape: { type: 'rect', width: 620, height: 380, radius: 40, color: '#ffffff' }, shadow: card },
      { key: 'topo', name: 'Topo colorido', y: -84, shape: { type: 'path', d: 'M0 212 L0 40 A40 40 0 0 1 40 0 L580 0 A40 40 0 0 1 620 40 L620 212 Z', width: 620, height: 212, color: g.color } },
      { key: 'texto', name: 'Título', x: -270, y: 70, text: g.text, size: 44, left: true, style: { color: INK, fontWeight: 700 } },
      ...(g.text2 ? [{ key: 'texto2', name: 'Frase', x: -270, y: 128, text: g.text2, size: 32, left: true, style: { color: SOFT, fontWeight: 600 } }] : []),
    ],
  },

  pane('vidro-painel', 'Painel fosco', 'fosco', { type: 'rect', width: 640, height: 400, radius: 64 }),
  pane('vidro-liquido', 'Painel líquido', 'liquido', { type: 'rect', width: 640, height: 400, radius: 90 }),
  pane('vidro-escuro', 'Painel escuro', 'escuro', { type: 'rect', width: 640, height: 400, radius: 64 }),
  pane('vidro-gota', 'Gota redonda', 'liquido', { type: 'ellipse', width: 380, height: 380 }),
  pane('vidro-lupa', 'Lupa', 'lupa', { type: 'ellipse', width: 380, height: 380 }),
  {
    id: 'vidro-botao',
    label: 'Botão de vidro',
    group: 'vidro',
    text: 'Começar agora',
    color: '#ffffff',
    parts: (g) => [
      { key: 'fundo', name: 'Vidro', shape: glassy('liquido', { type: 'rect', width: Math.max(260, g.text.length * 29 + 150), height: 136, radius: 68 }, g.color) },
      { key: 'texto', name: 'Texto', text: g.text, size: 48, style: { fontWeight: 700 } },
    ],
  },
  {
    id: 'vidro-busca',
    label: 'Busca de vidro',
    group: 'vidro',
    text: 'o que você procura?',
    color: '#ffffff',
    parts: (g) => [
      // A luz passeia pela borda enquanto o texto é digitado.
      { key: 'fundo', name: 'Vidro', shape: glassy('fosco', { type: 'rect', width: 860, height: 128, radius: 64 }, g.color), keys: { glassLight: [[0, -75, 'easeInOut'], [2.5, 75]] } },
      { key: 'lupa', name: 'Lupa', x: -362, shape: { type: 'path', d: LENS, width: 48, height: 48, stroke: '#ffffff', strokeWidth: 6, hollow: true } },
      { key: 'texto', name: 'Texto digitado', x: -308, text: g.text, size: 46, left: true, style: { fontWeight: 600 }, extra: { textFx: { in: { effect: 'typewriter' } } } },
    ],
  },
  {
    id: 'vidro-musica',
    label: 'Música tocando',
    group: 'vidro',
    text: 'Nome da música',
    text2: 'Artista',
    color: '#0b0f14',
    parts: (g) => [
      { key: 'fundo', name: 'Vidro', shape: glassy('escuro', { type: 'rect', width: 560, height: 144, radius: 72 }, g.color) },
      { key: 'disco', name: 'Bolinha', x: -208, shape: { type: 'ellipse', width: 92, height: 92, color: '#ffffff' } },
      { key: 'nota', name: 'Nota', x: -210, shape: { type: 'path', d: 'M9 17.5 A3 2.6 0 1 1 7.4 15.2 L7.4 4 L19 2 L19 15 A3 2.6 0 1 1 17.4 12.8 L17.4 6.4 L9 7.9 Z', width: 46, height: 52, color: INK } },
      { key: 'texto', name: 'Música', x: -140, y: g.text2 ? -24 : 0, text: g.text, size: 42, left: true, style: { fontWeight: 700 } },
      ...(g.text2 ? [{ key: 'texto2', name: 'Artista', x: -140, y: 28, text: g.text2, size: 32, left: true, style: { color: '#ffffffb3', fontWeight: 600 } }] : []),
    ],
  },
];

export const PIECE_IDS = PIECES.map((x) => x.id);
export const pieceDef = (id: unknown): PieceDef | undefined => PIECES.find((x) => x.id === id);

/** Os campos da operação addPiece (um `type`, para caber no tipo Op). */
export type AddPieceSpec = {
  piece: string;
  /** Onde começa (s da linha do tempo; sem: 0) e quanto dura (sem: 5 s, ou até o fim do vídeo, se faltar menos). */
  at?: number;
  duration?: number;
  /** O lugar do meio dela (px, a partir do meio do quadro) e o tamanho (1 = o de fábrica). */
  x?: number;
  y?: number;
  scale?: number;
  text?: string;
  text2?: string;
  color?: string;
  /** O id da peça; os pedaços ganham `${id}_${pedaço}`. */
  id?: string;
  /** Só na ligação: as duas camadas. */
  between?: [string, string];
  /** Só no teclado: o título digitado (sem: o que estiver sendo digitado nessa hora). */
  from?: string;
};
export const ADD_PIECE_KEYS = ['piece', 'at', 'duration', 'x', 'y', 'scale', 'text', 'text2', 'color', 'id', 'between', 'from'];

export function pieceDuration(p: Project, at: number): number {
  const left = projectDuration(p) - at;
  return left > 0.5 && left < 5 ? round(left) : 5;
}

/** "Botão", depois "Botão 2", "Botão 3"... para achar cada um na lista. */
export function freshName(p: Project, label: string): string {
  const used = new Set(p.clips.map((c) => c.name));
  if (!used.has(label)) return label;
  let n = 2;
  while (used.has(`${label} ${n}`)) n++;
  return `${label} ${n}`;
}

const px = (v: number) => Math.round(v * 10) / 10 || 0;

/** As camadas de uma peça, num passo só: uma forma sozinha, ou um grupo com os pedaços dentro. */
export function pieceOps(p: Project, s: AddPieceSpec): Op[] {
  const def = pieceDef(s.piece)!;
  if (def.chat) return [{ op: 'addChat', ...Object.fromEntries((['at', 'duration', 'x', 'y', 'scale', 'id'] as const).flatMap((k) => (s[k] === undefined ? [] : [[k, s[k]]]))) }];
  const { width: W, height: H } = p.settings;
  const u = Math.min(W, H) / 1080;
  const pair = def.link ? s.between!.map((x) => findClip(p, x)!) : [];
  const typed = def.typed ? typedTitle(p, s) : undefined;
  if (typed && s.at === undefined) return pieceOps(p, { ...s, from: typed.id, at: typed.start, duration: s.duration ?? typedUntil(typed) });
  const from = pair.length ? Math.max(...pair.map((c) => c.start)) : 0;
  const to = pair.length ? Math.min(...pair.map((c) => c.start + c.duration)) : 0;
  const at = round(s.at ?? from);
  const duration = s.duration ?? (to - at >= 0.1 ? round(to - at) : pieceDuration(p, at));
  const k = (s.scale ?? 1) * u;
  const parts = def.parts({ color: s.color ?? def.color ?? '#ffffff', text: s.text ?? def.text ?? '', text2: s.text2 ?? def.text2 ?? '' });
  const kb = def.typed ? parts[0].shape! : null;
  // O teclado encosta embaixo do quadro.
  const [x, y] = [s.x ?? 0, s.y ?? (kb ? px((H - kb.height! * k) / 2) : 0)];
  if (kb && typed) kb.keyboard = { ...kb.keyboard!, from: typed.id };
  // Uma camada só (as formas, o balão): entra sem grupo.
  const alone = parts.length === 1 && !parts[0].key;
  const id = s.id ?? newId(!alone ? 'grp' : parts[0].shape ? 'shp' : 'ttl');
  const level = frontLevelAt(p, at, at + duration);
  const name = freshName(p, def.label);
  const [vx, vy] = def.pivot ?? [0, 0];
  const ops: Op[] = [];
  if (!alone) ops.push({ op: 'addClip', clip: { kind: 'shape', id, name, start: at, duration, group: { x: px(x + vx * k), y: px(y + vy * k) }, ...(level ? { level } : {}) } });
  for (const part of parts) {
    const pid = alone ? id : `${id}_${part.key}`;
    const spec: NewClipSpec = { kind: part.shape ? 'shape' : 'title', id: pid, name: alone ? name : part.name, start: at, duration, ...(alone ? (level ? { level } : {}) : { parentId: id }), ...part.extra };
    if (part.shape) spec.shape = sized(part.shape, k, pair);
    else {
      spec.text = part.text;
      spec.style = { fontFamily: 'Inter', color: '#ffffff', background: '', shadow: false, wrap: false, align: part.left ? 'left' : 'center', ...part.style, fontSize: Math.min(400, Math.max(6, px(part.size! * k))), ...(part.style?.box ? { box: scaleBox(part.style.box, k) } : {}) };
      if (part.left) spec.anchor = 'left';
    }
    if (part.shadow) spec.shadow = { x: 0, y: px(part.shadow.y * k), blur: px(part.shadow.blur * k), power: part.shadow.power };
    ops.push({ op: 'addClip', clip: spec });
    const place = { x: px(x + (part.x ?? 0) * k), y: px(y + (part.y ?? 0) * k) };
    if (!pair.length) for (const a of ['x', 'y'] as const) if (place[a]) ops.push({ op: 'setProperty', clipId: pid, prop: a, value: place[a] });
    for (const [prop, keys] of Object.entries(part.keys ?? {}))
      for (const [t, v, ease] of keys) if (t < duration) ops.push({ op: 'setKeyframe', clipId: pid, prop, t, v: prop === 'x' ? px(x + v * k) : prop === 'y' ? px(y + v * k) : v, ease: ease ?? 'linear' });
  }
  return ops;
}

/** O título digitado que o teclado segue: o pedido, ou o que está sendo digitado em `at` (o último a entrar). */
function typedTitle(p: Project, s: AddPieceSpec): TitleClip | undefined {
  const titles = p.clips.filter((c): c is TitleClip => c.kind === 'title');
  if (s.from) return titles.find((c) => c.id === s.from);
  const at = s.at ?? 0;
  return titles.filter((c) => c.textFx?.in?.effect === 'typewriter' && at >= c.start - 1 && at < c.start + c.duration).sort((a, b) => b.start - a.start)[0];
}

/** Até um instante depois da última tecla, com o tempo de o teclado descer. */
function typedUntil(c: TitleClip): number {
  const last = typedAt(c, 0, letterCount(c.text))?.strokes.filter((k) => k.t < c.duration).at(-1)?.t;
  return round(Math.min(c.duration, last === undefined ? c.duration : Math.max(1.2, last + 0.4 + DEFAULT_KEYBOARD.slide)));
}

/** A forma no tamanho do projeto; na ligação, com as pontas nas duas camadas. */
function sized(sh: Partial<ShapeSpec>, k: number, pair: Clip[]): Partial<ShapeSpec> {
  const out: Partial<ShapeSpec> = { ...sh };
  for (const f of ['width', 'height', 'strokeWidth', 'radius', 'blur', 'dash', 'gap', 'dashMove'] as const) if (sh[f] !== undefined) out[f] = px(sh[f]! * k);
  if (sh.points) out.points = sh.points.map(([a, b]) => [px(a * k), px(b * k)]);
  if (sh.glass) out.glass = scaleGlass(sh.glass, k);
  if (sh.rim) out.rim = scaleRim(sh.rim, k);
  if (pair.length) Object.assign(out, { linkA: { clipId: pair[0].id, side: 'auto' }, linkB: { clipId: pair[1].id, side: 'auto' } });
  return out;
}

/** O que está errado no pedido de uma peça. */
export function pieceErrors(p: Project, s: Record<string, unknown>): string[] {
  const out: string[] = [];
  const def = pieceDef(s.piece);
  if (!def) return [`piece: ${PIECE_IDS.join(', ')}.`];
  const num = (k: string, a: number, b: number) => {
    const v = s[k];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < a || v > b)) out.push(`${k} vai de ${a} a ${b}.`);
  };
  num('at', 0, 36_000);
  num('duration', 0.1, 36_000);
  num('x', -10_000, 10_000);
  num('y', -10_000, 10_000);
  num('scale', 0.05, 20);
  for (const k of ['text', 'text2'] as const) if (s[k] !== undefined && (typeof s[k] !== 'string' || (s[k] as string).length > 200)) out.push(`${k} deve ser um texto de até 200 letras.`);
  if (s.text !== undefined && def.text === undefined) out.push(`A peça "${def.id}" não tem texto.`);
  if (s.text2 !== undefined && def.text2 === undefined) out.push(`A peça "${def.id}" não tem segunda linha.`);
  if (s.color !== undefined && colorToNum(String(s.color)) === null) out.push('color deve ser uma cor #rrggbb.');
  if (s.from !== undefined) {
    if (!def.typed) out.push('from vale só para a peça "teclado".');
    else if (typeof s.from !== 'string' || findClip(p, s.from)?.kind !== 'title') out.push('from: o id do título com o efeito Digitando.');
  }
  if (def.link) {
    const ids = s.between;
    if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1]) out.push('between: os ids das 2 camadas que a linha liga.');
    else
      for (const x of ids) {
        const c = typeof x === 'string' ? findClip(p, x) : undefined;
        if (!c || !isLayer3DKind(c.kind)) out.push(`between: "${String(x)}" não é uma camada de imagem do projeto.`);
      }
  } else if (s.between !== undefined) out.push('between vale só para a peça "ligacao".');
  return out;
}

// ---------- clique ----------

/** Os campos da operação click (um `type`, para caber no tipo Op). */
export type ClickSpec = {
  /** Quem clica: o cursor (ou qualquer camada). */
  clipId: string;
  /** Quando (s da linha do tempo). */
  at: number;
  /** A camada ou o grupo que é apertado junto (o botão). */
  target?: string;
  color?: string;
  /** false: sem o anel que abre no lugar do clique. */
  ring?: boolean;
  /** O id do anel. */
  id?: string;
};
export const CLICK_KEYS = ['clipId', 'at', 'target', 'color', 'ring', 'id'];
const RING = 0.55;

/** Um aperto: a camada diminui e volta, em cima do tamanho que ela já tem naquela hora. */
function press(c: Clip, at: number, depth: number): Op[] {
  const t = at - c.start;
  const v = (x: number) => evalClipProp(c, 'scale', c.start + x);
  const times: [number, number, Easing][] = [
    [Math.max(0, t - 0.1), 1, 'easeInOut'],
    [t, depth, 'easeOut'],
    [Math.min(c.duration, t + 0.2), 1, 'linear'],
  ];
  return times.map(([x, k, ease]) => ({ op: 'setKeyframe', clipId: c.id, prop: 'scale', t: round(x), v: Math.round(v(x) * k * 1000) / 1000, ease }));
}

/** O clique: o cursor aperta, o botão desce junto e um anel abre no lugar. Tudo camada e ponto de animação comum. */
export function clickOps(p: Project, s: ClickSpec): Op[] {
  const c = findClip(p, s.clipId) as Layer3DClip;
  const target = s.target ? findClip(p, s.target) : undefined;
  const ops: Op[] = [...press(c, s.at, 0.84), ...(target ? press(target, s.at, 0.94) : [])];
  if (s.ring === false) return ops;
  const id = s.id ?? newId('shp');
  const u = Math.min(p.settings.width, p.settings.height) / 1080;
  const group = isGroup(c);
  // Num grupo, o anel entra nele e fica no ponto do grupo (a ponta da setinha); senão, no meio da camada naquela hora.
  const now = group ? null : settled(p, c, s.at).c;
  const spot = group ? { x: (c as { group: { x: number; y: number } }).group.x, y: (c as { group: { x: number; y: number } }).group.y } : { x: evalClipProp(now!, 'x', s.at), y: evalClipProp(now!, 'y', s.at) };
  const duration = round(Math.max(0.1, Math.min(RING, c.start + c.duration - s.at)));
  const level = (c as Layer3DFields).level;
  ops.push({
    op: 'addClip',
    clip: { kind: 'shape', id, name: 'Anel do clique', start: round(s.at), duration, ...(group ? { parentId: c.id } : level ? { level } : {}), shape: { type: 'ellipse', width: Math.round(190 * u), height: Math.round(190 * u), hollow: true, stroke: s.color ?? '#ffffff', strokeWidth: Math.max(1, Math.round(12 * u)) } },
  });
  for (const a of ['x', 'y'] as const) if (px(spot[a])) ops.push({ op: 'setProperty', clipId: id, prop: a, value: px(spot[a]) });
  ops.push(
    { op: 'setKeyframe', clipId: id, prop: 'scale', t: 0, v: 0.15, ease: 'easeOut' },
    { op: 'setKeyframe', clipId: id, prop: 'scale', t: duration, v: 1, ease: 'linear' },
    { op: 'setKeyframe', clipId: id, prop: 'opacity', t: 0, v: 1, ease: 'easeInOut' },
    { op: 'setKeyframe', clipId: id, prop: 'opacity', t: duration, v: 0, ease: 'linear' },
  );
  return ops;
}

export function clickErrors(p: Project, s: Record<string, unknown>): string[] {
  const out: string[] = [];
  const inside = (c: Clip) => typeof s.at === 'number' && s.at >= c.start - 1e-6 && s.at < c.start + c.duration;
  for (const k of ['clipId', 'target'] as const) {
    if (k === 'target' && s.target === undefined) continue;
    const c = typeof s[k] === 'string' ? findClip(p, s[k] as string) : undefined;
    if (!c || !isLayer3DKind(c.kind)) out.push(`${k}: "${String(s[k])}" não é uma camada de imagem do projeto.`);
    else if (!inside(c)) out.push(`at (${String(s.at)}) fica fora de "${c.id}" (${c.start} a ${round(c.start + c.duration)} s).`);
  }
  if (s.target !== undefined && s.target === s.clipId) out.push('target é a camada que é apertada, não a que clica.');
  if (s.color !== undefined && colorToNum(String(s.color)) === null) out.push('color deve ser uma cor #rrggbb.');
  if (s.ring !== undefined && typeof s.ring !== 'boolean') out.push('ring deve ser true ou false.');
  return out;
}

/** O tamanho da peça (px de um quadro de 1080), para a prévia da galeria. */
export function pieceSize(def: PieceDef): [number, number] {
  let [w, h] = [0, 0];
  for (const q of def.parts({ color: '#ffffff', text: def.text ?? '', text2: def.text2 ?? '' })) {
    const sh = q.shape;
    const box = q.style?.box;
    if (box) {
      // O texto com a caixa dele: a largura pela conta das letras (a galeria só precisa do enquadramento).
      const row = Array.from(q.text ?? '').length * q.size! * 0.55 + (box.padX ?? 0) * 2 + (box.tail?.size ?? 0) * 2;
      w = Math.max(w, Math.min(row, box.maxWidth ?? row));
      h = Math.max(h, q.size! * 1.2 + (box.padY ?? 0) * 2);
    }
    if (!sh) continue;
    const pts = sh.points;
    const [sw, shh] = pts ? [Math.max(...pts.map((a) => Math.abs(a[0]))) * 2, Math.abs(sh.bend ?? 0) * 6] : [sh.width ?? 0, sh.height ?? 0];
    w = Math.max(w, Math.abs(q.x ?? 0) * 2 + sw + (sh.strokeWidth ?? 0));
    h = Math.max(h, Math.abs(q.y ?? 0) * 2 + shh + (sh.strokeWidth ?? 0));
  }
  return [w, h];
}
