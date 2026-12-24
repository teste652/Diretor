// Apagar do vídeo: o ffmpeg do Diretor entrega os quadros do original e a conta (src/core/eraseFill.ts) refaz a área em
// cada quadro marcado. O resultado é um arquivo pequeno, só com o pedaço refeito, que a prévia e a exportação põem por
// cima do quadro: o vídeo da pessoa nunca é alterado.
//
// Também acha os riscos que piscam: linhas retas que atravessam a imagem por poucos quadros.
//
// Sem Electron: roda no processo à parte (eraseWorker.ts) e nos testes.
import { type ChildProcess, execFile } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { type EraseArea, eraseBox, eraseMask, type EraseBox, type Flash, flashRows, glowReach, linkFlashes, packErase } from '../core/erase';
import { type CleanFrame, fillFrame, sceneChange } from '../core/eraseFill';
import { type FrameGrid, gridFrame, gridLate, gridTime } from '../core/frameGrid';
import { rawFrames } from './rawFrames';

export interface EraseRequest extends FrameGrid {
  path: string;
  width: number;
  height: number;
  /** Primeiro quadro do arquivo a refazer e quantos. */
  first: number;
  count: number;
  /** A área (frações do quadro do arquivo). */
  area: EraseArea;
  /** Largura da emenda macia, em px do arquivo. */
  soft: number;
}

export interface FlashRequest extends FrameGrid {
  path: string;
  width: number;
  height: number;
  /** Trecho do arquivo (s). */
  from: number;
  to: number;
}

type OnProc = (p: ChildProcess) => void;

/**
 * Como ler a cor do arquivo: a mesma escolha do Chromium (sem marca no arquivo, HD é bt709 e o resto é bt601), senão o
 * pedaço refeito sairia com outro tom no meio do quadro.
 */
export async function colorIn(ffmpeg: string, path: string, height: number): Promise<string> {
  const info = await new Promise<string>((done) => execFile(ffmpeg, ['-hide_banner', '-nostdin', '-i', path], { windowsHide: true, maxBuffer: 4e6 }, (_e, _o, err) => done(String(err))));
  const line = /Stream #.*Video:.*/.exec(info)?.[0] ?? '';
  const m = /\((?:tv|pc)?,? ?(bt709|smpte170m|bt470bg|bt2020nc|fcc|smpte240m)/.exec(line)?.[1];
  const matrix = !m ? (height >= 720 ? 'bt709' : 'bt601') : m === 'bt2020nc' ? 'bt2020' : m === 'bt470bg' ? 'bt601' : m;
  return `scale=in_color_matrix=${matrix}:flags=accurate_rnd+full_chroma_int`;
}

/** Diferença de brilho (média, em níveis) a partir da qual o quadro vizinho é de outra cena. */
const CUT = 26;

/** Refaz a área nos quadros pedidos. */
export async function runErase(ffmpeg: string, r: EraseRequest, onProgress: (done: number) => void, onProc: OnProc = () => undefined): Promise<Uint8Array | { error: string }> {
  const box = eraseBox(r.area, r.width, r.height, r.soft);
  const vf = `crop=${box.w}:${box.h}:${box.x}:${box.y}:exact=1,${await colorIn(ffmpeg, r.path, r.height)}`;
  const lead = r.first > 0 ? 1 : 0;
  const frames: Uint8Array[] = [];
  for await (const f of rawFrames({ ffmpeg, path: r.path, start: gridTime(r.first - lead, r), fps: r.fps, late: gridLate(r), count: r.count + lead + 1, vf, pixFmt: 'rgb24', size: box.w * box.h * 3 }, new AbortController().signal, onProc)) {
    frames.push(f);
    onProgress((0.2 * frames.length) / (r.count + 2));
  }
  if (frames.length <= lead) return { error: 'O ffmpeg não entregou nenhum quadro deste trecho.' };
  const mask = eraseMask(r.area, box, r.width, r.height, r.soft);
  let before: Uint8Array | null = lead ? frames[0] : null;
  const dirty = frames.slice(lead, lead + r.count);
  let after: Uint8Array | null = frames[lead + r.count] ?? null;
  // Um corte de cena no meio: o quadro limpo do outro lado não serve.
  if (before && sceneChange(before, dirty[0], mask.dirty) > CUT) before = null;
  if (after && sceneChange(after, dirty.at(-1)!, mask.dirty) > CUT) after = null;
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < dirty.length; i++) {
    const clean: CleanFrame[] = [];
    if (before) clean.push({ rgb: before, near: 1 / (i + 1) });
    if (after) clean.push({ rgb: after, near: 1 / (dirty.length - i) });
    const rgb = fillFrame(dirty[i], clean, mask.dirty, box.w, box.h);
    chunks.push(deflateSync(cutOut(rgb, mask.alpha, box), { level: 6 }));
    onProgress(0.2 + (0.8 * (i + 1)) / dirty.length);
  }
  return packErase({ x: box.x + box.px, y: box.y + box.py, w: box.pw, h: box.ph, first: r.first, fps: r.fps, phase: r.phase, clean: (before ? 1 : 0) + (after ? 1 : 0) }, chunks);
}

/** Só o pedaço que aparece (a área e a emenda), com a transparência. */
function cutOut(rgb: Uint8Array, alpha: Uint8Array, b: EraseBox): Uint8Array {
  const out = new Uint8Array(b.pw * b.ph * 4);
  for (let y = 0, o = 0; y < b.ph; y++)
    for (let x = 0; x < b.pw; x++, o += 4) {
      const i = (y + b.py) * b.w + x + b.px;
      out[o] = rgb[i * 3];
      out[o + 1] = rgb[i * 3 + 1];
      out[o + 2] = rgb[i * 3 + 2];
      out[o + 3] = alpha[i];
    }
  return out;
}

/** Quantas colunas (ou linhas) resumem o quadro na busca: poucas, porque o risco atravessa a imagem inteira. */
const STRIPS = 48;

/** Os riscos que piscam num trecho: linhas deitadas ou em pé, de um lado ao outro, por poucos quadros. */
export async function runFlashes(ffmpeg: string, r: FlashRequest, onProgress: (done: number) => void, onProc: OnProc = () => undefined): Promise<Flash[]> {
  const start = gridFrame(r.from, r);
  const count = Math.max(1, Math.round((r.to - r.from) * r.fps));
  const found: Flash[] = [];
  for (const [k, down] of [true, false].entries()) {
    const len = Math.min(1080, down ? r.height : r.width);
    const [w, h] = down ? [STRIPS, len] : [len, STRIPS];
    const rows: Float32Array[] = [];
    for await (const f of rawFrames({ ffmpeg, path: r.path, start: gridTime(start, r), fps: r.fps, late: gridLate(r), count, vf: `scale=${w}:${h}:flags=area`, pixFmt: 'gray', size: w * h }, new AbortController().signal, onProc)) {
      rows.push(flashRows(f, w, h, down));
      if (!(rows.length % 10)) onProgress((k + rows.length / count) / 2);
    }
    found.push(...linkFlashes(rows, down, start));
  }
  // O brilho em volta do risco também sai: mede até onde ele vai no quadro mais forte.
  for (const f of found) {
    const len = Math.min(1080, f.across ? r.height : r.width);
    const [w, h] = f.across ? [STRIPS, len] : [len, STRIPS];
    const lead = f.first > 0 ? 1 : 0;
    const got: Uint8Array[] = [];
    for await (const x of rawFrames({ ffmpeg, path: r.path, start: gridTime(f.first - lead, r), fps: r.fps, late: gridLate(r), count: f.count + lead + 1, vf: `scale=${w}:${h}:flags=area`, pixFmt: 'rgb24', size: w * h * 3 }, new AbortController().signal, onProc)) got.push(x);
    let [a, b] = [Math.round(f.from * len), Math.round(f.to * len)];
    const [a0, b0] = [a, b];
    for (let i = lead; i < Math.min(got.length, lead + f.count); i++) {
      const [x, y] = glowReach(got[i], lead ? got[0] : null, got[lead + f.count] ?? null, STRIPS, len, f.across, a0, b0);
      [a, b] = [Math.min(a, x), Math.max(b, y)];
    }
    f.from = Math.max(0, a - 3) / len;
    f.to = Math.min(len, b + 3) / len;
  }
  return found.sort((a, b) => a.first - b.first || a.from - b.from);
}
