// Várias camadas de uma vez: alinhar, distribuir com o mesmo vão, começar ou acabar juntas e entrar uma depois da outra.
// O que se move é a animação inteira (todos os keyframes da posição), então o movimento de cada uma continua igual.

import { dragToOwn, groupMembers, isGroup, settled } from './attach';
import { moveAll } from './attachOps';
import { beatsOnTimeline, wordsOnTimeline } from './beats';
import { LEVEL_MAX, canHaveLevel } from './layerExtras';
import { hasLook, lookNow } from './look';
import { type Clip, type Layer3DFields, type Project, findClip, is3D, isLayer3DKind } from './model';
import type { Op } from './operations';
import { evalClipProp, propDef } from './properties';
import { layerQuad } from './render';
import { planeMatrix } from './scene3d';
import { LAST_IN, round } from './time';

export type AlignSide = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export const ALIGN_SIDES: AlignSide[] = ['left', 'center', 'right', 'top', 'middle', 'bottom'];

/** Os campos da operação arrange (um `type`, para caber no tipo Op). */
export type ArrangeSpec = {
  clipIds: string[];
  /** Encosta todas neste lado (ou meio) da caixa em volta delas; com `to: "frame"`, do quadro. */
  align?: AlignSide;
  to?: 'selection' | 'frame';
  /** O mesmo vão entre uma e outra, para o lado (x) ou para baixo (y); a primeira e a última ficam. `gap`: o vão em px. */
  distribute?: 'x' | 'y';
  gap?: number;
  /** Cada uma começa este tanto (s) depois da anterior, na ordem de clipIds; a primeira fica. 0 = todas juntas. */
  stagger?: number;
  /** Uma em cada batida da música marcada (a cada `beats` batidas), a partir da batida mais perto do começo da primeira. */
  beats?: number;
  /** Cada uma no começo de palavra mais perto dela, até esta distância (s); as outras ficam onde estão. */
  words?: number;
  /** Com `words`: quanto a camada entra antes da voz (s). */
  lead?: number;
  /** Todas acabam junto com a que acaba por último (a duração muda). */
  sameEnd?: boolean;
  /**
   * O mesmo número em todas: soma `by` ou põe `to` (com keyframes, a animação inteira anda até valer `to` no instante
   * `at`). `prop`: uma propriedade ou "level" (Na frente). Quem não tem a propriedade fica como está.
   */
  value?: { prop: string; by?: number; to?: number };
  /** O instante em que o lugar é medido (s; sem: quando a última começa). */
  at?: number;
};
export const ARRANGE_KEYS = ['clipIds', 'align', 'to', 'distribute', 'gap', 'stagger', 'beats', 'words', 'lead', 'sameEnd', 'value', 'at'];

/** O que dá para mudar em várias camadas de uma vez, na ordem da lista da tela. */
export const VALUE_PROPS = [
  'x', 'y', 'z', 'scale', 'stretchX', 'stretchY', 'rotZ', 'rotX', 'rotY', 'opacity', 'level',
  'shapeWidth', 'shapeHeight', 'shapeRadius', 'shapeStroke', 'shapeBlur', 'lineBend', 'letterSpacing', 'wordSpacing', 'textStroke', 'layerBlur', 'shadowPower', 'shadowBlur',
];
/** A camada tem esta propriedade (e a parte do visual dela está ligada)? */
export function hasValue(c: Clip, prop: string): boolean {
  if (prop === 'level') return canHaveLevel(c.kind) && !(c as { behind?: boolean }).behind;
  const d = propDef(prop);
  if (!d || d.rgb || !d.kinds.includes(c.kind)) return false;
  if (d.look) return !isGroup(c) && hasLook(c, prop);
  if (prop === 'z' || prop === 'rotX' || prop === 'rotY') return is3D(c);
  return !(isGroup(c) && !is3D(c) && prop.startsWith('stretch'));
}
/** O valor da camada no instante. */
export function valueNow(c: Clip, prop: string, t: number): number {
  if (prop === 'level') return (c as Layer3DFields).level ?? 0;
  return (propDef(prop)?.look ? lookNow(c, prop, t) : evalClipProp(c, prop, t)) ?? 0;
}

interface Box {
  c: Clip;
  x: [number, number];
  y: [number, number];
}

/** A caixa de cada camada na tela (px do projeto, a partir do meio do quadro). */
function boxesOf(p: Project, clips: Clip[], at: number): Box[] {
  return clips.flatMap((c) => {
    const t = Math.min(c.start + c.duration - LAST_IN, Math.max(c.start, at));
    const s = settled(p, c, t);
    const q = layerQuad(s.p, s.c, t);
    if (!q) return [];
    const [xs, ys] = [q.map((v) => v[0]), q.map((v) => v[1])];
    return [{ c, x: [Math.min(...xs), Math.max(...xs)] as [number, number], y: [Math.min(...ys), Math.max(...ys)] as [number, number] }];
  });
}

/** O começo de cada uma: a batida mais perto da primeira e, dali, uma a cada `every`. null: faltam batidas. */
function beatStarts(p: Project, clips: Clip[], every: number): number[] | null {
  const ts = [...new Set(beatsOnTimeline(p).map((b) => b.t))];
  if (!ts.length) return null;
  let k = 0;
  for (let i = 1; i < ts.length; i++) if (Math.abs(ts[i] - clips[0].start) < Math.abs(ts[k] - clips[0].start)) k = i;
  const out = clips.map((_, i) => ts[k + i * every]);
  return out.every((t) => t !== undefined) ? out : null;
}

/** Camadas que se encostam (uma palavra depois da outra) continuam se encostando (s). */
const TOUCH = 0.02;

/** O começo novo de cada camada pela voz: o de palavra mais perto, um para cada, na ordem do tempo. */
function wordTimes(p: Project, clips: Clip[], reach: number, lead: number): Map<string, number> {
  const ts = wordsOnTimeline(p).map((b) => b.t).sort((a, b) => a - b);
  const out = new Map<string, number>();
  let last = -Infinity;
  for (const c of [...clips].sort((a, b) => a.start - b.start)) {
    let best: number | null = null;
    // Já adiantada por este mesmo pedido: conta a distância até a palavra dela, e aplicar de novo não anda nada.
    const far = (t: number) => Math.min(Math.abs(t - c.start), Math.abs(t - lead - c.start));
    for (const t of ts) if (t > last && far(t) <= reach + 1e-6 && (best === null || far(t) < far(best))) best = t;
    if (best === null) continue;
    last = best;
    out.set(c.id, round(Math.max(0, best - lead)));
  }
  return out;
}

export function arrangeOps(p: Project, o: ArrangeSpec): Op[] {
  const clips = o.clipIds.map((id) => findClip(p, id)!);
  const at = o.at ?? Math.max(...clips.map((c) => c.start));
  const ops: Op[] = [];
  const move = new Map<string, [number, number]>();
  const add = (c: Clip, axis: 'x' | 'y', by: number) => {
    const m = move.get(c.id) ?? [0, 0];
    m[axis === 'x' ? 0 : 1] += by;
    move.set(c.id, m);
  };
  const boxes = o.align || o.distribute ? boxesOf(p, clips, at) : [];
  if (o.align && boxes.length) {
    const axis = o.align === 'left' || o.align === 'center' || o.align === 'right' ? 'x' : 'y';
    const half = (axis === 'x' ? p.settings.width : p.settings.height) / 2;
    const [a, b] = o.to === 'frame' ? [-half, half] : [Math.min(...boxes.map((v) => v[axis][0])), Math.max(...boxes.map((v) => v[axis][1]))];
    const k = o.align === 'left' || o.align === 'top' ? 0 : o.align === 'right' || o.align === 'bottom' ? 1 : 0.5;
    for (const v of boxes) add(v.c, axis, a + (b - a) * k - (v[axis][0] + (v[axis][1] - v[axis][0]) * k));
  }
  if (o.distribute && boxes.length > 1) {
    const axis = o.distribute;
    const line = [...boxes].sort((m, n) => m[axis][0] + m[axis][1] - n[axis][0] - n[axis][1]);
    const size = line.reduce((s, v) => s + v[axis][1] - v[axis][0], 0);
    const [a, b] = [line[0][axis][0], line[line.length - 1][axis][1]];
    const gap = o.gap ?? (b - a - size) / (line.length - 1);
    // Com o vão pedido, a fila cresce em volta do meio dela.
    let pos = o.gap === undefined ? a : (a + b) / 2 - (size + gap * (line.length - 1)) / 2;
    for (const v of line) {
      add(v.c, axis, pos - v[axis][0]);
      pos += v[axis][1] - v[axis][0] + gap;
    }
  }
  for (const [id, [dx, dy]] of move) {
    const c = findClip(p, id)!;
    const own = dragToOwn(p, c, Math.min(c.start + c.duration - LAST_IN, Math.max(c.start, at)), dx, dy);
    ops.push(...moveAll(c, 'x', own.x), ...moveAll(c, 'y', own.y));
  }
  const starts = new Map(clips.map((c) => [c.id, c.start]));
  const onBeat = o.beats ? beatStarts(p, clips, o.beats) : null;
  if (o.stagger !== undefined || onBeat)
    clips.forEach((c, i) => {
      const start = onBeat ? onBeat[i] : round(Math.max(0, clips[0].start + i * o.stagger!));
      starts.set(c.id, start);
      if (Math.abs(start - c.start) > 1e-6) ops.push({ op: 'updateClip', clipId: c.id, set: { start } });
    });
  if (o.words !== undefined) {
    const to = wordTimes(p, clips, o.words, o.lead ?? 0);
    const inTime = [...clips].sort((a, b) => a.start - b.start);
    inTime.forEach((c, i) => {
      const next = inTime[i + 1];
      const start = to.get(c.id) ?? c.start;
      starts.set(c.id, start);
      const meets = next && Math.abs(next.start - c.start - c.duration) <= TOUCH;
      const duration = meets ? round((to.get(next.id) ?? next.start) - start) : c.duration;
      const set = { ...(Math.abs(start - c.start) > 1e-6 ? { start } : {}), ...(duration >= 0.05 && Math.abs(duration - c.duration) > 1e-6 ? { duration } : {}) };
      if (Object.keys(set).length) ops.push({ op: 'updateClip', clipId: c.id, set });
    });
  }
  if (o.value) {
    const { prop, by, to } = o.value;
    for (const c of clips) {
      if (!hasValue(c, prop)) continue;
      const d = by ?? to! - valueNow(c, prop, Math.min(c.start + c.duration - LAST_IN, Math.max(c.start, at)));
      if (prop !== 'level') ops.push(...moveAll(c, prop, d));
      else if (Math.round(d)) ops.push({ op: 'updateClip', clipId: c.id, set: { level: Math.min(LEVEL_MAX, Math.max(0, valueNow(c, prop, at) + Math.round(d))) } });
    }
  }
  if (o.sameEnd) {
    const end = Math.max(...clips.map((c) => starts.get(c.id)! + c.duration));
    for (const c of clips) {
      const duration = round(end - starts.get(c.id)!);
      if (Math.abs(duration - c.duration) < 1e-6) continue;
      // Um grupo estica com as camadas de dentro que iam até o fim dele.
      for (const m of [c, ...groupMembers(p, c.id).filter((x) => Math.abs(x.start + x.duration - c.start - c.duration) < 1e-3)]) ops.push({ op: 'updateClip', clipId: m.id, set: { duration: round(m.duration + duration - c.duration) } });
    }
  }
  return ops;
}

export function arrangeErrors(p: Project, o: Record<string, unknown>): string[] {
  const out: string[] = [];
  const ids = o.clipIds;
  if (!Array.isArray(ids) || ids.length < 1 || new Set(ids).size !== ids.length) return ['clipIds: a lista das camadas (sem repetir).'];
  const groups = new Set<string>();
  for (const id of ids) {
    const c = typeof id === 'string' ? findClip(p, id) : undefined;
    if (!c || !isLayer3DKind(c.kind)) out.push(`"${String(id)}" não é uma camada de imagem do projeto.`);
    else for (const m of groupMembers(p, c.id)) groups.add(m.id);
  }
  for (const id of ids) if (groups.has(id as string)) out.push(`"${String(id)}" já está dentro de um grupo da lista.`);
  if (o.align !== undefined && !ALIGN_SIDES.includes(o.align as AlignSide)) out.push(`align: ${ALIGN_SIDES.join(', ')}.`);
  if (o.to !== undefined && o.to !== 'selection' && o.to !== 'frame') out.push('to: selection ou frame.');
  if (o.distribute !== undefined && o.distribute !== 'x' && o.distribute !== 'y') out.push('distribute: x ou y.');
  if (o.sameEnd !== undefined && typeof o.sameEnd !== 'boolean') out.push('sameEnd deve ser true ou false.');
  if (o.value !== undefined) {
    const v = o.value as { prop?: unknown; by?: unknown; to?: unknown } | null;
    const fine = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
    if (!v || typeof v !== 'object' || typeof v.prop !== 'string' || fine(v.by) === fine(v.to)) out.push('value: {"prop","by"} (soma) ou {"prop","to"} (o mesmo valor em todas).');
    else if (!ids.some((id) => findClip(p, id as string) && hasValue(findClip(p, id as string)!, v.prop as string))) out.push(`value.prop: nenhuma das camadas tem "${v.prop}" (por exemplo ${VALUE_PROPS.join(', ')}).`);
  }
  const num = (k: string, a: number, b: number) => {
    const v = o[k];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < a || v > b)) out.push(`${k} vai de ${a} a ${b}.`);
  };
  num('gap', -4000, 4000);
  num('stagger', 0, 60);
  num('beats', 1, 32);
  if (o.beats !== undefined && o.stagger !== undefined) out.push('Use stagger ou beats, não os dois.');
  num('words', 0.02, 5);
  num('lead', 0, 2);
  if (o.words !== undefined && (o.stagger !== undefined || o.beats !== undefined)) out.push('Use words, stagger ou beats, um só.');
  if (o.lead !== undefined && o.words === undefined) out.push('lead vale com words (quanto a camada entra antes da voz).');
  if (typeof o.words === 'number' && !out.length && !wordTimes(p, ids.map((id) => findClip(p, id as string)!), o.words, typeof o.lead === 'number' ? o.lead : 0).size)
    out.push(wordsOnTimeline(p).length ? 'Nenhuma palavra começa perto destas camadas: aumente words (s) ou ponha as camadas mais perto da voz.' : 'O começo das palavras ainda não foi marcado: ache antes (find_beats com words: true).');
  if (typeof o.beats === 'number' && !out.length) {
    if (!Number.isInteger(o.beats)) out.push('beats: de quantas em quantas batidas (número inteiro).');
    else if (!beatStarts(p, ids.map((id) => findClip(p, id as string)!), o.beats)) out.push(beatsOnTimeline(p).length ? 'Faltam batidas da música para todas estas camadas a partir daqui.' : 'Nenhuma música com batidas marcadas na linha do tempo (clique em Achar batidas na música, ou use find_beats).');
  }
  num('at', 0, 36_000);
  if (['align', 'distribute', 'stagger', 'beats', 'words', 'sameEnd', 'value'].every((k) => o[k] === undefined)) out.push('Diga o que arrumar: align, distribute, stagger, beats, words, sameEnd ou value.');
  if (ids.length < 2 && (o.distribute || o.stagger !== undefined || o.beats !== undefined || (o.align && o.to !== 'frame'))) out.push('Escolha duas camadas ou mais (uma só se alinha com to "frame").');
  return out;
}

/**
 * De `p` para `next` (trocar o ponto preso), quanto a posição anda para a camada continuar onde estava na tela no
 * instante `t`: a animação inteira vai junto.
 */
export function stayPut(p: Project, next: Project, clipId: string, t: number): Op[] {
  const mid = (q: Project): [number, number] | null => {
    const s = settled(q, findClip(q, clipId)!, t);
    if (is3D(s.c)) {
      const m = planeMatrix(s.p, s.c, t);
      return [m[12], -m[13]];
    }
    const box = layerQuad(s.p, s.c, t);
    return box && [(box[0][0] + box[2][0]) / 2, (box[0][1] + box[2][1]) / 2];
  };
  const [a, b] = [mid(p), mid(next)];
  if (!a || !b) return [];
  const c = findClip(p, clipId)!;
  const own = is3D(c) ? { x: a[0] - b[0], y: a[1] - b[1] } : dragToOwn(p, c, t, a[0] - b[0], a[1] - b[1]);
  return [...moveAll(c, 'x', own.x), ...moveAll(c, 'y', own.y)];
}
