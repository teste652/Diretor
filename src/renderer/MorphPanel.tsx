// Uma frase virando a outra (src/core/morph.ts): o botão que liga dois títulos escolhidos e a seção no painel do
// título. Tudo aqui vira operação (updateClip com "morph"), a mesma que a IA usa.

import { type Clip, type Curve, type Easing, type TitleClip, clipLabel, is3D } from '../core/model';
import { DEFAULT_MORPH, MORPH_EASINGS, MORPH_LIMITS, MORPH_ORDERS, type MorphNumber, type MorphOrder, type MorphPart, type MorphSpec } from '../core/morph';
import { round } from '../core/time';
import { CurvePicker } from './CurvePicker';
import { session } from './store';
import { NumberField, run, showToast } from './ui';

const nameOf = (c: Clip): string => (c.kind === 'title' ? c.text.replace(/\s+/g, ' ').trim() : clipLabel(c) || c.id).slice(0, 34) || 'Título';
const isFlatTitle = (c: Clip): c is TitleClip => c.kind === 'title' && !is3D(c);

/** Liga os dois títulos: `from` é a frase de antes, `to` a que nasce dela (o efeito de Entrada dela sai: a passagem é a entrada). */
export function linkPhrases(from: TitleClip, to: TitleClip): boolean {
  const hadIn = !!to.textFx?.in;
  const ok = run([{ op: 'updateClip', clipId: to.id, set: { morph: { from: from.id }, ...(hadIn ? { textFx: { in: null } } : {}) } }], 'Virar a próxima frase');
  if (ok && hadIn) showToast('O efeito de Entrada desta frase saiu: agora ela nasce das letras da frase de antes.');
  return ok;
}

/** O botão do painel de várias camadas: aparece com dois títulos escolhidos. A que começa antes vira a outra. */
export function MorphButton({ list }: { list: Clip[] }) {
  if (list.length !== 2 || !list.every(isFlatTitle)) return null;
  const [a, b] = list as TitleClip[];
  const [from, to] = b.start < a.start ? [b, a] : [a, b];
  if (to.morph?.from === from.id) return null;
  return (
    <div className="field">
      <label title="As letras que existem nas duas frases andam até o lugar novo; as que sobram sobem e somem; as que faltam nascem de baixo. Mudou o texto, a passagem se refaz sozinha.">Frases</label>
      <div className="row wrap">
        <button className="btn small" onClick={() => linkPhrases(from, to) && session.setSelection({ clipIds: [to.id] })} data-testid="multi-morph">
          Virar a próxima frase
        </button>
      </div>
    </div>
  );
}

const ORDER_LABEL: Record<MorphOrder, string> = { left: 'Da esquerda', right: 'Da direita', middle: 'Do meio' };
const PART_LABEL: Record<MorphPart, string> = { stay: 'das letras que ficam', leave: 'das letras que saem', enter: 'das letras que entram' };

/** A seção do título: de qual frase ele nasce e todos os números da passagem. */
export function MorphSection({ clip: c }: { clip: TitleClip }) {
  const p = session.view;
  const m = c.morph;
  const next = p.clips.filter((x): x is TitleClip => x.kind === 'title' && x.morph?.from === c.id);
  if (is3D(c) && !m && !next.length) return null;
  const set = (morph: Partial<MorphSpec> | null, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { morph } }], label);
  // Quem pode ser a frase de antes: os outros títulos planos que começam antes de este acabar.
  const before = p.clips.filter((x): x is TitleClip => isFlatTitle(x) && x.id !== c.id && x.start < c.start + c.duration).sort((x, y) => y.start - x.start);
  const num = (key: MorphNumber, label: string, help: string, step: number, digits: number) => (
    <div className="field">
      <label title={help}>{label}</label>
      <NumberField value={m![key]} min={MORPH_LIMITS[key][0]} max={MORPH_LIMITS[key][1]} step={step} digits={digits} onCommit={(v) => set({ [key]: v }, `Frase: ${label.toLowerCase()}`)} testId={`morph-${key}`} />
    </div>
  );
  const curve = (part: MorphPart) => {
    const [e, k] = [`${part}Ease`, `${part}Curve`] as [`${MorphPart}Ease`, `${MorphPart}Curve`];
    return (
      <div className="field">
        <label title={`Como anda o movimento ${PART_LABEL[part]}`}>Curva</label>
        <CurvePicker
          value={{ ease: m![e], ...(m![k] ? { curve: m![k]! } : {}) }}
          only={MORPH_EASINGS}
          scope={`todas as letras ${PART_LABEL[part].replace('das letras ', '')}`}
          inline
          onPick={(ease: Easing, label) => set({ [e]: ease, ...(ease === 'custom' ? { [k]: m![k] ?? [0.42, 0, 0.58, 1] } : {}) }, `Curva ${PART_LABEL[part]}: ${label}`)}
          onCurve={(cv: Curve) => set({ [e]: 'custom', [k]: cv }, `Curva ${PART_LABEL[part]}`)}
        />
      </div>
    );
  };
  const toggle = (key: 'keep' | 'mix', label: string, help: string) => (
    <div className="field">
      <label title={help}>{label}</label>
      <div className="row">
        <button className={`btn small ${m![key] ? 'on' : ''}`} aria-pressed={m![key]} onClick={() => set({ [key]: !m![key] }, `Frase: ${label.toLowerCase()}`)} data-testid={`morph-${key}`}>
          {m![key] ? 'Ligado' : 'Desligado'}
        </button>
      </div>
    </div>
  );
  return (
    <div className="section" data-testid="morph-section">
      <h4 title="Este título nasce das letras de outro: as letras iguais andam até o lugar novo, as que sobram sobem e somem, as que faltam nascem de baixo. A conta é feita com o texto dos dois: mudou o texto, a letra ou o tamanho, a passagem se refaz.">Virar a próxima frase</h4>
      {next.map((x) => (
        <div className="field" key={x.id}>
          <label title="Quando a frase seguinte começa a nascer, esta some: as letras dela passam a ser desenhadas pela outra">Vira a frase</label>
          <div className="row wrap">
            <button className="btn small" onClick={() => session.setSelection({ clipIds: [x.id] })} data-testid="morph-next">
              {nameOf(x)}
            </button>
          </div>
        </div>
      ))}
      {!is3D(c) && (
        <div className="field">
          <label title="A frase de antes: as letras dela viram as desta">Nasce da frase</label>
          <select
            className="input"
            value={m?.from ?? ''}
            onChange={(e) => {
              const from = before.find((x) => x.id === e.target.value);
              if (!from) set(null, 'Tirar a passagem entre as frases');
              else if (m) set({ from: from.id }, 'Frase de antes');
              else linkPhrases(from, c);
            }}
            data-testid="morph-from"
          >
            <option value="">Nenhuma</option>
            {before.map((x) => (
              <option key={x.id} value={x.id}>
                {nameOf(x)}
              </option>
            ))}
          </select>
        </div>
      )}
      {m && (
        <>
          <div className="field">
            <label title="Quando as letras começam a andar (s do vídeo). Até lá aparece a frase de antes. O comum: o início deste título.">Começo (s)</label>
            <NumberField value={round(c.start + m.delay)} min={c.start} max={c.start + MORPH_LIMITS.delay[1]} step={1 / 30} digits={3} onCommit={(v) => set({ delay: Math.max(0, round(v - c.start)) }, 'Frase: começo')} testId="morph-start" />
          </div>
          <div className="field">
            <label title="De onde conta o atraso pela posição: a letra mais perto dessa borda sai (e entra) primeiro">Ordem</label>
            <div className="row wrap">
              {MORPH_ORDERS.map((o) => (
                <button key={o} className={`btn small ${m.order === o ? 'on' : ''}`} aria-pressed={m.order === o} onClick={() => set({ order: o }, `Frase: ${ORDER_LABEL[o].toLowerCase()}`)} data-testid={`morph-order-${o}`}>
                  {ORDER_LABEL[o]}
                </button>
              ))}
            </div>
          </div>
          <div className="section">
            <h4 title="As letras que existem nas duas frases, na mesma ordem e na mesma linha">Letras que ficam</h4>
            {toggle('keep', 'Andar até o lugar', 'Desligado: todas as letras de antes saem e todas as novas entram')}
            {m.keep && (
              <>
                {num('reach', 'Distância máxima', 'Uma letra só anda até a igual a ela se as duas estão a menos que isso uma da outra na horizontal (px). Mais longe: uma sai e a outra entra.', 10, 0)}
                {num('stayWait', 'Espera (s)', 'Quanto tempo depois do começo elas começam a andar', 0.01, 2)}
                {num('stayTime', 'Duração (s)', 'Quanto tempo levam para chegar', 0.01, 2)}
                {curve('stay')}
                {toggle('mix', 'Misturar a cor', 'A cor da letra passa da antiga para a nova no caminho. Desligado: ela já sai na cor nova.')}
              </>
            )}
          </div>
          <div className="section">
            <h4 title="As letras da frase de antes que não existem na nova: sobem e somem desfocadas">Letras que saem</h4>
            {num('leaveTime', 'Duração (s)', 'Quanto tempo cada letra leva para sumir', 0.01, 2)}
            {num('leaveStep', 'Atraso pela posição', 'Segundos a mais para cada 1000 px de distância da borda do texto: as letras saem em fila', 0.01, 2)}
            {num('leaveRise', 'Subida (%)', 'Quanto a letra sobe enquanto some, em % do tamanho dela. Negativo: desce.', 1, 0)}
            {num('leaveBlur', 'Desfoque (px)', 'Quanto ela desfoca até sumir', 1, 0)}
            {curve('leave')}
          </div>
          <div className="section">
            <h4 title="As letras da frase nova que não existiam na de antes: nascem de baixo, desfocadas">Letras que entram</h4>
            {num('enterWait', 'Espera (s)', 'Quanto tempo depois do começo a primeira letra aparece', 0.01, 2)}
            {num('enterTime', 'Duração (s)', 'Quanto tempo cada letra leva para chegar', 0.01, 2)}
            {num('enterStep', 'Atraso pela posição', 'Segundos a mais para cada 1000 px de distância da borda do texto: as letras entram em fila', 0.01, 2)}
            {num('enterLine', 'Atraso por linha (s)', 'Segundos a mais para cada linha de baixo', 0.01, 2)}
            {num('enterRise', 'De baixo (%)', 'De quanto abaixo do lugar a letra vem, em % do tamanho dela. Negativo: vem de cima.', 1, 0)}
            {num('enterBlur', 'Desfoque (px)', 'Com quanto desfoque ela nasce', 1, 0)}
            {curve('enter')}
          </div>
          <div className="field">
            <label>Passagem</label>
            <div className="row wrap">
              <button className="btn small" title="Volta todos os números para os do anúncio" onClick={() => set({ ...DEFAULT_MORPH }, 'Frase: números de fábrica')} data-testid="morph-reset">
                Números de fábrica
              </button>
              <button className="btn small" title="As duas frases voltam a ser títulos comuns, um depois do outro" onClick={() => set(null, 'Tirar a passagem entre as frases')} data-testid="morph-off">
                Tirar
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
