// Painel da transição de uma emenda (tela Editar): escolher o tipo, a duração e a
// direção, ver os avisos de sobra e tirar. Tudo pela operação setTransition, então
// desfazer, rascunho do Claude e salvar funcionam igual às outras edições.
import type { CSSProperties } from 'react';
import { DIRECTIONS, TURNS, maxTransitionDuration, seamAfter, spanForClip, TRANSITION_GROUPS, TRANSITION_MIN, TRANSITIONS, type TransitionType, transitionDef, videoSeams } from '../core/transitions';
import type { Op } from '../core/operations';
import { fmtTime, playback, seamSelection, session, useSession } from './store';
import { NumberField, run, showToast } from './ui';
import { CutZoomSection } from './ZoomPanel';

const A = '#3b6e9c';
const B = '#d0904e';
/** Miniatura de cada transição (só CSS): o azul é a cena de antes, o laranja a de depois. */
const SWATCH: Record<TransitionType, CSSProperties> = {
  dissolve: { background: `linear-gradient(90deg, ${A}, ${B})` },
  fadeBlack: { background: `linear-gradient(90deg, ${A}, #000 50%, ${B})` },
  flashWhite: { background: `linear-gradient(90deg, ${A}, #fff 50%, ${B})` },
  push: { background: `linear-gradient(90deg, ${A} 50%, ${B} 50%)` },
  slide: { background: `linear-gradient(90deg, ${A} 50%, ${B} 50%)`, boxShadow: 'inset 6px 0 6px -4px rgba(0,0,0,0.6)' },
  wipe: { background: `linear-gradient(110deg, ${A} 42%, ${B} 58%)` },
  iris: { background: `radial-gradient(circle, ${B} 38%, ${A} 44%)` },
  zoom: { background: `radial-gradient(circle, ${A} 18%, ${B} 72%)` },
  whip: { background: `repeating-linear-gradient(90deg, ${A} 0 4px, ${B} 4px 9px)`, filter: 'blur(1px)' },
  blurDissolve: { background: `linear-gradient(90deg, ${A}, ${B})`, filter: 'blur(1.6px)' },
  zoomBlur: { background: `repeating-radial-gradient(circle, ${A} 0 3px, ${B} 3px 7px)`, filter: 'blur(0.8px)' },
  lightLeak: { background: `linear-gradient(90deg, ${A}, #ff9a3d 45%, #ffd27a 55%, ${B})` },
  filmBurn: { background: `radial-gradient(circle at 25% 50%, #fff7e0, #ff7a1a 35%, ${B} 75%)` },
  spin: { background: `conic-gradient(from 20deg, ${A}, ${B}, ${A}, ${B}, ${A})`, filter: 'blur(0.8px)' },
  speedRamp: { background: `repeating-linear-gradient(90deg, ${A} 0 2px, transparent 2px 5px), linear-gradient(90deg, ${A} 50%, ${B} 50%)` },
};

export function TransitionPanel({ aId }: { aId: string }) {
  const s = useSession();
  const view = s.view;
  const pair = seamAfter(view, aId);
  if (!pair) return null;
  const { a, b } = pair;
  const tr = a.transitionOut;
  const span = spanForClip(view, aId);
  const def = tr ? transitionDef(tr.type) : undefined;
  const max = maxTransitionDuration(a, b);
  const isDraft = s.draftInfo.clipIds.has(a.id);
  const set = (patch: { type: TransitionType | null; duration?: number; direction?: (typeof DIRECTIONS)[number]['id'] }, label: string) =>
    run([{ op: 'setTransition', clipId: a.id, ...patch }], label);
  const cut = b.start;
  const hold = span ? Math.max(span.holdA, span.holdB) : 0;
  const seamCount = videoSeams(view).length;
  return (
    <div data-testid="transition-panel">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>Transição</strong>
        {isDraft && <span className="badge">No rascunho</span>}
      </div>
      <p className="hint">
        Entre “{a.name}” e “{b.name}”, no corte em {fmtTime(cut, view.settings.fps)}. Metade acontece antes do corte e metade depois: o vídeo não muda de tamanho.
      </p>
      {max < TRANSITION_MIN && <p className="hint warn">Os dois pedaços desta emenda são curtos demais para uma transição.</p>}
      {TRANSITION_GROUPS.map((g) => (
        <div className="section" key={g.id}>
          <h4>{g.label}</h4>
          <div className="tr-grid">
            {TRANSITIONS.filter((d) => d.group === g.id).map((d) => (
              <button
                key={d.id}
                className={`tr-pick ${tr?.type === d.id ? 'on' : ''}`}
                title={`${d.label}: ${d.hint}.`}
                disabled={max < TRANSITION_MIN}
                onClick={() => (tr?.type === d.id ? undefined : set({ type: d.id }, `Transição ${d.label}`))}
                data-testid={`tr-${d.id}`}
              >
                <i style={SWATCH[d.id]} />
                <span>{d.label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {tr && def ? (
        <div className="section">
          <h4>{def.label}</h4>
          <div className="field">
            <label title={`De ${TRANSITION_MIN} a ${max.toFixed(2)} s (cada vídeo cede no máximo metade dele)`}>Duração (s)</label>
            <NumberField value={span?.duration ?? tr.duration} min={TRANSITION_MIN} max={max} step={0.1} digits={2} onCommit={(v) => set({ type: tr.type, duration: v }, 'Duração da transição')} />
          </div>
          {def.directional && (
            <div className="field">
              <label>Direção</label>
              <div className="row">
                {(def.turns ? TURNS : DIRECTIONS).map((d) => (
                  <button
                    key={d.id}
                    className={`btn small ${(tr.direction ?? 'left') === d.id ? 'on' : ''}`}
                    title={def.turns ? `A imagem gira ${d.label}` : `A imagem anda ${d.label}`}
                    onClick={() => set({ type: tr.type, direction: d.id }, 'Direção da transição')}
                    data-testid={`tr-dir-${d.id}`}
                  >
                    {d.arrow}
                  </button>
                ))}
              </div>
            </div>
          )}
          {span && hold > 0.001 && (
            <p className="hint warn" data-testid="transition-hold">
              {span.holdA > 0.001 && `O vídeo de antes acaba no corte: o último quadro dele fica parado por ${span.holdA.toFixed(2).replace('.', ',')} s. `}
              {span.holdB > 0.001 && `O vídeo de depois começa no início do arquivo: o primeiro quadro fica parado por ${span.holdB.toFixed(2).replace('.', ',')} s. `}
              Para não parar, apare um pouco a ponta desse vídeo (a transição usa o que sobra do arquivo).
            </p>
          )}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              className="btn"
              onClick={() => {
                playback.seek(Math.max(0, (span?.t0 ?? cut) - 0.8));
                playback.set({ playing: true });
              }}
              data-testid="tr-play"
            >
              Ver a transição
            </button>
            <button
              className="btn"
              onClick={() => {
                set({ type: null }, 'Tirar transição');
              }}
              data-testid="tr-remove"
            >
              Tirar transição
            </button>
            {seamCount > 1 && (
              <button
                className="btn"
                title="A mesma transição, com a mesma duração e direção, em todas as emendas dos vídeos (onde couber). Ctrl+Z desfaz tudo de uma vez."
                onClick={() => {
                  const ops: Op[] = [];
                  let short = 0;
                  for (const sm of videoSeams(view)) {
                    const m = maxTransitionDuration(sm.a, sm.b);
                    if (m < TRANSITION_MIN) {
                      short++;
                      continue;
                    }
                    ops.push({ op: 'setTransition', clipId: sm.a.id, type: tr.type, duration: Math.min(span?.duration ?? tr.duration, m), ...(tr.direction ? { direction: tr.direction } : {}) });
                  }
                  if (ops.length && run(ops, `${def.label} em todas as emendas`))
                    showToast(`${def.label} em ${ops.length} emenda${ops.length > 1 ? 's' : ''}${short ? ` (${short} curta${short > 1 ? 's' : ''} demais ficou sem)` : ''}. Ctrl+Z desfaz.`);
                }}
                data-testid="tr-all"
              >
                Pôr em todas as emendas
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="hint">Escolha uma transição acima. O som também cruza na emenda, com a mesma duração.</p>
      )}
      <CutZoomSection a={a} b={b} view={view} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
        <button className="btn ghost small" onClick={() => seamSelection.set(null)}>
          Fechar
        </button>
        <span className="hint" style={{ margin: 0 }}>Delete tira a transição; Ctrl+Z desfaz.</span>
      </div>
    </div>
  );
}

/** Abre o painel da transição da emenda depois do vídeo `aId` (a seleção de clipes sai, como ao clicar na emenda). */
export function openSeam(aId: string): void {
  session.setSelection({ clipIds: [] });
  seamSelection.set(aId);
}
