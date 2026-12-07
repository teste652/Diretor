// Tela "Áudio" (Shift+3): a forma de onda da voz (o som dos vídeos) na linha do
// tempo inteira, o volume do projeto medido em LUFS (o padrão das redes é −14) e
// o mixer. As próximas partes desta etapa (motor de áudio, Voz recomendada,
// cortar respirações, música) entram nesta mesma tela.
import { useEffect, useMemo, useRef, useState } from 'react';
import { type Project, projectDuration, type VideoClip } from '../core/model';
import { LOUDNESS_TARGET } from '../core/export';
import { lufsBar } from '../core/waveform';
import { exportQueue, useExportQueue } from './exportQueue';
import { Switch } from './ExportPage';
import { togglePlay } from './Preview';
import { fmtTime, playback, session, usePlayback, useSession } from './store';
import { Icon, run } from './ui';
import { WaveCanvas, type WavePiece } from './Wave';
import { useWaves } from './waves';

type Loudness = { state: 'idle' | 'measuring' } | { state: 'done'; lufs: number | null } | { state: 'error'; message: string };

/** Pedidos de medida desta tela (números longe dos da exportação, que conta a partir de 1). */
let measureSeq = 1_000_000;

/**
 * Volume do projeto em LUFS, medido pelo mesmo ffmpeg que a exportação usa (o mesmo som),
 * um pouco depois da última mudança. Mudou de novo no meio: a medida anterior é cancelada.
 */
function useLoudness(p: Project): Loudness {
  const [st, setSt] = useState<Loudness>({ state: 'idle' });
  useEffect(() => {
    const api = window.diretor;
    if (!api?.exportLoudness || !p.clips.length) {
      setSt({ state: 'done', lufs: null });
      return;
    }
    let id = 0;
    let alive = true;
    const timer = setTimeout(() => {
      id = ++measureSeq;
      setSt({ state: 'measuring' });
      api
        .exportLoudness(id, p, p.settings.fps)
        .then((r) => {
          if (!alive || 'cancelled' in r) return;
          if ('error' in r) setSt({ state: 'error', message: r.error });
          else setSt({ state: 'done', lufs: r.measure ? r.measure.input_i : null });
        })
        .catch(() => alive && setSt({ state: 'error', message: 'Não consegui medir o volume.' }));
    }, 900);
    return () => {
      alive = false;
      clearTimeout(timer);
      if (id) void api.exportLoudnessCancel(id);
    };
  }, [p]);
  return st;
}

const fmtLufs = (v: number) => `${v.toFixed(1).replace('.', ',').replace('-', '−')} LUFS`;

export function AudioPage() {
  const s = useSession();
  const view = s.view;
  const loud = useLoudness(view);
  return (
    <div className="audio-page" data-testid="audio-page">
      <MixerPanel project={view} />
      <section className="panel audio-main">
        <div className="audio-bar">
          <PlayButton />
          <span className="spacer" />
          <LoudnessMeter st={loud} />
        </div>
        <VoiceLane project={view} selected={s.selection.clipIds} />
      </section>
    </div>
  );
}

function PlayButton() {
  const pb = usePlayback();
  const p = session.view;
  return (
    <div className="audio-transport">
      <button className="btn ghost icon" title="Reproduzir (Espaço)" onClick={() => togglePlay()} data-testid="audio-play">
        {pb.playing ? Icon.pause : Icon.play}
      </button>
      <span className="time">
        {fmtTime(pb.time, p.settings.fps)} / {fmtTime(projectDuration(p), p.settings.fps)}
      </span>
    </div>
  );
}

function LoudnessMeter({ st }: { st: Loudness }) {
  const target = LOUDNESS_TARGET.I;
  let text = 'medindo…';
  let lufs: number | null = null;
  if (st.state === 'done') {
    lufs = st.lufs;
    text = lufs === null ? 'sem som' : fmtLufs(lufs);
  } else if (st.state === 'error') text = 'não medido';
  const off = lufs === null ? null : lufs - target;
  const verdict =
    off === null ? '' : Math.abs(off) <= 1 ? 'no volume das redes' : off < 0 ? `${Math.abs(off).toFixed(0)} dB abaixo das redes` : `${off.toFixed(0)} dB acima das redes`;
  return (
    <div
      className={`lufs ${st.state === 'measuring' ? 'busy' : ''}`}
      title={`Volume médio do vídeo inteiro (LUFS), medido no som que vai para a exportação. As redes tocam por volta de ${target} LUFS; a opção "Volume das redes", ligada, acerta isso ao exportar.${st.state === 'error' ? ` (${st.message})` : ''}`}
      data-testid="lufs-meter"
    >
      <span className="lufs-text" data-testid="lufs-value">
        {text}
      </span>
      <span className="lufs-track">
        <i className="lufs-target" style={{ left: `${lufsBar(target) * 100}%` }} />
        {lufs !== null && <i className="lufs-needle" style={{ left: `${lufsBar(lufs) * 100}%` }} />}
      </span>
      {verdict && <small className="lufs-verdict">{verdict}</small>}
    </div>
  );
}

/** O mixer: por enquanto a faixa da voz (o som dos vídeos) e o volume das redes na exportação. */
function MixerPanel({ project }: { project: Project }) {
  const q = useExportQueue();
  const videos = project.clips.filter((c): c is VideoClip => c.kind === 'video');
  const audible = videos.filter((c) => project.media.find((m) => m.id === c.mediaId)?.hasAudio);
  const allMuted = audible.length > 0 && audible.every((c) => c.muted);
  const volumes = [...new Set(audible.map((c) => Math.round(c.volume * 100)))];
  const vol = volumes.length === 1 ? volumes[0] : null;
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? vol ?? 100;
  const setAll = (v: number) => {
    if (!audible.length) return;
    run(
      audible.map((c) => ({ op: 'updateClip', clipId: c.id, set: { volume: v / 100 } }) as const),
      'Volume da voz',
    );
  };
  return (
    <section className="panel audio-mixer">
      <h3>Mixer</h3>
      <div className="strips">
        <div className={`strip ${allMuted ? 'muted' : ''}`} data-testid="strip-voz">
          <span className="strip-name">Voz</span>
          <input
            className="fader"
            type="range"
            min={0}
            max={100}
            step={1}
            value={shown}
            disabled={!audible.length}
            aria-label="Volume da voz"
            onChange={(e) => setDrag(Number(e.target.value))}
            onPointerUp={() => {
              if (drag !== null && drag !== vol) setAll(drag);
              setDrag(null);
            }}
            onKeyUp={() => {
              if (drag !== null && drag !== vol) setAll(drag);
              setDrag(null);
            }}
            data-testid="fader-voz"
          />
          <span className="strip-value">{vol === null && drag === null ? 'vários' : `${shown}%`}</span>
          <button
            className={`mini ${allMuted ? 'on' : ''}`}
            title={allMuted ? 'Ativar o som dos vídeos' : 'Silenciar o som dos vídeos'}
            disabled={!audible.length}
            onClick={() => run(audible.map((c) => ({ op: 'updateClip', clipId: c.id, set: { muted: !allMuted } }) as const), allMuted ? 'Ativar áudio' : 'Silenciar áudio')}
            data-testid="mute-voz"
          >
            M
          </button>
        </div>
      </div>
      <p className="hint">O som dos vídeos do projeto. O volume vale para todos os pedaços; para um só, selecione o pedaço e use Propriedades na tela Editar.</p>
      <Switch
        on={q.prefs().loudness}
        onChange={(v) => exportQueue.setPrefs({ loudness: v })}
        label={`Volume das redes (−${Math.abs(LOUDNESS_TARGET.I)} LUFS)`}
        note="Ao exportar, o volume do vídeo fica como o das redes (o medidor no alto mostra quanto falta)."
        testId="audio-loudness-switch"
      />
    </section>
  );
}

/**
 * A faixa Voz: a forma de onda de todos os pedaços de vídeo, com a régua, a agulha e o zoom. Clicar
 * move a agulha (e seleciona o pedaço). Só a parte à vista é desenhada.
 */
function VoiceLane({ project, selected }: { project: Project; selected: string[] }) {
  const w = useWaves();
  const pb = usePlayback();
  const total = Math.max(1, projectDuration(project));
  const scrollRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 800, left: 0, height: 300 });
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const el = scrollRef.current!;
    const ro = new ResizeObserver(() => setBox((b) => ({ ...b, width: el.clientWidth, height: el.clientHeight })));
    ro.observe(el);
    const onScroll = () => setBox((b) => ({ ...b, left: el.scrollLeft }));
    el.addEventListener('scroll', onScroll);
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
    };
  }, []);
  const pps = (Math.max(200, box.width - 2) / total) * zoom;
  // A faixa ocupa a altura que sobra (menos a régua e a barra de rolagem).
  const laneH = Math.max(80, box.height - 44);
  const inner = total * pps;
  const t0 = box.left / pps;
  const t1 = (box.left + box.width) / pps;
  // Tocando com zoom, a régua acompanha a agulha.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !pb.playing || zoom === 1) return;
    const x = pb.time * pps;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - 40);
  }, [pb.time, pb.playing, pps, zoom]);

  const clips = project.clips.filter((c): c is VideoClip => c.kind === 'video' && c.start < t1 && c.start + c.duration > t0);
  const pieces = useMemo(() => {
    const out: WavePiece[] = [];
    for (const c of clips) {
      const m = project.media.find((x) => x.id === c.mediaId);
      const peaks = m?.hasAudio ? w.peaks(m.path) : undefined;
      if (!peaks) continue;
      const a = Math.max(c.start, t0);
      const b = Math.min(c.start + c.duration, t1);
      out.push({ peaks, src0: c.in + (a - c.start), src1: c.in + (b - c.start), x: (a - t0) * pps, w: (b - a) * pps, gain: c.muted ? 0.12 : c.volume });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, w.version(), t0, t1, pps]);
  const pending = w.pending(project);
  const step = tickStepFor(pps);
  const ticks: number[] = [];
  for (let t = Math.floor(t0 / step) * step; t <= t1; t += step) if (t >= 0) ticks.push(Math.round(t * 1000) / 1000);

  const seekAt = (clientX: number) => {
    const el = scrollRef.current!;
    const x = clientX - el.getBoundingClientRect().left + el.scrollLeft;
    const t = Math.max(0, Math.min(total, x / pps));
    playback.seek(t);
    return t;
  };
  return (
    <div className="voice">
      <div className="voice-head">
        <span className="voice-name">Voz</span>
        {pending > 0 && <span className="hint">Preparando a forma de onda… ({pending === 1 ? '1 vídeo' : `${pending} vídeos`})</span>}
        <span className="spacer" />
        <span className="hint">Zoom</span>
        <input type="range" min={0} max={6} step={0.01} value={Math.log2(zoom)} onChange={(e) => setZoom(2 ** Number(e.target.value))} style={{ width: 120, accentColor: 'var(--accent)' }} data-testid="audio-zoom" />
      </div>
      <div className="voice-scroll" ref={scrollRef}>
        <div
          className="voice-inner"
          style={{ width: inner }}
          onPointerDown={(e) => {
            const t = seekAt(e.clientX);
            const hit = project.clips.find((c) => c.kind === 'video' && t >= c.start && t < c.start + c.duration);
            session.setSelection({ clipIds: hit ? [hit.id] : [] });
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => e.buttons === 1 && seekAt(e.clientX)}
        >
          <div className="voice-ruler">
            {ticks.map((t) => (
              <div key={t} className="tick" style={{ left: t * pps }}>
                {fmtTime(t)}
              </div>
            ))}
          </div>
          {clips.map((c) => (
            <div key={c.id} className={`voice-clip ${selected.includes(c.id) ? 'selected' : ''}`} style={{ left: c.start * pps, width: Math.max(2, c.duration * pps), height: laneH }} title={c.name} />
          ))}
          <div className="voice-wave" style={{ left: box.left }}>
            <WaveCanvas width={Math.max(1, box.width)} height={laneH} pieces={pieces} color="rgba(134,190,255,0.9)" testId="voice-wave" />
          </div>
          <div className="voice-playhead" style={{ left: pb.time * pps }} />
        </div>
      </div>
    </div>
  );
}

/** Intervalo entre as marcas da régua: perto de 90 px entre elas. */
function tickStepFor(pps: number): number {
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]) if (s * pps >= 90) return s;
  return 3600;
}
