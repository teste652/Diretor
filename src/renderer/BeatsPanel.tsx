// Batidas de um som, em Propriedades: achar, acertar (metade, dobro, adiantar, atrasar) e tirar. Elas aparecem em risquinhos
// no clipe, puxam o ímã da agulha e dos clipes e servem para pôr várias camadas uma em cada batida.
import { useState } from 'react';
import { doubleBeats, halveBeats, tempoOf } from '../core/beats';
import type { AudioClip, VideoClip } from '../core/model';
import { findBeatsOf } from './sounds';
import { session } from './store';
import { Icon, run } from './ui';

export function BeatsField({ clip: c }: { clip: AudioClip | VideoClip }) {
  const [busy, setBusy] = useState(false);
  const m = session.view.media.find((x) => x.id === c.mediaId);
  if (!m?.hasAudio) return null;
  const beats = m.beats;
  const put = (next: number[] | null, label: string) => run([{ op: 'setBeats', mediaId: m.id, beats: next }], label);
  const step = 1 / session.view.settings.fps;
  const move = (by: number) => put(beats!.map((t) => t + by).filter((t) => t >= 0 && t <= m.duration), by < 0 ? 'Adiantar as batidas' : 'Atrasar as batidas');
  return (
    <div className="field sfx-field" data-testid="beats-field">
      <label title="Marca na música onde cai cada batida. A agulha e os clipes grudam nelas.">Batidas</label>
      {beats ? (
        <div className="beats-tools">
          <div className="row">
            <span className="hint" data-testid="beats-summary">
              {String(tempoOf(beats)).replace('.', ',')} por minuto
            </span>
            <button className="btn small icon" title="Tirar as batidas" aria-label="Tirar as batidas" onClick={() => put(null, 'Tirar as batidas')} data-testid="beats-remove">
              {Icon.trash}
            </button>
          </div>
          <div className="row wrap">
            <button className="btn small" title="Uma batida a cada duas" onClick={() => put(halveBeats(beats), 'Metade das batidas')} disabled={beats.length < 4} data-testid="beats-half">
              Metade
            </button>
            <button className="btn small" title="Mais uma batida no meio de cada duas" onClick={() => put(doubleBeats(beats), 'O dobro das batidas')} data-testid="beats-double">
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
