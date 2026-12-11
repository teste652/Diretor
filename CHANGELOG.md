# Histórico de alterações

Este arquivo registra mudanças para quem usa o Diretor e para continuar o trabalho entre o computador e o cloud. O histórico de commits e os pull requests do GitHub guardam os detalhes de cada entrega.

## Ainda não publicado

- **Roteiro em quadros antes de montar.** Ao pedir um vídeo novo (showreel, vinheta, anúncio...), a IA primeiro mostra o plano no chat como uma faixa de quadros, cada um do tamanho do seu trecho, com miniatura (da mídia usada, ou um quadro desenhado com o texto), tempo e descrição. Clique num quadro para mudar o nome, o que acontece, o texto na tela, o movimento, o ritmo e a duração (os seguintes andam junto), trocar de ordem, tirar ou pôr um trecho. Trecho com mais de 5 s sem movimento fica marcado (regra dos 3 a 5 s). **Aprovar e montar** manda o roteiro final para a IA, que monta seguindo ele; **Pedir outro roteiro** pede outro com a sua observação. O botão **Roteiro antes** liga e desliga (fica guardado). Depois de montado, os quadros mostram o vídeo de verdade.
- **Ajuste por trecho.** Marque um pedaço na linha do tempo (I e O, Shift+arrastar na régua, ou clique num trecho do roteiro) e o chat mostra pedidos rápidos para a IA mexer só ali: **Mais energia**, **Mais calmo**, **Tirar o parado**, **Mais texto** e **Mais impacto**. Cada um vira uma receita concreta (ex.: mais energia = cortes de 1 a 2 s, batida nos cortes, textos com mola, zoom leve no que ficou parado). Com **Só neste trecho** ligado, o que você escreve na caixa também vale só para o pedaço marcado.
- **Completar pedido antes da IA criar um vídeo.** Quando você pede ao chat um vídeo novo ("cria um vídeo parecido com o da Mídia", "faz uma vinheta"...) e o pedido deixa lacunas, o Diretor mostra um resumo antes de enviar: o que ele deduziu do seu texto, do projeto e da Mídia (referência pelo nome do arquivo, formato, duração, tema, o que evitar, cor, quantidade de textos e efeitos em números, conferência no fim) e no máximo 3 perguntas sobre o que é ambíguo, com a opção recomendada já marcada (ex.: "imagens cinematográficas" junto com "só use vídeo"; o que vai escrito nas legendas). Cada item é editável. **Enviar com este resumo** manda o pedido e o resumo, e a IA segue o resumo à risca; **Enviar como escrevi** manda só o texto. Edições pontuais ("anima o título", "corta as respirações") seguem direto. O botão **Completar pedido**, ao lado de Modo econômico, liga e desliga.
  - **Biblioteca de estilos:** modelos de edição que você liga com um clique no resumo e que entram em todo vídeo novo. Vêm prontos **Dinâmico** (algo diferente na tela a cada 3 a 5 s, alternando texto, corte, transição, zoom, motion e som), **Showreel** (cortes rápidos, antes e depois, tipografia grande e fechamento com logo) e **Logo com máscara** (motion graphics com máscaras de fundo e animação do logo). Dinâmico e Logo com máscara vêm ligados. Mude os textos no resumo e clique em **Salvar como estilo…** para criar um estilo seu; o × apaga um estilo seu.
- **IA com motion design de verdade.** Ferramentas novas para a IA (e para quem edita): texto numa linha só (letreiros), espaço entre letras, altura da linha, brilho neon, título de duas cores (palavras destacadas), formas com degradê, contorno, vazadas e desfoque (luzes suaves no fundo). Animações novas: **Correr** ←→↑↓ (letreiro sem parar), **Atravessar** ↑↓ e **Piscar**. Modelos novos na galeria do Título: **Palavra por palavra** (tipografia cinética) e **Letreiro** (fileiras ou colunas de texto correndo em sentidos opostos). A IA recebeu uma receita de motion design (camadas, paleta, ritmo, entradas escalonadas) e a referência visual aceita até 4 quadros e 60 camadas.
- **Player da prévia com os botões no meio:** tocar/pausar fica no centro, maior, com **voltar 10 s** e **avançar 10 s** dos lados (e início e fim nas pontas). O tempo fica à esquerda e as ferramentas da prévia à direita.
- **A linha do tempo rola sozinha** quando você arrasta até a borda: na seleção com o mouse, no trecho marcado (Shift+arrastar na régua), ao mover um clipe ou ao puxar a borda dele. Quanto mais perto da borda, mais rápido.
- **Clicar numa etapa da proposta da IA** (no modo rascunho, com Aceitar/Descartar) leva a prévia até o trecho dela e escolhe os clipes que ela mexe. Cada etapa mostra onde começa (ex.: 0:40).
- **Tirar da Mídia:** a lixeira no cartão do arquivo tira ele do projeto e da linha do tempo. O arquivo continua no computador, e Ctrl+Z traz de volta. A IA não pode tirar mídia, só você.
- **Velocidade do clipe:** câmera lenta e acelerado em Propriedades, com atalhos de 0,25× a 4× e qualquer valor de 0,1× a 10×. A duração muda junto, o que vem depois anda junto e as legendas de dentro do vídeo acompanham a fala. A prévia, a exportação, a onda do som, as miniaturas, o rastreio, os cortes e o Legendar pela fala usam a mesma conta. O som acompanha sem mudar o tom da voz, e o painel avisa quando ele fica estranho (abaixo de 0,5× ou acima de 2×). A IA também muda a velocidade pelo chat.
- **J, K e L como no Premiere:** L de novo acelera a prévia (2×, 4×, 8×), J toca ao contrário e K para. A velocidade aparece na barra da prévia e funciona também em tela cheia. O projeto e a exportação não mudam.
- **Legendar pela fala:** o botão novo na linha do tempo, ao lado de **+ Legenda**, ouve o som do vídeo com o mesmo Whisper do microfone do chat (no computador, nada é enviado) e cria a faixa de legendas com os tempos certos, em frases curtas que cabem bem no celular. Cada legenda fica comum: clique numa para corrigir o texto ou arraste as bordas. Com um trecho marcado (I e O), só ele é legendado. As legendas que já estavam no trecho dão lugar às novas (o Diretor pergunta antes) e as novas herdam o modelo, o estilo e a altura delas. Tudo entra num passo só: Ctrl+Z desfaz. Trabalhando, o botão mostra o andamento e um clique cancela. Na primeira vez ele baixa o modelo de voz (uns 250 MB, uma vez só).
- **Revisão de usabilidade.** Muitos ajustes para o Diretor ficar mais fácil de descobrir e de usar:
  - **Motion 3D:** clicar numa camada, num campo ou na vista pausa o vídeo (editar tocando mudava o número debaixo do dedo). A lista de camadas tem **Na agulha** e **Todas** (com Todas, ela para de trocar enquanto toca). A barrinha de tempo mostra onde a camada escolhida começa e termina e os pontos de animação dela (clique num para ir até ele). Botão **↺** para zerar posição, giro, tamanho e zoom. Clicar numa camada plana nas vistas Frente, Topo e Lado explica que ela só aparece na vista Câmera.
  - **Botão direito num clipe** abre as ações dele (copiar, recortar, colar, colar efeitos, cortar, congelar, ver os pontos, apagar), cada uma com o atalho ao lado.
  - **Losangos da linha do tempo** dizem o que animam (ex.: "Entrada · Posição Y · 0:01,2").
  - **Som entrando e saindo direto no clipe:** com o clipe de vídeo ou música escolhido, arraste as bolinhas do alto; a rampa mostra quanto dura.
  - **Ímã ao mover clipes:** o clipe encaixa em outro clipe, na agulha ou no zero (segure Alt para soltar o ímã). **Buracos** na faixa Vídeo aparecem em vermelho e fecham com um clique.
  - **Ctrl+D numa legenda** parte também o texto: cada pedaço fica com as palavras do seu tempo.
  - **Transição em todas as emendas** com um botão no painel da transição.
  - **Exportar só o trecho marcado** (I e O na tela Editar) pela chave nova da tela Exportar.
  - **Prévia da mídia com Entrada e Saída** (botões ou I e O): só aquele pedaço vai para a linha do tempo.
  - **Arraste arquivos do Explorer** para a janela: eles entram na mídia e na linha do tempo.
  - **Fontes:** busca no seletor e as fontes instaladas no computador. **Alinhar** texto à esquerda, no centro ou à direita.
  - **Mídia:** busca pelo nome quando há muitos arquivos.
  - **Animar** (as animações prontas) subiu para logo abaixo do estilo no painel. **Seguir objeto** aparece no painel do vídeo.
  - **Chat:** pedidos de exemplo na conversa vazia, conforme o que está escolhido, e o que a IA acaba de mudar pisca na linha do tempo.
  - **Dicas de primeira vez** (uma vez só): o primeiro ponto de animação, a tela Motion 3D e a Voz recomendada. O painel vazio lembra T, F, ? e o botão direito.
  - **Tela Cor toca:** Espaço ou o botão ▶ do Depois toca o clipe escolhido em loop, para julgar a cor em movimento.
  - **Linha do volume na tela Áudio:** com um pedaço escolhido, a linha amarela por cima da onda mostra o volume. Arraste para subir ou descer; clique duplo põe um ponto (com dois pontos, o volume muda com o tempo); clique duplo num ponto o apaga.
  - **Faixa Legendas com a onda da fala** bem clarinha atrás, para acertar o tempo de cada legenda pela voz.
- **Nova conversa** no chat agora apaga a conversa antiga de verdade: some do painel e também do computador (a transcrição que o Claude Code ou o Codex guardavam). No Codex, só os arquivos daquela conversa saem; as conversas de outros lugares ficam.
- A aba do Codex no chat não mostra mais "Reserva".
- A legenda nova (botão Legenda) aparece no meio da tela, como o título. Arraste para outro lugar se quiser.
- Clique duplo num título ou numa legenda da prévia edita o texto ali mesmo. **Enter** aplica, **Shift+Enter** quebra a linha e **Esc** cancela. No campo de texto de Propriedades, Enter também aplica na hora em vez de pular linha.
- A camada escolhida na prévia (título, imagem, forma ou vídeo) ganhou alças: puxe um canto para aumentar ou diminuir em volta do meio, e a bolinha de cima para girar. Enquanto arrasta, o tamanho (em %) ou o giro (em graus) aparece ao lado do mouse; com **Shift** o giro anda de 15 em 15°. Dois cliques num canto voltam ao tamanho original, e na bolinha tiram o giro. Com a animação ligada, o arraste edita o ponto do instante da agulha.
- Girar não precisa mais do 3D: o campo **Giro** fica nas Propriedades da tela Editar (logo depois da Escala) e no Motion 3D da camada plana. É o mesmo Giro Z do 3D, então ligar o 3D depois não muda a imagem. A máscara gira junto com a camada, e a IA também pode inclinar um texto sem ligar o 3D.
- **Salvar quadro como imagem**: o botão da câmera fotográfica na barra da prévia (e o da tela Exportar) salva o quadro da agulha em PNG ou JPG, no tamanho do projeto e com os vídeos originais. Serve para a capa (thumbnail) do vídeo.
- A timeline usa Montserrat, cores por tipo de clipe, miniaturas nos vídeos e contorno mais nítido na seleção. Os keyframes ficam no centro da altura dos clipes animados.
- O botão **+** na miniatura de cada imagem ou vídeo adiciona a mídia à timeline em um clique. O clique na miniatura abre a prévia da mídia.
- O botão de tela cheia na prévia e a tecla **F** ampliam a reprodução. Use a barra de tempo, os botões de salto de 10 segundos ou as setas. **Esc** ou **S** volta ao editor. O atalho para congelar um quadro agora é **Shift+F**.

- A IA do chat agora busca fotos na internet sozinha: peça "põe uma foto de barbearia escura no segundo 3" e ela procura em bancos de imagens gratuitos, baixa para Imagens/Diretor, importa na Mídia e propõe a imagem na linha do tempo. Sem configurar nada, a busca usa o Openverse (imagens de licença aberta, já filtradas para uso comercial e modificação; a IA repassa o crédito quando a licença pede). Com uma chave gratuita do Pexels, colada na nova seção "Fotos para a IA" da tela Mídia e Baixar, as fotos vêm do Pexels (uso livre, sem crédito obrigatório). A chave fica salva só neste computador.
- **Ctrl+(−)** e **Ctrl+(+)** agora dão zoom na linha do tempo, como − e + sozinhos. Antes, o Electron dava zoom na página inteira, encolhendo o editor (a prévia parecia crescer) e guardando esse estado. **Ctrl+0** volta a tela ao tamanho normal, e abrir o Diretor também desfaz um encolhimento que tenha ficado de antes.
- Arraste uma caixa na área vazia da linha do tempo ou use Ctrl/Shift + clique para selecionar vários clipes. Delete e a lixeira apagam os clipes selecionados numa edição que pode ser desfeita.
- Uma linha acompanha o mouse sobre a timeline. Clique na régua, em um clipe ou em uma área vazia para levar a agulha e a prévia até aquela posição.
- Vídeos importados pela biblioteca ficam em Mídia. Clique na miniatura para assistir à fonte e use **Adicionar à linha do tempo** para colocar o vídeo no fim da faixa de vídeo.
- Para pedidos visuais, Claude e Codex usam imagens internas de referência e de verificação para conferir a composição em até três momentos antes de propor os ajustes editáveis.
- Quando você indica um vídeo em Mídia como inspiração, Claude e Codex podem consultar até quatro quadros por vez, inclusive de um vídeo que esteja apenas na biblioteca.
- O botão ao lado dos controles da janela encaixa o Diretor à esquerda. Na janela estreita, o layout mantém a prévia visível e permite alternar entre o chat e Mídia/Propriedades.
- Arraste as divisórias ao lado da prévia para ajustar a largura. Um clique duplo restaura as larguras padrão.
- Os formatos de projeto e exportação, incluindo YouTube, continuam acessíveis em uma janela estreita. As opções que não cabem na prévia ou no modal ficam em uma área rolável.

## 0.1.86 — Curvas de animação

- O painel mostra a curva do trecho que a animação usa. Selecionar o último keyframe mostra e permite editar a curva de chegada em Propriedades, na área de keyframes e na tela Motion 3D.
- Os pedidos de animação por IA podem substituir a curva de uma animação pronta, inclusive com uma curva de Bézier própria. O editor grava a curva nos keyframes que controlam cada trecho.

## 0.1.84 — Chat do Codex e FPS da linha do tempo

- Corrigido o envio de texto na aba Codex em versões que rejeitam a opção `view_image`. O Diretor usa a instalação mais recente encontrada e consulta o catálogo de modelos do Codex local. Se a seleção anterior não estiver no catálogo atual, o painel volta ao padrão.
- Adicionado o seletor de **30 ou 60 FPS** ao lado do zoom da linha do tempo. A taxa escolhida fica salva no projeto e continua valendo quando um vídeo é importado.

## 0.1.82 — Correção do ditado por voz

- Corrigido o carregamento do motor de voz que falhava com `no available backend found` e `Failed to fetch dynamically imported module: blob:file:///...`.
- O carregador usa diretamente os arquivos locais do aplicativo. A política de segurança permite a execução de WebAssembly necessária ao transcritor.
- O ditado usa o processador quando a aceleração WebGPU está indisponível.
- Acrescentado um teste que inicia e executa o motor real, sem baixar o Whisper, para detectar esse problema antes de gerar o instalador.
- [Causa, arquivos alterados, testes e como continuar no cloud](docs/correcoes/2026-12-08-voz.md).
