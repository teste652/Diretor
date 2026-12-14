// Galeria de fundos prontos: abre pelo botão Fundo da linha do tempo. Cores lisas, degradês, grids (quadriculado
// sobre fundo colorido) e fundos que se mexem. Cada quadrinho é desenhado pelo mesmo renderFrame da prévia e da
// exportação, a partir da mesma operação addBackground que vai para o projeto. Um clique põe o fundo na agulha (até o
// fim do vídeo, atrás de tudo) e escolhe ele; com um fundo escolhido, o clique troca esse fundo (mesmo lugar e tempo).

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BACKGROUND_GROUPS, BACKGROUNDS, type BackgroundGroup, backgroundOps, shapeMoves } from '../core/backgrounds';
import { type Clip, createProject, findClip, newId, type Project } from '../core/model';
import { applyOps, type Op } from '../core/operations';
import { renderFrame } from '../core/render';
import { round } from '../core/time';
import { playback, session } from './store';
import { run } from './ui';

let open = false;
const listeners = new Set<() => void>();
/** Aberta ou fechada (o botão Fundo abre e fecha; Esc ou um clique fora fecham). */
export const backgroundGallery = {
  get: () => open,
  set(v: boolean) {
    if (v === open) return;
    open = v;
    for (const fn of listeners) fn();
  },
  toggle: () => backgroundGallery.set(!open),
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** O fundo escolhido agora (uma forma atrás do vídeo), se houver: o clique na galeria troca ele em vez de pôr outro. */
function selectedBackground(): Extract<Clip, { kind: 'shape' }> | null {
  const id = session.selection.clipIds[0];
  const c = id ? findClip(session.view, id) : undefined;
  return c && c.kind === 'shape' && c.behind ? c : null;
}

/** Põe o fundo na agulha (ou troca o fundo escolhido) e escolhe ele. */
export function addBackgroundAtPlayhead(background: string): boolean {
  const label = BACKGROUNDS.find((b) => b.id === background)?.label ?? background;
  const cur = selectedBackground();
  if (cur) {
    const ops: Op[] = [
      { op: 'removeClip', clipId: cur.id },
      { op: 'addBackground', background, at: cur.start, duration: cur.duration, id: cur.id },
    ];
    const ok = run(ops, `Trocar fundo: ${label}`);
    if (ok) session.setSelection({ clipIds: [cur.id] });
    return ok;
  }
  const id = newId('shp');
  const ok = run([{ op: 'addBackground', background, at: round(playback.get().time), id }], `Fundo: ${label}`);
  if (ok) session.setSelection({ clipIds: [id] });
  return ok;
}

// ---------- prévias ----------

const DEMO_W = 1280;
const DEMO_H = 720;
const demos = new Map<string, Project | null>();
function demoOf(id: string): Project | null {
  if (!demos.has(id)) {
    let p: Project | null = null;
    try {
      const base = createProject();
      base.settings = { width: DEMO_W, height: DEMO_H, fps: 30 };
      p = applyOps(base, backgroundOps(base, { background: id, at: 0, duration: 600, id: 'bg' })).project;
    } catch {
      p = null;
    }
    demos.set(id, p);
  }
  return demos.get(id)!;
}
const MOVES = new Set(BACKGROUNDS.filter((b) => shapeMoves({ type: 'rect', width: 1, height: 1, radius: 0, color: '#000', ...b.shape(b.colors, 1) })).map((b) => b.id));

type PopProps = { anchor: React.RefObject<HTMLElement | null> };

export function BackgroundGallery(props: PopProps) {
  const isOpen = useSyncExternalStore(backgroundGallery.subscribe, backgroundGallery.get);
  if (!isOpen) return null;
  return <BackgroundPop {...props} />;
}

let lastTab: BackgroundGroup = 'cores';

function BackgroundPop({ anchor }: PopProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const [tab, setTab] = useState<BackgroundGroup>(lastTab);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  const replacing = !!selectedBackground();
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const w = box.current?.offsetWidth ?? 640;
      if (!a) return;
      setPos({ left: Math.max(8, Math.min(a.left, window.innerWidth - w - 8)), bottom: window.innerHeight - a.top + 6 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || anchor.current?.contains(t)) return;
      backgroundGallery.set(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        backgroundGallery.set(false);
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [anchor]);
  // Os quadrinhos: os parados são desenhados uma vez (no tempo 0); os que se mexem, pelo relógio. O tempo nunca fica
  // antes do 0: o carimbo do quadro (rAF) pode vir de antes de a galeria abrir, e no tempo negativo o fundo ainda não
  // começou (o quadrinho saía preto e, parado, ficava preto).
  const drawn = useRef(new WeakMap<HTMLCanvasElement, number>());
  const t0 = useRef(performance.now());
  const paint = (now: number, moving: boolean) => {
    for (const [id, cv] of canvases.current) {
      const moves = MOVES.has(id);
      const dpr = window.devicePixelRatio || 1;
      const W = Math.round((cv.clientWidth || 110) * dpr);
      const H = Math.round((W * DEMO_H) / DEMO_W);
      if (!(moves && moving) && drawn.current.get(cv) === W) continue;
      const p = demoOf(id);
      const ctx = cv.getContext('2d');
      if (!p || !ctx) continue;
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const t = moves ? (Math.max(0, now - t0.current) / 1000) % 600 : 0;
      renderFrame(ctx, p, t, { getVideoFrame: () => null, scale: W / DEMO_W, offset: { x: 0, y: 0 } });
      drawn.current.set(cv, W);
    }
  };
  // Ao abrir e ao trocar de aba: tudo desenhado antes de a tela aparecer (nada de quadrinho vazio no primeiro quadro).
  useLayoutEffect(() => paint(performance.now(), false), [tab]);
  // Um relógio só, a 20 quadros por segundo: os que se mexem andam; um parado só volta a ser desenhado se mudar de tamanho.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 50) return;
      last = now;
      paint(now, true);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const list = BACKGROUNDS.filter((b) => b.group === tab);
  const pick = (id: string) => {
    backgroundGallery.set(false);
    addBackgroundAtPlayhead(id);
  };
  return (
    <div className="title-pop bg-pop" ref={box} style={pos ? { left: pos.left, bottom: pos.bottom } : { visibility: 'hidden' }} data-testid="background-gallery">
      <div className="anim-tabs">
        {BACKGROUND_GROUPS.map((g) => (
          <button
            key={g.id}
            className={`chip-btn ${tab === g.id ? 'on' : ''}`}
            onClick={() => {
              lastTab = g.id;
              setTab(g.id);
            }}
            data-testid={`bg-tab-${g.id}`}
          >
            {g.label}
          </button>
        ))}
        <span className="hint">{replacing ? 'Troca o fundo escolhido.' : 'Entra na agulha, atrás de tudo, até o fim do vídeo.'}</span>
      </div>
      <div className="anim-grid bg-grid">
        {list.map((b) => (
          <button key={b.id} className="anim-tile" title={b.label} onClick={() => pick(b.id)} data-testid={`bg-${b.id}`}>
            <canvas
              ref={(el) => {
                if (el) canvases.current.set(b.id, el);
                else canvases.current.delete(b.id);
              }}
            />
            <span>{b.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
