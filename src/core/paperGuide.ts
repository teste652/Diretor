// O caminho para a IA montar uma cena em recorte de papel: vai junto do pedido quando o estilo "Animação Nutshell" está
// escolhido (styleRequest, src/core/videoStyle.ts). Fica aqui, e não no estilo guardado, para melhorar com o Diretor.

import { LOOK_LABEL } from './figureCast';
import { figureArt, figureDef, figureTints, TINT_LABEL } from './figures';
import { PLACES, SCENES } from './figureScenes';

export const SCENE_HELP = SCENES.map((s) => `${s.id} (${s.label.toLowerCase()}: ${s.hint})`).join('; ');
export const LOOK_HELP = Object.entries(LOOK_LABEL).map(([w, l]) => `${w} (${l})`).join(', ');
export const PLACE_HELP = Object.keys(PLACES).join(', ');

/** As cores de cada lugar, bicho e objeto pronto, tiradas do próprio desenho: a base, a mais clara e a mais escura de cada tinta. */
const toneOf = (hex: string): number => parseInt(hex.slice(1, 3), 16) * 0.3 + parseInt(hex.slice(3, 5), 16) * 0.59 + parseInt(hex.slice(5, 7), 16) * 0.11;
const PALETTE = ['casa', 'sala', 'mesa', 'vaso', 'arvore', 'pedra', 'vaca', 'boi', 'ovelha', 'pomba', 'rio'].map((id) => {
  const art = figureArt(id)!;
  const planes = art.parts.flatMap((q) => q.planes);
  const tints = Object.entries(figureTints(id)).filter(([t]) => !['ceu', 'campo', 'sombra'].includes(t));
  return `${figureDef(id)!.label}: ${tints.map(([t, base]) => {
    const all = planes.filter((p) => p[1] === t).flatMap((p) => [p[3], ...(p[4] ? [p[4]] : [])]).sort((a, b) => toneOf(b) - toneOf(a));
    return `${(t === 'madeira' ? t : (TINT_LABEL[t] ?? t)).toLowerCase()} ${base} (luz ${all[0]}, sombra ${all.at(-1)})`;
  }).join(', ')}`;
}).join('. ');

export const PAPER_GUIDE = `## Como montar uma cena neste estilo (personagens e cenas do próprio Diretor)
O pedido costuma ser assim: o usuário gravou um vídeo lendo ou contando uma história e diz de onde até onde quer a animação e como ela deve ser ("de 'e Jesus subiu ao monte' até 'e os ensinava': ele sentado na pedra, o povo em volta"). Faça nesta ordem:
1. Ache o trecho. Se ele apontou com palavras, chame get_speech com comeca e termina: "trecho" já traz at, duration e speech para o addScene. Confira em "dito" se é esse pedaço. Se ele só disse o assunto ("quando eu falo do povo"), chame get_speech sem eles e pegue as frases inteiras em que ele fala daquilo. Se ele disse os segundos, use os dele. Não corte nem mude a fala: a cena entra por cima do vídeo e a voz dele continua tocando.
2. Junte as duas coisas: o que ele DESCREVEU e o que ele FALA no trecho. A descrição manda: quem aparece, onde, o que faz, o clima. O que ela não disser sai da fala. Não invente acontecimento nem troque o que o texto lido conta; se a descrição e a fala se contradisserem num ponto que muda a cena, siga a descrição e avise em uma frase. Só pergunte se faltar algo sem o qual não dá para montar.
3. Divida em mais de uma cena quando o trecho passar de uns 12 s ou a história mudar de lugar ou de acontecimento: a troca cai no começo de uma frase, cada cena fica pelo menos 3 s, e cada gesto importante acontece quando ele é falado (o começo dele está nos "trechos" do get_speech). Um trecho só, curto: uma cena só.
4. Comece por uma cena pronta (addScene), se alguma servir: ela já vem com o enquadramento certo para o formato do vídeo, as pessoas no lugar e todos se mexendo. Troque o principal (main, mainColors), o lugar (place) e depois acrescente, tire ou pinte figuras para contar a história dele. Se nenhuma servir, monte com addFigure, do fundo para a frente. Com "inside":<id da cena>, a figura nova entra no tempo da cena, embaixo da textura de papel e no lugar certo (quem tem os pés mais embaixo fica na frente); para mandar, use "behind":<id> (atrás dessa), "over":<id> (logo na frente dessa: o vaso em cima da mesa) ou "front":true.
5. Passe em speech os pedaços com voz, contados do começo da cena: os gestos do principal acompanham a voz e param na pausa.
6. Leia os "warnings" da resposta (rosto tapado, mão encostando em alguém, figuras mexendo iguais) e corrija todos. Depois olhe as imagens dos instantes que o aviso de conferência indica (preview_visual_edit antes de propor; gestos no ponto mais alto e no mais baixo). Compare com a imagem de referência do estilo: o traço, os cantos, a luz e as cores têm de parecer da mesma mão. Só então diga que está pronto.
Para outras cenas do mesmo vídeo, mantenha as cores e a roupa de cada personagem (o mesmo main e mainColors) e mude o lugar, quem está em volta ou o tamanho: duas cenas seguidas iguais cansam.

Personagens novos, sempre no mesmo traço: monte com addFigure "pessoa-<palavras>" e mude só as palavras e "colors". Não desenhe gente com addDrawing: o rosto, o cabelo e a luz sairiam diferentes. Escolha a roupa por quem a pessoa é (época da Bíblia; fontes em docs/roupas-da-epoca.md):
- Homem do povo: pessoa-pano-barba-simples-faixas, pessoa-aparado-barba-simples, pessoa-cacheado-barba-faixas. Trabalhador (pescador, pastor, servo): túnica no joelho, com "curta"; pescador leva rede, pastor leva cajado e pano na cabeça.
- Mulher: véu sempre, túnica comprida e cor mais viva: pessoa-veu-longa-fino-simples-faixas; com jarro ou cesto. Velha: cabelo #e9e0d4.
- A ponta do cinto caindo na frente (palavra "ponta") é só de Jesus. Nos outros, o cinto fica só na cintura.
- Patriarcas (Abraão, Jacó, José): roupa colorida, com listras e franja: pessoa-pano-barbao-listras-franja-longa-cajado. João Batista: o "joaoBatista" pronto (roupa de pelos de camelo com cinto de couro, Mateus 3:4). Elias vestia o mesmo (2 Reis 1:8): pessoa-longo-barbao-curta-simples-pelos-cajado, roupa #b98a55 e couro #5a2a10. Outro profeta: pessoa-longo-barbao-simples-cajado.
- Mestre da lei e fariseu: túnica comprida com xale, rolo na mão. Sacerdote: linho branco, turbante e cinto colorido. Sumo sacerdote: pessoa-turbante-barbao-longa-efode, manto azul (#2f6fb0).
- Rei e rico: roupa comprida e manto roxo ou vinho; coroa só para rei. Soldado: pessoa-capacete-curta-simples-malha-lanca-escudo; centurião: capacete com crista, sem lança.
- Jesus: o "jesus" pronto (túnica clara e manto vermelho), igual em todos os vídeos.
- Para ninguém sair igual numa cena, mude pelo menos duas coisas entre vizinhos: cabeça, barba, cor da roupa, pele ou porte. Pele: #fc7233, #d5692f, #c65f2a, #a34d22. Cabelo: #792a1c, #3a1a10, #4a3a32, #e9e0d4 (idoso).
- Confira o personagem novo de perto antes de propor: o rosto, a beirada escura e as linhas têm de parecer do mesmo desenho que o "homem" de fábrica.

Para compor sem addScene (px a partir do meio; num quadro de 1080 no lado menor, y é onde ficam os pés):
- Deitado (1920x1080): quem está ao fundo, de pé: scale 0,5 e y 215 a 250; o principal: scale 0,75 a 0,95 e y 380 a 510, num dos terços (x −270 a −360), virado para quem ouve; sentados: scale 0,56 e y 385 a 440; de costas, no primeiro plano, cortados pela borda de baixo: scale 0,72 e y 580 a 650. Em pé (1080x1920): o principal com scale 0,76 a 0,95, x −150 a −270 e y 560 a 660.
- Entre duas pessoas do mesmo tamanho, uns 400 px vezes o scale no x. A mão aberta do principal chega a 450 px vezes o scale para o lado em que ele olha: deixe esse espaço livre.
- A cor forte é só do principal. Nos outros, tons de terra apagados: #d99a4e #7f9c6a #c7785a #8f86b0 #e0bd7c #6f9fa3, com véu e pano #f1dfc2 ou #e3c79a e couro #7a3412.
- Lugares e objetos prontos: fundo "campo" ou "sala" (dentro de casa); casa, arvore, mato, pedra, nuvem; mesa, banco, vaso, paes, lamparina; ovelha, ovelha2, ovelhaDeitada, vaca, boi; pomba, pombaLuz; rio, agua, batismo; ceu, ceuAberto, ceuVoz. Use estes antes de desenhar. Dentro de casa, a sombra no chão é marrom (colors.sombra #7a3c12).
- Rio e gente na água: nunca desenhe água com addDrawing. Ponha "rio" (a margem e a água de trás), depois as pessoas, depois "agua" com o MESMO x, y e scale do rio: ela passa na frente e cobre da cintura para baixo. O y dos dois é a linha da água; os pés de cada pessoa ficam em y + 430 vezes o scale dela, e assim ela sai da água pela cintura. moveFigure "correr" nos dois (com seed diferente) faz a água se mexer.
- Batismo de Jesus: três cenas prontas, na ordem da história. "batismo" (Jesus entra no rio, João segura ele pelas costas, deita na água e levanta): de 4 a 8 s, na figura "batismo" dela, moveFigure "entrar" e "batizar" aceitam from e to, para cada coisa cair na palavra certa. "ceuAberto" (as nuvens se partem, a luz desce, Jesus e João olham, a pomba de luz entra por cima do quadro, desce, entra em Jesus como um espírito e o corpo dele brilha): a fresta abre no primeiro segundo e meio, a pomba chega em 60% da cena e o resto é o brilho; menos de 5 s fica corrido. "vozDoCeu" (as nuvens se juntam até não sobrar céu e clareiam por dentro): passe em speech a lista "palavras" do trecho do get_speech, e cada palavra acende a nuvem. Se Jesus já está na água na cena de antes, tire o "entrar" (moveFigure move null com tag "entrar") e comece o "batizar" em 0.
- Céu, nuvem que se abre e luz: use "ceuAberto" (moveFigure "abrir"), "ceuVoz" ("juntar" e "brilhar") e "ceu" (só o fundo). Para alguém olhar para cima: moveFigure "olhar". Na figura "batismo", moveFigure "iluminar" faz a luz entrar em Jesus e o corpo dele brilhar.
- Pomba: sempre a figura "pomba" (nunca desenhe uma), com moveFigure "voar", que bate as asas no lugar. Ela nasce virada para a direita ("flip":true vira). Para atravessar ou descer, ponha keyframes de x e y no grupo dela (valem como deslocamento a partir do lugar em que ela entrou), uns 300 a 450 px por segundo, com uma curva leve no y. Numa cena, scale 0,6 a 0,9: bem menor que uma pessoa. Não passa na frente de rosto: use "behind":<id> para ela passar por trás. Só fica grande (scale 2 a 3) numa cena em que ela é o assunto. O Espírito Santo é a "pombaLuz" (quase branca), com shadow dourada no grupo dela, como na cena "ceuAberto"; a pomba comum (a de Noé, a do templo) é a "pomba".
- O que o Diretor não tem pronto (barco, poço, altar, muralha, outro bicho), desenhe com addDrawing e "paper":true: o Diretor arredonda os cantos, tira o contorno e põe a sombra da beirada, e o y passa a ser o do chão, como o dos pés. Some "ground":true para a sombra no chão (menos no que está na água ou pendurado) e "inside":<cena>. No SVG: só formas de linhas retas e longas (M, L, Z), poucos lados por peça, nada de círculo liso nem curva. Cada peça em três planos, nesta ordem e com estes ids: "casco" (a peça inteira, na cor base), "casco-luz" (uma faixa clara em cima ou à esquerda) e "casco-sombra" (embaixo ou à direita), sem passar da peça inteira. Um id diferente para cada peça, do fundo para a frente. Uma peça grande e firme vale mais que dez detalhes.
- Cores de cada coisa, para o que você desenhar combinar: ${PALETTE}. Madeira, barro e pedra de qualquer objeto novo usam estas.
Ao responder, diga em uma ou duas frases em que trecho a cena entrou e o que ela mostra.`;
