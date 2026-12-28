// Efeitos de texto (painel do título e da legenda): entradas (digitando, hacker, letra a letra...), efeitos que ficam
// o tempo todo (glitch, onda, neon piscando...), saídas e estilos (degradê, holográfico, cromado, vidro, vazado). Cada
// quadrinho mostra o efeito de verdade, desenhado pelo mesmo renderFrame da prévia e da exportação a partir da mesma
// operação textEffect que vai para o projeto. Um clique aplica (um passo de desfazer); "Nenhum" tira.

import { createTileWatch } from './quietLoop';
import { useEffect, useRef, useState } from 'react';
import { backgroundOps } from '../core/backgrounds';
import { type Clip, createProject, type Project } from '../core/model';
import { applyOps, type Op } from '../core/operations';
import { renderFrame } from '../core/render';
import { CURVE, curveNatural, FADE_TIME, effectsFor, FX_COLORS_MAX, FILL_PROPS, FX_EXTRAS, type FxExtra, fxDuration, hasExtra, LETTER_TIMED, type LetterOrder, LETTER_ORDER_LABEL, LETTER_ORDERS, type TextFxPick, type TextFxSlot, TEXT_FX_SLOT_LABEL, textEffect, wordsOf } from '../core/textFx';
import { propDef } from '../core/properties';
import { CurvePicker, EASE_LABEL } from './CurvePicker';
import type { Easing } from '../core/model';
import { letterCount as charsOf } from '../core/typing';
import { PropRow } from './Inspector';
import { TypingFields } from './TypingPanel';
import { fmtTime, useMarks } from './store';
import { ColorField, NumberField, run, toHex } from './ui';

type TextClip = Extract<Clip, { kind: 'title' | 'caption' }>;
const TABS: TextFxSlot[] = ['in', 'loop', 'out', 'look'];
const SPEEDS: [string, number][] = [
  ['Rápida', 0.6],
  ['Normal', 1],
  ['Lenta', 1.6],
];
const AMOUNTS: [string, number][] = [
  ['Suave', 0.5],
  ['Normal', 1],
  ['Forte', 1.8],
];
const NONE = 'none';

// ---------- prévias ----------

const DEMO_W = 1280;
const DEMO_H = 720;
const DEMO_TEXT = 'Texto';
const LEAD = 0.25;

/** Um projeto de mentira (fundo e um título grande) com o efeito aplicado pela mesma operação do projeto. */
function demoProject(slot: TextFxSlot, effect: string): { p: Project; cycle: number } | null {
  try {
    const base = createProject();
    base.settings = { width: DEMO_W, height: DEMO_H, fps: 30 };
    const chars = DEMO_TEXT.length;
    const d = effect === NONE ? 0 : fxDuration({ effect: effect as never }, chars);
    // Entrada: aparece, fica um pouco e recomeça. Saída: fica um pouco e sai. O resto: repete a cada 4 s.
    const [start, duration, cycle] = slot === 'in' ? [LEAD, d + 1, LEAD + d + 1] : slot === 'out' ? [0, d + 0.9, d + 1.3] : [0, 60, 4];
    const ops: Op[] = [
      ...backgroundOps(base, { background: slot === 'look' ? 'aurora' : 'grid-azul', at: 0, duration: 60, id: 'bg' }),
      { op: 'addClip', clip: { kind: 'title', id: 'demo', text: DEMO_TEXT, start, duration, style: { fontSize: 290, fontWeight: 900, ...(effect === 'tint' ? { color: TINT_COLOR } : {}) } } },
      ...(effect === NONE ? [] : [{ op: 'textEffect' as const, clipId: 'demo', effect }]),
    ];
    return { p: applyOps(base, ops).project, cycle };
  } catch {
    return null;
  }
}
const demos = new Map<string, { p: Project; cycle: number } | null>();
const demoOf = (slot: TextFxSlot, effect: string) => {
  const k = `${slot}:${effect}`;
  if (!demos.has(k)) demos.set(k, demoProject(slot, effect));
  return demos.get(k)!;
};

/** Um relógio só para os quadrinhos da aba aberta, a 20 quadros por segundo. */
const T0 = performance.now();
function usePreviewLoop(canvases: React.MutableRefObject<Map<string, HTMLCanvasElement>>, slot: TextFxSlot) {
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const watch = createTileWatch();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 50) return;
      last = now;
      for (const [effect, cv] of canvases.current) {
        const demo = demoOf(slot, effect);
        // Só os quadrinhos à vista, com ninguém mexendo e a prévia parada (quietLoop.ts).
        if (!demo || !watch.ready(cv)) continue;
        const ctx = cv.getContext('2d');
        if (!ctx) continue;
        const dpr = window.devicePixelRatio || 1;
        const W = Math.round((cv.clientWidth || 90) * dpr);
        const H = Math.round((W * DEMO_H) / DEMO_W);
        if (cv.width !== W) cv.width = W;
        if (cv.height !== H) cv.height = H;
        const t = ((now - T0) / 1000) % demo.cycle;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        renderFrame(ctx, demo.p, t, { getVideoFrame: () => null, scale: W / DEMO_W, offset: { x: 0, y: 0 } });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      watch.dispose();
    };
  }, [canvases, slot]);
}

// ---------- painel ----------

/** Os que sobem com o tempo de cada letra à mostra (Subir em curva, Subir letra a letra, Sair de trás da linha): a altura e o lado de onde a letra vem, o tempo entre as letras e de cada uma, a ordem e os jeitos. */
function CurveFields({ clip: c, pick, slot }: { clip: TextClip; pick: TextFxPick; slot: 'in' | 'out' }) {
  const out = slot === 'out';
  const fs = c.style.fontSize;
  const own = LETTER_TIMED[pick.effect] ?? LETTER_TIMED.letterFade!;
  const id = pick.effect;
  // Só o que muda alguma coisa neste efeito: no Escrever em luz e no Surgir a letra não sai do lugar.
  const timed = !!LETTER_TIMED[id];
  const moves = timed && id !== 'neonWrite' && id !== 'letterFade';
  const extra = (k: FxExtra) => hasExtra(id, k);
  const down = (pick.dir ?? own.dir ?? 'up') === 'down';
  const px = (k: 'thick' | 'edge') => pick[k] ?? Math.round(FX_EXTRAS[k].def * fs * 10) / 10;
  const rise = pick.rise ?? Math.round(own.rise * fs);
  const side = pick.side ?? Math.round(own.side * fs);
  const word = (pick.by ?? own.by) === 'word';
  // Com a duração guardada, os tempos de cada letra esticam com ela: mostra os de verdade.
  const stretch = pick.duration !== undefined && timed ? pick.duration / curveNatural(pick, charsOf(c.text), wordsOf(c.text)) : 1;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const gap = Math.min(CURVE.GAP_MAX, r3((pick.gap ?? own.gap) * stretch));
  const each = Math.min(CURVE.EACH_MAX, Math.max(CURVE.EACH_MIN, r3((pick.each ?? own.each) * stretch)));
  const save = (patch: Partial<TextFxPick>, label: string) => {
    // Mexendo no tempo de uma letra, a duração guardada (da IA ou do trecho marcado) sai e valem os segundos mostrados.
    const retime = pick.duration !== undefined && timed && (patch.gap ?? patch.each ?? patch.by ?? patch.order) !== undefined;
    const ops: Op[] = retime
      ? [{ op: 'textEffect', clipId: c.id, effect: null, slot }, { op: 'textEffect', clipId: c.id, effect: pick.effect, ...withoutDuration(pick), gap, each, ...patch }]
      : [{ op: 'textEffect', clipId: c.id, effect: pick.effect, ...patch }];
    run(ops, `${textEffect(pick.effect)!.label}: ${label}`);
  };
  const num = (label: string, value: number, unit: string, min: number, max: number, step: number, digits: number, key: 'rise' | 'side' | 'gap' | 'each' | 'wait' | 'thick' | 'angle' | 'edge' | 'blur' | 'fadeTime', title: string) => (
    <div className="field" title={title}>
      <label>{label}</label>
      <div className="unit-field">
        <NumberField value={value} min={min} max={max} step={step} digits={digits} onCommit={(v) => save({ [key]: v }, label)} testId={`text-fx-curve-${key}`} />
        <span>{unit}</span>
      </div>
    </div>
  );
  const check = (label: string, on: boolean, key: 'overshoot' | 'fade' | 'cut' | 'dot', title: string) => (
    <label className="row" style={{ gap: 6, alignItems: 'center' }} title={title}>
      <input type="checkbox" checked={on} onChange={(e) => save({ [key]: e.target.checked }, label)} data-testid={`text-fx-curve-${key}`} />
      <span className="hint" style={{ margin: 0 }}>
        {label}
      </span>
    </label>
  );
  return (
    <div className="text-fx-curve" data-testid="text-fx-curve">
      {moves && (
        <div className="field" title={out ? 'Para onde o texto vai quando sai.' : 'De onde o texto vem quando entra.'}>
          <label>{out ? 'Vai para' : 'Vem de'}</label>
          <select className="input" value={down ? 'down' : 'up'} onChange={(e) => save({ dir: e.target.value as 'up' | 'down' }, out ? 'Para onde vai' : 'De onde vem')} data-testid="text-fx-curve-dir">
            <option value="up">{out ? 'Cima' : 'Baixo'}</option>
            <option value="down">{out ? 'Baixo' : 'Cima'}</option>
          </select>
        </div>
      )}
      {moves && num('Altura', rise, 'px', 0, CURVE.RISE_MAX, 1, 0, 'rise', out ? 'Quantos px cada letra anda para sair.' : 'De quantos px de distância do lugar cada letra vem.')}
      {moves && id !== 'diagonalReveal' && num('De lado', side, 'px', -CURVE.RISE_MAX, CURVE.RISE_MAX, 1, 0, 'side', out ? 'Quantos px de lado a letra vai: + para a direita, − para a esquerda, 0 sai reto.' : 'Quantos px de lado a letra vem: + da esquerda, − da direita, 0 sobe reto.')}
      {extra('wait') && num('Esperar', pick.wait ?? 0, 's', 0, FX_EXTRAS.wait.max, 0.05, 2, 'wait', 'Quanto tempo o texto fica apagado antes de começar. Com o Tubo apagado do neon ligado, dá para ver o letreiro escuro.')}
      {extra('thick') && num('Espessura', px('thick'), 'px', FX_EXTRAS.thick.min, FX_EXTRAS.thick.max, 0.5, 1, 'thick', 'A grossura da linha que escreve.')}
      {extra('angle') && num('Inclinação', pick.angle ?? FX_EXTRAS.angle.def, '°', -90, 90, 1, 0, 'angle', '0 revela da esquerda para a direita; 90, de cima para baixo.')}
      {extra('edge') && num('Borda macia', px('edge'), 'px', 0, FX_EXTRAS.edge.max, 1, 0, 'edge', 'Quanto maior, mais suave o texto surge.')}
      {extra('blur') && num('Desfoque', pick.blur ?? 0, 'px', 0, FX_EXTRAS.blur.max, 1, 0, 'blur', out ? 'Cada letra sai desfocando até este tanto. 0: sai nítida.' : 'Cada letra nasce desfocada e fica nítida ao chegar no lugar. 0: já nasce nítida.')}
      {id === 'neonWrite' && (
        <div className="field" title="A cor da linha que escreve. Sem mexer: a cor do neon ou do texto.">
          <label>Cor da linha</label>
          <ColorField value={toHex(pick.colors?.[0] ?? c.style.neon?.color ?? c.style.color)} title="Cor da linha" onCommit={(v) => save({ colors: [v] }, 'Cor da linha')} />
        </div>
      )}
      {timed && (
        <>
          <div className="field" title="Uma letra de cada vez ou a palavra inteira junta.">
            <label>{out ? 'Sai' : moves ? 'Sobe' : 'Uma por vez'}</label>
            <select className="input" value={word ? 'word' : 'letter'} onChange={(e) => save({ by: e.target.value as 'letter' | 'word' }, 'Letra ou palavra')} data-testid="text-fx-curve-by">
              <option value="letter">Letra por letra</option>
              <option value="word">Palavra por palavra</option>
            </select>
          </div>
          {num(word ? 'Entre palavras' : 'Entre letras', gap, 's', 0, CURVE.GAP_MAX, 0.01, 2, 'gap', 'Quanto tempo uma letra espera a outra para sair.')}
          {num(word ? 'Cada palavra' : 'Cada letra', each, 's', CURVE.EACH_MIN, CURVE.EACH_MAX, 0.01, 2, 'each', out ? 'Quanto tempo cada letra leva para sair.' : 'Quanto tempo cada letra leva para chegar.')}
          <div className="field" title={out ? 'Qual letra sai primeiro.' : 'Qual letra sobe primeiro.'}>
            <label>Ordem</label>
            <select className="input" value={pick.order ?? 'left'} onChange={(e) => save({ order: e.target.value as LetterOrder }, 'Ordem')} data-testid="text-fx-curve-order">
              {LETTER_ORDERS.map((o) => (
                <option key={o} value={o}>
                  {LETTER_ORDER_LABEL[o]}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      {moves && (
        <div className="field" style={{ gridTemplateColumns: '1fr' }} title="Como cada letra acelera e chega. Dá para escolher uma pronta ou desenhar a sua.">
          <label>Curva</label>
          <CurvePicker
            value={{ ease: pick.ease ?? ((pick.overshoot ?? own.overshoot) ? (out ? 'backIn' : 'backOut') : out ? 'easeIn' : 'easeOut'), curve: pick.curve }}
            scope="cada letra ou palavra"
            inline
            onPick={(ease) => save({ ease }, 'Curva')}
            onCurve={(curve) => save({ ease: 'custom', curve }, 'Curva')}
          />
        </div>
      )}
      {moves && (pick.fade ?? own.fade) && (
        <>
          {num(out ? 'Some em' : 'Surge em', pick.fadeTime ?? FADE_TIME, '%', 5, 100, 5, 0, 'fadeTime', out ? 'Quanto do tempo de cada letra ela leva para sumir (100: some durante a saída toda).' : 'Quanto do tempo de cada letra ela leva para aparecer inteira (100: aparece durante a subida toda).')}
          <div className="field" title="A curva do surgimento, separada da curva do movimento.">
            <label>{out ? 'Curva do sumiço' : 'Curva do surgimento'}</label>
            <select className="input" value={pick.fadeEase ?? 'linear'} onChange={(e) => save({ fadeEase: e.target.value as Easing }, 'Curva do surgimento')} data-testid="text-fx-curve-fadeEase">
              {(['linear', 'easeIn', 'easeOut', 'easeInOut'] as const).map((e) => (
                <option key={e} value={e}>
                  {EASE_LABEL[e]}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      <div className="row wrap" style={{ gap: 14, margin: '4px 0 6px' }}>
        {extra('dot') && check('Ponto aceso na ponta', pick.dot ?? true, 'dot', 'Um ponto de luz anda na frente da linha.')}
        {moves && check(out ? 'Sair para trás da linha' : 'Sair de trás da linha', pick.cut ?? own.cut, 'cut', 'A parte que está do outro lado da linha do texto fica escondida.')}
        {moves && !pick.ease && check(out ? 'Recuar antes de ir' : 'Passar do ponto', pick.overshoot ?? own.overshoot, 'overshoot', out ? 'A letra recua um pouco e só então sai.' : 'A letra passa um pouco do lugar e volta.')}
        {moves && check(out ? 'Sumir aos poucos' : 'Surgir aos poucos', pick.fade ?? own.fade, 'fade', out ? 'A letra some aos poucos enquanto sai.' : 'A letra aparece aos poucos enquanto sobe (desligado: já sai inteira).')}
      </div>
    </div>
  );
}

/** As opções de uma escolha sem a duração (para mandar de novo depois de tirar o efeito). */
function withoutDuration(pick: TextFxPick): Partial<TextFxPick> {
  const { duration: _d, effect: _e, ...rest } = pick;
  return rest;
}

/** Cores para a cor nova do degradê (a primeira que ainda não está nele). */
const GRADIENT_NEXT = ['#ffad5e', '#d43fd0', '#5b63ee', '#38d6ff', '#ffd400'];

/** Degradê: as cores de baixo (até 4, a de cima é a cor do texto) e o Suavizar cores. */
function GradientFields({ pick, save }: { pick: TextFxPick; save: (colors: string[], soft: number) => void }) {
  const colors = pick.colors?.length ? pick.colors : (textEffect('gradient')?.colors ?? ['#ff4fa3']);
  const soft = pick.soft ?? 100;
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? soft;
  const commit = () => {
    if (drag !== null && drag !== soft) save(colors, drag);
    setDrag(null);
  };
  const add = () => save([...colors, GRADIENT_NEXT.find((c) => !colors.includes(c)) ?? colors[colors.length - 1]!], soft);
  return (
    <div className="text-fx-colors" data-testid="text-fx-gradient">
      {colors.map((col, i) => {
        const label = colors.length === 1 ? 'Cor de baixo' : `Cor ${i + 2}`;
        return (
          <div key={i} className="field" title="A Cor 1, em cima, é a cor do texto (no Estilo).">
            <label>{label}</label>
            <div className="row">
              <ColorField
                value={col}
                title={label}
                onCommit={(v) => {
                  const next = [...colors];
                  next[i] = v;
                  save(next, soft);
                }}
              />
              {colors.length > 1 && (
                <button className="btn" title="Tirar esta cor do degradê" onClick={() => save(colors.filter((_, j) => j !== i), soft)} data-testid={`text-fx-color-remove-${i}`}>
                  ×
                </button>
              )}
            </div>
          </div>
        );
      })}
      {colors.length < FX_COLORS_MAX && (
        <button className="btn" title="Mais uma cor no degradê, embaixo das outras" onClick={add} data-testid="text-fx-color-add">
          + Cor
        </button>
      )}
      {colors.length > 0 && (
        <div className="field" title="Quanto uma cor se mistura com a outra: 100% é a mistura toda, 0% faz faixas de corte seco.">
          <label>Suavizar cores</label>
          <div className="size-field">
            <input
              className="size-range"
              type="range"
              min={0}
              max={100}
              step={1}
              value={shown}
              aria-label="Suavizar cores"
              style={{ '--fill': shown / 100 } as React.CSSProperties}
              onChange={(e) => setDrag(Number(e.target.value))}
              onPointerUp={commit}
              onPointerCancel={commit}
              onKeyUp={commit}
              onBlur={commit}
              onKeyDown={(e) => e.key.startsWith('Arrow') && e.stopPropagation()}
              data-testid="text-fx-soft-range"
            />
            <div className="unit-field size-number">
              <NumberField value={shown} min={0} max={100} step={1} digits={0} onCommit={(v) => save(colors, Math.round(v))} testId="text-fx-soft" />
              <span>%</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const FILL_LABEL: Record<(typeof FILL_PROPS)[number], [string, string]> = {
  fillZoom: ['Tamanho do vídeo', 'O tamanho do vídeo dentro das letras: 100% é o mesmo da cena; menos mostra mais da cena em cada letra.'],
  fillX: ['Lugar ↔', 'De que lado da cena vem o pedaço. Com ◆ no começo e no fim, o vídeo passa por dentro das letras.'],
  fillY: ['Lugar ↕', 'De que altura da cena vem o pedaço: para mais, vem de baixo.'],
  fillSpread: ['Cada letra diferente', '0: uma imagem só passa por todas as letras. 100: cada letra mostra um pedaço bem diferente.'],
  fillLight: ['Luz do vídeo', 'Clareia (+) ou escurece (−) o vídeo dentro das letras, para elas se destacarem.'],
  fillShadow: ['Sombra', 'A sombra que separa as letras da cena.'],
  fillGlow: ['Brilho em volta', 'As letras claras acendem um pouco o que está em volta, com a cor delas.'],
};

/** Vídeo na letra: os ajustes, cada um com pontos de animação. */
function FillFields({ clip: c, time }: { clip: TextClip; time: number }) {
  return (
    <div data-testid="text-fx-fill">
      {FILL_PROPS.map((name) => (
        <div key={name} title={FILL_LABEL[name][1]}>
          <PropRow clip={c} def={propDef(name)!} time={time} label={FILL_LABEL[name][0]} testId={`text-fx-${name}`} />
        </div>
      ))}
    </div>
  );
}

/** Cor transparente: a cor da letra e quanto o fundo aparece nela. */
function TintFields({ clip: c, time }: { clip: TextClip; time: number }) {
  return (
    <div data-testid="text-fx-tint-fields">
      {!c.props.textColor?.keyframes.length && (
        <div className="field" title="A cor das letras (a mesma Cor do Estilo).">
          <label>Cor da letra</label>
          <ColorField value={toHex(c.style.color)} title="Cor da letra" onCommit={(v) => run([{ op: 'updateClip', clipId: c.id, set: { style: { color: v } } }], 'Cor do texto')} />
        </div>
      )}
      <div title="0: a cor cheia, sem mostrar o fundo. 100: as partes claras do vídeo ficam pretas dentro da letra.">
        <PropRow clip={c} def={propDef('tintSee')!} time={time} label="Fundo aparecendo" testId="text-fx-tintSee" />
      </div>
    </div>
  );
}
/** Texto branco vira cinza neste estilo: ao escolher, ele começa em vermelho (dá para trocar na hora). */
const TINT_COLOR = '#d80000';

export function TextEffectsSection({ clip: c, time }: { clip: TextClip; time: number }) {
  const fx = c.textFx ?? {};
  const [tab, setTab] = useState<TextFxSlot>(() => TABS.find((t) => fx[t]) ?? 'in');
  const [speed, setSpeed] = useState(1);
  const [amount, setAmount] = useState(1);
  const [hover, setHover] = useState<string | null>(null);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  usePreviewLoop(canvases, tab);
  const list = effectsFor(tab);
  const active = fx[tab];
  const timed = tab === 'in' || tab === 'out';

  /** Aplica o efeito no lugar dele (com a velocidade ou a intensidade escolhidas). */
  const apply = (effect: string, opts: { speed?: number; amount?: number; colors?: string[]; soft?: number } = {}) => {
    const def = textEffect(effect);
    if (!def) return;
    const cur = fx[def.slot];
    const op: Op & { op: 'textEffect' } = { op: 'textEffect', clipId: c.id, effect };
    const sp = opts.speed ?? speed;
    // Subir em curva: o tempo vem de Entre letras e Cada letra (sem duração guardada).
    if (timed && !LETTER_TIMED[def.id]) {
      // Normal sem duração guardada: o padrão do efeito (o digitando acompanha o tamanho do texto).
      if (sp !== 1 || cur?.effect === effect) op.duration = Math.round(fxDuration({ ...(def.id === 'typewriter' && cur?.effect === effect ? { ...cur, duration: undefined, rate: undefined, wait: undefined } : {}), effect: def.id }, charsOf(c.text), wordsOf(c.text), c.text) * sp * 100) / 100;
    } else op.amount = opts.amount ?? amount;
    if (opts.colors) op.colors = opts.colors;
    if (opts.soft !== undefined) op.soft = opts.soft;
    const white = effect === 'tint' && cur?.effect !== effect && toHex(c.style.color).toLowerCase() === '#ffffff' && !c.props.textColor?.keyframes.length;
    run([op, ...(white ? [{ op: 'updateClip' as const, clipId: c.id, set: { style: { color: TINT_COLOR } } }] : [])], `Efeito de texto: ${def.label}`);
  };
  const remove = (slot: TextFxSlot) => run([{ op: 'textEffect', clipId: c.id, effect: null, slot }], `Tirar efeito de texto (${TEXT_FX_SLOT_LABEL[slot]})`);

  const lookDef = tab === 'look' && active ? textEffect(active.effect) : undefined;
  const shown = textEffect(hover ?? active?.effect ?? '');
  const marks = useMarks();
  // O trecho marcado com I e O (a palavra na voz, por exemplo): a entrada começa nele e acaba com ele.
  const span: [number, number] | null = tab === 'in' && active && c.kind === 'title' && marks.in !== null && marks.out !== null && marks.out - marks.in >= 0.1 && marks.in < c.start + c.duration - 0.05 ? [marks.in, marks.out] : null;
  const formIn = ([a, b]: [number, number]) =>
    run(
      [
        { op: 'updateClip', clipId: c.id, set: { start: a, duration: Math.round(Math.max(b - a, c.start + c.duration - a) * 1000) / 1000 } },
        { op: 'textEffect', clipId: c.id, effect: active!.effect, duration: Math.round(Math.max(0.1, b - a - (active!.wait ?? 0)) * 1000) / 1000 },
      ],
      'Formar no trecho marcado',
    );
  return (
    <div className="section text-fx" data-testid="text-fx">
      <h4 title="Efeitos próprios do texto: entrada, o tempo todo, saída e estilo. Cada lugar tem um efeito; dá para juntar os quatro.">Efeitos de texto</h4>
      <div className="anim-tabs">
        {TABS.map((t) => (
          <button key={t} className={`chip-btn ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)} data-testid={`text-fx-tab-${t}`}>
            {TEXT_FX_SLOT_LABEL[t]}
            {fx[t] ? ' •' : ''}
          </button>
        ))}
      </div>
      <div className="anim-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        {[{ id: NONE, label: 'Nenhum', hint: 'Sem efeito neste lugar.' }, ...list].map((d) => {
          const on = d.id === NONE ? !active : active?.effect === d.id;
          return (
            <button
              key={d.id}
              className={`anim-tile ${on ? 'on' : ''}`}
              title={d.hint}
              onMouseEnter={() => setHover(d.id === NONE ? null : d.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => (d.id === NONE ? active && remove(tab) : apply(d.id))}
              data-testid={`text-fx-${d.id === NONE ? `none-${tab}` : d.id}`}
            >
              <canvas
                ref={(el) => {
                  if (el) canvases.current.set(d.id, el);
                  else canvases.current.delete(d.id);
                }}
              />
              <span>{d.label}</span>
            </button>
          );
        })}
      </div>
      {tab === 'in' && active?.effect === 'typewriter' && <TypingFields clip={c} pick={active} />}
      {timed && active && active.effect !== 'typewriter' && (LETTER_TIMED[active.effect] || hasExtra(active.effect, 'wait')) && <CurveFields key={active.effect} clip={c} pick={active} slot={tab as 'in' | 'out'} />}
      {tab === 'in' && active && c.kind === 'title' && (
        <button
          className="btn small text-fx-span"
          disabled={!span}
          title="O texto começa a se formar no começo do trecho marcado e termina de se formar no fim dele. Marque com I e O (por exemplo, a palavra na voz)."
          onClick={() => span && formIn(span)}
          data-testid="text-fx-span"
        >
          {span ? `Formar de ${fmtTime(span[0])} a ${fmtTime(span[1])}` : 'Formar no trecho marcado (I e O)'}
        </button>
      )}
      <div className="anim-speed" style={lookDef?.id === 'videoFill' || lookDef?.id === 'tint' ? { display: 'none' } : undefined} hidden={timed && !!active && !!LETTER_TIMED[active.effect]}>
        <span className="hint">{timed ? 'Velocidade:' : 'Intensidade:'}</span>
        {(timed ? SPEEDS : AMOUNTS).map(([label, k]) => {
          const on = timed ? speed === k : (active ? (active.amount ?? 1) : amount) === k;
          return (
            <button
              key={label}
              className={`chip-btn ${on ? 'on' : ''}`}
              onClick={() => {
                if (timed) setSpeed(k);
                else setAmount(k);
                if (active) apply(active.effect, timed ? { speed: k } : { amount: k });
              }}
              data-testid={`text-fx-${timed ? 'speed' : 'amount'}-${k}`}
            >
              {label}
            </button>
          );
        })}
      </div>
      {lookDef?.id === 'tint' && <TintFields clip={c} time={time} />}
      {lookDef?.id === 'videoFill' && <FillFields clip={c} time={time} />}
      {lookDef?.id === 'gradient' && active ? (
        <GradientFields pick={active} save={(colors, soft) => apply('gradient', { colors, soft, amount: active.amount ?? 1 })} />
      ) : lookDef?.colorSlots && (
        <div className="text-fx-colors">
          {lookDef.colorSlots.map((label, i) => {
            const colors = lookDef.colorSlots!.map((_, j) => active?.colors?.[j] ?? lookDef.colors?.[j] ?? '#ffffff');
            return (
              <div key={label} className="field">
                <label>{label}</label>
                <ColorField
                  value={colors[i]!}
                  title={label}
                  onCommit={(v) => {
                    const next = [...colors];
                    next[i] = v;
                    apply(lookDef.id, { colors: next, amount: active?.amount ?? 1 });
                  }}
                />
              </div>
            );
          })}
        </div>
      )}
      <p className="hint" data-testid="text-fx-hint">
        {shown ? `Para: ${shown.scenario}` : tab === 'in' ? 'Entra no começo do texto.' : tab === 'out' ? 'Sai no fim do texto.' : tab === 'loop' ? 'Fica o tempo todo enquanto o texto aparece.' : 'Muda o jeito das letras.'}
        {lookDef?.backdrop ? ('threeD' in c && c.threeD ? ' No 3D, sai como texto comum: desligue o 3D deste texto.' : ' Ponha um vídeo, uma foto ou um fundo atrás para ver o efeito.') : ''}
      </p>
    </div>
  );
}
