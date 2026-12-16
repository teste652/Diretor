import { useCallback, useEffect, useRef, useState } from 'react';
import { pages } from './pages';
import { fmtTime } from './store';
import { isTextEntry } from './timelineLogic';
import { Icon, showToast } from './ui';
import './fullscreen-preview.css';

export const JUMP_SECONDS = 10;

export function isPreviewFullscreen(): boolean {
  return document.fullscreenElement?.matches('.preview') ?? false;
}

export function usePreviewFullscreen(togglePlayback: () => void, jump: (delta: number) => void, shuttle?: (dir: 1 | -1 | 0) => void) {
  const panel = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const pending = useRef(false);
  const [fullscreen, setFullscreen] = useState(false);

  const enter = useCallback(async () => {
    const target = panel.current;
    if (!target || pending.current || document.fullscreenElement) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pending.current = true;
    try {
      await target.requestFullscreen();
    } catch {
      showToast('Não consegui abrir a prévia em tela cheia.', true);
    } finally {
      pending.current = false;
    }
  }, []);

  const exit = useCallback(() => {
    if (document.fullscreenElement === panel.current) void document.exitFullscreen().catch(() => undefined);
  }, []);

  useEffect(() => {
    let wasFullscreen = false;
    const onChange = () => {
      const active = document.fullscreenElement === panel.current;
      setFullscreen(active);
      if (active) panel.current?.focus({ preventScroll: true });
      else if (wasFullscreen) {
        const focus = previousFocus.current;
        previousFocus.current = null;
        requestAnimationFrame(() => focus?.focus({ preventScroll: true }));
      }
      wasFullscreen = active;
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (!isPreviewFullscreen()) {
        if (key !== 'f' || e.repeat || pages.get() !== 'editar' || isTextEntry(e.target as HTMLElement | null)) return;
        e.preventDefault();
        void enter();
        return;
      }
      if (key === 'escape' || key === 's') exit();
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') jump(e.key === 'ArrowLeft' ? -JUMP_SECONDS : JUMP_SECONDS);
      // Espaço sempre toca e pausa, mesmo com a barra de tempo ou um botão em foco (depois de arrastar a barra com o
      // mouse, o foco fica nela e o Espaço parava de funcionar). Barrado aqui, o botão em foco não é "clicado" pelo
      // Espaço (o que tocaria e pausaria de novo).
      else if (e.code === 'Space' && !isTextEntry(e.target as HTMLElement | null)) togglePlayback();
      // J, K e L também em tela cheia: ao contrário, parar e acelerar.
      else if (shuttle && (e.code === 'KeyJ' || e.code === 'KeyK' || e.code === 'KeyL')) shuttle(e.code === 'KeyL' ? 1 : e.code === 'KeyJ' ? -1 : 0);
      else return;
      // Em tela cheia, Escape sai da prévia antes de chegar ao vídeo de Mídia.
      e.preventDefault();
      e.stopPropagation();
    };
    // O botão em foco "clica" quando o Espaço é solto: em tela cheia o Espaço já tocou ou pausou ao ser apertado.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && isPreviewFullscreen() && !isTextEntry(e.target as HTMLElement | null)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [enter, exit, jump, togglePlayback, shuttle]);

  return { panel, fullscreen, enter, exit };
}

export function FullscreenButton({ source, exit, onClick }: { source?: boolean; exit?: boolean; onClick: () => void }) {
  const label = exit ? 'Sair da tela cheia (Esc ou S)' : 'Tela cheia (F)';
  return (
    <button type="button" className="btn ghost icon fullscreen-button" title={label} aria-label={label}
      aria-keyshortcuts={exit ? 'Escape S' : 'F'}
      data-testid={exit ? 'preview-fullscreen-exit' : source ? 'source-fullscreen-enter' : 'preview-fullscreen-enter'}
      onClick={onClick}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={exit ? 'M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6' : 'M9 3H3v6m12-6h6v6m0 6v6h-6m-6 0H3v-6'} />
      </svg>
    </button>
  );
}

interface PlayerButtonsProps {
  playing: boolean;
  togglePlayback: () => void;
  jump: (delta: number) => void;
  toStart: () => void;
  toEnd: () => void;
  /** Em tela cheia: as dicas lembram das setas (lá elas pulam 10 s). */
  fullscreen?: boolean;
}

/**
 * Os botões de tocar no meio da barra, como num player: início, −10 s, tocar/pausar, +10 s e fim.
 * Os mesmos na barra da prévia e em tela cheia.
 */
export function PlayerButtons({ playing, togglePlayback, jump, toStart, toEnd, fullscreen }: PlayerButtonsProps) {
  const playLabel = playing ? 'Pausar' : 'Reproduzir';
  const arrow = (key: string) => (fullscreen ? ` (${key})` : '');
  return (
    <div className="transport-center">
      <button type="button" className="btn ghost icon" title="Início" aria-label="Ir para o início"
        data-testid={fullscreen ? 'preview-fullscreen-start' : 'preview-start'} onClick={toStart}>
        {Icon.start}
      </button>
      <button type="button" className="btn ghost icon" title={`Voltar 10 segundos${arrow('←')}`} aria-label="Voltar 10 segundos"
        data-testid={fullscreen ? 'preview-fullscreen-back' : 'preview-back-10'} onClick={() => jump(-JUMP_SECONDS)}>
        {Icon.back10}
      </button>
      <button type="button" className="btn icon transport-play" title={`${playLabel} (Espaço)`} aria-label={playLabel}
        data-testid={fullscreen ? 'preview-fullscreen-play' : 'preview-play'} onClick={() => togglePlayback()}>
        {playing ? Icon.pause : Icon.play}
      </button>
      <button type="button" className="btn ghost icon" title={`Avançar 10 segundos${arrow('→')}`} aria-label="Avançar 10 segundos"
        data-testid={fullscreen ? 'preview-fullscreen-forward' : 'preview-forward-10'} onClick={() => jump(JUMP_SECONDS)}>
        {Icon.fwd10}
      </button>
      <button type="button" className="btn ghost icon" title="Fim" aria-label="Ir para o fim"
        data-testid={fullscreen ? 'preview-fullscreen-end' : 'preview-end'} onClick={toEnd}>
        {Icon.end}
      </button>
    </div>
  );
}

interface FullscreenTransportProps {
  time: number;
  duration: number;
  end: number;
  fps: number;
  playing: boolean;
  /** Velocidade da prévia tocando (J e L); 1 = normal. */
  rate?: number;
  seek: (time: number) => void;
  togglePlayback: () => void;
  jump: (delta: number) => void;
  exit: () => void;
}

/** A barra da tela cheia: a barra de tempo em cima e, embaixo, o mesmo player da prévia (botões no meio). */
export function FullscreenTransport({ time, duration, end, fps, playing, rate = 1, seek, togglePlayback, jump, exit }: FullscreenTransportProps) {
  return (
    <div className="fullscreen-transport" aria-label="Controles da prévia em tela cheia">
      {duration > 0 && (
        <input type="range" min={0} max={end} step="any" value={Math.min(end, time)}
          aria-label="Posição da reprodução" aria-valuetext={fmtTime(time, fps)} data-testid="preview-fullscreen-seek"
          onChange={(e) => seek(e.currentTarget.valueAsNumber)} />
      )}
      <div className="transport transport-centered">
        <div className="transport-left">
          {duration > 0 && (
            <span className="time" aria-label="Tempo atual e duração" data-testid="preview-fullscreen-time">
              {fmtTime(time, fps)} / {fmtTime(duration, fps)}
            </span>
          )}
          {playing && rate !== 1 && (
            <span className="badge shuttle-rate" title="Velocidade da prévia (L acelera, J toca ao contrário, K para)" data-testid="preview-fullscreen-rate">
              {rate < 0 ? '◀ ' : ''}
              {Math.abs(rate)}×
            </span>
          )}
        </div>
        {duration > 0 ? (
          <PlayerButtons fullscreen playing={playing} togglePlayback={togglePlayback} jump={jump} toStart={() => seek(0)} toEnd={() => seek(end)} />
        ) : (
          <span />
        )}
        <div className="transport-right">
          <FullscreenButton exit onClick={exit} />
        </div>
      </div>
    </div>
  );
}
