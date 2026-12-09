# Histórico de alterações

Este arquivo registra mudanças para quem usa o Diretor e para continuar o trabalho entre o computador e o cloud. O histórico de commits e os pull requests do GitHub guardam os detalhes de cada entrega.

## Ainda não publicado

### 2026-12-08 — Correção do ditado por voz

- Corrigido o carregamento do motor de voz que falhava com `no available backend found` e `Failed to fetch dynamically imported module: blob:file:///...`.
- O carregador usa diretamente os arquivos locais do aplicativo. A política de segurança permite a execução de WebAssembly necessária ao transcritor.
- O ditado usa o processador quando a aceleração WebGPU está indisponível.
- Acrescentado um teste que inicia e executa o motor real, sem baixar o Whisper, para detectar esse problema antes de gerar o instalador.
- [Causa, arquivos alterados, testes e como continuar no cloud](docs/correcoes/2026-12-08-voz.md).

Esta entrada passa a fazer parte da versão distribuída quando a correção for integrada à `main` e o fluxo de publicação gerar o novo instalador.
