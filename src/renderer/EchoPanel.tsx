// Eco numa frase, em Propriedades: qual trecho da fala se repete e como a cauda cai. O trecho também se arrasta na
// barrinha do clipe, na linha do tempo.
import { fxSpan } from '../core/clipFx';
import { ECHO_LIMITS, type EchoKey, type EchoPatch } from '../core/audio/echo';
import type { AudioClip, VideoClip } from '../core/model';
import { playback, session, useMarks } from './store';
import { Slider } from './ShinePanel';
import { snapToFrame } from '../core/time';
import { markedRange } from './timelineLogic';
import { NumberField, run } from './ui';

const ROWS: { key: EchoKey; label: string; help: string; step: number; unit: string }[] = [
  { key: 'times', label: 'Repetições', help: 'Quantas vezes a frase se repete.', step: 1, unit: '×' },
  { key: 'gap', label: 'Intervalo', help: 'De quanto em quanto tempo ela se repete.', step: 0.05, unit: 's' },
  { key: 'volume', label: 'Volume', help: 'O volume da primeira repetição, comparado com a fala.', step: 1, unit: 'dB' },
  { key: 'drop', label: 'Queda', help: 'Quanto cada repetição é mais baixa que a de antes.', step: 1, unit: 'dB' },
  { key: 'muffle', label: 'Abafar', help: 'Tira os agudos das repetições, como se viessem de longe.', step: 5, unit: '%' },
];

export function EchoField({ clip: c }: { clip: VideoClip | AudioClip }) {
  const e = c.echo;
  const marked = markedRange(useMarks());
  const fps = session.view.settings.fps;
  const put = (echo: EchoPatch | null, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { echo } }], label);
  /** O trecho marcado que cai neste clipe (s do clipe). */
  const inside = marked && ([Math.max(0, marked[0] - c.start), Math.min(c.duration, marked[1] - c.start)] as const);
  const mark = inside && inside[1] - inside[0] >= 0.05 ? inside : null;
  const start = () => {
    // Sem trecho marcado: o segundo que começa na agulha (ou no começo do clipe).
    const local = playback.get().time - c.start;
    const from = mark ? mark[0] : local > 0 && local < c.duration - 0.1 ? snapToFrame(playback.get().time, fps) - c.start : 0;
    put({ from, to: mark ? mark[1] : Math.min(c.duration, from + 1) }, 'Eco na frase');
  };
  const [a, b] = e ? fxSpan(e, c.duration) : [0, 0];
  const listen = () => {
    playback.seek(Math.max(0, c.start + a - 0.5));
    playback.set({ playing: true });
  };
  return (
    <div data-testid="echo-field">
      <div className="field sfx-field">
        <label title="Só o trecho escolhido se repete, cada vez mais baixo, por baixo do que vem depois. Marque a frase com I e O antes, ou acerte o começo e o fim aqui.">Eco numa frase</label>
        <button className={`btn small ${e ? 'on' : ''}`} aria-pressed={!!e} onClick={() => (e ? put(null, 'Tirar o eco da frase') : start())} data-testid="echo-toggle">
          {e ? 'Sim' : 'Não'}
        </button>
      </div>
      {e && (
        <div className="tone-panel">
          <div className="field">
            <label title="Onde a frase começa e acaba, em segundos do clipe. Também dá para arrastar a barrinha no clipe.">De · até (s)</label>
            <div className="row counter-row">
              <NumberField value={a} min={0} max={b - 0.04} step={0.05} digits={2} onCommit={(from) => put({ from, to: b }, 'Trecho do eco')} testId="echo-from" />
              <NumberField value={b} min={a + 0.04} max={c.duration} step={0.05} digits={2} onCommit={(to) => put({ from: a, to }, 'Trecho do eco')} testId="echo-to" />
            </div>
          </div>
          {ROWS.map((r) => (
            <Slider key={r.key} label={r.label} help={r.help} value={e[r.key]} min={ECHO_LIMITS[r.key][0]} max={ECHO_LIMITS[r.key][1]} step={r.step} unit={r.unit} onCommit={(v) => put({ [r.key]: v }, `Eco: ${r.label}`)} onReset={() => put({ [r.key]: null }, `Eco: ${r.label}`)} testId={`echo-${r.key}`} />
          ))}
          <div className="row">
            <button className="btn small" title="Toca a partir de um pouco antes da frase" onClick={listen} data-testid="echo-listen">
              Ouvir
            </button>
            {mark && (Math.abs(mark[0] - a) > 1e-3 || Math.abs(mark[1] - b) > 1e-3) && (
              <button className="btn small" title="O eco passa a ser o trecho entre as marcas I e O" onClick={() => put({ from: mark[0], to: mark[1] }, 'Trecho do eco')} data-testid="echo-marked">
                Usar o trecho marcado
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
