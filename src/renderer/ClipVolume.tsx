// A barrinha de Volume de um pedaço (vídeo ou música), com o valor em dB e o losango ◆ de ponto. Fica em
// Propriedades, na tela Editar, e no bloco "Volume do pedaço" da tela Áudio, ao lado do mixer. É o mesmo volume
// da linha amarela: enquanto um dos dois é arrastado, o outro, a onda e o número acompanham ao vivo.
import { useEffect, useState } from 'react';
import type { MediaClip } from '../core/model';
import { clipLocalTime } from '../core/properties';
import { chosenSounds, clampVolume, fmtVolume, shiftVolume, shiftVolumeOps, toZero, VOLUME_MAX, VOLUME_MIN, VOLUME_STEP, volumeAt, volumeKeyframeOp, volumeOf, volumeOps, withVolumeAt } from '../core/audio/clipVolume';
import { liveVolume, useLiveVolume } from './liveVolume';
import { KeyframeNav } from './KeyframeNav';
import { session } from './store';
import { run } from './ui';
import './clip-volume.css';

/** As teclas que mexem na barrinha em foco: ficam com ela (não andam com a agulha nem mexem no clipe). */
const SLIDER_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);
/** As setinhas ◀ ▶ do volume pulam só entre os pontos dele. */
const VOLUME_PROP = ['volume'];

/**
 * A barrinha (−60 "sem som" a +12 dB, passo 0,5; clique duplo volta a 0 dB), o valor e o ◆. Sem pontos, ela muda
 * o volume do pedaço todo; com pontos, muda o ponto no tempo da agulha (ou cria um ali). O valor só é gravado ao
 * soltar: um passo só no Ctrl+Z.
 *
 * Com vários sons escolhidos e este entre eles, todos mudam na mesma quantidade, com os pontos de cada um: a diferença
 * entre eles fica como estava.
 */
export function ClipVolumeSlider({ clip: c, time, testId = 'clip-volume', points = true }: { clip: MediaClip; time: number; testId?: string; /** Com o losango ◆ de ponto. */ points?: boolean }) {
  const live = useLiveVolume(c.id);
  const [drag, setDrag] = useState<number | null>(null);
  const ap = volumeOf(c);
  const local = clipLocalTime(c, time);
  const stored = volumeAt(ap, local);
  const chosen = chosenSounds(session.view, session.selection.clipIds);
  const all = chosen.length > 1 && chosen.some((x) => x.id === c.id) ? chosen : null;
  // A linha amarela (ou a outra barrinha deste som) sendo arrastada: esta mostra o valor dela neste tempo.
  const shown = drag ?? (live ? volumeAt(live.volume, local).value : stored.value);
  // Trocou de pedaço no meio (ou a barrinha sumiu): o ao vivo não fica preso.
  useEffect(() => () => liveVolume.clear(c.id, 'slider'), [c.id]);

  const preview = (v: number) => {
    setDrag(v);
    if (!all) return liveVolume.set({ clipId: c.id, volume: withVolumeAt(ap, local, v), from: 'slider' });
    const moved = (x: MediaClip) => ({ clipId: x.id, volume: shiftVolume(volumeOf(x), v - stored.value), from: 'slider' as const });
    liveVolume.set(moved(c), all.filter((x) => x.id !== c.id).map(moved));
  };
  const save = (v: number) => {
    if (Math.abs(v - stored.value) > 1e-6) run(all ? shiftVolumeOps(all, () => v - stored.value) : volumeOps(c, local, v), all ? `Volume de ${all.length} sons` : 'Volume');
    setDrag(null);
    liveVolume.clear(c.id, 'slider');
  };
  const reset = () => {
    if (!all) return save(0);
    const ops = shiftVolumeOps(all, toZero);
    if (ops.length) run(ops, `Volume de ${all.length} sons`);
    setDrag(null);
    liveVolume.clear(c.id, 'slider');
  };
  const commit = () => {
    if (drag !== null) save(drag);
  };
  const hot = shown > 0;
  const animated = ap.keyframes.length > 0;
  return (
    <div className={`clip-volume ${animated ? 'animated' : ''}`} data-testid={testId}>
      <input
        className="clip-volume-range"
        type="range"
        min={VOLUME_MIN}
        max={VOLUME_MAX}
        step={VOLUME_STEP}
        value={shown}
        aria-label="Volume do pedaço"
        aria-valuetext={fmtVolume(shown)}
        style={{ '--fill': (shown - VOLUME_MIN) / (VOLUME_MAX - VOLUME_MIN) } as React.CSSProperties}
        onChange={(e) => preview(clampVolume(Number(e.target.value)))}
        onPointerUp={commit}
        onPointerCancel={commit}
        onKeyUp={commit}
        onBlur={commit}
        onKeyDown={(e) => SLIDER_KEYS.has(e.key) && e.stopPropagation()}
        onDoubleClick={reset}
        title={
          all
            ? `Arraste para mudar o volume dos ${all.length} sons escolhidos: todos sobem ou descem o mesmo tanto. Clique duplo: todos em 0 dB.`
            : animated
            ? 'Arraste para mudar o volume no ponto do tempo da agulha (cria um ponto ali, se não houver). Clique duplo: 0 dB.'
            : 'Arraste para mudar o volume deste pedaço (só dele). Clique duplo volta a 0 dB. O ◆ põe um ponto, para o volume mudar com o tempo.'
        }
        data-testid={`${testId}-range`}
      />
      <span className={`clip-volume-value ${hot ? 'hot' : ''}`} data-testid={`${testId}-value`}>
        {fmtVolume(shown)}
      </span>
      {points && <KeyframeNav clip={c} props={VOLUME_PROP} time={time} label="Volume" testId={`${testId}-kf`}>
        <button
          className={`kf-btn ${stored.keyframe ? 'has' : animated ? 'animated' : ''}`}
          title={stored.keyframe ? 'Remover o ponto do volume neste tempo' : 'Pôr um ponto do volume neste tempo (com dois pontos, o volume muda de um para o outro)'}
          onClick={() => run([volumeKeyframeOp(c, local)], stored.keyframe ? 'Remover ponto do volume' : 'Ponto do volume')}
          data-testid={`${testId}-kf`}
        >
          <span className="dia" />
        </button>
      </KeyframeNav>}
    </div>
  );
}

/** Vários sons escolhidos: o volume de todos, em cima das propriedades do primeiro. */
export function ManySounds({ time }: { time: number }) {
  const list = chosenSounds(session.view, session.selection.clipIds);
  if (list.length < 2) return null;
  return (
    <div className="multi-panel" data-testid="multi-sounds">
      <strong>{list.length} sons escolhidos</strong>
      <div className="field">
        <label title="Todos sobem ou descem o mesmo tanto: a diferença entre eles fica como está. O número é o do primeiro.">Volume de todos</label>
        <ClipVolumeSlider key={list[0].id} clip={list[0]} time={time} testId="multi-volume" points={false} />
      </div>
    </div>
  );
}
