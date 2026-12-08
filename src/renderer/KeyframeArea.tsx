// Área de keyframes (Alt+K, ou botão direito num losango → "Editar keyframe"), como no CapCut:
// os pontos de animação do clipe escolhido, grandes e num lugar só. Uma linha por propriedade
// (clicar escolhe o ponto e leva a agulha; arrastar muda o tempo) e, embaixo, o ponto escolhido
// com Tempo, Valor, Curva e a lixeira. Esc fecha.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { type Clip, findClip } from '../core/model';
import { propDef } from '../core/properties';
import { CurvePicker } from './CurvePicker';
import { fmtTime, playback, session, usePlayback, useSession } from './store';
import { Icon, NumberField, run } from './ui';

let open = false;
const listeners = new Set<() => void>();
export const kfArea = {
  get: () => open,
  set(v: boolean) {
    if (v === open) return;
    open = v;
    for (const fn of listeners) fn();
  },
  toggle: () => kfArea.set(!open),
  /** Botão direito num losango: escolhe o ponto e abre a área nele. */
  openAt(clipId: string, prop: string, keyframeId: string) {
    session.setSelection({ clipIds: [clipId], keyframe: { clipId, prop, keyframeId } });
    kfArea.set(true);
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

type Drag = { prop: string; keyframeId: string; t0: number; sx: number; w: number; dt: number; moved: boolean };

export function KeyframeArea() {
  const isOpen = useSyncExternalStore(kfArea.subscribe, kfArea.get);
  const s = useSession();
  const pb = usePlayback();
  const [drag, setDrag] = useState<Drag | null>(null);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        kfArea.set(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen]);
  if (!isOpen) return null;
  const c = s.selection.clipIds.length ? findClip(s.view, s.selection.clipIds[0]) : undefined;
  const rows = c ? Object.entries(c.props).filter(([, ap]) => ap.keyframes.length) : [];
  return (
    <div className="kf-area" data-testid="kf-area">
      <div className="kf-area-head">
        <strong>Keyframes</strong>
        {c && <span className="hint">{labelOf(c)}</span>}
        <span style={{ flex: 1 }} />
        <span className="hint">Clique escolhe · arraste muda o tempo · Alt+K fecha</span>
        <button className="btn ghost icon" title="Fechar (Esc)" onClick={() => kfArea.set(false)}>
          ✕
        </button>
      </div>
      {!c ? (
        <div className="empty">Escolha um clipe na linha do tempo.</div>
      ) : rows.length === 0 ? (
        <div className="empty">Este clipe ainda não tem pontos: use o losango ◆ ao lado de uma propriedade (em Propriedades) ou uma animação pronta.</div>
      ) : (
        <>
          {rows.map(([prop, ap]) => (
            <Row key={prop} clip={c} prop={prop} kfs={ap.keyframes} time={pb.time} drag={drag} setDrag={setDrag} />
          ))}
          <SelectedPoint clip={c} />
        </>
      )}
    </div>
  );
}

function labelOf(c: Clip): string {
  return 'text' in c && c.text ? c.text.slice(0, 40) : c.kind === 'video' ? 'Vídeo' : c.kind;
}

function Row({ clip: c, prop, kfs, time, drag, setDrag }: { clip: Clip; prop: string; kfs: { id: string; t: number; v: number }[]; time: number; drag: Drag | null; setDrag: (d: Drag | null) => void }) {
  const s = useSession();
  const span = Math.max(0.01, c.duration);
  const pct = (t: number) => `${Math.min(100, Math.max(0, (t / span) * 100))}%`;
  const needle = time - c.start;
  const commit = (d: Drag) => {
    const k = c.props[d.prop]?.keyframes.find((x) => x.id === d.keyframeId);
    if (!k) return;
    const t = Math.round(Math.min(span, Math.max(0, d.t0 + d.dt)) * 1000) / 1000;
    if (Math.abs(t - k.t) < 1e-6) return;
    run([{ op: 'setKeyframe', clipId: c.id, prop: d.prop, keyframeId: k.id, t, v: k.v }], 'Mover ponto');
    playback.seek(c.start + t);
  };
  return (
    <div className="kf-area-row">
      <span className="key-label" title={propDef(prop)?.label ?? prop}>
        {propDef(prop)?.label ?? prop}
      </span>
      <div
        className="key-track"
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          playback.seek(c.start + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * span);
        }}
      >
        {kfs.map((k) => {
          const t = drag && drag.keyframeId === k.id ? k.t + drag.dt : k.t;
          const sel = s.selection.keyframe?.keyframeId === k.id;
          return (
            <button
              key={k.id}
              className={`key big ${sel ? 'sel' : ''}`}
              style={{ left: pct(t) }}
              title={`${fmtTime(c.start + k.t)} · ${Math.round(k.v * 100) / 100}`}
              data-testid="kf-area-key"
              onPointerDown={(e) => {
                e.stopPropagation();
                session.setSelection({ clipIds: [c.id], keyframe: { clipId: c.id, prop, keyframeId: k.id } });
                playback.seek(c.start + k.t);
                const track = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                setDrag({ prop, keyframeId: k.id, t0: k.t, sx: e.clientX, w: track.width, dt: 0, moved: false });
                (e.currentTarget as Element).setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!drag || drag.keyframeId !== k.id) return;
                const dt = ((e.clientX - drag.sx) / drag.w) * span;
                setDrag({ ...drag, dt, moved: drag.moved || Math.abs(e.clientX - drag.sx) > 2 });
              }}
              onPointerUp={() => {
                if (drag?.moved) commit(drag);
                setDrag(null);
              }}
            />
          );
        })}
        {needle >= 0 && needle <= span && <b className="needle" style={{ left: pct(needle) }} />}
      </div>
    </div>
  );
}

/** O ponto escolhido: tempo, valor, curva e a lixeira (os mesmos campos do painel, maiores). */
function SelectedPoint({ clip: c }: { clip: Clip }) {
  const s = useSession();
  const sel = s.selection.keyframe;
  const k = sel && sel.clipId === c.id ? c.props[sel.prop]?.keyframes.find((x) => x.id === sel.keyframeId) : undefined;
  if (!sel || !k) return <p className="hint" style={{ margin: '8px 2px 2px' }}>Clique num ponto para editar tempo, valor e curva.</p>;
  const d = propDef(sel.prop);
  const upd = (patch: Partial<{ t: number; v: number }>, label = 'Editar ponto') =>
    run([{ op: 'setKeyframe', clipId: c.id, prop: sel.prop, keyframeId: k.id, t: patch.t ?? k.t, v: patch.v ?? k.v }], label);
  return (
    <div className="kf-area-sel" data-testid="kf-area-selected">
      <span className="hint">{d?.label ?? sel.prop}</span>
      <label>
        Tempo <NumberField value={k.t} min={0} max={c.duration} step={1 / 30} digits={3} onCommit={(t) => (upd({ t }), playback.seek(c.start + t))} testId="kf-area-time" />
      </label>
      <label>
        Valor <NumberField value={k.v} min={d?.min} max={d?.max} step={d?.step ?? 0.1} onCommit={(v) => upd({ v })} testId="kf-area-value" />
      </label>
      <CurvePicker
        value={k}
        up
        scope="este ponto (até o próximo)"
        onPick={(ease, label) => run([{ op: 'setKeyframe', clipId: c.id, prop: sel.prop, keyframeId: k.id, t: k.t, v: k.v, ease }], `Curva: ${label}`)}
        onCurve={(curve) => run([{ op: 'setKeyframe', clipId: c.id, prop: sel.prop, keyframeId: k.id, t: k.t, v: k.v, curve }], 'Curva: personalizada')}
      />
      <button
        className="btn ghost icon"
        title="Remover este ponto (Delete)"
        data-testid="kf-area-delete"
        onClick={() => run([{ op: 'removeKeyframe', clipId: c.id, prop: sel.prop, keyframeId: k.id }], 'Remover ponto') && session.setSelection({ clipIds: [c.id] })}
      >
        {Icon.trash}
      </button>
    </div>
  );
}
