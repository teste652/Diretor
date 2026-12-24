// Gravar a tela (demonstração de aplicativo, de site): lista as telas e janelas, entrega a escolhida para a janela do
// Diretor gravar, guarda os pedaços no disco conforme chegam e, no fim, converte para MP4 com quadros por segundo certos
// (a gravação crua tem quadros em tempos irregulares, ruim de cortar). Enquanto grava, o Diretor sai da frente e um
// quadrinho com o tempo e o Parar fica no canto da tela, sem aparecer no vídeo.

import { type ChildProcess, spawn } from 'node:child_process';
import { type WriteStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, type DesktopCapturerSource, desktopCapturer, ipcMain, screen, session } from 'electron';

export interface ScreenSource {
  id: string;
  name: string;
  kind: 'screen' | 'window';
  /** Miniatura (data URL). */
  thumb: string;
}

interface Going {
  raw: string;
  out: WriteStream;
  bytes: number;
  sender: Electron.WebContents;
  bar: BrowserWindow | null;
}

const two = (n: number) => String(n).padStart(2, '0');
/** "Tela 2026-12-24 15h30m05.mp4": sem dois-pontos, que o Windows não aceita. */
export const recordingName = (d: Date): string => `Tela ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}h${two(d.getMinutes())}m${two(d.getSeconds())}`;

/** O quadrinho do tempo: fechar a janela dele é o Parar. */
const barHtml = () =>
  `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><title>Gravando a tela</title><style>
*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden;font:600 14px system-ui,sans-serif;color:#e8eef6;background:#1b1e24;user-select:none}
body{display:flex;align-items:center;gap:10px;padding:0 10px 0 14px;-webkit-app-region:drag;border:1px solid #343a44}
i{width:11px;height:11px;border-radius:50%;background:#ff4d4d;animation:p 1.2s infinite}@keyframes p{50%{opacity:.35}}
b{flex:1;font-variant-numeric:tabular-nums}button{-webkit-app-region:no-drag;font:inherit;color:#fff;background:#d33a3a;border:0;border-radius:8px;padding:7px 14px;cursor:pointer}button:hover{background:#e84c4c}
</style><i></i><b>0:00</b><button onclick="window.close()">Parar</button><script>const t0=Date.now(),b=document.querySelector('b');setInterval(()=>{const s=Math.floor((Date.now()-t0)/1000);b.textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0')},250)</script>`)}`;

export function registerScreenRecord(deps: { ffmpegPath: () => string | null; window: () => BrowserWindow | null; dir?: () => string }): { active: () => boolean; stop: () => void } {
  const dir = deps.dir ?? (() => join(app.getPath('videos'), 'Diretor', 'Gravações'));
  let sources: DesktopCapturerSource[] = [];
  let chosen: { source: DesktopCapturerSource; sound: boolean } | null = null;
  let going: Going | null = null;
  let converting: ChildProcess | null = null;

  // Só a gravação pedida pelo botão captura a tela, e só a tela que a pessoa escolheu.
  const allow = () =>
    session.defaultSession.setDisplayMediaRequestHandler((_req, give) => {
      const c = chosen;
      chosen = null;
      if (!c) return give({});
      // O som do computador só existe no Windows (nos outros sistemas, a gravação sai sem ele).
      give({ video: c.source, ...(c.sound && process.platform === 'win32' ? { audio: 'loopback' as const } : {}) });
    });
  void app.whenReady().then(allow);

  ipcMain.handle('screen:sources', async (): Promise<ScreenSource[] | { error: string }> => {
    try {
      sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 200 } });
    } catch {
      return { error: 'Não consegui ver as telas deste computador.' };
    }
    const own = deps.window()?.getMediaSourceId();
    const seen = sources.filter((s) => s.id !== own && !s.thumbnail.isEmpty());
    const screens = seen.filter((s) => s.id.startsWith('screen:'));
    const windows = seen.filter((s) => !s.id.startsWith('screen:'));
    return [
      ...screens.map((s, i) => ({ id: s.id, kind: 'screen' as const, name: screens.length > 1 ? `Tela ${i + 1}` : 'Tela inteira', thumb: s.thumbnail.toDataURL() })),
      ...windows.map((s) => ({ id: s.id, kind: 'window' as const, name: s.name.slice(0, 80), thumb: s.thumbnail.toDataURL() })),
    ];
  });

  ipcMain.handle('screen:choose', (_e, id: unknown, sound: unknown) => {
    const source = sources.find((s) => s.id === id);
    if (!source) return { error: 'Essa tela ou janela não está mais aberta. Escolha de novo.' };
    chosen = { source, sound: sound === true };
    return {};
  });

  /** A gravação começou: abre o arquivo, tira o Diretor da frente e mostra o quadrinho. */
  ipcMain.handle('screen:start', (e) => {
    if (going) return { error: 'Já tem uma gravação em andamento.' };
    try {
      mkdirSync(dir(), { recursive: true });
      const raw = join(dir(), `${recordingName(new Date())}.webm.part`);
      const out = createWriteStream(raw);
      out.on('error', () => {});
      const g: Going = { raw, out, bytes: 0, sender: e.sender, bar: null };
      going = g;
      const area = screen.getPrimaryDisplay().workArea;
      const bar = new BrowserWindow({ width: 210, height: 48, x: area.x + area.width - 226, y: area.y + area.height - 64, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, show: false, title: 'Gravando a tela', webPreferences: { sandbox: true, contextIsolation: true } });
      g.bar = bar;
      bar.setAlwaysOnTop(true, 'screen-saver');
      // Fora do vídeo gravado (Windows 10 em diante e Mac).
      bar.setContentProtection(true);
      bar.once('ready-to-show', () => bar.showInactive());
      bar.on('closed', () => {
        g.bar = null;
        if (going === g && !g.sender.isDestroyed()) g.sender.send('screen:stop');
      });
      void bar.loadURL(barHtml());
      deps.window()?.minimize();
      return {};
    } catch (err) {
      going = null;
      return { error: `Não consegui criar o arquivo da gravação: ${err instanceof Error ? err.message : err}.` };
    }
  });

  ipcMain.handle('screen:chunk', async (_e, data: unknown) => {
    const g = going;
    if (!g || !(data instanceof Uint8Array)) return false;
    g.bytes += data.byteLength;
    return new Promise<boolean>((ok) => g.out.write(data, (err) => ok(!err)));
  });

  const close = async (): Promise<Going | null> => {
    const g = going;
    going = null;
    if (!g) return null;
    if (g.bar && !g.bar.isDestroyed()) g.bar.destroy();
    const w = deps.window();
    if (w && !w.isDestroyed()) {
      if (w.isMinimized()) w.restore();
      w.focus();
    }
    await new Promise<void>((ok) => (g.out.destroyed ? ok() : g.out.end(() => ok())));
    return g;
  };

  ipcMain.handle('screen:finish', async (_e, fps: unknown): Promise<{ path: string } | { error: string }> => {
    const g = await close();
    if (!g) return { error: 'Não tinha gravação em andamento.' };
    if (!g.bytes || !existsSync(g.raw)) {
      rmSync(g.raw, { force: true });
      return { error: 'A gravação veio vazia. Tente de novo, escolhendo outra janela ou a tela inteira.' };
    }
    const path = g.raw.replace(/\.webm\.part$/, '.mp4');
    const kept = g.raw.replace(/\.part$/, '');
    const ff = deps.ffmpegPath();
    const failed = (why: string) => {
      // O que foi gravado não se perde: fica no formato cru, que o Diretor também abre.
      try {
        renameSync(g.raw, kept);
        return { path: kept };
      } catch {
        return { error: `Não consegui terminar a gravação (${why}). O arquivo cru está em ${g.raw}.` };
      }
    };
    if (!ff) return failed('o ffmpeg não veio nesta instalação');
    const rate = fps === 60 ? 60 : 30;
    const tmp = `${path}.part`;
    const code = await new Promise<number | null>((ok) => {
      // Largura e altura pares (uma janela pode ter qualquer tamanho); som sempre no lugar, mesmo quando começa depois.
      const p = spawn(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-i', g.raw, '-vf', `fps=${rate},scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', String(rate), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-af', 'aresample=48000:async=1:first_pts=0', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', tmp], { windowsHide: true });
      converting = p;
      p.on('error', () => ok(-1));
      p.on('close', ok);
    });
    converting = null;
    if (code !== 0 || !existsSync(tmp) || !statSync(tmp).size) {
      rmSync(tmp, { force: true });
      return failed(`a conversão parou, código ${code}`);
    }
    renameSync(tmp, path);
    rmSync(g.raw, { force: true });
    return { path };
  });

  /** Desistiu (ou a captura falhou): nada fica. */
  ipcMain.handle('screen:cancel', async () => {
    chosen = null;
    const g = await close();
    if (g) rmSync(g.raw, { force: true });
  });

  return {
    active: () => !!going || !!converting,
    stop: () => {
      going?.bar?.destroy();
      going?.out.end();
    },
  };
}

