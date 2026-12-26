// A tela do Mapa (Adicionar › Mapas): escolhe o lugar, marca estados e cidades (clicando no mapa ou pela busca), escreve o número de cada um e
// liga o scanner e o globo. A prévia é o mesmo desenho do vídeo, feito da mesma operação (addMap) que vai para o projeto.
// Num mapa que já está no vídeo, a mesma tela põe mais coisas (addToMap), sem mexer no que a pessoa já ajustou.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type Place, childrenOf, geoReady, placeById, placeHint, searchPlaces } from '../core/geo/data';
import { isInside, pieceAt } from '../core/geo/explore';
import { type MapView, toEarth } from '../core/geo/view';
import { type MapInfo, mapInfo } from '../core/mapInfo';
import { type AddMapSpec, type AddToMapSpec, MAP_LOOKS, MAP_SCANS, type MapItem, type MapScan, mapErrors, readFigure } from '../core/maps';
import { type Project, createProject, findClip, newId } from '../core/model';
import { type Op, applyOps } from '../core/operations';
import { renderFrame } from '../core/render';
import { round } from '../core/time';
import { MapSave, onlyMap } from './MapSave';
import { MapExplorer } from './MapExplorer';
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
  /** Ficou fora do quadro quando ela aproximou o mapa: não aparece, mas volta se o quadro voltar. */
  out?: boolean;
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
  /** A linha de fora do lugar (sem ela e sem o resto, sobra só o que está marcado). */
  edge: boolean;
  /** O nome em cima do que está marcado. */
  tags: boolean;
  background: boolean;
  size: number;
  /** Para onde a pessoa arrastou o mapa no quadro (px do vídeo). */
  x: number;
  y: number;
}
const FIRST: Choice = { place: 'BR', look: 'escuro', marked: [], unit: '', routes: [], scan: 'down', zoom: false, names: true, around: true, borders: true, fill: true, edge: true, tags: true, background: true, size: 0.8, x: 0, y: 0 };

/** Os jeitos prontos. Os quatro primeiros não têm fundo: entram por cima do vídeo e saem transparentes no arquivo. */
const CLEAR = { around: false, edge: true, tags: true, background: false, names: false, scan: '', zoom: false } as const;
const FULL = { around: true, edge: true, tags: true, borders: true, fill: true, background: true } as const;
const SHOWS: { id: string; label: (parts: string) => string; title: string; set: Partial<Choice>; parts?: boolean }[] = [
  { id: 'linha', label: () => 'Só o contorno', title: 'A linha do contorno se desenhando, sem mais nada', set: { ...CLEAR, borders: false, fill: false } },
  { id: 'divisas', label: (x) => `Contorno com ${x}`, title: 'As linhas de fora e as de dentro, sem cor', set: { ...CLEAR, borders: true, fill: false }, parts: true },
  { id: 'silhueta', label: () => 'Silhueta', title: 'O desenho cheio, sem as divisas de dentro', set: { ...CLEAR, borders: false, fill: true } },
  { id: 'lugar', label: (x) => `Silhueta com ${x}`, title: 'O desenho cheio, com as divisas de dentro', set: { ...CLEAR, borders: true, fill: true }, parts: true },
  { id: 'marcados', label: () => 'Só os marcados', title: 'Só os pedaços que você marcou, sem o resto', set: { ...CLEAR, borders: false, fill: false, edge: false, tags: false } },
  { id: 'tudo', label: () => 'Com os vizinhos', title: 'O lugar, o que fica em volta e o fundo', set: { ...FULL, names: true, scan: 'down', zoom: false } },
  { id: 'mundo', label: () => 'No mapa-múndi', title: 'O mundo inteiro, com o lugar aceso', set: { ...FULL, names: false, scan: '', zoom: false } },
  { id: 'globo', label: () => 'Do globo até o lugar', title: 'A Terra aparece e a câmera desce até o lugar', set: { ...FULL, names: false, scan: '', zoom: true } },
];
/** O nome dos pedaços do lugar ('': ele não tem, como uma cidade). */
const partsName = (p: Place): string => (p.kind === 'mundo' || p.kind === 'continente' ? 'os países' : childrenOf(p.id).length < 2 ? '' : p.kind === 'estado' ? 'os municípios' : 'os estados');
/** O jeito que as escolhas de agora formam ('': uma mistura feita à mão). */
function showOf(c: Choice): string {
  if (c.focus) return 'mundo';
  if (c.zoom) return 'globo';
  const parts = !!partsName(placeById(c.place)!);
  return SHOWS.find((x) => x.id !== 'mundo' && x.id !== 'globo' && (parts || !x.parts) && x.set.around === c.around && x.set.background === c.background && x.set.fill === c.fill && x.set.edge === c.edge && (!parts || x.set.borders === c.borders))?.id ?? '';
}
/** O nome do arquivo salvo: "Japão - Silhueta"; em "Só os marcados", os nomes deles. */
function fileName(c: Choice, parts: string): string {
  const shown = c.marked.filter((m) => !m.out).map((m) => nameOf(m.place));
  if (!c.edge) return shown.length > 3 ? `${nameOf(c.place)} - ${shown.length} lugares` : shown.join(', ');
  return `${nameOf(c.focus ?? c.place)} - ${SHOWS.find((x) => x.id === showOf(c))?.label(parts) ?? 'mapa'}`;
}
/** O mapa novo guarda as escolhas: um Ctrl+Z e outra abertura continuam de onde estava. */
let last: Choice = FIRST;

const itemsOf = (c: Choice): MapItem[] =>
  c.marked.filter((m) => !m.out).map((m) => {
    // No mapa-múndi, a cor do lugar é a do que está aceso, não a do mundo; em "Só os marcados", a de todos eles.
    const color = m.color ?? (m.place === c.focus || !c.edge ? c.color : undefined);
    return { place: m.place, ...readFigure(m.text, c.unit), ...(c.tags || m.text.trim() ? {} : { name: '' }), ...(color ? { color } : {}) };
  });
const partsOf = (c: Choice) => ({
  ...(c.marked.some((m) => !m.out) ? { places: itemsOf(c) } : {}),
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
  ...(c.edge ? {} : { edge: false }),
  ...(c.background ? {} : { background: false }),
  ...(c.size !== (c.place === 'mundo' ? 1 : 0.8) ? { size: c.size } : {}),
  ...(c.x ? { x: c.x } : {}),
  ...(c.y ? { y: c.y } : {}),
});

/** Os jeitos prontos com o Brasil: os quadrinhos de Adicionar › Mapas (MapTiles.tsx). "Só os marcados" pede marcar antes. */
export const mapShows = SHOWS.filter((x) => x.id !== 'divisas' && x.id !== 'marcados').map(({ id, label, title, set }) => ({
  id,
  label: label('os estados'),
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
  /** Qual dos dois está grande: o mapa de escolher, ou como fica no vídeo. O outro fica pequeno no canto. */
  const [big, setBig] = useState<'mapa' | 'video'>('mapa');
  /** Uma escolha feita pela busca ou pelos atalhos: o mapa de escolher vai até ela. */
  const [visit, setVisit] = useState(0);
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

  const latest = useRef(c);
  latest.current = c;
  const change = (next: Partial<Choice>) => {
    let x = { ...c, ...next };
    // Só os marcados, e o último saiu: volta o desenho do lugar (senão não sobra nada).
    if (!x.edge && !x.marked.some((m) => placeById(m.place)?.kind !== 'cidade')) x = { ...x, ...SHOWS.find((s) => s.id === 'silhueta')!.set };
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
  /** Outro tamanho ou lugar do mapa no quadro: o que saiu dele deixa de aparecer, com aviso, e volta quando couber. */
  const reframe = (next: Pick<Choice, 'size' | 'x' | 'y'>) => {
    const x = { ...latest.current, ...next };
    const marked = x.marked.map((m): Marked => {
      const { out: _, ...one } = m;
      return errorsIn({ ...x, marked: [one], routes: [] }).length ? { ...m, out: true } : one;
    });
    const routes = x.routes.filter((r) => !errorsIn({ ...x, marked: [], routes: [r] }).length);
    change({ ...next, marked, routes });
    const lost = marked.filter((m) => m.out).map((m) => nameOf(m.place));
    if (lost.length) setNote(`Fora do quadro, por isso não ${lost.length > 1 ? 'aparecem' : 'aparece'}: ${lost.join(', ')}.`);
  };
  const goTo = (p: Place) => {
    // De uma cidade de fora do Brasil só se sabe o lugar: ela entra como ponto no mapa do país.
    if (p.kind === 'cidade') {
      const home = isInside(p, place) ? place : placeById(p.country!)!;
      const marked = [...(home === place ? c.marked.filter((m) => m.place !== p.id) : []), { place: p.id, text: '' }];
      const x: Choice = home === place ? { ...c, marked } : { ...c, place: home.id, focus: undefined, size: 0.8, x: 0, y: 0, routes: [], marked };
      const wrong = errorsIn(x);
      if (wrong.length) return setNote(wrong[0]);
      change(x);
      return setNote(`Fora do Brasil não temos o contorno das cidades: ${p.name} entrou como um ponto no mapa (${home.name}).`);
    }
    // No mapa-múndi, o lugar novo toma a vez do que estava aceso.
    if (c.focus && p.id !== 'mundo') {
      const marked = c.marked.filter((m) => m.place !== c.focus && m.place !== p.id);
      return tryChange({ focus: p.id, marked: [{ place: p.id, text: '' }, ...marked] });
    }
    const x: Choice = { ...c, place: p.id, size: p.id === 'mundo' ? 1 : c.place === 'mundo' ? 0.8 : c.size, focus: undefined, marked: [], routes: [], x: 0, y: 0 };
    const wrong = errorsIn(x);
    if (wrong.length) return setNote(wrong[0]);
    // O que ainda cabe no mapa novo continua marcado.
    const marked = c.marked.filter((m) => isInside(placeById(m.place)!, p) && !errorsIn({ ...x, marked: [m] }).length);
    change({ ...x, marked });
  };
  /** Um dos jeitos prontos, no lugar escolhido. */
  const showAs = (id: string) => {
    const { set } = SHOWS.find((x) => x.id === id)!;
    const spot = c.focus ?? c.place;
    if (id === 'mundo') return spot === 'mundo' ? setNote('Escolha antes o lugar que vai aparecer aceso no mundo.') : change({ ...set, place: 'mundo', focus: spot, marked: [{ place: spot, text: '' }], routes: [], size: 1, x: 0, y: 0 });
    if (c.focus) return change({ ...set, place: c.focus, focus: undefined, marked: [], routes: [], size: 0.8, x: 0, y: 0 });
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
      // O mapa refeito já está no lugar para onde a mão levou.
      if (!grab.current && move.current.times === 1) cv.style.transform = '';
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

  // Na prévia grande, a roda muda o tamanho do mapa no quadro e o arrasto muda o lugar dele. Enquanto a mão mexe, a imagem
  // pronta anda e cresce; o mapa é refeito quando ela para.
  const move = useRef({ x: 0, y: 0, times: 1 });
  const grab = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const settle = useRef(0);
  const preview = () => {
    const m = move.current;
    if (canvas.current) canvas.current.style.transform = m.x || m.y || m.times !== 1 ? `translate(${m.x}px, ${m.y}px) scale(${m.times})` : '';
  };
  const frameIt = () => {
    const m = move.current;
    const now = latest.current;
    const r = settings.width / canvas.current!.clientWidth;
    const size = Math.round(Math.max(0.2, Math.min(5, now.size * m.times)) * 100) / 100;
    const grew = size / now.size;
    const far = settings.width * 2;
    const next = { size, x: Math.round(Math.max(-far, Math.min(far, now.x * grew + m.x * r))), y: Math.round(Math.max(-far, Math.min(far, now.y * grew + m.y * r))) };
    move.current = { x: 0, y: 0, times: 1 };
    reframe(next);
  };
  const frameRef = useRef(frameIt);
  frameRef.current = frameIt;
  useEffect(() => {
    const cv = canvas.current!;
    if (!fresh || big !== 'video') return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const turn = Math.max(-240, Math.min(240, e.deltaY * (e.deltaMode === 1 ? 30 : 1)));
      const m = move.current;
      const { size } = latest.current;
      const times = Math.max(0.2 / size, Math.min(5 / size, m.times * Math.exp(-turn * (e.ctrlKey ? 0.01 : 0.0022))));
      // O ponto debaixo do mouse fica parado.
      const r = box.current!.getBoundingClientRect();
      const [px, py] = [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
      m.x = px - ((px - m.x) * times) / m.times;
      m.y = py - ((py - m.y) * times) / m.times;
      m.times = times;
      preview();
      clearTimeout(settle.current);
      settle.current = window.setTimeout(() => frameRef.current(), 260);
    };
    cv.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cv.removeEventListener('wheel', wheel);
      clearTimeout(settle.current);
    };
  }, [big]);

  const under = (e: React.PointerEvent | React.MouseEvent): Place | undefined => {
    const r = canvas.current!.getBoundingClientRect();
    if (!scene) return undefined;
    const earth = toEarth(scene.view, [((e.clientX - r.left) / r.width - 0.5) * settings.width, ((e.clientY - r.top) / r.height - 0.5) * settings.height]);
    return earth && earth.every(Number.isFinite) ? pieceAt(c.place, earth)?.place : undefined;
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
  const marks = useMemo(() => c.marked.map((m) => m.place), [c.marked]);
  /** Marcar pelo mapa de escolher: num mapa que já está no vídeo, o que cai fora dele diz por quê. */
  const mark = (p: Place) => (p.id === c.place || !isInside(p, place) ? setNote(p.id === c.place ? (parts ? '' : `${p.name} não tem pedaços para marcar.`) : `${p.name} fica fora deste mapa (${place.name}).`) : toggle(p));
  const pickHere = (p: Place) => {
    goTo(p);
    setVisit((n) => n + 1);
  };
  /** Há um pedaço marcado com desenho próprio (um estado, um município): dá para mostrar só ele. */
  const solid = c.marked.some((m) => m.place !== c.focus && placeById(m.place)?.kind !== 'cidade');
  const parts = partsName(placeById(c.focus ?? c.place)!);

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
            <div className="map-tabs">
              <div className="seg" role="radiogroup" aria-label="O que ver">
                <button className={big === 'mapa' ? 'on' : ''} role="radio" aria-checked={big === 'mapa'} onClick={() => setBig('mapa')} data-testid="map-tab-mapa">
                  Escolher no mapa
                </button>
                <button className={big === 'video' ? 'on' : ''} role="radio" aria-checked={big === 'video'} onClick={() => setBig('video')} data-testid="map-tab-video">
                  Como fica no vídeo
                </button>
              </div>
              <button className="btn small" onClick={() => (setBig('video'), setPlaying(!playing))} data-testid="map-play">
                {playing ? Icon.pause : Icon.play} {playing ? 'Parar' : 'Ver a animação'}
              </button>
              {big === 'video' && fresh && (c.x !== 0 || c.y !== 0 || c.size !== (c.place === 'mundo' ? 1 : 0.8)) && (
                <button className="btn small" onClick={() => reframe({ x: 0, y: 0, size: c.place === 'mundo' ? 1 : 0.8 })} data-testid="map-center">
                  Voltar ao meio
                </button>
              )}
            </div>
            <div className="map-both">
              <div className={big === 'mapa' ? 'map-big' : 'map-small'}>
                <MapExplorer chosen={placeById(c.focus ?? c.place)!} map={place} marked={marks} locked={!fresh} onPick={pickHere} onMark={mark} visit={visit} />
                {big !== 'mapa' && <button className="map-swap" title="Voltar ao mapa de escolher" aria-label="Voltar ao mapa de escolher" onClick={() => setBig('mapa')} />}
              </div>
              <div className={`map-view ${big === 'video' ? 'map-big' : 'map-small'}`} ref={box}>
                <canvas
                  ref={canvas}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    grab.current = { x: e.clientX - move.current.x, y: e.clientY - move.current.y, moved: false };
                  }}
                  onPointerMove={(e) => {
                    const g = grab.current;
                    if (g && fresh && !playing) {
                      const [dx, dy] = [e.clientX - g.x, e.clientY - g.y];
                      if (!g.moved && Math.hypot(dx - move.current.x, dy - move.current.y) < 5) return;
                      g.moved = true;
                      clearTimeout(settle.current);
                      setTip(null);
                      move.current = { ...move.current, x: dx, y: dy };
                      return preview();
                    }
                    const p = playing ? undefined : under(e);
                    const r = box.current!.getBoundingClientRect();
                    setTip(p ? { x: e.clientX - r.left + 14, y: e.clientY - r.top + 14, text: p.name } : null);
                  }}
                  onPointerUp={(e) => {
                    const g = grab.current;
                    grab.current = null;
                    if (g?.moved) return frameIt();
                    const p = g && under(e);
                    if (p) toggle(p);
                  }}
                  onPointerCancel={() => {
                    grab.current = null;
                    move.current = { x: 0, y: 0, times: 1 };
                    preview();
                  }}
                  onPointerLeave={() => setTip(null)}
                  data-testid="map-canvas"
                />
                {tip && big === 'video' && (
                  <div className="map-tip" style={{ left: tip.x, top: tip.y }}>
                    {tip.text}
                  </div>
                )}
                {big !== 'video' && (
                  <button className="map-swap" title="Ver grande como fica no vídeo" onClick={() => setBig('video')} data-testid="map-swap">
                    <span>No vídeo</span>
                  </button>
                )}
              </div>
            </div>
            <p className="hint map-how">
              {big === 'mapa'
                ? fresh
                  ? 'Clique num país para escolher. Clique de novo dentro dele para escolher ou marcar estados e cidades. Roda do mouse: zoom. Arraste para andar.'
                  : 'Clique num pedaço do mapa para marcar. Clique de novo para tirar. Roda do mouse: zoom. Arraste para andar.'
                : `${fresh ? 'Roda do mouse: tamanho do mapa no vídeo. Arraste para mudar o lugar dele. ' : ''}${parts ? 'Clique num pedaço para marcar.' : ''}`}
            </p>
          </div>
          <div className="map-side">
            {fresh && (
              <>
                <h4>
                  Lugar: {nameOf(c.focus ?? c.place)}
                  {['estado', 'municipio'].includes(placeById(c.focus ?? c.place)!.kind) && <span className="map-kind"> ({placeById(c.focus ?? c.place)!.kind === 'estado' ? 'estado' : 'cidade'})</span>}
                </h4>
                <PlaceSearch placeholder="Procurar país, estado ou cidade" inside="BR" onPick={pickHere} testId="map-place" />
                <div className="map-chips">
                  {PRESETS.map(([id, label]) => (
                    <button key={id} className={`chip-btn ${(c.focus ?? c.place) === id ? 'on' : ''}`} onClick={() => pickHere(placeById(id)!)}>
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
                  {SHOWS.filter((x) => (parts || !x.parts) && (x.id !== 'marcados' || solid || !c.edge)).map((x) => (
                    <button key={x.id} className={`chip-btn ${showOf(c) === x.id ? 'on' : ''}`} title={x.title} onClick={() => showAs(x.id)} data-testid={`map-show-${x.id}`}>
                      {x.label(parts)}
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
                <ColorField title="Cor deste lugar" value={m.color ?? (c.edge ? undefined : c.color) ?? '#60a5fa'} onCommit={(v) => edit(m.place, { color: v })} />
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
            {c.marked.length > 0 && (
              <label className="map-check">
                <input type="checkbox" checked={c.tags} onChange={(e) => change({ tags: e.target.checked })} data-testid="map-tags" />
                Nome no que está marcado
              </label>
            )}
            {!!parts && (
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
                  <input type="range" min={0.3} max={3} step={0.05} value={c.size} onChange={(e) => reframe({ size: Number(e.target.value), x: c.x, y: c.y })} data-testid="map-size" />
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
              </>
            )}
          </div>
        </div>
        <div className="map-foot">
          <span className="map-note" role="status" data-testid="map-note">
            {note}
          </span>
          {fresh && <MapSave inline clear={!c.background || !MAP_LOOKS.find((l) => l.id === c.look)!.sea} get={() => ({ project: applyOps({ ...createProject(), settings: { ...settings } }, [opFor(c)!]).project, id: 'mapa', name: fileName(c, parts) })} />}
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
