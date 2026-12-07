# Plano

## Fase 1 — Editor funcional com Claude Desktop (este PR)

Pronto:

- Importar MP4 local, aparar início e fim, título, faixa de legendas manuais (texto, início, fim, estilo).
- Posição, escala e opacidade com keyframes editáveis, grupos de animação com duração, suavização básica (linear, acelerar, desacelerar, suave, segurar).
- Desfazer/refazer, salvar/abrir (`.diretor.json`), exportar MP4 com áudio.
- Prévia e exportação pelo mesmo compositor (verificado por comparação de quadros).
- Camada única de operações para interface e MCP; validação de alvo, parâmetros, intervalo e revisão.
- Propostas em etapas, mostradas como rascunho uma por vez; ajuste manual vai para o rascunho; gravação só após aceitar; cada etapa aceita é desfeita separadamente.
- Rascunho desatualizado (projeto ou seleção mudaram) com “Refazer com contexto atual”; chamadas repetidas idempotentes (`requestId`).
- Modo econômico ligado por padrão, com teto de contexto e autorização para pedidos maiores. Depois da Fase 1, a pedido do usuário: o botão liga e desliga com um clique, os números em KB saíram da tela, o teto (6 KB) só vale com o modo ligado (desligado, a IA vê o projeto todo sem pedir licença) e trocar o modo desfaz um pedido ou uma recusa pendente. Um teto salvo por uma versão antiga é ignorado.

Decisões:

- Keyframes ficam em segundos relativos ao início do clipe: mover o clipe leva a animação junto.
- Presets (`animate`) viram keyframes comuns ao entrar no rascunho, então tudo o que o Claude faz é editável à mão.
- Seleção: selecionar o próprio alvo do rascunho (ou nada) não o desatualiza; selecionar outro clipe, sim. Assim dá para ajustar o rascunho sem perdê-lo.
- Uma proposta aberta por vez (ativa ou desatualizada). Uma nova só entra se a anterior foi decidida ou com `replaces`, e `appendTo` não reabre uma proposta concluída enquanto outra espera o usuário.
- O Claude nunca é orientado a refazer por conta própria: `get_proposal` e uma tentativa de `appendTo` numa proposta desatualizada dizem para esperar o pedido de “refazer”; numa descartada, para não propor de novo sem o usuário pedir.
- Notas do usuário vão para a chamada que o Claude ainda está lendo: se ele cancela a espera (botão parar), o cancelamento atravessa servidor MCP → ponte → editor, e uma espera abandonada é substituída pela mais nova.
- Mesmo `requestId` com o mesmo conteúdo devolve a proposta existente; com conteúdo diferente, é recusado (`request_id_conflict`), para nunca misturar dois pedidos.
- Com rascunho aberto, Ctrl+Z/Ctrl+Y valem só para os ajustes manuais do rascunho; o histórico do projeto fica intacto até aceitar ou descartar.
- Aparar: animações que tocam as duas bordas são reescaladas; as presas ao fim acompanham o fim; as demais acompanham o conteúdo. Pontos que saem do clipe viram um ponto na borda com o valor que a própria animação tinha naquele instante (uma animação nunca herda o valor de outra). Aparar o início de um vídeo mantém o clipe no lugar e puxa os vídeos seguintes da faixa.
- Presets nunca sobrescrevem o valor de repouso de uma propriedade, e cada um só substitui pontos do próprio grupo.
- Ao abrir um projeto, a revisão só cresce, para uma proposta antiga nunca valer no projeto novo.
- Importar mídia, faixas, nome e formato do projeto são sempre do usuário: mesmo com “Ajustar na linha do tempo” ligado, vão para o projeto, nunca para a etapa do Claude.
- Exportação grava num temporário na mesma pasta (`.diretor-….part`, com o formato passado explícito ao ffmpeg) e troca pelo destino só no fim; cancelar, fechar ou cair nunca apagam um arquivo que já existia. O ffmpeg é encerrado de verdade (entrada fechada e, se preciso, SIGKILL). No Windows, um destino aberto num player ou lido pelo antivírus recusa a troca: o editor tenta de novo por ~4 s e depois salva como “nome (1).mp4”, com aviso, em vez de perder o vídeo pronto. Cancelar, fechar ou cair durante essas tentativas cancela como em qualquer outro momento (o destino não muda; uma troca já feita é atômica e fica feita).
- fps NTSC (23,976, 29,97, 59,94) é guardado exato (24000/1001…) e passado ao ffmpeg como fração, para a exportação não escorregar um quadro a cada ~42 s.

Limitação conhecida: dois presets na mesma propriedade (ex.: `popOut` e depois `slowZoom`, ambos na escala) dividem a mesma lista de pontos; nada se perde e tudo é editável, mas o resultado pode precisar de ajuste à mão.

## Pensado para o que vem depois

- **Máscaras (ex.: quadrado de cantos arredondados que se move do frame X ao Y):** o modelo de propriedades é um registro (`src/core/properties.ts`). Uma máscara entra como novas propriedades animáveis (`mask.x`, `mask.y`, `mask.w`, `mask.h`, `mask.radius`) e um passo de recorte no compositor. Operações, validação, painel, rascunho e MCP já são genéricos.
- **Imagens como camada** (fundos): novo `kind` de clipe com o mesmo transform.

## Fase 2 — Perspectiva e Codex como reserva

- Camada de imagem; rotação X/Y e perspectiva no registro de propriedades; compositor com transformação 3D (WebGL ou matriz projetiva no canvas), usado igual na prévia e na exportação.
- Seletor Claude/Codex (um ativo por vez), mesmo servidor MCP. Resumo curto para retomada: seleção, última etapa aceita e rascunhos pendentes (a sessão já guarda esses dados por proposta).

## Fase 3 — Painel dentro do chat

- MCP Apps num cliente compatível: prévia do trecho, estado da proposta e controles de revisão sincronizados com o editor. Confirmar na documentação oficial o suporte a ferramentas locais, interface interativa e acesso à prévia antes de começar.
- Depois: legendas automáticas e biblioteca de transições.

## Roteiro do editor completo (dezembro de 2026)

Pedido do usuário em 06/12/2026: transformar o Diretor num editor completo, com foco em motion graphics e 3D, em telas separadas como as páginas do DaVinci Resolve. O roteiro com o que existe, o que falta e o porquê de cada etapa está no documento “Diretor: roteiro para o editor completo” (https://claude.ai/artifact/Czv566tJZv63x9B2W8UTQy). Ordem:

1. Modelo da IA visível no chat (modelo e raciocínio, e o modelo que respondeu). **Feita** (PR #10).
2. Tela de download (yt-dlp), a primeira tela separada. **Feita** (PR #11).
3. Prévia leve: proxies 540p, prévia em resolução reduzida, compositor WebGL e cache de render em disco, pensada para um notebook com Core i5-1235U, Iris Xe, 8 GB de RAM e SSD de 256 GB. **Feita.** Primeira parte (PR #13): proxies 540p em segundo plano (Quick Sync com volta ao x264, um de cada vez, prioridade baixa, teto de 10 GB), qualidade da prévia tocando (Automática, Cheia, 1/2, 1/4) e medidor de quadros por segundo. **Tela Exportar feita**: formatos prontos e personalizado, qualidade por taxa de bits, Quick Sync com volta ao x264, volume −14 LUFS em duas passadas, fila, estimativas que aprendem a velocidade do computador, áreas seguras do TikTok, Reels e Shorts com o botão que move os textos (a legenda ganhou Posição Y), nunca substituir arquivo e a ferramenta `export_video` para o chat (PR #14). **Compositor WebGL e cache de render feitos** (este PR): a prévia tocando compõe pela placa de vídeo (vídeo direto para textura; texto desenhado uma vez numa imagem guardada e só movido depois); parada, continua no mesmo caminho da exportação. Trechos pesados (custo estimado pela decodificação de vídeo, vídeos sobrepostos e sombras, ou onde a prévia não acompanhou mesmo na qualidade mais leve) ficam laranja na régua com o botão Renderizar; o trecho vira um MP4 de 960 px no lado maior, com som, feito pela própria exportação a partir dos proxies, na pasta dos proxies (teto de 10 GB junto); a chave é o conteúdo do trecho, então mudar algo dentro dele volta ao laranja e desfazer volta ao verde. Tocando, a prévia mostra o arquivo pronto dentro do trecho verde e volta a compor depois dele. A exportação nunca usa o cache.
4. Áudio: forma de onda, motor de áudio, Voz recomendada e cortar respirações com sobreposição curta nas emendas (padrão de 60 ms), também pelo Claude. Retoma as entregas 3, 5, 6, 7 e 8 do design de 19/11. Em cinco partes: (1) tela Áudio com a forma de onda, o medidor LUFS e o mixer, **feita** (este PR); (2) motor de áudio (um mixer em TypeScript para a prévia e a exportação, volume em dB até +12), **feito**; (3) Voz recomendada, **feita**; (4) cortar respirações e pausas com sobreposição de 60 ms, revisão e Claude, **feito**; (5) faixa de música e abaixar a música quando a pessoa fala, **feito**.
   - Parte 2: o som de cada vídeo é decodificado uma vez (PCM 48 kHz estéreo, `audio-cache/<chave>.pcm`, ~0,7 GB por hora, teto de 10 GB, na mesma passada da forma de onda). `src/core/audio/plan.ts` compila o projeto num plano (pedaços em amostras, volume em dB animável, fades do pedaço, ganho da faixa e do Geral, som cruzado nas emendas com as sobras do arquivo, rampa de 3 ms nas bordas com silêncio, e nenhuma rampa quando o pedaço continua o mesmo arquivo no ponto exato) e `mix.ts` soma sem estado, com corte suave acima de −1 dBFS. A prévia mistura pedaços de 100 ms e agenda no AudioContext a 48 kHz (o relógio passa a ser o som; os vídeos acompanham calados, acelerando ou freando até 8%); a exportação mistura no processo principal num FLAC temporário que o ffmpeg junta à imagem (o grafo por pedaço e o teto de arquivos da linha de comando saíram). Volume antigo (0 a 1) vira dB ao abrir. A faixa tem `gainDb`/`muted`; o projeto, `audio.masterDb` e `audio.crossfadeMs` (padrão 60). Decisão: o worklet/Worker do plano original ficou para depois; o agendamento no próprio renderer é o “fallback” da pesquisa e bastou (0 falhas no teste).
   - Parte 3: a cadeia (`src/core/audio/voice.ts`: passa-alta 80 Hz, afftdn leve ou forte, acompressor com makeup, deesser, equalizador de presença em 3 kHz) roda uma vez por vídeo sobre o PCM inteiro (em vez de blocos de 30 s: mais simples e sem emendas; ~60-90× o tempo real) e grava `<chave>-<cadeia>.pcm` ao lado. O atraso da cadeia (o afftdn atrasa 1200 amostras no ffmpeg 7; pode mudar no 6.1 do Windows) é medido com um ruído de teste e descontado (apad + atrim). A prévia toca o original até o processado ficar pronto; a exportação e o medidor esperam. Sem o arnndn (não precisa de modelo no instalador).
   - Parte 4: análise só por sinal (`src/core/audio/breaths.ts`, sem o Silero/ONNX da pesquisa para não crescer o instalador): 16 kHz, quadros de 10 ms com nível, periodicidade e centro do espectro; referências locais de ±5 s; vãos entre falas de 150 ms ou mais; respiração pelos critérios da pesquisa (duração, 10 dB abaixo da fala, sem tom, espectro médio, silêncio antes) com a pontuação dela; pausa = vão de 400 ms ou mais sem respiração. Corte = o vão menos 40 ms depois da fala e 30 ms antes da próxima, na grade dos quadros (`breathCuts.ts`); a emenda usa o som cruzado do motor (60 ms). Resultado guardado em `audio-cache/<chave>.marcas-1.json`. A revisão é da interface (não vai para o projeto). O Claude usa `find_breaths` e propõe `removeRanges`. Falta: avaliar em fala real em português (a pesquisa pede 20 a 30 min rotulados) e o modo “abaixar em vez de cortar”.
   - Parte 1: a forma de onda sai de uma passada do ffmpeg por vídeo (48 kHz estéreo, o mesmo som da exportação), em segundo plano e com prioridade baixa, guardada como pares mínimo/máximo a cada 128 amostras em `audio-cache/` (cerca de 2,7 MB por hora). O medidor usa a mesma medida do −14 LUFS da exportação, refeita um pouco depois de cada mudança. O PCM completo para o motor de áudio entra na parte 2.
5. Cor: tela Cor com correção por clipe, rodas, curvas, LUTs e medidores (`docs/pesquisa/bloco-1/cor.md`). **Feita** (este PR). Tela Cor (Shift+4), pelo desenho C: Antes e Depois lado a lado do mesmo quadro (com um rascunho do Claude aberto, o Antes é o projeto sem o rascunho), Básico (temperatura, tom, exposição, contraste, realces, sombras, saturação, vibração), rodas de sombras, meios-tons e luzes com a luz de cada uma, curvas (geral, vermelho, verde e azul, até 8 pontos), looks prontos (Cinema, Quente, Frio, Preto e branco, Vintage, Vivo, Natural) e importar .cube com intensidade, medidores (forma de onda, vetorscópio com a linha da pele, histograma), e a faixa dos clipes com copiar, colar, pôr em todos e sem cor. Na tela Editar, o clipe mostra um resumo da cor e o botão para a tela Cor. O Claude usa a operação `setColor` (look, ajustes absolutos ou relativos, curvas, `clipIds: "all"`), sempre em rascunho.
   - Motor: `src/core/color/grade.ts` é a referência em TypeScript; `src/renderer/colorShader.ts` faz as mesmas contas em GLSL, na mesma ordem: temperatura, tom e exposição como ganho por canal em luz linear; contraste em S em torno de 0,45; realces e sombras pela luminância; rodas lift/gamma/gain (a cor do disco em Cb/Cr); vibração e saturação que guardam a luminância; curvas monótonas (Fritsch–Carlson); e o look como LUT 3D 33³ (os prontos são receitas assadas na mesma LUT; o .cube importado é reamostrado para 33³ e guardado no projeto, em base64, ~140 KB cada) misturada pela intensidade. Os controles são propriedades animáveis do clipe (pontos-chave, MCP e rascunho funcionam igual às outras); curvas e look ficam em `clip.color`.
   - Um caminho de cor só: parada e exportação passam pelo `ColorPass` (um canvas WebGL fora da tela; sem placa, a conta em TypeScript, nunca sem cor); tocando, o compositor WebGL usa o mesmo shader direto na textura do vídeo. A chave do cache de render inclui a cor. O e2e compara placa × processador, compositor × quadro parado e prévia × MP4.
   - Decisões: LUT 2D empacotada (WebGL1, sem textura 3D) com interpolação manual entre fatias; vídeo HDR/log não é tratado (entra como sRGB, como o resto do app); sem nodes nem máscaras de cor (as máscaras vêm na etapa 8).
6. Transições: básicas, premium (shutter, desfoque) e overlays.
7. 3D e motion graphics sem nodes: camadas 3D, câmera, texto e legendas 3D, curvas (three.js no compositor WebGL).
8. Tracking e máscaras.

Telas: Mídia e Baixar, Editar, Áudio, Cor, Motion 3D e Exportar, com o mesmo projeto, linha do tempo e chat em todas. O que é rápido continua à mão na tela Editar (o usuário pediu, em novembro, para não ter de trocar de modo).

## Estado e como retomar

- Fase 1 implementada, revisada a fundo e testada automaticamente no Linux (unitários, MCP real, exportação, e2e no Electron com xvfb) e no Windows pelo GitHub Actions.
- Falta verificar à mão no Windows e com o Claude Desktop real (ver `docs/ROTEIRO-DE-TESTE.md`).
- Instalador: `npm run dist` (electron-builder, NSIS por usuário). O CI gera, instala e testa a cada mudança e publica na `main` em https://github.com/teste652/Diretor/releases/download/teste/Diretor-Setup.exe. O botão “Conectar” no painel do Claude grava a configuração do Claude Desktop na pasta que cada versão dele lê (Claude-Data no Claude Desktop 4, MSIX mais antigo e instalação clássica). Instalar por cima nunca fecha o editor à força nem um Diretor de outra pasta, e desinstalar tira o Diretor da configuração do Claude Desktop (pedindo antes para fechar o Claude).
- Próximo passo: rodar o roteiro no Windows com o instalador, corrigir o que aparecer e começar as máscaras/imagens.
