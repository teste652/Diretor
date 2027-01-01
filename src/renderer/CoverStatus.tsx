// O andamento e o erro do que a IA está fazendo para o título e a capa (telas Título e thumb e Exportar).
import { useEffect, useState, useSyncExternalStore } from 'react';
import { type CoverJob, studio } from './coverStudio';
import { showToast } from './ui';
import './cover.css';

const JOB_TEXT: Record<CoverJob, string> = {
  frases: 'Escolhendo os quadros e escrevendo as frases…',
  titulos: 'Pensando em títulos…',
  ideias: 'Pensando em ideias de thumb…',
  cena: 'O Codex está criando o cenário…',
  pessoa: 'O Codex está criando a pessoa…',
  recorte: 'Recortando a pessoa…',
};

export const useStudio = () => useSyncExternalStore(studio.subscribe, studio.get);

/** Segundos desde que o trabalho começou: uma imagem leva perto de um minuto, e sem isso parece travado. */
export function JobLine() {
  const { job } = useStudio();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!job) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [job]);
  if (!job) return null;
  return (
    <div className="cv-job" role="status" data-testid="cover-job">
      <span className="cv-spin" aria-hidden="true" />
      <span>
        {JOB_TEXT[job.what]} <small>{Math.floor((Date.now() - job.since) / 1000)} s</small>
      </span>
      {job.what !== 'recorte' && (
        <button className="btn small" onClick={() => studio.stop()} data-testid="cover-stop">
          Parar
        </button>
      )}
    </div>
  );
}

export function ErrorLine() {
  const { error } = useStudio();
  if (!error) return null;
  const name = error.kind === 'codex' ? 'Codex' : 'Claude';
  const fix = error.missing ? (['install', `Instalar o ${name}`] as const) : error.fix === 'update_codex' ? (['update', 'Atualizar o Codex'] as const) : error.fix === 'git' ? (['git', 'Instalar o Git'] as const) : error.login ? (['login', 'Entrar na conta'] as const) : null;
  return (
    <div className="cv-error" role="alert" data-testid="cover-error">
      <p>{error.message}</p>
      <div className="row">
        {fix && (
          <button
            className="btn small primary"
            onClick={() =>
              void window.diretor?.aiTerminal(error.kind, fix[0]).then((r) => (r.error ? showToast(r.error, true) : showToast('Siga a janela que abriu e depois tente de novo aqui.', false, { ms: 6000 })))
            }
            data-testid="cover-fix"
          >
            {fix[1]}
          </button>
        )}
        <button className="btn small" onClick={studio.clearError}>
          Fechar
        </button>
      </div>
    </div>
  );
}
