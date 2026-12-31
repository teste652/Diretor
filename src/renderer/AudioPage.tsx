// Tela "Áudio" (Shift+3): a forma de onda da voz (o som dos vídeos) na linha do
// tempo inteira, o volume do projeto medido em LUFS (o Confortável é −16; o das redes, −14; o Alto, −9) e
// o mixer. As próximas partes desta etapa (motor de áudio, Voz recomendada,
// cortar respirações, música) entram nesta mesma tela.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type AnimProp, type AudioClip, DEFAULT_AUDIO, DEFAULT_DUCK, GAIN_MAX_DB, GAIN_MIN_DB, isMusicClip, isSoundClip, isVoiceAudio, newId, type Project, projectDuration, type VideoClip } from '../core/model';

/** Os pedaços da faixa Voz: o som dos vídeos (menos os parados e os de som separado) e o áudio separado deles. */
const voicePieces = (p: Project) => p.clips.filter((c): c is VideoClip | AudioClip => (c.kind === 'video' && !c.freeze && !c.detachedAudio) || isVoiceAudio(p, c));
import { evalProp, propDef, sortedKeyframes } from '../core/properties';
import type { Op } from '../core/operations';
import { quietMusicTrack, speechOnTimeline } from '../core/audio/plan';
import { SAMPLE_RATE } from '../core/time';
import { importPaths } from './MediaPanel';
import { DENOISE, type Denoise, type VoiceSettings } from '../core/audio/voice';
import { audioSources } from '../core/export';
import { COMFORT_LUFS, COMFORT_MAX_BOOST_DB, LOUD_LUFS, LOUDNESS_TARGET, loudnessVerdict, VOLUME_MODES, volumeTarget, type VolumeMode } from '../core/export';
import { lufsBar } from '../core/waveform';
import { exportQueue, useExportQueue } from './exportQueue';
import { Switch, VOLUME_CHOICES } from './ExportPage';
import { togglePlay } from './Preview';
import { fmtTime, playback, session, usePlayback, useSession } from './store';
import { Icon, run, showToast } from './ui';
import { clipWaveGain, WaveCanvas, type WavePiece } from './Wave';
import { useWaves } from './waves';
import { LEAVE_CHOICES, MIN_CHOICES, breaths, useBreaths } from './breaths';
import { type BreathItem, zigzagCut, zigzagTail } from '../core/audio/breathCuts';
import { toSourceEven as toSource } from '../core/speed';
import { chosenSounds, clampVolume, fmtVolume } from '../core/audio/clipVolume';
import { ClipVolumeSlider } from './ClipVolume';
import { liveVolume, type LiveVolume, useAnyLiveVolume, useLiveVolume } from './liveVolume';
import { cursorAnchoredScroll, usePinchZoom } from './pinchZoom';
import { SoundFxGallery } from './SoundFxGallery';
import { fxSummary, soundFxGallery } from './soundFx';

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
    setSt({ state: 'measuring' });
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
  const volume = useExportQueue().prefs().volume;
  return (
    <div className="audio-page" data-testid="audio-page">
      <MixerPanel project={view} selected={s.selection.clipIds} />
      <section className="panel audio-main">
        <div className="audio-bar">
          <PlayButton />
          <VoiceButtons project={view} />
          <span className="spacer" />
          <LoudnessMeter st={loud} mode={volume} />
        </div>
        <VoiceLane project={view} selected={s.selection.clipIds} />
        <BreathReview project={view} />
      </section>
    </div>
  );
}

/** Andamento da Voz recomendada: quantos vídeos ainda estão sendo processados. */
function useFxPending(p: Project): number {
  const [list, setList] = useState<{ source: string; state: string }[]>([]);
  useEffect(() => {
    const off = window.diretor?.onAudioFx?.(setList);
    return () => {
      off?.();
    };
  }, []);
  const want = new Set(audioSources(p).filter((s) => s.fx).map((s) => s.source));
  return list.filter((x) => want.has(x.source) && (x.state === 'queued' || x.state === 'working')).length;
}

const setVoice = (v: Partial<VoiceSettings>, label = 'Voz recomendada') => run([{ op: 'setAudio', set: { voice: v } }], label);
const DENOISE_LABEL: Record<Denoise, string> = { off: 'Não', leve: 'Leve', forte: 'Forte' };

/** No alto: o botão Voz recomendada (um clique liga a cadeia toda) e o tirar ruído. */
function VoiceButtons({ project }: { project: Project }) {
  const v = (project.audio ?? DEFAULT_AUDIO).voice;
  const pending = useFxPending(project);
  return (
    <div className="voice-buttons">
      <button className={`btn ${v.on ? 'primary' : ''}`} onClick={() => setVoice({ on: !v.on })} title="Liga a limpeza da fala testada: tira graves e ruído, deixa a voz por igual, suaviza o “s” e dá presença. Cada parte pode ser desligada no mixer." data-testid="voice-toggle">
        {v.on ? '✓ ' : ''}Voz recomendada
      </button>
      <label className="voice-denoise" title="Quanto ruído de fundo tirar (ventilador, rua, chiado). Forte pode deixar a voz um pouco metálica.">
        <span>Tirar ruído:</span>
        <select value={v.denoise} onChange={(e) => setVoice({ denoise: e.target.value as Denoise }, 'Tirar ruído')} data-testid="voice-denoise">
          {DENOISE.map((d) => (
            <option key={d} value={d}>
              {DENOISE_LABEL[d]}
            </option>
          ))}
        </select>
      </label>
      <BreathButton project={project} />
      <SoundFxButton />
      {v.on && pending > 0 && (
        <span className="voice-busy" data-testid="voice-busy" title="Enquanto isso, a prévia toca o som original; a exportação espera ficar pronto.">
          Preparando a voz…
        </span>
      )}
    </div>
  );
}

/** Efeitos de som (eco, robô...) no pedaço escolhido: a mesma galeria do botão da linha do tempo. */
function SoundFxButton() {
  const isOpen = useSyncExternalStore(soundFxGallery.subscribe, soundFxGallery.get);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} className={`btn ${isOpen ? 'on' : ''}`} title="Eco, robô, esquilo, voz grave, telefone, distorcido... no pedaço escolhido" onClick={() => soundFxGallery.toggle()} data-testid="audio-sound-fx">
        {Icon.soundFx} Efeitos de som
      </button>
      <SoundFxGallery anchor={btn} />
    </>
  );
}

/** No mixer: a Voz recomendada e cada parte dela. */
function VoiceSection({ project }: { project: Project }) {
  const v = (project.audio ?? DEFAULT_AUDIO).voice;
  const part = (k: 'highpass' | 'compressor' | 'deesser' | 'presence', label: string, note: string) => (
    <Switch on={v[k]} disabled={!v.on} onChange={(x) => setVoice({ [k]: x })} label={label} note={note} testId={`voice-${k}`} />
  );
  return (
    <div className="voice-section" data-testid="voice-section">
      <Switch on={v.on} onChange={(x) => setVoice({ on: x })} label="Voz recomendada" note="A limpeza da fala que vai para a prévia e para o MP4." testId="voice-on" />
      {part('highpass', 'Tirar graves (abaixo de 80 Hz)', 'Ronco, vento e ar-condicionado.')}
      <Switch on={v.denoise !== 'off'} disabled={!v.on} onChange={(x) => setVoice({ denoise: x ? 'leve' : 'off' }, 'Tirar ruído')} label={`Tirar ruído${v.denoise === 'forte' ? ' (forte)' : v.denoise === 'leve' ? ' (leve)' : ''}`} note="Chiado e barulho de fundo constante." testId="voice-denoise-on" />
      {part('compressor', 'Compressor (voz por igual)', 'O baixinho sobe e o alto desce.')}
      {part('deesser', 'Suavizar o “s”', 'Tira o chiado do s e do x.')}
      {part('presence', 'Presença na voz', 'A voz mais na frente, mais clara.')}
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

function LoudnessMeter({ st, mode }: { st: Loudness; mode: VolumeMode }) {
  const target = volumeTarget(mode);
  let text = 'medindo…';
  let lufs: number | null = null;
  if (st.state === 'done') {
    lufs = st.lufs;
    text = lufs === null ? 'sem som' : fmtLufs(lufs);
  } else if (st.state === 'error') text = 'não medido';
  const verdict = loudnessVerdict(lufs, mode);
  return (
    <div
      className={`lufs ${st.state === 'measuring' ? 'busy' : ''}`}
      title={`Volume médio do vídeo inteiro (LUFS), medido no som que vai para a exportação. Confortável: ${COMFORT_LUFS} LUFS (som baixo sobe no máximo ${COMFORT_MAX_BOOST_DB} dB). Redes: ${LOUDNESS_TARGET.I} LUFS. Alto: ${LOUD_LUFS} LUFS. A escolha fica em "Volume ao exportar", no mixer.${st.state === 'error' ? ` (${st.message})` : ''}`}
      data-testid="lufs-meter"
    >
      <span className="lufs-text" data-testid="lufs-value">
        {text}
      </span>
      <span className="lufs-track">
        {target !== null && <i className="lufs-target" style={{ left: `${lufsBar(target) * 100}%` }} />}
        {lufs !== null && <i className="lufs-needle" style={{ left: `${lufsBar(lufs) * 100}%` }} />}
      </span>
      {/* A linha fica sempre (vazia enquanto mede): a faixa Voz embaixo não pula a cada edição. */}
      <small className="lufs-verdict">{verdict || '\u00a0'}</small>
    </div>
  );
}

export const fmtDb = (v: number) => (v <= GAIN_MIN_DB ? '−∞ dB' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(Math.abs(v) < 10 && v % 1 ? 1 : 0).replace('.', ',')} dB`);

/** Uma coluna do mixer: fader em dB (−60 a +12) e o M de mudo. O valor só grava ao soltar (um passo só no desfazer). */
function Strip({ name, db, muted, disabled, onDb, onMute, testId }: { name: string; db: number; muted: boolean; disabled?: boolean; onDb: (v: number) => void; onMute: () => void; testId: string }) {
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? db;
  const commit = () => {
    if (drag !== null && drag !== db) onDb(drag);
    setDrag(null);
  };
  return (
    <div className={`strip ${muted ? 'muted' : ''}`} data-testid={`strip-${testId}`}>
      <span className="strip-name">{name}</span>
      <input
        className="fader"
        type="range"
        min={GAIN_MIN_DB}
        max={GAIN_MAX_DB}
        step={0.5}
        value={shown}
        disabled={disabled}
        aria-label={`Volume: ${name}`}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onDoubleClick={() => onDb(0)}
        title="Arraste para mudar o volume (duplo clique volta a 0 dB). Acima de 0 dB, os picos são suavizados."
        data-testid={`fader-${testId}`}
      />
      <span className={`strip-value ${shown > 0 ? 'hot' : ''}`} data-testid={`value-${testId}`}>
        {fmtDb(shown)}
      </span>
      <button className={`mini ${muted ? 'on' : ''}`} title={muted ? 'Ativar o som' : 'Silenciar'} disabled={disabled} onClick={onMute} data-testid={`mute-${testId}`}>
        M
      </button>
    </div>
  );
}

/** O mixer: a faixa Voz (o som dos vídeos), o Geral, o som cruzado nas emendas e o volume na exportação. */
function MixerPanel({ project, selected }: { project: Project; selected: string[] }) {
  const q = useExportQueue();
  const track = project.tracks.find((t) => t.kind === 'video');
  const hasSound = voicePieces(project).some((c) => project.media.find((m) => m.id === c.mediaId)?.hasAudio);
  const audio = project.audio ?? DEFAULT_AUDIO;
  const music = project.tracks.find((t) => t.kind === 'audio');
  const hasMusicClips = project.clips.some((c) => isMusicClip(project, c) && !isSoundClip(project, c));
  const sounds = project.tracks.find((t) => t.kind === 'sounds');
  const hasSounds = project.clips.some((c) => isSoundClip(project, c));
  const quiet = quietMusicTrack(project);
  return (
    <section className="panel audio-mixer">
      <h3 title="Voz é o som de todos os vídeos; Música, a faixa de música; Geral, o vídeo inteiro. Para um pedaço só, clique nele (aparece o Volume do pedaço, aqui embaixo, e a linha amarela) ou use Volume em Propriedades, na tela Editar. A prévia toca exatamente o som que vai para o MP4.">Mixer</h3>
      <div className="strips">
        <Strip
          name="Voz"
          testId="voz"
          db={track?.gainDb ?? 0}
          muted={!!track?.muted}
          disabled={!track || !hasSound}
          onDb={(v) => track && run([{ op: 'updateTrack', trackId: track.id, set: { gainDb: v } }], 'Volume da voz')}
          onMute={() => track && run([{ op: 'updateTrack', trackId: track.id, set: { muted: !track.muted } }], track.muted ? 'Ativar áudio' : 'Silenciar áudio')}
        />
        <Strip
          name="Música"
          testId="musica"
          db={music?.gainDb ?? -12}
          muted={!!music?.muted}
          disabled={!music || !hasMusicClips}
          onDb={(v) => music && run([{ op: 'updateTrack', trackId: music.id, set: { gainDb: v } }], 'Volume da música')}
          onMute={() => music && run([{ op: 'updateTrack', trackId: music.id, set: { muted: !music.muted } }], music.muted ? 'Ativar música' : 'Silenciar música')}
        />
        {sounds && hasSounds && (
          <Strip
            name="Sons"
            testId="sons"
            db={sounds.gainDb}
            muted={sounds.muted}
            onDb={(v) => run([{ op: 'updateTrack', trackId: sounds.id, set: { gainDb: v } }], 'Volume dos sons')}
            onMute={() => run([{ op: 'updateTrack', trackId: sounds.id, set: { muted: !sounds.muted } }], sounds.muted ? 'Ativar sons' : 'Silenciar sons')}
          />
        )}
        <Strip
          name="Geral"
          testId="geral"
          db={audio.masterDb}
          muted={audio.masterDb <= GAIN_MIN_DB}
          disabled={!hasSound && !hasMusicClips && !hasSounds}
          onDb={(v) => run([{ op: 'setAudio', set: { masterDb: v } }], 'Volume geral')}
          onMute={() => run([{ op: 'setAudio', set: { masterDb: audio.masterDb <= GAIN_MIN_DB ? 0 : GAIN_MIN_DB } }], 'Volume geral')}
        />
      </div>
      {quiet && (
        <button
          className="btn"
          style={{ width: '100%', flex: 'none', margin: '10px 0' }}
          title="A Música começa em −12 dB para dar lugar à voz. Aqui não há voz: em 0 dB, a prévia e a exportação em Original ficam no volume da gravação."
          onClick={() => run([{ op: 'updateTrack', trackId: quiet.id, set: { gainDb: 0 } }], 'Volume da música')}
          data-testid="music-full"
        >
          Sem voz: pôr a música em 0 dB
        </button>
      )}
      <PieceVolume project={project} selected={selected} />
      <label className="field-row" title="Em cada emenda, o som de antes continua um pouquinho e o de depois começa um pouquinho antes, cruzados: a fala não estala nem para seco.">
        <span>Som cruzado nas emendas</span>
        <select
          value={audio.crossfadeMs}
          onChange={(e) => run([{ op: 'setAudio', set: { crossfadeMs: Number(e.target.value) } }], 'Som cruzado nas emendas')}
          data-testid="crossfade-select"
        >
          {[...new Set([0, 10, 30, 60, 90, 120, 150, audio.crossfadeMs])]
            .sort((x, y) => x - y)
            .map((v) => (
              <option key={v} value={v}>
                {v === 0 ? 'Sem' : `${v} ms`}
              </option>
            ))}
        </select>
      </label>
      <VoiceSection project={project} />
      <MusicSection project={project} />
      <div className="audio-volume">
        <span className="audio-volume-label">Volume ao exportar</span>
        <div className="seg" role="radiogroup" aria-label="Volume ao exportar">
          {VOLUME_MODES.map((v) => (
            <button
              key={v}
              className={q.prefs().volume === v ? 'on' : ''}
              role="radio"
              aria-checked={q.prefs().volume === v}
              onClick={() => exportQueue.setPrefs({ volume: v })}
              title={VOLUME_CHOICES[v].note}
              data-testid={`audio-volume-${v}`}
            >
              {VOLUME_CHOICES[v].label}
            </button>
          ))}
        </div>
        <small className="hint">{VOLUME_CHOICES[q.prefs().volume].note}{q.prefs().volume !== 'original' && ' O mixer muda só o equilíbrio entre os sons: o volume final é este.'}</small>
      </div>
    </section>
  );
}

/** O pedaço escolhido na faixa Voz ou Música (um só), que tem a linha amarela e o Volume do pedaço. */
function pieceOf(project: Project, selected: string[]): VideoClip | AudioClip | undefined {
  if (selected.length !== 1) return undefined;
  return project.clips.find((c): c is VideoClip | AudioClip => c.id === selected[0] && ((c.kind === 'video' && !c.freeze) || c.kind === 'audio'));
}

/**
 * Junto do mixer: a barrinha de Volume só do pedaço escolhido (a mesma de Propriedades, na tela Editar). Ela e a
 * linha amarela são o mesmo volume: arrastar uma move a outra, o número e a onda ao vivo. Com pontos, a barrinha
 * mostra (e muda) o valor no tempo da agulha. O fader Voz, acima, vale para todos os vídeos e não muda com a linha.
 */
function PieceVolume({ project, selected }: { project: Project; selected: string[] }) {
  const pb = usePlayback();
  const many = chosenSounds(project, selected);
  const c = many.length > 1 ? many[0] : pieceOf(project, selected);
  if (!c) return null;
  const pts = c.props.volume?.keyframes.length ?? 0;
  return (
    <div className="clip-volume-block" data-testid="piece-volume-block">
      {many.length > 1 ? (
        <h4 title="Todos sobem ou descem o mesmo tanto: a diferença entre eles fica como está. O número é o do primeiro.">Volume dos {many.length} sons escolhidos</h4>
      ) : (
        <h4 title="Só este pedaço. É o mesmo volume da linha amarela e do Volume em Propriedades (tela Editar).">Volume do pedaço</h4>
      )}
      <p className="clip-volume-name" title={c.name}>
        {c.kind === 'video' ? 'Vídeo' : isVoiceAudio(project, c) ? 'Áudio' : isSoundClip(project, c) ? 'Som' : 'Música'}: {c.name}
        {pts > 0 ? ` · ${pts} ${pts === 1 ? 'ponto' : 'pontos'} (valor no tempo da agulha)` : ''}
      </p>
      <ClipVolumeSlider clip={c} time={pb.time} testId="piece-volume" points={many.length < 2} />
      <p className="clip-volume-name" data-testid="piece-soundfx">
        Efeito de som: {fxSummary(c.soundFx)}
      </p>
    </div>
  );
}

const DUCK_DEPTHS = [-6, -9, -12, -15, -18, -24];

/** Música: importar e abaixar sozinha quando a pessoa fala (ducking). */
function MusicSection({ project }: { project: Project }) {
  const duck = (project.audio ?? DEFAULT_AUDIO).duck ?? DEFAULT_DUCK;
  const has = project.clips.some((c) => isMusicClip(project, c));
  return (
    <div className="music-section" data-testid="music-section">
      <h4>Música</h4>
      {!has && (
        <button className="btn" style={{ width: '100%' }} onClick={async () => importPaths((await window.diretor?.openMediaDialog()) ?? [])} data-testid="music-import">
          {Icon.music} Adicionar música (mp3, m4a, wav)
        </button>
      )}
      <Switch
        on={duck.on}
        onChange={(v) => run([{ op: 'setAudio', set: { duck: { on: v } } }], v ? 'Abaixar a música na fala' : 'Música sem abaixar')}
        label="Abaixar a música quando você fala"
        note="A música desce um pouco antes de cada fala e volta devagar nas pausas longas. A prévia toca igual ao MP4."
        testId="duck-switch"
      />
      {duck.on && (
        <label className="field-row" title="Quanto a música abaixa enquanto você fala.">
          <span>Quanto abaixa</span>
          <select value={duck.depthDb} onChange={(e) => run([{ op: 'setAudio', set: { duck: { depthDb: Number(e.target.value) } } }], 'Quanto a música abaixa')} data-testid="duck-depth">
            {[...new Set([...DUCK_DEPTHS, duck.depthDb])]
              .sort((x, y) => y - x)
              .map((v) => (
                <option key={v} value={v}>
                  {fmtDb(v)}
                </option>
              ))}
          </select>
        </label>
      )}
    </div>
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
  // O volume do pedaço enquanto a linha amarela ou a barrinha é arrastada: a onda encolhe junto, antes de soltar.
  const liveVol = useAnyLiveVolume();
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
  // Pinça no touchpad (ou Ctrl + roda do mouse): o tempo debaixo do cursor fica parado.
  const pinch = useRef({ zoom, pps });
  pinch.current = { zoom, pps };
  const zoomScroll = useRef<number | null>(null);
  usePinchZoom(scrollRef, (factor, clientX) => {
    const el = scrollRef.current;
    const cur = pinch.current;
    if (!el) return;
    const next = Math.min(64, Math.max(1, cur.zoom * factor));
    if (next === cur.zoom) return;
    const x = Math.min(el.clientWidth, Math.max(0, clientX - el.getBoundingClientRect().left));
    const pps = (cur.pps * next) / cur.zoom;
    zoomScroll.current = cursorAnchoredScroll(zoomScroll.current ?? el.scrollLeft, x, cur.pps, pps);
    // O próximo pedaço do gesto parte deste zoom, mesmo antes de a tela pintar.
    pinch.current = { zoom: next, pps };
    setZoom(next);
  });
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || zoomScroll.current === null) return;
    el.scrollLeft = zoomScroll.current;
    zoomScroll.current = null;
  }, [zoom]);
  // A faixa ocupa a altura que sobra (menos a régua e a barra de rolagem); com música, ela fica embaixo, menor.
  const hasMusic = project.clips.some((c) => isMusicClip(project, c));
  const fullH = Math.max(80, box.height - 44);
  const musicH = hasMusic ? Math.max(48, Math.round(fullH * 0.28)) : 0;
  const laneH = hasMusic ? fullH - musicH - 10 : fullH;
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

  // O quadro parado não tem som: não entra na onda da Voz. O áudio separado de um vídeo entra (e o vídeo mudo dele, não).
  const clips = voicePieces(project).filter((c) => c.start < t1 && c.start + c.duration > t0);
  const pieces = useMemo(() => {
    const out: WavePiece[] = [];
    for (const c of clips) {
      const m = project.media.find((x) => x.id === c.mediaId);
      const peaks = m?.hasAudio ? w.peaks(m.path) : undefined;
      if (!peaks) continue;
      const a = Math.max(c.start, t0);
      const b = Math.min(c.start + c.duration, t1);
      const vol = liveVol ? liveVolume.of(c.id)?.volume : undefined;
      out.push({ peaks, src0: toSource(c, a), src1: toSource(c, b), x: (a - t0) * pps, w: (b - a) * pps, gainAt: clipWaveGain(project, c, a, b, vol) });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, w.version(), t0, t1, pps, liveVol]);
  const pending = w.pending(project);
  // A linha do volume aparece no pedaço selecionado (voz, ou música quando a faixa dela está à vista).
  const volClip = pieceOf(project, selected);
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
        {pending > 0 && <span className="hint">Preparando a forma de onda… ({pending === 1 ? '1 arquivo' : `${pending} arquivos`})</span>}
        <span className="spacer" />
        {volClip ? (
          <span className="hint" data-testid="volume-hint">
            Linha amarela = volume: arraste. Clique duplo põe um ponto.
          </span>
        ) : (
          <span className="hint">Clique num pedaço para ver a linha do volume.</span>
        )}
        <span className="hint">Zoom</span>
        <input type="range" min={0} max={6} step={0.01} value={Math.log2(zoom)} onChange={(e) => setZoom(2 ** Number(e.target.value))} style={{ width: 120, accentColor: 'var(--accent)' }} title="Zoom (Ctrl + roda do mouse ou pinça no touchpad também)" data-testid="audio-zoom" />
      </div>
      <div className="voice-scroll" ref={scrollRef}>
        <div
          className="voice-inner"
          style={{ width: inner }}
          onPointerDown={(e) => {
            const t = seekAt(e.clientX);
            const y = e.clientY - (e.currentTarget as HTMLElement).getBoundingClientRect().top;
            const inMusic = hasMusic && y > 28 + laneH + 5;
            const pool = inMusic ? project.clips.filter((c) => isMusicClip(project, c)) : voicePieces(project);
            const hit = pool.find((c) => t >= c.start && t < c.start + c.duration);
            if (hit && (e.ctrlKey || e.metaKey || e.shiftKey)) {
              // Como na linha do tempo: junta ou tira o pedaço da escolha.
              session.setSelection({ clipIds: selected.includes(hit.id) ? selected.filter((x) => x !== hit.id) : [...selected, hit.id] });
              return;
            }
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
            <div key={c.id} className={`voice-clip ${selected.includes(c.id) ? 'selected' : ''}`} style={{ left: c.start * pps, width: Math.max(2, c.duration * pps), height: laneH }} title={c.name}>
              {c.soundFx && c.duration * pps > 40 && (
                <span className="voice-clip-fx" data-testid="voice-clip-fx">
                  {fxSummary(c.soundFx)}
                </span>
              )}
            </div>
          ))}
          <div className="voice-wave" style={{ left: box.left }}>
            <WaveCanvas width={Math.max(1, box.width)} height={laneH} pieces={pieces} color="rgba(134,190,255,0.9)" testId="voice-wave" />
          </div>
          <BreathMarks project={project} pps={pps} t0={t0} t1={t1} height={laneH} />
          {hasMusic && <MusicLane project={project} pps={pps} t0={t0} t1={t1} left={box.left} width={box.width} top={28 + laneH + 10} height={musicH} selected={selected} liveVol={liveVol} />}
          {volClip && (
            <VolumeLine
              key={volClip.id}
              clip={volClip}
              pps={pps}
              t0={t0}
              t1={t1}
              top={isMusicClip(project, volClip) ? 28 + laneH + 10 : 28}
              height={isMusicClip(project, volClip) ? musicH : laneH}
            />
          )}
          <div className="voice-playhead" style={{ left: pb.time * pps }} />
        </div>
      </div>
    </div>
  );
}

type VolLive = { mode: 'line'; delta: number; x: number } | { mode: 'kf'; id: string; t: number; v: number };

const VOL = propDef('volume')!;
const clampDb = clampVolume;
const fmtVol = fmtVolume;

/** O volume que a linha mostra durante um arraste (antes de virar operação). */
function lineVolume(ap: AnimProp, live: VolLive | null): AnimProp {
  if (!live) return ap;
  if (live.mode === 'line') return { value: clampDb(ap.value + live.delta), keyframes: ap.keyframes.map((k) => ({ ...k, v: clampDb(k.v + live.delta) })) };
  return { value: ap.value, keyframes: sortedKeyframes(ap.keyframes.map((k) => (k.id === live.id ? { ...k, t: live.t, v: live.v } : k))) };
}

/**
 * A linha do volume do pedaço selecionado, por cima da onda (em cima = mais alto, até +12 dB; embaixo =
 * sem som). Arrastar a linha sobe ou desce o volume do pedaço todo; clique duplo nela põe um ponto, e
 * com dois pontos o volume muda com o tempo. Arrastar um ponto o move; clique duplo num ponto o apaga.
 */
function VolumeLine({ clip: c, pps, t0, t1, top, height }: { clip: VideoClip | AudioClip; pps: number; t0: number; t1: number; top: number; height: number }) {
  const [live, setLiveState] = useState<VolLive | null>(null);
  const drag = useRef<{ mode: 'line' | 'kf'; id?: string; x0: number; y0: number; t0: number; v0: number; px: number } | null>(null);
  const ap: AnimProp = c.props.volume ?? { value: VOL.default, keyframes: [] };
  // A barrinha do Volume do pedaço sendo arrastada: a linha acompanha.
  const fromSlider = useLiveVolume(c.id);
  const shown = live ? lineVolume(ap, live) : fromSlider?.from === 'slider' ? fromSlider.volume : ap;
  // A onda e a barrinha acompanham a linha durante o arraste (e voltam ao volume gravado ao soltar ou ao trocar de pedaço).
  const setLive = (l: VolLive | null) => {
    setLiveState(l);
    if (l) liveVolume.set({ clipId: c.id, volume: lineVolume(ap, l), from: 'line' });
    else liveVolume.clear(c.id, 'line');
  };
  useEffect(() => () => liveVolume.clear(c.id, 'line'), [c.id]);
  const a = Math.max(c.start, t0);
  const b = Math.min(c.start + c.duration, t1);
  if (b <= a || height < 20) return null;
  const range = VOL.max - VOL.min;
  const yOf = (v: number) => ((VOL.max - v) / range) * height;
  const left = a * pps;
  const width = (b - a) * pps;
  const xOf = (local: number) => (c.start + local - a) * pps;
  // A curva amostrada a cada 3 px (mostra a suavização entre os pontos).
  let d = '';
  for (let x = 0; x <= width + 2.9; x += 3) {
    const xx = Math.min(x, width);
    d += `${d ? 'L' : 'M'}${xx.toFixed(1)},${yOf(evalProp(shown, a + xx / pps - c.start, VOL.default)).toFixed(1)}`;
  }
  const locked = () => {
    const tr = session.view.tracks.find((x) => x.id === c.trackId);
    if (tr?.locked) showToast('A faixa está travada.');
    return !!tr?.locked;
  };
  const down = (mode: 'line' | 'kf', id?: string) => (e: React.PointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0 || locked()) return;
    const k = id ? ap.keyframes.find((x) => x.id === id) : undefined;
    const px = e.clientX - ((e.currentTarget as Element).closest('svg') as SVGSVGElement).getBoundingClientRect().left;
    drag.current = { mode, id, x0: e.clientX, y0: e.clientY, t0: k?.t ?? 0, v0: k?.v ?? 0, px };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g) return;
    // Mexer no volume não leva a agulha junto (a faixa embaixo move a agulha com o botão apertado).
    e.stopPropagation();
    const dv = -((e.clientY - g.y0) / height) * range;
    if (g.mode === 'line') setLive({ mode: 'line', delta: Math.round(dv * 2) / 2, x: g.px });
    else {
      const t = Math.round(Math.min(c.duration, Math.max(0, g.t0 + (e.clientX - g.x0) / pps)) * 100) / 100;
      setLive({ mode: 'kf', id: g.id!, t, v: clampDb(g.v0 + dv) });
    }
  };
  const up = () => {
    const g = drag.current;
    drag.current = null;
    const l = live;
    setLive(null);
    if (!g || !l) return;
    if (l.mode === 'line') {
      if (Math.abs(l.delta) < 0.25) return;
      const ops: Op[] = ap.keyframes.length
        ? ap.keyframes.map((k) => ({ op: 'setKeyframe', clipId: c.id, prop: 'volume', t: k.t, v: clampDb(k.v + l.delta), keyframeId: k.id }))
        : [{ op: 'setProperty', clipId: c.id, prop: 'volume', value: clampDb(ap.value + l.delta) }];
      run(ops, 'Volume');
    } else {
      const k = ap.keyframes.find((x) => x.id === l.id);
      if (!k || (Math.abs(k.t - l.t) < 1e-6 && Math.abs(k.v - l.v) < 1e-6)) return;
      run([{ op: 'setKeyframe', clipId: c.id, prop: 'volume', t: l.t, v: l.v, keyframeId: l.id }], 'Ponto do volume');
    }
  };
  const addPoint = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (locked()) return;
    const x = e.clientX - (e.currentTarget.closest('svg') as SVGSVGElement).getBoundingClientRect().left;
    const local = Math.round(Math.min(c.duration, Math.max(0, a + x / pps - c.start)) * 100) / 100;
    run([{ op: 'setKeyframe', clipId: c.id, prop: 'volume', t: local, v: clampDb(evalProp(ap, local, VOL.default)), ease: 'linear', keyframeId: newId('kf') }], 'Ponto do volume');
  };
  const tip = live ? (live.mode === 'kf' ? { x: xOf(live.t), v: live.v } : { x: live.x, v: evalProp(shown, a + live.x / pps - c.start, VOL.default) }) : null;
  return (
    <svg className="volume-line" style={{ left, top, width, height }} width={width} height={height} data-testid="volume-line">
      <path d={d} className="hit" onPointerDown={down('line')} onPointerMove={move} onPointerUp={up} onDoubleClick={addPoint} data-testid="volume-path">
        <title>{`Volume: ${fmtVol(evalProp(ap, 0, VOL.default))}. Arraste para subir ou descer; clique duplo põe um ponto.`}</title>
      </path>
      <path d={d} className="line" />
      {shown.keyframes
        .filter((k) => c.start + k.t >= a - 0.001 && c.start + k.t <= b + 0.001)
        .map((k) => (
          <circle
            key={k.id}
            cx={xOf(k.t)}
            cy={yOf(k.v)}
            r={5}
            className={`dot ${live?.mode === 'kf' && live.id === k.id ? 'active' : ''}`}
            onPointerDown={down('kf', k.id)}
            onPointerMove={move}
            onPointerUp={up}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (!locked()) run([{ op: 'removeKeyframe', clipId: c.id, prop: 'volume', keyframeId: k.id }], 'Apagar ponto do volume');
            }}
            data-testid="volume-dot"
          >
            <title>{`${fmtVol(k.v)} em ${fmtTime(k.t)} do pedaço. Arraste para mudar; clique duplo apaga.`}</title>
          </circle>
        ))}
      {tip && (
        <text x={tip.x} y={Math.max(14, yOf(tip.v) - 9)} className="tip" textAnchor="middle">
          {fmtVol(tip.v)}
        </text>
      )}
    </svg>
  );
}

/** A faixa Música, embaixo da Voz: a forma de onda e, sombreado, onde ela abaixa porque há fala. */
function MusicLane({ project, pps, t0, t1, left, width, top, height, selected, liveVol }: { project: Project; pps: number; t0: number; t1: number; left: number; width: number; top: number; height: number; selected: string[]; liveVol: LiveVolume | null }) {
  const w = useWaves();
  const b = useBreaths();
  const clips = project.clips.filter((c): c is AudioClip => isMusicClip(project, c) && c.start < t1 && c.start + c.duration > t0);
  const pieces = useMemo(() => {
    const out: WavePiece[] = [];
    for (const c of clips) {
      const m = project.media.find((x) => x.id === c.mediaId);
      const peaks = m?.hasAudio ? w.peaks(m.path) : undefined;
      if (!peaks) continue;
      const a = Math.max(c.start, t0);
      const e = Math.min(c.start + c.duration, t1);
      const vol = liveVol ? liveVolume.of(c.id)?.volume : undefined;
      out.push({ peaks, src0: toSource(c, a), src1: toSource(c, e), x: (a - t0) * pps, w: (e - a) * pps, gainAt: clipWaveGain(project, c, a, e, vol) });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, w.version(), t0, t1, pps, liveVol]);
  const duck = (project.audio ?? DEFAULT_AUDIO).duck ?? DEFAULT_DUCK;
  const runs = useMemo(
    () => (duck.on ? speechOnTimeline(project, b.speech(project)).map(([s, e]) => [s / SAMPLE_RATE, e / SAMPLE_RATE] as const) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, b.version(), duck.on],
  );
  return (
    <>
      <span className="music-lane-name" style={{ left: left + 6, top: top + 2 }}>
        Música
      </span>
      {clips.map((c) => (
        <div key={c.id} className={`voice-clip music ${selected.includes(c.id) ? 'selected' : ''}`} style={{ left: c.start * pps, width: Math.max(2, c.duration * pps), top, height }} title={c.name}>
          {c.soundFx && c.duration * pps > 40 && <span className="voice-clip-fx">{fxSummary(c.soundFx)}</span>}
        </div>
      ))}
      <div className="voice-wave" style={{ left, top }}>
        <WaveCanvas width={Math.max(1, width)} height={height} pieces={pieces} color="rgba(201,182,255,0.85)" testId="music-lane-wave" />
      </div>
      {runs
        .filter(([s, e]) => e > t0 && s < t1)
        .map(([s, e]) => (
          <div key={s} className="duck-zone" style={{ left: s * pps, width: Math.max(2, (e - s) * pps), top, height }} title={`A música abaixa ${fmtDb(duck.depthDb)} aqui (fala)`} data-testid="duck-zone">
            <span>{fmtDb(duck.depthDb)}</span>
          </div>
        ))}
    </>
  );
}

/** Intervalo entre as marcas da régua: perto de 90 px entre elas. */
function tickStepFor(pps: number): number {
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]) if (s * pps >= 90) return s;
  return 3600;
}


const fmtSecs = (s: number) => {
  const neg = s < 0 ? '−' : '';
  const a = Math.abs(s);
  return a >= 60 ? `${neg}${Math.floor(a / 60)}:${String(Math.round(a % 60)).padStart(2, '0')}` : `${neg}${a.toFixed(2).replace('.', ',')} s`;
};
const KIND_LABEL = { breath: 'Respiração', pause: 'Pausa' } as const;

/** O botão do alto: abre a revisão (e a análise) das respirações e pausas. */
function BreathButton({ project }: { project: Project }) {
  const b = useBreaths();
  return (
    <button
      className={`btn ${b.isOpen() ? 'on' : ''}`}
      onClick={() => (b.isOpen() ? b.close() : b.open(project))}
      title="Acha as respirações (azul) e as pausas longas (cinza) na fala; você ouve, escolhe e corta todas de uma vez. A emenda fica com o som cruzado."
      data-testid="breath-toggle"
    >
      Cortar respirações
    </button>
  );
}

/** Marcas na faixa Voz: respiração (azul) e pausa (cinza); listradas quando vão ser cortadas. */
function BreathMarks({ project, pps, t0, t1, height }: { project: Project; pps: number; t0: number; t1: number; height: number }) {
  const b = useBreaths();
  if (!b.isOpen()) return null;
  const items = b.items(project).filter((it) => it.t1 > t0 && it.t0 < t1);
  return (
    <>
      {items.map((it) => (
        <div
          key={it.id}
          className={`breath-mark ${it.kind} ${b.isCut(it) ? 'cut' : 'keep'} ${b.focus() === it.id ? 'focus' : ''}`}
          style={{ left: it.cut[0] * pps, width: Math.max(3, (it.cut[1] - it.cut[0]) * pps), height }}
          title={`${KIND_LABEL[it.kind]} (${Math.round(it.conf * 100)}%): ${b.isCut(it) ? 'vai ser cortada' : 'fica'}`}
          onPointerDown={(e) => {
            e.stopPropagation();
            b.setFocus(it.id);
            playback.seek(Math.max(0, it.t0 - 0.5));
          }}
          data-testid="breath-mark"
        >
          <span className="breath-tag">{it.kind === 'breath' ? 'resp.' : 'pausa'}</span>
        </div>
      ))}
    </>
  );
}

let listenTimer = 0;
/** Toca de 1,5 s antes a 1 s depois de uma marca. */
function listen(it: BreathItem): void {
  clearInterval(listenTimer);
  playback.seek(Math.max(0, it.t0 - 1.5));
  playback.set({ playing: true });
  const end = it.t1 + 1;
  listenTimer = window.setInterval(() => {
    const st = playback.get();
    if (!st.playing || st.time >= end) {
      clearInterval(listenTimer);
      if (st.playing) playback.set({ playing: false });
    }
  }, 50);
}

/** A revisão: navegar, ouvir, manter ou cortar cada uma; o resumo; cortar as marcadas. */
function BreathReview({ project }: { project: Project }) {
  const b = useBreaths();
  if (!b.isOpen()) return null;
  const items = b.items(project);
  const pending = b.pending(project);
  const errors = b.errors(project);
  const idx = Math.max(0, items.findIndex((it) => it.id === b.focus()));
  const cur = items[idx];
  const nBreath = items.filter((it) => it.kind === 'breath' && b.isCut(it)).length;
  const nPause = items.filter((it) => it.kind === 'pause' && b.isCut(it)).length;
  const zig = b.zigzag();
  const { ops, saved } = b.ops(items, project);
  const go = (i: number) => {
    const it = items[Math.max(0, Math.min(items.length - 1, i))];
    if (!it) return;
    b.setFocus(it.id);
    playback.seek(Math.max(0, it.t0 - 0.5));
  };
  const crossfade = (project.audio ?? DEFAULT_AUDIO).crossfadeMs;
  const apply = () => {
    if (!ops.length) return;
    // No zigue-zague, ensaia o corte antes (a emenda que não encavala volta ao corte normal).
    const final = zig ? b.ops(items, project, true).ops : ops;
    if (run(final, `Cortar ${nBreath} respirações e ${nPause} pausas${zig ? ' (zigue-zague)' : ''}`)) b.setFocus(null);
  };
  return (
    <div className="breath-review" data-testid="breath-review">
      <div className="breath-bar">
        {pending > 0 ? (
          <span className="hint" data-testid="breath-busy">
            Procurando respirações e pausas…
          </span>
        ) : !items.length ? (
          <span className="hint">{errors.length ? `Não consegui analisar: ${errors[0]}` : 'Nenhuma respiração nem pausa longa entre as falas.'}</span>
        ) : (
          <>
            <strong data-testid="breath-current">
              {cur ? `${KIND_LABEL[cur.kind]} ${idx + 1} de ${items.length}` : ''}
            </strong>
            <button className="btn ghost icon" onClick={() => go(idx - 1)} title="Anterior" disabled={idx <= 0}>
              ‹
            </button>
            <button className="btn ghost icon" onClick={() => go(idx + 1)} title="Próxima" disabled={idx >= items.length - 1} data-testid="breath-next">
              ›
            </button>
            {cur && (
              <>
                <button className="btn" onClick={() => listen(cur)} data-testid="breath-listen">
                  {Icon.play} Ouvir
                </button>
                <button className={`btn ${!b.isCut(cur) ? 'on' : ''}`} onClick={() => b.set(cur, 'keep')} data-testid="breath-keep">
                  Manter
                </button>
                <button className={`btn ${b.isCut(cur) ? 'on' : ''}`} onClick={() => b.set(cur, 'cut')} data-testid="breath-cut">
                  Cortar
                </button>
              </>
            )}
            <label className="field-row inline" title="Em cada emenda, o fim da frase e o começo da próxima tocam juntos por este tempo, cruzados: a fala não para seco.">
              <span>Sobreposição</span>
              <select value={crossfade} onChange={(e) => run([{ op: 'setAudio', set: { crossfadeMs: Number(e.target.value) } }], 'Sobreposição nas emendas')} data-testid="breath-overlap">
                {[...new Set([0, 30, 60, 90, 120, 150, crossfade])]
                  .sort((x, y) => x - y)
                  .map((v) => (
                    <option key={v} value={v}>
                      {v} ms
                    </option>
                  ))}
              </select>
            </label>
            <label className="field-row inline" title="Quanto silêncio sobra entre uma fala e a outra em cada corte. Quase nada: a fala emenda direto (ritmo rápido). Natural: fica um respiro curto, sem parecer picotado.">
              <span>Pausa que fica</span>
              <select value={b.leave()} onChange={(e) => b.setLeave(Number(e.target.value))} data-testid="breath-leave">
                {LEAVE_CHOICES.map(([v, name]) => (
                  <option key={v} value={v}>
                    {name} ({v.toFixed(2).replace('.', ',')} s)
                  </option>
                ))}
              </select>
            </label>
            <label className="field-row inline" title="Corte menor que isto não é feito: tira quase nada do vídeo e deixa um pulinho na imagem.">
              <span>Não cortar menos de</span>
              <select value={b.minCut()} onChange={(e) => b.setMinCut(Number(e.target.value))} data-testid="breath-min">
                {MIN_CHOICES.map((v) => (
                  <option key={v} value={v}>
                    {v.toFixed(2).replace('.', ',')} s
                  </option>
                ))}
              </select>
            </label>
            <button
              className={`btn ${zig ? 'on' : ''}`}
              aria-pressed={zig}
              onClick={() => b.setZigzag(!zig)}
              title="Zigue-zague: a fala seguinte entra um pouquinho em cima do fim da anterior (o pedacinho antes da respiração continua tocando por baixo). Na linha do tempo, os pedaços ficam alternando entre duas linhas. A fala nunca para seco."
              data-testid="breath-zigzag"
            >
              Zigue-zague
            </button>
          </>
        )}
      </div>
      {items.length > 0 && (
        <div className="breath-summary">
          <span data-testid="breath-summary">
            {nBreath} {nBreath === 1 ? 'respiração' : 'respirações'} · {nPause} {nPause === 1 ? 'pausa' : 'pausas'} · vídeo <strong>{fmtSecs(-saved)}</strong>
          </span>
          <span className="spacer" />
          <button className="btn ghost" onClick={() => b.setAll(items, 'keep')}>
            Manter todas
          </button>
          <button className="btn ghost" onClick={() => b.setAll(items, null)}>
            Voltar às sugeridas
          </button>
          <button className="btn primary" disabled={!ops.length} onClick={apply} data-testid="breath-apply">
            Cortar {nBreath + nPause} marcadas
          </button>
        </div>
      )}
      {cur && <SeamPreview project={project} item={cur} crossfade={crossfade} zigzag={zig ? { tail: zigzagTail(cur, project.settings.fps), from: zigzagCut(project, cur)[0] } : null} />}
    </div>
  );
}

/**
 * Como fica a emenda: antes (com a respiração ou a pausa) e depois (as falas emendadas, com o som cruzado). No
 * zigue-zague (`zigzag` = quanto o fim da frase continua por baixo, s), o depois mostra as duas linhas encavaladas.
 */
function SeamPreview({ project, item, crossfade, zigzag }: { project: Project; item: BreathItem; crossfade: number; zigzag: { tail: number; from: number } | null }) {
  const w = useWaves();
  const c = project.clips.find((x) => x.id === item.clipId);
  const m = c && (c.kind === 'video' || c.kind === 'audio') ? project.media.find((x) => x.id === c.mediaId) : undefined;
  const peaks = m ? w.peaks(m.path) : undefined;
  const W = 640;
  const pad = 0.8;
  const a = item.t0 - pad;
  const z = item.t1 + pad;
  const span = z - a;
  const pps = W / span;
  if (!c || (c.kind !== 'video' && c.kind !== 'audio') || !peaks) return null;
  const src = (t: number) => toSource(c, t);
  const before = [{ peaks, src0: src(a), src1: src(z), x: 0, w: W }];
  const leftW = (item.cut[0] - a) * pps;
  const rightW = (z - item.cut[1]) * pps;
  const after = [
    { peaks, src0: src(a), src1: src(item.cut[0]), x: 0, w: leftW },
    { peaks, src0: src(item.cut[1]), src1: src(z), x: leftW, w: rightW },
  ];
  const removed = item.cut[1] - item.cut[0];
  const hl0 = item.b0 ?? item.t0;
  const hl1 = item.b1 ?? item.t1;
  return (
    <div className="seam" data-testid="seam-preview">
      <h4>Como fica a emenda ({KIND_LABEL[item.kind].toLowerCase()})</h4>
      <div className="seam-row">
        <span className="seam-label">Antes</span>
        <div className="seam-wave" style={{ width: W }}>
          <WaveCanvas width={W} height={56} pieces={before} color="rgba(134,190,255,0.85)" />
          <div className={`seam-hl ${item.kind}`} style={{ left: (hl0 - a) * pps, width: Math.max(2, (hl1 - hl0) * pps) }}>
            <small>
              {item.kind === 'breath' ? 'respiração' : 'pausa'} ({fmtSecs(hl1 - hl0)})
            </small>
          </div>
        </div>
      </div>
      {zigzag ? (
        <div className="seam-row">
          <span className="seam-label">Depois</span>
          <div className="seam-wave seam-zigzag" style={{ width: W }} data-testid="seam-zigzag">
            {/* Em cima, a fala seguinte (entrando um pouco antes); embaixo, a frase de antes continuando por baixo dela. */}
            <WaveCanvas width={W} height={27} pieces={[{ ...after[1], x: (zigzag.from - a) * pps }]} color="rgba(134,190,255,0.85)" />
            <WaveCanvas width={W} height={27} pieces={[{ ...after[0], src1: src(item.cut[0] + zigzag.tail), w: leftW + zigzag.tail * pps }]} color="rgba(134,190,255,0.85)" />
            <div className="seam-x" style={{ left: (zigzag.from - a) * pps, width: Math.max(2, (item.cut[0] + zigzag.tail - zigzag.from) * pps) }}>
              <small>zigue-zague {fmtSecs(item.cut[0] + zigzag.tail - zigzag.from)}</small>
            </div>
            <div className="seam-saved" style={{ left: (zigzag.from - a) * pps + rightW + 6 }}>
              {fmtSecs(-(item.cut[1] - zigzag.from))}
            </div>
          </div>
        </div>
      ) : (
      <div className="seam-row">
        <span className="seam-label">Depois</span>
        <div className="seam-wave" style={{ width: W }}>
          <WaveCanvas width={W} height={56} pieces={after} color="rgba(134,190,255,0.85)" />
          <div className="seam-x" style={{ left: leftW - (crossfade / 2000) * pps, width: Math.max(2, (crossfade / 1000) * pps) }}>
            <small>× {crossfade} ms</small>
          </div>
          <div className="seam-saved" style={{ left: leftW + rightW + 6 }}>
            {fmtSecs(-removed)}
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
