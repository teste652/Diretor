import type { TitleClip } from '../core/model';
import { FIT_LIMITS, type TextFit } from '../core/textFit';
import { session } from './store';
import { NumberField, run } from './ui';

/** Ajustar ao espaço: a letra se acerta para a frase ocupar a largura (e, se pedido, uma altura). */
export function FitTextField({ clip: c }: { clip: TitleClip }) {
  const fit = c.style.fit;
  const frame = session.view.settings.width;
  const set = (f: (Partial<Omit<TextFit, 'h' | 'px' | 'once'>> & { h?: number | null; px?: boolean; once?: boolean }) | null, label = 'Ajustar ao espaço') =>
    run([{ op: 'updateClip', clipId: c.id, set: { style: { fit: f as TextFit } } }], label);
  return (
    <>
      <div className="field">
        <label title="A letra cresce ou diminui sozinha para a frase ocupar a largura">Ajustar ao espaço</label>
        <div className="row">
          <button className={`btn ${fit ? 'on' : ''}`} aria-pressed={!!fit} onClick={() => set(fit ? null : { w: 90 })} data-testid="fit-on">
            {fit ? 'Ligado' : 'Desligado'}
          </button>
        </div>
      </div>
      {fit && (
        <>
          <div className="field">
            <label title="Quanto a frase ocupa, com o Tamanho em 100%">Largura</label>
            <div className="row">
              <NumberField value={fit.w} min={fit.px ? FIT_LIMITS.wpx[0] : FIT_LIMITS.w[0]} max={fit.px ? FIT_LIMITS.wpx[1] : FIT_LIMITS.w[1]} step={1} digits={0} testId="fit-w" onCommit={(w) => set({ w }, 'Largura do texto')} />
              <select
                className="input"
                value={fit.px ? 'px' : '%'}
                title="Do quadro (%) ou em pixels"
                onChange={(e) => (e.target.value === 'px' ? set({ px: true, w: Math.round((fit.w * frame) / 100) }) : set({ px: false, w: Math.round((fit.w / frame) * 1000) / 10 }))}
                data-testid="fit-unit"
              >
                <option value="%">%</option>
                <option value="px">px</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label title="Estica as letras até esta altura. 0 deixa como são.">Altura (px)</label>
            <NumberField value={fit.h ?? 0} min={0} max={FIT_LIMITS.h[1]} step={10} digits={0} testId="fit-h" onCommit={(h) => set({ h: h < FIT_LIMITS.h[0] ? null : h }, 'Altura do texto')} />
          </div>
          <div className="field">
            <label>Texto novo</label>
            <button className={`btn ${fit.once ? '' : 'on'}`} aria-pressed={!fit.once} title="Refaz a conta quando o texto mudar" onClick={() => set({ once: !fit.once })} data-testid="fit-auto">
              Refazer sozinho
            </button>
          </div>
        </>
      )}
    </>
  );
}
