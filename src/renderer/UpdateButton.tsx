// O botão da atualização do Diretor, ao lado da versão: na tela Projetos (com texto) e no editor (compacto).
// Mostra onde a atualização está: procurar, procurando, baixando (%), pronta (reiniciar), contagem para
// reiniciar sozinho (com "Agora não") e reiniciando. A lógica fica em appUpdate.ts.

import { checkNow, installNow, postpone, useAppUpdate } from './appUpdate';
import './update.css';

const refresh = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
    <path d="M4 3.5V8h4.5" />
    <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
    <path d="M20 20.5V16h-4.5" />
  </svg>
);
const down = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 4v11M7 10l5 5 5-5" />
    <path d="M5 20h14" />
  </svg>
);

/** Há quanto tempo, em palavras curtas. */
function ago(at: number): string {
  const min = Math.round((Date.now() - at) / 60_000);
  if (min < 1) return 'agora há pouco';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  return h === 1 ? 'há 1 hora' : `há ${h} horas`;
}

export function UpdateButton({ place }: { place: 'home' | 'editor' }) {
  const { state: s, countdown, waiting } = useAppUpdate();
  const home = place === 'home';
  if (s.phase === 'off') return null;

  if (s.phase === 'downloading') {
    const pct = Math.max(0, Math.min(100, s.percent));
    return (
      <span
        className={`upd upd-pill ${place}`}
        data-testid="update-progress"
        data-phase="downloading"
        title={`Baixando a versão nova do Diretor${s.version ? ` (${s.version})` : ''}${s.totalMB ? `, ${s.totalMB} MB` : ''}. Dá para continuar usando normalmente.`}
      >
        {down}
        <span>{home ? `Baixando a versão nova… ${pct}%` : `versão nova… ${pct}%`}</span>
        <i className="upd-bar" style={{ width: `${pct}%` }} aria-hidden="true" />
      </span>
    );
  }

  if (s.phase === 'installing') {
    return (
      <span className={`upd upd-pill ${place}`} data-testid="update-state" data-phase="installing" title={`Reiniciando para instalar a versão ${s.version}. O Diretor abre de novo sozinho.`}>
        {refresh}
        <span>{home ? 'Reiniciando para atualizar…' : 'Reiniciando…'}</span>
      </span>
    );
  }

  if (s.phase === 'ready' && countdown !== null) {
    return (
      <span className={`upd upd-count ${place}`} data-testid="update-countdown" data-phase="countdown">
        <span className="upd-pill ready" title={`A versão ${s.version} está pronta. O Diretor reinicia e abre de novo onde você está.`}>
          {refresh}
          <span>{home ? `Atualizando para a versão ${s.version} em ${countdown} s` : `Atualizando em ${countdown} s`}</span>
        </span>
        <button type="button" className="btn small" onClick={postpone} data-testid="update-later">
          Agora não
        </button>
      </span>
    );
  }

  if (s.phase === 'ready') {
    const tip =
      `A versão ${s.version} está pronta. Reinicia e abre de novo onde você está (o projeto já fica salvo).` +
      (waiting ? ` Reinicia sozinho quando terminar: ${waiting.toLowerCase()}.` : ' Se não clicar, ela instala quando o Diretor ficar uns minutos sem uso, ou ao fechar.');
    return (
      <button type="button" className={`btn small primary upd upd-ready ${place}`} onClick={() => void installNow()} title={tip} data-testid="update-install" data-phase="ready">
        {refresh}
        {home ? 'Reiniciar e atualizar' : 'Atualizar'}
      </button>
    );
  }

  const checking = s.phase === 'checking';
  const tip = checking
    ? 'Procurando versão nova do Diretor…'
    : s.phase === 'error'
      ? `Procurar versão nova do Diretor. A última procura não deu certo: ${s.message}`
      : s.phase === 'latest'
        ? `Procurar versão nova do Diretor. Você está na versão mais nova (procurou ${ago(s.at)}). Ele também procura sozinho ao abrir e de meia em meia hora.`
        : 'Procurar versão nova do Diretor. Ele também procura sozinho ao abrir e de meia em meia hora.';
  return (
    <button
      type="button"
      className={`btn small ${home ? '' : 'ghost icon'} upd upd-check ${place}${checking ? ' spinning' : ''}`}
      onClick={() => void checkNow()}
      disabled={checking}
      title={tip}
      aria-label={home ? undefined : checking ? 'Procurando atualização' : 'Procurar atualização'}
      data-testid="update-check"
      data-phase={s.phase}
    >
      {refresh}
      {home && (checking ? 'Procurando…' : 'Procurar atualização')}
    </button>
  );
}
