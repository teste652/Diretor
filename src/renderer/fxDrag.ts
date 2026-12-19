// Efeitos na linha do tempo pela galeria: arrastar um efeito (de vídeo ou de som) e soltar.
//
// Solto em cima de um clipe que aceita o efeito (vídeo, imagem ou forma para os de vídeo; vídeo com som, Áudio ou
// Música para os de som), ele entra DENTRO do clipe: só nele, no clipe inteiro (as pontas se ajustam depois, na
// barrinha do efeito dentro do clipe). Solto em cima de um bloco de efeito do mesmo tipo, troca o modelo dele. Solto em
// qualquer outro lugar da linha do tempo, vira um bloco "por fora", no tempo em que foi solto: na faixa Efeitos (pega
// tudo o que está embaixo, textos e legendas também) ou na faixa Efeitos de som (pega todos os sons do trecho).

import { soundFxName, soundFxPreset } from '../core/audio/soundFx';
import { EFFECT_DEFAULT_DURATION, effectDurationAt, effectName, effectPreset } from '../core/effects';
import { SHINE_DEFAULT_DURATION } from '../core/shineOps';
import { canHaveVideoFx, type Clip, findClip, newId, projectDuration, type Project } from '../core/model';
import type { Op } from '../core/operations';
import { round, snapToFrame } from '../core/time';
import { createEdgeScroller } from './edgeScroll';
import { hasSound } from './soundFx';
import { marks, playback, session } from './store';
import { timelineAt } from './timelineCursor';
import { markedRange } from './timelineLogic';
import { run } from './ui';

export type FxKind = 'video' | 'sound';

let dragging: FxKind | null = null;
const listeners = new Set<() => void>();
/** O tipo de efeito sendo arrastado agora (a linha do tempo mostra a faixa dele, mesmo vazia). */
export const fxDrag = {
  get: () => dragging,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
const setDragging = (v: FxKind | null) => {
  if (v === dragging) return;
  dragging = v;
  for (const fn of listeners) fn();
};

/** O clipe aceita este tipo de efeito dentro dele. */
export function takesFx(p: Project, c: Clip, kind: FxKind): boolean {
  return kind === 'video' ? canHaveVideoFx(c) : hasSound(p, c);
}

/** Um bloco de efeito "por fora" do mesmo tipo (soltar em cima troca o modelo dele). */
const isBlock = (c: Clip, kind: FxKind) => (kind === 'video' ? c.kind === 'effect' : c.kind === 'sfx');

/** Quanto dura um bloco solto: 5 s, ou até o fim do vídeo se faltar menos (no fim, 5 s mesmo). */
export function dropDuration(p: Project, at: number): number {
  return round(Math.min(EFFECT_DEFAULT_DURATION, effectDurationAt(projectDuration(p), at)));
}

/**
 * O trecho marcado na régua dentro do clipe, em segundos do começo dele (o efeito de dentro só nesse trecho). null: sem
 * trecho marcado, ou ele não pega o clipe.
 */
export function markedSpanIn(c: Clip): { from: number; to: number } | null {
  const r = markedRange(marks.get());
  if (!r) return null;
  const a = Math.max(0, r[0] - c.start);
  const b = Math.min(c.duration, r[1] - c.start);
  if (b - a < 0.04) return null;
  return { from: round(a), to: round(b) };
}

export const isShinePreset = (preset: string): boolean => effectPreset(preset)?.type === 'shine';

/**
 * O trecho do brilho novo dentro do clipe, sem trecho marcado: a luz atravessa em 1 s a partir da agulha (no clipe
 * inteiro, ela passaria devagar demais). null: o clipe já tem brilho (fica o trecho dele).
 */
function shineSpanIn(c: Clip): { from: number; to: number } | null {
  if (canHaveVideoFx(c) && c.videoFx && isShinePreset(c.videoFx.preset)) return null;
  const len = Math.min(SHINE_DEFAULT_DURATION, c.duration);
  const from = Math.min(Math.max(0, playback.get().time - c.start), c.duration - len);
  return { from: round(from), to: round(from + len) };
}

/** Põe (ou troca) o efeito de vídeo dentro do clipe; com um trecho marcado em cima dele, só nesse trecho. */
export function setClipVideoFx(clipId: string, preset: string): boolean {
  const c = findClip(session.view, clipId);
  if (!c || !canHaveVideoFx(c)) return false;
  const span = markedSpanIn(c) ?? (isShinePreset(preset) ? shineSpanIn(c) : null);
  const ok = run([{ op: 'updateClip', clipId, set: { videoFx: { preset, ...(span ?? {}) } } }], `Efeito no clipe: ${effectName(preset)}`);
  if (ok) session.setSelection({ clipIds: [clipId] });
  return ok;
}

type Drop = { clip: Clip; mode: 'inside' | 'block' } | { at: number } | null;

/** O que fica debaixo do ponteiro: um clipe que aceita o efeito, um bloco do mesmo tipo ou um tempo da linha do tempo. */
function dropAt(kind: FxKind, x: number, y: number): Drop {
  const p = session.view;
  const els = document.elementsFromPoint(x, y);
  const block = els.map((el) => el.closest<HTMLElement>('[data-clip]')).find((el) => !!el);
  const c = block ? findClip(p, block.dataset.clip!) : undefined;
  if (c && takesFx(p, c, kind)) return { clip: c, mode: 'inside' };
  if (c && isBlock(c, kind)) return { clip: c, mode: 'block' };
  if (!els.some((el) => el.closest('.tl-scroll'))) return null;
  const t = timelineAt.time(x);
  return t === null ? null : { at: snapToFrame(t, p.settings.fps) };
}

/** Faz o que o soltar pede. */
function drop(kind: FxKind, preset: string, d: Exclude<Drop, null>): boolean {
  const p = session.view;
  const name = kind === 'video' ? effectName(preset) : soundFxName(preset);
  if ('at' in d) {
    const id = newId(kind === 'video' ? 'fx' : 'sfx');
    const duration = isShinePreset(preset) ? SHINE_DEFAULT_DURATION : dropDuration(p, d.at);
    const op: Op = kind === 'video' ? { op: 'addEffect', effect: preset, at: round(d.at), duration, id } : { op: 'addSoundEffect', effect: preset, at: round(d.at), duration, id };
    const ok = run([op], kind === 'video' ? `Efeito: ${name}` : `Efeito de som: ${name}`);
    if (ok) session.setSelection({ clipIds: [id] });
    return ok;
  }
  const c = d.clip;
  let op: Op;
  if (d.mode === 'block') op = { op: 'updateClip', clipId: c.id, set: kind === 'video' ? { effect: { preset } } : { soundFx: { preset } } };
  else op = { op: 'updateClip', clipId: c.id, set: kind === 'video' ? { videoFx: { preset, ...((isShinePreset(preset) && shineSpanIn(c)) || {}) } } : { soundFx: { preset } } };
  const ok = run([op], d.mode === 'block' ? `Trocar efeito: ${name}` : kind === 'video' ? `Efeito no clipe: ${name}` : `Efeito de som: ${name}`);
  if (ok) session.setSelection({ clipIds: [c.id] });
  return ok;
}

/** O texto do cartãozinho que segue o ponteiro: o que acontece se soltar ali. */
function dropHint(kind: FxKind, d: Drop): string {
  if (!d) return 'Solte na linha do tempo';
  if ('at' in d) return kind === 'video' ? 'Por fora: pega tudo (faixa Efeitos)' : 'Por fora: pega todos os sons (faixa Efeitos de som)';
  return d.mode === 'block' ? 'Trocar este efeito' : 'Só dentro deste clipe';
}

const SLOP = 5;

/**
 * Começa a arrastar um efeito da galeria (no pointerdown do cartão). Um clique sem arrastar continua sendo clique (o
 * cartão faz o dele); arrastando, um cartãozinho segue o ponteiro dizendo onde o efeito vai entrar, o clipe debaixo
 * dele fica marcado e soltar faz o que ele diz. Esc cancela. `done`: depois de soltar num lugar que vale.
 */
export function beginFxDrag(e: React.PointerEvent, kind: FxKind, preset: string, done?: () => void): void {
  if (e.button !== 0 || !e.isPrimary) return;
  const x0 = e.clientX;
  const y0 = e.clientY;
  const icon = kind === 'sound' ? (soundFxPreset(preset)?.icon ?? '') : '';
  const name = kind === 'video' ? effectName(preset) : soundFxName(preset);
  let chip: HTMLDivElement | null = null;
  let hit: Element | null = null;
  let last: Drop = null;
  const mark = (el: Element | null) => {
    if (el === hit) return;
    hit?.classList.remove('fx-drop-on');
    hit = el;
    hit?.classList.add('fx-drop-on');
  };
  const show = (x: number, y: number) => {
    if (!chip) return;
    last = dropAt(kind, x, y);
    chip.style.left = `${x + 14}px`;
    chip.style.top = `${y + 12}px`;
    chip.textContent = `${icon ? `${icon} ` : ''}${name} · ${dropHint(kind, last)}`;
    chip.classList.toggle('none', !last);
    mark(last && !('at' in last) ? document.querySelector(`[data-clip="${CSS.escape(last.clip.id)}"]`) : null);
  };
  // Na altura da linha do tempo, perto da borda da esquerda ou da direita, ela rola sozinha: dá para soltar num tempo
  // que não aparecia. A cada passo da rolagem, o que fica debaixo do ponteiro é lido de novo.
  let px = x0;
  let py = y0;
  const edge = createEdgeScroller(() => document.querySelector<HTMLElement>('.timeline .tl-scroll'), () => show(px, py));
  const move = (ev: PointerEvent) => {
    if (!chip) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < SLOP) return;
      chip = document.createElement('div');
      chip.className = `fx-drag-chip ${kind}`;
      chip.dataset.testid = 'fx-drag-chip';
      document.body.appendChild(chip);
      document.body.classList.add('fx-dragging');
      setDragging(kind);
    }
    px = ev.clientX;
    py = ev.clientY;
    show(px, py);
    const body = document.querySelector('.timeline .tl-body')?.getBoundingClientRect();
    if (body && py >= body.top && py <= body.bottom) edge.update(px);
    else edge.stop();
  };
  const end = () => {
    edge.stop();
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', key, true);
    mark(null);
    chip?.remove();
    document.body.classList.remove('fx-dragging');
    setDragging(null);
  };
  const up = (ev: PointerEvent) => {
    const dragged = !!chip;
    if (dragged) last = dropAt(kind, ev.clientX, ev.clientY);
    end();
    if (dragged && last && drop(kind, preset, last)) done?.();
  };
  const cancel = () => end();
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !chip) return;
    ev.stopImmediatePropagation();
    end();
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('keydown', key, true);
}
