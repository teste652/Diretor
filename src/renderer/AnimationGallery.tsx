// Galeria de animações prontas: cada uma com uma prévia animada (um quadrinho com "Aa" fazendo a
// animação de verdade, calculada pelas mesmas operações que vão para o projeto). Usada no painel da tela
// Editar e no "Mais" da tela Motion 3D. Um clique aplica (vira pontos editáveis, num passo de desfazer).

import { createTileWatch } from './quietLoop';
import { useEffect, useRef, useState } from 'react';
import { type Clip, createProject } from '../core/model';
import { type AnimationPreset, type AnimationPresetDef, type Op, animateRange, applyOps, maskPresetsFor, presetsFor } from '../core/operations';
import { maskAt } from '../core/mask';
import { evalProp, propDef } from '../core/properties';
import { playback } from './store';
import { run } from './ui';

type Tab = 'in' | 'out' | 'span';
const TAB_LABEL: Record<Tab, string> = { in: 'Entrada', out: 'Saída', span: 'O tempo todo' };
const SPEEDS: [string, number][] = [
  ['Rápida', 0.6],
  ['Normal', 1],
  ['Lenta', 1.6],
];

/** A animação aplicada num clipe de mentira de 3 s (16:9), para a prévia. */
const DEMO_DUR = 3;
const demoCache = new Map<AnimationPreset, Clip | null>();
function demoClip(pr: AnimationPresetDef): Clip | null {
  if (demoCache.has(pr.name)) return demoCache.get(pr.name)!;
  let out: Clip | null = null;
  try {
    const p = createProject();
    p.settings = { ...p.settings, width: 1920, height: 1080 };
    const clip: Op =
      pr.needs === 'camera'
        ? { op: 'addClip', clip: { kind: 'camera', id: 'demo', start: 0, duration: DEMO_DUR } }
        : pr.needs === 'line'
          ? { op: 'addClip', clip: { kind: 'shape', id: 'demo', start: 0, duration: DEMO_DUR, shape: { stroke: '#7cc4ff', strokeWidth: 8, hollow: true } } }
          : { op: 'addClip', clip: { kind: 'title', id: 'demo', text: 'Aa', start: 0, duration: DEMO_DUR, ...(pr.needs === '3d' ? { threeD: true } : {}) } };
    // As da máscara: uma máscara do tamanho da camada inteira, que abre ou fecha.
    const mask: Op[] = pr.needs === 'mask' ? [{ op: 'setMask', clipId: 'demo', shape: 'rect', set: { maskW: 100, maskH: 100 } }] : [];
    const r = applyOps(p, [clip, ...mask, { op: 'animate', clipId: 'demo', preset: pr.name }]);
    out = r.project.clips.find((c) => c.id === 'demo') ?? null;
  } catch {
    out = null;
  }
  demoCache.set(pr.name, out);
  return out;
}

/** O trecho de tempo que a prévia repete (a animação e uma pausa curta). */
function loopOf(pr: AnimationPresetDef, c: Clip): [number, number] {
  const r = animateRange(c, { preset: pr.name });
  if (pr.kind === 'in') return [0, r.end + 0.9];
  if (pr.kind === 'out') return [r.start - 0.7, DEMO_DUR + 0.4];
  if (pr.dur) return [0, r.end + 0.6];
  return [0, DEMO_DUR];
}

const val = (c: Clip, name: string, t: number) => evalProp(c.props[name], t, propDef(name)?.default ?? 0);

function drawPreview(ctx: CanvasRenderingContext2D, w: number, h: number, pr: AnimationPresetDef, c: Clip, t: number) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0f1216';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  // Um rastro curto (como num desenho animado) deixa ver para onde a camada está indo.
  for (const [dt, a] of [
    [0.18, 0.12],
    [0.12, 0.2],
    [0.06, 0.3],
  ] as const)
    drawBox(ctx, w, h, pr, c, t - dt, a);
  drawBox(ctx, w, h, pr, c, t, 1);
}

function drawBox(ctx: CanvasRenderingContext2D, w: number, h: number, pr: AnimationPresetDef, c: Clip, t: number, alpha: number) {
  if (t < 0 || t >= DEMO_DUR) return;
  const k = w / 1920;
  const cam = pr.needs === 'camera';
  // A câmera: o quadro de mentira mostra a cena aproximando (zoom) e girando (anda para o lado).
  const zoom = cam ? val(c, 'zoom', t) / 100 : 1;
  const x = cam ? (-val(c, 'rotY', t) * 0.01 - val(c, 'rotZ', t) * 0.01) * w - val(c, 'x', t) * k : val(c, 'x', t) * k;
  const y = cam ? -val(c, 'rotX', t) * 0.012 * h - val(c, 'y', t) * k : val(c, 'y', t) * k;
  // A câmera indo para trás (Z maior) é o quadro ficando menor.
  const z = cam ? -val(c, 'z', t) : val(c, 'z', t);
  const D = 1.389 * 1920;
  const persp = D / Math.max(200, D - z);
  const s = (cam ? zoom : pr.needs === 'line' ? 1 : val(c, 'scale', t)) * persp;
  const sx = Math.cos((val(c, 'rotY', t) * Math.PI) / 180);
  const sy = Math.cos((val(c, 'rotX', t) * Math.PI) / 180);
  const a = cam ? 1 : Math.min(1, Math.max(0, val(c, 'opacity', t)));
  ctx.save();
  ctx.globalAlpha = a * alpha;
  ctx.translate(w / 2 + x, h / 2 + y);
  ctx.rotate(cam ? 0 : (val(c, 'rotZ', t) * Math.PI) / 180);
  ctx.scale(s * (cam ? 1 : sx), s * (cam ? 1 : sy));
  const bw = w * 0.42;
  const bh = h * 0.42;
  const m = pr.needs === 'mask' ? maskAt(c, t) : null;
  if (m) {
    // Só o pedaço da camada que a máscara mostra (o resto, um contorno apagado).
    ctx.strokeStyle = 'rgba(124,196,255,0.35)';
    ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
    ctx.beginPath();
    ctx.rect(-bw / 2 + (0.5 + m.cx - m.w / 2) * bw, -bh / 2 + (0.5 + m.cy - m.h / 2) * bh, m.w * bw, m.h * bh);
    ctx.clip();
  }
  if (pr.needs === 'line') {
    // Só o traço, no pedaço que já foi desenhado.
    if (alpha === 1) {
      const len = 2 * (bw + bh);
      const [from, to] = [val(c, 'drawFrom', t), c.props.drawTo?.keyframes.length ? val(c, 'drawTo', t) : 100];
      ctx.strokeStyle = '#7cc4ff';
      ctx.lineWidth = 3;
      ctx.setLineDash([(len * Math.max(0, to - from)) / 100, len]);
      ctx.lineDashOffset = (-len * from) / 100;
      ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
    }
    ctx.restore();
    return;
  }
  ctx.fillStyle = '#7cc4ff';
  ctx.beginPath();
  ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 4);
  ctx.fill();
  if (alpha < 1) {
    ctx.restore();
    return;
  }
  ctx.fillStyle = '#0b2236';
  ctx.font = `800 ${Math.round(bh * 0.62)}px Inter, 'Segoe UI', sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cam ? '▣' : 'Aa', 0, 1);
  ctx.restore();
}

/** Prévias da galeria: um relógio só, que desenha todos os quadrinhos visíveis (a fase não recomeça a cada render). */
const T0 = performance.now();
function usePreviewLoop(canvases: React.MutableRefObject<Map<AnimationPreset, HTMLCanvasElement>>, list: AnimationPresetDef[]) {
  const current = useRef(list);
  current.current = list;
  const key = list.map((p) => p.name).join(',');
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const watch = createTileWatch();
    const tick = (stamp: number) => {
      raf = requestAnimationFrame(tick);
      // 30 quadros por segundo bastam para o quadrinho, e só os que estão à vista, com ninguém mexendo (quietLoop.ts).
      if (stamp - last < 33) return;
      last = stamp;
      const now = (performance.now() - T0) / 1000;
      for (const pr of current.current) {
        const cv = canvases.current.get(pr.name);
        const c = demoClip(pr);
        if (!cv || !c || !watch.ready(cv)) continue;
        const ctx = cv.getContext('2d');
        if (!ctx) continue;
        const [a, b] = loopOf(pr, c);
        const t = a + (now % (b - a));
        const dpr = window.devicePixelRatio || 1;
        const w = cv.clientWidth || 64;
        const h = cv.clientHeight || 36;
        if (cv.width !== Math.round(w * dpr)) cv.width = Math.round(w * dpr);
        if (cv.height !== Math.round(h * dpr)) cv.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawPreview(ctx, w, h, pr, c, t);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      watch.dispose();
    };
  }, [canvases, key]);
}

/** Aplica a animação no clipe: entrada no começo, saída no fim; as curtas do "tempo todo" começam na agulha. */
export function applyPreset(c: Clip, pr: AnimationPresetDef, speed = 1): boolean {
  const op: Op & { op: 'animate' } = { op: 'animate', clipId: c.id, preset: pr.name };
  if (pr.kind !== 'span') op.duration = Math.min(c.duration, Math.round((pr.dur ?? 0.6) * speed * 100) / 100);
  else if (pr.dur) {
    const d = Math.min(c.duration, Math.round(pr.dur * speed * 100) / 100);
    const local = playback.get().time - c.start;
    op.duration = d;
    op.start = Math.round(Math.min(Math.max(0, local), c.duration - d) * 1000) / 1000;
  }
  return run([op], `Animação: ${pr.label}`);
}

export function AnimationGallery({ clip: c, columns = 3, mask = false }: { clip: Clip; columns?: number; mask?: boolean }) {
  const options = mask ? maskPresetsFor(c) : presetsFor(c);
  const tabs = (['in', 'out', 'span'] as Tab[]).filter((t) => options.some((o) => o.kind === t));
  const [tab, setTab] = useState<Tab>('in');
  const [speed, setSpeed] = useState(1);
  const shownTab = tabs.includes(tab) ? tab : tabs[0];
  const list = options.filter((o) => o.kind === shownTab);
  const canvases = useRef(new Map<AnimationPreset, HTMLCanvasElement>());
  usePreviewLoop(canvases, list);
  if (!options.length) return null;
  return (
    <div className="anim-gallery" data-testid={mask ? 'mask-anim-gallery' : 'anim-gallery'}>
      <div className="anim-tabs">
        {tabs.map((t) => (
          <button key={t} className={`chip-btn ${shownTab === t ? 'on' : ''}`} onClick={() => setTab(t)} data-testid={`${mask ? 'mask-' : ''}anim-tab-${t}`}>
            {c.kind === 'camera' ? 'Câmera' : TAB_LABEL[t]}
          </button>
        ))}
      </div>
      <div className="anim-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {list.map((pr) => (
          <button key={pr.name} className="anim-tile" title={pr.hint ?? pr.label} onClick={() => applyPreset(c, pr, speed)} data-testid={`anim-${pr.name}`}>
            <canvas
              ref={(el) => {
                if (el) canvases.current.set(pr.name, el);
                else canvases.current.delete(pr.name);
              }}
            />
            <span>{pr.label}</span>
          </button>
        ))}
      </div>
      {shownTab !== 'span' || list.some((p) => p.dur) ? (
        <div className="anim-speed">
          <span className="hint">Velocidade:</span>
          {SPEEDS.map(([label, k]) => (
            <button key={label} className={`chip-btn ${speed === k ? 'on' : ''}`} onClick={() => setSpeed(k)} data-testid={`anim-speed-${k}`}>
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {!mask && <p className="hint">{shownTab === 'in' ? 'Entra no começo do clipe.' : shownTab === 'out' ? 'Sai no fim do clipe.' : 'Tremer e Batida começam na agulha.'}</p>}
    </div>
  );
}

