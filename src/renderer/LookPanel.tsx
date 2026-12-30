// O visual da camada em Propriedades: os campos que se animam com ◆ (largura, cor, contorno, sombra...), a linha (pontas,
// tracejado, desenhar de 0 a 100 %, prender em camadas), a sombra, as cópias e o desfoque de movimento.

import { type CSSProperties, useState } from 'react';
import { isGroup as isGroupClip } from '../core/attach';
import { DEFAULT_REPEAT, DEFAULT_SHADOW, LEVEL_MAX, type LayerRepeat, REPEAT_LIMITS, SHADOW_KEYS, canHaveExtras, canHaveLevel, canRepeat } from '../core/layerExtras';
import { GLASS_KEYS, GLASS_PRESETS, type GlassPreset, glassFor } from '../core/glass';
import { hasLook, lookNow, lookPatch, stillLook } from '../core/look';
import { type Clip, type Layer3DClip, type LineTip, type LinkSide, type Project, type ShapeClip, clipLabel, isLayer3DKind } from '../core/model';
import type { Op, ShapeChanges } from '../core/operations';
import { clipLocalTime, numToColor, propDef } from '../core/properties';
import { pointsNow } from '../core/shapePath';
import { frontLevel } from '../core/stack';
import { round } from '../core/time';
import { KeyframeNav } from './KeyframeNav';
import { linePlace } from './LineOverlay';
import { Slider } from './ShinePanel';
import { session } from './store';
import { ColorField, NumberField, run, toHex } from './ui';

const SAME = 1e-3;

/** A cor nova com a transparência que a antiga tinha (#rrggbbaa). */
function keepAlpha(old: string, v: string): string {
  const a = /^#[0-9a-f]{6}([0-9a-f]{2})$/i.exec(old)?.[1];
  return a ? v + a : v;
}

/**
 * Um campo do visual com o ◆: sem keyframes, muda o valor da camada; com eles, o keyframe da agulha. Some quando a parte
 * a que ele pertence está desligada (a espessura de um contorno que não existe).
 */
/** Os quatro cantos de um retângulo em % da volta do contorno (que sai do meio do lado de cima, no sentido do relógio). */
function rectCorners(w: number, h: number): [string, string, number][] {
  const all = 2 * (w + h) || 1;
  const at = (d: number) => Math.round((d / all) * 10000) / 100;
  return [
    ['↖', 'no canto de cima à esquerda', at(1.5 * w + 2 * h)],
    ['↗', 'no canto de cima à direita', at(w / 2)],
    ['↘', 'no canto de baixo à direita', at(w / 2 + h)],
    ['↙', 'no canto de baixo à esquerda', at(1.5 * w + h)],
  ];
}

export function LookRow({ clip: c, prop, time: t, label, help, testId }: { clip: Clip; prop: string; time: number; label?: string; help?: string; testId?: string }) {
  const d = propDef(prop)!;
  if (!hasLook(c, prop)) return null;
  const name = label ?? d.label;
  const local = clipLocalTime(c, t);
  const keys = c.props[prop]?.keyframes ?? [];
  const here = [...keys].reverse().find((k) => Math.abs(k.t - local) < SAME);
  const now = lookNow(c, prop, t) ?? d.default;
  const still = stillLook(c, prop);
  const put = (v: number | string) =>
    run(
      keys.length
        ? [{ op: 'setKeyframe', clipId: c.id, prop, t: local, v: v as number, ...(here ? { keyframeId: here.id } : {}) }]
        : [{ op: 'updateClip', clipId: c.id, set: lookPatch(prop, d.rgb ? keepAlpha(String(still ?? ''), String(v)) : v) } as Op],
      name,
    );
  // Uma cor escrita de outro jeito (rgba, nome) aparece no quadradinho mesmo assim.
  const shown = d.rgb ? (keys.length ? numToColor(now) : toHex(String(still ?? '#000000'))) : '';
  return (
    <div className="prop-row" data-testid={testId}>
      <label title={help}>{name}</label>
      {d.rgb ? <ColorField value={shown} title={name} onCommit={put} /> : <NumberField value={now} min={d.min} max={d.max} step={d.step} digits={d.step < 0.1 ? 2 : d.step < 1 ? 1 : 0} onCommit={put} />}
      <KeyframeNav clip={c} props={[prop]} time={t} label={name} testId={testId ? `${testId}-kf` : undefined}>
        <button
          className={`kf-btn ${here ? 'has' : keys.length ? 'animated' : ''}`}
          title={here ? 'Remover ponto neste tempo' : 'Adicionar ponto neste tempo'}
          data-testid={testId ? `${testId}-kf` : undefined}
          onClick={() =>
            run(
              [here ? { op: 'removeKeyframe', clipId: c.id, prop, keyframeId: here.id } : { op: 'setKeyframe', clipId: c.id, prop, t: local, v: d.rgb ? (shown as unknown as number) : now, ease: 'easeInOut' }],
              here ? 'Remover ponto' : 'Adicionar ponto',
            )
          }
        >
          <span className="dia" />
        </button>
      </KeyframeNav>
    </div>
  );
}

const SIDE_LABEL: Record<LinkSide, string> = { auto: 'o lado mais perto', center: 'o meio', left: 'a esquerda', right: 'a direita', top: 'em cima', bottom: 'embaixo' };

/** Vidro (liquid glass): um clique escolhe o modelo; Não volta à forma comum. */
function GlassPick({ clip: c }: { clip: ShapeClip }) {
  const sh = c.shape;
  const of = (m: GlassPreset) => glassFor(m, sh.width, sh.height, sh.glass?.light);
  // (Com folga: a peça no tamanho do projeto arredonda as medidas.)
  const is = (m: GlassPreset) => !!sh.glass && GLASS_KEYS.every((k) => Math.abs(sh.glass![k] - of(m)[k]) <= 0.3);
  const set = (shape: ShapeChanges, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { shape } }], label);
  return (
    <div className="field">
      <label title="A forma vira vidro: entorta, desfoca e brilha com o que está atrás dela">Vidro</label>
      <div className="row wrap">
        <button className={`btn small ${sh.glass ? '' : 'on'}`} onClick={() => sh.glass && set({ glass: null }, 'Tirar o vidro')} data-testid="glass-off">
          Não
        </button>
        {GLASS_PRESETS.map((m) => (
          <button key={m.id} className={`btn small ${is(m) ? 'on' : ''}`} title={m.hint} onClick={() => set({ glass: of(m), color: m.color }, `Vidro: ${m.label}`)} data-testid={`glass-${m.id}`}>
            {m.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Os ajustes do vidro, cada um com o ◆. */
function GlassRows({ clip: c, time: t }: { clip: ShapeClip; time: number }) {
  const row = (prop: string, help: string, label?: string) => <LookRow clip={c} prop={prop} time={t} label={label} help={help} testId={`look-${prop}`} />;
  const spin = () => {
    const from = c.shape.glass!.light;
    return run(
      [
        { op: 'setKeyframe', clipId: c.id, prop: 'glassLight', t: 0, v: from, ease: 'linear' },
        { op: 'setKeyframe', clipId: c.id, prop: 'glassLight', t: round(c.duration), v: from + 360, ease: 'linear' },
      ],
      'Luz correndo pela borda',
    );
  };
  return (
    <>
      {row('glassBlur', 'Quanto o que está atrás fica desfocado (px). 0: nítido.', 'Desfoque')}
      {row('glassBend', 'Quanto a borda entorta o que está atrás. Negativo entorta para fora.', 'Entortar (%)')}
      {row('glassEdge', 'A largura da borda arredondada, a parte que entorta (px).', 'Largura da borda')}
      {row('glassZoom', '100: tamanho normal. 200: o que está atrás aparece com o dobro do tamanho.', 'Lente (%)')}
      {row('glassShine', 'A força da luz na borda.', 'Luz na borda (%)')}
      {row('glassLight', '0: a luz vem de cima. 90: da direita. Com ◆, o reflexo corre pela borda.', 'De onde vem (°)')}
      {!(c.props.glassLight?.keyframes.length ?? 0) && (
        <div className="field">
          <label title="Põe 2 pontos de animação na luz: ela dá uma volta na borda do começo ao fim da camada">Luz correndo</label>
          <button className="btn small" onClick={spin} data-testid="glass-spin">
            Dar uma volta
          </button>
        </div>
      )}
      {row('glassRainbow', 'As cores se separando na borda, como num prisma.', 'Arco-íris (%)')}
      {row('shapeColor', 'A cor que entra no vidro, na medida de Cor no vidro.', 'Cor do vidro')}
      {row('glassTint', '0: transparente. 100: só a cor.', 'Cor no vidro (%)')}
      {row('glassShadow', 'A sombra macia embaixo do vidro.', 'Sombra (%)')}
    </>
  );
}

/** A forma: o tipo dela, as medidas, a cor, o contorno e, na linha, os pontos e as ligações. */
export function ShapeSection({ clip: c, time: t, project: p }: { clip: ShapeClip; time: number; project: Project }) {
  const sh = c.shape;
  const line = !!sh.points;
  const [typing, setTyping] = useState(false);
  const set = (shape: ShapeChanges, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { shape } }], label);
  const size = Math.max(sh.width, sh.height, 200);
  const toType = (type: 'rect' | 'ellipse' | 'line') => {
    if (type === 'line') set({ points: [[-size / 2, 0], [size / 2, 0]], stroke: sh.stroke || toHex(sh.color), strokeWidth: sh.strokeWidth ?? 10 }, 'Linha');
    // De linha para forma: ela volta a ter corpo.
    else set(sh.type === 'path' ? { type, hollow: false, width: Math.max(sh.width, 120), height: Math.max(sh.height, 120) } : { type }, type === 'rect' ? 'Retângulo' : 'Círculo');
  };
  const on = line ? 'line' : sh.type;
  const layers = p.clips.filter((x) => x.id !== c.id && isLayer3DKind(x.kind) && !(x.kind === 'shape' && (x.shape.linkA || x.shape.linkB)));
  const others = layers.filter((x) => x.start < c.start + c.duration && x.start + x.duration > c.start);
  const away = layers.length - others.length;
  const link = (k: 'linkA' | 'linkB', label: string) => {
    const cur = sh[k];
    return (
      <div className="field">
        <label title="A ponta fica presa na camada e anda com ela. Na prévia, também dá para arrastar a ponta até a camada.">{label}</label>
        <div className="row">
          <select className="input" value={cur?.clipId ?? ''} onChange={(e) => set({ [k]: e.target.value ? { clipId: e.target.value, side: cur?.side ?? 'auto' } : null }, e.target.value ? 'Prender a ponta na camada' : 'Soltar a ponta')} data-testid={`line-${k}`}>
            <option value="">Solta</option>
            {others.map((x) => (
              <option key={x.id} value={x.id}>
                {clipLabel(x) || 'Camada'}
              </option>
            ))}
            {away > 0 && <option disabled>{away === 1 ? '1 camada está em outro tempo' : `${away} camadas estão em outro tempo`}</option>}
          </select>
          {cur && (
            <select className="input" value={cur.side} title="De que lado da camada a linha sai" onChange={(e) => set({ [k]: { clipId: cur.clipId, side: e.target.value as LinkSide } }, 'Lado da ligação')} data-testid={`line-${k}-side`}>
              {(Object.keys(SIDE_LABEL) as LinkSide[]).map((s) => (
                <option key={s} value={s}>
                  {SIDE_LABEL[s]}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
    );
  };
  const tip = (k: 'tail' | 'tip', label: string) => (
    <select className="input" value={sh[k] ?? ''} title={label} onChange={(e) => set({ [k]: (e.target.value || null) as LineTip | null }, label)} data-testid={`line-${k}`}>
      <option value="">Sem ponta</option>
      <option value="arrow">Seta</option>
      <option value="dot">Bolinha</option>
    </select>
  );
  return (
    <>
      <div className="field">
        <label>Forma</label>
        <div className="row wrap">
          {(
            [
              ['rect', 'Retângulo'],
              ['ellipse', 'Círculo'],
              ['line', 'Linha'],
            ] as const
          ).map(([k, label]) => (
            <button key={k} className={`btn small ${on === k ? 'on' : ''}`} onClick={() => on !== k && toType(k)} data-testid={`shape-${k}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {!line && <GlassPick clip={c} />}
      {!line && (
        <>
          <LookRow clip={c} prop="shapeWidth" time={t} testId="look-shapeWidth" />
          <LookRow clip={c} prop="shapeHeight" time={t} testId="look-shapeHeight" />
          {sh.type === 'rect' && <LookRow clip={c} prop="shapeRadius" time={t} testId="look-shapeRadius" />}
          {sh.glass && <GlassRows clip={c} time={t} />}
          {!sh.hollow && !sh.glass && <LookRow clip={c} prop="shapeColor" time={t} testId="look-shapeColor" />}
          {!sh.glass && (
            <div className="field">
              <label title="Sem preenchimento: só o contorno aparece">Preenchida</label>
              <button className={`btn small ${sh.hollow ? '' : 'on'}`} aria-pressed={!sh.hollow} onClick={() => set(sh.hollow ? { hollow: false } : { hollow: true, ...(sh.stroke ? {} : { stroke: toHex(sh.color), strokeWidth: 8 }) }, sh.hollow ? 'Forma preenchida' : 'Só o contorno')} data-testid="shape-fill">
                {sh.hollow ? 'Só o contorno' : 'Sim'}
              </button>
            </div>
          )}
        </>
      )}
      {!line && !sh.glass && (
        <div className="field">
          <label>Contorno</label>
          <button className={`btn small ${sh.stroke ? 'on' : ''}`} aria-pressed={!!sh.stroke} onClick={() => set(sh.stroke ? { stroke: '', ...(sh.hollow ? { hollow: false } : {}) } : { stroke: '#ffffff', strokeWidth: 8 }, sh.stroke ? 'Tirar o contorno' : 'Contorno')} data-testid="shape-stroke">
            {sh.stroke ? 'Com' : 'Sem'}
          </button>
        </div>
      )}
      {!sh.glass && <LookRow clip={c} prop="strokeColor" time={t} label={line ? 'Cor' : 'Cor do contorno'} testId="look-strokeColor" />}
      {!sh.glass && <LookRow clip={c} prop="shapeStroke" time={t} label="Espessura" testId="look-shapeStroke" />}
      {sh.stroke && !sh.glass && (
        <>
          <LookRow clip={c} prop="drawTo" time={t} help="Quanto do contorno já apareceu. Com um ◆ em 0 e outro em 100, a linha se desenha sozinha." testId="look-drawTo" />
          <LookRow clip={c} prop="drawFrom" time={t} help="De onde o contorno começa. Com um ◆ em 0 e outro em 100, a linha se apaga." testId="look-drawFrom" />
          {!line && (
            <div className="field" data-testid="draw-start">
              <label title="Por onde o desenho do contorno começa, em % da volta (0 = o meio do lado de cima). Vale para o Desenhar até e o Desenhar de.">Começa em (%)</label>
              <NumberField value={sh.drawStart ?? 0} min={0} max={99.99} step={0.5} digits={1} onCommit={(drawStart) => set({ drawStart }, 'Começo do desenho')} testId="draw-start-value" />
            </div>
          )}
          {!line && sh.type === 'rect' && (
            <div className="field">
              <label title="Começar o desenho num dos cantos">Começa no canto</label>
              <div className="row">
                {rectCorners(sh.width, sh.height).map(([name, label, at]) => (
                  <button key={name} className={`btn small ${Math.abs((sh.drawStart ?? 0) - at) < 0.02 ? 'on' : ''}`} title={`Começar ${label}`} onClick={() => set({ drawStart: at }, 'Começo do desenho')} data-testid={`draw-start-${name}`}>
                    {name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="field">
            <label title={line ? 'A linha se desenha do fim para o começo' : 'O contorno se desenha no sentido contrário ao do relógio'}>Desenhar ao contrário</label>
            <button className={`btn small ${sh.drawBack ? 'on' : ''}`} aria-pressed={!!sh.drawBack} onClick={() => set({ drawBack: !sh.drawBack }, 'Sentido do desenho')} data-testid="draw-back">
              {sh.drawBack ? 'Sim' : 'Não'}
            </button>
          </div>
          <div className="field">
            <label title="O que fica no começo e no fim da linha">Pontas</label>
            <div className="row">
              {tip('tail', 'Começo da linha')}
              {tip('tip', 'Fim da linha')}
            </div>
          </div>
          <div className="field">
            <label title={line ? 'A linha em pedacinhos' : 'O contorno em pedacinhos'}>{line ? 'Tracejada' : 'Contorno tracejado'}</label>
            <div className="row">
              <button className={`btn small ${sh.dash ? 'on' : ''}`} aria-pressed={!!sh.dash} onClick={() => set(sh.dash ? { dash: 0 } : { dash: (sh.strokeWidth ?? 8) * 3, gap: (sh.strokeWidth ?? 8) * 2 }, 'Linha tracejada')} data-testid="line-dash">
                {sh.dash ? 'Sim' : 'Não'}
              </button>
              {!!sh.dash && (
                <button className={`btn small ${sh.dashMove ? 'on' : ''}`} title="O tracejado andando sem parar" onClick={() => set({ dashMove: sh.dashMove ? 0 : (sh.dash ?? 20) * 3 }, sh.dashMove ? 'Tracejado parado' : 'Tracejado andando')} data-testid="line-dash-move">
                  Andando
                </button>
              )}
            </div>
          </div>
          {!!sh.dash && (
            <div className="field">
              <label title="O tamanho de cada traço e o vão entre eles (px)">Traço e vão</label>
              <div className="row">
                <NumberField value={sh.dash} min={0.5} max={2000} step={1} digits={0} title="Tamanho de cada traço (px)" onCommit={(dash) => set({ dash }, 'Tamanho do traço')} />
                <NumberField value={sh.gap ?? sh.dash} min={0.5} max={2000} step={1} digits={0} title="Vão entre os traços (px)" onCommit={(gap) => set({ gap }, 'Vão do tracejado')} />
              </div>
            </div>
          )}
        </>
      )}
      {line && (
        <>
          {sh.points!.length === 2 ? (
            <>
              <div className="field">
                <label title="Reta, em arco para um lado, ou em S: sai e chega retinha, como num fluxograma">Jeito</label>
                <div className="row">
                  {(
                    [
                      ['straight', 'Reta', { bend: 0, sCurve: false }],
                      ['arc', 'Arco', { bend: Math.abs(sh.bend ?? 0) > 1 ? sh.bend : 30, sCurve: false }],
                      ['s', 'Em S', { sCurve: true, ...((sh.bend ?? 0) > 0 ? {} : { bend: 50 }) }],
                    ] as const
                  ).map(([k, label, ch]) => (
                    <button key={k} className={`btn small ${k === (sh.sCurve ? 's' : sh.bend || c.props.lineBend?.keyframes.length ? 'arc' : 'straight') ? 'on' : ''}`} onClick={() => run([...(c.props.lineBend?.keyframes.length && k === 'straight' ? [{ op: 'clearKeyframes', clipId: c.id, prop: 'lineBend' } as Op] : []), { op: 'updateClip', clipId: c.id, set: { shape: ch } } as Op], `Linha: ${label.toLowerCase()}`)} data-testid={`line-${k}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {(!!sh.bend || sh.sCurve || !!c.props.lineBend) && <LookRow clip={c} prop="lineBend" time={t} label="Curva (%)" help={sh.sCurve ? 'O quanto o S se abre. Com o ◆, ele muda no tempo.' : 'O quanto a linha arqueia; negativo vai para o outro lado. Com o ◆, ela muda no tempo.'} testId="look-lineBend" />}
            </>
          ) : (
            <div className="field">
              <label title="Passa pelos pontos em curva, sem quinas">Suave</label>
              <button className={`btn small ${sh.smooth ? 'on' : ''}`} aria-pressed={!!sh.smooth} onClick={() => set({ smooth: !sh.smooth }, sh.smooth ? 'Linha com quinas' : 'Linha suave')} data-testid="line-smooth">
                {sh.smooth ? 'Sim' : 'Não'}
              </button>
            </div>
          )}
          <div className="field">
            <label title="Arraste os pontos na prévia. Mais pontos deixam a linha fazer curvas.">Pontos</label>
            <div className="row wrap">
              <span className="hint sum">{sh.points!.length}</span>
              <button className="btn small" title="Põe um ponto no meio do pedaço mais comprido" disabled={!!(sh.linkA || sh.linkB) || sh.points!.length >= 200} onClick={() => set({ points: withPoint(c), bend: 0 }, 'Mais um ponto na linha')} data-testid="line-add-point">
                + Ponto
              </button>
              {sh.points!.length > 2 && (
                <button className="btn small" title="Tira o último ponto" onClick={() => set({ points: pointsNow(sh).slice(0, -1) }, 'Tirar um ponto da linha')} data-testid="line-del-point">
                  − Ponto
                </button>
              )}
              <button className={`btn small ${typing ? 'on' : ''}`} aria-pressed={typing} title="O lugar exato de cada ponto, em números" onClick={() => setTyping(!typing)} data-testid="line-numbers">
                Números
              </button>
            </div>
          </div>
          {typing && <PointFields clip={c} time={t} project={p} />}
          {sh.points!.length === 2 && link('linkA', 'Começo preso em')}
          {sh.points!.length === 2 && link('linkB', 'Fim preso em')}
        </>
      )}
      {!line && <LookRow clip={c} prop="shapeBlur" time={t} label="Desfoque" testId="look-shapeBlur" />}
    </>
  );
}

/** O lugar de cada ponto em números: px a partir do meio do quadro (numa linha 3D, a partir do meio dela). */
function PointFields({ clip: c, time: t, project: p }: { clip: ShapeClip; time: number; project: Project }) {
  const place = linePlace(p, c, t);
  const [W, H] = place ? [p.settings.width / 2, p.settings.height / 2] : [0, 0];
  const pts = place?.pts ?? pointsNow(c.shape);
  const put = (i: number, axis: 0 | 1, v: number) => {
    const next = pts.map((q, j): [number, number] => (j !== i ? [q[0], q[1]] : axis ? [q[0], v + H] : [v + W, q[1]]));
    run([{ op: 'updateClip', clipId: c.id, set: { shape: { points: place ? next.map(place.back) : next } } }], `Ponto ${i + 1} da linha`);
  };
  return (
    <div className="line-numbers" data-testid="line-points">
      {pts.map((q, i) => {
        const held = i === 0 ? !!c.shape.linkA : i === pts.length - 1 && !!c.shape.linkB;
        return (
          <div className="field" key={i}>
            <label title={held ? 'Presa numa camada: solte a ponta para mudar o lugar dela' : place ? 'Px a partir do meio do quadro' : 'Px a partir do meio da linha'}>{pts.length === 2 ? (i ? 'Fim' : 'Começo') : `Ponto ${i + 1}`}</label>
            {held ? (
              <span className="hint">presa na camada</span>
            ) : (
              <div className="row">
                {([0, 1] as const).map((axis) => (
                  <div className="unit-field labeled" key={axis}>
                    <span>{axis ? 'Y' : 'X'}</span>
                    <NumberField value={q[axis] - (axis ? H : W)} step={1} digits={1} onCommit={(v) => put(i, axis, v)} testId={`line-point-${i}-${axis ? 'y' : 'x'}`} />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Os pontos da linha com mais um, no meio do pedaço mais comprido. */
function withPoint(c: ShapeClip): [number, number][] {
  const pts = pointsNow(c.shape);
  let at = 0;
  let best = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (len > best) (best = len), (at = i);
  }
  const [a, b] = [pts[at], pts[at + 1]];
  return [...pts.slice(0, at + 1), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ...pts.slice(at + 1)];
}

/** As cópias já no jeito mais comum de cada arranjo (a partir do tamanho da camada). */
function repeatStarts(c: Clip, u: number): { id: string; label: string; hint: string; set: Partial<LayerRepeat> }[] {
  const w = c.kind === 'shape' && !c.group ? c.shape.width * 1.3 : 220 * u;
  const h = c.kind === 'shape' && !c.group ? c.shape.height * 1.3 : 220 * u;
  const base = { ...DEFAULT_REPEAT };
  return [
    { id: 'fila', label: 'Fila', hint: 'Uma ao lado da outra', set: { ...base, count: 5, x: Math.round(w) } },
    { id: 'coluna', label: 'Coluna', hint: 'Uma embaixo da outra', set: { ...base, count: 5, x: 0, y: Math.round(h) } },
    { id: 'grade', label: 'Grade', hint: 'Linhas e colunas', set: { ...base, count: 12, cols: 4, x: Math.round(w), y: Math.round(h) } },
    { id: 'roda', label: 'Roda', hint: 'Em círculo, em volta do meio', set: { ...base, count: 8, x: 0, turn: 45, radius: Math.round(Math.max(w, h) * 1.4) } },
    { id: 'espalhar', label: 'Espalhar', hint: 'Em lugares, giros e tamanhos sorteados', set: { ...base, count: 20, x: 0, scatter: Math.round(420 * u), spin: 180, vary: 40 } },
  ];
}

/** Sombra, cópias e desfoque de movimento. */
export function ExtrasSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  const [sure, setSure] = useState(false);
  if (!canHaveExtras(c.kind)) return null;
  const l = c as Layer3DClip;
  const group = isGroupClip(c);
  const { width, height } = session.view.settings;
  const u = Math.min(width, height) / 1080;
  const set = (ch: Record<string, unknown>, label: string) => run([{ op: 'updateClip', clipId: c.id, set: ch } as Op], label);
  const rep = l.repeat;
  const rp = (repeat: Partial<LayerRepeat>, label: string) => set({ repeat }, label);
  const num = (k: keyof LayerRepeat, label: string, help: string, step = 1) => (
    <div className="prop-row">
      <label title={help}>{label}</label>
      <NumberField value={rep![k]} min={REPEAT_LIMITS[k][0]} max={REPEAT_LIMITS[k][1]} step={step} digits={step < 1 ? 2 : 0} onCommit={(v) => rp({ [k]: v }, label)} />
    </div>
  );
  const others = session.view.clips.filter((x) => isLayer3DKind(x.kind) && !isGroupClip(x)).length;
  return (
    <div className="section" data-testid="extras-section">
      <h4 title={group ? 'O que se soma ao desenho do grupo inteiro' : 'O que se soma ao desenho da camada'}>Ordem, sombra, cópias e rastro</h4>
      {canHaveLevel(c.kind) && !(c as { behind?: boolean }).behind && <OrderRow clip={l} />}
      {SHADOW_KEYS.map((key, i) => {
        const sh = l[key];
        // A segunda e a terceira só aparecem quando a de antes está ligada.
        if (i > 0 && !l[SHADOW_KEYS[i - 1]] && !sh) return null;
        const name = ['Sombra', 'Segunda sombra', 'Terceira sombra'][i];
        const help =
          i > 0
            ? 'Mais uma sombra, por baixo da de antes. Com Maciez 0 e Tamanho 3, vira um anel fino em volta (a borda de um celular); com Para baixo 14 e Maciez 0, a lateral de uma tecla.'
            : group
              ? 'Uma sombra só, do contorno do grupo inteiro (as camadas de dentro não fazem sombra umas nas outras).'
              : 'Uma sombra embaixo da camada inteira. Ela cresce com a camada e cai sempre para o mesmo lado da tela.';
        return (
          <div key={key} style={{ display: 'contents' } as CSSProperties} data-testid={`shadow-block-${i + 1}`}>
            <div className="field">
              <label title={help}>{name}</label>
              <button
                className={`btn small ${sh ? 'on' : ''}`}
                aria-pressed={!!sh}
                onClick={() => set({ [key]: sh ? null : { ...DEFAULT_SHADOW, y: Math.round(DEFAULT_SHADOW.y * u), blur: Math.round(DEFAULT_SHADOW.blur * u) } }, sh ? `Tirar a ${name.toLowerCase()}` : name)}
                data-testid={i ? `layer-${key}` : 'layer-shadow'}
              >
                {sh ? 'Ligada' : 'Desligada'}
              </button>
            </div>
            {sh && (
              <>
                <LookRow clip={c} prop={`${key}Color`} time={t} label="Cor" testId={`look-${key}Color`} />
                <LookRow clip={c} prop={`${key}Power`} time={t} label="Força (%)" testId={`look-${key}Power`} />
                <LookRow clip={c} prop={`${key}Blur`} time={t} label="Maciez" testId={`look-${key}Blur`} />
                <LookRow clip={c} prop={`${key}Spread`} time={t} label="Tamanho" help="Quanto a sombra é maior que a camada, para cada lado (px). Negativo: menor. Com Maciez 0, vira um contorno do lado de fora." testId={`look-${key}Spread`} />
                <LookRow clip={c} prop={`${key}X`} time={t} label="Para o lado" testId={`look-${key}X`} />
                <LookRow clip={c} prop={`${key}Y`} time={t} label="Para baixo" testId={`look-${key}Y`} />
              </>
            )}
          </div>
        );
      })}
      <Slider
        label="Rastro ao andar"
        help={group ? 'Desfoque de movimento para as camadas do grupo: o que anda rápido deixa um rastro. A camada de dentro que tem o rastro dela fica com o dela.' : 'Desfoque de movimento: o que anda rápido deixa um rastro, como numa câmera. 50 é o de cinema. No 3D, vale para as camadas da mesma cena.'}
        value={l.motionBlur ?? 0}
        min={0}
        max={100}
        unit="%"
        onCommit={(motionBlur) => set({ motionBlur }, motionBlur ? 'Desfoque de movimento' : 'Tirar o desfoque de movimento')}
        onReset={() => set({ motionBlur: 50 }, 'Desfoque de movimento')}
        testId="motion-blur"
      />
      {!group && !!l.motionBlur && others > 1 && (
        <div className="field">
          <label />
          <button
            className="btn small"
            title="O mesmo rastro em todas as camadas do projeto (só aparece nas que andam)"
            onClick={() => {
              run(session.view.clips.filter((x) => isLayer3DKind(x.kind) && !isGroupClip(x)).map((x) => ({ op: 'updateClip', clipId: x.id, set: { motionBlur: l.motionBlur } }) as Op), 'Desfoque de movimento em todas');
              setSure(true);
            }}
            data-testid="motion-blur-all"
          >
            {sure ? 'Pronto, em todas' : 'Pôr em todas as camadas'}
          </button>
        </div>
      )}
      {canRepeat(c.kind) && (
        <>
          <div className="field">
            <label title="A mesma camada várias vezes, em fila, grade, roda ou espalhada. Mudar a camada muda todas.">Cópias</label>
            <div className="row wrap">
              {repeatStarts(c, u).map((r) => (
                <button key={r.id} className="btn small" title={r.hint} onClick={() => rp(r.set, `Cópias: ${r.label.toLowerCase()}`)} data-testid={`repeat-${r.id}`}>
                  {r.label}
                </button>
              ))}
              {rep && (
                <button className="btn small" title="Volta a ser uma só" onClick={() => set({ repeat: null }, 'Tirar as cópias')} data-testid="repeat-off">
                  Tirar
                </button>
              )}
            </div>
          </div>
          {rep && (
            <div className="repeat-fields" style={{ display: 'contents' } as CSSProperties} data-testid="repeat-fields">
              {num('count', 'Quantas', 'Quantas ao todo, com a original')}
              {num('cols', 'Por linha', '0: todas numa fila só')}
              {num('x', 'Distância para o lado', 'De uma cópia para a seguinte (px)')}
              {num('y', 'Distância para baixo', 'De uma cópia para a seguinte (px)')}
              {num('radius', 'Raio da roda', 'Com giro entre elas, ficam em círculo')}
              {num('turn', 'Giro entre elas (°)', 'Cada cópia gira mais este tanto')}
              {num('size', 'Tamanho de cada (%)', '100: iguais. Menos: cada uma menor que a de antes')}
              {num('fade', 'Opacidade de cada (%)', '100: iguais. Menos: vão sumindo')}
              {num('delay', 'Atraso entre elas (s)', 'Cada cópia repete a animação da camada este tanto depois da de antes', 0.01)}
              {num('scatter', 'Espalhar (px)', 'Cada cópia sai do lugar até este tanto')}
              {num('spin', 'Girar ao acaso (°)', 'Cada cópia gira até este tanto')}
              {num('vary', 'Tamanhos ao acaso (%)', 'Cada cópia muda de tamanho até este tanto')}
              {(rep.scatter || rep.spin || rep.vary) > 0 && (
                <div className="field">
                  <label title="Outro sorteio dos lugares, giros e tamanhos">Sorteio</label>
                  <button className="btn small" onClick={() => rp({ seed: (rep.seed % 999) + 1 }, 'Outro sorteio')} data-testid="repeat-seed">
                    Sortear de novo
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Quem fica na frente de quem: de fábrica, o texto em cima da forma; com nível, o maior em cima. */
function OrderRow({ clip: c }: { clip: Layer3DClip }) {
  const top = frontLevel(session.view, new Set([c.id]));
  const level = c.level ?? 0;
  const set = (v: number) => run([{ op: 'updateClip', clipId: c.id, set: { level: v } }], v ? 'Trazer para a frente' : 'Voltar para a ordem da faixa');
  return (
    <div className="field">
      <label title="De fábrica, os textos ficam na frente das formas e imagens. Com um número, a camada passa na frente: o maior fica em cima (as legendas continuam por cima de tudo).">Na frente</label>
      <div className="row">
        <button className="btn small" title="Passa na frente do que aparece junto com ela" disabled={level >= top} onClick={() => set(top)} data-testid="layer-front">
          Trazer
        </button>
        <NumberField value={level} min={0} max={LEVEL_MAX} step={1} digits={0} onCommit={set} />
        {level > 0 && (
          <button className="btn small" title="Volta para a ordem da faixa" onClick={() => set(0)} data-testid="layer-front-off">
            Voltar
          </button>
        )}
      </div>
    </div>
  );
}

/** Clique na agulha: a camada aperta, o botão escolhido desce junto e um anel abre no lugar. */
export function ClickSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  const [target, setTarget] = useState('');
  const inside = t >= c.start && t < c.start + c.duration;
  const p = session.view;
  const others = p.clips.filter((x) => x.id !== c.id && isLayer3DKind(x.kind) && x.kind !== 'video' && t >= x.start && t < x.start + x.duration && !(x as Layer3DClip).parentId && !isLinkedLine(x) && !(x as { behind?: boolean }).behind);
  const aim = others.some((x) => x.id === target) ? target : '';
  return (
    <div className="section" data-testid="click-section">
      <h4 title="Para um cursor, um dedo ou qualquer camada que toca em outra">Clique</h4>
      <div className="field">
        <label title="A camada que desce junto, como um botão apertado">Aperta</label>
        <select className="input" value={aim} onChange={(e) => setTarget(e.target.value)} data-testid="click-target">
          <option value="">Só ela</option>
          {others.map((x) => (
            <option key={x.id} value={x.id}>
              {clipLabel(x) || x.id}
            </option>
          ))}
        </select>
      </div>
      <button className="btn small" disabled={!inside} title={inside ? 'Aperta agora, na agulha, e abre um anel no lugar. Vira pontos de Tamanho e uma camada, que dá para mudar.' : 'Leve a agulha para dentro da camada'} onClick={() => run([{ op: 'click', clipId: c.id, at: round(t), ...(aim ? { target: aim } : {}) }], 'Clique')} data-testid="click-now">
        Clicar na agulha
      </button>
    </div>
  );
}
const isLinkedLine = (x: Clip) => x.kind === 'shape' && !!(x.shape.linkA || x.shape.linkB);
