// Título e thumb: a pessoa diz o tema, a IA sugere títulos e ideias de thumb com as regras abaixo, e a thumb fica
// montada em camadas (cenário, pessoa, textos) que ela arrasta e ajusta. Tudo fica gravado no projeto (Project.cover),
// para o vídeo ser feito em cima do título e da thumb. Aqui, o que não depende de tela nem de disco: o formato, as
// regras que vão para a IA, a leitura da resposta e a montagem da thumb.

/** A thumb deitada, no tamanho do YouTube em alta (px). */
export const COVER_W = 1920;
export const COVER_H = 1080;
/** A capa em pé (Reels, TikTok e Shorts) tem os mesmos lados, trocados. */
export interface CoverSize {
  w: number;
  h: number;
}
export const sizeOf = (tall: boolean): CoverSize => (tall ? { w: COVER_H, h: COVER_W } : { w: COVER_W, h: COVER_H });
/** O perfil do Instagram mostra a capa em pé cortada em 3:4, pelo meio: o que fica fora disto some lá (px da capa em pé). */
export const PROFILE_CROP = { y: 240, h: 1440 };
/** Vídeo curto, em pé como a tela do celular: é ele que usa capa em pé. */
export const isShort = (s: { width: number; height: number }): boolean => s.height / s.width >= 1.5;
/** Mais letras que isso o YouTube costuma cortar no celular e na lista de vídeos. */
export const TITLE_GOOD = 60;
export const TITLE_MAX = 100;
/** Onde o YouTube escreve a duração do vídeo, por cima da thumb (px da thumb). */
export const TIME_BOX = { x: 1640, y: 950, w: 280, h: 130 };

export interface CoverTitle {
  text: string;
  /** O que a pessoa já quer (dinheiro, desafio, aprender...). */
  base: string;
  /** O que ela só descobre assistindo. */
  hook: string;
}

export const COVER_PLACES = ['cima-esquerda', 'cima', 'cima-direita', 'esquerda', 'centro', 'direita', 'baixo-esquerda', 'baixo'] as const;
export type CoverPlace = (typeof COVER_PLACES)[number];
export type CoverSide = 'esquerda' | 'centro' | 'direita';

/** Uma ideia de thumb: o que aparece, onde, e o pedido de cada imagem. */
export interface CoverIdea {
  name: string;
  /** Por que essa imagem faz clicar, numa frase. */
  why: string;
  /** Quantos elementos a pessoa vê (1 a 3). */
  elements: number;
  /** O cenário com os objetos, sem a pessoa e sem texto. */
  scene: string;
  /** A pessoa (expressão, roupa, gesto) e em que terço ela fica. Sem ela: null. */
  person: { look: string; side: CoverSide } | null;
  texts: { text: string; place: CoverPlace; color: string }[];
  colors: string[];
  /** O que o vídeo tem de mostrar nos primeiros segundos para cumprir a thumb. */
  opening: string[];
}

interface LayerBase {
  id: string;
  /** Meio da camada (px da thumb). */
  x: number;
  y: number;
  /** Giro (graus). */
  rot: number;
  hidden?: boolean;
}
export interface CoverImage extends LayerBase {
  kind: 'image';
  /** O cenário cobre o fundo; a pessoa é o recorte. Sem papel: uma imagem a mais. */
  role?: 'scene' | 'person';
  path: string;
  /** Largura (px da thumb) e altura ÷ largura do arquivo. */
  w: number;
  ar: number;
  flip?: boolean;
  /** Sombra atrás do recorte (0 a 100). */
  shadow: number;
  /** Contorno branco ou de outra cor (px; 0: sem). */
  outline: number;
  outlineColor: string;
  /** Força das cores e da luz (100: como está). */
  sat: number;
  light: number;
  /** O cenário é um quadro do vídeo: de que segundo, e que camadas do projeto ficam de fora (as legendas, um título). */
  still?: CoverStill;
}
export interface CoverStill {
  at: number;
  hide: string[];
}
export interface CoverText extends LayerBase {
  kind: 'text';
  text: string;
  font: string;
  weight: number;
  size: number;
  color: string;
  stroke: number;
  strokeColor: string;
  /** Faixa escura e suave atrás do texto, de lado a lado (0 a 100), para ler em cima de qualquer imagem. */
  band?: number;
}
export type CoverLayer = CoverImage | CoverText;

export type CoverPerson = 'ia' | 'foto' | 'sem';

export interface Cover {
  /** Em pé (1080×1920) ou deitada (1920×1080). Sem isto: coverTall decide pelo projeto. */
  tall?: boolean;
  theme?: string;
  /** Uma thumb que deu certo, para a IA se inspirar no jeito dela (arquivo no computador). */
  reference?: string;
  titles?: CoverTitle[];
  title?: string;
  /** Quem aparece: pessoa inventada pela IA, uma foto da pessoa ou ninguém. */
  person?: CoverPerson;
  ideas?: CoverIdea[];
  /** A ideia escolhida (posição em `ideas`). */
  pick?: number;
  /** As duas cores do fundo, atrás de tudo. */
  bg?: [string, string];
  /** Do fundo para a frente. */
  layers?: CoverLayer[];
}

/** Uma capa que já tem camadas e nunca escolheu o formato é de antes da capa em pé: fica deitada. */
export const coverTall = (c: Cover | undefined, project: { width: number; height: number }): boolean => c?.tall ?? (c?.layers?.length ? false : isShort(project));

// ---------- o que entra no projeto ----------
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown, def: string): string => (typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : def);
const between = (v: unknown, lo: number, hi: number, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function cleanTitle(v: unknown): CoverTitle | null {
  const o = isObj(v) ? v : {};
  const t = text(o.text, TITLE_MAX);
  return t ? { text: t, base: text(o.base, 160), hook: text(o.hook, 160) } : null;
}

const SIDES: CoverSide[] = ['esquerda', 'centro', 'direita'];

function cleanIdea(v: unknown): CoverIdea | null {
  if (!isObj(v)) return null;
  const scene = text(v.scene, 1500);
  if (!scene) return null;
  const p = isObj(v.person) ? v.person : null;
  const look = p ? text(p.look, 800) : '';
  const colors = list(v.colors).filter((c): c is string => typeof c === 'string' && HEX.test(c.trim())).map((c) => c.trim().toLowerCase()).slice(0, 3);
  return {
    name: text(v.name, 60) || 'Ideia',
    why: text(v.why, 240),
    elements: Math.round(between(v.elements, 1, 3, 3)),
    scene,
    person: look ? { look, side: SIDES.includes(p!.side as CoverSide) ? (p!.side as CoverSide) : 'centro' } : null,
    // No máximo dois textos: a thumb é lida num instante, em tamanho de celular.
    texts: list(v.texts)
      .filter(isObj)
      .map((t) => ({
        text: text(t.text, 40),
        // Embaixo à direita fica a duração do vídeo: o texto sobe.
        place: COVER_PLACES.includes(t.place as CoverPlace) ? (t.place as CoverPlace) : t.place === 'baixo-direita' ? ('cima-direita' as const) : ('cima' as const),
        color: hex(t.color, '#ffffff'),
      }))
      .filter((t) => t.text)
      .slice(0, 2),
    colors: colors.length ? colors : ['#1e8fe0', '#e01e2b', '#ffffff'],
    opening: list(v.opening).map((s) => text(s, 200)).filter(Boolean).slice(0, 4),
  };
}

function cleanLayer(v: unknown, ids: Set<string>): CoverLayer | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id || ids.has(v.id)) return null;
  const base = { id: v.id, x: between(v.x, -COVER_W, COVER_W * 2, COVER_W / 2), y: between(v.y, -COVER_W, COVER_W * 2, COVER_H / 2), rot: between(v.rot, -180, 180, 0), ...(v.hidden === true ? { hidden: true } : {}) };
  let out: CoverLayer;
  if (v.kind === 'image') {
    if (typeof v.path !== 'string' || !v.path) return null;
    out = {
      ...base,
      kind: 'image',
      ...(v.role === 'scene' || v.role === 'person' ? { role: v.role } : {}),
      path: v.path,
      w: between(v.w, 20, COVER_W * 4, 800),
      ar: between(v.ar, 0.02, 50, 1),
      ...(v.flip === true ? { flip: true } : {}),
      shadow: between(v.shadow, 0, 100, 0),
      outline: between(v.outline, 0, 40, 0),
      outlineColor: hex(v.outlineColor, '#ffffff'),
      sat: between(v.sat, 0, 200, 100),
      light: between(v.light, 40, 180, 100),
      ...(isObj(v.still) && typeof v.still.at === 'number' && v.still.at >= 0 ? { still: { at: v.still.at, hide: list(v.still.hide).filter((h): h is string => typeof h === 'string').slice(0, 2000) } } : {}),
    };
  } else if (v.kind === 'text') {
    // Aqui a quebra de linha é da pessoa: fica.
    const t = typeof v.text === 'string' ? v.text.slice(0, 120) : '';
    if (!t.trim()) return null;
    out = {
      ...base,
      kind: 'text',
      text: t,
      font: text(v.font, 80) || 'Montserrat',
      weight: between(v.weight, 100, 900, 900),
      size: between(v.size, 20, 700, 160),
      color: hex(v.color, '#ffffff'),
      stroke: between(v.stroke, 0, 60, 14),
      strokeColor: hex(v.strokeColor, '#000000'),
      ...(typeof v.band === 'number' && v.band > 0 ? { band: between(v.band, 0, 100, 0) } : {}),
    };
  } else return null;
  ids.add(out.id);
  return out;
}

/** O que está gravado (ou o que a tela mandou), só com o que vale. undefined: não sobrou nada. */
export function normalizeCover(raw: unknown): Cover | undefined {
  if (!isObj(raw)) return undefined;
  const out: Cover = {};
  if (typeof raw.tall === 'boolean') out.tall = raw.tall;
  const theme = typeof raw.theme === 'string' ? raw.theme.trim().slice(0, 2000) : '';
  if (theme) out.theme = theme;
  if (typeof raw.reference === 'string' && raw.reference) out.reference = raw.reference;
  const titles = list(raw.titles).map(cleanTitle).filter((t): t is CoverTitle => !!t).slice(0, 10);
  if (titles.length) out.titles = titles;
  const title = text(raw.title, TITLE_MAX);
  if (title) out.title = title;
  if (raw.person === 'ia' || raw.person === 'foto' || raw.person === 'sem') out.person = raw.person;
  const ideas = list(raw.ideas).map(cleanIdea).filter((i): i is CoverIdea => !!i).slice(0, 6);
  if (ideas.length) {
    out.ideas = ideas;
    if (Number.isInteger(raw.pick) && ideas[raw.pick as number]) out.pick = raw.pick as number;
  }
  if (Array.isArray(raw.bg) && raw.bg.length === 2) out.bg = [hex(raw.bg[0], '#1e8fe0'), hex(raw.bg[1], '#0b3a66')];
  const ids = new Set<string>();
  const layers = list(raw.layers).map((l) => cleanLayer(l, ids)).filter((l): l is CoverLayer => !!l).slice(0, 30);
  if (layers.length) out.layers = layers;
  return Object.keys(out).length ? out : undefined;
}

/** O resumo que a IA do chat recebe: o vídeo tem de cumprir o que o título e a thumb prometem. */
export function coverForContext(c: Cover | undefined): Record<string, unknown> | null {
  if (!c?.title) return null;
  const opening = c.pick !== undefined ? c.ideas?.[c.pick]?.opening : undefined;
  return { titulo: c.title, ...(c.theme ? { tema: c.theme.slice(0, 300) } : {}), ...(opening?.length ? { primeirosSegundos: opening } : {}) };
}

// ---------- os pedidos para a IA ----------
const HONEST = 'Nunca prometa o que o vídeo não mostra: o título e a thumb são cumpridos nos primeiros segundos.';

export const TITLE_RULES = [
  'Você cria títulos de vídeo para o YouTube, em português do Brasil. Responda SÓ com um JSON, sem nenhum texto antes ou depois.',
  'Todo título bom tem duas partes: a BASE (algo que muita gente já quer ou já sente: dinheiro, desafio, comida, medo, aprender algo, um lugar proibido) e a CURIOSIDADE (algo absurdo, extremo ou incompleto que só se resolve assistindo).',
  'Exemplos do jeito certo: "Comprei todos os salgados dessa loja", "R$ 100 a cada segundo que você sobrevive no GTA", "Dentro da bizarra selva de concreto da China".',
  `Regras: até ${TITLE_GOOD} letras; uma ideia só; palavras simples que uma pessoa fala; o mais forte no começo; números concretos quando forem verdade; prefira afirmação a pergunta; sem emoji, sem hashtag, sem TUDO EM MAIÚSCULAS, sem "você não vai acreditar".`,
  'Se o tema for fraco, aumente a aposta dentro do que dá para gravar (quantidade, prazo, preço, limite), e não com adjetivo.',
  'Os cinco títulos precisam ser caminhos diferentes, e não a mesma frase com outras palavras. O primeiro é o que você escolheria.',
  HONEST,
].join('\n');

export function titlesPrompt(theme: string, hasReference: boolean, avoid: string[] = []): string {
  return [
    `Tema do vídeo, nas palavras de quem vai gravar:\n${theme.trim()}`,
    hasReference ? 'A imagem anexada é a thumb de um vídeo que deu certo: use só como pista do estilo e do público.' : '',
    avoid.length ? `Já sugeridos (traga outros caminhos): ${avoid.map((t) => `"${t}"`).join('; ')}` : '',
    'Responda com este JSON: {"titles":[{"text":"o título","base":"o que a pessoa já quer, em poucas palavras","hook":"o que ela só descobre assistindo, em poucas palavras"}]} com exatamente 5 títulos.',
  ].filter(Boolean).join('\n\n');
}

export const IDEA_RULES = [
  'Você é diretor de arte de thumbs do YouTube. Responda SÓ com um JSON, sem nenhum texto antes ou depois. Tudo em português do Brasil.',
  'A thumb é a imagem do título: quem vê só a imagem entende a situação, e quem lê o título quer saber o resto. Não repita na imagem as palavras do título.',
  'Pense numa grade 3x3 (jogo da velha). De 1 a 3 elementos grandes, cada um no seu terço, com espaço livre entre eles. Ex.: a vitrine vazia à esquerda, a pessoa no centro, a pilha de caixas à direita.',
  'Três cores no máximo, de muito contraste, e o fundo simples. A thumb é vista do tamanho de um dedo no celular: nada pequeno, nada de detalhe que precise ser lido.',
  'Texto na imagem: de preferência nenhum; no máximo dois, de 1 a 3 palavras cada (um preço, um número, um prazo). Nunca embaixo à direita, onde fica a duração do vídeo.',
  '"scene" descreve o cenário e os objetos com muito detalhe, para um gerador de imagens: o que aparece em cada terço, tamanho, material, luz, cor e câmera. Sem a pessoa, sem letras, sem números, sem logotipos e sem marcas. Diga qual terço fica livre para a pessoa.',
  '"person" descreve só a pessoa: idade aproximada, roupa de uma cor que contraste com o fundo, gesto e uma expressão exagerada e fácil de ler. É sempre uma pessoa inventada: nunca cite nem imite alguém que existe, mesmo que o tema fale dessa pessoa.',
  '"opening" diz o que o vídeo precisa mostrar nos primeiros segundos (os mesmos elementos, quase na mesma posição da thumb), para quem clicou ver que era verdade.',
  'As três ideias precisam ser diferentes entre si: outra situação ou outra composição, e não só outra cor. A primeira é a que você escolheria.',
  HONEST,
].join('\n');

const TALL_IDEAS =
  'ATENÇÃO: desta vez é a CAPA EM PÉ de um vídeo curto (Reels, TikTok, Shorts), na proporção 9:16. No perfil ela aparece cortada em 3:4, pelo meio: nada importante no alto nem embaixo de tudo. Pense em cima, meio e embaixo no lugar dos terços: a pessoa ou o objeto principal no meio, grande, e o texto em cima ou embaixo dele. Não há duração escrita na imagem.';

export function ideasPrompt(o: { theme: string; title: string; person: CoverPerson; hasReference: boolean; tall?: boolean }): string {
  return [
    o.tall ? TALL_IDEAS : '',
    `Título do vídeo: ${o.title}`,
    o.theme.trim() ? `Tema, nas palavras de quem vai gravar:\n${o.theme.trim()}` : '',
    o.person === 'sem'
      ? 'Sem ninguém na imagem: "person" é null em todas as ideias.'
      : o.person === 'foto'
        ? 'A pessoa será uma foto real de quem grava, recortada: em "person", descreva a pose e a expressão que a foto deveria ter, para orientar quem vai escolher a foto.'
        : 'Pelo menos duas das ideias têm uma pessoa.',
    o.hasReference ? 'A imagem anexada é uma thumb que deu certo. Aproveite o jeito dela (quantos elementos, onde ficam, cores, tamanho do rosto), sem copiar a imagem, o rosto nem as marcas.' : '',
    `Responda com este JSON: {"ideas":[{"name":"nome curto","why":"por que faz clicar, numa frase","elements":1 a 3,"scene":"...","person":{"look":"...","side":"esquerda|centro|direita"} ou null,"texts":[{"text":"R$ 7","place":"${COVER_PLACES.join('|')}","color":"#rrggbb"}],"colors":["#rrggbb","#rrggbb","#rrggbb"],"opening":["..."]}]} com exatamente 3 ideias.`,
  ].filter(Boolean).join('\n\n');
}

/** O JSON dentro da resposta da IA (ela às vezes põe uma frase ou ``` em volta). */
function jsonIn(reply: string): unknown {
  const a = reply.indexOf('{');
  const b = reply.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(reply.slice(a, b + 1));
  } catch {
    return null;
  }
}

export function parseTitles(reply: string): CoverTitle[] {
  const j = jsonIn(reply);
  return isObj(j) ? list(j.titles).map(cleanTitle).filter((t): t is CoverTitle => !!t).slice(0, 5) : [];
}

export function parseIdeas(reply: string, person: CoverPerson = 'ia'): CoverIdea[] {
  const j = jsonIn(reply);
  const ideas = isObj(j) ? list(j.ideas).map(cleanIdea).filter((i): i is CoverIdea => !!i).slice(0, 3) : [];
  return person === 'sem' ? ideas.map((i) => ({ ...i, person: null })) : ideas;
}

const FREE: Record<CoverSide, string> = { esquerda: 'O terço da esquerda', centro: 'O terço do centro', direita: 'O terço da direita' };

/** O pedido do cenário (vale também colado no site do ChatGPT). */
export function scenePrompt(i: CoverIdea, tall = false): string {
  return [
    tall ? 'Crie uma imagem em pé, na proporção 9:16, para o fundo da capa de um vídeo curto.' : 'Crie uma imagem deitada, na proporção 16:9, para o fundo de uma thumb do YouTube.',
    `Cena: ${i.scene}`,
    i.person ? `${FREE[i.person.side]} fica livre, só com o fundo: ali entra depois a foto de uma pessoa. Não desenhe ninguém.` : 'Não desenhe nenhuma pessoa.',
    `Cores principais: ${i.colors.join(', ')}.`,
    'Estilo: foto de publicidade, muito nítida, luz forte e bem distribuída, cores um pouco saturadas, fundo simples, objetos grandes e fáceis de reconhecer numa imagem pequena.',
    `Sem nenhuma letra, número, logotipo, marca, borda ou moldura. ${tall ? 'O alto e a parte de baixo ficam sem nada importante: eles são cortados no perfil.' : 'O canto de baixo à direita fica sem nada importante.'}`,
  ].join('\n');
}

/** O pedido da pessoa: num fundo liso, para o recorte sair limpo. */
export function personPrompt(i: CoverIdea): string {
  return [
    'Crie uma foto quadrada de uma pessoa adulta inventada, que não pareça ninguém famoso.',
    `A pessoa: ${i.person?.look ?? 'expressão de surpresa feliz, olhos bem abertos'}`,
    'Uma pessoa só, do peito para cima, de frente, olhando para a câmera, com a cabeça inteira no quadro e espaço em cima do cabelo.',
    'Foto de estúdio realista: pele com textura natural, luz forte e macia, bem nítida. Fundo cinza-claro liso, sem sombra e sem objetos.',
    'Sem letras, logotipos, marcas, borda ou moldura.',
  ].join('\n');
}

// ---------- a montagem ----------
/** O meio de cada terço (parte da largura). Em pé, a pessoa quase não sai do meio: o quadro é estreito. */
const THIRD: Record<CoverSide, number> = { esquerda: 0.25, centro: 0.5, direita: 0.75 };

/** O cenário cobre a thumb inteira, sem esticar. */
export function sceneLayer(path: string, ar: number, tall = false): CoverImage {
  return { id: 'cena', kind: 'image', role: 'scene', path, ...fill(ar, sizeOf(tall)), ar, rot: 0, shadow: 0, outline: 0, outlineColor: '#ffffff', sat: 110, light: 100 };
}
function fill(ar: number, { w, h }: CoverSize): { x: number; y: number; w: number } {
  return { x: w / 2, y: h / 2, w: Math.max(w, h / ar) };
}

/** A pessoa recortada, grande, apoiada embaixo, no terço dela. */
export function personLayer(path: string, ar: number, side: CoverSide, tall = false): CoverImage {
  const { w: W, h: H } = sizeOf(tall);
  const w = Math.min(tall ? 1040 : 1250, (tall ? 1250 : 1030) / ar);
  const at = tall ? 0.5 + (THIRD[side] - 0.5) * 0.4 : THIRD[side];
  return { id: 'pessoa', kind: 'image', role: 'person', path, w, ar, x: W * at, y: H - (w * ar) / 2 + 2, rot: 0, shadow: 55, outline: 0, outlineColor: '#ffffff', sat: 112, light: 106 };
}

/**
 * Os textos da ideia, cada um no lugar dele e no tamanho que cabe. `measure`: a largura do texto com tamanho 100 (a tela
 * mede com a fonte de verdade).
 */
export function textLayers(i: CoverIdea, measure: (text: string) => number, tall = false): CoverText[] {
  if (tall) {
    // Em pé não cabem dois textos lado a lado: os de cima ficam juntos, e os de baixo também.
    const up = i.texts.filter((t) => t.place.startsWith('cima'));
    const down = i.texts.filter((t) => !t.place.startsWith('cima'));
    return [...phraseLayers(up, 'cima', measure), ...phraseLayers(down, 'baixo', measure)].map((t, n) => ({ ...t, id: `texto${n + 1}` }));
  }
  return i.texts.map((t, n) => {
    const col = t.place.includes('esquerda') ? 0 : t.place.includes('direita') ? 2 : 1;
    const row = t.place.startsWith('cima') ? 0 : t.place.startsWith('baixo') ? 2 : 1;
    // Dois textos lado a lado dividem a largura; um no meio pode usar quase tudo.
    const room = col === 1 && i.texts.length === 1 ? 1650 : 800;
    const size = Math.round(Math.min(col === 1 ? 260 : 220, (room / Math.max(1, measure(t.text))) * 100));
    const half = (measure(t.text) * size) / 200;
    const x = col === 0 ? 60 + half : col === 2 ? COVER_W - 60 - half : COVER_W / 2;
    const y = row === 0 ? 50 + size * 0.6 : row === 2 ? COVER_H - 60 - size * 0.6 : COVER_H / 2;
    return { id: `texto${n + 1}`, kind: 'text', text: t.text, font: 'Montserrat', weight: 900, size, color: t.color, stroke: Math.round(size * 0.085), strokeColor: '#000000', x: Math.round(x), y: Math.round(y), rot: 0 };
  });
}

export const PHRASE_PLACES = ['cima', 'meio', 'baixo'] as const;
export type PhrasePlace = (typeof PHRASE_PLACES)[number];
export interface PhraseLine {
  text: string;
  color: string;
}

/** O meio da frase em cada lugar (px da capa em pé), sempre dentro do corte do perfil. */
const PHRASE_Y: Record<PhrasePlace, number> = { cima: 450, meio: 960, baixo: 1440 };

/** A frase da capa em pé: uma linha por camada, uma embaixo da outra, cada uma tão grande quanto cabe. */
export function phraseLayers(lines: readonly PhraseLine[], place: PhrasePlace, measure: (text: string) => number): CoverText[] {
  const { w: W } = sizeOf(true);
  // A borda do texto conta: 860 px de letra mais o contorno ficam dentro dos 1080.
  const sizes = lines.map((l, i) => Math.round(Math.min(i === 0 ? 220 : 165, (860 / Math.max(1, measure(l.text))) * 100)));
  const LINE = 1.06;
  const total = sizes.reduce((a, b) => a + b * LINE, 0);
  // Inteira dentro do corte do perfil, com folga.
  const mid = Math.min(PROFILE_CROP.y + PROFILE_CROP.h - 70 - total / 2, Math.max(PROFILE_CROP.y + 70 + total / 2, PHRASE_Y[place]));
  let y = mid - total / 2;
  return lines.map((l, i) => {
    const size = sizes[i];
    const at = y + (size * LINE) / 2;
    y += size * LINE;
    return { id: `frase${i + 1}`, kind: 'text', text: l.text, font: 'Montserrat', weight: 900, size, color: l.color, stroke: Math.round(size * 0.07), strokeColor: '#000000', x: W / 2, y: Math.round(at), rot: 0, band: 55 };
  });
}

/** Deitada ou em pé: cada camada fica no mesmo lugar em proporção, e o cenário volta a cobrir tudo. */
export function turnCover(layers: readonly CoverLayer[], from: boolean, to: boolean): CoverLayer[] {
  if (from === to) return [...layers];
  const a = sizeOf(from);
  const b = sizeOf(to);
  return layers.map((l) => {
    if (l.kind === 'image' && l.role === 'scene') return { ...l, ...fill(l.ar, b) };
    const at = { x: Math.round((l.x / a.w) * b.w), y: Math.round((l.y / a.h) * b.h) };
    // Em pé é mais estreito: o que passava da largura encolhe (e volta ao desvirar só se a pessoa aumentar).
    const k = to ? 0.75 : 1;
    return l.kind === 'image' ? { ...l, ...at, w: Math.round(l.w * k) } : { ...l, ...at, size: Math.max(20, Math.round(l.size * k)), stroke: Math.round(l.stroke * k) };
  });
}

/** Põe a imagem no papel dela: troca a de antes sem mexer no lugar das outras camadas. O cenário vai para o fundo. */
export function placeImage(layers: readonly CoverLayer[], l: CoverImage): CoverLayer[] {
  const at = layers.findIndex((x) => x.id === l.id);
  if (at >= 0) return layers.map((x, i) => (i === at ? l : x));
  if (l.role === 'scene') return [l, ...layers];
  // A pessoa fica na frente das imagens e atrás dos textos.
  const text = layers.findIndex((x) => x.kind === 'text');
  return text < 0 ? [...layers, l] : [...layers.slice(0, text), l, ...layers.slice(text)];
}

// ---------- conferência ----------
export interface CoverNote {
  ok: boolean;
  text: string;
}

const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean);

/** Largura aproximada de uma linha (px), sem medir na tela: basta para saber se encosta na duração. */
const roughWidth = (l: CoverText) => Math.max(...l.text.split('\n').map((s) => s.length)) * l.size * 0.62;

/** O que conferir antes de salvar: só o que dá para saber sem adivinhar. */
export function coverNotes(c: Cover | undefined, tall = false): CoverNote[] {
  const out: CoverNote[] = [];
  const title = c?.title ?? '';
  if (title && !tall) out.push(title.length <= TITLE_GOOD ? { ok: true, text: `Título com ${title.length} letras: cabe inteiro` } : { ok: false, text: `Título com ${title.length} letras: passa de ${TITLE_GOOD} e pode aparecer cortado` });
  const layers = (c?.layers ?? []).filter((l) => !l.hidden);
  if (!layers.length) return out;
  const texts = layers.filter((l): l is CoverText => l.kind === 'text');
  const count = texts.reduce((n, l) => n + l.text.split(/\s+/).filter(Boolean).length, 0);
  // "R$ 7" e "R$ 7.000" são duas palavras cada, e lidas de uma vez.
  out.push(count <= 6 && texts.length <= 2 ? { ok: true, text: texts.length ? 'Pouco texto na imagem' : 'Sem texto: a imagem fala sozinha' } : { ok: false, text: 'Texto demais: deixe no máximo 2, com 1 a 3 palavras cada' });
  const small = texts.find((l) => l.size < (tall ? 80 : 100));
  if (small) out.push({ ok: false, text: `“${small.text.slice(0, 20)}” fica pequeno demais no celular` });
  const extra = layers.filter((l) => l.kind === 'image' && l.role !== 'scene').length + texts.length;
  if (extra > 4) out.push({ ok: false, text: 'Muitos elementos: 3 é o bastante' });
  const said = new Set(words(title).filter((w) => w.length > 3));
  const repeat = texts.find((l) => words(l.text).some((w) => said.has(w)));
  if (repeat) out.push({ ok: false, text: `“${repeat.text.slice(0, 20)}” repete o título` });
  if (tall) {
    const cut = texts.find((l) => {
      const half = (l.size * 1.02 * l.text.split('\n').length) / 2;
      return l.y - half < PROFILE_CROP.y || l.y + half > PROFILE_CROP.y + PROFILE_CROP.h;
    });
    if (cut) out.push({ ok: false, text: `“${cut.text.slice(0, 20)}” é cortado no perfil do Instagram` });
    else if (texts.length) out.push({ ok: true, text: 'O texto aparece inteiro no perfil do Instagram' });
    return out;
  }
  const under = texts.find((l) => l.x + roughWidth(l) / 2 > TIME_BOX.x && l.y + (l.size * 0.55 * l.text.split('\n').length) > TIME_BOX.y);
  if (under) out.push({ ok: false, text: 'Um texto fica embaixo da duração do vídeo' });
  else if (texts.length) out.push({ ok: true, text: 'Nada embaixo da duração do vídeo' });
  return out;
}

/** O endereço da thumb de um vídeo do YouTube (null: não é um link de vídeo). */
export function youtubeId(link: string): string | null {
  const m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/))([\w-]{11})(?![\w-])/.exec(link.trim());
  return m ? m[1] : null;
}
