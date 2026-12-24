// Várias camadas de uma vez: alinhar, distribuir com o mesmo vão, começar ou acabar juntas e entrar uma depois da outra.
// O que se move é a animação inteira (todos os keyframes da posição), então o movimento de cada uma continua igual.

import { dragToOwn, groupMembers, settled } from './attach';
import { moveAll } from './attachOps';
import { beatsOnTimeline } from './beats';
import { type Clip, type Project, findClip, isLayer3DKind } from './model';
import type { Op } from './operations';
import { layerQuad } from './render';
import { round } from './time';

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
  /** Todas acabam junto com a que acaba por último (a duração muda). */
  sameEnd?: boolean;
  /** O instante em que o lugar é medido (s; sem: quando a última começa). */
  at?: number;
};
export const ARRANGE_KEYS = ['clipIds', 'align', 'to', 'distribute', 'gap', 'stagger', 'beats', 'sameEnd', 'at'];

interface Box {
  c: Clip;
  x: [number, number];
  y: [number, number];
}

/** A caixa de cada camada na tela (px do projeto, a partir do meio do quadro). */
function boxesOf(p: Project, clips: Clip[], at: number): Box[] {
  return clips.flatMap((c) => {
    const t = Math.min(c.start + c.duration - 1e-3, Math.max(c.start, at));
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
    const own = dragToOwn(p, c, Math.min(c.start + c.duration - 1e-3, Math.max(c.start, at)), dx, dy);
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
  const num = (k: string, a: number, b: number) => {
    const v = o[k];
    if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < a || v > b)) out.push(`${k} vai de ${a} a ${b}.`);
  };
  num('gap', -4000, 4000);
  num('stagger', 0, 60);
  num('beats', 1, 32);
  if (o.beats !== undefined && o.stagger !== undefined) out.push('Use stagger ou beats, não os dois.');
  if (typeof o.beats === 'number' && !out.length) {
    if (!Number.isInteger(o.beats)) out.push('beats: de quantas em quantas batidas (número inteiro).');
    else if (!beatStarts(p, ids.map((id) => findClip(p, id as string)!), o.beats)) out.push(beatsOnTimeline(p).length ? 'Faltam batidas da música para todas estas camadas a partir daqui.' : 'Nenhuma música com batidas marcadas na linha do tempo (clique em Achar batidas na música, ou use find_beats).');
  }
  num('at', 0, 36_000);
  if (['align', 'distribute', 'stagger', 'beats', 'sameEnd'].every((k) => o[k] === undefined)) out.push('Diga o que arrumar: align, distribute, stagger, beats ou sameEnd.');
  if (ids.length < 2 && (o.distribute || o.stagger !== undefined || o.beats !== undefined || (o.align && o.to !== 'frame'))) out.push('Escolha duas camadas ou mais (uma só se alinha com to "frame").');
  return out;
}
