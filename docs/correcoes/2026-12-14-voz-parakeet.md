# Motor da voz trocado para o Parakeet — 14 de dezembro de 2026

## Para explicar ou continuar no cloud

> O microfone do chat e o Legendar pela fala demoravam e erravam. A causa da demora era o motor: Whisper small (q8) no Transformers.js, dentro da janela, em WebAssembly com **1 thread**. Ele foi trocado pelo **Parakeet TDT 0.6B v3** (NVIDIA, CC-BY-4.0) rodando no processo principal pelo `parakeet-cli.exe` do whisper.cpp (MIT), com vários núcleos. Foi medido no Windows com frases faladas em português antes da troca. Consulte este documento e o CHANGELOG.md antes de continuar.

## Medição (FLEURS pt_br, Windows do CI)

Workflow `.github/workflows/voz-bench.yml` (scripts em `scripts/voz-bench/`): 24 frases do conjunto de teste do FLEURS em português do Brasil (297 s de fala, ~12 s cada) e uma fala longa de 77 s. WER conta acentos e ignora pontuação e maiúsculas. Máquina: AMD EPYC 9V74, 4 vCPU (runner `windows-latest`). Todos os motores na mesma rodada:

| Motor | WER (24 frases) | Espera média por frase | Fala de 77 s |
|---|---|---|---|
| Antigo: Whisper small q8, Transformers.js, WASM 1 thread | 6,9% | 10,8 s (+4,0 s para carregar) | não medido (lento demais) |
| Whisper small q8_0, whisper.cpp (servidor já aquecido) | 6,7% | 4,0 s | 14,5 s, WER 9,8% |
| **Parakeet v3 q8_0, parakeet-cli (escolhido)** | **6,4%** | **2,6 s** (inclui ~0,4 s para abrir o modelo) | **17,3 s, WER 6,6%** |
| Parakeet v3 q4_k | 5,3% | 1,6 s | 10,8 s, WER 9,8% |
| Parakeet v3 q4_0 | 6,2% | 1,8 s | 12,7 s, WER 9,8% |

Rodada anterior (mesma máquina): Whisper large-v3-turbo q5_0 5,5% em 29 s por frase, beam 5 4,8% em 29 s, q8_0 5,8% em 20 s. No processador, o turbo é lento demais para ditado.

Leitura: com ~560 palavras, diferenças de 1 ponto de WER entre os motores são ruído. O que separa é o tempo. O q8_0 ficou com o melhor resultado na fala longa, que é o caso do ditado; por isso foi escolhido no lugar do q4_k, mais rápido. O Parakeet não preenche o áudio até 30 s como o Whisper, então frases curtas saem proporcionalmente mais rápido.

### O app de verdade no Windows (mesma medição, rodada do PR)

A parte "Diretor (app)" do workflow abre o Electron com o motor que o instalador leva e mede do clique ao texto: **WER 6,4% em 2,0 s por frase** e a fala de 77 s em 13,3 s (WER 6,6%), numa EPYC 9V45 de 4 vCPU. Na mesma rodada, o Whisper small no whisper.cpp ficou em 6,7% e 2,7 s. Legendar pela fala: 28 s de áudio viraram frases com tempo em 4,0 s.

## Como funciona agora

- `src/main/parakeet.ts`: grava o PCM 16 kHz num WAV temporário dentro da pasta do modelo e chama `parakeet-cli.exe -m <modelo> -t <threads> [-ps] -f <wav>` com `cwd` na pasta do modelo, com nomes ASCII relativos (o argv do Windows passa por ANSI e quebraria em pastas com acento, como `Configurações do João`). Uma transcrição por vez. Threads: até 4 núcleos lógicos usa todos; acima disso, metade (entre 4 e 8).
- Legendar pela fala usa `-ps`, que imprime no stderr cada token com `t0`/`t1` (centésimos de segundo). `phrasesFromTokens` junta os tokens em palavras (`▁`/`word_start`) e quebra a frase em pontuação final, pausa de 0,5 s ou 10 s de fala corrida.
- `src/main/voiceModel.ts`: baixa `ggml-org/parakeet-GGUF/ggml-parakeet-tdt-0.6b-v3-q8_0.bin` (668.757.119 bytes) do Hugging Face para `userData/modelos`, continua um download interrompido (HTTP Range, arquivo `.part`) e confere tamanho e SHA-256. Depois apaga o modelo antigo (`modelos/onnx-community`).
- `scripts/fetch-whisper.mjs` (`npm run fetch:whisper`, chamado no `npm run dist` e no CI): baixa o `whisper-bin-x64.zip` da tag `b5907` do whisper.cpp, confere o SHA-256 e copia para `vendor/whisper` só o `parakeet-cli.exe` e as DLLs que ele importa (lidas do PE por `scripts/pe-imports.mjs`), mais as DLLs do Visual C++ (`vcruntime140`, `msvcp140`, `vcomp140`). O instalador leva essa pasta em `resources/whisper` e `build/licencas-da-voz.txt`; `scripts/after-pack.cjs` falha se faltar algo.
- A janela não carrega mais ONNX nem WebAssembly: saíram o `@huggingface/transformers`, o protocolo `diretor-asset://` e o `'wasm-unsafe-eval'` da CSP.

## Testes

- `tests/parakeet.test.ts` e `tests/voiceModel.test.ts` (Vitest): saída do parakeet-cli, frases com tempo, download com retomada e conferência.
- `npm run test:stt`: abre o Electron e chama `voiceSelfTest`. Sem `DIRETOR_VOICE_TEST_MODEL`, confere que o `parakeet-cli.exe` abre; com ele, transcreve 2 s de áudio sintético com o modelo indicado. O CI usa o q4_0 (356 MB, em cache) e repete o teste com o motor e o modelo numa pasta com acento.
- Para medir de novo: Actions > **Voz (medição)** > Run workflow. A parte "Diretor (app)" mede o app de verdade, do clique ao texto, e as frases do Legendar pela fala.

## Próximos passos possíveis

- Placa de vídeo: o whisper.cpp não publica build Vulkan para Windows (só CUDA). Com uma GPU dedicada, compilar com Vulkan permitiria o Whisper large-v3-turbo (um pouco mais preciso) em tempo de ditado. Depende do computador do Bruno.
- Manter o modelo carregado entre as frases economizaria ~0,4 s por frase; o `parakeet-cli` não tem modo servidor na b5907.
