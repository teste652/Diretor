// Efeitos de texto (painel do título e da legenda): entradas (digitando, hacker, letra a letra...), efeitos que ficam
// o tempo todo (glitch, onda, neon piscando...), saídas e estilos (degradê, holográfico, cromado, vidro, vazado). Cada
// quadrinho mostra o efeito de verdade, desenhado pelo mesmo renderFrame da prévia e da exportação a partir da mesma
// operação textEffect que vai para o projeto. Um clique aplica (um passo de desfazer); "Nenhum" tira.

import { useEffect, useRef, useState } from 'react';
import { backgroundOps } from '../core/backgrounds';
import { type Clip, createProject, type Project } from '../core/model';
import { applyOps, type Op } from '../core/operations';
import { renderFrame } from '../core/render';
import { effectsFor, fxDuration, type TextFxSlot, TEXT_FX_SLOT_LABEL, textEffect } from '../core/textFx';
import { ColorField, run } from './ui';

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
      { op: 'addClip', clip: { kind: 'title', id: 'demo', text: DEMO_TEXT, start, duration, style: { fontSize: 290, fontWeight: 900 } } },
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
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 50) return;
      last = now;
      for (const [effect, cv] of canvases.current) {
        const demo = demoOf(slot, effect);
        const ctx = cv.getContext('2d');
        if (!demo || !ctx) continue;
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
    return () => cancelAnimationFrame(raf);
  }, [canvases, slot]);
}

// ---------- painel ----------

const charsOf = (text: string) => [...text.replace(/\s+/g, '')].length;

export function TextEffectsSection({ clip: c }: { clip: TextClip }) {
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
  const apply = (effect: string, opts: { speed?: number; amount?: number; colors?: string[] } = {}) => {
    const def = textEffect(effect);
    if (!def) return;
    const cur = fx[def.slot];
    const op: Op & { op: 'textEffect' } = { op: 'textEffect', clipId: c.id, effect };
    const sp = opts.speed ?? speed;
    if (timed) {
      // Normal sem duração guardada: o padrão do efeito (o digitando acompanha o tamanho do texto).
      if (sp !== 1 || cur?.effect === effect) op.duration = Math.round(fxDuration({ effect: def.id }, charsOf(c.text)) * sp * 100) / 100;
    } else op.amount = opts.amount ?? amount;
    if (opts.colors) op.colors = opts.colors;
    run([op], `Efeito de texto: ${def.label}`);
  };
  const remove = (slot: TextFxSlot) => run([{ op: 'textEffect', clipId: c.id, effect: null, slot }], `Tirar efeito de texto (${TEXT_FX_SLOT_LABEL[slot]})`);

  const lookDef = tab === 'look' && active ? textEffect(active.effect) : undefined;
  const shown = textEffect(hover ?? active?.effect ?? '');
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
      <div className="anim-speed">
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
      {lookDef?.colorSlots && (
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
        {lookDef?.backdrop ? ' Ponha um vídeo, uma foto ou um fundo atrás para ver o efeito.' : ''}
      </p>
    </div>
  );
}
