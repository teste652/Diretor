// As duas primeiras abas da galeria de som: os sons prontos (feitos pelo app, src/core/audio/sounds.ts) e a busca de músicas
// e efeitos livres na internet. Um clique ouve; o + põe na faixa Música, na agulha.
import { type FormEvent, useEffect, useState } from 'react';
import { READY_SOUNDS, SOUND_GROUPS } from '../core/audio/sounds';
import type { SoundResult, StockSoundKind } from '../core/stockSounds';
import { addSound, copyCredits, creditsOf, listen, stopListening, useListening } from './sounds';
import { useSession } from './store';
import { Icon } from './ui';

export function ReadySounds() {
  const on = useListening();
  useEffect(() => stopListening, []);
  return (
    <div className="snd-scroll" data-testid="ready-sounds">
      {SOUND_GROUPS.map((g) => (
        <section key={g.id}>
          <h5>{g.label}</h5>
          <div className="sfx-grid">
            {READY_SOUNDS.filter((x) => x.group === g.id).map((x) => (
              <div key={x.id} className={`snd-tile ${on?.id === x.id ? 'on' : ''}`}>
                <button className="sfx-tile" title={`${x.hint}\nClique para ouvir; dois cliques põem na agulha.`} onClick={(e) => e.detail < 2 && void listen(x.id)} onDoubleClick={() => void addSound(x)} data-testid={`snd-${x.id}`}>
                  <i className="sfx-ico">{x.icon}</i>
                  <span>{x.label}</span>
                </button>
                <button className="btn icon snd-add" title={x.hit ? 'Pôr no vídeo: o momento forte cai na agulha' : 'Pôr no vídeo, na agulha'} aria-label={`Pôr ${x.label} no vídeo`} onClick={() => void addSound(x)} data-testid={`snd-add-${x.id}`}>
                  {Icon.plus}
                </button>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** A última busca continua lá ao voltar para a aba. */
let last: { query: string; kind: StockSoundKind; list: SoundResult[] | null } = { query: '', kind: 'music', list: null };

const mins = (s: number) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');

export function WebSounds() {
  const s = useSession();
  const on = useListening();
  const [query, setQuery] = useState(last.query);
  const [kind, setKind] = useState(last.kind);
  const [list, setList] = useState(last.list);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState('');
  useEffect(() => stopListening, []);
  const search = async (k = kind) => {
    const q = query.trim();
    if (!q || busy) return;
    setBusy(true);
    setError('');
    const r = await window.diretor?.soundsSearch({ query: q, kind: k });
    setBusy(false);
    if (!r || 'error' in r) return setError(r?.error ?? 'Esta versão do Diretor não busca sons.');
    last = { query: q, kind: k, list: r.sounds };
    setList(r.sounds);
  };
  const credits = creditsOf(s.project);
  return (
    <div className="snd-web" data-testid="web-sounds">
      <form
        className="row"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void search();
        }}
      >
        {([['music', 'Música'], ['sound_effect', 'Efeito']] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`chip-btn ${kind === k ? 'on' : ''}`}
            onClick={() => {
              setKind(k);
              if (list) void search(k);
            }}
            data-testid={`web-sounds-${k}`}
          >
            {label}
          </button>
        ))}
        <input className="input" autoFocus placeholder="O que procurar (em inglês acha mais: calm guitar)" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()} data-testid="web-sounds-query" />
        <button className="btn" disabled={busy || !query.trim()} data-testid="web-sounds-go">
          {busy ? 'Buscando…' : 'Buscar'}
        </button>
      </form>
      <div className="snd-scroll">
        {error && (
          <p className="hint bad" data-testid="web-sounds-error">
            {error}
          </p>
        )}
        {!error && list?.length === 0 && <p className="hint">Nada encontrado. Tente outra palavra, de preferência em inglês.</p>}
        {!error && !list && <p className="hint">Músicas e efeitos com licença para usar e cortar em vídeo, até comercial. Quando o autor pede crédito, o app guarda o texto pronto.</p>}
        {!error &&
          list?.map((x) => (
            <div key={x.id} className={`snd-row ${on?.id === x.id ? 'on' : ''}`} data-testid="web-sound">
              <button className="btn icon" title={on?.id === x.id ? 'Parar' : 'Ouvir'} onClick={() => void listen(x.id)} data-testid="web-sound-listen">
                {on?.id === x.id ? Icon.stop : Icon.play}
              </button>
              <span className="snd-name" title={x.title}>
                {x.title}
                <small>{[x.author, mins(x.secs), x.genres?.slice(0, 2).join(', ')].filter(Boolean).join(' · ')}</small>
              </span>
              <small className={`snd-license ${x.credit ? 'ask' : ''}`} title={x.credit ?? 'Uso livre'}>
                {x.credit ? 'pede crédito' : 'sem crédito'}
              </small>
              <button
                className="btn small"
                disabled={!!adding}
                onClick={async () => {
                  setAdding(x.id);
                  await addSound(x);
                  setAdding('');
                }}
                title="Baixa para a pasta Música/Diretor e põe na agulha"
                data-testid="web-sound-add"
              >
                {adding === x.id ? 'Baixando…' : 'Pôr no vídeo'}
              </button>
            </div>
          ))}
      </div>
      {credits.length > 0 && (
        <div className="sfx-foot">
          <span className="hint sfx-desc">
            {credits.length === 1 ? 'Um arquivo deste vídeo pede' : `${credits.length} arquivos deste vídeo pedem`} crédito na descrição.
          </span>
          <span style={{ flex: 1 }} />
          <button className="btn small" onClick={() => void copyCredits()} data-testid="copy-credits">
            Copiar créditos
          </button>
        </div>
      )}
    </div>
  );
}
