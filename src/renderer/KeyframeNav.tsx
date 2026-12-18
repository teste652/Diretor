// As setinhas ◀ ▶ em volta do ◆ de uma propriedade (Tamanho, Posição, Giro, Opacidade, Volume, Força, máscara, 3D...):
// levam a agulha ao keyframe anterior ou ao próximo só daquela propriedade, para ver e mexer no ponto certo. Sem
// keyframes, ficam escondidas, mas o lugar fica guardado (os ◆ das linhas continuam alinhados e o ◆ não foge do mouse
// quando ganha o primeiro ponto). As teclas [ e ] pulam entre todos os keyframes do clipe (jumpKeyframe).

import type { ReactNode } from 'react';
import { keyNeighbors } from '../core/keyframeJump';
import type { Clip } from '../core/model';
import { playback, setCompare } from './store';

/** Leva a agulha a uma parada de keyframe (no "Antes", primeiro volta para o "Depois", onde estão os pontos). */
export function goToKeyStop(to: number): void {
  setCompare(false);
  playback.seek(to);
}

export function KeyframeNav({
  clip: c,
  props,
  time,
  label,
  testId,
  children,
}: {
  clip: Clip;
  props: readonly string[];
  /** A agulha (tempo da linha do tempo). */
  time: number;
  /** O nome da propriedade na dica (ex.: "Tamanho"). */
  label: string;
  /** Base dos ids de teste: `${testId}-prev` e `${testId}-next`. */
  testId?: string;
  /** O ◆. */
  children: ReactNode;
}) {
  const animated = props.some((p) => (c.props[p]?.keyframes.length ?? 0) > 0);
  const { prev, next } = animated ? keyNeighbors([c], time, props) : {};
  return (
    <span className={`kf-nav ${animated ? 'on' : ''}`}>
      <button
        type="button"
        className="kf-jump"
        disabled={prev === undefined}
        title={`Keyframe anterior (${label})`}
        aria-label={`Keyframe anterior (${label})`}
        onClick={() => prev !== undefined && goToKeyStop(prev)}
        data-testid={testId ? `${testId}-prev` : undefined}
      >
        <svg viewBox="0 0 8 10" aria-hidden="true">
          <path d="M7 1 1 5l6 4z" />
        </svg>
      </button>
      {children}
      <button
        type="button"
        className="kf-jump"
        disabled={next === undefined}
        title={`Próximo keyframe (${label})`}
        aria-label={`Próximo keyframe (${label})`}
        onClick={() => next !== undefined && goToKeyStop(next)}
        data-testid={testId ? `${testId}-next` : undefined}
      >
        <svg viewBox="0 0 8 10" aria-hidden="true">
          <path d="M1 1l6 4-6 4z" />
        </svg>
      </button>
    </span>
  );
}
