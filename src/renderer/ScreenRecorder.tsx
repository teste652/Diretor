// Gravar a tela: escolher a tela ou a janela, o som e o microfone; contagem de 3 e o Diretor sai da frente. O Parar fica
// num quadrinho no canto da tela. No fim, o vídeo entra na Mídia (src/main/screenRecord.ts guarda e converte).

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ScreenSource } from '../main/screenRecord';
import { importPaths } from './MediaPanel';
import { pages } from './pages';
import { fmtTime, session } from './store';
import { showToast } from './ui';
import './screen-recorder.css';

type State = { step: 'off' } | { step: 'pick' } | { step: 'count'; left: number } | { step: 'rec' } | { step: 'save' };
let state: State = { step: 'off' };
const listeners = new Set<() => void>();
const set = (s: State) => {
  state = s;
  for (const fn of listeners) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export const openScreenRecorder = () => {
  if (state.step === 'off') set({ step: 'pick' });
};
const close = () => {
  if (state.step === 'pick') set({ step: 'off' });
};

const WINDOWS = navigator.userAgent.includes('Windows');
/** O computador faz isto pela placa de vídeo quando dá; o VP8 é o que sempre existe. */
const TYPES = ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

interface Options {
  sound: boolean;
  mic: boolean;
  fps: 30 | 60;
}
let options: Options | null = null;

/** Junta o som do computador e o microfone numa faixa só. */
function mix(streams: MediaStream[]): { track: MediaStreamTrack | null; close: () => void } {
  const withSound = streams.filter((s) => s.getAudioTracks().length);
  if (!withSound.length) return { track: null, close: () => {} };
  const ctx = new AudioContext({ sampleRate: 48_000 });
  const out = ctx.createMediaStreamDestination();
  for (const s of withSound) ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks())).connect(out);
  return { track: out.stream.getAudioTracks()[0], close: () => void ctx.close() };
}

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function record(source: ScreenSource, o: Options): Promise<void> {
  const api = window.diretor!;
  const project = session.loads;
  const streams: MediaStream[] = [];
  const stopAll = () => streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  let sound: ReturnType<typeof mix> | null = null;
  let started = false;
  try {
    const chosen = await api.screenChoose(source.id, o.sound);
    if (chosen.error) throw new Error(chosen.error);
    const shown = await navigator.mediaDevices.getDisplayMedia({
      // O tamanho de verdade da tela: sem pedir, o Chromium entrega uma cópia menor e o texto miúdo borra.
      video: { width: { ideal: 7680 }, height: { ideal: 4320 }, frameRate: { ideal: o.fps, max: o.fps } },
      audio: o.sound && WINDOWS,
    });
    streams.push(shown);
    let noMic = false;
    if (o.mic)
      try {
        streams.push(await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }));
      } catch {
        noMic = true;
      }
    if (noMic) throw new Error('Não consegui usar o microfone. Confira se ele está ligado, ou desmarque Microfone.');
    for (let left = 3; left > 0; left--) {
      set({ step: 'count', left });
      await wait(1000);
      if (state.step !== 'count') return;
    }
    const begin = await api.screenStart();
    if (begin.error) throw new Error(begin.error);
    started = true;
    set({ step: 'rec' });
    sound = mix(streams);
    const video = shown.getVideoTracks()[0];
    const { width = 1920, height = 1080 } = video.getSettings();
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    // Tela tem texto miúdo: qualidade alta, conforme o tamanho.
    const rec = new MediaRecorder(new MediaStream([video, ...(sound.track ? [sound.track] : [])]), { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: Math.min(60e6, Math.max(8e6, width * height * o.fps * 0.2)), audioBitsPerSecond: 192_000 });
    // Um pedaço por segundo vai para o disco, na ordem: uma gravação longa não enche a memória.
    let queue: Promise<unknown> = Promise.resolve();
    let lost = false;
    rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      queue = queue.then(async () => {
        if (!(await api.screenChunk(new Uint8Array(await e.data.arrayBuffer())))) lost = true;
      });
    };
    await new Promise<void>((done, bad) => {
      const off = api.onScreenStop(() => rec.state !== 'inactive' && rec.stop());
      rec.onstop = () => (off(), done());
      rec.onerror = () => (off(), bad(new Error('A gravação parou no meio.')));
      // A janela gravada foi fechada: acaba ali.
      video.addEventListener('ended', () => rec.state !== 'inactive' && rec.stop());
      rec.start(1000);
    });
    await queue;
    set({ step: 'save' });
    stopAll();
    const r = await api.screenFinish(o.fps);
    started = false;
    if ('error' in r) throw new Error(r.error);
    if (lost) showToast('Faltou espaço no disco: um pedaço da gravação se perdeu.', true);
    if (session.loads !== project) return showToast(`O projeto mudou. A gravação está em ${r.path}`, false, { ms: 9000 });
    if (pages.get() !== 'editar' && pages.get() !== 'midia') pages.set('editar');
    if (await importPaths([r.path], { timeline: 'never' })) {
      const m = session.project.media.find((x) => x.path === r.path);
      showToast(`Gravação na Mídia${m ? ` (${fmtTime(m.duration)})` : ''}. O + dela põe na linha do tempo.`);
    }
  } catch (e) {
    if (started) await api.screenCancel();
    const why = e instanceof DOMException ? 'Não consegui gravar essa tela. Escolha outra janela, ou a tela inteira.' : e instanceof Error ? e.message : String(e);
    showToast(why, true, { ms: 6000 });
  } finally {
    stopAll();
    sound?.close();
    set({ step: 'off' });
  }
}

export function ScreenRecorder() {
  const s = useSyncExternalStore(subscribe, () => state);
  if (s.step === 'off' || s.step === 'rec') return null;
  if (s.step === 'pick') return <Picker />;
  return (
    <div className="modal-bg" data-testid="record-wait">
      {s.step === 'count' ? (
        <div className="rec-count" role="status">
          <b>{s.left}</b>
          <span>O Diretor vai sair da frente. O botão Parar fica no canto da tela.</span>
          <button className="btn" onClick={() => set({ step: 'off' })} data-testid="record-cancel">
            Cancelar
          </button>
        </div>
      ) : (
        <div className="rec-count" role="status">
          <span>Preparando a gravação...</span>
        </div>
      )}
    </div>
  );
}

function Picker() {
  const [list, setList] = useState<ScreenSource[] | null>(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const [o, setO] = useState<Options>(() => options ?? { sound: WINDOWS, mic: false, fps: session.project.settings.fps > 45 ? 60 : 30 });
  const change = (v: Partial<Options>) => setO((options = { ...o, ...v }));
  useEffect(() => {
    let on = true;
    const look = async () => {
      const r = await window.diretor?.screenSources();
      if (!on) return;
      if (!r || 'error' in r) return setError(r?.error ?? 'Esta versão do Diretor não grava a tela.');
      setList(r);
      setPick((p) => (r.some((x) => x.id === p) ? p : (r[0]?.id ?? '')));
    };
    void look();
    // Uma janela aberta depois também aparece.
    const again = setInterval(look, 4000);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      on = false;
      clearInterval(again);
      window.removeEventListener('keydown', key, true);
    };
  }, []);
  const source = list?.find((x) => x.id === pick);
  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && close()} data-testid="record-card">
      <div className="rec-card" role="dialog" aria-label="Gravar a tela">
        <h3>Gravar a tela</h3>
        {error && <p className="hint">{error}</p>}
        {!list && !error && <p className="hint">Procurando as telas e janelas...</p>}
        {list && (
          <div className="rec-grid">
            {list.map((x) => (
              <button key={x.id} className={`rec-tile ${x.id === pick ? 'on' : ''}`} title={x.name} onClick={() => setPick(x.id)} data-testid={`record-${x.kind}`}>
                <img src={x.thumb} alt="" draggable={false} />
                <span>{x.name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="rec-options">
          {WINDOWS && (
            <label title="O que estiver tocando no computador">
              <input type="checkbox" checked={o.sound} onChange={(e) => change({ sound: e.target.checked })} data-testid="record-sound" /> Som do computador
            </label>
          )}
          <label>
            <input type="checkbox" checked={o.mic} onChange={(e) => change({ mic: e.target.checked })} data-testid="record-mic" /> Microfone
          </label>
          <select value={o.fps} onChange={(e) => change({ fps: Number(e.target.value) as 30 | 60 })} title="60 fica mais liso; 30 pesa menos" data-testid="record-fps">
            <option value={30}>30 FPS</option>
            <option value={60}>60 FPS</option>
          </select>
          <button className="btn rec-last" onClick={close}>
            Cancelar
          </button>
          <button className="btn primary" disabled={!source} onClick={() => source && void record(source, o)} data-testid="record-start">
            Gravar
          </button>
        </div>
      </div>
    </div>
  );
}
