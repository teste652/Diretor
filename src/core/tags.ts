// Etiquetas: setinhas coloridas e numeradas que a pessoa põe num quadro (M), na régua (a linha do tempo inteira) ou
// presas num clipe (vídeo, áudio, efeito...), para citar nos pedidos à IA ("na etiqueta 2…", "na etiqueta verde…", ou
// pelo nome). Ficam gravadas no projeto (Project.tags); as operações são addTag, updateTag e removeTag
// (src/core/operations.ts).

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

/** O instante que a etiqueta aponta, na linha do tempo (a de clipe soma o começo do clipe); null sem o clipe. */
export function tagTime(p: Pick<Project, 'clips'>, t: TimelineTag): number | null {
  if (!t.clipId) return t.at;
  const c = p.clips.find((x) => x.id === t.clipId);
  return c ? c.start + t.at : null;
}

/** As etiquetas presas em cada clipe (para as setinhas no bloco da linha do tempo). */
export function tagsByClip(p: Pick<Project, 'tags'>): Map<string, TimelineTag[]> {
  const out = new Map<string, TimelineTag[]>();
  for (const t of p.tags ?? []) if (t.clipId) out.set(t.clipId, [...(out.get(t.clipId) ?? []), t]);
  return out;
}

/** Quantas etiquetas vão para a IA no contexto (as primeiras, pelo número). */
const CONTEXT_MAX = 40;

/** As etiquetas para a IA (get_context): número, nome, cor, o instante e, numa etiqueta de clipe, o clipe. */
export function tagsForContext(p: Project): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const t of [...(p.tags ?? [])].sort((a, b) => a.n - b.n).slice(0, CONTEXT_MAX)) {
    const at = tagTime(p, t);
    if (at === null) continue;
    out.push({ n: t.n, ...(t.name ? { nome: t.name } : {}), cor: t.color, em: r2(at), ...(t.clipId ? { clipe: t.clipId } : {}) });
  }
  return out;
}

/** Para a IA (chat do Diretor e Claude Desktop): o que é uma etiqueta e como achar a citada. */
export const TAG_INSTRUCTIONS =
  'Etiquetas: o usuário põe etiquetas numeradas e coloridas (setinhas) apontando um quadro exato, na linha do tempo inteira ou presas num clipe (vídeo, áudio, efeito...), para citar nos pedidos ("na etiqueta 2", "na etiqueta verde", ou o nome que ele deu). O get_context traz todas em "etiquetas": n, nome, cor, "em" (o instante, em segundos da linha do tempo) e, na presa num clipe, o id dele em "clipe". "Na etiqueta 2" quer dizer naquele instante (e naquele clipe, se ela estiver num): é ali que ele quer o que pediu, ou é a referência que ele está mostrando. Ao responder, chame a etiqueta como ele chamou. As etiquetas são do usuário: você não cria, muda nem apaga etiquetas.';

/** Tira acentos e deixa em minúsculas, para achar "etiqueta", a cor ou o nome no texto de qualquer jeito. */
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** As etiquetas que o texto cita: a palavra "etiqueta" cita todas; senão, as que têm o nome escrito. */
export function citedTags(p: Project, text: string): TimelineTag[] {
  const tags = (p.tags ?? []).filter((t) => tagTime(p, t) !== null);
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

/** Uma linha por etiqueta, para o pedido: "Etiqueta 2 «Intro» (azul): aponta 3,4 s (0:03, quadro 102) …". */
function tagLine(p: Project, t: TimelineTag): string {
  const at = tagTime(p, t)!;
  const name = t.name ? ` «${t.name}»` : '';
  const where = `aponta ${fmtSeconds(at)} (${fmtClock(at)}, quadro ${Math.round(at * p.settings.fps)})`;
  if (!t.clipId) return `- Etiqueta ${t.n}${name} (${t.color}): ${where} na linha do tempo inteira.`;
  const c = p.clips.find((x) => x.id === t.clipId)!;
  return `- Etiqueta ${t.n}${name} (${t.color}): ${where}, presa no clipe ${c.id} (${c.kind} "${clipLabel(c).slice(0, 40)}", de ${r2(c.start)} a ${r2(c.start + c.duration)} s).`;
}

/**
 * O que vai embaixo do pedido que cita etiquetas: onde fica cada uma (a IA não precisa adivinhar o que é "a etiqueta
 * verde"). Sem etiqueta citada, null (o pedido vai como está).
 */
export function tagNotes(p: Project, text: string): string | null {
  const cited = citedTags(p, text).sort((a, b) => a.n - b.n);
  if (!cited.length) return null;
  return [
    `Etiquetas que o usuário pôs na linha do tempo (o pedido cita ${cited.length > 1 ? 'uma ou mais delas' : 'esta'}; cada uma aponta um quadro: é ali que ele quer o que pediu, e na de clipe, naquele clipe):`,
    ...cited.map((t) => tagLine(p, t)),
  ].join('\n');
}

/** O pedido com as notas das etiquetas que ele cita embaixo (ou como está). */
export const withTagNotes = (p: Project, text: string, cites = text): string => {
  const notes = tagNotes(p, cites);
  return notes ? `${text.trim()}\n\n${notes}` : text;
};
