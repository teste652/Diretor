// "Mudanças da IA": uma escolha só, igual no chat, na janela do Celular e no celular. E o cartão da mudança que a IA fez com
// a pessoa longe, esperando o ok dela.
import { phoneStudio, usePhone } from './phoneStudio';
import { projects, samePath } from './projects';
import { session, useSession } from './store';
import { showToast } from './ui';

const CHOICES = [
  { on: true, name: 'Aceitar tudo que a IA fizer', what: 'A mudança entra na hora. Dá para voltar.' },
  { on: false, name: 'Esperar meu ok', what: 'Você vê a mudança e aceita, recusa ou pede outra.' },
];

export function AiChangesChoice() {
  const now = useSession().settings.autoApply;
  return (
    <div className="ai-changes" role="radiogroup" aria-label="Mudanças da IA" data-testid="ai-changes">
      {CHOICES.map((c) => (
        <button key={c.name} type="button" role="radio" aria-checked={now === c.on} className={`chat-opt ${now === c.on ? 'on' : ''}`} onClick={() => session.updateSettings({ autoApply: c.on })} data-testid={c.on ? 'auto-apply' : 'auto-apply-off'}>
          <i className="ai-changes-dot" aria-hidden />
          <span className="chat-opt-text">
            <b>{c.name}</b>
            <span>{c.what}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** A mudança feita com a pessoa longe: já está no vídeo da tela, e Recusar volta para a versão de antes. */
export function AiAskCard() {
  const { info } = usePhone();
  useSession();
  const id = projects.get().items.find((i) => samePath(i.path, session.filePath))?.id;
  const ask = id ? info?.asks?.[id] : undefined;
  if (!id || !ask) return null;
  const answer = (yes: boolean) => void phoneStudio.answer(id, yes).then((r) => r && showToast(r.error, true));
  return (
    <div className="card draft" data-testid="ai-ask" data-flow-target="proposal">
      <div className="row">
        <span className="badge">Esperando o seu ok</span>
      </div>
      <h3>A IA mudou este vídeo</h3>
      {ask.answers?.map((a, i) => (
        <p key={i}>
          {a.n ? `${a.n}. ` : ''}
          {a.ok ? '' : 'Não deu: '}
          {a.text}
        </p>
      ))}
      {ask.note && <p>{ask.note}</p>}
      <div className="decision">
        <button type="button" className="btn lg primary next-action" onClick={() => answer(true)} data-testid="ai-ask-yes">
          Aceitar
        </button>
        <button type="button" className="btn lg" onClick={() => answer(false)} data-testid="ai-ask-no">
          Recusar
        </button>
        <p className="hint draft-edit-hint">Ou peça outra mudança aqui embaixo.</p>
      </div>
    </div>
  );
}
