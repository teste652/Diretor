// Títulos prontos: a área Títulos do botão Adicionar (AddPanel.tsx; a tecla T abre direto nela). Cada quadrinho mostra o
// modelo se mexendo, desenhado pelo mesmo renderFrame da prévia e da exportação a partir da mesma operação
// addTemplate que vai para o projeto. Um clique põe o modelo na agulha (um passo de desfazer) e escolhe a camada
// principal; tudo vira camadas comuns, editáveis à mão (texto, cor, posição, pontos de animação).

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createProject, newId, type Project } from '../core/model';
import { applyOps } from '../core/operations';
import { renderFrame } from '../core/render';
import { round } from '../core/time';
import { TITLE_TEMPLATES, type TitleTemplateId } from '../core/titles';
import { fontsVersion, onFontsLoaded } from './fonts';
import { playback, session } from './store';
import { run } from './ui';

/** Põe o modelo na agulha e escolhe a camada principal (o nome, o número...). */
export function addTemplateAtPlayhead(template: TitleTemplateId): boolean {
  const id = newId('ttl');
  const label = TITLE_TEMPLATES.find((t) => t.id === template)?.label ?? template;
  const ok = run([{ op: 'addTemplate', template, at: round(playback.get().time), id }], `Título pronto: ${label}`);
  if (ok) session.setSelection({ clipIds: [id] });
  return ok;
}

// ---------- prévias ----------

const DEMO_W = 1280;
const DEMO_H = 720;
/** O modelo começa um pouco depois do começo da volta e termina um pouco antes do fim (aparece e some). */
const LEAD = 0.35;
const TAIL = 0.45;
type TileId = TitleTemplateId | 'texto';

/** Um projeto de mentira (720p, com um fundo) e o modelo aplicado pela mesma operação do projeto. */
function demoProject(id: TileId): { p: Project; dur: number } | null {
  try {
    const p = createProject();
    p.settings = { width: DEMO_W, height: DEMO_H, fps: 30 };
    const bg = (sid: string, w: number, h: number, color: string, x = 0, y = 0) => [
      { op: 'addClip' as const, clip: { kind: 'shape' as const, id: sid, start: 0, duration: 60, shape: { type: 'ellipse' as const, width: w, height: h, radius: 0, color } } },
      ...(x ? [{ op: 'setProperty' as const, clipId: sid, prop: 'x', value: x }] : []),
      ...(y ? [{ op: 'setProperty' as const, clipId: sid, prop: 'y', value: y }] : []),
    ];
    const ops = [
      { op: 'addClip' as const, clip: { kind: 'shape' as const, id: 'bg', start: 0, duration: 60, shape: { type: 'rect' as const, width: DEMO_W, height: DEMO_H, radius: 0, color: '#243041' } } },
      ...bg('bg2', 1100, 900, '#2f4058', -380, -120),
      ...bg('bg3', 900, 700, '#3a3350', 460, 260),
    ];
    if (id === 'texto') {
      const r = applyOps(p, [...ops, { op: 'addClip', clip: { kind: 'title', id: 'demo', text: 'Título', start: LEAD, duration: 2.4 } }]);
      return { p: r.project, dur: 2.4 };
    }
    const def = TITLE_TEMPLATES.find((t) => t.id === id)!;
    const r = applyOps(p, [...ops, { op: 'addTemplate', template: id, at: LEAD, id: 'demo' }]);
    return { p: r.project, dur: def.duration };
  } catch {
    return null;
  }
}

const demos = new Map<TileId, { p: Project; dur: number } | null>();
/** As fontes de quando os quadrinhos foram montados (uma fonte do usuário que chega depois muda o logo). */
let demosFonts = -1;
const demoOf = (id: TileId) => {
  if (demosFonts !== fontsVersion()) {
    demos.clear();
    demosFonts = fontsVersion();
  }
  if (!demos.has(id)) demos.set(id, demoProject(id));
  return demos.get(id)!;
};

/**
 * O pedaço do quadro que cada quadrinho mostra, de perto (zoom, centro x e y em fração do quadro a partir do meio):
 * num quadrinho pequeno, um nome e cargo do tamanho certo para o vídeo ficaria miúdo demais para ver.
 */
const FOCUS: Record<TileId, [number, number, number]> = {
  texto: [1.6, 0, 0],
  chamada: [1.25, 0, 0],
  nomeCargo: [2.2, -0.3, 0.2],
  contador: [1.5, 0, 0.03],
  etiqueta: [2.4, -0.5, -0.5],
  inscrevase: [1.8, 0, 0.3],
  faixa: [1.5, 0, 0.28],
  palavras: [1.2, 0, 0],
  letreiro: [1, 0, 0],
  logoGta: [1.3, 0, 0],
};

/** A escala e o deslocamento do desenho para o quadrinho de `w` px mostrar o foco dele (sem sair do quadro). */
function focusView(id: TileId, w: number): { scale: number; offset: { x: number; y: number } } {
  const [z, fx, fy] = FOCUS[id];
  const scale = (w / DEMO_W) * z;
  const vw = DEMO_W / z;
  const vh = DEMO_H / z;
  const cx = Math.min(DEMO_W - vw / 2, Math.max(vw / 2, DEMO_W / 2 + fx * DEMO_W));
  const cy = Math.min(DEMO_H - vh / 2, Math.max(vh / 2, DEMO_H / 2 + fy * DEMO_H));
  return { scale, offset: { x: -(cx - vw / 2) * scale, y: -(cy - vh / 2) * scale } };
}

const TILES: { id: TileId; label: string; hint: string }[] = [
  { id: 'texto', label: 'Texto', hint: 'Um título simples, para escrever o que quiser.' },
  ...TITLE_TEMPLATES.map((t) => ({ id: t.id, label: t.label, hint: t.hint })),
];

type Props = { /** Depois de escolher. */ onDone: () => void; /** O quadrinho Texto: o título simples de sempre. */ onText: () => void };

export function TitleTiles({ onDone, onText }: Props) {
  useSyncExternalStore(onFontsLoaded, fontsVersion);
  const canvases = useRef(new Map<TileId, HTMLCanvasElement>());
  // Um relógio só para todos os quadrinhos, a 20 quadros por segundo: cada um repete o próprio modelo.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 50) return;
      last = now;
      for (const [id, cv] of canvases.current) {
        const demo = demoOf(id);
        const ctx = cv.getContext('2d');
        if (!demo || !ctx) continue;
        const dpr = window.devicePixelRatio || 1;
        const W = Math.round((cv.clientWidth || 140) * dpr);
        const H = Math.round((W * DEMO_H) / DEMO_W);
        if (cv.width !== W) cv.width = W;
        if (cv.height !== H) cv.height = H;
        const cycle = LEAD + demo.dur + TAIL;
        const t = ((now - t0) / 1000) % cycle;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        renderFrame(ctx, demo.p, t, { getVideoFrame: () => null, ...focusView(id, W) });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const pick = (id: TileId) => {
    onDone();
    if (id === 'texto') onText();
    else addTemplateAtPlayhead(id);
  };
  return (
    <div className="anim-grid" data-testid="title-gallery">
      {TILES.map((tile) => (
        <button key={tile.id} className="anim-tile" title={tile.hint} onClick={() => pick(tile.id)} data-testid={`title-tpl-${tile.id}`}>
          <canvas
            ref={(el) => {
              if (el) canvases.current.set(tile.id, el);
              else canvases.current.delete(tile.id);
            }}
          />
          <span>{tile.label}</span>
        </button>
      ))}
    </div>
  );
}
