// Batidas de um som, em Propriedades: achar, acertar (metade, dobro, adiantar, atrasar) e tirar. Elas aparecem em risquinhos
// no clipe, puxam o ímã da agulha e dos clipes e servem para pôr várias camadas uma em cada batida.
import { useState } from 'react';
import { doubleBeats, doubleForce, halveBeats, strongBeats, tempoOf } from '../core/beats';
import type { AudioClip, VideoClip } from '../core/model';
import { findBeatsOf, findWordsOf } from './sounds';
import { session } from './store';
import { Icon, run } from './ui';

export function BeatsField({ clip: c }: { clip: AudioClip | VideoClip }) {
  const [busy, setBusy] = useState(false);
  const m = session.view.media.find((x) => x.id === c.mediaId);
  if (!m?.hasAudio) return null;
  const beats = m.beats;
  const force = m.beatForce;
  const put = (next: number[] | null, label: string, nextForce?: number[]) => run([{ op: 'setBeats', mediaId: m.id, beats: next, ...(next && nextForce?.length === next.length ? { force: nextForce } : {}) }], label);
  const step = 1 / session.view.settings.fps;
  const move = (by: number) => {
    const kept = beats!.map((t, i) => ({ t: t + by, f: force?.[i] })).filter((b) => b.t >= 0 && b.t <= m.duration);
    put(kept.map((b) => b.t), by < 0 ? 'Adiantar as batidas' : 'Atrasar as batidas', force ? kept.map((b) => b.f!) : undefined);
  };
  const strong = beats ? strongBeats(force, beats.length).filter(Boolean).length : 0;
  return (
    <div className="field sfx-field" data-testid="beats-field">
      <label title="Marca na música onde cai cada batida. A agulha e os clipes grudam nelas.">Batidas</label>
      {beats ? (
        <div className="beats-tools">
          <div className="row">
            <span className="hint" data-testid="beats-summary">
              {String(tempoOf(beats)).replace('.', ',')} por minuto
              {strong > 0 && <span title="As batidas em que o grave bate mais forte (o risco alto e a linha mais clara). Bom lugar para cortar e pôr efeito.">{` · ${strong} fortes`}</span>}
            </span>
            <button className="btn small icon" title="Tirar as batidas" aria-label="Tirar as batidas" onClick={() => put(null, 'Tirar as batidas')} data-testid="beats-remove">
              {Icon.trash}
            </button>
          </div>
          <div className="row wrap">
            <button className="btn small" title="Uma batida a cada duas" onClick={() => put(halveBeats(beats), 'Metade das batidas', force && halveBeats(force))} disabled={beats.length < 4} data-testid="beats-half">
              Metade
            </button>
            <button className="btn small" title="Mais uma batida no meio de cada duas" onClick={() => put(doubleBeats(beats), 'O dobro das batidas', force && doubleForce(force))} data-testid="beats-double">
              Dobro
            </button>
            <button className="btn small icon" title="Adianta todas em 1 quadro" aria-label="Adiantar as batidas" onClick={() => move(-step)} data-testid="beats-earlier">
              ‹
            </button>
            <button className="btn small icon" title="Atrasa todas em 1 quadro" aria-label="Atrasar as batidas" onClick={() => move(step)} data-testid="beats-later">
              ›
            </button>
          </div>
        </div>
      ) : (
        <button
          className="btn small"
          disabled={busy}
          title="Ouve a música inteira e marca onde cai cada batida"
          onClick={async () => {
            setBusy(true);
            await findBeatsOf(c.id);
            setBusy(false);
          }}
          data-testid="beats-find"
        >
          {busy ? 'Ouvindo a música…' : 'Achar batidas'}
        </button>
      )}
    </div>
  );
}

/** Onde começa cada palavra da voz: marca no clipe, puxa o ímã e deixa acertar os títulos (várias camadas escolhidas). */
export function WordStartsField({ clip: c }: { clip: AudioClip | VideoClip }) {
  const [busy, setBusy] = useState(false);
  const m = session.view.media.find((x) => x.id === c.mediaId);
  if (!m?.hasAudio) return null;
  const words = m.wordStarts;
  return (
    <div className="field sfx-field" data-testid="words-field">
      <label title="Marca onde cada palavra começa, só pelo som (não escreve o texto). Com música alta por cima, algumas marcas são da música. A agulha e os títulos grudam nelas.">Palavras</label>
      {words ? (
        <div className="row">
          <span className="hint" data-testid="words-summary">
            {words.length} {words.length === 1 ? 'começo marcado' : 'começos marcados'}
          </span>
          <button className="btn small icon" title="Tirar as marcas das palavras" aria-label="Tirar as marcas das palavras" onClick={() => run([{ op: 'setWordStarts', mediaId: m.id, words: null }], 'Tirar o começo das palavras')} data-testid="words-remove">
            {Icon.trash}
          </button>
        </div>
      ) : (
        <button
          className="btn small"
          disabled={busy}
          title="Ouve o som inteiro e marca onde cada palavra começa"
          onClick={async () => {
            setBusy(true);
            await findWordsOf(c.id);
            setBusy(false);
          }}
          data-testid="words-find"
        >
          {busy ? 'Ouvindo…' : 'Achar o começo das palavras'}
        </button>
      )}
    </div>
  );
}
