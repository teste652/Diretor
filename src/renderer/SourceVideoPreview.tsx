import { useEffect, useState } from 'react';
import type { MediaItem } from '../core/model';
import { FullscreenButton } from './FullscreenPreview';
import { proxies } from './proxies';
import { sourcePreview } from './sourcePreview';
import { showToast } from './ui';
import { mediaUrl } from './video';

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
