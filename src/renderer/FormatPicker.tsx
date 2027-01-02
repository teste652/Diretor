// Formatos prontos ao criar um projeto: a pessoa escolhe para que rede é o vídeo (YouTube 16:9,
// vídeo curto 9:16, quadrado, retrato, 4:3) e a tela já vem no formato certo. "Pelo primeiro vídeo"
// mantém o jeito antigo: o tamanho segue o primeiro vídeo importado. O FPS (30 ou 60) é escolhido aqui
// também, já marcado com o último usado, e fica travado até a exportação.

import { type RefObject, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PROJECT_FORMATS, PROJECT_FPS, type ProjectFps } from '../core/model';
import { formatLabel } from '../core/projectList';
import type { ReframeFit } from '../core/reframe';
import { isTallFormat } from '../core/safeArea';
import { changeFormat, copyInFormat } from './formatChange';
import { defaultFps, rememberFps } from './projectFps';
import { createNew } from './projects';
import { pages } from './pages';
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
function AspectBox({ w, h, size = 34 }: { w: number; h: number; size?: number }) {
  const k = size / Math.max(w, h);
  const min = Math.round(size * 0.3);
  return (
    <span className="fmt-box">
      <i style={{ width: Math.max(min, Math.round(w * k)), height: Math.max(min, Math.round(h * k)) }} />
    </span>
  );
}

/** A proporção como a pessoa vê: o "Curto em 4:3" é um vídeo 9:16 com o quadro 4:3 dentro. */
const ratioText = (id: string) => (id === '4x3' ? '9:16 com 4:3' : id.replace('x', ':'));

/** O desenho do formato: no "Curto em 4:3", a tela em pé com o quadro 4:3 na parte de cima. */
function FormatBox({ f, size = 34 }: { f: (typeof PROJECT_FORMATS)[number]; size?: number }) {
  if (f.id !== '4x3') return <AspectBox w={f.width} h={f.height} size={size} />;
  return (
    <span className="fmt-box">
      <i className="fmt-in43" style={{ width: Math.round((size * 9) / 16), height: size }} />
    </span>
  );
}

/** Os cartões de formato. `onPick(null)` é "Pelo primeiro vídeo". */
export function FormatChoices({ onPick, ids, onOthers }: { onPick: (f: (typeof PROJECT_FORMATS)[number] | null) => void; ids?: string[]; onOthers?: () => void }) {
  const formats = ids ? ids.map((id) => PROJECT_FORMATS.find((f) => f.id === id)!) : PROJECT_FORMATS;
  return (
    <div className="fmt-grid">
      {formats.map((f) => (
        <button key={f.id} className="fmt-card" title={f.hint} onClick={() => onPick(f)} data-testid={`format-${f.id}`}>
          <FormatBox f={f} />
          <strong>{f.label}</strong>
          <span className="hint">{ratioText(f.id)}</span>
        </button>
      ))}
      <button key="auto" className="fmt-card" title="O tamanho segue o primeiro vídeo que você importar." onClick={() => onPick(null)} data-testid="format-auto">
        <span className="fmt-box">{Icon.video}</span>
        <strong>Pelo primeiro vídeo</strong>
        <span className="hint">como vier</span>
      </button>
      {onOthers && (
        <button key="others" type="button" className="fmt-card" onClick={onOthers} data-testid="format-others">
          <span className="fmt-box">⋯</span>
          <strong>Outros</strong>
          <span className="hint">formatos</span>
        </button>
      )}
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

/** Curto ou longo: cada um com o seu caminho. O formato vem junto: em pé, quadrado e 4:3 no curto, deitado no longo. */
type VideoKind = 'curto' | 'longo';
const KINDS: { id: VideoKind; label: string; hint: string; w: number; h: number; formats: string[] }[] = [
  { id: 'curto', label: 'Curto', hint: 'Reels, TikTok e Shorts', w: 9, h: 16, formats: ['9x16', '4x3', '1x1', '4x5'] },
  { id: 'longo', label: 'Longo', hint: 'YouTube', w: 16, h: 9, formats: ['16x9'] },
];
/** Curto: seguir as etapas ou ir direto para a linha do tempo. */
const STEPS_LAST = 'diretor.novo.etapas';
/** O último escolhido no Novo projeto. */
const KIND_LAST = 'diretor.novo.tipo';

/** A última escolha de "Começar pelo título e pela thumb". */
const COVER_FIRST = 'diretor.novo.capa';

/** O conteúdo da janela: o FPS (o último usado já vem marcado) e os formatos; clicar num formato cria o projeto. */
function NewProjectDialog({ dialog }: { dialog: RefObject<HTMLDialogElement> }) {
  const [fps, setFps] = useState<ProjectFps>(defaultFps);
  const [coverFirst, setCoverFirst] = useState(() => localStorage.getItem(COVER_FIRST) === '1');
  const [kind, setKind] = useState<VideoKind>(() => (localStorage.getItem(KIND_LAST) === 'longo' ? 'longo' : 'curto'));
  const [steps, setSteps] = useState(() => localStorage.getItem(STEPS_LAST) !== '0');
  const [others, setOthers] = useState(false);
  const own = KINDS.find((k) => k.id === kind)!.formats;
  // O projeto novo nasce salvo em Documentos/Diretor/Projetos (o de agora é gravado antes).
  const create = (f: (typeof PROJECT_FORMATS)[number] | null) => {
    rememberFps(fps);
    newProjectModal.set(false);
    localStorage.setItem(KIND_LAST, kind);
    localStorage.setItem(STEPS_LAST, steps ? '1' : '0');
    const cover = kind === 'longo' && coverFirst;
    if (kind === 'longo') localStorage.setItem(COVER_FIRST, coverFirst ? '1' : '0');
    void createNew(f, fps).then((ok) => ok && cover && pages.set('capa'));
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
        <strong id="new-project-title">Novo projeto</strong>
        <button className="btn ghost icon" title="Fechar (Esc)" aria-label="Fechar" onClick={() => newProjectModal.set(false)}>
          ✕
        </button>
      </div>
      <div className="fmt-modal-body">
        <div className="fmt-kinds" role="radiogroup" aria-label="Curto ou longo">
          {KINDS.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className={`fmt-kind ${kind === k.id ? 'on' : ''}`} onClick={() => (setKind(k.id), setOthers(false))} data-testid={`new-kind-${k.id}`}>
              <AspectBox w={k.w} h={k.h} size={38} />
              <span>
                <strong>{k.label}</strong>
                <span className="hint">{k.hint}</span>
              </span>
            </button>
          ))}
        </div>
        {kind === 'curto' && (
          <div className="fmt-fps">
            <span>Como começar</span>
            <div className="seg fmt-start" role="radiogroup" aria-label="Como começar">
              <button type="button" role="radio" aria-checked={steps} className={steps ? 'on' : ''} onClick={() => setSteps(true)} data-testid="new-steps">
                Seguir as etapas
              </button>
              <button type="button" role="radio" aria-checked={!steps} className={steps ? '' : 'on'} onClick={() => setSteps(false)} data-testid="new-direct">
                Ir direto para a linha do tempo
              </button>
            </div>
          </div>
        )}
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
        {kind === 'longo' && (
          <label className="fmt-cover">
            <input type="checkbox" checked={coverFirst} onChange={(e) => setCoverFirst(e.target.checked)} data-testid="new-cover-first" />
            <span>
              <strong>Começar pelo título e pela thumb</strong>
              <em>recomendado</em>
              <span>É por eles que a pessoa decide clicar. Feitos antes, o vídeo já nasce mostrando o que prometem.</span>
            </span>
          </label>
        )}
        <FormatChoices onPick={create} ids={others ? undefined : own} onOthers={others ? undefined : () => setOthers(true)} />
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

// ---------- trocar o formato depois de criado ----------
type Format = (typeof PROJECT_FORMATS)[number];

// O menu de formato do alto do editor (a tela Exportar também abre, já com o formato escolhido lá).
let menu: { open: boolean; pick: string | null } = { open: false, pick: null };
const menuListeners = new Set<() => void>();
export const formatMenu = {
  get: () => menu,
  set(open: boolean, pick: string | null = null) {
    menu = { open, pick };
    for (const fn of menuListeners) fn();
  },
  subscribe(fn: () => void) {
    menuListeners.add(fn);
    return () => menuListeners.delete(fn);
  },
};

const sameSize = (f: { width: number; height: number }, w: number, h: number) => f.width === w && f.height === h;

/**
 * O formato do projeto ao lado do nome (16:9, 9:16...): clicar abre os formatos para trocar. Escolhido um, dá para
 * trocar este projeto (Ctrl+Z desfaz) ou fazer uma cópia nele, mantendo as duas versões.
 */
export function FormatButton() {
  const s = useSession();
  const st = useSyncExternalStore(formatMenu.subscribe, formatMenu.get);
  const ref = useRef<HTMLDivElement>(null);
  const { width: W, height: H } = s.project.settings;
  const [fit, setFit] = useState<ReframeFit>('fill');
  const [busy, setBusy] = useState(false);
  // PROTÓTIPO (só para as imagens): falta gravar a escolha no projeto.
  const [kind, setKind] = useState<VideoKind | null>(null);
  const shape: VideoKind = W > H && !(W === 1440 && H === 1080) ? 'longo' : 'curto';
  useEffect(() => {
    if (!st.open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && formatMenu.set(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      formatMenu.set(false);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [st.open]);
  // Um projeto novo começa sempre em Preencher.
  useEffect(() => setFit('fill'), [s.loads]);
  const current = PROJECT_FORMATS.find((f) => sameSize(f, W, H));
  const pick = PROJECT_FORMATS.find((f) => f.id === st.pick && !sameSize(f, W, H)) ?? null;
  const ratio = current ? ratioText(current.id) : formatLabel(W, H);
  const hasMedia = s.project.clips.some((c) => c.kind === 'video' || c.kind === 'image');
  const go = async (copy: boolean, f: Format) => {
    if (busy) return;
    setBusy(true);
    try {
      const ok = copy ? await copyInFormat(f.width, f.height, fit) : changeFormat(f.width, f.height, fit);
      if (ok) formatMenu.set(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fmt-pick nodrag" ref={ref}>
      <button
        type="button"
        className={`btn ghost fmt-pick-btn ${st.open ? 'on' : ''}`}
        title={`Formato do vídeo: ${current ? `${current.label} ` : ''}${ratio} (${W}×${H}). Clique para trocar (ex.: do YouTube para Shorts e Reels).`}
        aria-haspopup="dialog"
        aria-expanded={st.open}
        onClick={() => formatMenu.set(!st.open)}
        data-testid="format-btn"
      >
        {current ? <FormatBox f={current} size={16} /> : <AspectBox w={W} h={H} size={16} />}
        <span>{ratio}</span>
      </button>
      {st.open && (
        <div className="fmt-pop" role="dialog" aria-label="Formato do vídeo" data-testid="format-pop">
          <div className="seg" role="radiogroup" aria-label="Curto ou longo">
            {KINDS.map((k) => (
              <button key={k.id} type="button" role="radio" aria-checked={(kind ?? shape) === k.id} className={(kind ?? shape) === k.id ? 'on' : ''} onClick={() => setKind(k.id)} data-testid={`format-kind-${k.id}`}>
                {k.label}
              </button>
            ))}
          </div>
          <strong className="fmt-pop-title">Formato do vídeo</strong>
          <div className="fmt-pop-grid">
            {PROJECT_FORMATS.map((f) => {
              const now = sameSize(f, W, H);
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`fmt-card ${now ? 'now' : ''} ${pick?.id === f.id ? 'on' : ''}`}
                  title={now ? 'O formato de agora' : f.hint}
                  disabled={now}
                  aria-pressed={pick?.id === f.id}
                  onClick={() => formatMenu.set(true, f.id)}
                  data-testid={`format-pick-${f.id}`}
                >
                  <FormatBox f={f} size={26} />
                  <strong>{f.label}</strong>
                  <span className="hint">{now ? 'agora' : ratioText(f.id)}</span>
                </button>
              );
            })}
          </div>
          {pick && (
            <>
              {hasMedia && (
                <div className="seg fmt-pop-fit" role="radiogroup" aria-label="Vídeos e fotos de tela cheia">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={fit === 'fill'}
                    className={fit === 'fill' ? 'on' : ''}
                    title="O vídeo cobre a tela toda do formato novo, cortando o que sobra dos lados (ou em cima e embaixo). Depois dá para arrastar para enquadrar."
                    onClick={() => setFit('fill')}
                    data-testid="format-fit-fill"
                  >
                    Preencher a tela
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={fit === 'fit'}
                    className={fit === 'fit' ? 'on' : ''}
                    title="O vídeo aparece inteiro, sem cortar nada, com faixas onde sobrar espaço."
                    onClick={() => setFit('fit')}
                    data-testid="format-fit-fit"
                  >
                    Vídeo inteiro
                  </button>
                </div>
              )}
              <div className="fmt-pop-actions">
                <button type="button" className="btn primary" disabled={busy} onClick={() => void go(false, pick)} data-testid="format-apply">
                  Trocar para {ratioText(pick.id)}
                </button>
                {s.project.clips.length > 0 && (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    title={`Este projeto fica como está (${ratio}) e uma cópia em ${ratioText(pick.id)} abre para você ajustar. As duas ficam na tela Projetos.`}
                    onClick={() => void go(true, pick)}
                    data-testid="format-copy"
                  >
                    {Icon.copy} Fazer uma cópia
                  </button>
                )}
              </div>
              <p className="hint fmt-pop-note">
                {isTallFormat(pick.width, pick.height) ? 'Textos e logos saem da área do nome e dos botões.' : 'Ctrl+Z desfaz a troca.'}
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
