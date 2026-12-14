// A tela Projetos: a primeira coisa ao abrir o Diretor (como a tela inicial do CapCut).
// Cartões com miniatura, nome, formato, duração e "editado há…"; Novo projeto, Abrir arquivo e,
// no botão direito (ou no ⋯) de um cartão, Renomear, Duplicar, Mostrar na pasta, Tirar da lista e Excluir projeto.

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { type ProjectCard, SEARCH_FROM, editedAgo, filterCards, fmtDuration, formatLabel } from '../core/projectList';
import { downloads } from './downloads';
import { useExportQueue } from './exportQueue';
import { newProjectModal } from './FormatPicker';
import { backToEditor, deleteCard, duplicateCard, isCurrent, openCard, openProject, projects, removeCard, renameCard, revealCard, saveCopy, saveNow, showProjects, useProjects } from './projects';
import { useSession } from './store';
import { Icon } from './ui';
import { UpdateButton } from './UpdateButton';
import { mediaUrl } from './video';

/** Caixinha na proporção do projeto, no lugar da miniatura que ainda não existe. */
function Placeholder({ w, h }: { w: number; h: number }) {
  const k = 46 / Math.max(w || 16, h || 9);
  return (
    <span className="ph-noimg" aria-hidden="true">
      <i style={{ width: Math.max(14, Math.round((w || 16) * k)), height: Math.max(14, Math.round((h || 9) * k)) }} />
    </span>
  );
}

function Card(props: {
  card: ProjectCard;
  current: boolean;
  renaming: boolean;
  onMenu: (card: ProjectCard, x: number, y: number) => void;
  onDelete: (card: ProjectCard) => void;
  onRenameDone: () => void;
}) {
  const { card: c } = props;
  const [draft, setDraft] = useState(c.name);
  const done = useRef(false);
  useEffect(() => {
    if (props.renaming) {
      setDraft(c.name);
      done.current = false;
    }
  }, [props.renaming, c.name]);
  const commit = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && draft.trim() && draft.trim() !== c.name) void renameCard(c, draft);
    props.onRenameDone();
  };
  const fmt = formatLabel(c.width, c.height);
  return (
    <div
      className={`ph-card${c.missing ? ' missing' : ''}${props.current ? ' current' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${c.name}${fmt ? `, ${fmt}` : ''}, ${fmtDuration(c.duration)}, ${editedAgo(c.updatedAt)}`}
      data-testid="project-card"
      data-path={c.path}
      onClick={() => !props.renaming && void openCard(c)}
      onKeyDown={(e) => {
        if (props.renaming || e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), void openCard(c));
        else if (e.key === 'F2') (e.preventDefault(), props.onMenu(c, -1, -1));
        else if (e.key === 'Delete' && !c.missing) (e.preventDefault(), props.onDelete(c));
        else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          props.onMenu(c, r.left + 24, r.top + 40);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onMenu(c, e.clientX, e.clientY);
      }}
    >
      <div className="ph-thumb">
        {c.thumb && !c.missing ? (
          <>
            <img className="ph-thumb-bg" src={`${mediaUrl(c.thumb)}?v=${c.thumbAt}`} alt="" draggable={false} aria-hidden="true" />
            <img className="ph-thumb-img" src={`${mediaUrl(c.thumb)}?v=${c.thumbAt}`} alt="" draggable={false} />
          </>
        ) : (
          <Placeholder w={c.width} h={c.height} />
        )}
        {c.duration > 0 && <span className="ph-dur">{fmtDuration(c.duration)}</span>}
        {props.current && <span className="ph-badge">aberto</span>}
        <button
          type="button"
          className="ph-more"
          title="Mais opções"
          aria-label={`Mais opções de ${c.name}`}
          data-testid="project-more"
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            props.onMenu(c, r.left, r.bottom + 4);
          }}
        >
          ⋯
        </button>
      </div>
      <div className="ph-meta">
        {props.renaming ? (
          <input
            className="input ph-rename"
            value={draft}
            autoFocus
            aria-label="Novo nome do projeto"
            data-testid="project-rename-input"
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') commit(true);
              if (e.key === 'Escape') commit(false);
            }}
            onBlur={() => commit(true)}
          />
        ) : (
          <strong className="ph-name" title={c.name}>
            {c.name}
          </strong>
        )}
        <span className="ph-sub" title={c.path}>
          {c.missing ? <span className="ph-lost">Arquivo não encontrado</span> : [fmt, editedAgo(c.updatedAt)].filter(Boolean).join(' · ')}
        </span>
      </div>
    </div>
  );
}

function CardMenu(props: { card: ProjectCard; x: number; y: number; onClose: () => void; onRename: () => void; onDelete: () => void }) {
  const { card: c, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', onClose);
    ref.current?.querySelector('button')?.focus();
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  const item = (label: string, act: () => void, testId: string, disabled = false, className?: string) => (
    <button
      type="button"
      role="menuitem"
      className={className}
      data-testid={testId}
      disabled={disabled}
      onClick={() => {
        onClose();
        act();
      }}
    >
      {label}
    </button>
  );
  // Não passa da borda da janela.
  const x = Math.max(8, Math.min(props.x, window.innerWidth - 220));
  const y = Math.max(8, Math.min(props.y, window.innerHeight - 264));
  return (
    <div className="ctx-menu ph-menu" role="menu" aria-label={`Opções de ${c.name}`} style={{ left: x, top: y }} ref={ref} data-testid="project-menu">
      {item('Abrir', () => void openCard(c), 'project-menu-open', c.missing)}
      {item('Renomear', props.onRename, 'project-menu-rename', c.missing)}
      {item('Duplicar', () => void duplicateCard(c), 'project-menu-duplicate', c.missing)}
      {item('Mostrar na pasta', () => revealCard(c), 'project-menu-reveal', c.missing)}
      <hr />
      {item('Tirar da lista', () => void removeCard(c), 'project-menu-remove')}
      {item('Excluir projeto', props.onDelete, 'project-menu-delete', c.missing, 'danger')}
    </div>
  );
}

/** Confirma o Excluir projeto: o arquivo vai para a Lixeira (o Cancelar já vem em foco). */
function DeleteDialog({ card: c, onClose }: { card: ProjectCard; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    el.querySelector<HTMLButtonElement>('[data-testid=project-delete-cancel]')?.focus();
    return () => el.close();
  }, []);
  const open = isCurrent(c);
  return (
    <dialog
      ref={ref}
      className="ph-confirm"
      aria-labelledby="ph-del-title"
      aria-describedby="ph-del-text"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      data-testid="project-delete"
    >
      <div className="ph-confirm-box">
        <strong id="ph-del-title" className="ph-confirm-title">
          Excluir “{c.name}”?
        </strong>
        <p id="ph-del-text">
          {open ? 'Ele está aberto e será fechado. ' : ''}O projeto vai para a Lixeira, de onde dá para restaurar. Os vídeos usados nele continuam no computador.
        </p>
        <div className="ph-confirm-actions">
          <button type="button" className="btn lg" onClick={onClose} data-testid="project-delete-cancel">
            Cancelar
          </button>
          <button
            type="button"
            className="btn lg danger-fill"
            title={c.path}
            onClick={() => {
              onClose();
              void deleteCard(c);
            }}
            data-testid="project-delete-ok"
          >
            Excluir
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Downloads e exportações continuam na tela Projetos: um aviso curto mostra o andamento. */
function Activity() {
  const d = useSyncExternalStore(downloads.subscribe, downloads.get);
  const busy = d.items.filter((it) => it.status === 'starting' || it.status === 'downloading' || it.status === 'processing' || it.status === 'queued').length;
  const q = useExportQueue();
  const running = q.running();
  const parts: string[] = [];
  if (running) parts.push(`Exportando ${Math.floor((running.frame / Math.max(1, running.total)) * 100)}%`);
  else if (q.busy()) parts.push('Exportando…');
  if (busy) parts.push(busy === 1 ? 'Baixando 1 vídeo' : `Baixando ${busy} vídeos`);
  if (!parts.length) return null;
  return (
    <span className="ph-activity" data-testid="projects-activity" title="Continua enquanto você está na tela Projetos.">
      {parts.join(' · ')}
    </span>
  );
}

export function ProjectsPage({ version }: { version: string | null }) {
  const st = useProjects();
  const s = useSession();
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<{ card: ProjectCard; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ProjectCard | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // "editado há…" anda sozinho.
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, []);
  const cards = useMemo(() => filterCards(st.items, query), [st.items, query]);
  const showSearch = st.items.length >= SEARCH_FROM || !!query;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A tela recebe o foco: o Esc e o Tab começam nela (não num campo escondido do editor).
    root.current?.focus();
  }, []);
  const openName = st.open ? s.project.name : '';
  // Esc volta para o projeto aberto (de qualquer lugar da tela, menos de um menu, de uma janela ou da busca).
  const busy = useRef(false);
  busy.current = !!menu || !!renaming || !!deleting;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || busy.current || newProjectModal.get() || !projects.isOpen()) return;
      e.preventDefault();
      backToEditor();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className="projects-home"
      ref={root}
      tabIndex={-1}
      data-testid="projects-home"
    >
      <header className="ph-bar">
        <span className="brand">Diretor</span>
        {version && <span className="version">{version}</span>}
        <UpdateButton place="home" />
        <span className="spacer" />
        <Activity />
      </header>
      <div className="ph-scroll">
        <div className="ph-head">
          <div className="ph-title">
            <h1>Projetos</h1>
            <p className="hint">
              Cada projeto se salva sozinho enquanto você edita.{' '}
              {st.dir && (
                <button type="button" className="ph-link" title={st.dir} onClick={() => void window.diretor?.showItem(st.dir)} data-testid="projects-folder">
                  Ver a pasta dos projetos
                </button>
              )}
            </p>
          </div>
          <div className="ph-actions">
            {st.open && (
              <button type="button" className="btn lg" onClick={backToEditor} title={`Voltar para ${openName} (Esc)`} data-testid="projects-back">
                <span aria-hidden="true">←</span> <span className="ph-back-name">Voltar para {openName}</span>
              </button>
            )}
            <button type="button" className="btn lg" onClick={() => void openProject()} title="Abrir um projeto (.diretor.json) de outra pasta (Ctrl+O)" data-testid="projects-open-file">
              {Icon.folder} Abrir arquivo
            </button>
            <button type="button" className="btn primary lg" onClick={() => newProjectModal.set(true)} data-testid="projects-new">
              {Icon.plus} Novo projeto
            </button>
          </div>
        </div>
        {showSearch && (
          <label className="ph-search">
            {Icon.zoom}
            <input
              className="input"
              type="search"
              placeholder="Buscar projeto pelo nome"
              aria-label="Buscar projeto pelo nome"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && query && (e.preventDefault(), setQuery(''))}
              data-testid="projects-search"
            />
          </label>
        )}
        {st.loaded && !st.items.length ? (
          <div className="ph-empty" data-testid="projects-empty">
            <div className="ph-empty-art" aria-hidden="true">
              {Icon.video}
            </div>
            <h2>Nenhum projeto ainda</h2>
            <p>
              Clique em <strong>Novo projeto</strong>, no alto, para começar. Cada projeto se salva sozinho em Documentos, na pasta Diretor. Também dá para arrastar vídeos para cá.
            </p>
          </div>
        ) : !cards.length && query ? (
          <p className="ph-none" data-testid="projects-no-match">
            Nenhum projeto com “{query}”.
          </p>
        ) : (
          <div className="ph-grid" role="list" aria-label="Projetos, mais recentes primeiro">
            {cards.map((c) => (
              <div role="listitem" key={c.path}>
                <Card
                  card={c}
                  current={isCurrent(c)}
                  renaming={renaming === c.path}
                  onMenu={(card, x, y) => (x < 0 ? setRenaming(card.path) : setMenu({ card, x, y }))}
                  onDelete={setDeleting}
                  onRenameDone={() => setRenaming(null)}
                />
              </div>
            ))}
          </div>
        )}
      </div>
      {menu && (
        <CardMenu card={menu.card} x={menu.x} y={menu.y} onClose={closeMenu} onRename={() => setRenaming(menu.card.path)} onDelete={() => setDeleting(menu.card)} />
      )}
      {deleting && <DeleteDialog card={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}

/** O botão Projetos do editor: volta para a lista (downloads e exportações continuam). */
export function ProjectsButton() {
  return (
    <button type="button" className="btn ghost projects-btn" onClick={() => void showProjects()} title="Voltar para a lista de projetos (downloads e exportações continuam)" data-testid="projects-btn">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
      </svg>
      Projetos
    </button>
  );
}

/** O indicador "salvo" ao lado do nome do projeto, com Salvar agora, Salvar uma cópia e Mostrar na pasta. */
export function SaveState() {
  const st = useProjects();
  const s = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);
  if (!st.open) return null;
  const kind = s.draftEdits ? 'draft' : st.saveError ? 'error' : s.dirty || st.saving ? 'saving' : s.filePath ? 'saved' : 'saving';
  const label = kind === 'draft' ? 'rascunho não salvo' : kind === 'error' ? 'não salvou' : kind === 'saving' ? 'salvando…' : 'salvo';
  const where = s.filePath ? `Salvo sozinho em ${s.filePath}` : 'O projeto ainda não tem arquivo.';
  const title =
    kind === 'draft'
      ? 'Seus ajustes no rascunho do Claude só entram no projeto quando você aceitar o rascunho. O resto já está salvo.'
      : kind === 'error'
        ? `${st.saveError} O Diretor tenta de novo sozinho.`
        : kind === 'saving'
          ? 'Salvando as últimas mudanças…'
          : `${where}. Cada mudança é salva sozinha.`;
  const act = (fn: () => unknown) => () => {
    setOpen(false);
    fn();
  };
  return (
    <div className={`save-state nodrag ${kind}`} ref={ref}>
      <button type="button" title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="save-state" data-state={kind}>
        {kind === 'saved' && Icon.check}
        <span className="save-label">{label}</span>
      </button>
      {open && (
        <div className="ctx-menu save-menu clip-menu" role="menu" data-testid="save-menu">
          <div className={`save-where${kind === 'error' ? ' err' : ''}`}>{kind === 'error' ? st.saveError : kind === 'draft' ? title : where}</div>
          <button type="button" role="menuitem" onClick={act(() => void saveNow())} data-testid="save-now">
            Salvar agora <kbd>Ctrl+S</kbd>
          </button>
          <button type="button" role="menuitem" onClick={act(() => void saveCopy())} data-testid="save-copy">
            Salvar uma cópia… <kbd>Ctrl+Shift+S</kbd>
          </button>
          <button type="button" role="menuitem" disabled={!s.filePath} onClick={act(() => s.filePath && void window.diretor?.showItem(s.filePath))} data-testid="save-reveal">
            Mostrar na pasta
          </button>
        </div>
      )}
    </div>
  );
}
