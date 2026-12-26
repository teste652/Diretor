// Das marcas de cada vídeo (segundos do arquivo) para a linha do tempo: onde fica
// cada respiração e cada pausa no projeto e qual trecho sai se ela for cortada. O
// corte deixa um fiozinho de silêncio do lado da fala (o fim da palavra e o começo
// da próxima nunca são cortados) e cai na grade dos quadros; o som cruzado das
// emendas (60 ms por padrão) junta as falas sem estalo.

import type { Project, VideoClip } from '../model';
import { type Op, applyOps } from '../operations';
import { MAX_RANGES, type TimeRange, normalizeRanges } from '../ripple';
import { type OverlapSeam, overlapSeamPlan } from '../overlapSeams';
import { type AudioMark, KEEP_AFTER, KEEP_BEFORE, type MarkKind } from './breaths';
import { voiceClips } from './plan';
// As marcas vêm do som, que não segue a curva de velocidade: anda igual o tempo todo.
import { sourceEnd, toTimelineEven as toTimeline } from '../speed';

export interface BreathItem {
  /** Estável entre análises: o arquivo e o começo do vão nele. */
  id: string;
  kind: MarkKind;
  conf: number;
  clipId: string;
  /** O vão na linha do tempo (s). */
  t0: number;
  t1: number;
  /** A respiração dentro dele (linha do tempo), quando há. */
  b0?: number;
  b1?: number;
  /** O trecho que sai se cortar (linha do tempo, na grade dos quadros). */
  cut: TimeRange;
}

/** Confiança a partir da qual uma respiração já vem marcada para cortar. */
export const AUTO_CUT_CONF = 0.7;

export const markId = (path: string, m: AudioMark) => `${path}|${m.s.toFixed(3)}`;

/** Como cortar: quanto silêncio fica entre as duas falas e o menor corte que vale a pena (s). */
export interface BreathCutOptions {
  /** O silêncio que sobra entre uma fala e a outra depois do corte. Padrão: o fiozinho de sempre (0,07 s). */
  leave?: number;
  /** Corte menor que isto não é feito: tira quase nada e deixa um pulinho na imagem. Padrão: 2 quadros. */
  min?: number;
}
export const LEAVE_MIN = KEEP_AFTER + KEEP_BEFORE;
export const LEAVE_MAX = 1;

/** As marcas na linha do tempo, em ordem; só as que cabem inteiras num pedaço que soa. */
export function breathItems(p: Project, marks: Map<string, AudioMark[]>, opts: BreathCutOptions = {}): BreathItem[] {
  // O que fica vai dividido como o fiozinho de sempre: um pouco mais depois da fala que acaba.
  const leave = Math.min(LEAVE_MAX, Math.max(LEAVE_MIN, opts.leave ?? LEAVE_MIN));
  const [after, before] = [(leave * KEEP_AFTER) / LEAVE_MIN, (leave * KEEP_BEFORE) / LEAVE_MIN];
  const fps = p.settings.fps;
  const media = new Map(p.media.map((m) => [m.id, m]));
  const out: BreathItem[] = [];
  for (const c of voiceClips(p) as VideoClip[]) {
    const path = media.get(c.mediaId)?.path;
    const list = path ? marks.get(path) : undefined;
    if (!path || !list) continue;
    const tl = (s: number) => toTimeline(c, s);
    const end = sourceEnd(c);
    for (const m of list) {
      if (m.s < c.in - 1e-6 || m.e > end + 1e-6) continue;
      const a = Math.ceil((tl(m.s + after) - 1e-6) * fps) / fps;
      const b = Math.floor((tl(m.e - before) + 1e-6) * fps) / fps;
      if (b - a < Math.max(2 / fps, opts.min ?? 0) - 1e-6) continue;
      out.push({
        id: markId(path, m),
        kind: m.kind,
        conf: m.conf,
        clipId: c.id,
        t0: tl(m.s),
        t1: tl(m.e),
        ...(m.bs !== undefined && m.be !== undefined ? { b0: tl(m.bs), b1: tl(m.be) } : {}),
        cut: [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000],
      });
    }
  }
  return out.sort((x, y) => x.t0 - y.t0);
}

/** Cortar por padrão? Pausas sim; respirações com confiança alta. */
export const defaultCut = (it: BreathItem) => it.kind === 'pause' || it.conf >= AUTO_CUT_CONF;

/** Os trechos a apagar, em ordem e sem sobreposição. */
export function cutRanges(items: BreathItem[]): TimeRange[] {
  const r = items.map((i) => i.cut).sort((a, b) => a[0] - b[0]);
  const out: TimeRange[] = [];
  for (const x of r) {
    const last = out[out.length - 1];
    if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
    else out.push([x[0], x[1]]);
  }
  return out;
}

/**
 * Zigue-zague (cortar encavalado): a fala seguinte entra um pouquinho POR CIMA do fim da anterior, em linhas
 * alternadas da faixa Vídeo, e o fim da frase continua tocando por baixo dela, sumindo aos poucos: a fala nunca para
 * seco. O encavalado tem duas partes:
 * - o pedacinho antes da respiração (do corte até um pouco antes dela; numa pausa, até a próxima fala), até
 *   ZIGZAG_TAIL: a frase de antes fica com ele, por baixo da seguinte;
 * - mais ZIGZAG_PULL (os fiozinhos de silêncio dos dois lados do corte): a fala seguinte começa esse tanto antes, então
 *   o vídeo encurta um pouco mais que no corte normal e uma fala emenda na outra sem vão.
 */
export const ZIGZAG_TAIL = 0.25;
export const ZIGZAG_PULL = 0.067;
const ZIGZAG_MARGIN = 0.02;

/** O pedacinho antes da respiração que a frase de antes leva por baixo (s, na grade dos quadros; menos de 1 quadro = 0). */
export function zigzagTail(it: BreathItem, fps: number): number {
  const limit = (it.b0 ?? it.t1 - KEEP_BEFORE) - ZIGZAG_MARGIN;
  const tail = Math.floor(Math.min(ZIGZAG_TAIL, limit - it.cut[0]) * fps + 1e-6) / fps;
  return tail >= 1 / fps - 1e-9 ? Math.round(tail * 1000) / 1000 : 0;
}

/** Quanto a fala seguinte entra antes (s): ZIGZAG_PULL na grade dos quadros (pelo menos 1 quadro). */
export const zigzagPull = (fps: number): number => Math.round((Math.max(1, Math.round(ZIGZAG_PULL * fps)) / fps) * 1000) / 1000;

/** O corte de uma marca no zigue-zague: começa `pull` antes (o que sai do fim da frase volta por baixo da seguinte). */
export function zigzagCut(p: Project, it: BreathItem): TimeRange {
  const c = p.clips.find((x) => x.id === it.clipId);
  // Nunca deixa do pedaço de antes menos que 2 pedaços mínimos (o corte não engole o pedaço inteiro).
  const floor = c ? c.start + 0.08 : it.cut[0];
  const a = Math.max(Math.min(it.cut[0], floor), it.cut[0] - zigzagPull(p.settings.fps));
  return [Math.round(a * 1000) / 1000, it.cut[1]];
}

/** As operações que apagam `ranges` (removeRanges de até 500 trechos, dos do fim para os do começo; a música encurta no fim). */
export function removeOps(ranges: TimeRange[]): Op[] {
  const ops: Op[] = [];
  for (let end = ranges.length; end > 0; end -= MAX_RANGES)
    ops.push({ op: 'removeRanges', ranges: ranges.slice(Math.max(0, end - MAX_RANGES), end), shortenMusic: true });
  return ops;
}

/** Os trechos e as emendas do zigue-zague; as marcas de `plain` cortam como no corte normal, sem emenda encavalada. */
function zigzagRanges(p: Project, items: BreathItem[], plain: ReadonlySet<string>) {
  const cuts = items.map((it) => ({ it, cut: plain.has(it.id) ? it.cut : zigzagCut(p, it) }));
  const ranges = cutRanges(cuts.map(({ cut }) => ({ cut }) as BreathItem));
  const seams: OverlapSeam[] = [];
  const ids: string[] = [];
  let removed = 0;
  for (const r of normalizeRanges(p, ranges, { music: 'shorten' })) {
    const hit = cuts.find((x) => !plain.has(x.it.id) && Math.abs(x.cut[0] - r[0]) < 0.0015);
    if (hit) {
      const tail = Math.round((zigzagTail(hit.it, p.settings.fps) + (hit.it.cut[0] - hit.cut[0])) * 1000) / 1000;
      if (tail > 0) {
        seams.push({ at: Math.round((r[0] - removed) * 1000) / 1000, tail });
        ids.push(hit.it.id);
      }
    }
    removed += r[1] - r[0];
  }
  return { ranges, seams, ids };
}

/**
 * O corte em zigue-zague das marcas `items`: os trechos a apagar (zigzagCut de cada uma, unidos) e as emendas
 * encavaladas (os tempos já na linha do tempo cortada, como o corte vai deixar: normalizeRanges). Com `check`, ensaia o
 * corte numa cópia: a marca cuja emenda não consegue encavalar (ex.: uma camada por cima na linha de cima) volta ao
 * corte normal, para o fim da frase que o zigue-zague tira a mais nunca se perder.
 */
export function zigzagPlan(p: Project, items: BreathItem[], check = false): { ranges: TimeRange[]; seams: OverlapSeam[] } {
  const plain = new Set<string>();
  let plan = zigzagRanges(p, items, plain);
  for (let pass = 0; check && pass < 3; pass++) {
    const after = applyOps(p, removeOps(plan.ranges)).project;
    const { done } = overlapSeamPlan(after, plan.seams);
    const failed = new Set(plan.ids.filter((_, i) => !done[i]));
    // Marca sem emenda (o corte engoliu a ponta do pedaço) também volta ao normal.
    for (const it of items) if (!plan.ids.includes(it.id)) failed.add(it.id);
    const fresh = [...failed].filter((id) => !plain.has(id));
    if (!fresh.length) break;
    for (const id of fresh) plain.add(id);
    plan = zigzagRanges(p, items, plain);
  }
  return { ranges: plan.ranges, seams: plan.seams };
}

/** Quanto o vídeo encurta. */
export const savedSeconds = (ranges: TimeRange[]) => ranges.reduce((s, r) => s + (r[1] - r[0]), 0);

/** Resumo compacto para o Claude: "início-fim:tipo:confiança" na linha do tempo, separados por vírgula. */
export function compactItems(items: BreathItem[]): string {
  return items.map((i) => `${i.cut[0].toFixed(2)}-${i.cut[1].toFixed(2)}:${i.kind === 'breath' ? 'r' : 'p'}:${i.conf.toFixed(2)}`).join(',');
}
