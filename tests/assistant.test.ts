import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type AiEvent,
  claudeArgs,
  claudeInput,
  claudeShellEnv,
  claudeChatDir,
  cliCandidates,
  codexRolloutFiles,
  forgetChatSessions,
  codexArgs,
  codexConfiguredModel,
  codexNative,
  exitMessage,
  FIND_GIT_BASH_PS,
  findCli,
  gitBashCandidates,
  launchFor,
  NO_SHELL_MESSAGE,
  parseClaudeLine,
  parseCodexCatalog,
  parseCodexLine,
  runAssistant,
  shimTarget,
  terminalScript,
} from '../src/main/assistant';

describe('encontrar o Claude Code e o Codex', () => {
  it('procura primeiro no lugar do instalador oficial e depois no PATH, sem repetir', () => {
    const list = cliCandidates('claude', { HOME: '/casa', PATH: ['/casa/.local/bin', '/usr/bin'].join(delimiter) }, 'linux');
    expect(list[0]).toBe(join('/casa', '.local', 'bin', 'claude'));
    expect(list).toContain(join('/usr/bin', 'claude'));
    expect(list.filter((f) => f === join('/casa', '.local', 'bin', 'claude'))).toHaveLength(1);
  });

  it('a variável de teste aponta um programa específico', () => {
    expect(cliCandidates('codex', { DIRETOR_CODEX_CLI: '/x/codex.mjs', PATH: '/usr/bin' }, 'linux')).toEqual(['/x/codex.mjs']);
  });

  it('atalho .cmd do npm: roda o .js de dentro com o próprio Diretor (sem cmd.exe)', () => {
    // Exatamente o que o npm grava (cmd-shim): o node.exe aparece antes do programa e não pode ser escolhido.
    const shim = [
      '@ECHO off',
      'GOTO start',
      ':find_dp0',
      'SET dp0=%~dp0',
      'EXIT /b',
      ':start',
      'SETLOCAL',
      'CALL :find_dp0',
      '',
      'IF EXIST "%dp0%\\node.exe" (',
      '  SET "_prog=%dp0%\\node.exe"',
      ') ELSE (',
      '  SET "_prog=node"',
      '  SET PATHEXT=%PATHEXT:;.JS;=;%',
      ')',
      '',
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
      '',
    ].join('\r\n');
    expect(shimTarget('/npm/codex.cmd', shim)).toBe(resolve('/npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));
    expect(shimTarget('/npm/x.cmd', 'echo nada')).toBeNull();

    const dir = mkdtempSync(join(tmpdir(), 'diretor-cli-'));
    const target = join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'cli.js'), '');
    writeFileSync(join(dir, 'claude.cmd'), 'IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n');
    // Sem node.exe no computador: o próprio Diretor roda o .js (como Node).
    expect(launchFor(join(dir, 'claude.cmd'))).toMatchObject({ path: join(dir, 'claude.cmd'), command: process.execPath, args: [resolve(target, 'cli.js')], env: { ELECTRON_RUN_AS_NODE: '1' } });
    // Com node.exe: ele roda, sem precisar da variável do Electron.
    const viaNode = launchFor(join(dir, 'claude.cmd'), 'C:/nodejs/node.exe');
    expect(viaNode).toMatchObject({ command: 'C:/nodejs/node.exe', args: [resolve(target, 'cli.js')] });
    expect(viaNode?.env).toBeUndefined();
    // Atalho que aponta para um arquivo que não existe: não serve.
    writeFileSync(join(dir, 'quebrado.cmd'), '"%dp0%\\nao\\existe.js" %*');
    expect(launchFor(join(dir, 'quebrado.cmd'))).toBeNull();
    // .exe roda direto.
    expect(launchFor('C:/x/claude.exe')).toEqual({ path: 'C:/x/claude.exe', command: 'C:/x/claude.exe', args: [] });
  });

  it('não encontra nada quando nada existe', () => {
    const dir = mkdtempSync(join(tmpdir(), 'diretor-vazio-'));
    expect(findCli('claude', { USERPROFILE: dir, APPDATA: join(dir, 'Roaming'), PATH: join(dir, 'bin') }, 'win32')).toBeNull();
  });

  it('Codex do npm: roda o codex.exe de dentro do pacote, não o .js (que abriria uma janela preta)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'diretor-codex-'));
    const pkg = join(dir, 'node_modules', '@openai', 'codex');
    const exe = join(pkg, 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
    mkdirSync(join(pkg, 'bin'), { recursive: true });
    mkdirSync(join(exe, '..'), { recursive: true });
    writeFileSync(join(pkg, 'bin', 'codex.js'), '');
    writeFileSync(exe, '');
    expect(codexNative(join(pkg, 'bin', 'codex.js'), 'win32', 'x64')).toBe(exe);
    // Pacote da plataforma "içado" para o lado (node_modules/@openai/codex-win32-x64).
    const dir2 = mkdtempSync(join(tmpdir(), 'diretor-codex-'));
    const pkg2 = join(dir2, 'node_modules', '@openai', 'codex');
    const exe2 = join(dir2, 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
    mkdirSync(join(pkg2, 'bin'), { recursive: true });
    mkdirSync(join(exe2, '..'), { recursive: true });
    writeFileSync(join(pkg2, 'bin', 'codex.js'), '');
    writeFileSync(exe2, '');
    expect(codexNative(join(pkg2, 'bin', 'codex.js'), 'win32', 'x64')).toBe(resolve(exe2));
    expect(codexNative('/x/outro/bin/codex.js', 'win32', 'x64')).toBeNull();
  });
});

describe('argumentos', () => {
  it('Claude Code: só o conector do Diretor, nenhuma outra ferramenta, retomando a conversa', () => {
    const a = claudeArgs({ mcpConfigFile: '/ia/mcp.json', sessionId: 'abc' });
    expect(a.slice(0, 1)).toEqual(['-p']);
    expect(a[a.indexOf('--mcp-config') + 1]).toBe('/ia/mcp.json');
    expect(a).toContain('--strict-mcp-config');
    expect(a[a.indexOf('--tools') + 1]).toBe('');
    expect(a[a.indexOf('--allowedTools') + 1]).toBe('mcp__diretor');
    expect(a[a.indexOf('--resume') + 1]).toBe('abc');
    expect(claudeArgs({ mcpConfigFile: 'x' })).not.toContain('--resume');
  });

  it('Claude Code: modelo sempre (também o padrão), raciocínio só quando escolhido', () => {
    const a = claudeArgs({ mcpConfigFile: 'x', sessionId: 'abc', model: 'sonnet', effort: 'high' });
    expect(a[a.indexOf('--model') + 1]).toBe('sonnet');
    expect(a[a.indexOf('--effort') + 1]).toBe('high');
    // O modelo vem antes do --resume: a conversa retomada troca de modelo.
    expect(a.indexOf('--model')).toBeLessThan(a.indexOf('--resume'));
    const d = claudeArgs({ mcpConfigFile: 'x', model: 'default', effort: 'auto' });
    expect(d[d.indexOf('--model') + 1]).toBe('default');
    expect(d).not.toContain('--effort');
    // Fora da lista não vira argumento (nem um texto que pareça outra opção).
    const bad = claudeArgs({ mcpConfigFile: 'x', model: '--dangerously-skip-permissions', effort: 'ultracode' as never });
    expect(bad).not.toContain('--model');
    expect(bad).not.toContain('--effort');
    expect(bad).not.toContain('--dangerously-skip-permissions');
    expect(claudeArgs({ mcpConfigFile: 'x' })).not.toContain('--model');
  });

  it('Codex: modelo e raciocínio como configuração, que vale também ao retomar', () => {
    const mcp = { command: 'codex-mcp', args: [] };
    const a = codexArgs({ mcp, cwd: '/ia', sessionId: 't1', model: 'gpt-6.2-sol', effort: 'xhigh' });
    const cfg = a.filter((_, i) => a[i - 1] === '-c');
    expect(cfg).toContain('model="gpt-6.2-sol"');
    expect(cfg).toContain('model_reasoning_effort="xhigh"');
    expect(a.indexOf('model="gpt-6.2-sol"')).toBeLessThan(a.indexOf('resume'));
    // Padrão: o Codex escolhe (nada de model=).
    const d = codexArgs({ mcp, cwd: '/ia', model: 'default', effort: 'auto' }).filter((x) => /^model(_reasoning_effort)?=/.test(x));
    expect(d).toEqual([]);
    expect(codexArgs({ mcp, cwd: '/ia', model: 'opus' }).some((x) => x.startsWith('model='))).toBe(false);
  });

  it('Codex: o modelo da configuração dele aparece em "Padrão do Codex"', () => {
    const home = mkdtempSync(join(tmpdir(), 'codex-'));
    expect(codexConfiguredModel({ CODEX_HOME: home })).toBeNull();
    writeFileSync(join(home, 'config.toml'), '# meu codex\nmodel = "gpt-6.1-terra"\nmodel_reasoning_effort = "high"\n\n[mcp_servers.x]\nmodel = "outro"\n');
    expect(codexConfiguredModel({ CODEX_HOME: home })).toBe('gpt-6.1-terra');
    // Um "model" só dentro de uma [seção] não é o padrão.
    writeFileSync(join(home, 'config.toml'), '[profiles.rapido]\nmodel = "gpt-6-luna"\n');
    expect(codexConfiguredModel({ CODEX_HOME: home })).toBeNull();
    writeFileSync(join(home, 'config.toml'), "model='gpt-6-astra'\r\n");
    expect(codexConfiguredModel({ CODEX_HOME: home })).toBe('gpt-6-astra');
    rmSync(home, { recursive: true, force: true });
  });

  it('Codex: o catálogo da conta evita reenviar um modelo indisponível', () => {
    const models = parseCodexCatalog(JSON.stringify({ models: [
      { slug: 'gpt-5.4', visibility: 'list', priority: 2 },
      { slug: 'interno', visibility: 'hide', priority: 0 },
      { slug: '--model', visibility: 'list', priority: 0 },
      { slug: 'gpt-5.5', visibility: 'list', priority: 0 },
    ] }));
    expect(models).toEqual(['gpt-5.5', 'gpt-5.4']);
    const opts = { mcp: { command: 'diretor-mcp', args: [] }, cwd: '/ia', runtime: { models, imageToolFlag: false } };
    const fallback = codexArgs({ ...opts, model: 'gpt-6-luna', configuredModel: 'gpt-6.1-sol' });
    expect(fallback).toContain('model="gpt-5.5"');
    expect(fallback).not.toContain('view_image');
    expect(fallback).not.toContain('--sandbox');
    expect(fallback).toContain('default_permissions="diretor-chat"');
    expect(fallback).toContain('permissions.diretor-chat.filesystem={":minimal"="read"}');
    expect(codexArgs({ ...opts, model: 'gpt-5.4' })).toContain('model="gpt-5.4"');
    expect(codexArgs({ ...opts, model: 'default', configuredModel: 'gpt-5.4' })).toContain('model="gpt-5.4"');
  });

  it('Claude Code: texto e imagens vão pela entrada', () => {
    const msg = JSON.parse(claudeInput('deixa assim', [{ mime: 'image/png', data: 'AAAA' }]));
    expect(msg).toEqual({
      type: 'user',
      message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'deixa assim' }] },
    });
  });

  it('Codex: conector aprovado, sem mexer em arquivos, imagens depois do "-"', () => {
    const mcp = { command: 'C:\\Users\\Zé\\Diretor.exe', args: ['C:\\Users\\Zé\\server.cjs'], env: { ELECTRON_RUN_AS_NODE: '1' } };
    const a = codexArgs({ mcp, cwd: '/ia', sessionId: 't1', imageFiles: ['/ia/a.png'] });
    expect(a.slice(0, 2)).toEqual(['exec', '--json']);
    expect(a[a.indexOf('--sandbox') + 1]).toBe('read-only');
    // Sem terminal e sem abrir imagens do disco.
    const off = a.filter((_, i) => a[i - 1] === '--disable');
    expect(off).toEqual(['shell_tool', 'unified_exec', 'view_image']);
    const cfg = a.filter((_, i) => a[i - 1] === '-c');
    // O caminho do Windows vira um texto TOML com as barras escapadas.
    expect(cfg).toContain('mcp_servers.diretor.command="C:\\\\Users\\\\Zé\\\\Diretor.exe"');
    expect(cfg).toContain('mcp_servers.diretor.env={ELECTRON_RUN_AS_NODE="1"}');
    expect(cfg).toContain('mcp_servers.diretor.default_tools_approval_mode="approve"');
    expect(cfg).toContain('approval_policy="never"');
    expect(a.slice(-5)).toEqual(['resume', 't1', '-', '-i', '/ia/a.png']);
    expect(codexArgs({ mcp, cwd: '/ia' }).slice(-1)).toEqual(['-']);
  });
});

describe('ler a saída', () => {
  it('Codex: modelo recusado oferece a atualização sem tratar como falha de login', () => {
    const message = JSON.stringify({ error: { code: 'model_not_found', subreason: 'model_not_in_accessible_catalog' } });
    const events = parseCodexLine(JSON.stringify({ type: 'turn.failed', error: { message } }));
    expect(events).toEqual([expect.objectContaining({ type: 'error', fix: 'update_codex' }), { type: 'done', ok: false }]);
    expect(terminalScript('codex', 'update')).toContain('npm.cmd install -g @openai/codex@latest');
  });
  it('Claude Code: sessão, texto, ferramenta e fim', () => {
    expect(parseClaudeLine('{"type":"system","subtype":"init","session_id":"s1"}')).toEqual([{ type: 'session', id: 's1' }]);
    expect(
      parseClaudeLine(
        JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Fiz.' }, { type: 'tool_use', name: 'mcp__diretor__propose_edit', input: {} }] } }),
      ),
    ).toEqual([
      { type: 'text', text: 'Fiz.' },
      { type: 'tool', name: 'propose_edit' },
    ]);
    expect(parseClaudeLine('{"type":"result","subtype":"success","is_error":false,"result":"Fiz.","session_id":"s1"}')).toEqual([
      { type: 'session', id: 's1' },
      { type: 'done', ok: true },
    ]);
    expect(parseClaudeLine('{"type":"stream_event"}')).toEqual([]);
    expect(parseClaudeLine('não é json')).toEqual([]);
  });

  it('Claude Code: informa o modelo que está respondendo (no início e em cada resposta)', () => {
    expect(parseClaudeLine('{"type":"system","subtype":"init","session_id":"s1","model":"claude-opus-5-5"}')).toEqual([
      { type: 'session', id: 's1' },
      { type: 'model', id: 'claude-opus-5-5' },
    ]);
    expect(parseClaudeLine(JSON.stringify({ type: 'assistant', message: { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'Oi.' }] } }))).toEqual([
      { type: 'model', id: 'claude-sonnet-5-5' },
      { type: 'text', text: 'Oi.' },
    ]);
    // Resposta sintética (erro, sem modelo de verdade): nada de modelo.
    expect(parseClaudeLine(JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Oi.' }] } }))).toEqual([{ type: 'text', text: 'Oi.' }]);
  });

  it('Claude Code sem login: a mensagem de erro não aparece como resposta, só como erro', () => {
    expect(
      parseClaudeLine(
        JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] }, error: 'authentication_failed', is_api_error_message: true }),
      ),
    ).toEqual([]);
  });

  it('Claude Code sem login: o erro pede para entrar na conta', () => {
    const ev = parseClaudeLine('{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}');
    expect(ev).toEqual([
      { type: 'error', message: 'Not logged in · Please run /login', login: true },
      { type: 'done', ok: false },
    ]);
  });

  it('Codex: sessão, ferramenta, texto, fim e erros', () => {
    expect(parseCodexLine('{"type":"thread.started","thread_id":"t1"}')).toEqual([{ type: 'session', id: 't1' }]);
    expect(parseCodexLine('{"type":"item.started","item":{"id":"i","type":"mcp_tool_call","server":"diretor","tool":"get_context"}}')).toEqual([{ type: 'tool', name: 'get_context' }]);
    expect(parseCodexLine('{"type":"item.completed","item":{"id":"i","type":"agent_message","text":"Pronto."}}')).toEqual([{ type: 'text', text: 'Pronto.' }]);
    expect(parseCodexLine('{"type":"item.completed","item":{"id":"i","type":"reasoning","text":"pensando"}}')).toEqual([]);
    expect(parseCodexLine('{"type":"turn.completed","usage":{}}')).toEqual([{ type: 'done', ok: true }]);
    expect(parseCodexLine('{"type":"error","message":"Reconnecting... 2/5 (stream disconnected)"}')).toEqual([]);
    // Login do ChatGPT vencido: também oferece "Entrar na conta".
    const expired = parseCodexLine(
      '{"type":"turn.failed","error":{"message":"Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again."}}',
    );
    expect(expired[0]).toMatchObject({ type: 'error', login: true });
    expect(parseCodexLine('{"type":"turn.failed","error":{"message":"401 Unauthorized"}}')).toEqual([
      { type: 'error', message: '401 Unauthorized', login: true },
      { type: 'done', ok: false },
    ]);
  });

  it('programa que para sem explicar: mostra o fim do erro', () => {
    expect(exitMessage('codex', 1, 'linha 1\nError: algo deu errado\n')).toBe('O Codex parou: Error: algo deu errado');
    expect(exitMessage('codex', 1, 'linha 1\nlinha 2\n')).toBe('O Codex parou: linha 1 linha 2');
    expect(exitMessage('claude', 3, '')).toBe('O Claude Code parou sem responder (código 3).');
    // Com "Stack backtrace" depois, vale a linha do erro (é nela que se vê que a conversa sumiu).
    const bt = 'Error: thread/resume: thread/resume failed: no rollout found for thread id abc (code -32600)\n\nStack backtrace:\n   0: <unknown>\n   1: <unknown>\n';
    expect(exitMessage('codex', 1, bt)).toBe('O Codex parou: Error: thread/resume: thread/resume failed: no rollout found for thread id abc (code -32600)');
  });
});

describe('janela para instalar e entrar', () => {
  it('Claude Code: relê o PATH, instala pelo instalador oficial e depois pede o login', () => {
    const s = terminalScript('claude', 'install');
    expect(s.startsWith("$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine')")).toBe(true);
    expect(s).toContain('irm https://claude.ai/install.ps1 | iex');
    expect(s).toContain(".local\\bin\\claude.exe");
  });
  it('o caminho do programa chega por variável, nunca no texto do script', () => {
    expect(terminalScript('claude', 'login')).toContain('$env:DIRETOR_CLI');
    expect(terminalScript('codex', 'login')).toContain('& $env:DIRETOR_CLI login');
  });
  it('Codex sem Node.js: abre a página do Node em vez de falhar; depois entra pela pasta global do npm', () => {
    const s = terminalScript('codex', 'install');
    expect(s).toMatch(/Get-Command npm/);
    expect(s).toContain('npm install -g @openai/codex');
    expect(s).toContain("Join-Path (npm prefix -g).Trim() 'codex.cmd'");
  });
});

describe('Claude Code no Windows: Git Bash ou PowerShell', () => {
  const winEnv = {
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    ProgramW6432: 'C:\\Program Files',
    LOCALAPPDATA: 'C:\\Users\\Bruno\\AppData\\Local',
    SystemRoot: 'C:\\WINDOWS',
    Path: 'C:\\WINDOWS\\system32;C:\\WINDOWS',
  };
  const only = (...files: string[]) => (f: string) => files.includes(f);

  it('procura o Git for Windows instalado para todos e só para o usuário, sem repetir', () => {
    expect(gitBashCandidates(winEnv)).toEqual([
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
      'C:\\Users\\Bruno\\AppData\\Local\\Programs\\Git\\bin\\bash.exe',
    ]);
  });

  it('aponta o bash.exe do Git e põe a pasta do PowerShell no PATH (com o nome de chave que ele já tem)', () => {
    const userGit = 'C:\\Users\\Bruno\\AppData\\Local\\Programs\\Git\\bin\\bash.exe';
    expect(claudeShellEnv(winEnv, 'win32', only(userGit))).toEqual({
      CLAUDE_CODE_GIT_BASH_PATH: userGit,
      Path: 'C:\\WINDOWS\\system32;C:\\WINDOWS;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0',
    });
  });

  it('acha as pastas mesmo com os nomes das variáveis em maiúsculas (como o Windows aceita)', () => {
    const upper = { PROGRAMFILES: 'C:\\Program Files', SYSTEMROOT: 'C:\\WINDOWS', PATH: 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0' };
    expect(claudeShellEnv(upper, 'win32', only('C:\\Program Files\\Git\\bin\\bash.exe'))).toEqual({
      CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Program Files\\Git\\bin\\bash.exe',
    });
  });

  it('não mexe no que já está certo', () => {
    const env = { ...winEnv, Path: 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\;C:\\WINDOWS', CLAUDE_CODE_GIT_BASH_PATH: 'D:\\Git\\bin\\bash.exe' };
    expect(claudeShellEnv(env, 'win32', only('D:\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\bin\\bash.exe'))).toEqual({});
  });

  it('sem Git instalado, só garante o PowerShell; fora do Windows, nada', () => {
    expect(claudeShellEnv({ ...winEnv, Path: '' }, 'win32', () => false)).toEqual({ Path: 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0' });
    expect(claudeShellEnv(winEnv, 'linux', () => true)).toEqual({});
  });

  it('quando o Claude Code não abre por falta do Git, o chat diz o que fazer e oferece instalar', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'diretor-sem-git-'));
    try {
      const fake = join(dir, 'claude.cjs');
      // A mensagem do Claude Code de verdade, na saída de erro, antes de qualquer JSON.
      writeFileSync(
        fake,
        "process.stderr.write('Claude Code on Windows requires either Git for Windows (for bash) or PowerShell. Install one of:\\n  - Git for Windows: https://git-scm.com/downloads/win\\n'); process.exit(1);",
      );
      const events: AiEvent[] = [];
      await new Promise<void>((done) => {
        runAssistant({
          kind: 'claude',
          launch: { path: fake, command: process.execPath, args: [fake], env: { ELECTRON_RUN_AS_NODE: '1' } },
          args: [],
          input: '',
          cwd: dir,
          onEvent: (ev) => {
            events.push(ev);
            if (ev.type === 'done') done();
          },
        });
      });
      expect(events).toEqual([{ type: 'error', message: NO_SHELL_MESSAGE, fix: 'git' }, { type: 'done', ok: false }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a janela do Claude Code garante o Git antes de instalar ou entrar, e diz ao Claude onde está o bash', () => {
    for (const action of ['install', 'login'] as const) {
      const s = terminalScript('claude', action);
      expect(s.indexOf('Find-DiretorGitBash')).toBeLessThan(s.indexOf('Entre na sua conta do Claude'));
      expect(s).toContain('winget install --id Git.Git -e --source winget');
      expect(s).toContain('$env:CLAUDE_CODE_GIT_BASH_PATH = $bash');
      expect(s).toContain("https://git-scm.com/downloads/win");
      expect(s).toContain('WindowsPowerShell\\v1.0');
    }
    // "Instalar o Git" (do chat): só o Git, sem reinstalar o Claude Code nem pedir login.
    const git = terminalScript('claude', 'git');
    expect(git).toContain('winget install --id Git.Git');
    expect(git).not.toContain('install.ps1');
    expect(git).not.toContain('Entre na sua conta');
    // O Codex não precisa do Git.
    expect(terminalScript('codex', 'login')).not.toContain('Git');
  });

  // No Windows de verdade (o CI tem o Git for Windows instalado): o PowerShell do Windows lê os
  // scripts sem erro de sintaxe e acha o mesmo bash.exe que o Diretor passa ao Claude Code.
  const ps = (command: string, env: Record<string, string> = {}) =>
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], {
      encoding: 'utf8',
      env: { ...process.env, ...env },
      timeout: 60_000,
    });

  it.runIf(process.platform === 'win32')('os scripts da janela não têm erro de sintaxe no PowerShell do Windows', () => {
    const scripts = [
      terminalScript('claude', 'install'),
      terminalScript('claude', 'login'),
      terminalScript('claude', 'git'),
      terminalScript('codex', 'install'),
      terminalScript('codex', 'login'),
      terminalScript('codex', 'update'),
    ];
    for (const script of scripts) {
      const r = ps(
        '$e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:DIRETOR_SCRIPT, [ref]$null, [ref]$e); if ($e.Count) { $e | ForEach-Object { $_.Message }; exit 1 }',
        { DIRETOR_SCRIPT: script },
      );
      expect(r.status, `${r.stdout}${r.stderr}\n${script}`).toBe(0);
    }
  });

  it.runIf(process.platform === 'win32')('acha o Git Bash instalado, no PowerShell e no Diretor', () => {
    const r = ps(`${FIND_GIT_BASH_PS}; Find-DiretorGitBash`);
    const found = r.stdout.trim();
    expect(found, r.stderr).toMatch(/\\Git\\bin\\bash\.exe$/i);
    expect(existsSync(found)).toBe(true);
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'claude_code_git_bash_path') delete env[k];
    const names = Object.keys(env).filter((k) => /^(programfiles|programw6432|localappdata)/i.test(k));
    expect(claudeShellEnv(env).CLAUDE_CODE_GIT_BASH_PATH?.toLowerCase(), `variáveis: ${names.join(', ')}`).toBe(found.toLowerCase());
  });
});

describe('apagar a conversa antiga ("Nova conversa")', () => {
  it('a pasta de transcrições do Claude Code vem do caminho do chat, com tudo que não é letra ou número virando "-"', () => {
    expect(claudeChatDir('C:\\Users\\Ana Lu\\AppData\\Roaming\\Diretor\\ia', { USERPROFILE: 'C:\\Users\\Ana Lu' })).toBe(
      join('C:\\Users\\Ana Lu', '.claude', 'projects', 'C--Users-Ana-Lu-AppData-Roaming-Diretor-ia'),
    );
    expect(claudeChatDir('/casa/.config/Diretor/ia', { HOME: '/casa' })).toBe(join('/casa', '.claude', 'projects', '-casa--config-Diretor-ia'));
    expect(claudeChatDir('/casa/ia', { HOME: '/casa', CLAUDE_CONFIG_DIR: '/outro/claude' })).toBe(join('/outro/claude', 'projects', '-casa-ia'));
  });

  it('acha os rollouts do Codex pelas pastas de data, só os das conversas pedidas', () => {
    const dir = mkdtempSync(join(tmpdir(), 'diretor-codex-'));
    try {
      const day = join(dir, 'sessions', '2026', '12', '10');
      mkdirSync(day, { recursive: true });
      const mine = join(day, 'rollout-2026-12-10T21-00-00-11111111-2222-3333-4444-555555555555.jsonl');
      const other = join(day, 'rollout-2026-12-10T22-00-00-99999999-8888-7777-6666-555555555555.jsonl');
      writeFileSync(mine, '{}');
      writeFileSync(other, '{}');
      expect(codexRolloutFiles(join(dir, 'sessions'), ['11111111-2222-3333-4444-555555555555'])).toEqual([mine]);
      expect(codexRolloutFiles(join(dir, 'sessions'), [])).toEqual([]);
      expect(codexRolloutFiles(join(dir, 'nao-existe'), ['11111111-2222-3333-4444-555555555555'])).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Claude: apaga só as transcrições da conversa, sem tocar nas dos outros projetos nem nas de outras pastas', () => {
    const config = mkdtempSync(join(tmpdir(), 'diretor-claude-'));
    try {
      const cwd = '/dados/Diretor/ia';
      const chatDir = join(config, 'projects', '-dados-Diretor-ia');
      const otherDir = join(config, 'projects', '-casa-meu-projeto');
      mkdirSync(chatDir, { recursive: true });
      mkdirSync(otherDir, { recursive: true });
      writeFileSync(join(chatDir, 'aaaa.jsonl'), '{}');
      mkdirSync(join(chatDir, 'aaaa'));
      writeFileSync(join(chatDir, 'outro-projeto.jsonl'), '{}');
      writeFileSync(join(otherDir, 'b.jsonl'), '{}');
      expect(forgetChatSessions('claude', ['aaaa'], cwd, { CLAUDE_CONFIG_DIR: config })).toBe(true);
      expect(existsSync(join(chatDir, 'aaaa.jsonl'))).toBe(false);
      expect(existsSync(join(chatDir, 'aaaa'))).toBe(false);
      expect(existsSync(join(chatDir, 'outro-projeto.jsonl'))).toBe(true);
      expect(existsSync(join(otherDir, 'b.jsonl'))).toBe(true);
      // Sem nada para apagar (conversa que nunca respondeu): continua dando certo.
      expect(forgetChatSessions('claude', [], cwd, { CLAUDE_CONFIG_DIR: config })).toBe(true);
    } finally {
      rmSync(config, { recursive: true, force: true });
    }
  });

  it('Codex: apaga só os rollouts da conversa, pelos ids', () => {
    const home = mkdtempSync(join(tmpdir(), 'diretor-codex-home-'));
    try {
      const day = join(home, 'sessions', '2026', '12', '10');
      mkdirSync(day, { recursive: true });
      const mine = join(day, 'rollout-2026-12-10T21-00-00-11111111-2222-3333-4444-555555555555.jsonl');
      const other = join(day, 'rollout-2026-12-10T22-00-00-99999999-8888-7777-6666-555555555555.jsonl');
      writeFileSync(mine, '{}');
      writeFileSync(other, '{}');
      expect(forgetChatSessions('codex', ['11111111-2222-3333-4444-555555555555'], '/qualquer', { CODEX_HOME: home })).toBe(true);
      expect(existsSync(mine)).toBe(false);
      expect(existsSync(other)).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
