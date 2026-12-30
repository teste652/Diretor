// Formas prontas: as áreas Formas e setas, Desenhos, Peças de aplicativo e Vidro do botão Adicionar (AddPanel.tsx): formas, linhas e setas, desenhos e as peças de interface (src/core/kit.ts). Cada quadrinho é
// desenhado pelo mesmo renderFrame da prévia e da exportação, a partir da mesma operação addPiece que vai para o
// projeto. Um clique põe a peça na agulha, no meio do quadro, e escolhe ela.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PIECES, type PieceDef, type PieceGroup, pieceDef, pieceSize } from '../core/kit';
import { createProject, findClip, isLayer3DKind, newId, type Project } from '../core/model';
import { applyOps, type Op } from '../core/operations';
import { renderFrame } from '../core/render';
import { round } from '../core/time';
import { playback, session } from './store';
import { Icon, run } from './ui';
import { addDrawingFile } from './drawings';

/** As duas camadas escolhidas que a ligação une (null: não são duas). */
function pair(): [string, string] | null {
  const ids = session.selection.clipIds.filter((id) => {
    const c = findClip(session.view, id);
    return !!c && isLayer3DKind(c.kind);
  });
  return ids.length === 2 ? [ids[0], ids[1]] : null;
}

/** Põe a peça na agulha e escolhe ela. */
export function addPieceAtPlayhead(piece: string): boolean {
  const def = pieceDef(piece)!;
  const many = def.parts({ color: '#ffffff', text: '', text2: '' }).length > 1;
  const id = newId(def.group === 'pecas' || many ? 'grp' : 'shp');
  const between = def.link ? pair() : null;
  if (def.link && !between) return false;
  // O teclado acompanha o título escolhido, se ele é digitado (sem um escolhido, o que está sendo digitado na agulha).
  const chosen = def.typed && session.selection.clipIds.length === 1 ? findClip(session.view, session.selection.clipIds[0]) : undefined;
  const typed = chosen?.kind === 'title' && chosen.textFx?.in?.effect === 'typewriter' ? chosen : undefined;
  const ok = run([{ op: 'addPiece', piece, id, ...(between ? { between } : typed ? { from: typed.id } : { at: round(playback.get().time) }) }], def.label);
  if (ok) session.setSelection({ clipIds: [id] });
  return ok;
}

// ---------- prévias ----------

const W = 1920;
const H = 1080;
/** Quanto tempo a prévia de uma peça animada repete. */
const LOOP = 2.6;
const demos = new Map<string, Project | null>();
function demoOf(def: PieceDef): Project | null {
  if (!demos.has(def.id)) {
    let p: Project | null = null;
    try {
      const base = createProject();
      base.settings = { width: W, height: H, fps: 30 };
      const [w, h] = pieceSize(def);
      const scale = Math.min(4, (W * 0.78) / Math.max(1, w), (H * 0.78) / Math.max(1, h));
      const card = (id: string, x: number, y: number): Op[] => [
        { op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 60, shape: { type: 'rect', width: 460, height: 300, radius: 60, color: '#64748b' } } },
        { op: 'setProperty', clipId: id, prop: 'x', value: x },
        { op: 'setProperty', clipId: id, prop: 'y', value: y },
      ];
      const ops: Op[] = [
        // Atrás do vidro, um fundo cheio de linhas: é nele que se vê a borda entortar.
        def.group === 'vidro'
          ? { op: 'addBackground', background: 'listras', at: 0, duration: 60, id: 'fundo', colors: ['#7c3aed', '#f59e0b'] }
          : { op: 'addBackground', background: 'cor-preto', at: 0, duration: 60, id: 'fundo', colors: ['#2a3240'] },
        ...(def.group === 'vidro' ? [{ op: 'updateClip', clipId: 'fundo', set: { shape: { color2: '#db2777', angle: 0, pattern: { size: 300, width: 120 } } } } as Op] : []),
        ...(def.link ? [...card('a', -560, -230), ...card('b', 560, 230)] : []),
        ...(def.chat ? [{ op: 'addChat', id: 'demo', at: 0, duration: 60, sounds: false, scale: 0.95 } as Op] : [{ op: 'addPiece', piece: def.id, at: 0, duration: 60, id: 'demo', ...(def.link ? { between: ['a', 'b'] as [string, string] } : { scale, ...(def.typed ? { y: 0 } : {}) }) } as Op]),
        ...(def.link ? [{ op: 'updateClip', clipId: 'demo', set: { shape: { strokeWidth: 26 } } } as Op] : []),
      ];
      p = applyOps(base, ops).project;
    } catch {
      p = null;
    }
    demos.set(def.id, p);
  }
  return demos.get(def.id)!;
}
/** Parada, a conversa mostra as mensagens dela já na tela. */
const restOf = (id: string) => (pieceDef(id)?.chat ? 6 : LOOP);
/** As que se mexem: as com pontos de animação, texto que se escreve ou tracejado que anda. */
const MOVES = new Set(PIECES.filter((d) => d.parts({ color: '#ffffff', text: d.text ?? '', text2: '' }).some((q) => q.keys || q.extra?.textFx || q.shape?.dashMove)).map((d) => d.id));

/** Um desenho do computador (.svg), em camadas; com a marca, os contornos se desenham sozinhos. */
function ImportDrawing({ onDone }: { onDone: () => void }) {
  const [draw, setDraw] = useState(drawOn);
  return (
    <>
      <button
        className="chip-btn"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
        title="Logo, ícone ou ilustração em .svg: cada pedaço vira uma camada com a cor e o contorno dela"
        onClick={async () => {
          const paths = (await window.diretor?.openMediaDialog('drawing')) ?? [];
          if (paths.length) onDone();
          for (const path of paths) await addDrawingFile(path, draw ? { draw: 2 } : {});
        }}
        data-testid="shape-import"
      >
        {Icon.plus} Importar SVG
      </button>
      <label className="row" style={{ gap: 6, alignItems: 'center' }} title="Os contornos aparecem se desenhando, um depois do outro, em 2 segundos">
        <input
          type="checkbox"
          checked={draw}
          onChange={(e) => {
            drawOn = e.target.checked;
            setDraw(drawOn);
          }}
          data-testid="shape-import-draw"
        />
        Desenhar sozinho
      </label>
    </>
  );
}
let drawOn = false;

export function ShapeTiles({ group, onDone }: { group: PieceGroup; onDone: () => void }) {
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const canLink = !!pair();
  const drawn = useRef(new WeakMap<HTMLCanvasElement, number>());
  const t0 = useRef(performance.now());
  /** Os parados são desenhados uma vez, com a animação já no fim; os que se mexem, pelo relógio. */
  const paint = (now: number, moving: boolean) => {
    for (const [id, cv] of canvases.current) {
      const moves = MOVES.has(id);
      const cw = Math.round((cv.clientWidth || 110) * (window.devicePixelRatio || 1));
      if (!(moves && moving) && drawn.current.get(cv) === cw) continue;
      const p = demoOf(pieceDef(id)!);
      const ctx = cv.getContext('2d');
      if (!p || !ctx) continue;
      const ch = Math.round((cw * H) / W);
      if (cv.width !== cw) cv.width = cw;
      if (cv.height !== ch) cv.height = ch;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const t = moves && moving ? (Math.max(0, now - t0.current) / 1000) % LOOP : restOf(id);
      renderFrame(ctx, p, t, { getVideoFrame: () => null, scale: cw / W, offset: { x: 0, y: 0 } });
      drawn.current.set(cv, cw);
    }
  };
  useLayoutEffect(() => paint(performance.now(), false), [group]);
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
  return (
    <div className="add-tiles" data-testid="shape-gallery">
      {group === 'desenhos' && (
        <div className="anim-tabs">
          <ImportDrawing onDone={onDone} />
        </div>
      )}
      <div className="anim-grid">
        {PIECES.filter((d) => d.group === group).map((d) => (
          <button
            key={d.id}
            className="anim-tile"
            disabled={d.link && !canLink}
            title={d.link ? (canLink ? 'Uma linha que anda junto com as duas camadas escolhidas' : 'Escolha antes as 2 camadas (a segunda com Ctrl+clique)') : d.label}
            onClick={() => {
              if (addPieceAtPlayhead(d.id)) onDone();
            }}
            data-testid={`shape-${d.id}`}
          >
            <canvas
              ref={(el) => {
                if (el) canvases.current.set(d.id, el);
                else canvases.current.delete(d.id);
              }}
            />
            <span>{d.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
