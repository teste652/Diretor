// Neon do texto (style.neon): a letra vira um tubo de luz, com o miolo quase branco, a borda na cor forte e três halos
// (um colado, um médio e um largo que ilumina o vídeo em volta). O desenho sai em duas partes, porque cada uma se mistura
// de um jeito com o que está atrás:
//   - 'light', os halos, somados como luz (modo "screen"): o vídeo atrás clareia na cor do neon, sem ficar coberto;
//   - 'tube', a letra acesa, por cima, como uma camada comum.
// Na cena 3D (e onde não dá para somar luz), as duas saem juntas numa imagem só.
//
// As letras são as do desenho comum (drawText): fonte, entrada, saída, letra tremendo e degradê continuam valendo. O
// contorno, a sombra e o Brilho simples (style.glow) do estilo não valem com o neon ligado.

import type { CaptionClip, TextStyle, TitleClip } from './model';
import { drawText, type TextLayout } from './render';
import { boxReach } from './textBox';

export interface NeonStyle {
  /** A cor da luz. */
  color: string;
  /** Força dos halos (0 a 200; padrão 100). */
  power?: number;
  /** Até onde a luz chega (25 a 300; padrão 100). */
  size?: number;
  /** Só o tubo em volta das letras (o meio fica vazado), como numa placa de bar. */
  tube?: boolean;
  /** O miolo da letra acesa: quase branco (sem), só a cor da luz ou a cor (ou o degradê) do próprio texto. */
  fill?: 'color' | 'text';
  /** Mostra o tubo apagado enquanto a luz não chega: antes de acender, nas piscadas e enquanto é escrito. */
  unlit?: boolean;
}

export const NEON_KEYS = ['color', 'power', 'size', 'tube', 'fill', 'unlit'] as const;
export const NEON_FILLS = ['white', 'color', 'text'] as const;

export const NEON_LIMITS = { power: [0, 200], size: [25, 300] } as const;

/** Cores prontas (um clique). */
export const NEON_COLORS: { id: string; label: string; color: string }[] = [
  { id: 'rosa', label: 'Rosa', color: '#ff2bd6' },
  { id: 'azul', label: 'Azul', color: '#1f8bff' },
  { id: 'ciano', label: 'Ciano', color: '#12e6ff' },
  { id: 'verde', label: 'Verde', color: '#2bff6a' },
  { id: 'laranja', label: 'Laranja', color: '#ff7a1a' },
  { id: 'vermelho', label: 'Vermelho', color: '#ff2440' },
  { id: 'roxo', label: 'Roxo', color: '#9a3dff' },
];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const numOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** O neon como fica guardado (só o que muda do padrão), ou undefined (desligado). Aceita só a cor. */
export function normalizeNeon(raw: unknown, base?: NeonStyle): NeonStyle | undefined {
  if (typeof raw === 'string') return raw.trim() ? { ...base, color: raw.trim() } : undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = { ...base, ...(raw as Partial<Record<keyof NeonStyle, unknown>>) };
  const color = typeof r.color === 'string' && r.color.trim() ? r.color.trim() : NEON_COLORS[0].color;
  const power = Math.round(clamp(numOr(r.power, 100), ...NEON_LIMITS.power));
  const size = Math.round(clamp(numOr(r.size, 100), ...NEON_LIMITS.size));
  return { color, ...(power !== 100 ? { power } : {}), ...(size !== 100 ? { size } : {}), ...(r.tube === true ? { tube: true } : {}), ...(r.fill === 'color' || r.fill === 'text' ? { fill: r.fill } : {}), ...(r.unlit === true ? { unlit: true } : {}) };
}

/** Os halos: desfoque (sigma) em relação ao tamanho da letra e a força de cada um. */
const HALOS = [
  { sigma: 0.035, gain: 0.95 },
  { sigma: 0.13, gain: 1.15 },
  { sigma: 0.42, gain: 1.5 },
];
/** Espessura do tubo em volta da letra (em relação ao tamanho dela). */
const TUBE = 0.055;

/** Quanto a luz passa das letras, em relação ao tamanho da fonte (a folga da imagem do texto). 0: sem neon. */
export function neonReach(s: TextStyle): number {
  if (!s.neon) return 0;
  return (s.neon.tube ? TUBE : 0) + HALOS[2].sigma * ((s.neon.size ?? 100) / 100) * 2.6;
}

export type NeonPass = 'light' | 'tube';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Canvas de trabalho: crescem até o tamanho pedido e são reusados (o texto que anda não cria um por quadro). */
import { forgetOnCanvasLoss } from './lostCanvases';

const pool = new Map<string, OffscreenCanvas>();
forgetOnCanvasLoss(() => pool.clear());
function work(tag: string, w: number, h: number): OffscreenCanvasRenderingContext2D {
  let cv = pool.get(tag);
  if (!cv || cv.width < w || cv.height < h) {
    cv = new OffscreenCanvas(Math.max(w, cv?.width ?? 0), Math.max(h, cv?.height ?? 0));
    pool.set(tag, cv);
  }
  const g = cv.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.filter = 'none';
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, w, h);
  return g;
}

/** O estilo das letras puras: uma cor só, sem caixa, contorno, sombra nem brilho. */
const letterStyle = (s: TextStyle, color: string, ring = 0): TextStyle => ({
  ...s,
  color,
  neon: undefined,
  glow: '',
  shadow: false,
  background: '',
  box: undefined,
  stroke: ring ? color : '',
  strokeWidth: ring,
  stroke2: '',
  stroke2Width: 0,
});

/**
 * O texto em neon no contexto `ctx` (na escala do projeto, com qualquer giro ou tamanho). `pass`: só a luz ou só o tubo;
 * sem ele, os dois, um em cima do outro. Desfoca numa imagem à parte, nos pixels da tela: a prévia pequena e o MP4 têm o
 * mesmo halo.
 */
export function drawNeon(ctx: Ctx2D, c: TitleClip | CaptionClip, L: TextLayout, k: number, pass?: NeonPass): void {
  const s = c.style;
  const neon = s.neon!;
  const m = ctx.getTransform();
  const px = (Math.hypot(m.a, m.b) || 1) * L.scale * s.fontSize;
  if (!(px > 0.5) || L.opacity <= 0) return;
  const size = (neon.size ?? 100) / 100;
  const power = (neon.power ?? 100) / 100;
  // A caixa do texto na tela, com a folga dos halos e do que os efeitos de texto tiram do lugar.
  const pad = s.fontSize * (1.05 + (L.fx?.pad ?? 0) + neonReach(s)) + boxReach(s);
  const hw = (L.width / 2 + pad) * L.scale * (L.stretch?.[0] ?? 1);
  const hh = (L.height / 2 + pad) * L.scale * (L.stretch?.[1] ?? 1);
  const a = ((L.turn ?? 0) * Math.PI) / 180;
  const ex = Math.abs(Math.cos(a)) * hw + Math.abs(Math.sin(a)) * hh;
  const ey = Math.abs(Math.sin(a)) * hw + Math.abs(Math.cos(a)) * hh;
  const at = (x: number, y: number) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  const corners = [at(L.cx - ex, L.cy - ey), at(L.cx + ex, L.cy - ey), at(L.cx - ex, L.cy + ey), at(L.cx + ex, L.cy + ey)];
  // Fora da tela só conta o que ainda ilumina dentro dela.
  const reach = neonReach(s) * px;
  const cv = ctx.canvas as { width: number; height: number };
  const x0 = Math.floor(Math.max(-reach, Math.min(...corners.map((q) => q[0]))));
  const y0 = Math.floor(Math.max(-reach, Math.min(...corners.map((q) => q[1]))));
  const w = Math.ceil(Math.min(cv.width + reach, Math.max(...corners.map((q) => q[0])))) - x0;
  const h = Math.ceil(Math.min(cv.height + reach, Math.max(...corners.map((q) => q[1])))) - y0;
  if (w < 1 || h < 1 || w > 8192 || h > 8192) return;

  // 1. As letras na cor da luz (as de destaque, na cor de destaque).
  const flat: TextLayout = { ...L, opacity: 1, emoji: undefined };
  // Karaokê: a palavra da vez acende na cor de destaque, em vez de ganhar a caixa.
  if (L.active !== undefined) {
    delete flat.active;
    flat.emphasis = [...(L.emphasis ?? []), ...(L.active >= 0 ? [L.active] : [])];
  }
  const tube = !!neon.tube && !flat.emphasis?.length;
  const place = (g: OffscreenCanvasRenderingContext2D) => g.setTransform(m.a, m.b, m.c, m.d, m.e - x0, m.f - y0);
  /** As letras (ou só o tubo em volta delas) numa cor, numa imagem à parte. */
  const letterImage = (tag: string, color: string, from: TextLayout, part: 'lit' | 'solid') => {
    const g = work(tag, w, h);
    place(g);
    if (tube) {
      // O tubo: a letra engordada menos a letra.
      drawText(g, { ...c, style: letterStyle(s, color, s.fontSize * TUBE) }, { ...from, part }, k);
      g.globalCompositeOperation = 'destination-out';
      drawText(g, { ...c, style: letterStyle(s, '#000000') }, { ...from, part: 'solid' }, k);
    } else drawText(g, { ...c, style: letterStyle(s, color) }, { ...from, part }, k);
    g.globalCompositeOperation = 'source-over';
    return g;
  };
  // Com o miolo na cor do texto, o degradê é do miolo: a luz fica na cor do neon.
  const plain: TextLayout = neon.fill !== 'text' ? flat : { ...flat, ...(flat.fx?.look ? { fx: { ...flat.fx, look: undefined } } : {}), ...(flat.words ? { words: flat.words.map(({ i, weight }) => ({ i, weight })) } : {}) };
  const letters = letterImage('letters', neon.color, plain, 'lit');
  const trace = flat.fx?.trace;
  if (trace) drawText(letters, { ...c, style: letterStyle(s, trace.color ?? neon.color) }, { ...plain, part: 'trace' }, k);
  letters.setTransform(1, 0, 0, 1, 0, 0);
  const src = letters.canvas;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const alpha = clamp(L.opacity, 0, 1);

  // Os halos se juntam numa imagem só (somados entre si) e ela entra no quadro de uma vez: igual na prévia tocando, onde
  // essa imagem é uma textura. A metade do tamanho basta para um desfoque.
  const lq = px > 60 ? 0.5 : 1;
  const lw = Math.ceil(w * lq);
  const lh = Math.ceil(h * lq);
  const light = work('light', lw, lh);
  light.globalCompositeOperation = 'screen';
  const halo = (sigma: number, gain: number) => {
    // Desfoque largo em imagem reduzida: o mesmo resultado, muito mais barato.
    const d = Math.max(1, 2 ** Math.floor(Math.log2(Math.max(1, sigma / 3))));
    const sw = Math.ceil(w / d);
    const sh = Math.ceil(h / d);
    let from = src;
    let fw = w;
    let fh = h;
    // Reduz de metade em metade (de uma vez, a letra fina sumiria entre os pixels).
    for (let q = 2; q <= d; q *= 2) {
      const nw = Math.ceil(w / q);
      const nh = Math.ceil(h / q);
      const g = work(`half${q}`, nw, nh);
      g.imageSmoothingEnabled = true;
      g.drawImage(from, 0, 0, fw, fh, 0, 0, nw, nh);
      from = g.canvas;
      fw = nw;
      fh = nh;
    }
    const b = work('blur', sw, sh);
    b.filter = `blur(${(sigma / d).toFixed(2)}px)`;
    b.drawImage(from, 0, 0, sw, sh, 0, 0, sw, sh);
    b.filter = 'none';
    for (let left = gain; left > 0.004; left -= 1) {
      light.globalAlpha = Math.min(1, left);
      light.drawImage(b.canvas, 0, 0, sw, sh, 0, 0, sw * d * lq, sh * d * lq);
    }
  };
  const shine = () => {
    ctx.globalAlpha = alpha;
    ctx.drawImage(light.canvas, 0, 0, lw, lh, x0, y0, lw / lq, lh / lq);
  };

  // O tubo fino tem menos área acesa que a letra cheia: a luz compensa.
  const lift = tube ? 1.7 : 1;
  if (pass !== 'tube') for (const { sigma, gain } of [...HALOS].reverse()) halo(Math.max(0.6, sigma * size * px), gain * power * lift);
  if (pass !== 'tube') shine();

  if (pass !== 'light') {
    // A caixa de fundo e o emoji ficam atrás da luz do tubo.
    if (s.background || s.box?.stroke || L.emoji) {
      ctx.restore();
      drawText(ctx, { ...c, style: { ...letterStyle(s, 'rgba(0,0,0,0)'), background: s.background, box: s.box } }, { ...L, active: undefined, emphasis: undefined }, k);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    // O tubo apagado, embaixo da luz: vidro escuro com um fundo da cor dele e um reflexo fino.
    if (neon.unlit && flat.fx?.dims) {
      const off = letterImage('unlit', neon.color, plain, 'solid');
      off.setTransform(1, 0, 0, 1, 0, 0);
      off.globalCompositeOperation = 'source-atop';
      off.fillStyle = 'rgba(24,26,34,0.76)';
      off.fillRect(0, 0, w, h);
      const glassy = work('soft', w, h);
      glassy.filter = `blur(${Math.max(0.4, (tube ? 0.01 : 0.03) * px).toFixed(2)}px)`;
      glassy.drawImage(off.canvas, 0, 0, w, h, 0, 0, w, h);
      glassy.filter = 'none';
      glassy.globalCompositeOperation = 'source-in';
      glassy.fillStyle = 'rgba(214,224,255,0.2)';
      glassy.fillRect(0, 0, w, h);
      off.drawImage(glassy.canvas, 0, 0, w, h, 0, 0, w, h);
      ctx.globalAlpha = alpha * 0.92;
      ctx.drawImage(off.canvas, 0, 0, w, h, x0, y0, w, h);
    }
    // Um halo colado que cobre um pouco o fundo: num vídeo claro, a luz sozinha sumiria.
    if (pass) {
      halo(Math.max(0.6, 0.05 * px), 0.55 * Math.min(1, power));
      shine();
    }
    ctx.globalAlpha = alpha;
    ctx.drawImage(src, 0, 0, w, h, x0, y0, w, h);
    // O miolo quase branco (ou na cor do texto), que some antes de chegar na borda (a borda fica na cor forte).
    const core = neon.fill === 'text' ? letterImage('core', s.color, flat, 'lit') : work('core', w, h);
    core.setTransform(1, 0, 0, 1, 0, 0);
    if (neon.fill !== 'text') {
      core.drawImage(src, 0, 0, w, h, 0, 0, w, h);
      core.globalCompositeOperation = 'source-atop';
      core.fillStyle = `rgba(255,255,255,${neon.fill === 'color' ? 0 : tube ? 0.9 : 0.84})`;
      core.fillRect(0, 0, w, h);
    }
    const soft = work('soft', w, h);
    soft.filter = `blur(${Math.max(0.4, (tube ? 0.012 : 0.026) * px).toFixed(2)}px)`;
    soft.drawImage(src, 0, 0, w, h, 0, 0, w, h);
    soft.filter = 'none';
    core.globalCompositeOperation = 'destination-in';
    core.drawImage(soft.canvas, 0, 0, w, h, 0, 0, w, h);
    core.drawImage(soft.canvas, 0, 0, w, h, 0, 0, w, h);
    ctx.globalAlpha = alpha;
    ctx.drawImage(core.canvas, 0, 0, w, h, x0, y0, w, h);
  }
  ctx.restore();
}
