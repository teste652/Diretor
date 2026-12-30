// Cortar o vídeo inteiro nos trechos dos Melhores momentos: uma divisão no começo e outra no fim de cada trecho e uma
// etiqueta com o nome dele. Nada é apagado. Vale para o vídeo já editado: usa os pedaços que ainda estão na linha do tempo.
import { newId, type Project, TAG_NAME_MAX, type VideoClip } from './model';
import type { Op } from './operations';
import { shownSource, toTimeline } from './speed';
import { tagTime } from './tags';
import { MIN_DURATION, snapToFrame } from './time';

/** Um trecho em segundos do vídeo inteiro, com o número que está na tela e o título. */
export type MomentPart = { n: number; start: number; end: number; title: string };

/** "Trecho 1: Perdi tudo em um dia"; o título comprido para no fim de uma palavra. */
function tagName(part: MomentPart): string {
  const full = `Trecho ${part.n}: ${part.title.trim()}`;
  return full.length <= TAG_NAME_MAX ? full : `${full.slice(0, TAG_NAME_MAX - 1).replace(/[\s,.;:]+\S*$/, '')}…`;
}

/** Esta etiqueta já é a deste trecho, mesmo com o número da outra ordem da tela. */
function isTagOf(name: string | undefined, part: MomentPart): boolean {
  const m = /^Trecho \d+: (.*?)(…?)$/.exec(name ?? '');
  return !!m && (m[2] ? part.title.trim().startsWith(m[1]) : part.title.trim() === m[1]);
}

type Span = { c: VideoClip; from: number; to: number };

/** O que cada clipe deste vídeo mostra do arquivo, na ordem da linha do tempo (quadro parado não conta). */
function spans(p: Project, mediaId: string): Span[] {
  return p.clips
    .filter((c): c is VideoClip => c.kind === 'video' && c.mediaId === mediaId)
    .map((c) => ({ c, from: shownSource(c, c.start), to: shownSource(c, c.start + c.duration) }))
    .filter((s) => s.to > s.from)
    .sort((a, b) => a.c.start - b.c.start);
}

/** Onde o trecho começa na linha do tempo. Com o começo dele já aparado, o primeiro pedaço que sobrou (null: não está lá). */
export function momentTime(p: Project, mediaId: string, part: Pick<MomentPart, 'start' | 'end'>): number | null {
  return place(p, spans(p, mediaId), part)?.t ?? null;
}

function place(p: Project, all: Span[], part: Pick<MomentPart, 'start' | 'end'>): { s: Span; t: number } | null {
  const frame = 1 / p.settings.fps;
  const s = all.find((x) => part.start >= x.from - frame && part.start < x.to - frame) ?? all.find((x) => Math.min(x.to, part.end) - Math.max(x.from, part.start) > 0.25);
  return s ? { s, t: Math.max(s.c.start, snapToFrame(toTimeline(s.c, Math.max(s.from, part.start)), p.settings.fps)) } : null;
}

/** As mudanças para cortar o vídeo nos trechos. `found`: quantos trechos ainda estão na linha do tempo. Sem `ops`: já está cortado. */
export function momentCutOps(p: Project, mediaId: string, parts: MomentPart[]): { ops: Op[]; found: number } {
  const all = spans(p, mediaId);
  const frame = 1 / p.settings.fps;
  const min = Math.max(MIN_DURATION, frame) + 0.001;
  const placed = parts.map((part) => ({ part, at: place(p, all, part) }));
  const ops: Op[] = [];
  /** Os pedaços depois dos cortes: o id e onde começam. */
  const pieces: { of: string; id: string; start: number }[] = [];
  for (const s of all) {
    const { c } = s;
    const points = [
      ...placed.filter((x) => x.at?.s === s).map((x) => x.at!.t),
      ...parts.filter((x) => x.end > s.from && x.end < s.to).map((x) => snapToFrame(toTimeline(c, x.end), p.settings.fps)),
    ].sort((a, b) => a - b);
    let id = c.id;
    let start = c.start;
    pieces.push({ of: c.id, id, start });
    for (const at of points) {
      // Na emenda (ou colado em outro corte) já está dividido.
      if (at - start < min || c.start + c.duration - at < min) continue;
      const next = newId('vid');
      ops.push({ op: 'splitClip', clipId: id, at, newId: next });
      pieces.push({ of: c.id, id: next, start: at });
      [id, start] = [next, at];
    }
  }
  // "Na etiqueta 1" é o trecho 1, quando nenhum desses números já é de outra etiqueta.
  const own = !p.tags?.some((t) => parts.some((x) => x.n === t.n));
  const near = Math.max(frame, MIN_DURATION);
  for (const { part, at } of placed) {
    if (!at) continue;
    if (p.tags?.some((t) => isTagOf(t.name, part) && Math.abs((tagTime(p, t) ?? -1) - at.t) <= near)) continue;
    const piece = pieces.filter((x) => x.of === at.s.c.id && x.start <= at.t + 0.001).pop()!;
    ops.push({ op: 'addTag', tag: { at: Math.max(0, at.t - piece.start), clipId: piece.id, name: tagName(part), ...(own ? { n: part.n } : {}) } });
  }
  return { ops, found: placed.filter((x) => x.at).length };
}

/**
 * Os números das etiquetas dos trechos como estão em `parts` (a pessoa trocou a ordem na tela). Só os números e o nome
 * "Trecho n: ..." mudam. A etiqueta com outro nome, dado pela pessoa, muda só o número. null: não há o que mudar.
 */
export function momentNumberOp(p: Project, mediaId: string, parts: MomentPart[]): Op | null {
  const all = spans(p, mediaId);
  const clips = new Set(all.map((s) => s.c.id));
  const mine = (p.tags ?? []).filter((t) => t.clipId && clips.has(t.clipId));
  const near = Math.max(1 / p.settings.fps, MIN_DURATION);
  const used = new Set<string>();
  const found: { id: string; n: number; name?: string }[] = [];
  for (const part of [...parts].sort((a, b) => a.n - b.n)) {
    let own = mine.filter((t) => !used.has(t.id) && isTagOf(t.name, part));
    const at = own.length ? null : place(p, all, part);
    if (at) own = mine.filter((t) => !used.has(t.id) && !/^Trecho \d+: /.test(t.name ?? '') && Math.abs(tagTime(p, t)! - at.t) <= near).slice(0, 1);
    for (const t of own) {
      used.add(t.id);
      found.push({ id: t.id, n: part.n, ...(at ? {} : { name: tagName(part) }) });
    }
  }
  // Um número que já é de outra etiqueta (ou um trecho copiado): as dos trechos trocam entre si os números que já têm.
  const others = new Set((p.tags ?? []).filter((t) => !used.has(t.id)).map((t) => t.n));
  if (found.some((t) => others.has(t.n)) || new Set(found.map((t) => t.n)).size !== found.length) {
    const numbers = mine.filter((t) => used.has(t.id)).map((t) => t.n).sort((a, b) => a - b);
    found.forEach((t, i) => (t.n = numbers[i]));
  }
  const tags = found.filter((t) => {
    const old = mine.find((x) => x.id === t.id)!;
    return old.n !== t.n || (t.name !== undefined && old.name !== t.name);
  });
  return tags.length ? { op: 'numberTags', tags } : null;
}
