// Curvas de keyframe: a galeria de curvas prontas (como no CapCut: S, passa e volta, mola...) e o editor
// da curva própria, com uma alça para o começo e outra para o fim do trecho. Usado na tela Motion 3D (barra
// dos Keyframes) e no ponto escolhido da tela Editar.

import { useEffect, useRef, useState } from 'react';
import { CURVE_Y_MAX, CURVE_Y_MIN, type Clip, type Curve, type Easing } from '../core/model';
import { ease as easeAt, handlesOf, keyframeSegment } from '../core/properties';
import { NumberField, run } from './ui';

/** As curvas da galeria, na ordem em que aparecem. */
export const CURVE_PRESETS: { ease: Easing; label: string; hint: string }[] = [
  { ease: 'linear', label: 'Linear', hint: 'Mesma velocidade do começo ao fim.' },
  { ease: 'easeInOut', label: 'Suave (S)', hint: 'Começa devagar, acelera no meio e chega devagar.' },
  { ease: 'strongInOut', label: 'S forte', hint: 'Um S mais marcado: quase parado nas pontas e rápido no meio.' },
  { ease: 'easeIn', label: 'Acelerar', hint: 'Sai devagar e chega rápido.' },
  { ease: 'easeOut', label: 'Desacelerar', hint: 'Sai rápido e chega devagar.' },
  { ease: 'softLand', label: 'Chegada longa', hint: 'Arranca logo e chega bem devagar, sem tranco. Boa para câmera e zoom.' },
  { ease: 'zoomEven', label: 'Zoom constante', hint: 'Para o Tamanho e o zoom da câmera: cresce sempre no mesmo ritmo, sem parecer que freia no fim.' },
  { ease: 'backOut', label: 'Passa e volta', hint: 'Passa um pouco do ponto e volta para ele.' },
  { ease: 'backIn', label: 'Recua e vai', hint: 'Recua um pouco antes de ir.' },
  { ease: 'backInOut', label: 'Recua e passa', hint: 'Recua antes de ir e passa do ponto antes de chegar.' },
  { ease: 'spring', label: 'Mola', hint: 'Passa do ponto, volta um pouco e assenta.' },
  { ease: 'elastic', label: 'Elástico', hint: 'Balança algumas vezes em volta do ponto.' },
  { ease: 'bounce', label: 'Pulo', hint: 'Chega e quica no ponto.' },
  { ease: 'hold', label: 'Segurar', hint: 'Fica parado e pula para o próximo valor.' },
];

export const EASE_LABEL: Record<Easing, string> = {
  ...(Object.fromEntries(CURVE_PRESETS.map((p) => [p.ease, p.label])) as Record<Easing, string>),
  custom: 'Personalizada',
};

type EaseValue = { ease: Easing; curve?: Curve };

/** Pontos (x, y) da curva de 0 a 1, com o valor final (o ponto seguinte) no fim. */
function samples(v: EaseValue, n = 48): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const x = i / n;
    out.push([x, i === n ? (v.ease === 'hold' ? 0 : 1) : v.ease === 'zoomEven' ? (Math.pow(5, x) - 1) / 4 : easeAt(v.ease, x, v.curve)]);
  }
  out.push([1, 1]);
  return out;
}

/** Desenho pequeno da curva (na galeria e no botão). */
export function CurveIcon({ value, w = 60, h = 38 }: { value: EaseValue; w?: number; h?: number }) {
  const lo = -0.5;
  const hi = 1.5;
  const px = 4;
  const X = (x: number) => px + x * (w - px * 2);
  const Y = (y: number) => h - 2 - ((y - lo) / (hi - lo)) * (h - 4);
  return (
    <svg className="curve-icon" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <line className="base" x1={X(0)} x2={X(1)} y1={Y(0)} y2={Y(0)} />
      <line className="base" x1={X(0)} x2={X(1)} y1={Y(1)} y2={Y(1)} />
      <polyline points={samples(value).map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(' ')} />
      <circle cx={X(0)} cy={Y(0)} r={2} />
      <circle cx={X(1)} cy={Y(1)} r={2} />
    </svg>
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Editor da curva própria: o trecho vai do começo (embaixo, à esquerda) à chegada (em cima, à direita).
 * A bolinha do começo diz como a animação sai do ponto; a do fim, como chega no seguinte. Acima da linha
 * de cima passa do ponto; abaixo da de baixo, recua.
 */
export function CurveEditor({ value, onCommit }: { value: EaseValue; onCommit: (c: Curve) => void }) {
  const W = 248;
  const H = 196;
  const lo = -0.7;
  const hi = 1.7;
  const pad = 18;
  const X = (x: number) => pad + x * (W - pad * 2);
  const Y = (y: number) => H - 8 - ((y - lo) / (hi - lo)) * (H - 16);
  const [live, setLive] = useState<{ which: 0 | 1; c: Curve } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const c = live?.c ?? handlesOf(value);
  const shown: EaseValue = live ? { ease: 'custom', curve: live.c } : value;
  const at = (e: React.PointerEvent): [number, number] => {
    const r = svg.current!.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * W;
    const sy = ((e.clientY - r.top) / r.height) * H;
    const x = Math.min(1, Math.max(0, (sx - pad) / (W - pad * 2)));
    const y = Math.min(Math.min(hi, CURVE_Y_MAX), Math.max(Math.max(lo, CURVE_Y_MIN), lo + ((H - 8 - sy) / (H - 16)) * (hi - lo)));
    return [round2(x), round2(y)];
  };
  const handle = (which: 0 | 1) => {
    const hx = which === 0 ? c[0] : c[2];
    const hy = which === 0 ? c[1] : c[3];
    return (
      <g key={which}>
        <line className="arm" x1={X(which)} y1={Y(which)} x2={X(hx)} y2={Y(hy)} />
        <circle
          className={`knob ${live?.which === which ? 'on' : ''}`}
          cx={X(hx)}
          cy={Y(hy)}
          r={8}
          data-testid={which === 0 ? 'curve-handle-start' : 'curve-handle-end'}
          onPointerDown={(e) => {
            e.stopPropagation();
            (e.currentTarget as Element).setPointerCapture(e.pointerId);
            setLive({ which, c: [...c] as Curve });
          }}
          onPointerMove={(e) => {
            if (!live || live.which !== which) return;
            const [x, y] = at(e);
            const n = [...live.c] as Curve;
            if (which === 0) (n[0] = x), (n[1] = y);
            else (n[2] = x), (n[3] = y);
            setLive({ which, c: n });
          }}
          onPointerUp={() => {
            if (live) onCommit(live.c);
            setLive(null);
          }}
        />
      </g>
    );
  };
  return (
    <div className="curve-editor">
      <svg ref={svg} width={W} height={H} viewBox={`0 0 ${W} ${H}`} data-testid="curve-editor">
        <rect className="box" x={X(0)} y={Y(1)} width={X(1) - X(0)} height={Y(0) - Y(1)} />
        <text className="lbl" x={X(1)} y={Y(1) - 6} textAnchor="end">
          fim
        </text>
        <text className="lbl" x={X(0)} y={Y(0) + 14}>
          começo
        </text>
        <polyline className="curve" points={samples(shown, 80).map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(' ')} />
        <circle className="end" cx={X(0)} cy={Y(0)} r={4} />
        <circle className="end" cx={X(1)} cy={Y(1)} r={4} />
        {handle(0)}
        {handle(1)}
      </svg>
      <div className="curve-numbers">
        {(['Começo: tempo', 'Começo: valor', 'Fim: tempo', 'Fim: valor'] as const).map((label, i) => (
          <label key={label} title={i % 2 ? `De ${CURVE_Y_MIN} a ${CURVE_Y_MAX}: 0 é o valor do começo e 1 o do fim` : 'De 0 (começo do trecho) a 1 (fim)'}>
            {label}
            <NumberField
              value={c[i]}
              min={i % 2 ? CURVE_Y_MIN : 0}
              max={i % 2 ? CURVE_Y_MAX : 1}
              step={0.01}
              digits={2}
              testId={`curve-number-${i}`}
              onCommit={(v) => {
                const n = [...c] as Curve;
                n[i] = v;
                onCommit(n);
              }}
            />
          </label>
        ))}
      </div>
      <p className="hint">Arraste as bolinhas amarelas para ajustar o trecho. A da esquerda muda o começo e a da direita muda a chegada. Acima da linha de cima a animação passa do ponto. Abaixo da linha de baixo, recua.</p>
    </div>
  );
}

/**
 * Botão com a curva atual que abre a galeria e o editor. `onPick` aplica uma curva pronta e `onCurve` a
 * curva própria (cada um é um passo de desfazer).
 */
export function CurvePicker({
  value,
  onPick,
  onCurve,
  scope,
  up = false,
  inline = false,
  disabled = false,
  even,
  only,
}: {
  /** Só estas curvas aparecem na galeria (a Onda em círculo não usa as que ficam paradas). */
  only?: Easing[];
  /** No Tamanho e no zoom da câmera: o zoom no mesmo ritmo junto com a curva escolhida (o botão embaixo da galeria). */
  even?: { on: boolean; set: (on: boolean) => void };
  value: EaseValue;
  onPick: (e: Easing, label: string) => void;
  onCurve: (c: Curve) => void;
  /** Para quem vale: "o ponto escolhido" ou "todos os pontos da camada". */
  scope: string;
  up?: boolean;
  /** Abre embaixo do botão, no fluxo do painel (no painel estreito da tela Editar), sem fechar ao clicar fora. */
  inline?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || inline) return;
    const down = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open, inline]);
  return (
    <div className="curve-picker" ref={box}>
      <button className={`curve-btn ${open ? 'on' : ''}`} disabled={disabled} onClick={() => setOpen(!open)} data-testid="curve-picker" title={`Curva para ${scope}`}>
        <CurveIcon value={value} w={40} h={22} />
        <span>
          {EASE_LABEL[value.ease]}
          {even?.on && value.ease !== 'zoomEven' && value.ease !== 'hold' ? ' + zoom constante' : ''}
        </span>
        <span className="caret">▾</span>
      </button>
      {open && (
        <div className={`curve-pop ${up ? 'up' : ''} ${inline ? 'inline' : ''}`} data-testid="curve-pop">
          <div className="curve-pop-head">
            <strong>Curva</strong>
            <span className="hint">vale para {scope}</span>
            <button className="btn ghost small" onClick={() => setOpen(false)} aria-label="Fechar">
              ✕
            </button>
          </div>
          <div className="curve-pop-body">
            <div className="curve-grid">
              {CURVE_PRESETS.filter((p) => !only || only.includes(p.ease)).map((p) => (
                <button key={p.ease} className={`curve-tile ${value.ease === p.ease ? 'on' : ''}`} title={p.hint} onClick={() => onPick(p.ease, p.label)} data-testid={`ease-${p.ease}`}>
                  <CurveIcon value={{ ease: p.ease }} />
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
            <CurveEditor value={value} onCommit={onCurve} />
          </div>
          {even && value.ease !== 'zoomEven' && value.ease !== 'hold' && (
            <div className="curve-even">
              <button
                className={`btn small ${even.on ? 'on' : ''}`}
                aria-pressed={even.on}
                title="O zoom cresce na mesma proporção a cada instante, e a curva escolhida só diz quando ele anda mais depressa ou mais devagar. Sem isto, um zoom grande parece correr no começo e arrastar no fim. A Posição X e Y do mesmo trecho acompanham."
                onClick={() => even.set(!even.on)}
                data-testid="curve-even"
              >
                Zoom constante com esta curva
              </button>
              <span className="hint">{even.on ? 'ligado neste trecho' : 'para o Tamanho ir de 7 para 2 sem parecer que freia'}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Edita a curva do trecho que o ponto selecionado inicia ou encerra. */
export function SegmentCurvePicker({ clip, prop, keyframeId, up, inline }: { clip: Clip; prop: string; keyframeId: string; up?: boolean; inline?: boolean }) {
  const segment = keyframeSegment(clip.props[prop]?.keyframes ?? [], keyframeId);
  if (!segment) return <span className="hint">Sem trecho de animação.</span>;
  const { from, direction } = segment;
  const update = (change: { ease: Easing } | { curve: Curve } | { even: boolean }, label: string) =>
    run([{ op: 'setKeyframe', clipId: clip.id, prop, keyframeId: from.id, t: from.t, v: from.v, ...change }], `Curva: ${label}`);
  const canEven = (prop === 'scale' || prop === 'zoom') && from.v > 0 && segment.to.v > 0;
  return (
    <CurvePicker
      key={`${segment.from.id}:${segment.to.id}`}
      value={from}
      up={up}
      inline={inline}
      scope={direction === 'incoming' ? 'o trecho desde o ponto anterior' : 'o trecho até o próximo ponto'}
      onPick={(ease, label) => update({ ease }, label)}
      onCurve={(curve) => update({ curve }, 'personalizada')}
      even={canEven ? { on: !!from.even, set: (on) => update({ even: on }, on ? 'zoom constante' : 'zoom comum') } : undefined}
    />
  );
}
