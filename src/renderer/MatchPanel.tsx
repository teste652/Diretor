import { useEffect, useState, useSyncExternalStore } from 'react';
import { MATCH_LIMITS, MATCH_TIME, matchBlocked, type MatchLayerOp, matchTargets, planMatch } from '../core/matchLayer';
import { type Clip, type Curve, type Easing, clipLabel } from '../core/model';
import { isGroup } from '../core/attach';
import { CurvePicker } from './CurvePicker';
import { layerPick } from './layerPick';
import { Slider } from './ShinePanel';
import { fmtTime, playback, session } from './store';
import { NumberField, run, showToast } from './ui';

type Options = Required<Pick<MatchLayerOp, 'duration' | 'reverse' | 'corners' | 'turn' | 'motionBlur' | 'hideOther'>> & { ease: Easing; curve?: Curve };
/** As escolhas valem para a próxima camada também (até fechar o app). */
let last: Options = { duration: MATCH_TIME, ease: 'easeInOut', reverse: false, corners: true, turn: true, motionBlur: 0, hideOther: true };

const nameOf = (c: Clip) => ((c.kind === 'title' || c.kind === 'caption') && c.text.replace(/\s+/g, ' ').trim()) || clipLabel(c) || c.id;

/** Virar outra camada: abre em tela cheia, ou vai até o lugar, o tamanho, o giro e os cantos de outra. */
export function MatchSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  const [o, setO] = useState(last);
  const [more, setMore] = useState(false);
  const picking = useSyncExternalStore(layerPick.subscribe, layerPick.get);
  const [from, setFrom] = useState(0);
  const mine = picking?.id === c.id;
  useEffect(() => () => layerPick.cancel(), []);
  useEffect(() => {
    if (!mine) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      layerPick.cancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mine]);
  if (!(c.kind === 'image' || c.kind === 'video' || c.kind === 'shape') || isGroup(c)) return null;
  const blocked = matchBlocked(session.view, c);
  const change = (patch: Partial<Options>) => setO((last = { ...o, ...patch }));
  const go = (to: string, at: number) => {
    const { ease, curve, motionBlur, ...rest } = last;
    const op: MatchLayerOp = { op: 'matchLayer', clipId: c.id, to, at, ...rest, ...(ease === 'custom' && curve ? { curve } : { ease }), ...(motionBlur ? { motionBlur } : {}) };
    const plan = planMatch(session.view, op);
    if ('error' in plan) return showToast(plan.error, true);
    if (run([op]) && plan.warnings.length) showToast(plan.warnings.join(' '));
  };
  const start = () => {
    const at = playback.get().time;
    setFrom(at);
    layerPick.start({ id: c.id, allowed: new Set(matchTargets(session.view, c).map((x) => x.id)), onPick: (id) => go(id, at) });
  };
  const yes = (k: 'corners' | 'turn' | 'hideOther', label: string, help: string) => (
    <div className="field">
      <label title={help}>{label}</label>
      <button className={`btn small ${o[k] ? 'on' : ''}`} aria-pressed={o[k]} onClick={() => change({ [k]: !o[k] })} data-testid={`match-${k}`}>
        {o[k] ? 'Sim' : 'Não'}
      </button>
    </div>
  );
  return (
    <div className="section" data-testid="match-section">
      <h4 title="A camada abre, ou vai até o lugar de outra, com posição, tamanho, giro e cantos animados">Virar outra camada</h4>
      {blocked ? (
        <p className="hint">{blocked}</p>
      ) : (
        <>
          <div className="row wrap">
            <button className="btn small" title={`Começa na agulha (${fmtTime(t)})`} onClick={() => go('frame', playback.get().time)} data-testid="match-frame">
              {o.reverse ? 'Sair da tela cheia' : 'Abrir em tela cheia'}
            </button>
            <button className={`btn small ${mine ? 'on' : ''}`} title="Clique aqui e depois na outra camada" onClick={() => (mine ? layerPick.cancel() : start())} data-testid="match-pick">
              {o.reverse ? 'Sair de outra camada' : 'Ir até outra camada'}
            </button>
            <button className="btn ghost small" aria-expanded={more} onClick={() => setMore(!more)} data-testid="match-more">
              {more ? 'Menos' : 'Ajustes'}
            </button>
          </div>
          {mine && (
            <div className="field" style={{ gridTemplateColumns: '1fr' }}>
              <span className="hint">Clique na outra camada. Se ela aparece só depois, ande com a agulha antes (a animação começa em {fmtTime(from)}).</span>
              <select className="input" value="" onChange={(e) => layerPick.pick([e.target.value])} data-testid="match-list">
                <option value="" disabled>
                  Ou escolha pelo nome
                </option>
                {matchTargets(session.view, c).map((x) => (
                  <option key={x.id} value={x.id}>
                    {nameOf(x).slice(0, 40)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {more && (
            <>
              <div className="field">
                <label title="Ir até lá, ou começar lá e chegar ao lugar desta camada">Sentido</label>
                <div className="row">
                  <button className={`btn small ${o.reverse ? '' : 'on'}`} aria-pressed={!o.reverse} onClick={() => change({ reverse: false })} data-testid="match-go">
                    Ir até lá
                  </button>
                  <button className={`btn small ${o.reverse ? 'on' : ''}`} aria-pressed={o.reverse} onClick={() => change({ reverse: true })} data-testid="match-reverse">
                    Sair de lá
                  </button>
                </div>
              </div>
              <div className="field">
                <label title="Quanto a animação leva (s)">Duração</label>
                <NumberField value={o.duration} min={MATCH_LIMITS.duration[0]} max={MATCH_LIMITS.duration[1]} step={0.05} digits={2} testId="match-duration" onCommit={(duration) => change({ duration })} />
              </div>
              <div className="field curve-field">
                <label title="O ritmo do movimento">Curva</label>
                <CurvePicker inline scope="a próxima animação" value={{ ease: o.ease, ...(o.curve ? { curve: o.curve } : {}) }} onPick={(ease) => change({ ease, curve: undefined })} onCurve={(curve) => change({ ease: 'custom', curve })} />
              </div>
              {yes('corners', 'Igualar os cantos', 'Os cantos ficam redondos (ou retos) como os do destino')}
              {yes('turn', 'Igualar o giro', 'A camada gira até ficar inclinada como o destino')}
              {yes('hideOther', 'Trocar no fim', 'No quadro da troca, uma some e a outra aparece no lugar')}
              <Slider label="Rastro ao andar" help="Desfoque de movimento desta camada (50 é o de cinema)" value={o.motionBlur} min={0} max={100} unit="%" onCommit={(motionBlur) => change({ motionBlur })} testId="match-blur" />
            </>
          )}
        </>
      )}
    </div>
  );
}
