// O botão Mapa: escolhe o lugar, marca estados e cidades (clicando no mapa ou pela busca), escreve o número de cada um e
// liga o scanner e o globo. A prévia é o mesmo desenho do vídeo, feito da mesma operação (addMap) que vai para o projeto.
// Num mapa que já está no vídeo, a mesma tela põe mais coisas (addToMap), sem mexer no que a pessoa já ajustou.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type Place, childAt, geoReady, placeById, placeHint, searchPlaces } from '../core/geo/data';
import { type MapView, toEarth } from '../core/geo/view';
import { type MapInfo, mapInfo } from '../core/mapInfo';
import { type AddMapSpec, type AddToMapSpec, MAP_LOOKS, MAP_SCANS, type MapItem, type MapScan, mapErrors, readFigure } from '../core/maps';
import { type Project, createProject, findClip, newId } from '../core/model';
import { type Op, applyOps } from '../core/operations';
import { renderFrame } from '../core/render';
import { round } from '../core/time';
import { MapSave, onlyMap } from './MapSave';
import { loadGeo } from './geo';
import { playback, session } from './store';
import { ColorField, Icon, run, showToast } from './ui';
import './map-dialog.css';

/** Aberta para um mapa novo ('novo') ou para pôr mais coisas no mapa deste id. */
let opened: string | null = null;
/** O jeito pronto em que a tela abre (pelos quadrinhos de Adicionar › Mapas). */
let startAs = '';
const listeners = new Set<() => void>();
export const mapDialog = {
  get: () => opened,
  openAs(show: string) {
    startAs = show;
    mapDialog.set('novo');
  },
  set(v: string | null) {
    if (v === opened) return;
    opened = v;
    for (const fn of listeners) fn();
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function MapDialog() {
  const target = useSyncExternalStore(mapDialog.subscribe, mapDialog.get);
  const [ready, setReady] = useState(geoReady);
  useEffect(() => {
    if (!target || ready) return;
    loadGeo().then(
      () => setReady(true),
      () => {
        mapDialog.set(null);
        showToast('Os mapas não abriram. Feche e abra o Diretor.', true);
      },
    );
  }, [target, ready]);
  return target && ready ? <MapCard key={target} target={target} /> : null;
}

// ---------- o que a pessoa escolheu ----------

interface Marked {
  place: string;
  /** O que ela digitou: "32.000", "R$ 4,5 mi", "Maior porto". */
  text: string;
  color?: string;
}
interface Choice {
  place: string;
  /** No mapa-múndi: o lugar aceso nele (`place` é o mundo). */
  focus?: string;
  look: string;
  color?: string;
  marked: Marked[];
  unit: string;
  routes: [string, string][];
  scan: MapScan | '';
  zoom: boolean;
  names: boolean;
  around: boolean;
  borders: boolean;
  fill: boolean;
  background: boolean;
  size: number;
}
const FIRST: Choice = { place: 'BR', look: 'escuro', marked: [], unit: '', routes: [], scan: 'down', zoom: false, names: true, around: true, borders: true, fill: true, background: true, size: 0.8 };

/** Os jeitos prontos. Os dois primeiros não têm fundo: entram por cima do vídeo. */
const SHOWS: { id: string; label: string; title: string; set: Partial<Choice> }[] = [
  { id: 'linha', label: 'Só o contorno', title: 'A linha do contorno se desenhando, sem mais nada', set: { around: false, borders: false, fill: false, background: false, names: false, scan: '', zoom: false } },
  { id: 'lugar', label: 'Só o lugar', title: 'O desenho pintado, sem fundo e sem vizinhos', set: { around: false, borders: true, fill: true, background: false, names: false, scan: '', zoom: false } },
  { id: 'tudo', label: 'Com os vizinhos', title: 'O lugar, o que fica em volta e o fundo', set: { around: true, borders: true, fill: true, background: true, names: true, scan: 'down', zoom: false } },
  { id: 'mundo', label: 'No mapa-múndi', title: 'O mundo inteiro, com o lugar aceso', set: { around: true, borders: true, fill: true, background: true, names: false, scan: '', zoom: false } },
  { id: 'globo', label: 'Do globo até o lugar', title: 'A Terra aparece e a câmera desce até o lugar', set: { around: true, borders: true, fill: true, background: true, names: false, scan: '', zoom: true } },
];
/** O jeito que as escolhas de agora formam ('': uma mistura feita à mão). */
const showOf = (c: Choice): string => (c.focus ? 'mundo' : c.zoom ? 'globo' : c.fill ? (c.around === c.background ? (c.around ? 'tudo' : 'lugar') : '') : c.around || c.background ? '' : 'linha');
/** O mapa novo guarda as escolhas: um Ctrl+Z e outra abertura continuam de onde estava. */
let last: Choice = FIRST;

const itemsOf = (c: Choice): MapItem[] =>
  c.marked.map((m) => {
    // No mapa-múndi, a cor do lugar é a do que está aceso, não a do mundo.
    const color = m.color ?? (m.place === c.focus ? c.color : undefined);
    return { place: m.place, ...readFigure(m.text, c.unit), ...(color ? { color } : {}) };
  });
const partsOf = (c: Choice) => ({
  ...(c.marked.length ? { places: itemsOf(c) } : {}),
  ...(c.routes.length ? { routes: c.routes } : {}),
  ...(c.scan ? { scan: c.scan } : {}),
  ...(c.names ? { names: true } : {}),
});
const newMap = (c: Choice): AddMapSpec => ({
  place: c.place,
  look: c.look,
  ...(c.color && !c.focus ? { color: c.color } : {}),
  ...partsOf(c),
  ...(c.zoom && c.place !== 'mundo' ? { zoom: true } : {}),
  ...(c.around ? {} : { around: false }),
  ...(c.borders ? {} : { borders: false }),
  ...(c.fill ? {} : { fill: false }),
  ...(c.background ? {} : { background: false }),
  ...(c.size !== (c.place === 'mundo' ? 1 : 0.8) ? { size: c.size } : {}),
});

/** Os cinco jeitos prontos com o Brasil: os quadrinhos de Adicionar › Mapas (MapTiles.tsx). */
export const mapShows = SHOWS.map(({ id, label, title, set }) => ({
  id,
  label,
  title,
  spec: newMap({ ...FIRST, ...set, ...(id === 'mundo' ? { place: 'mundo', focus: 'BR', marked: [{ place: 'BR', text: '' }], size: 1 } : {}) }),
}));

const PRESETS: [string, string][] = [
  ['BR', 'Brasil'],
  ['mundo', 'Mundo'],
  ['US', 'Estados Unidos'],
  ['PT', 'Portugal'],
  ['continente:SA', 'América do Sul'],
];

interface Scene {
  p: Project;
  view: MapView;
  from: number;
  end: number;
}

// ---------- a busca ----------

function PlaceSearch({ placeholder, inside, onPick, testId }: { placeholder: string; inside?: string; onPick: (p: Place) => void; testId: string }) {
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(false);
  const found = useMemo(() => (text.trim() ? searchPlaces(text, 8, inside) : []), [text, inside]);
  const pick = (p: Place | undefined) => {
    if (!p) return;
    setText('');
    setOpen(false);
    onPick(p);
  };
  return (
    <div className="map-find">
      <input
        className="input"
        value={text}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setText(e.target.value);
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') pick(found[at]);
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setAt((n) => Math.max(0, Math.min(found.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1))));
          else return;
          e.preventDefault();
        }}
        data-testid={testId}
      />
      {open && !!text.trim() && (
        <div className="map-found" data-testid={`${testId}-found`}>
          {found.map((p, i) => (
            // O pointerdown vem antes do blur que fecha a lista.
            <button key={p.id} type="button" className={i === at ? 'on' : ''} onPointerDown={(e) => (e.preventDefault(), pick(p))}>
              {p.name}
              <span>{placeHint(p)}</span>
            </button>
          ))}
          {!found.length && <button disabled>Nenhum lugar com este nome</button>}
        </div>
      )}
    </div>
  );
}

// ---------- a tela ----------

const nameOf = (id: string) => placeById(id)?.name ?? id;

function MapCard({ target }: { target: string }) {
  const fresh = target === 'novo';
  const info: MapInfo | undefined = fresh ? undefined : mapInfo(findClip(session.view, target));
  const [c, setC] = useState<Choice>(() => (info ? { ...FIRST, place: info.place, look: info.look, scan: '', names: false } : last));
  const [note, setNote] = useState('');
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [scene, setScene] = useState<Scene | null>(null);
  const [route, setRoute] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const settings = session.view.settings;
  const place = placeById(c.place)!;
  /** O projeto onde a prévia monta: vazio, ou só com o mapa que já existe. */
  const base = useMemo(() => {
    if (!fresh) return onlyMap(session.view, target);
    const p = createProject();
    p.settings = { ...settings };
    // Um cinza no lugar do vídeo: com o mapa sem fundo, a linha clara e a escura aparecem.
    return applyOps(p, [{ op: 'addBackground', background: 'cor-preto', at: 0, duration: 600, id: 'cinza', colors: ['#59616d'] }]).project;
  }, []);
  const at = useMemo(() => {
    const g = fresh ? undefined : findClip(base, target);
    return g ? round(Math.min(g.start + g.duration - 0.5, Math.max(g.start, playback.get().time))) : 0;
  }, []);
  const opFor = (x: Choice): Op | null => (fresh ? { op: 'addMap', id: 'mapa', ...newMap(x) } : x.marked.length || x.routes.length || x.scan || x.names ? { op: 'addToMap', mapId: target, at, ...partsOf(x) } : null);
  const errorsIn = (x: Choice) => (fresh ? mapErrors(base, { ...newMap(x) }, false) : mapErrors(base, { mapId: target, at, ...partsOf(x) }, true));

  const change = (next: Partial<Choice>) => {
    const x = { ...c, ...next };
    setNote('');
    setPlaying(false);
    if (fresh) last = x;
    setC(x);
  };
  /** Uma mudança que pode não caber no mapa (um lugar de fora): fica como estava, com o motivo. */
  const tryChange = (next: Partial<Choice>) => {
    const wrong = errorsIn({ ...c, ...next });
    if (wrong.length) return setNote(wrong[0]);
    change(next);
  };
  const goTo = (p: Place) => {
    // No mapa-múndi, o lugar novo toma a vez do que estava aceso.
    if (c.focus && p.id !== 'mundo') {
      const marked = c.marked.filter((m) => m.place !== c.focus && m.place !== p.id);
      return tryChange({ focus: p.id, marked: [{ place: p.id, text: '' }, ...marked] });
    }
    const x: Choice = { ...c, place: p.id, size: p.id === 'mundo' ? 1 : c.place === 'mundo' ? 0.8 : c.size, focus: undefined, marked: [], routes: [] };
    const wrong = errorsIn(x);
    if (wrong.length) return setNote(wrong[0]);
    // O que ainda cabe no mapa novo continua marcado.
    const marked = c.marked.filter((m) => !errorsIn({ ...x, marked: [m] }).length);
    change({ ...x, marked });
  };
  /** Um dos jeitos prontos, no lugar escolhido. */
  const showAs = (id: string) => {
    const { set } = SHOWS.find((x) => x.id === id)!;
    const spot = c.focus ?? c.place;
    if (id === 'mundo') return spot === 'mundo' ? setNote('Escolha antes o lugar que vai aparecer aceso no mundo.') : change({ ...set, place: 'mundo', focus: spot, marked: [{ place: spot, text: '' }], routes: [], size: 1 });
    if (c.focus) return change({ ...set, place: c.focus, focus: undefined, marked: [], routes: [], size: 0.8 });
    if (id === 'globo' && spot === 'mundo') return setNote('Escolha antes o lugar aonde o globo vai descer.');
    change(set);
  };
  const toggle = (p: Place) => (c.marked.some((m) => m.place === p.id) ? change({ marked: c.marked.filter((m) => m.place !== p.id) }) : tryChange({ marked: [...c.marked, { place: p.id, text: '' }] }));
  const edit = (id: string, m: Partial<Marked>) => change({ marked: c.marked.map((x) => (x.place === id ? { ...x, ...m } : x)) });

  // Aberta por um quadrinho: já no jeito dele.
  useEffect(() => {
    if (fresh && startAs) showAs(startAs);
    startAs = '';
  }, []);

  // A prévia é refeita um instante depois da última mudança.
  useEffect(() => {
    const timer = setTimeout(
      () => {
        try {
          const op = opFor(c);
          const p = op ? applyOps(base, [op]).project : base;
          const g = findClip(p, fresh ? 'mapa' : target)!;
          const end = g.start + g.duration;
          setScene({ p, view: mapInfo(g)!.view, from: fresh ? 0 : at, end });
        } catch (e) {
          setNote(e instanceof Error ? e.message : String(e));
        }
      },
      scene ? 160 : 0,
    );
    return () => clearTimeout(timer);
  }, [c]);

  // Parada, mostra o mapa pronto; tocando, a animação desde o começo.
  useEffect(() => {
    if (!scene) return;
    const paint = (t: number) => {
      const cv = canvas.current;
      const room = box.current;
      const ctx = cv?.getContext('2d');
      if (!cv || !room || !ctx) return;
      const { width: W, height: H } = settings;
      const fit = Math.min(room.clientWidth / W, room.clientHeight / H);
      const dpr = window.devicePixelRatio || 1;
      const [w, h] = [Math.round(W * fit * dpr), Math.round(H * fit * dpr)];
      if (cv.width !== w) cv.width = w;
      if (cv.height !== h) cv.height = h;
      cv.style.width = `${W * fit}px`;
      cv.style.height = `${H * fit}px`;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      renderFrame(ctx, scene.p, t, { getVideoFrame: () => null, scale: w / W, offset: { x: 0, y: 0 } });
    };
    const rest = Math.max(scene.from, scene.end - 0.1);
    if (!playing) {
      paint(rest);
      const watch = new ResizeObserver(() => paint(rest));
      watch.observe(box.current!);
      return () => watch.disconnect();
    }
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = scene.from + (now - t0) / 1000;
      if (t >= scene.end) return setPlaying(false);
      paint(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [scene, playing]);

  useEffect(() => {
    card.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      mapDialog.set(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const under = (e: React.PointerEvent | React.MouseEvent): Place | undefined => {
    const r = canvas.current!.getBoundingClientRect();
    if (!scene) return undefined;
    const earth = toEarth(scene.view, [((e.clientX - r.left) / r.width - 0.5) * settings.width, ((e.clientY - r.top) / r.height - 0.5) * settings.height]);
    return earth && earth.every(Number.isFinite) ? childAt(c.place, earth) : undefined;
  };

  const put = () => {
    if (fresh) {
      const id = newId('grp');
      if (!run([{ op: 'addMap', ...newMap(c), id, at: round(playback.get().time) }], `Mapa: ${place.name}`)) return;
      session.setSelection({ clipIds: [id] });
      showToast('O mapa entrou na agulha. Dê play para ver.');
    } else {
      const op = opFor(c);
      if (op && !run([op], 'Pôr no mapa')) return;
    }
    mapDialog.set(null);
  };
  const town = place.kind === 'municipio' || place.kind === 'cidade';

  return (
    // As teclas usadas aqui não chegam aos atalhos da linha do tempo.
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && mapDialog.set(null)} onKeyDown={(e) => e.stopPropagation()} data-testid="map-dialog">
      <div className="map-card" role="dialog" aria-label="Mapa" tabIndex={-1} ref={card}>
        <div className="map-head">
          <h3>{fresh ? 'Mapa' : `Pôr mais coisas no mapa: ${place.name}`}</h3>
          <button className="btn icon" aria-label="Fechar" onClick={() => mapDialog.set(null)} data-testid="map-close">
            ✕
          </button>
        </div>
        <div className="map-body">
          <div className="map-stage">
            <div className="map-view" ref={box}>
              <canvas
                ref={canvas}
                onPointerMove={(e) => {
                  const p = playing ? undefined : under(e);
                  const r = box.current!.getBoundingClientRect();
                  setTip(p ? { x: e.clientX - r.left + 14, y: e.clientY - r.top + 14, text: p.name } : null);
                }}
                onPointerLeave={() => setTip(null)}
                onClick={(e) => {
                  const p = under(e);
                  if (p) toggle(p);
                }}
                data-testid="map-canvas"
              />
              {tip && (
                <div className="map-tip" style={{ left: tip.x, top: tip.y }}>
                  {tip.text}
                </div>
              )}
            </div>
            <div className="map-bar">
              <button className="btn small" onClick={() => setPlaying(!playing)} data-testid="map-play">
                {playing ? Icon.pause : Icon.play} {playing ? 'Parar' : 'Ver a animação'}
              </button>
              <span className="hint">{town ? 'Procure um lugar ao lado para marcar.' : 'Clique num pedaço do mapa para marcar. Clique de novo para tirar.'}</span>
            </div>
          </div>
          <div className="map-side">
            {fresh && (
              <>
                <h4>Lugar: {nameOf(c.focus ?? c.place)}</h4>
                <PlaceSearch placeholder="Procurar país, estado ou cidade" inside="BR" onPick={goTo} testId="map-place" />
                <div className="map-chips">
                  {PRESETS.map(([id, label]) => (
                    <button key={id} className={`chip-btn ${(c.focus ?? c.place) === id ? 'on' : ''}`} onClick={() => goTo(placeById(id)!)}>
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
            {fresh && (
              <>
                <h4>O que mostrar</h4>
                <div className="map-chips">
                  {SHOWS.map((x) => (
                    <button key={x.id} className={`chip-btn ${showOf(c) === x.id ? 'on' : ''}`} title={x.title} onClick={() => showAs(x.id)} data-testid={`map-show-${x.id}`}>
                      {x.label}
                    </button>
                  ))}
                </div>
              </>
            )}
            <h4>Marcados no mapa</h4>
            <PlaceSearch placeholder="Procurar estado ou cidade para marcar" inside={place.country} onPick={(p) => !c.marked.some((m) => m.place === p.id) && toggle(p)} testId="map-mark" />
            {c.marked.map((m) => (
              <div className="map-item" key={m.place} data-testid="map-item">
                <b title={nameOf(m.place)}>{nameOf(m.place)}</b>
                <input className="input" value={m.text} maxLength={80} placeholder="Número ou texto" onChange={(e) => edit(m.place, { text: e.target.value })} data-testid="map-item-text" />
                <ColorField title="Cor deste lugar" value={m.color ?? '#60a5fa'} onCommit={(v) => edit(m.place, { color: v })} />
                <button className="map-del" title="Tirar do mapa" aria-label={`Tirar ${nameOf(m.place)}`} onClick={() => change({ marked: c.marked.filter((x) => x !== m) })}>
                  ✕
                </button>
              </div>
            ))}
            {c.marked.length > 0 && (
              <div className="field">
                <label>Depois do número</label>
                <input className="input" value={c.unit} maxLength={40} placeholder="ex.: compradores" onChange={(e) => change({ unit: e.target.value })} data-testid="map-unit" />
              </div>
            )}
            {fresh && (
              <>
                <h4>Visual</h4>
                <div className="map-looks">
                  {MAP_LOOKS.map((l) => (
                    <button key={l.id} className={`map-look ${c.look === l.id ? 'on' : ''}`} onClick={() => change({ look: l.id, color: undefined })} data-testid={`map-look-${l.id}`}>
                      <i style={{ background: l.sea ? `linear-gradient(${l.sea[0]}, ${l.sea[1]})` : 'repeating-conic-gradient(#3a4049 0 25%, #2c3138 0 50%) 0 0/10px 10px', '--fill': l.fill, '--edge': l.accent } as React.CSSProperties} />
                      {l.label}
                    </button>
                  ))}
                </div>
                <div className="field">
                  <label>Cor do lugar</label>
                  <div className="row">
                    <ColorField value={c.color ?? MAP_LOOKS.find((l) => l.id === c.look)!.fill} onCommit={(v) => change({ color: v })} />
                    {c.color && (
                      <button className="btn small" onClick={() => change({ color: undefined })}>
                        A do visual
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
            <h4>Animação</h4>
            <div className="field">
              <label>Scanner</label>
              <select className="input" value={c.scan} onChange={(e) => change({ scan: e.target.value as Choice['scan'] })} data-testid="map-scan">
                <option value="">Sem scanner</option>
                {MAP_SCANS.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            </div>
            {fresh && c.place !== 'mundo' && (
              <label className="map-check">
                <input type="checkbox" checked={c.zoom} onChange={(e) => change({ zoom: e.target.checked })} data-testid="map-zoom" />
                Começar no globo e descer até o lugar
              </label>
            )}
            {!town && (
              <label className="map-check">
                <input type="checkbox" checked={c.names} onChange={(e) => change({ names: e.target.checked })} data-testid="map-names" />
                {place.country === 'BR' && place.kind !== 'estado' ? 'Siglas dos estados' : 'Nome de cada pedaço'}
              </label>
            )}
            <h4>Rotas</h4>
            <div className="map-route">
              <PlaceSearch placeholder={route ? nameOf(route) : 'De onde'} inside={place.country} onPick={(p) => setRoute(p.id)} testId="map-from" />
              <PlaceSearch
                placeholder="Para onde"
                inside={place.country}
                onPick={(p) => {
                  if (!route) return setNote('Escolha antes de onde a rota sai.');
                  if (route !== p.id) tryChange({ routes: [...c.routes, [route, p.id]] });
                }}
                testId="map-to"
              />
            </div>
            {c.routes.map((r, i) => (
              <div className="row" key={i} style={{ justifyContent: 'space-between' }}>
                <span className="hint">
                  {nameOf(r[0])} até {nameOf(r[1])}
                </span>
                <button className="map-del" title="Tirar a rota" aria-label="Tirar a rota" onClick={() => change({ routes: c.routes.filter((_, n) => n !== i) })}>
                  ✕
                </button>
              </div>
            ))}
            {fresh && (
              <>
                <h4>Quadro</h4>
                <div className="field">
                  <label>Tamanho</label>
                  <input type="range" min={0.3} max={1.4} step={0.05} value={c.size} onChange={(e) => change({ size: Number(e.target.value) })} data-testid="map-size" />
                </div>
                <label className="map-check">
                  <input type="checkbox" checked={c.around} onChange={(e) => change({ around: e.target.checked })} />
                  Mostrar os vizinhos
                </label>
                <label className="map-check">
                  <input type="checkbox" checked={c.borders} onChange={(e) => change({ borders: e.target.checked })} />
                  Divisas de dentro
                </label>
                <label className="map-check" title="Desligado, o mapa entra por cima do vídeo">
                  <input type="checkbox" checked={c.background} onChange={(e) => change({ background: e.target.checked })} data-testid="map-background" />
                  Fundo atrás do mapa
                </label>
                <h4>Salvar em arquivo</h4>
                <MapSave clear={!c.background || !MAP_LOOKS.find((l) => l.id === c.look)!.sea} get={() => ({ project: applyOps({ ...createProject(), settings: { ...settings } }, [opFor(c)!]).project, id: 'mapa', name: `Mapa ${nameOf(c.focus ?? c.place)}` })} />
              </>
            )}
          </div>
        </div>
        <div className="map-foot">
          <span className="map-note" role="status" data-testid="map-note">
            {note}
          </span>
          <button className="btn" onClick={() => mapDialog.set(null)}>
            Cancelar
          </button>
          <button className="btn primary" disabled={!fresh && !opFor(c)} onClick={put} data-testid="map-put">
            {fresh ? 'Pôr no vídeo' : 'Pôr no mapa'}
          </button>
        </div>
      </div>
    </div>
  );
}
