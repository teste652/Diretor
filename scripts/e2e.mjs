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

const out = resolve('.test-output');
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
const app = await _electron.launch({
  executablePath: installed ?? electronPath,
  // --no-sandbox só no Linux do contêiner (roda como root); no Windows o sandbox fica ligado.
  // Microfone de mentira: o botão de voz grava sem pedir permissão nem precisar de microfone de verdade.
  args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  env: appEnv,
});
const page = await app.firstWindow();
await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
await page.waitForFunction(() => !!window.__diretor);
const ev = (fn, arg) => page.evaluate(fn, arg);
// O mapa da linha do tempo fica escondido quase o teste todo (os blocos de antes dele medem as faixas na altura de
// sempre); o bloco "Linha do tempo grande" mostra, confere e esconde de novo.
await ev(() => window.__diretor.timelineView.setMap(false));
const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) });
const settled = () => page.evaluate(() => window.__diretor.previewSettled());
/** Abre o painel do Adicionar (se estiver fechado) numa área: titulos, formas, desenhos, pecas, vidro, fundos ou mapas. */
const openAdd = async (area, pg = page) => {
  if (!(await pg.getByTestId('add-panel').count())) await pg.getByTestId('add-menu').click();
  await pg.getByTestId(`add-area-${area}`).click();
};
/** Um item do menu Ver da linha do tempo (o menu fica aberto depois das chaves: aqui, fecha). */
const viewMenu = async (id) => {
  if (!(await page.getByTestId(id).count())) await page.getByTestId('timeline-view').click();
  await page.getByTestId(id).click();
  if (await page.getByTestId(id).count()) await page.getByTestId('timeline-view').click();
};
check('ponte segura com o processo principal (preload em sandbox)', await ev(() => typeof window.diretor?.probeMedia === 'function' && typeof window.require === 'undefined'));

// O motor de voz real (parakeet-cli do whisper.cpp) logo no começo: as exportações do roteiro completo podem demorar.
// Com DIRETOR_VOICE_TEST_MODEL (o CI baixa um modelo Parakeet), ele abre o modelo e transcreve de verdade.
// No Linux do contêiner o motor não vem (o Diretor é para Windows): o teste só vale no Windows.
const sttBase = await ev(() => window.diretor.voiceSelfTest());
check(
  `voz: o motor que vem com o Diretor ${sttBase.help ? 'carrega (programa e DLLs)' : 'abre o modelo e transcreve'}`,
  sttBase.ok || (process.platform !== 'win32' && !sttBase.installed),
  JSON.stringify(sttBase),
);

// ---------- Tela Projetos: a primeira ao abrir o Diretor ----------
// O Claude fala com o editor pela ponte (o mesmo caminho do servidor MCP): sem projeto aberto, a resposta pede para abrir um.
const projectsDir = appEnv.DIRETOR_PROJECTS_DIR;
const bridgeCall = async (method, params = {}) => {
  for (let i = 0; i < 100 && !existsSync(bridgeFile); i++) await new Promise((r) => setTimeout(r, 100));
  const info = JSON.parse(readFileSync(bridgeFile, 'utf8'));
  const res = await fetch(`http://127.0.0.1:${info.port}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${info.token}` },
    body: JSON.stringify({ method, params }),
  });
  return (await res.json()).result;
};
await page.waitForSelector('[data-testid=projects-home]', { timeout: 15_000 });
await page.waitForSelector('[data-testid=projects-empty]', { timeout: 10_000 });
const homeStart = await ev(() => ({ open: window.__diretor.projects.isOpen(), editorInert: document.querySelector('.app')?.hasAttribute('inert') }));
await shot('projetos-0-vazia');
const noProject = await bridgeCall('get_context');
const noProjectStatus = await bridgeCall('status');
check(
  'ao abrir, aparece a tela Projetos (vazia) e o Claude sem projeto aberto recebe "abra um projeto"',
  !homeStart.open && homeStart.editorInert && noProject?.error === 'no_project' && /abrir um projeto/.test(noProject.message ?? '') && noProjectStatus?.editor === 'aberto' && noProjectStatus?.project === null,
  JSON.stringify({ homeStart, noProject, noProjectStatus }),
);
await page.getByTestId('projects-new').click();
await page.getByRole('dialog', { name: /Novo projeto/ }).getByTestId('format-auto').click();
await page.waitForFunction(() => window.__diretor.projects.isOpen() && !window.__diretor.projects.isHome() && !!window.__diretor.session.filePath, null, { timeout: 10_000 });
const firstFile = await ev(() => window.__diretor.session.filePath);
const firstState = await page.getByTestId('save-state').getAttribute('data-state');
check(
  'Novo projeto: abre o editor e o arquivo nasce sozinho na pasta dos projetos (“salvo”)',
  resolve(dirname(firstFile)) === resolve(projectsDir) && basename(firstFile) === 'Projeto 1.diretor.json' && existsSync(firstFile) && firstState === 'saved' && !(await page.locator('[data-testid=projects-home]').count()),
  JSON.stringify({ firstFile, firstState }),
);

// O "aplicar direto" (padrão novo) aplicaria as propostas na hora: o roteiro testa primeiro o modo
// rascunho (Aceitar/Descartar), e liga o aplicar direto de novo na seção dos ajustes, no fim.
await page.waitForSelector('[data-testid=format-empty]', { timeout: 15_000 });
check('aplicar direto começa ligado e o projeto vazio oferece os formatos prontos', await ev(() => window.__diretor.session.settings.autoApply === true));
{
  const viewport = page.viewportSize();
  try {
    await page.setViewportSize({ width: 760, height: 560 });
    const divider = page.getByTestId('preview-divider-right');
    await divider.waitFor();
    const stage = page.locator('.preview .stage');
    const before = (await stage.boundingBox()).width;
    await divider.press('Shift+ArrowRight');
    const after = (await stage.boundingBox()).width;
    check('janela estreita: redimensionar a divisória amplia a prévia', after > before, JSON.stringify({ before, after }));
    await divider.dblclick();
    // Janela estreita: o botão Projetos leva à lista e o Novo projeto abre os formatos; Esc e Voltar devolvem o projeto.
    await page.getByTestId('projects-btn').click();
    await page.getByTestId('projects-home').waitFor();
    await page.getByTestId('projects-new').click();
    const picker = page.getByRole('dialog', { name: /Novo projeto/ });
    await picker.getByTestId('format-16x9').click({ trial: true });
    await picker.getByTestId('format-auto').click({ trial: true });
    await page.keyboard.press('Escape');
    await picker.waitFor({ state: 'hidden' });
    await page.getByTestId('projects-back').click();
    await page.getByTestId('projects-home').waitFor({ state: 'hidden' });
  } finally {
    if (viewport) await page.setViewportSize(viewport);
  }
}
// Tamanho das áreas (tela Editar): a divisória entre a área de cima e a linha do tempo, com mínimo e
// máximo; setas e clique duplo; os tamanhos ficam guardados (voltam ao abrir de novo); a janela de
// keyframes (Alt+K) acompanha a altura nova e tem a borda de cima para arrastar; o modo compacto também.
{
  const divider = page.getByTestId('timeline-divider');
  await divider.waitFor();
  const geo = () =>
    ev(() => {
      const box = (sel) => document.querySelector(sel).getBoundingClientRect();
      const tl = box('.app > .timeline');
      const main = box('.app > .main');
      const div = box('[data-testid=timeline-divider]');
      const el = document.querySelector('[data-testid=timeline-divider]');
      const attr = (sel, a) => Number(document.querySelector(sel)?.getAttribute(a));
      return {
        tl: Math.round(tl.height),
        tlTop: Math.round(tl.top),
        mainBottom: Math.round(main.bottom),
        stage: Math.round(box('.main > .preview .stage').height),
        divTop: Math.round(div.top),
        divBottom: Math.round(div.bottom),
        now: Number(el.getAttribute('aria-valuenow')),
        min: Number(el.getAttribute('aria-valuemin')),
        max: Number(el.getAttribute('aria-valuemax')),
        bodyBottom: box('.timeline .tl-body').bottom,
        lanes: [...document.querySelectorAll('.timeline .lane')].slice(0, 2).map((l) => l.getBoundingClientRect().bottom),
        win: window.innerHeight,
        left: attr('[data-testid=preview-divider-left]', 'aria-valuenow'),
        right: attr('[data-testid=preview-divider-right]', 'aria-valuenow'),
        saved: JSON.parse(localStorage.getItem('diretor.areas') ?? '{}'),
      };
    });
  const dragBy = async (locator, dy) => {
    const b = await locator.boundingBox();
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + dy, { steps: 6 });
    await page.mouse.up();
  };
  // A janela acabou de voltar do tamanho estreito do teste anterior: no Windows ela demora um pouco para
  // chegar ao tamanho pedido. Espera chegar e a tela assentar antes de medir.
  const settle = async () => {
    const vp = page.viewportSize();
    if (vp) await page.waitForFunction(({ w, h }) => window.innerWidth === w && window.innerHeight === h, { w: vp.width, h: vp.height }, { timeout: 10_000 }).catch(() => undefined);
    await ev(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 50)))));
  };
  const viewport = page.viewportSize();
  try {
    await settle();
    const g0 = await geo();
    check(
      'tamanho das áreas: a divisória fica no vão entre a prévia e a linha do tempo, e a linha do tempo começa um pouco menor que antes',
      g0.divTop >= g0.mainBottom - 1 && g0.divBottom <= g0.tlTop + 1 && g0.tl === g0.now && g0.tl < Math.min(0.32 * g0.win, 300) && g0.tl >= g0.min,
      JSON.stringify(g0),
    );
    await dragBy(divider, -100);
    const g1 = await geo();
    check(
      'arrastar a divisória para cima aumenta a linha do tempo e diminui a prévia (e o tamanho fica guardado)',
      Math.abs(g1.tl - g0.tl - 100) <= 2 && g1.stage < g0.stage && g1.saved.timeline === g1.tl,
      JSON.stringify({ antes: g0.tl, depois: g1.tl, previa: [g0.stage, g1.stage], guardado: g1.saved }),
    );
    await dragBy(divider, -2000);
    const gMax = await geo();
    check(
      'no máximo, a linha do tempo não passa de 60% da janela e a imagem do vídeo fica com pelo menos 240 px',
      gMax.tl === gMax.max && gMax.tl <= 0.6 * gMax.win + 1 && gMax.stage >= 239,
      JSON.stringify({ tl: gMax.tl, max: gMax.max, janela: gMax.win, previa: gMax.stage }),
    );
    await dragBy(divider, 2000);
    const gMin = await geo();
    check(
      'no mínimo, a linha do tempo ainda mostra a barra de ferramentas e 2 faixas inteiras',
      gMin.tl === gMin.min && gMin.lanes.length === 2 && gMin.lanes.every((b) => b <= gMin.bodyBottom + 0.5),
      JSON.stringify({ tl: gMin.tl, min: gMin.min, faixas: gMin.lanes, fim: gMin.bodyBottom }),
    );
    const focusAfterDrag = await ev(() => document.activeElement?.getAttribute('data-testid') ?? null);
    const timeBefore = await ev(() => window.__diretor.playback.get().time);
    await divider.focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Shift+ArrowUp');
    const gKey = await geo();
    check(
      'com a divisória em foco (Tab), as setas mudam a altura; arrastar com o mouse não prende as setas na divisória',
      gKey.tl === gMin.tl + 50 && focusAfterDrag !== 'timeline-divider' && (await ev(() => window.__diretor.playback.get().time)) === timeBefore,
      JSON.stringify({ min: gMin.tl, depois: gKey.tl, foco: focusAfterDrag }),
    );

    // A janela de keyframes fica logo acima da linha do tempo, na altura nova, e a borda de cima muda a altura dela.
    await page.keyboard.down('Alt');
    await page.keyboard.press('KeyK');
    await page.keyboard.up('Alt');
    const grip = page.getByTestId('kf-area-grip');
    await grip.waitFor();
    const kfGeo = () =>
      ev(() => {
        const area = document.querySelector('[data-testid=kf-area]');
        const k = area.getBoundingClientRect();
        return {
          gap: Math.round(document.querySelector('.app > .timeline').getBoundingClientRect().top - k.bottom),
          h: Math.round(k.height),
          top: k.top,
          bar: document.querySelector('.titlebar').getBoundingClientRect().bottom,
          sized: area.classList.contains('sized'),
          saved: JSON.parse(localStorage.getItem('diretor.areas') ?? '{}').keyframes ?? null,
        };
      });
    const k0 = await kfGeo();
    await divider.focus();
    await page.keyboard.press('Shift+ArrowUp');
    const k1 = await kfGeo();
    check(
      'a janela de keyframes (Alt+K) fica logo acima da linha do tempo e acompanha a altura nova dela',
      k0.gap >= 0 && k0.gap <= 10 && k1.gap === k0.gap && Math.round(k0.top - k1.top) === 40,
      JSON.stringify({ k0, k1 }),
    );
    await dragBy(grip, -160);
    const k2 = await kfGeo();
    await dragBy(grip, -3000);
    const k3 = await kfGeo();
    await dragBy(grip, 3000);
    const k4 = await kfGeo();
    check(
      'arrastar a borda de cima da janela de keyframes muda a altura dela, sem passar da barra do alto nem sumir',
      k2.sized && k2.h > k0.h && k2.saved === k2.h && k2.gap === k0.gap && k3.top >= k3.bar + 7 && k3.top <= k3.bar + 12 && k4.h === 150,
      JSON.stringify({ k0, k2, k3, k4 }),
    );
    await grip.dblclick();
    const k5 = await kfGeo();
    check('clique duplo na borda volta a janela de keyframes ao tamanho normal', !k5.sized && k5.h === k0.h && k5.saved === null, JSON.stringify(k5));
    await page.keyboard.press('Escape');
    await page.getByTestId('kf-area').waitFor({ state: 'hidden' });

    // As divisórias da esquerda e da direita também ficam guardadas, e o clique duplo volta só a que foi clicada.
    await page.getByTestId('preview-divider-left').focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.getByTestId('preview-divider-right').focus();
    await page.keyboard.press('Shift+ArrowLeft');
    const gSides = await geo();
    await page.getByTestId('preview-divider-right').dblclick();
    const gRight = await geo();
    check(
      'larguras dos painéis guardadas; o clique duplo numa divisória volta só aquela ao padrão',
      gSides.saved.wide?.left === gSides.left && gSides.saved.wide?.right === gSides.right && gSides.left === g0.left + 40 && gRight.right === g0.right && gRight.left === gSides.left,
      JSON.stringify({ antes: [g0.left, g0.right], mexido: [gSides.left, gSides.right], depois: [gRight.left, gRight.right], guardado: gRight.saved }),
    );

    // Ao abrir de novo (aqui, recarregando a janela), as áreas voltam do tamanho que estavam.
    const gBefore = await geo();
    await ev(() => {
      window.__diretor.session.dirty = false;
    });
    await page.reload();
    await page.waitForFunction(() => !!window.__diretor);
    // O Diretor abre na tela Projetos: volta para o mesmo projeto pelo cartão dele (salvo sozinho).
    await page
      .locator('[data-testid=project-card]')
      .filter({ has: page.locator('.ph-name', { hasText: /^Projeto 1$/ }) })
      .click();
    await page.getByTestId('projects-home').waitFor({ state: 'hidden' });
    await divider.waitFor();
    await page.waitForFunction((h) => Number(document.querySelector('[data-testid=timeline-divider]')?.getAttribute('aria-valuenow')) === h, gBefore.tl, { timeout: 5_000 }).catch(() => undefined);
    await settle();
    const gAfter = await geo();
    check(
      'ao abrir de novo, a linha do tempo e os painéis voltam do tamanho que estavam',
      gAfter.tl === gBefore.tl && gAfter.left === gBefore.left && gAfter.right === gBefore.right,
      JSON.stringify({ antes: [gBefore.tl, gBefore.left, gBefore.right], depois: [gAfter.tl, gAfter.left, gAfter.right] }),
    );
    await page.getByTestId('preview-divider-left').dblclick();
    await divider.dblclick();
    const gReset = await geo();
    check(
      'clique duplo na divisória volta a linha do tempo ao padrão (e nada mais fica guardado)',
      gReset.tl === g0.tl && gReset.left === g0.left && JSON.stringify(gReset.saved) === '{}',
      JSON.stringify({ padrao: g0.tl, agora: gReset.tl, guardado: gReset.saved }),
    );

    // Modo compacto (janela estreita): a divisória continua no vão e respeita os limites.
    await page.setViewportSize({ width: 900, height: 640 });
    await page.waitForFunction(() => document.querySelector('.main')?.classList.contains('is-compact'));
    await settle();
    await dragBy(divider, 2000);
    const c0 = await geo();
    await divider.focus();
    await page.keyboard.press('Shift+ArrowUp');
    const c1 = await geo();
    check(
      'janela estreita: a divisória da linha do tempo continua funcionando, com a barra de ferramentas e 2 faixas no mínimo',
      c0.divTop >= c0.mainBottom - 1 && c0.divBottom <= c0.tlTop + 1 && c0.tl === c0.min && c0.lanes.every((b) => b <= c0.bodyBottom + 0.5) && c1.tl === Math.min(c0.min + 40, c1.max),
      JSON.stringify({ c0, c1: c1.tl }),
    );
    await divider.dblclick();
  } finally {
    if (viewport) await page.setViewportSize(viewport);
    await ev(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  }
}
{
  const project = await ev(() => window.__diretor.session.project);
  try {
    await ev(() => window.__diretor.session.dispatch([
      { op: 'addClip', clip: { kind: 'caption', id: 'caixa_legenda', text: 'Legenda', start: 1, duration: 2 } },
      { op: 'addClip', clip: { kind: 'title', id: 'caixa_titulo', text: 'Título', start: 1, duration: 2 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'caixa_preservada', text: 'Preservar', start: 4, duration: 1 } },
    ], 'Preparar seleção'));
    const caption = page.locator('[data-clip=caixa_legenda]');
    const title = page.locator('[data-clip=caixa_titulo]');
    await caption.waitFor();
    await title.waitFor();
    const [a, b, ruler] = await Promise.all([caption.boundingBox(), title.boundingBox(), page.locator('.ruler').boundingBox()]);
    const x = a.x + a.width / 2;
    await page.mouse.move(x, ruler.y + 10);
    await page.getByTestId('timeline-hover-guide').waitFor();
    const hoverTime = await ev(() => window.__diretor.playback.get().time);
    await page.mouse.click(x, ruler.y + 10);
    const clickTime = await ev(() => window.__diretor.playback.get().time);
    check('a guia acompanha o mouse e só o clique move a agulha', hoverTime === 0 && Math.abs(clickTime - 2) < 0.04);

    // Um clique só, em qualquer ponto de um clipe, leva a agulha: inclusive nas bordas de aparar (que ocupam boa parte
    // de uma legenda curta). Com a mão tremendo 2 px, continua sendo clique: o clipe não é aparado.
    {
      const clipJson = () => ev(() => JSON.stringify(window.__diretor.session.project.clips.find((c) => c.id === 'caixa_legenda')));
      const before = await clipJson();
      const edges = [];
      for (const [side, x0] of [['esquerda', a.x + 3], ['direita', a.x + a.width - 3]]) {
        await page.mouse.click(x0 + 2, ruler.y + 10);
        const expected = await ev(() => window.__diretor.playback.get().time);
        await ev(() => window.__diretor.playback.seek(0));
        await page.mouse.move(x0, a.y + a.height / 2);
        await page.mouse.down();
        await page.mouse.move(x0 + 2, a.y + a.height / 2);
        await page.mouse.up();
        const got = await ev(() => window.__diretor.playback.get().time);
        edges.push({ side, expected, got, ok: expected > 0 && Math.abs(got - expected) < 1e-6 });
      }
      const same = (await clipJson()) === before;
      check('um clique na borda de um clipe leva a agulha na hora, sem aparar o clipe', edges.every((e) => e.ok) && same, JSON.stringify({ edges, same }));
    }

    await page.mouse.move(a.x - 12, a.y + 2);
    await page.mouse.down();
    await page.mouse.move(x, b.y + 20, { steps: 8 });
    await page.getByTestId('timeline-marquee').waitFor();
    await page.mouse.up();
    check('a caixa de seleção junta clipes de faixas diferentes', (await page.getByTestId('timeline-selection-count').textContent()) === '2');
    await page.keyboard.press('Delete');
    check('Delete apaga a seleção inteira e preserva a legenda fora da caixa', await ev(() => {
      const s = window.__diretor.session;
      return s.project.clips.length === 1 && s.project.clips[0].id === 'caixa_preservada' && s.past.at(-1)?.label === 'Remover 2 clipes';
    }));
  } finally {
    await ev((original) => {
      window.__diretor.session.load(original, null);
      window.__diretor.playback.seek(0);
    }, project);
  }
}
{
  const original = await ev(() => window.__diretor.session.project);
  const preview = page.getByTestId('preview-panel');
  try {
    await ev(() => {
      const { session, playback } = window.__diretor;
      session.dispatch([
        { op: 'addClip', clip: { kind: 'title', id: 'previa-cheia', text: 'Prévia em tela cheia', start: 0, duration: 30 } },
        { op: 'setKeyframe', clipId: 'previa-cheia', prop: 'x', t: 12, v: 0 },
      ], 'Preparar prévia');
      const keyframeId = session.project.clips.find((clip) => clip.id === 'previa-cheia').props.x.keyframes[0].id;
      session.setSelection({ clipIds: ['previa-cheia'], keyframe: { clipId: 'previa-cheia', prop: 'x', keyframeId } });
      playback.seek(12);
    });
    await page.locator('.timeline .kf.sel').waitFor();
    const geometry = await ev(() => {
      const clip = document.querySelector('[data-clip="previa-cheia"]');
      const a = clip.getBoundingClientRect();
      const b = document.querySelector('.timeline .kf.sel').getBoundingClientRect();
      return { offset: Math.abs((a.top + a.bottom - b.top - b.bottom) / 2), family: getComputedStyle(clip.querySelector('.label')).fontFamily };
    });
    check('o keyframe fica no centro da altura do clipe e a timeline usa Montserrat', geometry.offset < 1 && geometry.family.startsWith('Montserrat'), JSON.stringify(geometry));

    await page.getByTestId('preview-fullscreen-enter').click();
    await page.waitForFunction(() => document.fullscreenElement?.matches('[data-testid=preview-panel]'));
    const getTime = () => ev(() => window.__diretor.playback.get().time);
    await page.getByTestId('preview-fullscreen-forward').click();
    const forwarded = await getTime();
    await page.getByTestId('preview-fullscreen-back').click();
    const rewound = await getTime();
    // As setas do teclado pulam 10 s em tela cheia; o player é o mesmo da prévia, com tocar/pausar no meio.
    await page.keyboard.press('ArrowRight');
    const arrowForward = await getTime();
    await page.keyboard.press('ArrowLeft');
    const arrowBack = await getTime();
    const playCentered = await ev(() => {
      const r = document.querySelector('[data-testid=preview-fullscreen-play]').getBoundingClientRect();
      return Math.abs(r.x + r.width / 2 - window.innerWidth / 2) < 4;
    });
    await page.getByTestId('preview-fullscreen-end').click();
    const atEnd = await getTime();
    await page.getByTestId('preview-fullscreen-start').click();
    const atStart = await getTime();
    await page.getByTestId('preview-fullscreen-seek').click({ position: { x: 7, y: 6 } });
    const scrubbed = await getTime();
    await page.getByTestId('preview-fullscreen-play').click();
    await page.waitForFunction(() => window.__diretor.playback.get().playing);
    await page.getByTestId('preview-fullscreen-play').click();
    await page.waitForFunction(() => !window.__diretor.playback.get().playing);
    // Depois de arrastar a barra de tempo com o mouse (o foco fica nela), o Espaço continua tocando e pausando; com o
    // botão de tocar em foco, o Espaço toca ou pausa uma vez só (o botão não é "clicado" junto).
    const playingBecomes = (v) => page.waitForFunction((v) => window.__diretor.playback.get().playing === v, v, { timeout: 3000 }).then(() => true, () => false);
    const bar = await page.getByTestId('preview-fullscreen-seek').boundingBox();
    await page.mouse.move(bar.x + 6, bar.y + bar.height / 2);
    await page.mouse.down();
    await page.mouse.move(bar.x + 40, bar.y + bar.height / 2, { steps: 4 });
    await page.mouse.up();
    const barFocused = await ev(() => document.activeElement?.getAttribute('data-testid') === 'preview-fullscreen-seek');
    await page.keyboard.press('Space');
    const spacePlays = await playingBecomes(true);
    await page.keyboard.press('Space');
    const spacePauses = await playingBecomes(false);
    await page.getByTestId('preview-fullscreen-play').focus();
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);
    const onButton = await ev(() => window.__diretor.playback.get().playing);
    await page.keyboard.press('Space');
    const onButtonPauses = await playingBecomes(false);
    check('tela cheia: depois de arrastar a barra de tempo, o Espaço toca e pausa (e com o botão em foco, uma vez só)',
      barFocused && spacePlays && spacePauses && onButton && onButtonPauses,
      JSON.stringify({ barFocused, spacePlays, spacePauses, onButton, onButtonPauses }));
    // De volta perto do começo pela barra (o editor fica no ponto da tela cheia).
    await page.getByTestId('preview-fullscreen-seek').click({ position: { x: 7, y: 6 } });
    await page.keyboard.press('s');
    await page.waitForFunction(() => !document.fullscreenElement);
    const editorTime = await getTime();
    // Fora da tela cheia, as setas voltam a andar um quadro.
    await ev(() => window.__diretor.playback.seek(2));
    await page.keyboard.press('ArrowRight');
    const frameStep = (await getTime()) - 2;
    await page.keyboard.press('f');
    await page.waitForFunction(() => document.fullscreenElement?.matches('[data-testid=preview-panel]'));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.fullscreenElement);
    const fps = await ev(() => window.__diretor.session.view.settings.fps);
    check('prévia em tela cheia funciona pelo botão e F, com barra, saltos de 10 s e saídas por S e Esc',
      forwarded === 22 && rewound === 12 && scrubbed < 2 && editorTime < 3 &&
      (await preview.isVisible()) && (await page.locator('.timeline').isVisible()),
      JSON.stringify({ forwarded, rewound, scrubbed, editorTime }));
    check('tela cheia: setas pulam 10 s, tocar/pausar no meio com início e fim, e fora dela a seta anda um quadro',
      arrowForward === 22 && arrowBack === 12 && playCentered && Math.abs(atEnd - (30 - 1 / fps)) < 1e-6 && atStart === 0 &&
      Math.abs(frameStep - 1 / fps) < 1e-6,
      JSON.stringify({ arrowForward, arrowBack, playCentered, atEnd, atStart, frameStep }));
  } finally {
    await ev(async (project) => {
      if (document.fullscreenElement) await document.exitFullscreen();
      window.__diretor.session.load(project, null);
      window.__diretor.playback.set({ playing: false });
      window.__diretor.playback.seek(0);
    }, original);
  }
}
await ev(() => window.__diretor.session.updateSettings({ autoApply: false }));

const info = await ev(() => window.diretor.appInfo());
// No Windows, maiúsculas e minúsculas no caminho não importam.
const samePath = (a, b) => (process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b));
if (installed) {
  const unpacked = (p) => /[\\/]app\.asar\.unpacked[\\/]/.test(p) && existsSync(p);
  check(
    'app instalado: ffmpeg e servidor do Claude vêm dentro dele (fora do app.asar)',
    info.packaged && unpacked(info.ffmpeg) && unpacked(info.mcp.args[0]) && samePath(info.mcp.command, installed),
    JSON.stringify({ ffmpeg: info.ffmpeg, mcp: info.mcp }),
  );
  const shown = await page.textContent('[data-testid=app-version]').catch(() => null);
  check('app instalado: mostra a versão ao lado do nome', shown === info.version && /^\d+\.\d+\.\d+/.test(shown), String(shown));
}

// Conectar ao Claude Desktop pelo botão do painel do Claude.
let claudeEntry = { command: process.execPath, args: ['dist/mcp/server.cjs'] };
if (claudeDirs.length) {
  // O Claude Desktop agora é a alternativa: o cartão abre pelo botão no fim do painel.
  await page.click('[data-testid=desktop-toggle]');
  await page.waitForSelector('[data-testid=claude-connect]');
  const steps = (await page.textContent('[data-testid=claude-setup]')) ?? '';
  await shot('0-claude-passos');
  await page.click('[data-testid=claude-connect]');
  // O clique também confere se o Claude Desktop está aberto (no Windows, pelo PowerShell).
  await page.waitForFunction(() => /Pronto/.test(document.querySelector('[data-testid=claude-setup-msg]')?.textContent ?? ''), null, { timeout: 20_000 });
  await shot('0-claude-conectado');
  const cfgs = claudeDirs.map((d) => JSON.parse(readFileSync(join(d, 'claude_desktop_config.json'), 'utf8')));
  const entry = cfgs[0].mcpServers?.diretor;
  const backup = readFileSync(join(claudeDirs[0], 'claude_desktop_config.antes-do-diretor.json'), 'utf8');
  check(
    'botão Conectar grava o Diretor na configuração do Claude Desktop sem estragar o resto',
    entry?.command === info.mcp.command &&
      entry?.env?.ELECTRON_RUN_AS_NODE === '1' &&
      existsSync(entry?.args?.[0] ?? '') &&
      cfgs.every((c) => JSON.stringify(c.mcpServers.diretor) === JSON.stringify(entry)) &&
      cfgs[0].preferences?.e2e === true &&
      cfgs[0].mcpServers.outro?.command === 'outro.exe' &&
      backup === claudeBefore &&
      claudeLeft.every((d) => readFileSync(join(d, 'claude_desktop_config.json'), 'utf8') === claudeStale && readdirSync(d).length === 2) &&
      /Feche o Claude Desktop por completo/.test(steps),
    `${claudeDirs.length} pasta(s) do Claude Desktop, ${claudeLeft.length} abandonada(s) intacta(s): ${JSON.stringify(entry)}`,
  );
  claudeEntry = entry;
  await page.click('[data-testid=desktop-toggle]');
} else skip('botão Conectar grava a configuração do Claude Desktop', 'sem pasta do Claude Desktop simulada neste sistema');

// 1. Importar e aparar (as mesmas operações de arrastar as bordas do clipe)
{
  await page.getByRole('button', { name: 'Mídia', exact: true }).click();
  await app.evaluate(({ dialog }, file) => {
    const open = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = open;
      return { canceled: false, filePaths: [file] };
    };
  }, src);
  await page.getByRole('button', { name: 'Adicionar mídia', exact: true }).click();
  const media = page.getByTestId('media-video');
  await media.getByRole('button', { name: /Pré-visualizar/ }).click();
  const filePreview = page.getByTestId('source-preview-video');
  await page.waitForFunction(() => document.querySelector('[data-testid=source-preview-video]')?.readyState >= 2);
  check(
    'vídeo importado pode ser visto na prévia antes de entrar na linha do tempo',
    (await filePreview.evaluate((el) => el.videoWidth)) === 1280 &&
      (await ev(() => window.__diretor.session.project.clips.length)) === 0,
  );
  // Marcar início e fim: sem marcas a dica e "Pôr o vídeo inteiro"; com marcas, a barra do pedaço e "Pôr o pedaço".
  const marksText = () => ev(() => ({
    hint: !!document.querySelector('[data-testid=source-marks-hint]'),
    range: document.querySelector('[data-testid=source-range]')?.textContent ?? null,
    add: document.querySelector('[data-testid=source-add-part]')?.textContent.trim(),
  }));
  const noMarks = await marksText();
  await filePreview.evaluate((el) => { el.currentTime = 1; });
  await page.waitForFunction(() => Math.abs(document.querySelector('[data-testid=source-preview-video]').currentTime - 1) < 0.05);
  await page.getByTestId('source-in').click();
  await filePreview.evaluate((el) => { el.currentTime = 3.5; });
  await page.waitForFunction(() => Math.abs(document.querySelector('[data-testid=source-preview-video]').currentTime - 3.5) < 0.05);
  await page.getByTestId('source-out').click();
  await page.waitForSelector('[data-testid=source-range]');
  const withMarks = await marksText();
  await page.getByTestId('source-clear-marks').click();
  await page.waitForSelector('[data-testid=source-marks-hint]');
  check(
    'prévia da mídia: Marcar início e Marcar fim mostram o pedaço e o botão diz o que vai para a linha do tempo',
    noMarks.hint && noMarks.add === 'Pôr o vídeo inteiro' && !withMarks.hint && /0:01,0 até 0:03,5 · 2,5 s/.test(withMarks.range ?? '') && withMarks.add === 'Pôr o pedaço na linha do tempo',
    JSON.stringify({ noMarks, withMarks }),
  );
  // Nome comprido no topo (como os vídeos baixados): a prévia não pode passar da largura dela e ficar tampada.
  const longNameFits = await ev(() => {
    document.querySelector('.source-preview-header > span').textContent = `Mídia · ${'Nome muito comprido de vídeo baixado '.repeat(12)}`;
    const stage = document.querySelector('.stage').getBoundingClientRect();
    const inside = [...document.querySelectorAll('.source-preview video, .source-preview button')].map((el) => el.getBoundingClientRect());
    return { stage: Math.round(stage.width), widest: Math.round(Math.max(...inside.map((r) => r.right)) - stage.left), ok: inside.every((r) => r.left >= stage.left - 0.5 && r.right <= stage.right + 0.5) };
  });
  check('prévia da mídia com nome comprido cabe na largura da prévia (encolhe junto com os painéis)', longNameFits.ok, JSON.stringify(longNameFits));
  await media.getByTestId('media-add-to-timeline').click();
  await filePreview.waitFor({ state: 'detached' });
}
await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
const vid = await ev(() => window.__diretor.session.project.clips[0].id);
await ev((id) => {
  const s = window.__diretor.session;
  s.dispatch([{ op: 'trimClip', clipId: id, edge: 'start', delta: 1 }], 'Aparar início');
  const c = s.project.clips.find((x) => x.id === id);
  s.dispatch([{ op: 'trimClip', clipId: id, edge: 'end', delta: 4 - c.duration }], 'Aparar fim');
}, vid);
const imported = await ev(() => {
  const s = window.__diretor.session;
  const c = s.project.clips[0];
  return { start: c.start, in: c.in, duration: c.duration, ...s.project.settings };
});
check(
  'importa (nome com acento) e apara o MP4',
  imported.start === 0 && imported.in === 1 && imported.duration === 4 && imported.width === 1280 && imported.height === 720 && imported.fps === 30,
  JSON.stringify(imported),
);

// Legenda manual e título
await ev(() => window.__diretor.playback.seek(0.5));
await page.click('[data-testid=captions]');
await page.click('[data-testid=add-caption]');
const capCentered = await ev(() => {
  const p = window.__diretor.session.project;
  const cap = p.clips.find((c) => c.kind === 'caption');
  return { y: cap.props.y?.value, h: p.settings.height };
});
check('a legenda nova nasce no meio da tela', capCentered.y === -Math.round(capCentered.h * 0.4), JSON.stringify(capCentered));
await ev(() => {
  const s = window.__diretor.session;
  const cap = s.project.clips.find((c) => c.kind === 'caption');
  s.dispatch([{ op: 'updateClip', clipId: cap.id, set: { text: 'A cidade ganha vida à noite.', start: 0.5, duration: 3 } }]);
  s.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'ttl_e2e', text: 'EM MOVIMENTO', start: 0, duration: 4 } }]);
  s.setSelection({ clipIds: ['ttl_e2e'] });
});
check('legenda manual e título', await ev(() => window.__diretor.session.project.clips.length === 3));

// Propriedades: Enter aplica o texto na hora (não pula linha); Shift+Enter quebra a linha.
const ttlText = () => ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'ttl_e2e').text);
await page.fill('[data-testid=clip-text]', 'TEXTO NOVO');
await page.press('[data-testid=clip-text]', 'Enter');
const enterApplied = await ev(() => ({
  text: window.__diretor.session.project.clips.find((c) => c.id === 'ttl_e2e').text,
  focused: document.activeElement?.getAttribute('data-testid') === 'clip-text',
  label: window.__diretor.session.past.at(-1)?.label,
}));
await page.focus('[data-testid=clip-text]');
await page.press('[data-testid=clip-text]', 'End');
await page.press('[data-testid=clip-text]', 'Shift+Enter');
await page.keyboard.type('2');
const shiftEnter = await ev(() => ({ value: document.querySelector('[data-testid=clip-text]').value, focused: document.activeElement?.getAttribute('data-testid') === 'clip-text' }));
await page.press('[data-testid=clip-text]', 'Escape');
await ev(() => window.__diretor.session.undo());
const ttlRestored = await ttlText();
check(
  'Propriedades: Enter aplica o texto na hora e Shift+Enter quebra a linha',
  enterApplied.text === 'TEXTO NOVO' && !enterApplied.focused && enterApplied.label === 'Editar texto' && shiftEnter.value === 'TEXTO NOVO\n2' && shiftEnter.focused && ttlRestored === 'EM MOVIMENTO',
  JSON.stringify({ enterApplied, shiftEnter, ttlRestored }),
);

// Clique duplo no texto da prévia: edita ali mesmo. Enter aplica; Esc cancela.
await ev(() => window.__diretor.playback.seek(3.8));
await settled();
const inlineCanvas = await page.locator('[data-testid=preview-canvas]').boundingBox();
const inlineAt = { x: inlineCanvas.x + inlineCanvas.width / 2, y: inlineCanvas.y + inlineCanvas.height / 2 };
await page.mouse.dblclick(inlineAt.x, inlineAt.y);
const inlineOpen = await page
  .waitForSelector('[data-testid=preview-text-edit]', { timeout: 3000 })
  .then(() => true)
  .catch(() => false);
const inlineValue = inlineOpen ? await page.inputValue('[data-testid=preview-text-edit]') : null;
await shot('3b-texto-na-previa');
if (inlineOpen) {
  await page.fill('[data-testid=preview-text-edit]', 'NA PRÉVIA');
  await page.press('[data-testid=preview-text-edit]', 'Enter');
}
const inlineApplied = await ev(() => ({
  text: window.__diretor.session.project.clips.find((c) => c.id === 'ttl_e2e').text,
  open: !!document.querySelector('[data-testid=preview-text-edit]'),
  sel: window.__diretor.session.selection.clipIds.join(),
  label: window.__diretor.session.past.at(-1)?.label,
}));
await page.mouse.dblclick(inlineAt.x, inlineAt.y);
const inlineReopened = await page
  .waitForSelector('[data-testid=preview-text-edit]', { timeout: 3000 })
  .then(() => true)
  .catch(() => false);
if (inlineReopened) {
  await page.fill('[data-testid=preview-text-edit]', 'NÃO VALE');
  await page.press('[data-testid=preview-text-edit]', 'Escape');
}
const inlineCancelled = await ev(() => ({ text: window.__diretor.session.project.clips.find((c) => c.id === 'ttl_e2e').text, open: !!document.querySelector('[data-testid=preview-text-edit]') }));
await ev(() => window.__diretor.session.undo());
const inlineRestored = await ttlText();
check(
  'clique duplo no título da prévia: edita ali mesmo, Enter aplica e Esc cancela',
  inlineOpen && inlineValue === 'EM MOVIMENTO' && inlineApplied.text === 'NA PRÉVIA' && !inlineApplied.open && inlineApplied.sel === 'ttl_e2e' && inlineApplied.label === 'Editar texto' &&
    inlineReopened && inlineCancelled.text === 'NA PRÉVIA' && !inlineCancelled.open && inlineRestored === 'EM MOVIMENTO',
  JSON.stringify({ inlineOpen, inlineValue, inlineApplied, inlineReopened, inlineCancelled, inlineRestored }),
);
// Zoom na prévia: a roda em cima do vídeo aproxima onde está o cursor e o quadro não cresce. A seleção acompanha o
// zoom, clicar ainda escolhe o que está embaixo e o botão do meio arrasta a imagem sem mexer em nada. O 100% volta.
{
  await ev(() => window.__diretor.session.setSelection({ clipIds: ['ttl_e2e'] }));
  await settled();
  const pv = () =>
    ev(() => {
      const c = document.querySelector('[data-testid=preview-canvas]');
      const b = document.querySelector('[data-testid=sel-box]')?.getBoundingClientRect();
      const t = window.__diretor.session.project.clips.find((x) => x.id === 'ttl_e2e');
      return {
        w: c.style.width,
        h: c.style.height,
        tf: c.style.transform,
        clip: document.querySelector('[data-testid=preview-zoom]').style.clipPath,
        pct: document.querySelector('.pv-zoom-ctl [data-testid=zoom-pct]')?.textContent ?? null,
        box: b ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2), w: Math.round(b.width) } : null,
        sel: window.__diretor.session.selection.clipIds.join(),
        clipJson: JSON.stringify(t),
      };
    });
  const z0 = await pv();
  const at = z0.box ?? inlineAt;
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(120);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(250);
  const z1 = await pv();
  await shot('3c-zoom-na-previa');
  await ev(() => window.__diretor.session.setSelection({ clipIds: [] }));
  await page.mouse.click(at.x, at.y);
  await page.waitForTimeout(150);
  const pickedZoomed = (await pv()).sel;
  await page.mouse.move(at.x, at.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(at.x + 80, at.y + 40, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  await page.waitForTimeout(150);
  const z2 = await pv();
  // O esquerdo no vídeo de fundo, longe do título: arrasta a imagem e não pega nem o título selecionado nem o vídeo.
  // Um clique parado ali ainda escolhe o vídeo de fundo.
  const corner = await ev(() => {
    const st = document.querySelector('[data-testid=preview-panel] .stage').getBoundingClientRect();
    const c = document.querySelector('[data-testid=preview-canvas]');
    const ox = (st.width - parseFloat(c.style.width)) / 2;
    const oy = (st.height - parseFloat(c.style.height)) / 2;
    return { x: Math.round(st.left + ox + 30), y: Math.round(st.top + oy + 30) };
  });
  const allJson = () => ev(() => JSON.stringify(window.__diretor.session.project.clips));
  const before = await allJson();
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + 60, corner.y + 50, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const zL = await pv();
  const leftPanSame = (await allJson()) === before;
  await page.mouse.click(corner.x, corner.y);
  await page.waitForTimeout(150);
  const clickedBack = await ev(() => {
    const id = window.__diretor.session.selection.clipIds[0];
    return window.__diretor.session.project.clips.find((c) => c.id === id)?.kind ?? null;
  });
  check(
    'prévia com zoom: o esquerdo no vazio/vídeo de fundo arrasta a imagem sem mover nada nem perder a seleção; clique parado escolhe o fundo',
    zL.tf !== z2.tf && /scale\(1\.5625/.test(zL.tf) && leftPanSame && zL.sel === 'ttl_e2e' && clickedBack === 'video',
    JSON.stringify({ corner, z2: z2.tf, zL: zL.tf, leftPanSame, sel: zL.sel, clickedBack }),
  );
  await ev(() => window.__diretor.session.setSelection({ clipIds: ['ttl_e2e'] }));
  await page.click('.pv-zoom-ctl [data-testid=zoom-pct]').catch(() => undefined);
  await page.waitForTimeout(150);
  const z3 = await pv();
  check(
    'prévia: roda dá zoom no vídeo onde está o cursor sem o quadro crescer; a seleção acompanha, clicar escolhe, o botão do meio arrasta sem mexer no clipe e o 100% volta',
    !!z0.box && z1.pct === '156%' && /scale\(1\.5625/.test(z1.tf) && z1.w === z0.w && z1.h === z0.h && !!z1.clip && !!z1.box &&
      Math.abs(z1.box.w - z0.box.w * 1.5625) < 4 && Math.abs(z1.box.x - z0.box.x) < 4 && Math.abs(z1.box.y - z0.box.y) < 4 &&
      pickedZoomed === 'ttl_e2e' && z2.tf !== z1.tf && /scale\(1\.5625/.test(z2.tf) && z2.clipJson === z0.clipJson && z2.sel === 'ttl_e2e' && !z3.tf && !z3.clip && z3.pct === null,
    JSON.stringify({ z0: { ...z0, clipJson: undefined }, z1: { ...z1, clipJson: undefined }, pickedZoomed, z2: { tf: z2.tf, sel: z2.sel, same: z2.clipJson === z0.clipJson }, z3: { tf: z3.tf, clip: z3.clip, pct: z3.pct } }),
  );
  // Tela cheia (F): com zoom, o botão esquerdo arrasta a imagem; dois cliques voltam ao quadro inteiro.
  await page.getByTestId('preview-fullscreen-enter').click();
  const fsOn = await page
    .waitForFunction(() => document.fullscreenElement?.matches('[data-testid=preview-panel]'), null, { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(300);
  const mid = await ev(() => {
    const r = document.querySelector('[data-testid=preview-panel] .stage').getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(120);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(250);
  const f1 = await pv();
  const fsBefore = await allJson();
  await page.mouse.down();
  await page.mouse.move(mid.x - 90, mid.y - 60, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const f2 = await pv();
  const fsSame = (await allJson()) === fsBefore;
  await shot('3d-zoom-tela-cheia-arrastado');
  await page.mouse.dblclick(mid.x, mid.y);
  await page.waitForTimeout(150);
  const f3 = await pv();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5_000 }).catch(() => undefined);
  check(
    'tela cheia (F) com zoom: o botão esquerdo arrasta a imagem sem mexer em nada e dois cliques voltam ao inteiro',
    fsOn && /scale\(1\.5625/.test(f1.tf) && f2.tf !== f1.tf && /scale\(1\.5625/.test(f2.tf) && fsSame && !f3.tf,
    JSON.stringify({ fsOn, f1: f1.tf, f2: f2.tf, fsSame, f3: f3.tf }),
  );
}
await ev(() => {
  window.__diretor.session.setSelection({ clipIds: ['ttl_e2e'] });
  window.__diretor.playback.seek(0.5);
});

// 2. Claude Desktop (simulado por um cliente MCP real) propõe a animação. Ele inicia o servidor
// exatamente como o botão Conectar gravou (o executável do Diretor rodando como Node).
const client = new Client({ name: 'e2e', version: '1' });
await client.connect(new StdioClientTransport({ command: claudeEntry.command, args: claudeEntry.args, env: { ...process.env, ...claudeEntry.env, DIRETOR_BRIDGE_FILE: bridgeFile } }));
const tool = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
const ctx = await tool('get_context');
check('Claude lê a seleção (modo econômico)', ctx.selection?.[0]?.id === 'ttl_e2e', `${JSON.stringify(ctx).length} bytes`);
const inspiration = await client.callTool({
  name: 'inspect_reference_video',
  arguments: { video: basename(src), times: [0.5, 2] },
});
const inspirationInfo = JSON.parse(inspiration.content[0].text);
check('IA encontra na Mídia o vídeo pedido e recebe os quadros nos tempos indicados',
  inspirationInfo.media?.name === basename(src) &&
  inspirationInfo.times?.join(',') === '0.5,2' &&
  inspiration.content.some((part) => part.type === 'image' && part.mimeType === 'image/png' && part.data.startsWith('iVBOR')),
  JSON.stringify(inspirationInfo));
// Receita do vídeo de referência: o processo principal mede o arquivo inteiro com o ffmpeg do app.
let recipeCall = await client.callTool({ name: 'analyze_reference_video', arguments: { video: basename(src) } });
for (let i = 0; i < 6 && JSON.parse(recipeCall.content[0].text).state === 'pending'; i++)
  recipeCall = await client.callTool({ name: 'analyze_reference_video', arguments: { video: basename(src) } });
const recipe = JSON.parse(recipeCall.content[0].text);
check('IA mede o vídeo de referência e recebe a receita (ritmo, movimento, cor) com quadros de cada parte',
  recipe.media?.name === basename(src) && recipe.analysis?.analyzed > 5 && recipe.analysis?.recipe?.length >= 3 &&
  recipe.analysis?.palette?.length >= 2 && recipe.analysis?.motion?.level !== 'parada' &&
  recipeCall.content.some((part) => part.type === 'image' && part.data.startsWith('iVBOR')),
  JSON.stringify(recipe.analysis?.recipe));
// Autoavaliação do projeto gravado: lista os momentos e devolve os quadros dos trechos para conferir.
const reviewCall = await client.callTool({ name: 'review_edit', arguments: { reference: basename(src) } });
const review = JSON.parse(reviewCall.content[0].text);
check('IA confere o ritmo da edição (autoavaliação) e recebe os quadros dos trechos',
  typeof review.score === 'number' && Array.isArray(review.issues) && review.checkTimes?.length >= 1 && review.reference === basename(src) &&
  reviewCall.content.some((part) => part.type === 'image' && part.data.startsWith('iVBOR')),
  JSON.stringify({ score: review.score, issues: review.issues?.map((i) => i.kind), timeline: review.timeline }));
// Render de rascunho de um projeto com vídeo: posiciona o vídeo quadro a quadro em elementos próprios (a prévia não anda).
// Só o primeiro segundo: cada quadro de vídeo custa um seek (~0,15 s), e o roteiro inteiro tem um teto de tempo.
const playheadBeforeDraft = await ev(() => window.__diretor.playback.get().time);
let videoDraftCall = await client.callTool({ name: 'render_draft', arguments: { end: 1 } });
for (let i = 0; i < 8 && JSON.parse(videoDraftCall.content[0].text).state === 'pending'; i++)
  videoDraftCall = await client.callTool({ name: 'render_draft', arguments: { checkId: JSON.parse(videoDraftCall.content[0].text).checkId } });
const videoDraft = JSON.parse(videoDraftCall.content[0].text);
const videoDraftSheet = videoDraftCall.content.find((part) => part.type === 'image');
if (videoDraftSheet) writeFileSync(join(out, 'quadro-a-quadro-0-video.png'), Buffer.from(videoDraftSheet.data, 'base64'));
check('IA renderiza o projeto com vídeo quadro a quadro, sem mexer na prévia nem no projeto',
  videoDraft.state === 'done' && videoDraft.fps === 30 && videoDraft.frames === 30 && videoDraft.range?.end === 1 && videoDraft.sheetTimes?.length >= 8 &&
    videoDraftSheet?.data.startsWith('iVBOR') && (await ev(() => window.__diretor.playback.get().time)) === playheadBeforeDraft &&
    videoDraft.revision === ctx.revision,
  JSON.stringify({ state: videoDraft.state, frames: videoDraft.frames, seconds: videoDraft.seconds, issues: videoDraft.issues?.map((i) => `${i.kind}@${i.t}`), error: videoDraft.message }));
const visualTime = 1;
const callVisual = async (name, args) => (await client.callTool({ name, arguments: args })).content.find((part) => part.type === 'image');
const color = '#ff0080';
const reference = await callVisual('create_visual_reference', {
  frames: [{ time: visualTime, layers: [{ kind: 'rect', x: 75, y: 18, width: 20, height: 15, color }] }],
});
const [canvasWidth, canvasHeight] = ctx.size;
const referenceOps = [
  { op: 'addClip', clip: { kind: 'shape', id: 'shape-reference-e2e', start: 0, duration: 3,
    shape: { type: 'rect', width: canvasWidth * 0.2, height: canvasHeight * 0.15, color } } },
  { op: 'setProperty', clipId: 'shape-reference-e2e', prop: 'x', value: canvasWidth * 0.25 },
  { op: 'setProperty', clipId: 'shape-reference-e2e', prop: 'y', value: -canvasHeight * 0.32 },
];
const candidate = await callVisual('preview_visual_edit', { baseRevision: ctx.revision, times: [visualTime], ops: referenceOps });
const scopedTimes = [0.5, 2];
const scopedPreviewArgs = { baseRevision: ctx.revision, times: scopedTimes, ops: referenceOps };
const mediaIds = [inspirationInfo.media.id];
const [neutral, scoped, scopedReview] = await Promise.all([
  client.callTool({ name: 'preview_visual_edit', arguments: scopedPreviewArgs }),
  client.callTool({ name: 'preview_visual_edit', arguments: { ...scopedPreviewArgs, mediaIds } }),
  client.callTool({ name: 'review_edit', arguments: { times: scopedTimes, mediaIds } }),
]);
const neutralSheet = neutral.content.find((part) => part.type === 'image');
// Todas as mídias entram com os pixels reais (sem cartões), pedidas ou não; a indicada em mediaIds é cobrada.
const showsVideo = (response) => {
  const meta = JSON.parse(response.content[0].text);
  const frame = response.content.find((part) => part.type === 'image');
  return meta.times?.join(',') === '0.5,2' && meta.mediaUsed?.includes(mediaIds[0]) &&
    !meta.mediaErrors?.length && !meta.note && frame?.data.startsWith('iVBOR');
};
const afterScopedPreview = await tool('get_context');
check('MCP mostra todas as mídias com os pixels reais (sem cartões) em tempos específicos e mantém a sessão do editor',
  !!neutralSheet && showsVideo(neutral) && showsVideo(scoped) && showsVideo(scopedReview) &&
  afterScopedPreview.revision === ctx.revision && afterScopedPreview.playhead === ctx.playhead &&
  afterScopedPreview.selection[0]?.id === ctx.selection[0]?.id,
  scoped.content[0].text);
const pixelFromSheet = (part) => ev(async (png) => {
  if (!png) return [];
  const img = new Image();
  img.src = `data:image/png;base64,${png}`;
  await img.decode();
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  const cx = cv.getContext('2d');
  cx.drawImage(img, 0, 0);
  // Folha de um quadro: moldura de 8 px e 24 px reservados ao rótulo de tempo.
  return Array.from(cx.getImageData(Math.round(8 + (img.width - 16) * 0.75), Math.round(32 + (img.height - 40) * 0.18), 1, 1).data);
}, part?.data);
const colorsMatch = JSON.stringify(await pixelFromSheet(reference)) === '[255,0,128,255]' &&
  JSON.stringify(await pixelFromSheet(candidate)) === '[255,0,128,255]';
check('MCP cria e confere a referência visual em PNG sem aplicar a edição', colorsMatch &&
  await ev((rev) => window.__diretor.session.project.revision === rev &&
    !window.__diretor.session.project.clips.some((clip) => clip.id === 'shape-reference-e2e'), ctx.revision));
const visualDraft = await tool('propose_edit', {
  requestId: 'e2e-visual-draft', baseRevision: ctx.revision, title: 'Título e grafismo',
  steps: [
    { label: 'Grafismo', ops: referenceOps },
    { label: 'Título', ops: [{ op: 'addClip', clip: { kind: 'title', id: 'title-reference-e2e', text: 'REFERÊNCIA', start: 0, duration: 3 } }] },
  ],
});
const appendPreview = await callVisual('preview_visual_edit', {
  baseRevision: ctx.revision, times: [0.5], appendTo: visualDraft.id,
  ops: [
    { op: 'animate', clipId: 'shape-reference-e2e', preset: 'fadeIn', duration: 0.8 },
    { op: 'animate', clipId: 'title-reference-e2e', preset: 'slideUpIn', duration: 0.8 },
  ],
});
check('MCP confere uma etapa nova sobre o rascunho e as etapas pendentes', appendPreview?.mimeType === 'image/png' &&
  await ev((rev) => window.__diretor.session.project.revision === rev, ctx.revision));
await tool('cancel_proposal', { proposalId: visualDraft.id });
const proposal = {
  requestId: 'e2e-1',
  baseRevision: ctx.revision,
  title: 'Título sobe suavemente e desaparece no fim',
  summary: 'Entrada subindo com suavização e saída em fade.',
  steps: [
    { label: 'Entrada', ops: [{ op: 'animate', clipId: 'ttl_e2e', preset: 'slideUpIn', duration: 0.8 }] },
    { label: 'Saída', ops: [{ op: 'animate', clipId: 'ttl_e2e', preset: 'fadeOut', duration: 0.6 }] },
  ],
};
const p1 = await tool('propose_edit', proposal);
await ev(() => window.__diretor.playback.seek(0.3));
await settled();
await shot('1-rascunho-entrada');
check('entrada aparece em rascunho sem gravar', p1.status === 'active' && (await ev((r) => window.__diretor.session.project.revision === r, ctx.revision)));

// Editar com o rascunho aberto (como no campo "Duração" do grupo Entrada): a etapa entra no projeto e a edição vem
// por cima; a próxima etapa abre como rascunho.
const routed = await ev(() => {
  const s = window.__diretor.session;
  const r = s.dispatch([{ op: 'retimeGroup', clipId: 'ttl_e2e', group: 'entrada', start: 0, duration: 1.2 }]);
  return { ok: r.ok, labels: s.past.slice(-2).map((e) => e.label), next: s.activeStep?.label ?? null };
});
check('editar com o rascunho aberto aceita a etapa e a edição vem por cima', routed.ok && routed.labels[0] === 'Claude: Entrada' && routed.next === 'Saída', JSON.stringify(routed));
// Ctrl+Z desfaz a sua edição, e o rascunho da Saída continua aberto por cima.
const draftUndo = await ev(() => {
  const s = window.__diretor.session;
  const span = () => {
    const c = s.project.clips.find((x) => x.id === 'ttl_e2e');
    const ts = Object.values(c.props).flatMap((p) => p.keyframes.filter((k) => k.group === 'entrada').map((k) => k.t));
    return Math.round((Math.max(...ts) - Math.min(...ts)) * 1000) / 1000;
  };
  const a = span();
  s.undo();
  const b = span();
  const open = s.activeStep?.label ?? null;
  s.redo();
  return { a, b, c: span(), open, after: s.activeStep?.label ?? null };
});
check('Ctrl+Z desfaz a edição e o rascunho seguinte continua aberto', draftUndo.a === 1.2 && draftUndo.b === 0.8 && draftUndo.c === 1.2 && draftUndo.open === 'Saída' && draftUndo.after === 'Saída', JSON.stringify(draftUndo));
await ev(() => window.__diretor.playback.seek(3.6));
await settled();
await shot('2-rascunho-saida');
await page.click('[data-testid=discard]');
const groups = await ev(() => {
  const c = window.__diretor.session.project.clips.find((x) => x.id === 'ttl_e2e');
  return [...new Set(Object.values(c.props).flatMap((p) => p.keyframes.map((k) => k.group)))];
});
check('descartar a saída mantém a entrada aprovada', JSON.stringify(groups) === '["entrada"]', JSON.stringify(groups));
const st = await tool('get_proposal', { proposalId: p1.id });
check('Claude vê a decisão (aceita, editada por cima, descartada)', st.steps[0].status === 'accepted' && /editou à mão/.test(st.next) && st.steps[1].status === 'discarded', st.next);

// Chamada repetida e proposta desatualizada
const again = await tool('propose_edit', proposal);
check('chamada repetida devolve o estado existente', again.id === p1.id && again.reused === true);
const conflict = await tool('propose_edit', { ...proposal, title: 'Outra coisa com o mesmo requestId' });
check('mesmo requestId com outro conteúdo é recusado', conflict.error === 'request_id_conflict', conflict.error);
const ctx2 = await tool('get_context');
// Uma etapa com tempos da linha do tempo (o corte) era da linha de antes: um corte seu com a etapa anterior aberta a desatualiza.
const p2 = await tool('propose_edit', {
  requestId: 'e2e-2',
  baseRevision: ctx2.revision,
  title: 'Zoom lento e corte',
  steps: [
    { label: 'Zoom', ops: [{ op: 'animate', clipId: vid, preset: 'slowZoom' }] },
    { label: 'Corte', ops: [{ op: 'removeRanges', ranges: [[3, 3.3]] }] },
  ],
});
if (!p2.id) console.log('propose_edit e2e-2:', JSON.stringify(p2));
const p2cut = await ev(() => window.__diretor.session.dispatch([{ op: 'removeRanges', ranges: [[0.2, 0.4]] }]).ok);
await page.waitForTimeout(200);
await shot('3-desatualizado');
const p2s = await tool('get_proposal', { proposalId: p2.id });
check('um corte seu desatualiza a etapa seguinte que tinha tempos da linha do tempo', p2cut && p2s.status === 'stale' && p2s.steps[0].status === 'accepted', JSON.stringify(p2s.steps));
await ev(() => window.__diretor.session.requestRedo());
const p2r = await tool('get_proposal', { proposalId: p2.id });
check('"Refazer" devolve contexto atual ao Claude', p2r.redoRequested === true && p2r.context?.revision > ctx2.revision);
await ev(() => {
  const s = window.__diretor.session;
  s.discardStep();
  // Tira o seu corte e o zoom: o resto do roteiro usa o vídeo inteiro.
  s.undo();
  s.undo();
});

// O Claude desiste de esperar (botão parar no Claude Desktop): o editor para na hora e a nota do usuário fica para a próxima chamada.
const ctx3 = await tool('get_context');
const p3 = await tool('propose_edit', { requestId: 'e2e-3', baseRevision: ctx3.revision, title: 'Esperar decisão', steps: [{ label: 'Entrada', ops: [{ op: 'animate', clipId: 'ttl_e2e', preset: 'fadeIn' }] }] });
const waiters = () => ev(() => window.__diretor.session.waiters.length);
const until = async (cond) => {
  for (let i = 0; i < 100; i++) {
    if (await cond()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};
const stopper = new AbortController();
const waiting = client.callTool({ name: 'get_proposal', arguments: { proposalId: p3.id, waitSeconds: 30, sinceVersion: p3.version } }, undefined, { signal: stopper.signal }).catch(() => 'cancelado');
const started = await until(async () => (await waiters()) === 1);
stopper.abort();
const stoppedInEditor = await until(async () => (await waiters()) === 0);
await ev(() => window.__diretor.session.addNote('mais devagar, por favor'));
const p3s = await tool('get_proposal', { proposalId: p3.id });
check(
  'Claude para de esperar: o editor desiste na hora e a nota chega na próxima chamada',
  started && stoppedInEditor && (await waiting) === 'cancelado' && JSON.stringify(p3s.userNotes) === '["mais devagar, por favor"]',
  JSON.stringify({ started, stoppedInEditor, notes: p3s.userNotes }),
);
await tool('cancel_proposal', { proposalId: p3.id });

// 3. Desfazer/refazer a etapa aprovada
const undoOk = await ev(() => {
  const s = window.__diretor.session;
  s.undo(); // estilo da legenda
  s.undo(); // entrada aprovada
  const c = s.project.clips.find((x) => x.id === 'ttl_e2e');
  const none = Object.values(c.props).every((p) => p.keyframes.length === 0);
  s.redo();
  s.redo();
  const c2 = s.project.clips.find((x) => x.id === 'ttl_e2e');
  return none && Object.values(c2.props).some((p) => p.keyframes.length > 0);
});
check('desfaz e refaz a entrada separadamente', undoOk);

// Salva sozinho e reabre igual (a revisão só cresce, para o Claude nunca confundir projetos)
await page.waitForFunction(() => !window.__diretor.session.dirty && !!window.__diretor.session.filePath && !window.__diretor.projects.get().saving, null, { timeout: 10_000 });
const projFile = await ev(() => window.__diretor.session.filePath);
const savedPath = projFile;
const snap = () =>
  ev(() => {
    const s = window.__diretor.session;
    // Mesmos valores; a ordem das chaves no arquivo não importa.
    const sorted = (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v);
    return { rev: s.project.revision, json: JSON.stringify({ ...s.project, revision: 0 }, sorted), dirty: s.dirty };
  });
const before = await snap();
const reopened = await ev((p) => window.__diretor.openProject(p), projFile);
const after = await snap();
check('salva sozinho e reabre igual', !!savedPath && reopened && !before.dirty && before.json === after.json && after.rev > before.rev && !after.dirty, `revisão ${before.rev} → ${after.rev}`);
// Salvar uma cópia: grava em outro lugar com o nome do arquivo, entra na lista, e o editor continua no projeto de antes.
{
  const copyFile = join(out, 'cópia do roteiro.diretor.json');
  const copied = await ev((p) => window.__diretor.saveCopy(p), copyFile);
  const after = await ev(() => ({ path: window.__diretor.session.filePath, clips: window.__diretor.session.project.clips.length }));
  await page.waitForFunction((p) => window.__diretor.projects.get().items.some((i) => i.path === p), copyFile, { timeout: 5000 }).catch(() => undefined);
  const listed = await ev((p) => window.__diretor.projects.get().items.some((i) => i.path === p && i.name === 'cópia do roteiro'), copyFile);
  const json = existsSync(copyFile) ? JSON.parse(readFileSync(copyFile, 'utf8')) : null;
  check(
    'Salvar uma cópia: arquivo novo com o nome escolhido, na lista, e o editor continua no projeto',
    copied === copyFile && json?.name === 'cópia do roteiro' && json?.clips?.length === after.clips && after.path === projFile && listed,
    JSON.stringify({ copied, name: json?.name, path: after.path, listed }),
  );
}

// Exportar
const mp4 = join(out, 'exportado.mp4');
const t0 = Date.now();
const exp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), mp4);
check('exporta MP4', exp.ok, exp.error ?? `${((Date.now() - t0) / 1000).toFixed(1)}s`);
// O registro da exportação (exportacao.log): o vídeo foi lido em sequência pelo ffmpeg, não posicionado quadro a quadro.
const lastExportLog = () => {
  try {
    const line = readFileSync(join(out, 'perfil-electron', 'exportacao.log'), 'utf8').trim().split('\n').at(-1);
    return JSON.parse(line.slice(line.indexOf('{')));
  } catch {
    return null;
  }
};
{
  const info = lastExportLog();
  check('exportação lê o vídeo em sequência (ffmpeg), sem posicionar quadro a quadro', info?.videos?.reader >= 1 && info?.videos?.element === 0, JSON.stringify(info?.videos ?? null));
  check('registro da exportação tem o tempo de cada etapa', info && info.ok === true && info.msTotal && typeof info.msTotal.render === 'number' && info.porSegundo?.length >= 4, JSON.stringify(info?.msTotal ?? null));  // E o que mais muda o tempo e não dava para saber depois: a versão, onde a janela estava e se era na bateria.
  check(
    'registro da exportação diz a versão do app, onde a janela estava e se o notebook estava na bateria',
    info && /^\d+\.\d+/.test(info.app ?? '') && typeof info.janela === 'string' && info.janela.length > 0 && 'bateria' in info,
    JSON.stringify({ app: info?.app, janela: info?.janela, bateria: info?.bateria }),
  );
  // E o que pesa: em alguns quadros de amostra, o tempo de cada tipo de camada (e o nome da placa de vídeo).
  check(
    'registro da exportação diz o que pesa: quadros de amostra com o tempo de cada tipo de camada',
    info && typeof info.placa === 'string' && info.amostra?.quadros >= 1 && info.amostra.porTipo?.length >= 1 && info.amostra.porTipo.every((x) => typeof x.tipo === 'string' && x.ms >= 0 && x.porQuadro > 0),
    JSON.stringify({ placa: info?.placa, amostra: info?.amostra }),
  );
  // E as partes do desenho que prendem o processador (as chamadas do Chromium entram com o nome delas), mais a leitura do quadro pronto.
  check(
    'registro da exportação: as partes do desenho medidas uma a uma e a leitura do quadro pronto',
    info?.amostra?.leitura >= 0 && info.amostra.partes?.some((x) => x.nome === 'drawImage' && x.ms >= 0 && x.vezes > 0) && info.amostra.porTipo.every((x) => x.placa >= 0 && x.placa <= x.ms + 0.2),
    JSON.stringify(info?.amostra),
  );
  // E o que pesa em cada segundo do vídeo, mais o tempo dos vídeos separado (abrir, esperar o ffmpeg, entregar) e o tamanho dos quadros lidos.
  check(
    'registro da exportação: a amostra por segundo do vídeo e o tempo dos vídeos em abrir, esperar e entregar',
    info?.amostra?.porSegundo?.length >= 1 &&
      info.amostra.porSegundo.every((x) => Number.isInteger(x.s) && x.tipos && Object.values(x.tipos).every((ms) => ms >= 2)) &&
      info.videos?.ms?.open >= 0 &&
      info.videos.ms.wait >= 0 &&
      info.videos.ms.draw >= 0 &&
      info.videos.frames >= 1 &&
      // O quadro seguinte de cada vídeo é pedido enquanto o atual é desenhado: quase todos chegam assim.
      info.videos.ahead >= info.videos.frames / 2 &&
      info.videos.preopened >= 0 &&
      Object.entries(info.videos.sizes ?? {}).some(([size, n]) => /^\d+x\d+$/.test(size) && n >= 1),
    JSON.stringify({ porSegundo: info?.amostra?.porSegundo, videos: info?.videos }),
  );
}
// Onde o quadro é montado: sem placa de vídeo de verdade (como aqui), no processador. Pedindo a placa, o Diretor
// confere o primeiro quadro com o do processador antes de seguir, e o vídeo sai igual.
{
  const onCpu = lastExportLog()?.quadro;
  const mp4Gpu = join(out, 'exportado-placa.mp4');
  await ev(() => (window.__diretorExportCanvas = 'placa'));
  const expGpu = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), mp4Gpu);
  await ev(() => delete window.__diretorExportCanvas);
  const info = lastExportLog();
  const same = expGpu.ok ? psnr(mp4, mp4Gpu) : 0;
  check(
    'exportação: quadro montado no processador sem placa de verdade; pedindo a placa, confere o primeiro quadro e o vídeo sai igual',
    onCpu === 'processador' && expGpu.ok && info?.quadro === 'placa' && !info?.quadroNota && same > 40,
    JSON.stringify({ onCpu, quadro: info?.quadro, nota: info?.quadroNota ?? null, same, error: expGpu.error ?? null }),
  );
  // Na placa, ela mesma converte e lê o quadro pronto enquanto os seguintes são desenhados. Se essa leitura cai no meio
  // (aqui, de propósito, com dois quadros ainda nela), a exportação volta ao primeiro que faltou: nenhum some nem repete.
  const mp4Lost = join(out, 'exportado-placa-caiu.mp4');
  await ev(() => {
    window.__diretorExportCanvas = 'placa';
    const real = OffscreenCanvas.prototype.getContext;
    let once = true;
    OffscreenCanvas.prototype.getContext = function (kind, ...a) {
      const gl = real.call(this, kind, ...a);
      if (kind === 'webgl2' && gl && once && this.width === 1) {
        once = false;
        const fence = gl.fenceSync.bind(gl);
        let n = 0;
        gl.fenceSync = (...x) => {
          const s = fence(...x);
          if (++n === 30) gl.getExtension('WEBGL_lose_context').loseContext();
          return s;
        };
      }
      return gl;
    };
    window.__leituraDeVolta = () => (OffscreenCanvas.prototype.getContext = real);
  });
  const expLost = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), mp4Lost);
  await ev(() => {
    window.__leituraDeVolta();
    delete window.__leituraDeVolta;
    delete window.__diretorExportCanvas;
  });
  const lost = lastExportLog();
  const again = expLost.ok ? psnr(mp4Gpu, mp4Lost) : 0;
  check(
    'exportação pela placa: o quadro pronto é lido adiantado, e a leitura caindo no meio não perde nem repete quadro',
    info?.leitura === 'adiantada' && !info?.leituraNota && expLost.ok && lost?.leituraNota === 'a leitura pela placa falhou' && lost?.leitura === 'adiantada' && again > 45,
    JSON.stringify({ leitura: info?.leitura, nota: info?.leituraNota ?? null, caiu: lost?.leituraNota ?? null, depois: lost?.leitura, again, error: expLost.error ?? null }),
  );
  dropIfOk(mp4Lost, again > 45);
}
// Camadas esquecidas (Opacidade 0 e nada as usa): o vídeo sai igual, e o arquivo da escondida nem é lido.
{
  const before = lastExportLog()?.videos;
  const mp4Hidden = join(out, 'exportado-com-escondidas.mp4');
  const added = await ev(() => {
    const d = window.__diretor;
    const v = d.session.project.clips.find((c) => c.kind === 'video');
    const hide = (clipId) => ({ op: 'setProperty', clipId, prop: 'opacity', value: 0 });
    const r = d.session.dispatch([
      { op: 'addClip', clip: { kind: 'video', id: 'escondido', mediaId: v.mediaId, start: 0, duration: 2, row: 1, colorKey: { hue: [340, 40], sat: [10, 100], val: [0, 100] } } },
      { op: 'updateClip', clipId: 'escondido', set: { muted: true } },
      hide('escondido'),
      { op: 'addClip', clip: { kind: 'shape', id: 'escondida', start: 0, duration: 2, shape: { type: 'rect', width: 900, height: 500 } } },
      { op: 'setMask', clipId: 'escondida', template: 'circle', set: { maskFeather: 40 } },
      hide('escondida'),
    ]);
    return r.ok ? null : r.message;
  });
  await ev(() => (window.__diretorExportCanvas = 'placa'));
  const expHidden = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), mp4Hidden);
  await ev(() => delete window.__diretorExportCanvas);
  const info = lastExportLog();
  const same = expHidden.ok ? psnr(join(out, 'exportado-placa.mp4'), mp4Hidden) : 0;
  check(
    'camadas com Opacidade 0 que nada usa: o vídeo sai igual e a exportação não lê nem desenha nenhuma delas',
    !added && expHidden.ok && same > 60 && info?.videos?.reader === before?.reader && info?.videos?.frames <= before?.frames && !info?.amostra?.partes?.some((x) => x.nome === 'selecionar por cor'),
    JSON.stringify({ added, same, antes: [before?.reader, before?.frames], depois: [info?.videos?.reader, info?.videos?.frames], error: expHidden.error ?? null }),
  );
  dropIfOk(mp4Hidden, same > 60);
  await ev(() => window.__diretor.session.undo());
}
const probe = spawnSync(FFMPEG, ['-hide_banner', '-i', mp4], { encoding: 'utf8' }).stderr;
const dur = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe);
const seconds = dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : 0;
check('duração do MP4 = linha do tempo (4 s)', Math.abs(seconds - 4) < 0.1, `${seconds}s`);
check('MP4 tem áudio', /Audio:/.test(probe));
check('MP4 marcado como BT.709', /bt709/.test(probe), /Video: .*/.exec(probe)?.[0]);

// Prévia x exportação, e as duas x quadro exato do original. O clipe começa em 1 s do
// original, então o quadro f da linha do tempo deve mostrar o quadro 30 + f do arquivo.
// Inclui quadros que não são múltiplos de 3 (onde 1/30 não é exato em ponto flutuante).
const COUNTER = '100:34:2:2'; // número do quadro escrito pelo testsrc2
const srcPng = (n) => {
  const png = join(out, `original-q${n}.png`);
  if (!existsSync(png)) frameOf(src, n, png);
  return png;
};
// PSNR do contador contra os quadros n-1, n e n+1 do original: o do meio ganha com folga.
const best = (v) => v[1] > v[0] + 3 && v[1] > v[2] + 3;
for (const f of [2, 3, 5, 8, 18, 36, 44, 60, 101, 117]) {
  await ev((tt) => window.__diretor.playback.seek(tt), f / 30);
  await settled();
  const dataUrl = await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'));
  const prevPng = join(out, `cmp-previa-q${f}.png`);
  writeFileSync(prevPng, Buffer.from(dataUrl.split(',')[1], 'base64'));
  const expPng = join(out, `cmp-export-q${f}.png`);
  frameOf(mp4, f, expPng);
  const full = psnr(prevPng, expPng);
  const n = 30 + f;
  const ex = [n - 1, n, n + 1].map((k) => psnr(expPng, srcPng(k), COUNTER));
  const pv = [n - 1, n, n + 1].map((k) => psnr(prevPng, srcPng(k), COUNTER));
  check(`quadro ${f}: prévia = exportação = quadro ${n} do original`, full > 30 && best(ex) && best(pv), `PSNR ${full.toFixed(1)} dB; contador exp ${ex.map((v) => v.toFixed(0)).join('/')} prévia ${pv.map((v) => v.toFixed(0)).join('/')}`);
}

await shot('4-final');

// Vídeo que sumiu do disco: a exportação recusa na hora, com o nome do arquivo, sem criar MP4.
const missingOut = join(out, 'nao-deve-existir.mp4');
const t1 = Date.now();
const bad = await ev((p) => {
  const d = window.__diretor;
  const pr = structuredClone(d.session.project);
  pr.media[0].path += '.sumiu.mp4';
  return d.exportProject(pr, { outPath: p });
}, missingOut);
check(
  'vídeo ausente: exportação falha rápido e diz que o arquivo sumiu',
  !bad.ok && /Não consegui abrir/.test(bad.error ?? '') && /não encontrado/.test(bad.error ?? '') && !existsSync(missingOut),
  `${((Date.now() - t1) / 1000).toFixed(1)}s`,
);

// Temporários da exportação (o destino só é trocado quando o MP4 fica pronto).
const leftovers = () => readdirSync(out).filter((f) => f.includes('.diretor-'));
const contents = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : null);
// ffmpeg ainda rodando (preso esperando quadros depois de cancelar, por exemplo).
const ffmpegRunning = () => {
  if (process.platform === 'win32') {
    const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq ffmpeg.exe', '/NH', '/FO', 'CSV'], { encoding: 'utf8' });
    return (r.stdout || '').split('\n').filter((l) => /ffmpeg\.exe/i.test(l)).length;
  }
  const r = spawnSync('pgrep', ['-x', 'ffmpeg'], { encoding: 'utf8' });
  return (r.stdout || '').split('\n').filter(Boolean).length;
};

// Cancelar no meio: para logo, não deixa MP4 pela metade e não mexe no arquivo que já existia no destino.
const cancelOut = join(out, 'cancelado.mp4');
writeFileSync(cancelOut, 'exportação anterior');
const cancelled = await ev(
  (p) =>
    new Promise((done) => {
      const d = window.__diretor;
      let frames = 0;
      d.exportProject(d.session.project, {
        outPath: p,
        onProgress: (x) => {
          frames = x.frame;
          if (x.frame === 10) void d.cancelExport();
        },
      }).then((r) => done({ ...r, frames }));
    }),
  cancelOut,
);
check(
  'cancelar a exportação para na hora e mantém o arquivo que já existia',
  cancelled.cancelled === true && cancelled.frames <= 12 && contents(cancelOut) === 'exportação anterior' && leftovers().length === 0,
  JSON.stringify(cancelled),
);

// Cancelar enquanto os vídeos são conferidos: não abre a janela de salvar nem grava nada.
const preOut = join(out, 'cancelado-antes.mp4');
writeFileSync(preOut, 'não mexer');
const pre = await ev((p) => {
  const d = window.__diretor;
  const r = d.exportProject(d.session.project, { outPath: p });
  void d.cancelExport();
  return r;
}, preOut);
check('cancelar durante a conferência dos vídeos não grava nada', pre.cancelled === true && contents(preOut) === 'não mexer' && leftovers().length === 0, JSON.stringify(pre));

// Cancelar no último quadro, com o ffmpeg ainda finalizando: é cancelamento, não "falha".
const lastOut = join(out, 'cancelado-no-fim.mp4');
const last = await ev(
  (p) =>
    new Promise((done) => {
      const d = window.__diretor;
      d.exportProject(d.session.project, {
        outPath: p,
        onProgress: (x) => {
          if (x.frame === x.total) void d.cancelExport();
        },
      }).then(done);
    }),
  lastOut,
);
check('cancelar no último quadro não vira "falha na exportação"', last.cancelled === true && !last.error && !existsSync(lastOut) && leftovers().length === 0, JSON.stringify(last));
const stillRunning = ffmpegRunning();
check('depois de cancelar, nenhum ffmpeg fica rodando', stillRunning === 0, `${stillRunning} processo(s)`);

// Nome longo com acentos: o temporário não pode repetir o nome escolhido. O limite é de 255
// bytes por nome no Linux e de 255 unidades UTF-16 no Windows; o nome fica perto do limite
// do sistema, de modo que um temporário que o repetisse passaria dele.
const nameSize = (n) => (process.platform === 'win32' ? n.length : Buffer.byteLength(n));
let longName = '';
while (nameSize(`${longName}ação.mp4`) <= 241) longName += 'ação ';
longName = `${longName.trim()}.mp4`;
const longOut = join(out, longName);
const longExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), longOut);
check(
  'exporta com nome longo e acentuado',
  longExp.ok && existsSync(longOut) && leftovers().length === 0,
  `${longName.length} caracteres, ${Buffer.byteLength(longName)} bytes${longExp.error ? `; ${longExp.error.slice(0, 200)}` : ''}`,
);
rmSync(longOut, { force: true }); // caminho longo demais para guardar no artefato do CI

/**
 * Prende um arquivo como um player faz no Windows: trocá-lo é recusado (EPERM) até soltar.
 * No Windows, outro processo o abre sem permitir apagar; no Linux como root, o arquivo fica
 * imutável (chattr +i), que recusa a troca com o mesmo erro. Devolve a função que solta,
 * ou null se este sistema não tem como prender um arquivo.
 */
async function holdFile(path) {
  if (process.platform === 'win32') {
    const ps = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', "$f = [System.IO.File]::Open($env:LOCK_PATH, 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('preso'); [Console]::Out.Flush(); Start-Sleep -Seconds 300"],
      { env: { ...process.env, LOCK_PATH: path }, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    await new Promise((res, rej) => {
      ps.stdout.on('data', (d) => /preso/.test(String(d)) && res());
      ps.once('exit', (c) => rej(new Error(`o PowerShell que prende o arquivo saiu (${c})`)));
      setTimeout(() => rej(new Error('o PowerShell não abriu o arquivo a tempo')), 60_000);
    });
    return async () => {
      if (ps.exitCode !== null) return;
      const gone = new Promise((r) => ps.once('exit', r));
      ps.kill();
      await gone;
    };
  }
  if (process.platform === 'linux' && spawnSync('chattr', ['+i', path], { stdio: 'ignore' }).status === 0) {
    return async () => void spawnSync('chattr', ['-i', path], { stdio: 'ignore' });
  }
  return null;
}
const waitFor = async (cond, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await cond()) return true;
  return false;
};

// Destino aberto em outro programa: o editor tenta de novo por alguns segundos e depois salva
// o vídeo pronto ao lado como "nome (1).mp4", com aviso; nada se perde.
const lockedOut = join(out, 'aberto no player.mp4');
writeFileSync(lockedOut, 'vídeo aberto no player');
let release = await holdFile(lockedOut);
const asDir = !release;
if (asDir) {
  // Sem como prender um arquivo aqui: o destino vira uma pasta, que também não pode ser substituída.
  rmSync(lockedOut);
  mkdirSync(lockedOut);
  writeFileSync(join(lockedOut, 'dentro.txt'), 'vídeo aberto no player');
  release = async () => undefined;
}
const t2 = Date.now();
const locked = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), lockedOut);
const lockedSecs = ((Date.now() - t2) / 1000).toFixed(1);
await release();
const altOut = join(out, 'aberto no player (1).mp4');
const altDur = /Duration: (\d+):(\d+):([\d.]+)/.exec(spawnSync(FFMPEG, ['-hide_banner', '-i', altOut], { encoding: 'utf8' }).stderr);
const altSeconds = altDur ? Number(altDur[1]) * 3600 + Number(altDur[2]) * 60 + Number(altDur[3]) : 0;
const untouched = contents(asDir ? join(lockedOut, 'dentro.txt') : lockedOut) === 'vídeo aberto no player';
check(
  'destino aberto em outro programa: o vídeo pronto é salvo ao lado, com aviso, e nada se perde',
  locked.ok && basename(locked.outPath ?? '') === basename(altOut) && /aberto em outro programa/.test(locked.warning ?? '') && Math.abs(altSeconds - seconds) < 0.1 && untouched && leftovers().length === 0,
  `${lockedSecs}s${asDir ? ' (destino como pasta)' : ''}; ${JSON.stringify({ outPath: locked.outPath && basename(locked.outPath), warning: locked.warning, error: locked.error, altSeconds })}`,
);

// Cancelar enquanto o editor espera o destino preso soltar (o ffmpeg já terminou): o arquivo
// antigo fica intacto, nada é gravado ao lado e não sobra temporário.
const heldOut = join(out, 'preso ao cancelar.mp4');
writeFileSync(heldOut, 'não mexer');
const releaseHeld = await holdFile(heldOut);
if (!releaseHeld) {
  skip('cancelar enquanto o destino está preso', 'sem como prender um arquivo neste sistema');
} else {
  await ev((p) => {
    const d = window.__diretor;
    window.__held = { frame: 0, total: 1, result: null };
    void d.exportProject(d.session.project, { outPath: p, onProgress: (x) => Object.assign(window.__held, x) }).then((r) => (window.__held.result = r));
  }, heldOut);
  const allFrames = await waitFor(() => ev(() => window.__held.frame === window.__held.total), 180_000);
  const ffmpegDone = allFrames && (await waitFor(() => ffmpegRunning() === 0, 30_000));
  const t3 = Date.now();
  await ev(() => window.__diretor.cancelExport());
  await waitFor(() => ev(() => !!window.__held.result), 15_000);
  const cancelSecs = (Date.now() - t3) / 1000;
  const held = await ev(() => window.__held.result);
  await releaseHeld();
  check(
    'cancelar enquanto o destino está preso não mexe no arquivo nem grava nada ao lado',
    allFrames && ffmpegDone && held?.cancelled === true && contents(heldOut) === 'não mexer' && !existsSync(join(out, 'preso ao cancelar (1).mp4')) && leftovers().length === 0 && cancelSecs < 2.5,
    `${cancelSecs.toFixed(1)}s depois de cancelar; ${JSON.stringify(held)}`,
  );
}

// 4. Interface: campo numérico, arrasto da borda do vídeo, lixeira e botão do modo econômico.
// Digitar o fim de uma legenda e clicar em outra antes do Enter: o número vai para a legenda certa, sem os limites da outra.
const capA = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'caption').id);
await ev((id) => {
  const s = window.__diretor.session;
  s.dispatch([{ op: 'addClip', clip: { kind: 'caption', id: 'cap_b', text: 'Segunda legenda', start: 3.6, duration: 2 } }]);
  s.setSelection({ clipIds: [id] });
}, capA);
const endField = page.locator('.field', { hasText: 'Fim (s)' }).locator('input');
await endField.click();
await endField.fill('2');
await page.click('[data-clip="cap_b"]');
await page.waitForTimeout(100);
const capEnd = await ev((id) => {
  const c = window.__diretor.session.project.clips.find((x) => x.id === id);
  return Math.round((c.start + c.duration) * 1000) / 1000;
}, capA);
check('campo numérico: clicar em outro clipe grava o valor digitado no clipe certo', capEnd === 2, `fim da legenda: ${capEnd}`);

// Arrastar a borda esquerda do vídeo: durante o arrasto ele já aparece como vai ficar (no lugar, mais curto).
// O clique em cap_b acima rola a linha do tempo até ela quando ela não cabe na tela (o zoom não se ajusta mais a
// cada mudança de duração): volta ao começo, para a borda esquerda do vídeo ficar à vista.
await ev(
  () =>
    new Promise((r) => {
      document.querySelector('.tl-scroll').scrollLeft = 0;
      requestAnimationFrame(() => requestAnimationFrame(() => r()));
    }),
);
const block = page.locator(`[data-clip="${vid}"]`);
const b0 = await block.boundingBox();
const vidDur = await ev((id) => window.__diretor.session.project.clips.find((x) => x.id === id).duration, vid);
const pxPerSec = b0.width / vidDur;
const hb = await page.locator(`[data-clip="${vid}"] .handle.l`).boundingBox();
await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
await page.mouse.down();
await page.mouse.move(hb.x + hb.width / 2 + pxPerSec, hb.y + hb.height / 2, { steps: 6 });
const bDrag = await block.boundingBox();
await page.mouse.up();
await page.waitForTimeout(100);
const trimmed = await ev((id) => {
  const c = window.__diretor.session.project.clips.find((x) => x.id === id);
  return { start: c.start, in: c.in, duration: c.duration };
}, vid);
check(
  'arrastar a borda esquerda do vídeo mostra o resultado certo durante o arrasto',
  Math.abs(bDrag.x - b0.x) < 3 && Math.abs(bDrag.width - (b0.width - pxPerSec)) < 4 && trimmed.start === 0 && trimmed.in === 2 && trimmed.duration === vidDur - 1,
  JSON.stringify({ antes: Math.round(b0.x), durante: Math.round(bDrag.x), ...trimmed }),
);
await ev(() => window.__diretor.session.undo());

// Lixeira com um ponto de animação selecionado: remove o ponto, não o clipe.
const kfBefore = await ev(() => {
  const s = window.__diretor.session;
  const c = s.project.clips.find((x) => x.id === 'ttl_e2e');
  const [prop, ap] = Object.entries(c.props).find(([, p]) => p.keyframes.length);
  const k = ap.keyframes[ap.keyframes.length - 1];
  s.setSelection({ clipIds: [c.id], keyframe: { clipId: c.id, prop, keyframeId: k.id } });
  return Object.values(c.props).reduce((n, p) => n + p.keyframes.length, 0);
});
await page.click('[data-testid=trash]');
const kfAfter = await ev(() => {
  const c = window.__diretor.session.project.clips.find((x) => x.id === 'ttl_e2e');
  return c ? Object.values(c.props).reduce((n, p) => n + p.keyframes.length, 0) : -1;
});
check('lixeira com ponto selecionado remove só o ponto', kfAfter >= 0 && kfAfter < kfBefore, `pontos: ${kfBefore} → ${kfAfter}`);
await ev(() => window.__diretor.session.undo());

// As chaves do pedido (Aplicar direto, Modo econômico, Completar pedido, Roteiro antes) ficam
// num menu, no botão Pedido ao lado do microfone: abre, liga ou desliga e fecha.
const openChatOptions = async () => {
  if (!(await page.$('[data-testid=chat-options-menu]'))) await page.click('[data-testid=chat-options]');
  await page.waitForSelector('[data-testid=chat-options-menu]');
};
const closeChatOptions = async () => {
  if (await page.$('[data-testid=chat-options-menu]')) await page.click('[data-testid=chat-options]');
  await page.waitForSelector('[data-testid=chat-options-menu]', { state: 'detached' });
};
const chatOption = async (id) => {
  await openChatOptions();
  await page.click(`[data-testid=${id}]`);
  await closeChatOptions();
};
// Modelo e raciocínio: o botão Modelo, ao lado do Pedido, abre um menu; escolher já vale e fecha o menu.
const openModelMenu = async () => {
  if (!(await page.$('[data-testid=ai-model-menu]'))) await page.click('[data-testid=ai-model-btn]');
  await page.waitForSelector('[data-testid=ai-model-menu]');
};
const modelMenuClosed = () =>
  page
    .waitForSelector('[data-testid=ai-model-menu]', { state: 'detached', timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
const pickModel = async (id) => {
  await openModelMenu();
  await page.click(`[data-testid="ai-model-opt-${id}"]`);
  return modelMenuClosed();
};
const pickEffort = async (id) => {
  await openModelMenu();
  await page.click(`[data-testid=ai-effort-${id}]`);
  return modelMenuClosed();
};
const modelBtn = async () => ((await page.textContent('[data-testid=ai-model-btn]')) ?? '').trim();
const modelPref = (k) => ev((kk) => JSON.parse(localStorage.getItem('diretor.ia.modelo') ?? 'null')?.prefs?.[kk] ?? { model: 'default', effort: 'auto' }, k);
// Sem a linha "Claude pronto": o painel diz numa marca se achou o programa (ready), se está trabalhando (busy)...
const aiReady = () => page.waitForFunction(() => document.querySelector('[data-testid=chat-panel]')?.dataset.ai === 'ready', null, { timeout: 15_000 });

// Modo econômico: um clique desliga e outro liga de novo, sem painel e sem números em KB no chat.
await openChatOptions();
const pedido = await ev(() => ({
  botao: document.querySelector('[data-testid=chat-options]')?.textContent.trim(),
  chaves: [...document.querySelectorAll('[data-testid=chat-options-menu] .chat-opt b')].map((b) => b.textContent),
  frases: [...document.querySelectorAll('[data-testid=chat-options-menu] .chat-opt-text > span')].filter((e) => e.textContent.length > 30).length,
  ligadas: document.querySelectorAll('[data-testid=chat-options-menu] .chat-opt[aria-pressed=true]').length,
}));
check(
  'Pedido (antigo Opções): as 4 chaves na ordem, cada uma com a frase do que faz, e o botão conta as ligadas',
  JSON.stringify(pedido.chaves) === JSON.stringify(['Aplicar direto', 'Modo econômico', 'Completar pedido', 'Roteiro antes']) && pedido.frases === 4 && pedido.botao === `Pedido${pedido.ligadas}`,
  JSON.stringify(pedido),
);
const ecoState = () => ev(() => ({ on: window.__diretor.session.settings.economy, pressed: document.querySelector('[data-testid=eco-toggle]').getAttribute('aria-pressed') }));
const eco0 = await ecoState();
await page.click('[data-testid=eco-toggle]');
const eco1 = await ecoState();
await shot('5-modo-economico');
await page.click('[data-testid=eco-toggle]');
const eco2 = await ecoState();
await closeChatOptions();
const kbNoChat = await ev(() => /\d\s*KB\b/i.test(document.querySelector('[data-testid=chat-panel]').innerText));
check(
  'modo econômico liga e desliga com um clique, sem números em KB no chat',
  eco0.on === true && eco0.pressed === 'true' && eco1.on === false && eco1.pressed === 'false' && eco2.on === true && !kbNoChat,
  JSON.stringify({ eco0, eco1, eco2, kbNoChat }),
);

// Chat guiado: o cartão que pede uma ação aparece na área da conversa (o chat rola até ele com
// animação), com o botão principal à vista, e o guia acima da conversa diz o próximo passo.
const guided = (card, button) =>
  page
    .waitForFunction(
      ([c, b]) => {
        const box = document.querySelector('.assist-scroll')?.getBoundingClientRect();
        const el = document.querySelector(`[data-testid=${c}]`)?.getBoundingClientRect();
        const btn = document.querySelector(`[data-testid=${b}]`)?.getBoundingClientRect();
        if (!box || !el || !btn) return false;
        // Rolou até o cartão: o começo dele no alto da conversa (cartão maior que a área) ou ele inteiro à vista.
        const atTop = Math.abs(el.top - box.top - 8) < 24;
        const whole = el.top >= box.top - 1 && el.bottom <= box.bottom + 1;
        return (atTop || whole) && btn.top >= box.top && btn.bottom <= box.bottom + 1;
      },
      [card, button],
      { timeout: 5_000 },
    )
    // Espera a animação (o cartão subindo e brilhando) para a captura sair limpa.
    .then(() => page.waitForTimeout(900).then(() => true))
    .catch(() => false);
const guideNow = () =>
  ev(() => ({
    texto: document.querySelector('[data-testid=flow-guide]')?.textContent ?? '',
    etapas: [...document.querySelectorAll('[data-testid=flow-steps] li')].map((li) => `${li.dataset.step}:${li.className}`).join(' '),
  }));

// Chat dentro do Diretor: a mensagem vai para o Claude Code (aqui, o simulado), que usa o
// servidor do Diretor e deixa a edição como rascunho. Com imagem, e retomando a mesma conversa.
const iaCalls = () => (existsSync(iaLog) ? readFileSync(iaLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const discardOpen = async () => {
  if (await ev(() => !!window.__diretor.session.openProposal)) {
    await page.click('[data-testid=discard]');
    await page.waitForFunction(() => !window.__diretor.session.openProposal, null, { timeout: 10_000 });
  }
};
await discardOpen();
await ev(() => window.__diretor.session.setSelection({ clipIds: ['ttl_e2e'] }));
await aiReady();
// Chat mais limpo: sem a linha "Claude pronto" e sem a barra de modelo no alto. "Nova conversa" é um ícone
// no canto das abas, e Pedido e Modelo ficam na barra da caixa de texto, ao lado do microfone.
const cleanChat = await ev(() => {
  const panel = document.querySelector('[data-testid=chat-panel]');
  const tabs = panel.querySelector('.assist-tabs');
  const fresh = tabs.querySelector('[data-testid=ai-new]');
  const row = panel.querySelector('.chat-composer .composer-row');
  const wanted = ['ai-attach', 'ai-mic', 'chat-options', 'ai-model-btn', 'ai-send'];
  return {
    semStatus: !panel.querySelector('[data-testid=ai-status], [data-testid=ai-model-bar]') && [...panel.querySelectorAll('select')].every((el) => el.closest('.assist-scroll')) && !/Claude pronto/.test(panel.innerText),
    novaNasAbas: !!fresh && fresh.textContent.trim() === '' && fresh.title.startsWith('Nova conversa'),
    barra: [...row.querySelectorAll('[data-testid]')].map((e) => e.dataset.testid).filter((t) => wanted.includes(t)),
    linhas: new Set(wanted.map((t) => Math.round(row.querySelector(`[data-testid=${t}]`)?.getBoundingClientRect().top ?? -1))).size,
  };
});
check(
  'chat mais limpo: sem "Claude pronto" nem barra de modelo no alto, Nova conversa como ícone nas abas, e Pedido e Modelo ao lado do microfone, numa linha só',
  cleanChat.semStatus && cleanChat.novaNasAbas && JSON.stringify(cleanChat.barra) === JSON.stringify(['ai-attach', 'ai-mic', 'chat-options', 'ai-model-btn', 'ai-send']) && cleanChat.linhas === 1,
  JSON.stringify(cleanChat),
);
const png = join(out, 'referencia.png');
frameOf(src, 10, png);
await page.setInputFiles('.chat-composer input[type=file]', png);
await page.waitForSelector('[data-testid=ai-attachments] img');
await page.fill('[data-testid=ai-input]', 'anima o título entrando suave, igual à imagem');
await page.press('[data-testid=ai-input]', 'Enter');
await page.waitForSelector('[data-testid=ai-msg-assistant]', { timeout: 60_000 });
await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 });
await shot('6-chat-claude');
const c1 = iaCalls()[0];
const prop1 = await ev(() => window.__diretor.session.openProposal?.title ?? null);
const reply1 = await page.textContent('[data-testid=ai-msg-assistant]');
check(
  'chat: a mensagem (com imagem) vai ao Claude Code, que deixa a edição como rascunho e responde no painel',
  c1 && !c1.codex && c1.images === 1 && /entrando suave/.test(c1.text) && !c1.resume && prop1 === 'Claude: entrada suave' && /entrada suave/.test(reply1 ?? '') &&
    c1.args.includes('--strict-mcp-config') && c1.args[c1.args.indexOf('--tools') + 1] === '' && samePath(c1.server.command, info.mcp.command),
  JSON.stringify({ texto: c1?.text, imagens: c1?.images, proposta: prop1, resposta: reply1 }),
);
// O modelo à vista: "Padrão da conta" vai como --model default. Depois da primeira resposta, o botão Modelo
// diz qual modelo é o padrão e o raciocínio ("Opus 5.5 · Normal"), e o menu mostra quem respondeu por último.
const btn1 = await modelBtn();
await openModelMenu();
const seen1 = await ev(() => document.querySelector('[data-testid=ai-model-menu] [data-testid=ai-model-seen]')?.textContent ?? '');
const defaultOption1 = await ev(() => document.querySelector('[data-testid=ai-model-opt-default] b')?.textContent ?? '');
const efforts1 = await ev(() => [...document.querySelectorAll('[data-testid=ai-model-menu] [data-testid^=ai-effort-]')].map((b) => `${b.textContent}${b.getAttribute('aria-checked') === 'true' ? '*' : ''}`));
await page.waitForTimeout(250); // o menu termina de aparecer (animação curta) antes da captura
await shot('chat-limpo-2-modelo');
await page.click('[data-testid=ai-model-btn]');
const toggled1 = await modelMenuClosed();
check(
  'chat: o botão Modelo diz o modelo de fato e o raciocínio, e o menu mostra quem respondeu, o padrão e os 4 níveis',
  c1?.args[c1.args.indexOf('--model') + 1] === 'default' && !c1?.args.includes('--effort') && btn1 === 'Opus 5.5 · Normal' && seen1 === 'Opus 5.5' &&
    defaultOption1 === 'Padrão da conta · Opus 5.5' && JSON.stringify(efforts1) === JSON.stringify(['Rápido', 'Normal*', 'Profundo', 'Máximo']) && toggled1,
  JSON.stringify({ modelo: c1?.args[c1.args.indexOf('--model') + 1], botao: btn1, visto: seen1, opcao: defaultOption1, niveis: efforts1, fechou: toggled1 }),
);
await openChatOptions();
await page.waitForTimeout(250);
await shot('chat-limpo-1-pedido');
await closeChatOptions();
await discardOpen();

await page.fill('[data-testid=ai-input]', 'agora mais devagar');
await page.press('[data-testid=ai-input]', 'Enter');
await page.waitForFunction(() => document.querySelectorAll('[data-testid=ai-msg-assistant]').length === 2, null, { timeout: 60_000 });
const c2 = iaCalls()[1];
check('chat: a segunda mensagem continua a mesma conversa', c2 && /^sim-/.test(c2.resume ?? '') && c2.args.includes('--resume'), String(c2?.resume));
await discardOpen();

// Parar no meio: o programa fecha e o painel volta a aceitar mensagens.
await page.fill('[data-testid=ai-input]', 'pode demorar');
await page.press('[data-testid=ai-input]', 'Enter');
await page.waitForSelector('[data-testid=ai-stop]', { timeout: 10_000 });
await page.waitForFunction(() => /Trabalhando nisso/.test(document.querySelector('[data-testid=chat-panel]')?.textContent ?? ''), null, { timeout: 30_000 });
// Sem a linha de status, o aviso de que a IA está trabalhando fica na própria conversa.
const busyNote = await ev(() => ({
  aviso: document.querySelector('.assist-scroll [data-testid=ai-thinking]')?.textContent ?? '',
  marca: document.querySelector('[data-testid=chat-panel]')?.dataset.ai,
  enviar: !!document.querySelector('[data-testid=ai-send]'),
}));
await shot('chat-limpo-4-trabalhando');
await page.click('[data-testid=ai-stop]');
const stopped = await page
  .waitForSelector('[data-testid=ai-send]', { timeout: 15_000 })
  .then(() => true)
  .catch(() => false);
check(
  'chat: trabalhando, o aviso "Claude está trabalhando…" fica na conversa e o Parar no lugar do Enviar, que encerra a resposta',
  stopped && /Claude está trabalhando/.test(busyNote.aviso) && busyNote.marca === 'busy' && !busyNote.enviar,
  JSON.stringify(busyNote),
);

// Sem login: o erro aparece com o botão para entrar na conta.
await page.fill('[data-testid=ai-input]', 'erro-login');
await page.press('[data-testid=ai-input]', 'Enter');
await page.waitForSelector('[data-testid=ai-msg-error] button', { timeout: 30_000 });
const loginBubbles = await ev(() => ({
  errors: document.querySelectorAll('[data-testid=ai-msg-error]').length,
  asReply: [...document.querySelectorAll('[data-testid=ai-msg-assistant]')].some((el) => /Not logged in/.test(el.textContent ?? '')),
}));
check(
  'chat: sem login, um aviso só, com "Entrar na conta" (não aparece como resposta)',
  /Entrar na conta/.test((await page.textContent('[data-testid=ai-msg-error]')) ?? '') && loginBubbles.errors === 1 && !loginBubbles.asReply,
  JSON.stringify(loginBubbles),
);

// Trocar o modelo e o raciocínio pelo botão Modelo. O Fable mostra o aviso dos créditos extras dentro do
// menu, que só fecha em "Usar o Fable" ou Cancelar; os outros valem e fecham o menu na hora.
await openModelMenu();
await page.click('[data-testid=ai-model-opt-fable]');
const fableWarned = await page
  .waitForSelector('[data-testid=ai-model-menu] [data-testid=ai-credits-warn]', { timeout: 5_000 })
  .then(() => true)
  .catch(() => false);
const fableWaits = !!(await page.$('[data-testid=ai-model-menu]')) && (await modelPref('claude')).model === 'default';
await shot('chat-limpo-3-aviso-do-fable');
await page.click('[data-testid=ai-credits-cancel]');
const cancelClosed = await modelMenuClosed();
const afterCancel = (await modelPref('claude')).model;
check(
  'chat: o Fable avisa dos créditos extras dentro do menu, que espera a resposta, e Cancelar fecha mantendo o modelo de antes',
  fableWarned && fableWaits && cancelClosed && afterCancel === 'default',
  JSON.stringify({ avisou: fableWarned, esperou: fableWaits, fechou: cancelClosed, modelo: afterCancel }),
);
const sonnetClosed = await pickModel('sonnet');
const highClosed = await pickEffort('high');
const btnPicked = await modelBtn();
const callsBefore = iaCalls().length;
await page.fill('[data-testid=ai-input]', 'faz de novo com outro modelo');
await page.press('[data-testid=ai-input]', 'Enter');
const sonnetSeen = await page
  .waitForFunction(() => /^Sonnet 5\.5 · Profundo$/.test(document.querySelector('[data-testid=ai-model-btn]')?.textContent.trim() ?? ''), null, { timeout: 60_000 })
  .then(() => true)
  .catch(() => false);
await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 });
const cm = iaCalls()[callsBefore];
const savedPref = await ev(() => JSON.parse(localStorage.getItem('diretor.ia.modelo') ?? 'null')?.prefs?.claude ?? null);
check(
  'chat: escolher o modelo e o raciocínio fecha o menu na hora; eles vão para o Claude Code (retomando a conversa), ficam guardados, e o botão diz a versão que respondeu',
  sonnetClosed && highClosed && btnPicked === 'Sonnet · Profundo' && sonnetSeen &&
    cm?.args[cm.args.indexOf('--model') + 1] === 'sonnet' && cm?.args[cm.args.indexOf('--effort') + 1] === 'high' && cm?.args.includes('--resume') &&
    savedPref?.model === 'sonnet' && savedPref?.effort === 'high',
  JSON.stringify({ fechou: [sonnetClosed, highClosed], botao: btnPicked, visto: sonnetSeen, args: cm?.args.filter((a, i) => ['--model', '--effort'].includes(cm.args[i - 1])), guardado: savedPref }),
);
await shot('6b-chat-modelo');
await discardOpen();
await pickModel('default');
await pickEffort('auto');

// Completar pedido: um pedido de criar vídeo com lacunas mostra o resumo antes de ir para a IA.
// "imagens cinematográficas" com "só use vídeo" vira pergunta; a resposta vai junto com o pedido.
const callsBrief = iaCalls().length;
await page.fill('[data-testid=ai-input]', 'cria um vídeo de 15 segundos com bastante legendas e imagens cinematográficas, só use vídeo');
await page.press('[data-testid=ai-input]', 'Enter');
const briefShown = await page
  .waitForSelector('[data-testid=brief-card]', { timeout: 10_000 })
  .then(() => true)
  .catch(() => false);
const briefQs = await ev(() => [...document.querySelectorAll('[data-testid^=brief-q-]')].map((e) => e.getAttribute('data-testid')));
const heldBack = iaCalls().length === callsBrief;
const briefInView = briefShown && (await guided('brief-card', 'brief-send'));
const briefGuide = await guideNow();
await shot('6c-chat-completar-pedido');
check(
  'chat guiado: o resumo aparece sozinho na conversa, com "Enviar com este resumo" à vista, e o guia diz o próximo passo nas etapas',
  briefInView && /Confira o resumo do pedido/.test(briefGuide.texto) && /^resumo:current roteiro:todo montagem:todo/.test(briefGuide.etapas),
  JSON.stringify(briefGuide),
);
if (briefShown) {
  await page.click('[data-testid=brief-q-midia] .chip-btn >> nth=1');
  // Biblioteca de estilos: liga o Showreel junto com os que já vêm ligados.
  await page.click('[data-testid=brief-style-showreel]');
  await page.waitForSelector('[data-testid=brief-item-estilo-showreel-ritmo]', { timeout: 5_000 }).catch(() => {});
  await page.click('[data-testid=brief-send]');
}
for (let i = 0; i < 120 && iaCalls().length === callsBrief; i++) await new Promise((r) => setTimeout(r, 500));
await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 60_000 }).catch(() => {});
const cb = iaCalls()[callsBrief];
check(
  'chat: pedido vago de criar vídeo mostra o resumo, pergunta o que é ambíguo e só envia depois, com as respostas',
  briefShown && heldBack && briefQs.includes('brief-q-midia') && briefQs.includes('brief-q-textos') &&
    /Resumo do pedido/.test(cb?.text ?? '') && /nenhuma foto baixada/.test(cb?.text ?? '') && /15 s exatos/.test(cb?.text ?? '') && /edição dinâmica/.test(cb?.text ?? '') && /Ritmo \(showreel\)/.test(cb?.text ?? ''),
  JSON.stringify({ mostrou: briefShown, segurou: heldBack, perguntas: briefQs, texto: cb?.text?.slice(-400) }),
);
await discardOpen();

// Aba do Codex: a mesma coisa pelo `codex exec`, com o conector aprovado e sem mexer em arquivos.
await page.click('[data-testid=ai-tab-codex]');
await aiReady();
await pickEffort('low');
await page.fill('[data-testid=ai-input]', 'faz uma entrada suave no título');
await page.press('[data-testid=ai-input]', 'Enter');
await page.waitForSelector('[data-testid=ai-msg-assistant]', { timeout: 60_000 });
await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 });
await shot('7-chat-codex');
const cx = iaCalls().find((c) => c.codex);
const propCx = await ev(() => window.__diretor.session.openProposal?.title ?? null);
const cfgOf = (key) => cx?.args.find((a, i) => cx.args[i - 1] === '-c' && a.startsWith(`${key}=`));
const disabled = cx?.args.filter((_, i) => cx.args[i - 1] === '--disable') ?? [];
const codexLog = await ev(() => window.__diretor.session.activity.map((a) => a.text).filter((t) => /^Codex /.test(t)));
check(
  'chat: o Codex recebe o conector do Diretor aprovado, sem terminal, e deixa a edição como rascunho',
  cx &&
    propCx === 'Codex: entrada suave' &&
    !cx.args.includes('--sandbox') &&
    disabled.includes('shell_tool') && !disabled.includes('view_image') &&
    cfgOf('default_permissions') === 'default_permissions="diretor-chat"' &&
    cfgOf('permissions.diretor-chat.filesystem') === 'permissions.diretor-chat.filesystem={":minimal"="read"}' &&
    cfgOf('approval_policy') === 'approval_policy="never"' &&
    cfgOf('model_reasoning_effort') === 'model_reasoning_effort="low"' &&
    cfgOf('model') === 'model="gpt-6.2-sol"' &&
    samePath(cx.server.command, info.mcp.command) &&
    !!cx.server.env.DIRETOR_BRIDGE_FILE && samePath(cx.server.env.DIRETOR_BRIDGE_FILE, info.bridgeFile) &&
    codexLog.includes('Codex enviou uma proposta'),
  JSON.stringify({ proposta: propCx, permissoes: cfgOf('default_permissions'), desligado: disabled, atividade: codexLog }),
);
await discardOpen();
await pickEffort('auto');

// Nova conversa: a antiga é apagada de verdade, também do computador. Codex: só os arquivos desta
// conversa (a pasta dele tem conversas de outros lugares). Claude Code: só as desta conversa (as dos outros projetos ficam na mesma pasta).
const waitGone = async (files) => {
  for (let i = 0; i < 50 && files.some((f) => existsSync(f)); i++) await page.waitForTimeout(100);
  return files.every((f) => !existsSync(f));
};
const savedChat = (k) => ev((kk) => JSON.parse(localStorage.getItem(`diretor.chat.projeto:${window.__diretor.chatRooms.current().key}`) ?? 'null')?.[kk] ?? null, k);
const cxIds = (await savedChat('codex'))?.sessionIds ?? [];
const cxDay = join(codexHome, 'sessions', '2026', '12', '10');
mkdirSync(cxDay, { recursive: true });
const cxMine = cxIds.map((id) => join(cxDay, `rollout-2026-12-10T21-00-00-${id}.jsonl`));
const cxOther = join(cxDay, 'rollout-2026-12-10T22-00-00-0b5e0c3a-0000-4000-8000-outra0conversa.jsonl');
for (const f of [...cxMine, cxOther]) writeFileSync(f, '{}\n');
await page.click('[data-testid=ai-new]');
const cxGone = await waitGone(cxMine);
const cxAfter = await savedChat('codex');
check(
  'Nova conversa (Codex): apaga a conversa do painel e o arquivo dela no computador, sem tocar nas outras',
  cxIds.length > 0 && cxGone && existsSync(cxOther) && !cxAfter?.entries?.length && !cxAfter?.sessionId && (await page.isDisabled('[data-testid=ai-new]')),
  JSON.stringify({ ids: cxIds, apagou: cxGone, outra: existsSync(cxOther), depois: cxAfter }),
);
await page.click('[data-testid=ai-tab-claude]');
const clIds = (await savedChat('claude'))?.sessionIds ?? [];
const clDir = join(claudeConfigDir, 'projects', join(appEnv.DIRETOR_USER_DATA, 'ia').replace(/[^a-zA-Z0-9]/g, '-'));
const clOtherDir = join(claudeConfigDir, 'projects', '-outro-projeto');
mkdirSync(clDir, { recursive: true });
mkdirSync(clOtherDir, { recursive: true });
for (const id of clIds) writeFileSync(join(clDir, `${id}.jsonl`), '{}\n');
writeFileSync(join(clOtherDir, 'outra.jsonl'), '{}\n');
writeFileSync(join(clDir, 'de-outro-projeto.jsonl'), '{}\n');
await page.click('[data-testid=ai-new]');
const clGone = await waitGone(clIds.map((id) => join(clDir, `${id}.jsonl`)));
const clAfter = await savedChat('claude');
check(
  'Nova conversa (Claude): apaga a conversa do painel e as transcrições dela no computador, sem tocar nas dos outros projetos nem nas de outras pastas',
  clIds.length > 0 && clGone && existsSync(join(clOtherDir, 'outra.jsonl')) && existsSync(join(clDir, 'de-outro-projeto.jsonl')) && !clAfter?.entries?.length && !clAfter?.sessionId,
  JSON.stringify({ ids: clIds, apagou: clGone, depois: clAfter }),
);
const tabLabels = await ev(() => [...document.querySelectorAll('.assist-tabs .tab')].map((b) => b.textContent.trim()));
check('as abas do chat dizem só Claude e Codex (sem "Reserva")', JSON.stringify(tabLabels) === JSON.stringify(['Claude', 'Codex']), JSON.stringify(tabLabels));

// Roteiro em quadros: num vídeo novo, a IA mostra o plano em quadros e para. A pessoa ajusta
// (duração e texto de um trecho) e aprova; a IA recebe o roteiro final e monta seguindo ele.
// Depois, clicar num trecho do roteiro marca o pedaço e "Mais energia" pede o ajuste só ali.
{
  await discardOpen();
  const replies = () => ev(() => document.querySelectorAll('[data-testid=ai-msg-assistant]').length);
  const waitReply = async (n) => {
    await page.waitForFunction((k) => document.querySelectorAll('[data-testid=ai-msg-assistant]').length > k, n, { timeout: 60_000 }).catch(() => undefined);
    await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 });
  };
  const before = iaCalls().length;
  await page.fill('[data-testid=ai-input]', 'faz um showreel dinâmico roteiro-teste');
  await page.press('[data-testid=ai-input]', 'Enter');
  // Vídeo novo: o Completar pedido pode mostrar o resumo antes; enviado com o resumo, a IA ainda mostra o roteiro.
  const briefFirst = await page
    .waitForSelector('[data-testid=brief-card]', { timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  if (briefFirst) await page.click('[data-testid=brief-send]');
  const shown = await page
    .waitForSelector('[data-testid=storyboard-card]', { timeout: 60_000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 });
  const frames = await page.locator('[data-testid=storyboard-card] [data-testid=sb-frame]').count();
  const noEdit = await ev(() => !window.__diretor.session.openProposal);
  check('roteiro: a IA mostra o plano em quadros e não edita antes da aprovação', shown && frames === 3 && noEdit && iaCalls().length === before + 1, JSON.stringify({ shown, frames, noEdit, briefFirst }));
  const sbInView = shown && (await guided('storyboard-card', 'sb-approve'));
  const sbGuide = await guideNow();
  check(
    'chat guiado: o roteiro aparece sozinho na conversa, com "Aprovar e montar" à vista, e o guia marca a etapa Roteiro',
    sbInView && /Aprove o roteiro/.test(sbGuide.texto) && /roteiro:current montagem:todo/.test(sbGuide.etapas) && !/roteiro:done/.test(sbGuide.etapas),
    JSON.stringify(sbGuide),
  );
  await page.locator('[data-testid=storyboard-card] [data-testid=sb-frame]').nth(2).click();
  await page.fill('[data-testid=sb-duration]', '2');
  await page.fill('[data-testid=sb-text]', 'NOVO TEXTO');
  const total = await page.textContent('[data-testid=sb-total]');
  await page.locator('[data-testid=storyboard-card] [data-testid=sb-strip]').scrollIntoViewIfNeeded();
  await shot('roteiro-1-em-quadros');
  check('roteiro: mudar a duração de um trecho atualiza o total', /8 s · 3 trechos/.test(total ?? ''), total);
  const r1 = await replies();
  await page.click('[data-testid=sb-approve]');
  await waitReply(r1);
  const ap = iaCalls()[before + 1];
  const userLine = await ev(() => [...document.querySelectorAll('[data-testid=ai-msg-user]')].map((e) => e.textContent).pop());
  const built = await ev(() => {
    const s = window.__diretor.session;
    return s.view.clips.find((c) => c.id === 'ttl_roteiro')?.text ?? s.project.clips.find((c) => c.id === 'ttl_roteiro')?.text ?? null;
  });
  check(
    'roteiro: Aprovar manda o roteiro final (com os ajustes) e a IA monta seguindo ele',
    !!ap && /^Roteiro aprovado/.test(ap.text) && ap.text.includes('0:06–0:08 (2 s) · Fecho') && ap.text.includes('"NOVO TEXTO"') && /^Roteiro aprovado: Showreel de teste/.test(userLine ?? '') && built === 'CRIATIVIDADE',
    JSON.stringify({ texto: ap?.text?.slice(0, 200), bolha: userLine, titulo: built }),
  );
  await page.waitForSelector('[data-testid=storyboard-approved]', { timeout: 10_000 });
  await page.locator('[data-testid=storyboard-approved] [data-testid=sb-frame]').nth(1).click();
  // Clicar num trecho do roteiro montado: o vídeo dele toca em tela grande, em volta, com o ajuste embaixo (como nos prints).
  const pvOpen = await page
    .waitForSelector('[data-testid=part-view]', { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  const pvVideo = await page
    .waitForFunction(() => {
      const cv = document.querySelector('[data-testid=part-video]');
      if (!cv?.width || !cv.height) return false;
      const px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 30) return true;
      return false;
    }, null, { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(500);
  const pv = await ev(() => ({ title: document.querySelector('[data-testid=part-title]')?.textContent, playing: window.__diretor.playback.get().playing, t: window.__diretor.playback.get().time }));
  await shot('roteiro-2-trecho-tocando');
  // Perto do fim do trecho, volta sozinho para o começo dele.
  await ev(() => window.__diretor.playback.seek(5.95));
  await page.waitForTimeout(500);
  const pvLoop = await ev(() => ({ playing: window.__diretor.playback.get().playing, t: window.__diretor.playback.get().time }));
  check(
    'roteiro montado: clicar num trecho abre o vídeo dele tocando em tela grande, e ele toca em volta',
    pvOpen && pvVideo && /^2\. Corte com texto/.test(pv.title ?? '') && pv.playing && pv.t >= 2.95 && pv.t < 6 && pvLoop.playing && pvLoop.t >= 2.95 && pvLoop.t < 5.5,
    JSON.stringify({ pvOpen, pvVideo, pv, pvLoop }),
  );
  // Zoom dentro do quadro: a roda aproxima onde está o cursor, o quadro não cresce e o vídeo segue tocando;
  // arrastar move o vídeo aproximado sem pausar; 0 volta ao quadro inteiro.
  {
    const box = () => ev(() => {
      const r = document.querySelector('[data-testid=part-screen]').getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), pct: document.querySelector('[data-testid=part-screen] [data-testid=zoom-pct]')?.textContent, tf: document.querySelector('[data-testid=part-screen] .zoom-layer').style.transform };
    });
    await ev(() => document.activeElement?.blur());
    const b0 = await box();
    const fb = await page.locator('[data-testid=part-screen]').boundingBox();
    await page.mouse.move(fb.x + fb.width * 0.7, fb.y + fb.height * 0.3);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(120);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(200);
    const b1 = await box();
    await shot('roteiro-2b-trecho-com-zoom');
    await page.mouse.down();
    await page.mouse.move(fb.x + fb.width * 0.5, fb.y + fb.height * 0.5, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    const b2 = await box();
    const playingAfterDrag = await ev(() => window.__diretor.playback.get().playing);
    await page.keyboard.press('0');
    await page.waitForTimeout(100);
    const b3 = await box();
    check(
      'roteiro montado: roda dá zoom dentro do quadro (o quadro não cresce), arrastar move sem pausar e 0 volta ao inteiro',
      b1.pct === '156%' && b1.w === b0.w && b1.h === b0.h && /scale\(1\.5625/.test(b1.tf) && b2.tf !== b1.tf && /scale\(1\.5625/.test(b2.tf) && playingAfterDrag && !b3.tf && b3.w === b0.w,
      JSON.stringify({ b0, b1, b2, b3, playingAfterDrag }),
    );
  }
  // ← volta para o trecho 1; o ajuste escrito nele, Enter guarda e passa para o 2.
  await page.click('[data-testid=part-prev]');
  const pvBack = await ev(() => document.querySelector('[data-testid=part-title]')?.textContent ?? null);
  await page.fill('[data-testid=part-note]', 'logo entra mais rápido');
  await page.press('[data-testid=part-note]', 'Enter');
  const pvNext = await ev(() => document.querySelector('[data-testid=part-title]')?.textContent ?? null);
  await page.fill('[data-testid=part-note]', 'põe uma batida no corte');
  await page.keyboard.press('Escape');
  const pvClosed = await page
    .waitForSelector('[data-testid=part-view]', { state: 'detached', timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  const pvAsks = await page.textContent('[data-testid=sb-parts-asks]').catch(() => '');
  const pvStopped = await ev(() => !window.__diretor.playback.get().playing);
  check(
    'roteiro montado: o ajuste escrito embaixo de cada trecho fica no cartão; ← volta, Enter passa para o próximo e Esc fecha',
    /^1\. Logo com máscara/.test(pvBack ?? '') && /^2\. Corte com texto/.test(pvNext ?? '') && pvClosed && pvStopped && /logo entra mais rápido/.test(pvAsks ?? '') && /batida no corte/.test(pvAsks ?? ''),
    JSON.stringify({ pvNext, pvBack, pvClosed, pvStopped, pvAsks }),
  );
  const bar = await page
    .waitForSelector('[data-testid=segment-bar]', { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  const barText = bar ? await page.textContent('[data-testid=segment-bar]') : '';
  await shot('roteiro-2-ajuste-por-trecho');
  const segHolder = await ev(() => document.querySelector('[data-testid=ai-input]')?.getAttribute('placeholder'));
  check(
    'ajuste por trecho: clicar num trecho do roteiro marca o pedaço, mostra os pedidos rápidos e a caixa do chat pede o ajuste dele',
    bar && /Trecho 0:03–0:0[56]/.test(barText ?? '') && /Corte com texto/.test(barText ?? '') && /Escreva na caixa abaixo/.test(barText ?? '') && /^Como você quer o trecho 0:03–0:0[56]\?/.test(segHolder ?? ''),
    JSON.stringify({ barText, segHolder }),
  );
  const n2 = iaCalls().length;
  const r2 = await replies();
  await page.click('[data-testid=segment-energia]');
  await waitReply(r2);
  const seg = iaCalls()[n2];
  check(
    'ajuste por trecho: "Mais energia" pede só aquele pedaço, com a receita concreta e o trecho do roteiro',
    !!seg && /^Ajuste por trecho: mexa só de 3 s a [\d,]+ s/.test(seg.text) && /cortes mais curtos/.test(seg.text) && /Este trecho no roteiro: .*Corte com texto/.test(seg.text),
    seg?.text?.slice(0, 300),
  );
  const n3 = iaCalls().length;
  const r3 = await replies();
  await page.fill('[data-testid=ai-input]', 'põe uma batida aqui');
  await page.press('[data-testid=ai-input]', 'Enter');
  await waitReply(r3);
  const typed = iaCalls()[n3];
  check('ajuste por trecho: o que a pessoa escreve com o trecho marcado vale só para ele', !!typed && /^Ajuste por trecho/.test(typed.text) && /Pedido: põe uma batida aqui/.test(typed.text), typed?.text?.slice(0, 160));
  // Os ajustes escritos na tela grande: um pedido só para a IA, cada trecho com o seu.
  const n4 = iaCalls().length;
  const r4 = await replies();
  await page.click('[data-testid=sb-parts-adjust]');
  await waitReply(r4);
  const parts = iaCalls()[n4];
  const partsLeft = await page.$('[data-testid=sb-parts-asks]');
  check(
    'roteiro montado: "Refazer os 2 trechos com o ajuste" manda os dois pedidos, cada um no seu trecho, e limpa os ajustes',
    !!parts && /^Ajuste por trecho: mexa só nestes 2 trechos/.test(parts.text) && /1\) de 0 s a 3 s \(0:00–0:03\), "Logo com máscara": logo entra mais rápido/.test(parts.text) && /2\) de 3 s a [\d,]+ s \(0:03–0:0[56][^)]*\), "Corte com texto": põe uma batida no corte/.test(parts.text) && !partsLeft,
    parts?.text?.slice(0, 400),
  );
  await page.click('[data-testid=segment-clear]');
  await chatOption('sb-toggle');
  const off = await ev(() => localStorage.getItem('diretor.chat.roteiro-antes'));
  await chatOption('sb-toggle');
  check('Roteiro antes liga e desliga e fica guardado', off === 'off' && (await ev(() => localStorage.getItem('diretor.chat.roteiro-antes'))) === 'on', String(off));
  await discardOpen();
}

// Rascunho por partes: clicar numa etapa do rascunho abre o vídeo daquela parte tocando em tela grande (uma etapa da
// fila aparece como fica quando entrar, sem mexer na linha do tempo), com o ajuste embaixo. "Refazer a parte com o
// ajuste" pede à IA o rascunho de novo, mudando só ela e mantendo as outras etapas como estavam.
{
  await discardOpen();
  const replies = () => ev(() => document.querySelectorAll('[data-testid=ai-msg-assistant]').length);
  const waitReply = async (n) => {
    await page.waitForFunction((k) => document.querySelectorAll('[data-testid=ai-msg-assistant]').length > k, n, { timeout: 60_000 }).catch(() => undefined);
    await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 });
  };
  const made = await ev(() => {
    const s = window.__diretor.session;
    const title = (id, text, start) => ({ op: 'addClip', clip: { kind: 'title', id, text, start, duration: 1.5 } });
    const r = s.propose({
      baseRevision: s.project.revision,
      title: 'Partes de teste',
      steps: [
        { label: 'Título de cima', ops: [title('pt_a', 'PARTE UM', 0.5)] },
        { label: 'Câmera chegando', ops: [title('pt_b', 'PARTE DOIS', 2.5), { op: 'animate', clipId: 'pt_b', preset: 'popIn', duration: 0.4 }] },
        { label: 'Fecho', ops: [title('pt_c', 'PARTE TRÊS', 4.5)] },
      ],
    });
    return r.ok ? r.proposal.id : JSON.stringify(r);
  });
  await page.waitForSelector('[data-testid=proposal-card]', { timeout: 5_000 });
  await page.locator('[data-testid=proposal-step]').nth(1).click();
  const rvOpen = await page
    .waitForSelector('[data-testid=part-view]', { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForFunction(() => (document.querySelector('[data-testid=part-video]')?.videoWidth ?? 0) > 0, null, { timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(600);
  const rv = await ev(() => ({
    title: document.querySelector('[data-testid=part-title]')?.textContent,
    flag: document.querySelector('[data-testid=peek-flag]')?.textContent ?? null,
    naLinha: window.__diretor.session.view.clips.some((c) => c.id === 'pt_b'),
    playing: window.__diretor.playback.get().playing,
    t: window.__diretor.playback.get().time,
  }));
  await shot('rascunho-1-parte-tocando');
  check(
    'rascunho: clicar numa etapa da fila abre o vídeo dela tocando em tela grande, como fica quando entrar (a linha do tempo não muda)',
    rvOpen && /^2\. Câmera chegando/.test(rv.title ?? '') && /Câmera chegando/.test(rv.flag ?? '') && !rv.naLinha && rv.playing && rv.t >= 2.45 && rv.t <= 4.05,
    JSON.stringify(rv),
  );
  await page.fill('[data-testid=part-note]', 'a câmera chega mais devagar');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid=part-view]', { state: 'detached', timeout: 3_000 }).catch(() => undefined);
  const rvAfter = await ev(() => ({
    flag: !!document.querySelector('[data-testid=peek-flag]'),
    note: document.querySelector('[data-testid=step-note]')?.textContent ?? '',
    btn: document.querySelector('[data-testid=steps-adjust]')?.textContent ?? '',
    playing: window.__diretor.playback.get().playing,
  }));
  await page.locator('[data-testid=proposal-card]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot('rascunho-2-ajuste-na-etapa');
  check(
    'rascunho: o ajuste fica embaixo da etapa, o botão principal vira "Refazer a parte com o ajuste" e Esc fecha (a prévia volta ao rascunho aberto)',
    !rvAfter.flag && /a câmera chega mais devagar/.test(rvAfter.note) && /Refazer a parte com o ajuste/.test(rvAfter.btn) && !rvAfter.playing,
    JSON.stringify(rvAfter),
  );
  const n1 = iaCalls().length;
  const r1 = await replies();
  await page.click('[data-testid=steps-adjust]');
  await waitReply(r1);
  const call = iaCalls()[n1];
  const redone = await ev((id) => {
    const s = window.__diretor.session;
    const p = s.openProposal;
    const resposta = [...document.querySelectorAll('[data-testid=ai-msg-assistant]')].pop()?.textContent ?? '';
    return { antiga: s.proposals.find((x) => x.id === id)?.status, nova: p?.id !== id, etapas: p?.steps.map((x) => x.label), nota: !!document.querySelector('[data-testid=step-note]'), resposta };
  }, made);
  check(
    'rascunho: a IA recebe só a parte pedida (com replaces e as outras etapas para manter) e manda o rascunho de novo',
    !!call && /^Ajustar partes do rascunho prop_/.test(call.text) && call.text.includes(`replaces="${made}"`) && /2\. "Câmera chegando" \(na fila, 0:02,5–0:04\): a câmera chega mais devagar/.test(call.text) && /"Título de cima"/.test(call.text) && /"Fecho"/.test(call.text) &&
      redone.antiga === 'superseded' && redone.nova && JSON.stringify(redone.etapas) === JSON.stringify(['Título de cima', 'Câmera chegando', 'Fecho']) && !redone.nota,
    JSON.stringify({ texto: call?.text?.slice(0, 300), redone }),
  );
  // Três etapas: Descartar tira uma por vez; aqui sai a proposta inteira.
  await ev(() => {
    const s = window.__diretor.session;
    if (s.openProposal) s.cancelProposal(s.openProposal.id);
  });
}

// Caixa do cartão do rascunho: além de Aceitar e Descartar (e de editar na linha do tempo), dá para escrever o que quer
// diferente sem achar a parte. Enter manda para a IA, que refaz o rascunho (replaces) mudando só aquilo.
{
  await discardOpen();
  const replies = () => ev(() => document.querySelectorAll('[data-testid=ai-msg-assistant]').length);
  const made = await ev(() => {
    const s = window.__diretor.session;
    const title = (id, text, start) => ({ op: 'addClip', clip: { kind: 'title', id, text, start, duration: 1.5 } });
    const r = s.propose({
      baseRevision: s.project.revision,
      title: 'Clipe com frases',
      steps: [
        { label: 'Frase do barco', ops: [title('cx_a', 'NO BARCO', 0.5)] },
        { label: 'Frase da porta', ops: [title('cx_b', 'NA PORTA', 2.5)] },
      ],
    });
    return r.ok ? r.proposal.id : JSON.stringify(r);
  });
  await page.waitForSelector('[data-testid=draft-ask-input]', { timeout: 5_000 }).catch(() => undefined);
  await ev(() => window.__diretor.playback.seek(1));
  const box = await ev(() => ({
    caixa: !!document.querySelector('[data-testid=proposal-card] [data-testid=draft-ask-input]'),
    placeholder: document.querySelector('[data-testid=draft-ask-input]')?.getAttribute('placeholder') ?? '',
    vazioTravado: !!document.querySelector('[data-testid=draft-ask-send]')?.disabled,
    botoes: [...document.querySelectorAll('[data-testid=proposal-card] .decision .btn.lg')].map((b) => b.textContent.trim()),
    dica: document.querySelector('[data-testid=proposal-card] [data-testid=draft-edit-hint]')?.textContent ?? '',
  }));
  await page.fill('[data-testid=draft-ask-input]', 'a frase do barco maior e amarela');
  // As teclas da caixa não vão para os atalhos do editor (o Espaço não toca a prévia, Delete não apaga clipe).
  await page.focus('[data-testid=draft-ask-input]');
  await page.keyboard.press('Space');
  const typing = await ev(() => ({ tocando: window.__diretor.playback.get().playing, texto: document.querySelector('[data-testid=draft-ask-input]')?.value ?? '' }));
  await page.keyboard.press('Backspace');
  await page.locator('[data-testid=proposal-card]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot('rascunho-3-caixa-de-mudanca');
  check(
    'rascunho: o cartão tem Aceitar, Descartar, a dica de editar na linha do tempo e uma caixa para escrever a mudança (o botão de mandar só acende com texto)',
    box.caixa && /Quer mudar algo/.test(box.placeholder) && box.vazioTravado && box.botoes.length === 2 && /Aceitar/.test(box.botoes[0]) && /edite você mesmo na linha do tempo/.test(box.dica) && !typing.tocando && typing.texto.endsWith(' '),
    JSON.stringify({ box, typing }),
  );
  const n1 = iaCalls().length;
  const r1 = await replies();
  await page.focus('[data-testid=draft-ask-input]');
  await page.keyboard.press('Enter');
  await page.waitForFunction((k) => document.querySelectorAll('[data-testid=ai-msg-assistant]').length > k, r1, { timeout: 60_000 }).catch(() => undefined);
  await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 }).catch(() => undefined);
  const call = iaCalls()[n1];
  const after = await ev((id) => {
    const s = window.__diretor.session;
    const p = s.openProposal;
    return {
      antiga: s.proposals.find((x) => x.id === id)?.status,
      nova: !!p && p.id !== id,
      etapas: p?.steps.map((x) => x.label),
      mudou: !!p?.steps[0]?.ops.some((o) => o.op === 'addClip' && o.clip?.id === 'aj_caixa'),
      caixa: document.querySelector('[data-testid=draft-ask-input]')?.value ?? null,
      bolha: [...document.querySelectorAll('[data-testid=ai-msg-user]')].pop()?.textContent ?? '',
    };
  }, made);
  check(
    'rascunho: Enter na caixa manda o pedido para a IA (rascunho todo, com as partes e onde a prévia estava) e ela manda o rascunho de novo no lugar do antigo',
    !!call && /^Ajustar o rascunho prop_/.test(call.text) && call.text.includes(`replaces="${made}"`) && call.text.includes('"a frase do barco maior e amarela" (a prévia estava em 0:01') &&
      /Partes do rascunho: 1\. "Frase do barco" \(rascunho aberto, 0:00,5–0:02\); 2\. "Frase da porta" \(na fila, 0:02,5–0:04\)/.test(call.text) &&
      after.antiga === 'superseded' && after.nova && JSON.stringify(after.etapas) === JSON.stringify(['Frase do barco', 'Frase da porta']) && after.mudou && after.caixa === '' && /Mudar o rascunho: a frase do barco maior e amarela/.test(after.bolha),
    JSON.stringify({ texto: call?.text?.slice(0, 400), after }),
  );
  await ev(() => {
    const s = window.__diretor.session;
    if (s.openProposal) s.cancelProposal(s.openProposal.id);
  });
}

// Prints dos momentos: o pedido da TV do Bruno (escura, ligando, ligada com a palavra). A IA manda o roteiro com as
// etapas da edição; o Diretor monta numa cópia e mostra um print real de cada momento. A pessoa pede ajuste num print,
// a IA refaz, e "Aprovar e montar" aplica na hora exatamente o que ela viu.
{
  await discardOpen();
  await ev(() => {
    const s = window.__diretor.session;
    window.__antesDosPrints = { project: structuredClone(s.project), dirty: s.dirty };
    s.dirty = false;
    const p = structuredClone(s.project);
    p.clips = [];
    p.name = 'TV ligando';
    p.tracks = p.tracks.map((t) => ({ ...t, hidden: false, locked: false }));
    s.load(p, null);
  });
  const replies = () => ev(() => document.querySelectorAll('[data-testid=ai-msg-assistant]').length);
  const waitReply = async (n) => {
    await page.waitForFunction((k) => document.querySelectorAll('[data-testid=ai-msg-assistant]').length > k, n, { timeout: 60_000 }).catch(() => undefined);
    await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 });
  };
  const shotsReady = (boardOther) =>
    page
      .waitForFunction(
        (other) => {
          const card = document.querySelector('[data-testid=storyboard-card]');
          const imgs = card ? [...card.querySelectorAll('[data-testid=sb-shot] img')] : [];
          return imgs.length === 3 && imgs.every((i) => i.complete && i.naturalWidth > 0) && (!other || imgs[1].src !== other);
        },
        boardOther,
        { timeout: 40_000 },
      )
      .then(() => true)
      .catch(() => false);
  // Brilho de um ponto de cada print (x e y em fração do quadro).
  const luma = (fx, fy) =>
    ev(
      ([x0, y0]) =>
        [...document.querySelectorAll('[data-testid=storyboard-card] [data-testid=sb-shot] img')].map((img) => {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const g = c.getContext('2d');
          g.drawImage(img, 0, 0);
          const d = g.getImageData(Math.round(c.width * x0), Math.round(c.height * y0), 1, 1).data;
          return Math.round(0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2]);
        }),
      [fx, fy],
    );
  const before = iaCalls().length;
  const r0 = await replies();
  await page.fill('[data-testid=ai-input]', 'faz uma TV escura que liga e mostra AO VIVO prints-teste');
  await page.press('[data-testid=ai-input]', 'Enter');
  const briefFirst = await page
    .waitForSelector('[data-testid=brief-card]', { timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  if (briefFirst) await page.click('[data-testid=brief-send]');
  await waitReply(r0);
  const ready = await shotsReady(null);
  const first = await ev(() => ({
    srcs: [...document.querySelectorAll('[data-testid=storyboard-card] [data-testid=sb-shot] img')].map((i) => i.src),
    open: !!window.__diretor.session.openProposal,
    clips: window.__diretor.session.project.clips.length,
    reply: [...document.querySelectorAll('[data-testid=ai-msg-assistant]')].map((e) => e.textContent).pop(),
  }));
  const l0 = await luma(0.5, 0.45);
  check(
    'prints: a IA mostra um print real de cada momento (TV escura, ligando com a linha de luz, ligada) antes de montar, sem mexer no projeto, e recebe a folha',
    ready && first.srcs.length === 3 && first.srcs.every((src) => src.startsWith('data:image/jpeg')) && new Set(first.srcs).size === 3 &&
      l0[0] < 40 && l0[1] > 120 && l0[2] > 50 && !first.open && first.clips === 0 && iaCalls().length === before + 1 && /3 prints, 1 folha/.test(first.reply ?? ''),
    JSON.stringify({ ready, n: first.srcs.length, luma: l0, open: first.open, clips: first.clips, reply: first.reply, briefFirst }),
  );
  const printsGuide = await guideNow();
  check('prints: o guia do chat pede para conferir os prints', /Confira os prints de cada momento/.test(printsGuide.texto), JSON.stringify(printsGuide));
  // A captura: o primeiro print inteiro no alto da conversa (o botão de aprovar fica preso embaixo).
  await page.evaluate(() => document.querySelector('[data-testid=sb-moments]').scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(300);
  await shot('prints-1-momentos');
  // O print grande, por cima de tudo; ← → passam de um momento para outro.
  await page.locator('[data-testid=sb-shot]').nth(0).click();
  const zoomOpen = await page
    .waitForSelector('[data-testid=sb-zoom] img', { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(250);
  // O ajuste também se escreve no print grande (vale o mesmo campo de embaixo do print).
  await page.fill('[data-testid=sb-zoom-note]', 'escrito no print grande');
  await shot('prints-2-print-grande');
  const zoomCaption = zoomOpen ? await page.textContent('[data-testid=sb-zoom] figcaption') : '';
  // Zoom dentro do quadro: a roda aproxima onde está o cursor e o quadro fica do mesmo tamanho (o formato não muda).
  // O print grande vem no tamanho do vídeo (nítido no zoom), não o pequeno do cartão. Arrastar move; 0 volta.
  {
    const box = () => ev(() => {
      const f = document.querySelector('[data-testid=sb-zoom-frame]');
      const r = f.getBoundingClientRect();
      const img = f.querySelector('img');
      return { w: Math.round(r.width), h: Math.round(r.height), nat: img.naturalWidth, card: document.querySelector('[data-testid=sb-shot] img')?.naturalWidth, pct: f.querySelector('[data-testid=zoom-pct]')?.textContent, tf: img.style.transform };
    });
    // Fora da caixa do ajuste (lá, + − 0 e as setas são do texto).
    await ev(() => document.activeElement?.blur());
    const b0 = await box();
    const fb = await page.locator('[data-testid=sb-zoom-frame]').boundingBox();
    await page.mouse.move(fb.x + fb.width * 0.5, fb.y + fb.height * 0.45);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(120);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(200);
    const b1 = await box();
    await shot('prints-2b-print-com-zoom');
    await page.mouse.down();
    await page.mouse.move(fb.x + fb.width * 0.3, fb.y + fb.height * 0.3, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const b2 = await box();
    // O zoom continua ao passar para o próximo print (para comparar o mesmo pedaço).
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(150);
    const b3 = await box();
    await page.keyboard.press('0');
    await page.waitForTimeout(100);
    const b4 = await box();
    await page.keyboard.press('ArrowRight');
    check(
      'prints: roda dá zoom dentro do print grande sem o quadro crescer, num print no tamanho do vídeo; arrastar move, ← mantém o zoom e 0 volta',
      b0.nat > b0.card && b0.nat >= 1000 && b1.pct === '156%' && b1.w === b0.w && b1.h === b0.h && /scale\(1\.5625/.test(b1.tf) && b2.tf !== b1.tf && b3.tf === b2.tf && !b4.tf && b4.pct === '100%',
      JSON.stringify({ b0, b1, b2, b3, b4 }),
    );
  }
  await page.keyboard.press('Escape');
  const zoomClosed = await page
    .waitForSelector('[data-testid=sb-zoom]', { state: 'detached', timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  const zoomNote = await page.locator('[data-testid=sb-moment-note]').nth(1).inputValue().catch(() => '');
  check('prints: clicar num print abre grande, → vai para o próximo, o ajuste escrito nele vai para o print e Esc fecha', zoomOpen && /2\. TV ligando/.test(zoomCaption ?? '') && zoomClosed && zoomNote === 'escrito no print grande', JSON.stringify({ zoomCaption, zoomNote }));
  // Ajuste num print só: o botão principal vira "Refazer o print com o ajuste" e a IA recebe só aquele momento.
  const lineAbove = (await luma(0.5, 0.43))[1];
  await page.locator('[data-testid=sb-moment-note]').nth(1).fill('a luz mais forte, quase branca');
  const adjustLabel = await page.textContent('[data-testid=sb-adjust]').catch(() => '');
  await page.evaluate(() => document.querySelectorAll('[data-testid=sb-moment]')[1].scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(300);
  await shot('prints-3-pedir-ajuste');
  const n1 = iaCalls().length;
  const r1 = await replies();
  await page.click('[data-testid=sb-adjust]');
  await waitReply(r1);
  const adj = iaCalls()[n1];
  const again = await shotsReady(first.srcs[1]);
  const lineAboveAfter = (await luma(0.5, 0.43))[1];
  check(
    'prints: o ajuste escrito embaixo de um print vai para a IA só com aquele momento, e ela mostra os prints de novo (a luz mais forte)',
    /Refazer o print com o ajuste/.test(adjustLabel ?? '') && !!adj && /^Ajuste os prints/.test(adj.text) && adj.text.includes('2. 0:01,7 · TV ligando: a luz mais forte, quase branca') &&
      !/^\d\. .*TV escura: /m.test(adj.text) && again && lineAboveAfter > lineAbove + 40,
    JSON.stringify({ botao: adjustLabel, texto: adj?.text?.slice(0, 220), again, antes: lineAbove, depois: lineAboveAfter }),
  );
  // Aprovar sem mudar nada: o Diretor monta na hora as etapas dos prints; a IA só confere.
  const n2 = iaCalls().length;
  const r2 = await replies();
  await page.click('[data-testid=sb-approve]');
  await waitReply(r2);
  const ap = iaCalls()[n2];
  const built = await ev(() => {
    const s = window.__diretor.session;
    const p = s.proposals.at(-1);
    const labels = p?.steps.map((st) => st.label);
    // O que a prévia mostra logo depois de aprovar (antes de aceitar): o vídeo inteiro dos prints, até a palavra da última etapa.
    const firstView = s.view.clips.map((c) => c.id);
    while (s.openProposal && s.acceptStep()) {
      /* rascunho: aceita, como a pessoa faria */
    }
    return { labels, firstView, ids: s.project.clips.map((c) => c.id), line: s.project.clips.find((c) => c.id === 'tv_linha')?.shape?.height };
  });
  check(
    'prints: Aprovar e montar aplica na hora as etapas que a pessoa viu (com o ajuste), numa etapa só que já mostra o vídeo inteiro, e a IA só confere, sem montar de novo',
    !!ap && /^Prints aprovados \(rot_/.test(ap.text) && /render_draft/.test(ap.text) && /juntas numa etapa só/.test(ap.text) &&
      JSON.stringify(built.labels) === JSON.stringify(['TV escura + TV ligando + TV ligada']) && built.firstView.includes('tv_palavra') &&
      ['tv_corpo', 'tv_tela', 'tv_linha', 'tv_tela_acesa', 'tv_palavra'].every((id) => built.ids.includes(id)) && built.line > 10,
    JSON.stringify({ texto: ap?.text?.slice(0, 260), built }),
  );
  await page.waitForSelector('[data-testid=storyboard-approved]', { timeout: 10_000 });
  await ev(() => window.__diretor.playback.seek(3.8));
  await page.waitForTimeout(400);
  await shot('prints-4-video-montado');
  await ev(() => {
    const s = window.__diretor.session;
    const { project, dirty } = window.__antesDosPrints;
    s.dirty = false;
    s.load(project, null);
    s.dirty = dirty;
    delete window.__antesDosPrints;
  });
}

// ---------- Entrega 1: dividir e apagar trecho ----------
const freshProject = (name) =>
  ev((n) => {
    const s = window.__diretor.session;
    s.dirty = false;
    const p = structuredClone(s.project);
    p.clips = [];
    p.media = [];
    p.name = n;
    p.tracks = p.tracks.map((t) => ({ ...t, hidden: false, locked: false }));
    s.load(p, null);
  }, name);
const e1State = () =>
  ev(() => {
    const p = window.__diretor.session.project;
    const r = (n) => Math.round(n * 1000) / 1000;
    const of = (k) => p.clips.filter((c) => c.kind === k).sort((a, b) => a.start - b.start);
    return {
      dur: r(Math.max(...p.clips.map((c) => c.start + c.duration))),
      vids: of('video').map((c) => [r(c.start), r(c.start + c.duration), r(c.in)]),
      caps: of('caption').map((c) => [r(c.start), r(c.start + c.duration)]),
    };
  });
await freshProject('Cortes');
await ev((f) => window.__diretor.importPaths([f]), src);
await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
// Sem trecho marcado, "Apagar trecho" fica desligado e o botão diz como marcar.
const rangeHelp = await ev(() => document.querySelector('[data-testid=delete-range]').title);
check('Apagar trecho desligado explica como marcar', /Shift\+arrastar/.test(rangeHelp), rangeHelp);
// Ctrl+B com a agulha colada na borda não divide, só explica; em 2 s, divide o vídeo.
await ev(() => document.activeElement?.blur());
await ev(() => window.__diretor.playback.seek(0.01));
await page.keyboard.press('Control+B');
const nearEdge = await ev(() => ({ clips: window.__diretor.session.project.clips.length, hint: document.body.innerText.includes('coloque a agulha') }));
check('Ctrl+B perto da borda não divide e mostra a dica', nearEdge.clips === 1 && nearEdge.hint, JSON.stringify(nearEdge));
await ev(() => window.__diretor.playback.seek(2));
await page.keyboard.press('Control+B');
await ev(() => window.__diretor.session.dispatch([
  { op: 'addClip', clip: { kind: 'caption', text: 'depois do corte', start: 3.6, duration: 1 } },
  { op: 'addClip', clip: { kind: 'caption', text: 'atravessa o corte', start: 2.8, duration: 0.5 } },
]));
// Marcas I em 3 s e O em 3,5 s ligam "Apagar trecho"; Shift+Delete tira o trecho de todas as faixas.
await ev(() => window.__diretor.playback.seek(3));
await page.keyboard.press('i');
await ev(() => window.__diretor.playback.seek(3.5));
await page.keyboard.press('o');
const rangeOn = await ev(() => !document.querySelector('[data-testid=delete-range]').disabled);
check('marcas I e O ligam "Apagar trecho"', rangeOn);
await page.keyboard.press('Shift+Delete');
const e1 = await e1State();
check(
  'dividir e apagar trecho: pedaços certos e legendas sincronizadas',
  JSON.stringify(e1) === JSON.stringify({ dur: 5.5, vids: [[0, 2, 0], [2, 3, 2], [3, 5.5, 3.5]], caps: [[2.8, 3], [3.1, 4.1]] }),
  JSON.stringify(e1),
);

// Prévia x exportação nas emendas: os pedaços [0,2) in 0, [2,3) in 2 e [3;5,5) in 3,5 mostram, no
// quadro f da linha do tempo, o quadro n do original.
const cortes = join(out, 'cortes.mp4');
const tE1 = Date.now();
const expE1 = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), cortes);
check('exporta o projeto com cortes', expE1.ok, expE1.error ?? `${((Date.now() - tE1) / 1000).toFixed(1)}s`);
let cortesOk = expE1.ok;
for (const [f, n] of [[89, 89], [90, 105], [95, 110]]) {
  await ev((tt) => window.__diretor.playback.seek(tt), f / 30);
  await settled();
  const dataUrl = await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'));
  const prevPng = join(out, `cortes-previa-q${f}.png`);
  writeFileSync(prevPng, Buffer.from(dataUrl.split(',')[1], 'base64'));
  const expPng = join(out, `cortes-export-q${f}.png`);
  frameOf(cortes, f, expPng);
  const full = psnr(prevPng, expPng);
  const ex = [n - 1, n, n + 1].map((k) => psnr(expPng, srcPng(k), COUNTER));
  const pv = [n - 1, n, n + 1].map((k) => psnr(prevPng, srcPng(k), COUNTER));
  const okF = full > 30 && best(ex) && best(pv);
  check(`com cortes, quadro ${f}: prévia = exportação = quadro ${n} do original`, okF, `PSNR ${full.toFixed(1)} dB; contador exp ${ex.map((v) => v.toFixed(0)).join('/')} prévia ${pv.map((v) => v.toFixed(0)).join('/')}`);
  cortesOk &&= okF;
}
dropIfOk(cortes, cortesOk);

await ev(() => window.__diretor.playback.seek(1.7));
await settled();
await ev(() => {
  window.__lum = [];
  const cv = document.querySelector('[data-testid=preview-canvas]');
  const small = Object.assign(document.createElement('canvas'), { width: 32, height: 18 });
  const g = small.getContext('2d', { willReadFrequently: true });
  const tick = () => {
    if (!window.__diretor.playback.get().playing) return;
    g.drawImage(cv, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    window.__lum.push([window.__diretor.playback.get().time, s / (d.length / 4)]);
    requestAnimationFrame(tick);
  };
  window.__diretor.playback.set({ playing: true });
  requestAnimationFrame(tick);
});
// Sob carga de renderização em segundo plano, a prévia pode avançar mais devagar no CI.
await page.waitForFunction(() => window.__diretor.playback.get().time > 3.1, null, { timeout: 8000 }).catch(() => undefined);
await ev(() => window.__diretor.playback.set({ playing: false }));
const lum = await ev(() => window.__lum);
check(
  'a reprodução passa pelas emendas (2 s e 3 s) sem quadro preto',
  lum.length > 10 && lum.some(([t]) => t > 3.05) && lum.every(([, l]) => l > 10),
  `${lum.length} quadros, até ${Math.max(...lum.map(([t]) => t)).toFixed(2)} s, luz mínima ${Math.min(...lum.map(([, l]) => l)).toFixed(0)}`,
);

// Caixa de seleção ao pular para um pedaço sem elemento: em 2,5 s, B (que continua A) fica com o
// elemento que era de A; o pulo para 1 s desenha a caixa de A antes de A ganhar um elemento.
await ev(() => window.__diretor.playback.seek(2.5));
await settled();
await ev(() => {
  const s = window.__diretor.session;
  s.setSelection({ clipIds: [s.project.clips.find((c) => c.kind === 'video' && c.start === 0).id] });
});
const selRect = () =>
  ev(() => {
    const r = document.querySelector('.sel-box')?.getBoundingClientRect();
    return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  });
await ev(() => window.__diretor.playback.seek(1));
await settled();
const rect1 = await selRect();
await ev(() => window.__diretor.playback.seek(1.1));
await settled();
const rect2 = await selRect(); // agora A tem o próprio elemento: a caixa vem do quadro dele
const fmtRect = (r) => (r ? `${r.x.toFixed(1)}, ${r.y.toFixed(1)}, ${r.width.toFixed(1)} × ${r.height.toFixed(1)}` : 'nenhuma');
check(
  'caixa de seleção aparece ao pular para um pedaço',
  !!rect1 && rect1.width > 0 && rect1.height > 0 && !!rect2 && ['x', 'y', 'width', 'height'].every((k) => Math.abs(rect1[k] - rect2[k]) <= 1),
  `ao pular: ${fmtRect(rect1)}; depois: ${fmtRect(rect2)}`,
);
await ev(() => window.__diretor.session.setSelection({ clipIds: [] }));

// Rascunho da IA com um corte: o chip da emenda e o Antes/Depois na prévia.
const ctxE1 = await tool('get_context');
const pE1 = await tool('propose_edit', { requestId: 'e2e-corte', baseRevision: ctxE1.revision, title: 'Tirar um trecho', steps: [{ label: 'Corte', ops: [{ op: 'removeRanges', ranges: [[1, 1.5]] }] }] });
await page.waitForSelector('.seam-chip');
const chips = await ev(() => [...document.querySelectorAll('.seam-chip')].map((e) => e.textContent.trim()));
check('rascunho com corte mostra a emenda "−0,5 s"', pE1.status === 'active' && chips.length === 1 && chips[0] === '\u22120,5 s', JSON.stringify(chips));
// Clicar no chip leva a agulha a 1 s antes do corte (em 1 s): tocando dali, passa pelo corte.
await ev(() => window.__diretor.playback.seek(4));
await page.click('.seam-chip');
const chipTime = await ev(() => window.__diretor.playback.get().time);
check('clicar na emenda leva a agulha para antes do corte', Math.abs(chipTime - 0) <= 0.001, `agulha em ${chipTime} s`);
await page.click('[data-testid=ab-before]');
const tcBefore = await page.textContent('[data-testid=timecode]');
await page.click('[data-testid=ab-after]');
const tcAfter = await page.textContent('[data-testid=timecode]');
check('Antes/Depois troca a prévia entre o projeto e o rascunho', /\/ 0:05\.50/.test(tcBefore) && /\/ 0:05\.00/.test(tcAfter), `${tcBefore} | ${tcAfter}`);
// Ctrl+B no "Antes": volta para o "Depois" no mesmo ponto do vídeo e divide ali. Em 2,5 s do "Antes" (B, arquivo em
// 2,5 s) a agulha vai para 2 s do rascunho, onde B começa em 1,5 s com in 2.
await page.click('[data-testid=ab-before]');
await ev(() => window.__diretor.playback.seek(2.5));
await page.keyboard.press('Control+B');
const tcSplit = await page.textContent('[data-testid=timecode]');
const splitAt2 = await ev(() => window.__diretor.session.view.clips.some((c) => c.kind === 'video' && Math.abs(c.start - 2) <= 0.001 && Math.abs(c.in - 2.5) <= 0.001));
check('Ctrl+B no "Antes" volta para "Depois" e divide no mesmo ponto do vídeo', /\/ 0:05\.00/.test(tcSplit) && splitAt2, `${tcSplit}; pedaço em 2 s com in 2,5: ${splitAt2}`);
// O Ctrl+B com o rascunho aberto levou o corte da IA junto (com um aviso curto), e o Ctrl+Z desfaz um de cada vez:
// primeiro a divisão, depois o corte da IA.
const afterSplit = await ev(() => ({
  open: !!window.__diretor.session.openProposal,
  labels: window.__diretor.session.past.slice(-2).map((e) => e.label),
  toast: document.querySelector('.toast')?.textContent ?? '',
  saved: document.querySelector('[data-testid=save-state]')?.textContent ?? '',
}));
const undoneSplit = await ev(() => {
  const s = window.__diretor.session;
  const dur = () => Math.round(Math.max(...s.project.clips.map((c) => c.start + c.duration)) * 1000) / 1000;
  s.undo();
  const d1 = dur();
  s.undo();
  return { d1, d2: dur() };
});
check(
  'Ctrl+B com o rascunho aberto leva o corte da IA junto, avisa, e Ctrl+Z desfaz um de cada vez',
  !afterSplit.open && afterSplit.labels[0] === 'Claude: Corte' && /Rascunho da IA aceito/.test(afterSplit.toast) && afterSplit.saved !== 'rascunho não salvo' && undoneSplit.d1 === 5 && undoneSplit.d2 === 5.5,
  JSON.stringify({ afterSplit, undoneSplit }),
);
await discardOpen();

// Aceitar no "Antes": a prévia volta para o "Depois" com a agulha no mesmo ponto do vídeo (2,5 s do "Antes" → 2 s).
const ctxE1b = await tool('get_context');
await tool('propose_edit', { requestId: 'e2e-corte-aceitar', baseRevision: ctxE1b.revision, title: 'Tirar um trecho', steps: [{ label: 'Corte', ops: [{ op: 'removeRanges', ranges: [[1, 1.5]] }] }] });
await page.waitForSelector('.seam-chip');
await page.click('[data-testid=ab-before]');
await ev(() => window.__diretor.playback.seek(2.5));
await page.click('[data-testid=accept]');
await page.waitForFunction(() => !window.__diretor.session.openProposal, null, { timeout: 10_000 });
const afterAccept = await ev(() => ({
  t: window.__diretor.playback.get().time,
  tc: document.querySelector('[data-testid=timecode]').textContent,
  antes: !!document.querySelector('[data-testid=ab-before]'),
}));
check('aceitar no "Antes" leva a agulha ao mesmo ponto do vídeo', Math.abs(afterAccept.t - 2) <= 0.001 && /\/ 0:05\.00/.test(afterAccept.tc) && !afterAccept.antes, JSON.stringify(afterAccept));

// Editar à vontade com a montagem da IA aberta (antes, apagar não funcionava direito): clicar noutro clipe não mexe no
// rascunho, e clicar num pedaço e apertar Delete tira esse pedaço do que aparece na tela, com o rascunho entrando junto.
{
  const ctxM = await tool('get_context');
  await tool('propose_edit', { requestId: 'e2e-montagem', baseRevision: ctxM.revision, title: 'Montagem', steps: [{ label: 'Cenas', ops: [{ op: 'removeRanges', ranges: [[0.5, 1], [3, 3.2]] }] }] });
  await page.waitForSelector('.seam-chip');
  const before = await ev(() => {
    const s = window.__diretor.session;
    const v = s.view.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start);
    const total = Math.max(...s.view.clips.map((c) => c.start + c.duration));
    return { id: v[1].id, dur: v[1].duration, n: v.length, total, other: s.view.clips.find((c) => c.kind === 'caption')?.id ?? null };
  });
  if (before.other) await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), before.other);
  const stillOpen = await ev(() => window.__diretor.session.openProposal?.status ?? null);
  const box = await page.locator(`[data-clip="${before.id}"]`).first().boundingBox();
  if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press('Delete');
  await page.waitForTimeout(200);
  const after = await ev(() => {
    const s = window.__diretor.session;
    return {
      open: !!s.openProposal,
      n: s.project.clips.filter((c) => c.kind === 'video').length,
      total: Math.max(...s.project.clips.map((c) => c.start + c.duration)),
      labels: s.past.slice(-2).map((e) => e.label),
    };
  });
  await shot('montagem-apagar-com-rascunho');
  check(
    'montagem aberta: escolher outro clipe não desatualiza, e Delete num pedaço apaga ele com o rascunho entrando junto',
    stillOpen === 'active' && !!box && !after.open && after.n === before.n - 1 && Math.abs(after.total - (before.total - before.dur)) < 0.01 && after.labels[0] === 'Claude: Cenas',
    JSON.stringify({ before, stillOpen, after }),
  );
  await ev(() => {
    const s = window.__diretor.session;
    s.undo();
    s.undo();
    s.setSelection({ clipIds: [] });
  });
}

// Marcas I e O são tempos deste projeto: abrir outro as apaga.
await ev(() => window.__diretor.playback.seek(3));
await page.keyboard.press('i');
await ev(() => window.__diretor.playback.seek(3.5));
await page.keyboard.press('o');
const marksOn = await ev(() => !document.querySelector('[data-testid=delete-range]').disabled);
const cortesProject = await ev(() => window.__diretor.session.project);
await freshProject('Marcas');
const marksGone = await ev(() => ({
  disabled: document.querySelector('[data-testid=delete-range]').disabled,
  shown: document.querySelectorAll('.range-band, .mark-in, .mark-out').length,
}));
check('abrir outro projeto apaga as marcas I e O', marksOn && marksGone.disabled && marksGone.shown === 0, JSON.stringify({ ligado: marksOn, ...marksGone }));

// 300 pedaços: 299 cortes de 20 ms num vídeo de 30 s aplicam rápido, e no zoom máximo a linha do tempo desenha só os visíveis.
const pedacos = join(out, 'pedacos.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=30', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=30', '-c:v', 'libx264', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', pedacos]);
await freshProject('Pedaços');
await ev((f) => window.__diretor.importPaths([f]), pedacos);
await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
const applyE1 = await ev(() => {
  const s = window.__diretor.session;
  const r = (n) => Math.round(n * 1000) / 1000;
  const ranges = Array.from({ length: 299 }, (_, i) => [r(0.1 * (i + 1) - 0.02), r(0.1 * (i + 1))]);
  const t0 = performance.now();
  const res = s.dispatch([{ op: 'removeRanges', ranges }]);
  return { ok: res.ok, ms: performance.now() - t0, n: s.project.clips.length };
});
const tSettle = Date.now();
await settled();
const settleMs = Date.now() - tSettle;
await ev(() => {
  const z = document.querySelector('[data-testid=zoom]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(z, z.max);
  z.dispatchEvent(new Event('input', { bubbles: true }));
});
const inDom = await ev(() => document.querySelectorAll('[data-clip]').length);
check('300 pedaços: aplica e a linha do tempo desenha só os visíveis', applyE1.ok && applyE1.n === 300 && inDom < 120, `aplicar ${applyE1.ms.toFixed(0)} ms, prévia pronta em ${settleMs} ms, ${inDom} blocos desenhados`);

// Exportar os 300 pedaços no app: 30 s menos 299 cortes de 20 ms dão 24,02 s.
const pedOut = join(out, 'pedacos-exportado.mp4');
const tExp = Date.now();
const pedExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), pedOut);
const pedProbe = spawnSync(FFMPEG, ['-hide_banner', '-i', pedOut], { encoding: 'utf8' }).stderr;
const pd = /Duration: (\d+):(\d+):([\d.]+)/.exec(pedProbe);
const pedSecs = pd ? Number(pd[1]) * 3600 + Number(pd[2]) * 60 + Number(pd[3]) : 0;
const pedSil = String(spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', pedOut, '-af', 'silencedetect=n=-40dB:d=0.05', '-f', 'null', '-']).stderr);
const pedOk = pedExp.ok && Math.abs(pedSecs - 24.02) < 0.1 && /Audio:/.test(pedProbe) && !/silence_start/.test(pedSil) && leftovers().length === 0;
check('exporta 300 pedaços: duração certa, som contínuo e nenhum temporário sobrando', pedOk, `${((Date.now() - tExp) / 1000).toFixed(1)} s; ${pedSecs} s; ${pedExp.error ?? ''}`);
dropIfOk(pedOut, pedOk);

const nextFrame = () => ev(() => new Promise((r) => requestAnimationFrame(() => r())));
const zoomPps = () => ev(() => 2 ** Number(document.querySelector('[data-testid=zoom]').value));
// Leva o zoom ao mínimo ou ao máximo como o controle deslizante faz.
const setZoom = (end) =>
  ev((w) => {
    const z = document.querySelector('[data-testid=zoom]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(z, z[w]);
    z.dispatchEvent(new Event('input', { bubbles: true }));
  }, end);

// Apagar um trecho não muda o zoom (400 px/s): o zoom só se ajusta sozinho ao abrir um projeto ou ao ganhar o primeiro clipe.
await ev(() => document.activeElement?.blur());
await ev(() => window.__diretor.playback.seek(10));
await page.keyboard.press('i');
await ev(() => window.__diretor.playback.seek(11));
await page.keyboard.press('o');
await page.keyboard.press('Shift+Delete');
await nextFrame();
await nextFrame();
const ppsAfterCut = await zoomPps();
const cutDone = await ev(() => window.__diretor.session.past.at(-1)?.label ?? '');
check('apagar trecho não muda o zoom', cutDone === 'Apagar trecho' && Math.abs(ppsAfterCut - 400) / 400 < 0.01, `${ppsAfterCut.toFixed(1)} px/s; último: ${cutDone}`);

// Zoom ancorado na agulha, e a linha do tempo acompanha a agulha quando ela sai da tela.
const headInView = () =>
  ev(() => {
    const h = document.querySelector('.playhead').getBoundingClientRect();
    const box = document.querySelector('.tl-scroll').getBoundingClientRect();
    return h.left >= box.left && h.left <= box.right;
  });
await setZoom('min');
await nextFrame();
// Afastado além do caber tudo, as faixas e a régua continuam até a borda da área (antes paravam no meio e o resto ficava escuro).
const filled = await ev(() => {
  const box = document.querySelector('.tl-scroll');
  const right = Math.round(box.getBoundingClientRect().left + box.clientWidth);
  const ruler = Math.round(document.querySelector('.tl-scroll .ruler').getBoundingClientRect().right);
  const lanes = [...document.querySelectorAll('.tl-scroll .lane')].map((l) => Math.round(l.getBoundingClientRect().right));
  const lastTick = Math.round(Math.max(...[...document.querySelectorAll('.tl-scroll .ruler .tick')].map((t) => t.getBoundingClientRect().left)));
  return { right, ruler, lanes, lastTick };
});
check(
  'afastado, faixas e régua vão até o fim da área',
  filled.ruler >= filled.right && filled.lanes.every((x) => x >= filled.right) && filled.lastTick <= filled.ruler,
  JSON.stringify(filled),
);
await ev(() => window.__diretor.playback.seek(20));
await nextFrame();
await setZoom('max');
await nextFrame();
const seenZoom = await headInView();
await ev(() => window.__diretor.playback.seek(2));
await nextFrame();
const seenBack = await headInView();
await ev(() => window.__diretor.playback.seek(22));
await nextFrame();
const seenAhead = await headInView();
check('zoom e rolagem mantêm a agulha à vista', seenZoom && seenBack && seenAhead, JSON.stringify({ aoAproximar: seenZoom, em2s: seenBack, em22s: seenAhead }));

// Depois de clicar no zoom (o controle deslizante fica com o foco), I, Esc e as setas continuam valendo, e a seta não mexe no zoom.
await page.click('[data-testid=zoom]');
const zoomBefore = await ev(() => document.querySelector('[data-testid=zoom]').value);
const timeBefore = await ev(() => window.__diretor.playback.get().time);
const fps = await ev(() => window.__diretor.session.view.settings.fps);
await page.keyboard.press('i');
const markShown = await ev(() => !!document.querySelector('.mark-in'));
await page.keyboard.press('Escape');
const markCleared = await ev(() => !document.querySelector('.mark-in'));
await page.keyboard.press('ArrowRight');
const afterArrow = await ev(() => ({ t: window.__diretor.playback.get().time, zoom: document.querySelector('[data-testid=zoom]').value }));
check(
  'teclas valem depois de clicar no zoom',
  markShown && markCleared && Math.abs(afterArrow.t - (timeBefore + 1 / fps)) <= 0.001 && afterArrow.zoom === zoomBefore,
  JSON.stringify({ marcou: markShown, limpou: markCleared, antes: { t: timeBefore, zoom: zoomBefore }, depois: afterArrow }),
);

// Ctrl com − e + dá zoom na linha do tempo, não na página (o menu padrão do Electron encolhia o editor
// inteiro e guardava esse zoom); Ctrl+0 volta a página ao tamanho normal. As teclas vão por
// sendInputEvent: o teclado do Playwright entra direto na página e não passa pelo before-input-event,
// que é onde a interceptação (e o menu) vive.
const pageZoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
const ctrlKey = (kc) =>
  app.evaluate(({ BrowserWindow }, k) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: ['control'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: ['control'] });
  }, kc);
await ev(() => document.activeElement?.blur());
const ppsCtrl0 = await zoomPps();
await ctrlKey('-');
const outSeen = await until(async () => Math.abs((await zoomPps()) - ppsCtrl0 / 1.5) < 0.5);
const ctrlOut = { pps: await zoomPps(), page: await pageZoom() };
await ctrlKey('=');
const inSeen = await until(async () => Math.abs((await zoomPps()) - ppsCtrl0) < 0.5);
const ctrlIn = { pps: await zoomPps(), page: await pageZoom() };
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomLevel(-2));
await ctrlKey('0');
const resetSeen = await until(async () => Math.abs((await pageZoom()) - 1) < 0.001);
check(
  'Ctrl com − e + dá zoom na linha do tempo (a página fica quieta) e Ctrl+0 volta a página ao normal',
  outSeen && inSeen && resetSeen && Math.abs(ctrlOut.page - 1) < 0.001 && Math.abs(ctrlIn.page - 1) < 0.001,
  JSON.stringify({ antes: ppsCtrl0, comMenos: ctrlOut, comMais: ctrlIn, paginaVoltou: resetSeen }),
);

// Delete num pedaço do meio tira o pedaço sem deixar buraco; com um trecho marcado, Delete só avisa (quem apaga o trecho é o Shift+Delete).
await ev(() => document.activeElement?.blur());
const pieceList = () =>
  ev(() =>
    window.__diretor.session.project.clips
      .filter((c) => c.kind === 'video')
      .sort((a, b) => a.start - b.start)
      .map((c) => [c.id, c.start, c.start + c.duration]),
  );
const before8 = await pieceList();
const middle = before8[Math.floor(before8.length / 2)];
await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), middle[0]);
await page.keyboard.press('Delete');
const after8 = await pieceList();
const noHole = after8.every(([, start], i) => i === 0 || Math.abs(start - after8[i - 1][2]) <= 0.001);
const shorter = before8.at(-1)[2] - after8.at(-1)[2];
await ev(() => window.__diretor.playback.seek(5));
await page.keyboard.press('i');
await ev(() => window.__diretor.playback.seek(6));
await page.keyboard.press('o');
const countMarked = await ev(() => window.__diretor.session.project.clips.length);
await ev(() => {
  const s = window.__diretor.session;
  s.setSelection({ clipIds: [s.project.clips.find((c) => c.kind === 'video' && c.start > 5.5).id] });
});
await page.keyboard.press('Delete');
const marked8 = await ev(() => ({ n: window.__diretor.session.project.clips.length, toast: document.querySelector('.toast')?.textContent ?? '' }));
check(
  'Delete num pedaço fecha o buraco; com trecho marcado, só avisa',
  after8.length === before8.length - 1 && noHole && Math.abs(shorter - (middle[2] - middle[1])) <= 0.001 && marked8.n === countMarked && /Shift\+Delete/.test(marked8.toast),
  JSON.stringify({ pedaços: `${before8.length} → ${after8.length}`, semBuraco: noHole, encurtou: shorter, pedaço: middle[2] - middle[1], marcado: marked8 }),
);
await page.keyboard.press('Escape');

// ---------- Tela Mídia e Baixar ----------
// Um servidor local faz o papel do site. O baixador é o yt-dlp de verdade: no CI, o Diretor o baixa do
// GitHub (com o SHA-256 conferido) na primeira vez, como na casa da pessoa. Com DIRETOR_YTDLP, usa esse.
const videoBytes = readFileSync(src);
// Vídeo comprido para baixar só um pedaço: 2 min, com uma faixa vermelha no alto só de 1:00 a 1:30 (azul no resto).
const comprido = join(out, 'comprido.mp4');
const faixa = (color, when) => `drawbox=x=0:y=0:w=640:h=60:color=${color}:t=fill:enable='${when}'`;
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=30:duration=120,${faixa('red', 'between(t,60,90)')},${faixa('blue', 'not(between(t,60,90))')}`, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=120', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', comprido]);
const compridoBytes = readFileSync(comprido);
// O que o "site" recebeu de pedidos e mandou de bytes do vídeo comprido.
const compridoLog = { ranges: [], bytes: 0 };
// Com trocaParada, o /troca.mp4 manda um pedaço e para de mandar (sem fechar), como um site que trava no meio.
let trocaParada = false;
const site = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://local').pathname);
  if (path === '/troca.mp4' && trocaParada) {
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(videoBytes.length) });
    if (req.method === 'HEAD') return res.end();
    res.write(videoBytes.subarray(0, Math.min(64 * 1024, videoBytes.length - 1)));
    return;
  }
  if (path === '/comprido.mp4' || path === '/comprido-lento.mp4') {
    // Com partes (206), como o YouTube; o "lento" demora 1 s em cada pedido (para cancelar no meio).
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (path === '/comprido.mp4') compridoLog.ranges.push(req.headers.range ?? '-');
    const a = m ? Number(m[1]) : 0;
    const b = m && m[2] ? Math.min(Number(m[2]), compridoBytes.length - 1) : compridoBytes.length - 1;
    const body = compridoBytes.subarray(a, b + 1);
    const send = () => {
      if (res.destroyed) return;
      res.writeHead(m ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': String(body.length), ...(m ? { 'content-range': `bytes ${a}-${b}/${compridoBytes.length}` } : {}) });
      if (req.method === 'HEAD') return res.end();
      res.on('finish', () => path === '/comprido.mp4' && (compridoLog.bytes += body.length));
      res.end(body);
    };
    return path === '/comprido-lento.mp4' ? setTimeout(send, 1000) : send();
  }
  if (path === '/video-teste.mp4' || path === '/troca.mp4') {
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(videoBytes.length) });
    return req.method === 'HEAD' ? res.end() : res.end(videoBytes);
  }
  if (path === '/lento.mp4') {
    // Um download que levaria minutos (32 KB a cada 100 ms): para cancelar no meio.
    const total = 40 * 1024 * 1024;
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(total) });
    if (req.method === 'HEAD') return res.end();
    let sent = 0;
    const timer = setInterval(() => {
      if (res.destroyed || sent >= total) return clearInterval(timer);
      const n = Math.min(32 * 1024, total - sent);
      sent += n;
      res.write(Buffer.alloc(n, 7));
    }, 100);
    req.on('close', () => clearInterval(timer));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('não existe');
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const siteUrl = `http://127.0.0.1:${site.address().port}`;
// Pasta com espaço e acentos, como "Vídeos" e "Área de Trabalho".
const dlDir = join(out, 'baixados ação');
mkdirSync(dlDir, { recursive: true });
const dlItems = () => ev(() => window.__diretor.downloads.get().items);
const ytRunning = () => {
  if (process.platform === 'win32') {
    const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq yt-dlp.exe', '/NH', '/FO', 'CSV'], { encoding: 'utf8' });
    return (r.stdout || '').split('\n').filter((l) => /yt-dlp\.exe/i.test(l)).length;
  }
  // Só os do Diretor deste teste (a pasta dos pedaços vai na linha de comando deles).
  const r = spawnSync('pgrep', ['-f', join(out, 'perfil-electron', 'baixando')], { encoding: 'utf8' });
  return (r.stdout || '').split('\n').filter(Boolean).length;
};
const untilMs = async (cond, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await cond()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};
const analyzeLink = async (url) => {
  await page.fill('[data-testid=dl-url]', url);
  await page.press('[data-testid=dl-url]', 'Enter');
  // Na primeira vez o baixador é preparado (no CI, baixado do GitHub): pode levar mais.
  await page.waitForSelector('[data-testid=dl-found], [data-testid=dl-error]', { timeout: 240_000 });
  return ev(() => ({ title: document.querySelector('[data-testid=dl-title]')?.textContent ?? null, error: document.querySelector('[data-testid=dl-error]')?.textContent ?? null }));
};
const waitDone = (n) =>
  page.waitForFunction(
    (k) => {
      const it = window.__diretor.downloads.get().items[0];
      return window.__diretor.downloads.get().items.length >= k && ['done', 'error', 'cancelled'].includes(it.status) && !it.adding && (it.status !== 'done' || it.mode !== 'video' || !it.addToProject || it.added || it.addNote);
    },
    n,
    { timeout: 180_000 },
  );

await ev(() => document.activeElement?.blur());
await page.click('[data-testid=page-midia]');
const onMedia = await ev(() => ({
  page: window.__diretor.pages.get(),
  shown: !!document.querySelector('[data-testid=media-page]'),
  timeline: getComputedStyle(document.querySelector('.timeline')).display,
  preview: getComputedStyle(document.querySelector('.preview')).display,
  chat: getComputedStyle(document.querySelector('.chat-panel')).display,
}));
check(
  'tela Mídia e Baixar: abre pela barra do alto, com o chat, sem a prévia e a linha do tempo',
  onMedia.page === 'midia' && onMedia.shown && onMedia.timeline === 'none' && onMedia.preview === 'none' && onMedia.chat !== 'none',
  JSON.stringify(onMedia),
);
// Fora da tela de edição, Espaço e Delete não mexem no projeto escondido (há um clipe selecionado).
await ev(() => {
  const s = window.__diretor.session;
  s.setSelection({ clipIds: [s.project.clips.find((c) => c.kind === 'video').id] });
  document.activeElement?.blur();
});
const clipsBeforeKeys = await ev(() => window.__diretor.session.project.clips.length);
await page.keyboard.press('Space');
await page.keyboard.press('Delete');
const afterKeys = await ev(() => ({ n: window.__diretor.session.project.clips.length, playing: window.__diretor.playback.get().playing }));
await page.keyboard.press('Shift+Digit2');
const viaShortcut = await ev(() => window.__diretor.pages.get());
await page.keyboard.press('Shift+Digit1');
const backShortcut = await ev(() => window.__diretor.pages.get());
check(
  'teclas de edição só valem na tela de edição; Shift+1 e Shift+2 trocam de tela',
  afterKeys.n === clipsBeforeKeys && !afterKeys.playing && viaShortcut === 'editar' && backShortcut === 'midia',
  JSON.stringify({ clipes: `${clipsBeforeKeys} → ${afterKeys.n}`, tocando: afterKeys.playing, shift2: viaShortcut, shift1: backShortcut }),
);

// Projeto vazio: o vídeo baixado já entra na linha do tempo, e o projeto pega o formato dele.
const beforeDownloads = await ev(() => window.__diretor.session.project);
await ev(() => {
  const s = window.__diretor.session;
  s.load({ ...s.project, clips: [], media: [] }, null);
});
await ev((d) => window.__diretor.downloadsActions.updateSettings({ dest: d, mode: 'video', addToProject: true, cookies: null }), dlDir);
const t5 = Date.now();
const dlFound = await analyzeLink(`${siteUrl}/video-teste.mp4`);
check('link analisado: o título aparece (o baixador é preparado na primeira vez)', dlFound.title === 'video-teste', `${JSON.stringify(dlFound)} em ${((Date.now() - t5) / 1000).toFixed(1)}s`);
await shot('baixar-1-analisado');
await page.click('[data-testid=dl-start]');
await waitDone(1);
const got = (await dlItems())[0];
const gotProbe = got.path && existsSync(got.path) ? spawnSync(FFMPEG, ['-hide_banner', '-i', got.path], { encoding: 'utf8' }).stderr : '';
const gotDur = /Duration: (\d+):(\d+):([\d.]+)/.exec(gotProbe);
const gotSeconds = gotDur ? Number(gotDur[1]) * 3600 + Number(gotDur[2]) * 60 + Number(gotDur[3]) : 0;
const inProject = await ev((p) => {
  const pr = window.__diretor.session.project;
  const m = pr.media.find((x) => x.path === p);
  return { media: !!m, clip: !!m && pr.clips.some((c) => c.kind === 'video' && c.mediaId === m.id && c.start === 0), w: pr.settings.width, h: pr.settings.height };
}, got.path);
check(
  'download de vídeo: MP4 na pasta escolhida (com acentos), inteiro, e já na linha do tempo do projeto vazio',
  got.status === 'done' && got.path?.startsWith(dlDir) && got.path.endsWith('.mp4') && Math.abs(gotSeconds - 6) < 0.2 && inProject.media && inProject.clip && inProject.w === 1280 && inProject.h === 720,
  JSON.stringify({ status: got.status, erro: got.error, arquivo: got.path, segundos: gotSeconds, projeto: inProject }),
);
await shot('baixar-2-pronto');

// Só áudio do mesmo vídeo, na mesma pasta: vira MP3 e o MP4 baixado antes continua lá.
await analyzeLink(`${siteUrl}/video-teste.mp4`);
await page.click('[data-testid=dl-mode-audio]');
await page.click('[data-testid=dl-start]');
await waitDone(2);
const mp3 = (await dlItems())[0];
const mediaCount = await ev(() => window.__diretor.session.project.media.length);
check(
  'só áudio: MP3 na pasta, o vídeo baixado antes continua, e o MP3 não entra como vídeo no projeto',
  mp3.status === 'done' && mp3.path?.endsWith('.mp3') && existsSync(mp3.path) && existsSync(got.path) && mediaCount === 1,
  JSON.stringify({ status: mp3.status, erro: mp3.error, arquivo: mp3.path, videoAinda: existsSync(got.path), midias: mediaCount }),
);
await ev(() => window.__diretor.downloadsActions.updateSettings({ mode: 'video' }));

// Link que não existe: erro em português, sem travar.
const dlMissing = await analyzeLink(`${siteUrl}/nao-existe.mp4`);
check('link que não existe: aviso em português', !!dlMissing.error && /indisponível/.test(dlMissing.error), JSON.stringify(dlMissing));

// Cancelar no meio: o yt-dlp para, os pedaços somem e nada fica na pasta.
await analyzeLink(`${siteUrl}/lento.mp4`);
await page.click('[data-testid=dl-start]');
const dlMoving = await untilMs(async () => {
  const it = (await dlItems())[0];
  return it.status === 'downloading' && (it.downloaded ?? 0) > 0;
}, 60_000);
const partsDir = join(out, 'perfil-electron', 'baixando');
const partsDuring = existsSync(partsDir) ? readdirSync(partsDir).filter((f) => f !== 'analises').length : 0;
await page.click('[data-testid=dl-cancel]');
await page.waitForFunction(() => window.__diretor.downloads.get().items[0].status === 'cancelled', null, { timeout: 20_000 });
const ytStopped = await untilMs(async () => ytRunning() === 0, 15_000);
const partsAfter = existsSync(partsDir) ? readdirSync(partsDir).filter((f) => f !== 'analises').length : 0;
const leftInDest = readdirSync(dlDir).filter((f) => f.startsWith('lento'));
check(
  'cancelar o download: o baixador para e não sobra nada pela metade',
  dlMoving && partsDuring === 1 && ytStopped && partsAfter === 0 && leftInDest.length === 0,
  JSON.stringify({ andando: dlMoving, pedaçosDurante: partsDuring, parou: ytStopped, pedaçosDepois: partsAfter, naPasta: leftInDest }),
);

// Download que trava no meio (o site manda um pedaço e para, como o YouTube às vezes faz nas qualidades
// altas): a lista avisa que parou, "Trocar qualidade" para o download e o mesmo item baixa em outra
// qualidade (aqui, só o áudio), sem apagar o item nem colar o link de novo.
await analyzeLink(`${siteUrl}/troca.mp4`);
trocaParada = true;
await page.click('[data-testid=dl-start]');
const trocaAndou = await untilMs(async () => {
  const it = (await dlItems())[0];
  return it.status === 'downloading' && (it.downloaded ?? 0) > 0;
}, 60_000);
const trocaId = (await dlItems())[0].id;
const trocaCount = (await dlItems()).length;
// O relógio da tela anda 1 minuto (sem esperar 45 s de verdade): sem bytes novos, a lista avisa que parou.
await ev(() => {
  const real = Date.now;
  window.__relogioReal = real;
  Date.now = () => real() + 60_000;
});
const stallNote = await page
  .waitForSelector('[data-testid=dl-stalled]', { timeout: 15_000 })
  .then((el) => el.textContent())
  .catch(() => null);
const switchPrimary = await ev(() => document.querySelector('[data-testid=dl-switch]')?.classList.contains('primary') ?? false);
await shot('baixar-4-parado');
await ev(() => {
  Date.now = window.__relogioReal;
});
await page.click('[data-testid=dl-switch]');
await page.waitForFunction(() => window.__diretor.downloads.get().items[0].status === 'cancelled', null, { timeout: 20_000 });
const trocaParou = await untilMs(async () => ytRunning() === 0, 15_000);
trocaParada = false;
const trocaRow = page.locator('[data-testid=dl-item]').first();
const trocaStatus = await trocaRow.locator('[data-testid=dl-status]').textContent();
const trocaChoices = await trocaRow.locator('[data-testid=dl-retry-choice] option').allTextContents();
await trocaRow.locator('[data-testid=dl-retry-choice]').selectOption('audio');
const trocaLabel = await trocaRow.locator('[data-testid=dl-retry]').textContent();
await shot('baixar-5-trocar-qualidade');
await trocaRow.locator('[data-testid=dl-retry]').click();
await waitDone(trocaCount);
const troca = (await dlItems())[0];
const trocaMedia = await ev(() => window.__diretor.session.project.media.length);
check(
  'download travado: avisa que parou, "Trocar qualidade" para o download e o mesmo item baixa em outra qualidade (só o áudio) sem colar o link de novo',
  trocaAndou &&
    /Parado há/.test(stallNote ?? '') &&
    switchPrimary &&
    trocaParou &&
    /trocar a qualidade/.test(trocaStatus ?? '') &&
    trocaChoices.includes('Só áudio (MP3)') &&
    trocaLabel === 'Baixar só o áudio' &&
    troca.id === trocaId &&
    (await dlItems()).length === trocaCount &&
    troca.status === 'done' &&
    troca.mode === 'audio' &&
    troca.qualityLabel === 'MP3' &&
    !!troca.path?.endsWith('.mp3') &&
    existsSync(troca.path) &&
    trocaMedia === mediaCount,
  JSON.stringify({ andou: trocaAndou, aviso: stallNote, botãoEmDestaque: switchPrimary, parou: trocaParou, linha: trocaStatus, opções: trocaChoices, botão: trocaLabel, mesmoItem: troca.id === trocaId, status: troca.status, erro: troca.error, arquivo: troca.path }),
);
await shot('baixar-3-lista');

// Só um pedaço de um vídeo comprido: o Diretor baixa só aquele trecho (não passa pelo vídeo inteiro) e pede ao
// site em partes fechadas e pequenas (o YouTube manda devagar um pedido aberto e grande).
const pelaYtdlp = process.env.DIRETOR_PEDACO_PELO_YTDLP === '1';
const pixelTop = (file, t) => {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'crop=640:60:0:0,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1024 });
  const [r0, g0, b0] = r.stdout ?? [];
  return { r: r0, g: g0, b: b0 };
};
const isRed = (px) => px.r > 150 && px.g < 90 && px.b < 90;
const secondsOf = (file) => {
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(spawnSync(FFMPEG, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr);
  return d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0;
};
await analyzeLink(`${siteUrl}/comprido.mp4`);
await page.click('[data-testid=dl-piece]');
await page.waitForSelector('[data-testid=dl-from]');
// Digitando só os números, os dois pontos aparecem sozinhos (entram pela direita, como num cronômetro). Clicar
// na caixa seleciona tudo, para digitar por cima do "0:00:00" e do fim que já vêm escritos.
const caixa = (id) => ev((k) => document.querySelector(`[data-testid=${k}]`)?.value, id);
await page.click('[data-testid=dl-from]');
await page.keyboard.type('1');
const mascara1 = await caixa('dl-from');
await page.keyboard.type('05');
const mascaraDo = await caixa('dl-from');
await page.click('[data-testid=dl-to]');
await page.keyboard.type('1300');
const mascaraAte = await caixa('dl-to');
await page.keyboard.press('Backspace');
const mascaraApagou = await caixa('dl-to');
await page.keyboard.press('Control+A');
await page.keyboard.type('1m');
const mascaraLetra = await caixa('dl-to');
await page.keyboard.type('in20s');
await page.press('[data-testid=dl-to]', 'Tab');
const mascaraFim = await ev(() => ({ to: document.querySelector('[data-testid=dl-to]')?.value, len: document.querySelector('[data-testid=dl-piece-len]')?.textContent }));
check(
  'só um pedaço: digitando só os números, os dois pontos aparecem sozinhos (105 vira 0:01:05); apagar anda para a direita; "1min20s" ainda vale',
  mascara1 === '0:00:01' && mascaraDo === '0:01:05' && mascaraAte === '0:13:00' && mascaraApagou === '0:01:30' && mascaraLetra === '1m' && mascaraFim.to === '0:01:20' && mascaraFim.len === 'Pedaço de 15 s',
  JSON.stringify({ mascara1, mascaraDo, mascaraAte, mascaraApagou, mascaraLetra, mascaraFim }),
);
// Começo e fim do jeito que se escreve ("1:05" e "1min20s"); ao sair da caixa, vira horas:minutos:segundos.
await page.fill('[data-testid=dl-from]', '1:05');
await page.fill('[data-testid=dl-to]', '0:00:30');
const pecaErro = await ev(() => ({ len: document.querySelector('[data-testid=dl-piece-len]')?.textContent, off: document.querySelector('[data-testid=dl-start]')?.disabled }));
await page.fill('[data-testid=dl-to]', '1min20s');
await page.press('[data-testid=dl-to]', 'Tab');
const pecaTela = await ev(() => ({
  from: document.querySelector('[data-testid=dl-from]')?.value,
  to: document.querySelector('[data-testid=dl-to]')?.value,
  len: document.querySelector('[data-testid=dl-piece-len]')?.textContent,
  botao: document.querySelector('[data-testid=dl-start]')?.textContent,
  off: document.querySelector('[data-testid=dl-start]')?.disabled,
}));
await shot('baixar-6-pedaco');
check(
  'só um pedaço: "Do" e "até" aceitam o jeito comum de escrever, mostram quanto dura e avisam quando o fim vem antes do começo',
  /depois do começo/.test(pecaErro.len ?? '') && pecaErro.off === true && pecaTela.from === '0:01:05' && pecaTela.to === '0:01:20' && pecaTela.len === 'Pedaço de 15 s' && /Baixar pedaço do vídeo/.test(pecaTela.botao ?? '') && pecaTela.off === false,
  JSON.stringify({ erro: pecaErro, tela: pecaTela }),
);
compridoLog.ranges.length = 0;
compridoLog.bytes = 0;
const pecaCount = (await dlItems()).length + 1;
const t8 = Date.now();
await page.click('[data-testid=dl-start]');
await waitDone(pecaCount);
const peca = (await dlItems())[0];
const pecaSeg = peca.path && existsSync(peca.path) ? secondsOf(peca.path) : 0;
const pecaCor = peca.path && existsSync(peca.path) ? [pixelTop(peca.path, 0.3), pixelTop(peca.path, Math.max(0.3, pecaSeg - 0.3))] : [];
// Partes fechadas (bytes=a-b) de até 256 KB; nenhum "daqui até o fim" (pelo yt-dlp, o ffmpeg pede aberto, e não confere).
const abertos = compridoLog.ranges.filter((r) => {
  const m = /^bytes=(\d+)-(\d+)$/.exec(r);
  return !m || Number(m[2]) - Number(m[1]) + 1 > 256 * 1024;
});
const sobras = readdirSync(dlDir).filter((f) => f.endsWith('.baixando'));
check(
  'só um pedaço (1:05 a 1:20 de um vídeo de 2 min): sai só aquele trecho, com nome próprio, e o site manda bem menos que o vídeo inteiro, em partes pequenas',
  peca.status === 'done' &&
    !!peca.path?.startsWith(dlDir) &&
    peca.path.endsWith('(pedaço 0h01m05s a 0h01m20s).mp4') &&
    /pedaço 0:01:05 a 0:01:20/.test(peca.qualityLabel) &&
    pecaSeg > 14.5 &&
    pecaSeg < 16.6 &&
    pecaCor.length === 2 &&
    pecaCor.every(isRed) &&
    sobras.length === 0 &&
    (pelaYtdlp || (compridoLog.ranges.length >= 3 && abertos.length === 0 && compridoLog.bytes < compridoBytes.length * 0.4)),
  JSON.stringify({ status: peca.status, erro: peca.error, arquivo: peca.path, segundos: pecaSeg, cores: pecaCor, pedidos: compridoLog.ranges.length, abertos: abertos.slice(0, 3), mandou: `${compridoLog.bytes} de ${compridoBytes.length}`, sobras, pelaYtdlp }) + ` em ${((Date.now() - t8) / 1000).toFixed(1)}s`,
);

// Só o áudio de um pedaço: MP3 com a duração do pedaço.
await analyzeLink(`${siteUrl}/comprido.mp4`);
await page.click('[data-testid=dl-mode-audio]');
await page.click('[data-testid=dl-piece]');
await page.fill('[data-testid=dl-from]', '0:00:10');
await page.fill('[data-testid=dl-to]', '0:00:20');
await page.click('[data-testid=dl-start]');
await waitDone(pecaCount + 1);
const pecaMp3 = (await dlItems())[0];
const mp3Seg = pecaMp3.path && existsSync(pecaMp3.path) ? secondsOf(pecaMp3.path) : 0;
check(
  'só o áudio de um pedaço: MP3 com 10 s',
  pecaMp3.status === 'done' && !!pecaMp3.path?.endsWith('(pedaço 0h00m10s a 0h00m20s) (áudio).mp3') && Math.abs(mp3Seg - 10) < 0.6,
  JSON.stringify({ status: pecaMp3.status, erro: pecaMp3.error, arquivo: pecaMp3.path, segundos: mp3Seg }),
);
await ev(() => window.__diretor.downloadsActions.updateSettings({ mode: 'video' }));

// Cancelar um pedaço no meio: para, e o arquivo pela metade some da pasta. (Pelo yt-dlp, o ffmpeg pede o resto
// do arquivo num pedido só e o pedaço acaba antes de dar para cancelar.)
if (pelaYtdlp) skip('cancelar um pedaço no meio', 'DIRETOR_PEDACO_PELO_YTDLP');
else {
  await analyzeLink(`${siteUrl}/comprido-lento.mp4`);
  await page.click('[data-testid=dl-piece]');
  await page.fill('[data-testid=dl-from]', '0:00:10');
  await page.fill('[data-testid=dl-to]', '0:01:50');
  await page.click('[data-testid=dl-start]');
  const pecaAndou = await untilMs(async () => {
    const it = (await dlItems())[0];
    return it.status === 'downloading' && (it.downloaded ?? 0) > 0;
  }, 60_000);
  const pecaMeio = readdirSync(dlDir).filter((f) => f.endsWith('.baixando'));
  await page.click('[data-testid=dl-cancel]');
  await page.waitForFunction(() => window.__diretor.downloads.get().items[0].status === 'cancelled', null, { timeout: 20_000 });
  const pecaSobras = readdirSync(dlDir).filter((f) => f.startsWith('comprido-lento'));
  check(
    'cancelar um pedaço no meio: para e não sobra nada pela metade na pasta',
    pecaAndou && pecaSobras.length === 0 && pecaMeio.length === 1,
    JSON.stringify({ andou: pecaAndou, durante: pecaMeio, depois: pecaSobras }),
  );
}
// O vídeo comprido já foi conferido: sai da pasta (o artefato do CI fica leve).
rmSync(comprido, { force: true });

// O YouTube precisa de JavaScript: o yt-dlp acha o próprio Diretor como Node (com ELECTRON_RUN_AS_NODE).
const ytBin = process.env.DIRETOR_YTDLP || join(out, 'perfil-electron', 'ferramentas', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const jsr = spawnSync(ytBin, ['-v', '--ignore-config', '--js-runtimes', `node:${installed ?? electronPath}`], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
const jsLine = /JS runtimes: (.*)/.exec(`${jsr.stdout}\n${jsr.stderr}`)?.[1]?.trim() ?? '';
check('YouTube: o yt-dlp usa o próprio Diretor para rodar JavaScript', /node-\d+/.test(jsLine), jsLine || (jsr.error?.message ?? jsr.stderr.slice(-300)));
site.close();

// ---------- Prévia leve: proxies e qualidade da prévia ----------
// Vídeo de celular em pé (1080x1920): pesado para a prévia de um notebook. O Diretor faz em segundo plano uma
// cópia leve (proxy 540p) e a prévia passa a usá-la, com o mesmo quadro do original; a exportação continua no
// original. O contador do testsrc2 fica 8x maior (vídeo feito em 136x240 e ampliado), para dar para ler no proxy.
check('vídeo leve (H.264 até 720p) não ganha proxy', await ev((p) => window.__diretor.proxies.status(p)?.state === 'none', src));
const tall = join(out, 'celular em pé.mp4');
const TALL_COUNTER = '784:256:16:16';
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=136x240:rate=30:duration=4,scale=1088:1920:flags=neighbor,crop=1080:1920:0:0', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', tall]);
const tallPng = (n) => {
  const png = join(out, `celular-q${n}.png`);
  if (!existsSync(png)) frameOf(tall, n, png);
  return png;
};
await ev(() => {
  const s = window.__diretor.session;
  s.load({ ...s.project, clips: [], media: [] }, null);
});
const t7 = Date.now();
await ev((p) => window.__diretor.importPaths([p]), tall);
await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
const proxyStarted = await ev((p) => ['queued', 'working'].includes(window.__diretor.proxies.status(p)?.state ?? 'queued'), tall);
await page.waitForFunction((p) => ['ready', 'failed'].includes(window.__diretor.proxies.status(p)?.state), tall, { timeout: 90_000 });
const tallSt = await ev((p) => window.__diretor.proxies.status(p), tall);
const proxyFile = tallSt.proxyPath ?? '';
const proxyProbe = proxyFile && existsSync(proxyFile) ? spawnSync(FFMPEG, ['-hide_banner', '-i', proxyFile], { encoding: 'utf8' }).stderr : '';
const countFrames = (file) => {
  const all = [...spawnSync(FFMPEG, ['-hide_banner', '-i', file, '-map', '0:v:0', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.matchAll(/frame=\s*(\d+)/g)];
  return all.length ? Number(all.at(-1)[1]) : null;
};
const proxyCount = proxyProbe ? countFrames(proxyFile) : null;
const proxyDir = join(out, 'perfil-electron', 'proxies');
const proxyLeft = existsSync(proxyDir) ? readdirSync(proxyDir).filter((f) => f.includes('.parte')) : [];
check(
  'vídeo pesado (1080x1920): proxy 540p feito em segundo plano, com som e todos os quadros',
  proxyStarted &&
    tallSt.state === 'ready' &&
    samePath(join(proxyFile, '..'), proxyDir) &&
    /Video: h264.* 540x960/.test(proxyProbe) &&
    /Audio:/.test(proxyProbe) &&
    proxyCount === 120 &&
    proxyLeft.length === 0,
  `${((Date.now() - t7) / 1000).toFixed(1)}s; ${/Video: .*/.exec(proxyProbe)?.[0] ?? tallSt.error ?? tallSt.state}; ${proxyCount} quadros`,
);
// A tela Mídia avisa que o proxy está pronto.
await page.click('[data-testid=page-midia]');
const proxyLine = await page.waitForSelector('[data-testid=proxy-ready]', { timeout: 5000 }).then((el) => el.textContent()).catch(() => null);
await shot('proxy-1-midia');
check('a Mídia mostra "Proxy 540p pronto" no vídeo pesado', /Proxy 540p pronto/.test(proxyLine ?? ''), String(proxyLine));

// Parada, a prévia abre o proxy, desenha no tamanho inteiro e mostra o mesmo quadro do original.
await page.click('[data-testid=page-editar]');
const tallMedia = await ev(() => window.__diretor.session.project.media[0].id);
const canvasShot = async (name) => {
  const c = await ev(() => {
    const cv = document.querySelector('[data-testid=preview-canvas]');
    return { w: cv.width, h: cv.height, url: cv.toDataURL('image/png') };
  });
  const png = join(out, `${name}.png`);
  writeFileSync(png, Buffer.from(c.url.split(',')[1], 'base64'));
  return { png, w: c.w, h: c.h };
};
const proxyFrames = [];
for (const f of [2, 5, 44, 89, 117]) {
  await ev((tt) => window.__diretor.playback.seek(tt), f / 30);
  await settled();
  const c = await canvasShot(`proxy-previa-q${f}`);
  const pv = [f - 1, f, f + 1].map((k) => psnr(c.png, tallPng(k), TALL_COUNTER));
  proxyFrames.push({ f, png: c.png, ok: best(pv) && c.w === 1080 && c.h === 1920, pv });
}
const openedProxy = await ev((id) => window.__diretor.previewPool.current.openedPath(id), tallMedia);
await shot('proxy-2-previa');
check(
  'a prévia parada usa o proxy, no tamanho inteiro, e mostra o mesmo quadro do original',
  samePath(openedProxy ?? '', proxyFile) && proxyFrames.every((x) => x.ok),
  proxyFrames.map((x) => `q${x.f} ${x.pv.map((v) => v.toFixed(0)).join('/')}`).join(', '),
);

// O mesmo vídeo baixado de novo (outra data), noutra pasta ou remontado (outros bytes, mesmos quadros) não refaz o
// proxy: no PC do Bruno, um vídeo de 4 h baixado de novo refazia do zero uma cópia leve de 3 h (e a prévia travava).
// Outro vídeo no mesmo arquivo refaz.
{
  await ev(() => {
    window.__pxLog = [];
    window.diretor.onProxyEvent((st) => window.__pxLog.push([st.path, st.state]));
  });
  const again = join(out, 'baixado de novo.mp4');
  const ensureReady = async (file) => {
    for (let i = 0; i < 300; i++) {
      const st = await ev((f) => window.diretor.proxyEnsure([f]).then((r) => r[0]), file);
      if (st && ['ready', 'failed', 'none'].includes(st.state)) return st;
      await new Promise((r) => setTimeout(r, 300));
    }
    return null;
  };
  const worked = (file) => ev((f) => window.__pxLog.some(([p, st]) => p === f && st === 'working'), file);
  copyFileSync(tall, again);
  const pxCopy = await ensureReady(again);
  const pxCopyWork = await worked(again);
  utimesSync(again, new Date(2020, 0, 1), new Date(2020, 0, 1));
  const pxDate = await ensureReady(again);
  const pxDateWork = await worked(again);
  // Remontado: os mesmos quadros e o mesmo som, com outro título no arquivo (outros bytes no começo).
  rmSync(again, { force: true });
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', tall, '-map', '0', '-c', 'copy', '-metadata', 'title=baixado de novo', again]);
  const pxRemux = await ensureReady(again);
  const pxRemuxWork = await worked(again);
  const tallStill = await ev((p) => window.diretor.proxyEnsure([p]).then((r) => r[0]), tall);
  // Outro vídeo (o mesmo tamanho e duração, a imagem ao contrário) no mesmo arquivo: refaz.
  rmSync(again, { force: true });
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', tall, '-map', '0', '-vf', 'negate', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'copy', again]);
  const pxOther = await ensureReady(again);
  const pxOtherWork = await worked(again);
  check(
    'mesmo vídeo noutra pasta, com outra data ou remontado usa o proxy que já existe; outro vídeo no mesmo arquivo refaz',
    pxCopy?.state === 'ready' && samePath(pxCopy.proxyPath ?? '', proxyFile) && !pxCopyWork &&
      pxDate?.state === 'ready' && samePath(pxDate.proxyPath ?? '', proxyFile) && !pxDateWork &&
      pxRemux?.state === 'ready' && !!pxRemux.proxyPath && !samePath(pxRemux.proxyPath, proxyFile) && existsSync(pxRemux.proxyPath) && !pxRemuxWork &&
      tallStill?.state === 'ready' && samePath(tallStill.proxyPath ?? '', proxyFile) && existsSync(proxyFile) &&
      pxOther?.state === 'ready' && !!pxOther.proxyPath && !samePath(pxOther.proxyPath, pxRemux.proxyPath) && pxOtherWork,
    JSON.stringify({ pxCopy: [pxCopy?.state, pxCopyWork], pxDate: [pxDate?.state, pxDateWork], pxRemux: [pxRemux?.state, pxRemuxWork, pxRemux?.proxyPath?.split(/[\\/]/).pop()], tallStill: tallStill?.state, pxOther: [pxOther?.state, pxOtherWork] }),
  );
}

// Tocando, a prévia desenha em menos pixels: Automática começa em 1/2 (e pode descer para 1/4 numa máquina
// lenta); Cheia e 1/4 obedecem. O medidor mostra quantos quadros por segundo a prévia consegue mostrar.
const playSample = async (q) => {
  await ev((qq) => window.__diretor.proxies.setQuality(qq), q);
  await ev(() => window.__diretor.playback.seek(0));
  await settled();
  await ev(() => window.__diretor.playback.set({ playing: true }));
  const measured = await page
    .waitForFunction(() => /\b(good|ok|bad)\b/.test(document.querySelector('[data-testid=preview-fps]')?.className ?? ''), null, { timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  const r = await ev(() => {
    const cv = document.querySelector('[data-testid=preview-canvas]');
    const m = document.querySelector('[data-testid=preview-fps]');
    return { w: cv.width, h: cv.height, fps: m.textContent, grade: m.className.replace('fps-meter', '').trim(), opt: document.querySelector('[data-testid=preview-quality]').selectedOptions[0]?.textContent };
  });
  if (q === 'auto') await shot('proxy-3-tocando');
  await ev(() => window.__diretor.playback.set({ playing: false }));
  await settled();
  const paused = await ev(() => {
    const cv = document.querySelector('[data-testid=preview-canvas]');
    return { w: cv.width, h: cv.height };
  });
  return { ...r, measured, paused };
};
const qAuto = await playSample('auto');
const qFull = await playSample('full');
const qQuarter = await playSample('quarter');
await ev(() => window.__diretor.proxies.setQuality('auto'));
check(
  'qualidade da prévia: tocando desenha em 1/2 (Automática), inteira ou 1/4; parada, volta ao quadro inteiro',
  [540, 270].includes(qAuto.w) &&
    qAuto.h * 9 === qAuto.w * 16 &&
    /^Auto \((média|leve)\)$/.test(qAuto.opt ?? '') &&
    qFull.w === 1080 &&
    qQuarter.w === 270 &&
    qQuarter.h === 480 &&
    [qAuto, qFull, qQuarter].every((x) => x.paused.w === 1080 && x.paused.h === 1920),
  JSON.stringify({ auto: [qAuto.w, qAuto.opt], cheia: qFull.w, quarto: qQuarter.w, parada: qAuto.paused.w }),
);
check(
  'o medidor mostra os quadros por segundo da prévia tocando',
  [qAuto, qFull, qQuarter].every((x) => x.measured && /^\d+ fps$/.test(x.fps ?? '') && Number.parseInt(x.fps, 10) > 0),
  [qAuto, qFull, qQuarter].map((x) => `${x.fps} (${x.grade})`).join(', '),
);

// O botão do proxy: desligado, a prévia volta ao original (o mesmo quadro); ligado de novo, ao proxy.
// As comparações de imagem inteira são entre quadros que passaram pelo mesmo caminho de cor (o do Chromium).
const chipOn = await page.textContent('[data-testid=proxy-toggle]');
await page.click('[data-testid=proxy-toggle]');
const origFrames = [];
for (const f of [5, 44]) {
  await ev((tt) => window.__diretor.playback.seek(tt), f / 30);
  await settled();
  const c = await canvasShot(`proxy-desligado-q${f}`);
  const pv = [f - 1, f, f + 1].map((k) => psnr(c.png, tallPng(k), TALL_COUNTER));
  origFrames.push({ f, png: c.png, ok: best(pv), pv });
}
const chipOff = await page.textContent('[data-testid=proxy-toggle]');
const openedOff = await ev((id) => window.__diretor.previewPool.current.openedPath(id), tallMedia);
await page.click('[data-testid=proxy-toggle]');
await settled();
const openedBack = await ev((id) => window.__diretor.previewPool.current.openedPath(id), tallMedia);
check(
  'botão do proxy: desligado, a prévia mostra o original (mesmo quadro); ligado, o proxy de novo',
  chipOn === 'Proxy 540p' && chipOff === 'Original' && samePath(openedOff ?? '', tall) && samePath(openedBack ?? '', proxyFile) && origFrames.every((x) => x.ok),
  `${chipOn} → ${chipOff}; ${origFrames.map((x) => `q${x.f} ${x.pv.map((v) => v.toFixed(0)).join('/')}`).join(', ')}`,
);

// A exportação sai do original, não do proxy: o quadro exportado fica bem mais perto da prévia do original
// que da prévia com proxy (o proxy perde detalhe).
const tallOut = join(out, 'celular-exportado.mp4');
const tallExp = await ev((p) => {
  const pr = structuredClone(window.__diretor.session.project);
  pr.clips[0].duration = 0.5;
  return window.__diretor.exportProject(pr, { outPath: p });
}, tallOut);
let expVsOrig = 0;
let expVsProxy = 0;
let tallExpCounter = [0, 0, 0];
if (tallExp.ok) {
  const png = join(out, 'celular-exportado-q5.png');
  frameOf(tallOut, 5, png);
  expVsOrig = psnr(png, origFrames.find((x) => x.f === 5).png);
  expVsProxy = psnr(png, proxyFrames.find((x) => x.f === 5).png);
  tallExpCounter = [4, 5, 6].map((k) => psnr(png, tallPng(k), TALL_COUNTER));
}
check(
  'a exportação usa o original, não o proxy',
  tallExp.ok && best(tallExpCounter) && expVsOrig > 33 && expVsOrig > expVsProxy + 3,
  tallExp.error ?? `PSNR do exportado: contra a prévia do original ${expVsOrig.toFixed(1)} dB, contra a prévia com proxy ${expVsProxy.toFixed(1)} dB`,
);
dropIfOk(tallOut, tallExp.ok);

// Prévia Leve tocando: uma imagem grande (2048 px) vai para a placa como cópia leve (512 px, o tamanho do quadro
// em Leve), feita uma vez; em Máxima, a original. Parada, a prévia continua com a original (checks acima).
const bigPng = join(out, 'imagem grande.png');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x3060a0:s=2048x2048,drawbox=x=512:y=512:w=1024:h=1024:color=0xf0c040:t=fill', '-frames:v', '1', bigPng]);
await ev(() => window.__diretor.playback.seek(0));
await ev((f) => window.__diretor.importPaths([f]), bigPng);
await page.waitForFunction(() => window.__diretor.session.project.clips.some((c) => c.kind === 'image'));
const bigImg = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'image').id);
await ev(() => {
  const protos = [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype];
  window.__sides = { list: [], undo: protos.map((pr) => ({ pr, ti: pr.texImage2D, ts: pr.texSubImage2D })) };
  const count = (fn) =>
    function (...a) {
      const s = a[a.length - 1];
      const w = s && typeof s === 'object' ? s.naturalWidth || s.width : 0;
      const h = s && typeof s === 'object' ? s.naturalHeight || s.height : 0;
      if (w === h && w >= 256) window.__sides.list.push(w);
      return fn.apply(this, a);
    };
  for (const { pr, ti, ts } of window.__sides.undo) {
    pr.texImage2D = count(ti);
    pr.texSubImage2D = count(ts);
  }
});
const sidesPlaying = async (q) => {
  await ev((qq) => window.__diretor.proxies.setQuality(qq), q);
  await ev(() => window.__diretor.playback.seek(0.2));
  await settled();
  await ev(() => (window.__sides.list = []));
  await ev(() => window.__diretor.playback.set({ playing: true }));
  await page.waitForTimeout(700);
  const r = await ev(() => ({ sides: [...new Set(window.__sides.list)], by: window.__diretor.previewState.drawnBy }));
  await ev(() => window.__diretor.playback.set({ playing: false }));
  await settled();
  return r;
};
const sidesLeve = await sidesPlaying('quarter');
const sidesMax = await sidesPlaying('full');
await ev(() => {
  for (const { pr, ti, ts } of window.__sides.undo) {
    pr.texImage2D = ti;
    pr.texSubImage2D = ts;
  }
});
await ev(() => window.__diretor.proxies.setQuality('auto'));
await ev((id) => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: id }]), bigImg);
if (sidesLeve.by === 'gl' && sidesMax.by === 'gl') {
  check(
    'prévia Leve tocando: a imagem grande (2048 px) vai como cópia leve de 512 px; em Máxima, a original',
    sidesLeve.sides.includes(512) && !sidesLeve.sides.includes(2048) && sidesMax.sides.includes(2048),
    `Leve: ${sidesLeve.sides.join(',')} · Máxima: ${sidesMax.sides.join(',')}`,
  );
} else skip('cópia leve da imagem grande na prévia', `prévia tocando sem a placa (${sidesLeve.by}/${sidesMax.by})`);

// ---------- Tela Exportar: formatos, áreas seguras, fila, volume, Quick Sync e pedido pelo chat ----------
// O projeto em pé (1080x1920) com 2 s de vídeo e uma legenda na posição normal dela (embaixo, a 90% da altura).
const probeOf = (file) => (file && existsSync(file) ? spawnSync(FFMPEG, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr : '');
const lufsOf = (file) => {
  const r = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const m = /I:\s*(-?[\d.]+) LUFS\s*\n\s*Threshold/.exec(r.slice(r.lastIndexOf('Summary:')));
  return m ? Number(m[1]) : null;
};
const exportDir = join(out, 'Vídeos exportados');
const exportLeft = () => (existsSync(exportDir) ? readdirSync(exportDir).filter((f) => f.includes('.diretor-')) : []);
await page.click('[data-testid=page-editar]');
await ev(() => {
  const d = window.__diretor;
  const v = d.session.project.clips.find((c) => c.kind === 'video');
  d.session.dispatch([
    { op: 'updateClip', clipId: v.id, set: { duration: 2 } },
    { op: 'addClip', clip: { kind: 'caption', id: 'cap_exp', text: 'legenda lá embaixo', start: 0, duration: 2 } },
    // A legenda nova do vídeo em pé nasce um pouco abaixo do meio; aqui ela vai para baixo, embaixo do nome da conta.
    { op: 'setProperty', clipId: 'cap_exp', prop: 'y', value: 0 },
  ]);
  d.session.setSelection({ clipIds: [] });
  d.playback.seek(1);
});
// A pasta escolhida na tela fica lembrada; aqui, uma dentro da saída do teste.
await ev((dir) => window.__diretor.exportQueue.setPrefs({ dir, platform: 'tiktok', quality: 'alta', volume: 'redes', quickSync: true, content: 'both', audioFormat: 'mp3' }), exportDir);
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Shift+Digit6');
const onExportPage = await page
  .waitForSelector('[data-testid=export-page]', { timeout: 5000 })
  .then(() => true)
  .catch(() => false);
const exp0 = await ev(() => ({
  vertical: document.querySelector('[data-testid=export-preset-vertical]')?.getAttribute('aria-pressed'),
  summary: document.querySelector('[data-testid=export-summary]')?.textContent ?? '',
  estimate: document.querySelector('[data-testid=export-estimate]')?.textContent ?? '',
  covered: document.querySelector('[data-testid=export-covered]')?.textContent ?? '',
}));
await shot('exportar-1-tela');
check(
  'tela Exportar (Shift+6): começa no formato em pé do projeto, com tempo, tamanho e o resumo do que sai',
  onExportPage && exp0.vertical === 'true' && /1080×1920/.test(exp0.summary) && /30 fps/.test(exp0.summary) && /AAC 192 kbps/.test(exp0.summary) && /Tempo estimado: ~\d/.test(exp0.estimate) && /Tamanho: ~[\d,]+ (KB|MB)/.test(exp0.estimate),
  JSON.stringify(exp0),
);
// A legenda na posição normal fica embaixo do nome e da descrição do post: o aviso diz qual e o botão sobe.
await page.click('[data-testid=export-fix-texts]').catch(() => undefined);
const fixed = await ev(() => ({ y: window.__diretor.session.project.clips.find((c) => c.id === 'cap_exp').props.y?.value, covered: !!document.querySelector('[data-testid=export-covered]') }));
// O nome da conta do Reels fica mais baixo que o do TikTok: lá, a legenda que subiu também fica livre.
await page.click('[data-testid=export-platform-reels]');
await page.waitForSelector('[data-testid=export-platform-reels][aria-checked=true]', { timeout: 3000 }).catch(() => undefined);
const reelsCovered = await ev(() => !!document.querySelector('[data-testid=export-covered]'));
await page.click('[data-testid=export-platform-tiktok]');
await ev(() => window.__diretor.session.undo());
const undone = await ev(() => ({ y: window.__diretor.session.project.clips.find((c) => c.id === 'cap_exp').props.y?.value, covered: !!document.querySelector('[data-testid=export-covered]') }));
check(
  'áreas seguras: a legenda embaixo da interface do TikTok vira aviso, e "Mover para a área livre" sobe ela (Ctrl+Z desfaz)',
  /legenda lá embaixo/.test(exp0.covered) && /faixa de baixo/.test(exp0.covered) && fixed.y < -200 && !fixed.covered && !reelsCovered && undone.y === 0 && undone.covered,
  JSON.stringify({ aviso: exp0.covered, depois: fixed, reels: reelsCovered, desfeito: undone }),
);
// Formato deitado para um projeto em pé: o aviso das faixas pretas e o resumo em 1920×1080.
await page.click('[data-testid=export-preset-youtube]');
const ytUi = await ev(() => ({ bars: document.querySelector('[data-testid=export-bars]')?.textContent ?? '', summary: document.querySelector('[data-testid=export-summary]')?.textContent ?? '' }));
check('formato deitado num projeto em pé: avisa das faixas pretas dos lados', /faixas pretas dos lados/.test(ytUi.bars) && /1920×1080/.test(ytUi.summary), JSON.stringify(ytUi));

// FPS na tela Exportar: o do projeto, em destaque e o mesmo em todo formato. Trocar aqui trava o projeto
// todo (a linha do tempo junto) e Ctrl+Z desfaz.
{
  const fpsUi = () =>
    ev(() => ({
      on: [30, 60].filter((f) => document.querySelector(`[data-testid=export-fps-${f}]`)?.getAttribute('aria-checked') === 'true'),
      note: document.querySelector('[data-testid=export-fps-note]')?.textContent ?? '',
      summary: document.querySelector('[data-testid=export-summary]')?.textContent ?? '',
      cards: [...document.querySelectorAll('[data-testid^=export-preset-] small')].map((e) => e.textContent),
      project: { fps: window.__diretor.session.project.settings.fps, chosen: window.__diretor.session.project.fpsChosen === true },
      tl: document.querySelector('[data-testid=timeline-fps]')?.value ?? null,
    }));
  const before = await fpsUi();
  await page.click('[data-testid=export-fps-60]');
  const at60 = await fpsUi();
  await shot('fps-2-exportar-60');
  await page.click('[data-testid=export-preset-custom]');
  await page.waitForSelector('[data-testid=export-custom]');
  const custom = { ...(await fpsUi()), select: !!(await page.$('[data-testid=export-custom] select')) };
  await page.click('[data-testid=export-preset-youtube]');
  await ev(() => window.__diretor.session.undo());
  const undone = await fpsUi();
  check(
    'tela Exportar: o FPS do projeto em destaque; 60 ali troca o projeto (e a linha do tempo), todo formato e o Personalizado saem em 60, e Ctrl+Z volta',
    before.on.join() === '30' && before.project.chosen && /não muda sozinho/.test(before.note) && /30 fps/.test(before.summary) &&
      at60.on.join() === '60' && at60.project.fps === 60 && at60.project.chosen && at60.tl === '60' && /60 fps/.test(at60.summary) && at60.cards.length === 4 && at60.cards.every((c) => /60 fps/.test(c)) &&
      /60 fps/.test(custom.summary) && !custom.select &&
      JSON.stringify(undone.project) === JSON.stringify(before.project) && undone.on.join() === '30',
    JSON.stringify({ before, at60, custom: custom.summary, select: custom.select, undone }),
  );
}

// Fila: TikTok e YouTube, um depois do outro, com o mesmo nome (o segundo ganha o formato no nome).
await page.click('[data-testid=export-preset-vertical]');
await page.fill('[data-testid=export-name]', 'Vídeo do dia');
const tQueue = Date.now();
await page.click('[data-testid=export-go]');
await page.click('[data-testid=export-preset-youtube]');
await page.click('[data-testid=export-go]');
await page.waitForFunction(() => window.__diretor.exportQueue.items().length === 2, null, { timeout: 15_000 });
const qStart = await ev(() => window.__diretor.exportQueue.items().map((it) => it.state));
const goLabel = (await page.textContent('[data-testid=export-go]'))?.trim();
const badge = await page
  .waitForFunction(() => /^\d+%$/.test(document.querySelector('[data-testid=export-badge]')?.textContent?.trim() ?? '') && document.querySelector('[data-testid=export-badge]').textContent.trim(), null, { timeout: 60_000 })
  .then((h) => h.jsonValue())
  .catch(() => null);
await shot('exportar-2-fila');
await page.waitForFunction(() => window.__diretor.exportQueue.items().every((it) => !['waiting', 'running'].includes(it.state)), null, { timeout: 240_000 });
const qEnd = await ev(() => window.__diretor.exportQueue.items().map((it) => ({ state: it.state, out: it.outPath, label: it.label, warning: it.result?.warning ?? null, error: it.result?.error ?? null })));
await shot('exportar-3-prontos');
const [tk, yt] = qEnd;
const tkProbe = probeOf(tk?.out);
const ytProbe = probeOf(yt?.out);
const tkLufs = tk?.state === 'done' ? lufsOf(tk.out) : null;
check(
  'fila: os dois saem um depois do outro, e o segundo ganha o formato no nome em vez de substituir',
  qStart.join() === 'running,waiting' &&
    goLabel === 'Pôr na fila' &&
    !!badge &&
    tk?.state === 'done' &&
    yt?.state === 'done' &&
    basename(tk.out) === 'Vídeo do dia.mp4' &&
    basename(yt.out) === 'Vídeo do dia (YouTube).mp4' &&
    exportLeft().length === 0,
  `${((Date.now() - tQueue) / 1000).toFixed(1)} s; ${JSON.stringify({ inicio: qStart, botao: goLabel, aba: badge, fim: qEnd.map((x) => `${basename(x.out)}: ${x.state} ${x.error ?? x.warning ?? ''}`) })}`,
);
check(
  'TikTok: 1080x1920, 30 fps, H.264 e som AAC 48 kHz no volume das redes (−14 LUFS)',
  /Video: h264.* 1080x1920/.test(tkProbe) && /\b30 fps/.test(tkProbe) && /Audio: aac.* 48000 Hz/.test(tkProbe) && tkLufs !== null && Math.abs(tkLufs + 14) <= 1,
  `${/Video: .*/.exec(tkProbe)?.[0] ?? 'sem vídeo'}; ${/Audio: .*/.exec(tkProbe)?.[0] ?? 'sem som'}; ${tkLufs} LUFS`,
);
// YouTube a partir do projeto em pé: o quadro inteiro no meio (607x1080), com faixas pretas dos lados.
let ytBands = [0, 0];
if (yt?.state === 'done') {
  const blackPng = join(out, 'preto-1920x1080.png');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080', '-frames:v', '1', blackPng]);
  const ytPng = join(out, 'youtube-q15.png');
  frameOf(yt.out, 15, ytPng);
  ytBands = [psnr(ytPng, blackPng, '600:1080:0:0'), psnr(ytPng, blackPng, '500:1080:710:0')];
}
check(
  'YouTube: 1920x1080 com o vídeo em pé inteiro no meio e faixas pretas dos lados',
  /Video: h264.* 1920x1080/.test(ytProbe) && ytBands[0] > 40 && ytBands[1] < 25,
  `${/Video: .*/.exec(ytProbe)?.[0] ?? 'sem vídeo'}; faixa da esquerda ${ytBands[0].toFixed(1)} dB do preto, meio ${ytBands[1].toFixed(1)} dB`,
);
for (const it of qEnd) dropIfOk(it.out, it.state === 'done');

// "O que exportar": Só o áudio (MP3 no volume Confortável e WAV como está) e Só o vídeo (MP4 sem som), pela tela.
await ev(() => window.__diretor.exportQueue.clearFinished());
const exportUi = () =>
  ev(() => ({
    ext: document.querySelector('[data-testid=export-ext]')?.textContent ?? '',
    summary: document.querySelector('[data-testid=export-summary]')?.textContent ?? '',
    note: document.querySelector('[data-testid=export-volume-note]')?.textContent ?? '',
    mp3: !!document.querySelector('[data-testid=export-audio-mp3]'),
    phone: !!document.querySelector('[data-testid=export-phone]'),
    qsv: !!document.querySelector('[data-testid=export-qsv]'),
    volumeOff: document.querySelector('[data-testid=export-volume-confortavel]')?.hasAttribute('disabled') ?? null,
  }));
await page.click('[data-testid=export-content-audio]');
await page.click('[data-testid=export-audio-mp3]');
await page.click('[data-testid=export-volume-confortavel]');
const audioUi = await exportUi();
await shot('exportar-5-so-audio');
await page.click('[data-testid=export-go]');
await page.click('[data-testid=export-audio-wav]');
await page.click('[data-testid=export-volume-original]');
const wavUi = await exportUi();
await page.click('[data-testid=export-go]');
await page.click('[data-testid=export-content-video]');
await page.click('[data-testid=export-preset-vertical]');
const videoUi = await exportUi();
await page.click('[data-testid=export-go]');
await page.waitForFunction(() => window.__diretor.exportQueue.items().length === 3, null, { timeout: 15_000 });
await page.waitForFunction(() => window.__diretor.exportQueue.items().every((it) => !['waiting', 'running'].includes(it.state)), null, { timeout: 240_000 });
const soEnd = await ev(() => window.__diretor.exportQueue.items().map((it) => ({ state: it.state, out: it.outPath, label: it.label, error: it.result?.error ?? null, warning: it.result?.warning ?? null })));
await shot('exportar-6-so-audio-e-so-video');
// Alto: −9 LUFS, com os picos segurados.
await page.click('[data-testid=export-content-audio]');
await page.click('[data-testid=export-audio-wav]');
await page.click('[data-testid=export-volume-alto]');
await page.click('[data-testid=export-go]');
await page.waitForFunction(() => window.__diretor.exportQueue.items().length === 4 && ['done', 'failed', 'cancelled'].includes(window.__diretor.exportQueue.items()[3].state), null, { timeout: 60_000 });
const loudIt = await ev(() => {
  const it = window.__diretor.exportQueue.items()[3];
  return { state: it.state, out: it.outPath, error: it.result?.error ?? null };
});
const loudLufs = loudIt.state === 'done' ? lufsOf(loudIt.out) : null;
check('volume Alto: leva o som a −9 LUFS', loudLufs !== null && Math.abs(loudLufs + 9) <= 1, `${loudLufs} LUFS ${loudIt.error ?? ''}`);
// Volta ao padrão para o resto do roteiro.
await page.click('[data-testid=export-content-both]');
await ev(() => window.__diretor.exportQueue.setPrefs({ volume: 'redes', audioFormat: 'mp3' }));
const [mp3It, wavIt, mutedIt] = soEnd;
const mp3Probe = probeOf(mp3It?.out);
const wavProbe = probeOf(wavIt?.out);
const mutedProbe = probeOf(mutedIt?.out);
const mp3Lufs = mp3It?.state === 'done' ? lufsOf(mp3It.out) : null;
const wavLufs = wavIt?.state === 'done' ? lufsOf(wavIt.out) : null;
check(
  'Só o áudio na tela: troca os formatos de vídeo por MP3 e WAV, some a prévia do celular e o Quick Sync, e o nome vira .mp3/.wav',
  audioUi.ext === '.mp3' && audioUi.mp3 && !audioUi.phone && !audioUi.qsv && /MP3 · 320 kbps/.test(audioUi.summary) && /o mais baixo dos três/.test(audioUi.note) && wavUi.ext === '.wav' && /WAV · 16 bits/.test(wavUi.summary),
  JSON.stringify({ audioUi, wavUi }),
);
check(
  'Só o áudio: o MP3 (320 kbps) e o WAV saem sem imagem, com a duração do projeto',
  mp3It?.state === 'done' &&
    wavIt?.state === 'done' &&
    basename(mp3It.out) === 'Vídeo do dia.mp3' &&
    basename(wavIt.out) === 'Vídeo do dia.wav' &&
    /Audio: mp3.* 48000 Hz.*320 kb\/s/.test(mp3Probe) &&
    !/Video:/.test(mp3Probe) &&
    /Audio: pcm_s16le.* 48000 Hz/.test(wavProbe) &&
    !/Video:/.test(wavProbe) &&
    /Duration: 00:00:0(1\.9|2\.0)/.test(mp3Probe) &&
    /· Áudio MP3$/.test(mp3It.label) &&
    exportLeft().length === 0,
  JSON.stringify(soEnd.map((x) => `${basename(x.out)}: ${x.state} ${x.error ?? x.warning ?? ''}`).concat([/Audio: .*/.exec(mp3Probe)?.[0] ?? 'mp3 sem som', /Audio: .*/.exec(wavProbe)?.[0] ?? 'wav sem som'])),
);
// Confortável: o som vai a −16 LUFS; um som mais baixo sobe, mas no máximo 10 dB (o WAV, no Original, é a referência).
const comfortGoal = wavLufs === null ? null : Math.min(-16, wavLufs + 10);
const comfortOk = mp3Lufs !== null && comfortGoal !== null && Math.abs(mp3Lufs - comfortGoal) <= 1;
check('volume Confortável: leva o som a −16 LUFS (som baixo sobe no máximo 10 dB)', comfortOk, `MP3 Confortável ${mp3Lufs} LUFS; WAV Original ${wavLufs} LUFS`);
check(
  'Só o vídeo: MP4 sem a faixa de som, e o volume fica desligado na tela',
  mutedIt?.state === 'done' &&
    /^Vídeo do dia( \(TikTok sem som\))?\.mp4$/.test(basename(mutedIt.out)) &&
    /Video: h264.* 1080x1920/.test(mutedProbe) &&
    !/Audio:/.test(mutedProbe) &&
    /· TikTok · sem som$/.test(mutedIt.label) &&
    videoUi.ext === '.mp4' &&
    videoUi.phone &&
    videoUi.volumeOff === true &&
    /sai sem som/.test(videoUi.note) &&
    /sem som/.test(videoUi.summary),
  JSON.stringify({ arquivo: mutedIt && `${basename(mutedIt.out)}: ${mutedIt.state} ${mutedIt.error ?? ''}`, video: /Video: .*/.exec(mutedProbe)?.[0] ?? 'sem vídeo', som: /Audio: .*/.exec(mutedProbe)?.[0] ?? 'sem som', ui: videoUi }),
);
for (const it of soEnd) dropIfOk(it.out, it.state === 'done');
// Rascunho rápido: 720p, metade dos quadros por segundo acima de 30 e sem rastro; o nome diz que é rascunho, e a chave
// vale só para aquele clique (não fica guardada).
{
  const before = await ev(() => document.querySelector('[data-testid=export-summary]')?.textContent ?? '');
  const n = await ev(() => window.__diretor.exportQueue.items().length);
  await page.click('[data-testid=export-draft]');
  await page.waitForTimeout(80);
  const summary = await ev(() => document.querySelector('[data-testid=export-summary]')?.textContent ?? '');
  await page.click('[data-testid=export-go]');
  await page.waitForFunction((n) => ['done', 'failed', 'cancelled'].includes(window.__diretor.exportQueue.items()[n]?.state), n, { timeout: 120_000 });
  const it = await ev((n) => {
    const d = window.__diretor;
    const x = d.exportQueue.items()[n];
    return { state: x.state, out: x.outPath, error: x.result?.error ?? null, draft: x.output.draft === true, w: x.output.width, h: x.output.height, fps: x.output.fps, projectFps: d.session.project.settings.fps, saved: d.exportQueue.prefs().draft ?? null };
  }, n);
  await page.click('[data-testid=export-draft]');
  const probe = probeOf(it.out);
  check(
    'Rascunho rápido: sai em 720p com metade dos quadros por segundo (acima de 30), o nome diz "(rascunho)" e a chave não fica guardada',
    it.state === 'done' &&
      it.draft &&
      Math.min(it.w, it.h) === 720 &&
      it.fps === (it.projectFps > 30 ? it.projectFps / 2 : it.projectFps) &&
      /\(rascunho\)/.test(basename(it.out)) &&
      new RegExp(`Video: h264.* ${it.w}x${it.h}`).test(probe) &&
      new RegExp(`${it.fps} fps`).test(probe) &&
      summary !== before &&
      summary.includes(`${it.w}×${it.h}`) &&
      it.saved === null,
    JSON.stringify({ it, summary, video: /Video: .*/.exec(probe)?.[0] ?? 'sem vídeo' }),
  );
  dropIfOk(it.out, it.state === 'done');
}
await ev(() => window.__diretor.exportQueue.clearFinished());

// Quick Sync que falha (driver, placa ocupada, ou um computador sem ele, como o do CI): o vídeo sai pelo processador, sozinho.
const nativeQsv = await ev(() => window.diretor.exportEncoders().then((r) => r.qsv));
if (!nativeQsv)
  await app.evaluate(() => {
    process.env.DIRETOR_FORCE_QSV = '1';
  });
const qsvOut = join(exportDir, 'quick sync.mp4');
const qsvRes = await ev(
  ({ p, o }) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p, output: o }),
  { p: qsvOut, o: { width: 540, height: 960, fps: 30, videoBitrate: 2_000_000, audioBitrate: 128_000, quickSync: true, volume: 'original' } },
);
if (!nativeQsv)
  await app.evaluate(() => {
    delete process.env.DIRETOR_FORCE_QSV;
  });
const qsvProbe = probeOf(qsvOut);
check(
  nativeQsv ? 'Quick Sync deste computador: o vídeo sai por ele' : 'Quick Sync que falha: o vídeo sai pelo processador, sozinho, com aviso',
  nativeQsv
    ? qsvRes.ok && qsvRes.encoder === 'qsv' && /540x960/.test(qsvProbe)
    : qsvRes.ok && qsvRes.fellBack === true && qsvRes.encoder === 'x264' && /Quick Sync falhou/.test(qsvRes.warning ?? '') && /Video: h264.* 540x960/.test(qsvProbe) && exportLeft().length === 0,
  JSON.stringify({ ok: qsvRes.ok, encoder: qsvRes.encoder, fellBack: qsvRes.fellBack, warning: qsvRes.warning, error: qsvRes.error }),
);
dropIfOk(qsvOut, qsvRes.ok);

// Pelo chat: "exporta para o TikTok e para o YouTube" põe os dois na mesma fila; cancelar não deixa nada pela metade.
await ev(() => window.__diretor.exportQueue.clearFinished());
const repliesBefore = await ev(() => document.querySelectorAll('[data-testid=ai-msg-assistant]').length);
await page.fill('[data-testid=ai-input]', 'exporta para o TikTok e para o YouTube');
await page.press('[data-testid=ai-input]', 'Enter');
const chatQueued = await page
  .waitForFunction(() => window.__diretor.exportQueue.items().filter((it) => it.by === 'claude').length === 2, null, { timeout: 60_000 })
  .then(() => true)
  .catch(() => false);
const chatItems = await ev(() => window.__diretor.exportQueue.items().map((it) => ({ id: it.id, label: it.label, by: it.by, state: it.state, out: it.outPath })));
await page.waitForFunction((n) => document.querySelectorAll('[data-testid=ai-msg-assistant]').length > n, repliesBefore, { timeout: 30_000 }).catch(() => undefined);
const chatReply = await ev(() => [...document.querySelectorAll('[data-testid=ai-msg-assistant]')].at(-1)?.textContent ?? '');
const chatLog = await ev(() => window.__diretor.session.activity.map((a) => a.text).filter((t) => /fila de exportação/.test(t)));
await shot('exportar-4-pelo-chat');
await ev((ids) => ids.forEach((id) => window.__diretor.exportQueue.cancel(id)), chatItems.map((x) => x.id));
const chatCancelled = await until(async () => (await ev(() => window.__diretor.exportQueue.items().every((it) => it.state === 'cancelled'))) && exportLeft().length === 0);
check(
  'pelo chat: "exporta para o TikTok e para o YouTube" põe os dois na fila (e cancelar não deixa arquivo pela metade)',
  chatQueued &&
    chatItems.length === 2 &&
    /· TikTok$/.test(chatItems[0].label) &&
    /· YouTube$/.test(chatItems[1].label) &&
    chatItems.every((x) => x.by === 'claude' && !existsSync(x.out)) &&
    /na fila/.test(chatReply) &&
    chatLog.some((t) => /Claude pôs um vídeo na fila de exportação/.test(t)) &&
    chatCancelled,
  JSON.stringify({ itens: chatItems.map((x) => `${x.label} (${x.state})`), resposta: chatReply, atividade: chatLog.length, cancelados: chatCancelled }),
);
await ev(() => window.__diretor.exportQueue.clearFinished());

await page.click('[data-testid=page-editar]');
await ev((p) => window.__diretor.session.load(p, null), beforeDownloads);

// ---------- Cache de render e compositor na placa de vídeo ----------
// Dois vídeos Full HD, um por cima do outro de 1 s a 3 s (picture-in-picture), com um título. Sem os proxies,
// o trecho é pesado: fica laranja na régua, com o aviso Pesado, e o app prepara sozinho.
const fhdA = join(out, 'cache fundo.mp4');
const fhdB = join(out, 'cache janela.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=5', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', fhdA]);
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'smptebars=size=1920x1080:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=550:duration=5', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', fhdB]);
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.settings = { width: 1920, height: 1080, fps: 30 };
  d.session.load(p, null);
  d.proxies.setEnabled(false);
});
await ev((files) => window.__diretor.importPaths(files), [fhdA, fhdB]);
await ev(() => {
  const d = window.__diretor;
  const [, b] = d.session.project.clips.filter((c) => c.kind === 'video');
  d.session.dispatch([
    { op: 'updateClip', clipId: b.id, set: { start: 1, duration: 2 } },
    { op: 'setProperty', clipId: b.id, prop: 'scale', value: 0.4 },
    { op: 'setProperty', clipId: b.id, prop: 'x', value: 520 },
    { op: 'setProperty', clipId: b.id, prop: 'y', value: -260 },
    { op: 'addClip', clip: { kind: 'title', id: 'ttl_cache', text: 'TRECHO PESADO', start: 0, duration: 5 } },
  ]);
  d.session.setSelection({ clipIds: [] });
  d.playback.seek(1.5);
});
await settled();
const cacheRanges = () => ev(() => window.__diretor.renderCache.ranges(window.__diretor.session.view).map((r) => ({ start: r.start, end: r.end, state: r.state, reasons: r.reasons, key: r.key, path: r.path ?? null })));
const heavy0 = await cacheRanges();
const chip0 = await page.textContent('[data-testid=render-chip]').catch(() => null);
await shot('cache-1-pesado');
await ev(() => window.__diretor.proxies.setEnabled(true));
const withProxy = await page
  .waitForFunction(() => window.__diretor.renderCache.ranges(window.__diretor.session.view).every((r) => !r.reasons.includes('2 vídeos ao mesmo tempo')), null, { timeout: 120_000 })
  .then(() => true)
  .catch(() => false);
await ev(() => window.__diretor.proxies.setEnabled(false));
check(
  'trecho pesado: dois vídeos Full HD ao mesmo tempo são detectados e preparados automaticamente (com proxies, não pesam)',
  heavy0.some((r) => r.start === 1 && r.end === 3 && r.reasons.includes('2 vídeos ao mesmo tempo')) && withProxy,
  JSON.stringify({ trechos: heavy0.map((r) => `${r.start}-${r.end} ${r.state} (${r.reasons.join(', ')})`), botao: chip0, comProxy: withProxy }),
);

// A fila automática prepara o trecho como MP4 leve (lado maior 960, com o som do trecho).
const cacheDir = join(out, 'perfil-electron', 'proxies');
const tRender = Date.now();
const rendered = await page
  .waitForFunction(() => !!document.querySelector('[data-testid=cache-ready]'), null, { timeout: 120_000 })
  .then(() => true)
  .catch(() => false);
const renderSecs = (Date.now() - tRender) / 1000;
const ready1 = await cacheRanges();
const cacheFile = ready1[0]?.path ?? '';
const cacheProbe = probeOf(cacheFile);
const cacheDur = /Duration: 00:00:(\d+\.\d+)/.exec(cacheProbe)?.[1];
await shot('cache-2-pronto');
check(
  'trecho pesado preparado sozinho: vira um MP4 leve na pasta dos proxies (960×540, com som, 2 s) e fica verde na régua',
  rendered &&
    ready1[0]?.state === 'ready' &&
    samePath(join(cacheFile, '..'), cacheDir) &&
    /render-[0-9a-f]{32}\.mp4$/.test(cacheFile) &&
    /Video: h264.* 960x540/.test(cacheProbe) &&
    /Audio: aac/.test(cacheProbe) &&
    Math.abs(Number(cacheDur) - 2) < 0.1 &&
    readdirSync(cacheDir).every((f) => !f.includes('.diretor-')),
  JSON.stringify({ segundos: renderSecs.toFixed(1), arquivo: basename(cacheFile), duracao: cacheDur, video: /Video: [^\n]*/.exec(cacheProbe)?.[0]?.slice(0, 80) }),
);

// Tocando, a prévia compõe na placa de vídeo, entra no trecho verde (mostra o arquivo pronto) e sai dele de volta.
await ev(() => window.__diretor.playback.seek(0.4));
await settled();
const usesGl = await ev(() => window.__diretor.previewState.usesGl());
await ev(() => window.__diretor.playback.set({ playing: true }));
const drawnBy = [];
for (let i = 0; i < 40 && (await ev(() => window.__diretor.playback.get().playing)); i++) {
  await page.waitForTimeout(100);
  // Só conta o que foi desenhado tocando (no fim do projeto a prévia para e desenha parada).
  const [tt, by, still] = await ev(() => [window.__diretor.playback.get().time, window.__diretor.previewState.drawnBy, window.__diretor.playback.get().playing]);
  if (still) drawnBy.push(`${tt.toFixed(1)}:${by}`);
  if (i === 14) await shot('cache-3-tocando');
}
await ev(() => window.__diretor.playback.set({ playing: false }));
await settled();
const byAt = (cond) => drawnBy.filter((x) => cond(Number(x.split(':')[0]))).map((x) => x.split(':')[1]);
const live = usesGl ? 'gl' : '2d';
check(
  `tocando: a prévia compõe ${usesGl ? 'na placa de vídeo (WebGL)' : 'no canvas comum (sem WebGL aqui)'} e, no trecho verde, mostra o arquivo renderizado`,
  byAt((t) => t > 1.3 && t < 2.7).filter((b) => b === 'cache').length >= 3 &&
    byAt((t) => t < 0.9).every((b) => b === live || b === 'cache') &&
    byAt((t) => t > 3.3).length > 0 &&
    byAt((t) => t > 3.3).every((b) => b === live || b === 'cache'),
  drawnBy.join(' '),
);

// O compositor da placa desenha o mesmo quadro que o canvas comum (o da exportação).
await ev(() => window.__diretor.playback.seek(1.5));
await settled();
const both = await ev(() => window.__diretor.compareCompositors(0.5));
if (both) {
  const glPng = join(out, 'compositor-placa.png');
  const cpuPng = join(out, 'compositor-canvas.png');
  writeFileSync(glPng, Buffer.from(both.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(both.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  check('compositor na placa de vídeo: o mesmo quadro do canvas comum (vídeos, janela e título)', db > 33, `${db.toFixed(1)} dB · ${both.gpu}`);
} else skip('compositor na placa de vídeo igual ao canvas comum', 'sem WebGL neste sistema');

// Mudou algo do trecho: volta a laranja (e o arquivo antigo não é usado). Desfazer: verde de novo, sem renderizar.
// Se a prévia tropeçou tocando (máquina lenta), o tropeço engorda o trecho e muda a chave: esquece antes de medir.
await ev(() => window.__diretor.renderCache.clearSlow());
await ev(() => {
  const d = window.__diretor;
  const [, b] = d.session.project.clips.filter((c) => c.kind === 'video');
  d.session.dispatch([{ op: 'setProperty', clipId: b.id, prop: 'x', value: 400 }]);
});
const afterEdit = await cacheRanges();
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Control+z');
const afterUndo = await cacheRanges();
check(
  'mudar algo do trecho renderizado volta ele a laranja; desfazer volta a verde sem renderizar de novo',
  afterEdit[0]?.state === 'heavy' && afterEdit[0].key !== ready1[0].key && afterUndo[0]?.state === 'ready' && afterUndo[0].key === ready1[0].key,
  JSON.stringify({ depois: afterEdit.map((r) => r.state), desfeito: afterUndo.map((r) => r.state) }),
);

// Cancelar uma renderização no meio (clicando no andamento): nada fica pela metade na pasta.
await ev(() => {
  const d = window.__diretor;
  const [, b] = d.session.project.clips.filter((c) => c.kind === 'video');
  d.session.dispatch([{ op: 'setProperty', clipId: b.id, prop: 'y', value: 200 }]);
});
const cancelledKey = (await cacheRanges())[0]?.key;
await page.click('[data-testid=render-chip]');
const rendering = await page
  .waitForFunction(() => /Preparando/.test(document.querySelector('[data-testid=render-chip]')?.textContent ?? ''), null, { timeout: 10_000 })
  .then(() => true)
  .catch(() => false);
await page.waitForTimeout(300);
await page.click('[data-testid=render-chip]');
const cancelledClean = await untilMs(
  async () => (await cacheRanges())[0]?.state === 'heavy' && !readdirSync(cacheDir).includes(`render-${cancelledKey}.mp4`),
  15_000,
);
check('cancelar a renderização no meio: o trecho continua laranja e nada fica pela metade na pasta', rendering && cancelledClean, JSON.stringify(readdirSync(cacheDir)));
await ev(() => window.__diretor.proxies.setEnabled(true));
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Tela Áudio (Shift+3): forma de onda, medidor LUFS e mixer ----------
// O projeto do cache: os dois vídeos Full HD com som (330 Hz e 550 Hz), o segundo por cima de 1 s a 3 s.
const waveReady = await page
  .waitForFunction(() => document.querySelectorAll('[data-testid=audio-wave]').length >= 2, null, { timeout: 60_000 })
  .then(() => true)
  .catch(() => false);
const waveDir = join(out, 'perfil-electron', 'audio-cache');
const picos = existsSync(waveDir) ? readdirSync(waveDir).filter((f) => f.endsWith('.picos')) : [];
// 5 s de som: 5 × 48000 / 128 = 1875 pares (mínimo e máximo), com a folga do AAC no fim (um quadro de 1024 amostras ou dois).
// (A pasta tem também as formas de onda dos vídeos das partes anteriores do roteiro.)
const picosOk = picos.filter((f) => Math.abs(readFileSync(join(waveDir, f)).length - 1875 * 2) <= 40).length >= 2;
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Shift+Digit3');
const onAudio = await page
  .waitForSelector('[data-testid=audio-page]', { timeout: 5000 })
  .then(() => true)
  .catch(() => false);
const lufsText = async () => (await page.textContent('[data-testid=lufs-value]').catch(() => '')) ?? '';
const waitLufs = (re) =>
  page
    .waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-testid=lufs-value]')?.textContent ?? ''), re.source, { timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
const lufs0Ok = await waitLufs(/^−\d+,\d LUFS$/);
const lufs0 = await lufsText();
// A forma de onda da faixa Voz tem desenho de verdade (pixels acesos no meio da altura).
const waveInk = await ev(() => {
  const cv = document.querySelector('[data-testid=voice-wave]');
  const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
  let lit = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) lit++;
  return lit / (cv.width * cv.height);
});
await shot('audio-1-tela');
check(
  'tela Áudio (Shift+3): a forma de onda de cada vídeo fica pronta em segundo plano (na faixa Áudio e na faixa Voz) e o medidor mostra o volume do projeto em LUFS',
  waveReady && picosOk && onAudio && lufs0Ok && waveInk > 0.02,
  JSON.stringify({ picos: picos.length, faixaEditar: waveReady, lufs: lufs0, tinta: waveInk.toFixed(3) }),
);

// O fader da voz em −6 dB baixa o som da faixa (~6 dB a menos no medidor); o M silencia; Ctrl+Z volta.
const parseLufs = (t) => Number(t.replace('−', '-').replace(',', '.').replace(' LUFS', ''));
await page.locator('[data-testid=fader-voz]').fill('-6');
await page.locator('[data-testid=fader-voz]').dispatchEvent('pointerup');
const trackGain = await ev(() => window.__diretor.session.project.tracks.find((t) => t.kind === 'video').gainDb);
const lufsHalfOk = await page
  .waitForFunction((before) => {
    const t = document.querySelector('[data-testid=lufs-value]')?.textContent ?? '';
    const v = Number(t.replace('−', '-').replace(',', '.').replace(' LUFS', ''));
    return Number.isFinite(v) && v < before - 4 && v > before - 8;
  }, parseLufs(lufs0), { timeout: 30_000 })
  .then(() => true)
  .catch(() => false);
const lufsHalf = await lufsText();
await page.click('[data-testid=mute-voz]');
const silentOk = await waitLufs(/^sem som$/);
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Control+z');
await page.keyboard.press('Control+z');
const backOk = await waitLufs(new RegExp(`^${lufs0}$`));
check(
  'mixer: o fader da Voz em −6 dB baixa o som da faixa (o medidor cai ~6 dB), o M silencia (“sem som”) e Ctrl+Z volta',
  trackGain === -6 && lufsHalfOk && silentOk && backOk,
  JSON.stringify({ faixa: trackGain, antes: lufs0, menos6: lufsHalf, voltou: await lufsText() }),
);

// Motor de áudio: volume acima de 0 dB (+6 dB no pedaço de baixo) sobe o medidor ~6 dB; o Geral em +6 também.
const firstVideo = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video').id);
await ev((id) => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: id, prop: 'volume', value: 6 }], 'Volume'), firstVideo);
const lufsUpOk = await page
  .waitForFunction((before) => {
    const t = document.querySelector('[data-testid=lufs-value]')?.textContent ?? '';
    const v = Number(t.replace('−', '-').replace(',', '.').replace(' LUFS', ''));
    return Number.isFinite(v) && v > before + 2;
  }, parseLufs(lufs0), { timeout: 30_000 })
  .then(() => true)
  .catch(() => false);
const lufsUp = await lufsText();
await ev(() => window.__diretor.session.undo());
const upBack = await waitLufs(new RegExp(`^${lufs0}$`));
await page.locator('[data-testid=fader-geral]').fill('6');
await page.locator('[data-testid=fader-geral]').dispatchEvent('pointerup');
const masterUpOk = await page
  .waitForFunction((before) => {
    const t = document.querySelector('[data-testid=lufs-value]')?.textContent ?? '';
    const v = Number(t.replace('−', '-').replace(',', '.').replace(' LUFS', ''));
    return Number.isFinite(v) && v > before + 4;
  }, parseLufs(lufs0), { timeout: 30_000 })
  .then(() => true)
  .catch(() => false);
const lufsMaster = await lufsText();
await shot('audio-2-mixer-em-db');
await ev(() => window.__diretor.session.undo());
const masterBack = await waitLufs(new RegExp(`^${lufs0}$`));
check(
  'motor de áudio: volume do pedaço em +6 dB (acima do original) e o Geral em +6 dB sobem o medidor; desfazer volta',
  lufsUpOk && upBack && masterUpOk && masterBack,
  JSON.stringify({ antes: lufs0, pedacoMais6: lufsUp, geralMais6: lufsMaster }),
);

// Tocando, o som sai do motor de áudio (o mesmo mixer da exportação), sem falhas, e o relógio anda com ele.
await ev(() => window.__diretor.playback.seek(0.5));
await page.waitForTimeout(300);
const under0 = await ev(() => window.__diretor.previewState.engine.underruns);
await ev(() => window.__diretor.playback.set({ playing: true }));
await page.waitForTimeout(1500);
const eng = await ev(() => ({ audio: window.__diretor.previewState.audio, t: window.__diretor.playback.get().time, chunks: window.__diretor.previewState.engine.chunks, under: window.__diretor.previewState.engine.underruns }));
await ev(() => window.__diretor.playback.set({ playing: false }));
check(
  'prévia tocando: o som vem do motor de áudio (igual ao MP4), sem pedaço faltando, e a agulha anda junto',
  eng.audio === 'motor' && eng.t > 1.4 && eng.t < 2.6 && eng.chunks > 10 && eng.under - under0 <= 1,
  JSON.stringify({ ...eng, under0 }),
);

// Na tela Áudio a prévia fica escondida e não desenha (nem tocando, nem clicando na onda); e o som é agendado com folga:
// com a janela presa por 0,6 s (um quadro muito pesado, como dezenas de camadas 3D), ele não pula (com 300 ms, pulava).
await ev(() => window.__diretor.playback.seek(0.5));
await page.waitForTimeout(300);
const held0 = await ev(() => ({ under: window.__diretor.previewState.engine.underruns, draws: window.__diretor.previewState.draws }));
await ev(() => window.__diretor.playback.set({ playing: true }));
await page.waitForTimeout(400);
await ev(() => {
  const t = performance.now();
  while (performance.now() - t < 600);
});
await page.waitForTimeout(500);
const held = await ev(() => ({ audio: window.__diretor.previewState.audio, t: window.__diretor.playback.get().time, under: window.__diretor.previewState.engine.underruns, draws: window.__diretor.previewState.draws, page: window.__diretor.pages.get() }));
await ev(() => window.__diretor.playback.set({ playing: false }));
await ev(() => window.__diretor.playback.seek(1));
await page.waitForTimeout(300);
const heldDraws = await ev(() => window.__diretor.previewState.draws);
check(
  'tela Áudio tocando: a prévia escondida não desenha, e com a janela presa por 0,6 s o som não pula',
  held.page === 'audio' && held.audio === 'motor' && held.t > 1.2 && held.under === held0.under && held.draws === held0.draws && heldDraws === held0.draws,
  JSON.stringify({ ...held, under0: held0.under, draws0: held0.draws, drawsParado: heldDraws }),
);

// Voz recomendada: um clique liga a cadeia; o som de cada vídeo é processado em segundo plano e a prévia passa a tocá-lo.
await page.click('[data-testid=voice-toggle]');
const voiceOn = await ev(() => window.__diretor.session.project.audio.voice.on);
const fxReady = await page
  .waitForFunction(() => {
    const d = window.__diretor;
    d.previewState.engine.ready(d.session.view);
    return !d.previewState.engine.fxPending(d.session.view);
  }, null, { timeout: 60_000, polling: 300 })
  .then(() => true)
  .catch(() => false);
const fxFiles = existsSync(waveDir) ? readdirSync(waveDir).filter((f) => /^[0-9a-f]{24}-[0-9a-f]{8}(\.b\d+-\d+)?\.pcm$/.test(f)) : [];
const lufsVoiceOk = await page
  .waitForFunction((before) => {
    const t = document.querySelector('[data-testid=lufs-value]')?.textContent ?? '';
    return /LUFS$/.test(t) && t !== before;
  }, lufs0, { timeout: 30_000 })
  .then(() => true)
  .catch(() => false);
const lufsVoice = await lufsText();
await shot('audio-3-voz-recomendada');
await page.selectOption('[data-testid=voice-denoise]', 'forte');
const denoise = await ev(() => window.__diretor.session.project.audio.voice.denoise);
await ev(() => window.__diretor.session.undo());
await ev(() => window.__diretor.session.undo());
const voiceOff = await ev(() => !window.__diretor.session.project.audio.voice.on);
check(
  'Voz recomendada: um clique liga, o som dos vídeos é processado em segundo plano (arquivo no cache), a prévia e o medidor passam a usá-lo, Tirar ruído troca para Forte e Ctrl+Z desliga',
  voiceOn && fxReady && fxFiles.length >= 2 && lufsVoiceOk && denoise === 'forte' && voiceOff,
  JSON.stringify({ processados: fxFiles.length, antes: lufs0, comVoz: lufsVoice, denoise }),
);

// Cortar respirações: um vídeo de fala sintética (vogais, respirações e uma pausa longa) num projeto novo.
const speechWav = join(out, 'fala sintetica.wav');
{
  const SR = 48000;
  let seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 0xffffffff) * 2 - 1;
  const parts = [];
  for (let k = 0; k < 3; k++) parts.push(['fala', 1.2], ['silencio', 0.06], ['resp', 0.35], ['silencio', 0.06], ['fala', 1.0], ['silencio', 0.8]);
  parts.push(['fala', 1.0]);
  const total = parts.reduce((a, p) => a + p[1], 0);
  const n = Math.round(total * SR);
  const pcm = Buffer.alloc(44 + n * 2);
  let at = 0;
  let lp = 0;
  let lp2 = 0;
  for (const [kind, dur] of parts) {
    const m = Math.round(dur * SR);
    for (let i = 0; i < m; i++) {
      const t = (at + i) / SR;
      let v = 0.0005 * rnd();
      if (kind === 'fala') v += 0.25 * (Math.sin(2 * Math.PI * 140 * t) + 0.5 * Math.sin(2 * Math.PI * 280 * t) + 0.3 * Math.sin(2 * Math.PI * 420 * t) + 0.2 * Math.sin(2 * Math.PI * 700 * t)) * Math.min(1, i / 480, (m - i) / 480);
      if (kind === 'resp') {
        lp += 0.25 * (rnd() - lp);
        lp2 += 0.02 * (lp - lp2);
        v += 0.04 * (lp - lp2) * Math.sin((Math.PI * i) / m);
      }
      pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + (at + i) * 2);
    }
    at += m;
  }
  pcm.write('RIFF', 0);
  pcm.writeUInt32LE(36 + n * 2, 4);
  pcm.write('WAVEfmt ', 8);
  pcm.writeUInt32LE(16, 16);
  pcm.writeUInt16LE(1, 20);
  pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(SR, 24);
  pcm.writeUInt32LE(SR * 2, 28);
  pcm.writeUInt16LE(2, 32);
  pcm.writeUInt16LE(16, 34);
  pcm.write('data', 36);
  pcm.writeUInt32LE(n * 2, 40);
  writeFileSync(speechWav, pcm);
}
const speechMp4 = join(out, 'fala sintetica.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=12', '-i', speechWav, '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', speechMp4]);
const audioProjectBefore = await ev(() => structuredClone(window.__diretor.session.project));
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.settings = { width: 640, height: 360, fps: 30 };
  d.session.load(p, null);
});
await ev((f) => window.__diretor.importPaths([f]), speechMp4);
const durBefore = await ev(() => Math.max(...window.__diretor.session.project.clips.map((c) => c.start + c.duration)));
await page.click('[data-testid=breath-toggle]');
const marksOk = await page
  .waitForFunction(() => document.querySelectorAll('[data-testid=breath-mark]').length >= 5, null, { timeout: 60_000 })
  .then(() => true)
  .catch(() => false);
const summary0 = (await page.textContent('[data-testid=breath-summary]').catch(() => '')) ?? '';
await page.click('[data-testid=breath-next]');
await page.click('[data-testid=breath-keep]');
const summary1 = (await page.textContent('[data-testid=breath-summary]').catch(() => '')) ?? '';
await page.click('[data-testid=breath-cut]');
const seamShown = await page.isVisible('[data-testid=seam-preview]');
await shot('audio-4-cortar-respiracoes');
await page.click('[data-testid=breath-apply]');
const durAfter = await ev(() => Math.max(...window.__diretor.session.project.clips.map((c) => c.start + c.duration)));
const piecesAfter = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'video').length);
// No MP4, as emendas não deixam silêncio de pausa: nenhum trecho de 0,3 s abaixo de −40 dB.
const breathOut = join(out, 'sem respiracoes.mp4');
const breathExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), breathOut);
const breathSil = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', breathOut, '-af', 'silencedetect=n=-40dB:d=0.3', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
check(
  'cortar respirações: acha as respirações (azul) e as pausas (cinza) na faixa Voz, Manter tira uma da conta, a emenda aparece antes e depois, e cortar as marcadas encurta o vídeo sem deixar pausa no MP4',
  marksOk && /3 respirações · 3 pausas/.test(summary0) && /3 respirações · 2 pausas/.test(summary1) && seamShown && durBefore - durAfter > 2.5 && piecesAfter === 7 && breathExp.ok && !/silence_start/.test(breathSil),
  JSON.stringify({ antes: summary0, manter1: summary1, duracao: [durBefore.toFixed(2), durAfter.toFixed(2)], pedacos: piecesAfter }),
);
// Zigue-zague: desfaz o corte e corta de novo com a fala seguinte encavalada no fim da anterior (linhas 0 e 1 alternando).
await ev(() => window.__diretor.session.undo());
await page.waitForFunction(() => document.querySelectorAll('[data-testid=breath-mark]').length >= 5, null, { timeout: 30_000 }).catch(() => {});
await page.click('[data-testid=breath-zigzag]');
const zigShown = await page.waitForSelector('[data-testid=seam-zigzag]', { timeout: 10_000 }).then(() => true).catch(() => false);
await shot('audio-4b-zigue-zague');
await page.click('[data-testid=breath-apply]');
const zig = await ev(() => {
  const v = window.__diretor.session.project.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start);
  return {
    rows: v.map((c) => c.row ?? 0),
    end: Math.max(...v.map((c) => c.start + c.duration)),
    over: v.slice(1).filter((c, i) => v[i].start + v[i].duration > c.start + 0.03).length,
  };
});
const zigOut = join(out, 'zigue-zague.mp4');
const zigExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), zigOut);
const zigSil = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', zigOut, '-af', 'silencedetect=n=-40dB:d=0.3', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
check(
  'respiração em zigue-zague: a prévia da emenda mostra as duas falas encavaladas; cortar deixa os pedaços alternando entre as linhas 0 e 1, cada um entrando por cima do fim do anterior, um tiquinho mais curto que o corte normal, e o MP4 sai sem pausa',
  zigShown && zig.rows.join('') === '0101010' && zig.over === 6 && zig.end < durAfter - 0.2 && zig.end > durAfter - 0.6 && zigExp.ok && !/silence_start/.test(zigSil),
  JSON.stringify({ ...zig, normal: durAfter }),
);
if (await page.isVisible('[data-testid=breath-zigzag]')) await page.click('[data-testid=breath-zigzag]');
await page.click('[data-testid=breath-toggle]');

// Faixa Música: importar um mp3 (só som) cai na faixa Música; ela abaixa sozinha na fala, na prévia e no MP4.
const musicMp3 = join(out, 'musica de fundo.mp3');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=20', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '192k', musicMp3]);
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  d.session.load(p, null);
});
await ev((f) => window.__diretor.importPaths([f]), speechMp4);
await ev((f) => window.__diretor.importPaths([f]), musicMp3);
const musicState = await ev(() => {
  const p = window.__diretor.session.project;
  const a = p.clips.find((c) => c.kind === 'audio');
  return { kind: a?.kind, track: p.tracks.find((t) => t.id === a?.trackId)?.kind, start: a?.start, width: p.media.find((m) => m.id === a?.mediaId)?.width, gain: p.tracks.find((t) => t.kind === 'audio')?.gainDb };
});
const duckShown = await page
  .waitForFunction(() => document.querySelectorAll('[data-testid=duck-zone]').length >= 1 && document.querySelector('[data-testid=strip-musica]'), null, { timeout: 60_000 })
  .then(() => true)
  .catch(() => false);
await page.waitForFunction(() => !document.querySelector('.voice-head .hint'), null, { timeout: 30_000 }).catch(() => {});
await page.waitForTimeout(300);
await shot('audio-5-musica');
// Música no volume da voz (0 dB) e a voz quase muda: o que se mede no MP4 é só a música.
await ev(() => {
  const d = window.__diretor;
  const p = d.session.project;
  const music = p.tracks.find((t) => t.kind === 'audio');
  const voice = p.tracks.find((t) => t.kind === 'video');
  d.session.dispatch([
    { op: 'updateTrack', trackId: music.id, set: { gainDb: 0 } },
    { op: 'updateTrack', trackId: voice.id, set: { gainDb: -59.5 } },
  ], 'teste');
});
const musicOut = join(out, 'musica abaixando.mp4');
const musicExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), musicOut);
const rmsAt = (a, b) => {
  const e = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', musicOut, '-af', `atrim=start=${a}:end=${b},astats=measure_overall=RMS_level:measure_perchannel=none`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return Number(/RMS level dB:\s*(-?[\d.]+)/.exec(e)?.[1] ?? NaN);
};
// Fala de 0 a 1,2 s; a voz acaba em 12 s e a música segue até 20 s.
const duckedDb = rmsAt(0.3, 1.0);
const fullDb = rmsAt(14, 16);
check(
  'faixa Música: mp3 importado vai para a faixa Música, a tela Áudio mostra a música e onde ela abaixa, e no MP4 ela fica 12 dB mais baixa durante a fala',
  musicState.kind === 'audio' && musicState.track === 'audio' && musicState.width === 0 && duckShown && musicExp.ok && Math.abs(fullDb - duckedDb - 12) < 1.5,
  JSON.stringify({ ...musicState, duckShown, naFala: duckedDb, semFala: fullDb }),
);
// Mídia com vídeo e música: as abas Tudo, Vídeos, Áudios e Imagens separam os arquivos.
{
  const pageBefore = await ev(() => window.__diretor.pages.get());
  const tabBefore = await ev(() => document.querySelector('.editor-library .tabs .tab.active')?.getAttribute('data-testid'));
  await ev(() => window.__diretor.pages.set('editar'));
  await page.waitForSelector('[data-testid=tab-media]');
  await page.click('[data-testid=tab-media]');
  await page.waitForSelector('[data-testid=media-kind-audio]');
  const cards = () => ev(() => ({
    video: document.querySelectorAll('.editor-library [data-testid=media-video]').length,
    music: document.querySelectorAll('.editor-library [data-testid=media-music]').length,
  }));
  const kinds = await ev(() => [...document.querySelectorAll('.editor-library .media-kinds button')].map((b) => `${b.getAttribute('aria-label')}${b.disabled ? ' off' : ''}`));
  const all = await cards();
  await page.click('.editor-library [data-testid=media-kind-audio]');
  await page.waitForFunction(() => !document.querySelector('.editor-library [data-testid=media-video]'));
  const onlyAudio = await cards();
  await page.click('.editor-library [data-testid=media-kind-video]');
  await page.waitForFunction(() => !document.querySelector('.editor-library [data-testid=media-music]'));
  const onlyVideo = await cards();
  await page.click('.editor-library [data-testid=media-kind-all]');
  check(
    'Mídia separada por tipo: Tudo, Vídeos, Áudios e Imagens, com a contagem de cada um',
    kinds.join() === 'Tudo: 2,Vídeos: 1,Áudios: 1,Imagens: 0 off' && all.video === 1 && all.music === 1 && onlyAudio.video === 0 && onlyAudio.music === 1 && onlyVideo.video === 1 && onlyVideo.music === 0,
    JSON.stringify({ kinds, all, onlyAudio, onlyVideo }),
  );
  if (tabBefore && tabBefore !== 'tab-media') await page.click(`[data-testid=${tabBefore}]`);
  await ev((pg) => window.__diretor.pages.set(pg), pageBefore);
}
// Mídia como biblioteca: o "Adicionar mídia" põe o arquivo só na Mídia; a lista rola até ele (mesmo com o filtro
// Vídeos ligado) e ele brilha. O + do cartão de áudio põe o som na faixa Música e a linha do tempo rola até ele.
{
  const pageBefore = await ev(() => window.__diretor.pages.get());
  const tabBefore = await ev(() => document.querySelector('.editor-library .tabs .tab.active')?.getAttribute('data-testid'));
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    const video = p.media.find((m) => m.width > 0);
    for (let i = 0; i < 8; i++) p.media.push({ ...video, id: `med_lista_${i}`, name: `outro vídeo ${i}.mp4` });
    d.session.load(p, null);
    d.pages.set('editar');
  });
  await page.waitForSelector('[data-testid=tab-media]');
  await page.click('[data-testid=tab-media]');
  await page.waitForFunction(() => document.querySelectorAll('.editor-library [data-testid=media-video]').length === 9);
  await page.click('.editor-library [data-testid=media-kind-video]');
  await page.waitForFunction(() => !document.querySelector('.editor-library [data-testid=media-music]'));
  const loadedQuiet = await ev(() => ({ top: document.querySelector('.editor-library .scroll').scrollTop, lit: document.querySelectorAll('.editor-library .just-added').length }));
  const newMp3 = join(out, 'trilha nova.mp3');
  writeFileSync(newMp3, readFileSync(musicMp3));
  await app.evaluate(({ dialog }, file) => {
    const open = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = open;
      return { canceled: false, filePaths: [file] };
    };
  }, newMp3);
  const clipsBefore = await ev(() => window.__diretor.session.project.clips.length);
  await page.click('.editor-library [data-testid=media-import]');
  await page.waitForFunction(() => window.__diretor.session.project.media.some((m) => m.name === 'trilha nova.mp3'));
  const newId = await ev(() => window.__diretor.session.project.media.find((m) => m.name === 'trilha nova.mp3').id);
  await page.waitForSelector(`.editor-library [data-media-id="${newId}"].just-added`);
  await page.waitForTimeout(900); // a rolagem desliza
  const listState = await ev((id) => {
    const box = document.querySelector('.editor-library .scroll');
    const b = box.getBoundingClientRect();
    const r = document.querySelector(`.editor-library [data-media-id="${id}"]`).getBoundingClientRect();
    return {
      visible: r.top >= b.top - 1 && r.bottom <= b.bottom + 1,
      scrolled: Math.round(box.scrollTop),
      clips: window.__diretor.session.project.clips.length,
      filter: document.querySelector('.editor-library .media-kinds .chip-btn.on')?.getAttribute('data-testid'),
      plus: !!document.querySelector(`.editor-library [data-media-id="${id}"] [data-testid=media-add-to-timeline]`),
    };
  }, newId);
  check(
    'Adicionar mídia: o áudio fica só na Mídia; a lista (com o filtro Vídeos ligado) volta para Tudo, rola até ele e ele brilha; o cartão tem o +',
    loadedQuiet.top === 0 && loadedQuiet.lit === 0 && listState.visible && listState.scrolled > 0 && listState.clips === clipsBefore && listState.filter === 'media-kind-all' && listState.plus,
    JSON.stringify({ loadedQuiet, ...listState, clipsBefore }),
  );
  await shot('midia-1-audio-novo-a-vista');
  // Linha do tempo baixa, rolada para cima: a faixa Música (a última) fica escondida embaixo.
  await ev(() => {
    const body = document.querySelector('.timeline .tl-body');
    body.style.maxHeight = '120px';
    body.scrollTop = 0;
  });
  await page.click(`.editor-library [data-media-id="${newId}"] [data-testid=media-add-to-timeline]`, { clickCount: 2 });
  await page.waitForFunction((id) => window.__diretor.session.project.clips.some((c) => c.mediaId === id), newId);
  await page.waitForTimeout(900);
  const added = await ev((id) => {
    const p = window.__diretor.session.project;
    const mine = p.clips.filter((x) => x.mediaId === id);
    const c = mine[0];
    const before = p.clips.filter((x) => x.kind === 'audio' && x.mediaId !== id && p.tracks.find((t) => t.id === x.trackId)?.kind === 'audio');
    const body = document.querySelector('.timeline .tl-body');
    const b = body.getBoundingClientRect();
    const r = document.querySelector(`.timeline .clip[data-clip="${c.id}"]`)?.getBoundingClientRect();
    return {
      copies: mine.length,
      track: p.tracks.find((t) => t.id === c.trackId)?.kind,
      start: c.start,
      after: Math.max(0, ...before.map((x) => x.start + x.duration)),
      scrolled: Math.round(body.scrollTop),
      visible: !!r && r.top >= b.top - 1 && r.bottom <= b.bottom + 1,
      page: window.__diretor.pages.get(),
    };
  }, newId);
  await shot('midia-2-mais-na-faixa-musica');
  await ev(() => {
    document.querySelector('.timeline .tl-body').style.maxHeight = '';
  });
  check(
    '+ no cartão de áudio (mesmo com clique duplo): uma cópia só, na faixa Música depois da última música, e a linha do tempo rola até ela',
    added.copies === 1 && added.track === 'audio' && Math.abs(added.start - added.after) < 0.01 && added.scrolled > 0 && added.visible && added.page === 'editar',
    JSON.stringify(added),
  );
  if (tabBefore && tabBefore !== 'tab-media') await page.click(`[data-testid=${tabBefore}]`);
  await ev((pg) => window.__diretor.pages.set(pg), pageBefore);
}
await ev((p) => window.__diretor.session.load(p, null), audioProjectBefore);
await page.waitForTimeout(300);

// Espaço toca e para na tela Áudio; clicar na faixa Voz move a agulha.
await ev(() => window.__diretor.playback.seek(0));
await page.keyboard.press('Space');
await page.waitForTimeout(700);
const playingAudio = await ev(() => ({ playing: window.__diretor.playback.get().playing, t: window.__diretor.playback.get().time }));
await page.keyboard.press('Space');
const box = await page.locator('.voice-inner').boundingBox();
await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
const clicked = await ev(() => window.__diretor.playback.get().time);
check(
  'na tela Áudio, Espaço toca e para, e clicar na faixa Voz leva a agulha ao ponto',
  playingAudio.playing && playingAudio.t > 0.2 && Math.abs(clicked - 2.5) < 0.3,
  JSON.stringify({ tocando: playingAudio, clique: clicked.toFixed(2) }),
);

// O clique selecionou o pedaço: a linha amarela do volume aparece por cima da onda. Arrastar a linha
// para baixo abaixa o volume do pedaço todo; clique duplo nela põe um ponto.
await page.waitForSelector('[data-testid=volume-line]', { timeout: 3000 });
const volClipId = await ev(() => window.__diretor.session.selection.clipIds[0]);
const volOf = (id) => ev((cid) => {
  const c = window.__diretor.session.project.clips.find((x) => x.id === cid);
  return { value: c.props.volume?.value ?? 0, kfs: c.props.volume?.keyframes.length ?? 0 };
}, id);
const vol0 = await volOf(volClipId);
// Quanto da onda está aceso embaixo da linha (só no pedaço escolhido): a altura da onda acompanha o volume.
const laneInk = () =>
  ev(() => {
    const cv = document.querySelector('[data-testid=voice-wave]');
    const r = cv.getBoundingClientRect();
    const l = document.querySelector('[data-testid=volume-line]').getBoundingClientRect();
    const k = cv.width / r.width;
    const x0 = Math.max(0, Math.round((l.left - r.left) * k));
    const x1 = Math.min(cv.width, Math.round((l.right - r.left) * k));
    if (x1 <= x0) return 0;
    const d = cv.getContext('2d').getImageData(x0, 0, x1 - x0, cv.height).data;
    let lit = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) lit++;
    return lit / ((x1 - x0) * cv.height);
  });
const ink0 = await laneInk();
const vbox = await page.locator('[data-testid=volume-line]').boundingBox();
const lineY = (v) => vbox.y + ((12 - v) / 72) * vbox.height;
const needle0 = await ev(() => window.__diretor.playback.get().time);
await page.mouse.move(vbox.x + vbox.width * 0.3, lineY(vol0.value));
await page.mouse.down();
await page.mouse.move(vbox.x + vbox.width * 0.3, lineY(vol0.value) + vbox.height / 12, { steps: 4 });
await page.waitForTimeout(100);
// Ainda com o botão apertado: a onda já encolheu (antes de gravar), e a agulha não andou junto.
const inkDrag = await laneInk();
const needleDrag = await ev(() => window.__diretor.playback.get().time);
await page.mouse.up();
await page.waitForTimeout(100);
const inkUp = await laneInk();
const vol1 = await volOf(volClipId);
check(
  'tela Áudio: ao arrastar a linha do volume para baixo, a onda do pedaço encolhe junto (−6 dB ≈ metade da altura), já durante o arraste, e a agulha fica onde estava',
  ink0 > 0.02 && inkDrag < ink0 * 0.8 && inkUp < ink0 * 0.8 && Math.abs(needleDrag - needle0) < 0.01,
  JSON.stringify({ antes: ink0.toFixed(3), arrastando: inkDrag.toFixed(3), solto: inkUp.toFixed(3), agulha: [needle0, needleDrag] }),
);
// O medidor de volume em cima pode mudar de altura depois da edição: mede a linha de novo.
const vbox2 = await page.locator('[data-testid=volume-line]').boundingBox();
await page.mouse.dblclick(vbox2.x + vbox2.width * 0.5, vbox2.y + ((12 - vol1.value) / 72) * vbox2.height);
const vol2 = await volOf(volClipId);
check(
  'tela Áudio: arrastar a linha do volume para baixo abaixa o pedaço (−6 dB) e clique duplo nela põe um ponto de volume',
  Math.abs(vol1.value - Math.max(-60, vol0.value - 6)) < 0.6 && vol1.kfs === 0 && vol2.kfs === 1,
  JSON.stringify({ antes: vol0, arrastado: vol1, comPonto: vol2 }),
);

// Volume do pedaço, junto do mixer: a barrinha e a linha amarela são o mesmo volume. Arrastar a linha move a
// barrinha e o número ao vivo (o fader Voz, de todos os vídeos, fica parado); mexer na barrinha move a linha e
// encolhe a onda ao vivo, e só grava ao soltar.
await ev((p) => window.__diretor.session.load(p, null), audioProjectBefore);
await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), volClipId);
const pieceBlock = await page
  .waitForSelector('[data-testid=piece-volume-block]', { timeout: 3000 })
  .then(() => true)
  .catch(() => false);
await page.waitForSelector('[data-testid=volume-line]', { timeout: 3000 });
const pieceVal = () => page.textContent('[data-testid=piece-volume-value]').catch(() => '');
const pieceRange = () => ev(() => Number(document.querySelector('[data-testid=piece-volume-range]')?.value));
const voiceTrackDb = () => ev(() => window.__diretor.session.project.tracks.find((t) => t.kind === 'video').gainDb ?? 0);
const voiceFader0 = await page.textContent('[data-testid=value-voz]');
const pv0 = await pieceVal();
const vb3 = await page.locator('[data-testid=volume-line]').boundingBox();
const ly3 = vb3.y + ((12 - (await volOf(volClipId)).value) / 72) * vb3.height;
await page.mouse.move(vb3.x + vb3.width * 0.4, ly3);
await page.mouse.down();
await page.mouse.move(vb3.x + vb3.width * 0.4, ly3 + vb3.height / 6, { steps: 4 });
await page.waitForTimeout(120);
const pvDrag = await pieceVal();
const prDrag = await pieceRange();
const faderDrag = await page.textContent('[data-testid=value-voz]');
await shot('volume-2-audio-linha-e-barrinha');
await page.mouse.up();
await page.waitForTimeout(120);
const pvUp = await pieceVal();
const afterLine = await volOf(volClipId);
check(
  'tela Áudio: com um pedaço escolhido, o Volume do pedaço fica junto do mixer; arrastar a linha amarela move a barrinha e o número ao vivo, e o fader Voz fica parado',
  pieceBlock && pv0 === '0,0 dB' && pvDrag === '−12,0 dB' && prDrag === -12 && pvUp === '−12,0 dB' && Math.abs(afterLine.value + 12) < 0.01 && faderDrag === voiceFader0 && (await voiceTrackDb()) === 0,
  JSON.stringify({ bloco: pieceBlock, antes: pv0, arrastando: [pvDrag, prDrag], solto: pvUp, gravado: afterLine, voz: [voiceFader0, faderDrag] }),
);
const lineTopY = () =>
  ev(() => {
    const d = document.querySelector('[data-testid=volume-path]')?.getAttribute('d') ?? '';
    return Number(/^M[\d.]+,([\d.]+)/.exec(d)?.[1] ?? NaN);
  });
const inkB0 = await laneInk();
await page.locator('[data-testid=piece-volume-range]').fill('-30');
await page.waitForTimeout(120);
const inkB1 = await laneInk();
const lineB1 = await lineTopY();
const storedB1 = await volOf(volClipId);
await page.locator('[data-testid=piece-volume-range]').dispatchEvent('pointerup');
await page.waitForTimeout(120);
const storedB2 = await volOf(volClipId);
const lineB2 = await lineTopY();
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Control+z');
await page.waitForTimeout(120);
const undoB = await volOf(volClipId);
check(
  'tela Áudio: mexer na barrinha do Volume do pedaço move a linha amarela e encolhe a onda já durante o arraste; ao soltar grava (−30 dB) e Ctrl+Z volta num passo só',
  // A medida pega também o outro vídeo, que fica por cima de 1 s a 3 s com o volume cheio: a onda não some toda.
  inkB1 < inkB0 * 0.85 &&
    Math.abs(lineB1 - (42 / 72) * vb3.height) < 2 &&
    Math.abs(lineB2 - lineB1) < 0.5 &&
    Math.abs(storedB1.value + 12) < 0.01 &&
    Math.abs(storedB2.value + 30) < 0.01 &&
    storedB2.kfs === 0 &&
    Math.abs(undoB.value + 12) < 0.01,
  JSON.stringify({ onda: [inkB0.toFixed(3), inkB1.toFixed(3)], linha: [lineB1, lineB2, ((42 / 72) * vb3.height).toFixed(1)], gravado: [storedB1.value, storedB2.value, undoB.value] }),
);
await ev((p) => window.__diretor.session.load(p, null), audioProjectBefore);
await page.waitForTimeout(200);
await page.click('[data-testid=page-editar]');
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Volume do pedaço em Propriedades (tela Editar) ----------
// A barrinha de Volume na parte Som: arrastar encolhe a onda da faixa Áudio na hora; soltar grava (um passo no
// Ctrl+Z). O ◆ põe pontos e, com pontos, a barrinha mostra e muda o valor no tempo da agulha. O Volume saiu
// da Animação à mão (não repete).
const edClip = await ev((id) => {
  const d = window.__diretor;
  const c = d.session.project.clips.find((x) => x.id === id);
  d.session.setSelection({ clipIds: [id] });
  d.playback.seek(c.start + 0.2);
  return { start: c.start, duration: c.duration };
}, volClipId);
const edOk = await page
  .waitForSelector('[data-testid=clip-volume-range]', { timeout: 5000 })
  .then(() => true)
  .catch(() => false);
await page.waitForTimeout(200);
const edWaveInk = () =>
  ev((id) => {
    const cv = document.querySelector(`[data-testid=audio-wave][data-wave-clip="${id}"] canvas`);
    if (!cv) return -1;
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let lit = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) lit++;
    return lit / (cv.width * cv.height);
  }, volClipId);
const edVal = () => page.textContent('[data-testid=clip-volume-value]').catch(() => '');
const noVolumeInAnim = await ev(() => ![...document.querySelectorAll('.prop-row label')].some((l) => l.textContent === 'Volume'));
const edInk0 = await edWaveInk();
const edVal0 = await edVal();
await page.locator('[data-testid=clip-volume-range]').fill('-20');
await page.waitForTimeout(150);
const edInkLive = await edWaveInk();
const edValLive = await edVal();
const edStoredLive = await volOf(volClipId);
await page.locator('[data-testid=clip-volume-range]').dispatchEvent('pointerup');
await page.waitForTimeout(150);
const edStored = await volOf(volClipId);
const edInkUp = await edWaveInk();
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Control+z');
await page.waitForTimeout(150);
const edUndo = await volOf(volClipId);
check(
  'Propriedades (tela Editar): a barrinha de Volume do pedaço encolhe a onda do som dentro do clipe já durante o arraste, grava ao soltar (−20 dB) e Ctrl+Z volta num passo só; o Volume saiu da Animação à mão',
  edOk && noVolumeInAnim && edVal0 === '0,0 dB' && edValLive === '−20,0 dB' && edStoredLive.value === 0 && edInk0 > 0.05 && edInkLive >= 0 && edInkLive < edInk0 * 0.5 && Math.abs(edStored.value + 20) < 0.01 && edInkUp < edInk0 * 0.5 && edUndo.value === 0,
  JSON.stringify({ barrinha: edOk, foraDaAnimacao: noVolumeInAnim, valores: [edVal0, edValLive], onda: [edInk0.toFixed(3), edInkLive.toFixed(3), edInkUp.toFixed(3)], gravado: [edStoredLive.value, edStored.value, edUndo.value] }),
);
// Pontos: o ◆ no começo (0 dB) e a barrinha em −24 dB perto do fim criam dois pontos; no meio, a barrinha mostra
// −12 dB (linha reta entre eles) e mexer nela cria um ponto ali. Clique duplo volta o ponto a 0 dB.
const kfEnd = Math.round((edClip.duration - 0.5) * 100) / 100;
await ev((t) => window.__diretor.playback.seek(t), edClip.start);
await page.waitForTimeout(100);
await page.click('[data-testid=clip-volume-kf]');
await ev((t) => window.__diretor.playback.seek(t), edClip.start + kfEnd);
await page.waitForTimeout(100);
await page.locator('[data-testid=clip-volume-range]').fill('-24');
await page.locator('[data-testid=clip-volume-range]').dispatchEvent('pointerup');
await page.waitForTimeout(100);
const kfTwo = await volOf(volClipId);
await ev((t) => window.__diretor.playback.seek(t), edClip.start + kfEnd / 2);
await page.waitForTimeout(150);
const midVal = await edVal();
const midHas = await ev(() => document.querySelector('[data-testid=clip-volume-kf]')?.classList.contains('has'));
await page.locator('[data-testid=clip-volume-range]').fill('-30');
await page.locator('[data-testid=clip-volume-range]').dispatchEvent('pointerup');
await page.waitForTimeout(100);
const kfThree = await ev((id) => window.__diretor.session.project.clips.find((x) => x.id === id).props.volume.keyframes.map((k) => [k.t, k.v]), volClipId);
await shot('volume-1-propriedades-com-pontos');
await page.dblclick('[data-testid=clip-volume-range]');
await page.waitForTimeout(150);
const midAfterDbl = await ev(
  ({ id, t }) => window.__diretor.session.project.clips.find((x) => x.id === id).props.volume.keyframes.find((k) => Math.abs(k.t - t) < 0.01)?.v,
  { id: volClipId, t: kfEnd / 2 },
);
check(
  'Propriedades: o ◆ do Volume põe pontos; com pontos, a barrinha mostra o valor no tempo da agulha (−12 dB no meio) e cria um ponto ali; clique duplo volta a 0 dB',
  kfTwo.kfs === 2 &&
    midVal === '−12,0 dB' &&
    midHas === false &&
    kfThree.length === 3 &&
    Math.abs(kfThree[1][1] + 30) < 0.01 &&
    Math.abs(kfThree[2][1] + 24) < 0.01 &&
    midAfterDbl === 0 &&
    (await edVal()) === '0,0 dB',
  JSON.stringify({ dois: kfTwo, meio: midVal, pontoNoMeio: midHas, tres: kfThree, duplo: midAfterDbl }),
);

// ---------- Separar áudio (botão direito no vídeo) ----------
// O som do vídeo fica dentro do clipe; Separar áudio cria a faixa Áudio com o som dele, que se edita sozinho.
await ev((p) => window.__diretor.session.load(p, null), audioProjectBefore);
await page.waitForTimeout(200);
const detVid = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video').id);
await page.click(`.lane[data-lane=video] [data-clip="${detVid}"]`, { button: 'right', position: { x: 30, y: 10 } });
const menuDetach = await page
  .waitForSelector('[data-testid=clip-menu-detach]', { timeout: 5000 })
  .then(() => true)
  .catch(() => false);
// O menu inteiro cabe na janela (com o clipe embaixo na tela, ele sobe), até o último item.
const clipMenuFits = await ev(() => {
  const r = document.querySelector('[data-testid=clip-menu]')?.getBoundingClientRect();
  const last = [...document.querySelectorAll('[data-testid=clip-menu] button')].at(-1)?.getBoundingClientRect();
  return !!r && !!last && r.top >= 0 && r.bottom <= window.innerHeight && last.bottom <= window.innerHeight;
});
check('o menu do botão direito no clipe cabe inteiro na janela', clipMenuFits);
if (menuDetach) await page.click('[data-testid=clip-menu-detach]');
const voiceLaneOk = await page
  .waitForSelector('.lane[data-lane=voice] .clip.voice-audio', { timeout: 5000 })
  .then(() => true)
  .catch(() => false);
const det = await ev((id) => {
  const d = window.__diretor;
  const p = d.session.project;
  const v = p.clips.find((c) => c.id === id);
  const a = p.clips.find((c) => c.kind === 'audio' && p.tracks.find((t) => t.id === c.trackId)?.kind === 'voice');
  return { muted: v.muted, detached: v.detachedAudio === true, audio: a ? [a.start === v.start, a.duration === v.duration, a.in === v.in, a.mediaId === v.mediaId] : null, sel: d.session.selection.clipIds, audioId: a?.id };
}, detVid);
const voiceWaveOk = await page
  .waitForSelector('.lane[data-lane=voice] [data-testid=voice-audio-wave] canvas', { timeout: 30_000 })
  .then(() => true)
  .catch(() => false);
// A faixa nova aparece inteira (a linha do tempo rola até ela, em vez de ela ficar escondida embaixo).
const voiceInView = await page
  .waitForFunction(
    () => {
      const l = document.querySelector('.lane[data-lane=voice]')?.getBoundingClientRect();
      const b = document.querySelector('.tl-body')?.getBoundingClientRect();
      return !!l && !!b && l.top >= b.top - 1 && l.bottom <= b.bottom + 1;
    },
    null,
    { timeout: 3000 },
  )
  .then(() => true)
  .catch(() => false);
await shot('separar-audio-1-faixa-audio');
check(
  'Separar áudio (botão direito no vídeo): o som vira um clipe escolhido na faixa Áudio, à vista, com a onda e o mesmo trecho; o vídeo fica mudo',
  menuDetach && voiceLaneOk && voiceWaveOk && voiceInView && det.muted && det.detached && det.audio?.every(Boolean) && det.sel[0] === det.audioId,
  JSON.stringify({ menu: menuDetach, faixa: voiceLaneOk, onda: voiceWaveOk, aVista: voiceInView, ...det }),
);
await ev(() => window.__diretor.session.undo());
const voiceLaneGone = await page
  .waitForFunction(() => !document.querySelector('.lane[data-lane=voice]'), null, { timeout: 5000 })
  .then(() => true)
  .catch(() => false);
const unmutedBack = await ev((id) => !window.__diretor.session.project.clips.find((c) => c.id === id).muted, detVid);
check('Ctrl+Z junta o som de volta no vídeo (a faixa Áudio some)', voiceLaneGone && unmutedBack, JSON.stringify({ voiceLaneGone, unmutedBack }));

// Depois de separar, o áudio e o vídeo se cortam separados. Com o mouse na faixa Áudio (nada escolhido), o Ctrl+B
// divide só o áudio e o W apaga depois só nele; com o mouse no vídeo, o Q apaga antes só no vídeo (o áudio fica inteiro
// e no lugar, como a música).
{
  // Só o primeiro vídeo do projeto do som (sem outro vídeo encostado nele nem música).
  await ev((p) => {
    const q = structuredClone(p);
    q.clips = [q.clips.find((c) => c.kind === 'video')];
    window.__diretor.session.load(q, null);
  }, audioProjectBefore);
  await page.waitForTimeout(200);
  const sepVid = await ev(() => window.__diretor.session.project.clips[0].id);
  await ev((id) => {
    const s = window.__diretor.session;
    s.dispatch([{ op: 'detachAudio', clipId: id }]);
    s.setSelection({ clipIds: [] });
  }, sepVid);
  await page.waitForSelector('.lane[data-lane=voice] .clip.voice-audio', { timeout: 5000 });
  const sepState = () =>
    ev(() => {
      const p = window.__diretor.session.project;
      const r = (n) => Math.round(n * 1000) / 1000;
      const of = (k) => p.clips.filter((c) => c.kind === k).sort((a, b) => a.start - b.start).map((c) => [r(c.start), r(c.duration), r(c.in)]);
      return { video: JSON.stringify(of('video')), audio: of('audio') };
    });
  // Um ponto (fração `f` da parte à vista do clipe) na faixa `lane`; o mouse passa por ele e para ali.
  const hoverLane = async (lane, f) => {
    const pt = await ev(
      ({ lane, f }) => {
        const l = document.querySelector(`.lane[data-lane=${lane}]`);
        l.scrollIntoView({ block: 'nearest' });
        const box = document.querySelector('.tl-body').getBoundingClientRect();
        const els = [...l.querySelectorAll('[data-clip]')].map((e) => e.getBoundingClientRect()).filter((r) => r.right > box.left + 4 && r.left < box.right - 4);
        const r = els.sort((a, b) => b.width - a.width)[0];
        const left = Math.max(r.left, box.left + 4);
        const right = Math.min(r.right, box.right - 4);
        return { x: left + f * (right - left), y: r.top + r.height / 2 };
      },
      { lane, f },
    );
    await page.mouse.move(pt.x - 4, pt.y);
    await page.mouse.move(pt.x, pt.y);
  };
  await ev(() => document.activeElement?.blur());
  const sep0 = await sepState();
  await hoverLane('voice', 0.4);
  await page.keyboard.press('Control+B');
  await page.waitForTimeout(150);
  const sep1 = await sepState();
  await hoverLane('voice', 0.7);
  await page.keyboard.press('w');
  await page.waitForTimeout(150);
  const sep2 = await sepState();
  await hoverLane('video', 0.3);
  await page.keyboard.press('q');
  await page.waitForTimeout(150);
  const sep3 = await sepState();
  const audioLen = (st) => st.audio.reduce((n, a) => n + a[1], 0);
  await shot('separar-audio-2-cortes-separados');
  check(
    'áudio separado e vídeo se cortam separados: Ctrl+B e W na faixa Áudio só mexem no áudio; Q no vídeo não corta o áudio',
    sep0.audio.length === 1 &&
      sep1.audio.length === 2 &&
      sep1.video === sep0.video &&
      sep2.audio.length === 2 &&
      audioLen(sep2) < audioLen(sep1) - 0.1 &&
      sep2.video === sep0.video &&
      sep3.video !== sep0.video &&
      JSON.stringify(sep3.audio) === JSON.stringify(sep2.audio),
    JSON.stringify({ sep0, sep1, sep2, sep3 }),
  );
}

// Um som novo por cima da música (um vídeo cujo som ainda não foi preparado): a música continua tocando pelo motor
// de áudio, e o vídeo novo toca o próprio som até o motor assumir. Antes, a prévia inteira passava para o som dos
// vídeos e a música parava.
const freshMp4 = join(out, 'som novo por cima.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', freshMp4]);
await ev((p) => window.__diretor.session.load(p, null), audioProjectBefore);
await ev((f) => window.__diretor.importPaths([f]), musicMp3);
const overMusicId = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'audio')?.id);
await page
  .waitForFunction(() => window.__diretor.previewState.engine.ready(window.__diretor.session.view), null, { timeout: 60_000, polling: 200 })
  .catch(() => {});
await ev((f) => window.__diretor.importPaths([f]), freshMp4);
const fresh = await ev(() => {
  const c = window.__diretor.session.project.clips.filter((x) => x.kind === 'video').at(-1);
  return { id: c.id, start: c.start };
});
await ev((t) => {
  const d = window.__diretor;
  d.playback.seek(t);
  d.playback.set({ playing: true });
}, fresh.start + 0.1);
const overState = () =>
  ev(
    (ids) => {
      const d = window.__diretor;
      return { audio: d.previewState.audio, music: d.previewState.engine.covers(ids.music), video: d.previewState.engine.covers(ids.video), chunks: d.previewState.engine.chunks };
    },
    { music: overMusicId, video: fresh.id },
  );
await page.waitForTimeout(400);
const over0 = await overState();
await page.waitForTimeout(1200);
const over1 = await overState();
await ev(() => window.__diretor.playback.set({ playing: false }));
check(
  'som novo por cima da música: a música continua no motor de áudio (não para) e os dois tocam juntos',
  !!overMusicId && over0.audio === 'motor' && over0.music === true && over1.audio === 'motor' && over1.music === true && over1.chunks > over0.chunks,
  JSON.stringify({ over0, over1 }),
);
await ev((p) => window.__diretor.session.load(p, null), audioProjectBefore);
await page.waitForTimeout(200);
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Tela Cor (Shift+4): looks, básico, rodas, curvas, LUT e medidores ----------
// Projeto novo 640x360: um quadro parado do testsrc2 (3 s) e barras de cor (2 s), com um título por cima.
// Imagens paradas: o quadro da prévia e o da exportação são o mesmo, sem depender do quadro exato.
const corStill = join(out, 'cor quadro.png');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-frames:v', '1', corStill]);
const corA = join(out, 'cor testsrc.mp4');
const corB = join(out, 'cor barras.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-loop', '1', '-i', corStill, '-t', '3', '-r', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', corA]);
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'smptehdbars=size=640x360:rate=30:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', corB]);
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 640, height: 360, fps: 30 };
  d.session.load(p, null);
});
await ev((f) => window.__diretor.importPaths(f), [corA, corB]);
await ev(() => window.__diretor.session.dispatch([{ op: 'addClip', clip: { kind: 'title', text: 'COR', start: 0, duration: 5, style: { fontSize: 48 } } }]));
const corClips = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start).map((c) => c.id));
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Shift+Digit4');
const onColor = await page
  .waitForSelector('[data-testid=color-after]', { timeout: 10_000 })
  .then(() => ev(() => window.__diretor.pages.get() === 'cor'))
  .catch(() => false);
check('Shift+4 abre a tela Cor com o Antes e o Depois', onColor && corClips.length === 2);
// O botão ▶ do Depois toca o clipe escolhido em loop (a cor se julga em movimento); Espaço pausa.
await ev(() => window.__diretor.playback.seek(0.5));
await page.click('[data-testid=color-play]');
await page.waitForTimeout(300);
const corPlay1 = await ev(() => window.__diretor.playback.get());
const corLoop = await ev(() => {
  const t = window.__diretor.playback.get().time;
  const c = window.__diretor.session.project.clips.find((x) => x.kind === 'video' && t >= x.start && t < x.start + x.duration);
  return c ? { start: c.start, end: c.start + c.duration } : null;
});
if (corLoop) await ev((e) => window.__diretor.playback.seek(e - 0.06), corLoop.end);
await page.waitForTimeout(700);
const corPlay2 = await ev(() => window.__diretor.playback.get());
await page.keyboard.press('Space');
await page.waitForTimeout(150);
const corPaused = !(await ev(() => window.__diretor.playback.get().playing));
check(
  'tela Cor: o botão ▶ toca o clipe escolhido em loop (passou do fim, volta ao começo dele) e Espaço pausa',
  corPlay1.playing && !!corLoop && corPlay2.playing && corPlay2.time >= corLoop.start && corPlay2.time < corLoop.start + 1 && corPaused,
  JSON.stringify({ tocando: corPlay1.playing, clipe: corLoop, depoisDoFim: corPlay2.time.toFixed(2), pausou: corPaused }),
);
await ev(() => window.__diretor.playback.seek(1));
await settled();
// Diferença média (0 a 255) entre o Antes e o Depois, numa amostra de 64x36.
const beforeAfterDiff = () =>
  ev(() => {
    const get = (id) => {
      const c = document.querySelector(`[data-testid=${id}]`);
      if (!c || !c.width) return null;
      const t = document.createElement('canvas');
      t.width = 64;
      t.height = 36;
      const g = t.getContext('2d');
      g.drawImage(c, 0, 0, 64, 36);
      return g.getImageData(0, 0, 64, 36).data;
    };
    const a = get('color-before');
    const b = get('color-after');
    if (!a || !b) return -1;
    let s = 0;
    for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    return s / (a.length / 4) / 3;
  });
// A cor de um clipe, com as chaves em ordem (para comparar dois clipes pelo texto).
const colorOf = (id) =>
  ev((i) => {
    const c = window.__diretor.session.view.clips.find((x) => x.id === i);
    const sorted = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sorted(o[k])])) : o);
    const props = Object.fromEntries(Object.entries(c.props).filter(([k]) => /^(temperature|tint|exposure|contrast|highlights|shadows|saturation|vibrance|wheel)/.test(k)).map(([k, v]) => [k, v.value]));
    return sorted({ props, color: c.color ?? null });
  }, id);
const waitDiff = async (cond) => {
  let d = -1;
  for (let i = 0; i < 40; i++) {
    d = await beforeAfterDiff();
    if (cond(d)) return d;
    await page.waitForTimeout(100);
  }
  return d;
};
const neutralDiff = await waitDiff((d) => d >= 0 && d < 0.5);
check('sem cor, o Antes e o Depois são o mesmo quadro', neutralDiff >= 0 && neutralDiff < 0.5, `diferença ${neutralDiff.toFixed(2)}`);

// Um clique no filtro Cinema: vai para o clipe do meio da agulha (o primeiro), com 100%, e o Depois muda.
await page.click('[data-testid=look-cinema]');
const afterLook = await colorOf(corClips[0]);
const lookDiff = await waitDiff((d) => d > 3);
const lookLabel = await ev(() => window.__diretor.session.past.at(-1)?.label);
check('clicar no filtro Cinema põe o filtro no clipe e o Depois muda', afterLook.color?.look?.id === 'cinema' && afterLook.color.look.amount === 100 && lookDiff > 3 && lookLabel === 'Filtro Cinema', `${lookLabel}; diferença ${lookDiff.toFixed(1)}`);

// Setas num controle em foco: ajustam o controle (não andam a agulha); cada soltura grava.
const tBeforeKeys = await ev(() => window.__diretor.playback.get().time);
await page.focus('[data-testid=color-temperature]');
for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
await ev(() => document.activeElement?.blur?.());
const tempNow = (await colorOf(corClips[0])).props.temperature;
const tAfterKeys = await ev(() => window.__diretor.playback.get().time);
check('setas na Temperatura em foco: +5, e a agulha fica parada', tempNow === 5 && Math.abs(tAfterKeys - tBeforeKeys) < 1e-6, `temperatura ${tempNow}; agulha ${tBeforeKeys} → ${tAfterKeys}`);

// Mais ajustes (como faria o Claude ou um atalho): básico e rodas.
await ev((id) => window.__diretor.session.dispatch([{ op: 'setColor', clipIds: [id], set: { temperature: 14, saturation: 22, contrast: 12, shadows: 10, wheelHighsX: -18, wheelHighsY: 12, wheelShadowsX: 16 } }], 'Ajustes do teste'), corClips[0]);
await waitDiff((d) => d > 3);
await page.waitForTimeout(300);
await shot('cor-1-look-cinema');

// Os medidores desenham a imagem do Depois (pixels acesos em cada um).
const scopeInk = await ev(() =>
  ['scope-wave', 'scope-vector', 'scope-hist'].map((id) => {
    const c = document.querySelector(`[data-testid=${id}]`);
    if (!c || !c.width) return 0;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) lit++;
    return lit / (d.length / 4);
  }),
);
check('forma de onda, vetorscópio e histograma desenham o Depois', scopeInk.every((x) => x > 0.01), scopeInk.map((x) => `${(x * 100).toFixed(1)}%`).join(' / '));

// A cor na placa de vídeo (shader) é a mesma do processador (a conta de referência).
const corGlOn = await ev(() => window.__diretor.colorActions.colorPass.usesGl());
const corPng = async (name, cpu, withColor = true) => {
  const r = await ev(
    ([c, w]) => {
      const a = window.__diretor.colorActions;
      a.colorPass.forceCpu = c;
      const url = a.frame(1, w);
      const by = a.colorPass.last;
      a.colorPass.forceCpu = false;
      return { url, by };
    },
    [cpu, withColor],
  );
  const png = join(out, name);
  writeFileSync(png, Buffer.from(r.url.split(',')[1], 'base64'));
  return { png, by: r.by };
};
const corGl = await corPng('cor-placa.png', false);
const corCpu = await corPng('cor-processador.png', true);
const corNone = await corPng('cor-sem-cor.png', false, false);
if (corGlOn) {
  const db = psnr(corGl.png, corCpu.png);
  check('a cor na placa de vídeo é a mesma do processador', corGl.by === 'gl' && corCpu.by === 'cpu' && db > 38, `${db.toFixed(1)} dB (${corGl.by} × ${corCpu.by})`);
  // Num degradê com todas as cores (o quadro do teste tem muita cor chapada), a mesma cor do clipe nas duas contas.
  const ramp = await ev(() => {
    const a = window.__diretor.colorActions;
    const cp = a.colorPass;
    let U = null;
    const orig = cp.apply;
    cp.apply = (u, src, w, h) => ((U = u), orig.call(cp, u, src, w, h));
    a.frame(0.25);
    cp.apply = orig;
    const W = 512;
    const H = 256;
    const src = new OffscreenCanvas(W, H);
    const img = src.getContext('2d').createImageData(W, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        img.data.set([x / 2, y, (x * 7 + y * 3) % 256, 255], i);
      }
    src.getContext('2d').putImageData(img, 0, 0);
    const pass = (cpu) => {
      cp.forceCpu = cpu;
      const o = cp.apply(U, src, W, H);
      cp.forceCpu = false;
      return { d: o.getContext('2d').getImageData(0, 0, W, H).data.slice(), by: cp.last };
    };
    const g = pass(false);
    const c = pass(true);
    let max = 0;
    let off = 0;
    for (let i = 0; i < g.d.length; i += 4)
      for (let k = 0; k < 3; k++) {
        const d = Math.abs(g.d[i + k] - c.d[i + k]);
        if (d) off++;
        max = Math.max(max, d);
      }
    return { by: `${g.by} × ${c.by}`, max, share: off / (W * H * 3) };
  });
  check('num degradê com todas as cores, placa e processador diferem no máximo 1 nível', ramp.by === 'gl × cpu' && ramp.max <= 2 && ramp.share < 0.02, `${ramp.by}: máximo ${ramp.max}, ${(ramp.share * 100).toFixed(2)}% dos valores`);
} else skip('cor na placa de vídeo igual à do processador', 'sem WebGL neste sistema');

// Tocando, o compositor da placa aplica a mesma cor que o canvas comum (o da exportação).
const corBoth = await ev(() => window.__diretor.compareCompositors(1));
if (corBoth) {
  const glPng = join(out, 'cor-compositor-placa.png');
  const cpuPng = join(out, 'cor-compositor-canvas.png');
  writeFileSync(glPng, Buffer.from(corBoth.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(corBoth.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  const vsNone = psnr(glPng, corNone.png);
  check('tocando, o compositor da placa mostra a mesma cor do quadro parado', db > 33 && vsNone < db - 8, `${db.toFixed(1)} dB (sem cor: ${vsNone.toFixed(1)} dB)`);
} else skip('compositor da placa com cor', 'sem WebGL neste sistema');

// Exportar: o MP4 sai com a cor da prévia (e não sem ela).
const corOut = join(out, 'cor exportada.mp4');
const corExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), corOut);
const corExpPng = join(out, 'cor-exportada-q30.png');
if (corExp?.ok !== false && existsSync(corOut)) frameOf(corOut, 30, corExpPng);
const expVsColor = existsSync(corExpPng) ? psnr(corExpPng, corCpu.png) : 0;
const expVsNone = existsSync(corExpPng) ? psnr(corExpPng, corNone.png) : 0;
check('a exportação sai com a mesma cor da prévia', expVsColor > 30 && expVsNone < expVsColor - 6, `prévia com cor ${expVsColor.toFixed(1)} dB; sem cor ${expVsNone.toFixed(1)} dB`);

// Curvas: arrastar a partir da diagonal põe um ponto e clareia os meios-tons.
await page.click('[data-testid=toggle-curves]');
const curveBox = await page.locator('[data-testid=curve-canvas]').boundingBox();
if (curveBox) {
  await page.mouse.move(curveBox.x + curveBox.width * 0.3, curveBox.y + curveBox.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(curveBox.x + curveBox.width * 0.3, curveBox.y + curveBox.height * 0.6, { steps: 4 });
  await page.mouse.move(curveBox.x + curveBox.width * 0.3, curveBox.y + curveBox.height * 0.55, { steps: 4 });
  await page.mouse.up();
}
const master = (await colorOf(corClips[0])).color?.curves?.master ?? [];
check('curva geral: um ponto novo, levantado', master.length === 3 && master[1][1] > master[1][0] + 0.1, JSON.stringify(master));
await page.waitForTimeout(300);
await shot('cor-2-curvas');
await page.click('[data-testid=toggle-curves]');

// Importar um .cube (um negativo 2x2x2): vira um look do projeto, no clipe, em um passo só (Ctrl+Z tira os dois).
const negCube = ['TITLE "Negativo"', 'LUT_3D_SIZE 2'];
for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) negCube.push(`${1 - r} ${1 - g} ${1 - b}`);
const cubeOk = await ev((t) => window.__diretor.colorActions.importCubeText('negativo.cube', t), negCube.join('\n'));
const cubeState = await ev((id) => {
  const s = window.__diretor.session;
  const c = s.project.clips.find((x) => x.id === id);
  return { luts: (s.project.luts ?? []).map((l) => ({ id: l.id, name: l.name, size: l.size })), look: c.color?.look ?? null, label: s.past.at(-1)?.label };
}, corClips[0]);
const lutTile = cubeState.luts[0] ? await page.isVisible(`[data-testid=look-${cubeState.luts[0].id}]`) : false;
await page.waitForTimeout(400);
await shot('cor-3-lut-importada');
check(
  'importar .cube: a LUT entra no projeto e no clipe, com o quadrinho dela',
  cubeOk && cubeState.luts.length === 1 && cubeState.luts[0].name === 'Negativo' && cubeState.luts[0].size === 33 && cubeState.look?.id === cubeState.luts[0].id && lutTile && cubeState.label === 'Importar LUT Negativo',
  JSON.stringify(cubeState),
);
await page.keyboard.press('Control+z');
const cubeUndone = await ev((id) => {
  const s = window.__diretor.session;
  return { luts: (s.project.luts ?? []).length, look: s.project.clips.find((x) => x.id === id).color?.look?.id ?? null };
}, corClips[0]);
const badCube = await ev(() => window.__diretor.colorActions.importCubeText('ruim.cube', 'LUT_1D_SIZE 2\n0 0 0\n1 1 1'));
const badToast = await page.textContent('.toast.error').catch(() => '');
check('Ctrl+Z tira a LUT e volta ao Cinema; .cube 1D é recusado com aviso', cubeUndone.luts === 0 && cubeUndone.look === 'cinema' && badCube === false && /1D|3D/.test(badToast ?? ''), `${JSON.stringify(cubeUndone)} · ${badToast}`);

// Copiar e colar a cor, "Sem cor" e "Pôr esta configuração em todos" (e Ctrl+Z volta).
await page.click('[data-testid=strip-1]');
await page.click('[data-testid=color-copy]');
await page.click('[data-testid=strip-2]');
await page.click('[data-testid=color-paste]');
const colA = await colorOf(corClips[0]);
const colB = await colorOf(corClips[1]);
const pasted = JSON.stringify(colA) === JSON.stringify(colB);
await page.click('[data-testid=color-reset]');
const resetB = await colorOf(corClips[1]);
await page.click('[data-testid=strip-1]');
await page.click('[data-testid=color-all]');
const allB = await colorOf(corClips[1]);
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Control+z');
const undoAll = await colorOf(corClips[1]);
check(
  'copiar e colar a cor, Sem cor, Pôr em todos e Ctrl+Z',
  pasted && Object.keys(resetB.props).length === 0 && resetB.color === null && JSON.stringify(allB) === JSON.stringify(colA) && undoAll.color === null,
  JSON.stringify({ colado: pasted, semCor: resetB, todos: JSON.stringify(allB) === JSON.stringify(colA), desfeito: undoAll.color }),
);

// O Claude propõe um look para todos: fica em rascunho (o projeto não muda); o Antes mostra o projeto sem o rascunho.
const corCtx = await tool('get_context');
const corProp = await tool('propose_edit', {
  requestId: 'e2e-cor',
  baseRevision: corCtx.revision,
  title: 'Look Vintage em todos',
  summary: 'Vintage a 60% em todos os vídeos e um pouco mais quente.',
  steps: [{ label: 'Vintage em todos', ops: [{ op: 'setColor', clipIds: 'all', look: { id: 'vintage', amount: 60 }, set: { temperature: 8 }, relative: true }] }],
});
await page.waitForSelector('[data-testid=discard]', { timeout: 10_000 }).catch(() => null);
const corDraft = await ev((ids) => {
  const s = window.__diretor.session;
  const look = (p, id) => p.clips.find((c) => c.id === id).color?.look?.id ?? null;
  return { saved: ids.map((id) => look(s.project, id)), draft: ids.map((id) => look(s.view, id)), caption: document.querySelector('.color-compare')?.textContent ?? '' };
}, corClips);
await page.waitForTimeout(500);
await shot('cor-4-rascunho-do-claude');
check(
  'o Claude propõe a cor em rascunho: o projeto não muda e o Antes é o projeto sem o rascunho',
  corProp.status === 'active' && corDraft.saved[0] === 'cinema' && corDraft.saved[1] === null && corDraft.draft.every((x) => x === 'vintage') && /sem o rascunho/.test(corDraft.caption),
  JSON.stringify({ ...corDraft, proposta: corProp.status ?? corProp }),
);
await page.click('[data-testid=discard]');
const corDiscarded = await ev((id) => window.__diretor.session.view.clips.find((c) => c.id === id).color?.look?.id ?? null, corClips[0]);
check('descartar o rascunho volta a cor de antes', corDiscarded === 'cinema', corDiscarded);

// Na tela Editar, o clipe mostra um resumo da cor e um botão que abre a tela Cor.
await page.click('[data-testid=page-editar]');
await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), corClips[0]);
const corSummary = await page.textContent('[data-testid=clip-color-summary]', { timeout: 5000 }).catch(() => '');
await page.click('[data-testid=open-color]').catch(() => undefined);
const backToColor = await ev(() => window.__diretor.pages.get());
check('Editar: resumo da cor do clipe e botão para a tela Cor', /Cinema 100%/.test(corSummary ?? '') && /ajustes/.test(corSummary ?? '') && /curvas/.test(corSummary ?? '') && backToColor === 'cor', `${corSummary} → ${backToColor}`);
await page.click('[data-testid=page-editar]');
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Transições (tela Editar): na emenda, prévia, placa de vídeo, MP4, sem placa, Delete e Claude ----------
// Os mesmos quadros parados da tela Cor: A (testsrc) com 0,5 s de sobra no fim, B (barras) com 0,5 s antes, C sem sobra.
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 640, height: 360, fps: 30 };
  d.session.load(p, null);
});
await ev((f) => window.__diretor.importPaths(f), [corA, corB]);
await ev(() => {
  const s = window.__diretor.session;
  const [ma, mb] = s.project.media.map((m) => m.id);
  s.dispatch([
    ...s.project.clips.map((c) => ({ op: 'removeClip', clipId: c.id })),
    { op: 'addClip', clip: { kind: 'video', id: 'trA', mediaId: ma, start: 0, in: 0, duration: 2.5 } },
    { op: 'addClip', clip: { kind: 'video', id: 'trB', mediaId: mb, start: 2.5, in: 0.5, duration: 1.5 } },
    { op: 'addClip', clip: { kind: 'video', id: 'trC', mediaId: ma, start: 4, in: 0, duration: 2 } },
  ]);
  s.setSelection({ clipIds: [] });
});
await ev(() => window.__diretor.playback.seek(1));
await settled();
// Clicar no "+" da primeira emenda abre o painel; um clique em Dissolver põe a transição.
await page.locator('[data-testid=seam-add]').first().click();
const trPanel = await page.waitForSelector('[data-testid=transition-panel]', { timeout: 5000 }).then(() => true).catch(() => false);
await page.click('[data-testid=tr-dissolve]').catch(() => undefined);
const trOf = (id) => ev((i) => window.__diretor.session.view.clips.find((c) => c.id === i)?.transitionOut ?? null, id);
const trDiss = await trOf('trA');
const trLabel = await ev(() => window.__diretor.session.past.at(-1)?.label);
check('clicar na emenda abre o painel e Dissolver põe a transição na emenda', trPanel && trDiss?.type === 'dissolve' && trDiss.duration === 0.8 && trLabel === 'Transição Dissolver', `${JSON.stringify(trDiss)} · ${trLabel}`);

// O quadro do meio (no corte) é a média do A e do B, que são imagens paradas.
const previewSample = () =>
  ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = 64;
    t.height = 36;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0, 64, 36);
    return Array.from(g.getImageData(0, 0, 64, 36).data);
  });
const sampleAt = async (t) => {
  await ev((x) => window.__diretor.playback.seek(x), t);
  await settled();
  await page.waitForTimeout(150);
  return previewSample();
};
const diffMix = (m, a, b, k = 0.5) => {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < m.length; i += 4)
    for (let j = 0; j < 3; j++) {
      sum += Math.abs(m[i + j] - (a[i + j] * (1 - k) + b[i + j] * k));
      n++;
    }
  return sum / n;
};
const onlyA = await sampleAt(1);
const onlyB = await sampleAt(3.4);
const midGl = await sampleAt(2.5);
const trByGl = await ev(() => window.__diretor.transitionPass.last);
const dMid = diffMix(midGl, onlyA, onlyB);
const dCut = diffMix(midGl, onlyA, onlyB, 0);
check('no meio do Dissolver a prévia mostra metade de cada vídeo', dMid < 4 && dCut > 15, `diferença da média ${dMid.toFixed(2)} (do A sozinho: ${dCut.toFixed(1)}); por ${trByGl}`);
// Sem placa de vídeo, a mesma mistura pelo canvas comum.
await ev(() => (window.__diretor.transitionPass.forceCpu = true));
const midCpu = await sampleAt(2.5001);
const trByCpu = await ev(() => window.__diretor.transitionPass.last);
await ev(() => (window.__diretor.transitionPass.forceCpu = false));
check('sem placa de vídeo, a transição sai igual pelo canvas comum', trByCpu === 'cpu' && diffMix(midCpu, onlyA, onlyB) < 4, `${diffMix(midCpu, onlyA, onlyB).toFixed(2)} (${trByCpu})`);

// Tocando, o compositor da placa desenha a mesma transição do quadro parado.
await ev(() => window.__diretor.playback.seek(2.4));
await settled();
const trBoth = await ev(() => window.__diretor.compareCompositors(1));
if (trBoth) {
  const glPng = join(out, 'transicao-compositor-placa.png');
  const cpuPng = join(out, 'transicao-compositor-canvas.png');
  writeFileSync(glPng, Buffer.from(trBoth.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(trBoth.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  check('tocando, o compositor da placa mostra a mesma transição do quadro parado', db > 33, `${db.toFixed(1)} dB`);
} else skip('compositor da placa com transição', 'sem WebGL neste sistema');

// Chicote para a direita: tipo e direção pelo painel; foto no meio do rastro.
await page.click('[data-testid=tr-whip]');
await page.click('[data-testid=tr-dir-right]');
const trWhip = await trOf('trA');
check('Chicote com a direção pelo painel (a duração escolhida fica)', trWhip?.type === 'whip' && trWhip.direction === 'right' && trWhip.duration === 0.8, JSON.stringify(trWhip));
await ev(() => window.__diretor.playback.seek(2.45));
await settled();
const prevPng = join(out, 'transicao-previa.png');
writeFileSync(prevPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
await shot('transicao-1-chicote');

// O MP4 tem a mesma transição da prévia.
const trOut = join(out, 'transicao exportada.mp4');
const trExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), trOut);
const trExpPng = join(out, 'transicao-exportada.png');
// 2,45 s está entre os quadros 73 (2,4333) e 74 (2,4667): a prévia parada mostra o instante exato, a exportação o quadro. Usa 2,4667 nos dois.
await ev(() => window.__diretor.playback.seek(74 / 30));
await settled();
writeFileSync(prevPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
if (trExp?.ok !== false && existsSync(trOut)) frameOf(trOut, 74, trExpPng);
const trDb = existsSync(trExpPng) ? psnr(trExpPng, prevPng) : 0;
const trVsA = existsSync(trExpPng) ? psnr(trExpPng, corStill) : 0;
check('o MP4 sai com a mesma transição da prévia', trDb > 30 && trVsA < trDb - 6, `${trDb.toFixed(1)} dB (contra o A parado: ${trVsA.toFixed(1)} dB)`);

// Sem sobra (C começa no início do arquivo): o painel avisa quanto tempo o primeiro quadro fica parado.
await ev(() => window.__diretor.session.dispatch([{ op: 'setTransition', clipId: 'trB', type: 'push' }]));
await page.locator('[data-testid=transition-bar]').nth(1).click();
const holdText = await page.textContent('[data-testid=transition-hold]', { timeout: 3000 }).catch(() => '');
const holdBar = await ev(() => document.querySelectorAll('[data-testid=transition-bar].hold').length);
await shot('transicao-2-sem-sobra');
check('sem sobra no arquivo: aviso no painel e a barrinha marcada', /primeiro quadro fica parado por 0,30 s/.test(holdText ?? '') && holdBar === 1, `${holdText} · ${holdBar}`);

// Delete com a emenda selecionada tira a transição; Ctrl+Z devolve.
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Delete');
const trAfterDel = await trOf('trB');
await page.keyboard.press('Control+z');
const trAfterUndo = await trOf('trB');
check('Delete tira a transição da emenda selecionada e Ctrl+Z devolve', trAfterDel === null && trAfterUndo?.type === 'push', `${JSON.stringify(trAfterDel)} → ${JSON.stringify(trAfterUndo)}`);

// O Claude propõe uma transição pelo tempo do corte: rascunho tracejado, o projeto não muda até aceitar.
const trCtx = await tool('get_context');
const trProp = await tool('propose_edit', {
  requestId: 'e2e-transicao',
  baseRevision: trCtx.revision,
  title: 'Queima de filme na primeira troca',
  steps: [{ label: 'Queima de filme', ops: [{ op: 'setTransition', at: 2.5, type: 'filmBurn', duration: 1.2 }] }],
});
await page.waitForSelector('[data-testid=discard]', { timeout: 10_000 }).catch(() => null);
const trDraft = await ev(() => {
  const s = window.__diretor.session;
  return { saved: s.project.clips.find((c) => c.id === 'trA').transitionOut?.type, draft: s.view.clips.find((c) => c.id === 'trA').transitionOut?.type, dashed: document.querySelectorAll('[data-testid=transition-bar].draft').length };
});
await ev(() => window.__diretor.playback.seek(2.35));
await settled();
await shot('transicao-3-rascunho-do-claude');
check('o Claude propõe a transição em rascunho (tracejada) e o projeto só muda ao aceitar', trProp.status === 'active' && trDraft.saved === 'whip' && trDraft.draft === 'filmBurn' && trDraft.dashed === 1, JSON.stringify(trDraft));
await page.click('[data-testid=accept]').catch(() => undefined);
const trAccepted = await trOf('trA');
check('aceitar grava a Queima de filme', trAccepted?.type === 'filmBurn' && trAccepted.duration === 1.2, JSON.stringify(trAccepted));

// Giro: a cena antiga sai girando e a nova chega girando; o sentido se escolhe no painel (horário por padrão).
await page.locator('[data-testid=transition-bar]').first().click();
await page.click('[data-testid=tr-spin]');
const spinRight = await trOf('trA');
const spinFrame = async () => {
  await ev(() => window.__diretor.playback.seek(2.3));
  await settled();
  await page.waitForTimeout(150);
  return previewSample();
};
const spinR = await spinFrame();
await shot('transicao-4-giro');
await page.click('[data-testid=tr-dir-left]');
const spinLeft = await trOf('trA');
const spinL = await spinFrame();
const farFrom = (m, x) => diffMix(m, x, x, 0);
check(
  'Giro: entra no sentido horário, o painel troca para o anti-horário e a imagem gira (não é o vídeo parado nem igual nos dois sentidos)',
  spinRight?.type === 'spin' && spinRight.direction === 'right' && spinLeft?.direction === 'left' && farFrom(spinR, onlyA) > 8 && farFrom(spinR, spinL) > 4,
  JSON.stringify({ spinRight, spinLeft, doParado: farFrom(spinR, onlyA).toFixed(1), entreSentidos: farFrom(spinR, spinL).toFixed(1) }),
);

// Rampa de velocidade: o vídeo de antes acelera até o corte e o de depois chega rápido e freia. Com o vídeo de quadros
// numerados: no último quadro antes do corte (59) aparece o quadro 65 do arquivo (0,21 s adiantado); no segundo depois
// do corte (61), o 84 no lugar do 91. Na prévia parada e no MP4.
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
  });
  await ev((f) => window.__diretor.importPaths(f), [src]);
  await ev(() => {
    const s = window.__diretor.session;
    const m = s.project.media[0].id;
    s.dispatch([
      ...s.project.clips.map((c) => ({ op: 'removeClip', clipId: c.id })),
      { op: 'addClip', clip: { kind: 'video', id: 'rpA', mediaId: m, start: 0, in: 0, duration: 2 } },
      { op: 'addClip', clip: { kind: 'video', id: 'rpB', mediaId: m, start: 2, in: 3, duration: 2 } },
      { op: 'addClip', clip: { kind: 'video', id: 'rpC', mediaId: m, start: 4, in: 1, duration: 2 } },
    ]);
    s.setSelection({ clipIds: [] });
  });
  await page.locator('[data-testid=seam-add]').first().click();
  await page.click('[data-testid=tr-speedRamp]');
  const ramp = await trOf('rpA');
  const refPng = (n) => {
    const png = join(out, `rampa-arquivo-${n}.png`);
    frameOf(src, n, png);
    return png;
  };
  const prevAt = async (frame, name) => {
    await ev((t) => window.__diretor.playback.seek(t), frame / 30);
    await settled();
    await page.waitForTimeout(150);
    const png = join(out, `${name}.png`);
    writeFileSync(png, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
    return png;
  };
  const p59 = await prevAt(59, 'rampa-previa-59');
  const p61 = await prevAt(61, 'rampa-previa-61');
  await shot('transicao-5-rampa');
  const rampPrev = { a65: psnr(p59, refPng(65)), a59: psnr(p59, refPng(59)), b84: psnr(p61, refPng(84)), b91: psnr(p61, refPng(91)) };
  check(
    'Rampa de velocidade na prévia: antes do corte o arquivo está adiantado e depois dele ainda vem chegando',
    ramp?.type === 'speedRamp' && ramp.duration === 0.8 && rampPrev.a65 > 22 && rampPrev.a65 > rampPrev.a59 + 5 && rampPrev.b84 > 22 && rampPrev.b84 > rampPrev.b91 + 5,
    JSON.stringify({ ramp, ...rampPrev }),
  );
  const rampOut = join(out, 'rampa exportada.mp4');
  const rampExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), rampOut);
  const e59 = join(out, 'rampa-mp4-59.png');
  const e61 = join(out, 'rampa-mp4-61.png');
  if (rampExp?.ok !== false && existsSync(rampOut)) {
    frameOf(rampOut, 59, e59);
    frameOf(rampOut, 61, e61);
  }
  const rampMp4 = existsSync(e61) ? { a65: psnr(e59, refPng(65)), a59: psnr(e59, refPng(59)), b84: psnr(e61, refPng(84)), b91: psnr(e61, refPng(91)) } : null;
  check(
    'Rampa de velocidade no MP4: os mesmos quadros da prévia',
    !!rampMp4 && rampMp4.a65 > 21 && rampMp4.a65 > rampMp4.a59 + 5 && rampMp4.b84 > 21 && rampMp4.b84 > rampMp4.b91 + 5,
    JSON.stringify(rampMp4),
  );

  // Zoom que atravessa o corte em todos os cortes de uma vez, um aproximando e o seguinte afastando; um Ctrl+Z desfaz tudo.
  await ev(() => window.__diretor.session.dispatch([{ op: 'setTransition', clipId: 'rpA', type: null }]));
  await page.locator('[data-testid=seam-add]').first().click();
  await page.click('[data-testid=cut-zoom-in]');
  await page.click('[data-testid=cut-zoom-all-alt]');
  const cutKeys = () =>
    ev(() => {
      const s = window.__diretor.session;
      const of = (id, g) => (s.view.clips.find((c) => c.id === id).props.scale?.keyframes ?? []).filter((k) => k.group === g).map((k) => k.v);
      return { a: of('rpA', 'zoom até o corte'), b: of('rpB', 'zoom até o corte'), bIn: of('rpB', 'zoom depois do corte'), c: of('rpC', 'zoom depois do corte'), label: s.past.at(-1)?.label };
    });
  const zoomAll = await cutKeys();
  await ev(() => document.activeElement?.blur?.());
  await page.keyboard.press('Control+z');
  const zoomUndone = await cutKeys();
  check(
    'zoom em todos os cortes: os dois cortes ganham o zoom (um aproxima, o outro afasta) e um Ctrl+Z desfaz os dois',
    zoomAll.a.length === 2 && zoomAll.b.length === 2 && zoomAll.bIn.length === 2 && zoomAll.c.length === 2 && zoomAll.a[1] > zoomAll.a[0] && zoomAll.label === 'Zoom em todos os cortes, alternando' && zoomUndone.b.length === 0 && zoomUndone.c.length === 0 && zoomUndone.a.length === 2,
    JSON.stringify({ zoomAll, zoomUndone }),
  );
}
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Efeitos de vídeo (VHS, anos 80, glitch, hacker, filme antigo, câmera) ----------
// O vídeo A (parado) e o B, um título por cima. O efeito muda tudo o que está embaixo dele; o título fica limpo.
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 640, height: 360, fps: 30 };
  d.session.load(p, null);
});
await ev((f) => window.__diretor.importPaths(f), [corA, corB]);
await ev(() => {
  const s = window.__diretor.session;
  const [ma, mb] = s.project.media.map((m) => m.id);
  s.dispatch([
    ...s.project.clips.map((c) => ({ op: 'removeClip', clipId: c.id })),
    { op: 'addClip', clip: { kind: 'video', id: 'fxA', mediaId: ma, start: 0, in: 0, duration: 3 } },
    { op: 'addClip', clip: { kind: 'video', id: 'fxB', mediaId: mb, start: 3, in: 0, duration: 2 } },
    { op: 'addClip', clip: { kind: 'title', id: 'fxT', text: 'LIMPO', start: 0, duration: 5 } },
  ]);
  s.setSelection({ clipIds: [] });
});
const fxSample = async (t) => {
  await ev((x) => window.__diretor.playback.seek(x), t);
  await settled();
  await page.waitForTimeout(150);
  return previewSample();
};
const meanDiff = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / ((a.length / 4) * 3);
};
const fxClean = await fxSample(1.5);
const fxClean05 = await fxSample(0.5);
// Botão Efeitos: a galeria abre com os quadrinhos já desenhados (o quadro da agulha com o efeito tocando).
await ev(() => window.__diretor.playback.seek(1));
await settled();
await page.click('[data-testid=add-effect]');
await page.waitForSelector('[data-testid=effect-gallery]');
const fxTiles = () =>
  ev(() =>
    [...document.querySelectorAll('[data-testid=effect-gallery] .anim-tile canvas')].map((c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] * 3 + d[i + 2] * 7;
      return sum;
    }),
  );
const fxTilesA = await fxTiles();
await page.waitForTimeout(400);
const fxTilesB = await fxTiles();
await shot('efeitos-de-video-1-galeria');
await page.click('[data-testid=fx-vhs-gasta]');
await page.waitForSelector('[data-testid=effect-section]', { timeout: 5000 }).catch(() => null);
const fxAdded = await ev(() => {
  const s = window.__diretor.session;
  const c = s.project.clips.find((x) => x.kind === 'effect');
  return c && { id: c.id, track: c.trackId, start: c.start, duration: c.duration, preset: c.effect.preset, name: c.name, sel: s.selection.clipIds[0] === c.id, open: !!document.querySelector('[data-testid=effect-gallery]') };
});
check(
  'efeitos de vídeo: o botão Efeitos abre a galeria tocando; um clique põe a Fita gasta da agulha até o fim, na faixa Efeitos',
  fxTilesA.length === 3 && fxTilesA.every((x) => x > 0) && fxTilesA.some((x, i) => x !== fxTilesB[i]) && fxAdded?.track === 'trk_effects' && fxAdded.start === 1 && fxAdded.duration === 4 && fxAdded.preset === 'vhs-gasta' && fxAdded.sel && !fxAdded.open,
  JSON.stringify({ fxTilesA, fxAdded }),
);
const fxOn = await fxSample(1.5);
const fxBy = await ev(() => window.__diretor.effectPass.last);
const fxBefore = await fxSample(0.5);
check('o efeito muda a imagem no trecho dele (e só nele)', meanDiff(fxOn, fxClean) > 4 && fxBy === 'gl' && meanDiff(fxBefore, fxClean05) < 0.5, `${meanDiff(fxOn, fxClean).toFixed(1)} por ${fxBy}`);
// Tocando, o compositor da placa desenha o mesmo efeito do quadro parado.
await ev(() => window.__diretor.playback.seek(1.5));
await settled();
const fxBoth = await ev(() => window.__diretor.compareCompositors(1));
if (fxBoth) {
  const glPng = join(out, 'efeito-compositor-placa.png');
  const cpuPng = join(out, 'efeito-compositor-canvas.png');
  writeFileSync(glPng, Buffer.from(fxBoth.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(fxBoth.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  check('tocando, o compositor da placa mostra o mesmo efeito do quadro parado', db > 40, `${db.toFixed(1)} dB`);
} else skip('compositor da placa com efeito', 'sem WebGL neste sistema');
// Força 0: a imagem volta a ser a de antes. Os modelos do mesmo tipo trocam num clique (mesmo lugar e tempo).
await ev((id) => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: id, prop: 'amount', value: 0 }]), fxAdded?.id);
const fxZero = await fxSample(1.5);
await ev((id) => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: id, prop: 'amount', value: 100 }]), fxAdded?.id);
await page.click('[data-testid=effect-variant-vhs-defeito]').catch(() => undefined);
const fxSwapped = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'effect').map((c) => ({ p: c.effect.preset, s: c.start, d: c.duration })));
check('força 0 volta à imagem limpa; o modelo troca pelo painel no mesmo lugar', meanDiff(fxZero, fxClean) < 1 && fxSwapped.length === 1 && fxSwapped[0].p === 'vhs-defeito' && fxSwapped[0].s === 1 && fxSwapped[0].d === 4, `${meanDiff(fxZero, fxClean).toFixed(2)} · ${JSON.stringify(fxSwapped)}`);
// Sem placa de vídeo, o efeito continua no vídeo (a versão simples, pelo canvas comum).
await ev(() => (window.__diretor.effectPass.forceCpu = true));
const fxCpu = await fxSample(1.5001);
const fxCpuBy = await ev(() => window.__diretor.effectPass.last);
await ev(() => (window.__diretor.effectPass.forceCpu = false));
check('sem placa de vídeo, o efeito não some do vídeo', fxCpuBy === 'cpu' && meanDiff(fxCpu, fxClean) > 2, `${meanDiff(fxCpu, fxClean).toFixed(1)} (${fxCpuBy})`);
// Câmera: com o efeito escolhido, a galeria troca o modelo; data e hora pelo painel.
await page.click('[data-testid=effect-open-gallery]');
await page.waitForSelector('[data-testid=effect-gallery]');
await page.click('[data-testid=fx-tab-camera]');
await page.waitForSelector('[data-testid=fx-camera-rec]');
await page.click('[data-testid=fx-camera-rec]');
await page.waitForSelector('[data-testid=effect-date]', { timeout: 5000 }).catch(() => null);
await page.fill('[data-testid=effect-date]', '1998-07-14').catch(() => undefined);
const fxCam = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'effect').map((c) => ({ p: c.effect.preset, cam: c.effect.camera, s: c.start })));
await ev(() => window.__diretor.playback.seek(2.2));
await settled();
await shot('efeitos-de-video-2-camera');
check('a galeria troca o efeito escolhido pela câmera (REC) e a data muda pelo painel', fxCam.length === 1 && fxCam[0].p === 'camera-rec' && fxCam[0].cam?.date === '1998-07-14' && /^\d{2}:\d{2}$/.test(fxCam[0].cam?.time ?? '') && fxCam[0].s === 1, JSON.stringify(fxCam));
// O MP4 sai com o efeito e os letreiros da prévia.
const fxOut = join(out, 'efeito exportado.mp4');
const fxExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), fxOut);
const fxExpPng = join(out, 'efeito-exportado.png');
const fxPrevPng = join(out, 'efeito-previa.png');
await ev(() => window.__diretor.playback.seek(66 / 30));
await settled();
writeFileSync(fxPrevPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
if (fxExp?.ok !== false && existsSync(fxOut)) frameOf(fxOut, 66, fxExpPng);
const fxDb = existsSync(fxExpPng) ? psnr(fxExpPng, fxPrevPng) : 0;
check('o MP4 sai com o mesmo efeito e os mesmos letreiros da prévia', fxDb > 27, `${fxDb.toFixed(1)} dB`);
dropIfOk(fxOut, fxDb > 27);
// O Claude põe um efeito pelo nome do modelo, num trecho.
const fxCtx = await tool('get_context');
const fxProp = await tool('propose_edit', {
  requestId: 'e2e-efeito',
  baseRevision: fxCtx.revision,
  title: 'Filme antigo no começo',
  steps: [{ label: 'Filme P&B antigo', ops: [{ op: 'addEffect', effect: 'filme-pb', at: 0, duration: 1, id: 'fxIA' }] }],
});
await page.waitForSelector('[data-testid=accept]', { timeout: 10_000 }).catch(() => null);
await page.click('[data-testid=accept]').catch(() => undefined);
const fxIa = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'fxIA'));
check('o Claude põe o efeito pedido no trecho pedido', fxProp.status === 'active' && fxIa?.effect?.preset === 'filme-pb' && fxIa.start === 0 && fxIa.duration === 1, JSON.stringify({ status: fxProp.status, fxIa: fxIa && { p: fxIa.effect.preset, s: fxIa.start, d: fxIa.duration } }));
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Efeito arrastado da galeria: dentro do clipe (só nele) ou por fora (faixa Efeitos, pega tudo) ----------
// Solto em cima do 2º vídeo, a Fita gasta fica só dentro dele (o 1º não muda); solto na faixa Efeitos, vira um bloco no
// tempo onde soltou. O botão direito num clipe abre a galeria "dentro do clipe". Tocando, a placa desenha igual.
const dragTile = async (tileSel, target) => {
  const b = await page.locator(tileSel).boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 20, b.y + b.height / 2 + 20, { steps: 3 });
  const to = await target();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.waitForTimeout(150);
  const chip = await ev(() => document.querySelector('[data-testid=fx-drag-chip]')?.textContent ?? '');
  await page.mouse.up();
  await page.waitForTimeout(250);
  await scrollBack();
  return chip;
};
// Traz o alvo para a vista (a linha do tempo rola) e guarda como estava: scrollBack devolve a rolagem, para o resto do
// roteiro achar a régua e as faixas onde estavam.
const centerOf = (sel) =>
  ev((q) => {
    const el = document.querySelector(q);
    const saved = [];
    for (let a = el.parentElement; a; a = a.parentElement) saved.push([a, a.scrollTop, a.scrollLeft]);
    window.__fxScrollBack = () => {
      for (const [a, t, l] of saved) {
        a.scrollTop = t;
        a.scrollLeft = l;
      }
    };
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    return { x: r.left + Math.min(r.width / 2, 80), y: r.top + r.height / 2 };
  }, sel);
const scrollBack = () => ev(() => window.__fxScrollBack?.());
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch(s.project.clips.filter((c) => c.kind === 'effect').map((c) => ({ op: 'removeClip', clipId: c.id })));
  s.setSelection({ clipIds: [] });
});
const inClean4 = await fxSample(4);
const inClean15 = await fxSample(1.5);
await page.click('[data-testid=add-effect]');
await page.waitForSelector('[data-testid=effect-gallery]');
await page.click('[data-testid=fx-tab-vhs]');
const inChip = await dragTile('[data-testid=fx-vhs-gasta]', () => centerOf('[data-clip=fxB]'));
const inAfter = await ev(() => ({
  fx: window.__diretor.session.project.clips.find((c) => c.id === 'fxB')?.videoFx ?? null,
  blocks: window.__diretor.session.project.clips.filter((c) => c.kind === 'effect').length,
  open: !!document.querySelector('[data-testid=effect-gallery]'),
}));
const inOn4 = await fxSample(4);
const inOn15 = await fxSample(1.5);
await shot('efeito-arrastado-1-dentro-do-clipe');
check(
  'arrastar a Fita gasta para cima do 2º vídeo põe o efeito só dentro dele (o 1º vídeo não muda) e fecha a galeria',
  /Só dentro deste clipe/.test(inChip) && inAfter.fx?.preset === 'vhs-gasta' && inAfter.blocks === 0 && !inAfter.open && meanDiff(inOn4, inClean4) > 3 && meanDiff(inOn15, inClean15) < 0.5,
  JSON.stringify({ inChip, inAfter, d4: meanDiff(inOn4, inClean4).toFixed(2), d15: meanDiff(inOn15, inClean15).toFixed(2) }),
);
await ev(() => window.__diretor.playback.seek(4));
await settled();
const inBoth = await ev(() => window.__diretor.compareCompositors(1));
if (inBoth) {
  const glPng = join(out, 'efeito-dentro-placa.png');
  const cpuPng = join(out, 'efeito-dentro-canvas.png');
  writeFileSync(glPng, Buffer.from(inBoth.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(inBoth.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  check('tocando, a placa desenha o efeito de dentro do clipe igual ao quadro parado', db > 40, `${db.toFixed(1)} dB`);
} else skip('compositor da placa com efeito dentro do clipe', 'sem WebGL neste sistema');
// Por fora: solto na faixa Efeitos (aparece com a galeria aberta), vira um bloco que pega tudo.
await page.click('[data-testid=add-effect]');
await page.waitForSelector('[data-testid=effect-gallery]');
await page.click('[data-testid=fx-tab-glitch]');
const laneTile = await ev(() => document.querySelector('[data-testid=effect-gallery] .anim-tile')?.dataset.testid);
const laneChip = await dragTile(`[data-testid=${laneTile}]`, () => centerOf('.lane[data-lane=effects]'));
const laneBlock = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'effect').map((c) => ({ s: c.start, d: c.duration, p: c.effect.preset })));
check(
  'arrastar um efeito para a faixa Efeitos põe um bloco por fora, no tempo onde soltou',
  /Por fora/.test(laneChip) && laneBlock.length === 1 && laneBlock[0].d > 0 && laneBlock[0].d <= 5,
  JSON.stringify({ laneChip, laneBlock }),
);
// Botão direito no 1º vídeo → Efeito de vídeo: a galeria abre "dentro do clipe" e o clique põe só nele.
const fxA = await centerOf('[data-clip=fxA]');
await page.mouse.click(fxA.x, fxA.y, { button: 'right' });
await scrollBack();
await page.click('[data-testid=clip-menu-videofx]');
await page.waitForSelector('[data-testid=effect-gallery]');
const inHint = await ev(() => document.querySelector('[data-testid=fx-where]')?.textContent ?? '');
await page.click('[data-testid=fx-tab-film]');
const filmTile = await ev(() => document.querySelector('[data-testid=effect-gallery] .anim-tile')?.dataset.testid?.replace(/^fx-/, ''));
await page.click(`[data-testid=fx-${filmTile}]`);
const inMenu = await ev(() => ({ a: window.__diretor.session.project.clips.find((c) => c.id === 'fxA')?.videoFx?.preset, blocks: window.__diretor.session.project.clips.filter((c) => c.kind === 'effect').length }));
await ev(() => window.__diretor.session.setSelection({ clipIds: ['fxB'] }));
await page.waitForTimeout(200);
await shot('efeito-arrastado-2-barrinha-no-clipe');
check(
  'botão direito → Efeito de vídeo: a galeria fica dentro do clipe e o clique põe o efeito só nele (sem bloco novo)',
  /Só dentro/.test(inHint) && inMenu.a === filmTile && inMenu.blocks === 1,
  JSON.stringify({ inHint, filmTile, inMenu }),
);
// Alças das pontas do efeito de dentro: a mesma área de pegar no começo e no fim (o Bruno esticou até o fim do clipe e
// a ponta ficou difícil de pegar, espremida entre a bolinha do som e a borda que apara). Arrastar a do fim encurta;
// com o clipe sem escolher, elas aparecem com o mouse em cima dele.
{
  await ev(() => {
    const s = window.__diretor.session;
    const c = s.project.clips.find((x) => x.id === 'fxB');
    s.dispatch([{ op: 'updateClip', clipId: 'fxB', set: { videoFx: { from: 1, to: c.duration } } }], 'Trecho');
    s.setSelection({ clipIds: ['fxB'] });
  });
  await page.waitForTimeout(150);
  const gr = await centerOf('[data-clip=fxB] [data-testid=fx-zone-video-r]');
  const grips = await ev(([x, y]) => {
    const box = (side) => document.querySelector(`[data-clip=fxB] [data-testid=fx-zone-video-${side}]`)?.getBoundingClientRect();
    const l = box('l');
    const r = box('r');
    const hit = document.elementFromPoint(x, y)?.dataset?.testid ?? '';
    return { l: l && [Math.round(l.width), Math.round(l.height)], r: r && [Math.round(r.width), Math.round(r.height)], hit };
  }, [gr.x, gr.y]);
  const pps = await ev(() => {
    const el = document.querySelector('[data-clip=fxB]');
    const c = window.__diretor.session.project.clips.find((x) => x.id === 'fxB');
    return el.getBoundingClientRect().width / c.duration;
  });
  await page.mouse.move(gr.x, gr.y);
  await page.mouse.down();
  await page.mouse.move(gr.x - 30, gr.y, { steps: 4 });
  await page.mouse.move(gr.x - 60, gr.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  const after = await ev(() => {
    const c = window.__diretor.session.project.clips.find((x) => x.id === 'fxB');
    return { from: c.videoFx?.from, to: c.videoFx?.to, dur: c.duration };
  });
  // Sem escolher: escondidas (não pegam o clique) até o mouse passar por cima do clipe.
  await ev(() => window.__diretor.session.setSelection({ clipIds: [] }));
  await page.mouse.move(gr.x, gr.y - 300);
  await page.waitForTimeout(80);
  const vis = () => ev(() => getComputedStyle(document.querySelector('[data-clip=fxB] [data-testid=fx-zone-video-l]')).visibility);
  const hidden = await vis();
  await page.mouse.move(gr.x - 120, gr.y);
  await page.waitForTimeout(80);
  const hovered = await vis();
  await page.mouse.move(gr.x, gr.y - 300);
  await scrollBack();
  check(
    'efeito dentro do clipe: as alças do começo e do fim têm a mesma área de pegar (alta como o clipe), a do fim pega no canto e arrastar encurta',
    grips.l && grips.r && grips.l[0] === grips.r[0] && grips.l[1] === grips.r[1] && grips.r[0] >= 16 && grips.r[1] >= 30 && grips.hit === 'fx-zone-video-r' &&
      Math.abs(after.from - 1) < 1e-6 && Math.abs(after.dur - 60 / pps - after.to) < 0.15 && hidden === 'hidden' && hovered === 'visible',
    JSON.stringify({ grips, after, pps: Math.round(pps), hidden, hovered }),
  );
  await ev(() => window.__diretor.session.undo());
  await ev(() => window.__diretor.session.undo());
}
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Câmera atravessando (botão Efeitos → Atravessar) ----------
// Fundo de grid, o título principal escolhido e um letreiro em cima: um clique faz a câmera atravessar o trecho do
// título. O primeiro quadro fica igual; no meio, tudo já cresceu; Ctrl+Z tira tudo de uma vez.
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([
    ...s.project.clips.map((c) => ({ op: 'removeClip', clipId: c.id })),
    { op: 'addBackground', background: 'grid-neon', at: 0, duration: 3, id: 'passBg' },
    { op: 'addClip', clip: { kind: 'title', id: 'passMain', text: 'NOVA ERA', start: 0, duration: 3 } },
    { op: 'addClip', clip: { kind: 'title', id: 'passTop', text: 'REC', start: 0, duration: 3 } },
    { op: 'setProperty', clipId: 'passTop', prop: 'y', value: -120 },
  ]);
  s.setSelection({ clipIds: ['passMain'] });
});
const passFlat0 = await fxSample(0);
const passFlat15 = await fxSample(1.5);
// A aba Luz: seis efeitos de luz; um clique põe na linha do tempo e muda a imagem.
await page.click('[data-testid=add-effect]');
await page.waitForSelector('[data-testid=effect-gallery]');
await page.click('[data-testid=fx-tab-light]');
await page.waitForSelector('[data-testid=fx-luz-vazando]');
const lightCount = await ev(() => document.querySelectorAll('[data-testid^=fx-luz-]').length);
await page.waitForTimeout(500);
await shot('efeitos-luz-galeria');
await page.click('[data-testid=fx-luz-vazando]');
const lightAdded = await ev(() => { const c = window.__diretor.session.project.clips.find((x) => x.kind === 'effect' && /^luz-/.test(x.effect.preset)); return c && { id: c.id, preset: c.effect.preset }; });
const lightDiff = meanDiff(await fxSample(1.5), passFlat15);
check('Efeitos → Luz: seis efeitos, e um clique ilumina o vídeo', lightCount === 6 && lightAdded?.preset === 'luz-vazando' && lightDiff > 2, JSON.stringify({ lightCount, lightAdded, lightDiff }));
await ev((id) => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: id }]), lightAdded?.id);
await ev(() => window.__diretor.session.setSelection({ clipIds: ['passMain'] }));
await page.click('[data-testid=add-effect]');
await page.waitForSelector('[data-testid=effect-gallery]');
await page.click('[data-testid=fx-tab-pass]');
await page.waitForSelector('[data-testid=fx-camera-pass]');
const passHint = (await page.textContent('[data-testid=effect-gallery] .hint'))?.trim();
const passTilesA = await fxTiles();
await page.waitForTimeout(500);
const passTilesB = await fxTiles();
await shot('camera-atravessando-1-galeria');
await page.click('[data-testid=fx-camera-pass]');
const passAdded = await ev(() => {
  const s = window.__diretor.session;
  const cam = s.project.clips.find((c) => c.kind === 'camera');
  return {
    cam: cam && { start: cam.start, duration: cam.duration, name: cam.name, sel: s.selection.clipIds[0] === cam.id, z: cam.props.z?.keyframes.length },
    threeD: s.project.clips.filter((c) => c.threeD).map((c) => c.id).sort(),
    label: s.past.at(-1)?.label,
    open: !!document.querySelector('[data-testid=effect-gallery]'),
  };
});
const passOn0 = await fxSample(0);
const passOn15 = await fxSample(1.5);
await shot('camera-atravessando-2-editor');
check(
  'câmera atravessando: aba Atravessar tocando; um clique no título escolhido põe a câmera no trecho dele, as camadas no 3D, e o primeiro quadro não muda',
  passHint === 'A câmera atravessa o clipe escolhido.' && passTilesA.length === 1 && passTilesA[0] > 0 && passTilesA[0] !== passTilesB[0] &&
    passAdded.cam?.start === 0 && passAdded.cam.duration === 3 && passAdded.cam.name === 'Câmera atravessando' && passAdded.cam.sel && passAdded.cam.z === 2 &&
    passAdded.threeD.join() === 'passBg,passMain,passTop' && passAdded.label === 'Câmera atravessando' && !passAdded.open &&
    meanDiff(passOn0, passFlat0) < 1.5 && meanDiff(passOn15, passFlat15) > 4,
  JSON.stringify({ passHint, passTilesA, passTilesB, passAdded, d0: meanDiff(passOn0, passFlat0).toFixed(2), d15: meanDiff(passOn15, passFlat15).toFixed(2) }),
);
await ev(() => window.__diretor.session.undo());
const passUndone = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'camera' || c.threeD).length);
check('câmera atravessando: Ctrl+Z tira a câmera e o 3D de uma vez', passUndone === 0, String(passUndone));
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- A IA confere o vídeo quadro a quadro (render de rascunho) ----------
// O caso da Televisão: duas imagens da "mesma" TV geradas separadas (a moldura e a tela mudam), uma depois da outra,
// e dois títulos seguidos com um buraco de um quadro. Antes de pedir o aceite, o render_draft renderiza o rascunho
// inteiro (com a etapa que ainda espera) e aponta a troca e a piscada; com uma imagem só e camadas por cima, passa.
const tvOff = join(out, 'tv desligada.png');
const tvOn = join(out, 'tv ligada.png');
const tvRoom = 'drawbox=x=0:y=270:w=640:h=90:color=0x5a4632:t=fill,drawbox=x=40:y=40:w=90:h=120:color=0x6e5a3c:t=fill';
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x3c3228:s=640x360', '-vf',
  `${tvRoom},drawbox=x=240:y=90:w=160:h=150:color=0x7a5028:t=fill,drawbox=x=262:y=112:w=116:h=106:color=0x141414:t=fill`, '-frames:v', '1', tvOff]);
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x3c3228:s=640x360', '-vf',
  `${tvRoom},drawbox=x=218:y=72:w=204:h=186:color=0xc8c8d2:t=fill,drawbox=x=250:y=100:w=140:h=130:color=0xe6e6e6:t=fill`, '-frames:v', '1', tvOn]);
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.settings = { width: 640, height: 360, fps: 30 };
  d.session.load(p, null);
  d.playback.seek(0);
});
await ev((f) => window.__diretor.importPaths(f), [tvOff, tvOn]);
const tvIds = await ev(() => {
  const s = window.__diretor.session;
  const media = s.project.media.filter((m) => m.still);
  const off = media.find((m) => m.name.includes('desligada'));
  const on = media.find((m) => m.name.includes('ligada') && !m.name.includes('desligada'));
  // Começa só com a TV desligada de 0 a 4 s (o que já estava gravado).
  const keep = s.project.clips.find((c) => c.kind === 'image' && c.mediaId === off?.id);
  s.dispatch([
    ...s.project.clips.filter((c) => c !== keep).map((c) => ({ op: 'removeClip', clipId: c.id })),
    { op: 'updateClip', clipId: keep.id, set: { start: 0, duration: 4 } },
  ]);
  return { off: off?.id, on: on?.id, base: keep?.id };
});
const renderDraft = async (args) => {
  let r = await client.callTool({ name: 'render_draft', arguments: args });
  let meta = JSON.parse(r.content[0].text);
  for (let i = 0; i < 8 && meta.state === 'pending'; i++) {
    r = await client.callTool({ name: 'render_draft', arguments: { checkId: meta.checkId } });
    meta = JSON.parse(r.content[0].text);
  }
  return { meta, images: r.content.filter((part) => part.type === 'image') };
};
const tvCtx = await tool('get_context');
const tvBad = await tool('propose_edit', {
  requestId: 'e2e-tv-quadro-a-quadro',
  baseRevision: tvCtx.revision,
  title: 'TV ligando',
  steps: [
    { label: 'TV ligada', ops: [
      { op: 'updateClip', clipId: tvIds.base, set: { duration: 2 } },
      { op: 'addClip', clip: { kind: 'image', id: 'tv-ligada-e2e', mediaId: tvIds.on, start: 2, duration: 2 } },
    ] },
    { label: 'Texto', ops: [
      { op: 'addClip', clip: { kind: 'title', id: 'tv-texto-1', text: 'TELEVISÃO', start: 0, duration: 1.4 } },
      { op: 'addClip', clip: { kind: 'title', id: 'tv-texto-2', text: 'TELEVISÃO', start: 1.4 + 1 / 30, duration: 4 - 1.4 - 1 / 30 } },
    ] },
  ],
});
const tvRevision = await ev(() => window.__diretor.session.project.revision);
const tvCheckBad = await renderDraft({ proposalId: tvBad.id });
const tvKinds = (meta) => (meta.issues ?? []).map((i) => `${i.kind}@${i.t}`).join(' ');
const tvTroca = tvCheckBad.meta.issues?.find((i) => i.kind === 'troca');
const tvPiscada = tvCheckBad.meta.issues?.find((i) => i.kind === 'piscada');
const tvUntouched = await ev((rev) => {
  const s = window.__diretor.session;
  return s.project.revision === rev && s.openProposal?.status === 'active' && !s.project.clips.some((c) => c.id === 'tv-ligada-e2e');
}, tvRevision);
check('IA renderiza o rascunho inteiro quadro a quadro (com a etapa que ainda espera) e acha a TV trocando de modelo e a piscada do texto',
  tvCheckBad.meta.state === 'done' && tvCheckBad.meta.frames === 120 && tvCheckBad.meta.fps === 30 && tvCheckBad.meta.ok === false &&
    tvTroca?.t === 2 && tvTroca.clipIds?.includes(tvIds.base) && tvTroca.clipIds?.includes('tv-ligada-e2e') && !!tvTroca.box &&
    Math.abs((tvPiscada?.t ?? -1) - 1.4) < 0.02 && tvCheckBad.images.length === 2 && tvCheckBad.images.every((i) => i.data.startsWith('iVBOR')) && tvUntouched,
  JSON.stringify({ state: tvCheckBad.meta.state, frames: tvCheckBad.meta.frames, issues: tvKinds(tvCheckBad.meta), error: tvCheckBad.meta.message, seconds: tvCheckBad.meta.seconds }));
if (tvCheckBad.images[0]) writeFileSync(join(out, 'quadro-a-quadro-1-folha.png'), Buffer.from(tvCheckBad.images[0].data, 'base64'));
if (tvCheckBad.images[1]) writeFileSync(join(out, 'quadro-a-quadro-2-avisos.png'), Buffer.from(tvCheckBad.images[1].data, 'base64'));
// O mesmo estado de novo: reaproveita a conferência pronta, sem renderizar outra vez.
const tvCheckAgain = await renderDraft({ proposalId: tvBad.id });
check('a mesma conferência pedida de novo volta na hora, com o mesmo checkId', tvCheckAgain.meta.checkId === tvCheckBad.meta.checkId && tvCheckAgain.meta.state === 'done', tvCheckAgain.meta.checkId);
// Dois trechos pedidos juntos: um espera o outro na fila (antes, o segundo cancelava o primeiro).
const tvTwo = await Promise.all([renderDraft({ proposalId: tvBad.id, start: 0, end: 1 }), renderDraft({ proposalId: tvBad.id, start: 2.5, end: 3.5 })]);
check('dois render_draft juntos: os dois terminam, um de cada vez', tvTwo.every((r) => r.meta.state === 'done' && r.meta.frames === 30 && r.images.length >= 1), JSON.stringify(tvTwo.map((r) => [r.meta.state, r.meta.frames, r.meta.error, r.meta.message])));
// O conserto: uma imagem só para a TV e a tela acesa como uma forma por cima; os títulos emendados.
await tool('cancel_proposal', { proposalId: tvBad.id });
const tvGood = await tool('propose_edit', {
  requestId: 'e2e-tv-quadro-a-quadro-2',
  baseRevision: tvCtx.revision,
  title: 'TV ligando (mesma TV)',
  steps: [
    { label: 'Tela acesa', ops: [
      { op: 'addClip', clip: { kind: 'shape', id: 'tv-tela-e2e', start: 2, duration: 2, shape: { type: 'rect', width: 116, height: 106, color: '#e6e6e6' } } },
    ] },
    { label: 'Texto', ops: [
      { op: 'addClip', clip: { kind: 'title', id: 'tv-texto-1', text: 'TELEVISÃO', start: 0, duration: 1.4 } },
      { op: 'addClip', clip: { kind: 'title', id: 'tv-texto-2', text: 'TELEVISÃO', start: 1.4, duration: 2.6 } },
    ] },
  ],
});
const tvCheckGood = await renderDraft({ proposalId: tvGood.id });
check('com a mesma TV do começo ao fim e o texto emendado, a conferência quadro a quadro passa',
  tvCheckGood.meta.state === 'done' && tvCheckGood.meta.ok === true && tvCheckGood.meta.issues?.length === 0 && tvCheckGood.images.length === 1,
  JSON.stringify({ issues: tvKinds(tvCheckGood.meta), error: tvCheckGood.meta.message }));
await tool('cancel_proposal', { proposalId: tvGood.id });
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Motion 3D (Shift+5): imagem, camadas no 3D, câmera, gizmo, keyframes, MP4 e Claude ----------
// O mesmo quadro parado da tela Cor (vídeo A) e um PNG (testsrc2 320x160) por cima, num projeto 640x360.
const logoPng = join(out, 'logo 3d.png');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x160:rate=1', '-frames:v', '1', logoPng]);
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 640, height: 360, fps: 30 };
  d.session.load(p, null);
  d.playback.seek(0);
});
await ev((f) => window.__diretor.importPaths(f), [corA, logoPng]);
const m3 = await ev(() => {
  const s = window.__diretor.session;
  const img = s.project.clips.find((c) => c.kind === 'image');
  const med = s.project.media.find((m) => m.still);
  return {
    v: s.project.clips.find((c) => c.kind === 'video')?.id,
    img: img?.id,
    track: s.project.tracks.find((t) => t.id === img?.trackId)?.kind,
    size: med ? `${med.width}x${med.height}` : null,
    lanes: [...document.querySelectorAll('.tl-head .name')].map((n) => n.textContent),
  };
});
check('importar um PNG põe a imagem na faixa Gráficos, que aparece na linha do tempo', !!m3.img && m3.track === 'graphics' && m3.size === '320x160' && m3.lanes.includes('Gráficos'), JSON.stringify(m3));
await ev((ids) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: ids.img, set: { duration: 3 } }, { op: 'setProperty', clipId: ids.img, prop: 'x', value: 120 }]), m3);
const framePng = async (name, t = 1) => {
  await ev((x) => window.__diretor.playback.seek(x), t);
  await settled();
  await page.waitForTimeout(150);
  const file = join(out, `${name}.png`);
  writeFileSync(file, Buffer.from((await ev(() => window.__diretor.colorActions.frame(1))).split(',')[1], 'base64'));
  return file;
};
const flatPng = await framePng('motion plano');
// Ligar o 3D com a câmera padrão não muda a imagem (cada camada cai nos mesmos pixels da tela Editar).
await ev((ids) => window.__diretor.session.dispatch([ids.v, ids.img].map((clipId) => ({ op: 'updateClip', clipId, set: { threeD: true } }))), m3);
const d3Png = await framePng('motion 3d ligado');
const has3d = await ev(() => window.__diretor.motionActions.available());
if (has3d) {
  const db = psnr(flatPng, d3Png);
  const by = await ev(() => window.__diretor.scene3dPass.last);
  check('ligar o 3D (câmera padrão) não muda a imagem: o vídeo e o PNG ficam onde estavam', db > 34 && by === 'gl', `${db.toFixed(1)} dB, por ${by}`);
  // A placa de vídeo cai e não abre de novo: aviso, letra presa escondida (não chapada), exportação esperando; depois volta.
  await ev(() =>
    window.__diretor.session.dispatch([
      { op: 'addClip', clip: { kind: 'shape', id: 'guia3d', start: 0, duration: 2, threeD: true, shape: { type: 'rect', width: 60, height: 60, color: '#ff0000' } } },
      { op: 'setProperty', clipId: 'guia3d', prop: 'z', value: -900 },
      { op: 'addClip', clip: { kind: 'title', id: 'preso3d', text: 'PRESO', start: 0, duration: 2, threeD: true, parentId: 'guia3d', style: { fontSize: 200, color: '#ff00ff' } } },
    ]),
  );
  const before3d = await framePng('3d antes de cair');
  await ev(() => {
    const P = OffscreenCanvas.prototype;
    const get = P.getContext;
    window.__placa = { fora: true, volta: () => (P.getContext = get) };
    P.getContext = function (kind, ...a) {
      return window.__placa.fora && /webgl/.test(kind) ? null : get.call(this, kind, ...a);
    };
    window.__diretor.scene3dPass.renderer.getContext().getExtension('WEBGL_lose_context').loseContext();
  });
  await page.waitForTimeout(100);
  const down3d = await framePng('3d caiu', 1.1);
  const note3d = await page.getByTestId('no3d-note').first().waitFor({ timeout: 5000 }).then(() => true, () => false);
  await shot('3d parou aviso');
  setTimeout(() => ev(() => (window.__placa.fora = false)).catch(() => {}), 1200);
  const cut3d = await ev((p) => {
    const d = window.__diretor;
    const pr = structuredClone(d.session.project);
    return d.exportProject(pr, { outPath: p, output: { width: 640, height: 360, fps: 10, videoBitrate: 0, audioBitrate: 128, quickSync: false } });
  }, join(out, '3d voltou.mp4'));
  const back3d = await page.getByTestId('no3d-note').waitFor({ state: 'detached', timeout: 25_000 }).then(() => true, () => false);
  const after3d = await framePng('3d depois de voltar');
  await ev(() => window.__placa.volta());
  const same3d = psnr(before3d, after3d);
  check('3D que para: a prévia avisa e esconde a letra presa, volta sozinho sem fechar o app, e a exportação espera ele voltar', note3d && back3d && cut3d.ok && same3d > 45 && psnr(before3d, down3d) < 40, JSON.stringify({ note3d, back3d, cut: cut3d.ok || cut3d.error, same3d, down: psnr(before3d, down3d) }));
  await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'preso3d' }, { op: 'removeClip', clipId: 'guia3d' }]));
  // Volume da imagem: de frente ela fica igual; virada quase de lado, aparece a lateral (não some como um cartão).
  const vol = (ops) => ev((o) => window.__diretor.session.dispatch(o), ops);
  await vol([{ op: 'updateClip', clipId: m3.img, set: { solid: { depth: 40 } } }]);
  const volFront = await framePng('motion imagem com volume de frente');
  await vol([{ op: 'setProperty', clipId: m3.img, prop: 'rotY', value: 80 }]);
  const volSide = await framePng('motion imagem com volume de lado');
  await vol([{ op: 'updateClip', clipId: m3.img, set: { solid: null } }]);
  const flatSide = await framePng('motion imagem plana de lado');
  for (let i = 0; i < 3; i++) await ev(() => window.__diretor.session.undo());
  const volBack = await ev((id) => {
    const c = window.__diretor.session.project.clips.find((x) => x.id === id);
    return { solid: c.solid ?? null, rotY: c.props.rotY?.value ?? 0 };
  }, m3.img);
  const dbFront = psnr(volFront, d3Png);
  const dbSide = psnr(volSide, flatSide);
  check(
    'imagem com volume: de frente fica igual à plana; virada de lado mostra a lateral (Ctrl+Z desfaz)',
    dbFront > 34 && dbSide < 32 && volBack.solid === null && volBack.rotY === 0,
    `de frente ${dbFront.toFixed(1)} dB · de lado contra a plana ${dbSide.toFixed(1)} dB · ${JSON.stringify(volBack)}`,
  );
  // Imagem 3D com máscara: o recorte e a textura dela só são refeitos quando a máscara muda. Refazer a imagem inteira e
  // subir para a placa em todo quadro (várias camadas de 2048 px) deixava a prévia tocando a 7 quadros por segundo.
  // Máscara grande (mais de 3/4 da imagem): a imagem vai inteira para a placa (320×160). Máscara fina vai só com o
  // pedaço que aparece: esse caso é o das 70 faixas, logo abaixo.
  await vol([{ op: 'setMask', clipId: m3.img, template: 'ellipse', set: { maskW: 90, maskH: 90 } }]);
  // Conta as subidas da imagem (320×160) para a placa, na prévia e no quadro pedido.
  await ev(() => {
    const protos = [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype];
    window.__uploads = { n: 0, undo: protos.map((pr) => ({ pr, ti: pr.texImage2D, ts: pr.texSubImage2D })) };
    const count = (fn) =>
      function (...a) {
        const s = a[a.length - 1];
        if (s && typeof s === 'object' && s.width === 320 && s.height === 160) window.__uploads.n++;
        return fn.apply(this, a);
      };
    for (const { pr, ti, ts } of window.__uploads.undo) {
      pr.texImage2D = count(ti);
      pr.texSubImage2D = count(ts);
    }
  });
  const uploadsSince = async (fn) => {
    await ev(() => (window.__uploads.n = 0));
    const png = await fn();
    await page.waitForTimeout(200);
    return { n: await ev(() => window.__uploads.n), png };
  };
  const frame1 = () => ev(() => window.__diretor.colorActions.frame(1));
  await ev((x) => window.__diretor.playback.seek(x), 1);
  await settled();
  const upFirst = await uploadsSince(frame1);
  const upAgain = await uploadsSince(async () => {
    await ev((x) => window.__diretor.playback.seek(x), 1.2);
    await settled();
    await ev((x) => window.__diretor.playback.seek(x), 1);
    await settled();
    return frame1();
  });
  const upChanged = await uploadsSince(async () => {
    await vol([{ op: 'setMask', clipId: m3.img, set: { maskW: 96 } }]);
    await settled();
    return frame1();
  });
  await ev(() => {
    for (const { pr, ti, ts } of window.__uploads.undo) {
      pr.texImage2D = ti;
      pr.texSubImage2D = ts;
    }
  });
  check(
    'imagem 3D com máscara: o recorte só sobe de novo para a placa quando a máscara muda (redesenhar o mesmo quadro não sobe nada)',
    upAgain.n === 0 && upChanged.n >= 1 && upAgain.png === upFirst.png && upChanged.png !== upAgain.png,
    `subidas: mesmo quadro ${upAgain.n}, máscara mudada ${upChanged.n} · imagem igual ${upAgain.png === upFirst.png} · mudou ${upChanged.png !== upAgain.png}`,
  );
  // Dezenas de camadas 3D recortadas no mesmo quadro (o logo partido em faixas): os guardados das máscaras, dos recortes e
  // da cena 3D tinham teto de 16, 32 e 48 e jogavam fora, a cada quadro, o que o quadro seguinte pedia de novo (a prévia
  // tocava a 3 quadros por segundo mesmo em Leve). Com 70 camadas, redesenhar o quadro não pinta máscara nem cria canvas.
  const faixaMedia = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id).mediaId, m3.img);
  const faixas = [];
  for (let i = 0; i < 35; i++) {
    faixas.push({ op: 'addClip', clip: { kind: 'image', id: `faixa-img-${i}`, mediaId: faixaMedia, start: 0, duration: 3, threeD: true } });
    faixas.push({ op: 'addClip', clip: { kind: 'shape', id: `faixa-forma-${i}`, start: 0, duration: 3, threeD: true, shape: { type: 'rect', width: 300, height: 300, color: '#ff2bd6' } } });
  }
  for (let i = 0; i < 35; i++) for (const clipId of [`faixa-img-${i}`, `faixa-forma-${i}`]) faixas.push({ op: 'setMask', clipId, template: 'rect', set: { maskW: 20 + i * 2, maskH: 10, maskY: -40 + i * 2 } });
  await vol(faixas);
  // Conta só dentro do desenho do quadro (síncrono): a miniatura do projeto e outras coisas do app criam canvas por conta
  // própria, a qualquer hora.
  await ev(() => {
    const h = (window.__heavy = { on: false, put: 0, canvases: 0, undo: [] });
    const P = OffscreenCanvasRenderingContext2D.prototype;
    const put = P.putImageData;
    P.putImageData = function (...a) {
      if (h.on) h.put++;
      return put.apply(this, a);
    };
    const OC = window.OffscreenCanvas;
    window.OffscreenCanvas = class extends OC {
      constructor(w, hh) {
        super(w, hh);
        if (h.on) h.canvases++;
      }
    };
    h.undo = () => {
      P.putImageData = put;
      window.OffscreenCanvas = OC;
    };
  });
  const heavyFrame = () =>
    ev(() => {
      const h = window.__heavy;
      Object.assign(h, { on: true, put: 0, canvases: 0 });
      try {
        return { png: window.__diretor.colorActions.frame(1), put: h.put, canvases: h.canvases };
      } finally {
        h.on = false;
      }
    });
  await ev((x) => window.__diretor.playback.seek(x), 1);
  await settled();
  const heavyFirst = await heavyFrame();
  // Outro quadro na prévia e de volta: o desenho da prévia usa os mesmos guardados.
  await ev((x) => window.__diretor.playback.seek(x), 1.2);
  await settled();
  await ev((x) => window.__diretor.playback.seek(x), 1);
  await settled();
  const heavyAgain = await heavyFrame();
  // Cada faixa vai para a placa só com o pedaço que a máscara mostra (a imagem inteira, em dezenas de faixas de um logo
  // de 2048 px, passava de 2 GB por quadro parado e travava o app a cada clique), e o quadro fica igual ao da imagem
  // inteira.
  const strip = await ev(() => {
    const e = window.__diretor.scene3dPass.entries.get('faixa-img-3');
    return { w: e?.texW, h: e?.texH };
  });
  const wholeFrame = await ev(() => {
    window.__diretor.maskCropping.enabled = false;
    try {
      return window.__diretor.colorActions.frame(1);
    } finally {
      window.__diretor.maskCropping.enabled = true;
    }
  });
  const cropPng = join(out, 'faixas-pedaco.png');
  const wholePng = join(out, 'faixas-inteira.png');
  writeFileSync(cropPng, Buffer.from(heavyFirst.png.split(',')[1], 'base64'));
  writeFileSync(wholePng, Buffer.from(wholeFrame.split(',')[1], 'base64'));
  const cropPsnr = psnr(cropPng, wholePng);
  check(
    'faixas finas: cada camada recortada vai para a placa só com o pedaço que a máscara mostra, e o quadro fica igual ao da imagem inteira',
    strip.w > 0 && strip.h > 0 && strip.w * strip.h <= 0.5 * 320 * 160 && cropPsnr >= 60,
    `pedaço ${strip.w}×${strip.h} (imagem 320×160) · PSNR ${cropPsnr} dB`,
  );
  await ev(() => window.__heavy.undo());
  await ev(() => window.__diretor.session.undo());
  const faixasLeft = await ev(() => window.__diretor.session.project.clips.filter((c) => c.id.startsWith('faixa-')).length);
  check(
    'muitas camadas 3D recortadas (70 faixas): redesenhar o quadro não pinta máscara nem cria canvas (nada é jogado fora a cada quadro)',
    heavyAgain.put === 0 && heavyAgain.canvases === 0 && heavyAgain.png === heavyFirst.png && faixasLeft === 0,
    `de novo: ${heavyAgain.put} máscaras pintadas, ${heavyAgain.canvases} canvas novos · imagem igual ${heavyAgain.png === heavyFirst.png} · sobrou ${faixasLeft}`,
  );
  await vol([{ op: 'setMask', clipId: m3.img, remove: true }]);
} else skip('3D sem mudar a imagem', 'sem WebGL neste sistema');

// A tela pelo Shift+5: lista das camadas na agulha, cada uma com o 3D ligado.
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Shift+Digit5');
const motionOpen = await page.waitForSelector('[data-testid=motion-page]', { timeout: 5000 }).then(() => true).catch(() => false);
const motionLayers = await ev(() => window.__diretor.motionActions.layers());
check('Shift+5 abre a tela Motion 3D com as camadas da agulha e o botão 3D', motionOpen && motionLayers.length === 2 && motionLayers.every((l) => l.threeD), JSON.stringify(motionLayers));

// + Texto: texto 3D com volume (fonte embutida), selecionado e com as propriedades dele.
await page.click('[data-testid=add-text3d]');
const t3 = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === s.selection.clipIds[0]);
  return c && { id: c.id, kind: c.kind, threeD: c.threeD, solid: c.solid, props: !!document.querySelector('[data-testid=motion-props]') };
});
check('+ Texto cria um texto 3D com volume (profundidade 40, chanfro 6, brilho) e o seleciona', t3?.kind === 'title' && t3.threeD === true && t3.solid?.depth === 40 && t3.solid?.material === 'brilho' && t3.props, JSON.stringify(t3));
const textId = t3?.id;
await ev((id) => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: id, prop: 'y', value: -90 }]), textId);
await page.waitForTimeout(300);

// Gizmo: arrastar a seta X anda o texto para a direita, num passo só de desfazer.
const xBefore = await ev((id) => window.__diretor.session.view.clips.find((c) => c.id === id).props.x?.value ?? 0, textId);
// A tela mede o quadro por ResizeObserver: depois de escolher o texto (o painel dele aparece) e mudar o Y, o gizmo ainda
// pode andar um pouco no Windows do CI. Espera a seta parar no mesmo lugar antes de pegar nela.
const stableBox = async (sel) => {
  let prev = null;
  for (let i = 0; i < 40; i++) {
    const b = await page.locator(sel).boundingBox().catch(() => null);
    if (b && prev && Math.abs(b.x - prev.x) < 0.5 && Math.abs(b.y - prev.y) < 0.5 && Math.abs(b.width - prev.width) < 0.5 && Math.abs(b.height - prev.height) < 0.5) return b;
    prev = b;
    await page.waitForTimeout(100);
  }
  return prev;
};
const arrow = await stableBox('[data-testid=gizmo-x] line.hit');
let gizmoHit = null;
if (arrow) {
  const sx = arrow.x + arrow.width * 0.7;
  const sy = arrow.y + arrow.height / 2;
  gizmoHit = await ev(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    return el ? `${el.tagName}.${el.getAttribute('class') ?? ''} em ${el.closest('[data-testid]')?.getAttribute('data-testid') ?? '?'}` : null;
  }, [sx, sy]);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 40, sy, { steps: 4 });
  await page.mouse.move(sx + 80, sy, { steps: 4 });
  await page.mouse.up();
}
const afterGizmo = await ev((id) => ({ x: window.__diretor.session.view.clips.find((c) => c.id === id).props.x?.value ?? 0, label: window.__diretor.session.past.at(-1)?.label }), textId);
check('arrastar a seta X do gizmo anda o texto para a direita (um passo de desfazer)', !!arrow && afterGizmo.x - xBefore > 40 && afterGizmo.label === 'Mover no 3D', `${xBefore} → ${afterGizmo.x} (${afterGizmo.label}) · seta ${JSON.stringify(arrow)} · no ponto: ${gizmoHit}`);
// Soltar logo depois de mover, antes de a tela redesenhar (computador ocupado): o movimento não se perde.
if (arrow) {
  const from = afterGizmo.x;
  const now = await stableBox('[data-testid=gizmo-x] line.hit');
  const at = [now.x + now.width * 0.7, now.y + now.height / 2];
  await page.mouse.move(...at);
  await page.mouse.down();
  await ev(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    for (const [type, dx] of [['pointermove', -30], ['pointermove', -60], ['pointerup', -60]]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x + dx, clientY: y }));
  }, at);
  await page.mouse.up();
  const quick = await ev((id) => window.__diretor.session.view.clips.find((c) => c.id === id).props.x?.value ?? 0, textId);
  check('gizmo: arrastar e soltar bem rápido também anda o texto', from - quick > 30, `${from} → ${quick}`);
}
// O anel gira: para o lado gira no Y.
const ring = await page.locator('[data-testid=gizmo-ring]').boundingBox().catch(() => null);
if (ring) {
  const rx = ring.x + ring.width / 2;
  const ry = ring.y + ring.height - 1;
  await page.mouse.move(rx, ry);
  await page.mouse.down();
  await page.mouse.move(rx + 30, ry, { steps: 3 });
  await page.mouse.move(rx + 60, ry, { steps: 3 });
  await page.mouse.up();
}
const rotAfter = await ev((id) => window.__diretor.session.view.clips.find((c) => c.id === id).props.rotY?.value ?? 0, textId);
check('arrastar o anel amarelo gira o texto no eixo Y', !!ring && Math.abs(rotAfter) >= 10, `giro Y ${rotAfter}°`);

// Losango do Giro: um ponto em X, Y e Z no instante; depois outro, e a suavização Mola em todos.
await ev(() => window.__diretor.playback.seek(0.2));
await page.click('[data-testid=kf-rotX-rotY-rotZ]');
await ev(() => window.__diretor.playback.seek(1.2));
await ev((id) => window.__diretor.session.dispatch([{ op: 'setKeyframe', clipId: id, prop: 'rotY', t: 1.2, v: 0 }]), textId);
await page.click('[data-testid=curve-picker]');
await page.click('[data-testid=ease-spring]');
const kfs = await ev((id) => {
  const c = window.__diretor.session.view.clips.find((x) => x.id === id);
  return { rotX: c.props.rotX?.keyframes.length, rotY: c.props.rotY?.keyframes.map((k) => `${k.t}:${k.ease}`), rows: document.querySelectorAll('[data-testid=key]').length };
}, textId);
check('o losango do Giro põe pontos em X, Y e Z, e Mola vale para os pontos da camada', kfs.rotX === 1 && kfs.rotY?.length === 2 && kfs.rotY.every((k) => k.endsWith('spring')) && kfs.rows >= 4, JSON.stringify(kfs));
// Curvas: a galeria tem as 14 prontas; arrastar a bolinha do começo no editor grava uma curva própria em
// todos os pontos da camada (um passo de desfazer), e Ctrl+Z volta para a Mola.
const tiles = await page.locator('.curve-tile').count();
const knob = await page.locator('[data-testid=curve-handle-start]').boundingBox().catch(() => null);
if (knob) {
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(knob.x + knob.width / 2 - 20, knob.y - 30, { steps: 4 });
  await page.mouse.move(knob.x + knob.width / 2 - 40, knob.y - 70, { steps: 4 });
  await page.mouse.up();
}
const custom = await ev((id) => {
  const c = window.__diretor.session.view.clips.find((x) => x.id === id);
  return { eases: Object.values(c.props).flatMap((ap) => ap.keyframes.map((k) => k.ease)), curve: c.props.rotY.keyframes[0].curve ?? null, label: window.__diretor.session.past.at(-1)?.label };
}, textId);
await ev(() => window.__diretor.session.undo());
const curveUndone = await ev((id) => window.__diretor.session.view.clips.find((x) => x.id === id).props.rotY.keyframes.map((k) => k.ease), textId);
check(
  'curvas: 14 prontas na galeria e a bolinha do começo grava uma curva própria em todos os pontos (Ctrl+Z volta à Mola)',
  tiles === 14 && custom.eases.every((e) => e === 'custom') && !!custom.curve && custom.curve[1] > 0.4 && custom.label === 'Curva de todos: personalizada' && curveUndone.every((e) => e === 'spring'),
  `${tiles} curvas · ${JSON.stringify(custom)} · depois de desfazer ${curveUndone}`,
);
await page.keyboard.press('Escape');
// Na vista Curvas, o ponto final mostra e edita as alças do trecho de chegada.
await page.click('[data-testid=keys-curves]');
await ev((id) => {
  const c = window.__diretor.session.view.clips.find((x) => x.id === id);
  window.__diretor.session.setSelection({ clipIds: [id], keyframe: { clipId: id, prop: 'rotY', keyframeId: c.props.rotY.keyframes[1].id } });
}, textId);
await page.waitForTimeout(150);
const ch = await page.locator('[data-testid=curve-key-handle-end]').boundingBox().catch(() => null);
if (ch) {
  await page.mouse.move(ch.x + ch.width / 2, ch.y + ch.height / 2);
  await page.mouse.down();
  await page.mouse.move(ch.x + ch.width / 2 - 15, ch.y + ch.height / 2 + 12, { steps: 4 });
  await page.mouse.move(ch.x + ch.width / 2 - 30, ch.y + ch.height / 2 + 25, { steps: 4 });
  await page.mouse.up();
}
const segCurve = await ev((id) => {
  const c = window.__diretor.session.view.clips.find((x) => x.id === id);
  return { rotY: c.props.rotY.keyframes.map((k) => [k.ease, k.curve ?? null]), others: Object.entries(c.props).filter(([n]) => n !== 'rotY').flatMap(([, ap]) => ap.keyframes.map((k) => k.ease)) };
}, textId);
await shot('motion-curvas-alcas');
check(
  'na vista Curvas, as alças do ponto final mudam só a curva de chegada',
  !!ch && segCurve.rotY[0][0] === 'custom' && !!segCurve.rotY[0][1] && segCurve.rotY[1][0] === 'spring' && segCurve.others.every((e) => e === 'spring'),
  JSON.stringify(segCurve),
);
await page.click('[data-testid=keys-list]');
await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), textId);
// Delete com um ponto escolhido na lista tira só ele.
await page.locator('[data-testid=key]').first().click();
await ev(() => document.activeElement?.blur?.());
await page.keyboard.press('Delete');
const afterDel = await ev((id) => {
  const c = window.__diretor.session.view.clips.find((x) => x.id === id);
  return { clip: !!c, total: c ? Object.values(c.props).reduce((n, ap) => n + ap.keyframes.length, 0) : -1 };
}, textId);
check('Delete na tela Motion 3D tira só o ponto escolhido (a camada fica)', afterDel.clip && afterDel.total === 3, JSON.stringify(afterDel));

// Animações prontas: na tela Editar, a galeria mostra cada uma se mexendo e um clique aplica (Vir da esquerda
// começa um quadro inteiro à esquerda e termina no lugar); Ctrl+Z desfaz num passo.
await ev(() => window.__diretor.pages.set('editar'));
await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), textId);
await page.click('.tabs >> text=Propriedades').catch(() => undefined);
await page.waitForSelector('[data-testid=anim-enterLeft]', { timeout: 10_000 }).catch(() => undefined);
// Quantos quadrinhos da galeria já estão desenhados; com `wait`, só responde quando bastam (senão, false).
const galleryDrawn = (wait) => {
  const tiles = document.querySelectorAll('[data-testid=anim-gallery] .anim-tile');
  let moving = 0;
  for (const cv of document.querySelectorAll('[data-testid=anim-gallery] canvas')) {
    const x = cv.getContext('2d');
    const d = x.getImageData(0, 0, cv.width, cv.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 150) lit++;
    if (lit > 20) moving++;
  }
  const info = { tiles: tiles.length, drawn: moving };
  return !wait || (info.tiles >= 6 && info.drawn >= Math.min(4, info.tiles)) ? info : false;
};
// Espera os quadrinhos se desenharem: no Windows do CI, logo depois de trocar de tela, os primeiros quadros da galeria
// chegam a atrasar (com uma espera fixa de 400 ms, às vezes só 3 de 15 estavam desenhados).
const galleryInfo =
  (await page
    .waitForFunction(galleryDrawn, true, { timeout: 5000 })
    .then((h) => h.jsonValue())
    .catch(() => null)) ?? (await ev(galleryDrawn, false));
const xNow = await ev((id) => window.__diretor.session.view.clips.find((c) => c.id === id).props.x.value, textId);
await page.click('[data-testid=anim-enterLeft]').catch(() => undefined);
const entered = await ev((id) => {
  const d = window.__diretor;
  const c = d.session.view.clips.find((x) => x.id === id);
  return { W: d.session.view.settings.width, kf: c.props.x.keyframes.map((k) => [k.t, k.v, k.group]), label: d.session.past.at(-1)?.label };
}, textId);
await shot('animacoes-galeria-editar');
await ev(() => window.__diretor.session.undo());
const enteredUndone = await ev((id) => window.__diretor.session.view.clips.find((c) => c.id === id).props.x.keyframes.length, textId);
check(
  'animações prontas: a galeria desenha cada uma e Vir da esquerda entra de fora do quadro (Ctrl+Z desfaz)',
  galleryInfo.tiles >= 6 &&
    galleryInfo.drawn >= Math.min(4, galleryInfo.tiles) &&
    entered.kf.length === 2 &&
    Math.abs(entered.kf[0][1] - (xNow - entered.W)) < 1 &&
    Math.abs(entered.kf[1][1] - xNow) < 1 &&
    entered.kf[0][2] === 'entrada' &&
    entered.label === 'Animação: Vir da esquerda' &&
    enteredUndone === 0,
  `${JSON.stringify(galleryInfo)} · ${JSON.stringify(entered)} · depois de desfazer ${enteredUndone}`,
);
await ev(() => window.__diretor.pages.set('motion'));
await page.waitForTimeout(300);

// Câmera: + Câmera cobre o projeto; com giro e zoom, a imagem muda. Vistas de fora mostram a cena.
await page.click('[data-testid=add-camera]');
const camId = await ev(() => window.__diretor.session.selection.clipIds[0]);
await ev((id) => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: id, prop: 'rotY', value: 18 }, { op: 'setProperty', clipId: id, prop: 'zoom', value: 120 }]), camId);
await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), textId);
await ev((id) => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: id, prop: 'rotX', value: 15 }, { op: 'updateClip', clipId: id, set: { solid: { material: 'metal' } } }]), textId);
// O PNG ganha volume também: o MP4 e o compositor da placa (abaixo) conferem a imagem 3D com lateral.
await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { solid: { depth: 30 } } }]), m3.img);
await ev(() => window.__diretor.playback.seek(1.5));
await settled();
await page.waitForTimeout(300);
await shot('motion-1-camera');
const camPng = await framePng('motion camera', 1.5);
const camDiff = has3d ? psnr(camPng, d3Png) : 99;
check('a câmera girada e com zoom muda a imagem (o 3D é visto por ela)', !has3d || camDiff < 25, `${camDiff.toFixed(1)} dB contra a câmera padrão`);
for (const v of ['top', 'side']) {
  await page.click(`[data-testid=view-${v}]`);
  await page.waitForTimeout(400);
}
const sideInk = await ev(() => {
  const c = document.querySelector('[data-testid=motion-canvas]');
  const g = document.createElement('canvas');
  g.width = 64;
  g.height = 36;
  const x = g.getContext('2d');
  x.drawImage(c, 0, 0, 64, 36);
  const d = x.getImageData(0, 0, 64, 36).data;
  let lit = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 150) lit++;
  return lit;
});
await shot('motion-2-vista-de-lado');
check('a vista de Lado desenha a cena de fora (chão, camadas e a câmera)', !has3d || sideInk > 10, `${sideInk} pontos claros`);
await page.click('[data-testid=view-camera]');

// O MP4 sai com o mesmo 3D da prévia (texto com volume, imagem e vídeo vistos pela câmera).
const m3Out = join(out, 'motion 3d exportado.mp4');
const m3Exp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), m3Out);
const m3ExpPng = join(out, 'motion-exportado-q45.png');
const prevM3 = await framePng('motion previa q45', 45 / 30);
if (m3Exp?.ok !== false && existsSync(m3Out)) frameOf(m3Out, 45, m3ExpPng);
const m3Db = existsSync(m3ExpPng) ? psnr(m3ExpPng, prevM3) : 0;
// O quadro girado tem muita borda fina (o testsrc2 em diagonal): o H.264 perde mais que num quadro reto. Contra a câmera
// padrão (sem o 3D girado), a diferença tem de ser bem maior que a da compressão.
const m3VsFlat = existsSync(m3ExpPng) ? psnr(m3ExpPng, d3Png) : 99;
check('o MP4 sai com o mesmo 3D da prévia', m3Db > 25 && m3VsFlat < m3Db - 8, `${m3Db.toFixed(1)} dB (contra a câmera padrão: ${m3VsFlat.toFixed(1)} dB)`);
// Tocando, o compositor da placa usa a mesma imagem 3D.
const m3Both = await ev(() => window.__diretor.compareCompositors(1));
if (m3Both && has3d) {
  const glPng = join(out, 'motion-compositor-placa.png');
  const cpuPng = join(out, 'motion-compositor-canvas.png');
  writeFileSync(glPng, Buffer.from(m3Both.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(m3Both.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  check('tocando, o compositor da placa mostra o mesmo 3D do quadro parado', db > 33, `${db.toFixed(1)} dB`);
} else skip('compositor da placa com 3D', 'sem WebGL neste sistema');

// O Claude anima e mexe na câmera em rascunho: o texto entra girando (mola) e a câmera aproxima.
const m3Ctx = await tool('get_context');
const m3Prop = await tool('propose_edit', {
  requestId: 'e2e-motion',
  baseRevision: m3Ctx.revision,
  title: 'Texto girando e câmera aproximando',
  steps: [
    { label: 'Texto gira no eixo Y', ops: [{ op: 'clearKeyframes', clipId: textId }, { op: 'animate', clipId: textId, preset: 'spinIn', duration: 0.8 }] },
    { label: 'Câmera aproxima', ops: [{ op: 'animate', clipId: camId, preset: 'pushIn' }] },
  ],
});
await page.waitForSelector('[data-testid=discard]', { timeout: 10_000 }).catch(() => null);
const m3Draft = await ev((id) => {
  const s = window.__diretor.session;
  const k = (p) => p.clips.find((c) => c.id === id)?.props.rotY?.keyframes ?? [];
  return { saved: k(s.project).length, draft: k(s.view).map((x) => `${x.t}:${x.ease}`) };
}, textId);
await ev(() => window.__diretor.playback.seek(0.3));
await settled();
await page.waitForTimeout(300);
await shot('motion-3-rascunho-do-claude');
check('o Claude propõe o texto girando com mola em rascunho (o projeto só muda ao aceitar)', m3Prop.status === 'active' && m3Draft.draft.length === 2 && m3Draft.draft[0].endsWith('spring'), JSON.stringify(m3Draft));
await page.click('[data-testid=accept]').catch(() => undefined);
await page.waitForTimeout(300);
await page.click('[data-testid=accept]').catch(() => undefined);
const m3Done = await ev((ids) => {
  const p = window.__diretor.session.project;
  const t = p.clips.find((c) => c.id === ids.t);
  const c = p.clips.find((x) => x.id === ids.c);
  return { spin: t.props.rotY?.keyframes.length, zoom: c.props.zoom?.keyframes.map((k) => Math.round(k.v)) };
}, { t: textId, c: camId });
check('aceitar as duas etapas grava o giro do texto e a câmera aproximando', m3Done.spin === 2 && m3Done.zoom?.length === 2 && m3Done.zoom[1] === 150, JSON.stringify(m3Done));
await page.click('[data-testid=page-editar]');
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Máscaras e rastreio (tela Editar): modelos, alças, prévia × MP4, placa de vídeo, rastrear e Claude ----------
// Um quadrado com desenho (testsrc2 80x80) andando sobre um fundo liso: de (100, 140) a (300, 200) em 3 s, num 640x360.
const trkVideo = join(out, 'rastreio quadrado.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x2a3440:s=640x360:r=30:d=3', '-f', 'lavfi', '-i', 'testsrc2=s=80x80:r=30:d=3', '-filter_complex', "[0][1]overlay=x='100+t*200/3':y='140+t*20'", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-t', '3', trkVideo]);
// Um vídeo longo (60 s) para o cancelar pegar o rastreio no meio.
const trkLong = join(out, 'rastreio longo.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x2a3440:s=640x360:r=30:d=60', '-f', 'lavfi', '-i', 'testsrc2=s=80x80:r=30:d=60', '-filter_complex', "[0][1]overlay=x='100+mod(t*40\\,400)':y=140", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-t', '60', trkLong]);
// Centro do quadrado no instante t (px do quadro 640x360).
const sq = (t) => ({ x: 140 + (t * 200) / 3, y: 180 + t * 20 });
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 640, height: 360, fps: 30 };
  d.session.load(p, null);
});
await ev((f) => window.__diretor.importPaths(f), [trkVideo, trkLong]);
await ev(() => {
  const s = window.__diretor.session;
  const m = s.project.media.map((x) => x.id);
  s.dispatch([...s.project.clips.map((c) => ({ op: 'removeClip', clipId: c.id })), { op: 'addClip', clip: { kind: 'video', id: 'mk1', mediaId: m[0], start: 0, in: 0, duration: 3 } }]);
  s.setSelection({ clipIds: ['mk1'] });
});
await ev(() => window.__diretor.playback.seek(1));
await settled();
const mkSection = await page.waitForSelector('[data-testid=mask-section]', { timeout: 5000 }).then(() => true).catch(() => false);
await page.click('[data-testid=mask-tpl-circle]').catch(() => undefined);
await settled();
const mkCircle = await ev(() => {
  const c = window.__diretor.session.view.clips.find((x) => x.id === 'mk1');
  return { mask: c.mask, w: c.props.maskW?.value, h: c.props.maskH?.value, overlay: !!document.querySelector('[data-testid=mask-overlay] [data-testid=mask-body]'), handles: document.querySelectorAll('[data-testid^=mask-handle-]').length };
});
await shot('mascara-1-circulo');
// Círculo de verdade no quadro 16:9: a altura em % é a largura × 16/9.
check('o modelo Círculo põe a máscara redonda e as alças aparecem na prévia', mkSection && mkCircle.mask?.shape === 'ellipse' && Math.abs(mkCircle.h - (mkCircle.w * 16) / 9) < 0.6 && mkCircle.overlay && mkCircle.handles === 4, JSON.stringify(mkCircle));

// Arrastar a máscara na prévia move só a máscara (um passo de desfazer); a alça muda o tamanho.
const mkBody = await page.locator('[data-testid=mask-body]').boundingBox();
const mkX0 = await ev(() => window.__diretor.session.view.clips.find((x) => x.id === 'mk1').props.maskX?.value ?? 0);
if (mkBody) {
  await page.mouse.move(mkBody.x + mkBody.width / 2, mkBody.y + mkBody.height / 2);
  await page.mouse.down();
  await page.mouse.move(mkBody.x + mkBody.width / 2 + 30, mkBody.y + mkBody.height / 2, { steps: 5 });
  await page.mouse.move(mkBody.x + mkBody.width / 2 + 60, mkBody.y + mkBody.height / 2, { steps: 5 });
  await page.mouse.up();
}
const mkMoved = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'mk1');
  return { x: c.props.maskX.value, cx: c.props.x?.value ?? 0, label: s.past.at(-1)?.label };
});
check('arrastar a máscara na prévia move a máscara (o vídeo fica)', !!mkBody && mkMoved.x - mkX0 > 5 && mkMoved.cx === 0 && mkMoved.label === 'Mover a máscara', `${mkX0} → ${JSON.stringify(mkMoved)}`);

// Buraco com borda suave (invertida): a prévia parada e o MP4 saem iguais.
await ev(() => window.__diretor.session.dispatch([{ op: 'setMask', clipId: 'mk1', template: 'hole' }, { op: 'setMask', clipId: 'mk1', set: { maskW: 40, maskFeather: 30 } }]));
await ev(() => window.__diretor.playback.seek(45 / 30));
await settled();
const mkPrev = join(out, 'mascara-previa.png');
writeFileSync(mkPrev, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
const mkOut = join(out, 'mascara exportada.mp4');
const mkExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), mkOut);
const mkExpPng = join(out, 'mascara-exportada.png');
if (mkExp?.ok !== false && existsSync(mkOut)) frameOf(mkOut, 45, mkExpPng);
const mkDb = existsSync(mkExpPng) ? psnr(mkExpPng, mkPrev) : 0;
const mkInk = await ev(() => {
  // No meio do buraco fica preto; longe dele, o vídeo.
  const c = document.querySelector('[data-testid=preview-canvas]');
  const t = document.createElement('canvas');
  t.width = 64;
  t.height = 36;
  const g = t.getContext('2d');
  g.drawImage(c, 0, 0, 64, 36);
  const px = (x, y) => Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3)).reduce((a, b) => a + b, 0);
  return { mid: px(32, 18), corner: px(3, 3) };
});
check('máscara invertida com borda suave: o MP4 sai igual à prévia', mkDb > 30 && mkInk.mid < 30 && mkInk.corner > 60, `${mkDb.toFixed(1)} dB · ${JSON.stringify(mkInk)}`);
// Tocando, o compositor da placa recorta igual.
const mkBoth = await ev(() => window.__diretor.compareCompositors(1));
if (mkBoth) {
  const glPng = join(out, 'mascara-compositor-placa.png');
  const cpuPng = join(out, 'mascara-compositor-canvas.png');
  writeFileSync(glPng, Buffer.from(mkBoth.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(mkBoth.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  check('tocando, o compositor da placa recorta a máscara igual ao quadro parado', db > 33, `${db.toFixed(1)} dB`);
} else skip('compositor da placa com máscara', 'sem WebGL neste sistema');

// Animação pronta da máscara: Revelar → abre da esquerda para a direita no começo do clipe.
await page.click('[data-testid=mask-remove]').catch(() => undefined);
await page.click('[data-testid=mask-tpl-rect]').catch(() => undefined);
await page.click('[data-testid=anim-maskRevealRight]').catch(() => undefined);
const mkReveal = await ev(() => {
  const c = window.__diretor.session.view.clips.find((x) => x.id === 'mk1');
  return { w: c.props.maskW?.keyframes.map((k) => [k.t, k.v, k.group]), label: window.__diretor.session.past.at(-1)?.label };
});
check('a animação Revelar → da galeria da máscara vira pontos editáveis', mkReveal.w?.length === 2 && mkReveal.w[0][1] === 0 && mkReveal.w[0][2] === 'mascara-entrada', JSON.stringify(mkReveal));

// Máscara por pontos: Desenhar por pontos e 4 cliques na prévia (como nos cantos da tela de uma TV); clicar no primeiro fecha.
await page.click('[data-testid=mask-remove]').catch(() => undefined);
await ev(() => window.__diretor.playback.seek(1));
await settled();
await page.click('[data-testid=mask-draw-new]').catch(() => undefined);
const mpCanvas = await page.locator('[data-testid=preview-canvas]').boundingBox();
const mpAt = (fx, fy) => [mpCanvas.x + mpCanvas.width * fx, mpCanvas.y + mpCanvas.height * fy];
const mpClicks = [[0.3, 0.3], [0.75, 0.25], [0.7, 0.7], [0.25, 0.75]];
const mpCatcher = await page.waitForSelector('[data-testid=mask-draw]', { timeout: 3000 }).then(() => true).catch(() => false);
for (const [fx, fy] of [...mpClicks, mpClicks[0]]) {
  const [x, y] = mpAt(fx, fy);
  await page.mouse.click(x, y);
  await page.waitForTimeout(60);
}
await settled();
const mpInk = () =>
  ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = 64;
    t.height = 36;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0, 64, 36);
    const px = (x, y) => Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3)).reduce((a, b) => a + b, 0);
    return { mid: px(32, 18), corner: px(3, 3), right: px(61, 18) };
  });
const mpDrawn = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'mk1');
  return { mask: c.mask, label: s.past.at(-1)?.label, handles: document.querySelectorAll('[data-testid^=mask-point-]').length, drawing: !!document.querySelector('[data-testid=mask-draw]') };
});
const mpInk1 = await mpInk();
await shot('mascara-2-por-pontos');
// Os pontos ficam em % do quadro a partir do centro: onde o clique caiu.
const mpErr = mpDrawn.mask?.points?.length === 4 ? Math.max(...mpDrawn.mask.points.map((q, i) => Math.max(Math.abs(q.x - (mpClicks[i][0] - 0.5) * 100), Math.abs(q.y - (mpClicks[i][1] - 0.5) * 100)))) : 99;
check(
  'Desenhar por pontos: 4 cliques na prévia viram a máscara (fora dela fica preto) e os pontos ganham alças',
  mpCatcher && mpDrawn.mask?.shape === 'path' && mpErr < 1.5 && mpDrawn.label === 'Máscara por pontos' && mpDrawn.handles === 4 && !mpDrawn.drawing && mpInk1.mid > 60 && mpInk1.corner < 20 && mpInk1.right < 20,
  `erro ${mpErr.toFixed(2)} · ${JSON.stringify({ ...mpDrawn, mpInk1 })}`,
);
// Arrastar um ponto mexe só nele (um passo de desfazer).
const mpPoint = await page.locator('[data-testid=mask-point-1]').boundingBox();
if (mpPoint) {
  await page.mouse.move(mpPoint.x + mpPoint.width / 2, mpPoint.y + mpPoint.height / 2);
  await page.mouse.down();
  await page.mouse.move(mpPoint.x + mpPoint.width / 2 + 20, mpPoint.y + mpPoint.height / 2 + 10, { steps: 4 });
  await page.mouse.move(mpPoint.x + mpPoint.width / 2 + 40, mpPoint.y + mpPoint.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
}
const mpDragged = await ev(() => {
  const s = window.__diretor.session;
  const pts = s.view.clips.find((x) => x.id === 'mk1').mask?.points ?? [];
  return { p0: pts[0], p1: pts[1], label: s.past.at(-1)?.label };
});
check('arrastar um ponto da máscara na prévia mexe só nele', !!mpPoint && mpDragged.p1?.x > 28 && mpDragged.p0?.x === -20 && mpDragged.label === 'Mover ponto da máscara', JSON.stringify(mpDragged));
// Forma animada (rotoscopia): o ◆ "Animar a forma" em 1 s grava a forma; em 2 s, arrastar o ponto 0 vira o 2º keyframe
// (sem apertar mais nada); em 1,5 s a forma está no meio do caminho, igual na prévia e no MP4.
await page.click('[data-testid=mask-shape-kf]').catch(() => undefined);
await settled();
const asOne = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'mk1');
  return { n: c.props.maskPath?.keyframes.length ?? 0, label: s.past.at(-1)?.label, count: document.querySelector('[data-testid=mask-shape-count]')?.textContent };
});
const asCenter = async () => {
  const b = await page.locator('[data-testid=mask-point-0]').boundingBox();
  return b ? [b.x + b.width / 2, b.y + b.height / 2] : null;
};
await ev(() => window.__diretor.playback.seek(2));
await settled();
const asFrom = await asCenter();
if (asFrom) {
  await page.mouse.move(asFrom[0], asFrom[1]);
  await page.mouse.down();
  await page.mouse.move(asFrom[0] + 30, asFrom[1] + 15, { steps: 4 });
  await page.mouse.move(asFrom[0] + 60, asFrom[1] + 30, { steps: 4 });
  await page.mouse.up();
}
await settled();
const asTwo = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'mk1');
  return {
    ks: (c.props.maskPath?.keyframes ?? []).map((k) => [k.t, k.pts?.[0], k.ease]),
    label: s.past.at(-1)?.label,
    onion: !!document.querySelector('[data-testid=mask-onion-prev]'),
    count: document.querySelector('[data-testid=mask-shape-count]')?.textContent,
  };
});
const asTo = await asCenter();
await shot('mascara-2b-forma-animada');
check(
  'Animar a forma: o ◆ grava a forma em 1 s e arrastar o ponto em 2 s vira o 2º keyframe (a forma de antes aparece apagadinha)',
  asOne.n === 1 &&
    asOne.label === 'Keyframe da forma' &&
    asTwo.ks.length === 2 &&
    asTwo.ks[0][0] === 1 &&
    Math.abs(asTwo.ks[1][0] - 2) < 1e-6 &&
    asTwo.ks[1][1]?.[0] > asTwo.ks[0][1]?.[0] + 5 &&
    asTwo.ks[0][2] === 'linear' &&
    asTwo.label === 'Forma da máscara neste instante' &&
    asTwo.onion &&
    asTwo.count === '2 keyframes' &&
    !!asTo &&
    Math.abs(asTo[0] - asFrom[0] - 60) < 3,
  JSON.stringify({ asOne, asTwo, asFrom, asTo }),
);
await ev(() => window.__diretor.playback.seek(1.5));
await settled();
const asMid = await asCenter();
const asPrev = join(out, 'forma-animada-previa.png');
writeFileSync(asPrev, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
const asOut = join(out, 'forma animada exportada.mp4');
const asExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), asOut);
const asExpPng = join(out, 'forma-animada-exportada.png');
if (asExp?.ok !== false && existsSync(asOut)) frameOf(asOut, 45, asExpPng);
const asDb = existsSync(asExpPng) ? psnr(asExpPng, asPrev) : 0;
check(
  'Animar a forma: no meio dos dois keyframes o ponto está no meio do caminho, e o MP4 sai igual à prévia',
  !!asMid && !!asFrom && !!asTo && Math.abs(asMid[0] - (asFrom[0] + asTo[0]) / 2) < 3 && Math.abs(asMid[1] - (asFrom[1] + asTo[1]) / 2) < 3 && asDb > 30,
  `${asDb.toFixed(1)} dB · ${JSON.stringify({ asFrom, asMid, asTo })}`,
);
// Tira a animação da forma (fica a de 1 s, como antes) para os testes seguintes.
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([{ op: 'clearKeyframes', clipId: 'mk1', prop: 'maskPath' }]);
  window.__diretor.playback.seek(1);
});
await settled();
// + Círculo subtraindo: um furo no meio da forma, igual na placa de vídeo.
await page.click('[data-testid=mask-add-ellipse]').catch(() => undefined);
await page.click('[data-testid=mask-mode-subtract]').catch(() => undefined);
await settled();
const mpTwo = await ev(() => ({ more: window.__diretor.session.view.clips.find((x) => x.id === 'mk1').mask?.more, chips: document.querySelectorAll('[data-testid^=mask-item-]').length }));
const mpInk2 = await mpInk();
const mpBoth = await ev(() => window.__diretor.compareCompositors(1));
let mpDb = 99;
if (mpBoth) {
  const glPng = join(out, 'mascaras-compositor-placa.png');
  const cpuPng = join(out, 'mascaras-compositor-canvas.png');
  writeFileSync(glPng, Buffer.from(mpBoth.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(mpBoth.cpu.split(',')[1], 'base64'));
  mpDb = psnr(glPng, cpuPng);
}
await shot('mascara-3-furo-subtraindo');
check(
  'segunda máscara: + Círculo com Subtrair faz um furo no meio da forma (a placa de vídeo recorta igual)',
  mpTwo.more?.[0]?.shape === 'ellipse' && mpTwo.more[0].mode === 'subtract' && mpTwo.chips === 2 && mpInk2.mid < 20 && mpDb > 33,
  `${mpDb.toFixed(1)} dB · ${JSON.stringify({ ...mpTwo, mpInk2 })}`,
);
// Recorte por outra camada: uma forma redonda por cima vira o molde (some) e o vídeo só aparece dentro dela.
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([{ op: 'setMask', clipId: 'mk1', remove: true }, { op: 'addClip', clip: { kind: 'shape', id: 'mk-molde', start: 0, duration: 3, shape: { type: 'ellipse', width: 200, height: 200, color: '#ffffff' } } }]);
  s.setSelection({ clipIds: ['mk1'] });
});
await settled();
await page.selectOption('[data-testid=matte-source]', 'mk-molde', { timeout: 5000 }).catch(() => undefined);
await settled();
const mtSet = await ev(() => {
  const s = window.__diretor.session;
  return { matte: s.view.clips.find((x) => x.id === 'mk1').matte, label: s.past.at(-1)?.label };
});
const mtInk = await mpInk();
const mtBoth = await ev(() => window.__diretor.compareCompositors(1));
let mtDb = 99;
if (mtBoth) {
  const glPng = join(out, 'recorte-compositor-placa.png');
  const cpuPng = join(out, 'recorte-compositor-canvas.png');
  writeFileSync(glPng, Buffer.from(mtBoth.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(mtBoth.cpu.split(',')[1], 'base64'));
  mtDb = psnr(glPng, cpuPng);
}
await shot('mascara-4-recorte-por-outra-camada');
// No meio, o vídeo (e não o branco da forma); fora do círculo, preto.
check(
  'Recorte por outra camada: a forma vira o molde, some, e o vídeo só aparece dentro dela (igual na placa de vídeo)',
  mtSet.matte?.clipId === 'mk-molde' && mtSet.matte.mode === 'alpha' && mtSet.label === 'Recorte por outra camada' && mtInk.mid > 60 && mtInk.mid < 600 && mtInk.corner < 20 && mtDb > 33,
  `${mtDb.toFixed(1)} dB · ${JSON.stringify({ ...mtSet, mtInk })}`,
);
await page.click('[data-testid=matte-invert]').catch(() => undefined);
await settled();
const mtInv = await mpInk();
await ev(() => window.__diretor.session.setSelection({ clipIds: ['mk-molde'] }));
const mtNote = await page.locator('[data-testid=matte-source-note]').textContent({ timeout: 3000 }).catch(() => '');
check('Inverter mostra o de fora do molde, e o painel do molde diz de quem ele é molde', mtInv.mid < 20 && mtInv.corner > 60 && /molde/.test(mtNote ?? ''), JSON.stringify({ mtInv, mtNote }));
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([{ op: 'removeClip', clipId: 'mk-molde' }]);
  s.setSelection({ clipIds: ['mk1'] });
});

// ---- Atrás da pessoa: "Recortar pessoa" no vídeo (a máscara não esconde nada dele) e uma forma branca por cima com
// "Atrás da pessoa" some onde a pessoa está; o "Ver através" em 50% deixa metade dela por cima; placa = canvas = MP4.
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([{ op: 'addClip', clip: { kind: 'shape', id: 'mk-atras', start: 0, duration: 3, shape: { type: 'rect', width: 400, height: 200, color: '#ffffff' } } }]);
  s.setSelection({ clipIds: ['mk1'] });
  window.__diretor.playback.seek(1);
});
await settled();
await page.click('[data-testid=mask-person-new]', { timeout: 5000 }).catch(() => undefined);
const bpCatcher = await page.waitForSelector('[data-testid=mask-draw]', { timeout: 3000 }).then(() => true).catch(() => false);
const bpClicks = [[0.4, 0.3], [0.6, 0.3], [0.6, 0.7], [0.4, 0.7]];
for (const [fx, fy] of [...bpClicks, bpClicks[0]]) {
  const [x, y] = mpAt(fx, fy);
  await page.mouse.click(x, y);
  await page.waitForTimeout(60);
}
await settled();
const bpCut = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'mk1');
  return { mask: c.mask, label: s.past.at(-1)?.label, chip: document.querySelector('[data-testid=mask-item-0]')?.textContent ?? document.querySelector('[data-testid=mask-person]')?.getAttribute('aria-pressed') };
});
const bpInk0 = await mpInk();
await shot('mascara-4b-recortar-pessoa');
// O vídeo não é recortado: o canto continua com o fundo do vídeo, e o meio é a forma branca (ela ainda está na frente).
check(
  'Recortar pessoa: contornar na prévia marca a pessoa sem esconder nada do vídeo',
  bpCatcher && bpCut.mask?.person === true && bpCut.mask.points?.length === 4 && bpCut.label === 'Recorte da pessoa' && bpInk0.corner > 60 && bpInk0.mid > 700,
  JSON.stringify({ ...bpCut, bpInk0 }),
);
await ev(() => window.__diretor.session.setSelection({ clipIds: ['mk-atras'] }));
await page.click('[data-testid=behind-person-toggle]', { timeout: 5000 }).catch(() => undefined);
await settled();
const bpOn = await ev(() => {
  const s = window.__diretor.session;
  return { matte: s.view.clips.find((x) => x.id === 'mk-atras').matte, label: s.past.at(-1)?.label, edit: !!document.querySelector('[data-testid=behind-person-edit]'), see: !!document.querySelector('[data-testid=behind-person-see]') };
});
const bpInk1 = await mpInk();
// Ponto dentro da forma e fora da pessoa (x = 25% do quadro): continua branco.
const bpSide = await ev(() => {
  const c = document.querySelector('[data-testid=preview-canvas]');
  const t = document.createElement('canvas');
  t.width = 64;
  t.height = 36;
  const g = t.getContext('2d');
  g.drawImage(c, 0, 0, 64, 36);
  return Array.from(g.getImageData(16, 18, 1, 1).data.slice(0, 3)).reduce((a, b) => a + b, 0);
});
const bpBoth = await ev(() => window.__diretor.compareCompositors(1));
let bpDb = 99;
if (bpBoth) {
  const glPng = join(out, 'atras-da-pessoa-placa.png');
  const cpuPng = join(out, 'atras-da-pessoa-canvas.png');
  writeFileSync(glPng, Buffer.from(bpBoth.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(bpBoth.cpu.split(',')[1], 'base64'));
  bpDb = psnr(glPng, cpuPng);
}
await shot('mascara-5-atras-da-pessoa');
check(
  'Atrás da pessoa: a forma some onde a pessoa está e o vídeo aparece ali (igual na placa de vídeo)',
  bpOn.matte?.clipId === 'mk1' && bpOn.matte.mode === 'person' && bpOn.label === 'Atrás da pessoa' && bpOn.edit && bpOn.see && bpInk1.mid > 60 && bpInk1.mid < 400 && bpSide > 700 && bpInk1.corner > 60 && bpDb > 33,
  `${bpDb.toFixed(1)} dB · ${JSON.stringify({ ...bpOn, bpInk1, bpSide })}`,
);
const bpSee = page.locator('[data-testid=behind-person-see] input');
await bpSee.click().catch(() => undefined);
await bpSee.fill('50').catch(() => undefined);
await page.keyboard.press('Enter');
await settled();
const bpHalf = await ev(() => {
  const s = window.__diretor.session;
  return { see: s.view.clips.find((x) => x.id === 'mk-atras').props.matteSee?.value, label: s.past.at(-1)?.label };
});
const bpInk2 = await mpInk();
const bpBoth2 = await ev(() => window.__diretor.compareCompositors(1));
let bpDb2 = 99;
if (bpBoth2) {
  const glPng = join(out, 'atras-da-pessoa-50-placa.png');
  const cpuPng = join(out, 'atras-da-pessoa-50-canvas.png');
  writeFileSync(glPng, Buffer.from(bpBoth2.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(bpBoth2.cpu.split(',')[1], 'base64'));
  bpDb2 = psnr(glPng, cpuPng);
}
const bpPrev = join(out, 'atras-da-pessoa-previa.png');
writeFileSync(bpPrev, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
const bpOut = join(out, 'atras da pessoa exportado.mp4');
const bpExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), bpOut);
const bpExpPng = join(out, 'atras-da-pessoa-exportado.png');
if (bpExp?.ok !== false && existsSync(bpOut)) frameOf(bpOut, 30, bpExpPng);
const bpDb3 = existsSync(bpExpPng) ? psnr(bpExpPng, bpPrev) : 0;
// Meio a meio: metade do branco (765) com metade do fundo do vídeo (~158).
check(
  'Ver através 50%: metade da forma aparece por cima da pessoa (placa = canvas, e o MP4 sai igual à prévia)',
  bpHalf.see === 50 && bpInk2.mid > 380 && bpInk2.mid < 560 && bpDb2 > 33 && bpDb3 > 30,
  `${bpDb2.toFixed(1)} dB · MP4 ${bpDb3.toFixed(1)} dB · ${JSON.stringify({ ...bpHalf, bpInk2 })}`,
);
// No 3D (a forma no espaço da câmera), o mesmo recorte.
await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'mk-atras', set: { threeD: true } }]));
await settled();
const bpInk3 = await mpInk();
check('Atrás da pessoa no 3D: a forma 3D também some pela metade onde a pessoa está', bpInk3.mid > 380 && bpInk3.mid < 560 && bpInk3.corner > 60, JSON.stringify(bpInk3));
// Um título de verdade atrás do quadrado que anda (a pessoa animada por keyframes da forma): o print para o Bruno.
await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'mk1');
  const pts = c.mask.points.map((q) => [q.x, q.y]);
  // O quadrado do vídeo: 80 px em x = 100 + t·200/3, y = 140 + t·20 (quadro 640×360, a caixa é o quadro inteiro).
  const box = (t) => {
    const x0 = 100 + (t * 200) / 3;
    const y0 = 140 + t * 20;
    return [
      [x0, y0],
      [x0 + 80, y0],
      [x0 + 80, y0 + 80],
      [x0, y0 + 80],
    ].map(([x, y]) => [Math.round((x / 640 - 0.5) * 10000) / 100, Math.round((y / 360 - 0.5) * 10000) / 100]);
  };
  s.dispatch([
    { op: 'removeClip', clipId: 'mk-atras' },
    { op: 'addClip', clip: { kind: 'title', id: 'mk-txt', text: 'ATRÁS', start: 0, duration: 3, style: { fontSize: 120 } } },
    { op: 'setMatte', clipId: 'mk-txt', source: 'mk1', mode: 'person' },
    { op: 'setProperty', clipId: 'mk-txt', prop: 'matteSee', value: 22 },
    { op: 'setMaskShape', clipId: 'mk1', t: 0, points: box(0) },
    { op: 'setMaskShape', clipId: 'mk1', t: 3, points: box(3) },
  ]);
  s.setSelection({ clipIds: ['mk-txt'] });
  window.__diretor.playback.seek(1.2);
  return pts.length;
});
await settled();
await shot('mascara-6-titulo-atras-da-pessoa');
// Dois textos atrás da mesma pessoa: o molde dela é montado uma vez no quadro e o segundo texto reaproveita; a imagem
// é a mesma de montar um molde para cada um.
{
  const share = await ev(() => {
    const d = window.__diretor;
    d.session.dispatch([
      { op: 'addClip', clip: { kind: 'title', id: 'mk-txt2', text: 'OUTRO', start: 0, duration: 3, style: { fontSize: 90 } } },
      { op: 'setMatte', clipId: 'mk-txt2', source: 'mk1', mode: 'person' },
    ]);
    const m = d.matteSharing;
    m.built = m.reused = 0;
    const together = d.colorActions.frame(1);
    const counted = { built: m.built, reused: m.reused };
    m.enabled = false;
    let apart = null;
    try {
      apart = d.colorActions.frame(1);
    } finally {
      m.enabled = true;
    }
    const mattes = d.session.view.clips.filter((c) => c.matte?.mode === 'person').map((c) => c.id);
    d.session.dispatch([{ op: 'removeClip', clipId: 'mk-txt2' }]);
    return { same: !!together && together === apart, size: together?.length ?? 0, mattes, ...counted };
  });
  check(
    'dois textos atrás da mesma pessoa: o molde é montado uma vez por quadro e a imagem fica igual',
    share.same && share.size > 1000 && share.mattes.length === 2 && share.built === 1 && share.reused === 1,
    JSON.stringify({ ...share, size: share.size }),
  );
}
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([{ op: 'removeClip', clipId: 'mk-txt' }, { op: 'setMask', clipId: 'mk1', remove: true }]);
  s.setSelection({ clipIds: ['mk1'] });
});
// Dois textos recortados pela luz do mesmo vídeo: o molde é montado uma vez no quadro, a luz vira transparência na placa
// de vídeo, e a imagem é a mesma de fazer a conta no processador, um molde para cada texto.
{
  const light = await ev(async () => {
    const d = window.__diretor;
    d.session.dispatch([
      { op: 'addClip', clip: { kind: 'title', id: 'mk-luz', text: 'LUZ', start: 0, duration: 3, style: { fontSize: 200 } } },
      { op: 'addClip', clip: { kind: 'title', id: 'mk-luz2', text: 'CLARO', start: 0, duration: 3, style: { fontSize: 90 } } },
      { op: 'setProperty', clipId: 'mk-luz2', prop: 'y', value: 120 },
      { op: 'setMatte', clipId: 'mk-luz', source: 'mk1', mode: 'luma' },
      { op: 'setMatte', clipId: 'mk-luz2', source: 'mk1', mode: 'luma' },
    ]);
    const m = d.matteSharing;
    const l = d.lumaMatte;
    m.built = m.reused = l.onGpu = l.onCpu = 0;
    // No teste a placa é simulada pelo processador: fora daqui o app só usa a de verdade.
    l.emulated = true;
    let together = null;
    let counted = null;
    let apart = null;
    let flipped = null;
    try {
      together = d.colorActions.frame(1);
      counted = { built: m.built, reused: m.reused, onGpu: l.onGpu, onCpu: l.onCpu };
      m.enabled = false;
      l.gpu = false;
      apart = d.colorActions.frame(1);
      // O mesmo molde serve aos dois textos, mas cada um decide se inverte: virando só o segundo, a imagem muda.
      m.enabled = true;
      l.gpu = true;
      d.session.dispatch([{ op: 'setMatte', clipId: 'mk-luz2', source: 'mk1', mode: 'luma', invert: true }]);
      flipped = d.colorActions.frame(1);
    } finally {
      m.enabled = true;
      l.gpu = true;
      l.emulated = false;
    }
    const cpu = { onGpu: l.onGpu - counted.onGpu, onCpu: l.onCpu - counted.onCpu };
    cpu.onGpu -= 1; // o quadro com o segundo texto invertido, de novo na placa
    d.session.dispatch([{ op: 'removeClip', clipId: 'mk-luz' }, { op: 'removeClip', clipId: 'mk-luz2' }]);
    const pixels = async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height).data;
    };
    if (!together || !apart || !flipped) return { ok: false, ...counted, cpu };
    const a = await pixels(together);
    const b = await pixels(apart);
    const f = await pixels(flipped);
    let worst = 0;
    let turned = 0;
    for (let i = 0; i < a.length; i++) {
      worst = Math.max(worst, Math.abs(a[i] - b[i]));
      if (Math.abs(a[i] - f[i]) > 40) turned++;
    }
    return { ok: a.length === b.length, worst, turned, ...counted, cpu };
  });
  check(
    'dois textos recortados pela luz do mesmo vídeo: um molde por quadro, feito na placa, e a imagem igual à da conta no processador',
    light.ok && light.worst <= 4 && light.turned > 200 && light.built === 1 && light.reused === 1 && light.onGpu === 1 && light.onCpu === 0 && light.cpu.onGpu === 0 && light.cpu.onCpu === 2,
    JSON.stringify(light),
  );
}

// Máscara de borda bem larga (a faixa que revela um texto): a imagem dela é pintada menor e esticada, e o quadro sai
// igual ao da imagem inteira (diferença de poucos tons, só na borda).
{
  const soft = await ev(async () => {
    const d = window.__diretor;
    d.session.dispatch([
      { op: 'addClip', clip: { kind: 'title', id: 'mk-faixa', text: 'FAIXA LARGA', start: 0, duration: 3, style: { fontSize: 150 } } },
      { op: 'setMask', clipId: 'mk-faixa', template: 'rect' },
      { op: 'setMask', clipId: 'mk-faixa', set: { maskW: 50, maskH: 100, maskX: -10, maskFeather: 300 } },
    ]);
    const m = d.softMask;
    m.reduced = 0;
    const small = d.colorActions.frame(1);
    const reduced = m.reduced;
    m.enabled = false;
    let full = null;
    try {
      full = d.colorActions.frame(1);
    } finally {
      m.enabled = true;
    }
    d.session.dispatch([{ op: 'setMask', clipId: 'mk-faixa', remove: true }]);
    const plain = d.colorActions.frame(1);
    d.session.dispatch([{ op: 'removeClip', clipId: 'mk-faixa' }]);
    const pixels = async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height).data;
    };
    if (!small || !full || !plain) return { ok: false, reduced };
    const a = await pixels(small);
    const b = await pixels(full);
    const p = await pixels(plain);
    let worst = 0;
    let masked = 0;
    for (let i = 0; i < a.length; i++) {
      worst = Math.max(worst, Math.abs(a[i] - b[i]));
      if (Math.abs(a[i] - p[i]) > 40) masked++;
    }
    return { ok: a.length === b.length, worst, masked, reduced };
  });
  check(
    'máscara de borda bem larga: pintada numa imagem menor e esticada, o quadro sai igual ao da imagem inteira',
    soft.ok && soft.reduced >= 1 && soft.worst <= 4 && soft.masked > 200,
    JSON.stringify(soft),
  );
}

// Camada com máscara: desenhar e recortar só na caixa do plano dela dá o mesmo quadro que no canvas inteiro (texto girado,
// texto que sai do quadro e vídeo, com máscara de dentro).
{
  const boxed = await ev(async () => {
    const d = window.__diretor;
    const ids = ['cx-giro', 'cx-fora'];
    d.session.dispatch([
      { op: 'addClip', clip: { kind: 'title', id: ids[0], text: 'NA CAIXA', start: 0, duration: 3, style: { fontSize: 150 } } },
      { op: 'setMask', clipId: ids[0], template: 'circle', set: { maskFeather: 30 } },
      { op: 'setProperty', clipId: ids[0], prop: 'rotZ', value: 33 },
      { op: 'addClip', clip: { kind: 'title', id: ids[1], text: 'SAINDO', start: 0, duration: 3, style: { fontSize: 220 } } },
      { op: 'setMask', clipId: ids[1], template: 'rect', set: { maskW: 80, maskFeather: 0 } },
      { op: 'setProperty', clipId: ids[1], prop: 'x', value: -d.session.project.settings.width / 2 },
    ]);
    const pixels = async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const g = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data;
    };
    const on = d.colorActions.frame(1);
    d.maskBoxing.enabled = false;
    let off = null;
    try {
      off = d.colorActions.frame(1);
    } finally {
      d.maskBoxing.enabled = true;
    }
    d.session.dispatch(ids.map((clipId) => ({ op: 'removeClip', clipId })));
    const none = d.colorActions.frame(1);
    if (!on || !off || !none) return { ok: false };
    const [a, b, n] = [await pixels(on), await pixels(off), await pixels(none)];
    let worst = 0;
    let shown = 0;
    for (let i = 0; i < a.length; i++) {
      worst = Math.max(worst, Math.abs(a[i] - b[i]));
      if (Math.abs(a[i] - n[i]) > 40) shown++;
    }
    return { ok: a.length === b.length, worst, shown };
  });
  check('camada com máscara: desenhada só na caixa dela, o quadro sai igual ao do canvas inteiro', boxed.ok && boxed.worst <= 2 && boxed.shown > 200, JSON.stringify(boxed));
}

// ---- Borda da pessoa (pedido "ONLY atrás da Lucia"): conferir quadro a quadro, mais pontos, seguir a borda e o pincel.
// A forma da pessoa fica 4 px maior que o quadrado em todo o clipe: o fundo aparece entre a letra e ele (o vão).
// Vídeo próprio: um quadrado laranja liso que anda 2 px por quadro (posição par: no yuv420p sai exata; o 1º quadro já
// vem em x = 102), no segundo 10 da linha do tempo.
const bdVideo = join(out, 'borda quadrado.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x2a3440:s=640x360:r=30:d=3', '-f', 'lavfi', '-i', 'color=c=0xe8a050:s=80x80:r=30:d=3', '-filter_complex', "[0][1]overlay=x='100+n*2':y=140", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-t', '3', bdVideo]);
await ev((f) => window.__diretor.importPaths(f), [bdVideo]);
await ev(() => {
  const s = window.__diretor.session;
  const media = s.project.media.find((m) => /borda quadrado/.test(m.path ?? m.name ?? ''));
  const box = (t, g) => {
    const x0 = 102 + t * 60 - g;
    const y0 = 140 - g;
    const e = 80 + 2 * g;
    return [[x0, y0], [x0 + e, y0], [x0 + e, y0 + e], [x0, y0 + e]].map(([x, y]) => [Math.round((x / 640 - 0.5) * 10000) / 100, Math.round((y / 360 - 0.5) * 10000) / 100]);
  };
  s.dispatch([
    { op: 'addClip', clip: { kind: 'video', id: 'bd1', mediaId: media.id, start: 10, in: 0, duration: 3 } },
    { op: 'setMask', clipId: 'bd1', points: box(0, 4), set: {} },
  ]);
  const c = s.view.clips.find((x) => x.id === 'bd1');
  s.dispatch([
    { op: 'updateClip', clipId: 'bd1', set: { mask: { ...c.mask, person: true } } },
    // A pessoa 4 px maior que o quadrado em todo o clipe: o fundo aparece entre a letra e ele (o vão).
    { op: 'setMaskShape', clipId: 'bd1', t: 0, points: box(0, 4) },
    { op: 'setMaskShape', clipId: 'bd1', t: 3, points: box(3, 4) },
    { op: 'addClip', clip: { kind: 'title', id: 'bd-txt', text: 'ATRÁS', start: 10, duration: 3, style: { fontSize: 150, color: '#ffffff' } } },
    { op: 'setMatte', clipId: 'bd-txt', source: 'bd1', mode: 'person' },
  ]);
  s.setSelection({ clipIds: ['bd-txt'] });
  window.__diretor.playback.seek(11.2);
});
await settled();
const ecStart = await page.waitForSelector('[data-testid=edge-check-start]', { timeout: 5000 }).then(() => true).catch(() => false);
await page.click('[data-testid=edge-check-start]').catch(() => undefined);
const ecDone = await untilMs(() => ev(() => !!document.querySelector('[data-testid=edge-check-result]')), 90_000);
const ecRead = () =>
  ev(() => {
    const d = document.querySelector('[data-testid=edge-check-result]')?.textContent ?? document.querySelector('[data-testid=edge-check-error]')?.textContent ?? '';
    const cells = [...document.querySelectorAll('[data-testid=edge-check-strip] rect')].map((r) => r.getAttribute('class'));
    const titles = [...document.querySelectorAll('[data-testid=edge-check-strip] rect.bad title')].slice(0, 6).map((x) => x.textContent);
    return { titles, text: d, bad: cells.filter((c) => c === 'bad').length, warn: cells.filter((c) => c === 'warn').length, ok: cells.filter((c) => c === 'ok').length, none: cells.filter((c) => c === 'none').length, overlay: !!document.querySelector('[data-testid=edge-check-overlay]'), flag: document.querySelector('[data-testid=edge-check-flag]')?.textContent ?? '' };
  });
await ev(() => window.__diretor.playback.seek(11.2));
await settled();
const ec1 = await ecRead();
await shot('borda-1-conferir-vaos');
check(
  'Conferir quadro a quadro: acha o vão (fundo entre a letra e a pessoa) e marca na prévia',
  ecStart && ecDone && ec1.bad + ec1.warn >= 60 && ec1.overlay && /vão/.test(ec1.flag),
  JSON.stringify(ec1),
);
// Esconder as marcas da conferência na prévia (a imagem limpa) e mostrar de novo.
await page.click('[data-testid=edge-check-hide]').catch(() => undefined);
const mkHid = await ev(() => ({ overlay: !!document.querySelector('[data-testid=edge-check-overlay]'), show: !!document.querySelector('[data-testid=edge-check-show]') }));
await page.click('[data-testid=edge-check-show]').catch(() => undefined);
const mkBack = await ev(() => !!document.querySelector('[data-testid=edge-check-overlay]'));
check('Esconder marcas tira o ciano e o vermelho da prévia; Mostrar marcas traz de volta', !mkHid.overlay && mkHid.show && mkBack, JSON.stringify({ mkHid, mkBack }));
// Corrigir a pior mancha: um traço do pincel no lugar do vão, encolhendo a máscara, com a melhor das forças testadas
// (a forma está 4 px maior: forte demais seria a letra em cima do quadrado).
const fixPx = () => ev(() => window.__diretor.edgeChecks.forLayer('bd-txt').frames.reduce((a, f) => a + f.gaps + f.over, 0));
const fixPx0 = await fixPx();
await page.click('[data-testid=edge-check-fix]').catch(() => undefined);
const fixDone = await untilMs(() => ev(() => !!document.querySelector('[data-testid=edge-check-tuned]') && !!document.querySelector('[data-testid=edge-check-result]')), 180_000);
const fixPx1 = await fixPx();
const worstFixed = await ev(() => {
  const s = window.__diretor.session;
  return { toast: document.querySelector('.toast')?.textContent ?? '', text: document.querySelector('[data-testid=edge-check-tuned]')?.textContent ?? '', edits: s.view.clips.find((x) => x.id === 'bd1').mask.edits, label: s.past.at(-1)?.label };
});
await shot('borda-1c-corrigir-a-pior-mancha');
check(
  'Corrigir a pior mancha: põe um traço do pincel no vão com a melhor força (um passo do desfazer) e confere de novo',
  fixDone && worstFixed.edits?.length === 1 && worstFixed.edits[0].push <= -3 && worstFixed.edits[0].push >= -8 && worstFixed.label === 'Corrigir a pior mancha' && /Traço posto/.test(worstFixed.text) && fixPx1 < fixPx0 * 0.9,
  JSON.stringify({ fixPx0, fixPx1, worstFixed }),
);
if (worstFixed.label === 'Corrigir a pior mancha') await ev(() => window.__diretor.session.undo());
// A agulha pelo número: clique no "quadro N" e no tempo, digite e Enter (vai ao quadro mais perto); a lista dos
// problemas diz o quadro junto do tempo (o tempo da prévia arredonda os centésimos, como a IA lê).
await page.click('[data-testid=frame-no]').catch(() => undefined);
await page.fill('[data-testid=frame-no-input]', '315').catch(() => undefined);
await page.press('[data-testid=frame-no-input]', 'Enter').catch(() => undefined);
const byFrame = await ev(() => Math.round(window.__diretor.playback.get().time * window.__diretor.session.view.settings.fps));
await page.click('[data-testid=timecode-now]').catch(() => undefined);
await page.fill('[data-testid=timecode-now-input]', '0:11,23').catch(() => undefined);
await page.press('[data-testid=timecode-now-input]', 'Enter').catch(() => undefined);
const byTime = await ev(() => ({ t: window.__diretor.playback.get().time, tc: document.querySelector('[data-testid=timecode]')?.textContent ?? '', frame: document.querySelector('[data-testid=frame-no]')?.textContent ?? '' }));
check(
  'Agulha: digitar o quadro (315) ou o tempo (0:11,23) leva ao quadro mais perto; o Conferir diz o quadro de cada problema',
  byFrame === 315 && Math.abs(byTime.t - 337 / 30) < 1e-6 && /^0:11\.23/.test(byTime.tc) && byTime.frame === '337' && ec1.titles.every((x) => /quadro \d+/.test(x)),
  JSON.stringify({ byFrame, byTime, title: ec1.titles[0] }),
);
await ev(() => window.__diretor.playback.seek(11.2));
// Ajustar contorno sozinho: com a forma 4 px maior (vão), o melhor dos contornos testados é o que mais aproxima (−1,5
// px do vídeo final); ele entra num passo do desfazer e a conferência roda de novo sozinha com ele.
await page.click('[data-testid=edge-check-tune]').catch(() => undefined);
const tuneDone = await untilMs(() => ev(() => !!document.querySelector('[data-testid=edge-check-tuned]') && !!document.querySelector('[data-testid=edge-check-result]')), 180_000);
const tune = await ev(() => {
  const s = window.__diretor.session;
  const v = s.view.clips.find((x) => x.id === 'bd1');
  const job = window.__diretor.edgeChecks.forLayer('bd-txt');
  return { text: document.querySelector('[data-testid=edge-check-tuned]')?.textContent ?? '', offset: v.props.personEdgeOffset?.value, label: s.past.at(-1)?.label, fresh: job?.tries === undefined && job?.state === 'done' };
});
await shot('borda-1b-ajustar-contorno-sozinho');
check(
  'Ajustar contorno sozinho: testa os contornos, põe o melhor (−1,5 px) num passo do desfazer e confere de novo',
  tuneDone && tune.offset === -1.5 && tune.label === 'Ajustar contorno sozinho' && /−1,5 px|-1,5 px/.test(tune.text) && tune.fresh,
  JSON.stringify(tune),
);
await ev(() => window.__diretor.session.undo());
// Mais pontos na borda e Seguir a borda: a forma gruda no quadrado e o vão some.
await ev(() => {
  window.__diretor.session.setSelection({ clipIds: ['bd1'] });
});
await page.waitForSelector('[data-testid=mask-edit]', { timeout: 5000 }).catch(() => undefined);
await page.click('[data-testid=mask-edit]').catch(() => undefined);
await page.waitForSelector('[data-testid=edge-densify]', { timeout: 5000 }).catch(() => undefined);
await page.click('[data-testid=edge-densify]').catch(() => undefined);
const efDense = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'bd1');
  return { n: c.mask.points.length, kf: c.props.maskPath?.keyframes.map((k) => k.pts.length), label: s.past.at(-1)?.label };
});
await page.click('[data-testid=edge-follow-start]').catch(() => undefined);
const efDone = await untilMs(() => ev(() => !!document.querySelector('[data-testid=edge-follow-result]') || !!document.querySelector('[data-testid=edge-follow-error]')), 60_000);
const ef = await ev(() => ({
  text: document.querySelector('[data-testid=edge-follow-result]')?.textContent ?? document.querySelector('[data-testid=edge-follow-error]')?.textContent,
  cells: document.querySelectorAll('[data-testid=edge-follow-strip] rect.ok').length,
  low: document.querySelectorAll('[data-testid=edge-follow-strip] rect.bad').length,
  pts: document.querySelectorAll('[data-testid=mask-overlay] .edge-ok').length,
}));
await shot('borda-2-seguir-a-borda');
await page.click('[data-testid=edge-follow-apply]').catch(() => undefined);
await settled();
const efApplied = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'bd1');
  return { label: s.past.at(-1)?.label, kf: c.props.maskPath?.keyframes.length };
});
check(
  'Mais pontos na borda e Seguir a borda: a forma acompanha o quadrado quadro a quadro com boa confiança',
  efDense.n >= 20 && efDense.kf?.every((k) => k === efDense.n) && efDense.label === 'Mais pontos na borda da máscara' && efDone && ef.low === 0 && ef.pts > 0 && efApplied.label === 'Máscara seguindo a borda' && efApplied.kf >= 2,
  JSON.stringify({ efDense, ef, efApplied }),
);
await ev(() => window.__diretor.session.setSelection({ clipIds: ['bd-txt'] }));
await page.waitForSelector('[data-testid=edge-check-redo]', { timeout: 5000 }).catch(() => undefined);
await page.click('[data-testid=edge-check-redo]').catch(() => undefined);
await untilMs(() => ev(() => !!document.querySelector('[data-testid=edge-check-progress]')), 3000);
await untilMs(() => ev(() => !!document.querySelector('[data-testid=edge-check-result]')), 90_000);
await ev(() => window.__diretor.playback.seek(11.2));
await settled();
const ec2 = await ecRead();
await shot('borda-3-conferir-depois');
check('Conferir de novo depois de seguir a borda: o vão sumiu', ec2.bad <= 3 && ec2.ok >= 80, JSON.stringify(ec2));
// A IA faz o mesmo pela ponte do MCP: seguir a borda e conferir quadro a quadro (com a folha dos piores quadros).
const untilDone = async (method, params, idKey) => {
  let r = await bridgeCall(method, params);
  for (let i = 0; i < 20 && r?.state === 'pending'; i++) r = await bridgeCall(method, { [idKey]: r[idKey] });
  return r;
};
const mcpEdge = await untilDone('track_mask_edge', { clipId: 'bd1' }, 'edgeTrackId');
const mcpCheck = await untilDone('check_behind_person', { layerId: 'bd-txt' }, 'checkId');
check(
  'IA: track_mask_edge segue a borda com boa confiança e check_behind_person confere os 90 quadros sem vão',
  mcpEdge?.state === 'done' && mcpEdge.frames === 90 && mcpEdge.lowSpans?.length === 0 && /followEdge/.test(mcpEdge.hint ?? '') && mcpCheck?.state === 'done' && mcpCheck.frames === 90 && mcpCheck.bad === 0,
  JSON.stringify({ mcpEdge: { ...mcpEdge, hint: undefined }, mcpCheck: { ...mcpCheck, png: mcpCheck?.png?.length, hint: undefined } }).slice(0, 900),
);
// A IA: testar contornos (tryOffsets), step sem proposta (recusa), seguir com borda borrada (soft) e o pincel por x/y.
const mcpTune = await untilDone('check_behind_person', { layerId: 'bd-txt', tryOffsets: [-0.5, 0, 0.5] }, 'checkId');
const mcpStep = await bridgeCall('check_behind_person', { layerId: 'bd-txt', step: 1 });
const mcpSoft = await untilDone('track_mask_edge', { clipId: 'bd1', soft: 4 }, 'edgeTrackId');
const xyEdit = await ev(() => {
  const s = window.__diretor.session;
  // O meio do lado de cima do quadrado em 11,2 s: x = 102 + 1,2 × 60 + 40 = 214 px de 640, y = 140 de 360.
  const r = s.dispatch([{ op: 'setEdgeEdit', clipId: 'bd1', edit: { id: 'xy-e2e', x: (214 / 640) * 100, y: (140 / 360) * 100, time: 11.2, push: 1 } }], 'x/y');
  const c = s.view.clips.find((x) => x.id === 'bd1');
  const e = c.mask.edits?.find((x) => x.id === 'xy-e2e');
  if (r.ok) s.undo();
  return { ok: r.ok, at: e?.at, n: c.mask.points.length };
});
check(
  'IA: check_behind_person testa contornos (tryOffsets) e recusa step sem proposta; track_mask_edge com soft; setEdgeEdit por x/y',
  mcpTune?.state === 'done' && mcpTune.tries?.length === 3 && typeof mcpTune.best?.offset === 'number' && Array.isArray(mcpTune.applyBest) && mcpStep?.error === 'invalid_param' && mcpSoft?.state === 'done' && mcpSoft.lowSpans?.length === 0 && xyEdit.ok && typeof xyEdit.at === 'number',
  JSON.stringify({ tries: mcpTune?.tries, best: mcpTune?.best, step: mcpStep, soft: { state: mcpSoft?.state, low: mcpSoft?.lowSpans, score: mcpSoft?.score }, xyEdit }).slice(0, 900),
);
// O pincel: "Esconder mais" passado no alto do quadrado vira um ajuste só daquele pedaço da borda.
await ev(() => window.__diretor.session.setSelection({ clipIds: ['bd1'] }));
await page.waitForSelector('[data-testid=edge-brush-hide]', { timeout: 5000 }).catch(() => undefined);
if (!(await page.locator('[data-testid=mask-overlay] [data-testid^=mask-point-]').count())) await page.click('[data-testid=mask-edit]').catch(() => undefined);
await page.click('[data-testid=edge-brush-hide]').catch(() => undefined);
await page.selectOption('[data-testid=edge-brush-when]', 'all').catch(() => undefined);
const bc = await page.locator('[data-testid=preview-canvas]').boundingBox();
const at = (x, y) => [bc.x + (bc.width * x) / 640, bc.y + (bc.height * y) / 360];
const topY = 140;
const left = 102 + 1.2 * 60;
await page.mouse.move(...at(left + 22, topY));
await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(...at(left + 22 + i * 5, topY), { steps: 2 });
const brLive = await ev(() => !!document.querySelector('[data-testid=mask-brush-cursor]'));
await page.mouse.up();
await settled();
const br = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'bd1');
  return { edits: c.mask.edits, label: s.past.at(-1)?.label, mark: document.querySelectorAll('[data-testid^=mask-edge-edit-]').length, ids: [...document.querySelectorAll('[data-testid^=mask-edge-edit-]')].map((x) => x.getAttribute('data-testid')), rows: document.querySelectorAll('[data-testid^=edge-edit-remove-]').length };
});
await shot('borda-4-pincel');
await page.click('[data-testid=edge-edit-0] button.what').catch(() => undefined);
await page.waitForSelector('[data-testid=edge-edit-push]', { timeout: 3000 }).catch(() => undefined);
await shot('borda-5-ajuste-aberto');
check(
  'Pincel da borda: o traço em cima do alto do quadrado vira um ajuste só daquele pedaço (aparece na lista e na prévia)',
  brLive && br.edits?.length === 1 && br.ids.length === 1 && br.edits[0].push > 0 && br.edits[0].from === undefined && br.edits[0].span > 5 && br.edits[0].span < 60 && br.label === 'Pincel da borda: esconder mais' && br.mark === 1 && br.rows === 1,
  JSON.stringify(br),
);
// De… até… digitados (tempo ou quadro), sem mexer a agulha: no ajuste aberto e no pincel.
const typeIn = async (id, v) => {
  await page.fill(`[data-testid=${id}]`, v).catch(() => undefined);
  await page.press(`[data-testid=${id}]`, 'Enter').catch(() => undefined);
};
await typeIn('edge-edit-from', 'q310');
await typeIn('edge-edit-to', '10,8');
const typedEdit = await ev(() => ({ e: window.__diretor.session.view.clips.find((x) => x.id === 'bd1').mask.edits?.[0], t: window.__diretor.playback.get().time }));
await page.click('[data-testid=edge-edit-remove-0]').catch(() => undefined);
await page.selectOption('[data-testid=edge-brush-when]', 'range').catch(() => undefined);
await typeIn('edge-brush-from', 'q306');
await typeIn('edge-brush-to', '0:10,6');
await page.mouse.move(...at(left + 22, topY));
await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(...at(left + 22 + i * 5, topY), { steps: 2 });
await page.mouse.up();
await settled();
const typedBrush = await ev(() => ({ e: window.__diretor.session.view.clips.find((x) => x.id === 'bd1').mask.edits?.[0], t: window.__diretor.playback.get().time }));
check(
  'Pincel da borda: De/Até digitados (quadro q310 ou tempo 10,8) no ajuste e no "Vale: De… até…" do pincel, sem mexer a agulha',
  Math.abs((typedEdit.e?.from ?? -1) - 1 / 3) < 0.002 && Math.abs((typedEdit.e?.to ?? -1) - 0.8) < 0.002 && Math.abs((typedBrush.e?.from ?? -1) - 0.2) < 0.002 && Math.abs((typedBrush.e?.to ?? -1) - 0.6) < 0.002 && Math.abs(typedBrush.t - 11.2) < 0.02,
  JSON.stringify({ typedEdit, typedBrush }),
);
// Pincel ligado é um modo: aviso em cima da prévia, clicar longe da borda (em cima da letra) não escolhe nem arrasta
// nada (avisa que ficou longe) e Esc desliga.
const txtX0 = await ev(() => window.__diretor.session.view.clips.find((x) => x.id === 'bd-txt').props.x?.value ?? 0);
const banner = await ev(() => document.querySelector('[data-testid=brush-banner]')?.textContent ?? '');
await page.mouse.move(...at(480, 180));
await page.mouse.down();
await page.mouse.move(...at(500, 190), { steps: 4 });
await page.mouse.up();
await settled();
const farClick = await ev(() => ({
  sel: window.__diretor.session.selection.clipIds,
  x: window.__diretor.session.view.clips.find((x) => x.id === 'bd-txt').props.x?.value ?? 0,
  edits: window.__diretor.session.view.clips.find((x) => x.id === 'bd1').mask.edits?.length ?? 0,
  toast: document.querySelector('.toast')?.textContent ?? '',
}));
await page.keyboard.press('Escape');
const afterEsc = await ev(() => ({ banner: !!document.querySelector('[data-testid=brush-banner]'), catcher: !!document.querySelector('[data-testid=mask-brush]'), sel: window.__diretor.session.selection.clipIds }));
check(
  'Pincel ligado é um modo: aviso na prévia, clicar em cima da letra não escolhe nem arrasta (avisa "longe da borda") e Esc desliga',
  /Pincel da borda ligado/.test(banner) && farClick.sel.join() === 'bd1' && farClick.x === txtX0 && farClick.edits === 1 && /longe da borda/.test(farClick.toast) && !afterEsc.banner && !afterEsc.catcher && afterEsc.sel.join() === 'bd1',
  JSON.stringify({ banner, farClick, afterEsc }),
);
await page.click('[data-testid=edge-edit-remove-0]').catch(() => undefined);
const brGone = await ev(() => ({ edits: window.__diretor.session.view.clips.find((x) => x.id === 'bd1').mask.edits?.length ?? 0, brush: !!document.querySelector('[data-testid=mask-brush]') }));
check('Apagar o ajuste da borda e desligar o pincel', brGone.edits === 0 && !brGone.brush, JSON.stringify(brGone));
await ev(() => {
  const s = window.__diretor.session;
  const media = s.project.media.find((m) => /borda quadrado/.test(m.path ?? m.name ?? ''));
  s.dispatch([{ op: 'removeClip', clipId: 'bd-txt' }, { op: 'removeClip', clipId: 'bd1' }, ...(media ? [{ op: 'removeMedia', mediaId: media.id }] : [])]);
  s.setSelection({ clipIds: ['mk1'] });
  window.__diretor.playback.seek(1);
});
await settled();

// ---- Recortar sozinho, neon e camadas esquecidas. A "IA" do recorte é um modelo de mentira (tests/modelos): o que é
// vermelho é pessoa. No app instalado, isto confere também que o onnxruntime foi junto e abre.
const rcVideo = join(out, 'recorte vermelho.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x101418:s=640x360:r=30:d=2', '-f', 'lavfi', '-i', 'color=c=red:s=120x360:r=30:d=2', '-filter_complex', '[0][1]overlay=x=260:y=0', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', rcVideo]);
await ev((f) => window.__diretor.importPaths(f), [rcVideo]);
await ev(() => {
  const s = window.__diretor.session;
  const media = s.project.media.find((m) => /recorte vermelho/.test(m.path ?? m.name ?? ''));
  s.dispatch([
    { op: 'addClip', clip: { kind: 'video', id: 'rc1', mediaId: media.id, start: 10, in: 0, duration: 2 } },
    { op: 'addClip', clip: { kind: 'title', id: 'rc-txt', text: 'MMMM', start: 10, duration: 2, style: { fontSize: 150, color: '#ffffff' } } },
  ]);
  s.setSelection({ clipIds: ['rc-txt'] });
  window.__diretor.playback.seek(11);
});
await settled();
/** Cores do quadro (0 a 1 da largura e da altura) na prévia parada. */
const pxAt = (list) =>
  ev((pts) => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = 640;
    t.height = 360;
    const x = t.getContext('2d');
    x.drawImage(c, 0, 0, 640, 360);
    return pts.map(([a, b]) => [...x.getImageData(Math.round(a), Math.round(b), 1, 1).data].slice(0, 3));
  }, list);
/** Quantos pixels claros (letra) há dentro da faixa da "pessoa" e fora dela. */
const inkIn = () =>
  ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = 640;
    t.height = 360;
    const x = t.getContext('2d');
    x.drawImage(c, 0, 0, 640, 360);
    const d = x.getImageData(0, 0, 640, 360).data;
    const n = { person: 0, out: 0 };
    for (let i = 0; i < d.length; i += 4) {
      const px = (i / 4) % 640;
      if (d[i + 1] < 160) continue;
      if (px > 268 && px < 372) n.person++;
      else if (px < 252 || px > 388) n.out++;
    }
    return n;
  });
const rcInk0 = await inkIn();
await page.click('[data-testid=behind-person-toggle]', { timeout: 5000 }).catch(() => undefined);
const rcReady = await untilMs(() => ev(() => { const d = window.__diretor; return d.cutouts.state(d.session.view, d.session.view.clips.find((c) => c.id === 'rc1'))?.phase === 'ready'; }), 90_000);
await untilMs(async () => (await inkIn()).person === 0, 10_000);
const rcInk1 = await inkIn();
const rc = await ev(() => {
  const d = window.__diretor;
  const s = d.session;
  return { cutout: s.view.clips.find((c) => c.id === 'rc1').cutout, mode: s.view.clips.find((c) => c.id === 'rc-txt').matte?.mode, state: d.cutouts.state(s.view, s.view.clips.find((c) => c.id === 'rc1')), box: document.querySelector('[data-testid=cutout-box]')?.textContent };
});
await shot('recorte-sozinho');
check(
  'Atrás da pessoa sem ninguém marcado: a IA recorta sozinha e a letra passa por trás, com um clique',
  rcReady && rc.cutout === true && rc.mode === 'person' && rcInk0.person > 500 && rcInk1.person === 0 && rcInk1.out > 1000,
  JSON.stringify({ rcInk0, rcInk1, rc }),
);
// Pincel do recorte: "É fundo" devolve a letra naquele pedaço da pessoa; um Ctrl+Z tira.
await page.locator('[data-testid=cutout-brush]').scrollIntoViewIfNeeded();
await page.click('[data-testid=cutout-brush-back]');
const rcBox = await page.locator('[data-testid=preview-canvas]').boundingBox();
await page.mouse.move(rcBox.x + rcBox.width * 0.5, rcBox.y + rcBox.height * 0.46);
await page.mouse.down();
await page.mouse.move(rcBox.x + rcBox.width * 0.5, rcBox.y + rcBox.height * 0.54, { steps: 5 });
await page.mouse.up();
const rcPainted = await untilMs(async () => (await inkIn()).person > 50, 15_000);
const rcPaint = await ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'rc1').cutoutPaint?.map((x) => x.mode));
// O traço procura o movimento da imagem depois de pronto: espera acabar, para o desfazer pegar tudo junto.
await untilMs(() => ev(() => !/procurando|seguindo/i.test(document.querySelector('[data-testid=cutout-strokes]')?.textContent ?? '')), 20_000);
await shot('recorte-pincel');
await page.click('[data-testid=cutout-brush-back]');
await ev(() => window.__diretor.session.undo());
const rcBack = await untilMs(async () => (await inkIn()).person === 0, 10_000);
check('Pincel do recorte: pintar "É fundo" mostra a letra naquele lugar, e um Ctrl+Z desfaz', rcPainted && rcPaint?.join() === 'back' && rcBack, JSON.stringify({ rcPainted, rcPaint, rcBack, now: await inkIn() }));
// Trocar a mídia: o arquivo muda e o resto do clipe fica.
await ev(() => {
  const s = window.__diretor.session;
  const own = s.project.media.find((m) => m.id === s.project.clips.find((c) => c.id === 'rc1').mediaId);
  s.dispatch([{ op: 'addMedia', media: { ...own, id: 'rc-outro', name: 'outro.mp4' } }, { op: 'setKeyframes', clipId: 'rc1', prop: 'scale', keys: [[0, 1], [1, 1.2]] }]);
  s.setSelection({ clipIds: ['rc1'] });
});
await page.selectOption('[data-testid=swap-media]', 'rc-outro');
const swapped = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'rc1');
  return { media: c.mediaId, start: c.start, keys: c.props.scale.keyframes.length, cutout: c.cutout, label: s.past.at(-1)?.label };
});
check('Trocar o arquivo do clipe mantém lugar, keyframes e recorte', swapped.media === 'rc-outro' && swapped.start === 10 && swapped.keys === 2 && swapped.cutout === true && swapped.label === 'Trocar a mídia', JSON.stringify(swapped));
await ev(() => {
  const s = window.__diretor.session;
  s.undo();
  s.undo();
  s.setSelection({ clipIds: ['rc-txt'] });
});
// Neon: um clique na cor, e a luz sai da letra e clareia o fundo em volta; a prévia tocando desenha igual à parada.
await ev(() => window.__diretor.session.dispatch([{ op: 'setMatte', clipId: 'rc-txt', remove: true }]));
await settled();
const nearText = [[60, 100], [120, 260], [560, 100]];
const neon0 = await pxAt(nearText);
await page.click('[data-testid=neon-rosa]', { timeout: 5000 }).catch(() => undefined);
await settled();
const neon1 = await pxAt(nearText);
const neonOn = await ev(() => ({ neon: window.__diretor.session.view.clips.find((c) => c.id === 'rc-txt').style.neon, label: window.__diretor.session.past.at(-1)?.label }));
await shot('neon');
const neonCmp = await ev(() => window.__diretor.compareCompositors(1));
let neonDb = null;
if (neonCmp) {
  writeFileSync(join(out, 'neon-placa.png'), Buffer.from(neonCmp.gl.split(',')[1], 'base64'));
  writeFileSync(join(out, 'neon-canvas.png'), Buffer.from(neonCmp.cpu.split(',')[1], 'base64'));
  neonDb = psnr(join(out, 'neon-placa.png'), join(out, 'neon-canvas.png'));
}
await page.click('[data-testid=neon-off]').catch(() => undefined);
await settled();
const neon2 = await pxAt(nearText);
const lit = (a, b) => a.reduce((n, c, i) => n + Math.max(0, c[0] - b[i][0]), 0) / a.length;
check(
  'Neon: um clique acende a luz em volta da letra (igual tocando e parada) e Sem neon apaga',
  !!neonOn.neon && lit(neon1, neon0) > 8 && Math.abs(lit(neon2, neon0)) < 1 && (neonDb === null || neonDb > 33),
  JSON.stringify({ neonOn, antes: neon0, neon: neon1, depois: neon2, dB: neonDb }),
);
// Camadas que nunca aparecem: a aba Camadas conta e apaga de uma vez, depois de confirmar (Ctrl+Z traz de volta).
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch(['es1', 'es2'].flatMap((id) => [{ op: 'addClip', clip: { kind: 'title', id, text: 'esquecida', start: 10, duration: 1 } }, { op: 'setProperty', clipId: id, prop: 'opacity', value: 0 }]));
  s.setSelection({ clipIds: [] });
});
await page.click('[data-testid=tab-layers]').catch(() => undefined);
await page.waitForSelector('[data-testid=layers-lost]', { timeout: 5000 }).catch(() => undefined);
const lostText = await ev(() => document.querySelector('[data-testid=layers-lost]')?.textContent ?? '');
await page.click('[data-testid=layers-lost-clean]').catch(() => undefined);
await shot('camadas-esquecidas');
const lostAsk = await ev(() => window.__diretor.session.project.clips.filter((c) => /^es/.test(c.id)).length);
await page.click('[data-testid=layers-lost-yes]').catch(() => undefined);
const lostGone = await ev(() => ({ ids: window.__diretor.session.project.clips.map((c) => c.id), label: window.__diretor.session.past.at(-1)?.label, note: !!document.querySelector('[data-testid=layers-lost]') }));
check(
  'Camadas invisíveis esquecidas: a aba Camadas avisa, pergunta e apaga só elas num passo',
  /2 camadas que nunca aparecem/.test(lostText) && lostAsk === 2 && !lostGone.ids.some((x) => /^es/.test(x)) && lostGone.ids.includes('rc-txt') && lostGone.label === 'Apagar camadas invisíveis' && !lostGone.note,
  JSON.stringify({ lostText, lostAsk, lostGone }),
);
await ev(() => {
  const s = window.__diretor.session;
  const media = s.project.media.find((m) => /recorte vermelho/.test(m.path ?? m.name ?? ''));
  s.dispatch([{ op: 'removeClip', clipId: 'rc-txt' }, { op: 'removeClip', clipId: 'rc1' }, { op: 'removeMedia', mediaId: media.id }]);
  s.setSelection({ clipIds: ['mk1'] });
  window.__diretor.playback.seek(1);
});
await settled();

// ---- Rastrear: a máscara em volta do quadrado no segundo 1; o botão segue ele pelo clipe todo.
const pct = (t) => ({ maskX: ((sq(t).x / 640 - 0.5) * 100).toFixed(2), maskY: ((sq(t).y / 360 - 0.5) * 100).toFixed(2) });
await ev(() => window.__diretor.session.dispatch([{ op: 'setMask', clipId: 'mk1', remove: true }]));
await ev((v) => window.__diretor.session.dispatch([{ op: 'setMask', clipId: 'mk1', template: 'rect', set: { maskX: v.x, maskY: v.y, maskW: 12.5, maskH: 22.2 } }]), { x: Number(pct(1).maskX), y: Number(pct(1).maskY) });
await ev(() => window.__diretor.playback.seek(1));
await settled();
await page.click('[data-testid=track-start]').catch(() => undefined);
const trkDone = await untilMs(() => ev(() => !!document.querySelector('[data-testid=track-result]')), 30_000);
await untilMs(() => ev(() => !!window.__diretor.session.view.clips.find((x) => x.id === 'mk1').props.maskX?.keyframes.length), 3000);
const trk = await ev(() => {
  const s = window.__diretor.session;
  const c = s.view.clips.find((x) => x.id === 'mk1');
  const val = (prop, t) => {
    const ks = c.props[prop].keyframes;
    if (t <= ks[0].t) return ks[0].v;
    for (let i = 1; i < ks.length; i++) if (t <= ks[i].t) return ks[i - 1].v + ((ks[i].v - ks[i - 1].v) * (t - ks[i - 1].t)) / (ks[i].t - ks[i - 1].t);
    return ks.at(-1).v;
  };
  return { n: c.props.maskX.keyframes.length, group: c.props.maskX.keyframes[0].group, at: [0, 1, 2, 2.9].map((t) => [val('maskX', t), val('maskY', t)]), label: s.past.at(-1)?.label, text: document.querySelector('[data-testid=track-result]')?.textContent };
});
// O quadrado anda em linha reta: poucos pontos, perto do lugar certo (o overlay do ffmpeg põe o quadrado em pixel par: até ~1,7 px de degrau).
const trkErr = Math.max(...[0, 1, 2, 2.9].map((t, i) => Math.max(Math.abs(trk.at[i][0] - Number(pct(t).maskX)) * 6.4, Math.abs(trk.at[i][1] - Number(pct(t).maskY)) * 3.6)));
await ev(() => window.__diretor.playback.seek(2.5));
await settled();
await shot('rastreio-1-mascara-seguindo');
check('Rastrear: a máscara segue o quadrado pelo clipe todo, com poucos pontos (grupo Rastreio)', trkDone && trk.n >= 2 && trk.n <= 8 && trk.group === 'rastreio' && trkErr < 2 && trk.label === 'Máscara seguindo o objeto', `erro máximo ${trkErr.toFixed(2)} px · ${trk.n} pontos · ${trk.text}`);

// + Texto que segue: nasce em cima do quadrado e anda junto.
await page.click('[data-testid=track-add-text]').catch(() => undefined);
const trkText = await ev(() => {
  const s = window.__diretor.session;
  const t = s.view.clips.find((c) => c.kind === 'title');
  if (!t) return null;
  const ks = t.props.x?.keyframes ?? [];
  return { start: t.start, dur: t.duration, x0: ks[0]?.v, x1: ks.at(-1)?.v, t1: ks.at(-1)?.t, y0: t.props.y?.keyframes[0]?.v, sel: s.selection.clipIds[0] === t.id, label: s.past.at(-1)?.label };
});
await ev(() => window.__diretor.playback.seek(2));
await settled();
await shot('rastreio-2-texto-seguindo');
// O texto começa sobre o quadrado (x do centro = 140 − 320) e anda 200 px em 3 s, como ele.
check(
  '+ Texto que segue: o texto nasce em cima do objeto e anda junto (um passo de desfazer)',
  !!trkText && Math.abs(trkText.x0 - (140 - 320)) < 2 && Math.abs(trkText.x1 - trkText.x0 - (trkText.t1 * 200) / 3) < 2 && trkText.y0 < sq(0).y - 180 && trkText.sel && trkText.label === 'Texto seguindo o objeto',
  JSON.stringify(trkText),
);

// Cancelar no meio: o ffmpeg do rastreio para e nada muda no projeto.
await ev(() => {
  const s = window.__diretor.session;
  const m = s.project.media.map((x) => x.id);
  s.dispatch([{ op: 'addClip', clip: { kind: 'video', id: 'mk2', mediaId: m[1], start: 3, in: 0, duration: 60 } }, { op: 'setMask', clipId: 'mk2', template: 'rect', set: { maskX: -17.7, maskY: 5.6, maskW: 12.5, maskH: 22.2 } }]);
  s.setSelection({ clipIds: ['mk2'] });
});
await ev(() => window.__diretor.playback.seek(3));
await settled();
const revBefore = await ev(() => window.__diretor.session.project.revision);
await page.click('[data-testid=track-start]').catch(() => undefined);
const sawProgress = await untilMs(() => ev(() => !!document.querySelector('[data-testid=track-progress]')), 5000);
await untilMs(() => ev(() => (window.__diretor.tracking.running()[0]?.done ?? 0) > 0.02), 10_000);
await shot('rastreio-3-andamento');
await page.click('[data-testid=track-cancel]').catch(() => undefined);
const trkStopped = await untilMs(async () => ffmpegRunning() === 0, 5000);
const trkCancel = await ev(() => ({ state: window.__diretor.tracking.forClip('mk2')?.state, rev: window.__diretor.session.project.revision, start: !!document.querySelector('[data-testid=track-start]') }));
check('rastreio longo: o andamento aparece e Cancelar para o ffmpeg sem mexer no projeto', sawProgress && trkStopped && trkCancel.state === 'cancelled' && trkCancel.rev === revBefore && trkCancel.start, JSON.stringify(trkCancel));

// O Claude rastreia pela região que ele mesmo dá e propõe o título seguindo o quadrado, em rascunho.
await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'mk2' }, ...window.__diretor.session.project.clips.filter((c) => c.kind === 'title').map((c) => ({ op: 'removeClip', clipId: c.id })), { op: 'addClip', clip: { kind: 'title', id: 'mkT', text: 'PRODUTO', start: 0, duration: 3 } }, { op: 'setProperty', clipId: 'mkT', prop: 'y', value: -90 }]));
const cTrack = await tool('track_object', { clipId: 'mk1', time: 1.5, region: { x: (sq(1.5).x / 640) * 100, y: (sq(1.5).y / 360) * 100, w: 12.5, h: 22.2 } });
const mkCtx = await tool('get_context');
const mkProp = await tool('propose_edit', {
  requestId: 'e2e-rastreio',
  baseRevision: mkCtx.revision,
  title: 'Título seguindo o produto',
  steps: [{ label: 'Seguir', ops: [{ op: 'followTrack', trackId: cTrack.trackId, clipId: 'mk1', target: 'mkT' }] }],
});
await page.waitForSelector('[data-testid=discard]', { timeout: 10_000 }).catch(() => null);
const mkDraft = await ev(() => {
  const s = window.__diretor.session;
  return { saved: s.project.clips.find((c) => c.id === 'mkT').props.x?.keyframes.length ?? 0, draft: s.view.clips.find((c) => c.id === 'mkT').props.x?.keyframes.length ?? 0 };
});
await ev(() => window.__diretor.playback.seek(2.2));
await settled();
await shot('rastreio-4-rascunho-do-claude');
check(
  'o Claude rastreia (track_object) e propõe o título seguindo o objeto em rascunho',
  cTrack.state === 'done' && cTrack.followed?.start === 0 && cTrack.followed?.end > 2.9 && cTrack.canFollow?.includes('mkT') && mkProp.status === 'active' && mkDraft.saved === 0 && mkDraft.draft >= 2,
  `${JSON.stringify({ state: cTrack.state, followed: cTrack.followed, path: cTrack.path?.length })} · ${JSON.stringify(mkDraft)}`,
);
await page.click('[data-testid=accept]').catch(() => undefined);
const mkAccepted = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'mkT').props.x?.keyframes.every((k) => k.group === 'rastreio'));
check('aceitar grava o título andando junto (pontos do grupo Rastreio)', mkAccepted === true, String(mkAccepted));
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---- Prender no vídeo (no painel do título): com o vídeo dando zoom (1× → 1,2×), um clique prende o título no pedaço do
// vídeo embaixo dele (o quadrado): ele anda e cresce junto, sem keyframes. Soltar tira; Marcar o lugar (arrastar na prévia) prende de novo.
const zoomOf = (t) => 1 + (0.2 * t) / 3;
// Onde o meio do quadrado aparece no quadro (px do projeto, a partir do meio) com o zoom do vídeo.
const sqScreen = (t) => ({ x: (sq(t).x - 320) * zoomOf(t), y: (sq(t).y - 180) * zoomOf(t) });
await ev((at) => {
  const s = window.__diretor.session;
  s.dispatch([
    ...s.project.clips.filter((c) => c.kind === 'title').map((c) => ({ op: 'removeClip', clipId: c.id })),
    ...(s.project.clips.find((c) => c.id === 'mk1')?.mask ? [{ op: 'setMask', clipId: 'mk1', remove: true }] : []),
    { op: 'setKeyframe', clipId: 'mk1', prop: 'scale', t: 0, v: 1, ease: 'linear' },
    { op: 'setKeyframe', clipId: 'mk1', prop: 'scale', t: 3, v: 1.2, ease: 'linear' },
    { op: 'addClip', clip: { kind: 'title', id: 'gr1', text: 'AQUI', start: 0, duration: 3, style: { fontSize: 36 } } },
    { op: 'setProperty', clipId: 'gr1', prop: 'x', value: at.x },
    { op: 'setProperty', clipId: 'gr1', prop: 'y', value: at.y },
  ]);
  s.setSelection({ clipIds: ['gr1'] });
  window.__diretor.playback.seek(1);
}, { x: Math.round(sqScreen(1).x), y: Math.round(sqScreen(1).y) });
await settled();
const grSection = await page.waitForSelector('[data-testid=stick-scene]', { timeout: 5000 }).then(() => true).catch(() => false);
await page.click('[data-testid=stick-scene-start]').catch(() => undefined);
const grDone = await untilMs(() => ev(() => !!window.__diretor.session.view.clips.find((x) => x.id === 'gr1')?.pin), 30_000);
const grOf = () =>
  ev(() => {
    const s = window.__diretor.session;
    const c = s.view.clips.find((x) => x.id === 'gr1');
    return {
      n: c.props.x.keyframes.length + (c.props.scale?.keyframes.length ?? 0),
      at: [0, 2, 2.9].map((t) => { const q = window.__diretor.placeOnScreen('gr1', t); return [q.x, q.y, q.scale]; }),
      label: s.past.at(-1)?.label,
      result: document.querySelector('[data-testid=stick-scene-result]')?.textContent ?? null,
    };
  });
const grSize = await ev(() => !!document.querySelector('[data-testid=stick-scene-size]'));
const gr = await grOf();
// O meio do título anda como o quadrado na tela (com o zoom) e o tamanho cresce com o zoom (1 no quadro marcado).
const grErr = (g) =>
  Math.max(
    ...[0, 2, 2.9].map((t, i) =>
      Math.max(Math.abs(g.at[i][0] - Math.round(sqScreen(1).x) - (sqScreen(t).x - sqScreen(1).x)), Math.abs(g.at[i][1] - Math.round(sqScreen(1).y) - (sqScreen(t).y - sqScreen(1).y))),
    ),
  );
const grScaleErr = (g) => Math.max(...[0, 2, 2.9].map((t, i) => Math.abs(g.at[i][2] - zoomOf(t) / zoomOf(1))));
await ev(() => window.__diretor.playback.seek(2.4));
await settled();
await shot('rastreio-5-prender-no-video');
check(
  'Prender no vídeo: um clique prende o título no fundo embaixo dele; com o zoom do vídeo ele anda e cresce junto, sem keyframes',
  grSection && grSize === true && grDone && grErr(gr) < 3 && grScaleErr(gr) < 0.02 && gr.n === 0 && gr.label === 'Prender no vídeo' && /Presa de/.test(gr.result ?? ''),
  `erro ${grErr(gr).toFixed(2)} px, tamanho ${grScaleErr(gr).toFixed(4)} · ${JSON.stringify(gr)}`,
);
await page.click('[data-testid=stick-scene-bake]').catch(() => undefined);
const grBake = await grOf();
check(
  'Virar keyframes: a camada presa vira keyframes editáveis e continua no mesmo lugar',
  grBake.n >= 4 && grBake.n <= 60 && grBake.at.every((q, k) => Math.abs(q[0] - gr.at[k][0]) < 0.6 && Math.abs(q[1] - gr.at[k][1]) < 0.6 && Math.abs(q[2] - gr.at[k][2]) < 0.01),
  JSON.stringify(grBake),
);
await page.keyboard.press('Control+z');
await page.click('[data-testid=stick-scene-release]').catch(() => undefined);
const grFree = await ev(() => {
  const c = window.__diretor.session.view.clips.find((x) => x.id === 'gr1');
  return { pin: !!c.pin, x: c.props.x.keyframes.length, label: window.__diretor.session.past.at(-1)?.label };
});
// Solta, ela fica onde estava na agulha: volta para cima do quadrado antes de prender de novo.
await ev((at) => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 'gr1', prop: 'x', value: at.x }, { op: 'setProperty', clipId: 'gr1', prop: 'y', value: at.y }]), { x: Math.round(sqScreen(1).x), y: Math.round(sqScreen(1).y) });
await ev(() => window.__diretor.playback.seek(1));
await settled();
await page.click('[data-testid=stick-scene-pick]').catch(() => undefined);
const grPick = await page.waitForSelector('[data-testid=scene-pick]', { timeout: 3000 }).then(() => true).catch(() => false);
const grCanvas = await page.locator('[data-testid=preview-canvas]').boundingBox();
if (grPick && grCanvas) {
  // Em volta do quadrado na tela (o zoom em 1 s), de um canto ao outro.
  const at = (dx, dy) => [grCanvas.x + (grCanvas.width * (320 + sqScreen(1).x + dx)) / 640, grCanvas.y + (grCanvas.height * (180 + sqScreen(1).y + dy)) / 360];
  const [ax, ay] = at(-44, -44);
  const [bx, by] = at(44, 44);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 4 });
  await page.mouse.move(bx, by, { steps: 4 });
  await page.mouse.up();
}
const grDone2 = await untilMs(() => ev(() => !!window.__diretor.session.view.clips.find((x) => x.id === 'gr1')?.pin), 30_000);
const gr2 = await grOf();
check(
  'Soltar deixa a camada livre; Marcar o lugar (arrastar na prévia em volta do pedaço) prende de novo',
  !grFree.pin && grFree.x === 0 && grFree.label === 'Soltar do vídeo' && grPick && grDone2 && grErr(gr2) < 3 && gr2.label === 'Prender no vídeo' && !(await page.locator('[data-testid=scene-pick]').count()),
  `erro ${grErr(gr2).toFixed(2)} px · ${JSON.stringify({ grFree, gr2 })}`,
);
// ---- Grupo (Ctrl+G): o título preso e uma forma viram um grupo; o tamanho e o giro dele valem para os dois em volta do
// meio, e Ctrl+Shift+G desfaz o grupo com tudo no mesmo lugar.
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([{ op: 'addClip', clip: { kind: 'shape', id: 'gr2', start: 0, duration: 3, shape: { type: 'rect', width: 80, height: 30, radius: 6, color: '#d43f6f' } } }, { op: 'setProperty', clipId: 'gr2', prop: 'y', value: -120 }]);
  s.setSelection({ clipIds: ['gr1', 'gr2'] });
});
const place2 = () => ev(() => ['gr1', 'gr2'].map((id) => { const q = window.__diretor.placeOnScreen(id, 1); return [q.x, q.y, q.scale, q.rotZ]; }));
const same = (a, b) => a.every((q, k) => q.every((v, m) => Math.abs(v - b[k][m]) < 0.6));
const grp0 = await place2();
await page.keyboard.press('Control+g');
const grpId = await ev(() => window.__diretor.session.view.clips.find((c) => c.group)?.id ?? null);
const grp1 = await place2();
await ev((id) => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: id, prop: 'scale', value: 1.5 }, { op: 'setProperty', clipId: id, prop: 'rotZ', value: 90 }]), grpId);
await settled();
await shot('grupo-1');
const grp2 = await place2();
await page.keyboard.press('Control+Shift+g');
const grp3 = await place2();
const gap = (q) => Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]);
check(
  'Grupo (Ctrl+G): nada sai do lugar ao agrupar; tamanho e giro valem para todos em volta do meio; Ctrl+Shift+G solta tudo onde está',
  !!grpId && same(grp0, grp1) && Math.abs(gap(grp2) - 1.5 * gap(grp0)) < 1 && Math.abs(grp2[1][3] - 90) < 0.1 && same(grp2, grp3) && !(await ev(() => window.__diretor.session.view.clips.some((c) => c.group || c.parentId))),
  JSON.stringify({ grpId, grp0, grp1, grp2, grp3 }),
);
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---- Prender no 3D do vídeo: uma parede com desenho andando aos trancos (30 q/s num projeto de 60), com um quadrado
// vermelho nela. Pela tela: marcar a coisa plana, clicar o lugar, corrigir noutro quadro. Tocando, a camada não treme.
{
  const vel = 1.1; // a parede é um pouco maior que o quadro
  const wall = join(out, 'parede.mp4');
  execFileSync(FFMPEG, [
    '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', "nullsrc=s=80x45:r=30:d=4,format=gray,geq=lum='40+random(1)*170*eq(N,0)+if(gt(N,0),lum(X,Y),0)',trim=end_frame=1,scale=1280:720:flags=bicubic,format=yuv444p,drawbox=x=620:y=340:w=40:h=40:color=red:t=fill,loop=loop=119:size=1:start=0,setpts=N/30/TB",
    '-vf', "scale=1408:792,crop=1280:720:'64+60*sin(n*0.35)':'36+30*cos(n*0.27)',scale=640:360", '-frames:v', '120', '-r', '30', '-c:v', 'libx264', '-crf', '14', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', wall,
  ]);
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    Object.assign(p, { clips: [], media: [], luts: [], settings: { width: 640, height: 360, fps: 60 } });
    d.session.load(p, null);
    d.pages.set('editar');
  });
  await ev((f) => window.__diretor.importPaths([f]), wall);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  // O meio do quadrado vermelho no quadro da tela, no instante t.
  const red = (t) => {
    const n = Math.floor(t * 30 + 1e-3);
    return [320 * vel - 32 - 30 * Math.sin(n * 0.35), 180 * vel - 18 - 15 * Math.cos(n * 0.27)];
  };
  const wallClip = await ev(() => {
    const s = window.__diretor.session;
    const v = s.project.clips[0].id;
    s.dispatch([
      { op: 'updateClip', clipId: v, set: { muted: true } },
      { op: 'addClip', clip: { kind: 'shape', id: 'g3q', start: 0, duration: 3.9, shape: { type: 'rect', width: 30, height: 30, color: '#00ff00' } } },
    ]);
    s.setSelection({ clipIds: ['g3q'] });
    return v;
  });
  const goTo = async (t) => {
    await ev((x) => window.__diretor.playback.seek(x), t);
    await settled();
  };
  const cv = page.locator('[data-testid=preview-canvas]');
  const onScreen = async ([x, y]) => {
    const b = await cv.boundingBox();
    return [b.x + (x * b.width) / 640, b.y + (y * b.height) / 360];
  };
  const dragTo = async (a, b) => {
    await page.mouse.move(...a);
    await page.mouse.down();
    await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 3 });
    await page.mouse.move(...b, { steps: 3 });
    await page.mouse.up();
  };
  await goTo(1.01);
  await page.waitForSelector('[data-testid=glue-area-plane]', { timeout: 5000 }).catch(() => undefined);
  await page.click('[data-testid=glue-area-plane]', { timeout: 5000 }).catch(() => undefined);
  await dragTo(await onScreen([50, 30]), await onScreen([590, 330]));
  const g3Found = await page.waitForSelector('[data-testid=glue-ready]', { timeout: 30_000 }).then(() => true).catch(() => false);
  await page.click('[data-testid=glue-place-1]', { timeout: 5000 }).catch(() => undefined);
  await page.waitForSelector('[data-testid=glue-pick]', { timeout: 5000 }).catch(() => undefined);
  await page.mouse.click(...(await onScreen(red(1.01))));
  const g3Dot = await page.waitForSelector('[data-testid=glue-dot-0]', { timeout: 5000 }).then(() => true).catch(() => false);
  await shot('prender-3d-1-marcado');
  // Noutro quadro, a alça aparece onde o 3D diz: em cima do quadrado.
  await goTo(2.21);
  const g3At = await page.locator('[data-testid=glue-dot-0]').boundingBox().catch(() => null);
  const want = await onScreen(red(2.21));
  const g3Off = g3At ? Math.hypot(g3At.x + g3At.width / 2 - want[0], g3At.y + g3At.height / 2 - want[1]) : 99;
  await dragTo(await onScreen(red(2.21)), await onScreen(red(2.21).map((v, i) => v + (i ? 0 : 0.6))));
  const g3Marks = await ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'g3q')?.glue?.marks.length ?? 0);
  await page.click('[data-testid=glue-adjust]', { timeout: 5000 }).catch(() => undefined);
  check('Prender no 3D do vídeo: marcar algo plano, clicar o lugar e corrigir noutro quadro, tudo na prévia', g3Found && g3Dot && g3Off < 4 && g3Marks === 2, JSON.stringify({ g3Found, g3Dot, g3Off, g3Marks }));

  /** A distância entre o quadrado do vídeo e a camada, em cada desenho da prévia (parada em vários quadros, ou tocando). */
  const gaps = (play) =>
    ev(async (play) => {
      const D = window.__diretor;
      const src = document.querySelector('[data-testid=preview-canvas]');
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const g = c.getContext('2d', { willReadFrequently: true });
      const got = [];
      const measure = () => {
        g.drawImage(src, 0, 0, 640, 360);
        const d = g.getImageData(0, 0, 640, 360).data;
        const a = [0, 0, 0];
        const b = [0, 0, 0];
        for (let i = 0; i < d.length; i += 4) {
          const to = d[i] > 150 && d[i + 1] < 90 && d[i + 2] < 90 ? a : d[i + 1] > 170 && d[i] < 90 && d[i + 2] < 90 ? b : null;
          if (!to) continue;
          to[0] += (i / 4) % 640;
          to[1] += Math.floor(i / 2560);
          to[2]++;
        }
        if (a[2] && b[2]) got.push([a[0] / a[2] - b[0] / b[2], a[1] / a[2] - b[1] / b[2]]);
      };
      if (play) {
        let last = -1;
        D.playback.seek(0);
        D.playback.set({ playing: true });
        await new Promise((done) => {
          const step = () => {
            if (D.previewState.draws !== last) {
              last = D.previewState.draws;
              measure();
            }
            const p = D.playback.get();
            if (p.playing && p.time < 3.4) requestAnimationFrame(step);
            else done();
          };
          requestAnimationFrame(step);
        });
        D.playback.set({ playing: false });
      } else
        for (let i = 0; i < 16; i++) {
          D.playback.seek((i * 13 + 0.3) / 60);
          await D.previewSettled();
          measure();
        }
      const mid = [0, 1].map((k) => got.map((q) => q[k]).sort((x, y) => x - y)[got.length >> 1]);
      const off = got.map((q) => Math.hypot(q[0] - mid[0], q[1] - mid[1]));
      return { n: got.length, mid, max: Math.max(...off), shaky: off.filter((v) => v > 2).length };
    }, play);
  // Ao lado do quadrado (40 px acima), para medir os dois.
  await ev(() => window.__diretor.session.dispatch([{ op: 'glue3d', clipId: 'g3q', x: 0, y: -40 }]));
  const g3Still = await gaps(false);
  const g3Play = await gaps(true);
  check('Preso no 3D do vídeo: parada, a camada fica no lugar em todos os quadros', g3Still.n === 16 && g3Still.max < 1.5 && Math.abs(g3Still.mid[1] - 40) < 2, JSON.stringify(g3Still));
  check('Preso no 3D do vídeo: tocando, a camada segue o quadro que está na tela e não treme', g3Play.n > 20 && g3Play.shaky === 0, JSON.stringify(g3Play));

  // Pela IA: track_scene3d + glue3d em rascunho, só dentro de uma superfície.
  const r0 = red(1.01);
  const box3 = [[-60, -35], [60, -35], [60, 35], [-60, 35]].map(([x, y]) => [r0[0] + x, r0[1] + y]);
  let g3Mcp = await tool('track_scene3d', { clipId: wallClip, time: 1.01, kind: 'plane', area: [[50, 30], [590, 330]] });
  for (let i = 0; i < 5 && g3Mcp.state === 'pending'; i++) g3Mcp = await tool('track_scene3d', { solveId: g3Mcp.solveId });
  const g3Ctx = await tool('get_context');
  const g3Prop = await tool('propose_edit', {
    requestId: 'e2e-prender-3d',
    baseRevision: g3Ctx.revision,
    title: 'Só dentro do vidro',
    steps: [{ label: 'Prender', ops: [{ op: 'updateClip', clipId: 'g3q', set: { shape: { width: 400, height: 300 } } }, { op: 'glue3d', clipId: 'g3q', solveId: g3Mcp.solveId, marks: [{ time: 1.01, points: box3 }], inside: { radius: 8 }, x: 0, y: 0 }] }],
  });
  await goTo(2.21);
  const area = (color) =>
    ev((green) => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const g = c.getContext('2d');
      g.drawImage(document.querySelector('[data-testid=preview-canvas]'), 0, 0, 640, 360);
      const d = g.getImageData(0, 0, 640, 360).data;
      const o = { n: 0, x0: 999, x1: 0, y0: 999, y1: 0, hole: 0 };
      for (let i = 0; i < d.length; i += 4) {
        const x = (i / 4) % 640;
        const y = Math.floor(i / 2560);
        const on = green ? d[i + 1] > 170 && d[i] < 90 && d[i + 2] < 90 : d[i + 2] > 170 && d[i] < 90 && d[i + 1] < 90;
        if (!on) continue;
        o.n++;
        if (x > 264 && x < 316) o.hole++;
        Object.assign(o, { x0: Math.min(o.x0, x), x1: Math.max(o.x1, x), y0: Math.min(o.y0, y), y1: Math.max(o.y1, y) });
      }
      return o;
    }, color === 'green');
  const g3In = await area('green');
  const r2 = red(2.21);
  await shot('prender-3d-2-so-dentro');
  check(
    'a IA acha o 3D (track_scene3d) e propõe a camada aparecendo só dentro da superfície (glue3d com inside)',
    g3Mcp.state === 'done' && (g3Prop.status === 'active' || g3Prop.status === 'done') && Math.abs(g3In.x0 - (r2[0] - 60)) < 3 && Math.abs(g3In.x1 - (r2[0] + 60)) < 3 && Math.abs(g3In.y0 - (r2[1] - 35)) < 3 && Math.abs(g3In.y1 - (r2[1] + 35)) < 3,
    JSON.stringify({ g3Mcp, status: g3Prop.status, g3In, r2 }),
  );
  await page.click('[data-testid=discard]').catch(() => undefined);

  // Atrás da pessoa com o 3D ligado: tocando a prévia fica menor e parada fica inteira; o buraco tem de continuar no lugar.
  await ev((v) => {
    const s = window.__diretor.session;
    s.dispatch([
      { op: 'removeClip', clipId: 'g3q' },
      { op: 'setMask', clipId: v, points: [[-5, -50], [5, -50], [5, 50], [-5, 50]], person: true },
      // A "pessoa" anda da esquerda para a direita: em 1,5 s o meio dela está em x = 290.
      { op: 'setKeyframe', clipId: v, prop: 'maskX', t: 0, v: -20, ease: 'linear' },
      { op: 'setKeyframe', clipId: v, prop: 'maskX', t: 3.9, v: 20, ease: 'linear' },
      { op: 'addClip', clip: { kind: 'title', id: 'g3t', text: 'MMMMMM', start: 0, duration: 3.9, style: { fontSize: 130, color: '#00ff00' } } },
      { op: 'updateClip', clipId: 'g3t', set: { threeD: true } },
      { op: 'setMatte', clipId: 'g3t', source: v, mode: 'person' },
    ]);
    window.__diretor.proxies.setQuality('half');
  }, wallClip);
  await goTo(0.2);
  // Quantos pontos do título caem no miolo da "pessoa", no pior desenho tocando.
  const g3Hole = await ev(async () => {
    const D = window.__diretor;
    const src = document.querySelector('[data-testid=preview-canvas]');
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    const g = c.getContext('2d', { willReadFrequently: true });
    const o = { draws: 0, over: 0, ink: 1e9, width: 0 };
    let last = -1;
    D.playback.set({ playing: true });
    await new Promise((done) => {
      const step = () => {
        const p = D.playback.get();
        if (D.previewState.draws !== last) {
          last = D.previewState.draws;
          g.drawImage(src, 0, 0, 640, 360);
          const d = g.getImageData(0, 0, 640, 360).data;
          const mid = 320 + 6.4 * (-20 + (40 * p.time) / 3.9);
          let over = 0;
          let ink = 0;
          for (let i = 0; i < d.length; i += 4) {
            if (!(d[i + 1] > 170 && d[i] < 90 && d[i + 2] < 90)) continue;
            ink++;
            if (Math.abs(((i / 4) % 640) - mid) < 24) over++;
          }
          Object.assign(o, { draws: o.draws + 1, over: Math.max(o.over, over), ink: Math.min(o.ink, ink), width: src.width });
        }
        if (p.playing && p.time < 1.5) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    D.playback.set({ playing: false });
    return o;
  });
  await goTo(1.5);
  const g3Rest = await area('green');
  await shot('prender-3d-3-atras-da-pessoa');
  check(
    'título em 3D atrás da pessoa: o recorte fica no lugar dela tocando (prévia menor) e parada',
    g3Hole.draws > 5 && g3Hole.width < 640 && g3Hole.over === 0 && g3Hole.ink > 8000 && g3Rest.n > 8000 && g3Rest.hole === 0,
    JSON.stringify({ g3Hole, g3Rest }),
  );

  // Dois títulos em 3D no mesmo plano, com as caixas uma por cima da outra: nenhum esconde o outro.
  const inkOf = async (ids) => {
    await ev((ids) => window.__diretor.session.dispatch(ids.map(([id, opacity]) => ({ op: 'setProperty', clipId: id, prop: 'opacity', value: opacity }))), ids);
    await settled();
    return { green: (await area('green')).n, blue: (await area('blue')).n };
  };
  await ev(() => {
    window.__diretor.session.dispatch([
      { op: 'setMatte', clipId: 'g3t', remove: true },
      { op: 'updateClip', clipId: 'g3t', set: { text: 'LIKE A\n\u00a0', style: { fontSize: 60 } } },
      { op: 'addClip', clip: { kind: 'title', id: 'g3u', text: '\u00a0\nFLOWER', start: 0, duration: 3.9, style: { fontSize: 60, color: '#0000ff' } } },
      { op: 'updateClip', clipId: 'g3u', set: { threeD: true } },
      // Mais para o fundo, mas no mesmo plano inclinado: ela é desenhada antes da outra, apesar de estar por cima.
      { op: 'setProperty', clipId: 'g3u', prop: 'x', value: 40 * Math.cos((25 * Math.PI) / 180) },
      { op: 'setProperty', clipId: 'g3u', prop: 'z', value: -40 * Math.sin((25 * Math.PI) / 180) },
      ...['g3t', 'g3u'].map((clipId) => ({ op: 'setProperty', clipId, prop: 'rotY', value: 25 })),
    ]);
  });
  const alone = [await inkOf([['g3t', 1], ['g3u', 0]]), await inkOf([['g3t', 0], ['g3u', 1]])];
  const both = await inkOf([['g3t', 1], ['g3u', 1]]);
  check('dois títulos 3D no mesmo plano: as duas palavras aparecem inteiras', alone[0].green > 500 && alone[1].blue > 500 && both.green > alone[0].green * 0.99 && both.blue > alone[1].blue * 0.99, JSON.stringify({ alone, both }));
  await ev(() => {
    window.__diretor.proxies.setQuality('auto');
    window.__diretor.session.dirty = false;
  });
}

// ---- Os 4 cantos prontos de um arquivo (load_corners + glue3d) e o molde por outro vídeo tocando ----
{
  const mk = (name, bg, bar) =>
    execFileSync(FFMPEG, [
      '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=${bg}:s=640x360:r=30:d=5`, '-f', 'lavfi', '-i', `color=${bar}:s=100x360:r=30:d=5`,
      '-filter_complex', "[0][1]overlay=x='40+t*110'", '-g', '15', '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', join(out, name),
    ]);
  mk('barra.mp4', 'black', 'white');
  mk('molde.mp4', 'white', 'black');
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    Object.assign(p, { clips: [], media: [], luts: [], settings: { width: 640, height: 360, fps: 60 } });
    d.session.load(p, null);
    d.pages.set('editar');
  });
  await ev((f) => window.__diretor.importPaths(f), [join(out, 'barra.mp4'), join(out, 'molde.mp4')]);
  await page.waitForFunction(() => window.__diretor.session.project.media.length === 2);
  await ev(() => {
    const s = window.__diretor.session;
    const [b, m] = ['barra', 'molde'].map((n) => s.project.media.find((x) => x.name.includes(n)).id);
    s.dispatch([
      ...s.project.clips.map((c) => ({ op: 'removeClip', clipId: c.id })),
      { op: 'addClip', clip: { kind: 'video', id: 'c4v', mediaId: b, start: 0, duration: 4.5 } },
      { op: 'setKeyframe', clipId: 'c4v', prop: 'scale', t: 0, v: 1, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'c4v', prop: 'scale', t: 4, v: 1.6, ease: 'linear' },
      { op: 'addClip', clip: { kind: 'title', id: 'c4t', text: 'HHHHH', start: 0, duration: 4, style: { fontSize: 200, fontFamily: 'Anton', color: '#00ff00', shadow: false, wrap: false } } },
    ]);
  });
  // Os cantos de cada quadro do projeto, no formato da simulação: o pé primeiro, 4 casas no tempo.
  const quad = (i) => [[100 + i, 100 + i / 3], [420 + i * 0.6, 80 + i / 2], [424 + i * 0.6, 170 + i / 2], [104 + i, 210 + i / 4]];
  const file = join(out, 'cantos.json');
  const arco = 24;
  writeFileSync(
    file,
    JSON.stringify({
      quadros: Array.from({ length: 180 }, (_, i) => {
        const [a, b, c, d] = quad(i);
        return { i, t: Number((i / 60).toFixed(4)), cantos: { HHHHH: [d, c, b, a] }, ...(i >= 90 ? { linha: { a: d, b: c, arco } } : {}) };
      }),
    }),
  );
  const c4 = await tool('load_corners', { clipId: 'c4v', path: file });
  const bad = await tool('load_corners', { clipId: 'c4v', path: join(out, 'nao-existe.json') });
  const c4Prop = await tool('propose_edit', {
    requestId: 'e2e-cantos',
    baseRevision: (await tool('get_context')).revision,
    title: 'Presa nos cantos',
    steps: [{ label: 'Prender', ops: [{ op: 'glue3d', clipId: 'c4t', solveId: c4.corners?.[0]?.solveId }] }],
  });
  const seen = async (i) => {
    await ev((t) => window.__diretor.playback.seek(t), (i + 0.2) / 60);
    await settled();
    return ev(() => {
      const src = document.querySelector('[data-testid=preview-canvas]');
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const g = c.getContext('2d');
      g.drawImage(src, 0, 0, 640, 360);
      const d = g.getImageData(0, 0, 640, 360).data;
      const on = (x, y) => d[(y * 640 + x) * 4 + 1] > 128 && d[(y * 640 + x) * 4] < 128;
      const cols = [];
      for (let x = 0; x < 640; x++) for (let y = 0; y < 360; y++) if (on(x, y)) { cols.push([x, y]); break; }
      let foot = 0;
      const mid = Math.round((cols[0][0] + cols.at(-1)[0]) / 2);
      for (let x = mid - 25; x < mid + 25; x++) for (let y = 359; y > foot; y--) if (on(x, y)) foot = y;
      return { x0: cols[0][0], y0: cols[0][1], x1: cols.at(-1)[0] + 1, y1: cols.at(-9)[1], mid, foot: foot + 1 };
    });
  };
  // O lado das letras fica uns px para dentro da largura do texto; o topo e o pé são os dos cantos.
  const ok4 = (r, i, arc) => {
    const [a, b, c, d] = quad(i);
    const foot = d[1] + ((r.mid - d[0]) / (c[0] - d[0])) * (c[1] - d[1]) - arc;
    return Math.abs(r.x0 - a[0]) < 9 && Math.abs(r.x1 - b[0]) < 9 && Math.abs(r.y0 - a[1]) < 4 && Math.abs(r.y1 - b[1]) < 7 && Math.abs(r.foot - foot) < 3;
  };
  const c4See = [await seen(10), await seen(80), await seen(150)];
  await shot('prender-3d-4-cantos');
  check(
    'cantos prontos de um arquivo (load_corners): o texto cai neles em cada quadro, com a curva da linha, mesmo com o zoom do vídeo mudando',
    c4.corners?.length === 1 && c4.corners[0].frames === 180 && c4.corners[0].curved === 90 && bad.error === 'not_found' && ok4(c4See[0], 10, 0) && ok4(c4See[1], 80, 0) && ok4(c4See[2], 150, arco),
    JSON.stringify({ c4, bad: bad.error, status: c4Prop.status, c4See }),
  );
  await page.click('[data-testid=discard]').catch(() => undefined);

  // Arco pela tela Motion 3D: o meio das letras sobe, as pontas ficam.
  await ev(() => {
    const D = window.__diretor;
    D.session.dispatch([
      { op: 'removeClip', clipId: 'c4t' },
      { op: 'addClip', clip: { kind: 'title', id: 'c4t', text: 'HHHHH', start: 0, duration: 4, style: { fontSize: 120, fontFamily: 'Anton', color: '#00ff00', shadow: false, wrap: false } } },
      { op: 'updateClip', clipId: 'c4t', set: { threeD: true } },
    ]);
    D.session.setSelection({ clipIds: ['c4t'] });
  });
  const flat = await seen(30);
  await ev(() => window.__diretor.pages.set('motion'));
  const field = page.locator('[data-testid=arc-field] input');
  await field.fill('40');
  await field.press('Enter');
  await ev(() => window.__diretor.pages.set('editar'));
  await page.waitForSelector('[data-testid=preview-canvas]');
  const bent = await seen(30);
  check('Arco (Motion 3D): o meio do texto sobe e as pontas ficam no lugar', Math.abs(flat.foot - bent.foot - 40) < 3 && Math.abs(flat.y0 - bent.y0) < 6 && Math.abs(flat.x0 - bent.x0) < 2, JSON.stringify({ flat, bent }));

  // Volume que mantém o desenho do texto (pela tela): virado, aparece a lateral e a frente continua com o contorno dela.
  await ev(() => {
    const D = window.__diretor;
    D.session.dispatch([
      { op: 'setProperty', clipId: 'c4t', prop: 'arc', value: 0 },
      { op: 'setProperty', clipId: 'c4t', prop: 'rotY', value: 50 },
      { op: 'updateClip', clipId: 'c4t', set: { style: { stroke: '#0000ff', strokeWidth: 5 } } },
    ]);
    D.session.setSelection({ clipIds: ['c4t'] });
  });
  const inks = () =>
    ev(async () => {
      const D = window.__diretor;
      D.playback.seek(0.51);
      await D.previewSettled();
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const g = c.getContext('2d');
      g.drawImage(document.querySelector('[data-testid=preview-canvas]'), 0, 0, 640, 360);
      const d = g.getImageData(0, 0, 640, 360).data;
      const o = { green: 0, blue: 0, red: 0 };
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 1] > 200 && d[i] < 60 && d[i + 2] < 60) o.green++;
        else if (d[i + 2] > 200 && d[i] < 60 && d[i + 1] < 60) o.blue++;
        else if (d[i] > 60 && d[i + 1] < d[i] * 0.45 && d[i + 2] < d[i] * 0.45) o.red++;
      }
      return o;
    });
  const thin = await inks();
  await ev(() => window.__diretor.pages.set('motion'));
  await page.click('[data-testid=solid-drawn]');
  await page.fill('[data-testid=solid-depth]', '60');
  await page.press('[data-testid=solid-depth]', 'Enter');
  await ev(() => {
    window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'c4t', set: { solid: { side: '#ff0000', material: 'fosco' } } }]);
    window.__diretor.pages.set('editar');
  });
  await page.waitForSelector('[data-testid=preview-canvas]');
  const thick = await inks();
  await shot('prender-3d-5-volume');
  const solidNow = await ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'c4t').solid);
  // "Cor exata" (pela tela) com degradê até o fundo: as duas pontas saem nas cores escolhidas, sem a luz por cima.
  const sides = () =>
    ev(async () => {
      const D = window.__diretor;
      D.playback.seek(0.51);
      await D.previewSettled();
      const cv = document.querySelector('[data-testid=preview-canvas]');
      const c = document.createElement('canvas');
      c.width = cv.width;
      c.height = cv.height;
      const g = c.getContext('2d');
      g.drawImage(cv, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const near = (i, r, gg, b, tol) => Math.abs(d[i] - r) <= tol && Math.abs(d[i + 1] - gg) <= tol && Math.abs(d[i + 2] - b) <= tol;
      const o = { one: 0, front: 0, middle: 0, back: 0 };
      for (let i = 0; i < d.length; i += 4) {
        if (near(i, 86, 48, 150, 2)) o.one++;
        if (near(i, 86, 48, 150, 8)) o.front++;
        if (near(i, 65, 32, 114, 8)) o.middle++;
        if (near(i, 44, 16, 78, 8)) o.back++;
      }
      return o;
    });
  await ev(() => {
    window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'c4t', set: { solid: { side: '#563096' } } }]);
    window.__diretor.pages.set('motion');
  });
  await page.click('[data-testid=material-cor]');
  await shot('prender-3d-6-lateral');
  await ev(() => window.__diretor.pages.set('editar'));
  await page.waitForSelector('[data-testid=preview-canvas]');
  const plain = await sides();
  await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'c4t', set: { solid: { sideBack: '#2c104e' } } }]));
  const faded = await sides();
  await ev(() => window.__diretor.pages.set('motion'));
  await page.click('[data-testid=solid-back-same]');
  const sideNow = await ev(() => {
    window.__diretor.pages.set('editar');
    return window.__diretor.session.view.clips.find((c) => c.id === 'c4t').solid;
  });
  await page.waitForSelector('[data-testid=preview-canvas]');
  check(
    'lateral na cor exata, e em degradê até a cor do fundo',
    plain.one > 1000 && faded.one < 20 && faded.front > 200 && faded.middle > plain.middle + 200 && faded.back > plain.back + 200 && sideNow.material === 'cor' && !sideNow.sideBack,
    JSON.stringify({ plain, faded, sideNow }),
  );
  // A letra entrando: a lateral clareia junto com a frente (antes, aparecia inteira de uma vez), e não se vê por dentro dela.
  const dim = (t) =>
    ev(async (t) => {
      const D = window.__diretor;
      D.playback.seek(t);
      await D.previewSettled();
      const cv = document.querySelector('[data-testid=preview-canvas]');
      const c = document.createElement('canvas');
      c.width = cv.width;
      c.height = cv.height;
      const g = c.getContext('2d');
      g.drawImage(cv, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const front = [];
      const side = [];
      for (let i = 0; i < d.length; i += 4) {
        const [r, gg, b] = [d[i], d[i + 1], d[i + 2]];
        if (gg > 20 && r < 4 && b < 4) front.push(gg / 255);
        else if (b > 12 && Math.abs(r - b * 0.573) < 4 && Math.abs(gg - b * 0.32) < 4) side.push(b / 150);
      }
      const mid = (l) => (l.sort((x, y) => x - y), l.length ? Math.round(l[l.length >> 1] * 100) / 100 : 0);
      return { front: mid(front), side: mid(side), n: [front.length, side.length] };
    }, t);
  await ev(() =>
    window.__diretor.session.dispatch([
      { op: 'setProperty', clipId: 'c4v', prop: 'opacity', value: 0 },
      { op: 'updateClip', clipId: 'c4t', set: { text: 'H', textFx: { in: { effect: 'letterRise', duration: 1 } } } },
    ]),
  );
  const coming = [];
  for (const f of [8, 14, 20, 26, 32, 38, 90]) coming.push(await dim(f / 60 + 0.001));
  await ev(() => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 'c4t', prop: 'opacity', value: 0.5 }]));
  const halfway = await dim(1.5);
  await ev(() =>
    window.__diretor.session.dispatch([
      { op: 'setProperty', clipId: 'c4t', prop: 'opacity', value: 1 },
      { op: 'updateClip', clipId: 'c4t', set: { text: 'HHHHH', textFx: null } },
      { op: 'setProperty', clipId: 'c4v', prop: 'opacity', value: 1 },
    ]),
  );
  check(
    'volume: na letra entrando e na camada meio transparente, a lateral tem a mesma opacidade da frente',
    [...coming, halfway].every((x) => Math.abs(x.front - x.side) < 0.06 && x.n[1] > 200) && coming[0].front < 0.8 && coming.at(-1).front === 1 && Math.abs(halfway.front - 0.5) < 0.03,
    JSON.stringify({ coming, halfway }),
  );
  // E com um molde: some inteiro onde o molde tapa (a frente e a lateral).
  await ev(() => {
    window.__diretor.session.dispatch([
      { op: 'addClip', clip: { kind: 'shape', id: 'c4b', start: 0, duration: 4, shape: { type: 'rect', width: 640, height: 360, color: '#ffffff' } } },
      { op: 'setMatte', clipId: 'c4t', source: 'c4b', mode: 'luma', invert: true },
    ]);
  });
  const hidden = await inks();
  await ev(() => window.__diretor.session.dispatch([{ op: 'setMatte', clipId: 'c4t', remove: true }, { op: 'removeClip', clipId: 'c4b' }]));
  check(
    'volume mantendo as cores do texto: virado, aparece a lateral e a frente fica igual (cor e contorno); o molde esconde os dois',
    solidNow?.drawn === true && solidNow.depth === 60 && thin.red < 20 && thick.red > 300 && thick.green > thin.green * 0.9 && thick.blue > thin.blue * 0.6 && hidden.green + hidden.red + hidden.blue < 20,
    JSON.stringify({ thin, thick, hidden, solidNow }),
  );

  // O molde é outro vídeo, com a mesma barra: tocando, o buraco não pode escorregar do lugar da barra branca.
  await ev(() => {
    const s = window.__diretor.session;
    const m = s.project.media.find((x) => x.name.includes('molde')).id;
    s.dispatch([
      { op: 'removeClip', clipId: 'c4t' },
      { op: 'clearKeyframes', clipId: 'c4v', prop: 'scale' },
      { op: 'setProperty', clipId: 'c4v', prop: 'scale', value: 1 },
      { op: 'addClip', clip: { kind: 'video', id: 'c4m', mediaId: m, start: 0, duration: 4.5, row: 1 } },
      { op: 'addClip', clip: { kind: 'shape', id: 'c4s', start: 0, duration: 4.5, shape: { type: 'rect', width: 640, height: 360, color: '#00ff00' } } },
      { op: 'updateClip', clipId: 'c4s', set: { threeD: true } },
      { op: 'setMatte', clipId: 'c4s', source: 'c4m', mode: 'luma' },
    ]);
  });
  const slip = await ev(async () => {
    const D = window.__diretor;
    D.playback.seek(0.1);
    await D.previewSettled();
    const src = document.querySelector('[data-testid=preview-canvas]');
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 1;
    const g = c.getContext('2d', { willReadFrequently: true });
    const got = [];
    let last = D.previewState.draws;
    // Um dos vídeos sai atrasado de propósito, como num computador ocupado.
    D.playback.set({ playing: true });
    let pushed = false;
    await new Promise((done) => {
      const step = () => {
        const p = D.playback.get();
        if (!pushed && p.time > 0.8) {
          pushed = true;
          const el = D.previewPool.current.peek(D.session.view.clips.find((x) => x.id === 'c4m'));
          el.pause();
          setTimeout(() => void el.play(), 70);
        }
        if (D.previewState.draws !== last) {
          last = D.previewState.draws;
          g.drawImage(src, 0, src.height / 2, src.width, 1, 0, 0, 640, 1);
          const d = g.getImageData(0, 0, 640, 1).data;
          let dark = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i] < 90 && d[i + 1] < 90) dark++;
          got.push(dark);
        }
        if (p.playing && p.time < 3) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    D.playback.set({ playing: false });
    const rest = got.slice(8);
    return { n: got.length, max: Math.max(...rest), slipped: rest.filter((v) => v > 2).length };
  });
  check('recorte por outro vídeo: tocando, o molde anda junto com o vídeo (os dois no mesmo quadro)', slip.n > 15 && slip.slipped <= Math.ceil(slip.n * 0.04), JSON.stringify(slip));
  await ev(() => {
    window.__diretor.session.dirty = false;
  });
}

// ---- Luz da cena e Desfoque: a camada pega a luz e a cor do que está atrás, igual plana, no 3D e no vídeo exportado ----
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    Object.assign(p, { clips: [], media: [], luts: [], settings: { width: 640, height: 360, fps: 30 } });
    d.session.load(p, null);
    d.pages.set('editar');
    const rect = (id, color) => ({ op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 1, shape: { type: 'rect', width: 320, height: 360, color } } });
    d.session.dispatch([
      rect('lzA', '#181c20'),
      rect('lzB', '#8c6440'),
      { op: 'setProperty', clipId: 'lzA', prop: 'x', value: -160 },
      { op: 'setProperty', clipId: 'lzB', prop: 'x', value: 160 },
      { op: 'addClip', clip: { kind: 'title', id: 'lzT', text: 'HHHHH', start: 0, duration: 1, style: { fontSize: 200, fontFamily: 'Anton', color: '#a040c8', shadow: false, wrap: false } } },
    ]);
    d.session.setSelection({ clipIds: ['lzT'] });
  });
  const pixels = async (t = 0.5) => {
    await ev((t) => window.__diretor.playback.seek(t), t);
    await settled();
    return ev(() => {
      const c = document.createElement('canvas');
      c.width = 640;
      c.height = 360;
      const g = c.getContext('2d');
      g.drawImage(document.querySelector('[data-testid=preview-canvas]'), 0, 0, 640, 360);
      return [...g.getImageData(0, 0, 640, 360).data];
    });
  };
  const INK = [160, 64, 200];
  const BACK = { esquerda: [24, 28, 32], direita: [140, 100, 64] };
  /** Diferença entre as letras e a conta da luz (a opacidade de cada ponto sai do quadro sem ela), longe da emenda dos dois fundos. */
  const compare = (plain, lit, s, w = 4) => {
    const out = { n: 0, worst: 0, mean: 0, back: 0 };
    for (let y = 2; y < 358; y++)
      for (let x = 2; x < 638; x++) {
        if (Math.abs(x - 320) < 40) continue;
        const b = x < 320 ? BACK.esquerda : BACK.direita;
        const i = (y * 640 + x) * 4;
        const j = (y * 640 + x) * w;
        const a = (plain[i + 2] - b[2]) / (INK[2] - b[2]);
        const m = s.ambient + (s.gain * (0.2126 * b[0] + 0.7152 * b[1] + 0.0722 * b[2])) / 255;
        const off = Math.max(...b.map((v, k) => Math.abs(lit[j + k] - (a * Math.min(255, INK[k] * m + s.tint * v) + (1 - a) * v))));
        if (a > 0.3) {
          out.n++;
          out.worst = Math.max(out.worst, off);
          out.mean += off;
        } else if (Math.abs(a) < 0.01 && x > 60 && x < 580 && y > 60 && y < 300) out.back = Math.max(out.back, off);
      }
    return { n: out.n, worst: Math.round(out.worst * 10) / 10, mean: Math.round((out.mean / out.n) * 100) / 100, back: Math.round(out.back * 10) / 10 };
  };
  const plain = await pixels();
  // Pela tela: liga a luz e muda a força.
  await page.click('[data-testid=scene-light]');
  await page.fill('[data-testid=light-gain]', '120');
  await page.press('[data-testid=light-gain]', 'Enter');
  const s = await ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'lzT').sceneLight);
  await page.locator('[data-testid=light-radius]').scrollIntoViewIfNeeded();
  const flat = await pixels();
  await shot('luz-da-cena');
  await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'lzT', set: { threeD: true } }]));
  const deep = await pixels();
  const light = (v) => ev((sceneLight) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'lzT', set: { sceneLight } }]), v);
  await light(null);
  const plain3d = await pixels();
  await light(s);
  const mp4 = join(out, 'luz.mp4');
  await ev((f) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: f }), mp4);
  const file = execFileSync(FFMPEG, ['-v', 'error', '-ss', '0.5', '-i', mp4, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 });
  const res = { flat: compare(plain, flat, s), deep: compare(plain3d, deep, s), file: compare(plain3d, file, s, 3) };
  check(
    'Luz da cena: cada letra sai com a luz e a cor do fundo dela, igual plana, no 3D e no vídeo exportado, sem mexer no fundo',
    s.gain === 1.2 && s.radius === 9 && res.flat.n > 5000 && [res.flat, res.deep].every((r) => r.worst <= 4 && r.back <= 2) && res.file.mean < 6,
    JSON.stringify({ s, ...res }),
  );

  // Desfoque pela tela: a borda fica macia, plana e no 3D; com máscara e entrada letra a letra continua valendo a luz.
  const soft = (d) => {
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 75 && d[i + 2] < 180) n++;
    return n;
  };
  await light(null);
  const sharp3d = soft(await pixels());
  await page.fill('[data-testid=layer-blur] input', '4');
  await page.press('[data-testid=layer-blur] input', 'Enter');
  const soft3d = soft(await pixels());
  await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'lzT', set: { threeD: false } }]));
  const soft2d = soft(await pixels());
  const blurNow = await ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'lzT').blur);
  await ev(() =>
    window.__diretor.session.dispatch([
      { op: 'updateClip', clipId: 'lzT', set: { blur: 0, textFx: { in: { effect: 'letterRise', duration: 0.6 } } } },
      { op: 'setMask', clipId: 'lzT', template: 'rect', set: { maskW: 50, maskH: 90 } },
    ]),
  );
  const cut = await pixels(0.8);
  const coming = await pixels(0.2);
  await light(s);
  const masked = compare(cut, await pixels(0.8), s);
  const entering = compare(coming, await pixels(0.2), s);
  check(
    'Desfoque no título (plano e no 3D), e a luz junto com máscara e entrada letra a letra',
    blurNow === 4 && soft3d > sharp3d * 2 && Math.abs(soft2d / soft3d - 1) < 0.1 && masked.n > 1000 && masked.n < res.flat.n * 0.8 && [masked, entering].every((r) => r.worst <= 4 && r.back <= 2) && entering.n > 500 && entering.n < masked.n * 0.8,
    JSON.stringify({ blurNow, sharp3d, soft3d, soft2d, masked, entering }),
  );
  await ev(() => {
    window.__diretor.session.dirty = false;
  });
}

// ---------- Alças na prévia (tela Editar): tamanho pelos cantos, giro pela bolinha, Giro nas Propriedades e salvar quadro ----------
// O vídeo do contador num projeto 1280x720 com um título no meio, escolhido.
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 1280, height: 720, fps: 30 };
  d.session.load(p, null);
  d.pages.set('editar');
});
await ev((f) => window.__diretor.importPaths([f]), src);
await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'alc', text: 'CAPA DO VÍDEO', start: 0, duration: 4 } }]);
  s.setSelection({ clipIds: ['alc'] });
  window.__diretor.playback.seek(1);
});
await settled();
const alcOf = () => ev(() => {
  const s = window.__diretor.session;
  const c = s.project.clips.find((x) => x.id === 'alc');
  return { scale: c.props.scale?.value, rot: c.props.rotZ?.value ?? 0, label: s.past.at(-1)?.label };
});
const alcBox = () => page.locator('[data-testid=sel-box]').boundingBox();
const alcHandles = await ev(() => ({ corners: document.querySelectorAll('[data-testid^=sel-handle-]').length, turn: !!document.querySelector('[data-testid=sel-turn]'), field: !!document.querySelector('[data-testid=prop-turn]') }));
await shot('alcas-1-titulo');
check('o título escolhido tem as 4 alças de tamanho, a de giro e o campo Giro nas Propriedades', alcHandles.corners === 4 && alcHandles.turn && alcHandles.field, JSON.stringify(alcHandles));

// O canto de baixo à direita, puxado para fora até 1,5× a distância do meio: o título fica 1,5× maior, num passo de desfazer.
{
  const b = await alcBox();
  const h = await page.locator('[data-testid=sel-handle-se]').boundingBox();
  const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const s0 = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  await page.mouse.move(s0.x, s0.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(c.x + (s0.x - c.x) * (1 + 0.05 * i), c.y + (s0.y - c.y) * (1 + 0.05 * i));
  const shown = await ev(() => document.querySelector('[data-testid=transform-readout]')?.textContent ?? null);
  await page.mouse.up();
  const a = await alcOf();
  check('arrastar o canto aumenta o título (1,5×, mostrando 150%)', Math.abs(a.scale - 1.5) < 0.03 && a.label === 'Tamanho na prévia' && shown === '150%', `${JSON.stringify(a)} · ${shown}`);
}

// A bolinha de cima, girada 20° em volta do meio com Shift: fica em 15° (de 15 em 15), num passo de desfazer.
{
  const b = await alcBox();
  const h = await page.locator('[data-testid=sel-turn]').boundingBox();
  const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const s0 = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  const r = Math.hypot(s0.x - c.x, s0.y - c.y);
  const a0 = Math.atan2(s0.y - c.y, s0.x - c.x);
  await page.mouse.move(s0.x, s0.y);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  for (let i = 1; i <= 10; i++) await page.mouse.move(c.x + r * Math.cos(a0 + (i / 10) * (Math.PI / 9)), c.y + r * Math.sin(a0 + (i / 10) * (Math.PI / 9)));
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await settled();
  await shot('alcas-2-girado');
  const a = await alcOf();
  const field = await ev(() => document.querySelector('[data-testid=prop-turn] input')?.value ?? null);
  check('girar pela bolinha gira o título (Shift: 15°) e o campo Giro mostra o mesmo', a.rot === 15 && a.label === 'Girar na prévia' && Number(field) === 15, `${JSON.stringify(a)} · campo ${field}`);
  // Clicar no meio do título girado escolhe ele de novo.
  await ev(() => window.__diretor.session.setSelection({ clipIds: [] }));
  await page.mouse.click(c.x, c.y);
  const picked = await ev(() => window.__diretor.session.selection.clipIds[0] ?? null);
  check('clicar no título girado escolhe ele', picked === 'alc', String(picked));
}

// Tocando, a placa de vídeo desenha o título girado igual ao quadro parado.
{
  const cmp = await ev(() => window.__diretor.compareCompositors(0.5));
  if (cmp) {
    const gA = join(out, 'alcas-placa.png');
    const gB = join(out, 'alcas-canvas.png');
    writeFileSync(gA, Buffer.from(cmp.gl.split(',')[1], 'base64'));
    writeFileSync(gB, Buffer.from(cmp.cpu.split(',')[1], 'base64'));
    const db = psnr(gA, gB);
    check('tocando, a placa de vídeo gira o título igual ao quadro parado', db > 30, `${db.toFixed(1)} dB`);
  } else skip('placa de vídeo com o título girado', 'sem WebGL neste sistema');
}

// Salvar quadro como imagem: o PNG no tamanho do projeto é o quadro da prévia parada; em .jpg sai JPG.
{
  // A prévia com o vídeo original (sem a cópia leve), como a imagem salva.
  const proxyWas = await ev(() => window.__diretor.proxies.enabled());
  await ev(() => window.__diretor.proxies.setEnabled(false));
  await settled();
  const prev = join(out, 'alcas-previa.png');
  writeFileSync(prev, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
  const png = join(out, 'capa salva.png');
  const r1 = await ev((p) => window.__diretor.saveFrameImage({ path: p }), png);
  const head = existsSync(png) ? readFileSync(png).subarray(0, 24) : Buffer.alloc(24);
  const size = head.toString('latin1', 1, 4) === 'PNG' ? [head.readUInt32BE(16), head.readUInt32BE(20)] : null;
  const db = size ? psnr(png, prev) : 0;
  check('salvar quadro grava o PNG do quadro da prévia, em 1280×720', !!r1?.path && size?.[0] === 1280 && size?.[1] === 720 && db > 35, `${JSON.stringify(r1)} · ${JSON.stringify(size)} · ${db.toFixed(1)} dB`);
  const jpg = join(out, 'capa salva.jpg');
  const r2 = await ev((p) => window.__diretor.saveFrameImage({ path: p }), jpg);
  const jh = existsSync(jpg) ? readFileSync(jpg) : Buffer.alloc(2);
  check('salvar quadro em .jpg grava um JPG', !!r2?.path && jh[0] === 0xff && jh[1] === 0xd8, JSON.stringify(r2));
  check('o botão de salvar quadro está na barra da prévia', await ev(() => !!document.querySelector('[data-testid=save-frame]:not([disabled])')));
  await ev((on) => window.__diretor.proxies.setEnabled(on), proxyWas);
}

// Dois cliques na bolinha tiram o giro; num canto, o tamanho volta a 1×.
await page.locator('[data-testid=sel-turn]').dblclick();
await page.locator('[data-testid=sel-handle-nw]').dblclick();
const alcReset = await alcOf();
check('dois cliques nas alças tiram o giro e voltam ao tamanho original', alcReset.rot === 0 && alcReset.scale === 1, JSON.stringify(alcReset));
await ev(() => {
  window.__diretor.session.dirty = false;
});

// ---------- Tamanho com keyframe (Propriedades): "Tamanho e posição" logo abaixo do tempo do clipe ----------
// O Tamanho em %, com a barrinha (a prévia acompanha o arraste e só grava ao soltar), o número e o ◆; a legenda também
// muda de tamanho pelos cantos (sem a bolinha de giro).
{
  const vid = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video').id);
  await ev((id) => {
    window.__diretor.session.setSelection({ clipIds: [id] });
    window.__diretor.playback.seek(0);
  }, vid);
  await page.waitForSelector('[data-testid=prop-size-range]');
  await settled();
  const layout = await ev(() => {
    const insp = document.querySelector('[data-testid=inspector-placement]');
    return {
      first: !!insp && insp.parentElement.querySelector(':scope > .section') === insp,
      title: insp?.querySelector('h4')?.textContent ?? null,
      rows: [...(insp?.querySelectorAll('.prop-row label') ?? [])].map((l) => l.textContent),
      value: document.querySelector('[data-testid=prop-size-value]')?.value ?? null,
    };
  });
  check(
    'Propriedades do vídeo: "Tamanho e posição" é a primeira seção, com o Tamanho primeiro (100%)',
    layout.first && layout.title === 'Tamanho e posição' && layout.rows.join('|') === 'Tamanho|Posição X|Posição Y|Giro|Opacidade' && layout.value === '100',
    JSON.stringify(layout),
  );
  const vidOf = () => ev((id) => {
    const s = window.__diretor.session;
    const c = s.project.clips.find((x) => x.id === id);
    return { scale: c.props.scale.value, kfs: c.props.scale.keyframes.map((k) => [k.t, k.v]), label: s.past.at(-1)?.label, past: s.past.length };
  }, vid);
  const before = await vidOf();
  const w0 = (await page.locator('[data-testid=sel-box]').boundingBox()).width;
  const r = await page.getByTestId('prop-size-range').boundingBox();
  const xAt = (pct) => r.x + 7 + (r.width - 14) * ((pct - 1) / 399);
  await page.mouse.move(xAt(100), r.y + r.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(xAt(100 - i * 6.25), r.y + r.height / 2);
  await settled();
  const during = await vidOf();
  const w1 = (await page.locator('[data-testid=sel-box]').boundingBox()).width;
  await page.mouse.up();
  await settled();
  const after = await vidOf();
  check(
    'arrastar a barrinha do Tamanho encolhe o vídeo na prévia já no arraste e grava ao soltar, num passo só',
    during.scale === 1 && during.past === before.past && w1 < w0 * 0.75 && Math.abs(after.scale - 0.5) < 0.04 && after.label === 'Tamanho' && after.past === before.past + 1,
    JSON.stringify({ before, during, after, w0, w1 }),
  );
  // ◆ em 0 s (no tamanho de agora) e, em 2 s, 100% digitado: vira animação; em 1 s, o meio do caminho.
  await page.getByTestId('prop-size-kf').click();
  await ev(() => window.__diretor.playback.seek(2));
  await settled();
  await page.getByTestId('prop-size-value').fill('100');
  await page.getByTestId('prop-size-value').press('Enter');
  await ev(() => window.__diretor.playback.seek(1));
  await settled();
  const anim = await vidOf();
  const mid = await ev(() => ({ value: document.querySelector('[data-testid=prop-size-value]')?.value, kf: document.querySelector('[data-testid=prop-size-kf]')?.className }));
  check(
    'o ◆ do Tamanho marca um keyframe e mudar o número em outro tempo cria outro: o tamanho anima (75% no meio)',
    anim.kfs.length === 2 && anim.kfs[0][0] === 0 && Math.abs(anim.kfs[0][1] - after.scale) < 1e-6 && anim.kfs[1][0] === 2 && anim.kfs[1][1] === 1 && Math.abs(Number(mid.value) - Math.round(((after.scale + 1) / 2) * 100)) <= 1 && /animated/.test(mid.kf ?? ''),
    JSON.stringify({ anim, mid }),
  );
  // ◀ ▶ do Tamanho (pedido do Bruno: "ir para o keyframe inicial ou o final do tamanho"): com a agulha entre os dois,
  // vão ao de 2 s e ao de 0 s, e o ◆ acende. Sem keyframes, as setinhas da Posição X ficam escondidas, guardando o
  // lugar (os ◆ continuam alinhados). ] e [ fazem o mesmo com todos os keyframes do clipe escolhido.
  const vStart = await ev((id) => window.__diretor.session.project.clips.find((x) => x.id === id).start, vid);
  await ev((t) => window.__diretor.playback.seek(t), vStart + 1);
  await settled();
  const navState = () =>
    ev(() => {
      const q = (id) => document.querySelector(`[data-testid=${id}]`);
      const vis = (el) => !!el && getComputedStyle(el).visibility === 'visible';
      const on = (id) => vis(q(id)) && !q(id).disabled;
      return {
        t: window.__diretor.playback.get().time,
        prev: on('prop-size-kf-prev'),
        next: on('prop-size-kf-next'),
        has: q('prop-size-kf')?.classList.contains('has') ?? false,
        value: q('prop-size-value')?.value ?? null,
        xArrows: vis(q('prop-x-kf-prev')) || vis(q('prop-x-kf-next')),
        aligned: !!q('prop-x-kf') && Math.abs(q('prop-size-kf').getBoundingClientRect().left - q('prop-x-kf').getBoundingClientRect().left) < 0.5,
      };
    });
  const atMid = await navState();
  await page.getByTestId('prop-size-kf-next').click();
  await settled();
  const atNext = await navState();
  await shot('keyframe-setinhas-no-segundo');
  await page.getByTestId('prop-size-kf-prev').click();
  await settled();
  const atPrev = await navState();
  check(
    'as setinhas ◀ ▶ do Tamanho levam a agulha ao keyframe de antes e ao de depois (o ◆ acende); sem keyframes, as da Posição X somem e os ◆ ficam alinhados',
    atMid.prev && atMid.next && !atMid.has && !atMid.xArrows && atMid.aligned &&
      Math.abs(atNext.t - (vStart + 2)) < 1e-6 && atNext.has && atNext.value === '100' && atNext.prev && !atNext.next &&
      Math.abs(atPrev.t - vStart) < 1e-6 && atPrev.has && !atPrev.prev && atPrev.next,
    JSON.stringify({ vStart, atMid, atNext, atPrev }),
  );
  // ] e [: todos os keyframes do clipe (o esperado vem dos pontos de todas as propriedades dele).
  const allStops = await ev((id) => {
    const c = window.__diretor.session.project.clips.find((x) => x.id === id);
    return [...new Set(Object.values(c.props).flatMap((ap) => ap.keyframes.map((k) => c.start + k.t)))].sort((a, b) => a - b);
  }, vid);
  await ev(() => document.activeElement?.blur?.());
  const timeNow = () => ev(() => window.__diretor.playback.get().time);
  const keys = [];
  for (let i = 0; i < allStops.length; i++) {
    await page.keyboard.press(']');
    keys.push(await timeNow());
  }
  await page.keyboard.press(']');
  const stay = { t: await timeNow(), toast: await ev(() => document.querySelector('.toast')?.textContent ?? '') };
  await page.keyboard.press('[');
  const back = await timeNow();
  const want = allStops.filter((t) => t > vStart + 1e-4);
  check(
    '] e [ pulam de keyframe em keyframe do clipe escolhido; sem um depois, avisa e a agulha fica',
    want.length > 0 && keys.slice(0, want.length).every((t, i) => Math.abs(t - want[i]) < 1e-6) && Math.abs(stay.t - want.at(-1)) < 1e-6 && /Nenhum keyframe depois/.test(stay.toast) && Math.abs(back - (want.at(-2) ?? vStart)) < 1e-6,
    JSON.stringify({ allStops, keys, stay, back }),
  );
  // A legenda: alças de tamanho nos cantos, sem a de giro; puxar o canto deixa ela maior.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([{ op: 'addClip', clip: { kind: 'caption', id: 'legT', text: 'Olha só que legal', start: 0, duration: 4 } }]);
    s.setSelection({ clipIds: ['legT'] });
    window.__diretor.playback.seek(1);
  });
  await page.waitForSelector('[data-testid=sel-handle-se]');
  await settled();
  const capHandles = await ev(() => ({
    corners: document.querySelectorAll('[data-testid^=sel-handle-]').length,
    turn: !!document.querySelector('[data-testid=sel-turn]'),
    rows: [...document.querySelectorAll('[data-testid=inspector-placement] .prop-row label')].map((l) => l.textContent),
  }));
  const b = await page.locator('[data-testid=sel-box]').boundingBox();
  const h = await page.locator('[data-testid=sel-handle-se]').boundingBox();
  const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const s0 = { x: h.x + h.width / 2, y: h.y + h.height / 2 };
  await page.mouse.move(s0.x, s0.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(c.x + (s0.x - c.x) * (1 + 0.05 * i), c.y + (s0.y - c.y) * (1 + 0.05 * i));
  await page.mouse.up();
  await settled();
  const cap = await ev(() => window.__diretor.session.project.clips.find((x) => x.id === 'legT').props.scale?.value ?? null);
  await shot('tamanho-legenda');
  check(
    'a legenda tem Tamanho (alças nos cantos, sem a de giro) e puxar o canto deixa ela 1,5× maior',
    capHandles.corners === 4 && !capHandles.turn && capHandles.rows.join('|') === 'Tamanho|Posição Y|Opacidade' && Math.abs(cap - 1.5) < 0.04,
    JSON.stringify({ capHandles, cap }),
  );
  await ev(() => {
    window.__diretor.session.dirty = false;
  });
}

// ---------- Atalhos (tela Editar): Ctrl+D, Shift+F (congelar), ↑/↓, Ctrl+C/V, Q, Ctrl+Z, Ctrl+A e o cartão "?" ----------
// O vídeo do contador (testsrc2, 6 s) sozinho num projeto 1280x720: tudo pelo teclado, como no Premiere e no DaVinci.
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 1280, height: 720, fps: 30 };
  d.session.load(p, null);
  d.pages.set('editar');
  d.playback.seek(0);
});
await ev((f) => window.__diretor.importPaths([f]), src);
await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
const keyAt = async (key, t) => {
  if (t !== undefined) await ev((x) => window.__diretor.playback.seek(x), t);
  await ev(() => document.activeElement?.blur());
  await page.keyboard.press(key);
  await page.waitForTimeout(60);
};
const vids = () => ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start).map((c) => [c.start, c.duration, c.in, c.freeze === true]));
await keyAt('Control+d', 2);
const kd = await vids();
check('Ctrl+D corta o vídeo na agulha', JSON.stringify(kd) === JSON.stringify([[0, 2, 0, false], [2, 4, 2, false]]), JSON.stringify(kd));

// Shift+F no segundo 1: 3 s do quadro 30 entram ali e empurram o resto (o vídeo continua do quadro 30 depois deles).
await keyAt('Shift+f', 1);
const kf = await vids();
const kfSel = await ev(() => {
  const s = window.__diretor.session;
  const f = s.project.clips.find((c) => c.freeze);
  return { sel: s.selection.clipIds[0] === f?.id, muted: f?.muted, time: window.__diretor.playback.get().time, striped: !!document.querySelector('.clip.video.freeze') };
});
check(
  'Shift+F congela o quadro da agulha por 3 s (sem som), empurra o resto e escolhe o quadro parado',
  JSON.stringify(kf) === JSON.stringify([[0, 1, 0, false], [1, 3, 1, true], [4, 1, 1, false], [5, 4, 2, false]]) && kfSel.sel && kfSel.muted && kfSel.time === 1 && kfSel.striped,
  `${JSON.stringify(kf)} · ${JSON.stringify(kfSel)}`,
);
await shot('atalhos-1-congelado');

// O quadro parado, na prévia e no MP4, é o quadro 30 do original o tempo todo; depois dele o vídeo segue do 30.
const freezeMp4 = join(out, 'congelado.mp4');
const fzFrom = results.length;
const fzExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), freezeMp4);
check('exporta o MP4 com o quadro congelado', fzExp.ok, fzExp.error ?? '');
for (const [f, n] of [[45, 30], [75, 30], [105, 30], [120, 30], [135, 45], [180, 90]]) {
  await ev((tt) => window.__diretor.playback.seek(tt), f / 30);
  await settled();
  const prevPng = join(out, `congelado-previa-q${f}.png`);
  writeFileSync(prevPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
  const expPng = join(out, `congelado-export-q${f}.png`);
  frameOf(freezeMp4, f, expPng);
  const full = psnr(prevPng, expPng);
  const ex = [n - 1, n, n + 1].map((k) => psnr(expPng, srcPng(k), COUNTER));
  const pv = [n - 1, n, n + 1].map((k) => psnr(prevPng, srcPng(k), COUNTER));
  check(`congelado, quadro ${f}: prévia = exportação = quadro ${n} do original`, full > 30 && best(ex) && best(pv), `PSNR ${full.toFixed(1)} dB; contador exp ${ex.map((v) => v.toFixed(0)).join('/')} prévia ${pv.map((v) => v.toFixed(0)).join('/')}`);
}
// Tocando, a imagem fica parada no quadro congelado (o elemento de vídeo segura o quadro 30).
await ev(() => window.__diretor.playback.seek(1.2));
await settled();
const playA = await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'));
await keyAt('Space');
await page.waitForFunction(() => window.__diretor.playback.get().time > 2.4, null, { timeout: 10_000 }).catch(() => null);
await page.waitForTimeout(100);
const { playT, playB, playW, playH } = await ev(() => {
  const cv = document.querySelector('[data-testid=preview-canvas]');
  return { playT: window.__diretor.playback.get().time, playB: cv.toDataURL('image/png'), playW: cv.width, playH: cv.height };
});
await keyAt('Space');
const playPngA = join(out, 'congelado-tocando-a.png');
const playPngB = join(out, 'congelado-tocando-b.png');
writeFileSync(playPngA, Buffer.from(playA.split(',')[1], 'base64'));
writeFileSync(playPngB, Buffer.from(playB.split(',')[1], 'base64'));
// Tocando, a prévia pode estar em resolução menor (Prévia: Auto): o quadro parado é reduzido ao mesmo tamanho. Outro quadro do contador dá ~18 dB.
const playPsnr = psnr(playPngA, playPngB, null, `${playW}:${playH}`);
check('tocando o quadro congelado, a imagem não muda', playT > 1.2 && playT < 4 && playPsnr > 30, `${playT.toFixed(2)} s · ${playW}x${playH} · PSNR ${playPsnr.toFixed(1)} dB`);
const fzRms = (a, b) => {
  const e = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', freezeMp4, '-af', `atrim=start=${a}:end=${b},astats=measure_overall=RMS_level:measure_perchannel=none`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const v = /RMS level dB:\s*(\S+)/.exec(e)?.[1];
  return v === '-inf' ? -200 : Number(v ?? NaN);
};
const fzSound = fzRms(0.2, 0.8);
const fzSilent = fzRms(1.3, 3.7);
check('no MP4, o quadro congelado fica sem som e o vídeo em volta tem', fzSound > -40 && fzSilent < -60, `antes ${fzSound} dB · congelado ${fzSilent} dB`);

// ↑/↓ pulam de corte em corte; Home volta ao começo.
await keyAt('Escape', 0);
const jumps = [];
for (const k of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp']) {
  await keyAt(k);
  jumps.push(await ev(() => window.__diretor.playback.get().time));
}
await keyAt('Shift+ArrowRight');
jumps.push(await ev(() => window.__diretor.playback.get().time));
await keyAt('Home');
jumps.push(await ev(() => window.__diretor.playback.get().time));
check('↓ e ↑ pulam para o próximo e o corte anterior; Shift+→ anda 1 s; Home volta ao começo', JSON.stringify(jumps) === JSON.stringify([1, 4, 5, 4, 5, 0]), JSON.stringify(jumps));

// Ctrl+C numa legenda e Ctrl+V em outro ponto: a cópia entra na agulha, com o mesmo texto, e fica escolhida.
await ev(() => window.__diretor.playback.seek(0.2));
await ev(() => window.__diretor.addCaptionAtPlayhead());
await ev(() => {
  const s = window.__diretor.session;
  const cap = s.project.clips.find((c) => c.kind === 'caption');
  s.dispatch([{ op: 'updateClip', clipId: cap.id, set: { text: 'Copiar e colar', duration: 0.6 } }]);
  s.setSelection({ clipIds: [cap.id] });
});
await keyAt('Control+c');
await keyAt('Control+v', 6);
const capPaste = await ev(() => {
  const s = window.__diretor.session;
  const caps = s.project.clips.filter((c) => c.kind === 'caption').sort((a, b) => a.start - b.start);
  return { caps: caps.map((c) => [c.start, c.duration, c.text]), sel: s.selection.clipIds.length === 1 && s.selection.clipIds[0] === caps[1]?.id, ids: new Set(caps.map((c) => c.id)).size };
});
const vAfterPaste = await vids();
check(
  'Ctrl+C e Ctrl+V colam a legenda na agulha (id novo, escolhida) sem mexer no vídeo',
  JSON.stringify(capPaste.caps) === JSON.stringify([[0.2, 0.6, 'Copiar e colar'], [6, 0.6, 'Copiar e colar']]) && capPaste.sel && capPaste.ids === 2 && JSON.stringify(vAfterPaste) === JSON.stringify(kf),
  JSON.stringify(capPaste),
);

// Q: apaga do começo do vídeo até a agulha (todos os pedaços dele: cortes e o quadro parado) e fecha o buraco (o resto
// anda para trás); Ctrl+Z volta.
await keyAt('Escape', 4.5);
await keyAt('q');
const kq = await vids();
const kqT = await ev(() => window.__diretor.playback.get().time);
const capQ = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'caption').map((c) => c.start).sort((a, b) => a - b));
check(
  'Q apaga do começo do vídeo até a agulha (todos os pedaços) e puxa o resto (a legenda de depois também); a agulha vai para o começo',
  JSON.stringify(kq) === JSON.stringify([[0, 0.5, 1.5, false], [0.5, 4, 2, false]]) && kqT === 0 && JSON.stringify(capQ) === JSON.stringify([1.5]),
  `${JSON.stringify(kq)} · agulha ${kqT} · legendas ${JSON.stringify(capQ)}`,
);
await keyAt('Control+z');
const kz = await vids();
check('Ctrl+Z desfaz o Q', JSON.stringify(kz) === JSON.stringify(kf), JSON.stringify(kz));

// Ctrl+P, Ctrl+W e Ctrl+Q como o teclado de verdade: por sendInputEvent, que passa pelo before-input-event (onde mora
// o menu padrão do Electron, que fecharia a janela com Ctrl+W). Ctrl+P apaga da agulha até o fim do clipe (longe do
// Ctrl+Q, que apaga antes); o Ctrl+W, que foi o "apagar depois", só lembra a tecla nova.
const ctrlLetter = (k) =>
  app.evaluate(({ BrowserWindow }, key) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    wc.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: ['control'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers: ['control'] });
  }, k);
const openWindows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length);
await keyAt('Escape', 4.5);
await ctrlLetter('p');
await page.waitForTimeout(400);
const kw = await vids();
const kwInfo = { t: await ev(() => window.__diretor.playback.get().time), windows: await openWindows() };
check(
  'Ctrl+P apaga da agulha até o fim do vídeo (o pedaço de depois também); a janela continua aberta',
  JSON.stringify(kw) === JSON.stringify([[0, 1, 0, false], [1, 3, 1, true], [4, 0.5, 1, false]]) && Math.abs(kwInfo.t - 4.5) < 0.05 && kwInfo.windows === 1,
  `${JSON.stringify(kw)} · ${JSON.stringify(kwInfo)}`,
);
await keyAt('Control+z');
await ev(() => window.__diretor.playback.seek(4.5));
await ctrlLetter('w');
await page.waitForTimeout(400);
const kOldW = { windows: await openWindows(), vids: await vids(), toast: await ev(() => document.querySelector('.toast')?.textContent ?? '') };
check(
  'Ctrl+W não apaga nada nem fecha a janela: avisa que o apagar depois agora é Ctrl+P',
  kOldW.windows === 1 && JSON.stringify(kOldW.vids) === JSON.stringify(kf) && /Ctrl\+P/.test(kOldW.toast),
  JSON.stringify(kOldW),
);
// O botão Apagar antes (ao lado do Cortar): com o mouse em cima, pinta o que vai sair; o clique faz o mesmo que o Q.
await ev(() => window.__diretor.playback.seek(4.5));
await page.hover('[data-testid=trim-before]');
const trimHintBox = await page.waitForSelector('[data-testid=trim-hint]', { timeout: 3000 }).then((h) => h.boundingBox()).catch(() => null);
// O pintado vai do começo do vídeo (o pedaço em 0 s) até a agulha em 4,5 s: 4,5 vezes o pedaço de 4 s a 5 s.
const clipBoxes = await ev(() => {
  const box = (start) => {
    const c = window.__diretor.session.view.clips.find((x) => x.kind === 'video' && x.start === start);
    return c ? document.querySelector(`[data-clip="${c.id}"]`)?.getBoundingClientRect().toJSON() : null;
  };
  return { first: box(0), under: box(4) };
});
await page.click('[data-testid=trim-before]');
await page.waitForTimeout(100);
const kb = await vids();
await page.mouse.move(5, 5);
check(
  'o botão Apagar antes pinta do começo do vídeo até a agulha e apaga como o Q',
  JSON.stringify(kb) === JSON.stringify(kq) &&
    !!trimHintBox &&
    !!clipBoxes.first &&
    !!clipBoxes.under &&
    Math.abs(trimHintBox.x - clipBoxes.first.x) < 1.5 &&
    Math.abs(trimHintBox.width / (clipBoxes.under.width + 4) - 4.5) < 0.1,
  `${JSON.stringify(kb)} · ${JSON.stringify({ trimHintBox, ...clipBoxes })}`,
);
await keyAt('Control+z');
// O caso do vídeo cortado com a agulha bem em cima do corte (5 s): o botão direito no pedaço de antes dele tem "Apagar
// depois da agulha" ligado, e ele apaga o pedaço inteiro de depois (antes, ficava desligado e nada saía).
await keyAt('Escape', 5);
const leftPiece = await ev(() => {
  const c = window.__diretor.session.view.clips.find((x) => x.kind === 'video' && x.start === 4);
  const r = document.querySelector(`[data-clip="${c.id}"]`).getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
await page.mouse.click(leftPiece.x, leftPiece.y, { button: 'right' });
const afterItem = page.getByTestId('clip-menu-trim-after');
await afterItem.waitFor({ timeout: 3000 });
const afterOn = !(await afterItem.isDisabled());
await afterItem.hover();
const cutHint = await page.waitForSelector('[data-testid=trim-hint]', { timeout: 3000 }).then((h) => h.boundingBox()).catch(() => null);
if (afterOn) await afterItem.click();
else await page.keyboard.press('Escape');
await page.waitForTimeout(100);
const kCutAfter = await vids();
await page.mouse.move(5, 5);
check(
  'agulha em cima de um corte: o botão direito no pedaço de antes apaga o pedaço inteiro de depois (pintado antes do clique)',
  afterOn && !!cutHint && JSON.stringify(kCutAfter) === JSON.stringify([[0, 1, 0, false], [1, 3, 1, true], [4, 1, 1, false]]),
  `${JSON.stringify(kCutAfter)} · ${JSON.stringify({ afterOn, cutHint })}`,
);
await keyAt('Control+z');
// Num campo de texto, Ctrl+W, Ctrl+Q e Ctrl+P não apagam nada e também não fecham a janela.
await ev(() => window.__diretor.playback.seek(4.5));
await ev(() => document.querySelector('[data-testid=ai-input]')?.focus());
// Uma tecla de cada vez, como na mão: enviadas coladas, no Linux o app às vezes fechava (lá o Ctrl+Q é Sair no menu
// padrão do Electron).
await ctrlLetter('w');
await page.waitForTimeout(150);
await ctrlLetter('q');
await page.waitForTimeout(150);
await ctrlLetter('p');
await page.waitForTimeout(1500);
const kText = { windows: await openWindows(), vids: await vids() };
await ev(() => document.activeElement?.blur());
check('num campo de texto, Ctrl+W, Ctrl+Q e Ctrl+P não apagam nem fecham a janela', kText.windows === 1 && JSON.stringify(kText.vids) === JSON.stringify(kf), JSON.stringify(kText));

// Com o mouse em cima da linha do tempo, Ctrl+B e Ctrl+P agem na linha que segue o mouse, e não na agulha parada.
// Sem nada escolhido, o Ctrl+B corta todas as faixas ali (o vídeo e a legenda); a agulha fica onde estava.
// A agulha em 0,5 s antes de rolar (levar a agulha pode rolar a linha do tempo até ela).
await keyAt('Escape', 0.5);
// Com o zoom de agora, 6,3 s pode estar fora da área à vista: a linha do tempo rola até o vídeo de 5 s (e volta no fim).
const scroll0 = await ev(() => document.querySelector('.tl-scroll').scrollLeft);
const timeX = await ev(async () => {
  const c = window.__diretor.session.view.clips.find((x) => x.kind === 'video' && x.start === 5);
  const el = document.querySelector(`[data-clip="${c.id}"]`);
  const sc = document.querySelector('.tl-scroll');
  sc.scrollLeft += el.getBoundingClientRect().left - sc.getBoundingClientRect().left - 300;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const r = el.getBoundingClientRect();
  return { x0: r.left - 2, pps: (r.width + 4) / c.duration, y: r.top + r.height / 2, t0: c.start, right: sc.getBoundingClientRect().right };
});
const hoverAt = async (t) => {
  await page.mouse.move(timeX.x0 + (t - timeX.t0) * timeX.pps, timeX.y, { steps: 3 });
  await page.waitForTimeout(60);
};
await hoverAt(6.3);
const guideOn = await ev(() => !document.querySelector('[data-testid=timeline-hover-guide]').hidden);
await page.keyboard.press('Control+b');
await page.waitForTimeout(100);
const kCut = await ev(() => {
  const p = window.__diretor.session.project;
  const r = (n) => Math.round(n * 1000) / 1000;
  return {
    vids: p.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start).map((c) => [r(c.start), r(c.duration)]),
    caps: p.clips.filter((c) => c.kind === 'caption').sort((a, b) => a.start - b.start).map((c) => [r(c.start), r(c.duration)]),
    t: window.__diretor.playback.get().time,
  };
});
check(
  'Ctrl+B com o mouse na linha do tempo corta onde está o mouse (sem nada escolhido, vídeo e legenda), e a agulha fica',
  guideOn && timeX.x0 + 1.3 * timeX.pps < timeX.right && JSON.stringify(kCut.vids) === JSON.stringify([[0, 1], [1, 3], [4, 1], [5, 1.3], [6.3, 2.7]]) && JSON.stringify(kCut.caps) === JSON.stringify([[0.2, 0.6], [6, 0.3], [6.3, 0.3]]) && kCut.t === 0.5,
  JSON.stringify({ guideOn, timeX, ...kCut }),
);
await page.keyboard.press('Control+z');
await page.waitForTimeout(60);
await hoverAt(4.5);
await page.keyboard.press('Control+p');
await page.waitForTimeout(100);
const kwMouse = await vids();
const kwMouseT = await ev(() => window.__diretor.playback.get().time);
check(
  'Ctrl+P com o mouse na linha do tempo apaga da linha do mouse até o fim do vídeo (a agulha fica)',
  JSON.stringify(kwMouse) === JSON.stringify([[0, 1, 0, false], [1, 3, 1, true], [4, 0.5, 1, false]]) && kwMouseT === 0.5,
  `${JSON.stringify(kwMouse)} · agulha ${kwMouseT}`,
);
await page.keyboard.press('Control+z');
await page.mouse.move(2, 2);
await ev((x) => (document.querySelector('.tl-scroll').scrollLeft = x), scroll0);
await page.waitForTimeout(60);
const kBack = await vids();
check('Ctrl+Z desfaz os cortes pelo mouse', JSON.stringify(kBack) === JSON.stringify(kf), JSON.stringify(kBack));

// Ctrl+A escolhe tudo; ? abre o cartão dos atalhos e Esc fecha.
await keyAt('Control+a');
const kAll = await ev(() => window.__diretor.session.selection.clipIds.length === window.__diretor.session.project.clips.length);
await keyAt('Shift+Slash');
const cardOpen = await ev(() => !!document.querySelector('[data-testid=shortcuts-card]') && document.querySelector('[data-testid=shortcuts-card]').textContent.includes('Ctrl+D'));
await shot('atalhos-2-cartao');
await page.keyboard.press('Escape');
await page.waitForTimeout(60);
const cardClosed = await ev(() => !document.querySelector('[data-testid=shortcuts-card]') && window.__diretor.session.selection.clipIds.length > 0);
await viewMenu('shortcuts');
const cardByButton = await ev(() => !!document.querySelector('[data-testid=shortcuts-card]'));
await page.keyboard.press('Escape');
check('Ctrl+A escolhe tudo; ? e o botão do teclado abrem os atalhos, e Esc fecha só o cartão', kAll && cardOpen && cardClosed && cardByButton, JSON.stringify({ kAll, cardOpen, cardClosed, cardByButton }));

// Ctrl+A e arrastar um clipe: tudo anda junto, sem mudar a distância entre os clipes (e a prévia do arraste mostra
// todos andando). A faixa travada fica no lugar, com aviso. Um Ctrl+Z volta tudo.
{
  const starts = () => ev(() => Object.fromEntries(window.__diretor.session.project.clips.map((c) => [c.id, c.start])));
  const capTrack = await ev(() => window.__diretor.session.project.tracks.find((t) => t.kind === 'captions').id);
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateTrack', trackId: id, set: { locked: true } }], 'Travar'), capTrack);
  const before = await starts();
  await keyAt('Control+a', 0);
  const chosen = await ev(() => window.__diretor.session.selection.clipIds.length);
  const ids = await ev(() => {
    const p = window.__diretor.session.project;
    const vids = p.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start);
    return { first: vids[0].id, last: vids.at(-1).id };
  });
  const box = await page.locator(`[data-clip="${ids.first}"]`).boundingBox();
  const lastX0 = (await page.locator(`[data-clip="${ids.last}"]`).boundingBox())?.x;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, { steps: 6 });
  const lastX1 = (await page.locator(`[data-clip="${ids.last}"]`).boundingBox())?.x;
  await page.mouse.up();
  await page.waitForTimeout(80);
  const movedOthers = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind !== 'caption').length);
  const allDts = await ev((b) => window.__diretor.session.project.clips.filter((c) => c.kind !== 'caption').map((c) => Math.round((c.start - b[c.id]) * 1000) / 1000), before);
  const capsStill = await ev((b) => window.__diretor.session.project.clips.filter((c) => c.kind === 'caption').every((c) => c.start === b[c.id]), before);
  const label = await ev(() => window.__diretor.session.past.at(-1)?.label);
  const stillChosen = await ev(() => window.__diretor.session.selection.clipIds.length);
  await keyAt('Control+z');
  const undone = JSON.stringify(await starts()) === JSON.stringify(before);
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateTrack', trackId: id, set: { locked: false } }], 'Destravar'), capTrack);
  const dt = allDts[0];
  check(
    'Ctrl+A e arrastar um clipe move tudo junto (a faixa travada fica), com um Ctrl+Z só',
    dt > 0 && allDts.every((x) => x === dt) && movedOthers >= 2 && capsStill && lastX1 > lastX0 + 40 && label === `Mover ${movedOthers} clipes` && stillChosen === chosen && undone,
    JSON.stringify({ allDts, capsStill, lastX0, lastX1, label, chosen, stillChosen, undone }),
  );
}
await ev(() => {
  window.__diretor.session.dirty = false;
});
dropIfOk(freezeMp4, results.slice(fzFrom).every((r) => r.ok));

// ---------- Efeitos de som (eco, robô, esquilo...) no pedaço ----------
// O botão "Efeitos de som" abre a galeria; um clique põe o efeito no vídeo escolhido e toca uns segundos com ele (o
// pedacinho é processado na hora). O som inteiro é processado em segundo plano para a prévia e o MP4. A força muda ao
// soltar; com um trecho marcado, o vídeo é dividido e o efeito fica só no meio; "Sem efeito" tira; Ctrl+Z volta.
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(1);
  });
  await ev((f) => window.__diretor.importPaths([f]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  const vids = () => ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start).map((c) => ({ id: c.id, start: c.start, dur: c.duration, fx: c.soundFx ?? null })));
  await ev(() => {
    const s = window.__diretor.session;
    s.setSelection({ clipIds: [s.project.clips.find((c) => c.kind === 'video').id] });
  });
  await page.click('[data-testid=add-sound-fx]');
  const galOpen = await page.waitForSelector('[data-testid=sound-fx-gallery]', { timeout: 5000 }).then(() => true).catch(() => false);
  const where = await ev(() => document.querySelector('[data-testid=sfx-where]')?.textContent ?? '');
  await page.click('[data-testid=sfx-robo]');
  await page.waitForFunction(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video')?.soundFx?.preset === 'robo');
  // O Ouvir já começa sozinho: "Preparando…" e depois "■ Parar" (o pedacinho processado chegou e está tocando).
  const listened = await page
    .waitForFunction(() => /Parar/.test(document.querySelector('[data-testid=sfx-listen]')?.textContent ?? ''), null, { timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  const tag = await ev(() => document.querySelector('[data-testid=clip-soundfx-tag]')?.textContent ?? '');
  const tileOn = await ev(() => document.querySelector('[data-testid=sfx-robo]')?.classList.contains('on'));
  const fxReadySfx = await page
    .waitForFunction(() => {
      const d = window.__diretor;
      d.previewState.engine.ready(d.session.view);
      return !d.previewState.engine.fxPending(d.session.view);
    }, null, { timeout: 60_000, polling: 300 })
    .then(() => true)
    .catch(() => false);
  // O pedacinho do Ouvir vem do processo principal: PCM 48 kHz estéreo, com o som do robô.
  const sample = await ev(async (f) => {
    const p = window.__diretor.session.project;
    const c = p.clips.find((x) => x.kind === 'video');
    const r = await window.diretor.audioFxSample(f, 1, 1, 'anull@efeito,afftfilt=real=hypot(re\\,im):imag=0:win_size=1024:overlap=0.75');
    return { bytes: r?.pcm?.byteLength ?? 0, error: r?.error ?? null, fx: c.soundFx };
  }, src);
  await shot('efeitos-de-som-1-galeria');
  check(
    'Efeitos de som: o botão abre a galeria, um clique põe o Robô (força 100) no vídeo escolhido, toca uns segundos na hora, a etiqueta aparece no pedaço e o som inteiro é processado para a prévia',
    galOpen && /pedaço/.test(where) && sample.fx?.preset === 'robo' && sample.fx?.amount === 100 && listened && /Robô/.test(tag) && tileOn && fxReadySfx && sample.bytes >= 48000 * 4 * 0.9,
    JSON.stringify({ where, tag, listened, fxReadySfx, sample }),
  );

  // Força: arrastar e soltar em 40 grava 40 (um passo de desfazer).
  await page.locator('[data-testid=sfx-amount]').fill('40');
  await page.locator('[data-testid=sfx-amount]').dispatchEvent('pointerup');
  await page.waitForFunction(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video')?.soundFx?.amount === 40, null, { timeout: 5000 }).catch(() => undefined);
  const after40 = await vids();
  // Trecho marcado (I em 2 s e O em 4 s): Eco só nele, dentro do mesmo pedaço (de 2 s a 4 s; o vídeo não é dividido).
  await ev(() => document.activeElement?.blur?.());
  await ev(() => window.__diretor.playback.seek(2));
  await page.keyboard.press('i');
  await ev(() => window.__diretor.playback.seek(4));
  await page.keyboard.press('o');
  await page.waitForFunction(() => /trecho marcado/.test(document.querySelector('[data-testid=sfx-where]')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => undefined);
  await page.click('[data-testid=sfx-tab-lugares]');
  await page.click('[data-testid=sfx-eco]');
  await page.waitForFunction(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video')?.soundFx?.preset === 'eco', null, { timeout: 5000 }).catch(() => undefined);
  const split = await vids();
  await shot('efeitos-de-som-2-trecho-marcado');
  const sum = await ev(() => document.querySelector('[data-testid=clip-soundfx-summary]')?.textContent ?? '');
  const zone = await ev(() => !!document.querySelector('[data-testid=fx-zone-sound]'));
  check(
    'Efeitos de som: a força grava ao soltar (40%); com o trecho de 2 s a 4 s marcado, o Eco entra só nele, dentro do pedaço (sem dividir), e Propriedades e a barrinha no clipe mostram o efeito',
    after40[0]?.fx?.amount === 40 && split.length === 1 && split[0].fx?.preset === 'eco' && split[0].fx?.from === 2 && split[0].fx?.to === 4 && /Eco/.test(sum) && /2,0 s a 4,0 s/.test(sum) && zone,
    JSON.stringify({ after40: after40[0]?.fx, split, sum, zone }),
  );

  // Sem efeito tira do pedaço escolhido; Ctrl+Z volta; Esc fecha a galeria. Na tela Áudio, o pedaço mostra o efeito.
  await page.click('[data-testid=sfx-none]');
  await page.waitForFunction(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'video' && c.soundFx).length === 0, null, { timeout: 5000 }).catch(() => undefined);
  const none = await vids();
  await ev(() => window.__diretor.session.undo());
  const back = await vids();
  await page.keyboard.press('Escape');
  const closed = await page.waitForSelector('[data-testid=sound-fx-gallery]', { state: 'detached', timeout: 3000 }).then(() => true).catch(() => false);
  await ev(() => window.__diretor.pages.set('audio'));
  await page.waitForSelector('[data-testid=audio-page]', { timeout: 5000 }).catch(() => undefined);
  const laneTags = await ev(() => [...document.querySelectorAll('[data-testid=voice-clip-fx]')].map((x) => x.textContent));
  await page.click('[data-testid=audio-sound-fx]');
  const galAudio = await page.waitForSelector('[data-testid=sound-fx-gallery]', { timeout: 5000 }).then(() => true).catch(() => false);
  await shot('efeitos-de-som-3-tela-audio');
  await page.keyboard.press('Escape');
  await ev(() => window.__diretor.pages.set('editar'));
  check(
    'Efeitos de som: "Sem efeito" tira, Ctrl+Z volta, Esc fecha; a tela Áudio mostra o efeito em cada pedaço e tem o mesmo botão',
    none[0].fx === null && back[0].fx?.preset === 'eco' && closed && laneTags.length === 1 && laneTags.some((t) => /Eco/.test(t)) && galAudio,
    JSON.stringify({ none: none.map((c) => c.fx?.preset ?? null), back: back.map((c) => c.fx?.preset ?? null), laneTags, galAudio }),
  );

  // Por fora: sem nada escolhido, a galeria fala da faixa Efeitos de som; arrastar o Robô até ela põe um bloco que pega
  // todos os sons do trecho (o vídeo passa a tocar outro arquivo processado ali).
  await page.keyboard.press('Escape').catch(() => undefined);
  await ev(() => {
    window.__diretor.session.setSelection({ clipIds: [] });
    window.__diretor.pages.set('editar');
  });
  await page.click('[data-testid=add-sound-fx]');
  await page.waitForSelector('[data-testid=sound-fx-gallery]', { timeout: 5000 });
  const outWhere = await ev(() => document.querySelector('[data-testid=sfx-where]')?.textContent ?? '');
  await page.click('[data-testid=sfx-tab-vozes]');
  const sb = await page.locator('[data-testid=sfx-robo]').boundingBox();
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + sb.width / 2 + 20, sb.y + sb.height / 2 + 20, { steps: 3 });
  const lane = await ev(() => {
    const el = document.querySelector('.lane[data-lane=sfx]');
    const saved = [];
    for (let a = el.parentElement; a; a = a.parentElement) saved.push([a, a.scrollTop, a.scrollLeft]);
    window.__fxScrollBack = () => {
      for (const [a, t, l] of saved) {
        a.scrollTop = t;
        a.scrollLeft = l;
      }
    };
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + 40, y: r.top + r.height / 2 };
  });
  await page.mouse.move(lane.x, lane.y, { steps: 10 });
  const outChip = await ev(() => document.querySelector('[data-testid=fx-drag-chip]')?.textContent ?? '');
  await page.mouse.up();
  await page.waitForTimeout(300);
  await ev(() => window.__fxScrollBack?.());
  const outBlock = await ev(() => {
    const p = window.__diretor.session.project;
    const b = p.clips.find((c) => c.kind === 'sfx');
    return b && { s: b.start, d: b.duration, fx: b.soundFx, track: p.tracks.find((t) => t.id === b.trackId)?.kind, label: document.querySelector(`[data-clip="${b.id}"]`)?.textContent ?? '' };
  });
  await shot('efeitos-de-som-4-faixa-por-fora');
  check(
    'Efeitos de som por fora: sem nada escolhido, arrastar o Robô até a faixa Efeitos de som põe um bloco que pega todos os sons do trecho',
    /Por fora/.test(outWhere) && /Por fora/.test(outChip) && outBlock?.fx?.preset === 'robo' && outBlock.track === 'sfx' && outBlock.d > 0 && /Robô/.test(outBlock.label),
    JSON.stringify({ outWhere, outChip, outBlock }),
  );
}

// ---------- Velocidade do clipe (câmera lenta e acelerado) e J/K/L acelerando a prévia ----------
// O vídeo do contador sozinho: 2× pelo painel mostra o quadro 2n do original no quadro n, na prévia e no MP4, com som
// (esticado sem mudar o tom); 0,5× alonga; J, K e L tocam a conferida mais rápido e ao contrário.
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths([f]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  const spFrom = results.length;
  const vid = () => ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video'));
  await ev(() => {
    const s = window.__diretor.session;
    s.setSelection({ clipIds: [s.project.clips.find((c) => c.kind === 'video').id] });
  });
  await page.waitForSelector('[data-testid=clip-speed-2]', { timeout: 5000 });
  await page.click('[data-testid=clip-speed-2]');
  await page.waitForFunction(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video')?.speed === 2);
  const v2 = await vid();
  const tag = await ev(() => document.querySelector('[data-testid=clip-speed-tag]')?.textContent ?? '');
  const field = await ev(() => document.querySelector('[data-testid=clip-speed]')?.value ?? '');
  check('Velocidade 2× pelo painel: o vídeo de 6 s vira 3 s e a linha do tempo mostra "2×"', v2.duration === 3 && v2.in === 0 && tag === '2×' && field === '2', JSON.stringify({ dur: v2.duration, tag, field }));
  await shot('velocidade-1-painel-2x');
  // Deslizar o conteúdo: o clipe e os keyframes ficam, só o pedaço do arquivo muda.
  await ev(() => {
    const s = window.__diretor.session;
    const id = s.project.clips.find((c) => c.kind === 'video').id;
    s.dispatch([{ op: 'updateClip', clipId: id, set: { duration: 2 }, ripple: false }, { op: 'setKeyframes', clipId: id, prop: 'x', keys: [[0.5, 0], [1.5, 40]] }]);
  });
  await page.fill('[data-testid=clip-slip]', '1');
  await page.press('[data-testid=clip-slip]', 'Enter');
  await page.waitForFunction(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video')?.in === 1, null, { timeout: 5000 }).catch(() => undefined);
  const slid = await vid();
  check('Começo no arquivo: o conteúdo desliza e o clipe e os keyframes ficam no lugar', slid.in === 1 && slid.start === v2.start && slid.duration === 2 && slid.props.x.keyframes.map((k) => k.t).join() === '0.5,1.5', JSON.stringify({ in: slid.in, start: slid.start, dur: slid.duration, x: slid.props.x }));
  await ev(() => (window.__diretor.session.undo(), window.__diretor.session.undo()));
  // Prévia parada = quadro 2n do original.
  for (const [f, n] of [[15, 30], [45, 90], [75, 150]]) {
    await ev((tt) => window.__diretor.playback.seek(tt), f / 30);
    await settled();
    const prevPng = join(out, `velocidade-previa-q${f}.png`);
    writeFileSync(prevPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
    const pv = [n - 1, n, n + 1].map((k) => psnr(prevPng, srcPng(k), COUNTER));
    check(`2×, prévia no quadro ${f} = quadro ${n} do original`, best(pv), pv.map((v) => v.toFixed(0)).join('/'));
  }
  const speedMp4 = join(out, 'velocidade-2x.mp4');
  const spExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), speedMp4);
  check('exporta o MP4 a 2×', spExp.ok, spExp.error ?? '');
  if (spExp.ok) {
    const probe = spawnSync(FFMPEG, ['-hide_banner', '-i', speedMp4], { encoding: 'utf8' }).stderr;
    const dur = /Duration: (\d+):(\d+):([\d.]+)/.exec(probe);
    const secs = dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : NaN;
    for (const [f, n] of [[15, 30], [45, 90], [75, 150]]) {
      const expPng = join(out, `velocidade-export-q${f}.png`);
      frameOf(speedMp4, f, expPng);
      const ex = [n - 1, n, n + 1].map((k) => psnr(expPng, srcPng(k), COUNTER));
      check(`2×, MP4 no quadro ${f} = quadro ${n} do original`, best(ex), ex.map((v) => v.toFixed(0)).join('/'));
    }
    // O som acompanha (3 s, com o seno de 330 Hz: o tom não muda, então a frequência dominante continua a mesma).
    const rms = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', speedMp4, '-af', 'atrim=start=0.3:end=2.7,astats=measure_overall=RMS_level:measure_perchannel=none', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const level = Number(/RMS level dB:\s*(\S+)/.exec(rms)?.[1] ?? NaN);
    const pcm = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', speedMp4, '-af', 'atrim=start=0.5:end=2.5', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { maxBuffer: 64 * 1024 * 1024 }).stdout;
    const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
    let crossings = 0;
    for (let i = 1; i < samples.length; i++) if ((samples[i - 1] < 0) !== (samples[i] < 0)) crossings++;
    const hz = crossings / 2 / (samples.length / 48000);
    check('2×, o MP4 tem 3 s e o som acompanha sem mudar o tom (330 Hz)', Math.abs(secs - 3) < 0.1 && level > -40 && Math.abs(hz - 330) < 25, `${secs.toFixed(2)} s · ${level} dB · ${hz.toFixed(0)} Hz`);
  }
  dropIfOk(speedMp4, results.slice(spFrom).every((r) => r.ok));
  // Tocando a 2×, a prévia anda o vídeo dobrado (o tempo da linha do tempo continua o do projeto).
  await ev(() => window.__diretor.playback.seek(0));
  await settled();
  await keyAt('Space');
  await page.waitForFunction(() => window.__diretor.playback.get().time > 1.2, null, { timeout: 10_000 }).catch(() => null);
  await keyAt('Space');
  await settled();
  const playT = await ev(() => window.__diretor.playback.get().time);
  const playPng = join(out, 'velocidade-tocando.png');
  writeFileSync(playPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
  // Parada fora da borda de um quadro, a prévia mostra o quadro do arquivo que começa antes do tempo (2 × t), como o seekExact.
  // A folga é a do seekExact (1 ms, SHOWN_SLACK): com 0,1 ms, parar a menos de 1 ms da borda de um quadro dava o
  // quadro seguinte na prévia e o anterior na conta (falhava umas 3 vezes em 100).
  const nPlay = Math.floor((playT * 2 + 1e-3) * 30);
  const pp = [nPlay - 1, nPlay, nPlay + 1].map((k) => psnr(playPng, srcPng(Math.min(179, k)), COUNTER));
  check('2×, depois de tocar e parar, a prévia mostra o quadro 2n do original', playT > 1.2 && playT < 3 && best(pp), `${playT.toFixed(2)} s · ${pp.map((v) => v.toFixed(0)).join('/')}`);
  // 0,5×: o mesmo trecho em 12 s; o quadro 60 mostra o 30 do original.
  await ev(() => {
    const s = window.__diretor.session;
    s.setSelection({ clipIds: [s.project.clips.find((c) => c.kind === 'video').id] });
  });
  await page.click('[data-testid=clip-speed-0_5]');
  await page.waitForFunction(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video')?.speed === 0.5);
  const vHalf = await vid();
  await ev(() => window.__diretor.playback.seek(2));
  await settled();
  const halfPng = join(out, 'velocidade-meio-q60.png');
  writeFileSync(halfPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
  const ph = [29, 30, 31].map((k) => psnr(halfPng, srcPng(k), COUNTER));
  check('0,5× (câmera lenta): o vídeo vira 12 s e o quadro 60 mostra o 30 do original', vHalf.duration === 12 && best(ph), `${vHalf.duration} s · ${ph.map((v) => v.toFixed(0)).join('/')}`);
  await shot('velocidade-2-camera-lenta');
  // J, K e L: L toca, L de novo dobra (o "2×" aparece na barra), J toca ao contrário, K para e volta a 1×.
  await keyAt('Escape', 4);
  await settled();
  await keyAt('l');
  const l1 = await ev(() => window.__diretor.playback.get());
  await keyAt('l');
  await page.waitForTimeout(150);
  const l2 = await ev(() => ({ ...window.__diretor.playback.get(), badge: document.querySelector('[data-testid=shuttle-rate]')?.textContent ?? '' }));
  const tA = await ev(() => window.__diretor.playback.get().time);
  await page.waitForTimeout(500);
  const tB = await ev(() => window.__diretor.playback.get().time);
  await shot('velocidade-3-previa-2x');
  await keyAt('k');
  const k1 = await ev(() => window.__diretor.playback.get());
  await keyAt('j');
  await page.waitForTimeout(150);
  const j1 = await ev(() => ({ ...window.__diretor.playback.get(), badge: document.querySelector('[data-testid=shuttle-rate]')?.textContent ?? '' }));
  const jA = await ev(() => window.__diretor.playback.get().time);
  await page.waitForTimeout(500);
  const jB = await ev(() => window.__diretor.playback.get().time);
  await keyAt('k');
  const k2 = await ev(() => window.__diretor.playback.get());
  check(
    'L toca, L de novo acelera para 2× (aparece na barra), K para e volta a 1×',
    l1.playing && l1.rate === 1 && l2.playing && l2.rate === 2 && l2.badge === '2×' && tB - tA > 0.6 && !k1.playing && k1.rate === 1,
    JSON.stringify({ l1: l1.rate, l2: l2.rate, badge: l2.badge, andou: +(tB - tA).toFixed(2), k1 }),
  );
  check('J toca ao contrário (a agulha volta) e K para', j1.playing && j1.rate === -1 && j1.badge === '◀ 1×' && jB < jA && !k2.playing, JSON.stringify({ rate: j1.rate, badge: j1.badge, voltou: +(jA - jB).toFixed(2) }));
  await ev(() => {
    window.__diretor.session.dirty = false;
  });
}

// ---------- Dois cliques num espaço vazio: o de depois volta e gruda no de antes ----------
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths([f]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  const gVid = await ev(() => window.__diretor.session.project.clips[0].id);
  // O som separado em três pedaços, com o do meio apagado (vazio de 2 a 4 s); dois títulos com um vazio de 1,5 a 3,5 s.
  await ev(
    (id) =>
      window.__diretor.session.dispatch(
        [
          { op: 'detachAudio', clipId: id, newId: 'gap-a1' },
          { op: 'splitClip', clipId: 'gap-a1', at: 2, newId: 'gap-a2' },
          { op: 'splitClip', clipId: 'gap-a2', at: 4, newId: 'gap-a3' },
          { op: 'removeClip', clipId: 'gap-a2' },
          { op: 'addClip', clip: { kind: 'title', id: 'gap-t1', text: 'A', start: 0, duration: 1.5 } },
          { op: 'addClip', clip: { kind: 'title', id: 'gap-t2', text: 'B', start: 3.5, duration: 1 } },
        ],
        'Preparar',
      ),
    gVid,
  );
  await page.waitForSelector('[data-clip="gap-a3"]');
  /** Um ponto no meio do vazio entre dois clipes (na altura deles), com a faixa à vista; e se ali é mesmo o vazio da faixa. */
  const gapPoint = (a, b) =>
    ev(
      ([a, b]) => {
        const ea = document.querySelector(`[data-clip="${a}"]`);
        ea.closest('[data-lane]').scrollIntoView({ block: 'nearest' });
        const ra = ea.getBoundingClientRect();
        const rb = document.querySelector(`[data-clip="${b}"]`).getBoundingClientRect();
        const x = (ra.right + rb.left) / 2;
        const y = ra.top + ra.height / 2;
        return { x, y, empty: !!document.elementFromPoint(x, y)?.matches('.lane') };
      },
      [a, b],
    );
  const startOf = (id) => ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id)?.start, id);
  const agulha = () => ev(() => window.__diretor.playback.get().time);

  // Um clique só leva a agulha (o vazio fica).
  let g = await gapPoint('gap-a1', 'gap-a3');
  await page.mouse.click(g.x, g.y);
  await page.waitForTimeout(80);
  const oneClick = { start: await startOf('gap-a3'), t: await agulha() };
  check('um clique no vazio da faixa só leva a agulha', g.empty && oneClick.start === 4 && oneClick.t > 2 && oneClick.t < 4, JSON.stringify({ g, oneClick }));

  // Dois cliques: o pedaço de depois do áudio separado volta e gruda; o vídeo não mexe; a agulha vai para a emenda.
  await page.mouse.dblclick(g.x, g.y);
  await page.waitForTimeout(120);
  const voice = await ev(() => {
    const p = window.__diretor.session.project;
    const v = p.clips.find((c) => c.kind === 'video');
    return { a3: p.clips.find((c) => c.id === 'gap-a3')?.start, vStart: v?.start, vDur: v?.duration, t: window.__diretor.playback.get().time };
  });
  await shot('dois-cliques-no-vazio-audio');
  check(
    'dois cliques no vazio da faixa Áudio: o pedaço de depois gruda no de antes, o vídeo fica',
    Math.abs(voice.a3 - 2) < 0.002 && voice.vStart === 0 && Math.abs(voice.vDur - 6) < 0.002 && Math.abs(voice.t - 2) < 0.05,
    JSON.stringify(voice),
  );
  await ev(() => window.__diretor.session.undo());
  const undone = await startOf('gap-a3');

  // Nos títulos: o B gruda no A. Dois cliques depois do último não fazem nada (só avisam).
  g = await gapPoint('gap-t1', 'gap-t2');
  await page.mouse.dblclick(g.x, g.y);
  await page.waitForTimeout(120);
  const t2 = await startOf('gap-t2');
  const after = await ev(() => {
    const r = document.querySelector('[data-clip="gap-t2"]').getBoundingClientRect();
    return { x: r.right + 40, y: r.top + r.height / 2 };
  });
  const emptyAfter = await ev(({ x, y }) => !!document.elementFromPoint(x, y)?.matches('.lane'), after);
  await page.mouse.dblclick(after.x, after.y);
  await page.waitForTimeout(120);
  const lastOne = { t2: await startOf('gap-t2'), toast: await ev(() => document.querySelector('.toast')?.textContent ?? '') };
  check(
    'dois cliques no vazio dos títulos: o de depois gruda; depois do último, nada anda',
    undone === 4 && g.empty && Math.abs(t2 - 1.5) < 0.002 && emptyAfter && Math.abs(lastOne.t2 - 1.5) < 0.002 && /Dois cliques/.test(lastOne.toast),
    JSON.stringify({ undone, g, t2, emptyAfter, lastOne }),
  );
  await ev(() => {
    const body = document.querySelector('.tl-body');
    if (body) body.scrollTop = 0;
  });
}

// ---------- Pegar a agulha pela linha (não só pela cabeça) e arrastar; ímã nas pontas dos clipes ----------
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths([f]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  // O vídeo [0, 6) e um título [0, 2,5): as pontas para o ímã são 0, 2,5 e 6 (o fim).
  await ev(() => window.__diretor.session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'ag-t1', text: 'A', start: 0, duration: 2.5 } }], 'Preparar'));
  await page.waitForSelector('[data-clip="ag-t1"]');
  const agVid = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video').id);
  await ev(() => {
    window.__diretor.session.setSelection({ clipIds: [] });
    window.__diretor.playback.seek(1);
  });
  await page.waitForTimeout(100);
  /** Onde estão as coisas na tela: px por segundo, o x do zero, a agulha e a altura do vídeo, da régua e da faixa do título. */
  const agGeo = () =>
    ev((vid) => {
      const tick = [...document.querySelectorAll('.timeline .ruler .tick')].find((t) => /^0:0[1-9]$/.test(t.textContent));
      const ruler = document.querySelector('.timeline .ruler').getBoundingClientRect();
      const pps = (tick.getBoundingClientRect().x - ruler.x) / Number(tick.textContent.slice(-1));
      const ph = document.querySelector('.timeline .playhead').getBoundingClientRect();
      const v = document.querySelector(`[data-clip="${vid}"]`).getBoundingClientRect();
      const t = document.querySelector('[data-clip="ag-t1"]').getBoundingClientRect();
      return { pps, x0: ruler.x, needle: ph.x + ph.width / 2, vy: v.y + v.height / 2, ry: ruler.y + ruler.height / 2, ty: t.y + t.height / 2 };
    }, agVid);
  const agState = () =>
    ev((vid) => {
      const d = window.__diretor;
      const v = d.session.project.clips.find((c) => c.id === vid);
      return { t: d.playback.get().time, vStart: v.start, vDur: v.duration, vRow: v.row ?? 0, sel: d.session.selection.clipIds };
    }, agVid);
  /** Aperta em (x, y), arrasta até `toX` em passos (como a mão) e solta. */
  const agDrag = async (x, y, toX, toY = y) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(x + ((toX - x) * i) / 8, y + ((toY - y) * i) / 8);
    await page.mouse.up();
    await page.waitForTimeout(60);
  };
  let g = await agGeo();
  const xAt = (t) => g.x0 + t * g.pps;

  // Com o mouse em cima da linha da agulha (no vídeo), ela acende e a seta vira ↔; longe dela, não.
  await page.mouse.move(g.needle + 1, g.vy);
  const hoverOn = await ev(([x, y]) => ({ on: document.querySelector('.tl-inner').hasAttribute('data-needle-hover'), cursor: getComputedStyle(document.elementFromPoint(x, y)).cursor }), [g.needle + 1, g.vy]);
  await page.mouse.move(g.needle + 40, g.vy);
  const hoverOff = await ev(() => document.querySelector('.tl-inner').hasAttribute('data-needle-hover'));

  // Pegar a linha em cima do vídeo e arrastar: a agulha anda junto; o vídeo não sai do lugar nem fica escolhido.
  await agDrag(g.needle + 1, g.vy, xAt(1.8) + 1);
  const overClip = await agState();
  check(
    'agulha: em cima da linha dela (até no meio do vídeo), a seta vira ↔ e ela acende; arrastando, ela anda junto e o vídeo fica',
    g.pps > 0 && hoverOn.on && hoverOn.cursor === 'col-resize' && !hoverOff && Math.abs(overClip.t - 1.8) < 0.05 && overClip.vStart === 0 && Math.abs(overClip.vDur - 6) < 0.002 && overClip.sel.length === 0,
    JSON.stringify({ g, hoverOn, hoverOff, overClip }),
  );

  // Pela cabeça na régua, chegando perto (5 px) do fim do título: gruda certinho nele.
  g = await agGeo();
  await agDrag(g.needle, g.ry, xAt(2.5) + 5);
  const snapTitle = (await agState()).t;
  // Pela linha no vazio da faixa do título, até perto do fim do vídeo (o último): gruda no último quadro dele. No zoom de
  // caber tudo, o fim fica perto da borda (onde a linha do tempo rola sozinha): parado ali, ela não rola e a agulha fica.
  g = await agGeo();
  const scroll0 = await ev(() => document.querySelector('.tl-scroll').scrollLeft);
  await page.mouse.move(g.needle + 1, g.ty);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(g.needle + 1 + ((xAt(6) - 5 - g.needle - 1) * i) / 8, g.ty);
  await page.waitForTimeout(500);
  const held = { t: (await agState()).t, scroll: await ev(() => document.querySelector('.tl-scroll').scrollLeft) };
  await page.mouse.up();
  await page.waitForTimeout(60);
  const snapEnd = { ...(await agState()), held, scroll0 };
  await shot('agulha-grudou-no-fim');
  check(
    'agulha: chegando perto da ponta de um clipe ela gruda nela; no fim do vídeo, no último quadro (sem caixa de seleção)',
    snapTitle === 2.5 && Math.abs(snapEnd.t - (6 - 1 / 30)) < 1e-6 && snapEnd.held.t === snapEnd.t && snapEnd.held.scroll === scroll0 && snapEnd.sel.length === 0,
    JSON.stringify({ snapTitle, snapEnd }),
  );

  // Com Alt, o ímã solta: para onde o mouse soltou.
  g = await agGeo();
  await page.keyboard.down('Alt');
  await agDrag(g.needle, g.ry, xAt(2.5) + 5);
  await page.keyboard.up('Alt');
  const freeT = (await agState()).t;
  // Um clique (sem arrastar) em cima da linha, no vídeo: o de sempre (escolhe o vídeo e leva a agulha até ali).
  g = await agGeo();
  await page.mouse.click(g.needle + 2, g.vy);
  await page.waitForTimeout(60);
  const clicked = await agState();
  // Para cima, a partir da linha em cima do vídeo: é o vídeo que vai junto com o mouse (a agulha fica).
  g = await agGeo();
  await page.mouse.move(g.needle + 1, g.vy);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(g.needle + 1, g.vy - 10 * i);
  const lifted = { ...(await agState()), floating: await ev((vid) => document.querySelector(`[data-clip="${vid}"]`).hasAttribute('data-floating'), agVid) };
  await page.mouse.move(g.needle + 1, g.vy);
  await page.mouse.up();
  await page.waitForTimeout(60);
  const back = await agState();
  check(
    'agulha: com Alt o ímã solta; um clique em cima dela no vídeo escolhe o vídeo; arrastando para cima, é o vídeo que vai com o mouse',
    Math.abs(freeT - 2.5) > 0.01 && Math.abs(freeT - (2.5 + 5 / g.pps)) < 0.05 &&
      clicked.sel.join() === agVid && Math.abs(clicked.t - freeT) < 0.05 && clicked.vStart === 0 &&
      lifted.floating && Math.abs(lifted.t - clicked.t) < 1e-6 && back.vStart === 0 && back.vRow === 0,
    JSON.stringify({ freeT, clicked, lifted, back }),
  );
}

// ---------- Arrastar um clipe: trava na agulha e na ponta de outro clipe; continuando, passa ----------
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths([f]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  // O vídeo cortado em [0, 3) e [3, 6), o de depois afastado para 4,5 s; um título [0, 1) na faixa dele; agulha em 3 s.
  const trV = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video').id);
  await ev((id) => {
    const d = window.__diretor;
    d.session.dispatch(
      [
        { op: 'splitClip', clipId: id, at: 3, newId: 'tr-v2' },
        { op: 'updateClip', clipId: 'tr-v2', set: { start: 4.5 } },
        { op: 'addClip', clip: { kind: 'title', id: 'tr-t', text: 'A', start: 0, duration: 1 } },
      ],
      'Preparar',
    );
    d.session.setSelection({ clipIds: [] });
    d.playback.seek(3);
  }, trV);
  await page.waitForSelector('[data-clip="tr-t"]');
  await page.waitForTimeout(100);
  const trGeo = () =>
    ev(() => {
      const tick = [...document.querySelectorAll('.timeline .ruler .tick')].find((t) => /^0:0[1-9]$/.test(t.textContent));
      const ruler = document.querySelector('.timeline .ruler').getBoundingClientRect();
      const pps = (tick.getBoundingClientRect().x - ruler.x) / Number(tick.textContent.slice(-1));
      const box = (id) => document.querySelector(`[data-clip="${id}"]`).getBoundingClientRect();
      return { pps, x0: ruler.x, t: box('tr-t'), v2: box('tr-v2') };
    });
  /** No meio do arrasto: onde o bloco está, se a agulha acendeu, a linha guia e o contorno de onde cai. */
  const trMid = (id) =>
    ev((cid) => {
      const b = document.querySelector(`[data-clip="${cid}"]`);
      const line = document.querySelector('[data-testid=snap-line]');
      return {
        left: b.getBoundingClientRect().left,
        floating: b.hasAttribute('data-floating'),
        needleLit: document.querySelector('.timeline .playhead').classList.contains('stuck'),
        line: line ? line.getBoundingClientRect().left + line.getBoundingClientRect().width / 2 : null,
      };
    }, id);
  /** Segura o mouse em (x, y) e devolve como levá-lo (em passos, como a mão) até o começo do bloco ficar em `startPx`. */
  const hold = async (x, y, off) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    let last = x;
    return async (startPx) => {
      const to = startPx + off;
      for (let i = 1; i <= 6; i++) await page.mouse.move(last + ((to - last) * i) / 6, y);
      last = to;
      await page.waitForTimeout(80);
    };
  };
  const at = (id) => ev((cid) => { const c = window.__diretor.session.project.clips.find((x) => x.id === cid); return { start: c.start, row: c.row ?? 0 }; }, id);
  let g = await trGeo();
  const xAt = (t) => g.x0 + t * g.pps;
  // O bloco desenha a uns px do começo do clipe (borda): a mesma diferença vale no meio do arrasto.
  const tInset = g.t.left - xAt(0);
  const vInset = g.v2.left - xAt(4.5);

  // Título: apertado no meio e levado até o começo dele ficar a 10 px da agulha (fora do ímã leve de 8 px): trava nela,
  // a agulha acende. Passando 30 px, ele solta e segue o mouse. Voltando para 10 px depois dela e soltando: começa em 3 s.
  const ty = g.t.top + g.t.height / 2;
  const tx = g.t.left + g.t.width / 2;
  const to = await hold(tx, ty, tx - (g.t.left - tInset));
  await to(xAt(3) - 10);
  const before = await trMid('tr-t');
  await shot('travar-1-titulo-travou-na-agulha');
  await to(xAt(3) + 10);
  const after = await trMid('tr-t');
  await to(xAt(3) + 40);
  const past = await trMid('tr-t');
  await to(xAt(3) + 10);
  await page.mouse.up();
  await page.waitForTimeout(80);
  const tEnd = await at('tr-t');
  const lit = (m) => m.floating && m.needleLit && Math.abs(m.left - tInset - xAt(3)) < 1.5 && m.line === null;
  check(
    'arrastar um clipe: chegando a 10 px da agulha ele trava nela (o bloco para e a agulha acende); passando 30 px, solta; soltando perto, começa na agulha',
    lit(before) && lit(after) && !past.needleLit && Math.abs(past.left - tInset - (xAt(3) + 40)) < 4 && tEnd.start === 3,
    JSON.stringify({ g: { pps: g.pps, x0: g.x0 }, tInset, before, after, past, tEnd }),
  );
  await ev(() => window.__diretor.session.undo());

  // O pedaço de depois [4,5, 7,5) arrastado para a esquerda até 10 px do fim do outro (3 s): trava encostado, com a linha
  // guia ali, até empurrando 10 px para dentro dele. Soltando: encostado em 3 s. De novo, empurrando 40 px para dentro,
  // passa: o contorno sobe uma linha e, solto, ele fica por cima do outro.
  await ev(() => window.__diretor.playback.seek(5.5));
  await page.waitForTimeout(80);
  g = await trGeo();
  const vy = g.v2.top + g.v2.height / 2;
  const vx = g.v2.left + g.v2.width / 2;
  const vto = await hold(vx, vy, vx - (g.v2.left - vInset));
  await vto(xAt(3) + 10);
  const near = await trMid('tr-v2');
  await vto(xAt(3) - 10);
  const pushed = await trMid('tr-v2');
  await page.mouse.up();
  await page.waitForTimeout(80);
  const vEnd = await at('tr-v2');
  await ev(() => window.__diretor.session.undo());
  await page.waitForTimeout(80);
  const vto2 = await hold(vx, vy, vx - (g.v2.left - vInset));
  await vto2(xAt(3) - 40);
  const over = { ...(await trMid('tr-v2')), ghostUp: await ev(() => { const gh = document.querySelector('[data-testid=drop-ghost]'); const v1 = document.querySelector('.timeline .lane[data-lane=video] .clip[data-clip]:not([data-floating])'); return gh && v1 ? gh.getBoundingClientRect().top < v1.getBoundingClientRect().top - 4 : null; }) };
  await shot('travar-3-passou-vai-por-cima');
  await page.mouse.up();
  await page.waitForTimeout(80);
  const vOver = await at('tr-v2');
  await ev(() => window.__diretor.session.undo());
  await page.waitForTimeout(80);
  // O print do encostado por último, sem conferir nada depois: com a janela menor que a tela (o CI no Windows), a
  // captura no meio do arrasto pode mandar um movimento do mouse fora do lugar, e o vídeo sobe uma linha.
  const vto3 = await hold(vx, vy, vx - (g.v2.left - vInset));
  await vto3(xAt(3) + 8);
  await shot('travar-2-video-encostou-no-outro');
  await page.mouse.up();
  await page.waitForTimeout(80);
  const touching = (m) => m.floating && !m.needleLit && Math.abs(m.left - vInset - xAt(3)) < 1.5 && m.line !== null && Math.abs(m.line - xAt(3)) < 2;
  check(
    'arrastar um vídeo até a ponta de outro: trava encostado (linha guia) e, solto, fica grudado; empurrando mais, passa para cima dele',
    touching(near) && touching(pushed) && vEnd.start === 3 && vEnd.row === 0 && over.line === null && over.ghostUp === true && vOver.row === 1,
    JSON.stringify({ vInset, near, pushed, vEnd, over, vOver }),
  );
  await ev(() => window.__diretor.session.undo());
}

// ---------- Esticar um clipe pela ponta: trava na agulha e na ponta de outro clipe; continuando, passa ----------
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths([f]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  // O vídeo encolhido para [0, 2) (o arquivo tem 6 s: dá para esticar); na faixa Texto, os títulos [0, 1) e [2,5, 3,5).
  const esV = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'video').id);
  await ev((id) => {
    const d = window.__diretor;
    d.session.dispatch(
      [
        { op: 'trimClip', clipId: id, edge: 'end', delta: -4 },
        { op: 'addClip', clip: { kind: 'title', id: 'es-t1', text: 'A', start: 0, duration: 1 } },
        { op: 'addClip', clip: { kind: 'title', id: 'es-t2', text: 'B', start: 2.5, duration: 1 } },
      ],
      'Preparar',
    );
    d.session.setSelection({ clipIds: [] });
    d.playback.seek(2.5);
  }, esV);
  await page.waitForSelector('[data-clip="es-t2"]');
  await page.waitForTimeout(100);
  const esGeo = () =>
    ev(() => {
      const tick = [...document.querySelectorAll('.timeline .ruler .tick')].find((t) => /^0:0[1-9]$/.test(t.textContent));
      const ruler = document.querySelector('.timeline .ruler').getBoundingClientRect();
      const pps = (tick.getBoundingClientRect().x - ruler.x) / Number(tick.textContent.slice(-1));
      return { pps, x0: ruler.x, ry: ruler.y + ruler.height / 2 };
    });
  /** A alça direita de um clipe: o meio dela. */
  const handleR = (id) =>
    ev((cid) => {
      const r = document.querySelector(`[data-clip="${cid}"] .handle.r`).getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, id);
  /** No meio do arrasto: onde o bloco termina, se a agulha acendeu e onde está a linha guia. */
  const esMid = (id) =>
    ev((cid) => {
      const b = document.querySelector(`[data-clip="${cid}"]`).getBoundingClientRect();
      const line = document.querySelector('[data-testid=snap-line]');
      return {
        right: b.right,
        needleLit: document.querySelector('.timeline .playhead').classList.contains('stuck'),
        line: line ? line.getBoundingClientRect().left + line.getBoundingClientRect().width / 2 : null,
      };
    }, id);
  /** Aperta em (x, y) e devolve como levar o ponteiro (em passos, como a mão) até a ponta ficar no px `edgePx`. */
  const grab = async (x, y, edge0) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    let last = x;
    return async (edgePx) => {
      const to = x + (edgePx - edge0);
      for (let i = 1; i <= 6; i++) await page.mouse.move(last + ((to - last) * i) / 6, y);
      last = to;
      await page.waitForTimeout(80);
    };
  };
  const dur = (id) => ev((cid) => window.__diretor.session.project.clips.find((c) => c.id === cid).duration, id);
  let g = await esGeo();
  const xAt = (t) => g.x0 + t * g.pps;
  // O bloco desenha a uns px do fim do clipe (borda): a mesma diferença vale no meio do arrasto.
  const vRight0 = (await esMid(esV)).right;
  const vInset = xAt(2) - vRight0;

  // O vídeo esticado pela alça direita: a 10 px da agulha (2,5 s), o fim trava nela e ela acende; 10 px depois,
  // continua; 40 px depois, solta e segue o mouse. Voltando para 8 px depois dela e soltando: termina em 2,5 s.
  let h = await handleR(esV);
  let to = await grab(h.x, h.y, xAt(2));
  await to(xAt(2.5) - 10);
  const vBefore = await esMid(esV);
  await to(xAt(2.5) + 10);
  const vAfter = await esMid(esV);
  await to(xAt(2.5) + 40);
  const vPast = await esMid(esV);
  await to(xAt(2.5) + 8);
  await page.mouse.up();
  await page.waitForTimeout(80);
  const vDur = await dur(esV);
  const onNeedle = (m) => m.needleLit && m.line === null && Math.abs(m.right + vInset - xAt(2.5)) < 1.5;
  check(
    'esticar um vídeo pela ponta: a 10 px da agulha o fim trava nela (ela acende); passando 30 px, solta; soltando perto, termina na agulha',
    onNeedle(vBefore) && onNeedle(vAfter) && !vPast.needleLit && Math.abs(vPast.right + vInset - (xAt(2.5) + 40)) < 4 && vDur === 2.5,
    JSON.stringify({ g, vInset, vBefore, vAfter, vPast, vDur }),
  );
  await ev(() => window.__diretor.session.undo());

  // O título [0, 1) esticado até 10 px do começo do outro (2,5 s), na mesma faixa: trava encostado, com a linha guia
  // ali (a agulha, longe, fica apagada). Com Alt, a ponta fica solta. Soltando sem Alt: termina certinho em 2,5 s.
  await ev(() => window.__diretor.playback.seek(5));
  await page.waitForTimeout(80);
  g = await esGeo();
  const tRight0 = (await esMid('es-t1')).right;
  const tInset = xAt(1) - tRight0;
  h = await handleR('es-t1');
  to = await grab(h.x, h.y, xAt(1));
  await to(xAt(2.5) - 10);
  const tNear = await esMid('es-t1');
  await page.keyboard.down('Alt');
  await to(xAt(2.5) - 11);
  const tAlt = await esMid('es-t1');
  await page.keyboard.up('Alt');
  await to(xAt(2.5) - 10);
  await page.mouse.up();
  await page.waitForTimeout(80);
  const tDur = await dur('es-t1');
  check(
    'esticar um título até a ponta de outro da mesma faixa: trava encostado (linha guia) e termina nela; com Alt, fica solto',
    !tNear.needleLit && tNear.line !== null && Math.abs(tNear.line - xAt(2.5)) < 2 && Math.abs(tNear.right + tInset - xAt(2.5)) < 1.5 &&
      tAlt.line === null && Math.abs(tAlt.right + tInset - (xAt(2.5) - 11)) < 4 && tDur === 2.5,
    JSON.stringify({ tInset, tNear, tAlt, tDur }),
  );
  await ev(() => window.__diretor.session.undo());

  // A agulha arrastada pela régua: chegando a 10 px do fim do vídeo (2 s, ímã forte das pontas dos vídeos), trava ali e
  // acende; longe de tudo, apagada.
  await ev(() => window.__diretor.playback.seek(1.5));
  await page.waitForTimeout(80);
  g = await esGeo();
  await page.mouse.move(xAt(1.5), g.ry);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(xAt(1.5) + ((xAt(2) - 10 - xAt(1.5)) * i) / 6, g.ry);
  await page.waitForTimeout(80);
  const nNear = await ev(() => ({ t: window.__diretor.playback.get().time, lit: document.querySelector('.timeline .playhead').classList.contains('stuck') }));
  for (let i = 1; i <= 4; i++) await page.mouse.move(xAt(2) - 10 + (((xAt(1.75) - (xAt(2) - 10)) * i) / 4), g.ry);
  await page.waitForTimeout(80);
  const nFar = await ev(() => ({ t: window.__diretor.playback.get().time, lit: document.querySelector('.timeline .playhead').classList.contains('stuck') }));
  await page.mouse.up();
  await page.waitForTimeout(60);
  check(
    'arrastando a agulha: a 10 px do fim de um vídeo ela trava nele e acende; longe das pontas, segue o mouse apagada',
    nNear.t === 2 && nNear.lit && !nFar.lit && Math.abs(nFar.t - 1.75) < 0.05,
    JSON.stringify({ nNear, nFar }),
  );

  // Os prints por último, sem conferir nada depois (no CI do Windows, a captura no meio do arrasto pode mandar um
  // movimento do mouse fora do lugar).
  await ev(() => window.__diretor.playback.seek(2.5));
  await page.waitForTimeout(80);
  g = await esGeo();
  h = await handleR(esV);
  to = await grab(h.x, h.y, xAt(2));
  await to(xAt(2.5) - 8);
  await shot('esticar-1-video-travou-na-agulha');
  await page.mouse.up();
  await page.waitForTimeout(80);
  await ev(() => window.__diretor.session.undo());
  await ev(() => window.__diretor.playback.seek(5));
  await page.waitForTimeout(80);
  h = await handleR('es-t1');
  to = await grab(h.x, h.y, xAt(1));
  await to(xAt(2.5) - 8);
  await shot('esticar-2-titulo-encostou-no-outro');
  await page.mouse.up();
  await page.waitForTimeout(80);
  await ev(() => window.__diretor.session.undo());
}

// ---------- Revisão de usabilidade: menu do botão direito, buracos, legenda dividida, transição em todas, fades, ímã ----------
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths([f]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  const vidId = await ev(() => window.__diretor.session.project.clips[0].id);
  // Botão direito no clipe: o menu com as ações e os atalhos; Cortar na agulha divide.
  await ev(() => window.__diretor.playback.seek(2));
  await page.click(`[data-clip="${vidId}"]`, { button: 'right' });
  const menuOk = await page.waitForSelector('[data-testid=clip-menu]', { timeout: 3_000 }).then(() => true).catch(() => false);
  const menuText = await ev(() => document.querySelector('[data-testid=clip-menu]')?.textContent ?? '');
  await page.click('[data-testid=clip-menu-split]');
  await page.waitForTimeout(80);
  const pieces = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'video').length);
  check('botão direito num clipe abre as ações com os atalhos, e Cortar na agulha divide', menuOk && /Ctrl\+Alt\+V/.test(menuText) && pieces === 2, JSON.stringify({ menuOk, pieces }));

  // Transição em todas as emendas: escolher Dissolver numa e pôr em todas (uma emenda aqui, então três pedaços antes).
  await ev(() => window.__diretor.playback.seek(4));
  await page.keyboard.press('Control+d');
  await page.waitForTimeout(60);
  const seams = await ev(() => {
    const vs = window.__diretor.session.project.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start);
    return vs.map((c) => c.id);
  });
  await ev((a) => window.__diretor.session.dispatch([{ op: 'setTransition', clipId: a, type: 'dissolve', duration: 0.4 }], 'Transição'), seams[0]);
  await ev((a) => {
    window.__diretor.session.setSelection({ clipIds: [a] });
  }, seams[0]);
  await page.click('[data-testid=open-transition]');
  await page.click('[data-testid=tr-all]');
  await page.waitForTimeout(80);
  const withTr = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'video' && c.transitionOut?.type === 'dissolve').length);
  check('Pôr em todas as emendas leva a transição para todas', withTr === 2, `com transição: ${withTr}`);
  await ev(() => window.__diretor.session.undo());
  await ev(() => window.__diretor.session.undo());

  // Buraco na faixa Vídeo: aparece em vermelho; um clique só leva a agulha e dois cliques fecham (o resto anda para trás).
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { start: 4.5 } }], 'Mover'), seams[2]);
  const gapShown = await page.waitForSelector('[data-testid=gap-mark]', { timeout: 3_000 }).then(() => true).catch(() => false);
  await page.click('[data-testid=gap-mark]');
  await page.waitForTimeout(80);
  const oneClickGap = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id)?.start, seams[2]);
  await page.dblclick('[data-testid=gap-mark]');
  await page.waitForTimeout(120);
  const afterGap = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id)?.start, seams[2]);
  const gapGone = await ev(() => !document.querySelector('[data-testid=gap-mark]'));
  const gapAt = await ev(() => window.__diretor.playback.get().time);
  check(
    'buraco na faixa Vídeo aparece; um clique não fecha e dois cliques fecham (a agulha vai para a emenda)',
    gapShown && oneClickGap === 4.5 && Math.abs(afterGap - 4) < 0.002 && gapGone && Math.abs(gapAt - 4) < 0.05,
    JSON.stringify({ gapShown, oneClickGap, afterGap, gapGone, gapAt }),
  );

  // Som entrando arrastando a bolinha do clipe escolhido. A régua não fica presa no alto da linha do tempo: volta a
  // rolagem para o começo (as faixas de efeitos que aparecem e somem com as galerias deixam a linha do tempo rolada).
  await ev(() => {
    const body = document.querySelector('.tl-body');
    if (body) body.scrollTop = 0;
  });
  await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), seams[0]);
  await page.waitForTimeout(60);
  const knob = await page.locator(`[data-clip="${seams[0]}"] [data-testid=fade-in-knob]`).boundingBox();
  const blk = await page.locator(`[data-clip="${seams[0]}"]`).boundingBox();
  const pps0 = blk.width / 2;
  // Um clique na bolinha, sem arrastar, leva a agulha para lá (como no resto do clipe) e não mexe no som.
  {
    const kx = knob.x + knob.width / 2;
    const rul = await page.locator('.ruler').boundingBox();
    await page.mouse.click(kx, rul.y + 10);
    const expected = await ev(() => window.__diretor.playback.get().time);
    await ev(() => window.__diretor.playback.seek(0));
    await page.mouse.click(kx, knob.y + knob.height / 2);
    await page.waitForTimeout(60);
    const got = await ev(() => window.__diretor.playback.get().time);
    const still = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id)?.fadeIn, seams[0]);
    check('um clique na bolinha do som leva a agulha, sem mudar o som entrando', expected > 0 && Math.abs(got - expected) < 0.04 && still === 0, JSON.stringify({ expected, got, fadeIn: still }));
    await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), seams[0]);
  }
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(knob.x + knob.width / 2 + pps0 * 0.5, knob.y + knob.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  const fadeIn = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id)?.fadeIn, seams[0]);
  check('arrastar a bolinha do clipe põe o som entrando', fadeIn > 0.2 && fadeIn < 0.8, `fadeIn ${fadeIn}`);

  // Legenda dividida com Ctrl+D parte o texto.
  await ev(() => {
    const d = window.__diretor;
    d.session.dispatch([{ op: 'addClip', clip: { kind: 'caption', id: 'cap_div', text: 'um dois tres quatro', start: 0, duration: 4 } }], 'Legenda');
    d.session.setSelection({ clipIds: ['cap_div'] });
    d.playback.seek(2);
  });
  await ev(() => document.activeElement?.blur());
  await page.keyboard.press('Control+d');
  await page.waitForTimeout(60);
  const capTexts = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'caption').sort((a, b) => a.start - b.start).map((c) => c.text));
  check('Ctrl+D numa legenda parte também o texto', JSON.stringify(capTexts) === JSON.stringify(['um dois', 'tres quatro']), JSON.stringify(capTexts));
  // O som do vídeo aparece dentro do próprio clipe (sem faixa de áudio a mais por vídeo); a faixa Legendas não repete a onda.
  // Ele é desenhado em barrinhas em pé no chão do clipe: cada coluna com tinta começa embaixo e não tem buraco no meio.
  const audioWave = await page.waitForSelector('.lane[data-lane=video] .clip.video [data-testid=audio-wave] canvas', { timeout: 10_000 }).then(() => true).catch(() => false);
  const capLaneCanvas = await ev(() => document.querySelectorAll('.lane[data-lane=captions] canvas').length);
  const noVoiceLane = await ev(() => !document.querySelector('.lane[data-lane=voice]') && !document.querySelector('.lane[data-lane=wave]'));
  const soundBars = await ev(() => {
    const cv = document.querySelector('.lane[data-lane=video] .clip.video [data-testid=audio-wave] canvas');
    if (!cv) return null;
    const { width: W, height: H } = cv;
    const d = cv.getContext('2d').getImageData(0, 0, W, H).data;
    const lit = (x, y) => d[(y * W + x) * 4 + 3] > 0;
    let bars = 0;
    let gaps = 0;
    let floating = 0;
    let tall = 0;
    let prev = false;
    for (let x = 0; x < W; x++) {
      let hole = false;
      let h = 0;
      for (let y = H - 1; y >= 0; y--) {
        if (!lit(x, y)) hole = true;
        else if (hole) floating++;
        else h++;
      }
      if (h > H / 2) tall++;
      const on = lit(x, H - 1);
      if (on && !prev) bars++;
      if (!on && prev) gaps++;
      prev = on;
    }
    return { W, H, bars, gaps, floating, tall };
  });
  check(
    'o som do vídeo aparece dentro do clipe, em barrinhas em pé no chão (sem faixa Áudio a mais antes de separar), sem a onda repetida na faixa Legendas',
    audioWave && capLaneCanvas === 0 && noVoiceLane && soundBars && soundBars.bars >= 10 && soundBars.gaps >= soundBars.bars - 1 && soundBars.floating === 0 && soundBars.tall > 0,
    `onda no clipe ${audioWave}, barrinhas ${JSON.stringify(soundBars)}, desenhos na faixa Legendas ${capLaneCanvas}, sem faixa extra ${noVoiceLane}`,
  );

  // Exportar só o trecho marcado: a chave aparece com as marcas e a duração estimada vira a do trecho.
  await ev(() => {
    window.__diretor.session.setSelection({ clipIds: [] });
    window.__diretor.playback.seek(1);
  });
  await page.keyboard.press('i');
  await ev(() => window.__diretor.playback.seek(3));
  await page.keyboard.press('o');
  await ev(() => window.__diretor.pages.set('exportar'));
  await page.waitForSelector('[data-testid=export-range]');
  await page.click('[data-testid=export-range]');
  await page.waitForTimeout(80);
  const summary = await ev(() => document.querySelector('[data-testid=export-summary]')?.textContent ?? '');
  check('exportar só o trecho marcado: a duração passa a ser a do trecho', /0:02/.test(summary), summary);
  await page.click('[data-testid=export-range]');
  await ev(() => window.__diretor.pages.set('editar'));
  await page.keyboard.press('Escape');
  await ev(() => {
    window.__diretor.session.dirty = false;
  });
}

// ---------- Fontes e modelos de legenda (tela Editar): fontes embutidas, galeria, Em todas, prévia × MP4 e placa ----------
{
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 1280, height: 720, fps: 30 };
  d.session.load(p, null);
  d.pages.set('editar');
  d.playback.seek(0);
});
await ev((f) => window.__diretor.importPaths([f]), src);
await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
const FONT_FAMILIES = ['Inter', 'Montserrat', 'Poppins', 'Bebas Neue', 'Anton', 'Oswald', 'Archivo Black', 'Playfair Display', 'Pacifico', 'Permanent Marker', 'Roboto Mono'];
const fontInfo = await ev(async (fams) => {
  await window.__diretor.previewSettled();
  const c = document.createElement('canvas').getContext('2d');
  // Com a fonte carregada, o fim da lista (monospace ou serif) não muda a largura; sem ela, muda.
  const w = (f, tail) => {
    c.font = `400 80px "${f}", ${tail}`;
    return Math.round(c.measureText('Ação Hamburg').width);
  };
  const widths = fams.map((f) => w(f, 'monospace'));
  return { n: document.fonts.size, missing: fams.filter((f) => !document.fonts.check(`400 40px "${f}"`) || w(f, 'monospace') !== w(f, 'serif')), widths };
}, FONT_FAMILIES);
check(
  'as 11 fontes embutidas carregam (53 arquivos, com os acentos) e o canvas desenha com cada uma',
  fontInfo.n >= 53 && !fontInfo.missing.length && new Set(fontInfo.widths).size === FONT_FAMILIES.length,
  JSON.stringify(fontInfo),
);
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([
    { op: 'addClip', clip: { kind: 'caption', id: 'cap_k1', text: 'Esse truque muda tudo', start: 0, duration: 3 } },
    { op: 'addClip', clip: { kind: 'caption', id: 'cap_k2', text: 'Fica até o final', start: 3, duration: 3 } },
  ]);
  s.setSelection({ clipIds: ['cap_k1'] });
  window.__diretor.playback.seek(1);
});
await page.waitForSelector('[data-testid=caption-gallery]');
const tiles = await ev(() => [...document.querySelectorAll('[data-testid^=caption-tpl-]')].map((b) => b.dataset.testid.replace('caption-tpl-', '')));
await page.click('[data-testid=caption-tpl-karaoke]');
const capStyle = (id) => ev((x) => {
  const c = window.__diretor.session.project.clips.find((k) => k.id === x);
  return { preset: c.preset, font: c.style.fontFamily, accent: c.style.accent, caps: c.style.caps, emphasis: c.emphasis ?? null, emoji: c.emoji ?? null, stroke: c.style.stroke };
}, id);
const k1 = await capStyle('cap_k1');
const k2before = await capStyle('cap_k2');
check(
  'galeria de modelos de legenda: um clique no Karaokê troca o visual (fonte, contorno, destaque) só da escolhida',
  JSON.stringify(tiles) === JSON.stringify(['padrao', 'caixa', 'destaque', 'contorno', 'palavra', 'karaoke', 'emoji', 'all']) && k1.preset === 'karaoke' && k1.font === 'Poppins' && k1.caps && !!k1.stroke && k2before.preset === 'caixa',
  JSON.stringify({ tiles, k1, k2before }),
);
await page.click('[data-testid=caption-tpl-all]');
const allK = [await capStyle('cap_k1'), await capStyle('cap_k2')];
await keyAt('Control+z');
const undoneAll = [await capStyle('cap_k1'), await capStyle('cap_k2')];
await page.click('[data-testid=caption-tpl-all]');
check(
  '"Em todas" leva o modelo para todas as legendas num passo só (Ctrl+Z volta só esse passo)',
  allK.every((c) => c.preset === 'karaoke' && c.font === 'Poppins') && undoneAll[0].preset === 'karaoke' && undoneAll[1].preset === 'caixa',
  JSON.stringify({ allK, undoneAll }),
);
// Palavra destacada: a mais longa já vem destacada; clicar numa palavra junta ela ao destaque.
await ev(() => {
  window.__diretor.session.setSelection({ clipIds: ['cap_k2'] });
  window.__diretor.playback.seek(4);
});
await page.click('[data-testid=caption-tpl-palavra]');
const chipsOn = await ev(() => [...document.querySelectorAll('[data-testid=word-chips] .chip-btn')].map((b) => [b.textContent, b.classList.contains('on')]));
await page.click('[data-testid=word-0]');
await settled();
const k2palavra = await capStyle('cap_k2');
check(
  'modelo Palavra: as palavras viram botões, a mais longa vem destacada e um clique destaca outra',
  JSON.stringify(chipsOn) === JSON.stringify([['FICA', false], ['ATÉ', false], ['O', false], ['FINAL', true]]) && JSON.stringify(k2palavra.emphasis) === JSON.stringify([0, 3]) && k2palavra.accent === '#ffd400',
  JSON.stringify({ chipsOn, k2palavra }),
);
await ev(() => document.querySelector('[data-testid=caption-gallery]')?.scrollIntoView({ block: 'start' }));
await shot('modelos-1-palavra');
// Título na fonte escolhida pelo seletor (cada nome escrito na própria fonte), com contorno.
await ev(() => {
  const s = window.__diretor.session;
  s.dispatch([
    { op: 'addClip', clip: { kind: 'title', id: 'ttl_font', text: 'Texto novo', start: 0, duration: 6, style: { fontSize: 110 } } },
    { op: 'setProperty', clipId: 'ttl_font', prop: 'y', value: -130 },
  ]);
  s.setSelection({ clipIds: ['ttl_font'] });
});
await page.click('[data-testid=font-picker]');
const listFonts = await ev(() => [...document.querySelectorAll('[data-testid=font-list] .font-item')].map((b) => [b.textContent, getComputedStyle(b).fontFamily.replace(/"/g, '')]));
await shot('modelos-2-fontes');
await page.click('[data-testid=font-Bebas-Neue]');
await page.click('[data-testid=style-more]');
await page.click('[data-testid=text-stroke]');
await page.click('[data-testid=text-caps]');
const tf = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'ttl_font').style);
check(
  'seletor de fonte: cada nome na própria fonte; escolher a Bebas Neue leva o peso para o que ela tem (400), com contorno e caixa alta',
  listFonts.length === 11 && listFonts.every(([n, f]) => f.startsWith(n)) && tf.fontFamily === 'Bebas Neue' && tf.fontWeight === 400 && tf.stroke === '#000000' && tf.strokeWidth > 0 && tf.caps === true,
  JSON.stringify({ listFonts: listFonts.length, tf }),
);
// Emoji na segunda legenda (um que combina com o texto, ou ✨).
await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'cap_k2', set: { preset: 'emoji', emoji: '🔥' } }]));
// Prévia × MP4: o karaokê (palavra da vez em vários instantes), o emoji e o título na Bebas Neue com contorno.
const tplMp4 = join(out, 'modelos.mp4');
const tplFrom = results.length;
const tplExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), tplMp4);
check('exporta o MP4 com os modelos de legenda e a fonte embutida', tplExp.ok, tplExp.error ?? '');
for (const f of [6, 30, 55, 80, 120]) {
  await ev((tt) => window.__diretor.playback.seek(tt), f / 30);
  await settled();
  const prevPng = join(out, `modelos-previa-q${f}.png`);
  writeFileSync(prevPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
  const expPng = join(out, `modelos-export-q${f}.png`);
  frameOf(tplMp4, f, expPng);
  // A faixa de baixo (legenda) e a do título, de perto.
  const capDb = psnr(prevPng, expPng, '900:200:190:500');
  const ttlDb = psnr(prevPng, expPng, '900:200:190:120');
  const word = await ev((tt) => {
    const c = window.__diretor.session.project.clips.find((k) => k.start <= tt && tt < k.start + k.duration && k.kind === 'caption');
    return c ? `${c.preset}` : '';
  }, f / 30);
  check(`modelos, quadro ${f} (${word}): a legenda e o título da prévia saem iguais no MP4`, capDb > 30 && ttlDb > 30, `legenda ${capDb.toFixed(1)} dB · título ${ttlDb.toFixed(1)} dB`);
}
// O karaokê anda: a caixa roxa da palavra da vez sai da primeira palavra e chega na última.
const boxAt = async (tt) => {
  await ev((x) => window.__diretor.playback.seek(x), tt);
  await settled();
  return ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = c.width;
    t.height = c.height;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0);
    const y0 = Math.round(c.height * 0.78);
    const d = g.getImageData(0, y0, c.width, Math.round(c.height * 0.14)).data;
    let n = 0;
    let sx = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - 124) < 22 && Math.abs(d[i + 1] - 58) < 22 && Math.abs(d[i + 2] - 237) < 22) {
        n++;
        sx += (i / 4) % c.width;
      }
    }
    return { n, x: n ? Math.round(sx / n) : -1 };
  });
};
const kA = await boxAt(0.2);
const kB = await boxAt(2.7);
check('karaokê: a caixa da palavra da vez anda da primeira palavra até a última', kA.n > 400 && kB.n > 400 && kB.x - kA.x > 150, JSON.stringify({ kA, kB }));
// Tocando, a placa de vídeo desenha a mesma legenda (karaokê e emoji) que o canvas comum.
for (const tt of [1.6, 4.2]) {
  await ev((x) => window.__diretor.playback.seek(x), tt);
  await settled();
  const gc = await ev(() => window.__diretor.compareCompositors(0.5));
  if (!gc) {
    skip('placa de vídeo com os modelos de legenda', 'sem WebGL neste sistema');
    break;
  }
  const glPng = join(out, `modelos-placa-${tt}.png`);
  const cpuPng = join(out, `modelos-canvas-${tt}.png`);
  writeFileSync(glPng, Buffer.from(gc.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(gc.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  check(`placa de vídeo em ${tt} s: a mesma legenda (${tt < 3 ? 'karaokê' : 'emoji'}) e o mesmo título do canvas comum`, db > 33, `${db.toFixed(1)} dB · ${gc.gpu}`);
}
await ev(() => window.__diretor.session.setSelection({ clipIds: ['cap_k1'] }));
await ev(() => window.__diretor.playback.seek(1.6));
await settled();
await ev(() => document.querySelector('[data-testid=caption-gallery]')?.scrollIntoView({ block: 'start' }));
await shot('modelos-3-karaoke');
await ev(() => {
  window.__diretor.session.dirty = false;
});
dropIfOk(tplMp4, results.slice(tplFrom).every((r) => r.ok));
}

// ---------- Fontes do usuário (Documentos/Diretor/Fontes): + Adicionar fonte, prévia, MP4 e texto 3D ----------
{
// Uma fonte de teste feita aqui (licença nenhuma a respeitar): cada letra é um bloco largo, fácil de reconhecer.
const opentype = require('opentype.js');
const block = () => {
  const p = new opentype.Path();
  p.moveTo(60, 0);
  p.lineTo(940, 0);
  p.lineTo(940, 700);
  p.lineTo(60, 700);
  p.close();
  return p;
};
const glyphs = [new opentype.Glyph({ name: '.notdef', advanceWidth: 600, path: new opentype.Path() }), new opentype.Glyph({ name: 'space', unicode: 32, advanceWidth: 400, path: new opentype.Path() })];
for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZÃÇÉÕ') glyphs.push(new opentype.Glyph({ name: `u${ch.codePointAt(0).toString(16)}`, unicode: ch.codePointAt(0), advanceWidth: 1000, path: block() }));
const testFont = new opentype.Font({ familyName: 'Fonte Teste Diretor', styleName: 'Regular', unitsPerEm: 1000, ascender: 800, descender: -200, weightClass: 900, glyphs });
const baixada = join(out, 'fonte baixada');
mkdirSync(baixada, { recursive: true });
const fontFile = join(baixada, 'Fonte Teste Diretor.otf');
writeFileSync(fontFile, Buffer.from(testFont.toArrayBuffer()));
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 1280, height: 720, fps: 30 };
  d.session.load(p, null);
  d.pages.set('editar');
  d.session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'ttl_user', text: 'MISSÃO GTA', start: 0, duration: 2, style: { fontSize: 110 } } }]);
  d.session.setSelection({ clipIds: ['ttl_user'] });
  d.playback.seek(0.5);
});
await page.waitForSelector('[data-testid=font-picker]');
await app.evaluate(({ dialog }, file) => {
  const open = dialog.showOpenDialog;
  dialog.showOpenDialog = async () => {
    dialog.showOpenDialog = open;
    return { canceled: false, filePaths: [file] };
  };
}, fontFile);
await page.click('[data-testid=font-picker]');
await page.click('[data-testid=font-add]');
await page.waitForFunction(() => window.__diretor.session.project.clips.find((c) => c.id === 'ttl_user')?.style.fontFamily === 'Fonte Teste Diretor', null, { timeout: 10000 }).catch(() => undefined);
const userStyle = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'ttl_user').style);
const copied = existsSync(join(appEnv.DIRETOR_FONTS_DIR, 'Fonte Teste Diretor.otf'));
await page.click('[data-testid=font-picker]');
await page.waitForSelector('[data-testid=font-list]');
const userList = await ev(() => {
  const g = document.createElement('canvas').getContext('2d');
  // Com a fonte carregada, a reserva do fim (monospace ou serif) não muda a largura: 6 blocos de 80 px.
  const w = (tail) => {
    g.font = `900 80px "Fonte Teste Diretor", ${tail}`;
    return Math.round(g.measureText('MISSAO').width);
  };
  return {
    groups: [...document.querySelectorAll('[data-testid=font-list] .font-group')].map((x) => x.textContent),
    first: document.querySelector('[data-testid=font-list] .font-item')?.textContent,
    n: document.querySelectorAll('[data-testid=font-list] .font-item').length,
    widths: [w('monospace'), w('serif')],
  };
});
await shot('fonte-usuario-1-suas-fontes');
await page.keyboard.press('Escape');
check(
  '+ Adicionar fonte: copia para a pasta Fontes, a fonte entra em "Suas fontes" (no começo da lista) e já vai para o texto escolhido, no peso que ela tem',
  copied && userStyle.fontFamily === 'Fonte Teste Diretor' && userStyle.fontWeight === 900 && userList.first === 'Fonte Teste Diretor' && userList.n === 12 && userList.groups[0] === 'Suas fontes' && userList.widths.every((x) => Math.abs(x - 480) <= 2),
  JSON.stringify({ copied, userStyle, userList }),
);
// Prévia × MP4 com a fonte do usuário.
await settled();
const ufPrev = join(out, 'fonte-usuario-previa.png');
writeFileSync(ufPrev, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
const ufMp4 = join(out, 'fonte-usuario.mp4');
const ufExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), ufMp4);
let ufDb = 0;
if (ufExp.ok) {
  const ufPng = join(out, 'fonte-usuario-export.png');
  frameOf(ufMp4, 15, ufPng);
  ufDb = psnr(ufPrev, ufPng);
}
check('fonte do usuário: o título sai no MP4 igual à prévia', ufExp.ok && ufDb > 30, `${ufExp.error ?? ''} ${ufDb.toFixed(1)} dB`);
// Texto 3D com volume na fonte do usuário: os blocos largos dela (o texto 3D lê o mesmo arquivo), não a Inter de reserva.
const inkWidth = () =>
  ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = c.width;
    t.height = c.height;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width;
    let x1 = -1;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] + d[i + 1] + d[i + 2] > 120) {
        const x = (i / 4) % c.width;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }
    return x1 >= x0 ? (x1 - x0 + 1) / c.width : 0;
  });
const flatW = await inkWidth();
await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'ttl_user', set: { threeD: true, solid: { depth: 30 } } }]));
await ev(() => window.__diretor.playback.seek(0.6));
await settled();
await page.waitForTimeout(300);
await settled();
const solidW = await inkWidth();
await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'ttl_user', set: { style: { fontFamily: 'Inter', fontWeight: 900 } } }]));
await ev(() => window.__diretor.playback.seek(0.5));
await settled();
await page.waitForTimeout(300);
await settled();
const interW = await inkWidth();
check(
  'texto 3D com volume na fonte do usuário: mesma largura do texto plano nela, bem mais largo que na Inter',
  flatW > 0.6 && Math.abs(solidW - flatW) < 0.12 && solidW - interW > 0.15,
  JSON.stringify({ flatW, solidW, interW }),
);
await ev(() => {
  window.__diretor.session.dirty = false;
});
dropIfOk(ufMp4, results.slice(-3).every((r) => r.ok));
}

// ---------- Modelos de título (tela Editar): galeria no botão Título e na tecla T, nome e cargo, contador, Claude ----------
{
const ttlBg = join(out, 'fundo dos títulos.mp4');
execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x22303f:size=1280x720:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=6', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', ttlBg]);
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = [];
  p.media = [];
  p.luts = [];
  p.settings = { width: 1280, height: 720, fps: 30 };
  d.session.load(p, null);
  d.pages.set('editar');
  d.playback.seek(0);
});
await ev((f) => window.__diretor.importPaths([f]), ttlBg);
await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
// Adicionar › Títulos abre a galeria; cada quadrinho é desenhado e se mexe.
await keyAt('Escape', 0.5);
await openAdd('titulos');
await page.waitForSelector('[data-testid=title-gallery]');
await page.waitForTimeout(700);
const tileSample = () =>
  ev(() =>
    [...document.querySelectorAll('[data-testid^=title-tpl-] canvas')].map((c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] * 3 + d[i + 2] * 7;
      return sum;
    }),
  );
const tileIds = await ev(() => [...document.querySelectorAll('[data-testid^=title-tpl-]')].map((b) => b.dataset.testid.replace('title-tpl-', '')));
const sumA = await tileSample();
await page.waitForTimeout(450);
const sumB = await tileSample();
await shot('titulos-1-galeria');
await keyAt('Escape');
const closedByEsc = await ev(() => !document.querySelector('[data-testid=title-gallery]'));
await keyAt('t');
const openByT = await ev(() => !!document.querySelector('[data-testid=title-gallery]'));
await keyAt('t');
const closedByT = await ev(() => !document.querySelector('[data-testid=title-gallery]'));
check(
  'galeria de títulos: Adicionar abre Texto e os 9 modelos se mexendo; T abre e fecha, Esc fecha',
  JSON.stringify(tileIds) === JSON.stringify(['texto', 'chamada', 'nomeCargo', 'contador', 'etiqueta', 'inscrevase', 'faixa', 'palavras', 'letreiro', 'logoGta']) &&
    sumA.every((x) => x > 0) &&
    sumA.filter((x, i) => x !== sumB[i]).length >= 4 &&
    closedByEsc &&
    openByT &&
    closedByT,
  JSON.stringify({ tileIds, mexeram: sumA.filter((x, i) => x !== sumB[i]).length, closedByEsc, openByT, closedByT }),
);
// Um clique em Nome e cargo: as duas camadas na agulha, o nome escolhido; um Ctrl+Z tira tudo e Ctrl+Y volta.
await keyAt('Escape', 0.5);
await openAdd('titulos');
await page.click('[data-testid=title-tpl-nomeCargo]');
const ncInfo = await ev(() => {
  const s = window.__diretor.session;
  const t = s.project.clips.filter((c) => c.kind === 'title');
  return { titles: t.map((c) => [c.text, c.start, c.anchor ?? null, c.mask?.shape ?? null]), sel: s.selection.clipIds, main: t[0]?.id, open: !!document.querySelector('[data-testid=title-gallery]') };
});
await keyAt('Control+z');
const ncUndone = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'title').length);
await keyAt('Control+y');
const ncRedone = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'title').length);
check(
  'um clique em Nome e cargo põe o nome e o cargo na agulha (o nome escolhido) e um Ctrl+Z tira tudo',
  JSON.stringify(ncInfo.titles) === JSON.stringify([['Seu Nome', 0.5, 'left', 'rect'], ['Seu cargo', 0.5, 'left', 'rect']]) &&
    JSON.stringify(ncInfo.sel) === JSON.stringify([ncInfo.main]) &&
    !ncInfo.open &&
    ncUndone === 0 &&
    ncRedone === 2,
  JSON.stringify({ ...ncInfo, ncUndone, ncRedone }),
);
// O nome cresce para a direita: a borda esquerda da caixa azul fica no lugar quando o texto muda.
const plateLeft = async () => {
  await settled();
  return ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = c.width;
    t.height = c.height;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let minX = Infinity;
    let maxX = -1;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - 31) < 25 && Math.abs(d[i + 1] - 111) < 25 && Math.abs(d[i + 2] - 235) < 25) {
        const x = (i / 4) % c.width;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      }
    }
    return { minX: minX / c.width, maxX: maxX / c.width };
  });
};
await ev((id) => {
  window.__diretor.session.setSelection({ clipIds: [id] });
  window.__diretor.playback.seek(2);
}, ncInfo.main);
const before = await plateLeft();
await page.fill('[data-testid=clip-text]', 'Bruno Teste da Silva');
await ev(() => document.activeElement?.blur());
const after = await plateLeft();
check(
  'nome e cargo: um nome maior cresce para a direita, a caixa continua começando no mesmo lugar',
  before.minX < 0.15 && Math.abs(after.minX - before.minX) < 0.004 && after.maxX - before.maxX > 0.05,
  JSON.stringify({ before, after }),
);
await page.waitForTimeout(200);
await shot('titulos-2-nome-e-cargo');
// Contador: o número sobe na prévia e sai igual no MP4 no meio da contagem; a placa de vídeo desenha o mesmo.
await keyAt('Escape', 2.5);
await openAdd('titulos');
await page.click('[data-testid=title-tpl-contador]');
const ctId = await ev(() => window.__diretor.session.selection.clipIds[0]);
await page.fill('[data-testid=counter-to]', '25000');
await ev(() => document.activeElement?.blur());
const ctTo = await ev((id) => {
  const c = window.__diretor.session.project.clips.find((x) => x.id === id);
  return { kfs: c.props.count.keyframes.map((k) => k.v), counter: c.counter };
}, ctId);
check('contador: escolher a Até no painel muda o ponto final do número', JSON.stringify(ctTo.kfs) === JSON.stringify([0, 25000]) && ctTo.counter?.decimals === 0, JSON.stringify(ctTo));
const ctMp4 = join(out, 'titulos.mp4');
const ctFrom = results.length;
const ctExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), ctMp4);
check('exporta o MP4 com os modelos de título', ctExp.ok, ctExp.error ?? '');
const numRegion = '760:260:260:200';
const prevFrames = [];
for (const f of [84, 99, 114, 150]) {
  await ev((tt) => window.__diretor.playback.seek(tt), f / 30);
  await settled();
  const prevPng = join(out, `titulos-previa-q${f}.png`);
  writeFileSync(prevPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
  prevFrames.push(prevPng);
  const expPng = join(out, `titulos-export-q${f}.png`);
  frameOf(ctMp4, f, expPng);
  const numDb = psnr(prevPng, expPng, numRegion);
  const lowDb = psnr(prevPng, expPng, '600:200:40:440');
  check(`modelos de título, quadro ${f}: o contador e o nome e cargo da prévia saem iguais no MP4`, numDb > 30 && lowDb > 30, `número ${numDb.toFixed(1)} dB · nome e cargo ${lowDb.toFixed(1)} dB`);
}
// O número muda de um quadro para o outro enquanto sobe.
const climbing = psnr(prevFrames[0], prevFrames[1], numRegion);
check('o número sobe: a prévia muda no meio da contagem', climbing < 40, `${climbing.toFixed(1)} dB entre 2,8 s e 3,3 s`);
await ev(() => window.__diretor.playback.seek(3.3));
await settled();
const gcT = await ev(() => window.__diretor.compareCompositors(0.5));
if (!gcT) skip('placa de vídeo com o contador', 'sem WebGL neste sistema');
else {
  const glPng = join(out, 'titulos-placa.png');
  const cpuPng = join(out, 'titulos-canvas.png');
  writeFileSync(glPng, Buffer.from(gcT.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(gcT.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  check('placa de vídeo com o contador subindo: o mesmo número, nome e cargo do canvas comum', db > 33, `${db.toFixed(1)} dB · ${gcT.gpu}`);
}
await shot('titulos-3-contador');
dropIfOk(ctMp4, results.slice(ctFrom).every((r) => r.ok));
// O Claude usa os mesmos modelos, em rascunho: uma etiqueta NOVO e uma chamada, aceitas.
const ttlCtx = await tool('get_context');
const ttlProp = await tool('propose_edit', {
  requestId: 'e2e-titulos',
  baseRevision: ttlCtx.revision,
  title: 'Etiqueta e chamada',
  steps: [{ label: 'Títulos', ops: [{ op: 'addTemplate', template: 'etiqueta', at: 0, text: 'NOVO', id: 'tag_claude' }, { op: 'addTemplate', template: 'chamada', at: 3, text: 'Fique até o fim', accent: '#ffffff' }] }],
});
await page.waitForSelector('[data-testid=accept]', { timeout: 10_000 }).catch(() => null);
const ttlDraft = await ev(() => {
  const s = window.__diretor.session;
  return { saved: s.project.clips.filter((c) => c.kind === 'title').length, draft: s.view.clips.filter((c) => c.kind === 'title').map((c) => c.text) };
});
await page.click('[data-testid=accept]');
const ttlAccepted = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'title').map((c) => [c.id, c.text]));
check(
  'o Claude põe uma etiqueta e uma chamada pelos mesmos modelos, em rascunho, e aceitar grava as camadas comuns',
  ttlProp.status === 'active' && ttlDraft.saved === 4 && ttlDraft.draft.includes('NOVO') && ttlDraft.draft.includes('Fique até o fim') && ttlAccepted.some(([id]) => id === 'tag_claude') && ttlAccepted.length === 6,
  JSON.stringify({ status: ttlProp.status ?? ttlProp, ttlDraft, ttlAccepted }),
);
await ev(() => {
  window.__diretor.session.dirty = false;
});
}

// ---------- Logo GTA VI (galeria de títulos): degradê de 4 cores, Suavizar cores, contorno duplo, prévia × placa × MP4 ----------
{
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = p.clips.filter((c) => c.kind === 'video');
  d.session.load(p, null);
  d.pages.set('editar');
  d.playback.seek(0);
});
await keyAt('Escape', 0.2);
await openAdd('titulos');
await page.click('[data-testid=title-tpl-logoGta]');
const gtaId = await ev(() => window.__diretor.session.selection.clipIds[0]);
const gtaClip = await ev((id) => {
  const c = window.__diretor.session.project.clips.find((x) => x.id === id);
  return { text: c.text, style: c.style, fx: c.textFx };
}, gtaId);
check(
  'Logo GTA VI: um clique põe o "VI" com o degradê de 4 cores (Suavizar 82%), contorno fino claro e um grosso escuro por fora, subindo em curva letra a letra',
  gtaClip.text === 'VI' &&
    gtaClip.style.color === '#5b63ee' &&
    gtaClip.style.stroke === '#ffb347' &&
    gtaClip.style.stroke2 === '#2a0a3c' &&
    gtaClip.style.stroke2Width > gtaClip.style.strokeWidth &&
    gtaClip.fx?.in?.effect === 'letterCurve' &&
    gtaClip.fx?.look?.effect === 'gradient' &&
    JSON.stringify(gtaClip.fx.look.colors) === JSON.stringify(['#d43fd0', '#f0608e', '#ffad5e']) &&
    gtaClip.fx.look.soft === 82,
  JSON.stringify(gtaClip),
);
// Na prévia: o azul em cima, o laranja embaixo e o roxo escuro do contorno de fora em volta.
const near = (d, i, [r, g, b], tol) => Math.abs(d[i] - r) <= tol && Math.abs(d[i + 1] - g) <= tol && Math.abs(d[i + 2] - b) <= tol;
const gtaColors = async () => {
  await settled();
  return ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = c.width;
    t.height = c.height;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0);
    return { w: c.width, h: c.height, d: Array.from(g.getImageData(0, 0, c.width, c.height).data) };
  });
};
const colorStats = ({ w, d }) => {
  const acc = { blue: [0, 0], orange: [0, 0], outer: [0, 0] };
  for (let i = 0; i < d.length; i += 4) {
    const y = Math.floor(i / 4 / w);
    for (const [k, rgb, tol] of [
      ['blue', [0x5b, 0x63, 0xee], 30],
      ['orange', [0xff, 0xad, 0x5e], 30],
      ['outer', [0x2a, 0x0a, 0x3c], 16],
    ]) {
      if (near(d, i, rgb, tol)) {
        acc[k][0]++;
        acc[k][1] += y;
      }
    }
  }
  // Pixels de uma das 4 cores puras: com Suavizar 0% (faixas) são muitos mais que na mistura.
  let pure = 0;
  for (let i = 0; i < d.length; i += 4) if ([[0x5b, 0x63, 0xee], [0xd4, 0x3f, 0xd0], [0xf0, 0x60, 0x8e], [0xff, 0xad, 0x5e]].some((rgb) => near(d, i, rgb, 6))) pure++;
  return { ...Object.fromEntries(Object.entries(acc).map(([k, [n, sy]]) => [k, { n, y: n ? Math.round(sy / n) : -1 }])), pure };
};
await ev(() => window.__diretor.playback.seek(2));
const gtaPrev = colorStats(await gtaColors());
check(
  'Logo GTA VI na prévia: azul em cima, laranja embaixo e o contorno roxo escuro em volta',
  gtaPrev.blue.n > 200 && gtaPrev.orange.n > 200 && gtaPrev.outer.n > 200 && gtaPrev.blue.y < gtaPrev.orange.y,
  JSON.stringify(gtaPrev),
);
// O painel: Contorno de fora em Mais, e no Estilo as cores do degradê (+ Cor, ×) e o Suavizar cores.
await page.click('[data-testid=style-more]');
await page.waitForSelector('[data-testid=text-stroke2]');
const stroke2Btn = await ev(() => document.querySelector('[data-testid=text-stroke2]').textContent);
await page.click('[data-testid=text-fx-tab-look]');
await page.waitForSelector('[data-testid=text-fx-gradient]');
const gradUi = async () =>
  ev((id) => {
    const look = window.__diretor.session.project.clips.find((x) => x.id === id).textFx?.look;
    return { colors: look?.colors ?? null, soft: look?.soft ?? 100, slots: document.querySelectorAll('[data-testid=text-fx-gradient] input[type=color], [data-testid=text-fx-gradient] .color-field').length, softShown: document.querySelector('[data-testid=text-fx-soft]')?.value };
  }, gtaId);
const g0 = await gradUi();
await page.click('[data-testid=text-fx-color-add]');
const g1 = await gradUi();
await page.click('[data-testid=text-fx-color-remove-3]');
const g2 = await gradUi();
await page.fill('[data-testid=text-fx-soft]', '0');
await page.press('[data-testid=text-fx-soft]', 'Enter');
await ev(() => document.activeElement?.blur());
const g3 = await gradUi();
const gtaHard = colorStats(await gtaColors());
await keyAt('Control+z');
const g4 = await gradUi();
check(
  'painel do logo: "Contorno de fora: Com"; + Cor põe a 4ª cor de baixo, × tira, Suavizar cores 0% faz faixas e Ctrl+Z volta para 82%',
  stroke2Btn === 'Com' &&
    g0.colors.length === 3 &&
    g0.softShown === '82' &&
    g1.colors.length === 4 &&
    g2.colors.length === 3 &&
    g3.soft === 0 &&
    gtaHard.pure > gtaPrev.pure * 1.5 &&
    g4.soft === 82,
  JSON.stringify({ stroke2Btn, g0, g1, g2, g3, g4, faixas: gtaHard.pure, misturado: gtaPrev.pure }),
);
await ev(() => document.querySelector('[data-testid=text-fx-soft]')?.scrollIntoView({ block: 'end' }));
await page.waitForTimeout(200);
await shot('titulos-4-logo-gta-vi');
// Subir em curva (a entrada do logo): altura, lado, tempo, ordem e os jeitos no painel, cada um editável.
await page.click('[data-testid=text-fx-tab-in]');
await page.waitForSelector('[data-testid=text-fx-curve]');
const curveOf = () => ev((id) => window.__diretor.session.project.clips.find((x) => x.id === id).textFx?.in, gtaId);
const speedHidden = await ev(() => document.querySelector('.text-fx .anim-speed')?.hidden === true);
const riseShown = await ev(() => document.querySelector('[data-testid=text-fx-curve-rise]')?.value);
await page.fill('[data-testid=text-fx-curve-rise]', '95');
await page.press('[data-testid=text-fx-curve-rise]', 'Enter');
await page.fill('[data-testid=text-fx-curve-side]', '28');
await page.press('[data-testid=text-fx-curve-side]', 'Enter');
await page.fill('[data-testid=text-fx-curve-each]', '0.6');
await page.press('[data-testid=text-fx-curve-each]', 'Enter');
await page.fill('[data-testid=text-fx-curve-blur]', '20');
await page.press('[data-testid=text-fx-curve-blur]', 'Enter');
await ev(() => document.activeElement?.blur());
await page.selectOption('[data-testid=text-fx-curve-order]', 'middle');
await page.click('[data-testid=text-fx-curve-overshoot]');
const curveSet = await curveOf();
// No meio da entrada as letras ainda estão embaixo do lugar (o pé do logo mais baixo que parado).
const lowest = async (t) => {
  await ev((x) => window.__diretor.playback.seek(x), t);
  // A altura média do que não é o fundo (a letra surgindo mistura a cor com ele: não dá para procurar a cor exata).
  const { w, d } = await gtaColors();
  let n = 0;
  let sy = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i] - 0x22) + Math.abs(d[i + 1] - 0x30) + Math.abs(d[i + 2] - 0x3f) > 60) {
      n++;
      sy += Math.floor(i / 4 / w);
    }
  }
  return n ? Math.round(sy / n) : -1;
};
const gtaStart = await ev((id) => window.__diretor.session.project.clips.find((x) => x.id === id).start, gtaId);
const restY = await lowest(2);
const midY = await lowest(gtaStart + 0.1);
check(
  'Subir em curva no painel: Altura, De lado, Cada letra, Desfoque, Ordem e Passar do ponto mudam a entrada; no meio dela as letras ainda estão mais embaixo',
  speedHidden &&
    Number(riseShown) > 0 &&
    curveSet?.effect === 'letterCurve' &&
    curveSet.rise === 95 &&
    curveSet.side === 28 &&
    curveSet.each === 0.6 &&
    curveSet.blur === 20 &&
    curveSet.order === 'middle' &&
    curveSet.overshoot === true &&
    curveSet.duration === undefined &&
    midY > restY + 5,
  JSON.stringify({ speedHidden, riseShown, curveSet, gtaStart, restY, midY }),
);
await ev((t) => window.__diretor.playback.seek(t), gtaStart + 0.1);
await settled();
await ev(() => document.querySelector('[data-testid=text-fx-curve]')?.scrollIntoView({ block: 'end' }));
await page.waitForTimeout(200);
await shot('titulos-5-subir-em-curva');
await ev(() => window.__diretor.playback.seek(2));
// A placa de vídeo e o MP4 desenham o mesmo logo (no meio da subida e parado).
const gcG = await ev(() => window.__diretor.compareCompositors(0.5));
if (!gcG) skip('placa de vídeo com o logo GTA VI', 'sem WebGL neste sistema');
else {
  const glPng = join(out, 'logo-gta-placa.png');
  const cpuPng = join(out, 'logo-gta-canvas.png');
  writeFileSync(glPng, Buffer.from(gcG.gl.split(',')[1], 'base64'));
  writeFileSync(cpuPng, Buffer.from(gcG.cpu.split(',')[1], 'base64'));
  const db = psnr(glPng, cpuPng);
  check('placa de vídeo com o logo GTA VI: o mesmo degradê e os dois contornos do canvas comum', db > 30, `${db.toFixed(1)} dB · ${gcG.gpu}`);
}
const gtaMp4 = join(out, 'logo-gta.mp4');
const gtaFrom = results.length;
const gtaExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), gtaMp4);
check('exporta o MP4 com o logo GTA VI', gtaExp.ok, gtaExp.error ?? '');
if (gtaExp.ok) {
  for (const f of [15, 60]) {
    await ev((t) => window.__diretor.playback.seek(t), f / 30);
    await settled();
    const prevPng = join(out, `logo-gta-previa-q${f}.png`);
    writeFileSync(prevPng, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
    const expPng = join(out, `logo-gta-export-q${f}.png`);
    frameOf(gtaMp4, f, expPng);
    const db = psnr(prevPng, expPng, '400:400:440:160');
    check(`logo GTA VI, quadro ${f}: a prévia sai igual no MP4`, db > 28, `${db.toFixed(1)} dB`);
  }
}
dropIfOk(gtaMp4, results.slice(gtaFrom).every((r) => r.ok));
await ev(() => {
  window.__diretor.session.dirty = false;
});
}

// ---------- Legenda em títulos (botão direito na legenda): uma palavra por vez, no tempo dela, no mesmo lugar ----------
{
await ev(() => {
  const d = window.__diretor;
  const p = structuredClone(d.session.project);
  p.clips = p.clips.filter((c) => c.kind === 'video');
  d.session.load(p, null);
  d.session.dispatch([{ op: 'addClip', clip: { kind: 'caption', id: 'cap_tt', text: 'ONLY LOVE CAN SAVE US', start: 0.5, duration: 2.5, preset: 'contorno' } }], 'Legenda');
  d.session.setSelection({ clipIds: [] });
});
const whiteY = async (t) => {
  await ev((x) => window.__diretor.playback.seek(x), t);
  await settled();
  return ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t2 = document.createElement('canvas');
    t2.width = c.width;
    t2.height = c.height;
    const g = t2.getContext('2d');
    g.drawImage(c, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    let sy = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 225 && d[i + 1] > 225 && d[i + 2] > 225) {
        n++;
        sy += Math.floor(i / 4 / c.width);
      }
    }
    return { n, y: n ? sy / n / c.height : -1 };
  });
};
const capBefore = await whiteY(1.2);
await page.click('.lane[data-lane=captions] [data-clip="cap_tt"]', { button: 'right', position: { x: 20, y: 10 } });
await page.waitForSelector('[data-testid=clip-menu-caption-words]', { timeout: 5000 });
await page.click('[data-testid=clip-menu-caption-words]');
const ctInfo = await ev(() => {
  const s = window.__diretor.session;
  const ts = s.project.clips.filter((c) => c.kind === 'title').sort((a, b) => a.start - b.start);
  return { caps: s.project.clips.filter((c) => c.kind === 'caption').length, texts: ts.map((t) => t.text), sel: s.selection.clipIds.length, starts: ts.map((t) => t.start), ends: ts.map((t) => Math.round((t.start + t.duration) * 1000) / 1000) };
});
const capAfter = await whiteY(1.2);
await shot('legenda-em-titulos');
await keyAt('Control+z');
const ctUndo = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'caption' || c.kind === 'title').map((c) => c.kind));
check(
  'legenda em títulos: o botão direito → "Virar títulos" põe uma palavra por título, uma depois da outra, na mesma altura da tela; Ctrl+Z volta a legenda',
  ctInfo.caps === 0 &&
    JSON.stringify(ctInfo.texts) === JSON.stringify(['ONLY', 'LOVE', 'CAN', 'SAVE', 'US']) &&
    ctInfo.sel === 5 &&
    ctInfo.starts[0] === 0.5 &&
    ctInfo.ends[4] === 3 &&
    ctInfo.starts.slice(1).every((s, i) => s === ctInfo.ends[i]) &&
    capBefore.n > 100 &&
    capAfter.n > 30 &&
    capAfter.n < capBefore.n &&
    Math.abs(capAfter.y - capBefore.y) < 0.02 &&
    JSON.stringify(ctUndo) === JSON.stringify(['caption']),
  JSON.stringify({ ctInfo, capBefore, capAfter, ctUndo }),
);
await ev(() => {
  window.__diretor.session.dirty = false;
});
}

// ---------- Efeitos próprios: fundos prontos (cores, degradês, grids, animados) e efeitos de texto ----------
{
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths([f]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  // O vídeo menor, no meio: o fundo aparece em volta dele.
  await ev(() => {
    const s = window.__diretor.session;
    const v = s.project.clips[0];
    s.dispatch([{ op: 'setProperty', clipId: v.id, prop: 'scale', value: 0.55 }], 'Menor');
  });
  await keyAt('Escape', 0);
  // O carimbo do quadro (rAF) pode vir de antes de a galeria abrir (no Windows acontecia em boa parte das aberturas):
  // aqui ele vem sempre 200 ms antes, e os quadrinhos parados não podem sair pretos.
  await ev(() => {
    window.__rafReal = window.requestAnimationFrame;
    window.requestAnimationFrame = (cb) => window.__rafReal.call(window, (ts) => cb(ts - 200));
  });
  await openAdd('fundos');
  await page.waitForSelector('[data-testid=background-gallery]');
  const bgSample = () =>
    ev(() =>
      [...document.querySelectorAll('[data-testid=background-gallery] .anim-tile canvas')].map((c) => {
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] * 3 + d[i + 2] * 7;
          return sum;
        }),
    );
  const colorNow = await bgSample();
  await page.waitForTimeout(300);
  const colorTiles = await bgSample();
  await ev(() => {
    window.requestAnimationFrame = window.__rafReal;
  });
  check(
    'fundos prontos: as cores já abrem desenhadas e nenhuma fica preta (mesmo com o carimbo do quadro de antes de abrir)',
    colorNow.length >= 12 && colorNow.every((x) => x > 0) && colorTiles.every((x) => x > 0),
    JSON.stringify({ colorNow, colorTiles }),
  );
  await page.click('[data-testid=bg-tab-animados]');
  await page.waitForTimeout(400);
  const animA = await bgSample();
  await page.waitForTimeout(500);
  const animB = await bgSample();
  await page.click('[data-testid=bg-tab-grids]');
  await page.waitForTimeout(300);
  await shot('efeitos-1-galeria-de-fundos');
  const gridTiles = await bgSample();
  await page.click('[data-testid=bg-grid-azul]');
  const bgInfo = await ev(() => {
    const s = window.__diretor.session;
    const b = s.project.clips.find((c) => c.kind === 'shape');
    return { b: b && { id: b.id, behind: b.behind, start: b.start, duration: b.duration, w: b.shape.width, h: b.shape.height, pattern: b.shape.pattern?.type, name: b.name }, sel: s.selection.clipIds, open: !!document.querySelector('[data-testid=background-gallery]') };
  });
  check(
    'fundos prontos: o botão Fundo abre cores, degradês, grids e animados (os animados se mexem); um clique põe o grid atrás do vídeo, no quadro todo',
    colorTiles.length >= 12 &&
      colorTiles.every((x) => x > 0) &&
      gridTiles.length >= 8 &&
      animA.filter((x, i) => x !== animB[i]).length >= 4 &&
      bgInfo.b?.behind === true &&
      bgInfo.b.start === 0 &&
      bgInfo.b.duration === 6 &&
      bgInfo.b.w === 1280 &&
      bgInfo.b.h === 720 &&
      bgInfo.b.pattern === 'grid' &&
      JSON.stringify(bgInfo.sel) === JSON.stringify([bgInfo.b.id]) &&
      !bgInfo.open,
    JSON.stringify({ cores: colorTiles.length, grids: gridTiles.length, mexeram: animA.filter((x, i) => x !== animB[i]).length, ...bgInfo }),
  );
  // O fundo fica atrás do vídeo: no canto (fora do vídeo menor) aparece o azul do grid; no meio, o vídeo.
  await settled();
  const px = await ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = c.width;
    t.height = c.height;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0);
    const at = (x, y) => [...g.getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data].slice(0, 3);
    return { corner: at(0.04, 0.5), mid: at(0.5, 0.5) };
  });
  check('o grid azul aparece em volta do vídeo menor (atrás dele, não por cima)', px.corner[2] > 150 && px.corner[2] > px.corner[0] + 60 && JSON.stringify(px.mid) !== JSON.stringify(px.corner), JSON.stringify(px));
  await shot('efeitos-2-grid-atras-do-video');
  // Com o fundo escolhido, a galeria troca ele (mesmo lugar e tempo); o painel mostra o quadriculado e "Atrás do vídeo".
  await openAdd('fundos');
  await page.click('[data-testid=bg-tab-animados]');
  await page.click('[data-testid=bg-aurora]');
  const swapped = await ev(() => {
    const s = window.__diretor.session.project;
    const b = s.clips.filter((c) => c.kind === 'shape');
    return { n: b.length, id: b[0]?.id, lights: b[0]?.shape.lights?.colors.length ?? 0, name: b[0]?.name };
  });
  check('com um fundo escolhido, a galeria troca o fundo em vez de pôr outro', swapped.n === 1 && swapped.id === bgInfo.b?.id && swapped.lights > 0 && swapped.name === 'Fundo: Aurora', JSON.stringify(swapped));
  await keyAt('Control+z');
  await page.selectOption('[data-testid=shape-pattern]', 'dots');
  const panel = await ev(() => {
    const b = window.__diretor.session.project.clips.find((c) => c.kind === 'shape');
    return { pattern: b.shape.pattern?.type, color: b.shape.pattern?.color, behindBtn: document.querySelector('[data-testid=shape-behind]')?.textContent };
  });
  check('o painel da forma troca o grid por pontos (a cor transparente fica) e mostra "Atrás do vídeo: Sim"', panel.pattern === 'dots' && /^#ffffff[0-9a-f]{2}$/i.test(panel.color ?? '') && panel.behindBtn === 'Sim', JSON.stringify(panel));
  await keyAt('Control+z');

  // Efeitos de texto: um título no meio, com digitando na entrada e holográfico no estilo.
  await keyAt('Escape', 0.3);
  await openAdd('titulos');
  await page.click('[data-testid=title-tpl-texto]');
  const fxTitle = await ev(() => window.__diretor.session.selection.clipIds[0]);
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { text: 'EFEITO TOP', style: { fontSize: 120, fontWeight: 900 } } }], 'Texto'), fxTitle);
  await page.waitForSelector('[data-testid=text-fx]');
  await page.waitForTimeout(400);
  const tabCounts = {};
  for (const t of ['in', 'loop', 'out', 'look']) {
    await page.click(`[data-testid=text-fx-tab-${t}]`);
    await page.waitForTimeout(250);
    tabCounts[t] = await ev(() => {
      const tiles = [...document.querySelectorAll('[data-testid=text-fx] .anim-tile canvas')];
      return { n: tiles.length, drawn: tiles.filter((c) => c.width > 0 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 !== 3 && v > 0)).length };
    });
  }
  await page.click('[data-testid=text-fx-tab-in]');
  await page.click('[data-testid=text-fx-typewriter]');
  await page.click('[data-testid=text-fx-tab-look]');
  await page.click('[data-testid=text-fx-holo]');
  await page.click('[data-testid=text-fx-tab-out]');
  await page.click('[data-testid=text-fx-letterFall]');
  const fxSet = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id).textFx, fxTitle);
  await keyAt('Control+z');
  const fxUndo = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id).textFx, fxTitle);
  await page.click('[data-testid=text-fx-tab-in]');
  await page.click('[data-testid="text-fx-speed-1.6"]');
  const fxSlow = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id).textFx?.in, fxTitle);
  check(
    'efeitos de texto: entrada, o tempo todo, saída e estilo com quadrinhos desenhados; um clique põe, Ctrl+Z tira só o último, Lenta deixa a entrada mais demorada',
    tabCounts.in.n >= 12 &&
      tabCounts.loop.n >= 9 &&
      tabCounts.out.n >= 8 &&
      tabCounts.look.n >= 7 &&
      Object.values(tabCounts).every((c) => c.drawn === c.n) &&
      fxSet?.in?.effect === 'typewriter' &&
      fxSet?.look?.effect === 'holo' &&
      fxSet?.out?.effect === 'letterFall' &&
      !fxUndo?.out &&
      fxUndo?.look?.effect === 'holo' &&
      fxSlow?.effect === 'typewriter' &&
      fxSlow.duration > 0.6,
    JSON.stringify({ tabCounts, fxSet, fxUndo, fxSlow }),
  );
  // Digitando: no meio da entrada aparece só parte do texto; a prévia, a placa de vídeo e o MP4 desenham o mesmo.
  const region = '900:260:190:230';
  const prevAt = async (t, name) => {
    await ev((x) => window.__diretor.playback.seek(x), t);
    await settled();
    const png = join(out, `${name}.png`);
    writeFileSync(png, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
    return png;
  };
  const typingT = 20 / 30; // no meio da entrada (Lenta: 0,86 s), num quadro exato do MP4
  const typing = await prevAt(typingT, 'efeitos-previa-digitando');
  const typed = await prevAt(2.5, 'efeitos-previa-holografico');
  const midDiff = psnr(typing, typed, region);
  check('digitando: no meio da entrada a prévia mostra só parte do texto', midDiff < 30, `${midDiff.toFixed(1)} dB entre o meio e o fim`);
  const gcFx = await ev(() => window.__diretor.compareCompositors(0.5));
  if (!gcFx) skip('placa de vídeo com efeito de texto', 'sem WebGL neste sistema');
  else {
    const glPng = join(out, 'efeitos-placa.png');
    const cpuPng = join(out, 'efeitos-canvas.png');
    writeFileSync(glPng, Buffer.from(gcFx.gl.split(',')[1], 'base64'));
    writeFileSync(cpuPng, Buffer.from(gcFx.cpu.split(',')[1], 'base64'));
    const db = psnr(glPng, cpuPng);
    check('placa de vídeo com o texto holográfico, o grid atrás e o vídeo: o mesmo desenho do canvas comum', db > 30, `${db.toFixed(1)} dB · ${gcFx.gpu}`);
  }
  await shot('efeitos-3-texto-holografico');
  // Vidro: as letras mostram o que está atrás (o vídeo e o fundo), borrado; vazado: tela coberta e o vídeo dentro das letras.
  await page.click('[data-testid=text-fx-tab-look]');
  await page.click('[data-testid=text-fx-glass]');
  await prevAt(2.5, 'efeitos-previa-vidro');
  await shot('efeitos-4-texto-de-vidro');
  await page.click('[data-testid=text-fx-cutout]');
  const cut = await prevAt(2.5, 'efeitos-previa-vazado');
  await shot('efeitos-5-texto-vazado');
  const cutPx = await ev(() => {
    const c = document.querySelector('[data-testid=preview-canvas]');
    const t = document.createElement('canvas');
    t.width = c.width;
    t.height = c.height;
    const g = t.getContext('2d');
    g.drawImage(c, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 30 && d[i + 1] < 30 && d[i + 2] < 35) dark++;
    return dark / (d.length / 4);
  });
  check('vazado: a tela fica coberta pela cor escura e o vídeo aparece só dentro das letras', cutPx > 0.6 && cutPx < 0.98, `${(cutPx * 100).toFixed(0)}% do quadro coberto`);
  // Negativo (o efeito de vídeo de letra de música): onde a letra branca fica, o que está atrás aparece com a cor
  // invertida. Texto preto no negativo não muda nada: é o quadro sem o texto, para conferir canal a canal.
  const framePx = async () => {
    await settled();
    return ev(() => {
      const c = document.querySelector('[data-testid=preview-canvas]');
      const t = document.createElement('canvas');
      t.width = c.width;
      t.height = c.height;
      const g = t.getContext('2d');
      g.drawImage(c, 0, 0);
      return Array.from(g.getImageData(0, 0, c.width, c.height).data);
    });
  };
  await page.click('[data-testid=text-fx-invert]');
  await prevAt(2.5, 'efeitos-previa-negativo');
  const negWhite = await framePx();
  await shot('efeitos-6-texto-negativo');
  const fxColor = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id).style.color, fxTitle);
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { style: { color: '#000000' } } }], 'Cor'), fxTitle);
  const negBehind = await framePx();
  await ev(([id, color]) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { style: { color } } }], 'Cor'), [fxTitle, fxColor]);
  // Vídeo na letra e Cor transparente: as letras mudam, o resto do quadro não.
  await page.click('[data-testid=text-fx-videoFill]');
  await ev((id) => window.__diretor.session.dispatch(['fillShadow', 'fillGlow'].map((prop) => ({ op: 'setProperty', clipId: id, prop, value: 0 })), 'Sem sombra'), fxTitle);
  const fillPx = await framePx();
  await shot('efeitos-7-video-na-letra');
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { style: { color: '#ff0000' } } }], 'Cor'), fxTitle);
  await page.click('[data-testid=text-fx-tint]');
  const tintPx = await framePx();
  await shot('efeitos-8-cor-transparente');
  await ev(([id, color]) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { style: { color } } }], 'Cor'), [fxTitle, fxColor]);
  await page.click('[data-testid=text-fx-none-look]');
  const negPlain = await framePx();
  await page.click('[data-testid=text-fx-cutout]');
  await settled();
  let negN = 0;
  let negOk = 0;
  for (let i = 0; i < negPlain.length; i += 4) {
    const white = negPlain[i] > 250 && negPlain[i + 1] > 250 && negPlain[i + 2] > 250;
    if (!white || (negBehind[i] > 245 && negBehind[i + 1] > 245 && negBehind[i + 2] > 245)) continue;
    negN++;
    if ([0, 1, 2].every((ch) => Math.abs(negWhite[i + ch] - (255 - negBehind[i + ch])) <= 10)) negOk++;
  }
  check('negativo: as letras brancas mostram o que está atrás com a cor invertida', negN > 500 && negOk / negN > 0.9, `${negOk} de ${negN} pixels das letras invertidos`);
  let inkN = 0;
  let fillN = 0;
  let tintN = 0;
  for (let i = 0; i < negPlain.length; i += 4) {
    if (!(negPlain[i] > 250 && negPlain[i + 1] > 250 && negPlain[i + 2] > 250)) continue;
    if (negBehind[i] > 245 && negBehind[i + 1] > 245 && negBehind[i + 2] > 245) continue;
    inkN++;
    if (Math.min(fillPx[i], fillPx[i + 1], fillPx[i + 2]) < 240) fillN++;
    // Vermelho × (1 − 90% da luz do que está atrás), sem verde nem azul.
    const light = (0.2126 * negBehind[i] + 0.7152 * negBehind[i + 1] + 0.0722 * negBehind[i + 2]) / 255;
    if (Math.abs(tintPx[i] - 255 * (1 - 0.9 * light)) <= 12 && tintPx[i + 1] <= 12 && tintPx[i + 2] <= 12) tintN++;
  }
  check('vídeo na letra: as letras ficam preenchidas com a cena, não com a cor', inkN > 500 && fillN / inkN > 0.8, `${fillN} de ${inkN}`);
  check('cor transparente: a cor escolhida, mais escura onde o fundo é claro', inkN > 500 && tintN / inkN > 0.9, `${tintN} de ${inkN}`);
  // O MP4 sai igual à prévia (vazado no estilo, digitando na entrada).
  const fxMp4 = join(out, 'efeitos.mp4');
  const fxFrom = results.length;
  const fxExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), fxMp4);
  check('exporta o MP4 com fundo e efeitos de texto', fxExp.ok, fxExp.error ?? '');
  if (fxExp.ok) {
    const typing2 = await prevAt(typingT, 'efeitos-previa-digitando-vazado');
    for (const [png, f] of [
      [typing2, 20],
      [cut, 75],
    ]) {
      const expPng = join(out, `efeitos-export-q${f}.png`);
      frameOf(fxMp4, f, expPng);
      const db = psnr(png, expPng, region);
      check(`efeitos de texto, quadro ${f}: a prévia sai igual no MP4`, db > 28, `${db.toFixed(1)} dB`);
    }
  }
  dropIfOk(fxMp4, results.slice(fxFrom).every((r) => r.ok));
  // O Claude usa os mesmos fundos e efeitos, em rascunho.
  const fxCtx = await tool('get_context');
  const fxProp = await tool('propose_edit', {
    requestId: 'e2e-efeitos',
    baseRevision: fxCtx.revision,
    title: 'Abertura hacker',
    steps: [
      {
        label: 'Fundo e texto',
        ops: [
          { op: 'addBackground', background: 'grid-hacker', at: 0, duration: 3, id: 'bg_claude' },
          { op: 'addClip', clip: { kind: 'title', id: 'hk_claude', text: 'ACESSO LIBERADO', start: 0, duration: 3 } },
          { op: 'textEffect', clipId: 'hk_claude', effect: 'decode' },
          { op: 'textEffect', clipId: 'hk_claude', effect: 'glitch' },
        ],
      },
    ],
  });
  await page.waitForSelector('[data-testid=accept]', { timeout: 10_000 }).catch(() => null);
  await page.click('[data-testid=accept]');
  const fxAccepted = await ev(() => {
    const p = window.__diretor.session.project;
    const t = p.clips.find((c) => c.id === 'hk_claude');
    const b = p.clips.find((c) => c.id === 'bg_claude');
    return { fx: t?.textFx, behind: b?.behind, pattern: b?.shape.pattern?.type };
  });
  check(
    'o Claude monta uma abertura hacker (fundo de grid verde, texto hacker com glitch) em rascunho, e aceitar grava',
    fxProp.status === 'active' && fxAccepted.fx?.in?.effect === 'decode' && fxAccepted.fx?.loop?.effect === 'glitch' && fxAccepted.behind === true && fxAccepted.pattern === 'grid',
    JSON.stringify({ status: fxProp.status ?? fxProp, fxAccepted }),
  );
  await ev(() => {
    window.__diretor.session.dirty = false;
  });
}

// A exportação interrompida do fim precisa de vídeo: volta ao projeto dos cortes.
await ev((p) => window.__diretor.session.load(p, null), cortesProject);
dropIfOk(pedacos, pedOk);

// ---------- Aba Camadas (tela Editar): o que a IA fez, por etapa, com atalhos; zoom pela pinça do touchpad ----------
{
  await ev(() => window.__diretor.pages.set('editar'));
  const tabBefore = await ev(() => document.querySelector('#editor-library .tabs .tab.active')?.dataset.testid ?? null);
  const layerGroupsNow = () =>
    ev(() => [...document.querySelectorAll('[data-testid=layer-group]')].map((g) => ({ kind: g.dataset.kind, label: g.querySelector('.layer-group-label').textContent, ids: [...g.querySelectorAll('[data-testid=layer-row]')].map((r) => r.dataset.clipId) })));
  // O Claude põe uma camada com máscara (em rascunho): a aba mostra o rascunho; aceitar grava a etapa no projeto.
  const lyCtx = await tool('get_context');
  const lyProp = await tool('propose_edit', {
    requestId: 'e2e-camadas',
    baseRevision: lyCtx.revision,
    title: 'Tela com chiado',
    steps: [
      {
        label: 'Chiado na tela',
        ops: [
          { op: 'addClip', clip: { kind: 'shape', id: 'ly_chiado', start: 0.5, duration: 2, shape: { type: 'rect', width: 400, height: 300, radius: 0, color: '#777777' } } },
          { op: 'setMask', clipId: 'ly_chiado', template: 'rounded' },
        ],
      },
    ],
  });
  await page.waitForSelector('[data-testid=accept]', { timeout: 10_000 }).catch(() => null);
  await page.click('[data-testid=tab-layers]');
  const lyDraft = await layerGroupsNow();
  await page.click('[data-testid=accept]');
  await page.click('[data-testid=tab-layers]');
  const lyAfter = await layerGroupsNow();
  const lyRec = await ev(() => window.__diretor.session.project.aiSteps?.map((r) => [r.label, r.title, r.clipIds]));
  check(
    'aba Camadas: o rascunho da IA aparece no alto e, aceito, vira a etapa “Chiado na tela” gravada no projeto, acima das outras camadas',
    lyProp.status === 'active' && lyDraft[0]?.kind === 'draft' && lyDraft[0].ids.includes('ly_chiado') &&
      lyAfter[0]?.kind === 'ai' && lyAfter[0].label === 'Chiado na tela' && lyAfter[0].ids.join() === 'ly_chiado' && lyAfter.at(-1)?.kind === 'rest' && !lyAfter.at(-1).ids.includes('ly_chiado') &&
      JSON.stringify(lyRec?.at(-1)) === JSON.stringify(['Chiado na tela', 'Tela com chiado', ['ly_chiado']]),
    JSON.stringify({ status: lyProp.status ?? lyProp, lyDraft, lyAfter, lyRec }),
  );
  // Clicar numa camada escolhe ela e leva a agulha até onde aparece, sem sair da aba.
  const otherId = lyAfter.at(-1)?.ids[0];
  await ev(() => window.__diretor.playback.seek(5));
  await page.locator(`[data-testid=layer-row][data-clip-id="${otherId}"]`).click();
  await page.locator('[data-testid=layer-row][data-clip-id=ly_chiado]').click();
  // A troca de aba sai num render depois do clique: espera dois quadros antes de olhar (no Windows do CI chegou a atrasar).
  await nextFrame();
  await nextFrame();
  const lyPick = await ev(() => ({ sel: window.__diretor.session.selection.clipIds.join(), t: window.__diretor.playback.get().time, onLayers: !!document.querySelector('[data-testid=layers-panel]') }));
  // Escolher pela linha do tempo continua abrindo Propriedades, mesmo o clipe escolhido antes pela lista.
  await page.locator(`.timeline [data-clip="${otherId}"]`).first().click();
  await page.waitForSelector('#editor-library [data-testid=tab-props].active', { timeout: 3000 }).catch(() => null);
  const lyTimelineTab = await ev(() => document.querySelector('#editor-library .tabs .tab.active')?.dataset.testid);
  const lyTimelineSel = await ev(() => window.__diretor.session.selection.clipIds.join());
  await page.click('[data-testid=tab-layers]');
  check(
    'clicar na camada escolhe ela e leva a agulha até onde ela aparece, sem sair da aba Camadas (e um clique na linha do tempo ainda abre Propriedades)',
    lyPick.sel === 'ly_chiado' && lyPick.t >= 0.5 && lyPick.t < 2.5 && lyPick.onLayers && lyTimelineTab === 'tab-props',
    JSON.stringify({ ...lyPick, lyTimelineTab, lyTimelineSel }),
  );
  // O atalho Máscara abre Propriedades na seção Máscara, com as alças na prévia.
  await page.locator('[data-testid=layer-row][data-clip-id=ly_chiado] [data-testid=layer-mask]').click();
  await page.waitForSelector('#editor-library [data-testid=mask-section]');
  await page.waitForTimeout(600);
  const lyMask = await ev(() => {
    const sec = document.querySelector('#editor-library [data-testid=mask-section]').getBoundingClientRect();
    const box = document.querySelector('#editor-library .scroll').getBoundingClientRect();
    return { sel: window.__diretor.session.selection.clipIds.join(), top: Math.round(sec.top - box.top), handles: document.querySelector('[data-testid=mask-edit]')?.getAttribute('aria-pressed') };
  });
  await shot('camadas-1-atalho-mascara');
  check('atalho Máscara: abre Propriedades rolado até a Máscara e liga as alças na prévia', lyMask.sel === 'ly_chiado' && lyMask.top > -8 && lyMask.top < 80 && lyMask.handles === 'true', JSON.stringify(lyMask));

  // Zoom da linha do tempo pela pinça do touchpad (o Chromium entrega como roda com Ctrl) e por Ctrl + roda do mouse.
  const zoomNow = async () => 2 ** Number(await page.getByTestId('zoom').inputValue());
  // Começa no zoom de caber tudo (Shift+Z). Com o projeto inteiro menor que a área, não há o que rolar e o começo
  // fica parado na borda; com caber tudo, já dá para rolar e o tempo debaixo do cursor tem de ficar no lugar.
  await ev(() => window.dispatchEvent(new CustomEvent('diretor:zoom', { detail: 'fit' })));
  await page.waitForTimeout(200);
  const tlBox = await page.locator('.tl-scroll').boundingBox();
  const zx = Math.round(tlBox.x + tlBox.width * 0.3);
  // O mais alto possível dentro da linha do tempo (a régua): numa tela pequena (a do CI no Windows é 1024×768), a
  // janela real pode ser menor que a área da página, e a pinça simulada fora dela é recusada.
  const zy = Math.round(tlBox.y + 12);
  const timeUnder = () =>
    ev(
      ({ x }) => {
        const el = document.querySelector('.tl-scroll');
        return (x - el.getBoundingClientRect().left + el.scrollLeft) / 2 ** Number(document.querySelector('[data-testid=zoom]').value);
      },
      { x: zx },
    );
  const cdp = await page.context().newCDPSession(page);
  const p0 = await zoomNow();
  const t0 = await timeUnder();
  let pinched = true;
  try {
    await cdp.send('Input.synthesizePinchGesture', { x: zx, y: zy, scaleFactor: 1.6, relativeSpeed: 600, gestureSourceType: 'mouse' });
  } catch (e) {
    pinched = false;
    skip('pinça do touchpad na linha do tempo', `o Chromium daqui não simula a pinça (${e.message})`);
  }
  if (pinched) {
    await page.waitForTimeout(400);
    const p1 = await zoomNow();
    const t1 = await timeUnder();
    await cdp.send('Input.synthesizePinchGesture', { x: zx, y: zy, scaleFactor: 0.6, relativeSpeed: 600, gestureSourceType: 'mouse' });
    await page.waitForTimeout(400);
    const p2 = await zoomNow();
    check(
      'pinça no touchpad: abrir os dedos aproxima a linha do tempo (o tempo debaixo do cursor fica parado) e fechar afasta',
      p1 > p0 * 1.3 && Math.abs(t1 - t0) < 0.15 && p2 < p1 / 1.3,
      JSON.stringify({ p0, p1, p2, t0, t1 }),
    );
  }
  await page.mouse.move(zx, zy);
  const w0 = await zoomNow();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await page.waitForTimeout(300);
  const w1 = await zoomNow();
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(200);
  const w2 = await zoomNow();
  const pageZoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomLevel());
  check('Ctrl + roda do mouse: um passo aproxima 1,5× (sem Ctrl, a roda não dá zoom) e a página nunca ganha zoom', Math.abs(w1 / w0 - 1.5) < 0.03 && w2 === w1 && pageZoom === 0, JSON.stringify({ w0, w1, w2, pageZoom }));

  // Volta como estava: sem a etapa, com o zoom e a aba de antes.
  await ev(() => window.__diretor.session.undo());
  // O projeto tinha acabado de abrir, com o zoom de caber tudo (Shift+Z).
  await ev(() => window.dispatchEvent(new CustomEvent('diretor:zoom', { detail: 'fit' })));
  if (tabBefore) await page.click(`[data-testid=${tabBefore}]`);
  await ev(() => window.__diretor.session.setSelection({ clipIds: [] }));
}

// ---------- Ajustes: formatos prontos, área de keyframes, aplicar direto e chat limpo ----------
{
  // Novo projeto com formato pronto: 9:16 (vídeos curtos), pela tela Projetos. O primeiro vídeo não troca o formato.
  // Antes de escolher o formato, o FPS (o último usado já vem marcado). Devolve o FPS que veio marcado.
  const newProjectVia = async (format, fps) => {
    await page.click('[data-testid=projects-btn]');
    await page.click('[data-testid=projects-new]');
    await page.waitForSelector('[data-testid=new-fps-30]');
    const marked = await ev(() => [30, 60].find((f) => document.querySelector(`[data-testid=new-fps-${f}]`)?.getAttribute('aria-checked') === 'true') ?? null);
    if (fps) await page.click(`[data-testid=new-fps-${fps}]`);
    if (fps === 60) await shot('fps-1-novo-projeto');
    await page.click(`[data-testid=format-${format}]`);
    await page.waitForFunction(() => !window.__diretor.projects.isHome() && !!window.__diretor.session.filePath, null, { timeout: 10_000 });
    return marked;
  };
  await newProjectVia('9x16', 60);
  const fmt = await ev(() => ({ ...window.__diretor.session.project.settings, chosen: window.__diretor.session.project.formatChosen === true, fpsChosen: window.__diretor.session.project.fpsChosen === true, clips: window.__diretor.session.project.clips.length, tl: document.querySelector('[data-testid=timeline-fps]')?.value }));
  check('Novo projeto: formato 9:16 pronto (1080×1920) e os 60 FPS escolhidos na janela, travados e na linha do tempo', fmt.width === 1080 && fmt.height === 1920 && fmt.chosen && fmt.fps === 60 && fmt.fpsChosen && fmt.tl === '60' && fmt.clips === 0, JSON.stringify(fmt));
  await page.selectOption('[data-testid=timeline-fps]', '60');
  await ev((p) => window.__diretor.importPaths([p]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  const fmtKept = await ev(() => window.__diretor.session.project.settings);
  check('o primeiro vídeo não troca o formato nem os 60 FPS escolhidos', fmtKept.width === 1080 && fmtKept.height === 1920 && fmtKept.fps === 60, JSON.stringify(fmtKept));
  const clipTimes = () => ev(() => window.__diretor.session.project.clips.map((c) => [c.start, c.duration]));
  const beforeFpsChange = await clipTimes();
  await ev(() => { document.activeElement?.blur(); window.__diretor.playback.seek(0); });
  await page.keyboard.press('ArrowRight');
  const at60 = await ev(() => window.__diretor.playback.get().time);
  await page.selectOption('[data-testid=timeline-fps]', '30');
  const afterFpsChange = await clipTimes();
  await ev(() => { document.activeElement?.blur(); window.__diretor.playback.seek(0); });
  await page.keyboard.press('ArrowRight');
  const at30 = await ev(() => window.__diretor.playback.get().time);
  check('FPS da linha do tempo: o passo de um quadro muda e os clipes ficam no mesmo lugar', Math.abs(at60 - 1 / 60) < 1e-6 && Math.abs(at30 - 1 / 30) < 1e-6 && JSON.stringify(beforeFpsChange) === JSON.stringify(afterFpsChange), JSON.stringify({ at60, at30 }));
  // "Pelo primeiro vídeo" mantém o jeito antigo: o formato segue o vídeo importado.
  // As mudanças do projeto de antes já estão salvas: trocar de projeto não pergunta nada.
  // O último FPS escolhido (os 30 da linha do tempo, logo acima) vem marcado no Novo projeto.
  const markedFps = await newProjectVia('auto');
  const offer = await page.locator('[data-testid=format-empty]').isVisible();
  await ev((p) => window.__diretor.importPaths([p]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  const fmtAuto = await ev(() => ({ ...window.__diretor.session.project.settings, fpsChosen: window.__diretor.session.project.fpsChosen === true }));
  check(
    '“Pelo primeiro vídeo”: a prévia oferece os formatos, o vídeo define o tamanho e o FPS é o último escolhido (vem marcado)',
    offer && fmtAuto.width === 1280 && fmtAuto.height === 720 && markedFps === 30 && fmtAuto.fps === 30 && fmtAuto.fpsChosen,
    JSON.stringify({ ...fmtAuto, markedFps }),
  );

  // Trocar o formato depois de criado: o botão ao lado do nome troca para 9:16, reenquadra o vídeo (Preencher), tira a
  // legenda da faixa do nome da conta, mostra a guia da área livre e um Ctrl+Z volta; "Fazer uma cópia" mantém as duas versões.
  {
    await ev(() => window.__diretor.session.dispatch([{ op: 'addClip', clip: { kind: 'caption', id: 'fmt_leg', text: 'legenda embaixo', start: 0, duration: 2 } }]));
    const btnText = await page.locator('[data-testid=format-btn]').innerText();
    await page.click('[data-testid=format-btn]');
    await page.waitForSelector('[data-testid=format-pick-9x16]');
    await page.click('[data-testid=format-pick-9x16]');
    await page.waitForSelector('[data-testid=format-apply]');
    await shot('formato-1-trocar-depois-de-criado');
    await page.click('[data-testid=format-apply]');
    await page.waitForFunction(() => window.__diretor.session.project.settings.height === 1920, null, { timeout: 10_000 });
    await page.waitForSelector('[data-testid=safe-guide]');
    const tall = await ev(() => {
      const p = window.__diretor.session.project;
      const v = p.clips.find((c) => c.kind === 'video');
      const leg = p.clips.find((c) => c.id === 'fmt_leg');
      return { ...p.settings, chosen: p.formatChosen === true, scale: v.props.scale?.value ?? 1, legY: leg.props.y?.value ?? 0, last: window.__diretor.session.past.at(-1)?.label, guide: !!document.querySelector('[data-testid=safe-guide]'), btn: document.querySelector('[data-testid=format-btn]').innerText };
    });
    await shot('formato-2-depois-9x16');
    check(
      'Trocar formato: 16:9 → 9:16 pelo botão do alto, o vídeo cobre o quadro em pé, a legenda sai da faixa do nome da conta (para um pouco abaixo do meio) e a guia aparece',
      /16:9/.test(btnText) && tall.width === 1080 && tall.height === 1920 && tall.fps === 30 && tall.chosen && Math.abs(tall.scale - 3.1605) < 0.01 && Math.abs(1920 * 0.9 + tall.legY - 1920 * 0.65) <= 2 && tall.guide && /9:16/.test(tall.btn) && tall.last === 'Formato 9:16',
      JSON.stringify({ btnText, ...tall }),
    );
    await ev(() => document.activeElement?.blur());
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => window.__diretor.session.project.settings.width === 1280, null, { timeout: 10_000 });
    const back = await ev(() => {
      const p = window.__diretor.session.project;
      return { ...p.settings, scale: p.clips.find((c) => c.kind === 'video').props.scale?.value ?? 1, legY: p.clips.find((c) => c.id === 'fmt_leg').props.y?.value ?? 0 };
    });
    check('Ctrl+Z volta o formato e o enquadramento de antes', back.width === 1280 && back.height === 720 && back.scale === 1 && back.legY === 0, JSON.stringify(back));
    // Cópia em 1:1: este projeto fica como está e a cópia abre; as duas ficam na tela Projetos.
    const orig = await ev(() => ({ path: window.__diretor.session.filePath, name: window.__diretor.session.project.name }));
    await page.click('[data-testid=format-btn]');
    await page.waitForSelector('[data-testid=format-pick-1x1]');
    await page.click('[data-testid=format-pick-1x1]');
    await page.click('[data-testid=format-copy]');
    await page.waitForFunction((n) => window.__diretor.session.project.name === `${n} (1:1)` && !!window.__diretor.session.filePath, orig.name, { timeout: 15_000 });
    await ev(() => window.__diretor.refreshProjects());
    const copy = await ev((o) => {
      const s = window.__diretor.session;
      const items = window.__diretor.projects.get().items;
      return { ...s.project.settings, name: s.project.name, newFile: s.filePath !== o.path, both: [o.name, `${o.name} (1:1)`].every((n) => items.some((i) => i.name === n)) };
    }, orig);
    check('Fazer uma cópia em 1:1: a cópia abre em 1080×1080 e o projeto de antes continua na lista', copy.width === 1080 && copy.height === 1080 && copy.newFile && copy.both, JSON.stringify(copy));
    await ev((p) => window.__diretor.openProject(p), orig.path);
    await page.waitForFunction((n) => window.__diretor.session.project.name === n, orig.name, { timeout: 10_000 });
    await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'fmt_leg' }]));
  }

  // Área de keyframes: Alt+K abre e fecha; botão direito num losango abre naquele ponto.
  const kfIds = await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'kf_e2e', start: 0, duration: 3, text: 'KF' } }]);
    s.dispatch([
      { op: 'setKeyframe', clipId: 'kf_e2e', prop: 'y', t: 0, v: -200, ease: 'easeInOut' },
      { op: 'setKeyframe', clipId: 'kf_e2e', prop: 'y', t: 1, v: 0, ease: 'linear' },
    ]);
    s.setSelection({ clipIds: ['kf_e2e'] });
    return s.project.clips.find((c) => c.id === 'kf_e2e').props.y.keyframes.map((k) => k.id);
  });
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyK');
  await page.keyboard.up('Alt');
  await page.waitForSelector('[data-testid=kf-area]');
  check('Alt+K abre a área de keyframes com os pontos do clipe', (await page.locator('[data-testid=kf-area-key]').count()) === 2);
  await page.keyboard.press('Escape');
  check('Esc fecha a área de keyframes', !(await page.locator('[data-testid=kf-area]').isVisible()));
  await page.locator('.kf').last().click({ button: 'right' });
  await page.waitForSelector('[data-testid=kf-menu]');
  await page.click('[data-testid=kf-menu-edit]');
  await page.waitForSelector('[data-testid=kf-area-selected]');
  const selKf = await ev(() => window.__diretor.session.selection.keyframe?.keyframeId ?? null);
  check('botão direito no losango → Editar keyframe abre a área no último ponto', selKf === kfIds[1], String(selKf));
  const inspectorCurve = page.getByTestId('inspector-keyframe').getByTestId('curve-picker');
  const areaCurve = page.getByTestId('kf-area-selected').getByTestId('curve-picker');
  const shownAtEnd = await Promise.all([inspectorCurve.textContent(), areaCurve.textContent()]);
  await areaCurve.click();
  await page.getByTestId('kf-area').getByTestId('ease-easeOut').click();
  const afterCurveEdit = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'kf_e2e').props.y.keyframes.map((k) => [k.id, k.t, k.v, k.ease]));
  check(
    'o ponto final mostra Suave (S) nos dois painéis e edita a curva de chegada do trecho',
    shownAtEnd.every((s) => s?.includes('Suave (S)')) && JSON.stringify(afterCurveEdit) === JSON.stringify([[kfIds[0], 0, -200, 'easeOut'], [kfIds[1], 1, 0, 'linear']]),
    JSON.stringify({ shownAtEnd, afterCurveEdit }),
  );
  await areaCurve.click();
  const vField = page.locator('[data-testid=kf-area-value]');
  await vField.fill('-150');
  await vField.press('Enter');
  await page.waitForFunction((ids) => {
    const c = window.__diretor.session.project.clips.find((x) => x.id === 'kf_e2e');
    return c.props.y.keyframes.some((k) => ids.includes(k.id) && k.v === -150);
  }, kfIds);
  check('o campo Valor da área edita o ponto', true);
  await page.keyboard.press('Escape');

  // Área de keyframes: pontos grudados viram um número (clicar aproxima até separar), o nome da propriedade abre o
  // gráfico dela (curva de verdade, ponto arrastável, clique duplo cria ponto) e o Esc volta do gráfico e depois fecha.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      { op: 'setKeyframe', clipId: 'kf_e2e', prop: 'x', t: 0.2, v: 0, ease: 'linear', keyframeId: 'kfx0' },
      { op: 'setKeyframe', clipId: 'kf_e2e', prop: 'x', t: 2.9, v: 300, ease: 'linear', keyframeId: 'kfx1' },
      { op: 'setKeyframe', clipId: 'kf_e2e', prop: 'x', t: 2.93, v: 280, ease: 'linear', keyframeId: 'kfx2' },
      { op: 'setKeyframe', clipId: 'kf_e2e', prop: 'x', t: 2.96, v: 320, ease: 'linear', keyframeId: 'kfx3' },
    ]);
    s.setSelection({ clipIds: ['kf_e2e'] });
  });
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyK');
  await page.keyboard.up('Alt');
  await page.waitForSelector('[data-testid=kf-area-stack]');
  const stackText = await page.getByTestId('kf-area-stack').textContent();
  await page.getByTestId('kf-area-stack').click();
  await page.waitForSelector('[data-testid=kf-area-key][data-id=kfx2]');
  const spread = await ev(() => ({
    stacks: document.querySelectorAll('[data-testid=kf-area-stack]').length,
    keys: ['kfx1', 'kfx2', 'kfx3'].map((id) => document.querySelector(`[data-testid=kf-area-key][data-id=${id}]`)?.getBoundingClientRect().left ?? null),
    bar: !!document.querySelector('[data-testid=kf-zoombar]'),
  }));
  check(
    'keyframes grudados viram um losango com o número; clicar aproxima até eles ficarem separados para clicar',
    stackText === '3' && spread.stacks === 0 && spread.bar && spread.keys.every((x) => x !== null) && spread.keys[1] - spread.keys[0] > 30 && spread.keys[2] - spread.keys[1] > 30,
    JSON.stringify({ stackText, spread }),
  );
  await page.getByTestId('kf-zoom-fit').click();
  await page.getByTestId('kf-area-prop-y').click();
  await page.waitForSelector('[data-testid=kf-graph-key]');
  const graph0 = await ev(() => ({
    title: document.querySelector('[data-testid=kf-graph-title]')?.textContent,
    keys: document.querySelectorAll('[data-testid=kf-graph-key]').length,
    curve: (document.querySelector('[data-testid=kf-graph-curve]')?.getAttribute('points') ?? '').split(' ').length,
  }));
  const yKey = page.locator(`[data-testid=kf-graph-key][data-id="${kfIds[1]}"]`);
  const yb = await yKey.boundingBox();
  await page.mouse.move(yb.x + yb.width / 2, yb.y + yb.height / 2);
  await page.mouse.down();
  await page.mouse.move(yb.x + yb.width / 2 + 2, yb.y + yb.height / 2 + 20, { steps: 4 });
  await page.mouse.move(yb.x + yb.width / 2 + 3, yb.y + yb.height / 2 + 40, { steps: 4 });
  await page.mouse.up();
  const yAfter = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === 'kf_e2e').props.y.keyframes.find((k) => k.id === id), kfIds[1]);
  check(
    'clicar em "Posição Y" abre o gráfico com a curva; arrastar o ponto para baixo muda só o valor (o tempo fica)',
    graph0.title === 'Posição Y' && graph0.keys === 2 && graph0.curve > 50 && yAfter.t === 1 && yAfter.v < -150,
    JSON.stringify({ graph0, yAfter }),
  );
  const bg = await page.getByTestId('kf-graph-bg').boundingBox();
  await page.mouse.dblclick(bg.x + bg.width * 0.75, bg.y + bg.height / 2);
  const added = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'kf_e2e').props.y.keyframes.length);
  await shot('kf-grafico');
  // A área de transferência é a do PC: sem limpar, o texto de uma rodada anterior passaria pelo que o app copiou agora.
  await app.evaluate(({ clipboard }) => clipboard.clear());
  await page.getByTestId('kf-copy-keys').click();
  await untilMs(() => app.evaluate(async ({ clipboard }) => (await clipboard.readText()).split('\n').length === 3), 3000);
  const keysCopied = await app.evaluate(({ clipboard }) => clipboard.readText());
  await app.evaluate(({ clipboard }) => clipboard.writeText('tempo;valor\n0;-100\n0,5;25,5'));
  await page.getByTestId('kf-paste-keys').click();
  const keysOf = () => ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'kf_e2e').props.y.keyframes.map((k) => [k.t, k.v]));
  await untilMs(async () => (await keysOf()).length === 2, 3000);
  const keysPasted = await keysOf();
  await ev(() => window.__diretor.session.undo());
  check(
    'Copiar e Colar pontos: a curva sai como texto e uma lista de uma planilha entra no lugar dela',
    keysCopied.split('\n').length === 3 && /^\d[\d.]*\t-?\d/.test(keysCopied) && JSON.stringify(keysPasted) === '[[0,-100],[0.5,25.5]]',
    JSON.stringify({ keysCopied, keysPasted }),
  );
  await page.keyboard.press('Escape');
  const escBack = await ev(() => ({ graph: !!document.querySelector('[data-testid=kf-graph]'), area: !!document.querySelector('[data-testid=kf-area]') }));
  await page.keyboard.press('Escape');
  const escClose = await ev(() => !!document.querySelector('[data-testid=kf-area]'));
  check(
    'clique duplo no gráfico cria um ponto; Esc volta do gráfico para a lista e outro Esc fecha',
    added === 3 && !escBack.graph && escBack.area && !escClose,
    JSON.stringify({ added, escBack, escClose }),
  );
  await ev(() => window.__diretor.session.dispatch([{ op: 'clearKeyframes', clipId: 'kf_e2e', prop: 'x' }]));

  // Aplicar direto: a proposta do Claude entra no projeto na hora; Ctrl+Z desfaz.
  await chatOption('auto-apply');
  const aaCtx = await tool('get_context');
  const aaProp = await tool('propose_edit', {
    requestId: 'e2e-aplicar-direto',
    baseRevision: aaCtx.revision,
    title: 'Título mais transparente',
    steps: [{ label: 'Transparência', ops: [{ op: 'setProperty', clipId: 'kf_e2e', prop: 'opacity', value: 0.3 }] }],
  });
  const aaState = await ev(() => ({
    v: window.__diretor.session.project.clips.find((c) => c.id === 'kf_e2e').props.opacity.value,
    open: !!window.__diretor.session.openProposal,
    applied: [...document.querySelectorAll('.feed .item.decision')].some((el) => el.textContent.startsWith('Aplicado:')),
  }));
  check(
    'aplicar direto: a proposta entra no projeto na hora, sem Aceitar, e a resposta avisa o Claude',
    aaProp.steps?.[0]?.status === 'accepted' && /já estão aplicadas/.test(aaProp.next ?? '') && aaState.v === 0.3 && !aaState.open && aaState.applied,
    JSON.stringify({ next: aaProp.next, aaState }),
  );
  await ev(() => window.__diretor.session.undo());
  check('Ctrl+Z desfaz a edição aplicada', await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'kf_e2e').props.opacity.value === 1));

  // Chat limpo: passos internos seguidos ("leu o projeto"...) viram UMA linha discreta.
  const cleanBefore = await ev(() => {
    const s = window.__diretor.session;
    const before = document.querySelectorAll('.feed .item.tools').length;
    s.log('tool', 'Claude leu o projeto');
    s.log('tool', 'Claude conferiu a proposta');
    s.log('tool', 'Claude leu o projeto');
    return before;
  });
  // O React desenha depois: espera a linha agrupada aparecer.
  const cleanOk = await page
    .waitForFunction(() => {
      const groups = [...document.querySelectorAll('.feed .item.tools')];
      const last = groups[groups.length - 1];
      return !!last && /3 passos/.test(last.textContent ?? '') && (last.getAttribute('title') ?? '').split('\n').length >= 3;
    }, null, { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  const cleanGrew = await ev((b) => document.querySelectorAll('.feed .item.tools').length - b, cleanBefore);
  check('passos internos seguidos viram uma linha só, com a lista no tooltip', cleanOk && cleanGrew <= 1, JSON.stringify({ ok: cleanOk, grew: cleanGrew }));

  // Voz: fluxo gravar → parar → texto na caixa; o motor real foi testado no começo.
  await page.fill('[data-testid=ai-input]', '');
  await page.click('[data-testid=ai-mic]');
  const vozGravando = await page
    .waitForFunction(() => window.__diretor.voice.get().phase === 'recording', null, { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  const micVermelho = await ev(() => document.querySelector('[data-testid=ai-mic]')?.classList.contains('rec') ?? false);
  await page.waitForTimeout(400);
  await page.click('[data-testid=ai-mic]');
  const vozTexto = await page
    .waitForFunction((t) => document.querySelector('[data-testid=ai-input]')?.value.includes(t) && window.__diretor.voice.get().phase === 'idle', vozSimulada, { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  check('voz: um clique grava (botão fica vermelho), outro para e o texto transcrito entra na caixa do chat', vozGravando && micVermelho && vozTexto, JSON.stringify({ vozGravando, micVermelho, vozTexto }));
  await page.fill('[data-testid=ai-input]', '');

  await chatOption('auto-apply');
  await shot('ajustes-kf-area');
  await ev(() => {
    window.__diretor.session.dirty = false;
  });
}


// ---------- Legendar pela fala: o som do vídeo vira a faixa de legendas ----------
// O Whisper é o simulado (cada trecho com som vira o texto da voz simulada); o resto é o caminho de verdade:
// o ffmpeg tira o som em 16 kHz, as janelas pulam o silêncio, e as legendas entram num passo só do desfazer.
{
  // 9 s com som de 0,5 a 3 s e de 6 a 8,5 s; mudo no meio (ali não pode nascer legenda).
  const falaSrc = join(out, 'fala de teste ação.mp4');
  execFileSync(FFMPEG, [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x2a3b4c:s=640x360:r=30:d=9',
    '-f', 'lavfi', '-i', "sine=frequency=300:sample_rate=48000:duration=9,volume=enable='lt(t,0.5)+between(t,3,6)+gte(t,8.5)':volume=0",
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', falaSrc,
  ]);
  await ev(async (file) => {
    const d = window.__diretor;
    const s = d.session;
    window.__antesDaFala = { project: s.project, path: s.filePath };
    const info = await window.diretor.probeMedia(file);
    s.load({ ...s.project, clips: [], media: [], tracks: s.project.tracks.map((t) => ({ ...t, hidden: false, locked: false, muted: false, gainDb: 0 })) }, null);
    s.dispatch([
      { op: 'addMedia', media: { id: 'med_fala', path: file, name: info.name, duration: info.duration, width: info.width, height: info.height, hasAudio: info.hasAudio } },
      { op: 'addClip', clip: { kind: 'video', id: 'vid_fala', mediaId: 'med_fala', start: 0 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'cap_velha', text: 'legenda velha', start: 1, duration: 2, preset: 'karaoke' } },
    ], 'Preparar a fala');
    d.pages.set('editar');
    d.playback.seek(0);
  }, falaSrc);
  const capsNow = () =>
    ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'caption').sort((a, b) => a.start - b.start).map((c) => ({ id: c.id, start: c.start, end: Math.round((c.start + c.duration) * 1000) / 1000, text: c.text, preset: c.preset })));
  const idle = () => page.waitForFunction(() => document.querySelector('[data-testid=captions]')?.dataset.phase === 'idle' && window.__diretor.autoCaptions.get().phase === 'idle', null, { timeout: 30_000 }).then(() => true).catch(() => false);

  // Já há uma legenda: pergunta antes de trocar.
  let asked = '';
  page.once('dialog', (dl) => {
    asked = dl.message();
    void dl.accept();
  });
  await page.click('[data-testid=captions]');
  await page.click('[data-testid=auto-captions]');
  // Trabalhando, o próprio botão mostra o andamento (e um clique nele cancelaria).
  const andamento = await page
    .waitForFunction(() => /Legendando \d+%/.test(document.querySelector('[data-testid=captions]')?.textContent ?? ''), null, { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (andamento) await shot('legendar-pela-fala-andamento');
  const fim1 = await idle();
  const caps = await capsNow();
  const words = vozSimulada.split(' ');
  const firstHalf = caps.filter((c) => c.end <= 4);
  const secondHalf = caps.filter((c) => c.start >= 5);
  const ordered = caps.every((c, i) => c.end > c.start && (i === 0 || c.start >= caps[i - 1].end - 1e-6));
  const onFrame = caps.every((c) => Math.abs(c.start * 30 - Math.round(c.start * 30)) < 0.05);
  const textOk = (list) => list.map((c) => c.text).join(' ') === words.join(' ');
  check(
    'Legendar pela fala: pergunta antes de trocar, cria as legendas nos trechos com som (nada no silêncio), no quadro, sem sobrepor e com o modelo da legenda que existia',
    fim1 &&
      andamento &&
      /Já há 1 legenda no projeto/.test(asked) &&
      !caps.some((c) => c.id === 'cap_velha') &&
      firstHalf.length >= 2 &&
      secondHalf.length >= 2 &&
      firstHalf.length + secondHalf.length === caps.length &&
      firstHalf[0].start >= 0.2 &&
      textOk(firstHalf) &&
      textOk(secondHalf) &&
      ordered &&
      onFrame &&
      caps.every((c) => c.preset === 'karaoke' && c.text.length <= 38),
    `${JSON.stringify(caps)} · pergunta: ${asked}`,
  );
  await shot('legendar-pela-fala');

  // Um Ctrl+Z volta tudo: as novas saem e a velha volta.
  const undone = await ev(() => {
    window.__diretor.session.undo();
    return window.__diretor.session.project.clips.filter((c) => c.kind === 'caption').map((c) => c.id);
  });
  check('Legendar pela fala é um passo só do desfazer', undone.length === 1 && undone[0] === 'cap_velha', JSON.stringify(undone));
  await ev(() => window.__diretor.session.redo());

  // Com um trecho marcado (I e O), só ele é legendado: as legendas de antes dele ficam como estavam.
  await ev(() => {
    document.activeElement?.blur?.();
    window.__diretor.playback.seek(5);
  });
  await page.keyboard.press('i');
  await ev(() => window.__diretor.playback.seek(9));
  await page.keyboard.press('o');
  await page.click('[data-testid=captions]');
  const marcado = await ev(() => /trecho marcado/.test(document.querySelector('[data-testid=auto-captions]')?.title ?? ''));
  let asked2 = '';
  page.once('dialog', (dl) => {
    asked2 = dl.message();
    void dl.accept();
  });
  await page.click('[data-testid=auto-captions]');
  const fim2 = await idle();
  const caps2 = await capsNow();
  const keptFirst = caps2.filter((c) => c.end <= 4).map((c) => c.id);
  const newSecond = caps2.filter((c) => c.start >= 5);
  check(
    'Legendar pela fala com trecho marcado: troca só as legendas do trecho',
    fim2 && marcado && /no trecho marcado/.test(asked2) && JSON.stringify(keptFirst) === JSON.stringify(firstHalf.map((c) => c.id)) && newSecond.length === secondHalf.length && newSecond.every((c) => !secondHalf.some((o) => o.id === c.id)),
    JSON.stringify({ marcado, asked2, keptFirst, newSecond: newSecond.map((c) => c.id) }),
  );
  await page.keyboard.press('Escape');

  // Vídeo mudo: avisa e não cria nada.
  const semSom = await ev(async () => {
    const d = window.__diretor;
    const s = d.session;
    s.dispatch([{ op: 'updateClip', clipId: 'vid_fala', set: { muted: true } }], 'Mudo');
    const n = s.project.clips.length;
    d.autoCaptions.toggle();
    await new Promise((ok) => setTimeout(ok, 300));
    return { same: s.project.clips.length === n, toast: document.querySelector('.toast')?.textContent ?? '' };
  });
  check('Legendar pela fala sem som: avisa e não mexe no projeto', semSom.same && /Não há som para legendar/.test(semSom.toast), JSON.stringify(semSom));

  // Volta o projeto de antes (o último teste exporta ele).
  await ev(() => {
    const { project, path } = window.__antesDaFala;
    window.__diretor.session.load(project, path);
    window.__diretor.session.dirty = false;
  });
}

// ---------- Vídeo coberto e encaixe da imagem: aviso no clipe, Na frente, Preencher e o que a IA vê ----------
{
  const antes = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath }));
  // Um vídeo azul liso e uma imagem vermelha de 512x288: a proporção do quadro 640x360, só que um pouco menor (no tamanho original sobra uma moldura preta; uma figura pequena no meio do preto não conta como borda).
  const blueMp4 = join(out, 'coberto azul.mp4');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x1030e0:s=640x360:r=30:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', blueMp4]);
  const redJpg = join(out, 'fundo vermelho.jpg');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xe01010:s=512x288', '-frames:v', '1', '-q:v', '2', redJpg]);
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 640, height: 360, fps: 30 };
    d.session.load(p, null);
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths(f), [blueMp4, redJpg]);
  const ids = await ev(() => {
    const s = window.__diretor.session;
    const v = s.project.clips.find((c) => c.kind === 'video');
    const img = s.project.clips.find((c) => c.kind === 'image');
    // A imagem fica do tamanho do vídeo (3 s), por cima dele.
    if (img) s.dispatch([{ op: 'updateClip', clipId: img.id, set: { duration: 3 } }]);
    return { v: v?.id, img: img?.id, fit: img?.fit, size: `${s.project.settings.width}x${s.project.settings.height}` };
  });
  // A cor de um ponto da prévia parada (x, y em fração do quadro).
  const rgbAt = (fx, fy) =>
    ev(([x, y]) => {
      const cv = document.querySelector('[data-testid=preview-canvas]');
      const o = document.createElement('canvas');
      o.width = cv.width;
      o.height = cv.height;
      const g = o.getContext('2d');
      g.drawImage(cv, 0, 0);
      const d = g.getImageData(Math.floor(cv.width * x), Math.floor(cv.height * y), 1, 1).data;
      return [d[0], d[1], d[2]];
    }, [fx, fy]);
  const isRed = ([r, g, b]) => r > 170 && g < 80 && b < 80;
  const isBlue = ([r, g, b]) => b > 150 && r < 90;
  const isBlack = ([r, g, b]) => r < 30 && g < 30 && b < 30;
  await ev(() => window.__diretor.playback.seek(1));
  await settled();
  const tagShown = await page
    .waitForSelector(`[data-clip="${ids.v}"] [data-testid=clip-covered-tag]`, { timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  const zones = await page.locator(`[data-clip="${ids.v}"] [data-testid=covered-zone]`).count();
  const coveredPx = await rgbAt(0.5, 0.5);
  const ctxCovered = await tool('get_context');
  const warnV = (ctxCovered.warnings ?? []).find((w) => w.kind === 'videoCoberto');
  await page.locator(`[data-clip="${ids.v}"]`).scrollIntoViewIfNeeded().catch(() => undefined);
  await shot('video-coberto-1-aviso-no-clipe');
  check(
    'imagem nova com a proporção do quadro entra preenchendo; a de tela cheia esconde o vídeo e o clipe avisa "coberto" (e a IA também)',
    ids.fit === 'fill' && tagShown && zones >= 1 && isRed(coveredPx) && warnV?.clipId === ids.v && warnV?.by?.includes(ids.img) && /"front":true/.test(warnV?.fix ?? ''),
    JSON.stringify({ ids, tagShown, zones, coveredPx, warnV: warnV && { clipId: warnV.clipId, by: warnV.by } }),
  );

  // Escolher o vídeo: Propriedades avisa e "Na frente" põe o vídeo por cima das imagens (um passo de desfazer).
  await ev((id) => window.__diretor.session.setSelection({ clipIds: [id] }), ids.v);
  const warnShown = await page.waitForSelector('[data-testid=video-covered-warn]', { timeout: 5000 }).then(() => true).catch(() => false);
  await page.click('[data-testid=video-order-front]');
  await settled();
  const front = await ev((id) => ({ front: window.__diretor.session.project.clips.find((c) => c.id === id)?.front, label: window.__diretor.session.past.at(-1)?.label }), ids.v);
  const frontPx = await rgbAt(0.5, 0.5);
  const tagGone = await page
    .waitForSelector(`[data-clip="${ids.v}"] [data-testid=clip-covered-tag]`, { state: 'detached', timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  await shot('video-coberto-2-na-frente');
  check(
    'Propriedades do vídeo avisa que ele está coberto; "Na frente" desenha o vídeo por cima da imagem e o aviso some',
    warnShown && front.front === true && front.label === 'Vídeo na frente das imagens' && isBlue(frontPx) && tagGone,
    JSON.stringify({ warnShown, front, frontPx, tagGone }),
  );

  // Encaixe da imagem: sem o vídeo, Original deixa a imagem pequena com borda preta (a IA é avisada); Preencher cobre o quadro.
  await ev((id) => {
    const s = window.__diretor.session;
    s.dispatch([{ op: 'updateTrack', trackId: s.project.tracks.find((t) => t.kind === 'video').id, set: { hidden: true } }], 'Esconder vídeo');
    s.setSelection({ clipIds: [id] });
  }, ids.img);
  await page.waitForSelector('[data-testid=image-fit-original]', { timeout: 5000 });
  await page.click('[data-testid=image-fit-original]');
  await settled();
  const small = await ev((id) => ({ fit: window.__diretor.session.project.clips.find((c) => c.id === id)?.fit ?? 'original', warn: !!document.querySelector('[data-testid=image-fit-warn]') }), ids.img);
  const smallCorner = await rgbAt(0.03, 0.03);
  const smallMiddle = await rgbAt(0.5, 0.5);
  const ctxBorder = await tool('get_context');
  const warnB = (ctxBorder.warnings ?? []).find((w) => w.kind === 'bordaPreta');
  await shot('video-coberto-3-imagem-original');
  await page.click('[data-testid=image-fit-fill]');
  await settled();
  const fillCorner = await rgbAt(0.03, 0.03);
  const ctxFilled = await tool('get_context');
  check(
    'Encaixe Original deixa borda preta (Propriedades e a IA avisam); Preencher cobre o quadro todo',
    small.fit === 'original' && small.warn && isBlack(smallCorner) && isRed(smallMiddle) && warnB?.edges?.length === 4 && /"fit":"fill"/.test(warnB?.fix ?? '') &&
      isRed(fillCorner) && !(ctxFilled.warnings ?? []).some((w) => w.kind === 'bordaPreta'),
    JSON.stringify({ small, smallCorner, smallMiddle, warnB: warnB && { edges: warnB.edges, clipIds: warnB.clipIds }, fillCorner, after: ctxFilled.warnings }),
  );

  // Volta o projeto de antes (o último teste exporta ele).
  await ev(({ project, path }) => {
    window.__diretor.session.load(project, path);
    window.__diretor.session.dirty = false;
  }, antes);
}

// ---------- Vídeo por cima de vídeo: linhas na faixa Vídeo (soltar em cima sobe uma linha), menu e "Por cima, na agulha" ----------
{
  const antes = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath }));
  const blueMp4 = join(out, 'linhas azul.mp4');
  const greenMp4 = join(out, 'linhas verde.mp4');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x1030e0:s=640x360:r=30:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', blueMp4]);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x10c020:s=640x360:r=30:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', greenMp4]);
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.settings = { width: 640, height: 360, fps: 30 };
    d.session.load(p, null);
    d.playback.seek(0);
    d.pages.set('editar');
  });
  await ev((f) => window.__diretor.importPaths(f), [blueMp4, greenMp4]);
  const vids = () => ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'video').map((c) => ({ id: c.id, start: c.start, duration: c.duration, row: c.row ?? 0 })));
  const [blue, green] = await vids();
  const centerRgb = () =>
    ev(() => {
      const cv = document.querySelector('[data-testid=preview-canvas]');
      const o = document.createElement('canvas');
      o.width = cv.width;
      o.height = cv.height;
      const g = o.getContext('2d');
      g.drawImage(cv, 0, 0);
      const d = g.getImageData(Math.floor(cv.width / 2), Math.floor(cv.height / 2), 1, 1).data;
      return [d[0], d[1], d[2]];
    });
  const isGreen = ([r, g, b]) => g > 140 && r < 90 && b < 90;
  const isBlue = ([r, g, b]) => b > 150 && r < 90;
  // Arrastar o verde (colado depois do azul) 1,5 s para trás: ele cai em cima do azul e sobe para a linha de cima.
  const greenEl = page.locator(`[data-clip="${green.id}"]`);
  await greenEl.scrollIntoViewIfNeeded().catch(() => undefined);
  const gb = await greenEl.boundingBox();
  const pps = gb.width / green.duration;
  await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2);
  await page.mouse.down();
  await page.mouse.move(gb.x + gb.width / 2 - 0.75 * pps, gb.y + gb.height / 2, { steps: 4 });
  await page.mouse.move(gb.x + gb.width / 2 - 1.5 * pps, gb.y + gb.height / 2, { steps: 4 });
  await page.mouse.up();
  const [, greenUp] = await vids();
  await ev(() => window.__diretor.playback.seek(2));
  await settled();
  const pxTop = await centerRgb();
  const laneH = await ev(() => Math.round(document.querySelector('.lane[data-lane=video]').getBoundingClientRect().height));
  await shot('video-por-cima-1-linha-de-cima');
  check(
    'vídeo solto em cima de outro sobe para a linha de cima, a faixa Vídeo ganha uma linha e ele aparece por cima na prévia',
    greenUp.row === 1 && Math.abs(greenUp.start - 1.5) < 0.1 && laneH >= 2 * 58 - 1 && isGreen(pxTop),
    JSON.stringify({ greenUp, laneH, pxTop }),
  );

  // Botão direito no azul: "Pôr por cima" leva ele para a primeira linha livre acima (a 2, o verde ocupa a 1 ali).
  const blueEl = page.locator(`[data-clip="${blue.id}"]`);
  await blueEl.scrollIntoViewIfNeeded().catch(() => undefined);
  const bb = await blueEl.boundingBox();
  await blueEl.click({ button: 'right', position: { x: Math.round(bb.width / 3), y: Math.round(bb.height / 2) } });
  await page.getByTestId('clip-menu-row-up').click();
  await settled();
  const blueUp = (await vids()).find((c) => c.id === blue.id);
  const pxBlue = await centerRgb();
  const undoLabel = await ev(() => window.__diretor.session.past.at(-1)?.label);
  check(
    'botão direito › Pôr por cima: o vídeo vai para a linha livre de cima e passa a aparecer por cima (um passo de desfazer)',
    blueUp.row === 2 && isBlue(pxBlue) && undoLabel === 'Pôr o vídeo por cima',
    JSON.stringify({ blueUp, pxBlue, undoLabel }),
  );
  await ev(() => window.__diretor.session.undo());

  // Arrastar o verde (por cima) para baixo, até a linha do azul: ele segue o ponteiro solto (sem trava), o contorno
  // mostra onde cai e, solto, ele fica POR BAIXO do azul (o azul sobe uma linha).
  {
    const gEl = page.locator(`[data-clip="${green.id}"]`);
    await gEl.scrollIntoViewIfNeeded().catch(() => undefined);
    const g0 = await gEl.boundingBox();
    await page.mouse.move(g0.x + 30, g0.y + g0.height / 2);
    await page.mouse.down();
    await page.mouse.move(g0.x + 40, g0.y + g0.height / 2 + 30, { steps: 4 });
    await page.mouse.move(g0.x + 45, g0.y + g0.height / 2 + 61, { steps: 4 });
    const mid = await ev((id) => {
      const el = document.querySelector(`[data-clip="${id}"]`);
      return { floating: el?.hasAttribute('data-floating'), ghosts: document.querySelectorAll('[data-testid=drop-ghost]').length, transform: el?.style.transform ?? '' };
    }, green.id);
    const gMid = await gEl.boundingBox();
    await page.mouse.up();
    await ev(() => window.__diretor.playback.seek(2));
    await settled();
    const rows = Object.fromEntries((await vids()).map((c) => [c.id, c.row]));
    const pxUnder = await centerRgb();
    const label = await ev(() => window.__diretor.session.past.at(-1)?.label);
    const floatLeft = await ev(() => document.querySelectorAll('.timeline [data-floating]').length);
    check(
      'arrastar um vídeo para baixo de outro: ele segue o ponteiro com o contorno de onde cai e fica por baixo (o outro sobe uma linha)',
      mid.floating && mid.ghosts === 1 && Math.abs(gMid.y - (g0.y + 61)) < 6 && rows[green.id] === 0 && rows[blue.id] === 1 && isBlue(pxUnder) && label === 'Pôr o vídeo por baixo' && floatLeft === 0,
      JSON.stringify({ mid, yAndou: Math.round(gMid.y - g0.y), rows, pxUnder, label, floatLeft }),
    );
    await ev(() => window.__diretor.session.undo());
  }

  // Uma imagem (logo laranja) na frente do vídeo: arrastada para baixo da faixa Vídeo vira fundo (faixa Fundo, atrás do
  // vídeo); arrastada de volta para cima, aparece por cima de novo.
  {
    const logoPng = join(out, 'linhas logo.png');
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xe08010:s=360x360', '-frames:v', '1', logoPng]);
    await ev(() => window.__diretor.playback.seek(0.2));
    await ev((f) => window.__diretor.importPaths([f]), logoPng);
    await page.waitForFunction(() => window.__diretor.session.project.clips.some((c) => c.kind === 'image'), null, { timeout: 5000 });
    const logo = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'image'));
    const isOrange = ([r, g, b]) => r > 180 && g > 90 && g < 170 && b < 70;
    const dragTo = async (yOf) => {
      const el = page.locator(`[data-clip="${logo.id}"]`);
      await el.scrollIntoViewIfNeeded().catch(() => undefined);
      const b = await el.boundingBox();
      await page.mouse.move(b.x + 20, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + 20, b.y + b.height / 2 + (b.y < 0 ? 0 : 10), { steps: 3 });
      const lane = await page.locator('.lane[data-lane=video]').boundingBox();
      await page.mouse.move(b.x + 20, yOf(lane), { steps: 6 });
      await page.mouse.up();
      await ev(() => window.__diretor.playback.seek(1));
      await settled();
    };
    await ev(() => window.__diretor.playback.seek(1));
    await settled();
    const pxFront0 = await centerRgb();
    await dragTo((lane) => lane.y + lane.height + 12);
    const back = await ev((id) => ({ behind: !!window.__diretor.session.project.clips.find((c) => c.id === id)?.behind, inBack: !!document.querySelector(`.lane[data-lane=back] [data-clip="${id}"]`), label: window.__diretor.session.past.at(-1)?.label }), logo.id);
    const pxBack = await centerRgb();
    await shot('video-por-cima-2-logo-de-fundo');
    await dragTo((lane) => lane.y - 20);
    const front = await ev((id) => ({ behind: !!window.__diretor.session.project.clips.find((c) => c.id === id)?.behind, inGraphics: !!document.querySelector(`.lane[data-lane=graphics] [data-clip="${id}"]`), backLane: !!document.querySelector('.lane[data-lane=back]') }), logo.id);
    const pxFront = await centerRgb();
    check(
      'imagem arrastada para baixo da faixa Vídeo vai para o fundo (faixa Fundo, atrás do vídeo); para cima, volta a aparecer por cima',
      isOrange(pxFront0) && back.behind && back.inBack && back.label === 'Mandar para o fundo (atrás do vídeo)' && !isOrange(pxBack) && !front.behind && front.inGraphics && !front.backLane && isOrange(pxFront),
      JSON.stringify({ pxFront0, back, pxBack, front, pxFront }),
    );
    await ev((id) => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: id }]), logo.id);
  }

  // Prévia da mídia: "Por cima, na agulha" põe o vídeo começando na agulha, numa linha de cima.
  await ev(() => window.__diretor.playback.seek(0.5));
  await page.getByTestId('tab-media').click();
  await page.locator('[data-testid=media-video]').first().locator('.media-preview-button').click();
  await page.getByTestId('source-add-on-top').click();
  await page.waitForFunction(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'video').length === 3, null, { timeout: 5000 }).catch(() => undefined);
  const added = (await vids()).find((c) => c.id !== blue.id && c.id !== green.id);
  check(
    'prévia da mídia › Por cima, na agulha: o vídeo entra na agulha, por cima do que está embaixo',
    !!added && Math.abs(added.start - 0.5) < 0.01 && added.row >= 1,
    JSON.stringify({ added }),
  );

  await ev(({ project, path }) => {
    window.__diretor.session.load(project, path);
    window.__diretor.session.dirty = false;
  }, antes);
}

// ---------- Formas, peças prontas e visual com keyframe: botão Formas, clique, várias camadas juntas, linha, cor, câmera ----------
// O Bruno quer montar do zero, na tela, o que os vídeos dele mostram: peças de aplicativo, um cursor que clica, uma linha
// que se desenha, cor que muda no tempo e a câmera focando. Tudo aqui é feito pelos botões; o MP4 tem de sair igual.
{
  const antes2 = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath, dirty: window.__diretor.session.dirty }));
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
    d.session.dispatch([{ op: 'addBackground', background: 'cor-preto', at: 0, duration: 4, id: 'pc_fundo', colors: ['#202830'] }]);
  });
  const pick = (ids) =>
    ev((x) => {
      window.__diretor.session.setSelection({ clipIds: x });
    }, ids);
  const at = (id) => page.locator(`[data-testid="${id}"]`);
  const clipOf = (id) => ev((x) => window.__diretor.session.project.clips.find((c) => c.id === x) ?? null, id);
  /** A cor (r, g, b) da prévia num ponto do projeto, a partir do meio do quadro. */
  const colorAt = async (points, t) => {
    if (t !== undefined) await ev((x) => window.__diretor.playback.seek(x), t);
    await settled();
    return ev((pts) => {
      const cv = document.querySelector('[data-testid=preview-canvas]');
      const img = document.createElement('canvas');
      img.width = 1280;
      img.height = 720;
      const g = img.getContext('2d');
      g.drawImage(cv, 0, 0, 1280, 720);
      return pts.map(([x, y]) => [...g.getImageData(Math.round(640 + x), Math.round(360 + y), 1, 1).data.slice(0, 3)]);
    }, points);
  };
  const near = (a, b, tol = 14) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  const addPiece = async (tab, id) => {
    await openAdd(tab);
    await page.click(`[data-testid=shape-${id}]`);
    await page.waitForFunction(() => !document.querySelector('[data-testid=shape-gallery]'), null, { timeout: 5000 });
    return ev(() => [...window.__diretor.session.selection.clipIds][0]);
  };

  // A galeria: cada quadradinho desenha a forma dele.
  const tiles = {};
  for (const tab of ['formas', 'desenhos', 'pecas', 'vidro']) {
    await openAdd(tab);
    await page.waitForTimeout(500);
    tiles[tab] = await ev(() =>
      [...document.querySelectorAll('[data-testid=shape-gallery] canvas')].map((c) => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const seen = new Set();
        for (let i = 0; i < d.length; i += 16) seen.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4));
        return seen.size;
      }),
    );
  }
  await shot('formas-1-galeria');
  await page.keyboard.press('Escape');
  check(
    'Adicionar: formas, desenhos, peças de aplicativo e vidros aparecem desenhados (nenhum quadradinho vazio)',
    tiles.formas.length >= 9 && tiles.desenhos.length >= 8 && tiles.pecas.length >= 11 && tiles.vidro.length >= 8 && Object.values(tiles).flat().every((n) => n > 1),
    JSON.stringify(tiles),
  );

  // Um botão, um cursor em cima dele e o clique na agulha.
  const bt = await addPiece('pecas', 'botao');
  const cur = await addPiece('pecas', 'cursor');
  const parts = await ev((id) => window.__diretor.session.project.clips.filter((c) => c.parentId === id).map((c) => c.kind), bt);
  await ev(() => window.__diretor.playback.seek(1));
  await pick([cur]);
  await page.selectOption('[data-testid=click-target]', bt);
  const beforeClick = await ev(() => window.__diretor.session.project.clips.length);
  await page.click('[data-testid=click-now]');
  const clicked = await ev(
    ([a, b]) => {
      const cs = window.__diretor.session.project.clips;
      const keys = (id) => cs.find((c) => c.id === id).props.scale?.keyframes.length ?? 0;
      return { n: cs.length, cursor: keys(a), botao: keys(b) };
    },
    [cur, bt],
  );
  await ev(() => window.__diretor.playback.seek(1.15));
  await settled();
  await shot('formas-2-clique');
  check(
    'peças prontas: o botão entra como grupo (fundo e texto), e "Clicar na agulha" aperta o cursor e o botão e abre o anel, tudo em pontos editáveis',
    parts.length >= 2 && parts.includes('title') && parts.includes('shape') && clicked.n === beforeClick + 1 && clicked.cursor >= 3 && clicked.botao >= 3,
    JSON.stringify({ parts, beforeClick, clicked }),
  );

  // Vidro (liquid glass): a peça pronta entorta o que está atrás, a luz dá a volta na borda e a placa mostra o mesmo.
  {
    const gl = await addPiece('vidro', 'vidro-liquido');
    const glass = () => ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id), gl);
    const made = await glass();
    await page.click('[data-testid=glass-spin]');
    const spun = (await glass()).props.glassLight?.keyframes.map((k) => k.v) ?? [];
    await page.click('[data-testid=glass-escuro]');
    const dark = (await glass()).shape;
    // Listras atrás dele, para haver o que entortar; e a mesma forma na vista inclinada do 3D.
    const both = async (name) => {
      await ev(() => window.__diretor.playback.seek(1.5));
      await settled();
      const b = await ev(() => window.__diretor.compareCompositors(1));
      if (!b) return null;
      const files = ['placa', 'canvas'].map((k) => join(out, `vidro-${name}-${k}.png`));
      [b.gl, b.cpu].forEach((u, i) => writeFileSync(files[i], Buffer.from(u.split(',')[1], 'base64')));
      return { cpu: files[1], db: psnr(...files) };
    };
    await ev((id) => {
      const s = window.__diretor.session;
      s.dispatch([
        // (A sombra das peças de antes levaria o quadro para o canvas comum.)
        ...s.project.clips.filter((c) => c.id !== 'pc_fundo' && c.id !== id && !c.parentId).map((c) => ({ op: 'removeClip', clipId: c.id })),
        { op: 'addBackground', background: 'listras', at: 0, duration: 4, id: 'pc_listras' },
        { op: 'updateClip', clipId: id, set: { shape: { glass: { blur: 0, bend: 100, tint: 0 } } } },
      ]);
    }, gl);
    const flat = await both('plano');
    await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { threeD: true } }, { op: 'setProperty', clipId: id, prop: 'rotY', value: 40 }]), gl);
    const tilted = await both('3d');
    await pick([gl]);
    await page.click('[data-testid=glass-off]');
    const off = await glass();
    await ev((id) => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: id }]), gl);
    const none = await both('sem');
    await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'pc_listras' }]));
    check(
      'vidro: a peça pronta, "Dar uma volta" na luz, trocar o modelo e tirar o vidro',
      made.shape.glass?.bend === 100 && spun.length === 2 && spun[1] - spun[0] === 360 && dark.color === '#0b0f14' && dark.glass.tint === 50 && !off.shape.glass,
      JSON.stringify({ made: made.shape, spun, dark, off: off.shape }),
    );
    if (flat && tilted && none) {
      const bent = psnr(flat.cpu, none.cpu);
      check('vidro: entorta o que está atrás, e tocando (placa de vídeo) sai igual ao quadro parado, plano e no 3D', bent < 30 && flat.db > 38 && tilted.db > 38, JSON.stringify({ bent, plano: flat.db, em3d: tilted.db }));
    } else skip('vidro na placa de vídeo', 'sem WebGL neste sistema');
  }

  // Três formas escolhidas: alinhar, mesmo vão e uma depois da outra.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      ...s.project.clips.filter((c) => c.id !== 'pc_fundo' && !c.parentId).map((c) => ({ op: 'removeClip', clipId: c.id })),
      ...[
        ['a', -400, -200, '#e04040'],
        ['b', -100, 40, '#40c060'],
        ['c', 350, 180, '#4060e0'],
      ].flatMap(([k, x, y, color]) => [
        { op: 'addClip', clip: { kind: 'shape', id: `pc_${k}`, start: 0, duration: 4, shape: { type: 'rect', width: 120, height: 120, color } } },
        { op: 'setProperty', clipId: `pc_${k}`, prop: 'x', value: x },
        { op: 'setProperty', clipId: `pc_${k}`, prop: 'y', value: y },
      ]),
    ]);
    window.__diretor.playback.seek(1);
  });
  await pick(['pc_a', 'pc_b', 'pc_c']);
  await page.waitForSelector('[data-testid=multi-panel]');
  await shot('formas-3-varias');
  await page.click('[data-testid=multi-middle]');
  await page.click('[data-testid=multi-dist-x]');
  await page.locator('[data-testid=multi-panel] .field:has([data-testid=multi-stagger]) input').fill('0.5');
  await page.keyboard.press('Tab');
  await page.click('[data-testid=multi-stagger]');
  await page.click('[data-testid=multi-end]');
  const joint = await ev(() => ['a', 'b', 'c'].map((k) => window.__diretor.session.project.clips.find((c) => c.id === `pc_${k}`)).map((c) => ({ x: c.props.x?.value ?? 0, y: c.props.y?.value ?? 0, start: c.start, end: c.start + c.duration })));
  check(
    'várias camadas escolhidas: alinhar no meio, o mesmo vão, entrar uma depois da outra (0,5 s) e acabar juntas',
    joint.every((c) => Math.abs(c.y - joint[0].y) < 0.6) &&
      Math.abs(joint[1].x - joint[0].x - (joint[2].x - joint[1].x)) < 1 &&
      Math.abs(joint[1].start - joint[0].start - 0.5) < 0.02 && Math.abs(joint[2].start - joint[0].start - 1) < 0.02 &&
      Math.abs(joint[0].end - joint[2].end) < 0.02,
    JSON.stringify(joint),
  );

  // O mesmo número em todas: somar 40 em X e pôr 2 em Na frente.
  await page.selectOption('[data-testid=multi-value-prop]', 'x');
  await page.locator('[data-testid=multi-value]').fill('40');
  await page.click('[data-testid=multi-value-apply]');
  await page.selectOption('[data-testid=multi-value-prop]', 'level');
  await page.click('[data-testid=multi-value-set]');
  await page.locator('[data-testid=multi-value]').fill('2');
  await page.click('[data-testid=multi-value-apply]');
  const many = await ev(() => ['a', 'b', 'c'].map((k) => window.__diretor.session.project.clips.find((c) => c.id === `pc_${k}`)).map((c) => [c.props.x?.value ?? 0, c.level]));
  check('Mudar em todas: soma 40 na posição de cada uma e põe o mesmo Na frente', many.every(([x, level], i) => Math.abs(x - joint[i].x - 40) < 0.01 && level === 2), JSON.stringify({ many, joint }));

  // Grupo meio transparente: as camadas dele se juntam antes (o verde da frente não deixa ver o vermelho de trás).
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      ...['a', 'b'].map((k) => ({ op: 'updateClip', clipId: `pc_${k}`, set: { start: 0, duration: 4, level: 0 } })),
      ...['a', 'b'].flatMap((k) => ['x', 'y'].map((prop) => ({ op: 'setProperty', clipId: `pc_${k}`, prop, value: 0 }))),
      { op: 'updateClip', clipId: 'pc_a', set: { shape: { width: 300 } } },
      { op: 'group', clipIds: ['pc_a', 'pc_b'], id: 'pc_g' },
      { op: 'setProperty', clipId: 'pc_g', prop: 'opacity', value: 0.5 },
    ]);
  });
  const [alone, over, bare] = await colorAt([[120, 0], [0, 0], [500, 0]], 1);
  const halfOf = (c, full) => near(c, full.map((v, i) => (v + bare[i]) / 2), 24);
  check('opacidade do grupo: ele some como uma peça só', halfOf(alone, [224, 64, 64]) && halfOf(over, [64, 192, 96]), JSON.stringify({ alone, over, bare }));
  await ev(() => window.__diretor.session.dispatch([{ op: 'ungroup', clipId: 'pc_g' }, { op: 'setProperty', clipId: 'pc_a', prop: 'opacity', value: 1 }, { op: 'updateClip', clipId: 'pc_a', set: { shape: { width: 120 } } }]));

  // ---- Grupo como peça só, 3D e degradê (pedidos do anúncio 3) ----
  // As formas de antes saem da imagem enquanto isto roda (voltam no fim).
  const gpHide = (v) => ev((value) => window.__diretor.session.dispatch(['pc_a', 'pc_b', 'pc_c'].filter((id) => window.__diretor.session.project.clips.some((c) => c.id === id)).map((clipId) => ({ op: 'setProperty', clipId, prop: 'opacity', value }))), v);
  await gpHide(0);
  await ev(() => {
    const s = window.__diretor.session;
    const box = (id, x, w, color) => [
      { op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 4, shape: { type: 'rect', width: w, height: 300, color } } },
      { op: 'setProperty', clipId: id, prop: 'x', value: x },
    ];
    s.dispatch([...box('gp_a', -100, 400, '#e04040'), ...box('gp_b', 150, 200, '#40c060'), { op: 'group', clipIds: ['gp_a', 'gp_b'], id: 'gp_g', name: 'Peça' }]);
  });
  const gpAt = () => colorAt([[-200, 0], [75, 0], [220, 0], [-280, -130], [500, 0]], 1);
  const [gpRed, gpGreen, , , gpBare] = await gpAt();
  // Recortar pela forma, pelo painel do grupo: o verde só aparece dentro do vermelho.
  await pick(['gp_g']);
  await page.waitForSelector('[data-testid=group-piece]');
  await page.selectOption('[data-testid=group-clip-by]', 'gp_a');
  const gpClip = await gpAt();
  check(
    'grupo › Recortar pela forma: a forma continua aparecendo e as outras camadas só aparecem dentro dela',
    (await clipOf('gp_g')).group.clipBy === 'gp_a' && near(gpClip[0], gpRed) && near(gpClip[1], gpGreen) && near(gpClip[2], gpBare) && !near(gpGreen, gpBare, 40),
    JSON.stringify({ gpClip, gpRed, gpGreen, gpBare }),
  );
  await shot('grupo-peca-1-recortar-pela-forma');
  // Máscara no grupo: vale para o desenho de todas as camadas juntas e anda com o grupo.
  await page.selectOption('[data-testid=group-clip-by]', '');
  await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'gp_g', set: { mask: { shape: 'ellipse' } } }, { op: 'setProperty', clipId: 'gp_g', prop: 'maskW', value: 30 }, { op: 'setProperty', clipId: 'gp_g', prop: 'maskH', value: 30 }]));
  const gpMask = await gpAt();
  await ev(() => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 'gp_g', prop: 'x', value: -200 }]));
  const gpMoved = await colorAt([[-200, 0], [75, 0]], 1);
  check(
    'grupo › Máscara: corta o grupo inteiro (os cantos somem, o meio fica) e anda junto com ele',
    near(gpMask[1], gpGreen) && near(gpMask[3], gpBare) && near(gpMask[2], gpBare) && near(gpMoved[0], gpRed) && near(gpMoved[1], gpBare),
    JSON.stringify({ gpMask, gpMoved, gpRed, gpGreen, gpBare }),
  );
  await page.waitForSelector('[data-testid=mask-section]');
  await shot('grupo-peca-2-mascara');
  // Sombra e opacidade animada de dentro: o grupo com sombra continua mostrando a camada que some sozinha.
  await ev(() =>
    window.__diretor.session.dispatch([
      { op: 'setProperty', clipId: 'gp_g', prop: 'x', value: 0 },
      { op: 'setMask', clipId: 'gp_g', remove: true },
      { op: 'updateClip', clipId: 'gp_g', set: { shadow: { x: 0, y: 60, blur: 0, power: 100, color: '#ffffff' } } },
      { op: 'setKeyframe', clipId: 'gp_b', prop: 'opacity', t: 0, v: 1, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'gp_b', prop: 'opacity', t: 2, v: 0 },
    ]),
  );
  const gpShadow = await colorAt([[-200, 180], [75, 0], [200, 0]], 3);
  check(
    'grupo › Sombra: uma só, do contorno do conjunto, e a camada de dentro que some com ◆ some de verdade',
    near(gpShadow[0], [255, 255, 255]) && near(gpShadow[1], gpRed) && near(gpShadow[2], gpBare),
    JSON.stringify({ gpShadow, gpRed, gpBare }),
  );
  // 3D: camada nova dentro de um grupo 3D entra inclinada com ele; cor com transparência vale no 3D.
  await ev(() =>
    window.__diretor.session.dispatch([
      { op: 'updateClip', clipId: 'gp_g', set: { shadow: null, threeD: true } },
      { op: 'addClip', clip: { kind: 'shape', id: 'gp_c', start: 0, duration: 4, parentId: 'gp_g', shape: { type: 'rect', width: 200, height: 200, color: '#ffffff40' } } },
      { op: 'setProperty', clipId: 'gp_c', prop: 'x', value: -200 },
      { op: 'setProperty', clipId: 'gp_c', prop: 'z', value: 2 },
    ]),
  );
  const gp3d = await colorAt([[-200, 0]], 1);
  const gpMix = gpRed.map((v) => Math.round(v + (255 - v) * (0x40 / 255)));
  check(
    '3D › camada nova num grupo 3D entra no espaço dele, e a cor com transparência (#ffffff40) continua transparente',
    (await clipOf('gp_c')).threeD === true && near(gp3d[0], gpMix, 12),
    JSON.stringify({ gp3d, gpMix, threeD: (await clipOf('gp_c')).threeD }),
  );
  // Degradê redondo: Centro, Alcance e Lugar da cor do meio aparecem com o Redondo ligado.
  await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'gp_g' }, { op: 'addClip', clip: { kind: 'shape', id: 'gp_r', start: 0, duration: 4, shape: { type: 'rect', width: 600, height: 400, color: '#ffffff', color2: '#000000', radial: true } } }]));
  await pick(['gp_r']);
  await page.waitForSelector('[data-testid=look-shapeRadialX]');
  const gpMid = await colorAt([[0, 0], [250, 0]], 1);
  await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'gp_r', set: { shape: { radialX: 250, radialReach: 600 } } }]));
  const gpOff = await colorAt([[0, 0], [250, 0]], 1);
  check(
    'degradê redondo › Centro X e Alcance: o claro vai para onde o centro está',
    gpMid[0][0] > 240 && gpMid[1][0] < 80 && gpOff[1][0] > 240 && gpOff[0][0] > 120 && gpOff[0][0] < 180,
    JSON.stringify({ gpMid, gpOff }),
  );
  await shot('grupo-peca-3-degrade-centro');
  // Zoom constante com a curva: o botão na janela da curva do Tamanho.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      { op: 'updateClip', clipId: 'gp_r', set: { shape: { color2: '' } } },
      { op: 'setKeyframe', clipId: 'gp_r', prop: 'scale', t: 0, v: 4, ease: 'custom', curve: [0.83, 0, 0.17, 1] },
      { op: 'setKeyframe', clipId: 'gp_r', prop: 'scale', t: 2, v: 1 },
    ]);
    const c = s.project.clips.find((x) => x.id === 'gp_r');
    s.setSelection({ clipIds: ['gp_r'], keyframe: { clipId: 'gp_r', prop: 'scale', keyframeId: c.props.scale.keyframes[0].id } });
  });
  const gpCurve = page.getByTestId('inspector-keyframe').getByTestId('curve-picker');
  await gpCurve.scrollIntoViewIfNeeded();
  await gpCurve.click();
  await page.getByTestId('inspector-keyframe').getByTestId('curve-even').click();
  await shot('grupo-peca-4-zoom-constante');
  const gpEven = await ev(() => {
    const c = window.__diretor.session.project.clips.find((x) => x.id === 'gp_r');
    return { even: c.props.scale.keyframes[0].even, ease: c.props.scale.keyframes[0].ease };
  });
  // No meio do trecho, a curva vale 0,5: o tamanho é a média geométrica (2), não a comum (2,5). A forma tem 600 de largura.
  const gpZoom = await colorAt([[560, 0], [620, 0]], 1);
  check(
    'Zoom constante com esta curva: liga no trecho, guarda a curva própria e o tamanho do meio é o da proporção (4 → 1 passa por 2)',
    gpEven.even === true && gpEven.ease === 'custom' && gpZoom[0][0] > 200 && gpZoom[1][0] < 80,
    JSON.stringify({ gpEven, gpZoom }),
  );
  await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'gp_r' }]));

  // Onda em círculo (pedido 2 do anúncio 3): duas cenas vivas, criada pela tela com dois cliques.
  await ev(() => {
    const s = window.__diretor.session;
    const box = (id, color, start) => ({ op: 'addClip', clip: { kind: 'shape', id, start, duration: 3, shape: { type: 'rect', width: 1280, height: 720, color } } });
    s.dispatch([
      box('on_a', '#e04040', 0),
      { op: 'addClip', clip: { kind: 'title', id: 'on_ta', text: 'IIIIIIII', start: 0, duration: 3, style: { fontSize: 200, color: '#ffffff', shadow: false } } },
      { op: 'setProperty', clipId: 'on_ta', prop: 'x', value: 420 },
      { op: 'group', clipIds: ['on_a', 'on_ta'], id: 'on_ga', name: 'Cena vermelha' },
      box('on_b', '#4060e0', 1),
    ]);
    s.setSelection({ clipIds: ['on_ga', 'on_b'] });
  });
  await page.click('[data-testid=multi-wave]');
  await page.waitForSelector('[data-testid=wave-panel]');
  const onda = await ev(() => {
    const s = window.__diretor.session;
    const c = s.project.clips.find((x) => x.wave);
    return c ? { id: c.id, start: c.start, duration: c.duration, out: c.wave.out, in: c.wave.in, level: c.level, chosen: s.selection.clipIds[0] === c.id } : null;
  });
  check(
    'Onda em círculo: com duas camadas escolhidas, o botão cria a onda no começo da segunda (0,95 s), por cima das duas, e abre o painel dela',
    !!onda && onda.out === 'on_ga' && onda.in === 'on_b' && onda.start === 1 && onda.duration === 0.95 && onda.level >= 1 && onda.chosen,
    JSON.stringify(onda),
  );
  // Sem anel, curva reta e raio final 1000: na metade (1,475 s) o círculo tem 500 de raio.
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { wave: { radius: 1000, ease: 'linear', ring: false } } }]), onda.id);
  const ondaAntes = await colorAt([[0, 0], [600, 300]], 0.5);
  const ondaMeio = await colorAt([[0, 0], [300, 250], [600, 300]], 1.475);
  const ondaDepois = await colorAt([[0, 0], [600, 300]], 2.5);
  const [ondaRed, ondaBlue] = [[224, 64, 64], [64, 96, 224]];
  check(
    'Onda em círculo: antes só a cena que sai, no meio a nova só dentro do círculo e a antiga só fora, depois só a que entra',
    ondaAntes.every((c) => near(c, ondaRed)) && near(ondaMeio[0], ondaBlue) && near(ondaMeio[1], ondaBlue) && near(ondaMeio[2], ondaRed) && ondaDepois.every((c) => near(c, ondaBlue)),
    JSON.stringify({ ondaAntes, ondaMeio, ondaDepois }),
  );
  // A cena que sai continua viva: mudar a cor do texto dela no meio da onda muda a imagem (só fora do círculo).
  const ondaLetters = Array.from({ length: 60 }, (_, i) => [300 + i * 5, 0]);
  const ondaCount = (list, test) => list.filter(test).length;
  const ondaWhite = (c) => c[0] > 200 && c[1] > 200 && c[2] > 200;
  const ondaGreen = (c) => c[1] > 200 && c[0] < 90 && c[2] < 90;
  const ondaTxt1 = await colorAt(ondaLetters, 1.19);
  await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'on_ta', set: { style: { color: '#00ff00' } } }]));
  const ondaTxt2 = await colorAt(ondaLetters, 1.19);
  check(
    'Onda em círculo: mudar o texto da cena que sai muda a imagem durante a onda',
    ondaCount(ondaTxt1, ondaWhite) > 5 && ondaCount(ondaTxt1, ondaGreen) === 0 && ondaCount(ondaTxt2, ondaGreen) > 5 && ondaCount(ondaTxt2, ondaWhite) === 0,
    JSON.stringify({ antes: [ondaCount(ondaTxt1, ondaWhite), ondaCount(ondaTxt1, ondaGreen)], depois: [ondaCount(ondaTxt2, ondaWhite), ondaCount(ondaTxt2, ondaGreen)] }),
  );
  // Pelo painel: o anel de luz na borda do círculo e o sentido Fechar (a cena que sai fica dentro).
  await page.click('[data-testid=wave-ring]');
  const ondaAnel = await colorAt([[431, 249], [0, 0]], 1.475);
  await shot('onda-1-painel');
  await page.click('[data-testid=wave-ring]');
  await page.click('[data-testid=wave-close]');
  const ondaFecha = await colorAt([[0, 0], [600, 300]], 1.475);
  const ondaSpec = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id)?.wave, onda.id);
  check(
    'Onda em círculo: o anel acende a borda do círculo, e Fechar deixa a cena que sai dentro dele',
    ondaAnel[0][1] > 140 && near(ondaAnel[1], ondaBlue) && ondaSpec.close === true && ondaSpec.ring === false && near(ondaFecha[0], ondaRed) && near(ondaFecha[1], ondaBlue),
    JSON.stringify({ ondaAnel, ondaFecha, ondaSpec }),
  );
  // Rastro ao andar na onda: em 1,475 s o círculo tem 500 de raio e a borda, um corte seco, vira uma faixa misturada.
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { wave: { close: false } } }]), onda.id);
  const ondaBorda = [[-494, 0], [-506, 0], [-400, 0], [-600, 0]];
  const ondaSeca = await colorAt(ondaBorda, 1.475);
  await page.getByTestId('wave-motion-blur').scrollIntoViewIfNeeded();
  await page.fill('[data-testid=wave-motion-blur]', '100');
  await page.press('[data-testid=wave-motion-blur]', 'Enter');
  const ondaRastro = await colorAt(ondaBorda, 1.475);
  const ondaBlur = await ev((id) => window.__diretor.session.project.clips.find((c) => c.id === id)?.motionBlur, onda.id);
  await shot('onda-1-rastro');
  const ondaMix = (c) => c[0] > 90 && c[0] < 200 && c[2] > 90 && c[2] < 200;
  check(
    'Onda em círculo: Rastro ao andar no painel borra a borda no caminho que ela andou no quadro, e o resto fica igual',
    ondaBlur === 100 && near(ondaSeca[0], ondaBlue) && near(ondaSeca[1], ondaRed) && ondaMix(ondaRastro[0]) && ondaMix(ondaRastro[1]) && near(ondaRastro[2], ondaBlue) && near(ondaRastro[3], ondaRed),
    JSON.stringify({ ondaSeca, ondaRastro, ondaBlur }),
  );
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { motionBlur: 0 } }]), onda.id);
  // Pontos que se afastam da onda (pedido 5): o fundo de pontos da cena que sai reage à onda escolhida no painel dele.
  await ev((id) => {
    const s = window.__diretor.session;
    s.dispatch([
      { op: 'updateClip', clipId: id, set: { wave: { close: false } } },
      { op: 'updateClip', clipId: 'on_a', set: { shape: { pattern: { type: 'dots', color: '#ffffff', size: 100, width: 20 } } } },
    ]);
    s.setSelection({ clipIds: ['on_a'] });
  }, onda.id);
  // Em 1,19 s o círculo tem 200 de raio. O ponto em (0, 300) está a 100 da borda: com a faixa de 300, anda 44 px para fora.
  const pontosParado = await colorAt([[0, 300], [0, 344]], 1.19);
  await page.getByTestId('dots-react').scrollIntoViewIfNeeded();
  await page.selectOption('[data-testid=dots-react]', onda.id);
  await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'on_a', set: { shape: { pattern: { react: { force: 60, grow: 0, glow: 0 } } } } }]));
  const pontosReage = await colorAt([[0, 300], [0, 344]], 1.19);
  await shot('onda-2-pontos');
  const pontosSpec = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'on_a')?.shape.pattern?.react);
  const pontosFora = await colorAt([[0, 300]], 0.5);
  const ondaWhite3 = (c) => c[0] > 200 && c[1] > 200 && c[2] > 200;
  check(
    'Pontos que se afastam da onda: Reagir a liga no painel, o ponto perto da borda do círculo anda para fora (60 × 0,74 = 44 px) e fica no lugar fora da hora da onda',
    ondaWhite3(pontosParado[0]) && near(pontosParado[1], ondaRed) && near(pontosReage[0], ondaRed) && ondaWhite3(pontosReage[1]) && pontosSpec?.band === 300 && ondaWhite3(pontosFora[0]),
    JSON.stringify({ pontosParado, pontosReage, pontosSpec, pontosFora }),
  );
  // Apagar uma das cenas leva a onda junto.
  const ondaFim = await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([{ op: 'removeClip', clipId: 'on_b' }]);
    const left = s.project.clips.some((c) => c.wave);
    for (const id of ['on_ta', 'on_a', 'on_ga']) if (s.project.clips.some((c) => c.id === id)) s.dispatch([{ op: 'removeClip', clipId: id }]);
    return { left, rest: s.project.clips.filter((c) => c.id.startsWith('on_')).length };
  });
  check('Onda em círculo: apagar uma das cenas apaga a onda', ondaFim.left === false && ondaFim.rest === 0, JSON.stringify(ondaFim));
  // Uma frase virando a outra (pedido 4 do anúncio 3): dois títulos comuns ligados pela tela.
  await ev(() => {
    const s = window.__diretor.session;
    const t = (id, start, duration, x) => [
      { op: 'addClip', clip: { kind: 'title', id, text: 'IIII', start, duration, style: { fontSize: 200, color: '#ffffff', shadow: false } } },
      { op: 'setProperty', clipId: id, prop: 'x', value: x },
    ];
    s.dispatch([...t('fr_a', 0, 4, -300), ...t('fr_b', 2, 2, 300)]);
    s.setSelection({ clipIds: ['fr_b', 'fr_a'] });
  });
  await page.click('[data-testid=multi-morph]');
  await page.waitForSelector('[data-testid=morph-section]');
  const frase = await ev(() => {
    const s = window.__diretor.session;
    return { from: s.project.clips.find((c) => c.id === 'fr_b')?.morph?.from, chosen: s.selection.clipIds.join() };
  });
  check('Uma frase virando a outra: com dois títulos escolhidos, o botão liga o que começa depois ao que começa antes e abre o painel dele', frase.from === 'fr_a' && frase.chosen === 'fr_b', JSON.stringify(frase));
  // Brancos numa fileira de 240 px em volta de x (a linha do meio do texto).
  const fraseRow = (x) => Array.from({ length: 60 }, (_, i) => [x - 120 + i * 4, 0]);
  const fraseCount = async (x, t) => (await colorAt(fraseRow(x), t)).filter((c) => c[0] > 200 && c[1] > 200 && c[2] > 200).length;
  const fraseAntes = [await fraseCount(-300, 1.5), await fraseCount(300, 1.5)];
  const fraseComeco = [await fraseCount(-300, 2), await fraseCount(300, 2)];
  const fraseDepois = [await fraseCount(-300, 3.5), await fraseCount(300, 3.5)];
  check(
    'Uma frase virando a outra: antes e no primeiro quadro só a frase de antes; depois só a nova (a de antes some, mesmo ainda na linha do tempo)',
    fraseAntes[0] > 5 && fraseAntes[1] === 0 && fraseComeco[0] === fraseAntes[0] && fraseComeco[1] === 0 && fraseDepois[0] === 0 && fraseDepois[1] === fraseAntes[0],
    JSON.stringify({ fraseAntes, fraseComeco, fraseDepois }),
  );
  // As letras iguais estão a 600 px: com a distância máxima de 260 elas saem e entram; com 2000, andam (no meio do caminho em 2,26 s).
  const fraseLonge = await fraseCount(0, 2.2667);
  await ev(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'fr_b', set: { morph: { reach: 2000 } } }]));
  const frasePerto = await fraseCount(0, 2.2667);
  await shot('frase-1-painel');
  check('Uma frase virando a outra: dentro da distância máxima as letras iguais andam até o lugar novo', fraseLonge === 0 && frasePerto > 5, JSON.stringify({ fraseLonge, frasePerto }));
  // Mudar o texto da frase nova refaz a passagem; o 3D é recusado com aviso; Tirar devolve os dois títulos comuns.
  const fraseFim = await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([{ op: 'updateClip', clipId: 'fr_b', set: { text: 'OOOO' } }]);
    const r = s.dispatch([{ op: 'updateClip', clipId: 'fr_b', set: { threeD: true } }]);
    return { refused: r.ok ? '' : r.message };
  });
  const fraseOutra = await fraseCount(0, 2.2667);
  await page.getByTestId('morph-off').scrollIntoViewIfNeeded();
  await page.click('[data-testid=morph-off]');
  const fraseSolta = [await fraseCount(-300, 3.5), await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'fr_b')?.morph ?? null)];
  check(
    'Uma frase virando a outra: com outro texto as letras deixam de andar, o 3D é recusado com aviso, e Tirar devolve os dois títulos',
    fraseOutra === 0 && /3D/.test(fraseFim.refused) && fraseSolta[0] === fraseAntes[0] && fraseSolta[1] === null,
    JSON.stringify({ fraseOutra, fraseFim, fraseSolta }),
  );
  await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'fr_a' }, { op: 'removeClip', clipId: 'fr_b' }]));
  await gpHide(1);


  // Na frente: o texto fica por cima de toda forma, até alguém trazer a forma.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      { op: 'removeClip', clipId: 'pc_b' },
      { op: 'removeClip', clipId: 'pc_c' },
      { op: 'updateClip', clipId: 'pc_a', set: { start: 0, duration: 4, shape: { width: 500, height: 300 } } },
      { op: 'setProperty', clipId: 'pc_a', prop: 'x', value: 0 },
      { op: 'setProperty', clipId: 'pc_a', prop: 'y', value: 0 },
      { op: 'addClip', clip: { kind: 'title', id: 'pc_t', text: 'IIIIIIII', start: 0, duration: 4, style: { fontSize: 200, color: '#ffffff', shadow: false } } },
    ]);
  });
  const whites = async () => {
    const row = await colorAt(Array.from({ length: 80 }, (_, i) => [-160 + i * 4, 0]), 1);
    return row.filter((c) => near(c, [255, 255, 255], 40)).length;
  };
  const textOver = await whites();
  await pick(['pc_a']);
  await at('layer-front').click();
  const shapeOver = await whites();
  await at('layer-front-off').click();
  const textBack = await whites();
  check('Na frente: a forma escolhida cobre o texto, e tirar devolve o texto por cima', textOver > 10 && shapeOver === 0 && textBack === textOver, JSON.stringify({ textOver, shapeOver, textBack }));

  // Cor com keyframe, pelo ◆ de Propriedades: vermelho no começo, azul em 2 s, e o meio do caminho no meio do tempo.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([{ op: 'removeClip', clipId: 'pc_t' }, { op: 'updateClip', clipId: 'pc_a', set: { shape: { color: '#ff0000' } } }]);
    window.__diretor.playback.seek(0);
  });
  await pick(['pc_a']);
  await page.click('button[data-testid=look-shapeColor-kf]');
  await ev(() => window.__diretor.playback.seek(2));
  await page.locator('[data-testid=look-shapeColor] input[type=color]').fill('#0000ff');
  await page.waitForFunction(() => window.__diretor.session.project.clips.find((c) => c.id === 'pc_a').props.shapeColor?.keyframes.length === 2, null, { timeout: 5000 }).catch(() => null);
  const [red] = await colorAt([[0, 0]], 0);
  const [mix] = await colorAt([[0, 0]], 1);
  const [blue] = await colorAt([[0, 0]], 2);
  check('cor com keyframe pelo ◆: começa vermelha, acaba azul e no meio do tempo é a mistura', near(red, [255, 0, 0]) && near(blue, [0, 0, 255]) && mix[0] > 60 && mix[2] > 60 && mix[1] < 40, JSON.stringify({ red, mix, blue }));

  // Linha: arrastar a ponta na prévia; soltar em cima de uma camada prende; a linha acompanha.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      { op: 'updateClip', clipId: 'pc_a', set: { shape: { width: 160, height: 120 } } },
      { op: 'setProperty', clipId: 'pc_a', prop: 'x', value: 380 },
      { op: 'setProperty', clipId: 'pc_a', prop: 'y', value: 150 },
    ]);
    window.__diretor.playback.seek(1);
  });
  const ln = await addPiece('formas', 'linha');
  await page.waitForSelector('[data-testid=line-point-1]');
  const canvasBox = await page.locator('[data-testid=preview-canvas]').boundingBox();
  const onScreen = (x, y) => [canvasBox.x + ((640 + x) / 1280) * canvasBox.width, canvasBox.y + ((360 + y) / 720) * canvasBox.height];
  const dragPoint = async (i, x, y) => {
    const b = await page.locator(`[data-testid=line-point-${i}]`).boundingBox();
    const [tx, ty] = onScreen(x, y);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move((b.x + tx) / 2, (b.y + ty) / 2, { steps: 4 });
    await page.mouse.move(tx, ty, { steps: 6 });
    await page.mouse.up();
  };
  await dragPoint(0, -420, -200);
  const free = (await clipOf(ln)).shape;
  await dragPoint(1, 380, 150);
  const tied = (await clipOf(ln)).shape;
  await settled();
  await shot('formas-4-linha');
  check(
    'linha: arrastar a ponta na prévia muda o desenho, e soltar em cima de uma camada prende a ponta nela',
    !free.linkA && !free.linkB && tied.linkB?.clipId === 'pc_a' && !tied.linkA,
    JSON.stringify({ free: free.points, tied: { a: tied.linkA, b: tied.linkB } }),
  );
  /** Quantos pontos claros a linha tem num pedaço do quadro. */
  const linePix = (x0, y0, w, h) =>
    ev(
      ([a, b, c, d]) => {
        const img = document.createElement('canvas');
        img.width = 1280;
        img.height = 720;
        const g = img.getContext('2d');
        g.drawImage(document.querySelector('[data-testid=preview-canvas]'), 0, 0, 1280, 720);
        const px = g.getImageData(640 + a, 360 + b, c, d).data;
        let n = 0;
        for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - 0x20) + Math.abs(px[i + 1] - 0x28) + Math.abs(px[i + 2] - 0x30) > 90) n++;
        return n;
      },
      [x0, y0, w, h],
    );
  await ev((id) => window.__diretor.session.dispatch([{ op: 'animate', clipId: id, preset: 'drawOn', start: 0, duration: 2, ease: 'linear' }]), ln);
  await ev(() => window.__diretor.playback.seek(1.5)); // a linha entrou na agulha, em 1 s
  await settled();
  const half = [await linePix(-440, -230, 200, 160), await linePix(100, 20, 150, 130)];
  await ev(() => window.__diretor.playback.seek(3));
  await settled();
  const full = [await linePix(-440, -230, 200, 160), await linePix(100, 20, 150, 130)];
  check('linha: "Desenhar o contorno" faz ela se desenhar do começo ao fim', half[0] > 100 && half[1] === 0 && full[0] > 100 && full[1] > 100, JSON.stringify({ half, full }));

  // Texto que sai de trás da linha: enquanto entra, nada aparece abaixo da linha (a do pé do g e do ç: até 0,3 da letra
  // abaixo da base).
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      ...s.project.clips.filter((c) => c.id !== 'pc_fundo').map((c) => ({ op: 'removeClip', clipId: c.id })),
      { op: 'addClip', clip: { kind: 'title', id: 'pc_l', text: 'SUBIR DAQUI', start: 0, duration: 4, style: { fontSize: 130, color: '#ffffff', shadow: false } } },
      { op: 'textEffect', clipId: 'pc_l', effect: 'lineRise' },
    ]);
  });
  const rows = async (t) => {
    await ev((x) => window.__diretor.playback.seek(x), t);
    await settled();
    return ev(() => {
      const img = document.createElement('canvas');
      img.width = 1280;
      img.height = 720;
      const g = img.getContext('2d');
      g.drawImage(document.querySelector('[data-testid=preview-canvas]'), 0, 0, 1280, 720);
      const px = g.getImageData(0, 0, 1280, 720).data;
      let [top, bottom, n] = [-1, -1, 0];
      for (let y = 0; y < 720; y++)
        for (let x = 0; x < 1280; x++)
          if (px[(y * 1280 + x) * 4] > 200) {
            if (top < 0) top = y;
            bottom = y;
            n++;
          }
      return { top, bottom, n };
    });
  };
  const still = await rows(3);
  const rising = await rows(0.2);
  check('texto "Sair de trás da linha": subindo, nada passa para baixo da linha, e parado aparece inteiro', rising.n > 200 && rising.n < still.n * 0.9 && rising.top > still.top + 20 && rising.bottom <= still.bottom + 40, JSON.stringify({ rising, still }));

  // Foco e neblina da câmera, pelos campos da tela Motion 3D.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      { op: 'removeClip', clipId: 'pc_l' },
      ...[
        ['perto', -300, 0, '#ff3030'],
        ['longe', 420, -1800, '#30ff30'],
      ].flatMap(([k, x, z, color]) => [
        { op: 'addClip', clip: { kind: 'shape', id: `pc_${k}`, start: 0, duration: 4, threeD: true, shape: { type: 'rect', width: 300, height: 300, color } } },
        { op: 'setProperty', clipId: `pc_${k}`, prop: 'x', value: x },
        { op: 'setProperty', clipId: `pc_${k}`, prop: 'z', value: z },
      ]),
      { op: 'addClip', clip: { kind: 'camera', id: 'pc_cam', start: 0, duration: 4 } },
    ]);
    window.__diretor.playback.seek(1);
    window.__diretor.pages.set('motion');
    s.setSelection({ clipIds: ['pc_cam'] });
  });
  await page.waitForSelector('[data-testid=lens-focusBlur]');
  const setField = async (id, v) => {
    const f = page.locator(`[data-testid=${id}]`);
    await f.fill(String(v));
    await f.press('Enter');
  };
  await setField('lens-focusBlur', 100);
  await setField('lens-fog', 80);
  await shot('formas-5-lente');
  const lensNow = await ev(() => {
    const c = window.__diretor.session.project.clips.find((x) => x.id === 'pc_cam');
    return { blur: c.props.focusBlur?.value, fog: c.props.fog?.value };
  });
  await ev(() => window.__diretor.pages.set('editar'));
  /** O quanto a cor muda de um pixel para o outro numa linha: borda nítida = salto grande. */
  const edge = async () => {
    const row = await colorAt(Array.from({ length: 1200 }, (_, i) => [-600 + i, 0]), 1);
    const jump = (ch, a, b) => Math.max(...row.slice(a, b).map((c, i, l) => (i ? Math.abs(c[ch] - l[i - 1][ch]) : 0)));
    return { perto: jump(0, 0, 500), longe: jump(1, 620, 1200), verde: Math.max(...row.slice(620).map((c) => c[1] - c[0])) };
  };
  const withLens = await edge();
  await ev(() => window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 'pc_cam', prop: 'focusBlur', value: 0 }, { op: 'setProperty', clipId: 'pc_cam', prop: 'fog', value: 0 }]));
  const noLens = await edge();
  check(
    'câmera: com Foco e Neblina, a camada no foco continua nítida e a de longe desfoca e desbota; em zero, tudo volta',
    lensNow.blur === 100 && lensNow.fog === 80 && withLens.perto > 80 && withLens.longe < noLens.longe / 3 && withLens.verde < noLens.verde * 0.8,
    JSON.stringify({ lensNow, withLens, noLens }),
  );

  // Sombra, cópias, rastro, linha tracejada e grupo com clique: o MP4 sai igual à prévia.
  await ev(() => {
    const s = window.__diretor.session;
    const shape = (id, sh, x, y, extra = {}) => [
      { op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 2, shape: sh, ...extra } },
      { op: 'setProperty', clipId: id, prop: 'x', value: x },
      { op: 'setProperty', clipId: id, prop: 'y', value: y },
    ];
    s.dispatch([
      ...s.project.clips.map((c) => ({ op: 'removeClip', clipId: c.id })),
      { op: 'addBackground', background: 'cor-preto', at: 0, duration: 2, id: 'pc_fundo', colors: ['#dfe6ee'] },
      ...shape('m_sombra', { type: 'rect', width: 220, height: 130, radius: 24, color: '#ffffff' }, -430, -220, { shadow: { color: '#102030', y: 18, blur: 40, power: 60 } }),
      ...shape('m_copias', { type: 'ellipse', width: 44, height: 44, color: '#3355ff' }, -520, 60, { repeat: { count: 10, cols: 5, x: 70, y: 70, size: 96, fade: 92 } }),
      ...shape('m_rastro', { type: 'rect', width: 120, height: 120, radius: 20, color: '#aa22cc' }, 0, 270, { motionBlur: 80 }),
      { op: 'setKeyframes', clipId: 'm_rastro', prop: 'x', keys: [[0, -500], [2, 500]] },
      ...shape('m_trac', { type: 'rect', width: 220, height: 130, radius: 24, color: '#000000', hollow: true, stroke: '#111111', strokeWidth: 6, dash: 24, gap: 16, dashMove: 60 }, 420, -220),
      { op: 'addPiece', piece: 'botao', id: 'm_bt', at: 0, duration: 2, x: 0, y: -40 },
      { op: 'addPiece', piece: 'cursor', id: 'm_cur', at: 0, duration: 2, x: 60, y: 0 },
      { op: 'click', clipId: 'm_cur', at: 0.5, target: 'm_bt' },
      { op: 'addClip', clip: { kind: 'shape', id: 'm_liga', start: 0, duration: 2, shape: { linkA: { clipId: 'm_sombra' }, linkB: { clipId: 'm_bt' }, bend: 25, stroke: '#ef4444', strokeWidth: 8, tip: 'arrow', tail: 'dot' } } },
    ]);
  });
  const motionMp4 = join(out, 'formas.mp4');
  const fromHere = results.length;
  const motionExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), motionMp4);
  check('formas: exporta o MP4', motionExp.ok, motionExp.error ?? '');
  if (motionExp.ok)
    for (const f of [18, 40]) {
      await ev((x) => window.__diretor.playback.seek(x), f / 30);
      await settled();
      const png = join(out, `formas-previa-q${f}.png`);
      writeFileSync(png, Buffer.from((await ev(() => document.querySelector('[data-testid=preview-canvas]').toDataURL('image/png'))).split(',')[1], 'base64'));
      const expPng = join(out, `formas-export-q${f}.png`);
      frameOf(motionMp4, f, expPng);
      const db = psnr(png, expPng, null, '1280:720');
      check(`sombra, cópias, rastro, tracejado, ligação e clique, quadro ${f}: a prévia sai igual no MP4`, db > 28, `${db.toFixed(1)} dB`);
    }
  dropIfOk(motionMp4, results.slice(fromHere).every((r) => r.ok));
  // Sombra de uma camada que passa da beirada do quadro: macia até o fim, sem aparecer cortada numa linha reta.
  await ev(() => {
    const s = window.__diretor.session;
    s.load({ ...s.project, clips: [] }, s.filePath);
    s.dispatch([
      { op: 'addBackground', background: 'cor-preto', at: 0, duration: 2, id: 'pc_claro', colors: ['#ffffff'] },
      { op: 'addClip', clip: { kind: 'shape', id: 'm_beira', start: 0, duration: 2, shape: { type: 'rect', width: 600, height: 400, color: '#ffffff' }, shadow: { color: '#000000', y: 60, blur: 120, power: 100 } } },
      { op: 'setProperty', clipId: 'm_beira', prop: 'y', value: -360 },
    ]);
  });
  // Uma coluna ao lado da camada, de cima para baixo: o tom muda aos poucos.
  const beira = (await colorAt(Array.from({ length: 24 }, (_, i) => [330, -355 + i * 5]), 1)).map((c) => c[0]);
  const salto = Math.max(...beira.slice(1).map((v, i) => Math.abs(v - beira[i])));
  check('sombra na beirada do quadro: macia de ponta a ponta, sem linha reta', Math.min(...beira) < 200 && salto < 14, JSON.stringify({ salto, beira }));

  await ev(({ project, path, dirty }) => {
    const s = window.__diretor.session;
    s.dirty = false;
    s.load(project, path);
    s.dirty = dirty;
  }, antes2);
}

// ---------- Só um trecho na exportação: a imagem é a da prévia, mesmo cortando no meio de uma entrada, uma frase ou uma onda ----------
{
  const antesTr = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath, dirty: window.__diretor.session.dirty, page: window.__diretor.pages.get(), dir: window.__diretor.exportQueue.prefs().dir }));
  await ev(() => {
    window.__diretor.pages.set('editar');
    const s = window.__diretor.session;
    const box = (id, color, start, w, h, extra = {}) => ({ op: 'addClip', clip: { kind: 'shape', id, start, duration: 4 - start, shape: { type: 'rect', width: w, height: h, color }, ...extra } });
    s.load({ ...s.project, clips: [] }, s.filePath);
    s.dispatch([
      // A cena de antes fica por cima: sem a onda, ela voltaria a tapar a de depois.
      box('tr_b', '#2a9d8f', 0, 1280, 720, { level: 1 }),
      box('tr_a', '#c0392b', 0, 1280, 720, { level: 2 }),
      { op: 'addClip', clip: { kind: 'shape', id: 'tr_onda', start: 0.1, duration: 0.5, level: 9, wave: { out: 'tr_a', in: 'tr_b' } } },
      // Um grupo com uma camada que só entra depois: o corte dava erro.
      box('tr_g1', '#ffffff', 0, 300, 160, { level: 4 }),
      box('tr_g2', '#111111', 0.6, 120, 60, { level: 5 }),
      { op: 'group', clipIds: ['tr_g1', 'tr_g2'], id: 'tr_g' },
      { op: 'updateClip', clipId: 'tr_g', set: { level: 4 } },
      { op: 'setProperty', clipId: 'tr_g', prop: 'y', value: -220 },
      // Uma entrada que acaba antes do trecho e uma frase que vira de outra que já saiu.
      { op: 'addClip', clip: { kind: 'title', id: 'tr_t', text: 'JÁ ENTROU', start: 0, duration: 4, level: 6, textFx: { in: { effect: 'typewriter', duration: 0.6 } } } },
      { op: 'setProperty', clipId: 'tr_t', prop: 'y', value: 220 },
      { op: 'addClip', clip: { kind: 'title', id: 'tr_f1', text: 'Digite o tema', start: 0, duration: 0.95, level: 7 } },
      { op: 'addClip', clip: { kind: 'title', id: 'tr_f2', text: 'Escolha o mapa', start: 0.95, duration: 3.05, level: 7, morph: { from: 'tr_f1' } } },
    ]);
  });
  await ev(() => window.__diretor.playback.seek(1));
  await page.keyboard.press('i');
  await ev(() => window.__diretor.playback.seek(1.5));
  await page.keyboard.press('o');
  const previas = [];
  for (const f of [3, 12]) {
    const png = join(out, `trecho-previa-q${f}.png`);
    const r = await ev(({ path, t }) => { window.__diretor.playback.seek(t); return window.__diretor.saveFrameImage({ path }); }, { path: png, t: 1 + f / 30 });
    if (r?.error) check(`exportar só um trecho: o quadro ${f} da prévia sai`, false, r.error);
    previas.push([f, png]);
  }
  await ev((dir) => {
    window.__diretor.exportQueue.setPrefs({ dir });
    window.__diretor.pages.set('exportar');
  }, out);
  await page.waitForSelector('[data-testid=export-range]');
  await page.click('[data-testid=export-range]');
  const nTr = await ev(() => window.__diretor.exportQueue.items().length);
  await page.click('[data-testid=export-go]');
  await page.waitForFunction((n) => ['done', 'failed', 'cancelled'].includes(window.__diretor.exportQueue.items()[n]?.state), nTr, { timeout: 120_000 });
  const tr = await ev((n) => {
    const x = window.__diretor.exportQueue.items()[n];
    return { state: x.state, out: x.outPath, error: x.result?.error ?? null, frames: x.result?.frames ?? 0, w: x.output.width, h: x.output.height };
  }, nTr);
  check('exportar só um trecho: com um grupo de camadas que entram em horas diferentes, o MP4 sai com 15 quadros', tr.state === 'done' && tr.frames === 15, JSON.stringify(tr));
  if (tr.state === 'done') {
    for (const [f, png] of previas) {
      const sai = join(out, `trecho-export-q${f}.png`);
      frameOf(tr.out, f, sai);
      const db = psnr(png, sai, null, `${tr.w}:${tr.h}`);
      check(`exportar só um trecho, quadro ${f}: a entrada já acabada, a frase virando a outra e a cena depois da onda saem como na prévia`, db > 28, `${db.toFixed(1)} dB`);
    }
    rmSync(tr.out, { force: true });
  }
  await page.click('[data-testid=export-range]');
  await ev(() => window.__diretor.pages.set('editar'));
  await page.keyboard.press('Escape');
  await ev(({ project, path, dirty, page, dir }) => {
    window.__diretor.exportQueue.clearFinished();
    window.__diretor.exportQueue.setPrefs({ dir });
    window.__diretor.pages.set(page);
    const s = window.__diretor.session;
    s.dirty = false;
    s.load(project, path);
    // O salvar sozinho já pode ter gravado as camadas daqui no arquivo: ele tem de voltar a ser o de antes.
    s.dirty = dirty || !!path;
  }, antesTr);
}

// ---------- Apagar do vídeo: achar os riscos que piscam, marcar um na prévia, ver como era e o MP4 sem eles ----------
// Na abertura do vídeo do Bruno, duas linhas de luz atravessam a logo por 3 quadros cada. Isso foi tirado por fora, com
// um programa: agora sai pela tela, com o pedaço refeito pelos quadros limpos de antes e depois.
{
  const keepApg = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath, dirty: window.__diretor.session.dirty }));
  const riscoMp4 = join(out, 'risco.mp4');
  const limpoMp4 = join(out, 'risco-limpo.mp4');
  // Uma cena que anda para o lado, com um risco branco nos quadros 30 a 32.
  const cena = (extra, to) =>
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'mandelbrot=s=1480x720:rate=30:start_scale=0.4:end_scale=0.4', '-frames:v', '75', '-vf', `crop=1280:720:n*2:0${extra}`, '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', to]);
  cena(",drawbox=x=0:y=400:w=1280:h=6:color=white:t=fill:enable='between(n,30,32)'", riscoMp4);
  cena('', limpoMp4);
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths([f]), riscoMp4);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  await ev(() => {
    const s = window.__diretor.session;
    s.setSelection({ clipIds: [s.project.clips[0].id] });
    window.__diretor.playback.seek(31 / 30);
  });
  /** Quanto da linha do risco (y 403) está branca na prévia, de 0 a 1. */
  const white = async () => {
    await settled();
    return ev(() => {
      const cv = document.createElement('canvas');
      cv.width = 1280;
      cv.height = 720;
      const g = cv.getContext('2d');
      g.drawImage(document.querySelector('[data-testid=preview-canvas]'), 0, 0, 1280, 720);
      const px = g.getImageData(0, 403, 1280, 1).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] > 225 && px[i + 1] > 225 && px[i + 2] > 225) n++;
      return Math.round((n / 1280) * 100) / 100;
    });
  };
  const doneErasing = () => page.waitForFunction(() => !window.__diretor.erases.busy(), null, { timeout: 60_000 }).then(() => page.waitForTimeout(700)).then(() => page.waitForFunction(() => !window.__diretor.erases.busy(), null, { timeout: 60_000 }));
  // O vídeo acabou de entrar: a primeira imagem dele pode demorar um pouco.
  let whiteBefore = await white();
  await untilMs(async () => (whiteBefore = await white()) > 0.9, 10_000);
  await page.locator('[data-testid=erase-section]').scrollIntoViewIfNeeded();
  await page.click('[data-testid=erase-find]');
  await page.waitForSelector('[data-testid=erase-item]', { timeout: 60_000 });
  const label = await page.textContent('[data-testid=erase-go]');
  await doneErasing();
  const whiteAfter = await white();
  await shot('apagar-1-achado');
  await page.click('[data-testid=erase-eye]');
  const whiteAsWas = await white();
  await page.click('[data-testid=erase-eye]');
  const whiteAgain = await white();
  check(
    'Apagar do vídeo: "Achar riscos que piscam" acha a linha nos 3 quadros dela e refaz o pedaço; o olho mostra o vídeo como era',
    whiteBefore > 0.9 && label === 'Quadros 30 a 32' && whiteAfter < 0.1 && whiteAsWas > 0.9 && whiteAgain < 0.1,
    JSON.stringify({ whiteBefore, label, whiteAfter, whiteAsWas, whiteAgain }),
  );
  const semRisco = join(out, 'risco-exportado.mp4');
  const apgFrom = results.length;
  const apgExp = await ev((p) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: p }), semRisco);
  check('Apagar do vídeo: exporta o MP4', apgExp.ok, apgExp.error ?? '');
  if (apgExp.ok) {
    const dbs = [29, 30, 31, 32, 33].map((n) => {
      const [a, b] = [join(out, `risco-exp-${n}.png`), join(out, `risco-ref-${n}.png`)];
      frameOf(semRisco, n, a);
      frameOf(limpoMp4, n, b);
      return Math.round(psnr(a, b) * 10) / 10;
    });
    // Nos quadros do risco, o MP4 fica tão perto do vídeo que nunca teve risco quanto nos vizinhos dele.
    check('Apagar do vídeo: no MP4, os quadros do risco ficam iguais aos do vídeo sem risco', dbs.slice(1, 4).every((v) => v > 24 && v > Math.min(dbs[0], dbs[4]) - 1), `${dbs.join(' / ')} dB (quadros 29 a 33)`);
  }
  dropIfOk(semRisco, results.slice(apgFrom).every((r) => r.ok));

  // À mão: tira da lista (o risco volta), para no primeiro quadro, arrasta em volta e estica até o último.
  await page.click('[data-testid=erase-remove]');
  await ev(() => window.__diretor.playback.seek(30 / 30));
  const whiteBack = await white();
  await page.click('[data-testid=erase-pick]');
  await page.waitForSelector('[data-testid=scene-pick]');
  const cvBox = await page.locator('[data-testid=preview-canvas]').boundingBox();
  const px = (x, y) => [cvBox.x + (x / 1280) * cvBox.width, cvBox.y + (y / 720) * cvBox.height];
  await page.mouse.move(...px(4, 388));
  await page.mouse.down();
  await page.mouse.move(...px(600, 410), { steps: 5 });
  await page.mouse.move(...px(1200, 420), { steps: 5 });
  await page.mouse.up();
  await page.waitForSelector('[data-testid=erase-item]');
  await page.click('[data-testid=erase-wide]');
  await page.click('[data-testid=erase-more]');
  await page.click('[data-testid=erase-more]');
  const byHand = await ev(() => window.__diretor.session.project.clips[0].erase);
  const label2 = await page.textContent('[data-testid=erase-go]');
  await doneErasing();
  const whiteHand = await white();
  await shot('apagar-2-marcado');
  check(
    'Apagar do vídeo à mão: arrastar em volta na prévia, "De lado a lado" e "+ 1 quadro" apagam o risco nos quadros dele',
    whiteBack > 0.9 && byHand?.length === 1 && byHand[0].area[0][0] === 0 && byHand[0].area[1][0] === 1 && label2 === 'Quadros 30 a 32' && whiteHand < 0.1,
    JSON.stringify({ whiteBack, byHand, label2, whiteHand }),
  );
  await ev(({ project, path, dirty }) => {
    const s = window.__diretor.session;
    s.dirty = false;
    s.load(project, path);
    s.dirty = dirty;
  }, keepApg);
}

// ---------- Linha do tempo grande: régua sempre à vista, mapa, faixas baixas, aumentar, Ver tudo; prévia rápida ----------
// O Bruno edita com dezenas de títulos, imagens e legendas uns por cima dos outros: a linha do tempo fica bem mais alta
// e mais comprida que a área dela. A régua não some ao rolar para baixo, o mapa leva a qualquer lugar e as faixas
// baixas mostram quase o dobro de linhas. E a prévia parada desenha primeiro em menos pixels e depois o quadro inteiro.
{
  const keepNav = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath, dirty: window.__diretor.session.dirty }));
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1920, height: 1080, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    const ops = [];
    // 14 títulos uns por cima dos outros (14 linhas na faixa Texto) e mais títulos até 90 s.
    for (let i = 0; i < 14; i++) ops.push({ op: 'addClip', clip: { kind: 'title', id: `nav-${i}`, text: `Linha ${i}`, start: i * 0.5, duration: 12 } });
    for (let t = 20; t < 90; t += 5) ops.push({ op: 'addClip', clip: { kind: 'title', id: `nav-t${t}`, text: `Em ${t}`, start: t, duration: 4 } });
    d.session.dispatch(ops, 'muitos títulos');
    d.playback.seek(2);
  });
  await settled();
  // O botão do mapa: ligado, a linha do tempo cresce a altura dele (as faixas ficam com o mesmo espaço de antes).
  const bodyH = () => ev(() => document.querySelector('.tl-body').clientHeight);
  const bodyNoMap = await bodyH();
  await viewMenu('timeline-map-toggle');
  await page.waitForSelector('[data-testid=timeline-map]');
  await ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const bodyWithMap = await bodyH();
  check('mapa: ligar pelo botão não tira espaço das faixas (a linha do tempo cresce a altura dele)', Math.abs(bodyWithMap - bodyNoMap) <= 2, JSON.stringify({ semMapa: bodyNoMap, comMapa: bodyWithMap }));
  const navState = () =>
    ev(() => {
      const body = document.querySelector('.tl-body');
      const scroll = document.querySelector('.tl-scroll');
      const lane = document.querySelector('.tl-scroll .lane[data-lane="text"]') ?? [...document.querySelectorAll('.tl-scroll .lane')].sort((a, b) => b.offsetHeight - a.offsetHeight)[0];
      return {
        map: !!document.querySelector('[data-testid=timeline-map]'),
        rulerOff: Math.round(document.querySelector('.tl-scroll .ruler').getBoundingClientRect().top - body.getBoundingClientRect().top),
        cornerOff: Math.round(document.querySelector('.tl-corner').getBoundingClientRect().top - body.getBoundingClientRect().top),
        top: Math.round(body.scrollTop),
        left: Math.round(scroll.scrollLeft),
        laneH: lane.offsetHeight,
        panelH: document.querySelector('.panel.timeline').offsetHeight,
      };
    });
  const frames2 = () => ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // Aproxima: o projeto não cabe mais na largura.
  for (let i = 0; i < 4; i++) await ev(() => window.dispatchEvent(new CustomEvent('diretor:zoom', { detail: 'in' })));
  await frames2();
  const nav0 = await navState();
  await ev(() => (document.querySelector('.tl-body').scrollTop = 200));
  await frames2();
  const navDown = await navState();
  await shot('linha-grande-1-rolada');
  check(
    'linha do tempo grande: com o mapa à vista, rolando para baixo a régua e o canto dela continuam no alto',
    nav0.map && navDown.top >= 150 && Math.abs(navDown.rulerOff) <= 2 && Math.abs(navDown.cornerOff) <= 2,
    JSON.stringify({ nav0, navDown }),
  );
  // Um clique no fim do mapa, embaixo: a linha do tempo vai para o fim e para as últimas faixas.
  const mapBox = await page.locator('[data-testid=timeline-map] .tl-map-area').boundingBox();
  await ev(() => (document.querySelector('.tl-body').scrollTop = 0));
  await page.mouse.click(mapBox.x + mapBox.width * 0.9, mapBox.y + mapBox.height - 3);
  await frames2();
  const navMap = await navState();
  check('mapa: um clique leva a linha do tempo para aquele lugar, para o lado e para baixo', navMap.left > nav0.left + 200 && navMap.top > 50, JSON.stringify(navMap));
  // Faixas baixas: a faixa dos títulos fica com perto da metade da altura; de novo, volta.
  await viewMenu('timeline-dense');
  await frames2();
  const navLow = await navState();
  await shot('linha-grande-2-baixas');
  await viewMenu('timeline-dense');
  await frames2();
  const navNormal = await navState();
  check(
    'faixas baixas: os títulos empilhados ocupam perto da metade da altura, e o botão volta ao normal',
    navLow.laneH < nav0.laneH * 0.6 && navLow.laneH > nav0.laneH * 0.4 && navNormal.laneH === nav0.laneH,
    JSON.stringify({ antes: nav0.laneH, baixas: navLow.laneH, depois: navNormal.laneH }),
  );
  // Aumentar: a linha do tempo cresce até o máximo dela; de novo, volta para a altura de antes.
  await viewMenu('timeline-tall');
  await frames2();
  const navTall = await navState();
  await shot('linha-grande-3-alta');
  await viewMenu('timeline-tall');
  await frames2();
  const navShort = await navState();
  check('aumentar a linha do tempo: cresce para cima e o mesmo botão devolve a altura de antes', navTall.panelH > nav0.panelH + 60 && navShort.panelH === nav0.panelH, JSON.stringify({ antes: nav0.panelH, alta: navTall.panelH, depois: navShort.panelH }));
  // Ver tudo: o projeto inteiro na largura.
  await page.click('[data-testid=timeline-fit]');
  await frames2();
  const navFit = await navState();
  const lastEdge = await ev(() => {
    const el = document.querySelector('.tl-scroll .clip[data-clip="nav-t85"]');
    return el ? Math.round(document.querySelector('.tl-scroll').getBoundingClientRect().right - el.getBoundingClientRect().right) : null;
  });
  check('Ver tudo: o projeto inteiro cabe na largura da linha do tempo', navFit.left === 0 && lastEdge !== null && lastEdge >= 0, JSON.stringify({ left: navFit.left, sobraDepoisDoUltimo: lastEdge }));

  // Prévia parada: mexendo, o quadro sai em menos pixels (a prévia na tela é menor que o projeto); parou, sai inteiro.
  await ev(() => window.__diretor.playback.seek(3));
  await settled();
  const exactBefore = await ev(() => ({ scale: window.__diretor.previewState.scale, w: document.querySelector('[data-testid=preview-canvas]').width }));
  await ev(() => void window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 'nav-0', prop: 'x', value: 120 }]));
  await frames2();
  const quick = await ev(() => ({ scale: window.__diretor.previewState.scale, w: document.querySelector('[data-testid=preview-canvas]').width }));
  // Sem ninguém mexer, o quadro inteiro vem sozinho (220 ms depois).
  const exactAlone = await page.waitForFunction(() => window.__diretor.previewState.scale === 1 && document.querySelector('[data-testid=preview-canvas]').width === 1920, null, { timeout: 5000 }).then(() => true).catch(() => false);
  // Com o botão do mouse apertado (no meio de um arrasto), ele espera soltar.
  const stage = await page.locator('.preview .stage').boundingBox();
  await page.mouse.move(stage.x + 12, stage.y + 12);
  await page.mouse.down();
  await ev(() => void window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 'nav-0', prop: 'x', value: 140 }]));
  await page.waitForTimeout(700);
  const held = await ev(() => window.__diretor.previewState.scale);
  await page.mouse.up();
  await settled();
  const exactAfter = await ev(() => ({ scale: window.__diretor.previewState.scale, w: document.querySelector('[data-testid=preview-canvas]').width }));
  check(
    'prévia parada: mexendo, desenha em menos pixels; parou (ou soltou o mouse), refaz o quadro inteiro',
    exactBefore.scale === 1 && exactBefore.w === 1920 && quick.scale < 1 && quick.w < 1920 && exactAlone && held < 1 && exactAfter.scale === 1 && exactAfter.w === 1920,
    JSON.stringify({ exactBefore, quick, exactAlone, held, exactAfter }),
  );
  await viewMenu('timeline-map-toggle');
  await ev(({ project, path, dirty }) => {
    const s = window.__diretor.session;
    s.dirty = false;
    s.load(project, path);
    s.dirty = dirty;
  }, keepNav);
}

// ---------- Para quem faz motion: ímã ao arrastar na prévia, Duplicar no lugar e Repetir o trecho ----------
// Três coisas que um editor faz o tempo todo e o Diretor não deixava: pôr a camada bem no meio sem digitar número,
// fazer outra igual por cima (com as mesmas animações) e ficar vendo um trecho tocar de novo enquanto acerta.
{
  const keepMo = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath, dirty: window.__diretor.session.dirty }));
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1920, height: 1080, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.session.dispatch(
      [
        { op: 'addClip', clip: { kind: 'title', id: 'mo-1', text: 'MOTION', start: 0, duration: 6 } },
        { op: 'setProperty', clipId: 'mo-1', prop: 'x', value: 300 },
        { op: 'setKeyframe', clipId: 'mo-1', prop: 'opacity', t: 0, v: 0 },
        { op: 'setKeyframe', clipId: 'mo-1', prop: 'opacity', t: 0.5, v: 1 },
      ],
      'título fora do meio',
    );
    d.playback.seek(1);
    d.session.setSelection({ clipIds: ['mo-1'] });
  });
  await settled();
  const moX = () => ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'mo-1').props.x?.value ?? 0);
  const moY = () => ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'mo-1').props.y?.value ?? 0);
  const selMid = async () => {
    const b = await page.locator('[data-testid=sel-box]').boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const moCanvas = await page.locator('[data-testid=preview-canvas]').boundingBox();
  const moK = moCanvas.width / 1920;
  // Arrasta o título para a esquerda e solta 5 px (da tela) antes do meio: o ímã leva até o meio e mostra a linha guia.
  const dragBy = async (dx, dy, mod) => {
    const [mx, my] = await selMid();
    if (mod) await page.keyboard.down(mod);
    await page.mouse.move(mx, my);
    await page.mouse.down();
    await page.mouse.move(mx + dx / 2, my + dy / 2, { steps: 4 });
    await page.mouse.move(mx + dx, my + dy, { steps: 4 });
    const guide = { x: await page.locator('[data-testid=snap-guide-x]').count(), y: await page.locator('[data-testid=snap-guide-y]').count() };
    if (!mod) await page.screenshot({ path: join(out, 'motion-1-ima.png') });
    await page.mouse.up();
    if (mod) await page.keyboard.up(mod);
    await settled();
    return guide;
  };
  const yStart = await moY();
  const nearMid = -300 * moK + 5;
  const gSnap = await dragBy(nearMid, 0);
  const snapped = { x: await moX(), y: await moY(), label: await ev(() => window.__diretor.session.past.at(-1)?.label), guideLeft: await page.locator('[data-testid=snap-guide-x]').count() };
  check(
    'ímã na prévia: soltar a camada perto do meio do quadro leva ao meio certinho, com linha guia enquanto arrasta',
    gSnap.x === 1 && gSnap.y === 0 && Math.abs(snapped.x) <= 1 && snapped.y === yStart && snapped.label === 'Mover na prévia' && snapped.guideLeft === 0,
    JSON.stringify({ gSnap, snapped, yStart, k: moK }),
  );
  await ev(() => void window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 'mo-1', prop: 'x', value: 300 }]));
  await settled();
  const gAlt = await dragBy(nearMid, 0, 'Alt');
  const free = await moX();
  check('ímã na prévia: com Alt apertado a camada fica onde foi solta (sem ímã, sem linha)', gAlt.x === 0 && Math.abs(free - 5 / moK) <= 2, JSON.stringify({ gAlt, free, esperado: 5 / moK }));
  // Shift: o mouse anda de lado e um pouco para baixo; a camada só anda de lado.
  const xShift0 = await moX();
  await dragBy(120, 30, 'Shift');
  const shifted = { x: await moX(), y: await moY() };
  check('arrastar com Shift na prévia: só na horizontal (ou só na vertical)', shifted.x - xShift0 > 100 && shifted.y === yStart, JSON.stringify({ xShift0, shifted, yStart }));

  // Duplicar (Ctrl+J): outra igual por cima, no mesmo tempo e lugar, com as animações, e já escolhida.
  await ev(() => {
    document.activeElement?.blur?.();
    window.__diretor.session.setSelection({ clipIds: ['mo-1'] });
  });
  await page.keyboard.press('Control+j');
  const dup = await ev(() => {
    const s = window.__diretor.session;
    const titles = s.view.clips.filter((c) => c.kind === 'title');
    const a = titles.find((c) => c.id === 'mo-1');
    const b = titles.find((c) => c.id !== 'mo-1');
    return {
      n: titles.length,
      same: !!b && b.start === a.start && b.duration === a.duration && b.text === a.text && (b.props.x?.value ?? 0) === (a.props.x?.value ?? 0),
      keys: b?.props.opacity?.keyframes.length,
      freshIds: !!b && b.props.opacity.keyframes.every((k) => !a.props.opacity.keyframes.some((o) => o.id === k.id)),
      chosen: s.selection.clipIds.length === 1 && s.selection.clipIds[0] === b?.id,
      label: s.past.at(-1)?.label,
    };
  });
  check(
    'Duplicar (Ctrl+J): outra camada igual por cima, no mesmo tempo e lugar, com as animações, já escolhida e num passo só',
    dup.n === 2 && dup.same && dup.keys === 2 && dup.freshIds && dup.chosen && dup.label === 'Duplicar',
    JSON.stringify(dup),
  );
  await page.locator('[data-clip=mo-1]').first().click({ button: 'right', position: { x: 12, y: 6 } });
  const menuHas = await page.locator('[data-testid=clip-menu-duplicate]').count();
  await page.keyboard.press('Escape');
  check('Duplicar também está no botão direito do clipe', menuHas === 1, String(menuHas));

  // Repetir: com o trecho marcado (I e O) de 1 a 2 s, tocar fica dando voltas nele.
  await ev(() => {
    document.activeElement?.blur?.();
    window.__diretor.marks.set({ in: 1, out: 2 });
    window.__diretor.playback.seek(4);
  });
  await page.click('[data-testid=preview-loop]');
  await page.screenshot({ path: join(out, 'motion-2-repetir.png') });
  await page.click('[data-testid=preview-play]');
  const lap = [];
  for (let i = 0; i < 28; i++) {
    await page.waitForTimeout(100);
    lap.push(await ev(() => Math.round(window.__diretor.playback.get().time * 100) / 100));
  }
  const stillPlaying = await ev(() => window.__diretor.playback.get().playing);
  await page.click('[data-testid=preview-play]');
  const wraps = lap.filter((t, i) => i > 0 && t < lap[i - 1] - 0.3).length;
  check(
    'Repetir: com um trecho marcado, tocar começa nele e volta ao começo dele ao chegar no fim, sem parar',
    stillPlaying && wraps >= 1 && lap.every((t) => t >= 0.99 && t <= 2.1),
    JSON.stringify({ wraps, stillPlaying, lap }),
  );
  // Desligado, toca até o fim do trecho e passa direto.
  await page.click('[data-testid=preview-loop]');
  await ev(() => window.__diretor.playback.seek(1.6));
  await page.click('[data-testid=preview-play]');
  await page.waitForTimeout(900);
  const past = await ev(() => window.__diretor.playback.get().time);
  await page.click('[data-testid=preview-play]');
  check('Repetir desligado: a agulha passa do fim do trecho marcado', past > 2.05 && !(await ev(() => window.__diretor.loopPlay.get())), String(past));
  // Seções do painel de Propriedades: clicar no nome fecha (o painel encurta), continua fechada em outro clipe e abre
  // de novo com outro clique.
  await ev(() => window.__diretor.session.setSelection({ clipIds: ['mo-1'] }));
  await page.waitForSelector('.inspector .section > h4');
  const fold = () =>
    ev(() => {
      const h = [...document.querySelectorAll('.inspector .section > h4:first-child')].find((x) => x.textContent.trim() === 'Estilo');
      return { closed: h?.parentElement.hasAttribute('data-closed'), shown: h ? [...h.parentElement.children].filter((c) => c !== h && c.getClientRects().length).length : -1, height: document.querySelector('.inspector').scrollHeight };
    });
  const foldOpen = await fold();
  await page.screenshot({ path: join(out, 'motion-3-secoes-abertas.png') });
  await page.locator('.inspector .section > h4:first-child', { hasText: /^Estilo$/ }).click();
  const foldShut = await fold();
  await ev(() => {
    const s = window.__diretor.session;
    s.setSelection({ clipIds: [s.view.clips.find((c) => c.kind === 'title' && c.id !== 'mo-1').id] });
  });
  await page.waitForTimeout(150);
  const foldOther = await fold();
  for (const name of ['Tamanho e posição', 'Efeitos de texto']) await page.locator('.inspector .section > h4:first-child', { hasText: name }).first().click();
  await page.screenshot({ path: join(out, 'motion-4-secoes-fechadas.png') });
  for (const name of ['Tamanho e posição', 'Efeitos de texto', 'Estilo']) await page.locator('.inspector .section > h4:first-child', { hasText: name }).first().click();
  const foldBack = await fold();
  check(
    'Propriedades: clicar no nome da seção fecha (o painel encurta), fica fechada ao escolher outro clipe e abre de novo',
    foldOpen.closed === false && foldOpen.shown > 0 && foldShut.closed === true && foldShut.shown === 0 && foldShut.height < foldOpen.height - 100 && foldOther.closed === true && foldBack.closed === false && foldBack.shown > 0,
    JSON.stringify({ foldOpen, foldShut, foldOther, foldBack }),
  );
  await ev(({ project, path, dirty }) => {
    const d = window.__diretor;
    localStorage.removeItem('diretor.secoes');
    d.marks.set({ in: null, out: null });
    d.loopPlay.set(false);
    const s = d.session;
    s.dirty = false;
    s.load(project, path);
    s.dirty = dirty;
  }, keepMo);
}

// ---------- Sons prontos, batidas, equalizador, neon escrito, palavras, desenho SVG, comparar vídeos e gravar a tela ----------
// O que faltava para refazer dentro do app o que as threads de vídeo faziam por fora: som, letra e conferência.
{
  const keepB3 = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath, dirty: window.__diretor.session.dirty }));
  const musB3 = join(out, 'musica com batida.wav');
  // Um bumbo a cada 0,5 s (120 por minuto) com uma nota por baixo.
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.9*exp(-18*mod(t,0.5))*sin(2*PI*60*mod(t,0.5))+0.05*sin(2*PI*330*t)':s=44100:d=12", musB3]);
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 1280, height: 720, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  const clipsB3 = (kind) => ev((k) => window.__diretor.session.project.clips.filter((c) => c.kind === k).map((c) => ({ id: c.id, trackId: c.trackId, name: c.name, start: c.start, duration: c.duration })), kind);

  // Um som pronto: o + põe na faixa Música, na agulha.
  await ev(() => window.__diretor.playback.seek(1));
  await page.getByTestId('tab-media').click();
  await page.getByTestId('media-sounds').click();
  await page.getByTestId('snd-add-batida').click();
  await untilMs(async () => (await clipsB3('audio')).length === 1, 15_000);
  const sndB3 = await clipsB3('audio');
  await shot('sons-1-prontos');
  check('Sons prontos: o + põe o som na faixa Sons, em volta da agulha', sndB3.length === 1 && sndB3[0].trackId === 'trk_sounds' && sndB3[0].start <= 1.01 && sndB3[0].start + sndB3[0].duration > 1, JSON.stringify(sndB3));
  // A busca acha sem acento e pelo que o som é ("dinheiro" acha a caixa registradora e a moeda); o achado entra na agulha.
  await page.getByTestId('ready-sounds-search').fill('dinheiro');
  const foundB3 = await ev(() => [...document.querySelectorAll('[data-testid=ready-sounds] .sfx-tile')].map((b) => b.getAttribute('data-testid')));
  await page.getByTestId('ready-sounds-search').fill('notificacao');
  const plainB3 = await ev(() => [...document.querySelectorAll('[data-testid=ready-sounds] .sfx-tile')].map((b) => b.getAttribute('data-testid')));
  await page.getByTestId('ready-sounds-search').fill('caixa');
  await ev(() => window.__diretor.playback.seek(3));
  await page.getByTestId('snd-add-caixa').click();
  await untilMs(async () => (await clipsB3('audio')).length === 2, 15_000);
  const cashB3 = (await clipsB3('audio')).find((c) => c.name === 'Caixa registradora');
  await shot('sons-2-busca');
  await page.getByTestId('ready-sounds-search').fill('');
  await page.keyboard.press('Escape');
  check(
    'Sons prontos: a busca acha pelo assunto e sem acento, e a caixa registradora entra com o sininho na agulha',
    foundB3.includes('snd-caixa') && foundB3.includes('snd-moeda') && !foundB3.includes('snd-batida') && plainB3.length === 1 && plainB3[0] === 'snd-aviso' && !!cashB3 && Math.abs(cashB3.start + 0.2 - 3) < 0.02,
    JSON.stringify({ foundB3, plainB3, cashB3 }),
  );
  await ev((id) => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: id }]), cashB3?.id ?? '');

  // Achar as batidas e pôr três textos, um em cada uma.
  await ev((f) => window.__diretor.importPaths([f], { timeline: 'never' }), musB3);
  await untilMs(() => ev(() => window.__diretor.session.project.media.some((m) => /batida\.wav/.test(m.path))), 15_000);
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([{ op: 'addClip', clip: { kind: 'audio', id: 'b3mus', mediaId: s.project.media.find((m) => /batida\.wav/.test(m.path)).id, start: 0 } }]);
    s.setSelection({ clipIds: ['b3mus'] });
  });
  await page.getByTestId('tab-props').click();
  await page.getByTestId('beats-find').scrollIntoViewIfNeeded();
  await page.getByTestId('beats-find').click();
  await page.getByTestId('beats-summary').waitFor({ timeout: 30_000 });
  const beatsB3 = await ev(() => window.__diretor.session.project.media.find((m) => /batida\.wav/.test(m.path)).beats);
  const gapsB3 = beatsB3.slice(1).map((t, i) => t - beatsB3[i]);
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([1, 2, 3].map((n) => ({ op: 'addClip', clip: { kind: 'title', id: `b3t${n}`, text: `T${n}`, start: 0.2, duration: 1 } })));
    s.setSelection({ clipIds: ['b3t1', 'b3t2', 'b3t3'] });
  });
  await page.getByTestId('multi-beat-1').click();
  const onBeatB3 = (await clipsB3('title')).map((c) => c.start).sort((a, b) => a - b);
  await shot('sons-2-batidas');
  check(
    'Achar batidas: 120 por minuto, com a primeira no bumbo, e várias camadas entram uma em cada batida',
    beatsB3.length >= 20 && beatsB3[0] < 0.04 && gapsB3.every((g) => Math.abs(g - 0.5) < 0.04) && onBeatB3.every((t) => beatsB3.some((b) => Math.abs(b - t) <= 1 / 30 + 1e-3)) && Math.abs(onBeatB3[2] - onBeatB3[0] - 1) < 0.08,
    JSON.stringify({ n: beatsB3.length, first: beatsB3.slice(0, 3), onBeatB3 }),
  );

  // Equalizador: o ajuste pronto "telefone" tira os graves do MP4.
  await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: window.__diretor.session.project.clips.find((c) => c.kind === 'audio' && c.id !== 'b3mus').id }]));
  /** O volume do MP4 (dB) depois de um filtro do ffmpeg. */
  const bassB3 = async (name) => {
    const to = join(out, name);
    const r = await ev((o) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: o }), to);
    const log = spawnSync(FFMPEG, ['-hide_banner', '-i', to, '-af', 'lowpass=f=90,volumedetect', '-vn', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    return { ok: r.ok, db: Number(/mean_volume: ([-\d.]+)/.exec(log)?.[1]) };
  };
  await ev(() => window.__diretor.session.dispatch([{ op: 'splitClip', clipId: 'b3mus', at: 2 }]));
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch(s.project.clips.filter((c) => c.kind === 'audio' && c.id !== 'b3mus').map((c) => ({ op: 'removeClip', clipId: c.id })));
    s.setSelection({ clipIds: ['b3mus'] });
  });
  const bass0 = await bassB3('tom-antes.mp4');
  await page.getByTestId('tone-open').scrollIntoViewIfNeeded();
  await page.getByTestId('tone-open').click();
  await page.getByTestId('tone-chiado').click();
  const toneB3 = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'b3mus').tone);
  await shot('sons-3-equalizador');
  const bass1 = await bassB3('tom-depois.mp4');
  await page.getByTestId('tone-open').click();
  check('Equalizador e tom: o ajuste pronto Só o chiado tira os graves daquele pedaço no MP4', bass0.ok && bass1.ok && !!toneB3 && bass1.db < bass0.db - 15, JSON.stringify({ toneB3, bass0, bass1 }));

  // Neon escrito e apagado; uma palavra só com outra cor; onde está cada letra (para a IA).
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      ...s.project.clips.map((c) => ({ op: 'removeClip', clipId: c.id })),
      { op: 'addBackground', background: 'cor-preto', at: 0, duration: 4, id: 'b3bg', colors: ['#101018'] },
      { op: 'addClip', clip: { kind: 'title', id: 'b3n', text: 'WALK AWAY', start: 0, duration: 4, style: { fontFamily: 'Montserrat', fontSize: 130, color: '#ffffff', neon: { color: '#ff2bd6' } } } },
    ]);
    s.setSelection({ clipIds: ['b3n'] });
  });
  await page.getByTestId('neon-unlit').scrollIntoViewIfNeeded();
  await page.getByTestId('neon-unlit').click();
  await page.getByTestId('neon-write').click();
  /** Pixels acesos (rosa forte) em cada metade do quadro. */
  const litB3 = async (t) => {
    await ev((x) => window.__diretor.playback.seek(x), t);
    await settled();
    return ev(() => {
      const x = new OffscreenCanvas(640, 360).getContext('2d');
      x.drawImage(document.querySelector('[data-testid=preview-canvas]'), 0, 0, 640, 360);
      const d = x.getImageData(0, 0, 640, 360).data;
      const n = [0, 0];
      for (let i = 0; i < d.length; i += 4) if (d[i] > 230) n[(i / 4) % 640 < 320 ? 0 : 1]++;
      return n;
    });
  };
  const inB3 = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'b3n').textFx.in);
  const writeB3 = [await litB3(0.02), await litB3(0.7), await litB3(3.5)];
  await ev(() => window.__diretor.playback.seek(0.7));
  await settled();
  await shot('neon-escrito');
  check(
    'Escrever em neon: começa apagado, a luz percorre as letras da esquerda para a direita e no fim tudo está aceso',
    writeB3[0][0] + writeB3[0][1] < writeB3[2][0] * 0.1 && writeB3[1][0] > writeB3[1][1] * 2 && writeB3[2][1] > writeB3[2][0] * 0.5,
    JSON.stringify({ inB3, writeB3 }),
  );
  await page.getByTestId('title-word-1').scrollIntoViewIfNeeded();
  await page.getByTestId('title-word-1').click();
  await page.getByTestId('title-word-weight').selectOption('900');
  const wordsB3 = await ev(() => window.__diretor.session.project.clips.find((c) => c.id === 'b3n').words);
  const lettersB3 = (await tool('get_context', { include: ['timeline', 'letters'] })).timeline.find((c) => c.id === 'b3n').letters;
  check(
    'Uma palavra só: outro peso só nela; a IA recebe onde está cada letra',
    wordsB3?.length === 1 && wordsB3[0].i === 1 && wordsB3[0].weight === 900 && lettersB3.map((l) => l[0]).join('') === 'WALKAWAY' && lettersB3.every((l, i) => !i || l[1] > lettersB3[i - 1][1]),
    JSON.stringify({ wordsB3, lettersB3 }),
  );

  // Desenho SVG: entra como formas editáveis, num grupo, e se desenha sozinho.
  const svgB3 = join(out, 'desenho.svg');
  writeFileSync(svgB3, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect x="10" y="10" width="60" height="80" fill="#ff0000"/><circle cx="140" cy="50" r="35" fill="#00c8ff"/><path d="M10 95 L190 95" stroke="#ffffff" stroke-width="4" fill="none"/></svg>');
  await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'b3n' }]));
  await ev(() => window.__diretor.playback.seek(0));
  await ev((f) => window.__diretor.importPaths([f]), svgB3);
  await untilMs(() => ev(() => window.__diretor.session.project.clips.some((c) => c.group)), 10_000);
  const partsB3 = await ev(() => {
    const s = window.__diretor.session;
    const g = s.project.clips.find((c) => c.group);
    return { name: g?.name, parts: s.project.clips.filter((c) => c.parentId === g?.id).map((c) => [c.kind, c.shape?.type, c.shape?.color]) };
  });
  await ev(() => window.__diretor.playback.seek(1));
  await settled();
  await shot('desenho-svg');
  check('Desenho SVG: cada parte vira uma forma editável, com a cor dela, dentro de um grupo', partsB3.parts.length === 3 && partsB3.parts.every((q) => q[0] === 'shape') && partsB3.parts.some((q) => q[2] === '#ff0000'), JSON.stringify(partsB3));

  // Comparar dois vídeos: o mesmo não acusa nada; com um pedaço mudado, diz quando.
  const cmpA = join(out, 'comparar-a.mp4');
  const cmpB = join(out, 'comparar-b.mp4');
  const madeB3 = await ev((o) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: o }), cmpA);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', cmpA, '-vf', "drawbox=x=300:y=200:w=300:h=200:color=yellow:t=fill:enable='between(t,1,1.9)'", '-c:v', 'libx264', '-crf', '22', cmpB]);
  const cmpSame = await tool('compare_videos', { video: cmpA, reference: cmpA });
  const cmpDiff = await tool('compare_videos', { video: cmpA, reference: cmpB });
  check(
    'Comparar vídeos: iguais não acusam nada; um pedaço mudado aparece com o começo e o fim certos',
    madeB3.ok && cmpSame.different === 0 && cmpDiff.segments?.length === 1 && Math.abs(cmpDiff.segments[0].start - 1) < 0.07 && Math.abs(cmpDiff.segments[0].end - 1.93) < 0.1,
    JSON.stringify({ madeB3: madeB3.ok, same: cmpSame.different, cmpDiff }),
  );
  const cmpNear = await tool('compare_videos', { video: cmpA, reference: cmpB, start: 1.2, end: 1.6, close: true });
  const boxB3 = cmpNear.segments?.[0]?.box ?? [];
  const sizeB3 = await ev(() => window.__diretor.session.project.settings);
  check(
    'Comparar só um trecho, de perto: o começo e o fim do trecho e o lugar que mudou',
    cmpNear.segments?.length === 1 && cmpNear.segments[0].start === 1.2 && Math.abs(cmpNear.segments[0].end - 1.6) < 0.04 && [300 / sizeB3.width, 200 / sizeB3.height, 300 / sizeB3.width, 200 / sizeB3.height].every((v, i) => Math.abs(boxB3[i] - v * 100) < 2),
    JSON.stringify(cmpNear.segments ?? cmpNear),
  );

  // Gravar a tela: escolher o monitor, contar, parar pelo quadradinho e o MP4 cair na Mídia. A imagem aqui é a de mentira
  // do Chromium (o roteiro abre com --use-fake-device-for-media-stream), pequena: o tamanho não conta.
  await page.getByTestId('tab-media').click();
  await page.getByTestId('media-record').click();
  if (!(await untilMs(async () => (await page.getByTestId('record-screen').count()) > 0, 20_000))) {
    skipped.push('gravar a tela (o sistema não mostrou nenhum monitor)');
    await page.keyboard.press('Escape');
  } else {
    await app.evaluate(({ app: a }, to) => a.setPath('videos', to), out);
    await shot('gravar-1-escolher');
    await page.getByTestId('record-start').click();
    const stopB3 = await (async () => {
      for (let i = 0; i < 60; i++) {
        const w = app.windows().find((q) => q.url().startsWith('data:'));
        if (w) return w;
        await page.waitForTimeout(250);
      }
      return null;
    })();
    await page.waitForTimeout(2500);
    await stopB3?.locator('button').click();
    await untilMs(() => ev(() => window.__diretor.session.project.media.some((m) => /Grava/.test(m.path))), 40_000);
    const recB3 = await ev(() => window.__diretor.session.project.media.find((m) => /Grava/.test(m.path)));
    await shot('gravar-2-pronto');
    check('Gravar a tela: contagem, quadradinho para parar e o vídeo pronto na Mídia', !!stopB3 && !!recB3 && recB3.duration > 1.2 && recB3.duration < 12 && existsSync(recB3.path), JSON.stringify({ stop: !!stopB3, recB3 }));
  }
  await ev(({ project, path, dirty }) => {
    const s = window.__diretor.session;
    s.dirty = false;
    s.load(project, path);
    s.dirty = dirty;
  }, keepB3);
}

// ---------- Zoom da cena, zoom que atravessa o corte, borda preta, começo das palavras e camada presa esticada ----------
{
  const keepB4 = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath, dirty: window.__diretor.session.dirty }));
  // Uma textura parada passando de lado (dá para seguir), com faixa preta gravada em cima e embaixo; e uma "voz" a cada 0,8 s.
  const vidB4 = join(out, 'filme com faixa.mp4');
  const vozB4 = join(out, 'voz de teste.wav');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=1600x280:r=30:d=6,format=yuv420p,noise=alls=100:all_seed=3,boxblur=4:2,eq=contrast=3', '-vf', "crop=640:280:x='60*t':y=0,pad=640:360:0:40:black", '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', vidB4]);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.2*(sin(2*PI*220*t)+sin(2*PI*660*t)+sin(2*PI*1540*t))*between(mod(t,0.8),0.3,0.62)*min(1,(mod(t,0.8)-0.3)/0.02)':s=44100:d=6", vozB4]);
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.luts = [];
    p.settings = { width: 360, height: 640, fps: 30 };
    d.session.load(p, null);
    d.pages.set('editar');
    d.playback.seek(0);
  });
  await ev((f) => window.__diretor.importPaths(f, { timeline: 'never' }), [vidB4, vozB4]);
  await untilMs(() => ev(() => window.__diretor.session.project.media.length === 2), 20_000);
  await ev(() => {
    const s = window.__diretor.session;
    const m = (re) => s.project.media.find((x) => re.test(x.path)).id;
    s.dispatch([
      { op: 'addClip', clip: { kind: 'video', id: 'z1', mediaId: m(/faixa/), start: 0, duration: 3 } },
      { op: 'addClip', clip: { kind: 'video', id: 'z2', mediaId: m(/faixa/), start: 3, in: 3, duration: 3 } },
      ...['z1', 'z2'].map((id) => ({ op: 'setProperty', clipId: id, prop: 'scale', value: 3.2 })),
      { op: 'addClip', clip: { kind: 'title', id: 'zt', text: 'AQUI', start: 0.5, duration: 1, style: { fontSize: 40 } } },
      { op: 'setProperty', clipId: 'zt', prop: 'x', value: -72 },
      { op: 'setProperty', clipId: 'zt', prop: 'y', value: -64 },
    ]);
    s.setSelection({ clipIds: ['z1'] });
    window.__diretor.playback.seek(0.6);
  });
  await page.getByTestId('tab-props').click();

  // A faixa preta do arquivo aparece na borda: o painel diz, e um clique põe o menor tamanho que cobre a tela.
  const warnB4 = await page.waitForSelector('[data-testid=size-limit-use]', { timeout: 20_000 }).then((e) => e.textContent()).catch(() => null);
  /** Quanto a primeira e a última linha da prévia têm de imagem (0: preto). */
  const edgesB4 = () =>
    ev(() => {
      const c = document.querySelector('[data-testid=preview-canvas]');
      const x = new OffscreenCanvas(90, 160);
      const g = x.getContext('2d');
      g.drawImage(c, 0, 0, 90, 160);
      const light = (y) => Math.max(...g.getImageData(0, y, 90, 1).data.filter((_, i) => i % 4 === 0));
      return [light(1), light(158)];
    });
  await settled();
  const darkB4 = await edgesB4();
  await shot('zoom-1-borda-preta');
  await page.getByTestId('size-limit-use').click().catch(() => undefined);
  await settled();
  const litB4 = await edgesB4();
  const leastB4 = await ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'z1').props.scale.value);
  check('Tamanho: avisa da faixa preta gravada no arquivo, e um clique põe o menor tamanho que cobre a tela', /Usar 4\d\d%/.test(warnB4 ?? '') && leastB4 > 4 && leastB4 < 4.2 && Math.max(...darkB4) < 30 && Math.min(...litB4) > 50, JSON.stringify({ warnB4, leastB4, darkB4, litB4 }));

  // Aproximar, e o ponto focal marcado em cima do título: ele só cresce, sem sair do lugar.
  await page.getByTestId('scene-zoom-in').click();
  await page.getByTestId('scene-zoom-pick').click();
  const cvB4 = await page.getByTestId('preview-canvas').boundingBox();
  await page.mouse.click(cvB4.x + cvB4.width * 0.3, cvB4.y + cvB4.height * 0.4);
  await page.getByTestId('scene-zoom-to').fill('600').catch(() => undefined);
  await page.keyboard.press('Enter');
  await settled();
  const zoomB4 = await ev(() => {
    const s = window.__diretor.session;
    const c = s.view.clips.find((x) => x.id === 'z1');
    const t = s.view.clips.find((x) => x.id === 'zt');
    return {
      keys: ['scale', 'x', 'y'].map((k) => c.props[k].keyframes.length),
      eases: [...new Set(['scale', 'x', 'y'].map((k) => c.props[k].keyframes[0].ease))],
      to: c.props.scale.keyframes[1].v,
      titleKeys: Object.values(t.props).reduce((n, a) => n + a.keyframes.length, 0),
      at: [0.5, 1, 1.49].map((q) => { const w = window.__diretor.placeOnScreen('zt', q); return [w.x, w.y, w.scale]; }),
    };
  });
  await shot('zoom-2-cena');
  check(
    'Zoom da cena: dois keyframes por propriedade com a mesma curva; o ponto marcado não sai do lugar e o título vai junto sem keyframe',
    zoomB4.keys.every((n) => n === 2) && zoomB4.eases.length === 1 && Math.abs(zoomB4.to - 6) < 0.01 && zoomB4.titleKeys === 0 && zoomB4.at.every((q) => Math.hypot(q[0] - zoomB4.at[0][0], q[1] - zoomB4.at[0][1]) < 1.5) && zoomB4.at[2][2] > zoomB4.at[0][2] * 1.1,
    JSON.stringify(zoomB4),
  );
  await page.getByTestId('scene-zoom-carry').click();
  const looseB4 = await ev(() => [0.5, 1.49].map((q) => window.__diretor.placeOnScreen('zt', q).scale));
  await page.getByTestId('scene-zoom-remove').click();
  const backB4 = await ev(() => { const c = window.__diretor.session.view.clips.find((x) => x.id === 'z1'); return { keys: Object.values(c.props).reduce((n, a) => n + a.keyframes.length, 0), scale: c.props.scale.value }; });
  check('Zoom da cena: desligar “Levar junto” solta o título, e Tirar volta o vídeo ao que era', looseB4[0] === 1 && looseB4[1] === 1 && backB4.keys === 0 && backB4.scale === leastB4, JSON.stringify({ looseB4, backB4 }));

  // Na emenda: os dois lados crescem sem parar no corte.
  await ev((v) => { const s = window.__diretor.session; s.dispatch([{ op: 'setProperty', clipId: 'z2', prop: 'scale', value: v }]); s.setSelection({ clipIds: [] }); window.__diretor.playback.seek(2.5); }, leastB4);
  await page.locator('[data-testid=seam-add]').first().click({ force: true });
  await page.getByTestId('cut-zoom-in').click();
  await page.getByTestId('cut-zoom-power').fill('50').catch(() => undefined);
  await page.keyboard.press('Enter');
  const cutB4 = await ev(() => {
    const s = window.__diretor.session;
    const keys = (id) => s.view.clips.find((x) => x.id === id).props.scale.keyframes.map((k) => [k.t, k.v, k.ease]);
    return { a: keys('z1'), b: keys('z2'), label: s.past.at(-1)?.label };
  });
  await page.getByTestId('cut-zoom').scrollIntoViewIfNeeded();
  await shot('zoom-3-corte');
  check(
    'Zoom que atravessa o corte: o vídeo de antes acelera até o corte e o de depois continua e freia',
    cutB4.a.length === 2 && cutB4.b.length === 2 && cutB4.a[0][2] === 'easeIn' && cutB4.b[0][2] === 'easeOut' && Math.abs(cutB4.a[1][1] / cutB4.a[0][1] - 1.5) < 0.01 && cutB4.a[1][0] === 3 && cutB4.b[0][0] === 0 && cutB4.b[1][1] > cutB4.b[0][1] * 1.2,
    JSON.stringify(cutB4),
  );
  await page.getByTestId('cut-zoom-remove').click();

  // O começo de cada palavra: marcas no clipe, e três títulos acertados 0,1 s antes da voz.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      { op: 'removeClip', clipId: 'zt' },
      { op: 'addClip', clip: { kind: 'audio', id: 'zv', mediaId: s.project.media.find((x) => /voz/.test(x.path)).id, start: 0 } },
      ...[0.45, 1.2, 1.8].map((start, i) => ({ op: 'addClip', clip: { kind: 'title', id: `zw${i}`, text: `P${i}`, start, duration: 0.5 } })),
    ]);
    s.setSelection({ clipIds: ['zv'] });
  });
  await page.getByTestId('words-find').scrollIntoViewIfNeeded();
  await page.getByTestId('words-find').click();
  await page.getByTestId('words-summary').waitFor({ timeout: 30_000 });
  const marksB4 = await page.locator('[data-testid=word-marks] i').count();
  await ev(() => window.__diretor.session.setSelection({ clipIds: ['zw0', 'zw1', 'zw2'] }));
  await page.getByTestId('multi-lead').fill('0.1');
  await page.keyboard.press('Enter');
  await page.getByTestId('multi-words').click();
  const wordsB4 = await ev(() => ({ marks: window.__diretor.session.view.media.find((x) => /voz/.test(x.path)).wordStarts, at: [0, 1, 2].map((i) => window.__diretor.session.view.clips.find((c) => c.id === `zw${i}`).start) }));
  await shot('zoom-4-palavras');
  check(
    'Começo das palavras: marca cada uma pelo som, e “Acertar” põe os títulos um pouco antes da voz',
    wordsB4.marks.length === 8 && marksB4 === 8 && wordsB4.marks.every((t, i) => Math.abs(t - 0.3 - i * 0.8) < 0.04) && wordsB4.at.every((t, i) => Math.abs(t - 0.2 - i * 0.8) < 0.05),
    JSON.stringify({ marksB4, wordsB4 }),
  );

  // Camada presa e depois esticada: o caminho continua sozinho no trecho novo.
  await ev(() => {
    const s = window.__diretor.session;
    s.dispatch([
      ...['zw0', 'zw1', 'zw2'].map((clipId) => ({ op: 'removeClip', clipId })),
      { op: 'addClip', clip: { kind: 'title', id: 'zp', text: 'PRESO', start: 0.3, duration: 0.7, style: { fontSize: 40 } } },
    ]);
    s.setSelection({ clipIds: ['zp'] });
    window.__diretor.playback.seek(0.5);
  });
  await settled();
  await page.getByTestId('stick-scene-start').scrollIntoViewIfNeeded();
  await page.getByTestId('stick-scene-start').click();
  await untilMs(() => ev(() => !!window.__diretor.session.view.clips.find((c) => c.id === 'zp').pin), 30_000);
  const pathB4 = () => ev(() => { const c = window.__diretor.session.view.clips.find((x) => x.id === 'zp'); return { to: c.pin.solve.t.at(-1), end: c.start + c.duration, x: [0.5, 1, 2.4].map((t) => window.__diretor.placeOnScreen('zp', t)?.x), steps: window.__diretor.session.past.length }; });
  const shortB4 = await pathB4();
  const endB4 = page.locator('.field', { hasText: 'Fim (s)' }).locator('input').first();
  await endB4.scrollIntoViewIfNeeded();
  await endB4.fill('2.7');
  await page.keyboard.press('Enter');
  await untilMs(() => ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'zp').pin.solve.t.at(-1) > 2.6), 40_000);
  const longB4 = await pathB4();
  // A textura anda 60 px do arquivo por segundo: na tela, 60 × (360/640) × o tamanho.
  const perSec = -60 * (360 / 640) * leastB4;
  await shot('zoom-5-esticada');
  check(
    'Camada presa: esticar o clipe continua o caminho sozinho no trecho novo, num passo só do desfazer',
    shortB4.to < 2 && longB4.to > 2.6 && Math.abs(longB4.x[1] - longB4.x[0] - 0.5 * perSec) < 4 && Math.abs(longB4.x[2] - longB4.x[1] - 1.4 * perSec) < 8 && Math.abs(longB4.x[0] - shortB4.x[0]) < 0.6 && longB4.steps === shortB4.steps + 1,
    JSON.stringify({ perSec, shortB4, longB4 }),
  );
  await ev(({ project, path, dirty }) => {
    const s = window.__diretor.session;
    s.dirty = false;
    s.load(project, path);
    s.dirty = dirty;
  }, keepB4);
}

// ---------- Rolar sozinha na borda: segurando um clipe perto da borda, a linha do tempo corre para aquele lado ----------
// O Bruno quer levar um som para o começo (ou para depois do fim) arrastando: chegando na borda da linha do tempo, ela
// corre para o lado em que ele está indo, e o bloco segurado continua debaixo do ponteiro (antes ele sumia quando a
// rolagem passava de onde ele estava; e na direita a linha do tempo parava logo depois do fim do vídeo).
{
  const antes = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath }));
  const longMp4 = join(out, 'rolar video.mp4');
  const somM4a = join(out, 'rolar som.m4a');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x1030e0:s=320x180:r=30:d=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', longMp4]);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:a', 'aac', somM4a]);
  await ev(() => {
    const d = window.__diretor;
    const p = structuredClone(d.session.project);
    p.clips = [];
    p.media = [];
    p.settings = { width: 640, height: 360, fps: 30 };
    d.session.load(p, null);
    d.playback.seek(0);
    d.pages.set('editar');
  });
  await ev((f) => window.__diretor.importPaths(f), [longMp4, somM4a]);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 2, null, { timeout: 10_000 });
  const som = await ev(() => window.__diretor.session.project.clips.find((c) => c.kind === 'audio').id);
  await ev((id) => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: id, set: { start: 20 } }], 'Mover clipe'), som);
  // 100 px por segundo: o vídeo de 40 s tem 4.000 px e o som (20 s) fica fora da tela, à direita.
  await ev(() => {
    const z = document.querySelector('[data-testid=zoom]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(z, String(Math.log2(100)));
    z.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const frames = () => ev(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  const state = () =>
    ev((id) => {
      const el = document.querySelector('.timeline .tl-scroll');
      const r = el.getBoundingClientRect();
      const b = document.querySelector(`.timeline [data-clip="${id}"]`);
      const c = window.__diretor.session.project.clips.find((x) => x.id === id);
      return { sl: Math.round(el.scrollLeft), sw: el.scrollWidth, left: r.left, right: r.left + el.clientWidth, start: c.start, floating: !!b?.hasAttribute('data-floating'), x: b ? Math.round(b.getBoundingClientRect().left) : null };
    }, som);
  // O som a uns 400 px da borda da esquerda, com a faixa Música à vista.
  await ev(() => { document.querySelector('.timeline .tl-scroll').scrollLeft = 2000 - 400; });
  await frames();
  await page.locator(`.timeline [data-clip="${som}"]`).scrollIntoViewIfNeeded();
  await frames();
  const grab = async () => {
    const b = await page.locator(`.timeline [data-clip="${som}"]`).boundingBox();
    const y = b.y + b.height / 2;
    await page.mouse.move(b.x + 20, y);
    await page.mouse.down();
    await page.mouse.move(b.x + 40, y, { steps: 3 });
    return y;
  };
  // Para a esquerda: segura perto da borda até ela chegar ao começo; o bloco continua no ponteiro.
  const s0 = await state();
  let y = await grab();
  const px = s0.left + 16;
  await page.mouse.move(px, y, { steps: 8 });
  await page.waitForFunction(() => document.querySelector('.timeline .tl-scroll').scrollLeft < 1, null, { timeout: 10_000 }).catch(() => undefined);
  await frames();
  const holdL = await state();
  await shot('rolar-na-borda-1-esquerda');
  await page.mouse.up();
  const afterL = await state();
  check(
    'segurando um clipe perto da borda da esquerda, a linha do tempo corre até o começo e o bloco continua debaixo do ponteiro',
    s0.sl >= 1500 && holdL.sl === 0 && holdL.floating && Math.abs(holdL.x - (px - 20)) <= 15 && afterL.start === 0,
    JSON.stringify({ s0, holdL, afterL, px }),
  );
  // Para a direita: passa do fim do vídeo (40 s) e a linha do tempo cresce junto, sem parar.
  y = await grab();
  const s1 = await state();
  const pr = s1.right - 12;
  await page.mouse.move(pr, y, { steps: 8 });
  await page.waitForFunction(() => { const el = document.querySelector('.timeline .tl-scroll'); return el.scrollLeft + el.clientWidth > 4800; }, null, { timeout: 15_000 }).catch(() => undefined);
  await frames();
  const holdR = await state();
  await shot('rolar-na-borda-2-direita-depois-do-fim');
  await page.mouse.up();
  const afterR = await state();
  check(
    'segurando um clipe na borda da direita, a linha do tempo continua correndo depois do fim do vídeo e o clipe vai até lá',
    holdR.sl + (holdR.right - holdR.left) > 4800 && holdR.floating && Math.abs(holdR.x - (pr - 20)) <= 15 && afterR.start > 45,
    JSON.stringify({ s1, holdR, afterR, pr }),
  );
  // Um efeito arrastado da galeria também: na altura da linha do tempo, segurando na borda da esquerda, ela volta até o
  // começo e o efeito entra lá (na faixa Efeitos, por fora).
  await page.click('[data-testid=add-effect]');
  await page.waitForSelector('[data-testid=effect-gallery]');
  // A galeria abre na última aba usada (no roteiro, a Atravessar, que não arrasta): escolhe a do VHS.
  await page.click('[data-testid=fx-tab-vhs]');
  const fxTile = page.locator('[data-testid=fx-vhs-gasta]');
  const tb = await fxTile.boundingBox();
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.mouse.down();
  await page.mouse.move(tb.x + tb.width / 2 + 20, tb.y + tb.height / 2 + 20, { steps: 3 });
  await page.locator('.timeline .lane[data-lane=effects]').scrollIntoViewIfNeeded().catch(() => undefined);
  const fxLane = await page.locator('.timeline .lane[data-lane=effects]').boundingBox();
  const s2 = await state();
  await page.mouse.move(s2.left + 16, fxLane.y + fxLane.height / 2, { steps: 10 });
  await page.waitForFunction(() => document.querySelector('.timeline .tl-scroll').scrollLeft < 1, null, { timeout: 10_000 }).catch(() => undefined);
  await frames();
  const fxHold = await state();
  await page.mouse.up();
  await page.waitForTimeout(250);
  const fxBlock = await ev(() => window.__diretor.session.project.clips.filter((c) => c.kind === 'effect').map((c) => c.start));
  check(
    'arrastando um efeito da galeria até a borda da esquerda da linha do tempo, ela volta até o começo e ele entra lá',
    s2.sl > 2000 && fxHold.sl === 0 && fxBlock.length === 1 && fxBlock[0] < 0.5,
    JSON.stringify({ s2: s2.sl, fxHold: fxHold.sl, fxBlock }),
  );
  await ev(({ project, path }) => {
    window.__diretor.session.load(project, path);
    window.__diretor.session.dirty = false;
  }, antes);
}

// ---------- Etiquetas: setinha no quadro da agulha (M ou o botão), na régua ou presa no clipe, nome e cor, pedido citando ----------
// O Bruno marca um quadro com uma setinha colorida e numerada (como os marcadores do CapCut), na linha do tempo inteira
// ou num clipe, para citar nos pedidos à IA ("na etiqueta 2…").
{
  const antes = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath }));
  await freshProject('Etiquetas');
  await ev((f) => window.__diretor.importPaths([f]), src);
  await page.waitForFunction(() => window.__diretor.session.project.clips.length === 1);
  await ev(() => {
    const d = window.__diretor;
    d.session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'ttl_tag', text: 'MARCADO', start: 3, duration: 2 } }]);
    d.session.setSelection({ clipIds: [] });
    d.playback.seek(1);
    document.activeElement?.blur();
  });
  const tagsNow = () => ev(() => window.__diretor.session.project.tags ?? []);
  // M sem nada escolhido: a setinha na régua, no quadro da agulha.
  await page.keyboard.press('m');
  await page.waitForSelector('[data-testid=tag-pin]');
  // O botão Etiqueta (no canto da régua) com o título escolhido e a agulha em cima dele: a setinha fica presa no título.
  await ev(() => {
    window.__diretor.session.setSelection({ clipIds: ['ttl_tag'] });
    window.__diretor.playback.seek(4);
  });
  await page.click('[data-testid=add-tag]');
  await page.waitForSelector('[data-clip=ttl_tag] [data-testid=clip-tag-pin]');
  // Com o título escolhido mas a agulha fora dele, a setinha vai para a régua; no mesmo quadro de novo, não põe outra.
  await ev(() => {
    window.__diretor.session.setSelection({ clipIds: ['ttl_tag'] });
    window.__diretor.playback.seek(6);
    document.activeElement?.blur();
  });
  await page.keyboard.press('m');
  await page.keyboard.press('m');
  const made = await tagsNow();
  // Onde a ponta de cada setinha está (medido de uma vez, sem a rolagem mudar no meio) e onde ela devia estar.
  const pins = await ev((tags) => {
    const ruler = document.querySelector('.timeline .ruler');
    const r = ruler.getBoundingClientRect();
    const tick = [...ruler.querySelectorAll('.tick')].find((t) => /^0:0[1-9]$/.test(t.textContent));
    const pps = tick.offsetLeft / Number(tick.textContent.slice(-1));
    const clipStart = window.__diretor.session.view.clips.find((c) => c.id === 'ttl_tag').start;
    return tags.map((t) => {
      const b = document.querySelector(`[data-tag="${t.id}"]`).getBoundingClientRect();
      const want = (t.clipId ? clipStart + t.at : t.at) * pps;
      return { n: t.n, off: Math.round((b.x + b.width / 2 - r.x - want) * 10) / 10, inRuler: Math.abs(b.bottom - r.bottom) < 3 };
    });
  }, made);
  const pinBox = async (id) => {
    const b = await page.locator(`[data-tag="${id}"]`).boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const p1 = await pinBox(made[0]?.id);
  const pc = await pinBox(made[1]?.id);
  const pps = await ev(() => {
    const tick = [...document.querySelectorAll('.timeline .ruler .tick')].find((t) => /^0:0[1-9]$/.test(t.textContent));
    return tick.offsetLeft / Number(tick.textContent.slice(-1));
  });
  check(
    'etiquetas: M marca a setinha na régua no quadro da agulha; com o clipe escolhido e a agulha nele, ela fica presa no clipe; números 1, 2 e 3 em verde, azul e amarelo, sem repetir no mesmo quadro',
    made.length === 3 && made[0].at === 1 && !made[0].clipId && made[1].clipId === 'ttl_tag' && made[1].at === 1 && made[2].at === 6 && !made[2].clipId &&
      made.map((t) => `${t.n}${t.color}`).join() === '1verde,2azul,3amarelo' &&
      pins.every((q) => Math.abs(q.off) < 1.5) && pins[0].inRuler && !pins[1].inRuler && pins[2].inRuler,
    JSON.stringify({ made, pins }),
  );

  // Arrastar a setinha muda o quadro; a do clipe não sai do clipe (para no fim dele).
  for (const [box, dx] of [[p1, pps * 0.5], [pc, pps * 3]]) {
    await page.mouse.move(box.x, box.y);
    await page.mouse.down();
    await page.mouse.move(box.x + dx, box.y, { steps: 6 });
    await page.mouse.up();
  }
  const dragged = await tagsNow();
  check(
    'etiquetas: arrastar a setinha leva a etiqueta para outro quadro (a do clipe para no fim do clipe)',
    Math.abs(dragged[0].at - 1.5) < 0.04 && dragged[1].clipId === 'ttl_tag' && dragged[1].at === 2,
    JSON.stringify({ pps, dragged }),
  );

  // Botão direito na setinha: nome (escrito na hora), cor e "Pedir algo nesta etiqueta" no chat.
  await page.locator(`[data-tag="${dragged[0].id}"]`).click({ button: 'right' });
  await page.fill('[data-testid=tag-name]', 'Abertura');
  await page.keyboard.press('Enter');
  await page.locator(`[data-tag="${dragged[0].id}"]`).click({ button: 'right' });
  await page.click('[data-testid=tag-color-rosa]');
  await shot('etiquetas-1-menu');
  await page.click('[data-testid=tag-to-chat]');
  const asked = await page.inputValue('[data-testid=ai-input]');
  const named = (await tagsNow())[0];
  const ctxTags = (await tool('get_context')).etiquetas;
  check(
    'etiquetas: nome e cor pelo menu, "Pedir algo nesta etiqueta" escreve no chat, e o get_context da IA traz o quadro de cada uma',
    named.name === 'Abertura' && named.color === 'rosa' && /^na etiqueta 1 \(Abertura\) $/.test(asked) && ctxTags?.length === 3 &&
      ctxTags[0].n === 1 && ctxTags[0].nome === 'Abertura' && ctxTags[0].cor === 'rosa' && Math.abs(ctxTags[0].em - 1.5) < 0.04 && !('clipe' in ctxTags[0]) &&
      ctxTags[1].clipe === 'ttl_tag' && ctxTags[1].em === 5,
    JSON.stringify({ named, asked, ctxTags }),
  );
  await shot('etiquetas-2-linha-do-tempo');

  // O pedido citando a etiqueta leva junto o quadro dela (a IA acha o lugar sem adivinhar).
  await aiReady();
  await page.fill('[data-testid=ai-input]', 'na etiqueta 1 deixa a imagem mais clara');
  const before = iaCalls().length;
  await page.press('[data-testid=ai-input]', 'Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=ai-msg-assistant]')].some((m) => /Etiqueta 1 \(rosa\)/.test(m.textContent)), null, { timeout: 60_000 }).catch(() => undefined);
  const call = iaCalls().slice(before).pop();
  const bubble = await ev(() => [...document.querySelectorAll('[data-testid=ai-msg-user]')].pop()?.textContent ?? '');
  const answer = await ev(() => [...document.querySelectorAll('[data-testid=ai-msg-assistant]')].pop()?.textContent ?? '');
  check(
    'etiquetas: o pedido "na etiqueta 1" vai à IA com o quadro da etiqueta (o chat mostra só o que foi escrito)',
    !!call && /^na etiqueta 1 deixa a imagem mais clara\n\nEtiquetas que o usuário pôs/.test(call.text) && /Etiqueta 1 «Abertura» \(rosa\): aponta 1,\d+ s/.test(call.text) &&
      /Etiqueta 2 \(azul\): aponta 5 s .*presa no clipe ttl_tag/.test(call.text) && /na etiqueta 1 deixa a imagem mais clara/.test(bubble) && !/Etiquetas que/.test(bubble) && /Etiqueta 1 \(rosa\): em 1\.\d+ s/.test(answer),
    JSON.stringify({ texto: call?.text, bubble, answer }),
  );

  // Um clique escolhe a etiqueta (o quadro fica marcado por todas as faixas e a agulha vai até lá); Delete tira só a etiqueta.
  await ev(() => window.__diretor.playback.seek(0));
  await page.locator(`[data-tag="${dragged[2].id}"]`).click();
  const frame = await page.locator('[data-testid=tag-frame]').count();
  const seeked = await ev(() => window.__diretor.playback.get().time);
  await ev(() => document.activeElement?.blur());
  await page.keyboard.press('Delete');
  const afterDelete = await ev(() => ({ tags: window.__diretor.session.project.tags.map((t) => t.n), clips: window.__diretor.session.project.clips.length }));
  // Apagar o título leva a setinha presa nele junto; Ctrl+Z volta os dois.
  await ev(() => window.__diretor.session.dispatch([{ op: 'removeClip', clipId: 'ttl_tag' }]));
  const noClip = await tagsNow();
  await ev(() => window.__diretor.session.undo());
  const back = await tagsNow();
  check(
    'etiquetas: clicar marca o quadro e leva a agulha, Delete tira só a etiqueta, e o clipe apagado leva a setinha dele (Ctrl+Z volta)',
    frame === 1 && Math.abs(seeked - 6) < 0.04 && JSON.stringify(afterDelete.tags) === '[1,2]' && afterDelete.clips === 2 && !noClip.some((t) => t.n === 2) && back.some((t) => t.n === 2),
    JSON.stringify({ frame, seeked, afterDelete, noClip: noClip.map((t) => t.n), back: back.map((t) => t.n) }),
  );

  // Com um rascunho da IA que corta aberto, a linha do tempo mostra os tempos do rascunho: a setinha marcada (M) aparece
  // na agulha, e não no tempo de antes do corte (o Bruno marcava e não via a etiqueta). Aceitar leva a etiqueta junto.
  const auto = await ev(() => window.__diretor.session.settings.autoApply);
  const drafted = await ev(() => {
    const d = window.__diretor;
    d.session.updateSettings({ autoApply: false });
    const r = d.session.propose({ baseRevision: d.session.project.revision, title: 'Corte', steps: [{ label: 'Corte', ops: [{ op: 'removeRanges', ranges: [[0.2, 1.2]] }] }] });
    d.session.setSelection({ clipIds: [] });
    d.playback.seek(2);
    document.activeElement?.blur();
    return r.ok ? d.session.draftInfo.ripple : r.message;
  });
  const beforeDraftTags = (await tagsNow()).map((t) => t.id);
  await page.keyboard.press('m');
  const inDraft = (await tagsNow()).find((t) => !beforeDraftTags.includes(t.id));
  const draftPin = inDraft
    ? await ev((id) => {
        const r = document.querySelector('.timeline .ruler').getBoundingClientRect();
        const tick = [...document.querySelectorAll('.timeline .ruler .tick')].find((t) => /^0:0[1-9]$/.test(t.textContent));
        const pps = tick.offsetLeft / Number(tick.textContent.slice(-1));
        const b = document.querySelector(`[data-tag="${id}"]`)?.getBoundingClientRect();
        return b ? Math.round((b.x + b.width / 2 - r.x - 2 * pps) * 10) / 10 : null;
      }, inDraft.id)
    : null;
  await shot('etiquetas-3-no-rascunho');
  const accepted = await ev(() => window.__diretor.session.acceptStep());
  const afterAccept = (await tagsNow()).find((t) => t.id === inDraft?.id);
  check(
    'etiquetas: no rascunho que corta, M põe a setinha na agulha (gravada no quadro de antes do corte) e aceitar o rascunho a leva junto',
    drafted === true && !!inDraft && Math.abs(inDraft.at - 3) < 0.04 && draftPin !== null && Math.abs(draftPin) < 1.5 && accepted && Math.abs(afterAccept?.at - 2) < 0.04,
    JSON.stringify({ drafted, inDraft, draftPin, accepted, afterAccept }),
  );
  await ev((a) => window.__diretor.session.updateSettings({ autoApply: a }), auto);

  // Volta o projeto de antes (o último teste exporta ele).
  await ev(({ project, path }) => {
    window.__diretor.session.load(project, path);
    window.__diretor.session.dirty = false;
  }, antes);
}

// ---------- Claude de fora (Claude Code no computador ou Claude Desktop): o que a pessoa faz no Diretor chega a ele ----------
// O Bruno pede vídeos por outra conversa (o Claude Code no computador, ligado pelo conector). O ajuste escrito embaixo de um
// print, "Aprovar e montar" e o que ele escreve no chat do Diretor vão para a caixa desse Claude (get_user_messages), sem
// copiar e colar e sem o Claude do Diretor responder no lugar dele. Aqui o Claude de fora é o cliente MCP do teste.
{
  await discardOpen();
  const keepFora = await ev(() => ({ project: structuredClone(window.__diretor.session.project), path: window.__diretor.session.filePath, dirty: window.__diretor.session.dirty }));
  await ev(() => {
    const s = window.__diretor.session;
    s.dirty = false;
    const p = structuredClone(s.project);
    p.clips = [];
    p.name = 'Claude de fora';
    p.tracks = p.tracks.map((t) => ({ ...t, hidden: false, locked: false }));
    s.load(p, null);
  });
  await page.click('[data-testid=ai-tab-claude]');
  const iaBeforeFora = iaCalls().length;
  const foraScenes = [
    { start: 0, end: 1.5, title: 'Logo', what: 'A logo aparece no meio', at: 0.7 },
    { start: 1.5, end: 3, title: 'Passagem pelo glitch', what: 'A logo treme com glitch', at: 2.2 },
  ];
  const foraSteps = (size) => [
    { label: 'Logo', ops: [
      { op: 'addClip', clip: { kind: 'shape', id: 'fora_fundo', start: 0, duration: 3, shape: { type: 'rect', width: 4000, height: 4000, color: '#1d2b4f' } } },
      { op: 'addClip', clip: { kind: 'title', id: 'fora_logo', text: 'LOGO', start: 0, duration: 3, style: { fontSize: size } } },
    ] },
  ];
  const foraShots = () =>
    page
      .waitForFunction(() => {
        const imgs = [...document.querySelectorAll('[data-testid=storyboard-card] [data-testid=sb-shot] img')];
        return imgs.length === 2 && imgs.every((i) => i.complete && i.naturalWidth > 0);
      }, null, { timeout: 40_000 })
      .then(() => true)
      .catch(() => false);
  const ctxF = await tool('get_context');
  const sbF = await tool('propose_storyboard', { title: 'Logo com glitch', scenes: foraScenes, baseRevision: ctxF.revision, steps: foraSteps(90) });
  const shotsF = await foraShots();
  const routeNow = () =>
    ev(() => ({
      route: document.querySelector('[data-testid=ai-route]')?.dataset.route ?? null,
      label: document.querySelector('[data-testid=ai-route]')?.textContent ?? '',
      placeholder: document.querySelector('[data-testid=ai-input]')?.getAttribute('placeholder'),
      saved: JSON.parse(localStorage.getItem('diretor.chat.fora') ?? 'null')?.route ?? null,
    }));
  // O chat nunca troca sozinho para o Claude de fora: o botão no canto da caixa diz para quem vai, e um clique troca.
  const routeF0 = await routeNow();
  await page.click('[data-testid=ai-route]');
  const routeF = await routeNow();
  check(
    'Claude de fora: os prints dele aparecem na aba Claude e a resposta ensina a esperar a decisão por get_user_messages; o chat continua no Claude Diretor até a pessoa clicar em Claude Desktop (e o Diretor lembra)',
    sbF.status === 'shown' && /get_user_messages/.test(sbF.next ?? '') && !/colar/.test(sbF.next ?? '') && shotsF &&
      routeF0.route === 'here' && /Claude Diretor/.test(routeF0.label) && /^Peça ao Claude/.test(routeF0.placeholder ?? '') &&
      routeF.route === 'outside' && /Claude Desktop/.test(routeF.label) && /Claude Desktop/.test(routeF.placeholder ?? '') && routeF.saved === 'outside',
    JSON.stringify({ status: sbF.status, next: sbF.next, shotsF, routeF0, routeF }),
  );

  // O ajuste embaixo do print 2: vai para a caixa do Claude de fora (nada de "cole no Claude Desktop"), e o cartão fica.
  await page.locator('[data-testid=sb-moment-note]').nth(1).fill('menos glitch, está muito forte');
  await page.click('[data-testid=sb-adjust]');
  await page.waitForSelector('[data-testid=sb-sent]', { timeout: 5_000 }).catch(() => undefined);
  const sentF = await ev(() => ({
    sent: document.querySelector('[data-testid=sb-sent]')?.dataset.read ?? null,
    bubble: [...document.querySelectorAll('[data-testid=ai-msg-user]')].pop()?.textContent ?? '',
    read: [...document.querySelectorAll('[data-testid=outside-read]')].pop()?.dataset.read ?? null,
    toast: document.querySelector('.toast')?.textContent ?? '',
    card: !!document.querySelector('[data-testid=storyboard-card]'),
  }));
  const inboxF = await tool('get_user_messages');
  const readF = await page
    .waitForFunction(() => document.querySelector('[data-testid=sb-sent]')?.dataset.read === 'yes' && [...document.querySelectorAll('[data-testid=outside-read]')].pop()?.dataset.read === 'yes', null, { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  const againF = await tool('get_user_messages');
  const stateF = await tool('get_proposal', { proposalId: sbF.id });
  check(
    'Claude de fora: "Refazer o print com o ajuste" manda o pedido completo para ele (uma vez só), o Claude do Diretor fica quieto e a conversa mostra quando ele leu',
    sentF.sent === 'no' && sentF.card && /^Ajustar o print: 2\. menos glitch/.test(sentF.bubble) && sentF.read === 'no' && !/cole no|copiad/.test(sentF.toast) &&
      inboxF.messages?.length === 1 && inboxF.messages[0].kind === 'prints_adjust' && inboxF.messages[0].storyboardId === sbF.id &&
      inboxF.messages[0].text.startsWith(`Ajuste os prints do roteiro (${sbF.id})`) && inboxF.messages[0].text.includes('2. 0:02,2 · Passagem pelo glitch: menos glitch, está muito forte') &&
      readF && againF.messages?.length === 0 && iaCalls().length === iaBeforeFora &&
      stateF.kind === 'storyboard' && stateF.sent === 'adjust' && stateF.notes?.[0]?.note === 'menos glitch, está muito forte',
    JSON.stringify({ sentF, inbox: inboxF.messages, readF, again: againF, stateF, ia: iaCalls().length - iaBeforeFora }),
  );
  await page.evaluate(() => document.querySelector('[data-testid=sb-sent]')?.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  await shot('claude-de-fora-1-ajuste-enviado');

  // Ele está esperando (get_user_messages com waitSeconds) e a pessoa escreve no chat do Diretor: chega na hora, para ele.
  const t0F = Date.now();
  const waitingF = tool('get_user_messages', { waitSeconds: 20 });
  const listeningF = await page
    .waitForFunction(() => /ouvindo/.test(document.querySelector('.desktop-alt')?.textContent ?? ''), null, { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  await page.fill('[data-testid=ai-input]', 'deixa a logo maior');
  await page.press('[data-testid=ai-input]', 'Enter');
  const heardF = await waitingF;
  check(
    'Claude de fora: esperando, ele recebe na hora o que a pessoa escreve no chat do Diretor (e o Claude do Diretor não roda)',
    listeningF && heardF.messages?.length === 1 && heardF.messages[0].kind === 'message' && heardF.messages[0].text === 'deixa a logo maior' && Date.now() - t0F < 15_000 && iaCalls().length === iaBeforeFora,
    JSON.stringify({ listeningF, heard: heardF.messages, ms: Date.now() - t0F }),
  );

  // Ele manda os prints novos (a logo maior, o glitch mais leve) e espera a decisão com get_proposal no id do roteiro.
  const ctxF2 = await tool('get_context');
  const sbF2 = await tool('propose_storyboard', { title: 'Logo com glitch', scenes: foraScenes, baseRevision: ctxF2.revision, steps: foraSteps(140) });
  const shotsF2 = await foraShots();
  const noSentF2 = await ev(() => !document.querySelector('[data-testid=sb-sent]'));
  const decisionF = tool('get_proposal', { proposalId: sbF2.id, waitSeconds: 20 });
  await page
    .waitForFunction(() => /ouvindo/.test(document.querySelector('.desktop-alt')?.textContent ?? ''), null, { timeout: 5_000 })
    .catch(() => undefined);
  await page.click('[data-testid=sb-approve]');
  const decidedF = await decisionF;
  const builtF = await ev(() => {
    const s = window.__diretor.session;
    const p = s.proposals.at(-1);
    while (s.openProposal && s.acceptStep()) {
      /* rascunho: aceita, como a pessoa faria */
    }
    return { id: p?.id, size: s.project.clips.find((c) => c.id === 'fora_logo')?.style?.fontSize ?? null };
  });
  const approvedMsg = decidedF.userMessages?.[0];
  check(
    'Claude de fora: "Aprovar e montar" monta o que a pessoa viu e acorda a espera dele no roteiro (get_proposal com rot_), com o aviso para conferir',
    shotsF2 && noSentF2 && decidedF.kind === 'storyboard' && decidedF.status === 'approved' && approvedMsg?.kind === 'prints_approved' && approvedMsg?.proposalId === builtF.id &&
      /^Prints aprovados \(rot_/.test(approvedMsg?.text ?? '') && /render_draft/.test(approvedMsg?.text ?? '') && builtF.size === 140 && iaCalls().length === iaBeforeFora,
    JSON.stringify({ shotsF2, noSentF2, decided: { kind: decidedF.kind, status: decidedF.status, msg: approvedMsg }, builtF }),
  );
  const feedF = await ev(() => [...document.querySelectorAll('[data-testid=outside-read]')].map((e) => e.dataset.read));
  await page.evaluate(() => {
    const box = document.querySelector('.assist-scroll');
    box.scrollTo({ top: box.scrollHeight });
  });
  await page.waitForTimeout(300);
  await shot('claude-de-fora-2-conversa');

  // Outro clique no canto: as mensagens voltam para o Claude que roda dentro do Diretor (e fica guardado).
  await page.click('[data-testid=ai-route]');
  const hereF = await routeNow();
  check(
    'Claude de fora: a conversa mostra o que foi para ele e que ele leu; outro clique volta as mensagens para o Claude Diretor',
    feedF.length === 3 && feedF.every((r) => r === 'yes') && hereF.route === 'here' && /^Peça ao Claude/.test(hereF.placeholder ?? '') && hereF.saved === 'here',
    JSON.stringify({ feedF, hereF }),
  );

  // "Tudo pronto" no roteiro montado: pergunta antes ("Tem certeza? Está tudo certo?") e só no segundo clique faz o vídeo
  // final (vídeo com som, mesmo com "Só o áudio" escolhido na tela Exportar), mostra o andamento no roteiro e avisa o Claude de fora.
  const readyDir = join(out, 'tudo pronto');
  mkdirSync(readyDir, { recursive: true });
  const prefsF = await ev(() => window.__diretor.exportQueue.prefs());
  await ev((dir) => window.__diretor.exportQueue.setPrefs({ dir, content: 'audio' }), readyDir);
  const nQF = await ev(() => window.__diretor.exportQueue.items().length);
  await page.waitForSelector('[data-testid=storyboard-approved] [data-testid=sb-ready]', { timeout: 10_000 });
  const readyBtnF = (await page.textContent('[data-testid=sb-ready]'))?.trim();
  // Conferindo trecho por trecho na tela grande: o "Tudo pronto" também está lá, e fecha a tela grande antes de perguntar.
  await page.locator('[data-testid=storyboard-approved] [data-testid=sb-frame]').nth(1).click();
  const partDoneF = await page
    .waitForSelector('[data-testid=part-done]', { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (partDoneF) await page.click('[data-testid=part-done]');
  await page.waitForSelector('[data-testid=sb-ready-dialog]', { timeout: 5_000 }).catch(() => undefined);
  await page.waitForTimeout(300);
  const askF = await ev(() => ({
    viewer: !!document.querySelector('[data-testid=part-view]'),
    title: document.querySelector('#sb-ready-title')?.textContent ?? null,
    text: document.querySelector('[data-testid=sb-ready-dialog] p')?.textContent ?? '',
    queued: window.__diretor.exportQueue.items().length,
  }));
  await shot('tudo-pronto-1-tem-certeza');
  await page.click('[data-testid=sb-ready-cancel]');
  const noF = await ev(() => ({ open: !!document.querySelector('[data-testid=sb-ready-dialog]'), queued: window.__diretor.exportQueue.items().length }));
  check(
    'Tudo pronto: o botão fica no roteiro montado e na tela grande do trecho; o primeiro clique só pergunta "Tem certeza? Está tudo certo?" e "Ainda não" não faz nada',
    /Tudo pronto/.test(readyBtnF ?? '') && partDoneF && !askF.viewer && askF.title === 'Tem certeza? Está tudo certo?' && /vídeo final/.test(askF.text) && askF.queued === nQF && !noF.open && noF.queued === nQF,
    JSON.stringify({ readyBtnF, partDoneF, askF, noF }),
  );
  // Clique duplo no "Tudo pronto" abre a pergunta, mas não responde por ela; o "Sim" faz o vídeo.
  await page.dblclick('[data-testid=sb-ready]');
  await page.waitForTimeout(400);
  const dblF = await ev(() => ({ open: !!document.querySelector('[data-testid=sb-ready-dialog]'), queued: window.__diretor.exportQueue.items().length }));
  await page.click('[data-testid=sb-ready-ok]');
  await page.waitForFunction((n) => window.__diretor.exportQueue.items().length > n, nQF, { timeout: 15_000 }).catch(() => undefined);
  const itemF = await ev(() => {
    const it = window.__diretor.exportQueue.items().at(-1);
    return it ? { out: it.outPath, content: it.output.content } : null;
  });
  const makingF = await page
    .waitForSelector('[data-testid=sb-ready-status]', { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  const toldF = await tool('get_user_messages');
  await page.waitForFunction(() => window.__diretor.exportQueue.items().every((it) => !['waiting', 'running'].includes(it.state)), null, { timeout: 120_000 }).catch(() => undefined);
  const doneF = await page
    .waitForSelector('[data-testid=sb-ready-status][data-state=done]', { timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  const finalF = await ev(() => ({
    status: document.querySelector('[data-testid=sb-ready-status]')?.textContent ?? '',
    again: document.querySelector('[data-testid=sb-ready]')?.textContent?.trim() ?? '',
    segment: !!document.querySelector('[data-testid=segment-bar]'),
  }));
  await page.evaluate(() => document.querySelector('[data-testid=storyboard-approved]')?.scrollIntoView({ block: 'end' }));
  await page.waitForTimeout(300);
  await shot('tudo-pronto-2-video-pronto');
  const toldMsg = toldF.messages?.find((m) => /^Tudo pronto \(rot_/.test(m.text));
  check(
    'Tudo pronto: "Sim, fazer o vídeo" põe o vídeo final (com som) na fila, mostra o andamento no roteiro, tira a marca do trecho, avisa o Claude de fora e, pronto, oferece fazer de novo',
    dblF.open && dblF.queued === nQF && !!itemF && itemF.content === 'both' && itemF.out.startsWith(readyDir) && existsSync(itemF.out) && makingF && doneF &&
      /Vídeo pronto/.test(finalF.status) && finalF.again === 'Fazer o vídeo de novo' && !finalF.segment && toldMsg?.kind === 'message' && toldMsg.storyboardId === sbF2.id && toldMsg.text.includes(basename(itemF.out)),
    JSON.stringify({ dblF, itemF, makingF, doneF, finalF, told: toldF.messages }),
  );
  if (itemF) dropIfOk(itemF.out, doneF);
  await ev(() => window.__diretor.exportQueue.clearFinished());
  await ev((p) => window.__diretor.exportQueue.setPrefs({ dir: p.dir, content: p.content }), prefsF);

  // Os dois Claudes no mesmo chat. O Bruno escreveu ao Claude Desktop e depois pediu ao Claude do Diretor "faz o que eu
  // pedi": para o Claude do Diretor era uma conversa do zero (nada do que foi para o Desktop passava por ele). Agora vai
  // junto da mensagem, como contexto, e ele lê o chat (get_chat_history). E o Desktop recebe a conversa com o do Diretor.
  const lastAnswer = () => ev(() => [...document.querySelectorAll('[data-testid=ai-msg-assistant]')].pop()?.textContent ?? '');
  const askHere = async (msg) => {
    const n = iaCalls().length;
    const before = await ev(() => document.querySelectorAll('[data-testid=ai-msg-assistant]').length);
    await page.fill('[data-testid=ai-input]', msg);
    await page.press('[data-testid=ai-input]', 'Enter');
    await page.waitForFunction((b) => document.querySelectorAll('[data-testid=ai-msg-assistant]').length > b, before, { timeout: 60_000 }).catch(() => undefined);
    await page.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 }).catch(() => undefined);
    await discardOpen();
    return iaCalls()[n];
  };
  const cA = await askHere('faz o que eu pedi ao outro Claude');
  const replyA = await lastAnswer();
  await page.evaluate(() => {
    const box = document.querySelector('.assist-scroll');
    box.scrollTo({ top: box.scrollHeight });
  });
  await page.waitForTimeout(300);
  await shot('os-dois-claudes-1-chat');
  const cB = await askHere('obrigado');
  check(
    'os dois Claudes: o Claude do Diretor recebe, antes da mensagem, o que a pessoa escreveu ao Claude Desktop (uma vez só) e lê a conversa do chat quando ela fala do que pediu',
    cA?.text === 'faz o que eu pedi ao outro Claude' && /Claude Desktop/.test(cA?.context ?? '') && (cA?.context ?? '').includes('deixa a logo maior') &&
      /^Você pediu ao Claude Desktop: \S/.test(replyA) && cB?.text === 'obrigado' && cB?.context === null && /^sim-/.test(cB?.resume ?? ''),
    JSON.stringify({ cA: { text: cA?.text, context: cA?.context, resume: cA?.resume }, replyA, cB: { text: cB?.text, context: cB?.context, resume: cB?.resume } }),
  );
  const talkA = await tool('get_user_messages');
  const talkA2 = await tool('get_user_messages');
  const histA = await tool('get_chat_history', { last: 8 });
  check(
    'os dois Claudes: o Claude Desktop recebe uma vez a conversa da pessoa com o Claude do Diretor (só contexto) e lê o chat inteiro, com quem falou com quem',
    !!talkA.chatWithDiretor?.some((m) => m.who === 'usuário → Claude do Diretor' && m.text === 'faz o que eu pedi ao outro Claude') &&
      !!talkA.chatWithDiretor?.some((m) => m.who === 'Claude do Diretor' && /^Você pediu ao Claude Desktop/.test(m.text)) &&
      !talkA.chatWithDiretor?.some((m) => m.who === 'usuário → Claude Desktop') && /Não refaça/.test(talkA.chatWithDiretorNote ?? '') && !talkA2.chatWithDiretor &&
      !!histA.messages?.some((m) => m.who === 'usuário → Claude Desktop' && m.text === 'deixa a logo maior') && histA.messages?.at(-1)?.who === 'Claude do Diretor',
    JSON.stringify({ talkA, talkA2, histA }),
  );
  await ev(({ project, path, dirty }) => {
    const s = window.__diretor.session;
    s.dirty = false;
    s.load(project, path);
    s.dirty = dirty;
  }, keepFora);
}

// ---------- Claude importa um arquivo do computador para a Mídia (import_media) ----------
// O Bruno baixa um pedaço de vídeo (a logo brilhando, em pé e a 60 fps) e pede ao Claude de fora para usar. Antes,
// importar do computador era só pelo botão: agora o Claude passa o caminho, o arquivo entra na Mídia como no Adicionar
// mídia (com a cópia leve e a miniatura), sem duplicar, com uma linha no chat, e erros claros quando o caminho não serve.
{
  await discardOpen();
  const keepImp = await ev(() => ({ project: structuredClone(window.__diretor.session.project), path: window.__diretor.session.filePath, dirty: window.__diretor.session.dirty }));
  // Numa cópia do projeto (nada do projeto do teste muda).
  await ev(() => {
    const s = window.__diretor.session;
    s.dirty = false;
    const p = structuredClone(s.project);
    p.name = 'Importar pelo Claude (cópia)';
    s.load(p, null);
  });
  const downloadsImp = join(out, 'Downloads ação');
  mkdirSync(downloadsImp, { recursive: true });
  const logoImp = join(downloadsImp, 'Brilho logo VI (5,42 a 6,30).mp4');
  // 1080x1920, 60 fps, 0,9 s (54 quadros), sem som: como o pedaço que o Bruno baixou.
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=60:duration=0.9', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', logoImp]);
  const pngImp = join(downloadsImp, 'logo.png');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x22aa66:size=400x300', '-frames:v', '1', pngImp]);
  const wavImp = join(downloadsImp, 'batida.wav');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', wavImp]);
  const before = await ev(() => ({ media: window.__diretor.session.project.media.length, clips: window.__diretor.session.project.clips.length, revision: window.__diretor.session.revision }));
  await ev(() => window.__diretor.pages.set('midia'));
  const r1 = await tool('import_media', { path: logoImp });
  const after1 = await ev((p) => {
    const s = window.__diretor.session;
    const m = s.project.media.find((x) => x.path === p);
    const last = s.activity.at(-1);
    // Uma linha só: a do passo ("Claude conferiu um arquivo...") não se repete logo depois.
    return { media: s.project.media.length, clips: s.project.clips.length, m, line: last?.kind === 'info' ? last.text : '', toolLine: last?.kind === 'tool' ? last.text : null };
  }, logoImp);
  const card = await page.waitForSelector(`[data-media-id="${r1.mediaId}"]`, { timeout: 10_000 }).then(() => true).catch(() => false);
  check(
    'import_media: o vídeo em pé de 60 fps entra na Mídia (só na Mídia, não na linha do tempo) com tamanho, duração e FPS, e o Claude recebe o mediaId',
    /^med_/.test(r1.mediaId ?? '') && r1.kind === 'video' && r1.w === 1080 && r1.h === 1920 && r1.fps === 60 && Math.abs(r1.duration - 0.9) < 0.05 && r1.hasAudio === false &&
      r1.name === basename(logoImp) && /propose_edit/.test(r1.hint ?? '') && after1.media === before.media + 1 && after1.clips === before.clips && after1.m?.id === r1.mediaId && card,
    JSON.stringify({ r1, after1, card }),
  );
  const chatLine = await page
    .waitForFunction((name) => [...document.querySelectorAll('.chat-panel .item.info')].some((el) => el.textContent.includes(name)), basename(logoImp), { timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check(
    'import_media: uma linha no chat do Diretor diz o que o Claude Desktop importou (nome, tamanho e FPS)',
    after1.line === `Claude Desktop importou na Mídia: ${basename(logoImp)} (vídeo de 0,9 s, 1080×1920, 60 fps)` && chatLine && !after1.toolLine,
    JSON.stringify({ line: after1.line, chatLine, toolLine: after1.toolLine }),
  );
  // A cópia leve sai sozinha, como no botão Importar (o vídeo em pé passa de 720p).
  const proxyImp = await page
    .waitForFunction((p) => window.__diretor.proxies.status(p)?.state === 'ready', logoImp, { timeout: 90_000 })
    .then(() => true)
    .catch(() => false);
  const thumbImp = await page
    .waitForFunction((id) => {
      // O cartão de vídeo mostra um quadro do próprio vídeo (o da cópia leve, quando pronta).
      const v = document.querySelector(`[data-media-id="${id}"] video`);
      return !!v && v.readyState >= 2 && v.videoWidth > 0;
    }, r1.mediaId, { timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  check('import_media: a cópia leve (prévia) e a miniatura saem sozinhas, como no Adicionar mídia', proxyImp && thumbImp, JSON.stringify({ proxy: await ev((p) => window.__diretor.proxies.status(p), logoImp), thumbImp }));
  await page.evaluate((id) => document.querySelector(`[data-media-id="${id}"]`)?.scrollIntoView({ block: 'center' }), r1.mediaId);
  await page.evaluate(() => {
    const box = document.querySelector('.assist-scroll');
    box?.scrollTo({ top: box.scrollHeight });
  });
  await page.waitForTimeout(400);
  await shot('importar-pelo-claude-1-midia');
  // O mesmo arquivo de novo (no Windows, escrito com outra barra e outras maiúsculas): devolve a mesma mídia, sem duplicar.
  const again = process.platform === 'win32' ? logoImp.replace(/\\/g, '/').toUpperCase() : `"${logoImp}"`;
  const r2 = await tool('import_media', { path: again });
  const after2 = await ev(() => window.__diretor.session.project.media.length);
  check(
    'import_media: o mesmo arquivo de novo devolve o mediaId que já estava, sem duplicar',
    r2.mediaId === r1.mediaId && r2.alreadyInMedia === true && after2 === after1.media,
    JSON.stringify({ again, r2, after2 }),
  );
  await ev(() => window.__diretor.pages.set('editar'));
  // Imagem (com o nome escolhido) e som também entram, e o mediaId serve para pôr na linha do tempo pelo propose_edit.
  const r3 = await tool('import_media', { path: pngImp, name: 'Logo verde' });
  const r4 = await tool('import_media', { path: wavImp });
  // Ctrl+Z tira o que o Claude importou (cada arquivo é um passo): os dois últimos saem, o vídeo fica.
  await ev(() => {
    window.__diretor.session.undo();
    window.__diretor.session.undo();
  });
  const undone = await ev((ids) => ids.map((id) => window.__diretor.session.project.media.some((m) => m.id === id)), [r1.mediaId, r3.mediaId, r4.mediaId]);
  check('import_media: Ctrl+Z desfaz o que o Claude importou, um arquivo por vez', JSON.stringify(undone) === '[true,false,false]', JSON.stringify({ undone }));
  const ctxImp = await tool('get_context');
  const propImp = await tool('propose_edit', {
    requestId: 'importar-logo',
    baseRevision: ctxImp.revision,
    title: 'Logo brilhando no começo',
    steps: [{ label: 'Logo', ops: [{ op: 'addClip', clip: { kind: 'video', id: 'imp_logo', mediaId: r1.mediaId, start: 0, row: 1 } }] }],
  });
  const draftImp = await ev(() => window.__diretor.session.view.clips.find((c) => c.id === 'imp_logo') ?? null);
  await discardOpen();
  check(
    'import_media: imagem (com o nome pedido) e som entram com o tipo certo, e o vídeo importado vai para a linha do tempo pelo propose_edit',
    r3.kind === 'image' && r3.w === 400 && r3.h === 300 && r3.name === 'Logo verde' && r4.kind === 'audio' && Math.abs(r4.duration - 2) < 0.1 &&
      !!propImp.id && !propImp.error && draftImp?.mediaId === r1.mediaId,
    JSON.stringify({ r3, r4, propImp, draftImp }),
  );
  // Caminhos que não servem: nada entra na Mídia e o erro diz o motivo.
  const mkvImp = join(downloadsImp, 'outro.mkv');
  writeFileSync(mkvImp, 'x');
  const emptyImp = join(downloadsImp, 'baixando.mp4');
  writeFileSync(emptyImp, '');
  const brokenImp = join(downloadsImp, 'quebrado.mp4');
  writeFileSync(brokenImp, Buffer.alloc(4096, 7));
  const folderImp = join(downloadsImp, 'pasta.png');
  mkdirSync(folderImp, { recursive: true });
  const mediaBeforeBad = await ev(() => window.__diretor.session.project.media.length);
  const bad = {
    missing: await tool('import_media', { path: join(downloadsImp, 'não existe.mp4') }),
    link: await tool('import_media', { path: 'https://www.youtube.com/watch?v=abc' }),
    relative: await tool('import_media', { path: 'Downloads/video.mp4' }),
    mkv: await tool('import_media', { path: mkvImp }),
    empty: await tool('import_media', { path: emptyImp }),
    broken: await tool('import_media', { path: brokenImp }),
    folder: await tool('import_media', { path: folderImp }),
  };
  const mediaAfterBad = await ev(() => window.__diretor.session.project.media.length);
  check(
    'import_media: caminho que não existe, link, caminho incompleto, tipo que o Diretor não abre, arquivo vazio, quebrado ou pasta: erro claro e nada entra',
    bad.missing.error === 'not_found' && /não existe\.mp4/.test(bad.missing.message) && bad.link.error === 'invalid_path' && /link/.test(bad.link.message) &&
      bad.relative.error === 'invalid_path' && bad.mkv.error === 'unsupported_type' && /mp4/.test(bad.mkv.message) && bad.empty.error === 'empty_file' &&
      bad.broken.error === 'unreadable' && bad.folder.error === 'not_a_file' && mediaAfterBad === mediaBeforeBad,
    JSON.stringify(bad),
  );
  await ev(({ project, path, dirty }) => {
    const s = window.__diretor.session;
    s.dirty = false;
    s.load(project, path);
    s.dirty = dirty;
  }, keepImp);
}

// ---------- Tela Projetos: lista com miniatura, busca, abrir, renomear, duplicar, tirar da lista e excluir ----------
{
  // Os blocos de antes devolvem o projeto deles com `dirty = false`, mesmo se o arquivo ainda não tinha a última mudança:
  // marcado como mudado, uma ida e volta à lista grava o que está na tela (antes dos arquivos novos, que são os mais recentes).
  await ev(() => void (window.__diretor.session.dirty = true));
  await page.click('[data-testid=projects-btn]');
  await page.getByTestId('projects-home').waitFor();
  await page.waitForFunction(() => !!window.__diretor.session.filePath && !window.__diretor.session.dirty && !window.__diretor.projects.get().saving, null, { timeout: 10_000 });
  await page.keyboard.press('Escape');
  await page.getByTestId('projects-home').waitFor({ state: 'hidden' });
  const keep = await ev(() => ({ project: window.__diretor.session.project, path: window.__diretor.session.filePath }));
  // Projetos postos direto na pasta (como quem copia arquivos para lá): entram sozinhos na lista, e a busca aparece.
  for (let i = 1; i <= 7; i++)
    writeFileSync(join(projectsDir, `Lote ${i}.diretor.json`), JSON.stringify({ ...keep.project, name: `Lote ${i}`, settings: { ...keep.project.settings, width: 1080, height: 1920 } }));
  const cardFor = (path) => page.evaluateHandle((p) => [...document.querySelectorAll('[data-testid=project-card]')].find((e) => e.dataset.path === p) ?? null, path);
  const cardNamed = (name) => page.locator('[data-testid=project-card]').filter({ has: page.locator('.ph-name', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) });
  const names = () => ev(() => [...document.querySelectorAll('[data-testid=project-card] .ph-name')].map((e) => e.textContent));
  await page.click('[data-testid=projects-btn]');
  await page.getByTestId('projects-home').waitFor();
  // Ao voltar para a lista, o que faltava é gravado (um projeto sem arquivo ganha o dele).
  await page.waitForFunction(() => !!window.__diretor.session.filePath && !window.__diretor.session.dirty && !window.__diretor.projects.get().saving, null, { timeout: 10_000 });
  keep.path = await ev(() => window.__diretor.session.filePath);
  // A miniatura do projeto aberto (um quadro do vídeo) aparece no cartão dele.
  const thumbOk = await page
    .waitForFunction(() => {
      const img = document.querySelector('[data-testid=project-card].current img.ph-thumb-img');
      return !!img && img.complete && img.naturalWidth > 0;
    }, null, { timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  const cur = await page.locator('[data-testid=project-card].current').evaluate((el) => ({
    badge: el.querySelector('.ph-badge')?.textContent,
    sub: el.querySelector('.ph-sub')?.textContent,
    dur: el.querySelector('.ph-dur')?.textContent,
    img: el.querySelector('img.ph-thumb-img')?.naturalWidth ?? 0,
  }));
  const home = await ev(() => ({ n: document.querySelectorAll('[data-testid=project-card]').length, search: !!document.querySelector('[data-testid=projects-search]'), first: document.querySelector('[data-testid=project-card] .ph-name')?.textContent }));
  await shot('projetos-1-lista');
  check(
    'tela Projetos: o projeto aberto com miniatura, formato, duração e "editado há"; mais recentes primeiro e busca com a lista grande',
    thumbOk && cur.badge === 'aberto' && /^\d+:\d+ · editado (agora|há \d+ min)$/.test(cur.sub ?? '') && /^\d+:\d\d$/.test(cur.dur ?? '') && home.n >= 9 && home.search && /^Lote \d$/.test(home.first ?? ''),
    JSON.stringify({ thumbOk, cur, home }),
  );
  await page.fill('[data-testid=projects-search]', 'lote 3');
  const found = await names();
  await page.fill('[data-testid=projects-search]', 'ação');
  const none = await page.getByTestId('projects-no-match').isVisible();
  await page.fill('[data-testid=projects-search]', '');
  check('busca pelo nome, sem diferença de maiúsculas', found.length === 1 && found[0] === 'Lote 3' && none, JSON.stringify({ found, none }));

  // Clicar num cartão abre o projeto na tela Editar.
  await cardNamed('Lote 2').click();
  await page.waitForFunction(() => !window.__diretor.projects.isHome() && window.__diretor.session.project.name === 'Lote 2', null, { timeout: 10_000 });
  const lote2 = await ev(() => ({ path: window.__diretor.session.filePath, page: window.__diretor.pages.get(), w: window.__diretor.session.project.settings.width }));
  check('clicar num cartão abre o projeto na tela Editar', /Lote 2\.diretor\.json$/.test(lote2.path ?? '') && lote2.page === 'editar' && lote2.w === 1080, JSON.stringify(lote2));

  // Renomear um projeto fechado (botão direito) e o aberto (botão ⋯): o arquivo muda de nome junto.
  await page.click('[data-testid=projects-btn]');
  await page.getByTestId('projects-home').waitFor();
  await cardNamed('Lote 5').click({ button: 'right' });
  const menuItems = await page.locator('[data-testid=project-menu] button').allTextContents();
  await page.click('[data-testid=project-menu-rename]');
  await page.fill('[data-testid=project-rename-input]', 'Viagem à praia');
  await page.press('[data-testid=project-rename-input]', 'Enter');
  await cardNamed('Viagem à praia').waitFor({ timeout: 5000 });
  const lote2Card = cardNamed('Lote 2');
  await lote2Card.hover();
  await lote2Card.getByTestId('project-more').click();
  await page.click('[data-testid=project-menu-rename]');
  await page.fill('[data-testid=project-rename-input]', 'Lote dois');
  await page.press('[data-testid=project-rename-input]', 'Enter');
  await cardNamed('Lote dois').waitFor({ timeout: 5000 });
  const renamed = await ev(() => ({ name: window.__diretor.session.project.name, path: window.__diretor.session.filePath, undo: window.__diretor.session.past.at(-1)?.label }));
  check(
    'renomear pelo cartão (fechado e aberto): o arquivo muda de nome junto e o antigo some',
    menuItems.join('|') === 'Abrir|Renomear|Duplicar|Mostrar na pasta|Tirar da lista|Excluir projeto' &&
      existsSync(join(projectsDir, 'Viagem à praia.diretor.json')) && !existsSync(join(projectsDir, 'Lote 5.diretor.json')) &&
      renamed.name === 'Lote dois' && /Lote dois\.diretor\.json$/.test(renamed.path ?? '') && !existsSync(join(projectsDir, 'Lote 2.diretor.json')) && renamed.undo === 'Renomear projeto',
    JSON.stringify({ menuItems, renamed }),
  );

  // Duplicar e tirar da lista (o arquivo continua na pasta e não volta sozinho).
  await cardNamed('Viagem à praia').click({ button: 'right' });
  await page.click('[data-testid=project-menu-duplicate]');
  await cardNamed('Viagem à praia (cópia)').waitFor({ timeout: 5000 }).catch(() => undefined);
  const copyFile = join(projectsDir, 'Viagem à praia (cópia).diretor.json');
  const dupOk = existsSync(copyFile) && JSON.parse(readFileSync(copyFile, 'utf8')).name === 'Viagem à praia (cópia)';
  await cardNamed('Viagem à praia (cópia)').click({ button: 'right' });
  await page.click('[data-testid=project-menu-remove]');
  await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid=project-card] .ph-name')].some((e) => e.textContent === 'Viagem à praia (cópia)'), null, { timeout: 5000 }).catch(() => undefined);
  await ev(() => window.__diretor.refreshProjects());
  const afterRemove = await names();
  check(
    'Duplicar cria a cópia na pasta; Tirar da lista não apaga o arquivo',
    dupOk && existsSync(copyFile) && !afterRemove.includes('Viagem à praia (cópia)') && afterRemove.includes('Viagem à praia'),
    JSON.stringify({ dupOk, afterRemove }),
  );

  // Esc volta ao projeto aberto; e o projeto do começo volta pelo cartão dele (o último teste exporta ele).
  await page.keyboard.press('Escape');
  const escBack = await page.getByTestId('projects-home').waitFor({ state: 'hidden', timeout: 3000 }).then(() => true).catch(() => false);
  await page.click('[data-testid=projects-btn]');
  await page.getByTestId('projects-home').waitFor();
  await (await cardFor(keep.path)).click();
  await page.waitForFunction((p) => !window.__diretor.projects.isHome() && window.__diretor.session.filePath === p, keep.path, { timeout: 10_000 });
  const back = await ev(() => window.__diretor.session.project.clips.length);
  check('Esc volta para o projeto aberto, e o cartão de outro projeto troca para ele', escBack && back === keep.project.clips.length, JSON.stringify({ escBack, back }));

  // Um chat para cada projeto: trocar troca a conversa, a IA que trabalhava no outro para, e excluir apaga a conversa.
  {
    const openLote = async (name) => {
      if (!(await page.getByTestId('projects-home').isVisible())) await page.click('[data-testid=projects-btn]');
      await page.getByTestId('projects-home').waitFor();
      await cardNamed(name).click();
      await page.waitForFunction((n) => !window.__diretor.projects.isHome() && window.__diretor.session.project.name === n, name, { timeout: 10_000 });
      await page.waitForFunction(() => document.querySelector('[data-testid=chat-panel]')?.dataset.ai !== 'searching', null, { timeout: 15_000 });
      await page.click('[data-testid=ai-tab-claude]');
    };
    const bubbles = () => ev(() => [...document.querySelectorAll('[data-testid=chat-panel] [data-testid^=ai-msg-]')].map((e) => e.textContent));
    const say = async (t) => {
      await page.fill('[data-testid=ai-input]', t);
      await page.press('[data-testid=ai-input]', 'Enter');
    };
    const answered = () => page.waitForFunction(() => !window.__diretor.chatRooms.current().convos.claude.runId, null, { timeout: 30_000 });
    const sidNow = () => ev(() => window.__diretor.chatRooms.current().convos.claude.sessionId ?? null);
    await openLote('Lote 6');
    const empty6 = await bubbles();
    await ev(() => window.__diretor.session.setSelection({ clipIds: [] }));
    await say('oi do lote seis');
    await answered();
    const sid6 = await sidNow();
    await page.fill('[data-testid=ai-input]', 'ainda escrevendo no seis');
    await shot('chat-por-projeto-1-um-projeto');
    await openLote('Lote 7');
    const in7 = { bubbles: await bubbles(), box: await page.inputValue('[data-testid=ai-input]'), sid: await sidNow() };
    await shot('chat-por-projeto-2-outro-projeto-vazio');
    await say('demorar no lote sete');
    await page.waitForFunction(() => window.__diretor.chatRooms.current().convos.claude.entries.some((e) => e.text === 'Trabalhando nisso…'), null, { timeout: 20_000 });
    const sid7 = await sidNow();
    await openLote('Lote 6');
    const toast = await page.textContent('.toast').catch(() => '');
    const in6 = { bubbles: await bubbles(), box: await page.inputValue('[data-testid=ai-input]'), sid: await sidNow() };
    // A mensagem seguinte continua a conversa deste projeto, sem nada do outro.
    await say('de novo no seis');
    await answered();
    const call6 = iaCalls().at(-1);
    await openLote('Lote 7');
    const back7 = await bubbles();
    check(
      'um chat para cada projeto: o outro abre vazio, a conversa (e o que estava na caixa) volta com o projeto, e a IA retoma só a dele',
      !empty6.some((t) => /lote|oi/.test(t)) && !in7.bubbles.length && in7.box === '' && !in7.sid &&
        in6.bubbles.some((t) => /oi do lote seis/.test(t)) && !in6.bubbles.some((t) => /sete/.test(t)) && in6.box === 'ainda escrevendo no seis' &&
        !!sid6 && in6.sid === sid6 && call6?.resume === sid6 && !/sete/.test(call6?.context ?? ''),
      JSON.stringify({ empty6, in7, in6, sid6, call6: call6 && { text: call6.text, resume: call6.resume, context: call6.context } }),
    );
    check(
      'trocar de projeto com a IA trabalhando: ela para, a tela avisa, e a conversa de lá diz por quê (uma vez só)',
      /A IA parou/.test(toast ?? '') && back7.some((t) => /demorar no lote sete/.test(t)) && !(await ev(() => !!window.__diretor.chatRooms.current().convos.claude.runId)) &&
        (await ev(() => window.__diretor.chatRooms.current().convos.claude.entries.filter((e) => /Parei aqui/.test(e.text)).length)) === 1,
      JSON.stringify({ toast, back7 }),
    );
    // Excluir: a conversa some do app e do computador, e um projeto novo com o mesmo arquivo começa vazio.
    const file7 = join(claudeConfigDir, 'projects', join(appEnv.DIRETOR_USER_DATA, 'ia').replace(/[^a-zA-Z0-9]/g, '-'), `${sid7}.jsonl`);
    const file6 = join(dirname(file7), `${sid6}.jsonl`);
    mkdirSync(dirname(file7), { recursive: true });
    for (const f of [file6, file7]) writeFileSync(f, '{}\n');
    const text7 = readFileSync(join(projectsDir, 'Lote 7.diretor.json'), 'utf8');
    await page.click('[data-testid=projects-btn]');
    await page.getByTestId('projects-home').waitFor();
    await cardNamed('Lote 7').click({ button: 'right' });
    await page.click('[data-testid=project-menu-delete]');
    const said = (await page.getByTestId('project-delete').textContent()) ?? '';
    await shot('chat-por-projeto-3-excluir-avisa');
    await page.getByTestId('project-delete-ok').click();
    await cardNamed('Lote 7').waitFor({ state: 'detached', timeout: 8000 });
    for (let i = 0; i < 50 && existsSync(file7); i++) await page.waitForTimeout(100);
    const left = await ev(() => Object.keys(localStorage).filter((k) => /^diretor\.chat\.(projeto|prints):.*lote [67]\./.test(k)));
    writeFileSync(join(projectsDir, 'Lote 7.diretor.json'), text7);
    await ev(() => window.__diretor.refreshProjects());
    await cardNamed('Lote 7').waitFor({ timeout: 5000 });
    await openLote('Lote 7');
    const again7 = await bubbles();
    check(
      'excluir o projeto apaga a conversa dele (no app e no computador), avisa antes e não toca na dos outros',
      /conversa com a IA deste projeto é apagada/.test(said) && !existsSync(file7) && existsSync(file6) && left.length === 1 && /lote 6/.test(left[0]) && !again7.length,
      JSON.stringify({ said, f7: existsSync(file7), f6: existsSync(file6), left, again7 }),
    );
  }

  // Excluir projeto (⋯, botão direito ou Delete): pede confirmação e manda o arquivo para a Lixeira.
  // O aberto é fechado antes: o salvar sozinho não cria o arquivo de novo.
  const lote3 = join(projectsDir, 'Lote 3.diretor.json');
  const lote4 = join(projectsDir, 'Lote 4.diretor.json');
  await page.click('[data-testid=projects-btn]');
  await page.getByTestId('projects-home').waitFor();
  const lote3Card = cardNamed('Lote 3');
  await lote3Card.hover();
  await lote3Card.getByTestId('project-more').click();
  await page.getByTestId('project-menu-delete').waitFor();
  await shot('projetos-3-excluir-no-menu');
  await page.click('[data-testid=project-menu-delete]');
  const dlg = page.getByRole('dialog', { name: /Excluir “Lote 3”\?/ });
  await dlg.waitFor({ timeout: 3000 });
  const cancelFocused = await ev(() => document.activeElement?.dataset?.testid === 'project-delete-cancel');
  await shot('projetos-4-excluir-confirmar');
  await page.keyboard.press('Escape');
  await dlg.waitFor({ state: 'hidden', timeout: 3000 });
  const stillHome = await page.getByTestId('projects-home').isVisible();
  const kept = existsSync(lote3) && (await cardNamed('Lote 3').count()) === 1;
  // Delete no cartão em foco abre a mesma confirmação; Excluir manda para a Lixeira.
  await cardNamed('Lote 3').focus();
  await page.keyboard.press('Delete');
  await dlg.waitFor({ timeout: 3000 });
  await dlg.getByTestId('project-delete-ok').click();
  await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid=project-card] .ph-name')].some((e) => e.textContent === 'Lote 3'), null, { timeout: 8000 }).catch(() => undefined);
  const gone3 = !existsSync(lote3) && !(await names()).includes('Lote 3');
  check(
    'Excluir projeto: no menu do ⋯, pede confirmação (Cancelar em foco; Esc não apaga), e o Delete do cartão manda o arquivo para a Lixeira',
    cancelFocused && stillHome && kept && gone3,
    JSON.stringify({ cancelFocused, stillHome, kept, gone3 }),
  );
  // O projeto aberto, com uma mudança ainda não gravada: fecha, vai para a Lixeira e não volta.
  await cardNamed('Lote 4').click();
  await page.waitForFunction(() => !window.__diretor.projects.isHome() && window.__diretor.session.project.name === 'Lote 4', null, { timeout: 10_000 });
  await page.click('[data-testid=projects-btn]');
  await page.getByTestId('projects-home').waitFor();
  await ev(() => window.__diretor.session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'antes_de_excluir', text: 'Some', start: 0, duration: 1 } }], 'Título'));
  await cardNamed('Lote 4').click({ button: 'right' });
  await page.click('[data-testid=project-menu-delete]');
  const dlg4 = page.getByRole('dialog', { name: /Excluir “Lote 4”\?/ });
  await dlg4.waitFor({ timeout: 3000 });
  const openWarn = (await dlg4.textContent())?.includes('aberto') ?? false;
  await dlg4.getByTestId('project-delete-ok').click();
  await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid=project-card] .ph-name')].some((e) => e.textContent === 'Lote 4'), null, { timeout: 8000 }).catch(() => undefined);
  // Passa da espera do salvar sozinho: o arquivo não pode voltar.
  await page.waitForTimeout(1500);
  await ev(() => window.__diretor.refreshProjects());
  const after4 = await ev(() => ({ open: window.__diretor.projects.isOpen(), back: !!document.querySelector('[data-testid=projects-back]') }));
  const gone4 = !existsSync(lote4) && !(await names()).includes('Lote 4');
  check(
    'Excluir o projeto aberto: avisa que ele será fechado, fecha sem gravar de novo e o arquivo não volta',
    openWarn && gone4 && !after4.open && !after4.back,
    JSON.stringify({ openWarn, gone4, after4 }),
  );
  // De volta ao projeto do começo (o último teste exporta ele).
  await (await cardFor(keep.path)).click();
  await page.waitForFunction((p) => !window.__diretor.projects.isHome() && window.__diretor.session.filePath === p, keep.path, { timeout: 10_000 });
  await ev(() => {
    window.__diretor.session.dirty = false;
  });
}

writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
await client.close();
// O projeto da Entrega 1 não foi salvo: marca como sem mudanças para o aviso de "mudanças não salvas" não segurar o fechamento.
await ev(() => {
  window.__diretor.session.dirty = false;
});

// Por último: a interface cai no meio de uma exportação. O ffmpeg para e não sobra arquivo.
const crashOut = join(out, 'interrompido.mp4');
await ev((p) => {
  const d = window.__diretor;
  window.__expFrames = 0;
  void d.exportProject(d.session.project, { outPath: p, onProgress: (x) => (window.__expFrames = x.frame) });
}, crashOut);
await page.waitForFunction(() => window.__expFrames >= 5);
const tmpDuring = leftovers().length;
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
const cleaned = await until(async () => leftovers().length === 0 && ffmpegRunning() === 0);
check('a interface cai no meio da exportação: o ffmpeg para e não sobra arquivo', tmpDuring >= 2 && cleaned && !existsSync(crashOut), `temporário durante a exportação: ${tmpDuring}`);
writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));

await app.close();

// ---------- Abrir o Diretor de novo: a lista continua, e fechar logo depois de mudar não perde nada ----------
{
  const app2 = await _electron.launch({
    executablePath: installed ?? electronPath,
    args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
    env: appEnv,
  });
  const page2 = await app2.firstWindow();
  await page2.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
  await page2.waitForFunction(() => !!window.__diretor);
  await page2.waitForSelector('[data-testid=project-card]', { timeout: 15_000 });
  const listed = await page2.evaluate(() => window.__diretor.projects.get().items.map((i) => i.name));
  await page2.screenshot({ path: join(out, 'projetos-2-ao-abrir-de-novo.png') });
  await page2.locator('[data-testid=project-card]').filter({ has: page2.locator('.ph-name', { hasText: /^Viagem à praia$/ }) }).click();
  await page2.waitForFunction(() => !window.__diretor.projects.isHome() && window.__diretor.session.project.name === 'Viagem à praia', null, { timeout: 10_000 });
  const file = await page2.evaluate(() => window.__diretor.session.filePath);
  const dirtyBeforeClose = await page2.evaluate(() => {
    window.__diretor.session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'fechou_logo', text: 'Fechei logo', start: 0, duration: 1 } }], 'Título');
    return window.__diretor.session.dirty;
  });
  await app2.close();
  const saved = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  check(
    'abrir de novo mostra a lista; fechar logo depois de mudar grava a mudança antes de sair',
    listed.includes('Viagem à praia') && listed.includes('Lote dois') && !listed.includes('Viagem à praia (cópia)') && !listed.includes('Lote 3') && !listed.includes('Lote 4') && dirtyBeforeClose && !!saved?.clips?.some((c) => c.id === 'fechou_logo'),
    JSON.stringify({ listed: listed.length, dirtyBeforeClose, file }),
  );
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Atualização: abrir de novo no mesmo projeto, o botão e o reinício sozinho ----------
// O download e a instalação de verdade estão em scripts/update-check.mjs (CI, app instalado); aqui, a interface:
// o processo principal manda os estados (como o electron-updater faria) e o teste confere o que aparece.
{
  const userData = appEnv.DIRETOR_USER_DATA;
  const projFile = join(projectsDir, 'Viagem à praia.diretor.json');
  const marker = join(userData, 'atualizacao-reabrir.json');
  // Como o Diretor deixa antes de reiniciar para instalar: o projeto aberto, a tela e o ponto da agulha.
  writeFileSync(marker, JSON.stringify({ from: '0.0.1', to: info.version, installing: true, spot: { project: projFile, page: 'cor', time: 0.5 }, at: Date.now() }));
  const app3 = await _electron.launch({
    executablePath: installed ?? electronPath,
    args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
    // Sem uso por 6 s já conta como "sem mexer no Diretor" (no app de verdade, 10 minutos).
    env: { ...appEnv, DIRETOR_OCIOSO_MS: '6000' },
  });
  const page3 = await app3.firstWindow();
  await page3.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
  await page3.waitForFunction(() => !!window.__diretor);
  const reopenedOk = await page3
    .waitForFunction(() => !window.__diretor.projects.isHome() && window.__diretor.session.project.name === 'Viagem à praia' && window.__diretor.pages.get() === 'cor', null, { timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  const toastOk = await page3.waitForSelector('.toast', { timeout: 5000 }).then((t) => t.textContent()).catch(() => '');
  const reopened = await page3.evaluate(() => ({ time: window.__diretor.playback.get().time, path: window.__diretor.session.filePath }));
  check(
    'depois de atualizar, o Diretor abre de novo no mesmo projeto, na mesma tela e no mesmo ponto, e avisa a versão',
    reopenedOk && Math.abs(reopened.time - 0.5) < 0.05 && /Viagem à praia\.diretor\.json$/.test(reopened.path ?? '') && /atualizado para a versão/.test(toastOk ?? '') && !existsSync(marker),
    JSON.stringify({ reopenedOk, reopened, toastOk }),
  );

  const send = (st) => app3.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].webContents.send('update:state', x), st);
  // Sem atualização automática (testes, cópia de desenvolvimento): o botão não aparece.
  const hiddenOff = !(await page3.locator('[data-testid=update-check]').count());
  await send({ phase: 'idle' });
  const checkBtn = await page3.waitForSelector('.titlebar [data-testid=update-check]', { timeout: 3000 }).then(() => true).catch(() => false);
  await send({ phase: 'downloading', version: '9.9.9', percent: 42, totalMB: 149 });
  const dl = await page3.textContent('[data-testid=update-progress]').catch(() => '');
  // Pronta com o projeto aberto e nada mexido: contagem e reinício sozinho (o "Agora não" segura).
  await send({ phase: 'ready', version: '9.9.9', auto: true });
  const counted = await page3.waitForSelector('.titlebar [data-testid=update-countdown]', { timeout: 8000 }).then(() => true).catch(() => false);
  await page3.click('[data-testid=update-later]');
  const held = await page3.waitForSelector('.titlebar [data-testid=update-install]', { timeout: 3000 }).then(() => true).catch(() => false);
  check(
    'botão da atualização no editor: procurar, baixando com a porcentagem, e contagem para reiniciar sozinho com o projeto sem mudanças ("Agora não" segura)',
    hiddenOff && checkBtn && /versão nova… 42%/.test(dl ?? '') && counted && held,
    JSON.stringify({ hiddenOff, checkBtn, dl, counted, held }),
  );

  // No meio de uma edição, pergunta; depois de um tempo sem mexer, reinicia sozinho.
  const asked = await page3.evaluate(() => {
    window.__diretor.session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'atualizar_depois', text: 'Editando', start: 0, duration: 1 } }], 'Título');
    return window.__diretorUpdate.onReady('9.9.9');
  });
  const idleCount = await page3.waitForSelector('.titlebar [data-testid=update-countdown]', { timeout: 16_000 }).then(() => true).catch(() => false);
  await page3.click('[data-testid=update-later]');
  check('versão nova pronta no meio de uma edição: pergunta; sem mexer no Diretor por um tempo, reinicia sozinho', asked === 'ask' && idleCount, JSON.stringify({ asked, idleCount }));

  // Na tela Projetos: reinicia sozinho, com contagem; no fim, pede ao processo principal para instalar.
  await page3.evaluate(() => window.__diretor.showProjects());
  await page3.getByTestId('projects-home').waitFor();
  await send({ phase: 'ready', version: '9.9.10', auto: true });
  const onHome = await page3.evaluate(() => window.__diretorUpdate.onReady('9.9.10'));
  const homeCount = await page3.waitForSelector('.projects-home [data-testid=update-countdown]', { timeout: 3000 }).then((e) => e.textContent()).catch(() => '');
  await page3.screenshot({ path: join(out, 'atualizacao-1-tela-projetos-contagem.png') });
  // Este teste não tem versão nova de verdade: o processo principal responde que não há o que instalar.
  const installAsked = await page3
    .waitForFunction(() => /ainda não está pronta para instalar/.test(document.querySelector('.toast')?.textContent ?? ''), null, { timeout: 9000 })
    .then(() => true)
    .catch(() => false);
  // O resultado de "Procurar atualização" vira um aviso.
  await send({ phase: 'checking', manual: true });
  const spinning = await page3.waitForSelector('.projects-home [data-testid=update-check][disabled]', { timeout: 3000 }).then(() => true).catch(() => false);
  await send({ phase: 'latest', at: Date.now(), manual: true });
  const latestToast = await page3
    .waitForFunction(() => /já está na versão mais nova/.test(document.querySelector('.toast')?.textContent ?? ''), null, { timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  const homeBtn = await page3.textContent('.projects-home [data-testid=update-check]').catch(() => '');
  check(
    'tela Projetos: versão nova pronta reinicia sozinha com contagem; botão "Procurar atualização" avisa quando já está na mais nova',
    onHome === 'auto' && /Atualizando para a versão 9\.9\.10 em \d s/.test(homeCount ?? '') && installAsked && spinning && latestToast && /Procurar atualização/.test(homeBtn ?? ''),
    JSON.stringify({ onHome, homeCount, installAsked, spinning, latestToast, homeBtn }),
  );
  await page3.evaluate(() => window.__diretor.flushProjects());
  await app3.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Reiniciar com um rascunho da IA esperando o Aceitar: ele volta, e a conversa com o Claude do Diretor continua ----------
// O Bruno deixou a proposta do Claude Desktop esperando, o Diretor reiniciou (atualização) e ela sumiu: o get_proposal dava
// not_found e as etapas tinham de ser mandadas de novo. Agora ela fica guardada com o projeto e volta igual.
{
  const launchAgain = () =>
    _electron.launch({
      executablePath: installed ?? electronPath,
      args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
      env: appEnv,
    });
  const projFile = join(projectsDir, 'Viagem à praia.diretor.json');
  const openIn = async (pg) => {
    await pg.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
    await pg.waitForFunction(() => !!window.__diretor);
    await pg.evaluate((f) => window.__diretor.openProject(f), projFile);
    await pg.waitForFunction(() => !window.__diretor.projects.isHome() && window.__diretor.session.project.name === 'Viagem à praia', null, { timeout: 15_000 });
    await pg.waitForFunction(() => document.querySelector('[data-testid=chat-panel]')?.dataset.ai === 'ready', null, { timeout: 15_000 }).catch(() => undefined);
  };
  const askIn = async (pg, msg) => {
    const n = iaCalls().length;
    await pg.click('[data-testid=ai-tab-claude]').catch(() => undefined);
    await pg.fill('[data-testid=ai-input]', msg);
    await pg.press('[data-testid=ai-input]', 'Enter');
    for (let i = 0; i < 240 && iaCalls().length === n; i++) await new Promise((r) => setTimeout(r, 250));
    await pg.waitForFunction(() => !document.querySelector('[data-testid=ai-thinking]'), null, { timeout: 30_000 }).catch(() => undefined);
    return iaCalls()[n];
  };

  const app4 = await launchAgain();
  const page4 = await app4.firstWindow();
  await openIn(page4);
  // Sem nada selecionado, o Claude do Diretor (simulado) só responde: fica uma conversa para continuar depois.
  await page4.evaluate(() => {
    window.__diretor.session.updateSettings({ autoApply: false });
    window.__diretor.session.setSelection({ clipIds: [] });
  });
  const before4 = await askIn(page4, 'oi antes de reiniciar');
  const sid4 = await page4.evaluate(() => window.__diretor.chatRooms.current().convos.claude.sessionId ?? null);
  // O Claude Desktop manda uma proposta com duas etapas, e a pessoa ainda não aceitou.
  const ctx4 = await bridgeCall('get_context');
  const prop4 = await bridgeCall('propose_edit', {
    requestId: 'reiniciar-rascunho',
    baseRevision: ctx4.revision,
    title: 'Logo que volta depois de reiniciar',
    steps: [
      { label: 'Título VOLTEI', ops: [{ op: 'addClip', clip: { kind: 'title', id: 'volta_logo', text: 'VOLTEI', start: 0, duration: 2 } }] },
      { label: 'Some no fim', ops: [{ op: 'animate', clipId: 'volta_logo', preset: 'fadeOut', duration: 0.5 }] },
    ],
  });
  await page4.waitForSelector('[data-testid=accept]', { timeout: 10_000 }).catch(() => undefined);
  await app4.close();

  const app5 = await launchAgain();
  const page5 = await app5.firstWindow();
  await openIn(page5);
  await page5.waitForSelector('[data-testid=accept]', { timeout: 10_000 }).catch(() => undefined);
  const back5 = await page5.evaluate(() => {
    const s = window.__diretor.session;
    return { id: s.openProposal?.id, status: s.openProposal?.status, step: s.activeStep?.label, draft: !!s.view.clips.find((c) => c.id === 'volta_logo'), saved: !!s.project.clips.find((c) => c.id === 'volta_logo'), feed: s.activity.map((a) => a.text) };
  });
  const state5 = await bridgeCall('get_proposal', { proposalId: prop4.id });
  await page5.waitForTimeout(400);
  await page5.screenshot({ path: join(out, 'reiniciar-1-rascunho-de-volta.png') });
  check(
    'reiniciar com um rascunho da IA esperando: depois de abrir o mesmo projeto ele volta igual (mesma etapa, ainda não gravado) e o get_proposal do Claude Desktop acha',
    prop4.status === 'active' && back5.id === prop4.id && back5.status === 'active' && back5.step === 'Título VOLTEI' && back5.draft && !back5.saved &&
      back5.feed.some((t) => t === 'Rascunho de volta: Logo que volta depois de reiniciar') && state5.id === prop4.id && state5.status === 'active',
    JSON.stringify({ prop4: { id: prop4.id, status: prop4.status }, back5, state5 }),
  );
  // Aceitar a etapa avisa o Claude Desktop (a proposta continua sendo dele), e a próxima etapa vira o rascunho.
  await page5.click('[data-testid=accept]');
  const next5 = await page5.evaluate(() => ({ step: window.__diretor.session.activeStep?.label, saved: !!window.__diretor.session.project.clips.find((c) => c.id === 'volta_logo') }));
  const told5 = await bridgeCall('get_user_messages');
  // O Claude do Diretor continua a mesma conversa de antes de reiniciar.
  const after5 = await askIn(page5, 'oi depois de reiniciar');
  check(
    'reiniciar: aceitar o rascunho que voltou avisa o Claude Desktop e segue para a próxima etapa; o Claude do Diretor continua a mesma conversa',
    next5.step === 'Some no fim' && next5.saved && told5.messages?.some((m) => m.kind === 'proposal_accepted' && m.proposalId === prop4.id) &&
      before4?.text === 'oi antes de reiniciar' && !!sid4 && after5?.resume === sid4 && after5?.context === null,
    JSON.stringify({ next5, told: told5.messages, sid4, before4: before4 && { text: before4.text, resume: before4.resume }, after5: after5 && { text: after5.text, resume: after5.resume, context: after5.context } }),
  );
  await page5.evaluate(() => {
    const s = window.__diretor.session;
    if (s.openProposal) s.cancelProposal(s.openProposal.id);
    return window.__diretor.flushProjects();
  });
  await app5.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Original apagado: depois de reiniciar, a prévia e os rascunhos da IA continuam pela cópia leve ----------
// O Bruno apagou um vídeo de 6 GB para liberar espaço e seguiu editando (a prévia já estava no proxy). O Diretor atualizou,
// reiniciou e a prévia ficou preta: o nome do proxy (e o do som guardado) vem do tamanho e da data do original, e sem o
// original não dava mais para achar. Agora a lista fica no disco; só a exportação pede o original, e diz por quê.
{
  const launchApp = () =>
    _electron.launch({
      executablePath: installed ?? electronPath,
      args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
      env: appEnv,
    });
  const gone = join(out, 'vai ser apagado.mp4');
  const hidden = `${gone}.guardado`;
  // Pesado (1080x1920): ganha proxy. Com som, para o som guardado também contar.
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', gone]);
  const appA = await launchApp();
  const pageA = await appA.firstWindow();
  await pageA.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
  await pageA.waitForFunction(() => !!window.__diretor);
  await pageA.evaluate(() => window.__diretor.createNew(null, 30));
  await pageA.waitForFunction(() => !window.__diretor.projects.isHome() && !!window.__diretor.session.filePath, null, { timeout: 10_000 });
  await pageA.evaluate((p) => window.__diretor.importPaths([p]), gone);
  await pageA.waitForFunction(() => window.__diretor.session.project.clips.length === 1, null, { timeout: 10_000 });
  await pageA.waitForFunction((p) => ['ready', 'failed'].includes(window.__diretor.proxies.status(p)?.state) && ['ready', 'failed', 'none'].includes(window.__diretor.waves.status(p)?.state), gone, { timeout: 90_000 });
  const before = await pageA.evaluate((p) => ({ proxy: window.__diretor.proxies.status(p), wave: window.__diretor.waves.status(p)?.state, file: window.__diretor.session.filePath }), gone);
  await pageA.evaluate(() => window.__diretor.flushProjects());
  await appA.close();

  // O original some (aqui, guardado com outro nome para voltar no fim) e o Diretor abre de novo, como depois de atualizar.
  rmSync(hidden, { force: true });
  renameSync(gone, hidden);
  const appB = await launchApp();
  const pageB = await appB.firstWindow();
  await pageB.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
  await pageB.waitForFunction(() => !!window.__diretor);
  await pageB.evaluate((f) => window.__diretor.openProject(f), before.file);
  await pageB.waitForFunction((f) => !window.__diretor.projects.isHome() && window.__diretor.session.filePath === f, before.file, { timeout: 15_000 });
  await pageB.waitForFunction((p) => window.__diretor.proxies.status(p) && window.__diretor.waves.status(p) && !['queued', 'working'].includes(window.__diretor.waves.status(p).state), gone, { timeout: 15_000 }).catch(() => undefined);
  // A janela de arquivos apagados abre sozinha; "Continuar assim" fecha, e o aviso do alto fica.
  const dialogB = await pageB.waitForSelector('[data-testid=missing-dialog]', { timeout: 5000 }).then((el) => el.textContent()).catch(() => '');
  if (dialogB) await pageB.click('[data-testid=missing-leave]');
  const pillB = await pageB.textContent('[data-testid=missing-pill]', { timeout: 3000 }).catch(() => '');
  await pageB.evaluate((t) => window.__diretor.playback.seek(t), 1);
  await pageB.evaluate(() => window.__diretor.previewSettled());
  const after = await pageB.evaluate(async (p) => {
    const d = window.__diretor;
    const media = d.session.project.media[0];
    // Luz média do quadro da prévia (0 = preto).
    const cv = document.querySelector('[data-testid=preview-canvas]');
    const img = new Image();
    img.src = cv.toDataURL('image/png');
    await img.decode();
    const small = document.createElement('canvas');
    small.width = 32;
    small.height = 32;
    const g = small.getContext('2d');
    g.drawImage(img, 0, 0, 32, 32);
    const px = g.getImageData(0, 0, 32, 32).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
    return { proxy: d.proxies.status(p), opened: d.previewPool.current.openedPath(media.id), light: sum / (px.length / 4), wave: d.waves.status(p)?.state, peaks: !!d.waves.peaks(p) };
  }, gone);
  await pageB.click('[data-testid=page-midia]');
  const lineB = await pageB.waitForSelector('[data-testid=media-missing]', { timeout: 5000 }).then((el) => el.textContent()).catch(() => null);
  await pageB.screenshot({ path: join(out, 'original-apagado-1-midia.png') });
  await pageB.click('[data-testid=page-editar]');
  check(
    'original apagado e o Diretor reiniciado: a prévia abre a cópia leve feita antes (não fica preta), com o som guardado, e a Mídia, uma janela e o aviso do alto dizem que o arquivo sumiu',
    before.proxy?.state === 'ready' && before.wave === 'ready' && !existsSync(gone) &&
      after.proxy?.state === 'ready' && after.proxy.originalMissing === true && samePath(after.proxy.proxyPath ?? '', before.proxy.proxyPath ?? '') &&
      samePath(after.opened ?? '', before.proxy.proxyPath ?? '') && after.light > 30 && after.wave === 'ready' && after.peaks &&
      /Arquivo apagado: prévia pela cópia leve/.test(lineB ?? '') && /não está mais no computador/.test(dialogB ?? '') && /1/.test(pillB ?? ''),
    JSON.stringify({ before: { proxy: before.proxy?.state, wave: before.wave }, after: { ...after, proxy: after.proxy && { state: after.proxy.state, missing: after.proxy.originalMissing, error: after.proxy.error } }, lineB, dialogB, pillB }),
  );

  // O rascunho da IA (render_draft) também sai da cópia leve; a exportação final pede o original e diz por quê.
  const clientB = new Client({ name: 'e2e-original-apagado', version: '1' });
  await clientB.connect(new StdioClientTransport({ command: claudeEntry.command, args: claudeEntry.args, env: { ...process.env, ...claudeEntry.env, DIRETOR_BRIDGE_FILE: bridgeFile } }));
  let draftCall = await clientB.callTool({ name: 'render_draft', arguments: { end: 1 } });
  for (let i = 0; i < 8 && JSON.parse(draftCall.content[0].text).state === 'pending'; i++)
    draftCall = await clientB.callTool({ name: 'render_draft', arguments: { checkId: JSON.parse(draftCall.content[0].text).checkId } });
  const draftB = JSON.parse(draftCall.content[0].text);
  await clientB.close();
  const goneOut = join(out, 'original-apagado-exportado.mp4');
  const expB = await pageB.evaluate((o) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: o }), goneOut);
  check(
    'original apagado: o rascunho quadro a quadro da IA sai da cópia leve; exportar avisa que o vídeo final precisa do original',
    draftB.state === 'done' && draftB.frames === 30 && !expB.ok && /vídeo final precisa do original/.test(expB.error ?? '') && !existsSync(goneOut),
    JSON.stringify({ draft: { state: draftB.state, frames: draftB.frames, error: draftB.message }, export: expB.error }),
  );

  // O original volta (baixado de novo, HD ligado): voltando para o Diretor, ele confere e o aviso some.
  renameSync(hidden, gone);
  await pageB.evaluate(() => window.dispatchEvent(new Event('focus')));
  const back = await pageB
    .waitForFunction((p) => window.__diretor.proxies.status(p)?.state === 'ready' && !window.__diretor.proxies.status(p).originalMissing, gone, { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  check('o original voltou: voltando para o Diretor, a prévia sai do aviso e segue com o proxy dele', back, JSON.stringify(await pageB.evaluate((p) => window.__diretor.proxies.status(p), gone)));
  await pageB.evaluate(() => window.__diretor.flushProjects());
  await appB.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Arquivo da Mídia apagado do computador: avisar até resolver ----------
// O Bruno apagou um arquivo no Windows e o Diretor seguiu mostrando a mídia como se nada fosse: vídeo leve, imagem e música
// não tinham aviso nenhum. Agora o aviso fica (alto, Mídia, linha do tempo, prévia, Exportar), com Localizar e Tirar.
{
  const launchM = () =>
    _electron.launch({
      executablePath: installed ?? electronPath,
      args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
      env: appEnv,
    });
  const from = join(out, 'apagados');
  const moved = join(out, 'apagados noutra pasta');
  for (const d of [from, moved]) (rmSync(d, { recursive: true, force: true }), mkdirSync(d, { recursive: true }));
  const names = { film: 'filme leve.mp4', photo: 'foto.png', song: 'música.wav', loose: 'fora do vídeo.png' };
  const at = (d, k) => join(d, names[k]);
  // Leve (sem cópia leve): se some, a prévia não tem o que mostrar.
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at(from, 'film')]);
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', at(from, 'song')]);
  for (const k of ['photo', 'loose']) execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=${k === 'photo' ? 'red' : 'blue'}:size=200x120`, '-frames:v', '1', at(from, k)]);
  const openM = async (file) => {
    const a = await launchM();
    const pg = await a.firstWindow();
    await pg.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
    await pg.waitForFunction(() => !!window.__diretor);
    if (file) {
      await pg.evaluate((f) => window.__diretor.openProject(f), file);
      await pg.waitForFunction((f) => !window.__diretor.projects.isHome() && window.__diretor.session.filePath === f, file, { timeout: 15_000 });
      await pg.waitForFunction(() => window.__diretor.missingFiles.checked(window.__diretor.session.loads), null, { timeout: 15_000 });
    }
    return [a, pg];
  };
  const rowsOf = (pg) => pg.$$eval('[data-testid=missing-row]', (l) => l.map((x) => x.querySelector('b').textContent));
  const ui = (pg) =>
    pg.evaluate(() => ({
      dialog: !!document.querySelector('[data-testid=missing-dialog]'),
      pill: document.querySelector('[data-testid=missing-pill]')?.textContent ?? null,
      clips: document.querySelectorAll('.clip.file-gone').length,
      cards: document.querySelectorAll('.media-card.file-gone').length,
      note: document.querySelector('[data-testid=missing-note]')?.textContent ?? null,
    }));

  let [appM, pg] = await openM();
  await pg.evaluate(() => window.__diretor.createNew(null, 30));
  await pg.waitForFunction(() => !window.__diretor.projects.isHome() && !!window.__diretor.session.filePath, null, { timeout: 10_000 });
  await pg.evaluate((f) => window.__diretor.importPaths(f), [at(from, 'film'), at(from, 'photo'), at(from, 'song')]);
  await pg.evaluate((f) => window.__diretor.importPaths([f], { timeline: 'never' }), at(from, 'loose'));
  await pg.waitForFunction(() => window.__diretor.session.project.media.length === 4 && window.__diretor.missingFiles.checked(window.__diretor.session.loads), null, { timeout: 10_000 });
  const fine = await ui(pg);
  const fileM = await pg.evaluate(() => window.__diretor.session.filePath);

  // Apagado com o Diretor aberto: ao voltar para a janela, os avisos aparecem sem reabrir.
  renameSync(at(from, 'photo'), at(moved, 'photo'));
  await pg.evaluate(() => window.dispatchEvent(new Event('focus')));
  await pg.waitForSelector('[data-testid=missing-pill]', { timeout: 5000 }).catch(() => undefined);
  const live = await ui(pg);
  const liveToast = await pg.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
  check(
    'arquivo apagado com o Diretor aberto: ao voltar para a janela, o aviso aparece no alto, no cartão e no clipe, sem abrir janela',
    !fine.pill && !fine.cards && !fine.dialog && /1/.test(live.pill ?? '') && live.cards === 1 && live.clips === 1 && !live.dialog && /foto\.png.*não está mais no computador/.test(liveToast),
    JSON.stringify({ fine, live, liveToast }),
  );
  await pg.evaluate(() => window.__diretor.flushProjects());
  await appM.close();

  // Os outros somem com ele fechado; ao abrir, a janela lista todos.
  for (const k of ['film', 'song', 'loose']) renameSync(at(from, k), at(moved, k));
  [appM, pg] = await openM(fileM);
  await pg.waitForSelector('[data-testid=missing-dialog]', { timeout: 8000 }).catch(() => undefined);
  const rows = await rowsOf(pg);
  await pg.screenshot({ path: join(out, 'apagados-1-janela.png') });
  await pg.click('[data-testid=missing-leave]').catch(() => undefined);
  await pg.evaluate(() => window.__diretor.playback.seek(1));
  await pg.waitForSelector('[data-testid=missing-note]', { timeout: 5000 }).catch(() => undefined);
  const after = await ui(pg);
  await pg.screenshot({ path: join(out, 'apagados-2-editor.png') });
  check(
    'arquivos apagados com o Diretor fechado: ao abrir o projeto, a janela lista todos (o que está fora do vídeo por último), e Mídia, linha do tempo e prévia mostram o que falta',
    rows.length === 4 && rows[3] === names.loose && !after.dialog && /4/.test(after.pill ?? '') && after.cards === 4 && after.clips === 3 && /Falta o arquivo “(filme leve\.mp4|foto\.png)”/.test(after.note ?? ''),
    JSON.stringify({ rows, after }),
  );

  // Exportar para antes de entrar na fila e leva à janela.
  await pg.click('[data-testid=page-editar]').catch(() => undefined);
  await pg.evaluate(() => window.__diretor.pages.set('exportar'));
  await pg.waitForSelector('[data-testid=export-missing]', { timeout: 5000 }).catch(() => undefined);
  await pg.screenshot({ path: join(out, 'apagados-3-exportar.png') });
  await pg.click('[data-testid=export-go]');
  await pg.waitForSelector('[data-testid=missing-dialog]', { timeout: 5000 }).catch(() => undefined);
  const stop = await pg.evaluate(() => ({ dialog: !!document.querySelector('[data-testid=missing-dialog]'), queue: window.__diretor.exportQueue.items().length }));
  check('exportar com arquivo apagado no vídeo: não entra na fila e abre a janela para resolver', stop.dialog && stop.queue === 0, JSON.stringify(stop));

  // Localizar um acha os outros que mudaram para a mesma pasta; cortes e clipes continuam.
  const clipsBefore = await pg.evaluate(() => window.__diretor.session.project.clips.map((c) => [c.id, c.start, c.duration]));
  await appM.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
  }, at(moved, 'film'));
  await pg.click(`[data-testid=missing-row]:has(b:text-is("${names.film}")) [data-testid=missing-locate]`);
  await pg.waitForFunction(() => !document.querySelector('[data-testid=missing-pill]') && !document.querySelector('[data-testid=missing-dialog]'), null, { timeout: 15_000 }).catch(() => undefined);
  await pg.evaluate(() => window.__diretor.pages.set('editar'));
  await pg.evaluate(() => window.__diretor.previewSettled());
  const found = await pg.evaluate(() => ({ paths: window.__diretor.session.project.media.map((m) => m.path), clips: window.__diretor.session.project.clips.map((c) => [c.id, c.start, c.duration]) }));
  const foundUi = await ui(pg);
  const expM = join(out, 'apagados-exportado.mp4');
  const expOk = await pg.evaluate((o) => window.__diretor.exportProject(window.__diretor.session.project, { outPath: o }), expM);
  await pg.screenshot({ path: join(out, 'apagados-4-resolvido.png') });
  check(
    'Localizar um arquivo acha os outros na mesma pasta, os clipes continuam iguais, os avisos somem e o vídeo exporta',
    Object.keys(names).every((k) => found.paths.some((p) => samePath(p, at(moved, k)))) && JSON.stringify(found.clips) === JSON.stringify(clipsBefore) && !foundUi.pill && !foundUi.clips && !foundUi.cards && expOk.ok,
    JSON.stringify({ found, foundUi, expOk }),
  );

  // Sumiu e voltou para o mesmo lugar (Lixeira, HD): reconhece sozinho. E o que foi tirado do projeto não volta ao abrir de novo.
  renameSync(at(moved, 'photo'), at(from, 'photo'));
  await pg.evaluate(() => window.dispatchEvent(new Event('focus')));
  const lostAgain = await pg.waitForSelector('[data-testid=missing-pill]', { timeout: 5000 }).then(() => true, () => false);
  renameSync(at(from, 'photo'), at(moved, 'photo'));
  await pg.evaluate(() => window.dispatchEvent(new Event('focus')));
  const backAgain = await pg.waitForFunction(() => !document.querySelector('[data-testid=missing-pill]'), null, { timeout: 5000 }).then(() => true, () => false);
  await pg.evaluate(() => {
    const d = window.__diretor;
    d.session.dispatch([{ op: 'removeMedia', mediaId: d.session.project.media.find((m) => m.name === 'fora do vídeo.png').id }]);
  });
  await appM.close();
  [appM, pg] = await openM(fileM);
  const kept = await pg.evaluate(() => window.__diretor.session.project.media.map((m) => m.name));
  check('o arquivo voltou para o lugar: o aviso some sozinho; e a mídia tirada do projeto continua fora depois de fechar e abrir', lostAgain && backAgain && kept.length === 3 && !kept.includes(names.loose), JSON.stringify({ lostAgain, backAgain, kept }));
  await appM.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Arquivo trocado por outro com o mesmo nome (pedido 9 do anúncio 3) ----------
// O Bruno salvou a imagem de novo por cima, com o Diretor aberto, e a prévia e a exportação seguiam com a antiga.
{
  const files = { png: join(out, 'troca imagem.png'), mp4: join(out, 'troca vídeo.mp4'), bmp: join(out, 'troca igual.bmp') };
  const paint = (file, color, size) => execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=${color}:size=${size}`, '-frames:v', '1', file]);
  // Pesado (1080x1920): ganha cópia leve. Com som, para a forma de onda também contar.
  const film = (color, seconds, tone) =>
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=${color}:size=1080x1920:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=${tone}:duration=${seconds}`, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', files.mp4]);
  paint(files.png, 'red', '200x200');
  paint(files.bmp, 'red', '100x100');
  film('red', 3, 440);
  const appT = await _electron.launch({
    executablePath: installed ?? electronPath,
    args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
    env: appEnv,
  });
  const pageT = await appT.firstWindow();
  await pageT.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
  await pageT.waitForFunction(() => !!window.__diretor);
  await pageT.evaluate(() => window.__diretor.createNew(null, 30));
  await pageT.waitForFunction(() => !window.__diretor.projects.isHome() && !!window.__diretor.session.filePath, null, { timeout: 10_000 });
  await pageT.evaluate((f) => window.__diretor.importPaths([f.png, f.mp4, f.bmp], { timeline: 'never' }), files);
  await pageT.evaluate(() => {
    const d = window.__diretor;
    const [png, mp4, bmp] = d.session.project.media.map((m) => m.id);
    const r = d.session.dispatch([
      { op: 'setCanvas', width: 640, height: 360, fps: 30 },
      { op: 'addClip', clip: { kind: 'video', id: 'tr_video', mediaId: mp4, start: 0 } },
      { op: 'addClip', clip: { kind: 'image', id: 'tr_imagem', mediaId: png, start: 0, duration: 3 } },
      { op: 'addClip', clip: { kind: 'image', id: 'tr_igual', mediaId: bmp, start: 0, duration: 3 } },
      { op: 'setProperty', clipId: 'tr_imagem', prop: 'x', value: -220 },
      { op: 'setProperty', clipId: 'tr_igual', prop: 'x', value: 220 },
    ]);
    if (!r.ok) throw new Error(r.message);
    // Ao voltar para a janela: aqui, o aviso que o Chromium manda.
    window.voltar = () => window.dispatchEvent(new Event('focus'));
  });
  /** A cor em três pontos: a imagem, o vídeo e a imagem de sempre o mesmo tamanho. */
  const spots = [[100, 180], [320, 180], [540, 180]];
  const nameOf = ([r, g, b]) => (r > 200 && g < 80 && b < 80 ? 'vermelho' : g > 90 && r < 80 && b < 80 ? 'verde' : b > 200 && r < 80 && g < 80 ? 'azul' : `${r},${g},${b}`);
  const preview = async () => {
    await pageT.evaluate(() => window.__diretor.previewSettled());
    return (
      await pageT.evaluate((pts) => {
        const cv = document.createElement('canvas');
        cv.width = 640;
        cv.height = 360;
        const g = cv.getContext('2d');
        g.drawImage(document.querySelector('[data-testid=preview-canvas]'), 0, 0, 640, 360);
        return pts.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)]);
      }, spots)
    ).map(nameOf).join(' ');
  };
  const until = async (want) => {
    let got = '';
    for (let i = 0; i < 50 && (got = await preview()) !== want; i++) await pageT.waitForTimeout(150);
    return got;
  };
  /** As cores de um arquivo de imagem (ou do quadro `n` de um vídeo) de 640x360. */
  const colorsOf = (file, n = 0) => {
    const px = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
    return spots.map(([x, y]) => nameOf([...px.subarray((y * 640 + x) * 3, (y * 640 + x) * 3 + 3)])).join(' ');
  };
  const still = async (name) => {
    const path = join(out, name);
    const r = await pageT.evaluate((p) => window.__diretor.saveFrameImage({ path: p }), path);
    return r && !r.error ? colorsOf(path) : JSON.stringify(r);
  };
  const exported = async (name, project) => {
    const path = join(out, name);
    const r = await pageT.evaluate(([o, p]) => window.__diretor.exportProject(p ?? window.__diretor.session.project, { outPath: o }), [path, project ?? null]);
    return r.ok ? colorsOf(path, 5) : JSON.stringify(r);
  };
  const ready = (path) => pageT.waitForFunction((p) => window.__diretor.proxies.status(p)?.state === 'ready' && window.__diretor.waves.status(p)?.state === 'ready' && !!window.__diretor.waves.peaks(p), path, { timeout: 60_000 });
  const toast = () => pageT.evaluate(() => document.querySelector('.toast')?.textContent ?? '');
  await ready(files.mp4);
  const first = { preview: await until('vermelho vermelho vermelho'), still: await still('troca-0.png'), proxy: await pageT.evaluate((p) => window.__diretor.proxies.status(p).proxyPath, files.mp4) };

  // Os mesmos nomes, agora verdes: a imagem maior e o vídeo mais curto, com outro som.
  paint(files.png, 'green', '300x260');
  film('green', 2, 880);
  await pageT.evaluate(() => window.voltar());
  const green = { preview: await until('verde verde vermelho'), toast: await toast() };
  await ready(files.mp4);
  Object.assign(green, {
    still: await still('troca-1.png'),
    export: await exported('troca-1.mp4'),
    after: await pageT.evaluate((p) => {
      const d = window.__diretor;
      const [png, mp4] = d.session.project.media;
      return { png: [png.width, png.height], seconds: mp4.duration, clip: d.session.project.clips.find((c) => c.id === 'tr_video').duration, proxy: d.proxies.status(p).proxyPath, undo: d.session.past.at(-1)?.label };
    }, files.mp4),
  });
  await pageT.screenshot({ path: join(out, 'troca-1-verde.png') });
  // A conferência da IA (o quadro que o Claude vê).
  const clientT = new Client({ name: 'e2e-troca', version: '1' });
  await clientT.connect(new StdioClientTransport({ command: claudeEntry.command, args: claudeEntry.args, env: { ...process.env, ...claudeEntry.env, DIRETOR_BRIDGE_FILE: bridgeFile } }));
  const seen = await clientT.callTool({ name: 'review_edit', arguments: { times: [0.5] } });
  const sheet = seen.content.find((part) => part.type === 'image');
  writeFileSync(join(out, 'troca-1-conferencia.png'), Buffer.from(sheet?.data ?? '', 'base64'));
  // A folha tem moldura e legenda: conta as cores dela.
  const count = (file) => {
    const px = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
    const n = { vermelho: 0, verde: 0, azul: 0 };
    for (let i = 0; i < px.length; i += 3) {
      const c = nameOf([px[i], px[i + 1], px[i + 2]]);
      if (c in n) n[c]++;
    }
    return n;
  };
  const inSheet = sheet ? count(join(out, 'troca-1-conferencia.png')) : null;
  check(
    'arquivo trocado por outro com o mesmo nome: voltando para o Diretor, a imagem e o vídeo novos aparecem na prévia, no quadro salvo, na conferência da IA e na exportação',
    first.preview === 'vermelho vermelho vermelho' && first.still === first.preview && green.preview === 'verde verde vermelho' && green.still === green.preview && green.export === green.preview &&
      inSheet?.verde > 10 * inSheet?.vermelho && inSheet.vermelho > 0,
    JSON.stringify({ first, green, inSheet }),
  );
  check(
    'arquivo trocado: o tamanho e a duração são os do novo, a cópia leve é refeita, o clipe que passava do fim fica do tamanho dele e um aviso conta',
    green.after.png.join() === '300,260' && Math.abs(green.after.seconds - 2) < 0.1 && green.after.clip <= green.after.seconds + 0.001 && green.after.clip > 1.8 &&
      !samePath(green.after.proxy, first.proxy) && green.after.undo === 'Encurtar para o arquivo novo' && /carregados de novo/.test(green.toast) && /mais curto/.test(green.toast),
    JSON.stringify(green),
  );

  // Sem voltar para a janela: exportar confere antes, mesmo um projeto que já estava na fila com o tamanho antigo.
  const queued = await pageT.evaluate(() => window.__diretor.session.project);
  paint(files.png, 'blue', '220x220');
  const late = { export: await exported('troca-2.mp4', queued), preview: await until('azul verde vermelho') };
  check('arquivo trocado sem voltar para o Diretor: a exportação confere antes e já sai com o novo', late.export === 'azul verde vermelho' && late.preview === late.export, JSON.stringify(late));

  // Data e tamanho iguais: a conferência não tem como saber. "Recarregar arquivo", no menu da Mídia, resolve.
  const stamp = await pageT.evaluate((p) => window.diretor.mediaStamps([p]), files.bmp);
  const at = new Date(Number(stamp[files.bmp].split('|')[1]));
  paint(files.bmp, 'blue', '100x100');
  utimesSync(files.bmp, at, at);
  const same = (await pageT.evaluate((p) => window.diretor.mediaStamps([p]), files.bmp))[files.bmp] === stamp[files.bmp];
  await pageT.evaluate(() => window.voltar());
  await pageT.waitForTimeout(400);
  const unseen = await preview();
  const cardT = pageT.locator('[data-testid=media-image]').last();
  await cardT.click({ button: 'right' });
  await pageT.waitForSelector('[data-testid=media-menu]', { timeout: 5000 });
  await pageT.screenshot({ path: join(out, 'troca-2-menu.png') });
  const labels = await pageT.locator('[data-testid=media-menu] button').allTextContents();
  await pageT.click('[data-testid=media-menu-reload]');
  const forced = await until('azul verde azul');
  const told = await toast();
  // O ⋯ do cartão abre o mesmo menu.
  await cardT.hover();
  await cardT.locator('[data-testid=media-more]').click();
  const more = await pageT.locator('[data-testid=media-menu]').count();
  await pageT.keyboard.press('Escape');
  check(
    'Recarregar arquivo (botão direito ou ⋯ no cartão da Mídia): lê de novo mesmo com a data e o tamanho iguais',
    same && unseen === 'azul verde vermelho' && forced === 'azul verde azul' && labels.join('|') === 'Recarregar arquivo|Mostrar na pasta|Tirar do projeto' && /carregado de novo/.test(told) && more === 1,
    JSON.stringify({ same, unseen, forced, labels, told, more }),
  );

  // Trocado com o Diretor fechado: percebe ao abrir o projeto.
  const fileT = await pageT.evaluate(async () => (await window.__diretor.flushProjects(), window.__diretor.session.filePath));
  await clientT.close();
  await pageT.evaluate(() => window.__diretor.showProjects());
  paint(files.png, 'red', '240x240');
  await pageT.evaluate((f) => window.__diretor.openProject(f), fileT);
  const again = await until('vermelho verde azul');
  check('arquivo trocado com o projeto fechado: ao abrir, ele entra como está agora', again === 'vermelho verde azul', again);
  await pageT.evaluate(() => window.__diretor.flushProjects());
  await appT.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Projetos pelo Claude de fora (pedido 10 do anúncio 3) ----------
// O Claude lista, cria e abre projetos. Abrir troca o que está na tela: a pessoa confirma num cartão, e o de agora é salvo antes.
{
  const appP = await _electron.launch({
    executablePath: installed ?? electronPath,
    args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
    env: appEnv,
  });
  const pageP = await appP.firstWindow();
  await pageP.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
  await pageP.waitForFunction(() => !!window.__diretor);
  // As etapas esperam o Aceitar (o "aplicar direto" desligado).
  const direct = await pageP.evaluate(() => {
    const was = window.__diretor.session.settings.autoApply;
    window.__diretor.session.settings.autoApply = false;
    return was;
  });
  const clientP = new Client({ name: 'teste-projetos', version: '1.0.0' });
  await clientP.connect(new StdioClientTransport({ command: claudeEntry.command, args: claudeEntry.args, env: { ...process.env, ...claudeEntry.env, DIRETOR_BRIDGE_FILE: bridgeFile } }));
  const ask = async (name, args = {}) => JSON.parse((await clientP.callTool({ name, arguments: args })).content[0].text);
  const now = () => pageP.evaluate(() => {
    const p = window.__diretor.session.project;
    // O número da revisão sobe a cada projeto aberto: o que conta é o conteúdo.
    return { name: p.name, w: p.settings.width, h: p.settings.height, fps: p.settings.fps, clips: p.clips.map((c) => c.text ?? c.name), rev: p.revision, file: window.__diretor.session.filePath };
  });
  const cardP = pageP.getByTestId('open-request');
  const unique = `Vídeo do Claude ${Date.now()}`;

  await pageP.evaluate(() => window.__diretor.createNew(null, 30));
  await pageP.waitForFunction(() => !window.__diretor.projects.isHome() && !!window.__diretor.session.filePath, null, { timeout: 10_000 });
  await pageP.evaluate(() => {
    const r = window.__diretor.session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'do_bruno', text: 'DO BRUNO', start: 0, duration: 2.5 } }]);
    if (!r.ok) throw new Error(r.message);
  });
  const before = await now();
  const listed = await ask('list_projects');
  const mine = listed.projects.find((p) => p.open);
  check(
    'list_projects: nome, duração, formato, FPS e data de cada projeto, com o aberto marcado e já salvo',
    listed.projects.filter((p) => p.open).length === 1 && mine.name === before.name && mine.duration === 2.5 && mine.width === before.w && mine.height === before.h && mine.fps === 30 && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(mine.edited),
    JSON.stringify(mine),
  );

  const made = await ask('create_project', { name: unique, width: 1080, height: 1920, fps: 60 });
  const repeated = await ask('create_project', { name: unique.toUpperCase(), width: 640, height: 360, fps: 30 });
  const after = await now();
  const inList = (await ask('list_projects')).projects.filter((p) => p.name === unique);
  check(
    'create_project: o projeto aparece na lista sem trocar a tela, e o mesmo nome de novo é recusado sem mexer no que existe',
    made.created === true && repeated.error === 'name_taken' && JSON.stringify(after) === JSON.stringify(before) && inList.length === 1 && inList[0].width === 1080 && inList[0].height === 1920 && inList[0].fps === 60 && inList[0].duration === 0,
    JSON.stringify({ made, repeated, inList }),
  );

  // O cartão: não troca nada sozinho, e "Agora não" responde ao Claude.
  const nobody = await ask('open_project', { name: 'Não existe' });
  const refused = ask('open_project', { name: unique });
  await cardP.waitFor({ timeout: 10_000 });
  const words = await cardP.innerText();
  const still = await now();
  await pageP.waitForTimeout(600);
  await pageP.screenshot({ path: join(out, 'abrir-projeto-pedido.png') });
  await pageP.getByTestId('open-request-deny').click();
  const denied = await refused;
  check(
    'open_project: pergunta na tela antes de trocar, e o "Agora não" deixa tudo como está',
    nobody.error === 'not_found' && words.includes(unique) && words.includes(before.name) && /salvo antes/.test(words) && denied.state === 'denied' && JSON.stringify(still) === JSON.stringify(before) && JSON.stringify(await now()) === JSON.stringify(before),
    JSON.stringify({ nobody, words, denied }),
  );

  // Com o sim: salva o de agora (há uma mudança ainda não gravada), abre o outro, e "Aceitar tudo" vale nele.
  await pageP.evaluate(() => window.__diretor.session.dispatch([{ op: 'updateClip', clipId: 'do_bruno', set: { text: 'MUDANÇA DE AGORA' } }]));
  const saving = await now();
  const yes = ask('open_project', { name: unique });
  await cardP.waitFor({ timeout: 10_000 });
  await pageP.waitForTimeout(600);
  await pageP.getByTestId('open-request-accept').click();
  const openedP = await yes;
  const inside = await now();
  const saved = readFileSync(before.file, 'utf8');
  check(
    'open_project com o sim: o projeto de antes é salvo com a última mudança, e o novo abre em 1080x1920, 60 fps',
    openedP.state === 'opened' && inside.name === unique && inside.w === 1080 && inside.h === 1920 && inside.fps === 60 && !inside.clips.length && saved.includes('MUDANÇA DE AGORA') && (await cardP.count()) === 0,
    JSON.stringify({ openedP, inside }),
  );
  const ctxP = await ask('get_context');
  const titles = ['UM', 'DOIS', 'TRÊS'].map((text, i) => ({ label: `Título ${text}`, ops: [{ op: 'addClip', clip: { kind: 'title', id: `ia_${i}`, text, start: i, duration: 1 } }] }));
  const sent = await ask('propose_edit', { requestId: 'projetos-1', title: 'Montar o começo', baseRevision: ctxP.project?.revision ?? ctxP.revision, steps: titles });
  await pageP.getByTestId('accept-all').waitFor({ timeout: 10_000 }).catch(() => undefined);
  const label = await pageP.getByTestId('accept-all').innerText({ timeout: 1000 }).catch(() => '');
  await pageP.waitForTimeout(500);
  await pageP.screenshot({ path: join(out, 'aceitar-tudo.png') });
  await pageP.getByTestId('accept-all').click({ timeout: 1000 }).catch(() => undefined);
  const all = await now();
  check('Aceitar tudo: num projeto criado pelo Claude, um clique põe todas as etapas no projeto', !sent.error && /3 etapas/.test(label) && all.clips.join('|') === 'UM|DOIS|TRÊS', JSON.stringify({ sent: sent.error ?? sent.status, label, all }));

  // O volume do anúncio dele: 1.109 clipes e 7.155 operações numa proposta só, em 30 etapas.
  const bulk = Array.from({ length: 1109 }, (_, i) => {
    const id = `vol_${i}`;
    const start = 3 + Math.floor(i / 12) * 0.5;
    const clip = i % 3 ? { kind: 'shape', id, start, duration: 1.5, shape: { type: 'rect', width: 60, height: 40, color: '#3366ff' } } : { kind: 'title', id, start, duration: 1.5, text: `T${i}` };
    const keys = ['x', 'y', 'scale', 'opacity', 'rotZ'].map((prop, k) => ({ op: 'setKeyframe', clipId: id, prop, t: 0.2 * k, v: 0.5, ease: 'easeInOut' }));
    return [{ op: 'addClip', clip }, ...keys, ...(i < 501 ? [{ op: 'setKeyframe', clipId: id, prop: 'x', t: 1, v: 80, ease: 'easeOut' }] : [])];
  });
  const volume = Array.from({ length: 30 }, (_, i) => ({ label: `Parte ${i + 1}`, ops: bulk.slice(Math.floor((i * 1109) / 30), Math.floor(((i + 1) * 1109) / 30)).flat() }));
  const amount = volume.reduce((n, st) => n + st.ops.length, 0);
  const t0 = Date.now();
  const big = await ask('propose_edit', { requestId: 'projetos-3', title: 'Anúncio inteiro', baseRevision: (await now()).rev, steps: volume });
  const t1 = Date.now();
  if (!big.error) {
    await pageP.getByTestId('accept-all').click({ timeout: 20_000 }).catch(() => undefined);
    await pageP.waitForFunction(() => window.__diretor.session.project.clips.length === 1112, null, { timeout: 30_000 }).catch(() => undefined);
  }
  const t2 = Date.now();
  const count = (await now()).clips.length;
  check('volume do anúncio (7.155 operações, 1.109 clipes) numa proposta só: entra inteiro, com Aceitar tudo', amount === 7155 && !big.error && count === 1112, JSON.stringify({ amount, error: big.message, count, propor: t1 - t0, aceitar: t2 - t1 }));

  // De volta ao projeto de antes: igual ao que era.
  const back = ask('open_project', { name: before.name, ...((await ask('list_projects')).projects.filter((p) => p.name === before.name).length > 1 ? { path: before.file } : {}) });
  await cardP.waitFor({ timeout: 10_000 });
  await pageP.waitForTimeout(600);
  await pageP.getByTestId('open-request-accept').click();
  const returned = await back;
  const same = await now();
  await pageP.evaluate(() => window.__diretor.flushProjects());
  const openAgain = await ask('open_project', { name: before.name, path: before.file });
  await pageP.evaluate(() => window.__diretor.session.dispatch([{ op: 'addClip', clip: { kind: 'title', id: 'x', text: 'X', start: 3, duration: 1 } }]));
  const own = await ask('propose_edit', { requestId: 'projetos-2', title: 'No projeto do Bruno', baseRevision: (await now()).rev, steps: titles });
  const offered = await pageP.getByTestId('accept-all').count();
  check(
    'de volta ao projeto anterior: nada mudou nele, e nele o Aceitar tudo não aparece',
    returned.state === 'opened' && JSON.stringify({ ...same, rev: 0 }) === JSON.stringify({ ...saving, rev: 0 }) && readFileSync(before.file, 'utf8') === saved && openAgain.alreadyOpen === true && !own.error && offered === 0,
    JSON.stringify({ returned, saving, same, openAgain, own: own.error, offered }),
  );
  await clientP.close();
  await pageP.evaluate((v) => (window.__diretor.session.settings.autoApply = v), direct);
  await pageP.evaluate(() => window.__diretor.flushProjects());
  await appP.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Tela Título e thumb (Shift+7): títulos, ideias, imagens pelo Codex, recorte e a thumb editável ----------
{
  // O cenário que o "Codex" entrega, e uma pessoa que o modelo de mentira reconhece (o que é vermelho é pessoa).
  const cena = process.env.DIRETOR_TESTE_CENA ?? join(out, 'capa-cena.png');
  const pessoa = process.env.DIRETOR_TESTE_PESSOA ?? join(out, 'capa-pessoa.png');
  if (!process.env.DIRETOR_TESTE_CENA) execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=0x1e8fe0:size=1536x864', '-vf', 'drawbox=x=60:y=300:w=300:h=560:color=white:t=fill', '-frames:v', '1', cena]);
  if (!process.env.DIRETOR_TESTE_PESSOA) execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=0xc8c8c8:size=800x800', '-vf', 'drawbox=x=200:y=150:w=400:h=650:color=red:t=fill', '-frames:v', '1', pessoa]);
  const projetosK = join(out, 'capa', 'projetos');
  const logK = join(out, 'capa-ia.jsonl');
  const appK = await _electron.launch({
    executablePath: installed ?? electronPath,
    args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader', ...(process.env.DIRETOR_TESTE_FOTOS ? ['--force-device-scale-factor=2'] : [])],
    env: { ...appEnv, DIRETOR_BRIDGE_FILE: join(out, 'capa-ponte.json'), DIRETOR_USER_DATA: join(out, 'capa-perfil'), DIRETOR_PROJECTS_DIR: projetosK, DIRETOR_IA_LOG: logK, DIRETOR_IA_CENA: cena, DIRETOR_IA_PESSOA: pessoa, ...(process.env.DIRETOR_TESTE_RECORTE ? { DIRETOR_CUTOUT_MODEL: process.env.DIRETOR_TESTE_RECORTE } : {}) },
  });
  const pageK = await appK.firstWindow();
  await appK.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1536, 820));
  await pageK.waitForFunction(() => !!window.__diretor);
  const foto = (name) => pageK.screenshot({ path: join(out, `capa-${name}.png`) });
  const capa = () => pageK.evaluate(() => window.__diretor.session.project.cover ?? {});
  const livre = (ms = 20_000) => pageK.waitForFunction(() => !document.querySelector('[data-testid=cover-job]'), null, { timeout: ms });

  // Novo projeto oferece começar por aqui, e abre a tela.
  await pageK.getByTestId('projects-new').click();
  await pageK.getByTestId('new-cover-first').check();
  await foto('0-novo-projeto');
  await pageK.getByTestId('new-project').getByTestId('format-16x9').click();
  await pageK.getByTestId('cover-theme').waitFor({ timeout: 10_000 });
  check('Novo projeto com "Começar pelo título e pela thumb" abre a tela Título e thumb', await pageK.evaluate(() => window.__diretor.pages.get() === 'capa'));
  const semTema = await pageK.getByTestId('cover-titles').isDisabled();
  await pageK.getByTestId('cover-theme').fill('vou comprar todos os salgados de uma padaria e ver quanto custa');
  await pageK.getByTestId('cover-theme').press('Enter');
  await pageK.getByTestId('capa-model').selectOption('haiku');
  await pageK.getByTestId('capa-effort').selectOption('low');
  await foto('1-tema');
  await pageK.getByTestId('cover-titles').click();
  await pageK.getByTestId('cover-title-4').waitFor({ timeout: 20_000 });
  const semTitulo = await pageK.getByTestId('cover-ideas').isDisabled();
  await pageK.getByTestId('cover-title-0').click();
  const t = await capa();
  check('tema vira 5 títulos (com a base e a curiosidade), e a thumb só começa com o título escolhido', semTema && semTitulo && t.titles?.length === 5 && !!t.titles[0].base && t.title === t.titles[0].text, JSON.stringify(t.title));
  const quemK = await pageK.getByTestId('cover-by').innerText();
  check('Título e thumb: tem o próprio modelo e raciocínio e diz quem escreveu', /Haiku 5\.5 · raciocínio Rápido/.test(quemK), quemK);
  await foto('2-titulos');

  await pageK.getByTestId('cover-ideas').click();
  await pageK.getByTestId('cover-idea-2').waitFor({ timeout: 20_000 });
  await foto('3-ideias');
  await pageK.getByTestId('cover-build-1').click();
  await pageK.waitForFunction(() => window.__diretor.session.project.cover?.layers?.some((l) => l.id === 'pessoa'), null, { timeout: 60_000 }).catch(() => undefined);
  await livre();
  await pageK.waitForTimeout(400);
  const m = await capa();
  const pes = m.layers?.find((l) => l.id === 'pessoa');
  await foto('4-thumb');
  check(
    'a ideia vira thumb em camadas: cenário no fundo, pessoa recortada (só a caixa dela) e os textos por cima',
    m.pick === 1 && m.layers.map((l) => l.id).join() === 'cena,pessoa,texto1,texto2' && existsSync(pes.path) && pes.path.includes('Thumbs') && (!!process.env.DIRETOR_TESTE_PESSOA || Math.abs(pes.ar - 650 / 400) < 0.05),
    JSON.stringify(m.layers?.map((l) => [l.id, l.x, l.y, l.w ?? l.size, l.ar])),
  );
  const pedidos = readFileSync(logK, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const imagens = pedidos.filter((p) => p.text.startsWith('$imagegen'));
  check(
    'os pedidos vão sem o conector do projeto e sem poder rodar comandos; os das imagens vão ao Codex',
    pedidos.every((p) => p.capa) && imagens.length === 2 && imagens.every((p) => p.codex && p.args.includes('read-only') && p.args.includes('shell_tool')) && /não pareça ninguém famoso/.test(imagens[1].text),
    JSON.stringify(pedidos.map((p) => p.text.slice(0, 40))),
  );

  // Arrastar o preço, mudar o tamanho pela alça, desfazer, apagar.
  const quadro = await pageK.getByTestId('cover-canvas').boundingBox();
  const px = (x, y) => [quadro.x + (x / 1920) * quadro.width, quadro.y + (y / 1080) * quadro.height];
  const preco = m.layers.find((l) => l.id === 'texto1');
  await pageK.mouse.move(...px(preco.x, preco.y));
  await pageK.mouse.down();
  await pageK.mouse.move(...px(preco.x + 100, preco.y + 120), { steps: 4 });
  await pageK.mouse.up();
  const movido = (await capa()).layers.find((l) => l.id === 'texto1');
  const alca = await pageK.getByTestId('cover-corner-br').boundingBox();
  await pageK.mouse.move(alca.x + 7, alca.y + 7);
  await pageK.mouse.down();
  await pageK.mouse.move(alca.x + 40, alca.y + 25, { steps: 4 });
  await pageK.mouse.up();
  const maior = (await capa()).layers.find((l) => l.id === 'texto1');
  await foto('5-ajustes');
  await pageK.getByTestId('cover-canvas').press('Control+z');
  await pageK.getByTestId('cover-canvas').press('Control+z');
  const voltou = (await capa()).layers.find((l) => l.id === 'texto1');
  await pageK.getByTestId('cover-canvas').press('Delete');
  const semPreco = (await capa()).layers.map((l) => l.id).join();
  await pageK.getByTestId('cover-canvas').press('Control+z');
  check(
    'na thumb: arrastar move, a alça muda o tamanho, Delete tira e o Ctrl+Z volta cada passo',
    Math.abs(movido.x - preco.x - 100) < 8 && Math.abs(movido.y - preco.y - 120) < 8 && maior.size > preco.size && voltou.x === preco.x && voltou.size === preco.size && semPreco === 'cena,pessoa,texto2',
    JSON.stringify({ preco: [preco.x, preco.y, preco.size], movido: [movido.x, movido.y], maior: maior.size, voltou: [voltou.x, voltou.size], semPreco }),
  );

  // Salvar em JPG, na escolha de pasta do Windows.
  const jpg = join(out, 'capa-thumb.jpg');
  await appK.evaluate(({ dialog }, file) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })), jpg);
  await pageK.getByTestId('cover-save').click();
  for (let i = 0; i < 40 && !existsSync(jpg); i++) await pageK.waitForTimeout(250);
  const medida = existsSync(jpg) ? spawnSync(FFMPEG, ['-hide_banner', '-i', jpg], { encoding: 'utf8' }).stderr : '';
  check('Salvar thumb grava um JPG de 1920×1080 com menos de 2 MB', /1920x1080/.test(medida) && readFileSync(jpg).length < 2_000_000, existsSync(jpg) ? `${Math.round(readFileSync(jpg).length / 1024)} KB` : 'sem arquivo');

  // O Codex antigo e o fim do limite: a tela diz o que houve, e a thumb de antes fica.
  const quebra = async (palavra) => {
    await pageK.evaluate((p) => {
      const s = window.__diretor.session;
      const c = s.project.cover;
      s.dispatch([{ op: 'setCover', set: { ideas: c.ideas.map((i, n) => (n === c.pick ? { ...i, scene: p } : i)) } }]);
    }, palavra);
    await pageK.getByTestId('cover-make-scene').click();
    await pageK.getByTestId('cover-error').waitFor({ timeout: 20_000 });
    return { texto: await pageK.getByTestId('cover-error').innerText(), botao: await pageK.getByTestId('cover-fix').count() };
  };
  const limite = await quebra('sem-limite');
  const antigo = await quebra('modelo-antigo');
  await foto('6-codex-antigo');
  check('Codex sem criar a imagem: mostra o que ele disse; Codex antigo: oferece atualizar; a thumb continua', /limite de imagens/.test(limite.texto) && antigo.botao === 1 && /Atualizar o Codex/.test(antigo.texto) && (await capa()).layers.length === 4, JSON.stringify({ limite, antigo }));

  // Fica no projeto: gravar, abrir de novo; e a IA do chat sabe o que o vídeo tem de cumprir.
  await pageK.evaluate(() => window.__diretor.flushProjects());
  const file = await pageK.evaluate(() => window.__diretor.session.filePath);
  const antes = JSON.stringify(await capa());
  await pageK.evaluate((f) => window.__diretor.openProject(f), file);
  check('o título e a thumb ficam gravados no projeto', JSON.stringify(await capa()) === antes);
  // As áreas e os modos do Editar cabem ao lado do Exportar no notebook.
  // (Só o app instalado traz a versão ao lado da marca: nos outros, um calço do tamanho dela e do botão de atualizar.)
  await pageK.evaluate(() => {
    if (document.querySelector('[data-testid=app-version]')) return;
    const calco = document.createElement('span');
    calco.style.cssText = 'flex:none;width:96px';
    document.querySelector('.titlebar-brand').append(calco);
  });
  // Fora do Editar, só as quatro áreas; dentro dele, os modos ao lado. Exportar é um botão só.
  const abas = () => pageK.evaluate(() => [...document.querySelectorAll('.page-tab')].map((b) => b.dataset.testid.replace('page-', '')).join(' '));
  await pageK.getByTestId('page-midia').click();
  const fora = await abas();
  await pageK.getByTestId('page-editar').click();
  const dentro = await abas();
  await pageK.getByTestId('page-cor').click();
  const naCor = await abas();
  await pageK.getByTestId('export-top').click();
  const noExportar = await pageK.evaluate(() => [window.__diretor.pages.get(), document.querySelector('[data-testid=export-top]').getAttribute('aria-current')].join(' '));
  await pageK.getByTestId('page-editar').click();
  check('no alto: quatro áreas, os modos só dentro do Editar e um Exportar que abre a tela', fora === 'capa momentos midia editar' && dentro === 'capa momentos midia editar audio cor motion' && naCor === dentro && noExportar === 'exportar page', JSON.stringify({ fora, dentro, naCor, noExportar }));
  const cabe = [];
  for (const w of [1441, 1531, 1536, 1600, 1661, 1721, 1920]) {
    await appK.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 820), w);
    await pageK.waitForTimeout(250);
    cabe.push([w, await pageK.evaluate(() => {
      const right = (q) => document.querySelector(q).getBoundingClientRect();
      return Math.round(right('[data-testid=dock-window-left]').left - right('[data-testid=export-top]').right);
    })]);
  }
  check('as telas cabem na barra de cima, sem o Exportar entrar embaixo do botão ao lado', cabe.every(([, n]) => n >= 0), JSON.stringify(cabe));
  // Janela estreita (meia tela): nada sai para fora.
  await pageK.keyboard.press('Shift+Digit7');
  await pageK.getByTestId('cover-canvas').waitFor();
  await appK.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(960, 780));
  await pageK.waitForTimeout(500);
  await foto('7-estreita');
  const sobra = await pageK.evaluate(() => [...document.querySelectorAll('.cover-page, .cover-page .scroll')].map((e) => e.scrollWidth - e.clientWidth));
  check('Shift+7 abre a tela; em meia tela nada fica cortado para o lado', sobra.every((n) => n <= 1), JSON.stringify(sobra));
  await pageK.evaluate(() => window.__diretor.flushProjects());
  await appK.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Melhores momentos (Shift+8): ler um vídeo do YouTube, escolher os trechos, levar ao projeto e o Claude de fora ----------
{
  const pasta = join(out, 'momentos');
  mkdirSync(pasta, { recursive: true });
  const longo = join(pasta, 'longo.mp4');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:duration=600', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=600', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '100', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', longo]);
  const folha = process.env.DIRETOR_TESTE_FOLHA ?? join(pasta, 'folha.jpg');
  if (!process.env.DIRETOR_TESTE_FOLHA) execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=1:duration=9', '-vf', 'tile=3x3', '-frames:v', '1', folha]);
  const bytes = readFileSync(longo);
  const site = createServer((req, res) => {
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    const a = m ? Number(m[1]) : 0;
    const b = m?.[2] ? Math.min(Number(m[2]), bytes.length - 1) : bytes.length - 1;
    res.writeHead(m ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': b - a + 1, ...(m ? { 'content-range': `bytes ${a}-${b}/${bytes.length}` } : {}) });
    res.end(bytes.subarray(a, b + 1));
  });
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  const logY = join(pasta, 'ytdlp.jsonl');
  const ponteY = join(pasta, 'ponte.json');
  const appY = await _electron.launch({
    executablePath: installed ?? electronPath,
    args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader', ...(process.env.DIRETOR_TESTE_FOTOS ? ['--force-device-scale-factor=2'] : [])],
    env: { ...appEnv, DIRETOR_BRIDGE_FILE: ponteY, DIRETOR_USER_DATA: join(pasta, 'perfil'), DIRETOR_PROJECTS_DIR: join(pasta, 'projetos'), DIRETOR_IA_LOG: join(pasta, 'ia.jsonl'), DIRETOR_YTDLP: resolve('scripts', 'ytdlp-simulado.mjs'), DIRETOR_YTDLP_LOG: logY, DIRETOR_TESTE_FOLHAS: folha, DIRETOR_TESTE_ARQUIVO: longo, DIRETOR_TESTE_VIDEO: `http://127.0.0.1:${site.address().port}/v.mp4` },
  });
  const pageY = await appY.firstWindow();
  await appY.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1536, 820));
  await pageY.waitForFunction(() => !!window.__diretor);
  const foto = (n) => pageY.screenshot({ path: join(out, `momentos-${n}.png`) });
  const st = () => pageY.evaluate(() => window.__diretor.moments.get());
  await pageY.getByTestId('projects-new').click();
  await pageY.getByTestId('new-project').getByTestId('format-16x9').click();
  await pageY.waitForFunction(() => window.__diretor.projects.isOpen());
  await pageY.evaluate((dest) => window.__diretor.downloadsActions.updateSettings({ dest }), pasta);
  await pageY.keyboard.press('Shift+Digit8');
  await pageY.getByTestId('moments-link').waitFor({ timeout: 10_000 });
  // O modelo e o raciocínio desta tela, separados dos do chat. O Fable pergunta antes.
  await pageY.getByTestId('momentos-model').selectOption('fable');
  await pageY.getByTestId('momentos-credits').waitFor({ timeout: 5000 });
  await foto('1-creditos');
  const esperou = await pageY.getByTestId('momentos-model').inputValue();
  await pageY.getByTestId('momentos-model').selectOption('sonnet');
  await pageY.getByTestId('momentos-effort').selectOption('high');
  await foto('1-vazia');
  await pageY.getByTestId('moments-link').fill('https://vimeo.com/123');
  await pageY.getByTestId('moments-go').click();
  await pageY.getByTestId('moments-error').waitFor({ timeout: 5000 });
  const recusa = (await st()).error?.message ?? '';
  await pageY.getByTestId('moments-link').fill('https://youtu.be/simulado001');
  await pageY.getByTestId('moments-go').click();
  await pageY.getByTestId('moments-heat').waitFor({ timeout: 20_000 });
  await foto('2-lendo');
  await pageY.waitForFunction(() => !window.__diretor.moments.get().busy, null, { timeout: 60_000 });
  const r = (await st()).report;
  await pageY.waitForTimeout(300);
  await foto('3-trechos');
  const [a, b] = r?.clips ?? [];
  check('Melhores momentos: só aceita link do YouTube', /YouTube/.test(recusa), recusa);
  check(
    'Melhores momentos: o corte cai na primeira e na última palavra da frase, com o gráfico, o minuto citado e o comentário ligado pela IA separados',
    r?.clips.length === 3 && Math.abs(a.start - 119.8) < 0.1 && a.end > 131 && a.end < 134 && a.peak && a.cited === 1 && a.comments[0].link === 'minuto' && !b.cited && b.comments[0]?.link === 'ia' && r.commentCount === 5 && r.speech === 'youtube',
    JSON.stringify(r?.clips.map((c) => ({ ...c, prints: c.prints.length }))),
  );
  check('Melhores momentos: os prints de cada trecho e o enquadramento que a IA viu neles', a?.prints.length >= 2 && /rosto/.test(a.frame) && a.edit.length === 3, JSON.stringify([a?.prints.length, a?.frame]));
  const pedidos = readFileSync(join(pasta, 'ia.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const comModelo = pedidos.every((p) => p.args[p.args.indexOf('--model') + 1] === 'sonnet' && p.args[p.args.indexOf('--effort') + 1] === 'high');
  const quem = await pageY.getByTestId('moments-by').innerText();
  const doChat = await pageY.getByTestId('ai-model-btn').innerText();
  check('Melhores momentos: usa o modelo e o raciocínio escolhidos na tela, diz quem escolheu, não mexe nos do chat, e o Fable pergunta antes', comModelo && /Sonnet 5\.5 · raciocínio Profundo/.test(quem) && /Normal/.test(doChat) && esperou === 'default', JSON.stringify({ quem, doChat, esperou }));
  const nomes = readFileSync(join(pasta, 'perfil', 'momentos', 'simulado001.json'), 'utf8') + JSON.stringify(pedidos);
  check('Melhores momentos: a IA responde sem o conector, recebe a folha dos prints, e o nome de quem comentou não é guardado nem mandado', pedidos.length === 2 && pedidos[1].images === 1 && !/Fulana/.test(nomes), JSON.stringify(pedidos.map((p) => p.images)));
  /** Os números e os títulos dos cartões, e os números do gráfico da esquerda para a direita. */
  const ordem = () =>
    pageY.evaluate(() => ({
      cartoes: [...document.querySelectorAll('.mm-clip')].map((e) => `${e.querySelector('.mm-n').textContent} ${e.querySelector('h4').textContent}`).join(' | '),
      grafico: [...document.querySelectorAll('.mm-band')].sort((x, y) => x.getBoundingClientRect().left - y.getBoundingClientRect().left).map((e) => e.textContent).join(' '),
    }));
  const antes = await ordem();
  await pageY.getByTestId('moments-order-video').click();
  const noVideo = await ordem();
  await foto('3-ordem-do-video');
  await pageY.getByTestId('moments-band-1').click();
  const aceso = await pageY.locator('.mm-clip.on').innerText();
  const paraIa = await pageY.evaluate(() => window.__diretor.moments.get().order);
  await pageY.getByTestId('moments-order-melhor').click();
  const depois = await ordem();
  check(
    'Melhores momentos: na ordem do vídeo os números vão de 1 em diante no gráfico e nos cartões (que dizem a colocação); nos mais interessantes, seguem a colocação',
    antes.grafico === '3 1 2' && noVideo.grafico === '1 2 3' && noVideo.cartoes === '1 A abertura do episódio | 2 Perdi tudo em um dia | 3 O que o primeiro cliente compra' && /^2\s+Perdi tudo[\s\S]*o mais interessante/.test(aceso) && paraIa === 'video' && JSON.stringify(depois) === JSON.stringify(antes),
    JSON.stringify({ antes, noVideo, aceso: aceso.slice(0, 80) }),
  );
  await pageY.getByTestId('moments-band-1').click();
  await pageY.waitForTimeout(700);
  await foto('4-trecho-2');

  // O mesmo pelo Claude de fora: vê o que a pessoa mandou na tela, traz o trecho e manda outro link.
  const cliY = new Client({ name: 'e2e-momentos', version: '1' });
  await cliY.connect(new StdioClientTransport({ command: process.execPath, args: [resolve('dist/mcp/server.cjs')], env: { ...process.env, DIRETOR_BRIDGE_FILE: ponteY } }));
  const toolY = async (name, args = {}) => JSON.parse((await cliY.callTool({ name, arguments: args })).content[0].text);
  const avisos = await toolY('get_user_messages');
  const visto = await toolY('get_moments');
  check('Claude de fora: fica sabendo do vídeo que a pessoa analisou na tela e lê os trechos', /simulado001/.test(JSON.stringify(avisos)) && visto.state === 'ready' && visto.clips.length === 3 && visto.peaks.length >= 2 && visto.video.views === 2006542, JSON.stringify(avisos).slice(0, 300));
  const pronto = await toolY('find_moments', { url: 'https://www.youtube.com/watch?v=simulado001' });
  const lidos = readFileSync(logY, 'utf8').split('\n').filter((l) => l.includes('--write-comments')).length;
  check('Claude de fora: pedir de novo o vídeo já pronto não lê tudo outra vez', pronto.state === 'ready' && lidos === 1, String(lidos));
  await pageY.getByTestId('moments-order-video').click();
  const naOrdem = await toolY('get_moments');
  await pageY.getByTestId('moments-order-melhor').click();
  check('Claude de fora: os números dos trechos são os que estão na tela', naOrdem.clips.map((c) => `${c.n}${c.rank}`).join() === '13,21,32' && visto.clips[0].title === 'Perdi tudo em um dia', JSON.stringify(naOrdem.clips?.map((c) => [c.n, c.rank, c.title])));
  let trazido = await toolY('bring_moment', { n: 2, start: r.clips[0].start });
  for (let i = 0; i < 5 && trazido.state === 'pending'; i++) trazido = await toolY('bring_moment', { n: 1 });
  const noProjeto = await pageY.evaluate(() => {
    const p = window.__diretor.session.project;
    return { media: p.media.map((m) => [m.id, m.duration]), clips: p.clips.map((c) => [c.kind, c.start, c.in, c.duration]) };
  });
  const v = noProjeto.clips.find((c) => c[0] === 'video');
  check(
    'Claude de fora: traz só o trecho para o projeto (com sobra dos dois lados) e ele entra na linha do tempo no corte certo',
    trazido.state === 'ready' && noProjeto.media.length === 1 && Math.abs(noProjeto.media[0][1] - (a.end - a.start + 4)) < 0.4 && !!v && Math.abs(v[2] - 2) < 0.05 && Math.abs(v[3] - (a.end - a.start)) < 0.1 && /9:16/.test(trazido.request),
    JSON.stringify({ trazido: { ...trazido, request: undefined }, noProjeto }),
  );
  // "Editar com o Claude" na tela, com o Claude Desktop escolhido: o trecho vai para a Mídia e o pedido para a caixa dele.
  await pageY.waitForTimeout(700);
  check('Melhores momentos: trazer um trecho não tira a pessoa da tela', (await pageY.evaluate(() => window.__diretor.pages.get())) === 'momentos');
  await pageY.getByTestId('ai-route').click();
  await pageY.getByTestId('moments-edit-1').click();
  const pedido = await toolY('get_user_messages', { waitSeconds: 40 });
  check('Editar com o Claude: o trecho vai para a Mídia e o pedido, com as ideias de edição, para o Claude escolhido no chat', /trecho 2[\s\S]*mediaId med[\s\S]*CERTEZA/.test(JSON.stringify(pedido)), JSON.stringify(pedido).slice(0, 400));
  await foto('5-pedido');
  await pageY.waitForFunction(() => window.__diretor.pages.get() === 'editar', null, { timeout: 5000 });

  // O vídeo inteiro. Neste projeto, que já tem vídeo, ele fica na Mídia; o botão põe na linha do tempo e corta nos trechos.
  const linha = () =>
    pageY.evaluate(() => {
      const p = window.__diretor.session.project;
      const m = p.media.find((x) => x.path.endsWith('[simulado001].mp4'));
      return { page: window.__diretor.pages.get(), whole: m?.id ?? null, clips: p.clips.filter((c) => c.kind === 'video' && c.mediaId === m?.id).sort((x, y) => x.start - y.start).map((c) => [c.id, c.start, c.in, c.duration]), tags: (p.tags ?? []).map((t) => [t.n, t.name, t.clipId, t.at]) };
    });
  await pageY.keyboard.press('Shift+Digit8');
  await pageY.getByTestId('moments-bring-0').click();
  await pageY.getByTestId('moments-choice-0').scrollIntoViewIfNeeded();
  await pageY.waitForTimeout(process.env.DIRETOR_TESTE_FOTOS ? 4000 : 0);
  await foto('8-levar');
  const opcoes = await pageY.getByTestId('moments-choice-0').innerText();
  const ligada = await pageY.getByTestId('moments-cut-0').isChecked();
  await pageY.getByTestId('moments-whole-0').click();
  await pageY.getByTestId('moments-cut').waitFor({ timeout: 40_000 });
  const naMidia = await linha();
  check('Levar para o projeto: só o trecho ou o vídeo inteiro (com a duração e o tamanho); em projeto com vídeo, ele fica na Mídia', /250 MB/.test(opcoes) && ligada && naMidia.whole && naMidia.clips.length === 0 && naMidia.page === 'momentos', JSON.stringify({ opcoes, naMidia }));
  await pageY.getByTestId('moments-cut').click();
  await pageY.waitForFunction(() => window.__diretor.pages.get() === 'editar' && window.__diretor.session.project.tags?.length === 3, null, { timeout: 10_000 });
  const cortado = await linha();
  const partes = [...r.clips].sort((x, y) => x.start - y.start);
  const certo = (l) => l.clips.length === 7 && partes.every((x, i) => Math.abs(l.clips[i * 2 + 1][2] - x.start) < 0.06 && Math.abs(l.clips[i * 2 + 1][3] - (x.end - x.start)) < 0.1) && l.tags.every(([, nome, clip, at]) => at < 0.05 && l.clips.some((c) => c[0] === clip && Math.abs(c[2] - r.clips[Number(nome[7]) - 1].start) < 0.06));
  check('Cortar nos trechos: divide no começo e no fim de cada um, com a etiqueta do trecho, sem apagar nada', certo(cortado) && Math.abs(cortado.clips.reduce((s, c) => s + c[3], 0) - 600) < 0.2, JSON.stringify(cortado));
  await pageY.waitForTimeout(1200);
  const nome = await pageY.evaluate((id) => document.querySelector(`.clip[data-clip="${id}"] .label`)?.textContent, cortado.clips[1][0]);
  const seta = await pageY.evaluate((id) => {
    const clip = document.querySelector(`.clip[data-clip="${id}"]`).getBoundingClientRect();
    const pin = document.querySelector(`.clip[data-clip="${id}"] .tag-pin`).getBoundingClientRect();
    return pin.left >= clip.left;
  }, cortado.clips[1][0]);
  check('O pedaço de cada trecho mostra o nome dele na linha do tempo, com a setinha inteira', nome === 'Trecho 3: A abertura do episódio' && seta, String(nome));
  await foto('9-cortado');
  await pageY.keyboard.press('Control+z');
  const desfeito = await linha();
  await pageY.keyboard.press('Control+y');
  check('Um Ctrl+Z desfaz todos os cortes e as etiquetas', desfeito.clips.length === 1 && desfeito.tags.length === 0 && (await linha()).clips.length === 7, JSON.stringify(desfeito));
  await pageY.keyboard.press('Shift+Digit8');
  await pageY.getByTestId('moments-show-1').click();
  const noTrecho = await pageY.evaluate(() => [window.__diretor.pages.get(), window.__diretor.playback.get().time]);
  check('Ver no vídeo inteiro: abre o Editar com a agulha no começo do trecho', noTrecho[0] === 'editar' && cortado.clips.some((c) => Math.abs(c[1] - noTrecho[1]) < 0.06 && Math.abs(c[2] - r.clips[1].start) < 0.06), JSON.stringify(noTrecho));
  // Projeto novo, pelo Claude de fora: o vídeo já baixado entra sem baixar de novo, na linha do tempo e já cortado.
  await pageY.evaluate(() => window.__diretor.createNew({ width: 1080, height: 1920 }, 30));
  await pageY.waitForFunction(() => window.__diretor.session.project.media.length === 0);
  const inteiro = await toolY('bring_moment', { whole: true });
  const novo = await linha();
  const baixados = readFileSync(logY, 'utf8').split('\n').filter((l) => l.includes('--print-to-file')).length;
  check('Claude de fora: o vídeo inteiro entra já cortado num projeto novo, sem baixar outra vez', inteiro.state === 'ready' && inteiro.cut === true && certo(novo) && baixados === 1, JSON.stringify({ inteiro, novo, baixados }));
  await pageY.keyboard.press('Shift+Digit8');
  await pageY.getByTestId('moments-whole').scrollIntoViewIfNeeded();
  await foto('10-ja-cortado');
  const outro = await toolY('find_moments', { maxLength: 30 });
  check('Claude de fora: outro tamanho escolhe de novo, sem reler o vídeo, e a tela mostra', outro.state === 'ready' && outro.clips.length === 1 && (await st()).maxLength === 30 && readFileSync(logY, 'utf8').split('\n').filter((l) => l.includes('--write-comments')).length === 1, JSON.stringify(outro.error ?? outro.clips?.length));
  await pageY.keyboard.press('Shift+Digit8');
  const mudo = await toolY('find_moments', { url: 'https://youtu.be/semlegenda0' });
  await foto('6-sem-legenda');
  check('vídeo sem legenda, sem gráfico e sem comentários: diz o que falta e oferece ouvir o som aqui', mudo.state === 'needs_listening' && (await pageY.getByTestId('moments-listen').count()) === 1 && (await st()).report.heat === null, JSON.stringify(mudo));
  await pageY.getByTestId('moments-old').first().click();
  await pageY.waitForFunction(() => window.__diretor.moments.get().report?.id === 'simulado001');
  check('a análise guardada abre de novo na lista', (await st()).report.clips.length === 1);
  await appY.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(960, 780));
  await pageY.waitForTimeout(500);
  await foto('7-estreita');
  const sobra = await pageY.evaluate(() => [...document.querySelectorAll('.moments-page, .moments-page .scroll')].map((e) => e.scrollWidth - e.clientWidth));
  check('Melhores momentos em meia tela: nada fica cortado para o lado', sobra.every((n) => n <= 1), JSON.stringify(sobra));
  await cliY.close();
  await pageY.evaluate(() => window.__diretor.flushProjects());
  await appY.close();
  site.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Mapa: os jeitos prontos, os lugares marcados, a barra fechada na linha do tempo e o arquivo transparente ----------
{
  const pasta = join(out, 'mapa');
  mkdirSync(pasta, { recursive: true });
  const appM = await _electron.launch({
    executablePath: installed ?? electronPath,
    args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
    env: { ...appEnv, DIRETOR_BRIDGE_FILE: join(out, 'mapa-ponte.json'), DIRETOR_USER_DATA: join(out, 'mapa-perfil'), DIRETOR_PROJECTS_DIR: join(pasta, 'projetos') },
  });
  const pageM = await appM.firstWindow();
  await appM.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1536, 820));
  await pageM.waitForFunction(() => !!window.__diretor);
  await appM.evaluate(({ dialog }, dir) => (dialog.showSaveDialog = async (...a) => ({ canceled: false, filePath: dir + a.at(-1).defaultPath.split(/[\\/]/).pop() })), join(pasta, 'x').slice(0, -1));
  const T = (id) => pageM.getByTestId(id);
  const foto = (name) => pageM.screenshot({ path: join(out, `mapa-${name}.png`) });
  const nomes = () => pageM.evaluate(() => window.__diretor.session.view.clips.map((c) => c.name));
  /** Um lugar pela busca (o Enter pega o primeiro da lista). */
  const acha = async (campo, texto) => {
    await T(campo).fill(texto);
    await T(campo).press('Enter');
  };
  /** Pontos do desenho da prévia do Mapa que não são o cinza do fundo dela. */
  const pintado = () =>
    T('map-canvas').evaluate((cv) => {
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 0x59) + Math.abs(d[i + 1] - 0x61) + Math.abs(d[i + 2] - 0x6d) > 24) n++;
      return n / (d.length / 4);
    });
  await pageM.evaluate(() => window.__diretor.createNew());
  await openAdd('mapas', pageM);
  await T('map-tile-tudo').click();
  await T('map-canvas').waitFor({ timeout: 20_000 });

  // O Windows desenha minimizar, aumentar e fechar por cima dos 52 px do alto: o ✕ do Mapa fica abaixo deles.
  const xDoMapa = await T('map-close').boundingBox();
  const cartao = await pageM.locator('.map-card').boundingBox();
  const altura = await pageM.evaluate(() => window.innerHeight);
  check('Mapa: o ✕ fica abaixo dos botões da janela, e a tela do Mapa cabe inteira', cartao.y >= 52 && xDoMapa.y >= 52 && cartao.y + cartao.height <= altura, JSON.stringify({ x: xDoMapa, cartao, altura }));

  // Escolher no mapa: a roda aproxima, o arrasto anda, e o clique escolhe o país, o estado e a cidade.
  const caminho = async () => (await T('map-trail').innerText()).split('\n').map((x) => x.trim()).filter(Boolean).join(' > ');
  const camera = async () => (await T('map-explore').getAttribute('data-camera')).split(' ').map(Number);
  /** Onde este ponto da Terra está na tela agora. */
  const naTela = async (lon, lat) => {
    const b = await T('map-explore').boundingBox();
    const [x, y, k] = await camera();
    return [b.x + b.width / 2 + (lon - x) * k, b.y + b.height / 2 + ((-Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI - y) * k];
  };
  const clica = async (lon, lat) => {
    await pageM.mouse.click(...(await naTela(lon, lat)));
    await pageM.waitForTimeout(900);
  };
  await pageM.waitForTimeout(800);
  await foto('mundo-aberto');
  const [, , longe] = await camera();
  // Enquanto o mundo cabe na largura ele fica no meio, e o Japão anda para a direita ao aproximar: o mouse vai atrás dele.
  for (let i = 0; i < 6; i++) {
    await pageM.mouse.move(...(await naTela(137, 37)));
    await pageM.mouse.wheel(0, -120);
    await pageM.waitForTimeout(100);
  }
  await pageM.waitForTimeout(300);
  const [x0, , perto] = await camera();
  const [px, py] = await naTela(137, 37);
  await pageM.mouse.move(px, py);
  await pageM.mouse.down();
  await pageM.mouse.move(px - 120, py, { steps: 4 });
  await pageM.mouse.up();
  await pageM.waitForTimeout(200);
  const [x1] = await camera();
  check('Mapa: a roda do mouse aproxima e arrastar anda, sem escolher nada', perto > longe * 3 && x1 > x0 && (await caminho()) === 'Mundo > Brasil', JSON.stringify({ longe, perto, x0, x1 }));
  await clica(138.5, 36.2);
  const pais = await caminho();
  await clica(142.8, 43.3);
  await foto('estado-de-fora');
  await T('map-ask-only').click();
  await pageM.waitForTimeout(900);
  const estado = await caminho();
  await T('map-zoom-world').click();
  await pageM.waitForTimeout(800);
  await clica(-52, -10);
  for (const [lon, lat] of [[-49, -22], [-42.6, -22.3]]) {
    await clica(lon, lat);
    await T('map-ask-mark').click();
  }
  await T('map-show-marcados').click();
  await pageM.waitForTimeout(700);
  await foto('so-os-marcados');
  const marcados = await T('map-item').count();
  await clica(-49, -22);
  await T('map-ask-only').click();
  await pageM.waitForTimeout(900);
  await clica(-47.06, -22.9);
  await T('map-ask-only').click();
  await pageM.waitForTimeout(900);
  const cidade = await caminho();
  check('Mapa: clicar escolhe o país, o estado (de fora também) e a cidade, e marca estados soltos', pais === 'Mundo > Japão' && estado === 'Mundo > Japão > Hokkaido' && marcados === 2 && cidade === 'Mundo > Brasil > São Paulo > Campinas', JSON.stringify({ pais, estado, marcados, cidade }));

  // Os jeitos prontos: do contorno sozinho ao mapa que cobre o quadro.
  const parte = {};
  await acha('map-place', 'campinas');
  for (const id of ['linha', 'silhueta', 'mundo', 'globo']) {
    await T(`map-show-${id}`).click();
    await pageM.waitForTimeout(700);
    parte[id] = Math.round((await pintado()) * 1000) / 1000;
    await foto(id);
  }
  check('Mapa: o contorno e a silhueta entram sem fundo; no mapa-múndi e do globo, o mapa cobre o quadro', parte.linha > 0.001 && parte.linha < 0.12 && parte.silhueta > parte.linha && parte.silhueta < 0.6 && parte.mundo > 0.95 && parte.globo > 0.95, JSON.stringify(parte));

  // Salvar em arquivo: o vídeo e a imagem do contorno, transparentes.
  await T('map-show-linha').click();
  await T('map-save-video').click();
  const mov = join(pasta, 'Campinas - Só o contorno.mov');
  await untilMs(() => existsSync(mov), 60_000);
  await T('map-save-image').waitFor({ timeout: 20_000 });
  await T('map-save-image').click();
  const png = join(pasta, 'Campinas - Só o contorno.png');
  await untilMs(() => existsSync(png), 20_000);
  /** A transparência de um quadro: a do canto e a mais forte. */
  const alfa = (file, ...onde) => {
    const px = spawnSync(FFMPEG, ['-loglevel', 'error', ...onde, '-i', file, '-frames:v', '1', '-vf', 'format=rgba,alphaextract,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 }).stdout;
    return px?.length ? { canto: px[0], maior: px.reduce((a, b) => Math.max(a, b), 0) } : null;
  };
  const [noMov, noPng] = [alfa(mov, '-ss', '3'), alfa(png)];
  check('Mapa: o vídeo e a imagem do contorno saem com o fundo transparente', !!noMov && !!noPng && noMov.canto === 0 && noMov.maior > 240 && noPng.canto === 0 && noPng.maior > 240, JSON.stringify({ noMov, noPng }));

  // O país com números: entra na linha do tempo como uma barra só, que abre.
  await acha('map-place', 'brasil');
  await T('map-show-tudo').click();
  for (const nome of ['bahia', 'curitiba']) await acha('map-mark', nome);
  await T('map-item-text').nth(0).fill('12.500');
  await T('map-unit').fill('compradores');
  await pageM.waitForTimeout(600);
  await foto('brasil');
  await T('map-put').click();
  await T('map-dialog').waitFor({ state: 'detached' });
  const postos = await nomes();
  const barras = () => pageM.locator('.clip[data-clip]').count();
  await T('group-fold').first().waitFor();
  const fechado = await barras();
  await T('group-fold').first().click();
  await pageM.waitForTimeout(300);
  const aberto = await barras();
  await T('group-fold').first().click();
  check('Mapa: vira um grupo de camadas comuns, fechado numa barra só, e a seta abre', postos.includes('Mapa: Brasil') && postos.includes('Cartão: Bahia') && postos.some((n) => n.startsWith('Scanner')) && fechado === 1 && aberto > 5, JSON.stringify({ fechado, aberto }));

  // Pôr mais coisas: o que já estava não muda.
  const antes = await pageM.evaluate(() => JSON.stringify(window.__diretor.session.view.clips));
  await T('map-more').click();
  await T('map-canvas').waitFor();
  await acha('map-mark', 'goias');
  await T('map-put').click();
  await T('map-dialog').waitFor({ state: 'detached' });
  const igual = await pageM.evaluate((a) => {
    const now = new Map(window.__diretor.session.view.clips.map((c) => [c.id, JSON.stringify(c)]));
    return JSON.parse(a).every((c) => now.get(c.id) === JSON.stringify(c));
  }, antes);
  check('Mapa: Pôr mais coisas acrescenta sem mexer no que já estava', igual && (await nomes()).includes('Goiás'), JSON.stringify((await nomes()).slice(-4)));
  await foto('linha-do-tempo');
  await pageM.evaluate(() => window.__diretor.flushProjects());
  await appM.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Relatório do tutorial: Espelhar, o começo do contorno que se desenha e a perspectiva própria ----------
{
  const appR = await _electron.launch({
    executablePath: installed ?? electronPath,
    args: [...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'],
    env: { ...appEnv, DIRETOR_BRIDGE_FILE: join(out, 'relatorio-ponte.json'), DIRETOR_USER_DATA: join(out, 'relatorio-perfil'), DIRETOR_PROJECTS_DIR: join(out, 'relatorio-projetos'), DIRETOR_SEPARATE_FAKE: '1' },
  });
  const pageR = await appR.firstWindow();
  await appR.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1536, 820));
  await pageR.waitForFunction(() => !!window.__diretor);
  await pageR.evaluate(() => window.__diretor.createNew({ id: '16x9', label: 'x', hint: '', width: 1280, height: 720 }, 30));
  await pageR.waitForFunction(() => window.__diretor.projects.isOpen() && !window.__diretor.projects.isHome());
  const T = (id) => pageR.getByTestId(id);
  const ops = (list, label) => pageR.evaluate(([list, label]) => window.__diretor.session.dispatch(list, label).ok, [list, label]);
  const clipR = (id) => pageR.evaluate((id) => window.__diretor.session.project.clips.find((c) => c.id === id), id);
  /** Há azul do contorno perto de cada ponto (px do projeto, a partir do meio do quadro)? */
  const blueAt = async (pts) => {
    await pageR.evaluate(() => window.__diretor.playback.set({ time: 1, playing: false }));
    await pageR.waitForTimeout(500);
    return pageR.evaluate((pts) => {
      const c = document.querySelector('[data-testid=preview-canvas]');
      const t = document.createElement('canvas');
      t.width = c.width;
      t.height = c.height;
      const g = t.getContext('2d');
      g.drawImage(c, 0, 0);
      const k = c.width / 1280;
      return pts.map(([x, y]) => {
        const d = g.getImageData(Math.round((640 + x) * k) - 2, Math.round((360 + y) * k) - 2, 5, 5).data;
        for (let i = 0; i < d.length; i += 4) if (d[i] < 60 && d[i + 1] > 120 && d[i + 2] > 200) return true;
        return false;
      });
    }, pts);
  };
  // Um retângulo de 400x200 com 20% do contorno desenhado: do meio do lado de cima para a direita.
  await ops([{ op: 'addClip', clip: { kind: 'shape', id: 'ret', start: 0, duration: 4, shape: { type: 'rect', width: 400, height: 200, radius: 0, color: '#202020', stroke: '#00aaff', strokeWidth: 12, to: 20 } } }], 'forma');
  await pageR.evaluate(() => window.__diretor.session.setSelection({ clipIds: ['ret'] }));
  // Pontos: o lado de cima à direita, o de cima à esquerda, o lado esquerdo embaixo, o de baixo à esquerda.
  const spots = [[100, -100], [-100, -100], [-200, 50], [-150, 100]];
  const plain = await blueAt(spots);
  await T('flip-x').click();
  const flipped = await blueAt(spots);
  check('Espelhar: o botão vira a forma na horizontal, no lugar, e desligar volta', plain.join() === 'true,false,false,false' && flipped.join() === 'false,true,false,false' && (await clipR('ret')).flipX === true, JSON.stringify({ plain, flipped }));
  await T('flip-x').click();
  await T('draw-start-↙').click();
  const corner = await blueAt(spots);
  await T('draw-back').click();
  const back = await blueAt(spots);
  check(
    'Contorno que se desenha: começa no canto escolhido (sobe pelo lado esquerdo) e, ao contrário, anda pelo lado de baixo',
    corner.join() === 'false,false,true,false' && back.join() === 'false,false,false,true' && (await clipR('ret')).flipX === undefined,
    JSON.stringify({ corner, back, shape: (await clipR('ret')).shape }),
  );
  await pageR.screenshot({ path: join(out, 'relatorio-1-contorno.png') });
  // Perspectiva própria: a mesma forma 3D virada 55° no canto fica com a largura que tem no meio.
  const wide = async (own, x) => {
    await ops([{ op: 'updateClip', clipId: 'ret', set: { threeD: true, ownPerspective: own, shape: { to: 100, color: '#00aaff' } } }, { op: 'setProperty', clipId: 'ret', prop: 'rotY', value: 55 }, { op: 'setProperty', clipId: 'ret', prop: 'x', value: x }], 'perspectiva');
    await pageR.evaluate(() => window.__diretor.playback.set({ time: 1, playing: false }));
    await pageR.waitForTimeout(700);
    return pageR.evaluate(() => {
      const c = document.querySelector('[data-testid=preview-canvas]');
      const t = document.createElement('canvas');
      t.width = c.width;
      t.height = c.height;
      const g = t.getContext('2d');
      g.drawImage(c, 0, 0);
      const d = g.getImageData(0, Math.round(c.height / 2), c.width, 1).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 60 && d[i + 1] > 120 && d[i + 2] > 200) n++;
      return Math.round((n * 1280) / c.width);
    });
  };
  const [mid, far, farOwn] = [await wide(false, 0), await wide(false, 380), await wide(true, 380)];
  check('Perspectiva própria: virada no canto, a camada 3D fica com a largura que tem no meio do quadro', mid > 100 && Math.abs(mid - far) > 20 && Math.abs(mid - farOwn) <= 4, JSON.stringify({ mid, far, farOwn }));
  await pageR.screenshot({ path: join(out, 'relatorio-2-perspectiva.png') });
  // Exportação mais leve: o grupo que só tem uma máscara de borda dura é desenhado direto no quadro, e a sombra de uma
  // forma parada é reaproveitada. A imagem tem de sair igual à do caminho antigo (no grupo, a menos da linha da borda).
  const light = await pageR.evaluate(async () => {
    const d = window.__diretor;
    const r = d.session.dispatch(
      [
        { op: 'addClip', clip: { kind: 'shape', id: 'lv_bg', start: 0, duration: 4, shape: { type: 'rect', width: 1280, height: 720, color: '#c0c8d8' } } },
        { op: 'addClip', clip: { kind: 'shape', id: 'lv_a', start: 0, duration: 4, shape: { type: 'rect', width: 500, height: 420, radius: 40, color: '#102040' }, shadow: { color: '#000000', x: 0, y: 40, blur: 90, spread: 0, power: 70 } } },
        { op: 'addClip', clip: { kind: 'shape', id: 'lv_b', start: 0, duration: 4, shape: { type: 'ellipse', width: 300, height: 300, color: '#ff5030' } } },
        { op: 'setProperty', clipId: 'lv_b', prop: 'x', value: 260 },
        { op: 'addClip', clip: { kind: 'title', id: 'lv_t', text: 'DENTRO', start: 0, duration: 4, style: { fontSize: 150 } } },
        { op: 'group', clipIds: ['lv_b', 'lv_t'], id: 'lv_g' },
        { op: 'setMask', clipId: 'lv_g', template: 'rect', set: { maskW: 40, maskH: 50, maskRadius: 12, maskFeather: 0 } },
        { op: 'setProperty', clipId: 'lv_g', prop: 'rotZ', value: 9 },
        { op: 'setKeyframe', clipId: 'lv_a', prop: 'x', t: 2, v: 0 },
        { op: 'setKeyframe', clipId: 'lv_a', prop: 'x', t: 3, v: -300 },
      ],
      'leve',
    );
    if (!r.ok) return { ok: false, message: r.message };
    const pixels = async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const g = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data;
    };
    const shot = async (t, on) => {
      d.playback.set({ time: t, playing: false });
      await new Promise((ok) => setTimeout(ok, 300));
      d.groupClipping.enabled = d.shadowKeeping.enabled = on;
      try {
        let url = null;
        // Três vezes: a sombra é guardada na 2ª vez seguida e usada na 3ª.
        for (let i = 0; i < 3; i++) url = d.colorActions.frame(1);
        return await pixels(url);
      } finally {
        d.groupClipping.enabled = d.shadowKeeping.enabled = true;
      }
    };
    const [g0, s0] = [d.groupClipping.hits, d.shadowKeeping.hits];
    const out = { ok: true, edge: 0, moved: 0 };
    for (const t of [1, 2.5, 3.5]) {
      const [a, b] = [await shot(t, true), await shot(t, false)];
      let edge = 0;
      for (let i = 0; i < a.length; i += 4) {
        const e = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
        if (e > 2) edge++;
      }
      out.edge = Math.max(out.edge, edge);
    }
    // A sombra anda com a forma: o quadro de 3,5 s não é o de 1 s.
    const [x, y] = [await shot(1, true), await shot(3.5, true)];
    for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) > 30) out.moved++;
    out.groups = d.groupClipping.hits - g0;
    out.shadows = d.shadowKeeping.hits - s0;
    d.session.dispatch(['lv_bg', 'lv_a', 'lv_g'].map((clipId) => ({ op: 'removeClip', clipId })), 'limpa');
    return out;
  });
  check('Exportação mais leve: grupo com máscara dura direto no quadro e sombra parada guardada dão a mesma imagem', light.ok && light.groups > 0 && light.shadows > 0 && light.edge < 1500 && light.moved > 2000, JSON.stringify(light));
  // A placa ocupada demais para o Quick Sync: a exportação para no meio, recomeça com o codificador no processador e
  // o vídeo sai inteiro (aqui a troca é forçada no quadro 20; no computador de verdade, ela olha a espera pela placa).
  const mp4Swap = join(out, 'relatorio-troca.mp4');
  await ops([{ op: 'addClip', clip: { kind: 'shape', id: 'tr_fundo', start: 0, duration: 3, shape: { type: 'rect', width: 1280, height: 720, color: '#204060' } } }], 'troca');
  const swap = await pageR.evaluate(async (p) => {
    const d = window.__diretor;
    d.gpuBusyCheck.test = 20;
    try {
      return await d.exportProject(d.session.project, { outPath: p });
    } finally {
      d.gpuBusyCheck.test = null;
    }
  }, mp4Swap);
  await pageR.waitForTimeout(500);
  const swapLine = (() => {
    try {
      return JSON.parse(readFileSync(join(out, 'relatorio-perfil', 'exportacao.log'), 'utf8').trim().split('\n').at(-1).replace(/^\S+ /, ''));
    } catch {
      return null;
    }
  })();
  check(
    'Placa ocupada: a exportação recomeça com o codificador no processador e o vídeo sai inteiro',
    swap?.ok === true && swap.encoder === 'x264' && existsSync(mp4Swap) && readFileSync(mp4Swap).length > 2000 && swapLine?.trocouCodificador?.frames === 20 && swapLine.ok === true,
    JSON.stringify({ swap, troca: swapLine?.trocouCodificador, ok: swapLine?.ok }),
  );
  // Caixa do texto e Virar outra camada, pela tela: a caixa acompanha as letras, e a forma encaixa na outra e troca.
  await ops([
    { op: 'addClip', clip: { kind: 'shape', id: 'vc_de', name: 'Cartão', start: 0, duration: 4, shape: { type: 'rect', width: 200, height: 200, radius: 0, color: '#ff0000' } } },
    { op: 'setProperty', clipId: 'vc_de', prop: 'x', value: -400 },
    { op: 'addClip', clip: { kind: 'shape', id: 'vc_para', name: 'Moldura', start: 0, duration: 4, shape: { type: 'rect', width: 300, height: 160, radius: 30, color: '#0000ff' } } },
    { op: 'setProperty', clipId: 'vc_para', prop: 'x', value: 300 }, { op: 'setProperty', clipId: 'vc_para', prop: 'rotZ', value: 10 },
    { op: 'addClip', clip: { kind: 'title', id: 'vc_txt', text: 'Quanto custa viajar para a Europa?', start: 0, duration: 4, style: { fontSize: 40 }, textFx: { in: { effect: 'typewriter', duration: 2 } } } },
  ], 'caixa e encaixe');
  const pickClip = async (id) => {
    await pageR.evaluate((id) => { window.__diretor.session.setSelection({ clipIds: [id] }); window.__diretor.playback.set({ time: 1, playing: false }); }, id);
    await pageR.waitForTimeout(200);
  };
  await pickClip('vc_txt');
  await pageR.locator('[data-testid=box-fill]').click();
  await pageR.locator('[data-testid=box-maxWidth]').fill('420');
  await pageR.locator('[data-testid=box-maxWidth]').press('Enter');
  await pageR.locator('[data-testid=box-typing]').click();
  await pageR.locator('[data-testid=box-tail-left-bottom]').click();
  await pickClip('vc_de');
  await pageR.locator('[data-testid=match-pick]').click();
  await pageR.locator('[data-testid=match-list]').selectOption('vc_para');
  await pageR.waitForTimeout(300);
  const made = await pageR.evaluate(() => {
    const p = window.__diretor.session.project;
    const c = (id) => p.clips.find((x) => x.id === id);
    const last = (prop) => c('vc_de').props[prop]?.keyframes.at(-1)?.v;
    return { box: c('vc_txt').style.box, x: last('x'), rotZ: last('rotZ'), w: last('shapeWidth'), h: last('shapeHeight'), off: last('opacity'), on: c('vc_para').props.opacity.keyframes.at(-1)?.v };
  });
  check('Caixa do texto pela tela: largura máxima, rabicho e acompanhar a digitação', made.box?.maxWidth === 420 && made.box.typing === true && made.box.tail?.side === 'left', JSON.stringify(made.box));
  check('Virar outra camada pela tela: lugar, giro e tamanho da outra, e a troca no fim', Math.abs(made.x - 300) < 1 && Math.abs(made.rotZ - 10) < 0.1 && Math.abs(made.w - 300) < 1 && Math.abs(made.h - 160) < 1 && made.off === 0 && made.on === 1, JSON.stringify(made));
  await ops(['vc_txt', 'vc_de', 'vc_para'].map((clipId) => ({ op: 'removeClip', clipId })), 'limpa');
  // Digitando completo, Teclado e Conversa, pela tela.
  await ops([{ op: 'addClip', clip: { kind: 'title', id: 'dg_txt', text: 'Oi, tudo bem?', start: 0, duration: 4, style: { fontSize: 60 }, textFx: { in: { effect: 'typewriter', duration: 2 } } } }], 'digitando');
  await pickClip('dg_txt');
  await pageR.locator('[data-testid=typing-wait]').fill('0.5');
  await pageR.locator('[data-testid=typing-wait]').press('Enter');
  await pageR.locator('[data-testid=typing-rhythm-human]').click();
  await openAdd('pecas', pageR);
  await pageR.locator('[data-testid=shape-teclado]').click();
  await pageR.waitForTimeout(300);
  const keyboardId = await pageR.evaluate(() => window.__diretor.session.project.clips.find((c) => c.shape?.keyboard)?.id);
  await pickClip(keyboardId);
  await pageR.locator('[data-testid=keyboard-from]').selectOption('dg_txt');
  await pageR.waitForTimeout(200);
  const typed = { fx: (await clipR('dg_txt')).textFx.in, from: (await clipR(keyboardId)).shape.keyboard.from };
  check('Digitando e Teclado pela tela: espera, ritmo de gente e o teclado ligado ao texto', typed.fx.wait === 0.5 && typed.fx.rhythm === 'human' && typed.from === 'dg_txt', JSON.stringify(typed));
  await openAdd('pecas', pageR);
  await pageR.locator('[data-testid=shape-conversa]').click();
  await pageR.waitForTimeout(400);
  const chatNow = () =>
    pageR.evaluate(() => {
      const p = window.__diretor.session.project;
      const c = p.clips.find((x) => x.group?.chat);
      const y = (m) => p.clips.find((x) => x.id === `${c.id}_msg_${m.id}_balao`)?.props.y.value;
      return { texts: c.group.chat.messages.map((m) => m.text), look: c.group.chat.look, y: c.group.chat.messages.map(y) };
    });
  const chat0 = await chatNow();
  await pageR.locator('[data-testid=chat-text-1]').fill('Oi! Quanto custa viajar pra Europa com a família toda no mês de julho?');
  await pageR.locator('[data-testid=chat-text-1]').press('Tab');
  await pageR.locator('[data-testid=chat-add]').click();
  await pageR.locator('[data-testid=chat-look-blue]').click();
  await pageR.waitForTimeout(300);
  const chat1 = await chatNow();
  check('Conversa pela tela: texto trocado empurra o balão de baixo, mensagem nova e cor', chat1.texts.length === 3 && chat1.texts[0].includes('julho') && chat1.y[1] > chat0.y[1] + 5 && chat1.look === 'blue', JSON.stringify({ chat0, chat1 }));
  await pageR.evaluate((ids) => { const d = window.__diretor; const c = d.session.project.clips.find((x) => x.group?.chat); d.session.dispatch([...ids, c.id].map((clipId) => ({ op: 'removeClip', clipId })), 'limpa'); }, ['dg_txt', keyboardId]);
  // Separar do fundo, pela tela: as duas camadas, o texto entre elas, o pincel e a foto trocada (com o recorte de teste, sem baixar a IA).
  const [photoA, photoB] = [join(out, 'separar-a.png'), join(out, 'separar-b.png')];
  for (const [file, x] of [[photoA, 120], [photoB, 300]]) execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x5080d0:s=640x360', '-vf', `drawbox=x=${x}:y=100:w=160:h=260:color=0xe0a020:t=fill`, '-frames:v', '1', file]);
  await pageR.evaluate((f) => window.__diretor.importPaths([f], { timeline: 'never' }), photoA);
  const photoId = await pageR.evaluate(() => window.__diretor.session.project.media.find((m) => m.path.includes('separar-a'))?.id);
  await ops([{ op: 'addClip', clip: { kind: 'image', id: 'sep', mediaId: photoId, start: 0, duration: 4 } }], 'foto');
  await pickClip('sep');
  const cutDone = () => pageR.waitForFunction(() => document.querySelector('[data-testid=separate-object]') && !document.querySelector('[data-testid=separate-busy]'), null, { timeout: 30000 }).then(() => true, () => false);
  const cutNow = () =>
    pageR.evaluate(() => {
      const p = window.__diretor.session.project;
      return p.clips.flatMap((c) => {
        const cut = c.kind === 'image' && p.media.find((m) => m.id === c.mediaId)?.cut;
        return cut ? [{ id: c.id, part: cut.part, cut: cut.id, src: cut.src, strokes: cut.spec.strokes.length, level: c.level ?? 0 }] : [];
      });
    });
  await pageR.locator('[data-testid=separate-open]').click();
  const cutOk = await cutDone();
  await pageR.locator('[data-testid=separate-tool-brush]').click();
  await pageR.locator('[data-testid=separate-is-back]').click();
  const photoBox = await pageR.locator('[data-testid=separate-photo]').boundingBox();
  await pageR.mouse.move(photoBox.x + photoBox.width * 0.25, photoBox.y + photoBox.height * 0.9);
  await pageR.mouse.down();
  await pageR.mouse.move(photoBox.x + photoBox.width * 0.35, photoBox.y + photoBox.height * 0.9, { steps: 4 });
  await pageR.mouse.up();
  await pageR.waitForTimeout(600);
  await cutDone();
  await pageR.locator('[data-testid=separate-text]').fill('PARIS');
  await pageR.locator('[data-testid=separate-save]').click();
  await pageR.waitForFunction(() => !document.querySelector('[data-testid=separate-dialog]'), null, { timeout: 10000 }).catch(() => undefined);
  const cut0 = await cutNow();
  const behind = await pageR.evaluate(() => window.__diretor.session.project.clips.find((c) => c.kind === 'title' && c.text === 'PARIS'));
  check(
    'Separar do fundo pela tela: fundo, texto e objeto nesta ordem, com o pincel guardado',
    cutOk && cut0.length === 2 && cut0.every((c) => c.strokes === 1) && !!behind && cut0.find((c) => c.part === 'object').level > (behind.level ?? 0) && (behind.level ?? 0) >= cut0.find((c) => c.part === 'back').level,
    JSON.stringify({ cutOk, cut0, texto: behind?.level }),
  );
  // A foto aponta para outro arquivo: o recorte avisa e se refaz com os mesmos ajustes.
  await ops([{ op: 'relinkMedia', mediaId: photoId, file: { path: photoB, name: 'separar-b.png', duration: 0, width: 640, height: 360 } }], 'troca');
  await pickClip('sep');
  await pageR.locator('[data-testid=separate-redo]').click();
  const redone = await pageR.waitForFunction(() => window.__diretor.session.project.media.some((m) => m.cut?.src.includes('separar-b')), null, { timeout: 30000 }).then(() => true, () => false);
  const cut1 = await cutNow();
  check('Separar do fundo: a foto trocada refaz o recorte nas mesmas camadas', redone && cut1.length === 2 && cut1.every((c, i) => c.id === cut0[i].id && c.src.includes('separar-b') && c.strokes === 1), JSON.stringify({ redone, cut1 }));
  await ops([...cut1.map((c) => c.id), behind?.id].filter(Boolean).map((clipId) => ({ op: 'removeClip', clipId })), 'limpa');
  // Ajustar ao espaço e a voz em arquivo, pela tela.
  await ops([{ op: 'addClip', clip: { kind: 'title', id: 'fit_t', text: 'ROMA', start: 0, duration: 3, style: { fontFamily: 'Bebas Neue' } } }], 'nome');
  await pickClip('fit_t');
  await pageR.locator('[data-testid=fit-on]').click();
  await pageR.locator('[data-testid=fit-h]').fill('300');
  await pageR.locator('[data-testid=fit-h]').press('Enter');
  const inkOf = () =>
    pageR.evaluate(() => {
      const c = window.__diretor.session.project.clips.find((x) => x.id === 'fit_t');
      const g = new OffscreenCanvas(8, 8).getContext('2d');
      g.font = `400 ${c.style.fontSize}px "Bebas Neue"`;
      const m = g.measureText(c.text);
      return { w: Math.round(m.actualBoundingBoxLeft + m.actualBoundingBoxRight), h: Math.round(g.measureText('H').actualBoundingBoxAscent * c.props.stretchY.value) };
    });
  const ink0 = await inkOf();
  await ops([{ op: 'updateClip', clipId: 'fit_t', set: { text: 'SANTORINI' } }], 'texto');
  const ink1 = await inkOf();
  check('Ajustar ao espaço pela tela: trocar o texto mantém a largura e a altura', [ink0, ink1].every((i) => Math.abs(i.w - 1280 * 0.9) <= 6 && Math.abs(i.h - 300) <= 3), JSON.stringify({ ink0, ink1 }));
  await ops([{ op: 'removeClip', clipId: 'fit_t' }], 'limpa');
  const voices = [['fala-um', 1.5], ['fala-dois', 2.3], ['trilha', 8]].map(([name, d]) => {
    const file = join(out, `${name}.wav`);
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=300:duration=${d}`, file]);
    return file;
  });
  await pageR.evaluate((f) => window.__diretor.importPaths(f, { timeline: 'never' }), voices);
  await pageR.locator('[data-testid=tab-media]').click();
  await pageR.evaluate(() => window.__diretor.playback.set({ time: 1, playing: false }));
  await pageR.locator('[data-testid=media-music]').filter({ hasText: 'fala-um' }).locator('[data-testid=media-more]').click();
  await pageR.locator('[data-testid=media-menu-put-voice]').click();
  await ops([{ op: 'addClip', clip: { kind: 'title', id: 'voz_t', text: 'Depois', start: 3, duration: 1 } }], 'depois');
  const voiceNow = () =>
    pageR.evaluate(() => {
      const p = window.__diretor.session.project;
      const c = p.clips.find((x) => x.kind === 'audio' && p.media.find((m) => m.id === x.mediaId)?.name.startsWith('fala'));
      return { id: c.id, lane: p.tracks.find((t) => t.id === c.trackId).kind, start: c.start, duration: c.duration, next: p.clips.find((x) => x.id === 'voz_t').start };
    });
  const voice0 = await voiceNow();
  await pickClip(voice0.id);
  await pageR.locator('[data-testid=tab-props]').click();
  await pageR.locator('[data-testid=swap-media]').selectOption({ label: 'fala-dois.wav' });
  await pageR.locator('[data-testid=swap-sound-push]').click();
  await pageR.waitForTimeout(200);
  const voice1 = await voiceNow();
  await pageR.locator('[data-testid=sound-lane-sounds]').click();
  const voice2 = await voiceNow();
  check(
    'Voz em arquivo pela tela: entra na faixa de voz, a troca empurra o que vem depois e muda de faixa',
    voice0.lane === 'voice' && voice0.start === 1 && voice1.start === 1 && Math.abs(voice1.duration - 2.3) < 0.02 && Math.abs(voice1.next - 3.8) < 0.02 && voice2.lane === 'sounds',
    JSON.stringify({ voice0, voice1, voice2 }),
  );
  await ops([{ op: 'removeClip', clipId: voice0.id }, { op: 'removeClip', clipId: 'voz_t' }], 'limpa');
  await pageR.evaluate(() => window.__diretor.flushProjects());
  await appR.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

// ---------- Exportar com a janela minimizada, cancelar no preparo e o quadro do corte ----------
{
  const color = (name, args) => {
    const file = join(out, name);
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', ...args, file]);
    return file;
  };
  const still = (name, c) => color(name, ['-f', 'lavfi', '-i', `color=c=${c}:size=2400x1600`, '-frames:v', '1']);
  const mpeg = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
  const env = { ...appEnv, DIRETOR_BRIDGE_FILE: join(out, 'janela-ponte.json'), DIRETOR_USER_DATA: join(out, 'janela-perfil'), DIRETOR_PROJECTS_DIR: join(out, 'janela-projetos') };
  const until = async (cond, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await cond()) return true;
    return false;
  };
  /**
   * Abre o Diretor sem o Playwright: ele faz a página achar que está sempre na tela, e aqui ela precisa saber que foi
   * minimizada. `page.evaluate` e `win` (um método da janela) falam direto com os dois processos.
   */
  const abrir = async () => {
    const args = ['--inspect=0', '--remote-debugging-port=0', ...(installed ? [] : ['dist/main/main.cjs']), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu', '--enable-unsafe-swiftshader'];
    const proc = spawn(installed ?? electronPath, args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    proc.stderr.on('data', (d) => (said += d));
    const address = async (re) => {
      if (!(await until(() => re.test(said), 30_000))) throw new Error(`O Diretor não abriu: ${said.slice(-300)}`);
      return re.exec(said)[1];
    };
    const connect = async (url) => {
      const ws = new WebSocket(url);
      await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = () => no(new Error(`sem conexão com ${url}`)))));
      let n = 0;
      const waiting = new Map();
      ws.onmessage = (m) => {
        const x = JSON.parse(m.data);
        waiting.get(x.id)?.(x);
        waiting.delete(x.id);
      };
      return async (expression) => {
        const id = ++n;
        const answer = new Promise((r) => waiting.set(id, r));
        ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true } }));
        const { result, error } = await answer;
        if (error || result.exceptionDetails) throw new Error(error?.message ?? result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
        return result.result.value;
      };
    };
    const main = await connect(await address(/Debugger listening on (ws:\S+)/));
    const port = /:(\d+)\//.exec(await address(/DevTools listening on (ws:\S+)/))[1];
    let target;
    await until(async () => (target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page')), 30_000);
    const run = await connect(target.webSocketDebuggerUrl);
    const page = {
      evaluate: (fn, arg) => run(`(${fn})(${JSON.stringify(arg) ?? ''})`),
      waitForTimeout: (ms) => new Promise((r) => setTimeout(r, ms)),
    };
    await until(() => page.evaluate(() => !!window.__diretor), 30_000);
    const win = (method) => main(`(() => { const r = require('electron').BrowserWindow.getAllWindows()[0].${method}(); return typeof r === 'boolean' ? r : null; })()`);
    const close = async () => {
      const gone = new Promise((r) => proc.once('exit', r));
      await main("setTimeout(() => require('electron').app.quit(), 0) && null");
      const timer = setTimeout(() => proc.kill('SIGKILL'), 10_000);
      await gone;
      clearTimeout(timer);
    };
    return [{ win, close }, page];
  };
  /** Um projeto salvo na pasta do teste. `change` mexe no arquivo como ele está gravado. */
  const salvar = async (p, fps, ops, change) => {
    await p.evaluate((fps) => window.__diretor.createNew({ id: '16x9', label: 'x', hint: '', width: 640, height: 360 }, fps), fps);
    await until(() => p.evaluate(() => window.__diretor.projects.isOpen() && !window.__diretor.projects.isHome()), 15_000);
    const r = await p.evaluate((list) => window.__diretor.session.dispatch(list, 'teste'), ops);
    if (!r.ok) throw new Error(JSON.stringify(r));
    await p.evaluate(() => window.__diretor.flushProjects());
    const file = await p.evaluate(() => window.__diretor.session.filePath);
    if (change) {
      // O arquivo muda com o projeto fechado (na tela Projetos), como o de uma versão antiga.
      await p.evaluate(() => window.__diretor.showProjects());
      const data = JSON.parse(readFileSync(file, 'utf8'));
      change(data.project ?? data);
      writeFileSync(file, JSON.stringify(data));
    }
    return file;
  };
  const media = (id, path, more) => ({ op: 'addMedia', media: { id, path, name: basename(path), duration: 6, width: 1280, height: 720, hasAudio: false, ...more } });
  const foto = (id, path) => media(id, path, { duration: 0, width: 2400, height: 1600, still: true });
  const camada = (id, mediaId, start, duration) => ({ op: 'addClip', clip: { kind: 'image', id, mediaId, start, duration } });
  const a1 = still('janela-a.png', '0xff00ff');
  const b1 = still('janela-b.png', '0xff00ff');
  const hd = color('janela-hd.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=4', ...mpeg]);

  let [appJ, pageJ] = await abrir();
  const comFotos = await salvar(pageJ, 30, [media('v', src), foto('f', a1), { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'v', start: 0, duration: 4, in: 0 } }, camada('f1', 'f', 0, 4)]);
  const pesado = await salvar(pageJ, 30, [
    media('v', hd, { duration: 4, width: 1920, height: 1080 }),
    foto('f', b1),
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'v', start: 0, duration: 4, in: 0 } },
    { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'v', start: 0, duration: 4, in: 0, row: 1 } },
    camada('f1', 'f', 0, 4),
  ]);
  await appJ.close();

  /** Minimiza a janela (no Linux do contêiner não há quem minimize: ela é escondida, e para a página dá no mesmo). */
  const esconder = () => appJ.win(process.platform === 'win32' ? 'minimize' : 'hide');
  let decodeReal = '';
  const sair = async () => {
    // Recém-aberto, o Diretor ainda vai mostrar a janela: só depois disso ela pode sair da tela.
    await until(() => appJ.win('isVisible'), 15_000);
    await esconder();
    const fora = await until(() => pageJ.evaluate(() => document.hidden), 5_000);
    // Escondido, o Chromium pode não responder ao decode() (o do Linux responde; o registro diz o deste computador):
    // daqui em diante, ninguém pode contar com ele.
    decodeReal ||= await pageJ.evaluate(async (path) => {
      const img = new Image();
      const opened = new Promise((r) => (img.onload = img.onerror = r));
      img.src = `media://local/${encodeURIComponent(path)}`;
      await opened;
      return Promise.race([img.decode().then(() => 'respondeu', String), new Promise((r) => setTimeout(() => r('não respondeu em 3 s'), 3000))]);
    }, b1);
    await pageJ.evaluate(() => void (HTMLImageElement.prototype.decode = () => new Promise(() => undefined)));
    return fora;
  };
  const voltar = async () => {
    await appJ.win('restore');
    await appJ.win('show');
  };
  /** Põe o projeto aberto na fila da exportação, como a tela Exportar. Devolve o número do item. */
  const naFila = (file) =>
    pageJ.evaluate((outPath) => {
      const d = window.__diretor;
      const output = { width: 640, height: 360, fps: d.session.project.settings.fps, videoBitrate: 2_000_000, audioBitrate: 128_000, quickSync: false, volume: 'original' };
      return d.exportQueue.add({ label: 'x', outPath, project: d.session.project, output, estimate: { seconds: 1, bytes: 1 } }).id;
    }, file);
  const item = (id) =>
    pageJ.evaluate((id) => {
      const x = window.__diretor.exportQueue.items().find((it) => it.id === id);
      return { state: x.state, phase: x.phase ?? null, frame: x.frame, total: x.total, error: x.result?.error ?? null };
    }, id);
  const acabou = async (id, ms = 90_000) => {
    const t = Date.now();
    await until(async () => ['done', 'failed', 'cancelled'].includes((await item(id)).state), ms);
    return { ...(await item(id)), s: Math.round((Date.now() - t) / 100) / 10 };
  };
  /** A cor média de cada quadro de um pedaço do vídeo exportado. */
  const cores = (file, crop = 'iw:ih') => {
    const raw = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', file, '-vf', `crop=${crop},scale=1:1:flags=area`, '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
    return Array.from({ length: raw.length / 3 }, (_, i) => [raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]]);
  };
  const perto = (c, [r, g, b]) => Math.abs(c[0] - r) < 40 && Math.abs(c[1] - g) < 40 && Math.abs(c[2] - b) < 40;
  /** O vídeo saiu inteiro e com a imagem em todos os quadros. */
  const inteiro = (file) => {
    if (!existsSync(file)) return 'sem arquivo';
    const c = cores(file, '40:40');
    return c.length === 120 && c.every((x) => perto(x, [255, 0, 255])) ? 'ok' : `${c.length} quadros, ${c.filter((x) => perto(x, [255, 0, 255])).length} com a imagem`;
  };

  // 1) Minimizado logo ao abrir, antes de a imagem carregar.
  [appJ, pageJ] = await abrir();
  const fora1 = await sair();
  await pageJ.evaluate((f) => window.__diretor.openProject(f), comFotos);
  const out1 = join(out, 'janela-1.mp4');
  const r1 = await acabou(await naFila(out1));
  check('exportar com a janela minimizada antes de as imagens carregarem: termina', fora1 && r1.state === 'done' && inteiro(out1) === 'ok', JSON.stringify({ fora1, decodeReal, ...r1, video: inteiro(out1) }));
  if (r1.state === 'running') await appJ.close().then(async () => ([appJ, pageJ] = await abrir()));

  // 2) Minimizado no meio da exportação.
  await voltar();
  await pageJ.evaluate((f) => window.__diretor.openProject(f), comFotos);
  const out2 = join(out, 'janela-2.mp4');
  const id2 = await naFila(out2);
  await until(async () => (await item(id2)).frame >= 5, 60_000);
  await esconder();
  const meio = await item(id2);
  const r2 = await acabou(id2);
  check('minimizar no meio da exportação: termina', meio.state === 'running' && meio.frame < meio.total && r2.state === 'done' && inteiro(out2) === 'ok', JSON.stringify({ aoMinimizar: `${meio.frame}/${meio.total}`, ...r2, video: inteiro(out2) }));

  // 3) Exportar com um trecho pesado sendo preparado e a janela minimizada.
  await voltar();
  await appJ.close();
  [appJ, pageJ] = await abrir();
  await pageJ.evaluate(() => window.__diretor.proxies.setEnabled(false));
  const fora3 = await sair();
  await pageJ.evaluate((f) => window.__diretor.openProject(f), pesado);
  const preparando = await until(() => pageJ.evaluate(() => !!window.__diretor.renderCache.rendering()), 45_000);
  const out3 = join(out, 'janela-3.mp4');
  const r3 = await acabou(await naFila(out3));
  check('exportar com um trecho pesado sendo preparado e a janela minimizada: termina', fora3 && preparando && r3.state === 'done' && inteiro(out3) === 'ok', JSON.stringify({ fora3, preparando, ...r3, video: inteiro(out3) }));
  if (r3.state === 'running') await appJ.close().then(async () => ([appJ, pageJ] = await abrir()));
  await pageJ.evaluate(() => window.__diretor.renderCache.setAuto(false));

  // 4) Cancelar com o preparo preso (uma imagem que nunca responde), e a exportação seguinte.
  await voltar();
  await pageJ.evaluate((f) => window.__diretor.openProject(f), comFotos);
  const prender = (on) =>
    pageJ.evaluate((on) => {
      const pool = window.__diretor.imagePool;
      if (!on) return void delete pool.ready;
      pool.ready = (p, _abort, onFile) => (onFile?.(p.media.find((m) => m.still).path), new Promise(() => undefined));
    }, on);
  await prender(true);
  const out4 = join(out, 'janela-4.mp4');
  const id4 = await naFila(out4);
  await pageJ.waitForTimeout(1500);
  const preso = await item(id4);
  await pageJ.evaluate((id) => window.__diretor.exportQueue.cancel(id), id4);
  const r4 = await acabou(id4, 10_000);
  await prender(false);
  const out5 = join(out, 'janela-5.mp4');
  const r5 = r4.state === 'cancelled' ? await acabou(await naFila(out5)) : null;
  check(
    'cancelar durante o preparo: para em poucos segundos, e a exportação seguinte funciona',
    preso.phase === 'checking' && r4.state === 'cancelled' && r4.s < 3 && !existsSync(out4) && r5?.state === 'done' && inteiro(out5) === 'ok',
    JSON.stringify({ preso, cancelar: r4, seguinte: r5 }),
  );

  // 5) 60 s sem avançar (o relógio da página anda 15× mais rápido): para, diz onde parou e anota no registro.
  if (r4.state === 'cancelled') {
    await prender(true);
    await pageJ.evaluate(() => {
      const real = performance.now.bind(performance);
      window.__relogio = real;
      performance.now = () => real() * 15;
    });
    const r6 = await acabou(await naFila(out4), 30_000);
    await pageJ.evaluate(() => void (performance.now = window.__relogio));
    await prender(false);
    const log = join(env.DIRETOR_USER_DATA, 'exportacao.log');
    const linha = existsSync(log) ? (readFileSync(log, 'utf8').trim().split('\n').pop() ?? '') : '';
    check(
      'preparo parado por 60 s: a exportação para e diz a etapa e o arquivo, também no exportacao.log',
      r6.state === 'failed' && /60 segundos sem avançar na etapa “abrir as imagens”, no arquivo “janela-a\.png”/.test(r6.error ?? '') && /"parouEm":"abrir as imagens"/.test(linha) && /janela-a\.png/.test(linha),
      JSON.stringify({ ...r6, linha }),
    );
  }

  // O corte em 355,366667 s num projeto de 60 fps: o quadro do corte já é do clipe novo, e do ponto em que ele começa
  // (o arquivo dele tem 1 s vermelho antes). O segundo projeto é como os de antes gravavam: 1 ms de vão no corte.
  const longo = color('corte-longo.mp4', ['-f', 'lavfi', '-i', 'color=c=0x0000ff:size=160x90:rate=60:duration=360', ...mpeg]);
  const novo = color('corte-novo.mp4', ['-f', 'lavfi', '-i', 'color=c=0xff0000:size=160x90:rate=60:duration=1', '-f', 'lavfi', '-i', 'color=c=0x00ff00:size=160x90:rate=60:duration=4', '-filter_complex', '[0][1]concat', ...mpeg]);
  for (const [nome, fim, comeco] of [['encostados', 355.367, 355.367], ['com 1 ms de vão, de uma versão antiga', 355.366, 355.367]]) {
    const file = await salvar(
      pageJ,
      60,
      [
        media('a', longo, { duration: 360, width: 160, height: 90 }),
        media('b', novo, { duration: 5, width: 160, height: 90 }),
        { op: 'addClip', clip: { kind: 'video', id: 'ca', mediaId: 'a', start: 0, duration: 355, in: 0 } },
        { op: 'addClip', clip: { kind: 'video', id: 'cb', mediaId: 'b', start: 355.5, duration: 3, in: 1 } },
      ],
      (p) => {
        for (const c of p.clips) {
          if (c.id === 'ca') c.duration = fim;
          if (c.id === 'cb') c.start = comeco;
        }
      },
    );
    await pageJ.evaluate((f) => window.__diretor.openProject(f), file);
    const outC = join(out, 'corte-60.mp4');
    const r = await pageJ.evaluate((outPath) => {
      const d = window.__diretor;
      const p = d.session.project;
      // Só o trecho 355,2 a 355,6 s, como o Exportar o trecho: a imagem sai do projeto inteiro.
      const cut = { ...p, clips: p.clips.filter((c) => c.id === 'ca').map((c) => ({ ...c, duration: 0.4 })) };
      return d.exportProject(cut, { outPath, look: { project: p, start: 355.2 } });
    }, outC);
    const c = r.ok ? cores(outC) : [];
    const letras = c.map((x) => (perto(x, [0, 0, 255]) ? 'A' : perto(x, [0, 255, 0]) ? 'N' : perto(x, [255, 0, 0]) ? 'v' : '-')).join('');
    check(`corte em 355,366667 s a 60 fps (${nome}): o quadro do corte mostra o clipe novo`, letras === 'A'.repeat(10) + 'N'.repeat(14), JSON.stringify({ letras, error: r.error }));
  }
  await appJ.close();
  writeFileSync(join(out, 'resultado.json'), JSON.stringify(results, null, 2));
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} verificações passaram.${skipped.length ? ` ${skipped.length} pulada(s) neste sistema: ${skipped.join('; ')}.` : ''}`);
process.exit(failed.length ? 1 : 0);

