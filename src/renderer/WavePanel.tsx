// Onda em círculo (src/core/waveSpec.ts): o botão que cria a transição entre duas camadas (ou grupos) escolhidas e o
// painel dela. Tudo aqui vira operação (addClip com "wave", updateClip com "wave"), a mesma que a IA usa.

import { groupMembers, isGroup } from '../core/attach';
import { type Clip, type Curve, type Easing, type Project, clipLabel, isLayer3DKind, newId } from '../core/model';
import { propDef } from '../core/properties';
import { round } from '../core/time';
import { WAVE_DURATION, WAVE_DURATION_LIMITS, WAVE_EASINGS, type WaveSpec } from '../core/waveSpec';
import { type WaveClip, isWave } from '../core/waves';
import { CurvePicker } from './CurvePicker';
import { PropRow } from './Inspector';
import { LookRow } from './LookPanel';
import { Slider } from './ShinePanel';
import { playback, session } from './store';
import { NumberField, TextField, run, showToast } from './ui';

const nameOf = (c: Clip): string => (clipLabel(c) || (isGroup(c) ? 'Grupo' : c.id)).slice(0, 40);

/** As camadas e os grupos que podem ser uma cena da onda (as de dentro de um grupo também: a onda pode trocar só uma peça). */
const scenes = (p: Project): Clip[] => p.clips.filter((c) => isLayer3DKind(c.kind) && !isWave(c));

/**
 * Cria a onda entre as duas escolhidas: sai a que começa antes (ou a escolhida primeiro) e entra a outra. A onda
 * começa quando a segunda começa, se as duas se encontram no tempo; senão, na agulha.
 */
export function addWaveBetween(a: Clip, b: Clip): void {
  const [out, into] = b.start < a.start ? [b, a] : [a, b];
  const meet = into.start >= out.start && into.start < out.start + out.duration;
  const start = round(meet ? into.start : playback.get().time);
  const id = newId('onda');
  if (run([{ op: 'addClip', clip: { kind: 'shape', id, start, duration: WAVE_DURATION, wave: { out: out.id, in: into.id } } }], 'Onda em círculo')) {
    session.setSelection({ clipIds: [id] });
    if (!meet) showToast('A onda entrou na agulha. As duas cenas precisam estar na linha do tempo enquanto ela passa.');
  }
}

/** O botão do painel de várias camadas: aparece com duas camadas (ou grupos) escolhidas. */
export function WaveButton({ list }: { list: Clip[] }) {
  if (list.length !== 2 || list.some(isWave)) return null;
  return (
    <div className="field">
      <label title="Um círculo cresce a partir de um ponto: dentro dele aparece a segunda cena, fora continua a primeira, com um anel de luz na borda. As duas continuam editáveis.">Transição</label>
      <div className="row wrap">
        <button className="btn small" onClick={() => addWaveBetween(list[0], list[1])} data-testid="multi-wave">
          Onda em círculo
        </button>
      </div>
    </div>
  );
}

export function WavePanel({ clip: c, time: t }: { clip: WaveClip; time: number }) {
  const p = session.view;
  const w = c.wave;
  const set = (wave: Omit<Partial<WaveSpec>, 'follow'> & { follow?: string | null }, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { wave } }], label);
  const list = scenes(p);
  // Uma cena não pode ser as duas pontas, nem a onda seguir um grupo.
  const pick = (key: 'out' | 'in', label: string, help: string) => (
    <div className="field">
      <label title={help}>{label}</label>
      <select className="input" value={w[key]} onChange={(e) => set({ [key]: e.target.value }, `Onda: ${label.toLowerCase()}`)} data-testid={`wave-${key}`}>
        {list
          .filter((x) => x.id !== w[key === 'out' ? 'in' : 'out'])
          .map((x) => (
            <option key={x.id} value={x.id}>
              {nameOf(x)}
            </option>
          ))}
      </select>
    </div>
  );
  const inside = new Set([w.out, w.in].flatMap((id) => [id, ...groupMembers(p, id).map((m) => m.id)]));
  return (
    <div data-testid="wave-panel">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>Onda em círculo</strong>
      </div>
      <div className="field">
        <label>Nome</label>
        <TextField value={c.name} onCommit={(v) => v.trim() && run([{ op: 'updateClip', clipId: c.id, set: { name: v.trim() } }], 'Nome da onda')} testId="wave-name" />
      </div>
      <div className="field">
        <label>Início (s)</label>
        <NumberField value={c.start} min={0} step={1 / 30} digits={3} onCommit={(v) => run([{ op: 'updateClip', clipId: c.id, set: { start: v } }], 'Mover a onda')} testId="wave-start" />
      </div>
      <div className="field">
        <label title="Quanto tempo o círculo leva para tomar a tela">Duração (s)</label>
        <NumberField value={c.duration} min={WAVE_DURATION_LIMITS[0]} max={WAVE_DURATION_LIMITS[1]} step={0.05} digits={2} onCommit={(v) => run([{ op: 'updateClip', clipId: c.id, set: { duration: v } }], 'Duração da onda')} testId="wave-duration" />
      </div>
      <div className="section">
        <h4 title="As duas cenas continuam vivas: dá para mexer no texto, na imagem ou na animação delas a qualquer hora">Cenas</h4>
        {pick('out', 'Sai', 'A cena que está na tela e fica só do lado de fora do círculo, até sumir')}
        {pick('in', 'Entra', 'A cena que aparece dentro do círculo. Antes de a onda começar, ela não aparece')}
        <div className="field">
          <label>Sentido</label>
          <div className="row wrap">
            <button className={`btn small ${w.close ? '' : 'on'}`} title="O círculo nasce no centro e cresce" onClick={() => set({ close: false }, 'Onda: abrir')} data-testid="wave-open">
              Abrir
            </button>
            <button className={`btn small ${w.close ? 'on' : ''}`} title="O círculo começa grande e fecha no centro: a cena que sai fica dentro dele" onClick={() => set({ close: true }, 'Onda: fechar')} data-testid="wave-close">
              Fechar
            </button>
            <button className="btn small" title="A que sai passa a entrar, e a que entra passa a sair" onClick={() => set({ out: w.in, in: w.out }, 'Onda: trocar as cenas')} data-testid="wave-swap">
              Trocar
            </button>
          </div>
        </div>
      </div>
      <div className="section">
        <h4 title="De onde o círculo nasce. Dá para arrastar a bolinha na prévia, e animar com ◆.">Centro</h4>
        <PropRow clip={c} def={propDef('x')!} time={t} testId="wave-x" />
        <PropRow clip={c} def={propDef('y')!} time={t} testId="wave-y" />
        <div className="field">
          <label title="O centro acompanha o meio desta camada, e a Posição acima soma por cima dela">Seguir</label>
          <select className="input" value={w.follow ?? ''} onChange={(e) => set({ follow: e.target.value || null }, 'Onda: seguir uma camada')} data-testid="wave-follow">
            <option value="">Nenhuma</option>
            {list
              .filter((x) => !isGroup(x))
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {nameOf(x)}
                  {inside.has(x.id) ? ' (da cena)' : ''}
                </option>
              ))}
          </select>
        </div>
      </div>
      <div className="section">
        <h4>Círculo</h4>
        <LookRow clip={c} prop="waveRadius" time={t} label="Raio final" help="Até onde o círculo cresce, em px. 0: sozinho, até passar do canto mais distante do quadro." testId="wave-radius" />
        <div className="field">
          <label title="Como o raio anda do começo ao fim da onda">Curva</label>
          <CurvePicker
            value={{ ease: w.ease, ...(w.curve ? { curve: w.curve } : {}) }}
            only={WAVE_EASINGS}
            scope="a onda inteira"
            inline
            onPick={(ease: Easing, label) => set({ ease, ...(ease === 'custom' ? { curve: w.curve ?? [0.65, 0, 0.35, 1] } : {}) }, `Curva da onda: ${label}`)}
            onCurve={(curve: Curve) => set({ ease: 'custom', curve }, 'Curva da onda')}
          />
        </div>
        <LookRow clip={c} prop="waveSoft" time={t} label="Borda suave" help="0: a borda do círculo é um corte seco. Maior: uma cena se desmancha na outra numa faixa desta largura." testId="wave-soft" />
        <Slider
          label="Rastro ao andar"
          help="Desfoque de movimento: enquanto o círculo cresce, a borda e o anel saem borrados no caminho que andaram, como numa câmera. 50 é o de cinema."
          value={c.motionBlur ?? 0}
          min={0}
          max={100}
          unit="%"
          onCommit={(motionBlur) => run([{ op: 'updateClip', clipId: c.id, set: { motionBlur } }], motionBlur ? 'Rastro da onda' : 'Tirar o rastro da onda')}
          onReset={() => run([{ op: 'updateClip', clipId: c.id, set: { motionBlur: 50 } }], 'Rastro da onda')}
          testId="wave-motion-blur"
        />
      </div>
      <div className="section">
        <h4 title="A luz que anda na borda do círculo">Anel</h4>
        <div className="field">
          <label>Anel de luz</label>
          <div className="row">
            <button className={`btn small ${w.ring ? 'on' : ''}`} aria-pressed={w.ring} onClick={() => set({ ring: !w.ring }, w.ring ? 'Tirar o anel da onda' : 'Anel da onda')} data-testid="wave-ring">
              {w.ring ? 'Ligado' : 'Desligado'}
            </button>
          </div>
        </div>
        {w.ring && (
          <>
            <LookRow clip={c} prop="wavePower" time={t} label="Força" help="100: o anel inteiro. Ele já enfraquece sozinho conforme o círculo chega ao fim." testId="wave-power" />
            <LookRow clip={c} prop="waveInner" time={t} label="Para dentro" help="Quanto o brilho entra no círculo, em px" testId="wave-inner" />
            <LookRow clip={c} prop="waveOuter" time={t} label="Para fora" help="Quanto o brilho passa da borda do círculo, em px" testId="wave-outer" />
            <LookRow clip={c} prop="waveGlow" time={t} label="Cor do brilho" testId="wave-glow" />
            <LookRow clip={c} prop="waveCore" time={t} label="Cor do miolo" help="A linha mais clara, bem na borda do círculo" testId="wave-core" />
          </>
        )}
      </div>
    </div>
  );
}
