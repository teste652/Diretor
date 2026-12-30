import { useEffect, useState } from 'react';
import type { MediaItem } from '../core/model';
import { FullscreenButton } from './FullscreenPreview';
import { proxies } from './proxies';
import { sourcePreview } from './sourcePreview';
import { Icon, showToast } from './ui';
import { mediaUrl } from './video';
import { addVideo, addVideoOnTop, addVideoPart } from './MediaPanel';

/** 1:05,3 */
function clock(s: number): string {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1).replace('.', ',')}`;
}

/** Tamanho do trecho: "33,3 s" ou, passando de um minuto, "2:05,0". */
const length = (s: number) => (s < 60 ? `${s.toFixed(1).replace('.', ',')} s` : clock(s));

let sourceVideo: HTMLVideoElement | null = null;
const rememberVideo = (video: HTMLVideoElement | null) => { sourceVideo = video; };

export function toggleSourceVideo(): boolean {
  if (!sourceVideo) return !!sourcePreview.get();
  if (sourceVideo.paused) {
    sourceVideo.playbackRate = 1;
    void sourceVideo.play().catch(() => showToast('Não consegui reproduzir esta mídia.', true));
  } else sourceVideo.pause();
  return true;
}

/**
 * J e L no vídeo da Mídia aberto na prévia: L toca e, de novo, dobra a velocidade (até 8×); J volta 1 s (o vídeo do
 * navegador não toca para trás); K pausa. Devolve false sem vídeo da Mídia aberto.
 */
export function shuttleSourceVideo(dir: 1 | -1 | 0): boolean {
  if (!sourceVideo) return !!sourcePreview.get();
  if (dir === 0) {
    sourceVideo.pause();
    sourceVideo.playbackRate = 1;
  } else if (dir < 0) {
    sourceVideo.pause();
    sourceVideo.playbackRate = 1;
    seekSourceVideo(-1, true);
  } else if (sourceVideo.paused) {
    sourceVideo.playbackRate = 1;
    void sourceVideo.play().catch(() => showToast('Não consegui reproduzir esta mídia.', true));
  } else sourceVideo.playbackRate = Math.min(8, sourceVideo.playbackRate * 2);
  return true;
}

export function seekSourceVideo(seconds: number, relative = false): void {
  if (!sourceVideo || !Number.isFinite(sourceVideo.duration)) return;
  const time = relative ? sourceVideo.currentTime + seconds : seconds;
  sourceVideo.currentTime = Math.max(0, Math.min(sourceVideo.duration, time));
}

export interface SourcePlayback {
  mediaId: string;
  time: number;
  duration: number;
  playing: boolean;
}

export function SourceVideoPreview({ media, fullscreen, enterFullscreen, onPlaybackChange }: {
  media: MediaItem;
  fullscreen: boolean;
  enterFullscreen: () => void;
  onPlaybackChange: (state: SourcePlayback) => void;
}) {
  const [path, setPath] = useState(() => proxies.pathFor(media));
  const [failed, setFailed] = useState(false);
  const [clockNow, setClockNow] = useState({ time: 0, duration: media.duration });
  // Início e fim de um pedaço do arquivo (o I e o O do Premiere): só esse pedaço vai para a linha do tempo.
  const [mark, setMark] = useState<{ in: number | null; out: number | null }>(() => sourcePreview.part() ?? { in: null, out: null });
  const now = () => sourceVideo?.currentTime ?? 0;
  const markIn = () => setMark((m) => ({ in: now(), out: m.out !== null && m.out > now() ? m.out : null }));
  const markOut = () => setMark((m) => ({ in: m.in !== null && m.in < now() ? m.in : null, out: now() }));
  const marked = !media.still && (mark.in !== null || mark.out !== null);
  const duration = clockNow.duration > 0 ? clockNow.duration : media.duration;
  const from = mark.in ?? 0;
  const to = mark.out ?? duration;
  // Sem marcas vai o vídeo inteiro (como o + do cartão); com marcas, só o pedaço entre o início e o fim.
  const add = () => {
    if (!marked) return void addVideo(media);
    if (to - from < 0.1) return showToast('O pedaço é curto demais: marque o fim depois do início.', true);
    void addVideoPart(media, from, to);
  };
  // Por cima: o mesmo (inteiro ou o pedaço), mas na agulha e numa linha de cima da faixa Vídeo.
  const addOnTop = () => {
    if (marked && to - from < 0.1) return showToast('O pedaço é curto demais: marque o fim depois do início.', true);
    void addVideoOnTop(media, marked ? from : undefined, marked ? to : undefined);
  };
  const pct = (t: number) => (duration > 0 ? Math.max(0, Math.min(100, (t / duration) * 100)) : 0);
  const seekOnBar = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width > 0 && duration > 0) seekSourceVideo(((e.clientX - box.left) / box.width) * duration);
  };
  const keysRef = { markIn, markOut };
  useEffect(() => {
    if (media.still) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if (k !== 'i' && k !== 'o') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (k === 'i') keysRef.markIn();
      else keysRef.markOut();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });
  useEffect(() => {
    const video = sourceVideo;
    const pauseWhenHidden = () => { if (document.hidden) video?.pause(); };
    const closeWithEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      sourcePreview.close();
    };
    document.addEventListener('visibilitychange', pauseWhenHidden);
    document.addEventListener('keydown', closeWithEscape, true);
    return () => {
      video?.pause();
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      document.removeEventListener('keydown', closeWithEscape, true);
    };
  }, []);

  const reportPlayback = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = e.currentTarget;
    setClockNow({ time: video.currentTime, duration: Number.isFinite(video.duration) ? video.duration : 0 });
    onPlaybackChange({
      mediaId: media.id,
      time: video.currentTime,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      playing: !video.paused && !video.ended,
    });
  };

  return (
    <div className="source-preview">
      <div className="source-preview-header">
        <span title={media.name}>Mídia · {media.name}</span>
        <button type="button" className="btn small" onClick={sourcePreview.close} onKeyDown={(e) => e.code === 'Space' && e.stopPropagation()}>
          Voltar à timeline
        </button>
        <FullscreenButton source onClick={enterFullscreen} />
      </div>
      {!media.still && !failed && !fullscreen && (
        <div className="source-marks" data-testid="source-marks">
          {marked ? (
            <div className="source-range" data-testid="source-range">
              <div className="source-range-bar" title="O pedaço marcado (em azul). Clique para ir a esse ponto." onPointerDown={seekOnBar}>
                <i className="piece" style={{ left: `${pct(from)}%`, width: `${Math.max(0, pct(to) - pct(from))}%` }} />
                <i className="head" style={{ left: `${pct(clockNow.time)}%` }} />
              </div>
              <span className="source-range-text">
                Pedaço de {clock(from)} até {clock(to)} · {length(Math.max(0, to - from))}
              </span>
            </div>
          ) : (
            <span className="source-marks-hint" data-testid="source-marks-hint">
              Quer só um pedaço? Pare no ponto e marque o início e o fim.
            </span>
          )}
          <div className="source-marks-buttons">
            <button type="button" className={`btn small ${mark.in !== null ? 'on' : ''}`} title="O pedaço começa onde o vídeo está agora (tecla I)" onClick={markIn} data-testid="source-in">
              Marcar início
            </button>
            <button type="button" className={`btn small ${mark.out !== null ? 'on' : ''}`} title="O pedaço termina onde o vídeo está agora (tecla O)" onClick={markOut} data-testid="source-out">
              Marcar fim
            </button>
            <button
              type="button"
              className="btn small primary"
              title={marked ? 'Põe só o pedaço marcado no fim da faixa Vídeo' : 'Põe o vídeo todo no fim da faixa Vídeo'}
              onClick={add}
              data-testid="source-add-part"
            >
              {Icon.plus} {marked ? 'Pôr o pedaço na linha do tempo' : 'Pôr o vídeo inteiro'}
            </button>
            <button
              type="button"
              className="btn small"
              title={`Põe ${marked ? 'o pedaço' : 'o vídeo'} começando na agulha, numa linha de cima da faixa Vídeo: ele aparece por cima do vídeo que está embaixo`}
              onClick={addOnTop}
              data-testid="source-add-on-top"
            >
              {Icon.plus} Por cima, na agulha
            </button>
            {marked && (
              <button type="button" className="btn small ghost" onClick={() => setMark({ in: null, out: null })} title="Tirar as marcas" aria-label="Tirar as marcas" data-testid="source-clear-marks">
                ✕
              </button>
            )}
          </div>
        </div>
      )}
      {failed ? (
        <div role="status" className="empty">Não consegui abrir esta mídia na prévia.</div>
      ) : media.still ? (
        <img className="source-preview-image" src={mediaUrl(media.path)} alt={media.name}
          data-testid="source-preview-image" onError={() => setFailed(true)} />
      ) : (
        <video
          ref={rememberVideo}
          src={mediaUrl(path)}
          controls={!fullscreen}
          playsInline
          preload="auto"
          aria-label={media.name}
          data-testid="source-preview-video"
          onTimeUpdate={reportPlayback}
          onLoadedMetadata={reportPlayback}
          onDurationChange={reportPlayback}
          onPlay={reportPlayback}
          onPause={reportPlayback}
          onEnded={reportPlayback}
          onKeyDown={(e) => {
            if (e.code === 'Space' || e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') e.stopPropagation();
          }}
          onError={() => {
            if (path === media.path) setFailed(true);
            else {
              proxies.markBroken(path);
              setPath(media.path);
            }
          }}
        />
      )}
    </div>
  );
}
