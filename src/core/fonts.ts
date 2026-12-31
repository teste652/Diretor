// Fontes embutidas no app (pacotes @fontsource, licença SIL Open Font License 1.1, a Permanent Marker Apache 2.0):
// o texto sai igual em qualquer computador, na prévia, no MP4 e no texto 3D. Aqui só os nomes e os pesos (o
// carregamento dos arquivos fica em src/renderer/fonts.ts). Um nome que não está na lista (uma fonte do sistema,
// de um projeto antigo) continua valendo como está. As fontes do usuário (a pasta Fontes dele, src/main/userFonts.ts)
// entram aqui quando carregam (setUserFonts) e valem como as embutidas neste computador.

import type { TextStyle } from './model';

export type FontKind = 'sans' | 'display' | 'serif' | 'script' | 'mono';

export interface FontDef {
  family: string;
  /** Pesos embutidos (os outros caem no mais perto: nada de negrito falso). */
  weights: number[];
  kind: FontKind;
  /** O pacote não traz os acentos raros (latin-ext): só o latin, que já tem os do português. */
  latinOnly?: boolean;
  /** Fonte do usuário (um arquivo da pasta Fontes dele, só neste computador), não embutida. */
  user?: boolean;
}

export const FONTS: FontDef[] = [
  { family: 'Inter', weights: [400, 500, 600, 700, 800, 900], kind: 'sans' },
  { family: 'Montserrat', weights: [400, 500, 600, 700, 800, 900], kind: 'sans' },
  { family: 'Poppins', weights: [400, 500, 600, 700, 800], kind: 'sans' },
  { family: 'Bebas Neue', weights: [400], kind: 'display' },
  { family: 'Anton', weights: [400], kind: 'display' },
  { family: 'Oswald', weights: [400, 600, 700], kind: 'display' },
  { family: 'Archivo Black', weights: [400], kind: 'display' },
  { family: 'Playfair Display', weights: [400, 700, 900], kind: 'serif' },
  { family: 'Pacifico', weights: [400], kind: 'script' },
  { family: 'Permanent Marker', weights: [400], kind: 'script', latinOnly: true },
  { family: 'Roboto Mono', weights: [400, 700], kind: 'mono' },
];

/** A fonte de antes das fontes embutidas (a do sistema, Segoe UI no Windows). */
export const SYSTEM_FONT = 'Segoe UI, Inter, Arial, sans-serif';
/** A fonte dos textos novos. */
export const DEFAULT_FONT = 'Inter';

const norm = (s: string) => s.trim().replace(/^["']|["']$/g, '').trim().toLowerCase();

let userFonts: FontDef[] = [];

/** As fontes do usuário que carregaram (src/renderer/fonts.ts). Uma com o nome de uma embutida fica de fora. */
export function setUserFonts(list: FontDef[]): void {
  const taken = new Set(FONTS.map((f) => f.family.toLowerCase()));
  userFonts = [];
  for (const f of list) {
    const k = f.family.toLowerCase();
    if (!f.family.trim() || taken.has(k)) continue;
    taken.add(k);
    userFonts.push({ ...f, weights: [...new Set(f.weights)].sort((a, b) => a - b), user: true });
  }
  userFonts.sort((a, b) => a.family.localeCompare(b.family, 'pt-BR'));
}

/** As fontes do usuário, em ordem de nome. */
export const userFontList = (): FontDef[] => userFonts;

/** A fonte embutida (ou do usuário) com esse nome (sem diferença de maiúsculas e aspas). */
export function fontDef(family: string | undefined): FontDef | undefined {
  if (!family) return undefined;
  const n = norm(family);
  return FONTS.find((f) => f.family.toLowerCase() === n) ?? userFonts.find((f) => f.family.toLowerCase() === n);
}

/** O nome como está na lista (ex.: "bebas neue" → "Bebas Neue"); fora da lista, o nome como veio. */
export function canonicalFamily(family: string): string {
  return fontDef(family)?.family ?? family.trim();
}

/** O peso embutido mais perto do pedido (empate: o mais forte). Fora da lista, o pedido. */
export function fontWeight(family: string, weight: number): number {
  const d = fontDef(family);
  if (!d) return weight;
  let best = d.weights[0];
  for (const w of d.weights) if (Math.abs(w - weight) < Math.abs(best - weight) || (Math.abs(w - weight) === Math.abs(best - weight) && w > best)) best = w;
  return best;
}

/** As fontes que ganharam o peso 500 em 31/dez/2026. */
const GOT_500 = new Set(['Inter', 'Montserrat', 'Poppins']);
/** O peso que o texto mostrava antes de a fonte ter o 500 (os outros pesos, e as outras fontes, ficam como estão). */
export function weightBefore500(family: string, weight: number): number {
  if (weight <= 400 || weight >= 600 || !GOT_500.has(fontDef(family)?.family ?? '')) return weight;
  return weight < 500 ? 400 : 600;
}

/** A lista de fontes do CSS: a embutida com a Inter de reserva (letras que ela não tem); fora da lista, o texto como veio. */
export function fontStack(family: string): string {
  const d = fontDef(family);
  if (!d) return family;
  return d.family === 'Inter' ? '"Inter", sans-serif' : `"${d.family}", "Inter", sans-serif`;
}

/** O `font` do canvas para um estilo de texto (o peso já no que existe). */
export function cssFont(style: Pick<TextStyle, 'fontFamily' | 'fontWeight' | 'fontSize'>, size = style.fontSize): string {
  return `${fontWeight(style.fontFamily, style.fontWeight)} ${size}px ${fontStack(style.fontFamily)}`;
}

/** Os nomes para o Claude (OPS_HELP). */
export const FONT_NAMES = FONTS.map((f) => f.family);
