// Várias camadas escolhidas ao mesmo tempo: alinhar, distribuir, a mesma cor, a mesma entrada, uma depois da outra.
// Fica em cima das propriedades da primeira camada escolhida. Cada botão é um passo só de desfazer.

import { useState } from 'react';
import { groupMembers } from '../core/attach';
import type { AlignSide, ArrangeSpec } from '../core/arrange';
import { beatsOnTimeline, wordsOnTimeline } from '../core/beats';
import { frontLevel } from '../core/stack';
import { type Clip, findClip, isLayer3DKind } from '../core/model';
import { type Op, presetsFor } from '../core/operations';
import { colorToNum, numToColor } from '../core/properties';
import { round } from '../core/time';
import { groupSelection } from './editActions';
import { playback, session, useSession } from './store';
import { ColorField, NumberField, run } from './ui';

/** As camadas de imagem escolhidas, na ordem em que foram escolhidas; as de dentro de um grupo escolhido vão com ele. */
export function chosenLayers(): Clip[] {
  const p = session.view;
  const inside = new Set(session.selection.clipIds.flatMap((id) => groupMembers(p, id).map((m) => m.id)));
  return session.selection.clipIds.filter((id) => !inside.has(id)).flatMap((id) => findClip(p, id) ?? []).filter((c) => isLayer3DKind(c.kind));
}

/** A cor que a pessoa vê na camada: a da letra, a de dentro ou, numa linha ou moldura, a do traço. */
function colorOf(c: Clip): string | null {
  if (c.kind === 'title') return c.style.color;
  if (c.kind !== 'shape' || c.group) return null;
  return c.shape.hollow || c.shape.points ? (c.shape.stroke ?? c.shape.color) : c.shape.color;
}
const recolor = (c: Clip, color: string): Op => ({
  op: 'updateClip',
  clipId: c.id,
  set: c.kind === 'title' ? { style: { color } } : { shape: c.kind === 'shape' && (c.shape.hollow || c.shape.points) ? { stroke: color } : { color } },
});

/** Até onde uma camada anda para achar a palavra dela (s). */
const WORD_REACH = 0.35;

const SIDES: [AlignSide, string, string][] = [
  ['left', 'Esquerda', 'As bordas da esquerda ficam na mesma linha'],
  ['center', 'Meio', 'Uma embaixo da outra, pelo meio'],
  ['right', 'Direita', 'As bordas da direita ficam na mesma linha'],
  ['top', 'Topo', 'Os topos ficam na mesma altura'],
  ['middle', 'Meio', 'Lado a lado, na mesma altura'],
  ['bottom', 'Base', 'As bases ficam na mesma altura'],
];

export function MultiPanel() {
  useSession();
  const [frame, setFrame] = useState(false);
  const [gap, setGap] = useState(0.1);
  const [lead, setLead] = useState(0.2);
  const list = chosenLayers();
  if (list.length < 2) return null;
  const clipIds = list.map((c) => c.id);
  const arrange = (o: Partial<ArrangeSpec>, label: string) => run([{ op: 'arrange', clipIds, at: round(playback.get().time), ...o }], label);
  const colored = list.filter((c) => colorOf(c));
  const hex = colored.length ? numToColor(colorToNum(colorOf(colored[0])!) ?? 0) : null;
  // As entradas que servem para todas as escolhidas.
  const entries = presetsFor(list[0]).filter((d) => d.kind === 'in' && list.every((c) => presetsFor(c).some((x) => x.name === d.name)));
  const side = ([id, label, hint]: (typeof SIDES)[number]) => (
    <button key={id} className="btn small" title={frame ? `${hint}, na borda do quadro` : hint} onClick={() => arrange({ align: id, ...(frame ? { to: 'frame' as const } : {}) }, 'Alinhar camadas')} data-testid={`multi-${id}`}>
      {label}
    </button>
  );
  return (
    <div className="multi-panel" data-testid="multi-panel">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>{list.length} camadas escolhidas</strong>
        <button className="btn small" title="Andam, crescem, giram e somem juntas (Ctrl+G)" onClick={groupSelection}>
          Agrupar
        </button>
      </div>
      <div className="field">
        <label title="A referência do alinhamento: a caixa em volta das escolhidas ou o quadro">Alinhar por</label>
        <div className="row">
          <button className={`btn small ${frame ? '' : 'on'}`} onClick={() => setFrame(false)}>
            Elas
          </button>
          <button className={`btn small ${frame ? 'on' : ''}`} onClick={() => setFrame(true)} data-testid="multi-frame">
            Quadro
          </button>
        </div>
      </div>
      <div className="field">
        <label>Lado</label>
        <div className="row wrap">{SIDES.slice(0, 3).map(side)}</div>
      </div>
      <div className="field">
        <label>Altura</label>
        <div className="row wrap">{SIDES.slice(3).map(side)}</div>
      </div>
      {list.length > 2 && (
        <div className="field">
          <label title="O mesmo vão entre uma e outra. A primeira e a última ficam onde estão.">Mesmo vão</label>
          <div className="row">
            <button className="btn small" onClick={() => arrange({ distribute: 'x' }, 'Distribuir camadas')} data-testid="multi-dist-x">
              Para o lado
            </button>
            <button className="btn small" onClick={() => arrange({ distribute: 'y' }, 'Distribuir camadas')} data-testid="multi-dist-y">
              Para baixo
            </button>
          </div>
        </div>
      )}
      <div className="field">
        <label title="Cada uma começa este tanto depois da anterior, na ordem em que você escolheu. 0: todas juntas.">Uma depois da outra (s)</label>
        <div className="row">
          <NumberField value={gap} min={0} max={60} step={0.05} digits={2} onCommit={setGap} />
          <button className="btn small" onClick={() => arrange({ stagger: gap }, 'Uma depois da outra')} data-testid="multi-stagger">
            Aplicar
          </button>
        </div>
      </div>
      {beatsOnTimeline(session.view).length > 0 && (
        <div className="field">
          <label title="Cada camada começa numa batida da música, na ordem em que você escolheu, a partir da batida mais perto da primeira.">Na batida</label>
          <div className="row wrap">
            {[1, 2, 4].map((n) => (
              <button key={n} className="btn small" title={n === 1 ? 'Uma camada em cada batida' : `Uma camada a cada ${n} batidas`} onClick={() => arrange({ beats: n }, 'Na batida da música')} data-testid={`multi-beat-${n}`}>
                {n === 1 ? 'Todas' : `${n} em ${n}`}
              </button>
            ))}
          </div>
        </div>
      )}
      {wordsOnTimeline(session.view).length > 0 && (
        <div className="field">
          <label title="Cada camada começa na palavra mais perto dela, este tanto antes da voz. As que estão longe de qualquer palavra não andam.">Na voz, antes (s)</label>
          <div className="row">
            <NumberField value={lead} min={0} max={2} step={0.05} digits={2} onCommit={setLead} testId="multi-lead" />
            <button className="btn small" onClick={() => arrange({ words: WORD_REACH, lead }, 'Acertar na voz')} data-testid="multi-words">
              Acertar
            </button>
          </div>
        </div>
      )}
      <div className="field">
        <label title="Quem acaba antes estica até o fim da última">Fim</label>
        <button className="btn small" onClick={() => arrange({ sameEnd: true }, 'Acabar juntas')} data-testid="multi-end">
          Acabar juntas
        </button>
      </div>
      {entries.length > 0 && (
        <div className="field">
          <label title="A mesma animação de entrada em cada uma">Entrada</label>
          <select className="input" value="" onChange={(e) => run(list.map((c) => ({ op: 'animate', clipId: c.id, preset: e.target.value }) as Op), 'Entrada em todas')} data-testid="multi-entry">
            <option value="">Escolher para todas...</option>
            {entries.map((d) => (
              <option key={d.name} value={d.name}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {hex && (
        <div className="field" data-testid="multi-color">
          <label title="A cor da letra, da forma ou do traço de todas">Cor</label>
          <ColorField value={hex} onCommit={(v) => run(colored.map((c) => recolor(c, v)), 'Cor das camadas')} />
        </div>
      )}
      <div className="field">
        <label title="Passam na frente das outras camadas">Na frente</label>
        <button
          className="btn small"
          onClick={() => {
            const level = frontLevel(session.view, new Set(clipIds));
            run(list.filter((c) => c.kind !== 'video').map((c) => ({ op: 'updateClip', clipId: c.id, set: { level } })), 'Trazer para a frente');
          }}
          data-testid="multi-front"
        >
          Trazer
        </button>
      </div>
      <p className="hint">Abaixo, as propriedades da primeira.</p>
    </div>
  );
}
