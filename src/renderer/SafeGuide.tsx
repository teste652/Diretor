// Guia da área livre na prévia do vídeo em pé (9:16): marca onde o Reels, o Shorts e o TikTok põem o nome da conta
// e as hashtags (embaixo), os botões de curtir e compartilhar (à direita) e as abas (no alto). Texto, legenda ou logo
// ali fica tampado no celular. Um botão na barra da prévia liga e desliga (fica lembrado).

import { useSyncExternalStore } from 'react';
import { isTallFormat, SAFE_ZONE_ALL } from '../core/safeArea';

const KEY = 'diretor.guiaAreaLivre';
let on = (() => {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
})();
const listeners = new Set<() => void>();
export const safeGuide = {
  get: () => on,
  set(v: boolean) {
    on = v;
    try {
      localStorage.setItem(KEY, v ? '1' : '0');
    } catch {
      /* sem armazenamento: só não lembra */
    }
    for (const fn of listeners) fn();
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
export const useSafeGuide = () => useSyncExternalStore(safeGuide.subscribe, safeGuide.get);

const pct = (n: number) => `${Math.round(n * 10000) / 100}%`;

/** As áreas por cima do quadro (left/top/width/height: onde o quadro está no palco, em px de tela). */
export function SafeGuide({ width, height, left, top, frameW, frameH }: { width: number; height: number; left: number; top: number; frameW: number; frameH: number }) {
  const shown = useSafeGuide();
  if (!shown || !isTallFormat(frameW, frameH)) return null;
  const z = SAFE_ZONE_ALL;
  return (
    <div className="safe-guide" style={{ left, top, width, height }} aria-hidden data-testid="safe-guide">
      <div className="sg-band top" style={{ height: pct(z.top) }}>
        <span>Abas do app</span>
      </div>
      <div className="sg-band bottom" style={{ height: pct(z.bottom) }}>
        <span>Nome da conta e hashtags</span>
      </div>
      <div className="sg-rail" style={{ left: pct(z.rail.x0), top: pct(z.rail.y0), height: pct(Math.min(z.rail.y1, 1 - z.bottom) - z.rail.y0) }}>
        <span>Botões</span>
      </div>
    </div>
  );
}

/** O botão da barra da prévia (só no vídeo em pé). */
export function SafeGuideButton({ frameW, frameH }: { frameW: number; frameH: number }) {
  const shown = useSafeGuide();
  if (!isTallFormat(frameW, frameH)) return null;
  return (
    <button
      type="button"
      className={`btn ghost icon ${shown ? 'on' : ''}`}
      aria-pressed={shown}
      title={shown ? 'Esconder a área livre (onde o Reels, o Shorts e o TikTok põem o nome da conta, as hashtags e os botões)' : 'Mostrar a área livre: onde o Reels, o Shorts e o TikTok põem o nome da conta, as hashtags e os botões'}
      onClick={() => safeGuide.set(!shown)}
      data-testid="safe-guide-toggle"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
        <path d="M6 16.5h12M6 6h12M15 8.5v6" strokeDasharray="2 2" />
      </svg>
    </button>
  );
}
