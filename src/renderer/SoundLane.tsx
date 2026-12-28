// O áudio na linha do tempo: em que faixa ele vale (voz, som ou música) e a troca do arquivo de uma fala por outra
// gravação, com a pergunta do que fazer com o que vem depois quando a duração muda.

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { type AudioClip, type MediaItem, newId, type SoundLane, soundLaneOf } from '../core/model';
import { type Op, swapDuration } from '../core/operations';
import { pushAfter } from '../core/ripple';
import { round } from '../core/time';
import type { MenuItem } from './ContextMenu';
import { importPaths } from './MediaPanel';
import { revealClip } from './reveal';
import { playback, session } from './store';
import { run, showToast } from './ui';

const LANES: { id: SoundLane; put: string; use: string; label: string; title: string }[] = [
  { id: 'voice', put: 'Pôr como voz', use: 'Usar como voz', label: 'Voz', title: 'Fala ou narração: a música abaixa sozinha enquanto ela toca' },
  { id: 'music', put: 'Pôr como música', use: 'Usar como música', label: 'Música', title: 'Abaixa sozinha quando tem fala' },
  { id: 'sounds', put: 'Pôr como som', use: 'Usar como som', label: 'Som', title: 'Efeito: não abaixa e tem o próprio volume' },
];

/** O menu do áudio na Mídia: voz e som entram na agulha; a música, depois da última. */
export const putSoundItems = (m: MediaItem, addMusic: (m: MediaItem) => void): MenuItem[] =>
  LANES.map((l) => ({
    label: l.put,
    title: l.title,
    testId: `media-menu-put-${l.id}`,
    act: () => {
      if (l.id === 'music') return addMusic(m);
      const id = newId('aud');
      if (!run([{ op: 'addClip', clip: { kind: 'audio', track: l.id, id, mediaId: m.id, start: round(playback.get().time) } }], `${l.put}: ${m.name}`)) return;
      session.setSelection({ clipIds: [id] });
      revealClip(id);
    },
  }));

/** Os áudios escolhidos (ou só este) mudam de faixa, com o volume, os pontos e os efeitos deles. */
function useAs(clip: AudioClip, lane: SoundLane): void {
  const p = session.project;
  const chosen = session.selection.clipIds;
  const ids = (chosen.includes(clip.id) ? chosen : [clip.id]).filter((id) => {
    const c = p.clips.find((x) => x.id === id);
    return c?.kind === 'audio' && soundLaneOf(p, c) !== lane;
  });
  if (ids.length && run(ids.map((clipId): Op => ({ op: 'updateClip', clipId, set: { track: lane } })), LANES.find((l) => l.id === lane)!.use)) setTimeout(() => revealClip(clip.id), 60);
}

export const laneMenu = (clip: AudioClip): { label: string; testId: string; act: () => void }[] => [
  ...LANES.filter((l) => l.id !== soundLaneOf(session.view, clip)).map((l) => ({ label: l.use, testId: `clip-menu-use-${l.id}`, act: () => useAs(clip, l.id) })),
  { label: 'Trocar o arquivo…', testId: 'clip-menu-swap-sound', act: () => void pickSound(clip) },
];

/** Propriedades do áudio: voz, música ou som. */
export function SoundLaneField({ clip }: { clip: AudioClip }) {
  const now = soundLaneOf(session.view, clip);
  return (
    <div className="field">
      <label title="Muda de faixa sem perder o volume nem os efeitos">Vale como</label>
      <div className="seg" role="radiogroup" aria-label="Vale como">
        {LANES.map((l) => (
          <button key={l.id} type="button" role="radio" aria-checked={now === l.id} className={now === l.id ? 'on' : ''} title={l.title} onClick={() => useAs(clip, l.id)} data-testid={`sound-lane-${l.id}`}>
            {l.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- trocar a gravação ----------
type Ask = { clipId: string; media: MediaItem; delta: number };
let asking: Ask | null = null;
const listeners = new Set<() => void>();
const ask = {
  get: () => asking,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  set(v: Ask | null) {
    asking = v;
    for (const fn of listeners) fn();
  },
};

const secs = (v: number) => `${Math.abs(v).toFixed(1).replace('.', ',')} s`;

/** Escolhe um arquivo do computador e põe no lugar deste. */
export async function pickSound(clip: AudioClip): Promise<void> {
  const path = (await window.diretor?.openMediaDialog('audio'))?.[0];
  if (!path || !(await importPaths([path], { timeline: 'never' }))) return;
  const media = session.project.media.filter((m) => m.path === path && m.hasAudio).at(-1);
  if (media) replaceSound(clip.id, media);
  else showToast('Este arquivo não tem som.', true);
}

/** A música mantém o trecho e a duração; a fala e o som passam a tocar o arquivo novo inteiro, do mesmo começo. */
export function replaceSound(clipId: string, media: MediaItem): void {
  const p = session.project;
  const c = p.clips.find((x) => x.id === clipId);
  if (c?.kind !== 'audio') return;
  if (soundLaneOf(p, c) === 'music') return void run([{ op: 'swapMedia', clipId, mediaId: media.id }], 'Trocar a mídia');
  const delta = swapDuration(p, c, media.id) - c.duration;
  if (Math.abs(delta) >= 0.05 && pushAfter(p, c.start + c.duration, delta, clipId).length) ask.set({ clipId, media, delta });
  else swap(clipId, media, delta, false);
}

function swap(clipId: string, media: MediaItem, delta: number, push: boolean): void {
  if (!run([{ op: 'swapMedia', clipId, mediaId: media.id, whole: true, ...(push ? { push } : {}) }], 'Trocar o áudio')) return;
  if (Math.abs(delta) >= 0.05) showToast(`O arquivo novo tem ${secs(delta)} a ${delta > 0 ? 'mais' : 'menos'}.${push ? ' O que vem depois andou junto.' : ''}`);
}

export function SwapSoundDialog() {
  const s = useSyncExternalStore(ask.subscribe, ask.get);
  return s ? <SwapSoundAsk s={s} /> : null;
}

function SwapSoundAsk({ s }: { s: Ask }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const go = (push: boolean) => {
    ask.set(null);
    swap(s.clipId, s.media, s.delta, push);
  };
  const more = s.delta > 0;
  return (
    <dialog ref={ref} className="ph-confirm" aria-labelledby="swap-sound-title" onCancel={(e) => (e.preventDefault(), ask.set(null))} onKeyDown={(e) => e.stopPropagation()} data-testid="swap-sound">
      <div className="ph-confirm-box">
        <strong id="swap-sound-title" className="ph-confirm-title">
          O arquivo novo tem {secs(s.delta)} a {more ? 'mais' : 'menos'}
        </strong>
        <p>{more ? 'Empurrar o que vem depois, para nada ficar por cima?' : 'Puxar o que vem depois, para não sobrar um vão?'} A música fica no lugar.</p>
        <div className="ph-confirm-actions">
          <button type="button" className="btn" onClick={() => ask.set(null)} data-testid="swap-sound-cancel">
            Cancelar
          </button>
          <button type="button" className="btn" onClick={() => go(false)} data-testid="swap-sound-stay">
            Deixar no lugar
          </button>
          <button type="button" className="btn primary" onClick={() => go(true)} data-testid="swap-sound-push">
            {more ? 'Empurrar' : 'Puxar'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
