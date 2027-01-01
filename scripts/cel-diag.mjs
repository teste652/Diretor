// Teste de ponta a ponta no aplicativo Electron real (roteiro da especificação).
// Em Linux sem tela: xvfb-run -a node scripts/e2e.mjs
// Gera capturas e o MP4 exportado em .test-output/.
// Com DIRETOR_APP=<caminho do Diretor.exe instalado>, testa o app instalado pelo
// instalador (ffmpeg e servidor do Claude que vêm dentro dele) em vez da cópia de desenvolvimento.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');
const electronPath = require('electron');

function findFfmpeg() {
  if (process.env.DIRETOR_FFMPEG) return process.env.DIRETOR_FFMPEG;
  try {
    const p = require('ffmpeg-static');
    if (p && existsSync(p)) return p;
  } catch {
    /* ffmpeg-static é opcional */
  }
  return 'ffmpeg';
}
const FFMPEG = findFfmpeg();

// Nunca fica preso: se algo travar (no CI, por exemplo), falha com mensagem.
// Com a renderização automática, o roteiro completo pode levar mais tempo no CI;
// o teto ainda protege contra travamentos reais.
setTimeout(() => {
  console.error('✗ Tempo esgotado: o roteiro ficou preso por mais de 30 minutos.');
  process.exit(2);
}, 30 * 60_000).unref();

const out = resolve('.test-cel');
// Uma execução interrompida pode ter deixado um arquivo imutável (veja holdFile): solta antes de limpar.
if (process.platform === 'linux' && existsSync(out)) spawnSync('chattr', ['-R', '-i', out], { stdio: 'ignore' });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const bridgeFile = join(out, 'bridge.json');
// Nome com espaço e acentos, como os arquivos de verdade.
const src = join(out, 'vídeo de teste ação.mp4');
const results = [];
const skipped = [];
const skip = (name, why) => {
  skipped.push(name);
  console.log(`– ${name} — pulada: ${why}`);
};
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok, extra });
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};
// Vídeo grande que já foi conferido sai da pasta (o artefato do CI fica leve); se a verificação falhou, fica para olhar.
const dropIfOk = (file, ok) => {
  if (!ok) return;
  try {
    rmSync(file, { force: true });
  } catch {
    /* preso no Windows: fica para o artefato */
  }
};
const frameOf = (file, n, png) => execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', png]);
const psnr = (a, b, crop, scale) => {
  const lavfi = crop ? `[0]crop=${crop}[a];[1]crop=${crop}[b];[a][b]psnr` : scale ? `[0]scale=${scale}[a];[a][1]psnr` : 'psnr';
  const r = spawnSync(FFMPEG, ['-hide_banner', '-i', a, '-i', b, '-lavfi', lavfi, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const v = /average:([\d.]+|inf)/.exec(r)?.[1];
  return v === 'inf' ? 99 : Number(v);
};

// MP4 curto de teste: 6 s, 1280x720, 30 fps, com áudio. O testsrc2 escreve o número do quadro no canto superior esquerdo.
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=6', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]);

// O app instalado (teste do instalador) ou a cópia de desenvolvimento.
const installed = process.env.DIRETOR_APP ? resolve(process.env.DIRETOR_APP) : null;
if (installed && !existsSync(installed)) {
  console.error(`✗ DIRETOR_APP aponta para um arquivo que não existe: ${installed}`);
  process.exit(2);
}

// Um perfil de usuário de mentira, com um Claude Desktop já usado: o botão "Conectar" grava nele.
// A configuração tem outro servidor e preferências (com BOM e CRLF, como o Bloco de Notas grava).
// No Windows, como o Claude Desktop 4 deixa: os dados em %LOCALAPPDATA%\Claude-Data\claude_<editor>,
// e as pastas antigas (pacote MSIX e %APPDATA%\Claude) só com a marca de mudança e uma
// configuração velha, que o Claude não lê mais e que têm de ficar intactas.
const profile = join(out, 'perfil');
const profileEnv =
  process.platform === 'win32'
    ? { APPDATA: join(profile, 'Roaming'), LOCALAPPDATA: join(profile, 'Local') }
    : process.platform === 'darwin'
      ? {}
      : { XDG_CONFIG_HOME: join(profile, 'config') };
const claudeDirs =
  process.platform === 'win32'
    ? [join(profile, 'Local', 'Claude-Data', 'claude_pzs8sxrjxfjjc')]
    : process.platform === 'darwin'
      ? []
      : [join(profile, 'config', 'Claude')];
const claudeLeft =
  process.platform === 'win32' ? [join(profile, 'Local', 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude'), join(profile, 'Roaming', 'Claude')] : [];
const claudeBefore = '\uFEFF{\r\n  "preferences": { "e2e": true },\r\n  "mcpServers": { "outro": { "command": "outro.exe", "args": [] } }\r\n}\r\n';
const claudeStale = '{"mcpServers":{}}';
for (const d of claudeDirs) mkdirSync(d, { recursive: true });
if (claudeDirs[0]) writeFileSync(join(claudeDirs[0], 'claude_desktop_config.json'), claudeBefore);
for (const d of claudeLeft) {
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, '.user-data-left.claude_pzs8sxrjxfjjc'), '');
  writeFileSync(join(d, 'claude_desktop_config.json'), claudeStale);
}

// Perfil próprio do Electron: não esbarra num Diretor de verdade aberto na mesma máquina.
// Sem CLAUDE_USER_DATA_DIR: ele mandaria o Conectar gravar na pasta de um Claude Desktop de verdade.
const appEnv = Object.fromEntries(Object.entries({ ...process.env, ...profileEnv }).filter(([k]) => k.toUpperCase() !== 'CLAUDE_USER_DATA_DIR'));
// O chat do painel usa um Claude Code e um Codex de mentira (scripts/ia-simulada.mjs), sem conta nem internet.
const iaLog = join(out, 'ia-simulada.jsonl');
const iaFake = resolve('scripts', 'ia-simulada.mjs');
const vozSimulada = 'adiciona um título bem grande escrito OLÁ';
// As pastas onde o Claude Code e o Codex guardam as conversas: aqui, de mentira ("Nova conversa" apaga nelas).
const claudeConfigDir = join(profile, 'claude-code');
const codexHome = join(profile, 'codex');
Object.assign(appEnv, {
  DIRETOR_BRIDGE_FILE: bridgeFile,
  DIRETOR_USER_DATA: join(out, 'perfil-electron'),
  DIRETOR_CLAUDE_CLI: iaFake,
  DIRETOR_CODEX_CLI: iaFake,
  DIRETOR_IA_LOG: iaLog,
  DIRETOR_STT_SIMULADO: vozSimulada,
  // Os projetos se salvam sozinhos: aqui, numa pasta do teste (no app de verdade, Documentos/Diretor/Projetos).
  DIRETOR_PROJECTS_DIR: join(out, 'projetos'),
  // Fontes do usuário: uma pasta do teste, vazia (no app de verdade, Documentos/Diretor/Fontes).
  DIRETOR_FONTS_DIR: join(out, 'fontes'),
  // Só um pedaço do vídeo: partes de 256 KB (no app, 10 MB), para o vídeo de teste ter várias.
  DIRETOR_PEDACO_PARTE: String(256 * 1024),
  // Recortar sozinho: um modelo de mentira (o que é vermelho é pessoa), sem baixar a IA.
  DIRETOR_CUTOUT_MODEL: resolve('tests', 'modelos', 'recorte-de-mentira.onnx'),
  CLAUDE_CONFIG_DIR: claudeConfigDir,
  CODEX_HOME: codexHome,
});
if (installed) delete appEnv.DIRETOR_FFMPEG; // o app instalado tem de usar o ffmpeg que vem com ele
// ---------- O Diretor no celular: ligar a conta, o QR code, pedir, a IA editar sozinha, o vídeo leve e a volta ----------
// A Cloudflare é de mentira (scripts/caixa-simulada.mjs), mas roda o programa que o Diretor manda de verdade para ela.
{
  const { fakeCloudflare } = await import('./caixa-simulada.mjs');
  const nuvem = await fakeCloudflare({ r2: false });
  const dados = join(out, 'celular-perfil');
  const pasta = join(out, 'celular-projetos');
  const iaCel = join(out, 'celular-ia.jsonl');
  const envC = { ...appEnv, DIRETOR_BRIDGE_FILE: join(out, 'celular-ponte.json'), DIRETOR_USER_DATA: dados, DIRETOR_PROJECTS_DIR: pasta, DIRETOR_IA_LOG: iaCel, DIRETOR_CELULAR_API: nuvem.apiUrl, DIRETOR_CELULAR_CAIXA: nuvem.boxUrl, DIRETOR_CELULAR_MS: '500' };
  const token = 'token-de-teste-com-tamanho-certo';
  nuvem.state.token = token;
  const t0 = () => new Date().toISOString().slice(14, 23);
  const quem = (q) => {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'electron|node|ffmpeg' } | ForEach-Object { \"$($_.ProcessId) pai=$($_.ParentProcessId) $($_.Name) $($_.CommandLine)\" }"], { encoding: 'utf8' });
    console.log(t0(), q, 'PROCESSOS\n' + r.stdout.split('\n').map((l) => l.slice(0, 260)).join('\n'));
    const h = spawnSync('handle64.exe', ['-accepteula', '-nobanner', 'celular-perfil'], { encoding: 'utf8' });
    console.log(t0(), 'PRESOS\n' + (h.stdout ?? String(h.error)).slice(0, 5000));
  };
  const abrir = async () => {
    let a;
    for (let n = 1; ; n++) {
      try {
        a = await _electron.launch({
          executablePath: electronPath,
          args: ['dist/main/main.cjs', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
          env: envC,
        });
        console.log(t0(), 'ABRIU na tentativa', n);
        break;
      } catch (e) {
        console.log(t0(), 'NAO ABRIU', n, String(e).split('\n')[0]);
        if (n === 1 || n === 20) quem('falhou');
        if (n > 60) throw e;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    const p = await a.firstWindow();
    await p.waitForFunction(() => !!window.__diretor?.phoneStudio?.get().info);
    // Ninguém espera dois minutos no teste.
    await p.evaluate(() => Object.assign(window.__diretor.phoneTimes, { sameProject: 300, otherProject: 300, retryLimit: 1500, retryHiccup: 1000 }));
    return [a, p];
  };
  let [appC, pc] = await abrir();
  const novo = async (name) => {
    await pc.evaluate(() => window.__diretor.createNew({ id: '9x16', label: 'x', hint: '', width: 360, height: 640 }, 30));
    const r = await pc.evaluate(
      ([path, name]) =>
        window.__diretor.session.dispatch([
          { op: 'renameProject', name },
          { op: 'addMedia', media: { id: 'v', path, name: 'video.mp4', duration: 6, width: 1280, height: 720, hasAudio: true } },
          { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'v', start: 0, duration: 3, in: 0 } },
        ]),
      [src, name],
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
    await pc.evaluate(() => window.__diretor.flushProjects());
    await pc.evaluate(() => window.__diretor.updateThumb(true));
  };
  await novo('Primeiro');
  await novo('Segundo');
  await pc.evaluate(() => window.__diretor.showProjects());

  // Ligar a conta: o R2 ainda desligado diz o que falta; depois liga.
  await pc.getByTestId('phone-open').click();
  await pc.getByTestId('phone-token').fill(token);
  await pc.getByTestId('phone-connect').click();
  const semR2 = await pc.getByTestId('phone-error').textContent({ timeout: 15_000 });
  await pc.screenshot({ path: join(out, 'celular-1-ligar.png') });
  nuvem.state.r2 = true;
  await pc.getByTestId('phone-connect').click();
  await pc.getByTestId('phone-alone').waitFor({ timeout: 30_000 });
  const cfg = readFileSync(join(dados, 'celular', 'config.json'), 'utf8');
  check('celular: a conta liga, e sem o R2 diz o que falta', /R2/.test(semR2) && nuvem.state.uploads === 1 && nuvem.state.enabled && /^diretor-/.test(nuvem.state.subdomain ?? ''), JSON.stringify({ semR2, uploads: nuvem.state.uploads, sub: nuvem.state.subdomain, cfg: cfg.length }));
  const regioes = await pc.getByTestId('phone-dialog').evaluate((d) => [d, ...d.querySelectorAll('button')].map((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region')));
  await pc.getByTestId('phone-pair').click();
  const link = await pc.getByTestId('phone-qr').getAttribute('data-url');
  await pc.screenshot({ path: join(out, 'celular-2-qr.png') });

  // O celular: uma janela à parte, do tamanho da tela do A03, só com o site.
  // O celular é outro aparelho: fica num processo à parte, que não cai quando o Diretor é derrubado.
  const celMain = join(out, 'celular-aparelho.cjs');
  writeFileSync(celMain, "const { app } = require('electron');\napp.setPath('userData', process.env.APARELHO);\napp.on('window-all-closed', () => undefined);\n");
  const aparelho = await _electron.launch({ executablePath: electronPath, args: [celMain, ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'], env: { ...appEnv, APARELHO: join(out, 'celular-aparelho') } });
  const abrirCelular = async (url) => {
    const quando = aparelho.waitForEvent('window');
    await aparelho.evaluate(({ BrowserWindow }, u) => void new BrowserWindow({ width: 360, height: 720, useContentSize: true, webPreferences: { partition: 'persist:celular', sandbox: true, backgroundThrottling: false } }).loadURL(u), url);
    return quando;
  };
  let cel = await abrirCelular(link);
  await cel.getByTestId('phone-project').first().waitFor({ timeout: 20_000 });
  // O QR code some quando o celular entra.
  const entrou = await pc.getByTestId('phone-qr').waitFor({ state: 'detached', timeout: 15_000 }).then(() => true, () => false);
  await pc.getByTestId('phone-alone').click();
  await pc.waitForFunction(() => window.__diretor.phoneStudio.get().info.alone);
  await pc.screenshot({ path: join(out, 'celular-3-ligado.png') });
  await pc.getByTestId('phone-close').click();
  const nomes = await cel.evaluate(() => [...document.querySelectorAll('[data-testid=phone-project] b')].map((b) => b.textContent));
  check('celular: o QR code liga o celular, que mostra os projetos', entrou && nomes.includes('Primeiro') && nomes.includes('Segundo') && regioes.every((r) => r === 'no-drag'), JSON.stringify({ entrou, nomes, regioes: [...new Set(regioes)] }));

  const naTela = (texto, ms = 90_000) => cel.getByTestId('phone-result').filter({ hasText: texto }).waitFor({ timeout: ms }).then(() => true, () => false);
  const marcar = async (at, text) => {
    await cel.evaluate((t) => void (document.querySelector('video').currentTime = t), at);
    await cel.waitForFunction((t) => Math.abs(document.querySelector('video').currentTime - t) < 0.05, at);
    await cel.getByTestId('phone-mark').click();
    await cel.getByTestId('phone-mark-text').fill(text);
    await cel.getByTestId('phone-mark-save').click();
  };
  const estado = () => pc.evaluate(() => ({ nome: window.__diretor.session.project.name, aberto: window.__diretor.projects.isOpen(), titulos: window.__diretor.session.project.clips.filter((c) => c.kind === 'title').map((c) => [c.text, Math.round(c.start * 10) / 10]), etiquetas: (window.__diretor.session.project.tags ?? []).length, suja: window.__diretor.session.dirty }));
  const primeiro = () => cel.getByTestId('phone-project').filter({ hasText: 'Primeiro' });

  // Sem vídeo ainda: o celular pede, e o Diretor gera sem trocar o projeto que está aberto.
  await primeiro().click();
  await cel.getByTestId('phone-make-video').click();
  await cel.getByTestId('phone-work').waitFor();
  const gerou = await naTela('Versão 1 pronta');
  const antes = await estado();
  await cel.getByTestId('phone-more').click();
  await cel.getByTestId('phone-video').waitFor();
  const leve = await cel.waitForFunction(() => document.querySelector('video').videoWidth && { w: document.querySelector('video').videoWidth, h: document.querySelector('video').videoHeight, d: document.querySelector('video').duration }, null, { timeout: 15_000 }).then((h) => h.jsonValue());
  check('celular: o vídeo leve é gerado sem abrir o projeto e toca no celular', gerou && antes.nome === 'Segundo' && leve.w === 360 && leve.h === 640 && Math.abs(leve.d - 3) < 0.2, JSON.stringify({ gerou, antes, leve }));

  // Duas marcações e um pedido geral: a IA abre o projeto, edita e manda a versão nova, sem ninguém aceitar nada.
  await marcar(2, 'impossível de fazer');
  await marcar(1, 'põe um título aqui');
  await cel.getByTestId('phone-general').click();
  await cel.getByTestId('phone-general-text').fill('Deixa mais rápido');
  await cel.getByTestId('phone-general-save').click();
  await cel.screenshot({ path: join(out, 'celular-4-marcas.png') });
  await cel.getByTestId('phone-send').click();
  await pc.getByTestId('phone-pill').waitFor({ timeout: 20_000 });
  await pc.screenshot({ path: join(out, 'celular-5-editando.png') });
  const pronta = await naTela('Versão 2 pronta');
  const respostas = await cel.getByTestId('phone-result').innerText();
  const depois = await estado();
  await cel.screenshot({ path: join(out, 'celular-6-pronto.png') });
  const ia = readFileSync(iaCel, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const feito = ia.find((l) => l.celular);
  check(
    'celular: a IA edita sozinha, sem cartão nem roteiro, e responde marcação por marcação',
    pronta && depois.nome === 'Primeiro' && JSON.stringify(depois.titulos) === '[["PEDIDO 1",1]]' && depois.etiquetas === 0 && feito?.roteiro === 'skipped' && feito.etiquetas?.length === 2 && /Pus o título PEDIDO 1/.test(respostas) && /Não deu: isso faz parte do vídeo gravado/i.test(respostas) && /Deixei como está/.test(respostas),
    JSON.stringify({ pronta, depois, feito, respostas }),
  );

  // Um toque volta para a versão de antes.
  await cel.getByTestId('phone-back-version').click();
  const voltou = await naTela('Versão 1 pronta');
  const v1 = await estado();
  check('celular: um toque volta para a versão de antes', voltou && v1.nome === 'Primeiro' && v1.titulos.length === 0 && !v1.suja, JSON.stringify({ voltou, v1 }));
  await cel.getByTestId('phone-more').click();

  // O uso do Claude acaba no meio: o projeto volta ao de antes, o celular avisa, e a fila continua lá depois de reabrir o Diretor.
  await cel.getByTestId('phone-video').waitFor();
  await marcar(1, 'limite-teste');
  await pc.evaluate(() => void (window.__diretor.phoneTimes.retryLimit = 3_600_000));
  await cel.getByTestId('phone-send').click();
  const avisou = await cel.getByTestId('phone-work').filter({ hasText: 'O uso do Claude acabou' }).waitFor({ timeout: 60_000 }).then(() => true, () => false);
  const limpo = await estado();
  const metade = JSON.parse(readFileSync(iaCel, 'utf8').trim().split('\n').pop()).celular?.steps?.[0]?.status;
  // O que a pessoa faz no computador enquanto o pedido espera continua lá na tentativa seguinte (que também para no limite).
  const tentativa = () => pc.evaluate(() => window.__diretor.phoneStudio.get().info.tasks[0].job.retryAt ?? 0);
  const primeira = await tentativa();
  await pc.evaluate(async () => {
    window.__diretor.session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'meu', text: 'MEU', start: 2, duration: 1 } }]);
    await window.__diretor.flushProjects();
    window.__diretor.phoneStudio.now(window.__diretor.phoneStudio.get().info.tasks[0].job.id);
  });
  await pc.waitForFunction((t) => (window.__diretor.phoneStudio.get().info.tasks[0].job.retryAt ?? 0) > t && !window.__diretor.phoneStudio.get().current, primeira, { timeout: 60_000 });
  const meu = await estado();
  check('celular: o que foi mexido no computador enquanto o pedido esperava não se perde', JSON.stringify(meu.titulos) === '[["MEU",2]]' && meu.etiquetas === 0, JSON.stringify(meu));
  await pc.evaluate(async () => {
    window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'meu' }]);
    await window.__diretor.flushProjects();
    await window.diretor.phoneCurrent(window.__diretor.phoneStudio.get().info.tasks[0].job.project, 1);
  });
  await cel.close();
  await appC.close();
  [appC, pc] = await abrir();
  const fila = await pc.evaluate(() => window.__diretor.phoneStudio.get().info.tasks.map((t) => [t.projectName, t.job.step]));
  await pc.getByTestId('phone-open').click();
  await pc.screenshot({ path: join(out, 'celular-7-fila.png') });
  await pc.getByTestId('phone-queue').getByText('Tirar').click();
  await pc.waitForFunction(() => !window.__diretor.phoneStudio.get().info.tasks.length);
  check('celular: sem uso do Claude, nada fica pela metade e o pedido espera na fila, mesmo reabrindo o Diretor', metade === 'accepted' && avisou && limpo.titulos.length === 0 && JSON.stringify(fila) === '[["Primeiro","limit"]]', JSON.stringify({ metade, avisou, limpo, fila }));

  // Parar no computador: o projeto fica como era.
  await pc.getByTestId('phone-close').click();
  cel = await abrirCelular(nuvem.boxUrl);
  await primeiro().click();
  await cel.getByTestId('phone-more').click({ timeout: 10_000 });
  await cel.getByTestId('phone-video').waitFor();
  await marcar(1, 'devagar-teste');
  await cel.getByTestId('phone-send').click();
  await pc.getByTestId('phone-pill').filter({ hasText: 'A IA está editando' }).waitFor({ timeout: 30_000 });
  // O computador desliga no meio da edição: ao voltar, o pedido começa de novo sozinho, sem ninguém pedir.
  // No Windows, appC.process() é o cmd que abriu o app: derruba o processo principal pelo número dele e espera acabar,
  // senão o Diretor novo acha que já há um aberto e sai.
  // Com as etiquetas do pedido já gravadas no arquivo.
  await pc.evaluate(() => window.__diretor.flushProjects());
  const principal = await appC.evaluate(() => process.pid);
  const morto = new Promise((r) => appC.process().once('exit', r));
  process.kill(principal, 'SIGKILL');
  await morto;
  console.log(t0(), 'morreu');
  [appC, pc] = await abrir();
  const retomou = await pc.getByTestId('phone-pill').filter({ hasText: 'A IA está editando' }).waitFor({ timeout: 30_000 }).then(() => true, () => false);
  cel = await abrirCelular(nuvem.boxUrl);
  await primeiro().click();
  check('celular: desligado no meio de um pedido, o Diretor recomeça ele sozinho ao abrir', retomou);
  await pc.getByTestId('phone-stop').click();
  const parou = await naTela('O pedido não deu certo', 30_000);
  const parado = await estado();
  check('celular: Parar no computador encerra o pedido e nada muda no projeto', parou && parado.titulos.length === 0 && parado.etiquetas === 0, JSON.stringify({ parou, parado }));

  // Desligar: a nuvem fica vazia, e o celular não entra mais.
  await pc.evaluate(() => window.__diretor.showProjects());
  await pc.getByTestId('phone-open').click();
  await pc.getByTestId('phone-off').click();
  await pc.getByTestId('phone-off-ok').click();
  await pc.getByTestId('phone-token').waitFor({ timeout: 15_000 });
  check('celular: desligar apaga tudo da nuvem', nuvem.bucket.files.size === 0 && !nuvem.state.bucketMade && !nuvem.state.script, JSON.stringify({ sobra: [...nuvem.bucket.files.keys()] }));
  await cel.close();
  await aparelho.close();
  await appC.close();
  nuvem.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} verificações passaram.${skipped.length ? ` ${skipped.length} pulada(s) neste sistema: ${skipped.join('; ')}.` : ''}`);
process.exit(failed.length ? 1 : 0);

