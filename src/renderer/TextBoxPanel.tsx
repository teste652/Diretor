import { LAST_IN } from '../core/time';
import { useState } from 'react';
import { stayPut } from '../core/arrange';
import type { Clip, TextStyle } from '../core/model';
import { applyOps, type Op } from '../core/operations';
import { BOX_LIMITS, boxCorners, boxPad, DEFAULT_BOX_SHADOW, GROW_TIME, type TextBox, type TextTail } from '../core/textBox';
import { session } from './store';
import { ColorField, NumberField, run, toHex } from './ui';

type TextClip = Extract<Clip, { kind: 'title' | 'caption' }>;
/** O que se manda para mudar a caixa: uma chave em null volta ao padrão dela. */
type BoxPatch = { [K in keyof TextBox]?: TextBox[K] | null };

const TAILS: [string, string, TextTail['side'], TextTail['at']][] = [
  ['↖', 'Rabicho à esquerda, em cima', 'left', 'top'],
  ['↗', 'Rabicho à direita, em cima', 'right', 'top'],
  ['↙', 'Rabicho à esquerda, embaixo', 'left', 'bottom'],
  ['↘', 'Rabicho à direita, embaixo', 'right', 'bottom'],
];
const CORNERS = ['Em cima à esquerda', 'Em cima à direita', 'Embaixo à direita', 'Embaixo à esquerda'];

/** Caixa do texto: o fundo que cresce com a frase (folga, cantos, rabicho, largura máxima, contorno, sombra). */
export function TextBoxSection({ clip: c, time: t }: { clip: TextClip; time: number }) {
  const st = c.style;
  const b = st.box ?? {};
  const [each, setEach] = useState(Array.isArray(b.radius));
  const [more, setMore] = useState(false);
  const title = c.kind === 'title';
  const on = !!st.background || !!b.stroke;
  const at = Math.min(c.start + c.duration - LAST_IN, Math.max(c.start, t));
  /** Muda sem tirar a caixa do lugar (trocar o lado preso, ligar a caixa num título preso na esquerda). */
  const keep = (set: Record<string, unknown>, label: string) => {
    const op = { op: 'updateClip', clipId: c.id, set } as Op;
    const next = applyOps(session.view, [op]).project;
    run([op, ...(title ? stayPut(session.view, next, c.id, at) : [])], label);
  };
  const style = (patch: Partial<TextStyle>, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { style: patch } }] as Op[], label);
  const box = (patch: BoxPatch, label: string) => (st.box ? style({ box: patch as TextBox }, label) : keep({ style: { box: patch } }, label));
  const num = (k: 'padX' | 'padY' | 'maxWidth' | 'minWidth' | 'minHeight' | 'corner' | 'head', label: string, help: string, value: number) => (
    <div className="prop-row">
      <label title={help}>{label}</label>
      <NumberField value={value} min={BOX_LIMITS[k][0]} max={BOX_LIMITS[k][1]} step={1} digits={0} testId={`box-${k}`} onCommit={(v) => box({ [k]: v } as BoxPatch, label)} />
    </div>
  );
  const [padX, padY] = boxPad(st);
  const corners = boxCorners(st);
  const typed = c.textFx?.in?.effect === 'typewriter' || c.textFx?.out?.effect === 'backspace';
  const side = title ? (c.anchor ?? 'center') : 'center';
  return (
    <div className="section" data-testid="box-section">
      <h4 title="O fundo do texto, que cresce sozinho com a frase">Caixa do texto</h4>
      <div className="field">
        <label title="A cor atrás do texto">Fundo</label>
        <div className="row">
          <ColorField value={toHex(st.background || '#000000')} onCommit={(v) => style({ background: v }, 'Fundo do texto')} />
          <button className={`btn ${st.background ? 'on' : ''}`} aria-pressed={!!st.background} onClick={() => style({ background: st.background ? '' : 'rgba(0,0,0,0.55)' }, 'Fundo do texto')} data-testid="box-fill">
            {st.background ? 'Com' : 'Sem'}
          </button>
        </div>
      </div>
      {on && (
        <>
          {num('padX', 'Folga dos lados', 'Espaço entre o texto e a borda da caixa, nos lados (px)', Math.round(padX))}
          {num('padY', 'Folga em cima e embaixo', 'Espaço entre o texto e a borda da caixa, em cima e embaixo (px)', Math.round(padY))}
          {each ? (
            CORNERS.map((name, i) => (
              <div className="prop-row" key={name}>
                <label title="Quanto este canto é redondo (px)">{name}</label>
                <NumberField value={Math.round(corners[i])} min={0} max={200} step={1} digits={0} testId={`box-corner-${i}`} onCommit={(v) => box({ radius: corners.map((r, j) => (j === i ? v : r)) as [number, number, number, number] }, 'Cantos da caixa')} />
              </div>
            ))
          ) : (
            <div className="prop-row">
              <label title="Quanto os cantos são redondos (px)">Cantos</label>
              <NumberField value={Math.round(corners[0])} min={0} max={200} step={1} digits={0} testId="box-radius" onCommit={(v) => box({ radius: v }, 'Cantos da caixa')} />
              <button className="btn ghost small" title="Um valor para cada canto" onClick={() => setEach(true)} data-testid="box-corners-each">
                Separar
              </button>
            </div>
          )}
          {num('maxWidth', 'Largura máxima', 'A caixa para de alargar aqui e o texto passa para a linha de baixo (px). 0: sem limite', b.maxWidth ?? 0)}
          {title && (
            <>
              <div className="field">
                <label title="O outro lado fica parado quando a frase muda">Cresce para o lado</label>
                <div className="row wrap">
                  {(
                    [
                      ['right', '← Esq.', 'para a esquerda'],
                      ['center', 'Do meio', 'dos dois lados'],
                      ['left', 'Dir. →', 'para a direita'],
                    ] as const
                  ).map(([v, label, name]) => (
                    <button key={v} className={`btn small ${side === v ? 'on' : ''}`} aria-pressed={side === v} title={`Cresce ${name}`} onClick={() => keep({ anchor: v === 'center' ? null : v }, `A caixa cresce ${name}`)} data-testid={`box-side-${v}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label title="O outro lado fica parado quando a frase ganha uma linha">Cresce na altura</label>
                <div className="row wrap">
                  {(
                    [
                      ['up', '↑ Cima', 'para cima'],
                      [null, 'Do meio', 'para cima e para baixo'],
                      ['down', '↓ Baixo', 'para baixo'],
                    ] as const
                  ).map(([v, label, name]) => (
                    <button key={label} className={`btn small ${(b.grow ?? null) === v ? 'on' : ''}`} aria-pressed={(b.grow ?? null) === v} title={`Cresce ${name}`} onClick={() => keep({ style: { box: { grow: v } } }, `A caixa cresce ${name}`)} data-testid={`box-grow-${v ?? 'middle'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          <div className="field">
            <label title="A pontinha do balão de conversa">Rabicho</label>
            <div className="row wrap">
              <button className={`btn small ${b.tail ? '' : 'on'}`} aria-pressed={!b.tail} onClick={() => box({ tail: null }, 'Tirar o rabicho')} data-testid="box-tail-none">
                Sem
              </button>
              {TAILS.map(([ico, label, s, a]) => {
                const mine = b.tail?.side === s && b.tail.at === a;
                return (
                  <button key={ico} className={`btn small ${mine ? 'on' : ''}`} aria-pressed={mine} title={label} onClick={() => box({ tail: { side: s, at: a, size: b.tail?.size ?? Math.max(10, Math.round(st.fontSize * 0.55)) } }, label)} data-testid={`box-tail-${s}-${a}`}>
                    {ico}
                  </button>
                );
              })}
            </div>
          </div>
          {b.tail && (
            <div className="prop-row">
              <label title="Altura do rabicho (px)">Tamanho do rabicho</label>
              <NumberField value={b.tail.size} min={4} max={200} step={1} digits={0} testId="box-tail-size" onCommit={(size) => box({ tail: { ...b.tail!, size } }, 'Tamanho do rabicho')} />
            </div>
          )}
          {typed && (
            <div className="field">
              <label title="A caixa cresce conforme as letras aparecem e encolhe quando elas somem">Acompanhar a digitação</label>
              <div className="row">
                <button className={`btn small ${b.typing ? 'on' : ''}`} aria-pressed={!!b.typing} onClick={() => box({ typing: !b.typing }, 'Acompanhar a digitação')} data-testid="box-typing">
                  {b.typing ? 'Sim' : 'Não'}
                </button>
                {b.typing && <NumberField value={b.growTime ?? GROW_TIME} min={0} max={1} step={0.02} digits={2} title="Quanto a caixa leva para crescer (s)" testId="box-grow-time" onCommit={(growTime) => box({ growTime }, 'Tempo do crescimento')} />}
              </div>
            </div>
          )}
          <button className="btn ghost small" onClick={() => setMore(!more)} aria-expanded={more} data-testid="box-more">
            {more ? 'Menos ajustes' : 'Contorno, sombra e tamanho mínimo'}
          </button>
          {more && (
            <>
              <div className="field">
                <label title="Uma linha em volta da caixa">Contorno</label>
                <div className="row stroke-row">
                  <ColorField value={toHex(b.stroke || '#ffffff')} onCommit={(stroke) => box({ stroke }, 'Contorno da caixa')} />
                  <button className={`btn ${b.stroke ? 'on' : ''}`} aria-pressed={!!b.stroke} onClick={() => box(b.stroke ? { stroke: null, strokeWidth: null } : { stroke: '#ffffff', strokeWidth: 3 }, 'Contorno da caixa')} data-testid="box-stroke">
                    {b.stroke ? 'Com' : 'Sem'}
                  </button>
                  {b.stroke && <NumberField value={b.strokeWidth ?? 3} min={0} max={40} step={0.5} digits={1} title="Espessura do contorno (px)" testId="box-stroke-width" onCommit={(strokeWidth) => box({ strokeWidth }, 'Espessura do contorno da caixa')} />}
                </div>
              </div>
              <div className="field">
                <label title="Uma sombra só da caixa, sem as letras">Sombra da caixa</label>
                <div className="row">
                  <ColorField value={toHex(b.shadow?.color ?? '#000000')} onCommit={(color) => box({ shadow: { ...DEFAULT_BOX_SHADOW, ...b.shadow, color } }, 'Sombra da caixa')} />
                  <button className={`btn ${b.shadow ? 'on' : ''}`} aria-pressed={!!b.shadow} onClick={() => box({ shadow: b.shadow ? null : { ...DEFAULT_BOX_SHADOW } }, 'Sombra da caixa')} data-testid="box-shadow">
                    {b.shadow ? 'Com' : 'Sem'}
                  </button>
                </div>
              </div>
              {b.shadow &&
                (
                  [
                    ['power', 'Força (%)', 0, 100],
                    ['blur', 'Maciez', 0, 400],
                    ['x', 'Para o lado', -500, 500],
                    ['y', 'Para baixo', -500, 500],
                  ] as const
                ).map(([k, label, min, max]) => (
                  <div className="prop-row" key={k}>
                    <label>{label}</label>
                    <NumberField value={b.shadow![k]} min={min} max={max} step={1} digits={0} testId={`box-shadow-${k}`} onCommit={(v) => box({ shadow: { ...b.shadow!, [k]: v } }, `Sombra da caixa: ${label.toLowerCase()}`)} />
                  </div>
                ))}
              {num('minWidth', 'Largura mínima', 'A caixa nunca fica mais estreita que isto (px). 0: sem limite', b.minWidth ?? 0)}
              {num('minHeight', 'Altura mínima', 'A caixa nunca fica mais baixa que isto (px). 0: sem limite', b.minHeight ?? 0)}
              {num('corner', 'Espaço no canto', 'Lugar guardado embaixo à direita, para a hora e o visto (largura em px)', b.corner ?? 0)}
              {num('head', 'Espaço em cima', 'Lugar guardado em cima do texto, para um nome (altura em px)', b.head ?? 0)}
            </>
          )}
        </>
      )}
    </div>
  );
}
