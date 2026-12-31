// Curvar imagem: a nota de dinheiro voando, a folha, a bandeira. Os números são propriedades animáveis (src/core/curl.ts).
import type { ImageClip } from '../core/model';
import type { Op } from '../core/operations';
import { propDef } from '../core/properties';
import { PropRow } from './Inspector';
import { run } from './ui';

const ROWS = [
  ['curl', 'Quanto (%)', '100 é meia volta. Positivo traz as pontas para a câmera, negativo leva para trás.'],
  ['curlAngle', 'Direção (°)', '0 dobra as pontas da esquerda e da direita, 90 as de cima e de baixo, 45 na diagonal.'],
  ['curlAt', 'Lugar (%)', 'Onde fica a dobra: 0 no meio da imagem, 100 numa ponta, −100 na outra.'],
  ['curlSize', 'Largura (%)', 'Quanto da imagem dobra: 100 é ela inteira; menor dobra só um pedaço, e o resto fica reto.'],
  ['curlShade', 'Luz (%)', 'Quanto a luz marca a curva: 0 deixa as cores como são.'],
] as const;

export function CurlSection({ clip: c, time: t }: { clip: ImageClip; time: number }) {
  const on = !!c.props.curl && (c.props.curl.keyframes.length > 0 || c.props.curl.value !== 0);
  const toggle = () => {
    const ops: Op[] = [];
    if (on && c.props.curl?.keyframes.length) ops.push({ op: 'clearKeyframes', clipId: c.id, prop: 'curl' });
    if (!on && !c.threeD) ops.push({ op: 'updateClip', clipId: c.id, set: { threeD: true } });
    ops.push({ op: 'setProperty', clipId: c.id, prop: 'curl', value: on ? 0 : 40 });
    run(ops, on ? 'Deixar a imagem reta' : 'Curvar a imagem');
  };
  return (
    <div className="section" data-testid="curl-section">
      <div className="field">
        <label title="Dobra a imagem como papel (dinheiro, folha, bandeira). Liga o 3D da camada; tudo se anima com o ◆.">Curvar</label>
        <button className={`btn small ${on ? 'on' : ''}`} aria-pressed={on} onClick={toggle} data-testid="curl-toggle">
          {on ? 'Sim' : 'Não'}
        </button>
      </div>
      {on &&
        ROWS.map(([name, label, help]) => (
          <div key={name} title={help}>
            <PropRow clip={c} def={propDef(name)!} time={t} label={label} testId={`prop-${name}`} />
          </div>
        ))}
    </div>
  );
}
