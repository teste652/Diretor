// Contornos das letras do texto 3D, na mesma fonte embutida do título (src/core/fonts.ts, licença SIL Open Font
// License 1.1): o texto 3D sai igual em qualquer computador, com os acentos do português, sem depender das fontes
// instaladas. O contorno de cada letra vira formas do three.js (com os furos do "o", do "a"...), que o
// ExtrudeGeometry transforma em volume. Uma fonte do sistema (projeto antigo) ou ainda não carregada usa a Inter
// ExtraBold, que vem dentro do código.
import { parse, type Font, type Glyph, type PathCommand } from 'opentype.js';
import { Path, Shape, Vector2 } from 'three';
import interWoff from '@fontsource/inter/files/inter-latin-800-normal.woff?base64';
import { fontDef, fontWeight } from '../core/fonts';
import { fontBytes, fontsVersion } from './fonts';

let fallback: Font | null | undefined;
const parsed = new Map<string, Font | null>();

/** A fonte de reserva do texto 3D (Inter ExtraBold; lida na primeira vez, sem esperar: ela já está no código). */
function fallbackFont(): Font | null {
  if (fallback !== undefined) return fallback;
  try {
    const bin = atob(interWoff);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    fallback = parse(buf.buffer);
  } catch (e) {
    console.warn('Fonte do texto 3D indisponível:', e);
    fallback = null;
  }
  return fallback;
}

function parsedFont(family: string, weight: number, subset: 'latin' | 'latin-ext'): Font | null {
  const key = `${family}|${weight}|${subset}`;
  if (parsed.has(key)) return parsed.get(key)!;
  const buf = fontBytes(family, weight, subset);
  if (!buf) return null; // ainda carregando: não guarda a falta
  let f: Font | null = null;
  try {
    f = parse(buf);
  } catch (e) {
    console.warn(`Fonte ${key} do texto 3D ilegível:`, e);
  }
  parsed.set(key, f);
  return f;
}

/**
 * As fontes do texto 3D para uma família e peso: a embutida (o pedaço latin e, depois, o latin-ext) ou, sem ela, a
 * Inter ExtraBold de reserva. Vazio: nem a reserva deu para ler.
 */
export function fonts3d(family = 'Inter', weight = 800): Font[] {
  const d = fontDef(family);
  if (d) {
    const w = fontWeight(d.family, weight);
    const list = [parsedFont(d.family, w, 'latin'), d.latinOnly ? null : parsedFont(d.family, w, 'latin-ext')].filter((f): f is Font => !!f);
    if (list.length) return list;
  }
  const f = fallbackFont();
  return f ? [f] : [];
}

/** A fonte de reserva do texto 3D (compatibilidade). */
export function font3d(): Font | null {
  return fallbackFont();
}

type Pt = [number, number];

/** Os contornos de um caminho (cada "M" começa um), com as curvas em pontos e os pontos de controle. */
function contours(cmds: PathCommand[]): { path: Path; pts: Pt[] }[] {
  const out: { path: Path; pts: Pt[] }[] = [];
  let cur: { path: Path; pts: Pt[] } | null = null;
  // y do opentype desce; no three.js sobe.
  for (const c of cmds) {
    if (c.type === 'M') {
      cur = { path: new Path(), pts: [] };
      out.push(cur);
      cur.path.moveTo(c.x!, -c.y!);
      cur.pts.push([c.x!, -c.y!]);
    } else if (!cur) continue;
    else if (c.type === 'L') {
      cur.path.lineTo(c.x!, -c.y!);
      cur.pts.push([c.x!, -c.y!]);
    } else if (c.type === 'Q') {
      cur.path.quadraticCurveTo(c.x1!, -c.y1!, c.x!, -c.y!);
      cur.pts.push([c.x1!, -c.y1!], [c.x!, -c.y!]);
    } else if (c.type === 'C') {
      cur.path.bezierCurveTo(c.x1!, -c.y1!, c.x2!, -c.y2!, c.x!, -c.y!);
      cur.pts.push([c.x1!, -c.y1!], [c.x2!, -c.y2!], [c.x!, -c.y!]);
    } else if (c.type === 'Z') cur = null;
  }
  return out.filter((c) => c.pts.length >= 3);
}

function area(pts: Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] - pts[i][0]) * (pts[j][1] + pts[i][1]);
  return a / 2;
}

function inside(pts: Pt[], x: number, y: number): boolean {
  let r = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
}

/**
 * As formas de uma letra. O contorno maior diz o sentido dos de fora (cada fonte usa um); os do sentido contrário são
 * furos e vão para o contorno de fora que os contém.
 */
function glyphShapes(cmds: PathCommand[]): Shape[] {
  const cs = contours(cmds).map((c) => ({ ...c, a: area(c.pts) }));
  if (!cs.length) return [];
  const big = cs.reduce((m, c) => (Math.abs(c.a) > Math.abs(m.a) ? c : m));
  const outerSign = Math.sign(big.a) || 1;
  const outers = cs.filter((c) => Math.sign(c.a) === outerSign);
  const holes = cs.filter((c) => Math.sign(c.a) !== outerSign);
  const shapes = outers.map((o) => {
    const s = new Shape();
    s.curves = o.path.curves;
    s.currentPoint = o.path.currentPoint;
    return { s, o };
  });
  for (const h of holes) {
    const [x, y] = h.pts[0];
    // O menor contorno de fora que contém o furo (o "o" dentro de outro "o" fica no certo).
    const host = shapes.filter(({ o }) => inside(o.pts, x, y)).sort((a, b) => Math.abs(a.o.a) - Math.abs(b.o.a))[0];
    if (host) host.s.holes.push(h.path);
  }
  return shapes.map((x) => x.s);
}

export interface TextShapes {
  shapes: Shape[];
  /** Largura de cada linha (px). */
  widths: number[];
}

const cache = new Map<string, TextShapes>();

/** A letra na primeira fonte da lista que a tem. null: nenhuma tem. */
function glyphOf(fonts: Font[], ch: string): { f: Font; g: Glyph } | null {
  for (const f of fonts) {
    const g = f.charToGlyph(ch);
    if (g.index) return { f, g };
  }
  return null;
}

/**
 * As formas de um texto de várias linhas, centrado na origem: cada linha alinhada como na tela Editar (esquerda, meio
 * ou direita) e na altura dela, com o meio do bloco em (0, 0), na fonte do título (`family`, `weight`).
 */
export function textShapes(lines: string[], fontSize: number, lineHeight: number, align: 'left' | 'center' | 'right', family = 'Inter', weight = 800): TextShapes | null {
  const fonts = fonts3d(family, weight);
  if (!fonts.length) return null;
  const key = JSON.stringify([lines, fontSize, lineHeight, align, family, weight, fontsVersion()]);
  const hit = cache.get(key);
  if (hit) return hit;
  // Uma letra que a fonte embutida não tem (emoji, outros alfabetos): sem volume, o texto fica plano na fonte da tela.
  if (lines.some((line) => [...line].some((ch) => !/\s/.test(ch) && !glyphOf(fonts, ch)))) return null;
  const main = fonts[0];
  // Altura do meio das letras acima da linha de base (o "middle" do canvas 2D).
  const mid = ((main.ascender + main.descender) / 2) * (fontSize / main.unitsPerEm);
  const glyphRows = lines.map((line) => {
    const gs = [...line].map((ch) => glyphOf(fonts, ch));
    let x = 0;
    const placed: { g: Glyph; x: number }[] = [];
    gs.forEach((fg, i) => {
      if (!fg) return;
      const k = fontSize / fg.f.unitsPerEm;
      placed.push({ g: fg.g, x });
      x += (fg.g.advanceWidth ?? 0) * k;
      const next = gs[i + 1];
      if (next && next.f === fg.f) x += fg.f.getKerningValue(fg.g, next.g) * k;
    });
    return { placed, width: x };
  });
  const block = Math.max(1, ...glyphRows.map((r) => r.width));
  const height = lineHeight * lines.length;
  const shapes: Shape[] = [];
  glyphRows.forEach((row, i) => {
    const x0 = align === 'left' ? -block / 2 : align === 'right' ? block / 2 - row.width : -row.width / 2;
    const centerY = height / 2 - lineHeight * (i + 0.5);
    const baseY = centerY - mid;
    for (const { g, x } of row.placed) {
      // getPath com a base em y = 0 (descendo); o contorno vem com y para cima e anda para o lugar da letra.
      for (const s of glyphShapes(g.getPath(0, 0, fontSize).commands)) {
        const moved = new Shape();
        moved.curves = s.curves.map((c) => {
          const cc = c.clone();
          shiftCurve(cc, x0 + x, baseY);
          return cc;
        });
        moved.holes = s.holes.map((h) => {
          const hh = new Path();
          hh.curves = h.curves.map((c) => {
            const cc = c.clone();
            shiftCurve(cc, x0 + x, baseY);
            return cc;
          });
          return hh;
        });
        shapes.push(moved);
      }
    }
  });
  const out = { shapes, widths: glyphRows.map((r) => r.width) };
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}

/** Anda com os pontos de uma curva (reta, curva quadrática ou cúbica) do three.js. */
function shiftCurve(c: object, dx: number, dy: number): void {
  for (const k of ['v0', 'v1', 'v2', 'v3'] as const) {
    const v = (c as Record<string, unknown>)[k];
    if (v instanceof Vector2) v.set(v.x + dx, v.y + dy);
  }
}
