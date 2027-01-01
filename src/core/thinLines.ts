// Linhas finas em vídeo em pé: o Instagram, o TikTok e o Shorts comprimem o vídeo de novo, e o quadriculado (ou uma
// linha) com menos de 3 px sai serrilhado, pior ainda quando anda ou tem zoom. Aqui ficam a espessura mínima, o que
// nasce já com ela (os fundos prontos e o que a IA cria) e quais linhas do projeto estão abaixo dela.
// Medido com o grid do vídeo do João Cury comprimido em x264: 1,5 px com zoom perde 78% do desenho em 1080p; 3 px
// com zoom, 50%; 3 px parado, 32%.

import { groupOf, outerOf } from './attach';
import { isReels43 } from './exportSettings';
import { type Clip, type PatternType, type Project, type ShapeClip, findClip, is3D } from './model';
import type { Op } from './operations';
import { evalClipProp } from './properties';
import { cameraAt } from './scene3d';

/** A espessura mínima (px num vídeo de 1080 de largura). */
export const THIN_LINE = 3;
/** Os quadriculados feitos de linhas (os pontos e o xadrez não serrilham assim). */
const LINED: PatternType[] = ['grid', 'lines', 'cross', 'diagonal', 'perspective'];
/** Folga: um zoom que passa um pouco abaixo do mínimo não vira aviso. */
const SLACK = 0.9;
/** Em quantos instantes a camada é olhada. */
const SAMPLES = 9;

const up1 = (n: number) => Math.ceil(n * 10 - 1e-6) / 10;

/** A espessura mínima em px do projeto; 0 quando o vídeo não sai em pé. (O curto em 4:3 encolhe para caber no Reels.) */
export function lineMin(p: Project): number {
  const { width: w, height: h } = p.settings;
  return h > w || isReels43(p) ? up1((THIN_LINE * w) / 1080) : 0;
}

/** O quadriculado que nasce agora: na espessura pedida, ou na mínima do vídeo em pé (nunca mais que meia casa). */
export function bornWidth(p: Project, type: PatternType, width: number, size: number): number {
  return LINED.includes(type) ? Math.max(width, Math.min(lineMin(p), size / 2)) : width;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Uma linha que é só traço. O contorno de um cartão preenchido não conta. */
const lineOnly = (sh: Record<string, unknown>) => (sh.points !== undefined ? sh.hollow !== false : sh.hollow === true);

/**
 * As operações da IA com as linhas que ela cria já na espessura mínima. Mudar depois a espessura de uma linha que
 * existe vale como veio: é assim que uma linha fina pedida pela pessoa entra.
 */
export function thickenNew(p: Project, ops: Op[]): { ops: Op[]; raised: number } {
  const min = lineMin(p);
  let raised = 0;
  if (!min || !Array.isArray(ops)) return { ops, raised };
  const fix = (shape: unknown, line: boolean): unknown => {
    if (!isObj(shape)) return shape;
    const out = { ...shape };
    const pt = shape.pattern;
    if (isObj(pt) && LINED.includes(pt.type as PatternType) && (pt.width === undefined || typeof pt.width === 'number')) {
      const old = (pt.width as number | undefined) ?? 2;
      const width = bornWidth(p, pt.type as PatternType, old, typeof pt.size === 'number' ? pt.size : 80);
      if (width > old) (out.pattern = { ...pt, width }), raised++;
    }
    if (line && lineOnly(shape) && typeof shape.strokeWidth === 'number' && shape.strokeWidth > 0 && shape.strokeWidth < min) (out.strokeWidth = min), raised++;
    return out;
  };
  const next = ops.map((o) => {
    const op = o as unknown as Record<string, unknown>;
    if (!isObj(op)) return o;
    if (op.op === 'addClip' && isObj(op.clip) && op.clip.kind === 'shape') return { ...op, clip: { ...op.clip, shape: fix(op.clip.shape, true) } } as unknown as Op;
    if (op.op === 'updateClip' && isObj(op.set) && isObj(op.set.shape)) {
      const c = findClip(p, String(op.clipId));
      // Pôr um quadriculado numa forma que não tinha também é criar.
      if (c?.kind === 'shape' && !c.shape.pattern) return { ...op, set: { ...op.set, shape: fix(op.set.shape, false) } } as unknown as Op;
    }
    return o;
  });
  return raised ? { ops: next, raised } : { ops, raised };
}

/** Os parâmetros de uma ferramenta da IA (`steps[].ops` ou `ops`) com as linhas novas engrossadas. */
export function thickenParams<T>(p: Project, params: T): { params: T; raised: number } {
  if (!isObj(params)) return { params, raised: 0 };
  let raised = 0;
  const fix = (ops: unknown) => {
    const r = thickenNew(p, ops as Op[]);
    raised += r.raised;
    return r.ops;
  };
  const out: Record<string, unknown> = { ...params };
  if (Array.isArray(params.ops)) out.ops = fix(params.ops);
  if (Array.isArray(params.steps)) out.steps = params.steps.map((s) => (isObj(s) && Array.isArray(s.ops) ? { ...s, ops: fix(s.ops) } : s));
  return raised ? { params: out as T, raised } : { params, raised };
}

export interface ThinLine {
  clipId: string;
  /** Anda, gira ou tem zoom em boa parte do tempo: serrilha mais. */
  moving: boolean;
  /** A espessura que resolve (px da forma): a mínima, ou mais quando a camada está encolhida. */
  to: number;
  what: 'pattern' | 'stroke';
}

/** A linha fina de uma forma (null: não tem, ou o vídeo não é em pé). */
export function thinLine(p: Project, c: Clip): ThinLine | null {
  const min = lineMin(p);
  if (!min || c.kind !== 'shape' || c.group || c.wave || c.shape.glass) return null;
  const sh = c.shape;
  const pt = sh.pattern && LINED.includes(sh.pattern.type) ? sh.pattern : null;
  // As divisas de um mapa e os ícones de uma conversa são finos de propósito.
  const drawn = !pt && !!sh.stroke && !!sh.strokeWidth && lineOnly(sh as unknown as Record<string, unknown>) && !c.props.shapeStroke?.keyframes.length && !inDrawing(p, c);
  if (!pt && !drawn) return null;
  const width = pt ? pt.width : sh.strokeWidth!;
  const cap = pt ? pt.size / 2 : 200;
  const at = Array.from({ length: SAMPLES }, (_, i) => c.start + (c.duration * (i + 0.5)) / SAMPLES);
  // O tamanho do meio do caminho: uma entrada que cresce do zero não conta.
  const scales = at.map((t) => Math.abs(evalClipProp(c, 'scale', t) * (outerOf(p, c, t)?.sim.k ?? 1))).sort((a, b) => a - b);
  const scale = Math.max(0.01, scales[(SAMPLES - 1) / 2]);
  const to = Math.min(cap, Math.max(min, up1(min / scale)));
  if (width >= to || width * scale >= min * SLACK) return null;
  const looks = at.map((t) => placeKey(p, c, t));
  const steps = looks.filter((k, i) => i > 0 && k !== looks[i - 1]).length;
  return { clipId: c.id, moving: !!(pt?.moveX || pt?.moveY) || steps >= (SAMPLES - 1) / 3, to, what: pt ? 'pattern' : 'stroke' };
}

const PLACE = ['x', 'y', 'z', 'scale', 'rotX', 'rotY', 'rotZ'];
/** Onde a camada está na tela no instante (com os grupos, o vídeo em que está presa e a câmera), para saber se ela anda. */
function placeKey(p: Project, c: ShapeClip, t: number): string {
  const out: unknown[] = [];
  const seen = new Set<string>();
  for (let x: ShapeClip | undefined = c; x && !seen.has(x.id); x = groupOf(p, x)) {
    seen.add(x.id);
    for (const k of PLACE) out.push(x.props[k] ? evalClipProp(x, k, t) : 0);
  }
  out.push(outerOf(p, c, t)?.sim);
  if (is3D(c as Clip)) {
    const cam = cameraAt(p, t);
    out.push(cam.world, cam.focal);
  }
  return JSON.stringify(out, (_, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v));
}

function inDrawing(p: Project, c: ShapeClip): boolean {
  const seen = new Set<string>();
  for (let g = groupOf(p, c); g && !seen.has(g.id); g = groupOf(p, g)) {
    seen.add(g.id);
    if (g.group?.map || g.group?.chat) return true;
  }
  return false;
}

/** Todas as linhas finas do projeto. */
export const thinLines = (p: Project): ThinLine[] => (lineMin(p) ? p.clips.flatMap((c) => thinLine(p, c) ?? []) : []);

/** Engrossar: só a espessura muda. */
export const thickenOps = (lines: ThinLine[]): Op[] =>
  lines.map((l) => ({ op: 'updateClip', clipId: l.clipId, set: { shape: l.what === 'pattern' ? { pattern: { width: l.to } } : { strokeWidth: l.to } } }) as Op);
