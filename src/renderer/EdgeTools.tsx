// Ferramentas da borda da máscara por pontos (principalmente o recorte da pessoa do "Atrás da pessoa"):
//
// - Pincel da borda: passar o pincel na prévia, em cima da borda, empurra só aquele trecho para fora (esconde mais da
//   letra), para dentro (mostra mais: fecha o vão) ou só suaviza ali. Cada traço vira um ajuste na lista, preso ao
//   lugar do contorno e a um trecho do tempo, que dá para mudar ou apagar.
// - Seguir a borda: a forma gruda na borda de verdade do vídeo quadro a quadro, com a confiança de cada quadro.
// - Conferir quadro a quadro: acha vãos, letra sobre o cabelo/rosto e saltos da borda, e marca na prévia.

import { useLayoutEffect, useRef, useState } from 'react';
import { type EdgeTrackData, EDGE_LOW, EDGE_SOFT_MAX as FOLLOW_SOFT_MAX, lowSpans } from '../core/edgeFollow';
import { type ClipMask, finalPxPerPlanePx, maskItems } from '../core/mask';
import { type EdgeEdit, EDGE_PUSH_MAX, EDGE_SOFT_MAX, edgeEditToFinal, edgeEditWeight } from '../core/maskEdges';
import type { Clip } from '../core/model';
import type { Spot } from '../core/edgeFix';
import { EDGE_BAND, edgeTracking, useEdgeTracking } from './edgeTracking';
import { type EdgeCheckFrameOut, type EdgeCheckJob, edgeChecks, frameBad, frameWarn, offsetOps, startEdgeCheck, startEdgeFix, TRY_OFFSETS, useEdgeChecks } from './edgeCheckJob';
import { fmtTime, frameAt, parseTimeOrFrame, type MaskBrush, maskBrush, maskEdit, playback, session, useEdgeFocus, useMaskBrush, useMaskPicked } from './store';
import { clock } from './TrackingPanel';
import { NumberField, run, showToast } from './ui';

const H4 = { margin: '12px 0 6px', fontSize: 12, color: 'var(--muted)' } as const;

/** Uma faixa com um quadradinho por quadro (a cor diz como ficou); clicar leva a agulha até ele. */
export function FrameStrip({ cells, now, onPick, testId }: { cells: { t: number; cls: string; title?: string }[]; now: number; onPick: (t: number) => void; testId?: string }) {
  const n = cells.length;
  if (!n) return null;
  const a = cells[0].t;
  const b = cells[n - 1].t;
  const at = (x: number) => cells[Math.min(n - 1, Math.max(0, Math.floor(x * n)))].t;
  const nowIdx = now >= a - 1e-6 && now <= b + 1e-6 ? cells.reduce((best, c, i) => (Math.abs(c.t - now) < Math.abs(cells[best].t - now) ? i : best), 0) : -1;
  return (
    <svg
      className="edge-strip"
      viewBox={`0 0 ${n} 1`}
      preserveAspectRatio="none"
      onClick={(e) => {
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        onPick(at((e.clientX - r.left) / Math.max(1, r.width)));
      }}
      data-testid={testId}
    >
      {cells.map((c, i) => (
        <rect key={i} className={c.cls} x={i} y={0} width={1.02} height={1}>
          {c.title && <title>{c.title}</title>}
        </rect>
      ))}
      {nowIdx >= 0 && <rect className="now" x={nowIdx} y={0} width={1} height={1} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

const BRUSH_LABEL: Record<MaskBrush['mode'], string> = { hide: 'Esconder mais', show: 'Mostrar mais', soft: 'Suavizar' };
const BRUSH_TIP: Record<MaskBrush['mode'], string> = {
  hide: 'Empurra a borda para fora: a máscara cresce ali e esconde mais da letra (a letra que passava por cima do cabelo).',
  show: 'Empurra a borda para dentro: a máscara encolhe ali e a letra chega mais perto do cabelo (fecha o vão com o fundo aparecendo).',
  soft: 'Só deixa a borda mais macia ali (1 a 2 px tiram o serrilhado sem halo).',
};
const WHEN_LABEL: Record<MaskBrush['when'], string> = { frame: 'Só este quadro', near: 'Perto daqui (±0,25 s)', range: 'De… até… (digitar)', all: 'O clipe todo' };

/**
 * Um tempo da linha do tempo para digitar: aceita "8,47", "0:08.47" ou o quadro ("q508"). Enter ou sair do campo
 * grava (no quadro mais perto); Esc desiste. Mostra o tempo e o quadro.
 */
function TimeInput({ value, fps, min, max, onCommit, testId }: { value: number; fps: number; min: number; max: number; onCommit: (t: number) => void; testId: string }) {
  const shown = `${fmtTime(value, fps).replace('.', ',')}`;
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const t = parseTimeOrFrame(text, fps);
    setText(null);
    if (t === null) return showToast('Não entendi: digite o tempo (8,47 ou 0:08.47) ou o quadro (q508).', true);
    onCommit(Math.min(max, Math.max(min, Math.round(t * fps) / fps)));
  };
  return (
    <span className="row" style={{ gap: 4, alignItems: 'center' }}>
      <input
        className="input"
        style={{ width: 82 }}
        value={text ?? shown}
        title="O tempo (8,47 ou 0:08.47) ou o quadro (q508). Enter grava."
        onFocus={(e) => {
          setText(shown);
          e.target.select();
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setText(null);
        }}
        data-testid={testId}
      />
      <span className="hint" style={{ margin: 0 }}>q{frameAt(value, fps)}</span>
    </span>
  );
}

/** O pincel da borda e a lista de ajustes da máscara por pontos `index`. */
export function EdgeBrushBox({ clip: c, index, time }: { clip: Clip; index: number; time: number }) {
  const brush = useMaskBrush();
  const focus = useEdgeFocus();
  const it = maskItems((c as { mask?: ClipMask }).mask)[index];
  if (it?.shape !== 'path') return null;
  const on = brush && brush.clipId === c.id && brush.index === index ? brush : null;
  const last = (window as { __diretorBrush?: Omit<MaskBrush, 'clipId' | 'index'> }).__diretorBrush;
  const set = (patch: Partial<MaskBrush>) => {
    const next = { clipId: c.id, index, mode: 'hide', size: 10, strength: 2, when: 'near', ...last, ...(on ?? {}), ...patch } as MaskBrush;
    if (next.when === 'range' && (next.from === undefined || next.to === undefined)) {
      next.from = time;
      next.to = Math.min(c.start + c.duration, time + 0.5);
    }
    (window as { __diretorBrush?: unknown }).__diretorBrush = { mode: next.mode, size: next.size, strength: next.strength, when: next.when };
    maskEdit.set(c.id, index);
    // O pincel pinta a borda no quadro da agulha: fora do clipe, leva a agulha para dentro dele.
    if (!on && (time < c.start || time >= c.start + c.duration)) playback.seek(c.start + Math.min(c.duration / 2, 0.5));
    maskBrush.set(next);
  };
  const local = time - c.start;
  const fps = session.view.settings.fps;
  const edits = it.edits ?? [];
  const change = (e: EdgeEdit, patch: Partial<EdgeEdit> | Record<string, null>, label: string) => run([{ op: 'setEdgeEdit', clipId: c.id, index, edit: { id: e.id, ...patch } as Partial<EdgeEdit> }], label);
  return (
    <div className="edge-box" data-testid="edge-brush">
      <h4 style={H4} title="Corrige só um pedaço da borda, sem mexer nos pontos">PINCEL DA BORDA</h4>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {(['hide', 'show', 'soft'] as const).map((m) => (
          <button
            key={m}
            className={`btn small ${on?.mode === m ? 'on' : ''}`}
            aria-pressed={on?.mode === m}
            title={BRUSH_TIP[m]}
            onClick={() => (on?.mode === m ? maskBrush.set(null) : set({ mode: m, strength: m === 'soft' ? Math.min(on?.strength ?? 1.5, 4) : (on?.strength ?? 2) }))}
            data-testid={`edge-brush-${m}`}
          >
            {BRUSH_LABEL[m]}
          </button>
        ))}
      </div>
      {on && (
        <>
          <div className="prop-row">
            <label title="Largura do pincel (px do vídeo final, com qualquer zoom no vídeo)">Tamanho</label>
            <NumberField value={on.size} min={1} max={200} step={1} digits={0} onCommit={(v) => set({ size: v })} testId="edge-brush-size" />
          </div>
          <div className="prop-row">
            <label title={on.mode === 'soft' ? 'Borda macia a mais (px do vídeo final)' : 'Quanto a borda anda (px do vídeo final, com qualquer zoom no vídeo)'}>{on.mode === 'soft' ? 'Suavizar (px)' : 'Força (px)'}</label>
            <NumberField
              value={on.strength}
              min={0.1}
              max={on.mode === 'soft' ? EDGE_SOFT_MAX : EDGE_PUSH_MAX}
              step={0.1}
              onCommit={(v) => set({ strength: v })}
              testId="edge-brush-strength"
            />
          </div>
          <div className="field">
            <label title="Quanto tempo o ajuste vale, em volta da agulha">Vale</label>
            <select
              className="input"
              value={on.when}
              onChange={(e) => {
                const when = e.target.value as MaskBrush['when'];
                // De… até…: começa da agulha até meio segundo depois (dentro do clipe), para digitar por cima.
                set(when === 'range' && (on.from === undefined || on.to === undefined) ? { when, from: time, to: Math.min(c.start + c.duration, time + 0.5) } : { when });
              }}
              data-testid="edge-brush-when"
            >
              {(['frame', 'near', 'range', 'all'] as const).map((w) => (
                <option key={w} value={w}>
                  {WHEN_LABEL[w]}
                </option>
              ))}
            </select>
          </div>
          {on.when === 'range' && on.from !== undefined && on.to !== undefined && (
            <>
              <div className="prop-row">
                <label title="Começo do trecho (s da linha do tempo, ou o quadro com q)">De</label>
                <TimeInput value={on.from} fps={fps} min={c.start} max={c.start + c.duration} onCommit={(v) => set({ from: v, to: Math.max(v, on.to!) })} testId="edge-brush-from" />
              </div>
              <div className="prop-row">
                <label title="Fim do trecho (s da linha do tempo, ou o quadro com q)">Até</label>
                <TimeInput value={on.to} fps={fps} min={c.start} max={c.start + c.duration} onCommit={(v) => set({ to: v, from: Math.min(v, on.from!) })} testId="edge-brush-to" />
              </div>
            </>
          )}
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <p className="hint" style={{ margin: 0, flex: 1 }} data-testid="edge-brush-hint" title="Com o pincel ligado, o mouse vira um círculo do tamanho do pincel na prévia e nenhuma camada se move. Passe em cima da linha tracejada da máscara: cada traço vira um ajuste na lista.">
              Pincel ligado: passe o círculo em cima da linha tracejada, na prévia.
            </p>
            <button className="btn small" onClick={() => maskBrush.set(null)} title="Desliga o pincel (Esc)" data-testid="edge-brush-off">
              Desligar (Esc)
            </button>
          </div>
        </>
      )}
      {edits.length > 0 && (
        <div className="edge-list" data-testid="edge-edits">
          {edits.map((e0, i) => {
            const w = edgeEditWeight(e0, local);
            // Tudo em px do vídeo final; um traço antigo (px do plano) é mostrado já convertido (muda ao editar).
            const e = edgeEditToFinal(e0, finalPxPerPlanePx(c, c.start + (e0.from !== undefined && e0.to !== undefined ? (e0.from + e0.to) / 2 : 0)));
            const kind = e.push > 0 ? `esconde ${secsPx(e.push)}` : e.push < 0 ? `mostra ${secsPx(-e.push)}` : '';
            const soft = e.soft ? `suaviza ${secsPx(e.soft)}` : '';
            // Em tempo da linha do tempo (o mesmo da agulha), não do clipe.
            const tl = (v: number) => fmtTime(c.start + v, fps).replace('.', ',');
            const span = e.from === undefined ? 'clipe todo' : e.from === e.to ? `só ${tl(e.from)}` : `${tl(e.from)} a ${tl(e.to!)}`;
            return (
              <div key={e.id} className={`edge-row ${focus === e.id ? 'focus' : ''}`} data-testid={`edge-edit-${i}`}>
                <button
                  className="btn small ghost what"
                  style={{ textAlign: 'left', opacity: w > 0 ? 1 : 0.6 }}
                  title="Mostra este ajuste na prévia (e leva a agulha até ele, se estiver fora)"
                  onClick={() => {
                    maskBrush.setFocus(focus === e.id ? null : e.id);
                    if (w <= 0 && e.from !== undefined) playback.seek(c.start + e.from);
                  }}
                >
                  {[kind, soft].filter(Boolean).join(' · ')} · {span}
                </button>
                <button className="btn small danger" title="Apaga este ajuste" onClick={() => run([{ op: 'removeEdgeEdit', clipId: c.id, index, id: e.id }], 'Tirar ajuste da borda')} data-testid={`edge-edit-remove-${i}`}>
                  ✕
                </button>
                {focus === e.id && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <div className="prop-row">
                      <label>Empurrar (px)</label>
                      <NumberField value={e.push} min={-EDGE_PUSH_MAX} max={EDGE_PUSH_MAX} step={0.1} onCommit={(v) => (v || e.soft ? change(e, { push: v }, 'Ajuste da borda') : undefined)} title="+ esconde mais da letra, − mostra mais" testId="edge-edit-push" />
                    </div>
                    <div className="prop-row">
                      <label>Suavizar (px)</label>
                      <NumberField value={e.soft} min={0} max={EDGE_SOFT_MAX} step={0.1} onCommit={(v) => (v || e.push ? change(e, { soft: v }, 'Ajuste da borda') : undefined)} testId="edge-edit-soft" />
                    </div>
                    <div className="prop-row">
                      <label title="Meia largura do trecho com força cheia (px)">Largura (px)</label>
                      <NumberField value={e.span} min={0} max={4000} step={1} onCommit={(v) => change(e, { span: v }, 'Ajuste da borda')} testId="edge-edit-span" />
                    </div>
                    <div className="prop-row">
                      <label title="Começo (s da linha do tempo, ou o quadro com q)">De</label>
                      <TimeInput
                        value={c.start + (e.from ?? 0)}
                        fps={fps}
                        min={c.start}
                        max={c.start + c.duration}
                        onCommit={(v) => change(e, { from: v - c.start, to: Math.max(v - c.start, e.to ?? c.duration) }, 'Ajuste da borda: começo')}
                        testId="edge-edit-from"
                      />
                    </div>
                    <div className="prop-row">
                      <label title="Fim (s da linha do tempo, ou o quadro com q)">Até</label>
                      <TimeInput
                        value={c.start + (e.to ?? c.duration)}
                        fps={fps}
                        min={c.start}
                        max={c.start + c.duration}
                        onCommit={(v) => change(e, { from: Math.min(e.from ?? 0, v - c.start), to: v - c.start }, 'Ajuste da borda: fim')}
                        testId="edge-edit-to"
                      />
                    </div>
                    <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <button
                        className="btn small"
                        title="O ajuste começa no quadro da agulha"
                        onClick={() => change(e, { from: Math.min(local, e.to ?? c.duration), to: e.to ?? c.duration }, 'Ajuste da borda: começa aqui')}
                      >
                        Começa aqui
                      </button>
                      <button className="btn small" title="O ajuste termina no quadro da agulha" onClick={() => change(e, { from: e.from ?? 0, to: Math.max(local, e.from ?? 0) }, 'Ajuste da borda: termina aqui')}>
                        Termina aqui
                      </button>
                      <button className="btn small" title="O ajuste vale no clipe todo" onClick={() => change(e, { from: null, to: null }, 'Ajuste da borda: clipe todo')}>
                        Clipe todo
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const secsPx = (v: number) => `${String(Math.round(v * 100) / 100).replace('.', ',')} px`;

/** Seguir a borda (só vídeo): a forma gruda na borda de verdade, quadro a quadro. */
export function EdgeFollowBox({ clip: c, index, time }: { clip: Clip; index: number; time: number }) {
  useEdgeTracking();
  const picked = useMaskPicked();
  const [band, setBand] = useState(EDGE_BAND);
  const [soft, setSoft] = useState(0);
  const [range, setRange] = useState<[number, number] | null>(null);
  const it = maskItems((c as { mask?: ClipMask }).mask)[index];
  if (c.kind !== 'video' || it?.shape !== 'path' || c.freeze) return null;
  const job = edgeTracking.forMask(c.id, index);
  const points = picked && picked.clipId === c.id && picked.index === index ? picked.points : [];
  const local = Math.min(c.duration, Math.max(0, time - c.start));
  const start = () => {
    const r = edgeTracking.start(session.view, c.id, index, { band, ...(soft ? { soft } : {}), ...(range ? { from: range[0], to: range[1] } : {}), ...(points.length >= 2 ? { points: span(points, it.points!.length) } : {}) });
    if ('error' in r) showToast(r.error, true);
  };
  const densify = () => {
    const ps = points.length >= 2 ? span(points, it.points!.length) : null;
    run([{ op: 'densifyMask', clipId: c.id, index, spacing: 12, ...(ps ? { from: ps[0], to: ps.at(-1)! } : {}) }], 'Mais pontos na borda da máscara');
  };
  return (
    <div className="edge-box" data-testid="edge-follow">
      <h4 style={H4} title="A forma da máscara gruda na borda de verdade do vídeo, quadro a quadro">SEGUIR A BORDA</h4>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <button className="btn small" title="Põe pontos novos em cima da borda (a cada ~12 px), para a forma conseguir seguir o cabelo de perto" onClick={densify} data-testid="edge-densify">
          Mais pontos na borda
        </button>
        <span className="hint" style={{ margin: 0 }}>{it.points!.length} pontos</span>
      </div>
      <div className="prop-row">
        <label title="Até onde cada ponto pode andar para achar a borda (px do vídeo original)">Procurar até (px)</label>
        <NumberField
          value={band}
          min={2}
          max={30}
          step={1}
          digits={0}
          onCommit={setBand}
          testId="edge-band"
        />
      </div>
      <div className="prop-row">
        <label title="Cabelo borrado: a largura (px do vídeo original) do degradê entre a pessoa e o fundo. A borda vai para o meio dele, a meio caminho entre a cor da pessoa e a do fundo. 0 = borda nítida.">Borda borrada (px)</label>
        <NumberField value={soft} min={0} max={FOLLOW_SOFT_MAX} step={1} digits={0} onCommit={setSoft} testId="edge-soft" />
      </div>
      <div className="field">
        <label>Trecho</label>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <button className="btn small" title="O trecho começa na agulha" onClick={() => setRange([local, Math.max(local, range?.[1] ?? c.duration)])} data-testid="edge-range-from">
            {range ? `De ${clock(c.start + range[0])}` : 'Começa aqui'}
          </button>
          <button className="btn small" title="O trecho termina na agulha" onClick={() => setRange([Math.min(local, range?.[0] ?? 0), local])} data-testid="edge-range-to">
            {range ? `Até ${clock(c.start + range[1])}` : 'Termina aqui'}
          </button>
          {range && (
            <button className="btn small ghost" onClick={() => setRange(null)} title="Volta para o clipe inteiro">
              Clipe todo
            </button>
          )}
        </div>
      </div>
      <p className="hint">{points.length >= 2 ? `Só os ${span(points, it.points!.length).length} pontos entre os escolhidos (Shift+clique) andam.` : 'Todos os pontos andam. Shift+clique em dois pontos na prévia: só o trecho entre eles.'}</p>
      {!job || job.state === 'cancelled' ? (
        <button className="btn small primary" onClick={start} data-testid="edge-follow-start">
          Seguir a borda
        </button>
      ) : job.state === 'running' ? (
        <>
          <div className="progress" style={{ margin: '6px 0' }} data-testid="edge-follow-progress">
            <div style={{ width: `${Math.round(job.done * 100)}%` }} />
          </div>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <span className="hint" style={{ margin: 0 }}>Seguindo a borda… {Math.round(job.done * 100)}%</span>
            <button className="btn small" onClick={() => edgeTracking.cancel(job.id)} data-testid="edge-follow-cancel">
              Cancelar
            </button>
          </div>
        </>
      ) : job.state === 'error' ? (
        <>
          <p className="hint" style={{ color: 'var(--danger, #ff6b6b)' }} data-testid="edge-follow-error">
            {job.message}
          </p>
          <button className="btn small" onClick={start} data-testid="edge-follow-start">
            Seguir de novo
          </button>
        </>
      ) : (
        <EdgeFollowDone track={job.track!} clip={c} time={time} onRedo={start} />
      )}
    </div>
  );
}

/** Os pontos do trecho entre o primeiro e o último escolhidos (andando para a frente no contorno). */
function span(points: number[], n: number): number[] {
  const s = [...points].sort((a, b) => a - b);
  // O trecho mais curto que pega todos: começa depois do maior vão entre escolhidos.
  let gapAt = s.length - 1;
  let gap = s[0] + n - s.at(-1)!;
  for (let i = 0; i < s.length - 1; i++)
    if (s[i + 1] - s[i] > gap) {
      gap = s[i + 1] - s[i];
      gapAt = i;
    }
  const from = s[(gapAt + 1) % s.length];
  const to = s[gapAt];
  const out: number[] = [];
  for (let j = from; ; j = (j + 1) % n) {
    out.push(j);
    if (j === to || out.length > n) break;
  }
  return out;
}

function EdgeFollowDone({ track: tr, clip: c, time, onRedo }: { track: EdgeTrackData; clip: Clip; time: number; onRedo: () => void }) {
  const low = lowSpans(tr);
  const it = maskItems((c as { mask?: ClipMask }).mask)[tr.index];
  const stale = it?.points?.length !== tr.count;
  const cells = tr.frames.map((f) => ({ t: c.start + f.t, cls: f.score < EDGE_LOW ? 'bad' : f.score < 0.7 ? 'warn' : 'ok', title: `${clock(c.start + f.t)}: confiança ${Math.round(f.score * 100)}%` }));
  return (
    <>
      <FrameStrip cells={cells} now={time} onPick={(t) => playback.seek(t)} testId="edge-follow-strip" />
      <p className="hint" data-testid="edge-follow-result">
        {low.length
          ? `Perde precisão em ${low.length} trecho${low.length > 1 ? 's' : ''}: ${low
              .slice(0, 4)
              .map(([a, b]) => (a === b ? clock(c.start + a) : `${clock(c.start + a)}–${clock(c.start + b)}`))
              .join(', ')}${low.length > 4 ? '…' : ''}. Confira esses quadros (os pontos vermelhos na prévia).`
          : 'A borda foi seguida com boa confiança em todos os quadros.'}
      </p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <button
          className="btn small primary"
          disabled={stale}
          title={stale ? 'A máscara mudou de pontos: siga a borda de novo' : 'Grava a forma seguida na máscara (um passo do desfazer)'}
          onClick={() => run([{ op: 'followEdge', edgeTrackId: tr.id }], 'Máscara seguindo a borda')}
          data-testid="edge-follow-apply"
        >
          Usar na máscara
        </button>
        {low.length > 0 && (
          <button className="btn small" title="Leva a agulha ao próximo quadro com pouca confiança" onClick={() => playback.seek(c.start + nextAfter(low.map((x) => x[0]), time - c.start))} data-testid="edge-follow-next">
            Próximo a conferir
          </button>
        )}
        <button className="btn small" onClick={onRedo} data-testid="edge-follow-redo">
          Seguir de novo
        </button>
        <button className="btn small ghost" onClick={() => edgeTracking.forget(c.id, tr.index)}>
          Fechar
        </button>
      </div>
    </>
  );
}

const nextAfter = (ts: number[], now: number): number => ts.find((t) => t > now + 1e-3) ?? ts[0] ?? now;

const pxText = (v: number) => `${v > 0 ? '+' : ''}${String(Math.round(v * 100) / 100).replace('.', ',').replace('-', '−')} px`;
/** O resumo do último "Ajustar contorno sozinho" de cada camada (fica até conferir de novo à mão). */
const tuned = new Map<string, string>();

/**
 * Ajustar contorno sozinho: testa o Contorno geral (TRY_OFFSETS, px do vídeo final) no trecho todo, põe o que deixa
 * menos vão + letra sobre a pessoa (um passo do desfazer) e confere de novo com ele.
 */
function autoTune(layerId: string): void {
  const r = startEdgeCheck(session.view, layerId, {
    tryOffsets: TRY_OFFSETS,
    onDone: (job: EdgeCheckJob) => {
      const best = job.best;
      if (!best || !job.tries) return;
      const before = job.frames.reduce((a, f) => a + f.gaps + f.over, 0);
      const now = job.offsetNow ?? 0;
      if (Math.abs(best.offset - now) > 1e-6 && !run(offsetOps(session.view, job.videoId, best.offset), 'Ajustar contorno sozinho')) return;
      tuned.set(
        layerId,
        Math.abs(best.offset - now) > 1e-6
          ? `Contorno geral: ${pxText(now)} → ${pxText(best.offset)}. Vão + letra no cabelo: ${before} → ${best.gaps + best.over} px.`
          : `O Contorno geral de agora (${pxText(now)}) já é o melhor entre ${pxText(job.tries[0].offset)} e ${pxText(job.tries.at(-1)!.offset)}.`,
      );
      const again = startEdgeCheck(session.view, layerId);
      if (!('abort' in again)) showToast(again.error, true);
    },
  });
  if (!('abort' in r)) showToast(r.error, true);
}

/** As manchas em que nenhuma força ajudou, por camada: o próximo clique vai para a seguinte. */
const gaveUp = new Map<string, Spot[]>();
const sameSpot = (a: Spot, b: Spot) => a.kind === b.kind && Math.abs(a.t - b.t) < 0.2 && Math.abs(a.box.x - b.box.x) < 24 && Math.abs(a.box.y - b.box.y) < 24;

/** Corrigir a pior mancha: põe o traço do pincel no lugar dela com a força que deixa menos mancha e confere de novo. */
function fixWorst(layerId: string, done: EdgeCheckJob): void {
  const skipped = gaveUp.get(layerId) ?? [];
  const r = startEdgeFix(session.view, done, {
    skip: (s) => skipped.some((x) => sameSpot(x, s)),
    onDone: (job) => {
      const fix = job.fix;
      if (!fix) return;
      const when = fmtTime(fix.plan.spot.t, session.view.settings.fps).replace('.', ',');
      const what = fix.plan.spot.kind === 'vao' ? 'vão' : 'letra sobre a pessoa';
      if (!fix.best) {
        gaveUp.set(layerId, [...skipped, fix.plan.spot]);
        tuned.set(layerId, `O pincel não melhora a mancha de ${when} (${what}). Nada mudou: ali é melhor ${fix.plan.paint ? 'pintar à mão com o Pincel do recorte' : 'corrigir a forma'}.`);
      } else if (!run(fix.best.ops, 'Corrigir a pior mancha')) return;
      else tuned.set(layerId, `Traço posto em ${when} (${what}), ${fix.plan.paint ? 'tamanho' : 'força'} ${pxText(fix.plan.paint ? Math.abs(fix.best.push) : fix.best.push)}: a mancha foi de ${fix.before} para ${fix.best.px} px.`);
      const again = startEdgeCheck(session.view, layerId);
      if (!('abort' in again)) showToast(again.error, true);
    },
  });
  if (!('abort' in r)) showToast(r.error, true);
}

/** Conferir quadro a quadro a camada de trás `layer` (título, imagem ou forma com "Atrás da pessoa"). */
export function EdgeCheckBox({ layer, time }: { layer: Clip; time: number }) {
  useEdgeChecks();
  const job = edgeChecks.forLayer(layer.id);
  const start = () => {
    tuned.delete(layer.id);
    gaveUp.delete(layer.id);
    const r = startEdgeCheck(session.view, layer.id);
    if (!('abort' in r)) showToast(r.error, true);
  };
  const tune = () => {
    tuned.delete(layer.id);
    gaveUp.delete(layer.id);
    autoTune(layer.id);
  };
  const tuneBtn = (
    <button
      className="btn small"
      onClick={tune}
      title={`Testa o Contorno geral de ${pxText(TRY_OFFSETS[0])} a ${pxText(TRY_OFFSETS.at(-1)!)} (px do vídeo final) em todos os quadros e põe o que deixa menos vão e menos letra no cabelo (Ctrl+Z desfaz). O que sobrar, corrija com o Pincel da borda.`}
      data-testid="edge-check-tune"
    >
      Ajustar contorno sozinho
    </button>
  );
  const tunedText = tuned.get(layer.id);
  const bad = job?.frames.filter(frameBad) ?? [];
  const warn = job?.frames.filter(frameWarn) ?? [];
  const cells =
    job?.frames.map((f) => ({
      t: f.t,
      cls: f.noEdge ? 'none' : frameBad(f) ? 'bad' : frameWarn(f) ? 'warn' : 'ok',
      title: describe(f),
    })) ?? [];
  const problems = [...bad, ...warn].map((f) => f.t).sort((a, b) => a - b);
  return (
    <div className="edge-box" data-testid="edge-check">
      <h4 style={H4} title="Procura, quadro a quadro, o fundo aparecendo entre a letra e a pessoa e a letra por cima do cabelo ou do rosto">
        CONFERIR QUADRO A QUADRO
      </h4>
      {!job || job.state === 'cancelled' || job.state === 'failed' ? (
        <>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <button className="btn small primary" onClick={start} data-testid="edge-check-start">
              Conferir a borda
            </button>
            {tuneBtn}
          </div>
          {job?.state === 'failed' && (
            <p className="hint" style={{ color: 'var(--danger, #ff6b6b)' }} data-testid="edge-check-error">
              {job.error}
            </p>
          )}
          <p className="hint">Confere no tamanho do vídeo final todos os quadros em que a letra passa atrás da pessoa.</p>
        </>
      ) : job.state === 'running' ? (
        <>
          <div className="progress" style={{ margin: '6px 0' }} data-testid="edge-check-progress">
            <div style={{ width: `${Math.round((job.done / Math.max(1, job.total)) * 100)}%` }} />
          </div>
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <span className="hint" style={{ margin: 0 }}>
              {job.fix ? (job.fix.plan.paint ? 'Testando tamanhos do pincel…' : 'Testando as forças do pincel…') : job.offsetNow !== undefined ? 'Testando contornos…' : 'Conferindo…'} {job.done} de {job.total} quadros
            </span>
            <button className="btn small" onClick={() => edgeChecks.cancel(job.id)} data-testid="edge-check-cancel">
              Cancelar
            </button>
          </div>
        </>
      ) : (
        <>
          <FrameStrip cells={cells} now={time} onPick={(t) => playback.seek(t)} testId="edge-check-strip" />
          {tunedText && (
            <p className="hint" data-testid="edge-check-tuned">
              {tunedText}
            </p>
          )}
          <p className="hint" data-testid="edge-check-result">
            {job.frames.every((f) => f.noEdge)
              ? 'Não deu para conferir: a letra não encosta na pessoa em nenhum quadro.'
              : bad.length + warn.length === 0
              ? `Nenhum vão nem letra sobre a pessoa em ${job.frames.length} quadros.`
              : `${bad.length} quadro${bad.length === 1 ? '' : 's'} com problema e ${warn.length} para olhar, de ${job.frames.length}. Na prévia: ciano = vão (fundo aparecendo), vermelho = letra sobre a pessoa.`}
          </p>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {problems.length > 0 && job.frames.some((f) => f.blobs.length) && (
              <button
                className="btn small primary"
                onClick={() => fixWorst(layer.id, job)}
                title="Acha a mancha que mais aparece, põe um traço do Pincel da borda bem nela, testa as forças nos quadros de verdade e fica com a melhor (Ctrl+Z desfaz). Clique de novo para a próxima."
                data-testid="edge-check-fix"
              >
                Corrigir a pior mancha
              </button>
            )}
            {problems.length > 0 && (
              <button className="btn small" onClick={() => playback.seek(nextAfter(problems, time))} data-testid="edge-check-next">
                Próximo problema
              </button>
            )}
            {problems.length > 0 && (
              <button
                className="btn small"
                onClick={() => edgeChecks.setMarksHidden(!edgeChecks.marksHidden())}
                title="Esconde ou mostra na prévia as marcas ciano (vão) e vermelha (letra sobre a pessoa)"
                data-testid="edge-check-marks"
              >
                {edgeChecks.marksHidden() ? 'Mostrar marcas' : 'Esconder marcas'}
              </button>
            )}
            <button className="btn small" onClick={start} title="Confere de novo (depois de corrigir)" data-testid="edge-check-redo">
              Conferir de novo
            </button>
            {tuneBtn}
          </div>
        </>
      )}
    </div>
  );
}

export function describe(f: EdgeCheckFrameOut, fps = session.view.settings.fps): string {
  const parts = [`${fmtTime(f.t, fps).replace('.', ',')} (quadro ${frameAt(f.t, fps)})`];
  if (f.noEdge) parts.push('a letra não encosta na pessoa');
  if (f.gaps) parts.push(`vão de ${f.gaps} px`);
  if (f.over) parts.push(`letra sobre a pessoa: ${f.over} px`);
  if (f.jump) parts.push(`salto de ${f.shift} px`);
  if (parts.length === 1) parts.push('ok');
  return parts.join(' · ');
}

/** Na prévia (parada): os vãos (ciano) e a letra sobre a pessoa (vermelho) que a conferência achou neste quadro. */
export function EdgeCheckOverlay({ project: p, time, k, offX, offY }: { project: { clips: Clip[] }; time: number; k: number; offX: number; offY: number }) {
  useEdgeChecks();
  const ref = useRef<HTMLCanvasElement>(null);
  const hit = p.clips.map((c) => edgeChecks.frameAt(c.id, time)).find((x) => x && x.job.crop && x.frame.pix);
  const crop = hit?.job.crop;
  const pix = hit?.frame.pix;
  useLayoutEffect(() => {
    const cv = ref.current;
    if (!cv || !crop || !pix) return;
    cv.width = crop.w;
    cv.height = crop.h;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(crop.w, crop.h);
    const put = (list: number[], r: number, g: number, b: number) => {
      for (const i of list) {
        img.data[i * 4] = r;
        img.data[i * 4 + 1] = g;
        img.data[i * 4 + 2] = b;
        img.data[i * 4 + 3] = 235;
      }
    };
    put(pix.vao, 0, 230, 255);
    put(pix.invasao, 255, 40, 60);
    ctx.putImageData(img, 0, 0);
  }, [crop, pix]);
  if (!hit || !crop || !pix) return null;
  if (edgeChecks.marksHidden())
    return (
      <button className="edge-check-flag hidden" onClick={() => edgeChecks.setMarksHidden(false)} title="Mostra de novo os vãos (ciano) e a letra sobre a pessoa (vermelho)" data-testid="edge-check-show">
        Mostrar marcas
      </button>
    );
  return (
    <>
      <canvas
        ref={ref}
        className="edge-check-overlay"
        style={{ left: offX + crop.x * k, top: offY + crop.y * k, width: crop.w * k, height: crop.h * k }}
        data-testid="edge-check-overlay"
      />
      <div className="edge-check-flag" data-testid="edge-check-flag">
        <span>{describe(hit.frame)}</span>
        <button onClick={() => edgeChecks.setMarksHidden(true)} title="Esconde as marcas para ver a imagem limpa (o resultado da conferência continua no painel)" data-testid="edge-check-hide">
          Esconder marcas
        </button>
      </div>
    </>
  );
}
