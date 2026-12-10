import { useEffect, useState } from 'react';
import type { MediaItem } from '../core/model';
import { proxies } from './proxies';
import { sourcePreview } from './sourcePreview';
import { showToast } from './ui';
import { mediaUrl } from './video';

let sourceVideo: HTMLVideoElement | null = null;
const rememberVideo = (video: HTMLVideoElement | null) => { sourceVideo = video; };

export function toggleSourceVideo(): boolean {
  if (!sourceVideo) return false;
  if (sourceVideo.paused) void sourceVideo.play().catch(() => showToast('Não consegui reproduzir esta mídia.', true));
  else sourceVideo.pause();
  return true;
}

export function SourceVideoPreview({ media }: { media: MediaItem }) {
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

  return (
    <div className="source-preview">
      <div className="source-preview-header">
        <span title={media.name}>Mídia · {media.name}</span>
        <button type="button" className="btn small" onClick={sourcePreview.close} onKeyDown={(e) => e.code === 'Space' && e.stopPropagation()}>
          Voltar à timeline
        </button>
      </div>
      {failed ? (
        <div role="status" className="empty">Não consegui abrir este vídeo na prévia.</div>
      ) : (
        <video
          ref={rememberVideo}
          src={mediaUrl(path)}
          controls
          playsInline
          preload="auto"
          aria-label={media.name}
          data-testid="source-preview-video"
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
