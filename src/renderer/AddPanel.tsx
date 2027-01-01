// O botão Adicionar da linha do tempo: um painel só para tudo o que entra por cima do vídeo. A lista das áreas fica ao
// lado e os quadrinhos da área escolhida, à direita. Abre onde a pessoa parou; a tecla T abre direto nos títulos.
import { type ReactNode, type RefObject, useSyncExternalStore } from 'react';
import { BackgroundTiles } from './BackgroundGallery';
import { FigureTiles } from './FigurePanel';
import { MapTiles } from './MapTiles';
import { ShapeTiles } from './ShapeGallery';
import { TitleTiles } from './TitleGallery';
import { usePop } from './pop';
import { Icon } from './ui';
import './toolbar.css';

export type AddArea = 'titulos' | 'formas' | 'desenhos' | 'personagens' | 'pecas' | 'vidro' | 'fundos' | 'mapas';

const AREAS: { id: AddArea; label: string; icon: ReactNode; title: string }[] = [
  { id: 'titulos', label: 'Títulos', icon: Icon.text, title: 'Títulos prontos (T)' },
  { id: 'formas', label: 'Formas e setas', icon: Icon.shapes, title: 'Formas, linhas e setas' },
  { id: 'desenhos', label: 'Desenhos', icon: Icon.pencil, title: 'Desenhos prontos, ou o seu em .svg' },
  { id: 'personagens', label: 'Personagens', icon: Icon.person, title: 'Personagens e cenário de recorte de papel, com juntas: falam, acenam, pastam, balançam com o vento' },
  { id: 'pecas', label: 'Peças de aplicativo', icon: Icon.phone, title: 'Cursor, botão, janela, celular... Cada peça é um grupo: dois cliques nela mexem num pedaço' },
  { id: 'vidro', label: 'Vidro', icon: Icon.glass, title: 'Vidro (liquid glass): entorta, desfoca e brilha com o que está atrás dele' },
  { id: 'fundos', label: 'Fundos', icon: Icon.grid, title: 'Cores, degradês, grids e fundos que se mexem. Entram na agulha, atrás de tudo' },
  { id: 'mapas', label: 'Mapas', icon: Icon.world, title: 'País, estado ou cidade: contorno, destaques com número, scanner, rotas e globo' },
];

let state: { open: boolean; area: AddArea } = { open: false, area: 'titulos' };
const listeners = new Set<() => void>();
const set = (next: typeof state) => {
  if (next.open === state.open && next.area === state.area) return;
  state = next;
  for (const fn of listeners) fn();
};
export const addPanel = {
  get: () => state,
  close: () => set({ ...state, open: false }),
  show: (area: AddArea = state.area) => set({ open: true, area }),
  /** Abre (na área pedida, ou onde a pessoa parou); de novo, fecha. */
  toggle: (area: AddArea = state.area) => (state.open && state.area === area ? addPanel.close() : addPanel.show(area)),
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
export const useAddPanel = () => useSyncExternalStore(addPanel.subscribe, addPanel.get);

type Props = { anchor: RefObject<HTMLElement | null>; /** O quadrinho Texto: o título simples de sempre. */ onText: () => void };

export function AddPanel(props: Props) {
  return useAddPanel().open ? <Panel {...props} /> : null;
}

/** A altura do painel (px), a mesma em todas as áreas: a lista não anda ao trocar de área. */
const TALL = 452;
/** Onde cabe, ele não cobre as telas do alto; com pouco espaço, fica pelo menos com esta altura (as oito áreas à vista). */
const LOW = 340;
const TOP_BAR = 46;

function Panel({ anchor, onText }: Props) {
  const { area } = useAddPanel();
  const { box, place, style } = usePop(anchor, addPanel.close);
  const done = addPanel.close;
  return (
    <div className="add-pop" ref={box} style={{ ...style, height: place ? Math.min(TALL, place.room, Math.max(LOW, place.room - TOP_BAR)) : TALL }} data-testid="add-panel">
      <div className="add-side">
        {AREAS.map((a) => (
          <button key={a.id} className={area === a.id ? 'on' : ''} aria-pressed={area === a.id} title={a.title} onClick={() => addPanel.show(a.id)} data-testid={`add-area-${a.id}`}>
            {a.icon} {a.label}
          </button>
        ))}
      </div>
      <div className="add-body" key={area}>
        {area === 'titulos' ? (
          <TitleTiles onDone={done} onText={onText} />
        ) : area === 'fundos' ? (
          <BackgroundTiles onDone={done} />
        ) : area === 'mapas' ? (
          <MapTiles onDone={done} />
        ) : area === 'personagens' ? (
          <FigureTiles onDone={done} />
        ) : (
          <ShapeTiles group={area} onDone={done} />
        )}
      </div>
    </div>
  );
}
