// O estilo "Animação Nutshell" (o antigo "Recorte de papel", Mídia › Estilos), que vem com o Diretor: as regras do desenho e da animação, escritas para a
// pessoa ler e mudar. Os personagens e as cenas dele estão em figures.ts e figureScenes.ts; o caminho para a IA montar uma
// cena, em paperGuide.ts.

import { type BlockId, BLOCK_IDS, ownStyle, type VideoStyle } from './videoStyle';

export const PAPER_STYLE_NAME = 'Animação Nutshell';

const RULES: Record<BlockId, { summary: string; points: string[] }> = {
  design: {
    summary: 'Ilustração com cara de papel recortado, sempre no mesmo traço: o que muda de um personagem para outro é a roupa, o cabelo e a cor.',
    points: [
      'Formas grandes, cores foscas, bordas nítidas e uma textura fina de papel por cima de tudo. Nunca contorno preto.',
      'As curvas são feitas de poucas linhas longas, e cada uma acaba num canto de quadrado arredondado: nem círculo liso, nem ponta afiada, nem muitos lados curtos. Vale para gente, cabelo, pano, bicho, árvore, nuvem e mato.',
      'Pessoa com silhueta firme, um pouco quadrada. O rosto é sempre o mesmo: dois olhos pretos, lisos, bem perto da sobrancelha, e a sobrancelha em duas linhas retas; sem nariz nem boca. Cabelo em poucas massas grandes; barba só no queixo, nunca saindo da orelha; mão numa forma só, sem dedos separados.',
      'Roupa em camadas largas, com poucas dobras, e do tempo da história: túnica, manto, véu, sandália. Nada de roupa de hoje.',
      'Cada peça é mais clara no meio e escurece de leve na beirada; o cabelo escurece perto do rosto.',
      'Casa: bloco de barro claro com a parede do lado mais escura, teto reto com uma beirada, pontas de viga, porta e janela fundas e poucos tijolos à mostra. Por dentro: parede clara com a luz entrando de lado, viga no teto, janela com a paisagem, chão de lajes grandes.',
      'Mesa, banco e vaso: peças grossas e firmes, tampo com um lado claro, pés mais escuros, sem enfeite miúdo.',
      'Casa, mesa, vaso, bicho e todo objeto seguem o mesmo traço, a mesma luz e a mesma textura. Nenhum canto fica pontudo. Bicho do campo não tem olho, como as ovelhas; a pomba tem o olho preto.',
      'Os dois braços de uma pessoa têm a mesma cor.',
      'Uma luz só, de cima e da esquerda: cada coisa tem um lado claro, um lado de sombra à direita ou embaixo e uma sombra leve no chão, com a mesma força na cena inteira.',
      'O personagem principal é o maior e tem espaço livre em volta. Nada passa na frente do rosto nem da mão dele.',
      'Personagem novo pode ser criado à vontade: muda roupa, cabelo, barba, idade, cor da pele e o que leva na mão. O traço, o rosto e a luz não mudam.',
    ],
  },
  cor: {
    summary: 'Cores vivas no cenário e uma cor forte só, no personagem principal.',
    points: [
      'O vermelho forte fica só com o principal. As outras pessoas usam tons de terra apagados, que combinam entre si.',
      'Céu azul claro e verdes vivos em vários tons; no deserto, areia clara no lugar do verde.',
      'Branco sempre quente, sombra sempre da cor do objeto. Nada de preto puro (só o olho), brilho ou degradê forte.',
    ],
  },
  textos: { summary: 'A cena fica limpa, sem texto em cima do desenho.', points: ['Texto só quando o pedido trouxer. A legenda fica embaixo, sem cobrir rosto.'] },
  animacoes: {
    summary: 'Movimento fluido e calmo, sem nada atravessando nada.',
    points: [
      'O que se mexe leva junto o que encosta nele: o braço leva a manga e o pano, a cabeça leva o véu.',
      'Roupa amarrada não escorrega: fica presa no ombro e na cintura, e só a ponta solta balança.',
      'Nenhuma mão, roupa ou objeto atravessa outro, e nenhuma junta abre fresta. Conferir com o gesto no ponto mais alto e no mais baixo.',
      'Quem fala mexe pouco a cabeça e marca as ideias com as mãos, junto com a voz; na pausa, para.',
      'Os olhos piscam e às vezes olham de lado; a sobrancelha sobe na palavra forte.',
      'Quem ouve respira, vira um pouco a cabeça e concorda de vez em quando, cada um no seu tempo.',
      'O fundo fica vivo e calmo: a copa, o mato e as nuvens andam devagar. Nada treme nem pula.',
    ],
  },
  cortes: {
    summary: 'A cena entra com a fala e sai com ela.',
    points: ['A cena entra no começo da frase que ela ilustra e sai no fim da frase, com uma passagem curta de 0,2 s.', 'Cada cena fica pelo menos 3 segundos na tela: dá tempo de entender sem pressa.'],
  },
  musica: { summary: '', points: [] },
  estrutura: {
    summary: 'A cena mostra o que está sendo dito naquele momento.',
    points: [
      'Mostrar quem, fazendo o quê e onde, do jeito que a fala conta. A voz da gravação continua tocando por baixo.',
      'Num vídeo de alguém falando, a pessoa volta a aparecer entre uma cena e outra.',
      'Ideia nova, imagem nova: muda o lugar, quem está em volta ou o enquadramento. O mesmo personagem fica com a mesma roupa e as mesmas cores.',
    ],
  },
};

export function paperStyle(id: string, at: number, prints: string[]): VideoStyle {
  const s = ownStyle(id, PAPER_STYLE_NAME, at);
  return {
    ...s,
    kit: 'recorte',
    source: { ...s.source, kind: 'pronto', title: 'Pronto do Diretor', width: 1920, height: 1080 },
    summary: 'Cenas ilustradas com cara de papel recortado, com personagens que falam, escutam e andam: para mostrar a história enquanto você conta.',
    blocks: Object.fromEntries(BLOCK_IDS.map((b) => [b, { summary: RULES[b].summary, points: RULES[b].points.map((text) => ({ text })) }])),
    colors: [
      { hex: '#e80720', role: 'destaque: só no principal' },
      { hex: '#fff3e2', role: 'roupa clara e ovelha' },
      { hex: '#bde4f7', role: 'céu' },
      { hex: '#65ce35', role: 'campo' },
      { hex: '#fd7e31', role: 'pele' },
      { hex: '#7a3412', role: 'couro e cabelo' },
      { hex: '#d99a4e', role: 'roupa de quem está em volta' },
      { hex: '#6f9fa3', role: 'roupa de quem está em volta' },
    ],
    prints: prints.map((img, i) => ({ t: i, img })),
  };
}

/** As regras que já vieram no estilo e mudaram, pela conta de cada texto: o que não está aqui foi a pessoa que escreveu. */
const OLD_NAME = 'Recorte de papel';
const OLD_POINTS = new Set('b0f6503a,9fa10f9d,6b9f4964,8240f431,df245f8e,71f510a,29a3c597,b544e008,154593f,20389708,cc186383,c130f5b4,970481f7,4a73a769,4ccab724,5d381df9,d4852f67,d35805ad,ab0525b3,98f975ec,92b08ab2,964a384,9c81edf4,ebde96f1,bd480dc5,f501bcf9,91fc1df9,cbf7fb69'.split(','));
const sum = (t: string): string => [...t].reduce((v, ch) => ((v * 33) ^ ch.charCodeAt(0)) >>> 0, 5381).toString(16);
/** O estilo guardado, com o nome, as regras e as imagens de agora. O que a pessoa escreveu ou renomeou continua. */
export function refreshPaper(had: VideoStyle, prints: string[]): VideoStyle {
  const now = paperStyle(had.id, had.at, prints);
  const blocks = { ...now.blocks };
  for (const b of BLOCK_IDS) {
    const mine = (had.blocks[b]?.points ?? []).filter((q) => !OLD_POINTS.has(sum(q.text)) && !(now.blocks[b]?.points ?? []).some((x) => x.text === q.text));
    if (mine.length) blocks[b] = { summary: now.blocks[b]?.summary ?? '', points: [...(now.blocks[b]?.points ?? []), ...mine] };
  }
  return { ...now, name: had.name === OLD_NAME ? now.name : had.name, blocks, ...(had.always ? { always: true as const } : {}) };
}
