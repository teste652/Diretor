// Painel do Brilho de metal (Inspector): onde a luz passa (Tudo ou Por cor, com o conta-gotas, a tolerância, a limpeza
// e o Ver máscara) e como ela é (ângulo, largura, risco fino, seguir a textura, relevo, cor). O mesmo painel vale para o
// brilho dentro do clipe e para o bloco da faixa Efeitos. Cada controle tem uma frase de ajuda (passe o mouse no nome).

import { useEffect, useState, useSyncExternalStore } from 'react';
import { type ColorKey, KEY_DEFAULTS, KEY_COLORS_MAX, keyOpt } from '../core/colorKey';
import { effectPreset } from '../core/effects';
import { resolveShine, SHINE_LIMITS, type ShineSettings } from '../core/shine';
import type { ClipColorKey } from '../core/model';
import { colorKeyViewId } from '../core/render';
import { keyView } from './keyView';
import { ColorField, NumberField, showToast } from './ui';
import './sound-fx.css';

type Change = (patch: Record<string, unknown>, label: string) => void;

/** Uma linha com barra e número: muda ao soltar (um passo de desfazer); clique duplo volta ao do modelo. */
export function Slider(props: {
  label: string;
  help: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onCommit: (v: number) => void;
  onReset?: () => void;
  testId: string;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const v = drag ?? props.value;
  const commit = () => {
    if (drag === null) return;
    setDrag(null);
    if (Math.abs(drag - props.value) > 1e-9) props.onCommit(drag);
  };
  return (
    <div className="field shine-row">
      <label title={props.help}>{props.label}</label>
      <div className="size-field">
        <input
          className="size-range"
          type="range"
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          value={Math.min(props.max, Math.max(props.min, v))}
          aria-label={props.label}
          title={`${props.help}${props.onReset ? ' Clique duplo: volta ao do modelo.' : ''}`}
          style={{ '--fill': (Math.min(props.max, Math.max(props.min, v)) - props.min) / (props.max - props.min) } as React.CSSProperties}
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={commit}
          onPointerCancel={commit}
          onKeyUp={commit}
          onBlur={commit}
          onKeyDown={(e) => e.stopPropagation()}
          onDoubleClick={() => props.onReset?.()}
          data-testid={`${props.testId}-range`}
        />
        <div className="unit-field size-number">
          <NumberField
            value={v}
            min={props.min}
            max={props.max}
            step={props.step ?? 1}
            digits={props.step && props.step < 1 ? 2 : 0}
            onCommit={props.onCommit}
            testId={props.testId}
          />
          {props.unit && <span>{props.unit}</span>}
        </div>
      </div>
    </div>
  );
}

/** O conta-gotas: o próximo clique na prévia lê a cor e põe na lista (e liga o Ver máscara para conferir). */
function pickColor(id: string, colors: string[], done: (colors: string[]) => void): void {
  keyView.startPick(id, (hex) => {
    if (colors.includes(hex)) return showToast('Essa cor já está na escolha.');
    if (colors.length >= KEY_COLORS_MAX) return showToast(`Até ${KEY_COLORS_MAX} cores: tire uma antes.`, true);
    done([...colors, hex]);
    keyView.setMask(id);
  });
}

/**
 * Selecionar por cor: as cores (conta-gotas), o Ver máscara, a tolerância e a limpeza. `onKey` recebe a mudança na
 * escolha; `onEmpty`, quando a última cor sai.
 */
export function ColorKeyControls({
  id,
  value: key,
  onKey,
  onEmpty,
  what = 'a luz passa',
}: {
  id: string;
  value: ColorKey | null;
  onKey: Change;
  onEmpty: () => void;
  what?: string;
}) {
  const kv = useSyncExternalStore(keyView.subscribe, keyView.get);
  const viewing = kv.view?.id === id && kv.view.mode === 'mask';
  const picking = kv.picking?.id === id;
  const colors = key?.colors ?? [];
  const setKey = onKey;
  const addColor = () => pickColor(id, colors, (next) => onKey({ colors: next }, 'Escolher cor'));
  return (
    <>
      <div className="field">
        <label title="As cores escolhidas. Clique em + e depois na prévia, em cima da cor (pegue o claro e o escuro da mesma área).">Cores</label>
        <div className="shine-colors" data-testid="shine-colors">
          {colors.map((c) => (
            <span key={c} className="shine-swatch" style={{ background: c }} title={c}>
              <button
                aria-label={`Tirar ${c}`}
                onClick={() => (colors.length > 1 ? setKey({ colors: colors.filter((x) => x !== c) }, 'Tirar cor') : onEmpty())}
                data-testid="shine-color-remove"
              >
                ×
              </button>
            </span>
          ))}
          <button
            className={`btn small ${picking ? 'on' : ''}`}
            onClick={() => (picking ? keyView.cancelPick() : addColor())}
            title="Conta-gotas: clique aqui e depois na prévia, em cima da cor. A prévia mostra o vídeo sem a luz enquanto você escolhe. Esc cancela."
            data-testid="shine-pick"
          >
            {picking ? 'Clique na prévia…' : '+ Cor'}
          </button>
        </div>
      </div>
      {key && (
        <>
          <div className="field">
            <label title={`Mostra na prévia onde ${what}: a área escolhida fica como é e o resto escurece.`}>Ver máscara</label>
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={viewing} onChange={(e) => keyView.setMask(e.target.checked ? id : null)} data-testid="shine-view-mask" />
              {viewing ? 'Mostrando a área' : 'Desligado'}
            </label>
          </div>
          {key.colors?.length ? (
            <Slider
              label="Tolerância"
              help="Quanto a cor pode variar e ainda contar: mais pega tons parecidos; menos fica só nas cores escolhidas."
              value={key.tolerance ?? KEY_DEFAULTS.tolerance}
              min={0}
              max={100}
              unit="%"
              onCommit={(v) => setKey({ tolerance: Math.round(v) }, 'Tolerância da cor')}
              testId="shine-tolerance"
            />
          ) : null}
          <Slider
            label="Limpar pedaços"
            help="Tira os pedacinhos soltos menores que isso (% do quadro): manchas da mesma cor fora da área."
            value={keyOpt(key, 'minArea')}
            min={0}
            max={10}
            step={0.1}
            unit="%"
            onCommit={(v) => setKey({ minArea: Math.round(v * 10) / 10 }, 'Limpar pedaços')}
            testId="shine-min-area"
          />
          <div className="field">
            <label title="Os buracos dentro da área (um desenho escuro no meio da cor) também recebem a luz.">Preencher buracos</label>
            <label className="row" style={{ gap: 6 }}>
              <input
                type="checkbox"
                checked={keyOpt(key, 'fillHoles')}
                onChange={(e) => setKey({ fillHoles: e.target.checked }, e.target.checked ? 'Preencher buracos' : 'Sem preencher buracos')}
                data-testid="shine-fill-holes"
              />
              {keyOpt(key, 'fillHoles') ? 'Sim' : 'Não'}
            </label>
          </div>
          <Slider
            label="Crescer"
            help="Aumenta (positivo) ou encolhe (negativo) a área na borda, em pixels."
            value={keyOpt(key, 'grow')}
            min={-30}
            max={30}
            unit="px"
            onCommit={(v) => setKey({ grow: Math.round(v) }, 'Crescer a área')}
            testId="shine-grow"
          />
          <Slider
            label="Borda suave"
            help="Deixa a borda da área macia, sem serrilhado (px)."
            value={keyOpt(key, 'feather')}
            min={0}
            max={20}
            step={0.1}
            unit="px"
            onCommit={(v) => setKey({ feather: Math.round(v * 10) / 10 }, 'Borda suave da área')}
            testId="shine-feather"
          />
        </>
      )}
    </>
  );
}

export function ShineControls({ id, preset, shine, onChange }: { id: string; preset: string; shine: ShineSettings | undefined; onChange: Change }) {
  const pr = effectPreset(preset);
  const s = resolveShine(pr?.params, shine);
  const kv = useSyncExternalStore(keyView.subscribe, keyView.get);
  // O painel fechou (outro clipe, efeito tirado): a prévia volta ao normal.
  useEffect(() => () => keyView.release(id), [id]);
  const picking = kv.picking?.id === id;
  const key = s.key;
  const num = (k: keyof typeof SHINE_LIMITS, label: string, help: string, unit?: string, step?: number) => (
    <Slider
      label={label}
      help={help}
      value={s[k]}
      min={SHINE_LIMITS[k][0]}
      max={k === 'width' ? 400 : k === 'haloWidth' ? 1200 : k === 'streakGap' ? 400 : k === 'streakWidth' ? 120 : SHINE_LIMITS[k][1]}
      step={step}
      unit={unit}
      onCommit={(v) => onChange({ [k]: step && step < 1 ? Math.round(v * 100) / 100 : Math.round(v) }, label)}
      onReset={shine?.[k] !== undefined ? () => onChange({ [k]: null }, `${label}: do modelo`) : undefined}
      testId={`shine-${k}`}
    />
  );
  const addColor = () => pickColor(id, key?.colors ?? [], (colors) => onChange({ area: 'key', key: { colors } }, 'Escolher cor do brilho'));
  return (
    <div className="shine-panel" data-testid="shine-panel">
      <div className="field">
        <label title="Onde a luz passa: em tudo o que a camada mostra, ou só nas cores escolhidas com o conta-gotas (ex.: só a face colorida da logo, sem o céu).">
          Área
        </label>
        <div className="row shine-seg" role="group" aria-label="Área do brilho">
          <button
            className={`chip-btn ${s.area === 'all' ? 'on' : ''}`}
            aria-pressed={s.area === 'all'}
            onClick={() => s.area !== 'all' && onChange({ area: 'all' }, 'Brilho em tudo')}
            data-testid="shine-area-all"
          >
            Tudo
          </button>
          <button
            className={`chip-btn ${s.area === 'key' ? 'on' : ''}`}
            aria-pressed={s.area === 'key'}
            onClick={() => {
              if (s.area === 'key') return;
              if (key) onChange({ area: 'key' }, 'Brilho por cor');
              else addColor();
            }}
            title="Escolha as cores clicando na prévia (conta-gotas)"
            data-testid="shine-area-key"
          >
            Por cor
          </button>
        </div>
      </div>
      {(s.area === 'key' || picking) && (
        <ColorKeyControls
          id={id}
          value={key}
          onKey={(patch, label) => onChange({ area: 'key', key: patch }, label)}
          onEmpty={() => onChange({ area: 'all', key: null }, 'Brilho em tudo')}
        />
      )}
      {num('angle', 'Ângulo', 'A inclinação da faixa de luz: 0 = deitada; positivo desce para a direita ("\\"); negativo, para a esquerda ("/").', '°')}
      <div className="field">
        <label title="Para onde a luz anda: de cima para baixo (o padrão) ou de baixo para cima.">Sentido</label>
        <div className="row shine-seg" role="group" aria-label="Sentido do brilho">
          <button
            className={`chip-btn ${!s.reverse ? 'on' : ''}`}
            aria-pressed={!s.reverse}
            onClick={() => s.reverse && onChange({ reverse: false }, 'Brilho de cima para baixo')}
            data-testid="shine-down"
          >
            Descendo
          </button>
          <button
            className={`chip-btn ${s.reverse ? 'on' : ''}`}
            aria-pressed={s.reverse}
            onClick={() => !s.reverse && onChange({ reverse: true }, 'Brilho de baixo para cima')}
            data-testid="shine-up"
          >
            Subindo
          </button>
        </div>
      </div>
      {num('width', 'Largura', 'A largura da faixa forte de luz (px do vídeo).', 'px')}
      {num('halo', 'Brilho em volta', 'O brilho fraco e largo em volta da faixa (0 = sem).', '%')}
      {num('streak', 'Risco fino', 'Um segundo reflexo, fino, logo atrás da faixa (0 = sem).', '%')}
      {s.streak > 0 && num('streakGap', 'Distância do risco', 'Quanto o risco fino fica atrás da faixa (px).', 'px')}
      {num('texture', 'Seguir a textura', 'A luz pega mais no que é claro e menos no que é escuro dentro da área, como num metal de verdade.', '%')}
      {num('relief', 'Relevo', 'Os detalhes escuros (desenhos, letras) ficam mais escuros enquanto a luz passa, como gravados no metal.', '%')}
      <div className="field">
        <label title="A cor da luz (branco = sol).">Cor da luz</label>
        <ColorField value={s.color} onCommit={(v) => onChange({ color: v }, 'Cor da luz')} title="A cor da luz" />
      </div>
      {num('fadeIn', 'Aparecer', 'Quanto a luz leva para aparecer no começo do trecho (s).', 's', 0.01)}
      {num('fadeOut', 'Sumir', 'Quanto a luz leva para sumir no fim do trecho (s).', 's', 0.01)}
      <p className="hint shine-hint">
        A luz atravessa a área sozinha no trecho do efeito: arraste as pontas da barrinha do efeito no clipe para mudar quando ela entra e sai.
      </p>
    </div>
  );
}

/**
 * Selecionar por cor no clipe (vídeo e imagem): a camada fica só onde tem as cores escolhidas (ou, com Tirar as cores,
 * só onde não tem), quadro a quadro. Junta com as máscaras de forma e serve de molde para o recorte de outra camada.
 */
export function ClipColorKeyField({ id: clipId, value, onChange }: { id: string; value: ClipColorKey | undefined; onChange: (patch: Record<string, unknown> | null, label: string) => void }) {
  const id = colorKeyViewId(clipId);
  const kv = useSyncExternalStore(keyView.subscribe, keyView.get);
  useEffect(() => () => keyView.release(id), [id]);
  const picking = kv.picking?.id === id;
  if (!value && !picking)
    return (
      <div className="field">
        <label title="A camada fica só onde tem as cores que você escolher na prévia (ex.: só a logo colorida, sem o céu atrás). Junta com a máscara de forma.">Selecionar por cor</label>
        <div className="row">
          <button className="btn small" onClick={() => pickColor(id, [], (colors) => onChange({ colors }, 'Selecionar por cor'))} title="Clique aqui e depois na prévia, em cima da cor que fica" data-testid="clip-key-start">
            + Cor
          </button>
        </div>
      </div>
    );
  return (
    <div className="section shine-panel" data-testid="clip-key">
      <h4 title="A camada fica só onde tem estas cores, quadro a quadro. Junta com a máscara de forma e serve de molde para o recorte de outra camada.">Selecionar por cor</h4>
      <ColorKeyControls id={id} value={value ?? null} onKey={(patch, label) => onChange(patch, label)} onEmpty={() => onChange(null, 'Tirar Selecionar por cor')} what="a camada aparece" />
      {value && (
        <>
          <div className="field">
            <label title="Ao contrário: tira as cores escolhidas e deixa o resto (como um fundo verde).">Tirar as cores</label>
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={!!value.invert} onChange={(e) => onChange({ invert: e.target.checked }, e.target.checked ? 'Tirar as cores' : 'Manter as cores')} data-testid="clip-key-invert" />
              {value.invert ? 'Sim (fica o resto)' : 'Não (ficam as cores)'}
            </label>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn small" onClick={() => onChange(null, 'Tirar Selecionar por cor')} data-testid="clip-key-off">
              Tirar
            </button>
          </div>
        </>
      )}
    </div>
  );
}
