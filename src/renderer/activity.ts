// A pessoa está mexendo no Diretor agora? O preparo dos trechos pesados desenha os quadros nesta mesma janela: ele só
// anda com tudo parado, e espera quando alguém dá play, clica, digita, rola ou muda o projeto.
import { playback, session } from './store';

/** Parado há este tanto (ms), o preparo pode andar. */
export const IDLE_MS = 2000;

let busyUntil = Date.now() + IDLE_MS;
let dragging = false;

export const activity = {
  /** Alguém mexeu agora. */
  touch(): void {
    busyUntil = Date.now() + IDLE_MS;
  },
  /** Nada tocando, nada sendo arrastado e ninguém mexendo há um tempinho. */
  idle: (): boolean => !playback.get().playing && !dragging && Date.now() >= busyUntil,
};

/** Liga os avisos de uso da janela. Devolve como desligar. */
export function watchActivity(): () => void {
  const down = () => {
    dragging = true;
    activity.touch();
  };
  const up = () => {
    dragging = false;
    activity.touch();
  };
  const on: [string, () => void][] = [
    ['pointerdown', down],
    ['pointerup', up],
    ['pointercancel', up],
    // O botão solto fora da janela não avisa: ao perder o foco, o arrasto acabou.
    ['blur', up],
    ['keydown', activity.touch],
    ['wheel', activity.touch],
  ];
  for (const [name, fn] of on) window.addEventListener(name, fn, { capture: true, passive: true });
  let seen = session.view;
  const offSession = session.subscribe(() => {
    if (session.view === seen) return;
    seen = session.view;
    activity.touch();
  });
  let { playing, time } = playback.get();
  const offClock = playback.subscribe(() => {
    const now = playback.get();
    if (now.playing !== playing || now.time !== time) activity.touch();
    ({ playing, time } = now);
  });
  return () => {
    for (const [name, fn] of on) window.removeEventListener(name, fn, { capture: true });
    offSession();
    offClock();
  };
}
