// Filtro de Vídeos Curtos (Exportar › Avaliar antes de postar): à esquerda as avaliações guardadas, à direita a avaliação
// aberta (veredito, notas com o segundo, correções e os números do post) ou a Nova avaliação. O trabalho fica em
// shortFilterStudio.ts; os critérios, num arquivo de dados com versão (src/core/shortFilter/filtro-videos-curtos-<versão>.json).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { projectDuration } from '../core/model';
import { answeredNo, criterionSecond, type Evaluation, type EvaluationEntry, evaluationJson, FILTER_MAX_SECONDS, HOOK_WORDS, postIndicators, READINGS_NOTICE, reportText, SCRIPT_NOTICE, secText, sortedCriteria, SOURCE_WORDS, SPEECH_WARNING_LIMIT, warningsLimited, SPEECH_STOP, verdictWhy, waitingAnswer, WAITING_WORDS, warningLines } from '../core/shortFilter';
import { answeredByText } from '../shared/aiModels';
import { AskModel } from './AskModel';
import { studio } from './coverStudio';
import { updateTool } from './downloads';
import { mediaKind } from './MediaPanel';
import { parseScriptText, timeScript } from '../core/shortScript';
import { CONFIRM_READINGS, type FilterStep, shortFilter, type StepState, useShortFilter } from './shortFilterStudio';
import { useSession } from './store';
import { Icon, showToast } from './ui';
import './styles-dialog.css';
import './short-filter.css';

const STEPS: { id: FilterStep; label: string }[] = [
  { id: 'preparar', label: 'Pegar o vídeo' },
  { id: 'medir', label: 'Medir cortes, movimentos e tempos' },
  { id: 'quadros', label: 'Tirar os quadros' },
  { id: 'fala', label: 'Ouvir a fala' },
  { id: 'ia', label: 'Dar nota a cada critério' },
];
const dateText = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export function ShortFilterDialog() {
  const s = useShortFilter();
  return s.open ? <Card /> : null;
}

function Card() {
  const s = useShortFilter();
  const card = useRef<HTMLDivElement>(null);
  const [deleting, setDeleting] = useState<EvaluationEntry | null>(null);
  useEffect(() => {
    card.current?.focus();
    // O campo que tinha o foco saiu da tela: as teclas voltam para a janela, e não para os atalhos da linha do tempo.
    const lost = (e: KeyboardEvent) => {
      if (e.target !== document.body) return;
      e.stopPropagation();
      if (e.key === 'Escape') shortFilter.hide();
      else card.current?.focus();
    };
    window.addEventListener('keydown', lost, true);
    return () => window.removeEventListener('keydown', lost, true);
  }, []);
  return (
    <div
      className="modal-bg"
      onPointerDown={(e) => e.target === e.currentTarget && shortFilter.hide()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !deleting && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) shortFilter.hide();
      }}
      data-testid="filter-dialog"
    >
      <div className="st-card" role="dialog" aria-label="Filtro de Vídeos Curtos" tabIndex={-1} ref={card}>
        <div className="st-head">
          <h3>Filtro de Vídeos Curtos</h3>
          <span className="hint">Onde o vídeo perde quem assiste, com o segundo, antes de postar.</span>
          <button className="btn icon" aria-label="Fechar" onClick={shortFilter.hide} data-testid="filter-close">
            ✕
          </button>
        </div>
        <div className="st-body">
          <Side />
          <div className="st-main scroll">{s.view === 'nova' || !s.current ? <NewOne /> : <Detail key={s.current.id} e={s.current} onDelete={setDeleting} />}</div>
        </div>
      </div>
      {deleting && <DeleteOne entry={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}

// ---------- a lista ----------
function Side() {
  const s = useShortFilter();
  return (
    <div className="st-side">
      <button className={`btn primary ${s.view === 'nova' ? 'here' : ''}`} onClick={shortFilter.newOne} data-testid="filter-new">
        {Icon.plus} Nova avaliação
      </button>
      <div className="st-list scroll" data-testid="filter-list">
        {s.busy && (
          <button className={`st-item busy ${s.view === 'nova' ? 'on' : ''}`} onClick={shortFilter.newOne}>
            <i className="st-spin" />
            <span>
              <strong>Avaliando…</strong>
              <small>{s.busy.title}</small>
            </span>
          </button>
        )}
        {s.entries.map((e) => (
          <div key={e.id} className={`st-item ${s.view === 'avaliacao' && s.current?.id === e.id ? 'on' : ''}`} data-testid="filter-item" data-evaluation-id={e.id}>
            <button className="st-open" onClick={() => void shortFilter.open(e.id)}>
              {e.capa ? <img src={e.capa} alt="" /> : <i className="st-noimg" />}
              <span>
                <strong>{e.titulo}</strong>
                <small>
                  <b className={`sf-dot ${e.veredito}`} /> {e.veredito_nome}
                  {e.avaliacao_parcial ? ' (parcial)' : ''} · {dateText(e.em)}
                </small>
                <small>
                  versão {e.versao_filtro}
                  {e.resultado ? ' · com os números do post' : ''}
                </small>
              </span>
            </button>
          </div>
        ))}
        {s.loaded && !s.entries.length && !s.busy && <p className="hint">Nenhuma avaliação ainda.</p>}
      </div>
    </div>
  );
}

/** Confirma o Excluir (o Cancelar já vem em foco). */
function DeleteOne({ entry, onClose }: { entry: EvaluationEntry; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    el.querySelector<HTMLButtonElement>('[data-testid=filter-delete-cancel]')?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} className="ph-confirm" aria-labelledby="sf-del-title" onCancel={(e) => (e.preventDefault(), onClose())} onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => (e.stopPropagation(), e.target === e.currentTarget && onClose())} data-testid="filter-delete">
      <div className="ph-confirm-box">
        <strong id="sf-del-title" className="ph-confirm-title">
          Excluir a avaliação de “{entry.titulo}”?
        </strong>
        <p>Ela sai da lista e vai para a Lixeira do computador{entry.resultado ? ', junto com os números do post anotados nela' : ''}. O vídeo não muda.</p>
        <div className="ph-confirm-actions">
          <button type="button" className="btn lg" onClick={onClose} data-testid="filter-delete-cancel">
            Cancelar
          </button>
          <button
            type="button"
            className="btn lg danger-fill"
            onClick={() => {
              onClose();
              void shortFilter.remove(entry.id).then((ok) => ok && showToast('Avaliação excluída.'));
            }}
            data-testid="filter-delete-ok"
          >
            Excluir avaliação
          </button>
        </div>
      </div>
    </dialog>
  );
}

// ---------- nova avaliação ----------
type Source = 'projeto' | 'midia' | 'link' | 'roteiro';

function NewOne() {
  const s = useShortFilter();
  const { writer, cli } = useSyncExternalStore(studio.subscribe, studio.get);
  const project = useSession().project;
  const media = project.media.filter((m) => mediaKind(m) === 'video');
  const hasProject = project.clips.length > 0;
  const [source, setSource] = useState<Source>(s.script ? 'roteiro' : s.preset && media.some((m) => m.id === s.preset) ? 'midia' : hasProject ? 'projeto' : media.length ? 'midia' : 'link');
  const [mediaId, setMediaId] = useState(s.preset ?? media[0]?.id ?? '');
  const [link, setLink] = useState('');
  const [script, setScript] = useState(s.script?.text ?? '');
  const [scriptTitle, setScriptTitle] = useState(s.script?.title ?? '');
  const written = useMemo(() => parseScriptText(script), [script]);
  const timed = useMemo(() => timeScript(written, s.spec.roteiro_escrito?.palavras_por_segundo ?? 3), [written, s.spec]);
  const picked = media.find((m) => m.id === mediaId);
  const seconds = source === 'projeto' ? projectDuration(project) : source === 'midia' ? (picked?.duration ?? 0) : source === 'roteiro' ? timed.duracao_s : 0;
  const long = seconds > FILTER_MAX_SECONDS + 0.5;
  const ready = source === 'projeto' ? hasProject : source === 'midia' ? !!picked : source === 'roteiro' ? written.length > 0 && !!s.spec.roteiro_escrito : !!link.trim();
  // Os critérios que ficam sem nota quando a fala não é ouvida.
  const blind = useMemo(() => s.spec.criterios.filter((c) => c.fatos.obrigatorios.includes('fala')).map((c) => c.codigo), [s.spec]);
  const noVoice = s.voice !== null && !s.voice.ready;
  // Sem o público, a IA supõe um: antes de avaliar o Diretor pergunta, e dá para pular.
  const [asking, setAsking] = useState(false);
  const guessed = useMemo(() => s.spec.criterios.filter((c) => [...c.fatos.obrigatorios, ...c.fatos.apoio].includes('publico_e_objetivo')).map((c) => c.codigo), [s.spec]);
  const start = () => {
    setAsking(false);
    if (source === 'projeto') void shortFilter.evaluateProject();
    else if (source === 'midia') void shortFilter.evaluateMedia(picked!);
    else if (source === 'roteiro') void shortFilter.evaluateScript(written, scriptTitle);
    else void shortFilter.evaluateLink(link).then((made) => made && setLink(''));
  };
  // Um roteiro é o vídeo ainda por fazer: o público e o objetivo são obrigatórios (não há vídeo de onde a IA supor).
  const isScript = source === 'roteiro';
  const missing = isScript && ready && (!s.form.publico.trim() || !s.form.objetivo);
  const go = () => {
    if (!ready || long || missing) return;
    if (!s.form.publico.trim() && !asking) return setAsking(true);
    start();
  };
  if (s.busy) return <Progress />;
  return (
    <div className="st-new sf-new">
      <h2>Avaliar um vídeo curto</h2>
      <p className="hint">Cada critério recebe uma nota com o segundo do vídeo que a justifica. O filtro evita erros conhecidos, mas não prevê viralização.</p>

      <label className="st-label">O que avaliar</label>
      <div className="sf-sources" role="radiogroup" aria-label="O que avaliar">
        {(
          [
            ['projeto', 'O projeto aberto'],
            ['midia', 'Um vídeo da Mídia'],
            ['link', 'Um link'],
            ['roteiro', 'Um roteiro escrito'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} role="radio" aria-checked={source === id} className={`btn ${source === id ? 'on' : ''}`} disabled={(id === 'projeto' && !hasProject) || (id === 'midia' && !media.length)} onClick={() => setSource(id)} data-testid={`filter-source-${id}`}>
            {label}
          </button>
        ))}
      </div>
      {source === 'projeto' && (
        <p className="sf-what" data-testid="filter-what">
          <strong>{project.name}</strong> · {secText(seconds)}. O vídeo é montado como na exportação, em tamanho menor, só para avaliar. Os textos e as legendas entram com o tempo exato da linha do tempo.
        </p>
      )}
      {source === 'midia' && (
        <select className="input sf-wide" value={mediaId} aria-label="Vídeo da Mídia" onChange={(e) => setMediaId(e.target.value)} data-testid="filter-media">
          {media.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      )}
      {source === 'link' && (
        <div className="row">
          <input className="input" value={link} placeholder="Cole aqui o link (Instagram, TikTok, YouTube…)" aria-label="Link do vídeo" onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} data-testid="filter-link" />
          <button className="btn" onClick={() => void window.diretor?.readClipboardText().then((t) => t.trim() && setLink(t.trim()))}>
            Colar
          </button>
        </div>
      )}
      {source === 'roteiro' && (
        <div className="sf-script">
          {!s.spec.roteiro_escrito ? (
            <p className="st-bad" data-testid="filter-script-old">
              Os critérios em uso (versão {s.spec.versao}) não trazem as regras para avaliar roteiro escrito. Elas vêm no arquivo de critérios a partir da versão 0.3.3.
            </p>
          ) : (
            <>
              <p className="hint">{s.spec.roteiro_escrito.para_que} O veredito de um roteiro é sempre parcial: aponta falha de estrutura e não substitui a avaliação do vídeo pronto.</p>
              <input className="input sf-wide" value={scriptTitle} maxLength={120} placeholder="Nome do roteiro (opcional)" aria-label="Nome do roteiro" onChange={(e) => setScriptTitle(e.target.value)} data-testid="filter-script-title" />
              <textarea
                className="input sf-wide sf-script-text"
                value={script}
                rows={8}
                spellCheck={false}
                placeholder={'Uma linha por frase, com as partes separadas por |\nfala | o que aparece na tela | texto na tela\nQuanto vale 1% de uma empresa? | Um celular imprimindo dinheiro | 1% = ?'}
                aria-label="Roteiro"
                onChange={(e) => setScript(e.target.value)}
                data-testid="filter-script"
              />
              {written.length > 0 && (
                <p className="hint" data-testid="filter-script-read">
                  {written.length} {written.length === 1 ? 'linha' : 'linhas'} · {timed.tempo_estimavel ? `cerca de ${secText(timed.duracao_s)} (${String(s.spec.roteiro_escrito.palavras_por_segundo).replace('.', ',')} palavras por segundo)` : 'tempo não estimado: há linha sem fala e sem duração'}
                  {!written.some((l) => l.o_que_aparece) && ' · sem a descrição do que aparece, os critérios da imagem ficam sem nota'}
                </p>
              )}
            </>
          )}
        </div>
      )}
      {long && (
        <p className="st-bad" data-testid="filter-long">
          O filtro avalia vídeos de até {FILTER_MAX_SECONDS / 60} minutos, e este tem {secText(seconds)}.
        </p>
      )}

      <label className="st-label">Para quem é o vídeo</label>
      <input className="input sf-wide" value={s.form.publico} maxLength={300} placeholder={s.spec.entrada.publico || 'Em uma frase'} aria-label="Para quem é o vídeo" onChange={(e) => shortFilter.setForm({ publico: e.target.value })} data-testid="filter-public" />
      <div className="sf-two">
        <div>
          <label className="st-label">{isScript ? 'Objetivo' : 'Objetivo (opcional)'}</label>
          <select className="input sf-wide" value={s.form.objetivo} aria-label="Objetivo" onChange={(e) => shortFilter.setForm({ objetivo: e.target.value })} data-testid="filter-goal">
            <option value="">Não informar</option>
            {s.spec.entrada.objetivos.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="st-label">Formato pretendido (opcional)</label>
          <select className="input sf-wide" value={s.form.formato} aria-label="Formato pretendido" onChange={(e) => shortFilter.setForm({ formato: e.target.value })} data-testid="filter-format">
            <option value="">A IA identifica</option>
            {s.spec.formatos.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nome}
              </option>
            ))}
          </select>
        </div>
      </div>
      {!isScript && s.spec.entrada.sem_publico_e_objetivo && !s.form.publico.trim() && !s.form.objetivo && <p className="hint sf-small">{s.spec.entrada.sem_publico_e_objetivo}</p>}
      {missing && (
        <p className="st-bad" data-testid="filter-script-missing">
          Para avaliar um roteiro, diga para quem é o vídeo e escolha o objetivo.
        </p>
      )}

      {!isScript && noVoice && blind.length > 0 && (
        <div className="st-note warn" data-testid="filter-no-voice">
          <p>
            A voz do Diretor não está baixada. Sem ela a fala não é ouvida: {blind.length === 1 ? 'o critério' : 'os critérios'} {blind.length > 1 ? `${blind.slice(0, -1).join(', ')} e ${blind.at(-1)}` : blind.join('')} {blind.length === 1 ? 'fica' : 'ficam'} sem nota e a avaliação sai parcial.
          </p>
          <button className="btn small" disabled={s.voice!.downloading} onClick={() => void shortFilter.downloadVoice()} data-testid="filter-get-voice">
            {s.voice!.downloading ? 'Baixando a voz…' : 'Baixar a voz (670 MB)'}
          </button>
        </div>
      )}

      {cli?.claude && cli.codex && (
        <>
          <label className="st-label">Quem avalia</label>
          <select className="input sf-wide" value={writer} aria-label="Quem avalia" onChange={(e) => studio.setWriter(e.target.value as 'claude' | 'codex')}>
            <option value="claude">Claude</option>
            <option value="codex">Codex</option>
          </select>
        </>
      )}
      {(cli?.claude || cli?.codex) && <AskModel screen="filtro" disabled={false} />}
      {asking && ready && !long ? (
        <div className="st-note sf-ask" data-testid="filter-ask-public">
          <p>
            <strong>Para quem é este vídeo?</strong> Sem saber o público, a IA supõe um{guessed.length ? `, e ${guessed.length === 1 ? 'a nota de' : 'as notas de'} ${guessed.length > 1 ? `${guessed.slice(0, -1).join(', ')} e ${guessed.at(-1)}` : guessed[0]} ${guessed.length === 1 ? 'sai' : 'saem'} por suposição` : ''}.
          </p>
          <input
            className="input sf-wide"
            autoFocus
            value={s.form.publico}
            maxLength={300}
            placeholder={s.spec.entrada.publico || 'Em uma frase'}
            aria-label="Para quem é este vídeo"
            onChange={(e) => shortFilter.setForm({ publico: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && s.form.publico.trim() && start()}
            data-testid="filter-ask-input"
          />
          <div className="sf-ask-row">
            <button className="btn primary" disabled={!s.form.publico.trim()} onClick={start} data-testid="filter-ask-go">
              {Icon.spark} Avaliar
            </button>
            <button className="btn" title="Avalia sem o público: a IA supõe um e avisa" onClick={start} data-testid="filter-ask-skip">
              Pular
            </button>
          </div>
        </div>
      ) : (
        <button className="btn primary lg st-go" disabled={!ready || long || missing} onClick={go} data-testid="filter-go">
          {Icon.spark} {noVoice && blind.length ? 'Avaliar sem a fala' : 'Avaliar'}
        </button>
      )}
      <Failure />
      <SpecLine />
    </div>
  );
}

/** Os critérios em uso e a troca do arquivo. */
function SpecLine() {
  const s = useShortFilter();
  return (
    <div className="sf-spec" data-testid="filter-spec">
      <span>
        Critérios: versão <strong data-testid="filter-version">{s.spec.versao}</strong> ({s.specFrom === 'arquivo' ? 'arquivo que você trocou' : 'os que vêm com o Diretor'}) · {s.spec.criterios.length} critérios
        {s.spec.escondidos.length > 0 && (
          <span title={`${s.spec.escondidos.map((c) => `${c.codigo} (${c.criterio})`).join(', ')}: só se resolve com a resposta do criador e, nesta versão do filtro, não muda o veredito. Fica de fora da avaliação.`} data-testid="filter-hidden">
            {' '}
            · {s.spec.escondidos.map((c) => c.codigo).join(', ')} {s.spec.escondidos.length === 1 ? 'escondido' : 'escondidos'}
          </span>
        )}
        {s.spec.perguntados.length > 0 && (
          <span title="A IA não dá nota a este critério: depois da avaliação, a tela pergunta a você." data-testid="filter-asked">
            {' '}
            · {s.spec.perguntados.map((c) => c.codigo).join(', ')} {s.spec.perguntados.length === 1 ? 'perguntado' : 'perguntados'} a você
          </span>
        )}
      </span>
      <button className="st-linkbtn" title="Escolha o arquivo .json de uma versão nova do estudo. Ele só entra se estiver certo." onClick={() => void shortFilter.pickSpec()} data-testid="filter-spec-pick">
        Trocar arquivo…
      </button>
      {s.specFrom === 'arquivo' && (
        <button className="st-linkbtn" onClick={() => void shortFilter.resetSpec()} data-testid="filter-spec-reset">
          Voltar aos do Diretor
        </button>
      )}
      {s.spec.mudancas.length > 0 && (
        <details className="sf-changes" data-testid="filter-changes">
          <summary>O que mudou na versão {s.spec.versao}</summary>
          <ul>
            {s.spec.mudancas.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </details>
      )}
      {s.specWarnings.length > 0 && (
        <ul className="sf-spec-warnings" data-testid="filter-spec-warnings">
          {s.specWarnings.slice(0, 6).map((w, i) => (
            <li key={i}>Aviso: {w}</li>
          ))}
          {s.specWarnings.length > 6 && <li>E mais {s.specWarnings.length - 6}.</li>}
        </ul>
      )}
      {s.specNote && (
        <p className="st-bad" data-testid="filter-spec-note">
          {s.specNote}
        </p>
      )}
    </div>
  );
}

function Failure() {
  const { error } = useShortFilter();
  if (!error) return null;
  const name = error.kind === 'codex' ? 'Codex' : 'Claude';
  const fix = !error.kind ? null : error.missing ? (['install', `Instalar o ${name}`] as const) : error.fix === 'update_codex' ? (['update', 'Atualizar o Codex'] as const) : error.fix === 'git' ? (['git', 'Instalar o Git'] as const) : error.login ? (['login', 'Entrar na conta'] as const) : null;
  return (
    <div className="st-note warn" role="alert" data-testid="filter-error">
      <p>{error.message}</p>
      {fix && (
        <button className="btn small" onClick={() => void window.diretor?.aiTerminal(error.kind!, fix[0]).then((r) => (r.error ? showToast(r.error, true) : showToast('Siga a janela que abriu e depois tente de novo aqui.', false, { ms: 6000 })))}>
          {fix[1]}
        </button>
      )}
      {error.update && (
        <button className="btn small" onClick={() => void updateTool().then(shortFilter.clearError)}>
          Atualizar o baixador
        </button>
      )}
      {error.again && shortFilter.canRetry() && (
        <button className="btn small primary" title="Usa o que já foi medido do vídeo, sem medir de novo" onClick={() => void shortFilter.again()} data-testid="filter-again">
          Tentar de novo
        </button>
      )}
    </div>
  );
}

function StepLine({ label, s }: { label: string; s: StepState }) {
  return (
    <div className={`st-step ${s.state}`}>
      <i>{s.state === 'doing' ? <b className="st-spin" /> : s.state === 'done' ? '✓' : s.state === 'skip' ? '–' : ''}</i>
      <span>
        {label}
        {s.note && <small> · {s.note}</small>}
      </span>
    </div>
  );
}

function Progress() {
  const busy = useShortFilter().busy!;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="st-new" role="status" data-testid="filter-busy">
      <h2>Avaliando o vídeo</h2>
      <p className="hint st-cut">{busy.title}</p>
      <div className="st-note">
        {STEPS.map((x) => (
          <StepLine key={x.id} label={x.label} s={busy.steps[x.id]} />
        ))}
      </div>
      <div className="row">
        <button className="btn" onClick={shortFilter.stop} data-testid="filter-stop">
          Parar
        </button>
        <small className="hint">{Math.floor((Date.now() - busy.since) / 1000)} s · Pode fechar: continua sozinho.</small>
      </div>
    </div>
  );
}

// ---------- a avaliação aberta ----------
const copy = (text: string, done: string) => void navigator.clipboard.writeText(text).then(() => showToast(done), () => showToast('Não consegui copiar.', true));

function Detail({ e, onDelete }: { e: Evaluation; onDelete: (x: EvaluationEntry) => void }) {
  const { entries, spec } = useShortFilter();
  const entry = entries.find((x) => x.id === e.id);
  const tall = e.video.altura > e.video.largura;
  const notes = sortedCriteria(e);
  const why = verdictWhy(e);
  /** Os critérios em que as leituras da IA não deram a mesma nota, com a nota de cada uma. */
  const split = new Map((e.leituras?.divididos ?? []).map((d) => [d.codigo, d.nomes.join(', ')]));
  const blockName = (id: string) => e.criterios.find((c) => c.bloco === id)?.bloco_nome ?? spec.blocos.find((b) => b.id === id)?.nome ?? id;
  return (
    <div className="st-detail sf-detail" data-testid="filter-detail">
      <div className="st-top">
        <h2 className="sf-title st-cut" title={e.titulo}>
          {e.titulo}
        </h2>
        <button className="btn small" title="O relatório em texto, para colar onde quiser" onClick={() => copy(reportText(e), 'Relatório copiado.')} data-testid="filter-copy-report">
          {Icon.copy} Copiar relatório
        </button>
        <button className="btn small" title="O mesmo resultado em JSON, no formato do estudo" onClick={() => copy(JSON.stringify(evaluationJson(e), null, 2), 'JSON copiado.')} data-testid="filter-copy-json">
          Copiar JSON
        </button>
        <button className="btn icon" title="Excluir esta avaliação" aria-label="Excluir esta avaliação" onClick={() => entry && onDelete(entry)} data-testid="filter-remove">
          {Icon.trash}
        </button>
      </div>
      <p className="hint st-from">
        <span className="st-cut">
          {SOURCE_WORDS[e.origem.tipo]} · {e.origem.tipo === 'roteiro' ? 'cerca de ' : ''}
          {secText(e.video.duracao_s)} · {dateText(e.em)} · filtro versão {e.versao_filtro}
        </span>
        {e.origem.url && (
          <button className="st-linkbtn" onClick={() => void window.diretor?.openUrl(e.origem.url!)}>
            Abrir o vídeo
          </button>
        )}
        {e.por && <span title="Quem deu as notas. O veredito é conta do Diretor a partir delas.">· {answeredByText(e.por)}</span>}
      </p>

      <div className={`sf-verdict ${e.veredito}`} data-testid="filter-verdict" data-verdict={e.veredito}>
        <div>
          <strong>{e.veredito_nome}</strong>
          {e.avaliacao_parcial && (
            <span className="sf-tag warn" title="Algum critério que decide o veredito ficou sem nota. Veja “O que não deu para avaliar”." data-testid="filter-partial">
              avaliação parcial
            </span>
          )}
          {waitingAnswer(e) && (
            <span className="sf-tag warn" title="O veredito vale para o que a IA viu. Falta você ouvir o vídeo inteiro e responder à pergunta abaixo." data-testid="filter-waiting">
              {WAITING_WORDS}
            </span>
          )}
        </div>
        {answeredNo(e) && (
          <p className="sf-stop" data-testid="filter-speech-stop">
            {SPEECH_STOP}.
          </p>
        )}
        {why.pesou && (
          <p className="sf-why" data-testid="filter-why">
            Pesou no veredito: {why.pesou}.
          </p>
        )}
        {why.sugestoes && (
          <p className="sf-why" data-testid="filter-suggestions">
            Sugestões, sem mudar o veredito: {why.sugestoes}.
          </p>
        )}
        {e.leituras && (
          <p className="sf-why" title={`${READINGS_NOTICE}.`} data-testid="filter-readings">
            A IA leu {e.leituras.total} vezes. Veredito de cada leitura: {e.leituras.nomes.join(', ')}.{' '}
            {e.leituras.divididos.length ? `As leituras discordaram em ${e.leituras.divididos.map((d) => d.codigo).join(', ')}: vale a nota que se repetiu.` : 'As leituras deram as mesmas notas.'}
          </p>
        )}
        {e.resumo && <p>{e.resumo}</p>}
        {shortFilter.canConfirm(e) && (
          <p className="sf-confirm">
            <button className="btn small" title={`A IA lê o vídeo mais ${CONFIRM_READINGS - 1} vezes, sem medir de novo. Em cada critério fica a nota que se repetiu.`} onClick={() => void shortFilter.confirm()} data-testid="filter-confirm">
              Conferir com mais {CONFIRM_READINGS - 1} leituras
            </button>
            <span className="hint">Uma leitura só. As notas da IA mudam um pouco de uma leitura para outra; conferir gasta cerca de {CONFIRM_READINGS} vezes mais.</span>
          </p>
        )}
      </div>

      {e.origem.tipo === 'roteiro' && (
        <details className="sf-script-lines" data-testid="filter-script-lines">
          <summary>{SCRIPT_NOTICE} Ver o roteiro com o tempo estimado de cada linha.</summary>
          <ol>
            {(e.fatos.medidos.roteiro ?? []).map((l, i) => (
              <li key={i}>
                <span className="sf-when">
                  {secText(l.de_s)} a {secText(l.ate_s)}
                </span>{' '}
                {l.fala || '(sem fala)'}
                {(l.o_que_aparece || l.texto_na_tela) && (
                  <span className="sf-muted">
                    {l.o_que_aparece ? ` · aparece: ${l.o_que_aparece}` : ''}
                    {l.texto_na_tela ? ` · texto: ${l.texto_na_tela}` : ''}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}

      {e.perguntas?.map((q) => {
        const other = spec.versao !== e.versao_filtro;
        const lines = warningLines(e.avisos_de_fala ?? []);
        return (
          <div key={q.codigo} className={`sf-ask ${q.resposta ?? 'open'}`} data-testid="filter-ask" data-answer={q.resposta ?? ''}>
            <div className="sf-ask-top">
              <strong>{q.pergunta}</strong>
              <span className="sf-ask-btns" title={other ? `Esta avaliação foi feita com a versão ${e.versao_filtro} do filtro. Avalie o vídeo de novo para responder.` : undefined}>
                <button className={`btn small ${q.resposta === 'sim' ? 'primary' : ''}`} aria-pressed={q.resposta === 'sim'} disabled={other} onClick={() => void shortFilter.answer(e.id, q.codigo, 'sim')} data-testid="filter-ask-sim">
                  Sim
                </button>
                <button className={`btn small ${q.resposta === 'nao' ? 'primary' : ''}`} aria-pressed={q.resposta === 'nao'} disabled={other} onClick={() => void shortFilter.answer(e.id, q.codigo, 'nao')} data-testid="filter-ask-nao">
                  Não
                </button>
              </span>
            </div>
            <p className="hint">
              {q.codigo} · {q.criterio}. {q.como_checar}.
            </p>
            {(lines.length > 0 || warningsLimited(e)) && (
              <div className="sf-listen" data-testid="filter-listen">
                {lines.length > 0 ? (
                  <>
                    <p>Ouça com atenção estes segundos (são avisos, não notas):</p>
                    <ul>
                      {lines.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>Nenhum segundo para avisar.</p>
                )}
                {/* Num vídeo já exportado, a lista (mesmo vazia) não cobre os cortes feitos só na fala. */}
                {warningsLimited(e) && (
                  <p className="sf-listen-limit" data-testid="filter-listen-limit">
                    {SPEECH_WARNING_LIMIT}.
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}

      {e.quadros.length > 0 && (
        <div className={`st-prints sf-prints ${tall ? 'tall' : ''}`}>
          {e.quadros.map((q) => (
            <figure key={q.s}>
              <img src={q.img} alt="" />
              <figcaption>{secText(q.s)}</figcaption>
            </figure>
          ))}
        </div>
      )}

      <h4 className="sf-h">Formato e blocos</h4>
      <p className="sf-line">
        <strong>{e.video.formato_nome}</strong> <span className="hint">· confiança {e.video.formato_confianca === 'media' ? 'média' : e.video.formato_confianca}</span>
      </p>
      {e.blocos.length > 0 && (
        <div className="sf-blocks" data-testid="filter-blocks">
          {e.blocos.map((b) => (
            <span key={b.bloco} className="sf-block">
              <strong>{b.nome}</strong> {secText(b.inicio_s)} a {secText(b.fim_s)}
            </span>
          ))}
        </div>
      )}
      {e.fatos.primeira_prova && (
        <details className="sf-proof" data-testid="filter-proof">
          <summary>
            Primeira prova: <strong>{e.fatos.primeira_prova.s === null ? 'a IA não apontou' : secText(e.fatos.primeira_prova.s)}</strong>
            {e.fatos.primeira_prova.tipo && `, ${e.fatos.primeira_prova.tipo}`}
            {e.fatos.primeira_prova.hook_tipo && ` · hook ${HOOK_WORDS[e.fatos.primeira_prova.hook_tipo]}`}
            {e.fatos.primeira_prova.troca && ` · a IA tinha apontado ${secText(e.fatos.primeira_prova.troca.de_s)}`}
          </summary>
          {e.fatos.primeira_prova.candidatas.length ? (
            <ul>
              {e.fatos.primeira_prova.candidatas.map((c, i) => (
                <li key={i}>
                  <strong>{secText(c.segundo)}</strong> {c.o_que_aparece || 'sem descrição'} <span className="sf-tag">{c.sim ? 'mostra o que o hook promete' : 'não mostra'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="hint">A IA não listou nenhuma imagem nova.</p>
          )}
        </details>
      )}
      {e.suposicoes && (
        <p className="sf-line hint" data-testid="filter-guess">
          O que a IA supôs: {e.suposicoes}
        </p>
      )}

      <h4 className="sf-h">Correções</h4>
      {e.correcoes.length ? (
        <ol className="sf-fixes" data-testid="filter-fixes">
          {e.correcoes.map((c) => (
            <li key={c.prioridade}>
              {c.bloco && <span className="sf-tag">{blockName(c.bloco)}</span>} {c.o_que_fazer}
              {c.origem_s && (
                <small>
                  {' '}
                  Trecho de {secText(c.origem_s[0])} a {secText(c.origem_s[1])}
                  {c.destino_s !== null ? `, para ${secText(c.destino_s)}` : ''}.
                </small>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="sf-line hint">Nenhuma correção.</p>
      )}

      <h4 className="sf-h">Notas</h4>
      <table className="sf-notes" data-testid="filter-notes">
        <thead>
          <tr>
            <th>Nota</th>
            <th>Critério</th>
            <th>Segundo</th>
            <th>Motivo</th>
          </tr>
        </thead>
        <tbody>
          {notes.map((c) => (
            <tr key={c.codigo} data-code={c.codigo} data-note={c.nota}>
              <td>
                <span className={`sf-note ${c.nota}`}>{c.nota_nome}</span>
                {c.pesa_no_veredito === true && (
                  <span className="sf-tag warn sf-weight" title="Esta nota entra na conta do veredito.">
                    pesa no veredito
                  </span>
                )}
                {c.pesa_no_veredito === false && (
                  <span className="sf-tag sf-weight" title="Vale como sugestão: não muda o veredito.">
                    sugestão
                  </span>
                )}
                {split.has(c.codigo) && (
                  <span className="sf-tag sf-weight sf-split" title="A nota que cada leitura da IA deu. Vale a que se repetiu." data-testid="filter-split">
                    leituras: {split.get(c.codigo)}
                  </span>
                )}
              </td>
              <td>
                <strong>{c.codigo}</strong> {c.criterio}
                <small>
                  {c.bloco_nome} · {c.tipo_nome}
                  {c.criterio_inicial ? ' · critério inicial' : ''}
                </small>
              </td>
              <td className="sf-sec">{criterionSecond(e, c)}</td>
              <td>{c.motivo}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h4 className="sf-h">O que não deu para avaliar</h4>
      {e.limites.length ? (
        <ul className="sf-limits" data-testid="filter-limits">
          {e.limites.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      ) : (
        <p className="sf-line hint">Nada ficou de fora.</p>
      )}

      <Numbers key={`${e.id}-${e.resultado_real?.anotado_em ?? 0}`} e={e} />
      <p className="hint sf-small">O filtro evita erros conhecidos, mas não prevê viralização.</p>
    </div>
  );
}

/** "1.234", "1234,5" ou "1 234" viram número; vazio ou outra coisa, null. */
function numberOf(text: string): number | null {
  let t = text.trim().replace(/\s+/g, '');
  if (!t) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
}
const numberText = (n: number) => String(n).replace('.', ',');

/** Os números reais do post, anotados depois: os campos e as contas vêm do arquivo de critérios. */
function Numbers({ e }: { e: Evaluation }) {
  const { spec } = useShortFilter();
  const rule = spec.numeros_do_post;
  const saved = e.resultado_real;
  const [link, setLink] = useState(saved?.link ?? e.origem.url ?? '');
  const [age, setAge] = useState(String(saved?.idade_dias ?? rule.idade_padrao_dias));
  const [obs, setObs] = useState(saved?.obs ?? '');
  // O que foi digitado em cada campo: os números como texto (com vírgula), e os campos de texto do arquivo como estão.
  const [typed, setTyped] = useState<Record<string, string>>(() => ({ ...Object.fromEntries(Object.entries(saved?.numeros ?? {}).map(([k, v]) => [k, numberText(v)])), ...(saved?.textos ?? {}) }));
  const [saving, setSaving] = useState(false);
  const ageN = numberOf(age);
  const median = shortFilter.median(e.id, ageN === null ? null : Math.round(ageN), link);
  const numbers: Record<string, number> = {};
  const texts: Record<string, string> = {};
  for (const f of rule.campos) {
    if (f.tipo === 'texto') {
      if ((typed[f.id] ?? '').trim()) texts[f.id] = typed[f.id].trim();
      continue;
    }
    const n = median && f.id === median.campo ? median.valor : numberOf(typed[f.id] ?? '');
    if (n !== null) numbers[f.id] = n;
  }
  const bad = rule.campos.filter((f) => !f.tipo && (typed[f.id] ?? '').trim() && numberOf(typed[f.id]) === null && !(median && f.id === median.campo)).map((f) => f.nome);
  const values = postIndicators(spec, numbers);
  const blockName = (id: string) => spec.blocos.find((b) => b.id === id)?.nome ?? id;
  const any = Object.keys(numbers).some((k) => !(median && k === median.campo)) || Object.keys(texts).length > 0;
  const save = async () => {
    setSaving(true);
    const ok = await shortFilter.saveResult(e.id, { link: link.trim(), idade_dias: ageN === null ? null : Math.round(ageN), numeros: numbers, textos: texts, mediana_de_posts: median && numbers[median.campo] !== undefined ? median.posts : null, obs: obs.trim() });
    setSaving(false);
    if (ok) showToast('Números do post guardados nesta avaliação.');
  };
  return (
    <div className="sf-numbers" data-testid="filter-numbers">
      <h4 className="sf-h">Depois de postar: os números reais</h4>
      <p className="hint sf-small">Anote sempre com a mesma idade de publicação: os números só se comparam na mesma idade. Eles ficam guardados com a versão {e.versao_filtro} do filtro.</p>
      <div className="sf-two">
        <div>
          <label className="st-label">Link do post</label>
          <input className="input sf-wide" value={link} maxLength={2000} aria-label="Link do post" onChange={(ev) => setLink(ev.target.value)} data-testid="filter-post-link" />
        </div>
        <div>
          <label className="st-label">Dias desde a publicação</label>
          <input className="input sf-wide" value={age} inputMode="numeric" aria-label="Dias desde a publicação" onChange={(ev) => setAge(ev.target.value)} data-testid="filter-post-age" />
        </div>
      </div>
      <div className="sf-fields">
        {rule.campos.map((f) => {
          const auto = median && f.id === median.campo;
          if (f.tipo === 'texto')
            return (
              <label key={f.id} className="sf-field sf-field-text" title={f.ajuda}>
                <span>
                  {f.nome}
                  {f.opcional && <small> opcional</small>}
                </span>
                <input className="input" value={typed[f.id] ?? ''} maxLength={300} placeholder={f.ajuda} aria-label={f.nome} onChange={(ev) => setTyped({ ...typed, [f.id]: ev.target.value })} data-testid={`filter-text-${f.id}`} />
              </label>
            );
          return (
            <label key={f.id} className="sf-field" title={f.ajuda}>
              <span>
                {f.nome}
                {f.unidade ? ` (${f.unidade})` : ''}
                {f.opcional && <small> opcional</small>}
              </span>
              <input className="input" value={auto ? numberText(median.valor) : (typed[f.id] ?? '')} disabled={!!auto} inputMode="decimal" aria-label={f.nome} onChange={(ev) => setTyped({ ...typed, [f.id]: ev.target.value })} data-testid={`filter-number-${f.id}`} />
              {auto && (
                <small data-testid="filter-median">
                  calculada de {median.posts} posts com {Math.round(ageN!)} dias
                </small>
              )}
            </label>
          );
        })}
      </div>
      {bad.length > 0 && (
        <p className="st-bad" data-testid="filter-number-bad">
          Só números em: {bad.join(', ')}.
        </p>
      )}
      <table className="sf-notes sf-values" data-testid="filter-indicators">
        <tbody>
          {values.map((v) => (
            <tr key={v.id} data-indicator={v.id}>
              <td>{v.nome}</td>
              <td className="sf-sec">{v.valor === null ? 'falta número' : `${numberText(v.valor)}${v.unidade ? ` ${v.unidade}` : ''}`}</td>
              <td>
                {v.indica}
                <small>Olhar: {v.olhar.map(blockName).join(', ')}</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="st-label">Observações</label>
      <textarea className="input sf-wide sf-obs" value={obs} maxLength={2000} aria-label="Observações" onChange={(ev) => setObs(ev.target.value)} data-testid="filter-post-obs" />
      <div className="row sf-save">
        <button className="btn primary" disabled={saving || bad.length > 0 || (!any && !saved)} onClick={() => void save()} data-testid="filter-post-save">
          {Icon.check} Guardar os números
        </button>
        {saved && <small className="hint">Anotado em {dateText(saved.anotado_em)}.</small>}
      </div>
      <ul className="sf-limits hint">
        {rule.avisos.map((a, i) => (
          <li key={i}>{a}</li>
        ))}
      </ul>
    </div>
  );
}
