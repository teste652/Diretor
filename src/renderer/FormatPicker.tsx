// Formatos prontos ao criar um projeto: a pessoa escolhe para que rede é o vídeo (YouTube 16:9,
// vídeo curto 9:16, quadrado, retrato) e a tela já vem no formato certo. "Pelo primeiro vídeo"
// mantém o jeito antigo: o tamanho segue o primeiro vídeo importado. O FPS (30 ou 60) é escolhido aqui
// também, já marcado com o último usado, e fica travado até a exportação.

import { type RefObject, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PROJECT_FORMATS, PROJECT_FPS, type ProjectFps } from '../core/model';
import { defaultFps, rememberFps } from './projectFps';
import { createNew } from './projects';
import { session, useSession } from './store';
import { Icon, run } from './ui';

// A janela "Novo projeto" (botão Novo).
let open = false;
const listeners = new Set<() => void>();
export const newProjectModal = {
  get: () => open,
  set(v: boolean) {
    if (v === open) return;
    open = v;
    for (const fn of listeners) fn();
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** Caixinha com a proporção do formato, para a escolha ser visual. */
function AspectBox({ w, h }: { w: number; h: number }) {
  const k = 34 / Math.max(w, h);
  return (
    <span className="fmt-box">
      <i style={{ width: Math.max(10, Math.round(w * k)), height: Math.max(10, Math.round(h * k)) }} />
    </span>
  );
}

/** Os cartões de formato. `onPick(null)` é "Pelo primeiro vídeo". */
export function FormatChoices({ onPick }: { onPick: (f: (typeof PROJECT_FORMATS)[number] | null) => void }) {
  return (
    <div className="fmt-grid">
      {PROJECT_FORMATS.map((f) => (
        <button key={f.id} className="fmt-card" title={f.hint} onClick={() => onPick(f)} data-testid={`format-${f.id}`}>
          <AspectBox w={f.width} h={f.height} />
          <strong>{f.label}</strong>
          <span className="hint">{f.id.replace('x', ':')}</span>
        </button>
      ))}
      <button key="auto" className="fmt-card" title="O tamanho segue o primeiro vídeo que você importar." onClick={() => onPick(null)} data-testid="format-auto">
        <span className="fmt-box">{Icon.video}</span>
        <strong>Pelo primeiro vídeo</strong>
        <span className="hint">como vier</span>
      </button>
    </div>
  );
}

/** Janela do botão Novo: escolhe o formato e começa um projeto novo. */
export function NewProjectModal() {
  const isOpen = useSyncExternalStore(newProjectModal.subscribe, newProjectModal.get);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!isOpen || !el) return;
    el.showModal();
    return () => el.close();
  }, [isOpen]);
  if (!isOpen) return null;
  return <NewProjectDialog dialog={dialog} />;
}

/** O conteúdo da janela: o FPS (o último usado já vem marcado) e os formatos; clicar num formato cria o projeto. */
function NewProjectDialog({ dialog }: { dialog: RefObject<HTMLDialogElement> }) {
  const [fps, setFps] = useState<ProjectFps>(defaultFps);
  // O projeto novo nasce salvo em Documentos/Diretor/Projetos (o de agora é gravado antes).
  const create = (f: (typeof PROJECT_FORMATS)[number] | null) => {
    rememberFps(fps);
    newProjectModal.set(false);
    void createNew(f, fps);
  };
  return (
    <dialog
      ref={dialog}
      className="fmt-modal"
      aria-labelledby="new-project-title"
      onCancel={(e) => {
        e.preventDefault();
        newProjectModal.set(false);
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.target === e.currentTarget && newProjectModal.set(false)}
      data-testid="new-project"
    >
      <div className="fmt-modal-head">
        <strong id="new-project-title">Novo projeto · para onde vai o vídeo?</strong>
        <button className="btn ghost icon" title="Fechar (Esc)" aria-label="Fechar" onClick={() => newProjectModal.set(false)}>
          ✕
        </button>
      </div>
      <div className="fmt-modal-body">
        <div className="fmt-fps" title="O vídeo sai neste FPS. Ele não muda sozinho: só você troca, na linha do tempo ou na tela Exportar.">
          <span>Quadros por segundo</span>
          <div className="seg" role="radiogroup" aria-label="Quadros por segundo">
            {PROJECT_FPS.map((f) => (
              <button key={f} className={fps === f ? 'on' : ''} role="radio" aria-checked={fps === f} onClick={() => setFps(f)} data-testid={`new-fps-${f}`}>
                {f} FPS
              </button>
            ))}
          </div>
          <span className="hint">{fps === 60 ? 'Movimento mais liso' : 'O padrão das redes'}</span>
        </div>
        <FormatChoices onPick={create} />
      </div>
    </dialog>
  );
}

/**
 * Projeto vazio sem formato escolhido: a prévia oferece os formatos no lugar do aviso.
 * Escolher muda o formato do projeto na hora (e o primeiro vídeo não o troca mais).
 */
export function EmptyFormatChoices() {
  const s = useSession();
  const p = s.project;
  // "Pelo primeiro vídeo" só esconde a oferta neste projeto (o formato continua seguindo o primeiro vídeo).
  const hidden = useSyncExternalStore(hiddenFor.subscribe, hiddenFor.get);
  if (p.clips.length || p.media.length || p.formatChosen || hidden === s.loads) return null;
  return (
    <div className="fmt-empty" data-testid="format-empty">
      <p>Para onde vai este vídeo?</p>
      <FormatChoices
        onPick={(f) => {
          if (f) run([{ op: 'setCanvas', width: f.width, height: f.height, chosen: true }], `Formato ${f.label}`);
          else hiddenFor.set(session.loads);
        }}
      />
      <p className="hint">Dá para mudar depois; a tela Exportar também tem os formatos por rede.</p>
    </div>
  );
}

let hiddenLoad = -1;
const hiddenListeners = new Set<() => void>();
const hiddenFor = {
  get: () => hiddenLoad,
  set(v: number) {
    hiddenLoad = v;
    for (const fn of hiddenListeners) fn();
  },
  subscribe(fn: () => void) {
    hiddenListeners.add(fn);
    return () => hiddenListeners.delete(fn);
  },
};
