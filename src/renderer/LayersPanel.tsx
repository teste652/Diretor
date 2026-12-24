// Aba Camadas, no painel da esquerda da tela Editar: o que a IA criou ou mudou, por etapa (o rascunho aberto e as
// etapas gravadas no projeto), e as outras camadas, na ordem da linha do tempo. Clicar numa camada a escolhe e leva a
// agulha até onde ela aparece, sem sair da lista; os atalhos (Máscara, Recorte, ◆ pontos, 3D) abrem direto o lugar de editar.

import { useMemo, useState } from 'react';
import { type Clip, clipLabel, findClip } from '../core/model';
import { forgottenLayers } from '../core/forgotten';
import { type LayerGroup, layerFeatures, layerGroups, timeToShow } from '../core/layers';
import { kfArea } from './KeyframeArea';
import { pages } from './pages';
import { maskEdit, playback, session, useSession } from './store';
import { Icon, run } from './ui';
import './layers.css';

/**
 * A escolha que a lista acabou de fazer: escolher aqui não troca o painel para Propriedades (App.tsx lê uma vez a
 * cada mudança de escolha e limpa; uma escolha da linha do tempo ou da prévia continua abrindo Propriedades).
 */
let pickedHere = '';
export const layersPick = {
  take(): string {
    const k = pickedHere;
    pickedHere = '';
    return k;
  },
};

const KIND_ICON: Record<Clip['kind'], keyof typeof Icon> = { video: 'video', audio: 'music', title: 'text', caption: 'caption', image: 'image', shape: 'shape', camera: 'camera', effect: 'fx', sfx: 'soundFx' };
const KIND_WORD: Record<Clip['kind'], string> = { video: 'vídeo', audio: 'música', title: 'título', caption: 'legenda', image: 'imagem', shape: 'forma', camera: 'câmera', effect: 'efeito', sfx: 'efeito de som' };

/** 0:07 ou 1:05: onde a camada (ou a etapa) começa. */
function fmtStart(t: number): string {
  const sec = Math.floor(t + 1e-6);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/** Sem acento e em minúsculas, para a busca. */
const fold = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Escolhe as camadas e leva a agulha até onde a primeira aparece (parada, para ver na prévia). */
function pick(ids: string[]): Clip | undefined {
  const view = session.view;
  const clips = ids.map((id) => findClip(view, id)).filter((c): c is Clip => !!c);
  if (!clips.length) return undefined;
  const key = clips.map((c) => c.id).join(',');
  // A mesma escolha de antes não muda nada (e não deixa marca para a próxima escolha, de outro lugar).
  pickedHere = key !== session.selection.clipIds.join(',') ? key : '';
  session.setSelection({ clipIds: clips.map((c) => c.id) });
  const first = clips.reduce((a, b) => (b.start < a.start ? b : a));
  const now = playback.get().time;
  const t = clips.some((c) => now >= c.start && now < c.start + c.duration) ? now : timeToShow(first, now, view.settings.fps);
  if (playback.get().playing) playback.set({ playing: false });
  if (Math.abs(t - now) > 1e-6) playback.seek(t);
  return clips[0];
}

/** Rola Propriedades até a seção (ex.: a Máscara) e pisca a borda dela, para o olho achar. */
function reveal(testId: string): void {
  let tries = 0;
  const go = () => {
    const el = document.querySelector<HTMLElement>(`#editor-library [data-testid=${testId}]`);
    if (!el) {
      if (++tries < 10) requestAnimationFrame(go);
      return;
    }
    el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    el.classList.remove('layer-flash');
    void el.offsetWidth;
    el.classList.add('layer-flash');
    setTimeout(() => el.classList.remove('layer-flash'), 1600);
  };
  requestAnimationFrame(go);
}

export function LayersPanel({ openProps }: { openProps: () => void }) {
  const s = useSession();
  const [query, setQuery] = useState('');
  const stepLabel = session.activeStep?.label;
  const draftIds = s.draftInfo.clipIds;
  const groups = useMemo(
    () => layerGroups(s.view, draftIds.size ? { clipIds: draftIds, label: stepLabel ? `Rascunho: ${stepLabel}` : undefined } : undefined),
    [s.view, draftIds, stepLabel],
  );
  const total = s.view.clips.length;
  if (!total)
    return (
      <div className="empty" data-testid="layers-empty">
        As camadas do vídeo aparecem aqui. O que a IA fizer fica separado por etapa.
      </div>
    );
  const q = fold(query.trim());
  const hasAi = groups.some((g) => g.kind !== 'rest');
  const selected = new Set(s.selection.clipIds);
  const openMask = (c: Clip) => {
    pick([c.id]);
    openProps();
    maskEdit.set(c.id);
    reveal('mask-section');
  };
  const openMatte = (c: Clip) => {
    pick([c.id]);
    openProps();
    reveal('matte-section');
  };
  const openKeys = (c: Clip) => {
    pick([c.id]);
    kfArea.set(true);
  };
  const open3D = (c: Clip) => {
    pick([c.id]);
    pages.set('motion');
  };
  const edit = (c: Clip) => {
    pick([c.id]);
    openProps();
  };
  const shown = groups
    .map((g) => ({ g, clips: g.clipIds.map((id) => findClip(s.view, id)).filter((c): c is Clip => !!c && (!q || matches(c, q))) }))
    .filter((x) => x.clips.length);
  return (
    <div className="layers" data-testid="layers-panel">
      <ForgottenNote />
      {!hasAi && <p className="hint layers-hint">O que a IA fizer aparece aqui, por etapa.</p>}
      {total > 8 && (
        <input
          className="input layers-search"
          placeholder="Buscar camada (nome, máscara, 3D…)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-testid="layers-search"
        />
      )}
      {q && !shown.length && <div className="empty">Nenhuma camada com “{query}”.</div>}
      {shown.map(({ g, clips }) => (
        <section key={`${g.kind}-${g.id}`} className={`layer-group ${g.kind}`} data-testid="layer-group" data-kind={g.kind}>
          <GroupHead g={g} clips={clips} />
          {clips.map((c) => (
            <LayerRow
              key={c.id}
              clip={c}
              selected={selected.has(c.id)}
              onPick={() => pick([c.id])}
              onEdit={() => edit(c)}
              onMask={() => openMask(c)}
              onMatte={() => openMatte(c)}
              onKeys={() => openKeys(c)}
              on3D={() => open3D(c)}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

/** Camadas que nunca aparecem e nada usa: quais são, e apagar de uma vez (depois de confirmar; Ctrl+Z traz de volta). */
function ForgottenNote() {
  const s = useSession();
  const lost = useMemo(() => forgottenLayers(s.view), [s.view]);
  const [asking, setAsking] = useState(false);
  if (!lost.length) return null;
  const many = lost.length > 1;
  const names = lost.map((c) => clipLabel(c) || KIND_WORD[c.kind]);
  return (
    <div className="layers-lost" data-testid="layers-lost">
      <button type="button" className="layers-lost-text" title={`${names.join('\n')}\nOpacidade em 0 do começo ao fim: não aparecem, mas pesam. Clique para escolher na linha do tempo.`} onClick={() => pick(lost.map((c) => c.id))}>
        {asking ? `Apagar ${many ? `estas ${lost.length}` : 'esta'}? ${names.slice(0, 3).join(', ')}${lost.length > 3 ? '…' : ''}` : `${lost.length} camada${many ? 's' : ''} que nunca aparece${many ? 'm' : ''}`}
      </button>
      {asking ? (
        <span className="row">
          <button
            className="btn small danger"
            onClick={() => {
              setAsking(false);
              run(lost.map((c) => ({ op: 'removeClip', clipId: c.id })), many ? 'Apagar camadas invisíveis' : 'Apagar camada invisível');
            }}
            data-testid="layers-lost-yes"
          >
            Apagar
          </button>
          <button className="btn small" onClick={() => setAsking(false)} data-testid="layers-lost-no">
            Não
          </button>
        </span>
      ) : (
        <button className="btn small" onClick={() => (pick(lost.map((c) => c.id)), setAsking(true))} data-testid="layers-lost-clean">
          Limpar…
        </button>
      )}
    </div>
  );
}

/**
 * Todas as palavras da busca no nome (ou no texto que a lista mostra). O tipo e os recursos (título, máscara, 3D...) só
 * contam como palavra inteira: "for" não traz todas as formas, nem "ponto" tudo o que tem animação.
 */
function matches(c: Clip, q: string): boolean {
  const f = layerFeatures(c);
  const own = fold(`${clipLabel(c)}\n${c.name}`);
  if (own.includes(q)) return true;
  const tags = [KIND_WORD[c.kind], f.mask ? 'máscara' : '', f.matte ? 'recorte' : '', f.threeD ? '3d' : '', f.keyframes ? 'animação keyframe' : ''].flatMap((w) => fold(w).split(' '));
  return q.split(/\s+/).every((w) => own.includes(w) || tags.includes(w) || tags.includes(w.replace(/s$/, '')));
}

function GroupHead({ g, clips }: { g: LayerGroup; clips: Clip[] }) {
  const start = Math.min(...clips.map((c) => c.start));
  const ai = g.kind !== 'rest';
  const tip =
    g.kind === 'draft'
      ? 'Rascunho aberto da IA: o que você mudar entra no rascunho. Clique para ver na prévia.'
      : g.kind === 'ai'
        ? `${g.title ? `Pedido: ${g.title}. ` : ''}Clique para ver na prévia e escolher as camadas desta etapa.`
        : 'Clique para escolher todas.';
  return (
    <button type="button" className="layer-group-head" title={tip} onClick={() => pick(clips.map((c) => c.id))} data-testid="layer-group-head">
      {ai && <span className="layer-ai">{Icon.spark}</span>}
      <span className="layer-group-label">{g.label}</span>
      {ai && <span className="layer-time">{fmtStart(start)}</span>}
    </button>
  );
}

function LayerRow(props: {
  clip: Clip;
  selected: boolean;
  onPick: () => void;
  onEdit: () => void;
  onMask: () => void;
  onMatte: () => void;
  onKeys: () => void;
  on3D: () => void;
}) {
  const { clip: c, selected } = props;
  const f = layerFeatures(c);
  const name = clipLabel(c) || KIND_WORD[c.kind];
  // Os atalhos não escolhem a linha de novo (cada um já escolhe a camada).
  const chip = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  return (
    <div
      className={`layer-row ${selected ? 'selected' : ''}`}
      role="button"
      tabIndex={0}
      title={`${name}\nClique para ver na prévia; clique duplo abre em Propriedades.`}
      onClick={props.onPick}
      onDoubleClick={props.onEdit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') props.onEdit();
      }}
      data-testid="layer-row"
      data-clip-id={c.id}
    >
      <span className="layer-icon" aria-hidden="true">
        {Icon[KIND_ICON[c.kind]]}
      </span>
      <span className="layer-name">{name}</span>
      <span className="layer-time">{fmtStart(c.start)}</span>
      {(f.mask || f.matte || f.keyframes > 0 || f.threeD || selected) && (
      <span className="layer-chips">
        {f.mask && (
          <button type="button" className="layer-chip mask" title="Abrir a máscara desta camada" onClick={chip(props.onMask)} data-testid="layer-mask">
            Máscara
          </button>
        )}
        {f.matte && (
          <button type="button" className="layer-chip mask" title="Abrir o recorte por outra camada" onClick={chip(props.onMatte)} data-testid="layer-matte">
            Recorte
          </button>
        )}
        {f.keyframes > 0 && (
          <button
            type="button"
            className="layer-chip"
            title={`${f.keyframes} ponto${f.keyframes > 1 ? 's' : ''} de animação: abrir a área de pontos (Alt+K)`}
            onClick={chip(props.onKeys)}
            data-testid="layer-keys"
          >
            ◆ {f.keyframes}
          </button>
        )}
        {f.threeD && (
          <button type="button" className="layer-chip" title="Abrir no Motion 3D (posição, giro, câmera)" onClick={chip(props.on3D)} data-testid="layer-3d">
            3D
          </button>
        )}
        {selected && (
          <button type="button" className="layer-chip edit" title="Abrir em Propriedades (clique duplo na camada também abre)" onClick={chip(props.onEdit)} data-testid="layer-edit">
            {Icon.pencil} Editar
          </button>
        )}
      </span>
      )}
    </div>
  );
}
