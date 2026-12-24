// Equalizador e tom de um pedaço com som, em Propriedades: ajustes prontos, graves, médios, agudos, os dois cortes e o tom.
// Cada mudança toca uns segundos do resultado (o mesmo som da prévia e do MP4).
import { useState } from 'react';
import { mergeTone, normalizeTone, TONE_LABEL, TONE_PRESETS, type SoundTone, type ToneKey, toneSummary } from '../core/audio/tone';
import type { AudioClip, VideoClip } from '../core/model';
import { listenSoundFx, stopSample, useSampleState } from './soundFx';
import { Slider } from './ShinePanel';
import { Icon, run } from './ui';

const same = (a: SoundTone | null | undefined, b: SoundTone | null | undefined) => JSON.stringify(normalizeTone(a ?? {})) === JSON.stringify(normalizeTone(b ?? {}));
/** Aberto num clipe, continua aberto no próximo escolhido. */
let wasOpen = false;

const ROWS: { key: ToneKey; help: string; min: number; max: number; step: number; unit: string; off: number }[] = [
  { key: 'low', help: 'O peso do som: bumbo, motor, trovão.', min: -24, max: 24, step: 0.5, unit: 'dB', off: 0 },
  { key: 'mid', help: 'O corpo do som: voz, guitarra.', min: -24, max: 24, step: 0.5, unit: 'dB', off: 0 },
  { key: 'high', help: 'O brilho do som: pratos, chiado, sopro.', min: -24, max: 24, step: 0.5, unit: 'dB', off: 0 },
  { key: 'pitch', help: 'Mais grave ou mais agudo, sem mudar o tempo. 12 é uma oitava.', min: -24, max: 24, step: 1, unit: 'st', off: 0 },
  { key: 'cutLow', help: 'Tira tudo o que é mais grave que isto. 20 é desligado.', min: 20, max: 4000, step: 10, unit: 'Hz', off: 20 },
  { key: 'cutHigh', help: 'Tira tudo o que é mais agudo que isto. 20000 é desligado.', min: 200, max: 20000, step: 100, unit: 'Hz', off: 20000 },
];

export function ToneField({ clip: c }: { clip: VideoClip | AudioClip }) {
  const [open, setOpen] = useState(wasOpen);
  const sample = useSampleState();
  const put = (patch: Partial<Record<ToneKey, number | null>> | null, label: string) => {
    if (same(mergeTone(c.tone, patch), c.tone)) return;
    if (run([{ op: 'updateClip', clipId: c.id, set: { tone: patch } }], label)) void listenSoundFx(c.id, c.soundFx ?? null);
  };
  /** Um ajuste pronto troca todos os campos. */
  const preset = (tone: SoundTone) => Object.fromEntries(ROWS.map((r) => [r.key, tone[r.key] ?? null])) as Partial<Record<ToneKey, number | null>>;
  return (
    <div data-testid="tone-field">
      <div className="field sfx-field">
        <label title="Graves, médios, agudos e o tom, só neste pedaço.">Equalizador e tom</label>
        <div className="row">
          <span className="hint sum" title={toneSummary(c.tone)} data-testid="tone-summary">
            {toneSummary(c.tone)}
          </span>
          <button
            className={`btn small ${open ? 'on' : ''}`}
            onClick={() => {
              wasOpen = !open;
              setOpen(wasOpen);
            }}
            data-testid="tone-open"
          >
            {open ? 'Fechar' : 'Ajustar'}
          </button>
        </div>
      </div>
      {open && (
        <div className="tone-panel">
          <div className="row tone-presets">
            <button className={`btn small ${c.tone ? '' : 'on'}`} title="O som como foi gravado" onClick={() => put(null, 'Som sem equalizador')} data-testid="tone-none">
              Normal
            </button>
            {TONE_PRESETS.map((x) => (
              <button key={x.id} className={`btn small ${same(x.tone, c.tone) ? 'on' : ''}`} title={x.hint} onClick={() => put(preset(x.tone), `Som: ${x.label}`)} data-testid={`tone-${x.id}`}>
                {x.label}
              </button>
            ))}
          </div>
          {ROWS.map((r) => (
            <Slider
              key={r.key}
              label={TONE_LABEL[r.key]}
              help={r.help}
              value={c.tone?.[r.key] ?? r.off}
              min={r.min}
              max={r.max}
              step={r.step}
              unit={r.unit}
              onCommit={(v) => put({ [r.key]: v }, TONE_LABEL[r.key])}
              onReset={() => put({ [r.key]: null }, `${TONE_LABEL[r.key]} normal`)}
              testId={`tone-${r.key}`}
            />
          ))}
          <button
            className="btn small"
            onClick={() => (sample === 'idle' ? void listenSoundFx(c.id, c.soundFx ?? null) : stopSample())}
            title="Toca uns segundos deste pedaço, a partir da agulha"
            data-testid="tone-listen"
          >
            {sample === 'idle' ? Icon.play : Icon.pause} {sample === 'loading' ? 'Preparando…' : sample === 'playing' ? 'Parar' : 'Ouvir'}
          </button>
        </div>
      )}
    </div>
  );
}
