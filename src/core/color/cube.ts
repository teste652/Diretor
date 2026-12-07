// Arquivos .cube (LUT 3D, o formato do DaVinci e do Premiere): leitura, conversão
// para a grade de 33 pontos do Diretor e o texto guardado no projeto (base64).
//
// Puro: sem DOM nem disco.

import type { LutItem } from '../model';

/** Pontos por eixo das LUTs do Diretor (as importadas são convertidas para este tamanho). */
export const LUT_SIZE = 33;
/** Tamanho máximo de um .cube aceito (pontos por eixo). */
export const MAX_CUBE_SIZE = 129;

export interface CubeLut {
  title: string;
  size: number;
  /** RGB em ponto flutuante, vermelho mais rápido, depois verde, depois azul (a ordem do .cube). */
  data: Float32Array;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
}

export class CubeError extends Error {}

export function parseCube(text: string): CubeLut {
  let title = '';
  let size = 0;
  let dmin: [number, number, number] = [0, 0, 0];
  let dmax: [number, number, number] = [1, 1, 1];
  let data: Float32Array | null = null;
  let n = 0;
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const head = line.split(/\s+/)[0].toUpperCase();
    if (head === 'TITLE') {
      title = line.slice(5).trim().replace(/^"|"$/g, '');
      continue;
    }
    if (head === 'LUT_1D_SIZE') throw new CubeError('Este .cube é uma LUT 1D (só curvas). O Diretor usa LUTs 3D, as dos looks do DaVinci e do Premiere.');
    if (head === 'LUT_3D_SIZE') {
      size = Number(line.split(/\s+/)[1]);
      if (!Number.isInteger(size) || size < 2 || size > MAX_CUBE_SIZE) throw new CubeError(`Tamanho de LUT não suportado (${line.split(/\s+/)[1]}). Use de 2 a ${MAX_CUBE_SIZE} pontos.`);
      data = new Float32Array(size * size * size * 3);
      continue;
    }
    if (head === 'DOMAIN_MIN' || head === 'DOMAIN_MAX') {
      const v = line.split(/\s+/).slice(1, 4).map(Number) as [number, number, number];
      if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new CubeError(`Linha ${head} inválida.`);
      if (head === 'DOMAIN_MIN') dmin = v;
      else dmax = v;
      continue;
    }
    if (/^[A-Z_]+$/.test(head)) continue; // outras palavras-chave (LUT_3D_INPUT_RANGE etc.)
    if (!data) throw new CubeError('Faltou a linha LUT_3D_SIZE antes dos números.');
    const v = line.split(/\s+/);
    if (v.length < 3) throw new CubeError('Linha de cor com menos de três números.');
    if (n >= size * size * size) throw new CubeError('O .cube tem mais linhas de cor do que o tamanho diz.');
    for (let k = 0; k < 3; k++) {
      const x = Number(v[k]);
      if (!Number.isFinite(x)) throw new CubeError(`Número inválido: "${v[k]}".`);
      data[n * 3 + k] = x;
    }
    n++;
  }
  if (!data) throw new CubeError('Não achei a linha LUT_3D_SIZE: este arquivo não parece um .cube.');
  if (n !== size * size * size) throw new CubeError(`O .cube tem ${n} cores, mas devia ter ${size * size * size} (${size}×${size}×${size}).`);
  if (dmax.some((x, i) => x <= dmin[i])) throw new CubeError('DOMAIN_MAX precisa ser maior que DOMAIN_MIN.');
  return { title, size, data, domainMin: dmin, domainMax: dmax };
}

/** Amostra a LUT em ponto flutuante (trilinear), com a entrada já no domínio dela de 0 a 1. */
function sampleFloat(l: CubeLut, r: number, g: number, b: number, out: number[]): void {
  const N = l.size;
  const c = (v: number) => Math.min(N - 1, Math.max(0, v * (N - 1)));
  const x = c(r);
  const y = c(g);
  const z = c(b);
  const x0 = Math.min(N - 2, Math.floor(x));
  const y0 = Math.min(N - 2, Math.floor(y));
  const z0 = Math.min(N - 2, Math.floor(z));
  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;
  for (let ch = 0; ch < 3; ch++) {
    const at = (i: number, j: number, k: number) => l.data[((k * N + j) * N + i) * 3 + ch];
    const c0 = (at(x0, y0, z0) * (1 - fx) + at(x0 + 1, y0, z0) * fx) * (1 - fy) + (at(x0, y0 + 1, z0) * (1 - fx) + at(x0 + 1, y0 + 1, z0) * fx) * fy;
    const c1 = (at(x0, y0, z0 + 1) * (1 - fx) + at(x0 + 1, y0, z0 + 1) * fx) * (1 - fy) + (at(x0, y0 + 1, z0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1, z0 + 1) * fx) * fy;
    out[ch] = c0 * (1 - fz) + c1 * fz;
  }
}

/** Converte para a grade de 33 pontos do Diretor, em 8 bits (a mesma que a placa de vídeo recebe). */
export function toLattice(l: CubeLut, N = LUT_SIZE): Uint8Array {
  const out = new Uint8Array(N * N * N * 3);
  const tmp = [0, 0, 0];
  const dom = (v: number, i: number) => (v - l.domainMin[i]) / (l.domainMax[i] - l.domainMin[i]);
  let o = 0;
  for (let b = 0; b < N; b++)
    for (let g = 0; g < N; g++)
      for (let r = 0; r < N; r++) {
        sampleFloat(l, dom(r / (N - 1), 0), dom(g / (N - 1), 1), dom(b / (N - 1), 2), tmp);
        for (let ch = 0; ch < 3; ch++) out[o++] = Math.round(Math.min(1, Math.max(0, tmp[ch])) * 255);
      }
  return out;
}

export function encodeLattice(data: Uint8Array): string {
  let s = '';
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}

export function decodeLattice(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** O tamanho do texto guardado bate com o tamanho da LUT? */
export function latticeOk(size: number, b64: unknown): boolean {
  if (typeof b64 !== 'string' || !Number.isInteger(size) || size < 2 || size > 64) return false;
  const bytes = size * size * size * 3;
  return b64.length === Math.ceil(bytes / 3) * 4 && /^[A-Za-z0-9+/]*={0,2}$/.test(b64.slice(-8));
}

const decoded = new Map<string, Uint8Array>();
/** A LUT de um item do projeto (decodificada uma vez por id: o conteúdo de um id nunca muda). */
export function decodeLut(item: LutItem): Uint8Array {
  let d = decoded.get(item.id);
  if (!d) {
    d = decodeLattice(item.data);
    if (decoded.size > 32) decoded.clear();
    decoded.set(item.id, d);
  }
  return d;
}

/** LUT identidade (para testes e para conferir o caminho). */
export function identityLattice(N = LUT_SIZE): Uint8Array {
  const out = new Uint8Array(N * N * N * 3);
  let o = 0;
  for (let b = 0; b < N; b++)
    for (let g = 0; g < N; g++)
      for (let r = 0; r < N; r++) {
        out[o++] = Math.round((r / (N - 1)) * 255);
        out[o++] = Math.round((g / (N - 1)) * 255);
        out[o++] = Math.round((b / (N - 1)) * 255);
      }
  return out;
}

/** Converte a grade em .cube (para exportar um look). */
export function latticeToCube(data: Uint8Array, N: number, title: string): string {
  const lines = [`TITLE "${title.replace(/"/g, '')}"`, `LUT_3D_SIZE ${N}`];
  for (let i = 0; i < N * N * N; i++) lines.push(`${(data[i * 3] / 255).toFixed(6)} ${(data[i * 3 + 1] / 255).toFixed(6)} ${(data[i * 3 + 2] / 255).toFixed(6)}`);
  return lines.join('\n') + '\n';
}
