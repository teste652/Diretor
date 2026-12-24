// As variantes do recorte automático: o que muda a conta da IA (Capricho e Clarear só para a IA) vira outro arquivo no
// cache, com o pedaço do quadro, o tamanho e a luz no nome.

import { cutoutSize, type CutoutSpan, cutoutSpans } from './cutout';
import { videoPlace } from './glue';
import { rootProject, settleClip } from './attach';
import { type Project, type VideoClip, findClip, in3D } from './model';

/** Como a IA olha o vídeo: o pedaço do quadro (frações), o tamanho do recorte, a luz e se vai e volta no tempo. */
export interface CutoutVariant {
  rect: { x: number; y: number; w: number; h: number };
  /** Lado maior do recorte (px); 0: o tamanho de sempre. */
  side: number;
  light: number;
  fine: boolean;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const UNIT = 64;
const SIDE_STEP = 128;
const TAG = /^([fn])(\d{1,2})_(\d{1,2})_(\d{1,2})_(\d{1,2})_(\d{1,2})_(\d{1,3})$/;

/** O nome da variante no arquivo do cache. */
export const variantTag = (v: CutoutVariant): string =>
  `${v.fine ? 'f' : 'n'}${[v.rect.x * UNIT, v.rect.y * UNIT, (v.rect.x + v.rect.w) * UNIT, (v.rect.y + v.rect.h) * UNIT, v.side / SIDE_STEP, v.light].map(Math.round).join('_')}`;

export function parseVariant(tag: string): CutoutVariant | null {
  const m = TAG.exec(tag);
  if (!m) return null;
  const [x0, y0, x1, y1, side, light] = m.slice(2).map(Number);
  if (x1 <= x0 || y1 <= y0 || x1 > UNIT || y1 > UNIT || light > 100 || side > 15) return null;
  return { rect: { x: x0 / UNIT, y: y0 / UNIT, w: (x1 - x0) / UNIT, h: (y1 - y0) / UNIT }, side: side * SIDE_STEP, light, fine: m[1] === 'f' };
}

/** O pedaço do arquivo (px pares) e o tamanho do recorte de uma variante de um vídeo `width`×`height`. */
export function variantFrame(v: CutoutVariant | null, width: number, height: number): { w: number; h: number; src?: { x: number; y: number; w: number; h: number } } {
  if (!v || !v.side) return cutoutSize(width, height);
  const cut = (at: number, size: number, full: number) => {
    const a = Math.floor((at * full) / 2) * 2;
    return [a, Math.min(full, Math.ceil(((at + size) * full) / 2) * 2) - a];
  };
  const [x, w] = cut(v.rect.x, v.rect.w, width);
  const [y, h] = cut(v.rect.y, v.rect.h, height);
  const k = v.side / Math.max(1, w, h);
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { w: even(w), h: even(h), src: { x, y, w, h } };
}

/** Quanto a imagem é clareada antes de a IA olhar (vezes a luz). Curva de luz (gama) piora o recorte; multiplicar ajuda. */
export const lightGain = (light: number): number => 1 + (light / 100) * 3;

/** Cresce um intervalo (0 a 1) para fora, até uma grade proporcional a ele: mexer pouco no zoom não refaz o recorte. */
function snap(a: number, b: number): [number, number] {
  const size = b - a;
  let step = 1;
  while (step < 8 && step * 2 <= (size * UNIT) / 6) step *= 2;
  const pad = size * 0.05;
  return [Math.max(0, Math.floor(((a - pad) * UNIT) / step) * step), Math.min(UNIT, Math.ceil(((b + pad) * UNIT) / step) * step)];
}

/** O pedaço do vídeo que aparece no quadro em todos os trechos `spans`, e o lado maior dele na tela. */
function fineVariant(p: Project, clip: VideoClip, spans: readonly CutoutSpan[], light: number): CutoutVariant {
  const full: CutoutVariant = { rect: { x: 0, y: 0, w: 1, h: 1 }, side: 0, light, fine: true };
  if (in3D(clip)) return full;
  let [x0, y0, x1, y1, w, h] = [1, 1, 0, 0, 0, 0];
  const { width: W, height: H } = p.settings;
  for (const s of spans) {
    const n = Math.min(400, Math.max(1, Math.ceil((s.to - s.from) / 0.05)));
    for (let i = 0; i <= n; i++) {
      const at = s.from + ((s.to - s.from) * i) / n;
      const q = videoPlace(p, settleClip(p, clip, at), at);
      if (!q) return full;
      w = Math.max(w, q.w);
      h = Math.max(h, q.h);
      for (const [cx, cy] of [
        [0, 0],
        [W, 0],
        [0, H],
        [W, H],
      ]) {
        const dx = cx - W / 2 - q.x;
        const dy = cy - H / 2 - q.y;
        const u = (q.cos * dx + q.sin * dy) / q.w + 0.5;
        const v = (q.cos * dy - q.sin * dx) / q.h + 0.5;
        x0 = Math.min(x0, u);
        x1 = Math.max(x1, u);
        y0 = Math.min(y0, v);
        y1 = Math.max(y1, v);
      }
    }
  }
  [x0, y0, x1, y1] = [x0, y0, x1, y1].map((v) => clamp(v, 0, 1));
  // O vídeo está fora do quadro o tempo todo.
  if (!(x1 - x0 > 1e-3) || !(y1 - y0 > 1e-3)) return full;
  const [a, b] = snap(x0, x1);
  const [c, d] = snap(y0, y1);
  const rect = { x: a / UNIT, y: c / UNIT, w: (b - a) / UNIT, h: (d - c) / UNIT };
  const side = Math.min(1920, Math.max(4 * SIDE_STEP, Math.ceil(Math.max(rect.w * w, rect.h * h) / SIDE_STEP) * SIDE_STEP));
  return { rect, side, light, fine: true };
}

const tags = new WeakMap<Project, Map<string, string>>();
/** A variante do recorte de cada vídeo do projeto ('' : a de sempre). */
export function cutoutTag(p: Project, clip: VideoClip): string {
  const t = clip.cutoutTune;
  if (!t?.fine && !t?.light) return '';
  // Num projeto do instante (camadas presas e grupos), vale o vídeo de verdade.
  p = rootProject(p);
  clip = (findClip(p, clip.id) as VideoClip | undefined) ?? clip;
  let m = tags.get(p);
  if (!m) tags.set(p, (m = new Map()));
  let tag = m.get(clip.id);
  if (tag === undefined) {
    const light = t.light ?? 0;
    const v: CutoutVariant = t.fine
      ? fineVariant(
          p,
          clip,
          cutoutSpans(p).filter((s) => s.clip.id === clip.id),
          light,
        )
      : { rect: { x: 0, y: 0, w: 1, h: 1 }, side: 0, light, fine: false };
    m.set(clip.id, (tag = variantTag(v)));
  }
  return tag;
}
