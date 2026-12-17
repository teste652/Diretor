// Emendas em zigue-zague (cortar respirações "encavalado"): em cada emenda pedida, o
// pedaço de antes continua um pouquinho depois do corte (o fim da frase) e fica por
// baixo/por cima do começo do pedaço seguinte, que vai para a outra linha da faixa
// Vídeo (0 e 1, alternando). O som dos dois toca junto nesse pedacinho, com o de antes
// sumindo aos poucos: a fala nunca para seco. A imagem continua cortando seco: quando o
// seguinte fica por cima, ele cobre o fim que sobrou embaixo; quando o de antes está na
// linha de cima, a imagem troca no fim dele (o som do seguinte entra um tiquinho antes).
// O tamanho do vídeo não muda: só o pedaço de antes fica mais comprido.

import { type AudioClip, type Clip, type Project, type VideoClip, isVoiceAudio, videoRow } from './model';
import type { Op } from './operations';
import { sourceEnd, speedOf } from './speed';
import { round } from './time';
import { partnerOf } from './transitions';

/** Quanto o fim da frase pode continuar por baixo da fala seguinte (s). */
export const OVERLAP_TAIL_MAX = 0.4;
/** Emendas por operação (o mesmo teto dos trechos de um corte grande, somando várias removeRanges). */
export const OVERLAP_SEAMS_MAX = 5000;
/** Folga para achar a emenda pelo tempo (os tempos do projeto ficam no milissegundo). */
const NEAR = 0.002;

export interface OverlapSeam {
  /** O tempo da emenda (s da linha do tempo de agora): onde um pedaço termina e o seguinte começa. */
  at: number;
  /** Quanto o pedaço de antes continua por baixo do seguinte (s). */
  tail: number;
}

/** Quanto o clipe ainda pode crescer no fim: o que sobra do arquivo depois dele. */
function roomAfter(p: Project, c: VideoClip | AudioClip): number {
  const m = p.media.find((x) => x.id === c.mediaId);
  return m ? Math.max(0, (m.duration - sourceEnd(c)) / speedOf(c)) : 0;
}

/** Estica o fim de `a` por baixo de `b` (sem empurrar nada) e faz ele sumir aos poucos nesse pedaço. */
function extendUnder(p: Project, a: VideoClip | AudioClip, b: Clip, tail: number, ops: Op[]): number {
  // Nunca passa da metade do de depois: o fim esticado não chega ao pedaço seguinte da mesma linha.
  const ext = Math.floor(Math.min(tail, OVERLAP_TAIL_MAX, roomAfter(p, a), b.duration / 2) * 1000) / 1000;
  if (ext < 0.001) return 0;
  ops.push({ op: 'trimClip', clipId: a.id, edge: 'end', delta: ext, ripple: false });
  const dur = round(a.duration + ext);
  if (a.fadeIn + ext <= dur + 1e-9 && a.fadeOut < ext) ops.push({ op: 'updateClip', clipId: a.id, set: { fadeOut: ext } });
  return ext;
}

/** Um vídeo (fora da corrente de emendas) ocupa a linha `row` em [t0, t1]? */
function rowBusy(clips: readonly VideoClip[], skip: ReadonlySet<string>, row: number, t0: number, t1: number): boolean {
  return clips.some((c) => !skip.has(c.id) && videoRow(c) === row && c.start < t1 - NEAR && c.start + c.duration > t0 + NEAR);
}

/**
 * As emendas em zigue-zague: as operações e quais emendas ficaram encavaladas (`done`, na ordem de `seams`: o vídeo ou o
 * som separado dele esticou por baixo do seguinte).
 * Vídeo: o par da emenda na linha de baixo (o de antes termina em `at` e o seguinte, colado, começa ali); o seguinte vai
 * para a outra linha (0 ↔ 1, seguindo a corrente de emendas) e o de antes estica por baixo dele. Se a linha de cima
 * está ocupada por outro vídeo (uma camada por cima) nesse pedaço, a emenda fica como está. O som separado (faixa
 * Áudio) do mesmo arquivo, quando há, faz o mesmo (lá os sons sobrepostos já ficam em linhas sozinhos).
 */
export function overlapSeamPlan(p: Project, seams: readonly OverlapSeam[]): { ops: Op[]; done: boolean[] } {
  const ops: Op[] = [];
  const done = seams.map(() => false);
  const rows = new Map<string, number>();
  const rowOf = (c: VideoClip) => rows.get(c.id) ?? videoRow(c);
  // Os pares saem do projeto como está (antes de mudar as linhas): numa corrente, o de depois de uma emenda é o de
  // antes da seguinte.
  const vids = p.clips.filter((c): c is VideoClip => c.kind === 'video');
  const base = vids.filter((c) => !c.freeze);
  const voice = p.clips.filter((c): c is AudioClip => isVoiceAudio(p, c));
  const pairs = seams
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.tail > 0)
    .sort((x, y) => x.s.at - y.s.at)
    .map(({ s, i }) => {
      const a = base.find((c) => videoRow(c) === 0 && Math.abs(c.start + c.duration - s.at) <= NEAR && partnerOf(p, c));
      const b = a ? partnerOf(p, a) : undefined;
      const sa = voice.find((c) => Math.abs(c.start + c.duration - s.at) <= NEAR);
      const sb = sa ? voice.find((c) => c.id !== sa.id && c.mediaId === sa.mediaId && Math.abs(c.start - s.at) <= NEAR) : undefined;
      return { s, i, a, b: b && !b.freeze ? b : undefined, sa, sb };
    });
  const chain = new Set(pairs.flatMap(({ a, b }) => (a && b ? [a.id, b.id] : [])));
  for (const { s, i, a, b, sa, sb } of pairs) {
    const row = a ? (rowOf(a) === 0 ? 1 : 0) : 0;
    // Na linha de cima, o seguinte (e o fim dele, que pode esticar por baixo do próximo) não pode cobrir outra camada.
    if (a && b && !(row && rowBusy(vids, chain, row, b.start, b.start + b.duration + OVERLAP_TAIL_MAX)) && extendUnder(p, a, b, s.tail, ops) > 0) {
      done[i] = true;
      rows.set(b.id, row);
      if (row !== videoRow(b)) ops.push({ op: 'updateClip', clipId: b.id, set: { row } });
    }
    if (sa && sb && extendUnder(p, sa, sb, s.tail, ops) > 0) done[i] = true;
  }
  return { ops, done };
}

/** As operações das emendas em zigue-zague (overlapSeamPlan). */
export const overlapSeamOps = (p: Project, seams: readonly OverlapSeam[]): Op[] => overlapSeamPlan(p, seams).ops;
