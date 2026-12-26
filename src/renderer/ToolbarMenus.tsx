// Os menus da barra da linha do tempo: Legendas (automáticas ou à mão) e Ver (como a linha do tempo aparece).
import { type CSSProperties, type ReactNode, type RefObject, useRef, useState, useSyncExternalStore } from 'react';
import { autoCaptions, useAutoCaptions } from './autoCaptions';
import { areaSizes } from './areaSizes';
import { usePop } from './pop';
import { shortcutsCard } from './shortcuts';
import { timelineView } from './timelineView';
import { Icon } from './ui';
import { useVoice } from './voice';
import './toolbar.css';

function Menu({ anchor, close, label, children }: { anchor: RefObject<HTMLElement | null>; close: () => void; label: string; children: ReactNode }) {
  const { box, style } = usePop(anchor, close);
  return (
    <div className="tl-menu" ref={box} style={style} role="group" aria-label={label}>
      {children}
    </div>
  );
}

/**
 * O botão Legendas. Automáticas: transcreve o som (o projeto ou o trecho marcado) e cria as legendas; trabalhando, o
 * próprio botão mostra o andamento (com a barra por trás do texto) e um clique cancela.
 */
export function CaptionsButton({ marked, onWrite }: { marked: boolean; onWrite: () => void }) {
  const a = useAutoCaptions();
  const dl = useVoice().download;
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const busy = a.phase !== 'idle';
  let label = 'Legendas';
  let pct: number | null = null;
  if (a.phase === 'model') {
    pct = dl?.totalBytes ? Math.floor(((dl.index - 1 + dl.gotBytes / dl.totalBytes) / dl.total) * 100) : null;
    label = dl ? `Baixando a voz${pct !== null ? ` ${pct}%` : '…'}` : 'Preparando a voz…';
  } else if (a.phase === 'audio') label = 'Lendo o som…';
  else if (a.phase === 'listening') {
    // Antes da primeira parte ficar pronta não há número honesto: a faixa clara corre enquanto ouve.
    pct = a.done && a.total ? Math.floor((a.done / a.total) * 100) : null;
    label = pct === null ? 'Ouvindo a fala…' : `Legendando ${pct}%`;
  }
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <>
      <button
        ref={btn}
        className={`btn auto-captions${busy ? ' on busy' : ''}${busy && pct === null ? ' indeterminate' : ''}${open && !busy ? ' on' : ''}`}
        title={busy ? `${label} Clique para cancelar.` : 'Legendas automáticas, pela fala, ou escritas por você'}
        aria-label={busy ? `${label}. Cancelar` : 'Legendas'}
        aria-expanded={open && !busy}
        onClick={() => (busy ? autoCaptions.toggle() : setOpen(!open))}
        data-testid="captions"
        data-phase={a.phase}
        style={pct !== null ? ({ '--auto-captions-progress': `${pct}%` } as CSSProperties) : undefined}
      >
        {busy ? Icon.stop : Icon.caption}
        <span>{label}</span>
        {!busy && Icon.down}
      </button>
      {open && !busy && (
        <Menu anchor={btn} close={() => setOpen(false)} label="Legendas">
          <button
            title={`Ouve a fala ${marked ? 'do trecho marcado' : 'do vídeo'} e cria as legendas com os tempos certos (as que já estavam ${marked ? 'no trecho' : 'no projeto'} dão lugar às novas). Roda no computador, nada é enviado; na primeira vez baixa o modelo de voz (uns 670 MB).`}
            onClick={pick(() => autoCaptions.toggle())}
            data-testid="auto-captions"
          >
            {Icon.mic}
            <span>
              {marked ? 'Automáticas, no trecho marcado' : 'Automáticas'}
              <small>O Diretor ouve a fala e escreve todas</small>
            </span>
          </button>
          <button onClick={pick(onWrite)} data-testid="add-caption">
            {Icon.pencil}
            <span>
              Escrever uma à mão
              <small>Entra onde está a agulha</small>
            </span>
          </button>
        </Menu>
      )}
    </>
  );
}

/** O botão Ver: os três jeitos de ver a linha do tempo (o menu fica aberto, para experimentar) e os atalhos. */
export function ViewButton() {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const dense = useSyncExternalStore(timelineView.subscribe, timelineView.dense);
  const tall = useSyncExternalStore(timelineView.subscribe, timelineView.tall);
  // A divisória arrastada com ela alta: a chave desliga.
  useSyncExternalStore(areaSizes.subscribe, () => areaSizes.get().timeline);
  const map = useSyncExternalStore(timelineView.subscribe, timelineView.map);
  const item = (icon: ReactNode, label: string, title: string, on: boolean, toggle: () => void, id: string) => (
    <button title={title} aria-pressed={on} onClick={toggle} data-testid={id}>
      {icon}
      <span>{label}</span>
      <i className={`switch${on ? ' on' : ''}`} aria-hidden="true">
        <i />
      </i>
    </button>
  );
  return (
    <>
      <button ref={btn} className={`btn${open ? ' on' : ''}`} title="Como a linha do tempo aparece, e os atalhos do teclado" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="timeline-view">
        {Icon.eye} Ver {Icon.down}
      </button>
      {open && (
        <Menu anchor={btn} close={() => setOpen(false)} label="Ver">
          {item(Icon.rows, 'Faixas baixas', 'Cabem quase o dobro de linhas de títulos, legendas, imagens e efeitos', dense, timelineView.toggleDense, 'timeline-dense')}
          {item(Icon.tall, 'Linha do tempo alta', 'Ela cresce para cima até o máximo; desligando, volta à altura de antes', tall, timelineView.toggleTall, 'timeline-tall')}
          {item(Icon.map, 'Visão geral', 'O projeto inteiro numa tirinha embaixo; um clique nela leva até o lugar', map, () => timelineView.setMap(!map), 'timeline-map-toggle')}
          <button
            title="Todos os atalhos do teclado"
            onClick={() => {
              setOpen(false);
              shortcutsCard.toggle();
            }}
            data-testid="shortcuts"
          >
            {Icon.keyboard}
            <span>Atalhos do teclado</span>
            <kbd>?</kbd>
          </button>
        </Menu>
      )}
    </>
  );
}
