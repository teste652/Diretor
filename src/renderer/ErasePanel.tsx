// Apagar do vídeo: tira um risco, uma mancha ou uma linha que pisca. A pessoa arrasta em volta na prévia e diz até que
// quadro aquilo aparece; o app refaz só aquele pedaço, com os quadros limpos de antes e depois. O vídeo original não muda,
// e cada área pode ser desligada, ajustada ou tirada.
import { ERASE_MAX_SECONDS, ERASE_SOFT, ERASE_SOFT_MAX, type EraseItem } from '../core/erase';
import { findClip, in3D, type VideoClip } from '../core/model';
import type { Op } from '../core/operations';
import { toSource, toTimeline } from '../core/speed';
import { erases, useErases } from './erases';
import { Slider } from './ShinePanel';
import { playback, scenePick, session, useScenePick } from './store';
import { Icon, run, showToast } from './ui';

/** O que foi arrastado na prévia (px do projeto) vira uma área nova, ou o lugar novo de uma que já existe. */
export function eraseBoxAt(clipId: string, which: string, t: number, a: { x: number; y: number }, b: { x: number; y: number }): void {
  if (b.x - a.x < 2 && b.y - a.y < 2) {
    showToast('Arraste em volta do que apagar: um clique só não diz o tamanho.', true);
    return;
  }
  const area: [number, number][] = [
    [a.x, a.y],
    [Math.max(b.x, a.x + 2), Math.max(b.y, a.y + 2)],
  ];
  if (which !== 'nova') {
    const c = findClip(session.view, clipId);
    const old = c?.kind === 'video' ? c.erase?.find((e) => e.id === which) : undefined;
    // Fora do trecho dela, a área nova passa a valer deste quadro.
    const inside = c?.kind === 'video' && old && toSource(c, t) >= old.from - 1e-6 && toSource(c, t) < old.to;
    if (!inside) {
      showToast('Leve a agulha até um quadro em que esta área vale.', true);
      return;
    }
    const plan = [{ op: 'erase', clipId, id: which, area, at: t, to: toTimeline(c, old.to) }] as Op[];
    if (run(plan, 'Lugar do que foi apagado')) keepFrom(clipId, which, old.from);
    return;
  }
  run([{ op: 'erase', clipId, area, at: t }], 'Apagar do vídeo');
}

/** Mudar o lugar mede a área no quadro da agulha; o começo dela continua onde estava. */
function keepFrom(clipId: string, id: string, from: number): void {
  const c = findClip(session.view, clipId);
  if (c?.kind !== 'video' || !c.erase) return;
  run([{ op: 'setErase', clipId, items: c.erase.map((e) => (e.id === id ? { ...e, from } : e)) }], 'Lugar do que foi apagado');
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function EraseSection({ clip: c, time: t }: { clip: VideoClip; time: number }) {
  useErases();
  const pick = useScenePick();
  const p = session.view;
  const list = c.erase ?? [];
  const search = erases.search(c.id);
  const inside = t >= c.start && t < c.start + c.duration;
  const picking = pick?.layerId === c.id ? pick.erase : undefined;
  const fps = p.settings.fps;
  /** O quadro da linha do tempo em que um tempo do arquivo aparece. */
  const frameNo = (src: number) => Math.round(toTimeline(c, src) * fps);
  const items = (next: EraseItem[], label: string) => run([{ op: 'setErase', clipId: c.id, items: next.length ? next : null }], label);
  const change = (e: EraseItem, patch: Partial<EraseItem>, label: string) => items(list.map((x) => (x === e ? { ...x, ...patch } : x)), label);

  const find = async () => {
    const r = await erases.findFlashes(session.view, c);
    if (!r) return;
    if ('error' in r) return showToast(r.error, true);
    const now = findClip(session.view, c.id);
    if (now?.kind !== 'video') return;
    if (!r.length) return showToast('Nenhum risco que pisca neste vídeo.');
    if (run([{ op: 'setErase', clipId: c.id, items: [...(now.erase ?? []), ...r] }], 'Apagar riscos que piscam')) showToast(r.length === 1 ? 'Achei 1 risco e apaguei. Confira na lista.' : `Achei ${r.length} riscos e apaguei. Confira cada um na lista.`);
  };

  return (
    <div className="section" data-testid="erase-section">
      <h4 title="Um risco, uma mancha ou uma linha que aparece por poucos quadros. O vídeo original não muda.">Apagar do vídeo</h4>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <button
          className={`btn small ${picking === 'nova' ? 'on' : ''}`}
          disabled={!inside || in3D(c) || !!c.freeze}
          title={in3D(c) ? 'Desligue o 3D do vídeo para marcar' : c.freeze ? 'Apague no vídeo antes de congelar' : 'Pare no primeiro quadro em que o defeito aparece e arraste em volta dele na prévia'}
          onClick={() => scenePick.set(picking ? null : { layerId: c.id, videoId: c.id, erase: 'nova' })}
          data-testid="erase-pick"
        >
          {picking === 'nova' ? 'Arraste na prévia… (Esc)' : 'Marcar o que apagar'}
        </button>
        {search?.state === 'running' ? (
          <button className="btn small" onClick={() => erases.cancelSearch(c.id)} data-testid="erase-find-cancel">
            Procurando {pct(search.done)} · Parar
          </button>
        ) : (
          <button className="btn small" disabled={!!c.freeze} title="Procura linhas que atravessam a imagem por poucos quadros e apaga cada uma" onClick={() => void find()} data-testid="erase-find">
            Achar riscos que piscam
          </button>
        )}
      </div>
      {list.map((e) => {
        const st = erases.state(p, c, e);
        const src = toSource(c, t);
        const here = src >= e.from - 1e-6 && src < e.to - 1e-6;
        const [a, b] = [frameNo(e.from), Math.max(frameNo(e.from), frameNo(e.to) - 1)];
        const wide = Math.min(...e.area.map((q) => q[0])) <= 0.001 && Math.max(...e.area.map((q) => q[0])) >= 0.999;
        return (
          <div key={e.id} className={`erase-item ${e.off ? 'off' : ''} ${here ? 'here' : ''}`} data-testid="erase-item">
            <div className="row">
              <button className="btn small erase-go" title="Leva a agulha ao primeiro quadro" onClick={() => playback.seek(Math.min(c.start + c.duration, Math.max(c.start, toTimeline(c, e.from))))} data-testid="erase-go">
                {a === b ? `Quadro ${a}` : `Quadros ${a} a ${b}`}
              </button>
              <button className="btn small icon" title={e.off ? 'Apagar de novo' : 'Ver o vídeo como era'} onClick={() => items(list.map((x) => (x === e ? (({ off, ...rest }) => (off ? rest : { ...rest, off: true as const }))(x) : x)), e.off ? 'Apagar de novo' : 'Ver como era')} data-testid="erase-eye">
                {e.off ? Icon.eyeOff : Icon.eye}
              </button>
              <button className="btn small icon" title="Tirar da lista: o risco volta" onClick={() => run([{ op: 'erase', clipId: c.id, id: e.id, remove: true }])} data-testid="erase-remove">
                {Icon.trash}
              </button>
            </div>
            {!e.off && st?.phase === 'working' && (
              <p className="hint" data-testid="erase-state">
                Refazendo o pedaço… {pct(st.progress)}
              </p>
            )}
            {!e.off && st?.phase === 'failed' && (
              <p className="hint bad" data-testid="erase-state">
                {st.error}{' '}
                <button className="btn small" onClick={() => erases.retry(session.view)}>
                  Tentar de novo
                </button>
              </p>
            )}
            {!e.off && st?.phase === 'ready' && st.clean === 0 && (
              <p className="hint" data-testid="erase-state">
                Não há quadro limpo antes nem depois: completei só com o que está em volta.
              </p>
            )}
            {here && (
              <>
                <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <button
                    className="btn small"
                    title="O defeito some a partir deste quadro"
                    onClick={() => change(e, { from: src }, 'Começa aqui')}
                    data-testid="erase-from"
                  >
                    Começa aqui
                  </button>
                  <button className="btn small" title="O quadro da agulha é o último com o defeito" onClick={() => change(e, { to: toSource(c, t + 1 / fps) }, 'Acaba aqui')} data-testid="erase-to">
                    Acaba aqui
                  </button>
                  <button className="btn small" title={`Mais um quadro (até ${ERASE_MAX_SECONDS} s)`} onClick={() => run([{ op: 'erase', clipId: c.id, id: e.id, to: toTimeline(c, e.to) + 1 / fps }], 'Mais um quadro')} data-testid="erase-more">
                    + 1 quadro
                  </button>
                </div>
                <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <button className={`btn small ${picking === e.id ? 'on' : ''}`} disabled={in3D(c)} title="Arraste de novo em volta do defeito" onClick={() => scenePick.set(picking === e.id ? null : { layerId: c.id, videoId: c.id, erase: e.id })} data-testid="erase-move">
                    {picking === e.id ? 'Arraste… (Esc)' : 'Mudar o lugar'}
                  </button>
                  <button
                    className={`btn small ${wide ? 'on' : ''}`}
                    title="A área vai de um lado ao outro do vídeo (um risco deitado)"
                    onClick={() => {
                      const ys = e.area.map((q) => q[1]);
                      change(e, { area: [[0, Math.min(...ys)], [1, Math.max(...ys)]] }, 'De lado a lado');
                    }}
                    data-testid="erase-wide"
                  >
                    De lado a lado
                  </button>
                </div>
                <Slider label="Emenda macia" help="O quanto a borda da área se mistura com o vídeo em volta" value={e.soft ?? ERASE_SOFT} min={0} max={ERASE_SOFT_MAX} onCommit={(soft) => change(e, { soft }, 'Emenda macia')} onReset={() => change(e, { soft: undefined }, 'Emenda macia')} testId="erase-soft" />
              </>
            )}
          </div>
        );
      })}
      {list.length > 0 && !list.some((e) => toSource(c, t) >= e.from - 1e-6 && toSource(c, t) < e.to) && <p className="hint">Com a agulha num deles, dá para ajustar.</p>}
    </div>
  );
}
