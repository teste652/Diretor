// Claude Code e Codex de mentira para o teste de ponta a ponta (sem conta, sem internet).
// O Diretor inicia este arquivo do mesmo jeito que inicia os programas de verdade
// (DIRETOR_CLAUDE_CLI / DIRETOR_CODEX_CLI). Ele lê a mensagem pela entrada, abre o
// servidor MCP do Diretor exatamente como a configuração recebida manda, lê o
// contexto, propõe uma edição e responde no formato de saída de cada programa.
// Tudo o que recebeu vai para DIRETOR_IA_LOG (uma linha JSON por mensagem).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const argv = process.argv.slice(2);
const codex = argv[0] === 'exec';
const valueOf = (flag) => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
};
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

// Comandos de descoberta de uma versão do Codex sem a flag antiga view_image.
if (argv[0] === '--version') {
  console.log('codex-cli 0.142.0');
  process.exit(0);
}
if (argv[0] === 'features' && argv[1] === 'list') {
  console.log('shell_tool stable true\nunified_exec stable false');
  process.exit(0);
}
if (argv[0] === 'debug' && argv[1] === 'models') {
  out({ models: [{ slug: 'gpt-6.2-sol', visibility: 'list', priority: 0 }] });
  process.exit(0);
}

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;

// Como o Claude Code de verdade: o apelido do --model vira o nome completo do modelo, informado no início e em cada resposta.
const MODELOS = { default: 'claude-opus-5-5', opus: 'claude-opus-5-5', fable: 'claude-fable-5-2', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };

// Tela Título e thumb: uma pergunta só, sem o conector do Diretor. Títulos e ideias saem em JSON (com uma frase em volta,
// como a IA de verdade às vezes faz); "$imagegen" grava a imagem onde o Codex grava, sem dizer o caminho.
if (codex ? !argv.some((a) => a.startsWith('mcp_servers.')) : !valueOf('--mcp-config')) {
  const session = randomUUID();
  const ask = codex ? input : JSON.parse(input.trim().split('\n')[0]).message.content.find((c) => c.type === 'text').text;
  const anexos = codex ? argv.filter((_, i) => argv[i - 1] === '-i').length : JSON.parse(input.trim().split('\n')[0]).message.content.filter((c) => c.type === 'image').length;
  if (process.env.DIRETOR_IA_LOG) appendFileSync(process.env.DIRETOR_IA_LOG, JSON.stringify({ codex, capa: true, text: ask, images: anexos, args: argv }) + '\n');
  if (codex) out({ type: 'thread.started', thread_id: session });
  else out({ type: 'system', subtype: 'init', session_id: session, model: MODELOS[valueOf('--model') ?? 'default'], tools: [], mcp_servers: [] });
  const end = (t, error) => {
    if (codex) {
      if (t) out({ type: 'item.completed', item: { id: randomUUID(), type: 'agent_message', text: t } });
      out(error ? { type: 'turn.failed', error: { message: error } } : { type: 'turn.completed', usage: {} });
    } else {
      out({ type: 'assistant', message: { content: [{ type: 'text', text: t }] }, session_id: session });
      out({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: session });
    }
    process.exit(error ? 1 : 0);
  };
  if (/^\$imagegen/.test(ask)) {
    if (/modelo-antigo/.test(ask)) end('', "The 'gpt-6-sol' model is not supported when using Codex with a ChatGPT account.");
    if (/sem-limite/.test(ask)) end('Você chegou ao limite de imagens do seu plano.');
    const from = /foto quadrada/.test(ask) ? process.env.DIRETOR_IA_PESSOA : process.env.DIRETOR_IA_CENA;
    const dir = join(process.env.CODEX_HOME, 'generated_images', session);
    mkdirSync(dir, { recursive: true });
    copyFileSync(from, join(dir, 'exec-1.png'));
    end('pronto');
  }
  // Ajuste de uma capa: outro quadro da folha e a frase nova.
  if (/^A pessoa já tem uma capa/.test(ask)) end(`Feito: ${JSON.stringify({ covers: [{ frame: 2, lines: [{ text: '1 MILHÃO', color: '#ffffff' }], place: 'baixo', hide: [], why: 'O número chegou.' }] })}`);
  // Capa do vídeo curto: a frase em cima de três quadros da folha; a primeira tira o título que repete o preço.
  if (/^A imagem é uma folha com/.test(ask)) {
    const n = Number(/folha com (\d+)/.exec(ask)[1]);
    const ids = [...ask.matchAll(/(\w+) = "/g)].map((m) => m[1]);
    const linha = (text, color = '#ffffff') => ({ text, color });
    end(
      'Aqui vão:\n```json\n' +
        JSON.stringify({
          covers: [
            { frame: 1, lines: [linha('EUROPA'), linha('POR R$ 9.990', '#FFD23F')], place: 'baixo', hide: ids.slice(0, 1), why: 'O preço responde a dúvida de quem sonha com a viagem.' },
            { frame: Math.min(2, n), lines: [linha('DÁ PRA'), linha('CONHECER', '#FFD23F')], place: 'cima', hide: ['não existe'], why: 'A promessa em duas palavras.' },
            { frame: Math.min(3, n), lines: [linha('SUA EUROPA')], place: 'meio', hide: [], why: 'Fala com a pessoa.' },
            { frame: 99, lines: [linha('FORA DA FOLHA')], place: 'baixo', hide: [] },
          ],
        }) +
        '\n```',
    );
  }
  // Meu estilo: arruma nas partes o que a pessoa escreveu; ao acrescentar, devolve uma linha repetida (que não pode entrar duas vezes).
  if (/^O que a pessoa escreveu sobre o próprio estilo:/.test(ask)) {
    if (/Já está guardado/.test(ask)) end(JSON.stringify({ summary: 'Sons marcando as viradas, movimento com desfoque, 3D e legenda amarela.', musica: ['Usar riser antes das viradas'], textos: ['Usar legenda amarela nas palavras fortes'], colors: [{ hex: '#ffd400', role: 'legenda' }] }));
    end('```json\n' + JSON.stringify({ summary: 'Sons marcando as viradas, movimento com desfoque e 3D.', design: ['Usar grid no fundo'], animacoes: ['Deslizar o vídeo para cima e para baixo com um pouco de desfoque', 'Usar animações 3D'], musica: ['Usar riser antes das viradas', 'Usar som de câmera (shutter) nas fotos'], estrutura: [] }) + '\n```');
  }
  // Estilos: descreve o vídeo medido, com uma cor lida "no olho" (perto da medida) e uma fonte que não existe na lista.
  if (/Vídeo analisado: /.test(ask)) {
    if (process.env.DIRETOR_IA_ESTILO_FALHA && !existsSync(process.env.DIRETOR_IA_ESTILO_FALHA)) (writeFileSync(process.env.DIRETOR_IA_ESTILO_FALHA, '1'), end('Não consegui responder agora.'));
    const p = (summary, ...points) => ({ summary, points });
    end(
      'Aqui está:\n```json\n' +
        JSON.stringify({
          name: 'Blocos grandes e limpos',
          summary: 'Fundo de uma cor só, um bloco branco grande por vez e um detalhe amarelo que chama o olho.',
          design: p('Um elemento por vez, com muito espaço vazio em volta.', 'Bloco branco no centro, com cerca de 65% da largura do quadro', 'Um detalhe pequeno amarelo logo abaixo do bloco', 'Sem sombra, sem contorno e com os cantos retos', 'Margens largas: nada chega perto das bordas'),
          cor: p('Fundo escuro na primeira parte e laranja forte na segunda.', 'O branco fica só no elemento principal', 'O amarelo aparece em um detalhe pequeno de cada vez'),
          textos: p('Letra grossa e grande, uma ideia por tela.', 'Título no meio, com até 3 palavras'),
          animacoes: p('Tudo entra de baixo, rápido, e para no lugar.', 'O bloco sobe de fora do quadro e desacelera no fim', 'O detalhe amarelo só aparece depois que o bloco parou'),
          cortes: p('Um corte seco, com troca da cor do fundo.', 'O corte vem logo depois de a última animação terminar'),
          musica: p('Som contínuo, sem batida marcada.'),
          estrutura: p('Um gancho visual e uma virada de cor no meio.', 'No gancho o quadro começa vazio e o bloco entra: provavelmente ajuda porque a pessoa espera o que vem', 'Na metade o fundo muda de cor e renova a atenção'),
          colors: [{ hex: '#111b3d', role: 'fundo da primeira parte' }, { hex: '#fe6b3c', role: 'fundo da segunda parte' }, { hex: '#ffffff', role: 'bloco principal' }, { hex: '#ffd428', role: 'detalhe' }],
          fonts: [{ role: 'título', looks: 'sem serifa, muito grossa', use: 'Anton' }, { role: 'texto de apoio', looks: 'sem serifa, fina', use: 'Fonte Que Não Existe' }],
        }) +
        '\n```',
    );
  }
  // Filtro de Vídeos Curtos: uma nota para cada critério das instruções (menos os que o Diretor marcou como sem nota).
  // Público "teste de recusa": a primeira resposta traz um segundo fora do vídeo (H3) e uma nota sem motivo (R1); na
  // nova tentativa o H3 vem certo e o R1 continua sem motivo. Também devolve um veredito, que o Diretor tem de ignorar.
  // Um roteiro escrito chega pelo mesmo caminho, sem fatos medidos: a lista de "sem nota" vem agrupada (vários códigos por linha).
  if (/FATOS MEDIDOS PELO DIRETOR|ISTO É UM ROTEIRO ESCRITO/.test(ask)) {
    // As regras vêm nas instruções; com um arquivo de critérios grande demais para a linha de comando, no começo do pedido.
    const regras = `${argv.join('\n')}\n${ask}`;
    const semNota = new Set([...(ask.split('Critérios SEM NOTA')[1]?.split('\n\n')[0] ?? '').matchAll(/^- ((?:[A-Z]\d+(?:, )?)+):/gm)].flatMap((m) => m[1].split(', ')));
    // Arquivo com a primeira prova calculada: a IA não dá nota para os critérios que o Diretor calcula, e aponta as candidatas.
    const calculados = new Set((/menos ((?:[A-Z]\d+(?: e )?)+), que o Diretor calcula/.exec(regras)?.[1] ?? '').split(' e ').filter(Boolean));
    const provaCalculada = /"candidatas":\[/.test(regras);
    const codigos = [...new Set([...regras.matchAll(/^- ([A-Z]\d+), [a-z_]+, /gm)].map((m) => m[1]))].filter((c) => !semNota.has(c) && !calculados.has(c));
    const inteiro = new Set([...regras.matchAll(/^- ([A-Z]\d+), .*Vale para o vídeo inteiro/gm)].map((m) => m[1]));
    const recusa = /teste de recusa/.test(ask);
    const denovo = /ATENÇÃO: uma primeira resposta/.test(ask);
    // Público "teste de leituras": o mesmo pedido chega várias vezes e a segunda resposta de cada três discorda das
    // outras (o H3 "faltou"). Qual é a vez sai do registro, onde este pedido já está anotado.
    const vez = /teste de leituras/.test(ask) && process.env.DIRETOR_IA_LOG ? readFileSync(process.env.DIRETOR_IA_LOG, 'utf8').split('\n').filter((l) => l.includes('"capa":true') && l.includes('teste de leituras')).length : 0;
    const discorda = vez % 3 === 2;
    const nota = (c) => {
      const base = { codigo: c, nota: 'passou', segundo: inteiro.has(c) ? null : 1, motivo: `O critério ${c} aparece claro na tela.` };
      // Um "fraco" no hook (pesa no veredito em toda versão do filtro) e um na progressão (a partir da 0.3.2, só sugestão).
      if (c === 'H1') return { ...base, nota: 'fraco', segundo: 1, motivo: 'Pausando aos 3s, ainda não dá para dizer do que se trata.' };
      if (c === 'G1') return { ...base, nota: 'fraco', segundo: [4, 6], motivo: 'O trecho do meio repete o que já foi mostrado.' };
      if (c === 'S1') return { ...base, nota: 'sem_base', segundo: null, motivo: 'Não dá para julgar a batida só pelos quadros.' };
      if (recusa && c === 'H3') return denovo ? { ...base, nota: 'faltou', segundo: 1.2, motivo: 'Nada indica o que vem depois.' } : { ...base, nota: 'faltou', segundo: 99, motivo: 'Nada indica o que vem depois.' };
      if (recusa && c === 'R1') return { ...base, motivo: '' };
      if (discorda && c === 'H3') return { ...base, nota: 'faltou', segundo: 1.2, motivo: 'Nesta leitura, nada indica o que vem depois.' };
      return base;
    };
    end(
      'Avaliação:\n```json\n' +
        JSON.stringify({
          formato: 'demonstracao',
          formato_confianca: 'media',
          suposicoes: /Público informado pelo criador: não informado/.test(ask) ? 'Supus que o público é quem edita vídeo.' : '',
          // No formato novo, a IA aponta de propósito a segunda imagem com "sim" (3 s): o Diretor tem de usar a primeira (1,02 s).
          fatos: provaCalculada
            ? {
                fim_da_frase_do_hook_s: 1,
                hook_tipo: 'com_frase',
                candidatas: [
                  { segundo: 0.5, o_que_aparece: 'A legenda repete a fala.', mostra_o_que_o_hook_promete: 'não' },
                  { segundo: 1.02, o_que_aparece: 'O título OLÁ entra na tela.', mostra_o_que_o_hook_promete: 'sim' },
                  { segundo: 3, o_que_aparece: 'A cena muda de cor.', mostra_o_que_o_hook_promete: 'sim' },
                ],
                primeira_prova_s: 3,
                primeira_prova_tipo: 'imagem',
                texto_inicial: 'OLÁ',
              }
            : { fim_da_frase_do_hook_s: 1, primeira_mudanca_s: 1.02, texto_inicial: 'OLÁ' },
          textos_lidos: [{ de_s: 0, ate_s: 2, texto: 'OLÁ' }],
          blocos: [
            { bloco: 'hook', inicio_s: 0, fim_s: 1 },
            { bloco: 'primeira_prova', inicio_s: 1, fim_s: 2.4 },
            { bloco: 'progressao', inicio_s: 2.4, fim_s: 4 },
            { bloco: 'entrega', inicio_s: 4, fim_s: 5 },
            { bloco: 'fecho', inicio_s: 5, fim_s: 5.5 },
          ],
          criterios: codigos.map(nota),
          veredito: 'pronto',
          resumo: recusa ? 'A abertura não cria expectativa.' : 'O meio repete o que a abertura já mostrou.',
          correcoes: [{ prioridade: 1, bloco: 'progressao', o_que_fazer: 'Cortar o trecho de 4s a 5s, que repete o anterior.', origem_s: [4, 5], destino_s: null }],
          limites: [],
        }) +
        '\n```',
    );
  }
  // Melhores momentos: escolhe pela fala do yt-dlp de mentira (com o tempo errado por uns segundos, como a IA de verdade);
  // na segunda pergunta, diz o que viu na folha de prints.
  if (/^Trechos do vídeo/.test(ask)) end(JSON.stringify({ clips: anexos ? [{ n: 1, frame: 'Fechar no rosto de quem fala, com espaço em cima para a legenda.', edit: ['Zoom lento até a palavra CORAGEM'] }] : [] }));
  if (/"clips":\[\{"start"/.test(ask)) {
    const curto = / a 30 segundos/.test(ask);
    const id = (t) => ask.match(new RegExp(`^(c\\d+) \\| \\d+ \\| ${t}`, 'm'))?.[1];
    end(
      'Escolhi estes:\n```json\n' +
        JSON.stringify({
          clips: [
            { start: 124, end: 129, first: 'eu perdi tudo em um', last: 'coragem de começar de novo', title: 'Perdi tudo em um dia', why: 'Abre com uma perda enorme e vira a história em uma frase: quem nunca viu o vídeo quer saber como.', context: 'Ele faliu em 2019', comments: [], score: 9, edit: ['Destacar PERDI TUDO na legenda', 'Silêncio de meio segundo antes de “coragem”'] },
            ...(curto ? [] : [{ start: 360, end: 371, first: 'ninguém te conta isso mas', last: 'e isso muda tudo', title: 'O que o primeiro cliente compra', why: 'Promete um segredo e entrega em 10 segundos.', context: '', comments: [id('o primeiro cliente')].filter(Boolean), score: 8, edit: ['Destacar CERTEZA'] }, { start: 2, end: 8, first: 'oi gente sejam muito bem', last: 'episódio do nosso podcast', title: 'A abertura do episódio', why: 'Apresenta o assunto, mas prende menos.', context: '', comments: [], score: 4, edit: ['Entrar direto na frase'] }]),
          ],
          audience: { liked: ['A virada depois de perder tudo'], who: ['Gente que começou a vender por conta própria'], wants: ['Um episódio sobre achar o primeiro cliente'] },
        }) +
        '\n```',
    );
  }
  if (/"titles"/.test(ask)) {
    const mais = /Já sugeridos/.test(ask);
    const t = mais
      ? ['Sobrou só um salgado nessa padaria', 'R$ 7 contra R$ 7.000 em salgados', 'Fechei a padaria por um dia', 'Comi de tudo nessa vitrine', 'A maior encomenda dessa padaria']
      : ['Comprei todos os salgados dessa loja', 'Esvaziei uma padaria em 10 minutos', 'Quanto custa uma vitrine inteira de salgados', 'O dono não acreditou no meu pedido', 'Comprei tudo e dei para a rua inteira'];
    end('Aqui estão:\n```json\n' + JSON.stringify({ titles: t.map((text) => ({ text, base: 'comida e dinheiro', hook: 'quanto deu a conta e o que ele faz com tudo' })) }) + '\n```');
  }
  const pessoa = /"person" é null em todas/.test(ask) ? null : { look: 'homem de uns 30 anos, camiseta vermelha, olhos arregalados e boca aberta', side: 'centro' };
  end(
    JSON.stringify({
      ideas: [
        { name: 'A loja vazia', why: 'A vitrine vazia prova que ele comprou tudo mesmo.', elements: 3, scene: 'Fundo azul liso. À esquerda, uma vitrine de padaria vazia, só com migalhas. À direita, uma pilha alta de caixas brancas com tampa vermelha, cheia de coxinhas em cima.', person: pessoa, texts: [], colors: ['#1e8fe0', '#d81f2e', '#ffffff'], opening: ['A vitrine vazia atrás de você, com as caixas do lado', 'Você olhando para a câmera com a mesma cara da thumb'] },
        { name: 'R$ 7 contra R$ 7.000', why: 'Dois preços lado a lado fazem a pessoa querer ver a diferença.', elements: 3, scene: 'Metade esquerda cinza com uma coxinha sozinha num prato; metade direita vermelha com uma montanha de salgados.', person: pessoa, texts: [{ text: 'R$ 7', place: 'cima-esquerda', color: '#ffffff' }, { text: 'R$ 7.000', place: 'cima-direita', color: '#ffd628' }], colors: ['#4a5a6a', '#c01018', '#ffd628'], opening: ['Uma coxinha na mão e a montanha de salgados do lado'] },
        { name: 'Sobrou só um', why: 'Um salgado sozinho numa vitrine enorme pede explicação.', elements: 1, scene: 'Vitrine de padaria inteira vazia e escura, com uma única coxinha iluminada no meio.', person: null, texts: [], colors: ['#101820', '#f2a33c', '#ffffff'], opening: ['A vitrine quase vazia, com um salgado só'] },
      ],
    }),
  );
}

// Configuração do servidor do Diretor, como cada programa a recebe.
let server;
let resume;
let text;
let images;
if (codex) {
  const cfg = Object.fromEntries(
    argv
      .filter((_, i) => argv[i - 1] === '-c')
      .map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]),
  );
  const env = Object.fromEntries([...(cfg['mcp_servers.diretor.env'] ?? '').matchAll(/(\w+)=("(?:[^"\\]|\\.)*")/g)].map((m) => [m[1], JSON.parse(m[2])]));
  server = { command: JSON.parse(cfg['mcp_servers.diretor.command']), args: JSON.parse(cfg['mcp_servers.diretor.args']), env };
  const r = argv.indexOf('resume');
  resume = r >= 0 ? argv[r + 1] : undefined;
  text = input.trim();
  images = argv.filter((_, i) => argv[i - 1] === '-i').length;
} else {
  server = JSON.parse(readFileSync(valueOf('--mcp-config'), 'utf8')).mcpServers.diretor;
  resume = valueOf('--resume');
  const msg = JSON.parse(input.trim().split('\n')[0]);
  text = msg.message.content.find((c) => c.type === 'text')?.text ?? '';
  images = msg.message.content.filter((c) => c.type === 'image').length;
}
// O contexto do chat que o Diretor põe antes da mensagem (o que foi para o Claude Desktop, ou a conversa até aqui):
// vai para o registro separado, e a mensagem da pessoa continua sendo o texto que o teste confere.
const contextMatch = text.match(/^\[Contexto do chat do Diretor[\s\S]*?\[Fim do contexto\]\n\nMensagem do usuário agora:\n/);
const context = contextMatch ? contextMatch[0] : null;
if (contextMatch) text = text.slice(contextMatch[0].length);
const session = resume ?? `sim-${randomUUID()}`;
const model = codex ? undefined : (MODELOS[valueOf('--model') ?? 'default'] ?? valueOf('--model'));
if (process.env.DIRETOR_IA_LOG) appendFileSync(process.env.DIRETOR_IA_LOG, JSON.stringify({ codex, text, context, images, resume, args: argv, server }) + '\n');

const say = (t) =>
  codex
    ? out({ type: 'item.completed', item: { id: randomUUID(), type: 'agent_message', text: t } })
    : out({ type: 'assistant', message: { model, content: [{ type: 'text', text: t }] }, session_id: session });
const finish = (ok, error) => {
  if (codex) out(ok ? { type: 'turn.completed', usage: {} } : { type: 'turn.failed', error: { message: error } });
  else out({ type: 'result', subtype: 'success', is_error: !ok, result: ok ? '' : error, session_id: session });
};

if (codex) out({ type: 'thread.started', thread_id: session });
else out({ type: 'system', subtype: 'init', session_id: session, model, tools: [], mcp_servers: [{ name: 'diretor', status: 'connected' }] });

if (/erro-login/.test(text)) {
  // Como os programas de verdade: o Claude Code manda o erro também como uma "resposta" sintética,
  // e o Codex manda o mesmo erro duas vezes ("error" e "turn.failed"). O painel tem de mostrar um só.
  const msg = codex ? '401 Unauthorized: please run codex login' : 'Not logged in · Please run /login';
  if (codex) out({ type: 'error', message: msg });
  else out({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: msg }] }, error: 'authentication_failed', is_api_error_message: true, session_id: session });
  finish(false, msg);
  process.exit(1);
}
if (/demorar/.test(text)) {
  say('Trabalhando nisso…');
  await new Promise((r) => setTimeout(r, 120_000));
}

const client = new Client({ name: codex ? 'codex-simulado' : 'claude-simulado', version: '1' });
await client.connect(new StdioClientTransport({ command: server.command, args: server.args, env: { ...process.env, ...server.env } }));
const tool = async (name, args = {}) => {
  if (!codex) out({ type: 'assistant', message: { model, content: [{ type: 'tool_use', id: randomUUID(), name: `mcp__diretor__${name}`, input: args }] }, session_id: session });
  else out({ type: 'item.started', item: { id: randomUUID(), type: 'mcp_tool_call', server: 'diretor', tool: name, status: 'in_progress' } });
  const res = await client.callTool({ name, arguments: args });
  const body = JSON.parse(res.content[0].text);
  // Quantas imagens vieram junto (a folha dos prints, por exemplo): como o modelo de verdade as veria.
  if (body && typeof body === 'object') Object.defineProperty(body, 'imagens', { value: res.content.filter((c) => c.type === 'image').length });
  return body;
};
// "exporta para o TikTok e para o YouTube": uma chamada por formato, como o Claude de verdade.
const exporting = /\bexporta/i.test(text);
const ctx = exporting ? null : await tool('get_context');
const clipId = ctx?.selection?.[0]?.id;
if (/^\[Pedido feito pelo celular/.test(text)) {
  // O pedido do celular: lê o projeto, põe um título em cada marcação (ou o que a marcação manda), e termina com uma linha
  // para cada uma. "limite-teste": o uso da assinatura acabou no meio, com uma edição já feita.
  const conferir = async (ops) => {
    await tool('create_visual_reference', { frames: [{ time: 0, layers: [] }] });
    await tool('preview_visual_edit', { baseRevision: ctx.revision, times: [0], ops });
  };
  if (/limite-teste/.test(text)) {
    const ops = [{ op: 'addClip', clip: { kind: 'title', id: 'metade', text: 'METADE', start: 0, duration: 1 } }];
    await conferir(ops);
    const p = await tool('propose_edit', { requestId: randomUUID(), baseRevision: ctx.revision, title: 'Pela metade', summary: '', steps: [{ label: 'Metade', ops }] });
    if (process.env.DIRETOR_IA_LOG) appendFileSync(process.env.DIRETOR_IA_LOG, JSON.stringify({ celular: p }) + '\n');
    finish(false, "You've hit your session limit · resets 3pm");
    process.exit(1);
  }
  if (/devagar-teste/.test(text)) await new Promise((r) => setTimeout(r, 60_000));
  const marcas = [...text.matchAll(/^(\d+)\. Em [\d:]+ \(([\d.]+) s\), "Celular \d+": (.*)$/gm)].map((m) => ({ n: Number(m[1]), at: Number(m[2]), text: m[3] }));
  // Um roteiro, como a IA às vezes manda mesmo sem precisar: não pode segurar a edição.
  const board = await tool('propose_storyboard', { title: 'Plano', scenes: [{ start: 0, end: 2, title: 'Um', what: 'Título' }] });
  const ok = marcas.filter((m) => !/impossível/.test(m.text));
  if (/aos poucos/.test(text)) ok.push({ n: 1, at: 0 });
  const steps = ok.map((m) => ({ label: `Marca ${m.n}`, ops: [{ op: 'addClip', clip: { kind: 'title', text: `PEDIDO ${m.n}`, start: m.at, duration: 1 } }] }));
  if (steps.length) await conferir(steps.flatMap((s) => s.ops));
  const p = steps.length ? await tool('propose_edit', { requestId: randomUUID(), baseRevision: ctx.revision, title: 'Pedido do celular', summary: '', steps }) : {};
  if (process.env.DIRETOR_IA_LOG) appendFileSync(process.env.DIRETOR_IA_LOG, JSON.stringify({ celular: p, roteiro: board.status, etiquetas: ctx.etiquetas }) + '\n');
  // "aos poucos": dá tempo de acompanhar a edição pelo celular.
  if (/aos poucos/.test(text)) {
    if (process.env.DIRETOR_IA_LOG) appendFileSync(process.env.DIRETOR_IA_LOG, JSON.stringify({ pedidoCelular: text }) + '\n');
    await new Promise((r) => setTimeout(r, 15_000));
  }
  say(['Pronto.', ...marcas.map((m) => (/impossível/.test(m.text) ? `${m.n}: NÃO DEU: isso faz parte do vídeo gravado` : `**${m.n}**: Pus o título PEDIDO ${m.n}`)), ...(/^Pedido para o vídeo todo/m.test(text) ? ['Geral: Deixei como está'] : [])].join('\n'));
  finish(true);
} else if (exporting) {
  const a = await tool('export_video', { format: 'vertical', platform: 'tiktok' });
  const b = await tool('export_video', { format: 'youtube' });
  const ok = !!(a.queued && b.queued);
  say(ok ? `Pus os dois na fila: **${a.name}** e **${b.name}**.` : `Não consegui: ${JSON.stringify(a.queued ? b : a)}`);
  finish(ok, ok ? undefined : 'exportação recusada');
} else if (/roteiro-teste/.test(text)) {
  // Vídeo novo com o "Roteiro antes" ligado: mostra o plano em quadros e para, sem editar.
  const media = await tool('get_context', { include: ['media'] });
  const video = media?.media?.find?.((m) => !m.image)?.name;
  const r = await tool('propose_storyboard', {
    title: 'Showreel de teste',
    summary: 'Algo diferente a cada 3 s.',
    scenes: [
      { start: 0, end: 3, title: 'Logo com máscara', what: 'O logo aparece revelado da esquerda', motion: 'maskRevealRight', energy: 'alta' },
      { duration: 3, title: 'Corte com texto', what: 'Corte para o vídeo com texto em cima', text: 'CRIATIVIDADE', ...(video ? { media: video, mediaTime: 1 } : {}) },
      { duration: 4, title: 'Fecho', what: 'Chamada final', text: 'VEM COM A GENTE' },
    ],
  });
  say(r.status === 'shown' ? 'Montei o **roteiro em quadros**: confira e aprove para eu montar.' : `Roteiro: ${JSON.stringify(r)}`);
  finish(!r.error, r.error);
} else if (/prints-teste/.test(text) || /^Ajuste os prints/.test(text)) {
  // O pedido da TV: escura, ligando, ligada com a palavra. Manda o roteiro com as etapas da edição e o instante de
  // cada print; no "Ajuste os prints", a luz que liga a tela sai mais forte (o que o usuário pediu no print 2).
  const forte = /^Ajuste os prints/.test(text);
  const [W, H] = ctx.size;
  const tela = { w: Math.round(W * 0.46), h: Math.round(H * 0.5), y: Math.round(-H * 0.05) };
  const shape = (id, start, duration, spec, y = 0, x = 0) => [
    { op: 'addClip', clip: { kind: 'shape', id, start, duration, shape: spec } },
    ...(y ? [{ op: 'setProperty', clipId: id, prop: 'y', value: y }] : []),
    ...(x ? [{ op: 'setProperty', clipId: id, prop: 'x', value: x }] : []),
  ];
  const steps = [
    { label: 'TV escura', ops: [
      ...shape('tv_fundo', 0, 5, { type: 'rect', width: W, height: H, radius: 0, color: '#1b2130', color2: '#07090d', angle: 90 }),
      ...shape('tv_corpo', 0, 5, { type: 'rect', width: Math.round(W * 0.56), height: Math.round(H * 0.64), radius: Math.round(H * 0.04), color: '#3a3f48', color2: '#17191e', angle: 90 }, Math.round(-H * 0.03)),
      ...shape('tv_tela', 0, 5, { type: 'rect', width: tela.w, height: tela.h, radius: Math.round(H * 0.02), color: '#0b0d10', color2: '#020203', radial: true }, tela.y),
      ...shape('tv_pe', 0, 5, { type: 'rect', width: Math.round(W * 0.18), height: Math.round(H * 0.05), radius: Math.round(H * 0.012), color: '#2a2e35' }, Math.round(H * 0.32)),
      ...shape('tv_led', 0, 1.6, { type: 'ellipse', width: Math.round(H * 0.018), height: Math.round(H * 0.018), radius: 0, color: '#ff3b30' }, Math.round(H * 0.235), Math.round(W * 0.24)),
    ] },
    { label: 'TV ligando', ops: [
      ...shape('tv_led_on', 1.6, 3.4, { type: 'ellipse', width: Math.round(H * 0.018), height: Math.round(H * 0.018), radius: 0, color: '#34c759' }, Math.round(H * 0.235), Math.round(W * 0.24)),
      ...shape('tv_tela_acesa', 1.9, 3.1, { type: 'rect', width: tela.w, height: tela.h, radius: Math.round(H * 0.02), color: '#3f86ff', color2: '#0a1c55', radial: true, pattern: { type: 'lines', color: '#0000002e', size: 6, width: 2 } }, tela.y),
      ...shape('tv_linha', 1.5, 0.45, { type: 'rect', width: tela.w, height: forte ? Math.round(H * 0.03) : Math.round(H * 0.008), radius: 0, color: forte ? '#ffffff' : '#bcd6ff', blur: forte ? 10 : 3 }, tela.y),
      ...shape('tv_flash', 1.9, 0.6, { type: 'rect', width: tela.w, height: tela.h, radius: Math.round(H * 0.02), color: '#ffffff', color2: forte ? '#e8f1ff' : '#9cc4ff', radial: true }, tela.y),
      { op: 'animate', clipId: 'tv_flash', preset: 'fadeOut', duration: 0.6 },
    ] },
    { label: 'TV ligada', ops: [
      { op: 'addClip', clip: { kind: 'title', id: 'tv_palavra', text: 'AO VIVO', start: 2.4, duration: 2.6, style: { fontFamily: 'Bebas Neue', fontSize: Math.round(H * 0.16), fontWeight: 400, color: '#ffffff', glow: '#7fb2ff' } } },
      { op: 'setProperty', clipId: 'tv_palavra', prop: 'y', value: tela.y },
      { op: 'animate', clipId: 'tv_palavra', preset: 'popIn', duration: 0.4 },
    ] },
  ];
  const r = await tool('propose_storyboard', {
    title: 'TV ligando',
    summary: 'Uma TV escura que liga com uma linha de luz e mostra a palavra.',
    baseRevision: ctx.revision,
    steps,
    scenes: [
      { start: 0, end: 1.5, title: 'TV escura', what: 'A TV aparece desligada, só o LED vermelho aceso', at: 0.8 },
      { duration: 1, title: 'TV ligando', what: 'Uma linha de luz abre no meio da tela', motion: 'linha de luz, depois clarão', at: 1.7 },
      { duration: 2.5, title: 'TV ligada', what: 'A tela azul acesa com a palavra', text: 'AO VIVO', at: 3.8 },
    ],
  });
  say(r.status === 'shown' ? `Fiz o print de cada momento (${r.prints ?? 0} prints, ${r.imagens} folha): confira se é o que você imagina.` : `Roteiro: ${JSON.stringify(r)}`);
  finish(!r.error, r.error);
} else if (/^Prints aprovados/.test(text)) {
  // O Diretor já montou as etapas aprovadas: só confere.
  say('Conferi o vídeo montado: está igual aos prints que você aprovou.');
  finish(true);
} else if (/^Roteiro aprovado/.test(text)) {
  // Monta seguindo o roteiro: um título com o primeiro texto, no tempo do trecho dele.
  const m = text.split('\n').map((l) => l.match(/^\d+\. (\d+):(\d+)(?:,(\d))?–\d+:\d+(?:,\d)? \(([\d,]+) s\).*texto na tela: "([^"]+)"/)).find(Boolean);
  const start = m ? Number(m[1]) * 60 + Number(m[2]) + Number(m[3] ?? 0) / 10 : 0;
  const duration = m ? Number(m[4].replace(',', '.')) : 2;
  const ops = [{ op: 'addClip', clip: { kind: 'title', id: 'ttl_roteiro', text: m ? m[5] : 'ROTEIRO', start, duration } }];
  await tool('create_visual_reference', { frames: [{ time: start + 0.1, layers: [] }] });
  await tool('preview_visual_edit', { baseRevision: ctx.revision, times: [start + 0.1], ops });
  const p = await tool('propose_edit', { requestId: randomUUID(), baseRevision: ctx.revision, title: 'Showreel de teste', steps: [{ label: 'Corte com texto', ops }] });
  say(p.id ? 'Montei seguindo o roteiro.' : `Não consegui: ${JSON.stringify(p)}`);
  finish(!!p.id, p.id ? undefined : 'proposta recusada');
} else if (/^Ajustar partes do rascunho/.test(text)) {
  // Refaz só as partes pedidas: manda o rascunho de novo (replaces), com as outras etapas como estavam.
  const replaces = text.match(/replaces="([^"]+)"/)?.[1];
  const kept = JSON.parse(text.match(/as ops que você mandou\): (\[.*\])$/m)?.[1] ?? '[]');
  const asked = [...text.matchAll(/^(\d+)\. "([^"]+)" \(/gm)].map((m) => ({ n: Number(m[1]), label: m[2] }));
  const steps = [...kept];
  for (const a of asked) steps.splice(a.n - 1, 0, { label: a.label, ops: [{ op: 'addClip', clip: { kind: 'title', id: `aj_${a.n}`, text: 'AJUSTADO', start: 2.5, duration: 1.5 } }] });
  await tool('create_visual_reference', { frames: [{ time: 3, layers: [] }] });
  await tool('preview_visual_edit', { baseRevision: ctx.revision, times: [3], ops: steps.flatMap((st) => st.ops) });
  const p = await tool('propose_edit', { requestId: randomUUID(), baseRevision: ctx.revision, title: 'Partes ajustadas', replaces, steps });
  say(p.id ? 'Refiz só a parte que você pediu.' : `Não consegui: ${JSON.stringify(p)}`);
  finish(!!p.id, p.id ? undefined : 'proposta recusada');
} else if (/^Ajustar o rascunho/.test(text)) {
  // Pedido escrito na caixa do cartão (o rascunho todo): manda o rascunho de novo, com a etapa aberta mudada.
  const replaces = text.match(/replaces="([^"]+)"/)?.[1];
  const kept = JSON.parse(text.match(/as ops que você mandou\): (\[.*\])$/m)?.[1] ?? '[]');
  const steps = kept.length ? kept : [{ label: 'Mudança pedida', ops: [] }];
  steps[0] = { ...steps[0], ops: [...steps[0].ops, { op: 'addClip', clip: { kind: 'title', id: 'aj_caixa', text: 'MUDADO', start: 0.2, duration: 1 } }] };
  await tool('create_visual_reference', { frames: [{ time: 0.5, layers: [] }] });
  await tool('preview_visual_edit', { baseRevision: ctx.revision, times: [0.5], ops: steps.flatMap((st) => st.ops) });
  const p = await tool('propose_edit', { requestId: randomUUID(), baseRevision: ctx.revision, title: 'Rascunho mudado', replaces, steps });
  say(p.id ? 'Mudei o rascunho do jeito que você escreveu.' : `Não consegui: ${JSON.stringify(p)}`);
  finish(!!p.id, p.id ? undefined : 'proposta recusada');
} else if (/^Ajuste por trecho/.test(text)) {
  say('Ajustei só esse trecho.');
  finish(true);
} else if (/o que eu pedi/.test(text)) {
  // "Faz o que eu pedi": o pedido foi para o Claude Desktop, pelo mesmo chat. Ele lê a conversa.
  const h = await tool('get_chat_history', { last: 10 });
  const asked = (h.messages ?? []).filter((m) => m.who === 'usuário → Claude Desktop').pop();
  say(asked ? `Você pediu ao Claude Desktop: ${asked.text}` : 'Não achei o seu pedido na conversa.');
  finish(true);
} else if (/Etiquetas que o usuário pôs na linha do tempo/.test(text)) {
  // Pedido citando uma etiqueta: o quadro dela vem junto do pedido e no get_context.
  const n = Number(text.match(/etiqueta (\d+)/i)?.[1]);
  const tg = (ctx.etiquetas ?? []).find((t) => t.n === n);
  say(tg ? `Etiqueta ${tg.n} (${tg.cor}): em ${tg.em} s${tg.clipe ? ` no clipe ${tg.clipe}` : ''}.` : 'Não achei a etiqueta.');
  finish(true);
} else if (!clipId) {
  say('Selecione um clipe para eu animar.');
  finish(true);
} else {
  const who = codex ? 'Codex' : 'Claude';
  const ops = [{ op: 'animate', clipId, preset: 'fadeIn', duration: 0.5 }];
  const time = ctx.selection[0].start;
  await tool('create_visual_reference', { frames: [{ time, layers: [] }] });
  await tool('preview_visual_edit', { baseRevision: ctx.revision, times: [time], ops });
  const p = await tool('propose_edit', {
    requestId: randomUUID(),
    baseRevision: ctx.revision,
    title: `${who}: entrada suave`,
    summary: `Pedido: ${text}`,
    steps: [{ label: 'Entrada', ops }],
  });
  // Com "Aplicar direto" ligado, a etapa já entrou no projeto: a resposta diz isso, como o Claude de verdade diria.
  const applied = Array.isArray(p.steps) && p.steps.length > 0 && p.steps.every((s) => s.status === 'accepted');
  say(p.id ? `Pronto: ${applied ? 'apliquei uma **entrada suave** (Ctrl+Z desfaz)' : 'deixei uma **entrada suave** como rascunho'}${images ? ` (vi ${images} imagem${images > 1 ? 'ns' : ''})` : ''}.` : `Não consegui: ${JSON.stringify(p)}`);
  finish(!!p.id, p.id ? undefined : 'proposta recusada');
}
await client.close();
process.exit(0);
