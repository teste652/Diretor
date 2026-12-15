// Galeria de efeitos de vídeo: abre pelo botão Efeitos da linha do tempo. Uma aba por tipo (VHS, Anos 80, Glitch,
// Hacker, Filme antigo, Câmera) com os modelos prontos dele, cada um tocando por cima do quadro da agulha (o vídeo da
// pessoa; num projeto vazio, uma cena de exemplo). O desenho é o mesmo da prévia e da exportação (effectPass e
// drawCameraOsd). Um clique põe o efeito no trecho marcado, no clipe escolhido ou da agulha até o fim; com um efeito
// escolhido, o clique troca o modelo dele (mesmo lugar, tempo e força).

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { drawCameraOsd, EFFECT_PRESETS, EFFECT_TYPES, type EffectSpec, effectLook, effectName, type EffectType, nowHm, todayIso } from '../core/effects';
import { type Clip, type EffectClip, findClip, newId, type Project } from '../core/model';
import type { Op } from '../core/operations';
import { renderFrame, visibleClipsAt } from '../core/render';
import { round } from '../core/time';
import { colorize } from './colorPass';
import { effectPass } from './effectPass';
import { imageGetter } from './images';
import { previewPool } from './Preview';
import { scene3d } from './scene3dPass';
import { marks, playback, session } from './store';
import { markedRange } from './timelineLogic';
import { transition } from './transitionPass';
import { run } from './ui';

let open = false;
const listeners = new Set<() => void>();
/** Aberta ou fechada (o botão Efeitos abre e fecha; Esc ou um clique fora fecham). */
export const effectGallery = {
  get: () => open,
  set(v: boolean) {
    if (v === open) return;
    open = v;
    for (const fn of listeners) fn();
  },
  toggle: () => effectGallery.set(!open),
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** O efeito escolhido agora, se houver: o clique na galeria troca o modelo dele em vez de pôr outro. */
export function selectedEffect(): EffectClip | null {
  const id = session.selection.clipIds[0];
  const c = id ? findClip(session.view, id) : undefined;
  return c && c.kind === 'effect' ? c : null;
}

/** O clipe de imagem escolhido (vídeo, imagem, título...): o efeito novo pega o trecho dele. */
function selectedSpan(): Clip | null {
  const id = session.selection.clipIds[0];
  const c = id ? findClip(session.view, id) : undefined;
  return c && c.kind !== 'effect' && c.kind !== 'audio' && c.kind !== 'camera' ? c : null;
}

/** Onde o efeito novo entra: o trecho marcado na régua, o clipe escolhido ou da agulha até o fim. */
function placeFor(): { at: number; duration?: number; where: 'marks' | 'clip' | 'playhead' } {
  const r = markedRange(marks.get());
  if (r) return { at: round(r[0]), duration: round(r[1] - r[0]), where: 'marks' };
  const c = selectedSpan();
  if (c) return { at: round(c.start), duration: round(c.duration), where: 'clip' };
  return { at: round(playback.get().time), where: 'playhead' };
}

/** Põe o efeito (ou troca o modelo do efeito escolhido) e escolhe ele. */
export function addEffectAtPlayhead(preset: string): boolean {
  const cur = selectedEffect();
  if (cur) {
    if (cur.effect.preset === preset) return true;
    const ok = run([{ op: 'updateClip', clipId: cur.id, set: { effect: { preset } } }], `Trocar efeito: ${effectName(preset)}`);
    if (ok) session.setSelection({ clipIds: [cur.id] });
    return ok;
  }
  const id = newId('fx');
  const { at, duration } = placeFor();
  const op: Op = { op: 'addEffect', effect: preset, at, id, ...(duration !== undefined ? { duration } : {}) };
  const ok = run([op], `Efeito: ${effectName(preset)}`);
  if (ok) session.setSelection({ clipIds: [id] });
  return ok;
}

// ---------- prévias ----------

/**
 * Cena de exemplo (projeto vazio ou nada na agulha): pôr do sol sobre a cidade, com janelas acesas, letreiro e
 * reflexo na água. Tem o que os efeitos mostram bem: céu liso, bordas fortes, luzes e cores vivas.
 */
function paintDemo(g: OffscreenCanvasRenderingContext2D, w: number, h: number): void {
  const sky = g.createLinearGradient(0, 0, 0, h * 0.62);
  sky.addColorStop(0, '#1d2a6b');
  sky.addColorStop(0.45, '#8a3f8f');
  sky.addColorStop(0.8, '#f2785c');
  sky.addColorStop(1, '#ffc56b');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  const sun = g.createRadialGradient(w * 0.62, h * 0.5, 0, w * 0.62, h * 0.5, h * 0.22);
  sun.addColorStop(0, '#fff6d8');
  sun.addColorStop(0.35, '#ffe08a');
  sun.addColorStop(1, 'rgba(255,170,90,0)');
  g.fillStyle = sun;
  g.fillRect(0, 0, w, h);
  // Prédios: alturas fixas (o desenho é sempre o mesmo).
  const tops = [0.38, 0.3, 0.42, 0.22, 0.34, 0.27, 0.4, 0.18, 0.33, 0.25, 0.36, 0.29, 0.41];
  const bw = w / tops.length;
  for (let i = 0; i < tops.length; i++) {
    const x = i * bw;
    const y = h * tops[i];
    g.fillStyle = i % 2 ? '#1b1530' : '#241a3a';
    g.fillRect(x, y, bw + 1, h * 0.62 - y);
    for (let wy = y + h * 0.03; wy < h * 0.58; wy += h * 0.045)
      for (let wx = x + bw * 0.18; wx < x + bw * 0.85; wx += bw * 0.24)
        if (((i * 7 + Math.round(wy) * 3 + Math.round(wx)) % 5) < 2) {
          g.fillStyle = (i + Math.round(wy)) % 3 ? '#ffd27a' : '#9fe7ff';
          g.fillRect(wx, wy, bw * 0.1, h * 0.018);
        }
  }
  // Letreiro aceso no alto de um prédio.
  g.font = `800 ${Math.round(h * 0.075)}px "Inter", "Segoe UI", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#ff4fa3';
  g.shadowColor = '#ff4fa3';
  g.shadowBlur = h * 0.03;
  g.fillText('DIRETOR', bw * 3.5, h * 0.16);
  g.shadowBlur = 0;
  // Água: o céu de cabeça para baixo, escurecido, em faixas.
  const water = g.createLinearGradient(0, h * 0.62, 0, h);
  water.addColorStop(0, '#c0607a');
  water.addColorStop(0.3, '#4a2b5e');
  water.addColorStop(1, '#0e1330');
  g.fillStyle = water;
  g.fillRect(0, h * 0.62, w, h * 0.38);
  g.fillStyle = 'rgba(255,230,160,0.55)';
  for (let i = 0; i < 9; i++) {
    const y = h * (0.64 + i * 0.035);
    const half = w * (0.07 - i * 0.006);
    g.fillRect(w * 0.62 - half, y, half * 2, h * 0.008);
  }
}

/** O quadro da agulha sem os efeitos (o vídeo da pessoa), coberto no tamanho `w`×`h`. false: nada à vista. */
function paintSource(g: OffscreenCanvasRenderingContext2D, w: number, h: number, scratch: OffscreenCanvas): boolean {
  const p0 = session.view;
  const pool = previewPool.current;
  const t = playback.get().time;
  const p: Project = { ...p0, clips: p0.clips.filter((c) => c.kind !== 'effect') };
  if (!pool || !visibleClipsAt(p, t).length) return false;
  const { width: W, height: H } = p.settings;
  // Cobre o quadrinho (16:9): o projeto em pé mostra o meio dele.
  const k = Math.max(w / W, h / H);
  const cw = Math.max(1, Math.round(W * k));
  const ch = Math.max(1, Math.round(H * k));
  if (scratch.width !== cw || scratch.height !== ch) {
    scratch.width = cw;
    scratch.height = ch;
  }
  const sg = scratch.getContext('2d')!;
  sg.setTransform(1, 0, 0, 1, 0, 0);
  renderFrame(sg, p, t, { getVideoFrame: (c) => pool.frame(c), getImage: imageGetter(p), colorize, transition, scene3d, scale: k });
  g.drawImage(scratch, (cw - w) / 2, (ch - h) / 2, w, h, 0, 0, w, h);
  return true;
}

/** Os efeitos de um tipo, na ordem da galeria. */
const ofType = (t: EffectType) => EFFECT_PRESETS.filter((e) => e.type === t);

type PopProps = { anchor: React.RefObject<HTMLElement | null> };

export function EffectGallery(props: PopProps) {
  const isOpen = useSyncExternalStore(effectGallery.subscribe, effectGallery.get);
  if (!isOpen) return null;
  return <EffectPop {...props} />;
}

let lastTab: EffectType = 'vhs';

function EffectPop({ anchor }: PopProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const cur = selectedEffect();
  const [tab, setTab] = useState<EffectType>(() => (cur ? (EFFECT_PRESETS.find((e) => e.id === cur.effect.preset)?.type ?? lastTab) : lastTab));
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  const where = cur ? 'replace' : placeFor().where;
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const w = box.current?.offsetWidth ?? 664;
      if (!a) return;
      setPos({ left: Math.max(8, Math.min(a.left, window.innerWidth - w - 8)), bottom: window.innerHeight - a.top + 6 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || anchor.current?.contains(t)) return;
      effectGallery.set(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        effectGallery.set(false);
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [anchor]);

  // O quadro de base (o da agulha ou a cena de exemplo), refeito de tempos em tempos: o vídeo pode ainda estar
  // carregando ao abrir, e a agulha pode andar com a galeria aberta.
  const base = useRef<{ cv: OffscreenCanvas; scratch: OffscreenCanvas; w: number; h: number; at: number } | null>(null);
  const baseFor = (w: number, h: number, now: number): OffscreenCanvas => {
    let b = base.current;
    if (!b || b.w !== w || b.h !== h || now - b.at > 500) {
      const cv = b && b.w === w && b.h === h ? b.cv : new OffscreenCanvas(w, h);
      const g = cv.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      if (!paintSource(g, w, h, b?.scratch ?? new OffscreenCanvas(1, 1))) paintDemo(g, w, h);
      b = base.current = { cv, scratch: b?.scratch ?? new OffscreenCanvas(1, 1), w, h, at: now };
    }
    return b.cv;
  };
  // Hoje e agora, fixos enquanto a galeria está aberta (os letreiros da câmera de exemplo).
  const today = useRef({ date: todayIso(), time: nowHm() });
  const t0 = useRef(performance.now());
  const paint = (now: number) => {
    // O tempo nunca fica antes do 0: o carimbo do quadro (rAF) pode vir de antes de a galeria abrir.
    const t = Math.max(0, now - t0.current) / 1000;
    for (const [id, cv] of canvases.current) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.max(16, Math.round((cv.clientWidth || 200) * dpr));
      const H = Math.max(9, Math.round((W * 9) / 16));
      const ctx = cv.getContext('2d');
      if (!ctx) continue;
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
      const src = baseFor(W, H, now);
      const spec: EffectSpec = { preset: id, seed: 7, camera: today.current };
      const look = effectLook(spec, 1, t, 30);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(look?.frame ? effectPass.apply(look.frame, src, 0, 0, W, H) : src, 0, 0, W, H);
      if (look?.osd) drawCameraOsd(ctx, W, H, look.osd, look.osd.mode);
    }
  };
  // Ao abrir e ao trocar de aba: tudo desenhado antes de a tela aparecer (nada de quadrinho vazio no primeiro quadro).
  useLayoutEffect(() => paint(performance.now()), [tab]);
  // Um relógio só, a 20 quadros por segundo.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 50) return;
      last = now;
      paint(now);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const pick = (id: string) => {
    effectGallery.set(false);
    addEffectAtPlayhead(id);
  };
  const hint =
    where === 'replace' ? 'Troca o efeito escolhido.' : where === 'marks' ? 'Entra no trecho marcado.' : where === 'clip' ? 'Entra no trecho do clipe escolhido.' : 'Entra na agulha, até o fim do vídeo.';
  return (
    <div className="title-pop bg-pop fx-pop" ref={box} style={pos ? { left: pos.left, bottom: pos.bottom } : { visibility: 'hidden' }} data-testid="effect-gallery">
      <div className="anim-tabs">
        {EFFECT_TYPES.map((g) => (
          <button
            key={g.id}
            className={`chip-btn ${tab === g.id ? 'on' : ''}`}
            onClick={() => {
              lastTab = g.id;
              setTab(g.id);
            }}
            data-testid={`fx-tab-${g.id}`}
          >
            {g.label}
          </button>
        ))}
        <span className="hint">{hint}</span>
      </div>
      <div className="anim-grid fx-grid">
        {ofType(tab).map((e) => (
          <button key={e.id} className={`anim-tile ${cur?.effect.preset === e.id ? 'on' : ''}`} title={e.hint} onClick={() => pick(e.id)} data-testid={`fx-${e.id}`}>
            <canvas
              ref={(el) => {
                if (el) canvases.current.set(e.id, el);
                else canvases.current.delete(e.id);
              }}
            />
            <span>{e.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
