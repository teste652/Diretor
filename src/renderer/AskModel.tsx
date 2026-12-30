// Modelo e raciocínio de uma tela que pergunta à IA fora do chat (Melhores momentos, Título e thumb).
import { useEffect, useState, useSyncExternalStore } from 'react';
import { type Effort, EFFORTS, type ModelOption, modelLabel } from '../shared/aiModels';
import { useChat } from './chat';
import { type AskScreen, studio } from './coverStudio';
import './ask-model.css';

export function AskModel({ screen, disabled }: { screen: AskScreen; disabled: boolean }) {
  const { writer, prefs } = useSyncExternalStore(studio.subscribe, studio.get);
  // O modelo que o "Padrão" é de fato vem do chat.
  useChat();
  const [confirming, setConfirming] = useState<ModelOption | null>(null);
  useEffect(() => setConfirming(null), [writer]);
  const pref = prefs[screen][writer];
  const models = studio.models(writer);
  const defaultIs = studio.defaultIs(writer);
  const model = models.find((m) => m.id === pref.model) ?? models[0];
  const effort = EFFORTS.find((e) => e.id === pref.effort)!;
  const pick = (id: string) => {
    const m = models.find((x) => x.id === id)!;
    if (m.credits) return setConfirming(m);
    setConfirming(null);
    studio.setPref(screen, writer, { model: id });
  };
  return (
    <div className="ask-model">
      <div className="ask-model-row">
        <label>
          <span>Modelo</span>
          <select className="input" value={model.id} disabled={disabled} title={`${model.hint} Vale só para esta tela, não para o chat.`} onChange={(e) => pick(e.target.value)} data-testid={`${screen}-model`}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === 'default' && defaultIs ? `Padrão (${modelLabel(defaultIs)})` : m.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Raciocínio</span>
          <select className="input" value={effort.id} disabled={disabled} title={effort.hint} onChange={(e) => studio.setPref(screen, writer, { effort: e.target.value as Effort })} data-testid={`${screen}-effort`}>
            {EFFORTS.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {confirming ? (
        <div className="model-warn" data-testid={`${screen}-credits`}>
          <p>
            Dependendo do seu plano, o <b>{confirming.label}</b> gasta <b>créditos extras</b> da conta, e não o limite do plano.
          </p>
          <div className="row">
            <button
              className="btn primary small"
              disabled={disabled}
              onClick={() => {
                studio.setPref(screen, writer, { model: confirming.id });
                setConfirming(null);
              }}
              data-testid={`${screen}-credits-ok`}
            >
              Usar o {confirming.label}
            </button>
            <button className="btn small" onClick={() => setConfirming(null)}>
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        (effort.id === 'high' || effort.id === 'xhigh') && <p className="hint">{effort.hint}</p>
      )}
    </div>
  );
}
