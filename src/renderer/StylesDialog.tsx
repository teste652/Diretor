// Mídia › Estilos: os vídeos que inspiram, guardados como estilo. À esquerda a lista, à direita o estilo aberto (as partes
// com a caixinha para usar, tudo editável) ou o Novo estilo. O trabalho fica em stylesStudio.ts.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CLOCK_HINT, clockText } from '../core/download';
import { fontDef, FONTS, userFontList } from '../core/fonts';
import { type BlockId, filledBlocks, isWritten, OWN_STYLE_NAME, OWN_TEXT_MAX, STYLE_BLOCKS, STYLE_MAX_SECONDS, type StyleEntry, type VideoStyle } from '../core/videoStyle';
import { answeredByText } from '../shared/aiModels';
import { AskModel } from './AskModel';
import { ContextMenu } from './ContextMenu';
import { FigureTiles, SceneTiles } from './FigurePanel';
import { studio } from './coverStudio';
import { updateTool } from './downloads';
import { mediaKind } from './MediaPanel';
import { styles, type StyleStep, type StepState, useStyles } from './stylesStudio';
import { useSession } from './store';
import { ColorField, Icon, showToast, TextField } from './ui';
import './styles-dialog.css';

const STEPS: { id: StyleStep; label: string }[] = [
  { id: 'baixar', label: 'Baixar o vídeo' },
  { id: 'medir', label: 'Medir cortes, animações, cor e batida' },
  { id: 'quadros', label: 'Tirar os quadros' },
  { id: 'fala', label: 'Ouvir a fala' },
  { id: 'ia', label: 'Descrever o estilo' },
];
const short = (s: number) => clockText(s).replace(/^0:0?/, '');

export function StylesDialog() {
  const s = useStyles();
  return s.open ? <Card /> : null;
}

function Card() {
  const s = useStyles();
  const card = useRef<HTMLDivElement>(null);
  const [deleting, setDeleting] = useState<StyleEntry | null>(null);
  useEffect(() => {
    card.current?.focus();
    // O campo que tinha o foco saiu da tela (gravou uma linha, apagou uma cor): as teclas voltam para a janela, e não para
    // os atalhos da linha do tempo atrás dela.
    const lost = (e: KeyboardEvent) => {
      if (e.target !== document.body) return;
      e.stopPropagation();
      if (e.key === 'Escape') styles.hide();
      else card.current?.focus();
    };
    window.addEventListener('keydown', lost, true);
    return () => window.removeEventListener('keydown', lost, true);
  }, []);
  return (
    // As teclas usadas aqui não chegam aos atalhos da linha do tempo.
    <div
      className="modal-bg"
      onPointerDown={(e) => e.target === e.currentTarget && styles.hide()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !deleting && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) styles.hide();
      }}
      data-testid="styles-dialog"
    >
      <div className="st-card" role="dialog" aria-label="Estilos" tabIndex={-1} ref={card}>
        <div className="st-head">
          <h3>Estilos</h3>
          <span className="hint">O jeito dos vídeos que inspiram você, e o seu, para usar nos seus.</span>
          <button className="btn icon" aria-label="Fechar" onClick={styles.hide} data-testid="styles-close">
            ✕
          </button>
        </div>
        <div className="st-body">
          <Side onDelete={setDeleting} />
          <div className="st-main scroll">{s.view === 'novo' || !s.current ? <NewStyle /> : <Detail key={s.current.id} style={s.current} onDelete={setDeleting} />}</div>
        </div>
        {s.picks.length > 0 && <UseBar />}
      </div>
      {deleting && <DeleteStyle entry={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}

// ---------- a lista ----------
function Side({ onDelete }: { onDelete: (e: StyleEntry) => void }) {
  const s = useStyles();
  const [menu, setMenu] = useState<{ e: StyleEntry; x: number; y: number } | null>(null);
  return (
    <div className="st-side">
      <button className={`btn primary ${s.view === 'novo' ? 'here' : ''}`} onClick={styles.newOne} data-testid="styles-new">
        {Icon.plus} Novo estilo
      </button>
      <div className="st-list scroll" data-testid="styles-list">
        {s.busy && (
          <button className={`st-item busy ${s.view === 'novo' ? 'on' : ''}`} onClick={styles.newOne}>
            <i className="st-spin" />
            <span>
              <strong>{s.busy.own ? 'Organizando…' : 'Analisando…'}</strong>
              <small>{s.busy.title}</small>
            </span>
          </button>
        )}
        {s.entries.map((e) => {
          const used = s.picks.some((p) => p.id === e.id);
          return (
            <div key={e.id} className={`st-item ${s.view === 'estilo' && s.current?.id === e.id ? 'on' : ''}`} onContextMenu={(ev) => (ev.preventDefault(), setMenu({ e, x: ev.clientX, y: ev.clientY }))} data-testid="styles-item" data-style-id={e.id}>
              <button className="st-open" onClick={() => void styles.open(e.id)} title={e.summary}>
                {e.cover ? <img src={e.cover} alt="" /> : <i className={`st-noimg ${isWritten(e) ? 'own' : ''}`}>{e.source.kind === 'meu' ? Icon.pencil : e.source.kind === 'pronto' ? Icon.spark : null}</i>}
                <span>
                  <strong>{e.name}</strong>
                  <span className="st-dots">
                    {e.colors.map((c) => (
                      <i key={c} style={{ background: c }} />
                    ))}
                  </span>
                  {used ? <small className="st-used">no próximo pedido</small> : e.always ? <small className="st-used st-star" title="Já vem marcado nos vídeos novos">★ nos vídeos novos</small> : null}
                </span>
              </button>
              <button
                className="btn icon ghost st-more"
                aria-label={`Mais opções de ${e.name}`}
                title="Mais opções"
                onClick={(ev) => {
                  const r = ev.currentTarget.getBoundingClientRect();
                  setMenu({ e, x: r.left, y: r.bottom + 4 });
                }}
                data-testid="styles-more"
              >
                ⋯
              </button>
            </div>
          );
        })}
        {s.loaded && !s.entries.length && !s.busy && <p className="hint">Nenhum estilo ainda.</p>}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          height={130}
          label={`Opções de ${menu.e.name}`}
          testId="styles-menu"
          onClose={() => setMenu(null)}
          items={[
            { label: 'Usar tudo no próximo pedido', act: () => styles.toggleAll(menu.e.id, true), testId: 'styles-menu-use' },
            ...(menu.e.source.url ? [{ label: 'Abrir o vídeo de origem', act: () => void window.diretor?.openUrl(menu.e.source.url!), testId: 'styles-menu-source' }] : []),
            'line',
            { label: 'Excluir estilo', act: () => onDelete(menu.e), testId: 'styles-menu-delete', danger: true },
          ]}
        />
      )}
    </div>
  );
}

/** Confirma o Excluir: mostra o nome e as imagens (o Cancelar já vem em foco). */
function DeleteStyle({ entry, onClose }: { entry: StyleEntry; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [prints, setPrints] = useState<string[]>(entry.cover ? [entry.cover] : []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    el.querySelector<HTMLButtonElement>('[data-testid=styles-delete-cancel]')?.focus();
    return () => el.close();
  }, []);
  useEffect(() => {
    let on = true;
    void window.diretor?.stylesLoad(entry.id).then((s) => on && s && setPrints(s.prints.slice(0, 4).map((p) => p.img)));
    return () => void (on = false);
  }, [entry.id]);
  return (
    <dialog
      ref={ref}
      className="ph-confirm"
      aria-labelledby="st-del-title"
      onCancel={(e) => (e.preventDefault(), onClose())}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => (e.stopPropagation(), e.target === e.currentTarget && onClose())}
      data-testid="styles-delete"
    >
      <div className="ph-confirm-box">
        <strong id="st-del-title" className="ph-confirm-title">
          Excluir o estilo “{entry.name}”?
        </strong>
        {prints.length > 0 && (
          <div className="st-del-prints">
            {prints.map((p, i) => (
              <img key={i} src={p} alt="" />
            ))}
          </div>
        )}
        <p>Ele sai da lista em todos os projetos e vai para a Lixeira do computador. Os vídeos que você já fez com ele não mudam.</p>
        <div className="ph-confirm-actions">
          <button type="button" className="btn lg" onClick={onClose} data-testid="styles-delete-cancel">
            Cancelar
          </button>
          <button
            type="button"
            className="btn lg danger-fill"
            onClick={() => {
              onClose();
              void styles.remove(entry.id).then((ok) => ok && showToast(`Estilo “${entry.name}” excluído.`));
            }}
            data-testid="styles-delete-ok"
          >
            Excluir estilo
          </button>
        </div>
      </div>
    </dialog>
  );
}

// ---------- novo estilo ----------
function NewStyle() {
  const s = useStyles();
  const { writer, cli } = useSyncExternalStore(studio.subscribe, studio.get);
  const media = useSession().project.media.filter((m) => mediaKind(m) === 'video');
  const [link, setLink] = useState('');
  const [mode, setMode] = useState<'video' | 'meu'>('video');
  const [mine, setMine] = useState({ name: OWN_STYLE_NAME, text: '' });
  const go = (v: string) => {
    if (v.trim()) void styles.addLink(v).then((made) => made && setLink(''));
  };
  const own = (text: string) => void styles.addOwn(text, mine.name).then((made) => made && setMine({ name: OWN_STYLE_NAME, text: '' }));
  if (s.busy) return <Progress />;
  if (s.choosing) return <Piece key={s.choosing.title} />;
  const who = (
    <>
      {cli?.claude && cli.codex && (
        <>
          <label className="st-label">Quem descreve</label>
          <select className="input" value={writer} aria-label="Quem descreve o estilo" onChange={(e) => studio.setWriter(e.target.value as 'claude' | 'codex')}>
            <option value="claude">Claude</option>
            <option value="codex">Codex</option>
          </select>
        </>
      )}
      {(cli?.claude || cli?.codex) && <AskModel screen="estilos" disabled={false} />}
    </>
  );
  const tabs = (
    <div className="seg st-modes" role="radiogroup" aria-label="De onde vem o estilo">
      <button role="radio" aria-checked={mode === 'video'} className={mode === 'video' ? 'on' : ''} onClick={() => setMode('video')} data-testid="styles-mode-video">
        De um vídeo
      </button>
      <button role="radio" aria-checked={mode === 'meu'} className={mode === 'meu' ? 'on' : ''} onClick={() => setMode('meu')} data-testid="styles-mode-own">
        Do meu jeito
      </button>
    </div>
  );
  if (mode === 'meu')
    return (
      <div className="st-new">
        {tabs}
        <h2>O seu estilo, sem vídeo</h2>
        <p className="hint">Escreva solto o que você gosta de usar. A IA separa nas sete partes, e você muda quando quiser.</p>
        <label className="st-label">Nome</label>
        <input className="input st-wide" value={mine.name} maxLength={60} aria-label="Nome do estilo" onChange={(e) => setMine({ ...mine, name: e.target.value })} data-testid="styles-own-name" />
        <label className="st-label">Como você gosta dos seus vídeos</label>
        <textarea
          className="input st-own-text"
          value={mine.text}
          maxLength={OWN_TEXT_MAX}
          rows={7}
          placeholder="Ex.: gosto de riser antes das viradas, som de câmera nas fotos, o vídeo deslizando para cima com um pouco de desfoque, animações 3D, grid no fundo…"
          aria-label="Como você gosta dos seus vídeos"
          onChange={(e) => setMine({ ...mine, text: e.target.value })}
          data-testid="styles-own-text"
        />
        {who}
        <button className="btn primary lg st-go" disabled={!mine.text.trim()} onClick={() => own(mine.text)} data-testid="styles-own-go">
          {Icon.spark} Organizar com a IA
        </button>
        <button className="btn st-go st-blank" title="Cria o estilo vazio, com as sete partes abertas para você escrever" onClick={() => own('')} data-testid="styles-own-blank">
          Começar em branco
        </button>
        <Failure />
      </div>
    );
  return (
    <div className="st-new">
      {tabs}
      <h2>Novo estilo a partir de um vídeo</h2>
      <p className="hint">Funciona melhor com vídeo curto. Fica guardada só a análise com umas imagens pequenas, não o vídeo.</p>
      <label className="st-label">Link do vídeo (YouTube, Instagram, TikTok…)</label>
      <div className="row">
        <input className="input" value={link} placeholder="Cole aqui o link" aria-label="Link do vídeo" onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go(link)} data-testid="styles-link" />
        <button className="btn" onClick={() => void window.diretor?.readClipboardText().then((t) => t.trim() && setLink(t.trim()))}>
          Colar
        </button>
      </div>
      {media.length > 0 && (
        <>
          <label className="st-label">Ou um vídeo da Mídia deste projeto</label>
          <select className="input" value="" aria-label="Vídeo da Mídia" onChange={(e) => void styles.addMedia(media.find((m) => m.id === e.target.value)!)} data-testid="styles-media">
            <option value="" disabled>
              Escolher…
            </option>
            {media.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </>
      )}
      {who}
      <button className="btn primary lg st-go" disabled={!link.trim()} onClick={() => go(link)} data-testid="styles-go">
        {Icon.spark} Analisar o estilo
      </button>
      <Failure />
    </div>
  );
}

function Failure() {
  const { error } = useStyles();
  if (!error) return null;
  const name = error.kind === 'codex' ? 'Codex' : 'Claude';
  const fix = !error.kind ? null : error.missing ? (['install', `Instalar o ${name}`] as const) : error.fix === 'update_codex' ? (['update', 'Atualizar o Codex'] as const) : error.fix === 'git' ? (['git', 'Instalar o Git'] as const) : error.login ? (['login', 'Entrar na conta'] as const) : null;
  return (
    <div className="st-note warn" role="alert" data-testid="styles-error">
      <p>{error.message}</p>
      {fix && (
        <button className="btn small" onClick={() => void window.diretor?.aiTerminal(error.kind!, fix[0]).then((r) => (r.error ? showToast(r.error, true) : showToast('Siga a janela que abriu e depois tente de novo aqui.', false, { ms: 6000 })))}>
          {fix[1]}
        </button>
      )}
      {error.update && (
        <button className="btn small" onClick={() => void updateTool().then(styles.clearError)}>
          Atualizar o baixador
        </button>
      )}
      {error.again && (
        <button className="btn small primary" title="Usa o que já foi lido do vídeo, sem baixar de novo" onClick={() => void styles.again()} data-testid="styles-again">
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
  const busy = useStyles().busy!;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="st-new" role="status" data-testid="styles-busy">
      <h2>{busy.own ? 'Organizando o seu estilo' : 'Analisando o vídeo'}</h2>
      <p className="hint st-cut">{busy.title}</p>
      <div className="st-note">
        {STEPS.filter((x) => !busy.own || x.id === 'ia').map((x) => (
          <StepLine key={x.id} label={x.label} s={busy.steps[x.id]} />
        ))}
      </div>
      <div className="row">
        <button className="btn" onClick={styles.stop} data-testid="styles-stop">
          Parar
        </button>
        <small className="hint">{Math.floor((Date.now() - busy.since) / 1000)} s · Pode fechar: continua sozinho.</small>
      </div>
    </div>
  );
}

/** Vídeo com mais de 3 minutos: qual pedaço analisar. */
function Piece() {
  const t = useStyles().choosing!;
  const [from, setFrom] = useState('0:00:00');
  const [to, setTo] = useState(clockText(Math.min(STYLE_MAX_SECONDS, t.duration ?? STYLE_MAX_SECONDS)));
  const [error, setError] = useState('');
  const go = () => setError(styles.choosePiece(from, to) ?? '');
  return (
    <div className="st-new" data-testid="styles-piece">
      <h2>Qual pedaço?</h2>
      <p className="hint st-cut">
        {t.title}
        {t.duration ? ` · ${short(t.duration)}` : ''}
      </p>
      <p>A análise olha até {STYLE_MAX_SECONDS / 60} minutos. Escolha o pedaço com o design de que você mais gostou.</p>
      <div className="row st-piece" title={CLOCK_HINT}>
        <span>Do</span>
        <input className="input" value={from} aria-label="Começo" onChange={(e) => setFrom(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} data-testid="styles-from" />
        <span>até</span>
        <input className="input" value={to} aria-label="Fim" onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} data-testid="styles-to" />
      </div>
      {error && (
        <p className="st-bad" data-testid="styles-piece-error">
          {error}
        </p>
      )}
      <div className="row">
        <button className="btn primary" onClick={go} data-testid="styles-piece-go">
          {Icon.spark} Analisar este pedaço
        </button>
        <button className="btn" onClick={styles.cancelPiece}>
          Voltar
        </button>
      </div>
    </div>
  );
}

// ---------- o estilo aberto ----------
function Detail({ style: s, onDelete }: { style: VideoStyle; onDelete: (e: StyleEntry) => void }) {
  const { picks, entries, undo, telling } = useStyles();
  const own = s.source.kind === 'meu';
  const written = isWritten(s);
  const [more, setMore] = useState('');
  const [tab, setTab] = useState<'cenas' | 'regras'>('cenas');
  const tell = () =>
    void styles.tellMore(more).then((n) => {
      if (n === null) return;
      setMore('');
      showToast(n ? `${n} ${n === 1 ? 'coisa nova guardada' : 'coisas novas guardadas'} no seu estilo.` : 'Isso já estava no seu estilo.');
    });
  const mine = picks.find((p) => p.id === s.id)?.blocks ?? [];
  const filled = filledBlocks(s);
  const all = filled.length > 0 && filled.every((b) => mine.includes(b));
  const entry = entries.find((e) => e.id === s.id);
  const from = own ? 'Escrito por você' : s.source.kind === 'pronto' ? 'Pronto do Diretor: mude como quiser' : s.source.kind === 'mistura' ? `Juntou: ${s.source.title}` : `${s.source.title}${s.source.channel ? ` · ${s.source.channel}` : ''}`;
  return (
    <div className="st-detail" data-testid="styles-detail">
      <div className="st-top">
        <div className="st-name" title="Clique para mudar o nome">
          <TextField value={s.name} onCommit={(v) => void styles.rename(s.id, v)} testId="styles-name" />
        </div>
        {undo && (
          <button className="btn small" title="Volta a última mudança feita neste estilo" onClick={() => void styles.undo()} data-testid="styles-undo">
            {Icon.undo} Desfazer
          </button>
        )}
        <button className="btn icon" title="Excluir este estilo" aria-label="Excluir este estilo" onClick={() => entry && onDelete(entry)} data-testid="styles-remove">
          {Icon.trash}
        </button>
      </div>
      {s.summary && !s.kit && <p className="st-summary">{s.summary}</p>}
      <p className="hint st-from">
        <span className="st-cut">{from}</span>
        {s.source.url && (
          <button className="st-linkbtn" onClick={() => void window.diretor?.openUrl(s.source.url!)}>
            Abrir o vídeo
          </button>
        )}
        {s.by && <span title={own ? 'Quem separou o que você escreveu nas partes.' : 'Quem descreveu. O que tem a marca “medido” foi contado pelo Diretor no próprio vídeo.'}>· {own ? 'organizado por ' : ''}{answeredByText(s.by)}</span>}
      </p>
      {own && (
        <div className="st-more-box" data-testid="styles-tell">
          <textarea
            className="input st-own-text"
            value={more}
            rows={2}
            maxLength={OWN_TEXT_MAX}
            disabled={telling}
            placeholder="Contar mais do que você gosta… A IA guarda só o que é novo, na parte certa."
            aria-label="Contar mais do que você gosta"
            onChange={(e) => setMore(e.target.value)}
            data-testid="styles-tell-text"
          />
          <button className="btn primary" disabled={telling || !more.trim()} onClick={tell} data-testid="styles-tell-go">
            {telling ? <i className="st-spin" /> : Icon.spark} {telling ? 'Organizando…' : 'Acrescentar'}
          </button>
        </div>
      )}
      {s.kit && (
        <div className="row st-kit">
          <div className="seg" role="tablist" aria-label="O que ver deste estilo">
            <button role="tab" aria-selected={tab === 'cenas'} className={tab === 'cenas' ? 'on' : ''} onClick={() => setTab('cenas')} data-testid="styles-tab-scenes">
              Cenas e personagens
            </button>
            <button role="tab" aria-selected={tab === 'regras'} className={tab === 'regras' ? 'on' : ''} onClick={() => setTab('regras')} data-testid="styles-tab-rules">
              Texto para a IA
            </button>
          </div>
          <button
            className="btn primary"
            title="Leva o estilo para o chat: escreva que parte da sua fala você quer ver ilustrada"
            onClick={() => {
              styles.toggleAll(s.id, true);
              toChat();
            }}
            data-testid="styles-kit-ask"
          >
            {Icon.chat} Pedir uma cena à IA
          </button>
        </div>
      )}
      {s.kit && tab === 'cenas' && (
        <div className="st-figures">
          {s.prints[0] && <img className="st-reference" src={s.prints[0].img} alt="A imagem de referência do estilo" data-testid="styles-reference" />}
          <h4>Cenas prontas</h4>
          <SceneTiles onDone={styles.hide} />
          <h4>Personagens e cenário</h4>
          <FigureTiles onDone={styles.hide} />
        </div>
      )}
      {s.kit && tab === 'regras' && <p className="hint">É isto que a IA lê quando você pede uma cena neste estilo, junto com a imagem de referência. Você não precisa mexer aqui; se quiser mudar uma regra, é só editar.</p>}
      {(!s.kit || tab === 'regras') && <Rules style={s} mine={mine} filled={filled} all={all} written={written} />}
    </div>
  );
}

/** As imagens e as sete partes do estilo, com a caixinha de cada uma. */
function Rules({ style: s, mine, filled, all, written }: { style: VideoStyle; mine: BlockId[]; filled: BlockId[]; all: boolean; written: boolean }) {
  return (
    <>
      {s.prints.length > 0 && !s.kit && (
        <div className={`st-prints ${s.source.height > s.source.width ? 'tall' : ''}`}>
          {s.prints.map((p) => (
            <img key={p.t} src={p.img} alt="" title={`Aos ${Math.round(p.t * 10) / 10} s`} />
          ))}
        </div>
      )}
      <label className="st-always" title="Quando você pedir um vídeo novo no chat, este estilo já vem escolhido no resumo do pedido. Dá para desmarcar na hora.">
        <input type="checkbox" checked={!!s.always} disabled={!filled.length} onChange={(e) => void styles.setAlways(e.target.checked)} data-testid="styles-always" />
        Já vir marcado nos vídeos novos
      </label>
      <div className="st-choose">
        <h4>O que usar deste estilo</h4>
        <label>
          <input type="checkbox" checked={all} onChange={(e) => styles.toggleAll(s.id, e.target.checked)} data-testid="styles-all" /> Tudo
        </label>
      </div>
      <div className="st-blocks">
        {STYLE_BLOCKS.filter((b) => written || s.blocks[b.id] || filled.includes(b.id)).map((b) => (
          <Block key={b.id} style={s} id={b.id} label={b.label} hint={b.hint} on={mine.includes(b.id)} empty={!filled.includes(b.id)} />
        ))}
      </div>
    </>
  );
}

function Block({ style: s, id, label, hint, on, empty }: { style: VideoStyle; id: BlockId; label: string; hint: string; on: boolean; empty: boolean }) {
  const b = s.blocks[id];
  const [adding, setAdding] = useState(false);
  let extra: ReactNode = null;
  if (id === 'cor' && s.colors.length)
    extra = (
      <div className="st-colors">
        {s.colors.map((c, i) => (
          <div key={i} className="st-color">
            <ColorField value={c.hex} title={`${c.role || 'Cor'}: clique para trocar`} onCommit={(v) => void styles.edit((x) => (x.colors[i].hex = v.toLowerCase()))} />
            <span>
              {c.role || 'cor'}
              <small>{c.hex}</small>
            </span>
            <Drop what={`a cor ${c.hex}`} act={() => void styles.edit((x) => x.colors.splice(i, 1))} />
          </div>
        ))}
      </div>
    );
  if (id === 'textos' && s.fonts.length)
    extra = (
      <div className="st-fonts">
        {s.fonts.map((f, i) => (
          <div key={i} className="st-font">
            <span className="st-sample" style={{ fontFamily: `"${f.family}"` }}>
              Abc
            </span>
            <span>
              <small title={f.looks}>{f.role}</small>
              <select className="input" value={f.family} aria-label={`Fonte do ${f.role}`} title={f.looks ? `No vídeo: ${f.looks}` : undefined} onChange={(e) => void styles.edit((x) => (x.fonts[i].family = e.target.value))}>
                {[...new Set([...(fontDef(f.family) ? [] : [f.family]), ...FONTS.map((x) => x.family), ...userFontList().map((x) => x.family)])].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </span>
            <Drop what={`a fonte do ${f.role}`} act={() => void styles.edit((x) => x.fonts.splice(i, 1))} />
          </div>
        ))}
      </div>
    );
  if (id === 'animacoes' && s.strips.length)
    extra = (
      <div className="st-strips">
        {s.strips.map((x) => (
          <figure key={x.t}>
            <img src={x.img} alt="" />
            <figcaption>{x.duration > 0.06 ? `Dura ${String(Math.round(x.duration * 100) / 100).replace('.', ',')} s` : 'Aparece de uma vez, sem animação'}</figcaption>
          </figure>
        ))}
      </div>
    );
  if (id === 'cortes' && s.cuts.length)
    extra = (
      <div className="st-strips">
        {s.cuts.map((x) => (
          <figure key={x.t}>
            <img src={x.img} alt="" />
            <figcaption>O corte aos {String(Math.round(x.t * 10) / 10).replace('.', ',')} s, quadro a quadro</figcaption>
          </figure>
        ))}
      </div>
    );
  return (
    <section className={`st-block ${on ? 'on' : ''}`} data-testid={`styles-block-${id}`}>
      <label className="st-block-head" title={hint}>
        <input type="checkbox" checked={on} disabled={empty} onChange={(e) => styles.toggle(s.id, id, e.target.checked)} data-testid={`styles-check-${id}`} />
        <strong>{label}</strong>
      </label>
      {b?.summary && <p>{b.summary}</p>}
      {extra}
      <ul>
        {b?.points.map((p, i) => (
          <li key={`${i}${p.text}`}>
            <EditText value={p.text} onCommit={(v) => void styles.edit((x) => (x.blocks[id]!.points[i] = { text: v }))} />
            {p.measured && (
              <small className="st-measured" title="Contado pelo Diretor no próprio vídeo. O resto foi a IA que descreveu olhando os quadros.">
                medido
              </small>
            )}
            <Drop what="esta linha" act={() => void styles.edit((x) => x.blocks[id]!.points.splice(i, 1))} />
          </li>
        ))}
        {adding && (
          <li>
            <EditText
              value=""
              open
              onCommit={(v) => void styles.edit((x) => (x.blocks[id] ??= { summary: '', points: [] }).points.push({ text: v }))}
              onClose={() => setAdding(false)}
            />
          </li>
        )}
      </ul>
      {!adding && (
        <button className="st-linkbtn" onClick={() => setAdding(true)} data-testid={`styles-add-${id}`}>
          + Escrever mais
        </button>
      )}
    </section>
  );
}

function Drop({ what, act }: { what: string; act: () => void }) {
  return (
    <button className="st-x" title={`Tirar ${what} do estilo`} aria-label={`Tirar ${what} do estilo`} onClick={act}>
      ×
    </button>
  );
}

/** Uma linha que vira caixa de texto ao clicar. Enter ou clicar fora grava; Esc desiste. */
function EditText({ value, open, onCommit, onClose }: { value: string; open?: boolean; onCommit: (v: string) => void; onClose?: () => void }) {
  const [text, setText] = useState<string | null>(open ? value : null);
  const gone = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [text]);
  if (text === null)
    return (
      <button className="st-text" title="Clique para mudar" onClick={() => ((gone.current = false), setText(value))}>
        {value}
      </button>
    );
  const close = (save: boolean) => {
    if (gone.current) return;
    gone.current = true;
    const v = text.trim();
    setText(null);
    if (save && v && v !== value) onCommit(v);
    onClose?.();
  };
  return (
    <textarea
      ref={box}
      className="input"
      autoFocus
      rows={1}
      maxLength={600}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => close(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), close(true));
        if (e.key === 'Escape') (e.stopPropagation(), close(false));
      }}
    />
  );
}

/** Fecha a janela e põe o cursor na caixa do chat. */
function toChat(): void {
  styles.hide();
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('[data-testid=ai-input]')?.focus());
}

/** O que foi marcado, para levar ao chat (ou guardar junto, quando veio de mais de um estilo). */
function UseBar() {
  const { picks } = useStyles();
  return (
    <div className="st-usebar" data-testid="styles-usebar">
      <span title={styles.label()}>
        <b>Vai no próximo pedido:</b> {styles.label()}
      </span>
      <button className="btn" onClick={styles.clearPicks}>
        Limpar
      </button>
      {picks.length > 1 && (
        <button className="btn" title="Guarda esta combinação na lista, com um nome só" onClick={() => void styles.saveMix().then((m) => m && showToast(`Guardado como “${m.name}”. Clique no nome para mudar.`))} data-testid="styles-mix">
          Salvar juntos como estilo novo
        </button>
      )}
      <button
        className="btn primary"
        title="Fecha esta janela e deixa o estilo preso na caixa do chat"
        onClick={toChat}
        data-testid="styles-use"
      >
        {Icon.chat} Escrever o pedido no chat
      </button>
    </div>
  );
}
