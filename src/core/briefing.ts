// Briefing antes da IA editar: quando o pedido do chat é para CRIAR um vídeo (showreel,
// vinheta, anúncio...) e deixa lacunas, o Diretor completa o pedido antes de enviar.
// Ele preenche o que dá para deduzir (do texto, do projeto e da Mídia), faz no máximo
// 3 perguntas sobre o que é essencial e mostra o resumo para a pessoa confirmar ou ajustar.
// A IA recebe o pedido original e o resumo confirmado, e segue o resumo à risca.
// Aqui só a lógica pura (testável); o cartão fica em ChatPanel.

export interface BriefMedia {
  name: string;
  duration: number;
  width: number;
  height: number;
  still?: boolean;
  hasAudio?: boolean;
}

export interface BriefContext {
  /** Formato do projeto. */
  width: number;
  height: number;
  /** A pessoa escolheu o formato ao criar o projeto (não é o padrão). */
  formatChosen: boolean;
  media: BriefMedia[];
  /** Vídeo curto: o título e a thumb não são perguntados no começo. */
  short?: boolean;
  /** Quantos clipes a linha do tempo já tem. */
  clipCount: number;
  /** O título e a thumb do projeto (tela Título e thumb): `title` é o título escolhido. Sem isto, o resumo pergunta se faz antes. */
  cover?: { title?: string; started: boolean };
}

/** Uma preferência fixa de edição ("Ritmo: algo muda a cada 3 a 5 s"). */
export interface StyleRule {
  id: string;
  label: string;
  value: string;
}

/** As regras do estilo pronto Dinâmico e do Logo com máscara (hoje, estilos de Mídia › Estilos: ver styleLibrary.ts). */
export const DEFAULT_STYLE: StyleRule[] = [
  {
    id: 'ritmo',
    label: 'Ritmo (edição dinâmica)',
    value:
      'Algo diferente acontece na tela a cada 3 a 5 s, alternando o tipo: texto entrando, corte de cena, transição, zoom ou mudança de enquadramento, efeito de motion e mudança no som (entrada ou batida da música, corte no áudio). Nunca dois momentos seguidos do mesmo tipo e nenhum trecho parado por mais de 5 s.',
  },
  {
    id: 'motion',
    label: 'Motion graphics',
    value:
      'Usar máscaras de fundo para revelar e transicionar: formas do tamanho do quadro que abrem com setMask e as animações maskRevealRight/Left/Up/Down, maskOpen e maskWipe, círculos que crescem do centro, faixas inclinadas que atravessam e texto que aparece de dentro de uma forma. Se houver logo na Mídia, abrir ou fechar com uma animação do logo (forma revela, logo entra com escala e brilho, sai com máscara).',
  },
];

export type BriefSource = 'pedido' | 'projeto' | 'midia' | 'padrao' | 'resposta';

export interface BriefItem {
  id: string;
  label: string;
  value: string;
  source: BriefSource;
}

export interface BriefOption {
  label: string;
  /** O que entra no resumo se a pessoa escolher esta opção. */
  value: string;
}

export interface BriefQuestion {
  id: string;
  /** Item do resumo que a resposta preenche. */
  label: string;
  question: string;
  /** Por que o Diretor está perguntando (mostrado abaixo da pergunta). */
  why: string;
  options: BriefOption[];
  recommended: number;
  /** Só as opções dadas (sem o "Outra…"). */
  closed?: true;
}

export interface Brief {
  /** Mostrar o cartão antes de enviar. */
  needed: boolean;
  items: BriefItem[];
  questions: BriefQuestion[];
}

export const MAX_QUESTIONS = 3;
/** A resposta "Fazer antes" da pergunta do título e da thumb: o cartão leva para a tela deles em vez de enviar. */
export const COVER_BEFORE = 'antes';

/** Minúsculas e sem acento, para comparar palavras. */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const CREATE_VERB = /\b(cri[ae]r?|cri[ae]|me cri[ae]|fa[zc]a|fazer|faz|mont[ae]r?|ger[ae]r?|produz[ai]r?|quero um|preciso de um|edit[ae]r? um)\b/;
const CREATE_OBJECT =
  /\b(videos?|showreel|reel|reels|vinheta|abertura|intro|anuncio|comercial|propaganda|teaser|trailer|motion|apresentacao|stories|story|shorts|tiktok|clipe musical|parecido)\b/;

/** Pedido de criar um vídeo inteiro (não uma edição pontual como "anima o título"). */
export function isCreationRequest(text: string): boolean {
  const t = fold(text);
  if (!CREATE_OBJECT.test(t)) return false;
  if (CREATE_VERB.test(t)) return true;
  // Pedido longo que fala de vídeo também conta (muitas ordens juntas costumam ter lacunas).
  return t.split(/\s+/).filter(Boolean).length >= 40;
}

const fmtSec = (n: number) => `${String(Math.round(n * 10) / 10).replace('.', ',')} s`;

/** Proporção legível ("9:16 em pé, 1080×1920"). */
export function formatLabel(w: number, h: number): string {
  const r = w / h;
  const near = (x: number) => Math.abs(r - x) < 0.03;
  const name = near(16 / 9)
    ? '16:9 deitado'
    : near(9 / 16)
      ? '9:16 em pé'
      : near(1)
        ? '1:1 quadrado'
        : near(4 / 5)
          ? '4:5 retrato'
          : near(4 / 3)
            ? '4:3 deitado'
            : r > 1
              ? 'deitado'
              : 'em pé';
  return `${name}, ${w}×${h}`;
}

function formatFromText(t: string): string | null {
  // "Reels em 4:3": a proporção escrita vale mais que o nome da rede (se for a única escrita).
  if (/\b4 ?[:x/] ?3\b/.test(t) && !/\b(9 ?[:x/] ?16|16 ?[:x/] ?9|1 ?[:x/] ?1|4 ?[:x/] ?5)\b/.test(t)) return formatLabel(1440, 1080);
  if (/\b(9 ?[:x/] ?16|vertical|em pe|tiktok|reels?|shorts|stories|story)\b/.test(t)) return formatLabel(1080, 1920);
  if (/\b(16 ?[:x/] ?9|horizontal|deitado|youtube|widescreen)\b/.test(t)) return formatLabel(1920, 1080);
  if (/\b(1 ?[:x/] ?1|quadrado)\b/.test(t)) return formatLabel(1080, 1080);
  if (/\b(4 ?[:x/] ?5|retrato)\b/.test(t)) return formatLabel(1080, 1350);
  return null;
}

/** Duração pedida em segundos ("15 segundos", "30s", "1 minuto", "1:30"). */
export function durationFromText(text: string): number | null {
  const t = fold(text);
  const m = t.match(/(\d+(?:[.,]\d+)?)\s*(segundos?|segs?|s|minutos?|min)\b/);
  if (m) {
    const n = Number(m[1].replace(',', '.'));
    return m[2].startsWith('m') ? n * 60 : n;
  }
  const mm = t.match(/\b(\d{1,2}):([0-5]\d)\b/);
  if (mm && /\b(dura|duracao|tempo|de)\b/.test(t)) return Number(mm[1]) * 60 + Number(mm[2]);
  return null;
}

const GENERIC = new Set(['video', 'videos', 'mp4', 'mov', 'final', 'copia', 'novo', 'nova', 'edit', 'v1', 'v2', 'the', 'and', 'com', 'para', 'de', 'do', 'da']);
const words = (s: string) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);

/** Quanto do nome do arquivo aparece no pedido (0 a 1), só pelas palavras que distinguem. */
export function nameScore(text: string, name: string): number {
  const said = new Set(words(text));
  const own = words(name.replace(/\.[a-z0-9]{2,4}$/i, '')).filter((w) => !GENERIC.has(w));
  if (!own.length) return 0;
  return own.filter((w) => said.has(w)).length / own.length;
}

const MENTIONS_REFERENCE = /\b(parecid[oa]s?|igual|iguais|mesmo estilo|no estilo|estilo d[oa]|inspirad[oa]|referencia|receita|imit[ae]r?|como o video|baseado)\b/;
const MENTIONS_LIBRARY = /\b(midia|biblioteca)\b/;

const MENTIONS_IMAGES = /\b(imagens?|fotos?|fotografias?)\b/;
const ONLY_VIDEO = /\b(so|somente|apenas)\s+(use\s+|usar\s+|com\s+|de\s+)?videos?\b/;
const NO_PHOTOS = /\b(sem|nao use|nao usar|nao quero)\s+(fotos?|imagens?)\b/;

const MENTIONS_TEXT = /\b(legendas?|textos?|titulos?|frases?|letreiros?|palavras?|tipografia)\b/;
const NO_ONSCREEN_TEXT = /\b(?:sem|nada del?|nenhum[ao]?)\s+(?:qualquer\s+)?(?:legendas?|textos?|titulos?|frases?|letreiros?|palavras?)\b/;
const HAS_GIVEN_TEXT = /["“”'‘’«»]|\b(dizendo|escrito|escrevendo|com o texto|com a frase|com as frases|com os textos)\b/;
const MANY = /\b(bastante|bastantes|muit[oa]s?|vari[oa]s|cheio|cheia|monte de|varios)\b/;

const MENTIONS_FX = /\b(efeitos?|animac(ao|oes)|transic(ao|oes)|motion|movimento)\b/;
const MENTIONS_COLOR = /\b(contraste|saturac(ao)|satura|cor|cores|color|grading|look|cinematografic[oa]s?|profissional)\b/;
const MENTIONS_MUSIC = /\b(musica|trilha|som|batida|beat|audio)\b/;
/** O pedido já fala do título e da thumb do vídeo (não de um título escrito na tela). */
const MENTIONS_COVER = /\b(thumbs?|thumbnails?|miniaturas?|capa|titulo e (a )?thumb|titulo do video)\b/;
const MENTIONS_COMPARE = /\b(compar[ae]r?|confir[ae]|confira|ver se (eles )?(estao|ficou)|conferir)\b/;

/** Frase depois de "relacionadas a", "sobre", "tema"... (o assunto das imagens e do texto). */
function themeFromText(text: string): string | null {
  const m = text.match(/(?:relacionad[ao]s?\s+(?:a|à|ao|com)|sobre|tema(?:\s+de)?|assunto)\s+([^,.;!?\n]{3,80})/i);
  if (!m) return null;
  // "edição como computador" = edição, com exemplos.
  const [what, ...examples] = m[1].trim().split(/\s+(?:como|tipo|por exemplo|ex\.?:?)\s+/i);
  return examples.length ? `${what} (ex.: ${examples.join(', ')})` : what;
}

/** O que a pessoa pediu para evitar ("não pegue ícones"). */
function avoidFromText(text: string): string[] {
  const out: string[] = [];
  const re = /\bn[ãa]o\s+(?:pegue|use|usar|coloque|ponha|quero|bote|coloca|p[õo]e)\s+([^,.;!?\n]{2,60})/gi;
  for (const m of text.matchAll(re)) {
    const what = m[1].trim().replace(/\s+(apenas|s[óo]|somente)\b.*$/i, '');
    if (what) out.push(what);
  }
  return out;
}

function referenceFor(text: string, ctx: BriefContext): { pick?: BriefMedia; ambiguous: BriefMedia[]; wanted: boolean } {
  const t = fold(text);
  const videos = ctx.media.filter((m) => !m.still && m.duration > 0);
  const scored = videos.map((m) => ({ m, s: nameScore(text, m.name) })).filter((x) => x.s >= 0.6);
  const best = Math.max(0, ...scored.map((x) => x.s));
  const top = scored.filter((x) => x.s === best).map((x) => x.m);
  const wanted = MENTIONS_REFERENCE.test(t) && (MENTIONS_LIBRARY.test(t) || top.length > 0);
  if (top.length === 1) return { pick: top[0], ambiguous: [], wanted: true };
  if (!wanted) return { ambiguous: [], wanted: false };
  return { ambiguous: top.length ? top : videos, wanted };
}

/**
 * Lê o pedido e o projeto e devolve o resumo com o que foi deduzido e o que perguntar.
 * Só pedidos de criar um vídeo inteiro precisam do cartão: edições pontuais seguem direto.
 */
export function analyzeRequest(text: string, ctx: BriefContext): Brief {
  const t = fold(text);
  const items: BriefItem[] = [];
  const questions: BriefQuestion[] = [];
  if (!isCreationRequest(text)) return { needed: false, items, questions };

  const add = (id: string, label: string, value: string, source: BriefSource) => items.push({ id, label, value, source });
  /** Pergunta, ou (passando do limite) a opção recomendada vira suposição no resumo. */
  const ask = (q: BriefQuestion) => {
    if (questions.length < MAX_QUESTIONS) questions.push(q);
    else add(q.id, q.label, q.options[q.recommended].value, 'padrao');
  };

  // Referência na Mídia (o pedido mais comum: "um parecido com o vídeo X").
  const ref = referenceFor(text, ctx);
  if (ref.pick)
    add(
      'referencia',
      'Referência',
      `“${ref.pick.name}” da Mídia (${fmtSec(ref.pick.duration)}, ${formatLabel(ref.pick.width, ref.pick.height)}). Abrir em vários tempos e seguir a receita dela: ritmo dos cortes, animações, cores, fontes e tipo de imagem.`,
      'midia',
    );
  else if (ref.wanted && ref.ambiguous.length)
    ask({
      id: 'referencia',
      label: 'Referência',
      question: 'Qual vídeo da Mídia é a referência?',
      why: 'Não achei na Mídia um vídeo com o nome que você escreveu.',
      options: [
        ...ref.ambiguous.slice(0, 3).map((m) => ({ label: m.name, value: `“${m.name}” da Mídia. Abrir em vários tempos e seguir a receita dela: ritmo, animações, cores, fontes e tipo de imagem.` })),
        { label: 'Nenhum, crie do zero', value: 'Nenhuma: criar do zero com a receita de motion design.' },
      ],
      recommended: 0,
    });

  // Formato: o pedido manda; senão a referência; senão o projeto (se a pessoa escolheu).
  const said = formatFromText(t);
  const projectFmt = formatLabel(ctx.width, ctx.height);
  const refFmt = ref.pick ? formatLabel(ref.pick.width, ref.pick.height) : null;
  if (said) add('formato', 'Formato', said, 'pedido');
  else if (refFmt && ctx.formatChosen && refFmt !== projectFmt)
    ask({
      id: 'formato',
      label: 'Formato',
      question: `O projeto está em ${projectFmt}, mas a referência é ${refFmt}. Qual formato?`,
      why: 'Mudar o formato depois desloca tudo o que foi montado.',
      options: [
        { label: `Do projeto: ${projectFmt}`, value: `${projectFmt} (o do projeto).` },
        { label: `Da referência: ${refFmt}`, value: `${refFmt}, igual à referência (mudar o projeto com setCanvas antes de montar).` },
      ],
      recommended: 0,
    });
  else if (refFmt && !ctx.formatChosen) add('formato', 'Formato', `${refFmt}, igual à referência.`, 'midia');
  else if (ctx.formatChosen || ctx.media.length || ctx.clipCount) add('formato', 'Formato', `${projectFmt} (o do projeto).`, 'projeto');
  else
    ask({
      id: 'formato',
      label: 'Formato',
      question: 'Em que formato?',
      why: 'O projeto ainda não tem formato escolhido.',
      options: [
        { label: '9:16 em pé (Reels, TikTok)', value: formatLabel(1080, 1920) },
        { label: '16:9 deitado (YouTube)', value: formatLabel(1920, 1080) },
        { label: '1:1 quadrado (feed)', value: formatLabel(1080, 1080) },
      ],
      recommended: 0,
    });

  // Duração.
  const dur = durationFromText(text);
  if (dur) add('duracao', 'Duração', `${fmtSec(dur)} exatos.`, 'pedido');
  else if (ref.pick) add('duracao', 'Duração', `${fmtSec(Math.min(ref.pick.duration, 60))}, como a referência.`, 'midia');
  else add('duracao', 'Duração', '15 s.', 'padrao');
  const seconds = dur ?? (ref.pick ? Math.min(ref.pick.duration, 60) : 15);

  // A receita de motion design é uma opção para o que o pedido deixou em aberto.
  add(
    'estilo',
    'Estilo',
    'Siga o clima, o foco visual e o movimento do pedido. Use camadas e transições quando ajudarem, respeitando as pausas intencionais.',
    'padrao',
  );

  // Tema e o que evitar.
  const theme = themeFromText(text);
  if (theme) add('tema', 'Tema das imagens', theme, 'pedido');
  const avoid = avoidFromText(text);
  if (avoid.length) add('evitar', 'Evitar', avoid.join('; '), 'pedido');

  // Fotos ou só vídeo: "imagens cinematográficas" junto com "só use vídeo" é a lacuna clássica.
  const wantsImages = MENTIONS_IMAGES.test(t);
  const onlyVideo = ONLY_VIDEO.test(t) || NO_PHOTOS.test(t);
  const videosInLibrary = ctx.media.filter((m) => !m.still).length;
  if (wantsImages && onlyVideo)
    ask({
      id: 'midia',
      label: 'Imagens e vídeos',
      question: 'Você pediu imagens e também “só use vídeo”. O que vale?',
      why: 'A IA só acha fotos na internet, não vídeos. Os vídeos vêm da sua Mídia.',
      options: [
        {
          label: 'Fotos com movimento + vídeos da Mídia',
          value: 'Pode baixar fotos e animá-las quando combinar com a cena, junto com os vídeos da Mídia.',
        },
        { label: 'Só os vídeos da Mídia', value: 'Só clipes de vídeo da Mídia: nenhuma foto baixada nem imagem parada.' },
        { label: 'Fotos só como fundo decorativo', value: 'Vídeos da Mídia no centro. Fotos baixadas só como fundo desfocado ou moldura.' },
      ],
      recommended: 0,
    });
  else if (onlyVideo) add('midia', 'Imagens e vídeos', 'Só clipes de vídeo da Mídia: nenhuma foto baixada.', 'pedido');
  else if (wantsImages) add('midia', 'Imagens e vídeos', 'Use ou busque imagens que correspondam ao assunto, estilo e enquadramento pedidos.', 'pedido');
  else if (videosInLibrary)
    add('midia', 'Imagens e vídeos', `Usar os vídeos da Mídia (${videosInLibrary}); fotos só se faltar imagem.`, 'padrao');

  // Textos e legendas: sem o texto escrito, a IA inventa. Pergunta o que vai escrito.
  const textCount = MANY.test(t) ? `${Math.max(4, Math.round(seconds / 1.8))} a ${Math.max(6, Math.round(seconds / 1.4))} textos curtos (um a cada 1,5 a 2 s)` : '2 ou 3 textos curtos';
  if (NO_ONSCREEN_TEXT.test(t)) add('textos', 'Textos', 'Sem letreiros, títulos ou legendas visíveis que o pedido excluiu.', 'pedido');
  else if (MENTIONS_TEXT.test(t) && !HAS_GIVEN_TEXT.test(text)) {
    const speech = ctx.media.some((m) => m.hasAudio && !m.still);
    ask({
      id: 'textos',
      label: 'Textos',
      question: 'O que vai escrito nas legendas?',
      why: 'Você não escreveu os textos: sem isso a IA inventa.',
      options: [
        { label: 'A IA escreve frases curtas sobre o tema', value: `${textCount}, frases de 1 a 4 palavras escritas pela IA sobre o tema, em tipografia grande.` },
        ...(ref.pick ? [{ label: 'Mesmo estilo de texto da referência', value: `${textCount}, no mesmo estilo, tamanho e posição dos textos da referência, com palavras sobre o tema.` }] : []),
        ...(speech ? [{ label: 'Legendar a fala dos vídeos', value: 'Legendas da fala dos vídeos, palavra por palavra, com a palavra principal destacada.' }] : []),
      ],
      recommended: 0,
    });
  } else if (MENTIONS_TEXT.test(t)) add('textos', 'Textos', 'Use as palavras e a quantidade do pedido.', 'pedido');

  // Efeitos: "bastante" vira um número.
  if (MENTIONS_FX.test(t))
    add(
      'efeitos',
      'Efeitos',
      MANY.test(t)
        ? 'Muitos efeitos, com intensidade e ritmo coerentes com o pedido.'
        : 'Reproduza os efeitos indicados no pedido com a área e a intensidade especificadas.',
      'pedido',
    );

  // Cor.
  if (/\b(contraste|saturac|satura)/.test(t))
    add('cor', 'Cor', 'Ajuste contraste e saturação segundo o pedido e confira os realces nos quadros.', 'pedido');
  else if (MENTIONS_COLOR.test(t)) add('cor', 'Cor', 'Preserve o clima e as cores pedidos.', 'pedido');

  // Música (a IA não baixa música).
  if (MENTIONS_MUSIC.test(t)) add('musica', 'Música', 'Usar a música da Mídia, se houver (a IA não baixa música). Cortes no ritmo dela.', 'pedido');
  else add('musica', 'Música', 'Sem música nova (a IA não baixa música): você põe depois, ou ela usa uma que já esteja na Mídia.', 'padrao');

  // Conferência no fim.
  if (MENTIONS_COMPARE.test(t) || ref.pick)
    add(
      'conferir',
      'Conferir no fim',
      ref.pick
        ? `Comparar quadros do resultado com “${ref.pick.name}” nos mesmos momentos, listar o que ficou diferente e corrigir antes de terminar.`
        : 'Conferir quadros do resultado e corrigir o que ficou encavalado ou ilegível antes de terminar.',
      ref.pick ? 'midia' : 'pedido',
    );

  // Título e thumb: feitos antes, o vídeo já nasce entregando o que eles prometem. Com eles prontos, o título vai no resumo.
  // Em vídeo curto ninguém escolhe pelo título: a pergunta não aparece (nem quando o pedido diz "Reels" e o projeto está sem formato).
  const short = ctx.short || (!ctx.formatChosen && !!said && /^(9:16|1:1|4:5|4:3)/.test(said));
  const title = ctx.cover?.title?.trim();
  if (title) add('capa', 'Título e thumb', `O vídeo já tem o título “${title}”: ele precisa entregar o que o título promete, de preferência logo nos primeiros segundos.`, 'projeto');
  else if (!short && ctx.cover && !ctx.cover.started && !MENTIONS_COVER.test(t))
    questions.unshift({
      id: 'capa',
      label: 'Título e thumb',
      question: 'Fazer o título e a thumb antes do vídeo?',
      why: 'É por eles que a pessoa decide clicar. Feitos antes, o vídeo já nasce entregando o que prometem.',
      options: [
        { label: 'Fazer antes', value: COVER_BEFORE },
        { label: 'Depois', value: '' },
      ],
      recommended: 0,
      closed: true,
    });

  const assumed = items.filter((i) => i.source === 'padrao').length;
  return { needed: questions.length > 0 || assumed >= 2, items, questions };
}

export const BRIEF_HEADER = 'Resumo do pedido (confirmado pelo usuário no Diretor)';

/**
 * Texto que vai para a IA: o pedido original e o resumo confirmado. answers: opção escolhida
 * (ou texto livre) por pergunta; edits: valores trocados à mão nos itens (vazio tira o item).
 */
export function composeBriefedPrompt(text: string, brief: Brief, answers: Record<string, string>, edits: Record<string, string> = {}): string {
  const lines: string[] = [];
  const answered = brief.questions.map((q) => ({ id: q.id, label: q.label, value: answers[q.id] ?? q.options[q.recommended].value }));
  const order = ['referencia', 'formato', 'duracao', 'capa', 'estilo', 'tema', 'evitar', 'midia', 'textos', 'efeitos', 'cor', 'musica', 'conferir'];
  const all = [...brief.items.map((i) => ({ id: i.id, label: i.label, value: i.value })), ...answered];
  all.sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99));
  for (const it of all) {
    const v = (edits[it.id] ?? it.value).trim();
    if (v && !(it.id === 'capa' && v === COVER_BEFORE)) lines.push(`- **${it.label}:** ${v}`);
  }
  return `${text.trim()}\n\n**${BRIEF_HEADER}:**\n${lines.join('\n')}`;
}

export const BRIEF_INSTRUCTIONS =
  `Quando a mensagem trouxer "${BRIEF_HEADER}", use as escolhas e os ajustes confirmados junto ao pedido original. Preserve os detalhes explícitos do pedido (como cor do fundo, origem da luz, suavidade e palavras exatas). Use as sugestões gerais de estilo para preencher detalhes que ficaram em aberto. Se algum item for impossível, faça o mais próximo e diga numa frase o que mudou.`;
