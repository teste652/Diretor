// Registro de propriedades animáveis. Para adicionar recursos novos (rotação 3D,
// perspectiva, máscaras com cantos arredondados...) basta registrar aqui: as
// operações, a validação, o painel de propriedades e as ferramentas MCP são
// genéricos e passam a aceitar a nova propriedade.

import { EPS, LAST_IN, FRAME_SLACK } from './time';
import type { AnimProp, Clip, ClipKind, Curve, Easing, Keyframe, ShapePts } from './model';

export interface PropDef {
  name: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  default: number;
  step: number;
  kinds: ClipKind[];
  /**
   * Grupo de controles: as de cor ficam na tela Cor, as de 3D na tela Motion 3D, as da máscara na seção Máscara e o
   * número do contador na seção Contador e o "Ver através" na seção Atrás da pessoa (não na lista de Animação da tela
   * Editar).
   */
  group?: 'color' | '3d' | 'mask' | 'counter' | 'matte' | 'look';
  /** Guardada só quando muda (sem ela, vale o padrão): o clipe não carrega dezenas de zeros. */
  sparse?: boolean;
  /**
   * Como `sparse`, só nestes tipos: o tipo ganhou a propriedade depois, e o clipe antigo (sem ela) fica igual ao que
   * era (a chave dos trechos renderizados não muda).
   */
  sparseIn?: ClipKind[];
  /**
   * A forma de uma máscara por pontos: cada ponto de animação guarda os pontos da forma (`Keyframe.pts`), não um
   * número. Os painéis de números (valor, gráfico da curva) não valem para ela.
   */
  shape?: boolean;
  /**
   * Do visual da camada (largura, cor, contorno, sombra...): onde fica o valor parado dentro do clipe. Ele continua lá;
   * a propriedade só existe quando tem pontos de animação, e aí vale no lugar dele (src/core/look.ts).
   */
  look?: readonly string[];
  /** O valor é uma cor (COLOR_BASE + 0xRRGGBB): entre dois pontos, as cores se misturam. */
  rgb?: boolean;
}

/**
 * Uma cor num ponto de animação é um número: esta base mais 0xRRGGBB. Nenhuma outra propriedade chega perto dela, então
 * a conta entre dois pontos sabe, só pelo número, que tem de misturar canal por canal.
 */
export const COLOR_BASE = 2 ** 40;
const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Acima dos 24 bits da cor fica o quanto ela é transparente (0 = opaca: a cor sem transparência guarda o número de sempre). */
const CLEAR = 2 ** 24;
/** O maior número de cor: branco, todo transparente. */
export const COLOR_MAX = COLOR_BASE + 255 * CLEAR + 0xffffff;

/** "#rrggbb", "#rrggbbaa" (com transparência) ou #rgb no número de um ponto de animação. null: não é uma cor assim. */
export function colorToNum(hex: unknown): number | null {
  if (typeof hex !== 'string' || !HEX_RE.test(hex.trim())) return null;
  const h = hex.trim().slice(1);
  const clear = h.length === 8 ? 255 - parseInt(h.slice(6), 16) : 0;
  return COLOR_BASE + clear * CLEAR + parseInt(h.length === 3 ? [...h].map((x) => x + x).join('') : h.slice(0, 6), 16);
}
/** As partes de um número de cor: os 24 bits da cor e a opacidade (0 a 255). */
function colorParts(v: number): [rgb: number, alpha: number] {
  const n = Math.min(COLOR_MAX - COLOR_BASE, Math.max(0, Math.round(v - COLOR_BASE)));
  return [n % CLEAR, 255 - Math.floor(n / CLEAR)];
}
/** A cor de um ponto de animação como texto: "#rrggbb" ou, com transparência, "#rrggbbaa". */
export const numToColor = (v: number): string => {
  const [rgb, alpha] = colorParts(v);
  return `#${rgb.toString(16).padStart(6, '0')}${alpha < 255 ? alpha.toString(16).padStart(2, '0') : ''}`;
};
export const isColorNum = (v: number): boolean => v >= COLOR_BASE;
export const isRgbProp = (name: string): boolean => !!propDef(name)?.rgb;

function mixColor(a: number, b: number, k: number): number {
  const [[x, xa], [y, ya]] = [colorParts(a), colorParts(b)];
  const mix = (p: number, q: number) => Math.min(255, Math.max(0, Math.round(p + (q - p) * k)));
  let out = 0;
  for (const s of [16, 8, 0]) out |= mix((x >> s) & 255, (y >> s) & 255) << s;
  // A transparência mistura junto: de opaca para transparente, a cor some aos poucos.
  return COLOR_BASE + (255 - mix(xa, ya)) * CLEAR + out;
}

/** A propriedade só é guardada no clipe desse tipo quando muda. */
export const isSparseFor = (d: PropDef, kind: ClipKind): boolean => !!d.sparse || !!d.sparseIn?.includes(kind);

const color = (name: string, label: string, extra: Partial<PropDef> = {}): PropDef => ({
  name,
  label,
  unit: '',
  min: -100,
  max: 100,
  default: 0,
  step: 1,
  kinds: ['video'],
  group: 'color',
  sparse: true,
  ...extra,
});
const wheel = (key: string, label: string): PropDef[] => [
  color(`wheel${key}X`, `${label}: cor ↔ (azul +, amarelo −)`),
  color(`wheel${key}Y`, `${label}: cor ↕ (vermelho +, verde −)`),
  color(`wheel${key}Lum`, `${label}: luz`),
];

/** Do espaço 3D (tela Motion 3D): só valem com o 3D da camada ligado; a câmera sempre tem. */
const space = (name: string, label: string, extra: Partial<PropDef> = {}): PropDef => ({
  name,
  label,
  unit: '°',
  min: -3600,
  max: 3600,
  default: 0,
  step: 1,
  kinds: ['video', 'title', 'image', 'shape', 'camera'],
  group: '3d',
  sparse: true,
  ...extra,
});

/** Da máscara (src/core/mask.ts): no espaço do próprio clipe, só valem com `clip.mask`. */
const mask = (name: string, label: string, extra: Partial<PropDef> = {}): PropDef => ({
  name,
  label,
  unit: '%',
  min: -1000,
  max: 1000,
  default: 0,
  step: 0.5,
  kinds: ['video', 'title', 'image', 'shape'],
  group: 'mask',
  sparse: true,
  ...extra,
});

/** Do visual da camada: o valor parado mora no clipe (`path`), e a propriedade só guarda a animação dele. */
const look = (name: string, label: string, kinds: ClipKind[], path: string, extra: Partial<PropDef> = {}): PropDef => ({
  name,
  label,
  unit: 'px',
  min: 0,
  max: 400,
  default: 0,
  step: 1,
  kinds,
  group: 'look',
  sparse: true,
  look: path.split('.'),
  ...extra,
});
const lookColor = (name: string, label: string, kinds: ClipKind[], path: string): PropDef =>
  look(name, label, kinds, path, { unit: '', min: COLOR_BASE, max: COLOR_MAX, default: COLOR_BASE, rgb: true });
const LAYERS: ClipKind[] = ['video', 'title', 'image', 'shape'];

/** Os números de uma máscara (`index` 0 = a 1ª: maskX...; 1 = a 2ª: mask2X...). */
function maskSeries(index: number): PropDef[] {
  const p = index === 0 ? 'mask' : `mask${index + 1}`;
  const n = index === 0 ? '' : `Máscara ${index + 1}: `;
  return [
    mask(`${p}X`, index === 0 ? 'Máscara X' : `${n}posição X`),
    mask(`${p}Y`, index === 0 ? 'Máscara Y' : `${n}posição Y`),
    mask(`${p}W`, `${n}${index ? 'largura' : 'Largura'}`, { min: 0, max: 400, default: 60 }),
    mask(`${p}H`, `${n}${index ? 'altura' : 'Altura'}`, { min: 0, max: 400, default: 60 }),
    mask(`${p}Radius`, `${n}${index ? 'cantos' : 'Cantos'}`, { min: 0, max: 50, step: 1 }),
    mask(`${p}Feather`, `${n}${index ? 'borda suave' : 'Borda suave'}`, { unit: 'px', min: 0, max: 1000, step: 1 }),
    // A forma da máscara por pontos (os pontos em cada ponto de animação; `v` é só a marca da forma).
    mask(`${p}Path`, `${n}${index ? 'forma dos pontos' : 'Forma dos pontos'}`, { unit: '', min: 0, max: SHAPE_MARK_MAX, step: 1, shape: true }),
  ];
}

// ---------- a forma da máscara por pontos (pontos de animação com `pts`) ----------

/** Maior marca de forma (o `v` de um ponto de animação da forma). */
export const SHAPE_MARK_MAX = 2 ** 31;
/** Até onde um ponto da forma pode ir (em % da caixa da máscara, a partir do meio). */
export const SHAPE_POINT_LIMIT = 400;

/** A propriedade é a forma de uma máscara por pontos (pontos de animação com `pts`)? */
export const isShapeProp = (name: string): boolean => !!propDef(name)?.shape;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Os pontos de uma forma lidos de qualquer jeito razoável ([x, y] ou {x, y}); vazio: não é uma forma. */
export function readShapePts(raw: unknown): ShapePts {
  if (!Array.isArray(raw)) return [];
  const out: ShapePts = [];
  for (const q of raw) {
    let x: unknown;
    let y: unknown;
    if (Array.isArray(q)) [x, y] = q;
    else if (q && typeof q === 'object') ({ x, y } = q as Record<string, unknown>);
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return [];
    const lim = (v: number) => r2(Math.min(SHAPE_POINT_LIMIT, Math.max(-SHAPE_POINT_LIMIT, v)));
    out.push([lim(x), lim(y)]);
  }
  return out;
}

/** `{ pts }` para um ponto de animação lido do disco (sem uma forma de 3 pontos ou mais, nada). */
export function readPts(raw: unknown): { pts?: ShapePts } {
  const pts = readShapePts(raw);
  return pts.length >= 3 ? { pts } : {};
}

/** A marca de uma forma (o `v` do ponto de animação): formas iguais têm a mesma marca, de 1 a SHAPE_MARK_MAX. */
export function shapeMark(pts: ShapePts): number {
  let h = 0x811c9dc5;
  const mix = (n: number) => {
    h ^= n & 0xffff;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= (n >>> 16) & 0xffff;
    h = Math.imul(h, 0x01000193) >>> 0;
  };
  mix(pts.length);
  for (const [x, y] of pts) {
    mix(Math.round(x * 100) | 0);
    mix(Math.round(y * 100) | 0);
  }
  return (h % (SHAPE_MARK_MAX - 1)) + 1;
}

/**
 * A forma no tempo `t` (segundos do clipe) pelos pontos de animação de `p`: antes do primeiro, a do primeiro; depois do
 * último, a do último; entre dois, cada ponto anda em linha reta com a suavização do da esquerda (Mola e Elástico
 * passam do ponto e voltam). null: sem pontos de animação com forma.
 */
export function evalShape(p: AnimProp | undefined, t: number): ShapePts | null {
  const kfs = p?.keyframes;
  if (!kfs?.length) return null;
  const s = (isTimeSorted(kfs) ? kfs : sortedKeyframes(kfs)).filter((k) => k.pts && k.pts.length >= 3);
  if (!s.length) return null;
  let j = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i].t <= t) j = i;
    else break;
  }
  if (j < 0) return s[0].pts!;
  if (j === s.length - 1) return s[j].pts!;
  const a = s[j];
  const b = s[j + 1];
  const A = a.pts!;
  const B = b.pts!;
  // Formas com números de pontos diferentes não se misturam (não deveria acontecer): fica a da esquerda.
  if (A.length !== B.length) return A;
  const span = b.t - a.t;
  const u = span <= 0 ? 1 : (t - a.t) / span;
  const e = ease(a.ease, u, a.curve);
  if (e === 0) return A;
  return A.map(([x, y], i) => [x + (B[i][0] - x) * e, y + (B[i][1] - y) * e]);
}

/**
 * Para as contas genéricas de keyframes (aparar, dividir, apagar trecho): na propriedade da forma, os pontos e a marca
 * da forma no tempo `t`, para um ponto de animação novo nesse instante; nas outras, nada.
 */
export function shapeValueAt(p: AnimProp | undefined, t: number): { pts?: ShapePts; v?: number } {
  if (!p?.keyframes.some((k) => k.pts)) return {};
  const pts = evalShape(p, t);
  return pts ? { pts: pts.map(([x, y]) => [r2(x), r2(y)] as [number, number]), v: shapeMark(pts) } : {};
}

const FILL = { kinds: ['title', 'caption'] as ClipKind[], group: 'look' as const, sparse: true };

export const PROPS: PropDef[] = [
  // Na câmera, x e y andam com ela (a imagem anda para o outro lado).
  { name: 'x', label: 'Posição X', unit: 'px', min: -20000, max: 20000, default: 0, step: 1, kinds: ['video', 'title', 'image', 'shape', 'camera'] },
  // Na legenda, Y anda a partir da posição normal dela (embaixo): negativo sobe.
  { name: 'y', label: 'Posição Y', unit: 'px', min: -20000, max: 20000, default: 0, step: 1, kinds: ['video', 'title', 'caption', 'image', 'shape', 'camera'] },
  // O "Tamanho" da tela (em % nas Propriedades e no Motion 3D): 1 = o tamanho normal. A legenda cresce em volta do meio.
  { name: 'scale', label: 'Tamanho', unit: '×', min: 0, max: 10, default: 1, step: 0.01, kinds: ['video', 'title', 'caption', 'image', 'shape'], sparseIn: ['caption'] },
  // Largura e altura separadas: multiplicam o Tamanho, no espaço da camada (antes do giro). Num grupo 3D, ou numa camada
  // 3D que outras seguem, achatam também o caminho de quem está dentro.
  { name: 'stretchX', label: 'Esticar na largura', unit: '×', min: 0, max: 10, default: 1, step: 0.01, kinds: ['title', 'image', 'shape'], sparse: true },
  { name: 'stretchY', label: 'Esticar na altura', unit: '×', min: 0, max: 10, default: 1, step: 0.01, kinds: ['title', 'image', 'shape'], sparse: true },
  { name: 'opacity', label: 'Opacidade', unit: '', min: 0, max: 1, default: 1, step: 0.01, kinds: ['video', 'title', 'caption', 'image', 'shape'] },
  // Espaço 3D: Z positivo vem para perto da câmera (fica maior), negativo vai para longe. Giro em graus.
  space('z', 'Posição Z', { unit: 'px', min: -20000, max: 20000 }),
  space('rotX', 'Giro X'),
  space('rotY', 'Giro Y'),
  // O Giro Z é o giro na tela: vale também na camada plana (o "Giro" da tela Editar e a alça redonda da prévia).
  // Positivo gira no sentido horário, no plano e no 3D (ligar o 3D não muda a imagem).
  space('rotZ', 'Giro Z', { group: undefined }),
  // Arco do título no 3D: quanto o meio do texto sobe (px, no Tamanho 100%), com as pontas no lugar e as letras em pé.
  // Acompanha uma curva do vídeo (a barra de um para-brisa). Negativo: o meio desce.
  space('arc', 'Arco', { unit: 'px', min: -2000, max: 2000, kinds: ['title'] }),
  // Curvar imagem (src/core/curl.ts): quanto ela dobra (100 = meia volta; positivo traz as pontas para a câmera), para que
  // lado (0 = as pontas da esquerda e da direita, 90 = as de cima e de baixo), onde fica a dobra (−100 a 100 = de uma
  // ponta à outra), quanto da imagem dobra e quanto a luz marca a curva.
  space('curl', 'Curvar', { unit: '%', min: -100, max: 100, kinds: ['image'] }),
  space('curlAngle', 'Direção da curva', { kinds: ['image'] }),
  space('curlAt', 'Lugar da curva', { unit: '%', min: -100, max: 100, kinds: ['image'] }),
  space('curlSize', 'Largura da curva', { unit: '%', min: 1, max: 100, default: 100, kinds: ['image'] }),
  space('curlShade', 'Luz na curva', { unit: '%', min: 0, max: 100, default: 60, kinds: ['image'] }),
  // Zoom da lente da câmera: 100 = normal, 200 = duas vezes mais perto (sem andar com a câmera).
  space('zoom', 'Zoom', { unit: '%', min: 10, max: 1000, default: 100, kinds: ['camera'] }),
  // A lente da câmera (src/core/lens.ts): o Z que fica nítido, quanto o resto desfoca, e a neblina.
  space('focus', 'Foco (Z)', { unit: 'px', min: -20000, max: 20000, kinds: ['camera'] }),
  space('focusBlur', 'Desfoque fora do foco', { unit: '%', min: 0, max: 300, kinds: ['camera'] }),
  space('fog', 'Neblina', { unit: '%', min: 0, max: 100, kinds: ['camera'] }),
  space('fogFrom', 'Neblina começa (Z)', { unit: 'px', min: -20000, max: 20000, kinds: ['camera'] }),
  space('fogTo', 'Neblina cheia (Z)', { unit: 'px', min: -20000, max: 20000, default: -3000, kinds: ['camera'] }),
  lookColor('fogColor', 'Cor da neblina', ['camera'], 'fogColor'),
  // Máscara: centro (a partir do meio da camada) e tamanho em % da camada; cantos em % do lado menor (50 = pílula);
  // borda suave em px da camada.
  // A 1ª máscara usa maskX...; da 2ª em diante, mask2X, mask3X... (até MAX_MASKS, em src/core/mask.ts).
  ...maskSeries(0),
  ...maskSeries(1),
  ...maskSeries(2),
  ...maskSeries(3),
  // Atrás da pessoa (recorte do modo pessoa, `matte.mode === 'person'`): quanto da camada ainda aparece por cima da
  // pessoa. 0 = some toda atrás dela; 100 = como se não tivesse pessoa (fica por cima).
  { name: 'matteSee', label: 'Ver através', unit: '%', min: 0, max: 100, default: 0, step: 1, kinds: ['video', 'title', 'image', 'shape'], group: 'matte', sparse: true },
  // Vídeo na letra (o estilo `videoFill` do texto): o vídeo de trás preenchendo as letras.
  { name: 'fillZoom', label: 'Tamanho do vídeo na letra', unit: '%', min: 10, max: 500, default: 70, step: 1, ...FILL },
  { name: 'fillX', label: 'Vídeo na letra ↔', unit: '%', min: -200, max: 200, default: 20, step: 1, ...FILL },
  { name: 'fillY', label: 'Vídeo na letra ↕', unit: '%', min: -200, max: 200, default: 20, step: 1, ...FILL },
  { name: 'fillSpread', label: 'Pedaço diferente em cada letra', unit: '%', min: 0, max: 100, default: 40, step: 1, ...FILL },
  { name: 'fillLight', label: 'Luz do vídeo na letra', unit: '%', min: -100, max: 200, default: 15, step: 1, ...FILL },
  { name: 'fillShadow', label: 'Sombra do vídeo na letra', unit: '%', min: 0, max: 100, default: 75, step: 1, ...FILL },
  { name: 'fillGlow', label: 'Brilho em volta da letra', unit: '%', min: 0, max: 100, default: 25, step: 1, ...FILL },
  // Cor transparente (o estilo `tint` do texto): quanto o vídeo de trás marca a cor das letras.
  { name: 'tintSee', label: 'Fundo aparecendo na letra', unit: '%', min: 0, max: 100, default: 90, step: 1, ...FILL },
  // Soma suavidade apenas ao molde usado pelas camadas "Atrás da pessoa". O vídeo da pessoa mantém a própria borda.
  // Os cinco ajustes da borda estão em px do VÍDEO FINAL (o desenho divide pelo Tamanho do vídeo: com zoom 4,7×, 1,5 px
  // continua 1,5 px no MP4). Projeto antigo (em px da camada) é convertido ao abrir (personEdgeToFinalPx).
  { name: 'personEdgeFeather', label: 'Degradê atrás', unit: 'px', min: 0, max: 200, default: 0, step: 0.25, kinds: ['video', 'image'], group: 'mask', sparse: true },
  // Ajustes não destrutivos do molde da pessoa: não movem os pontos rastreados nem alteram o vídeo. Lados e Topo puxam
  // os pontos com força cheia na beirada daquele lado e caem em linha reta até zero no lado oposto da caixa da forma.
  { name: 'personEdgeOffset', label: 'Contorno geral', unit: 'px', min: -120, max: 120, default: 0, step: 0.25, kinds: ['video', 'image'], group: 'mask', sparse: true },
  { name: 'personEdgeLeft', label: 'Lado esquerdo', unit: 'px', min: -120, max: 120, default: 0, step: 0.25, kinds: ['video', 'image'], group: 'mask', sparse: true },
  { name: 'personEdgeTop', label: 'Topo', unit: 'px', min: -120, max: 120, default: 0, step: 0.25, kinds: ['video', 'image'], group: 'mask', sparse: true },
  { name: 'personEdgeRight', label: 'Lado direito', unit: 'px', min: -120, max: 120, default: 0, step: 0.25, kinds: ['video', 'image'], group: 'mask', sparse: true },
  // Contador (título com `counter`): o número que entra no lugar do # do texto.
  { name: 'count', label: 'Número', unit: '', min: -1e9, max: 1e9, default: 0, step: 1, kinds: ['title'], group: 'counter', sparse: true },
  // O visual da camada, com o valor parado no próprio clipe (src/core/look.ts).
  look('shapeWidth', 'Largura', ['shape'], 'shape.width', { min: 1, max: 8000 }),
  look('shapeHeight', 'Altura', ['shape'], 'shape.height', { min: 1, max: 8000 }),
  look('shapeRadius', 'Cantos', ['shape'], 'shape.radius', { max: 4000 }),
  look('shapeStroke', 'Espessura do contorno', ['shape'], 'shape.strokeWidth', { max: 200, step: 0.5 }),
  look('shapeBlur', 'Desfoque da forma', ['shape'], 'shape.blur', { step: 0.5 }),
  look('shapeAngle', 'Direção do degradê', ['shape'], 'shape.angle', { unit: '°', min: -360, max: 360 }),
  look('shapeRadialX', 'Centro do degradê X', ['shape'], 'shape.radialX', { min: -5000, max: 5000 }),
  look('shapeRadialY', 'Centro do degradê Y', ['shape'], 'shape.radialY', { min: -5000, max: 5000 }),
  look('shapeRadialReach', 'Alcance do degradê', ['shape'], 'shape.radialReach', { max: 10_000 }),
  look('shapeColor3At', 'Lugar da cor do meio', ['shape'], 'shape.color3At', { unit: '%', max: 100, default: 50 }),
  look('lineBend', 'Curva da linha', ['shape'], 'shape.bend', { unit: '%', min: -200, max: 200 }),
  look('drawFrom', 'Desenhar de', ['shape'], 'shape.from', { unit: '%', max: 100, step: 0.5 }),
  look('drawTo', 'Desenhar até', ['shape'], 'shape.to', { unit: '%', max: 100, default: 100, step: 0.5 }),
  lookColor('shapeColor', 'Cor', ['shape'], 'shape.color'),
  lookColor('shapeColor2', '2ª cor', ['shape'], 'shape.color2'),
  lookColor('strokeColor', 'Cor do contorno', ['shape'], 'shape.stroke'),
  // Vidro (src/core/glass.ts): os mesmos limites de GLASS_LIMITS.
  look('glassBlur', 'Desfoque do vidro', ['shape'], 'shape.glass.blur', { max: 100, default: 10, step: 0.5 }),
  look('glassBend', 'Entortar a borda', ['shape'], 'shape.glass.bend', { unit: '%', min: -100, max: 100, default: 70 }),
  look('glassEdge', 'Largura da borda', ['shape'], 'shape.glass.edge', { min: 1, max: 400, default: 40 }),
  look('glassZoom', 'Lente', ['shape'], 'shape.glass.zoom', { unit: '%', min: 50, max: 400, default: 100 }),
  look('glassShine', 'Luz na borda', ['shape'], 'shape.glass.shine', { unit: '%', max: 100, default: 80 }),
  look('glassLight', 'De onde vem a luz', ['shape'], 'shape.glass.light', { unit: '°', min: -3600, max: 3600, default: 35 }),
  look('glassRainbow', 'Arco-íris na borda', ['shape'], 'shape.glass.rainbow', { unit: '%', max: 100, default: 15 }),
  look('glassTint', 'Cor no vidro', ['shape'], 'shape.glass.tint', { unit: '%', max: 100, default: 12 }),
  look('glassShadow', 'Sombra do vidro', ['shape'], 'shape.glass.shadow', { unit: '%', max: 100, default: 35 }),
  look('letterSpacing', 'Espaço entre letras', ['title'], 'style.letterSpacing', { min: -50, max: 200, step: 0.5 }),
  look('wordSpacing', 'Espaço entre palavras', ['title'], 'style.wordSpacing', { min: -100, max: 500, step: 0.5 }),
  lookColor('textColor', 'Cor do texto', ['title'], 'style.color'),
  lookColor('accentColor', 'Cor de destaque', ['title'], 'style.accent'),
  look('textStroke', 'Contorno do texto', ['title'], 'style.strokeWidth', { max: 40, step: 0.5 }),
  look('neonPower', 'Força do neon', ['title'], 'style.neon.power', { unit: '%', max: 200, default: 100 }),
  look('neonSize', 'Alcance do neon', ['title'], 'style.neon.size', { unit: '%', min: 25, max: 300, default: 100 }),
  look('layerBlur', 'Desfoque', ['video', 'title', 'image'], 'blur', { max: 100, step: 0.1 }),
  look('shadowX', 'Sombra para o lado', LAYERS, 'shadow.x', { min: -500, max: 500 }),
  look('shadowY', 'Sombra para baixo', LAYERS, 'shadow.y', { min: -500, max: 500 }),
  look('shadowBlur', 'Maciez da sombra', LAYERS, 'shadow.blur', { max: 400 }),
  look('shadowSpread', 'Tamanho da sombra', LAYERS, 'shadow.spread', { min: -100, max: 200 }),
  look('shadowPower', 'Força da sombra', LAYERS, 'shadow.power', { unit: '%', max: 100, default: 100 }),
  lookColor('shadowColor', 'Cor da sombra', LAYERS, 'shadow.color'),
  look('shadow2X', 'Sombra 2 para o lado', LAYERS, 'shadow2.x', { min: -500, max: 500 }),
  look('shadow2Y', 'Sombra 2 para baixo', LAYERS, 'shadow2.y', { min: -500, max: 500 }),
  look('shadow2Blur', 'Maciez da sombra 2', LAYERS, 'shadow2.blur', { max: 400 }),
  look('shadow2Spread', 'Tamanho da sombra 2', LAYERS, 'shadow2.spread', { min: -100, max: 200 }),
  look('shadow2Power', 'Força da sombra 2', LAYERS, 'shadow2.power', { unit: '%', max: 100, default: 100 }),
  lookColor('shadow2Color', 'Cor da sombra 2', LAYERS, 'shadow2.color'),
  look('shadow3X', 'Sombra 3 para o lado', LAYERS, 'shadow3.x', { min: -500, max: 500 }),
  look('shadow3Y', 'Sombra 3 para baixo', LAYERS, 'shadow3.y', { min: -500, max: 500 }),
  look('shadow3Blur', 'Maciez da sombra 3', LAYERS, 'shadow3.blur', { max: 400 }),
  look('shadow3Spread', 'Tamanho da sombra 3', LAYERS, 'shadow3.spread', { min: -100, max: 200 }),
  look('shadow3Power', 'Força da sombra 3', LAYERS, 'shadow3.power', { unit: '%', max: 100, default: 100 }),
  lookColor('shadow3Color', 'Cor da sombra 3', LAYERS, 'shadow3.color'),
  // Pontos do fundo que reagem a uma onda.
  look('dotsBand', 'Largura da faixa dos pontos', ['shape'], 'shape.pattern.react.band', { min: 20, max: 1000, default: 300 }),
  look('dotsForce', 'Força nos pontos', ['shape'], 'shape.pattern.react.force', { min: -300, max: 300, default: 64 }),
  look('dotsGrow', 'Aumento do ponto', ['shape'], 'shape.pattern.react.grow', { unit: '×', max: 4, default: 1.5, step: 0.1 }),
  look('dotsGlow', 'Brilho a mais nos pontos', ['shape'], 'shape.pattern.react.glow', { unit: '', max: 1, default: 0.55, step: 0.05 }),
  // Onda em círculo (só na forma que é uma onda).
  look('waveRadius', 'Raio final da onda', ['shape'], 'wave.radius', { max: 10_000 }),
  look('waveSoft', 'Borda suave da onda', ['shape'], 'wave.soft', { max: 200 }),
  look('waveInner', 'Anel para dentro', ['shape'], 'wave.inner', { max: 400, default: 150 }),
  look('waveOuter', 'Anel para fora', ['shape'], 'wave.outer', { max: 400, default: 110 }),
  look('wavePower', 'Força do anel', ['shape'], 'wave.power', { unit: '%', max: 100, default: 100 }),
  lookColor('waveGlow', 'Cor do brilho do anel', ['shape'], 'wave.glow'),
  lookColor('waveCore', 'Cor do miolo do anel', ['shape'], 'wave.core'),
  // Curva de velocidade do vídeo (src/core/speed.ts): só existe com pontos de animação; a velocidade parada mora em
  // `speed` do clipe, que com a curva passa a ser a média dela.
  { name: 'speed', label: 'Velocidade', unit: '×', min: 0.1, max: 10, default: 1, step: 0.05, kinds: ['video'], sparse: true },
  // Volume do som em dB: 0 = como foi gravado, −60 = sem som, até +12 (o motor de áudio suaviza os picos).
  { name: 'volume', label: 'Volume', unit: 'dB', min: -60, max: 12, default: 0, step: 0.1, kinds: ['video', 'audio'] },
  // Força do efeito de vídeo (VHS, filme...): 0 = sem efeito, 100 = como no modelo.
  { name: 'amount', label: 'Força', unit: '%', min: 0, max: 100, default: 100, step: 1, kinds: ['effect'] },
  // Cor (tela Cor). Ver src/core/color/grade.ts para o que cada uma faz.
  color('temperature', 'Temperatura'),
  color('tint', 'Tom'),
  color('exposure', 'Exposição', { unit: 'EV', min: -3, max: 3, step: 0.05 }),
  color('contrast', 'Contraste'),
  color('highlights', 'Realces'),
  color('shadows', 'Sombras'),
  color('saturation', 'Saturação'),
  color('vibrance', 'Vibração'),
  ...wheel('Shadows', 'Roda Sombras'),
  ...wheel('Mids', 'Roda Meios-tons'),
  ...wheel('Highs', 'Roda Luzes'),
];

const BY_NAME = new Map(PROPS.map((d) => [d.name, d]));
export function propDef(name: string): PropDef | undefined {
  return BY_NAME.get(name);
}

export function propsForKind(kind: ClipKind): PropDef[] {
  return PROPS.filter((p) => p.kinds.includes(kind));
}

/**
 * Propriedades da Animação à mão da tela Editar (as de cor ficam na tela Cor, as de 3D na tela Motion 3D e as da
 * máscara na seção dela; o Volume tem a barrinha dele na parte Som). O giro na tela (Giro Z) entra logo depois da
 * Escala: os dois mexem na camada como as alças da prévia.
 */
export function editorPropsForKind(kind: ClipKind): PropDef[] {
  // Esticar só na largura ou na altura fica recolhido embaixo do Tamanho.
  const list = propsForKind(kind).filter((p) => !p.group && p.name !== 'volume' && p.name !== 'speed' && p.name !== 'stretchX' && p.name !== 'stretchY');
  const turn = list.findIndex((p) => p.name === 'rotZ');
  const scale = list.findIndex((p) => p.name === 'scale');
  if (turn >= 0 && scale >= 0 && turn !== scale + 1) list.splice(scale + 1, 0, ...list.splice(turn, 1));
  return list;
}

/** Giro de uma camada plana na tela (graus, positivo no sentido horário). A legenda e o som não giram. */
export function flatTurn(clip: Clip, timelineT: number): number {
  if (!propDef('rotZ')!.kinds.includes(clip.kind)) return 0;
  return evalClipProp(clip, 'rotZ', timelineT);
}

/** O quanto a camada está esticada na largura e na altura (null: não está). */
export function stretchOf(clip: Clip, timelineT: number): [number, number] | null {
  if (!clip.props.stretchX && !clip.props.stretchY) return null;
  const s: [number, number] = [Math.max(0, evalClipProp(clip, 'stretchX', timelineT)), Math.max(0, evalClipProp(clip, 'stretchY', timelineT))];
  return s[0] === 1 && s[1] === 1 ? null : s;
}

/** Propriedades do espaço 3D (tela Motion 3D). */
export const SPACE_PROPS = ['z', 'rotX', 'rotY', 'rotZ', 'arc', 'curl', 'curlAngle', 'curlAt', 'curlSize', 'curlShade', 'zoom', 'focus', 'focusBlur', 'fog', 'fogFrom', 'fogTo'];
export const isSpaceProp = (name: string): boolean => propDef(name)?.group === '3d';

export function defaultProps(kind: ClipKind): Record<string, AnimProp> {
  const out: Record<string, AnimProp> = {};
  for (const d of propsForKind(kind)) if (!isSparseFor(d, kind)) out[d.name] = { value: d.default, keyframes: [] };
  return out;
}

/**
 * Valor da curva no ponto `u` do trecho (0 = o ponto, 1 = o seguinte). A Bézier própria (`custom`) vem em
 * `curve`; sem ela, `custom` vale como Suave.
 */
export function ease(kind: Easing, u: number, curve?: Curve): number {
  const x = Math.min(1, Math.max(0, u));
  switch (kind) {
    case 'linear':
      return x;
    case 'easeIn':
      return x * x * x;
    case 'easeOut':
      return 1 - Math.pow(1 - x, 3);
    case 'easeInOut':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'softLand':
      // Ganha velocidade logo (o máximo em 1/3 do caminho) e chega sem tranco nenhum: boa para a câmera com só 2 pontos.
      return x * x * (6 - 8 * x + 3 * x * x);
    case 'hold':
      return 0;
    case 'spring':
      return spring(x);
    case 'bounce':
      return bounce(x);
    case 'elastic':
      return elastic(x);
    case 'strongInOut':
    case 'backOut':
    case 'backIn':
    case 'backInOut':
      return bezier(CURVE_POINTS[kind]!, x);
    case 'custom':
      return curve ? bezier(curve, x) : ease('easeInOut', x);
    default:
      return x;
  }
}

/**
 * Os pontos de controle de cada curva que dá para desenhar como Bézier (os da galeria). Nas curvas
 * de fórmula (Acelerar, Desacelerar, Suave), é a Bézier mais parecida: de onde as alças começam
 * quando você edita a curva. Mola, Elástico, Pulo e Segurar não têm alças (editar começa do Suave).
 */
export const CURVE_POINTS: Partial<Record<Easing, Curve>> = {
  linear: [0.25, 0.25, 0.75, 0.75],
  easeIn: [0.32, 0, 0.67, 0],
  easeOut: [0.33, 1, 0.68, 1],
  easeInOut: [0.65, 0, 0.35, 1],
  strongInOut: [0.87, 0, 0.13, 1],
  softLand: [0.28, 0, 0.4, 1],
  backOut: [0.34, 1.56, 0.64, 1],
  backIn: [0.36, 0, 0.66, -0.56],
  backInOut: [0.68, -0.6, 0.32, 1.6],
};

/** As alças de um trecho: a curva própria, a Bézier da curva pronta ou, sem uma, as do Suave. */
export function handlesOf(k: { ease: Easing; curve?: Curve }): Curve {
  if (k.ease === 'custom' && k.curve) return [...k.curve] as Curve;
  return [...(CURVE_POINTS[k.ease] ?? CURVE_POINTS.easeInOut!)] as Curve;
}

/**
 * Bézier cúbica de (0, 0) a (1, 1) com os pontos de controle `c`, lida pelo tempo `x` (como o cubic-bezier
 * do CSS): acha o parâmetro s com x(s) = x por Newton e, se não convergir, por bisseção; devolve y(s).
 */
export function bezier(c: Curve, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const [x1, y1, x2, y2] = c;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const X = (s: number) => ((ax * s + bx) * s + cx) * s;
  const Y = (s: number) => ((ay * s + by) * s + cy) * s;
  let s = x;
  for (let i = 0; i < 8; i++) {
    const e = X(s) - x;
    if (Math.abs(e) < 1e-7) return Y(s);
    const d = (3 * ax * s + 2 * bx) * s + cx;
    if (Math.abs(d) < 1e-6) break;
    s -= e / d;
  }
  let lo = 0;
  let hi = 1;
  s = x;
  for (let i = 0; i < 50; i++) {
    const v = X(s);
    if (Math.abs(v - x) < 1e-7) break;
    if (v < x) lo = s;
    else hi = s;
    s = (lo + hi) / 2;
  }
  return Y(s);
}

/**
 * Elástico: sai rápido, passa uns 40% do ponto e balança três vezes, cada vez menos. cos(6,5πx) é zero em
 * x = 1, então o trecho termina exatamente no valor do ponto seguinte.
 */
export function elastic(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return 1 - Math.exp(-6 * x) * Math.cos(6.5 * Math.PI * x);
}

/**
 * Mola: resposta de uma mola amortecida que parte do repouso. Chega no valor do ponto a um quarto do trecho,
 * passa uns 18% (perto de 38%), volta um pouco e assenta. A frequência foi escolhida para a oscilação cruzar
 * zero exatamente em x = 1 (tan ω = −ω/a), então o trecho termina no valor do ponto seguinte (sem degrau).
 */
const SPRING_A = 4.6;
const SPRING_W = 8.357152403287863;
export function spring(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return 1 - Math.exp(-SPRING_A * x) * (Math.cos(SPRING_W * x) + (SPRING_A / SPRING_W) * Math.sin(SPRING_W * x));
}

/** Pulo: chega e quica três vezes, cada vez mais baixo (o "easeOutBounce" clássico). */
export function bounce(x: number): number {
  const n = 7.5625;
  const d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
}

/** Tempo quantizado (µs) para decidir empates sem depender de arredondamento de ponto flutuante. */
const tick = (t: number) => Math.round(t * 1e6);

/**
 * Ordem canônica dos pontos de uma propriedade: por tempo. Pontos de grupos
 * diferentes podem coincidir no mesmo instante (ex.: o fim da "entrada" e o
 * começo da "saida", ou o começo de um "popIn" sobre um "slowZoom"). No empate,
 * vêm primeiro os pontos que FECHAM um grupo (o grupo mais curto antes: é ele
 * que vale chegando nesse instante) e por último os que ABREM um grupo (o mais
 * curto por último: é ele que vale a partir desse instante).
 */
export function sortedKeyframes(kfs: Keyframe[]): Keyframe[] {
  if (kfs.length < 2) return [...kfs];
  const ext = new Map<string, { s: number; e: number }>();
  for (const k of kfs) {
    const g = k.group ?? '';
    const x = ext.get(g);
    if (!x) ext.set(g, { s: k.t, e: k.t });
    else {
      x.s = Math.min(x.s, k.t);
      x.e = Math.max(x.e, k.t);
    }
  }
  const rank = (k: Keyframe): [number, number] => {
    const x = ext.get(k.group ?? '')!;
    const w = x.e - x.s;
    const opens = k.t === x.s;
    const closes = k.t === x.e;
    if (closes && !opens) return [0, w];
    if (opens && !closes) return [2, -w];
    return [1, 0];
  };
  return kfs
    .map((k, i) => ({ k, i, q: tick(k.t), r: rank(k) }))
    .sort((a, b) => a.q - b.q || a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.i - b.i)
    .map((x) => x.k);
}

function isTimeSorted(kfs: Keyframe[]): boolean {
  for (let i = 1; i < kfs.length; i++) if (kfs[i].t < kfs[i - 1].t) return false;
  return true;
}

/** Usa o trecho de saída quando o ponto o inicia, ou o de chegada no fim. */
export function keyframeSegment(kfs: Keyframe[], id: string): { from: Keyframe; to: Keyframe; direction: 'incoming' | 'outgoing' } | undefined {
  const ordered = isTimeSorted(kfs) ? kfs : sortedKeyframes(kfs);
  const index = ordered.findIndex((k) => k.id === id);
  if (index < 0) return undefined;
  const time = ordered[index].t;
  // No mesmo instante, a chegada termina no primeiro ponto e a saída começa no último.
  let first = index;
  let last = index;
  while (first > 0 && ordered[first - 1].t === time) first--;
  while (last + 1 < ordered.length && ordered[last + 1].t === time) last++;
  if (last + 1 < ordered.length && (index === last || first === 0))
    return { from: ordered[last], to: ordered[last + 1], direction: 'outgoing' };
  if (first > 0) return { from: ordered[first - 1], to: ordered[first], direction: 'incoming' };
  return undefined;
}

/**
 * Valor da propriedade no tempo `t` (segundos relativos ao início do clipe).
 * Num instante com mais de um ponto, vale o último da ordem canônica a partir
 * desse instante; antes dele, a curva vai até o primeiro.
 */
export function evalProp(p: AnimProp | undefined, t: number, fallback: number): number {
  if (!p) return fallback;
  const kfs = p.keyframes;
  if (!kfs || kfs.length === 0) return p.value;
  const s = isTimeSorted(kfs) ? kfs : sortedKeyframes(kfs);
  let j = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i].t <= t) j = i;
    else break;
  }
  if (j < 0) return s[0].v;
  if (j === s.length - 1) return s[j].v;
  const a = s[j];
  const b = s[j + 1];
  const span = b.t - a.t;
  const u = span <= 0 ? 1 : (t - a.t) / span;
  if (a.v >= COLOR_BASE && b.v >= COLOR_BASE) return mixColor(a.v, b.v, ease(a.ease, u, a.curve));
  // Zoom constante: a cada instante, a mesma porcentagem a mais (só faz sentido com os dois valores acima de zero).
  // Sozinho, em linha reta; ligado num trecho com outra curva, no ritmo dela.
  if (a.ease === 'zoomEven' && a.v > 0 && b.v > 0) return a.v * Math.pow(b.v / a.v, Math.min(1, u));
  if (a.even && a.v > 0 && b.v > 0) return a.v * Math.pow(b.v / a.v, ease(a.ease, u, a.curve));
  return a.v + (b.v - a.v) * ease(a.ease, u, a.curve);
}

/**
 * Ponto que a prévia mostra neste instante. Com pontos de grupos diferentes no
 * mesmo tempo (fim da entrada e começo da saída), vale o último na ordem usada
 * por evalProp: é esse que o painel deve editar ou remover.
 */
export function keyframeAt(p: AnimProp | undefined, t: number, tol = 1e-3): Keyframe | undefined {
  const kfs = p?.keyframes;
  if (!kfs?.length) return undefined;
  const s = isTimeSorted(kfs) ? kfs : sortedKeyframes(kfs);
  let found: Keyframe | undefined;
  for (const k of s) if (Math.abs(k.t - t) < tol) found = k;
  return found;
}

/** Instante do clipe que o painel edita com o playhead em `timelineT` (limitado ao clipe). */
export function clipLocalTime(clip: Clip, timelineT: number): number {
  const t = Math.max(timelineT - clip.start, 0);
  // O último tico do clipe é o fim dele: a agulha não chega ao fim exato, que já é do que vem depois.
  return t > clip.duration - LAST_IN - EPS ? clip.duration : t;
}

/**
 * O que o painel mostra para uma propriedade com o playhead em `timelineT`: o
 * instante é limitado ao clipe, e o valor e o ponto vêm desse mesmo instante
 * (com o playhead antes do clipe, o painel edita o começo do clipe).
 */
export function propAtPlayhead(clip: Clip, name: string, timelineT: number): { local: number; value: number; keyframe?: Keyframe } {
  const local = clipLocalTime(clip, timelineT);
  const ap = clip.props[name];
  return { local, value: evalWith(clip, name, local), keyframe: keyframeAt(ap, local) };
}

/**
 * O valor desenhado no instante `timelineT`. Um ponto de animação posto num quadro já vale nesse quadro: o tempo dele é
 * guardado em milésimos e pode ficar um pouco depois do quadro (com a curva Segurar, o valor novo atrasava um quadro).
 */
export function evalClipProp(clip: Clip, name: string, timelineT: number): number {
  const ap = clip.props[name];
  const t = timelineT - clip.start;
  return evalWith(clip, name, onKeyframe(ap, t));
}

/**
 * O valor no instante `t` do clipe. Na Posição, um trecho em Zoom constante anda junto do Tamanho (se ele tem o mesmo
 * trecho, na mesma curva): o ponto para onde o zoom vai fica parado na tela.
 */
function evalWith(clip: Clip, name: string, t: number): number {
  const ap = clip.props[name];
  if ((name === 'x' || name === 'y') && ap?.keyframes.some(evenZoom)) {
    const at = (p: AnimProp | undefined) => {
      const s = sortedKeyframes(p?.keyframes ?? []);
      const j = s.findIndex((k, i) => k.t <= t && t < (s[i + 1]?.t ?? -Infinity));
      return j < 0 || !evenZoom(s[j]) ? null : [s[j], s[j + 1]];
    };
    const [own, size] = [at(ap), at(clip.props.scale)];
    if (own && size && Math.abs(own[0].t - size[0].t) < 2e-3 && Math.abs(own[1].t - size[1].t) < 2e-3 && Math.abs(size[1].v - size[0].v) > 1e-6)
      return own[0].v + ((own[1].v - own[0].v) * (evalProp(clip.props.scale, t, 1) - size[0].v)) / (size[1].v - size[0].v);
  }
  return evalProp(ap, t, propDef(name)?.default ?? 0);
}

/** O trecho que sai deste ponto é de zoom constante (a curva 'zoomEven', ou o botão ligado junto de outra curva). */
export const evenZoom = (k: { ease: Easing; even?: boolean }): boolean => k.ease === 'zoomEven' || !!k.even;

/** `t`, ou o tempo do ponto de animação que está logo depois dele (dentro da folga do arredondamento). */
export function onKeyframe(ap: AnimProp | undefined, t: number): number {
  for (const k of ap?.keyframes ?? []) if (k.t > t && k.t - t < FRAME_SLACK) return k.t;
  return t;
}

/** Lista de grupos de animação (entrada, saída...) de um clipe, com seu intervalo. */
export function keyframeGroups(clip: Clip): { group: string; start: number; end: number; props: string[] }[] {
  const map = new Map<string, { group: string; start: number; end: number; props: Set<string> }>();
  for (const [name, p] of Object.entries(clip.props)) {
    for (const k of p.keyframes) {
      if (!k.group) continue;
      const g = map.get(k.group) ?? { group: k.group, start: Infinity, end: -Infinity, props: new Set<string>() };
      g.start = Math.min(g.start, k.t);
      g.end = Math.max(g.end, k.t);
      g.props.add(name);
      map.set(k.group, g);
    }
  }
  return [...map.values()]
    .map((g) => ({ group: g.group, start: g.start, end: g.end, props: [...g.props] }))
    .sort((a, b) => a.start - b.start);
}
