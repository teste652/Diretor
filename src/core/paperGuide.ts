// O caminho para a IA montar uma cena em recorte de papel: vai junto do pedido quando o estilo "Recorte de papel" está
// escolhido (styleRequest, src/core/videoStyle.ts). Fica aqui, e não no estilo guardado, para melhorar com o Diretor.

import { LOOK_LABEL } from './figureCast';
import { PLACES, SCENES } from './figureScenes';

export const SCENE_HELP = SCENES.map((s) => `${s.id} (${s.label.toLowerCase()}: ${s.hint})`).join('; ');
export const LOOK_HELP = Object.entries(LOOK_LABEL).map(([w, l]) => `${w} (${l})`).join(', ');
export const PLACE_HELP = Object.keys(PLACES).join(', ');

export const PAPER_GUIDE = `## Como montar uma cena neste estilo (personagens e cenas do próprio Diretor)
O pedido costuma ser assim: o usuário gravou um vídeo falando e diz que parte quer ver ilustrada ("quando eu falo de Jesus no meio do povo"). Faça nesta ordem:
1. Ache o trecho. Chame get_speech (sem media) e pegue a frase inteira, ou as frases, em que ele fala daquilo: a cena começa no começo da primeira (at) e vai até o fim da última (duration). Se ele disse os segundos, use os dele. Não corte nem mude a fala: a cena entra por cima do vídeo e a voz dele continua tocando.
2. Decida o que se vê, pela fala: quem aparece, o que está fazendo, onde e quem está em volta. Mostre o que ele diz, sem inventar outro acontecimento. Só pergunte se faltar algo que muda a cena.
3. Comece por uma cena pronta (addScene), se alguma servir: ela já vem com o enquadramento certo para o formato do vídeo, as pessoas no lugar e todos se mexendo. Troque o principal (main, mainColors), o lugar (place) e depois acrescente, tire ou pinte figuras para contar a história dele. Se nenhuma servir, monte com addFigure, do fundo para a frente.
4. Em speech, passe as frases do get_speech que caem dentro da cena, contadas a partir do começo dela: os gestos do principal acompanham a voz e param na pausa.
5. Leia os "warnings" da resposta (rosto tapado, mão encostando em alguém, figuras mexendo iguais) e corrija todos. Depois olhe as imagens dos instantes que o aviso de conferência indica (preview_visual_edit antes de propor; gestos no ponto mais alto e no mais baixo), e só então diga que está pronto.
Para outras cenas do mesmo vídeo, mantenha as cores e a roupa de cada personagem (o mesmo main e mainColors) e mude o lugar, quem está em volta ou o tamanho: duas cenas seguidas iguais cansam.

Personagens novos, sempre no mesmo traço: monte com addFigure "pessoa-<palavras>" e mude só as palavras e "colors". Não desenhe gente com addDrawing: o rosto, o cabelo e a luz sairiam diferentes. Escolha a roupa por quem a pessoa é (época da Bíblia; fontes em docs/roupas-da-epoca.md):
- Homem do povo: pessoa-pano-barba-simples-faixas, pessoa-aparado-barba-simples, pessoa-cacheado-barba-faixas. Trabalhador (pescador, pastor, servo): túnica no joelho, com "curta"; pescador leva rede, pastor leva cajado e pano na cabeça.
- Mulher: véu sempre, túnica comprida e cor mais viva: pessoa-veu-longa-fino-simples-faixas; com jarro ou cesto. Velha: cabelo #e9e0d4.
- Patriarcas (Abraão, Jacó, José): roupa colorida, com listras e franja: pessoa-pano-barbao-listras-franja-longa-cajado. Profeta: pessoa-longo-barbao-simples-cajado, cor de pelo de camelo (#b98a55).
- Mestre da lei e fariseu: túnica comprida com xale, rolo na mão. Sacerdote: linho branco, turbante e cinto colorido. Sumo sacerdote: pessoa-turbante-barbao-longa-efode, manto azul (#2f6fb0).
- Rei e rico: roupa comprida e manto roxo ou vinho; coroa só para rei. Soldado: pessoa-capacete-curta-simples-malha-lanca-escudo; centurião: capacete com crista, sem lança.
- Jesus: o "jesus" pronto (túnica clara e manto vermelho), igual em todos os vídeos.
- Para ninguém sair igual numa cena, mude pelo menos duas coisas entre vizinhos: cabeça, barba, cor da roupa, pele ou porte. Pele: #fc7233, #d5692f, #c65f2a, #a34d22. Cabelo: #792a1c, #3a1a10, #4a3a32, #e9e0d4 (idoso).
- Confira o personagem novo de perto antes de propor: o rosto, a beirada escura e as linhas têm de parecer do mesmo desenho que o "homem" de fábrica.

Para compor sem addScene (px a partir do meio; num quadro de 1080 no lado menor, y é onde ficam os pés):
- Deitado (1920x1080): quem está ao fundo, de pé: scale 0,5 e y 215 a 250; o principal: scale 0,75 a 0,95 e y 380 a 510, num dos terços (x −270 a −360), virado para quem ouve; sentados: scale 0,56 e y 385 a 440; de costas, no primeiro plano, cortados pela borda de baixo: scale 0,72 e y 580 a 650. Em pé (1080x1920): o principal com scale 0,76 a 0,95, x −150 a −270 e y 560 a 660.
- Entre duas pessoas do mesmo tamanho, uns 400 px vezes o scale no x. A mão aberta do principal chega a 450 px vezes o scale para o lado em que ele olha: deixe esse espaço livre.
- A cor forte é só do principal. Nos outros, tons de terra apagados: #d99a4e #7f9c6a #c7785a #8f86b0 #e0bd7c #6f9fa3, com véu e pano #f1dfc2 ou #e3c79a e couro #7a3412.
- Lugares e objetos prontos: fundo "campo" ou "sala" (dentro de casa); casa, arvore, mato, pedra, nuvem; mesa, banco, vaso, paes, lamparina; ovelha, ovelha2, ovelhaDeitada, vaca, boi. Use estes antes de desenhar. Dentro de casa, a sombra no chão é marrom (colors.sombra #7a3c12).
- O que o Diretor não tem pronto (barco, poço, altar, outro bicho), desenhe com addDrawing (SVG): poucas linhas longas, nenhum canto pontudo (sempre canto de quadrado arredondado, 3 a 8 px), sem contorno, três tons de cada cor (claro em cima e à esquerda, sombra à direita e embaixo) e uma sombra chapada no chão. Ponha dentro do grupo da cena (updateClip set parentId) e atrás de quem está na frente.
Ao responder, diga em uma ou duas frases em que trecho a cena entrou e o que ela mostra.`;
