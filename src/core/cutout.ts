// Recorte automático da pessoa: a IA (Robust Video Matting, src/main/cutouts.ts) acha a pessoa em cada quadro do vídeo
// original, com os fios do cabelo, e guarda só o recorte (a transparência) num arquivo do cache. O projeto guarda só o
// campo `cutout` do vídeo: o arquivo é refeito quando falta. Aqui fica o que não depende de disco nem de tela: que
// quadros são precisos, como o recorte é guardado e como ele é ajustado.
//
// O recorte vale por quadro do ARQUIVO (não da linha do tempo): aparar, mover ou mudar a velocidade do clipe não
// refaz nada. Ele é feito em blocos de CUTOUT_BLOCK quadros, sempre nos mesmos pontos do arquivo.

import { type ClipMatte, isPersonMatte } from './mask';
import type { Project, VideoClip } from './model';
import { toSource } from './speed';

/** Quadros por bloco (um arquivo do cache por bloco). */
export const CUTOUT_BLOCK = 64;
/** Lado maior do recorte (px): um vídeo maior que isso é recortado neste tamanho. */
export const CUTOUT_SIDE = 1920;
/** Muda quando o jeito de recortar muda: os arquivos antigos deixam de valer. */
export const CUTOUT_VERSION = 1;

/** Nome do arquivo de um bloco (`key`: a chave do conteúdo do original, a mesma do proxy). */
export const cutoutFileName = (key: string, block: number): string => `${key}.recorte${CUTOUT_VERSION}-${block}.bin`;
const FILE = new RegExp(`^([0-9a-f]{24})\\.recorte${CUTOUT_VERSION}-(\\d+)\\.bin$`);
/** A chave e o bloco de um arquivo do cache (null: não é um recorte desta versão). */
export function parseCutoutFile(name: string): { key: string; block: number } | null {
  const m = FILE.exec(name);
  return m ? { key: m[1], block: Number(m[2]) } : null;
}

/** O tamanho em que o vídeo é recortado (lados pares, até CUTOUT_SIDE). */
export function cutoutSize(width: number, height: number): { w: number; h: number } {
  const k = Math.min(1, CUTOUT_SIDE / Math.max(1, width, height));
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { w: even(width), h: even(height) };
}

/** O quadro do arquivo que aparece no instante `src` (s do arquivo). A folga absorve o ruído das contas com o fps. */
export const cutoutFrame = (src: number, fps: number): number => Math.max(0, Math.floor(src * fps + 0.02));
export const cutoutBlock = (frame: number): number => Math.floor(frame / CUTOUT_BLOCK);

/** Um pedaço de um vídeo em que alguma camada passa por trás da pessoa (s da linha do tempo). */
export interface CutoutSpan {
  clip: VideoClip;
  from: number;
  to: number;
}

/**
 * Onde o recorte é preciso: só nos trechos em que uma camada "Atrás da pessoa" aparece junto com o vídeo (um vídeo de
 * 10 minutos com um título de 3 s recorta 3 s). Vale também para os outros pedaços do mesmo arquivo (o vídeo cortado).
 */
export function cutoutSpans(p: Project): CutoutSpan[] {
  const out: CutoutSpan[] = [];
  for (const c of p.clips) {
    const m = (c as { matte?: ClipMatte }).matte;
    if (!isPersonMatte(m)) continue;
    const src = p.clips.find((x) => x.id === m!.clipId);
    if (src?.kind !== 'video') continue;
    for (const v of p.clips) {
      if (v.kind !== 'video' || !v.cutout || (v.id !== src.id && v.mediaId !== src.mediaId)) continue;
      const from = Math.max(c.start, v.start);
      const to = Math.min(c.start + c.duration, v.start + v.duration);
      if (to - from > 1e-6) out.push({ clip: v, from, to });
    }
  }
  return out;
}

/** Os blocos que cobrem um trecho do vídeo. */
export function spanBlocks(s: CutoutSpan, fps: number, duration = Infinity): number[] {
  const at = (t: number) => cutoutFrame(Math.min(Math.max(0, toSource(s.clip, t)), Math.max(0, duration - 0.5 / fps)), fps);
  const a = cutoutBlock(at(s.from));
  const b = cutoutBlock(at(Math.max(s.from, s.to - 1e-6)));
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

// ---------- o arquivo ----------
//
// Um bloco: "DRC1", largura, altura, quadros e onde cada quadro começa (u32); depois os quadros. Um quadro: a caixa que
// tem alguma coisa (4 × u16) e os pixels dela em sequências. Quase tudo num recorte é "nada" ou "pessoa inteira", então
// só o cabelo e a borda ocupam espaço (um quadro 1080p fica em dezenas de KB e abre em poucos milissegundos).
//   0x00–0x3e: 1 a 63 pixels vazios      0x3f + u16: uma sequência longa
//   0x40–0x7e: 1 a 63 pixels cheios      0x7f + u16: uma sequência longa
//   0x80–0xff: um pixel, com 7 bits de transparência

const MAGIC = 0x31435244;
/** Abaixo disto é nada, acima de 255 − isto é pessoa inteira (a IA deixa um ruído de 1 ou 2 níveis em tudo). */
const SNAP = 5;

export function encodeMatte(alpha: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let a = 0;
    while (a < w && alpha[row + a] < SNAP) a++;
    if (a === w) continue;
    let b = w - 1;
    while (alpha[row + b] < SNAP) b--;
    if (a < x0) x0 = a;
    if (b > x1) x1 = b;
    if (y < y0) y0 = y;
    y1 = y;
  }
  if (x1 < 0) return new Uint8Array(8);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  // O pior caso (tudo borda) é 1 byte por pixel; uma sequência nunca ocupa mais que os pixels dela (a longa tem 64+).
  const out = new Uint8Array(8 + bw * bh + 4);
  new DataView(out.buffer).setUint16(0, x0, true);
  new DataView(out.buffer).setUint16(2, y0, true);
  new DataView(out.buffer).setUint16(4, bw, true);
  new DataView(out.buffer).setUint16(6, bh, true);
  let o = 8;
  let kind = -1;
  let run = 0;
  const flush = () => {
    const base = kind === 1 ? 0x40 : 0;
    while (run > 0) {
      if (run < 64) {
        out[o++] = base | (run - 1);
        run = 0;
      } else {
        const n = Math.min(run, 65535);
        out[o++] = base | 0x3f;
        out[o++] = n & 255;
        out[o++] = n >> 8;
        run -= n;
      }
    }
  };
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const v = alpha[row + x];
      const k = v < SNAP ? 0 : v > 255 - SNAP ? 1 : 2;
      if (k === 2) {
        if (run) flush();
        out[o++] = 0x80 | (v >> 1);
        kind = -1;
      } else if (k === kind) run++;
      else {
        if (run) flush();
        kind = k;
        run = 1;
      }
    }
  }
  if (run) flush();
  return out.slice(0, o);
}

export interface MatteBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A caixa de um quadro (null: ninguém no quadro). */
export function matteBox(frame: Uint8Array): MatteBox | null {
  const v = new DataView(frame.buffer, frame.byteOffset, 8);
  const w = v.getUint16(4, true);
  return w ? { x: v.getUint16(0, true), y: v.getUint16(2, true), w, h: v.getUint16(6, true) } : null;
}

/** Abre um quadro em RGBA branco (a transparência é o recorte), só a caixa dele. */
export function decodeMatte(frame: Uint8Array, rgba: Uint8ClampedArray): void {
  const px = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength >> 2);
  let i = 0;
  for (let o = 8; o < frame.length && i < px.length; o++) {
    const b = frame[o];
    if (b & 0x80) {
      const q = b & 0x7f;
      px[i++] = ((((q << 1) | (q >> 6)) << 24) | 0xffffff) >>> 0;
      continue;
    }
    let n = (b & 0x3f) + 1;
    if (n === 64) {
      n = frame[o + 1] | (frame[o + 2] << 8);
      o += 2;
    }
    px.fill(b & 0x40 ? 0xffffffff : 0, i, i + n);
    i += n;
  }
}

/** Junta os quadros de um bloco num arquivo. */
export function packBlock(w: number, h: number, frames: Uint8Array[]): Uint8Array {
  const head = 16 + (frames.length + 1) * 4;
  const out = new Uint8Array(head + frames.reduce((s, f) => s + f.length, 0));
  const v = new DataView(out.buffer);
  v.setUint32(0, MAGIC, true);
  v.setUint32(4, w, true);
  v.setUint32(8, h, true);
  v.setUint32(12, frames.length, true);
  let o = head;
  frames.forEach((f, i) => {
    v.setUint32(16 + i * 4, o, true);
    out.set(f, o);
    o += f.length;
  });
  v.setUint32(16 + frames.length * 4, o, true);
  return out;
}

export interface CutoutBlockData {
  w: number;
  h: number;
  frames: Uint8Array[];
}

/** Lê um bloco (null: arquivo estragado ou de outra versão). */
export function unpackBlock(data: Uint8Array): CutoutBlockData | null {
  if (data.length < 20) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = v.getUint32(12, true);
  if (v.getUint32(0, true) !== MAGIC || !n || n > CUTOUT_BLOCK || data.length < 16 + (n + 1) * 4) return null;
  const at = Array.from({ length: n + 1 }, (_, i) => v.getUint32(16 + i * 4, true));
  if (at[n] !== data.length || at.some((o, i) => i > 0 && o < at[i - 1] + 8)) return null;
  return { w: v.getUint32(4, true), h: v.getUint32(8, true), frames: at.slice(0, n).map((o, i) => data.subarray(o, at[i + 1])) };
}

// ---------- os ajustes da borda ----------

/**
 * Os deslocamentos (px) das cópias que engordam a borda `px` para os lados pedidos: em volta (8 direções) ou só para um
 * lado. Quem encolhe usa os mesmos no avesso do recorte.
 */
export function growShifts(px: number, side?: 'left' | 'top' | 'right'): [number, number][] {
  if (!(px > 0)) return [];
  if (side === 'left') return [[-px, 0]];
  if (side === 'right') return [[px, 0]];
  if (side === 'top') return [[0, -px]];
  const d = px * Math.SQRT1_2;
  return [
    [px, 0],
    [-px, 0],
    [0, px],
    [0, -px],
    [d, d],
    [d, -d],
    [-d, d],
    [-d, -d],
  ];
}
