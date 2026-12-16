// Etiquetas da linha do tempo: a pessoa marca um pedaço do tempo (todas as faixas) ou clipes com uma etiqueta
// colorida e numerada, para citar nos pedidos à IA ("na etiqueta 2…", "na etiqueta verde…", ou pelo nome).
// Ficam gravadas no projeto (Project.tags); as operações são addTag, updateTag e removeTag (src/core/operations.ts).

import { type Project, type TagColor, type TimelineTag, TAG_COLORS, clipLabel } from './model';
import { fmtClock, fmtSeconds } from './storyboard';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A cor da etiqueta na tela. */
export const tagHex = (color: TagColor): string => TAG_COLORS.find((c) => c.id === color)?.hex ?? TAG_COLORS[0].hex;

/** O nome que aparece: o que a pessoa deu ou "Etiqueta 3". */
export const tagLabel = (t: Pick<TimelineTag, 'n' | 'name'>): string => t.name || `Etiqueta ${t.n}`;

/** O número da próxima etiqueta: depois da maior (tirar uma do meio não muda o número das outras nem é reaproveitado). */
export function nextTagNumber(p: Pick<Project, 'tags'>): number {
  return Math.max(0, ...(p.tags ?? []).map((t) => t.n)) + 1;
}

/** A cor de uma etiqueta nova: a seguinte da lista, pelo número (a 1 é verde, a 2 é azul...). */
export const tagColorFor = (n: number): TagColor => TAG_COLORS[(Math.max(1, n) - 1) % TAG_COLORS.length].id;

/** O pedaço da linha do tempo que a etiqueta marca: o dela ou, numa etiqueta de clipes, do primeiro ao último. */
export function tagSpan(p: Pick<Project, 'clips'>, t: TimelineTag): [number, number] | null {
  if (!t.clipIds) return t.start !== undefined && t.end !== undefined ? [t.start, t.end] : null;
  const clips = p.clips.filter((c) => t.clipIds!.includes(c.id));
  if (!clips.length) return null;
  return [Math.min(...clips.map((c) => c.start)), Math.max(...clips.map((c) => c.start + c.duration))];
}

/** As etiquetas de cada clipe (para o selo no bloco da linha do tempo). */
export function tagsByClip(p: Pick<Project, 'tags'>): Map<string, TimelineTag[]> {
  const out = new Map<string, TimelineTag[]>();
  for (const t of p.tags ?? []) for (const id of t.clipIds ?? []) out.set(id, [...(out.get(id) ?? []), t]);
  return out;
}

/** Quantas etiquetas vão para a IA no contexto (as primeiras, pelo número). */
const CONTEXT_MAX = 40;

/** As etiquetas para a IA (get_context): número, nome, cor, o pedaço e, numa etiqueta de clipes, os clipes. */
export function tagsForContext(p: Project): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const t of [...(p.tags ?? [])].sort((a, b) => a.n - b.n).slice(0, CONTEXT_MAX)) {
    const span = tagSpan(p, t);
    if (!span) continue;
    out.push({
      n: t.n,
      ...(t.name ? { nome: t.name } : {}),
      cor: t.color,
      start: r2(span[0]),
      end: r2(span[1]),
      ...(t.clipIds ? { clipes: t.clipIds } : {}),
    });
  }
  return out;
}

/** Para a IA (chat do Diretor e Claude Desktop): o que é uma etiqueta e como achar a citada. */
export const TAG_INSTRUCTIONS =
  'Etiquetas: o usuário marca pedaços da linha do tempo ou clipes com etiquetas numeradas e coloridas, para citar nos pedidos ("na etiqueta 2", "na etiqueta verde", ou o nome que ele deu). O get_context traz todas em "etiquetas" (n, nome, cor, start, end em segundos da linha do tempo e, numa etiqueta de clipes, os ids em "clipes"). O pedido citando uma etiqueta vale para o pedaço dela (ou os clipes dela): mexa só ali e, ao responder, chame a etiqueta como ele chamou. As etiquetas são do usuário: você não cria, muda nem apaga etiquetas.';

/** Tira acentos e deixa em minúsculas, para achar "etiqueta", a cor ou o nome no texto de qualquer jeito. */
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** As etiquetas que o texto cita: a palavra "etiqueta" cita todas; senão, as que têm o nome escrito. */
export function citedTags(p: Project, text: string): TimelineTag[] {
  const tags = (p.tags ?? []).filter((t) => tagSpan(p, t));
  if (!tags.length) return [];
  const t = plain(text);
  if (/\betiquetas?\b/.test(t)) return tags;
  return tags.filter((tg) => {
    if (!tg.name) return false;
    const name = plain(tg.name).trim();
    if (name.length < 2) return false;
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, 'u').test(t);
  });
}

/** Uma linha por etiqueta, para o pedido: "Etiqueta 2 «Intro» (azul): de 2 s a 5,5 s (0:02–0:05), clipes …". */
function tagLine(p: Project, t: TimelineTag): string {
  const [a, b] = tagSpan(p, t)!;
  const name = t.name ? ` «${t.name}»` : '';
  const where = `de ${fmtSeconds(a)} a ${fmtSeconds(b)} (${fmtClock(a)}–${fmtClock(b)})`;
  if (!t.clipIds) return `- Etiqueta ${t.n}${name} (${t.color}): o pedaço da linha do tempo ${where}, em todas as faixas.`;
  const clips = p.clips.filter((c) => t.clipIds!.includes(c.id));
  const list = clips.map((c) => `${c.id} (${c.kind} "${clipLabel(c).slice(0, 40)}", ${r2(c.start)}–${r2(c.start + c.duration)} s)`).join('; ');
  return `- Etiqueta ${t.n}${name} (${t.color}): ${clips.length > 1 ? 'os clipes' : 'o clipe'} ${list}, ${where}.`;
}

/**
 * O que vai embaixo do pedido que cita etiquetas: onde fica cada uma (a IA não precisa adivinhar o que é "a etiqueta
 * verde"). Sem etiqueta citada, null (o pedido vai como está).
 */
export function tagNotes(p: Project, text: string): string | null {
  const cited = citedTags(p, text).sort((a, b) => a.n - b.n);
  if (!cited.length) return null;
  return [
    `Etiquetas que o usuário pôs na linha do tempo (o pedido cita ${cited.length > 1 ? 'uma ou mais delas' : 'esta'}; mexa só no pedaço ou nos clipes da etiqueta citada):`,
    ...cited.map((t) => tagLine(p, t)),
  ].join('\n');
}

/** O pedido com as notas das etiquetas que ele cita embaixo (ou como está). */
export const withTagNotes = (p: Project, text: string, cites = text): string => {
  const notes = tagNotes(p, cites);
  return notes ? `${text.trim()}\n\n${notes}` : text;
};
