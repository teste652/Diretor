// Ver as partes: o vídeo de uma parte (etapa do rascunho ou trecho do roteiro) tocando em tela grande, em volta,
// com ← → para passar de uma parte para outra e, embaixo, o ajuste escrito daquela parte. Igual ao print grande do
// roteiro, só que com o vídeo andando. A imagem é a da própria prévia (espelhada), então o som também é o dela.
// Roda, pinça ou + − dão zoom dentro do quadro (o formato não muda); arrastar move o vídeo aproximado.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fmtClock } from '../core/storyboard';
import { ZOOM_STEP, ZoomControls, useFrameZoom, zoomKeyOf } from './frameZoom';
import { pages } from './pages';
import { type Peek, peek, playback } from './store';
import { isTextEntry } from './timelineLogic';
import { Icon } from './ui';

export interface ViewerPart {
  id: string;
  /** "2. Câmera chegando" */
  title: string;
  start: number;
  end: number;
  /** Uma observação curta ao lado do tempo (ex.: "ainda na fila"). */
  hint?: string;
  /** O projeto que a prévia mostra nesta parte (uma etapa do rascunho que ainda está na fila). */
  peek?: Peek | null;
  /** Os clipes que a parte mexe (escolhidos ao fechar, para ajustar à mão). */
  clipIds?: string[];
}

/** Numa parte curta, começa um pouco antes para ver a mudança chegando. */
const LEAD = 0.4;

/** Espelha o canvas da prévia num <video> (captureStream); sem isso, copia o canvas a cada quadro. */
function useMirror(video: React.RefObject<HTMLVideoElement | null>, canvas: React.RefObject<HTMLCanvasElement | null>): void {
  useEffect(() => {
    const src = document.querySelector<HTMLCanvasElement>('[data-testid=preview-canvas]');
    const v = video.current;
    if (!src || !v) return;
    try {
      const stream = src.captureStream();
      v.srcObject = stream;
      void v.play().catch(() => undefined);
      return () => {
        stream.getTracks().forEach((t) => t.stop());
        v.srcObject = null;
      };
    } catch {
      // Sem captureStream: desenha a prévia num canvas próprio.
      v.hidden = true;
      const out = canvas.current;
      if (!out) return;
      out.hidden = false;
      let raf = 0;
      const tick = () => {
        if (out.width !== src.width || out.height !== src.height) {
          out.width = src.width;
          out.height = src.height;
        }
        out.getContext('2d')?.drawImage(src, 0, 0);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }
  }, [video, canvas]);
}

export function PartViewer({
  parts,
  id,
  ratio,
  note,
  onNote,
  placeholder,
  onPick,
  label,
  onDone,
}: {
  parts: ViewerPart[];
  id: string;
  /** Largura / altura do vídeo. */
  ratio: number;
  note: (id: string) => string;
  onNote: (id: string, text: string) => void;
  placeholder: string;
  onPick: (id: string | null) => void;
  /** "Parte" ou "Trecho", para quem lê a tela. */
  label: string;
  /** Roteiro montado: o "Tudo pronto" também fica aqui, para quem confere trecho por trecho e chega ao fim. */
  onDone?: () => void;
}) {
  const i = Math.max(0, parts.findIndex((p) => p.id === id));
  const part = parts[i];
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const range = useRef({ from: 0, to: 0 });
  const screenRef = useRef<HTMLDivElement>(null);
  // Zoom dentro do quadro; soltar depois de arrastar o vídeo aproximado não pausa.
  const z = useFrameZoom(screenRef);
  useMirror(videoRef, canvasRef);

  const restart = () => {
    playback.set({ playing: false });
    playback.seek(range.current.from);
    playback.set({ playing: true });
  };
  const toggle = () => {
    const next = !pausedRef.current;
    pausedRef.current = next;
    setPaused(next);
    if (next) playback.set({ playing: false });
    else {
      const t = playback.get().time;
      if (t < range.current.from || t >= range.current.to - 1e-3) playback.seek(range.current.from);
      playback.set({ playing: true });
    }
  };

  // Na tela Motion 3D, quem desenha tocando é a vista dela: a prévia volta para a tela Editar.
  useEffect(() => {
    if (pages.get() === 'motion') pages.set('editar');
    return () => {
      playback.set({ playing: false });
      peek.set(null);
    };
  }, []);

  // Cada parte toca em volta: do começo (um pouco antes, se for curta) ao fim, e de novo.
  useEffect(() => {
    if (!part) return;
    peek.set(part.peek ?? null);
    const lead = part.end - part.start > 1 ? 0 : Math.min(LEAD, part.start);
    range.current = { from: part.start - lead, to: Math.max(part.end, part.start - lead + 0.2) };
    pausedRef.current = false;
    setPaused(false);
    restart();
    const t = window.setInterval(() => {
      if (pausedRef.current) return;
      const st = playback.get();
      // No fim da parte (ou do vídeo, onde a prévia para sozinha): de novo do começo.
      if (!st.playing || st.time >= range.current.to - 1e-3) restart();
    }, 30);
    return () => window.clearInterval(t);
  }, [part?.id, part?.start, part?.end, part?.peek]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onPick(null);
      else if (isTextEntry(e.target as HTMLElement | null)) {
        // Enter na caixa do ajuste: guarda e vai para a próxima parte.
        if (e.key !== 'Enter' || e.target !== noteRef.current) return;
        onPick(i < parts.length - 1 ? parts[i + 1].id : null);
      } else if (e.key === 'ArrowLeft' && i > 0) onPick(parts[i - 1].id);
      else if (e.key === 'ArrowRight' && i < parts.length - 1) onPick(parts[i + 1].id);
      else if (e.code === 'Space') toggle();
      else if (zoomKeyOf(e)) z.key(zoomKeyOf(e)!);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [i, parts, onPick, z.key]);

  if (!part) return null;
  const asked = !!note(part.id).trim();
  return createPortal(
    <div className="sb-zoom part-view" role="dialog" aria-modal="true" aria-label={`${label} ${i + 1} de ${parts.length}: ${part.title}`} onClick={() => onPick(null)} data-testid="part-view">
      <figure onClick={(e) => e.stopPropagation()} style={{ ['--ar' as string]: String(ratio) }}>
        <div
          ref={screenRef}
          className={`part-screen zoom-frame ${z.zoom.s > 1 ? 'zoomed' : ''}`}
          style={{ aspectRatio: String(ratio) }}
          onPointerDown={z.onPointerDown}
          onClick={() => !z.moved() && toggle()}
          title={`${paused ? 'Tocar (Espaço)' : 'Pausar (Espaço)'} · roda do mouse ou pinça: zoom`}
          data-testid="part-screen"
        >
          <div className="zoom-layer" style={{ transform: z.transform }}>
            <video ref={videoRef} muted playsInline data-testid="part-video" />
            <canvas ref={canvasRef} hidden />
          </div>
          {paused && <span className="part-paused">{Icon.play}</span>}
          <ZoomControls zoom={z.zoom} onIn={() => z.by(ZOOM_STEP)} onOut={() => z.by(1 / ZOOM_STEP)} onReset={z.reset} />
        </div>
        <figcaption>
          <button className="btn ghost icon small" disabled={i === 0} onClick={() => onPick(parts[i - 1].id)} title={`${label} anterior (←)`} data-testid="part-prev">
            ←
          </button>
          <button className="btn ghost icon small" onClick={toggle} title={paused ? 'Tocar (Espaço)' : 'Pausar (Espaço)'} data-testid="part-play">
            {paused ? Icon.play : Icon.pause}
          </button>
          <span>
            <b data-testid="part-title">{part.title}</b>{' '}
            <span className="hint">
              · {fmtClock(part.start)}–{fmtClock(part.end)} · {i + 1} de {parts.length}
              {part.hint ? ` · ${part.hint}` : ''}
            </span>
          </span>
          <button className="btn ghost icon small" disabled={i === parts.length - 1} onClick={() => onPick(parts[i + 1].id)} title={`Próxima ${label.toLowerCase()} (→)`} data-testid="part-next">
            →
          </button>
          <button className="btn ghost small" onClick={() => onPick(null)} data-testid="part-close">
            Fechar
          </button>
          {onDone && (
            <button className="btn primary small" onClick={onDone} title="O vídeo está como você quer: faz o vídeo final (pergunta antes)" data-testid="part-done">
              {Icon.check} Tudo pronto
            </button>
          )}
        </figcaption>
        <input
          ref={noteRef}
          className={`input part-note ${asked ? 'asked' : ''}`}
          placeholder={placeholder}
          value={note(part.id)}
          onChange={(e) => onNote(part.id, e.target.value)}
          title="Enter guarda e passa para a próxima"
          data-testid="part-note"
        />
      </figure>
    </div>,
    document.body,
  );
}
