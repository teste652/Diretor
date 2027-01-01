// O desenho da thumb: o mesmo na tela, na miniatura de celular e no arquivo salvo.
import type { Cover, CoverImage, CoverLayer, CoverSize, CoverText } from '../core/cover';
import { cssFont } from '../core/fonts';
import { mediaUrl } from './video';
import { forgetOnCanvasLoss } from '../core/lostCanvases';

type Slot = { img: HTMLImageElement; ready: boolean; failed: boolean; done: Promise<void> };
const slots = new Map<string, Slot>();
const listeners = new Set<() => void>();
let version = 0;

/** Avisa quando uma imagem termina de abrir (a tela redesenha). */
export const coverImages = {
  subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  version: () => version,
};

export function coverImage(path: string): Slot {
  let s = slots.get(path);
  if (s) return s;
  const img = new Image();
  // Sem isto o canvas ficaria "sujo" e não daria para salvar o arquivo.
  img.crossOrigin = 'anonymous';
  const slot: Slot = { img, ready: false, failed: false, done: Promise.resolve() };
  slot.done = new Promise((resolve) => {
    const end = (ok: boolean) => {
      slot.ready = ok;
      slot.failed = !ok;
      version++;
      resolve();
      for (const fn of listeners) fn();
      // Um arquivo que faltou pode voltar (pendrive, OneDrive): a próxima pergunta tenta de novo.
      if (!ok) setTimeout(() => slots.get(path) === slot && slots.delete(path), 5000);
    };
    img.onload = () => end(img.naturalWidth > 0);
    img.onerror = () => end(false);
  });
  img.src = mediaUrl(path);
  slots.set(path, (s = slot));
  return s;
}

const style = (l: Pick<CoverText, 'font' | 'weight' | 'size'>) => cssFont({ fontFamily: l.font, fontWeight: l.weight, fontSize: l.size });
const LINE = 1.02;

let ruler: OffscreenCanvasRenderingContext2D | null = null;
export function measureText(l: Pick<CoverText, 'font' | 'weight' | 'size' | 'text'>): { w: number; h: number } {
  ruler ??= new OffscreenCanvas(8, 8).getContext('2d')!;
  ruler.font = style(l);
  const lines = l.text.split('\n');
  return { w: Math.max(...lines.map((t) => ruler!.measureText(t).width)), h: lines.length * l.size * LINE };
}

/** A caixa da camada, sem o giro (px da thumb). */
export function layerBox(l: CoverLayer): { w: number; h: number } {
  if (l.kind === 'image') return { w: l.w, h: l.w * l.ar };
  const m = measureText(l);
  return { w: m.w + l.stroke * 2, h: m.h + l.stroke };
}

/** A silhueta da imagem numa cor só, para o contorno (guardada enquanto nada muda). */
const shapes = new Map<string, OffscreenCanvas>();
forgetOnCanvasLoss(() => shapes.clear());
function silhouette(l: CoverImage, img: HTMLImageElement): OffscreenCanvas {
  const w = Math.max(1, Math.round(l.w));
  const key = `${l.path}|${w}|${l.outlineColor}`;
  let c = shapes.get(key);
  if (c) return c;
  c = new OffscreenCanvas(w, Math.max(1, Math.round(l.w * l.ar)));
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0, c.width, c.height);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = l.outlineColor;
  g.fillRect(0, 0, c.width, c.height);
  if (shapes.size > 6) shapes.delete(shapes.keys().next().value!);
  shapes.set(key, c);
  return c;
}

function drawImage(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, l: CoverImage): void {
  const s = coverImage(l.path);
  if (!s.ready) return;
  const h = l.w * l.ar;
  const at = [-l.w / 2, -h / 2, l.w, h] as const;
  if (l.flip) ctx.scale(-1, 1);
  if (l.shadow > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${l.shadow / 100})`;
    ctx.shadowBlur = 60;
    ctx.drawImage(s.img, ...at);
    ctx.restore();
  }
  if (l.outline > 0) {
    const shape = silhouette(l, s.img);
    const n = Math.max(16, Math.ceil(l.outline * 2.5));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      ctx.drawImage(shape, at[0] + Math.cos(a) * l.outline, at[1] + Math.sin(a) * l.outline, l.w, h);
    }
  }
  if (l.sat !== 100 || l.light !== 100) ctx.filter = `saturate(${l.sat}%) brightness(${l.light}%)`;
  ctx.drawImage(s.img, ...at);
  ctx.filter = 'none';
}

function drawText(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, l: CoverText): void {
  ctx.font = style(l);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const lines = l.text.split('\n');
  const y = (i: number) => (i - (lines.length - 1) / 2) * l.size * LINE + l.size * 0.04;
  if (l.stroke > 0) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = l.size * 0.12;
    ctx.shadowOffsetY = l.size * 0.03;
    ctx.strokeStyle = l.strokeColor;
    ctx.lineWidth = l.stroke * 2;
    lines.forEach((t, i) => ctx.strokeText(t, 0, y(i)));
    ctx.restore();
  }
  ctx.fillStyle = l.color;
  lines.forEach((t, i) => ctx.fillText(t, 0, y(i)));
}

/** As faixas escuras dos textos, todas antes deles: a de uma linha nunca escurece a de cima. */
function drawBands(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, layers: readonly CoverLayer[], W: number): void {
  for (const l of layers) {
    if (l.kind !== 'text' || l.hidden || !l.band) continue;
    const half = measureText(l).h * 0.5 + l.size * 0.9;
    const g = ctx.createLinearGradient(0, l.y - half, 0, l.y + half);
    const a = l.band / 100;
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.35, `rgba(0,0,0,${a})`);
    g.addColorStop(0.65, `rgba(0,0,0,${a})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, l.y - half, W, half * 2);
  }
}

/** Desenha a capa inteira no tamanho `size` (px da thumb). `scene`: o cenário já na mão, no lugar do fundo. */
export function drawCover(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, bg: Cover['bg'], layers: readonly CoverLayer[], { w: W, h: H }: CoverSize, scene?: { image: CanvasImageSource; ar: number }): void {
  ctx.imageSmoothingQuality = 'high';
  if (scene) {
    const w = Math.max(W, H / scene.ar);
    ctx.drawImage(scene.image, (W - w) / 2, (H - w * scene.ar) / 2, w, w * scene.ar);
  } else {
    const [a, b] = bg ?? ['#3a4048', '#22262c'];
    const g = ctx.createRadialGradient(W / 2, H * 0.42, 60, W / 2, H / 2, Math.max(W, H) * 0.62);
    g.addColorStop(0, a);
    g.addColorStop(1, b);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  let bands = false;
  for (const l of layers) {
    if (l.hidden) continue;
    if (l.kind === 'text' && !bands) (drawBands(ctx, layers, W), (bands = true));
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate((l.rot * Math.PI) / 180);
    if (l.kind === 'image') drawImage(ctx, l);
    else drawText(ctx, l);
    ctx.restore();
  }
}

/** A camada debaixo do ponto (px da thumb), da frente para trás. Um clique no vazio do recorte passa para a de trás. */
export function layerAt(layers: readonly CoverLayer[], x: number, y: number): CoverLayer | null {
  for (const l of [...layers].reverse()) {
    if (l.hidden) continue;
    const a = (-l.rot * Math.PI) / 180;
    let px = (x - l.x) * Math.cos(a) - (y - l.y) * Math.sin(a);
    const py = (x - l.x) * Math.sin(a) + (y - l.y) * Math.cos(a);
    const { w, h } = layerBox(l);
    if (Math.abs(px) > w / 2 || Math.abs(py) > h / 2) continue;
    if (l.kind === 'image' && l.role !== 'scene') {
      const s = coverImage(l.path);
      if (!s.ready) continue;
      if (l.flip) px = -px;
      const dot = new OffscreenCanvas(1, 1).getContext('2d')!;
      dot.drawImage(s.img, (px / w + 0.5) * s.img.naturalWidth, (py / h + 0.5) * s.img.naturalHeight, 1, 1, 0, 0, 1, 1);
      if (dot.getImageData(0, 0, 1, 1).data[3] < 20) continue;
    }
    return l;
  }
  return null;
}
