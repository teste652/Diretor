// FPS do projeto: um só, escolhido pela pessoa (Novo projeto, linha do tempo ou tela Exportar) e usado
// na prévia, na grade da linha do tempo, na IA e na exportação. Escolhido, fica travado: importar vídeo
// e a IA não o trocam. O último escolhido vira o padrão dos projetos novos (quem usa 60 não precisa lembrar).

import { isProjectFps, type ProjectFps } from '../core/model';
import { session } from './store';
import { run } from './ui';

const KEY = 'diretor.fps.padrao';

/** O FPS que o Novo projeto oferece marcado: o último escolhido (30 na primeira vez). */
export function defaultFps(): ProjectFps {
  try {
    const v = Number(localStorage.getItem(KEY));
    return isProjectFps(v) ? v : 30;
  } catch {
    return 30;
  }
}

export function rememberFps(fps: ProjectFps): void {
  try {
    localStorage.setItem(KEY, String(fps));
  } catch {
    /* sem armazenamento: só não lembra */
  }
}

/** Troca o FPS do projeto aberto (fica travado; Ctrl+Z desfaz) e o guarda como padrão dos próximos. */
export function chooseProjectFps(fps: ProjectFps): boolean {
  rememberFps(fps);
  const p = session.project;
  if (p.fpsChosen && p.settings.fps === fps) return true;
  return run([{ op: 'setTimelineFps', fps }], `${fps} FPS`);
}
