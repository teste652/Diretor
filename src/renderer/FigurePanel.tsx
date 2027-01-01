// Personagens de recorte de papel: os quadrinhos de Adicionar › Personagens e a seção do personagem escolhido nas
// Propriedades (os movimentos prontos com força e ritmo, as cores e a lista das partes).

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type FigureDef, FIGURES, figureDef, figureTints, TINT_LABEL } from '../core/figures';
import { FOLLOW_MAX, type FollowSpec, figureInfo, jointsOf, MOVE_LABEL, type MoveId } from '../core/figureInfo';
import { bentAlike, touchOf } from '../core/follow';
import { type MoveRun, movesFor, runsOf, SHORT_MOVES } from '../core/figureMoves';
import { type Clip, createProject, newId, type Project, type ShapeClip } from '../core/model';
import { applyOps, type Op } from '../core/operations';
import { renderFrame } from '../core/render';
import { round } from '../core/time';
import { breaths } from './breaths';
import { playback, session } from './store';
import { ColorField, NumberField, run, showToast } from './ui';

// ---------- quadrinhos ----------

const [W, H] = [1920, 1080];
/** Quanto a figura anda no quadrinho, com o mouse em cima. */
const LOOP = 6;
/** O tamanho em que cada uma enche o quadrinho. */
const FIT: Record<string, [scale: number, y: number]> = { homem: [0.95, 480], ovelha: [3, 470], ovelha2: [3, 470], ovelhaDeitada: [3, 420], arvore: [1, 440], mato: [5, 400], nuvem: [4, 0], pedra: [6, 300] };
const demos = new Map<string, Project | null>();
function demoOf(def: FigureDef): Project | null {
  if (!demos.has(def.id)) {
    let p: Project | null = null;
    try {
      const base = createProject();
      base.settings = { width: W, height: H, fps: 30 };
      const [scale, y] = FIT[def.id] ?? [1, 0];
      const ops: Op[] = [{ op: 'addBackground', background: 'cor-preto', at: 0, duration: LOOP, id: 'fundo', colors: [def.id === 'papel' ? '#d9a066' : '#bfe5f5'] }];
      ops.push({ op: 'addFigure', figure: def.id, id: 'demo', at: 0, duration: LOOP, ...(def.id === 'papel' || def.id === 'campo' ? {} : { scale, x: def.id === 'arvore' ? 60 : 0, y }) });
      if (def.id === 'papel') ops.push({ op: 'updateClip', clipId: 'demo', set: { shape: { pattern: { size: 12, width: 45 } } } });
      p = applyOps(base, ops).project;
      if (def.move) p = applyOps(p, [{ op: 'moveFigure', clipId: 'demo', move: def.move, ...(def.move === 'passear' ? { force: 3, speed: 3 } : {}) }]).project;
    } catch {
      p = null;
    }
    demos.set(def.id, p);
  }
  return demos.get(def.id)!;
}

/** Põe a figura na agulha, já com o movimento dela, e escolhe ela. */
export function addFigureAtPlayhead(def: FigureDef): boolean {
  const id = newId(def.id === 'papel' ? 'shp' : 'fig');
  const ok = run([{ op: 'addFigure', figure: def.id, id, at: round(playback.get().time) }, ...(def.move ? [{ op: 'moveFigure', clipId: id, move: def.move } as Op] : [])], def.label);
  if (ok) session.setSelection({ clipIds: [id] });
  return ok;
}

export function FigureTiles({ onDone }: { onDone: () => void }) {
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const [over, setOver] = useState<string | null>(null);
  const paint = (id: string, t: number) => {
    const cv = canvases.current.get(id);
    const p = demoOf(figureDef(id)!);
    const ctx = cv?.getContext('2d');
    if (!cv || !p || !ctx) return;
    const cw = Math.round((cv.clientWidth || 110) * (window.devicePixelRatio || 1));
    const ch = Math.round((cw * H) / W);
    if (cv.width !== cw) cv.width = cw;
    if (cv.height !== ch) cv.height = ch;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    renderFrame(ctx, p, t, { getVideoFrame: () => null, scale: cw / W, offset: { x: 0, y: 0 } });
  };
  useLayoutEffect(() => {
    for (const f of FIGURES) paint(f.id, 0);
  }, []);
  // Só a que está embaixo do mouse se mexe.
  useEffect(() => {
    if (!over) return;
    const t0 = performance.now();
    const timer = setInterval(() => paint(over, ((performance.now() - t0) / 1000) % LOOP), 50);
    return () => {
      clearInterval(timer);
      paint(over, 0);
    };
  }, [over]);
  const tiles = (kind: FigureDef['kind']) => (
    <div className="anim-grid">
      {FIGURES.filter((f) => f.kind === kind).map((f) => (
        <button
          key={f.id}
          className="anim-tile"
          title={f.move ? `${f.label}: já entra com o movimento "${MOVE_LABEL[f.move]}"` : f.label}
          onPointerEnter={() => setOver(f.id)}
          onPointerLeave={() => setOver(null)}
          onClick={() => {
            if (addFigureAtPlayhead(f)) onDone();
          }}
          data-testid={`figure-${f.id}`}
        >
          <canvas
            ref={(el) => {
              if (el) canvases.current.set(f.id, el);
              else canvases.current.delete(f.id);
            }}
          />
          <span>{f.label}</span>
        </button>
      ))}
    </div>
  );
  return (
    <div className="add-tiles" data-testid="figure-gallery">
      <p className="hint figure-kind">Personagens</p>
      {tiles('personagens')}
      <p className="hint figure-kind">Cenário</p>
      {tiles('cenario')}
    </div>
  );
}

// ---------- propriedades ----------

export function FigureSection({ root, clip, time }: { root: ShapeClip; clip: Clip; time: number }) {
  const p = session.view;
  const info = figureInfo(root)!;
  const runs = runsOf(p, root);
  const tints = figureTints(info.id);
  const joints = jointsOf(p, root);
  const local = Math.min(root.duration, Math.max(0, time - root.start));
  const add = (move: MoveId) => {
    const short = SHORT_MOVES[move];
    // O gesto curto entra na agulha; perto do fim, ele recua para caber.
    const from = short ? round(Math.max(0, Math.min(local, root.duration - short))) : 0;
    const same = short ? undefined : runs.find((r) => r.move === move);
    run([{ op: 'moveFigure', clipId: root.id, move, ...(same ? { tag: same.tag } : {}), from, to: short ? Math.min(root.duration, round(from + short)) : root.duration }], MOVE_LABEL[move]);
  };
  return (
    <div className="section" data-testid="figure-section">
      <h4 title="Cada movimento vira pontos de animação comuns nas juntas: dá para ver e mudar cada gesto">Movimentos</h4>
      <div className="row wrap figure-moves">
        {movesFor(p, root).map((m) => (
          <button key={m} className={`chip-btn ${runs.some((r) => r.move === m) ? 'on' : ''}`} title={SHORT_MOVES[m] ? 'Entra na agulha' : 'Vale a figura inteira'} onClick={() => add(m)} data-testid={`move-${m}`}>
            {MOVE_LABEL[m]}
          </button>
        ))}
      </div>
      {runs.map((r) => (
        <RunCard key={r.tag} root={root} run={r} />
      ))}
      {joints.length > 0 && <p className="hint">Com o vídeo parado, arraste as bolinhas na prévia para mudar a pose neste instante.</p>}
      {Object.keys(tints).length > 0 && (
        <>
          <h4>Cores</h4>
          <div className="figure-colors">
            {Object.entries(tints).map(([t, was]) => (
              <label key={t} title={info.colors?.[t] ? 'Dois cliques no nome: a cor de fábrica' : undefined} data-testid={`tint-${t}`}>
                <ColorField value={info.colors?.[t] ?? was} onCommit={(v) => run([{ op: 'paintFigure', clipId: root.id, colors: { [t]: v.slice(0, 7) } }], `Cor: ${TINT_LABEL[t] ?? t}`)} />
                <span onDoubleClick={() => run([{ op: 'paintFigure', clipId: root.id, colors: { [t]: was } }], 'Cor de fábrica')}>{TINT_LABEL[t] ?? t}</span>
              </label>
            ))}
          </div>
        </>
      )}
      {joints.length > 0 && (
        <details className="chat-layers">
          <summary>Partes ({joints.length})</summary>
          <div className="group-members">
            {clip.id !== root.id && (
              <button className="btn small" onClick={() => session.setSelection({ clipIds: [root.id] })}>
                ↑ {root.name}
              </button>
            )}
            {joints.map((j) => (
              <button key={j.id} className={`btn small ${j.id === clip.id ? 'on' : ''}`} title="Escolher só esta parte: o giro e os pontos dela" onClick={() => session.setSelection({ clipIds: [j.id] })}>
                {j.name}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/** A roupa que dobra com o braço: com que parte este pedaço anda junto, quanto e até onde. */
export function BendCard({ root, clip: c }: { root: ShapeClip; clip: ShapeClip }) {
  const joints = jointsOf(session.view, root);
  const list = c.shape.follow ?? [];
  const alike = bentAlike(session.view, root, c);
  const set = (follow: FollowSpec[], label: string) => run(alike.map((q): Op => ({ op: 'updateClip', clipId: q.id, set: { shape: { follow: follow.length ? follow : null } } })), label);
  const change = (i: number, more: Partial<FollowSpec>, label: string) => set(list.map((f, j) => (j === i ? { ...f, ...more } : f)), label);
  const free = joints.filter((j) => !list.some((f) => f.role === j.group!.joint!.role));
  return (
    <div className="section" data-testid="bend-card">
      <h4 title="O pedaço dobra junto quando a parte se mexe, em qualquer pose, sem pontos de animação">Dobra junto com</h4>
      {list.map((f, i) => {
        const j = joints.find((q) => q.group!.joint!.role === f.role);
        return (
          <div key={f.role} className="figure-run">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>{j?.name ?? f.role}</strong>
              <button className="btn small" onClick={() => set(list.filter((_, n) => n !== i), 'Não dobrar junto')} data-testid={`bend-off-${f.role}`}>
                Tirar
              </button>
            </div>
            {j && (
              <div className="figure-nums">
                <label title="Quanto acompanha (100 = anda inteiro com a parte, onde os dois se tocam)">
                  Quanto %
                  <NumberField value={(f.amount ?? 1) * 100} min={5} max={200} step={5} digits={0} onCommit={(v) => change(i, { amount: v / 100 }, 'Quanto dobra junto')} testId={`bend-amount-${f.role}`} />
                </label>
                <label title="Até onde a dobra chega (px em volta do ponto em que se tocam)">
                  Até onde
                  <NumberField value={touchOf(f, j).reach} min={1} max={20_000} step={10} digits={0} onCommit={(v) => change(i, { reach: v }, 'Até onde dobra')} testId={`bend-reach-${f.role}`} />
                </label>
              </div>
            )}
          </div>
        );
      })}
      {list.length < FOLLOW_MAX && free.length > 0 && (
        <select className="input" value="" onChange={(e) => e.target.value && set([...list, { role: e.target.value }], 'Dobrar junto')} data-testid="bend-add">
          <option value="">{list.length ? 'E também com...' : 'Nada (fica parado com a parte dele)'}</option>
          {free.map((j) => (
            <option key={j.id} value={j.group!.joint!.role}>
              {j.name}
            </option>
          ))}
        </select>
      )}
      {list.length > 0 && <p className="hint">{alike.length > 1 ? `Vale para os ${alike.length} pedaços do mesmo pano. ` : ''}O anel na prévia mostra onde os dois se tocam: arraste o meio dele para mudar.</p>}
    </div>
  );
}

function RunCard({ root, run: r }: { root: ShapeClip; run: MoveRun }) {
  const [busy, setBusy] = useState(false);
  const redo = (set: Partial<Extract<Op, { op: 'moveFigure' }>>, label: string) => run([{ op: 'moveFigure', clipId: root.id, move: r.move, tag: r.tag, from: r.from, to: r.to, ...set }], label);
  const name = r.tag.replace(r.move, MOVE_LABEL[r.move]);
  const follow = async () => {
    if (r.speech) return redo({ speech: null }, 'Falar sem seguir a voz');
    setBusy(true);
    const all = await breaths.spoken(session.view);
    setBusy(false);
    const end = root.start + root.duration;
    const speech = all.filter(([a, b]) => b > root.start && a < end).map(([a, b]): [number, number] => [round(Math.max(0, a - root.start)), round(Math.min(end, b) - root.start)]);
    if (!speech.length) return showToast('Não achei fala em cima deste personagem. Ponha a gravação da voz na linha do tempo, no mesmo trecho.', true);
    redo({ speech }, 'Seguir a voz');
  };
  return (
    <div className="figure-run" data-testid={`run-${r.tag}`}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>{name}</strong>
        <button className="btn small" title="Tira este movimento" onClick={() => run([{ op: 'moveFigure', clipId: root.id, move: null, tag: r.tag }], `Tirar ${name}`)} data-testid={`run-off-${r.tag}`}>
          Tirar
        </button>
      </div>
      <div className="figure-nums">
        <label title="Começo do movimento (s, desde o começo do personagem)">
          De
          <NumberField value={r.from} min={0} max={Math.max(0, r.to - 0.5)} step={0.1} onCommit={(from) => redo({ from }, name)} />
        </label>
        <label title="Fim do movimento (s)">
          Até
          <NumberField value={r.to} min={r.from + 0.5} max={root.duration} step={0.1} onCommit={(to) => redo({ to }, name)} />
        </label>
        <label title="O tamanho dos gestos (100 = de fábrica)">
          Força %
          <NumberField value={r.force * 100} min={10} max={300} step={10} digits={0} onCommit={(v) => redo({ force: v / 100 }, 'Força do movimento')} testId={`run-force-${r.tag}`} />
        </label>
        <label title="Mais rápido ou mais devagar (100 = de fábrica)">
          Ritmo %
          <NumberField value={r.speed * 100} min={30} max={300} step={10} digits={0} onCommit={(v) => redo({ speed: v / 100 }, 'Ritmo do movimento')} />
        </label>
      </div>
      <div className="row wrap">
        <button className="btn small" title="Sorteia outros gestos, no mesmo estilo" onClick={() => redo({ seed: 1 + Math.floor(Math.random() * 99_999) }, 'Outros gestos')}>
          Outros gestos
        </button>
        {r.move === 'falar' && (
          <button className={`btn small ${r.speech ? 'on' : ''}`} disabled={busy} title="Os gestos ficam só onde há fala na gravação; na pausa, ele para" onClick={() => void follow()} data-testid="follow-voice">
            {busy ? 'Ouvindo...' : 'Seguir a voz'}
          </button>
        )}
      </div>
    </div>
  );
}
