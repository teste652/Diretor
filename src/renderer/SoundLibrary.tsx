// As três primeiras abas da galeria de som: os sons que a pessoa guardou (Meus sons), os sons prontos (feitos pelo app, src/core/audio/sounds.ts) e a busca de músicas
// e efeitos livres na internet. Um clique ouve; o + põe na agulha: música na faixa Música, o resto na Sons.
import { type FormEvent, useEffect, useState } from 'react';
import { READY_SOUNDS, SOUND_GROUPS } from '../core/audio/sounds';
import type { SoundResult, StockSoundKind } from '../core/stockSounds';
import { type MySound, mySoundRef } from '../core/mySounds';
import { addMySound, addSound, copyCredits, creditsOf, listen, pickMySounds, refreshMySounds, removeMySound, renameMySound, saveSoundById, setMySoundKind, stopListening, useListening, useMySounds } from './sounds';
import { useSession } from './store';
import { Icon } from './ui';

/** Sem acento e em minúsculas: "notificacao" acha "Notificação". */
const plain = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
let lastReady = '';

export function ReadySounds() {
  const on = useListening();
  const [query, setQuery] = useState(lastReady);
  useEffect(() => stopListening, []);
  const q = plain(query.trim());
  const match = (x: (typeof READY_SOUNDS)[number]) => !q || plain(`${x.label} ${x.hint} ${x.id}`).includes(q);
  const groups = SOUND_GROUPS.map((g) => ({ ...g, list: READY_SOUNDS.filter((x) => x.group === g.id && match(x)) })).filter((g) => g.list.length);
  return (
    <div className="snd-scroll" data-testid="ready-sounds">
      <input
        className="input snd-search"
        type="search"
        placeholder={`Procurar entre os ${READY_SOUNDS.length} sons (foto, dinheiro, falha...)`}
        value={query}
        onChange={(e) => {
          lastReady = e.target.value;
          setQuery(e.target.value);
        }}
        onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
        data-testid="ready-sounds-search"
      />
      {!groups.length && <p className="hint">Nenhum som pronto com esse nome. A aba da internet tem mais.</p>}
      {groups.map((g) => (
        <section key={g.id}>
          <h5>{g.label}</h5>
          <div className="sfx-grid">
            {g.list.map((x) => (
              <div key={x.id} className={`snd-tile ${on?.id === x.id ? 'on' : ''}`}>
                <button className="sfx-tile" title={`${x.hint}\nClique para ouvir; dois cliques põem na agulha.`} onClick={(e) => e.detail < 2 && void listen(x.id)} onDoubleClick={() => void addSound(x)} data-testid={`snd-${x.id}`}>
                  <i className="sfx-ico">{x.icon}</i>
                  <span>{x.label}</span>
                </button>
                <button className="btn icon snd-add" title={x.hit ? 'Pôr no vídeo: o momento forte cai na agulha' : 'Pôr no vídeo, na agulha'} aria-label={`Pôr ${x.label} no vídeo`} onClick={() => void addSound(x)} data-testid={`snd-add-${x.id}`}>
                  {Icon.plus}
                </button>
                <button className="btn icon snd-add snd-keep" title="Guardar em Meus sons" aria-label={`Guardar ${x.label} em Meus sons`} onClick={() => void saveSoundById(x.id, x.label)} data-testid={`sound-keep-${x.id}`}>
                  {Icon.star}
                </button>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const mins = (s: number) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');
/** Som curto em segundos ("2,4 s"); o comprido, em minutos. */
const long = (s: number) => (s >= 60 ? mins(s) : `${String(Math.round(s * 10) / 10).replace('.', ',')} s`);

/** Meus sons: os que a pessoa guardou com nome, para todos os projetos e para pedir à IA ("põe o meu riser"). */
export function MySounds() {
  const list = useMySounds();
  const on = useListening();
  const [naming, setNaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState('');
  useEffect(() => {
    void refreshMySounds();
    return stopListening;
  }, []);
  const rename = async () => {
    if (naming && naming.name.trim()) await renameMySound(naming.id, naming.name);
    setNaming(null);
  };
  const row = (x: MySound) => {
    const ref = mySoundRef(x.id);
    if (removing === x.id)
      return (
        <div key={x.id} className="snd-row snd-ask" role="alertdialog" aria-label={`Tirar ${x.name} dos seus sons?`} data-testid="my-sound-ask">
          <span className="snd-name">
            Tirar “{x.name}” dos seus sons?
            <small>Vai para a Lixeira. Projeto que usa este som fica sem ele.</small>
          </span>
          <button className="btn small" autoFocus onClick={() => setRemoving('')} data-testid="my-sound-keep">
            Cancelar
          </button>
          <button className="btn small danger" onClick={() => void removeMySound(x).then(() => setRemoving(''))} data-testid="my-sound-remove-ok">
            Tirar
          </button>
        </div>
      );
    return (
      <div key={x.id} className={`snd-row ${on?.id === ref ? 'on' : ''}`} data-testid="my-sound" data-sound-id={x.id}>
        <button className="btn icon" title={on?.id === ref ? 'Parar' : 'Ouvir'} onClick={() => void listen(ref)} data-testid="my-sound-listen">
          {on?.id === ref ? Icon.stop : Icon.play}
        </button>
        {naming?.id === x.id ? (
          <input
            className="input snd-name"
            autoFocus
            value={naming.name}
            aria-label="Nome do som"
            onChange={(e) => setNaming({ id: x.id, name: e.target.value })}
            onBlur={() => void rename()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') void rename();
              if (e.key === 'Escape') setNaming(null);
            }}
            data-testid="my-sound-name-input"
          />
        ) : (
          <span className="snd-name" title={`${x.name}\nDois cliques mudam o nome.`} onDoubleClick={() => setNaming({ id: x.id, name: x.name })} data-testid="my-sound-name">
            {x.name}
            <small>{[long(x.secs), x.credit ? 'pede crédito' : ''].filter(Boolean).join(' · ')}</small>
          </span>
        )}
        <button
          className="chip-btn snd-kind"
          title={x.kind === 'music' ? 'Entra na faixa Música. Clique para tratar como efeito (faixa Sons).' : 'Entra na faixa Sons. Clique para tratar como música (faixa Música).'}
          onClick={() => void setMySoundKind(x.id, x.kind === 'music' ? 'sound_effect' : 'music')}
          data-testid="my-sound-kind"
        >
          {x.kind === 'music' ? 'Música' : 'Efeito'}
        </button>
        <button className="btn icon" title="Mudar o nome" aria-label={`Mudar o nome de ${x.name}`} onClick={() => setNaming({ id: x.id, name: x.name })} data-testid="my-sound-rename">
          {Icon.pencil}
        </button>
        <button className="btn icon" title="Tirar dos meus sons" aria-label={`Tirar ${x.name} dos meus sons`} onClick={() => setRemoving(x.id)} data-testid="my-sound-remove">
          {Icon.trash}
        </button>
        <button className="btn small" onClick={() => void addMySound(x)} title="Põe na agulha" data-testid="my-sound-add">
          Pôr no vídeo
        </button>
      </div>
    );
  };
  return (
    <div className="snd-web" data-testid="my-sounds">
      <div className="row">
        <span className="hint sfx-desc">Valem para todos os projetos. No chat, peça pelo nome: “põe o meu riser”.</span>
        <button className="btn small" onClick={() => void pickMySounds()} data-testid="my-sounds-pick">
          {Icon.plus} Guardar um arquivo
        </button>
      </div>
      <div className="snd-scroll">
        {list.length ? (
          list.map(row)
        ) : (
          <p className="hint" data-testid="my-sounds-empty">
            Nada guardado ainda. Além do botão acima, dá para guardar pelo botão direito num som da Mídia e pela estrela nos sons prontos e nos da internet.
          </p>
        )}
      </div>
    </div>
  );
}

/** A última busca continua lá ao voltar para a aba. */
let last: { query: string; kind: StockSoundKind; list: SoundResult[] | null } = { query: '', kind: 'music', list: null };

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
                className="btn icon"
                disabled={!!adding}
                title="Guardar em Meus sons (baixa e fica para todos os projetos)"
                aria-label={`Guardar ${x.title} em Meus sons`}
                onClick={async () => {
                  setAdding(x.id);
                  await saveSoundById(x.id, x.title);
                  setAdding('');
                }}
                data-testid="web-sound-keep"
              >
                {Icon.star}
              </button>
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
