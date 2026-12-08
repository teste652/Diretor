// Carrega as fontes embutidas (src/core/fonts.ts) no começo do app: cada arquivo .woff vem num pedaço próprio do
// código (base64, sem pedir arquivo ao disco, como a fonte do texto 3D) e vira um FontFace do documento, que o
// canvas da prévia, da exportação e da placa usam. Os mesmos bytes servem para as letras do texto 3D (fonts3d.ts).
// A exportação e a prévia parada esperam `fontsReady()` antes do primeiro quadro: o MP4 nunca sai com a fonte
// de reserva.

import { FONTS, type FontDef } from '../core/fonts';

type Loader = () => Promise<{ default: string }>;

/** Um arquivo por fonte, peso e pedaço do alfabeto (latin tem os acentos do português; latin-ext, os raros). */
const FILES: Record<string, Loader> = {
  'Inter|400|latin': () => import('@fontsource/inter/files/inter-latin-400-normal.woff?base64'),
  'Inter|400|latin-ext': () => import('@fontsource/inter/files/inter-latin-ext-400-normal.woff?base64'),
  'Inter|600|latin': () => import('@fontsource/inter/files/inter-latin-600-normal.woff?base64'),
  'Inter|600|latin-ext': () => import('@fontsource/inter/files/inter-latin-ext-600-normal.woff?base64'),
  'Inter|700|latin': () => import('@fontsource/inter/files/inter-latin-700-normal.woff?base64'),
  'Inter|700|latin-ext': () => import('@fontsource/inter/files/inter-latin-ext-700-normal.woff?base64'),
  'Inter|800|latin': () => import('@fontsource/inter/files/inter-latin-800-normal.woff?base64'),
  'Inter|800|latin-ext': () => import('@fontsource/inter/files/inter-latin-ext-800-normal.woff?base64'),
  'Inter|900|latin': () => import('@fontsource/inter/files/inter-latin-900-normal.woff?base64'),
  'Inter|900|latin-ext': () => import('@fontsource/inter/files/inter-latin-ext-900-normal.woff?base64'),
  'Montserrat|400|latin': () => import('@fontsource/montserrat/files/montserrat-latin-400-normal.woff?base64'),
  'Montserrat|400|latin-ext': () => import('@fontsource/montserrat/files/montserrat-latin-ext-400-normal.woff?base64'),
  'Montserrat|600|latin': () => import('@fontsource/montserrat/files/montserrat-latin-600-normal.woff?base64'),
  'Montserrat|600|latin-ext': () => import('@fontsource/montserrat/files/montserrat-latin-ext-600-normal.woff?base64'),
  'Montserrat|700|latin': () => import('@fontsource/montserrat/files/montserrat-latin-700-normal.woff?base64'),
  'Montserrat|700|latin-ext': () => import('@fontsource/montserrat/files/montserrat-latin-ext-700-normal.woff?base64'),
  'Montserrat|800|latin': () => import('@fontsource/montserrat/files/montserrat-latin-800-normal.woff?base64'),
  'Montserrat|800|latin-ext': () => import('@fontsource/montserrat/files/montserrat-latin-ext-800-normal.woff?base64'),
  'Montserrat|900|latin': () => import('@fontsource/montserrat/files/montserrat-latin-900-normal.woff?base64'),
  'Montserrat|900|latin-ext': () => import('@fontsource/montserrat/files/montserrat-latin-ext-900-normal.woff?base64'),
  'Poppins|400|latin': () => import('@fontsource/poppins/files/poppins-latin-400-normal.woff?base64'),
  'Poppins|400|latin-ext': () => import('@fontsource/poppins/files/poppins-latin-ext-400-normal.woff?base64'),
  'Poppins|600|latin': () => import('@fontsource/poppins/files/poppins-latin-600-normal.woff?base64'),
  'Poppins|600|latin-ext': () => import('@fontsource/poppins/files/poppins-latin-ext-600-normal.woff?base64'),
  'Poppins|700|latin': () => import('@fontsource/poppins/files/poppins-latin-700-normal.woff?base64'),
  'Poppins|700|latin-ext': () => import('@fontsource/poppins/files/poppins-latin-ext-700-normal.woff?base64'),
  'Poppins|800|latin': () => import('@fontsource/poppins/files/poppins-latin-800-normal.woff?base64'),
  'Poppins|800|latin-ext': () => import('@fontsource/poppins/files/poppins-latin-ext-800-normal.woff?base64'),
  'Bebas Neue|400|latin': () => import('@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff?base64'),
  'Bebas Neue|400|latin-ext': () => import('@fontsource/bebas-neue/files/bebas-neue-latin-ext-400-normal.woff?base64'),
  'Anton|400|latin': () => import('@fontsource/anton/files/anton-latin-400-normal.woff?base64'),
  'Anton|400|latin-ext': () => import('@fontsource/anton/files/anton-latin-ext-400-normal.woff?base64'),
  'Oswald|400|latin': () => import('@fontsource/oswald/files/oswald-latin-400-normal.woff?base64'),
  'Oswald|400|latin-ext': () => import('@fontsource/oswald/files/oswald-latin-ext-400-normal.woff?base64'),
  'Oswald|600|latin': () => import('@fontsource/oswald/files/oswald-latin-600-normal.woff?base64'),
  'Oswald|600|latin-ext': () => import('@fontsource/oswald/files/oswald-latin-ext-600-normal.woff?base64'),
  'Oswald|700|latin': () => import('@fontsource/oswald/files/oswald-latin-700-normal.woff?base64'),
  'Oswald|700|latin-ext': () => import('@fontsource/oswald/files/oswald-latin-ext-700-normal.woff?base64'),
  'Archivo Black|400|latin': () => import('@fontsource/archivo-black/files/archivo-black-latin-400-normal.woff?base64'),
  'Archivo Black|400|latin-ext': () => import('@fontsource/archivo-black/files/archivo-black-latin-ext-400-normal.woff?base64'),
  'Playfair Display|400|latin': () => import('@fontsource/playfair-display/files/playfair-display-latin-400-normal.woff?base64'),
  'Playfair Display|400|latin-ext': () => import('@fontsource/playfair-display/files/playfair-display-latin-ext-400-normal.woff?base64'),
  'Playfair Display|700|latin': () => import('@fontsource/playfair-display/files/playfair-display-latin-700-normal.woff?base64'),
  'Playfair Display|700|latin-ext': () => import('@fontsource/playfair-display/files/playfair-display-latin-ext-700-normal.woff?base64'),
  'Playfair Display|900|latin': () => import('@fontsource/playfair-display/files/playfair-display-latin-900-normal.woff?base64'),
  'Playfair Display|900|latin-ext': () => import('@fontsource/playfair-display/files/playfair-display-latin-ext-900-normal.woff?base64'),
  'Pacifico|400|latin': () => import('@fontsource/pacifico/files/pacifico-latin-400-normal.woff?base64'),
  'Pacifico|400|latin-ext': () => import('@fontsource/pacifico/files/pacifico-latin-ext-400-normal.woff?base64'),
  'Permanent Marker|400|latin': () => import('@fontsource/permanent-marker/files/permanent-marker-latin-400-normal.woff?base64'),
  'Roboto Mono|400|latin': () => import('@fontsource/roboto-mono/files/roboto-mono-latin-400-normal.woff?base64'),
  'Roboto Mono|400|latin-ext': () => import('@fontsource/roboto-mono/files/roboto-mono-latin-ext-400-normal.woff?base64'),
  'Roboto Mono|700|latin': () => import('@fontsource/roboto-mono/files/roboto-mono-latin-700-normal.woff?base64'),
  'Roboto Mono|700|latin-ext': () => import('@fontsource/roboto-mono/files/roboto-mono-latin-ext-700-normal.woff?base64'),
};

/** Letras de cada pedaço (as mesmas do CSS do @fontsource): o navegador só usa cada arquivo para as dele. */
const RANGES: Record<string, string> = {
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext':
    'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
};

const bytes = new Map<string, ArrayBuffer>();
let ready: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function decode(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

async function loadOne(key: string, load: Loader): Promise<void> {
  const [family, weight, subset] = key.split('|');
  try {
    const buf = decode((await load()).default);
    bytes.set(key, buf);
    if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;
    // O FontFace fica com uma cópia (os bytes originais vão para o texto 3D).
    const face = new FontFace(family, buf.slice(0), { weight, style: 'normal', unicodeRange: RANGES[subset] });
    await face.load();
    document.fonts.add(face);
  } catch (e) {
    console.warn(`Fonte ${family} ${weight} (${subset}) indisponível:`, e);
  }
}

/** Começa a carregar todas as fontes (uma vez). Resolve quando todas estão prontas (as que falharem ficam na reserva). */
export function loadFonts(): Promise<void> {
  ready ??= Promise.all(Object.entries(FILES).map(([key, load]) => loadOne(key, load))).then(() => {
    version++;
    for (const fn of listeners) fn();
  });
  return ready;
}

/** Espera as fontes (começa a carregar, se ainda não começou). */
export const fontsReady = (): Promise<void> => loadFonts();

/** Muda quando as fontes terminam de carregar: quem guarda imagens de texto (a placa, o 3D) refaz as feitas antes. */
export const fontsVersion = (): number => version;

/** Avisa quando as fontes ficam prontas (a prévia parada redesenha). */
export function onFontsLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Os bytes (.woff) de uma fonte embutida, no peso exato e no pedaço do alfabeto. undefined: ainda não carregou. */
export function fontBytes(family: string, weight: number, subset: 'latin' | 'latin-ext'): ArrayBuffer | undefined {
  return bytes.get(`${family}|${weight}|${subset}`);
}

/** As fontes da lista na ordem do seletor (para a interface). */
export const fontList = (): FontDef[] => FONTS;
