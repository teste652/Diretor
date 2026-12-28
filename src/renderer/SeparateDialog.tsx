// A janela do Separar do fundo: a foto grande com o recorte por cima, os cliques e o pincel onde a IA errou, e a borda.
// Cada mudança refaz o recorte ali mesmo; a linha do tempo só muda no "Separar".

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { groupOf } from '../core/attach';
import { findClip, type ImageClip } from '../core/model';
import { behindText, cutSource, DEPTH_MAX, type SeparateLayers } from '../core/separate';
import { SEPARATE_DEFAULT, SEPARATE_LIMITS, SEPARATE_WHATS, type SeparateSpec, type SeparateStroke } from '../core/separateSpec';
import type { SeparateEvent, SeparateFiles } from '../main/separate';
import { askSeparate, placeSeparated, redoCuts } from './separate';
import { Slider } from './ShinePanel';
import { session } from './store';
import { Icon, run, TextField } from './ui';
import { mediaUrl } from './video';
import './separate.css';

let openFor: string | null = null;
const listeners = new Set<() => void>();
export const separateDialog = {
  get: () => openFor,
  subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  set(clipId: string | null) {
    openFor = clipId;
    for (const fn of listeners) fn();
  },
};

type Tool = 'click' | 'brush';
type View = 'cut' | 'back' | 'photo';
type State = { phase: 'download'; got: number; total: number } | { phase: 'run' } | { phase: 'error'; message: string } | { phase: 'ready' };
const FOUND = { sky: 'Achei o céu e separei o resto.', object: 'Achei o objeto principal.', click: 'Separei o que você clicou.' } as const;
const mb = (v: number) => Math.round(v / 1e6);

export function SeparateDialog() {
  const id = useSyncExternalStore(separateDialog.subscribe, separateDialog.get);
  const clip = id ? findClip(session.view, id) : undefined;
  return clip?.kind === 'image' ? <Dialog key={clip.id} clip={clip} /> : null;
}

function Dialog({ clip }: { clip: ImageClip }) {
  const src = cutSource(session.view, clip)!;
  const cut = session.view.media.find((m) => m.id === clip.mediaId)?.cut;
  const [spec, setSpec] = useState<SeparateSpec>(cut?.spec ?? SEPARATE_DEFAULT);
  const [files, setFiles] = useState<SeparateFiles | null>(null);
  const [state, setState] = useState<State>({ phase: 'run' });
  const [view, setView] = useState<View>('cut');
  const [tool, setTool] = useState<Tool>('click');
  const [object, setObject] = useState(true);
  const [size, setSize] = useState(4);
  const [layers, setLayers] = useState<SeparateLayers>('both');
  const [text, setText] = useState('');
  const [depth, setDepth] = useState(0);
  const [again, setAgain] = useState(0);
  const [saving, setSaving] = useState(false);
  const [stroke, setStroke] = useState<SeparateStroke | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLDivElement>(null);
  const close = () => {
    void window.diretor?.separateCancel();
    separateDialog.set(null);
  };

  useEffect(() => {
    card.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  // Um arraste de vários ajustes vira um recorte só; o mais novo cancela o que estava rodando.
  useEffect(() => {
    let live = true;
    setState({ phase: 'run' });
    const wait = setTimeout(async () => {
      const r = await askSeparate(src.path, spec, (e: SeparateEvent) => live && setState(e.phase === 'download' ? e : { phase: 'run' }));
      if (!live || 'cancelled' in r) return;
      if ('error' in r) return setState({ phase: 'error', message: r.error });
      setFiles(r);
      setState({ phase: 'ready' });
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [spec, again, src.path]);

  const change = (s: Partial<SeparateSpec>) => setSpec((was) => ({ ...was, ...s }));
  const at = (e: React.PointerEvent): [number, number] => {
    const r = photo.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const [x, y] = at(e);
    if (tool === 'click') {
      const points = spec.what === 'click' ? spec.points : [];
      if (points.length < SEPARATE_LIMITS.points) change({ what: 'click', points: [...points, [x, y, object]] });
      return;
    }
    if (spec.strokes.length >= SEPARATE_LIMITS.strokes) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setStroke({ object, size: size / 100, points: [[x, y]] });
  };
  const move = (e: React.PointerEvent) => {
    if (!stroke) return;
    const q = at(e);
    const last = stroke.points[stroke.points.length - 1];
    if (stroke.points.length < SEPARATE_LIMITS.strokePoints && Math.hypot(q[0] - last[0], q[1] - last[1]) > stroke.size / 4) setStroke({ ...stroke, points: [...stroke.points, q] });
  };
  const up = () => {
    if (stroke) change({ strokes: [...spec.strokes, stroke] });
    setStroke(null);
  };
  const marks = spec.what === 'click' ? spec.points : [];
  const undo = () => (tool === 'brush' && spec.strokes.length ? change({ strokes: spec.strokes.slice(0, -1) }) : marks.length > 1 ? change({ points: marks.slice(0, -1) }) : marks.length ? change({ what: 'auto', points: [] }) : change({ strokes: spec.strokes.slice(0, -1) }));
  const ratio = src.width / src.height;
  const busy = state.phase === 'run' || state.phase === 'download';

  const save = async () => {
    if (!files || busy) return;
    const now = findClip(session.view, clip.id);
    if (now?.kind !== 'image') return close();
    setSaving(true);
    const ok = await placeSeparated(now, src, spec, files, cut ? {} : { layers, ...(layers === 'both' && text.trim() ? { text: text.trim() } : {}), ...(layers === 'both' && depth ? { depth } : {}) });
    setSaving(false);
    if (ok) separateDialog.set(null);
  };
  const toggle = (id: string, label: string, help: string, on: boolean, onPick: (on: boolean) => void) => (
    <button className={`btn small ${on ? 'on' : ''}`} aria-pressed={on} title={help} onClick={() => onPick(!on)} data-testid={`separate-${id}`}>
      {label}
    </button>
  );
  const strokes = stroke ? [...spec.strokes, stroke] : spec.strokes;

  return (
    <div className="modal-bg" onKeyDown={(e) => e.stopPropagation()} data-testid="separate-dialog">
      <div className="sep-card" role="dialog" aria-label="Separar do fundo" tabIndex={-1} ref={card}>
        <div className="sep-head">
          <h3>Separar do fundo</h3>
          <button className="btn icon" aria-label="Fechar" onClick={close} data-testid="separate-close">
            ✕
          </button>
        </div>
        <div className="sep-body">
          <div className="sep-stage">
            <div className="seg" role="radiogroup" aria-label="O que ver">
              {([['cut', 'Recorte'], ['back', 'Fundo'], ['photo', 'Foto']] as const).map(([v, label]) => (
                <button key={v} className={view === v ? 'on' : ''} role="radio" aria-checked={view === v} onClick={() => setView(v)} data-testid={`separate-view-${v}`}>
                  {label}
                </button>
              ))}
            </div>
            <div className="sep-room">
              <div className={`sep-photo ${view}`} style={{ aspectRatio: String(ratio), '--ratio': ratio } as React.CSSProperties} ref={photo} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} data-testid="separate-photo">
                {(view === 'photo' || !files || (view === 'back' && !files.back)) && <img src={mediaUrl(src.path)} alt="" draggable={false} />}
                {view === 'cut' && files && <img className="ghost" src={mediaUrl(src.path)} alt="" draggable={false} />}
                {view === 'cut' && files && <img src={mediaUrl(files.object)} alt="" draggable={false} data-testid="separate-object" />}
                {view === 'back' && files?.back && <img src={mediaUrl(files.back)} alt="" draggable={false} data-testid="separate-back" />}
                <svg viewBox={`0 0 100 ${100 / ratio}`} aria-hidden="true">
                  {tool === 'brush' && strokes.map((s, i) => <polyline key={i} className={s.object ? 'object' : 'back'} strokeWidth={s.size * 200} points={(s.points.length > 1 ? s.points : [s.points[0], s.points[0]]).map(([x, y]) => `${x * 100},${(y * 100) / ratio}`).join(' ')} />)}
                  {marks.map(([x, y, on], i) => <circle key={i} className={on ? 'object' : 'back'} cx={x * 100} cy={(y * 100) / ratio} r="1.2" />)}
                </svg>
                {busy && (
                  <div className="sep-busy" data-testid="separate-busy">
                    {state.phase === 'download' ? `Baixando a IA (só na primeira vez): ${mb(state.got)} de ${mb(state.total)} MB` : 'Separando...'}
                  </div>
                )}
              </div>
            </div>
            <p className={`hint ${state.phase === 'error' ? 'bad' : ''}`} data-testid="separate-note">
              {state.phase === 'error' ? state.message : state.phase === 'ready' && files ? FOUND[files.found] : ' '}
              {state.phase === 'error' && (
                <button className="btn small" onClick={() => setAgain(again + 1)}>
                  Tentar de novo
                </button>
              )}
            </p>
          </div>
          <div className="sep-side">
            <div className="section">
              <h4>O que separar</h4>
              <div className="sep-row">
                {SEPARATE_WHATS.filter((w) => w.id !== 'click').map((w) => (
                  <button key={w.id} className={`btn small ${spec.what === w.id ? 'on' : ''}`} aria-pressed={spec.what === w.id} onClick={() => change({ what: w.id, points: [] })} data-testid={`separate-what-${w.id}`}>
                    {w.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="section">
              <h4 title="Clique: a IA acha o que está debaixo dele. Pincel: vale exatamente o que você pintar.">Escolher na foto</h4>
              <div className="sep-row">
                <div className="seg" role="radiogroup" aria-label="Ferramenta">
                  <button className={tool === 'click' ? 'on' : ''} role="radio" aria-checked={tool === 'click'} onClick={() => setTool('click')} data-testid="separate-tool-click">
                    Clique
                  </button>
                  <button className={tool === 'brush' ? 'on' : ''} role="radio" aria-checked={tool === 'brush'} onClick={() => setTool('brush')} data-testid="separate-tool-brush">
                    Pincel
                  </button>
                </div>
                <div className="seg" role="radiogroup" aria-label="Ali é">
                  <button className={object ? 'on' : ''} role="radio" aria-checked={object} onClick={() => setObject(true)} data-testid="separate-is-object">
                    É objeto
                  </button>
                  <button className={object ? '' : 'on'} role="radio" aria-checked={!object} onClick={() => setObject(false)} data-testid="separate-is-back">
                    É fundo
                  </button>
                </div>
              </div>
              {tool === 'brush' && <Slider label="Tamanho" help="Do pincel." value={size} min={0.5} max={20} step={0.5} unit="%" onCommit={setSize} testId="separate-brush" />}
              {marks.length + spec.strokes.length > 0 && (
                <div className="sep-row">
                  <button className="btn small" onClick={undo} data-testid="separate-undo">
                    {Icon.undo} Tirar o último
                  </button>
                  <button className="btn small" onClick={() => change({ strokes: [], ...(marks.length ? { what: 'auto' as const, points: [] } : {}) })} data-testid="separate-clear">
                    Limpar
                  </button>
                </div>
              )}
            </div>
            <div className="section">
              <h4>Borda</h4>
              <Slider label="Suavidade" help="Amacia a borda." value={spec.soft} min={SEPARATE_LIMITS.soft[0]} max={SEPARATE_LIMITS.soft[1]} step={0.5} unit="px" onCommit={(soft) => change({ soft })} testId="separate-soft" />
              <Slider label="Encolher ou crescer" help="Para a esquerda come a borda; para a direita, pega um pouco do fundo." value={spec.grow} min={SEPARATE_LIMITS.grow[0]} max={SEPARATE_LIMITS.grow[1]} step={0.5} unit="px" onCommit={(grow) => change({ grow })} testId="separate-grow" />
              <div className="sep-row">
                {toggle('clean', 'Tirar franja', 'Tira a cor do fundo que ficou na borda.', spec.clean, (clean) => change({ clean }))}
                {toggle('holes', 'Abrir os vãos', 'Mostra o que está atrás por entre os ferros de uma torre ou de uma grade.', spec.holes, (holes) => change({ holes }))}
              </div>
            </div>
            <div className="section">
              <h4>Resultado</h4>
              {!cut && (
                <div className="sep-row">
                  <button className={`btn small ${layers === 'both' ? 'on' : ''}`} aria-pressed={layers === 'both'} onClick={() => setLayers('both')} data-testid="separate-both">
                    Objeto e fundo
                  </button>
                  <button className={`btn small ${layers === 'object' ? 'on' : ''}`} aria-pressed={layers === 'object'} onClick={() => setLayers('object')} data-testid="separate-only">
                    Só o objeto
                  </button>
                </div>
              )}
              {layers === 'both' && (
                <>
                  <div className="sep-row">{toggle('fill', 'Completar o fundo', 'Enche o lugar do objeto com as cores em volta, para ele poder andar.', spec.fill, (fill) => change({ fill }))}</div>
                  {!cut && (
                    <>
                      <div className="field">
                        <label title="Um título que passa por trás do objeto. Dá para mudar depois.">Texto atrás</label>
                        <TextField value={text} onCommit={setText} testId="separate-text" />
                      </div>
                      <Slider label="Profundidade" help="Quanto o objeto anda mais que o fundo. Com a foto parada, ele vem devagar para a frente." value={depth} min={0} max={DEPTH_MAX} unit="%" onCommit={setDepth} testId="separate-depth" />
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
        <div className="sep-foot">
          <button className="btn" onClick={close}>
            Cancelar
          </button>
          <button className="btn primary" disabled={!files || state.phase !== 'ready' || saving} onClick={() => void save()} data-testid="separate-save">
            {cut ? 'Salvar o recorte' : 'Separar'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Nas Propriedades de uma imagem: separar, acertar o recorte de novo e pôr um texto atrás do objeto. */
export function SeparateSection({ clip }: { clip: ImageClip }) {
  const p = session.view;
  const media = p.media.find((m) => m.id === clip.mediaId);
  const src = cutSource(p, clip);
  if (!media?.still || !src) return null;
  const cut = media.cut;
  // O objeto do mesmo recorte (esta camada ou a que está por cima dela), se as duas metades estão na linha do tempo.
  const half = (part: 'object' | 'back') => p.clips.find((c): c is ImageClip => c.kind === 'image' && c.start < clip.start + clip.duration && clip.start < c.start + c.duration && groupOf(p, c)?.id === groupOf(p, clip)?.id && p.media.some((m) => m.id === c.mediaId && m.cut?.id === cut!.id && m.cut.part === part));
  const front = cut && half('back') ? half('object') : undefined;
  return (
    <>
      <div className="field" data-testid="separate-section">
        <label title="O objeto e o fundo da foto em duas camadas: dá para pôr um texto entre eles ou mover um só.">Separar do fundo</label>
        <div className="sep-row">
          <button className="btn small" onClick={() => separateDialog.set(clip.id)} data-testid="separate-open">
            {cut ? 'Ajustar' : 'Separar'}
          </button>
          {front && (
            <button className="btn small" title="Um título novo entre o objeto e o fundo" onClick={() => run(behindText(p, front, front.id, 'TEXTO'), 'Texto atrás do objeto')} data-testid="separate-behind">
              Texto atrás
            </button>
          )}
        </div>
      </div>
      {cut && cut.src !== src.path && (
        <div className="sep-row">
          <span className="hint">A foto mudou depois do recorte.</span>
          <button className="btn small" onClick={() => void redoCuts([src.id])} data-testid="separate-redo">
            Refazer
          </button>
        </div>
      )}
    </>
  );
}
