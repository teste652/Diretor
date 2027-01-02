// Atualização automática do app instalado (electron-updater).
//
// O endereço das versões vem do app-update.yml que o electron-builder coloca no instalador
// (campo "publish" do package.json). O CI publica lá o instalador novo e o latest.yml, que
// diz qual é a versão mais nova.
//
// Quando procura: ao abrir, a cada 10 minutos, quando a pessoa volta para a janela depois de uns
// minutos e quando ela clica em "Procurar atualização" (tela Projetos e editor). A versão nova baixa
// sozinha; pronta, quem decide é a interface (src/renderer/appUpdate.ts, regras em src/shared/update.ts):
// - na tela Projetos, ou com o projeto aberto e nada mexido: reinicia sozinho, com contagem e "Agora não";
// - no meio de uma edição: pergunta, como sempre; com "Depois", ela instala quando o Diretor ficar um
//   tempo sem uso (com nada em andamento), ao voltar para a tela Projetos, ou ao fechar o Diretor.
// Antes de reiniciar, grava onde a pessoa estava (atualizacao-reabrir.json): o Diretor abre de novo
// no mesmo projeto, na mesma tela e no mesmo ponto.
//
// Variáveis de ambiente (testes):
// - DIRETOR_SEM_ATUALIZAR=1: não procura versão nova.
// - DIRETOR_ATUALIZACAO_URL=<endereço>: procura nesse endereço em vez do app-update.yml.
// - DIRETOR_ATUALIZAR_SEM_PERGUNTAR=1: com a versão nova baixada, reinicia sem perguntar, em qualquer tela.
// - DIRETOR_OCIOSO_MS=<ms>: tempo sem uso para instalar sozinho (padrão: 10 minutos).
import { app, type BrowserWindow, dialog, ipcMain } from 'electron';
import { autoUpdater } from 'electron-updater';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type UpdateMarker, type UpdateSpot, type UpdateStart, type UpdateState, readMarker, updateErrorText } from '../shared/update';

/** Procura de tempos em tempos com o Diretor aberto (baixa só um arquivo de 300 bytes, fora do limite da API do GitHub). */
const INTERVALO_MS = 10 * 60 * 1000;
/** Ao voltar para a janela, procura de novo se a última procura foi há mais que isto. */
const AO_VOLTAR_MS = 2 * 60 * 1000;
const OCIOSO_MS = Number(process.env.DIRETOR_OCIOSO_MS) > 0 ? Number(process.env.DIRETOR_OCIOSO_MS) : 10 * 60 * 1000;

/** Registro em <dados do app>/atualizacao.log, para entender o que aconteceu na máquina da pessoa. */
function registrar(nivel: string, ...partes: unknown[]): void {
  const texto = partes.map((p) => (p instanceof Error ? (p.stack ?? p.message) : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  try {
    const pasta = app.getPath('userData');
    mkdirSync(pasta, { recursive: true });
    appendFileSync(join(pasta, 'atualizacao.log'), `${new Date().toISOString()} [${nivel}] ${texto}\n`);
  } catch {
    // sem o registro, a atualização segue igual
  }
}

let estado: UpdateState = { phase: 'off' };
let janela: () => BrowserWindow | null = () => null;
let ocupado: () => string | null = () => null;
let inicio: UpdateStart = { updatedTo: null, reopen: null, idleMs: OCIOSO_MS };
/** Versão que já foi instalada uma vez e não pegou: não reinicia sozinho por ela de novo. */
let semAuto: string | null = null;
let ultimaProcura = 0;
let manual = false;
/** A pergunta "Reiniciar agora / Depois" aberta (fecha sozinha se o Diretor reiniciar por outro caminho). */
let pergunta: AbortController | null = null;
/** Reinício em andamento: a janela está fechando para o instalador rodar. */
let fechando: { janela: BrowserWindow; aoFechar: () => void } | null = null;

function mudar(novo: UpdateState): void {
  estado = novo;
  const w = janela();
  if (w && !w.isDestroyed()) w.webContents.send('update:state', estado);
}

const marcaPath = () => join(app.getPath('userData'), 'atualizacao-reabrir.json');
function gravarMarca(m: UpdateMarker): void {
  try {
    writeFileSync(marcaPath(), JSON.stringify(m));
  } catch (e) {
    registrar('aviso', 'Não gravei onde a pessoa estava antes de atualizar:', e);
  }
}

/** Lê (e apaga) a marca de uma atualização anterior: aviso de "atualizado" e o projeto para reabrir. */
function lerMarca(): void {
  let m: UpdateMarker | null = null;
  try {
    m = JSON.parse(readFileSync(marcaPath(), 'utf8')) as UpdateMarker;
  } catch {
    return;
  }
  rmSync(marcaPath(), { force: true });
  const r = readMarker(m, app.getVersion(), Date.now());
  inicio = { ...inicio, updatedTo: r.updatedTo, reopen: r.reopen };
  if (r.updatedTo) registrar('info', `Atualizado de ${m?.from} para ${r.updatedTo}.`);
  if (r.failed) {
    semAuto = r.failed;
    registrar('aviso', `Reiniciou para instalar a versão ${r.failed}, mas continua na ${app.getVersion()}. Ela só instala se a pessoa pedir.`);
  }
}

/** Uma pergunta à interface, com prazo (travada ou recarregando, vale a resposta padrão). */
async function perguntarInterface<T>(codigo: string, padrao: T, prazoMs: number): Promise<T> {
  const w = janela();
  if (!w || w.isDestroyed() || w.webContents.isCrashed() || w.webContents.isLoading()) return padrao;
  const resposta = w.webContents.executeJavaScript(codigo, true).then(
    (v) => (v ?? padrao) as T,
    () => padrao,
  );
  return Promise.race([resposta, new Promise<T>((ok) => setTimeout(() => ok(padrao), prazoMs))]);
}

/** Espera a interface ficar pronta para responder (a versão nova pode ficar pronta antes de a janela carregar). */
async function esperarInterface(prazoMs: number): Promise<boolean> {
  const fim = Date.now() + prazoMs;
  while (Date.now() < fim) {
    if (await perguntarInterface('!!window.__diretorUpdate', false, 1000)) return true;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  return false;
}

async function procurar(pedido = false): Promise<UpdateState> {
  // Baixando, pronta ou reiniciando: nada a procurar (o botão mostra o andamento).
  if (estado.phase === 'off' || estado.phase === 'checking' || estado.phase === 'downloading' || estado.phase === 'ready' || estado.phase === 'installing') return estado;
  manual = pedido;
  ultimaProcura = Date.now();
  try {
    await autoUpdater.checkForUpdates();
  } catch {
    // o evento 'error' já registrou e mudou o estado
  }
  return estado;
}

/**
 * Reinicia para instalar. A janela fecha pelo caminho normal: grava o projeto antes e, se algo se
 * perderia (exportação, download, rascunho da IA), pergunta (main.ts). Antes, guarda onde a pessoa estava.
 */
async function instalar(motivo: string): Promise<boolean> {
  if (estado.phase !== 'ready') return false;
  const versao = estado.version;
  pergunta?.abort();
  pergunta = null;
  const spot = await perguntarInterface<UpdateSpot | null>('window.__diretorUpdate ? window.__diretorUpdate.spot() : null', null, 3000);
  if (estado.phase !== 'ready') return false;
  gravarMarca({ from: app.getVersion(), to: versao, installing: true, spot, at: Date.now() });
  registrar('info', `Reiniciando para instalar a versão ${versao} (${motivo})${spot?.project ? `; depois reabre ${spot.project}` : ''}.`);
  mudar({ phase: 'installing', version: versao });
  const w = janela();
  if (!w || w.isDestroyed()) {
    autoUpdater.quitAndInstall(true, true);
    return true;
  }
  // O instalador só começa depois que a janela fechou de verdade.
  const aoFechar = () => {
    fechando = null;
    autoUpdater.quitAndInstall(true, true);
  };
  fechando = { janela: w, aoFechar };
  w.once('closed', aoFechar);
  w.close();
  return true;
}

/** main.ts avisa: a pessoa escolheu continuar no Diretor (havia algo que se perderia). Volta a "pronta". */
export function fechamentoCancelado(): void {
  if (!fechando || estado.phase !== 'installing') return;
  fechando.janela.removeListener('closed', fechando.aoFechar);
  fechando = null;
  const versao = estado.version;
  gravarMarca({ from: app.getVersion(), to: versao, installing: false, spot: null, at: Date.now() });
  registrar('info', 'A pessoa preferiu continuar no Diretor: a versão nova fica para depois.');
  // A interface entende a volta de "reiniciando" para "pronta" como um "Agora não": instala depois
  // de um tempo sem uso, ou ao fechar.
  mudar({ phase: 'ready', version: versao, auto: semAuto !== versao });
}

async function perguntar(versao: string): Promise<void> {
  const w = janela();
  pergunta = new AbortController();
  const opcoes = {
    type: 'info' as const,
    buttons: ['Reiniciar agora', 'Depois'],
    defaultId: 0,
    cancelId: 1,
    title: 'Nova versão do Diretor',
    message: `A versão ${versao} do Diretor está pronta.`,
    detail:
      'Reinicie para usar a versão nova: o Diretor abre de novo neste projeto. Se escolher "Depois", ela é instalada quando o Diretor ficar uns minutos sem uso, quando você voltar para a tela Projetos, ou quando fechar o Diretor.\n\n' +
      'Se o Claude Desktop estiver conectado ao Diretor, depois de atualizar feche o Claude Desktop por completo e abra de novo.',
    signal: pergunta.signal,
  };
  const { response } = await (w && !w.isDestroyed() ? dialog.showMessageBox(w, opcoes) : dialog.showMessageBox(opcoes));
  const abortada = pergunta?.signal.aborted ?? true;
  pergunta = null;
  if (abortada || response !== 0) return;
  registrar('info', 'A pessoa pediu para reiniciar e atualizar.');
  await instalar('pedido na pergunta');
}

export function iniciarAtualizacao(opcoes: { janela: () => BrowserWindow | null; ocupado: () => string | null }): void {
  janela = opcoes.janela;
  ocupado = opcoes.ocupado;
  lerMarca();

  // A interface pergunta sempre (mesmo sem atualização automática, o botão some).
  ipcMain.handle('update:get', () => estado);
  ipcMain.handle('update:start', () => {
    const r = inicio;
    // Uma vez só: recarregar a janela não reabre o projeto de novo.
    inicio = { ...inicio, updatedTo: null, reopen: null };
    return r;
  });
  ipcMain.handle('update:check', () => procurar(true));
  ipcMain.handle('update:install', () => instalar('pedido na interface'));
  ipcMain.handle('update:busy', () => ocupado());

  const url = process.env.DIRETOR_ATUALIZACAO_URL;
  if (process.env.DIRETOR_SEM_ATUALIZAR === '1' || (!app.isPackaged && !url)) return;
  estado = { phase: 'idle' };

  autoUpdater.logger = {
    info: (...a: unknown[]) => registrar('info', ...a),
    warn: (...a: unknown[]) => registrar('aviso', ...a),
    error: (...a: unknown[]) => registrar('erro', ...a),
    debug: () => {},
  };
  if (url) autoUpdater.setFeedURL({ provider: 'generic', url });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  // Baixa só o que mudou: o electron-updater guarda em cache o instalador anterior e o mapa de
  // blocos dele, então, mesmo com o instalador sempre no mesmo endereço, as atualizações depois
  // da primeira comparam com o cache e baixam só os blocos diferentes (o CI publica o
  // Diretor-Setup.exe.blockmap junto). Sem cache ou sem o mapa, ele baixa inteiro sozinho.

  autoUpdater.on('checking-for-update', () => mudar({ phase: 'checking', manual }));
  autoUpdater.on('update-not-available', () => mudar({ phase: 'latest', at: Date.now(), manual }));
  autoUpdater.on('update-available', (info) => mudar({ phase: 'downloading', version: info.version, percent: 0, totalMB: 0 }));
  autoUpdater.on('error', (e) => {
    registrar('erro', 'Falha ao procurar ou baixar a versão nova:', e);
    if (estado.phase === 'ready' || estado.phase === 'installing') return;
    mudar({ phase: 'error', message: updateErrorText(e), at: Date.now(), manual });
  });
  // Andamento do download no botão e, de longe em longe, no registro.
  let faixaRegistrada = -1;
  autoUpdater.on('download-progress', (p) => {
    const pct = Math.floor(p.percent);
    const faixa = Math.floor(pct / 25);
    if (faixa > faixaRegistrada) {
      faixaRegistrada = faixa;
      registrar('info', `Baixando a versão nova: ${pct}% (${Math.round(p.transferred / 1e6)} de ${Math.round(p.total / 1e6)} MB).`);
    }
    const versao = estado.phase === 'downloading' ? estado.version : '';
    mudar({ phase: 'downloading', version: versao, percent: pct, totalMB: Math.round(p.total / 1e6) });
  });

  let decidida: string | null = null;
  autoUpdater.on('update-downloaded', (info) => {
    faixaRegistrada = -1;
    registrar('info', `Versão ${info.version} baixada e pronta para instalar.`);
    // Se a pessoa fechar o Diretor antes de reiniciar, ele instala ao fechar; ao abrir, avisa que atualizou.
    gravarMarca({ from: app.getVersion(), to: info.version, installing: false, spot: null, at: Date.now() });
    mudar({ phase: 'ready', version: info.version, auto: semAuto !== info.version });
    if (decidida === info.version) return;
    decidida = info.version;
    if (process.env.DIRETOR_ATUALIZAR_SEM_PERGUNTAR === '1') return void instalar('teste, sem perguntar');
    void (async () => {
      await esperarInterface(20_000);
      // A interface decide: 'auto' (ela reinicia sozinha), 'wait' (reinicia quando terminar o que está em
      // andamento) ou 'ask' (a pessoa está editando). Sem resposta (interface travada), pergunta.
      const r = await perguntarInterface<string>(`window.__diretorUpdate ? window.__diretorUpdate.onReady(${JSON.stringify(info.version)}) : 'ask'`, 'ask', 8000);
      registrar('info', `Versão nova pronta: ${r === 'auto' ? 'reinicia sozinho (nada a perder agora)' : r === 'wait' ? 'reinicia quando terminar o que está em andamento' : 'perguntando'}.`);
      if (r !== 'auto' && r !== 'wait') await perguntar(info.version);
    })();
  });

  void procurar();
  setInterval(() => void procurar(), INTERVALO_MS).unref();
  // Voltou para o Diretor depois de um tempo (ou o computador acordou): procura de novo.
  app.on('browser-window-focus', () => {
    if (Date.now() - ultimaProcura >= AO_VOLTAR_MS) void procurar();
  });
}
